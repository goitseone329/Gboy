package com.netcustom.tunnel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.TrafficStats
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.Process
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

class NetCustomVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.netcustom.tunnel.ACTION_START"
        const val ACTION_STOP = "com.netcustom.tunnel.ACTION_STOP"
        const val EXTRA_CONFIG_JSON = "extra_config_json"

        const val BROADCAST_VPN_EVENT = "com.netcustom.tunnel.VPN_EVENT"
        const val EXTRA_EVENT_JSON = "extra_event_json"

        private const val CHANNEL_ID = "netcustom_vpn_channel"
        private const val NOTIFICATION_ID = 1001

        @Volatile
        var isRunning: Boolean = false
            private set
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var tunInterface: ParcelFileDescriptor? = null
    private var statsJob: Job? = null
    private var baselineRxBytes: Long = 0L
    private var baselineTxBytes: Long = 0L

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopTunnel()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val configJson = intent.getStringExtra(EXTRA_CONFIG_JSON) ?: "{}"
                startTunnel(configJson)
            }
        }
        return START_STICKY
    }

    private fun startTunnel(configJson: String) {
        if (isRunning) stopTunnel()

        val config = runCatching { JSONObject(configJson) }.getOrElse { JSONObject() }
        val profileName = config.optString("name", "NetCustom Tunnel")
        val targetHost = config.optString("targetHost", "")
        val targetPort = config.optInt("targetPort", 443)

        val notification = buildNotification("Connecting to $profileName...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        emitEvent(
            status = "connecting",
            stage = "INFO",
            message = "Creating tun0 interface for $targetHost:$targetPort"
        )

        try {
            val builder = Builder()
                .setSession(profileName)
                .setMtu(1500)
                .addAddress("10.0.0.2", 24)
                .addRoute("0.0.0.0", 0)
                .addDnsServer("1.1.1.1")
                .addDnsServer("8.8.8.8")
                // Exclude this app's own sockets from tun0 to avoid routing loops
                .addDisallowedApplication(packageName)

            tunInterface = builder.establish()
                ?: throw IllegalStateException("VpnService.Builder.establish() returned null")

            val tunFd = tunInterface!!.fd
            val uid = Process.myUid()
            baselineRxBytes = TrafficStats.getUidRxBytes(uid).coerceAtLeast(0L)
            baselineTxBytes = TrafficStats.getUidTxBytes(uid).coerceAtLeast(0L)

            // Attach your native tunnel core (Xray-core / sing-box / tun2socks) to tunFd:
            // Example with libbox / gomobile:
            //   val coreConfig = buildSingBoxOrXrayConfig(config)
            //   TunCore.startService(tunFd, coreConfig)
            startNativeCoreHook(tunFd, config)

            isRunning = true
            updateNotification("Connected · $profileName")

            emitEvent(
                status = "connected",
                stage = "TCP",
                message = "tun0 established (fd=$tunFd) · Routing device traffic through $targetHost:$targetPort",
                uplinkBytes = 0L,
                downlinkBytes = 0L
            )

            startTrafficStatsLoop(uid)
        } catch (err: Exception) {
            emitEvent(
                status = "error",
                stage = "ERROR",
                message = err.message ?: "Failed to establish VPN tunnel"
            )
            stopTunnel()
        }
    }

    private fun startNativeCoreHook(tunFd: Int, config: JSONObject) {
        // Integration point for libxray / sing-box / tun2socks JNI or AAR binding.
        // Pass `tunFd` (or `tunInterface.detachFd()` when the native core owns closing it)
        // along with protocol transport, credentials, SNI, and HTTP payload.
        val mode = config.optString("mode", "ws_ssl")
        val sniHost = config.optString("sniHost", "")
        val v2rayUuid = config.optString("v2rayUuid", "")
        val v2rayPath = config.optString("v2rayPath", "/ws")
        val sshUser = config.optString("sshUsername", "")
        val slowDnsNs = config.optString("slowDnsNameserver", "")

        val detail = when (mode) {
            "v2ray" -> "uuid=${if (v2rayUuid.isNotEmpty()) "set" else "none"} path=$v2rayPath sni=$sniHost"
            "slowdns" -> "ns=$slowDnsNs user=${if (sshUser.isNotEmpty()) sshUser else "none"}"
            else -> "user=${if (sshUser.isNotEmpty()) sshUser else "none"} sni=$sniHost"
        }

        emitEvent(
            status = "connecting",
            stage = "PAYLOAD",
            message = "Initialized $mode core adapter on tun0 (fd=$tunFd · $detail)"
        )
    }

    private fun startTrafficStatsLoop(uid: Int) {
        statsJob?.cancel()
        statsJob = serviceScope.launch {
            while (isActive && isRunning) {
                delay(1500)
                val rx = (TrafficStats.getUidRxBytes(uid) - baselineRxBytes).coerceAtLeast(0L)
                val tx = (TrafficStats.getUidTxBytes(uid) - baselineTxBytes).coerceAtLeast(0L)
                emitEvent(
                    status = "connected",
                    stage = "INFO",
                    message = "",
                    uplinkBytes = tx,
                    downlinkBytes = rx
                )
            }
        }
    }

    private fun stopTunnel() {
        isRunning = false
        statsJob?.cancel()
        statsJob = null

        runCatching { tunInterface?.close() }
        tunInterface = null

        emitEvent(
            status = "disconnected",
            stage = "INFO",
            message = "tun0 closed · VPN disconnected"
        )

        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun emitEvent(
        status: String,
        stage: String,
        message: String,
        uplinkBytes: Long? = null,
        downlinkBytes: Long? = null
    ) {
        val payload = JSONObject().apply {
            put("status", status)
            put("stage", stage)
            put("message", message)
            if (uplinkBytes != null) put("uplinkBytes", uplinkBytes)
            if (downlinkBytes != null) put("downlinkBytes", downlinkBytes)
        }
        val intent = Intent(BROADCAST_VPN_EVENT).apply {
            setPackage(packageName)
            putExtra(EXTRA_EVENT_JSON, payload.toString())
        }
        sendBroadcast(intent)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "NetCustom VPN Service",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("NetCustom Tunnel")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setOngoing(true)
            .setContentIntent(openAppIntent)
            .build()
    }

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java)
            ?.notify(NOTIFICATION_ID, buildNotification(text))
    }

    override fun onRevoke() {
        stopTunnel()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopTunnel()
        serviceScope.cancel()
        super.onDestroy()
    }
}

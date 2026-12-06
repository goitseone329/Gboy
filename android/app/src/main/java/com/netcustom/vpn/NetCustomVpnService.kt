package com.netcustom.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

class NetCustomVpnService : VpnService() {

    companion object {
        private const val CHANNEL_ID = "netcustom_vpn_channel"
        private const val NOTIFICATION_ID = 1001
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var tunnelThread: Thread? = null
    private var activeSslSocket: SSLSocket? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "STOP") {
            disconnect()
            return START_NOT_STICKY
        }

        val sni = intent?.getStringExtra("sni") ?: ""
        val port = intent?.getIntExtra("port", 443) ?: 443
        val payload = intent?.getStringExtra("payload") ?: ""
        val sshHost = intent?.getStringExtra("sshHost")?.takeIf { it.isNotBlank() } ?: sni

        startForegroundNotification(if (sshHost.isNotBlank()) "$sshHost:$port" else "NetCustom VPN")

        tunnelThread?.interrupt()
        tunnelThread = Thread {
            try {
                // 1. Establish local Android TUN interface
                val builder = Builder()
                    .setSession("NetCustom VPN")
                    .addAddress("10.0.0.2", 24)
                    .addDnsServer("8.8.8.8")
                    .addRoute("0.0.0.0", 0)
                    .addDisallowedApplication(packageName)
                vpnInterface?.close()
                vpnInterface = builder.establish()

                // 2. Open TLS/SNI socket and protect it from looping back into the VPN
                val rawSocket = Socket()
                protect(rawSocket)
                rawSocket.connect(InetSocketAddress(sshHost, port), 8000)

                val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
                val sslSocket = factory.createSocket(rawSocket, sshHost, port, true) as SSLSocket
                activeSslSocket = sslSocket

                // Inject custom SNI hostname when provided
                if (sni.isNotBlank()) {
                    val params = sslSocket.sslParameters
                    params.serverNames = listOf(SNIHostName(sni))
                    sslSocket.sslParameters = params
                }
                sslSocket.startHandshake()

                // 3. Send formatted WebSocket payload
                val formattedPayload = payload
                    .replace("[host]", sshHost)
                    .replace("[port]", port.toString())
                    .replace("[host_port]", "$sshHost:$port")
                    .replace("[protocol]", "HTTP/1.1")
                    .replace("[crlf]", "\r\n")
                val out: OutputStream = sslSocket.outputStream
                out.write(formattedPayload.toByteArray(Charsets.UTF_8))
                out.flush()

                // Note: Attach a local SOCKS5/tun2socks forwarder (e.g., badvpn-tun2socks)
                // here to pipe vpnInterface file descriptor packets into sslSocket.
            } catch (e: Exception) {
                e.printStackTrace()
                disconnect()
            }
        }
        tunnelThread?.start()

        return START_STICKY
    }

    private fun startForegroundNotification(label: String) {
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("NetCustom VPN")
            .setContentText("Connected · $label")
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setOngoing(true)
            .setContentIntent(pendingIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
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

    private fun disconnect() {
        tunnelThread?.interrupt()
        tunnelThread = null
        runCatching { activeSslSocket?.close() }
        activeSslSocket = null
        runCatching { vpnInterface?.close() }
        vpnInterface = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    override fun onRevoke() {
        disconnect()
        super.onRevoke()
    }

    override fun onDestroy() {
        disconnect()
        super.onDestroy()
    }
}

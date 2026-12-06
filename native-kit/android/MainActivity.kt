package com.netcustom.tunnel

import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var pendingConfigJson: String? = null

    private val vpnPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            pendingConfigJson?.let { startVpnService(it) }
        } else {
            dispatchJsEvent(
                JSONObject().apply {
                    put("status", "error")
                    put("stage", "ERROR")
                    put("message", "VPN permission denied by user.")
                }.toString()
            )
        }
        pendingConfigJson = null
    }

    private val vpnEventReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val eventJson = intent?.getStringExtra(NetCustomVpnService.EXTRA_EVENT_JSON) ?: return
            dispatchJsEvent(eventJson)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }
            }
            addJavascriptInterface(NetCustomBridge(), "NetCustomNative")
        }

        setContentView(webView)
        // Bundle `npm run build` dist/ output into `app/src/main/assets/`
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(NetCustomVpnService.BROADCAST_VPN_EVENT)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(vpnEventReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(vpnEventReceiver, filter)
        }
    }

    override fun onStop() {
        unregisterReceiver(vpnEventReceiver)
        super.onStop()
    }

    private fun startVpnService(configJson: String) {
        val serviceIntent = Intent(this, NetCustomVpnService::class.java).apply {
            action = NetCustomVpnService.ACTION_START
            putExtra(NetCustomVpnService.EXTRA_CONFIG_JSON, configJson)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(serviceIntent)
        } else {
            startService(serviceIntent)
        }
    }

    private fun dispatchJsEvent(jsonPayload: String) {
        val safeJson = JSONObject.quote(jsonPayload)
        webView.post {
            webView.evaluateJavascript(
                "window.__onNetCustomVpnEvent && window.__onNetCustomVpnEvent(JSON.parse($safeJson));",
                null
            )
        }
    }

    inner class NetCustomBridge {
        @JavascriptInterface
        fun isNativeAndroid(): Boolean = true

        @JavascriptInterface
        fun isVpnActive(): Boolean = NetCustomVpnService.isRunning

        @JavascriptInterface
        fun startVpn(configJson: String) {
            runOnUiThread {
                val prepareIntent = VpnService.prepare(this@MainActivity)
                if (prepareIntent != null) {
                    pendingConfigJson = configJson
                    vpnPermissionLauncher.launch(prepareIntent)
                } else {
                    startVpnService(configJson)
                }
            }
        }

        @JavascriptInterface
        fun stopVpn() {
            val stopIntent = Intent(this@MainActivity, NetCustomVpnService::class.java).apply {
                action = NetCustomVpnService.ACTION_STOP
            }
            startService(stopIntent)
        }
    }
}

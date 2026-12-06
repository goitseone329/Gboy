package com.netcustom.vpn

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.os.Build
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "NetCustomVpn")
class NetCustomVpnPlugin : Plugin() {

    private var savedCall: PluginCall? = null

    @PluginMethod
    fun startVpn(call: PluginCall) {
        val intent = VpnService.prepare(context)
        if (intent != null) {
            savedCall = call
            startActivityForResult(call, intent, "vpnPermissionResult")
        } else {
            launchService(call)
        }
    }

    @ActivityCallback
    private fun vpnPermissionResult(call: PluginCall?, result: ActivityResult) {
        val pendingCall = call ?: savedCall
        savedCall = null
        if (result.resultCode == Activity.RESULT_OK && pendingCall != null) {
            launchService(pendingCall)
        } else {
            pendingCall?.reject("VPN permission denied by user")
        }
    }

    private fun launchService(call: PluginCall) {
        val serviceIntent = Intent(context, NetCustomVpnService::class.java).apply {
            action = "START"
            putExtra("sni", call.getString("sni"))
            putExtra("port", call.getInt("port", 443))
            putExtra("payload", call.getString("payload"))
            putExtra("sshHost", call.getString("sshHost"))
            putExtra("sshUser", call.getString("sshUser"))
            putExtra("sshPass", call.getString("sshPass"))
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(serviceIntent)
        } else {
            context.startService(serviceIntent)
        }
        call.resolve(JSObject().put("status", "connected"))
    }

    @PluginMethod
    fun stopVpn(call: PluginCall) {
        val serviceIntent = Intent(context, NetCustomVpnService::class.java).apply {
            action = "STOP"
        }
        context.startService(serviceIntent)
        call.resolve(JSObject().put("status", "disconnected"))
    }
}

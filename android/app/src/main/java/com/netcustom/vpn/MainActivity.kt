package com.netcustom.vpn

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(NetCustomVpnPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}

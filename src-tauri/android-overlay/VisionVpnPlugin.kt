package com.vision.vpn

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class StartVpnArgs {
    var configPath: String = ""
    var mixedPort: Int = 2080
    var serverName: String = "Vision VPN"
    var perAppMode: String = "all"
    var perAppList: Array<String> = emptyArray()
}

@TauriPlugin
class VisionVpnPlugin(private val activity: Activity) : Plugin(activity) {

    @Volatile
    private var pendingArgs: StartVpnArgs? = null

    @Volatile
    private var pendingDeepLink: String? = null

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val uri = intent.dataString
        if (!uri.isNullOrBlank()) {
            pendingDeepLink = uri
            trigger("deep-link", JSObject().put("uri", uri))
        }
    }

    @Command
    fun getPendingDeepLink(invoke: Invoke) {
        val uri = pendingDeepLink ?: activity.intent?.dataString
        pendingDeepLink = null
        if (!uri.isNullOrBlank()) {
            activity.intent?.data = null
        }
        invoke.resolve(JSObject().put("uri", uri ?: ""))
    }

    @Command
    fun startVpn(invoke: Invoke) {
        val args = invoke.parseArgs(StartVpnArgs::class.java)
        if (args.configPath.isBlank()) {
            invoke.reject("Missing sing-box configPath")
            return
        }

        val prepareIntent = VpnService.prepare(activity)
        if (prepareIntent != null) {
            pendingArgs = args
            startActivityForResult(invoke, prepareIntent, "onVpnPermissionResult")
        } else {
            launchService(args)
            invoke.resolve(JSObject().put("started", true))
        }
    }

    @ActivityCallback
    fun onVpnPermissionResult(invoke: Invoke, result: ActivityResult) {
        val args = pendingArgs
        pendingArgs = null
        if (result.resultCode == Activity.RESULT_OK && args != null) {
            launchService(args)
            invoke.resolve(JSObject().put("started", true))
        } else {
            invoke.reject("VPN permission denied by user")
        }
    }

    @Command
    fun stopVpn(invoke: Invoke) {
        val intent = Intent(activity, VisionVpnService::class.java).apply {
            action = VisionVpnService.ACTION_STOP
        }
        activity.startService(intent)
        invoke.resolve(JSObject().put("stopped", true))
    }

    private fun launchService(args: StartVpnArgs) {
        val intent = Intent(activity, VisionVpnService::class.java).apply {
            action = VisionVpnService.ACTION_START
            putExtra(VisionVpnService.EXTRA_CONFIG_PATH, args.configPath)
            putExtra(VisionVpnService.EXTRA_MIXED_PORT, args.mixedPort)
            putExtra(VisionVpnService.EXTRA_SERVER_NAME, args.serverName)
            putExtra(VisionVpnService.EXTRA_PER_APP_MODE, args.perAppMode)
            putStringArrayListExtra(VisionVpnService.EXTRA_PER_APP_LIST, ArrayList(args.perAppList.toList()))
        }
        ContextCompat.startForegroundService(activity, intent)
    }
}

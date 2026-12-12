package com.vision.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import androidx.core.app.NotificationCompat
import hev.htproxy.TProxyService
import java.io.File

/**
 * VisionVpnService — Full-device Android VPN powered by sing-box + hev-socks5-tunnel.
 *
 * Traffic flow:
 *   Android Apps -> VpnService TUN (pfd.fd) -> hev-socks5-tunnel -> 127.0.0.1:<mixedPort>
 *   -> libsingbox.so (excluded via addDisallowedApplication) -> Remote VPN Server.
 */
class VisionVpnService : VpnService() {

    companion object {
        private const val TAG = "VisionVpnService"
        private const val CHANNEL_ID = "vision_vpn_channel"
        private const val NOTIFICATION_ID = 1001

        const val ACTION_START = "com.vision.vpn.START"
        const val ACTION_STOP = "com.vision.vpn.STOP"
        const val EXTRA_CONFIG_PATH = "config_path"
        const val EXTRA_MIXED_PORT = "mixed_port"
        const val EXTRA_SERVER_NAME = "server_name"
        const val EXTRA_PER_APP_MODE = "per_app_mode"
        const val EXTRA_PER_APP_LIST = "per_app_list"
    }

    private var tunInterface: ParcelFileDescriptor? = null
    private var singboxProcess: Process? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopTunnel()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val configPath = intent.getStringExtra(EXTRA_CONFIG_PATH)
                val mixedPort = intent.getIntExtra(EXTRA_MIXED_PORT, 2080)
                val serverName = intent.getStringExtra(EXTRA_SERVER_NAME) ?: "Vision VPN"
                val perAppMode = intent.getStringExtra(EXTRA_PER_APP_MODE) ?: "all"
                val perAppList = intent.getStringArrayListExtra(EXTRA_PER_APP_LIST) ?: arrayListOf()
                if (configPath.isNullOrBlank()) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                startForegroundCompat(serverName)
                startTunnel(configPath, mixedPort, perAppMode, perAppList)
                return START_STICKY
            }
        }
        return START_NOT_STICKY
    }

    private fun startForegroundCompat(serverName: String) {
        ensureNotificationChannel()
        val openIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = if (openIntent != null) {
            PendingIntent.getActivity(this, 0, openIntent, pendingFlags)
        } else {
            null
        }

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Vision VPN")
            .setContentText("Connected — $serverName")
            .setSmallIcon(R.drawable.ic_vpn_notification)
            .setOngoing(true)
            .setSilent(true)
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

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Vision VPN Tunnel",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Active VPN connection status"
                setShowBadge(false)
            }
            mgr?.createNotificationChannel(channel)
        }
    }

    @Synchronized
    private fun startTunnel(
        configPath: String,
        mixedPort: Int,
        perAppMode: String = "all",
        perAppList: List<String> = emptyList(),
    ) {
        stopTunnel()

        try {
            // 1. Launch bundled sing-box binary from nativeLibraryDir (SELinux exec-allowed on Android 10+).
            val singboxBin = File(applicationInfo.nativeLibraryDir, "libsingbox.so")
            if (!singboxBin.exists()) {
                Log.e(TAG, "libsingbox.so missing at ${singboxBin.absolutePath}")
                stopSelf()
                return
            }

            val pb = ProcessBuilder(singboxBin.absolutePath, "run", "-c", configPath)
                .directory(filesDir)
                .redirectErrorStream(true)
            singboxProcess = pb.start()

            // Drain sing-box stdout/stderr into logcat so pipes never fill and block.
            val proc = singboxProcess
            Thread {
                try {
                    proc?.inputStream?.bufferedReader()?.forEachLine { line ->
                        Log.i(TAG, "[sing-box] $line")
                    }
                } catch (_: Exception) {
                }
            }.start()

            // Give sing-box a brief moment to bind 127.0.0.1:<mixedPort>.
            Thread.sleep(300)

            // 2. Establish Android VpnService TUN interface, excluding our own package to prevent loops.
            val builder = Builder()
                .setSession("Vision VPN")
                .setMtu(1420)
                .addAddress("198.18.0.1", 30)
                .addRoute("0.0.0.0", 0)
                .addDnsServer("1.1.1.1")
                .addDnsServer("8.8.8.8")

            // Apply Per-App Split Tunneling (always exclude Vision's own package to prevent loops)
            val cleanApps = perAppList.map { it.trim() }.filter { it.isNotEmpty() && it != packageName }
            if (perAppMode == "only" && cleanApps.isNotEmpty()) {
                for (pkg in cleanApps) {
                    try {
                        builder.addAllowedApplication(pkg)
                    } catch (e: Exception) {
                        Log.w(TAG, "addAllowedApplication($pkg) warning: ${e.message}")
                    }
                }
            } else {
                try {
                    builder.addDisallowedApplication(packageName)
                } catch (e: Exception) {
                    Log.w(TAG, "addDisallowedApplication warning: ${e.message}")
                }
                if (perAppMode == "bypass") {
                    for (pkg in cleanApps) {
                        try {
                            builder.addDisallowedApplication(pkg)
                        } catch (e: Exception) {
                            Log.w(TAG, "addDisallowedApplication($pkg) warning: ${e.message}")
                        }
                    }
                }
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setMetered(false)
            }

            val pfd = builder.establish()
            if (pfd == null) {
                Log.e(TAG, "VpnService.Builder.establish() returned null")
                stopTunnel()
                stopSelf()
                return
            }
            tunInterface = pfd

            // 3. Start hev-socks5-tunnel forwarding TUN packets into sing-box's local SOCKS5 port.
            val tproxyConf = File(filesDir, "tproxy.yml")
            tproxyConf.writeText(
                """
                tunnel:
                  mtu: 1420
                  ipv4: 198.18.0.1
                socks5:
                  port: $mixedPort
                  address: 127.0.0.1
                  udp: 'udp'
                misc:
                  task-stack-size: 81920
                  connect-timeout: 5000
                  read-write-timeout: 60000
                  log-level: warn
                """.trimIndent()
            )

            val ok = TProxyService.TProxyStartService(tproxyConf.absolutePath, pfd.fd)
            if (!ok) {
                Log.e(TAG, "TProxyStartService failed")
                stopTunnel()
                stopSelf()
            } else {
                Log.i(TAG, "Vision Android VPN tunnel established (port $mixedPort)")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start Android VPN tunnel", e)
            stopTunnel()
            stopSelf()
        }
    }

    @Synchronized
    private fun stopTunnel() {
        try {
            if (TProxyService.TProxyIsRunning()) {
                TProxyService.TProxyStopService()
            }
        } catch (e: Exception) {
            Log.w(TAG, "TProxyStopService warning: ${e.message}")
        }

        try {
            tunInterface?.close()
        } catch (_: Exception) {
        }
        tunInterface = null

        try {
            singboxProcess?.destroy()
        } catch (_: Exception) {
        }
        singboxProcess = null
    }

    override fun onRevoke() {
        stopTunnel()
        stopSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopTunnel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        super.onDestroy()
    }
}

package app.memotack

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import kotlin.concurrent.thread

/** Makes this phone findable on Wi-Fi and keeps the server connection fresh, for as long as the app is running. */
object Nearby {
    fun start(c: Context) {
        val port = Core.listen()
        Core.run("server_start")
        c.getSystemService(NsdManager::class.java).registerService(
            NsdServiceInfo().apply { serviceName = "Memotack"; serviceType = "_memotack._tcp"; setPort(port) }, NsdManager.PROTOCOL_DNS_SD,
            object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(i: NsdServiceInfo) = Log.add("visible on Wi-Fi, port $port")
                override fun onRegistrationFailed(i: NsdServiceInfo, e: Int) = Log.add("not visible on Wi-Fi, error $e")
                override fun onServiceUnregistered(i: NsdServiceInfo) {}
                override fun onUnregistrationFailed(i: NsdServiceInfo, e: Int) {}
            },
        )
        c.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(n: Network) { runCatching { Core.run("server_now") } }
        })
    }
}

/** Keeps the app running in the background, so changes arrive at once. Its notification is the pin itself. */
class LiveSync : Service() {
    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        val s = Core.state()
        ServiceCompat.startForeground(
            this, Pin.ID, Pin.build(this, s),
            if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE else 0,
        )
        starting = false
        if (!running) Log.add("live sync started")
        running = true
        // The last task may have been finished while this was starting.
        if (!on(this) || !Pin.wanted(s)) stopSelf()
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        Log.add("live sync stopped")
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        super.onDestroy()
        // Puts the pin back when only live sync was switched off.
        val c = applicationContext
        thread { Thread.sleep(200); runCatching { MemotackApp.refresh(c) } }
    }

    companion object {
        @Volatile var running = false
        @Volatile private var starting = false
        private var told = false
        private fun prefs(c: Context) = c.getSharedPreferences("live", Context.MODE_PRIVATE)
        fun on(c: Context) = prefs(c).getBoolean("on", true)
        fun set(c: Context, on: Boolean) { prefs(c).edit(commit = true) { putBoolean("on", on) } }

        /** Runs only while the pin is showing, so no extra notification ever appears. */
        fun match(c: Context, s: State) {
            val want = on(c) && Pin.wanted(s) && Pin.allowed(c)
            if (want && !running && !starting) {
                starting = true
                runCatching { ContextCompat.startForegroundService(c, Intent(c, LiveSync::class.java)) }
                    .onSuccess { told = false }
                    // Android refuses this from the background. The next time the app opens, it works.
                    .onFailure { starting = false; if (!told) Log.add("live sync waits until the app is opened"); told = true }
            } else if (!want && running) c.stopService(Intent(c, LiveSync::class.java))
        }
    }
}

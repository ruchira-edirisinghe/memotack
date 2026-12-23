package app.memotack

import android.app.Application
import android.content.Context
import android.os.Build
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class MemotackApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Log.init(this)
        Core.run("open", "dir" to filesDir.path, "name" to "${Build.MANUFACTURER} ${Build.MODEL}")
        Pin.channels(this)
        Log.add("app process started")
        runCatching { Nearby.start(this) }.onFailure { Log.add("network start failed: ${it.message}") }
        // Whatever changes the data, here or on the PC, the pin, alarms and screen follow.
        thread(name = "watch", isDaemon = true) {
            var seen = 0L
            while (true) {
                runCatching {
                    seen = Core.waitFor(seen)
                    refresh(this)
                    MainActivity.changed()
                    Thread.sleep(120) // one redraw for a burst of synced changes
                }.onFailure { Log.add("refresh failed: ${it.message}"); Thread.sleep(2000) }
            }
        }
        val w = WorkManager.getInstance(this)
        w.enqueueUniquePeriodicWork("check", ExistingPeriodicWorkPolicy.KEEP, PeriodicWorkRequestBuilder<Check>(15, TimeUnit.MINUTES).build())
        w.enqueueUniquePeriodicWork("daily", ExistingPeriodicWorkPolicy.KEEP, PeriodicWorkRequestBuilder<Daily>(6, TimeUnit.HOURS).build())
    }

    companion object {
        @Synchronized fun refresh(c: Context) {
            val s = Core.state()
            Look.apply(c, s)
            LiveSync.match(c, s)
            Pin.show(c, s)
            HomeWidget.show(c, s)
            Alarms.sync(c, s)
        }
    }
}

/** Every 15 minutes: is the pin still there? Puts it back and writes down what it found. */
class Check(c: Context, p: WorkerParameters) : Worker(c, p) {
    override fun doWork(): Result {
        val c = applicationContext
        // Collects what the server holds before Android puts the app to sleep again.
        if (Core.run("state").getJSONObject("server").optBoolean("on")) { Core.run("server_now"); Thread.sleep(15_000) }
        if (Pin.wanted(Core.state()) && Pin.allowed(c)) Log.add(if (Pin.isShown(c)) "check: pin is there" else "check: PIN WAS MISSING, put back")
        MemotackApp.refresh(c)
        return Result.success()
    }
}

/** Frees old files, and backs up daily, or weekly when a PC also holds everything. */
class Daily(c: Context, p: WorkerParameters) : Worker(c, p) {
    override fun doWork(): Result {
        runCatching { Core.run("clean_up") }.onFailure { Log.add("clean-up failed: ${it.message}") }
        val every = if (Core.state().paired) 7L else 1L
        if (Backup.ready(applicationContext) && System.currentTimeMillis() - Backup.last(applicationContext) > every * 86_400_000 - 3_600_000)
            runCatching { Backup.toFolder(applicationContext); Log.add("backup saved") }.onFailure { Log.add("backup failed: ${it.message}") }
        return Result.success()
    }
}

/** Evidence for the two-day test. Holds event names and times only, never task text. */
object Log {
    private lateinit var file: File
    private val fmt = DateTimeFormatter.ofPattern("dd MMM HH:mm:ss")

    fun init(c: Context) { file = File(c.filesDir, "pin.log") }

    @Synchronized fun add(line: String) {
        if (file.length() > 200_000) file.writeText(file.readLines().takeLast(1000).joinToString("\n", postfix = "\n"))
        file.appendText("${LocalDateTime.now().format(fmt)}  $line\n")
    }

    @Synchronized fun read(): List<String> = if (file.exists()) file.readLines().asReversed() else emptyList()
}

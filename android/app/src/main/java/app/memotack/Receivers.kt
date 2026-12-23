package app.memotack

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONObject
import kotlin.concurrent.thread

private fun BroadcastReceiver.work(c: Context, block: () -> Unit) {
    val p = goAsync()
    thread {
        runCatching { block(); MemotackApp.refresh(c.applicationContext) }.onFailure { Log.add("action failed: ${it.message}") }
        p.finish()
    }
}

/** Buttons on the pin and on reminders. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) = work(c) {
        val id = i.data?.lastPathSegment
        when (i.action) {
            DONE -> { Core.run("done", "id" to id); Pin.clearReminder(c, id!!) }
            SNOOZE -> { Core.run("snooze", "id" to id, "minutes" to Core.state().settings.optInt("snooze", 10)); Pin.clearReminder(c, id!!) }
            ADD -> RemoteInput.getResultsFromIntent(i)?.getCharSequence(TEXT)?.toString()?.trim()
                ?.takeIf { it.isNotEmpty() }?.let { Core.add(JSONObject().put("title", it).put("sorted", false)) }
            SWIPED -> Log.add("pin swiped away, put back")
            RING -> {} // refresh rings whatever is due
        }
    }

    companion object {
        const val DONE = "app.memotack.DONE"
        const val SNOOZE = "app.memotack.SNOOZE"
        const val ADD = "app.memotack.ADD"
        const val SWIPED = "app.memotack.SWIPED"
        const val RING = "app.memotack.RING"
        const val TEXT = "text"
    }
}

/** Reboot, app update, clock change, alarm permission change. */
class SystemReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val what = i.action?.substringAfterLast('.') ?: return
        Log.add("system: $what")
        work(c) {}
    }
}

package app.memotack

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import androidx.core.content.edit
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

/** Keeps Android's alarms equal to the open tasks that have a time, and rings what is due. */
object Alarms {
    private const val AGAIN = 10 * 60_000L

    private fun prefs(c: Context) = c.getSharedPreferences("alarms", Context.MODE_PRIVATE)
    private fun am(c: Context) = c.getSystemService(AlarmManager::class.java)

    fun exact(c: Context) = Build.VERSION.SDK_INT < 31 || am(c).canScheduleExactAlarms()

    @Synchronized fun sync(c: Context, s: State) {
        val now = System.currentTimeMillis()
        // Per task: which time it is for, how often it has rung, when it rings next.
        val old = JSONObject(prefs(c).getString("rings", "{}")!!)
        val new = JSONObject()
        for (t in s.open) {
            val due = t.due ?: continue
            val before = old.optJSONObject(t.id)
            val o = if (before != null && before.getLong("due") == due) before else JSONObject().put("due", due).put("n", 0).put("next", due)
            if (before != null && before !== o) Pin.clearReminder(c, t.id)
            val strength = t.strength ?: s.settings.optString("strength", "persistent")
            val most = if (strength == "gentle") 1 else 7
            if (o.getInt("n") < most && o.getLong("next") <= now) {
                if (o.getInt("n") == 0) Log.add("reminder rang ${(now - due) / 1000} s after its time")
                Pin.remind(c, t, s, strength)
                o.put("n", o.getInt("n") + 1).put("next", now + AGAIN)
            }
            if (o.getInt("n") < most) set(c, o.getLong("next"), Pin.action(c, ActionReceiver.RING, t.id))
            new.put(t.id, o)
        }
        for (id in old.keys()) if (!new.has(id)) {
            am(c).cancel(Pin.action(c, ActionReceiver.RING, id))
            Pin.clearReminder(c, id)
        }
        prefs(c).edit(commit = true) { putString("rings", new.toString()) }
        evening(c, s)
    }

    /** Once a day, only when something is still unsorted. */
    private fun evening(c: Context, s: State) {
        val op = Pin.action(c, ActionReceiver.RING, "evening")
        val hour = s.settings.opt("evening").let { if (it == null) 20 else (it as? Number)?.toInt() }
        if (hour == null) return am(c).cancel(op)
        val today = LocalDate.now()
        var at = today.atTime(hour, 0)
        val told = prefs(c).getString("evening", "") == today.toString()
        val now = LocalDateTime.now()
        if (!told && now >= at && now < at.plusHours(3)) {
            val n = s.open.count { !it.sorted }
            if (n > 0) Pin.evening(c, n, s)
            prefs(c).edit(commit = true) { putString("evening", today.toString()) }
        }
        if (now >= at) at = at.plusDays(1)
        am(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), op)
    }

    private fun set(c: Context, at: Long, op: PendingIntent) {
        if (exact(c)) am(c).setAlarmClock(AlarmManager.AlarmClockInfo(at, Pin.open(c, "day")), op)
        else am(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, op)
    }
}

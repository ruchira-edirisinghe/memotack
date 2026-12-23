package app.memotack

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.text.format.DateUtils
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import java.text.DateFormat
import java.util.Date

/** The always-there notification. A plain ongoing notification, so it needs no running service. */
object Pin {
    const val ID = 1
    private const val CHANNEL = "pin"
    private const val REMIND = "remind"
    private const val ALARM = "alarm"

    private fun nm(c: Context) = c.getSystemService(NotificationManager::class.java)

    fun channels(c: Context) {
        nm(c).createNotificationChannel(NotificationChannel(CHANNEL, "Pinned task", NotificationManager.IMPORTANCE_DEFAULT).apply {
            setSound(null, null); enableVibration(false); setShowBadge(false)
        })
        nm(c).createNotificationChannel(NotificationChannel(REMIND, "Reminders", NotificationManager.IMPORTANCE_HIGH))
        nm(c).createNotificationChannel(NotificationChannel(ALARM, "Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
            enableVibration(true)
            setBypassDnd(true)
        })
    }

    fun allowed(c: Context) =
        nm(c).areNotificationsEnabled() && (Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    /** "always", never (false), or by default only while something is waiting. */
    fun wanted(s: State) = when (s.settings.opt("pin")) { false -> false; "always" -> true; else -> s.open.isNotEmpty() }
    fun isShown(c: Context) = nm(c).activeNotifications.any { it.id == ID && it.tag == null }

    fun show(c: Context, s: State) {
        if (!allowed(c)) return
        if (wanted(s)) nm(c).notify(ID, build(c, s)) else nm(c).cancel(ID)
    }

    private fun time(at: Long): String = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))

    fun whenText(c: Context, at: Long): String = DateUtils.formatDateTime(c, at, DateUtils.FORMAT_SHOW_TIME or if (DateUtils.isToday(at)) 0 else DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_ALL)

    private fun base(c: Context, channel: String, s: State) = NotificationCompat.Builder(c, channel)
        .setSmallIcon(R.drawable.ic_pin).setColor(c.getColor(R.color.pin)).apply {
            if (s.settings.optBoolean("hide_locked", false)) {
                setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                setPublicVersion(NotificationCompat.Builder(c, channel).setSmallIcon(R.drawable.ic_pin).setColor(c.getColor(R.color.pin)).setContentTitle("A task is waiting").build())
            } else setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        }

    fun build(c: Context, s: State): Notification {
        val b = base(c, CHANNEL, s)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open(c, "home"))
            .setDeleteIntent(action(c, ActionReceiver.SWIPED, null))
        val now = s.open.firstOrNull()
        val next = s.open.getOrNull(1)
        val more = (s.open.size - 2).coerceAtLeast(0)
        b.setContentTitle(now?.let { "Now: ${it.title}" } ?: "Nothing waiting").setContentText(
            next?.let { "Next: ${it.title}" + (it.due?.let { d -> ", ${time(d)}" } ?: "") + if (more > 0) ". $more more" else "" } ?: "Tap Add when something comes up",
        )
        if (now != null) b.addAction(0, "Done", action(c, ActionReceiver.DONE, now.id))
        // Typing straight into the notification needs a mutable intent. It targets our own receiver only.
        val add = PendingIntent.getBroadcast(
            c, 0, Intent(c, ActionReceiver::class.java).setAction(ActionReceiver.ADD),
            PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0,
        )
        b.addAction(NotificationCompat.Action.Builder(0, "Add", add).addRemoteInput(RemoteInput.Builder(ActionReceiver.TEXT).setLabel("What is it?").build()).build())
        b.addAction(0, "Voice", open(c, "voice"))
        return b.build()
    }

    fun remind(c: Context, t: Task, s: State, strength: String) {
        if (!allowed(c)) return
        val alarm = strength == "alarm"
        val b = base(c, if (alarm) ALARM else REMIND, s)
            .setCategory(if (alarm) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentTitle(t.title).setContentText("It is time. Done, or later?")
            .setContentIntent(open(c, "task:${t.id}"))
            .addAction(0, "Done", action(c, ActionReceiver.DONE, t.id))
            .addAction(0, "Snooze", action(c, ActionReceiver.SNOOZE, t.id))
        if (alarm) {
            val full = PendingIntent.getActivity(c, t.id.hashCode(), Intent(c, AlarmActivity::class.java).putExtra("id", t.id).putExtra("title", t.title), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            b.setFullScreenIntent(full, true).setOngoing(true)
        }
        val n = b.build()
        if (alarm) n.flags = n.flags or Notification.FLAG_INSISTENT
        nm(c).notify(t.id, 2, n)
    }

    fun evening(c: Context, count: Int, s: State) {
        if (!allowed(c)) return
        nm(c).notify("evening", 3, base(c, REMIND, s).setContentTitle(if (count == 1) "1 note to sort" else "$count notes to sort")
            .setContentText("Take a minute to give each one a place").setAutoCancel(true).setContentIntent(open(c, "inbox")).build())
    }

    fun clearReminder(c: Context, id: String) = nm(c).cancel(id, 2)

    fun open(c: Context, to: String): PendingIntent = PendingIntent.getActivity(
        c, to.hashCode(), Intent(c, MainActivity::class.java).putExtra("go", to), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun action(c: Context, what: String, id: String?): PendingIntent = PendingIntent.getBroadcast(
        c, 0, Intent(c, ActionReceiver::class.java).setAction(what).setData(Uri.parse("memotack://task/${id ?: "none"}")),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}

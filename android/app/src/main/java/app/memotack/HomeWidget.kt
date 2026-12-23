package app.memotack

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.toColorInt
import kotlin.concurrent.thread

/** Home screen widget: the current task, and one tap for each kind of memo. */
class HomeWidget : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
        val p = goAsync()
        thread { runCatching { show(c, Core.state()) }; p.finish() }
    }

    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, o: Bundle) = onUpdate(c, m, intArrayOf(id))

    companion object {
        private fun me(c: Context) = ComponentName(c, HomeWidget::class.java)

        fun canAdd(c: Context) = AppWidgetManager.getInstance(c).isRequestPinAppWidgetSupported
        fun add(c: Context) = AppWidgetManager.getInstance(c).requestPinAppWidget(me(c), null, null)

        fun show(c: Context, s: State) {
            val m = AppWidgetManager.getInstance(c)
            for (id in m.getAppWidgetIds(me(c))) {
                val height = m.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
                m.updateAppWidget(id, views(c, s, Look.dark(c), small = height in 1 until 150))
            }
        }

        /** A small widget has room for the memo buttons only. */
        fun views(c: Context, s: State, dark: Boolean, small: Boolean): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget)
            v.setViewVisibility(R.id.w_now, if (small) View.GONE else View.VISIBLE)
            v.setInt(R.id.w_ground, "setBackgroundResource", if (dark) R.drawable.w_ground_dark else R.drawable.w_ground_light)
            val memos = listOf(
                Triple(R.id.w_note, R.id.w_note_t, "text"), Triple(R.id.w_mic, R.id.w_mic_t, "voice"),
                Triple(R.id.w_camera, R.id.w_camera_t, "photo"), Triple(R.id.w_video, R.id.w_video_t, "video"),
            )
            for ((box, label, go) in memos) {
                v.setInt(box, "setBackgroundResource", if (dark) R.drawable.w_card_dark else R.drawable.w_card_light)
                v.setTextColor(label, (if (dark) "#F3F1F8" else "#1A1A1D").toColorInt())
                v.setOnClickPendingIntent(box, Pin.open(c, go))
            }
            v.setViewVisibility(R.id.w_video, if (s.settings.optBoolean("feature_video", true)) View.VISIBLE else View.GONE)
            val now = s.open.firstOrNull()
            v.setTextViewText(R.id.w_title, now?.title ?: "Nothing waiting")
            v.setTextViewText(R.id.w_when, now?.due?.let { Pin.whenText(c, it) } ?: if (now == null) "Add something when it comes up" else "Any time")
            v.setViewVisibility(R.id.w_done, if (now == null) View.GONE else View.VISIBLE)
            if (now != null) v.setOnClickPendingIntent(R.id.w_done, Pin.action(c, ActionReceiver.DONE, now.id))
            v.setOnClickPendingIntent(R.id.w_now, Pin.open(c, now?.let { "task:${it.id}" } ?: "home"))
            return v
        }
    }
}

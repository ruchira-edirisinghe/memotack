package app.memotack

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.graphics.toColorInt

/** The full-screen page of an Alarm-strength reminder. Small and native, so it opens at once. */
class AlarmActivity : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        if (Build.VERSION.SDK_INT < 27) @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val id = intent.getStringExtra("id") ?: return finish()
        val dark = Look.dark(this)
        val dp = resources.displayMetrics.density
        fun button(label: String, back: Int, front: Int, what: String) = Button(this).apply {
            text = label; textSize = 20f; isAllCaps = false; setTextColor(front); typeface = Typeface.DEFAULT_BOLD; stateListAnimator = null
            background = GradientDrawable().apply { cornerRadius = 34 * dp; setColor(back) }
            setOnClickListener { Pin.action(this@AlarmActivity, what, id).send(); finish() }
            layoutParams = LinearLayout.LayoutParams(-1, (68 * dp).toInt()).apply { topMargin = (14 * dp).toInt() }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(Look.ground(dark))
            setPadding((28 * dp).toInt(), (40 * dp).toInt(), (28 * dp).toInt(), (40 * dp).toInt())
            addView(ImageView(context).apply { setImageResource(R.drawable.ic_fg); layoutParams = LinearLayout.LayoutParams((210 * dp).toInt(), (210 * dp).toInt()) })
            addView(TextView(context).apply { text = intent.getStringExtra("title"); textSize = 30f; gravity = Gravity.CENTER; setTextColor(if (dark) Color.WHITE else "#1A1A1D".toColorInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, 0, 0, (30 * dp).toInt()) })
            addView(button("Done", "#C084FC".toColorInt(), "#1F0B36".toColorInt(), ActionReceiver.DONE))
            addView(button("Snooze", (if (dark) "#34303D" else "#E4E1EA").toColorInt(), if (dark) Color.WHITE else "#1A1A1D".toColorInt(), ActionReceiver.SNOOZE))
        })
    }
}

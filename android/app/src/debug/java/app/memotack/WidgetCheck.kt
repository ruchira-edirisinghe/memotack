package app.memotack

import android.app.Activity
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.LinearLayout
import kotlin.concurrent.thread

/** The real widget in light, dark and its smallest size, or with --ez pin true the pinned notification. */
class WidgetCheck : Activity() {
    override fun onResume() {
        super.onResume()
        thread { val s = Core.state(); runOnUiThread { show(s) } }
    }

    private fun show(s: State) {
        val dp = resources.displayMetrics.density
        val all = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(Color.parseColor("#B07A3C")) }
        if (intent.getBooleanExtra("pin", false)) for (night in listOf(false, true)) {
            val c = createConfigurationContext(Configuration(resources.configuration).apply { uiMode = if (night) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO })
            for (layout in listOf(R.layout.pin_small, R.layout.pin_big)) {
                val box = FrameLayout(this).apply { setBackgroundColor(Color.parseColor(if (night) "#232327" else "#FFFFFF")); setPadding((16 * dp).toInt(), (12 * dp).toInt(), (16 * dp).toInt(), (12 * dp).toInt()) }
                box.addView(Pin.card(this, s, layout).apply(c, box))
                all.addView(box, LinearLayout.LayoutParams((344 * dp).toInt(), -2).apply { bottomMargin = (10 * dp).toInt() })
            }
        } else for ((w, h, dark) in listOf(Triple(336, 190, false), Triple(336, 190, true), Triple(250, 110, false), Triple(180, 110, true))) {
            val box = FrameLayout(this)
            box.addView(HomeWidget.views(this, s, dark, small = h < 150).apply(applicationContext, box))
            all.addView(box, LinearLayout.LayoutParams((w * dp).toInt(), (h * dp).toInt()).apply { bottomMargin = (12 * dp).toInt() })
        }
        setContentView(all)
    }
}

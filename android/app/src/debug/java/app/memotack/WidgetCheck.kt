package app.memotack

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.LinearLayout
import kotlin.concurrent.thread

/** The real widget in light, dark and its smallest size. */
class WidgetCheck : Activity() {
    override fun onResume() {
        super.onResume()
        thread { val s = Core.state(); runOnUiThread { show(s) } }
    }

    private fun show(s: State) {
        val dp = resources.displayMetrics.density
        val all = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(Color.parseColor("#B07A3C")) }
        for ((w, h, dark) in listOf(Triple(336, 190, false), Triple(336, 190, true), Triple(250, 110, false), Triple(180, 110, true))) {
            val box = FrameLayout(this)
            box.addView(HomeWidget.views(this, s, dark, small = h < 150).apply(applicationContext, box))
            all.addView(box, LinearLayout.LayoutParams((w * dp).toInt(), (h * dp).toInt()).apply { bottomMargin = (12 * dp).toInt() })
        }
        setContentView(all)
    }
}

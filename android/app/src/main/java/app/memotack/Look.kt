package app.memotack

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import androidx.core.content.edit
import androidx.core.graphics.toColorInt

/** Light or dark: the user's choice in the app, or the phone's own mode. */
object Look {
    private fun prefs(c: Context) = c.getSharedPreferences("look", Context.MODE_PRIVATE)

    fun dark(c: Context): Boolean = when (prefs(c).getString("theme", "system")) {
        "dark" -> true
        "light" -> false
        else -> c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    }

    fun ground(dark: Boolean) = (if (dark) "#131316" else "#F4F3F7").toColorInt()

    /** Remembers the choice, so the opening screen has the right colours before any data is read. */
    fun apply(c: Context, s: State) {
        val theme = s.settings.optString("theme", "system")
        if (prefs(c).getString("theme", "system") == theme) return
        prefs(c).edit(commit = true) { putString("theme", theme) }
        // From Android 12 the system's own splash screen follows it too. AUTO means "follow the phone" here.
        if (Build.VERSION.SDK_INT >= 31) c.getSystemService(UiModeManager::class.java).setApplicationNightMode(
            when (theme) { "dark" -> UiModeManager.MODE_NIGHT_YES; "light" -> UiModeManager.MODE_NIGHT_NO; else -> UiModeManager.MODE_NIGHT_AUTO },
        )
    }
}

package app.memotack

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.widget.Toast
import androidx.core.content.IntentCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.concurrent.thread

/** "Share to Memotack" from any app. Saves at once and stays out of the way. */
class ShareActivity : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val files = if (intent.action == Intent.ACTION_SEND_MULTIPLE) IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        else listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
        thread {
            val said = runCatching {
                require(text.isNotEmpty() || files.isNotEmpty())
                // Another app must not be able to make us read our own private files.
                require(files.all { it.scheme == "content" && it.authority != "app.memotack.files" })
                val line = text.lineSequence().firstOrNull().orEmpty()
                val f = JSONObject().put("title", line.take(120)).put("sorted", false)
                if (text.length > line.length || line.length > 120) f.put("note", text)
                val task = Core.add(f)
                files.forEach { attach(task, it) }
                "Saved to your inbox"
            }.getOrElse { Log.add("share failed: ${it.message}"); "This could not be saved" }
            runOnUiThread { Toast.makeText(applicationContext, said, Toast.LENGTH_SHORT).show(); finish() }
        }
    }
}

/** Copies a file into the app. Photos are made smaller, which also removes where they were taken. */
fun Context.attach(task: String, uri: Uri) {
    var mime = contentResolver.getType(uri) ?: "application/octet-stream"
    var small: ByteArray? = null
    if (mime.startsWith("image/") && Build.VERSION.SDK_INT >= 28) runCatching {
        val b = ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, uri)) { d, i, _ ->
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val k = maxOf(i.size.width, i.size.height) / 2000f
            if (k > 1) d.setTargetSize((i.size.width / k).toInt(), (i.size.height / k).toInt())
        }
        small = ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
        mime = "image/jpeg"
    }
    val token = Core.run("file_begin").getString("token")
    try {
        (small?.inputStream() ?: contentResolver.openInputStream(uri)!!).use { s ->
            val buf = ByteArray(384 * 1024)
            while (true) { val n = s.read(buf); if (n < 0) break; Core.run("file_append", "token" to token, "data" to Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)) }
        }
        val kind = when (mime.substringBefore('/')) { "image" -> "photo"; "video" -> "video"; "audio" -> "voice"; else -> "file" }
        Core.run("file_end", "token" to token, "fields" to JSONObject().put("task", task).put("kind", kind).put("mime", mime))
    } catch (e: Exception) { Core.run("file_cancel", "token" to token); throw e }
}

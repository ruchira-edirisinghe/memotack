package app.memotack

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.LayerDrawable
import android.view.Gravity
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts as Ask
import androidx.core.content.FileProvider
import androidx.core.graphics.drawable.toDrawable
import androidx.core.net.toUri
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.lang.ref.WeakReference
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import kotlin.concurrent.thread

/** Shows the shared screens and answers what only Android can do. */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private val pool = Executors.newFixedThreadPool(3)
    private var ready = false
    private var go: String? = null

    private var answer = ArrayBlockingQueue<Any>(1)
    private var picking: ValueCallback<Array<Uri>>? = null
    private var shot: File? = null
    private var micWanted: PermissionRequest? = null

    private val permission = registerForActivityResult(Ask.RequestPermission()) { answer.offer(it) }
    private val folder = registerForActivityResult(Ask.OpenDocumentTree()) { answer.offer(it ?: Unit) }
    private val create = registerForActivityResult(Ask.CreateDocument("application/octet-stream")) { answer.offer(it ?: Unit) }
    private val choose = registerForActivityResult(Ask.OpenDocument()) { answer.offer(it ?: Unit) }
    private val mic = registerForActivityResult(Ask.RequestPermission()) { ok ->
        micWanted?.let { if (ok) it.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else it.deny() }
        micWanted = null
    }
    private val pick = registerForActivityResult(Ask.StartActivityForResult()) { r ->
        val taken = shot?.takeIf { it.length() > 0 }?.let { FileProvider.getUriForFile(this, "app.memotack.files", it) }
        val uri = if (r.resultCode == RESULT_OK) r.data?.data ?: taken else null
        picking?.onReceiveValue(uri?.let { arrayOf(it) })
        picking = null
    }

    /** Photo or video straight from the home screen widget, without waiting for the page. */
    private val snap = registerForActivityResult(Ask.StartActivityForResult()) { r ->
        val f = shot?.takeIf { r.resultCode == RESULT_OK && it.length() > 0 } ?: return@registerForActivityResult
        thread {
            val said = runCatching {
                attach(Core.add(JSONObject().put("title", "").put("sorted", false)), FileProvider.getUriForFile(this, "app.memotack.files", f))
                "Saved to your inbox"
            }.getOrElse { Log.add("capture failed: ${it.message}"); "This could not be saved" }
            f.delete()
            runOnUiThread { Toast.makeText(applicationContext, said, Toast.LENGTH_SHORT).show() }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("shot", shot?.path)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        go = target(intent)
        shot = savedInstanceState?.getString("shot")?.let { File(it) }
        // Old camera files are copies; the saved ones live in the core.
        if (savedInstanceState == null) File(cacheDir, "capture").deleteRecursively()
        val assets = WebViewAssetLoader.Builder().addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = true
            settings.textZoom = 100
            overScrollMode = WebView.OVER_SCROLL_NEVER
            addJavascriptInterface(Bridge(), "MemotackHost")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? =
                    if (r.url.host == HOST && r.url.path.orEmpty().startsWith("/file/")) file(r) else assets.shouldInterceptRequest(r.url)

                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = r.url.host != HOST

                // Android can stop the page to free memory. Without this the whole app would close with it.
                override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean { recreate(); return true }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(r: PermissionRequest) {
                    if (r.origin.host != HOST || PermissionRequest.RESOURCE_AUDIO_CAPTURE !in r.resources) return r.deny()
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) r.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    else { micWanted = r; mic.launch(Manifest.permission.RECORD_AUDIO) }
                }

                override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                    picking?.onReceiveValue(null)
                    picking = cb
                    return runCatching { pick.launch(chooser(p.acceptTypes.flatMap { it.split(",") }.filter { it.isNotBlank() }, p.isCaptureEnabled)); true }.getOrElse { picking = null; false }
                }
            }
        }
        setContentView(web)
        paint()
        if (savedInstanceState == null) deliver()
        web.loadUrl("https://$HOST/index.html?dark=${if (Look.dark(this)) 1 else 0}")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = web.evaluateJavascript("window.__back?.()") { if (it != "true") moveTaskToBack(true) }
        })
        current = WeakReference(this)
    }

    /** The bars, the ground behind the page and the page itself, in one look. */
    private fun paint() {
        val dark = Look.dark(this)
        // Until the page is drawn it stays see-through, so the logo behind it shows.
        if (ready) window.decorView.setBackgroundColor(Look.ground(dark))
        else window.decorView.background = LayerDrawable(arrayOf(Look.ground(dark).toDrawable(), getDrawable(R.drawable.ic_fg))).apply {
            val size = (200 * resources.displayMetrics.density).toInt()
            setLayerSize(1, size, size)
            setLayerGravity(1, Gravity.CENTER)
        }
        web.setBackgroundColor(if (ready) Look.ground(dark) else Color.TRANSPARENT)
        WindowCompat.getInsetsController(window, web).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
        web.evaluateJavascript("window.__dark?.($dark)", null)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        paint()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        go = target(intent)
        deliver()
    }

    override fun onResume() {
        super.onResume()
        pool.execute { runCatching { Core.run("server_now"); MemotackApp.refresh(applicationContext) } }
    }

    override fun onDestroy() {
        web.destroy()
        pool.shutdown()
        super.onDestroy()
    }

    private fun target(i: Intent) = when (i.action) { "app.memotack.VOICE" -> "voice"; "app.memotack.TEXT" -> "text"; else -> i.getStringExtra("go") }

    private fun deliver() {
        val to = go ?: return
        if (to == "photo" || to == "video") {
            go = null
            runCatching { snap.launch(camera(to == "video")) }.onFailure { Toast.makeText(this, "No camera app was found", Toast.LENGTH_SHORT).show() }
            return
        }
        if (ready) { go = null; web.evaluateJavascript("window.__go?.(${JSONObject.quote(to)})", null) }
    }

    /** The camera app, writing into a private file of ours. */
    private fun camera(video: Boolean): Intent {
        val f = File(File(cacheDir, "capture").apply { mkdirs() }, "${System.currentTimeMillis()}." + if (video) "mp4" else "jpg").also { shot = it }
        val uri = FileProvider.getUriForFile(this, "app.memotack.files", f)
        return Intent(if (video) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri).putExtra(MediaStore.EXTRA_DURATION_LIMIT, 180).putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION).apply { clipData = ClipData.newRawUri("", uri) }
    }

    private fun chooser(types: List<String>, capture: Boolean): Intent {
        shot = null
        if (capture) return camera(types.any { it.startsWith("video") })
        val get = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(types.singleOrNull() ?: "*/*")
        if (types.size > 1) get.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        return get
    }

    /** Serves photos, voice notes and videos to the screens, with seeking. */
    private fun file(r: WebResourceRequest): WebResourceResponse {
        val none = WebResourceResponse("text/plain", null, 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        val f = runCatching { File(Core.run("file_path", "sha" to r.url.lastPathSegment).getString("path")) }.getOrNull()?.takeIf { it.exists() } ?: return none
        val mime = r.url.getQueryParameter("m") ?: "application/octet-stream"
        val size = f.length()
        val range = r.requestHeaders.entries.find { it.key.equals("range", true) }?.value?.let { Regex("""bytes=(\d+)-(\d*)""").find(it) }
        if (range == null) return WebResourceResponse(mime, null, 200, "OK", mapOf("Accept-Ranges" to "bytes", "Content-Length" to "$size"), f.inputStream())
        val from = range.groupValues[1].toLong()
        if (from >= size) return WebResourceResponse(mime, null, 416, "Bad range", mapOf("Content-Range" to "bytes */$size"), ByteArrayInputStream(ByteArray(0)))
        val to = range.groupValues[2].toLongOrNull()?.coerceAtMost(size - 1) ?: (size - 1)
        val s = f.inputStream().apply { channel.position(from) }
        val part = object : InputStream() {
            var left = to - from + 1
            override fun read(): Int = if (left <= 0) -1 else s.read().also { left-- }
            override fun read(b: ByteArray, o: Int, n: Int): Int = if (left <= 0) -1 else s.read(b, o, minOf(n.toLong(), left).toInt()).also { if (it > 0) left -= it }
            override fun close() = s.close()
        }
        return WebResourceResponse(mime, null, 206, "Partial Content", mapOf("Accept-Ranges" to "bytes", "Content-Range" to "bytes $from-$to/$size", "Content-Length" to "${to - from + 1}"), part)
    }

    inner class Bridge {
        /** Answers later through window.__reply, so the screen never waits. */
        @JavascriptInterface fun send(id: Int, input: String) {
            runCatching {
                pool.execute {
                    val o = JSONObject(input)
                    val what = o.getString("do")
                    val out = if (what.startsWith("native.")) runCatching { native(what.drop(7), o).toString() }.getOrElse { JSONObject().put("error", it.message ?: "Something went wrong").toString() } else Core.call(input)
                    runOnUiThread {
                        if (isDestroyed) return@runOnUiThread
                        web.evaluateJavascript("window.__reply($id,$out)", null)
                        if (!ready && what == "state") { ready = true; paint(); web.postDelayed({ deliver() }, 1700) }
                    }
                }
            }
        }
    }

    private fun <T> ask(l: ActivityResultLauncher<T>, v: T): Any {
        answer = ArrayBlockingQueue(1)
        runOnUiThread { runCatching { l.launch(v) }.onFailure { answer.offer(Unit) } }
        return answer.take()
    }

    private fun setting(action: String, own: Boolean = true) = runOnUiThread {
        try { startActivity(Intent(action).apply { if (own) data = "package:$packageName".toUri() }) }
        catch (e: ActivityNotFoundException) { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri())) }
    }

    private fun browse(page: String) = runOnUiThread {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, page.toUri())) }.onFailure { Toast.makeText(this, "No browser was found", Toast.LENGTH_SHORT).show() }
    }

    private fun native(what: String, o: JSONObject): JSONObject {
        val r = JSONObject()
        when (what) {
            "status" -> r.put("platform", "android").put("notifications", Pin.allowed(this)).put("exact", Alarms.exact(this))
                .put("fullscreen", Build.VERSION.SDK_INT < 34 || getSystemService(NotificationManager::class.java).canUseFullScreenIntent())
                .put("battery", getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName))
                .put("live", LiveSync.on(this)).put("can_widget", HomeWidget.canAdd(this)).put("folder", Backup.folder(this)).put("last_backup", Backup.last(this)).put("has_password", Backup.ready(this))
            "ask_notifications" -> {
                val asked = if (Build.VERSION.SDK_INT >= 33) ask(permission, Manifest.permission.POST_NOTIFICATIONS) == true else false
                if (!asked && !Pin.allowed(this)) runOnUiThread { startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)) }
                MemotackApp.refresh(this)
            }
            "ask_exact" -> if (Build.VERSION.SDK_INT >= 31) setting(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
            "ask_fullscreen" -> if (Build.VERSION.SDK_INT >= 34) setting(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
            "ask_battery" -> setting(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS, own = false)
            "live" -> { LiveSync.set(this, o.getBoolean("on")); MemotackApp.refresh(this) }
            "add_widget" -> HomeWidget.add(this)
            // The only pages this app ever opens: Cloudflare's own form, filled in with the two permissions the server needs, and the maker's portfolio.
            "open_cloudflare" -> browse(CLOUDFLARE)
            "open_portfolio" -> browse(PORTFOLIO)
            "log" -> r.put("lines", JSONArray(Log.read().take(300)))
            "backup_setup" -> (ask(folder, null) as? Uri)?.let { Backup.setUp(this, o.getString("password"), it); Backup.toFolder(this); r.put("saved", true) }
            "backup_now" -> { Backup.toFolder(this); r.put("saved", true) }
            "backup_copy" -> (ask(create, Backup.name()) as? Uri)?.let { Backup.write(this, it); r.put("saved", true) }
            "backup_forget" -> Backup.forget(this)
            "restore" -> (ask(choose, arrayOf("*/*")) as? Uri)?.let { uri ->
                val f = File(cacheDir, "restore.memotack")
                try {
                    contentResolver.openInputStream(uri)!!.use { i -> f.outputStream().use { i.copyTo(it) } }
                    r.put("tasks", Core.run("restore", "path" to f.path, "password" to o.getString("password"), "replace" to o.optBoolean("replace")).getInt("tasks"))
                } finally { f.delete() }
            }
            else -> error("Not available on this phone")
        }
        return r
    }

    companion object {
        private const val PORTFOLIO = "https://ruchira-edirisinghe.github.io/"
        private const val CLOUDFLARE = "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=Memotack"
        private const val HOST = "appassets.androidplatform.net"
        private var current = WeakReference<MainActivity>(null)
        fun changed() { current.get()?.let { a -> a.runOnUiThread { if (!a.isDestroyed) { a.paint(); a.web.evaluateJavascript("window.__changed?.()", null) } } } }
    }
}

package app.memotack

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.documentfile.provider.DocumentFile
import java.io.File
import java.security.KeyStore
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypted backup files in a folder the user picked. */
object Backup {
    private const val KEY = "backup"
    private const val TYPE = "application/octet-stream"
    private fun prefs(c: Context) = c.getSharedPreferences("backup", Context.MODE_PRIVATE)

    fun ready(c: Context) = prefs(c).contains("pw") && prefs(c).contains("folder")
    fun last(c: Context) = prefs(c).getLong("last", 0)
    fun folder(c: Context): String? = prefs(c).getString("folder", null)?.let { Uri.decode(it).substringAfterLast(':').ifEmpty { "Chosen folder" } }
    fun name() = "Memotack ${LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH-mm-ss"))}.memotack"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(KEY, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes("GCM").setEncryptionPaddings("NoPadding").build())
        }.generateKey()
    }

    fun setUp(c: Context, password: String, folder: Uri) {
        c.contentResolver.takePersistableUriPermission(folder, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        val x = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        prefs(c).edit(commit = true) { putString("pw", Base64.encodeToString(x.iv + x.doFinal(password.toByteArray()), Base64.NO_WRAP)); putString("folder", folder.toString()) }
    }

    fun forget(c: Context) { prefs(c).edit(commit = true) { clear() } }

    private fun password(c: Context): String {
        val b = Base64.decode(prefs(c).getString("pw", null) ?: error("Set up backup first"), Base64.NO_WRAP)
        val x = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12)) }
        return String(x.doFinal(b, 12, b.size - 12))
    }

    private fun make(c: Context): File = File(c.cacheDir, "backup.memotack").also { Core.run("backup", "path" to it.path, "password" to password(c), "videos" to false) }

    fun toFolder(c: Context) {
        val dir = DocumentFile.fromTreeUri(c, (prefs(c).getString("folder", null) ?: error("Set up backup first")).toUri())
        check(dir != null && dir.canWrite()) { "The backup folder is not available. Choose it again." }
        val doc = dir.createFile(TYPE, name()) ?: error("The backup folder cannot be written to")
        try { write(c, doc.uri) } catch (e: Exception) { doc.delete(); throw e }
        prune(dir)
    }

    fun write(c: Context, to: Uri) {
        val f = make(c)
        try { c.contentResolver.openOutputStream(to, "wt")!!.use { o -> f.inputStream().use { it.copyTo(o) } } } finally { f.delete() }
        prefs(c).edit(commit = true) { putLong("last", System.currentTimeMillis()) }
    }

    /** Keeps the newest 7, then one a week for 4 more weeks. Touches only files this app named. */
    private fun prune(dir: DocumentFile) {
        val ours = dir.listFiles().filter { it.name?.matches(Regex("""Memotack \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.memotack""")) == true }.sortedByDescending { it.name }
        val weekly = ours.drop(7).groupBy { it.lastModified() / (7 * 86_400_000L) }.values.map { it.first() }.take(4).toSet()
        ours.drop(7).filter { it !in weekly }.forEach { it.delete() }
    }
}

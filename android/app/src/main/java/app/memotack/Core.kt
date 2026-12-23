package app.memotack

import org.json.JSONArray
import org.json.JSONObject

class Task(o: JSONObject, val files: List<String>) {
    val id: String = o.getString("id")
    val title: String = o.optString("title").ifBlank {
        when (files.firstOrNull()) { "photo" -> "Photo"; "video" -> "Video"; "file" -> "File"; else -> "Voice note" }
    }
    val due: Long? = if (o.isNull("due")) null else o.getLong("due")
    val strength: String? = if (o.isNull("strength")) null else o.getString("strength")
    val sorted = o.optBoolean("sorted")
    val open = o.optString("status") == "open"
    private val list = o.optJSONArray("steps")
    val steps = list?.length() ?: 0
    val stepsDone = (0 until steps).count { list!!.getJSONObject(it).optBoolean("done") }
}

class State(o: JSONObject) {
    private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
    val settings: JSONObject = o.getJSONObject("settings")
    val open: List<Task>
    val paired = o.getJSONArray("peers").length() > 0

    init {
        val files = o.getJSONArray("files").objects().groupBy({ it.optString("task") }, { it.optString("kind") })
        open = o.getJSONArray("tasks").objects().map { Task(it, files[it.getString("id")].orEmpty()) }.filter { it.open }
    }
}

/** The shared Rust core. Works with no screen open. */
object Core {
    init { System.loadLibrary("memotack_core") }

    @JvmStatic external fun call(input: String): String

    fun run(what: String, vararg args: Pair<String, Any?>): JSONObject {
        val o = JSONObject().put("do", what)
        args.forEach { (k, v) -> o.put(k, v ?: JSONObject.NULL) }
        val r = JSONObject(call(o.toString()))
        if (r.has("error")) error(r.getString("error"))
        return r
    }

    fun state() = State(run("state"))
    fun add(fields: JSONObject): String = run("add", "fields" to fields).getString("id")
    fun waitFor(since: Long): Long = run("wait", "since" to since).getLong("version")
    fun listen(): Int = run("listen").getInt("port")
}

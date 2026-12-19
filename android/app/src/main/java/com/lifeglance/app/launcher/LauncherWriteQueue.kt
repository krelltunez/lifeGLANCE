package com.lifeglance.app.launcher

import org.json.JSONArray
import org.json.JSONObject

/**
 * The launcher's queue of writes, as JSON text. Pure: tested on the JVM.
 *
 * The page reads the queue and then acknowledges each write it has saved, so a
 * write outlives a page that is closed or killed before saving it. The next
 * page gets it again and dedupes on the client id.
 */
object LauncherWriteQueue {

    fun parse(json: String?): JSONArray =
        try { JSONArray(json ?: "[]") } catch (e: Exception) { JSONArray() }

    /**
     * [queue] with [entry] at its end, holding at most [max]. A write the
     * launcher sent again, not having seen it land, is not queued twice.
     */
    fun append(queue: String?, entry: JSONObject, max: Int): String {
        val arr = parse(queue)
        val id = entry.optString("clientId")
        for (i in 0 until arr.length()) {
            if (arr.optJSONObject(i)?.optString("clientId") == id) return arr.toString()
        }
        arr.put(entry)
        while (arr.length() > max) arr.remove(0)
        return arr.toString()
    }

    /** [queue] without the writes whose client id is in [ids]. */
    fun ack(queue: String?, ids: JSONArray): String {
        val done = (0 until ids.length()).mapTo(HashSet()) { ids.optString(it) }
        val kept = JSONArray()
        val arr = parse(queue)
        for (i in 0 until arr.length()) {
            val e = arr.optJSONObject(i) ?: continue
            if (e.optString("clientId") !in done) kept.put(e)
        }
        return kept.toString()
    }
}

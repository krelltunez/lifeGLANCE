package com.lifeglance.app.launcher

import org.json.JSONArray
import org.json.JSONObject

/**
 * The launcher snapshot (src/utils/launcherSnapshot.js) as the rows
 * [LauncherProvider] serves: each row a collection's JSON object and its id.
 * Pure over the JSON text, so the mapping is tested on the JVM.
 *
 * Collections: `milestones`, `chapters` and `categories` (arrays of objects
 * with an `id`), and `meta` (one row: version, the stamps, the birth date and
 * the writes that landed).
 */
object LauncherSnapshotRows {

    const val AUTHORITY = "com.lifeglance.app.launcher"

    val COLLECTIONS: Set<String> = setOf("meta", "milestones", "chapters", "categories")

    /** The cursor's columns: a row number, the row's id, and the row as JSON. */
    val COLUMNS = arrayOf("_id", "id", "json")

    private val META_KEYS = listOf("version", "updatedAt", "timezone", "today", "birthDate", "handledWrites")

    data class Row(val id: String, val json: String)

    /**
     * The rows of [collection], or null for one that doesn't exist. Nothing has
     * been pushed until the app has a timeline to show, and then every
     * collection is empty, `meta` included: the launcher reads that as "no
     * lifeGLANCE data yet".
     */
    fun rows(snapshotJson: String?, collection: String, heartbeatJson: String? = null, rendererAlive: Boolean? = null): List<Row>? {
        if (collection !in COLLECTIONS) return null
        val root = parse(snapshotJson) ?: return emptyList()
        if (collection == "meta") {
            val meta = JSONObject()
            for (key in META_KEYS) if (root.has(key)) meta.put(key, root.get(key))
            parse(heartbeatJson)?.let { hb -> for (key in hb.keys()) meta.put(key, hb.get(key)) }
            rendererAlive?.let { meta.put("rendererAlive", it) }
            return listOf(Row("meta", meta.toString()))
        }
        val arr: JSONArray = root.optJSONArray(collection) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let { Row(it.optString("id", i.toString()), it.toString()) }
        }
    }

    private fun parse(json: String?): JSONObject? =
        json?.let { try { JSONObject(it) } catch (e: Exception) { null } }
}

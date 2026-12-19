package com.lifeglance.app.launcher

import android.annotation.SuppressLint
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Where the launcher integration keeps its own state
 * (docs/launcher-integration.md), apart from the widgets': the snapshot the web
 * layer pushed, its stamps, and the launcher's writes waiting for the web layer.
 * Left out of cloud backup (res/xml/backup_rules.xml).
 */
object LauncherStore {
    private const val PREFS = "lifeglance_launcher"
    private const val KEY_SNAPSHOT = "snapshot"
    private const val KEY_HEARTBEAT = "heartbeat"
    private const val KEY_QUEUE = "queue"
    private const val QUEUE_MAX = 200

    // The receiver appends on the main thread while the page reads and acks on a bridge thread.
    private val lock = Any()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun readSnapshot(context: Context): String? = prefs(context).getString(KEY_SNAPSHOT, null)
    fun writeSnapshot(context: Context, json: String) = prefs(context).edit().putString(KEY_SNAPSHOT, json).apply()

    fun readHeartbeat(context: Context): String? = prefs(context).getString(KEY_HEARTBEAT, null)

    /** Merges `{checkedAt, syncedAt}`: a stamp not named keeps its last value. */
    fun mergeHeartbeat(context: Context, json: String) {
        val incoming = try { JSONObject(json) } catch (e: Exception) { return }
        synchronized(lock) {
            val merged = readHeartbeat(context)?.let { try { JSONObject(it) } catch (e: Exception) { null } } ?: JSONObject()
            for (key in incoming.keys()) merged.put(key, incoming.get(key))
            prefs(context).edit().putString(KEY_HEARTBEAT, merged.toString()).apply()
        }
    }

    /**
     * Queues one write. Committed rather than applied, so it is on disk before
     * the receiver returns: the process may not outlive it.
     */
    @SuppressLint("ApplySharedPref")
    fun enqueue(context: Context, entry: JSONObject) = synchronized(lock) {
        val queue = LauncherWriteQueue.append(prefs(context).getString(KEY_QUEUE, null), entry, QUEUE_MAX)
        prefs(context).edit().putString(KEY_QUEUE, queue).commit()
        Unit
    }

    /** The queued writes, oldest first. They stay queued until [ack]. */
    fun queued(context: Context): String =
        synchronized(lock) { LauncherWriteQueue.parse(prefs(context).getString(KEY_QUEUE, null)).toString() }

    @SuppressLint("ApplySharedPref")
    fun ack(context: Context, ids: JSONArray) = synchronized(lock) {
        val queue = LauncherWriteQueue.ack(prefs(context).getString(KEY_QUEUE, null), ids)
        prefs(context).edit().putString(KEY_QUEUE, queue).commit()
        Unit
    }
}

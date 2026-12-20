package com.lifeglance.app.launcher

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class LauncherWriteQueueTest {
    private fun entry(id: String) = JSONObject().put("action", LauncherIntentReceiver.ACTION_CREATE).put("clientId", id)
    private fun queueOf(vararg ids: String) = ids.fold<String, String?>(null) { q, id -> LauncherWriteQueue.append(q, entry(id), 200) }
    private fun ids(json: String?) = LauncherWriteQueue.parse(json).let { a -> (0 until a.length()).map { a.getJSONObject(it).getString("clientId") } }

    @Test
    fun `writes queue in order, and one sent again is not queued twice`() {
        assertEquals(listOf("a", "b"), ids(queueOf("a", "b")))
        assertEquals(listOf("a", "b"), ids(queueOf("a", "b", "a")))
    }

    @Test
    fun `a full queue drops its oldest`() {
        val q = LauncherWriteQueue.append(LauncherWriteQueue.append(LauncherWriteQueue.append(null, entry("a"), 2), entry("b"), 2), entry("c"), 2)
        assertEquals(listOf("b", "c"), ids(q))
    }

    @Test
    fun `an ack removes only the writes it names`() {
        assertEquals(listOf("b"), ids(LauncherWriteQueue.ack(queueOf("a", "b", "c"), JSONArray("""["a","c","unknown"]"""))))
        assertEquals(listOf("a"), ids(LauncherWriteQueue.ack(queueOf("a"), JSONArray())))
    }

    @Test
    fun `nothing queued, or anything unreadable, is an empty queue`() {
        assertEquals(0, LauncherWriteQueue.parse(null).length())
        assertEquals(0, LauncherWriteQueue.parse("not json").length())
        assertEquals("[]", LauncherWriteQueue.ack(null, JSONArray("""["a"]""")))
    }
}

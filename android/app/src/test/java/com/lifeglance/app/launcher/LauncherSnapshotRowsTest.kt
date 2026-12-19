package com.lifeglance.app.launcher

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LauncherSnapshotRowsTest {
    private val snapshot = """{"version":1,"updatedAt":"2026-12-18T09:00:00Z","timezone":"America/Chicago","today":"2026-12-18",
        "birthDate":"1974-04-11","handledWrites":[{"clientId":"w1","action":"create","entityId":"w1"}],
        "milestones":[{"id":"m1","title":"Moved house","date":"2020-06-01"},{"id":"m2","title":"Trip","date":"2027-02-01"}],
        "chapters":[{"id":"c1","title":"Chicago","start":"2018-01-01","end":null}],
        "categories":[{"id":"home","label":"home","color":"#38B2AC"}]}"""

    @Test
    fun `each collection serves its own objects by id`() {
        assertEquals(listOf("m1", "m2"), LauncherSnapshotRows.rows(snapshot, "milestones")!!.map { it.id })
        assertEquals(listOf("c1"), LauncherSnapshotRows.rows(snapshot, "chapters")!!.map { it.id })
        assertEquals("#38B2AC", JSONObject(LauncherSnapshotRows.rows(snapshot, "categories")!!.single().json).getString("color"))
        assertTrue(JSONObject(LauncherSnapshotRows.rows(snapshot, "chapters")!!.single().json).isNull("end"))
    }

    @Test
    fun `meta carries the birth date, the landed writes and the stamps, not the collections`() {
        val meta = JSONObject(LauncherSnapshotRows.rows(snapshot, "meta", """{"checkedAt":"2026-12-18T10:00:00Z"}""", rendererAlive = false)!!.single().json)
        assertEquals("1974-04-11", meta.getString("birthDate"))
        assertEquals("w1", meta.getJSONArray("handledWrites").getJSONObject(0).getString("clientId"))
        assertEquals("2026-12-18T10:00:00Z", meta.getString("checkedAt"))
        assertFalse(meta.getBoolean("rendererAlive"))
        assertFalse(meta.has("milestones"))
    }

    @Test
    fun `before the first push every collection is empty, and an unknown one is null`() {
        for (c in LauncherSnapshotRows.COLLECTIONS) {
            assertEquals(c, emptyList<LauncherSnapshotRows.Row>(), LauncherSnapshotRows.rows(null, c, """{"checkedAt":"x"}"""))
            assertEquals(c, emptyList<LauncherSnapshotRows.Row>(), LauncherSnapshotRows.rows("not json", c))
        }
        assertNull(LauncherSnapshotRows.rows(snapshot, "media"))
    }
}

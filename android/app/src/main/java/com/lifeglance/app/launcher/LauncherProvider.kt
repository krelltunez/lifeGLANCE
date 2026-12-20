package com.lifeglance.app.launcher

import android.content.ContentProvider
import android.content.ContentValues
import android.content.UriMatcher
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri

/**
 * The read-only face of the launcher snapshot (docs/launcher-integration.md):
 * `content://com.lifeglance.app.launcher/<collection>` serves the rows
 * [LauncherSnapshotRows] maps out of the JSON the web layer pushed through
 * [LauncherBridgePlugin]. Every push notifies the authority, so an observer on
 * it sees every change without polling.
 *
 * Guarded in the manifest by `com.lifeglance.permission.LAUNCHER`. Nothing is
 * written here: writes go through [LauncherIntentReceiver].
 */
class LauncherProvider : ContentProvider() {

    private val matcher = UriMatcher(UriMatcher.NO_MATCH).apply {
        for (c in LauncherSnapshotRows.COLLECTIONS) addURI(LauncherSnapshotRows.AUTHORITY, c, 1)
    }

    override fun onCreate(): Boolean = true

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, selectionArgs: Array<String>?, sortOrder: String?): Cursor? {
        if (matcher.match(uri) != 1) return null
        val ctx = context ?: return null
        val rows = LauncherSnapshotRows.rows(
            LauncherStore.readSnapshot(ctx),
            uri.lastPathSegment ?: return null,
            heartbeatJson = LauncherStore.readHeartbeat(ctx),
            rendererAlive = LauncherBridgePlugin.rendererAlive,
        ) ?: return null
        return MatrixCursor(LauncherSnapshotRows.COLUMNS, rows.size).apply {
            rows.forEachIndexed { i, row -> addRow(arrayOf<Any?>(i, row.id, row.json)) }
            setNotificationUri(ctx.contentResolver, CONTENT_URI)
        }
    }

    override fun getType(uri: Uri): String? =
        if (matcher.match(uri) == 1) "vnd.android.cursor.dir/vnd.lifeglance.${uri.lastPathSegment}" else null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("read-only")
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?): Int = throw UnsupportedOperationException("read-only")
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int = throw UnsupportedOperationException("read-only")

    companion object {
        /** Observers register here and every push notifies it. */
        val CONTENT_URI: Uri = Uri.parse("content://${LauncherSnapshotRows.AUTHORITY}")
    }
}

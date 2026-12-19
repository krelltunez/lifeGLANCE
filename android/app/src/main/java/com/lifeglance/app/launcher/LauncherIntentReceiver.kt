package com.lifeglance.app.launcher

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import org.json.JSONObject

/**
 * GLANCElauncher's write entry point (docs/launcher-integration.md), behind
 * `com.lifeglance.permission.LAUNCHER`. One action, `CREATE`: a milestone, as a
 * JSON `payload` extra and a `clientId` extra that becomes the milestone's id.
 *
 * The timeline lives in the WebView, which native code cannot write, so the
 * write is queued ([LauncherStore]) and the page is told if one is running.
 * Otherwise it waits for lifeGLANCE to be opened next: nothing here starts the
 * app in the background.
 */
class LauncherIntentReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != ACTION_CREATE) return
        val clientId = intent.getStringExtra("clientId")?.takeIf { it.isNotBlank() }
        if (clientId == null) {
            Log.w(TAG, "Dropped $action: no clientId")
            return
        }
        // Re-serialised through JSONObject, so a crafted payload cannot inject structure.
        val payload = try {
            intent.getStringExtra("payload")?.let { JSONObject(it) } ?: JSONObject()
        } catch (e: Exception) {
            JSONObject()
        }
        LauncherStore.enqueue(
            context,
            JSONObject()
                .put("action", action)
                .put("payload", payload)
                .put("clientId", clientId)
                .put("receivedAt", System.currentTimeMillis()),
        )
        LauncherBridgePlugin.announceWrite()
    }

    companion object {
        private const val TAG = "LauncherIntents"
        const val ACTION_CREATE = "com.lifeglance.app.launcher.CREATE"
    }
}

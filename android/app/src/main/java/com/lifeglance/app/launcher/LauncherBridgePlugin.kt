package com.lifeglance.app.launcher

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray

/**
 * The web layer's side of the GLANCElauncher integration
 * (src/native/launcherBridge.js, docs/launcher-integration.md). Registered in
 * MainActivity.
 *
 *   updateSnapshot()       store the snapshot and notify the provider's observers
 *   touchHeartbeat()       merge the stamps
 *   drainPendingIntents()  the launcher's queued writes; they stay queued until acked
 *   ackIntents()           take handled writes off the queue
 *   `pendingIntent` event  a write arrived while the page was running
 */
@CapacitorPlugin(name = "LauncherBridge")
class LauncherBridgePlugin : Plugin() {

    override fun load() {
        running = this
    }

    override fun handleOnDestroy() {
        // A recreated activity has already loaded its own by the time the old one goes.
        if (running === this) running = null
    }

    private fun announceChange() = context.contentResolver.notifyChange(LauncherProvider.CONTENT_URI, null)

    @PluginMethod
    fun updateSnapshot(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("missing json")
        LauncherStore.writeSnapshot(context, json)
        announceChange()
        call.resolve()
    }

    @PluginMethod
    fun touchHeartbeat(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("missing json")
        LauncherStore.mergeHeartbeat(context, json)
        announceChange()
        call.resolve()
    }

    @PluginMethod
    fun drainPendingIntents(call: PluginCall) {
        call.resolve(JSObject().put("intents", LauncherStore.queued(context)))
    }

    @PluginMethod
    fun ackIntents(call: PluginCall) {
        val ids = try { JSONArray(call.getString("ids") ?: "[]") } catch (e: Exception) { JSONArray() }
        LauncherStore.ack(context, ids)
        call.resolve()
    }

    companion object {
        /** The plugin of the page in this process; a dead process has none by construction. */
        @Volatile
        private var running: LauncherBridgePlugin? = null

        val rendererAlive: Boolean get() = running != null

        /** Tells a running page that a write is queued. */
        fun announceWrite() {
            running?.notifyListeners("pendingIntent", JSObject())
        }
    }
}

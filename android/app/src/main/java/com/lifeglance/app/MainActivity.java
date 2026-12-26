package com.lifeglance.app;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.Display;

import org.json.JSONObject;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.glanceapps.billing.BillingBridgePlugin;
import com.lifeglance.app.directaccess.DirectAccessPlugin;
import com.lifeglance.app.launcher.LauncherBridgePlugin;
import com.lifeglance.app.media.MediaPickerPlugin;
import com.lifeglance.app.sse.VaultSsePlugin;
import com.lifeglance.app.widget.WidgetData;

public class MainActivity extends BridgeActivity {

    // Extra carrying the milestone id a widget tap wants the app to focus.
    public static final String EXTRA_WIDGET_MILESTONE_ID = "widget_milestone_id";
    // Extra carrying the chapter id a tap in GLANCElauncher wants the app to open
    // (docs/launcher-integration.md).
    public static final String EXTRA_LAUNCHER_CHAPTER_ID = "launcher_chapter_id";
    // Extra carrying a widget action (e.g. "new" from the quick-add widget).
    public static final String EXTRA_WIDGET_ACTION = "widget_action";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WidgetBridgePlugin.class);
        registerPlugin(LauncherBridgePlugin.class);
        registerPlugin(BillingBridgePlugin.class);
        registerPlugin(WebDavHttpPlugin.class);
        registerPlugin(VaultSsePlugin.class);
        registerPlugin(MediaPickerPlugin.class);
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(DirectAccessPlugin.class);
        orientForScreen();
        super.onCreate(savedInstanceState);
        handleWidgetIntent(getIntent());
        handleShareIntent(getIntent());
        enableImmersiveMode();
    }

    // Folding or unfolding swaps the screen under a running activity (the
    // manifest handles every such change without a restart), so ask again.
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        orientForScreen();
    }

    // The manifest holds the app to landscape, which is right for a phone and
    // wrong for a near-square screen: a Clicks Communicator would open turned
    // away from its own keyboard. There the app follows the device instead.
    // The physical mode, not the window: a window held to landscape on such a
    // screen is letterboxed, and would report the shape it was forced into.
    private void orientForScreen() {
        Display.Mode mode = getWindowManager().getDefaultDisplay().getMode();
        int want = ScreenShape.isNearSquare(mode.getPhysicalWidth(), mode.getPhysicalHeight())
                ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        if (getRequestedOrientation() != want) setRequestedOrientation(want);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWidgetIntent(intent);
        handleShareIntent(intent);
    }

    // Stash a widget (or launcher) tap's target where the web layer can read it via
    // WidgetBridge.consumeLaunchTarget() once the WebView resumes.
    private void handleWidgetIntent(Intent intent) {
        if (intent == null) return;
        String milestoneId = intent.getStringExtra(EXTRA_WIDGET_MILESTONE_ID);
        String action      = intent.getStringExtra(EXTRA_WIDGET_ACTION);
        String chapterId   = intent.getStringExtra(EXTRA_LAUNCHER_CHAPTER_ID);
        if (milestoneId == null && action == null && chapterId == null) return;
        var editor = getSharedPreferences(WidgetData.PREFS, MODE_PRIVATE).edit();
        if (milestoneId != null) editor.putString(WidgetData.KEY_PENDING_TARGET, milestoneId);
        if (chapterId != null)   editor.putString(WidgetData.KEY_PENDING_CHAPTER, chapterId);
        if (action != null)      editor.putString(WidgetData.KEY_PENDING_ACTION, action);
        editor.apply();
        intent.removeExtra(EXTRA_WIDGET_MILESTONE_ID);
        intent.removeExtra(EXTRA_WIDGET_ACTION);
        intent.removeExtra(EXTRA_LAUNCHER_CHAPTER_ID);
    }

    // Stash an ACTION_SEND text/link share where the web layer reads it via
    // WidgetBridge.consumeLaunchTarget(); it opens the add-milestone sheet
    // pre-filled (see consumeWidgetLaunchTarget → shareToMilestoneDraft).
    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return;
        String text    = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text == null && subject == null) return;
        try {
            JSONObject obj = new JSONObject();
            if (text != null)    obj.put("text", text);
            if (subject != null) obj.put("subject", subject);
            getSharedPreferences(WidgetData.PREFS, MODE_PRIVATE).edit()
                .putString(WidgetData.KEY_PENDING_SHARE, obj.toString())
                .apply();
        } catch (org.json.JSONException ignored) {
            // Malformed share payload — skip it rather than crash.
        }
        // Consume so a recreate/config-change doesn't re-open the sheet.
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_SUBJECT);
        intent.setAction(null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // System bars reappear after interaction / regaining focus; re-hide them.
        if (hasFocus) enableImmersiveMode();
    }

    // Hide the status and navigation bars for a fullscreen timeline; they slide
    // back in temporarily on an edge swipe, then auto-hide again.
    private void enableImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.hide(WindowInsetsCompat.Type.systemBars());
        controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}

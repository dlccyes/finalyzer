package net.approximator.finalyzer;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.plugin.WebView;
import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        sanitizeOtaBeforeBridgeInit();
        registerPlugin(AppUpdaterPlugin.class);
        if (!isReplayedLaunch(savedInstanceState)) handleQuickActionIntent(getIntent(), false);
        super.onCreate(savedInstanceState);
    }

    /**
     * Android keeps the intent that first opened the app and hands it back when it rebuilds the screen
     * after closing the app in the background, or when the app is reopened from Recents. An Add
     * Transaction shortcut in there was already handled; a new tap arrives through onNewIntent.
     */
    private boolean isReplayedLaunch(Bundle savedInstanceState) {
        return savedInstanceState != null
            || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleQuickActionIntent(intent, true);
    }

    private void handleQuickActionIntent(Intent intent, boolean isWarmLaunch) {
        if (intent == null) return;
        if (AddTransactionActivity.ACTION_ADD_TRANSACTION.equals(intent.getAction())) {
            if (isWarmLaunch && getBridge() != null) {
                AppUpdaterPlugin.dispatchQuickAction(getBridge(), "add_transaction");
            } else {
                AppUpdaterPlugin.setPendingQuickAction("add_transaction");
            }
        }
    }

    /**
     * Crash-safe OTA guard:
     * 1. If a newly installed APK has a higher versionCode than the one an OTA was applied on,
     *    clear the old OTA path so the new APK's bundled assets are served.
     * 2. If the previous launch attempted an unverified OTA bundle and crashed before JS called
     *    notifyAppReady(), automatically roll back to the APK's built-in bundle.
     */
    private void sanitizeOtaBeforeBridgeInit() {
        SharedPreferences updaterPrefs = getSharedPreferences(AppUpdaterPlugin.PREFS_NAME, Activity.MODE_PRIVATE);
        SharedPreferences webPrefs = getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        int apkVersionCode = BuildConfig.VERSION_CODE;
        int otaBaseApkVersion = updaterPrefs.getInt(AppUpdaterPlugin.KEY_OTA_APK_VERSION, 0);
        int otaBuild = updaterPrefs.getInt(AppUpdaterPlugin.KEY_OTA_BUILD, 0);
        int pendingBoots = updaterPrefs.getInt(AppUpdaterPlugin.KEY_OTA_PENDING_BOOTS, 0);
        String activePath = webPrefs.getString(WebView.CAP_SERVER_PATH, null);

        boolean shouldClear = false;
        if (otaBuild > 0 && apkVersionCode > otaBaseApkVersion && apkVersionCode >= otaBuild) {
            shouldClear = true;
        }
        if (activePath != null && !activePath.isEmpty()) {
            File index = new File(activePath, "index.html");
            if (!index.exists()) {
                shouldClear = true;
            }
        }
        if (pendingBoots >= 2) {
            // OTA failed to become ready on the previous boot -> roll back cleanly
            shouldClear = true;
        }

        if (shouldClear) {
            webPrefs.edit().remove(WebView.CAP_SERVER_PATH).apply();
            updaterPrefs.edit()
                .remove(AppUpdaterPlugin.KEY_OTA_BUILD)
                .remove(AppUpdaterPlugin.KEY_OTA_APK_VERSION)
                .putInt(AppUpdaterPlugin.KEY_OTA_PENDING_BOOTS, 0)
                .apply();
        } else if (pendingBoots > 0) {
            updaterPrefs.edit().putInt(AppUpdaterPlugin.KEY_OTA_PENDING_BOOTS, pendingBoots + 1).apply();
        }
    }
}

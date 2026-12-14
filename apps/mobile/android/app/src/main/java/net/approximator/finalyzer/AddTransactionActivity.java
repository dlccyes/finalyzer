package net.approximator.finalyzer;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Launcher shortcut & Nova Launcher Activity/Shortcut entry point.
 * - When invoked via ACTION_CREATE_SHORTCUT (Nova Launcher Shortcuts picker), returns a shortcut
 *   intent that launches MainActivity directly into the Add Transaction screen.
 * - When launched directly (Nova Launcher Activities picker / gesture), immediately forwards to
 *   MainActivity with ACTION_ADD_TRANSACTION and finishes.
 */
public class AddTransactionActivity extends Activity {
    public static final String ACTION_ADD_TRANSACTION = "net.approximator.finalyzer.ACTION_ADD_TRANSACTION";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setAction(ACTION_ADD_TRANSACTION);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        if (Intent.ACTION_CREATE_SHORTCUT.equals(getIntent().getAction())) {
            Intent shortcutResult = new Intent();
            shortcutResult.putExtra(Intent.EXTRA_SHORTCUT_INTENT, launchIntent);
            shortcutResult.putExtra(Intent.EXTRA_SHORTCUT_NAME, getString(R.string.shortcut_add_tx_long));
            shortcutResult.putExtra(
                Intent.EXTRA_SHORTCUT_ICON_RESOURCE,
                Intent.ShortcutIconResource.fromContext(this, R.drawable.ic_shortcut_add)
            );
            setResult(RESULT_OK, shortcutResult);
        } else {
            startActivity(launchIntent);
        }
        finish();
    }
}

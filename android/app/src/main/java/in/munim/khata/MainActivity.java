package in.munim.khata;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SmsPlugin.class);
        registerPlugin(LauncherPlugin.class);
        super.onCreate(savedInstanceState);
        handleListenIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleListenIntent(intent);
    }

    private void handleListenIntent(Intent intent) {
        if (intent != null && LauncherPlugin.ACTION_LISTEN.equals(intent.getAction())) {
            LauncherPlugin.requestListen();
        }
    }
}

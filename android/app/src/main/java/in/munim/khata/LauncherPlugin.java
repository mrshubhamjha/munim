package in.munim.khata;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * "Start listening" requests from the Quick Settings tile and the app shortcut.
 * The request is kept until the web app asks for it, because the page may still
 * be loading when the app is opened.
 */
@CapacitorPlugin(name = "MunimLauncher")
public class LauncherPlugin extends Plugin {
    public static final String ACTION_LISTEN = "in.munim.khata.LISTEN";
    private static final AtomicBoolean pending = new AtomicBoolean(false);
    private static LauncherPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    /** Called by MainActivity when it is opened with ACTION_LISTEN. */
    static void requestListen() {
        pending.set(true);
        LauncherPlugin p = instance;
        if (p != null) p.notifyListeners("listenRequested", new JSObject(), false);
    }

    /** Returns true once per request. */
    @PluginMethod
    public void consumeListenRequest(PluginCall call) {
        JSObject r = new JSObject();
        r.put("listen", pending.getAndSet(false));
        call.resolve(r);
    }
}

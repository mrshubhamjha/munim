package in.munim.khata;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Reads bank UPI SMS for automatic payment matching.
 * - "smsReceived" event for every SMS that arrives while Munim is open.
 * - readRecent() returns the latest inbox messages.
 * The web app decides which messages are UPI credits; nothing is sent anywhere
 * except Munim's own server for matching.
 */
@CapacitorPlugin(
    name = "MunimSms",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS })
    }
)
public class SmsPlugin extends Plugin {

    private BroadcastReceiver receiver;

    @Override
    public void load() {
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
                SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
                if (parts == null || parts.length == 0) return;
                StringBuilder body = new StringBuilder();
                for (SmsMessage p : parts) body.append(p.getMessageBody());
                JSObject data = new JSObject();
                data.put("address", parts[0].getOriginatingAddress());
                data.put("body", body.toString());
                data.put("date", parts[0].getTimestampMillis());
                notifyListeners("smsReceived", data, true);
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            receiver,
            new IntentFilter(Telephony.Sms.Intents.SMS_RECEIVED_ACTION),
            ContextCompat.RECEIVER_EXPORTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) {
            try { getContext().unregisterReceiver(receiver); } catch (IllegalArgumentException ignored) { }
            receiver = null;
        }
    }

    @PluginMethod
    public void checkSmsPermission(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(r);
    }

    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            checkSmsPermission(call);
        } else {
            requestPermissionForAlias("sms", call, "smsPermissionCallback");
        }
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        checkSmsPermission(call);
    }

    @PluginMethod
    public void readRecent(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS permission not granted");
            return;
        }
        int limit = Math.max(1, Math.min(50, call.getInt("limit", 10)));
        JSArray list = new JSArray();
        String[] projection = { Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE };
        try (Cursor c = getContext().getContentResolver().query(
                Telephony.Sms.Inbox.CONTENT_URI, projection, null, null, Telephony.Sms.DEFAULT_SORT_ORDER)) {
            while (c != null && c.moveToNext() && list.length() < limit) {
                JSObject m = new JSObject();
                m.put("address", c.getString(0));
                m.put("body", c.getString(1));
                m.put("date", c.getLong(2));
                list.put(m);
            }
        } catch (Exception e) {
            call.reject("Could not read SMS: " + e.getMessage());
            return;
        }
        JSObject r = new JSObject();
        r.put("messages", list);
        call.resolve(r);
    }
}

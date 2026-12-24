package jp.laruvisona.laru;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/*
  端末のこと（Android だけ）。2026-12-25
  - textScale：端末の「フォントサイズ」の設定（標準は 1.0）。アプリの文字の大きさを、iOS と同じ仕組み（src/text-size.ts）で合わせるために読む
  - openNotificationSettings：このアプリの通知の設定を開く（通知を止めている人が、自分で入れ直せるように。iOS の「設定を開く」と同じ役目）
*/
@CapacitorPlugin(name = "LaruDevice")
public class LaruDevicePlugin extends Plugin {

    @PluginMethod
    public void textScale(PluginCall call) {
        JSObject out = new JSObject();
        out.put("scale", (double) getContext().getResources().getConfiguration().fontScale);
        call.resolve(out);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        String app = getContext().getPackageName();
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app);
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app, null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("failed", "FAILED");
        }
    }
}

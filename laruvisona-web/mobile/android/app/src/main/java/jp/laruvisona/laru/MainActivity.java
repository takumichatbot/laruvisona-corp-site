package jp.laruvisona.laru;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** はじめの画面が出た（画面の側の合図。src/boot.ts → LaruDevicePlugin.shown） */
    static volatile boolean shown = false;
    /** 合図が届かないときに、起動の画面を外すまで（下には、同じマークの画面（index.html の #boot）がある） */
    private static final long START_WAIT_MS = 6000;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        keepStartScreen();
        // アプリの中だけのプラグインは、画面を作る前に登録する
        registerPlugin(LaruDevicePlugin.class);
        super.onCreate(savedInstanceState);
        // 文字の大きさは、アプリの側で端末の設定に合わせる（src/text-size.ts。帯やタブは大きくしすぎない・上限あり）。
        // WebView が自分で行う文字だけの拡大は切る（二重に大きくなって、画面が崩れるのを防ぐ）
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().getSettings().setTextZoom(100);
    }

    /**
     * 起動の画面（白地にマーク。values/styles.xml の LaruStart）を、アプリのはじめの画面が出るまで出しておく（2026-12-31）。
     * WebView がはじめの 1 枚を描くまでは、何も無い白い画面になるため。
     * Android 12 で通知などから開いたときは、OS がマークを出さない（白いだけ）ので、待たせない（画面の側のマークが出る）
     */
    private void keepStartScreen() {
        SplashScreen start = SplashScreen.installSplashScreen(this);
        shown = false;
        Intent from = getIntent();
        boolean fromIcon = from != null && Intent.ACTION_MAIN.equals(from.getAction()) && from.hasCategory(Intent.CATEGORY_LAUNCHER);
        if (!fromIcon && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        final long until = SystemClock.uptimeMillis() + START_WAIT_MS;
        start.setKeepOnScreenCondition(() -> !shown && SystemClock.uptimeMillis() < until);
    }
}

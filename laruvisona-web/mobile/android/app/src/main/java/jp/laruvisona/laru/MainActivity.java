package jp.laruvisona.laru;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // アプリの中だけのプラグインは、画面を作る前に登録する
        registerPlugin(LaruDevicePlugin.class);
        super.onCreate(savedInstanceState);
        // 文字の大きさは、アプリの側で端末の設定に合わせる（src/text-size.ts。帯やタブは大きくしすぎない・上限あり）。
        // WebView が自分で行う文字だけの拡大は切る（二重に大きくなって、画面が崩れるのを防ぐ）
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().getSettings().setTextZoom(100);
    }
}

package jp.laruvisona.laru;

import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.FrameLayout;
import android.widget.ImageView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** 合図が届かないときに、起動の画面を外すまで（下には、同じマークの画面（index.html の #boot）がある） */
    private static final long START_WAIT_MS = 6000;
    private View startCover;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);   // 端末の起動の画面（values/styles.xml の LaruStart）
        // アプリの中だけのプラグインは、画面を作る前に登録する
        registerPlugin(LaruDevicePlugin.class);
        super.onCreate(savedInstanceState);
        coverUntilShown();
        // 文字の大きさは、アプリの側で端末の設定に合わせる（src/text-size.ts。帯やタブは大きくしすぎない・上限あり）。
        // WebView が自分で行う文字だけの拡大は切る（二重に大きくなって、画面が崩れるのを防ぐ）
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().getSettings().setTextZoom(100);
    }

    /**
     * 端末の起動の画面と同じ絵（白地にマーク。同じ大きさ・窓の真ん中）を、アプリのはじめの画面が出るまで、窓のいちばん上に重ねておく（2026-12-31）。
     * WebView がはじめの 1 枚を描くまでは、何も無い白い画面になるため。
     * 端末の起動の画面を長く出しておく形（setKeepOnScreenCondition）は使わない：そのあいだ WebView が描けず、外したあとに白い画面が残る（エミュレーターで確かめた）
     */
    private void coverUntilShown() {
        final FrameLayout cover = new FrameLayout(this);
        cover.setBackgroundColor(Color.WHITE);
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        final ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.laru_start_mark);
        int size = Math.round(288 * getResources().getDisplayMetrics().density);
        cover.addView(mark, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));
        final ViewGroup window = (ViewGroup) getWindow().getDecorView();
        window.addView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // 端末の起動の画面は、窓全体（上の時計・下のボタンの帯も含む）の真ん中。重ねる絵は、古い Android では帯のあいだに置かれて少し上に出るので、描く前に合わせる
        cover.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                cover.getViewTreeObserver().removeOnPreDrawListener(this);
                int[] whole = new int[2], here = new int[2];
                window.getLocationOnScreen(whole);
                cover.getLocationOnScreen(here);
                mark.setTranslationY(whole[1] + window.getHeight() / 2f - here[1] - cover.getHeight() / 2f);
                return true;
            }
        });
        startCover = cover;
        cover.postDelayed(this::uncover, START_WAIT_MS);
    }

    /** アプリのはじめの画面が出た（画面の側の合図。src/boot.ts → LaruDevicePlugin.shown）：重ねた絵を、すっと外す */
    void uncover() {
        final View cover = startCover;
        if (cover == null) return;
        startCover = null;
        cover.animate().alpha(0f).setDuration(220).withEndAction(() -> { if (cover.getParent() instanceof ViewGroup) ((ViewGroup) cover.getParent()).removeView(cover); }).start();
    }
}

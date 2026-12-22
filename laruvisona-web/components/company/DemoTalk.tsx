'use client';
/**
 * LARU CALL の受付の AI と、ブラウザのマイクで話してみる段（2026-12-03）。
 *
 * 会社の電話（LARU CALL で受けている本番の受付）と同じ AI に、ログインなしで話しかけられる。
 * 「電話に AI が出る」は、読むより聞いたほうが早い。製品の説明の直後に置く。
 *
 * 窓の本体は larubot.tokyo が配る laru-demo-talk.js。こちらは置き場所を用意して読み込むだけ。
 *   ・公開のデモがオフ・止まっているあいだは、この段ごと出ない（窓の側が hidden を外したときだけ出る）。
 *     だから、こちらは最初から hidden で描く。読み込めなかったときも、空の段は出ない。
 *   ・1 回の長さ・1 日の回数・同時の本数の上限は larubot.tokyo の側で守る。
 *   ・マイクの音声は、応答のために AI の提供会社へ送られる。その説明は窓の中（始めるボタンの下）にいつも出ている。
 *     会話は記録しない。受付・折り返し・予約の手配もしない（お試し）。/privacy にも書いてある。
 *
 * ここに書かないもの: 効果の数字、できないこと。料金・申込は LARU CALL のページが正本。
 */
import { memo, useEffect } from 'react';

const BASE = 'https://larubot.tokyo';
const SCRIPT_ID = 'laru-demo-talk-script';

type DemoTalkApi = { mount: () => void; stopAll: () => void };

function api(): DemoTalkApi | undefined {
  return (window as unknown as { LaruDemoTalk?: DemoTalkApi }).LaruDemoTalk;
}

function DemoTalk() {
  useEffect(() => {
    const ready = api();
    if (ready) {
      // 別のページから戻ってきたとき。スクリプトはもう読んであるので、置き場所だけ付け直す。
      ready.mount();
    } else if (!document.getElementById(SCRIPT_ID)) {
      const s = document.createElement('script');
      s.id = SCRIPT_ID;
      s.src = `${BASE}/static/laru-demo-talk.js`;
      s.defer = true;
      document.body.appendChild(s);
    }
    // ページを離れるとき、つながったままの通話を残さない。
    return () => {
      api()?.stopAll();
    };
  }, []);

  return (
    <section
      className="lv-demo lv-solid"
      id="lv-demo"
      aria-labelledby="demo-title"
      data-laru-demo-talk-section
      hidden
      style={{ display: 'none' }}
    >
      <div className="lv-section-top">
        <span className="lv-index">体験 — LARU CALL</span>
        <span className="lv-small-note">読むより、聞いたほうが早い。</span>
      </div>
      <div className="lv-demo-body">
        <div className="lv-demo-copy">
          <h2 id="demo-title">
            電話に出るAIと、
            <br />
            <span>いま話してみる。</span>
          </h2>
          {/* 1 行で書く。行を分けると、つなぎ目に空白が入って「。 電話は」になる。 */}
          <p>
            当社の電話を受けているのと同じAIに、ブラウザのマイクでつながります。電話はかかりません。ふだんの電話のように、用件を話しかけてみてください。
          </p>
          <ul>
            <li>1回 2分まで。ログインも登録も要りません。</li>
            <li>お試しなので、受付の記録・折り返し・予約の手配は行いません。</li>
          </ul>
          <a href={`${BASE}/laru-call`} className="lv-text-link">
            LARU CALLを見る
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 12h15M12 5l7 7-7 7" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </a>
        </div>
        <div
          className="lv-demo-window"
          data-laru-demo-talk
          data-base={BASE}
          data-title="受付のAIと話す"
          data-lead="マイクをオンにすると、AIが電話と同じように名乗ります。"
        />
      </div>
    </section>
  );
}

// 親（製品のタブの切り替え）が描き直しても、この段は描き直さない。
// 窓の側が hidden と表示を切り替えているので、React に巻き戻させないため。
export default memo(DemoTalk);

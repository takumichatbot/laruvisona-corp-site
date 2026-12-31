/*
  起動の画面（index.html の #boot）。2026-12-31
  端末の起動の画面（LARU のマーク）が消えてから、はじめの画面が出るまで、同じマークを出しておく。
  いままでは、そのあいだ（ログインを確かめる通信のあいだ。電波が弱いと数秒）、背景だけの画面だった。
  ・はじめの画面に中身が出たら、すぐ消す。「読み込んでいます…」だけの画面なら、中身が出るまで少し待つ（待つのは HOLD まで）
  ・触れるのは、いつも下の画面（マークは、指を受けない）
*/
const HOLD = 1500, FADE = 350;
let timer = 0;
const layer = () => { const el = document.getElementById('boot'); return el && !el.classList.contains('gone') ? el : null; };
/** まだ、起動の画面が出ているか */
export const booting = (): boolean => !!layer();
function drop() {
  window.clearTimeout(timer);
  const el = layer();
  if (!el) return;
  el.classList.add('gone');
  window.setTimeout(() => el.remove(), FADE);
}
/** 画面を出した。loading：まだ「読み込んでいます…」だけ */
export function bootShown(loading: boolean) {
  if (!booting()) return;
  if (!loading) return drop();
  if (!timer) timer = window.setTimeout(drop, HOLD);
}

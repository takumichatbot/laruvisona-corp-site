import { tellShown } from './device';

/*
  起動の画面。2026-12-31
  アプリを開いてから、はじめの画面が出るまで、LARU のマークを出しておく（何も無い白い画面にしない）。同じ絵が 3 枚、同じ大きさ・同じ位置で続く：
  1. 端末の起動の画面（iOS は LaunchScreen・Android は SplashScreen）
  2. 端末の側で、WebView の上に重ねておく分（iOS は SceneDelegate の coverUntilShown・Android は MainActivity の keepStartScreen）
  3. 画面の側（index.html の #boot）。2 が外れるのが早すぎたときと、ブラウザで動かすとき
  ・はじめの画面に中身が出たら、すぐ外す。「読み込んでいます…」だけの画面なら、中身が出るまで少し待つ（待つのは HOLD まで）
  ・いままでは、ログインを確かめる通信のあいだ（電波が弱いと数秒）、背景だけの画面だった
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
  window.setTimeout(tellShown, 50);   // 画面が描かれてから。requestAnimationFrame は、Android で起動の画面が出ているあいだ、呼ばれないことがある
}
/** 画面を出した。loading：まだ「読み込んでいます…」だけ */
export function bootShown(loading: boolean) {
  if (!booting()) return;
  if (!loading) return drop();
  if (!timer) timer = window.setTimeout(drop, HOLD);
}

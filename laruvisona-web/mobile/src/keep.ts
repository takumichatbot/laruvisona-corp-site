import { Capacitor, registerPlugin } from '@capacitor/core';
import { isAndroid } from './device';
import { secureStore } from './store';

/*
  「この iPhone に保存する」（2026-12-22・オーナーの希望）：ログインのメールアドレスとパスワードを、この端末だけに置き、次からは Face ID だけでログインする。
  ・置き場所は Keychain（plugins/laru-keep）。取り出すときは、iOS が Face ID・Touch ID・パスコードで本人を確かめる。サーバーには送らない・ほかの端末へも移さない
  ・使う人が「保存する」を選んだときだけ。パスワードを larubot が確かめ終わってから置く（まちがえたものは置かない）
  ・合わなくなった控え（ほかの端末でパスワードを変えたなど）は、ログインできなかったときに消す
  ・保存しているメールアドレスは、本人を確かめなくても読める所（secureStore）に置く（ログインの画面に「だれで入るか」を出すため）
  ・Android（2026-12-25）：「この端末に保存する」。置き場所は Android Keystore で守った控え（plugins/laru-keep/android）。取り出すときは、
    指紋・顔などの生体認証（Android 11 からは、画面ロックの PIN・パターン・パスワードでもよい）で本人を確かめる
  ・確かめのためのブラウザでは使えない（ボタンもスイッチも出さない）
*/
export type KeepKind = 'face' | 'touch' | 'other' | 'passcode';
/** 使える端末のとき：何で本人を確かめるか・いま保存しているメールアドレス（無ければ null） */
export type KeepState = { kind: KeepKind; account: string | null };
export type KeptLogin = { email: string; password: string };
interface LaruKeepPlugin {
  info(): Promise<{ available: boolean; kind: KeepKind | 'none' }>;
  save(o: { account: string; secret: string }): Promise<void>;
  read(o: { reason: string }): Promise<{ account: string; secret: string }>;
  remove(): Promise<void>;
}
const MARK = 'app.saved-login';

/** 隔離環境の試験（ブラウザ）で流れを通すための、見本の置き場所。debug-local で VITE_KEEP_SAMPLE=1 のときだけ（release には入らない。本番を見るためのビルドでも付けない） */
const SAMPLE = import.meta.env.MODE === 'debug-local' && import.meta.env.VITE_KEEP_SAMPLE === '1';
function samplePlugin(): LaruKeepPlugin {
  const KEY = 'laru-keep-sample-2026-12-22';
  const face = () => sessionStorage.getItem(`${KEY}-face`) ?? 'ok';   // 試験が決める：ok・cancel・fail・none（使えない端末）
  const err = (code: string) => Object.assign(new Error(code), { code });
  return {
    info: async () => (face() === 'none' ? { available: false, kind: 'none' } : { available: true, kind: 'face' }),
    save: async (o) => { sessionStorage.setItem(KEY, JSON.stringify(o)); },
    read: async () => {
      if (face() === 'cancel') throw err('CANCELED');
      if (face() === 'fail') throw err('FAILED');
      const v = sessionStorage.getItem(KEY);
      if (!v) throw err('NOT_FOUND');
      return JSON.parse(v) as { account: string; secret: string };
    },
    remove: async () => { sessionStorage.removeItem(KEY); },
  };
}
const LaruKeep: LaruKeepPlugin = SAMPLE ? samplePlugin() : registerPlugin<LaruKeepPlugin>('LaruKeep');
const usable = () => SAMPLE || Capacitor.getPlatform() === 'ios' || Capacitor.getPlatform() === 'android';

let state: KeepState | null = null;
/** 合わなくなって消した控えの持ち主は、また保存したい人とみなす（スイッチを入れた形で出す） */
let wish = false;
/** 最後に読んだ状態（画面を作るときに使う。通信しない） */
export const keepNow = (): KeepState | null => state;
export const keepWish = (): boolean => !!state?.account || wish;

/** 使えるか・何で確かめるか・保存しているメールアドレスを読み直す（使えない端末では null） */
export async function readKeep(): Promise<KeepState | null> {
  if (!usable()) return (state = null);
  try {
    const i = await LaruKeep.info();
    state = i.available && i.kind !== 'none' ? { kind: i.kind, account: (await secureStore.getItem(MARK).catch(() => null)) || null } : null;
  } catch { state = null; }
  return state;
}

/** 置く（ログインで確かめ終わったあとに呼ぶ）。置けなかったら false（ログインは続ける） */
export async function keepLogin(login: KeptLogin): Promise<boolean> {
  const account = login.email.trim();
  try {
    await LaruKeep.save({ account, secret: login.password });
    await secureStore.setItem(MARK, account);
    if (state) state = { ...state, account };
    wish = false;
    return true;
  } catch { await dropLogin(); return false; }
}

/** 消す。again：また保存したい人（パスワードが変わっただけ） */
export async function dropLogin(again = false): Promise<void> {
  wish = again;
  if (!usable()) return;
  await LaruKeep.remove().catch(() => undefined);
  await secureStore.removeItem(MARK).catch(() => undefined);
  if (state) state = { ...state, account: null };
}

/** 本人を確かめて取り出す。canceled：やめた・failed：確かめられなかった・gone：もう無い（端末のパスコードを外したときなど。印も消す） */
export async function openLogin(): Promise<KeptLogin | 'canceled' | 'failed' | 'gone'> {
  try {
    const r = await LaruKeep.read({ reason: '保存したログインの情報を使うため' });
    return { email: r.account, password: r.secret };
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === 'CANCELED') return 'canceled';
    if (code === 'NOT_FOUND') { await dropLogin(true); return 'gone'; }
    return 'failed';
  }
}

/**
 * 画面に出す呼び名（Apple の決めた名前で書く。英字のあとには、日本語との間に空きを入れる：「Face ID で」「パスコードで」）。
 * Android：指紋・顔は「生体認証」、PIN・パターン・パスワードは「画面ロック」
 */
export const keepName = (kind: KeepKind): string => ({ face: 'Face ID ', touch: 'Touch ID ', other: '生体認証', passcode: isAndroid() ? '画面ロック' : 'パスコード' })[kind];
/** 同じ人のメールアドレスか（大文字・小文字と、前後の空白は見ない） */
export const sameMail = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

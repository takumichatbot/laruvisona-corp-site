/*
  組み立てたアプリの画面のコードに、古い iPhone（iOS 15 から入れられる）が読めない・持っていないものが無いか（2026-12-31）。
  check-release.mjs が、ストア向けの組み立てのたびに見る。

  ・READ … 読めない書き方。1 つでもあると、画面のコード全体が読めず、アプリが開かない（正規表現の「手前を見る書き方」は iOS 16.4 から）
  ・HAVE … 端末に無い道具。使った所で止まる。使うときは、src/polyfill.ts に穴うめを足してから、ここの一覧から外す
*/
const READ = [[/\(\?<[=!]/, '正規表現の「手前を見る書き方」（iOS 16.4 から）']];
const HAVE = [
  [/\.findLast(?:Index)?\(/, 'findLast（iOS 15.4 から）'],
  [/\.(?:toSorted|toReversed|toSpliced)\(/, 'toSorted・toReversed・toSpliced（iOS 16 から）'],
  [/\b(?:Object|Map)\.groupBy\(/, 'groupBy（iOS 17.4 から）'],
  [/\bPromise\.(?:withResolvers|try)\(/, 'Promise.withResolvers・try（iOS 17.4 から）'],
  [/\bAbortSignal\.(?:timeout|any)\(/, 'AbortSignal.timeout・any（iOS 16 から）'],
  [/\brandomUUID\(/, 'crypto.randomUUID（iOS 15.4 から）'],
  [/\bURL\.canParse\(/, 'URL.canParse（iOS 17 から）'],
  [/\bArray\.fromAsync\(/, 'Array.fromAsync（iOS 16.4 から）'],
];
/** @param {string} js @returns {string[]} 見つけたものの名前 */
export const tooNew = (js) => [...READ, ...HAVE].filter(([re]) => re.test(js)).map(([, name]) => name);

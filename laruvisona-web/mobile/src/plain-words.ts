/*
  サーバーの断りの文に、機械どうしの名前（not_subscribed・voice_number など）が並んで入っていることがある。
  （2026-12-22 に本番で見つけた：契約の無い会社で「AI 電話受付」を入れると「ON にできません: not_subscribed・voice_number・…」）
  名前だけが並ぶ所を、何をすればよいか分かる言葉に置き換える。
  ・知っている名前は、導入の画面と同じ言葉にする。知らない名前は、そのまま出さずに「ほかの準備」にまとめる
  ・ふつうの文（「形式: jpg・png」など）には触らない：「_」の入った名前か、知っている名前が 1 つも無ければ、そのまま返す
*/
const WORDS = new Map<string, string>([
  ['not_subscribed', 'LARU CALL のご契約'],
  ['voice_number', '受付の電話番号（運営が用意します）'],
  ['sip_live_ready', '電話をつなぐ準備（運営が行います）'],
  ['reception_settings', '受付設定（会社名など）'],
  ['knowledge_qa', 'Q&A の登録（3 件以上）'],
]);
const LIST = /^([^:：]{1,80})[:：]\s*([a-z][a-z0-9_]*(?:\s*[・,、/]\s*[a-z][a-z0-9_]*)*)\s*[。.]?$/;

export function plainWords(text: string): string {
  const m = LIST.exec(text.trim());
  if (!m) return text;
  const names = m[2].split(/\s*[・,、/]\s*/);
  if (!names.some((n) => n.includes('_') || WORDS.has(n))) return text;
  const known = names.flatMap((n) => WORDS.get(n) ?? []);
  if (known.length < names.length) known.push('ほかの準備');
  const head = m[1].trim().replace(/^ON にできません$/, 'まだオンにできません');
  return `${head}。先に要るもの：${known.join('・')}`;
}

/** 送ったあとの、まとまりの下の文。欄に出した文と同じことを、もう一度は書かない（1 つだけ違うとき、サーバーは同じ文を両方に入れて返す） */
export function failText(message: string, fields: Record<string, string> | undefined, shown: { first: unknown; rest: string[] }): string {
  const same = !!shown.first && Object.values(fields ?? {}).includes(message);
  return [same ? '入力を確かめてください。' : message, ...shown.rest.filter((x) => x !== message || same)].filter(Boolean).join(' ');
}

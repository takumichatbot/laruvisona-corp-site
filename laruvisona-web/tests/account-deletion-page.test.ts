// アカウントの削除を頼むページ（/account-deletion）：Google Play の決まり（アプリを使わずに削除を頼める Web のページ）に要るものがそろっているか
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const page = read('app/account-deletion/page.tsx');

test('アカウントの削除のページ：アプリと開発者の名前・アプリの中の道・アプリを使わない道（メール）・先に要る手順・残るもの', () => {
  // 名前は、ストアの掲載と同じ（アプリ：LARU・開発者：株式会社LaruVisona）
  assert.match(page, /LARU（提供：株式会社LaruVisona）/); assert.match(page, /LaruVisona, K\.K\./);
  // アプリの中の道：画面の言葉は、アプリと同じ
  assert.match(page, /「アカウントと契約」/); assert.match(page, /「アカウントの削除へ進む」/);
  // アプリを使わない道：メール（押せるリンク）。アプリへ戻さない
  assert.match(page, /const MAIL = 'info@laruvisona\.jp'/); assert.match(page, /mailto:\$\{MAIL\}\?subject=/);
  assert.match(page, /アプリを消したあとでも、メールでご依頼いただけます/);
  // 先に要る手順：ストアの定期購入は、自動では止まらない
  assert.match(page, /定期購入は、アカウントを削除しても、自動では止まりません/); assert.match(page, /Google Play：/); assert.match(page, /App Store：/);
  // 消えるもの・残るもの（プライバシーポリシーの「LARU アプリ」の章と同じ約束。新しい約束は足さない）
  const privacy = read('app/privacy/page.tsx');
  for (const promise of ['原則として 30 日以内に消えます', '法令で保存が必要なものは残ります']) { assert.ok(page.includes(promise), promise); assert.ok(privacy.includes(promise), `プライバシーポリシーにも：${promise}`); }
  assert.match(page, /href="\/privacy#laru-app"/);
  // 場所：決まった URL・サイトの地図・プライバシーポリシーからの入口
  assert.match(page, /canonical: 'https:\/\/laruvisona\.jp\/account-deletion'/);
  assert.match(read('app/sitemap.ts'), /\$\{base\}\/account-deletion/);
  assert.match(privacy, /<Link href="\/account-deletion"/);
});

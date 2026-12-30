import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * コードが読み書きしている表・列が、本番DBに実在するかを見る。
 *
 * 2026-09-17 の点検で、存在しない列を select している箇所が見つかった。
 * PostgREST は存在しない列を含む問い合わせを**丸ごと**失敗させるので、
 *   ・AIサイト診断が何度押しても無反応
 *   ・Googleマップ連携・Instagram連携・エージェンシーのブランド設定が保存できない
 *   ・LARUbotの会話ログが常に空（テーブルごと無かった）
 * という状態になっていた。どれも画面には「何も起きない」としか出ない。
 *
 * 本番DBへ問い合わせるテストは書けないので、列の一覧を写したものを
 * supabase/schema-snapshot.json に置き、それと突き合わせる。
 * **DBに列や表を足したら、その写しも同時に更新すること。**
 */

const root = new URL('../', import.meta.url);
const snapshot = JSON.parse(fs.readFileSync(new URL('supabase/schema-snapshot.json', root), 'utf8')) as {
  tables: Record<string, string[]>;
};

/** 写しに無い＝本番にも無い、とみなす表。社内ツール専用のものはここで除く。 */
const IGNORED_TABLES = new Set([
  'watcher_health', // 社内の監視ツール用。無くても顧客に影響しない
  'ai_commands',    // 同上（社内の操作ログ）
]);

/**
 * 新しい DB（supabase/newdb。LARU アカウントの形）にだけある表。今の本番（Supabase）には無いので写しにも無い。
 * LARU アカウントの形のときだけ読む所（lib/hp-account）からしか触らないこと。newdb_schema.sql にあることを確かめる。
 */
const NEWDB_ONLY_TABLES = new Map([
  ['laruhp_company_plans', 'lib/hp-account/plan.ts'],
  ['laruhp_web_sessions', 'lib/hp-account/web-login.ts'],
  ['laruhp_security_events', 'app/api/laru/server-check/route.ts'],
  ['laruhp_usage_budget', 'lib/hp-account/usage-budget.ts'],
  ['laruhp_store_accounts', 'lib/store/gateway.ts'],
  ['laruhp_store_subscriptions', 'lib/store/gateway.ts'],
  ['laruhp_store_credits', 'lib/store/gateway.ts'],
  ['hp_company_payment_accounts', 'lib/hp-account/company-merchant.ts'],
  ['laruhp_company_brand', 'lib/hp-account/company-brand.ts'],
  ['laruhp_company_admin_notes', 'lib/hp-account/operator.ts'],
  ['laruhp_deleted_companies', 'lib/hp-account/operator.ts'],
  // 90 の 18：端末ごとに、アプリで使っている会社（larubot の知らせの送り先）
  ['laruhp_push_companies', 'lib/laru-auth/activity-push.ts'],
  ['laruhp_push_prefs', 'lib/app-push-prefs.ts'],
  // 90 の 19：LARU の紹介
  ...['laruhp_ref_members', 'laruhp_ref_codes', 'laruhp_ref_clicks', 'laruhp_ref_customers', 'laruhp_ref_payouts', 'laruhp_ref_rewards'].map((t) => [t, 'lib/referral/store.ts'] as [string, string]),
]);
/** 会社が消えたときの片付け：上の表のうち、会社ごとの控えを「消すだけ」のために触る（消えた会社の一覧は読む） */
const GONE_FILE = 'lib/hp-account/company-gone.ts';
const newdbSchema = fs.readFileSync(new URL('supabase/newdb/newdb_schema.sql', root), 'utf8');
/**
 * LARU アカウントの形のときだけ動き、新しい DB にしかつながないファイル（今の本番の写しではなく newdb_schema.sql と突き合わせる）。
 * lib/db/laru-service-client.ts … 持ち主のメール（profiles.email。新しい DB で足した列）を読む
 * app/api/laru/server-check/route.ts … 新しい DB に届くかを、larubot からの知らせの控えの件数で見る
 * app/api/cron/laru-companies/route.ts … 消えた会社の確かめ（サイトの会社＝sites.company_public_id。新しい DB で足した列）
 */
// lib/hp-account/legacy-transfer.ts・app/api/laru/legacy/route.ts … 運営の引き継ぎ。列を名指しで読むのは新しい DB だけ（Supabase の側は select('*')）
const NEWDB_ONLY_FILES = new Set(['lib/db/laru-service-client.ts', 'app/api/laru/server-check/route.ts', 'app/api/cron/laru-companies/route.ts',
  'lib/hp-account/legacy-transfer.ts', 'app/api/laru/legacy/route.ts', 'lib/hp-account/operator.ts',
  // 会社の人・会社のサイト（LARU アカウントの形だけ）。週次レポートは、今の形の読み取り（profiles の契約・作った人のサイト）の列も新しい DB にある
  'lib/hp-account/company-people.ts', 'lib/hp-account/company-sites.ts', 'app/api/cron/company-sites/route.ts', 'app/api/digest/send/route.ts',
  // LARU SEO の記事の公開先（会社で 1 つのサイト。LARU アカウントの形だけ）
  'lib/hp-account/article-target.ts', 'app/api/sites/[id]/article-target/route.ts',
  // エージェンシーのクライアントの会社（サイトを会社の間で移す・会社の並びのサイトを読む。LARU アカウントの形だけ）
  'lib/hp-account/client-companies.ts', 'lib/hp-account/agency-api.ts', 'app/api/agency/route.ts',
  // サイトの問い合わせの欄につなぐ LARUbot の Web フォーム（LARU アカウントの形だけ）
  'lib/hp-account/site-form-sync.ts', 'app/api/sites/[id]/form/route.ts',
  // 担当者の予定表（larubot の会社の人の Google・Outlook。LARU アカウントの形だけ）
  'lib/scheduling/staff-calendar.ts',
  // larubot の口の見張り（HP を使っている会社を、いくつか見る。LARU アカウントの形だけ）
  'lib/larubot-link-watch.ts',
  // HP に来た方を、LARU の「お客さま」の名簿に入れる（LARU アカウントの形だけ）
  'lib/hp-account/customers-sync.ts',
  // お知らせのメールを止めた方を、LARUbot の名簿と同じにする（LARU アカウントの形だけ）
  'lib/mail-stop.ts',
  // 会社の契約：お支払いができなかったときのメール（申し込んだ人の profiles.email）
  'lib/hp-account/billing-mail.ts',
  // 会社の契約：法人向けのセットの申し込みのメール（同じ列）
  'lib/hp-account/set-mail.ts',
  // LARUbot で決めた「料金を変える日」（会社ごとに読んで、サイトに控える。LARU アカウントの形だけ）
  'lib/price-day-sync.ts',
  // AI の電話とチャットからの予約（larubot の札で呼ぶ口。LARU アカウントの形だけ）。どこから入ったか（via）は、90 の 20 の列
  'lib/scheduling/ai-booking.ts',
  // 予約の人数と席の表（90 の 21）があるか・ホームページを公開しない会社の予約のページ（LARU アカウントの形だけ）
  'lib/scheduling/seats-ready.ts', 'lib/scheduling/booking-page.ts', 'app/api/sites/[id]/schedule/page/route.ts']);
const newdbColumns = (table: string) => {
  const m = newdbSchema.match(new RegExp(`CREATE TABLE public\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  return m ? [...m[1].matchAll(/^\s{4}([a-z_0-9]+) /gm)].map((x) => x[1]) : [];
};

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(new URL(dir, root), { withFileTypes: true })) {
    const next = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.next', 'tests'].includes(entry.name)) continue;
      sourceFiles(next, found);
    } else if (/\.tsx?$/.test(entry.name)) {
      found.push(next);
    }
  }
  return found;
}

const files = [...sourceFiles('app'), ...sourceFiles('lib'), ...sourceFiles('components')];

test('新しい DB にだけある表は、newdb_schema.sql にあり、決めた所からしか触らない', () => {
  for (const [table, onlyIn] of NEWDB_ONLY_TABLES) {
    assert.ok(newdbSchema.includes(`CREATE TABLE public.${table} (`), `${table} が newdb_schema.sql に無い`);
    for (const file of files) {
      const src = fs.readFileSync(new URL(file, root), 'utf8');
      if (!src.includes(`.from('${table}')`) || file === onlyIn) continue;
      assert.equal(file, GONE_FILE, `${table} を ${file} から触っている`);
      if (table !== 'laruhp_deleted_companies') assert.equal(src.split(`.from('${table}')`).length, src.split(`.from('${table}').delete()`).length, `${file} は ${table} を消すだけ`);
    }
  }
});

test('コードが触っている表が、DBに実在する', () => {
  const missing = new Map<string, string>();
  for (const file of files) {
    const src = fs.readFileSync(new URL(file, root), 'utf8');
    for (const m of src.matchAll(/\.from\('([a-z_]+)'\)/g)) {
      const table = m[1];
      if (IGNORED_TABLES.has(table) || NEWDB_ONLY_TABLES.has(table)) continue;
      // auth スキーマや storage は対象外
      if (table.startsWith('auth_') || table === 'objects') continue;
      if (!snapshot.tables[table] && !missing.has(table)) missing.set(table, file);
    }
  }
  assert.deepEqual([...missing.entries()], [], 'DBに無い表を読み書きしている（問い合わせが丸ごと失敗する）');
});

test('select している列が、DBに実在する', () => {
  const problems: string[] = [];
  for (const file of files) {
    const src = fs.readFileSync(new URL(file, root), 'utf8');
    // .from('x')....select('a, b, c') の形だけを見る。
    // テンプレートリテラル・埋め込み・関数呼び出しを含むものは、静的には判断できないので飛ばす。
    for (const m of src.matchAll(/\.from\('([a-z_]+)'\)([\s\S]{0,200}?)\.select\('([^')]*)'\)/g)) {
      const [, table, gap, columns] = m;
      // 同じ Promise.all の中で別の .from(...) を挟んでいる場合は、対応が取れないので飛ばす
      if (gap.includes("from('")) continue;
      if (IGNORED_TABLES.has(table) || NEWDB_ONLY_TABLES.has(table)) continue;
      const known = NEWDB_ONLY_FILES.has(file) ? newdbColumns(table) : snapshot.tables[table];
      if (!known) continue; // 表そのものの不足は上のテストで出る
      for (const raw of columns.split(',')) {
        // PostgREST の書き方：別名:列（別名は前）・列::型・列->>キー（JSON の中）。見るのは列の名前だけ
        let column = raw.trim().replace(/::[a-z_]+$/i, '');
        if (column.includes(':')) column = column.slice(column.lastIndexOf(':') + 1);
        column = column.split('->')[0].trim();
        if (!column || column === '*' || column.includes('(') || column.includes('!')) continue;
        if (!known.includes(column)) problems.push(`${file}: ${table}.${column}`);
      }
    }
  }
  assert.deepEqual(problems, [], 'DBに無い列を読んでいる（その問い合わせは必ず失敗する）');
});

test('DBに足した手順が、リポジトリに残っている', () => {
  const sqlFiles = fs.readdirSync(new URL('supabase/', root)).filter(f => f.endsWith('.sql'));
  const all = sqlFiles.map(f => fs.readFileSync(new URL('supabase/' + f, root), 'utf8')).join('\n');
  // 写しに入れた新しい表・列は、SQLの手順も残しておく（別の環境を立てるときに再現できるように）
  assert.ok(snapshot.tables.larubot_conversations, '写しに larubot_conversations が無い');
  assert.match(all, /create table if not exists public\.larubot_conversations/);
  assert.ok(snapshot.tables.profiles.includes('gmb_place_id'));
  assert.match(all, /add column if not exists gmb_place_id/);
  assert.ok(snapshot.tables.news_posts.includes('scheduled_at'));
  assert.match(all, /add column if not exists scheduled_at/);
});

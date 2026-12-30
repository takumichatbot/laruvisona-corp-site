import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { exportToHTML } from '@/lib/html-export';
import { fillFaq, hasFaqBox } from '@/lib/site-faq';
import { siteFaq } from '@/lib/site-faq-read';
import { withMeetings } from '@/lib/meetings';
import { phraseHtml } from '@/lib/phrase';
import { exportFileName, pagesFromBlocksJson, portableSettings } from '@/lib/site-export';
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';

// GET /api/sites/[id]/export-html
// 自分の作ったページを、1枚のHTMLファイルとして持ち出すための入口。
// 契約状態では止めない。書いた文章と写真はお客さまのものなので、
// 解約したあと・支払いが止まったあとでも取り出せる必要がある。
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;

  const { data: site, error } = await supabase
    .from('sites')
    .select('id, name, blocks_json, seo_json, settings_json')
    .eq('id', id)
    .eq(owner.column, owner.value)
    .single();

  if (error && error.code !== 'PGRST116') {
    return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
  }
  if (!site) return NextResponse.json({ error: 'Site not found' }, { status: 404 });

  const seo = (site.seo_json || {}) as SEOSettings;
  const pages: Page[] = pagesFromBlocksJson(
    site.blocks_json as Block[] | { v: number; pages: Page[] },
    seo,
  );

  const html = exportToHTML(
    pages,
    seo,
    portableSettings(site.settings_json as SiteSettings),
    site.name,
  );

  // ?inline=1 は、管理画面のサムネイル（iframe）が読むときの形。
  // 同じHTMLを、保存ダイアログを出さずにそのまま返す。
  // 表示側は sandbox="" で読み込むので、この中のスクリプトは動かない。
  if (new URL(req.url).searchParams.get('inline') === '1') {
    return new NextResponse(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, max-age=60',
        // 下書きの中身が検索に出ることは無いが、念のため
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const name = exportFileName(site.name || '');
  // 「打ち合わせの予約」は、よそに置いても動く部品（lib/meetings.ts）
  // 「よくある質問」を LARUbot の Q&A から出しているとき：いまの質問と答えを入れて渡す（lib/site-faq.ts）
  const full = hasFaqBox(html) ? fillFaq(html, (await siteFaq(ctx.scope.mode === 'larubot' ? ctx.scope.cid : null, { fresh: true })).items) : html;
  return new NextResponse(phraseHtml(withMeetings(full)), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition':
        `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.utf8)}`,
      'Cache-Control': 'no-store',
    },
  });
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aspOfUrl, destOf, goLabel, httpsUrl, isAdUrl } from '../lib/affiliate/asp';
import { parseAds } from '../lib/affiliate/parse';

const one = (s: string) => { const r = parseAds(s); assert.equal(r.ads.length, 1, JSON.stringify(r)); return r.ads[0]; };

test('A8.net：広告リンク（文字は変えられない）と、計測の画像', () => {
  const r = one('<a href="https://px.a8.net/svt/ejp?a8mat=260B0N+CL34MI+0K+ZSD6A" rel="nofollow">無料の会員登録はこちら</a>\n<img border="0" width="1" height="1" src="https://www12.a8.net/0.gif?a8mat=260B0N+CL34MI+0K+ZSD6A" alt="">');
  assert.deepEqual(r, { name: '無料の会員登録はこちら', shop: { asp: 'a8', url: 'https://px.a8.net/svt/ejp?a8mat=260B0N+CL34MI+0K+ZSD6A', label: '無料の会員登録はこちら', keep: true, pixel: 'https://www12.a8.net/0.gif?a8mat=260B0N+CL34MI+0K+ZSD6A' } });
});
test('A8.net：商品リンク（行き先が分かる・文字は自分で決める）', () => {
  const r = one('<a href="https://px.a8.net/svt/ejp?a8mat=3XK+1+2+3&a8ejpredirect=https%3A%2F%2Fshop.example.com%2Fitems%2F15" rel="nofollow">粉引きの鉢 15cm</a><img border="0" width="1" height="1" src="https://www19.a8.net/0.gif?a8mat=3XK+1+2+3" alt="">');
  assert.equal(r.name, '粉引きの鉢 15cm');
  assert.equal(r.shop.dest, 'https://shop.example.com/items/15');
  assert.equal(r.shop.label, 'お店で見る');
  assert.equal(r.shop.keep, undefined);
});
test('A8.net のバナー：絵の大きさはもらったまま', () => {
  const r = one('<a href="https://px.a8.net/svt/ejp?a8mat=A+B+C+D" rel="nofollow"><img border="0" width="300" height="250" alt="" src="https://www25.a8.net/svt/bgt?aid=1&wid=2&eno=01&mid=s0001"></a><img border="0" width="1" height="1" src="https://www15.a8.net/0.gif?a8mat=A+B+C+D" alt="">');
  assert.deepEqual(r.shop.banner, { src: 'https://www25.a8.net/svt/bgt?aid=1&wid=2&eno=01&mid=s0001', w: 300, h: 250 });
  assert.equal(r.shop.pixel, 'https://www15.a8.net/0.gif?a8mat=A+B+C+D');
  assert.equal(r.name, '');
});
test('楽天（A8 を通したもの）：奥の商品のページまで読む', () => {
  const u = httpsUrl('https://rpx.a8.net/svt/ejp?a8mat=X&rakuten=y&a8ejpredirect=http%3A%2F%2Fhb.afl.rakuten.co.jp%2Fhgc%2Fg00q0724.2bo11c45%2Fa1%3Fpc%3Dhttp%253A%252F%252Fitem.rakuten.co.jp%252Fshop%252Fbowl15%252F%26m%3Dx')!;
  assert.equal(destOf(u), 'https://item.rakuten.co.jp/shop/bowl15/');
  assert.equal(goLabel('a8', destOf(u)), '楽天で見る');
});
test('もしも：// で始まるコードを https にそろえる・計測の画像は 1 つ', () => {
  const r = one('<a href="//af.moshimo.com/af/c/click?a_id=1175798&p_id=1&pc_id=1&pl_id=1319&url=https%3A%2F%2Fwww.amazon.co.jp%2Fdp%2FB0ABCDEFGH" rel="nofollow" referrerpolicy="no-referrer-when-downgrade" attributionsrc>ひのきのまな板 S</a><img src="//i.moshimo.com/af/i/impression?a_id=1175798&p_id=1&pc_id=1&pl_id=1319" width="1" height="1" style="border:none;" alt="" loading="lazy">');
  assert.equal(r.shop.asp, 'moshimo');
  assert.equal(r.shop.url.startsWith('https://af.moshimo.com/af/c/click?a_id=1175798'), true);
  assert.equal(r.shop.dest, 'https://www.amazon.co.jp/dp/B0ABCDEFGH');
  assert.equal(r.shop.label, 'Amazon で見る');
  assert.match(r.shop.pixel ?? '', /^https:\/\/i\.moshimo\.com\/af\/i\/impression\?/);
});
test('楽天：絵と文字の 2 つのリンクを 1 つに・もらった文字と絵のまま', () => {
  const r = one('<table border="0"><tr><td><a href="https://hb.afl.rakuten.co.jp/hgc/abc.def/?pc=https%3A%2F%2Fitem.rakuten.co.jp%2Fkura%2Fdeba%2F&link_type=picttext&ut=eyJwIjoxfQ%3D%3D" target="_blank" rel="nofollow sponsored noopener" style="word-wrap:break-word;"><img src="https://hbb.afl.rakuten.co.jp/hgb/abc.def/?me_id=1&item_id=2&pc=https%3A%2F%2Fthumbnail.image.rakuten.co.jp%2F%400_mall%2Fkura%2Fcabinet%2F1.jpg%3F_ex%3D240x240&s=240x240&t=picttext" border="0" style="margin:2px" alt="[商品価格に関しましては、リンクが作成された時点と現時点で情報が変更されている場合がございます。]"></a></td><td><p><a href="https://hb.afl.rakuten.co.jp/hgc/abc.def/?pc=https%3A%2F%2Fitem.rakuten.co.jp%2Fkura%2Fdeba%2F&link_type=picttext&ut=eyJwIjoyfQ%3D%3D" target="_blank" rel="nofollow sponsored noopener">小さい出刃包丁 105mm 家庭用</a><br><span>価格：3,980円</span></p></td></tr></table>');
  assert.equal(r.name, '小さい出刃包丁 105mm 家庭用');
  assert.equal(r.shop.keep, true);
  assert.equal(r.shop.label, '小さい出刃包丁 105mm 家庭用');
  assert.equal(r.shop.dest, 'https://item.rakuten.co.jp/kura/deba/');
  assert.deepEqual([r.shop.banner?.w, r.shop.banner?.h], [240, 240]);
});
test('アクセストレード・afb・バリューコマース・JANet', () => {
  const at = one('<a href="https://h.accesstrade.net/sp/cc?rk=01001aqe00ie27" rel="nofollow" referrerpolicy="no-referrer-when-downgrade">くわしく見る<img src="https://h.accesstrade.net/sp/rr?rk=01001aqe00ie27" width="1" height="1" border="0" alt="" /></a>');
  assert.deepEqual([at.shop.asp, at.shop.keep, at.shop.pixel], ['accesstrade', true, 'https://h.accesstrade.net/sp/rr?rk=01001aqe00ie27']);
  const banner = one('<a href="https://h.accesstrade.net/sp/cc?rk=0100" rel="nofollow"><img src="https://h.accesstrade.net/sp/rr?rk=0100" alt="夏のセール" border="0" /></a>');
  assert.deepEqual([banner.shop.banner?.src, banner.shop.pixel, banner.name], ['https://h.accesstrade.net/sp/rr?rk=0100', undefined, '夏のセール']);
  const afb = one('<a href="https://t.afi-b.com/visit.php?guid=ON&a=l44x-M247658w&p=G6573346" rel="nofollow">申し込みはこちら</a><img src="https://t.afi-b.com/lead/l44x/G6573346/M247658w" width="1" height="1" style="border:none;" />');
  assert.deepEqual([afb.shop.asp, afb.shop.keep, afb.shop.label], ['afb', undefined, 'お店で見る']);
  const vc = one('<a href="//ck.jp.ap.valuecommerce.com/servlet/referral?sid=3423557&pid=885484459&vc_url=https%3a%2f%2fstore.shopping.yahoo.co.jp%2fkura%2fdeba.html" target="_blank" rel="nofollow"><img src="//ad.jp.ap.valuecommerce.com/servlet/gifbanner?sid=3423557&pid=885484459" height="1" width="0" border="0">出刃包丁</a>');
  assert.deepEqual([vc.shop.dest, vc.shop.label, vc.shop.pixel], ['https://store.shopping.yahoo.co.jp/kura/deba.html', 'Yahoo! で見る', 'https://ad.jp.ap.valuecommerce.com/servlet/gifbanner?sid=3423557&pid=885484459']);
  const ja = one('<a href="https://click.j-a-net.jp/1775010/639370/" rel="nofollow">くわしく<img src="https://text.j-a-net.jp/1775010/639370/" width="1" height="1" border="0" alt=""></a>');
  assert.equal(ja.shop.asp, 'janet');
});
test('Amazon：URL だけ・ID が無いときは断る・短い URL', () => {
  const r = one('https://www.amazon.co.jp/%E3%81%BE%E3%81%AA%E6%9D%BF-%E3%81%B2%E3%81%AE%E3%81%8D/dp/B0ABCDEFGH?tag=hitori-22&linkCode=ogi');
  assert.deepEqual([r.name, r.shop.dest, r.shop.label], ['まな板 ひのき', 'https://www.amazon.co.jp/dp/B0ABCDEFGH', 'Amazon で見る']);
  assert.deepEqual(parseAds('https://www.amazon.co.jp/dp/B0ABCDEFGH'), { ads: [], issues: ['amazon_tag'] });
  assert.deepEqual(parseAds('https://amzn.asia/d/abc'), { ads: [], issues: ['amazon_tag'] });
  assert.equal(one('https://amzn.to/3AbCdEf').shop.asp, 'amazon');
});
test('まとめて貼る：「名前 URL」の行・名前の行の次の URL', () => {
  const r = parseAds('粉引きの鉢 15cm　https://a.r10.to/hAbCdE\nひのきのまな板\nhttps://amzn.to/3xyz\n・出刃包丁：https://a.r10.to/hZzZzZ\nhttps://a.r10.to/hAbCdE');
  assert.deepEqual(r.ads.map((x) => [x.name, x.shop.asp, x.shop.label]), [['粉引きの鉢 15cm', 'rakuten', '楽天で見る'], ['ひのきのまな板', 'amazon', 'Amazon で見る'], ['出刃包丁', 'rakuten', '楽天で見る']]);
});
test('広告でないもの・動く広告・空', () => {
  assert.deepEqual(parseAds('').issues, ['empty']);
  assert.deepEqual(parseAds('こんにちは').issues, ['empty']);
  assert.deepEqual(parseAds('https://example.com/').issues, ['not_ad']);
  assert.deepEqual(parseAds('<script src="//ad.jp.ap.valuecommerce.com/servlet/jsbanner?sid=1&pid=2"></script>').issues, ['script']);
});
test('怪しいコードを残さない：ほかの住所の画像・javascript・引用符', () => {
  const r = one('<a href="https://px.a8.net/svt/ejp?a8mat=A" onclick="alert(1)">x<b onmouseover="y()">商品</b></a><img width="1" height="1" src="https://evil.example.com/t.gif">');
  assert.equal(r.shop.pixel, undefined);
  assert.equal(r.name, 'x商品');
  assert.equal(parseAds('<a href="javascript:alert(1)">x</a>').ads.length, 0);
  assert.equal(httpsUrl('https://px.a8.net/"><script>'), null);
  assert.equal(httpsUrl('https://user:pw@px.a8.net/'), null);
  assert.equal(aspOfUrl('https://px.a8.net.evil.example.com/svt/ejp?a8mat=A'), null);
});
test('ふつうのリンクか、広告のリンクか', () => {
  assert.equal(isAdUrl('https://px.a8.net/svt/ejp?a8mat=A&amp;b=1'), true);
  assert.equal(isAdUrl('https://www.amazon.co.jp/dp/B0ABCDEFGH'), false);
  assert.equal(isAdUrl('https://www.amazon.co.jp/dp/B0ABCDEFGH?tag=me-22'), true);
  assert.equal(isAdUrl('https://laruhp.com/'), false);
  assert.equal(isAdUrl('https://laruhp.com/r/mihon'), true);
  assert.equal(isAdUrl('/contact'), false);
});

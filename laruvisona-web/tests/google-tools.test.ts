import test from 'node:test';
import assert from 'node:assert/strict';
import { verificationCode } from '../lib/google-verification.ts';
import { placeInfo, PlacesError, resetPlacesChoice, searchPlaces } from '../lib/google-places.ts';

test('Search Console の確認コード：タグごと貼っても、コードだけでもよい。違う文字は受け取らない', () => {
  const code = 'AbCd_1234567890-efGHijklmnopqrstuvwxyz1234';
  for (const t of [code, ` ${code} `, `<meta name="google-site-verification" content="${code}" />`, `<meta content='${code}' name='google-site-verification'>`, `google-site-verification=${code}`, `<meta name=“google-site-verification” content=“${code}” />`]) assert.equal(verificationCode(t), code, t);
  assert.equal(verificationCode(''), ''); assert.equal(verificationCode(undefined), '');
  for (const t of ['みじかい', 'abc', '<meta name="google-site-verification" />', `"><script>alert(1)</script>${code}`, `${code} ${code}`]) assert.equal(verificationCode(t), null, t);
});

type Hit = { url: string; init?: RequestInit };
const fake = (answer: (h: Hit) => { status?: number; body: unknown }) => {
  const hits: Hit[] = [];
  const get = (async (url: string | URL | Request, init?: RequestInit) => { const h = { url: String(url), init }; hits.push(h); const a = answer(h); return new Response(JSON.stringify(a.body), { status: a.status ?? 200 }); }) as typeof fetch;
  return { get, hits };
};

test('Google のお店をさがす：新しい口で答えが出れば、それを使う（鍵はヘッダー・名前と住所だけを頼む）', async () => {
  resetPlacesChoice();
  const f = fake(() => ({ body: { places: [{ id: 'ChIJ_a', displayName: { text: 'さくら珈琲店' }, formattedAddress: '日本、〒154-0004 東京都世田谷区太子堂1-1-1' }, { id: '', displayName: { text: '名前だけ' } }] } }));
  assert.deepEqual(await searchPlaces(' さくら珈琲店 世田谷区 ', 'KEY', f.get), [{ id: 'ChIJ_a', name: 'さくら珈琲店', address: '〒154-0004 東京都世田谷区太子堂1-1-1' }]);
  assert.equal(f.hits.length, 1); assert.equal(f.hits[0].url, 'https://places.googleapis.com/v1/places:searchText');
  const h = f.hits[0].init?.headers as Record<string, string>;
  assert.equal(h['x-goog-api-key'], 'KEY'); assert.equal(h['x-goog-fieldmask'], 'places.id,places.displayName,places.formattedAddress');
  assert.deepEqual(JSON.parse(String(f.hits[0].init?.body)), { textQuery: 'さくら珈琲店 世田谷区', languageCode: 'ja', regionCode: 'JP', pageSize: 8 });
  assert.deepEqual(await searchPlaces('  ', 'KEY', f.get), []); assert.equal(f.hits.length, 1, '空の言葉では聞かない');
});

test('新しい口が有効でない鍵：以前の口で答え、次からは初めにそちらを使う。どちらもだめなら refused', async () => {
  resetPlacesChoice();
  const f = fake((h) => (h.url.startsWith('https://places.') ? { status: 403, body: { error: { status: 'PERMISSION_DENIED' } } }
    : h.url.includes('/textsearch/') ? { body: { status: 'OK', results: [{ place_id: 'P1', name: '店', formatted_address: '東京都' }] } }
      : { body: { status: 'OK', result: { name: '店', rating: 4.3, user_ratings_total: 12, reviews: [{ author_name: '田中', rating: 5, text: 'よい', relative_time_description: '1 週間前' }] } } }));
  assert.deepEqual(await searchPlaces('店', 'KEY', f.get), [{ id: 'P1', name: '店', address: '東京都' }]);
  assert.deepEqual(await placeInfo('P1', 'KEY', f.get), { name: '店', rating: 4.3, totalRatings: 12, reviews: [{ author_name: '田中', rating: 5, text: 'よい', relative_time_description: '1 週間前' }] });
  assert.equal(f.hits.filter((h) => h.url.startsWith('https://places.')).length, 1, '2 回目は、使えたほうから');
  const no = fake((h) => (h.url.startsWith('https://places.') ? { status: 403, body: {} } : { body: { status: 'REQUEST_DENIED' } }));
  await assert.rejects(placeInfo('P1', 'KEY', no.get), (e: unknown) => e instanceof PlacesError && e.code === 'refused');
  const gone = fake((h) => (h.url.startsWith('https://places.') ? { status: 404, body: {} } : { body: { status: 'NOT_FOUND' } }));
  await assert.rejects(placeInfo('P1', 'KEY', gone.get), (e: unknown) => e instanceof PlacesError && e.code === 'not_found');
  resetPlacesChoice();
});

test('新しい口の口コミ：書いた人・星・もとの文・いつ', async () => {
  resetPlacesChoice();
  const f = fake(() => ({ body: { displayName: { text: '店' }, rating: 4.1, userRatingCount: 8, reviews: [{ rating: 4, relativePublishTimeDescription: '2 か月前', text: { text: 'Good' }, originalText: { text: 'よかったです' }, authorAttribution: { displayName: '佐藤' } }] } }));
  assert.deepEqual(await placeInfo('ChIJ/x', 'KEY', f.get), { name: '店', rating: 4.1, totalRatings: 8, reviews: [{ author_name: '佐藤', rating: 4, text: 'よかったです', relative_time_description: '2 か月前' }] });
  assert.equal(f.hits[0].url, 'https://places.googleapis.com/v1/places/ChIJ%2Fx?languageCode=ja');
});

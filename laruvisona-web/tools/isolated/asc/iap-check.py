#!/usr/bin/env python3
"""
App Store Connect の道具（.github/scripts/laru-asc.py）の「1 回きりの商品を足す」（apply の inAppPurchases）を、手元の偽の API で確かめる。2026-12-26
  python3 tools/isolated/asc/iap-check.py      … laruvisona-web で。本物の App Store Connect にはつながない（127.0.0.1 だけ）
確かめること：見るだけ（--dry-run）では何も書かない・足す順番と送る形・2 回目は「変わりなし」・手本と同じ国・版や掲載の文には触らない
"""
import hashlib, json, os, re, subprocess, sys, tempfile, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
TOOL = os.path.join(ROOT, '.github', 'scripts', 'laru-asc.py')
LIKE, NEW = 'jp.laruvisona.laru.call.extra_10', 'jp.laruvisona.laru.call.number_setup'
OLD_API = '--old-api' in sys.argv          # 商品の版の口が無い API（4.4.1 より前）

db = {'iaps': {'10': {'name': '追加 10 件', 'productId': LIKE, 'inAppPurchaseType': 'CONSUMABLE', 'state': 'WAITING_FOR_REVIEW'}},
      'versions': {'10': 'v10'}, 'locs': {'v10': [('l10', {'locale': 'ja', 'name': '追加 10 件', 'description': 'LARU CALL の受付件数を 10 件追加します'})]},
      'price': {'10': ('JPN', '880')}, 'countries': {'10': (False, ['JPN'])}, 'shot': {'10': {'fileName': 'x.png', 'sourceFileChecksum': 'x', 'assetDeliveryState': {'state': 'COMPLETE'}}}}
writes, uploads = [], {}


class H(BaseHTTPRequestHandler):
    def log_message(self, *_a): pass
    def out(self, code, obj=None):
        b = json.dumps(obj).encode() if obj is not None else b''
        self.send_response(code); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def body(self): return self.rfile.read(int(self.headers.get('Content-Length') or 0))
    def no(self): self.out(404, {'errors': [{'code': 'NOT_FOUND', 'detail': self.path}]})
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = dict(urllib.parse.parse_qsl(u.query)); p = u.path
        if p == '/v1/apps': return self.out(200, {'data': [{'type': 'apps', 'id': 'APP'}]})
        if p == '/v1/apps/APP/inAppPurchasesV2': return self.out(200, {'data': [{'type': 'inAppPurchases', 'id': i, 'attributes': a} for i, a in db['iaps'].items()]})
        m = re.fullmatch(r'/v2/inAppPurchases/(\w+)(?:/(\w+))?', p)
        if m:
            i, k = m[1], m[2]
            if i not in db['iaps']: return self.no()
            if not k: return self.out(200, {'data': {'type': 'inAppPurchases', 'id': i, 'attributes': db['iaps'][i]}})
            if k == 'versions':
                if OLD_API: return self.no()
                v = db['versions'].get(i); return self.out(200, {'data': [{'type': 'inAppPurchaseVersions', 'id': v, 'attributes': {'state': 'PREPARE_FOR_SUBMISSION'}}] if v else []})
            if k == 'inAppPurchaseLocalizations': return self.out(200, {'data': [{'id': x, 'attributes': a} for x, a in db['locs'].get('i' + i, []) + db['locs'].get(db['versions'].get(i, '-'), [])]})
            if k == 'iapPriceSchedule': return self.out(200, {'data': {'id': 's' + i}}) if i in db['price'] else self.no()
            if k == 'inAppPurchaseAvailability': return self.out(200, {'data': {'id': 'a' + i, 'attributes': {'availableInNewTerritories': db['countries'][i][0]}}}) if i in db['countries'] else self.no()
            if k == 'appStoreReviewScreenshot': return self.out(200, {'data': {'id': 'h' + i, 'attributes': db['shot'][i]}}) if i in db['shot'] else self.out(200, {'data': None})
            if k == 'pricePoints':
                assert q.get('filter[territory]') == 'JPN', q
                page = int(q.get('cursor') or 0); all_ = [str(x) for x in range(50, 3000, 10)]; part = all_[page * 200:(page + 1) * 200]
                nxt = f'http://127.0.0.1:{PORT}{p}?filter%5Bterritory%5D=JPN&limit=200&cursor={page + 1}' if (page + 1) * 200 < len(all_) else None
                return self.out(200, {'data': [{'type': 'inAppPurchasePricePoints', 'id': 'pp' + x, 'attributes': {'customerPrice': x}} for x in part], 'links': {'next': nxt} if nxt else {}})
        m = re.fullmatch(r'/v1/inAppPurchaseVersions/(\w+)/localizations', p)
        if m: return self.out(200, {'data': [{'id': x, 'attributes': a} for x, a in db['locs'].get(m[1], [])]})
        m = re.fullmatch(r'/v1/inAppPurchasePriceSchedules/s(\w+)/(\w+)', p)
        if m:
            base, yen = db['price'][m[1]]
            if m[2] == 'baseTerritory': return self.out(200, {'data': {'type': 'territories', 'id': base}})
            return self.out(200, {'data': [{'id': 'p1', 'relationships': {'inAppPurchasePricePoint': {'data': {'id': 'pp' + yen}}}}], 'included': [{'type': 'inAppPurchasePricePoints', 'id': 'pp' + yen, 'attributes': {'customerPrice': yen}}]})
        m = re.fullmatch(r'/v1/inAppPurchaseAvailabilities/a(\w+)/availableTerritories', p)
        if m: return self.out(200, {'data': [{'type': 'territories', 'id': c} for c in db['countries'][m[1]][1]]})
        self.no()
    def do_POST(self):
        b = json.loads(self.body()); writes.append(('POST', self.path, b)); d = b['data']; rel = {k: v['data'] for k, v in (d.get('relationships') or {}).items()}; at = d.get('attributes') or {}
        assert self.headers.get('Authorization', '').startswith('Bearer '), '札が無い'
        if self.path == '/v2/inAppPurchases':
            assert rel['app'] == {'type': 'apps', 'id': 'APP'} and at['inAppPurchaseType'] == 'CONSUMABLE'
            db['iaps']['11'] = {**at, 'state': 'MISSING_METADATA'}; return self.out(201, {'data': {'type': 'inAppPurchases', 'id': '11', 'attributes': db['iaps']['11']}})
        if self.path == '/v1/inAppPurchaseVersions' and not OLD_API:
            assert rel['inAppPurchase'] == {'type': 'inAppPurchases', 'id': '11'}; db['versions']['11'] = 'v11'; return self.out(201, {'data': {'type': 'inAppPurchaseVersions', 'id': 'v11'}})
        if self.path == '/v2/inAppPurchaseLocalizations' and not OLD_API:
            assert rel['version'] == {'type': 'inAppPurchaseVersions', 'id': 'v11'}; db['locs']['v11'] = [('l11', at)]; return self.out(201, {'data': {'id': 'l11'}})
        if self.path == '/v1/inAppPurchaseLocalizations':
            assert OLD_API and rel['inAppPurchaseV2'] == {'type': 'inAppPurchases', 'id': '11'}; db['locs']['i11'] = [('l11', at)]; return self.out(201, {'data': {'id': 'l11'}})
        if self.path == '/v1/inAppPurchasePriceSchedules':
            inc = b['included'][0]; assert rel['baseTerritory'] == {'type': 'territories', 'id': 'JPN'} and rel['manualPrices'] == [{'type': 'inAppPurchasePrices', 'id': '${price1}'}] and inc['id'] == '${price1}' and inc['attributes'] == {'startDate': None}
            db['price']['11'] = ('JPN', inc['relationships']['inAppPurchasePricePoint']['data']['id'][2:]); return self.out(201, {'data': {'id': 's11'}})
        if self.path == '/v1/inAppPurchaseAvailabilities':
            db['countries']['11'] = (at['availableInNewTerritories'], [x['id'] for x in rel['availableTerritories']]); return self.out(201, {'data': {'id': 'a11'}})
        if self.path == '/v1/inAppPurchaseAppStoreReviewScreenshots':
            half = at['fileSize'] // 2
            db['shot']['11'] = {'fileName': at['fileName'], 'assetDeliveryState': {'state': 'AWAITING_UPLOAD'}}
            op = lambda o, n: {'method': 'PUT', 'url': f'http://127.0.0.1:{PORT}/up/{o}', 'offset': o, 'length': n, 'requestHeaders': [{'name': 'Content-Type', 'value': 'image/png'}]}
            return self.out(201, {'data': {'id': 'h11', 'attributes': {'uploadOperations': [op(0, half), op(half, at['fileSize'] - half)]}}})
        self.no()
    def do_PUT(self):
        assert not self.headers.get('Authorization'), '写真の宛先に札を付けない'
        uploads[int(self.path.rsplit('/', 1)[1])] = self.body(); self.out(200)
    def do_PATCH(self):
        b = json.loads(self.body()); writes.append(('PATCH', self.path, b))
        if self.path.startswith('/v1/inAppPurchaseAppStoreReviewScreenshots/'):
            whole = b''.join(uploads[k] for k in sorted(uploads)); assert hashlib.md5(whole).hexdigest() == b['data']['attributes']['sourceFileChecksum'], '写真の中身が合わない'
            db['shot']['11'].update(sourceFileChecksum=b['data']['attributes']['sourceFileChecksum'], assetDeliveryState={'state': 'COMPLETE'}); db['iaps']['11']['state'] = 'READY_TO_SUBMIT'; return self.out(200, {'data': {}})
        self.no()
    def do_DELETE(self): writes.append(('DELETE', self.path, None)); self.no()


srv = ThreadingHTTPServer(('127.0.0.1', 0), H); PORT = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp(prefix='laru-asc-')
key = os.path.join(tmp, 'k.p8')
subprocess.run(f"openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out {key}", shell=True, check=True, stderr=subprocess.DEVNULL)
env = {**os.environ, 'LARU_ASC_API_BASE': f'http://127.0.0.1:{PORT}', 'ASC_KEY_PATH': key, 'ASC_ID': 'ABCDEFGHIJ', 'ASC_ISS': '00000000-0000-0000-0000-000000000000', 'LARU_ASC_WAIT': '0', 'no_proxy': '127.0.0.1', 'NO_PROXY': '127.0.0.1'}
STORE = os.path.abspath(os.path.join(HERE, '..', '..', '..', 'mobile', 'store'))
manifest = os.path.join(STORE, 'laru-iap-check.tmp.json')   # apply.json の「アプリ内課金だけ」の形（一覧は本物の iap.json。写真の場所も、ここから見る）
with open(manifest, 'w', encoding='utf-8') as f: json.dump({'only': 'inAppPurchases', 'inAppPurchases': 'iap.json', 'version': '9.9.9'}, f)
def run(*extra):
    r = subprocess.run([sys.executable, TOOL, 'apply', '--manifest', manifest, *extra], env=env, capture_output=True, text=True); return r.returncode, r.stdout + r.stderr
fails = []
def ok(name, cond, extra=''):
    print(('OK  ' if cond else 'NG  ') + name + ('' if cond else '\n' + str(extra)))
    if not cond: fails.append(name)

code, out = run('--dry-run'); ok('見るだけ：何も書かない・何が起きるかが出る', code == 0 and not writes and '商品：なし → 作る' in out and '日本 ¥1,100' in out, out)
code, out = run(); paths = [f'{m} {re.sub(r"/h11$", "/{id}", p)}' for m, p, _ in writes]
ok('足す順番', code == 0 and paths == ['POST /v2/inAppPurchases', *(['POST /v1/inAppPurchaseLocalizations'] if OLD_API else ['POST /v1/inAppPurchaseVersions', 'POST /v2/inAppPurchaseLocalizations']), 'POST /v1/inAppPurchasePriceSchedules', 'POST /v1/inAppPurchaseAvailabilities', 'POST /v1/inAppPurchaseAppStoreReviewScreenshots', 'PATCH /v1/inAppPurchaseAppStoreReviewScreenshots/{id}'], (paths, out))
ok('できあがり：ID・値段・国・状態', db['iaps'].get('11', {}).get('productId') == NEW and db['price'].get('11') == ('JPN', '1100') and db['countries'].get('11') == (False, ['JPN']) and 'READY_TO_SUBMIT' in out, out)
ok('版・掲載の文・審査への提出には、触らない', not any('appStoreVersion' in p or 'reviewSubmission' in p for _, p, _ in writes))
writes.clear(); code, out = run(); ok('もう 1 回：変わりなし', code == 0 and not writes and out.count('変わりなし') == 4, (writes, out))
os.unlink(manifest)
print(f'{len(fails)} 件 NG' if fails else 'すべて OK'); sys.exit(1 if fails else 0)

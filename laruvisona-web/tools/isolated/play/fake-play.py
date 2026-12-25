# 試験用の替え玉（Google Play Developer API の形だけ）。手元の確かめ専用
import base64, json, re, subprocess, sys, tempfile, os
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
PUB = sys.argv[2]
S = {'subs': {}, 'ones': {}, 'edits': {}, 'log': [], 'flaky': int(os.environ.get('FAKE_PLAY_FLAKY') or 0), 'lie': False,
     'listing': {'text': None, 'images': {'icon': [], 'featureGraphic': [], 'phoneScreenshots': []}}}
FLAKY_AFTER = os.environ.get('FAKE_PLAY_FLAKY_AFTER') == '1'
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, code, obj=None):
        if S['lie']:   # 中の仕事は済ませたが、答えだけ 503（本物でも起きる：やり直すと「もうある」と言われる）
            S['lie'] = False; code, obj = 503, {'error': {'code': 503, 'message': 'The service is currently unavailable.', 'status': 'UNAVAILABLE'}}
        b = json.dumps(obj if obj is not None else {}).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def body(self):
        n = int(self.headers.get('Content-Length') or 0); return self.rfile.read(n) if n else b''
    def handle_any(self, method):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}; p = u.path; raw = self.body()
        S['log'].append(f'{method} {p} {json.dumps(q, ensure_ascii=False)}')
        if p == '/token':
            f = parse_qs(raw.decode()); a = f['assertion'][0]; h, c, s = a.split('.')
            pad = lambda x: x + '=' * (-len(x) % 4)
            sig = base64.urlsafe_b64decode(pad(s))
            with tempfile.NamedTemporaryFile(delete=False) as t: t.write(sig); sp = t.name
            ok = subprocess.run(['openssl', 'dgst', '-sha256', '-verify', PUB, '-signature', sp], input=f'{h}.{c}'.encode(), capture_output=True).returncode == 0
            os.remove(sp)
            claim = json.loads(base64.urlsafe_b64decode(pad(c)))
            if not ok or claim.get('scope') != 'https://www.googleapis.com/auth/androidpublisher': return self.out(401, {'error': 'bad_jwt'})
            return self.out(200, {'access_token': 'fake-token', 'expires_in': 3600})
        if self.headers.get('Authorization') != 'Bearer fake-token': return self.out(401, {'error': 'no token'})
        # 一時的な不調のまね：FAKE_PLAY_FLAKY（数）回だけ、書き込みに 503 を返す。FAKE_PLAY_FLAKY_AFTER：その前に、作るところまでは通してしまう（答えだけ 503）
        if method != 'GET' and S['flaky'] > 0 and not self.path.startswith('/token'):
            S['flaky'] -= 1
            if not FLAKY_AFTER: return self.out(503, {'error': {'code': 503, 'message': 'The service is currently unavailable.', 'status': 'UNAVAILABLE'}})
            S['lie'] = True
        m = re.match(r'^(/upload)?/androidpublisher/v3/applications/jp\.laruvisona\.laru(/.*)?$', p)
        if not m: return self.out(404, {'error': 'path'})
        up, rest = m.group(1), m.group(2) or ''
        j = json.loads(raw) if raw and not up else {}
        if rest == '/subscriptions' and method == 'GET': return self.out(200, {'subscriptions': list(S['subs'].values())})
        if rest == '/subscriptions' and method == 'POST':
            if q.get('regionsVersion.version') != '2022/02' or q.get('productId') != j.get('productId'): return self.out(400, {'error': 'query'})
            # 値段の上限：本物は、国ごとの上限を超えると断る。替え玉は FAKE_PLAY_MAX_YEN（あれば）を上限にする
            if MAX_YEN and any(int(rc.get('price', {}).get('units') or 0) > MAX_YEN for bp in j.get('basePlans', []) for rc in bp.get('regionalConfigs', [])):
                return self.out(400, {'error': {'code': 400, 'message': 'Price is out of the allowed range for JP'}})
            if j.get('productId') in S['subs']: return self.out(409, {'error': {'code': 409, 'message': 'The subscription already exists.', 'status': 'ALREADY_EXISTS'}})
            bp = j['basePlans'][0]
            assert bp['autoRenewingBasePlanType']['billingPeriodDuration'] == 'P1M' and bp['regionalConfigs'][0]['price']['currencyCode'] == 'JPY' and 'otherRegionsConfig' not in bp
            for b in j['basePlans']: b['state'] = 'DRAFT'
            S['subs'][j['productId']] = j; return self.out(200, j)
        mm = re.match(r'^/subscriptions/([a-z0-9_.]+)/basePlans/([a-z0-9-]+):activate$', rest)
        if mm and method == 'POST':
            for b in S['subs'][mm.group(1)]['basePlans']:
                if b['basePlanId'] == mm.group(2): b['state'] = 'ACTIVE'
            return self.out(200, S['subs'][mm.group(1)])
        if rest == '/oneTimeProducts' and method == 'GET': return self.out(200, {'oneTimeProducts': list(S['ones'].values())})
        mm = re.match(r'^/onetimeproducts/([a-z0-9_.]+)$', rest)
        if mm and method == 'PATCH':
            if q.get('allowMissing') != 'true' or not q.get('updateMask') or q.get('regionsVersion.version') != '2022/02': return self.out(400, {'error': 'query'})
            for o in j['purchaseOptions']: o['state'] = 'DRAFT'
            S['ones'][mm.group(1)] = j; return self.out(200, j)
        mm = re.match(r'^/oneTimeProducts/([a-z0-9_.]+)/purchaseOptions:batchUpdateStates$', rest)
        if mm and method == 'POST':
            r = j['requests'][0]['activatePurchaseOptionRequest']
            for o in S['ones'][r['productId']]['purchaseOptions']:
                if o['purchaseOptionId'] == r['purchaseOptionId']: o['state'] = 'ACTIVE'
            return self.out(200, {'oneTimeProducts': [S['ones'][r['productId']]]})
        # 購入の口（サーバーが使う）。権限が無いときは 401（本物と同じ文）。でたらめのトークンには「無い」と答える
        if rest.startswith('/purchases/'):
            if 'purchases' in DENY: return self.out(401, PERM)
            if rest == '/purchases/voidedpurchases' and method == 'GET': return self.out(200, {})
            if re.match(r'^/purchases/subscriptionsv2/tokens/[A-Za-z0-9._:-]+$', rest) and method == 'GET':
                return self.out(400, {'error': {'code': 400, 'message': 'Invalid Value', 'errors': [{'message': 'Invalid Value', 'domain': 'global', 'reason': 'invalid'}]}})
            if re.match(r'^/purchases/products/[a-z0-9_.]+/tokens/[A-Za-z0-9._:-]+$', rest) and method == 'GET':
                return self.out(404, {'error': {'code': 404, 'message': 'The purchase token was not found.', 'errors': [{'reason': 'purchaseTokenNotFound'}]}})
        if rest == '/edits' and method == 'POST' and 'edits' in DENY: return self.out(403, PERM)
        if rest == '/edits' and method == 'POST':
            eid = f"e{len(S['edits']) + 1}"; S['edits'][eid] = {'tracks': {}, 'listing': json.loads(json.dumps(S['listing']))}; return self.out(200, {'id': eid})
        mm = re.match(r'^/edits/(e\d+)(.*)$', rest)
        if mm and mm.group(1) in S['edits']:
            eid, tail = mm.group(1), mm.group(2)
            if up and tail == '/bundles' and method == 'POST':
                if q.get('uploadType') != 'media' or self.headers.get('Content-Type') != 'application/octet-stream' or not raw: return self.out(400, {'error': 'upload'})
                return self.out(200, {'versionCode': 515712, 'sha256': 'x'})
            if tail == '/tracks' and method == 'GET': return self.out(200, {'tracks': [{'track': 'production'}, {'track': TRACK, 'releases': S.get('rel', [])}]})
            mt = re.match(r'^/tracks/([a-z:]+)$', tail)
            if mt and method == 'PUT':
                if mt.group(1) != TRACK: return self.out(404, {'error': 'track'})
                S['edits'][eid]['tracks'][mt.group(1)] = j; return self.out(200, j)
            # 掲載の文と絵（編集の中で替えて、commit で確定する）
            ml = re.match(r'^/listings/([A-Za-z-]+)(?:/(icon|featureGraphic|phoneScreenshots))?$', tail)
            if ml:
                L = S['edits'][eid]['listing']; kind = ml.group(2)
                if ml.group(1) != 'ja-JP': return self.out(404, {'error': 'language'})
                if not kind and method == 'GET': return self.out(200, L['text']) if L['text'] else self.out(404, {'error': 'no listing'})
                if not kind and method == 'PUT':
                    if j.get('language') != 'ja-JP' or len(j.get('title', '')) > 30 or len(j.get('shortDescription', '')) > 80: return self.out(400, {'error': 'listing'})
                    L['text'] = j; return self.out(200, j)
                if kind and method == 'GET': return self.out(200, {'images': [{'id': str(i), 'sha256': h} for i, h in enumerate(L['images'][kind])]})
                if kind and method == 'DELETE': L['images'][kind] = []; return self.out(200, {'deleted': []})
                if kind and up and method == 'POST':
                    if q.get('uploadType') != 'media' or self.headers.get('Content-Type') != 'image/png' or raw[:8] != b'\x89PNG\r\n\x1a\n': return self.out(400, {'error': 'image'})
                    import hashlib
                    h = hashlib.sha256(raw).hexdigest(); L['images'][kind].append(h); return self.out(200, {'image': {'id': str(len(L['images'][kind])), 'sha256': h}})
            if tail == ':commit' and method == 'POST':
                for t in S['edits'][eid]['tracks'].values(): S['rel'] = t['releases']
                S['listing'] = S['edits'][eid]['listing']; S['commits'] = S.get('commits', 0) + 1
                return self.out(200, {'id': eid})
            if tail == '' and method == 'DELETE': return self.out(204)
        if rest == '/__log': return self.out(200, {'log': S['log']})
        if rest == '/__listing': return self.out(200, {'title': (S['listing']['text'] or {}).get('title'), 'images': {k: len(v) for k, v in S['listing']['images'].items()}, 'commits': S.get('commits', 0)})
        return self.out(404, {'error': f'{method} {rest}'})
    def do_GET(self): self.handle_any('GET')
    def do_POST(self): self.handle_any('POST')
    def do_PUT(self): self.handle_any('PUT')
    def do_PATCH(self): self.handle_any('PATCH')
    def do_DELETE(self): self.handle_any('DELETE')
TRACK = sys.argv[3] if len(sys.argv) > 3 else 'internal'
MAX_YEN = int(os.environ.get('FAKE_PLAY_MAX_YEN') or 0)
# 権限が無いまね：FAKE_PLAY_DENY=purchases（購入の口）・edits（掲載・リリースの口）。コンマで並べる
DENY = set(filter(None, (os.environ.get('FAKE_PLAY_DENY') or '').split(',')))
PERM = {'error': {'code': 401, 'message': 'The current user has insufficient permissions to perform the requested operation.', 'errors': [{'reason': 'permissionDenied'}]}}
HTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()

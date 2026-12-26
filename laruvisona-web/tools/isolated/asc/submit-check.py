#!/usr/bin/env python3
"""
App Store Connect の道具（.github/scripts/laru-asc.py）の「審査へ出す」（apply の only: submit）と「公開する」（only: release）を、手元の偽の API で確かめる。2026-12-26
  python3 tools/isolated/asc/submit-check.py      … laruvisona-web で。本物の App Store Connect にはつながない（127.0.0.1 だけ）
確かめること：用意がそろっていなければ、何も書かずに止まる（版の状態・ビルド・公開のしかた・商品・ほかの提出）／見るだけでは出さない／出すときは、版と商品を 1 つの提出に入れてから出す
"""
import json, os, re, subprocess, sys, tempfile, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..', '.github', 'scripts', 'laru-asc.py'))
FEE = 'jp.laruvisona.laru.call.number_setup'
OK = {'state': 'PREPARE_FOR_SUBMISSION', 'release': 'MANUAL', 'build': '202612262030', 'iap': 'READY_TO_SUBMIT', 'iapv': 'PREPARE_FOR_SUBMISSION', 'subs': [('old', 'COMPLETE')], 'items': []}
w, writes = dict(OK), []


class H(BaseHTTPRequestHandler):
    def log_message(self, *_a): pass
    def out(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        p = urllib.parse.urlparse(self.path).path
        if p == '/v1/apps': return self.out(200, {'data': [{'id': 'APP'}]})
        if p == '/v1/apps/APP/appStoreVersions': return self.out(200, {'data': [{'id': 'V', 'attributes': {'versionString': '1.0.1', 'appVersionState': w['state'], 'releaseType': w['release']}}, {'id': 'V0', 'attributes': {'versionString': '1.0', 'appVersionState': w.get('old', 'READY_FOR_DISTRIBUTION')}}]})
        if p == '/v1/appStoreVersions/V0': return self.out(200, {'data': {'id': 'V0', 'attributes': {'versionString': '1.0', 'appVersionState': 'PROCESSING_FOR_DISTRIBUTION'}}})
        if p == '/v1/appStoreVersions/V/build': return self.out(200, {'data': {'id': 'B', 'attributes': {'version': w['build']}} if w['build'] else None})
        if p == '/v1/apps/APP/inAppPurchasesV2': return self.out(200, {'data': [{'id': '11', 'attributes': {'productId': FEE, 'state': w['iap']}}]})
        if p == '/v2/inAppPurchases/11/versions': return self.out(200, {'data': [{'id': 'IV', 'attributes': {'state': w['iapv']}}]})
        if p == '/v1/reviewSubmissions': return self.out(200, {'data': [{'id': i, 'attributes': {'state': s}} for i, s in w['subs']]})
        if re.fullmatch(r'/v1/reviewSubmissions/\w+/items', p): return self.out(200, {'data': w['items']})
        self.out(404, {'errors': [{'code': 'NOT_FOUND', 'detail': p}]})
    def body(self): return json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)))
    def do_POST(self):
        b = self.body(); writes.append(('POST', self.path, b))
        if self.path == '/v1/reviewSubmissions': return self.out(201, {'data': {'id': 'S', 'attributes': {'state': 'READY_FOR_REVIEW'}}})
        if self.path == '/v1/reviewSubmissionItems': return self.out(201, {'data': {'id': 'I'}})
        if self.path == '/v1/appStoreVersionReleaseRequests': return self.out(201, {'data': {'id': 'R'}})
        self.out(404, {'errors': [{'code': 'NOT_FOUND'}]})
    def do_PATCH(self):
        writes.append(('PATCH', self.path, self.body())); self.out(200, {'data': {'id': 'S', 'attributes': {'state': 'WAITING_FOR_REVIEW'}}})


srv = ThreadingHTTPServer(('127.0.0.1', 0), H); PORT = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp(prefix='laru-asc-'); key = os.path.join(tmp, 'k.p8'); man = os.path.join(tmp, 'apply.json')
subprocess.run(f'openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out {key}', shell=True, check=True, stderr=subprocess.DEVNULL)
env = {**os.environ, 'LARU_ASC_API_BASE': f'http://127.0.0.1:{PORT}', 'ASC_KEY_PATH': key, 'ASC_ID': 'ABCDEFGHIJ', 'ASC_ISS': '00000000-0000-0000-0000-000000000000', 'no_proxy': '127.0.0.1', 'NO_PROXY': '127.0.0.1', 'LARU_ASC_WAIT': '0'}
def run(*extra, submit=None, release=None):
    with open(man, 'w', encoding='utf-8') as f: json.dump({'only': 'release', 'version': '1.0.1', 'release': {'version': release}} if release else {'only': 'submit', 'version': '1.0.1', 'submit': submit or {'version': '1.0.1', 'build': '202612262030', 'inAppPurchases': [FEE]}}, f)
    r = subprocess.run([sys.executable, TOOL, 'apply', '--manifest', man, *extra], env=env, capture_output=True, text=True); return r.returncode, r.stdout + r.stderr
fails = []
def ok(name, cond, extra=''):
    print(('OK  ' if cond else 'NG  ') + name + ('' if cond else '\n' + str(extra)))
    if not cond: fails.append(name)

for name, change, word in [('版の状態', {'state': 'IN_REVIEW'}, '版の状態が IN_REVIEW'), ('公開のしかたが自動', {'release': 'AFTER_APPROVAL'}, '手動ではない'), ('ちがうビルド', {'build': '202612251853'}, 'ビルドが 202612262030 ではない'),
                           ('商品の用意がまだ', {'iap': 'MISSING_METADATA'}, 'の用意がまだ'), ('1.0 の提出が終わっていない', {'subs': [('x', 'UNRESOLVED_ISSUES')]}, 'ほかの提出が終わっていない'), ('下書きに何か入っている', {'subs': [('d', 'READY_FOR_REVIEW')], 'items': [{'id': 'z'}]}, 'もう 1 件入っています')]:
    w.clear(); w.update({**OK, **change}); writes.clear(); code, out = run(); ok(f'{name}：何も書かずに止まる', code == 1 and not writes and word in out, (code, writes, out))
    if name != '下書きに何か入っている': code, out = run('--dry-run'); ok(f'{name}・見るだけ：わけを言うだけで、失敗にはしない', code == 0 and not writes and word in out and '::error::' not in out, (code, out))
w.clear(); w.update(OK); writes.clear()
code, out = run(submit={'version': '1.0.2', 'build': '1'}); ok('無い版：止まる', code == 1 and not writes and '版 1.0.2 がありません' in out, out)
code, out = run('--dry-run'); ok('見るだけ：出さない', code == 0 and not writes and '用意はそろっています' in out, out)
code, out = run(); rel = [sorted((b['data'].get('relationships') or {}).keys()) for _, _, b in writes]
ok('出す：1 つの提出に、版と商品を入れてから', code == 0 and [f'{m} {p}' for m, p, _ in writes] == ['POST /v1/reviewSubmissions', 'POST /v1/reviewSubmissionItems', 'POST /v1/reviewSubmissionItems', 'PATCH /v1/reviewSubmissions/S'] and rel[1] == ['appStoreVersion', 'reviewSubmission'] and rel[2] == ['inAppPurchaseVersion', 'reviewSubmission'] and writes[3][2]['data']['attributes'] == {'submitted': True} and '審査へ出しました（2 件' in out, (writes, out))
for name, old, want in [('審査中', 'IN_REVIEW', 1), ('断られている', 'REJECTED', 1), ('もう公開されている', 'READY_FOR_DISTRIBUTION', 0)]:
    w.clear(); w.update({**OK, 'old': old}); writes.clear(); code, out = run(release='1.0'); ok(f'公開する・{name}：何もしない', code == want and not writes, (code, writes, out)); code, out = run('--dry-run', release='1.0'); ok(f'公開する・{name}・見るだけ：失敗にはしない', code == 0 and not writes and '::error::' not in out, (code, out))
w.clear(); w.update({**OK, 'old': 'PENDING_DEVELOPER_RELEASE'}); writes.clear(); code, out = run('--dry-run', release='1.0'); ok('公開する・見るだけ：出さない', code == 0 and not writes and '公開できます' in out, out)
code, out = run(release='1.0'); ok('公開する・リリース待ち：その版だけを出す', code == 0 and [(m, p, b['data']['relationships']['appStoreVersion']['data']['id']) for m, p, b in writes] == [('POST', '/v1/appStoreVersionReleaseRequests', 'V0')], (writes, out))
print(f'{len(fails)} 件 NG' if fails else 'すべて OK'); sys.exit(1 if fails else 0)

#!/usr/bin/env python3
"""
App Store Connect の道具（.github/scripts/laru-asc.py）の「審査に出し直す」（apply の only: resubmit）を、手元の偽の API で確かめる。2026-12-30
  python3 tools/isolated/asc/resubmit-check.py      … laruvisona-web で。本物の App Store Connect にはつながない（127.0.0.1 だけ）
確かめること：提出・版・ビルドのどれかが違えば、何も書かずに止まる／見るだけでは出さない／断られた項目だけに「済んだ」を付けて、同じ提出を送る／もう戻っていれば何もしない
"""
import json, os, re, subprocess, sys, tempfile, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..', '.github', 'scripts', 'laru-asc.py'))
OK = {'state': 'REJECTED', 'release': 'MANUAL', 'build': '202612231245', 'subs': [('SUB', 'UNRESOLVED_ISSUES'), ('OLD', 'COMPLETE')], 'items': [('I1', 'REJECTED'), ('I2', 'ACCEPTED'), ('I3', 'READY_FOR_REVIEW')]}
w, writes = dict(OK), []


class H(BaseHTTPRequestHandler):
    def log_message(self, *_a): pass
    def out(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        p = urllib.parse.urlparse(self.path).path
        if p == '/v1/apps': return self.out(200, {'data': [{'id': 'APP'}]})
        if p == '/v1/apps/APP/appStoreVersions': return self.out(200, {'data': [{'id': 'V', 'attributes': {'versionString': '1.0', 'appVersionState': w['state'], 'releaseType': w['release']}}]})
        if p == '/v1/appStoreVersions/V/build': return self.out(200, {'data': {'id': 'B', 'attributes': {'version': w['build']}}})
        if p == '/v1/reviewSubmissions': return self.out(200, {'data': [{'id': i, 'attributes': {'state': s}} for i, s in w['subs']]})
        if p == '/v1/reviewSubmissions/SUB/items': return self.out(200, {'data': [{'id': i, 'attributes': {'state': s}} for i, s in w['items']]})
        self.out(404, {'errors': [{'code': 'NOT_FOUND', 'detail': p}]})
    def do_POST(self): writes.append(('POST', self.path, None)); self.out(404, {'errors': [{'code': 'NOT_FOUND'}]})
    def do_PATCH(self):
        b = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0))); writes.append(('PATCH', self.path, b['data']['attributes'])); self.out(200, {'data': {'id': 'SUB', 'attributes': {'state': 'WAITING_FOR_REVIEW'}}})


srv = ThreadingHTTPServer(('127.0.0.1', 0), H); PORT = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
tmp = tempfile.mkdtemp(prefix='laru-asc-'); key = os.path.join(tmp, 'k.p8'); man = os.path.join(tmp, 'apply.json')
subprocess.run(f'openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out {key}', shell=True, check=True, stderr=subprocess.DEVNULL)
SRC = open(os.path.join(HERE, 'submit-check.py'), encoding='utf-8').read(); extra = re.search(r"env = \{\*\*os\.environ, (.*)\}\n", SRC).group(1)
env = {**os.environ, **eval('{' + extra + '}')}
def run(*x, want=None):
    with open(man, 'w', encoding='utf-8') as f: json.dump({'only': 'resubmit', 'resubmit': want or {'version': '1.0', 'build': '202612231245', 'submission': 'SUB'}}, f)
    r = subprocess.run([sys.executable, TOOL, 'apply', '--manifest', man, *x], env=env, capture_output=True, text=True); return r.returncode, r.stdout + r.stderr
fails = []
def ok(name, cond, extra=''):
    print(('OK  ' if cond else 'NG  ') + name + ('' if cond else '\n' + str(extra)))
    if not cond: fails.append(name)
for name, change, word in [('版の状態', {'state': 'PREPARE_FOR_SUBMISSION'}, '版の状態が'), ('公開のしかたが自動', {'release': 'AFTER_APPROVAL'}, '手動ではない'), ('ちがうビルド', {'build': '1'}, 'ではない（1）'),
                           ('提出が別の状態', {'subs': [('SUB', 'COMPLETE')]}, '止まっている状態ではない'), ('提出が無い', {'subs': [('OLD', 'UNRESOLVED_ISSUES')]}, '見つからない'),
                           ('ほかの提出が動いている', {'subs': [('SUB', 'UNRESOLVED_ISSUES'), ('X', 'IN_REVIEW')]}, 'ほかの提出が終わっていない'), ('知らない状態の項目', {'items': [('I1', 'REMOVED')]}, '知らない状態'), ('中身が無い', {'items': []}, '中身が読めない')]:
    w.clear(); w.update({**OK, **change}); writes.clear(); code, out = run(); ok(f'{name}：何も書かずに止まる', code == 1 and not writes and word in out, (code, writes, out))
    code, out = run('--dry-run'); ok(f'{name}・見るだけ：失敗にはしない', code == 0 and not writes and '::error::' not in out, out)
w.clear(); w.update(OK); writes.clear()
code, out = run('--dry-run'); ok('見るだけ：出さない', code == 0 and not writes and '出し直せます（「済んだ」を付ける項目 1 件' in out, out)
code, out = run(); ok('出し直す：断られた項目だけに「済んだ」→ 同じ提出を送る', code == 0 and writes == [('PATCH', '/v1/reviewSubmissionItems/I1', {'resolved': True}), ('PATCH', '/v1/reviewSubmissions/SUB', {'submitted': True})] and 'WAITING_FOR_REVIEW' in out, (code, writes, out))
for s in ('WAITING_FOR_REVIEW', 'IN_REVIEW'):
    w.clear(); w.update({**OK, 'subs': [('SUB', s)]}); writes.clear(); code, out = run(); ok(f'もう審査に戻っている（{s}）：何もしない', code == 0 and not writes and 'もう審査に戻っています' in out, (code, writes, out))
print(f'{len(fails)} 件 NG' if fails else 'すべて OK'); sys.exit(1 if fails else 0)

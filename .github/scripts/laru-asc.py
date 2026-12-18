#!/usr/bin/env python3
# LARU アプリ（株式会社LaruVisona）：App Store Connect API の小さな道具（GitHub Actions 用・2026-12-18）
#   使うのは Python の標準の部品と openssl だけ。鍵の中身・トークン・証明書の中身は出さない
#   prepare-key   … Secrets の鍵を整えて $RUNNER_TEMP/AuthKey.p8 に置き、ASC_ID・ASC_ISS・ASC_KEY_PATH を GITHUB_ENV へ
#   builds        … このアプリの最近のビルドと状態を並べる
#   wait          … 上げたビルドの処理（VALID・社内テストの状態）を待つ
#   notes         … ビルドの「テストする内容」を入れる
#   identities    … この Mac の鍵束にある署名の身元（証明書＋秘密鍵）を JSON で出す（macOS だけ）
#   certs         … チームの証明書の数を種類ごとに出す。--revoke で、この回に作られた開発用だけを取り消す
import argparse, base64, datetime, hashlib, json, os, re, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

BUNDLE_ID = 'jp.laruvisona.laru'
DEV_TYPES = {'DEVELOPMENT', 'IOS_DEVELOPMENT'}
JST = datetime.timezone(datetime.timedelta(hours=9))


def api_base():
    # 試験のときだけ、手元の偽の API へ向けられる（127.0.0.1 だけ。本物の鍵が外へ出ないように）
    b = os.environ.get('LARU_ASC_API_BASE', '')
    return b.rstrip('/') if b.startswith('http://127.0.0.1:') else 'https://api.appstoreconnect.apple.com'


def say(msg):
    print(msg, flush=True)


# ---- 鍵 -----------------------------------------------------------------

def clean(v):
    return re.sub('[\u200b\u200c\u200d\u2060\ufeff]', '', (v or '')).replace('\u00a0', ' ').strip()


def cmd_prepare_key(_a):
    # スマホから貼ると、前後の空白・改行の形・見えない文字が混ざることがある。形を整えてから使う。
    # 鍵の中身・ID は出さず、長さや行の数だけを出す（GitHub もログでは隠す）
    kid, iss, raw = clean(os.environ.get('ASC_KEY_ID')), clean(os.environ.get('ASC_ISSUER_ID')), os.environ.get('ASC_KEY_P8') or ''
    is_kid = lambda v: re.fullmatch(r'[A-Z0-9]{10}', v) is not None
    is_iss = lambda v: re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', v) is not None
    if not is_kid(kid) and is_kid(iss) and is_iss(kid):
        kid, iss = iss, kid
        say('ASC_KEY_ID と ASC_ISSUER_ID が入れ替わっていたので、入れ替えて使います')
    if not is_kid(kid):
        say(f'::error::ASC_KEY_ID の形が違います（英数字 10 文字のはず・いまは {len(kid)} 文字）'); return 1
    if not is_iss(iss):
        say(f'::error::ASC_ISSUER_ID の形が違います（ハイフン入りの 36 文字のはず・いまは {len(iss)} 文字）'); return 1
    s = clean(raw).replace('\r', '')
    lines = s.split('\n')
    info = f'{len(s)} 文字・{len(lines)} 行・BEGIN の行 {"あり" if "BEGIN" in s else "なし"}・END の行 {"あり" if "END" in s else "なし"}'
    body = '\n'.join(l for l in lines if 'BEGIN' not in l and 'END' not in l) if 'BEGIN' in s else s
    b64 = re.sub(r'[^A-Za-z0-9+/=]', '', body)
    try:
        der = base64.b64decode(b64 + '=' * (-len(b64) % 4), validate=True)
    except Exception:
        say(f'::error::ASC_KEY_P8 を鍵として読めません（{info}）'); return 1
    if not 100 <= len(der) <= 250 or der[:1] != b'\x30':
        say(f'::error::ASC_KEY_P8 が .p8 の鍵の形ではありません（{info}・中身 {len(der)} バイト）'); return 1
    b64 = base64.b64encode(der).decode()
    pem = '-----BEGIN PRIVATE KEY-----\n' + '\n'.join(b64[i:i + 64] for i in range(0, len(b64), 64)) + '\n-----END PRIVATE KEY-----\n'
    path = os.path.join(os.environ.get('RUNNER_TEMP') or '.', 'AuthKey.p8')
    old = os.umask(0o077)
    try:
        with open(path, 'w') as f:
            f.write(pem)
    finally:
        os.umask(old)
    r = subprocess.run(['openssl', 'pkey', '-in', path, '-noout'], capture_output=True)
    if r.returncode != 0:
        os.remove(path)
        say('::error::ASC_KEY_P8 が秘密鍵として読めません'); return 1
    env = os.environ.get('GITHUB_ENV')
    if env:
        with open(env, 'a') as f:
            f.write(f'ASC_ID={kid}\nASC_ISS={iss}\nASC_KEY_PATH={path}\n')
    say(f'鍵：そろっています（{info}）・秘密鍵として読めます')
    return 0


# ---- 呼び出し ------------------------------------------------------------

def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def der_to_raw(sig):
    """ECDSA の署名（DER の SEQUENCE{INTEGER r, INTEGER s}）を JWS の形（r と s を 32 バイトずつ）にする"""
    if len(sig) < 8 or sig[0] != 0x30:
        raise ValueError('署名の形が違います')
    i = 2 + (sig[1] & 0x7f if sig[1] & 0x80 else 0)
    out = b''
    for _ in range(2):
        if sig[i] != 0x02:
            raise ValueError('署名の形が違います')
        n = sig[i + 1]
        v = sig[i + 2:i + 2 + n].lstrip(b'\x00')
        i += 2 + n
        if len(v) > 32:
            raise ValueError('署名の形が違います')
        out += v.rjust(32, b'\x00')
    return out


_tok = {'v': None, 'at': 0}


def token():
    now = int(time.time())
    if _tok['v'] and now - _tok['at'] < 600:
        return _tok['v']
    kid, iss, path = os.environ.get('ASC_ID'), os.environ.get('ASC_ISS'), os.environ.get('ASC_KEY_PATH')
    if not (kid and iss and path and os.path.exists(path)):
        raise SystemExit('::error::鍵がありません（先に prepare-key）')
    h = b64u(json.dumps({'alg': 'ES256', 'kid': kid, 'typ': 'JWT'}, separators=(',', ':')).encode())
    p = b64u(json.dumps({'iss': iss, 'iat': now - 10, 'exp': now + 1100, 'aud': 'appstoreconnect-v1'}, separators=(',', ':')).encode())
    msg = f'{h}.{p}'.encode()
    r = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', path], input=msg, capture_output=True)
    if r.returncode != 0:
        raise SystemExit('::error::鍵で署名できません')
    _tok.update(v=f'{h}.{p}.{b64u(der_to_raw(r.stdout))}', at=now)
    return _tok['v']


class ApiError(Exception):
    pass


def call(method, path, params=None, body=None, ok=(200, 201, 204)):
    if path.startswith(('https://', 'http://')):
        # 次のページ（links.next）。同じ API の宛先だけ
        if not path.startswith(api_base() + '/'):
            raise ApiError('次のページの宛先が違います')
        url, path = path, urllib.parse.urlparse(path).path
    else:
        url = api_base() + path + ('?' + urllib.parse.urlencode(params, safe='[],') if params else '')
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(4):
        req = urllib.request.Request(url, data=data, method=method, headers={'Authorization': 'Bearer ' + token(), 'Content-Type': 'application/json', 'Accept': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                t = r.read()
                return json.loads(t) if t else {}
        except urllib.error.HTTPError as e:
            t = e.read()
            if e.code in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(5 * (attempt + 1)); continue
            try:
                errs = json.loads(t).get('errors') or []
            except Exception:
                errs = []
            detail = ' / '.join(f"{x.get('code', '')}: {x.get('detail') or x.get('title') or ''}" for x in errs[:3]) or '（説明なし）'
            raise ApiError(f'{method} {path} → {e.code} {detail}')
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt < 3:
                time.sleep(5 * (attempt + 1)); continue
            raise ApiError(f'{method} {path} → つながりません（{getattr(e, "reason", e)}）')
    raise ApiError(f'{method} {path} → 失敗')


def app_id():
    j = call('GET', '/v1/apps', {'filter[bundleId]': BUNDLE_ID, 'limit': 1})
    d = j.get('data') or []
    if not d:
        raise ApiError(f'アプリ {BUNDLE_ID} が App Store Connect に見つかりません')
    return d[0]['id']


PROC = {'PROCESSING': '処理中', 'VALID': '処理済み', 'FAILED': '失敗', 'INVALID': '使えない（INVALID）'}
INTERNAL = {
    'PROCESSING': '社内テストの準備中', 'PROCESSING_EXCEPTION': '社内テストの準備で例外', 'MISSING_EXPORT_COMPLIANCE': '輸出規制の答えが要る',
    'READY_FOR_BETA_TESTING': 'テストできる', 'IN_BETA_TESTING': '社内テスト中（配っています）', 'EXPIRED': '期限切れ',
    'IN_EXPORT_COMPLIANCE_REVIEW': '輸出規制の確認中',
}


def jst(s):
    if not s:
        return '?'
    try:
        return datetime.datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(JST).strftime('%m/%d %H:%M')
    except ValueError:
        return s


def list_builds(app, limit=5, version=None):
    q = {'filter[app]': app, 'sort': '-uploadedDate', 'limit': limit, 'include': 'buildBetaDetail,preReleaseVersion'}
    if version:
        q['filter[version]'] = version
    j = call('GET', '/v1/builds', q)
    inc = {(x['type'], x['id']): x.get('attributes') or {} for x in j.get('included') or []}
    out = []
    for b in j.get('data') or []:
        a = b.get('attributes') or {}
        rel = b.get('relationships') or {}
        bd = ((rel.get('buildBetaDetail') or {}).get('data') or {})
        pv = ((rel.get('preReleaseVersion') or {}).get('data') or {})
        out.append({
            'id': b['id'], 'build': a.get('version'), 'uploaded': a.get('uploadedDate'), 'state': a.get('processingState'), 'expired': a.get('expired'),
            'internal': inc.get(('buildBetaDetails', bd.get('id')), {}).get('internalBuildState'),
            'version': inc.get(('preReleaseVersions', pv.get('id')), {}).get('version'),
        })
    return out


def line(b):
    st = PROC.get(b['state'], b['state'] or '?')
    it = INTERNAL.get(b['internal'], b['internal'] or '?')
    exp = '・期限切れ' if b.get('expired') else ''
    return f"{b.get('version') or '?'}（{b['build']}）：{st}・{it}{exp}・上げた時刻 {jst(b['uploaded'])}"


def cmd_builds(a):
    app = app_id()
    bs = list_builds(app, a.limit)
    say(f'最近のビルド（{len(bs)} 件・新しい順）')
    for b in bs:
        say('  ' + line(b))
    return 0


def cmd_wait(a):
    app = app_id()
    end = time.time() + a.timeout
    last = None
    while True:
        bs = list_builds(app, 1, a.build)
        b = bs[0] if bs else None
        now = line(b) if b else f'{a.build}：まだ App Store Connect に見えていません'
        if now != last:
            say(f'{datetime.datetime.now(JST).strftime("%H:%M:%S")} {now}')
            last = now
        if b and b['state'] in ('FAILED', 'INVALID'):
            say(f'::error::ビルド {a.build} は App Store Connect の処理で{PROC[b["state"]]}になりました（Apple からのメールを見てください）')
            return 1
        if b and b['state'] == 'VALID' and b['internal'] not in (None, 'PROCESSING'):
            if b['internal'] == 'MISSING_EXPORT_COMPLIANCE':
                say('::warning::輸出規制の答えが要る状態です（Info.plist の ITSAppUsesNonExemptEncryption を確かめる）')
            out = os.environ.get('GITHUB_OUTPUT')
            if out:
                with open(out, 'a') as f:
                    f.write(f'build_id={b["id"]}\nstate={b["state"]}\ninternal={b["internal"]}\n')
            say(f'処理が済みました：{line(b)}')
            return 0
        if time.time() > end:
            say(f'::warning::{a.timeout // 60} 分待ちましたが、まだ処理中です（あとで TestFlight を見てください）')
            return 0
        time.sleep(a.every)


def cmd_notes(a):
    try:
        text = open(a.file, encoding='utf-8').read().strip()
    except OSError:
        say(f'::warning::「テストする内容」のファイルがありません：{a.file}'); return 0
    if not text:
        say('「テストする内容」は空なので入れません'); return 0
    text = text[:3900]
    try:
        app = app_id()
        bs = list_builds(app, 1, a.build)
        if not bs:
            say(f'::warning::ビルド {a.build} が見つからないので、「テストする内容」を入れられません'); return 0
        bid = bs[0]['id']
        locs = [d['attributes']['locale'] for d in (call('GET', f'/v1/apps/{app}/betaAppLocalizations', {'limit': 50}).get('data') or [])]
        locale = 'ja' if 'ja' in locs or not locs else locs[0]
        have = {d['attributes']['locale']: d['id'] for d in (call('GET', f'/v1/builds/{bid}/betaBuildLocalizations', {'limit': 50}).get('data') or [])}
        if locale in have:
            call('PATCH', f'/v1/betaBuildLocalizations/{have[locale]}', body={'data': {'type': 'betaBuildLocalizations', 'id': have[locale], 'attributes': {'whatsNew': text}}})
        else:
            call('POST', '/v1/betaBuildLocalizations', body={'data': {'type': 'betaBuildLocalizations', 'attributes': {'locale': locale, 'whatsNew': text},
                                                                    'relationships': {'build': {'data': {'type': 'builds', 'id': bid}}}}})
        say(f'「テストする内容」を入れました（{locale}・{len(text)} 文字）')
    except ApiError as e:
        say(f'::warning::「テストする内容」を入れられませんでした：{e}')
    return 0


# ---- 証明書 --------------------------------------------------------------

def norm_serial(s):
    return (s or '').upper().replace(':', '').lstrip('0')


def cmd_identities(a):
    """この Mac の鍵束で、秘密鍵のそろった署名の身元（コード署名用）を出す。証明書の通し番号は openssl で読む"""
    r = subprocess.run(['security', 'find-identity', '-v', '-p', 'codesigning'], capture_output=True, text=True)
    ids = {m.group(1).upper(): m.group(2) for m in re.finditer(r'\b([0-9A-Fa-f]{40})\s+"([^"]+)"', r.stdout or '')}
    certs = subprocess.run(['security', 'find-certificate', '-a', '-p'], capture_output=True, text=True).stdout or ''
    out = []
    for pem in re.findall(r'-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----', certs, re.S):
        der = base64.b64decode(''.join(pem.splitlines()[1:-1]))
        sha1 = hashlib.sha1(der).hexdigest().upper()
        if sha1 not in ids:
            continue
        s = subprocess.run(['openssl', 'x509', '-inform', 'DER', '-noout', '-serial'], input=der, capture_output=True).stdout.decode().strip()
        out.append({'sha1': sha1, 'name': ids[sha1], 'serial': norm_serial(s.split('=', 1)[-1])})
    with open(a.out, 'w') as f:
        json.dump(out, f)
    kinds = {}
    for x in out:
        k = 'API で作った開発用' if ('Development' in x['name'] or 'Developer' in x['name']) else ('配布用' if 'Distribution' in x['name'] else 'その他')
        kinds[k] = kinds.get(k, 0) + 1
    say(f'この Mac の署名の身元：{len(out)} 件 ' + ('・'.join(f'{k} {v}' for k, v in kinds.items()) if kinds else ''))
    return 0


def cmd_certs(a):
    j = call('GET', '/v1/certificates', {'limit': 200})
    data = j.get('data') or []
    by = {}
    api_dev = 0
    for d in data:
        t = (d.get('attributes') or {}).get('certificateType') or '?'
        by[t] = by.get(t, 0) + 1
        if t in DEV_TYPES and 'Created via API' in ((d.get('attributes') or {}).get('name') or '') + ((d.get('attributes') or {}).get('displayName') or ''):
            api_dev += 1
    say('チームの証明書：' + ('・'.join(f'{k} {v}' for k, v in sorted(by.items())) or 'なし') + f'（うち API で作った開発用 {api_dev}）')
    if not a.revoke:
        return 0
    try:
        before = {x['sha1'] for x in json.load(open(a.before))} if a.before and os.path.exists(a.before) else set()
        now = json.load(open(a.revoke))
    except (OSError, ValueError):
        say('この回の署名の身元を読めないので、取り消しはしません'); return 0
    # この回に新しくできた、開発用の身元だけ（前からあったもの・配布用は触らない）
    mine = {x['serial'] for x in now if x['sha1'] not in before and ('Development' in x['name'] or 'Developer' in x['name']) and x.get('serial')}
    other = [x for x in now if x['sha1'] not in before and not ('Development' in x['name'] or 'Developer' in x['name'])]
    if other:
        say(f'::warning::この回に開発用ではない署名の身元が {len(other)} 件できています（取り消しはしません）')
    if not mine:
        say('この回に作られた開発用の証明書はありません'); return 0
    n = 0
    for d in data:
        at = d.get('attributes') or {}
        if at.get('certificateType') in DEV_TYPES and norm_serial(at.get('serialNumber')) in mine:
            try:
                call('DELETE', f'/v1/certificates/{d["id"]}')
                n += 1
                say(f'この回に作った開発用の証明書を取り消しました（期限 {(at.get("expirationDate") or "?")[:10]}）')
            except ApiError as e:
                say(f'::warning::開発用の証明書を取り消せませんでした：{e}')
    if n < len(mine):
        say(f'::warning::この回に作った開発用の証明書 {len(mine)} 件のうち {len(mine) - n} 件は、チームの一覧に見つかりませんでした')
    return 0


def all_pages(path, params=None, limit_pages=10):
    """data を全ページぶん集める（included もまとめる）"""
    j = call('GET', path, params)
    data, inc = list(j.get('data') or []), list(j.get('included') or [])
    n = 1
    while (j.get('links') or {}).get('next') and n < limit_pages:
        j = call('GET', j['links']['next'])
        data += j.get('data') or []
        inc += j.get('included') or []
        n += 1
    return data, inc


def cmd_review_state(a):
    """審査に出す前の様子を読むだけ（何も変えない）。審査用アカウントの名前・パスワード、連絡先の中身は出さない"""
    app = app_id()
    say('== App Store の版')
    vers, _ = all_pages(f'/v1/apps/{app}/appStoreVersions', {'filter[platform]': 'IOS', 'limit': 10})
    for v in vers[:3]:
        at = v.get('attributes') or {}
        bj = call('GET', f'/v1/appStoreVersions/{v["id"]}/build').get('data') or {}
        bno = (bj.get('attributes') or {}).get('version') if bj else None
        say(f"  {at.get('versionString')}：{at.get('appVersionState') or at.get('appStoreState')}・公開のしかた {at.get('releaseType')}・ビルド {bno or 'なし'}・id {v['id'][:8]}…")
    if vers:
        vid = vers[0]['id']
        locs, _ = all_pages(f'/v1/appStoreVersions/{vid}/appStoreVersionLocalizations', {'limit': 50})
        for l in locs:
            at = l.get('attributes') or {}
            ln = lambda k: len(at.get(k) or '')
            say(f"  言語 {at.get('locale')}：説明 {ln('description')} 字・キーワード {ln('keywords')} 字・宣伝文 {ln('promotionalText')} 字・新しい所 {ln('whatsNew')} 字・サポート URL {'あり' if at.get('supportUrl') else 'なし'}・マーケティング URL {'あり' if at.get('marketingUrl') else 'なし'}")
            sets, inc = all_pages(f'/v1/appStoreVersionLocalizations/{l["id"]}/appScreenshotSets', {'include': 'appScreenshots', 'limit': 50})
            for st in sets:
                shots = ((st.get('relationships') or {}).get('appScreenshots') or {}).get('data') or []
                say(f"    写真 {(st.get('attributes') or {}).get('screenshotDisplayType')}：{len(shots)} 枚・id {st['id'][:8]}…")
        rd = call('GET', f'/v1/appStoreVersions/{vid}/appStoreReviewDetail').get('data') or {}
        at = rd.get('attributes') or {}
        if rd:
            have = lambda k: 'あり' if at.get(k) else 'なし'
            say(f"  審査の方への情報：連絡先の名前 {have('contactLastName')}・電話 {have('contactPhone')}・メール {have('contactEmail')}・"
                f"審査用アカウント {'要る' if at.get('demoAccountRequired') else '要らない'}（名前 {have('demoAccountName')}・パスワード {have('demoAccountPassword')}）・メモ {len(at.get('notes') or '')} 字")
        else:
            say('  審査の方への情報：まだありません')
    say('== 審査への提出')
    try:
        rs, _ = all_pages('/v1/reviewSubmissions', {'filter[app]': app, 'filter[platform]': 'IOS', 'limit': 10})
        for r in rs[:5]:
            at = r.get('attributes') or {}
            say(f"  {at.get('state')}・出した時刻 {jst(at.get('submittedDate'))}・id {r['id'][:8]}…")
        if not rs:
            say('  なし')
    except ApiError as e:
        say(f'  読めません：{e}')
    say('== アプリ内課金')
    groups, inc = all_pages(f'/v1/apps/{app}/subscriptionGroups', {'include': 'subscriptions', 'limit[subscriptions]': 50, 'limit': 50})
    subs = {x['id']: x.get('attributes') or {} for x in inc if x.get('type') == 'subscriptions'}
    states = {}
    for g in groups:
        ids = [d['id'] for d in ((g.get('relationships') or {}).get('subscriptions') or {}).get('data') or []]
        for i in ids:
            st = subs.get(i, {}).get('state') or '?'
            states[st] = states.get(st, 0) + 1
        say(f"  グループ「{(g.get('attributes') or {}).get('referenceName')}」：" + '・'.join(f"{subs.get(i, {}).get('productId')}={subs.get(i, {}).get('state')}" for i in ids))
    say('  サブスクリプションの状態：' + ('・'.join(f'{k} {v}' for k, v in sorted(states.items())) or 'なし') + f'（グループ {len(groups)}）')
    iaps, _ = all_pages(f'/v1/apps/{app}/inAppPurchasesV2', {'limit': 50})
    for x in iaps:
        at = x.get('attributes') or {}
        say(f"  追加の購入 {at.get('productId')}：{at.get('inAppPurchaseType')}・{at.get('state')}")
    if not iaps:
        say('  追加の購入：なし')
    return 0


def main(argv=None):
    p = argparse.ArgumentParser(description='LARU アプリ：App Store Connect API の小さな道具')
    sp = p.add_subparsers(dest='cmd', required=True)
    sp.add_parser('prepare-key')
    b = sp.add_parser('builds'); b.add_argument('--limit', type=int, default=5)
    w = sp.add_parser('wait'); w.add_argument('--build', required=True); w.add_argument('--timeout', type=int, default=2400); w.add_argument('--every', type=int, default=30)
    n = sp.add_parser('notes'); n.add_argument('--build', required=True); n.add_argument('--file', required=True)
    i = sp.add_parser('identities'); i.add_argument('--out', required=True)
    c = sp.add_parser('certs'); c.add_argument('--revoke'); c.add_argument('--before')
    sp.add_parser('review-state')
    a = p.parse_args(argv)
    fn = {'prepare-key': cmd_prepare_key, 'builds': cmd_builds, 'wait': cmd_wait, 'notes': cmd_notes, 'identities': cmd_identities, 'certs': cmd_certs,
          'review-state': cmd_review_state}[a.cmd]
    try:
        return fn(a)
    except ApiError as e:
        say(f'::error::App Store Connect API：{e}')
        return 1


if __name__ == '__main__':
    sys.exit(main())

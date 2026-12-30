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
            # 401：鍵も札も正しいのに、Apple 側が一時的に断ることがある（2026-12-23：処理を 19 分待ったあとに 1 回出て、確かめが止まった）。
            # 札を作り直して、もう一度。鍵がほんとうに違うときは、作り直しても 401 のままなので、4 回目でそのまま知らせる
            if e.code == 401 and attempt < 3:
                _tok.update(v=None, at=0)
                time.sleep(5 * (attempt + 1)); continue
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


MASK = [(re.compile(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'), '（メールの宛先）'), (re.compile(r'(?<!\d)(?:\+81[\s-]?\d{1,4}|0\d{1,4})[\s-]?\d{1,4}[\s-]?\d{3,4}(?!\d)'), '（電話番号）')]


def masked(t):
    for rx, rep in MASK:
        t = rx.sub(rep, t or '')
    return t


def show_block(title, t):
    say(f'---- {title}（{len(t or "")} 字）')
    for ln in masked(t).splitlines() or ['（空）']:
        say('    | ' + ln)


# 購入の知らせ（App Store Server Notifications）の宛先：アプリの項目の名前（宛先・版）
NOTICE = {'production': ('subscriptionStatusUrl', 'subscriptionStatusUrlVersion'), 'sandbox': ('subscriptionStatusUrlForSandbox', 'subscriptionStatusUrlVersionForSandbox')}


def show_app_info(app):
    """アプリの情報：名前・プライバシーポリシーの URL・種類・年齢の区分の答え（まだ答えていない項目も名前で出す）"""
    say('== アプリの情報')
    at = (call('GET', f'/v1/apps/{app}').get('data') or {}).get('attributes') or {}
    say(f"  主な言語 {at.get('primaryLocale')}・第三者の内容の権利 {at.get('contentRightsDeclaration') or '答えていない'}")
    note = lambda x: f"{at.get(NOTICE[x][0]) or 'なし'}（{at.get(NOTICE[x][1]) or '版の指定なし'}）"
    say(f"  購入の知らせの宛先（更新・解約・返金）：本番 {note('production')}・Sandbox {note('sandbox')}")
    try:
        av = call('GET', f'/v1/apps/{app}/appAvailabilityV2').get('data') or {}
        ter = all_pages(f'/v2/appAvailabilities/{av["id"]}/territoryAvailabilities', {'limit': 200, 'include': 'territory'})[0] if av else []
        on = sorted(((x.get('relationships') or {}).get('territory') or {}).get('data', {}).get('id') or '?' for x in ter if (x.get('attributes') or {}).get('available'))
        say(f"  配る国：{len(on)}（{'・'.join(on[:8])}{'…' if len(on) > 8 else ''}）・新しい国にも配る {(av.get('attributes') or {}).get('availableInNewTerritories')}")
    except ApiError as e:
        say(f'  配る国：読めません（{e}）')
    infos, _ = all_pages(f'/v1/apps/{app}/appInfos', {'limit': 5})
    for inf in infos:
        ia = inf.get('attributes') or {}
        say(f"  情報の版 {inf['id'][:8]}…：{ia.get('state') or ia.get('appStoreState')}・年齢の区分 {ia.get('appStoreAgeRating') or 'まだ'}")
        for l in all_pages(f'/v1/appInfos/{inf["id"]}/appInfoLocalizations', {'limit': 50})[0]:
            la = l.get('attributes') or {}
            say(f"    {la.get('locale')}：名前「{la.get('name')}」・副題「{la.get('subtitle') or ''}」・プライバシーポリシー {la.get('privacyPolicyUrl') or 'なし'}")
        for k in ('primaryCategory', 'secondaryCategory'):
            c = call('GET', f'/v1/appInfos/{inf["id"]}/{k}').get('data') or {}
            say(f"    {'主な種類' if k == 'primaryCategory' else '2 つ目の種類'}：{c.get('id') or 'なし'}")
        ra = (call('GET', f'/v1/appInfos/{inf["id"]}/ageRatingDeclaration').get('data') or {}).get('attributes') or {}
        said = {k: v for k, v in sorted(ra.items()) if v is not None}
        say('    年齢の区分の答え：' + ('・'.join(f'{k}={v}' for k, v in said.items() if v not in (False, 'NONE')) or '（「なし」以外の答えは無い）'))
        say(f"      「なし」の答え {sum(1 for v in said.values() if v in (False, 'NONE'))} 件・まだ答えていない項目：" + ('・'.join(k for k, v in sorted(ra.items()) if v is None) or 'なし'))


def cmd_review_state(a):
    """審査に出す前の様子を読むだけ（何も変えない）。審査用アカウントの名前・パスワード、連絡先の中身は出さない"""
    app = app_id()
    try:
        show_app_info(app)
    except ApiError as e:
        say(f'  読めません：{e}')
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
            if getattr(a, 'show_text', False):
                for k in ('description', 'keywords', 'promotionalText', 'supportUrl', 'marketingUrl'):
                    show_block(f'{at.get("locale")} の {k}', at.get(k) or '')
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
            if getattr(a, 'show_text', False):
                show_block('審査の方へのメモ', at.get('notes') or '')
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


# ---- 掲載の情報をそろえる（apply）------------------------------------------
# 何を変えるかは、リポジトリの中の manifest（JSON）に書く。--dry-run なら読むだけで、何が変わるかを出す
#   {"locale": "ja", "build": "latest" か "202612182024",
#    "listing": {"description": "ja/description.txt", "keywords": "ja/keywords.txt", "promotionalText": "ja/promotional.txt"},
#    "reviewNotes": "review-notes.txt",
#    "ageRating": {"messagingAndChat": true, "sharedLocation": false},
#    "serverNotifications": {"production": "https://laruvisona.jp/…", "sandbox": "https://laruvisona.jp/…"},
#    "screenshots": {"APP_IPHONE_67": "screenshots/67", "APP_IPHONE_61": "screenshots/61"}}
#   パスは manifest のある場所から。審査用アカウントの名前・パスワードには触らない
EDITABLE = {'PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY', 'READY_FOR_REVIEW'}
LIMITS = {'description': 4000, 'keywords': 100, 'promotionalText': 170, 'whatsNew': 4000}
# もう配信している版（この状態のときだけ、次の版を作れる）
DELIVERED = {'READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'}


def upload_put(op, data):
    """写真の中身を、Apple が渡した宛先へ送る（API のトークンは付けない）"""
    url = op.get('url') or ''
    u = urllib.parse.urlparse(url)
    test = api_base().startswith('http://127.0.0.1:')
    if not ((u.scheme == 'https' and (u.hostname or '').endswith('.apple.com')) or (test and url.startswith('http://127.0.0.1:'))):
        raise ApiError('写真を上げる宛先が想定と違います')
    off, ln = int(op.get('offset') or 0), int(op.get('length') or len(data))
    hdr = {h['name']: h['value'] for h in op.get('requestHeaders') or [] if h.get('name', '').lower() != 'authorization'}
    for attempt in range(4):
        req = urllib.request.Request(url, data=data[off:off + ln], method=op.get('method') or 'PUT', headers=hdr)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                r.read()
                return
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as e:
            if attempt == 3:
                raise ApiError(f'写真の中身を送れません（{getattr(e, "code", "")} {getattr(e, "reason", e)}）')
            time.sleep(5 * (attempt + 1))


def png_size(b):
    if b[:8] != b'\x89PNG\r\n\x1a\n':
        return None
    return int.from_bytes(b[16:20], 'big'), int.from_bytes(b[20:24], 'big')


def read_text(base, rel):
    with open(os.path.join(base, rel), encoding='utf-8') as f:
        return f.read().strip()


# ---- アプリ内課金（1 回きりの商品）を足す・そろえる --------------------------------
# manifest の "inAppPurchases" は、次の形の一覧（か、その一覧を書いた JSON の場所。mobile/store/iap.json）：
#   [{"productId": "jp.laruvisona.laru.…", "type": "CONSUMABLE", "referenceName": "…（App Store Connect の中だけの名前）", "locale": "ja", "name": "…", "description": "…",
#     "yen": 1100, "like": "同じ配り方にする、もうある商品の ID", "reviewNote": "…", "screenshot": "iap/….png"}]
#   "only": "inAppPurchases" なら、ほかの項目（ビルド・掲載の文・写真・審査のメモなど）には、いっさい触らない。審査への提出もしない
# 2026-12-26 の Apple の説明書（App Store Connect API 4.4.1）：名前と説明は「商品の版（inAppPurchaseVersions）」に付ける。前の付け方（/v1/inAppPurchaseLocalizations）も残っている
IAP_LIMITS = {'referenceName': 64, 'name': 35, 'description': 55, 'reviewNote': 4000}


def quiet_get(path, params=None):
    """無ければ None（404）。ほかの断りは、そのまま上へ"""
    try:
        return call('GET', path, params)
    except ApiError as e:
        if '→ 404' in str(e):
            return None
        raise


def iap_view(i):
    """商品の、いまの様子（版・名前・値段・配る国・審査用の写真）"""
    out = {'versions': None, 'locs': [], 'price': None, 'base': None, 'countries': None, 'new': None, 'shot': None}
    v = quiet_get(f'/v2/inAppPurchases/{i}/versions', {'limit': 10})
    if v is not None:
        out['versions'] = [(x['id'], (x.get('attributes') or {}).get('state')) for x in v.get('data') or []]
        for vid, _ in out['versions'][:1]:
            for l in (quiet_get(f'/v1/inAppPurchaseVersions/{vid}/localizations', {'limit': 50}) or {}).get('data') or []:
                out['locs'].append((l['id'], l.get('attributes') or {}))
    if not out['locs']:
        for l in (quiet_get(f'/v2/inAppPurchases/{i}/inAppPurchaseLocalizations', {'limit': 50}) or {}).get('data') or []:
            out['locs'].append((l['id'], l.get('attributes') or {}))
    ps = (quiet_get(f'/v2/inAppPurchases/{i}/iapPriceSchedule') or {}).get('data')
    if ps:
        out['base'] = ((quiet_get(f'/v1/inAppPurchasePriceSchedules/{ps["id"]}/baseTerritory') or {}).get('data') or {}).get('id')
        mp = quiet_get(f'/v1/inAppPurchasePriceSchedules/{ps["id"]}/manualPrices', {'include': 'inAppPurchasePricePoint,territory', 'limit': 50}) or {}
        pts = {x['id']: (x.get('attributes') or {}).get('customerPrice') for x in mp.get('included') or [] if x.get('type') == 'inAppPurchasePricePoints'}
        out['price'] = [pts.get((((x.get('relationships') or {}).get('inAppPurchasePricePoint') or {}).get('data') or {}).get('id')) for x in mp.get('data') or []]
    av = (quiet_get(f'/v2/inAppPurchases/{i}/inAppPurchaseAvailability') or {}).get('data')
    if av:
        out['new'] = (av.get('attributes') or {}).get('availableInNewTerritories')
        out['countries'] = sorted(x['id'] for x in all_pages(f'/v1/inAppPurchaseAvailabilities/{av["id"]}/availableTerritories', {'limit': 200})[0])
    sh = (quiet_get(f'/v2/inAppPurchases/{i}/appStoreReviewScreenshot') or {}).get('data')
    if sh:
        at = sh.get('attributes') or {}
        out['shot'] = (sh['id'], at.get('fileName'), at.get('sourceFileChecksum'), (at.get('assetDeliveryState') or {}).get('state'))
    return out


def say_iap(label, at, w):
    c = w['countries']
    say(f"  {label}：{at.get('inAppPurchaseType')}・{at.get('state')}・商品の版 {'読めない' if w['versions'] is None else '・'.join(str(x[1]) for x in w['versions']) or 'なし'}")
    say('    名前：' + ('・'.join(f"{x[1].get('locale')}「{x[1].get('name')}」（{x[1].get('description')}）" for x in w['locs']) or 'なし'))
    say(f"    値段：{'・'.join(str(x) for x in w['price'] or []) or 'なし'}（もとの国 {w['base'] or 'なし'}）・配る国：{'決めていない' if c is None else f'{len(c)}（{chr(12539).join(c[:5])}）'}・新しい国にも配る {w['new']}・審査用の写真：{w['shot'][3] if w['shot'] else 'なし'}")


def apply_iaps(app, items, base, dry):
    bad = 0
    have = {(x.get('attributes') or {}).get('productId'): x for x in all_pages(f'/v1/apps/{app}/inAppPurchasesV2', {'limit': 50})[0]}
    for it in items:
        pid = it.get('productId') or ''
        say(f'== アプリ内課金 {pid}')
        over = [f'{k} {len(it.get(k) or "")} 字（上限 {n}）' for k, n in IAP_LIMITS.items() if len(it.get(k) or '') > n]
        if not pid.startswith(BUNDLE_ID + '.') or it.get('type') != 'CONSUMABLE' or over:
            say(f"::error::manifest の書き方が違います（{'・'.join(over) or 'productId か type'}）"); bad += 1; continue
        try:
            shot = open(os.path.join(base, it['screenshot']), 'rb').read()
        except (OSError, KeyError):
            say(f"::error::審査用の写真がありません：{it.get('screenshot')}"); bad += 1; continue
        size = png_size(shot)
        if not size:
            say('::error::審査用の写真は PNG にしてください'); bad += 1; continue
        like = have.get(it.get('like'))
        if not like:
            say(f"::error::手本の商品がありません：{it.get('like')}"); bad += 1; continue
        try:
            lw = iap_view(like['id'])
            say_iap(f"手本 {it['like']}", like.get('attributes') or {}, lw)
            cur = have.get(pid)
            if not cur:
                say(f"商品：なし → 作る（{it['referenceName']}・CONSUMABLE）")
                if dry:
                    say(f"  そのあと：名前「{it['name']}」（{it['description']}）・日本 ¥{it['yen']:,}（もとの国 JPN）・配る国は手本と同じ {len(lw['countries'] or [])}・審査用の写真 {size[0]}×{size[1]}・審査のメモ {len(it.get('reviewNote') or '')} 字")
                    continue
                cur = call('POST', '/v2/inAppPurchases', body={'data': {'type': 'inAppPurchases',
                    'attributes': {'name': it['referenceName'], 'productId': pid, 'inAppPurchaseType': 'CONSUMABLE', 'reviewNote': it.get('reviewNote') or ''},
                    'relationships': {'app': {'data': {'type': 'apps', 'id': app}}}}})['data']
                say('  → 作りました')
            i = cur['id']
            w = iap_view(i)
            say_iap('いま', cur.get('attributes') or {}, w)
            # 名前と説明（商品の版に付ける。版の口が無い API なら、前の付け方）
            loc = next((x for x in w['locs'] if x[1].get('locale') == it['locale']), None)
            want = {'name': it['name'], 'description': it['description']}
            if loc and all(loc[1].get(k) == v for k, v in want.items()):
                say('名前と説明：変わりなし')
            elif loc:
                say(f"名前と説明：「{loc[1].get('name')}」 → 「{it['name']}」")
                if not dry:
                    v2 = w['versions'] is not None
                    call('PATCH', f"/{'v2' if v2 else 'v1'}/inAppPurchaseLocalizations/{loc[0]}", body={'data': {'type': 'inAppPurchaseLocalizations', 'id': loc[0], 'attributes': want}}); say('  → 変えました')
            else:
                say(f"名前と説明：なし → 「{it['name']}」")
                if not dry:
                    at = {'locale': it['locale'], **want}
                    if w['versions'] is None:
                        call('POST', '/v1/inAppPurchaseLocalizations', body={'data': {'type': 'inAppPurchaseLocalizations', 'attributes': at, 'relationships': {'inAppPurchaseV2': {'data': {'type': 'inAppPurchases', 'id': i}}}}})
                    else:
                        vid = w['versions'][0][0] if w['versions'] else call('POST', '/v1/inAppPurchaseVersions', body={'data': {'type': 'inAppPurchaseVersions', 'relationships': {'inAppPurchase': {'data': {'type': 'inAppPurchases', 'id': i}}}}})['data']['id']
                        call('POST', '/v2/inAppPurchaseLocalizations', body={'data': {'type': 'inAppPurchaseLocalizations', 'attributes': at, 'relationships': {'version': {'data': {'type': 'inAppPurchaseVersions', 'id': vid}}}}})
                    say('  → 入れました')
            # 値段（日本をもとの国にして、日本の値段を決める）
            yen = str(it['yen'])
            same = lambda x: x is not None and float(x) == float(yen)
            if w['price'] and all(same(x) for x in w['price']) and w['base'] == 'JPN':
                say('値段：変わりなし')
            else:
                say(f"値段：{'・'.join(str(x) for x in w['price'] or []) or 'なし'} → 日本 ¥{it['yen']:,}")
                if not dry:
                    pts, _ = all_pages(f'/v2/inAppPurchases/{i}/pricePoints', {'filter[territory]': 'JPN', 'limit': 200}, limit_pages=40)
                    pt = next((x for x in pts if same((x.get('attributes') or {}).get('customerPrice'))), None)
                    if not pt:
                        raise ApiError(f'日本の値段の表に ¥{yen} がありません（{len(pts)} 個を見ました）')
                    call('POST', '/v1/inAppPurchasePriceSchedules', body={'data': {'type': 'inAppPurchasePriceSchedules', 'relationships': {
                        'inAppPurchase': {'data': {'type': 'inAppPurchases', 'id': i}}, 'baseTerritory': {'data': {'type': 'territories', 'id': 'JPN'}},
                        'manualPrices': {'data': [{'type': 'inAppPurchasePrices', 'id': '${price1}'}]}}},
                        'included': [{'type': 'inAppPurchasePrices', 'id': '${price1}', 'attributes': {'startDate': None}, 'relationships': {
                            'inAppPurchaseV2': {'data': {'type': 'inAppPurchases', 'id': i}}, 'inAppPurchasePricePoint': {'data': {'type': 'inAppPurchasePricePoints', 'id': pt['id']}}}}]})
                    say('  → 決めました')
            # 配る国（手本と同じ）
            if lw['countries'] and w['countries'] != lw['countries']:
                say(f"配る国：{'決めていない' if w['countries'] is None else len(w['countries'])} → {len(lw['countries'])}（手本と同じ）")
                if not dry:
                    call('POST', '/v1/inAppPurchaseAvailabilities', body={'data': {'type': 'inAppPurchaseAvailabilities', 'attributes': {'availableInNewTerritories': bool(lw['new'])}, 'relationships': {
                        'inAppPurchase': {'data': {'type': 'inAppPurchases', 'id': i}}, 'availableTerritories': {'data': [{'type': 'territories', 'id': c} for c in lw['countries']]}}}})
                    say('  → 決めました')
            else:
                say('配る国：変わりなし')
            # 審査用の写真（ストアには出ない）
            md5 = hashlib.md5(shot).hexdigest()
            if w['shot'] and w['shot'][2] == md5:
                say('審査用の写真：変わりなし')
            else:
                say(f"審査用の写真：{w['shot'][1] if w['shot'] else 'なし'} → {os.path.basename(it['screenshot'])}（{size[0]}×{size[1]}）")
                if not dry:
                    if w['shot']:
                        call('DELETE', f"/v1/inAppPurchaseAppStoreReviewScreenshots/{w['shot'][0]}")
                    sh = call('POST', '/v1/inAppPurchaseAppStoreReviewScreenshots', body={'data': {'type': 'inAppPurchaseAppStoreReviewScreenshots', 'attributes': {'fileName': os.path.basename(it['screenshot']), 'fileSize': len(shot)},
                        'relationships': {'inAppPurchaseV2': {'data': {'type': 'inAppPurchases', 'id': i}}}}})['data']
                    for op in (sh.get('attributes') or {}).get('uploadOperations') or []:
                        upload_put(op, shot)
                    call('PATCH', f"/v1/inAppPurchaseAppStoreReviewScreenshots/{sh['id']}", body={'data': {'type': 'inAppPurchaseAppStoreReviewScreenshots', 'id': sh['id'], 'attributes': {'uploaded': True, 'sourceFileChecksum': md5}}})
                    say('  → 入れました')
            if not dry:
                time.sleep(float(os.environ.get('LARU_ASC_WAIT') or 8))
                now = call('GET', f'/v2/inAppPurchases/{i}')['data'].get('attributes') or {}
                say_iap('そろえたあと', now, iap_view(i))
        except ApiError as e:
            say(f'::error::アプリ内課金 {pid}：{e}'); bad += 1
    return bad


# ---- 審査へ出す（版と、一緒に出す 1 回きりの商品）--------------------------------
# manifest の "submit"：{"version": "1.0.1", "build": "202612262030", "inAppPurchases": ["jp.laruvisona.laru.…"]}。"only": "submit" のときだけ動く
# （ふだんの「そろえる」では、審査へ出さない）。版・ビルド・商品の用意がそろっていて、ほかに審査中のものが無いときだけ出す。公開のしかたは手動のまま
# 2026-12-26 の Apple の説明書：商品は「商品の版（inAppPurchaseVersions）」を、版と同じ提出（reviewSubmissions）に入れる
OPEN_SUBMISSIONS = {'WAITING_FOR_REVIEW', 'IN_REVIEW', 'UNRESOLVED_ISSUES', 'CANCELING', 'COMPLETING'}


def submit_review(app, want, dry):
    say(f"== 審査へ出す：版 {want.get('version')}（ビルド {want.get('build')}）・商品 {len(want.get('inAppPurchases') or [])} 件" + ('（見るだけ）' if dry else ''))
    v = next((x for x in all_pages(f'/v1/apps/{app}/appStoreVersions', {'filter[platform]': 'IOS', 'limit': 10})[0] if (x.get('attributes') or {}).get('versionString') == want.get('version')), None)
    if not v:
        say(f"::error::版 {want.get('version')} がありません（先に、そろえる）"); return 1
    vat = v.get('attributes') or {}
    state = vat.get('appVersionState') or vat.get('appStoreState')
    build = (call('GET', f'/v1/appStoreVersions/{v["id"]}/build').get('data') or {}).get('attributes') or {}
    say(f"  版 {vat.get('versionString')}：{state}・公開のしかた {vat.get('releaseType')}・ビルド {build.get('version') or 'なし'}")
    bad = []
    if state != 'PREPARE_FOR_SUBMISSION':
        bad.append(f'版の状態が {state}')
    if vat.get('releaseType') != 'MANUAL':
        bad.append(f"公開のしかたが手動ではない（{vat.get('releaseType')}）")
    if not want.get('build') or build.get('version') != str(want.get('build')):
        bad.append(f"ビルドが {want.get('build')} ではない（{build.get('version') or 'なし'}）")
    items = [('appStoreVersion', 'appStoreVersions', v['id'])]
    have = {(x.get('attributes') or {}).get('productId'): x for x in all_pages(f'/v1/apps/{app}/inAppPurchasesV2', {'limit': 50})[0]}
    for pid in want.get('inAppPurchases') or []:
        x = have.get(pid)
        vers = (quiet_get(f'/v2/inAppPurchases/{x["id"]}/versions', {'limit': 10}) or {}).get('data') or [] if x else []
        ready = next((y for y in vers if (y.get('attributes') or {}).get('state') == 'PREPARE_FOR_SUBMISSION'), None)
        say(f"  商品 {pid}：{(x.get('attributes') or {}).get('state') if x else 'なし'}・商品の版 {'・'.join(str((y.get('attributes') or {}).get('state')) for y in vers) or 'なし'}")
        if not ready or (x.get('attributes') or {}).get('state') != 'READY_TO_SUBMIT':
            bad.append(f'商品 {pid} の用意がまだ')
        else:
            items.append(('inAppPurchaseVersion', 'inAppPurchaseVersions', ready['id']))
    subs = all_pages('/v1/reviewSubmissions', {'filter[app]': app, 'filter[platform]': 'IOS', 'limit': 20})[0]
    st = lambda x: (x.get('attributes') or {}).get('state')
    busy = [st(x) for x in subs if st(x) in OPEN_SUBMISSIONS]
    if busy:
        bad.append(f"ほかの提出が終わっていない（{'・'.join(busy)}）")
    if bad:
        # 見るだけのときは、まだ出せないと分かっただけ（失敗にしない。GitHub から「失敗しました」のメールを送らないように）
        say(('  → まだ出せません：' if dry else '::error::審査へは出していません：') + '／'.join(bad)); return 0 if dry else 1
    if dry:
        say('  → 用意はそろっています（見るだけなので、出していません）'); return 0
    draft = next((x for x in subs if st(x) == 'READY_FOR_REVIEW'), None)
    if not draft:
        draft = call('POST', '/v1/reviewSubmissions', body={'data': {'type': 'reviewSubmissions', 'attributes': {'platform': 'IOS'}, 'relationships': {'app': {'data': {'type': 'apps', 'id': app}}}}})['data']
    sid = draft['id']
    old = all_pages(f'/v1/reviewSubmissions/{sid}/items', {'limit': 50, 'include': 'appStoreVersion'})[0]
    if old:
        say(f'::error::出す前の下書きに、もう {len(old)} 件入っています。App Store Connect で中を確かめてください（出していません）'); return 1
    for rel, typ, i in items:
        call('POST', '/v1/reviewSubmissionItems', body={'data': {'type': 'reviewSubmissionItems', 'relationships': {'reviewSubmission': {'data': {'type': 'reviewSubmissions', 'id': sid}}, rel: {'data': {'type': typ, 'id': i}}}}})
    d = call('PATCH', f'/v1/reviewSubmissions/{sid}', body={'data': {'type': 'reviewSubmissions', 'id': sid, 'attributes': {'submitted': True}}}).get('data') or {}
    say(f"  → 審査へ出しました（{len(items)} 件・{st(d) or '状態は、あとで見る'}）。承認されても、自動では公開されません")
    return 0


# ---- 審査に出し直す（止まっている提出を、同じもののまま）--------------------------------
# manifest の "resubmit"：{"version": "1.0", "build": "202612231245", "submission": "<提出の id 全部>"}。"only": "resubmit" のときだけ動く（オーナーの決定 2026-12-30）
# Apple の自動の質問に返信しても止まったままのとき用。版・ビルド・一緒に出した商品は、何も替えない。断られた印の付いた項目に「済んだ」（resolved）を付けて、
# 同じ提出をもう一度送る（画面の「App Review に再提出」と同じ）。提出の id・状態・版・ビルドのどれかが思っていたのと違えば、何も書かずに止まる
RESUBMIT_ITEMS = {'REJECTED', 'ACCEPTED', 'APPROVED', 'READY_FOR_REVIEW'}


def resubmit_review(app, want, dry):
    say(f"== 審査に出し直す：版 {want.get('version')}（ビルド {want.get('build')}・同じもののまま）" + ('（見るだけ）' if dry else ''))
    v = next((x for x in all_pages(f'/v1/apps/{app}/appStoreVersions', {'filter[platform]': 'IOS', 'limit': 10})[0] if (x.get('attributes') or {}).get('versionString') == want.get('version')), None)
    if not v:
        say(f"::error::版 {want.get('version')} がありません"); return 1
    vat = v.get('attributes') or {}
    state = vat.get('appVersionState') or vat.get('appStoreState')
    build = (call('GET', f'/v1/appStoreVersions/{v["id"]}/build').get('data') or {}).get('attributes') or {}
    subs = all_pages('/v1/reviewSubmissions', {'filter[app]': app, 'filter[platform]': 'IOS', 'limit': 20})[0]
    st = lambda x: (x.get('attributes') or {}).get('state')
    sub = next((x for x in subs if x['id'] == want.get('submission')), None)
    say(f"  版 {vat.get('versionString')}：{state}・公開のしかた {vat.get('releaseType')}・ビルド {build.get('version') or 'なし'}・提出 {st(sub) if sub else 'なし'}")
    if sub and st(sub) in ('WAITING_FOR_REVIEW', 'IN_REVIEW'):
        say('  もう審査に戻っています（何もしていません）'); return 0
    bad = []
    if not sub or st(sub) != 'UNRESOLVED_ISSUES':
        bad.append(f"提出が、止まっている状態ではない（{st(sub) if sub else '見つからない'}）")
    if state not in ('REJECTED', 'METADATA_REJECTED'):
        bad.append(f'版の状態が {state}')
    if vat.get('releaseType') != 'MANUAL':
        bad.append(f"公開のしかたが手動ではない（{vat.get('releaseType')}）")
    if not want.get('build') or build.get('version') != str(want.get('build')):
        bad.append(f"ビルドが {want.get('build')} ではない（{build.get('version') or 'なし'}）")
    busy = [st(x) for x in subs if x is not sub and st(x) in OPEN_SUBMISSIONS]
    if busy:
        bad.append(f"ほかの提出が終わっていない（{'・'.join(busy)}）")
    items = all_pages(f'/v1/reviewSubmissions/{sub["id"]}/items', {'limit': 50})[0] if sub else []
    count = {}
    for x in items:
        count[st(x)] = count.get(st(x), 0) + 1
    if sub:
        say(f"  中身 {len(items)} 件：" + ('・'.join(f'{k} {n}' for k, n in sorted(count.items(), key=lambda y: str(y[0]))) or 'なし'))
    odd = [str(k) for k in count if k not in RESUBMIT_ITEMS]
    if sub and not items:
        bad.append('提出の中身が読めない')
    if odd:
        bad.append(f"知らない状態の項目がある（{'・'.join(odd)}）")
    if bad:
        say(('  → まだ出し直せません：' if dry else '::error::出し直していません：') + '／'.join(bad)); return 0 if dry else 1
    todo = [x for x in items if st(x) == 'REJECTED']
    if dry:
        say(f'  → 出し直せます（「済んだ」を付ける項目 {len(todo)} 件。見るだけなので、出していません）'); return 0
    for x in todo:
        call('PATCH', f'/v1/reviewSubmissionItems/{x["id"]}', body={'data': {'type': 'reviewSubmissionItems', 'id': x['id'], 'attributes': {'resolved': True}}})
    d = call('PATCH', f'/v1/reviewSubmissions/{sub["id"]}', body={'data': {'type': 'reviewSubmissions', 'id': sub['id'], 'attributes': {'submitted': True}}}).get('data') or {}
    say(f"  → 出し直しました（「済んだ」を付けた項目 {len(todo)} 件・いまの状態 {st(d) or '不明'}）。承認されても、自動では公開されません")
    return 0


# ---- 公開する（承認ずみの版を、ストアに出す）--------------------------------------
# manifest の "release"：{"version": "1.0"}。"only": "release" のときだけ動く。承認されて「リリース待ち」の版だけを出す（ほかの状態なら、何もしないで止まる）
def release_version(app, want, dry):
    say(f"== ストアに公開する：版 {want.get('version')}" + ('（見るだけ）' if dry else ''))
    v = next((x for x in all_pages(f'/v1/apps/{app}/appStoreVersions', {'filter[platform]': 'IOS', 'limit': 10})[0] if (x.get('attributes') or {}).get('versionString') == want.get('version')), None)
    state = (v.get('attributes') or {}).get('appVersionState') or (v.get('attributes') or {}).get('appStoreState') if v else 'なし'
    say(f"  いまの状態：{state}")
    if state in DELIVERED:
        say('  もう公開されています（何もしていません）'); return 0
    if state != 'PENDING_DEVELOPER_RELEASE':
        if dry:
            say('  → まだ公開できません（承認されて「リリース待ち」になると出せます）'); return 0
        say('::error::公開していません：承認されて「リリース待ち」になった版だけを出します'); return 1
    if dry:
        say('  → 公開できます（見るだけなので、出していません）'); return 0
    call('POST', '/v1/appStoreVersionReleaseRequests', body={'data': {'type': 'appStoreVersionReleaseRequests', 'relationships': {'appStoreVersion': {'data': {'type': 'appStoreVersions', 'id': v['id']}}}}})
    time.sleep(float(os.environ.get('LARU_ASC_WAIT') or 8))
    now = (call('GET', f'/v1/appStoreVersions/{v["id"]}').get('data') or {}).get('attributes') or {}
    say(f"  → 公開しました（{now.get('appVersionState') or now.get('appStoreState')}）。App Store に出るまで、少しかかることがあります")
    return 0


def cmd_apply(a):
    base = os.path.dirname(os.path.abspath(a.manifest))
    try:
        m = json.load(open(a.manifest, encoding='utf-8'))
    except (OSError, ValueError) as e:
        say(f'::error::manifest を読めません：{e}'); return 1
    dry = a.dry_run
    say(('== 何が変わるかを見るだけ（--dry-run）' if dry else '== 掲載の情報をそろえる') + f'（manifest：{os.path.basename(a.manifest)}）')
    app = app_id()
    if m.get('only') == 'submit':
        return submit_review(app, m.get('submit') or {}, dry)
    if m.get('only') == 'resubmit':
        return resubmit_review(app, m.get('resubmit') or {}, dry)
    if m.get('only') == 'release':
        return release_version(app, m.get('release') or {}, dry)
    # 1 回きりの商品：版の状態に関係なく足せる。審査へは出さない（はじめて使う版と一緒に、あとで出す）
    iaps = m.get('inAppPurchases') or []
    if isinstance(iaps, str):
        try:
            iaps = json.load(open(os.path.join(base, iaps), encoding='utf-8'))
        except (OSError, ValueError) as e:
            say(f'::error::アプリ内課金の一覧を読めません：{e}'); return 1
    iap_bad = apply_iaps(app, iaps, base, dry) if iaps else 0
    if m.get('only') == 'inAppPurchases':
        say('== 終わり：' + ('問題なし' if not iap_bad else f'{iap_bad} 件の問題') + '（アプリ内課金だけ。版・掲載の文・写真には触っていません）')
        return 1 if iap_bad else 0
    vers, _ = all_pages(f'/v1/apps/{app}/appStoreVersions', {'filter[platform]': 'IOS', 'limit': 10})
    if not vers:
        say('::error::App Store の版がありません'); return 1
    v = vers[0]
    vat = v.get('attributes') or {}
    vstate = vat.get('appVersionState') or vat.get('appStoreState')
    say(f"版 {vat.get('versionString')}（{vstate}）")
    # manifest に版（version）があり、いまの版が配信中なら、次の版を作る（公開は手動のまま。掲載の文・写真・審査の情報は、前の版から引き継がれる）
    want_v = m.get('version')
    made = False
    if want_v and vat.get('versionString') != want_v:
        if vstate not in DELIVERED:
            say(f"::error::版 {want_v} は、まだ作れません（いまの版 {vat.get('versionString')} が {vstate}）"); return 1
        say(f'新しい版：{want_v} を作る（公開のしかた：手動）')
        if not dry:
            r = call('POST', '/v1/appStoreVersions', body={'data': {'type': 'appStoreVersions',
                'attributes': {'platform': 'IOS', 'versionString': want_v, 'releaseType': 'MANUAL', **({'copyright': vat['copyright']} if vat.get('copyright') else {})},
                'relationships': {'app': {'data': {'type': 'apps', 'id': app}}}}})
            v = r.get('data') or {}
            vat = v.get('attributes') or {}
            vstate = vat.get('appVersionState') or vat.get('appStoreState')
            say(f"  → 作りました（{vat.get('versionString')}・{vstate}）")
        else:
            vat = {**vat, 'versionString': want_v}   # 見るだけのとき：文と写真は、いまの版との違いを出す
        made = True
    if vstate not in EDITABLE and not (dry and made):
        say(f'::error::いまの版の状態（{vstate}）では、掲載の情報を変えられません'); return 1
    bad = iap_bad
    locale = m.get('locale') or 'ja'
    locs, _ = all_pages(f'/v1/appStoreVersions/{v["id"]}/appStoreVersionLocalizations', {'limit': 50})
    loc = next((l for l in locs if (l.get('attributes') or {}).get('locale') == locale), None)

    # 1. ビルド
    want = m.get('build')
    if want:
        cur = call('GET', f'/v1/appStoreVersions/{v["id"]}/build').get('data') or {}
        cur_no = (cur.get('attributes') or {}).get('version') if cur else None
        bs = [b for b in list_builds(app, 20) if b['state'] == 'VALID' and not b.get('expired') and b.get('version') == vat.get('versionString')]
        pick = bs[0] if want == 'latest' and bs else next((b for b in bs if b['build'] == str(want)), None)
        if not pick:
            say(f'::error::ビルド：{want} に当たる、使えるビルドがありません'); bad += 1
        elif pick['build'] == cur_no:
            say(f'ビルド：{cur_no} のまま（変わりなし）')
        else:
            say(f"ビルド：{cur_no or 'なし'} → {pick['build']}")
            if not dry:
                try:
                    call('PATCH', f'/v1/appStoreVersions/{v["id"]}', body={'data': {'type': 'appStoreVersions', 'id': v['id'], 'relationships': {'build': {'data': {'type': 'builds', 'id': pick['id']}}}}})
                    say('  → 変えました')
                except ApiError as e:
                    say(f'::error::ビルドを選べません：{e}'); bad += 1

    # 2. 掲載の文（説明・キーワード・宣伝文）
    lst = m.get('listing') or {}
    if lst:
        if not loc:
            say(f'::error::言語 {locale} の掲載の情報がありません'); bad += 1
        else:
            at = loc.get('attributes') or {}
            change = {}
            for k, rel in lst.items():
                if k not in LIMITS:
                    say(f'::warning::掲載の文の項目 {k} は扱いません'); continue
                try:
                    t = read_text(base, rel)
                except OSError:
                    say(f'::error::{k} のファイルがありません：{rel}'); bad += 1; continue
                if len(t) > LIMITS[k]:
                    say(f'::error::{k} が長すぎます（{len(t)} 字・上限 {LIMITS[k]}）'); bad += 1; continue
                if t != (at.get(k) or '').strip():
                    change[k] = t
                say(f"掲載の文 {k}：{len(at.get(k) or '')} 字 → {len(t)} 字{'（変わりなし）' if k not in change else ''}")
            if change and not dry:
                try:
                    call('PATCH', f'/v1/appStoreVersionLocalizations/{loc["id"]}', body={'data': {'type': 'appStoreVersionLocalizations', 'id': loc['id'], 'attributes': change}})
                    say(f'  → 変えました（{"・".join(change)}）')
                except ApiError as e:
                    say(f'::error::掲載の文を変えられません：{e}'); bad += 1

    # 2b. 年齢の区分の答え（manifest に書いた項目だけを、いまの答えと違うときに変える）
    ages = m.get('ageRating') or {}
    if ages:
        infos, _ = all_pages(f'/v1/apps/{app}/appInfos', {'limit': 5})
        state = lambda x: (x.get('attributes') or {}).get('state') or (x.get('attributes') or {}).get('appStoreState')
        inf = next((x for x in infos if state(x) in EDITABLE), None)
        if not inf:
            say('::error::年齢の区分：変えられる「アプリの情報」がありません'); bad += 1
        else:
            ard = call('GET', f'/v1/appInfos/{inf["id"]}/ageRatingDeclaration').get('data') or {}
            cur = ard.get('attributes') or {}
            unknown = [k for k in ages if k not in cur]
            if not ard or unknown:
                say(f"::error::年齢の区分：App Store Connect に無い項目です（{'・'.join(unknown) or '区分がまだ無い'}）"); bad += 1
            else:
                change = {k: x for k, x in ages.items() if cur.get(k) != x}
                for k, x in ages.items():
                    say(f"年齢の区分 {k}：{cur.get(k)} → {x}{'（変わりなし）' if k not in change else ''}")
                if change and not dry:
                    try:
                        call('PATCH', f'/v1/ageRatingDeclarations/{ard["id"]}', body={'data': {'type': 'ageRatingDeclarations', 'id': ard['id'], 'attributes': change}})
                        say(f"  → 変えました（{'・'.join(change)}）")
                    except ApiError as e:
                        say(f'::error::年齢の区分を変えられません：{e}'); bad += 1

    # 2c. 購入の知らせの宛先（定期購入の更新・解約・返金を、Apple がサーバーへ知らせる。V2 だけ）
    notices = m.get('serverNotifications') or {}
    if notices:
        cur = (call('GET', f'/v1/apps/{app}').get('data') or {}).get('attributes') or {}
        change = {}
        for k, url in notices.items():
            if k not in NOTICE or not str(url).startswith('https://laruvisona.jp/'):
                say(f'::error::購入の知らせの宛先：{k} の書き方が違います'); bad += 1; continue
            uk, vk = NOTICE[k]
            same = cur.get(uk) == url and str(cur.get(vk) or '').upper() == 'V2'
            say(f"購入の知らせの宛先 {k}：{cur.get(uk) or 'なし'}（{cur.get(vk) or '-'}） → {url}（V2）{'（変わりなし）' if same else ''}")
            if not same:
                change[uk], change[vk] = url, 'V2'
        if change and not dry:
            try:
                call('PATCH', f'/v1/apps/{app}', body={'data': {'type': 'apps', 'id': app, 'attributes': change}})
                say('  → 変えました')
            except ApiError as e:
                say(f'::error::購入の知らせの宛先を変えられません：{e}'); bad += 1

    # 3. 審査の方へのメモ（ほかの項目には触らない）
    if m.get('reviewNotes'):
        try:
            t = read_text(base, m['reviewNotes'])
        except OSError:
            say(f"::error::審査のメモのファイルがありません：{m['reviewNotes']}"); bad += 1; t = None
        if t is not None:
            if len(t) > 4000:
                say(f'::error::審査のメモが長すぎます（{len(t)} 字・上限 4000）'); bad += 1
            else:
                rd = call('GET', f'/v1/appStoreVersions/{v["id"]}/appStoreReviewDetail').get('data') or {}
                old = ((rd.get('attributes') or {}).get('notes') or '').strip()
                say(f"審査のメモ：{len(old)} 字 → {len(t)} 字{'（変わりなし）' if old == t else ''}")
                if old != t and not dry:
                    if not rd:
                        say('::error::審査の方への情報がまだ無いので、メモだけは入れません（連絡先と審査用アカウントを先に）'); bad += 1
                    else:
                        try:
                            call('PATCH', f'/v1/appStoreReviewDetails/{rd["id"]}', body={'data': {'type': 'appStoreReviewDetails', 'id': rd['id'], 'attributes': {'notes': t}}})
                            say('  → 変えました')
                        except ApiError as e:
                            say(f'::error::審査のメモを変えられません：{e}'); bad += 1

    # 4. 写真（組ごとに入れ替える）
    for dtype, rel in (m.get('screenshots') or {}).items():
        d = os.path.join(base, rel)
        files = sorted(f for f in (os.listdir(d) if os.path.isdir(d) else []) if f.lower().endswith('.png'))
        if not files or len(files) > 10:
            say(f'::error::写真 {dtype}：{rel} に PNG が 1〜10 枚ありません（{len(files)} 枚）'); bad += 1; continue
        blobs = [open(os.path.join(d, f), 'rb').read() for f in files]
        sizes = {png_size(b) for b in blobs}
        if None in sizes or len(sizes) != 1:
            say(f'::error::写真 {dtype}：PNG でないものか、大きさのちがうものが混ざっています'); bad += 1; continue
        sums = [hashlib.md5(b).hexdigest() for b in blobs]
        if not loc:
            say(f'::error::言語 {locale} の掲載の情報がありません'); bad += 1; continue
        sets, _ = all_pages(f'/v1/appStoreVersionLocalizations/{loc["id"]}/appScreenshotSets', {'limit': 50})
        st = next((x for x in sets if (x.get('attributes') or {}).get('screenshotDisplayType') == dtype), None)
        olds = []
        if st:
            olds, _ = all_pages(f'/v1/appScreenshotSets/{st["id"]}/appScreenshots', {'limit': 50})
        old_sums = [(x.get('attributes') or {}).get('sourceFileChecksum') for x in olds]
        w, h = next(iter(sizes))
        if old_sums == sums:
            say(f'写真 {dtype}：{len(files)} 枚（{w}×{h}）変わりなし'); continue
        say(f'写真 {dtype}：{len(olds)} 枚 → {len(files)} 枚（{w}×{h}）')
        if dry:
            continue
        try:
            if not st:
                st = call('POST', '/v1/appScreenshotSets', body={'data': {'type': 'appScreenshotSets', 'attributes': {'screenshotDisplayType': dtype},
                                                                         'relationships': {'appStoreVersionLocalization': {'data': {'type': 'appStoreVersionLocalizations', 'id': loc['id']}}}}})['data']
            for x in olds:
                call('DELETE', f'/v1/appScreenshots/{x["id"]}')
            ids = []
            for f, b, sm in zip(files, blobs, sums):
                r = call('POST', '/v1/appScreenshots', body={'data': {'type': 'appScreenshots', 'attributes': {'fileName': f, 'fileSize': len(b)},
                                                                    'relationships': {'appScreenshotSet': {'data': {'type': 'appScreenshotSets', 'id': st['id']}}}}})['data']
                for op in (r.get('attributes') or {}).get('uploadOperations') or []:
                    upload_put(op, b)
                call('PATCH', f'/v1/appScreenshots/{r["id"]}', body={'data': {'type': 'appScreenshots', 'id': r['id'], 'attributes': {'uploaded': True, 'sourceFileChecksum': sm}}})
                ids.append((r['id'], f))
            end = time.time() + 300
            pending = dict(ids)
            while pending and time.time() < end:
                for i in list(pending):
                    ad = ((call('GET', f'/v1/appScreenshots/{i}').get('data') or {}).get('attributes') or {}).get('assetDeliveryState') or {}
                    if ad.get('state') == 'COMPLETE':
                        pending.pop(i)
                    elif ad.get('state') == 'FAILED':
                        errs = '・'.join(f"{e.get('code')}: {e.get('description')}" for e in ad.get('errors') or [])
                        raise ApiError(f'写真 {pending[i]} を Apple が受け付けません（{errs}）')
                if pending:
                    time.sleep(3)
            if pending:
                say(f'::warning::写真 {dtype}：{len(pending)} 枚は、まだ処理中です（あとで App Store Connect で確かめる）')
            call('PATCH', f'/v1/appScreenshotSets/{st["id"]}/relationships/appScreenshots', body={'data': [{'type': 'appScreenshots', 'id': i} for i, _ in ids]})
            say(f'  → 入れ替えました（{len(ids)} 枚・並びもそろえました）')
        except ApiError as e:
            say(f'::error::写真 {dtype} を入れ替えられません：{e}'); bad += 1
    say('== 終わり：' + ('問題なし' if not bad else f'{bad} 件の問題'))
    return 1 if bad else 0


def main(argv=None):
    p = argparse.ArgumentParser(description='LARU アプリ：App Store Connect API の小さな道具')
    sp = p.add_subparsers(dest='cmd', required=True)
    sp.add_parser('prepare-key')
    b = sp.add_parser('builds'); b.add_argument('--limit', type=int, default=5)
    w = sp.add_parser('wait'); w.add_argument('--build', required=True); w.add_argument('--timeout', type=int, default=2400); w.add_argument('--every', type=int, default=30)
    n = sp.add_parser('notes'); n.add_argument('--build', required=True); n.add_argument('--file', required=True)
    i = sp.add_parser('identities'); i.add_argument('--out', required=True)
    c = sp.add_parser('certs'); c.add_argument('--revoke'); c.add_argument('--before')
    rs = sp.add_parser('review-state'); rs.add_argument('--show-text', action='store_true')
    ap = sp.add_parser('apply'); ap.add_argument('--manifest', required=True); ap.add_argument('--dry-run', action='store_true')
    a = p.parse_args(argv)
    fn = {'prepare-key': cmd_prepare_key, 'builds': cmd_builds, 'wait': cmd_wait, 'notes': cmd_notes, 'identities': cmd_identities, 'certs': cmd_certs,
          'review-state': cmd_review_state, 'apply': cmd_apply}[a.cmd]
    try:
        return fn(a)
    except ApiError as e:
        say(f'::error::App Store Connect API：{e}')
        return 1


if __name__ == '__main__':
    sys.exit(main())

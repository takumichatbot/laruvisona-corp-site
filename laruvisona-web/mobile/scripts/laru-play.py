#!/usr/bin/env python3
"""Google Play Console を、Google Play Developer API（androidpublisher v3）で読む・そろえる道具。2026-12-25

  python3 mobile/scripts/laru-play.py status                     … 商品・トラックの今の様子（読むだけ）
  python3 mobile/scripts/laru-play.py products [--apply]          … store/play/products.json の商品を作る（--apply が無ければ、何をするかを出すだけ）
  python3 mobile/scripts/laru-play.py upload <aab> [--track internal] [--status draft|completed] [--notes <ファイル>] [--apply]
  python3 mobile/scripts/laru-play.py listing [--apply]           … 掲載の文（store/play/ja-JP）と絵（store/play/graphics）を、Play Console にそろえる
  python3 mobile/scripts/laru-play.py access                      … この鍵で、サーバーが使う口（購入の読み取り）に届くかを確かめる（読むだけ。買い物は起きない）

決まり：
・鍵（サービスアカウントの JSON）は、この Mac の ~/.laru-release/android/play-service-account.json（LARU_PLAY_SA で替えられる）。中身は出さない
・追加の部品は使わない（python3 と openssl だけ）
・新しいアプリの最初の 1 回の aab は、Play Console の画面から上げる（API は、1 つ上がっているアプリにしか使えない）。
  商品も、課金の部品が入った aab が上がったあとに作れる
・定期購入：商品ごとに基本プラン monthly（P1M・特典なし）。日本だけ・円（税込）。基本プランは、作ったあと有効にする（作っただけでは下書き）
・1 回きりの商品（LARU CALL の追加の件数）：買う選び方（buy）を 1 つ。消費するかどうかは、買ったあとにサーバーが決める（lib/store/google.ts の consume）
・掲載（listing）：文は題・短い説明・長い説明。絵はアイコン（512×512）・フィーチャー グラフィック（1024×500）・スマートフォンの写真（2〜8 枚）。
  いま入っているものと同じなら、何もしない（絵は SHA-256 で比べる）。入れるのは下書きの掲載で、審査へ送るわけではない
・鍵の権限（access）：本番のサーバー（Render）にも同じ鍵が入っているので、ふだんは、サーバーが要る分だけにしておく
  （Play Console の「売上データの表示」「注文と定期購入の管理」と、読み取り）。商品・掲載・aab を API で変えるときだけ、
  「ストアでの表示の管理」「テスト版トラックとしてのアプリのリリース」（公開前のアプリは「未公開のアプリの編集、削除」も）を足して、終わったら外す。
  access は、権限を外したあとに、サーバーの口がまだ使えるかを見るためのもの
・試験：LARU_PLAY_API・LARU_PLAY_TOKEN_URL を 127.0.0.1 の替え玉に向けられる（手元以外は受け付けない）
"""
import base64, glob, hashlib, json, os, struct, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PRODUCTS = os.path.join(HERE, '..', 'store', 'play', 'products.json')
SA_PATH = os.environ.get('LARU_PLAY_SA') or os.path.expanduser('~/.laru-release/android/play-service-account.json')
SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
# 地域の版（Play が対応する国の一覧の版）。Google のヘルプ（answer/10532353）の値。合わないと API が断るので、そのときはここを直す
REGIONS_VERSION = os.environ.get('LARU_PLAY_REGIONS_VERSION', '2022/02')
# やり直しの前に待つ秒数（1 回目。2 回目は 2 倍、3 回目は 4 倍）。試験では短くする
RETRY_WAIT = float(os.environ.get('LARU_PLAY_RETRY_WAIT', '2'))


def local_only(v, default):
    if not v:
        return default
    host = urllib.parse.urlparse(v).hostname
    if host not in ('127.0.0.1', 'localhost'):
        sys.exit('LARU_PLAY_API・LARU_PLAY_TOKEN_URL は、手元（127.0.0.1）にしか向けられません')
    return v.rstrip('/')


API = local_only(os.environ.get('LARU_PLAY_API'), 'https://androidpublisher.googleapis.com')
TOKEN_URL = local_only(os.environ.get('LARU_PLAY_TOKEN_URL'), '')


def say(*a):
    print(*a, flush=True)


class ApiError(Exception):
    def __init__(self, status, text):
        super().__init__(f'{status} {text[:400]}')
        self.status = status
        self.text = text


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()


_tok = {'value': '', 'until': 0}


def token():
    if _tok['value'] and time.time() < _tok['until']:
        return _tok['value']
    try:
        with open(SA_PATH, encoding='utf-8') as f:
            sa = json.load(f)
    except (OSError, ValueError):
        sys.exit(f'サービスアカウントの鍵を読めません：{SA_PATH}')
    now = int(time.time())
    url = TOKEN_URL or sa.get('token_uri') or 'https://oauth2.googleapis.com/token'
    head = b64(json.dumps({'alg': 'RS256', 'typ': 'JWT'}).encode())
    body = b64(json.dumps({'iss': sa['client_email'], 'scope': SCOPE, 'aud': sa.get('token_uri') or url, 'iat': now, 'exp': now + 3000}).encode())
    fd, pem = tempfile.mkstemp(prefix='laru-play-', suffix='.pem')
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(sa['private_key'])
        sig = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', pem], input=f'{head}.{body}'.encode(), capture_output=True, check=True).stdout
    except (subprocess.CalledProcessError, OSError):
        sys.exit('署名できません（openssl か、鍵の形を確かめてください）')
    finally:
        try:
            os.remove(pem)
        except OSError:
            pass
    data = urllib.parse.urlencode({'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion': f'{head}.{body}.{b64(sig)}'}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=data, method='POST'), timeout=30) as r:
            j = json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f'Google の認証に失敗しました（{e.code}）。サービスアカウントと、Play Console での権限を確かめてください')
    _tok.update(value=j['access_token'], until=time.time() + int(j.get('expires_in', 3000)) - 120)
    return _tok['value']


def call(method, path, body=None, query=None, raw=None, content_type=None, timeout=120, retry=True):
    """path は /androidpublisher/v3/... か /upload/androidpublisher/v3/...。返り値は JSON（空なら {}）。
    Google の側の一時的な不調（500・502・503・504）と、頼みすぎ（429）は、間をあけて 3 回までやり直す
    （12/25 に、商品 23 個のうち 2 個が 503 で断られた）。retry=False：やり直さない（aab のアップロード。2 回届くと困るもの）"""
    url = API + path + ('?' + urllib.parse.urlencode(query) if query else '')
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    tries = 4 if retry else 1
    for attempt in range(tries):
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header('Authorization', 'Bearer ' + token())
        if data is not None:
            req.add_header('Content-Type', content_type or 'application/json')
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                text = r.read().decode('utf-8', 'replace')
            break
        except urllib.error.HTTPError as e:
            err = e.read().decode('utf-8', 'replace')
            if e.code in (429, 500, 502, 503, 504) and attempt + 1 < tries:
                say(f'  （Google が {e.code} を返しました。少し待って、やり直します）')
                time.sleep(RETRY_WAIT * (2 ** attempt))
                continue
            raise ApiError(e.code, err) from None
    return json.loads(text) if text.strip() else {}


def load_products():
    with open(PRODUCTS, encoding='utf-8') as f:
        return json.load(f)


def money(cfg, yen):
    return {'currencyCode': cfg['currency'], 'units': str(int(yen)), 'nanos': 0}


def app_path(cfg):
    return f"/androidpublisher/v3/applications/{cfg['packageName']}"


def subscription_body(cfg, p):
    """定期購入 1 つ（基本プラン monthly・日本だけ・特典なし）。ほかの国の値段（otherRegionsConfig）は付けない＝新しい国へ自動では出さない"""
    return {
        'packageName': cfg['packageName'], 'productId': p['productId'],
        'listings': [{'languageCode': cfg['language'], 'title': p['title'], 'description': p['description']}],
        'basePlans': [{
            'basePlanId': cfg['basePlanId'],
            'autoRenewingBasePlanType': {'billingPeriodDuration': cfg['billingPeriod'], 'resubscribeState': 'RESUBSCRIBE_STATE_ACTIVE', 'legacyCompatible': True},
            'regionalConfigs': [{'regionCode': cfg['region'], 'newSubscriberAvailability': True, 'price': money(cfg, p['yen'])}],
        }],
    }


def one_time_body(cfg, p):
    return {
        'packageName': cfg['packageName'], 'productId': p['productId'],
        'listings': [{'languageCode': cfg['language'], 'title': p['title'], 'description': p['description']}],
        'purchaseOptions': [{
            'purchaseOptionId': 'buy', 'buyOption': {'legacyCompatible': True, 'multiQuantityEnabled': False},
            'regionalPricingAndAvailabilityConfigs': [{'regionCode': cfg['region'], 'price': money(cfg, p['yen']), 'availability': 'AVAILABLE'}],
        }],
    }


def list_all(path, key):
    out, page = [], None
    while True:
        j = call('GET', path, query={'pageSize': 100, **({'pageToken': page} if page else {})})
        out += j.get(key) or []
        page = j.get('nextPageToken')
        if not page:
            return out


def existing(cfg):
    """いまある商品。まだ 1 つも aab が上がっていないアプリでは、ここで断られる（わけをそのまま出す）"""
    subs = {s['productId']: s for s in list_all(app_path(cfg) + '/subscriptions', 'subscriptions')}
    try:
        ones = {o['productId']: o for o in list_all(app_path(cfg) + '/oneTimeProducts', 'oneTimeProducts')}
    except ApiError as e:
        if e.status != 404:
            raise
        ones = {o['productId']: o for o in list_all(app_path(cfg) + '/onetimeproducts', 'oneTimeProducts')}
    return subs, ones


def yen_of(price):
    return int((price or {}).get('units') or 0)


def sub_state(cfg, s):
    bp = next((b for b in s.get('basePlans') or [] if b.get('basePlanId') == cfg['basePlanId']), None)
    if not bp:
        return 'no_base_plan', None
    rc = next((r for r in bp.get('regionalConfigs') or [] if r.get('regionCode') == cfg['region']), None)
    return bp.get('state') or '?', (yen_of(rc.get('price')) if rc else None)


def one_state(cfg, o):
    po = next((x for x in o.get('purchaseOptions') or [] if x.get('purchaseOptionId') == 'buy'), None)
    if not po:
        return 'no_purchase_option', None
    rc = next((r for r in po.get('regionalPricingAndAvailabilityConfigs') or [] if r.get('regionCode') == cfg['region']), None)
    return po.get('state') or '?', (yen_of(rc.get('price')) if rc else None)


def cmd_status(cfg):
    say(f"== Google Play：{cfg['packageName']}")
    try:
        subs, ones = existing(cfg)
    except ApiError as e:
        say(f'  商品を読めません（{e}）')
        subs, ones = {}, {}
    say(f"== 定期購入：{len(subs)}（作る予定 {len(cfg['subscriptions'])}）")
    for p in cfg['subscriptions']:
        s = subs.get(p['productId'])
        st, yen = sub_state(cfg, s) if s else ('なし', None)
        say(f"  {p['productId']:<32} {st:<10} {'¥' + format(yen, ',') if yen else '-':>9}（決めた値段 ¥{p['yen']:,}）")
    for extra in sorted(set(subs) - {p['productId'] for p in cfg['subscriptions']}):
        say(f'  {extra:<32} 一覧に無い商品')
    say(f"== 1 回きりの商品：{len(ones)}（作る予定 {len(cfg['oneTime'])}）")
    for p in cfg['oneTime']:
        o = ones.get(p['productId'])
        st, yen = one_state(cfg, o) if o else ('なし', None)
        say(f"  {p['productId']:<32} {st:<10} {'¥' + format(yen, ',') if yen else '-':>9}（決めた値段 ¥{p['yen']:,}）")
    say('== トラック')
    try:
        edit = call('POST', app_path(cfg) + '/edits', body={})
        for t in call('GET', f"{app_path(cfg)}/edits/{edit['id']}/tracks").get('tracks') or []:
            rel = '・'.join(f"{r.get('name') or '?'}（{r.get('status')}：{','.join(r.get('versionCodes') or [])}）" for r in t.get('releases') or []) or 'なし'
            say(f"  {t.get('track')}: {rel}")
        call('DELETE', f"{app_path(cfg)}/edits/{edit['id']}")
    except ApiError as e:
        say(f'  読めません（{e}）')


def why(e):
    """Google の断りの文から、短いわけだけを取り出す（中身をそのまま長く出さない）"""
    try:
        err = json.loads(e.text).get('error') or {}
    except (ValueError, AttributeError):
        return ''
    if not isinstance(err, dict):
        return str(err)[:80]
    reason = next((x.get('reason') for x in err.get('errors') or [] if isinstance(x, dict) and x.get('reason')), None)
    return ' / '.join(str(v)[:120] for v in (reason or err.get('status'), err.get('message')) if v)


# でたらめの購入トークン（lib/store/google.ts が通す形。本物と重なることはない）
PROBE_TOKEN = 'laru-access-check.' + 'a' * 46


def cmd_access(cfg):
    """この鍵で、サーバー（lib/store/google.ts）が使う口に届くかを見る。読むだけで、買い物・返金・消費は起きない。
    1. 返金・取り消しの一覧（voidedpurchases）：トークンが要らないので、200 なら「売上データの表示」があると言い切れる
    2. 定期購入・1 回きりの商品の読み取り：でたらめのトークンで呼ぶ。権限があれば、Google は「そのトークンは無い」（400・404・410）と答える。
       401・403 は、権限が足りない
    3. 掲載・リリースの口（edits）：使えるかどうかを出すだけ（サーバーは使わない。使えなくてよい）
    返り値：届かない口の数"""
    app = app_path(cfg)
    say(f"== 鍵の権限：{cfg['packageName']}（読むだけ）")
    bad = 0
    try:
        call('GET', app + '/purchases/voidedpurchases', query={'maxResults': '1'})
        say('  返金・取り消しの一覧：届く（200）')
    except ApiError as e:
        bad += 1
        say(f'  返金・取り消しの一覧：届かない（{e.status}：{why(e)}）')
    one = (cfg.get('oneTime') or [{}])[0].get('productId') or 'unknown'
    for label, path in (
        ('定期購入の読み取り', f'{app}/purchases/subscriptionsv2/tokens/{PROBE_TOKEN}'),
        ('1 回きりの商品の読み取り', f'{app}/purchases/products/{urllib.parse.quote(one)}/tokens/{PROBE_TOKEN}'),
    ):
        try:
            call('GET', path)
            bad += 1
            say(f'  {label}：でたらめのトークンなのに、購入が返ってきました（おかしい）')
        except ApiError as e:
            if e.status in (400, 404, 410):
                say(f'  {label}：届く（でたらめのトークンなので {e.status}：{why(e)}）')
            else:
                bad += 1
                say(f'  {label}：届かない（{e.status}：{why(e)}）')
    try:
        edit = call('POST', app + '/edits', body={})
        try:
            call('DELETE', f"{app}/edits/{edit['id']}")
        except ApiError:
            pass
        say('  （参考）掲載・リリースの口：開ける（読むだけなら、これでよい。書けるかどうかは、権限による）')
    except ApiError as e:
        say(f'  （参考）掲載・リリースの口：開けない（{e.status}）。サーバーは使わないので、これでよい')
    say('そろっています（サーバーが使う口に、届きます）' if not bad else f'届かない口：{bad}（Play Console の「ユーザーと権限」で、このサービスアカウントの権限を確かめてください）')
    return bad


def cmd_products(cfg, apply):
    """商品をそろえる。1 つがうまくいかなくても、ほかの商品は続ける（値段の上限などで 1 つだけ断られたときに、残りを止めない）。返り値：できなかった数"""
    subs, ones = existing(cfg)
    rv = {'regionsVersion.version': REGIONS_VERSION}
    todo, failed = 0, []
    for p in cfg['subscriptions']:
        s = subs.get(p['productId'])
        st, yen = sub_state(cfg, s) if s else ('なし', None)
        try:
            if not s:
                todo += 1
                say(f"作る：{p['productId']}（{p['title']}・¥{p['yen']:,}／月）")
                if apply:
                    try:
                        call('POST', app_path(cfg) + '/subscriptions', body=subscription_body(cfg, p), query={'productId': p['productId'], **rv})
                    except ApiError as e:
                        if e.status != 409:   # 409：もうある（前の回が、答えだけ 503 で、実は作れていた）。有効にするところへ進む
                            raise
                        say('  （もう作られていました）')
                st = 'DRAFT'
            elif yen != p['yen']:
                say(f"⚠️ 値段が違います：{p['productId']} いま ¥{yen}・決めた値段 ¥{p['yen']:,}（この道具では値段を変えません。Play Console で確かめてください）")
            if st == 'DRAFT' or (s and st == 'INACTIVE'):
                todo += 1
                say(f"有効にする：{p['productId']} の基本プラン {cfg['basePlanId']}")
                if apply:
                    call('POST', f"{app_path(cfg)}/subscriptions/{p['productId']}/basePlans/{cfg['basePlanId']}:activate", body={})
        except ApiError as e:
            failed.append(p['productId'])
            say(f"  失敗：{p['productId']}：{e}")
    for p in cfg['oneTime']:
        o = ones.get(p['productId'])
        st, yen = one_state(cfg, o) if o else ('なし', None)
        try:
            if not o:
                todo += 1
                say(f"作る：{p['productId']}（{p['title']}・¥{p['yen']:,}）")
                if apply:
                    call('PATCH', f"{app_path(cfg)}/onetimeproducts/{p['productId']}", body=one_time_body(cfg, p),
                         query={'updateMask': 'listings,purchaseOptions', 'allowMissing': 'true', **rv})
                st = 'DRAFT'
            elif yen != p['yen']:
                say(f"⚠️ 値段が違います：{p['productId']} いま ¥{yen}・決めた値段 ¥{p['yen']:,}（この道具では値段を変えません）")
            if st in ('DRAFT', 'INACTIVE'):
                todo += 1
                say(f"有効にする：{p['productId']} の買う選び方 buy")
                if apply:
                    call('POST', f"{app_path(cfg)}/oneTimeProducts/{p['productId']}/purchaseOptions:batchUpdateStates",
                         body={'requests': [{'activatePurchaseOptionRequest': {'packageName': cfg['packageName'], 'productId': p['productId'], 'purchaseOptionId': 'buy'}}]})
        except ApiError as e:
            failed.append(p['productId'])
            say(f"  失敗：{p['productId']}：{e}")
    say('そろっています（することはありません）' if not todo else (f'{todo} 件を行いました' if apply else f'{todo} 件を行う予定です（--apply で行います）'))
    if failed:
        say(f"できなかった商品：{len(failed)}（{'・'.join(failed)}）。上の「失敗」の行に、Google の答えがあります")
    return len(failed)


def cmd_upload(cfg, aab, track, status, notes, apply):
    size = os.path.getsize(aab)
    say(f"上げる：{os.path.basename(aab)}（{size / 1e6:.1f} MB）→ トラック {track}・{status}")
    if not apply:
        say('（--apply で行います）')
        return
    edit = call('POST', app_path(cfg) + '/edits', body={})
    eid = edit['id']
    names = [t.get('track') for t in call('GET', f"{app_path(cfg)}/edits/{eid}/tracks").get('tracks') or []]
    # 内部テストのトラックの名前：説明書では qa、これまでの道具では internal。アプリにあるほうを使う
    if track == 'internal' and 'internal' not in names and 'qa' in names:
        track = 'qa'
    with open(aab, 'rb') as f:
        up = call('POST', f"/upload{app_path(cfg)}/edits/{eid}/bundles", raw=f.read(), query={'uploadType': 'media'}, content_type='application/octet-stream', timeout=600, retry=False)
    code = str(up.get('versionCode'))
    say(f'  受け取られました：番号 {code}')
    release = {'name': f"{code}", 'versionCodes': [code], 'status': status}
    if notes:
        with open(notes, encoding='utf-8') as f:
            release['releaseNotes'] = [{'language': cfg['language'], 'text': f.read().strip()[:500]}]
    call('PUT', f"{app_path(cfg)}/edits/{eid}/tracks/{track}", body={'track': track, 'releases': [release]})
    call('POST', f"{app_path(cfg)}/edits/{eid}:commit")
    say(f'  トラック {track} に置きました（{status}）')


STORE = os.path.join(HERE, '..', 'store', 'play')
TEXT_LIMIT = {'title': 30, 'shortDescription': 80, 'fullDescription': 4000}
TEXT_FILE = {'title': 'title.txt', 'shortDescription': 'short-description.txt', 'fullDescription': 'full-description.txt'}
TEXT_NAME = {'title': '題', 'shortDescription': '短い説明', 'fullDescription': '長い説明'}
IMAGE_NAME = {'icon': 'アイコン', 'featureGraphic': 'フィーチャー グラフィック', 'phoneScreenshots': 'スマートフォンの写真'}


def png_size(path):
    with open(path, 'rb') as f:
        head = f.read(24)
    if head[:8] != b'\x89PNG\r\n\x1a\n':
        sys.exit(f'PNG ではありません：{os.path.basename(path)}')
    return struct.unpack('>II', head[16:24])


def local_listing(cfg):
    """手元の掲載の文と絵。形が Google Play の決まりに合わなければ、ここで止める（上げてから断られないように）"""
    text = {}
    for k, name in TEXT_FILE.items():
        with open(os.path.join(STORE, cfg['language'], name), encoding='utf-8') as f:
            text[k] = f.read().strip()
        if not text[k] or len(text[k]) > TEXT_LIMIT[k]:
            sys.exit(f'{TEXT_NAME[k]}が、空か、長すぎます（{len(text[k])} 字・{TEXT_LIMIT[k]} 字まで）')
    images = {
        'icon': [os.path.join(STORE, 'graphics', 'icon-512.png')],
        'featureGraphic': [os.path.join(STORE, 'graphics', 'feature-graphic.png')],
        'phoneScreenshots': sorted(glob.glob(os.path.join(STORE, 'graphics', 'phone', '*.png'))),
    }
    if png_size(images['icon'][0]) != (512, 512):
        sys.exit('アイコンは 512×512 にしてください')
    if png_size(images['featureGraphic'][0]) != (1024, 500):
        sys.exit('フィーチャー グラフィックは 1024×500 にしてください')
    shots = images['phoneScreenshots']
    if not 2 <= len(shots) <= 8:
        sys.exit(f'スマートフォンの写真は 2〜8 枚にしてください（いま {len(shots)} 枚）')
    for f in shots:
        w, h = png_size(f)
        if not (320 <= w <= 3840 and 320 <= h <= 3840 and max(w, h) <= 2 * min(w, h)) or os.path.getsize(f) > 8 * 1024 * 1024:
            sys.exit(f'写真の大きさが、決まり（各辺 320〜3840・長い辺は短い辺の 2 倍まで・8MB まで）に合いません：{os.path.basename(f)}（{w}×{h}）')
    return text, images


def sha256_of(path):
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def cmd_listing(cfg, apply):
    lang = cfg['language']
    text, images = local_listing(cfg)
    eid = call('POST', app_path(cfg) + '/edits', body={})['id']
    base = f"{app_path(cfg)}/edits/{eid}/listings/{lang}"
    changed = False
    try:
        try:
            cur = call('GET', base)
        except ApiError as e:
            if e.status != 404:
                raise
            cur = {}
        norm = lambda v: (v or '').replace('\r\n', '\n').strip()
        diff = [k for k in TEXT_FILE if norm(cur.get(k)) != text[k]]
        if diff:
            changed = True
            say(f"掲載の文（{lang}）：入れる（{'・'.join(TEXT_NAME[k] for k in diff)}）")
            if apply:
                call('PUT', base, body={'language': lang, **text})
        else:
            say(f'掲載の文（{lang}）：そろっています')
        for kind, files in images.items():
            try:
                have = [i.get('sha256') for i in call('GET', f'{base}/{kind}').get('images') or []]
            except ApiError as e:
                if e.status != 404:
                    raise
                have = []
            want = [sha256_of(f) for f in files]
            if have == want:
                say(f'{IMAGE_NAME[kind]}：そろっています（{len(want)} 枚）')
                continue
            changed = True
            say(f'{IMAGE_NAME[kind]}：入れ替える（いま {len(have)} 枚 → {len(want)} 枚）')
            if apply:
                if have:
                    call('DELETE', f'{base}/{kind}')
                for f in files:
                    with open(f, 'rb') as fh:
                        call('POST', f'/upload{base}/{kind}', raw=fh.read(), query={'uploadType': 'media'}, content_type='image/png', timeout=300, retry=False)
        if apply and changed:
            try:
                call('POST', f"{app_path(cfg)}/edits/{eid}:commit")
            except ApiError as e:
                # 審査を通ったあとのアプリでは、「審査へ送らずに保存する」と言い添えないと、掲載の変更を保存できないことがある
                if 'changesNotSentForReview' not in str(e):
                    raise
                call('POST', f"{app_path(cfg)}/edits/{eid}:commit", query={'changesNotSentForReview': 'true'})
            eid = None
            say('入れました（下書きの掲載です。審査へは送っていません）')
        else:
            say('そろっています（することはありません）' if not changed else '（--apply で行います）')
    finally:
        if eid:
            try:
                call('DELETE', f"{app_path(cfg)}/edits/{eid}")
            except ApiError:
                pass


def main(argv):
    if not argv or argv[0] in ('-h', '--help'):
        say(__doc__)
        return 0
    cfg = load_products()
    cmd, rest = argv[0], argv[1:]
    apply = '--apply' in rest
    opt = lambda name, default=None: rest[rest.index(name) + 1] if name in rest and rest.index(name) + 1 < len(rest) else default
    try:
        if cmd == 'status':
            cmd_status(cfg)
        elif cmd == 'products':
            if cmd_products(cfg, apply):
                return 1
        elif cmd == 'listing':
            cmd_listing(cfg, apply)
        elif cmd == 'access':
            if cmd_access(cfg):
                return 1
        elif cmd == 'upload':
            files = [a for a in rest if a.endswith('.aab')]
            if len(files) != 1:
                sys.exit('aab を 1 つ指定してください')
            st = opt('--status', 'draft')
            if st not in ('draft', 'completed'):
                sys.exit('--status は draft か completed')
            cmd_upload(cfg, files[0], opt('--track', 'internal'), st, opt('--notes'), apply)
        else:
            sys.exit(f'知らない指示：{cmd}')
    except ApiError as e:
        say(f'失敗：{e}')
        return 1
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except BrokenPipeError:
        sys.exit(0)

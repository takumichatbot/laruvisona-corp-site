#!/usr/bin/env bash
# mobile/scripts/laru-play.py（Google Play の道具）を、手元の替え玉（fake-play.py）で通す。2026-12-25
#   tools/isolated/play/play-check.sh
# 本物の Google にはつながない。鍵は、この確かめのためだけに作って、終わったら消す。
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; APP="$(cd "$HERE/../../.." && pwd)"
P="$APP/mobile/scripts/laru-play.py"; PORT="${PLAY_CHECK_PORT:-9873}"
W="$(mktemp -d)"; ok=0; ng=0
is() { if eval "$2"; then ok=$((ok+1)); echo "OK  $1"; else ng=$((ng+1)); echo "NG  $1"; fi; }
cleanup() { [ -n "${FAKE:-}" ] && kill "$FAKE" 2>/dev/null; rm -rf "$W"; }
trap cleanup EXIT
openssl genrsa -out "$W/key.pem" 2048 2>/dev/null && openssl rsa -in "$W/key.pem" -pubout -out "$W/pub.pem" 2>/dev/null
python3 - "$W" "$PORT" <<'PY'
import json, sys
w, port = sys.argv[1], sys.argv[2]
json.dump({'type': 'service_account', 'client_email': 'check@example.iam.gserviceaccount.com', 'private_key': open(f'{w}/key.pem').read(), 'token_uri': f'http://127.0.0.1:{port}/token'}, open(f'{w}/sa.json', 'w'))
PY
run() { LARU_PLAY_SA="$W/sa.json" LARU_PLAY_API="http://127.0.0.1:$PORT" LARU_PLAY_TOKEN_URL="http://127.0.0.1:$PORT/token" python3 "$P" "$@" 2>&1; }
for TRACK in internal qa; do
  python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" "$TRACK" > "$W/fake-$TRACK.log" 2>&1 & FAKE=$!
  for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
  is "[$TRACK] はじめは商品が無い" 'run status | grep -q "定期購入：0（作る予定 21）"'
  is "[$TRACK] 予定：46 件（作る 23・有効にする 23）" 'run products | grep -q "46 件を行う予定です"'
  is "[$TRACK] 予定だけでは作らない" 'run status | grep -q "定期購入：0（作る予定 21）"'
  is "[$TRACK] 作って有効にする" 'run products --apply | grep -q "46 件を行いました"'
  is "[$TRACK] 23 個とも有効・値段どおり" '[ "$(run status | grep -c ACTIVE)" = 23 ] && run status | grep -q "call_option_sales_call_pro .*ACTIVE .*¥43,800（決めた値段 ¥43,800）"'
  is "[$TRACK] もう一度は、何もしない" 'run products --apply | grep -q "そろっています"'
  head -c 4096 /dev/urandom > "$W/t.aab"
  is "[$TRACK] 上げる：--apply が無ければ上げない" 'run upload "$W/t.aab" | grep -q -- "--apply で行います" && ! run status | grep -q 515712'
  is "[$TRACK] 上げる：下書きで、内部テストのトラックへ" 'run upload "$W/t.aab" --apply | grep -q "トラック '"$TRACK"' に置きました（draft）" && run status | grep -q "'"$TRACK"': 515712（draft：515712）"'
  kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
done
# 掲載の文と絵（下書きの掲載にそろえる。同じなら何もしない）
python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-listing.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
seen() { curl -s -H 'Authorization: Bearer fake-token' "http://127.0.0.1:$PORT/androidpublisher/v3/applications/jp.laruvisona.laru/__listing"; }
plan="$(run listing)"
is "掲載：予定だけでは入れない（文 3 つ・アイコン・フィーチャー・写真 8 枚を入れる予定）" 'grep -q "掲載の文（ja-JP）：入れる（題・短い説明・長い説明）" <<<"$plan" && grep -q "スマートフォンの写真：入れ替える（いま 0 枚 → 8 枚）" <<<"$plan" && grep -q -- "--apply で行います" <<<"$plan" && seen | grep -q "\"commits\": 0"'
done1="$(run listing --apply)"
is "掲載：入れる（題・アイコン 1・フィーチャー 1・写真 8。確定は 1 回）" 'grep -q "入れました" <<<"$done1" && seen | python3 -c "import json,sys; d=json.load(sys.stdin); sys.exit(0 if d[\"title\"]==\"LARU - AI電話・チャットボット・HP・SEO\" and d[\"images\"]=={\"icon\":1,\"featureGraphic\":1,\"phoneScreenshots\":8} and d[\"commits\"]==1 else 1)"'
is "掲載：もう一度は、何もしない（確定もしない）" 'run listing --apply | grep -q "そろっています（することはありません）" && seen | grep -q "\"commits\": 1"'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
# 1 つだけ断られる場合（値段の上限を超えた商品）：残りは作る。終わりの番号は 0 でない
FAKE_PLAY_MAX_YEN=48000 python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-max.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
part="$(run products --apply; echo "rc=$?")"
is "1 つ断られても、残りは作る（終わりの番号は 1）" 'grep -q "できなかった商品：1（bot_laru_cloud）" <<<"$part" && grep -q "失敗：bot_laru_cloud：400" <<<"$part" && grep -q "rc=1" <<<"$part" && [ "$(run status | grep -c ACTIVE)" = 22 ]'
is "断られた商品は、無いまま（もう一度流すと、その 1 つだけをやり直す）" 'run status | grep -q "bot_laru_cloud .*なし" && run products | grep -q "2 件を行う予定です"'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
# Google の側の一時的な不調（503）：間をあけてやり直して、全部そろえる
FAKE_PLAY_FLAKY=2 python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-flaky.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
flaky="$(LARU_PLAY_RETRY_WAIT=0.05 run products --apply; echo "rc=$?")"
is "503 が 2 回返っても、やり直して全部そろえる" 'grep -q "やり直します" <<<"$flaky" && grep -q "46 件を行いました" <<<"$flaky" && grep -q "rc=0" <<<"$flaky" && [ "$(run status | grep -c ACTIVE)" = 23 ]'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
# 作れていたのに、答えだけ 503 だった：やり直すと「もうある」と言われる。そのまま有効にするところへ進む
FAKE_PLAY_FLAKY=1 FAKE_PLAY_FLAKY_AFTER=1 python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-lie.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
lie="$(LARU_PLAY_RETRY_WAIT=0.05 run products --apply; echo "rc=$?")"
is "作れていたのに答えだけ 503：「もう作られていました」として、有効にするところへ進む" 'grep -q "もう作られていました" <<<"$lie" && grep -q "rc=0" <<<"$lie" && [ "$(run status | grep -c ACTIVE)" = 23 ]'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
# 鍵の権限（access）：サーバーが使う口に届くか。読むだけ（買い物の口は、GET しか呼ばない）
python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-access.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
acc="$(run access; echo "rc=$?")"
is "権限：全部あるとき、3 つの口に届く（終わりの番号は 0）" 'grep -q "返金・取り消しの一覧：届く（200" <<<"$acc" && grep -q "定期購入の読み取り：届く（でたらめのトークンなので 400：invalid" <<<"$acc" && grep -q "1 回きりの商品の読み取り：届く（でたらめのトークンなので 404：purchaseTokenNotFound" <<<"$acc" && grep -q "そろっています（サーバーが使う口に、届きます）" <<<"$acc" && grep -q "rc=0" <<<"$acc"'
calls="$(curl -s -H 'Authorization: Bearer fake-token' "http://127.0.0.1:$PORT/androidpublisher/v3/applications/jp.laruvisona.laru/__log")"
is "権限：購入の口は読むだけ（POST・PUT・PATCH・DELETE を出さない。消費・確認・返金の口は呼ばない）" 'python3 -c "
import json,sys
log=json.load(sys.stdin)[\"log\"]
p=[l for l in log if \"/purchases/\" in l]
sys.exit(0 if len(p)==3 and all(l.startswith(\"GET \") for l in p) and not any(\":consume\" in l or \":acknowledge\" in l or \":refund\" in l or \":revoke\" in l or \":cancel\" in l for l in log) else 1)" <<<"$calls"'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
FAKE_PLAY_DENY=edits python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-access2.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
acc2="$(run access; echo "rc=$?")"
is "権限：掲載・リリースの口が無くても、よしとする（サーバーは使わない）" 'grep -q "掲載・リリースの口：開けない（403）" <<<"$acc2" && grep -q "そろっています" <<<"$acc2" && grep -q "rc=0" <<<"$acc2"'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
FAKE_PLAY_DENY=purchases python3 "$HERE/fake-play.py" "$PORT" "$W/pub.pem" internal > "$W/fake-access3.log" 2>&1 & FAKE=$!
for _ in $(seq 1 30); do (echo > "/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.2; done
acc3="$(run access; echo "rc=$?")"
is "権限：購入の口の権限が無いとき、3 つとも「届かない」（終わりの番号は 1）" '[ "$(grep -c "届かない（401：permissionDenied" <<<"$acc3")" = 3 ] && grep -q "届かない口：3" <<<"$acc3" && grep -q "rc=1" <<<"$acc3"'
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null; FAKE=
# 止まる場合（終わりの番号が 0 でないので、出た文を受けてから見る）
far="$(LARU_PLAY_SA="$W/sa.json" LARU_PLAY_API=https://example.com python3 "$P" status 2>&1 || true)"
is "手元以外の替え玉は断る" 'grep -q "手元（127.0.0.1）にしか向けられません" <<<"$far"'
nokey="$(LARU_PLAY_SA="$W/none.json" LARU_PLAY_API="http://127.0.0.1:$PORT" python3 "$P" products 2>&1 || true)"
is "鍵が無ければ、わけを言って止まる" 'grep -q "サービスアカウントの鍵を読めません" <<<"$nokey"'
echo "== play-check：OK $ok・NG $ng"; [ "$ng" = 0 ]

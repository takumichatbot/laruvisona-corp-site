#!/usr/bin/env bash
# LARU アプリの Android 版：Google Play へ上げるための署名の鍵（アップロード用）を、この Mac に作る。2026-12-25
#   mobile/scripts/android-keystore.sh <結果のフォルダ>
# ・置き場所：~/.laru-release/android/（鍵 laru-upload.jks と、合言葉を書いた upload.properties。どちらも本人だけが読める）
# ・合言葉は、ここで乱数から作る。画面にも記録にも出さない。出すのは、公開してよい「証明書の指紋」だけ
# ・もうあるときは、作り直さない（作り直すと、Google Play に上げられなくなる）
# ・この鍵は「アップロード用」。お客さまの端末に届くアプリの署名は Google Play が持つ（Play アプリ署名）ので、
#   万一この Mac の鍵を失っても、Play Console から付け替えを頼める。それでも、~/.laru-release/android は控えを取っておくこと
set -uo pipefail
OUT="${1:?結果のフォルダを指定}"; mkdir -p "$OUT"
LOG="$OUT/android-keystore.log"
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$LOG"; }
KEYDIR="${LARU_ANDROID_KEYDIR:-$HOME/.laru-release/android}"
KS="$KEYDIR/laru-upload.jks"; PROPS="$KEYDIR/upload.properties"; ALIAS=laru-upload

if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
  export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
fi
KEYTOOL="${JAVA_HOME:+$JAVA_HOME/bin/}keytool"
command -v "$KEYTOOL" >/dev/null 2>&1 || { say "keytool がありません（Android Studio の Java が見つかりません）"; exit 1; }

umask 077
mkdir -p "$KEYDIR" && chmod 700 "$KEYDIR"
if [ -f "$KS" ] && [ -f "$PROPS" ]; then
  say "鍵はもうあります（作り直しません）：$KS"
elif [ -f "$KS" ] || [ -f "$PROPS" ]; then
  say "鍵か控えの片方だけがあります。手で確かめてください（消したり作り直したりしません）：$KEYDIR"; exit 1
else
  PASS="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32)"
  [ "${#PASS}" -ge 24 ] || { say "合言葉を作れません"; exit 1; }
  KSPASS="$PASS" "$KEYTOOL" -genkeypair -keystore "$KS" -storetype PKCS12 -alias "$ALIAS" \
    -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 10950 \
    -dname "CN=LaruVisona K.K., O=LaruVisona K.K., L=Itabashi-ku, ST=Tokyo, C=JP" \
    -storepass:env KSPASS -keypass:env KSPASS >> "$LOG" 2>&1 || { say "鍵を作れません（android-keystore.log）"; rm -f "$KS"; exit 1; }
  printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n' "$KS" "$PASS" "$ALIAS" "$PASS" > "$PROPS"
  unset PASS
  chmod 600 "$KS" "$PROPS"
  say "鍵を作りました：$KS（合言葉は $PROPS。中身は出しません）"
fi

# 証明書の指紋（公開してよい値。Google Play と、パスワードの自動入力の assetlinks.json で使う）
FP="$(KSPASS="$(sed -n 's/^storePassword=//p' "$PROPS")" "$KEYTOOL" -J-Duser.language=en -J-Duser.country=US -list -v -keystore "$KS" -alias "$ALIAS" -storepass:env KSPASS 2>/dev/null | sed -n 's/^[[:space:]]*SHA256:[[:space:]]*//p' | head -1)"
[ -n "$FP" ] || { say "証明書の指紋を読めません"; exit 1; }
printf '%s\n' "$FP" > "$OUT/android-upload-sha256.txt"
say "アップロード用の証明書の指紋（SHA-256）：$FP"
say "OK"

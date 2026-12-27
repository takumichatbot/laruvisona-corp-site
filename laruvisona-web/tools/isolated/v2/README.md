# LARU HP 隔離環境 v2（larubot のログインに替えたあとの形）

2026-12-14 作成。Supabase をやめたあとの LARU HP の組み合わせ（larubot のログイン・HP の DB・PostgREST・S3）を、
**本番に一切つながない手元の環境**で確かめるための道具。v1（`tools/isolated/isolated.sh`。今の Supabase の形）とは別のもので、置き場所もポートも分けている。

## 何が本物で、何が代わりか

| 部分 | 中身 | 本物／代わり |
|---|---|---|
| DB | PostgreSQL ＋ `supabase/newdb` の SQL（新しい DB の下書きそのもの） | 本物 |
| PostgREST | v12.2.3。**内部トークン（HS256・aud＝laru-hp-internal）だけ**を受け付ける。トークンの無い要求は 401 | 本物 |
| larubot のログイン | `fake-larubot.mjs`：ES256 の公開鍵（JWKS）と案内（openid-configuration）を出すだけ。試験のトークンは手元のコマンドで作る | **代わり** |
| HP サービスのトークンの受け渡し | `token-bridge.mjs`：larubot のトークンを JWKS で確かめ、内部トークン（60 秒）を作る | **見本**（HP サービスに入れる前の形） |
| 写真素材・Gemini・お客さまの前のホームページ | `fake-web.mjs`（9860）：`LARUHP_V2_FAKE_WEB=1` で api-start したときだけ、`no-external-fetch.cjs` がここへ向ける。写真の「ほかの選び方」と取り込みを `app-photo-check.mjs` で通す | **代わり** |
| 画像の置き場 | `s3-stub.mjs`：S3 の形（署名 v4・入れ物ごとの鍵・公開と非公開・期限つき URL） | **代わり**（CDN・版の管理・マルチパートは無し） |

待ち受けは 127.0.0.1 だけ（PostgreSQL :55442・PostgREST :55443・偽物の larubot :9810・S3 の代わり :9820）。
鍵（larubot の秘密の鍵・内部トークンの鍵・S3 の鍵）は、この端末の中で作り、置き場所（権限 700）の中のファイル（権限 600）にだけ置く。画面にもログにも出さない。

## 使い方

```
tools/isolated/v2/isolated-v2.sh setup                # 鍵・DB（新しい DB の SQL）・PostgREST の設定を作る
tools/isolated/v2/isolated-v2.sh setup --render-like  # Render に近い形（superuser でない管理者・BYPASSRLS の無い service_role）
tools/isolated/v2/isolated-v2.sh start | status | stop | clean
tools/isolated/v2/isolated-v2.sh check                # 流れの確かめ（check-v2.mjs）
tools/isolated/v2/isolated-v2.sh selftest             # 2 通りで setup → start → check → stop
tools/isolated/v2/isolated-v2.sh selftest --with-aws-sdk <node_modules のある場所>   # 本物の AWS SDK でも S3 を確かめる
tools/isolated/v2/isolated-v2.sh api                  # HP サービス（本物の Next）を LARU アカウントの形で立て、アプリが使う API を確かめる（start のあと）
tools/isolated/v2/isolated-v2.sh api-start | api-stop # HP サービスを立てたままにする・止める（stop でも止まる）
tools/isolated/v2/isolated-v2.sh seed-app             # アプリの通しの見本（偽物の larubot の見本の人の会社に、サイトと契約）を置き、サイトの ID を出す
```

アプリ（LARU アカウントの形）の通し：start → api-start → seed-app のあと、アプリの `tools/isolated/native/laru-site-check.mjs` を
`--larubot http://127.0.0.1:9810 --site-a <ID> --site-b <ID>` で流す（アプリは VITE_LARUBOT_BASE＝:9810・VITE_API_BASE＝:3330 で作る）。
2026-12-15：ブラウザでの通しが 9／9（ログインすると今の会社のサイトだけ・保存・起動し直し・公開・会社の切り替え・member の公開は断る）。

- 置き場所：`~/.laruhp-isolated-v2`（`LARUHP_ISOLATED_V2_STATE` で変えられる）。root で動かす検証用コンテナでは、postgres の利用者が入れる場所（例：`/tmp/laruhp-isolated-v2`）を指定する。
- 必要なもの：PostgreSQL（Mac は Homebrew の postgresql@17）・Node 20 以上。PostgREST は v1 の置き場所にあればそれを使い、無ければ取ってくる。
- `--with-aws-sdk` は任意。`npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner` した場所を渡す（リポジトリには入れない）。

## 確かめていること（check-v2.mjs。8 は api-check.mjs、9 は web-check.mjs）

1. 偽物の larubot が公開鍵と案内を出している（秘密の鍵は出ていない）
2. larubot のトークンの確かめ：正しいものは通る（aud は ["larubot","laru-hp"]・15 分・会社と権限・確かめたメール）。sub の作り方は larubot の見本（user:1 → 34f200c0-…）と一致。alg=none・HS256 への差し替え・期限切れ・iss 違い・aud 違い（laru-hp が無いもの）・書き換え・sub が UUID でない・sub と lb_uid の食い違い・権限の形の崩れ・知らない kid を止める。確かめていないメール（email_verified=false）は使わない。鍵を入れ替えても、新旧どちらのトークンも通る
3. PostgREST：トークン無し・larubot のトークンそのまま・期限切れ・別の鍵・aud 違いを断る。内部トークンの寿命は 60 秒
4. DB：profiles は HP サービスだけが作れる（取り違えを止める）。利用者は sites を直接作れない。サイトは会社のもの：いま開いている会社（cid）のものだけが見え、上限は会社ごと。member は下書きを保存できるが公開・削除はできない。readonly は見るだけ。会社を変える・決めていない権限は通らない。サーバーの関数は持ち主を会社で確かめる。email・plan など守る列は利用者が変えられない。利用者はサーバーだけの関数を呼べない（呼べるのは laruhp_ai_claim_usage だけ）。作った人の profiles を消してもサイトは残り、会社の admin が消せる
5. larubot からの知らせ：署名つきの知らせを larubot の鍵で確かめる（typ・発行元・宛先・署名が違えば止める。知らせをログインのトークンとして出されても受けない）。所属の変更のあと、その会社で前に出たトークンを受けない。同じ jti の 2 回目は処理しない。届く順番が入れ替わっても同じ結果（利用者の削除 → 会社の削除）。確かめていないメールで前のメールを消さない。画面の会社とトークンの会社が違う書き込みは断る（409）
7. アプリ用の認証の API（見本。HP 側の「7 回目への答えの追加」1 章と、larubot 側 7 回目の 2-5・2-6 の形）：メールとパスワード → コード → PKCE で交換（違う code_verifier・コードの 2 回目を断り、2 回目のときはそのコードのログインも取り消す）。パスワード違いはメールのある・なしを出さず、5 回まちがえたら止める。二要素の人は確認コードの段（見本の確認コードは 123456）。会社の一覧と切り替え（入っていない会社は invalid_target）。更新の入れ替え（直前の更新トークンは 30 秒だけ受け、そのあとに使われたら系列ごと取り消す）。取り消し（ログアウト）。新規登録（メールの確認コード → アカウントと会社ができる）。パスワードの再設定（それまでのログインを取り消す）。アカウントの削除（消えるものを見せ、パスワードと「削除します」で消す）。偽物の `/__test/*`（コードを読む・時計を進める・見本に戻す）は試験のためだけのもの
6. S3：HP の鍵で site-images に置け、署名なしで読める（公開）。ai-command-images は署名なしで読めず、期限つき URL で読める（期限切れは読めない）。HP の鍵で larubot の入れ物に触れない。署名違い・中身のすり替え・「..」を止める
9. Web（ブラウザの管理画面）のログイン（`web-check.mjs`。2026-12-15。api の後半で流す。Playwright があるときだけ）：本物のブラウザで、HP の `/api/laru/auth/login` → 偽物の larubot のログインの画面 → 戻り（private_key_jwt・PKCE・state・nonce・ID トークン）→ セッションの cookie（HttpOnly・SameSite=Lax）。DB には cookie の SHA-256 と暗号にしたトークンだけ。cookie だけで API が動く・会社の切り替え（ほかのサイトからは断る・入っていない会社は 403）・アクセストークンが切れたら更新トークンで取り直す（入れ替え）・切れた状態で 6 本同時に来てもログアウトにならない・アプリの Bearer はそのまま・ログアウト（larubot で取り消し・cookie と行を消す・id_token_hint つきで larubot のログアウトへ・前の cookie は 401）・戻りの state の誤り
8. HP サービスの API（`api-check.mjs`。2026-12-15）：本物の Next の開発サーバーを `LARUHP_ACCOUNTS=larubot` で立てる（外への fetch は `no-external-fetch.cjs` で止める。公開のときの IndexNow など）。見本の会社（admin・member・readonly）とほかの会社・会社なしの人で、ログインなし・偽のトークン・ID トークンの形・宛先違いを断る／一覧と読むのは自分の会社のサイトだけ／保存は admin・member（画面の会社 x-laru-cid が無い・違えば 409、古い版は 409）／公開は admin だけで会社の契約（`laruhp_company_plans`）が要る／契約の状態は会社の契約／問い合わせの読む・更新・削除の権限／写真は S3 の会社ごとの場所／通知の端末／所属の変更の知らせのあと前のトークンは 401／会社の削除の知らせのあとその会社のトークンは 401、を確かめる（つなぎ替え 3・4 で、作成・複製・商品・スタンプカード・版の一覧・ステップ配信・メール配信の一時停止・AI・CRM の返信・サイトの会員の削除も足した）

2026-12-15 の結果：larubot 側と決めた値（下）に替え、サイトを会社のものにし、larubot からの知らせを受けるようにして、ふつう・Render 似のどちらも 52 通過／0 失敗（AWS SDK の確かめ 3 つを含む。前の 38 に、決めた値の確かめ 4 つ・会社と権限の確かめ 3 つ・知らせと 6 回目の返事の決まりの確かめ 7 つを足した）。

2026-12-15（2 回目）：HP の API が受けるのを typ=at+jwt のアクセストークンだけにし（1 つ足した）、アプリ用の認証の API の見本を足して（9 つ足した）、ふつう・Render 似のどちらも 62 通過／0 失敗（AWS SDK を含む）。

2026-12-15（3 回目）：会社ごとの契約の表（`laruhp_company_plans`）を足し、HP サービスのつなぎ替えの 1 歩目（アプリが使う API）を本物の Next で確かめた。selftest はふつう・Render 似のどちらも通過（62）、api は 16 通過／0 失敗（ふつう・Render 似）。

2026-12-15（4 回目）：Web のログイン（laru-hp-web）を足した。偽物の larubot に、ログインの画面（/oauth/authorize）・private_key_jwt（HP の公開鍵 /api/laru/jwks で確かめる）・ID トークン・/oauth/logout を足した。api は 16 通過、web は 10 通過（ふつう・Render 似）。

2026-12-15（5 回目）：つなぎ替え 3・4 の API を足した（ステップ配信・メール配信の一時停止・AI〔会社の契約で使え、回数は使う人ごと〕・CRM の返信・サイトの会員の削除〔admin だけ〕など 9 つ）。公開の回数の上限の鍵（`PUBLIC_RATE_LIMIT_SECRET`）も、この置き場所の中で作って渡すようにした。api は 25 通過、web は 10 通過（ふつう・Render 似）。1 回だけ、Next の開発サーバーが途中から一部の URL に 404（HTML）を返したことがある（原因は未確認。流し直すと通った）。

2026-12-15（6 回目）：larubot 側の 8 回目の返事に合わせた。偽物の larubot のアプリの認証の API を返事の形にした（送る項目は返事のとおりだけ・ログインの失敗は 401・ロックは 429 の locked と retry_after・エラーに error_description・再設定は password・削除の説明は deletes／leaves／timing／confirm_word／requires・メールの確認がまだの人は otp_method: email・リカバリーコード）。Web のログインの戻りに iss（RFC 9207）を付け、ログアウトは id_token_hint を確かめる（無い・読めないときは「ログアウトしますか？」で止まる）。HP は戻りの iss が無い・違えば受けない（web に 1 つ足した）。selftest は 2 通りとも通過、api 28・web 11 通過（ふつう・Render 似）。サイトを作る見本（web・seed-app）と同じ DB で check を流すと、RLS の件数の確かめが合わなくなる（check は setup のすぐあとに流す）。

2026-12-15（7 回目）：LARU アカウントの形では、createServiceClient()（lib/supabase/server.ts）が新しい DB の service role を返すようにした（lib/db/laru-service-client.ts。持ち主のメールは profiles から・Supabase にしか無い auth・storage などは分かる言葉で例外）。公開サイト（/hp/<slug>・robots・sitemap・OG 画像・ショップ）と公開の受け口（問い合わせ・会員・予約・商品）が自前で作っていた Supabase の service role も、これに寄せた。api に「公開サイトが見え、問い合わせが新しい DB に入る」を足して 29 通過、web 11 通過（ふつう・Render 似）。

## アプリのコード（HP サービス）とのつながり

- `lib/hp-account`：つなぎ替えの切り替え（`LARUHP_ACCOUNTS=larubot`）と、API の「だれが・どの会社として・どの DB に」（hpContext・siteOwner・権限・会社の契約）
- `lib/laru-auth`：larubot のトークンの確かめと、内部トークンを作る所（`token-bridge.mjs` と同じ決まり）。試験は `tests/laru-auth.test.ts`
- `lib/db/postgrest.ts`：新しい DB への読み書き（送るたびに内部トークンを作り直す）。`LARUHP_PGRST_URL`・`LARUHP_PGRST_JWT_SECRET` で有効になる
- `lib/storage.ts`：画像の置き場所。`LARUHP_STORAGE=s3` で S3 に替わる（既定は今の Supabase）。試験 `tests/storage.test.ts` は、この S3 の代わりを試験の中で動かし、本物の AWS SDK で読み書きする
  - S3 のときの環境変数：`LARUHP_S3_BUCKET`・`LARUHP_S3_REGION`・`LARUHP_S3_ACCESS_KEY_ID`・`LARUHP_S3_SECRET_ACCESS_KEY`・`LARUHP_STORAGE_PUBLIC_BASE_URL`（CDN。未定）。隔離環境に向けるときだけ `LARUHP_S3_ENDPOINT` と `LARUHP_S3_FORCE_PATH_STYLE=1`

## まだ無いもの

- HP サービス（Next の API）のつなぎ替えの残り（Web のログイン・残りの API・画面から Supabase を直接呼んでいる所）。v1 の試験（アプリ・削除・請求・同時に動いたとき）は、つなぎ替えたあとに、この環境に向けて流す。
- larubot 側と決めた値（5 回目の返事・2026-12-15）：iss は `https://larubot.tokyo`（JWKS は `/.well-known/jwks.json`）・aud は `["larubot","laru-hp"]`（HP は `laru-hp` を見る）・sub は UUID v5（名前空間 `9d9abc40-c05f-49df-b5d1-252edc9e8e23`・名前「`user:`＋利用者 ID の 10 進」）・`email_verified`・`cid` と `perm`（admin・member・readonly）・アクセストークン 15 分・更新トークン 30 日（使うたびに入れ替え）・時計のずれ 60 秒・JWKS は Cache-Control に従い、知らない kid の取り直しは 1 分に 1 回まで。`lib/laru-auth` と `token-bridge.mjs` に入れた。偽物の larubot の iss だけは手元のアドレス。
- amr の中身は未確認（偽物は otp）。

## LARU SEO の記事の公開先（会社で 1 つのサイト）

`article-target-check.mjs` は、公開 → 偽物の larubot への登録（会社の ID）→ LARU SEO が付く → larubot の記事の URL から HP の記事のページへ（行ったり来たりしない）→
サイトを替える・非公開・記事を切る・larubot が落ちている・削除・1 日 1 回の合わせ直しまでを通す（決まりは `lib/hp-account/article-target.ts`）。

- HP を `LARUHP_V2_ARTICLES=1` で立てる（`isolated-v2.sh api-start`）。偽物の larubot（`fake-larubot-seo.mjs`）へ登録し、記事を読む。
  公開の住所は、本番と同じ形（`https://hp.test`）になる。ほかの確かめは、この印なしで立てた HP で回す（公開の住所が `http://127.0.0.1:3330` の前提のため）
- 偽物の larubot の試験の口：`POST /__test/seo {cid, seo}`・`{down}`・`GET /__test/seo?cid=`

```
LARUHP_V2_ARTICLES=1 bash tools/isolated/v2/isolated-v2.sh api-start
node tools/isolated/v2/article-target-check.mjs --state <v2 の置き場所>
```

### 記事の本文の出し方（札・記事の部品・上の絵）

`blog-article-check.mjs` は、会社のブログ（`/blog`）の記事のページを、同じ立て方の HP で開いて確かめる（2026-12-23。決まりは `lib/safe-markup.ts`・`lib/article-parts.ts`）。

- 札が文字で出ない（知らない札は外して中身を出す・題と同じ見出しは外す）／記事の部品の class（`laru-…`）が残る／よくある質問は開け閉めできる形・目次／
  本文が絵から始まる記事は上の絵（縮小版）を出さない／部品の見た目（larubot の `laru-article.css` の写し）がページの CSS に入っている
- 偽物の larubot は、`?parts=1` のときだけ class を付けて返す。1 本目は本文が絵から始まり、3 本目（`old-shape`）は直す前の本文の形（題の h1・入れ物の div）
- 顧客サイトの記事のページ（`/hp/<slug>/articles/<記事>`）の同じ決まりは、`article-target-check.mjs` の 2 つ目の確かめに入っている

```
node tools/isolated/v2/blog-article-check.mjs
```

## 問い合わせの欄の「届け方」（site-form-check.mjs・web-form-check.mjs。2026-12-27）

larubot の「Web の返事 13」：問い合わせの節ごとに「メールで受け取る（ふつうのフォーム）」と「LARUbot とつなぐ」を選ぶ。決まりは `lib/contact-items.ts`・`lib/site-form.ts`・`lib/hp-account/site-form-sync.ts`。

- `site-form-check.mjs`：項目を決めて公開 → お客さまが送る → 「問い合わせ」とメール → アプリの画面でつなぐ → 公開 → LARUbot に入る → 戻す。部品が読み込めない・larubot が止まっている・訳したページ・消す、も
- `web-form-check.mjs`：Web の制作スタジオで、項目を足す・つなぐ・完成像・戻す
- 偽物のフォームの口は `fake-larubot-site-forms.mjs`。`LARU_FORM_JS=<本物の form.js の写し>` を付けて偽物の larubot を立てると、本物の部品で見られる
- 全部を止めたいとき（本番も）：`LARUHP_LARU_FORMS=off`。つないだ欄も、HP の欄に戻る

```
LARUHP_V2_FAKE_RESEND=1 ./tools/isolated/v2/isolated-v2.sh api-start
node tools/isolated/v2/site-form-check.mjs
node tools/isolated/v2/web-form-check.mjs
```

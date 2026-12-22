# 今の回帰シナリオ（supabase/*_regression.sql）を、新しい DB で流すための読み替え（build.sh が使う。sed -E）。
# 今のシナリオは「1 人 1 店」の形で書いてあるので、新しい DB では「その人だけの会社（user:<UUID>）の admin」と読む。
# 会社の人どうしで見える・権限の幅（admin・member・readonly）は、95_checks.sql の振る舞いで確かめる。

# 1. auth.users への登録 → profiles への登録（auth.users は新しい DB に無い）
s/insert into auth\.users ?\(id\) values/insert into public.profiles(id) values/g

# 2. 利用者のトークン（sub だけ）→ 内部トークンと同じ形（sub・その人だけの会社・admin）
s/"sub":"([0-9a-f-]{36})"/"sub":"\1","cid":"user:\1","perm":"admin"/g

# 3. サイトを作る：会社を最初に渡す（laruhp_create_site(p_company, p_user, …)）
s/laruhp_create_site\(owner_id,/laruhp_create_site('user:'||owner_id,owner_id,/g
s/laruhp_create_site\(uuid,integer,/laruhp_create_site(text,uuid,integer,/g

# 4. サーバーの関数：持ち主は作った人（p_owner uuid）ではなく会社（p_company text）
s/(laruhp_loyalty_configure|laruhp_loyalty_add_stamp|hp_schedule_configure)\(([a-z_]+),([a-z_]+_id)([,)])/\1(\2,'user:'||\3\4/g
s/laruhp_loyalty_add_stamp\(uuid,uuid\)/laruhp_loyalty_add_stamp(uuid,text)/g
s/laruhp_loyalty_configure\(uuid,uuid,jsonb\)/laruhp_loyalty_configure(uuid,text,jsonb)/g

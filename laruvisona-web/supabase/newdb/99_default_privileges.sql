-- ============================================================================
-- newdb_schema.sql のあとに当てる：これから作る表・関数に付く、既定の権限。
--
-- newdb_schema.sql より前に当てると、表を作った瞬間に 3 つの役割へ全部の権限が付き、
-- dump の中の「絞った権限」（例：authenticated は sites に直接 insert できない）が
-- 広がってしまう。だから最後に当てる。
-- ============================================================================

-- 表：Supabase と同じく 3 つの役割に付け、行の見え方は RLS で決める（今と同じ動き）。
--     anon の分は、HP サービスのつなぎ替えが済んだら外す予定（README の「残っていること」）。
-- 関数：既定では誰も呼べない。呼べる人は newdb_schema.sql の中で 1 つずつ決めている。
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public;

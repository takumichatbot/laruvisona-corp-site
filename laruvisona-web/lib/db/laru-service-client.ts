// LARU アカウントの形（LARUHP_ACCOUNTS=larubot）での「service role のクライアント」（つなぎ替え・2026-12-15）。
//
// LARU アカウントの形では、HP のデータはすべて新しい DB（PostgREST）にあり、Supabase は使わない。
// lib/supabase/server.ts の createServiceClient() は、この形のときここで作ったものを返す（今の形では今までどおり Supabase）。
// .from()・.rpc() は supabase-js と同じ書き方なので、そのまま動く（表と関数は supabase/newdb にすべてある。2026-12-15 に確かめた）。
//
// Supabase にしか無いもの：
//   auth.admin.getUserById(id) … 持ち主へのお知らせのメール宛先を読む所が多いので、profiles（id・email）から答える。
//                                 email は larubot で確かめたメールだけ（laruhp_ensure_profile が入れる）。無ければ null
//   それ以外の auth・storage・channel・functions … 使えない。黙って違う物を返さず、分かる言葉で例外にする
//   （画像の置き場所は lib/storage.ts が S3 に替える。アカウントの作成・削除・パスワードは larubot が行う）
import { serviceDb, type PostgrestConfig } from './postgrest';

export class LaruModeUnsupported extends Error {
  constructor(what: string) {
    super(`laru_mode_unsupported:${what}`);
    this.name = 'LaruModeUnsupported';
  }
}

const UNSUPPORTED = new Set(['storage', 'channel', 'removeChannel', 'removeAllChannels', 'getChannels', 'functions', 'realtime', 'realtimeUrl', 'storageUrl']);

export function laruServiceClient(cfg: PostgrestConfig) {
  const db = serviceDb(cfg);
  const getUserById = async (id: string) => {
    const { data, error } = await db.from('profiles').select('id,email').eq('id', id).maybeSingle();
    if (error) return { data: { user: null }, error };
    const row = data as { id: string; email: string | null } | null;
    return { data: { user: row ? { id: row.id, email: row.email ?? undefined } : null }, error: null };
  };
  const admin = new Proxy({ getUserById }, {
    get(target, prop) {
      if (prop === 'getUserById') return target.getUserById;
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      throw new LaruModeUnsupported(`auth.admin.${String(prop)}`);
    },
  });
  const auth = new Proxy({ admin }, {
    get(target, prop) {
      if (prop === 'admin') return target.admin;
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      throw new LaruModeUnsupported(`auth.${String(prop)}`);
    },
  });
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'auth') return auth;
      if (typeof prop === 'string' && UNSUPPORTED.has(prop)) throw new LaruModeUnsupported(prop);
      return Reflect.get(target, prop, receiver);
    },
  });
}

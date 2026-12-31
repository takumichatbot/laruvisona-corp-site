'use client';
/*
  代理店（エージェンシーのプラン）のブランド：屋号・ロゴ・色（/api/account/brand）。
  管理画面の枠（components/laruhp/AppShell.tsx）と、制作スタジオの始めの画面（components/studio/StudioStart.tsx）が使う。
  タブの中で 1 回だけ読む（エージェンシーの画面で保存したら、laru-brand-changed で読み直す）。読めない・無いときは null（LARU HP のまま）
*/
import { useEffect, useState } from 'react';

export type ShellBrand = { brand_name: string | null; logo_url: string | null; accent: string | null } | null;
let brandRead: Promise<ShellBrand> | null = null;
function readShellBrand(force = false): Promise<ShellBrand> {
  if (!brandRead || force) {
    brandRead = fetch('/api/account/brand', { cache: 'no-store', credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { brand?: ShellBrand } | null) => d?.brand ?? null)
      .catch(() => null);
  }
  return brandRead;
}
export const useShellBrand = (): ShellBrand => useBrand() ?? null;
/** LARU HP の名前が出るもの（使い方のページなど）を出してよいか。代理店のブランドの会社では出さない（読み終わるまでも、出さない） */
export const useLaruNamed = (): boolean => useBrand() === null;

/** undefined：まだ読んでいない */
function useBrand(): ShellBrand | undefined {
  const [brand, setBrand] = useState<ShellBrand | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const load = (force = false) => { void readShellBrand(force).then(b => { if (alive) setBrand(b); }); };
    load();
    const changed = () => load(true);
    window.addEventListener('laru-brand-changed', changed);
    return () => { alive = false; window.removeEventListener('laru-brand-changed', changed); };
  }, []);
  return brand;
}

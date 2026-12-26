'use client';
// LARU アカウントの形の /laruHP の画面：書き換え（同じサイトの /api/ への POST・PUT・PATCH・DELETE）に、
// 画面の会社（X-LARU-CID）を付ける仕組みを、どの画面でも読み込んだときに入れる（lib/hp-account/web-client.ts）。2026-12-17
// セッションは、書き換えるときか、管理画面の枠（AppShell）が読む。公開のページでは読まない
// このタブでクライアントの会社を開いているとき（?laru_co=）は、読む要求にも、その会社を付ける。どの画面の読み込み（useEffect）よりも先に入れるため、useLayoutEffect
import { useLayoutEffect } from 'react';
import { installCompanyOnWrites } from '@/lib/hp-account/web-client';

export default function LaruWebWrites() {
  useLayoutEffect(() => { installCompanyOnWrites(); }, []);
  return null;
}

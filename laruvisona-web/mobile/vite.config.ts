import { defineConfig, loadEnv, type Plugin } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

/*
  同梱画面（Capacitor の webDir = dist）。既存の編集の決まり（lib/studio-schema.ts 等）は、リポジトリの lib をそのまま読む。

  接続先はビルドのときに必ず明示する（2026-11-08・2 回目）。
    --mode debug-local … 手元の隔離環境（http の 127.0.0.1 / localhost / 10.0.2.2 だけ許す）
    --mode release     … https だけ。手元のアドレスは入れられない
  VITE_API_BASE・VITE_SUPABASE_URL・VITE_SUPABASE_ANON_KEY が無ければビルドを止める（どこかの既定＝本番へ黙って向けない）。
  CSP の connect-src は、この 2 つのオリジンだけにする（index.html の __CSP__ を置き換える）。
*/
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '10.0.2.2']);

function originOf(name: string, value: string | undefined, mode: string): string {
  if (!value) throw new Error(`${name} が未設定です（--mode ${mode}）。接続先は明示してください`);
  const u = new URL(value);
  const local = LOCAL_HOSTS.has(u.hostname);
  if (mode === 'release') {
    if (u.protocol !== 'https:' || local) throw new Error(`release では ${name} に https の公開ホストだけを指定できます（${u.origin}）`);
  } else if (mode === 'debug-local') {
    if (!local) throw new Error(`debug-local では ${name} に手元のアドレス（${[...LOCAL_HOSTS].join(' / ')}）だけを指定できます（${u.origin}）`);
  } else {
    throw new Error(`--mode は debug-local か release を指定してください（今：${mode}）`);
  }
  return u.origin;
}

function laruhpTarget(mode: string, env: Record<string, string>): Plugin {
  const api = originOf('VITE_API_BASE', env.VITE_API_BASE, mode);
  const sb = originOf('VITE_SUPABASE_URL', env.VITE_SUPABASE_URL, mode);
  if (!env.VITE_SUPABASE_ANON_KEY) throw new Error('VITE_SUPABASE_ANON_KEY が未設定です');
  // 手元の検証専用の操作口（src/devdriver.ts）。debug-local だけ・手元のアドレスだけ
  // LARU アカウントのログイン（VITE_AUTH_MODE=laru）のときだけ、larubot のオリジンを足す。端末ではネイティブの HTTP で呼ぶので、
  // CSP に入れるのはブラウザ（手元の試験）で動かすときのため
  let larubot = '';
  if (env.VITE_AUTH_MODE === 'laru') larubot = originOf('VITE_LARUBOT_BASE', env.VITE_LARUBOT_BASE, mode);
  else if (env.VITE_AUTH_MODE && env.VITE_AUTH_MODE !== 'supabase') throw new Error(`VITE_AUTH_MODE は supabase か laru です（今：${env.VITE_AUTH_MODE}）`);
  let driver = '';
  if (env.VITE_DEVDRIVER) {
    if (mode !== 'debug-local') throw new Error('VITE_DEVDRIVER は debug-local でだけ使えます');
    driver = originOf('VITE_DEVDRIVER', env.VITE_DEVDRIVER, mode);
  }
  const csp = [
    "default-src 'self'",
    `img-src 'self' data: blob: https: ${sb}`,
    `connect-src 'self' blob: ${api} ${sb}${larubot ? ' ' + larubot : ''}${driver ? ' ' + driver : ''}`,
    "style-src 'self' 'unsafe-inline' https:",
    "font-src 'self' data: https:",
    "script-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
  let sha = '';
  try { sha = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* 無ければ空 */ }
  return {
    name: 'laruhp-target',
    transformIndexHtml(html) {
      if (!html.includes('__CSP__')) throw new Error('index.html に __CSP__ がありません');
      return html.replace('__CSP__', csp);
    },
    closeBundle() {
      fs.writeFileSync(path.resolve(__dirname, 'dist/build-info.json'), JSON.stringify({ target: mode, apiOrigin: api, supabaseOrigin: sb, authMode: larubot ? 'laru' : 'supabase', larubotOrigin: larubot || null, devDriver: driver || null, gitSha: sha, builtAt: new Date().toISOString() }, null, 2));
    },
  };
}

/**
 * 文字の大きさ（src/text-size.ts）：style.css の px の文字の大きさに、率（--text-k）を掛ける。
 * iOS の -webkit-text-size-adjust は、親の大きさを受け継ぐ文字（ボタンなど）に 2 回掛かって大きくなりすぎる（2026-12-23 にシミュレーターで確認）ので、使わない。
 * 1 つずつ書くと、足した所で忘れるので、組み立てのときにまとめて置き換える。em・受け継ぐ文字は、親の大きさについてくる
 */
export function scaleText(css: string): string {
  const k = (n: string) => `calc(${n}px * var(--text-k, 1))`;
  return css.replace(/font-size:\s*([\d.]+)px/g, (_m, n: string) => `font-size: ${k(n)}`)
    .replace(/(font:\s*(?:[a-z\d]+\s+)*)([\d.]+)px(?=\s*\/)/g, (_m, head: string, n: string) => `${head}${k(n)}`);
}
const textScalePlugin = (): Plugin => ({ name: 'laruhp-text-scale', enforce: 'pre', transform(code, id) { return id.endsWith('/src/style.css') ? { code: scaleText(code), map: null } : null; } });

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, __dirname, 'VITE_'), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('VITE_'))) } as Record<string, string>;
  return {
    root: __dirname,
    base: './',
    resolve: { alias: { '@': path.resolve(__dirname, '..') } },
    plugins: [textScalePlugin(), ...(command === 'build' ? [laruhpTarget(mode, env)] : [])],
    // Android の通知の登録は、Firebase の設定（android/app/google-services.json）を入れてビルドしたときだけ行う（2026-12-02。無いと登録で落ちることがある）
    define: { 'import.meta.env.VITE_ANDROID_FCM': JSON.stringify(fs.existsSync(path.resolve(__dirname, 'android/app/google-services.json')) ? '1' : '') },
    server: { port: 5173, strictPort: true, host: '127.0.0.1' },
    build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
  };
});

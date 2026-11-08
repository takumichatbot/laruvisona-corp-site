import { defineConfig } from 'vite';
import path from 'node:path';

// 同梱画面（Capacitor の webDir = dist）。既存の編集の決まり（lib/studio-schema.ts 等）は、リポジトリの lib をそのまま読む。
export default defineConfig({
  root: __dirname,
  base: './',
  resolve: { alias: { '@': path.resolve(__dirname, '..') } },
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
});

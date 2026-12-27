// 開発サーバー（next dev）は、開いた画面・API の分だけ記憶を使い続ける。画面が増えて、長い確かめの途中で落ちるようになったので、
// 確かめと確かめのあいだに見て、使いすぎていたら立て直す（2026-12-28）。立てたときと同じ LARUHP_V2_* で立て直す（isolated-v2.sh が next.env に控える）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIMIT_MB = Number(process.env.LARUHP_V2_NEXT_MB || 3200);
/** いちばん記憶を使っている next-server（MB）。Linux だけ（/proc が無ければ 0＝何もしない） */
export function nextMemory() {
  let max = 0;
  let pids = []; try { pids = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)); } catch { return 0; }
  for (const pid of pids) {
    try {
      const s = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      if (/^Name:\s*(next-server|node)/m.test(s) && /next-server/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'))) max = Math.max(max, Number(/^VmRSS:\s*(\d+)/m.exec(s)?.[1] ?? 0) / 1024);
    } catch { /* 終わったプロセス */ }
  }
  return Math.round(max);
}
export async function roomy(state, { limit = LIMIT_MB } = {}) {
  const mb = nextMemory();
  if (mb < limit) return false;
  let kept = {}; try { kept = Object.fromEntries(fs.readFileSync(path.join(state, 'next.env'), 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])); } catch { return false; }
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LARUHP_V2_'))), ...kept, LARUHP_ISOLATED_V2_STATE: state };
  const run = (what) => spawnSync('setsid', ['bash', path.join(HERE, 'isolated-v2.sh'), what], { env, stdio: 'ignore', timeout: 180000 });
  run('api-stop'); run('api-start');
  // 前のサーバーとつながったままの線を、ここで使い切る（残っていると、次の 1 回が fetch failed になる）
  const port = kept.LARUHP_V2_API_PORT || process.env.LARUHP_V2_API_PORT || 3330;
  for (let i = 0; i < 3; i++) await Promise.allSettled(Array.from({ length: 12 }, () => fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.text())));
  console.log(`（開発サーバーが ${mb}MB まで増えたので、立て直しました）`);
  return true;
}

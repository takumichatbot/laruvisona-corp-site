// 試験だけの証明書の 3 段（根・中間・葉。Apple のものではない）を、試験のたびに作って捨てる。2026-12-16
//
// - App Store の署名つきの取引・通知と同じ形（x5c の 3 段・Apple の拡張の OID）を手元で作るためのもの
//   中間：1.2.840.113635.100.6.2.1／葉：1.2.840.113635.100.6.11.1（@apple/app-store-server-library が確かめる OID）
// - 鍵はリポジトリに置かない（*.pem は .gitignore で止めている）。一時フォルダで作り、読んだらフォルダごと消す
// - openssl が無い環境では null を返す（呼ぶ側は試験を飛ばす）。macOS の LibreSSL でも動く書き方にしてある
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type TestChain = { root: string; inter: string; leaf: string; leafKey: string };

const CONFIG = '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=LARU TEST\n';
const EXT = {
  root: 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n',
  inter: 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n1.2.840.113635.100.6.2.1=ASN1:NULL\n',
  leaf: 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n1.2.840.113635.100.6.11.1=ASN1:NULL\n',
};

export function makeTestChain(): TestChain | null {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laru-store-chain-'));
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  const file = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
  try {
    fs.writeFileSync(path.join(dir, 'req.cnf'), CONFIG);
    for (const [name, ext] of Object.entries(EXT)) {
      fs.writeFileSync(path.join(dir, `${name}.ext`), ext);
      run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}-key.pem`);
    }
    const csr = (name: string, cn: string) =>
      run('req', '-new', '-config', 'req.cnf', '-key', `${name}-key.pem`, '-subj', `/CN=${cn}`, '-out', `${name}.csr`);
    csr('root', 'LARU TEST Root (not Apple)');
    run('x509', '-req', '-in', 'root.csr', '-signkey', 'root-key.pem', '-days', '3650', '-sha256', '-extfile', 'root.ext', '-out', 'root.pem');
    csr('inter', 'LARU TEST Intermediate (not Apple)');
    run('x509', '-req', '-in', 'inter.csr', '-CA', 'root.pem', '-CAkey', 'root-key.pem', '-set_serial', '2', '-days', '3650', '-sha256', '-extfile', 'inter.ext', '-out', 'inter.pem');
    csr('leaf', 'LARU TEST Leaf (not Apple)');
    run('x509', '-req', '-in', 'leaf.csr', '-CA', 'inter.pem', '-CAkey', 'inter-key.pem', '-set_serial', '3', '-days', '3650', '-sha256', '-extfile', 'leaf.ext', '-out', 'leaf.pem');
    return { root: file('root.pem'), inter: file('inter.pem'), leaf: file('leaf.pem'), leafKey: file('leaf-key.pem') };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

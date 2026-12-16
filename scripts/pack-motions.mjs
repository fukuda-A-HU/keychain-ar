// VRoid Project の VRMA（VRMA_01.vrma 〜 VRMA_07.vrma）を、サイトで配る独自の形（web/motions/m01.bin 〜）にする。
// 規約で「取り出せる状態での二次配布」が禁止なので、.vrma のままは置かない（元のファイルはリポジトリに入れない）。
// 使い方: node scripts/pack-motions.mjs <VRMA が入ったフォルダ>
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

const src = process.argv[2];
if (!src) { console.error('使い方: node scripts/pack-motions.mjs <フォルダ>'); process.exit(1); }
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'motions');
mkdirSync(out, { recursive: true });

function mix(bytes, seed) {
  let x = seed >>> 0 || 1;
  for (let i = 0; i < bytes.length; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    bytes[i] ^= x & 0xff;
  }
  return bytes;
}

let n = 0;
for (const f of readdirSync(src)) {
  const m = /^VRMA_(\d\d)\.vrma$/i.exec(f);
  if (!m) continue;
  const glb = readFileSync(join(src, f));
  if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error('glb ではありません: ' + f);
  const seed = randomBytes(4).readUInt32LE(0) || 1;
  const body = mix(new Uint8Array(deflateRawSync(glb, { level: 9 })), seed);
  const head = Buffer.alloc(8);
  head.write('KHM1', 0, 'ascii');
  head.writeUInt32LE(seed, 4);
  writeFileSync(join(out, 'm' + m[1] + '.bin'), Buffer.concat([head, Buffer.from(body)]));
  console.log(f, '→ m' + m[1] + '.bin');
  n++;
}
if (n !== 7) console.warn('7つのはずが ' + n + ' 個でした');

// web/ を site/ にコピーし、使うライブラリを site/vendor/ に入れる（CDN を使わない）
// 使い方: npm ci && npm run build
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'site');
const nm = join(root, 'node_modules');

rmSync(out, { recursive: true, force: true });
cpSync(join(root, 'web'), out, { recursive: true });

const vendor = [
  ['three/build/three.module.js', 'three/three.module.js'],
  ['three/examples/jsm/loaders/GLTFLoader.js', 'three/addons/loaders/GLTFLoader.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'three/addons/utils/BufferGeometryUtils.js'],
  ['three/examples/jsm/utils/SkeletonUtils.js', 'three/addons/utils/SkeletonUtils.js'],
  ['three/examples/jsm/controls/OrbitControls.js', 'three/addons/controls/OrbitControls.js'],
  ['three/examples/jsm/renderers/CSS3DRenderer.js', 'three/addons/renderers/CSS3DRenderer.js'],
  ['three/LICENSE', 'three/LICENSE'],
  ['@pixiv/three-vrm/lib/three-vrm.module.min.js', 'three-vrm/three-vrm.module.min.js'],
  ['@pixiv/three-vrm/LICENSE', 'three-vrm/LICENSE'],
  ['@pixiv/three-vrm-animation/lib/three-vrm-animation.module.min.js', 'three-vrm-animation/three-vrm-animation.module.min.js'],
  ['@pixiv/three-vrm-animation/LICENSE', 'three-vrm-animation/LICENSE'],
  ['mind-ar/dist/mindar-image-three.prod.js', 'mind-ar/mindar-image-three.prod.js'],
  ['mind-ar/dist/mindar-image.prod.js', 'mind-ar/mindar-image.prod.js'],
  ['mind-ar/dist/controller-mGt1s8dJ.js', 'mind-ar/controller-mGt1s8dJ.js'],
  ['mind-ar/dist/ui-fBadYuor.js', 'mind-ar/ui-fBadYuor.js'],
  ['mind-ar/LICENSE', 'mind-ar/LICENSE'],
  ['qrcode-generator/dist/qrcode.mjs', 'qrcode/qrcode.mjs'],
  ['qrcode-generator/LICENSE', 'qrcode/LICENSE'],
  // 8th Wall エンジン（配布されたファイルをそのまま置く。改変は禁止。顔の追跡は使わないので入れない）
  ['@8thwall/engine-binary/dist/xr.js', '8thwall/xr.js'],
  ['@8thwall/engine-binary/dist/xr-slam.js', '8thwall/xr-slam.js'],
  ['@8thwall/engine-binary/dist/resources', '8thwall/resources'],
  ['@8thwall/engine-binary/dist/LICENSE', '8thwall/LICENSE'],
  ['@8thwall/engine-binary/dist/LICENSE', '8thwall/LICENSE.txt'], // ブラウザで開けるように
];
for (const [from, to] of vendor) {
  const src = join(nm, from);
  if (!existsSync(src)) {
    if (from.endsWith('LICENSE') && !from.startsWith('@8thwall/')) continue;
    throw new Error('見つかりません: ' + src + '（npm ci を先に実行してください）');
  }
  const dst = join(out, 'vendor', to);
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, { recursive: true });
}

console.log('site/ を作りました');

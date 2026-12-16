// キーホルダーの表・裏の画像から 8th Wall の画像ターゲットを作る（ブラウザの中で作る。作ったものは端末に保存して使い回す）
// 8th Wall の画像ターゲットは「縦横 3:4 に切り抜き、高さ 640 の白黒画像にしたもの」と、その情報（JSON）でできている。
import { idbGet, idbSet } from './store.js';

const W = 480, H = 640;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像を読み込めませんでした'));
    img.src = src;
  });
}

// 真ん中を 3:4 で切り抜いて 480x640 の白黒 JPEG（data URL）にする
function luminance(img) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  let sw = iw, sh = Math.round(iw * H / W);
  if (sh > ih) { sh = ih; sw = Math.round(ih * W / H); }
  const sx = Math.round((iw - sw) / 2), sy = Math.round((ih - sh) / 2);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H);
  const a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    const y = Math.round(0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]);
    a[i] = a[i + 1] = a[i + 2] = y;
  }
  g.putImageData(d, 0, 0);
  return c.toDataURL('image/jpeg', 0.92);
}

export const targetName = (i) => 'kh' + i;

/**
 * images: [{ keychainId, side, url }]（デモモードは dataUrl）。返り値は XR8.XrController.configure の imageTargetData。
 * ターゲットの名前は images の並び順で kh0, kh1, ...
 */
export async function xrTargets(images, markerKey) {
  const out = [];
  for (let i = 0; i < images.length; i++) {
    const key = 'xr_' + markerKey + '_' + i;
    let lum = await idbGet(key);
    if (!lum) {
      lum = luminance(await loadImage(images[i].url || images[i].dataUrl));
      await idbSet(key, lum);
    }
    out.push({
      type: 'PLANAR',
      name: targetName(i),
      imagePath: lum,
      metadata: null,
      properties: { top: 0, left: 0, width: W, height: H, isRotated: false, originalWidth: W, originalHeight: H },
    });
  }
  return out;
}

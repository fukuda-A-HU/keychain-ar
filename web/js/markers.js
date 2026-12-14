// キーホルダーの表・裏の画像から MindAR のマーカー（.mind）を作る。作ったものは端末に保存して次から使い回す
import { Compiler } from '../vendor/mind-ar/mindar-image.prod.js';
import { idbGet, idbSet } from './store.js';

const MAX_SIDE = 800; // 大きすぎる画像は縮めてから作る（スマホでの時間を短くする）

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像を読み込めませんでした'));
    img.src = src;
  });
}

async function shrink(img) {
  const s = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  if (s === 1) return img;
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return loadImage(c.toDataURL('image/png'));
}

/**
 * images: [{ keychainId, side, url }]（デモモードは dataUrl）。返り値は MindAR に渡す URL（blob:）。
 * マーカーの番号は images の並び順（0, 1, ...）
 */
export async function markerUrl(images, markerKey, onProgress = () => {}) {
  const key = 'mind_' + markerKey;
  let buf = await idbGet(key);
  if (!buf) {
    const imgs = [];
    for (const m of images) imgs.push(await shrink(await loadImage(m.url || m.dataUrl)));
    const compiler = new Compiler();
    await compiler.compileImageTargets(imgs, (p) => onProgress(Math.min(1, p / 100)));
    buf = await compiler.exportData();
    await idbSet(key, buf);
  }
  onProgress(1);
  return URL.createObjectURL(new Blob([buf]));
}

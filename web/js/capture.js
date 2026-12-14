// 写真から ARの目印（キーホルダーの表・裏）を作る：撮る → 四隅を自動で探す → 丸を動かして直す → まっすぐに直す
// プロフィール画像の正方形の切り抜きもここ
import { CONFIG } from './config.js';

const WORK_SIDE = 1600; // 撮った写真はこの大きさまで縮めて扱う

/** 写真を選ぶ（スマホではカメラが開く）。選ばれなければ null */
export function pickPhoto({ camera = true } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (camera) input.setAttribute('capture', 'environment');
    input.style.display = 'none';
    let done = false;
    const finish = (f) => { if (!done) { done = true; input.remove(); resolve(f); } };
    input.addEventListener('change', () => finish(input.files && input.files[0] || null));
    input.addEventListener('cancel', () => finish(null));
    document.body.append(input);
    input.click();
  });
}

/** ファイルを canvas に読み込む（向きは写真の情報どおり、長い辺は WORK_SIDE まで） */
export async function fileToCanvas(file, maxSide = WORK_SIDE) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    throw new Error('写真を読み込めませんでした。別の写真でお試しください');
  }
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

// ───────────── 四隅を探す ─────────────

/**
 * 背景（写真のふち）と色が違う部分をキーホルダーとみなし、その四隅を返す。
 * 返り値は [左上, 右上, 右下, 左下]（canvas の座標）。見つからなければ内側の四角
 */
export function detectCorners(canvas) {
  const W = canvas.width, H = canvas.height;
  const s = Math.min(1, 240 / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;

  // ふちの色（明るさで並べた真ん中）を背景とする
  const border = [];
  const push = (x, y) => { const i = (y * w + x) * 4; border.push([px[i], px[i + 1], px[i + 2]]); };
  for (let x = 0; x < w; x += 2) { push(x, 0); push(x, 1); push(x, h - 1); push(x, h - 2); }
  for (let y = 0; y < h; y += 2) { push(0, y); push(1, y); push(w - 1, y); push(w - 2, y); }
  const med = (k) => border.map((p) => p[k]).sort((a, b) => a - b)[border.length >> 1];
  const bg = [med(0), med(1), med(2)];
  // 背景のばらつきから、しきい値を決める
  const dist = (r, gg, b) => Math.abs(r - bg[0]) + Math.abs(gg - bg[1]) + Math.abs(b - bg[2]);
  const bd = border.map((p) => dist(p[0], p[1], p[2])).sort((a, b) => a - b);
  const th = Math.max(45, bd[Math.floor(bd.length * 0.9)] * 1.5);

  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (dist(px[i], px[i + 1], px[i + 2]) > th) mask[y * w + x] = 1;
  }
  // まわりの点もそうであるものだけ残す（ノイズを消す）
  const keep = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!mask[y * w + x]) continue;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += mask[(y + dy) * w + x + dx];
    if (n >= 7) keep[y * w + x] = 1;
  }
  // いちばん大きなかたまりだけにする
  const label = new Int32Array(w * h);
  let best = 0, bestSize = 0, cur = 0;
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!keep[i] || label[i]) continue;
    cur++;
    let size = 0;
    stack.push(i);
    label[i] = cur;
    while (stack.length) {
      const j = stack.pop();
      size++;
      const x = j % w, y = (j / w) | 0;
      const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const k of nb) if (k >= 0 && keep[k] && !label[k]) { label[k] = cur; stack.push(k); }
    }
    if (size > bestSize) { bestSize = size; best = cur; }
  }
  const area = bestSize / (w * h);
  if (!best || area < 0.08 || area > 0.97) return fallbackCorners(W, H);

  // 四隅：x+y が最小・最大、x−y が最大・最小の点
  let tl = null, tr = null, br = null, bl = null;
  let a1 = Infinity, a2 = -Infinity, a3 = -Infinity, a4 = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (label[y * w + x] !== best) continue;
    const sum = x + y, diff = x - y;
    if (sum < a1) { a1 = sum; tl = [x, y]; }
    if (sum > a2) { a2 = sum; br = [x, y]; }
    if (diff > a3) { a3 = diff; tr = [x, y]; }
    if (diff < a4) { a4 = diff; bl = [x, y]; }
  }
  let pts = [tl, tr, br, bl].map(([x, y]) => [(x + 0.5) / s, (y + 0.5) / s]);
  // 縮小とノイズ消しで 1 点ぶん内側に寄るので、中心から外へ少し広げる
  const cx = pts.reduce((a, p) => a + p[0], 0) / 4, cy = pts.reduce((a, p) => a + p[1], 0) / 4;
  const grow = 1.5 * Math.SQRT2 / s;
  pts = pts.map(([x, y]) => {
    const d = Math.hypot(x - cx, y - cy) || 1;
    return [Math.min(W, Math.max(0, x + (x - cx) / d * grow)), Math.min(H, Math.max(0, y + (y - cy) / d * grow))];
  });
  return portrait(pts);
}

function fallbackCorners(W, H) {
  // 3:4 の枠を真ん中に
  let h = H * 0.8, w = h * 0.75;
  if (w > W * 0.8) { w = W * 0.8; h = w / 0.75; }
  const x = (W - w) / 2, y = (H - h) / 2;
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** 横長に写っていたら、縦長になるよう角の順番を回す */
function portrait(pts) {
  const wd = (len(pts[0], pts[1]) + len(pts[3], pts[2])) / 2;
  const ht = (len(pts[0], pts[3]) + len(pts[1], pts[2])) / 2;
  return wd > ht * 1.1 ? rotateCorners(pts) : pts;
}

/** 仕上がりを 90° 回す（角の順番を 1 つずらす） */
export const rotateCorners = (pts) => [pts[3], pts[0], pts[1], pts[2]];

// ───────────── まっすぐに直す ─────────────

/** 出来上がりの四角 (0,0)-(W,H) から写真の四角へ移す変換（3×3、h33=1）を解く */
function homography(src, W, H) {
  const dst = [[0, 0], [W, 0], [W, H], [0, H]];
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i], [x, y] = src[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  // ガウスの消去法
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return b.map((v, i) => v / A[i][i]);
}

/** 四隅で囲んだ部分を、縦長の四角（ARの目印の大きさ）にまっすぐ直した canvas */
export function warp(canvas, corners, W = CONFIG.MARKER_W, H = CONFIG.MARKER_H) {
  const [a, b2, c, d, e, f, g, h] = homography(corners, W, H);
  const sw = canvas.width, sh = canvas.height;
  const src = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const og = out.getContext('2d');
  const img = og.createImageData(W, H);
  const o = img.data;
  for (let v = 0; v < H; v++) {
    for (let u = 0; u < W; u++) {
      const uu = u + 0.5, vv = v + 0.5;
      const z = g * uu + h * vv + 1;
      let x = (a * uu + b2 * vv + c) / z - 0.5;
      let y = (d * uu + e * vv + f) / z - 0.5;
      x = Math.min(sw - 1.001, Math.max(0, x));
      y = Math.min(sh - 1.001, Math.max(0, y));
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const k = (v * W + u) * 4;
      for (let ch = 0; ch < 3; ch++) {
        o[k + ch] = (src[i00 + ch] * (1 - fx) + src[i10 + ch] * fx) * (1 - fy) + (src[i01 + ch] * (1 - fx) + src[i11 + ch] * fx) * fy;
      }
      o[k + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  return out;
}

// ───────────── 四隅を動かす画面 ─────────────

/**
 * stage（position:relative の要素）に写真と 4 つの丸を出す。丸はドラッグで動かせる。
 * 返り値: { corners(), rotate(), onChange }
 */
export function cornerEditor(stage, canvas, initial) {
  stage.replaceChildren();
  const view = document.createElement('canvas');
  view.className = 'corner-photo';
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('class', 'corner-svg');
  const poly = document.createElementNS(svgNs, 'polygon');
  svg.append(poly);
  stage.append(view, svg);
  let pts = initial.map((p) => p.slice());
  let scale = 1, ox = 0, oy = 0;
  const handles = pts.map((_, i) => {
    const hd = document.createElement('button');
    hd.type = 'button';
    hd.className = 'corner-handle';
    hd.setAttribute('aria-label', ['左上', '右上', '右下', '左下'][i] + 'の角');
    stage.append(hd);
    let drag = null;
    hd.addEventListener('pointerdown', (e) => {
      hd.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, p: pts[i].slice() };
      e.preventDefault();
    });
    hd.addEventListener('pointermove', (e) => {
      if (!drag) return;
      pts[i] = [
        Math.min(canvas.width, Math.max(0, drag.p[0] + (e.clientX - drag.x) / scale)),
        Math.min(canvas.height, Math.max(0, drag.p[1] + (e.clientY - drag.y) / scale)),
      ];
      draw();
    });
    const end = () => { if (drag) { drag = null; api.onChange(); } };
    hd.addEventListener('pointerup', end);
    hd.addEventListener('pointercancel', end);
    return hd;
  });

  function layout() {
    const W = stage.clientWidth, H = stage.clientHeight;
    scale = Math.min(W / canvas.width, H / canvas.height);
    const dw = canvas.width * scale, dh = canvas.height * scale;
    ox = (W - dw) / 2; oy = (H - dh) / 2;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    view.width = Math.round(dw * dpr); view.height = Math.round(dh * dpr);
    Object.assign(view.style, { left: ox + 'px', top: oy + 'px', width: dw + 'px', height: dh + 'px' });
    view.getContext('2d').drawImage(canvas, 0, 0, view.width, view.height);
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    draw();
  }
  function draw() {
    const sc = pts.map(([x, y]) => [ox + x * scale, oy + y * scale]);
    poly.setAttribute('points', sc.map((p) => p.join(',')).join(' '));
    sc.forEach(([x, y], i) => { handles[i].style.left = x + 'px'; handles[i].style.top = y + 'px'; });
    handles.forEach((hd, i) => hd.classList.toggle('first', i === 0));
  }
  const ro = new ResizeObserver(layout);
  ro.observe(stage);
  layout();
  const api = {
    corners: () => pts.map((p) => p.slice()),
    rotate: () => { pts = rotateCorners(pts); draw(); api.onChange(); },
    onChange: () => {},
    dispose: () => ro.disconnect(),
  };
  return api;
}

// ───────────── 正方形の切り抜き（プロフィール画像） ─────────────

/** stage に正方形の枠を出し、ドラッグで位置、スライダーで大きさを決める。result() で正方形の canvas */
export function squareCropper(stage, canvas, zoomInput) {
  stage.replaceChildren();
  const view = document.createElement('canvas');
  view.className = 'square-view';
  stage.append(view);
  const base = Math.max(canvas.width, canvas.height) ? Math.min(canvas.width, canvas.height) : 1;
  let zoom = 1;
  let cx = canvas.width / 2, cy = canvas.height / 2;
  const side = () => base / zoom; // 写真の上での切り抜く一辺
  const clamp = () => {
    const s = side() / 2;
    cx = Math.min(canvas.width - s, Math.max(s, cx));
    cy = Math.min(canvas.height - s, Math.max(s, cy));
  };
  function draw() {
    const S = stage.clientWidth;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    view.width = view.height = Math.round(S * dpr);
    view.style.width = view.style.height = S + 'px';
    const s = side();
    view.getContext('2d').drawImage(canvas, cx - s / 2, cy - s / 2, s, s, 0, 0, view.width, view.height);
  }
  let drag = null;
  view.addEventListener('pointerdown', (e) => { view.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, cx, cy }; });
  view.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const k = side() / stage.clientWidth;
    cx = drag.cx - (e.clientX - drag.x) * k;
    cy = drag.cy - (e.clientY - drag.y) * k;
    clamp(); draw();
  });
  view.addEventListener('pointerup', () => { drag = null; });
  view.addEventListener('pointercancel', () => { drag = null; });
  if (zoomInput) {
    zoomInput.value = '1';
    zoomInput.oninput = () => { zoom = Number(zoomInput.value) || 1; clamp(); draw(); };
  }
  const ro = new ResizeObserver(draw);
  ro.observe(stage);
  draw();
  return {
    result(size = CONFIG.THUMB_SIZE) {
      const out = document.createElement('canvas');
      out.width = out.height = Math.min(size, Math.round(side()));
      const s = side();
      out.getContext('2d').drawImage(canvas, cx - s / 2, cy - s / 2, s, s, 0, 0, out.width, out.height);
      return out;
    },
    dispose: () => ro.disconnect(),
  };
}

/** canvas を JPEG の data URL に */
export const toJpeg = (canvas, q = 0.88) => canvas.toDataURL('image/jpeg', q);

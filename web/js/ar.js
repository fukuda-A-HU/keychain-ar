// WebAR：キーホルダーの表・裏の絵をカメラで見つけたら、その上にキャラを出す（three-vrm）
// エンジンは 8th Wall（絵で置いたあと、まわりの空間で位置を保つ）。使えないときは MindAR（絵だけで追う）に切り替える。
// ?engine=mindar で MindAR、?engine=8thwall で 8th Wall に固定（切り替えない）
import * as THREE from 'three';
import { api } from './api.js';
import { CONFIG } from './config.js';
import { loadVrm, idle, tPoseSize } from './vrm.js';
import { loadMotions } from './vrm-motion.js';
import { makeScenes, SCENES } from './ar-scenes.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const k = params.get('k') || '';
const forced = params.get('engine');
const msg = (t) => { $('msg').textContent = t; $('msg').classList.toggle('hidden', !t); };
$('back').href = '/?k=' + encodeURIComponent(k) + '&setup=1';

const XR_SRC = './vendor/8thwall/xr.js';
const XR_TIMEOUT = 20000;

// 背景の選択（ボタンで切り替え。キャラを出し直しても選んだものを使う）
const sceneSel = { key: 'e', stage: null }; // 最初は白いスタジオ
// 調べるための切り替え（URL に付ける）。bg=0 は背景の仕組みを丸ごと使わない、dbg=1 は画面の左上に様子を出す
const NO_BG = params.get('bg') === '0';
const DBG = params.get('dbg') === '1';
// 調べるため：背景の仕組みの一部だけを外す（例 &bgx=light,mirror）。light 色つきの光 / mirror 床の映り込み（鏡） /
// fx 背景の絵 / warm 始めの準備 / chips 背景のボタン
const BGX = new Set((params.get('bgx') || '').split(',').filter(Boolean));

// キャラと揺れもの（髪・スカートなど）の準備。どちらのエンジンでも同じものを使う
function makeStage(scene, vrm, motions, camera) {
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8877aa, 1.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.5, 1, 2);
  scene.add(sun);

  // マーカーの横幅を 1 として、絵の奥に凹み（箱）を作り、その中にキャラを立たせる。
  // マーカーの面は XY、Z がカードから手前に出る向き。箱は -Z（絵の裏側）へ伸ばす。
  // キャラの上(+Y)は絵の上、顔は手前(+Z)を向く
  const R = CONFIG.AR_RECESS;
  const iw = 1 - 2 * R.BORDER;
  const ih = CONFIG.MARKER_H / CONFIG.MARKER_W - 2 * R.BORDER;
  const D = R.DEPTH;
  const recess = makeRecess(iw, ih, D);

  // T ポーズで窓の内側に収まる大きさにして、足を箱の床に置く
  const t = tPoseSize(vrm);
  const k = Math.min(iw * R.FIT_W / t.w, ih * R.FIT_H / t.h);
  const holder = new THREE.Group();
  vrm.scene.scale.setScalar(k);
  vrm.scene.position.set(0, -ih / 2 - t.minY * k, 0);
  holder.position.set(0, 0, -D * 0.5);
  holder.add(vrm.scene);
  recess.shadow.position.set(0, -ih / 2 + 0.002, -D * 0.5);
  recess.shadow.scale.setScalar(Math.min(iw * 0.4, t.w * k * 0.3));

  // キャラはマーカーに直接つけず、マーカーの位置を滑らかに追いかける root につける（細かい揺れを抑える）
  const root = new THREE.Group();
  root.visible = false;
  root.add(recess.group);
  root.add(holder);
  scene.add(root);

  // 背景（白いスタジオ・雪の夜など）。'box' はいつもの箱
  const scenes = NO_BG
    ? { group: new THREE.Group(), choose() {}, tick() {} }
    : makeScenes({ camera, figW: t.w * k * 0.75, hemi, sun, skip: BGX });
  root.add(scenes.group);
  function setScene(key) {
    const box = key === 'box';
    recess.walls.visible = box;
    recess.shadow.visible = box;
    scenes.choose(key);
  }
  setScene(sceneSel.key);

  // 揺れものを AR の世界の大きさに合わせる（戻る力・重力・当たり判定は世界の単位で効くため）。
  // 計算はキャラ（holder）基準の空間で行い、カードの動きで揺れものが振られないようにする。
  const springs = vrm.springBoneManager;
  const jointBase = new Map();
  const colliderBase = new Map();
  if (springs) {
    springs.joints.forEach((j) => jointBase.set(j, {
      stiffness: j.settings.stiffness, gravityPower: j.settings.gravityPower,
      hitRadius: j.settings.hitRadius, gravityDir: j.settings.gravityDir.clone(),
    }));
    springs.colliders.forEach((c) => { if (typeof c.shape.radius === 'number') colliderBase.set(c, c.shape.radius); });
  }
  const _s = new THREE.Vector3(), _hq = new THREE.Quaternion();
  let springScale = 0;
  function fitSprings() {
    if (!springs) return;
    const ws = vrm.scene.getWorldScale(_s).x;
    if (Math.abs(ws - springScale) > springScale * 0.02) {
      springScale = ws;
      jointBase.forEach((b, j) => {
        j.settings.stiffness = b.stiffness * ws;
        j.settings.gravityPower = b.gravityPower * ws;
        j.settings.hitRadius = b.hitRadius * ws;
        if (j.center !== holder) j.center = holder;
      });
      colliderBase.forEach((r, c) => { c.shape.radius = r * ws; });
    }
    // 重力はキャラの足の向き（絵の下側。カメラの下ではなくキャラの下）
    holder.getWorldQuaternion(_hq);
    jointBase.forEach((b, j) => { j.settings.gravityDir.copy(b.gravityDir).applyQuaternion(_hq).normalize(); });
  }

  const clock = new THREE.Clock();
  let snap = true;
  let fresh = true; // 置き直した直後（公式モーションをあいさつから始める）
  return {
    // 次のフレームでマーカーの位置へ一気に合わせる（見つけた直後・別の面に切り替わったとき）
    snapNext() { snap = true; },
    // pose = { p, q, s }（s はマーカーの横幅を 1 とした大きさ）。null ならキャラは動かさない
    step(pose) {
      const dt = Math.min(clock.getDelta(), 1 / 30);
      if (!pose) return;
      if (snap) {
        root.position.copy(pose.p); root.quaternion.copy(pose.q); root.scale.copy(pose.s);
      } else {
        const a = 1 - Math.exp(-dt * 10);
        root.position.lerp(pose.p, a); root.quaternion.slerp(pose.q, a); root.scale.lerp(pose.s, a);
      }
      root.visible = true;
      root.updateMatrixWorld(true);
      fitSprings();
      if (motions) {
        if (fresh) { motions.start(); fresh = false; } else motions.update(dt);
        blink(vrm, clock.elapsedTime);
      } else {
        idle(vrm, clock.elapsedTime);
      }
      if (snap) {
        // 見つけた直後は揺れものを今の姿勢から始める（前の位置から引っぱられないように）
        vrm.update(0);
        springs?.reset();
        snap = false;
      } else {
        vrm.update(dt);
      }
      scenes.tick(clock.elapsedTime);
    },
    setScene,
    hide() { root.visible = false; snap = true; fresh = true; },
    // 背景を切り替えた瞬間に、絵の準備（シェーダーの組み立て・画像の読み込み）で数百ミリ秒止まると、
    // カメラの映像の取り込みが止まったまま戻らないことがある。そこで始めに全部の背景をまとめて準備しておく
    async warm(renderer, camera) {
      const was = root.visible;
      root.visible = true;
      recess.walls.visible = recess.shadow.visible = true;
      scenes.useRenderer?.(renderer);
      scenes.showAll();
      if (BGX.has('warm')) { setScene(sceneSel.key); return; }
      scene.updateMatrixWorld(true);
      const texs = new Set();
      root.traverse((o) => {
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of ms) {
          for (const v of Object.values(m)) if (v && v.isTexture && !v.isRenderTargetTexture) texs.add(v);
          if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u?.value?.isTexture && !u.value.isRenderTargetTexture) texs.add(u.value);
        }
      });
      let ready = Promise.resolve();
      try {
        ready = renderer.compileAsync ? renderer.compileAsync(scene, camera) : (renderer.compile(scene, camera), ready);
      } catch (e) { console.warn('シェーダーを準備できませんでした', e); }
      root.visible = was;
      setScene(sceneSel.key);
      texs.forEach((tx) => { try { renderer.initTexture(tx); } catch (e) { /* 読み込めない画像は使うときに読む */ } });
      await ready.catch(() => {});
    },
  };
}

// 絵の奥の凹み。窓（iw×ih）の外は、色を描かず奥行きだけ書く板で隠す（カメラの映像がそのまま見える）
function makeRecess(iw, ih, D) {
  const group = new THREE.Group();
  const hole = () => {
    const p = new THREE.Path();
    p.moveTo(-iw / 2, -ih / 2); p.lineTo(-iw / 2, ih / 2); p.lineTo(iw / 2, ih / 2); p.lineTo(iw / 2, -ih / 2); p.lineTo(-iw / 2, -ih / 2);
    return p;
  };
  const rect = (w, h) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, h / 2); s.lineTo(-w / 2, h / 2); s.lineTo(-w / 2, -h / 2);
    s.holes.push(hole());
    return s;
  };
  // 隠す板：ほかのものより先に描く
  const mask = new THREE.Mesh(new THREE.ShapeGeometry(rect(8, 8)), new THREE.MeshBasicMaterial({ colorWrite: false }));
  mask.renderOrder = -1;
  group.add(mask);
  // 窓のふち（凹みの入り口をはっきりさせる細い枠）
  const rim = new THREE.Mesh(new THREE.ShapeGeometry(rect(iw + 0.024, ih + 0.024)), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  rim.position.z = 0.001;
  rim.name = 'winRim';
  group.add(rim);
  // 箱の内側（奥・床・天井・左右）。奥ほど明るく、上と横は少し暗くして凹んで見せる
  const walls = new THREE.Group();
  group.add(walls);
  const wall = (w, h, color, x, y, z, rx, ry) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    walls.add(m);
  };
  const H = Math.PI / 2;
  wall(iw, ih, 0xf4efe9, 0, 0, -D, 0, 0);
  wall(iw, D, 0xddd3c8, 0, -ih / 2, -D / 2, -H, 0);
  wall(iw, D, 0xc7bdb2, 0, ih / 2, -D / 2, H, 0);
  wall(D, ih, 0xe2d9ce, -iw / 2, 0, -D / 2, 0, H);
  wall(D, ih, 0xe2d9ce, iw / 2, 0, -D / 2, 0, -H);
  // キャラの足もとの影
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1, 32),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }),
  );
  shadow.rotation.x = -H;
  group.add(shadow);
  return { group, walls, shadow };
}

function blink(vrm, t) {
  vrm.expressionManager?.setValue('blink', (t % 4) > 3.85 ? 1 : 0);
}

// 表記（エンジン・モーション）を画面の下に出す
function showCredit(id) {
  $(id).classList.remove('hidden');
  $('credit').classList.remove('hidden');
  document.body.classList.add('credit-on');
}

const progress = (p) => msg('ARの準備中… ' + Math.round(p * 100) + '%（初回だけ時間がかかります）');

// ---- MindAR（絵だけで追う） ----
async function runMindAR({ images, markerKey, vrmP, motionsP }) {
  const [{ MindARThree }, { markerUrl }] = await Promise.all([
    import('../vendor/mind-ar/mindar-image-three.prod.js'),
    import('./markers.js'),
  ]);
  const [targetSrc, vrm, motions] = await Promise.all([markerUrl(images, markerKey, progress), vrmP, motionsP]);

  const mindar = new MindARThree({
    container: $('arContainer'),
    imageTargetSrc: targetSrc,
    maxTrack: 1,
    uiLoading: 'no',
    uiScanning: 'no',
    // 手ぶれで絵の位置が細かく揺れるのを抑える（OneEuro フィルタを強めに）
    filterMinCF: 0.0001,
    filterBeta: 0.001,
    missTolerance: 10,
  });
  const { renderer, scene, camera } = mindar;
  const stage = makeStage(scene, vrm, motions, camera);
  sceneSel.stage = stage;
  const winRim = scene.getObjectByName('winRim'); if (winRim) winRim.visible = false;
  if (motions) showCredit('creditMotion');
  setupMotionChips(motions);
  stage.warm(renderer, camera).then(setupSceneChips);
  let target = null; // いま見えているアンカー
  images.forEach((_, i) => {
    const anchor = mindar.addAnchor(i);
    anchor.onTargetFound = () => { if (target !== anchor) stage.snapNext(); target = anchor; msg(''); };
    anchor.onTargetLost = () => {
      if (target !== anchor) return;
      target = null;
      stage.hide();
      msg('キーホルダーの絵をカメラに映してください');
    };
  });

  msg('カメラを起動しています…');
  await mindar.start();
  msg('キーホルダーの絵をカメラに映してください');

  const pose = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
  renderer.setAnimationLoop(() => {
    if (target) {
      target.group.matrix.decompose(pose.p, pose.q, pose.s);
      stage.step(pose);
    } else {
      stage.step(null);
    }
    renderer.render(scene, camera);
  });
  // MindAR は絵が見えている間だけ出すので、置き直す（揺れものも今の姿勢から始め直す）
  setupUi({ reset: () => stage.snapNext() });
  addEventListener('pagehide', () => { renderer.setAnimationLoop(null); mindar.stop(); });
}

// ---- 8th Wall（絵で置いて、まわりの空間で位置を保つ） ----
function loadXR8() {
  if (window.XR8) return Promise.resolve(window.XR8);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('8th Wallを読み込めませんでした（時間切れ）')), XR_TIMEOUT);
    addEventListener('xrloaded', () => { clearTimeout(timer); resolve(window.XR8); }, { once: true });
    const s = document.createElement('script');
    s.src = XR_SRC;
    s.async = true;
    s.dataset.preloadChunks = 'slam';
    s.onerror = () => { clearTimeout(timer); reject(new Error('8th Wallを読み込めませんでした')); };
    document.head.appendChild(s);
  });
}

// iPhone は動きのセンサーを使うのにタップでの許可が要る（8th Wall は空間の追跡にセンサーを使う）
function motionPermission() {
  const DM = window.DeviceMotionEvent, DO = window.DeviceOrientationEvent;
  if (!DM || typeof DM.requestPermission !== 'function') return Promise.resolve();
  const btn = $('start');
  btn.classList.remove('hidden');
  msg('');
  return new Promise((resolve, reject) => {
    btn.addEventListener('click', () => {
      btn.classList.add('hidden');
      // タップの中で直接たずねる（あとからだと iPhone が許可の画面を出さない）
      Promise.all([DM.requestPermission(), DO?.requestPermission?.() ?? 'granted']).then((r) => {
        if (r.every((x) => x === 'granted')) resolve();
        else reject(new Error('動きのセンサーが使えません'));
      }, reject);
    }, { once: true });
  });
}

async function run8thWall({ images, markerKey, vrmP, motionsP }) {
  window.THREE = THREE; // 8th Wall の three.js 連携は window.THREE を使う
  const [XR8, { xrTargets, targetName }] = await Promise.all([loadXR8(), import('./xr-targets.js')]);
  if (XR8.XrDevice?.isDeviceBrowserCompatible && !XR8.XrDevice.isDeviceBrowserCompatible()) {
    throw new Error('この端末では8th Wallが使えません');
  }
  const [imageTargetData, vrm, motions] = await Promise.all([xrTargets(images, markerKey), vrmP, motionsP]);
  const names = imageTargetData.map((_, i) => targetName(i));

  const canvas = document.createElement('canvas');
  canvas.id = 'xrCanvas';
  $('arContainer').appendChild(canvas);
  // 大きさは 8th Wall の FullWindowCanvas に任せる（ない版だけ自前で合わせる）。
  // 見た目の大きさは CSS で画面いっぱいに固定する（three.js が style に画素数を書いて拡大表示になるのを防ぐ）
  const fullWindow = XR8.FullWindowCanvas?.pipelineModule?.();
  if (!fullWindow) {
    const fit = () => {
      const r = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(innerWidth * r);
      canvas.height = Math.round(innerHeight * r);
    };
    fit();
    addEventListener('resize', fit);
  }
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  // 絵で置いた位置。絵が見えなくなっても、まわりの空間を手がかりにその場に残す
  const pose = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
  let placed = false;
  let current = null;
  let stage = null;
  const dbg = DBG ? makeDebug() : null;
  let gl = null; // three.js の描画に使う WebGL（画像の読み込み設定を毎フレーム戻すため）
  let warmed = null;
  // キャラを消して、もう一度絵から置き直す（空間の基準も今のカメラの位置で取り直す）
  const replace = (text = 'キーホルダーの絵をカメラに映してください') => {
    placed = false;
    current = null;
    stage.hide();
    XR8.XrController.recenter();
    msg(text);
  };
  // カメラの映像が止まったままになったら、リセットと同じことをして戻す（念のための見張り）
  let lastVt = null, lastNew = performance.now();
  const watch = (r) => {
    if (!r) return;
    const now = performance.now();
    if (!(r.repeatFrame || (r.videoTime != null && r.videoTime === lastVt))) { lastNew = now; lastVt = r.videoTime; return; }
    if (placed && !DBG && now - lastNew > 1500) {
      lastNew = now;
      replace('カメラの映像が止まったので置き直します。キーホルダーの絵を映してください');
    }
  };
  const onImage = ({ detail }) => {
    if (!stage || !names.includes(detail.name)) return;
    if (current !== detail.name) stage.snapNext();
    current = detail.name;
    pose.p.copy(detail.position);
    pose.q.copy(detail.rotation);
    // 8th Wall のターゲットは高さが scale、横幅が 0.75×scale（3:4）。マーカーの横幅を 1 に合わせる
    pose.s.setScalar(detail.scale * 0.75);
    if (!placed) { placed = true; msg(''); }
  };

  await new Promise((resolve, reject) => {
    const module = {
      name: 'print-keyholder',
      onStart: () => {
        const { scene, camera, renderer } = XR8.Threejs.xrScene();
        gl = renderer?.getContext?.() || null;
        stage = makeStage(scene, vrm, motions, camera);
        sceneSel.stage = stage;
        warmed = renderer ? stage.warm(renderer, camera) : Promise.resolve();
        // 最初のカメラの位置（高さ y は 0 より上にする決まり）
        camera.position.set(0, 2, 2);
        XR8.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
        msg('キーホルダーの絵をカメラに映してください');
        resolve();
      },
      onProcessGpu: ({ frameStartResult } = {}) => { watch(frameStartResult); if (dbg) dbg.cam(frameStartResult); },
      onUpdate: () => { if (stage) stage.step(placed ? pose : null); },
      // three.js が描いた直後（同じフレームのうち）に写す
      onRender: () => {
        // 背景の絵（canvas から作る画像）を three.js が読み込むと、画像の読み込み設定（上下反転など）が
        // 変わったまま残る。そのままだとカメラの映像の取り込みに影響して映像が止まることがあるので、毎フレーム元に戻す
        if (gl) {
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        }
        if (dbg) dbg.draw(gl, placed);
      },
      onCameraStatusChange: ({ status }) => {
        if (status === 'requesting') msg('カメラを起動しています…');
        if (status === 'failed') {
          const e = new Error('カメラを起動できませんでした');
          e.name = 'NotAllowedError';
          reject(e);
        }
      },
      onException: (e) => reject(e instanceof Error ? e : new Error(String(e))),
      listeners: [
        { event: 'reality.imagefound', process: onImage },
        { event: 'reality.imageupdated', process: onImage },
      ],
    };
    XR8.XrController.configure({ imageTargetData, disableWorldTracking: false, scale: 'responsive' });
    XR8.addCameraPipelineModules([
      ...(fullWindow ? [fullWindow] : []),     // キャンバスを画面いっぱいの画素数に保つ
      XR8.GlTextureRenderer.pipelineModule(), // カメラの映像を描く
      XR8.Threejs.pipelineModule(),           // three.js のシーンを作って描く
      XR8.XrController.pipelineModule(),      // まわりの空間の追跡（SLAM）と画像ターゲット
      module,
    ]);
    motionPermission().then(() => {
      msg('カメラを起動しています…');
      XR8.run({ canvas });
    }, reject);
  });
  showCredit('creditXr');
  if (motions) showCredit('creditMotion');
  setupMotionChips(motions);
  warmed.then(setupSceneChips);
  setupUi({ reset: () => replace() });
  addEventListener('pagehide', () => XR8.stop());
}

// ---- 画面の中に箱を出す（内カメラで顔の位置を追い、画面を窓としてのぞきこむように見せる） ----
// 画面を「箱の入り口」として、目の位置から見た箱の中を描く（オフアクシス投影）。8th Wall は使わない
const MM_PER_PX = 0.16; // CSS の1画素が実際に何 mm か（端末ごとの違いは仮の値）
// 輪郭線（MToon）の太さは「世界の単位」で決まる。3Dで見るの画面は 1 = 1m でキャラが数cmなので、
// そのままだと線が極端に太くなる。キャラの縮み具合に合わせて細くする（モデルが決めた太さの見た目に戻す）
function makeOutlineFit(vrm) {
  const base = new Map();
  vrm.scene.traverse((o) => {
    for (const m of (Array.isArray(o.material) ? o.material : o.material ? [o.material] : [])) {
      if (m.isMToonMaterial && m.outlineWidthMode === 'worldCoordinates' && !base.has(m)) base.set(m, m.outlineWidthFactor);
    }
  });
  const ws = new THREE.Vector3();
  let last = 0;
  return () => {
    const s = vrm.scene.getWorldScale(ws).x;
    if (!(s > 0) || Math.abs(s - last) <= last * 0.02) return;
    last = s;
    base.forEach((b, m) => { m.outlineWidthFactor = b * s; });
  };
}

const WIN_BG = 0xf7f7f9;

async function runWindow({ vrmP, motionsP }) {
  const vrm = await vrmP;
  const motions = await motionsP;
  document.body.classList.add('window-mode');

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  // 描画の細かさ。最初は 1.5 倍まで。遅いときは下の見張りで 1 倍まで下げる
  let ratio = Math.min(devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(ratio);
  renderer.setClearColor(WIN_BG, 1); // 3Dで見るは白い地に、角の丸い穴を開けた窓（額縁 案B）
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.id = 'winCanvas';
  $('arContainer').appendChild(canvas);
  // 窓のふち：角を丸め、内側に影を落とす。窓は画面の面にあるので、画面の上に重ねた枠で形を作る
  const frameEl = document.createElement('div');
  frameEl.id = 'winFrame';
  $('arContainer').appendChild(frameEl);
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 20);

  // 画面の大きさ（m）。原点は画面の中心、右・上・手前が正
  const screen = () => ({ w: innerWidth * MM_PER_PX / 1000, h: innerHeight * MM_PER_PX / 1000 });
  // 箱の入り口を画面の上のほうに収める（下はボタンの場所）。pose.s はマーカーの横幅（m）
  const R = CONFIG.AR_RECESS;
  const iw = 1 - 2 * R.BORDER, ih = CONFIG.MARKER_H / CONFIG.MARKER_W - 2 * R.BORDER;
  const pose = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(1, 1, 1) };
  function fit() {
    renderer.setSize(innerWidth, innerHeight, false);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    const top = 64, bottom = innerHeight - 170;
    const availH = Math.max(120, bottom - top), availW = innerWidth * 0.92;
    const px = Math.min(availW / iw, availH / ih); // マーカーの横幅（画素）
    const m = MM_PER_PX / 1000;
    pose.s.setScalar(px * m);
    pose.p.set(0, (innerHeight / 2 - (top + availH / 2)) * m, 0);
  }
  fit();
  addEventListener('resize', fit);

  const stage = makeStage(scene, vrm, motions, camera);
  sceneSel.stage = stage;
  const fitOutline = makeOutlineFit(vrm);
  if (motions) showCredit('creditMotion');
  setupMotionChips(motions);
  stage.warm(renderer, camera).then(setupSceneChips);

  // 最初は正面から見た形で止めておく。「頭に追従」を押したときだけ内カメラと顔の検出を読み込んで動かす
  msg('');
  const flip = params.get('flip') === '1';
  let face = null, starting = false;
  const followBtn = $('follow');
  function setFollow(on) {
    followBtn.textContent = on ? '追従を止める' : '頭に追従';
    followBtn.classList.toggle('on', on);
    followBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  async function toggleFollow() {
    if (starting) return;
    if (face) { face.stop(); face = null; lostShown = false; msg(''); setFollow(false); return; }
    starting = true;
    followBtn.disabled = true;
    msg('内カメラを起動しています…');
    try {
      const { startFaceTrack } = await import('./face-track.js');
      face = await startFaceTrack({ screen, flip });
      msg('');
      setFollow(true);
    } catch (e) {
      console.warn('顔の追跡が使えません', e);
      msg(e.name === 'NotAllowedError' ? '頭の動きに合わせるには、カメラの使用を許可してください' : '顔の追跡を使えません');
      setTimeout(() => { if (!face) msg(''); }, 4000);
    } finally {
      starting = false;
      followBtn.disabled = false;
    }
  }
  if (followBtn) {
    setFollow(false);
    followBtn.classList.remove('hidden');
    followBtn.addEventListener('click', toggleFollow);
  }

  // 目の位置（見えないときは正面 35cm に戻す）
  const eye = new THREE.Vector3(0, 0, 0.35);
  const home = new THREE.Vector3();
  const clock = new THREE.Clock();
  const dbg = DBG ? (() => {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:8px;top:56px;z-index:99;background:rgba(0,0,0,.7);color:#0f0;font:12px/1.4 monospace;padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    return el;
  })() : null;
  let lostShown = false;

  // 指での操作：1本指で引くと少し回り込んで見え（頭に追従と同じ動き）、離すとばねのように戻る。2本指で広げる・縮めるとズーム
  const PX_M = MM_PER_PX / 1000;
  const off = new THREE.Vector2(), offV = new THREE.Vector2(); // 目のずれ（m）とその速さ
  const OFF_X = 0.16, OFF_Y = 0.12, GAIN = 0.3; // 画面の横幅ぶん引くと 0.3m 回り込む（上限あり）
  const view = { z: 1, ax: 0, ay: 0 }; // ズームの倍率と、画面のどこを中心に見ているか（m）
  const pts = new Map();
  let drag = null, pinch = null;
  const toM = (e) => ({ x: (e.clientX - innerWidth / 2) * PX_M, y: (innerHeight / 2 - e.clientY) * PX_M });
  const clampView = () => {
    const { w, h } = screen();
    view.z = Math.min(3, Math.max(1, view.z));
    const mx = w / 2 - w / (2 * view.z), my = h / 2 - h / (2 * view.z);
    view.ax = Math.min(mx, Math.max(-mx, view.ax));
    view.ay = Math.min(my, Math.max(-my, view.ay));
  };
  function startDrag(e) {
    drag = { x: e.clientX + off.x * innerWidth / GAIN, y: e.clientY - off.y * innerWidth / GAIN };
    offV.set(0, 0);
  }
  function startPinch() {
    const [a, b] = [...pts.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const m = toM({ clientX: mid.x, clientY: mid.y });
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: view.z, sx: view.ax + m.x / view.z, sy: view.ay + m.y / view.z };
  }
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) startDrag(e);
    else if (pts.size === 2) { drag = null; startPinch(); }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const m = toM({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      view.z = pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d;
      clampView();
      view.ax = pinch.sx - m.x / view.z;
      view.ay = pinch.sy - m.y / view.z;
      clampView();
    } else if (drag) {
      off.set(
        Math.min(OFF_X, Math.max(-OFF_X, -(e.clientX - drag.x) / innerWidth * GAIN)),
        Math.min(OFF_Y, Math.max(-OFF_Y, (e.clientY - drag.y) / innerWidth * GAIN)),
      );
    }
  });
  const lift = (e) => {
    if (!pts.delete(e.pointerId)) return;
    pinch = null;
    if (pts.size === 1) startDrag({ clientX: [...pts.values()][0].x, clientY: [...pts.values()][0].y });
    else if (pts.size === 0) drag = null;
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  // 離したあとは少し行き過ぎてから戻る（にゅんっと）
  function springBack(dt) {
    if (drag || pinch) return;
    const K = 160, C = 9, n = 4, h = dt / n;
    for (let i = 0; i < n; i++) {
      offV.x += (-K * off.x - C * offV.x) * h; offV.y += (-K * off.y - C * offV.y) * h;
      off.x += offV.x * h; off.y += offV.y * h;
    }
    if (off.lengthSq() < 1e-10 && offV.lengthSq() < 1e-8) { off.set(0, 0); offV.set(0, 0); }
  }

  function project() {
    const { w, h } = screen();
    const n = camera.near, f = camera.far;
    const ex = eye.x + off.x, ey = eye.y + off.y, z = Math.max(eye.z, 0.05);
    camera.position.set(ex, ey, z);
    camera.quaternion.identity();
    camera.updateMatrixWorld(true);
    // ズーム中は画面の一部（view の中心から 1/倍率 の範囲）を画面いっぱいに広げて描く
    const l = view.ax - w / (2 * view.z), r = view.ax + w / (2 * view.z);
    const b = view.ay - h / (2 * view.z), t = view.ay + h / (2 * view.z);
    camera.projectionMatrix.makePerspective((l - ex) * n / z, (r - ex) * n / z, (t - ey) * n / z, (b - ey) * n / z, n, f);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    placeFrame();
  }

  // 窓（画面の面にある iw×ih の穴）が、ズーム中の表示でどこに来るかを求めて枠を重ねる
  let frameCss = '';
  function placeFrame() {
    const ww = iw * pose.s.x, wh = ih * pose.s.x;
    const cx = (0 - view.ax) * view.z, cy = (pose.p.y - view.ay) * view.z;
    const k = view.z / PX_M;
    const left = innerWidth / 2 + cx / PX_M - ww * k / 2, top = innerHeight / 2 - cy / PX_M - wh * k / 2;
    const css = `left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${(ww * k).toFixed(1)}px;height:${(wh * k).toFixed(1)}px;border-radius:${(22 * Math.min(view.z, 2)).toFixed(1)}px`;
    if (css !== frameCss) { frameEl.style.cssText = css; frameCss = css; }
  }

  // 1秒ごとに描けた回数を数え、50回に届かない状態が2回続いたら描画を粗くする
  let frames = 0, fps = 0, slow = 0, t0 = performance.now(), detMs = 0;
  const startAt = t0;
  function watchFps() {
    frames++;
    const now = performance.now();
    if (now - t0 < 1000) return;
    fps = frames * 1000 / (now - t0);
    frames = 0; t0 = now;
    if (now - startAt < 3000) return; // 始めは準備で重いので数えない
    slow = fps < 50 ? slow + 1 : 0;
    if (slow >= 2 && ratio > 1) {
      ratio = Math.max(1, ratio - 0.25);
      renderer.setPixelRatio(ratio);
      fit();
      slow = 0;
    }
  }

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 1 / 15);
    watchFps();
    let target = null;
    if (face) {
      const d0 = performance.now();
      try { face.update(); } catch (e) { console.warn(e); }
      detMs = detMs * 0.9 + (performance.now() - d0) * 0.1;
      target = face.eye();
      const lost = !target;
      if (lost !== lostShown) { lostShown = lost; msg(lost ? '画面を顔に向けてください' : ''); }
    }
    home.set(0, 0, 0.35);
    eye.lerp(target ? new THREE.Vector3(target.x, target.y, Math.min(0.9, Math.max(0.12, target.z))) : home, 1 - Math.exp(-dt * (target ? 14 : 3)));
    springBack(dt);
    project();
    stage.step(pose);
    fitOutline();
    renderer.render(scene, camera);
    if (dbg) dbg.textContent = `${fps.toFixed(0)} fps 細かさ ${ratio.toFixed(2)} 顔の検出 ${detMs.toFixed(1)} ms\n目 x ${(eye.x * 100).toFixed(1)} y ${(eye.y * 100).toFixed(1)} z ${(eye.z * 100).toFixed(1)} cm\n顔 ${target ? 'あり' : 'なし'}${flip ? ' 左右反転' : ''}`;
  });
  setupUi({ reset: () => { view.z = 1; view.ax = 0; view.ay = 0; stage.snapNext(); } });
  addEventListener('pagehide', () => { renderer.setAnimationLoop(null); face?.stop(); });
}

// リセットのボタン（AR が始まってから出す）
// モーションの切り替えボタン（モーションが読めたときだけ出す）
function setupMotionChips(motions) {
  if (!motions) return;
  const box = $('motions');
  box.classList.remove('hidden');
  document.body.classList.add('motions-on');
  box.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    motions.choose(chip.dataset.m);
    for (const c of box.querySelectorAll('.chip')) c.classList.toggle('on', c === chip);
  });
}

// 背景の切り替えボタン（モーションと同じ並び。上の段に出す）
function setupSceneChips() {
  const box = $('scenes');
  if (NO_BG || BGX.has('chips') || !box || box.dataset.ready) return; // 古い ar.html が残っているときは出さない（AR は止めない）
  box.dataset.ready = '1';
  for (const s of SCENES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (s.key === sceneSel.key ? ' on' : '');
    b.dataset.s = s.key;
    b.textContent = s.label;
    box.append(b);
  }
  box.classList.remove('hidden');
  document.body.classList.add('scenes-on');
  box.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    sceneSel.key = chip.dataset.s;
    sceneSel.stage?.setScene(sceneSel.key);
    for (const c of box.querySelectorAll('.chip')) c.classList.toggle('on', c === chip);
  });
}

function setupUi({ reset }) {
  $('reset').classList.remove('hidden');
  $('reset').addEventListener('click', () => reset());
}

function stop8thWall() {
  try { window.XR8?.stop(); window.XR8?.clearCameraPipelineModules(); } catch {}
  $('xrCanvas')?.remove();
}

async function main() {
  const win = forced === 'window';
  msg(win ? 'キャラクターを読み込み中…' : 'キーホルダーの絵を読み込み中…');
  // 3Dで見るは、読み込みのあいだも白い地にする（黒いままだと止まって見える）
  if (win) document.body.classList.add('window-mode');
  // 3Dで見るは絵を目印に使わないので、目印の画像は取りに行かない
  const { images, markerKey } = win ? { images: [], markerKey: '' } : await api.markerImages(k);
  if (!images.length && !win) throw new Error('ARの目印がまだ登録されていません');
  // 3Dで見るは進み具合を出す。20秒進まなければ、通信が遅いことを伝える
  let loadText = 'キャラクターを読み込み中…', lastMove = Date.now();
  const slow = win ? setInterval(() => {
    if (Date.now() - lastMove > 20000) msg(loadText + '\n通信に時間がかかっています。電波のよい場所で開き直してみてください。');
  }, 5000) : 0;
  const onProgress = win ? (p, got) => {
    loadText = 'キャラクターを読み込み中… ' + (p != null ? Math.round(p * 100) + '%' : (got / 1e6).toFixed(1) + 'MB');
    lastMove = Date.now();
    msg(loadText);
  } : undefined;
  const vrmP = api.modelUrl(k).then((url) => loadVrm(url, onProgress));
  vrmP.catch(() => {}); // 失敗はそれぞれのエンジンの中で受け取る
  if (win) {
    vrmP.then(() => { loadText = '動きを読み込み中…'; lastMove = Date.now(); msg(loadText); }, () => {});
  }
  // 公式モーションは読めなければ待機の動きのまま（null）
  const motionsP = vrmP.then((vrm) => loadMotions(vrm), () => null);
  if (slow) motionsP.finally(() => clearInterval(slow));
  if (slow) vrmP.catch(() => clearInterval(slow));
  const ctx = { images, markerKey, vrmP, motionsP };

  if (win) return runWindow(ctx);
  if (forced === 'mindar') return runMindAR(ctx);
  if (forced === '8thwall') return run8thWall(ctx);
  try {
    await run8thWall(ctx);
  } catch (e) {
    // カメラを断られたとき・キャラを読めないときは、切り替えても同じなのでそのまま伝える
    if (e.name === 'NotAllowedError' || e.code) throw e;
    console.warn('8th Wall が使えないので MindAR に切り替えます', e);
    stop8thWall();
    await runMindAR(ctx);
  }
}

main().catch((e) => {
  console.error(e);
  $('start').classList.add('hidden'); // 表示できないときは「ARをはじめる」を出さない
  msg(e.code === 'forbidden' ? 'いまは持ち主がARをお休みしています' : (e.name === 'NotAllowedError' ? 'カメラの使用を許可してください' : e.message));
});

// 調べるための表示（dbg=1 のときだけ）。描いた回数・カメラの映像が新しくなった回数（1秒あたり）・WebGL のエラー
function makeDebug() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99;background:rgba(0,0,0,.7);color:#0f0;font:12px/1.4 monospace;padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
  document.body.appendChild(el);
  // 背景の仕組みを一部ずつ外して開き直すボタン（URLを打ち直さなくて済むように）
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:8px;top:120px;z-index:99;display:flex;flex-wrap:wrap;gap:6px;max-width:calc(100vw - 16px)';
  const open = (bg, bgx) => {
    const p = new URLSearchParams(location.search);
    p.set('dbg', '1');
    if (bg) p.set('bg', bg); else p.delete('bg');
    if (bgx) p.set('bgx', bgx); else p.delete('bgx');
    location.replace(location.pathname + '?' + p.toString() + location.hash);
  };
  const items = [['全部あり', '', ''], ['光なし', '', 'light'], ['映り込みなし', '', 'mirror'], ['絵なし', '', 'fx'], ['準備なし', '', 'warm'], ['背景なし', '0', '']];
  const nowKey = (NO_BG ? '0' : '') + '|' + [...BGX].join(',');
  for (const [label, bg, bgx] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    const on = nowKey === bg + '|' + bgx;
    b.style.cssText = `font:12px sans-serif;padding:6px 10px;border-radius:14px;border:1px solid #0f0;background:${on ? '#0f0' : 'rgba(0,0,0,.7)'};color:${on ? '#000' : '#0f0'}`;
    b.addEventListener('click', () => open(bg, bgx));
    bar.append(b);
  }
  document.body.appendChild(bar);
  let frames = 0, camNew = 0, camSame = 0, lastVt = null, errs = 0, lastErr = 0, t0 = performance.now(), text = '';
  return {
    cam(r) {
      if (!r) return;
      const vt = r.videoTime;
      if (r.repeatFrame || (vt != null && vt === lastVt)) camSame++; else camNew++;
      lastVt = vt;
    },
    draw(gl, placed) {
      frames++;
      if (gl) { let e; while ((e = gl.getError()) !== gl.NO_ERROR) { errs++; lastErr = e; } }
      const now = performance.now();
      if (now - t0 >= 1000) {
        const s = (now - t0) / 1000;
        text = `描画 ${(frames / s).toFixed(0)}/s\nカメラ新 ${(camNew / s).toFixed(0)}/s 同 ${(camSame / s).toFixed(0)}/s\n時刻 ${lastVt == null ? '-' : Number(lastVt).toFixed(2)}\nGLエラー ${errs}${lastErr ? ' (0x' + lastErr.toString(16) + ')' : ''}\n置いた ${placed ? 'はい' : 'いいえ'} 背景 ${NO_BG ? 'なし' : sceneSel.key}${BGX.size ? ' 外す ' + [...BGX].join(',') : ''}`;
        el.textContent = text;
        frames = camNew = camSame = 0; t0 = now;
      }
    },
  };
}

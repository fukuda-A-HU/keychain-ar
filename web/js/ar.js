// WebAR：キーホルダーの表・裏の絵をカメラで見つけたら、その上にキャラを出す（three-vrm）
// エンジンは 8th Wall（絵で置いたあと、まわりの空間で位置を保つ）。使えないときは MindAR（絵だけで追う）に切り替える。
// ?engine=mindar で MindAR、?engine=8thwall で 8th Wall に固定（切り替えない）
import * as THREE from 'three';
import { api } from './api.js';
import { CONFIG } from './config.js';
import { loadVrm, idle, modelHeight } from './vrm.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const k = params.get('k') || '';
const forced = params.get('engine');
const msg = (t) => { $('msg').textContent = t; $('msg').classList.toggle('hidden', !t); };
$('back').href = '/?k=' + encodeURIComponent(k) + '&setup=1';

const XR_SRC = './vendor/8thwall/xr.js';
const XR_TIMEOUT = 20000;

// キャラと揺れもの（髪・スカートなど）の準備。どちらのエンジンでも同じものを使う
function makeStage(scene, vrm) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8877aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.5, 1, 2);
  scene.add(sun);

  // マーカーの横幅を 1 として、キャラの大きさと位置を決める
  const holder = new THREE.Group();
  vrm.scene.scale.setScalar(CONFIG.AR_CHARACTER_HEIGHT / modelHeight(vrm));
  holder.add(vrm.scene);
  // マーカーの面は XY、Z がカードから手前に出る向き。キャラの上(+Y)をカードの外(+Z)に向けて、カードに垂直に立たせる
  // （顔は絵の下側＝見ている人の側を向く）
  holder.rotation.x = Math.PI / 2;
  holder.position.set(0, CONFIG.AR_OFFSET_Y, 0);

  // キャラはマーカーに直接つけず、マーカーの位置を滑らかに追いかける root につける（細かい揺れを抑える）
  const root = new THREE.Group();
  root.visible = false;
  root.add(holder);
  scene.add(root);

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
    // 重力はキャラの足の向き（カードに垂直に立つので、カメラの下ではなくキャラの下）
    holder.getWorldQuaternion(_hq);
    jointBase.forEach((b, j) => { j.settings.gravityDir.copy(b.gravityDir).applyQuaternion(_hq).normalize(); });
  }

  const clock = new THREE.Clock();
  let snap = true;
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
      idle(vrm, clock.elapsedTime);
      if (snap) {
        // 見つけた直後は揺れものを今の姿勢から始める（前の位置から引っぱられないように）
        vrm.update(0);
        springs?.reset();
        snap = false;
      } else {
        vrm.update(dt);
      }
    },
    hide() { root.visible = false; snap = true; },
  };
}

const progress = (p) => msg('ARの準備中… ' + Math.round(p * 100) + '%（初回だけ時間がかかります）');

// ---- MindAR（絵だけで追う） ----
async function runMindAR({ images, markerKey, vrmP }) {
  const [{ MindARThree }, { markerUrl }] = await Promise.all([
    import('../vendor/mind-ar/mindar-image-three.prod.js'),
    import('./markers.js'),
  ]);
  const [targetSrc, vrm] = await Promise.all([markerUrl(images, markerKey, progress), vrmP]);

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
  const stage = makeStage(scene, vrm);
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
  btn.hidden = false;
  msg('');
  return new Promise((resolve, reject) => {
    btn.addEventListener('click', () => {
      btn.hidden = true;
      // タップの中で直接たずねる（あとからだと iPhone が許可の画面を出さない）
      Promise.all([DM.requestPermission(), DO?.requestPermission?.() ?? 'granted']).then((r) => {
        if (r.every((x) => x === 'granted')) resolve();
        else reject(new Error('動きのセンサーが使えません'));
      }, reject);
    }, { once: true });
  });
}

async function run8thWall({ images, markerKey, vrmP }) {
  window.THREE = THREE; // 8th Wall の three.js 連携は window.THREE を使う
  const [XR8, { xrTargets, targetName }] = await Promise.all([loadXR8(), import('./xr-targets.js')]);
  if (XR8.XrDevice?.isDeviceBrowserCompatible && !XR8.XrDevice.isDeviceBrowserCompatible()) {
    throw new Error('この端末では8th Wallが使えません');
  }
  const [imageTargetData, vrm] = await Promise.all([xrTargets(images, markerKey), vrmP]);
  const names = imageTargetData.map((_, i) => targetName(i));

  const canvas = document.createElement('canvas');
  canvas.id = 'xrCanvas';
  $('arContainer').appendChild(canvas);
  const fit = () => {
    const r = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * r);
    canvas.height = Math.round(innerHeight * r);
  };
  fit();
  addEventListener('resize', fit);
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  // 絵で置いた位置。絵が見えなくなっても、まわりの空間を手がかりにその場に残す
  const pose = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
  let placed = false;
  let current = null;
  let stage = null;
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
        const { scene, camera } = XR8.Threejs.xrScene();
        stage = makeStage(scene, vrm);
        // 最初のカメラの位置（高さ y は 0 より上にする決まり）
        camera.position.set(0, 2, 2);
        XR8.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
        msg('キーホルダーの絵をカメラに映してください');
        resolve();
      },
      onUpdate: () => { if (stage) stage.step(placed ? pose : null); },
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
  $('credit').hidden = false;
  addEventListener('pagehide', () => XR8.stop());
}

function stop8thWall() {
  try { window.XR8?.stop(); window.XR8?.clearCameraPipelineModules(); } catch {}
  $('xrCanvas')?.remove();
}

async function main() {
  msg('キーホルダーの絵を読み込み中…');
  const { images, markerKey } = await api.markerImages(k);
  if (!images.length) throw new Error('ARの目印がまだ登録されていません');
  const vrmP = api.modelUrl(k).then((url) => loadVrm(url));
  vrmP.catch(() => {}); // 失敗はそれぞれのエンジンの中で受け取る
  const ctx = { images, markerKey, vrmP };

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
  msg(e.code === 'forbidden' ? 'いまは持ち主がARをお休みしています' : (e.name === 'NotAllowedError' ? 'カメラの使用を許可してください' : e.message));
});

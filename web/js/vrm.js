// VRM を読み込んで立たせる（three-vrm）。3Dプレビューと AR の両方で使う
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

/** URL（一時URL か blob:）から VRM を取り出す。onProgress には 0〜1 を渡す */
export async function loadVrm(url, onProgress = () => {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('モデルを読み込めませんでした（' + res.status + '）');
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(total ? got / total : null, got); // 大きさが分からないときは割合なし（読んだバイト数だけ）
  }
  onProgress(1);
  const blobUrl = URL.createObjectURL(new Blob(chunks));
  try {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(blobUrl);
    const vrm = gltf.userData.vrm;
    if (!vrm) throw new Error('VRM ではないファイルです');
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons?.(gltf.scene);
    VRMUtils.rotateVRM0(vrm); // VRM0 は向きが逆なのでそろえる
    vrm.scene.traverse((o) => { o.frustumCulled = false; });
    restPose(vrm);
    return vrm;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/**
 * 腕を下ろす回転の向き（1 か -1）。VRM0 と VRM1 で正規化ボーンの向きが逆になることがあるので、
 * 実際に下ろしてみて、手が肩より上に行ったら逆向きにする
 */
const flip = (vrm) => vrm.scene.userData.armFlip || 1;

/** T ポーズのままだと不自然なので腕を下ろす */
function restPose(vrm) {
  const h = vrm.humanoid;
  if (!h) return;
  const apply = (f) => {
    const set = (name, x, y, z) => { const b = h.getNormalizedBoneNode(name); if (b) b.rotation.set(x * f, y, z * f); };
    set('leftUpperArm', 0, 0, -1.2);
    set('rightUpperArm', 0, 0, 1.2);
    set('leftLowerArm', 0, -0.2, 0);
    set('rightLowerArm', 0, 0.2, 0);
    h.update();
    vrm.scene.updateMatrixWorld(true);
  };
  vrm.scene.userData.armFlip = vrm.meta?.metaVersion === '0' ? -1 : 1;
  apply(vrm.scene.userData.armFlip);
  const hand = h.getRawBoneNode('leftHand') || h.getRawBoneNode('leftLowerArm');
  const shoulder = h.getRawBoneNode('leftUpperArm');
  if (hand && shoulder) {
    const hy = hand.getWorldPosition(new THREE.Vector3()).y;
    const sy = shoulder.getWorldPosition(new THREE.Vector3()).y;
    if (hy > sy) { vrm.scene.userData.armFlip *= -1; apply(vrm.scene.userData.armFlip); }
  }
}

/** 呼吸・腕の小さな揺れ・まばたきくらいの、軽い待機モーション */
export function idle(vrm, t) {
  const h = vrm.humanoid;
  const f = flip(vrm);
  const chest = h?.getNormalizedBoneNode('chest') || h?.getNormalizedBoneNode('spine');
  if (chest) chest.rotation.x = Math.sin(t * 1.6) * 0.02 * f;
  const sway = Math.sin(t * 1.6) * 0.03;
  const la = h?.getNormalizedBoneNode('leftUpperArm');
  const ra = h?.getNormalizedBoneNode('rightUpperArm');
  if (la) la.rotation.z = (-1.2 + sway) * f;
  if (ra) ra.rotation.z = (1.2 - sway) * f;
  const em = vrm.expressionManager;
  if (em) em.setValue('blink', (t % 4) > 3.85 ? 1 : 0);
}

/**
 * T ポーズのときの大きさ（m）。w は両手の先まで、h は足から頭まで、minY は足の高さ。
 * 腕を下ろした姿勢はいったん T ポーズ（正規化ボーンの初期姿勢）に戻して測り、終わったら元に戻す
 */
export function tPoseSize(vrm) {
  vrm.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const size = { w: box.max.x - box.min.x, h: Math.max(0.1, box.max.y - box.min.y), minY: box.min.y };
  const h = vrm.humanoid;
  if (!h?.resetNormalizedPose) return size;
  const saved = h.getNormalizedPose();
  h.resetNormalizedPose();
  h.update();
  vrm.scene.updateMatrixWorld(true);
  const at = (side) => {
    for (const n of [side + 'MiddleDistal', side + 'MiddleIntermediate', side + 'Hand']) {
      const b = h.getRawBoneNode(n);
      if (b) return { x: b.getWorldPosition(new THREE.Vector3()).x, tip: n.endsWith('Hand') ? 1.12 : 1.04 };
    }
    return null;
  };
  const l = at('left'), r = at('right');
  if (l && r) size.w = Math.max(size.w, Math.abs(l.x - r.x) * Math.max(l.tip, r.tip));
  h.setNormalizedPose(saved);
  h.update();
  vrm.scene.updateMatrixWorld(true);
  return size;
}

/** モデルの高さ（m） */
export function modelHeight(vrm) {
  const box = new THREE.Box3().setFromObject(vrm.scene);
  return Math.max(0.1, box.max.y - box.min.y);
}

/** 3Dプレビュー：canvas に描き、ドラッグで回せる。rotate(角度) でボタンからも回せる */
export function preview(canvas, vrm) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8877aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(1, 2, 2);
  scene.add(sun);
  const pivot = new THREE.Group();
  pivot.add(vrm.scene);
  scene.add(pivot);

  const h = modelHeight(vrm);
  const target = new THREE.Vector3(0, h * 0.52, 0);
  camera.position.set(0, h * 0.6, h * 2.4);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enablePan = false;
  controls.minDistance = h * 0.8;
  controls.maxDistance = h * 4;
  controls.update();

  const resize = () => {
    const w = canvas.clientWidth, hh = canvas.clientHeight;
    renderer.setSize(w, hh, false);
    camera.aspect = w / Math.max(1, hh);
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  const clock = new THREE.Clock();
  let goal = 0;
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    pivot.rotation.y += (goal - pivot.rotation.y) * Math.min(1, dt * 8);
    idle(vrm, clock.elapsedTime);
    vrm.update(dt);
    controls.update();
    renderer.render(scene, camera);
  });
  return {
    rotate: (rad) => { goal += rad; },
    dispose: () => { renderer.setAnimationLoop(null); renderer.dispose(); },
  };
}

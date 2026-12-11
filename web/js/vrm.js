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
    if (total) onProgress(got / total);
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

/** T ポーズのままだと不自然なので腕を下ろす */
function restPose(vrm) {
  const h = vrm.humanoid;
  const set = (name, x, y, z) => { const b = h?.getNormalizedBoneNode(name); if (b) b.rotation.set(x, y, z); };
  set('leftUpperArm', 0, 0, -1.2);
  set('rightUpperArm', 0, 0, 1.2);
  set('leftLowerArm', 0, -0.2, 0);
  set('rightLowerArm', 0, 0.2, 0);
}

/** 呼吸とまばたきくらいの、ごく軽い待機モーション */
export function idle(vrm, t) {
  const chest = vrm.humanoid?.getNormalizedBoneNode('chest') || vrm.humanoid?.getNormalizedBoneNode('spine');
  if (chest) chest.rotation.x = Math.sin(t * 1.6) * 0.02;
  const em = vrm.expressionManager;
  if (em) em.setValue('blink', (t % 4) > 3.85 ? 1 : 0);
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

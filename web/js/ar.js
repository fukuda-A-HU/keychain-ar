// WebAR：キーホルダーの表・裏の絵をカメラで見つけたら、その上にキャラを出す（MindAR + three-vrm）
import * as THREE from 'three';
import { MindARThree } from '../vendor/mind-ar/mindar-image-three.prod.js';
import { api } from './api.js';
import { CONFIG } from './config.js';
import { loadVrm, idle, modelHeight } from './vrm.js';
import { markerUrl } from './markers.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const k = params.get('k') || '';
const msg = (t) => { $('msg').textContent = t; $('msg').classList.toggle('hidden', !t); };
$('back').href = '/?k=' + encodeURIComponent(k) + '&setup=1';

async function main() {
  msg('キーホルダーの絵を読み込み中…');
  const { images, markerKey } = await api.markerImages(k);
  if (!images.length) throw new Error('ARの目印がまだ登録されていません');

  const [targetSrc, vrm] = await Promise.all([
    markerUrl(images, markerKey, (p) => msg('ARの準備中… ' + Math.round(p * 100) + '%（初回だけ時間がかかります）')),
    api.modelUrl(k).then((url) => loadVrm(url)),
  ]);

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
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8877aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.5, 1, 2);
  scene.add(sun);

  // マーカーの横幅を 1 として、キャラの大きさと位置を決める
  const holder = new THREE.Group();
  const s = CONFIG.AR_CHARACTER_HEIGHT / modelHeight(vrm);
  vrm.scene.scale.setScalar(s);
  holder.add(vrm.scene);
  // マーカーの面は XY、Z がカードから手前に出る向き。キャラの上(+Y)をカードの外(+Z)に向けて、カードに垂直に立たせる
  // （顔は絵の下側＝見ている人の側を向く）
  holder.rotation.x = Math.PI / 2;
  holder.position.set(0, CONFIG.AR_OFFSET_Y, 0);

  // キャラはアンカーに直接つけず、アンカーの位置を滑らかに追いかける root につける（細かい揺れを抑える）
  const root = new THREE.Group();
  root.visible = false;
  root.add(holder);
  scene.add(root);
  let target = null;   // いま見えているアンカー
  let snap = true;     // 次のフレームでアンカーの位置へ一気に合わせる（見つけた直後）
  images.forEach((_, i) => {
    const anchor = mindar.addAnchor(i);
    anchor.onTargetFound = () => { if (target !== anchor) snap = true; target = anchor; msg(''); };
    anchor.onTargetLost = () => {
      if (target !== anchor) return;
      target = null;
      root.visible = false;
      msg('キーホルダーの絵をカメラに映してください');
    };
  });

  // 揺れもの（髪・スカートなど）を AR の世界の大きさに合わせる。
  // MindAR の世界は単位が大きい（マーカーの横幅が数百）ので、そのままだと戻る力と重力が弱すぎてめくれ上がる。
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
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _hq = new THREE.Quaternion();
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

  msg('カメラを起動しています…');
  await mindar.start();
  msg('キーホルダーの絵をカメラに映してください');

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 1 / 30);
    if (target) {
      target.group.matrix.decompose(_p, _q, _s);
      if (snap) {
        root.position.copy(_p); root.quaternion.copy(_q); root.scale.copy(_s);
      } else {
        const a = 1 - Math.exp(-dt * 10);
        root.position.lerp(_p, a); root.quaternion.slerp(_q, a); root.scale.lerp(_s, a);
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
    } else {
      snap = true;
    }
    renderer.render(scene, camera);
  });
  addEventListener('pagehide', () => { renderer.setAnimationLoop(null); mindar.stop(); });
}

main().catch((e) => {
  console.error(e);
  msg(e.code === 'forbidden' ? 'いまは持ち主がARをお休みしています' : (e.name === 'NotAllowedError' ? 'カメラの使用を許可してください' : e.message));
});

// WebAR：キーホルダーの表・裏の絵をカメラで見つけたら、その上にキャラを出す（MindAR + three-vrm）
import * as THREE from 'three';
import { MindARThree } from '../vendor/mind-ar/mindar-image-three.prod.js';
import { api } from './api.js';
import { CONFIG, DEMO } from './config.js';
import { loadVrm, idle, modelHeight } from './vrm.js';
import { markerUrl } from './markers.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const u = params.get('u') || (DEMO ? 'demo' : '');
const msg = (t) => { $('msg').textContent = t; $('msg').classList.toggle('hidden', !t); };
$('back').href = './?' + params.toString();

async function main() {
  msg('キーホルダーの絵を読み込み中…');
  const { images, markerKey } = await api.markerImages(u);
  if (!images.length) throw new Error('マーカーにするキーホルダーの画像がまだありません');

  const [targetSrc, vrm] = await Promise.all([
    markerUrl(images, markerKey, (p) => msg('ARの準備中… ' + Math.round(p * 100) + '%（初回だけ時間がかかります）')),
    api.modelUrl(u).then((url) => loadVrm(url)),
  ]);

  const mindar = new MindARThree({
    container: $('arContainer'),
    imageTargetSrc: targetSrc,
    maxTrack: 1,
    uiLoading: 'no',
    uiScanning: 'no',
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

  images.forEach((_, i) => {
    const anchor = mindar.addAnchor(i);
    anchor.onTargetFound = () => { anchor.group.add(holder); msg(''); };
    anchor.onTargetLost = () => { if (holder.parent === anchor.group) msg('キーホルダーの絵をカメラに映してください'); };
  });

  msg('カメラを起動しています…');
  await mindar.start();
  msg('キーホルダーの絵をカメラに映してください');

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    idle(vrm, clock.elapsedTime);
    vrm.update(dt);
    renderer.render(scene, camera);
  });
  addEventListener('pagehide', () => { renderer.setAnimationLoop(null); mindar.stop(); });
}

main().catch((e) => {
  console.error(e);
  msg(e.code === 'forbidden' ? '持ち主の承認がないため表示できません' : (e.name === 'NotAllowedError' ? 'カメラの使用を許可してください' : e.message));
});

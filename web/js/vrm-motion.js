// pixiv 公式のモーション（VRoid Project の VRMA 7種）をキャラに付ける。
// 規約で「取り出せる状態での二次配布」が禁止のため、.vrma のままは置かず、
// scripts/pack-motions.mjs で圧縮・かき混ぜた独自の形（/motions/*.bin）にして配る。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';

export const MOTION_CREDIT = 'キャラクターアニメーション: ピクシブ株式会社 VRoidプロジェクト';
// 最初はあいさつ。あとは順に流す
const FIRST = 'm02';
const ORDER = ['m01', 'm03', 'm06', 'm05', 'm07', 'm04'];
const FADE = 0.4;
const MAGIC = [0x4b, 0x48, 0x4d, 0x31]; // "KHM1"

// pack-motions.mjs と同じかき混ぜ（xorshift32）
function unmix(bytes, seed) {
  let x = seed >>> 0 || 1;
  for (let i = 0; i < bytes.length; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    bytes[i] ^= x & 0xff;
  }
  return bytes;
}

async function decode(buf) {
  const u = new Uint8Array(buf);
  if (MAGIC.some((m, i) => u[i] !== m)) throw new Error('モーションの形式が違います');
  const seed = new DataView(buf).getUint32(4, true);
  const body = unmix(u.slice(8), seed);
  const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).arrayBuffer();
}

async function loadOne(loader, name) {
  const res = await fetch('/motions/' + name + '.bin');
  if (!res.ok) throw new Error('モーションがありません: ' + name);
  const glb = await decode(await res.arrayBuffer());
  const gltf = await loader.parseAsync(glb, '');
  const anim = gltf.userData.vrmAnimations?.[0];
  if (!anim) throw new Error('モーションを読めませんでした: ' + name);
  return anim;
}

/** モーションを読み込んで再生係を返す。ファイルがないときなどは null（そのときは待機の動きのまま） */
export async function loadMotions(vrm) {
  if (typeof DecompressionStream === 'undefined') return null;
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  const names = [FIRST, ...ORDER];
  let anims;
  try {
    anims = await Promise.all(names.map((n) => loadOne(loader, n)));
  } catch (e) {
    console.warn('公式モーションを使わずに待機の動きにします', e);
    return null;
  }
  const mixer = new THREE.AnimationMixer(vrm.scene);
  const actions = new Map();
  anims.forEach((a, i) => {
    const act = mixer.clipAction(createVRMAnimationClip(a, vrm));
    act.setLoop(THREE.LoopOnce, 1);
    act.clampWhenFinished = true;
    actions.set(names[i], act);
  });
  let cur = null;
  let idx = -1;
  let mode = 'auto'; // 'auto' = 順番に再生、ほかはそのモーションをくり返す
  function play(name) {
    const next = actions.get(name);
    next.reset().play();
    if (cur && cur !== next) cur.crossFadeTo(next, FADE, false);
    cur = next;
  }
  mixer.addEventListener('finished', () => {
    if (mode !== 'auto') { play(mode); return; }
    idx = (idx + 1) % ORDER.length;
    play(ORDER[idx]);
  });
  return {
    // 置いた直後に呼ぶ：あいさつから始める
    start() {
      mixer.stopAllAction();
      cur = null;
      idx = -1;
      play(mode === 'auto' ? FIRST : mode);
      mixer.update(0);
    },
    // 切り替えボタンから呼ぶ
    choose(m) {
      if (m !== 'auto' && !actions.has(m)) return;
      mode = m;
      if (m === 'auto') { idx = -1; play(FIRST); } else play(m);
    },
    mode: () => mode,
    update(dt) { mixer.update(dt); },
  };
}

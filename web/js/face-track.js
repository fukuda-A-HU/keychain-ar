// 内カメラで顔を見つけて、目の位置（画面の中心から見た位置。単位はメートル）を返す。
// 顔の検出は MediaPipe の Face Detector（Apache-2.0）。試作のため、ライブラリとモデルは配布元から読み込む
const MP_VER = '1.4.0';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

// 端末ごとの違いは仮の値（試作）
const IPD = 0.063;          // 両目の間の距離（m）
const CAM_FOV_LONG = 68;    // 内カメラの画角（長い辺、度）
const CAM_ABOVE = 0.006;    // 内カメラが画面の上のふちからどれだけ上にあるか（m）

export async function startFaceTrack({ screen, flip = false }) {
  const video = document.createElement('video');
  Object.assign(video, { muted: true, playsInline: true, autoplay: true });
  video.setAttribute('playsinline', '');
  video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(video);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30, max: 30 } },
  });
  video.srcObject = stream;
  await video.play().catch(() => {});

  const { FilesetResolver, FaceDetector } = await import(/* @vite-ignore */ `${MP_BASE}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  const make = (delegate) => FaceDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.5,
  });
  const detector = await make('GPU').catch(() => make('CPU'));

  let lastTs = -1;
  let found = null; // { x, y, z }（m）。画面の右・上・手前が正
  let seenAt = 0;

  // 毎フレーム呼ぶ。新しい映像があれば顔を探して目の位置を更新する
  function update() {
    if (video.readyState < 2 || !video.videoWidth) return;
    const ts = performance.now();
    if (video.currentTime === lastTs) return;
    lastTs = video.currentTime;
    const r = detector.detectForVideo(video, ts);
    const d = r?.detections?.[0];
    const kp = d?.keypoints;
    if (!kp || kp.length < 2) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    const f = (Math.max(vw, vh) / 2) / Math.tan((CAM_FOV_LONG / 2) * Math.PI / 180);
    // 0: 右目、1: 左目（画像の中の位置、0〜1）
    const ex = ((kp[0].x + kp[1].x) / 2 - 0.5) * vw;
    const ey = ((kp[0].y + kp[1].y) / 2 - 0.5) * vh;
    const dpx = Math.hypot((kp[0].x - kp[1].x) * vw, (kp[0].y - kp[1].y) * vh);
    if (dpx < 4) return;
    const z = IPD * f / dpx;
    // 内カメラの映像は左右が鏡になっていない（自分が右へ動くと映像では左へ動く）
    const sx = flip ? 1 : -1;
    found = {
      x: sx * (ex / f) * z,
      y: screen().h / 2 + CAM_ABOVE - (ey / f) * z,
      z,
    };
    seenAt = ts;
  }

  return {
    update,
    // 直近 lostMs 以内に見えた目の位置（見えていなければ null）
    eye(lostMs = 800) { return found && performance.now() - seenAt < lostMs ? found : null; },
    stop() { stream.getTracks().forEach((t) => t.stop()); detector.close?.(); video.remove(); },
  };
}

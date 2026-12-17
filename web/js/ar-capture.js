// AR の画面を写真・動画にする。エンジンは描いた直後に frame() を呼ぶ（描いた絵が消える前に写すため）
const MAX_SIDE = 1280;

function pickMime() {
  if (!window.MediaRecorder) return null;
  for (const t of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']) {
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return '';
}

/**
 * size(): 元の画面の大きさ { w, h }（実ピクセル）
 * draw(ctx, w, h): いまの画面（カメラ映像＋キャラ）を ctx に描く
 * credits(): 写真・動画の下に小さく入れる表記の配列
 */
export function makeCapture({ size, draw, credits = () => [] }) {
  const comp = document.createElement('canvas');
  const ctx = comp.getContext('2d');
  let wantPhoto = null; // 次のフレームで写真を撮るときの resolve
  let rec = null;       // 録画中の { recorder, chunks }

  function fitSize() {
    const { w, h } = size();
    const s = Math.min(1, MAX_SIDE / Math.max(w, h));
    const cw = Math.round(w * s / 2) * 2, ch = Math.round(h * s / 2) * 2;
    if (comp.width !== cw || comp.height !== ch) { comp.width = cw; comp.height = ch; }
  }
  function paint() {
    ctx.clearRect(0, 0, comp.width, comp.height);
    draw(ctx, comp.width, comp.height);
    const lines = credits().filter(Boolean);
    if (lines.length) {
      const fs = Math.max(9, Math.round(comp.width / 70));
      const lh = fs * 1.3, pad = fs * 0.5;
      ctx.font = fs + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.fillRect(0, comp.height - lines.length * lh - pad * 2, comp.width, lines.length * lh + pad * 2);
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      lines.forEach((t, i) => ctx.fillText(t, comp.width / 2, comp.height - pad - (lines.length - 1 - i) * lh, comp.width - fs * 2));
    }
  }

  return {
    canRecord: () => pickMime() !== null && typeof comp.captureStream === 'function',
    recording: () => !!rec,
    // 描いた直後に毎フレーム呼ぶ
    frame() {
      if (!wantPhoto && !rec) return;
      fitSize();
      paint();
      if (wantPhoto) {
        const done = wantPhoto;
        wantPhoto = null;
        comp.toBlob((b) => done(b), 'image/jpeg', 0.92);
      }
    },
    photo() { return new Promise((resolve) => { wantPhoto = resolve; }); },
    startRec() {
      fitSize();
      paint();
      const mimeType = pickMime();
      const stream = comp.captureStream(30);
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      rec = { recorder, chunks: [] };
      recorder.ondataavailable = (e) => { if (e.data.size) rec?.chunks.push(e.data); };
      recorder.start(1000);
    },
    stopRec() {
      if (!rec) return Promise.resolve(null);
      const { recorder, chunks } = rec;
      return new Promise((resolve) => {
        recorder.onstop = () => {
          rec = null;
          recorder.stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(chunks, { type: recorder.mimeType || 'video/mp4' }));
        };
        recorder.stop();
      });
    },
  };
}

// 写真・動画を端末に保存する（共有シートから「画像を保存」などを選べる。使えないときはダウンロード）
export async function saveBlob(blob, base) {
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('webm') ? 'webm' : 'jpg';
  const file = new File([blob], base + '.' + ext, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

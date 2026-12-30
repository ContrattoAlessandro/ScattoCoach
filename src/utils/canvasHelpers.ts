import type { CapturedPhotoPayload } from '../hooks/useCamera';

/**
 * Loads an uploaded image File into display JPEG, thumbnail JPEG, and 420px ImageData.
 */
export async function processImageFile(file: File): Promise<CapturedPhotoPayload> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Impossibile leggere il file immagine selezionato.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    const maxDisplaySide = 1280;
    const scale = Math.min(1, maxDisplaySide / Math.max(srcW, srcH));
    const dispW = Math.max(1, Math.round(srcW * scale));
    const dispH = Math.max(1, Math.round(srcH * scale));

    const displayCanvas = document.createElement('canvas');
    displayCanvas.width = dispW;
    displayCanvas.height = dispH;
    const displayCtx = displayCanvas.getContext('2d', { willReadFrequently: true });
    if (!displayCtx) throw new Error('Canvas 2D non disponibile.');
    displayCtx.drawImage(img, 0, 0, dispW, dispH);
    const imageDataUrl = displayCanvas.toDataURL('image/jpeg', 0.86);
    const highResAnalysisImageData = displayCtx.getImageData(0, 0, dispW, dispH);

    const thumbW = 320;
    const thumbH = Math.max(160, Math.round((dispH / dispW) * thumbW));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    thumbCanvas.getContext('2d')?.drawImage(displayCanvas, 0, 0, thumbW, thumbH);
    const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

    const anW = 420;
    const anH = Math.max(180, Math.round((dispH / dispW) * anW));
    const anCanvas = document.createElement('canvas');
    anCanvas.width = anW;
    anCanvas.height = anH;
    const anCtx = anCanvas.getContext('2d', { willReadFrequently: true });
    if (!anCtx) throw new Error('Canvas analisi non disponibile.');
    anCtx.drawImage(displayCanvas, 0, 0, anW, anH);
    const analysisImageData = anCtx.getImageData(0, 0, anW, anH);

    return {
      imageDataUrl,
      thumbnailDataUrl,
      analysisImageData,
      highResAnalysisImageData,
      width: dispW,
      height: dispH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Generates a realistic synthetic demo photo on Canvas so users on desktop without
 * a webcam can immediately test both a problematic shot and a well-composed shot.
 */
export function generateDemoShot(variant: 'flawed' | 'great'): CapturedPhotoPayload {
  const dispW = 900;
  const dispH = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = dispW;
  canvas.height = dispH;
  const ctx = canvas.getContext('2d')!;

  if (variant === 'flawed') {
    // Dark, tilted horizon, subject cut off at the right border
    ctx.fillStyle = '#14171f';
    ctx.fillRect(0, 0, dispW, dispH);

    ctx.save();
    ctx.translate(dispW / 2, dispH / 2);
    ctx.rotate((11 * Math.PI) / 180);

    // Dim sky & dark ground with tilted horizon
    const sky = ctx.createLinearGradient(0, -700, 0, 60);
    sky.addColorStop(0, '#1c2433');
    sky.addColorStop(1, '#313a4b');
    ctx.fillStyle = sky;
    ctx.fillRect(-700, -700, 1400, 760);

    ctx.fillStyle = '#0d1016';
    ctx.fillRect(-700, 60, 1400, 700);

    // Sharp tilted horizon edge
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-700, 60);
    ctx.lineTo(700, 60);
    ctx.stroke();
    ctx.restore();

    // Cluttered object pushed against the right edge
    ctx.fillStyle = '#3f4756';
    ctx.fillRect(dispW - 85, 320, 90, 420);
  } else {
    // Golden hour landscape with straight horizon on lower third & sharp lighthouse on right power point
    const sky = ctx.createLinearGradient(0, 0, 0, dispH * 0.67);
    sky.addColorStop(0, '#1e3a8a');
    sky.addColorStop(0.55, '#f59e0b');
    sky.addColorStop(1, '#fde68a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, dispW, dispH * 0.67);

    // Soft clouds
    ctx.fillStyle = 'rgba(255, 247, 237, 0.35)';
    ctx.beginPath();
    ctx.ellipse(260, 260, 180, 42, 0, 0, Math.PI * 2);
    ctx.ellipse(540, 200, 150, 34, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sun near upper-left third
    const sunGrad = ctx.createRadialGradient(300, 410, 12, 300, 410, 140);
    sunGrad.addColorStop(0, '#fffbeb');
    sunGrad.addColorStop(0.4, 'rgba(253, 224, 71, 0.7)');
    sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(140, 250, 320, 320);

    // Sea on bottom third (straight horizon)
    const sea = ctx.createLinearGradient(0, dispH * 0.67, 0, dispH);
    sea.addColorStop(0, '#0f766e');
    sea.addColorStop(1, '#111827');
    ctx.fillStyle = sea;
    ctx.fillRect(0, dispH * 0.67, dispW, dispH * 0.33);

    // Crisp horizontal water ripples
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.38)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) {
      const y = dispH * 0.69 + i * 24;
      const w = 160 - i * 6;
      ctx.beginPath();
      ctx.moveTo(300 - w / 2, y);
      ctx.lineTo(300 + w / 2, y);
      ctx.stroke();
    }

    // Crisp subject (lighthouse + rocky promontory) at right third (x = 2/3, y ~ 1/2)
    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.moveTo(460, dispH * 0.68);
    ctx.lineTo(540, dispH * 0.62);
    ctx.lineTo(740, dispH * 0.63);
    ctx.lineTo(800, dispH * 0.68);
    ctx.closePath();
    ctx.fill();

    // Lighthouse tower with red/white crisp stripes
    const lx = 600;
    const baseY = dispH * 0.63;
    const stripes = [
      { h: 65, wBottom: 56, wTop: 48, color: '#f8fafc' },
      { h: 65, wBottom: 48, wTop: 42, color: '#dc2626' },
      { h: 65, wBottom: 42, wTop: 36, color: '#f8fafc' },
      { h: 60, wBottom: 36, wTop: 30, color: '#dc2626' },
    ];
    let currY = baseY;
    for (const s of stripes) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(lx - s.wBottom / 2, currY);
      ctx.lineTo(lx + s.wBottom / 2, currY);
      ctx.lineTo(lx + s.wTop / 2, currY - s.h);
      ctx.lineTo(lx - s.wTop / 2, currY - s.h);
      ctx.closePath();
      ctx.fill();
      currY -= s.h;
    }
    // Lantern dome
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(lx - 18, currY - 34, 36, 34);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(lx - 24, currY - 34);
    ctx.lineTo(lx + 24, currY - 34);
    ctx.lineTo(lx, currY - 62);
    ctx.closePath();
    ctx.fill();
  }

  const imageDataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const highResAnalysisImageData = ctx.getImageData(0, 0, dispW, dispH);

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 300;
  thumbCanvas.height = 400;
  thumbCanvas.getContext('2d')!.drawImage(canvas, 0, 0, 300, 400);
  const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.75);

  const anCanvas = document.createElement('canvas');
  anCanvas.width = 360;
  anCanvas.height = 480;
  const anCtx = anCanvas.getContext('2d', { willReadFrequently: true })!;
  anCtx.drawImage(canvas, 0, 0, 360, 480);
  const analysisImageData = anCtx.getImageData(0, 0, 360, 480);

  return {
    imageDataUrl,
    thumbnailDataUrl,
    analysisImageData,
    highResAnalysisImageData,
    width: dispW,
    height: dispH,
  };
}

/**
 * Shares or downloads a captured JPEG image (uses native Web Share sheet on iOS/Android when supported).
 */
export async function shareOrDownloadPhoto(imageDataUrl: string, score: number): Promise<void> {
  const filename = `scattocoach-${score.toFixed(1)}-${Date.now()}.jpg`;
  const res = await fetch(imageDataUrl);
  const blob = await res.blob();
  const file = new File([blob], filename, { type: 'image/jpeg' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: `ScattoCoach — Voto ${score.toFixed(1)}/10`,
        files: [file],
      });
      return;
    } catch {
      // User dismissed share sheet or fallback needed
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

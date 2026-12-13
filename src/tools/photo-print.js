import { buildFittedPdfFromJpegPages, printCanvasSheets } from '../core/pdf-builder.js';

const MM_TO_PX = 300 / 25.4;

const PHOTO_SIZES = {
  passport_in: { label: 'Indian Passport (35 × 45 mm)', wMm: 35, hMm: 45 },
  stamp: { label: 'Stamp Size (20 × 25 mm)', wMm: 20, hMm: 25 },
  visa_us: { label: 'US / Visa 2×2 in (51 × 51 mm)', wMm: 50.8, hMm: 50.8 },
  square_35: { label: 'Exam Square (35 × 35 mm)', wMm: 35, hMm: 35 },
  postcard_4x6: { label: 'Full Photo 4×6 in (101.6 × 152.4 mm)', wMm: 101.6, hMm: 152.4 }
};

const SHEET_SIZES = {
  '4x6': { label: '4×6 Photo Paper', wMm: 152.4, hMm: 101.6 }, // Landscape default for max grid pack
  '5x7': { label: '5×7 Photo Paper', wMm: 177.8, hMm: 127.0 },
  'a4': { label: 'A4 Photo Sheet', wMm: 210, hMm: 297 }
};

const BG_PRESETS = [
  { id: 'white', label: 'White', color: '#ffffff' },
  { id: 'skyblue', label: 'Sky Blue', color: '#e0f2fe' },
  { id: 'blue', label: 'Passport Blue', color: '#2563eb' },
  { id: 'gray', label: 'Light Gray', color: '#f1f5f9' },
  { id: 'red', label: 'Crimson Red', color: '#dc2626' },
  { id: 'transparent', label: 'Transparent', color: null },
  { id: 'keep', label: 'Keep Original', color: 'KEEP' }
];

const MODEL_URL = new URL('../../vendor/portrait/selfie_seg.onnx', import.meta.url).href;
const ULTRAFACE_URL = new URL('../../vendor/portrait/ultraface_320.onnx', import.meta.url).href;
const ORT_CDN_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';

let ortModulePromise = null;
let segSessionPromise = null;
let faceSessionPromise = null;

async function getOrtModule() {
  if (!ortModulePromise) {
    ortModulePromise = (async () => {
      const ort = await import(`${ORT_CDN_BASE}ort.wasm.min.mjs`);
      ort.env.wasm.wasmPaths = ORT_CDN_BASE;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      return ort;
    })().catch((err) => {
      ortModulePromise = null;
      throw err;
    });
  }
  return ortModulePromise;
}

async function getSegSession() {
  if (!segSessionPromise) {
    segSessionPromise = (async () => {
      const ort = await getOrtModule();
      const resp = await fetch(MODEL_URL);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all'
      });
      return { ort, session };
    })().catch((err) => {
      segSessionPromise = null;
      throw err;
    });
  }
  return segSessionPromise;
}

async function getFaceSession() {
  if (!faceSessionPromise) {
    faceSessionPromise = (async () => {
      const ort = await getOrtModule();
      const resp = await fetch(ULTRAFACE_URL);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all'
      });
      return { ort, session };
    })().catch((err) => {
      faceSessionPromise = null;
      throw err;
    });
  }
  return faceSessionPromise;
}

function boxIoU(a, b) {
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  const ua = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
  return ua > 0 ? inter / ua : 0;
}

function nmsBoxes(boxes, iouThresh = 0.3) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const box of sorted) {
    if (kept.every((k) => boxIoU(k, box) <= iouThresh)) kept.push(box);
  }
  return kept.sort((a, b) => a.x1 - b.x1);
}

/**
 * Multi-person AI Face Detector (UltraFace 1MB ONNX + native browser FaceDetector fallback).
 * Returns normalized bounding boxes [{ x1, y1, x2, y2, score }] sorted left-to-right.
 */
async function detectFacesInCanvas(rawCanvas) {
  try {
    const { ort, session } = await getFaceSession();
    const W = 320, H = 240;
    const tmp = document.createElement('canvas');
    tmp.width = W;
    tmp.height = H;
    tmp.getContext('2d').drawImage(rawCanvas, 0, 0, W, H);
    const { data } = tmp.getContext('2d').getImageData(0, 0, W, H);

    const plane = W * H;
    const arr = new Float32Array(3 * plane);
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
      arr[i] = (data[p] - 127) / 128;
      arr[plane + i] = (data[p + 1] - 127) / 128;
      arr[2 * plane + i] = (data[p + 2] - 127) / 128;
    }

    const inputName = session.inputNames[0];
    const tensor = new ort.Tensor('float32', arr, [1, 3, H, W]);
    const outMap = await session.run({ [inputName]: tensor });

    // Identify scores [1, N, 2] vs boxes [1, N, 4]
    let scoresData = null, boxesData = null;
    for (const k of session.outputNames) {
      const t = outMap[k];
      if (t.dims?.[t.dims.length - 1] === 2) scoresData = t.data;
      else if (t.dims?.[t.dims.length - 1] === 4) boxesData = t.data;
    }

    if (scoresData && boxesData) {
      const n = Math.floor(scoresData.length / 2);
      const rawFaces = [];
      for (let i = 0; i < n; i++) {
        const sc = scoresData[i * 2 + 1];
        if (sc >= 0.56) {
          const x1 = Math.max(0, Math.min(1, boxesData[i * 4]));
          const y1 = Math.max(0, Math.min(1, boxesData[i * 4 + 1]));
          const x2 = Math.max(0, Math.min(1, boxesData[i * 4 + 2]));
          const y2 = Math.max(0, Math.min(1, boxesData[i * 4 + 3]));
          if (x2 > x1 + 0.02 && y2 > y1 + 0.02) {
            rawFaces.push({ x1, y1, x2, y2, score: sc, source: 'UltraFace AI' });
          }
        }
      }
      const nms = nmsBoxes(rawFaces, 0.3);
      if (nms.length > 0) return nms;
    }
  } catch {
    // fallback below
  }

  // Fallback to browser native FaceDetector API if available (Chrome/Edge desktop)
  if ('FaceDetector' in window) {
    try {
      const det = new window.FaceDetector({ fastMode: false, maxDetectedFaces: 12 });
      const res = await det.detect(rawCanvas);
      const W = rawCanvas.width || 1, H = rawCanvas.height || 1;
      return (res || []).map((f) => ({
        x1: Math.max(0, f.boundingBox.x / W),
        y1: Math.max(0, f.boundingBox.y / H),
        x2: Math.min(1, (f.boundingBox.x + f.boundingBox.width) / W),
        y2: Math.min(1, (f.boundingBox.y + f.boundingBox.height) / H),
        score: 0.9,
        source: 'Native Face AI'
      })).sort((a, b) => a.x1 - b.x1);
    } catch {
      // ignore
    }
  }
  return [];
}

/**
 * Crops a tight ISO/Passport Head-to-Shoulders portrait from any full-body or group photo
 * given a normalized face bounding box { x1, y1, x2, y2 }.
 */
function cropPassportFromFace(rawCanvas, face, targetAspect = 35 / 45) {
  const W = rawCanvas.width;
  const H = rawCanvas.height;
  const fw = Math.max(24, (face.x2 - face.x1) * W);
  const fh = Math.max(28, (face.y2 - face.y1) * H);
  const fcx = ((face.x1 + face.x2) * 0.5) * W;
  const fcy = ((face.y1 + face.y2) * 0.5) * H;

  // Passport proportions: shoulders span ~2.75x face width; top headroom ~0.62x face height
  const cropW = Math.min(W, Math.max(fw * 2.75, fh * 2.45 * targetAspect));
  const cropH = Math.min(H, cropW / targetAspect);
  const finalW = Math.min(cropW, cropH * targetAspect);

  const sx = Math.max(0, Math.min(W - finalW, fcx - finalW * 0.5));
  const sy = Math.max(0, Math.min(H - cropH, face.y1 * H - fh * 0.62));

  // Preserve strict portrait aspect ratio when upscaling small faces from group photos
  const minOutScale = Math.max(1, 300 / Math.min(finalW, cropH));
  const outW = Math.max(240, Math.round(finalW * minOutScale));
  const outH = Math.max(300, Math.round(cropH * minOutScale));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rawCanvas, sx, sy, finalW, cropH, 0, 0, outW, outH);
  return {
    canvas: out,
    rect: { sx, sy, sw: finalW, sh: cropH },
    center: {
      nx: Math.max(0.15, Math.min(0.85, (fcx - sx) / (finalW || 1))),
      ny: Math.max(0.18, Math.min(0.72, (fcy - sy) / (cropH || 1))),
      rx: Math.max(0.12, (fw * 0.5) / (finalW || 1)),
      ry: Math.max(0.10, (fh * 0.5) / (cropH || 1))
    }
  };
}

/**
 * Upscales small cropped portraits to 300-DPI-ready size (>=640px wide),
 * applies fast edge-preserving skin/noise smoothing + unsharp detail boost.
 */
function enhancePortraitQuality(srcCanvas, strength = 65) {
  const minW = 640;
  const maxW = 960;
  const scale = srcCanvas.width < minW
    ? (minW / srcCanvas.width)
    : srcCanvas.width > maxW
      ? (maxW / srcCanvas.width)
      : 1;
  const w = Math.max(64, Math.round(srcCanvas.width * scale));
  const h = Math.max(64, Math.round(srcCanvas.height * scale));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, w, h);

  if (strength <= 0) return out;

  const img = ctx.getImageData(0, 0, w, h);
  const src = img.data;
  const dst = new Uint8ClampedArray(src.length);
  const norm = Math.max(0, Math.min(1, strength / 100));
  const rangeTol = 16 + norm * 16; // edge-preserving threshold
  const sharpAmt = 0.28 + norm * 0.52;
  const row = w * 4;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        dst[idx] = src[idx];
        dst[idx + 1] = src[idx + 1];
        dst[idx + 2] = src[idx + 2];
        dst[idx + 3] = 255;
        continue;
      }

      const r0 = src[idx], g0 = src[idx + 1], b0 = src[idx + 2];
      // Fast 4-neighbor + center edge-preserving smooth + box mean for unsharp mask
      let sr = r0, sg = g0, sb = b0, wSum = 1;
      let mr = r0, mg = g0, mb = b0;
      const nOffsets = [-4, 4, -row, row];
      for (let k = 0; k < 4; k++) {
        const ni = idx + nOffsets[k];
        const nr = src[ni], ng = src[ni + 1], nb = src[ni + 2];
        mr += nr; mg += ng; mb += nb;
        const diff = (Math.abs(nr - r0) + Math.abs(ng - g0) + Math.abs(nb - b0)) * 0.333;
        if (diff < rangeTol) {
          const wt = 1 - diff / rangeTol;
          sr += nr * wt; sg += ng * wt; sb += nb * wt;
          wSum += wt;
        }
      }
      const smoothR = sr / wSum;
      const smoothG = sg / wSum;
      const smoothB = sb / wSum;
      const meanR = mr * 0.2;
      const meanG = mg * 0.2;
      const meanB = mb * 0.2;

      // Blend bilateral denoise + unsharp detail enhancement
      dst[idx] = Math.max(0, Math.min(255, Math.round(smoothR + sharpAmt * (r0 - meanR))));
      dst[idx + 1] = Math.max(0, Math.min(255, Math.round(smoothG + sharpAmt * (g0 - meanG))));
      dst[idx + 2] = Math.max(0, Math.min(255, Math.round(smoothB + sharpAmt * (b0 - meanB))));
      dst[idx + 3] = 255;
    }
  }
  img.data.set(dst);
  ctx.putImageData(img, 0, 0);
  return out;
}

/**
 * Suppresses neighboring faces/shoulders and keeps only the main connected foreground
 * silhouette seeded from the chosen person, removing stray hands, heads, or arms.
 */
function isolateSelectedPersonMask(maskObj, isolationMeta) {
  if (!maskObj?.mask) return maskObj;
  const S = maskObj.w;
  const H = maskObj.h;
  const mask = new Float32Array(maskObj.mask);
  const sel = isolationMeta?.seedCenter || { nx: 0.5, ny: 0.42, rx: 0.16, ry: 0.14 };
  const selRx = sel.rx || 0.16;
  const selRy = sel.ry || 0.14;

  // 1) Continuous curved Voronoi ownership against nearby overlapping neighbors
  // (smooth head-to-torso contour with zero horizontal notches + upper crown spillover fade)
  const hasNeighbors = Array.isArray(isolationMeta?.neighbors) && isolationMeta.neighbors.length > 0;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const tDown = Math.max(0, Math.min(1, (v - sel.ny) / 0.58));
    const rxCur = selRx * (1.42 + 0.72 * tDown);
    const dySel = v < sel.ny
      ? (sel.ny - v) / (selRy * 1.52)
      : Math.max(0, (v - sel.ny - selRy * 0.35) * 0.30);

    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const dSel = Math.hypot((u - sel.nx) / rxCur, dySel);

      let ownerWeight = 1;
      if (hasNeighbors) {
        for (const nb of isolationMeta.neighbors) {
          const nbDown = Math.max(0, Math.min(1, (v - nb.ny) / 0.58));
          const nbRxCur = nb.rx * (1.28 + 0.48 * nbDown);
          const dyNb = v < nb.ny
            ? (nb.ny - v) / (nb.ry * 1.38)
            : Math.max(0, (v - nb.ny - nb.ry * 0.35) * 0.38);
          const dOther = Math.hypot((u - nb.nx) / nbRxCur, dyNb);

          // In the upper-head spire zone above the subject's hair crown, bias slightly toward neighbors
          const crownBias = v < sel.ny - selRy * 1.38 ? 1.12 : 0.96;
          if (dOther < dSel * crownBias) {
            const ratio = dOther / Math.max(0.05, dSel * crownBias);
            const fade = Math.max(0, Math.min(1, (ratio - 0.80) / 0.16));
            ownerWeight = Math.min(ownerWeight, fade);
          }
        }
      }

      if (ownerWeight < 1) {
        mask[y * S + x] *= ownerWeight;
      }
    }
  }

  // 2) Keep only the connected foreground component touching the selected person's head/torso
  const plane = S * H;
  const visited = new Uint8Array(plane);
  const queue = new Int32Array(plane);
  let qH = 0, qT = 0;
  const sx1 = Math.max(0, Math.floor((sel.nx - 0.14) * S));
  const sx2 = Math.min(S - 1, Math.ceil((sel.nx + 0.14) * S));
  const sy1 = Math.max(0, Math.floor((sel.ny - 0.08) * H));
  const sy2 = Math.min(H - 1, Math.ceil(Math.min(0.95, sel.ny + 0.34) * H));

  for (let y = sy1; y <= sy2; y++) {
    for (let x = sx1; x <= sx2; x++) {
      const idx = y * S + x;
      if (!visited[idx] && mask[idx] >= 0.32) {
        visited[idx] = 1;
        queue[qT++] = idx;
      }
    }
  }

  // Only prune detached islands if we successfully anchored onto the main person
  if (qT > 12) {
    while (qH < qT) {
      const cur = queue[qH++];
      const cy = Math.floor(cur / S);
      const cx = cur - cy * S;
      if (cx > 0) {
        const n = cur - 1;
        if (!visited[n] && mask[n] >= 0.18) { visited[n] = 1; queue[qT++] = n; }
      }
      if (cx < S - 1) {
        const n = cur + 1;
        if (!visited[n] && mask[n] >= 0.18) { visited[n] = 1; queue[qT++] = n; }
      }
      if (cy > 0) {
        const n = cur - S;
        if (!visited[n] && mask[n] >= 0.18) { visited[n] = 1; queue[qT++] = n; }
      }
      if (cy < H - 1) {
        const n = cur + S;
        if (!visited[n] && mask[n] >= 0.18) { visited[n] = 1; queue[qT++] = n; }
      }
    }
    for (let i = 0; i < plane; i++) {
      if (!visited[i]) mask[i] = 0;
    }
  }

  // 3) Soft 3x3 edge feather on boundary pixels only (reduces 256px stair-step along hair)
  const feathered = new Float32Array(mask);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      const c = mask[i];
      if (c > 0.04 && c < 0.96) {
        feathered[i] = (c * 4 + mask[i - 1] + mask[i + 1] + mask[i - S] + mask[i + S]) / 8;
      }
    }
  }

  return { w: S, h: H, mask: feathered, engine: maskObj.engine };
}

function makeThumbFromBox(rawCanvas, face) {
  const { canvas } = cropPassportFromFace(rawCanvas, face, 1);
  const t = document.createElement('canvas');
  t.width = 72;
  t.height = 72;
  t.getContext('2d').drawImage(canvas, 0, 0, 72, 72);
  return t.toDataURL('image/jpeg', 0.8);
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode photo.')); };
    img.src = url;
  });
}

function imageToBoundedCanvas(img, maxDim = 1400) {
  const sc = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}

/**
 * Fallback Pure-JS Border-Flood & Studio Backdrop Remover
 * Protects center head/torso zone while removing connected edge-touching backdrops cleanly.
 */
function computeHeuristicPortraitMask(srcCanvas, feather = 50) {
  const w = 256;
  const h = 256;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  tmp.getContext('2d').drawImage(srcCanvas, 0, 0, w, h);
  const d = tmp.getContext('2d').getImageData(0, 0, w, h).data;

  // Estimate dominant border background color from top, left, and right border pixels
  const samples = [];
  for (let x = 0; x < w; x += 2) {
    for (let y of [1, 4, 8]) {
      const p = (y * w + x) * 4;
      samples.push([d[p], d[p + 1], d[p + 2]]);
    }
  }
  for (let y = 0; y < Math.round(h * 0.72); y += 2) {
    for (let x of [1, 4, w - 2, w - 5]) {
      const p = (y * w + x) * 4;
      samples.push([d[p], d[p + 1], d[p + 2]]);
    }
  }
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  const bgR = rs[mid] || 220;
  const bgG = gs[mid] || 220;
  const bgB = bs[mid] || 220;

  const tol = 28 + (feather / 100) * 46;
  const bgVisited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;

  const pushIfBg = (x, y) => {
    const i = y * w + x;
    if (bgVisited[i]) return;
    const p = i * 4;
    const dist = Math.hypot(d[p] - bgR, d[p + 1] - bgG, d[p + 2] - bgB);
    // Protect center face/eyes/nose core from accidental flood bleed
    const nx = x / w, ny = y / h;
    const inCore = Math.hypot((nx - 0.5) * 1.6, (ny - 0.38) * 1.3) < 0.17;
    if (dist <= tol && !inCore) {
      bgVisited[i] = 1;
      queue[tail++] = i;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (head < tail) {
    const cur = queue[head++];
    const cy = Math.floor(cur / w);
    const cx = cur - cy * w;
    if (cx > 0) pushIfBg(cx - 1, cy);
    if (cx < w - 1) pushIfBg(cx + 1, cy);
    if (cy > 0) pushIfBg(cx, cy - 1);
    if (cy < h - 1) pushIfBg(cx, cy + 1);
  }

  const mask = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    mask[i] = bgVisited[i] ? 0 : 1;
  }

  // Smooth 3x3 feather pass
  const blurred = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      blurred[i] = (
        mask[i - w - 1] + 2 * mask[i - w] + mask[i - w + 1] +
        2 * mask[i - 1] + 4 * mask[i] + 2 * mask[i + 1] +
        mask[i + w - 1] + 2 * mask[i + w] + mask[i + w + 1]
      ) / 16;
    }
  }
  return { w, h, mask: blurred, engine: 'Studio Matte' };
}

/**
 * Runs offline MediaPipe Selfie Segmentation ONNX (451KB) when supported by WASM runtime,
 * falling back seamlessly to Studio Matte if any browser/op constraint occurs.
 */
async function computePortraitMask(srcCanvas, sensitivity = 55) {
  try {
    const { ort, session } = await getSegSession();
    const S = 256;
    const tmp = document.createElement('canvas');
    tmp.width = S;
    tmp.height = S;
    tmp.getContext('2d').drawImage(srcCanvas, 0, 0, S, S);
    const { data } = tmp.getContext('2d').getImageData(0, 0, S, S);

    const inputName = session.inputNames[0];
    const dims = session.inputMetadata?.[inputName]?.dimensions || [1, 3, S, S];
    const isNhwc = dims.length === 4 && dims[3] === 3;

    let tensor;
    if (isNhwc) {
      const arr = new Float32Array(S * S * 3);
      for (let i = 0, p = 0; i < S * S; i++, p += 4) {
        arr[i * 3] = data[p] / 255;
        arr[i * 3 + 1] = data[p + 1] / 255;
        arr[i * 3 + 2] = data[p + 2] / 255;
      }
      tensor = new ort.Tensor('float32', arr, [1, S, S, 3]);
    } else {
      const plane = S * S;
      const arr = new Float32Array(3 * plane);
      for (let i = 0, p = 0; i < plane; i++, p += 4) {
        arr[i] = data[p] / 255;
        arr[plane + i] = data[p + 1] / 255;
        arr[2 * plane + i] = data[p + 2] / 255;
      }
      tensor = new ort.Tensor('float32', arr, [1, 3, S, S]);
    }

    const outMap = await session.run({ [inputName]: tensor });
    const outTensor = outMap[session.outputNames[0]];
    const rawOut = outTensor.data;
    const plane = S * S;
    const mask = new Float32Array(plane);

    // Handle either single-channel [1,1,256,256] or 2-class [1,2,256,256] / [1,256,256,2]
    const thresh = 0.46 - (sensitivity - 50) * 0.004;
    if (rawOut.length === plane) {
      let minV = Infinity, maxV = -Infinity;
      for (let i = 0; i < plane; i++) {
        if (rawOut[i] < minV) minV = rawOut[i];
        if (rawOut[i] > maxV) maxV = rawOut[i];
      }
      const isLogits = minV < -0.01 || maxV > 1.01;
      for (let i = 0; i < plane; i++) {
        const prob = isLogits ? (1 / (1 + Math.exp(-rawOut[i]))) : rawOut[i];
        mask[i] = Math.max(0, Math.min(1, (prob - thresh) / 0.16));
      }
    } else if (rawOut.length === plane * 2) {
      const isNhwcOut = outTensor.dims?.[3] === 2;
      for (let i = 0; i < plane; i++) {
        const bg = isNhwcOut ? rawOut[i * 2] : rawOut[i];
        const fg = isNhwcOut ? rawOut[i * 2 + 1] : rawOut[plane + i];
        const prob = 1 / (1 + Math.exp(bg - fg));
        mask[i] = Math.max(0, Math.min(1, (prob - thresh) / 0.16));
      }
    } else {
      return computeHeuristicPortraitMask(srcCanvas, sensitivity);
    }

    // Snap clear foreground opaque, then flood-fill from top/left/right borders
    // so any interior torso/shirt/face pocket inside the silhouette becomes 100% solid.
    const solidThresh = 0.52;
    for (let i = 0; i < plane; i++) {
      if (mask[i] >= solidThresh) mask[i] = 1;
      else if (mask[i] <= 0.14) mask[i] = 0;
    }

    const outerBg = new Uint8Array(plane);
    const bfsQ = new Int32Array(plane);
    let qH = 0, qT = 0;
    const seedBg = (idx) => {
      if (!outerBg[idx] && mask[idx] < 0.25) {
        outerBg[idx] = 1;
        bfsQ[qT++] = idx;
      }
    };
    for (let x = 0; x < S; x++) seedBg(x);
    for (let y = 0; y < S; y++) { seedBg(y * S); seedBg(y * S + S - 1); }
    while (qH < qT) {
      const cur = bfsQ[qH++];
      const cy = Math.floor(cur / S), cx = cur - cy * S;
      if (cx > 0) seedBg(cur - 1);
      if (cx < S - 1) seedBg(cur + 1);
      if (cy > 0) seedBg(cur - S);
      if (cy < S - 1) seedBg(cur + S);
    }
    for (let i = 0; i < plane; i++) {
      if (!outerBg[i]) mask[i] = 1;
    }

    return { w: S, h: S, mask, engine: 'SelfieSeg ONNX AI' };
  } catch {
    return computeHeuristicPortraitMask(srcCanvas, sensitivity);
  }
}

function buildCutoutCanvas(srcCanvas, maskObj) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;

  // Create smooth alpha mask canvas at 256x256, then upscale cleanly onto full portrait!
  const mCanvas = document.createElement('canvas');
  mCanvas.width = maskObj.w;
  mCanvas.height = maskObj.h;
  const mCtx = mCanvas.getContext('2d');
  const mImg = mCtx.createImageData(maskObj.w, maskObj.h);
  for (let i = 0; i < maskObj.mask.length; i++) {
    const p = i * 4;
    mImg.data[p] = 255;
    mImg.data[p + 1] = 255;
    mImg.data[p + 2] = 255;
    mImg.data[p + 3] = Math.round(maskObj.mask[i] * 255);
  }
  mCtx.putImageData(mImg, 0, 0);

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  ctx.drawImage(srcCanvas, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mCanvas, 0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  return out;
}

export function mountPhotoPrintTool(container, { setActions, toast }) {
  const state = {
    rawCanvas: null, // Full uploaded picture / family photo
    members: [], // [{ id, label, faceBox, thumbUrl }]
    selectedMemberId: 'full', // 'full' | number
    rawCroppedCanvas: null, // Cropped member canvas before HD upgrade
    srcCanvas: null, // Active portrait canvas (with HD upgrade if enabled)
    baseMaskObj: null, // Latest 256x256 portrait alpha mask + engine
    touchDelta: null, // Float32Array(256*256) persistent brush erase/restore edits
    isolationMeta: null, // Neighbor barriers + subject seed center
    cutoutCanvas: null,
    maskEngine: '—',
    photoName: 'Passport-Photo',
    viewMode: 'sheet', // 'sheet' | 'single' | 'pick'
    brushMode: 'none', // 'none' | 'erase' | 'restore'
    brushSize: 18,
    activeSheetIdx: 0,
    zoomMode: 'fit', // 'fit' | 'fill' | 'percent'
    zoomPct: 100,
    settings: {
      photoPreset: 'passport_in',
      sheetKey: '4x6',
      copies: 8,
      autoFitMax: true,
      bgId: 'white',
      customBgColor: '#ffffff',
      sensitivity: 55,
      hdUpgrade: true,
      hdClarity: 65,
      isolateSubject: true,
      cropZoomPct: 100,
      shiftY: 0,
      brightness: 0,
      contrast: 0,
      border: true,
      cutMarks: true,
      addNameDate: false,
      personName: 'RAHUL KUMAR',
      photoDate: 'DOP: ' + new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
    }
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="dropzone" id="ppDropzone" tabindex="0" role="button" aria-label="Upload customer portrait or family photo">
          <strong>+ Drop Any Photo or Family Pic</strong>
          <span>AI detects faces, isolates 1 member &amp; formats Passport Sheets</span>
          <div style="margin-top:8px; display:flex; justify-content:center; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnPpPick">Choose Photo</button>
            <button type="button" class="btn btn-sm" id="btnPpSample">Sample Portrait</button>
            <button type="button" class="btn btn-sm" id="btnPpFamily">👨‍👩‍👧 Family Photo</button>
          </div>
          <input type="file" id="ppFileInput" accept="image/*" hidden />
        </div>

        <div class="card" id="ppMembersCard" hidden style="padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <strong id="ppMembersTitle" style="font-size:12.5px;">Select Person for Passport</strong>
            <button type="button" class="btn btn-sm" id="btnPpPickOnPhoto" title="Click directly on any face in the original photo">🎯 Pick on Photo</button>
          </div>
          <div id="ppMembersList" style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;"></div>
        </div>

        <div class="card settings-bar">
          <div class="field">
            <label for="ppPhotoSize">Photo Size</label>
            <select id="ppPhotoSize">
              <option value="passport_in" selected>Passport (35 × 45 mm)</option>
              <option value="stamp">Stamp Size (20 × 25 mm)</option>
              <option value="visa_us">US / Visa 2×2 in (51 × 51 mm)</option>
              <option value="square_35">Square Form (35 × 35 mm)</option>
              <option value="postcard_4x6">Full 4×6 Print</option>
            </select>
          </div>
          <div class="field">
            <label for="ppSheetKey">Print Paper</label>
            <select id="ppSheetKey">
              <option value="4x6" selected>4×6 Photo Paper</option>
              <option value="5x7">5×7 Photo Paper</option>
              <option value="a4">A4 Photo Sheet</option>
            </select>
          </div>
          <div class="field">
            <label for="ppCopies">Copies (<span id="ppCopiesHint">Auto Max</span>)</label>
            <div style="display:flex; gap:6px; align-items:center;">
              <input type="number" id="ppCopies" min="1" max="60" value="8" style="width:74px; padding:5px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
              <label class="page-check" style="font-size:11.5px;"><input type="checkbox" id="ppAutoMax" checked /> Max Fit</label>
            </div>
          </div>
          <div class="field">
            <label for="ppSens">Bg Edge Cut (<span id="ppSensLbl">55</span>)</label>
            <input type="range" id="ppSens" min="15" max="90" value="55" />
          </div>
        </div>

        <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:12.5px;">Backdrop Color &amp; Studio Framing</strong>
            <span id="ppEngineTag" style="font-size:11px; color:var(--accent); font-weight:600;">AI Ready</span>
          </div>
          <div id="ppBgSwatches" style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;"></div>
          <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="ppHdUpgrade" checked /> ✨ HD Quality Upgrade</label>
            <label class="slider-item" style="min-width:110px; flex:0 1 130px;">Clarity <input type="range" id="ppHdClarity" min="0" max="100" value="65" /></label>
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="ppIsolatePerson" checked /> 🧍 Auto Remove Other Faces/Hands</label>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; padding-top:6px; border-top:1px dashed var(--border);">
            <span style="font-size:11.5px; font-weight:600; color:var(--text-muted);">Touch-Up:</span>
            <button type="button" class="btn btn-sm" id="ppBrushErase" title="Erase stray hand, shoulder, or object in Single Cutout view">🧹 Erase Hand/Obj</button>
            <button type="button" class="btn btn-sm" id="ppBrushRestore" title="Restore accidentally erased hair or shoulder">🖌 Restore</button>
            <label class="slider-item" style="min-width:90px; flex:0 1 105px;">Size <input type="range" id="ppBrushSize" min="6" max="42" value="18" /></label>
            <button type="button" class="btn btn-sm" id="ppBrushReset">Reset</button>
          </div>
          <div class="slider-row" style="gap:10px;">
            <label class="slider-item">Zoom <input type="range" id="ppCropZoom" min="100" max="220" value="100" /></label>
            <label class="slider-item">Shift Y <input type="range" id="ppShiftY" min="-35" max="35" value="0" /></label>
            <label class="slider-item">Bright <input type="range" id="ppBright" min="-30" max="30" value="0" /></label>
            <label class="slider-item">Contrast <input type="range" id="ppContrast" min="-30" max="30" value="0" /></label>
          </div>
          <div style="display:flex; gap:12px; flex-wrap:wrap;">
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="ppBorder" checked /> Photo Border</label>
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="ppCutMarks" checked /> Scissor Marks</label>
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="ppAddNameDate" /> Name &amp; Date Strip (Govt Exam)</label>
          </div>
          <div id="ppNameDateFields" hidden style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <input type="text" id="ppPersonName" value="RAHUL KUMAR" placeholder="Applicant Name" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <input type="text" id="ppPhotoDate" placeholder="DOP: 13/12/2026" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <div class="mode-tabs" id="ppViewTabs">
              <button type="button" class="mode-tab active" data-view="sheet">Print Sheet</button>
              <button type="button" class="mode-tab" data-view="single">Single Cutout</button>
              <button type="button" class="mode-tab" data-view="pick">Pick Person</button>
            </div>
            <button type="button" class="btn btn-sm" id="ppPrevSheet" disabled>◀</button>
            <span id="ppSheetLabel" style="font-size:12px; color:var(--text-muted); min-width:74px; text-align:center;">Sheet 0/0</span>
            <button type="button" class="btn btn-sm" id="ppNextSheet" disabled>▶</button>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Photo Sheet Zoom">
              <button type="button" class="btn btn-sm active" id="ppZoomFit" disabled>Fit</button>
              <button type="button" class="btn btn-sm" id="ppZoomFill" disabled>Fill</button>
              <button type="button" class="btn btn-sm" id="ppZoomOut" disabled>−</button>
              <label class="zoom-input-wrap" title="Custom zoom %">
                <input type="number" id="ppZoomPct" class="zoom-input" min="25" max="500" step="5" value="100" list="zoomPresetsPp" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsPp">
                <option value="50"></option><option value="75"></option><option value="100"></option><option value="150"></option><option value="200"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="ppZoomIn" disabled>+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="ppStage">
          <div class="stage-placeholder" id="ppPlaceholder">
            <strong>Studio Photo &amp; Passport Sheet Ready</strong>
            <p>Upload a portrait photo or click <b>Try Sample Portrait</b> to test AI background removal, studio colors, Name+Date strip, and 4×6 / A4 print sheets.</p>
          </div>
          <div class="crop-canvas-wrap" id="ppCanvasWrap" hidden>
            <canvas id="ppCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot" id="ppFooter">
          <span id="ppFootLeft">Passport Studio · 300 DPI</span>
          <span id="ppFootRight">—</span>
        </div>
      </div>
    </div>
  `;

  // DOM refs
  const dropzone = container.querySelector('#ppDropzone');
  const fileInput = container.querySelector('#ppFileInput');
  const membersCard = container.querySelector('#ppMembersCard');
  const membersTitle = container.querySelector('#ppMembersTitle');
  const membersList = container.querySelector('#ppMembersList');
  const selPhotoSize = container.querySelector('#ppPhotoSize');
  const selSheetKey = container.querySelector('#ppSheetKey');
  const inpCopies = container.querySelector('#ppCopies');
  const chkAutoMax = container.querySelector('#ppAutoMax');
  const copiesHint = container.querySelector('#ppCopiesHint');
  const rngSens = container.querySelector('#ppSens');
  const lblSens = container.querySelector('#ppSensLbl');
  const engineTag = container.querySelector('#ppEngineTag');
  const swatchesEl = container.querySelector('#ppBgSwatches');
  const chkHdUpgrade = container.querySelector('#ppHdUpgrade');
  const rngHdClarity = container.querySelector('#ppHdClarity');
  const chkIsolatePerson = container.querySelector('#ppIsolatePerson');
  const btnBrushErase = container.querySelector('#ppBrushErase');
  const btnBrushRestore = container.querySelector('#ppBrushRestore');
  const rngBrushSize = container.querySelector('#ppBrushSize');
  const btnBrushReset = container.querySelector('#ppBrushReset');
  const rngCropZoom = container.querySelector('#ppCropZoom');
  const rngShiftY = container.querySelector('#ppShiftY');
  const rngBright = container.querySelector('#ppBright');
  const rngContrast = container.querySelector('#ppContrast');
  const chkBorder = container.querySelector('#ppBorder');
  const chkCutMarks = container.querySelector('#ppCutMarks');
  const chkNameDate = container.querySelector('#ppAddNameDate');
  const nameDateFields = container.querySelector('#ppNameDateFields');
  const inpPersonName = container.querySelector('#ppPersonName');
  const inpPhotoDate = container.querySelector('#ppPhotoDate');
  inpPhotoDate.value = state.settings.photoDate;

  const viewTabs = container.querySelector('#ppViewTabs');
  const btnPrevSheet = container.querySelector('#ppPrevSheet');
  const btnNextSheet = container.querySelector('#ppNextSheet');
  const lblSheet = container.querySelector('#ppSheetLabel');
  const btnZoomFit = container.querySelector('#ppZoomFit');
  const btnZoomFill = container.querySelector('#ppZoomFill');
  const btnZoomOut = container.querySelector('#ppZoomOut');
  const inpZoomPct = container.querySelector('#ppZoomPct');
  const btnZoomIn = container.querySelector('#ppZoomIn');
  const stage = container.querySelector('#ppStage');
  const placeholder = container.querySelector('#ppPlaceholder');
  const canvasWrap = container.querySelector('#ppCanvasWrap');
  const ppCanvas = container.querySelector('#ppCanvas');
  const footLeft = container.querySelector('#ppFootLeft');
  const footRight = container.querySelector('#ppFootRight');

  function renderSwatches() {
    swatchesEl.innerHTML = '';
    for (const p of BG_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${state.settings.bgId === p.id ? 'btn-primary' : ''}`;
      btn.dataset.bg = p.id;
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.style.gap = '5px';
      const dot = p.color && p.color !== 'KEEP'
        ? `<span style="width:12px; height:12px; border-radius:999px; background:${p.color}; border:1px solid rgba(100,116,139,0.5);"></span>`
        : p.id === 'transparent'
          ? '<span style="width:12px; height:12px; border-radius:999px; background:repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%) 50% / 6px 6px; border:1px solid #94a3b8;"></span>'
          : '';
      btn.innerHTML = `${dot}<span>${p.label}</span>`;
      btn.addEventListener('click', () => {
        state.settings.bgId = p.id;
        renderSwatches();
        renderAllOutputs();
      });
      swatchesEl.appendChild(btn);
    }
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.value = state.settings.customBgColor;
    picker.title = 'Custom Background Color';
    picker.style.cssText = 'width:28px; height:26px; padding:0; border:1px solid var(--border); border-radius:6px; cursor:pointer;';
    picker.addEventListener('input', () => {
      state.settings.bgId = 'custom';
      state.settings.customBgColor = picker.value;
      renderSwatches();
      renderAllOutputs();
    });
    swatchesEl.appendChild(picker);
  }

  function getSinglePlacement(pw, ph, fgW, fgH) {
    const stripH = state.settings.addNameDate ? Math.round(ph * 0.16) : 0;
    const drawAreaH = ph - stripH;
    const baseScale = Math.max(pw / fgW, drawAreaH / fgH) * (state.settings.cropZoomPct / 100);
    const dw = fgW * baseScale;
    const dh = fgH * baseScale;
    const dx = (pw - dw) / 2;
    const dy = (drawAreaH - dh) / 2 + (state.settings.shiftY / 100) * drawAreaH;
    return { stripH, drawAreaH, dx, dy, dw, dh };
  }

  function composeSinglePhotoCanvas() {
    if (!state.srcCanvas) return null;
    const pSize = PHOTO_SIZES[state.settings.photoPreset] || PHOTO_SIZES.passport_in;
    const pw = Math.round(pSize.wMm * MM_TO_PX);
    const ph = Math.round(pSize.hMm * MM_TO_PX);
    const isTransparent = state.settings.bgId === 'transparent';

    const out = document.createElement('canvas');
    out.width = pw;
    out.height = ph;
    const ctx = out.getContext('2d', { alpha: isTransparent });

    if (!isTransparent) {
      let bgHex = '#ffffff';
      if (state.settings.bgId === 'custom') bgHex = state.settings.customBgColor;
      else {
        const found = BG_PRESETS.find((x) => x.id === state.settings.bgId);
        if (found?.color && found.color !== 'KEEP') bgHex = found.color;
      }
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, pw, ph);
    }

    const fg = (state.settings.bgId === 'keep' || !state.cutoutCanvas) ? state.srcCanvas : state.cutoutCanvas;
    const { stripH, dx, dy, dw, dh } = getSinglePlacement(pw, ph, fg.width, fg.height);

    const b = 100 + state.settings.brightness * 1.4;
    const c = 100 + state.settings.contrast * 1.5;
    ctx.save();
    if (b !== 100 || c !== 100) ctx.filter = `brightness(${b}%) contrast(${c}%)`;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fg, dx, dy, dw, dh);
    ctx.restore();

    if (state.settings.addNameDate && stripH > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, ph - stripH, pw, stripH);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(1, Math.round(pw / 350));
      ctx.beginPath();
      ctx.moveTo(0, ph - stripH);
      ctx.lineTo(pw, ph - stripH);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const f1 = Math.max(11, Math.round(stripH * 0.42));
      ctx.font = `700 ${f1}px sans-serif`;
      ctx.fillText((state.settings.personName || 'NAME').toUpperCase(), pw / 2, ph - stripH * 0.68, pw - 14);
      ctx.font = `600 ${Math.max(10, Math.round(stripH * 0.34))}px sans-serif`;
      ctx.fillText((state.settings.photoDate || '').toUpperCase(), pw / 2, ph - stripH * 0.28, pw - 14);
    }

    if (state.settings.border) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(2, Math.round(pw / 180));
      ctx.strokeRect(1, 1, pw - 2, ph - 2);
    }

    return out;
  }

  function composePrintSheets(singlePhotoCanvas) {
    if (!singlePhotoCanvas) return [];
    const sheetSpec = SHEET_SIZES[state.settings.sheetKey] || SHEET_SIZES['4x6'];
    const pSize = PHOTO_SIZES[state.settings.photoPreset] || PHOTO_SIZES.passport_in;

    const sw = Math.round(sheetSpec.wMm * MM_TO_PX);
    const sh = Math.round(sheetSpec.hMm * MM_TO_PX);
    const pw = singlePhotoCanvas.width;
    const ph = singlePhotoCanvas.height;

    const pad = Math.round(2.5 * MM_TO_PX);
    const gap = Math.round(2.0 * MM_TO_PX);

    // Check normal vs rotated orientation for photo size to maximize sheet yield cleanly
    const colsN = Math.max(1, Math.floor((sw - pad * 2 + gap) / (pw + gap)));
    const rowsN = Math.max(1, Math.floor((sh - pad * 2 + gap) / (ph + gap)));
    const perSheet = colsN * rowsN;

    if (state.settings.autoFitMax) {
      state.settings.copies = perSheet;
      inpCopies.value = String(perSheet);
      copiesHint.textContent = `${colsN}×${rowsN} = ${perSheet}/sheet`;
    } else {
      copiesHint.textContent = `${perSheet}/sheet fit`;
    }

    const totalCopies = Math.max(1, Math.min(80, Number(state.settings.copies) || perSheet));
    const sheets = [];

    for (let start = 0; start < totalCopies; start += perSheet) {
      const countHere = Math.min(perSheet, totalCopies - start);
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sw, sh);

      const usedCols = Math.min(colsN, countHere);
      const usedRows = Math.ceil(countHere / colsN);
      const gridW = usedCols * pw + (usedCols - 1) * gap;
      const gridH = usedRows * ph + (usedRows - 1) * gap;
      const ox = Math.round((sw - gridW) / 2);
      const oy = Math.round((sh - gridH) / 2);

      for (let i = 0; i < countHere; i++) {
        const row = Math.floor(i / colsN);
        const col = i % colsN;
        const x = ox + col * (pw + gap);
        const y = oy + row * (ph + gap);
        ctx.drawImage(singlePhotoCanvas, x, y);

        if (state.settings.cutMarks) {
          ctx.save();
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          const m = 12;
          [[x, y, 1, 1], [x + pw, y, -1, 1], [x, y + ph, 1, -1], [x + pw, y + ph, -1, -1]].forEach(([cx, cy, sx, sy]) => {
            ctx.beginPath();
            ctx.moveTo(cx - sx * m, cy); ctx.lineTo(cx - sx * 2, cy);
            ctx.moveTo(cx, cy - sy * m); ctx.lineTo(cx, cy - sy * 2);
            ctx.stroke();
          });
          ctx.restore();
        }
      }

      if (pSize.wMm <= 52) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '20px sans-serif';
        ctx.fillText(`${pSize.label} · ${sheetSpec.label} · ${countHere} photos`, 28, sh - 18);
      }
      sheets.push(c);
    }
    return sheets;
  }

  let cachedSingle = null;
  let cachedSheets = [];

  function updateTopActions() {
    const has = !!state.srcCanvas;
    const pgLbl = cachedSheets.length ? ` (${cachedSheets.length})` : '';
    setActions([
      { id: 'ppSavePhoto', label: `⬇ Cutout ${state.settings.bgId === 'transparent' ? 'PNG' : 'JPG'}`, className: 'btn', disabled: !has, onClick: downloadSingleCutout },
      { id: 'ppPrint', label: `🖨 Print${pgLbl}`, className: 'btn', disabled: !has, onClick: printSheets },
      { id: 'ppSavePdf', label: `⬇ Save Print PDF${pgLbl}`, className: 'btn btn-success', disabled: !has, onClick: savePdfSheets }
    ]);
  }

  function applyZoom() {
    if (state.zoomMode === 'fit') {
      stage.classList.remove('zoom-scroll');
      ppCanvas.classList.remove('zoom-actual');
      ppCanvas.style.width = '';
      ppCanvas.style.height = '';
    } else if (state.zoomMode === 'fill') {
      stage.classList.add('zoom-scroll');
      ppCanvas.classList.add('zoom-actual');
      const availW = Math.max(160, stage.clientWidth - 32);
      const ratio = ppCanvas.height / (ppCanvas.width || 1);
      ppCanvas.style.width = `${Math.round(availW)}px`;
      ppCanvas.style.height = `${Math.round(availW * ratio)}px`;
    } else {
      stage.classList.add('zoom-scroll');
      ppCanvas.classList.add('zoom-actual');
      const s = state.zoomPct / 100;
      ppCanvas.style.width = `${Math.max(40, Math.round(ppCanvas.width * s))}px`;
      ppCanvas.style.height = `${Math.max(40, Math.round(ppCanvas.height * s))}px`;
    }
  }

  function renderAllOutputs() {
    cachedSingle = composeSinglePhotoCanvas();
    cachedSheets = composePrintSheets(cachedSingle);

    const has = !!cachedSingle;
    btnZoomFit.disabled = !has;
    btnZoomFill.disabled = !has;
    btnZoomOut.disabled = !has;
    inpZoomPct.disabled = !has;
    btnZoomIn.disabled = !has;
    btnZoomFit.classList.toggle('active', state.zoomMode === 'fit');
    btnZoomFill.classList.toggle('active', state.zoomMode === 'fill');
    inpZoomPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpZoomPct.value = String(state.zoomPct);
    viewTabs.querySelectorAll('.mode-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === state.viewMode);
    });

    if (!has) {
      placeholder.hidden = false;
      canvasWrap.hidden = true;
      btnPrevSheet.disabled = true;
      btnNextSheet.disabled = true;
      lblSheet.textContent = 'Sheet 0/0';
      footRight.textContent = '—';
      updateTopActions();
      return;
    }

    placeholder.hidden = true;
    canvasWrap.hidden = false;

    const showSheet = state.viewMode === 'sheet';
    const showPick = state.viewMode === 'pick';
    state.activeSheetIdx = Math.max(0, Math.min(cachedSheets.length - 1, state.activeSheetIdx));
    btnPrevSheet.disabled = !showSheet || state.activeSheetIdx <= 0;
    btnNextSheet.disabled = !showSheet || state.activeSheetIdx >= cachedSheets.length - 1;
    lblSheet.textContent = showSheet
      ? `Sheet ${state.activeSheetIdx + 1}/${cachedSheets.length}`
      : showPick ? 'Pick Face' : 'Cutout';

    if (showPick && state.rawCanvas) {
      ppCanvas.width = state.rawCanvas.width;
      ppCanvas.height = state.rawCanvas.height;
      const pCtx = ppCanvas.getContext('2d');
      pCtx.drawImage(state.rawCanvas, 0, 0);
      // Overlay clickable AI-detected face boxes
      state.members.forEach((m, idx) => {
        const fb = m.faceBox;
        const x = fb.x1 * ppCanvas.width;
        const y = fb.y1 * ppCanvas.height;
        const bw = (fb.x2 - fb.x1) * ppCanvas.width;
        const bh = (fb.y2 - fb.y1) * ppCanvas.height;
        const isSel = m.id === state.selectedMemberId;
        pCtx.save();
        pCtx.strokeStyle = isSel ? '#10b981' : '#3b82f6';
        pCtx.lineWidth = Math.max(3, Math.round(ppCanvas.width / 220));
        pCtx.strokeRect(x, y, bw, bh);
        const tagW = Math.max(92, Math.round(ppCanvas.width * 0.11));
        const tagH = Math.max(26, Math.round(ppCanvas.width * 0.032));
        pCtx.fillStyle = isSel ? '#10b981' : '#2563eb';
        pCtx.fillRect(x, Math.max(0, y - tagH), tagW, tagH);
        pCtx.fillStyle = '#ffffff';
        pCtx.font = `bold ${Math.round(tagH * 0.56)}px sans-serif`;
        pCtx.fillText(`Member ${idx + 1}`, x + 8, Math.max(0, y - tagH) + tagH * 0.72);
        pCtx.restore();
      });
      ppCanvas.style.cursor = 'crosshair';
      applyZoom();
      footLeft.textContent = 'Click any person or detected face box to create their Passport Photo';
      footRight.textContent = `${state.members.length} face(s) detected`;
      updateTopActions();
      return;
    }

    ppCanvas.style.cursor = (!showSheet && !showPick && state.brushMode !== 'none') ? 'crosshair' : 'default';
    btnBrushErase.classList.toggle('btn-primary', state.brushMode === 'erase');
    btnBrushRestore.classList.toggle('btn-primary', state.brushMode === 'restore');
    const target = showSheet ? cachedSheets[state.activeSheetIdx] : cachedSingle;
    ppCanvas.width = target.width;
    ppCanvas.height = target.height;
    const ctx = ppCanvas.getContext('2d');
    if (!showSheet && state.settings.bgId === 'transparent') {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, target.width, target.height);
    }
    ctx.drawImage(target, 0, 0);
    applyZoom();

    const pSize = PHOTO_SIZES[state.settings.photoPreset];
    const sheetSpec = SHEET_SIZES[state.settings.sheetKey];
    const hdText = state.srcCanvas ? ` · ${state.srcCanvas.width}×${state.srcCanvas.height}px` : '';
    footLeft.textContent = (!showSheet && state.brushMode !== 'none')
      ? `Brush Active (${state.brushMode === 'erase' ? 'Erase Hand/Obj' : 'Restore'}) · Drag on photo`
      : `${pSize.label} · ${state.maskEngine}${hdText}`;
    footRight.textContent = `${sheetSpec.label} · ${state.settings.copies} copies · ${cachedSheets.length} sheet${cachedSheets.length > 1 ? 's' : ''}`;
    updateTopActions();
  }

  function renderMembersBar() {
    if (!state.rawCanvas) {
      membersCard.hidden = true;
      return;
    }
    membersCard.hidden = false;
    membersTitle.textContent = state.members.length > 1
      ? `Family / Group (${state.members.length} members found — Pick 1)`
      : state.members.length === 1
        ? 'AI Face Auto-Framed (1 person)'
        : 'Select Member / Full Frame';
    membersList.innerHTML = '';

    state.members.forEach((m, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${state.selectedMemberId === m.id ? 'btn-primary' : ''}`;
      btn.dataset.memberId = String(m.id);
      btn.style.cssText = 'display:inline-flex; align-items:center; gap:5px; padding:3px 7px;';
      btn.innerHTML = `<img src="${m.thumbUrl}" alt="Member ${idx + 1}" style="width:24px; height:24px; border-radius:4px; object-fit:cover;" /><span>Member ${idx + 1}</span>`;
      btn.addEventListener('click', () => selectMember(m.id));
      membersList.appendChild(btn);
    });

    const fullBtn = document.createElement('button');
    fullBtn.type = 'button';
    fullBtn.className = `btn btn-sm ${state.selectedMemberId === 'full' ? 'btn-primary' : ''}`;
    fullBtn.dataset.memberId = 'full';
    fullBtn.textContent = '🖼 Full Photo';
    fullBtn.addEventListener('click', () => selectMember('full'));
    membersList.appendChild(fullBtn);
  }

  function buildIsolationMeta(cropRes, memberId) {
    if (!cropRes?.rect || memberId === 'full' || !state.rawCanvas) return null;
    const { sx, sy, sw, sh } = cropRes.rect;
    const W = state.rawCanvas.width;
    const H = state.rawCanvas.height;
    const sel = state.members.find((m) => m.id === memberId);
    if (!sel) return null;

    const neighbors = [];
    for (const m of state.members) {
      if (m.id === memberId) continue;
      const f = m.faceBox;
      const nbCx = ((f.x1 + f.x2) * 0.5) * W;
      const nbCy = ((f.y1 + f.y2) * 0.5) * H;
      const nbRx = Math.max(12, ((f.x2 - f.x1) * 0.5) * W) / (sw || 1);
      const nbRy = Math.max(14, ((f.y2 - f.y1) * 0.5) * H) / (sh || 1);
      const nx = (nbCx - sx) / (sw || 1);
      const ny = (nbCy - sy) / (sh || 1);
      // Only track neighbors whose head/shoulders lie near the crop window
      if (nx > -0.6 && nx < 1.6 && ny > -0.6 && ny < 1.4) {
        neighbors.push({ nx, ny, rx: nbRx, ry: nbRy });
      }
    }

    return {
      seedCenter: cropRes.center,
      neighbors
    };
  }

  function getMergedMaskObj() {
    if (!state.baseMaskObj) return null;
    const base = state.baseMaskObj;
    if (!state.touchDelta || state.touchDelta.length !== base.mask.length) return base;
    const merged = new Float32Array(base.mask.length);
    for (let i = 0; i < merged.length; i++) {
      merged[i] = Math.max(0, Math.min(1, base.mask[i] + state.touchDelta[i]));
    }
    return { w: base.w, h: base.h, mask: merged, engine: base.engine };
  }

  function rebuildCutoutFromMask() {
    const merged = getMergedMaskObj();
    if (!merged || !state.srcCanvas) return;
    state.cutoutCanvas = buildCutoutCanvas(state.srcCanvas, merged);
    renderAllOutputs();
  }

  async function selectMember(memberId, resetBrush = true) {
    if (!state.rawCanvas) return;
    state.selectedMemberId = memberId;
    const pSize = PHOTO_SIZES[state.settings.photoPreset] || PHOTO_SIZES.passport_in;
    const aspect = pSize.wMm / pSize.hMm;

    let cropRes = { canvas: state.rawCanvas, rect: null, center: { nx: 0.5, ny: 0.42 } };
    if (memberId !== 'full') {
      const found = state.members.find((x) => x.id === memberId);
      if (found) cropRes = cropPassportFromFace(state.rawCanvas, found.faceBox, aspect);
    }

    state.rawCroppedCanvas = cropRes.canvas;
    state.isolationMeta = buildIsolationMeta(cropRes, memberId);
    if (resetBrush) state.touchDelta = null;

    state.srcCanvas = state.settings.hdUpgrade
      ? enhancePortraitQuality(state.rawCroppedCanvas, state.settings.hdClarity)
      : state.rawCroppedCanvas;

    renderMembersBar();
    engineTag.textContent = state.settings.hdUpgrade ? 'HD Upscale + AI Cut…' : 'Removing Bg…';
    let maskObj = await computePortraitMask(state.srcCanvas, state.settings.sensitivity);
    if (state.settings.isolateSubject) {
      maskObj = isolateSelectedPersonMask(maskObj, state.isolationMeta);
    }
    state.baseMaskObj = maskObj;
    if (!state.touchDelta || state.touchDelta.length !== maskObj.mask.length) {
      state.touchDelta = new Float32Array(maskObj.mask.length);
    }
    state.maskEngine = `${maskObj.engine}${state.settings.hdUpgrade ? ' · HD' : ''}`;
    engineTag.textContent = `Active: ${state.maskEngine}`;
    if (state.viewMode === 'pick') state.viewMode = 'sheet';
    rebuildCutoutFromMask();
    const label = memberId === 'full' ? 'Full Photo' : `Member ${state.members.findIndex((m) => m.id === memberId) + 1}`;
    toast(`${label} isolated (${state.srcCanvas.width}×${state.srcCanvas.height}px · ${maskObj.engine}).`);
  }

  async function processLoadedPortrait(rawCanvas, filename, presetFaces = null) {
    state.rawCanvas = rawCanvas;
    state.photoName = filename.replace(/\.[^.]+$/, '');
    engineTag.textContent = 'Detecting faces…';

    let faces = await detectFacesInCanvas(rawCanvas);
    if ((!faces || !faces.length) && Array.isArray(presetFaces) && presetFaces.length) {
      faces = presetFaces;
    }

    state.members = (faces || []).map((f, idx) => ({
      id: idx + 1,
      label: `Member ${idx + 1}`,
      faceBox: f,
      thumbUrl: makeThumbFromBox(rawCanvas, f)
    }));

    if (state.members.length > 0) {
      // Automatically extract Member 1 cleanly to Passport Head-to-Shoulders!
      await selectMember(state.members[0].id);
    } else {
      await selectMember('full');
    }
  }

  async function reRunSegmentation() {
    if (!state.rawCroppedCanvas) return;
    state.srcCanvas = state.settings.hdUpgrade
      ? enhancePortraitQuality(state.rawCroppedCanvas, state.settings.hdClarity)
      : state.rawCroppedCanvas;
    let maskObj = await computePortraitMask(state.srcCanvas, state.settings.sensitivity);
    if (state.settings.isolateSubject) {
      maskObj = isolateSelectedPersonMask(maskObj, state.isolationMeta);
    }
    state.baseMaskObj = maskObj;
    if (!state.touchDelta || state.touchDelta.length !== maskObj.mask.length) {
      state.touchDelta = new Float32Array(maskObj.mask.length);
    }
    state.maskEngine = `${maskObj.engine}${state.settings.hdUpgrade ? ' · HD' : ''}`;
    engineTag.textContent = `Active: ${state.maskEngine}`;
    rebuildCutoutFromMask();
  }

  async function loadPortraitFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      toast('Please choose a valid photo (JPG, PNG, WEBP).');
      return;
    }
    try {
      const img = await loadImageFromBlob(file);
      await processLoadedPortrait(imageToBoundedCanvas(img, 1400), file.name);
    } catch (err) {
      toast('Photo load failed: ' + err.message);
    }
  }

  async function loadSamplePortrait() {
    const c = document.createElement('canvas');
    c.width = 620;
    c.height = 780;
    const ctx = c.getContext('2d', { alpha: false });

    // Uneven indoor wall background (to showcase AI background removal!)
    const wall = ctx.createLinearGradient(0, 0, 620, 780);
    wall.addColorStop(0, '#94a3b8');
    wall.addColorStop(1, '#64748b');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, 620, 780);

    // Coat / Shoulders silhouette
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(75, 780);
    ctx.quadraticCurveTo(95, 510, 310, 495);
    ctx.quadraticCurveTo(525, 510, 545, 780);
    ctx.closePath();
    ctx.fill();

    // White shirt collar + tie
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(235, 500);
    ctx.lineTo(310, 625);
    ctx.lineTo(385, 500);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#b91c1c';
    ctx.beginPath();
    ctx.moveTo(298, 550);
    ctx.lineTo(322, 550);
    ctx.lineTo(332, 740);
    ctx.lineTo(288, 740);
    ctx.closePath();
    ctx.fill();

    // Hair base (drawn cleanly behind head/face)
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(310, 245, 126, 125, 0, Math.PI * 0.9, Math.PI * 2.1);
    ctx.fill();

    // Neck + Head + Clean forehead hairline
    ctx.fillStyle = '#e5a97c';
    ctx.fillRect(265, 420, 90, 95);
    ctx.beginPath();
    ctx.ellipse(310, 295, 110, 140, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(310, 186, 112, 46, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Facial features
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(268, 286, 9, 0, Math.PI * 2);
    ctx.arc(352, 286, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9a3412';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(310, 355, 28, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    await processLoadedPortrait(c, 'sample-portrait.png', [
      { x1: 0.32, y1: 0.20, x2: 0.68, y2: 0.56, score: 0.99, source: 'Auto Frame' }
    ]);
  }

  async function loadSampleFamilyPhoto() {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 760;
    const ctx = c.getContext('2d', { alpha: false });

    // Outdoor / studio backdrop
    const bg = ctx.createLinearGradient(0, 0, 1200, 760);
    bg.addColorStop(0, '#bae6fd');
    bg.addColorStop(1, '#dcfce7');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1200, 760);

    const drawPerson = (cx, topY, scale, coatCol, shirtCol, skinCol, hairCol) => {
      ctx.save();
      ctx.translate(cx, topY);
      ctx.scale(scale, scale);
      // Suit
      ctx.fillStyle = coatCol;
      ctx.beginPath();
      ctx.moveTo(-140, 420);
      ctx.quadraticCurveTo(-125, 220, 0, 210);
      ctx.quadraticCurveTo(125, 220, 140, 420);
      ctx.closePath();
      ctx.fill();
      // Shirt
      ctx.fillStyle = shirtCol;
      ctx.beginPath();
      ctx.moveTo(-48, 215); ctx.lineTo(0, 310); ctx.lineTo(48, 215);
      ctx.closePath(); ctx.fill();
      // Hair back
      ctx.fillStyle = hairCol;
      ctx.beginPath();
      ctx.ellipse(0, 82, 74, 86, 0, 0, Math.PI * 2);
      ctx.fill();
      // Neck + Face
      ctx.fillStyle = skinCol;
      ctx.fillRect(-26, 155, 52, 68);
      ctx.beginPath();
      ctx.ellipse(0, 102, 62, 82, 0, 0, Math.PI * 2);
      ctx.fill();
      // Top Hair
      ctx.fillStyle = hairCol;
      ctx.beginPath();
      ctx.ellipse(0, 45, 64, 30, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      // Eyes & Smile
      ctx.fillStyle = '#0f172a';
      ctx.beginPath(); ctx.arc(-22, 95, 5, 0, Math.PI * 2); ctx.arc(22, 95, 5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#9a3412'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 132, 16, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      ctx.restore();
    };

    drawPerson(250, 165, 1.0, '#1e293b', '#f8fafc', '#e5a97c', '#0f172a');
    drawPerson(610, 185, 0.96, '#be123c', '#fef3c7', '#eab38c', '#1e1b4b');
    drawPerson(950, 250, 0.84, '#0369a1', '#ffffff', '#f0bf99', '#27272a');

    // Add a protruding neighbor sleeve + hand near Member 2's left crop border
    // to prove automatic neighbor suppression & detached-hand cleanup!
    ctx.save();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(435, 425, 62, 34, 14);
    ctx.fill();
    ctx.fillStyle = '#e5a97c';
    ctx.beginPath();
    ctx.ellipse(506, 442, 22, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    await processLoadedPortrait(c, 'family-group-photo.png', [
      { x1: 250 / 1200 - 0.055, y1: 185 / 760, x2: 250 / 1200 + 0.055, y2: 345 / 760, score: 0.98, source: 'Family Member 1' },
      { x1: 610 / 1200 - 0.052, y1: 205 / 760, x2: 610 / 1200 + 0.052, y2: 360 / 760, score: 0.97, source: 'Family Member 2' },
      { x1: 950 / 1200 - 0.048, y1: 268 / 760, x2: 950 / 1200 + 0.048, y2: 405 / 760, score: 0.96, source: 'Family Member 3' }
    ]);
  }

  function downloadSingleCutout() {
    if (!cachedSingle) return;
    const isPng = state.settings.bgId === 'transparent';
    cachedSingle.toBlob((blob) => {
      if (!blob) return;
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = `${state.photoName}-${state.settings.photoPreset}.${isPng ? 'png' : 'jpg'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 3000);
      toast('Saved single studio portrait!');
    }, isPng ? 'image/png' : 'image/jpeg', 0.94);
  }

  async function printSheets() {
    if (!cachedSheets.length) return;
    try {
      toast('Preparing Photo Print sheet…');
      await printCanvasSheets(cachedSheets);
    } catch (err) {
      toast('Print failed: ' + err.message);
    }
  }

  async function savePdfSheets() {
    if (!cachedSheets.length) return;
    try {
      const pxToPt = (px) => (px / MM_TO_PX) * (72 / 25.4);
      const jpegs = [];
      for (const c of cachedSheets) {
        const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.94));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        jpegs.push({ w: c.width, h: c.height, pageW: pxToPt(c.width), pageH: pxToPt(c.height), bytes });
      }
      const pdfBlob = buildFittedPdfFromJpegPages(jpegs);
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CyberCafe-Passport-${state.settings.sheetKey}-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Saved ${cachedSheets.length}-sheet Photo Print PDF!`);
    } catch (err) {
      toast('PDF save failed: ' + err.message);
    }
  }

  // Event listeners
  container.querySelector('#btnPpPick').addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  container.querySelector('#btnPpSample').addEventListener('click', (e) => { e.stopPropagation(); loadSamplePortrait(); });
  container.querySelector('#btnPpFamily').addEventListener('click', (e) => { e.stopPropagation(); loadSampleFamilyPhoto(); });
  container.querySelector('#btnPpPickOnPhoto').addEventListener('click', () => {
    if (!state.rawCanvas) return;
    state.viewMode = 'pick';
    renderAllOutputs();
  });
  // Interactive Canvas Click (Pick Face) + Touch-Up Brush (Single Cutout Erase/Restore)
  let brushPainting = false;
  let lastBrushPt = null;
  let brushRafPending = false;

  const paintBrushAt = (clientX, clientY) => {
    if (state.viewMode !== 'single' || state.brushMode === 'none' || !state.baseMaskObj || !state.srcCanvas || !cachedSingle) return;
    const rect = ppCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((clientX - rect.left) / rect.width) * ppCanvas.width;
    const py = ((clientY - rect.top) / rect.height) * ppCanvas.height;

    const { dx, dy, dw, dh } = getSinglePlacement(cachedSingle.width, cachedSingle.height, state.srcCanvas.width, state.srcCanvas.height);
    const S = state.baseMaskObj.w;
    const H = state.baseMaskObj.h;
    const gx = ((px - dx) / (dw || 1)) * S;
    const gy = ((py - dy) / (dh || 1)) * H;

    if (!state.touchDelta || state.touchDelta.length !== S * H) {
      state.touchDelta = new Float32Array(S * H);
    }

    const rMask = Math.max(2.5, state.brushSize * 0.48);
    const sign = state.brushMode === 'erase' ? -1 : 1;

    const stamp = (cx, cy) => {
      const x1 = Math.max(0, Math.floor(cx - rMask));
      const x2 = Math.min(S - 1, Math.ceil(cx + rMask));
      const y1 = Math.max(0, Math.floor(cy - rMask));
      const y2 = Math.min(H - 1, Math.ceil(cy + rMask));
      for (let y = y1; y <= y2; y++) {
        for (let x = x1; x <= x2; x++) {
          const dist = Math.hypot(x - cx, y - cy);
          if (dist <= rMask) {
            const strength = Math.max(0.35, 1 - dist / rMask);
            const idx = y * S + x;
            state.touchDelta[idx] = Math.max(-1, Math.min(1, state.touchDelta[idx] + sign * strength * 0.95));
          }
        }
      }
    };

    if (lastBrushPt) {
      const steps = Math.max(1, Math.ceil(Math.hypot(gx - lastBrushPt.gx, gy - lastBrushPt.gy) / Math.max(1, rMask * 0.35)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        stamp(lastBrushPt.gx + (gx - lastBrushPt.gx) * t, lastBrushPt.gy + (gy - lastBrushPt.gy) * t);
      }
    } else {
      stamp(gx, gy);
    }
    lastBrushPt = { gx, gy };

    if (!brushRafPending) {
      brushRafPending = true;
      requestAnimationFrame(() => {
        brushRafPending = false;
        rebuildCutoutFromMask();
      });
    }
  };

  ppCanvas.addEventListener('pointerdown', (e) => {
    if (state.viewMode !== 'single' || state.brushMode === 'none') return;
    e.preventDefault();
    brushPainting = true;
    lastBrushPt = null;
    ppCanvas.setPointerCapture?.(e.pointerId);
    paintBrushAt(e.clientX, e.clientY);
  });
  ppCanvas.addEventListener('pointermove', (e) => {
    if (!brushPainting) return;
    paintBrushAt(e.clientX, e.clientY);
  });
  const endBrushStroke = () => {
    brushPainting = false;
    lastBrushPt = null;
  };
  ppCanvas.addEventListener('pointerup', endBrushStroke);
  ppCanvas.addEventListener('pointercancel', endBrushStroke);

  ppCanvas.addEventListener('click', async (e) => {
    if (state.viewMode !== 'pick' || !state.rawCanvas) return;
    const rect = ppCanvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    // Check if user clicked inside any detected member face box
    const hit = state.members.find((m) => nx >= m.faceBox.x1 - 0.02 && nx <= m.faceBox.x2 + 0.02 && ny >= m.faceBox.y1 - 0.02 && ny <= m.faceBox.y2 + 0.02);
    if (hit) {
      await selectMember(hit.id);
      return;
    }
    // Otherwise create a custom Passport member centered right where the user clicked!
    const boxW = Math.min(0.24, Math.max(0.11, 0.14));
    const boxH = Math.min(0.32, boxW * (state.rawCanvas.width / (state.rawCanvas.height || 1)) * 1.15);
    const customBox = {
      x1: Math.max(0, nx - boxW / 2),
      y1: Math.max(0, ny - boxH / 2),
      x2: Math.min(1, nx + boxW / 2),
      y2: Math.min(1, ny + boxH / 2),
      score: 1,
      source: 'Manual Pick'
    };
    const newId = (state.members[state.members.length - 1]?.id || 0) + 1;
    state.members.push({
      id: newId,
      label: `Member ${newId}`,
      faceBox: customBox,
      thumbUrl: makeThumbFromBox(state.rawCanvas, customBox)
    });
    await selectMember(newId);
  });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault(); dropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.[0]) loadPortraitFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) loadPortraitFile(f);
  });

  selPhotoSize.addEventListener('change', () => {
    state.settings.photoPreset = selPhotoSize.value;
    if (state.rawCanvas && state.selectedMemberId !== 'full') selectMember(state.selectedMemberId);
    else renderAllOutputs();
  });
  selSheetKey.addEventListener('change', () => { state.settings.sheetKey = selSheetKey.value; renderAllOutputs(); });
  chkAutoMax.addEventListener('change', () => { state.settings.autoFitMax = chkAutoMax.checked; renderAllOutputs(); });
  inpCopies.addEventListener('input', () => {
    state.settings.autoFitMax = false;
    chkAutoMax.checked = false;
    state.settings.copies = Math.max(1, Math.min(80, Math.round(Number(inpCopies.value) || 1)));
    renderAllOutputs();
  });
  rngSens.addEventListener('input', () => {
    state.settings.sensitivity = Number(rngSens.value);
    lblSens.textContent = rngSens.value;
  });
  rngSens.addEventListener('change', reRunSegmentation);

  chkHdUpgrade.addEventListener('change', () => {
    state.settings.hdUpgrade = chkHdUpgrade.checked;
    reRunSegmentation();
  });
  rngHdClarity.addEventListener('change', () => {
    state.settings.hdClarity = Number(rngHdClarity.value);
    reRunSegmentation();
  });
  chkIsolatePerson.addEventListener('change', () => {
    state.settings.isolateSubject = chkIsolatePerson.checked;
    reRunSegmentation();
  });
  const setBrushMode = (mode) => {
    state.brushMode = state.brushMode === mode ? 'none' : mode;
    if (state.brushMode !== 'none' && state.srcCanvas) {
      state.viewMode = 'single';
    }
    renderAllOutputs();
  };
  btnBrushErase.addEventListener('click', () => setBrushMode('erase'));
  btnBrushRestore.addEventListener('click', () => setBrushMode('restore'));
  rngBrushSize.addEventListener('input', () => { state.brushSize = Number(rngBrushSize.value); });
  btnBrushReset.addEventListener('click', () => {
    if (state.touchDelta) state.touchDelta.fill(0);
    rebuildCutoutFromMask();
    toast('Touch-up brush strokes reset.');
  });

  rngCropZoom.addEventListener('input', () => { state.settings.cropZoomPct = Number(rngCropZoom.value); renderAllOutputs(); });
  rngShiftY.addEventListener('input', () => { state.settings.shiftY = Number(rngShiftY.value); renderAllOutputs(); });
  rngBright.addEventListener('input', () => { state.settings.brightness = Number(rngBright.value); renderAllOutputs(); });
  rngContrast.addEventListener('input', () => { state.settings.contrast = Number(rngContrast.value); renderAllOutputs(); });
  chkBorder.addEventListener('change', () => { state.settings.border = chkBorder.checked; renderAllOutputs(); });
  chkCutMarks.addEventListener('change', () => { state.settings.cutMarks = chkCutMarks.checked; renderAllOutputs(); });
  chkNameDate.addEventListener('change', () => {
    state.settings.addNameDate = chkNameDate.checked;
    nameDateFields.hidden = !chkNameDate.checked;
    renderAllOutputs();
  });
  inpPersonName.addEventListener('input', () => { state.settings.personName = inpPersonName.value; renderAllOutputs(); });
  inpPhotoDate.addEventListener('input', () => { state.settings.photoDate = inpPhotoDate.value; renderAllOutputs(); });

  viewTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.mode-tab[data-view]');
    if (!b) return;
    state.viewMode = b.dataset.view;
    renderAllOutputs();
  });
  btnPrevSheet.addEventListener('click', () => { if (state.activeSheetIdx > 0) { state.activeSheetIdx--; renderAllOutputs(); } });
  btnNextSheet.addEventListener('click', () => { if (state.activeSheetIdx < cachedSheets.length - 1) { state.activeSheetIdx++; renderAllOutputs(); } });

  btnZoomFit.addEventListener('click', () => { state.zoomMode = 'fit'; renderAllOutputs(); });
  btnZoomFill.addEventListener('click', () => { state.zoomMode = 'fill'; renderAllOutputs(); });
  const applyCustomZoom = () => {
    state.zoomMode = 'percent';
    state.zoomPct = Math.max(25, Math.min(500, Math.round(Number(inpZoomPct.value) || 100)));
    renderAllOutputs();
  };
  inpZoomPct.addEventListener('change', applyCustomZoom);
  inpZoomPct.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCustomZoom(); inpZoomPct.blur(); } });
  btnZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = [...steps].reverse().find((s) => s < cur) ?? steps[0];
    renderAllOutputs();
  });
  btnZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = steps.find((s) => s > cur) ?? steps[steps.length - 1];
    renderAllOutputs();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnZoomIn.click(); else btnZoomOut.click();
  }, { passive: false });

  renderSwatches();
  updateTopActions();
}

import { getAiModelSnapshot, scoreCandidateRaw } from './crop-ai-learner.js';

/**
 * Pure-JS AI-Grade Document Scanner & CamScan Enhancement Engine
 * - Multi-channel RGB + Luminance Sobel edge map
 * - Gradient-guided Hough Transform + Foreground-Mask Quad Proposals
 * - 8-D Feature Extractor scored by Self-Learning Crop AI
 * - Catmull-Rom Bicubic Perspective Homography Warp
 * - CamScanner-style Modes:
 *   - original: Raw perspective crop
 *   - lighten: Soft RGB shadow & cast removal (preserves natural photo/skin tones)
 *   - magic: Per-channel white-balanced paper normalization + vivid color/text clarity
 *   - grayscale: Shadow-free, white-balanced monochrome document scan
 *   - bw: Sauvola adaptive binarization + 3x3 despeckle cleanup
 */

export function defaultQuad() {
  return [
    { x: 0.05, y: 0.05 },
    { x: 0.95, y: 0.05 },
    { x: 0.95, y: 0.95 },
    { x: 0.05, y: 0.95 }
  ];
}

export function fullQuad() {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 }
  ];
}

export function orderQuad(pts) {
  if (!pts || pts.length !== 4) return defaultQuad();
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );
  let tlIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }
  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4]
  ];
}

function expandQuad(quad, pad = 0.012) {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  return quad.map((p) => ({
    x: Math.max(0, Math.min(1, cx + (p.x - cx) * (1 + pad))),
    y: Math.max(0, Math.min(1, cy + (p.y - cy) * (1 + pad)))
  }));
}

function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    a += q[i].x * q[j].y - q[j].x * q[i].y;
  }
  return Math.abs(a) * 0.5;
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function isConvexQuad(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (Math.abs(c) < 1e-6) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function angleDiffDeg(a, b) {
  let d = Math.abs(a - b) % 180;
  if (d > 90) d = 180 - d;
  return d;
}

function intersectHoughLines(l1, l2) {
  const det = l1.cos * l2.sin - l2.cos * l1.sin;
  if (Math.abs(det) < 1e-4) return null;
  return {
    x: (l1.rho * l2.sin - l2.rho * l1.sin) / det,
    y: (l1.cos * l2.rho - l2.cos * l1.rho) / det
  };
}

function buildAnalysisMap(source) {
  const srcW = source.naturalWidth || source.videoWidth || source.width;
  const srcH = source.naturalHeight || source.videoHeight || source.height;
  const maxWork = 220;
  const scale = Math.min(1, maxWork / Math.max(srcW, srcH));
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const gray = new Float32Array(w * h);
  const chR = new Float32Array(w * h);
  const chG = new Float32Array(w * h);
  const chB = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    chR[i] = data[p];
    chG[i] = data[p + 1];
    chB[i] = data[p + 2];
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  const borderR = [], borderG = [], borderB = [];
  const bw = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < bw || x >= w - bw || y < bw || y >= h - bw) {
        const i = y * w + x;
        borderR.push(chR[i]);
        borderG.push(chG[i]);
        borderB.push(chB[i]);
      }
    }
  }
  borderR.sort((a, b) => a - b);
  borderG.sort((a, b) => a - b);
  borderB.sort((a, b) => a - b);
  const mid = Math.floor(borderR.length / 2);
  const bgR = borderR[mid], bgG = borderG[mid], bgB = borderB[mid];
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

  const smooth = new Float32Array(gray);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      smooth[i] = (
        gray[i - w - 1] + 2 * gray[i - w] + gray[i - w + 1] +
        2 * gray[i - 1] + 4 * gray[i] + 2 * gray[i + 1] +
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1]
      ) / 16;
    }
  }

  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  const rgbMag = new Float32Array(w * h);

  let sumMag = 0;
  let maxMag = 0;

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const vx =
        -smooth[i - w - 1] + smooth[i - w + 1] -
        2 * smooth[i - 1] + 2 * smooth[i + 1] -
        smooth[i + w - 1] + smooth[i + w + 1];
      const vy =
        -smooth[i - w - 1] - 2 * smooth[i - w] - smooth[i - w + 1] +
        smooth[i + w - 1] + 2 * smooth[i + w] + smooth[i + w + 1];

      const rx = -chR[i - 1] + chR[i + 1];
      const ry = -chR[i - w] + chR[i + w];
      const gxx = -chG[i - 1] + chG[i + 1];
      const gyy = -chG[i - w] + chG[i + w];
      const bx = -chB[i - 1] + chB[i + 1];
      const by = -chB[i - w] + chB[i + w];
      const rM = Math.max(Math.hypot(rx, ry), Math.hypot(gxx, gyy), Math.hypot(bx, by)) * 2.5;

      const mL = Math.hypot(vx, vy);
      const m = Math.max(mL, rM * 0.85);

      gx[i] = vx;
      gy[i] = vy;
      mag[i] = m;
      rgbMag[i] = rM;
      sumMag += m;
      if (m > maxMag) maxMag = m;
    }
  }

  const edgeThresh = Math.max((sumMag / (w * h)) * 1.4, maxMag * 0.055, 11);
  return { w, h, data, gray, smooth, chR, chG, chB, bgR, bgG, bgB, bgLum, gx, gy, mag, rgbMag, edgeThresh };
}

function computeQuadFeaturesOnMap(map, normQuad) {
  const { w, h, smooth, chR, chG, chB, bgR, bgG, bgB, bgLum, gx, gy, rgbMag, edgeThresh } = map;
  const pts = orderQuad(normQuad).map((p) => ({
    x: p.x * (w - 1),
    y: p.y * (h - 1)
  }));
  const center = {
    x: (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25,
    y: (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25
  };

  let minCov = 1;
  let sumCov = 0;
  let sumOut = 0;
  let sumRgb = 0;
  let sumInternal = 0;

  for (let sIdx = 0; sIdx < 4; sIdx++) {
    const a = pts[sIdx];
    const b = pts[(sIdx + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 12) return [0, 0, 0, 0, 1, 0, 0, 0];

    let nx = -dy / len;
    let ny = dx / len;
    const mx = (a.x + b.x) * 0.5 - center.x;
    const my = (a.y + b.y) * 0.5 - center.y;
    if (nx * mx + ny * my < 0) {
      nx = -nx;
      ny = -ny;
    }

    const SAMPLES = 28;
    let edgeHits = 0;
    let outwardSum = 0;
    let rgbStepSum = 0;
    let sameBrightCount = 0;

    for (let s = 1; s < SAMPLES; s++) {
      const f = s / SAMPLES;
      const px = a.x + dx * f;
      const py = a.y + dy * f;

      let bestProj = 0;
      let bestRgb = 0;
      for (let off = -2; off <= 2; off++) {
        const sx = Math.round(px + nx * off);
        const sy = Math.round(py + ny * off);
        if (sx >= 1 && sx < w - 1 && sy >= 1 && sy < h - 1) {
          const i = sy * w + sx;
          const proj = Math.abs(gx[i] * nx + gy[i] * ny);
          const rm = rgbMag[i];
          if (proj > bestProj) bestProj = proj;
          if (rm > bestRgb) bestRgb = rm;
        }
      }
      if (Math.max(bestProj, bestRgb * 0.85) >= edgeThresh * 0.8) edgeHits++;

      const ix = Math.max(0, Math.min(w - 1, Math.round(px - nx * 5)));
      const iy = Math.max(0, Math.min(h - 1, Math.round(py - ny * 5)));
      const iIn = iy * w + ix;
      const inLum = smooth[iIn];

      const ox = Math.round(px + nx * 5);
      const oy = Math.round(py + ny * 5);
      let outLum = bgLum, outR = bgR, outG = bgG, outB = bgB;
      if (ox >= 0 && ox < w && oy >= 0 && oy < h) {
        const iOut = oy * w + ox;
        outLum = smooth[iOut];
        outR = chR[iOut]; outG = chG[iOut]; outB = chB[iOut];
      }

      const colorDist = Math.hypot(chR[iIn] - outR, chG[iIn] - outG, chB[iIn] - outB);
      rgbStepSum += Math.min(1, colorDist / 90);

      if (inLum > outLum + 8) {
        outwardSum += Math.min(1, (inLum - outLum) / 55);
      } else if (Math.abs(inLum - outLum) < 16 && inLum > 125 && outLum > 125) {
        sameBrightCount++;
      } else {
        outwardSum += Math.min(0.4, Math.abs(inLum - outLum) / 80);
      }
    }

    const denom = SAMPLES - 1;
    const cov = edgeHits / denom;
    if (cov < minCov) minCov = cov;
    sumCov += cov;
    sumOut += outwardSum / denom;
    sumRgb += rgbStepSum / denom;
    sumInternal += sameBrightCount / denom;
  }

  const area = quadArea(normQuad);

  let orthoSum = 0;
  for (let k = 0; k < 4; k++) {
    const pPrev = pts[(k + 3) % 4];
    const pCur = pts[k];
    const pNext = pts[(k + 1) % 4];
    const v1x = pPrev.x - pCur.x, v1y = pPrev.y - pCur.y;
    const v2x = pNext.x - pCur.x, v2y = pNext.y - pCur.y;
    const cosA = Math.abs((v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1));
    orthoSum += Math.max(0, 1 - cosA * 1.5);
  }

  let innerCorners = 0;
  for (const p of normQuad) {
    if (p.x > 0.015 && p.x < 0.985 && p.y > 0.015 && p.y < 0.985) innerCorners++;
  }

  return [
    sumCov * 0.25,
    minCov,
    sumOut * 0.25,
    sumRgb * 0.25,
    sumInternal * 0.25,
    Math.pow(area, 0.55),
    orthoSum * 0.25,
    innerCorners * 0.25
  ];
}

export function extractQuadFeaturesForSource(source, normQuad) {
  const srcW = source.naturalWidth || source.videoWidth || source.width;
  const srcH = source.naturalHeight || source.videoHeight || source.height;
  if (!srcW || !srcH) return [0, 0, 0, 0, 0, 0, 0, 0];
  const map = buildAnalysisMap(source);
  return computeQuadFeaturesOnMap(map, normQuad);
}

function generateHoughProposals(map) {
  const { w, h, gx, gy, mag, edgeThresh } = map;
  const N_THETA = 180;
  const RHO_STEP = 2;
  const maxRho = Math.ceil(Math.hypot(w, h));
  const rhoOffset = Math.ceil(maxRho / RHO_STEP);
  const nRho = rhoOffset * 2 + 1;

  const cosT = new Float32Array(N_THETA);
  const sinT = new Float32Array(N_THETA);
  for (let t = 0; t < N_THETA; t++) {
    const rad = (t * Math.PI) / 180;
    cosT[t] = Math.cos(rad);
    sinT[t] = Math.sin(rad);
  }

  const acc = new Float32Array(N_THETA * nRho);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const m = mag[idx];
      if (m < edgeThresh) continue;

      let ang = Math.round((Math.atan2(gy[idx], gx[idx]) * 180) / Math.PI);
      ang = ((ang % 180) + 180) % 180;
      const weight = Math.min(1.6, 0.75 + 0.5 * (m / (edgeThresh * 2)));

      for (let dt = -7; dt <= 7; dt++) {
        const t = (ang + dt + 180) % 180;
        const rho = x * cosT[t] + y * sinT[t];
        const rIdx = Math.round(rho / RHO_STEP) + rhoOffset;
        if (rIdx >= 0 && rIdx < nRho) {
          acc[t * nRho + rIdx] += weight * (1 - Math.abs(dt) * 0.07);
        }
      }
    }
  }

  const candidates = [];
  for (let t = 0; t < N_THETA; t++) {
    for (let r = 1; r < nRho - 1; r++) {
      const v = acc[t * nRho + r];
      if (v < 12) continue;

      let isPeak = true;
      for (let dt = -5; dt <= 5 && isPeak; dt++) {
        const tt = (t + dt + 180) % 180;
        for (let dr = -4; dr <= 4; dr++) {
          if (dt === 0 && dr === 0) continue;
          const rr = r + dr;
          if (rr >= 0 && rr < nRho && acc[tt * nRho + rr] > v) {
            isPeak = false;
            break;
          }
        }
      }
      if (isPeak) {
        candidates.push({
          t,
          rho: (r - rhoOffset) * RHO_STEP,
          cos: cosT[t],
          sin: sinT[t],
          votes: v
        });
      }
    }
  }

  candidates.sort((a, b) => b.votes - a.votes);
  const topLines = candidates.slice(0, 38);
  if (topLines.length < 4) return [];

  const minSep = Math.min(w, h) * 0.22;
  const cx = w * 0.5, cy = h * 0.5;
  const pairs = [];
  for (let i = 0; i < topLines.length; i++) {
    for (let j = i + 1; j < topLines.length; j++) {
      const l1 = topLines[i], l2 = topLines[j];
      if (angleDiffDeg(l1.t, l2.t) > 14) continue;
      const d1 = l1.cos * cx + l1.sin * cy - l1.rho;
      const d2 = l2.cos * cx + l2.sin * cy - l2.rho;
      if (Math.abs(d1 - d2) < minSep) continue;
      pairs.push([l1, l2]);
    }
  }

  const proposals = [];
  for (let p = 0; p < pairs.length; p++) {
    const [a1, a2] = pairs[p];
    const angA = a1.t;
    for (let q = p + 1; q < pairs.length; q++) {
      const [b1, b2] = pairs[q];
      const angDiff = angleDiffDeg(angA, b1.t);
      if (angDiff < 68 || angDiff > 112) continue;

      const c1 = intersectHoughLines(a1, b1);
      const c2 = intersectHoughLines(a1, b2);
      const c3 = intersectHoughLines(a2, b2);
      const c4 = intersectHoughLines(a2, b1);
      if (!c1 || !c2 || !c3 || !c4) continue;

      const rawPts = [c1, c2, c3, c4];
      if (rawPts.some((pt) => pt.x < -w * 0.05 || pt.x > w * 1.05 || pt.y < -h * 0.05 || pt.y > h * 1.05)) {
        continue;
      }

      const clampedPts = rawPts.map((pt) => ({
        x: Math.max(0, Math.min(w - 1, pt.x)),
        y: Math.max(0, Math.min(h - 1, pt.y))
      }));

      const ordered = orderQuad(clampedPts);
      if (!isConvexQuad(ordered)) continue;

      const normQ = ordered.map((pt) => ({ x: pt.x / (w - 1), y: pt.y / (h - 1) }));
      const area = quadArea(normQ);
      if (area < 0.14 || area > 0.97) continue;

      let badAngle = false;
      for (let k = 0; k < 4; k++) {
        const pPrev = ordered[(k + 3) % 4];
        const pCur = ordered[k];
        const pNext = ordered[(k + 1) % 4];
        const v1x = pPrev.x - pCur.x, v1y = pPrev.y - pCur.y;
        const v2x = pNext.x - pCur.x, v2y = pNext.y - pCur.y;
        const cosA = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
        if (Math.abs(cosA) > 0.50) { badAngle = true; break; }
      }
      if (badAngle) continue;

      const features = computeQuadFeaturesOnMap(map, normQ);
      // Allow dimmer 4th edge (e.g. laminated sleeve top) so AI scorer can rank full-card candidates
      if (features[1] < 0.12 || features[0] < 0.34) continue;

      proposals.push({ quad: normQ, features });
    }
  }
  return proposals;
}

function convexHull(points) {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function fitQuadToHull(hull) {
  if (hull.length < 4) return null;
  if (hull.length === 4) return orderQuad(hull);

  const pick = (fn) => {
    let best = hull[0];
    let bestVal = -Infinity;
    for (const p of hull) {
      const v = fn(p);
      if (v > bestVal) { bestVal = v; best = p; }
    }
    return best;
  };

  let q = [
    pick((p) => -(p.x + p.y)),
    pick((p) => p.x - p.y),
    pick((p) => p.x + p.y),
    pick((p) => p.y - p.x)
  ];

  const winding = cross(q[3], q[0], q[1]) >= 0 ? 1 : -1;
  for (let pass = 0; pass < 3; pass++) {
    for (let k = 0; k < 4; k++) {
      const prev = q[(k + 3) % 4];
      const next = q[(k + 1) % 4];
      let bestP = q[k];
      let bestTri = -Infinity;
      for (const p of hull) {
        const tri = winding * cross(prev, p, next);
        if (tri > bestTri) {
          bestTri = tri;
          bestP = p;
        }
      }
      q[k] = bestP;
    }
  }

  const uniq = new Set(q.map((p) => `${p.x},${p.y}`));
  if (uniq.size < 4) return null;
  return orderQuad(q);
}

function generateForegroundProposal(map) {
  const { w, h, data, gray, bgR, bgG, bgB, bgLum } = map;
  const dist = new Float32Array(w * h);
  let maxDist = 0;
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const d = Math.hypot(r - bgR, g - bgG, b - bgB) * 0.7 + Math.abs(gray[i] - bgLum) * 0.6;
    dist[i] = d;
    if (d > maxDist) maxDist = d;
  }

  if (maxDist <= 38) return null;

  const fgThresh = Math.max(26, maxDist * 0.26);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (dist[i] >= fgThresh) mask[i] = 1;

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let largestPts = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const start = y * w + x;
      if (!mask[start] || visited[start]) continue;
      let head = 0, tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      const comp = [];
      while (head < tail) {
        const cur = queue[head++];
        const cy = Math.floor(cur / w);
        const cx = cur - cy * w;
        comp.push({ x: cx, y: cy });
        for (const nb of [cur - 1, cur + 1, cur - w, cur + w]) {
          if (nb >= 0 && nb < w * h && mask[nb] && !visited[nb]) {
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
      if (comp.length > largestPts.length) largestPts = comp;
    }
  }

  if (largestPts.length <= w * h * 0.1) return null;
  const q = fitQuadToHull(convexHull(largestPts));
  if (!q) return null;
  const normQ = q.map((p) => ({ x: p.x / (w - 1), y: p.y / (h - 1) }));
  const area = quadArea(normQ);
  if (area < 0.14 || area > 0.96) return null;

  return {
    quad: normQ,
    features: computeQuadFeaturesOnMap(map, normQ)
  };
}

export function analyzeDocument(source) {
  const srcW = source.naturalWidth || source.videoWidth || source.width;
  const srcH = source.naturalHeight || source.videoHeight || source.height;
  if (!srcW || !srcH) {
    const q = defaultQuad();
    return { quad: q, features: [0, 0, 0, 0, 0, 0, 0, 0], candidatesCount: 0, detectorUsed: 'Fallback', mlConfidence: null };
  }

  const map = buildAnalysisMap(source);
  const proposals = generateHoughProposals(map);
  const fgProp = generateForegroundProposal(map);
  if (fgProp) proposals.push(fgProp);

  if (!proposals.length) {
    const q = defaultQuad();
    return {
      quad: q,
      features: computeQuadFeaturesOnMap(map, q),
      candidatesCount: 0,
      detectorUsed: 'Fallback',
      mlConfidence: null
    };
  }

  const model = getAiModelSnapshot();
  let best = proposals[0];
  let bestScore = -Infinity;
  for (const prop of proposals) {
    const s = scoreCandidateRaw(prop.features, model);
    if (s > bestScore) {
      bestScore = s;
      best = prop;
    }
  }

  const expanded = expandQuad(best.quad, 0.012);
  return {
    quad: expanded,
    features: computeQuadFeaturesOnMap(map, expanded),
    candidatesCount: proposals.length,
    detectorUsed: 'Heuristic AI',
    mlConfidence: null
  };
}

let mlDetectorPromise = null;
const ML_ASSET_BASE = new URL('../../vendor/scanic/', import.meta.url).href;

async function getMlDetector() {
  if (!mlDetectorPromise) {
    mlDetectorPromise = import('../../vendor/scanic/scanic-mlDetector.js').catch((err) => {
      mlDetectorPromise = null;
      throw err;
    });
  }
  return mlDetectorPromise;
}

export async function preloadNeuralDetector() {
  try {
    const mod = await getMlDetector();
    await mod.initializeMl({ assetBaseUrl: ML_ASSET_BASE });
    return true;
  } catch {
    return false;
  }
}

function normalizeMlCorners(corners, w, h) {
  if (!corners || !corners.topLeft || !corners.topRight || !corners.bottomRight || !corners.bottomLeft) {
    return null;
  }
  const raw = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft].map((pt) => ({
    x: Math.max(0, Math.min(1, pt.x / (w || 1))),
    y: Math.max(0, Math.min(1, pt.y / (h || 1)))
  }));
  const ordered = orderQuad(raw);
  if (!isConvexQuad(ordered)) return null;
  const area = quadArea(ordered);
  if (area < 0.08 || area > 0.99) return null;
  return ordered;
}

/**
 * Best Hybrid Detector:
 * Runs pre-trained DocCornerNet ONNX neural model alongside Hough/Foreground candidates,
 * fuses & scores with the user's Self-Learning Crop AI, and returns diagnostic metadata.
 */
export async function analyzeDocumentSmart(source) {
  const srcW = source.naturalWidth || source.videoWidth || source.width;
  const srcH = source.naturalHeight || source.videoHeight || source.height;
  if (!srcW || !srcH) {
    return analyzeDocument(source);
  }

  const map = buildAnalysisMap(source);
  const proposals = generateHoughProposals(map);
  const fgProp = generateForegroundProposal(map);
  if (fgProp) proposals.push(fgProp);

  const model = getAiModelSnapshot();
  let heuristicBest = proposals[0] || null;
  let heuristicBestScore = -Infinity;
  for (const prop of proposals) {
    const s = scoreCandidateRaw(prop.features, model);
    if (s > heuristicBestScore) {
      heuristicBestScore = s;
      heuristicBest = prop;
    }
  }

  let mlQuad = null;
  let mlConfidence = null;
  try {
    const mod = await getMlDetector();
    const mlRes = await mod.detectDocumentMl(source, {
      assetBaseUrl: ML_ASSET_BASE,
      minScore: 0.35
    });
    if (mlRes && mlRes.corners) {
      mlQuad = normalizeMlCorners(mlRes.corners, srcW, srcH);
      mlConfidence = typeof mlRes.confidence === 'number' ? mlRes.confidence : 0.75;
    }
  } catch {
    // Graceful fallback to pure-JS Heuristic + SGD AI if WebAssembly fails
  }

  if (mlQuad) {
    const mlPadded = expandQuad(mlQuad, 0.008);
    const mlFeat = computeQuadFeaturesOnMap(map, mlQuad);
    const mlPadFeat = computeQuadFeaturesOnMap(map, mlPadded);
    const mlScore = scoreCandidateRaw(mlFeat, model) + mlConfidence * 2.8;
    const mlPadScore = scoreCandidateRaw(mlPadFeat, model) + mlConfidence * 2.75;

    const chosenMlQuad = mlPadScore >= mlScore ? mlPadded : mlQuad;
    const chosenMlFeat = mlPadScore >= mlScore ? mlPadFeat : mlFeat;
    const chosenMlScore = Math.max(mlScore, mlPadScore);

    if (mlConfidence >= 0.62 || !heuristicBest || chosenMlScore >= heuristicBestScore) {
      const hExpanded = heuristicBest ? expandQuad(heuristicBest.quad, 0.012) : null;
      return {
        quad: chosenMlQuad,
        features: chosenMlFeat,
        candidatesCount: proposals.length + 2,
        detectorUsed: `DocCornerNet ML (${Math.round(mlConfidence * 100)}%)`,
        mlConfidence,
        heuristicQuad: hExpanded,
        heuristicFeatures: heuristicBest ? computeQuadFeaturesOnMap(map, hExpanded) : null
      };
    }
  }

  if (!heuristicBest) {
    const q = defaultQuad();
    return {
      quad: q,
      features: computeQuadFeaturesOnMap(map, q),
      candidatesCount: proposals.length,
      detectorUsed: 'Fallback',
      mlConfidence
    };
  }

  const expanded = expandQuad(heuristicBest.quad, 0.012);
  return {
    quad: expanded,
    features: computeQuadFeaturesOnMap(map, expanded),
    candidatesCount: proposals.length,
    detectorUsed: 'Heuristic AI',
    mlConfidence
  };
}

export function detectDocumentQuad(source) {
  return analyzeDocument(source).quad;
}

function solveLinear8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    const tmp = M[col]; M[col] = M[pivot]; M[pivot] = tmp;
    const div = M[col][col];
    if (Math.abs(div) < 1e-10) return null;
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function computeHomography(dstPts, srcPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x, v = dstPts[i].y;
    const x = srcPts[i].x, y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const h = solveLinear8(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function cubicWeight(t) {
  const x = Math.abs(t);
  if (x <= 1) return (1.5 * x - 2.5) * x * x + 1;
  if (x < 2) return ((-0.5 * x + 2.5) * x - 4) * x + 2;
  return 0;
}

export function perspectiveWarp(source, rawQuad, maxOutputDim = 2000) {
  const srcW = source.naturalWidth || source.videoWidth || source.width;
  const srcH = source.naturalHeight || source.videoHeight || source.height;
  const quad = orderQuad(rawQuad);

  const pts = quad.map((p) => ({ x: p.x * (srcW - 1), y: p.y * (srcH - 1) }));
  const topW = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  const botW = Math.hypot(pts[2].x - pts[3].x, pts[2].y - pts[3].y);
  const leftH = Math.hypot(pts[3].x - pts[0].x, pts[3].y - pts[0].y);
  const rightH = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);

  let outW = Math.max(40, Math.round(Math.max(topW, botW)));
  let outH = Math.max(40, Math.round(Math.max(leftH, rightH)));

  const minReadable = 950;
  if (Math.max(outW, outH) < minReadable) {
    const up = Math.min(1.5, minReadable / Math.max(outW, outH));
    outW = Math.round(outW * up);
    outH = Math.round(outH * up);
  }

  const capScale = Math.min(1, maxOutputDim / Math.max(outW, outH));
  outW = Math.max(40, Math.round(outW * capScale));
  outH = Math.max(40, Math.round(outH * capScale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  sCtx.drawImage(source, 0, 0, srcW, srcH);
  const sData = sCtx.getImageData(0, 0, srcW, srcH).data;

  const dstPts = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 }
  ];

  const H = computeHomography(dstPts, pts);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const oCtx = outCanvas.getContext('2d');

  if (!H) {
    oCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    return outCanvas;
  }

  const outImg = oCtx.createImageData(outW, outH);
  const dData = outImg.data;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + 1;
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;

      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      const dstIdx = (y * outW + x) * 4;

      if (ix >= 1 && iy >= 1 && ix < srcW - 2 && iy < srcH - 2) {
        const fx = sx - ix;
        const fy = sy - iy;
        const wx0 = cubicWeight(-1 - fx), wx1 = cubicWeight(-fx), wx2 = cubicWeight(1 - fx), wx3 = cubicWeight(2 - fx);
        const wy0 = cubicWeight(-1 - fy), wy1 = cubicWeight(-fy), wy2 = cubicWeight(1 - fy), wy3 = cubicWeight(2 - fy);
        const wxs = [wx0, wx1, wx2, wx3];
        const wys = [wy0, wy1, wy2, wy3];

        let r = 0, g = 0, b = 0;
        for (let m = 0; m < 4; m++) {
          const rowOff = (iy - 1 + m) * srcW + (ix - 1);
          const wy = wys[m];
          for (let n = 0; n < 4; n++) {
            const w = wy * wxs[n];
            const si = (rowOff + n) * 4;
            r += sData[si] * w;
            g += sData[si + 1] * w;
            b += sData[si + 2] * w;
          }
        }
        dData[dstIdx] = r < 0 ? 0 : r > 255 ? 255 : r;
        dData[dstIdx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        dData[dstIdx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
        dData[dstIdx + 3] = 255;
      } else {
        const cx0 = Math.max(0, Math.min(srcW - 2, ix));
        const cy0 = Math.max(0, Math.min(srcH - 2, iy));
        const fx = Math.max(0, Math.min(1, sx - cx0));
        const fy = Math.max(0, Math.min(1, sy - cy0));
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const i00 = (cy0 * srcW + cx0) * 4, i10 = i00 + 4, i01 = i00 + srcW * 4, i11 = i01 + 4;
        dData[dstIdx] = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11;
        dData[dstIdx + 1] = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11;
        dData[dstIdx + 2] = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11;
        dData[dstIdx + 3] = 255;
      }
    }
  }

  oCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

export function imageToCanvas(source) {
  const w = source.naturalWidth || source.width;
  const h = source.naturalHeight || source.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(source, 0, 0, w, h);
  return c;
}

export function rotateCanvas(canvas, degrees) {
  const norm = ((degrees % 360) + 360) % 360;
  if (norm === 0) return canvas;
  const swap = norm === 90 || norm === 270;
  const out = document.createElement('canvas');
  out.width = swap ? canvas.height : canvas.width;
  out.height = swap ? canvas.width : canvas.height;
  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((norm * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

export function rotateQuad90CW(quad) {
  return orderQuad(quad.map((p) => ({ x: 1 - p.y, y: p.x })));
}

/**
 * Estimates per-channel RGB local paper illumination at 1/4 resolution.
 * Removes both shadows AND warm/yellow indoor color casts (CamScanner Magic Color effect).
 */
function estimateLocalPaperRGB(data, w, h) {
  const ds = 4;
  const sw = Math.max(8, Math.ceil(w / ds));
  const sh = Math.max(8, Math.ceil(h / ds));
  const maxR = new Float32Array(sw * sh);
  const maxG = new Float32Array(sw * sh);
  const maxB = new Float32Array(sw * sh);

  for (let sy = 0; sy < sh; sy++) {
    const y0 = sy * ds, y1 = Math.min(h, y0 + ds);
    for (let sx = 0; sx < sw; sx++) {
      const x0 = sx * ds, x1 = Math.min(w, x0 + ds);
      let mr = 0, mg = 0, mb = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * w + x) * 4;
          if (data[p] > mr) mr = data[p];
          if (data[p + 1] > mg) mg = data[p + 1];
          if (data[p + 2] > mb) mb = data[p + 2];
        }
      }
      const si = sy * sw + sx;
      maxR[si] = mr; maxG[si] = mg; maxB[si] = mb;
    }
  }

  const rad = Math.max(4, Math.round(Math.min(sw, sh) * 0.06));
  function dilate2D(arr) {
    const hOut = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let mx = 0;
        const xa = Math.max(0, x - rad), xb = Math.min(sw - 1, x + rad);
        for (let k = xa; k <= xb; k++) {
          const v = arr[y * sw + k];
          if (v > mx) mx = v;
        }
        hOut[y * sw + x] = mx;
      }
    }
    const vOut = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      const ya = Math.max(0, y - rad), yb = Math.min(sh - 1, y + rad);
      for (let x = 0; x < sw; x++) {
        let mx = 0;
        for (let k = ya; k <= yb; k++) {
          const v = hOut[k * sw + x];
          if (v > mx) mx = v;
        }
        vOut[y * sw + x] = mx;
      }
    }
    // Two smoothing passes
    let cur = vOut;
    for (let pass = 0; pass < 2; pass++) {
      const nxt = new Float32Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          let sum = 0, cnt = 0;
          for (let dy = -2; dy <= 2; dy++) {
            const yy = Math.max(0, Math.min(sh - 1, y + dy));
            for (let dx = -2; dx <= 2; dx++) {
              const xx = Math.max(0, Math.min(sw - 1, x + dx));
              sum += cur[yy * sw + xx];
              cnt++;
            }
          }
          nxt[y * sw + x] = sum / cnt;
        }
      }
      cur = nxt;
    }
    return cur;
  }

  return {
    bgR: dilate2D(maxR),
    bgG: dilate2D(maxG),
    bgB: dilate2D(maxB),
    sw,
    sh,
    ds
  };
}

function sampleBg3(bgObj, x, y) {
  const { bgR, bgG, bgB, sw, sh, ds } = bgObj;
  const fx = Math.max(0, Math.min(sw - 1.001, x / ds));
  const fy = Math.max(0, Math.min(sh - 1.001, y / ds));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const dx = fx - x0, dy = fy - y0;
  const i00 = y0 * sw + x0;
  const w00 = (1 - dx) * (1 - dy), w10 = dx * (1 - dy), w01 = (1 - dx) * dy, w11 = dx * dy;
  return [
    bgR[i00] * w00 + bgR[i00 + 1] * w10 + bgR[i00 + sw] * w01 + bgR[i00 + sw + 1] * w11,
    bgG[i00] * w00 + bgG[i00 + 1] * w10 + bgG[i00 + sw] * w01 + bgG[i00 + sw + 1] * w11,
    bgB[i00] * w00 + bgB[i00 + 1] * w10 + bgB[i00 + sw] * w01 + bgB[i00 + sw + 1] * w11
  ];
}

function applySauvolaAdaptiveBW(data, lum, w, h, brightness, contrast) {
  const intSum = new Float64Array((w + 1) * (h + 1));
  const intSq = new Float64Array((w + 1) * (h + 1));
  const stride = w + 1;

  for (let y = 1; y <= h; y++) {
    let rowS = 0, rowSq = 0;
    for (let x = 1; x <= w; x++) {
      const v = lum[(y - 1) * w + (x - 1)];
      rowS += v;
      rowSq += v * v;
      const idx = y * stride + x;
      intSum[idx] = intSum[idx - stride] + rowS;
      intSq[idx] = intSq[idx - stride] + rowSq;
    }
  }

  const r = Math.max(10, Math.min(28, Math.round(Math.min(w, h) * 0.025)));
  const k = Math.max(0.08, Math.min(0.45, 0.18 - brightness * 0.002 + contrast * 0.002));
  const softBand = Math.max(4, 14 - contrast * 0.2);

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const area = (x1 - x0) * (y1 - y0);

      const sum =
        intSum[y1 * stride + x1] - intSum[y0 * stride + x1] -
        intSum[y1 * stride + x0] + intSum[y0 * stride + x0];
      const sq =
        intSq[y1 * stride + x1] - intSq[y0 * stride + x1] -
        intSq[y1 * stride + x0] + intSq[y0 * stride + x0];

      const mean = sum / area;
      const std = Math.sqrt(Math.max(0, sq / area - mean * mean));
      const thresh = mean * (1 + k * (std / 128 - 1));
      const v = lum[y * w + x];

      let outV;
      if (v >= thresh + softBand) outV = 255;
      else if (v <= thresh - softBand) outV = 0;
      else outV = ((v - (thresh - softBand)) / (2 * softBand)) * 255;

      const p = (y * w + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = outV;
    }
  }

  // 3x3 isolated speckle remover: eliminates stray single dark dots on white paper
  const copy = new Uint8ClampedArray(data);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      if (copy[idx] < 60) {
        let whiteNeighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (copy[((y + dy) * w + (x + dx)) * 4] > 200) whiteNeighbors++;
          }
        }
        if (whiteNeighbors >= 7) {
          data[idx] = data[idx + 1] = data[idx + 2] = 255;
        }
      }
    }
  }
}

function applyUnsharpMask(data, w, h, amount = 0.65, coring = 4) {
  if (amount <= 0.02) return;
  const copy = new Uint8ClampedArray(data);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      const top = ((y - 1) * w + x) * 4;
      const bot = ((y + 1) * w + x) * 4;
      const lft = idx - 4;
      const rgt = idx + 4;

      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const blur = (
          copy[top + c] + copy[bot + c] + copy[lft + c] + copy[rgt + c] +
          copy[top - 4 + c] + copy[top + 4 + c] + copy[bot - 4 + c] + copy[bot + 4 + c] +
          center
        ) / 9;
        const diff = center - blur;
        if (Math.abs(diff) > coring) {
          const val = center + amount * diff;
          data[idx + c] = val < 0 ? 0 : val > 255 ? 255 : val;
        }
      }
    }
  }
}

/**
 * CamScanner-grade Document Enhancement
 * mode: 'original' | 'lighten' | 'magic' (or 'scan') | 'grayscale' | 'bw'
 * sharpness: 0..100 (default 65)
 */
export function enhanceDocument(srcCanvas, rawMode = 'magic', brightness = 0, contrast = 0, sharpness = 65) {
  const mode = rawMode === 'scan' ? 'magic' : rawMode;
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0);

  if (mode === 'original' && brightness === 0 && contrast === 0 && sharpness === 0) {
    return out;
  }

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    lum[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  }

  const sharpAmount = (Math.max(0, Math.min(100, sharpness)) / 100) * 1.1;

  if (mode === 'bw') {
    applySauvolaAdaptiveBW(d, lum, w, h, brightness, contrast);
    applyUnsharpMask(d, w, h, sharpAmount * 0.5, 6);
    ctx.putImageData(img, 0, 0);
    return out;
  }

  const bgObj = (mode === 'magic' || mode === 'lighten' || mode === 'grayscale')
    ? estimateLocalPaperRGB(d, w, h)
    : null;
  const bOff = brightness * 2.0;
  const cFactor = (259 * (contrast * 2.0 + 255)) / (255 * (259 - contrast * 2.0));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      let r = d[p];
      let g = d[p + 1];
      let b = d[p + 2];

      if (mode === 'magic') {
        const [br, bg, bb] = sampleBg3(bgObj, x, y);
        // White-balance paper normalization removes yellow/warm cast + shadows
        const sr = Math.min(2.25, 248 / Math.max(70, br));
        const sg = Math.min(2.25, 248 / Math.max(70, bg));
        const sb = Math.min(2.25, 248 / Math.max(70, bb));
        r *= sr; g *= sg; b *= sb;

        // Crisp CamScanner Magic Color tone curve + subtle color pop for stamps/logos
        const nl = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (nl > 212 && chroma < 28) {
          // Pure paper whitening
          const lift = 212 + (nl - 212) * 1.32;
          const k = lift / (nl || 1);
          r *= k; g *= k; b *= k;
        } else if (nl < 145) {
          // Deepen ink strokes cleanly
          const dark = Math.max(0, (nl - 12) * 0.88);
          const k = dark / (nl || 1);
          r *= k; g *= k; b *= k;
        }
        // Subtle saturation boost on colored ink/photos/stamps
        if (chroma > 18) {
          const nl2 = 0.299 * r + 0.587 * g + 0.114 * b;
          r = nl2 + (r - nl2) * 1.16;
          g = nl2 + (g - nl2) * 1.16;
          b = nl2 + (b - nl2) * 1.16;
        }
      } else if (mode === 'lighten') {
        const [br, bg, bb] = sampleBg3(bgObj, x, y);
        const sr = Math.min(1.85, 244 / Math.max(85, br));
        const sg = Math.min(1.85, 244 / Math.max(85, bg));
        const sb = Math.min(1.85, 244 / Math.max(85, bb));
        // Blend 68% normalized with 32% original to keep portraits natural
        r = r * (0.32 + 0.68 * sr);
        g = g * (0.32 + 0.68 * sg);
        b = b * (0.32 + 0.68 * sb);
      } else if (mode === 'grayscale') {
        const [br, bg, bb] = sampleBg3(bgObj, x, y);
        const localLum = 0.299 * br + 0.587 * bg + 0.114 * bb;
        const normScale = Math.min(2.2, 248 / Math.max(70, localLum));
        let nl = lum[i] * normScale;
        nl = nl > 214 ? 214 + (nl - 214) * 1.25 : nl < 145 ? Math.max(0, (nl - 10) * 0.88) : nl;
        r = g = b = nl;
      }

      if (brightness !== 0 || contrast !== 0) {
        r = cFactor * (r + bOff - 128) + 128;
        g = cFactor * (g + bOff - 128) + 128;
        b = cFactor * (b + bOff - 128) + 128;
      }

      d[p] = r < 0 ? 0 : r > 255 ? 255 : r;
      d[p + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      d[p + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }

  if (mode !== 'original' || sharpness > 0) {
    applyUnsharpMask(d, w, h, sharpAmount, mode === 'lighten' ? 6 : 4);
  }

  ctx.putImageData(img, 0, 0);
  return out;
}

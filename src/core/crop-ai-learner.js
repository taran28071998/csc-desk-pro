/**
 * Self-Learning Crop & Scan AI Module (100% Client-Side Online Learning)
 * - Scores candidate document quads using learned weights + few-shot exemplar memory
 * - Fixes sigmoid saturation by ranking candidates in raw logit + similarity space
 * - Learns day by day via Online Pairwise SGD whenever the user adjusts corners and applies crop
 * - Auto-calibrates daily on startup and remembers preferred CamScan mode, sharpness & layout
 * - Persists training samples & daily metrics in IndexedDB + model weights in localStorage
 */

const STORAGE_KEY = 'cafestudio-crop-ai-model-v1';
const DB_NAME = 'CafeStudioCropAI';
const DB_VERSION = 1;
const STORE_SAMPLES = 'samples';
const MAX_EXEMPLARS = 24;

export const FEATURE_NAMES = [
  'Edge Coverage (Mean)',
  'Weakest Edge Support',
  'Outward Paper Contrast',
  'Color (RGB) Boundary',
  'Internal Line Suppression',
  'Full-Card Area Prior',
  'Rectangularity (90°)',
  'Safe Frame Separation'
];

const DEFAULT_WEIGHTS = [2.4, 1.5, 1.4, 1.1, -1.6, 1.75, 0.9, 0.45];
const DEFAULT_BIAS = -1.2;

// Pre-trained Cyber Cafe starter exemplars (laminated/table ID cards & printed pages vs internal noise boxes)
const SEED_EXEMPLARS = [
  { pos: [0.80, 0.56, 0.72, 0.68, 0.04, 0.74, 0.95, 1.00], neg: [0.46, 0.14, 0.09, 0.14, 0.68, 0.28, 0.88, 1.00] },
  { pos: [0.64, 0.24, 0.52, 0.50, 0.08, 0.78, 0.92, 0.92], neg: [0.58, 0.22, 0.12, 0.20, 0.54, 0.34, 0.90, 1.00] },
  { pos: [0.76, 0.48, 0.68, 0.44, 0.05, 0.86, 0.96, 1.00], neg: [0.40, 0.10, 0.10, 0.10, 0.62, 0.32, 0.82, 1.00] }
];

function defaultModel() {
  return {
    version: 2,
    weights: [...DEFAULT_WEIGHTS],
    bias: DEFAULT_BIAS,
    totalReviewed: 0,
    autoAccepted: 0,
    totalCorrected: 0,
    retrainsCount: 0,
    lastCalibratedDay: '',
    lastMarginPassRate: 100,
    preferredSharpness: 65,
    filterVotes: { magic: 1, lighten: 0, grayscale: 0, bw: 0, original: 0 },
    layoutVotes: { auto: 1, full: 0, half: 0, idcard: 0 },
    exemplars: [], // [{ pos: number[], neg: number[]|null }]
    daily: {}, // { 'YYYY-MM-DD': { reviewed, accepted, corrected } }
    updatedAt: new Date().toISOString()
  };
}

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function loadModel() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultModel();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.weights) || parsed.weights.length !== DEFAULT_WEIGHTS.length) {
      return defaultModel();
    }
    const base = defaultModel();
    return {
      ...base,
      ...parsed,
      filterVotes: { ...base.filterVotes, ...(parsed.filterVotes || {}) },
      layoutVotes: { ...base.layoutVotes, ...(parsed.layoutVotes || {}) },
      exemplars: Array.isArray(parsed.exemplars) ? parsed.exemplars.slice(-MAX_EXEMPLARS) : []
    };
  } catch {
    return defaultModel();
  }
}

function saveModel(model) {
  model.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(model));
  } catch {
    // Trim exemplars if storage is tight
    model.exemplars = (model.exemplars || []).slice(-8);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(model));
  }
}

export function getAiModelSnapshot() {
  return loadModel();
}

function sigmoid(z) {
  if (z > 20) return 1;
  if (z < -20) return 0;
  return 1 / (1 + Math.exp(-z));
}

function rbfSim(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let sq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    sq += d * d;
  }
  return Math.exp(-sq / 0.22);
}

/**
 * Unclipped ranking score (linear logit + bounded few-shot memory boost).
 * Avoids sigmoid(z > 20) saturation ties when selecting the best crop quad.
 */
export function scoreCandidateRaw(features, model = loadModel()) {
  let z = model.bias;
  for (let i = 0; i < model.weights.length; i++) {
    z += model.weights[i] * (features[i] || 0);
  }
  const ex = model.exemplars;
  if (Array.isArray(ex) && ex.length > 0) {
    let posPeak = 0;
    let negPeak = 0;
    for (let i = 0; i < ex.length; i++) {
      const rec = ex[i];
      const recency = 0.55 + 0.45 * ((i + 1) / ex.length);
      if (rec.pos) {
        const sp = rbfSim(features, rec.pos) * recency;
        if (sp > posPeak) posPeak = sp;
      }
      if (rec.neg) {
        const sn = rbfSim(features, rec.neg) * recency;
        if (sn > negPeak) negPeak = sn;
      }
    }
    z += 1.45 * posPeak - 1.55 * negPeak;
  }

  // Blend pre-trained Cafe starter priors gently when few custom examples exist
  const userCount = Array.isArray(ex) ? ex.length : 0;
  if (userCount < 6) {
    const seedWeight = 0.65 * (1 - userCount / 6);
    let seedPos = 0;
    let seedNeg = 0;
    for (const rec of SEED_EXEMPLARS) {
      const sp = rbfSim(features, rec.pos);
      const sn = rbfSim(features, rec.neg);
      if (sp > seedPos) seedPos = sp;
      if (sn > seedNeg) seedNeg = sn;
    }
    z += seedWeight * (seedPos - 1.1 * seedNeg);
  }
  return z;
}

export function scoreFeatures(features, model = loadModel()) {
  return sigmoid(scoreCandidateRaw(features, model));
}

function pickTopVote(votes, fallback) {
  let best = fallback;
  let maxV = -1;
  for (const [k, v] of Object.entries(votes || {})) {
    if (v > maxV) {
      maxV = v;
      best = k;
    }
  }
  return best;
}

export function getPreferredFilter() {
  const best = pickTopVote(loadModel().filterVotes, 'magic');
  return best === 'scan' ? 'magic' : best;
}

export function recordFilterPreference(filter) {
  const key = filter === 'scan' ? 'magic' : filter;
  const model = loadModel();
  if (!model.filterVotes) model.filterVotes = { magic: 1, lighten: 0, grayscale: 0, bw: 0, original: 0 };
  model.filterVotes[key] = (model.filterVotes[key] || 0) + 1;
  saveModel(model);
}

export function getPreferredLayout() {
  return pickTopVote(loadModel().layoutVotes, 'auto');
}

export function recordLayoutPreference(layout) {
  if (!['auto', 'full', 'half', 'idcard'].includes(layout)) return;
  const model = loadModel();
  if (!model.layoutVotes) model.layoutVotes = { auto: 1, full: 0, half: 0, idcard: 0 };
  model.layoutVotes[layout] = (model.layoutVotes[layout] || 0) + 1;
  saveModel(model);
}

export function getPreferredSharpness() {
  const s = Number(loadModel().preferredSharpness);
  return Number.isFinite(s) ? Math.max(0, Math.min(100, Math.round(s))) : 65;
}

export function recordSharpnessPreference(sharpness) {
  const val = Number(sharpness);
  if (!Number.isFinite(val)) return;
  const model = loadModel();
  const prev = Number.isFinite(model.preferredSharpness) ? model.preferredSharpness : 65;
  model.preferredSharpness = Math.round(prev * 0.65 + val * 0.35);
  saveModel(model);
}

export function quadIoU(qA, qB) {
  const N = 24;
  let inter = 0;
  let union = 0;
  for (let gy = 0; gy < N; gy++) {
    const y = (gy + 0.5) / N;
    for (let gx = 0; gx < N; gx++) {
      const x = (gx + 0.5) / N;
      const inA = pointInQuad(x, y, qA);
      const inB = pointInQuad(x, y, qB);
      if (inA && inB) inter++;
      if (inA || inB) union++;
    }
  }
  return union === 0 ? 1 : inter / union;
}

function pointInQuad(px, py, quad) {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const xi = quad[i].x, yi = quad[i].y;
    const xj = quad[j].x, yj = quad[j].y;
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SAMPLES)) {
        const store = db.createObjectStore(STORE_SAMPLES, { keyPath: 'id', autoIncrement: true });
        store.createIndex('day', 'day', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function addSampleToDb(sample) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SAMPLES, 'readwrite');
      tx.objectStore(STORE_SAMPLES).add(sample);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    const all = await getAllSamples();
    if (all.length > 400) {
      const excess = all.slice(0, all.length - 400);
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_SAMPLES, 'readwrite');
        const store = tx.objectStore(STORE_SAMPLES);
        excess.forEach((s) => store.delete(s.id));
        tx.oncomplete = resolve;
      });
    }
    db.close();
  } catch {
    // Graceful fallback if IndexedDB unavailable
  }
}

export async function getAllSamples() {
  try {
    const db = await openDb();
    const list = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SAMPLES, 'readonly');
      const req = tx.objectStore(STORE_SAMPLES).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list;
  } catch {
    return [];
  }
}

function applyPairwiseSgdStep(model, posFeat, negFeat, lr = 0.28) {
  const zPos = scoreCandidateRawLinearOnly(posFeat, model);
  const zNeg = scoreCandidateRawLinearOnly(negFeat, model);
  // Train until desired quad cleanly beats rejected quad by margin >= 1.25 in logit space
  if (zPos - zNeg < 1.25) {
    const reg = 0.008;
    for (let i = 0; i < model.weights.length; i++) {
      const grad = ((posFeat[i] || 0) - (negFeat[i] || 0)) - reg * (model.weights[i] - DEFAULT_WEIGHTS[i]);
      model.weights[i] = Math.max(-5, Math.min(6, model.weights[i] + lr * grad));
    }
    model.weights[0] = Math.max(0.5, model.weights[0]);
    model.weights[1] = Math.max(0.15, model.weights[1]);
    model.weights[4] = Math.min(0.2, model.weights[4]);
  }
}

function scoreCandidateRawLinearOnly(features, model) {
  let z = model.bias;
  for (let i = 0; i < model.weights.length; i++) {
    z += model.weights[i] * (features[i] || 0);
  }
  return z;
}

function evaluateCorrectionPassRate(corrections, model) {
  if (!corrections.length) return 100;
  let passed = 0;
  for (const s of corrections) {
    if (scoreCandidateRaw(s.posFeat, model) > scoreCandidateRaw(s.negFeat, model)) {
      passed++;
    }
  }
  return Math.round((passed / corrections.length) * 100);
}

function rebuildExemplars(samples) {
  const out = [];
  for (let i = Math.max(0, samples.length - MAX_EXEMPLARS); i < samples.length; i++) {
    const s = samples[i];
    if (Array.isArray(s.posFeat)) {
      out.push({
        pos: s.posFeat.map((v) => Number((v || 0).toFixed(4))),
        neg: Array.isArray(s.negFeat) ? s.negFeat.map((v) => Number((v || 0).toFixed(4))) : null
      });
    }
  }
  return out;
}

function pushExemplar(model, posFeat, negFeat) {
  if (!Array.isArray(posFeat)) return;
  const list = Array.isArray(model.exemplars) ? model.exemplars : [];
  list.push({
    pos: posFeat.map((v) => Number((v || 0).toFixed(4))),
    neg: Array.isArray(negFeat) ? negFeat.map((v) => Number((v || 0).toFixed(4))) : null
  });
  model.exemplars = list.slice(-MAX_EXEMPLARS);
}

export async function recordCropFeedback({ autoQuad, finalQuad, autoFeatures, finalFeatures, filename }) {
  const model = loadModel();
  const day = localDateKey();
  if (!model.daily[day]) {
    model.daily[day] = { reviewed: 0, accepted: 0, corrected: 0 };
  }

  const iou = quadIoU(autoQuad, finalQuad);
  const wasCorrected = iou < 0.94;

  model.totalReviewed++;
  model.daily[day].reviewed++;

  if (wasCorrected) {
    model.totalCorrected++;
    model.daily[day].corrected++;
    if (finalFeatures && autoFeatures) {
      applyPairwiseSgdStep(model, finalFeatures, autoFeatures, 0.28);
      pushExemplar(model, finalFeatures, autoFeatures);
    }
    await addSampleToDb({
      day,
      ts: Date.now(),
      filename: String(filename || 'doc').slice(0, 60),
      iou: Number(iou.toFixed(3)),
      wasCorrected: true,
      posFeat: finalFeatures,
      negFeat: autoFeatures
    });
  } else {
    model.autoAccepted++;
    model.daily[day].accepted++;
    if (finalFeatures || autoFeatures) {
      pushExemplar(model, finalFeatures || autoFeatures, null);
    }
    await addSampleToDb({
      day,
      ts: Date.now(),
      filename: String(filename || 'doc').slice(0, 60),
      iou: Number(iou.toFixed(3)),
      wasCorrected: false,
      posFeat: finalFeatures || autoFeatures,
      negFeat: null
    });
  }

  model.lastCalibratedDay = day;
  saveModel(model);

  // Periodically replay recent history every 3 corrections so weights stay aligned across mixed card types
  if (wasCorrected && model.totalCorrected % 3 === 0) {
    return retrainFromHistory();
  }

  return { wasCorrected, iou, stats: getAiStats(model) };
}

/**
 * Automatic Teacher-Student training:
 * Uses pre-trained DocCornerNet neural detections as teacher to automatically train
 * the lightweight on-device SGD + Few-Shot model across a batch of documents.
 */
export async function distillFromNeuralTeacher({
  teacherQuad,
  teacherFeatures,
  heuristicQuad,
  heuristicFeatures,
  mlConfidence,
  filename
}) {
  if (!teacherQuad || !teacherFeatures || (mlConfidence ?? 0) < 0.55) {
    return { trained: false, agreed: true, stats: getAiStats() };
  }
  const model = loadModel();
  const day = localDateKey();
  if (!model.daily[day]) {
    model.daily[day] = { reviewed: 0, accepted: 0, corrected: 0 };
  }

  const iou = heuristicQuad ? quadIoU(teacherQuad, heuristicQuad) : 1;
  const taughtCorrection = heuristicFeatures && iou < 0.91;

  model.totalReviewed++;
  model.daily[day].reviewed++;

  if (taughtCorrection) {
    model.totalCorrected++;
    model.daily[day].corrected++;
    applyPairwiseSgdStep(model, teacherFeatures, heuristicFeatures, 0.22);
    pushExemplar(model, teacherFeatures, heuristicFeatures);
    await addSampleToDb({
      day,
      ts: Date.now(),
      filename: `[auto] ${String(filename || 'doc').slice(0, 50)}`,
      iou: Number(iou.toFixed(3)),
      wasCorrected: true,
      posFeat: teacherFeatures,
      negFeat: heuristicFeatures
    });
  } else {
    model.autoAccepted++;
    model.daily[day].accepted++;
    pushExemplar(model, teacherFeatures, null);
    await addSampleToDb({
      day,
      ts: Date.now(),
      filename: `[auto] ${String(filename || 'doc').slice(0, 50)}`,
      iou: Number(iou.toFixed(3)),
      wasCorrected: false,
      posFeat: teacherFeatures,
      negFeat: null
    });
  }

  model.lastCalibratedDay = day;
  saveModel(model);
  return { trained: true, taughtCorrection, iou, stats: getAiStats(model) };
}

export async function retrainFromHistory() {
  const samples = await getAllSamples();
  const model = loadModel();
  model.weights = [...DEFAULT_WEIGHTS];
  model.bias = DEFAULT_BIAS;
  model.exemplars = rebuildExemplars(samples);

  const corrections = samples.filter((s) => s.wasCorrected && s.posFeat && s.negFeat);
  for (let epoch = 0; epoch < 8; epoch++) {
    const lr = 0.26 / (1 + epoch * 0.22);
    for (const s of corrections) {
      applyPairwiseSgdStep(model, s.posFeat, s.negFeat, lr);
    }
  }

  model.retrainsCount = (model.retrainsCount || 0) + 1;
  model.lastCalibratedDay = localDateKey();
  model.lastMarginPassRate = evaluateCorrectionPassRate(corrections, model);
  saveModel(model);
  return {
    trainedOn: corrections.length,
    totalHistory: samples.length,
    marginPassRate: model.lastMarginPassRate,
    stats: getAiStats(model)
  };
}

/**
 * Automatic daily startup calibration:
 * Syncs IndexedDB exemplar memory and refreshes weights whenever a new local day starts
 * or exemplar cache is empty while samples exist.
 */
export async function initCropAi() {
  const model = loadModel();
  const today = localDateKey();
  const samples = await getAllSamples();

  const needsCalibration =
    samples.length > 0 &&
    (model.lastCalibratedDay !== today || !(model.exemplars && model.exemplars.length));

  if (needsCalibration) {
    const res = await retrainFromHistory();
    return { calibratedToday: true, ...res };
  }

  return {
    calibratedToday: false,
    trainedOn: samples.filter((s) => s.wasCorrected && s.posFeat && s.negFeat).length,
    totalHistory: samples.length,
    marginPassRate: model.lastMarginPassRate ?? 100,
    stats: getAiStats(model)
  };
}

/**
 * Runs a live diagnostic check on stored AI samples & SGD ranking margin.
 */
export async function verifyAiSelfTest() {
  const samples = await getAllSamples();
  const corrections = samples.filter((s) => s.wasCorrected && s.posFeat && s.negFeat);
  const beforeRate = evaluateCorrectionPassRate(corrections, loadModel());

  const retrainRes = await retrainFromHistory();
  const afterModel = loadModel();

  // Synthetic sanity check: a clean card quad must outscore a weak noisy internal box
  const cleanCard = [0.78, 0.55, 0.72, 0.65, 0.05, 0.72, 0.94, 1.0];
  const innerNoise = [0.42, 0.14, 0.08, 0.12, 0.68, 0.25, 0.85, 1.0];
  const cardScore = scoreCandidateRaw(cleanCard, afterModel);
  const noiseScore = scoreCandidateRaw(innerNoise, afterModel);

  return {
    ok: cardScore > noiseScore && retrainRes.marginPassRate >= beforeRate,
    samplesCount: samples.length,
    correctionsCount: corrections.length,
    exemplarsCached: (afterModel.exemplars || []).length,
    beforePassRate: beforeRate,
    afterPassRate: retrainRes.marginPassRate,
    cardVsNoiseMargin: Number((cardScore - noiseScore).toFixed(2)),
    stats: retrainRes.stats
  };
}

export function getAiStats(existingModel = null) {
  const model = existingModel || loadModel();
  const day = localDateKey();
  const todayStats = model.daily[day] || { reviewed: 0, accepted: 0, corrected: 0 };
  const accuracy = model.totalReviewed > 0
    ? Math.round((model.autoAccepted / model.totalReviewed) * 100)
    : 100;

  return {
    weights: model.weights,
    bias: model.bias,
    totalReviewed: model.totalReviewed,
    autoAccepted: model.autoAccepted,
    totalCorrected: model.totalCorrected,
    accuracy,
    preferredFilter: getPreferredFilter(),
    preferredLayout: getPreferredLayout(),
    preferredSharpness: getPreferredSharpness(),
    exemplarsCount: (model.exemplars || []).length,
    lastCalibratedDay: model.lastCalibratedDay || day,
    lastMarginPassRate: model.lastMarginPassRate ?? 100,
    retrainsCount: model.retrainsCount || 0,
    today: todayStats,
    dailyDays: Object.entries(model.daily)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 14),
    updatedAt: model.updatedAt
  };
}

export async function exportAiModelJson() {
  const model = loadModel();
  const samples = await getAllSamples();
  return JSON.stringify({ model, samples }, null, 2);
}

export async function importAiModelJson(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  if (!parsed || !parsed.model || !Array.isArray(parsed.model.weights)) {
    throw new Error('Invalid AI memory file.');
  }
  const merged = { ...defaultModel(), ...parsed.model };
  saveModel(merged);
  if (Array.isArray(parsed.samples)) {
    for (const s of parsed.samples.slice(-200)) {
      if (s && s.posFeat) await addSampleToDb(s);
    }
  }
  return (await retrainFromHistory()).stats;
}

export async function resetAiModel() {
  const fresh = defaultModel();
  saveModel(fresh);
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_SAMPLES, 'readwrite');
      tx.objectStore(STORE_SAMPLES).clear();
      tx.oncomplete = resolve;
    });
    db.close();
  } catch {
    // ignore
  }
  return getAiStats(fresh);
}

const PORTAL_PRESETS = {
  ssc_photo: { label: 'SSC / State Photo (3.5×4.5 cm)', kind: 'photo', w: 3.5, h: 4.5, unit: 'cm', dpi: 300, minKb: 20, maxKb: 50, fit: 'cover' },
  ssc_sign: { label: 'SSC / RRB Sign (4×2 cm)', kind: 'sign', w: 4.0, h: 2.0, unit: 'cm', dpi: 300, minKb: 10, maxKb: 20, fit: 'contain' },
  pan_photo: { label: 'PAN NSDL Photo (213×213 px)', kind: 'photo', w: 213, h: 213, unit: 'px', dpi: 300, minKb: 10, maxKb: 30, fit: 'cover' },
  pan_sign: { label: 'PAN NSDL Sign (400×200 px)', kind: 'sign', w: 400, h: 200, unit: 'px', dpi: 600, minKb: 10, maxKb: 60, fit: 'contain' },
  upsc_photo: { label: 'UPSC Photo (350×350 px)', kind: 'photo', w: 350, h: 350, unit: 'px', dpi: 300, minKb: 20, maxKb: 300, fit: 'cover' },
  upsc_sign: { label: 'UPSC Sign (350×150 px)', kind: 'sign', w: 350, h: 150, unit: 'px', dpi: 300, minKb: 20, maxKb: 300, fit: 'contain' },
  nta_photo: { label: 'NTA / JEE / NEET Photo (200×230 px)', kind: 'photo', w: 200, h: 230, unit: 'px', dpi: 200, minKb: 10, maxKb: 200, fit: 'cover' },
  nta_postcard: { label: 'NTA Postcard 4×6 in (425×638 px)', kind: 'photo', w: 425, h: 638, unit: 'px', dpi: 200, minKb: 10, maxKb: 200, fit: 'cover' },
  nta_sign: { label: 'NTA / NEET Sign (280×120 px)', kind: 'sign', w: 280, h: 120, unit: 'px', dpi: 200, minKb: 4, maxKb: 30, fit: 'contain' },
  passport_photo: { label: 'Passport / Police Photo (350×450 px)', kind: 'photo', w: 350, h: 450, unit: 'px', dpi: 300, minKb: 20, maxKb: 50, fit: 'cover' },
  custom: { label: 'Custom Pixel / CM / MM / Inch', kind: 'photo', w: 300, h: 400, unit: 'px', dpi: 300, minKb: 10, maxKb: 100, fit: 'cover' }
};

function toPixels(val, unit, dpi) {
  const v = Math.max(1, Number(val) || 1);
  const d = Math.max(72, Number(dpi) || 300);
  if (unit === 'px') return Math.round(v);
  if (unit === 'in') return Math.round(v * d);
  if (unit === 'cm') return Math.round((v / 2.54) * d);
  if (unit === 'mm') return Math.round((v / 25.4) * d);
  return Math.round(v);
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode image.')); };
    img.src = url;
  });
}

function imageToCanvas(img, maxDim = 1600) {
  const sc = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

function rotateCanvas90(src, steps = 1) {
  const n = ((steps % 4) + 4) % 4;
  if (n === 0) return src;
  const swap = n % 2 === 1;
  const c = document.createElement('canvas');
  c.width = swap ? src.height : src.width;
  c.height = swap ? src.width : src.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((n * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/**
 * Cleans handwritten signatures photographed on dim or shadowed paper:
 * removes yellow/grey paper background to pure white while deepening pen ink,
 * then optionally tight-crops surrounding blank paper margins.
 */
function enhanceSignatureCanvas(srcCanvas, { cleanInk = true, autoTrim = true, threshold = 62 } = {}) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0);

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  // Estimate background paper luminance from border pixels
  let lumSum = 0;
  let lumCnt = 0;
  for (let x = 0; x < w; x += 2) {
    for (const y of [0, h - 1]) {
      const i = (y * w + x) * 4;
      lumSum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      lumCnt++;
    }
  }
  const paperLum = lumCnt ? lumSum / lumCnt : 220;
  const cutoff = Math.max(95, Math.min(242, paperLum - (100 - threshold) * 0.65));

  let minX = w, minY = h, maxX = -1, maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (cleanInk) {
        if (lum >= cutoff) {
          d[i] = 255; d[i + 1] = 255; d[i + 2] = 255;
        } else {
          const inkDepth = Math.max(0.08, Math.min(1, lum / cutoff));
          const boost = Math.pow(inkDepth, 1.55);
          d[i] = Math.round(r * boost * 0.72);
          d[i + 1] = Math.round(g * boost * 0.72);
          d[i + 2] = Math.round(b * boost * 0.85);
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      } else if (lum < paperLum - 28) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (cleanInk) ctx.putImageData(img, 0, 0);

  if (autoTrim && maxX > minX + 12 && maxY > minY + 6) {
    const padX = Math.max(10, Math.round((maxX - minX) * 0.08));
    const padY = Math.max(8, Math.round((maxY - minY) * 0.14));
    const cx = Math.max(0, minX - padX);
    const cy = Math.max(0, minY - padY);
    const cw = Math.min(w - cx, maxX - minX + padX * 2);
    const ch = Math.min(h - cy, maxY - minY + padY * 2);
    const trimmed = document.createElement('canvas');
    trimmed.width = cw;
    trimmed.height = ch;
    const tCtx = trimmed.getContext('2d', { alpha: false });
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, cw, ch);
    tCtx.drawImage(out, cx, cy, cw, ch, 0, 0, cw, ch);
    return trimmed;
  }

  return out;
}

/**
 * Updates JPEG JFIF APP0 DPI density bytes (for govt portals checking 200/300/600 DPI)
 * and inserts a compliant FF FE COM padding block if file size sits below minBytes.
 */
function patchJpegDpiAndMinBytes(bytes, dpi = 300, minBytes = 0) {
  if (bytes.length < 20 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return bytes;

  const out = new Uint8Array(bytes);
  // Locate APP0 (FF E0) JFIF header cleanly right after SOI
  if (out[2] === 0xFF && out[3] === 0xE0 && out[6] === 0x4A && out[7] === 0x46 && out[8] === 0x49 && out[9] === 0x46) {
    const clampedDpi = Math.max(72, Math.min(2400, Math.round(dpi)));
    out[13] = 1; // units = pixels per inch
    out[14] = (clampedDpi >> 8) & 0xFF;
    out[15] = clampedDpi & 0xFF;
    out[16] = (clampedDpi >> 8) & 0xFF;
    out[17] = clampedDpi & 0xFF;
  }

  if (!minBytes || out.length >= minBytes) return out;

  // Insert COM segment(s) before SOS (FF DA) to satisfy minimum KB rules cleanly
  let insertAt = -1;
  let pos = 2;
  while (pos + 3 < out.length) {
    if (out[pos] !== 0xFF) break;
    const marker = out[pos + 1];
    if (marker === 0xDA) { insertAt = pos; break; } // SOS
    if (marker === 0xD9 || marker === 0x00) break;
    const segLen = (out[pos + 2] << 8) | out[pos + 3];
    if (segLen < 2) break;
    pos += 2 + segLen;
  }
  if (insertAt < 4) return out;

  const deficit = minBytes - out.length;
  const chunks = [];
  let rem = deficit;
  while (rem > 0) {
    const payload = Math.min(65500, Math.max(4, rem - 4));
    const seg = new Uint8Array(4 + payload);
    seg[0] = 0xFF;
    seg[1] = 0xFE; // COM marker
    const len = 2 + payload;
    seg[2] = (len >> 8) & 0xFF;
    seg[3] = len & 0xFF;
    seg.fill(0x20, 4);
    chunks.push(seg);
    rem -= seg.length;
  }
  const extraTotal = chunks.reduce((s, c) => s + c.length, 0);
  const padded = new Uint8Array(out.length + extraTotal);
  padded.set(out.subarray(0, insertAt), 0);
  let wOff = insertAt;
  for (const ch of chunks) { padded.set(ch, wOff); wOff += ch.length; }
  padded.set(out.subarray(insertAt), wOff);
  return padded;
}

function canvasToBlobAsync(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encode failed'))), mime, quality);
  });
}

async function encodePortalTarget(canvas, { format = 'jpeg', dpi = 300, minKb = 10, maxKb = 50 }) {
  if (format === 'png') {
    const blob = await canvasToBlobAsync(canvas, 'image/png', 1);
    return { blob, quality: 1, dpi, bytes: blob.size, padded: false };
  }

  const maxBytes = Math.max(2048, Math.round((Number(maxKb) || 50) * 1024));
  const minBytes = Math.max(0, Math.round((Number(minKb) || 0) * 1024));

  let low = 0.08;
  let high = 0.98;
  let bestBytes = null;
  let bestQ = 0.72;

  for (let step = 0; step < 9; step++) {
    const mid = (low + high) / 2;
    const rawBlob = await canvasToBlobAsync(canvas, 'image/jpeg', mid);
    if (rawBlob.size <= maxBytes) {
      bestBytes = new Uint8Array(await rawBlob.arrayBuffer());
      bestQ = mid;
      low = mid;
    } else {
      high = mid;
    }
  }

  if (!bestBytes) {
    const floorBlob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.05);
    bestBytes = new Uint8Array(await floorBlob.arrayBuffer());
    bestQ = 0.05;
  }

  const targetFloor = minBytes > 0 && minBytes <= maxBytes ? Math.round(minBytes * 1.04) : 0;
  const finalBytes = patchJpegDpiAndMinBytes(bestBytes, dpi, targetFloor);
  const blob = new Blob([finalBytes], { type: 'image/jpeg' });
  return {
    blob,
    quality: bestQ,
    dpi,
    bytes: blob.size,
    padded: finalBytes.length > bestBytes.length
  };
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function mountPhotoSignTool(container, { setActions, toast }) {
  const createSlotState = (presetId) => {
    const p = PORTAL_PRESETS[presetId] || PORTAL_PRESETS.ssc_photo;
    return {
      rawCanvas: null,
      filename: p.kind === 'sign' ? 'Customer-Sign' : 'Customer-Photo',
      presetId,
      w: p.w,
      h: p.h,
      unit: p.unit,
      dpi: p.dpi,
      minKb: p.minKb,
      maxKb: p.maxKb,
      format: 'jpeg',
      fitMode: p.fit, // 'cover' | 'contain' | 'stretch'
      zoomPct: 100,
      panX: 0,
      panY: 0,
      rotSteps: 0,
      bgHex: '#ffffff',
      cleanInk: p.kind === 'sign',
      autoTrim: p.kind === 'sign',
      inkStrength: 62,
      addNameDate: false,
      personName: 'RAHUL KUMAR',
      photoDate: 'DOP: ' + new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }),
      outCanvas: null,
      previewBitmapCanvas: null,
      encoded: null
    };
  };

  const state = {
    activeSlot: 'photo', // 'photo' | 'sign'
    slots: {
      photo: createSlotState('ssc_photo'),
      sign: createSlotState('ssc_sign')
    },
    zoomMode: 'fit',
    zoomPct: 100
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="card" style="padding:10px 12px; display:flex; gap:6px; align-items:center; justify-content:space-between;">
          <div class="mode-tabs" id="psSlotTabs" style="flex:1;">
            <button type="button" class="mode-tab active" data-slot="photo">📸 Photo Slot</button>
            <button type="button" class="mode-tab" data-slot="sign">✍️ Signature Slot</button>
          </div>
          <span id="psSlotBadge" style="font-size:11px; color:var(--accent); font-weight:600;">300 DPI Ready</span>
        </div>

        <div class="dropzone" id="psDropzone" tabindex="0" role="button" aria-label="Upload customer photo or signature">
          <strong id="psDropTitle">+ Drop Customer Photo</strong>
          <span>Resize to exact Exam Portal pixels, DPI header &amp; KB target</span>
          <div style="margin-top:8px; display:flex; justify-content:center; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnPsPick">Choose Image</button>
            <button type="button" class="btn btn-sm" id="btnPsSamplePhoto">Sample Photo</button>
            <button type="button" class="btn btn-sm" id="btnPsSampleSign">✍️ Sample Sign</button>
          </div>
          <input type="file" id="psFileInput" accept="image/*" hidden />
        </div>

        <div class="card settings-bar">
          <div class="field" style="grid-column:span 2;">
            <label for="psPreset">Portal Preset (Auto Dimension, DPI &amp; KB)</label>
            <select id="psPreset"></select>
          </div>
          <div class="field">
            <label for="psWidth">Width</label>
            <input type="number" id="psWidth" min="20" max="5000" step="0.1" value="3.5" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
          </div>
          <div class="field">
            <label for="psHeight">Height</label>
            <input type="number" id="psHeight" min="20" max="5000" step="0.1" value="4.5" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
          </div>
          <div class="field">
            <label for="psUnit">Unit</label>
            <select id="psUnit">
              <option value="px">Pixels (px)</option>
              <option value="cm" selected>Centimeters (cm)</option>
              <option value="mm">Millimeters (mm)</option>
              <option value="in">Inches (in)</option>
            </select>
          </div>
          <div class="field">
            <label for="psDpi">Output DPI</label>
            <select id="psDpi">
              <option value="72">72 DPI</option>
              <option value="96">96 DPI</option>
              <option value="150">150 DPI</option>
              <option value="200">200 DPI</option>
              <option value="300" selected>300 DPI (Govt/PAN)</option>
              <option value="600">600 DPI (PAN Sign)</option>
            </select>
          </div>
          <div class="field">
            <label for="psMinKb">Min KB</label>
            <input type="number" id="psMinKb" min="0" max="2000" value="20" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
          </div>
          <div class="field">
            <label for="psMaxKb">Max KB</label>
            <input type="number" id="psMaxKb" min="2" max="5000" value="50" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
          </div>
        </div>

        <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:9px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            <strong style="font-size:12.5px;">Framing, Ink Clean &amp; Portal Spec</strong>
            <div style="display:flex; gap:6px;">
              <select id="psFitMode" style="padding:3px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px;">
                <option value="cover">Fill Box (Crop Edges)</option>
                <option value="contain">Fit Whole Image (White Pad)</option>
                <option value="stretch">Exact Stretch</option>
              </select>
              <select id="psFormat" style="padding:3px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px;">
                <option value="jpeg" selected>JPEG (Portal)</option>
                <option value="png">PNG</option>
              </select>
              <button type="button" class="btn btn-sm" id="btnPsRotate" title="Rotate 90 degrees">↻ 90°</button>
            </div>
          </div>

          <div class="slider-row" style="gap:10px;">
            <label class="slider-item">Zoom <input type="range" id="psCropZoom" min="60" max="220" value="100" /></label>
            <label class="slider-item">Pan X <input type="range" id="psPanX" min="-50" max="50" value="0" /></label>
            <label class="slider-item">Pan Y <input type="range" id="psPanY" min="-50" max="50" value="0" /></label>
          </div>

          <div id="psSignCleanBox" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; padding-top:6px; border-top:1px dashed var(--border);">
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="psCleanInk" /> ✍️ Clean Paper Shadow (White Bg + Dark Ink)</label>
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="psAutoTrim" /> ✂️ Auto-Trim Margin</label>
            <label class="slider-item" style="min-width:110px; flex:0 1 130px;">Ink <input type="range" id="psInkStr" min="20" max="95" value="62" /></label>
          </div>

          <div id="psNameDateRow" style="display:flex; flex-direction:column; gap:6px; padding-top:4px; border-top:1px dashed var(--border);">
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="psAddNameDate" /> Add Name &amp; Date of Photo Strip (SSC / Exam)</label>
            <div id="psNameDateInputs" hidden style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <input type="text" id="psPersonName" value="RAHUL KUMAR" placeholder="Applicant Name" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
              <input type="text" id="psPhotoDate" placeholder="DOP: 13/12/2026" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            </div>
          </div>

          <div id="psComplianceBar" style="padding:7px 10px; border-radius:8px; background:var(--surface-2); border:1px solid var(--border); font-size:12px; color:var(--text-muted);">
            Upload a Photo or Signature to verify Pixel Dimension, DPI header &amp; KB compliance.
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <span id="psOutTitle" style="font-size:12.5px; font-weight:700;">Output Preview</span>
            <span id="psOutDims" style="font-size:11.5px; color:var(--text-muted);">—</span>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Resizer Zoom">
              <button type="button" class="btn btn-sm active" id="psZoomFit" disabled>Fit</button>
              <button type="button" class="btn btn-sm" id="psZoomFill" disabled>Fill</button>
              <button type="button" class="btn btn-sm" id="psZoomOut" disabled>−</button>
              <label class="zoom-input-wrap" title="Custom zoom %">
                <input type="number" id="psZoomPct" class="zoom-input" min="25" max="600" step="5" value="100" list="zoomPresetsPs" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsPs">
                <option value="50"></option><option value="100"></option><option value="150"></option><option value="200"></option><option value="300"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="psZoomIn" disabled>+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="psStage">
          <div class="stage-placeholder" id="psPlaceholder">
            <strong>Photo &amp; Signature Portal Resizer</strong>
            <p>Pick any exam portal preset (<b>SSC</b>, <b>PAN NSDL</b>, <b>UPSC</b>, <b>NTA/NEET</b>), clean shadowed handwritten signatures automatically, embed exact <b>300 / 600 DPI</b> headers, and lock exact <b>Min–Max KB</b> file size.</p>
          </div>
          <div class="crop-canvas-wrap" id="psCanvasWrap" hidden>
            <canvas id="psCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot" id="psFooter">
          <span id="psFootLeft">Exact Pixel · JFIF DPI · Target KB</span>
          <span id="psFootRight">—</span>
        </div>
      </div>
    </div>
  `;

  // DOM refs
  const slotTabs = container.querySelector('#psSlotTabs');
  const slotBadge = container.querySelector('#psSlotBadge');
  const dropzone = container.querySelector('#psDropzone');
  const dropTitle = container.querySelector('#psDropTitle');
  const fileInput = container.querySelector('#psFileInput');
  const selPreset = container.querySelector('#psPreset');
  const inpWidth = container.querySelector('#psWidth');
  const inpHeight = container.querySelector('#psHeight');
  const selUnit = container.querySelector('#psUnit');
  const selDpi = container.querySelector('#psDpi');
  const inpMinKb = container.querySelector('#psMinKb');
  const inpMaxKb = container.querySelector('#psMaxKb');
  const selFitMode = container.querySelector('#psFitMode');
  const selFormat = container.querySelector('#psFormat');
  const btnRotate = container.querySelector('#btnPsRotate');
  const rngZoom = container.querySelector('#psCropZoom');
  const rngPanX = container.querySelector('#psPanX');
  const rngPanY = container.querySelector('#psPanY');
  const chkCleanInk = container.querySelector('#psCleanInk');
  const chkAutoTrim = container.querySelector('#psAutoTrim');
  const rngInkStr = container.querySelector('#psInkStr');
  const chkNameDate = container.querySelector('#psAddNameDate');
  const nameDateInputs = container.querySelector('#psNameDateInputs');
  const inpPersonName = container.querySelector('#psPersonName');
  const inpPhotoDate = container.querySelector('#psPhotoDate');
  const complianceBar = container.querySelector('#psComplianceBar');
  const outTitle = container.querySelector('#psOutTitle');
  const outDims = container.querySelector('#psOutDims');
  const btnZoomFit = container.querySelector('#psZoomFit');
  const btnZoomFill = container.querySelector('#psZoomFill');
  const btnZoomOut = container.querySelector('#psZoomOut');
  const inpZoomPct = container.querySelector('#psZoomPct');
  const btnZoomIn = container.querySelector('#psZoomIn');
  const stage = container.querySelector('#psStage');
  const placeholder = container.querySelector('#psPlaceholder');
  const canvasWrap = container.querySelector('#psCanvasWrap');
  const psCanvas = container.querySelector('#psCanvas');
  const footLeft = container.querySelector('#psFootLeft');
  const footRight = container.querySelector('#psFootRight');

  for (const [id, p] of Object.entries(PORTAL_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = p.label;
    selPreset.appendChild(opt);
  }

  const curSlot = () => state.slots[state.activeSlot];

  function syncFormFromSlot() {
    const s = curSlot();
    slotTabs.querySelectorAll('.mode-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.slot === state.activeSlot);
    });
    dropTitle.textContent = state.activeSlot === 'sign'
      ? '+ Drop Signature Image (Written on White Paper)'
      : '+ Drop Customer Passport Photo';
    slotBadge.textContent = `${s.dpi} DPI · ${s.minKb}–${s.maxKb} KB`;
    selPreset.value = s.presetId;
    inpWidth.value = String(s.w);
    inpHeight.value = String(s.h);
    selUnit.value = s.unit;
    selDpi.value = String(s.dpi);
    inpMinKb.value = String(s.minKb);
    inpMaxKb.value = String(s.maxKb);
    selFitMode.value = s.fitMode;
    selFormat.value = s.format;
    rngZoom.value = String(s.zoomPct);
    rngPanX.value = String(s.panX);
    rngPanY.value = String(s.panY);
    chkCleanInk.checked = s.cleanInk;
    chkAutoTrim.checked = s.autoTrim;
    rngInkStr.value = String(s.inkStrength);
    chkNameDate.checked = s.addNameDate;
    nameDateInputs.hidden = !s.addNameDate;
    inpPersonName.value = s.personName;
    inpPhotoDate.value = s.photoDate;
  }

  function updateTopActions() {
    const hasPhoto = !!state.slots.photo.encoded?.blob;
    const hasSign = !!state.slots.sign.encoded?.blob;
    const active = curSlot();
    setActions([
      {
        id: 'btnPsDownloadActive',
        label: `↓ Save ${state.activeSlot === 'sign' ? 'Signature' : 'Photo'} (${active.encoded ? formatKb(active.encoded.bytes) : '—'})`,
        className: 'btn btn-primary',
        disabled: !active.encoded?.blob,
        onClick: () => downloadSlot(state.activeSlot)
      },
      {
        id: 'btnPsDownloadBoth',
        label: '↓ Save Both (Photo + Sign)',
        className: 'btn',
        disabled: !(hasPhoto && hasSign),
        onClick: () => {
          if (hasPhoto) downloadSlot('photo');
          if (hasSign) setTimeout(() => downloadSlot('sign'), 250);
        }
      }
    ]);
  }

  function applyZoom() {
    if (!psCanvas.width) return;
    const pad = 28;
    const availW = Math.max(220, stage.clientWidth - pad);
    const availH = Math.max(220, stage.clientHeight - pad);
    let scale = 1;
    if (state.zoomMode === 'fit') {
      scale = Math.min(availW / psCanvas.width, availH / psCanvas.height, 2.2);
    } else if (state.zoomMode === 'fill') {
      scale = availW / psCanvas.width;
    } else {
      scale = (state.zoomPct || 100) / 100;
    }
    psCanvas.style.width = `${Math.max(40, Math.round(psCanvas.width * scale))}px`;
    psCanvas.style.height = `${Math.max(40, Math.round(psCanvas.height * scale))}px`;
  }

  function renderPreview() {
    const s = curSlot();
    const has = !!s.previewBitmapCanvas;
    btnZoomFit.disabled = !has;
    btnZoomFill.disabled = !has;
    btnZoomOut.disabled = !has;
    inpZoomPct.disabled = !has;
    btnZoomIn.disabled = !has;
    btnZoomFit.classList.toggle('active', state.zoomMode === 'fit');
    btnZoomFill.classList.toggle('active', state.zoomMode === 'fill');
    inpZoomPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpZoomPct.value = String(state.zoomPct);

    if (!has) {
      placeholder.hidden = false;
      canvasWrap.hidden = true;
      outTitle.textContent = state.activeSlot === 'sign' ? 'Signature Preview' : 'Photo Preview';
      outDims.textContent = `${toPixels(s.w, s.unit, s.dpi)} × ${toPixels(s.h, s.unit, s.dpi)} px @ ${s.dpi} DPI`;
      complianceBar.textContent = `Target: ${toPixels(s.w, s.unit, s.dpi)}×${toPixels(s.h, s.unit, s.dpi)} px · ${s.dpi} DPI · ${s.minKb}–${s.maxKb} KB (${s.format.toUpperCase()})`;
      complianceBar.style.color = 'var(--text-muted)';
      footLeft.textContent = 'Exact Pixel · JFIF DPI · Target KB';
      footRight.textContent = '—';
      updateTopActions();
      return;
    }

    placeholder.hidden = true;
    canvasWrap.hidden = false;
    const viewC = s.previewBitmapCanvas;
    psCanvas.width = viewC.width;
    psCanvas.height = viewC.height;
    psCanvas.getContext('2d').drawImage(viewC, 0, 0);
    applyZoom();

    const kb = s.encoded.bytes / 1024;
    const minOk = kb >= s.minKb - 0.1;
    const maxOk = kb <= s.maxKb + 0.1;
    const pass = minOk && maxOk;
    outTitle.textContent = state.activeSlot === 'sign' ? 'Signature Output' : 'Photo Output';
    outDims.textContent = `${viewC.width} × ${viewC.height} px · ${s.dpi} DPI · ${formatKb(s.encoded.bytes)}`;

    complianceBar.innerHTML = pass
      ? `<strong style="color:#10b981;">✓ PORTAL READY</strong> — ${viewC.width}×${viewC.height} px · ${s.dpi} DPI header · <b>${formatKb(s.encoded.bytes)}</b> (within ${s.minKb}–${s.maxKb} KB)`
      : `<strong style="color:#f59e0b;">⚠ SIZE CHECK</strong> — ${viewC.width}×${viewC.height} px · ${s.dpi} DPI · <b>${formatKb(s.encoded.bytes)}</b> (target ${s.minKb}–${s.maxKb} KB)`;
    complianceBar.style.color = 'var(--text)';
    footLeft.textContent = `${s.filename} · ${s.format.toUpperCase()} (${Math.round(s.encoded.quality * 100)}% quality)`;
    footRight.textContent = `${viewC.width}×${viewC.height} px · ${s.dpi} DPI · ${formatKb(s.encoded.bytes)}`;
    updateTopActions();
  }

  let renderToken = 0;
  async function rebuildActiveSlot() {
    const s = curSlot();
    if (!s.rawCanvas) {
      renderPreview();
      return;
    }
    const token = ++renderToken;

    let src = rotateCanvas90(s.rawCanvas, s.rotSteps);
    if (s.cleanInk || s.autoTrim) {
      src = enhanceSignatureCanvas(src, { cleanInk: s.cleanInk, autoTrim: s.autoTrim, threshold: s.inkStrength });
    }

    const outW = Math.max(24, toPixels(s.w, s.unit, s.dpi));
    const outH = Math.max(24, toPixels(s.h, s.unit, s.dpi));
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d', { alpha: false });
    ctx.fillStyle = s.bgHex || '#ffffff';
    ctx.fillRect(0, 0, outW, outH);

    const stripH = s.addNameDate ? Math.max(22, Math.round(outH * 0.17)) : 0;
    const drawH = outH - stripH;

    let dw = outW;
    let dh = drawH;
    if (s.fitMode === 'cover') {
      const sc = Math.max(outW / src.width, drawH / src.height) * (s.zoomPct / 100);
      dw = src.width * sc;
      dh = src.height * sc;
    } else if (s.fitMode === 'contain') {
      const pad = 0.92;
      const sc = Math.min((outW * pad) / src.width, (drawH * pad) / src.height) * (s.zoomPct / 100);
      dw = src.width * sc;
      dh = src.height * sc;
    } else {
      dw = outW * (s.zoomPct / 100);
      dh = drawH * (s.zoomPct / 100);
    }

    const dx = (outW - dw) / 2 + (s.panX / 100) * outW;
    const dy = (drawH - dh) / 2 + (s.panY / 100) * drawH;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, dx, dy, dw, dh);

    if (s.addNameDate && stripH > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, outH - stripH, outW, stripH);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = Math.max(1, Math.round(outW / 280));
      ctx.beginPath();
      ctx.moveTo(0, outH - stripH);
      ctx.lineTo(outW, outH - stripH);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.max(10, Math.round(stripH * 0.42))}px sans-serif`;
      ctx.fillText((s.personName || 'NAME').toUpperCase(), outW / 2, outH - stripH * 0.68, outW - 10);
      ctx.font = `600 ${Math.max(9, Math.round(stripH * 0.34))}px sans-serif`;
      ctx.fillText((s.photoDate || '').toUpperCase(), outW / 2, outH - stripH * 0.28, outW - 10);
    }

    const encoded = await encodePortalTarget(out, {
      format: s.format,
      dpi: s.dpi,
      minKb: s.minKb,
      maxKb: s.maxKb
    });
    if (token !== renderToken) return;

    s.outCanvas = out;
    s.encoded = encoded;

    // Decode exact compressed file bytes so preview reveals real portal quality
    try {
      const compressedImg = await loadImageFromBlob(encoded.blob);
      if (token !== renderToken) return;
      s.previewBitmapCanvas = imageToCanvas(compressedImg, 4000);
    } catch {
      s.previewBitmapCanvas = out;
    }

    slotBadge.textContent = `${s.dpi} DPI · ${formatKb(encoded.bytes)}`;
    renderPreview();
  }

  async function loadImageIntoSlot(file, slotKey = state.activeSlot) {
    if (!file || !file.type.startsWith('image/')) {
      toast('Please select a valid JPG, PNG, or WEBP image.');
      return;
    }
    try {
      const img = await loadImageFromBlob(file);
      state.activeSlot = slotKey;
      const s = curSlot();
      s.rawCanvas = imageToCanvas(img, 1800);
      s.filename = file.name.replace(/\.[^.]+$/, '');
      s.rotSteps = 0;
      syncFormFromSlot();
      await rebuildActiveSlot();
      toast(`Loaded into ${slotKey === 'sign' ? 'Signature' : 'Photo'} slot — ${formatKb(s.encoded.bytes)}.`);
    } catch (err) {
      toast('Failed to load image: ' + err.message);
    }
  }

  async function loadSamplePhoto() {
    state.activeSlot = 'photo';
    const c = document.createElement('canvas');
    c.width = 500;
    c.height = 640;
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(0, 0, 500, 640);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(60, 640); ctx.quadraticCurveTo(85, 420, 250, 410); ctx.quadraticCurveTo(415, 420, 440, 640);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath(); ctx.moveTo(195, 415); ctx.lineTo(250, 520); ctx.lineTo(305, 415); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath(); ctx.ellipse(250, 200, 102, 108, 0, Math.PI * 0.9, Math.PI * 2.1); ctx.fill();
    ctx.fillStyle = '#e5a97c';
    ctx.fillRect(216, 330, 68, 92);
    ctx.beginPath(); ctx.ellipse(250, 232, 82, 110, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath(); ctx.arc(218, 218, 7, 0, Math.PI * 2); ctx.arc(282, 218, 7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#9a3412'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(250, 272, 22, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();

    const s = curSlot();
    s.rawCanvas = c;
    s.filename = 'Sample-Passport-Photo';
    s.rotSteps = 0;
    syncFormFromSlot();
    await rebuildActiveSlot();
    toast(`Sample Photo ready — ${s.previewBitmapCanvas.width}×${s.previewBitmapCanvas.height} px, ${formatKb(s.encoded.bytes)}.`);
  }

  async function loadSampleSignature() {
    state.activeSlot = 'sign';
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 300;
    const ctx = c.getContext('2d', { alpha: false });
    // Simulated slightly off-white paper + warm lighting gradient + handwritten cursive ink
    const bg = ctx.createLinearGradient(0, 0, 640, 300);
    bg.addColorStop(0, '#e5e7eb');
    bg.addColorStop(1, '#d6d3d1');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 640, 300);

    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(105, 195);
    ctx.bezierCurveTo(135, 70, 175, 75, 165, 185);
    ctx.bezierCurveTo(155, 225, 215, 120, 235, 175);
    ctx.bezierCurveTo(255, 210, 290, 100, 310, 180);
    ctx.bezierCurveTo(335, 200, 370, 125, 395, 178);
    ctx.bezierCurveTo(425, 205, 470, 130, 520, 155);
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(130, 222);
    ctx.quadraticCurveTo(310, 204, 495, 218);
    ctx.stroke();

    const s = curSlot();
    s.rawCanvas = c;
    s.filename = 'Sample-Handwritten-Sign';
    s.rotSteps = 0;
    syncFormFromSlot();
    await rebuildActiveSlot();
    toast(`Sample Signature cleaned & sized — ${s.previewBitmapCanvas.width}×${s.previewBitmapCanvas.height} px, ${formatKb(s.encoded.bytes)}.`);
  }

  function downloadSlot(slotKey) {
    const s = state.slots[slotKey];
    if (!s.encoded?.blob) return;
    const url = URL.createObjectURL(s.encoded.blob);
    const a = document.createElement('a');
    a.href = url;
    const ext = s.format === 'png' ? 'png' : 'jpg';
    const pxW = s.previewBitmapCanvas?.width || toPixels(s.w, s.unit, s.dpi);
    const pxH = s.previewBitmapCanvas?.height || toPixels(s.h, s.unit, s.dpi);
    a.download = `${s.filename}-${pxW}x${pxH}-${s.dpi}dpi.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`Saved ${slotKey === 'sign' ? 'Signature' : 'Photo'} (${formatKb(s.encoded.bytes)} @ ${s.dpi} DPI).`);
  }

  // Event listeners
  slotTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.mode-tab[data-slot]');
    if (!b || b.dataset.slot === state.activeSlot) return;
    state.activeSlot = b.dataset.slot;
    syncFormFromSlot();
    renderPreview();
  });

  container.querySelector('#btnPsPick').addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  container.querySelector('#btnPsSamplePhoto').addEventListener('click', (e) => { e.stopPropagation(); loadSamplePhoto(); });
  container.querySelector('#btnPsSampleSign').addEventListener('click', (e) => { e.stopPropagation(); loadSampleSignature(); });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.[0]) loadImageIntoSlot(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) loadImageIntoSlot(f);
  });

  selPreset.addEventListener('change', () => {
    const s = curSlot();
    const id = selPreset.value;
    s.presetId = id;
    const p = PORTAL_PRESETS[id];
    if (p && id !== 'custom') {
      s.w = p.w; s.h = p.h; s.unit = p.unit; s.dpi = p.dpi;
      s.minKb = p.minKb; s.maxKb = p.maxKb; s.fitMode = p.fit;
      s.cleanInk = p.kind === 'sign';
      s.autoTrim = p.kind === 'sign';
    }
    syncFormFromSlot();
    rebuildActiveSlot();
  });

  const markCustomAndRebuild = () => {
    const s = curSlot();
    s.presetId = 'custom';
    s.w = Math.max(1, Number(inpWidth.value) || 1);
    s.h = Math.max(1, Number(inpHeight.value) || 1);
    s.unit = selUnit.value;
    s.dpi = Number(selDpi.value) || 300;
    s.minKb = Math.max(0, Number(inpMinKb.value) || 0);
    s.maxKb = Math.max(2, Number(inpMaxKb.value) || 50);
    selPreset.value = 'custom';
    rebuildActiveSlot();
  };

  inpWidth.addEventListener('change', markCustomAndRebuild);
  inpHeight.addEventListener('change', markCustomAndRebuild);
  selUnit.addEventListener('change', markCustomAndRebuild);
  selDpi.addEventListener('change', markCustomAndRebuild);
  inpMinKb.addEventListener('change', () => { curSlot().minKb = Math.max(0, Number(inpMinKb.value) || 0); rebuildActiveSlot(); });
  inpMaxKb.addEventListener('change', () => { curSlot().maxKb = Math.max(2, Number(inpMaxKb.value) || 50); rebuildActiveSlot(); });

  selFitMode.addEventListener('change', () => { curSlot().fitMode = selFitMode.value; rebuildActiveSlot(); });
  selFormat.addEventListener('change', () => { curSlot().format = selFormat.value; rebuildActiveSlot(); });
  btnRotate.addEventListener('click', () => { curSlot().rotSteps = (curSlot().rotSteps + 1) % 4; rebuildActiveSlot(); });

  rngZoom.addEventListener('input', () => { curSlot().zoomPct = Number(rngZoom.value); rebuildActiveSlot(); });
  rngPanX.addEventListener('input', () => { curSlot().panX = Number(rngPanX.value); rebuildActiveSlot(); });
  rngPanY.addEventListener('input', () => { curSlot().panY = Number(rngPanY.value); rebuildActiveSlot(); });

  chkCleanInk.addEventListener('change', () => { curSlot().cleanInk = chkCleanInk.checked; rebuildActiveSlot(); });
  chkAutoTrim.addEventListener('change', () => { curSlot().autoTrim = chkAutoTrim.checked; rebuildActiveSlot(); });
  rngInkStr.addEventListener('change', () => { curSlot().inkStrength = Number(rngInkStr.value); rebuildActiveSlot(); });

  chkNameDate.addEventListener('change', () => {
    curSlot().addNameDate = chkNameDate.checked;
    nameDateInputs.hidden = !chkNameDate.checked;
    rebuildActiveSlot();
  });
  inpPersonName.addEventListener('input', () => { curSlot().personName = inpPersonName.value; rebuildActiveSlot(); });
  inpPhotoDate.addEventListener('input', () => { curSlot().photoDate = inpPhotoDate.value; rebuildActiveSlot(); });

  btnZoomFit.addEventListener('click', () => { state.zoomMode = 'fit'; renderPreview(); });
  btnZoomFill.addEventListener('click', () => { state.zoomMode = 'fill'; renderPreview(); });
  const applyCustomZoom = () => {
    state.zoomMode = 'percent';
    state.zoomPct = Math.max(25, Math.min(600, Math.round(Number(inpZoomPct.value) || 100)));
    renderPreview();
  };
  inpZoomPct.addEventListener('change', applyCustomZoom);
  inpZoomPct.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCustomZoom(); inpZoomPct.blur(); } });
  btnZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 150, 200, 300, 400, 600];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = [...steps].reverse().find((v) => v < cur) ?? steps[0];
    renderPreview();
  });
  btnZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 150, 200, 300, 400, 600];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = steps.find((v) => v > cur) ?? steps[steps.length - 1];
    renderPreview();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnZoomIn.click(); else btnZoomOut.click();
  }, { passive: false });

  syncFormFromSlot();
  renderPreview();
}

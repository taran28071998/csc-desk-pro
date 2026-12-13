import { buildFittedPdfFromJpegPages, printCanvasSheets } from '../core/pdf-builder.js';
import { ensurePdfJs } from '../core/pdf-loader.js';

const SAVED_SIGS_KEY = 'cafestudio-saved-sigs-v1';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadSavedSignatures() {
  try {
    const raw = localStorage.getItem(SAVED_SIGS_KEY);
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveSignatureDataUrl(dataUrl) {
  const list = loadSavedSignatures().filter((u) => u !== dataUrl);
  list.unshift(dataUrl);
  try {
    localStorage.setItem(SAVED_SIGS_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {
    // ignore quota limits
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

function loadImageFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  return loadImage(url).finally(() => URL.revokeObjectURL(url));
}

function trimTransparentCanvas(srcCanvas, pad = 6) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const data = srcCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const cw = Math.min(w, maxX - minX + 1 + pad * 2);
  const ch = Math.min(h, maxY - minY + 1 + pad * 2);
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d').drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, cw, ch);
  return out;
}

function stripPaperFromSignaturePhoto(img) {
  const maxW = 640;
  const sc = Math.min(1, maxW / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * sc));
  const h = Math.max(1, Math.round(img.height * sc));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const lums = [];
  for (let i = 0; i < d.length; i += 16) {
    lums.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  lums.sort((a, b) => a - b);
  const paperLum = lums[Math.floor(lums.length * 0.78)] || 210;
  const thresh = Math.max(135, paperLum - 28);

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum >= thresh) {
      d[i + 3] = 0;
    } else {
      const inkStrength = Math.min(1, (thresh - lum) / 55);
      d[i + 3] = Math.round(inkStrength * 255);
      d[i] = Math.round(r * 0.65);
      d[i + 1] = Math.round(g * 0.65);
      d[i + 2] = Math.round(b * 0.78);
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return trimTransparentCanvas(c, 8) || c;
}

function rotateCanvas90CW(src) {
  const c = document.createElement('canvas');
  c.width = src.height;
  c.height = src.width;
  const ctx = c.getContext('2d', { alpha: false });
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

function makeThumbUrl(canvas) {
  const t = document.createElement('canvas');
  const s = Math.min(1, 130 / Math.max(canvas.width, canvas.height));
  t.width = Math.max(1, Math.round(canvas.width * s));
  t.height = Math.max(1, Math.round(canvas.height * s));
  t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.72);
}

/**
 * Sample median paper background color slightly above/left of an extracted text box
 * so in-place PDF text replacement blends cleanly even on tinted forms.
 */
function sampleLocalPaperColor(canvas, nx, ny, nw, nh) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const w = canvas.width;
  const h = canvas.height;
  const sx = Math.max(0, Math.min(w - 1, Math.round((nx - 0.004) * w)));
  const sy = Math.max(0, Math.min(h - 1, Math.round((ny - 0.004) * h)));
  const px = ctx.getImageData(sx, sy, 1, 1).data;
  const lum = 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2];
  return lum > 175 ? `rgb(${px[0]},${px[1]},${px[2]})` : '#ffffff';
}

function extractPdfTextBlocks(textContent, viewport) {
  const raw = [];
  const vw = viewport.width || 1;
  const vh = viewport.height || 1;
  for (const item of textContent.items || []) {
    const str = String(item.str || '');
    if (!str.trim()) continue;
    const tx = window.pdfjsLib?.Util?.transform
      ? window.pdfjsLib.Util.transform(viewport.transform, item.transform)
      : null;
    if (!tx) continue;
    const fontH = Math.max(8, Math.hypot(tx[2], tx[3]) || (item.height * viewport.scale) || 14);
    const x = tx[4];
    const yTop = tx[5] - fontH * 0.92;
    const itemW = Math.max(fontH * 0.5, (item.width || 0) * viewport.scale);
    const itemH = fontH * 1.25;
    raw.push({
      str,
      nx: Math.max(0, Math.min(0.98, x / vw)),
      ny: Math.max(0, Math.min(0.98, yTop / vh)),
      nw: Math.max(0.01, Math.min(0.95, itemW / vw)),
      nh: Math.max(0.012, Math.min(0.2, itemH / vh)),
      fontPxNorm: fontH / vh
    });
  }

  // Merge adjacent spans on the same baseline row (like Adobe Acrobat Pro paragraph/line selection)
  raw.sort((a, b) => (Math.abs(a.ny - b.ny) < Math.min(a.nh, b.nh) * 0.4 ? a.nx - b.nx : a.ny - b.ny));
  const merged = [];
  for (const cur of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.ny - cur.ny) <= Math.max(prev.nh, cur.nh) * 0.45 &&
      cur.nx - (prev.nx + prev.nw) <= Math.max(prev.fontPxNorm * 1.8, 0.025) &&
      cur.nx >= prev.nx - 0.01
    ) {
      const gap = cur.nx - (prev.nx + prev.nw);
      const joiner = gap > prev.fontPxNorm * 0.25 && !prev.str.endsWith(' ') && !cur.str.startsWith(' ') ? ' ' : '';
      const newRight = Math.max(prev.nx + prev.nw, cur.nx + cur.nw);
      prev.str = prev.str + joiner + cur.str;
      prev.nw = Math.min(0.96, newRight - prev.nx);
      prev.nh = Math.max(prev.nh, cur.nh);
      prev.ny = Math.min(prev.ny, cur.ny);
      prev.fontPxNorm = Math.max(prev.fontPxNorm, cur.fontPxNorm);
    } else {
      merged.push({ id: merged.length + 1, ...cur, edited: false });
    }
  }
  return merged;
}

export function mountPdfEditor(container, { setActions, toast }) {
  const state = {
    pages: [], // { uid, label, baseCanvas, thumbUrl, pageW, pageH, annotations: [], pdfTextItems: [] }
    activePageIdx: 0,
    docName: 'Edited-Document',
    tool: 'select', // 'select' | 'editpdf' | 'text' | 'pen' | 'shape' | 'cover' | 'sign' | 'stamp'
    leftTab: 'pages', // 'pages' | 'markups'
    selectedAnnId: null,
    inlineEditingId: null,
    inlinePreSnap: null,
    history: [],
    redoStack: [],
    zoomMode: 'fit', // 'fit' | 'fill' | 'percent'
    zoomPct: 100,
    nextPageUid: 1,
    nextAnnId: 1,
    drag: null,
    find: {
      open: false,
      query: '',
      matches: [], // [{ pageIdx, block }]
      cursor: 0
    },
    watermark: {
      enabled: false,
      text: 'CONFIDENTIAL',
      color: '#dc2626',
      opacity: 0.16,
      size: 64
    },
    pageNumbers: {
      enabled: false,
      format: 'Page {n} of {total}',
      position: 'bottom-right'
    },
    textOpts: {
      text: 'Verified Citizen',
      size: 24,
      font: 'sans-serif',
      color: '#0f172a',
      bold: true,
      italic: false,
      opaqueBg: false
    },
    penOpts: {
      color: '#1d4ed8',
      width: 4
    },
    shapeOpts: {
      kind: 'rect', // 'rect' | 'circle' | 'arrow' | 'line' | 'highlight'
      color: '#dc2626',
      strokeWidth: 4
    },
    coverOpts: {
      mode: 'whiteout', // 'whiteout' | 'redact' | 'highlight'
      label: ''
    },
    stampOpts: {
      text: 'VERIFIED',
      color: '#15803d'
    },
    sigInk: '#0f172a'
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="dropzone" id="edDropzone" tabindex="0" role="button" aria-label="Load PDF or document image" style="padding:14px;">
          <strong>+ Open PDF or Image (Acrobat Editor)</strong>
          <span>Edit PDF text, organize pages, redact, watermark, draw &amp; E-Sign</span>
          <div style="margin-top:8px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnEdPick">Open PDF / Photo</button>
            <button type="button" class="btn btn-sm" id="btnEdSample">Try Sample Form</button>
          </div>
          <input type="file" id="edFileInput" accept="application/pdf,.pdf,image/*" hidden />
          <input type="file" id="edInsertInput" accept="application/pdf,.pdf,image/*" multiple hidden />
        </div>

        <div class="card settings-bar" style="display:flex; flex-direction:column; gap:8px;">
          <div class="mode-tabs" id="edToolTabs" style="width:100%; flex-wrap:wrap;">
            <button type="button" class="mode-tab active" data-tool="select" title="Select, move, resize or delete markups">🖱 Move</button>
            <button type="button" class="mode-tab" data-tool="editpdf" title="Click existing PDF text to edit in place">📝 Edit Text</button>
            <button type="button" class="mode-tab" data-tool="text" title="Add new text anywhere">🔤 Text</button>
            <button type="button" class="mode-tab" data-tool="pen" title="Freehand pen drawing">✒ Pen</button>
            <button type="button" class="mode-tab" data-tool="shape" title="Rectangles, circles, arrows, checkmarks">🔷 Shapes</button>
            <button type="button" class="mode-tab" data-tool="cover" title="Whiteout eraser or black redaction">⬛ Redact</button>
            <button type="button" class="mode-tab" data-tool="sign" title="Handwritten E-Signature">✍ Sign</button>
            <button type="button" class="mode-tab" data-tool="stamp" title="Rubber stamps & Date">🔖 Stamp</button>
          </div>

          <div id="edToolPanel" style="display:flex; flex-direction:column; gap:8px;">
            <div data-panel="select" style="font-size:12px; color:var(--text-muted); display:flex; flex-direction:column; gap:6px;">
              <span>Click any annotation to drag, resize corner handle, or edit text below.</span>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" id="edDupSel" disabled>⧉ Duplicate</button>
                <button type="button" class="btn btn-sm" id="edFrontSel" disabled>↑ Bring Front</button>
                <button type="button" class="btn btn-sm" id="edBackSel" disabled>↓ Send Back</button>
              </div>
            </div>

            <div data-panel="editpdf" hidden style="font-size:12px; color:var(--text-muted); display:flex; flex-direction:column; gap:6px;">
              <span><b>Acrobat Edit PDF Mode:</b> Dashed blue boxes show editable PDF text runs. Click any text box on the page to edit it in place!</span>
              <span id="edPdfTextCount" style="color:var(--accent); font-weight:600;">No selectable PDF text extracted on current page yet.</span>
            </div>

            <div data-panel="text" hidden style="display:flex; flex-direction:column; gap:8px;">
              <div class="field">
                <label for="edTxtInput">Text to Place (click page to stamp)</label>
                <input type="text" id="edTxtInput" value="Verified Citizen" style="padding:6px 9px; border-radius:var(--radius-sm); border:1px solid var(--border); background:var(--surface-2);" />
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <div class="field">
                  <label for="edTxtFont">Font Style</label>
                  <select id="edTxtFont">
                    <option value="sans-serif" selected>Sans (Clean)</option>
                    <option value="Georgia, serif">Serif (Times)</option>
                    <option value="'Courier New', monospace">Mono (Typewriter)</option>
                  </select>
                </div>
                <div class="field">
                  <label for="edTxtColor">Ink Color</label>
                  <select id="edTxtColor">
                    <option value="#0f172a" selected>Dark Ink</option>
                    <option value="#1d4ed8">Blue Pen</option>
                    <option value="#dc2626">Red Ink</option>
                    <option value="#15803d">Green Ink</option>
                  </select>
                </div>
              </div>
              <div style="display:grid; grid-template-columns:1fr auto auto auto; gap:8px; align-items:center;">
                <div class="field">
                  <label for="edTxtSize">Size (<span id="edTxtSizeLbl">24</span>)</label>
                  <input type="range" id="edTxtSize" min="10" max="60" value="24" />
                </div>
                <label class="page-check" style="font-size:12px;"><input type="checkbox" id="edTxtBold" checked /> <b>B</b></label>
                <label class="page-check" style="font-size:12px;"><input type="checkbox" id="edTxtItalic" /> <i>I</i></label>
                <label class="page-check" style="font-size:12px;" title="Draw white fill behind text"><input type="checkbox" id="edTxtOpaque" /> Bg</label>
              </div>
            </div>

            <div data-panel="pen" hidden style="display:flex; flex-direction:column; gap:8px;">
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <div class="field">
                  <label for="edPenColor">Pen Ink</label>
                  <select id="edPenColor">
                    <option value="#1d4ed8" selected>Blue Pen</option>
                    <option value="#dc2626">Red Grading</option>
                    <option value="#0f172a">Black Ink</option>
                    <option value="#15803d">Green Ink</option>
                  </select>
                </div>
                <div class="field">
                  <label for="edPenWidth">Thickness (<span id="edPenWidthLbl">4</span>px)</label>
                  <input type="range" id="edPenWidth" min="2" max="14" value="4" />
                </div>
              </div>
            </div>

            <div data-panel="shape" hidden style="display:flex; flex-direction:column; gap:8px;">
              <div style="display:grid; grid-template-columns:1fr 110px; gap:8px;">
                <div class="field">
                  <label for="edShapeKind">Shape / Form Symbol</label>
                  <select id="edShapeKind">
                    <option value="rect" selected>Rectangle Box</option>
                    <option value="circle">Circle / Oval</option>
                    <option value="arrow">Pointer Arrow</option>
                    <option value="line">Straight Line / Underline</option>
                    <option value="highlight">Highlight Strip</option>
                  </select>
                </div>
                <div class="field">
                  <label for="edShapeColor">Color</label>
                  <select id="edShapeColor">
                    <option value="#dc2626" selected>Red</option>
                    <option value="#1d4ed8">Blue</option>
                    <option value="#15803d">Green</option>
                    <option value="#0f172a">Black</option>
                  </select>
                </div>
              </div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" id="edSymCheck">✔ Checkmark</button>
                <button type="button" class="btn btn-sm" id="edSymCross">✕ Cross</button>
                <button type="button" class="btn btn-sm" id="edSymDot">● Bullet</button>
              </div>
            </div>

            <div data-panel="cover" hidden style="display:flex; flex-direction:column; gap:8px;">
              <div class="field">
                <label for="edCoverMode">Cover / True Redaction (flattened on Save PDF)</label>
                <select id="edCoverMode">
                  <option value="whiteout" selected>Whiteout Eraser (#ffffff)</option>
                  <option value="redact">True Black Redaction (permanent burn-in)</option>
                  <option value="highlight">Yellow Highlighter</option>
                </select>
              </div>
            </div>

            <div data-panel="sign" hidden style="display:flex; flex-direction:column; gap:8px;">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                <span style="font-size:12px; font-weight:600;">Draw Signature:</span>
                <div style="display:flex; gap:6px; align-items:center;">
                  <select id="edSigInk" style="padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;">
                    <option value="#0f172a" selected>Black Pen</option>
                    <option value="#1d4ed8">Blue Pen</option>
                  </select>
                  <button type="button" class="btn btn-sm" id="edSigClear">Clear</button>
                </div>
              </div>
              <canvas id="edSigPad" width="320" height="100" style="width:100%; height:100px; background:#ffffff; border:1px dashed var(--border); border-radius:8px; touch-action:none; cursor:crosshair;"></canvas>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-primary" id="edSigPlace" style="flex:1;">+ Place Signature</button>
                <button type="button" class="btn btn-sm" id="edSigUploadBtn">⬆ Sign Photo</button>
                <input type="file" id="edSigUpload" accept="image/*" hidden />
              </div>
              <div id="edSavedSigs" style="display:flex; gap:6px; flex-wrap:wrap;"></div>
            </div>

            <div data-panel="stamp" hidden style="display:flex; flex-direction:column; gap:8px;">
              <div style="display:grid; grid-template-columns:1fr 100px; gap:8px;">
                <div class="field">
                  <label for="edStampText">Stamp Text</label>
                  <input type="text" id="edStampText" value="VERIFIED" style="padding:6px 9px; border-radius:var(--radius-sm); border:1px solid var(--border); background:var(--surface-2);" />
                </div>
                <div class="field">
                  <label for="edStampColor">Color</label>
                  <select id="edStampColor">
                    <option value="#15803d" selected>Green</option>
                    <option value="#1d4ed8">Blue</option>
                    <option value="#dc2626">Red</option>
                  </select>
                </div>
              </div>
              <div style="display:flex; gap:5px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" data-quick-stamp="APPROVED">APPROVED</button>
                <button type="button" class="btn btn-sm" data-quick-stamp="VERIFIED">VERIFIED</button>
                <button type="button" class="btn btn-sm" data-quick-stamp="PAID">PAID</button>
                <button type="button" class="btn btn-sm" data-quick-stamp="ORIGINAL SEEN">ORIG SEEN</button>
                <button type="button" class="btn btn-sm" id="edStampDate">Date</button>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="edStampPlace">+ Place Stamp on Page</button>
            </div>
          </div>
        </div>

        <div class="card queue-panel" style="min-height:220px;">
          <div class="queue-header">
            <div class="mode-tabs" id="edLeftTabs">
              <button type="button" class="mode-tab active" data-ltab="pages">Pages (<span id="edPagesBadge">0</span>)</button>
              <button type="button" class="mode-tab" data-ltab="markups">Markups (<span id="edMarksBadge">0</span>)</button>
            </div>
            <div style="display:flex; gap:4px; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="edAddBlank" disabled title="Insert Blank Page">+Blank</button>
              <button type="button" class="btn btn-sm" id="edInsertDoc" disabled title="Insert PDF or Image pages">+PDF/Img</button>
              <button type="button" class="btn btn-sm btn-danger" id="edClearPage" disabled title="Clear page markups">Clear</button>
            </div>
          </div>
          <div class="queue-list" id="edSideList">
            <div class="queue-empty">Open a PDF or image to organize pages and view all markups.</div>
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" id="edPrevPg" disabled>◀</button>
            <span id="edPageLabel" style="font-size:12px; color:var(--text-muted); min-width:70px; text-align:center;">Page 0/0</span>
            <button type="button" class="btn btn-sm" id="edNextPg" disabled>▶</button>
            <button type="button" class="btn btn-sm" id="edUndo" disabled title="Undo (Ctrl+Z)">↩ Undo</button>
            <button type="button" class="btn btn-sm" id="edRedo" disabled title="Redo (Ctrl+Y)">↪ Redo</button>
            <button type="button" class="btn btn-sm" id="edRotPage" disabled title="Rotate current page 90°">⟳ Rotate</button>
            <button type="button" class="btn btn-sm btn-danger" id="edDeleteSel" disabled>🗑 Delete</button>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Editor Zoom Controls">
              <button type="button" class="btn btn-sm active" id="edZoomFit" disabled>Fit</button>
              <button type="button" class="btn btn-sm" id="edZoomFill" disabled>Fill</button>
              <button type="button" class="btn btn-sm" id="edZoomOut" disabled>−</button>
              <label class="zoom-input-wrap" title="Custom zoom % (25–500)">
                <input type="number" id="edZoomPct" class="zoom-input" min="25" max="500" step="5" value="100" list="zoomPresetsEd" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsEd">
                <option value="50"></option><option value="75"></option><option value="100"></option>
                <option value="125"></option><option value="150"></option><option value="200"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="edZoomIn" disabled>+</button>
            </div>
          </div>
        </div>

        <div id="edFindBar" hidden style="padding:8px 14px; border-bottom:1px solid var(--border); background:var(--surface); display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <input type="text" id="edFindQuery" placeholder="Find text in PDF (e.g. Name, Citizen, Aadhaar)…" style="flex:1; min-width:180px; padding:5px 9px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
          <span id="edFindStatus" style="font-size:12px; color:var(--text-muted);">0 matches</span>
          <button type="button" class="btn btn-sm" id="edFindPrev" disabled>◀</button>
          <button type="button" class="btn btn-sm" id="edFindNext" disabled>▶</button>
          <button type="button" class="btn btn-sm" id="edFindHighlight" disabled>Highlight All</button>
          <button type="button" class="btn btn-sm btn-danger" id="edFindRedact" disabled>Redact All</button>
          <button type="button" class="btn btn-sm" id="edFindClose">✕</button>
        </div>

        <div class="editor-stage" id="edStage">
          <div class="stage-placeholder" id="edPlaceholder">
            <strong>Acrobat Pro Workspace Ready</strong>
            <p>Open any PDF or scanned photo to edit existing PDF text in place, organize/rotate pages, draw ink/shapes, add watermarks &amp; page numbers, redact, or E-Sign.</p>
          </div>
          <div class="crop-canvas-wrap" id="edCanvasWrap" hidden>
            <canvas id="edCanvas"></canvas>
            <div id="edInlineWrap" hidden style="position:absolute; left:0; top:0; z-index:12; pointer-events:auto;">
              <input type="text" id="edInlineInput" aria-label="Edit text inline on document" style="box-sizing:border-box; min-width:110px; border:1.5px solid #2563eb; border-radius:4px; padding:1px 6px; outline:none; background:rgba(255,255,255,0.96); color:#0f172a; box-shadow:0 3px 12px rgba(37,99,235,0.28);" />
            </div>
            <div id="edFloatBar" hidden style="position:absolute; left:0; top:0; z-index:15; display:flex; align-items:center; flex-wrap:wrap; gap:4px; padding:5px 8px; border-radius:9px; background:var(--surface); border:1px solid var(--border); box-shadow:var(--shadow-md); pointer-events:auto; max-width:min(480px, 98%);">
              <button type="button" class="btn btn-sm" id="edFbEditInline" title="Edit text directly on page" style="padding:2px 7px;">✏ Edit</button>
              <select id="edFbFont" title="Font Family" style="padding:2px 5px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px;">
                <option value="sans-serif">Sans</option>
                <option value="Georgia, serif">Serif</option>
                <option value="'Courier New', monospace">Mono</option>
              </select>
              <button type="button" class="btn btn-sm" id="edFbSizeDown" title="Smaller text" style="padding:2px 6px;">A-</button>
              <span id="edFbSizeVal" style="font-size:11px; font-weight:700; min-width:20px; text-align:center;">24</span>
              <button type="button" class="btn btn-sm" id="edFbSizeUp" title="Larger text" style="padding:2px 6px;">A+</button>
              <button type="button" class="btn btn-sm" id="edFbBold" title="Bold" style="padding:2px 7px; font-weight:800;">B</button>
              <button type="button" class="btn btn-sm" id="edFbItalic" title="Italic" style="padding:2px 7px; font-style:italic;">I</button>
              <button type="button" class="btn btn-sm" id="edFbUnderline" title="Underline" style="padding:2px 7px; text-decoration:underline;">U</button>
              <input type="color" id="edFbColor" value="#0f172a" title="Text / Ink Color" style="width:24px; height:22px; padding:0; border:1px solid var(--border); border-radius:4px; background:transparent; cursor:pointer;" />
              <button type="button" class="btn btn-sm" id="edFbBg" title="Whiteout Mask behind text" style="padding:2px 6px;">Bg</button>
              <button type="button" class="btn btn-sm" id="edFbDup" title="Duplicate" style="padding:2px 6px;">⧉</button>
              <button type="button" class="btn btn-sm btn-danger" id="edFbDel" title="Delete" style="padding:2px 6px;">🗑</button>
              <button type="button" class="btn btn-sm btn-primary" id="edFbDone" title="Commit &amp; Close (Enter)" style="padding:2px 8px;">✓</button>
            </div>
          </div>
        </div>

        <div class="editor-controls" id="edInspector">
          <span id="edInspectHint" style="font-size:12px; color:var(--text-muted);">Ready — open a PDF/photo or click Try Sample Form.</span>
          <div id="edEditBox" hidden style="display:flex; gap:8px; align-items:center; flex:1; max-width:400px;">
            <input type="text" id="edEditTxt" placeholder="Edit selected text…" style="flex:1; padding:5px 9px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <button type="button" class="btn btn-sm btn-primary" id="edEditApply">Update Text</button>
          </div>
        </div>
      </div>
    </div>
  `;

  // DOM refs
  const dropzone = container.querySelector('#edDropzone');
  const fileInput = container.querySelector('#edFileInput');
  const insertInput = container.querySelector('#edInsertInput');
  const toolTabs = container.querySelector('#edToolTabs');
  const toolPanel = container.querySelector('#edToolPanel');
  const pdfTextCountEl = container.querySelector('#edPdfTextCount');
  const txtInput = container.querySelector('#edTxtInput');
  const txtFont = container.querySelector('#edTxtFont');
  const txtSize = container.querySelector('#edTxtSize');
  const txtSizeLbl = container.querySelector('#edTxtSizeLbl');
  const txtColor = container.querySelector('#edTxtColor');
  const txtBold = container.querySelector('#edTxtBold');
  const txtItalic = container.querySelector('#edTxtItalic');
  const txtOpaque = container.querySelector('#edTxtOpaque');
  const penColor = container.querySelector('#edPenColor');
  const penWidth = container.querySelector('#edPenWidth');
  const penWidthLbl = container.querySelector('#edPenWidthLbl');
  const shapeKind = container.querySelector('#edShapeKind');
  const shapeColor = container.querySelector('#edShapeColor');
  const coverMode = container.querySelector('#edCoverMode');
  const sigPad = container.querySelector('#edSigPad');
  const sigInk = container.querySelector('#edSigInk');
  const sigUpload = container.querySelector('#edSigUpload');
  const savedSigsEl = container.querySelector('#edSavedSigs');
  const stampText = container.querySelector('#edStampText');
  const stampColor = container.querySelector('#edStampColor');

  const leftTabs = container.querySelector('#edLeftTabs');
  const pagesBadge = container.querySelector('#edPagesBadge');
  const marksBadge = container.querySelector('#edMarksBadge');
  const sideList = container.querySelector('#edSideList');
  const btnAddBlank = container.querySelector('#edAddBlank');
  const btnInsertDoc = container.querySelector('#edInsertDoc');
  const btnUndo = container.querySelector('#edUndo');
  const btnRedo = container.querySelector('#edRedo');
  const btnClearPage = container.querySelector('#edClearPage');

  const btnDupSel = container.querySelector('#edDupSel');
  const btnFrontSel = container.querySelector('#edFrontSel');
  const btnBackSel = container.querySelector('#edBackSel');

  const btnPrevPg = container.querySelector('#edPrevPg');
  const btnNextPg = container.querySelector('#edNextPg');
  const lblPage = container.querySelector('#edPageLabel');
  const btnRotPage = container.querySelector('#edRotPage');
  const btnDeleteSel = container.querySelector('#edDeleteSel');
  const btnZoomFit = container.querySelector('#edZoomFit');
  const btnZoomFill = container.querySelector('#edZoomFill');
  const btnZoomOut = container.querySelector('#edZoomOut');
  const inpZoomPct = container.querySelector('#edZoomPct');
  const btnZoomIn = container.querySelector('#edZoomIn');

  const findBar = container.querySelector('#edFindBar');
  const findQuery = container.querySelector('#edFindQuery');
  const findStatus = container.querySelector('#edFindStatus');
  const findPrev = container.querySelector('#edFindPrev');
  const findNext = container.querySelector('#edFindNext');
  const findHighlight = container.querySelector('#edFindHighlight');
  const findRedact = container.querySelector('#edFindRedact');

  const stage = container.querySelector('#edStage');
  const placeholder = container.querySelector('#edPlaceholder');
  const canvasWrap = container.querySelector('#edCanvasWrap');
  const edCanvas = container.querySelector('#edCanvas');
  const inspectHint = container.querySelector('#edInspectHint');
  const editBox = container.querySelector('#edEditBox');
  const editTxt = container.querySelector('#edEditTxt');
  const editApply = container.querySelector('#edEditApply');

  const inlineWrap = container.querySelector('#edInlineWrap');
  const inlineInput = container.querySelector('#edInlineInput');
  const floatBar = container.querySelector('#edFloatBar');
  const fbEditInline = container.querySelector('#edFbEditInline');
  const fbFont = container.querySelector('#edFbFont');
  const fbSizeDown = container.querySelector('#edFbSizeDown');
  const fbSizeVal = container.querySelector('#edFbSizeVal');
  const fbSizeUp = container.querySelector('#edFbSizeUp');
  const fbBold = container.querySelector('#edFbBold');
  const fbItalic = container.querySelector('#edFbItalic');
  const fbUnderline = container.querySelector('#edFbUnderline');
  const fbColor = container.querySelector('#edFbColor');
  const fbBg = container.querySelector('#edFbBg');
  const fbDup = container.querySelector('#edFbDup');
  const fbDel = container.querySelector('#edFbDel');
  const fbDone = container.querySelector('#edFbDone');

  function getActivePage() {
    return state.pages[state.activePageIdx] || null;
  }

  function cloneAnnotation(a) {
    return {
      ...a,
      points: Array.isArray(a.points) ? a.points.map((p) => ({ ...p })) : undefined
    };
  }

  function captureDocSnapshot(label = 'Edit') {
    return {
      label,
      activePageIdx: state.activePageIdx,
      selectedAnnId: state.selectedAnnId,
      watermark: { ...state.watermark },
      pageNumbers: { ...state.pageNumbers },
      pages: state.pages.map((p) => ({
        ...p,
        annotations: p.annotations.map(cloneAnnotation),
        pdfTextItems: (p.pdfTextItems || []).map((b) => ({ ...b }))
      }))
    };
  }

  function restoreDocSnapshot(snap) {
    if (!snap) return;
    state.pages = snap.pages.map((p) => ({
      ...p,
      annotations: p.annotations.map(cloneAnnotation),
      pdfTextItems: (p.pdfTextItems || []).map((b) => ({ ...b }))
    }));
    state.activePageIdx = Math.max(0, Math.min(state.pages.length - 1, snap.activePageIdx));
    state.selectedAnnId = snap.selectedAnnId;
    state.watermark = { ...snap.watermark };
    state.pageNumbers = { ...snap.pageNumbers };
    updateTopActions();
    renderSideList();
    renderStage();
  }

  function syncUndoRedoButtons() {
    btnUndo.disabled = state.history.length === 0;
    btnRedo.disabled = state.redoStack.length === 0;
    const undoTop = state.history[state.history.length - 1];
    const redoTop = state.redoStack[state.redoStack.length - 1];
    btnUndo.title = undoTop ? `Undo: ${undoTop.label} (Ctrl+Z)` : 'Undo (Ctrl+Z)';
    btnRedo.title = redoTop ? `Redo: ${redoTop.label} (Ctrl+Y)` : 'Redo (Ctrl+Y)';
  }

  function pushUndo(label = 'Edit') {
    if (!state.pages.length) return;
    pushUndoSnapshot(captureDocSnapshot(label));
  }

  function pushUndoSnapshot(snap) {
    if (!snap) return;
    state.history.push(snap);
    if (state.history.length > 40) state.history.shift();
    state.redoStack = [];
    syncUndoRedoButtons();
  }

  function performUndo() {
    if (!state.history.length) return;
    const prev = state.history.pop();
    state.redoStack.push(captureDocSnapshot(prev.label));
    restoreDocSnapshot(prev);
    syncUndoRedoButtons();
    toast(`↩ Undid ${prev.label}`);
  }

  function performRedo() {
    if (!state.redoStack.length) return;
    const next = state.redoStack.pop();
    state.history.push(captureDocSnapshot(next.label));
    restoreDocSnapshot(next);
    syncUndoRedoButtons();
    toast(`↪ Redid ${next.label}`);
  }

  function updateTopActions() {
    const has = state.pages.length > 0;
    const pgLabel = has ? ` (${state.pages.length})` : '';
    setActions([
      { id: 'edFindBtn', label: '🔍 Find', className: 'btn', disabled: !has, onClick: toggleFindBar },
      { id: 'edWatermarkBtn', label: state.watermark.enabled ? '💧 WM On' : '💧 Watermark', className: state.watermark.enabled ? 'btn btn-primary' : 'btn', disabled: !has, onClick: openWatermarkModal },
      { id: 'edPageNumBtn', label: state.pageNumbers.enabled ? '#️⃣ Nos On' : '#️⃣ Page Nos', className: state.pageNumbers.enabled ? 'btn btn-primary' : 'btn', disabled: !has, onClick: openPageNumModal },
      { id: 'edInfoBtn', label: 'ℹ Info', className: 'btn', disabled: !has, onClick: openInfoModal },
      { id: 'edPreview', label: `👁 Preview${pgLabel}`, className: 'btn', disabled: !has, onClick: openPreviewModal },
      { id: 'edPrint', label: '🖨 Print', className: 'btn', disabled: !has, onClick: printDocument },
      { id: 'edSavePdf', label: `⬇ Save PDF${pgLabel}`, className: 'btn btn-success', disabled: !has, onClick: savePdfDocument }
    ]);
  }

  function drawAnnotation(ctx, ann, w, h) {
    const x = ann.x * w;
    const y = ann.y * h;
    const bw = ann.w * w;
    const bh = ann.h * h;

    ctx.save();
    if (ann.type === 'cover') {
      ctx.fillStyle = ann.fill || '#ffffff';
      ctx.fillRect(x, y, bw, bh);
      if (ann.mode === 'redact' && ann.label) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.max(10, Math.round(bh * 0.45))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ann.label, x + bw / 2, y + bh / 2, bw - 8);
      }
    } else if (ann.type === 'text') {
      if (state.inlineEditingId === ann.id) {
        ctx.restore();
        return;
      }
      if (ann.bgFill) {
        ctx.fillStyle = ann.bgFill;
        ctx.fillRect(x, y, bw, bh);
      }
      const px = Math.max(10, Math.round((ann.fontSize || 24) * (w / 1200)));
      const style = `${ann.italic ? 'italic ' : ''}${ann.bold ? 'bold ' : ''}`;
      ctx.font = `${style}${px}px ${ann.font || 'sans-serif'}`;
      ctx.fillStyle = ann.color || '#0f172a';
      ctx.textBaseline = 'top';
      const txt = ann.text || '';
      ctx.fillText(txt, x + 4, y + 3);
      if (ann.underline && txt) {
        const tw = ctx.measureText(txt).width;
        ctx.fillRect(x + 4, y + 3 + px * 1.04, tw, Math.max(1.5, px * 0.08));
      }
    } else if (ann.type === 'pen' && Array.isArray(ann.points) && ann.points.length > 1) {
      ctx.strokeStyle = ann.color || '#1d4ed8';
      ctx.lineWidth = Math.max(1.5, (ann.strokeWidth || 4) * (w / 1200));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x * w, ann.points[0].y * h);
      for (let i = 1; i < ann.points.length; i++) {
        ctx.lineTo(ann.points[i].x * w, ann.points[i].y * h);
      }
      ctx.stroke();
    } else if (ann.type === 'shape') {
      const lw = Math.max(2, (ann.strokeWidth || 4) * (w / 1200));
      ctx.strokeStyle = ann.color || '#dc2626';
      ctx.fillStyle = ann.fill || 'rgba(253, 224, 71, 0.36)';
      ctx.lineWidth = lw;
      if (ann.kind === 'highlight') {
        ctx.fillRect(x, y, bw, bh);
      } else if (ann.kind === 'rect') {
        ctx.strokeRect(x, y, bw, bh);
      } else if (ann.kind === 'circle') {
        ctx.beginPath();
        ctx.ellipse(x + bw / 2, y + bh / 2, Math.max(2, bw / 2), Math.max(2, bh / 2), 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (ann.kind === 'line' || ann.kind === 'arrow') {
        const x1 = (ann.x1 ?? ann.x) * w;
        const y1 = (ann.y1 ?? ann.y) * h;
        const x2 = (ann.x2 ?? (ann.x + ann.w)) * w;
        const y2 = (ann.y2 ?? (ann.y + ann.h)) * h;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (ann.kind === 'arrow') {
          const ang = Math.atan2(y2 - y1, x2 - x1);
          const head = Math.max(12, lw * 4);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(ang - 0.45), y2 - head * Math.sin(ang - 0.45));
          ctx.lineTo(x2 - head * Math.cos(ang + 0.45), y2 - head * Math.sin(ang + 0.45));
          ctx.closePath();
          ctx.fillStyle = ann.color || '#dc2626';
          ctx.fill();
        }
      }
    } else if (ann.type === 'stamp') {
      const cx = x + bw / 2;
      const cy = y + bh / 2;
      ctx.translate(cx, cy);
      ctx.rotate(ann.angleRad ?? -0.12);
      ctx.strokeStyle = ann.color || '#15803d';
      ctx.lineWidth = Math.max(2, Math.round(w / 320));
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
      ctx.fillStyle = 'rgba(255,255,255,0.74)';
      ctx.fillRect(-bw / 2 + 2, -bh / 2 + 2, bw - 4, bh - 4);
      const px = Math.max(12, Math.round(bh * 0.44));
      ctx.font = `800 ${px}px "Inter", sans-serif`;
      ctx.fillStyle = ann.color || '#15803d';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ann.text || 'VERIFIED', 0, 0, bw - 12);
    } else if (ann.type === 'sign' && ann.imgEl) {
      ctx.drawImage(ann.imgEl, x, y, bw, bh);
    }
    ctx.restore();
  }

  function drawGlobalOverlays(ctx, pageIdx, totalPages, w, h) {
    if (state.watermark.enabled && state.watermark.text.trim()) {
      ctx.save();
      ctx.globalAlpha = state.watermark.opacity ?? 0.16;
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-0.58);
      const px = Math.max(28, Math.round((state.watermark.size || 64) * (w / 1000)));
      ctx.font = `900 ${px}px "Inter", sans-serif`;
      ctx.fillStyle = state.watermark.color || '#dc2626';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(state.watermark.text.trim().toUpperCase(), 0, 0, w * 1.1);
      ctx.restore();
    }

    if (state.pageNumbers.enabled) {
      ctx.save();
      const label = (state.pageNumbers.format || 'Page {n} of {total}')
        .replace(/\{n\}/g, String(pageIdx + 1))
        .replace(/\{total\}/g, String(totalPages));
      const px = Math.max(13, Math.round(18 * (w / 1200)));
      ctx.font = `600 ${px}px "Inter", sans-serif`;
      ctx.fillStyle = '#334155';
      const padX = Math.round(w * 0.04);
      const padY = Math.round(h * 0.032);
      const pos = state.pageNumbers.position;
      if (pos === 'top-right') {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(label, w - padX, padY);
      } else if (pos === 'bottom-center') {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(label, w / 2, h - padY);
      } else {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(label, w - padX, h - padY);
      }
      ctx.restore();
    }
  }

  function renderAnnotatedCanvas(pg, pageIdx, showUi = true) {
    const out = document.createElement('canvas');
    out.width = pg.baseCanvas.width;
    out.height = pg.baseCanvas.height;
    const ctx = out.getContext('2d', { alpha: false });
    ctx.drawImage(pg.baseCanvas, 0, 0);

    for (const ann of pg.annotations) {
      drawAnnotation(ctx, ann, out.width, out.height);
    }

    drawGlobalOverlays(ctx, pageIdx, state.pages.length, out.width, out.height);

    if (showUi) {
      // Show subtle outlines around editable native PDF text runs in Edit Text mode
      if (state.tool === 'editpdf' && Array.isArray(pg.pdfTextItems)) {
        ctx.save();
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.52)';
        ctx.lineWidth = Math.max(1, Math.round(out.width / 800));
        ctx.setLineDash([4, 3]);
        for (const blk of pg.pdfTextItems) {
          ctx.strokeRect(blk.nx * out.width, blk.ny * out.height, blk.nw * out.width, blk.nh * out.height);
        }
        ctx.restore();
      }

      // Highlight current Find matches on active page
      if (state.find.open && state.find.matches.length) {
        ctx.save();
        ctx.fillStyle = 'rgba(250, 204, 21, 0.40)';
        ctx.strokeStyle = '#ca8a04';
        ctx.lineWidth = 2;
        state.find.matches.forEach((m, idx) => {
          if (m.pageIdx !== pageIdx) return;
          const b = m.block;
          const rx = b.nx * out.width, ry = b.ny * out.height, rw = b.nw * out.width, rh = b.nh * out.height;
          ctx.fillRect(rx, ry, rw, rh);
          if (idx === state.find.cursor) ctx.strokeRect(rx - 2, ry - 2, rw + 4, rh + 4);
        });
        ctx.restore();
      }

      // Active selection frame + resize handle
      if (state.selectedAnnId) {
        const sel = pg.annotations.find((a) => a.id === state.selectedAnnId);
        if (sel) {
          const x = sel.x * out.width, y = sel.y * out.height, bw = sel.w * out.width, bh = sel.h * out.height;
          const pad = 4;
          ctx.save();
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = Math.max(2, Math.round(out.width / 450));
          ctx.setLineDash([8, 6]);
          ctx.strokeRect(x - pad, y - pad, bw + pad * 2, bh + pad * 2);
          ctx.setLineDash([]);
          const hr = Math.max(8, Math.round(out.width / 110));
          ctx.fillStyle = '#2563eb';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x + bw + pad, y + bh + pad, hr, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    return out;
  }

  function applyZoom() {
    if (state.zoomMode === 'fit') {
      stage.classList.remove('zoom-scroll');
      edCanvas.classList.remove('zoom-actual');
      edCanvas.style.width = '';
      edCanvas.style.height = '';
    } else if (state.zoomMode === 'fill') {
      stage.classList.add('zoom-scroll');
      edCanvas.classList.add('zoom-actual');
      const availW = Math.max(160, stage.clientWidth - 32);
      const ratio = edCanvas.height / (edCanvas.width || 1);
      edCanvas.style.width = `${Math.round(availW)}px`;
      edCanvas.style.height = `${Math.round(availW * ratio)}px`;
    } else {
      stage.classList.add('zoom-scroll');
      edCanvas.classList.add('zoom-actual');
      const s = state.zoomPct / 100;
      edCanvas.style.width = `${Math.max(40, Math.round(edCanvas.width * s))}px`;
      edCanvas.style.height = `${Math.max(40, Math.round(edCanvas.height * s))}px`;
    }
  }

  function renderStage() {
    const pg = getActivePage();
    const has = !!pg;
    btnZoomFit.disabled = !has;
    btnZoomFill.disabled = !has;
    btnZoomOut.disabled = !has;
    inpZoomPct.disabled = !has;
    btnZoomIn.disabled = !has;
    btnRotPage.disabled = !has;
    btnAddBlank.disabled = false;
    btnInsertDoc.disabled = !has;
    btnZoomFit.classList.toggle('active', state.zoomMode === 'fit');
    btnZoomFill.classList.toggle('active', state.zoomMode === 'fill');
    inpZoomPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpZoomPct.value = String(state.zoomPct);
    btnClearPage.disabled = !has || pg.annotations.length === 0;
    syncUndoRedoButtons();

    if (!pg) {
      placeholder.hidden = false;
      canvasWrap.hidden = true;
      btnPrevPg.disabled = true;
      btnNextPg.disabled = true;
      btnDeleteSel.disabled = true;
      btnDupSel.disabled = true;
      btnFrontSel.disabled = true;
      btnBackSel.disabled = true;
      lblPage.textContent = 'Page 0/0';
      editBox.hidden = true;
      pdfTextCountEl.textContent = 'No PDF loaded yet.';
      inspectHint.textContent = 'Ready — open a PDF/photo or click Try Sample Form.';
      return;
    }

    placeholder.hidden = true;
    canvasWrap.hidden = false;
    btnPrevPg.disabled = state.activePageIdx <= 0;
    btnNextPg.disabled = state.activePageIdx >= state.pages.length - 1;
    lblPage.textContent = `Page ${state.activePageIdx + 1}/${state.pages.length}`;

    const textCount = pg.pdfTextItems?.length || 0;
    pdfTextCountEl.textContent = textCount > 0
      ? `${textCount} selectable text block(s) ready to edit on this page.`
      : 'Image / scanned page — use Add Text + Whiteout Cover to edit text.';

    const sel = pg.annotations.find((a) => a.id === state.selectedAnnId) || null;
    btnDeleteSel.disabled = !sel;
    btnDupSel.disabled = !sel;
    btnFrontSel.disabled = !sel;
    btnBackSel.disabled = !sel;

    const rendered = renderAnnotatedCanvas(pg, state.activePageIdx, true);
    edCanvas.width = rendered.width;
    edCanvas.height = rendered.height;
    edCanvas.getContext('2d', { alpha: false }).drawImage(rendered, 0, 0);
    applyZoom();
    syncFloatingControls(pg, sel);

    const cursors = { select: 'default', editpdf: 'text', text: 'text', pen: 'crosshair', shape: 'crosshair', cover: 'crosshair', sign: 'copy', stamp: 'copy' };
    edCanvas.style.cursor = cursors[state.tool] || 'default';

    if (sel && (sel.type === 'text' || sel.type === 'stamp')) {
      editBox.hidden = false;
      editTxt.value = sel.text || '';
      inspectHint.textContent = `${sel.type === 'text' ? 'Text' : 'Stamp'} selected — format directly in the floating bar on the page (double-click text to edit in place).`;
    } else if (sel) {
      editBox.hidden = true;
      inspectHint.textContent = `${sel.type.toUpperCase()} selected — drag to move or drag corner handle to resize.`;
    } else {
      editBox.hidden = true;
      const tips = {
        select: 'Click any item to move/format, or double-click any PDF text line to edit right there.',
        editpdf: 'Click any dashed blue PDF text line to edit text & style directly on the page.',
        text: 'Click anywhere on the page to place & type text directly on the document.',
        pen: 'Click & drag to draw smooth freehand pen strokes.',
        shape: 'Drag on the page to draw shape / arrow / highlight.',
        cover: 'Drag across sensitive text to cover or redact it.',
        sign: 'Draw signature on left and click + Place Signature.',
        stamp: 'Click anywhere on the page to stamp.'
      };
      inspectHint.textContent = tips[state.tool] || '';
    }
  }

  function recalcTextAnnBounds(pg, ann) {
    if (!pg || !ann || ann.type !== 'text') return;
    const ctx = edCanvas.getContext('2d');
    const px = Math.max(10, Math.round((ann.fontSize || 24) * (pg.baseCanvas.width / 1200)));
    ctx.font = `${ann.italic ? 'italic ' : ''}${ann.bold ? 'bold ' : ''}${px}px ${ann.font || 'sans-serif'}`;
    const mw = Math.max(48, ctx.measureText(ann.text || ' ').width + 16);
    ann.w = Math.min(0.95 - ann.x, mw / pg.baseCanvas.width);
    ann.h = Math.min(0.3, (px * 1.35) / pg.baseCanvas.height);
  }

  function syncFloatingControls(pg, sel) {
    if (!pg || !sel || (sel.type !== 'text' && sel.type !== 'stamp') || state.drag) {
      inlineWrap.hidden = true;
      floatBar.hidden = true;
      return;
    }

    const cw = edCanvas.clientWidth || 1;
    const ch = edCanvas.clientHeight || 1;
    const boxLeft = sel.x * cw;
    const boxTop = sel.y * ch;
    const boxW = Math.max(90, sel.w * cw);
    const boxH = Math.max(22, sel.h * ch);

    // Inline typing input directly on top of text at exact screen scale
    if (state.inlineEditingId === sel.id) {
      inlineWrap.hidden = false;
      inlineWrap.style.left = `${Math.max(0, Math.round(boxLeft))}px`;
      inlineWrap.style.top = `${Math.max(0, Math.round(boxTop))}px`;
      const dispPx = Math.max(11, Math.round((sel.fontSize || 24) * (cw / 1200)));
      inlineInput.style.fontSize = `${dispPx}px`;
      inlineInput.style.fontFamily = sel.font || 'sans-serif';
      inlineInput.style.fontWeight = sel.bold ? '700' : '400';
      inlineInput.style.fontStyle = sel.italic ? 'italic' : 'normal';
      inlineInput.style.textDecoration = sel.underline ? 'underline' : 'none';
      inlineInput.style.color = sel.color || '#0f172a';
      inlineInput.style.width = `${Math.min(cw - Math.max(0, boxLeft) - 4, Math.max(boxW + 28, 150))}px`;
      inlineInput.style.minHeight = `${Math.round(boxH)}px`;
      if (document.activeElement !== inlineInput) {
        inlineInput.value = sel.text || '';
      }
    } else {
      inlineWrap.hidden = true;
    }

    // Floating Acrobat Format Ribbon right above (or below) the text box
    const isText = sel.type === 'text';
    fbFont.hidden = !isText;
    fbSizeDown.hidden = !isText;
    fbSizeVal.hidden = !isText;
    fbSizeUp.hidden = !isText;
    fbBold.hidden = !isText;
    fbItalic.hidden = !isText;
    fbUnderline.hidden = !isText;
    fbBg.hidden = !isText;
    fbEditInline.hidden = state.inlineEditingId === sel.id;

    if (isText) {
      fbFont.value = sel.font || 'sans-serif';
      fbSizeVal.textContent = String(sel.fontSize || 24);
      fbBold.classList.toggle('active', !!sel.bold);
      fbItalic.classList.toggle('active', !!sel.italic);
      fbUnderline.classList.toggle('active', !!sel.underline);
      fbBg.classList.toggle('active', !!sel.bgFill);
      fbColor.value = (sel.color && sel.color.startsWith('#')) ? sel.color : '#0f172a';
    } else {
      fbColor.value = (sel.color && sel.color.startsWith('#')) ? sel.color : '#15803d';
    }

    floatBar.hidden = false;
    const barW = floatBar.offsetWidth || 360;
    const barH = floatBar.offsetHeight || 36;
    const clampedLeft = Math.max(4, Math.min(Math.max(4, cw - barW - 4), Math.round(boxLeft)));
    const placeBelow = boxTop < barH + 14;
    const topPos = placeBelow ? Math.min(ch - barH - 4, Math.round(boxTop + boxH + 10)) : Math.max(4, Math.round(boxTop - barH - 10));
    floatBar.style.left = `${clampedLeft}px`;
    floatBar.style.top = `${topPos}px`;
  }

  function startInlineEditing(ann, preSnapAlreadyCaptured = null) {
    const pg = getActivePage();
    if (!pg || !ann) return;
    state.selectedAnnId = ann.id;
    state.inlineEditingId = ann.id;
    state.inlinePreSnap = preSnapAlreadyCaptured || captureDocSnapshot(ann.type === 'text' ? 'Edit Text' : 'Edit Stamp');
    inlineInput.value = ann.text || '';
    renderSideList();
    renderStage();
    requestAnimationFrame(() => {
      inlineInput.focus();
      inlineInput.select();
    });
  }

  function commitInlineEditing() {
    if (!state.inlineEditingId) return;
    const pg = getActivePage();
    const ann = pg?.annotations.find((a) => a.id === state.inlineEditingId);
    const prevSnap = state.inlinePreSnap;
    state.inlineEditingId = null;
    state.inlinePreSnap = null;
    if (ann) {
      const nextText = inlineInput.value;
      const oldAnn = prevSnap?.pages[state.activePageIdx]?.annotations.find((a) => a.id === ann.id);
      const changed = !oldAnn || oldAnn.text !== nextText;
      ann.text = nextText;
      if (ann.type === 'text') recalcTextAnnBounds(pg, ann);
      if (changed && prevSnap) pushUndoSnapshot(prevSnap);
    }
    renderSideList();
    renderStage();
  }

  function renderSideList() {
    pagesBadge.textContent = String(state.pages.length);
    const pg = getActivePage();
    marksBadge.textContent = String(pg ? pg.annotations.length : 0);

    leftTabs.querySelectorAll('.mode-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.ltab === state.leftTab);
    });

    if (state.leftTab === 'pages') {
      if (!state.pages.length) {
        sideList.innerHTML = '<div class="queue-empty">Open a PDF or click +Blank to organize pages.</div>';
        return;
      }
      sideList.innerHTML = '';
      state.pages.forEach((p, idx) => {
        const el = document.createElement('div');
        el.className = `doc-item ${idx === state.activePageIdx ? 'selected' : ''}`;
        el.innerHTML = `
          <img class="doc-thumb" src="${p.thumbUrl}" alt="Page ${idx + 1}" />
          <div class="doc-meta">
            <div class="doc-name">Page ${idx + 1} · ${escapeHtml(p.label)}</div>
            <div class="doc-sub">
              <span>${p.annotations.length} markup${p.annotations.length === 1 ? '' : 's'}</span>
              ${p.pdfTextItems?.length ? `<span>· ${p.pdfTextItems.length} txt</span>` : ''}
            </div>
          </div>
          <div style="display:flex; gap:3px; flex-wrap:wrap; justify-content:flex-end; max-width:96px;">
            <button type="button" class="btn btn-sm" data-p="up" ${idx === 0 ? 'disabled' : ''} title="Move Up">▲</button>
            <button type="button" class="btn btn-sm" data-p="down" ${idx === state.pages.length - 1 ? 'disabled' : ''} title="Move Down">▼</button>
            <button type="button" class="btn btn-sm" data-p="rot" title="Rotate 90°">⟳</button>
            <button type="button" class="btn btn-sm" data-p="dup" title="Duplicate Page">⧉</button>
            <button type="button" class="btn btn-sm btn-danger" data-p="del" ${state.pages.length <= 1 ? 'disabled' : ''} title="Delete Page">✕</button>
          </div>
        `;
        el.addEventListener('click', (e) => {
          const btn = e.target.closest('button[data-p]');
          if (!btn) {
            state.activePageIdx = idx;
            state.selectedAnnId = null;
            renderSideList();
            renderStage();
            return;
          }
          e.stopPropagation();
          const act = btn.dataset.p;
          pushUndo(`Page ${act}`);
          if (act === 'up' && idx > 0) {
            [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
            state.activePageIdx = idx - 1;
          } else if (act === 'down' && idx < state.pages.length - 1) {
            [state.pages[idx + 1], state.pages[idx]] = [state.pages[idx], state.pages[idx + 1]];
            state.activePageIdx = idx + 1;
          } else if (act === 'rot') {
            p.baseCanvas = rotateCanvas90CW(p.baseCanvas);
            [p.pageW, p.pageH] = [p.pageH, p.pageW];
            p.thumbUrl = makeThumbUrl(p.baseCanvas);
            p.annotations = [];
            p.pdfTextItems = [];
          } else if (act === 'dup') {
            const copyCanvas = document.createElement('canvas');
            copyCanvas.width = p.baseCanvas.width;
            copyCanvas.height = p.baseCanvas.height;
            copyCanvas.getContext('2d').drawImage(p.baseCanvas, 0, 0);
            state.pages.splice(idx + 1, 0, {
              uid: state.nextPageUid++,
              label: `${p.label} (Copy)`,
              baseCanvas: copyCanvas,
              thumbUrl: p.thumbUrl,
              pageW: p.pageW,
              pageH: p.pageH,
              annotations: p.annotations.map((a) => ({ ...cloneAnnotation(a), id: state.nextAnnId++ })),
              pdfTextItems: (p.pdfTextItems || []).map((b) => ({ ...b }))
            });
            state.activePageIdx = idx + 1;
          } else if (act === 'del' && state.pages.length > 1) {
            state.pages.splice(idx, 1);
            if (state.activePageIdx >= state.pages.length) state.activePageIdx = state.pages.length - 1;
            state.selectedAnnId = null;
          }
          updateTopActions();
          renderSideList();
          renderStage();
        });
        sideList.appendChild(el);
      });
      return;
    }

    // Markups tab
    if (!pg || !pg.annotations.length) {
      sideList.innerHTML = '<div class="queue-empty">No markups on this page yet.</div>';
      return;
    }
    sideList.innerHTML = '';
    const iconMap = { text: '🔤', cover: '⬛', sign: '✍', stamp: '🔖', pen: '✒', shape: '🔷' };
    pg.annotations.forEach((ann) => {
      const el = document.createElement('div');
      el.className = `doc-item ${ann.id === state.selectedAnnId ? 'selected' : ''}`;
      el.style.gridTemplateColumns = '28px 1fr auto';
      const title =
        ann.type === 'text' ? `"${ann.text}"` :
        ann.type === 'stamp' ? `Stamp: ${ann.text}` :
        ann.type === 'sign' ? 'Signature' :
        ann.type === 'pen' ? 'Pen Ink Stroke' :
        ann.type === 'shape' ? `Shape (${ann.kind})` :
        ann.mode === 'redact' ? 'Redaction Box' : 'Whiteout Cover';
      el.innerHTML = `
        <div style="font-size:17px; text-align:center;">${iconMap[ann.type] || '📌'}</div>
        <div class="doc-meta">
          <div class="doc-name">${escapeHtml(title)}</div>
          <div class="doc-sub"><span>${Math.round(ann.w * 100)}% × ${Math.round(ann.h * 100)}%</span></div>
        </div>
        <button type="button" class="btn btn-sm btn-danger" title="Remove">✕</button>
      `;
      el.querySelector('button').addEventListener('click', (e) => {
        e.stopPropagation();
        pushUndo();
        pg.annotations = pg.annotations.filter((x) => x.id !== ann.id);
        if (state.selectedAnnId === ann.id) state.selectedAnnId = null;
        renderSideList();
        renderStage();
      });
      el.addEventListener('click', () => {
        state.selectedAnnId = ann.id;
        setActiveTool('select');
        renderSideList();
        renderStage();
      });
      sideList.appendChild(el);
    });
  }

  function setActiveTool(t) {
    if (state.inlineEditingId) commitInlineEditing();
    state.tool = t;
    toolTabs.querySelectorAll('.mode-tab[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === t);
    });
    toolPanel.querySelectorAll('[data-panel]').forEach((p) => {
      p.hidden = p.dataset.panel !== t;
    });
    renderStage();
  }

  async function extractPagesFromFiles(fileList) {
    const valid = Array.from(fileList || []).filter(
      (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/')
    );
    if (!valid.length) return [];

    const outPages = [];
    for (const file of valid) {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const lib = await ensurePdfJs();
        if (!lib) throw new Error('Could not initialize PDF renderer.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = await lib.getDocument({ data: bytes }).promise;
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p);
          const vp1 = page.getViewport({ scale: 1 });
          const sc = Math.max(1.2, Math.min(2.2, 1750 / Math.max(vp1.width, vp1.height)));
          const vp = page.getViewport({ scale: sc });
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(vp.width));
          c.height = Math.max(1, Math.round(vp.height));
          const ctx = c.getContext('2d', { alpha: false });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          let pdfTextItems = [];
          try {
            const txtContent = await page.getTextContent();
            pdfTextItems = extractPdfTextBlocks(txtContent, vp);
          } catch {
            pdfTextItems = [];
          }

          outPages.push({
            uid: state.nextPageUid++,
            label: doc.numPages > 1 ? `p${p}` : file.name.replace(/\.pdf$/i, ''),
            baseCanvas: c,
            thumbUrl: makeThumbUrl(c),
            pageW: vp1.width,
            pageH: vp1.height,
            annotations: [],
            pdfTextItems
          });
        }
      } else {
        const img = await loadImageFromBlob(file);
        const c = document.createElement('canvas');
        const sc = Math.min(1, 2000 / Math.max(img.width, img.height));
        c.width = Math.max(1, Math.round(img.width * sc));
        c.height = Math.max(1, Math.round(img.height * sc));
        const ctx = c.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const aspect = c.height / (c.width || 1);
        outPages.push({
          uid: state.nextPageUid++,
          label: file.name,
          baseCanvas: c,
          thumbUrl: makeThumbUrl(c),
          pageW: 595.28,
          pageH: 595.28 * aspect,
          annotations: [],
          pdfTextItems: []
        });
      }
    }
    return outPages;
  }

  async function addDocumentFiles(fileList, appendMode = false) {
    const files = Array.from(fileList || []).filter(
      (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/')
    );
    if (!files.length) {
      toast('Please select a PDF or image file.');
      return;
    }
    try {
      toast(`Loading ${files[0].name}…`);
      const newPages = await extractPagesFromFiles(files);
      if (!appendMode) {
        state.docName = files[0].name.replace(/\.[^.]+$/, '');
        state.pages = newPages;
        state.activePageIdx = 0;
        state.selectedAnnId = null;
        state.history = [];
        state.redoStack = [];
      } else {
        pushUndo('Insert Pages');
        state.pages.push(...newPages);
        state.activePageIdx = state.pages.length - newPages.length;
      }
      renderSideList();
      renderStage();
      updateTopActions();
      toast(`${appendMode ? 'Inserted' : 'Loaded'} ${newPages.length} page${newPages.length > 1 ? 's' : ''}.`);
    } catch (err) {
      toast('Load failed: ' + err.message);
    }
  }

  async function addSampleForm() {
    const c = document.createElement('canvas');
    c.width = 1240;
    c.height = 1754;
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.strokeRect(56, 56, c.width - 112, c.height - 112);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText('CITIZEN APPLICATION & DECLARATION FORM', 110, 145);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(110, 168, 920, 5);

    ctx.fillStyle = '#334155';
    ctx.font = '25px sans-serif';
    [
      '1. Applicant Full Name : ______________________________________________',
      '2. Father / Spouse Name: ______________________________________________',
      '3. Mobile Number       : ______________________________________________',
      '4. Service Requested   : Caste / Residence / Income Verification',
      '5. Application Date    : ______________________________________________'
    ].forEach((f, idx) => ctx.fillText(f, 110, 270 + idx * 105));

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.strokeRect(110, 1080, 340, 130);
    ctx.strokeRect(760, 1080, 360, 130);
    ctx.fillStyle = '#64748b';
    ctx.font = '20px sans-serif';
    ctx.fillText('Official Stamp Box', 190, 1245);
    ctx.fillText('Applicant Signature', 845, 1245);

    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const file = new File([blob], 'sample-declaration-form.png', { type: 'image/png' });
    await addDocumentFiles([file], false);
  }

  function addBlankPage() {
    if (state.pages.length) pushUndo('Add Blank Page');
    const c = document.createElement('canvas');
    c.width = 1240;
    c.height = 1754;
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    state.pages.push({
      uid: state.nextPageUid++,
      label: 'Blank A4',
      baseCanvas: c,
      thumbUrl: makeThumbUrl(c),
      pageW: 595.28,
      pageH: 841.89,
      annotations: [],
      pdfTextItems: []
    });
    state.activePageIdx = state.pages.length - 1;
    state.selectedAnnId = null;
    updateTopActions();
    renderSideList();
    renderStage();
  }

  function editExistingPdfTextBlock(pg, blk) {
    // Re-open already created text overlay if this block was previously edited
    if (blk.textAnnId) {
      const existing = pg.annotations.find((a) => a.id === blk.textAnnId);
      if (existing) {
        startInlineEditing(existing);
        return;
      }
    }
    const preSnap = captureDocSnapshot('Edit PDF Text');
    const fill = sampleLocalPaperColor(pg.baseCanvas, blk.nx, blk.ny, blk.nw, blk.nh);
    pg.annotations.push({
      id: state.nextAnnId++,
      type: 'cover',
      mode: 'whiteout',
      fill,
      x: Math.max(0, blk.nx - 0.003),
      y: Math.max(0, blk.ny - 0.003),
      w: Math.min(1 - blk.nx, blk.nw + 0.012),
      h: Math.min(1 - blk.ny, blk.nh + 0.008)
    });
    const approxFontSize = Math.max(11, Math.min(54, Math.round(blk.fontPxNorm * 1200 * (pg.baseCanvas.height / (pg.baseCanvas.width || 1)))));
    const textAnn = {
      id: state.nextAnnId++,
      type: 'text',
      x: blk.nx,
      y: blk.ny,
      w: Math.max(blk.nw + 0.04, 0.14),
      h: blk.nh,
      text: blk.str,
      fontSize: approxFontSize,
      font: 'sans-serif',
      color: '#0f172a',
      bold: false,
      italic: false,
      underline: false,
      bgFill: ''
    };
    pg.annotations.push(textAnn);
    blk.edited = true;
    blk.textAnnId = textAnn.id;
    startInlineEditing(textAnn, preSnap);
  }

  function placeTextAt(normX, normY, textOverride = null, openInlineAfter = true) {
    const pg = getActivePage();
    if (!pg) return;
    const preSnap = captureDocSnapshot('Add Text');
    const text = textOverride || txtInput.value.trim() || 'Text';
    const fs = state.textOpts.size;
    const ctx = edCanvas.getContext('2d');
    const px = Math.max(10, Math.round(fs * (pg.baseCanvas.width / 1200)));
    ctx.font = `${state.textOpts.italic ? 'italic ' : ''}${state.textOpts.bold ? 'bold ' : ''}${px}px ${state.textOpts.font}`;
    const measuredW = Math.max(40, ctx.measureText(text).width + 14);
    const nw = Math.min(0.85, measuredW / pg.baseCanvas.width);
    const nh = Math.min(0.25, (px * 1.35) / pg.baseCanvas.height);

    const ann = {
      id: state.nextAnnId++,
      type: 'text',
      x: Math.max(0.01, Math.min(1 - nw, normX)),
      y: Math.max(0.01, Math.min(1 - nh, normY - nh * 0.5)),
      w: nw,
      h: nh,
      text,
      fontSize: fs,
      font: state.textOpts.font,
      color: state.textOpts.color,
      bold: state.textOpts.bold,
      italic: state.textOpts.italic,
      underline: false,
      bgFill: state.textOpts.opaqueBg ? '#ffffff' : ''
    };
    pg.annotations.push(ann);
    if (openInlineAfter && !textOverride) {
      startInlineEditing(ann, preSnap);
    } else {
      pushUndoSnapshot(preSnap);
      state.selectedAnnId = ann.id;
      renderSideList();
      renderStage();
    }
  }

  function placeStampAt(normX = 0.25, normY = 0.65) {
    const pg = getActivePage();
    if (!pg) { toast('Load a PDF or image first.'); return; }
    const text = (stampText.value.trim() || 'VERIFIED').toUpperCase();
    const nw = 0.22, nh = 0.065;
    pushUndo();
    const ann = {
      id: state.nextAnnId++,
      type: 'stamp',
      x: Math.max(0.02, Math.min(1 - nw, normX - nw / 2)),
      y: Math.max(0.02, Math.min(1 - nh, normY - nh / 2)),
      w: nw,
      h: nh,
      text,
      color: state.stampOpts.color,
      angleRad: -0.12
    };
    pg.annotations.push(ann);
    state.selectedAnnId = ann.id;
    setActiveTool('select');
    renderSideList();
    renderStage();
  }

  async function placeSignatureDataUrl(dataUrl, normX = 0.72, normY = 0.66) {
    const pg = getActivePage();
    if (!pg) { toast('Load a PDF or image first.'); return; }
    const imgEl = await loadImage(dataUrl);
    const nw = 0.24;
    const aspect = (imgEl.height / (imgEl.width || 1)) * (pg.baseCanvas.width / pg.baseCanvas.height);
    const nh = Math.max(0.04, Math.min(0.28, nw * aspect));

    pushUndo();
    const ann = {
      id: state.nextAnnId++,
      type: 'sign',
      x: Math.max(0.02, Math.min(1 - nw, normX - nw / 2)),
      y: Math.max(0.02, Math.min(1 - nh, normY - nh / 2)),
      w: nw,
      h: nh,
      dataUrl,
      imgEl
    };
    pg.annotations.push(ann);
    state.selectedAnnId = ann.id;
    setActiveTool('select');
    renderSideList();
    renderStage();
  }

  function renderSavedSignatures() {
    const list = loadSavedSignatures();
    savedSigsEl.innerHTML = '';
    list.forEach((url) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.style.padding = '3px 6px';
      btn.style.background = '#ffffff';
      btn.innerHTML = `<img src="${url}" alt="Saved Sign" style="height:22px; max-width:72px; object-fit:contain; display:block;" />`;
      btn.addEventListener('click', () => placeSignatureDataUrl(url));
      savedSigsEl.appendChild(btn);
    });
  }

  // Signature Pad drawing
  let sigDrawing = false;
  let sigHasInk = false;
  const sigCtx = sigPad.getContext('2d');
  sigCtx.lineCap = 'round';
  sigCtx.lineJoin = 'round';
  function getSigPos(e) {
    const rect = sigPad.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * sigPad.width, y: ((e.clientY - rect.top) / rect.height) * sigPad.height };
  }
  sigPad.addEventListener('pointerdown', (e) => {
    sigDrawing = true;
    sigHasInk = true;
    sigPad.setPointerCapture(e.pointerId);
    const p = getSigPos(e);
    sigCtx.strokeStyle = state.sigInk;
    sigCtx.lineWidth = 3.2;
    sigCtx.beginPath();
    sigCtx.moveTo(p.x, p.y);
  });
  sigPad.addEventListener('pointermove', (e) => {
    if (!sigDrawing) return;
    const p = getSigPos(e);
    sigCtx.lineTo(p.x, p.y);
    sigCtx.stroke();
  });
  sigPad.addEventListener('pointerup', () => { sigDrawing = false; });
  sigPad.addEventListener('pointercancel', () => { sigDrawing = false; });
  container.querySelector('#edSigClear').addEventListener('click', () => { sigCtx.clearRect(0, 0, sigPad.width, sigPad.height); sigHasInk = false; });
  sigInk.addEventListener('change', () => { state.sigInk = sigInk.value; });
  container.querySelector('#edSigPlace').addEventListener('click', async () => {
    const trimmed = sigHasInk ? trimTransparentCanvas(sigPad, 8) : null;
    if (!trimmed) { toast('Draw your signature inside the box first.'); return; }
    const dataUrl = trimmed.toDataURL('image/png');
    saveSignatureDataUrl(dataUrl);
    renderSavedSignatures();
    await placeSignatureDataUrl(dataUrl);
  });
  container.querySelector('#edSigUploadBtn').addEventListener('click', () => sigUpload.click());
  sigUpload.addEventListener('change', async () => {
    const f = sigUpload.files?.[0];
    sigUpload.value = '';
    if (!f) return;
    try {
      const img = await loadImageFromBlob(f);
      const dataUrl = stripPaperFromSignaturePhoto(img).toDataURL('image/png');
      saveSignatureDataUrl(dataUrl);
      renderSavedSignatures();
      await placeSignatureDataUrl(dataUrl);
      toast('Signature background cleaned!');
    } catch (err) {
      toast('Signature upload failed: ' + err.message);
    }
  });

  // Canvas Interaction
  function getNormPos(evt) {
    const rect = edCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height)),
      rect
    };
  }

  edCanvas.addEventListener('pointerdown', (e) => {
    const pg = getActivePage();
    if (!pg) return;
    if (state.inlineEditingId) {
      commitInlineEditing();
    }
    const { x, y, rect } = getNormPos(e);

    if (state.tool === 'editpdf') {
      // First check existing added text annotations under cursor
      for (let i = pg.annotations.length - 1; i >= 0; i--) {
        const a = pg.annotations[i];
        if (a.type === 'text' && x >= a.x - 0.008 && x <= a.x + a.w + 0.008 && y >= a.y - 0.008 && y <= a.y + a.h + 0.008) {
          startInlineEditing(a);
          return;
        }
      }
      if (Array.isArray(pg.pdfTextItems)) {
        const hitBlk = pg.pdfTextItems.find(
          (b) => x >= b.nx - 0.006 && x <= b.nx + b.nw + 0.006 && y >= b.ny - 0.006 && y <= b.ny + b.nh + 0.006
        );
        if (hitBlk) {
          editExistingPdfTextBlock(pg, hitBlk);
          return;
        }
      }
      // Clicking blank space in Edit Text places a new inline text box cleanly
      placeTextAt(x, y, 'Text', true);
      return;
    }

    if (state.selectedAnnId && state.tool === 'select') {
      const sel = pg.annotations.find((a) => a.id === state.selectedAnnId);
      if (sel) {
        const hx = sel.x + sel.w, hy = sel.y + sel.h;
        if (Math.hypot((x - hx) * rect.width, (y - hy) * rect.height) <= 16) {
          edCanvas.setPointerCapture(e.pointerId);
          state.drag = {
            mode: 'resize',
            ann: sel,
            origW: sel.w,
            origH: sel.h,
            startX: x,
            startY: y,
            preSnap: captureDocSnapshot('Resize'),
            changed: false
          };
          return;
        }
      }
    }

    if (state.tool === 'text') { placeTextAt(x, y); return; }
    if (state.tool === 'stamp') { placeStampAt(x, y); return; }
    if (state.tool === 'sign') {
      const trimmed = sigHasInk ? trimTransparentCanvas(sigPad, 8) : null;
      if (trimmed) {
        const url = trimmed.toDataURL('image/png');
        saveSignatureDataUrl(url);
        renderSavedSignatures();
        placeSignatureDataUrl(url, x, y);
      } else {
        const saved = loadSavedSignatures();
        if (saved[0]) placeSignatureDataUrl(saved[0], x, y);
        else toast('Draw or upload a signature on the left first.');
      }
      return;
    }

    if (state.tool === 'pen') {
      pushUndo();
      const ann = {
        id: state.nextAnnId++,
        type: 'pen',
        color: state.penOpts.color,
        strokeWidth: state.penOpts.width,
        points: [{ x, y }],
        x, y, w: 0.01, h: 0.01
      };
      pg.annotations.push(ann);
      state.selectedAnnId = ann.id;
      edCanvas.setPointerCapture(e.pointerId);
      state.drag = { mode: 'pen', ann };
      renderStage();
      return;
    }

    if (state.tool === 'shape') {
      pushUndo();
      const ann = {
        id: state.nextAnnId++,
        type: 'shape',
        kind: state.shapeOpts.kind,
        color: state.shapeOpts.color,
        strokeWidth: state.shapeOpts.strokeWidth,
        fill: state.shapeOpts.kind === 'highlight' ? 'rgba(253, 224, 71, 0.42)' : '',
        x, y, w: 0.02, h: 0.02, x1: x, y1: y, x2: x + 0.02, y2: y + 0.02
      };
      pg.annotations.push(ann);
      state.selectedAnnId = ann.id;
      edCanvas.setPointerCapture(e.pointerId);
      state.drag = { mode: 'draw-shape', ann, anchorX: x, anchorY: y };
      renderSideList();
      renderStage();
      return;
    }

    if (state.tool === 'cover') {
      const fillMap = { whiteout: '#ffffff', redact: '#0f172a', highlight: 'rgba(253, 224, 71, 0.42)' };
      pushUndo();
      const ann = {
        id: state.nextAnnId++,
        type: 'cover',
        mode: state.coverOpts.mode,
        fill: fillMap[state.coverOpts.mode] || '#ffffff',
        label: state.coverOpts.mode === 'redact' ? 'REDACTED' : '',
        x, y, w: 0.02, h: 0.02
      };
      pg.annotations.push(ann);
      state.selectedAnnId = ann.id;
      edCanvas.setPointerCapture(e.pointerId);
      state.drag = { mode: 'draw-box', ann, anchorX: x, anchorY: y };
      renderSideList();
      renderStage();
      return;
    }

    // Move hit test
    let hit = null;
    for (let i = pg.annotations.length - 1; i >= 0; i--) {
      const a = pg.annotations[i];
      if (x >= a.x - 0.01 && x <= a.x + a.w + 0.01 && y >= a.y - 0.01 && y <= a.y + a.h + 0.01) {
        hit = a;
        break;
      }
    }
    state.selectedAnnId = hit ? hit.id : null;
    if (hit) {
      edCanvas.setPointerCapture(e.pointerId);
      state.drag = {
        mode: 'move',
        ann: hit,
        origX: hit.x,
        origY: hit.y,
        origPts: hit.points ? hit.points.map((p) => ({ ...p })) : null,
        origX1: hit.x1, origY1: hit.y1, origX2: hit.x2, origY2: hit.y2,
        startX: x,
        startY: y,
        preSnap: captureDocSnapshot('Move'),
        changed: false
      };
    }
    renderSideList();
    renderStage();
  });

  edCanvas.addEventListener('pointermove', (e) => {
    if (!state.drag) return;
    const { x, y } = getNormPos(e);
    const d = state.drag;
    if (d.mode === 'move') {
      const dx = Math.max(-d.origX, Math.min(1 - d.ann.w - d.origX, x - d.startX));
      const dy = Math.max(-d.origY, Math.min(1 - d.ann.h - d.origY, y - d.startY));
      if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) d.changed = true;
      d.ann.x = d.origX + dx;
      d.ann.y = d.origY + dy;
      if (d.origPts) {
        d.ann.points = d.origPts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      }
      if (d.ann.x1 !== undefined) {
        d.ann.x1 = d.origX1 + dx; d.ann.y1 = d.origY1 + dy;
        d.ann.x2 = d.origX2 + dx; d.ann.y2 = d.origY2 + dy;
      }
    } else if (d.mode === 'resize') {
      if (Math.abs(x - d.startX) > 0.002 || Math.abs(y - d.startY) > 0.002) d.changed = true;
      d.ann.w = Math.max(0.03, Math.min(1 - d.ann.x, d.origW + (x - d.startX)));
      d.ann.h = Math.max(0.02, Math.min(1 - d.ann.y, d.origH + (y - d.startY)));
    } else if (d.mode === 'draw-box') {
      d.ann.x = Math.min(d.anchorX, x);
      d.ann.y = Math.min(d.anchorY, y);
      d.ann.w = Math.max(0.02, Math.abs(x - d.anchorX));
      d.ann.h = Math.max(0.015, Math.abs(y - d.anchorY));
    } else if (d.mode === 'draw-shape') {
      d.ann.x = Math.min(d.anchorX, x);
      d.ann.y = Math.min(d.anchorY, y);
      d.ann.w = Math.max(0.02, Math.abs(x - d.anchorX));
      d.ann.h = Math.max(0.015, Math.abs(y - d.anchorY));
      d.ann.x1 = d.anchorX; d.ann.y1 = d.anchorY;
      d.ann.x2 = x; d.ann.y2 = y;
    } else if (d.mode === 'pen') {
      d.ann.points.push({ x, y });
      let minX = 1, minY = 1, maxX = 0, maxY = 0;
      for (const p of d.ann.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      d.ann.x = minX; d.ann.y = minY;
      d.ann.w = Math.max(0.02, maxX - minX);
      d.ann.h = Math.max(0.02, maxY - minY);
    }
    renderStage();
  });

  const endDrag = () => {
    if (!state.drag) return;
    if (state.drag.preSnap && state.drag.changed) {
      pushUndoSnapshot(state.drag.preSnap);
    }
    state.drag = null;
    renderSideList();
    renderStage();
  };
  edCanvas.addEventListener('pointerup', endDrag);
  edCanvas.addEventListener('pointercancel', endDrag);

  // Double-click any text box or PDF text line directly in Move mode to edit right on the canvas
  edCanvas.addEventListener('dblclick', (e) => {
    const pg = getActivePage();
    if (!pg) return;
    const { x, y } = getNormPos(e);
    for (let i = pg.annotations.length - 1; i >= 0; i--) {
      const a = pg.annotations[i];
      if ((a.type === 'text' || a.type === 'stamp') && x >= a.x - 0.01 && x <= a.x + a.w + 0.01 && y >= a.y - 0.01 && y <= a.y + a.h + 0.01) {
        startInlineEditing(a);
        return;
      }
    }
    if (Array.isArray(pg.pdfTextItems)) {
      const hitBlk = pg.pdfTextItems.find(
        (b) => x >= b.nx - 0.006 && x <= b.nx + b.nw + 0.006 && y >= b.ny - 0.006 && y <= b.ny + b.nh + 0.006
      );
      if (hitBlk) editExistingPdfTextBlock(pg, hitBlk);
    }
  });

  // Floating Inline Editor & Format Ribbon Listeners
  inlineInput.addEventListener('input', () => {
    const pg = getActivePage();
    const ann = pg?.annotations.find((a) => a.id === state.inlineEditingId);
    if (!ann) return;
    ann.text = inlineInput.value;
    if (ann.type === 'text') recalcTextAnnBounds(pg, ann);
  });
  inlineInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitInlineEditing();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (state.inlinePreSnap) restoreDocSnapshot(state.inlinePreSnap);
      state.inlineEditingId = null;
      state.inlinePreSnap = null;
      renderSideList();
      renderStage();
    }
  });

  fbEditInline.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (sel) startInlineEditing(sel);
  });
  fbDone.addEventListener('click', commitInlineEditing);
  fbFont.addEventListener('change', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel || sel.type !== 'text') return;
    if (!state.inlineEditingId) pushUndo('Font');
    sel.font = fbFont.value;
    recalcTextAnnBounds(pg, sel);
    renderStage();
  });
  const bumpSelectedFontSize = (delta) => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel || sel.type !== 'text') return;
    if (!state.inlineEditingId) pushUndo('Font Size');
    sel.fontSize = Math.max(10, Math.min(72, (sel.fontSize || 24) + delta));
    recalcTextAnnBounds(pg, sel);
    renderStage();
  };
  fbSizeDown.addEventListener('click', () => bumpSelectedFontSize(-2));
  fbSizeUp.addEventListener('click', () => bumpSelectedFontSize(2));
  fbBold.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel || sel.type !== 'text') return;
    if (!state.inlineEditingId) pushUndo('Bold');
    sel.bold = !sel.bold;
    recalcTextAnnBounds(pg, sel);
    renderStage();
  });
  fbItalic.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel || sel.type !== 'text') return;
    if (!state.inlineEditingId) pushUndo('Italic');
    sel.italic = !sel.italic;
    recalcTextAnnBounds(pg, sel);
    renderStage();
  });
  fbUnderline.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel || sel.type !== 'text') return;
    if (!state.inlineEditingId) pushUndo('Underline');
    sel.underline = !sel.underline;
    renderStage();
  });
  fbColor.addEventListener('input', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel) return;
    if (!state.inlineEditingId && !state.fbColorPushed) {
      pushUndo('Color');
      state.fbColorPushed = true;
    }
    sel.color = fbColor.value;
    renderStage();
  });
  fbColor.addEventListener('change', () => { state.fbColorPushed = false; });
  fbBg.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel || sel.type !== 'text') return;
    if (!state.inlineEditingId) pushUndo('Bg Mask');
    sel.bgFill = sel.bgFill ? '' : '#ffffff';
    renderStage();
  });
  fbDup.addEventListener('click', () => {
    commitInlineEditing();
    btnDupSel.click();
  });
  fbDel.addEventListener('click', () => {
    state.inlineEditingId = null;
    state.inlinePreSnap = null;
    btnDeleteSel.click();
  });

  // Events wiring
  container.querySelector('#btnEdPick').addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  container.querySelector('#btnEdSample').addEventListener('click', (e) => { e.stopPropagation(); addSampleForm(); });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); addDocumentFiles(e.dataTransfer.files, false); });
  fileInput.addEventListener('change', () => { addDocumentFiles(fileInput.files, false); fileInput.value = ''; });
  btnInsertDoc.addEventListener('click', () => insertInput.click());
  insertInput.addEventListener('change', () => { addDocumentFiles(insertInput.files, true); insertInput.value = ''; });
  btnAddBlank.addEventListener('click', addBlankPage);

  toolTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-tab[data-tool]');
    if (btn) setActiveTool(btn.dataset.tool);
  });
  leftTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-tab[data-ltab]');
    if (!btn) return;
    state.leftTab = btn.dataset.ltab;
    renderSideList();
  });

  txtInput.addEventListener('input', () => { state.textOpts.text = txtInput.value; });
  txtFont.addEventListener('change', () => { state.textOpts.font = txtFont.value; });
  txtSize.addEventListener('input', () => { state.textOpts.size = Number(txtSize.value); txtSizeLbl.textContent = txtSize.value; });
  txtColor.addEventListener('change', () => { state.textOpts.color = txtColor.value; });
  txtBold.addEventListener('change', () => { state.textOpts.bold = txtBold.checked; });
  txtItalic.addEventListener('change', () => { state.textOpts.italic = txtItalic.checked; });
  txtOpaque.addEventListener('change', () => { state.textOpts.opaqueBg = txtOpaque.checked; });

  penColor.addEventListener('change', () => { state.penOpts.color = penColor.value; });
  penWidth.addEventListener('input', () => { state.penOpts.width = Number(penWidth.value); penWidthLbl.textContent = penWidth.value; });

  shapeKind.addEventListener('change', () => { state.shapeOpts.kind = shapeKind.value; });
  shapeColor.addEventListener('change', () => { state.shapeOpts.color = shapeColor.value; });
  const placeSymbol = (sym, col) => {
    if (!getActivePage()) { toast('Load a document first.'); return; }
    const saved = { ...state.textOpts };
    state.textOpts = { text: sym, size: 34, font: 'sans-serif', color: col, bold: true, italic: false, opaqueBg: false };
    placeTextAt(0.46, 0.48, sym);
    state.textOpts = saved;
    setActiveTool('select');
  };
  container.querySelector('#edSymCheck').addEventListener('click', () => placeSymbol('✔', '#15803d'));
  container.querySelector('#edSymCross').addEventListener('click', () => placeSymbol('✕', '#dc2626'));
  container.querySelector('#edSymDot').addEventListener('click', () => placeSymbol('●', '#0f172a'));

  coverMode.addEventListener('change', () => { state.coverOpts.mode = coverMode.value; });
  stampText.addEventListener('input', () => { state.stampOpts.text = stampText.value; });
  stampColor.addEventListener('change', () => { state.stampOpts.color = stampColor.value; });
  container.querySelectorAll('[data-quick-stamp]').forEach((b) => {
    b.addEventListener('click', () => { stampText.value = b.dataset.quickStamp; state.stampOpts.text = stampText.value; });
  });
  container.querySelector('#edStampDate').addEventListener('click', () => {
    stampText.value = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    state.stampOpts.text = stampText.value;
  });
  container.querySelector('#edStampPlace').addEventListener('click', () => placeStampAt());

  btnDupSel.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel) return;
    pushUndo();
    const copy = { ...cloneAnnotation(sel), id: state.nextAnnId++, x: Math.min(0.95 - sel.w, sel.x + 0.03), y: Math.min(0.95 - sel.h, sel.y + 0.03) };
    if (copy.points) copy.points = copy.points.map((p) => ({ x: p.x + 0.03, y: p.y + 0.03 }));
    pg.annotations.push(copy);
    state.selectedAnnId = copy.id;
    renderSideList();
    renderStage();
  });
  btnFrontSel.addEventListener('click', () => {
    const pg = getActivePage();
    const idx = pg?.annotations.findIndex((a) => a.id === state.selectedAnnId) ?? -1;
    if (idx < 0 || idx === pg.annotations.length - 1) return;
    pushUndo();
    const [item] = pg.annotations.splice(idx, 1);
    pg.annotations.push(item);
    renderSideList();
    renderStage();
  });
  btnBackSel.addEventListener('click', () => {
    const pg = getActivePage();
    const idx = pg?.annotations.findIndex((a) => a.id === state.selectedAnnId) ?? -1;
    if (idx <= 0) return;
    pushUndo();
    const [item] = pg.annotations.splice(idx, 1);
    pg.annotations.unshift(item);
    renderSideList();
    renderStage();
  });

  editApply.addEventListener('click', () => {
    const pg = getActivePage();
    const sel = pg?.annotations.find((a) => a.id === state.selectedAnnId);
    if (!sel) return;
    pushUndo();
    sel.text = editTxt.value;
    renderSideList();
    renderStage();
  });

  btnUndo.addEventListener('click', performUndo);
  btnRedo.addEventListener('click', performRedo);

  const onEditorKeyDown = (e) => {
    if (!container.isConnected) {
      window.removeEventListener('keydown', onEditorKeyDown);
      return;
    }
    const tag = (e.target?.tagName || '').toLowerCase();
    const editingField = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;
    if (editingField) return;

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        performUndo();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        performRedo();
      } else if (k === 'f') {
        e.preventDefault();
        if (state.pages.length) toggleFindBar();
      }
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedAnnId) {
      e.preventDefault();
      btnDeleteSel.click();
    }
  };
  window.addEventListener('keydown', onEditorKeyDown);

  btnDeleteSel.addEventListener('click', () => {
    const pg = getActivePage();
    if (!pg || !state.selectedAnnId) return;
    pushUndo();
    pg.annotations = pg.annotations.filter((a) => a.id !== state.selectedAnnId);
    state.selectedAnnId = null;
    renderSideList();
    renderStage();
  });

  btnClearPage.addEventListener('click', () => {
    const pg = getActivePage();
    if (!pg || !pg.annotations.length) return;
    pushUndo();
    pg.annotations = [];
    state.selectedAnnId = null;
    renderSideList();
    renderStage();
  });

  btnRotPage.addEventListener('click', () => {
    const pg = getActivePage();
    if (!pg) return;
    pushUndo('Rotate Page');
    pg.baseCanvas = rotateCanvas90CW(pg.baseCanvas);
    [pg.pageW, pg.pageH] = [pg.pageH, pg.pageW];
    pg.thumbUrl = makeThumbUrl(pg.baseCanvas);
    pg.annotations = [];
    pg.pdfTextItems = [];
    state.selectedAnnId = null;
    renderSideList();
    renderStage();
    toast('Rotated current page 90° CW.');
  });

  btnPrevPg.addEventListener('click', () => {
    if (state.activePageIdx > 0) { state.activePageIdx--; state.selectedAnnId = null; renderSideList(); renderStage(); }
  });
  btnNextPg.addEventListener('click', () => {
    if (state.activePageIdx < state.pages.length - 1) { state.activePageIdx++; state.selectedAnnId = null; renderSideList(); renderStage(); }
  });

  btnZoomFit.addEventListener('click', () => { state.zoomMode = 'fit'; renderStage(); });
  btnZoomFill.addEventListener('click', () => { state.zoomMode = 'fill'; renderStage(); });
  const applyZoomPct = () => {
    state.zoomMode = 'percent';
    state.zoomPct = Math.max(25, Math.min(500, Math.round(Number(inpZoomPct.value) || 100)));
    renderStage();
  };
  inpZoomPct.addEventListener('change', applyZoomPct);
  inpZoomPct.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyZoomPct(); inpZoomPct.blur(); } });
  btnZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = [...steps].reverse().find((s) => s < cur) ?? steps[0];
    renderStage();
  });
  btnZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = steps.find((s) => s > cur) ?? steps[steps.length - 1];
    renderStage();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnZoomIn.click(); else btnZoomOut.click();
  }, { passive: false });

  // Find & Redact Logic
  function runFindSearch() {
    const q = findQuery.value.trim().toLowerCase();
    state.find.query = findQuery.value;
    state.find.matches = [];
    state.find.cursor = 0;
    if (q) {
      state.pages.forEach((p, pageIdx) => {
        (p.pdfTextItems || []).forEach((blk) => {
          if (blk.str.toLowerCase().includes(q)) {
            state.find.matches.push({ pageIdx, block: blk });
          }
        });
      });
    }
    const n = state.find.matches.length;
    findStatus.textContent = `${n} match${n === 1 ? '' : 'es'}`;
    findPrev.disabled = n === 0;
    findNext.disabled = n === 0;
    findHighlight.disabled = n === 0;
    findRedact.disabled = n === 0;
    if (n > 0) {
      state.activePageIdx = state.find.matches[0].pageIdx;
    }
    renderSideList();
    renderStage();
  }

  function toggleFindBar() {
    state.find.open = !state.find.open;
    findBar.hidden = !state.find.open;
    if (state.find.open) { findQuery.focus(); runFindSearch(); }
    else { state.find.matches = []; renderStage(); }
  }
  findQuery.addEventListener('input', runFindSearch);
  container.querySelector('#edFindClose').addEventListener('click', toggleFindBar);
  findPrev.addEventListener('click', () => {
    if (!state.find.matches.length) return;
    state.find.cursor = (state.find.cursor - 1 + state.find.matches.length) % state.find.matches.length;
    state.activePageIdx = state.find.matches[state.find.cursor].pageIdx;
    renderSideList(); renderStage();
  });
  findNext.addEventListener('click', () => {
    if (!state.find.matches.length) return;
    state.find.cursor = (state.find.cursor + 1) % state.find.matches.length;
    state.activePageIdx = state.find.matches[state.find.cursor].pageIdx;
    renderSideList(); renderStage();
  });
  findHighlight.addEventListener('click', () => {
    if (!state.find.matches.length) return;
    pushUndo('Highlight Matches');
    for (const m of state.find.matches) {
      state.pages[m.pageIdx].annotations.push({
        id: state.nextAnnId++,
        type: 'shape',
        kind: 'highlight',
        fill: 'rgba(253, 224, 71, 0.42)',
        x: m.block.nx, y: m.block.ny, w: m.block.nw, h: m.block.nh
      });
    }
    toast(`Highlighted ${state.find.matches.length} text match(es).`);
    renderSideList(); renderStage();
  });
  findRedact.addEventListener('click', () => {
    if (!state.find.matches.length) return;
    pushUndo('Redact Matches');
    for (const m of state.find.matches) {
      state.pages[m.pageIdx].annotations.push({
        id: state.nextAnnId++,
        type: 'cover',
        mode: 'redact',
        fill: '#0f172a',
        label: 'REDACTED',
        x: m.block.nx, y: m.block.ny, w: m.block.nw, h: m.block.nh
      });
    }
    toast(`Redacted ${state.find.matches.length} match(es) across document.`);
    renderSideList(); renderStage();
  });

  // Acrobat Modals: Watermark, Page Numbers, Document Info & Extracted Text
  function openWatermarkModal() {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="card modal-card" style="width:min(480px, 100%);">
        <div class="modal-head">
          <strong>💧 Watermark All Pages</strong>
          <button type="button" class="btn btn-sm" id="wmClose">Close</button>
        </div>
        <div class="modal-body" style="align-items:stretch; gap:12px;">
          <div class="field">
            <label>Watermark Text</label>
            <input type="text" id="wmText" value="${escapeHtml(state.watermark.text)}" style="padding:7px 9px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);" />
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            <div class="field">
              <label>Color</label>
              <select id="wmColor">
                <option value="#dc2626" ${state.watermark.color === '#dc2626' ? 'selected' : ''}>Red</option>
                <option value="#2563eb" ${state.watermark.color === '#2563eb' ? 'selected' : ''}>Blue</option>
                <option value="#475569" ${state.watermark.color === '#475569' ? 'selected' : ''}>Gray</option>
              </select>
            </div>
            <div class="field">
              <label>Opacity (<span id="wmOpLbl">${Math.round(state.watermark.opacity * 100)}%</span>)</label>
              <input type="range" id="wmOp" min="8" max="45" value="${Math.round(state.watermark.opacity * 100)}" />
            </div>
          </div>
          <div style="display:flex; gap:8px; justify-content:flex-end;">
            <button type="button" class="btn btn-sm btn-danger" id="wmRemove">Remove Watermark</button>
            <button type="button" class="btn btn-sm btn-primary" id="wmApply">Apply to All Pages</button>
          </div>
        </div>
      </div>
    `;
    const wmOp = backdrop.querySelector('#wmOp');
    wmOp.addEventListener('input', () => { backdrop.querySelector('#wmOpLbl').textContent = `${wmOp.value}%`; });
    backdrop.querySelector('#wmClose').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector('#wmRemove').addEventListener('click', () => {
      pushUndo('Remove Watermark');
      state.watermark.enabled = false;
      updateTopActions(); renderStage(); backdrop.remove();
      toast('Watermark removed from all pages.');
    });
    backdrop.querySelector('#wmApply').addEventListener('click', () => {
      pushUndo('Watermark');
      state.watermark.enabled = true;
      state.watermark.text = backdrop.querySelector('#wmText').value.trim() || 'CONFIDENTIAL';
      state.watermark.color = backdrop.querySelector('#wmColor').value;
      state.watermark.opacity = Number(wmOp.value) / 100;
      updateTopActions(); renderStage(); backdrop.remove();
      toast(`Applied "${state.watermark.text}" watermark to all pages.`);
    });
    document.body.appendChild(backdrop);
  }

  function openPageNumModal() {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="card modal-card" style="width:min(460px, 100%);">
        <div class="modal-head">
          <strong>#️⃣ Bates / Page Numbers</strong>
          <button type="button" class="btn btn-sm" id="pnClose">Close</button>
        </div>
        <div class="modal-body" style="align-items:stretch; gap:12px;">
          <div class="field">
            <label>Format ({n} = current, {total} = total pages)</label>
            <input type="text" id="pnFormat" value="${escapeHtml(state.pageNumbers.format)}" style="padding:7px 9px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);" />
          </div>
          <div class="field">
            <label>Position</label>
            <select id="pnPos">
              <option value="bottom-right" ${state.pageNumbers.position === 'bottom-right' ? 'selected' : ''}>Bottom Right</option>
              <option value="bottom-center" ${state.pageNumbers.position === 'bottom-center' ? 'selected' : ''}>Bottom Center</option>
              <option value="top-right" ${state.pageNumbers.position === 'top-right' ? 'selected' : ''}>Top Right</option>
            </select>
          </div>
          <div style="display:flex; gap:8px; justify-content:flex-end;">
            <button type="button" class="btn btn-sm btn-danger" id="pnRemove">Remove Numbers</button>
            <button type="button" class="btn btn-sm btn-primary" id="pnApply">Apply Page Numbers</button>
          </div>
        </div>
      </div>
    `;
    backdrop.querySelector('#pnClose').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector('#pnRemove').addEventListener('click', () => {
      pushUndo('Remove Page Numbers');
      state.pageNumbers.enabled = false; updateTopActions(); renderStage(); backdrop.remove();
      toast('Page numbers removed.');
    });
    backdrop.querySelector('#pnApply').addEventListener('click', () => {
      pushUndo('Page Numbers');
      state.pageNumbers.enabled = true;
      state.pageNumbers.format = backdrop.querySelector('#pnFormat').value || 'Page {n} of {total}';
      state.pageNumbers.position = backdrop.querySelector('#pnPos').value;
      updateTopActions(); renderStage(); backdrop.remove();
      toast('Page numbers added across all pages.');
    });
    document.body.appendChild(backdrop);
  }

  function openInfoModal() {
    const pg = getActivePage();
    if (!pg) return;
    const allText = state.pages.map((p, idx) => {
      const txt = (p.pdfTextItems || []).map((b) => b.str).join(' ').trim();
      return `--- Page ${idx + 1} ---\n${txt || '(Scanned / Image page)'}`;
    }).join('\n\n');
    const totalWords = allText.split(/\s+/).filter(Boolean).length;
    const totalMarks = state.pages.reduce((s, p) => s + p.annotations.length, 0);

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="card modal-card" style="width:min(600px, 100%);">
        <div class="modal-head">
          <strong>ℹ Document Properties &amp; Extracted Text</strong>
          <button type="button" class="btn btn-sm" id="infClose">Close</button>
        </div>
        <div class="modal-body" style="align-items:stretch; gap:12px;">
          <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:10px;">
            <div class="card" style="padding:10px; text-align:center;">
              <strong>${state.pages.length}</strong><div style="font-size:11px; color:var(--text-muted);">Pages</div>
            </div>
            <div class="card" style="padding:10px; text-align:center;">
              <strong>${Math.round(pg.pageW * 0.3528)}×${Math.round(pg.pageH * 0.3528)} mm</strong><div style="font-size:11px; color:var(--text-muted);">Page Size</div>
            </div>
            <div class="card" style="padding:10px; text-align:center;">
              <strong>${totalMarks} marks · ${totalWords} words</strong><div style="font-size:11px; color:var(--text-muted);">Content</div>
            </div>
          </div>
          <div class="field">
            <label>Extracted PDF Text (Copyable)</label>
            <textarea readonly rows="8" style="width:100%; padding:8px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2); font-size:12px; font-family:monospace;">${escapeHtml(allText)}</textarea>
          </div>
          <div style="display:flex; gap:8px; justify-content:flex-end;">
            <button type="button" class="btn btn-sm" id="infCopy">📋 Copy All Text</button>
            <button type="button" class="btn btn-sm btn-primary" id="infSaveImg">⬇ Export Active Page PNG</button>
          </div>
        </div>
      </div>
    `;
    backdrop.querySelector('#infClose').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector('#infCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(allText); toast('Copied document text to clipboard!'); }
      catch { toast('Copy blocked by browser permissions.'); }
    });
    backdrop.querySelector('#infSaveImg').addEventListener('click', () => {
      const c = renderAnnotatedCanvas(pg, state.activePageIdx, false);
      c.toBlob((blob) => {
        if (!blob) return;
        const u = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = u;
        a.download = `${state.docName}-page-${state.activePageIdx + 1}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(u), 3000);
      }, 'image/png');
    });
    document.body.appendChild(backdrop);
  }

  function renderAllFinalPages() {
    return state.pages.map((pg, idx) => renderAnnotatedCanvas(pg, idx, false));
  }

  function openPreviewModal() {
    if (!state.pages.length) return;
    const sheets = renderAllFinalPages();
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="card modal-card">
        <div class="modal-head">
          <strong>Edited Document Preview (${sheets.length} page${sheets.length > 1 ? 's' : ''})</strong>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn btn-sm btn-primary" id="edMdlSave">⬇ Save Flattened PDF</button>
            <button type="button" class="btn btn-sm" id="edMdlClose">Close</button>
          </div>
        </div>
        <div class="modal-body" id="edMdlBody"></div>
      </div>
    `;
    const body = backdrop.querySelector('#edMdlBody');
    sheets.forEach((c, idx) => {
      const lbl = document.createElement('div');
      lbl.style.fontSize = '12px';
      lbl.style.color = 'var(--text-muted)';
      lbl.textContent = `Page ${idx + 1} of ${sheets.length}`;
      c.className = 'sheet-preview';
      c.style.width = 'min(640px, 100%)';
      body.appendChild(lbl);
      body.appendChild(c);
    });
    backdrop.querySelector('#edMdlClose').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector('#edMdlSave').addEventListener('click', savePdfDocument);
    document.body.appendChild(backdrop);
  }

  async function printDocument() {
    if (!state.pages.length) return;
    try {
      toast('Preparing annotated print sheets…');
      await printCanvasSheets(renderAllFinalPages());
    } catch (err) {
      toast('Print failed: ' + err.message);
    }
  }

  async function savePdfDocument() {
    if (!state.pages.length) return;
    try {
      const rendered = renderAllFinalPages();
      const jpegs = [];
      for (let i = 0; i < rendered.length; i++) {
        const c = rendered[i];
        const pg = state.pages[i];
        const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        jpegs.push({ w: c.width, h: c.height, pageW: pg.pageW, pageH: pg.pageH, bytes });
      }
      const pdfBlob = buildFittedPdfFromJpegPages(jpegs);
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.docName}-acrobat-edited.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Saved ${jpegs.length}-page PDF cleanly!`);
    } catch (err) {
      toast('PDF save failed: ' + err.message);
    }
  }

  renderSavedSignatures();
  updateTopActions();
}

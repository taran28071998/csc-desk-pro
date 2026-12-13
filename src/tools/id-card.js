import {
  analyzeDocumentSmart,
  perspectiveWarp,
  enhanceDocument,
  rotateCanvas,
  imageToCanvas,
  orderQuad
} from '../core/doc-scanner.js';
import { buildFittedPdfFromJpegPages, printCanvasSheets } from '../core/pdf-builder.js';
import { ensurePdfJs } from '../core/pdf-loader.js';

const MM_TO_PX = 300 / 25.4; // 300 DPI crisp print coordinates

const CARD_PRESETS = {
  cr80: { label: 'Standard CR80 (85.6 × 54 mm)', wMm: 85.6, hMm: 54.0 },
  pvc: { label: 'PVC Bleed (86.4 × 54.8 mm)', wMm: 86.4, hMm: 54.8 },
  laminate: { label: 'Lamination Trim (83 × 52 mm)', wMm: 83.0, hMm: 52.0 }
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function cropNormalizedBox(srcCanvas, nx, ny, nw, nh) {
  const sx = Math.max(0, Math.round(nx * srcCanvas.width));
  const sy = Math.max(0, Math.round(ny * srcCanvas.height));
  const sw = Math.max(20, Math.min(srcCanvas.width - sx, Math.round(nw * srcCanvas.width)));
  const sh = Math.max(20, Math.min(srcCanvas.height - sy, Math.round(nh * srcCanvas.height)));
  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  c.getContext('2d', { alpha: false }).drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return c;
}

/**
 * Draw crisp CR80 rounded card onto sheet canvas with optional border & corner trim marks.
 */
function drawCr80Card(ctx, cardCanvas, x, y, w, h, { rounded = true, border = true, cutMarks = true, radiusPx = 38 } = {}) {
  ctx.save();
  if (rounded) {
    const r = Math.min(radiusPx, w * 0.12, h * 0.12);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.clip();
  }

  // Fill white backing and draw stretched/fitted card (normalize landscape CR80)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);

  let drawSrc = cardCanvas;
  if (cardCanvas.height > cardCanvas.width * 1.12) {
    // Auto-orient portrait card scan to landscape CR80 card cleanly
    drawSrc = rotateCanvas(cardCanvas, 90);
  }
  const scale = Math.max(w / drawSrc.width, h / drawSrc.height);
  const dw = drawSrc.width * scale;
  const dh = drawSrc.height * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(drawSrc, dx, dy, dw, dh);
  ctx.restore();

  if (border) {
    ctx.save();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    if (rounded) {
      const r = Math.min(radiusPx, w * 0.12, h * 0.12);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.stroke();
    } else {
      ctx.strokeRect(x, y, w, h);
    }
    ctx.restore();
  }

  if (cutMarks) {
    ctx.save();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    const m = 18;
    const corners = [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx - sx * m, cy);
      ctx.lineTo(cx - sx * 4, cy);
      ctx.moveTo(cx, cy - sy * m);
      ctx.lineTo(cx, cy - sy * 4);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function mountIdCardTool(container, { setActions, toast }) {
  const state = {
    cards: [], // { id, name, front: sideObj, back: sideObj|null, copies: 1 }
    selectedId: null,
    activeSheetIdx: 0,
    zoomMode: 'fit', // 'fit' | 'fill' | 'percent'
    zoomPct: 100,
    nextId: 1,
    settings: {
      sheetMode: 'pair-a4', // 'pair-a4' | 'pair-a4-5up' | 'pair-top-bottom' | 'duplex-a4' | 'bulk-a4' | 'landscape-a4-6up' | 'a5-2pair' | 'pair-4x6' | 'epson-tray-2up' | 'single-pvc'
      cardPreset: 'cr80',
      enhance: 'magic', // 'original' | 'lighten' | 'magic' | 'grayscale'
      rounded: true,
      border: true,
      cutMarks: true,
      mirrorDuplexBack: false
    }
  };

  let backTargetId = null;

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="dropzone" id="idDropzone" tabindex="0" role="button" aria-label="Drop Aadhaar, Voter, PAN or card photos">
          <strong>+ Drop ID Photos or e-Card PDFs</strong>
          <span>Auto-detects card edges (DocCornerNet ML) · CR80 85.6 × 54 mm</span>
          <div style="margin-top:8px; display:flex; justify-content:center; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnIdPick">Add ID Fronts / PDF</button>
            <button type="button" class="btn btn-sm" id="btnIdSplitPdf" title="Auto-cut Front + Back from bottom of A4 e-Aadhaar / e-PAN PDF">✂ Split e-Card PDF</button>
            <button type="button" class="btn btn-sm" id="btnIdSample">Try Sample ID Pair</button>
          </div>
          <input type="file" id="idFileInput" accept="image/*,.pdf,application/pdf" multiple hidden />
          <input type="file" id="idSplitInput" accept=".pdf,application/pdf,image/*" hidden />
          <input type="file" id="idBackInput" accept="image/*,.pdf,application/pdf" hidden />
        </div>

        <div class="card settings-bar">
          <div class="field">
            <label for="idSheetMode">Sheet Layout</label>
            <select id="idSheetMode">
              <option value="pair-a4" selected>A4 — 4 Pairs Front | Back (8 cards)</option>
              <option value="pair-a4-5up">A4 — 5 Pairs Tight Fit (10 cards)</option>
              <option value="pair-top-bottom">A4 — Fold Top/Bottom Pairs (4 pairs)</option>
              <option value="duplex-a4">A4 — Duplex Front &amp; Back Sheets</option>
              <option value="bulk-a4">A4 — Compact 2×5 Flow (10 sides)</option>
              <option value="landscape-a4-6up">A4 Landscape — 3×2 Grid (6 cards)</option>
              <option value="a5-2pair">A5 Half-Sheet — 2 Pairs (4 cards)</option>
              <option value="pair-4x6">4×6 Photo Paper — 1 Pair (Front+Back)</option>
              <option value="epson-tray-2up">Epson / Canon 2-Slot PVC Tray</option>
              <option value="single-pvc">1-Up Single PVC / Cut Card</option>
            </select>
          </div>
          <div class="field">
            <label for="idCardPreset">Card Size</label>
            <select id="idCardPreset">
              <option value="cr80" selected>Standard CR80 (85.6 × 54 mm)</option>
              <option value="pvc">PVC Bleed (86.4 × 54.8 mm)</option>
              <option value="laminate">Lamination Trim (83 × 52 mm)</option>
            </select>
          </div>
          <div class="field">
            <label for="idEnhance">Card Clarity</label>
            <select id="idEnhance">
              <option value="magic" selected>Magic Color (Crisp Ink)</option>
              <option value="lighten">Lighten (Soft Lift)</option>
              <option value="original">Original Photo</option>
              <option value="grayscale">Grayscale Laser</option>
            </select>
          </div>
          <div class="field" style="justify-content:center; gap:5px; padding-top:4px;">
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="idRounded" checked /> Rounded PVC Corners</label>
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="idCutMarks" checked /> Cut Marks &amp; Border</label>
            <label class="page-check" id="idMirrorWrap" hidden style="font-size:12px;"><input type="checkbox" id="idMirrorBack" /> Mirror Back Sheet</label>
          </div>
        </div>

        <div class="card queue-panel" style="min-height:220px;">
          <div class="queue-header">
            <strong id="idQueueCount">ID Cards (0)</strong>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-sm" id="btnIdPairAll" disabled title="Pair odd/even uploaded images as Front + Back">⇄ Pair Selected</button>
              <button type="button" class="btn btn-sm btn-danger" id="btnIdClear" disabled>Clear</button>
            </div>
          </div>
          <div class="queue-list" id="idQueueList">
            <div class="queue-empty">Add card fronts &amp; backs, or use <b>✂ Split e-Card PDF</b> to auto-cut e-Aadhaar / e-PAN PDFs into CR80 pairs.</div>
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" id="idPrevSheet" disabled>◀</button>
            <span id="idSheetLabel" style="font-size:12px; color:var(--text-muted); min-width:86px; text-align:center;">Sheet 0/0</span>
            <button type="button" class="btn btn-sm" id="idNextSheet" disabled>▶</button>
            <button type="button" class="btn btn-sm" id="idExportPngs" disabled title="Download selected Front & Back CR80 PNGs for PVC software">⬇ Card PNGs</button>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Sheet Zoom Controls">
              <button type="button" class="btn btn-sm active" id="idZoomFit" disabled>Fit</button>
              <button type="button" class="btn btn-sm" id="idZoomFill" disabled>Fill</button>
              <button type="button" class="btn btn-sm" id="idZoomOut" disabled>−</button>
              <label class="zoom-input-wrap" title="Custom zoom % (25–500)">
                <input type="number" id="idZoomPct" class="zoom-input" min="25" max="500" step="5" value="100" list="zoomPresetsId" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsId">
                <option value="50"></option><option value="75"></option><option value="100"></option>
                <option value="125"></option><option value="150"></option><option value="200"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="idZoomIn" disabled>+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="idStage">
          <div class="stage-placeholder" id="idPlaceholder">
            <strong>Ready for PVC &amp; A4 ID Card Sheet</strong>
            <p>Upload customer Aadhaar / Voter / PAN photos, or click <b>Try Sample ID Pair</b> to inspect exact CR80 85.6 × 54 mm sheet alignment.</p>
          </div>
          <div class="crop-canvas-wrap" id="idCanvasWrap" hidden>
            <canvas id="idSheetCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot" id="idFooter">
          <span id="idFootLeft">CR80 Target: 85.6 × 54 mm · 300 DPI Print Sheet</span>
          <span id="idFootRight">—</span>
        </div>
      </div>
    </div>
  `;

  // Refs
  const dropzone = container.querySelector('#idDropzone');
  const fileInput = container.querySelector('#idFileInput');
  const splitInput = container.querySelector('#idSplitInput');
  const backInput = container.querySelector('#idBackInput');
  const selSheetMode = container.querySelector('#idSheetMode');
  const selCardPreset = container.querySelector('#idCardPreset');
  const selEnhance = container.querySelector('#idEnhance');
  const chkRounded = container.querySelector('#idRounded');
  const chkCutMarks = container.querySelector('#idCutMarks');
  const mirrorWrap = container.querySelector('#idMirrorWrap');
  const chkMirrorBack = container.querySelector('#idMirrorBack');

  const queueCount = container.querySelector('#idQueueCount');
  const queueList = container.querySelector('#idQueueList');
  const btnPairAll = container.querySelector('#btnIdPairAll');
  const btnClear = container.querySelector('#btnIdClear');

  const btnPrevSheet = container.querySelector('#idPrevSheet');
  const btnNextSheet = container.querySelector('#idNextSheet');
  const lblSheet = container.querySelector('#idSheetLabel');
  const btnExportPngs = container.querySelector('#idExportPngs');
  const btnZoomFit = container.querySelector('#idZoomFit');
  const btnZoomFill = container.querySelector('#idZoomFill');
  const btnZoomOut = container.querySelector('#idZoomOut');
  const inpZoomPct = container.querySelector('#idZoomPct');
  const btnZoomIn = container.querySelector('#idZoomIn');
  const stage = container.querySelector('#idStage');
  const placeholder = container.querySelector('#idPlaceholder');
  const canvasWrap = container.querySelector('#idCanvasWrap');
  const sheetCanvas = container.querySelector('#idSheetCanvas');
  const footLeft = container.querySelector('#idFootLeft');
  const footRight = container.querySelector('#idFootRight');

  function getSelectedCard() {
    return state.cards.find((c) => c.id === state.selectedId) || null;
  }

  async function sourceToAutoCroppedSide(srcCanvas, name, skipAutoCrop = false) {
    let warped = srcCanvas;
    if (!skipAutoCrop) {
      const a = await analyzeDocumentSmart(srcCanvas);
      warped = perspectiveWarp(srcCanvas, orderQuad(a.quad), 1600);
    }
    const finalCanvas = enhanceDocument(warped, state.settings.enhance, 0, 0, 70);
    const thumb = document.createElement('canvas');
    const sc = Math.min(1, 130 / Math.max(finalCanvas.width, finalCanvas.height));
    thumb.width = Math.max(1, Math.round(finalCanvas.width * sc));
    thumb.height = Math.max(1, Math.round(finalCanvas.height * sc));
    thumb.getContext('2d').drawImage(finalCanvas, 0, 0, thumb.width, thumb.height);
    return {
      name,
      warpedCanvas: warped,
      finalCanvas,
      thumbUrl: thumb.toDataURL('image/jpeg', 0.8)
    };
  }

  function refreshSideClarity(side) {
    if (!side) return;
    side.finalCanvas = enhanceDocument(side.warpedCanvas, state.settings.enhance, 0, 0, 70);
    const thumb = document.createElement('canvas');
    const sc = Math.min(1, 130 / Math.max(side.finalCanvas.width, side.finalCanvas.height));
    thumb.width = Math.max(1, Math.round(side.finalCanvas.width * sc));
    thumb.height = Math.max(1, Math.round(side.finalCanvas.height * sc));
    thumb.getContext('2d').drawImage(side.finalCanvas, 0, 0, thumb.width, thumb.height);
    side.thumbUrl = thumb.toDataURL('image/jpeg', 0.8);
  }

  async function extractFileCanvases(file) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const lib = await ensurePdfJs();
      if (!lib) throw new Error('Could not load PDF renderer.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const doc = await lib.getDocument({ data: bytes }).promise;
      const out = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const vp1 = page.getViewport({ scale: 1 });
        const sc = Math.max(1.8, Math.min(3.0, 2400 / Math.max(vp1.width, vp1.height)));
        const vp = page.getViewport({ scale: sc });
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        const ctx = c.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        out.push({ canvas: c, label: doc.numPages > 1 ? `${file.name} (p${p})` : file.name });
      }
      return out;
    }
    const img = await loadImageFromBlob(file);
    return [{ canvas: imageToCanvas(img), label: file.name }];
  }

  async function addCardFiles(fileList) {
    const files = Array.from(fileList || []).filter(
      (f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
    );
    if (!files.length) {
      toast('Please choose ID card photos or PDFs.');
      return;
    }
    let added = 0;
    for (const file of files) {
      try {
        const pages = await extractFileCanvases(file);
        for (const p of pages) {
          const front = await sourceToAutoCroppedSide(p.canvas, p.label);
          const card = {
            id: state.nextId++,
            name: p.label,
            front,
            back: null,
            copies: 1
          };
          state.cards.push(card);
          if (!state.selectedId) state.selectedId = card.id;
          added++;
        }
      } catch (err) {
        toast(`Skipped ${file.name}: ${err.message}`);
      }
    }
    renderQueue();
    renderSheetPreview();
    updateTopActions();
    if (added > 0) toast(`Auto-cropped ${added} card image${added > 1 ? 's' : ''} cleanly.`);
  }

  /**
   * Smart Split e-Card PDF: extracts bottom cutout band of e-Aadhaar / e-PAN PDF
   * and separates left (Front) & right (Back) halves into a paired CR80 card!
   */
  async function splitECardFile(file) {
    if (!file) return;
    try {
      toast(`Splitting e-Card from ${file.name}…`);
      const pages = await extractFileCanvases(file);
      const src = pages[0].canvas;
      // Cut lower half / third where e-Aadhaar & e-PAN print cards sit, and split left vs right
      const bottomCrop = cropNormalizedBox(src, 0.04, 0.62, 0.92, 0.34);
      const rawFront = cropNormalizedBox(bottomCrop, 0.0, 0.0, 0.485, 1.0);
      const rawBack = cropNormalizedBox(bottomCrop, 0.515, 0.0, 0.485, 1.0);

      const front = await sourceToAutoCroppedSide(rawFront, `${file.name} (Front)`, false);
      const back = await sourceToAutoCroppedSide(rawBack, `${file.name} (Back)`, false);
      const card = {
        id: state.nextId++,
        name: `${file.name.replace(/\.[^.]+$/, '')} (Split e-Card)`,
        front,
        back,
        copies: 1
      };
      state.cards.push(card);
      state.selectedId = card.id;
      renderQueue();
      renderSheetPreview();
      updateTopActions();
      toast('Split Front & Back e-Card cleanly into CR80 pair!');
    } catch (err) {
      toast('Split e-Card failed: ' + err.message);
    }
  }

  async function addSampleIdPair() {
    const mkSide = (title, bgAccent, lines, isBack) => {
      const c = document.createElement('canvas');
      c.width = 1020;
      c.height = 640;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = bgAccent;
      ctx.fillRect(0, 0, c.width, 84);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(title, 34, 52);

      if (!isBack) {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(42, 128, 210, 260);
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText('PHOTO', 102, 264);
      } else {
        // Fake QR block on back
        ctx.fillStyle = '#0f172a';
        for (let r = 0; r < 9; r++) {
          for (let col = 0; col < 9; col++) {
            if ((r + col) % 2 === 0 || (r % 3 === 0 && col % 2 === 1)) {
              ctx.fillRect(740 + col * 24, 140 + r * 24, 18, 18);
            }
          }
        }
      }

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 28px sans-serif';
      const tx = isBack ? 44 : 290;
      lines.forEach((ln, idx) => {
        ctx.fillText(ln, tx, 165 + idx * 66);
      });

      ctx.fillStyle = '#16a34a';
      ctx.fillRect(0, 590, c.width, 14);
      ctx.fillStyle = '#334155';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('CR80 DIGITAL ID SAMPLE · 85.6 × 54 mm', 34, 560);
      return c;
    };

    const frontC = mkSide('CITIZEN IDENTITY CARD — FRONT', '#1d4ed8', [
      'Name : Anita Devi',
      'DOB  : 14-06-1992',
      'ID   : CAFE-9024-8812',
      'Issue: Dec 2026'
    ], false);
    const backC = mkSide('CITIZEN IDENTITY CARD — BACK', '#0f766e', [
      'Address: Ward 12, Main Market Road,',
      'Ranchi, Jharkhand - 834001',
      'Helpline: 1800-000-1947',
      'Verified Digital Copy'
    ], true);

    const front = await sourceToAutoCroppedSide(frontC, 'Sample-ID-Front', true);
    const back = await sourceToAutoCroppedSide(backC, 'Sample-ID-Back', true);
    const card = {
      id: state.nextId++,
      name: 'Sample Citizen PVC Card',
      front,
      back,
      copies: 1
    };
    state.cards.push(card);
    state.selectedId = card.id;
    renderQueue();
    renderSheetPreview();
    updateTopActions();
    toast('Added sample paired ID Card (Front + Back).');
  }

  function composeIdSheets() {
    if (!state.cards.length) return [];
    const preset = CARD_PRESETS[state.settings.cardPreset] || CARD_PRESETS.cr80;
    const cardW = Math.round(preset.wMm * MM_TO_PX);
    const cardH = Math.round(preset.hMm * MM_TO_PX);
    const cardOpts = {
      rounded: state.settings.rounded,
      border: state.settings.border,
      cutMarks: state.settings.cutMarks,
      radiusPx: Math.round(3.18 * MM_TO_PX)
    };

    // Expand copies
    const expandedCards = [];
    for (const c of state.cards) {
      const n = Math.max(1, Math.min(10, c.copies || 1));
      for (let k = 0; k < n; k++) expandedCards.push(c);
    }

    const sheets = [];
    const a4W = Math.round(210 * MM_TO_PX); // 2480 px
    const a4H = Math.round(297 * MM_TO_PX); // 3508 px

    const newSheetMm = (wMm, hMm, labelText = '') => {
      const w = Math.round(wMm * MM_TO_PX);
      const h = Math.round(hMm * MM_TO_PX);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      if (labelText) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '24px sans-serif';
        ctx.fillText(labelText, 76, 56);
      }
      return { c, ctx, w, h };
    };

    const newA4Sheet = (labelText = '') => newSheetMm(210, 297, labelText);

    const drawEmptySlot = (ctx, x, y, label = 'No Back Side') => {
      ctx.save();
      ctx.strokeStyle = '#cbd5e1';
      ctx.setLineDash([12, 8]);
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cardW, cardH);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '24px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + cardW / 2, y + cardH / 2);
      ctx.restore();
    };

    const mode = state.settings.sheetMode;

    if (mode === 'single-pvc') {
      for (const card of expandedCards) {
        const sides = card.back ? [card.front, card.back] : [card.front];
        for (const s of sides) {
          const c = document.createElement('canvas');
          c.width = cardW + 40;
          c.height = cardH + 40;
          const ctx = c.getContext('2d', { alpha: false });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          drawCr80Card(ctx, s.finalCanvas, 20, 20, cardW, cardH, cardOpts);
          sheets.push(c);
        }
      }
      return sheets;
    }

    if (mode === 'pair-a4' || mode === 'pair-a4-5up') {
      const is5Up = mode === 'pair-a4-5up';
      const rowsPerPage = is5Up ? 5 : 4;
      const gapX = is5Up ? 90 : 110;
      const gapY = is5Up ? 48 : 110;
      const totalPairW = cardW * 2 + gapX;
      const startX = Math.round((a4W - totalPairW) / 2);
      const startY = is5Up ? 78 : 170;

      for (let i = 0; i < expandedCards.length; i += rowsPerPage) {
        const { c, ctx } = newA4Sheet(is5Up ? '' : 'CR80 Front | Back ID Print Sheet (Fold & Cut Along Marks)');
        const slice = expandedCards.slice(i, i + rowsPerPage);
        slice.forEach((card, rIdx) => {
          const y = startY + rIdx * (cardH + gapY);
          drawCr80Card(ctx, card.front.finalCanvas, startX, y, cardW, cardH, cardOpts);
          if (card.back) {
            drawCr80Card(ctx, card.back.finalCanvas, startX + cardW + gapX, y, cardW, cardH, cardOpts);
          } else {
            drawEmptySlot(ctx, startX + cardW + gapX, y);
          }
        });
        sheets.push(c);
      }
      return sheets;
    }

    if (mode === 'pair-top-bottom') {
      // 2 cols x 2 stacked vertical pairs = 4 Front+Back pairs (8 cards) per A4 with fold line between Front & Back
      const cols = 2;
      const pairsPerSheet = 4;
      const gapX = 120;
      const foldGap = 18;
      const rowPairGap = 96;
      const startX = Math.round((a4W - (cardW * cols + gapX)) / 2);
      const startY = 175;
      const pairH = cardH * 2 + foldGap;

      for (let i = 0; i < expandedCards.length; i += pairsPerSheet) {
        const { c, ctx } = newA4Sheet('Top / Bottom Fold & Laminate Pairs (Fold Dashed Line)');
        const slice = expandedCards.slice(i, i + pairsPerSheet);
        slice.forEach((card, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = startX + col * (cardW + gapX);
          const yFront = startY + row * (pairH + rowPairGap);
          const yBack = yFront + cardH + foldGap;
          drawCr80Card(ctx, card.front.finalCanvas, x, yFront, cardW, cardH, cardOpts);
          if (card.back) {
            drawCr80Card(ctx, card.back.finalCanvas, x, yBack, cardW, cardH, cardOpts);
          } else {
            drawEmptySlot(ctx, x, yBack);
          }
          // Fold guide line
          ctx.save();
          ctx.strokeStyle = '#94a3b8';
          ctx.setLineDash([10, 8]);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x - 14, yFront + cardH + foldGap / 2);
          ctx.lineTo(x + cardW + 14, yFront + cardH + foldGap / 2);
          ctx.stroke();
          ctx.restore();
        });
        sheets.push(c);
      }
      return sheets;
    }

    if (mode === 'landscape-a4-6up') {
      // A4 Landscape (297 x 210 mm) -> 3 cols x 2 rows = 6 cards/sheet
      const allSides = [];
      for (const card of expandedCards) {
        allSides.push(card.front.finalCanvas);
        if (card.back) allSides.push(card.back.finalCanvas);
      }
      const cols = 3, rows = 2, perSheet = 6;
      const gapX = 95, gapY = 160;
      for (let i = 0; i < allSides.length; i += perSheet) {
        const { c, ctx, w, h } = newSheetMm(297, 210, 'A4 Landscape 3×2 CR80 Print Grid');
        const startX = Math.round((w - (cardW * cols + gapX * (cols - 1))) / 2);
        const startY = Math.round((h - (cardH * rows + gapY)) / 2) + 20;
        allSides.slice(i, i + perSheet).forEach((sideCanvas, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          drawCr80Card(ctx, sideCanvas, startX + col * (cardW + gapX), startY + row * (cardH + gapY), cardW, cardH, cardOpts);
        });
        sheets.push(c);
      }
      return sheets;
    }

    if (mode === 'a5-2pair') {
      // A5 Landscape (210 x 148 mm) -> 2 Front|Back pairs per half-cut sheet
      const rowsPerSheet = 2;
      const gapX = 100, gapY = 90;
      for (let i = 0; i < expandedCards.length; i += rowsPerSheet) {
        const { c, ctx, w, h } = newSheetMm(210, 148, 'A5 Half-Sheet CR80 ID Pairs');
        const startX = Math.round((w - (cardW * 2 + gapX)) / 2);
        const startY = Math.round((h - (cardH * 2 + gapY)) / 2) + 18;
        expandedCards.slice(i, i + rowsPerSheet).forEach((card, rIdx) => {
          const y = startY + rIdx * (cardH + gapY);
          drawCr80Card(ctx, card.front.finalCanvas, startX, y, cardW, cardH, cardOpts);
          if (card.back) drawCr80Card(ctx, card.back.finalCanvas, startX + cardW + gapX, y, cardW, cardH, cardOpts);
          else drawEmptySlot(ctx, startX + cardW + gapX, y);
        });
        sheets.push(c);
      }
      return sheets;
    }

    if (mode === 'pair-4x6') {
      // 4x6 inch Photo Paper (101.6 x 152.4 mm) -> Front above Back per 4x6 sheet
      for (const card of expandedCards) {
        const { c, ctx, w, h } = newSheetMm(101.6, 152.4);
        const gapY = 120;
        const startX = Math.round((w - cardW) / 2);
        const startY = Math.round((h - (cardH * 2 + gapY)) / 2);
        drawCr80Card(ctx, card.front.finalCanvas, startX, startY, cardW, cardH, cardOpts);
        if (card.back) drawCr80Card(ctx, card.back.finalCanvas, startX, startY + cardH + gapY, cardW, cardH, cardOpts);
        else drawEmptySlot(ctx, startX, startY + cardH + gapY);
        sheets.push(c);
      }
      return sheets;
    }

    if (mode === 'epson-tray-2up') {
      // Standard Epson / Canon 2-slot PVC tray (131 x 210 mm), 2 card sides per tray pass
      const allSides = [];
      for (const card of expandedCards) {
        allSides.push(card.front.finalCanvas);
        if (card.back) allSides.push(card.back.finalCanvas);
      }
      for (let i = 0; i < allSides.length; i += 2) {
        const { c, ctx, w, h } = newSheetMm(131, 210);
        const startX = Math.round((w - cardW) / 2);
        const slotGapY = 240;
        const startY = Math.round((h - (cardH * 2 + slotGapY)) / 2);
        const trayOpts = { ...cardOpts, cutMarks: false, border: false };
        drawCr80Card(ctx, allSides[i], startX, startY, cardW, cardH, trayOpts);
        if (allSides[i + 1]) {
          drawCr80Card(ctx, allSides[i + 1], startX, startY + cardH + slotGapY, cardW, cardH, trayOpts);
        }
        sheets.push(c);
      }
      return sheets;
    }

    if (mode === 'duplex-a4') {
      // Page 1: Fronts (2 cols x 4 rows), Page 2: Backs aligned (optionally mirrored horizontally for flip printing!)
      const perPage = 8;
      const cols = 2;
      const gapX = 110;
      const gapY = 110;
      const startX = Math.round((a4W - (cardW * cols + gapX)) / 2);
      const startY = 170;

      for (let i = 0; i < expandedCards.length; i += perPage) {
        const slice = expandedCards.slice(i, i + perPage);
        const frontSheet = newA4Sheet(`Duplex Print — FRONT Sheet (${slice.length} cards)`);
        const hasAnyBack = slice.some((x) => !!x.back);
        const backSheet = hasAnyBack ? newA4Sheet('Duplex Print — BACK Sheet (Feed flipped A4)') : null;

        slice.forEach((card, idx) => {
          const row = Math.floor(idx / cols);
          const col = idx % cols;
          const x = startX + col * (cardW + gapX);
          const y = startY + row * (cardH + gapY);
          drawCr80Card(frontSheet.ctx, card.front.finalCanvas, x, y, cardW, cardH, cardOpts);

          if (backSheet && card.back) {
            const bCol = state.settings.mirrorDuplexBack ? (cols - 1 - col) : col;
            const bx = startX + bCol * (cardW + gapX);
            drawCr80Card(backSheet.ctx, card.back.finalCanvas, bx, y, cardW, cardH, cardOpts);
          }
        });

        sheets.push(frontSheet.c);
        if (backSheet) sheets.push(backSheet.c);
      }
      return sheets;
    }

    // bulk-a4: pack every individual front/back side up to 2 cols x 5 rows = 10/sheet
    const allSides = [];
    for (const card of expandedCards) {
      allSides.push(card.front.finalCanvas);
      if (card.back) allSides.push(card.back.finalCanvas);
    }
    const cols = 2;
    const rows = 5;
    const perSheet = cols * rows;
    const gapX = 95;
    const gapY = 48;
    const startX = Math.round((a4W - (cardW * cols + gapX)) / 2);
    const startY = 76;

    for (let i = 0; i < allSides.length; i += perSheet) {
      const slice = allSides.slice(i, i + perSheet);
      const { c, ctx } = newA4Sheet();
      slice.forEach((sideCanvas, idx) => {
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        const x = startX + col * (cardW + gapX);
        const y = startY + row * (cardH + gapY);
        drawCr80Card(ctx, sideCanvas, x, y, cardW, cardH, cardOpts);
      });
      sheets.push(c);
    }
    return sheets;
  }

  let cachedSheets = [];

  function updateTopActions() {
    const has = state.cards.length > 0;
    const pgLabel = cachedSheets.length ? ` (${cachedSheets.length} pg${cachedSheets.length > 1 ? 's' : ''})` : '';
    setActions([
      { id: 'idPrint', label: `🖨 Print${pgLabel}`, className: 'btn', disabled: !has, onClick: printSheets },
      { id: 'idSavePdf', label: `⬇ Save PDF${pgLabel}`, className: 'btn btn-success', disabled: !has, onClick: savePdfSheets }
    ]);
  }

  function renderQueue() {
    queueCount.textContent = `ID Cards (${state.cards.length})`;
    btnClear.disabled = state.cards.length === 0;
    btnPairAll.disabled = state.cards.filter((c) => !c.back).length < 2;

    if (!state.cards.length) {
      queueList.innerHTML = '<div class="queue-empty">Add card fronts &amp; backs, or use <b>✂ Split e-Card PDF</b> to auto-cut e-Aadhaar / e-PAN PDFs into CR80 pairs.</div>';
      return;
    }

    queueList.innerHTML = '';
    state.cards.forEach((card, idx) => {
      const el = document.createElement('div');
      el.className = `doc-item ${card.id === state.selectedId ? 'selected' : ''}`;
      el.innerHTML = `
        <img class="doc-thumb" src="${card.front.thumbUrl}" alt="${escapeHtml(card.name)}" style="height:44px; width:64px; object-fit:cover;" />
        <div class="doc-meta">
          <div class="doc-name">${idx + 1}. ${escapeHtml(card.name)}</div>
          <div class="doc-sub">
            <span class="status-chip cropped">${card.back ? 'Front + Back' : 'Front Only'}</span>
            <span>×${card.copies} copy</span>
          </div>
        </div>
        <div style="display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-act="copy" title="Add Copy (+1)">+</button>
          <button type="button" class="btn btn-sm" data-act="back" title="Attach Back Side">${card.back ? '↻Back' : '+Back'}</button>
          <button type="button" class="btn btn-sm" data-act="rot" title="Rotate Front 90°">⟳</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="remove" title="Remove">✕</button>
        </div>
      `;
      el.addEventListener('click', (e) => {
        const actBtn = e.target.closest('button[data-act]');
        if (!actBtn) {
          state.selectedId = card.id;
          renderQueue();
          renderSheetPreview();
          return;
        }
        e.stopPropagation();
        const act = actBtn.dataset.act;
        if (act === 'copy') {
          card.copies = card.copies >= 6 ? 1 : card.copies + 1;
        } else if (act === 'back') {
          backTargetId = card.id;
          backInput.click();
          return;
        } else if (act === 'rot') {
          card.front.warpedCanvas = rotateCanvas(card.front.warpedCanvas, 90);
          refreshSideClarity(card.front);
        } else if (act === 'remove') {
          state.cards = state.cards.filter((x) => x.id !== card.id);
          if (state.selectedId === card.id) state.selectedId = state.cards[0]?.id || null;
        }
        renderQueue();
        renderSheetPreview();
        updateTopActions();
      });
      queueList.appendChild(el);
    });
  }

  function applyZoom() {
    if (state.zoomMode === 'fit') {
      stage.classList.remove('zoom-scroll');
      sheetCanvas.classList.remove('zoom-actual');
      sheetCanvas.style.width = '';
      sheetCanvas.style.height = '';
    } else if (state.zoomMode === 'fill') {
      stage.classList.add('zoom-scroll');
      sheetCanvas.classList.add('zoom-actual');
      const availW = Math.max(160, stage.clientWidth - 32);
      const ratio = sheetCanvas.height / (sheetCanvas.width || 1);
      sheetCanvas.style.width = `${Math.round(availW)}px`;
      sheetCanvas.style.height = `${Math.round(availW * ratio)}px`;
    } else {
      stage.classList.add('zoom-scroll');
      sheetCanvas.classList.add('zoom-actual');
      const s = state.zoomPct / 100;
      sheetCanvas.style.width = `${Math.max(40, Math.round(sheetCanvas.width * s))}px`;
      sheetCanvas.style.height = `${Math.max(40, Math.round(sheetCanvas.height * s))}px`;
    }
  }

  function renderSheetPreview() {
    cachedSheets = composeIdSheets();
    const total = cachedSheets.length;
    const has = total > 0;
    btnExportPngs.disabled = !getSelectedCard();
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
      btnPrevSheet.disabled = true;
      btnNextSheet.disabled = true;
      lblSheet.textContent = 'Sheet 0/0';
      footRight.textContent = '—';
      updateTopActions();
      return;
    }

    placeholder.hidden = true;
    canvasWrap.hidden = false;
    state.activeSheetIdx = Math.max(0, Math.min(total - 1, state.activeSheetIdx));
    btnPrevSheet.disabled = state.activeSheetIdx <= 0;
    btnNextSheet.disabled = state.activeSheetIdx >= total - 1;
    lblSheet.textContent = `Sheet ${state.activeSheetIdx + 1}/${total}`;

    const sheet = cachedSheets[state.activeSheetIdx];
    sheetCanvas.width = sheet.width;
    sheetCanvas.height = sheet.height;
    sheetCanvas.getContext('2d', { alpha: false }).drawImage(sheet, 0, 0);
    applyZoom();

    const preset = CARD_PRESETS[state.settings.cardPreset] || CARD_PRESETS.cr80;
    footLeft.textContent = `${preset.label} · 300 DPI Sheet (${sheet.width}×${sheet.height} px)`;
    footRight.textContent = `${state.cards.length} card${state.cards.length > 1 ? 's' : ''} · ${total} sheet${total > 1 ? 's' : ''}`;
    updateTopActions();
  }

  // Events
  container.querySelector('#btnIdPick').addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  container.querySelector('#btnIdSplitPdf').addEventListener('click', (e) => { e.stopPropagation(); splitInput.click(); });
  container.querySelector('#btnIdSample').addEventListener('click', (e) => { e.stopPropagation(); addSampleIdPair(); });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); addCardFiles(e.dataTransfer.files); });
  fileInput.addEventListener('change', () => { addCardFiles(fileInput.files); fileInput.value = ''; });
  splitInput.addEventListener('change', () => {
    const f = splitInput.files?.[0];
    splitInput.value = '';
    if (f) splitECardFile(f);
  });

  backInput.addEventListener('change', async () => {
    const f = backInput.files?.[0];
    backInput.value = '';
    const card = state.cards.find((x) => x.id === backTargetId);
    backTargetId = null;
    if (!f || !card) return;
    try {
      const pages = await extractFileCanvases(f);
      card.back = await sourceToAutoCroppedSide(pages[0].canvas, pages[0].label);
      renderQueue();
      renderSheetPreview();
      toast('Back side attached to card!');
    } catch (err) {
      toast('Could not attach back side: ' + err.message);
    }
  });

  btnPairAll.addEventListener('click', () => {
    const unpaired = state.cards.filter((c) => !c.back);
    if (unpaired.length < 2) return;
    const merged = [];
    for (const c of state.cards) {
      if (c.back) merged.push(c);
    }
    for (let i = 0; i < unpaired.length; i += 2) {
      const f = unpaired[i];
      const b = unpaired[i + 1];
      if (b) {
        f.back = b.front;
        f.name = `${f.name.replace(/\.[^.]+$/, '')} + Back`;
      }
      merged.push(f);
    }
    state.cards = merged;
    state.selectedId = state.cards[0]?.id || null;
    renderQueue();
    renderSheetPreview();
    toast('Paired cards Front + Back cleanly!');
  });

  btnClear.addEventListener('click', () => {
    state.cards = [];
    state.selectedId = null;
    state.activeSheetIdx = 0;
    renderQueue();
    renderSheetPreview();
  });

  selSheetMode.addEventListener('change', () => {
    state.settings.sheetMode = selSheetMode.value;
    mirrorWrap.hidden = state.settings.sheetMode !== 'duplex-a4';
    renderSheetPreview();
  });
  selCardPreset.addEventListener('change', () => { state.settings.cardPreset = selCardPreset.value; renderSheetPreview(); });
  selEnhance.addEventListener('change', () => {
    state.settings.enhance = selEnhance.value;
    for (const card of state.cards) {
      refreshSideClarity(card.front);
      if (card.back) refreshSideClarity(card.back);
    }
    renderQueue();
    renderSheetPreview();
  });
  chkRounded.addEventListener('change', () => { state.settings.rounded = chkRounded.checked; renderSheetPreview(); });
  chkCutMarks.addEventListener('change', () => {
    state.settings.cutMarks = chkCutMarks.checked;
    state.settings.border = chkCutMarks.checked;
    renderSheetPreview();
  });
  chkMirrorBack.addEventListener('change', () => { state.settings.mirrorDuplexBack = chkMirrorBack.checked; renderSheetPreview(); });

  btnPrevSheet.addEventListener('click', () => { if (state.activeSheetIdx > 0) { state.activeSheetIdx--; renderSheetPreview(); } });
  btnNextSheet.addEventListener('click', () => { if (state.activeSheetIdx < cachedSheets.length - 1) { state.activeSheetIdx++; renderSheetPreview(); } });

  btnZoomFit.addEventListener('click', () => { state.zoomMode = 'fit'; renderSheetPreview(); });
  btnZoomFill.addEventListener('click', () => { state.zoomMode = 'fill'; renderSheetPreview(); });
  const applyCustomZoom = () => {
    state.zoomMode = 'percent';
    state.zoomPct = Math.max(25, Math.min(500, Math.round(Number(inpZoomPct.value) || 100)));
    renderSheetPreview();
  };
  inpZoomPct.addEventListener('change', applyCustomZoom);
  inpZoomPct.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCustomZoom(); inpZoomPct.blur(); } });
  btnZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = [...steps].reverse().find((s) => s < cur) ?? steps[0];
    renderSheetPreview();
  });
  btnZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = steps.find((s) => s > cur) ?? steps[steps.length - 1];
    renderSheetPreview();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnZoomIn.click(); else btnZoomOut.click();
  }, { passive: false });

  btnExportPngs.addEventListener('click', () => {
    const card = getSelectedCard();
    if (!card) return;
    const preset = CARD_PRESETS[state.settings.cardPreset] || CARD_PRESETS.cr80;
    const cw = Math.round(preset.wMm * MM_TO_PX);
    const ch = Math.round(preset.hMm * MM_TO_PX);
    const exportSide = (side, suffix) => {
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      drawCr80Card(c.getContext('2d', { alpha: false }), side.finalCanvas, 0, 0, cw, ch, {
        rounded: state.settings.rounded, border: false, cutMarks: false
      });
      c.toBlob((blob) => {
        if (!blob) return;
        const u = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = u;
        a.download = `${card.name.replace(/\.[^.]+$/, '')}-${suffix}-CR80.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(u), 3000);
      }, 'image/png');
    };
    exportSide(card.front, 'front');
    if (card.back) setTimeout(() => exportSide(card.back, 'back'), 220);
    toast('Exported crisp 300 DPI CR80 card PNG(s).');
  });

  async function printSheets() {
    if (!cachedSheets.length) return;
    try {
      toast('Preparing CR80 ID print sheet…');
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
        jpegs.push({
          w: c.width,
          h: c.height,
          pageW: pxToPt(c.width),
          pageH: pxToPt(c.height),
          bytes
        });
      }
      const pdfBlob = buildFittedPdfFromJpegPages(jpegs);
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CyberCafe-ID-Cards-${state.settings.sheetMode}-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Saved ${cachedSheets.length}-sheet CR80 ID PDF cleanly!`);
    } catch (err) {
      toast('PDF export failed: ' + err.message);
    }
  }

  updateTopActions();
}

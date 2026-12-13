import {
  fullQuad,
  orderQuad,
  analyzeDocument,
  analyzeDocumentSmart,
  preloadNeuralDetector,
  extractQuadFeaturesForSource,
  perspectiveWarp,
  imageToCanvas,
  rotateCanvas,
  rotateQuad90CW,
  enhanceDocument
} from '../core/doc-scanner.js';
import {
  FEATURE_NAMES,
  initCropAi,
  getAiStats,
  getPreferredFilter,
  recordFilterPreference,
  getPreferredLayout,
  recordLayoutPreference,
  getPreferredSharpness,
  recordSharpnessPreference,
  recordCropFeedback,
  distillFromNeuralTeacher,
  retrainFromHistory,
  verifyAiSelfTest,
  exportAiModelJson,
  importAiModelJson,
  resetAiModel
} from '../core/crop-ai-learner.js';
import { composeSheets, buildPdfBlob, estimateSheetCount, printCanvasSheets } from '../core/pdf-builder.js';
import { ensurePdfJs } from '../core/pdf-loader.js';

const CORNER_RADIUS = 10;
const EDGE_RADIUS = 7;

export function mountAutoCrop(container, { setActions, toast }) {
  const state = {
    items: [],
    selectedId: null,
    selectedSide: 'front', // 'front' | 'back'
    editingCorners: true,
    comparingOriginal: false,
    zoomMode: 'fit', // 'fit' | 'fill' | 'percent'
    zoomPct: 100,
    drag: null, // { type: 'corner'|'edge'|'move', idx: number, startX, startY, origQuad }
    nextId: 1,
    settings: {
      page: 'a4',
      orientation: 'portrait',
      margin: 'normal',
      layout: getPreferredLayout()
    }
  };

  let backTargetId = null;

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left">
        <div class="dropzone" id="dropzone" tabindex="0" role="button" aria-label="Add photos or PDF documents">
          <strong>+ Drop Photos or PDFs Here or Click to Browse</strong>
          <span>Supports JPG, PNG, WEBP, BMP &amp; PDF — CamScanner enhance + batch PDF</span>
          <div style="margin-top:10px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnPickFiles">Choose Photos / PDF</button>
            <button type="button" class="btn btn-sm" id="btnLoadSample">Try Sample Doc</button>
          </div>
          <input type="file" id="fileInput" accept="image/*,.pdf,application/pdf" multiple hidden />
          <input type="file" id="backFileInput" accept="image/*" hidden />
        </div>

        <div class="card settings-bar">
          <div class="field">
            <label for="optPage">Page Size</label>
            <select id="optPage">
              <option value="a4" selected>A4 (210 × 297 mm)</option>
              <option value="letter">Letter</option>
              <option value="legal">Legal</option>
            </select>
          </div>
          <div class="field">
            <label for="optOrient">Orientation</label>
            <select id="optOrient">
              <option value="portrait" selected>Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
          </div>
          <div class="field">
            <label for="optMargin">Margin</label>
            <select id="optMargin">
              <option value="normal" selected>Normal (12 mm)</option>
              <option value="narrow">Narrow (6 mm)</option>
              <option value="wide">Wide (20 mm)</option>
              <option value="none">None (0 mm)</option>
            </select>
          </div>
          <div class="field">
            <label for="optLayout">Default Layout</label>
            <select id="optLayout">
              <option value="auto" selected>Auto (1/pg or 2-side)</option>
              <option value="full">Full Page</option>
              <option value="half">Half Page (2 per sheet)</option>
              <option value="idcard">ID Card (85.6 × 54 mm, multi/sheet)</option>
            </select>
          </div>
        </div>

        <div class="card queue-panel">
          <div class="queue-header">
            <strong id="queueCount">Documents (0)</strong>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-sm" id="btnFixAll" disabled>Fix All</button>
              <button type="button" class="btn btn-sm btn-danger" id="btnClearAll" disabled>Clear</button>
            </div>
          </div>
          <div class="queue-list" id="queueList">
            <div class="queue-empty">Add camera photos or ID cards to auto-crop, straighten, and combine into one PDF.</div>
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <div class="mode-tabs" id="sideTabs" hidden>
              <button type="button" class="mode-tab active" data-side="front">Front</button>
              <button type="button" class="mode-tab" data-side="back">Back</button>
            </div>
            <button type="button" class="btn btn-sm" id="btnToggleView" disabled>Preview Result</button>
            <button type="button" class="btn btn-sm" id="btnAutoDetect" disabled>Auto Detect</button>
            <button type="button" class="btn btn-sm" id="btnResetQuad" disabled>Full Frame</button>
            <button type="button" class="btn btn-sm" id="btnRotate" disabled>Rotate 90°</button>
            <button type="button" class="btn btn-sm" id="btnCompareOrig" disabled title="Toggle comparison between raw unenhanced crop and CamScan result">Compare Orig</button>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Zoom Controls">
              <button type="button" class="btn btn-sm active" id="acZoomFit" disabled title="Fit Whole Page">Fit</button>
              <button type="button" class="btn btn-sm" id="acZoomFill" disabled title="Fill Stage Width">Fill</button>
              <button type="button" class="btn btn-sm" id="acZoomOut" disabled title="Zoom Out">−</button>
              <label class="zoom-input-wrap" title="Type custom zoom % (25–500) or pick a preset">
                <input type="number" id="acZoomPct" class="zoom-input" min="25" max="500" step="5" value="100" list="zoomPresetsAc" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsAc">
                <option value="50"></option>
                <option value="75"></option>
                <option value="100"></option>
                <option value="125"></option>
                <option value="150"></option>
                <option value="200"></option>
                <option value="300"></option>
                <option value="400"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="acZoomIn" disabled title="Zoom In">+</button>
            </div>
            <button type="button" class="btn btn-sm btn-primary" id="btnApplyCrop" disabled>Apply Crop &amp; Deskew</button>
          </div>
        </div>

        <div class="editor-stage" id="editorStage">
          <div class="stage-placeholder" id="stagePlaceholder">
            <strong>No Document Selected</strong>
            <p>Drop images on the left or click <b>Try Sample Doc</b> to test automatic edge detection and perspective correction.</p>
          </div>
          <div class="crop-canvas-wrap" id="canvasWrap" hidden>
            <canvas id="cropCanvas"></canvas>
            <canvas id="loupeCanvas" width="124" height="124"></canvas>
          </div>
        </div>

        <div class="editor-controls">
          <div class="mode-tabs" id="filterTabs">
            <button type="button" class="mode-tab" data-filter="original">Original</button>
            <button type="button" class="mode-tab" data-filter="lighten">Lighten</button>
            <button type="button" class="mode-tab active" data-filter="magic">Magic Color</button>
            <button type="button" class="mode-tab" data-filter="grayscale">Grayscale</button>
            <button type="button" class="mode-tab" data-filter="bw">B&amp;W Scan</button>
          </div>

          <div class="slider-row">
            <label class="slider-item">
              Bright <input type="range" id="rngBright" min="-40" max="40" value="0" disabled />
            </label>
            <label class="slider-item">
              Contrast <input type="range" id="rngContrast" min="-40" max="40" value="0" disabled />
            </label>
            <label class="slider-item">
              Sharp <input type="range" id="rngSharp" min="0" max="100" value="65" disabled />
            </label>
            <label class="slider-item">
              Layout
              <select id="optItemLayout" disabled style="padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
                <option value="inherit">Global</option>
                <option value="auto">Auto</option>
                <option value="full">Full Page</option>
                <option value="half">Half Page</option>
                <option value="idcard">ID Card</option>
              </select>
            </label>
            <button type="button" class="btn btn-sm" id="btnApplyFilterAll" disabled title="Apply active scan preset and sliders to every document">Apply to All</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const updateTopActions = () => {
    const hasItems = state.items.length > 0;
    const ai = getAiStats();
    const sheetCount = hasItems
      ? estimateSheetCount(
          state.items.map((item) => ({
            frontCanvas: item.front.finalCanvas || item.front.sourceCanvas,
            backCanvas: item.back?.finalCanvas || item.back?.sourceCanvas || null,
            layout: item.layout
          })),
          state.settings
        )
      : 0;
    const pgLabel = sheetCount ? ` (${sheetCount} pg${sheetCount > 1 ? 's' : ''})` : '';
    setActions([
      {
        id: 'act-ai',
        label: `🧠 AI (${ai.totalReviewed} · ${ai.accuracy}%)`,
        className: 'btn',
        disabled: false,
        onClick: openAiModal
      },
      {
        id: 'act-preview',
        label: `👁 Preview${pgLabel}`,
        className: 'btn',
        disabled: !hasItems,
        onClick: openPreviewModal
      },
      {
        id: 'act-print',
        label: '🖨 Print',
        className: 'btn',
        disabled: !hasItems,
        onClick: printAll
      },
      {
        id: 'act-save-pdf',
        label: `⬇ Save PDF${pgLabel}`,
        className: 'btn btn-success',
        disabled: !hasItems,
        onClick: saveAllPdf
      }
    ]);
  };

  const dropzone = container.querySelector('#dropzone');
  const fileInput = container.querySelector('#fileInput');
  const backFileInput = container.querySelector('#backFileInput');
  const queueList = container.querySelector('#queueList');
  const queueCount = container.querySelector('#queueCount');
  const btnFixAll = container.querySelector('#btnFixAll');
  const btnClearAll = container.querySelector('#btnClearAll');
  const stagePlaceholder = container.querySelector('#stagePlaceholder');
  const canvasWrap = container.querySelector('#canvasWrap');
  const cropCanvas = container.querySelector('#cropCanvas');
  const loupeCanvas = container.querySelector('#loupeCanvas');
  const sideTabs = container.querySelector('#sideTabs');
  const btnToggleView = container.querySelector('#btnToggleView');
  const btnAutoDetect = container.querySelector('#btnAutoDetect');
  const btnResetQuad = container.querySelector('#btnResetQuad');
  const btnRotate = container.querySelector('#btnRotate');
  const btnCompareOrig = container.querySelector('#btnCompareOrig');
  const btnApplyCrop = container.querySelector('#btnApplyCrop');
  const acZoomFit = container.querySelector('#acZoomFit');
  const acZoomFill = container.querySelector('#acZoomFill');
  const acZoomOut = container.querySelector('#acZoomOut');
  const acZoomPct = container.querySelector('#acZoomPct');
  const acZoomIn = container.querySelector('#acZoomIn');
  const editorStage = container.querySelector('#editorStage');
  const filterTabs = container.querySelector('#filterTabs');
  const rngBright = container.querySelector('#rngBright');
  const rngContrast = container.querySelector('#rngContrast');
  const rngSharp = container.querySelector('#rngSharp');
  const optItemLayout = container.querySelector('#optItemLayout');
  const btnApplyFilterAll = container.querySelector('#btnApplyFilterAll');

  function getSelectedItem() {
    return state.items.find((it) => it.id === state.selectedId) || null;
  }

  function getActiveSide(item) {
    if (!item) return null;
    if (state.selectedSide === 'back' && item.back) return item.back;
    return item.front;
  }

  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not decode image file.'));
      };
      img.src = url;
    });
  }

  async function makeSideRecord(sourceOrImg, name) {
    const sourceCanvas = sourceOrImg instanceof HTMLCanvasElement
      ? sourceOrImg
      : imageToCanvas(sourceOrImg);
    const analysis = await analyzeDocumentSmart(sourceCanvas);
    return {
      name,
      sourceCanvas,
      quad: analysis.quad,
      autoQuad: analysis.quad.map((p) => ({ x: p.x, y: p.y })),
      autoFeatures: analysis.features,
      detectorUsed: analysis.detectorUsed || 'Heuristic AI',
      mlConfidence: analysis.mlConfidence ?? null,
      learnedSubmitted: false,
      quadDirty: false,
      filter: getPreferredFilter(),
      brightness: 0,
      contrast: 0,
      sharpness: getPreferredSharpness(),
      cropped: false,
      warpedCanvas: null,
      finalCanvas: null,
      thumbUrl: ''
    };
  }

  async function learnFromSide(side, quiet = false) {
    if (!side || !side.autoQuad) return;
    const finalFeatures = extractQuadFeaturesForSource(side.sourceCanvas, side.quad);
    const res = await recordCropFeedback({
      autoQuad: side.autoQuad,
      finalQuad: side.quad,
      autoFeatures: side.autoFeatures,
      finalFeatures,
      filename: side.name
    });
    side.learnedSubmitted = true;
    side.autoQuad = side.quad.map((p) => ({ x: p.x, y: p.y }));
    side.autoFeatures = finalFeatures;
    updateTopActions();
    if (res.wasCorrected && !quiet) {
      toast(`🧠 AI learned from your adjustment! (${res.stats.totalCorrected} fixes saved)`);
    }
  }

  function updateThumbnail(side) {
    const t = document.createElement('canvas');
    const s = Math.min(1, 140 / Math.max(side.finalCanvas.width, side.finalCanvas.height));
    t.width = Math.max(1, Math.round(side.finalCanvas.width * s));
    t.height = Math.max(1, Math.round(side.finalCanvas.height * s));
    t.getContext('2d').drawImage(side.finalCanvas, 0, 0, t.width, t.height);
    side.thumbUrl = t.toDataURL('image/jpeg', 0.78);
  }

  function processSide(side) {
    side.quad = orderQuad(side.quad);
    side.warpedCanvas = perspectiveWarp(side.sourceCanvas, side.quad, 2000);
    side.finalCanvas = enhanceDocument(
      side.warpedCanvas,
      side.filter,
      side.brightness,
      side.contrast,
      side.sharpness ?? 65
    );
    side.cropped = true;
    side.quadDirty = false;
    updateThumbnail(side);
  }

  function commitPendingEdits() {
    for (const item of state.items) {
      if (item.front.quadDirty || !item.front.finalCanvas) {
        const wasDirty = item.front.quadDirty;
        processSide(item.front);
        if (wasDirty) learnFromSide(item.front, true);
      }
      if (item.back && (item.back.quadDirty || !item.back.finalCanvas)) {
        const wasDirty = item.back.quadDirty;
        processSide(item.back);
        if (wasDirty) learnFromSide(item.back, true);
      }
    }
  }

  function reEnhanceSide(side) {
    if (side.quadDirty || !side.warpedCanvas) {
      processSide(side);
      return;
    }
    side.finalCanvas = enhanceDocument(
      side.warpedCanvas,
      side.filter,
      side.brightness,
      side.contrast,
      side.sharpness ?? 65
    );
    updateThumbnail(side);
  }

  function pushProcessedFrontSide(front, displayName) {
    processSide(front);
    const item = {
      id: state.nextId++,
      name: displayName,
      layout: 'inherit',
      front,
      back: null
    };
    state.items.push(item);
    if (!state.selectedId) {
      state.selectedId = item.id;
      state.selectedSide = 'front';
      state.editingCorners = false;
    }
  }

  async function importPdfPages(file) {
    const lib = await ensurePdfJs();
    if (!lib) {
      throw new Error('Could not load PDF renderer (check connection).');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const doc = await lib.getDocument({ data: bytes }).promise;
    const baseName = file.name.replace(/\.pdf$/i, '');
    let count = 0;

    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.max(1.2, Math.min(2.2, 2200 / Math.max(vp1.width, vp1.height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const label = doc.numPages > 1 ? `${baseName} (p${pageNum})` : baseName;
      const front = await makeSideRecord(canvas, label);
      pushProcessedFrontSide(front, label);
      count++;
    }
    return count;
  }

  async function addInputFiles(fileList) {
    const files = Array.from(fileList || []).filter(
      (f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
    );
    if (!files.length) {
      toast('Please choose valid image files (JPG, PNG, WEBP, BMP) or PDF files.');
      return;
    }
    let addedCount = 0;
    let neuralCount = 0;
    for (const file of files) {
      try {
        if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
          toast(`Extracting pages from ${file.name}…`);
          addedCount += await importPdfPages(file);
        } else {
          const img = await loadImageFromBlob(file);
          const front = await makeSideRecord(img, file.name);
          if (front.detectorUsed?.startsWith('DocCornerNet')) neuralCount++;
          pushProcessedFrontSide(front, file.name);
          addedCount++;
        }
      } catch (err) {
        toast(`Skipped ${file.name}: ${err.message}`);
      }
    }
    renderQueue();
    renderEditor();
    updateTopActions();
    if (addedCount > 0) {
      const tag = neuralCount > 0 ? 'DocCornerNet ML + CamScan' : 'AI auto-crop & CamScan';
      toast(`Added ${addedCount} page${addedCount > 1 ? 's' : ''} with ${tag}.`);
    }
  }

  async function addSampleDocument() {
    const c = document.createElement('canvas');
    c.width = 1000;
    c.height = 1300;
    const ctx = c.getContext('2d');

    const bg = ctx.createLinearGradient(0, 0, 1000, 1300);
    bg.addColorStop(0, '#1e293b');
    bg.addColorStop(1, '#334155');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1000, 1300);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(140, 110);
    ctx.lineTo(890, 175);
    ctx.lineTo(835, 1165);
    ctx.lineTo(95, 1110);
    ctx.closePath();
    ctx.fillStyle = '#f8fafc';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 24;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(150, 140);
    ctx.rotate(0.055);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('APPLICATION RECEIPT — DEMO', 60, 110);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(60, 132, 560, 4);
    ctx.fillStyle = '#334155';
    ctx.font = '24px sans-serif';
    const lines = [
      'Applicant Name : Rajesh Kumar Mahato',
      'Application ID : JH-CCS-2026-08421',
      'Service Type   : Income & Residence Certificate',
      'Date           : 11 Dec 2026',
      'Status         : Verified & Ready for Print',
      '',
      'Note: Drag any of the 4 corners or 4 side',
      'handles in Edit Corners mode, or drag inside',
      'the box to move the crop area.'
    ];
    lines.forEach((line, idx) => {
      ctx.fillText(line, 60, 210 + idx * 54);
    });
    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 4;
    ctx.strokeRect(430, 740, 210, 86);
    ctx.fillStyle = '#16a34a';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('APPROVED', 462, 792);
    ctx.restore();

    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
    const file = new File([blob], 'sample-skewed-receipt.jpg', { type: 'image/jpeg' });
    await addInputFiles([file]);
  }

  function renderQueue() {
    queueCount.textContent = `Documents (${state.items.length})`;
    btnFixAll.disabled = state.items.length === 0;
    btnClearAll.disabled = state.items.length === 0;

    if (!state.items.length) {
      queueList.innerHTML = '<div class="queue-empty">Add camera photos or ID cards to auto-crop, straighten, and combine into one PDF.</div>';
      return;
    }

    queueList.innerHTML = '';
    state.items.forEach((item, idx) => {
      const el = document.createElement('div');
      el.className = `doc-item ${item.id === state.selectedId ? 'selected' : ''}`;
      el.innerHTML = `
        <img class="doc-thumb" src="${item.front.thumbUrl}" alt="${escapeHtml(item.name)}" />
        <div class="doc-meta">
          <div class="doc-name">${idx + 1}. ${escapeHtml(item.name)}</div>
          <div class="doc-sub">
            <span class="status-chip ${item.front.cropped ? 'cropped' : 'raw'}">
              ${item.front.cropped ? 'Cropped' : 'Needs Crop'}
            </span>
            <span>${item.back ? 'Front + Back' : '1 side'}</span>
          </div>
        </div>
        <div class="doc-actions">
          <button type="button" class="btn btn-sm" data-act="back" title="Attach or replace Back Side">
            ${item.back ? '↻ Back' : '+ Back'}
          </button>
          <button type="button" class="btn btn-sm btn-danger" data-act="remove" title="Remove">✕</button>
        </div>
      `;

      el.addEventListener('click', (e) => {
        const actBtn = e.target.closest('button[data-act]');
        if (actBtn) {
          e.stopPropagation();
          const act = actBtn.dataset.act;
          if (act === 'remove') {
            state.items = state.items.filter((x) => x.id !== item.id);
            if (state.selectedId === item.id) {
              state.selectedId = state.items[0]?.id || null;
              state.selectedSide = 'front';
            }
            renderQueue();
            renderEditor();
            updateTopActions();
          } else if (act === 'back') {
            backTargetId = item.id;
            backFileInput.click();
          }
          return;
        }
        commitPendingEdits();
        state.selectedId = item.id;
        state.selectedSide = 'front';
        state.comparingOriginal = false;
        renderQueue();
        renderEditor();
      });

      queueList.appendChild(el);
    });
  }

  function renderEditor() {
    const item = getSelectedItem();
    const side = getActiveSide(item);
    const has = !!side;

    btnToggleView.disabled = !has;
    btnAutoDetect.disabled = !has;
    btnResetQuad.disabled = !has;
    btnRotate.disabled = !has;
    btnCompareOrig.disabled = !has;
    btnApplyCrop.disabled = !has;
    acZoomFit.disabled = !has;
    acZoomFill.disabled = !has;
    acZoomOut.disabled = !has;
    acZoomPct.disabled = !has;
    acZoomIn.disabled = !has;
    acZoomFit.classList.toggle('active', state.zoomMode === 'fit');
    acZoomFill.classList.toggle('active', state.zoomMode === 'fill');
    acZoomPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    acZoomPct.value = String(state.zoomPct);
    rngBright.disabled = !has;
    rngContrast.disabled = !has;
    rngSharp.disabled = !has;
    optItemLayout.disabled = !has;
    btnApplyFilterAll.disabled = !has || state.items.length < 1;

    if (!item || !side) {
      state.comparingOriginal = false;
      btnCompareOrig.classList.remove('active');
      stagePlaceholder.hidden = false;
      canvasWrap.hidden = true;
      sideTabs.hidden = true;
      return;
    }

    stagePlaceholder.hidden = true;
    canvasWrap.hidden = false;
    sideTabs.hidden = !item.back;

    sideTabs.querySelectorAll('.mode-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.side === state.selectedSide);
    });

    if (state.editingCorners) state.comparingOriginal = false;
    btnCompareOrig.classList.toggle('active', !state.editingCorners && state.comparingOriginal);
    btnCompareOrig.textContent = (!state.editingCorners && state.comparingOriginal) ? '👁 Showing Raw' : 'Compare Orig';
    btnToggleView.textContent = state.editingCorners ? 'Preview Result' : 'Edit Corners';
    btnApplyCrop.hidden = !state.editingCorners;

    const activeFilter = side.filter === 'scan' ? 'magic' : side.filter;
    filterTabs.querySelectorAll('.mode-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.filter === activeFilter);
    });
    rngBright.value = String(side.brightness ?? 0);
    rngContrast.value = String(side.contrast ?? 0);
    rngSharp.value = String(side.sharpness ?? 65);
    optItemLayout.value = item.layout || 'inherit';

    cropCanvas.style.cursor = state.editingCorners ? 'crosshair' : 'default';
    drawStageCanvas(side);
  }

  function getEdgeMidpoints(pts) {
    return [
      { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }, // top
      { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 }, // right
      { x: (pts[2].x + pts[3].x) / 2, y: (pts[2].y + pts[3].y) / 2 }, // bottom
      { x: (pts[3].x + pts[0].x) / 2, y: (pts[3].y + pts[0].y) / 2 }  // left
    ];
  }

  function applyStageZoom() {
    if (state.zoomMode === 'fit') {
      editorStage.classList.remove('zoom-scroll');
      cropCanvas.classList.remove('zoom-actual');
      cropCanvas.style.width = '';
      cropCanvas.style.height = '';
    } else if (state.zoomMode === 'fill') {
      editorStage.classList.add('zoom-scroll');
      cropCanvas.classList.add('zoom-actual');
      const availW = Math.max(160, editorStage.clientWidth - 32);
      const ratio = cropCanvas.height / (cropCanvas.width || 1);
      cropCanvas.style.width = `${Math.round(availW)}px`;
      cropCanvas.style.height = `${Math.round(availW * ratio)}px`;
    } else {
      editorStage.classList.add('zoom-scroll');
      cropCanvas.classList.add('zoom-actual');
      const s = state.zoomPct / 100;
      cropCanvas.style.width = `${Math.max(40, Math.round(cropCanvas.width * s))}px`;
      cropCanvas.style.height = `${Math.max(40, Math.round(cropCanvas.height * s))}px`;
    }
  }

  function drawStageCanvas(side) {
    const ctx = cropCanvas.getContext('2d');
    if (!state.editingCorners && side.finalCanvas) {
      const displayCanvas = (state.comparingOriginal && side.warpedCanvas) ? side.warpedCanvas : side.finalCanvas;
      cropCanvas.width = displayCanvas.width;
      cropCanvas.height = displayCanvas.height;
      ctx.drawImage(displayCanvas, 0, 0);
      applyStageZoom();
      return;
    }

    const src = side.sourceCanvas;
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(src.width, src.height));
    const w = Math.round(src.width * scale);
    const h = Math.round(src.height * scale);
    cropCanvas.width = w;
    cropCanvas.height = h;
    ctx.drawImage(src, 0, 0, w, h);
    applyStageZoom();

    const pts = side.quad.map((p) => ({ x: p.x * w, y: p.y * h }));
    const mids = getEdgeMidpoints(pts);

    // Dim outside area
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    // Polygon outline
    ctx.save();
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath();
    ctx.stroke();

    // Edge midpoint handles
    mids.forEach((m, idx) => {
      const active = state.drag && state.drag.type === 'edge' && state.drag.idx === idx;
      ctx.beginPath();
      ctx.arc(m.x, m.y, EDGE_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#10b981' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#2563eb';
      ctx.stroke();
    });

    // Corner handles
    pts.forEach((p, idx) => {
      const active = state.drag && state.drag.type === 'corner' && state.drag.idx === idx;
      ctx.beginPath();
      ctx.arc(p.x, p.y, CORNER_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#10b981' : '#2563eb';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawLoupe(side, normX, normY) {
    loupeCanvas.style.display = 'block';
    const lCtx = loupeCanvas.getContext('2d');
    const lw = loupeCanvas.width;
    const lh = loupeCanvas.height;
    const srcW = side.sourceCanvas.width;
    const srcH = side.sourceCanvas.height;
    const sx = normX * srcW;
    const sy = normY * srcH;
    const box = Math.min(srcW, srcH) * 0.14;

    lCtx.fillStyle = '#000';
    lCtx.fillRect(0, 0, lw, lh);
    lCtx.drawImage(side.sourceCanvas, sx - box / 2, sy - box / 2, box, box, 0, 0, lw, lh);

    lCtx.strokeStyle = '#3b82f6';
    lCtx.lineWidth = 1.5;
    lCtx.beginPath();
    lCtx.moveTo(lw / 2, 0);
    lCtx.lineTo(lw / 2, lh);
    lCtx.moveTo(0, lh / 2);
    lCtx.lineTo(lw, lh / 2);
    lCtx.stroke();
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

  function getCanvasNormPos(evt) {
    const rect = cropCanvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height));
    return { x, y, rect };
  }

  function hitTest(x, y, rect, quad) {
    // 1. Corners
    let bestCorner = -1;
    let bestDist = Infinity;
    quad.forEach((p, idx) => {
      const d = Math.hypot((p.x - x) * rect.width, (p.y - y) * rect.height);
      if (d < 28 && d < bestDist) {
        bestDist = d;
        bestCorner = idx;
      }
    });
    if (bestCorner >= 0) return { type: 'corner', idx: bestCorner };

    // 2. Edge midpoints
    const mids = getEdgeMidpoints(quad);
    let bestEdge = -1;
    bestDist = Infinity;
    mids.forEach((m, idx) => {
      const d = Math.hypot((m.x - x) * rect.width, (m.y - y) * rect.height);
      if (d < 24 && d < bestDist) {
        bestDist = d;
        bestEdge = idx;
      }
    });
    if (bestEdge >= 0) return { type: 'edge', idx: bestEdge };

    // 3. Inside polygon -> move whole box
    if (pointInQuad(x, y, quad)) return { type: 'move', idx: 0 };
    return null;
  }

  cropCanvas.addEventListener('pointerdown', (e) => {
    const side = getActiveSide(getSelectedItem());
    if (!side || !state.editingCorners) return;
    const { x, y, rect } = getCanvasNormPos(e);
    const hit = hitTest(x, y, rect, side.quad);
    if (!hit) return;

    state.drag = {
      type: hit.type,
      idx: hit.idx,
      startX: x,
      startY: y,
      origQuad: side.quad.map((p) => ({ x: p.x, y: p.y }))
    };
    cropCanvas.setPointerCapture(e.pointerId);
    drawStageCanvas(side);
    if (hit.type === 'corner') {
      drawLoupe(side, side.quad[hit.idx].x, side.quad[hit.idx].y);
    } else if (hit.type === 'edge') {
      const mids = getEdgeMidpoints(side.quad);
      drawLoupe(side, mids[hit.idx].x, mids[hit.idx].y);
    }
  });

  cropCanvas.addEventListener('pointermove', (e) => {
    const side = getActiveSide(getSelectedItem());
    if (!side || !state.editingCorners) return;
    const { x, y, rect } = getCanvasNormPos(e);

    if (!state.drag) {
      const hit = hitTest(x, y, rect, side.quad);
      cropCanvas.style.cursor = !hit ? 'crosshair' : hit.type === 'move' ? 'move' : 'grab';
      return;
    }

    const dx = x - state.drag.startX;
    const dy = y - state.drag.startY;
    const oq = state.drag.origQuad;
    const clamp = (v) => Math.max(0, Math.min(1, v));

    if (state.drag.type === 'corner') {
      side.quad[state.drag.idx] = { x: clamp(oq[state.drag.idx].x + dx), y: clamp(oq[state.drag.idx].y + dy) };
      drawLoupe(side, side.quad[state.drag.idx].x, side.quad[state.drag.idx].y);
    } else if (state.drag.type === 'edge') {
      const i1 = state.drag.idx;
      const i2 = (state.drag.idx + 1) % 4;
      side.quad[i1] = { x: clamp(oq[i1].x + dx), y: clamp(oq[i1].y + dy) };
      side.quad[i2] = { x: clamp(oq[i2].x + dx), y: clamp(oq[i2].y + dy) };
      const mids = getEdgeMidpoints(side.quad);
      drawLoupe(side, mids[state.drag.idx].x, mids[state.drag.idx].y);
    } else if (state.drag.type === 'move') {
      const minX = Math.min(...oq.map((p) => p.x));
      const maxX = Math.max(...oq.map((p) => p.x));
      const minY = Math.min(...oq.map((p) => p.y));
      const maxY = Math.max(...oq.map((p) => p.y));
      const sdx = Math.max(-minX, Math.min(1 - maxX, dx));
      const sdy = Math.max(-minY, Math.min(1 - maxY, dy));
      side.quad = oq.map((p) => ({ x: p.x + sdx, y: p.y + sdy }));
    }

    side.quadDirty = true;
    drawStageCanvas(side);
  });

  const endDrag = () => {
    if (!state.drag) return;
    state.drag = null;
    loupeCanvas.style.display = 'none';
    const side = getActiveSide(getSelectedItem());
    if (side) {
      side.quad = orderQuad(side.quad);
      drawStageCanvas(side);
    }
  };
  cropCanvas.addEventListener('pointerup', endDrag);
  cropCanvas.addEventListener('pointercancel', endDrag);

  // Events
  container.querySelector('#btnPickFiles').addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  container.querySelector('#btnLoadSample').addEventListener('click', (e) => {
    e.stopPropagation();
    addSampleDocument();
  });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    addInputFiles(e.dataTransfer.files);
  });
  fileInput.addEventListener('change', () => {
    addInputFiles(fileInput.files);
    fileInput.value = '';
  });
  backFileInput.addEventListener('change', async () => {
    const file = backFileInput.files?.[0];
    backFileInput.value = '';
    if (!file || !backTargetId) return;
    const target = state.items.find((x) => x.id === backTargetId);
    backTargetId = null;
    if (!target) return;
    try {
      const img = await loadImageFromBlob(file);
      target.back = await makeSideRecord(img, file.name);
      processSide(target.back);
      state.selectedId = target.id;
      state.selectedSide = 'back';
      state.editingCorners = false;
      renderQueue();
      renderEditor();
      updateTopActions();
      toast('Back side attached and auto-cropped.');
    } catch (err) {
      toast('Could not attach back side: ' + err.message);
    }
  });

  container.querySelector('#optPage').addEventListener('change', (e) => { state.settings.page = e.target.value; updateTopActions(); });
  container.querySelector('#optOrient').addEventListener('change', (e) => { state.settings.orientation = e.target.value; updateTopActions(); });
  container.querySelector('#optMargin').addEventListener('change', (e) => { state.settings.margin = e.target.value; updateTopActions(); });
  const optLayoutEl = container.querySelector('#optLayout');
  optLayoutEl.value = state.settings.layout;
  optLayoutEl.addEventListener('change', (e) => {
    state.settings.layout = e.target.value;
    recordLayoutPreference(e.target.value);
    updateTopActions();
    const labelMap = {
      auto: 'Auto (1 per page or Front+Back pair)',
      full: 'Full Page',
      half: 'Half Page (2 per sheet)',
      idcard: 'ID Card (85.6 × 54 mm — packed multiple per sheet)'
    };
    toast(`Default layout: ${labelMap[e.target.value] || e.target.value}`);
  });

  btnFixAll.addEventListener('click', async () => {
    toast('Running hybrid DocCornerNet ML + Shop AI on all docs…');
    for (const item of state.items) {
      const a1 = await analyzeDocumentSmart(item.front.sourceCanvas);
      item.front.quad = a1.quad;
      item.front.autoQuad = a1.quad.map((p) => ({ x: p.x, y: p.y }));
      item.front.autoFeatures = a1.features;
      item.front.detectorUsed = a1.detectorUsed;
      processSide(item.front);
      if (item.back) {
        const a2 = await analyzeDocumentSmart(item.back.sourceCanvas);
        item.back.quad = a2.quad;
        item.back.autoQuad = a2.quad.map((p) => ({ x: p.x, y: p.y }));
        item.back.autoFeatures = a2.features;
        item.back.detectorUsed = a2.detectorUsed;
        processSide(item.back);
      }
    }
    state.editingCorners = false;
    renderQueue();
    renderEditor();
    updateTopActions();
    toast('All documents auto-cropped with DocCornerNet ML + learned AI.');
  });

  btnClearAll.addEventListener('click', () => {
    state.items = [];
    state.selectedId = null;
    renderQueue();
    renderEditor();
    updateTopActions();
  });

  sideTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-tab[data-side]');
    if (!btn) return;
    commitPendingEdits();
    state.selectedSide = btn.dataset.side;
    renderEditor();
  });

  btnToggleView.addEventListener('click', () => {
    const side = getActiveSide(getSelectedItem());
    if (state.editingCorners && side && side.quadDirty) {
      processSide(side);
      learnFromSide(side);
      renderQueue();
    }
    state.editingCorners = !state.editingCorners;
    renderEditor();
  });

  btnAutoDetect.addEventListener('click', async () => {
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    const analysis = await analyzeDocumentSmart(side.sourceCanvas);
    side.quad = analysis.quad;
    side.autoQuad = analysis.quad.map((p) => ({ x: p.x, y: p.y }));
    side.autoFeatures = analysis.features;
    side.detectorUsed = analysis.detectorUsed;
    side.quadDirty = true;
    state.editingCorners = true;
    renderEditor();
    toast(`${analysis.detectorUsed || 'AI'} detected edges (${analysis.candidatesCount} candidates).`);
  });

  btnResetQuad.addEventListener('click', () => {
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    side.quad = fullQuad();
    side.quadDirty = true;
    state.editingCorners = true;
    renderEditor();
  });

  btnRotate.addEventListener('click', () => {
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    side.sourceCanvas = rotateCanvas(side.sourceCanvas, 90);
    side.quad = rotateQuad90CW(side.quad);
    if (side.autoQuad) side.autoQuad = rotateQuad90CW(side.autoQuad);
    processSide(side);
    renderQueue();
    renderEditor();
    updateTopActions();
  });

  btnCompareOrig.addEventListener('click', () => {
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    if (state.editingCorners) {
      if (side.quadDirty || !side.finalCanvas) processSide(side);
      state.editingCorners = false;
      state.comparingOriginal = true;
    } else {
      state.comparingOriginal = !state.comparingOriginal;
    }
    renderEditor();
  });

  btnApplyCrop.addEventListener('click', () => {
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    const wasDirty = side.quadDirty;
    processSide(side);
    state.editingCorners = false;
    renderQueue();
    renderEditor();
    updateTopActions();
    if (wasDirty) {
      learnFromSide(side);
    } else {
      toast('Crop & perspective correction applied.');
    }
  });

  acZoomFit.addEventListener('click', () => {
    state.zoomMode = 'fit';
    renderEditor();
  });
  acZoomFill.addEventListener('click', () => {
    state.zoomMode = 'fill';
    renderEditor();
  });
  const applyCustomAcZoom = () => {
    const val = Math.max(25, Math.min(500, Math.round(Number(acZoomPct.value) || 100)));
    if (state.zoomMode === 'percent' && state.zoomPct === val) return;
    state.zoomMode = 'percent';
    state.zoomPct = val;
    renderEditor();
  };
  acZoomPct.addEventListener('change', applyCustomAcZoom);
  acZoomPct.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomAcZoom();
      acZoomPct.blur();
    }
  });
  acZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    const prev = [...steps].reverse().find((s) => s < cur) ?? steps[0];
    state.zoomMode = 'percent';
    state.zoomPct = prev;
    renderEditor();
  });
  acZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    const next = steps.find((s) => s > cur) ?? steps[steps.length - 1];
    state.zoomMode = 'percent';
    state.zoomPct = next;
    renderEditor();
  });
  editorStage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) acZoomIn.click();
    else acZoomOut.click();
  }, { passive: false });

  filterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-tab[data-filter]');
    if (!btn) return;
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    side.filter = btn.dataset.filter;
    recordFilterPreference(side.filter);
    state.comparingOriginal = false;
    reEnhanceSide(side);
    state.editingCorners = false;
    renderQueue();
    renderEditor();
    updateTopActions();
  });

  const onSliderChange = () => {
    const side = getActiveSide(getSelectedItem());
    if (!side) return;
    side.brightness = Number(rngBright.value);
    side.contrast = Number(rngContrast.value);
    side.sharpness = Number(rngSharp.value);
    state.comparingOriginal = false;
    reEnhanceSide(side);
    state.editingCorners = false;
    renderQueue();
    renderEditor();
    updateTopActions();
  };
  rngBright.addEventListener('change', onSliderChange);
  rngContrast.addEventListener('change', onSliderChange);
  rngSharp.addEventListener('change', () => {
    recordSharpnessPreference(Number(rngSharp.value));
    onSliderChange();
  });

  btnApplyFilterAll.addEventListener('click', () => {
    const srcSide = getActiveSide(getSelectedItem());
    if (!srcSide || !state.items.length) return;
    const f = srcSide.filter;
    const b = srcSide.brightness ?? 0;
    const c = srcSide.contrast ?? 0;
    const s = srcSide.sharpness ?? 65;
    recordFilterPreference(f);
    let sideCount = 0;
    for (const item of state.items) {
      item.front.filter = f;
      item.front.brightness = b;
      item.front.contrast = c;
      item.front.sharpness = s;
      reEnhanceSide(item.front);
      sideCount++;
      if (item.back) {
        item.back.filter = f;
        item.back.brightness = b;
        item.back.contrast = c;
        item.back.sharpness = s;
        reEnhanceSide(item.back);
        sideCount++;
      }
    }
    state.comparingOriginal = false;
    state.editingCorners = false;
    renderQueue();
    renderEditor();
    updateTopActions();
    toast(`Applied CamScan preset to all ${sideCount} side${sideCount > 1 ? 's' : ''}.`);
  });

  optItemLayout.addEventListener('change', () => {
    const item = getSelectedItem();
    if (!item) return;
    item.layout = optItemLayout.value;
    updateTopActions();
    toast('Updated page layout for selected document.');
  });

  function buildAllSheets() {
    commitPendingEdits();
    renderQueue();
    return composeSheets(
      state.items.map((item) => ({
        frontCanvas: item.front.finalCanvas,
        backCanvas: item.back?.finalCanvas || null,
        layout: item.layout
      })),
      state.settings
    );
  }

  function openPreviewModal() {
    if (!state.items.length) return;
    const sheets = buildAllSheets();
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="card modal-card">
        <div class="modal-head">
          <strong>Print &amp; PDF Preview (${sheets.length} page${sheets.length > 1 ? 's' : ''})</strong>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn btn-sm btn-primary" id="mdlSavePdf">⬇ Save PDF</button>
            <button type="button" class="btn btn-sm" id="mdlClose">Close</button>
          </div>
        </div>
        <div class="modal-body" id="mdlBody"></div>
      </div>
    `;
    const body = backdrop.querySelector('#mdlBody');
    sheets.forEach((c, idx) => {
      const label = document.createElement('div');
      label.style.fontSize = '12px';
      label.style.color = 'var(--text-muted)';
      label.textContent = `Page ${idx + 1} of ${sheets.length}`;
      c.className = 'sheet-preview';
      c.style.width = 'min(640px, 100%)';
      body.appendChild(label);
      body.appendChild(c);
    });

    backdrop.querySelector('#mdlClose').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.querySelector('#mdlSavePdf').addEventListener('click', async () => {
      await saveAllPdf();
    });
    document.body.appendChild(backdrop);
  }

  async function recordExportedAsAccepted() {
    for (const item of state.items) {
      if (!item.front.learnedSubmitted) await learnFromSide(item.front, true);
      if (item.back && !item.back.learnedSubmitted) await learnFromSide(item.back, true);
    }
  }

  function openAiModal() {
    const stats = getAiStats();
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const renderModalBody = (st) => {
      const maxW = Math.max(2, ...st.weights.map((w) => Math.abs(w)));
      const weightRows = FEATURE_NAMES.map((name, idx) => {
        const val = st.weights[idx];
        const pct = Math.round((Math.abs(val) / maxW) * 100);
        const color = val >= 0 ? 'var(--accent)' : 'var(--warn)';
        return `
          <div style="display:grid; grid-template-columns:180px 1fr 56px; align-items:center; gap:10px; font-size:12px;">
            <span>${name}</span>
            <div style="height:8px; background:var(--surface-3); border-radius:999px; overflow:hidden;">
              <div style="width:${pct}%; height:100%; background:${color};"></div>
            </div>
            <code style="text-align:right;">${val.toFixed(2)}</code>
          </div>
        `;
      }).join('');

      const dailyRows = st.dailyDays.length
        ? st.dailyDays.map(([day, d]) => `
            <tr>
              <td>${day}</td>
              <td>${d.reviewed}</td>
              <td style="color:var(--success);">${d.accepted}</td>
              <td style="color:var(--accent);">${d.corrected}</td>
            </tr>
          `).join('')
        : '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">No crop sessions logged yet. Adjust any crop or export a PDF to start training!</td></tr>';

      const filterLabels = {
        magic: 'Magic Color',
        lighten: 'Lighten',
        grayscale: 'Grayscale',
        bw: 'B&W Scan',
        original: 'Original'
      };
      const layoutLabels = {
        auto: 'Auto',
        full: 'Full Page',
        half: 'Half Page',
        idcard: 'ID Card'
      };
      const prefLabel = filterLabels[st.preferredFilter] || 'Magic Color';
      const prefLayoutLabel = layoutLabels[st.preferredLayout] || 'Auto';

      return `
        <div class="card" style="padding:10px 14px; width:100%; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; font-size:12px;">
          <span><b>Routine Learned:</b> Scan: <code style="color:var(--accent);">${prefLabel}</code> · Layout: <code>${prefLayoutLabel}</code> · Sharp: <code>${st.preferredSharpness}</code></span>
          <span style="color:var(--text-muted);">Memory: <b>${st.exemplarsCount}</b> patterns · Last calibrated: <b>${st.lastCalibratedDay}</b> · Pass rate: <b style="color:var(--success);">${st.lastMarginPassRate}%</b></span>
        </div>

        <div id="aiHealthBanner" hidden class="card" style="padding:10px 14px; width:100%; font-size:12px; border-color:var(--success);"></div>

        <div style="display:grid; grid-template-columns:repeat(5,1fr); gap:10px; width:100%;">
          <div class="card" style="padding:12px; text-align:center;">
            <div style="font-size:20px; font-weight:700;">${st.totalReviewed}</div>
            <div style="font-size:11px; color:var(--text-muted);">Total Docs</div>
          </div>
          <div class="card" style="padding:12px; text-align:center;">
            <div style="font-size:20px; font-weight:700; color:var(--success);">${st.accuracy}%</div>
            <div style="font-size:11px; color:var(--text-muted);">Auto Accuracy</div>
          </div>
          <div class="card" style="padding:12px; text-align:center;">
            <div style="font-size:20px; font-weight:700; color:var(--accent);">${st.totalCorrected}</div>
            <div style="font-size:11px; color:var(--text-muted);">Learned Fixes</div>
          </div>
          <div class="card" style="padding:12px; text-align:center;">
            <div style="font-size:20px; font-weight:700;">${st.today.reviewed}</div>
            <div style="font-size:11px; color:var(--text-muted);">Today</div>
          </div>
          <div class="card" style="padding:12px; text-align:center;">
            <div style="font-size:14px; font-weight:700; line-height:24px; color:var(--accent);">${prefLabel}</div>
            <div style="font-size:11px; color:var(--text-muted);">Preferred Scan Mode</div>
          </div>
        </div>

        <div class="card" style="padding:14px; width:100%;">
          <strong style="display:block; margin-bottom:8px; font-size:13px;">Learned Edge &amp; Framing Weights (Live Online SGD + Few-Shot Memory)</strong>
          <div style="display:flex; flex-direction:column; gap:6px;">${weightRows}</div>
        </div>

        <div class="card" style="padding:14px; width:100%;">
          <strong style="display:block; margin-bottom:8px; font-size:13px;">Day-by-Day Learning Log</strong>
          <table style="width:100%; border-collapse:collapse; font-size:12px; text-align:left;">
            <thead>
              <tr style="border-bottom:1px solid var(--border); color:var(--text-muted);">
                <th style="padding:4px 0;">Date</th><th>Reviewed</th><th>Auto-OK</th><th>Learned Fixes</th>
              </tr>
            </thead>
            <tbody>${dailyRows}</tbody>
          </table>
        </div>
      `;
    };

    backdrop.innerHTML = `
      <div class="card modal-card" style="width:min(760px, 100%);">
        <div class="modal-head">
          <strong>🧠 Self-Learning Crop AI (On-Device)</strong>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="aiBatchTrain" title="Auto-train local AI from a batch of sample card photos using DocCornerNet">⚡ Auto-Train Batch</button>
            <button type="button" class="btn btn-sm btn-success" id="aiHealthCheck">✓ Check AI</button>
            <button type="button" class="btn btn-sm" id="aiRetrain">↻ Retrain</button>
            <button type="button" class="btn btn-sm" id="aiExport">⬇ Export</button>
            <button type="button" class="btn btn-sm" id="aiImport">⬆ Import</button>
            <button type="button" class="btn btn-sm btn-danger" id="aiReset">Reset</button>
            <button type="button" class="btn btn-sm" id="aiClose">Close</button>
            <input type="file" id="aiBatchFiles" accept="image/*" multiple hidden />
            <input type="file" id="aiImportFile" accept=".json,application/json" hidden />
          </div>
        </div>
        <div class="modal-body" id="aiBody" style="align-items:stretch;">
          ${renderModalBody(stats)}
        </div>
      </div>
    `;

    const aiBody = backdrop.querySelector('#aiBody');
    const refresh = () => {
      const s = getAiStats();
      aiBody.innerHTML = renderModalBody(s);
      updateTopActions();
    };

    backdrop.querySelector('#aiClose').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    const batchInput = backdrop.querySelector('#aiBatchFiles');
    backdrop.querySelector('#aiBatchTrain').addEventListener('click', () => batchInput.click());
    batchInput.addEventListener('change', async () => {
      const files = Array.from(batchInput.files || []).filter((f) => f.type.startsWith('image/'));
      batchInput.value = '';
      if (!files.length) return;
      const banner0 = backdrop.querySelector('#aiHealthBanner');
      if (banner0) {
        banner0.hidden = false;
        banner0.style.borderColor = 'var(--accent)';
        banner0.textContent = `⚡ Auto-training on ${files.length} photo(s) using DocCornerNet neural teacher…`;
      }
      let trained = 0;
      let upgrades = 0;
      for (const f of files) {
        try {
          const img = await loadImageFromBlob(f);
          const c = imageToCanvas(img);
          const a = await analyzeDocumentSmart(c);
          if (a.detectorUsed?.startsWith('DocCornerNet')) {
            const d = await distillFromNeuralTeacher({
              teacherQuad: a.quad,
              teacherFeatures: a.features,
              heuristicQuad: a.heuristicQuad,
              heuristicFeatures: a.heuristicFeatures,
              mlConfidence: a.mlConfidence,
              filename: f.name
            });
            if (d.trained) trained++;
            if (d.taughtCorrection) upgrades++;
          }
        } catch {
          // skip unreadable sample
        }
      }
      await retrainFromHistory();
      refresh();
      const banner = backdrop.querySelector('#aiHealthBanner');
      if (banner) {
        banner.hidden = false;
        banner.style.borderColor = 'var(--success)';
        banner.innerHTML = `<b>⚡ Auto-Train Complete:</b> Processed ${files.length} photo(s) · <b>${trained}</b> trained via DocCornerNet teacher (<b>${upgrades}</b> edge upgrades distilled into local SGD weights).`;
      }
      toast(`Auto-trained AI on ${trained} photos (${upgrades} upgrades learned).`);
    });
    backdrop.querySelector('#aiHealthCheck').addEventListener('click', async () => {
      const diag = await verifyAiSelfTest();
      refresh();
      const banner = backdrop.querySelector('#aiHealthBanner');
      if (banner) {
        banner.hidden = false;
        banner.style.borderColor = diag.ok ? 'var(--success)' : 'var(--warn)';
        banner.innerHTML = `<b>${diag.ok ? '✅ AI Check PASSED' : '⚠️ AI Needs More Samples'}:</b> ${diag.samplesCount} samples stored (${diag.correctionsCount} manual fixes, ${diag.exemplarsCached} few-shot patterns) · Ranking pass rate: <b>${diag.beforePassRate}% → ${diag.afterPassRate}%</b> · Card-vs-Noise margin: <b>+${diag.cardVsNoiseMargin}</b>`;
      }
      toast(diag.ok ? `AI Self-Check Passed (${diag.afterPassRate}% ranking accuracy)!` : 'AI Self-Check completed.');
    });
    backdrop.querySelector('#aiRetrain').addEventListener('click', async () => {
      const r = await retrainFromHistory();
      refresh();
      toast(`Retrained on ${r.trainedOn} manual corrections (${r.totalHistory} total samples).`);
    });
    backdrop.querySelector('#aiExport').addEventListener('click', async () => {
      const json = await exportAiModelJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cafestudio-crop-ai-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Exported Crop AI memory JSON.');
    });
    const impInput = backdrop.querySelector('#aiImportFile');
    backdrop.querySelector('#aiImport').addEventListener('click', () => impInput.click());
    impInput.addEventListener('change', async () => {
      const f = impInput.files?.[0];
      impInput.value = '';
      if (!f) return;
      try {
        await importAiModelJson(await f.text());
        refresh();
        toast('Imported Crop AI training memory.');
      } catch (e) {
        toast('Import failed: ' + e.message);
      }
    });
    backdrop.querySelector('#aiReset').addEventListener('click', async () => {
      await resetAiModel();
      refresh();
      toast('Crop AI weights and history reset to defaults.');
    });

    document.body.appendChild(backdrop);
  }

  async function printAll() {
    if (!state.items.length) return;
    try {
      toast('Preparing print sheet…');
      const sheets = buildAllSheets();
      await recordExportedAsAccepted();
      await printCanvasSheets(sheets);
    } catch (err) {
      toast('Print failed: ' + err.message);
    }
  }

  async function saveAllPdf() {
    if (!state.items.length) return;
    try {
      const sheets = buildAllSheets();
      await recordExportedAsAccepted();
      const blob = await buildPdfBlob(sheets, state.settings);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CyberCafe-Scan-${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Saved ${sheets.length}-page PDF successfully!`);
    } catch (err) {
      toast('PDF export failed: ' + err.message);
    }
  }

  updateTopActions();
  preloadNeuralDetector();
  initCropAi().then((res) => {
    if (res.calibratedToday) {
      updateTopActions();
      toast(`🧠 AI auto-calibrated for ${localDateStamp()} (${res.marginPassRate}% pass rate).`);
    }
  });
}

function localDateStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

import { buildFittedPdfFromJpegPages } from '../core/pdf-builder.js';
import { ensurePdfJs } from '../core/pdf-loader.js';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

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
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image.'));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('JPEG encode failed.'))),
      'image/jpeg',
      quality
    );
  });
}

function resizeCanvas(srcCanvas, scale, grayscale = false) {
  const w = Math.max(24, Math.round(srcCanvas.width * scale));
  const h = Math.max(24, Math.round(srcCanvas.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (grayscale) ctx.filter = 'grayscale(100%) contrast(108%)';
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  ctx.filter = 'none';
  return c;
}

export function mountCompressTool(container, { setActions, toast }) {
  const state = {
    items: [], // { id, name, baseName, kind: 'image'|'pdf', origBytes, pageCanvases, origPagePts, outBlob, outBytes, outExt, previewCanvases, thumbUrl, qualityUsed, scaleUsed, fitTarget, processing }
    selectedId: null,
    activePageIdx: 0,
    comparingOrig: false,
    zoomMode: 'fit', // 'fit' | 'fill' | 'percent'
    zoomPct: 100,
    nextId: 1,
    settings: {
      mode: 'target', // 'target' | 'manual'
      preset: '200',
      targetKb: 200,
      manualQuality: 72,
      maxDim: 1600,
      grayscale: false,
      outputFormat: 'auto' // 'auto' | 'jpeg' | 'pdf'
    }
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left">
        <div class="dropzone" id="cmpDropzone" tabindex="0" role="button" aria-label="Drop images or PDFs to compress">
          <strong>+ Drop PDFs or Photos to Compress</strong>
          <span>Shrink files to exact KB limits (200 KB, 50 KB, 500 KB) offline</span>
          <div style="margin-top:10px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnCmpPick">Choose PDF / Images</button>
            <button type="button" class="btn btn-sm" id="btnCmpSample">Try Sample Doc</button>
          </div>
          <input type="file" id="cmpFileInput" accept="image/*,.pdf,application/pdf" multiple hidden />
        </div>

        <div class="card settings-bar" style="grid-template-columns:repeat(2, minmax(0, 1fr));">
          <div class="field" style="grid-column:span 2;">
            <label>Compression Mode</label>
            <div class="mode-tabs" id="cmpModeTabs" style="width:100%;">
              <button type="button" class="mode-tab active" data-mode="target" style="flex:1;">Exact Target KB</button>
              <button type="button" class="mode-tab" data-mode="manual" style="flex:1;">Manual Quality / Size</button>
            </div>
          </div>

          <div class="field" id="cmpPresetField">
            <label for="cmpPreset">Portal Preset</label>
            <select id="cmpPreset">
              <option value="200" selected>Jharsewa / Portal (≤ 200 KB)</option>
              <option value="50">Govt Form Photo (≤ 50 KB)</option>
              <option value="20">Signature Scan (≤ 20 KB)</option>
              <option value="100">Compact Doc (≤ 100 KB)</option>
              <option value="300">PAN / DigiLocker (≤ 300 KB)</option>
              <option value="500">Passport / High Clarity (≤ 500 KB)</option>
              <option value="1024">Large Multi-Page (≤ 1 MB)</option>
              <option value="custom">Custom KB Target</option>
            </select>
          </div>

          <div class="field" id="cmpTargetField">
            <label for="cmpTargetKb">Max File Size (KB)</label>
            <input type="number" id="cmpTargetKb" min="10" max="10240" step="5" value="200" style="padding:7px 9px; border-radius:var(--radius-sm); border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
          </div>

          <div class="field" id="cmpManualQField" hidden>
            <label for="cmpQuality">JPEG Quality (<span id="cmpQualLbl">72</span>%)</label>
            <input type="range" id="cmpQuality" min="15" max="95" value="72" />
          </div>

          <div class="field">
            <label for="cmpMaxDim">Max Resolution</label>
            <select id="cmpMaxDim">
              <option value="0">Original Pixels</option>
              <option value="2000">High (2000 px)</option>
              <option value="1600" selected>Balanced (1600 px)</option>
              <option value="1200">Standard (1200 px)</option>
              <option value="800">Small / Portal (800 px)</option>
            </select>
          </div>

          <div class="field">
            <label for="cmpFormat">Output Format</label>
            <select id="cmpFormat">
              <option value="auto" selected>Auto (Keep PDF / JPG)</option>
              <option value="jpeg">JPEG Image (.jpg)</option>
              <option value="pdf">PDF Document (.pdf)</option>
            </select>
          </div>

          <div class="field" style="grid-column:span 2; flex-direction:row; align-items:center; justify-content:space-between; padding-top:2px;">
            <label class="page-check" style="font-size:12.5px; color:var(--text);">
              <input type="checkbox" id="cmpGray" /> Grayscale Mode (smaller KB, sharp text)
            </label>
            <button type="button" class="btn btn-sm btn-primary" id="btnCmpApply">Apply &amp; Compress</button>
          </div>
        </div>

        <div class="card queue-panel">
          <div class="queue-header">
            <strong id="cmpQueueCount">Files (0)</strong>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-sm btn-danger" id="btnCmpClear" disabled>Clear</button>
            </div>
          </div>
          <div class="queue-list" id="cmpQueueList">
            <div class="queue-empty">Drop heavy PDFs or photos here to shrink them cleanly under portal KB limits.</div>
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" id="cmpPrevPg" disabled>◀</button>
            <span id="cmpPageLabel" style="font-size:12px; color:var(--text-muted); min-width:74px; text-align:center;">Page 0/0</span>
            <button type="button" class="btn btn-sm" id="cmpNextPg" disabled>▶</button>
            <button type="button" class="btn btn-sm" id="cmpCompareOrig" disabled>Compare Orig</button>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Preview Zoom Controls">
              <button type="button" class="btn btn-sm active" id="cmpZoomFit" disabled title="Fit Whole Page">Fit</button>
              <button type="button" class="btn btn-sm" id="cmpZoomFill" disabled title="Fill Stage Width">Fill</button>
              <button type="button" class="btn btn-sm" id="cmpZoomOut" disabled title="Zoom Out">−</button>
              <label class="zoom-input-wrap" title="Custom zoom % (25–500)">
                <input type="number" id="cmpZoomPct" class="zoom-input" min="25" max="500" step="5" value="100" list="zoomPresetsCmp" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsCmp">
                <option value="50"></option><option value="75"></option><option value="100"></option>
                <option value="125"></option><option value="150"></option><option value="200"></option><option value="300"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="cmpZoomIn" disabled title="Zoom In">+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="cmpStage">
          <div class="stage-placeholder" id="cmpPlaceholder">
            <strong>No File Selected</strong>
            <p>Upload a PDF or photo on the left to inspect its compressed visual quality and exact KB size.</p>
          </div>
          <div class="crop-canvas-wrap" id="cmpCanvasWrap" hidden>
            <canvas id="cmpPreviewCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot" id="cmpFooter">
          <span id="cmpFootLeft">Ready — 100% local compression</span>
          <span id="cmpFootRight">—</span>
        </div>
      </div>
    </div>
  `;

  const dropzone = container.querySelector('#cmpDropzone');
  const fileInput = container.querySelector('#cmpFileInput');
  const modeTabs = container.querySelector('#cmpModeTabs');
  const presetField = container.querySelector('#cmpPresetField');
  const targetField = container.querySelector('#cmpTargetField');
  const manualQField = container.querySelector('#cmpManualQField');
  const selPreset = container.querySelector('#cmpPreset');
  const inpTargetKb = container.querySelector('#cmpTargetKb');
  const rngQuality = container.querySelector('#cmpQuality');
  const lblQual = container.querySelector('#cmpQualLbl');
  const selMaxDim = container.querySelector('#cmpMaxDim');
  const selFormat = container.querySelector('#cmpFormat');
  const chkGray = container.querySelector('#cmpGray');
  const btnApply = container.querySelector('#btnCmpApply');
  const queueCount = container.querySelector('#cmpQueueCount');
  const queueList = container.querySelector('#cmpQueueList');
  const btnClear = container.querySelector('#btnCmpClear');

  const btnPrevPg = container.querySelector('#cmpPrevPg');
  const btnNextPg = container.querySelector('#cmpNextPg');
  const lblPage = container.querySelector('#cmpPageLabel');
  const btnCompareOrig = container.querySelector('#cmpCompareOrig');
  const btnZoomFit = container.querySelector('#cmpZoomFit');
  const btnZoomFill = container.querySelector('#cmpZoomFill');
  const btnZoomOut = container.querySelector('#cmpZoomOut');
  const inpZoomPct = container.querySelector('#cmpZoomPct');
  const btnZoomIn = container.querySelector('#cmpZoomIn');
  const stage = container.querySelector('#cmpStage');
  const placeholder = container.querySelector('#cmpPlaceholder');
  const canvasWrap = container.querySelector('#cmpCanvasWrap');
  const previewCanvas = container.querySelector('#cmpPreviewCanvas');
  const footLeft = container.querySelector('#cmpFootLeft');
  const footRight = container.querySelector('#cmpFootRight');

  function getSelectedItem() {
    return state.items.find((it) => it.id === state.selectedId) || null;
  }

  function updateTopActions() {
    const has = state.items.length > 0;
    const sel = getSelectedItem();
    setActions([
      {
        id: 'cmpRunAll',
        label: '⚡ Re-Compress All',
        className: 'btn',
        disabled: !has,
        onClick: compressAllItems
      },
      {
        id: 'cmpDownloadOne',
        label: sel?.outBlob ? `⬇ Download (${formatBytes(sel.outBytes)})` : '⬇ Download Selected',
        className: 'btn btn-primary',
        disabled: !sel?.outBlob,
        onClick: () => sel && downloadItem(sel)
      },
      {
        id: 'cmpDownloadAll',
        label: `⬇ Download All (${state.items.length})`,
        className: 'btn btn-success',
        disabled: !has,
        onClick: downloadAllItems
      }
    ]);
  }

  function resolveOutputKind(item) {
    const fmt = state.settings.outputFormat;
    if (fmt === 'pdf') return 'pdf';
    if (fmt === 'jpeg') return item.pageCanvases.length > 1 ? 'pdf' : 'jpeg';
    return item.kind === 'pdf' || item.pageCanvases.length > 1 ? 'pdf' : 'jpeg';
  }

  async function encodeCandidate(item, scaleFactor, quality, outKind) {
    const maxDim = Number(state.settings.maxDim) || 0;
    const gray = state.settings.grayscale;

    if (outKind === 'jpeg') {
      const src = item.pageCanvases[0];
      let s = scaleFactor;
      if (maxDim > 0) {
        s = Math.min(s, maxDim / Math.max(src.width, src.height));
      }
      const c = resizeCanvas(src, Math.min(1, s), gray);
      const blob = await canvasToJpegBlob(c, quality);
      return { blob, canvases: [c] };
    }

    const encodedPages = [];
    const canvases = [];
    for (let i = 0; i < item.pageCanvases.length; i++) {
      const src = item.pageCanvases[i];
      let s = scaleFactor;
      if (maxDim > 0) {
        s = Math.min(s, maxDim / Math.max(src.width, src.height));
      }
      const c = resizeCanvas(src, Math.min(1, s), gray);
      const jpgBlob = await canvasToJpegBlob(c, quality);
      const bytes = new Uint8Array(await jpgBlob.arrayBuffer());
      const pts = item.origPagePts?.[i];
      const aspect = c.height / (c.width || 1);
      encodedPages.push({
        w: c.width,
        h: c.height,
        pageW: pts ? pts.w : 595.28,
        pageH: pts ? pts.h : 595.28 * aspect,
        bytes
      });
      canvases.push(c);
    }

    const pdfBlob = buildFittedPdfFromJpegPages(encodedPages);
    return { blob: pdfBlob, canvases };
  }

  async function compressItem(item) {
    item.processing = true;
    const outKind = resolveOutputKind(item);
    item.outExt = outKind === 'pdf' ? 'pdf' : 'jpg';

    if (state.settings.mode === 'manual') {
      const q = Math.max(0.15, Math.min(0.95, state.settings.manualQuality / 100));
      const res = await encodeCandidate(item, 1.0, q, outKind);
      item.outBlob = res.blob;
      item.outBytes = res.blob.size;
      item.qualityUsed = Math.round(q * 100);
      item.scaleUsed = 100;
      item.fitTarget = true;
      item.previewCanvases = await decodeCompressedPreviews(res, outKind);
      await refreshItemThumb(item);
      item.processing = false;
      return;
    }

    const targetBytes = Math.max(8 * 1024, Math.round((Number(state.settings.targetKb) || 200) * 1024));
    const scaleSteps = [1.0, 0.84, 0.68, 0.54, 0.42, 0.32];

    let bestHit = null;
    let smallestSeen = null;

    for (const sc of scaleSteps) {
      // Binary search quality in [0.24 .. 0.94] at current scale
      let lo = 0.24;
      let hi = 0.94;
      let scaleBestHit = null;

      // Quick low-bound probe: if even q=0.24 is > targetBytes, shrink resolution right away!
      const lowProbe = await encodeCandidate(item, sc, lo, outKind);
      if (!smallestSeen || lowProbe.blob.size < smallestSeen.res.blob.size) {
        smallestSeen = { res: lowProbe, q: lo, sc };
      }
      if (lowProbe.blob.size > targetBytes) {
        continue;
      }

      scaleBestHit = { res: lowProbe, q: lo, sc };
      for (let iter = 0; iter < 5; iter++) {
        const mid = (lo + hi) * 0.5;
        const attempt = await encodeCandidate(item, sc, mid, outKind);
        if (attempt.blob.size <= targetBytes) {
          scaleBestHit = { res: attempt, q: mid, sc };
          lo = mid;
        } else {
          hi = mid;
        }
      }

      bestHit = scaleBestHit;
      // Stop as soon as we achieve clean target fit without ultra-low quality
      if (bestHit.q >= 0.44 || sc <= 0.42) break;
    }

    // Ultra-tiny target (e.g. 20 KB on huge photo): extra low quality pass at smallest scale
    if (!bestHit) {
      const tiny = await encodeCandidate(item, 0.25, 0.18, outKind);
      if (!smallestSeen || tiny.blob.size < smallestSeen.res.blob.size) {
        smallestSeen = { res: tiny, q: 0.18, sc: 0.25 };
      }
    }

    const chosen = bestHit || smallestSeen;
    item.outBlob = chosen.res.blob;
    item.outBytes = chosen.res.blob.size;
    item.qualityUsed = Math.round(chosen.q * 100);
    item.scaleUsed = Math.round(chosen.sc * 100);
    item.fitTarget = chosen.res.blob.size <= targetBytes;
    item.previewCanvases = await decodeCompressedPreviews(chosen.res, outKind);
    await refreshItemThumb(item);
    item.processing = false;
  }

  async function decodeCompressedPreviews(encodedRes, outKind) {
    if (outKind === 'jpeg' && encodedRes.blob) {
      try {
        const img = await loadImageFromBlob(encodedRes.blob);
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || img.width;
        c.height = img.naturalHeight || img.height;
        c.getContext('2d').drawImage(img, 0, 0);
        return [c];
      } catch {
        return encodedRes.canvases;
      }
    }
    return encodedRes.canvases;
  }

  async function refreshItemThumb(item) {
    const src = item.previewCanvases?.[0] || item.pageCanvases?.[0];
    if (!src) return;
    const t = document.createElement('canvas');
    const s = Math.min(1, 120 / Math.max(src.width, src.height));
    t.width = Math.max(1, Math.round(src.width * s));
    t.height = Math.max(1, Math.round(src.height * s));
    t.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
    item.thumbUrl = t.toDataURL('image/jpeg', 0.72);
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []).filter(
      (f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
    );
    if (!files.length) {
      toast('Please select valid PDF or image files (JPG, PNG, WEBP).');
      return;
    }

    let added = 0;
    for (const file of files) {
      try {
        const baseName = file.name.replace(/\.[^.]+$/, '');
        let pageCanvases = [];
        let origPagePts = null;
        let kind = 'image';

        if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
          kind = 'pdf';
          const lib = await ensurePdfJs();
          if (!lib) throw new Error('Could not initialize PDF renderer.');
          const bytes = new Uint8Array(await file.arrayBuffer());
          const doc = await lib.getDocument({ data: bytes }).promise;
          origPagePts = [];
          for (let p = 1; p <= doc.numPages; p++) {
            const page = await doc.getPage(p);
            const vp1 = page.getViewport({ scale: 1 });
            origPagePts.push({ w: vp1.width, h: vp1.height });
            const scale = Math.max(1.2, Math.min(2.2, 1800 / Math.max(vp1.width, vp1.height)));
            const vp = page.getViewport({ scale });
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(vp.width));
            c.height = Math.max(1, Math.round(vp.height));
            const ctx = c.getContext('2d', { alpha: false });
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            pageCanvases.push(c);
          }
        } else {
          const img = await loadImageFromBlob(file);
          const c = document.createElement('canvas');
          c.width = img.naturalWidth || img.width;
          c.height = img.naturalHeight || img.height;
          c.getContext('2d').drawImage(img, 0, 0);
          pageCanvases = [c];
        }

        const item = {
          id: state.nextId++,
          name: file.name,
          baseName,
          kind,
          origBytes: file.size,
          pageCanvases,
          origPagePts,
          outBlob: null,
          outBytes: 0,
          outExt: kind === 'pdf' ? 'pdf' : 'jpg',
          previewCanvases: [],
          thumbUrl: '',
          qualityUsed: 80,
          scaleUsed: 100,
          fitTarget: true,
          processing: true
        };
        state.items.push(item);
        if (!state.selectedId) {
          state.selectedId = item.id;
          state.activePageIdx = 0;
        }
        await compressItem(item);
        added++;
      } catch (err) {
        toast(`Skipped ${file.name}: ${err.message}`);
      }
    }

    renderQueue();
    renderPreview();
    updateTopActions();
    if (added > 0) {
      toast(`Compressed ${added} file${added > 1 ? 's' : ''} cleanly.`);
    }
  }

  async function addSampleDocument() {
    const c = document.createElement('canvas');
    c.width = 1650;
    c.height = 2330;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle realistic photo-noise gradient so JPEG size is large enough to showcase KB compression
    const grd = ctx.createLinearGradient(0, 0, c.width, c.height);
    grd.addColorStop(0, '#eef2ff');
    grd.addColorStop(1, '#fff7ed');
    ctx.fillStyle = grd;
    ctx.fillRect(60, 60, c.width - 120, c.height - 120);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 6;
    ctx.strokeRect(85, 85, c.width - 170, c.height - 170);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 54px sans-serif';
    ctx.fillText('GOVERNMENT SERVICE CERTIFICATE — SAMPLE', 140, 210);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(140, 240, 1280, 6);

    ctx.fillStyle = '#334155';
    ctx.font = '34px sans-serif';
    for (let i = 0; i < 16; i++) {
      ctx.fillText(
        `Record Line ${i + 1}: Applicant Verification · Ref JH/2026/${9100 + i * 7} · Valid for Portal Upload`,
        140,
        350 + i * 95
      );
    }

    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 8;
    ctx.strokeRect(1080, 1880, 420, 160);
    ctx.fillStyle = '#15803d';
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText('VERIFIED OK', 1140, 1978);

    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const file = new File([blob], 'sample-certificate-scan.png', { type: 'image/png' });
    await addFiles([file]);
  }

  async function compressAllItems() {
    if (!state.items.length) return;
    toast('Compressing files to target size…');
    for (const item of state.items) {
      await compressItem(item);
    }
    renderQueue();
    renderPreview();
    updateTopActions();
    toast('All files compressed!');
  }

  function downloadItem(item) {
    if (!item?.outBlob) return;
    const url = URL.createObjectURL(item.outBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${item.baseName}-compressed.${item.outExt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function downloadAllItems() {
    const ready = state.items.filter((x) => x.outBlob);
    if (!ready.length) return;
    ready.forEach((it, idx) => {
      setTimeout(() => downloadItem(it), idx * 250);
    });
    toast(`Downloading ${ready.length} compressed file${ready.length > 1 ? 's' : ''}…`);
  }

  function renderQueue() {
    queueCount.textContent = `Files (${state.items.length})`;
    btnClear.disabled = state.items.length === 0;

    if (!state.items.length) {
      queueList.innerHTML = '<div class="queue-empty">Drop heavy PDFs or photos here to shrink them cleanly under portal KB limits.</div>';
      return;
    }

    queueList.innerHTML = '';
    state.items.forEach((item) => {
      const savedPct = item.origBytes > 0
        ? Math.max(0, Math.round((1 - item.outBytes / item.origBytes) * 100))
        : 0;
      const targetOk = state.settings.mode === 'manual' || item.fitTarget;
      const chipText = `${formatBytes(item.origBytes)} → ${formatBytes(item.outBytes)} (-${savedPct}%)`;

      const el = document.createElement('div');
      el.className = `doc-item ${item.id === state.selectedId ? 'selected' : ''}`;
      el.innerHTML = `
        <img class="doc-thumb" src="${item.thumbUrl}" alt="${escapeHtml(item.name)}" />
        <div class="doc-meta">
          <div class="doc-name">${escapeHtml(item.name)}</div>
          <div class="doc-sub" style="flex-wrap:wrap; gap:4px;">
            <span class="status-chip ${targetOk ? 'cropped' : 'raw'}">${chipText}</span>
            <span>${item.pageCanvases.length > 1 ? `${item.pageCanvases.length} pgs` : item.outExt.toUpperCase()}</span>
          </div>
        </div>
        <div class="doc-actions">
          <button type="button" class="btn btn-sm btn-primary" data-act="dl" title="Download compressed file">⬇</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="remove" title="Remove">✕</button>
        </div>
      `;

      el.addEventListener('click', (e) => {
        const actBtn = e.target.closest('button[data-act]');
        if (actBtn) {
          e.stopPropagation();
          const act = actBtn.dataset.act;
          if (act === 'dl') {
            downloadItem(item);
          } else if (act === 'remove') {
            state.items = state.items.filter((x) => x.id !== item.id);
            if (state.selectedId === item.id) {
              state.selectedId = state.items[0]?.id || null;
              state.activePageIdx = 0;
            }
            renderQueue();
            renderPreview();
            updateTopActions();
          }
          return;
        }
        state.selectedId = item.id;
        state.activePageIdx = 0;
        renderQueue();
        renderPreview();
        updateTopActions();
      });

      queueList.appendChild(el);
    });
  }

  function applyZoom() {
    if (state.zoomMode === 'fit') {
      stage.classList.remove('zoom-scroll');
      previewCanvas.classList.remove('zoom-actual');
      previewCanvas.style.width = '';
      previewCanvas.style.height = '';
    } else if (state.zoomMode === 'fill') {
      stage.classList.add('zoom-scroll');
      previewCanvas.classList.add('zoom-actual');
      const availW = Math.max(160, stage.clientWidth - 32);
      const ratio = previewCanvas.height / (previewCanvas.width || 1);
      previewCanvas.style.width = `${Math.round(availW)}px`;
      previewCanvas.style.height = `${Math.round(availW * ratio)}px`;
    } else {
      stage.classList.add('zoom-scroll');
      previewCanvas.classList.add('zoom-actual');
      const s = state.zoomPct / 100;
      previewCanvas.style.width = `${Math.max(40, Math.round(previewCanvas.width * s))}px`;
      previewCanvas.style.height = `${Math.max(40, Math.round(previewCanvas.height * s))}px`;
    }
  }

  function renderPreview() {
    const item = getSelectedItem();
    const has = !!item && item.pageCanvases.length > 0;
    const totalPages = item ? item.pageCanvases.length : 0;

    btnCompareOrig.disabled = !has;
    btnZoomFit.disabled = !has;
    btnZoomFill.disabled = !has;
    btnZoomOut.disabled = !has;
    inpZoomPct.disabled = !has;
    btnZoomIn.disabled = !has;
    btnZoomFit.classList.toggle('active', state.zoomMode === 'fit');
    btnZoomFill.classList.toggle('active', state.zoomMode === 'fill');
    inpZoomPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpZoomPct.value = String(state.zoomPct);
    btnCompareOrig.classList.toggle('active', state.comparingOrig);
    btnCompareOrig.textContent = state.comparingOrig ? '👁 Showing Original' : 'Compare Orig';

    if (!has) {
      placeholder.hidden = false;
      canvasWrap.hidden = true;
      btnPrevPg.disabled = true;
      btnNextPg.disabled = true;
      lblPage.textContent = 'Page 0/0';
      footLeft.textContent = 'Ready — 100% local compression';
      footRight.textContent = '—';
      return;
    }

    placeholder.hidden = true;
    canvasWrap.hidden = false;
    state.activePageIdx = Math.max(0, Math.min(totalPages - 1, state.activePageIdx));
    btnPrevPg.disabled = state.activePageIdx <= 0;
    btnNextPg.disabled = state.activePageIdx >= totalPages - 1;
    lblPage.textContent = `Page ${state.activePageIdx + 1}/${totalPages}`;

    const src = state.comparingOrig
      ? item.pageCanvases[state.activePageIdx]
      : (item.previewCanvases[state.activePageIdx] || item.pageCanvases[state.activePageIdx]);

    previewCanvas.width = src.width;
    previewCanvas.height = src.height;
    previewCanvas.getContext('2d').drawImage(src, 0, 0);
    applyZoom();

    const pctSaved = item.origBytes > 0
      ? Math.max(0, Math.round((1 - item.outBytes / item.origBytes) * 100))
      : 0;
    footLeft.textContent = state.comparingOrig
      ? `Original Preview (${src.width}×${src.height} px)`
      : `Compressed Preview (${src.width}×${src.height} px · Q${item.qualityUsed}% · Scale ${item.scaleUsed}%)`;
    footRight.textContent = `${formatBytes(item.origBytes)} → ${formatBytes(item.outBytes)} (${pctSaved}% smaller)`;
  }

  // Events
  container.querySelector('#btnCmpPick').addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  container.querySelector('#btnCmpSample').addEventListener('click', (e) => {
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
    addFiles(e.dataTransfer.files);
  });
  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });

  modeTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-tab[data-mode]');
    if (!btn) return;
    state.settings.mode = btn.dataset.mode;
    modeTabs.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b === btn));
    const isManual = state.settings.mode === 'manual';
    presetField.hidden = isManual;
    targetField.hidden = isManual;
    manualQField.hidden = !isManual;
  });

  selPreset.addEventListener('change', () => {
    const val = selPreset.value;
    state.settings.preset = val;
    if (val !== 'custom') {
      state.settings.targetKb = Number(val);
      inpTargetKb.value = val;
    }
  });
  inpTargetKb.addEventListener('input', () => {
    const v = Math.max(10, Math.min(10240, Math.round(Number(inpTargetKb.value) || 200)));
    state.settings.targetKb = v;
    const matchOpt = Array.from(selPreset.options).find((o) => o.value === String(v));
    selPreset.value = matchOpt ? String(v) : 'custom';
  });
  rngQuality.addEventListener('input', () => {
    state.settings.manualQuality = Number(rngQuality.value);
    lblQual.textContent = rngQuality.value;
  });
  selMaxDim.addEventListener('change', () => { state.settings.maxDim = Number(selMaxDim.value); });
  selFormat.addEventListener('change', () => { state.settings.outputFormat = selFormat.value; });
  chkGray.addEventListener('change', () => { state.settings.grayscale = chkGray.checked; });
  btnApply.addEventListener('click', compressAllItems);

  btnClear.addEventListener('click', () => {
    state.items = [];
    state.selectedId = null;
    state.activePageIdx = 0;
    renderQueue();
    renderPreview();
    updateTopActions();
  });

  btnPrevPg.addEventListener('click', () => {
    if (state.activePageIdx > 0) {
      state.activePageIdx--;
      renderPreview();
    }
  });
  btnNextPg.addEventListener('click', () => {
    const sel = getSelectedItem();
    if (sel && state.activePageIdx < sel.pageCanvases.length - 1) {
      state.activePageIdx++;
      renderPreview();
    }
  });
  btnCompareOrig.addEventListener('click', () => {
    state.comparingOrig = !state.comparingOrig;
    renderPreview();
  });

  btnZoomFit.addEventListener('click', () => { state.zoomMode = 'fit'; renderPreview(); });
  btnZoomFill.addEventListener('click', () => { state.zoomMode = 'fill'; renderPreview(); });
  const applyCustomZoom = () => {
    const val = Math.max(25, Math.min(500, Math.round(Number(inpZoomPct.value) || 100)));
    state.zoomMode = 'percent';
    state.zoomPct = val;
    renderPreview();
  };
  inpZoomPct.addEventListener('change', applyCustomZoom);
  inpZoomPct.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomZoom();
      inpZoomPct.blur();
    }
  });
  btnZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = [...steps].reverse().find((s) => s < cur) ?? steps[0];
    renderPreview();
  });
  btnZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    state.zoomMode = 'percent';
    state.zoomPct = steps.find((s) => s > cur) ?? steps[steps.length - 1];
    renderPreview();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnZoomIn.click();
    else btnZoomOut.click();
  }, { passive: false });

  updateTopActions();
}

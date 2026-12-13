import { ensurePdfJs } from '../core/pdf-loader.js';

/**
 * Tool #2: Merge & Split PDF
 * - Combines multiple PDFs and/or images into one vector PDF using pdf-lib
 * - Left panel: upload dropzone, selection/range toolbar, draggable page thumbnail grid
 * - Right panel: live high-resolution Full-Page Preview with Prev/Next, Rotate, Zoom & Single-Page Extract
 */

function parsePageRange(expr, maxPage) {
  const indices = new Set();
  const parts = String(expr || '').split(',');
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      let a = Math.max(1, parseInt(range[1], 10));
      let b = Math.min(maxPage, parseInt(range[2], 10));
      if (a > b) [a, b] = [b, a];
      for (let i = a; i <= b; i++) indices.add(i - 1);
    } else if (/^\d+$/.test(part)) {
      const n = parseInt(part, 10);
      if (n >= 1 && n <= maxPage) indices.add(n - 1);
    }
  }
  return indices;
}

export function mountMergePdf(container, { setActions, toast }) {
  const state = {
    sources: new Map(), // sourceId -> { id, name, type: 'pdf'|'image', bytes: Uint8Array, pageCount, pdfJsDoc? }
    pages: [],          // { uid, sourceId, sourceName, type, pageIndex, rotation, selected, thumbUrl }
    activeUid: null,    // Currently previewed page in right-side full-page viewer
    zoomMode: 'fit',    // 'fit' | 'fill' | 'percent'
    zoomPct: 100,       // 25..500
    nextSourceId: 1,
    nextPageUid: 1,
    dragIndex: -1
  };

  container.innerHTML = `
    <div class="merge-split-layout">
      <div class="merge-left-col">
        <div class="card merge-top-panel">
          <div class="dropzone merge-dropzone" id="mergeDropzone" tabindex="0" role="button">
            <strong>+ Drop PDFs or Images Here</strong>
            <span>PDFs + JPG/PNG — 100% local in browser</span>
            <div style="margin-top:8px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btnAddPdfs">Choose PDF / Images</button>
              <button type="button" class="btn btn-sm" id="btnSamplePdfs">Try Sample PDFs</button>
            </div>
            <input type="file" id="mergeFileInput" accept=".pdf,application/pdf,image/*" multiple hidden />
          </div>

          <div class="merge-toolbar">
            <div class="toolbar-group">
              <strong id="mergeSummary">0 pages</strong>
              <button type="button" class="btn btn-sm" id="btnSelAll" disabled>All</button>
              <button type="button" class="btn btn-sm" id="btnSelNone" disabled>None</button>
              <button type="button" class="btn btn-sm" id="btnSelOdd" disabled>Odd</button>
              <button type="button" class="btn btn-sm" id="btnSelEven" disabled>Even</button>
              <button type="button" class="btn btn-sm" id="btnReverse" disabled>Reverse</button>
            </div>

            <div class="toolbar-group">
              <input type="text" id="txtRange" class="range-input" placeholder="e.g. 1-3, 5" disabled aria-label="Page range" />
              <button type="button" class="btn btn-sm" id="btnApplyRange" disabled>Range</button>
              <button type="button" class="btn btn-sm btn-danger" id="btnRemoveSelected" disabled>Del Selected</button>
              <button type="button" class="btn btn-sm btn-danger" id="btnClearMerge" disabled>Clear</button>
            </div>
          </div>
        </div>

        <div class="card merge-grid-panel">
          <div class="merge-grid" id="mergeGrid">
            <div class="queue-empty" style="grid-column:1 / -1; padding:36px 16px;">
              Upload PDFs or images to reorder, rotate, split by range, or preview pages on the right.
            </div>
          </div>
        </div>
      </div>

      <div class="card merge-right-col">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" id="btnPrevPage" disabled title="Previous Page">◀</button>
            <strong id="previewTitle" style="font-size:13px;">Full-Page Preview</strong>
            <button type="button" class="btn btn-sm" id="btnNextPage" disabled title="Next Page">▶</button>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Zoom Controls">
              <button type="button" class="btn btn-sm active" id="btnZoomFit" disabled title="Fit Whole Page">Fit</button>
              <button type="button" class="btn btn-sm" id="btnZoomFill" disabled title="Fill Stage Width">Fill</button>
              <button type="button" class="btn btn-sm" id="btnZoomOut" disabled title="Zoom Out">−</button>
              <label class="zoom-input-wrap" title="Type custom zoom % (25–500) or pick a preset">
                <input type="number" id="inpZoomPct" class="zoom-input" min="25" max="500" step="5" value="100" list="zoomPresetsMerge" disabled aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsMerge">
                <option value="50"></option>
                <option value="75"></option>
                <option value="100"></option>
                <option value="125"></option>
                <option value="150"></option>
                <option value="200"></option>
                <option value="300"></option>
                <option value="400"></option>
              </datalist>
              <button type="button" class="btn btn-sm" id="btnZoomIn" disabled title="Zoom In">+</button>
            </div>
            <button type="button" class="btn btn-sm" id="btnPreviewRotate" disabled title="Rotate Active Page 90°">↻ Rotate</button>
            <button type="button" class="btn btn-sm btn-primary" id="btnExtractThis" disabled title="Download only this page as PDF">⬇ This Page</button>
          </div>
        </div>

        <div class="merge-preview-stage" id="previewStage">
          <div class="stage-placeholder" id="previewPlaceholder">
            <strong>No Page Selected</strong>
            <p>Upload PDFs or click <b>Try Sample PDFs</b>, then click any page on the left to inspect it at full size here.</p>
          </div>
          <div class="merge-preview-scroll" id="previewScroll" hidden>
            <canvas id="mergePreviewCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot" id="previewFoot">
          <span>Click any card to preview · Drag cards to reorder</span>
          <span id="previewMeta"></span>
        </div>
      </div>
    </div>
  `;

  const dropzone = container.querySelector('#mergeDropzone');
  const fileInput = container.querySelector('#mergeFileInput');
  const mergeGrid = container.querySelector('#mergeGrid');
  const mergeSummary = container.querySelector('#mergeSummary');
  const txtRange = container.querySelector('#txtRange');

  const btnPrevPage = container.querySelector('#btnPrevPage');
  const btnNextPage = container.querySelector('#btnNextPage');
  const previewTitle = container.querySelector('#previewTitle');
  const btnPreviewRotate = container.querySelector('#btnPreviewRotate');
  const btnZoomFit = container.querySelector('#btnZoomFit');
  const btnZoomFill = container.querySelector('#btnZoomFill');
  const btnZoomOut = container.querySelector('#btnZoomOut');
  const inpZoomPct = container.querySelector('#inpZoomPct');
  const btnZoomIn = container.querySelector('#btnZoomIn');
  const btnExtractThis = container.querySelector('#btnExtractThis');
  const previewPlaceholder = container.querySelector('#previewPlaceholder');
  const previewScroll = container.querySelector('#previewScroll');
  const previewCanvas = container.querySelector('#mergePreviewCanvas');
  const previewMeta = container.querySelector('#previewMeta');

  const btnIds = ['btnSelAll', 'btnSelNone', 'btnSelOdd', 'btnSelEven', 'btnReverse', 'btnApplyRange', 'btnClearMerge'];
  let previewRenderToken = 0;
  let activeRenderTask = null;

  function getActivePageIndex() {
    if (!state.pages.length) return -1;
    const idx = state.pages.findIndex((p) => p.uid === state.activeUid);
    return idx >= 0 ? idx : 0;
  }

  function updateActions() {
    const total = state.pages.length;
    const selectedCount = state.pages.filter((p) => p.selected).length;
    mergeSummary.textContent = `${total} page${total === 1 ? '' : 's'}${selectedCount ? ` · ${selectedCount} sel` : ''}`;

    for (const id of btnIds) container.querySelector('#' + id).disabled = total === 0;
    txtRange.disabled = total === 0;
    container.querySelector('#btnRemoveSelected').disabled = selectedCount === 0;

    setActions([
      {
        id: 'act-split-each',
        label: '✂ Split Each Page',
        className: 'btn',
        disabled: total === 0,
        onClick: splitEveryPage
      },
      {
        id: 'act-extract-sel',
        label: `📑 Extract Selected (${selectedCount})`,
        className: 'btn',
        disabled: selectedCount === 0,
        onClick: () => exportPages(state.pages.filter((p) => p.selected), 'Extracted')
      },
      {
        id: 'act-merge-all',
        label: `⬇ Merge All (${total} pgs)`,
        className: 'btn btn-success',
        disabled: total === 0,
        onClick: () => exportPages(state.pages, 'Merged')
      }
    ]);
  }

  async function getPdfJsDoc(source) {
    if (source.pdfJsDoc) return source.pdfJsDoc;
    const lib = await ensurePdfJs();
    if (!lib) return null;
    try {
      source.pdfJsDoc = await lib.getDocument({ data: source.bytes.slice(0) }).promise;
      return source.pdfJsDoc;
    } catch {
      return null;
    }
  }

  async function renderPdfThumbnails(sourceId) {
    const src = state.sources.get(sourceId);
    if (!src) return;
    const pdf = await getPdfJsDoc(src);
    if (!pdf) return;
    try {
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 0.45 });
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        const pageItem = state.pages.find((x) => x.sourceId === sourceId && x.pageIndex === p - 1);
        if (pageItem) {
          pageItem.thumbUrl = c.toDataURL('image/jpeg', 0.78);
        }
      }
      renderGrid();
      renderFullPreview();
    } catch {
      // Ignore thumbnail rendering errors
    }
  }

  function syncZoomControls(hasPage) {
    btnZoomFit.disabled = !hasPage;
    btnZoomFill.disabled = !hasPage;
    btnZoomOut.disabled = !hasPage;
    inpZoomPct.disabled = !hasPage;
    btnZoomIn.disabled = !hasPage;
    btnZoomFit.classList.toggle('active', state.zoomMode === 'fit');
    btnZoomFill.classList.toggle('active', state.zoomMode === 'fill');
    inpZoomPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpZoomPct.value = String(state.zoomPct);
  }

  function applyPreviewCanvasSize(baseCssW, baseCssH) {
    if (state.zoomMode === 'fit') {
      previewCanvas.classList.remove('zoom-actual');
      previewCanvas.style.width = '';
      previewCanvas.style.height = '';
    } else if (state.zoomMode === 'fill') {
      previewCanvas.classList.add('zoom-actual');
      const availW = Math.max(160, previewScroll.clientWidth - 36);
      const scale = availW / baseCssW;
      previewCanvas.style.width = `${Math.round(availW)}px`;
      previewCanvas.style.height = `${Math.round(baseCssH * scale)}px`;
    } else {
      const scale = state.zoomPct / 100;
      previewCanvas.classList.add('zoom-actual');
      previewCanvas.style.width = `${Math.max(40, Math.round(baseCssW * scale))}px`;
      previewCanvas.style.height = `${Math.max(40, Math.round(baseCssH * scale))}px`;
    }
  }

  async function renderFullPreview() {
    const total = state.pages.length;
    const activeIdx = getActivePageIndex();
    const activePage = activeIdx >= 0 ? state.pages[activeIdx] : null;

    btnPrevPage.disabled = activeIdx <= 0;
    btnNextPage.disabled = activeIdx < 0 || activeIdx >= total - 1;
    btnPreviewRotate.disabled = !activePage;
    btnExtractThis.disabled = !activePage;
    syncZoomControls(!!activePage);

    if (!activePage) {
      previewTitle.textContent = 'Full-Page Preview';
      previewMeta.textContent = '';
      previewPlaceholder.hidden = false;
      previewScroll.hidden = true;
      return;
    }

    state.activeUid = activePage.uid;
    previewTitle.textContent = `Page ${activeIdx + 1} of ${total}`;
    previewMeta.textContent = `${activePage.sourceName} (p.${activePage.pageIndex + 1})${activePage.rotation ? ` · ${activePage.rotation}°` : ''}`;
    previewPlaceholder.hidden = true;
    previewScroll.hidden = false;

    const token = ++previewRenderToken;
    const src = state.sources.get(activePage.sourceId);
    if (!src) return;

    if (src.type === 'pdf') {
      const pdf = await getPdfJsDoc(src);
      if (!pdf || token !== previewRenderToken) return;
      const page = await pdf.getPage(activePage.pageIndex + 1);
      if (token !== previewRenderToken) return;

      const rotVp = page.getViewport({ scale: 1, rotation: (page.rotate + activePage.rotation) % 360 });
      const baseCssW = rotVp.width * (96 / 72);
      const baseCssH = rotVp.height * (96 / 72);
      const fillScale = Math.max(1.6, ((previewScroll.clientWidth - 36) / rotVp.width));
      const renderScale = state.zoomMode === 'fill'
        ? Math.min(3.5, fillScale)
        : state.zoomMode === 'percent'
          ? Math.min(4.0, Math.max(1.5, (state.zoomPct / 100) * (96 / 72) * 1.25))
          : 1.75;
      const vp = page.getViewport({ scale: renderScale, rotation: (page.rotate + activePage.rotation) % 360 });

      if (activeRenderTask) {
        try { activeRenderTask.cancel(); } catch {}
        activeRenderTask = null;
      }

      const off = document.createElement('canvas');
      off.width = Math.max(1, Math.round(vp.width));
      off.height = Math.max(1, Math.round(vp.height));
      const offCtx = off.getContext('2d');
      offCtx.fillStyle = '#ffffff';
      offCtx.fillRect(0, 0, off.width, off.height);

      const task = page.render({ canvasContext: offCtx, viewport: vp });
      activeRenderTask = task;
      try {
        await task.promise;
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') return;
        return;
      } finally {
        if (activeRenderTask === task) activeRenderTask = null;
      }
      if (token !== previewRenderToken) return;

      previewCanvas.width = off.width;
      previewCanvas.height = off.height;
      applyPreviewCanvasSize(baseCssW, baseCssH);
      previewCanvas.getContext('2d').drawImage(off, 0, 0);

      const zoomTag = state.zoomMode === 'fit' ? 'Fit' : state.zoomMode === 'fill' ? 'Fill' : `${state.zoomPct}%`;
      previewMeta.textContent = `${activePage.sourceName} (p.${activePage.pageIndex + 1}) · ${Math.round(rotVp.width)}×${Math.round(rotVp.height)} pt · ${zoomTag}`;
    } else {
      const url = URL.createObjectURL(src.file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        if (token !== previewRenderToken) return;
        const norm = ((activePage.rotation % 360) + 360) % 360;
        const swap = norm === 90 || norm === 270;
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const dw = Math.round(img.naturalWidth * scale);
        const dh = Math.round(img.naturalHeight * scale);
        previewCanvas.width = swap ? dh : dw;
        previewCanvas.height = swap ? dw : dh;
        applyPreviewCanvasSize(previewCanvas.width, previewCanvas.height);

        const ctx = previewCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
        ctx.translate(previewCanvas.width / 2, previewCanvas.height / 2);
        ctx.rotate((norm * Math.PI) / 180);
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        const zoomTag = state.zoomMode === 'fit' ? 'Fit' : state.zoomMode === 'fill' ? 'Fill' : `${state.zoomPct}%`;
        previewMeta.textContent = `${activePage.sourceName} · ${img.naturalWidth}×${img.naturalHeight} px · ${zoomTag}`;
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    }
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!window.PDFLib) {
      toast('PDF library is still loading. Please try again in a moment.');
      return;
    }

    let addedPages = 0;
    for (const file of files) {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const isImg = file.type.startsWith('image/');
      if (!isPdf && !isImg) continue;

      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const sourceId = state.nextSourceId++;

        if (isPdf) {
          const doc = await window.PDFLib.PDFDocument.load(buf, { ignoreEncryption: true });
          const count = doc.getPageCount();
          state.sources.set(sourceId, { id: sourceId, name: file.name, type: 'pdf', bytes: buf, pageCount: count, pdfJsDoc: null });
          for (let i = 0; i < count; i++) {
            const uid = state.nextPageUid++;
            state.pages.push({
              uid,
              sourceId,
              sourceName: file.name,
              type: 'pdf',
              pageIndex: i,
              rotation: 0,
              selected: false,
              thumbUrl: ''
            });
            if (!state.activeUid) state.activeUid = uid;
            addedPages++;
          }
          renderPdfThumbnails(sourceId);
        } else {
          const thumbUrl = await makeImageThumb(file);
          state.sources.set(sourceId, {
            id: sourceId,
            name: file.name,
            type: file.type.includes('png') ? 'png' : 'image',
            bytes: buf,
            file,
            pageCount: 1
          });
          const uid = state.nextPageUid++;
          state.pages.push({
            uid,
            sourceId,
            sourceName: file.name,
            type: 'image',
            pageIndex: 0,
            rotation: 0,
            selected: false,
            thumbUrl
          });
          if (!state.activeUid) state.activeUid = uid;
          addedPages++;
        }
      } catch (err) {
        toast(`Could not load ${file.name}: ${err.message}`);
      }
    }

    renderGrid();
    updateActions();
    renderFullPreview();
    if (addedPages > 0) {
      toast(`Added ${addedPages} page${addedPages === 1 ? '' : 's'} to workspace.`);
    }
  }

  function makeImageThumb(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const s = Math.min(1, 220 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(''); };
      img.src = url;
    });
  }

  async function addSamplePdfs() {
    if (!window.PDFLib) {
      toast('PDF library is not loaded.');
      return;
    }
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;

    async function makeSample(filename, pagesSpec) {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      const bodyFont = await doc.embedFont(StandardFonts.Helvetica);
      for (const spec of pagesSpec) {
        const page = doc.addPage([595, 842]);
        page.drawRectangle({ x: 36, y: 740, width: 523, height: 64, color: spec.color });
        page.drawText(spec.title, { x: 54, y: 765, size: 22, font, color: rgb(1, 1, 1) });
        page.drawText(spec.subtitle, { x: 54, y: 690, size: 15, font: bodyFont, color: rgb(0.15, 0.2, 0.3) });
        page.drawRectangle({ x: 54, y: 120, width: 487, height: 520, borderColor: rgb(0.8, 0.85, 0.9), borderWidth: 2 });
        page.drawText(`Sample Document — ${spec.badge}`, { x: 180, y: 380, size: 18, font, color: spec.color });
      }
      const bytes = await doc.save();
      return new File([bytes], filename, { type: 'application/pdf' });
    }

    const f1 = await makeSample('Application-Form.pdf', [
      { title: 'Application Form — Page 1', subtitle: 'Applicant Details & Address Declaration', badge: 'Doc A · Page 1', color: rgb(0.15, 0.39, 0.92) },
      { title: 'Application Form — Page 2', subtitle: 'Family & Income Particulars', badge: 'Doc A · Page 2', color: rgb(0.15, 0.39, 0.92) },
      { title: 'Application Form — Page 3', subtitle: 'Applicant Signature & Verification', badge: 'Doc A · Page 3', color: rgb(0.15, 0.39, 0.92) }
    ]);
    const f2 = await makeSample('Supporting-ID.pdf', [
      { title: 'Supporting Proof — Front', subtitle: 'Identity Card Copy', badge: 'Doc B · Page 1', color: rgb(0.06, 0.72, 0.50) },
      { title: 'Supporting Proof — Back', subtitle: 'Address & QR Verification', badge: 'Doc B · Page 2', color: rgb(0.06, 0.72, 0.50) }
    ]);

    await addFiles([f1, f2]);
  }

  function renderGrid() {
    if (!state.pages.length) {
      state.activeUid = null;
      mergeGrid.innerHTML = `
        <div class="queue-empty" style="grid-column:1 / -1; padding:36px 16px;">
          Upload PDFs or images to reorder, rotate, split by range, or preview pages on the right.
        </div>
      `;
      return;
    }

    if (!state.pages.some((p) => p.uid === state.activeUid)) {
      state.activeUid = state.pages[0].uid;
    }

    mergeGrid.innerHTML = '';
    state.pages.forEach((p, idx) => {
      const card = document.createElement('div');
      const isActive = p.uid === state.activeUid;
      card.className = `page-card ${p.selected ? 'selected' : ''} ${isActive ? 'active-preview' : ''}`;
      card.draggable = true;
      card.dataset.index = String(idx);

      const previewHtml = p.thumbUrl
        ? `<img src="${p.thumbUrl}" alt="Page ${idx + 1}" style="transform: rotate(${p.rotation}deg);" />`
        : `<div class="page-fallback" style="transform: rotate(${p.rotation}deg);">PDF<br/>p.${p.pageIndex + 1}</div>`;

      card.innerHTML = `
        <div class="page-card-head">
          <label class="page-check" title="Select for Extract / Delete">
            <input type="checkbox" ${p.selected ? 'checked' : ''} data-act="toggle" />
            <span>#${idx + 1}</span>
          </label>
          <span class="page-rot">${p.rotation ? `${p.rotation}°` : (isActive ? 'Viewing' : '')}</span>
        </div>
        <div class="page-thumb-box">${previewHtml}</div>
        <div class="page-meta" title="${escapeHtml(p.sourceName)}">${escapeHtml(p.sourceName)} · p.${p.pageIndex + 1}</div>
        <div class="page-card-actions">
          <button type="button" class="btn btn-sm" data-act="left" title="Move Left" ${idx === 0 ? 'disabled' : ''}>◀</button>
          <button type="button" class="btn btn-sm" data-act="rotate" title="Rotate 90°">↻</button>
          <button type="button" class="btn btn-sm" data-act="dup" title="Duplicate Page">⧉</button>
          <button type="button" class="btn btn-sm" data-act="right" title="Move Right" ${idx === state.pages.length - 1 ? 'disabled' : ''}>▶</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="del" title="Remove Page">✕</button>
        </div>
      `;

      card.addEventListener('dragstart', (e) => {
        state.dragIndex = idx;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      card.addEventListener('dragend', () => {
        state.dragIndex = -1;
        card.classList.remove('dragging');
      });
      card.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = state.dragIndex;
        const to = idx;
        if (from >= 0 && from !== to) {
          const [moved] = state.pages.splice(from, 1);
          state.pages.splice(to, 0, moved);
          renderGrid();
          updateActions();
          renderFullPreview();
        }
      });

      card.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) {
          // Clicking the card previews it in full size on the right side
          state.activeUid = p.uid;
          renderGrid();
          renderFullPreview();
          return;
        }
        const act = btn.dataset.act;
        if (act === 'toggle') {
          p.selected = btn.checked;
          card.classList.toggle('selected', p.selected);
          updateActions();
        } else if (act === 'left' && idx > 0) {
          [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
          renderGrid();
          renderFullPreview();
        } else if (act === 'right' && idx < state.pages.length - 1) {
          [state.pages[idx + 1], state.pages[idx]] = [state.pages[idx], state.pages[idx + 1]];
          renderGrid();
          renderFullPreview();
        } else if (act === 'rotate') {
          p.rotation = (p.rotation + 90) % 360;
          state.activeUid = p.uid;
          renderGrid();
          renderFullPreview();
        } else if (act === 'dup') {
          const copy = { ...p, uid: state.nextPageUid++, selected: false };
          state.pages.splice(idx + 1, 0, copy);
          renderGrid();
          updateActions();
          renderFullPreview();
        } else if (act === 'del') {
          state.pages.splice(idx, 1);
          if (state.activeUid === p.uid) {
            state.activeUid = state.pages[Math.min(idx, state.pages.length - 1)]?.uid || null;
          }
          renderGrid();
          updateActions();
          renderFullPreview();
        }
      });

      mergeGrid.appendChild(card);
    });
  }

  async function buildPdfFromPageList(pageItems) {
    const { PDFDocument, degrees } = window.PDFLib;
    const outDoc = await PDFDocument.create();
    const loadedSrcDocs = new Map();

    for (const p of pageItems) {
      const src = state.sources.get(p.sourceId);
      if (!src) continue;

      if (src.type === 'pdf') {
        let srcDoc = loadedSrcDocs.get(src.id);
        if (!srcDoc) {
          srcDoc = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
          loadedSrcDocs.set(src.id, srcDoc);
        }
        const [copied] = await outDoc.copyPages(srcDoc, [p.pageIndex]);
        if (p.rotation) {
          const curRot = copied.getRotation().angle || 0;
          copied.setRotation(degrees((curRot + p.rotation) % 360));
        }
        outDoc.addPage(copied);
      } else {
        const jpgBytes = await imageFileToJpegBytes(src.file, p.rotation);
        const img = await outDoc.embedJpg(jpgBytes);
        const landscape = img.width > img.height;
        const pageW = landscape ? 841.89 : 595.28;
        const pageH = landscape ? 595.28 : 841.89;
        const page = outDoc.addPage([pageW, pageH]);
        const pad = 28;
        const scale = Math.min((pageW - pad * 2) / img.width, (pageH - pad * 2) / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        page.drawImage(img, {
          x: (pageW - dw) / 2,
          y: (pageH - dh) / 2,
          width: dw,
          height: dh
        });
      }
    }

    const outBytes = await outDoc.save();
    return new Blob([outBytes], { type: 'application/pdf' });
  }

  function imageFileToJpegBytes(file, rotation = 0) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = async () => {
        URL.revokeObjectURL(url);
        const norm = ((rotation % 360) + 360) % 360;
        const swap = norm === 90 || norm === 270;
        const c = document.createElement('canvas');
        c.width = swap ? img.naturalHeight : img.naturalWidth;
        c.height = swap ? img.naturalWidth : img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate((norm * Math.PI) / 180);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.94));
        resolve(new Uint8Array(await blob.arrayBuffer()));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Invalid image')); };
      img.src = url;
    });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  async function exportPages(pageItems, prefix) {
    if (!pageItems.length) return;
    try {
      const blob = await buildPdfFromPageList(pageItems);
      triggerDownload(blob, `CyberCafe-${prefix}-${new Date().toISOString().slice(0, 10)}.pdf`);
      toast(`${prefix} ${pageItems.length}-page PDF downloaded!`);
    } catch (err) {
      toast('PDF operation failed: ' + err.message);
    }
  }

  async function splitEveryPage() {
    if (!state.pages.length) return;
    if (state.pages.length > 15 && !confirm(`Download ${state.pages.length} individual PDF files?`)) {
      return;
    }
    try {
      for (let i = 0; i < state.pages.length; i++) {
        const blob = await buildPdfFromPageList([state.pages[i]]);
        triggerDownload(blob, `Split-Page-${i + 1}.pdf`);
      }
      toast(`Split and downloaded ${state.pages.length} individual PDF files.`);
    } catch (err) {
      toast('Split failed: ' + err.message);
    }
  }

  // Left-panel events
  container.querySelector('#btnAddPdfs').addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  container.querySelector('#btnSamplePdfs').addEventListener('click', (e) => {
    e.stopPropagation();
    addSamplePdfs();
  });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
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

  container.querySelector('#btnSelAll').addEventListener('click', () => {
    state.pages.forEach((p) => { p.selected = true; });
    renderGrid(); updateActions();
  });
  container.querySelector('#btnSelNone').addEventListener('click', () => {
    state.pages.forEach((p) => { p.selected = false; });
    renderGrid(); updateActions();
  });
  container.querySelector('#btnSelOdd').addEventListener('click', () => {
    state.pages.forEach((p, i) => { p.selected = i % 2 === 0; });
    renderGrid(); updateActions();
  });
  container.querySelector('#btnSelEven').addEventListener('click', () => {
    state.pages.forEach((p, i) => { p.selected = i % 2 === 1; });
    renderGrid(); updateActions();
  });
  container.querySelector('#btnReverse').addEventListener('click', () => {
    state.pages.reverse();
    renderGrid(); updateActions(); renderFullPreview();
    toast('Reversed page order.');
  });
  container.querySelector('#btnApplyRange').addEventListener('click', () => {
    const idxs = parsePageRange(txtRange.value, state.pages.length);
    if (!idxs.size) {
      toast('Enter a valid range like 1-3, 5');
      return;
    }
    state.pages.forEach((p, i) => { p.selected = idxs.has(i); });
    const first = Array.from(idxs)[0];
    if (state.pages[first]) state.activeUid = state.pages[first].uid;
    renderGrid(); updateActions(); renderFullPreview();
    toast(`Selected ${idxs.size} page${idxs.size === 1 ? '' : 's'} matching "${txtRange.value}".`);
  });
  container.querySelector('#btnRemoveSelected').addEventListener('click', () => {
    state.pages = state.pages.filter((p) => !p.selected);
    renderGrid(); updateActions(); renderFullPreview();
    toast('Removed selected pages.');
  });
  container.querySelector('#btnClearMerge').addEventListener('click', () => {
    state.pages = [];
    state.sources.clear();
    state.activeUid = null;
    renderGrid(); updateActions(); renderFullPreview();
  });

  // Right-panel preview events
  btnPrevPage.addEventListener('click', () => {
    const idx = getActivePageIndex();
    if (idx > 0) {
      state.activeUid = state.pages[idx - 1].uid;
      renderGrid();
      renderFullPreview();
    }
  });
  btnNextPage.addEventListener('click', () => {
    const idx = getActivePageIndex();
    if (idx >= 0 && idx < state.pages.length - 1) {
      state.activeUid = state.pages[idx + 1].uid;
      renderGrid();
      renderFullPreview();
    }
  });
  btnPreviewRotate.addEventListener('click', () => {
    const idx = getActivePageIndex();
    if (idx < 0) return;
    state.pages[idx].rotation = (state.pages[idx].rotation + 90) % 360;
    renderGrid();
    renderFullPreview();
  });
  btnZoomFit.addEventListener('click', () => {
    state.zoomMode = 'fit';
    renderFullPreview();
  });
  btnZoomFill.addEventListener('click', () => {
    state.zoomMode = 'fill';
    renderFullPreview();
  });
  const applyCustomMergeZoom = () => {
    const val = Math.max(25, Math.min(500, Math.round(Number(inpZoomPct.value) || 100)));
    if (state.zoomMode === 'percent' && state.zoomPct === val) return;
    state.zoomMode = 'percent';
    state.zoomPct = val;
    renderFullPreview();
  };
  inpZoomPct.addEventListener('change', applyCustomMergeZoom);
  inpZoomPct.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomMergeZoom();
      inpZoomPct.blur();
    }
  });
  btnZoomOut.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    const prev = [...steps].reverse().find((s) => s < cur) ?? steps[0];
    state.zoomMode = 'percent';
    state.zoomPct = prev;
    renderFullPreview();
  });
  btnZoomIn.addEventListener('click', () => {
    const steps = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500];
    const cur = state.zoomMode === 'percent' ? state.zoomPct : 100;
    const next = steps.find((s) => s > cur) ?? steps[steps.length - 1];
    state.zoomMode = 'percent';
    state.zoomPct = next;
    renderFullPreview();
  });
  previewScroll.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnZoomIn.click();
    else btnZoomOut.click();
  }, { passive: false });
  btnExtractThis.addEventListener('click', () => {
    const idx = getActivePageIndex();
    if (idx < 0) return;
    exportPages([state.pages[idx]], `Page-${idx + 1}`);
  });

  updateActions();
  renderFullPreview();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

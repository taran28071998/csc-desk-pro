/**
 * A4 / Letter / Legal Sheet Composer & Multi-Page PDF Builder
 * - Packs multiple ID cards (85.6 x 54 mm CR80) onto a single A4/Letter sheet with trim guides
 * - Packs Half-Page items 2-per-sheet
 * - Uses window.PDFLib when loaded, with built-in pure-JS JPEG-to-PDF offline fallback
 */

const PAGE_PTS = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
  legal: { w: 612, h: 1008 }
};

const MARGINS_MM = {
  none: 0,
  narrow: 5,
  normal: 10,
  wide: 18
};

const MM_TO_PT = 72 / 25.4;

export function getPageSizePts(page = 'a4', orientation = 'portrait') {
  const base = PAGE_PTS[page] || PAGE_PTS.a4;
  return orientation === 'landscape' ? { w: base.h, h: base.w } : { w: base.w, h: base.h };
}

/**
 * Estimates how many sheets will be generated for quick UI feedback.
 */
export function estimateSheetCount(items, settings) {
  if (!items.length) return 0;
  return composeSheets(items, settings).length;
}

/**
 * Renders an array of processed document items into printable page canvases (at 200 DPI).
 * Each item: { frontCanvas, backCanvas (optional), layout: 'inherit'|'auto'|'full'|'half'|'idcard' }
 */
export function composeSheets(items, settings) {
  const { page = 'a4', orientation = 'portrait', margin = 'normal', layout = 'auto' } = settings;
  const pts = getPageSizePts(page, orientation);
  const dpiScale = 200 / 72; // ~1654 x 2339 px for A4
  const pageW = Math.round(pts.w * dpiScale);
  const pageH = Math.round(pts.h * dpiScale);
  const pad = Math.round((MARGINS_MM[margin] ?? 10) * MM_TO_PT * dpiScale);
  const innerW = pageW - pad * 2;
  const innerH = pageH - pad * 2;
  const gap = Math.round(7 * MM_TO_PT * dpiScale);

  const sheets = [];

  function newSheet() {
    const c = document.createElement('canvas');
    c.width = pageW;
    c.height = pageH;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageW, pageH);
    return { canvas: c, ctx };
  }

  function drawContain(ctx, src, x, y, w, h) {
    const s = Math.min(w / src.width, h / src.height);
    const dw = src.width * s;
    const dh = src.height * s;
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.drawImage(src, dx, dy, dw, dh);
  }

  function drawCardTrimGuide(ctx, x, y, w, h) {
    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  // Flow state for packing multiple ID cards onto shared A4 sheets
  let cardSheet = null;
  let cardX = pad;
  let cardY = pad;
  let cardRowH = 0;

  function flushCardSheet() {
    if (cardSheet) {
      sheets.push(cardSheet.canvas);
      cardSheet = null;
      cardX = pad;
      cardY = pad;
      cardRowH = 0;
    }
  }

  function placeIdCard(srcCanvas) {
    // Match CR80 orientation to the card image (85.6 x 54 mm landscape, or 54 x 85.6 mm portrait)
    const isPortrait = srcCanvas.height > srcCanvas.width * 1.15;
    const slotW = Math.round((isPortrait ? 54.0 : 85.6) * MM_TO_PT * dpiScale);
    const slotH = Math.round((isPortrait ? 85.6 : 54.0) * MM_TO_PT * dpiScale);

    if (!cardSheet) {
      cardSheet = newSheet();
      cardX = pad;
      cardY = pad;
      cardRowH = 0;
    }

    // Wrap to next row if this card doesn't fit horizontally
    if (cardX > pad && cardX + slotW > pageW - pad + 2) {
      cardX = pad;
      cardY += cardRowH + gap;
      cardRowH = 0;
    }

    // Start new sheet if it doesn't fit vertically
    if (cardY > pad && cardY + slotH > pageH - pad + 2) {
      flushCardSheet();
      cardSheet = newSheet();
    }

    drawContain(cardSheet.ctx, srcCanvas, cardX, cardY, slotW, slotH);
    drawCardTrimGuide(cardSheet.ctx, cardX, cardY, slotW, slotH);

    cardX += slotW + gap;
    if (slotH > cardRowH) cardRowH = slotH;
  }

  // Half-page 2-up packing state
  let halfSheet = null;
  let halfSlot = 0; // 0 = top, 1 = bottom

  function flushHalfSheet() {
    if (halfSheet) {
      sheets.push(halfSheet.canvas);
      halfSheet = null;
      halfSlot = 0;
    }
  }

  function placeHalfSlot(srcCanvas) {
    const slotH = (innerH - gap) / 2;
    if (!halfSheet) {
      halfSheet = newSheet();
      halfSlot = 0;
    }
    const y = halfSlot === 0 ? pad : pad + slotH + gap;
    drawContain(halfSheet.ctx, srcCanvas, pad, y, innerW, slotH);
    if (halfSlot === 1) {
      flushHalfSheet();
    } else {
      halfSlot = 1;
    }
  }

  for (const item of items) {
    const itemLayout = item.layout && item.layout !== 'inherit' ? item.layout : layout;
    const hasBack = !!item.backCanvas;

    if (itemLayout === 'idcard') {
      flushHalfSheet();
      placeIdCard(item.frontCanvas);
      if (hasBack) placeIdCard(item.backCanvas);
      continue;
    }

    // Non-idcard item: flush any open ID card sheet first so order stays predictable
    flushCardSheet();

    if (itemLayout === 'half') {
      placeHalfSlot(item.frontCanvas);
      if (hasBack) placeHalfSlot(item.backCanvas);
      continue;
    }

    flushHalfSheet();

    if (itemLayout === 'auto' && hasBack) {
      const sheet = newSheet();
      const slotH = (innerH - gap) / 2;
      drawContain(sheet.ctx, item.frontCanvas, pad, pad, innerW, slotH);
      drawContain(sheet.ctx, item.backCanvas, pad, pad + slotH + gap, innerW, slotH);
      sheets.push(sheet.canvas);
      continue;
    }

    // Full / Auto single side -> one per page
    const sheet1 = newSheet();
    drawContain(sheet1.ctx, item.frontCanvas, pad, pad, innerW, innerH);
    sheets.push(sheet1.canvas);

    if (hasBack) {
      const sheet2 = newSheet();
      drawContain(sheet2.ctx, item.backCanvas, pad, pad, innerW, innerH);
      sheets.push(sheet2.canvas);
    }
  }

  flushCardSheet();
  flushHalfSheet();
  return sheets;
}

async function canvasToJpegBytes(canvas, quality = 0.94) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

export async function buildPdfBlob(sheetCanvases, settings) {
  const { page = 'a4', orientation = 'portrait' } = settings;
  const pts = getPageSizePts(page, orientation);
  const jpegs = await Promise.all(
    sheetCanvases.map(async (c) => ({
      w: c.width,
      h: c.height,
      bytes: await canvasToJpegBytes(c, 0.94)
    }))
  );

  if (window.PDFLib && window.PDFLib.PDFDocument) {
    const pdfDoc = await window.PDFLib.PDFDocument.create();
    for (const img of jpegs) {
      const p = pdfDoc.addPage([pts.w, pts.h]);
      const jpg = await pdfDoc.embedJpg(img.bytes);
      p.drawImage(jpg, { x: 0, y: 0, width: pts.w, height: pts.h });
    }
    const outBytes = await pdfDoc.save();
    return new Blob([outBytes], { type: 'application/pdf' });
  }

  return buildSimpleJpegPdf(jpegs, pts.w, pts.h);
}

export function buildFittedPdfFromJpegPages(jpegs) {
  return buildSimpleJpegPdf(jpegs, 595.28, 841.89);
}

function buildSimpleJpegPdf(jpegs, defaultPageW, defaultPageH) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let bytePos = 0;

  function pushStr(s) {
    const b = encoder.encode(s);
    chunks.push(b);
    bytePos += b.length;
  }
  function pushBytes(b) {
    chunks.push(b);
    bytePos += b.length;
  }

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const n = jpegs.length;
  const pageRefs = [];
  for (let i = 0; i < n; i++) pageRefs.push(`${3 + i * 3} 0 R`);

  offsets[1] = bytePos;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = bytePos;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${pageRefs.join(' ')} ] /Count ${n} >>\nendobj\n`);

  for (let i = 0; i < n; i++) {
    const pageObj = 3 + i * 3;
    const contentObj = pageObj + 1;
    const imgObj = pageObj + 2;
    const img = jpegs[i];
    const pwStr = (img.pageW || defaultPageW).toFixed(2);
    const phStr = (img.pageH || defaultPageH).toFixed(2);

    offsets[pageObj] = bytePos;
    pushStr(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pwStr} ${phStr}] ` +
      `/Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
    );

    const streamStr = `q\n${pwStr} 0 0 ${phStr} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets[contentObj] = bytePos;
    pushStr(`${contentObj} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`);

    offsets[imgObj] = bytePos;
    pushStr(
      `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`
    );
    pushBytes(img.bytes);
    pushStr('\nendstream\nendobj\n');
  }

  const xrefPos = bytePos;
  const totalObjs = 3 + n * 3;
  pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
  for (let i = 1; i < totalObjs; i++) {
    pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: 'application/pdf' });
}

export async function printCanvasSheets(sheetCanvases) {
  const printRoot = document.getElementById('printRoot');
  if (!printRoot || !sheetCanvases?.length) return;
  printRoot.innerHTML = '';

  const decodePromises = [];
  for (const c of sheetCanvases) {
    const div = document.createElement('div');
    div.className = 'print-page';
    const img = document.createElement('img');
    const loaded = new Promise((resolve) => {
      img.onload = async () => {
        if (typeof img.decode === 'function') {
          try { await img.decode(); } catch {}
        }
        resolve();
      };
      img.onerror = () => resolve();
    });
    img.src = c.toDataURL('image/jpeg', 0.94);
    decodePromises.push(loaded);
    div.appendChild(img);
    printRoot.appendChild(div);
  }

  await Promise.all(decodePromises);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  printRoot.removeAttribute('aria-hidden');

  window.addEventListener('afterprint', () => {
    printRoot.setAttribute('aria-hidden', 'true');
  }, { once: true });

  window.print();
}

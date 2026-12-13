import { buildFittedPdfFromJpegPages } from './pdf-builder.js';

export const A4_W = 1240;
export const A4_H = 1754;

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function drawWrappedLines(ctx, text, x, y, maxW, lineH) {
  const words = String(text || '').trim().split(/\s+/);
  if (!words.length || !words[0]) return y;
  let line = words[0];
  let curY = y;
  for (let i = 1; i < words.length; i++) {
    const test = `${line} ${words[i]}`;
    if (ctx.measureText(test).width > maxW) {
      ctx.fillText(line, x, curY);
      line = words[i];
      curY += lineH;
    } else {
      line = test;
    }
  }
  ctx.fillText(line, x, curY);
  return curY + lineH;
}

export function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function loadImageFromSrc(srcOrFile) {
  return new Promise((resolve, reject) => {
    const isFile = srcOrFile instanceof Blob;
    const url = isFile ? URL.createObjectURL(srcOrFile) : String(srcOrFile || '');
    if (!url) { reject(new Error('Empty image source')); return; }
    const img = new Image();
    img.onload = () => {
      if (isFile) URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      if (isFile) URL.revokeObjectURL(url);
      reject(new Error('Could not decode image'));
    };
    img.src = url;
  });
}

export function fileToDataUrl(file, maxDim = 420) {
  return new Promise((resolve, reject) => {
    loadImageFromSrc(file).then((img) => {
      const sc = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
      c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/png'));
    }).catch(reject);
  });
}

/**
 * Converts an uploaded Stamp or Signature image into a crisp PNG data URL.
 * Preserves existing alpha transparency; strips near-white paper backgrounds when opaque.
 */
export function stampSignToPngDataUrl(file, maxDim = 440, stripWhitePaper = true) {
  return new Promise((resolve, reject) => {
    loadImageFromSrc(file).then((img) => {
      const sc = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
      c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);

      if (stripWhitePaper) {
        const id = ctx.getImageData(0, 0, c.width, c.height);
        const d = id.data;
        let hasAlpha = false;
        for (let i = 3; i < d.length; i += 16) {
          if (d[i] < 245) { hasAlpha = true; break; }
        }
        if (!hasAlpha) {
          for (let i = 0; i < d.length; i += 4) {
            const lum = (d[i] * 0.299) + (d[i + 1] * 0.587) + (d[i + 2] * 0.114);
            if (lum > 236) {
              d[i + 3] = 0;
            } else if (lum > 205) {
              d[i + 3] = Math.round(((236 - lum) / 31) * 255);
            }
          }
          ctx.putImageData(id, 0, 0);
        }
      }
      resolve(c.toDataURL('image/png'));
    }).catch(reject);
  });
}

export function downloadCanvasAsPng(canvas, filename, toast) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 3500);
    if (toast) toast(`Saved ${filename}`);
  }, 'image/png');
}

export async function downloadCanvasAsPdf(canvas, filename, toast) {
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.93));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const isSquare = canvas.width === canvas.height || canvas.height < canvas.width * 1.15;
  const pageW = isSquare ? 420 : 595.28;
  const pageH = isSquare ? Math.round((canvas.height / canvas.width) * 420) : 841.89;
  const pdfBlob = buildFittedPdfFromJpegPages([{ w: canvas.width, h: canvas.height, pageW, pageH, bytes }]);
  const u = URL.createObjectURL(pdfBlob);
  const a = document.createElement('a');
  a.href = u;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
  if (toast) toast(`Saved ${filename}`);
}

export function applyCanvasStageZoom({ stage, canvas, zoomMode, zoomPct }) {
  if (!canvas?.width) return;
  const pad = 28;
  const availW = Math.max(220, stage.clientWidth - pad);
  const availH = Math.max(220, stage.clientHeight - pad);
  let scale = 1;
  if (zoomMode === 'fit') scale = Math.min(availW / canvas.width, availH / canvas.height, 1);
  else if (zoomMode === 'fill') scale = availW / canvas.width;
  else scale = (zoomPct || 100) / 100;
  canvas.style.width = `${Math.max(40, Math.round(canvas.width * scale))}px`;
  canvas.style.height = `${Math.max(40, Math.round(canvas.height * scale))}px`;
}

export function wireZoomToolbar({ btnFit, btnFill, btnOut, btnIn, inpPct, stage, getState, onChange }) {
  btnFit.addEventListener('click', () => { getState().zoomMode = 'fit'; onChange(); });
  btnFill.addEventListener('click', () => { getState().zoomMode = 'fill'; onChange(); });
  const applyCustom = () => {
    const st = getState();
    st.zoomMode = 'percent';
    st.zoomPct = Math.max(25, Math.min(400, Math.round(Number(inpPct.value) || 100)));
    onChange();
  };
  inpPct.addEventListener('change', applyCustom);
  inpPct.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCustom(); inpPct.blur(); } });
  const steps = [25, 50, 75, 100, 125, 150, 200, 300, 400];
  btnOut.addEventListener('click', () => {
    const st = getState();
    const cur = st.zoomMode === 'percent' ? st.zoomPct : 100;
    st.zoomMode = 'percent';
    st.zoomPct = [...steps].reverse().find((v) => v < cur) ?? steps[0];
    onChange();
  });
  btnIn.addEventListener('click', () => {
    const st = getState();
    const cur = st.zoomMode === 'percent' ? st.zoomPct : 100;
    st.zoomMode = 'percent';
    st.zoomPct = steps.find((v) => v > cur) ?? steps[steps.length - 1];
    onChange();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) btnIn.click(); else btnOut.click();
  }, { passive: false });
}

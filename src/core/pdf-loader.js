/**
 * Shared lazy loader for pdfjs-dist with SRI verification and same-origin Blob Worker support.
 */

let pdfJsPromise = null;
const PDF_JS_SRI = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';
const PDF_WORKER_SHA384_B64 = 'SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2';

async function verifySha384(bytes, expectedB64) {
  if (!crypto?.subtle) return true;
  const digest = await crypto.subtle.digest('SHA-384', bytes);
  const bin = String.fromCharCode(...new Uint8Array(digest));
  return btoa(bin) === expectedB64;
}

export async function ensurePdfJs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  if (pdfJsPromise) return pdfJsPromise;

  pdfJsPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
    script.integrity = PDF_JS_SRI;
    script.crossOrigin = 'anonymous';
    script.onload = async () => {
      const lib = window.pdfjsLib;
      if (!lib) {
        resolve(null);
        return;
      }
      try {
        const resp = await fetch('https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js', { mode: 'cors' });
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          if (await verifySha384(buf, PDF_WORKER_SHA384_B64)) {
            const blobUrl = URL.createObjectURL(new Blob([buf], { type: 'application/javascript' }));
            lib.GlobalWorkerOptions.workerSrc = blobUrl;
          }
        }
      } catch {
        // Fallback: pdf.js runs in fake-worker mode if worker fetch fails
      }
      resolve(lib);
    };
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });

  return pdfJsPromise;
}

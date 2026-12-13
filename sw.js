const CACHE_NAME = 'cafe-studio-v62';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/csc-desk-pro.png',
  './assets/csc-desk-pro-192.png',
  './styles/main.css',
  './src/app.js',
  './src/core/router.js',
  './src/core/icons.js',
  './src/core/doc-scanner.js',
  './src/core/crop-ai-learner.js',
  './src/core/pdf-builder.js',
  './src/core/pdf-loader.js',
  './src/core/qr-encoder.js',
  './src/core/canvas-utils.js',
  './src/core/shop-settings.js',
  './src/core/quick-ledger-popup.js',
  './src/core/rate-poster.js',
  './src/tools/home.js',
  './src/tools/auto-crop.js',
  './src/tools/merge-pdf.js',
  './src/tools/compress.js',
  './src/tools/pdf-editor.js',
  './src/tools/id-card.js',
  './src/tools/photo-print.js',
  './src/tools/photo-sign.js',
  './src/tools/qr-studio.js',
  './src/tools/bill-invoice.js',
  './src/tools/accounts.js',
  './src/tools/customers.js',
  './src/tools/reports.js',
  './src/tools/govt-jobs.js',
  './src/tools/resume-maker.js',
  './src/tools/settings.js',
  './vendor/portrait/selfie_seg.onnx',
  './vendor/portrait/ultraface_320.onnx',
  './vendor/scanic/scanic-mlDetector.js',
  './vendor/scanic/scanic-ort.wasm.min.js',
  './vendor/scanic/doccornernet_lean.ort',
  './vendor/scanic/ort-wasm-simd-threaded.mjs',
  './vendor/scanic/ort-wasm-simd-threaded.wasm'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});

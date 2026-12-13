import { printCanvasSheets } from '../core/pdf-builder.js';
import { drawQrToCanvas } from '../core/qr-encoder.js';
import {
  A4_H,
  A4_W,
  applyCanvasStageZoom,
  downloadCanvasAsPdf,
  downloadCanvasAsPng,
  drawRoundedRect,
  loadImageFromSrc,
  wireZoomToolbar
} from '../core/canvas-utils.js';
import { getShopSettings } from '../core/shop-settings.js';

const QR_THEMES = {
  indigo: { label: 'Royal Blue', primary: '#1d4ed8', dark: '#0f172a', soft: '#eff6ff' },
  teal: { label: 'Emerald Teal', primary: '#0f766e', dark: '#064e3b', soft: '#ecfdf5' },
  crimson: { label: 'Studio Red', primary: '#be123c', dark: '#4c0519', soft: '#fff1f2' },
  gold: { label: 'Premium Gold', primary: '#b45309', dark: '#27272a', soft: '#fffbeb' }
};

function escapeWifi(s) {
  return String(s || '').replace(/([\\;,:""])/g, '\\$1');
}

export function mountQrStudioTool(container, { navigate, setActions, toast }) {
  const shop = getShopSettings();

  const state = {
    zoomMode: 'fit',
    zoomPct: 100,
    kind: 'upi', // 'upi' | 'wifi' | 'url' | 'vcard'
    layout: 'standee', // 'standee' | 'square' | 'stickers4'
    theme: 'indigo',
    shopTitle: shop.shopName,
    subtitle: 'SCAN & PAY VIA ANY UPI APP',
    upiId: shop.upiId,
    upiName: shop.upiName || shop.shopName,
    upiAmount: '',
    upiNote: 'Print & Cafe Services',
    wifiSsid: `${(shop.brandShort || 'Cafe').replace(/\s+/g, '_')}_5G`,
    wifiPass: 'CafePrint@2026',
    wifiAuth: 'WPA',
    wifiHidden: false,
    urlText: 'https://g.page/r/cafe-review',
    vcName: shop.upiName || shop.shopName,
    vcPhone: shop.phone,
    vcOrg: shop.shopName,
    vcAddr: shop.address,
    logoImg: null
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="card" style="padding:10px 12px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div style="font-size:12px;">
            <strong style="display:block;">Offline QR Standee &amp; Sticker Generator</strong>
            <span style="color:var(--text-muted); font-size:11.5px;">Uses Shop Name &amp; UPI ID from Shop Settings</span>
          </div>
          <button type="button" class="btn btn-sm" id="btnQrShopSettings">⚙️ Shop Info</button>
        </div>

        <div class="card settings-bar">
          <div class="field">
            <label for="qrKind">QR Purpose</label>
            <select id="qrKind">
              <option value="upi" selected>UPI Payment (GPay / PhonePe)</option>
              <option value="wifi">Wi-Fi Auto Login</option>
              <option value="url">Website / WhatsApp / Review Link</option>
              <option value="vcard">Shop Contact (vCard)</option>
            </select>
          </div>
          <div class="field">
            <label for="qrLayout">Print Layout</label>
            <select id="qrLayout">
              <option value="standee" selected>Shop Counter Poster (A4)</option>
              <option value="square">Square QR Badge</option>
              <option value="stickers4">4-Up Sticker Sheet (A4)</option>
            </select>
          </div>
          <div class="field">
            <label for="qrTheme">Card Theme</label>
            <select id="qrTheme">
              <option value="indigo" selected>Royal Blue</option>
              <option value="teal">Emerald Teal</option>
              <option value="crimson">Studio Red</option>
              <option value="gold">Premium Gold</option>
            </select>
          </div>
          <div class="field">
            <label for="qrShopTitle">Header Title</label>
            <input type="text" id="qrShopTitle" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px; font-weight:600;" />
          </div>
        </div>

        <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:8px;">
          <div id="qrUpiFields" style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field"><label for="qrUpiId">UPI ID (VPA)</label><input type="text" id="qrUpiId" placeholder="shop@okaxis" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrUpiName">Payee Name</label><input type="text" id="qrUpiName" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrUpiAmt">Fixed Amount ₹ (Optional)</label><input type="number" id="qrUpiAmt" min="0" placeholder="Any Amount" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrUpiNote">Payment Note</label><input type="text" id="qrUpiNote" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          </div>

          <div id="qrWifiFields" hidden style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field"><label for="qrWifiSsid">Wi-Fi Name (SSID)</label><input type="text" id="qrWifiSsid" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrWifiPass">Password</label><input type="text" id="qrWifiPass" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrWifiAuth">Security</label><select id="qrWifiAuth"><option value="WPA">WPA / WPA2</option><option value="WEP">WEP</option><option value="nopass">Open (No Pass)</option></select></div>
            <label class="page-check" style="align-self:end; padding-bottom:6px;"><input type="checkbox" id="qrWifiHidden" /> Hidden SSID</label>
          </div>

          <div id="qrUrlFields" hidden style="display:flex; flex-direction:column; gap:6px;">
            <label for="qrUrlText" style="font-size:12px; font-weight:600;">URL, Google Review, Map or Text</label>
            <textarea id="qrUrlText" rows="3" style="padding:7px 9px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12.5px;"></textarea>
          </div>

          <div id="qrVcardFields" hidden style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field"><label for="qrVcName">Full Name</label><input type="text" id="qrVcName" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrVcPhone">Mobile</label><input type="text" id="qrVcPhone" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrVcOrg">Shop / Org</label><input type="text" id="qrVcOrg" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qrVcAddr">Address</label><input type="text" id="qrVcAddr" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          </div>

          <div class="field">
            <label for="qrSubtitle">Footer Caption</label>
            <input type="text" id="qrSubtitle" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <strong id="qrOutTitle" style="font-size:12.5px;">QR Poster</strong>
            <span id="qrOutSpec" style="font-size:11.5px; color:var(--text-muted);">1240×1754 px</span>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="QR Zoom">
              <button type="button" class="btn btn-sm active" id="qrZoomFit">Fit</button>
              <button type="button" class="btn btn-sm" id="qrZoomFill">Fill</button>
              <button type="button" class="btn btn-sm" id="qrZoomOut">−</button>
              <label class="zoom-input-wrap" title="Custom zoom %">
                <input type="number" id="qrZoomPct" class="zoom-input" min="25" max="400" step="5" value="100" list="zoomPresetsQr" aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsQr"><option value="50"></option><option value="100"></option><option value="150"></option></datalist>
              <button type="button" class="btn btn-sm" id="qrZoomIn">+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="qrStage">
          <div class="crop-canvas-wrap">
            <canvas id="qrCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot">
          <span id="qrFootLeft">100% Offline ISO QR Generator</span>
          <span id="qrFootRight">A4 Ready</span>
        </div>
      </div>
    </div>
  `;

  const stage = container.querySelector('#qrStage');
  const canvas = container.querySelector('#qrCanvas');
  const outTitle = container.querySelector('#qrOutTitle');
  const outSpec = container.querySelector('#qrOutSpec');
  const footRight = container.querySelector('#qrFootRight');
  const btnFit = container.querySelector('#qrZoomFit');
  const btnFill = container.querySelector('#qrZoomFill');
  const btnOut = container.querySelector('#qrZoomOut');
  const btnIn = container.querySelector('#qrZoomIn');
  const inpPct = container.querySelector('#qrZoomPct');

  let rendered = document.createElement('canvas');

  function buildPayload() {
    if (state.kind === 'upi') {
      let uri = `upi://pay?pa=${encodeURIComponent(state.upiId.trim() || 'shop@upi')}&pn=${encodeURIComponent(state.upiName.trim() || 'Shop')}&cu=INR`;
      if (Number(state.upiAmount) > 0) uri += `&am=${Number(state.upiAmount).toFixed(2)}`;
      if (state.upiNote.trim()) uri += `&tn=${encodeURIComponent(state.upiNote.trim())}`;
      return uri;
    }
    if (state.kind === 'wifi') {
      return `WIFI:T:${state.wifiAuth};S:${escapeWifi(state.wifiSsid)};P:${state.wifiAuth === 'nopass' ? '' : escapeWifi(state.wifiPass)};H:${state.wifiHidden ? 'true' : 'false'};;`;
    }
    if (state.kind === 'vcard') {
      return `BEGIN:VCARD\nVERSION:3.0\nFN:${state.vcName}\nORG:${state.vcOrg}\nTEL:${state.vcPhone}\nADR:;;${state.vcAddr}\nEND:VCARD`;
    }
    return state.urlText.trim() || 'https://example.com';
  }

  function renderQr() {
    const theme = QR_THEMES[state.theme] || QR_THEMES.indigo;
    const qrSq = document.createElement('canvas');
    drawQrToCanvas(qrSq, buildPayload(), { sizePx: 680, fg: theme.dark, bg: '#ffffff', quietModules: 4 });

    const c = document.createElement('canvas');
    if (state.layout === 'square') {
      c.width = 900; c.height = 980;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = theme.primary;
      ctx.lineWidth = 14;
      ctx.strokeRect(20, 20, c.width - 40, c.height - 40);
      ctx.drawImage(qrSq, 110, 70, 680, 680);
      ctx.fillStyle = theme.primary;
      ctx.font = '800 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(state.shopTitle, c.width / 2, 825, 800);
      ctx.fillStyle = '#475569';
      ctx.font = '600 24px sans-serif';
      ctx.fillText(state.kind === 'upi' ? state.upiId : state.subtitle, c.width / 2, 885, 800);
    } else if (state.layout === 'stickers4') {
      c.width = A4_W; c.height = A4_H;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, A4_W, A4_H);
      const cw = 540, ch = 780;
      for (const [ox, oy] of [[60, 70], [640, 70], [60, 900], [640, 900]]) {
        ctx.fillStyle = theme.soft;
        drawRoundedRect(ctx, ox, oy, cw, ch, 24);
        ctx.fill();
        ctx.strokeStyle = theme.primary;
        ctx.lineWidth = 6;
        ctx.stroke();

        ctx.fillStyle = theme.primary;
        drawRoundedRect(ctx, ox, oy, cw, 110, 24);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 25px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(state.shopTitle, ox + cw / 2, oy + 65, cw - 36);

        ctx.fillStyle = '#ffffff';
        drawRoundedRect(ctx, ox + 55, oy + 145, cw - 110, cw - 110, 18);
        ctx.fill();
        ctx.drawImage(qrSq, ox + 75, oy + 165, cw - 150, cw - 150);

        ctx.fillStyle = theme.dark;
        ctx.font = '700 24px sans-serif';
        ctx.fillText(state.kind === 'upi' ? state.upiId : state.subtitle, ox + cw / 2, oy + 645, cw - 40);
        ctx.fillStyle = '#475569';
        ctx.font = '600 18px sans-serif';
        ctx.fillText(state.subtitle, ox + cw / 2, oy + 695, cw - 40);
      }
    } else {
      c.width = A4_W; c.height = A4_H;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = theme.soft;
      ctx.fillRect(0, 0, A4_W, A4_H);

      ctx.fillStyle = theme.primary;
      ctx.fillRect(0, 0, A4_W, 290);
      if (state.logoImg) {
        ctx.fillStyle = '#ffffff';
        drawRoundedRect(ctx, 64, 72, 136, 136, 20);
        ctx.fill();
        ctx.drawImage(state.logoImg, 74, 82, 116, 116);
      }

      const textX = state.logoImg ? A4_W / 2 + 55 : A4_W / 2;
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = '800 46px sans-serif';
      ctx.fillText(state.shopTitle, textX, 132, state.logoImg ? A4_W - 280 : A4_W - 100);
      ctx.font = '600 27px sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(state.kind === 'wifi' ? 'FREE SHOP WI-FI ACCESS' : state.kind === 'vcard' ? 'SAVE OUR CONTACT CARD' : 'INSTANT DIGITAL PAYMENT', textX, 206);

      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(15,23,42,0.14)';
      ctx.shadowBlur = 32;
      drawRoundedRect(ctx, 185, 360, 870, 960, 36);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = theme.primary;
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.drawImage(qrSq, 270, 420, 700, 700);
      ctx.fillStyle = theme.dark;
      ctx.font = '800 35px sans-serif';
      const midLine = state.kind === 'upi'
        ? `UPI ID: ${state.upiId}${Number(state.upiAmount) > 0 ? ` · ₹${state.upiAmount}` : ''}`
        : state.kind === 'wifi'
          ? `Wi-Fi: ${state.wifiSsid}  |  Pass: ${state.wifiAuth === 'nopass' ? 'Open' : state.wifiPass}`
          : state.kind === 'vcard'
            ? `${state.vcName} · ${state.vcPhone}`
            : state.urlText;
      ctx.fillText(midLine, A4_W / 2, 1215, 800);

      ctx.fillStyle = theme.primary;
      ctx.font = '700 25px sans-serif';
      ctx.fillText(state.subtitle, A4_W / 2, 1275, 800);

      ctx.fillStyle = theme.dark;
      drawRoundedRect(ctx, 185, 1390, 870, 120, 22);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 27px sans-serif';
      ctx.fillText(state.kind === 'upi' ? 'GPay  •  PhonePe  •  Paytm  •  BHIM UPI' : 'Open Phone Camera & Point at QR Code', A4_W / 2, 1460);
    }

    rendered = c;
    canvas.width = c.width;
    canvas.height = c.height;
    canvas.getContext('2d').drawImage(c, 0, 0);
    btnFit.classList.toggle('active', state.zoomMode === 'fit');
    btnFill.classList.toggle('active', state.zoomMode === 'fill');
    inpPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpPct.value = String(state.zoomPct);
    applyCanvasStageZoom({ stage, canvas, zoomMode: state.zoomMode, zoomPct: state.zoomPct });

    outTitle.textContent = `QR Studio · ${state.kind.toUpperCase()}`;
    outSpec.textContent = `${c.width}×${c.height} px`;
    footRight.textContent = state.layout === 'square' ? 'Square QR' : 'A4 Print Ready';
  }

  setActions([
    { id: 'btnQrPng', label: '↓ Save QR PNG', className: 'btn', onClick: () => downloadCanvasAsPng(rendered, `QR-${state.kind}.png`, toast) },
    { id: 'btnQrPrint', label: '🖨 Print (1)', className: 'btn', onClick: () => printCanvasSheets([rendered]).catch((e) => toast(e.message)) },
    { id: 'btnQrPdf', label: '↓ Save QR PDF', className: 'btn btn-primary', onClick: () => downloadCanvasAsPdf(rendered, `QR-${state.kind}.pdf`, toast).catch((e) => toast(e.message)) }
  ]);

  const togglePanels = () => {
    container.querySelector('#qrUpiFields').hidden = state.kind !== 'upi';
    container.querySelector('#qrWifiFields').hidden = state.kind !== 'wifi';
    container.querySelector('#qrUrlFields').hidden = state.kind !== 'url';
    container.querySelector('#qrVcardFields').hidden = state.kind !== 'vcard';
  };

  const bind = (sel, key, evt = 'input') => {
    const el = container.querySelector(sel);
    el.value = state[key];
    el.addEventListener(evt, () => { state[key] = el.value; togglePanels(); renderQr(); });
  };

  container.querySelector('#btnQrShopSettings').addEventListener('click', () => navigate('settings'));
  bind('#qrKind', 'kind', 'change');
  bind('#qrLayout', 'layout', 'change');
  bind('#qrTheme', 'theme', 'change');
  bind('#qrShopTitle', 'shopTitle');
  bind('#qrSubtitle', 'subtitle');
  bind('#qrUpiId', 'upiId');
  bind('#qrUpiName', 'upiName');
  bind('#qrUpiAmt', 'upiAmount');
  bind('#qrUpiNote', 'upiNote');
  bind('#qrWifiSsid', 'wifiSsid');
  bind('#qrWifiPass', 'wifiPass');
  bind('#qrWifiAuth', 'wifiAuth', 'change');
  const hidEl = container.querySelector('#qrWifiHidden');
  hidEl.addEventListener('change', () => { state.wifiHidden = hidEl.checked; renderQr(); });
  bind('#qrUrlText', 'urlText');
  bind('#qrVcName', 'vcName');
  bind('#qrVcPhone', 'vcPhone');
  bind('#qrVcOrg', 'vcOrg');
  bind('#qrVcAddr', 'vcAddr');

  wireZoomToolbar({ btnFit, btnFill, btnOut, btnIn, inpPct, stage, getState: () => state, onChange: renderQr });
  togglePanels();
  renderQr();

  if (shop.logoDataUrl) {
    loadImageFromSrc(shop.logoDataUrl).then((img) => { state.logoImg = img; renderQr(); }).catch(() => {});
  }
}

import { A4_H, A4_W, drawRoundedRect, drawWrappedLines } from './canvas-utils.js';
import { drawQrToCanvas } from './qr-encoder.js';

export const POSTER_THEMES = {
  indigo: { label: 'Royal Blue', primary: '#1d4ed8', dark: '#0f172a', soft: '#eff6ff', badge: '#dbeafe' },
  teal: { label: 'Emerald Teal', primary: '#0f766e', dark: '#064e3b', soft: '#ecfdf5', badge: '#d1fae5' },
  crimson: { label: 'Studio Red', primary: '#be123c', dark: '#4c0519', soft: '#fff1f2', badge: '#ffe4e6' },
  gold: { label: 'Premium Gold', primary: '#b45309', dark: '#27272a', soft: '#fffbeb', badge: '#fef3c7' }
};

/**
 * Generates an A4 wall-mountable Cyber Cafe Service Rate List Poster canvas (1240x1754 px).
 */
export function renderRateListPosterCanvas(shop, {
  themeId = 'indigo',
  posterTitle = 'OFFICIAL SERVICE RATE LIST',
  showUpiQr = true,
  logoImg = null
} = {}) {
  const theme = POSTER_THEMES[themeId] || POSTER_THEMES.indigo;
  const c = document.createElement('canvas');
  c.width = A4_W;
  c.height = A4_H;
  const ctx = c.getContext('2d', { alpha: false });

  ctx.fillStyle = theme.soft;
  ctx.fillRect(0, 0, A4_W, A4_H);

  // Outer wall-poster border
  ctx.strokeStyle = theme.primary;
  ctx.lineWidth = 8;
  ctx.strokeRect(26, 26, A4_W - 52, A4_H - 52);

  // Header Banner
  ctx.fillStyle = theme.primary;
  ctx.fillRect(26, 26, A4_W - 52, 265);

  if (logoImg) {
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, 64, 68, 150, 150, 22);
    ctx.fill();
    ctx.drawImage(logoImg, 74, 78, 130, 130);
  }

  const textCenterX = logoImg ? A4_W / 2 + 70 : A4_W / 2;
  const maxHeaderW = logoImg ? A4_W - 310 : A4_W - 140;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 44px sans-serif';
  ctx.fillText(String(shop.shopName || 'CYBER CAFE').toUpperCase(), textCenterX, 118, maxHeaderW);

  ctx.font = '600 22px sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText(shop.tagline || 'Online Forms · Printing · Passport Photos · PVC Cards', textCenterX, 164, maxHeaderW);
  ctx.font = '500 19px sans-serif';
  ctx.fillText(`${shop.address || ''}  ·  Mob: ${shop.phone || ''}`, textCenterX, 202, maxHeaderW);

  // Poster Title Pill overlapping header edge
  ctx.fillStyle = theme.dark;
  drawRoundedRect(ctx, A4_W / 2 - 330, 248, 660, 74, 37);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px sans-serif';
  ctx.fillText(String(posterTitle || 'SERVICE RATE LIST').toUpperCase(), A4_W / 2, 296, 620);

  // White Menu Card Container
  const services = Array.isArray(shop.quickServices) ? shop.quickServices : [];
  const cardX = 70;
  const cardY = 352;
  const cardW = A4_W - 140;
  const cardH = showUpiQr && shop.upiId ? 1055 : 1225;

  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
  ctx.shadowBlur = 24;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Table Head
  const headH = 64;
  ctx.fillStyle = theme.dark;
  drawRoundedRect(ctx, cardX, cardY, cardW, headH, 20);
  ctx.fill();
  ctx.fillRect(cardX, cardY + 34, cardW, 30);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.font = '800 22px sans-serif';
  ctx.fillText('SR.', cardX + 34, cardY + 41);
  ctx.fillText('CAFE SERVICE / DOCUMENT WORK', cardX + 105, cardY + 41);
  ctx.textAlign = 'right';
  ctx.fillText('PRICE / RATE', cardX + cardW - 38, cardY + 41);

  const availH = cardH - headH - 20;
  const maxRows = Math.max(1, services.length);
  const rowH = Math.min(82, Math.max(46, Math.floor(availH / maxRows)));
  const fontSize = rowH >= 70 ? 27 : rowH >= 56 ? 23 : 19;

  let ry = cardY + headH + 10;
  services.forEach((srv, idx) => {
    if (ry + rowH > cardY + cardH - 8) return;
    if (idx % 2 === 1) {
      ctx.fillStyle = theme.soft;
      ctx.fillRect(cardX + 12, ry, cardW - 24, rowH);
    }

    // Bottom subtle divider
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(cardX + 20, ry + rowH - 1, cardW - 40, 1);

    // Sr badge
    const midY = ry + rowH * 0.62;
    ctx.fillStyle = theme.badge;
    drawRoundedRect(ctx, cardX + 28, ry + rowH * 0.22, 46, rowH * 0.56, 10);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.dark;
    ctx.font = `800 ${Math.max(16, fontSize - 3)}px sans-serif`;
    ctx.fillText(String(idx + 1), cardX + 51, midY);

    // Service title
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${fontSize}px sans-serif`;
    ctx.fillText(String(srv.name || 'Service'), cardX + 105, midY, cardW - 320);

    // Price pill on right
    const priceText = `₹ ${Number(srv.rate || 0)}/-`;
    ctx.textAlign = 'right';
    ctx.fillStyle = theme.primary;
    ctx.font = `800 ${fontSize + 2}px sans-serif`;
    ctx.fillText(priceText, cardX + cardW - 38, midY);

    ry += rowH;
  });

  // Footer Bar with optional Scan & Pay UPI QR
  const footY = cardY + cardH + 26;
  const footH = A4_H - footY - 50;
  ctx.fillStyle = '#ffffff';
  drawRoundedRect(ctx, cardX, footY, cardW, footH, 22);
  ctx.fill();
  ctx.strokeStyle = theme.primary;
  ctx.lineWidth = 3;
  ctx.stroke();

  if (showUpiQr && shop.upiId) {
    const qrSz = Math.min(200, footH - 42);
    const upiUrl = `upi://pay?pa=${encodeURIComponent(shop.upiId)}&pn=${encodeURIComponent(shop.upiName || shop.shopName)}&cu=INR`;
    const qrc = document.createElement('canvas');
    drawQrToCanvas(qrc, upiUrl, { sizePx: qrSz, fg: theme.dark, bg: '#ffffff', quietModules: 2 });
    const qx = cardX + cardW - qrSz - 36;
    const qy = footY + (footH - qrSz) / 2;
    ctx.drawImage(qrc, qx, qy, qrSz, qrSz);

    ctx.textAlign = 'left';
    ctx.fillStyle = theme.dark;
    ctx.font = '800 28px sans-serif';
    ctx.fillText('FAST SERVICE & DIGITAL PAYMENTS', cardX + 34, footY + 62);
    ctx.fillStyle = '#334155';
    ctx.font = '500 20px sans-serif';
    drawWrappedLines(ctx, `Scan the UPI QR code with GPay, PhonePe, Paytm, or BHIM to pay instantly. UPI ID: ${shop.upiId}`, cardX + 34, footY + 106, cardW - qrSz - 110, 30);
    ctx.fillStyle = theme.primary;
    ctx.font = '700 20px sans-serif';
    ctx.fillText(`Helpline / WhatsApp: ${shop.phone || '—'}`, cardX + 34, footY + footH - 36);
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.dark;
    ctx.font = '800 26px sans-serif';
    ctx.fillText(`Visit ${shop.shopName} — Quality Printouts & Trusted Form Services`, A4_W / 2, footY + footH * 0.45);
    ctx.fillStyle = theme.primary;
    ctx.font = '600 21px sans-serif';
    ctx.fillText(`Mob: ${shop.phone || '—'}  |  ${shop.address || ''}`, A4_W / 2, footY + footH * 0.75);
  }

  return c;
}

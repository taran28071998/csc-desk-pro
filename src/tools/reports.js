import { printCanvasSheets } from '../core/pdf-builder.js';
import { drawQrToCanvas } from '../core/qr-encoder.js';
import {
  A4_H,
  A4_W,
  applyCanvasStageZoom,
  downloadCanvasAsPdf,
  downloadCanvasAsPng,
  drawRoundedRect,
  escapeHtml,
  loadImageFromSrc,
  wireZoomToolbar
} from '../core/canvas-utils.js';
import {
  computeBillBreakdown,
  getRecentBills,
  getShopSettings,
  recordRecentBill
} from '../core/shop-settings.js';

function inr(n) {
  return `₹${Number(n || 0).toFixed(2)}`;
}

function inrShort(n) {
  return `₹${Number(n || 0).toFixed(0)}`;
}

/**
 * Normalizes bill dates ("DD/MM/YYYY", "DD-MM-YYYY", or "YYYY-MM-DD") -> "YYYY-MM-DD".
 */
function toYmd(raw) {
  const s = String(raw || '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return '';
}

function ymdToDmy(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (ymd || '');
}

function monthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return ym || '';
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[Math.max(0, Math.min(11, Number(m[2]) - 1))]} ${m[1]}`;
}

function downloadCsv(filename, headerRow, dataRows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headerRow.map(esc).join(','), ...dataRows.map((r) => r.map(esc).join(','))];
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function mountReportsTool(container, { navigate, setActions, toast }) {
  const shop = getShopSettings();
  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const curMonth = todayYmd.slice(0, 7);
  const defaultBank = (Array.isArray(shop.upiAccounts) && shop.upiAccounts[0]) || 'Primary Shop UPI';

  const startTab = sessionStorage.getItem('openReportTabOnce');
  if (startTab) sessionStorage.removeItem('openReportTabOnce');

  const state = {
    tab: startTab === 'month' || startTab === 'customers' ? startTab : 'day', // 'day' | 'month' | 'customers'
    dayDate: todayYmd,
    openingCash: 0,
    dayExpense: 0,
    monthYm: curMonth,
    custSearch: '',
    custDueOnly: false,
    selectedCustKey: '',
    pageIdx: 0,
    zoomMode: 'fit',
    zoomPct: 100,
    logoImg: null
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <div>
              <strong style="font-size:13px; display:block;">Customer Records &amp; Collection Reports</strong>
              <span style="font-size:11px; color:var(--text-muted);">Day-wise, Monthly &amp; Customer Khata Statements</span>
            </div>
            <button type="button" class="btn btn-sm" id="btnRepNewBill">+ Bill / Collect</button>
          </div>
          <div class="mode-tabs" id="repModeTabs">
            <button type="button" class="mode-tab ${state.tab === 'day' ? 'active' : ''}" data-tab="day">📅 Day-Wise</button>
            <button type="button" class="mode-tab ${state.tab === 'month' ? 'active' : ''}" data-tab="month">📆 Monthly</button>
            <button type="button" class="mode-tab ${state.tab === 'customers' ? 'active' : ''}" data-tab="customers">👥 Customers</button>
          </div>
        </div>

        <!-- TAB 1: DAY-WISE REPORT -->
        <div id="repPanelDay" style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:9px;">
            <div style="display:grid; grid-template-columns:1fr auto; gap:8px; align-items:end;">
              <div class="field">
                <label for="repDayDate">Select Date</label>
                <input type="date" id="repDayDate" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
              </div>
              <button type="button" class="btn btn-sm" id="btnRepDayToday">Today</button>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <div class="field"><label for="repOpeningCash">Opening Cash ₹</label><input type="number" id="repOpeningCash" min="0" value="0" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
              <div class="field"><label for="repDayExpense">Cash Expenses ₹</label><input type="number" id="repDayExpense" min="0" value="0" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            </div>
            <div id="repDayStatsGrid" style="display:grid; grid-template-columns:repeat(2,1fr); gap:6px; font-size:11.5px;"></div>
            <div id="repDayBankLine" style="font-size:11px; color:var(--text-muted);"></div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; padding-top:4px; border-top:1px dashed var(--border);">
              <strong id="repDayClosingLbl" style="font-size:12px; color:#059669;">Closing Drawer Cash: ₹0</strong>
              <button type="button" class="btn btn-sm" id="btnRepDayCsv">📊 Export Day CSV</button>
            </div>
          </div>

          <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:6px;">
            <strong style="font-size:12px;">Entries on Selected Day (<span id="repDayEntryCnt">0</span>)</strong>
            <div id="repDayEntriesList" style="display:flex; flex-direction:column; gap:5px; max-height:240px; overflow-y:auto; font-size:11.5px; color:var(--text-muted);"></div>
          </div>
        </div>

        <!-- TAB 2: MONTHLY REPORT -->
        <div id="repPanelMonth" hidden style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:9px;">
            <div style="display:grid; grid-template-columns:1fr auto; gap:8px; align-items:end;">
              <div class="field">
                <label for="repMonthPick">Select Month &amp; Year</label>
                <input type="month" id="repMonthPick" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
              </div>
              <button type="button" class="btn btn-sm" id="btnRepCurMonth">This Month</button>
            </div>
            <div id="repMonthStatsGrid" style="display:grid; grid-template-columns:repeat(2,1fr); gap:6px; font-size:11.5px;"></div>
            <div id="repMonthBankLine" style="font-size:11px; color:var(--text-muted);"></div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; padding-top:4px; border-top:1px dashed var(--border);">
              <span id="repMonthGstLbl" style="font-size:11.5px; color:var(--text-muted);">GST Invoices: 0</span>
              <button type="button" class="btn btn-sm" id="btnRepMonthCsv">📊 Export Monthly CSV</button>
            </div>
          </div>

          <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:6px;">
            <strong style="font-size:12px;">Day-by-Day Summary (<span id="repMonthDaysCnt">0</span> active days)</strong>
            <div id="repMonthDaysList" style="display:flex; flex-direction:column; gap:5px; max-height:250px; overflow-y:auto; font-size:11.5px; color:var(--text-muted);"></div>
          </div>
        </div>

        <!-- TAB 3: CUSTOMER RECORDS & PARTY LEDGER -->
        <div id="repPanelCustomers" hidden style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:8px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:12.5px;">Saved Customer Records (<span id="repCustCnt">0</span>)</strong>
              <button type="button" class="btn btn-sm" id="btnRepCustCsv">📊 All Customers CSV</button>
            </div>
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
              <input type="text" id="repCustSearch" placeholder="Search name or mobile..." style="flex:1; min-width:140px; padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
              <label class="page-check" style="font-size:11.5px;"><input type="checkbox" id="repCustDueOnly" /> Pending Due Only</label>
            </div>
            <div id="repCustList" style="display:flex; flex-direction:column; gap:6px; max-height:280px; overflow-y:auto; font-size:11.5px; color:var(--text-muted);"></div>
          </div>

          <div class="card" id="repCustDetailCard" hidden style="padding:12px; display:flex; flex-direction:column; gap:8px;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
              <div>
                <strong id="repSelCustName" style="font-size:13px; display:block;">Customer Ledger</strong>
                <span id="repSelCustMeta" style="font-size:11px; color:var(--text-muted);">—</span>
              </div>
              <button type="button" class="btn btn-sm" id="btnRepCustWa">💬 WhatsApp Due</button>
            </div>
            <div id="repCustSettleBar" hidden style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; padding:7px 9px; border-radius:8px; background:var(--surface-2); border:1px solid var(--border);">
              <span id="repSelCustDueBadge" style="font-size:12px; font-weight:700; color:#dc2626; flex:1;">Due: ₹0</span>
              <button type="button" class="btn btn-sm" id="btnRepCustPayCash">💵 Clear Cash</button>
              <button type="button" class="btn btn-sm btn-primary" id="btnRepCustPayUpi">📲 Clear UPI</button>
            </div>
            <button type="button" class="btn btn-sm" id="btnRepCustStmtCsv">📊 Export This Customer Ledger CSV</button>
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <strong id="repOutTitle" style="font-size:12.5px;">A4 Report Preview</strong>
            <span id="repOutSpec" style="font-size:11.5px; color:var(--text-muted);">—</span>
          </div>
          <div class="toolbar-group" style="gap:6px;">
            <div id="repPageBar" hidden style="display:inline-flex; align-items:center; gap:4px;">
              <button type="button" class="btn btn-sm" id="btnRepPrevPg">◀</button>
              <span id="repPgLbl" style="font-size:11.5px; font-weight:600;">1/1</span>
              <button type="button" class="btn btn-sm" id="btnRepNextPg">▶</button>
            </div>
            <div class="zoom-bar" role="group" aria-label="Report Zoom">
              <button type="button" class="btn btn-sm active" id="repZoomFit">Fit</button>
              <button type="button" class="btn btn-sm" id="repZoomFill">Fill</button>
              <button type="button" class="btn btn-sm" id="repZoomOut">−</button>
              <label class="zoom-input-wrap" title="Custom zoom %">
                <input type="number" id="repZoomPct" class="zoom-input" min="25" max="400" step="5" value="100" list="zoomPresetsRep" aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsRep"><option value="50"></option><option value="100"></option><option value="150"></option></datalist>
              <button type="button" class="btn btn-sm" id="repZoomIn">+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="repStage">
          <div class="crop-canvas-wrap">
            <canvas id="repCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot">
          <span id="repFootLeft">Official A4 Collection &amp; Khata Report</span>
          <span id="repFootRight">A4 (1240×1754 px)</span>
        </div>
      </div>
    </div>
  `;

  const stage = container.querySelector('#repStage');
  const canvas = container.querySelector('#repCanvas');
  const btnFit = container.querySelector('#repZoomFit');
  const btnFill = container.querySelector('#repZoomFill');
  const btnOut = container.querySelector('#repZoomOut');
  const btnIn = container.querySelector('#repZoomIn');
  const inpPct = container.querySelector('#repZoomPct');
  const modeTabs = container.querySelector('#repModeTabs');

  let reportSheets = [document.createElement('canvas')];

  function aggregateCustomerRecords() {
    const map = new Map();
    for (const b of getRecentBills()) {
      const rawName = String(b?.custName || '').trim() || 'Walk-in Customer';
      const phone = String(b?.custPhone || '').trim();
      const key = `${rawName.toLowerCase()}||${phone}`;
      const bd = computeBillBreakdown(b);
      const ymd = toYmd(b.invoiceDate);
      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          name: rawName,
          phone,
          visits: 0,
          totalBilled: 0,
          cashPaid: 0,
          upiPaid: 0,
          dueAmount: 0,
          lastYmd: ymd,
          lastDate: b.invoiceDate || '',
          banks: new Set(),
          bills: []
        };
        map.set(key, entry);
      }
      entry.visits += 1;
      entry.totalBilled += bd.total;
      entry.cashPaid += bd.cash;
      entry.upiPaid += bd.upi;
      entry.dueAmount += bd.due;
      if (b.upiAccount) entry.banks.add(b.upiAccount);
      if (ymd && ymd > entry.lastYmd) {
        entry.lastYmd = ymd;
        entry.lastDate = b.invoiceDate;
      }
      entry.bills.push({ bill: b, bd, ymd });
    }
    return [...map.values()].sort((a, b) => (b.dueAmount - a.dueAmount) || b.lastYmd.localeCompare(a.lastYmd) || (b.totalBilled - a.totalBilled));
  }

  function summarizeRecords(records) {
    let total = 0, cash = 0, upi = 0, due = 0, gstCount = 0;
    const byBank = new Map();
    for (const r of records) {
      const bd = computeBillBreakdown(r);
      total += bd.total;
      cash += bd.cash;
      upi += bd.upi;
      due += bd.due;
      if (r.gstMode) gstCount += 1;
      if (bd.upi > 0) {
        const acct = (r.upiAccount || 'Primary Shop UPI').trim();
        byBank.set(acct, (byBank.get(acct) || 0) + bd.upi);
      }
    }
    return { total, cash, upi, due, gstCount, count: records.length, byBank };
  }

  function makeA4HeaderCanvas(s, titleText, subtitleText, pageLabel) {
    const c = document.createElement('canvas');
    c.width = A4_W;
    c.height = A4_H;
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, A4_W, A4_H);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.strokeRect(42, 40, A4_W - 84, A4_H - 80);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(42, 40, A4_W - 84, 148);
    let leftX = 74;
    if (state.logoImg) {
      ctx.fillStyle = '#ffffff';
      drawRoundedRect(ctx, 68, 56, 112, 112, 14);
      ctx.fill();
      ctx.drawImage(state.logoImg, 74, 62, 100, 100);
      leftX = 198;
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px sans-serif';
    ctx.fillText(s.shopName || 'CSC Desk Pro', leftX, 94, 640);
    ctx.font = '500 17px sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`${s.address || ''} · Mob: ${s.phone || ''}`, leftX, 126, 640);
    ctx.fillText(`Generated: ${new Date().toLocaleString('en-IN')}`, leftX, 154, 640);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '800 24px sans-serif';
    ctx.fillText(titleText, A4_W - 70, 96, 420);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 17px sans-serif';
    ctx.fillText(subtitleText, A4_W - 70, 128, 420);
    ctx.fillText(pageLabel, A4_W - 70, 156);

    ctx.fillStyle = '#64748b';
    ctx.font = '500 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('CSC Desk Pro · © Intellectual Technology (intellectualtechnology.in)', 68, A4_H - 58);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 16px sans-serif';
    ctx.fillText(`For ${s.shopName || 'Shop'} (${s.signatory || 'Authorized Signatory'})`, A4_W - 70, A4_H - 58, 460);

    return { c, ctx };
  }

  function drawKpiBoxes(ctx, y, cards) {
    const gap = 14;
    const totalW = A4_W - 136;
    const w = (totalW - gap * (cards.length - 1)) / cards.length;
    cards.forEach((k, idx) => {
      const x = 68 + idx * (w + gap);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x, y, w, 84);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, 84);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#64748b';
      ctx.font = '700 14px sans-serif';
      ctx.fillText(k.label, x + 12, y + 26, w - 24);
      ctx.fillStyle = k.color || '#0f172a';
      ctx.font = '800 24px sans-serif';
      ctx.fillText(k.value, x + 12, y + 60, w - 24);
    });
  }

  function drawTableOnCanvas(ctx, startY, columns, rows, emptyMsg) {
    const x = 68;
    const w = A4_W - 136;
    const rowH = 42;
    let y = startY;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, w, rowH);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px sans-serif';
    let cx = x + 12;
    for (const col of columns) {
      ctx.textAlign = col.align || 'left';
      const drawX = col.align === 'right' ? (cx + col.w - 10) : cx;
      ctx.fillText(col.label, drawX, y + 27, col.w - 8);
      cx += col.w;
    }
    y += rowH;

    if (!rows.length) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x, y, w, 54);
      ctx.strokeStyle = '#e2e8f0';
      ctx.strokeRect(x, y, w, 54);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#64748b';
      ctx.font = '600 16px sans-serif';
      ctx.fillText(emptyMsg, x + w / 2, y + 34);
      return y + 54;
    }

    rows.forEach((r, idx) => {
      ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillRect(x, y, w, rowH);
      ctx.strokeStyle = '#e2e8f0';
      ctx.strokeRect(x, y, w, rowH);
      let rx = x + 12;
      columns.forEach((col, cIdx) => {
        ctx.textAlign = col.align || 'left';
        const val = r[cIdx];
        ctx.fillStyle = (col.colorFn ? col.colorFn(val, r) : null) || '#0f172a';
        ctx.font = col.bold ? '700 15px sans-serif' : '500 15px sans-serif';
        const drawX = col.align === 'right' ? (rx + col.w - 10) : rx;
        ctx.fillText(String(val ?? ''), drawX, y + 27, col.w - 8);
        rx += col.w;
      });
      y += rowH;
    });
    return y;
  }

  function buildDayReportSheets() {
    const s = getShopSettings();
    const targetDmy = ymdToDmy(state.dayDate);
    const records = getRecentBills().filter((b) => toYmd(b.invoiceDate) === state.dayDate).reverse();
    const sum = summarizeRecords(records);
    const openCash = Math.max(0, Number(state.openingCash) || 0);
    const expense = Math.max(0, Number(state.dayExpense) || 0);
    const closingCash = openCash + sum.cash - expense;

    const perPage = 23;
    const totalPages = Math.max(1, Math.ceil(records.length / perPage));
    const sheets = [];

    for (let pg = 0; pg < totalPages; pg++) {
      const { c, ctx } = makeA4HeaderCanvas(
        s,
        'DAY-WISE COLLECTION REPORT',
        `Date: ${targetDmy} · Entries: ${sum.count}`,
        `Page ${pg + 1} of ${totalPages}`
      );
      let y = 212;
      if (pg === 0) {
        drawKpiBoxes(ctx, y, [
          { label: 'TOTAL BILLED', value: inrShort(sum.total), color: '#0f172a' },
          { label: 'CASH COLLECTED', value: inrShort(sum.cash), color: '#047857' },
          { label: 'UPI / BANK', value: inrShort(sum.upi), color: '#1d4ed8' },
          { label: 'PENDING DUE (KHATA)', value: inrShort(sum.due), color: sum.due > 0 ? '#dc2626' : '#64748b' }
        ]);
        y += 102;

        // Bank breakdown & Cash Drawer Tally bar
        ctx.fillStyle = '#eff6ff';
        ctx.fillRect(68, y, A4_W - 136, 62);
        ctx.strokeStyle = '#bfdbfe';
        ctx.strokeRect(68, y, A4_W - 136, 62);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#1e3a8a';
        ctx.font = '700 15px sans-serif';
        ctx.fillText(
          `Cash Drawer Tally: Opening ${inrShort(openCash)} + Cash Sales ${inrShort(sum.cash)} − Expenses ${inrShort(expense)} = Closing Cash ${inrShort(closingCash)}`,
          84, y + 25, A4_W - 168
        );
        const banksText = sum.byBank.size
          ? [...sum.byBank.entries()].map(([b, a]) => `${b}: ${inrShort(a)}`).join('  |  ')
          : 'No UPI bank receipts on this date';
        ctx.fillStyle = '#334155';
        ctx.font = '600 14px sans-serif';
        ctx.fillText(`UPI Bank Accounts: ${banksText}`, 84, y + 49, A4_W - 168);
        y += 80;
      }

      const slice = records.slice(pg * perPage, (pg + 1) * perPage);
      const cols = [
        { label: 'BILL #', w: 120, bold: true },
        { label: 'CUSTOMER & MOBILE', w: 300 },
        { label: 'BANK / MODE', w: 230 },
        { label: 'CASH', w: 105, align: 'right', colorFn: () => '#047857' },
        { label: 'UPI', w: 105, align: 'right', colorFn: () => '#1d4ed8' },
        { label: 'DUE', w: 105, align: 'right', colorFn: (v) => (v !== '₹0' ? '#dc2626' : '#64748b') },
        { label: 'TOTAL', w: 115, align: 'right', bold: true }
      ];
      const rows = slice.map((r) => {
        const bd = computeBillBreakdown(r);
        const cust = r.custPhone ? `${r.custName || 'Walk-in'} (${r.custPhone})` : (r.custName || 'Walk-in');
        const modeTxt = bd.upi > 0 ? (r.upiAccount || r.payMode || 'UPI') : (r.payMode || 'Cash');
        return [r.invoiceNo || '', cust, modeTxt, inrShort(bd.cash), inrShort(bd.upi), inrShort(bd.due), inrShort(bd.total)];
      });
      drawTableOnCanvas(ctx, y, cols, rows, `No bills or collections recorded for ${targetDmy}`);
      sheets.push(c);
    }
    return { sheets, records, sum, closingCash, targetDmy };
  }

  function buildMonthReportSheets() {
    const s = getShopSettings();
    const ym = state.monthYm || curMonth;
    const records = getRecentBills().filter((b) => toYmd(b.invoiceDate).startsWith(ym));
    const sum = summarizeRecords(records);

    // Group day-by-day chronologically
    const dayMap = new Map();
    for (const r of records) {
      const d = toYmd(r.invoiceDate);
      if (!dayMap.has(d)) dayMap.set(d, { ymd: d, dmy: ymdToDmy(d), count: 0, cash: 0, upi: 0, due: 0, total: 0 });
      const row = dayMap.get(d);
      const bd = computeBillBreakdown(r);
      row.count += 1;
      row.cash += bd.cash;
      row.upi += bd.upi;
      row.due += bd.due;
      row.total += bd.total;
    }
    const dayRows = [...dayMap.values()].sort((a, b) => a.ymd.localeCompare(b.ymd));

    const perPage = 23;
    const totalPages = Math.max(1, Math.ceil(dayRows.length / perPage));
    const sheets = [];

    for (let pg = 0; pg < totalPages; pg++) {
      const { c, ctx } = makeA4HeaderCanvas(
        s,
        'MONTHLY COLLECTION REPORT',
        `Month: ${monthLabel(ym)} · Active Days: ${dayRows.length}`,
        `Page ${pg + 1} of ${totalPages}`
      );
      let y = 212;
      if (pg === 0) {
        drawKpiBoxes(ctx, y, [
          { label: 'MONTHLY REVENUE', value: inrShort(sum.total), color: '#0f172a' },
          { label: 'CASH COLLECTED', value: inrShort(sum.cash), color: '#047857' },
          { label: 'UPI / BANK', value: inrShort(sum.upi), color: '#1d4ed8' },
          { label: 'PENDING DUE', value: inrShort(sum.due), color: sum.due > 0 ? '#dc2626' : '#64748b' }
        ]);
        y += 102;

        ctx.fillStyle = '#eff6ff';
        ctx.fillRect(68, y, A4_W - 136, 62);
        ctx.strokeStyle = '#bfdbfe';
        ctx.strokeRect(68, y, A4_W - 136, 62);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#1e3a8a';
        ctx.font = '700 15px sans-serif';
        const avg = sum.count ? (sum.total / sum.count) : 0;
        ctx.fillText(
          `Transactions: ${sum.count}  ·  Avg Ticket: ${inrShort(avg)}  ·  GST Bills: ${sum.gstCount}`,
          84, y + 25, A4_W - 168
        );
        const banksText = sum.byBank.size
          ? [...sum.byBank.entries()].map(([b, a]) => `${b}: ${inrShort(a)}`).join('  |  ')
          : 'No UPI bank receipts this month';
        ctx.fillStyle = '#334155';
        ctx.font = '600 14px sans-serif';
        ctx.fillText(`Monthly UPI Bank Totals: ${banksText}`, 84, y + 49, A4_W - 168);
        y += 80;
      }

      const slice = dayRows.slice(pg * perPage, (pg + 1) * perPage);
      const cols = [
        { label: 'DATE', w: 220, bold: true },
        { label: 'BILLS / ENTRIES', w: 180, align: 'right' },
        { label: 'CASH', w: 170, align: 'right', colorFn: () => '#047857' },
        { label: 'UPI / BANK', w: 170, align: 'right', colorFn: () => '#1d4ed8' },
        { label: 'PENDING DUE', w: 170, align: 'right', colorFn: (v) => (v !== '₹0' ? '#dc2626' : '#64748b') },
        { label: 'DAY TOTAL', w: 170, align: 'right', bold: true }
      ];
      const rows = slice.map((d) => [d.dmy, String(d.count), inrShort(d.cash), inrShort(d.upi), inrShort(d.due), inrShort(d.total)]);
      drawTableOnCanvas(ctx, y, cols, rows, `No collections recorded for ${monthLabel(ym)}`);
      sheets.push(c);
    }
    return { sheets, records, dayRows, sum, ym };
  }

  function buildCustomerStatementSheets(cust) {
    const s = getShopSettings();
    if (!cust) {
      const { c, ctx } = makeA4HeaderCanvas(s, 'CUSTOMER RECORDS DIRECTORY', 'Select a customer on the left', 'Page 1 of 1');
      ctx.fillStyle = '#64748b';
      ctx.font = '600 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Save a bill or collection to view Customer Ledger & Khata Statements.', A4_W / 2, 420);
      return [c];
    }

    const txRows = [...cust.bills].sort((a, b) => a.ymd.localeCompare(b.ymd));
    const perPage = 21;
    const totalPages = Math.max(1, Math.ceil(txRows.length / perPage));
    const sheets = [];

    for (let pg = 0; pg < totalPages; pg++) {
      const { c, ctx } = makeA4HeaderCanvas(
        s,
        'CUSTOMER LEDGER / KHATA',
        `${cust.name} · Mob: ${cust.phone || '—'}`,
        `Page ${pg + 1} of ${totalPages}`
      );
      let y = 212;
      if (pg === 0) {
        drawKpiBoxes(ctx, y, [
          { label: 'TOTAL BILLED', value: inrShort(cust.totalBilled), color: '#0f172a' },
          { label: 'CASH PAID', value: inrShort(cust.cashPaid), color: '#047857' },
          { label: 'UPI PAID', value: inrShort(cust.upiPaid), color: '#1d4ed8' },
          { label: 'BALANCE DUE', value: inrShort(cust.dueAmount), color: cust.dueAmount > 0 ? '#dc2626' : '#059669' }
        ]);
        y += 104;
      }

      const slice = txRows.slice(pg * perPage, (pg + 1) * perPage);
      const cols = [
        { label: 'DATE', w: 135 },
        { label: 'REF #', w: 130, bold: true },
        { label: 'PARTICULARS', w: 345 },
        { label: 'CASH', w: 115, align: 'right', colorFn: () => '#047857' },
        { label: 'UPI / BANK', w: 125, align: 'right', colorFn: () => '#1d4ed8' },
        { label: 'DUE', w: 115, align: 'right', colorFn: (v) => (v !== '₹0' ? '#dc2626' : '#64748b') },
        { label: 'AMOUNT', w: 115, align: 'right', bold: true }
      ];
      const rows = slice.map(({ bill, bd }) => {
        const desc = (bill.items || []).map((it) => it.desc).join(', ') || 'Counter Collection';
        return [bill.invoiceDate || '', bill.invoiceNo || '', desc, inrShort(bd.cash), inrShort(bd.upi), inrShort(bd.due), inrShort(bd.total)];
      });
      y = drawTableOnCanvas(ctx, y, cols, rows, 'No transactions for this customer.');

      if (pg === totalPages - 1 && cust.dueAmount > 0.009 && s.upiId && y < A4_H - 280) {
        const upiUrl = `upi://pay?pa=${encodeURIComponent(s.upiId)}&pn=${encodeURIComponent(s.upiName || s.shopName)}&am=${cust.dueAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Due-${cust.name}`)}`;
        const qrc = document.createElement('canvas');
        drawQrToCanvas(qrc, upiUrl, { sizePx: 140, fg: '#0f172a', bg: '#ffffff', quietModules: 2 });
        ctx.drawImage(qrc, 68, y + 22, 140, 140);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 18px sans-serif';
        ctx.fillText(`Scan QR to Pay Pending Due: ${inr(cust.dueAmount)}`, 224, y + 72);
        ctx.fillStyle = '#475569';
        ctx.font = '500 15px sans-serif';
        ctx.fillText(`UPI ID: ${s.upiId}`, 224, y + 102);
      }

      sheets.push(c);
    }
    return sheets;
  }

  function renderAll() {
    const isDay = state.tab === 'day';
    const isMonth = state.tab === 'month';
    const isCust = state.tab === 'customers';
    container.querySelector('#repPanelDay').hidden = !isDay;
    container.querySelector('#repPanelMonth').hidden = !isMonth;
    container.querySelector('#repPanelCustomers').hidden = !isCust;
    modeTabs.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));

    const customers = aggregateCustomerRecords();
    if (isDay) {
      const res = buildDayReportSheets();
      reportSheets = res.sheets;
      const box = (lbl, val, col) => `<div style="padding:6px 8px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);"><div style="font-size:10.5px; color:var(--text-muted);">${lbl}</div><strong style="font-size:13px; color:${col};">${val}</strong></div>`;
      container.querySelector('#repDayStatsGrid').innerHTML =
        box(`Billed (${res.sum.count})`, inrShort(res.sum.total), 'var(--text)') +
        box('Cash Collected', inrShort(res.sum.cash), '#059669') +
        box('UPI / Bank', inrShort(res.sum.upi), '#2563eb') +
        box('Pending Due', inrShort(res.sum.due), res.sum.due > 0 ? '#dc2626' : 'var(--text-muted)');
      container.querySelector('#repDayBankLine').textContent = res.sum.byBank.size
        ? `UPI Banks: ${[...res.sum.byBank.entries()].map(([k, v]) => `${k} ${inrShort(v)}`).join(' · ')}`
        : 'UPI Banks: None on selected date';
      container.querySelector('#repDayClosingLbl').textContent = `Closing Drawer Cash: ${inrShort(res.closingCash)}`;
      container.querySelector('#repDayEntryCnt').textContent = String(res.records.length);

      const listEl = container.querySelector('#repDayEntriesList');
      listEl.innerHTML = '';
      if (!res.records.length) {
        listEl.textContent = `No transactions on ${res.targetDmy}.`;
      } else {
        for (const r of res.records) {
          const bd = computeBillBreakdown(r);
          const item = document.createElement('div');
          item.style.cssText = 'display:flex; justify-content:space-between; align-items:center; padding:5px 7px; border-radius:7px; border:1px solid var(--border); background:var(--surface-2);';
          item.innerHTML = `<span><strong style="color:var(--text);">${escapeHtml(r.invoiceNo)}</strong> · ${escapeHtml(r.custName || 'Walk-in')}</span><span style="font-weight:700;">${inrShort(bd.total)} ${bd.due > 0 ? `<span style="color:#dc2626;">(Due ${inrShort(bd.due)})</span>` : ''}</span>`;
          listEl.appendChild(item);
        }
      }
      container.querySelector('#repOutTitle').textContent = `Day-Wise Report · ${res.targetDmy}`;
      container.querySelector('#repOutSpec').textContent = `${res.sum.count} entries · Total ${inrShort(res.sum.total)}`;
    } else if (isMonth) {
      const res = buildMonthReportSheets();
      reportSheets = res.sheets;
      const box = (lbl, val, col) => `<div style="padding:6px 8px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);"><div style="font-size:10.5px; color:var(--text-muted);">${lbl}</div><strong style="font-size:13px; color:${col};">${val}</strong></div>`;
      container.querySelector('#repMonthStatsGrid').innerHTML =
        box(`Revenue (${res.sum.count})`, inrShort(res.sum.total), 'var(--text)') +
        box('Monthly Cash', inrShort(res.sum.cash), '#059669') +
        box('Monthly UPI', inrShort(res.sum.upi), '#2563eb') +
        box('Monthly Due', inrShort(res.sum.due), res.sum.due > 0 ? '#dc2626' : 'var(--text-muted)');
      container.querySelector('#repMonthBankLine').textContent = res.sum.byBank.size
        ? `UPI Banks: ${[...res.sum.byBank.entries()].map(([k, v]) => `${k} ${inrShort(v)}`).join(' · ')}`
        : 'UPI Banks: None this month';
      container.querySelector('#repMonthGstLbl').textContent = `GST Invoices: ${res.sum.gstCount} · Active Days: ${res.dayRows.length}`;
      container.querySelector('#repMonthDaysCnt').textContent = String(res.dayRows.length);

      const dList = container.querySelector('#repMonthDaysList');
      dList.innerHTML = '';
      if (!res.dayRows.length) {
        dList.textContent = `No records found in ${monthLabel(res.ym)}.`;
      } else {
        for (const d of res.dayRows) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn btn-sm';
          b.style.cssText = 'display:flex; justify-content:space-between; width:100%;';
          b.innerHTML = `<span><b>${escapeHtml(d.dmy)}</b> (${d.count} bills)</span><span>Cash ${inrShort(d.cash)} · UPI ${inrShort(d.upi)} · <b>${inrShort(d.total)}</b></span>`;
          b.addEventListener('click', () => {
            state.tab = 'day';
            state.dayDate = d.ymd;
            container.querySelector('#repDayDate').value = d.ymd;
            state.pageIdx = 0;
            renderAll();
          });
          dList.appendChild(b);
        }
      }
      container.querySelector('#repOutTitle').textContent = `Monthly Report · ${monthLabel(res.ym)}`;
      container.querySelector('#repOutSpec').textContent = `${res.sum.count} entries · Total ${inrShort(res.sum.total)}`;
    } else {
      const q = state.custSearch.trim().toLowerCase();
      const filtered = customers.filter((c) => {
        if (state.custDueOnly && c.dueAmount <= 0.009) return false;
        if (!q) return true;
        return `${c.name} ${c.phone}`.toLowerCase().includes(q);
      });
      container.querySelector('#repCustCnt').textContent = String(filtered.length);
      if (!state.selectedCustKey || !filtered.some((c) => c.key === state.selectedCustKey)) {
        state.selectedCustKey = filtered[0]?.key || customers[0]?.key || '';
      }
      const selectedCust = customers.find((c) => c.key === state.selectedCustKey) || null;
      reportSheets = buildCustomerStatementSheets(selectedCust);

      const cList = container.querySelector('#repCustList');
      cList.innerHTML = '';
      if (!filtered.length) {
        cList.textContent = customers.length ? 'No matching customer record.' : 'No customer bills or collections recorded yet.';
      } else {
        for (const c of filtered) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `doc-item ${c.key === selectedCust?.key ? 'selected' : ''}`;
          btn.style.cssText = 'width:100%; text-align:left; cursor:pointer; display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 10px;';
          btn.innerHTML = `
            <div style="min-width:0;">
              <strong style="display:block; font-size:12.5px;">${escapeHtml(c.name)} ${c.phone ? `· ${escapeHtml(c.phone)}` : ''}</strong>
              <span style="font-size:11px; color:var(--text-muted);">${c.visits} visit(s) · Last: ${escapeHtml(c.lastDate || '—')} · Total: ${inrShort(c.totalBilled)}</span>
            </div>
            <span class="${c.dueAmount > 0.009 ? 'cust-ac-due' : 'nav-badge live'}">${c.dueAmount > 0.009 ? `Due ${inrShort(c.dueAmount)}` : 'Settled'}</span>
          `;
          btn.addEventListener('click', () => {
            state.selectedCustKey = c.key;
            state.pageIdx = 0;
            renderAll();
          });
          cList.appendChild(btn);
        }
      }

      const detailCard = container.querySelector('#repCustDetailCard');
      if (selectedCust) {
        detailCard.hidden = false;
        container.querySelector('#repSelCustName').textContent = `${selectedCust.name} ${selectedCust.phone ? `(${selectedCust.phone})` : ''}`;
        container.querySelector('#repSelCustMeta').textContent = `${selectedCust.visits} visit(s) · Billed ${inrShort(selectedCust.totalBilled)} · Cash ${inrShort(selectedCust.cashPaid)} · UPI ${inrShort(selectedCust.upiPaid)}`;
        const settleBar = container.querySelector('#repCustSettleBar');
        if (settleBar) settleBar.hidden = selectedCust.dueAmount <= 0.009;
        container.querySelector('#repSelCustDueBadge').textContent = `Open Due: ${inrShort(selectedCust.dueAmount)}`;
        container.querySelector('#repOutTitle').textContent = `Customer Ledger · ${selectedCust.name}`;
        container.querySelector('#repOutSpec').textContent = `${selectedCust.visits} transactions · Due ${inrShort(selectedCust.dueAmount)}`;
      } else {
        detailCard.hidden = true;
        container.querySelector('#repOutTitle').textContent = 'Customer Directory';
        container.querySelector('#repOutSpec').textContent = '0 customers';
      }
    }

    state.pageIdx = Math.max(0, Math.min(state.pageIdx, reportSheets.length - 1));
    const activeSheet = reportSheets[state.pageIdx];
    canvas.width = activeSheet.width;
    canvas.height = activeSheet.height;
    canvas.getContext('2d').drawImage(activeSheet, 0, 0);

    const pgBar = container.querySelector('#repPageBar');
    pgBar.hidden = reportSheets.length <= 1;
    container.querySelector('#repPgLbl').textContent = `${state.pageIdx + 1}/${reportSheets.length}`;

    btnFit.classList.toggle('active', state.zoomMode === 'fit');
    btnFill.classList.toggle('active', state.zoomMode === 'fill');
    inpPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpPct.value = String(state.zoomPct);
    applyCanvasStageZoom({ stage, canvas, zoomMode: state.zoomMode, zoomPct: state.zoomPct });

    const baseName = state.tab === 'day'
      ? `Day-Report-${state.dayDate}`
      : (state.tab === 'month' ? `Monthly-Report-${state.monthYm}` : `Customer-Ledger-${(customers.find((c) => c.key === state.selectedCustKey)?.name || 'Directory').replace(/\s+/g, '-')}`);
    setActions([
      {
        id: 'btnRepPng',
        label: '↓ Save PNG',
        className: 'btn',
        onClick: () => downloadCanvasAsPng(activeSheet, `${baseName}.png`, toast)
      },
      {
        id: 'btnRepPrint',
        label: `🖨 Print Report (${reportSheets.length})`,
        className: 'btn',
        onClick: () => printCanvasSheets(reportSheets).catch((e) => toast(e.message))
      },
      {
        id: 'btnRepPdf',
        label: `↓ Save Report PDF`,
        className: 'btn btn-primary',
        onClick: async () => {
          if (reportSheets.length === 1) {
            await downloadCanvasAsPdf(reportSheets[0], `${baseName}.pdf`, toast);
            return;
          }
          const { imagesToPdfBytes } = await import('../core/pdf-builder.js');
          const bytes = await imagesToPdfBytes(reportSheets.map((c) => ({ canvas: c, quality: 0.92 })));
          const blob = new Blob([bytes], { type: 'application/pdf' });
          const u = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = u;
          a.download = `${baseName}.pdf`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(u), 3000);
          toast(`Saved ${reportSheets.length}-page PDF!`);
        }
      }
    ]);
  }

  function settleSelectedCustomer(mode) {
    const cust = aggregateCustomerRecords().find((c) => c.key === state.selectedCustKey);
    if (!cust || cust.dueAmount <= 0.009) return;
    let cleared = 0;
    for (const { bill, bd } of cust.bills) {
      if (bd.due <= 0.009) continue;
      cleared += bd.due;
      if (mode === 'Cash') {
        recordRecentBill({
          ...bill,
          payMode: bd.upi > 0 ? 'Cash+UPI' : 'Cash',
          cashPaid: bd.cash + bd.due,
          upiPaid: bd.upi,
          dueAmount: 0
        });
      } else {
        recordRecentBill({
          ...bill,
          payMode: bd.cash > 0 ? 'Cash+UPI' : 'UPI',
          cashPaid: bd.cash,
          upiPaid: bd.upi + bd.due,
          upiAccount: bill.upiAccount || defaultBank,
          dueAmount: 0
        });
      }
    }
    toast(`Cleared ₹${cleared.toFixed(0)} due for ${cust.name} via ${mode}!`);
    renderAll();
  }

  // Wire controls
  container.querySelector('#repDayDate').value = state.dayDate;
  container.querySelector('#repMonthPick').value = state.monthYm;
  container.querySelector('#btnRepNewBill').addEventListener('click', () => navigate('bill-invoice'));
  modeTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.mode-tab[data-tab]');
    if (!b || b.dataset.tab === state.tab) return;
    state.tab = b.dataset.tab;
    state.pageIdx = 0;
    renderAll();
  });

  container.querySelector('#repDayDate').addEventListener('change', (e) => { state.dayDate = e.target.value || todayYmd; state.pageIdx = 0; renderAll(); });
  container.querySelector('#btnRepDayToday').addEventListener('click', () => { state.dayDate = todayYmd; container.querySelector('#repDayDate').value = todayYmd; state.pageIdx = 0; renderAll(); });
  container.querySelector('#repOpeningCash').addEventListener('input', (e) => { state.openingCash = Number(e.target.value) || 0; renderAll(); });
  container.querySelector('#repDayExpense').addEventListener('input', (e) => { state.dayExpense = Number(e.target.value) || 0; renderAll(); });

  container.querySelector('#repMonthPick').addEventListener('change', (e) => { state.monthYm = e.target.value || curMonth; state.pageIdx = 0; renderAll(); });
  container.querySelector('#btnRepCurMonth').addEventListener('click', () => { state.monthYm = curMonth; container.querySelector('#repMonthPick').value = curMonth; state.pageIdx = 0; renderAll(); });

  container.querySelector('#repCustSearch').addEventListener('input', (e) => { state.custSearch = e.target.value; renderAll(); });
  container.querySelector('#repCustDueOnly').addEventListener('change', (e) => { state.custDueOnly = e.target.checked; renderAll(); });
  container.querySelector('#btnRepCustPayCash').addEventListener('click', () => settleSelectedCustomer('Cash'));
  container.querySelector('#btnRepCustPayUpi').addEventListener('click', () => settleSelectedCustomer('UPI'));

  container.querySelector('#btnRepCustWa').addEventListener('click', () => {
    const cust = aggregateCustomerRecords().find((c) => c.key === state.selectedCustKey);
    if (!cust) return;
    const s = getShopSettings();
    const msg = [
      `*${s.shopName} — Account Summary*`,
      `Customer: ${cust.name}`,
      `Total Billed: ${inr(cust.totalBilled)} | Paid: ${inr(cust.cashPaid + cust.upiPaid)}`,
      cust.dueAmount > 0.009 ? `*Pending Balance Due: ${inr(cust.dueAmount)}*` : 'Status: All Paid (Nil Due)',
      s.upiId && cust.dueAmount > 0.009 ? `Pay via UPI: ${s.upiId}` : ''
    ].filter(Boolean).join('\n');
    const digits = cust.phone.replace(/\D/g, '');
    const waPhone = digits.length === 10 ? `91${digits}` : digits;
    window.open(waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
    toast('Opened WhatsApp customer statement!');
  });

  // CSV Exports
  container.querySelector('#btnRepDayCsv').addEventListener('click', () => {
    const records = getRecentBills().filter((b) => toYmd(b.invoiceDate) === state.dayDate);
    if (!records.length) { toast('No records on selected date.'); return; }
    downloadCsv(`Day-Collection-${state.dayDate}.csv`, ['BillNo', 'Date', 'Customer', 'Phone', 'Mode', 'UPIBank', 'CashPaid', 'UpiPaid', 'DueAmount', 'Total'],
      records.map((r) => {
        const bd = computeBillBreakdown(r);
        return [r.invoiceNo, r.invoiceDate, r.custName, r.custPhone, r.payMode, r.upiAccount || '', bd.cash.toFixed(2), bd.upi.toFixed(2), bd.due.toFixed(2), bd.total.toFixed(2)];
      }));
    toast(`Exported ${records.length} day entries to CSV!`);
  });

  container.querySelector('#btnRepMonthCsv').addEventListener('click', () => {
    const res = buildMonthReportSheets();
    if (!res.dayRows.length) { toast('No records in selected month.'); return; }
    downloadCsv(`Monthly-Collection-${res.ym}.csv`, ['Date', 'BillsCount', 'CashPaid', 'UpiPaid', 'PendingDue', 'DayTotal'],
      res.dayRows.map((d) => [d.dmy, d.count, d.cash.toFixed(2), d.upi.toFixed(2), d.due.toFixed(2), d.total.toFixed(2)]));
    toast(`Exported ${res.dayRows.length}-day monthly report CSV!`);
  });

  container.querySelector('#btnRepCustCsv').addEventListener('click', () => {
    const list = aggregateCustomerRecords();
    if (!list.length) { toast('No customer records yet.'); return; }
    downloadCsv(`Customer-Records-${todayYmd}.csv`, ['CustomerName', 'Phone', 'Visits', 'TotalBilled', 'CashPaid', 'UpiPaid', 'PendingDue', 'LastVisit', 'UPIBanks'],
      list.map((c) => [c.name, c.phone, c.visits, c.totalBilled.toFixed(2), c.cashPaid.toFixed(2), c.upiPaid.toFixed(2), c.dueAmount.toFixed(2), c.lastDate, [...c.banks].join('; ')]));
    toast(`Exported ${list.length} customer records to CSV!`);
  });

  container.querySelector('#btnRepCustStmtCsv').addEventListener('click', () => {
    const cust = aggregateCustomerRecords().find((c) => c.key === state.selectedCustKey);
    if (!cust) return;
    downloadCsv(`Ledger-${cust.name.replace(/\s+/g, '-')}.csv`, ['Date', 'RefNo', 'Particulars', 'CashPaid', 'UpiPaid', 'UPIBank', 'Due', 'Total'],
      cust.bills.map(({ bill, bd }) => [bill.invoiceDate, bill.invoiceNo, (bill.items || []).map((x) => x.desc).join('; '), bd.cash.toFixed(2), bd.upi.toFixed(2), bill.upiAccount || '', bd.due.toFixed(2), bd.total.toFixed(2)]));
    toast(`Exported ledger for ${cust.name}!`);
  });

  container.querySelector('#btnRepPrevPg').addEventListener('click', () => { state.pageIdx = Math.max(0, state.pageIdx - 1); renderAll(); });
  container.querySelector('#btnRepNextPg').addEventListener('click', () => { state.pageIdx = Math.min(reportSheets.length - 1, state.pageIdx + 1); renderAll(); });

  wireZoomToolbar({ btnFit, btnFill, btnOut, btnIn, inpPct, stage, getState: () => state, onChange: renderAll });

  const onSync = () => {
    if (!document.body.contains(container)) {
      window.removeEventListener('ccs-ledger-updated', onSync);
      return;
    }
    renderAll();
  };
  window.addEventListener('ccs-ledger-updated', onSync);

  if (shop.logoDataUrl) {
    loadImageFromSrc(shop.logoDataUrl).then((img) => { state.logoImg = img; renderAll(); }).catch(() => {});
  }
  renderAll();
}

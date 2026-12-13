import { printCanvasSheets } from '../core/pdf-builder.js';
import { drawQrToCanvas } from '../core/qr-encoder.js';
import { attachCustomerAutocomplete } from '../core/quick-ledger-popup.js';
import { renderRateListPosterCanvas } from '../core/rate-poster.js';
import {
  A4_H,
  A4_W,
  applyCanvasStageZoom,
  downloadCanvasAsPdf,
  downloadCanvasAsPng,
  drawRoundedRect,
  drawWrappedLines,
  escapeHtml,
  loadImageFromSrc,
  wireZoomToolbar
} from '../core/canvas-utils.js';
import {
  advanceInvoiceCounter,
  computeBillBreakdown,
  formatInvoiceNumber,
  getRecentBills,
  getShopSettings,
  recordRecentBill,
  subscribeShopSettings
} from '../core/shop-settings.js';

function formatInr(n) {
  return `₹${Number(n || 0).toFixed(2)}`;
}

export function mountBillInvoiceTool(container, { navigate, setActions, toast }) {
  const shop = getShopSettings();
  const todayStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const startPoster = sessionStorage.getItem('openRatePosterOnce') === '1';
  const startModeOnce = sessionStorage.getItem('openBillModeOnce');
  let prefillCust = null;
  try {
    const rawPre = sessionStorage.getItem('prefillBillCustomer');
    if (rawPre) { prefillCust = JSON.parse(rawPre); sessionStorage.removeItem('prefillBillCustomer'); }
  } catch { /* ignore */ }
  if (startPoster) sessionStorage.removeItem('openRatePosterOnce');
  if (startModeOnce) sessionStorage.removeItem('openBillModeOnce');

  const defaultBank = (Array.isArray(shop.upiAccounts) && shop.upiAccounts[0]) || 'Primary Shop UPI';

  const state = {
    mode: startPoster ? 'poster' : (startModeOnce === 'quick' ? 'quick' : 'bill'), // 'bill' | 'quick' | 'poster'
    zoomMode: 'fit',
    zoomPct: 100,
    invoiceNo: formatInvoiceNumber(shop),
    invoiceDate: todayStr,
    custName: prefillCust?.name || 'Rahul Kumar',
    custPhone: prefillCust?.phone ?? '98112 23344',
    paperLayout: 'a4',
    gstMode: !!shop.gstEnabled,
    gstRate: Number(shop.gstRate) || 18,
    payMode: 'UPI',
    upiAccount: defaultBank,
    splitCash: 0,
    splitUpi: 0,
    discount: 0,
    includePayQr: true,
    includeStampSign: true,
    // Quick Counter Collection state (no service name needed)
    qcCustName: prefillCust?.name || '',
    qcCustPhone: prefillCust?.phone || '',
    qcAmount: 100,
    qcNote: '',
    qcCashPaid: 0,
    qcUpiPaid: 100,
    qcUpiAccount: defaultBank,
    posterTitle: shop.posterTitle || 'OFFICIAL SERVICE RATE LIST',
    posterTheme: shop.posterTheme || 'indigo',
    posterShowQr: true,
    items: [
      { desc: shop.quickServices[2]?.name || 'Passport Photo Sheet (8 pcs)', qty: 1, rate: shop.quickServices[2]?.rate || 50 },
      { desc: shop.quickServices[1]?.name || 'A4 Color Printout', qty: 4, rate: shop.quickServices[1]?.rate || 20 },
      { desc: shop.quickServices[5]?.name || 'Govt / Exam Online Form', qty: 1, rate: shop.quickServices[5]?.rate || 100 }
    ],
    logoImg: null,
    stampImg: null,
    signImg: null
  };

  const bankPresets = Array.isArray(shop.upiAccounts) && shop.upiAccounts.length
    ? shop.upiAccounts
    : ['Primary Shop UPI', 'SBI Current A/C', 'HDFC Savings A/C', 'PhonePe / GPay'];

  container.innerHTML = `
    <datalist id="upiBankList">
      ${bankPresets.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('')}
    </datalist>

    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div style="min-width:150px;">
              <strong id="blShopBannerName" style="font-size:13px; display:block;"></strong>
              <span id="blShopBannerSub" style="font-size:11px; color:var(--text-muted);"></span>
            </div>
            <button type="button" class="btn btn-sm" id="btnBlEditShop">⚙️ All Settings</button>
          </div>
          <div class="mode-tabs" id="blModeTabs">
            <button type="button" class="mode-tab ${state.mode === 'bill' ? 'active' : ''}" data-mode="bill">🧾 Customer Bill</button>
            <button type="button" class="mode-tab ${state.mode === 'quick' ? 'active' : ''}" data-mode="quick">💸 Cash / UPI / Due</button>
            <button type="button" class="mode-tab ${state.mode === 'poster' ? 'active' : ''}" data-mode="poster">📋 Rate Poster</button>
          </div>
        </div>

        <!-- BILLING PANEL (Itemized Bill + Cash/UPI Split + Bank + Due) -->
        <div id="blPanelBill" style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:7px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:12.5px;">Quick Add Shop Services</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btnBlNewNext">+ Next Bill #</button>
            </div>
            <div id="blQuickBtns" style="display:flex; gap:5px; flex-wrap:wrap;"></div>
          </div>

          <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:8px;">
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <div class="field"><label for="blInvNo">Bill / Invoice #</label><input type="text" id="blInvNo" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
              <div class="field"><label for="blInvDate">Date</label><input type="text" id="blInvDate" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
              <div class="field"><label for="blCustName">Customer Name</label><input type="text" id="blCustName" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
              <div class="field"><label for="blCustPhone">Customer Mobile</label><input type="text" id="blCustPhone" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            </div>

            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding-top:4px;">
              <label class="page-check" style="font-size:12px;"><input type="checkbox" id="blGstMode" /> GST Tax Invoice</label>
              <select id="blGstRate" style="padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;">
                <option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option>
              </select>
              <label class="page-check" style="font-size:12px;"><input type="checkbox" id="blPayQr" checked /> Embed UPI QR</label>
              <label class="page-check" style="font-size:12px;"><input type="checkbox" id="blStampSign" checked /> Stamp &amp; Sign</label>
              <label style="font-size:12px; display:inline-flex; gap:4px; align-items:center;">Disc ₹ <input type="number" id="blDiscount" min="0" value="0" style="width:56px; padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></label>
              <select id="blPayMode" style="padding:3px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px; font-weight:600;">
                <option value="UPI">UPI / Bank</option>
                <option value="Cash">Cash Paid</option>
                <option value="Cash+UPI">Cash + UPI / Partial</option>
                <option value="Card">Card</option>
                <option value="Due">Unpaid / Due (Khata)</option>
              </select>
              <select id="blPaperLayout" style="padding:3px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;">
                <option value="a4">A4 Full Page</option>
                <option value="a5">A5 Slip / Receipt</option>
              </select>
            </div>

            <div id="blBankRow" style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding-top:4px; border-top:1px dashed var(--border);">
              <label style="font-size:11.5px; font-weight:600;">UPI Bank / Account:</label>
              <input type="text" id="blUpiAccount" list="upiBankList" placeholder="e.g. SBI Main / HDFC / PhonePe" style="flex:1; min-width:150px; padding:4px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            </div>

            <div id="blSplitRow" hidden style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding:6px 8px; border-radius:8px; background:var(--surface-2); border:1px solid var(--border);">
              <label style="font-size:11.5px; display:inline-flex; gap:4px; align-items:center;">Cash ₹ <input type="number" id="blSplitCash" min="0" style="width:68px; padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></label>
              <label style="font-size:11.5px; display:inline-flex; gap:4px; align-items:center;">UPI ₹ <input type="number" id="blSplitUpi" min="0" style="width:68px; padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></label>
              <span id="blSplitDueLbl" style="font-size:11.5px; font-weight:700; color:var(--text-muted);">Due: ₹0</span>
            </div>

            <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; padding-top:4px; border-top:1px solid var(--border); margin-top:2px;">
              <label style="font-size:12px; display:inline-flex; gap:5px; align-items:center;">Cash Tendered ₹ <input type="number" id="blCashTendered" min="0" placeholder="0" style="width:74px; padding:3px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></label>
              <span id="blChangeDue" style="font-size:12px; font-weight:700; color:var(--accent);">Return Change: —</span>
            </div>
          </div>

          <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:12.5px;">Bill Line Items</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btnBlAddRow">+ Add Row</button>
            </div>
            <div id="blItemsWrap" style="display:flex; flex-direction:column; gap:6px;"></div>
          </div>
        </div>

        <!-- QUICK COLLECTION PANEL (No Service Items Needed — Cash / UPI Bank / Due) -->
        <div id="blPanelQuick" hidden style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:9px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <strong style="font-size:13px;">💸 Quick Cash / UPI / Due Entry</strong>
              <span style="font-size:11px; color:var(--accent); font-weight:600;">No service name needed</span>
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <div class="field"><label for="qcCustName">Customer Name</label><input type="text" id="qcCustName" placeholder="e.g. Amit Verma" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" /></div>
              <div class="field"><label for="qcCustPhone">Customer Mobile</label><input type="text" id="qcCustPhone" placeholder="10-digit mobile" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
              <div class="field"><label for="qcAmount">Total Amount ₹</label><input type="number" id="qcAmount" min="0" value="100" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:800; font-size:14px;" /></div>
              <div class="field"><label for="qcNote">Short Remark (Optional)</label><input type="text" id="qcNote" placeholder="Counter Collection" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            </div>

            <div style="display:flex; gap:5px; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="btnQcFullCash">💵 Full Cash</button>
              <button type="button" class="btn btn-sm" id="btnQcFullUpi">📲 Full UPI / Bank</button>
              <button type="button" class="btn btn-sm" id="btnQcHalfSplit">⚖️ 50/50 Cash+UPI</button>
              <button type="button" class="btn btn-sm" id="btnQcFullDue">📒 Full Due (Unpaid)</button>
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding-top:4px; border-top:1px dashed var(--border);">
              <div class="field"><label for="qcCashPaid">Cash Received ₹</label><input type="number" id="qcCashPaid" min="0" value="0" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
              <div class="field"><label for="qcUpiPaid">UPI Received ₹</label><input type="number" id="qcUpiPaid" min="0" value="100" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
            </div>

            <div class="field">
              <label for="qcUpiAccount">UPI Bank / Account Name (where UPI received)</label>
              <input type="text" id="qcUpiAccount" list="upiBankList" placeholder="e.g. SBI Main A/C, HDFC Bank, PhonePe..." style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; border-radius:8px; background:var(--surface-2); border:1px solid var(--border);">
              <span id="qcBalanceStatus" style="font-size:12px; font-weight:700; color:#059669;">Paid in Full (Due: ₹0.00)</span>
              <button type="button" class="btn btn-sm btn-primary" id="btnQcSave">✓ Save Entry</button>
            </div>
          </div>
        </div>

        <!-- SHARED COLLECTION SUMMARY, PENDING DUE (KHATA) & RECENT HISTORY (Visible in Bill & Quick Mode) -->
        <div id="blLedgerSection" style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" id="blSummaryCard" style="padding:10px 12px; display:flex; flex-direction:column; gap:7px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:12px;">Today's Counter Collection (<span id="blTodayDateLbl"></span>)</strong>
              <div style="display:flex; gap:5px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" id="btnBlOpenReports" title="Open Printable Day-Wise, Monthly & Customer Reports">📊 Day / Month Report</button>
                <button type="button" class="btn btn-sm" id="btnBlExportCsv" title="Download all saved bills & collections as Excel CSV">↓ CSV</button>
              </div>
            </div>
            <div id="blDailyStats" style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px; font-size:11.5px;"></div>
            <div id="blBankBreakdown" style="font-size:11px; color:var(--text-muted);"></div>
          </div>

          <div class="card" id="blDueCard" style="padding:10px 12px; display:flex; flex-direction:column; gap:7px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:12px;">📒 Pending Due / Khata (<span id="blDueCountLbl">0</span>)</strong>
              <input type="text" id="blDueSearch" placeholder="Search name / mobile..." style="width:150px; padding:3px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px;" />
            </div>
            <div id="blDueList" style="display:flex; flex-direction:column; gap:6px; font-size:11.5px; color:var(--text-muted);">No pending dues.</div>
          </div>

          <div class="card" id="blHistoryCard" style="padding:10px 12px; display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:12px;">Recent Saved Entries (Click to Reopen)</strong>
              <input type="text" id="blHistSearch" placeholder="Filter bill / client..." style="width:140px; padding:3px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px;" />
            </div>
            <div id="blHistoryList" style="display:flex; gap:5px; flex-wrap:wrap; font-size:11.5px; color:var(--text-muted);">No saved bills yet.</div>
          </div>
        </div>

        <!-- RATE LIST POSTER PANEL -->
        <div id="blPanelPoster" hidden style="display:flex; flex-direction:column; gap:10px;">
          <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:9px;">
            <strong style="font-size:13px;">A4 Wall Service Rate List Poster</strong>
            <span style="font-size:12px; color:var(--text-muted);">Prints your saved shop services, rates, logo &amp; Scan-to-Pay UPI QR as a wall poster.</span>
            <div class="field">
              <label for="rpTitle">Poster Heading</label>
              <input type="text" id="rpTitle" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" />
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; align-items:end;">
              <div class="field">
                <label for="rpTheme">Poster Color</label>
                <select id="rpTheme" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
                  <option value="indigo">Royal Blue</option>
                  <option value="teal">Emerald Teal</option>
                  <option value="crimson">Studio Red</option>
                  <option value="gold">Premium Gold</option>
                </select>
              </div>
              <label class="page-check" style="padding-bottom:6px; font-size:12px;"><input type="checkbox" id="rpShowQr" checked /> Show Shop UPI QR</label>
            </div>
            <button type="button" class="btn btn-sm" id="btnRpEditRates">✏️ Edit Service Rates in Settings</button>
          </div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <strong id="blOutTitle" style="font-size:12.5px;">Invoice Preview</strong>
            <span id="blOutSpec" style="font-size:11.5px; color:var(--text-muted);">—</span>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Invoice Zoom">
              <button type="button" class="btn btn-sm active" id="blZoomFit">Fit</button>
              <button type="button" class="btn btn-sm" id="blZoomFill">Fill</button>
              <button type="button" class="btn btn-sm" id="blZoomOut">−</button>
              <label class="zoom-input-wrap" title="Custom zoom %">
                <input type="number" id="blZoomPct" class="zoom-input" min="25" max="400" step="5" value="100" list="zoomPresetsBl" aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsBl"><option value="50"></option><option value="100"></option><option value="150"></option></datalist>
              <button type="button" class="btn btn-sm" id="blZoomIn">+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="blStage">
          <div class="crop-canvas-wrap">
            <canvas id="blCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot">
          <span id="blFootLeft">Permanent Shop Config Active</span>
          <span id="blFootRight">—</span>
        </div>
      </div>
    </div>
  `;

  const stage = container.querySelector('#blStage');
  const canvas = container.querySelector('#blCanvas');
  const outTitle = container.querySelector('#blOutTitle');
  const outSpec = container.querySelector('#blOutSpec');
  const footRight = container.querySelector('#blFootRight');
  const btnFit = container.querySelector('#blZoomFit');
  const btnFill = container.querySelector('#blZoomFill');
  const btnOut = container.querySelector('#blZoomOut');
  const btnIn = container.querySelector('#blZoomIn');
  const inpPct = container.querySelector('#blZoomPct');
  const modeTabs = container.querySelector('#blModeTabs');
  const panelBill = container.querySelector('#blPanelBill');
  const panelQuick = container.querySelector('#blPanelQuick');
  const panelPoster = container.querySelector('#blPanelPoster');
  const ledgerSection = container.querySelector('#blLedgerSection');

  let rendered = document.createElement('canvas');
  let latestTotal = 0;

  function computeBillPaymentState(grandTotal) {
    const mode = state.payMode;
    let cashPaid = 0, upiPaid = 0, dueAmount = 0;
    if (mode === 'Cash') {
      cashPaid = grandTotal;
    } else if (mode === 'UPI' || mode === 'Card') {
      upiPaid = grandTotal;
    } else if (mode === 'Due') {
      dueAmount = grandTotal;
    } else if (mode === 'Cash+UPI') {
      cashPaid = Math.max(0, Number(state.splitCash) || 0);
      upiPaid = Math.max(0, Number(state.splitUpi) || 0);
      dueAmount = Math.max(0, grandTotal - cashPaid - upiPaid);
    }
    return { cashPaid, upiPaid, dueAmount };
  }

  function renderQuickButtons() {
    const s = getShopSettings();
    container.querySelector('#blShopBannerName').textContent = s.shopName;
    container.querySelector('#blShopBannerSub').textContent = `UPI: ${s.upiId || 'Not Set'} · Next #: ${formatInvoiceNumber(s)}`;
    const qWrap = container.querySelector('#blQuickBtns');
    qWrap.innerHTML = '';
    for (const srv of s.quickServices) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm';
      b.textContent = `+ ${srv.name} (₹${srv.rate})`;
      b.addEventListener('click', () => {
        const match = state.items.find((x) => x.desc === srv.name && Number(x.rate) === Number(srv.rate));
        if (match) match.qty += 1;
        else state.items.push({ desc: srv.name, qty: 1, rate: Number(srv.rate) || 0 });
        renderItems();
        renderActiveView();
      });
      qWrap.appendChild(b);
    }
  }

  function renderDailyStats() {
    const list = getRecentBills();
    const statsWrap = container.querySelector('#blDailyStats');
    const bankWrap = container.querySelector('#blBankBreakdown');
    const dateLbl = container.querySelector('#blTodayDateLbl');
    if (dateLbl) dateLbl.textContent = todayStr;
    if (!statsWrap) return;

    const todays = list.filter((b) => (b.invoiceDate || '') === todayStr);
    let total = 0, cash = 0, upi = 0, due = 0;
    const byBank = new Map();
    for (const b of todays) {
      const bd = computeBillBreakdown(b);
      total += bd.total;
      cash += bd.cash;
      upi += bd.upi;
      due += bd.due;
      if (bd.upi > 0) {
        const acct = (b.upiAccount || 'Primary Shop UPI').trim();
        byBank.set(acct, (byBank.get(acct) || 0) + bd.upi);
      }
    }

    const statBox = (lbl, val, color) => `
      <div style="padding:6px 8px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);">
        <div style="font-size:10.5px; color:var(--text-muted);">${lbl}</div>
        <strong style="font-size:12.5px; color:${color};">₹${val.toFixed(0)}</strong>
      </div>
    `;
    statsWrap.innerHTML =
      statBox(`Billed (${todays.length})`, total, 'var(--text)') +
      statBox('UPI / Bank', upi, '#2563eb') +
      statBox('Cash', cash, '#059669') +
      statBox('Pending Due', due, due > 0 ? '#dc2626' : 'var(--text-muted)');

    if (bankWrap) {
      if (byBank.size > 0) {
        const parts = [...byBank.entries()].map(([acct, amt]) => `<b>${escapeHtml(acct)}</b>: ₹${amt.toFixed(0)}`);
        bankWrap.innerHTML = `🏦 UPI / Bank Breakdown (Today): ${parts.join(' · ')}`;
      } else {
        bankWrap.textContent = '🏦 UPI / Bank Breakdown: No UPI collections today yet.';
      }
    }
  }

  function renderDueRegister() {
    const list = getRecentBills();
    const dueWrap = container.querySelector('#blDueList');
    const countLbl = container.querySelector('#blDueCountLbl');
    const q = (container.querySelector('#blDueSearch')?.value || '').trim().toLowerCase();

    const dues = list.filter((b) => computeBillBreakdown(b).due > 0.009);
    if (countLbl) countLbl.textContent = String(dues.length);

    const filtered = !q ? dues : dues.filter((b) =>
      `${b.custName || ''} ${b.custPhone || ''} ${b.invoiceNo || ''}`.toLowerCase().includes(q)
    );
    if (!filtered.length) {
      dueWrap.textContent = dues.length ? 'No matching customer due found.' : 'No pending dues — all customer accounts cleared!';
      return;
    }

    dueWrap.innerHTML = '';
    for (const rec of filtered) {
      const bd = computeBillBreakdown(rec);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; padding:6px 8px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);';
      row.innerHTML = `
        <div style="min-width:140px; flex:1;">
          <strong style="color:var(--text); display:block;">${escapeHtml(rec.custName || 'Walk-in')} · ${escapeHtml(rec.custPhone || 'No mobile')}</strong>
          <span style="font-size:10.5px; color:var(--text-muted);">${escapeHtml(rec.invoiceNo)} · ${escapeHtml(rec.invoiceDate)} · Due: <b style="color:#dc2626;">₹${bd.due.toFixed(0)}</b></span>
        </div>
        <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" data-settle="Cash" title="Collect Due in Cash">💵 Pay Cash</button>
          <button type="button" class="btn btn-sm btn-primary" data-settle="UPI" title="Collect Due via UPI / Bank">📲 Pay UPI</button>
        </div>
      `;
      row.querySelector('[data-settle="Cash"]').addEventListener('click', () => {
        const nextCash = bd.cash + bd.due;
        const nextMode = bd.upi > 0 ? 'Cash+UPI' : 'Cash';
        recordRecentBill({
          ...rec,
          payMode: nextMode,
          cashPaid: nextCash,
          upiPaid: bd.upi,
          dueAmount: 0
        });
        renderHistory();
        toast(`Cleared ₹${bd.due.toFixed(0)} due for ${rec.custName || rec.invoiceNo} in Cash!`);
      });
      row.querySelector('[data-settle="UPI"]').addEventListener('click', () => {
        const acct = (container.querySelector('#qcUpiAccount')?.value || container.querySelector('#blUpiAccount')?.value || defaultBank).trim();
        const nextUpi = bd.upi + bd.due;
        const nextMode = bd.cash > 0 ? 'Cash+UPI' : 'UPI';
        recordRecentBill({
          ...rec,
          payMode: nextMode,
          cashPaid: bd.cash,
          upiPaid: nextUpi,
          upiAccount: acct || rec.upiAccount || defaultBank,
          dueAmount: 0
        });
        renderHistory();
        toast(`Cleared ₹${bd.due.toFixed(0)} due for ${rec.custName || rec.invoiceNo} via ${acct || 'UPI'}!`);
      });
      dueWrap.appendChild(row);
    }
  }

  function updateCashChangeDisplay() {
    const inpCash = container.querySelector('#blCashTendered');
    const outChange = container.querySelector('#blChangeDue');
    if (!inpCash || !outChange) return;
    const paid = Number(inpCash.value);
    if (!inpCash.value || Number.isNaN(paid) || paid <= 0) {
      outChange.textContent = 'Return Change: —';
      outChange.style.color = 'var(--text-muted)';
      return;
    }
    const diff = paid - latestTotal;
    if (diff >= 0) {
      outChange.textContent = `Return Change: ₹${diff.toFixed(2)}`;
      outChange.style.color = '#059669';
    } else {
      outChange.textContent = `Balance Short: ₹${Math.abs(diff).toFixed(2)}`;
      outChange.style.color = '#dc2626';
    }
  }

  function updateQuickBalanceDisplay() {
    const total = Math.max(0, Number(state.qcAmount) || 0);
    const cash = Math.max(0, Number(state.qcCashPaid) || 0);
    const upi = Math.max(0, Number(state.qcUpiPaid) || 0);
    const due = Math.max(0, total - cash - upi);
    const lbl = container.querySelector('#qcBalanceStatus');
    if (!lbl) return;
    if (due <= 0.009) {
      const modeDesc = cash > 0 && upi > 0
        ? `Cash ₹${cash} + UPI ₹${upi}`
        : (cash > 0 ? `Cash ₹${cash}` : `UPI ₹${upi}`);
      lbl.textContent = `Paid in Full (${modeDesc} · Due: ₹0)`;
      lbl.style.color = '#059669';
    } else {
      lbl.textContent = `Due / Khata: ₹${due.toFixed(2)} (Paid ₹${(cash + upi).toFixed(0)})`;
      lbl.style.color = '#dc2626';
    }
  }

  function shareBillWhatsApp() {
    saveCurrentSnapshot();
    const s = getShopSettings();
    const phoneSource = state.mode === 'quick' ? state.qcCustPhone : state.custPhone;
    const nameSource = state.mode === 'quick' ? state.qcCustName : state.custName;
    const phoneDigits = String(phoneSource || '').replace(/\D/g, '');
    const payState = state.mode === 'quick'
      ? {
          cashPaid: Math.max(0, Number(state.qcCashPaid) || 0),
          upiPaid: Math.max(0, Number(state.qcUpiPaid) || 0),
          dueAmount: Math.max(0, (Number(state.qcAmount) || 0) - (Number(state.qcCashPaid) || 0) - (Number(state.qcUpiPaid) || 0)),
          acct: state.qcUpiAccount
        }
      : { ...computeBillPaymentState(latestTotal), acct: state.upiAccount };

    const itemsText = state.mode === 'quick'
      ? `1. ${state.qcNote || 'Counter Collection'} = ₹${Number(state.qcAmount || 0).toFixed(0)}`
      : state.items.map((it, i) =>
          `${i + 1}. ${it.desc} x${Number(it.qty) || 1} = ₹${((Number(it.qty) || 1) * (Number(it.rate) || 0)).toFixed(0)}`
        ).join('\n');

    const msg = [
      `*${s.shopName}*`,
      `Ref No: ${state.invoiceNo} | Date: ${state.invoiceDate}`,
      `Customer: ${nameSource || 'Walk-in Customer'}`,
      '--------------------',
      itemsText,
      '--------------------',
      `*Total: ₹${latestTotal.toFixed(2)}*`,
      payState.cashPaid > 0 ? `Cash Paid: ₹${payState.cashPaid.toFixed(0)}` : '',
      payState.upiPaid > 0 ? `UPI Paid: ₹${payState.upiPaid.toFixed(0)} (${payState.acct || 'UPI'})` : '',
      payState.dueAmount > 0 ? `*Balance Due: ₹${payState.dueAmount.toFixed(0)}*` : 'Status: Paid',
      s.upiId && payState.dueAmount > 0 ? `Pay Due via UPI: ${s.upiId}` : '',
      'Thank you for visiting!'
    ].filter(Boolean).join('\n');

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(msg).catch(() => {});
    }
    const waPhone = phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits;
    const url = waPhone
      ? `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    toast('Bill / Collection summary copied & opened for WhatsApp share!');
  }

  function exportBillsCsv() {
    const list = getRecentBills();
    if (!list.length) { toast('No saved bills yet to export.'); return; }
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [[
      'InvoiceNo', 'Date', 'CustomerName', 'Phone', 'PaymentMode', 'UPIBankAccount',
      'CashPaid', 'UpiPaid', 'DueAmount', 'GST', 'Discount', 'GrandTotal', 'Items'
    ].map(esc).join(',')];
    for (const b of list) {
      const bd = computeBillBreakdown(b);
      const itemSummary = (b.items || []).map((x) => `${x.desc}(x${x.qty})`).join('; ');
      rows.push([
        b.invoiceNo, b.invoiceDate, b.custName, b.custPhone, b.payMode, b.upiAccount || '',
        bd.cash.toFixed(2), bd.upi.toFixed(2), bd.due.toFixed(2),
        b.gstMode ? `${b.gstRate || 18}%` : 'No',
        Number(b.discount || 0).toFixed(2),
        bd.total.toFixed(2),
        itemSummary
      ].map(esc).join(','));
    }
    const csvBlob = new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const u = URL.createObjectURL(csvBlob);
    const a = document.createElement('a');
    a.href = u;
    a.download = `CSCDeskPro-Bills-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 3000);
    toast(`Exported ${list.length} records to CSV!`);
  }

  function renderHistory() {
    renderDailyStats();
    renderDueRegister();
    const list = getRecentBills();
    const wrap = container.querySelector('#blHistoryList');
    const q = (container.querySelector('#blHistSearch')?.value || '').trim().toLowerCase();
    const filtered = !q ? list : list.filter((b) =>
      `${b.invoiceNo || ''} ${b.custName || ''} ${b.custPhone || ''}`.toLowerCase().includes(q)
    );
    if (!filtered.length) {
      wrap.textContent = list.length
        ? 'No matching saved bill found.'
        : 'No saved bills yet — click "+ Next Bill #", Save Entry, or Save PDF to record history.';
      return;
    }
    wrap.innerHTML = '';
    for (const snap of filtered) {
      const bd = computeBillBreakdown(snap);
      const badge = bd.due > 0 ? ` · DUE ₹${bd.due.toFixed(0)}` : '';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${bd.due > 0 ? 'btn-due-chip' : ''}`;
      btn.textContent = `${snap.invoiceNo} · ${snap.custName || 'Walk-in'} (₹${bd.total.toFixed(0)}${badge})`;
      btn.addEventListener('click', () => {
        state.mode = 'bill';
        state.invoiceNo = snap.invoiceNo;
        state.invoiceDate = snap.invoiceDate || todayStr;
        state.custName = snap.custName || '';
        state.custPhone = snap.custPhone || '';
        state.gstMode = !!snap.gstMode;
        state.gstRate = Number(snap.gstRate) || 18;
        state.discount = Number(snap.discount) || 0;
        state.payMode = snap.payMode || 'UPI';
        state.upiAccount = snap.upiAccount || defaultBank;
        state.splitCash = bd.cash;
        state.splitUpi = bd.upi;
        state.items = (snap.items && snap.items.length ? snap.items : [{ desc: 'Counter Collection', qty: 1, rate: bd.total }]).map((x) => ({ ...x }));
        hydrateFields();
        renderItems();
        renderActiveView();
        toast(`Reopened ${snap.invoiceNo}`);
      });
      wrap.appendChild(btn);
    }
  }

  function renderItems() {
    const wrap = container.querySelector('#blItemsWrap');
    wrap.innerHTML = '';
    state.items.forEach((it, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:grid; grid-template-columns:1fr 56px 74px 28px; gap:5px; align-items:center;';
      row.innerHTML = `
        <input type="text" data-k="desc" value="${escapeHtml(it.desc || '')}" style="padding:4px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
        <input type="number" data-k="qty" min="1" value="${it.qty}" style="padding:4px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
        <input type="number" data-k="rate" min="0" value="${it.rate}" style="padding:4px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
        <button type="button" class="btn btn-sm" title="Remove">✕</button>
      `;
      row.querySelector('[data-k="desc"]').addEventListener('input', (e) => { it.desc = e.target.value; renderActiveView(); });
      row.querySelector('[data-k="qty"]').addEventListener('input', (e) => { it.qty = Number(e.target.value); renderActiveView(); });
      row.querySelector('[data-k="rate"]').addEventListener('input', (e) => { it.rate = Number(e.target.value); renderActiveView(); });
      row.querySelector('button').addEventListener('click', () => {
        if (state.items.length <= 1) return;
        state.items.splice(idx, 1);
        renderItems();
        renderActiveView();
      });
      wrap.appendChild(row);
    });
  }

  function saveQuickEntrySnapshot() {
    const amt = Math.max(0, Number(state.qcAmount) || 0);
    const cash = Math.max(0, Number(state.qcCashPaid) || 0);
    const upi = Math.max(0, Number(state.qcUpiPaid) || 0);
    const due = Math.max(0, amt - cash - upi);
    let mode = 'UPI';
    if (due >= amt && cash === 0 && upi === 0) mode = 'Due';
    else if (cash > 0 && upi > 0) mode = 'Cash+UPI';
    else if (cash > 0) mode = 'Cash';
    else if (upi > 0) mode = 'UPI';
    if (due > 0 && (cash > 0 || upi > 0)) mode = 'Cash+UPI';

    const note = (state.qcNote || '').trim() || 'Counter Collection';
    recordRecentBill({
      invoiceNo: state.invoiceNo,
      invoiceDate: todayStr,
      custName: (state.qcCustName || '').trim() || 'Walk-in Customer',
      custPhone: (state.qcCustPhone || '').trim(),
      gstMode: false,
      gstRate: 0,
      discount: 0,
      payMode: mode,
      cashPaid: cash,
      upiPaid: upi,
      dueAmount: due,
      upiAccount: upi > 0 ? (state.qcUpiAccount || '').trim() : '',
      items: [{ desc: note, qty: 1, rate: amt }],
      grandTotal: amt
    });
    renderHistory();
  }

  function saveCurrentSnapshot() {
    if (state.mode === 'quick') {
      saveQuickEntrySnapshot();
      return;
    }
    const { cashPaid, upiPaid, dueAmount } = computeBillPaymentState(latestTotal);
    recordRecentBill({
      invoiceNo: state.invoiceNo,
      invoiceDate: state.invoiceDate,
      custName: state.custName,
      custPhone: state.custPhone,
      gstMode: state.gstMode,
      gstRate: state.gstRate,
      discount: state.discount,
      payMode: dueAmount >= latestTotal && latestTotal > 0 ? 'Due' : state.payMode,
      cashPaid,
      upiPaid,
      dueAmount,
      upiAccount: upiPaid > 0 ? (state.upiAccount || '').trim() : '',
      items: state.items.map((x) => ({ ...x })),
      grandTotal: latestTotal
    });
    renderHistory();
  }

  function buildReceiptOrBillCanvas(isQuickMode) {
    const s = getShopSettings();
    const isA5 = isQuickMode || state.paperLayout === 'a5';
    const W = A4_W;
    const H = isA5 ? 877 : A4_H;

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.strokeRect(44, 40, W - 88, H - 80);

    const headH = isA5 ? 140 : 175;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(44, 40, W - 88, headH);
    let textLeft = 80;
    if (state.logoImg) {
      const ls = isA5 ? 92 : 118;
      ctx.fillStyle = '#ffffff';
      drawRoundedRect(ctx, 72, 40 + (headH - ls) / 2, ls, ls, 14);
      ctx.fill();
      ctx.drawImage(state.logoImg, 78, 46 + (headH - ls) / 2, ls - 12, ls - 12);
      textLeft = 88 + ls;
    }

    const custName = isQuickMode ? ((state.qcCustName || '').trim() || 'Walk-in Customer') : (state.custName || 'Walk-in Customer');
    const custPhone = isQuickMode ? (state.qcCustPhone || '').trim() : (state.custPhone || '');
    const itemsToDraw = isQuickMode
      ? [{ desc: (state.qcNote || '').trim() || 'Counter Collection', qty: 1, rate: Math.max(0, Number(state.qcAmount) || 0) }]
      : state.items;
    const gstOn = !isQuickMode && state.gstMode;
    const disc = isQuickMode ? 0 : Math.max(0, Number(state.discount) || 0);

    let subtotal = 0;
    for (const it of itemsToDraw) {
      subtotal += Math.max(0, Number(it.qty) || 0) * Math.max(0, Number(it.rate) || 0);
    }
    const taxable = Math.max(0, subtotal - disc);
    const gstAmt = gstOn ? taxable * (state.gstRate / 100) : 0;
    const grandTotal = Math.max(0, taxable + gstAmt);
    latestTotal = grandTotal;

    const payBreakdown = isQuickMode
      ? {
          cashPaid: Math.max(0, Number(state.qcCashPaid) || 0),
          upiPaid: Math.max(0, Number(state.qcUpiPaid) || 0),
          dueAmount: Math.max(0, grandTotal - (Number(state.qcCashPaid) || 0) - (Number(state.qcUpiPaid) || 0)),
          acct: (state.qcUpiAccount || '').trim()
        }
      : { ...computeBillPaymentState(grandTotal), acct: (state.upiAccount || '').trim() };

    const statusBadge = payBreakdown.dueAmount > 0.009
      ? (payBreakdown.cashPaid + payBreakdown.upiPaid > 0 ? `Partial · Due ₹${payBreakdown.dueAmount.toFixed(0)}` : `DUE / KHATA ₹${payBreakdown.dueAmount.toFixed(0)}`)
      : (payBreakdown.cashPaid > 0 && payBreakdown.upiPaid > 0 ? 'Paid (Cash + UPI)' : (payBreakdown.cashPaid > 0 ? 'Cash Paid' : 'UPI / Bank Paid'));

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${isA5 ? 32 : 38}px sans-serif`;
    ctx.fillText(s.shopName, textLeft, isA5 ? 96 : 110, 720);
    ctx.font = `500 ${isA5 ? 17 : 19}px sans-serif`;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(s.tagline, textLeft, isA5 ? 128 : 148, 720);
    ctx.fillText(`${s.address} · Mob: ${s.phone}`, textLeft, isA5 ? 156 : 182, 740);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = `800 ${isA5 ? 25 : 30}px sans-serif`;
    ctx.fillText(gstOn ? 'TAX INVOICE' : (isQuickMode ? 'PAYMENT RECEIPT' : 'CASH MEMO / BILL'), W - 76, isA5 ? 96 : 110);
    ctx.fillStyle = payBreakdown.dueAmount > 0.009 ? '#fca5a5' : '#e2e8f0';
    ctx.font = `700 ${isA5 ? 17 : 19}px sans-serif`;
    if (gstOn && s.gstin) ctx.fillText(`GSTIN: ${s.gstin}`, W - 76, isA5 ? 128 : 148);
    ctx.fillText(statusBadge, W - 76, isA5 ? 156 : 182);

    const metaY = 40 + headH + 24;
    const metaH = isA5 ? 90 : 120;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(80, metaY, 534, metaH);
    ctx.fillRect(630, metaY, 530, metaH);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.strokeRect(80, metaY, 534, metaH);
    ctx.strokeRect(630, metaY, 530, metaH);

    ctx.fillStyle = '#64748b';
    ctx.font = '700 16px sans-serif';
    ctx.fillText('CUSTOMER DETAILS', 102, metaY + 28);
    ctx.fillText('RECEIPT / INVOICE DETAILS', 652, metaY + 28);
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${isA5 ? 21 : 25}px sans-serif`;
    ctx.fillText(custName, 102, metaY + (isA5 ? 58 : 66), 490);
    ctx.fillText(`No: ${state.invoiceNo}`, 652, metaY + (isA5 ? 58 : 66), 490);
    ctx.font = `500 ${isA5 ? 17 : 20}px sans-serif`;
    ctx.fillText(`Mobile: ${custPhone || '—'}`, 102, metaY + (isA5 ? 82 : 98));
    ctx.fillText(`Date: ${isQuickMode ? todayStr : state.invoiceDate}`, 652, metaY + (isA5 ? 82 : 98));

    const tx = 80;
    const tw = W - 160;
    let y = metaY + metaH + 22;
    const rowH = isA5 ? 38 : 50;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(tx, y, tw, rowH);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${isA5 ? 17 : 19}px sans-serif`;
    ctx.fillText('#', tx + 16, y + rowH * 0.65);
    ctx.fillText('PARTICULARS / COLLECTION NOTE', tx + 62, y + rowH * 0.65);
    ctx.textAlign = 'right';
    ctx.fillText('QTY', tx + 730, y + rowH * 0.65);
    ctx.fillText('RATE', tx + 890, y + rowH * 0.65);
    ctx.fillText('AMOUNT', tx + tw - 18, y + rowH * 0.65);
    y += rowH;

    const maxShowRows = isA5 ? 5 : 11;
    itemsToDraw.slice(0, maxShowRows).forEach((it, idx) => {
      const qty = Math.max(0, Number(it.qty) || 0);
      const rate = Math.max(0, Number(it.rate) || 0);
      const amt = qty * rate;
      ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillRect(tx, y, tw, rowH);
      ctx.strokeStyle = '#e2e8f0';
      ctx.strokeRect(tx, y, tw, rowH);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#334155';
      ctx.font = `600 ${isA5 ? 17 : 19}px sans-serif`;
      ctx.fillText(String(idx + 1), tx + 16, y + rowH * 0.65);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(it.desc || 'Counter Collection', tx + 62, y + rowH * 0.65, 595);
      ctx.textAlign = 'right';
      ctx.fillText(String(qty), tx + 730, y + rowH * 0.65);
      ctx.fillText(formatInr(rate), tx + 890, y + rowH * 0.65);
      ctx.font = `700 ${isA5 ? 17 : 19}px sans-serif`;
      ctx.fillText(formatInr(amt), tx + tw - 18, y + rowH * 0.65);
      y += rowH;
    });

    const totY = isA5 ? Math.max(y + 18, H - 285) : Math.max(y + 34, 1060);
    const hasSplitRows = payBreakdown.cashPaid > 0 || payBreakdown.upiPaid > 0 || payBreakdown.dueAmount > 0;
    const boxH = (gstOn ? 215 : 145) + (hasSplitRows ? 82 : 0);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(670, totY, 490, boxH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(670, totY, 490, boxH);

    const drawTotRow = (lbl, val, ry, col = '#475569') => {
      ctx.textAlign = 'left';
      ctx.fillStyle = col;
      ctx.font = '600 18px sans-serif';
      ctx.fillText(lbl, 694, ry, 280);
      ctx.textAlign = 'right';
      ctx.fillText(val, 1138, ry);
    };
    drawTotRow('Subtotal', formatInr(subtotal), totY + 34);
    let rOff = 68;
    if (disc > 0) { drawTotRow('Discount', `-${formatInr(disc)}`, totY + rOff); rOff += 32; }
    if (gstOn) {
      drawTotRow(`CGST (${state.gstRate / 2}%)`, formatInr(gstAmt / 2), totY + rOff); rOff += 32;
      drawTotRow(`SGST (${state.gstRate / 2}%)`, formatInr(gstAmt / 2), totY + rOff); rOff += 34;
    }

    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(670, totY + rOff - 20, 490, 48);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = '800 22px sans-serif';
    ctx.fillText('TOTAL PAYABLE', 694, totY + rOff + 13);
    ctx.textAlign = 'right';
    ctx.fillText(formatInr(grandTotal), 1138, totY + rOff + 13);
    rOff += 52;

    if (payBreakdown.cashPaid > 0) {
      drawTotRow('Cash Paid', formatInr(payBreakdown.cashPaid), totY + rOff, '#047857');
      rOff += 28;
    }
    if (payBreakdown.upiPaid > 0) {
      drawTotRow(`UPI (${payBreakdown.acct || 'Bank'})`, formatInr(payBreakdown.upiPaid), totY + rOff, '#1d4ed8');
      rOff += 28;
    }
    if (payBreakdown.dueAmount > 0.009) {
      drawTotRow('BALANCE DUE (KHATA)', formatInr(payBreakdown.dueAmount), totY + rOff, '#dc2626');
    }

    if (state.includePayQr && s.upiId && (payBreakdown.dueAmount > 0 || grandTotal > 0)) {
      const qrAmt = payBreakdown.dueAmount > 0.009 ? payBreakdown.dueAmount : grandTotal;
      const upiUrl = `upi://pay?pa=${encodeURIComponent(s.upiId)}&pn=${encodeURIComponent(s.upiName || s.shopName)}&am=${qrAmt.toFixed(2)}&cu=INR&tn=${encodeURIComponent(state.invoiceNo)}`;
      const qrc = document.createElement('canvas');
      drawQrToCanvas(qrc, upiUrl, { sizePx: 190, fg: '#0f172a', bg: '#ffffff', quietModules: 2 });
      const qrSize = isA5 ? 140 : 190;
      ctx.strokeStyle = '#cbd5e1';
      ctx.strokeRect(80, totY, qrSize + 24, qrSize + 44);
      ctx.drawImage(qrc, 92, totY + 10, qrSize, qrSize);
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.font = '700 16px sans-serif';
      ctx.fillText(`UPI ${formatInr(qrAmt)}`, 80 + (qrSize + 24) / 2, totY + qrSize + 32);
    }

    const footY = H - (isA5 ? 78 : 135);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '500 16px sans-serif';
    drawWrappedLines(ctx, s.billTerms, state.includePayQr && isA5 ? 270 : 80, footY, 580, 22);

    // Auto-draw Uploaded Rubber Stamp PNG & Signature PNG above bottom-right signatory block
    if (state.includeStampSign && (state.stampImg || state.signImg)) {
      const signBaseY = H - (isA5 ? 100 : 108);
      if (state.stampImg) {
        const sw = state.stampImg.naturalWidth || state.stampImg.width;
        const sh = state.stampImg.naturalHeight || state.stampImg.height;
        const maxS = isA5 ? 88 : 118;
        const sc = Math.min(maxS / sw, maxS / sh);
        const dw = sw * sc, dh = sh * sc;
        ctx.save();
        ctx.globalAlpha = 0.86;
        ctx.drawImage(state.stampImg, W - 80 - 210 - dw / 2, signBaseY - dh - 4, dw, dh);
        ctx.restore();
      }
      if (state.signImg) {
        const gw = state.signImg.naturalWidth || state.signImg.width;
        const gh = state.signImg.naturalHeight || state.signImg.height;
        const maxW = isA5 ? 140 : 180;
        const maxH = isA5 ? 54 : 72;
        const sc = Math.min(maxW / gw, maxH / gh);
        const dw = gw * sc, dh = gh * sc;
        ctx.drawImage(state.signImg, W - 80 - dw, signBaseY - dh - 2, dw, dh);
      }
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 19px sans-serif';
    ctx.fillText(`For ${s.shopName}`, W - 80, H - 72, 420);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 16px sans-serif';
    ctx.fillText(s.signatory, W - 80, H - 48);

    return { canvas: c, grandTotal };
  }

  function updateTopActions() {
    const isPoster = state.mode === 'poster';
    const baseName = isPoster ? 'Cafe-Service-Rate-List-Poster' : state.invoiceNo;
    const prefix = isPoster ? 'Poster' : (state.mode === 'quick' ? 'Receipt' : 'Bill');
    const actions = [
      {
        id: 'btnBlPng',
        label: `↓ Save ${prefix} PNG`,
        className: 'btn',
        onClick: () => { if (!isPoster) saveCurrentSnapshot(); downloadCanvasAsPng(rendered, `${baseName}.png`, toast); }
      }
    ];
    if (!isPoster) {
      actions.push({
        id: 'btnBlWhatsApp',
        label: '💬 WhatsApp Bill',
        className: 'btn',
        onClick: shareBillWhatsApp
      });
    }
    actions.push(
      {
        id: 'btnBlPrint',
        label: `🖨 Print ${prefix} (1)`,
        className: 'btn',
        onClick: () => { if (!isPoster) saveCurrentSnapshot(); printCanvasSheets([rendered]).catch((e) => toast(e.message)); }
      },
      {
        id: 'btnBlPdf',
        label: `↓ Save ${prefix} PDF`,
        className: 'btn btn-primary',
        onClick: () => { if (!isPoster) saveCurrentSnapshot(); downloadCanvasAsPdf(rendered, `${baseName}.pdf`, toast).catch((e) => toast(e.message)); }
      }
    );
    setActions(actions);
  }

  function renderActiveView() {
    const isPoster = state.mode === 'poster';
    const isQuick = state.mode === 'quick';
    panelBill.hidden = isPoster || isQuick;
    panelQuick.hidden = !isQuick;
    panelPoster.hidden = !isPoster;
    ledgerSection.hidden = isPoster;

    modeTabs.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));

    // Toggle Split & Bank inputs cleanly inside Customer Bill
    const bankRow = container.querySelector('#blBankRow');
    const splitRow = container.querySelector('#blSplitRow');
    if (bankRow) bankRow.hidden = (state.payMode === 'Cash' || state.payMode === 'Due');
    if (splitRow) splitRow.hidden = (state.payMode !== 'Cash+UPI');

    const s = getShopSettings();
    if (isPoster) {
      rendered = renderRateListPosterCanvas(s, {
        themeId: state.posterTheme,
        posterTitle: state.posterTitle,
        showUpiQr: state.posterShowQr,
        logoImg: state.logoImg
      });
      outTitle.textContent = `Wall Poster · ${state.posterTitle}`;
      outSpec.textContent = `${s.quickServices.length} Services · A4 (1240×1754 px)`;
      footRight.textContent = 'A4 Service Rate Poster Ready';
    } else {
      const res = buildReceiptOrBillCanvas(isQuick);
      rendered = res.canvas;
      if (state.payMode === 'Cash+UPI' && !isQuick) {
        const bd = computeBillPaymentState(res.grandTotal);
        const splitDueLbl = container.querySelector('#blSplitDueLbl');
        if (splitDueLbl) {
          splitDueLbl.textContent = `Due: ₹${bd.dueAmount.toFixed(0)}`;
          splitDueLbl.style.color = bd.dueAmount > 0 ? '#dc2626' : '#059669';
        }
      }
      outTitle.textContent = isQuick ? `Receipt ${state.invoiceNo}` : `Bill ${state.invoiceNo}`;
      outSpec.textContent = `Net Total ${formatInr(res.grandTotal)}`;
      footRight.textContent = isQuick
        ? `Quick Collection · ${state.qcUpiPaid > 0 ? state.qcUpiAccount || 'UPI' : 'Cash/Due'}`
        : `${state.paperLayout.toUpperCase()} · ${state.gstMode ? `GST ${state.gstRate}%` : 'Non-GST'}`;
    }

    canvas.width = rendered.width;
    canvas.height = rendered.height;
    canvas.getContext('2d').drawImage(rendered, 0, 0);
    btnFit.classList.toggle('active', state.zoomMode === 'fit');
    btnFill.classList.toggle('active', state.zoomMode === 'fill');
    inpPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpPct.value = String(state.zoomPct);
    applyCanvasStageZoom({ stage, canvas, zoomMode: state.zoomMode, zoomPct: state.zoomPct });
    updateCashChangeDisplay();
    updateQuickBalanceDisplay();
    updateTopActions();
  }

  function hydrateFields() {
    container.querySelector('#blInvNo').value = state.invoiceNo;
    container.querySelector('#blInvDate').value = state.invoiceDate;
    container.querySelector('#blCustName').value = state.custName;
    container.querySelector('#blCustPhone').value = state.custPhone;
    container.querySelector('#blGstMode').checked = state.gstMode;
    container.querySelector('#blGstRate').value = String(state.gstRate);
    container.querySelector('#blPayQr').checked = state.includePayQr;
    container.querySelector('#blStampSign').checked = state.includeStampSign;
    container.querySelector('#blDiscount').value = String(state.discount);
    container.querySelector('#blPayMode').value = state.payMode;
    container.querySelector('#blUpiAccount').value = state.upiAccount;
    container.querySelector('#blSplitCash').value = String(state.splitCash);
    container.querySelector('#blSplitUpi').value = String(state.splitUpi);
    container.querySelector('#blPaperLayout').value = state.paperLayout;

    container.querySelector('#qcCustName').value = state.qcCustName;
    container.querySelector('#qcCustPhone').value = state.qcCustPhone;
    container.querySelector('#qcAmount').value = String(state.qcAmount);
    container.querySelector('#qcNote').value = state.qcNote;
    container.querySelector('#qcCashPaid').value = String(state.qcCashPaid);
    container.querySelector('#qcUpiPaid').value = String(state.qcUpiPaid);
    container.querySelector('#qcUpiAccount').value = state.qcUpiAccount;

    container.querySelector('#rpTitle').value = state.posterTitle;
    container.querySelector('#rpTheme').value = state.posterTheme;
    container.querySelector('#rpShowQr').checked = state.posterShowQr;
  }

  modeTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.mode-tab[data-mode]');
    if (!b || b.dataset.mode === state.mode) return;
    state.mode = b.dataset.mode;
    renderActiveView();
  });

  container.querySelector('#btnBlOpenReports')?.addEventListener('click', () => navigate('reports'));
  container.querySelector('#btnBlEditShop').addEventListener('click', () => navigate('settings'));
  container.querySelector('#btnRpEditRates').addEventListener('click', () => navigate('settings'));
  container.querySelector('#btnBlNewNext').addEventListener('click', () => {
    saveCurrentSnapshot();
    const updated = advanceInvoiceCounter();
    state.invoiceNo = formatInvoiceNumber(updated);
    hydrateFields();
    renderQuickButtons();
    renderActiveView();
    toast(`Bill saved! Started ${state.invoiceNo}`);
  });

  // Quick Collection Save & Preset Shortcuts
  container.querySelector('#btnQcFullCash').addEventListener('click', () => {
    const amt = Math.max(0, Number(state.qcAmount) || 0);
    state.qcCashPaid = amt;
    state.qcUpiPaid = 0;
    hydrateFields();
    renderActiveView();
  });
  container.querySelector('#btnQcFullUpi').addEventListener('click', () => {
    const amt = Math.max(0, Number(state.qcAmount) || 0);
    state.qcCashPaid = 0;
    state.qcUpiPaid = amt;
    hydrateFields();
    renderActiveView();
  });
  container.querySelector('#btnQcHalfSplit').addEventListener('click', () => {
    const amt = Math.max(0, Number(state.qcAmount) || 0);
    state.qcCashPaid = Math.floor(amt / 2);
    state.qcUpiPaid = amt - state.qcCashPaid;
    hydrateFields();
    renderActiveView();
  });
  container.querySelector('#btnQcFullDue').addEventListener('click', () => {
    state.qcCashPaid = 0;
    state.qcUpiPaid = 0;
    hydrateFields();
    renderActiveView();
  });
  container.querySelector('#btnQcSave').addEventListener('click', () => {
    const amt = Math.max(0, Number(state.qcAmount) || 0);
    if (amt <= 0) { toast('Enter Total Amount greater than 0.'); return; }
    const cash = Math.max(0, Number(state.qcCashPaid) || 0);
    const upi = Math.max(0, Number(state.qcUpiPaid) || 0);
    const due = Math.max(0, amt - cash - upi);

    saveQuickEntrySnapshot();
    const updated = advanceInvoiceCounter();
    state.invoiceNo = formatInvoiceNumber(updated);
    const savedName = (state.qcCustName || '').trim() || 'Walk-in';
    state.qcCustName = '';
    state.qcCustPhone = '';
    state.qcNote = '';
    hydrateFields();
    renderQuickButtons();
    renderActiveView();
    toast(due > 0
      ? `Saved Due ₹${due.toFixed(0)} for ${savedName} (${state.invoiceNo} next)`
      : `Collection saved for ${savedName}!`);
  });

  const bindVal = (sel, key, evt = 'input', parse = (v) => v) => {
    const el = container.querySelector(sel);
    el.addEventListener(evt, () => { state[key] = parse(el.value); renderActiveView(); });
  };
  bindVal('#blInvNo', 'invoiceNo');
  bindVal('#blInvDate', 'invoiceDate');
  bindVal('#blCustName', 'custName');
  bindVal('#blCustPhone', 'custPhone');
  bindVal('#blGstRate', 'gstRate', 'change', Number);
  bindVal('#blDiscount', 'discount', 'input', Number);
  bindVal('#blUpiAccount', 'upiAccount');
  bindVal('#blSplitCash', 'splitCash', 'input', Number);
  bindVal('#blSplitUpi', 'splitUpi', 'input', Number);
  bindVal('#blPaperLayout', 'paperLayout', 'change');

  container.querySelector('#blPayMode').addEventListener('change', (e) => {
    state.payMode = e.target.value;
    if (state.payMode === 'Cash+UPI' && state.splitCash === 0 && state.splitUpi === 0) {
      state.splitCash = Math.floor(latestTotal / 2);
      state.splitUpi = Math.max(0, latestTotal - state.splitCash);
      container.querySelector('#blSplitCash').value = String(state.splitCash);
      container.querySelector('#blSplitUpi').value = String(state.splitUpi);
    }
    renderActiveView();
  });

  bindVal('#qcCustName', 'qcCustName');
  bindVal('#qcCustPhone', 'qcCustPhone');
  bindVal('#qcAmount', 'qcAmount', 'input', Number);
  bindVal('#qcNote', 'qcNote');
  bindVal('#qcCashPaid', 'qcCashPaid', 'input', Number);
  bindVal('#qcUpiPaid', 'qcUpiPaid', 'input', Number);
  bindVal('#qcUpiAccount', 'qcUpiAccount');

  bindVal('#rpTitle', 'posterTitle');
  bindVal('#rpTheme', 'posterTheme', 'change');
  container.querySelector('#rpShowQr').addEventListener('change', (e) => { state.posterShowQr = e.target.checked; renderActiveView(); });
  container.querySelector('#blGstMode').addEventListener('change', (e) => { state.gstMode = e.target.checked; renderActiveView(); });
  container.querySelector('#blPayQr').addEventListener('change', (e) => { state.includePayQr = e.target.checked; renderActiveView(); });
  container.querySelector('#blStampSign').addEventListener('change', (e) => { state.includeStampSign = e.target.checked; renderActiveView(); });
  container.querySelector('#blCashTendered').addEventListener('input', updateCashChangeDisplay);
  container.querySelector('#btnBlExportCsv').addEventListener('click', exportBillsCsv);
  container.querySelector('#blDueSearch').addEventListener('input', renderDueRegister);
  container.querySelector('#blHistSearch')?.addEventListener('input', renderHistory);
  container.querySelector('#btnBlAddRow').addEventListener('click', () => {
    state.items.push({ desc: 'Custom Service', qty: 1, rate: 25 });
    renderItems();
    renderActiveView();
  });

  wireZoomToolbar({ btnFit, btnFill, btnOut, btnIn, inpPct, stage, getState: () => state, onChange: renderActiveView });
  attachCustomerAutocomplete(container.querySelector('#blCustName'), container.querySelector('#blCustPhone'), (c) => {
    if (c.lastBank) { state.upiAccount = c.lastBank; container.querySelector('#blUpiAccount').value = c.lastBank; }
    if (c.totalDue > 0.009) toast(`Selected old client ${c.name} (Existing Due: ₹${c.totalDue.toFixed(0)})`);
  });
  attachCustomerAutocomplete(container.querySelector('#qcCustName'), container.querySelector('#qcCustPhone'), (c) => {
    if (c.lastBank) { state.qcUpiAccount = c.lastBank; container.querySelector('#qcUpiAccount').value = c.lastBank; }
    if (c.totalDue > 0.009) toast(`Selected old client ${c.name} (Existing Due: ₹${c.totalDue.toFixed(0)})`);
  });
  hydrateFields();
  renderQuickButtons();
  renderItems();
  renderHistory();
  renderActiveView();

  function syncShopMedia(latestShop) {
    if (latestShop.logoDataUrl) {
      loadImageFromSrc(latestShop.logoDataUrl).then((img) => { state.logoImg = img; renderActiveView(); }).catch(() => {});
    } else { state.logoImg = null; }
    if (latestShop.stampDataUrl) {
      loadImageFromSrc(latestShop.stampDataUrl).then((img) => { state.stampImg = img; renderActiveView(); }).catch(() => {});
    } else { state.stampImg = null; }
    if (latestShop.signDataUrl) {
      loadImageFromSrc(latestShop.signDataUrl).then((img) => { state.signImg = img; renderActiveView(); }).catch(() => {});
    } else { state.signImg = null; }
  }
  syncShopMedia(shop);

  const unsubShop = subscribeShopSettings((updated) => {
    if (!document.body.contains(container)) { unsubShop(); return; }
    syncShopMedia(updated);
    renderQuickButtons();
    renderActiveView();
  });

  const onBillLedgerSync = () => {
    if (!document.body.contains(container)) {
      window.removeEventListener('ccs-ledger-updated', onBillLedgerSync);
      return;
    }
    renderHistory();
  };
  window.addEventListener('ccs-ledger-updated', onBillLedgerSync);
}

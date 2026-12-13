import { escapeHtml } from './canvas-utils.js';
import {
  advanceInvoiceCounter,
  computeBillBreakdown,
  formatInvoiceNumber,
  getRecentBills,
  getSavedCustomerDirectory,
  getShopSettings,
  recordRecentBill
} from './shop-settings.js';

/**
 * Attaches live typeahead suggestions for saved client names from past bills/collections.
 * Automatically populates both Customer Name and Mobile Number on selection.
 */
export function attachCustomerAutocomplete(nameInput, phoneInput, onSelect) {
  if (!nameInput || nameInput.dataset.acWired === '1') return;
  nameInput.dataset.acWired = '1';
  nameInput.setAttribute('autocomplete', 'off');

  let menu = null;
  let matches = [];
  let activeIdx = 0;

  function closeMenu() {
    if (menu) { menu.remove(); menu = null; }
  }

  function pickClient(c) {
    if (!c) return;
    nameInput.value = c.name;
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    if (phoneInput && c.phone) {
      phoneInput.value = c.phone;
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    closeMenu();
    if (onSelect) onSelect(c);
  }

  function renderMenu() {
    const q = nameInput.value.trim().toLowerCase();
    const dir = getSavedCustomerDirectory();
    if (!q || !dir.length) { closeMenu(); return; }
    matches = dir.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 8);
    if (!matches.length) { closeMenu(); return; }
    // Hide if already an exact full match with matching phone
    if (matches.length === 1 && matches[0].name.toLowerCase() === q && (!phoneInput || phoneInput.value.trim() === matches[0].phone)) {
      closeMenu();
      return;
    }

    if (!menu) {
      menu = document.createElement('div');
      menu.className = 'cust-ac-menu';
      document.body.appendChild(menu);
    }
    const rect = nameInput.getBoundingClientRect();
    menu.style.left = `${Math.max(8, rect.left)}px`;
    menu.style.top = `${Math.min(window.innerHeight - 160, rect.bottom + 4)}px`;
    menu.style.width = `${Math.max(220, rect.width)}px`;

    activeIdx = Math.max(0, Math.min(activeIdx, matches.length - 1));
    menu.innerHTML = '';
    matches.forEach((c, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cust-ac-item ${idx === activeIdx ? 'active' : ''}`;
      btn.innerHTML = `
        <span>
          <strong style="display:block;">${escapeHtml(c.name)}</strong>
          <span class="cust-ac-sub">${escapeHtml(c.phone || 'No mobile')} · ${c.visits} visit(s)</span>
        </span>
        ${c.totalDue > 0.009 ? `<span class="cust-ac-due">Due ₹${c.totalDue.toFixed(0)}</span>` : ''}
      `;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        pickClient(c);
      });
      menu.appendChild(btn);
    });
  }

  nameInput.addEventListener('input', () => { activeIdx = 0; renderMenu(); });
  nameInput.addEventListener('focus', () => { if (nameInput.value.trim()) renderMenu(); });
  nameInput.addEventListener('blur', () => { setTimeout(closeMenu, 140); });
  nameInput.addEventListener('keydown', (e) => {
    if (!menu || !matches.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % matches.length;
      renderMenu();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + matches.length) % matches.length;
      renderMenu();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickClient(matches[activeIdx]);
    } else if (e.key === 'Escape') {
      closeMenu();
    }
  });
}

/**
 * Mounts a persistent, highlighted right-side floating trigger button and an
 * in-place Cash / UPI Bank / Pending Due popup modal available on every page
 * without interrupting the active tool workspace.
 */
export function initGlobalQuickLedgerPopup({ navigate, toast }) {
  if (document.getElementById('btnFloatingCashUpiDue')) return;

  const fab = document.createElement('button');
  fab.id = 'btnFloatingCashUpiDue';
  fab.type = 'button';
  fab.className = 'floating-ledger-btn';
  fab.title = 'Quick Cash / UPI / Bank / Due Entry (Always available on every page)';
  fab.innerHTML = `
    <span class="floating-ledger-ico" aria-hidden="true">₹</span>
    <span class="floating-ledger-txt">Cash · UPI · Due</span>
    <span id="fabDueBadge" class="floating-due-badge" hidden>0</span>
  `;
  document.body.appendChild(fab);

  let modalEl = null;
  let lastFocusBeforeModal = null;

  function syncFabBadge() {
    const badge = fab.querySelector('#fabDueBadge');
    if (!badge) return;
    const dueCount = getRecentBills().filter((b) => computeBillBreakdown(b).due > 0.009).length;
    badge.textContent = String(dueCount);
    badge.hidden = dueCount === 0;
  }

  function notifyLedgerChanged() {
    syncFabBadge();
    try { window.dispatchEvent(new CustomEvent('ccs-ledger-updated')); } catch { /* ignore */ }
  }

  function closeModal() {
    if (modalEl) {
      modalEl.remove();
      modalEl = null;
      if (lastFocusBeforeModal && typeof lastFocusBeforeModal.focus === 'function') {
        try { lastFocusBeforeModal.focus(); } catch { /* ignore */ }
      }
      lastFocusBeforeModal = null;
    }
  }

  function openModal() {
    lastFocusBeforeModal = document.activeElement;
    if (modalEl) { modalEl.remove(); modalEl = null; }
    const shop = getShopSettings();
    const todayStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const bankPresets = Array.isArray(shop.upiAccounts) && shop.upiAccounts.length
      ? shop.upiAccounts
      : ['Primary Shop UPI', 'SBI Current A/C', 'HDFC Savings A/C', 'PhonePe / GPay'];

    modalEl = document.createElement('div');
    modalEl.id = 'quickLedgerModal';
    modalEl.className = 'ledger-modal-backdrop';
    modalEl.innerHTML = `
      <datalist id="qlBankDatalist">
        ${bankPresets.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('')}
      </datalist>
      <div class="card ledger-modal-card" role="dialog" aria-modal="true" aria-label="Quick Cash, UPI Bank and Due Collection">
        <div class="ledger-modal-head">
          <div>
            <strong>💸 Quick Cash · UPI Bank · Due Collection</strong>
            <span style="display:block; font-size:11.5px; color:var(--text-muted);">Record collection or Customer Due instantly — stays on your current tool</span>
          </div>
          <button type="button" class="btn btn-sm" id="btnQlClose" aria-label="Close">✕</button>
        </div>

        <div class="mode-tabs" id="qlTabs" style="margin:0 16px;">
          <button type="button" class="mode-tab active" data-qtab="collect">➕ New Collection / Due</button>
          <button type="button" class="mode-tab" data-qtab="dues">📒 Pending Due (<span id="qlTabDueCnt">0</span>)</button>
        </div>

        <div id="qlTabCollect" class="ledger-modal-body">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field"><label for="qlCustName">Customer Name</label><input type="text" id="qlCustName" placeholder="Walk-in / Customer Name" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" /></div>
            <div class="field"><label for="qlCustPhone">Customer Mobile</label><input type="text" id="qlCustPhone" placeholder="10-digit mobile" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="qlAmount">Total Amount ₹</label><input type="number" id="qlAmount" min="0" value="100" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:800; font-size:14px;" /></div>
            <div class="field"><label for="qlNote">Note (No service needed)</label><input type="text" id="qlNote" placeholder="Counter Collection" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          </div>

          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnQlFullCash">💵 Full Cash</button>
            <button type="button" class="btn btn-sm" id="btnQlFullUpi">📲 Full UPI / Bank</button>
            <button type="button" class="btn btn-sm" id="btnQlHalfSplit">⚖️ 50/50 Split</button>
            <button type="button" class="btn btn-sm" id="btnQlFullDue">📒 Full Due (Unpaid)</button>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field"><label for="qlCashPaid">Cash Paid ₹</label><input type="number" id="qlCashPaid" min="0" value="0" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
            <div class="field"><label for="qlUpiPaid">UPI Paid ₹</label><input type="number" id="qlUpiPaid" min="0" value="100" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
          </div>

          <div class="field">
            <label for="qlUpiBank">UPI Bank / Account Name</label>
            <input type="text" id="qlUpiBank" list="qlBankDatalist" value="${escapeHtml(bankPresets[0])}" placeholder="e.g. SBI Current A/C, HDFC, PhonePe" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 10px; border-radius:8px; background:var(--surface-2); border:1px solid var(--border);">
            <span id="qlStatusLbl" style="font-size:12px; font-weight:700; color:#059669;">Paid in Full (UPI ₹100)</span>
            <button type="button" class="btn btn-primary" id="btnQlSaveEntry">✓ Save Entry</button>
          </div>
        </div>

        <div id="qlTabDues" hidden class="ledger-modal-body">
          <input type="text" id="qlDueSearch" placeholder="Search customer name or mobile..." style="padding:6px 9px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12.5px;" />
          <div id="qlDueList" style="max-height:240px; overflow-y:auto; display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--text-muted);"></div>
        </div>

        <div class="ledger-modal-foot">
          <span id="qlTodaySummary" style="font-size:11.5px; color:var(--text-muted);">Today: ₹0</span>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnQlOpenReports">📊 Reports</button>
            <button type="button" class="btn btn-sm" id="btnQlOpenBilling">Open Billing &amp; Print →</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    const el = (id) => modalEl.querySelector(id);

    function refreshSummaryAndDues() {
      const list = getRecentBills();
      const todays = list.filter((b) => (b.invoiceDate || '') === todayStr);
      let cashSum = 0, upiSum = 0, openDueSum = 0, openDueCnt = 0;
      for (const b of todays) {
        const bd = computeBillBreakdown(b);
        cashSum += bd.cash;
        upiSum += bd.upi;
      }
      const dues = [];
      for (const b of list) {
        const bd = computeBillBreakdown(b);
        if (bd.due > 0.009) {
          openDueSum += bd.due;
          openDueCnt += 1;
          dues.push({ rec: b, bd });
        }
      }
      el('#qlTabDueCnt').textContent = String(openDueCnt);
      el('#qlTodaySummary').innerHTML = `Today Cash: <b>₹${cashSum.toFixed(0)}</b> · UPI: <b>₹${upiSum.toFixed(0)}</b> · Open Due: <b style="color:${openDueSum > 0 ? '#dc2626' : 'inherit'};">₹${openDueSum.toFixed(0)}</b>`;

      const q = (el('#qlDueSearch').value || '').trim().toLowerCase();
      const filtered = !q ? dues : dues.filter(({ rec }) =>
        `${rec.custName || ''} ${rec.custPhone || ''} ${rec.invoiceNo || ''}`.toLowerCase().includes(q)
      );
      const dueList = el('#qlDueList');
      if (!filtered.length) {
        dueList.textContent = dues.length ? 'No matching due customer found.' : 'No pending dues right now.';
        return;
      }
      dueList.innerHTML = '';
      for (const { rec, bd } of filtered) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 9px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);';
        row.innerHTML = `
          <div>
            <strong style="color:var(--text); display:block;">${escapeHtml(rec.custName || 'Walk-in')} · ${escapeHtml(rec.custPhone || 'No mobile')}</strong>
            <span style="font-size:11px; color:var(--text-muted);">${escapeHtml(rec.invoiceNo)} · Due: <b style="color:#dc2626;">₹${bd.due.toFixed(0)}</b></span>
          </div>
          <div style="display:flex; gap:5px;">
            <button type="button" class="btn btn-sm" data-settle="Cash">💵 Cash</button>
            <button type="button" class="btn btn-sm btn-primary" data-settle="UPI">📲 UPI</button>
          </div>
        `;
        row.querySelector('[data-settle="Cash"]').addEventListener('click', () => {
          recordRecentBill({
            ...rec,
            payMode: bd.upi > 0 ? 'Cash+UPI' : 'Cash',
            cashPaid: bd.cash + bd.due,
            upiPaid: bd.upi,
            dueAmount: 0
          });
          notifyLedgerChanged();
          refreshSummaryAndDues();
          toast?.(`Cleared ₹${bd.due.toFixed(0)} due for ${rec.custName || rec.invoiceNo} in Cash!`);
        });
        row.querySelector('[data-settle="UPI"]').addEventListener('click', () => {
          const acct = (el('#qlUpiBank').value || rec.upiAccount || bankPresets[0]).trim();
          recordRecentBill({
            ...rec,
            payMode: bd.cash > 0 ? 'Cash+UPI' : 'UPI',
            cashPaid: bd.cash,
            upiPaid: bd.upi + bd.due,
            upiAccount: acct,
            dueAmount: 0
          });
          notifyLedgerChanged();
          refreshSummaryAndDues();
          toast?.(`Cleared ₹${bd.due.toFixed(0)} due for ${rec.custName || rec.invoiceNo} via ${acct}!`);
        });
        dueList.appendChild(row);
      }
    }

    function updateStatusLine() {
      const amt = Math.max(0, Number(el('#qlAmount').value) || 0);
      const cash = Math.max(0, Number(el('#qlCashPaid').value) || 0);
      const upi = Math.max(0, Number(el('#qlUpiPaid').value) || 0);
      const due = Math.max(0, amt - cash - upi);
      const lbl = el('#qlStatusLbl');
      if (due <= 0.009) {
        const desc = cash > 0 && upi > 0 ? `Cash ₹${cash} + UPI ₹${upi}` : (cash > 0 ? `Cash ₹${cash}` : `UPI ₹${upi}`);
        lbl.textContent = `Paid in Full (${desc} · Due: ₹0)`;
        lbl.style.color = '#059669';
      } else {
        lbl.textContent = `Due / Khata: ₹${due.toFixed(2)} (Paid ₹${(cash + upi).toFixed(0)})`;
        lbl.style.color = '#dc2626';
      }
    }

    el('#btnQlClose').addEventListener('click', closeModal);
    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) closeModal(); });
    el('#qlTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.mode-tab[data-qtab]');
      if (!b) return;
      const isDues = b.dataset.qtab === 'dues';
      el('#qlTabs').querySelectorAll('.mode-tab').forEach((x) => x.classList.toggle('active', x === b));
      el('#qlTabCollect').hidden = isDues;
      el('#qlTabDues').hidden = !isDues;
    });

    el('#btnQlFullCash').addEventListener('click', () => {
      el('#qlCashPaid').value = String(Math.max(0, Number(el('#qlAmount').value) || 0));
      el('#qlUpiPaid').value = '0';
      updateStatusLine();
    });
    el('#btnQlFullUpi').addEventListener('click', () => {
      el('#qlCashPaid').value = '0';
      el('#qlUpiPaid').value = String(Math.max(0, Number(el('#qlAmount').value) || 0));
      updateStatusLine();
    });
    el('#btnQlHalfSplit').addEventListener('click', () => {
      const amt = Math.max(0, Number(el('#qlAmount').value) || 0);
      const c = Math.floor(amt / 2);
      el('#qlCashPaid').value = String(c);
      el('#qlUpiPaid').value = String(amt - c);
      updateStatusLine();
    });
    el('#btnQlFullDue').addEventListener('click', () => {
      el('#qlCashPaid').value = '0';
      el('#qlUpiPaid').value = '0';
      updateStatusLine();
    });

    ['#qlAmount', '#qlCashPaid', '#qlUpiPaid'].forEach((id) => {
      el(id).addEventListener('input', updateStatusLine);
    });
    el('#qlDueSearch').addEventListener('input', refreshSummaryAndDues);

    el('#btnQlSaveEntry').addEventListener('click', () => {
      const amt = Math.max(0, Number(el('#qlAmount').value) || 0);
      if (amt <= 0) { toast?.('Enter Total Amount greater than 0.'); return; }
      const cash = Math.max(0, Number(el('#qlCashPaid').value) || 0);
      const upi = Math.max(0, Number(el('#qlUpiPaid').value) || 0);
      const due = Math.max(0, amt - cash - upi);
      const bank = (el('#qlUpiBank').value || '').trim();
      const name = (el('#qlCustName').value || '').trim() || 'Walk-in Customer';
      const phone = (el('#qlCustPhone').value || '').trim();
      const note = (el('#qlNote').value || '').trim() || 'Counter Collection';

      let mode = 'UPI';
      if (due >= amt && cash === 0 && upi === 0) mode = 'Due';
      else if (cash > 0 && upi > 0) mode = 'Cash+UPI';
      else if (cash > 0) mode = 'Cash';
      if (due > 0 && (cash > 0 || upi > 0)) mode = 'Cash+UPI';

      const invNo = formatInvoiceNumber(getShopSettings());
      recordRecentBill({
        invoiceNo: invNo,
        invoiceDate: todayStr,
        custName: name,
        custPhone: phone,
        gstMode: false,
        gstRate: 0,
        discount: 0,
        payMode: mode,
        cashPaid: cash,
        upiPaid: upi,
        dueAmount: due,
        upiAccount: upi > 0 ? bank : '',
        items: [{ desc: note, qty: 1, rate: amt }],
        grandTotal: amt
      });
      advanceInvoiceCounter();

      el('#qlCustName').value = '';
      el('#qlCustPhone').value = '';
      el('#qlNote').value = '';
      notifyLedgerChanged();
      refreshSummaryAndDues();
      updateStatusLine();
      toast?.(due > 0 ? `Saved Due ₹${due.toFixed(0)} for ${name} (${invNo})` : `Collection ₹${amt.toFixed(0)} saved (${invNo})!`);
    });

    el('#btnQlOpenReports')?.addEventListener('click', () => {
      closeModal();
      navigate('reports');
    });
    el('#btnQlOpenBilling').addEventListener('click', () => {
      closeModal();
      sessionStorage.setItem('openBillModeOnce', 'quick');
      navigate('bill-invoice');
    });

    attachCustomerAutocomplete(el('#qlCustName'), el('#qlCustPhone'), (c) => {
      if (c.lastBank && el('#qlUpiBank')) el('#qlUpiBank').value = c.lastBank;
      if (c.totalDue > 0.009) toast?.(`Loaded old client ${c.name} (Pending Due: ₹${c.totalDue.toFixed(0)})`);
    });

    refreshSummaryAndDues();
    updateStatusLine();
    setTimeout(() => el('#qlCustName')?.focus(), 20);
  }

  fab.addEventListener('click', openModal);
  window.addEventListener('ccs-ledger-updated', syncFabBadge);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalEl) closeModal();
  });
  syncFabBadge();
}

import { escapeHtml } from '../core/canvas-utils.js';
import {
  computeBillBreakdown,
  deleteCustomerProfile,
  getCustomerProfiles,
  getRecentBills,
  getShopSettings,
  recordRecentBill,
  saveCustomerProfile
} from '../core/shop-settings.js';

function inrShort(n) {
  return `₹${Number(n || 0).toFixed(0)}`;
}

export function mountCustomersTool(container, { navigate, setActions, toast }) {
  const shop = getShopSettings();
  const defaultBank = (Array.isArray(shop.upiAccounts) && shop.upiAccounts[0]) || 'Primary Shop UPI';

  const state = {
    search: '',
    dueOnly: false,
    selectedKey: '',
    isNewMode: false
  };

  setActions([
    {
      id: 'btnCustNew',
      label: '+ Add New Customer',
      className: 'btn btn-primary',
      onClick: () => {
        state.isNewMode = true;
        state.selectedKey = '';
        renderAll();
        setTimeout(() => container.querySelector('#cpName')?.focus(), 20);
      }
    },
    {
      id: 'btnCustAccounts',
      label: '🏦 Accounts Panel',
      className: 'btn',
      onClick: () => navigate('accounts')
    },
    {
      id: 'btnCustReports',
      label: '📊 Ledger & Reports',
      className: 'btn',
      onClick: () => {
        sessionStorage.setItem('openReportTabOnce', 'customers');
        navigate('reports');
      }
    }
  ]);

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <strong style="font-size:13px;">👥 Customer Directory (<span id="cpCountLbl">0</span>)</strong>
            <button type="button" class="btn btn-sm btn-primary" id="btnCpAddLeft">+ New Customer</button>
          </div>
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <input type="text" id="cpSearch" placeholder="Search name, mobile, village..." style="flex:1; min-width:140px; padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <label class="page-check" style="font-size:11.5px;"><input type="checkbox" id="cpDueOnly" /> Due Only</label>
          </div>
        </div>

        <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:6px; flex:1; min-height:260px;">
          <div id="cpList" style="display:flex; flex-direction:column; gap:6px; overflow-y:auto; font-size:12px; color:var(--text-muted);"></div>
        </div>
      </div>

      <div class="card scanner-right" style="padding:16px; overflow-y:auto; display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
          <div>
            <h2 id="cpFormTitle" style="margin:0; font-size:16px;">Customer Details Panel</h2>
            <span id="cpFormSub" style="font-size:12px; color:var(--text-muted);">Select a customer on the left or click "+ New Customer" to add profile details.</span>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnCpNewBill">🧾 Create Bill</button>
            <button type="button" class="btn btn-sm" id="btnCpQuickPay">💸 Collect / Due</button>
            <button type="button" class="btn btn-sm" id="btnCpWa">💬 WhatsApp</button>
          </div>
        </div>

        <div id="cpKpiStrip" style="display:grid; grid-template-columns:repeat(4, minmax(110px, 1fr)); gap:8px;"></div>

        <div class="card" style="padding:14px; background:var(--surface-2); display:flex; flex-direction:column; gap:10px;">
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:10px;">
            <div class="field"><label for="cpName">Customer Full Name *</label><input type="text" id="cpName" placeholder="e.g. Rajesh Kumar" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface); font-weight:700;" /></div>
            <div class="field"><label for="cpPhone">Mobile / WhatsApp Number</label><input type="text" id="cpPhone" placeholder="10-digit mobile" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field"><label for="cpEmail">Email (Optional)</label><input type="email" id="cpEmail" placeholder="client@email.com" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field"><label for="cpGstin">Customer GSTIN (B2B)</label><input type="text" id="cpGstin" placeholder="Optional GSTIN" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field" style="grid-column:1 / -1;"><label for="cpAddress">Address / Village / Landmark</label><input type="text" id="cpAddress" placeholder="Ward, Village, City..." style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field"><label for="cpOpeningDue">Opening Previous Due ₹</label><input type="number" id="cpOpeningDue" min="0" value="0" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface); font-weight:700;" /></div>
            <div class="field"><label for="cpNotes">Notes / ID Reference</label><input type="text" id="cpNotes" placeholder="Regular client / Aadhaar last 4 / Remarks" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding-top:4px;">
            <button type="button" class="btn btn-sm btn-danger" id="btnCpDelete" hidden>🗑 Delete Saved Profile</button>
            <div style="display:flex; gap:8px; margin-left:auto;">
              <button type="button" class="btn btn-sm" id="btnCpClearBillDue" hidden>📲 Clear Bill Due (UPI)</button>
              <button type="button" class="btn btn-primary" id="btnCpSave">💾 Save Customer Details</button>
            </div>
          </div>
        </div>

        <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:12.5px;">Customer Transaction History (<span id="cpTxCount">0</span>)</strong>
            <button type="button" class="btn btn-sm" id="btnCpStatementPrint">🖨 Print Customer Statement</button>
          </div>
          <div id="cpTxList" style="display:flex; flex-direction:column; gap:5px; max-height:220px; overflow-y:auto; font-size:12px; color:var(--text-muted);">No bills/collections yet for this customer.</div>
        </div>
      </div>
    </div>
  `;

  function mergeAllCustomers() {
    const profiles = getCustomerProfiles();
    const bills = getRecentBills();
    const map = new Map();

    for (const p of profiles) {
      const name = String(p.name || '').trim();
      if (!name) continue;
      const key = `${name.toLowerCase()}||${String(p.phone || '').trim()}`;
      map.set(key, {
        key,
        profileId: p.id,
        name,
        phone: String(p.phone || '').trim(),
        email: p.email || '',
        address: p.address || '',
        gstin: p.gstin || '',
        notes: p.notes || '',
        openingDue: Math.max(0, Number(p.openingDue) || 0),
        visits: 0,
        totalBilled: 0,
        paid: 0,
        billDue: 0,
        bills: []
      });
    }

    for (const b of bills) {
      const rawName = String(b?.custName || '').trim() || 'Walk-in Customer';
      const phone = String(b?.custPhone || '').trim();
      const key = `${rawName.toLowerCase()}||${phone}`;
      let rec = map.get(key);
      if (!rec) {
        // Match profile by name if phone was empty
        for (const v of map.values()) {
          if (v.name.toLowerCase() === rawName.toLowerCase() && (!v.phone || !phone)) {
            rec = v;
            if (!rec.phone && phone) rec.phone = phone;
            break;
          }
        }
      }
      if (!rec) {
        rec = {
          key,
          profileId: '',
          name: rawName,
          phone,
          email: '',
          address: '',
          gstin: '',
          notes: '',
          openingDue: 0,
          visits: 0,
          totalBilled: 0,
          paid: 0,
          billDue: 0,
          bills: []
        };
        map.set(key, rec);
      }
      const bd = computeBillBreakdown(b);
      rec.visits += 1;
      rec.totalBilled += bd.total;
      rec.paid += bd.cash + bd.upi;
      rec.billDue += bd.due;
      rec.bills.push({ bill: b, bd });
    }

    return [...map.values()].map((c) => ({ ...c, totalDue: c.openingDue + c.billDue }))
      .sort((a, b) => (b.totalDue - a.totalDue) || (b.visits - a.visits) || a.name.localeCompare(b.name));
  }

  function renderAll() {
    const all = mergeAllCustomers();
    const q = state.search.trim().toLowerCase();
    const filtered = all.filter((c) => {
      if (state.dueOnly && c.totalDue <= 0.009) return false;
      if (!q) return true;
      return `${c.name} ${c.phone} ${c.address} ${c.notes}`.toLowerCase().includes(q);
    });

    container.querySelector('#cpCountLbl').textContent = String(filtered.length);
    const listEl = container.querySelector('#cpList');
    listEl.innerHTML = '';

    if (!filtered.length) {
      listEl.textContent = all.length ? 'No matching customer found.' : 'No customers saved yet. Click "+ New Customer" to add one!';
    } else {
      for (const c of filtered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `doc-item ${!state.isNewMode && state.selectedKey === c.key ? 'selected' : ''}`;
        btn.style.cssText = 'width:100%; text-align:left; cursor:pointer; display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 10px;';
        btn.innerHTML = `
          <div style="min-width:0;">
            <strong style="display:block; font-size:12.5px;">${escapeHtml(c.name)}</strong>
            <span style="font-size:11px; color:var(--text-muted);">${escapeHtml(c.phone || 'No mobile')} · ${c.visits} bill(s)${c.address ? ` · ${escapeHtml(c.address)}` : ''}</span>
          </div>
          <span class="${c.totalDue > 0.009 ? 'cust-ac-due' : 'nav-badge live'}">${c.totalDue > 0.009 ? `Due ${inrShort(c.totalDue)}` : 'Clear'}</span>
        `;
        btn.addEventListener('click', () => {
          state.isNewMode = false;
          state.selectedKey = c.key;
          renderAll();
        });
        listEl.appendChild(btn);
      }
    }

    if (!state.isNewMode && (!state.selectedKey || !all.some((c) => c.key === state.selectedKey))) {
      state.selectedKey = filtered[0]?.key || all[0]?.key || '';
    }
    const cur = state.isNewMode ? null : (all.find((c) => c.key === state.selectedKey) || null);

    const kpiBox = (lbl, val, col = 'var(--text)') => `
      <div style="padding:8px 10px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);">
        <div style="font-size:10.5px; color:var(--text-muted);">${lbl}</div>
        <strong style="font-size:15px; color:${col};">${val}</strong>
      </div>
    `;
    container.querySelector('#cpKpiStrip').innerHTML = cur
      ? kpiBox('Total Visits', String(cur.visits)) +
        kpiBox('Total Billed', inrShort(cur.totalBilled)) +
        kpiBox('Total Paid', inrShort(cur.paid), '#059669') +
        kpiBox('Total Open Due', inrShort(cur.totalDue), cur.totalDue > 0 ? '#dc2626' : 'var(--text-muted)')
      : kpiBox('Mode', 'New Profile', 'var(--accent)') + kpiBox('Total Billed', '₹0') + kpiBox('Paid', '₹0') + kpiBox('Open Due', '₹0');

    container.querySelector('#cpFormTitle').textContent = state.isNewMode
      ? 'Add New Customer Profile'
      : (cur ? `Customer Details · ${cur.name}` : 'Customer Details Panel');
    container.querySelector('#cpFormSub').textContent = state.isNewMode
      ? 'Enter details below and click Save Customer Details.'
      : (cur ? `${cur.profileId ? 'Saved Profile' : 'From Bill History (Click Save to store full profile)'}` : 'Add a customer or select one from the list.');

    container.querySelector('#cpName').value = cur ? cur.name : '';
    container.querySelector('#cpPhone').value = cur ? cur.phone : '';
    container.querySelector('#cpEmail').value = cur ? cur.email : '';
    container.querySelector('#cpGstin').value = cur ? cur.gstin : '';
    container.querySelector('#cpAddress').value = cur ? cur.address : '';
    container.querySelector('#cpOpeningDue').value = cur ? String(cur.openingDue) : '0';
    container.querySelector('#cpNotes').value = cur ? cur.notes : '';

    container.querySelector('#btnCpDelete').hidden = !(cur && cur.profileId);
    container.querySelector('#btnCpClearBillDue').hidden = !(cur && cur.billDue > 0.009);

    const txWrap = container.querySelector('#cpTxList');
    const txs = cur ? cur.bills : [];
    container.querySelector('#cpTxCount').textContent = String(txs.length);
    if (!txs.length) {
      txWrap.textContent = 'No bills or collections recorded yet for this customer.';
    } else {
      txWrap.innerHTML = '';
      for (const { bill, bd } of txs) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 8px; border-radius:7px; border:1px solid var(--border); background:var(--surface-2);';
        const itemsTxt = (bill.items || []).map((x) => x.desc).join(', ') || 'Counter Collection';
        row.innerHTML = `
          <span style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
            <strong style="color:var(--text);">${escapeHtml(bill.invoiceNo)}</strong> · ${escapeHtml(bill.invoiceDate)} · ${escapeHtml(itemsTxt)}
          </span>
          <span style="white-space:nowrap; font-weight:700;">
            ${inrShort(bd.total)} ${bd.due > 0.009 ? `<span style="color:#dc2626;">(Due ${inrShort(bd.due)})</span>` : `<span style="color:#059669;">(${escapeHtml(bill.payMode || 'Paid')})</span>`}
          </span>
        `;
        txWrap.appendChild(row);
      }
    }
  }

  container.querySelector('#btnCpAddLeft').addEventListener('click', () => {
    state.isNewMode = true;
    state.selectedKey = '';
    renderAll();
    setTimeout(() => container.querySelector('#cpName')?.focus(), 20);
  });
  container.querySelector('#cpSearch').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
  container.querySelector('#cpDueOnly').addEventListener('change', (e) => { state.dueOnly = e.target.checked; renderAll(); });

  container.querySelector('#btnCpSave').addEventListener('click', () => {
    const name = container.querySelector('#cpName').value.trim();
    if (!name) { toast('Enter Customer Full Name.'); return; }
    const all = mergeAllCustomers();
    const cur = state.isNewMode ? null : all.find((c) => c.key === state.selectedKey);
    const saved = saveCustomerProfile({
      id: cur?.profileId || undefined,
      name,
      phone: container.querySelector('#cpPhone').value.trim(),
      email: container.querySelector('#cpEmail').value.trim(),
      gstin: container.querySelector('#cpGstin').value.trim(),
      address: container.querySelector('#cpAddress').value.trim(),
      openingDue: Number(container.querySelector('#cpOpeningDue').value) || 0,
      notes: container.querySelector('#cpNotes').value.trim()
    });
    state.isNewMode = false;
    state.selectedKey = `${saved.name.toLowerCase()}||${saved.phone}`;
    renderAll();
    toast(`Saved customer profile: ${saved.name}`);
  });

  container.querySelector('#btnCpDelete').addEventListener('click', () => {
    const cur = mergeAllCustomers().find((c) => c.key === state.selectedKey);
    if (!cur?.profileId) return;
    deleteCustomerProfile(cur.profileId);
    state.selectedKey = '';
    renderAll();
    toast(`Deleted saved profile for ${cur.name}`);
  });

  container.querySelector('#btnCpClearBillDue').addEventListener('click', () => {
    const cur = mergeAllCustomers().find((c) => c.key === state.selectedKey);
    if (!cur || cur.billDue <= 0.009) return;
    for (const { bill, bd } of cur.bills) {
      if (bd.due <= 0.009) continue;
      recordRecentBill({
        ...bill,
        payMode: bd.cash > 0 ? 'Cash+UPI' : 'UPI',
        cashPaid: bd.cash,
        upiPaid: bd.upi + bd.due,
        upiAccount: bill.upiAccount || defaultBank,
        dueAmount: 0
      });
    }
    renderAll();
    toast(`Cleared ₹${cur.billDue.toFixed(0)} bill due for ${cur.name}!`);
  });

  const prefillToBilling = (mode) => {
    const cur = mergeAllCustomers().find((c) => c.key === state.selectedKey);
    const name = cur?.name || container.querySelector('#cpName').value.trim();
    const phone = cur?.phone || container.querySelector('#cpPhone').value.trim();
    if (name) {
      sessionStorage.setItem('prefillBillCustomer', JSON.stringify({ name, phone }));
    }
    if (mode === 'quick') sessionStorage.setItem('openBillModeOnce', 'quick');
    navigate('bill-invoice');
  };
  container.querySelector('#btnCpNewBill').addEventListener('click', () => prefillToBilling('bill'));
  container.querySelector('#btnCpQuickPay').addEventListener('click', () => prefillToBilling('quick'));

  container.querySelector('#btnCpWa').addEventListener('click', () => {
    const cur = mergeAllCustomers().find((c) => c.key === state.selectedKey);
    if (!cur) { toast('Select a customer first.'); return; }
    const msg = [
      `*${shop.shopName}*`,
      `Hello ${cur.name},`,
      `Total Billed: ${inrShort(cur.totalBilled)} | Paid: ${inrShort(cur.paid)}`,
      cur.totalDue > 0.009 ? `*Balance Due: ${inrShort(cur.totalDue)}*` : 'Status: All Paid (Nil Due)',
      shop.upiId && cur.totalDue > 0.009 ? `Pay via UPI: ${shop.upiId}` : ''
    ].filter(Boolean).join('\n');
    const digits = (cur.phone || '').replace(/\D/g, '');
    const waPhone = digits.length === 10 ? `91${digits}` : digits;
    window.open(waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
    toast('Opened WhatsApp for customer!');
  });

  container.querySelector('#btnCpStatementPrint').addEventListener('click', () => {
    sessionStorage.setItem('openReportTabOnce', 'customers');
    navigate('reports');
  });

  const onSync = () => {
    if (!document.body.contains(container)) {
      window.removeEventListener('ccs-ledger-updated', onSync);
      window.removeEventListener('ccs-customers-updated', onSync);
      return;
    }
    renderAll();
  };
  window.addEventListener('ccs-ledger-updated', onSync);
  window.addEventListener('ccs-customers-updated', onSync);
  renderAll();
}

import { escapeHtml, stampSignToPngDataUrl } from '../core/canvas-utils.js';
import {
  computeBillBreakdown,
  getDesktopStorageInfo,
  getRecentBills,
  getSavedCustomerDirectory,
  getShopSettings,
  saveShopSettings
} from '../core/shop-settings.js';

function inrShort(n) {
  return `₹${Number(n || 0).toFixed(0)}`;
}

function toYmd(raw) {
  const s = String(raw || '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}

export function mountAccountsTool(container, { navigate, setActions, toast }) {
  let draft = getShopSettings();
  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const curYm = todayYmd.slice(0, 7);
  let activeTab = 'overview'; // 'overview' | 'billing' | 'stampsign'

  setActions([
    {
      id: 'btnAccOpenBilling',
      label: '🧾 New Bill / Collect',
      className: 'btn',
      onClick: () => navigate('bill-invoice')
    },
    {
      id: 'btnAccOpenDayRep',
      label: '📅 Day-Wise Report',
      className: 'btn',
      onClick: () => navigate('reports')
    },
    {
      id: 'btnAccOpenCustomers',
      label: '👥 Customer Details',
      className: 'btn btn-primary',
      onClick: () => navigate('customers')
    }
  ]);

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:14px; max-width:1120px; margin:0 auto; width:100%; overflow-y:auto; padding-bottom:24px;">
      <section class="card" style="padding:12px 16px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
        <div>
          <strong style="font-size:15px;">🏦 Accounts, Billing &amp; Tax Control Center</strong>
          <div style="font-size:12px; color:var(--text-muted);">Manage Cash/Bank UPI accounts, GST, Invoice numbering, Stamp &amp; Signature PNG, and Day/Month Accounts.</div>
        </div>
        <div class="mode-tabs" id="accTabs">
          <button type="button" class="mode-tab active" data-atab="overview">📊 Accounts Overview</button>
          <button type="button" class="mode-tab" data-atab="billing">🧾 Billing, GST &amp; Banks</button>
          <button type="button" class="mode-tab" data-atab="stampsign">🔏 Stamp &amp; Sign PNG</button>
        </div>
      </section>

      <!-- TAB 1: ACCOUNTS OVERVIEW -->
      <section id="accTabOverview" style="display:flex; flex-direction:column; gap:14px;">
        <div id="accKpiGrid" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px;"></div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:14px;">
          <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:13.5px;">🏦 UPI / Bank Account Wise Collection (This Month)</strong>
              <button type="button" class="btn btn-sm" id="btnAccMonthRep">Monthly Report →</button>
            </div>
            <div id="accBankList" style="display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--text-muted);"></div>
          </section>

          <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
            <strong style="font-size:13.5px;">⚡ Quick Accounts &amp; Database Shortcuts</strong>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <button type="button" class="btn" id="btnAccGoDay">📅 Day-Wise Print</button>
              <button type="button" class="btn" id="btnAccGoMonth">📆 Monthly Report</button>
              <button type="button" class="btn" id="btnAccGoCust">👥 Customer Details</button>
              <button type="button" class="btn" id="btnAccGoPoster">📋 Rate Card Poster</button>
              <button type="button" class="btn" id="btnAccGoSettings">⚙️ All Software Settings</button>
              <button type="button" class="btn btn-primary" id="btnAccGoStamps">🔏 Setup Stamp &amp; Sign</button>
            </div>
            <div id="accDbNote" style="font-size:11.5px; color:var(--text-muted); padding-top:4px; border-top:1px dashed var(--border);"></div>
          </section>
        </div>
      </section>

      <!-- TAB 2: BILLING, GST & BANK ACCOUNTS SETTINGS -->
      <section id="accTabBilling" hidden class="card" style="padding:16px; display:flex; flex-direction:column; gap:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:14px;">🧾 Billing, Tax (GST), Invoice &amp; Bank Accounts Configuration</strong>
            <div style="font-size:12px; color:var(--text-muted);">All changes save directly to your MS Access / Local database and apply to Billing &amp; Reports immediately.</div>
          </div>
          <button type="button" class="btn btn-primary" id="btnAccSaveBilling">💾 Save Accounts &amp; Billing Config</button>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px;">
          <div class="field"><label for="acInvPrefix">Invoice Prefix</label><input type="text" id="acInvPrefix" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
          <div class="field"><label for="acNextNum">Next Invoice #</label><input type="number" id="acNextNum" min="1" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" /></div>
          <div class="field"><label for="acUpiId">Primary Shop UPI ID (QR)</label><input type="text" id="acUpiId" placeholder="yourshop@okaxis" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" /></div>
          <div class="field"><label for="acUpiName">UPI Payee Name</label><input type="text" id="acUpiName" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          <div class="field"><label for="acGstin">Shop GSTIN Number</label><input type="text" id="acGstin" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          <div class="field">
            <label for="acGstRate">Default GST Slab (%)</label>
            <select id="acGstRate" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
              <option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option>
            </select>
          </div>
        </div>

        <div style="display:flex; gap:14px; align-items:center; flex-wrap:wrap;">
          <label class="page-check" style="font-size:12.5px;"><input type="checkbox" id="acGstEnabled" /> Enable GST Billing by Default</label>
        </div>

        <div class="field">
          <label for="acUpiAccounts">Bank &amp; UPI Accounts List (comma-separated — shown in Cash/UPI/Due &amp; Billing)</label>
          <input type="text" id="acUpiAccounts" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
        </div>

        <div style="display:grid; grid-template-columns:1fr 2fr; gap:10px;">
          <div class="field"><label for="acSignatory">Signatory Title</label><input type="text" id="acSignatory" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          <div class="field"><label for="acBillTerms">Invoice Footer / Terms</label><input type="text" id="acBillTerms" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
        </div>
      </section>

      <!-- TAB 3: STAMP PNG & SIGNATURE PNG AUTO-INVOICE -->
      <section id="accTabStampSign" hidden class="card" style="padding:16px; display:flex; flex-direction:column; gap:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:14px;">🔏 Rubber Stamp PNG &amp; Authorized Signature PNG</strong>
            <div style="font-size:12px; color:var(--text-muted);">Upload Stamp PNG and Signature PNG once — every newly generated or open invoice updates automatically!</div>
          </div>
          <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
            <label class="page-check" style="font-size:12px;"><input type="checkbox" id="acStripWhiteBg" checked /> Auto-clean white paper background</label>
            <button type="button" class="btn btn-primary" id="btnAccSaveStampSign">💾 Save Stamp &amp; Sign</button>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:14px;">
          <div class="card" style="padding:12px; background:var(--surface-2); display:flex; flex-direction:column; gap:10px;">
            <strong style="font-size:13px;">Shop Rubber Stamp (.png / photo)</strong>
            <div style="height:120px; border-radius:8px; border:1px dashed var(--border); background:#ffffff; display:flex; align-items:center; justify-content:center; padding:8px;">
              <img id="acStampPrev" alt="Rubber Stamp Preview" style="max-height:104px; max-width:100%; object-fit:contain; display:none;" />
              <span id="acStampEmpty" style="font-size:12px; color:#64748b;">No Stamp uploaded yet</span>
            </div>
            <div style="display:flex; gap:8px;">
              <button type="button" class="btn btn-sm btn-primary" id="btnAcPickStamp">Upload Stamp PNG</button>
              <button type="button" class="btn btn-sm" id="btnAcClearStamp">Remove</button>
              <input type="file" id="acStampInput" accept="image/*" hidden />
            </div>
          </div>

          <div class="card" style="padding:12px; background:var(--surface-2); display:flex; flex-direction:column; gap:10px;">
            <strong style="font-size:13px;">Authorized Signature (.png / scan)</strong>
            <div style="height:120px; border-radius:8px; border:1px dashed var(--border); background:#ffffff; display:flex; align-items:center; justify-content:center; padding:8px;">
              <img id="acSignPrev" alt="Signature Preview" style="max-height:96px; max-width:100%; object-fit:contain; display:none;" />
              <span id="acSignEmpty" style="font-size:12px; color:#64748b;">No Signature uploaded yet</span>
            </div>
            <div style="display:flex; gap:8px;">
              <button type="button" class="btn btn-sm btn-primary" id="btnAcPickSign">Upload Sign PNG</button>
              <button type="button" class="btn btn-sm" id="btnAcClearSign">Remove</button>
              <input type="file" id="acSignInput" accept="image/*" hidden />
            </div>
          </div>
        </div>
      </section>
    </div>
  `;

  function renderOverview() {
    const bills = getRecentBills();
    const todays = bills.filter((b) => toYmd(b.invoiceDate) === todayYmd);
    const months = bills.filter((b) => toYmd(b.invoiceDate).startsWith(curYm));
    const custCount = getSavedCustomerDirectory().length;

    let tTot = 0, tCash = 0, tUpi = 0, mTot = 0, mCash = 0, mUpi = 0, openDue = 0;
    const byBankMonth = new Map();
    for (const b of todays) {
      const bd = computeBillBreakdown(b);
      tTot += bd.total; tCash += bd.cash; tUpi += bd.upi;
    }
    for (const b of months) {
      const bd = computeBillBreakdown(b);
      mTot += bd.total; mCash += bd.cash; mUpi += bd.upi;
      if (bd.upi > 0) {
        const acct = (b.upiAccount || 'Primary Shop UPI').trim();
        byBankMonth.set(acct, (byBankMonth.get(acct) || 0) + bd.upi);
      }
    }
    for (const b of bills) {
      openDue += computeBillBreakdown(b).due;
    }

    const kpi = (title, main, sub, color = 'var(--text)') => `
      <div class="card" style="padding:12px 14px; display:flex; flex-direction:column; gap:3px;">
        <span style="font-size:11.5px; color:var(--text-muted); font-weight:600;">${title}</span>
        <strong style="font-size:21px; color:${color};">${main}</strong>
        <span style="font-size:11px; color:var(--text-muted);">${sub}</span>
      </div>
    `;
    container.querySelector('#accKpiGrid').innerHTML =
      kpi(`Today's Collection (${todays.length})`, inrShort(tTot), `Cash ${inrShort(tCash)} · UPI ${inrShort(tUpi)}`) +
      kpi(`Monthly Revenue (${months.length})`, inrShort(mTot), `Cash ${inrShort(mCash)} · UPI ${inrShort(mUpi)}`, '#2563eb') +
      kpi('Open Customer Due (Khata)', inrShort(openDue), `${custCount} saved client(s)`, openDue > 0 ? '#dc2626' : '#059669') +
      kpi('Invoice Branding', (draft.stampDataUrl || draft.signDataUrl) ? 'Stamp/Sign Active' : 'Pending Upload', `${draft.invoicePrefix}${draft.nextInvoiceNum} next`);

    const bankWrap = container.querySelector('#accBankList');
    bankWrap.innerHTML = '';
    if (!byBankMonth.size) {
      bankWrap.textContent = 'No UPI / Bank collections recorded this month yet.';
    } else {
      for (const [acct, amt] of byBankMonth.entries()) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; padding:7px 10px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2);';
        row.innerHTML = `<strong style="color:var(--text);">${escapeHtml(acct)}</strong><strong style="color:#2563eb;">${inrShort(amt)}</strong>`;
        bankWrap.appendChild(row);
      }
    }

    const dbInfo = getDesktopStorageInfo();
    container.querySelector('#accDbNote').textContent = `${dbInfo.engine} · ${bills.length} stored transaction(s) · ${custCount} customer(s)`;
  }

  function hydrateForms() {
    draft = getShopSettings();
    container.querySelector('#acInvPrefix').value = draft.invoicePrefix || 'INV-';
    container.querySelector('#acNextNum').value = String(draft.nextInvoiceNum || 1);
    container.querySelector('#acUpiId').value = draft.upiId || '';
    container.querySelector('#acUpiName').value = draft.upiName || '';
    container.querySelector('#acGstin').value = draft.gstin || '';
    container.querySelector('#acGstRate').value = String(draft.gstRate || 18);
    container.querySelector('#acGstEnabled').checked = !!draft.gstEnabled;
    container.querySelector('#acUpiAccounts').value = (Array.isArray(draft.upiAccounts) ? draft.upiAccounts : []).join(', ');
    container.querySelector('#acSignatory').value = draft.signatory || 'Authorized Signatory';
    container.querySelector('#acBillTerms').value = draft.billTerms || '';

    const setPrev = (imgId, emptyId, src) => {
      const im = container.querySelector(imgId);
      const em = container.querySelector(emptyId);
      if (src) { im.src = src; im.style.display = 'block'; em.style.display = 'none'; }
      else { im.removeAttribute('src'); im.style.display = 'none'; em.style.display = 'block'; }
    };
    setPrev('#acStampPrev', '#acStampEmpty', draft.stampDataUrl);
    setPrev('#acSignPrev', '#acSignEmpty', draft.signDataUrl);
  }

  function switchTab(t) {
    activeTab = t;
    container.querySelector('#accTabOverview').hidden = t !== 'overview';
    container.querySelector('#accTabBilling').hidden = t !== 'billing';
    container.querySelector('#accTabStampSign').hidden = t !== 'stampsign';
    container.querySelector('#accTabs').querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.atab === t));
  }

  container.querySelector('#accTabs').addEventListener('click', (e) => {
    const b = e.target.closest('.mode-tab[data-atab]');
    if (b) switchTab(b.dataset.atab);
  });

  container.querySelector('#btnAccMonthRep').addEventListener('click', () => { sessionStorage.setItem('openReportTabOnce', 'month'); navigate('reports'); });
  container.querySelector('#btnAccGoDay').addEventListener('click', () => navigate('reports'));
  container.querySelector('#btnAccGoMonth').addEventListener('click', () => { sessionStorage.setItem('openReportTabOnce', 'month'); navigate('reports'); });
  container.querySelector('#btnAccGoCust').addEventListener('click', () => navigate('customers'));
  container.querySelector('#btnAccGoPoster').addEventListener('click', () => { sessionStorage.setItem('openRatePosterOnce', '1'); navigate('bill-invoice'); });
  container.querySelector('#btnAccGoSettings').addEventListener('click', () => navigate('settings'));
  container.querySelector('#btnAccGoStamps').addEventListener('click', () => switchTab('stampsign'));

  container.querySelector('#btnAccSaveBilling').addEventListener('click', () => {
    draft = saveShopSettings({
      invoicePrefix: container.querySelector('#acInvPrefix').value.trim() || 'INV-',
      nextInvoiceNum: Math.max(1, Math.round(Number(container.querySelector('#acNextNum').value) || 1)),
      upiId: container.querySelector('#acUpiId').value.trim(),
      upiName: container.querySelector('#acUpiName').value.trim() || draft.shopName,
      gstin: container.querySelector('#acGstin').value.trim().toUpperCase(),
      gstRate: Number(container.querySelector('#acGstRate').value) || 18,
      gstEnabled: container.querySelector('#acGstEnabled').checked,
      upiAccounts: container.querySelector('#acUpiAccounts').value.split(',').map((x) => x.trim()).filter(Boolean),
      signatory: container.querySelector('#acSignatory').value.trim() || 'Authorized Signatory',
      billTerms: container.querySelector('#acBillTerms').value.trim()
    });
    renderOverview();
    toast('Accounts, GST & Bank settings saved permanently!');
  });

  const stampInp = container.querySelector('#acStampInput');
  const signInp = container.querySelector('#acSignInput');
  container.querySelector('#btnAcPickStamp').addEventListener('click', () => stampInp.click());
  container.querySelector('#btnAcPickSign').addEventListener('click', () => signInp.click());
  container.querySelector('#btnAcClearStamp').addEventListener('click', () => { draft.stampDataUrl = ''; hydrateForms(); });
  container.querySelector('#btnAcClearSign').addEventListener('click', () => { draft.signDataUrl = ''; hydrateForms(); });

  stampInp.addEventListener('change', async () => {
    const f = stampInp.files?.[0]; stampInp.value = '';
    if (!f) return;
    try {
      const stripBg = container.querySelector('#acStripWhiteBg').checked;
      draft.stampDataUrl = await stampSignToPngDataUrl(f, 360, stripBg);
      const saved = saveShopSettings({ stampDataUrl: draft.stampDataUrl });
      draft = saved;
      hydrateForms();
      renderOverview();
      toast('Stamp PNG uploaded & auto-applied to invoices!');
    } catch (e) { toast('Stamp upload failed: ' + e.message); }
  });

  signInp.addEventListener('change', async () => {
    const f = signInp.files?.[0]; signInp.value = '';
    if (!f) return;
    try {
      const stripBg = container.querySelector('#acStripWhiteBg').checked;
      draft.signDataUrl = await stampSignToPngDataUrl(f, 360, stripBg);
      const saved = saveShopSettings({ signDataUrl: draft.signDataUrl });
      draft = saved;
      hydrateForms();
      renderOverview();
      toast('Signature PNG uploaded & auto-applied to invoices!');
    } catch (e) { toast('Sign upload failed: ' + e.message); }
  });

  container.querySelector('#btnAccSaveStampSign').addEventListener('click', () => {
    draft = saveShopSettings({
      stampDataUrl: draft.stampDataUrl || '',
      signDataUrl: draft.signDataUrl || ''
    });
    hydrateForms();
    renderOverview();
    toast('Stamp & Signature PNG saved — active on all future invoices!');
  });

  const onSync = () => {
    if (!document.body.contains(container)) {
      window.removeEventListener('ccs-ledger-updated', onSync);
      return;
    }
    renderOverview();
  };
  window.addEventListener('ccs-ledger-updated', onSync);

  hydrateForms();
  renderOverview();
}

import { escapeHtml, fileToDataUrl, stampSignToPngDataUrl } from '../core/canvas-utils.js';
import {
  activateDesktopLicenseKey,
  DEFAULT_SHOP_SETTINGS,
  getCustomerProfiles,
  getDesktopStorageInfo,
  getRecentBills,
  getSavedResumeTemplates,
  getShopSettings,
  isShopNameLocked,
  replaceAllRecentBills,
  resetShopSettings,
  restoreDesktopMdbBytes,
  saveCustomerProfile,
  saveCustomResumeTemplate,
  saveShopSettings,
  selectDesktopDbLocation
} from '../core/shop-settings.js';

export function mountShopSettingsTool(container, { navigate, setActions, toast }) {
  let draft = getShopSettings();
  const savedTheme = localStorage.getItem('cafestudio-theme') || 'light';

  setActions([
    {
      id: 'btnStTopOpenBill',
      label: '🧾 Open Billing',
      className: 'btn',
      onClick: () => navigate('bill-invoice')
    },
    {
      id: 'btnStTopPoster',
      label: '📋 Print Rate List Poster',
      className: 'btn btn-primary',
      onClick: () => {
        sessionStorage.setItem('openRatePosterOnce', '1');
        navigate('bill-invoice');
      }
    }
  ]);

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:14px; max-width:1080px; margin:0 auto; width:100%; overflow-y:auto; padding-bottom:24px;">
      <!-- 1. Software Interface & Defaults (Dedicated Save) -->
      <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:13.5px;">🎛️ Interface &amp; Startup Defaults</strong>
            <div style="font-size:11.5px; color:var(--text-muted);">Choose default theme, opening workspace &amp; wall poster color.</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btnSaveInterface">💾 Save Interface</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px; align-items:end;">
          <div class="field">
            <label for="stThemeMode">App Theme Mode</label>
            <select id="stThemeMode" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
              <option value="light">☀️ Light Studio Mode</option>
              <option value="dark">🌙 Dark Night Mode</option>
            </select>
          </div>
          <div class="field">
            <label for="stStartupTool">Startup Landing Screen</label>
            <select id="stStartupTool" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
              <option value="home">🏠 Home Dashboard</option>
              <option value="auto-crop">📄 Auto Crop &amp; PDF</option>
              <option value="bill-invoice">🧾 Cafe Bill &amp; Invoice</option>
              <option value="photo-print">📸 Photo Print &amp; Bg Remove</option>
              <option value="photo-sign">📐 Photo &amp; Sign Resizer</option>
              <option value="resume-maker">📄 Resume &amp; CV Maker</option>
            </select>
          </div>
          <div class="field">
            <label for="stPosterTheme">Rate Poster Color Theme</label>
            <select id="stPosterTheme" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
              <option value="indigo">Royal Blue</option>
              <option value="teal">Emerald Teal</option>
              <option value="crimson">Studio Red</option>
              <option value="gold">Premium Gold</option>
            </select>
          </div>
        </div>
      </section>

      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:14px;">
        <!-- 2. Shop Profile & Branding (Locked Shop Name + Editable Contact & Logo + Dedicated Save) -->
        <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <strong style="font-size:13.5px;">🏪 Shop Profile &amp; Branding</strong>
            <button type="button" class="btn btn-sm btn-primary" id="btnSaveProfile">💾 Save Profile</button>
          </div>
          <div class="field">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <label for="stShopName">Registered Shop / Cafe Name</label>
              <span id="stShopLockTag" style="font-size:10.5px; color:var(--accent); font-weight:600;">🔒 Permanent per License</span>
            </div>
            <input type="text" id="stShopName" style="padding:7px 9px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:700;" />
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field">
              <label for="stBrandShort">Software Title</label>
              <input type="text" id="stBrandShort" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
            </div>
            <div class="field">
              <label for="stPhone">Shop Phone / WhatsApp</label>
              <input type="text" id="stPhone" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
            </div>
          </div>
          <div class="field">
            <label for="stTagline">Services Tagline</label>
            <input type="text" id="stTagline" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
          </div>
          <div class="field">
            <label for="stAddress">Shop Address</label>
            <input type="text" id="stAddress" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
          </div>
          <div class="field">
            <label for="stEmail">Shop Email</label>
            <input type="text" id="stEmail" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
          </div>

          <div style="display:flex; align-items:center; gap:12px; padding-top:6px; border-top:1px dashed var(--border);">
            <img id="stLogoPreview" alt="Shop Logo" style="width:52px; height:52px; border-radius:8px; object-fit:contain; background:var(--surface-2); border:1px solid var(--border); display:none;" />
            <div style="display:flex; flex-direction:column; gap:5px; flex:1;">
              <span style="font-size:12px; font-weight:600;">Shop Logo (Shown on Bills, Rate Poster &amp; QR)</span>
              <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-sm" id="btnStPickLogo">Upload Logo</button>
                <button type="button" class="btn btn-sm" id="btnStClearLogo">Remove</button>
                <input type="file" id="stLogoInput" accept="image/*" hidden />
              </div>
            </div>
          </div>
        </section>

        <!-- 3. Billing, GST & UPI Configuration (Dedicated Save) -->
        <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <strong style="font-size:13.5px;">🧾 Invoice, Tax (GST) &amp; UPI Defaults</strong>
            <button type="button" class="btn btn-sm btn-primary" id="btnSaveBilling">💾 Save Billing &amp; Tax</button>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field">
              <label for="stInvPrefix">Invoice Prefix</label>
              <input type="text" id="stInvPrefix" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
            </div>
            <div class="field">
              <label for="stNextNum">Next Invoice No.</label>
              <input type="number" id="stNextNum" min="1" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
            </div>
            <div class="field">
              <label for="stUpiId">Default UPI ID (VPA)</label>
              <input type="text" id="stUpiId" placeholder="yourshop@okaxis" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" />
            </div>
            <div class="field">
              <label for="stUpiName">UPI Payee Name</label>
              <input type="text" id="stUpiName" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
            </div>
          </div>

          <div style="display:flex; gap:14px; align-items:center; flex-wrap:wrap; padding-top:4px;">
            <label class="page-check" style="font-size:12.5px;"><input type="checkbox" id="stGstEnabled" /> Enable GST Billing by Default</label>
            <label style="font-size:12px; display:inline-flex; gap:6px; align-items:center;">Default GST %
              <select id="stGstRate" style="padding:4px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);">
                <option value="5">5%</option>
                <option value="12">12%</option>
                <option value="18">18%</option>
                <option value="28">28%</option>
              </select>
            </label>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field">
              <label for="stGstin">GSTIN Number</label>
              <input type="text" id="stGstin" placeholder="22AAAAA0000A1Z5" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
            </div>
            <div class="field">
              <label for="stSignatory">Bill Signatory Label</label>
              <input type="text" id="stSignatory" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" />
            </div>
          </div>

          <div class="field">
            <label for="stUpiAccounts">Saved UPI Bank / Account Presets (comma separated)</label>
            <input type="text" id="stUpiAccounts" placeholder="Primary Shop UPI, SBI Current A/C, HDFC Savings A/C, PhonePe" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
          </div>

          <div class="field">
            <label for="stBillTerms">Default Bill Footer Note / Terms</label>
            <textarea id="stBillTerms" rows="2" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;"></textarea>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding-top:6px; border-top:1px dashed var(--border);">
            <div style="display:flex; align-items:center; gap:8px;">
              <img id="stStampPreview" alt="Stamp" style="width:42px; height:42px; border-radius:6px; object-fit:contain; background:#ffffff; border:1px solid var(--border); display:none;" />
              <div style="display:flex; flex-direction:column; gap:4px;">
                <span style="font-size:11.5px; font-weight:600;">Rubber Stamp PNG</span>
                <div style="display:flex; gap:4px;">
                  <button type="button" class="btn btn-sm" id="btnStPickStamp">Upload Stamp</button>
                  <button type="button" class="btn btn-sm" id="btnStClearStamp">✕</button>
                  <input type="file" id="stStampInput" accept="image/*" hidden />
                </div>
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:8px;">
              <img id="stSignPreview" alt="Sign" style="width:42px; height:42px; border-radius:6px; object-fit:contain; background:#ffffff; border:1px solid var(--border); display:none;" />
              <div style="display:flex; flex-direction:column; gap:4px;">
                <span style="font-size:11.5px; font-weight:600;">Signature PNG</span>
                <div style="display:flex; gap:4px;">
                  <button type="button" class="btn btn-sm" id="btnStPickSign">Upload Sign</button>
                  <button type="button" class="btn btn-sm" id="btnStClearSign">✕</button>
                  <input type="file" id="stSignInput" accept="image/*" hidden />
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- 4. Editable Shop Rate Card (Dedicated Save + Wall Poster Shortcut) -->
      <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:13.5px;">⚡ Service Rate Card (Invoices &amp; Wall Poster)</strong>
            <div style="font-size:11.5px; color:var(--text-muted);">Add, edit, or delete services and save your shop rate list permanently to database.</div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnStPosterFromCard">📋 Poster Print Preview</button>
            <button type="button" class="btn btn-sm" id="btnStAddSrv">+ Add Service</button>
            <button type="button" class="btn btn-sm btn-primary" id="btnSaveRates">💾 Save Rate Card</button>
          </div>
        </div>
        <div id="stServicesList" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(290px, 1fr)); gap:8px;"></div>
      </section>

      <!-- 5. Database Location, Backup & Restore (MS Access .mdb + Full JSON Snapshot for OS Reinstall Safety) -->
      <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:13.5px;">🗄️ Database Storage, Location, Backup &amp; Restore (All Settings &amp; Invoices)</strong>
            <div id="stStatsInfo" style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">All settings, rates, invoices &amp; resume templates are stored locally in database.</div>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:1fr auto; gap:8px; align-items:center;">
          <input type="text" id="stDbPath" readonly style="padding:6px 9px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-family:monospace; font-size:12px;" />
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnStSelectDbLoc">📂 Select DB Location (D:\ / Folder)</button>
            <button type="button" class="btn btn-sm" id="btnStOpenDbDir" hidden>Open Folder</button>
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding-top:4px;">
          <span style="font-size:11.5px; color:var(--text-muted);">
            Save DB on <b>D:\</b> or export backups so if Windows OS is reinstalled, all generated invoices &amp; settings restore cleanly.
          </span>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnStBackupMdb" hidden>↓ Backup .mdb File</button>
            <button type="button" class="btn btn-sm btn-primary" id="btnStExport">↓ Backup Full Database (.json)</button>
            <button type="button" class="btn btn-sm" id="btnStImport">↑ Restore Database (.mdb / .json)</button>
            <input type="file" id="stImportInput" accept=".json,.mdb,application/json,application/x-msaccess" hidden />
            <button type="button" class="btn btn-sm btn-danger" id="btnStReset">Reset Defaults</button>
          </div>
        </div>
      </section>

      <!-- 6. RSA-2048 License Status, Diagnostics & Company Contact -->
      <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong style="font-size:13.5px;">🔐 Product License, Release Diagnostics &amp; Developer Support</strong>
          <div style="display:flex; gap:6px; align-items:center;">
            <span id="stReleaseBadge" style="font-size:11px; padding:3px 9px; border-radius:999px; background:var(--accent-soft); color:var(--accent); font-weight:700;">v1.2.0 Release</span>
            <button type="button" class="btn btn-sm" id="btnStOpenLogs" hidden>🪵 Open Logs Folder</button>
          </div>
        </div>
        <div id="stDbLicenseSummary" style="font-size:12px; color:var(--text-muted);">Checking activation status...</div>
        <div id="stLicenseBox" hidden style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding-top:6px; border-top:1px dashed var(--border);">
          <input type="text" id="stLicKeyInput" placeholder="Paste Product Key (CCPROD1... or CCLIC1...)" style="flex:1; min-width:220px; padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-family:monospace; font-size:12px;" />
          <button type="button" class="btn btn-sm btn-primary" id="btnStActivateKey">🔐 Update License Key</button>
        </div>
      </section>
    </div>
  `;

  const inp = (id) => container.querySelector(id);
  const logoPrev = inp('#stLogoPreview');
  const logoInput = inp('#stLogoInput');
  const servicesWrap = inp('#stServicesList');
  const statsInfo = inp('#stStatsInfo');

  function renderLogo() {
    if (draft.logoDataUrl) {
      logoPrev.src = draft.logoDataUrl;
      logoPrev.style.display = 'block';
    } else {
      logoPrev.removeAttribute('src');
      logoPrev.style.display = 'none';
    }
    const stPrev = inp('#stStampPreview');
    const sgPrev = inp('#stSignPreview');
    if (stPrev) {
      if (draft.stampDataUrl) { stPrev.src = draft.stampDataUrl; stPrev.style.display = 'block'; }
      else { stPrev.removeAttribute('src'); stPrev.style.display = 'none'; }
    }
    if (sgPrev) {
      if (draft.signDataUrl) { sgPrev.src = draft.signDataUrl; sgPrev.style.display = 'block'; }
      else { sgPrev.removeAttribute('src'); sgPrev.style.display = 'none'; }
    }
  }

  function renderServices() {
    servicesWrap.innerHTML = '';
    draft.quickServices.forEach((srv, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:grid; grid-template-columns:1fr 78px 30px; gap:6px; align-items:center; padding:6px 8px; border-radius:8px; background:var(--surface-2); border:1px solid var(--border);';
      row.innerHTML = `
        <input type="text" value="${escapeHtml(srv.name)}" style="padding:4px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface); font-size:12px;" />
        <input type="number" min="0" value="${Number(srv.rate) || 0}" style="padding:4px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface); font-size:12px; font-weight:600;" />
        <button type="button" class="btn btn-sm" title="Remove service">✕</button>
      `;
      const [nameEl, rateEl, delBtn] = row.children;
      nameEl.addEventListener('input', () => { srv.name = nameEl.value; });
      rateEl.addEventListener('input', () => { srv.rate = Number(rateEl.value) || 0; });
      delBtn.addEventListener('click', () => {
        draft.quickServices.splice(idx, 1);
        renderServices();
      });
      servicesWrap.appendChild(row);
    });
  }

  function hydrateForm() {
    const info = getDesktopStorageInfo();
    const locked = isShopNameLocked();

    inp('#stThemeMode').value = localStorage.getItem('cafestudio-theme') || savedTheme;
    inp('#stStartupTool').value = draft.startupTool || 'home';
    inp('#stPosterTheme').value = draft.posterTheme || 'indigo';

    const shopEl = inp('#stShopName');
    shopEl.value = locked ? info.license.shopName : draft.shopName;
    shopEl.readOnly = locked;
    shopEl.disabled = locked;
    inp('#stShopLockTag').textContent = locked
      ? '🔒 Locked to Licensed Shop (Permanent)'
      : '🔒 Locks permanently once License activated';

    inp('#stBrandShort').value = draft.brandShort || 'CSC Desk Pro';
    inp('#stTagline').value = draft.tagline;
    inp('#stPhone').value = draft.phone;
    inp('#stEmail').value = draft.email;
    inp('#stAddress').value = draft.address;
    inp('#stInvPrefix').value = draft.invoicePrefix;
    inp('#stNextNum').value = String(draft.nextInvoiceNum);
    inp('#stUpiId').value = draft.upiId;
    inp('#stUpiName').value = draft.upiName;
    inp('#stGstEnabled').checked = !!draft.gstEnabled;
    inp('#stGstRate').value = String(draft.gstRate || 18);
    inp('#stGstin').value = draft.gstin;
    inp('#stSignatory').value = draft.signatory;
    inp('#stUpiAccounts').value = (Array.isArray(draft.upiAccounts) ? draft.upiAccounts : []).join(', ');
    inp('#stBillTerms').value = draft.billTerms;
    renderLogo();
    renderServices();

    const savedTpls = getSavedResumeTemplates().length;
    const billCnt = getRecentBills().length;
    const lastBk = localStorage.getItem('cscLastBackupAt');
    const bkLabel = lastBk ? new Date(lastBk).toLocaleDateString('en-IN') : 'No backup exported yet';
    statsInfo.textContent = `${info.engine} · ${draft.quickServices.length} shop rates · ${billCnt} saved invoices · ${savedTpls} templates · Last Backup: ${bkLabel}.`;
    inp('#stDbPath').value = info.desktop ? info.dbPath : 'Browser LocalStorage (Install Desktop EXE for D:\\ MS Access .mdb)';

    const verEl = inp('#stReleaseBadge');
    const btnLogs = inp('#btnStOpenLogs');
    if (verEl) verEl.textContent = `v${info.appVersion || '1.2.0'} Release`;

    const sumEl = inp('#stDbLicenseSummary');
    const btnDir = inp('#btnStOpenDbDir');
    const btnMdb = inp('#btnStBackupMdb');
    const licBox = inp('#stLicenseBox');
    if (info.desktop) {
      const lic = info.license || {};
      sumEl.innerHTML = `Licensed Shop: <b>${escapeHtml(lic.shopName || '')}</b> · Plan: <b>${escapeHtml(lic.plan || 'Active')}</b> · Valid till: <b>${escapeHtml(lic.expiresAt || '—')}</b> · Machine ID: <code>${escapeHtml(lic.machineId || '')}</code><br>© 2026 Intellectual Technology (intellectualtechnology.in) · Support &amp; License: <b>M. 9803721979</b>`;
      btnDir.hidden = false;
      btnMdb.hidden = false;
      if (btnLogs) btnLogs.hidden = false;
      licBox.hidden = false;
    } else {
      sumEl.innerHTML = `Engine: <b>${escapeHtml(info.engine)}</b> · Offline Cache: <b>${'serviceWorker' in navigator ? 'PWA Enabled' : 'Standard'}</b> · © 2026 Intellectual Technology (intellectualtechnology.in) · Setup &amp; Product Key: <b>M. 9803721979</b>`;
      btnDir.hidden = true;
      btnMdb.hidden = true;
      if (btnLogs) btnLogs.hidden = true;
      licBox.hidden = true;
    }
  }

  // Per-section isolated save permissions
  inp('#btnSaveInterface').addEventListener('click', () => {
    const t = inp('#stThemeMode').value;
    document.documentElement.dataset.theme = t;
    localStorage.setItem('cafestudio-theme', t);
    const tl = document.getElementById('themeLabel');
    if (tl) tl.textContent = t === 'dark' ? 'Light Mode' : 'Dark Mode';

    draft = saveShopSettings({
      startupTool: inp('#stStartupTool').value || 'home',
      posterTheme: inp('#stPosterTheme').value || 'indigo'
    });
    hydrateForm();
    toast('Interface & startup defaults saved to database.');
  });

  inp('#btnSaveProfile').addEventListener('click', () => {
    const patch = {
      brandShort: inp('#stBrandShort').value.trim() || 'CSC Desk Pro',
      tagline: inp('#stTagline').value.trim(),
      phone: inp('#stPhone').value.trim(),
      email: inp('#stEmail').value.trim(),
      address: inp('#stAddress').value.trim(),
      logoDataUrl: draft.logoDataUrl || ''
    };
    if (!isShopNameLocked()) {
      patch.shopName = inp('#stShopName').value.trim() || DEFAULT_SHOP_SETTINGS.shopName;
    }
    draft = saveShopSettings(patch);
    hydrateForm();
    toast('Shop profile & contact saved to database.');
  });

  inp('#btnSaveBilling').addEventListener('click', () => {
    draft = saveShopSettings({
      invoicePrefix: inp('#stInvPrefix').value.trim() || 'INV-',
      nextInvoiceNum: Math.max(1, Math.round(Number(inp('#stNextNum').value) || 1)),
      upiId: inp('#stUpiId').value.trim(),
      upiName: inp('#stUpiName').value.trim() || draft.shopName,
      gstEnabled: inp('#stGstEnabled').checked,
      gstRate: Number(inp('#stGstRate').value) || 18,
      gstin: inp('#stGstin').value.trim().toUpperCase(),
      signatory: inp('#stSignatory').value.trim() || 'Authorized Signatory',
      upiAccounts: inp('#stUpiAccounts').value.split(',').map((x) => x.trim()).filter(Boolean),
      billTerms: inp('#stBillTerms').value.trim(),
      stampDataUrl: draft.stampDataUrl || '',
      signDataUrl: draft.signDataUrl || ''
    });
    hydrateForm();
    toast('Billing, GST & UPI settings saved to database.');
  });

  inp('#btnSaveRates').addEventListener('click', () => {
    const cleaned = draft.quickServices
      .filter((s) => String(s.name || '').trim())
      .map((s) => ({ name: s.name.trim(), rate: Number(s.rate) || 0 }));
    draft = saveShopSettings({ quickServices: cleaned });
    hydrateForm();
    toast(`Saved ${cleaned.length} service rates to database.`);
  });

  inp('#stThemeMode').addEventListener('change', () => {
    const t = inp('#stThemeMode').value;
    document.documentElement.dataset.theme = t;
    localStorage.setItem('cafestudio-theme', t);
    const tl = document.getElementById('themeLabel');
    if (tl) tl.textContent = t === 'dark' ? 'Light Mode' : 'Dark Mode';
  });

  inp('#btnStPosterFromCard').addEventListener('click', () => {
    const cleaned = draft.quickServices.filter((s) => String(s.name || '').trim());
    draft = saveShopSettings({ quickServices: cleaned });
    sessionStorage.setItem('openRatePosterOnce', '1');
    navigate('bill-invoice');
  });

  const stampInp = inp('#stStampInput');
  const signInp = inp('#stSignInput');
  inp('#btnStPickStamp')?.addEventListener('click', () => stampInp.click());
  inp('#btnStClearStamp')?.addEventListener('click', () => { draft.stampDataUrl = ''; draft = saveShopSettings({ stampDataUrl: '' }); renderLogo(); toast('Stamp removed.'); });
  inp('#btnStPickSign')?.addEventListener('click', () => signInp.click());
  inp('#btnStClearSign')?.addEventListener('click', () => { draft.signDataUrl = ''; draft = saveShopSettings({ signDataUrl: '' }); renderLogo(); toast('Signature removed.'); });
  stampInp?.addEventListener('change', async () => {
    const f = stampInp.files?.[0]; stampInp.value = '';
    if (!f) return;
    try {
      draft.stampDataUrl = await stampSignToPngDataUrl(f, 360, true);
      draft = saveShopSettings({ stampDataUrl: draft.stampDataUrl });
      renderLogo();
      toast('Stamp PNG saved — auto-applies to all invoices!');
    } catch (err) { toast('Stamp failed: ' + err.message); }
  });
  signInp?.addEventListener('change', async () => {
    const f = signInp.files?.[0]; signInp.value = '';
    if (!f) return;
    try {
      draft.signDataUrl = await stampSignToPngDataUrl(f, 360, true);
      draft = saveShopSettings({ signDataUrl: draft.signDataUrl });
      renderLogo();
      toast('Signature PNG saved — auto-applies to all invoices!');
    } catch (err) { toast('Sign failed: ' + err.message); }
  });

  inp('#btnStPickLogo').addEventListener('click', () => logoInput.click());
  inp('#btnStClearLogo').addEventListener('click', () => { draft.logoDataUrl = ''; renderLogo(); });
  logoInput.addEventListener('change', async () => {
    const f = logoInput.files?.[0];
    logoInput.value = '';
    if (!f) return;
    try {
      draft.logoDataUrl = await fileToDataUrl(f, 320);
      renderLogo();
      toast('Logo ready — click "Save Profile" to store in database.');
    } catch (err) { toast('Logo failed: ' + err.message); }
  });

  inp('#btnStAddSrv').addEventListener('click', () => {
    draft.quickServices.push({ name: 'New Cafe Service', rate: 25 });
    renderServices();
  });

  // Database Location, Backup (.mdb & Full JSON) & Restore
  inp('#btnStSelectDbLoc').addEventListener('click', async () => {
    const info = getDesktopStorageInfo();
    if (!info.desktop) {
      toast('Native D:\\ folder selection is active in the installed Windows app (CSCDeskPro). Use Backup / Restore JSON in Web Mode.');
      return;
    }
    try {
      const res = await selectDesktopDbLocation();
      if (res.cancelled) return;
      draft = getShopSettings();
      hydrateForm();
      toast(res.attachedExisting
        ? `Reattached existing MS Access DB at ${res.dbPath} (past invoices & settings restored!).`
        : `Database moved cleanly to ${res.dbPath}!`);
    } catch (err) { toast('Folder change failed: ' + err.message); }
  });

  inp('#btnStOpenDbDir').addEventListener('click', () => {
    fetch('/api/db/open-folder', { method: 'POST' }).catch(() => {});
  });
  inp('#btnStOpenLogs')?.addEventListener('click', () => {
    fetch('/api/system/open-logs', { method: 'POST' }).catch(() => {});
  });
  inp('#btnStBackupMdb').addEventListener('click', () => {
    localStorage.setItem('cscLastBackupAt', new Date().toISOString());
    hydrateForm();
    window.location.href = '/api/db/backup-mdb';
  });

  inp('#btnStExport').addEventListener('click', () => {
    const payload = {
      settings: getShopSettings(),
      recentBills: getRecentBills(),
      savedResumeTemplates: getSavedResumeTemplates(),
      customers: getCustomerProfiles(),
      exportedAt: new Date().toISOString()
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = `CSCDeskPro-Database-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 3500);
    localStorage.setItem('cscLastBackupAt', payload.exportedAt);
    hydrateForm();
    toast(`Backed up settings, ${payload.recentBills.length} invoices & ${payload.savedResumeTemplates.length} templates!`);
  });

  const importInp = inp('#stImportInput');
  inp('#btnStImport').addEventListener('click', () => importInp.click());
  importInp.addEventListener('change', async () => {
    const f = importInp.files?.[0];
    importInp.value = '';
    if (!f) return;
    try {
      if (f.name.toLowerCase().endsWith('.mdb')) {
        if (!getDesktopStorageInfo().desktop) {
          toast('To restore a binary .mdb file, open the installed Desktop CSC Desk Pro application.');
          return;
        }
        const buf = await f.arrayBuffer();
        await restoreDesktopMdbBytes(buf);
        draft = getShopSettings();
        hydrateForm();
        toast('Microsoft Access (.mdb) database restored cleanly with all invoices & settings!');
        return;
      }

      const parsed = JSON.parse(await f.text());
      if (parsed.settings) draft = saveShopSettings(parsed.settings);
      if (Array.isArray(parsed.recentBills)) replaceAllRecentBills(parsed.recentBills);
      if (Array.isArray(parsed.savedResumeTemplates)) {
        for (const tpl of parsed.savedResumeTemplates) saveCustomResumeTemplate(tpl);
      }
      if (Array.isArray(parsed.customers)) {
        for (const c of parsed.customers) saveCustomerProfile(c);
      }
      hydrateForm();
      toast('Full database backup restored permanently!');
    } catch (err) { toast('Restore failed: ' + err.message); }
  });

  inp('#btnStReset').addEventListener('click', () => {
    draft = resetShopSettings();
    hydrateForm();
    toast('Defaults restored (licensed shop name preserved).');
  });

  inp('#btnStActivateKey').addEventListener('click', async () => {
    const key = inp('#stLicKeyInput').value.trim();
    if (!key) { toast('Paste a signed CCPROD1 or CCLIC1 Product Key.'); return; }
    try {
      const res = await activateDesktopLicenseKey(key);
      if (res.valid) {
        inp('#stLicKeyInput').value = '';
        draft = getShopSettings();
        hydrateForm();
        toast(`License updated: ${res.plan} (${res.shopName})`);
      } else {
        toast('Activation rejected: ' + (res.error || 'Invalid key'));
      }
    } catch (err) { toast('License update failed: ' + err.message); }
  });

  hydrateForm();
}

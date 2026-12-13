import { TOOLS_CATALOG, createRouter } from './core/router.js';
import { mountHome } from './tools/home.js';
import { mountAutoCrop } from './tools/auto-crop.js';
import { mountMergePdf } from './tools/merge-pdf.js';
import { mountCompressTool } from './tools/compress.js';
import { mountPdfEditor } from './tools/pdf-editor.js';
import { mountIdCardTool } from './tools/id-card.js';
import { mountPhotoPrintTool } from './tools/photo-print.js';
import { mountPhotoSignTool } from './tools/photo-sign.js';
import { mountQrStudioTool } from './tools/qr-studio.js';
import { mountBillInvoiceTool } from './tools/bill-invoice.js';
import { mountAccountsTool } from './tools/accounts.js';
import { mountCustomersTool } from './tools/customers.js';
import { mountReportsTool } from './tools/reports.js';
import { mountGovtJobsTool, syncDailyJobsNow } from './tools/govt-jobs.js';
import { mountResumeMakerTool } from './tools/resume-maker.js';
import { mountShopSettingsTool } from './tools/settings.js';
import { renderIcon } from './core/icons.js';
import { escapeHtml } from './core/canvas-utils.js';
import { initGlobalQuickLedgerPopup } from './core/quick-ledger-popup.js';
import { getDesktopStorageInfo, getShopSettings, initShopStorageBridge, subscribeShopSettings } from './core/shop-settings.js';

const navList = document.getElementById('navList');
const workspace = document.getElementById('workspace');
const viewTitle = document.getElementById('viewTitle');
const viewSubtitle = document.getElementById('viewSubtitle');
const topbarActions = document.getElementById('topbarActions');
const sidebar = document.querySelector('.sidebar');
const toastEl = document.getElementById('toast');

let toastTimer = null;
function toast(msg, ms = 3600) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
}

function setActions(actions = []) {
  topbarActions.innerHTML = '';
  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = act.id || '';
    btn.className = act.className || 'btn';
    btn.textContent = act.label;
    btn.disabled = !!act.disabled;
    btn.addEventListener('click', act.onClick);
    topbarActions.appendChild(btn);
  }
}

function mountPlannedTool(container, tool, navigate) {
  setActions([]);
  container.innerHTML = `
    <div class="card" style="padding:28px; max-width:620px; margin:20px auto; text-align:center;">
      <div style="font-size:38px; margin-bottom:10px;">${escapeHtml(tool.icon || '')}</div>
      <h2 style="margin:0 0 8px;">${escapeHtml(tool.title)}</h2>
      <p style="color:var(--text-muted); margin:0 0 18px;">
        ${escapeHtml(tool.description)}
      </p>
      <p style="font-size:12.5px; color:var(--text-muted); margin:0 0 20px;">
        We are building tools one by one. Tell me when you're ready to build <b>${escapeHtml(tool.title)}</b> next!
      </p>
      <button type="button" class="btn btn-primary" id="btnBackAutoCrop">Open Auto Crop &amp; PDF</button>
    </div>
  `;
  container.querySelector('#btnBackAutoCrop').addEventListener('click', () => navigate('auto-crop'));
}

const NAV_OPEN_KEY = 'cafestudio-nav-open';
const SECTION_ICONS = {
  'Document & PDF': renderIcon('sec-doc'),
  'ID Card & Print': renderIcon('sec-print'),
  'Cafe Utilities': renderIcon('sec-cafe'),
  'Career & Resume': renderIcon('sec-resume')
};
const navGroups = new Map();

function loadOpenSections() {
  try {
    const raw = localStorage.getItem(NAV_OPEN_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch { /* ignore */ }
  return new Set();
}

function saveOpenSections(set) {
  try {
    localStorage.setItem(NAV_OPEN_KEY, JSON.stringify([...set]));
  } catch { /* ignore */ }
}

const openSections = loadOpenSections();

function setGroupOpen(secName, isOpen, persist = true) {
  const grp = navGroups.get(secName);
  if (!grp) return;
  grp.classList.toggle('open', isOpen);
  const btn = grp.querySelector('.nav-group-toggle');
  if (btn) btn.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) openSections.add(secName);
  else openSections.delete(secName);
  if (persist) saveOpenSections(openSections);
}

const router = createRouter({
  onRoute(tool, handler) {
    viewTitle.textContent = tool.title;
    viewSubtitle.textContent = tool.subtitle;
    sidebar.classList.remove('open');

    // Update sidebar active state & ensure active tool's category expands cleanly
    navList.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.id === tool.id);
    });
    if (tool.section && navGroups.has(tool.section)) {
      setGroupOpen(tool.section, true, false);
    }
    if (btnFooterSettings) btnFooterSettings.classList.toggle('active', tool.id === 'settings');

    workspace.innerHTML = '';
    if (handler) {
      try {
        handler(workspace, { navigate: router.navigate, setActions, toast });
      } catch (err) {
        console.error('[CSC Desk Pro] Tool mount error:', err);
        setActions([]);
        workspace.innerHTML = `
          <div class="card" style="padding:28px; max-width:560px; margin:24px auto; text-align:center;">
            <h2 style="margin:0 0 8px;">Tool Recovery Mode</h2>
            <p style="color:var(--text-muted); margin:0 0 14px;">
              Something unexpected interrupted <b>${escapeHtml(tool.title)}</b>: ${escapeHtml(String(err?.message || err))}
            </p>
            <div style="display:flex; gap:10px; justify-content:center;">
              <button type="button" class="btn btn-primary" id="btnErrReload">Retry Tool</button>
              <button type="button" class="btn" id="btnErrHome">Home Dashboard</button>
            </div>
          </div>
        `;
        workspace.querySelector('#btnErrReload')?.addEventListener('click', () => router.navigate(tool.id));
        workspace.querySelector('#btnErrHome')?.addEventListener('click', () => router.navigate('home'));
      }
    } else {
      mountPlannedTool(workspace, tool, router.navigate);
    }
  }
});

router.register('home', mountHome);
router.register('auto-crop', mountAutoCrop);
router.register('merge-pdf', mountMergePdf);
router.register('compress', mountCompressTool);
router.register('pdf-editor', mountPdfEditor);
router.register('id-card', mountIdCardTool);
router.register('photo-print', mountPhotoPrintTool);
router.register('photo-sign', mountPhotoSignTool);
router.register('qr-studio', mountQrStudioTool);
router.register('bill-invoice', mountBillInvoiceTool);
router.register('accounts', mountAccountsTool);
router.register('customers', mountCustomersTool);
router.register('reports', mountReportsTool);
router.register('govt-jobs', mountGovtJobsTool);
router.register('resume-maker', mountResumeMakerTool);
router.register('settings', mountShopSettingsTool);

function buildNav() {
  const sections = [];
  const bySec = new Map();
  for (const t of TOOLS_CATALOG) {
    if (t.hiddenInNav) continue;
    if (!bySec.has(t.section)) {
      bySec.set(t.section, []);
      sections.push(t.section);
    }
    bySec.get(t.section).push(t);
  }

  navList.innerHTML = '';
  navGroups.clear();

  for (const sec of sections) {
    const list = bySec.get(sec);
    // Keep Workspace (Home Dashboard) pinned cleanly at the top
    if (sec === 'Workspace') {
      for (const tool of list) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nav-item';
        btn.dataset.id = tool.id;
        btn.innerHTML = `
          <span class="nav-item-left">
            <span class="nav-ico">${renderIcon(tool.id)}</span>
            <span class="nav-txt">${escapeHtml(tool.title)}</span>
          </span>
          <span class="nav-badge live">Home</span>
        `;
        btn.addEventListener('click', () => router.navigate(tool.id));
        navList.appendChild(btn);
      }
      continue;
    }

    const group = document.createElement('div');
    group.className = `nav-group ${openSections.has(sec) ? 'open' : ''}`;
    group.dataset.section = sec;

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'nav-group-toggle';
    toggleBtn.setAttribute('aria-expanded', String(openSections.has(sec)));
    toggleBtn.innerHTML = `
      <span class="nav-item-left">
        <span class="nav-ico">${SECTION_ICONS[sec] || renderIcon('sec-doc')}</span>
        <span class="nav-txt">${escapeHtml(sec)}</span>
      </span>
      <span class="nav-group-right">
        <span class="nav-group-count">${list.length}</span>
        <span class="nav-chevron">▸</span>
      </span>
    `;
    toggleBtn.addEventListener('click', () => {
      const willOpen = !group.classList.contains('open');
      setGroupOpen(sec, willOpen, true);
    });

    const body = document.createElement('div');
    body.className = 'nav-group-body';
    const inner = document.createElement('div');
    inner.className = 'nav-group-inner';

    for (const tool of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-item';
      btn.dataset.id = tool.id;
      btn.innerHTML = `
        <span class="nav-item-left">
          <span class="nav-ico">${renderIcon(tool.id)}</span>
          <span class="nav-txt">${tool.title}</span>
        </span>
        ${tool.status === 'live' ? '<span class="nav-badge live">Live</span>' : '<span class="nav-badge">Next</span>'}
      `;
      btn.addEventListener('click', () => router.navigate(tool.id));
      inner.appendChild(btn);
    }

    body.appendChild(inner);
    group.appendChild(toggleBtn);
    group.appendChild(body);
    navList.appendChild(group);
    navGroups.set(sec, group);
  }
}

// Theme toggle
const btnTheme = document.getElementById('btnTheme');
const themeLabel = document.getElementById('themeLabel');
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('cafestudio-theme', theme);
  themeLabel.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
  const stSel = document.getElementById('stThemeMode');
  if (stSel) stSel.value = theme;
}
applyTheme(localStorage.getItem('cafestudio-theme') || 'light');
btnTheme.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

const brandStrongEl = document.querySelector('#brandHome .brand-text strong');
const brandSubEl = document.querySelector('#brandHome .brand-text span');
const btnFooterSettings = document.getElementById('btnFooterSettings');
function syncShellBrand(shop) {
  const brandTitle = (!shop.brandShort || shop.brandShort === 'CafeStudio') ? 'CSC Desk Pro' : shop.brandShort;
  if (brandStrongEl) brandStrongEl.textContent = brandTitle;
  if (brandSubEl) brandSubEl.textContent = shop.shopName || 'Intellectual Technology';
}
const bootShop = getShopSettings();
syncShellBrand(bootShop);
subscribeShopSettings(syncShellBrand);

const sidebarLicenseEl = document.getElementById('sidebarLicenseInfo');
const sidebarLicenseTxt = document.getElementById('sidebarLicenseText');
const themeIcoEl = document.getElementById('themeIco');
const footerSettingsIcoEl = document.getElementById('footerSettingsIco');
const sidebarLicenseIcoEl = document.getElementById('sidebarLicenseIco');
if (themeIcoEl) themeIcoEl.innerHTML = renderIcon('theme');
if (footerSettingsIcoEl) footerSettingsIcoEl.innerHTML = renderIcon('settings');
if (sidebarLicenseIcoEl) sidebarLicenseIcoEl.innerHTML = renderIcon('lock');

function syncSidebarLicense() {
  if (!sidebarLicenseEl || !sidebarLicenseTxt) return;
  const info = getDesktopStorageInfo();
  const lic = info?.license;
  if (info?.desktop && lic?.valid) {
    sidebarLicenseEl.classList.add('valid');
    sidebarLicenseTxt.textContent = `Valid till: ${lic.expiresAt || 'Lifetime'} (${lic.plan || 'Pro'})`;
    sidebarLicenseEl.title = `Licensed to ${lic.shopName || 'Shop'} · Hardware ID: ${lic.machineId || ''}`;
  } else {
    sidebarLicenseEl.classList.remove('valid');
    sidebarLicenseTxt.textContent = 'Valid till: Desktop License Required';
    sidebarLicenseEl.title = 'Click to view MS Access DB & Activation status in Software Settings';
  }
}

window.addEventListener('ccs-license-updated', syncSidebarLicense);
if (sidebarLicenseEl) sidebarLicenseEl.addEventListener('click', () => router.navigate('settings'));
if (btnFooterSettings) btnFooterSettings.addEventListener('click', () => router.navigate('settings'));
document.getElementById('brandHome').addEventListener('click', () => router.navigate('home'));
document.getElementById('btnMenuToggle').addEventListener('click', () => sidebar.classList.toggle('open'));

// Register Service Worker for offline PWA caching
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Global promise rejection guard for smooth production stability
window.addEventListener('unhandledrejection', (ev) => {
  console.warn('[CSC Desk Pro] Async warning:', ev.reason);
});

// Quick Command Launcher (Ctrl+K) + Power Counter Shortcuts (Alt+H / Alt+B / Alt+S)
let cmdOverlay = null;
let cmdPrevFocus = null;
function closeQuickPalette() {
  if (cmdOverlay) { cmdOverlay.remove(); cmdOverlay = null; }
  if (cmdPrevFocus && typeof cmdPrevFocus.focus === 'function') {
    try { cmdPrevFocus.focus(); } catch { /* ignore */ }
  }
  cmdPrevFocus = null;
}

function openQuickPalette() {
  if (cmdOverlay) { closeQuickPalette(); }
  cmdPrevFocus = document.activeElement;
  cmdOverlay = document.createElement('div');
  cmdOverlay.className = 'cmd-palette-backdrop';
  const tools = TOOLS_CATALOG.filter((t) => !t.hiddenInNav);
  cmdOverlay.innerHTML = `
    <div class="cmd-palette-card card" role="dialog" aria-label="Quick Tool Launcher">
      <div class="cmd-palette-head">
        <input type="text" id="cmdSearchInp" placeholder="Type tool name (e.g. Passport, Bill, Crop, Merge, Compress, Settings)..." autocomplete="off" />
        <kbd>ESC</kbd>
      </div>
      <div class="cmd-palette-list" id="cmdResultsList"></div>
      <div class="cmd-palette-foot">
        <span>↑↓ Navigate · Enter Open</span>
        <span>Alt+H Home · Alt+B Bill · Alt+S Settings</span>
      </div>
    </div>
  `;
  document.body.appendChild(cmdOverlay);

  const inp = cmdOverlay.querySelector('#cmdSearchInp');
  const listEl = cmdOverlay.querySelector('#cmdResultsList');
  let activeIdx = 0;
  let filtered = tools.slice();

  const closePalette = closeQuickPalette;

  function renderResults() {
    const q = inp.value.trim().toLowerCase();
    filtered = !q
      ? tools.slice()
      : tools.filter((t) => `${t.title} ${t.section} ${t.subtitle}`.toLowerCase().includes(q));
    activeIdx = Math.max(0, Math.min(activeIdx, Math.max(0, filtered.length - 1)));
    listEl.innerHTML = '';
    if (!filtered.length) {
      listEl.innerHTML = '<div style="padding:14px; text-align:center; color:var(--text-muted); font-size:12.5px;">No matching tool found.</div>';
      return;
    }
    filtered.forEach((t, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cmd-palette-item ${idx === activeIdx ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="nav-ico">${renderIcon(t.id)}</span>
        <span style="flex:1; text-align:left;">
          <strong style="display:block; font-size:13px;">${escapeHtml(t.title)}</strong>
          <small style="color:var(--text-muted); font-size:11px;">${escapeHtml(t.section)} · ${escapeHtml(t.subtitle)}</small>
        </span>
      `;
      btn.addEventListener('click', () => { closePalette(); router.navigate(t.id); });
      listEl.appendChild(btn);
    });
  }

  inp.addEventListener('input', () => { activeIdx = 0; renderResults(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (filtered.length) { activeIdx = (activeIdx + 1) % filtered.length; renderResults(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (filtered.length) { activeIdx = (activeIdx - 1 + filtered.length) % filtered.length; renderResults(); } }
    else if (e.key === 'Enter' && filtered[activeIdx]) { e.preventDefault(); const id = filtered[activeIdx].id; closePalette(); router.navigate(id); }
  });
  cmdOverlay.addEventListener('click', (e) => { if (e.target === cmdOverlay) closePalette(); });
  renderResults();
  setTimeout(() => inp.focus(), 10);
}

document.getElementById('btnQuickCmdTrigger')?.addEventListener('click', openQuickPalette);

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (cmdOverlay) closeQuickPalette();
    else openQuickPalette();
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === 'h') { e.preventDefault(); router.navigate('home'); }
    else if (k === 'b') { e.preventDefault(); router.navigate('bill-invoice'); }
    else if (k === 'a') { e.preventDefault(); router.navigate('accounts'); }
    else if (k === 'c') { e.preventDefault(); router.navigate('customers'); }
    else if (k === 'r') { e.preventDefault(); router.navigate('reports'); }
    else if (k === 's') { e.preventDefault(); router.navigate('settings'); }
  }
});

buildNav();
syncSidebarLicense();
initGlobalQuickLedgerPopup({ navigate: router.navigate, toast });
initShopStorageBridge().finally(() => {
  const s = getShopSettings();
  syncShellBrand(s);
  syncSidebarLicense();
  syncDailyJobsNow(false);
  try { window.dispatchEvent(new CustomEvent('ccs-ledger-updated')); } catch { /* ignore */ }
  router.navigate(s.startupTool || 'home');
});
// Daily background check if Cyber Cafe workstation stays running across midnight
setInterval(() => { syncDailyJobsNow(false); }, 60 * 60 * 1000);

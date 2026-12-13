import { escapeHtml } from '../core/canvas-utils.js';
import { renderIcon } from '../core/icons.js';
import { TOOLS_CATALOG } from '../core/router.js';
import { computeBillBreakdown, getDesktopStorageInfo, getRecentBills, getShopSettings } from '../core/shop-settings.js';

export function mountHome(container, { navigate, setActions }) {
  setActions([
    {
      id: 'btnHomeQuickCollect',
      label: '💸 Cash / UPI / Due',
      className: 'btn',
      onClick: () => { sessionStorage.setItem('openBillModeOnce', 'quick'); navigate('bill-invoice'); }
    },
    {
      id: 'btnHomeQuickBill',
      label: '🧾 New Cafe Bill',
      className: 'btn',
      onClick: () => navigate('bill-invoice')
    },
    {
      id: 'btnHomeReports',
      label: '📊 Day / Month Reports',
      className: 'btn',
      onClick: () => navigate('reports')
    },
    {
      id: 'btnHomeSettings',
      label: '⚙️ All Settings',
      className: 'btn',
      onClick: () => navigate('settings')
    }
  ]);

  const shop = getShopSettings();
  const deskInfo = getDesktopStorageInfo();
  const allBills = getRecentBills();
  const todayStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const todaysBills = allBills.filter((b) => (b.invoiceDate || '') === todayStr);
  let todayTotal = 0, todayCash = 0, todayUpi = 0, totalOpenDue = 0, openDueCount = 0;
  for (const b of todaysBills) {
    const bd = computeBillBreakdown(b);
    todayTotal += bd.total;
    todayCash += bd.cash;
    todayUpi += bd.upi;
  }
  for (const b of allBills) {
    const bd = computeBillBreakdown(b);
    if (bd.due > 0.009) {
      totalOpenDue += bd.due;
      openDueCount += 1;
    }
  }

  const tools = TOOLS_CATALOG.filter((t) => t.id !== 'home' && !t.hiddenInNav);
  const categories = ['All', 'Document & PDF', 'ID Card & Print', 'Career & Resume', 'Cafe Utilities'];
  let activeCategory = 'All';
  let searchText = '';

  const verTag = deskInfo?.appVersion || '1.2.0';
  const licLine = deskInfo?.desktop && deskInfo?.license?.valid
    ? `CSC Desk Pro v${escapeHtml(verTag)} · Licensed Plan: <b>${escapeHtml(deskInfo.license.plan)}</b> · Valid till <b>${escapeHtml(deskInfo.license.expiresAt)}</b> · MS Access DB Active`
    : `CSC Desk Pro v${escapeHtml(verTag)} · ${tools.length} Local Pro Utilities · 100% Private Processing · Tip: Press <b>Ctrl+K</b> to quick-jump`;

  container.innerHTML = `
    <section class="card hero-banner">
      <div style="display:flex; align-items:center; gap:16px; flex:1; min-width:260px;">
        <img src="./assets/csc-desk-pro-192.png" alt="CSC Desk Pro" style="width:60px; height:60px; border-radius:14px; flex-shrink:0; box-shadow:0 4px 12px rgba(21,53,134,0.18);" />
        <div>
          <h2>${escapeHtml(shop.shopName || 'CSC Desk Pro')}</h2>
          <p>${escapeHtml(shop.tagline || 'Privacy-first document scanning, PDF tools, PVC cards, passport photos & cafe billing.')}</p>
          <div style="margin-top:6px; font-size:12px; color:var(--accent); font-weight:600;">${licLine}</div>
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-primary" id="btnHeroLaunch" type="button">📄 Launch Auto Crop &amp; PDF</button>
        <button class="btn" id="btnHeroPassport" type="button">📸 Passport Photo AI</button>
      </div>
    </section>

    <section class="counter-strip">
      <div class="card counter-kpi">
        <span>Today's Collection (${escapeHtml(todayStr)})</span>
        <strong>₹${todayTotal.toFixed(0)}</strong>
        <small>${todaysBills.length} bill(s) today · ${allBills.length} total saved</small>
      </div>
      <div class="card counter-kpi">
        <span>UPI / Card Received</span>
        <strong style="color:#2563eb;">₹${todayUpi.toFixed(0)}</strong>
        <small>Instant QR counter sales</small>
      </div>
      <div class="card counter-kpi">
        <span>Cash in Drawer</span>
        <strong style="color:#059669;">₹${todayCash.toFixed(0)}</strong>
        <small>Net cash collected today</small>
      </div>
      <div class="card counter-kpi">
        <span>Pending Credit (Khata)</span>
        <strong style="color:${totalOpenDue > 0 ? '#dc2626' : 'var(--text-muted)'};">₹${totalOpenDue.toFixed(0)}</strong>
        <small><span id="homeDueCntSpan">${openDueCount}</span> customer(s) due · <button type="button" id="btnHomeOpenBills" class="link-inline-btn">Manage Due / Pay →</button></small>
      </div>
    </section>

    <div class="home-toolbar">
      <div id="homeCatChips" style="display:flex; gap:6px; flex-wrap:wrap;">
        ${categories.map((c, idx) =>
          `<button type="button" class="btn btn-sm ${idx === 0 ? 'btn-primary' : ''}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
        ).join('')}
      </div>
      <input type="text" id="homeToolSearch" class="home-search" placeholder="Search any service (e.g. Passport, Bill, PDF, PVC, Resume)..." />
    </div>

    <section class="tool-grid" id="homeToolGrid"></section>

    <footer class="home-legal-footer">
      <span>CSC Desk Pro · Powered by <strong style="color:var(--text);">Intellectual Technology</strong> (<a href="https://intellectualtechnology.in" target="_blank" rel="noopener noreferrer" style="color:var(--accent); text-decoration:none;">intellectualtechnology.in</a>)</span>
      <span>&copy; 2026 Intellectual Technology. All Rights Reserved. · Support &amp; License: <strong style="color:var(--text);">M. 9803721979</strong></span>
    </footer>
  `;

  container.querySelector('#btnHeroLaunch').addEventListener('click', () => navigate('auto-crop'));
  container.querySelector('#btnHeroPassport').addEventListener('click', () => navigate('photo-print'));
  container.querySelector('#btnHomeOpenBills')?.addEventListener('click', () => navigate('bill-invoice'));

  const onHomeLedgerSync = () => {
    if (!document.body.contains(container)) {
      window.removeEventListener('ccs-ledger-updated', onHomeLedgerSync);
      return;
    }
    const bills = getRecentBills();
    const tBills = bills.filter((b) => (b.invoiceDate || '') === todayStr);
    let tot = 0, csh = 0, upi = 0, due = 0, dueCnt = 0;
    for (const b of tBills) {
      const bd = computeBillBreakdown(b);
      tot += bd.total; csh += bd.cash; upi += bd.upi;
    }
    for (const b of bills) {
      const bd = computeBillBreakdown(b);
      if (bd.due > 0.009) { due += bd.due; dueCnt += 1; }
    }
    const kpis = container.querySelectorAll('.counter-kpi');
    if (kpis.length >= 4) {
      kpis[0].querySelector('strong').textContent = `₹${tot.toFixed(0)}`;
      kpis[0].querySelector('small').textContent = `${tBills.length} bill(s) today · ${bills.length} total saved`;
      kpis[1].querySelector('strong').textContent = `₹${upi.toFixed(0)}`;
      kpis[2].querySelector('strong').textContent = `₹${csh.toFixed(0)}`;
      const dStrong = kpis[3].querySelector('strong');
      dStrong.textContent = `₹${due.toFixed(0)}`;
      dStrong.style.color = due > 0 ? '#dc2626' : 'var(--text-muted)';
      const cntSpan = container.querySelector('#homeDueCntSpan');
      if (cntSpan) cntSpan.textContent = String(dueCnt);
    }
  };
  window.addEventListener('ccs-ledger-updated', onHomeLedgerSync);

  const grid = container.querySelector('#homeToolGrid');
  const catWrap = container.querySelector('#homeCatChips');
  const searchInp = container.querySelector('#homeToolSearch');

  function renderGrid() {
    const q = searchText.trim().toLowerCase();
    const list = tools.filter((t) => {
      if (activeCategory !== 'All' && t.section !== activeCategory) return false;
      if (!q) return true;
      return `${t.title} ${t.section} ${t.description} ${t.subtitle}`.toLowerCase().includes(q);
    });

    grid.innerHTML = '';
    if (!list.length) {
      grid.innerHTML = '<div class="card" style="grid-column:1/-1; padding:24px; text-align:center; color:var(--text-muted);">No matching services found. Try clearing your search filter.</div>';
      return;
    }

    for (const tool of list) {
      const card = document.createElement('article');
      card.className = `card tool-card ${tool.status === 'next' ? 'planned' : ''}`;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.dataset.toolId = tool.id;
      card.innerHTML = `
        <div class="tool-card-top">
          <div class="tool-icon">${renderIcon(tool.id)}</div>
          <span class="${tool.status === 'live' ? 'pill-live' : 'pill-next'}">
            ${tool.status === 'live' ? 'Ready' : 'Coming Next'}
          </span>
        </div>
        <h3>${escapeHtml(tool.title)}</h3>
        <p>${escapeHtml(tool.description)}</p>
        <div class="tool-card-foot">
          <span>${escapeHtml(tool.section)}</span>
          <span>Open →</span>
        </div>
      `;
      const open = () => navigate(tool.id);
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      grid.appendChild(card);
    }
  }

  catWrap.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cat]');
    if (!b) return;
    activeCategory = b.dataset.cat;
    catWrap.querySelectorAll('button').forEach((x) => x.classList.toggle('btn-primary', x === b));
    renderGrid();
  });
  searchInp.addEventListener('input', () => {
    searchText = searchInp.value;
    renderGrid();
  });

  renderGrid();
}

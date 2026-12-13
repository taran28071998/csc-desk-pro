import { escapeHtml } from '../core/canvas-utils.js';

const SAVED_JOB_ALERTS_KEY = 'cafestudio-job-alerts-v1';
const DAILY_JOBS_CACHE_KEY = 'cafestudio-daily-jobs-v1';

const OFFICIAL_PORTALS = [
  {
    id: 'ssc',
    title: 'SSC (Staff Selection Commission)',
    badge: 'Central Govt · CGL / CHSL / MTS / GD',
    url: 'https://ssc.gov.in',
    qual: '10th / 12th / Graduate (Age 18–32 yrs)',
    specs: 'Live Capture or Photo 20–50 KB (JPEG) · Sign 10–20 KB'
  },
  {
    id: 'rrb',
    title: 'Indian Railways (RRB Apply)',
    badge: 'Railways · NTPC / Group D / ALP / RPF',
    url: 'https://rrbapply.gov.in',
    qual: '10th / ITI / Diploma / Graduate',
    specs: 'Photo 30–70 KB (white bg) · Sign 30–70 KB'
  },
  {
    id: 'ibps',
    title: 'IBPS & Public Sector Banking',
    badge: 'PO / Clerk / RRB / SBI',
    url: 'https://www.ibps.in',
    qual: 'Any Graduate + Computer Knowledge',
    specs: 'Photo 20–50 KB · Sign 10–20 KB · Thumb + Handwritten Decl.'
  },
  {
    id: 'upsc',
    title: 'UPSC (IAS / NDA / CDS / CAPF)',
    badge: 'Union Public Service Commission',
    url: 'https://upsconline.nic.in',
    qual: '12th (NDA) / Graduate',
    specs: 'Photo 20–300 KB (name+date optional) · Sign 20–300 KB · ID PDF'
  },
  {
    id: 'gds',
    title: 'India Post GDS Online',
    badge: 'Gramin Dak Sevak · BPM / ABPM',
    url: 'https://indiapostgdsonline.gov.in',
    qual: '10th Pass (No Exam — Merit List)',
    specs: 'Photo ≤ 50 KB (200×230 px) · Sign ≤ 20 KB'
  },
  {
    id: 'ncs',
    title: 'National Career Service (NCS)',
    badge: 'Govt + Verified Private Jobs',
    url: 'https://ncs.gov.in',
    qual: 'All Qualifications · Job Seeker ID',
    specs: 'Resume PDF ≤ 1 MB + Aadhaar / Profile'
  },
  {
    id: 'apprentice',
    title: 'NAPS / Apprenticeship India',
    badge: 'Govt & PSU Paid Apprenticeships',
    url: 'https://www.apprenticeshipindia.gov.in',
    qual: '8th / 10th / ITI / Diploma / Graduate',
    specs: 'Marksheet PDF + Aadhaar + Bank Passbook'
  },
  {
    id: 'ctet',
    title: 'Teaching & Defence (CTET / Agniveer)',
    badge: 'TET / Army / Navy / Airforce',
    url: 'https://ctet.nic.in',
    qual: '12th / D.El.Ed / B.Ed / Agniveer',
    specs: 'Photo 10–100 KB · Sign 3–30 KB (JPEG)'
  }
];

const QUICK_TOPICS = [
  'All Today',
  'SSC',
  'Railway',
  'Bank',
  'Police',
  'Engineer',
  'Nurse',
  'Data Entry'
];

function getTodayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function loadDailyJobsCache() {
  try {
    const raw = localStorage.getItem(DAILY_JOBS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.items) ? parsed : null;
  } catch {
    return null;
  }
}

export async function syncDailyJobsNow(force = false) {
  const today = getTodayYmd();
  const cached = loadDailyJobsCache();
  if (!force && cached && cached.date === today && cached.items.length > 0) {
    return cached;
  }
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 9500) : null;
    const res = await fetch('/api/jobs/daily', ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res.ok) return cached;
    const data = await res.json();
    if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
      const next = { date: today, fetchedAt: data.fetchedAt || new Date().toISOString(), items: data.items };
      try { localStorage.setItem(DAILY_JOBS_CACHE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      try { window.dispatchEvent(new CustomEvent('ccs-daily-jobs-updated', { detail: next })); } catch { /* ignore */ }
      return next;
    }
  } catch {
    // Offline or network unavailable: gracefully return existing cache
  }
  return cached;
}

function loadSavedJobAlerts() {
  try {
    const raw = localStorage.getItem(SAVED_JOB_ALERTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveJobAlerts(list) {
  try { localStorage.setItem(SAVED_JOB_ALERTS_KEY, JSON.stringify(list.slice(0, 80))); } catch { /* ignore */ }
}

function sanitizeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
  } catch { /* ignore */ }
  return '';
}

function urlDomain(raw) {
  try {
    return new URL(String(raw || '')).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function mountGovtJobsTool(container, { navigate, setActions, toast }) {
  const initialQuery = sessionStorage.getItem('openJobsQueryOnce') || '';
  if (sessionStorage.getItem('openJobsQueryOnce')) sessionStorage.removeItem('openJobsQueryOnce');

  let alerts = loadSavedJobAlerts();
  let cachedDaily = loadDailyJobsCache();
  let searchModeResults = null; // null = show daily auto-fetched feed filtered cleanly
  let portalSearch = '';

  setActions([
    {
      id: 'btnGjBuildResume',
      label: '📄 Resume & CV Manager',
      className: 'btn',
      onClick: () => navigate('resume-maker')
    },
    {
      id: 'btnGjPhotoSign',
      label: '📐 Photo & Sign Resizer',
      className: 'btn btn-primary',
      onClick: () => navigate('photo-sign')
    }
  ]);

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:14px; max-width:1180px; margin:0 auto; width:100%; overflow-y:auto; padding-bottom:24px;">
      <!-- 1. DAILY AUTO-FETCHED INDIAN GOVT JOBS & FORM OPENINGS -->
      <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:15px;">🇮🇳 Daily Indian Govt Jobs, Last Date &amp; Official Apply Portals</strong>
            <div style="font-size:12px; color:var(--text-muted);">Automatically syncs fresh Indian recruitment notifications daily with vacancy count, details, closing date &amp; direct apply link.</div>
          </div>
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <span id="gjDailySyncBadge" style="font-size:11px; padding:4px 10px; border-radius:999px; background:var(--success-soft); color:#059669; font-weight:700;">Checking daily feed...</span>
            <button type="button" class="btn btn-sm" id="btnGjRefreshDaily" title="Fetch fresh live job openings right now">↻ Sync Now</button>
          </div>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <input type="text" id="gjSearchInput" value="${escapeHtml(initialQuery)}" placeholder="Filter live daily jobs or search internet (e.g. SSC, Railway, Nurse, Engineer, GDS)..." style="flex:1; min-width:240px; padding:8px 10px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2); font-size:13px; font-weight:600;" />
          <button type="button" class="btn btn-primary" id="btnGjFetchLive">🔍 Live Search</button>
          <button type="button" class="btn" id="btnGjSearchGov">🏛 Search gov.in ↗</button>
          <button type="button" class="btn" id="btnGjSearchNcs">🇮🇳 NCS ↗</button>
          <button type="button" class="btn" id="btnGjSearchPrivate">💼 Naukri ↗</button>
        </div>

        <div id="gjTopicChips" style="display:flex; gap:6px; flex-wrap:wrap;">
          ${QUICK_TOPICS.map((t, i) => `<button type="button" class="btn btn-sm ${i === 0 ? 'btn-primary' : ''}" data-topic="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
        </div>

        <div id="gjLiveStatus" style="font-size:12px; color:var(--text-muted);"></div>
        <div id="gjLiveResults" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(330px, 1fr)); gap:10px; max-height:480px; overflow-y:auto; padding-right:2px;"></div>
      </section>

      <!-- 2. TWO-COLUMN: OFFICIAL GOVT PORTALS + CAFE COUNTER FORM BOARD -->
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(340px, 1fr)); gap:14px;">
        <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:13.5px;">🏛 Permanent Govt Recruitment Portals &amp; Photo Rules</strong>
            <input type="text" id="gjPortalFilter" placeholder="Filter portal..." style="width:150px; padding:4px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px;" />
          </div>
          <div id="gjPortalsList" style="display:flex; flex-direction:column; gap:8px; max-height:380px; overflow-y:auto;"></div>
        </section>

        <section class="card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
          <strong style="font-size:13.5px;">📌 Pinned Cafe Form Openings Board</strong>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <input type="text" id="gjNotePost" placeholder="Form / Post (e.g. SSC MTS 2026)" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <input type="text" id="gjNoteLast" placeholder="Last Date (e.g. 31/12/2026)" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <input type="text" id="gjNoteQual" placeholder="Qualification / Fee" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <div style="display:flex; gap:6px;">
              <input type="text" id="gjNoteUrl" placeholder="Official link (optional)" style="flex:1; padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
              <button type="button" class="btn btn-sm btn-primary" id="btnGjAddAlert">+ Pin</button>
            </div>
          </div>
          <div id="gjSavedAlertsList" style="display:flex; flex-direction:column; gap:6px; max-height:295px; overflow-y:auto; font-size:12px; color:var(--text-muted);"></div>
        </section>
      </div>
    </div>
  `;

  function openExternalUrl(url) {
    const safe = sanitizeHttpUrl(url);
    if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
  }

  function renderPortals() {
    const q = portalSearch.trim().toLowerCase();
    const wrap = container.querySelector('#gjPortalsList');
    const items = !q
      ? OFFICIAL_PORTALS
      : OFFICIAL_PORTALS.filter((p) => `${p.title} ${p.badge} ${p.qual} ${p.specs}`.toLowerCase().includes(q));
    wrap.innerHTML = '';
    for (const p of items) {
      const card = document.createElement('div');
      card.style.cssText = 'padding:9px 11px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2); display:flex; flex-direction:column; gap:4px;';
      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
          <strong style="font-size:12.5px;">${escapeHtml(p.title)}</strong>
          <span style="font-size:10.5px; color:var(--accent); font-weight:600;">${escapeHtml(p.badge)}</span>
        </div>
        <div style="font-size:11.5px; color:var(--text-muted);">Eligibility: ${escapeHtml(p.qual)}</div>
        <div style="font-size:11px; color:#059669; font-weight:600;">Doc Spec: ${escapeHtml(p.specs)}</div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
          <button type="button" class="btn btn-sm btn-primary" data-open-url="${escapeHtml(p.url)}">Official Site ↗</button>
          <button type="button" class="btn btn-sm" data-act="resize">📐 Resize Photo/Sign</button>
          <button type="button" class="btn btn-sm" data-act="cv">📄 Build CV</button>
        </div>
      `;
      card.querySelector('[data-open-url]').addEventListener('click', () => openExternalUrl(p.url));
      card.querySelector('[data-act="resize"]').addEventListener('click', () => navigate('photo-sign'));
      card.querySelector('[data-act="cv"]').addEventListener('click', () => navigate('resume-maker'));
      wrap.appendChild(card);
    }
  }

  function renderSavedAlerts() {
    const wrap = container.querySelector('#gjSavedAlertsList');
    wrap.innerHTML = '';
    if (!alerts.length) {
      wrap.textContent = 'No pinned forms yet — click "+ Pin to Board" on any job card above or add one manually.';
      return;
    }
    for (const a of alerts) {
      const safeHref = sanitizeHttpUrl(a.url);
      const row = document.createElement('div');
      row.style.cssText = 'padding:8px 10px; border-radius:8px; border:1px solid var(--border); background:var(--surface-2); display:flex; justify-content:space-between; align-items:center; gap:8px;';
      row.innerHTML = `
        <div style="min-width:0;">
          <strong style="color:var(--text); display:block;">${escapeHtml(a.post)}</strong>
          <span style="font-size:11px; color:var(--text-muted);">Last Date: <b style="color:#dc2626;">${escapeHtml(a.lastDate || 'Soon')}</b> · ${escapeHtml(a.qual || '')}</span>
        </div>
        <div style="display:flex; gap:5px; flex-shrink:0;">
          ${safeHref ? '<button type="button" class="btn btn-sm btn-primary" data-go="1">Apply ↗</button>' : ''}
          <button type="button" class="btn btn-sm btn-danger" data-del="1">✕</button>
        </div>
      `;
      row.querySelector('[data-go]')?.addEventListener('click', () => openExternalUrl(safeHref));
      row.querySelector('[data-del]').addEventListener('click', () => {
        alerts = alerts.filter((x) => x.id !== a.id);
        saveJobAlerts(alerts);
        renderSavedAlerts();
        toast('Removed pinned form.');
      });
      wrap.appendChild(row);
    }
  }

  function renderJobCards() {
    const badge = container.querySelector('#gjDailySyncBadge');
    const q = container.querySelector('#gjSearchInput').value.trim().toLowerCase();
    const today = getTodayYmd();

    if (cachedDaily && cachedDaily.items?.length) {
      const dtStr = cachedDaily.fetchedAt
        ? new Date(cachedDaily.fetchedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
        : '';
      badge.textContent = cachedDaily.date === today
        ? `🟢 Auto-Synced Today (${dtStr}) · ${cachedDaily.items.length} Jobs`
        : `🟡 Cached (${cachedDaily.date}) · ${cachedDaily.items.length} Jobs`;
    } else {
      badge.textContent = '🌐 Sync Pending';
    }

    const sourceList = searchModeResults !== null ? searchModeResults : (cachedDaily?.items || []);
    const filtered = !q || searchModeResults !== null
      ? sourceList
      : sourceList.filter((it) => `${it.title || ''} ${it.org || ''} ${it.details || ''} ${it.lastDate || ''}`.toLowerCase().includes(q));

    const statusEl = container.querySelector('#gjLiveStatus');
    const wrap = container.querySelector('#gjLiveResults');
    wrap.innerHTML = '';

    if (!filtered.length) {
      statusEl.textContent = sourceList.length
        ? `No local daily feed match for "${q}". Click "🔍 Live Search" to search live internet results!`
        : 'Click "↻ Sync Now" or "🔍 Live Search" to fetch today\'s Indian Govt openings.';
      return;
    }

    statusEl.textContent = searchModeResults !== null
      ? `Live Internet Search Results (${filtered.length}):`
      : `Showing ${filtered.length} of ${sourceList.length} auto-fetched Indian Govt recruitment notices (${cachedDaily?.date || today}):`;

    for (const item of filtered) {
      const safeApply = sanitizeHttpUrl(item.applyUrl || item.link);
      const safeNotice = sanitizeHttpUrl(item.sourceUrl || item.link);
      const dom = urlDomain(safeApply);

      const card = document.createElement('div');
      card.style.cssText = 'padding:11px 12px; border-radius:9px; border:1px solid var(--border); background:var(--surface-2); display:flex; flex-direction:column; justify-content:space-between; gap:7px;';
      card.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:5px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
            <strong style="font-size:12.5px; line-height:1.35; color:var(--text);">${escapeHtml(item.title)}</strong>
          </div>
          <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
            ${item.org ? `<span style="font-size:10.5px; padding:2px 7px; border-radius:999px; background:var(--accent-soft); color:var(--accent); font-weight:700;">🏛 ${escapeHtml(item.org)}</span>` : ''}
            ${item.vacancies ? `<span style="font-size:10.5px; padding:2px 7px; border-radius:999px; background:var(--success-soft); color:#059669; font-weight:700;">👥 ${escapeHtml(item.vacancies)}</span>` : ''}
            <span style="font-size:10.5px; padding:2px 7px; border-radius:999px; background:var(--danger-soft); color:#dc2626; font-weight:700;">📅 Last Date: ${escapeHtml(item.lastDate || 'Check Notice')}</span>
          </div>
          <p style="margin:0; font-size:11.5px; color:var(--text-muted); line-height:1.4;">${escapeHtml(item.details || '')}</p>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; padding-top:5px; border-top:1px dashed var(--border);">
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            ${safeApply ? `<button type="button" class="btn btn-sm btn-primary" data-apply="1" title="${escapeHtml(safeApply)}">🌐 Official Apply${dom ? ` (${escapeHtml(dom)})` : ''} ↗</button>` : ''}
            ${safeNotice && safeNotice !== safeApply ? '<button type="button" class="btn btn-sm" data-notice="1">Details ↗</button>' : ''}
          </div>
          <div style="display:flex; gap:5px;">
            <button type="button" class="btn btn-sm" data-pin="1" title="Pin to Counter Form Board">+ Pin</button>
            <button type="button" class="btn btn-sm" data-resize="1" title="Open Photo & Sign Resizer">📐 Photo</button>
          </div>
        </div>
      `;
      card.querySelector('[data-apply]')?.addEventListener('click', () => openExternalUrl(safeApply));
      card.querySelector('[data-notice]')?.addEventListener('click', () => openExternalUrl(safeNotice));
      card.querySelector('[data-resize]')?.addEventListener('click', () => navigate('photo-sign'));
      card.querySelector('[data-pin]').addEventListener('click', () => {
        alerts.unshift({
          id: `job_${Date.now()}`,
          post: (item.org ? `${item.org}: ` : '') + item.title.slice(0, 75),
          lastDate: item.lastDate || 'Check Notice',
          qual: item.vacancies || item.source || 'Govt Job',
          url: safeApply || safeNotice
        });
        saveJobAlerts(alerts);
        renderSavedAlerts();
        toast('Pinned job & official link to Cafe Form Board!');
      });
      wrap.appendChild(card);
    }
  }

  async function runDeepSearch(q) {
    const query = String(q || '').trim();
    if (!query || query === 'All Today') {
      searchModeResults = null;
      renderJobCards();
      return;
    }
    container.querySelector('#gjLiveStatus').textContent = `Searching live Indian job sources for "${query}"...`;
    try {
      const res = await fetch(`/api/jobs/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.items) && data.items.length > 0) {
        searchModeResults = data.items;
        renderJobCards();
        return;
      }
    } catch { /* fallback to local filter + external search */ }
    searchModeResults = null;
    renderJobCards();
  }

  container.querySelector('#btnGjRefreshDaily').addEventListener('click', async () => {
    container.querySelector('#gjLiveStatus').textContent = 'Syncing fresh daily Indian Govt jobs...';
    searchModeResults = null;
    cachedDaily = await syncDailyJobsNow(true);
    renderJobCards();
    if (cachedDaily?.items?.length) toast(`Synced ${cachedDaily.items.length} live Indian Govt jobs for today!`);
  });

  container.querySelector('#gjSearchInput').addEventListener('input', () => {
    searchModeResults = null;
    renderJobCards();
  });
  container.querySelector('#btnGjFetchLive').addEventListener('click', () => {
    runDeepSearch(container.querySelector('#gjSearchInput').value.trim());
  });
  container.querySelector('#btnGjSearchGov').addEventListener('click', () => {
    const q = container.querySelector('#gjSearchInput').value.trim() || 'Indian Govt Jobs 2026';
    openExternalUrl(`https://www.google.com/search?q=${encodeURIComponent(`${q} site:gov.in OR site:nic.in`)}`);
  });
  container.querySelector('#btnGjSearchNcs').addEventListener('click', () => openExternalUrl('https://www.ncs.gov.in/'));
  container.querySelector('#btnGjSearchPrivate').addEventListener('click', () => {
    const q = container.querySelector('#gjSearchInput').value.trim() || 'office assistant';
    openExternalUrl(`https://www.naukri.com/${encodeURIComponent(q.toLowerCase().replace(/\s+/g, '-'))}-jobs`);
  });

  container.querySelector('#gjTopicChips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-topic]');
    if (!b) return;
    container.querySelectorAll('#gjTopicChips button').forEach((x) => x.classList.toggle('btn-primary', x === b));
    const topic = b.dataset.topic;
    container.querySelector('#gjSearchInput').value = topic === 'All Today' ? '' : topic;
    runDeepSearch(topic);
  });

  container.querySelector('#gjPortalFilter').addEventListener('input', (e) => {
    portalSearch = e.target.value;
    renderPortals();
  });

  container.querySelector('#btnGjAddAlert').addEventListener('click', () => {
    const post = container.querySelector('#gjNotePost').value.trim();
    if (!post) { toast('Enter Form / Post name.'); return; }
    alerts.unshift({
      id: `job_${Date.now()}`,
      post,
      lastDate: container.querySelector('#gjNoteLast').value.trim() || 'Ongoing',
      qual: container.querySelector('#gjNoteQual').value.trim() || 'Check notification',
      url: container.querySelector('#gjNoteUrl').value.trim()
    });
    saveJobAlerts(alerts);
    ['#gjNotePost', '#gjNoteLast', '#gjNoteQual', '#gjNoteUrl'].forEach((id) => { container.querySelector(id).value = ''; });
    renderSavedAlerts();
    toast(`Pinned "${post}" to Cafe Form Board!`);
  });

  const onDailySync = (ev) => {
    if (!document.body.contains(container)) {
      window.removeEventListener('ccs-daily-jobs-updated', onDailySync);
      return;
    }
    cachedDaily = ev.detail || loadDailyJobsCache();
    renderJobCards();
  };
  window.addEventListener('ccs-daily-jobs-updated', onDailySync);

  renderPortals();
  renderSavedAlerts();
  renderJobCards();
  if (initialQuery) runDeepSearch(initialQuery);
  else syncDailyJobsNow(false).then((res) => { if (res) { cachedDaily = res; renderJobCards(); } });
}

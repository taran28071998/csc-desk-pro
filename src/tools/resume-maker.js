import { printCanvasSheets } from '../core/pdf-builder.js';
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
  deleteCustomResumeTemplate,
  getSavedResumeTemplates,
  saveCustomResumeTemplate
} from '../core/shop-settings.js';

/**
 * Curated online/ATS/Indian Biodata resume template presets informed by modern ATS & Naukri/Canva styles.
 */
const BUILTIN_RESUME_TEMPLATES = [
  {
    id: 'ats_classic',
    name: 'ATS Clean Single-Column',
    category: 'ATS',
    layout: 'ats',
    accent: '#0f172a',
    desc: 'Recruiter & Naukri/Indeed parser friendly, crisp reverse-chronological blocks.'
  },
  {
    id: 'exec_sidebar',
    name: '2-Column Navy Executive',
    category: '2-Column',
    layout: 'sidebar',
    accent: '#1e3a8a',
    desc: 'Dark Navy left sidebar with Photo, Contact & Skill badges + wide main panel.'
  },
  {
    id: 'modern_banner',
    name: 'Modern Indigo Banner',
    category: 'Modern',
    layout: 'banner',
    accent: '#2563eb',
    desc: 'Bold royal-blue header card with clean rounded technical skill pills.'
  },
  {
    id: 'emerald_tech',
    name: 'IT / Tech Project Resume',
    category: 'IT',
    layout: 'sidebar',
    accent: '#0f766e',
    desc: 'Teal 2-column developer layout highlighting technical skills and project work.'
  },
  {
    id: 'fresher_campus',
    name: 'Fresher Campus One-Pager',
    category: 'Fresher',
    layout: 'fresher',
    accent: '#0284c7',
    desc: 'Places Academic Qualifications & Internships first for fresh graduates.'
  },
  {
    id: 'indian_biodata',
    name: 'Indian Govt / Job Biodata',
    category: 'Biodata',
    layout: 'biodata',
    accent: '#334155',
    desc: 'Double-border formal stationery style with Father Name, DOB & Marital Status.'
  },
  {
    id: 'creative_coral',
    name: 'Minimal Coral Split',
    category: '2-Column',
    layout: 'banner',
    accent: '#be123c',
    desc: 'Clean high-contrast crimson accent header ideal for sales, hospitality & retail.'
  }
];

function parseLines(raw, fieldsCount) {
  return String(raw || '')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const parts = l.split('|').map((s) => s.trim());
      while (parts.length < fieldsCount) parts.push('');
      return parts;
    });
}

export function mountResumeMakerTool(container, { navigate, setActions, toast }) {
  const todayStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const DRAFT_KEY = 'cafestudio-resume-draft-v1';
  let savedDraft = null;
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) savedDraft = JSON.parse(raw);
  } catch { /* ignore */ }

  const state = {
    zoomMode: 'fit',
    zoomPct: 100,
    templateSearch: '',
    templateCategory: 'All',
    activeTemplateId: 'exec_sidebar',
    layout: 'sidebar', // 'ats' | 'sidebar' | 'banner' | 'fresher' | 'biodata'
    accent: '#1e3a8a',
    showPhoto: true,
    portfolio: '',
    fullName: 'RAHUL KUMAR SHARMA',
    role: 'Computer Operator & Office Assistant',
    phone: '+91 98765 43210',
    email: 'rahul.sharma2026@email.com',
    location: 'Sector 14, Gurgaon, Haryana',
    fatherName: 'Shri Rajesh Kumar Sharma',
    dob: '15-08-2001',
    maritalStatus: 'Unmarried',
    nationality: 'Indian',
    photoImg: null,
    objective: 'Detail-oriented graduate seeking an Office Assistant / Computer Operator role where strong Hindi & English typing speed, MS Office proficiency, GST billing, and customer portal skills contribute to daily efficiency.',
    eduText: [
      'B.A. (Computer Applications) | M.D. University, Rohtak | 2024 | 71%',
      'Diploma in Computer Applications (DCA) | NIELIT / CSC Academy | 2023 | A Grade',
      '12th Senior Secondary (CBSE) | Govt. Model Sr. Sec. School | 2021 | 78%'
    ].join('\n'),
    expText: [
      'Computer Operator — Star Digital Seva Kendra | 2024 – Present | Handled govt portal forms, PAN/Aadhaar services, 40 WPM typing, PDF editing, and daily Tally GST receipts.',
      'Data Entry Intern — District Survey Office | 2023 (6 Months) | Digitized 3,500+ citizen verification records in MS Excel with 99.8% accuracy.'
    ].join('\n'),
    skills: 'MS Office (Word, Excel, PowerPoint), Hindi & English Typing (40 WPM), Tally Prime + GST, Govt Portals, Photoshop, PDF Tools',
    languages: 'Hindi (Fluent), English (Professional)',
    declaration: 'I hereby declare that all details furnished above are true and correct to the best of my knowledge and belief.',
    ...(savedDraft || {})
  };

  container.innerHTML = `
    <div class="scanner-layout">
      <div class="scanner-left" style="overflow-y:auto;">
        <!-- Quick Indian Govt Jobs & Forms Finder Box inside Career & Resume -->
        <div class="card" id="rsJobsFinderCard" style="padding:9px 12px; display:flex; flex-direction:column; gap:7px; background:var(--accent-soft); border-color:rgba(37,99,235,0.28);">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:12.5px; color:var(--accent);">🇮🇳 Indian Govt Jobs &amp; Form Openings Finder</strong>
            <button type="button" class="btn btn-sm" id="btnRsOpenGovtHub">All Govt Portals →</button>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <input type="text" id="rsGovtJobSearch" placeholder="Search SSC, Railway RRB, Police, Bank, GDS..." style="flex:1; min-width:160px; padding:4px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface); font-size:12px;" />
            <button type="button" class="btn btn-sm btn-primary" id="btnRsFindJobs">🔍 Find Openings</button>
          </div>
          <div style="display:flex; gap:4px; flex-wrap:wrap;" id="rsJobQuickChips">
            <button type="button" class="btn btn-sm" data-jq="SSC Vacancy 2026">SSC</button>
            <button type="button" class="btn btn-sm" data-jq="Railway RRB Recruitment">Railways</button>
            <button type="button" class="btn btn-sm" data-jq="IBPS SBI Bank Jobs">Banking</button>
            <button type="button" class="btn btn-sm" data-jq="India Post GDS Bharti">Post GDS</button>
            <button type="button" class="btn btn-sm" data-jq="Police Army Agniveer">Police / Army</button>
          </div>
        </div>

        <!-- ATS Completeness Meter -->
        <div class="card" id="rsAtsCard" style="padding:9px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <div style="min-width:180px; flex:1;">
            <strong id="rsAtsScoreLbl" style="font-size:12px; display:block; color:var(--accent);">ATS &amp; Profile Score: 100%</strong>
            <span id="rsAtsTipLbl" style="font-size:11px; color:var(--text-muted);">Ready for portals &amp; A4 print</span>
          </div>
          <button type="button" class="btn btn-sm" id="btnRsBlank" title="Clear sample text for a new walk-in client">🧹 Blank Resume</button>
        </div>

        <!-- Template Search + Saved Templates Gallery -->
        <div class="card" style="padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            <strong style="font-size:13px;">Resume Templates &amp; Saved Library</strong>
            <div style="display:flex; gap:6px; align-items:center;">
              <input type="text" id="rsTplSearch" placeholder="Search template (ATS, Fresher, Biodata)..." style="padding:4px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px; width:190px;" />
            </div>
          </div>

          <div id="rsCategoryBar" style="display:flex; gap:5px; flex-wrap:wrap;">
            ${['All', 'ATS', '2-Column', 'Fresher', 'IT', 'Biodata', 'Saved Mine'].map((cat, i) =>
              `<button type="button" class="btn btn-sm ${i === 0 ? 'btn-primary' : ''}" data-cat="${cat}">${cat}</button>`
            ).join('')}
          </div>

          <div id="rsTemplateGallery" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(175px, 1fr)); gap:6px; max-height:178px; overflow-y:auto; padding-right:2px;"></div>

          <div style="display:flex; gap:6px; align-items:center; padding-top:6px; border-top:1px dashed var(--border); flex-wrap:wrap;">
            <input type="text" id="rsSaveName" placeholder="Name to save template (e.g. SSC Resume)" style="flex:1; min-width:160px; padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;" />
            <button type="button" class="btn btn-sm btn-primary" id="btnRsSaveTpl">💾 Save Template</button>
          </div>
        </div>

        <!-- Candidate Details & Photo -->
        <div class="card" style="padding:12px; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:12.5px;">Candidate Profile &amp; Photo</strong>
            <div style="display:flex; gap:6px; align-items:center;">
              <input type="color" id="rsAccent" value="#1e3a8a" title="Theme Color" style="width:28px; height:24px; padding:0; border:1px solid var(--border); border-radius:6px; cursor:pointer;" />
              <label class="page-check" style="font-size:11.5px;"><input type="checkbox" id="rsShowPhoto" checked /> Photo</label>
              <button type="button" class="btn btn-sm" id="btnRsPickPhoto">📸 Upload</button>
              <button type="button" class="btn btn-sm" id="btnRsClearPhoto">Clear</button>
              <input type="file" id="rsPhotoInput" accept="image/*" hidden />
            </div>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field"><label for="rsName">Full Name</label><input type="text" id="rsName" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-weight:600;" /></div>
            <div class="field"><label for="rsRole">Target Role / Heading</label><input type="text" id="rsRole" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="rsPhone">Mobile</label><input type="text" id="rsPhone" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="rsEmail">Email</label><input type="text" id="rsEmail" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="rsLocation">Address / City</label><input type="text" id="rsLocation" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
            <div class="field"><label for="rsPortfolio">LinkedIn / Portfolio (Optional)</label><input type="text" id="rsPortfolio" placeholder="linkedin.com/in/..." style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
          </div>

          <div id="rsBiodataExtra" hidden style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:6px 8px; border-radius:8px; background:var(--surface-2);">
            <div class="field"><label for="rsFather">Father's Name</label><input type="text" id="rsFather" style="padding:4px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field"><label for="rsDob">Date of Birth</label><input type="text" id="rsDob" style="padding:4px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field"><label for="rsMarital">Marital Status</label><input type="text" id="rsMarital" style="padding:4px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
            <div class="field"><label for="rsNation">Nationality</label><input type="text" id="rsNation" style="padding:4px 7px; border-radius:6px; border:1px solid var(--border); background:var(--surface);" /></div>
          </div>

          <div class="field"><label for="rsObjective">Career Summary / Objective</label><textarea id="rsObjective" rows="2" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;"></textarea></div>
          <div class="field"><label for="rsSkills">Skills (comma separated)</label><textarea id="rsSkills" rows="2" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:12px;"></textarea></div>
          <div class="field"><label for="rsEduText">Education (Degree | Institute | Year | Score)</label><textarea id="rsEduText" rows="3" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px; font-family:monospace;"></textarea></div>
          <div class="field"><label for="rsExpText">Experience / Projects (Role — Org | Period | Details)</label><textarea id="rsExpText" rows="3" style="padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); font-size:11.5px; font-family:monospace;"></textarea></div>
          <div class="field"><label for="rsLangs">Languages Known</label><input type="text" id="rsLangs" style="padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2);" /></div>
        </div>
      </div>

      <div class="card scanner-right">
        <div class="editor-toolbar">
          <div class="toolbar-group">
            <strong id="rsOutTitle" style="font-size:12.5px;">A4 Resume</strong>
            <span id="rsOutSpec" style="font-size:11.5px; color:var(--text-muted);">1240×1754 px</span>
          </div>
          <div class="toolbar-group">
            <div class="zoom-bar" role="group" aria-label="Resume Zoom">
              <button type="button" class="btn btn-sm active" id="rsZoomFit">Fit</button>
              <button type="button" class="btn btn-sm" id="rsZoomFill">Fill</button>
              <button type="button" class="btn btn-sm" id="rsZoomOut">−</button>
              <label class="zoom-input-wrap" title="Custom zoom %">
                <input type="number" id="rsZoomPct" class="zoom-input" min="25" max="400" step="5" value="100" list="zoomPresetsRs" aria-label="Custom Zoom Percentage" />
                <span>%</span>
              </label>
              <datalist id="zoomPresetsRs"><option value="50"></option><option value="100"></option><option value="150"></option></datalist>
              <button type="button" class="btn btn-sm" id="rsZoomIn">+</button>
            </div>
          </div>
        </div>

        <div class="editor-stage" id="rsStage">
          <div class="crop-canvas-wrap">
            <canvas id="rsCanvas"></canvas>
          </div>
        </div>

        <div class="merge-preview-foot">
          <span id="rsFootLeft">ATS &amp; Print Ready · 1-Page A4</span>
          <span id="rsFootRight">—</span>
        </div>
      </div>
    </div>
  `;

  const stage = container.querySelector('#rsStage');
  const canvas = container.querySelector('#rsCanvas');
  const outTitle = container.querySelector('#rsOutTitle');
  const outSpec = container.querySelector('#rsOutSpec');
  const footRight = container.querySelector('#rsFootRight');
  const btnFit = container.querySelector('#rsZoomFit');
  const btnFill = container.querySelector('#rsZoomFill');
  const btnOut = container.querySelector('#rsZoomOut');
  const btnIn = container.querySelector('#rsZoomIn');
  const inpPct = container.querySelector('#rsZoomPct');
  const galleryEl = container.querySelector('#rsTemplateGallery');
  const biodataExtra = container.querySelector('#rsBiodataExtra');

  let rendered = document.createElement('canvas');

  function getSerializableData() {
    return {
      layout: state.layout,
      accent: state.accent,
      fullName: state.fullName,
      role: state.role,
      phone: state.phone,
      email: state.email,
      location: state.location,
      portfolio: state.portfolio,
      showPhoto: state.showPhoto,
      fatherName: state.fatherName,
      dob: state.dob,
      maritalStatus: state.maritalStatus,
      nationality: state.nationality,
      objective: state.objective,
      eduText: state.eduText,
      expText: state.expText,
      skills: state.skills,
      languages: state.languages,
      declaration: state.declaration
    };
  }

  function renderGallery() {
    const saved = getSavedResumeTemplates();
    const all = [...saved, ...BUILTIN_RESUME_TEMPLATES];
    const q = state.templateSearch.trim().toLowerCase();
    const cat = state.templateCategory;

    const filtered = all.filter((t) => {
      if (cat !== 'All' && t.category !== cat) return false;
      if (!q) return true;
      return `${t.name} ${t.category} ${t.desc || ''}`.toLowerCase().includes(q);
    });

    galleryEl.innerHTML = '';
    if (!filtered.length) {
      galleryEl.innerHTML = '<div style="grid-column:1/-1; font-size:12px; color:var(--text-muted); padding:8px;">No matching templates. Clear search or save a new template below!</div>';
      return;
    }

    for (const tpl of filtered) {
      const isSaved = tpl.category === 'Saved Mine';
      const isActive = state.activeTemplateId === tpl.id;
      const card = document.createElement('div');
      card.style.cssText = `padding:7px 9px; border-radius:8px; border:1px solid ${isActive ? 'var(--accent)' : 'var(--border)'}; background:${isActive ? 'rgba(59,130,246,0.12)' : 'var(--surface-2)'}; cursor:pointer; display:flex; flex-direction:column; gap:3px;`;
      card.dataset.templateId = tpl.id;
      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:4px;">
          <strong style="font-size:11.5px; line-height:1.2;">${escapeHtml(tpl.name)}</strong>
          ${isSaved ? '<button type="button" data-del="1" title="Delete saved template" style="border:none; background:none; color:#f87171; cursor:pointer; font-size:11px; padding:0 3px;">✕</button>' : `<span style="font-size:10px; color:var(--accent); font-weight:700;">${escapeHtml(tpl.category)}</span>`}
        </div>
        <span style="font-size:10.5px; color:var(--text-muted); line-height:1.25;">${isSaved ? `Saved Layout (${escapeHtml(tpl.data?.layout || 'custom')})` : escapeHtml(tpl.desc)}</span>
      `;
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) {
          e.stopPropagation();
          deleteCustomResumeTemplate(tpl.id);
          renderGallery();
          toast(`Deleted "${tpl.name}"`);
          return;
        }
        state.activeTemplateId = tpl.id;
        if (isSaved && tpl.data) {
          Object.assign(state, tpl.data);
          hydrateInputs();
        } else {
          state.layout = tpl.layout;
          state.accent = tpl.accent;
          container.querySelector('#rsAccent').value = state.accent;
        }
        renderGallery();
        renderResume();
        toast(`Applied "${tpl.name}"`);
      });
      galleryEl.appendChild(card);
    }
  }

  function renderResume() {
    biodataExtra.hidden = state.layout !== 'biodata';
    const c = document.createElement('canvas');
    c.width = A4_W;
    c.height = A4_H;
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, A4_W, A4_H);

    const eduRows = parseLines(state.eduText, 4);
    const expRows = parseLines(state.expText, 3);
    const skillChips = state.skills.split(',').map((s) => s.trim()).filter(Boolean);
    const accent = state.accent || '#1e3a8a';

    const drawSecHead = (x, y, w, title) => {
      ctx.fillStyle = accent;
      ctx.textAlign = 'left';
      ctx.font = '800 22px sans-serif';
      ctx.fillText(title, x, y);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(x, y + 10, w, 3);
      ctx.fillStyle = accent;
      ctx.fillRect(x, y + 10, Math.min(150, w * 0.3), 3);
      return y + 44;
    };

    const drawSkills = (x, y, maxW, padY = 0) => {
      let sx = x;
      let sy = y + padY;
      ctx.font = '600 18px sans-serif';
      for (const sk of skillChips) {
        const w = Math.min(maxW, ctx.measureText(sk).width + 28);
        if (sx + w > x + maxW) { sx = x; sy += 44; }
        ctx.fillStyle = '#f1f5f9';
        drawRoundedRect(ctx, sx, sy - 22, w, 34, 8);
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.fillText(sk, sx + 14, sy + 1);
        sx += w + 10;
      }
      return sy + 44;
    };

    const activePhoto = state.showPhoto !== false ? state.photoImg : null;

    if (state.layout === 'sidebar') {
      // 2-Column Navy/Teal Left Sidebar Resume
      const sideW = 395;
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, sideW, A4_H);

      // Photo or Monogram inside sidebar
      if (activePhoto) {
        ctx.fillStyle = '#ffffff';
        drawRoundedRect(ctx, 105, 58, 185, 215, 14);
        ctx.fill();
        ctx.drawImage(activePhoto, 112, 65, 171, 201);
      } else {
        const initials = state.fullName.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || 'CV';
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath();
        ctx.arc(sideW / 2, 145, 76, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.font = '800 54px sans-serif';
        ctx.fillText(initials, sideW / 2, 165);
      }

      let sy = activePhoto ? 325 : 275;
      const drawSideSection = (title) => {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 20px sans-serif';
        ctx.fillText(title, 36, sy);
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(36, sy + 10, sideW - 72, 2);
        sy += 42;
      };

      drawSideSection('CONTACT');
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '500 18px sans-serif';
      sy = drawWrappedLines(ctx, `Mobile: ${state.phone}`, 36, sy, sideW - 72, 26) + 6;
      sy = drawWrappedLines(ctx, `Email: ${state.email}`, 36, sy, sideW - 72, 26) + 6;
      if (String(state.portfolio || '').trim()) {
        sy = drawWrappedLines(ctx, `Link: ${state.portfolio}`, 36, sy, sideW - 72, 26) + 6;
      }
      sy = drawWrappedLines(ctx, state.location, 36, sy, sideW - 72, 26) + 28;

      drawSideSection('CORE SKILLS');
      ctx.font = '500 18px sans-serif';
      for (const sk of skillChips) {
        ctx.fillStyle = '#ffffff';
        sy = drawWrappedLines(ctx, `• ${sk}`, 36, sy, sideW - 72, 25) + 4;
      }
      sy += 24;

      drawSideSection('LANGUAGES');
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      drawWrappedLines(ctx, state.languages, 36, sy, sideW - 72, 26);

      // Right White Main Body
      const mx = sideW + 52;
      const mw = A4_W - mx - 56;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 44px sans-serif';
      ctx.fillText(state.fullName.toUpperCase(), mx, 102, mw);
      ctx.fillStyle = accent;
      ctx.font = '700 24px sans-serif';
      ctx.fillText(state.role, mx, 146, mw);

      let y = 215;
      y = drawSecHead(mx, y, mw, 'PROFESSIONAL SUMMARY');
      ctx.fillStyle = '#334155';
      ctx.font = '400 20px sans-serif';
      y = drawWrappedLines(ctx, state.objective, mx, y, mw, 29) + 26;

      y = drawSecHead(mx, y, mw, 'WORK EXPERIENCE & PROJECTS');
      for (const [title, period, details] of expRows) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 20px sans-serif';
        ctx.fillText(title, mx, y, mw - 180);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#64748b';
        ctx.font = '600 17px sans-serif';
        ctx.fillText(period, mx + mw, y);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#334155';
        ctx.font = '400 19px sans-serif';
        y = drawWrappedLines(ctx, details, mx, y + 28, mw, 27) + 20;
      }
      y += 10;

      y = drawSecHead(mx, y, mw, 'EDUCATION');
      for (const [deg, sch, yr, sc] of eduRows) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 20px sans-serif';
        ctx.fillText(`• ${deg}`, mx, y, mw - 170);
        ctx.textAlign = 'right';
        ctx.fillStyle = accent;
        ctx.font = '700 18px sans-serif';
        ctx.fillText(`${yr}${sc ? ` (${sc})` : ''}`, mx + mw, y);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#475569';
        ctx.font = '500 18px sans-serif';
        ctx.fillText(sch, mx + 18, y + 28, mw - 24);
        y += 68;
      }

      y = Math.max(y + 24, 1545);
      ctx.fillStyle = '#64748b';
      ctx.font = '400 17px sans-serif';
      drawWrappedLines(ctx, state.declaration, mx, y, mw, 24);
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 18px sans-serif';
      ctx.fillText(`Date: ${todayStr}`, mx, 1685);
      ctx.textAlign = 'right';
      ctx.fillText(`(${state.fullName})`, mx + mw, 1685);
    } else if (state.layout === 'biodata') {
      // Formal Indian Govt/Office Stationery Biodata with Double Border
      ctx.strokeStyle = accent;
      ctx.lineWidth = 6;
      ctx.strokeRect(42, 42, A4_W - 84, A4_H - 84);
      ctx.lineWidth = 2;
      ctx.strokeRect(54, 54, A4_W - 108, A4_H - 108);

      ctx.textAlign = 'center';
      ctx.fillStyle = accent;
      ctx.font = '800 34px Georgia, serif';
      ctx.fillText('CURRICULUM VITAE / BIO-DATA', A4_W / 2, 120);
      ctx.fillRect(A4_W / 2 - 260, 134, 520, 3);

      if (activePhoto) {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.strokeRect(A4_W - 265, 165, 175, 210);
        ctx.drawImage(activePhoto, A4_W - 260, 170, 165, 200);
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 36px Georgia, serif';
      ctx.fillText(state.fullName.toUpperCase(), 90, 210, activePhoto ? 840 : 1040);
      ctx.font = '600 22px sans-serif';
      ctx.fillStyle = '#334155';
      ctx.fillText(state.role, 90, 248);
      ctx.font = '500 19px sans-serif';
      ctx.fillText(`Contact: ${state.phone}   |   Email: ${state.email}`, 90, 290);
      ctx.fillText(`Address: ${state.location}`, 90, 324);

      let y = 415;
      y = drawSecHead(90, y, A4_W - 180, 'CAREER OBJECTIVE');
      ctx.fillStyle = '#1e293b';
      ctx.font = '400 20px sans-serif';
      y = drawWrappedLines(ctx, state.objective, 90, y, A4_W - 180, 29) + 26;

      y = drawSecHead(90, y, A4_W - 180, 'ACADEMIC QUALIFICATIONS');
      for (const [deg, sch, yr, sc] of eduRows) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 20px sans-serif';
        ctx.fillText(`• ${deg} — ${sch}`, 95, y, 810);
        ctx.textAlign = 'right';
        ctx.fillText(`${yr} (${sc})`, A4_W - 95, y);
        ctx.textAlign = 'left';
        y += 42;
      }
      y += 18;

      y = drawSecHead(90, y, A4_W - 180, 'EXPERIENCE & TECHNICAL SKILLS');
      for (const [t, p, d] of expRows) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 19px sans-serif';
        ctx.fillText(`${t} (${p})`, 95, y, A4_W - 190);
        ctx.fillStyle = '#334155';
        ctx.font = '400 19px sans-serif';
        y = drawWrappedLines(ctx, d, 110, y + 26, A4_W - 210, 27) + 14;
      }
      y = drawSkills(90, y + 10, A4_W - 180, 12) + 14;

      y = drawSecHead(90, y, A4_W - 180, 'PERSONAL PARTICULARS');
      const details = [
        ["Father's Name", state.fatherName],
        ['Date of Birth', state.dob],
        ['Marital Status', state.maritalStatus],
        ['Nationality', state.nationality],
        ['Languages Known', state.languages]
      ];
      ctx.font = '600 19px sans-serif';
      for (const [k, v] of details) {
        ctx.fillStyle = '#475569';
        ctx.fillText(k, 95, y);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(`:  ${v}`, 320, y);
        y += 34;
      }

      y += 22;
      ctx.fillStyle = '#334155';
      ctx.font = '400 18px sans-serif';
      drawWrappedLines(ctx, `Declaration: ${state.declaration}`, 90, y, A4_W - 180, 26);

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 19px sans-serif';
      ctx.fillText(`Date: ${todayStr}`, 90, 1650);
      ctx.fillText('Place: ........................', 90, 1682);
      ctx.textAlign = 'right';
      ctx.fillText(`Signature (${state.fullName})`, A4_W - 90, 1675);
    } else {
      // ATS Single-Column, Modern Banner, or Fresher One-Pager
      const isAts = state.layout === 'ats';
      const isFresher = state.layout === 'fresher';
      if (isAts) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 44px sans-serif';
        ctx.fillText(state.fullName.toUpperCase(), A4_W / 2, 96);
        ctx.fillStyle = '#475569';
        ctx.font = '600 22px sans-serif';
        ctx.fillText(state.role, A4_W / 2, 134);
        ctx.font = '500 19px sans-serif';
        const linkPart = String(state.portfolio || '').trim() ? `  |  ${state.portfolio}` : '';
        ctx.fillText(`${state.phone}  |  ${state.email}  |  ${state.location}${linkPart}`, A4_W / 2, 172, A4_W - 140);
        ctx.fillStyle = accent;
        ctx.fillRect(70, 198, A4_W - 140, 4);
      } else {
        ctx.fillStyle = accent;
        ctx.fillRect(0, 0, A4_W, 240);
        if (activePhoto) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(A4_W - 230, 28, 162, 186);
          ctx.drawImage(activePhoto, A4_W - 225, 33, 152, 176);
        }
        const mw = activePhoto ? A4_W - 320 : A4_W - 140;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 46px sans-serif';
        ctx.fillText(state.fullName.toUpperCase(), 70, 92, mw);
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = '600 25px sans-serif';
        ctx.fillText(state.role, 70, 136, mw);
        ctx.font = '500 19px sans-serif';
        ctx.fillText(`Mob: ${state.phone}   |   Email: ${state.email}`, 70, 178, mw);
        ctx.fillText(`Address: ${state.location}`, 70, 210, mw);
      }

      let y = isAts ? 255 : 300;
      y = drawSecHead(70, y, A4_W - 140, 'PROFESSIONAL SUMMARY');
      ctx.fillStyle = '#1e293b';
      ctx.font = '400 20px sans-serif';
      y = drawWrappedLines(ctx, state.objective, 70, y, A4_W - 140, 30) + 22;

      const drawEdu = () => {
        y = drawSecHead(70, y, A4_W - 140, 'EDUCATION');
        for (const [deg, sch, yr, sc] of eduRows) {
          ctx.fillStyle = '#0f172a';
          ctx.font = '700 21px sans-serif';
          ctx.fillText(`• ${deg}`, 74, y, 760);
          ctx.textAlign = 'right';
          ctx.fillStyle = accent;
          ctx.fillText(`${yr}${sc ? ` (${sc})` : ''}`, A4_W - 74, y);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#475569';
          ctx.font = '500 19px sans-serif';
          ctx.fillText(sch, 96, y + 28, A4_W - 220);
          y += 68;
        }
        y += 8;
      };

      const drawExp = () => {
        y = drawSecHead(70, y, A4_W - 140, 'WORK EXPERIENCE & PROJECTS');
        for (const [title, period, details] of expRows) {
          ctx.fillStyle = '#0f172a';
          ctx.font = '700 21px sans-serif';
          ctx.fillText(title, 74, y, 820);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#64748b';
          ctx.font = '600 18px sans-serif';
          ctx.fillText(period, A4_W - 74, y);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#334155';
          ctx.font = '400 19.5px sans-serif';
          y = drawWrappedLines(ctx, details, 74, y + 28, A4_W - 150, 28) + 18;
        }
      };

      // Freshers prioritize Education above Work/Internships!
      if (isFresher) { drawEdu(); drawExp(); }
      else { drawExp(); drawEdu(); }

      y = drawSecHead(70, y, A4_W - 140, 'KEY SKILLS');
      if (isAts) {
        ctx.fillStyle = '#1e293b';
        ctx.font = '500 20px sans-serif';
        y = drawWrappedLines(ctx, skillChips.join('  •  '), 74, y, A4_W - 150, 30) + 22;
      } else {
        y = drawSkills(70, y, A4_W - 140, 4) + 14;
      }

      y = drawSecHead(70, y, A4_W - 140, 'LANGUAGES & DECLARATION');
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 19.5px sans-serif';
      ctx.fillText(`Languages: ${state.languages}`, 70, y, A4_W - 140);
      y += 34;
      ctx.fillStyle = '#475569';
      ctx.font = '400 18.5px sans-serif';
      drawWrappedLines(ctx, state.declaration, 70, y, A4_W - 140, 27);

      ctx.fillStyle = '#0f172a';
      ctx.font = '600 19px sans-serif';
      ctx.fillText(`Date: ${todayStr}`, 70, 1675);
      ctx.textAlign = 'right';
      ctx.fillText(`(${state.fullName})`, A4_W - 70, 1675);
    }

    rendered = c;
    canvas.width = c.width;
    canvas.height = c.height;
    canvas.getContext('2d').drawImage(c, 0, 0);
    btnFit.classList.toggle('active', state.zoomMode === 'fit');
    btnFill.classList.toggle('active', state.zoomMode === 'fill');
    inpPct.closest('.zoom-input-wrap').classList.toggle('active', state.zoomMode === 'percent');
    inpPct.value = String(state.zoomPct);
    applyCanvasStageZoom({ stage, canvas, zoomMode: state.zoomMode, zoomPct: state.zoomPct });

    outTitle.textContent = `${state.fullName || 'Untitled Resume'}`;
    outSpec.textContent = '1240×1754 px · A4 Ready';
    footRight.textContent = `Layout: ${state.layout.toUpperCase()} · A4`;

    let ats = 0;
    const missing = [];
    if (String(state.fullName || '').trim() && (String(state.phone || '').trim() || String(state.email || '').trim())) ats += 20;
    else missing.push('Name & Contact');
    if (String(state.objective || '').trim().length >= 30) ats += 20;
    else missing.push('Summary');
    const skillCount = String(state.skills || '').split(',').map((s) => s.trim()).filter(Boolean).length;
    if (skillCount >= 4) ats += 20;
    else missing.push('4+ Skills');
    if (parseLines(state.eduText, 4).length >= 1) ats += 20;
    else missing.push('Education');
    if (parseLines(state.expText, 3).length >= 1) ats += 20;
    else missing.push('Experience/Projects');

    const atsScoreEl = container.querySelector('#rsAtsScoreLbl');
    const atsTipEl = container.querySelector('#rsAtsTipLbl');
    if (atsScoreEl) {
      atsScoreEl.textContent = `ATS & Profile Score: ${ats}% (${state.layout === 'ats' ? 'ATS Single-Col' : state.layout.toUpperCase()})`;
      atsScoreEl.style.color = ats >= 80 ? '#059669' : (ats >= 50 ? '#d97706' : '#dc2626');
    }
    if (atsTipEl) {
      atsTipEl.textContent = missing.length
        ? `Add ${missing.join(', ')} to boost score`
        : (state.portfolio ? 'Strong profile with portfolio link — print ready!' : 'Complete profile! Add LinkedIn/Portfolio or use ATS Clean for job portals.');
    }
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(getSerializableData())); } catch { /* ignore */ }
  }

  function hydrateInputs() {
    const map = {
      '#rsAccent': 'accent',
      '#rsName': 'fullName',
      '#rsRole': 'role',
      '#rsPhone': 'phone',
      '#rsEmail': 'email',
      '#rsLocation': 'location',
      '#rsPortfolio': 'portfolio',
      '#rsFather': 'fatherName',
      '#rsDob': 'dob',
      '#rsMarital': 'maritalStatus',
      '#rsNation': 'nationality',
      '#rsObjective': 'objective',
      '#rsSkills': 'skills',
      '#rsEduText': 'eduText',
      '#rsExpText': 'expText',
      '#rsLangs': 'languages'
    };
    for (const [sel, key] of Object.entries(map)) {
      const el = container.querySelector(sel);
      if (el) el.value = state[key] ?? '';
    }
    const sp = container.querySelector('#rsShowPhoto');
    if (sp) sp.checked = state.showPhoto !== false;
  }

  container.querySelector('#btnRsBlank')?.addEventListener('click', () => {
    Object.assign(state, {
      fullName: '',
      role: '',
      phone: '',
      email: '',
      location: '',
      portfolio: '',
      fatherName: '',
      dob: '',
      objective: '',
      eduText: '',
      expText: '',
      skills: '',
      languages: '',
      photoImg: null
    });
    hydrateInputs();
    renderResume();
    toast('Cleared sample text — ready for a fresh customer CV!');
  });

  setActions([
    { id: 'btnRsGovtAlerts', label: '🇮🇳 Govt Jobs & Forms', className: 'btn', onClick: () => navigate('govt-jobs') },
    { id: 'btnRsPng', label: '↓ Save Resume PNG', className: 'btn', onClick: () => downloadCanvasAsPng(rendered, `Resume-${state.fullName.replace(/\s+/g, '-')}.png`, toast) },
    { id: 'btnRsPrint', label: '🖨 Print (1)', className: 'btn', onClick: () => printCanvasSheets([rendered]).catch((e) => toast(e.message)) },
    { id: 'btnRsPdf', label: '↓ Save Resume PDF', className: 'btn btn-primary', onClick: () => downloadCanvasAsPdf(rendered, `Resume-${state.fullName.replace(/\s+/g, '-')}.pdf`, toast).catch((e) => toast(e.message)) }
  ]);

  const goJobsWithQuery = (q) => {
    if (q) sessionStorage.setItem('openJobsQueryOnce', q);
    navigate('govt-jobs');
  };
  container.querySelector('#btnRsOpenGovtHub')?.addEventListener('click', () => goJobsWithQuery(''));
  container.querySelector('#btnRsFindJobs')?.addEventListener('click', () => {
    goJobsWithQuery(container.querySelector('#rsGovtJobSearch')?.value.trim() || 'Latest Indian Govt Jobs 2026');
  });
  container.querySelector('#rsJobQuickChips')?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-jq]');
    if (b) goJobsWithQuery(b.dataset.jq);
  });

  // Template gallery search & filter listeners
  container.querySelector('#rsTplSearch').addEventListener('input', (e) => {
    state.templateSearch = e.target.value;
    renderGallery();
  });
  container.querySelector('#rsCategoryBar').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cat]');
    if (!b) return;
    state.templateCategory = b.dataset.cat;
    container.querySelectorAll('#rsCategoryBar button').forEach((x) => x.classList.toggle('btn-primary', x === b));
    renderGallery();
  });
  container.querySelector('#btnRsSaveTpl').addEventListener('click', () => {
    const nameInp = container.querySelector('#rsSaveName');
    const customName = nameInp.value.trim() || `${state.fullName.split(' ')[0]} Template (${state.layout})`;
    const list = saveCustomResumeTemplate({ name: customName, data: getSerializableData() });
    state.activeTemplateId = list[0]?.id || state.activeTemplateId;
    nameInp.value = '';
    state.templateCategory = 'Saved Mine';
    container.querySelectorAll('#rsCategoryBar button').forEach((x) => x.classList.toggle('btn-primary', x.dataset.cat === 'Saved Mine'));
    renderGallery();
    toast(`Saved template "${customName}" to your permanent shop library!`);
  });

  // Field bindings
  const bindVal = (sel, key) => {
    const el = container.querySelector(sel);
    el.addEventListener('input', () => { state[key] = el.value; renderResume(); });
  };
  bindVal('#rsAccent', 'accent');
  bindVal('#rsName', 'fullName');
  bindVal('#rsRole', 'role');
  bindVal('#rsPhone', 'phone');
  bindVal('#rsEmail', 'email');
  bindVal('#rsLocation', 'location');
  bindVal('#rsPortfolio', 'portfolio');
  container.querySelector('#rsShowPhoto')?.addEventListener('change', (e) => { state.showPhoto = e.target.checked; renderResume(); });
  bindVal('#rsFather', 'fatherName');
  bindVal('#rsDob', 'dob');
  bindVal('#rsMarital', 'maritalStatus');
  bindVal('#rsNation', 'nationality');
  bindVal('#rsObjective', 'objective');
  bindVal('#rsSkills', 'skills');
  bindVal('#rsEduText', 'eduText');
  bindVal('#rsExpText', 'expText');
  bindVal('#rsLangs', 'languages');

  const photoInput = container.querySelector('#rsPhotoInput');
  container.querySelector('#btnRsPickPhoto').addEventListener('click', () => photoInput.click());
  container.querySelector('#btnRsClearPhoto').addEventListener('click', () => { state.photoImg = null; renderResume(); });
  photoInput.addEventListener('change', async () => {
    const f = photoInput.files?.[0];
    photoInput.value = '';
    if (!f) return;
    try { state.photoImg = await loadImageFromSrc(f); renderResume(); toast('Photo added to Resume!'); }
    catch (err) { toast(err.message); }
  });

  wireZoomToolbar({ btnFit, btnFill, btnOut, btnIn, inpPct, stage, getState: () => state, onChange: renderResume });
  hydrateInputs();
  renderGallery();
  renderResume();
}

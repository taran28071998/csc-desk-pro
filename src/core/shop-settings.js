const SETTINGS_KEY = 'cyberCafeShopSettings_v1';
const SAVED_RESUMES_KEY = 'cyberCafeSavedResumeTemplates_v1';
const RECENT_BILLS_KEY = 'cyberCafeRecentBills_v1';
const CUSTOMERS_KEY = 'cyberCafeCustomerProfiles_v1';

export const DEFAULT_QUICK_SERVICES = [
  { name: 'A4 B&W Printout', rate: 5 },
  { name: 'A4 Color Printout', rate: 20 },
  { name: 'Passport Photo Sheet (8 pcs)', rate: 50 },
  { name: 'PVC ID Card Print', rate: 60 },
  { name: 'A4 Lamination', rate: 30 },
  { name: 'Govt / Exam Online Form', rate: 100 },
  { name: 'Scan & PDF Merge', rate: 20 },
  { name: 'Resume Typing & Print', rate: 80 }
];

export const DEFAULT_SHOP_SETTINGS = {
  shopName: 'SHARMA CYBER CAFE & CSC CENTER',
  brandShort: 'CSC Desk Pro',
  tagline: 'Online Forms · PVC Cards · Passport Photos · Laser Printing',
  phone: '+91 98765 43210',
  email: 'sharmacafe@email.com',
  address: 'Shop No. 12, Main Market, Near Bus Stand',
  upiId: 'sharmacafe@okaxis',
  upiName: 'Sharma Cyber Cafe',
  upiAccounts: ['Primary Shop UPI', 'SBI Current A/C', 'HDFC Savings A/C', 'PhonePe / GPay'],
  logoDataUrl: '',
  stampDataUrl: '',
  signDataUrl: '',
  invoicePrefix: 'INV-',
  nextInvoiceNum: 101,
  gstEnabled: false,
  gstin: '07AABCS1429B1Z5',
  gstRate: 18,
  signatory: 'Authorized Signatory',
  billTerms: 'Thank you for visiting! Please verify all printouts & online form receipts before leaving.',
  startupTool: 'home',
  posterTitle: 'OFFICIAL SERVICE RATE LIST',
  posterTheme: 'indigo',
  quickServices: DEFAULT_QUICK_SERVICES.map((x) => ({ ...x }))
};

const listeners = new Set();
let desktopBridge = {
  desktop: false,
  appVersion: '1.2.0',
  engine: 'Browser LocalStorage (Web Mode)',
  dbPath: '',
  license: null
};

export function getDesktopStorageInfo() {
  return desktopBridge;
}

function postDesktopApi(endpoint, payload) {
  if (!desktopBridge.desktop) return;
  try {
    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {});
  } catch { /* ignore */ }
}

export async function initShopStorageBridge() {
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 700) : null;
    const res = await fetch('/api/db/bootstrap', ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res.ok) return desktopBridge;
    const data = await res.json();
    if (!data?.desktop) return desktopBridge;

    desktopBridge = {
      desktop: true,
      appVersion: data.appVersion || '1.2.0',
      engine: data.engine || 'Microsoft Access (.mdb)',
      dbPath: data.dbPath || '',
      license: data.license || null
    };

    // Hydrate from MS Access DB or push initial defaults to newly created Access DB
    if (data.settings && Object.keys(data.settings).length > 0) {
      const merged = { ...structuredClone(DEFAULT_SHOP_SETTINGS), ...data.settings };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
      listeners.forEach((cb) => { try { cb(merged); } catch { /* ignore */ } });
    } else {
      postDesktopApi('/api/db/settings', getShopSettings());
    }
    if (Array.isArray(data.recentBills) && data.recentBills.length > 0) {
      localStorage.setItem(RECENT_BILLS_KEY, JSON.stringify(data.recentBills));
    }
    if (Array.isArray(data.savedTemplates) && data.savedTemplates.length > 0) {
      localStorage.setItem(SAVED_RESUMES_KEY, JSON.stringify(data.savedTemplates));
    }
    if (Array.isArray(data.customers) && data.customers.length > 0) {
      localStorage.setItem(CUSTOMERS_KEY, JSON.stringify(data.customers));
    }
  } catch {
    // Web mode (static host) cleanly uses localStorage
  }
  return desktopBridge;
}

function hydrateFromDesktopPayload(data) {
  if (data.dbPath) desktopBridge.dbPath = data.dbPath;
  if (data.settings && Object.keys(data.settings).length > 0) {
    const merged = { ...structuredClone(DEFAULT_SHOP_SETTINGS), ...data.settings };
    if (desktopBridge.license?.shopName) merged.shopName = desktopBridge.license.shopName;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    listeners.forEach((cb) => { try { cb(merged); } catch { /* ignore */ } });
  }
  if (Array.isArray(data.recentBills)) {
    localStorage.setItem(RECENT_BILLS_KEY, JSON.stringify(data.recentBills));
  }
  if (Array.isArray(data.savedTemplates)) {
    localStorage.setItem(SAVED_RESUMES_KEY, JSON.stringify(data.savedTemplates));
  }
  if (Array.isArray(data.customers)) {
    localStorage.setItem(CUSTOMERS_KEY, JSON.stringify(data.customers));
  }
}

export async function selectDesktopDbLocation() {
  const res = await fetch('/api/db/select-location', { method: 'POST' });
  const data = await res.json();
  if (data.ok) hydrateFromDesktopPayload(data);
  return data;
}

export async function restoreDesktopMdbBytes(arrayBuffer) {
  const res = await fetch('/api/db/restore-mdb', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: arrayBuffer
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Restore failed');
  hydrateFromDesktopPayload(data);
  return data;
}

export async function activateDesktopLicenseKey(key) {
  const res = await fetch('/api/license/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key })
  });
  const data = await res.json();
  if (data.valid) {
    desktopBridge.license = data;
    try { window.dispatchEvent(new CustomEvent('ccs-license-updated', { detail: data })); } catch { /* ignore */ }
  }
  return data;
}

export function getShopSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(DEFAULT_SHOP_SETTINGS);
    const parsed = JSON.parse(raw);
    const merged = {
      ...structuredClone(DEFAULT_SHOP_SETTINGS),
      ...parsed
    };
    if (!Array.isArray(merged.quickServices) || !merged.quickServices.length) {
      merged.quickServices = DEFAULT_QUICK_SERVICES.map((x) => ({ ...x }));
    }
    return merged;
  } catch {
    return structuredClone(DEFAULT_SHOP_SETTINGS);
  }
}

export function isShopNameLocked() {
  return !!(desktopBridge.desktop && desktopBridge.license?.shopName);
}

export function saveShopSettings(patch) {
  const next = {
    ...getShopSettings(),
    ...patch
  };
  // Permanently lock Shop Name to the activated License Shop Name when running desktop license
  if (isShopNameLocked()) {
    next.shopName = desktopBridge.license.shopName;
  }
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors cleanly
  }
  postDesktopApi('/api/db/settings', next);
  listeners.forEach((cb) => {
    try { cb(next); } catch { /* ignore */ }
  });
  return next;
}

export function resetShopSettings() {
  const fresh = structuredClone(DEFAULT_SHOP_SETTINGS);
  if (isShopNameLocked()) {
    fresh.shopName = desktopBridge.license.shopName;
  }
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(fresh));
  } catch { /* ignore */ }
  postDesktopApi('/api/db/settings', fresh);
  listeners.forEach((cb) => {
    try { cb(fresh); } catch { /* ignore */ }
  });
  return fresh;
}

export function subscribeShopSettings(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function formatInvoiceNumber(settings = getShopSettings()) {
  const num = Math.max(1, Number(settings.nextInvoiceNum) || 1);
  return `${settings.invoicePrefix || 'INV-'}${String(num).padStart(4, '0')}`;
}

export function advanceInvoiceCounter() {
  const cur = getShopSettings();
  const nextNum = Math.max(1, (Number(cur.nextInvoiceNum) || 1) + 1);
  return saveShopSettings({ nextInvoiceNum: nextNum });
}

// Saved Custom Resume Templates (localStorage)
export function getSavedResumeTemplates() {
  try {
    const raw = localStorage.getItem(SAVED_RESUMES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveCustomResumeTemplate(tpl) {
  const list = getSavedResumeTemplates();
  const item = {
    id: tpl.id || `custom_${Date.now()}`,
    name: String(tpl.name || 'Saved Resume Template').trim(),
    category: 'Saved Mine',
    savedAt: new Date().toISOString(),
    data: tpl.data
  };
  const idx = list.findIndex((x) => x.id === item.id || x.name.toLowerCase() === item.name.toLowerCase());
  if (idx >= 0) list[idx] = item;
  else list.unshift(item);
  try {
    localStorage.setItem(SAVED_RESUMES_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
  postDesktopApi('/api/db/template', item);
  return list;
}

export function deleteCustomResumeTemplate(id) {
  const next = getSavedResumeTemplates().filter((x) => x.id !== id);
  try {
    localStorage.setItem(SAVED_RESUMES_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  postDesktopApi('/api/db/template/delete', { id });
  return next;
}

// Recent Bill History (last 15 generated invoices for instant reprint)
export function getRecentBills() {
  try {
    const raw = localStorage.getItem(RECENT_BILLS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function recordRecentBill(billSnapshot) {
  const list = getRecentBills().filter((b) => b.invoiceNo !== billSnapshot.invoiceNo);
  list.unshift({ ...billSnapshot, savedAt: new Date().toISOString() });
  const trimmed = list.slice(0, 200);
  try {
    localStorage.setItem(RECENT_BILLS_KEY, JSON.stringify(trimmed));
  } catch { /* ignore */ }
  postDesktopApi('/api/db/invoice', billSnapshot);
  try { window.dispatchEvent(new CustomEvent('ccs-ledger-updated')); } catch { /* ignore */ }
  return trimmed;
}

export function computeBillBreakdown(b) {
  const total = Math.max(0, Number(b?.grandTotal) || 0);
  const hasExplicit = b?.cashPaid != null || b?.upiPaid != null || b?.dueAmount != null;
  if (hasExplicit) {
    const cash = Math.max(0, Number(b.cashPaid) || 0);
    const upi = Math.max(0, Number(b.upiPaid) || 0);
    const due = b.dueAmount != null ? Math.max(0, Number(b.dueAmount) || 0) : Math.max(0, total - cash - upi);
    return { total, cash, upi, due };
  }
  const mode = String(b?.payMode || '').toLowerCase();
  if (mode === 'cash') return { total, cash: total, upi: 0, due: 0 };
  if (mode === 'due') return { total, cash: 0, upi: 0, due: total };
  return { total, cash: 0, upi: total, due: 0 };
}

export function getCustomerProfiles() {
  try {
    const raw = localStorage.getItem(CUSTOMERS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveCustomerProfile(profile) {
  const name = String(profile?.name || '').trim();
  if (!name) throw new Error('Customer name is required.');
  const list = getCustomerProfiles();
  const item = {
    id: profile.id || `cust_${Date.now()}`,
    name,
    phone: String(profile.phone || '').trim(),
    email: String(profile.email || '').trim(),
    address: String(profile.address || '').trim(),
    gstin: String(profile.gstin || '').trim().toUpperCase(),
    notes: String(profile.notes || '').trim(),
    openingDue: Math.max(0, Number(profile.openingDue) || 0),
    updatedAt: new Date().toISOString()
  };
  const idx = list.findIndex((c) => c.id === item.id || (c.name.toLowerCase() === item.name.toLowerCase() && (c.phone || '') === item.phone));
  if (idx >= 0) list[idx] = { ...list[idx], ...item };
  else list.unshift(item);
  try { localStorage.setItem(CUSTOMERS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  postDesktopApi('/api/db/customer', item);
  try { window.dispatchEvent(new CustomEvent('ccs-customers-updated')); } catch { /* ignore */ }
  return item;
}

export function deleteCustomerProfile(id) {
  const next = getCustomerProfiles().filter((c) => c.id !== id);
  try { localStorage.setItem(CUSTOMERS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  postDesktopApi('/api/db/customer/delete', { id });
  try { window.dispatchEvent(new CustomEvent('ccs-customers-updated')); } catch { /* ignore */ }
  return next;
}

export function getSavedCustomerDirectory() {
  const map = new Map();
  for (const cp of getCustomerProfiles()) {
    const rawName = String(cp?.name || '').trim();
    const low = rawName.toLowerCase();
    if (!rawName) continue;
    map.set(low, {
      name: rawName,
      phone: String(cp?.phone || '').trim(),
      totalDue: Math.max(0, Number(cp?.openingDue) || 0),
      lastDate: '',
      lastBank: '',
      visits: 0
    });
  }
  for (const b of getRecentBills()) {
    const rawName = String(b?.custName || '').trim();
    const low = rawName.toLowerCase();
    if (!rawName || low === 'walk-in' || low === 'walk-in customer') continue;
    const phone = String(b?.custPhone || '').trim();
    const bd = computeBillBreakdown(b);
    const existing = map.get(low);
    if (existing) {
      if (!existing.phone && phone) existing.phone = phone;
      if (!existing.lastBank && b?.upiAccount) existing.lastBank = b.upiAccount;
      existing.totalDue += bd.due;
      existing.visits += 1;
    } else {
      map.set(low, {
        name: rawName,
        phone,
        totalDue: bd.due,
        lastDate: b?.invoiceDate || '',
        lastBank: b?.upiAccount || '',
        visits: 1
      });
    }
  }
  return [...map.values()];
}

export function replaceAllRecentBills(bills) {
  const arr = Array.isArray(bills) ? bills.slice(0, 200) : [];
  try {
    localStorage.setItem(RECENT_BILLS_KEY, JSON.stringify(arr));
  } catch { /* ignore */ }
  if (desktopBridge.desktop) {
    for (const inv of arr) postDesktopApi('/api/db/invoice', inv);
  }
  return arr;
}

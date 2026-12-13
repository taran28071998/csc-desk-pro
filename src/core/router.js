export const TOOLS_CATALOG = [
  {
    id: 'home',
    section: 'Workspace',
    title: 'Home Dashboard',
    subtitle: 'All-in-one browser workspace for Cyber Cafe & document tasks',
    icon: '🏠',
    status: 'live',
    description: 'Quick overview and launcher for every web-ready Cyber Cafe tool.'
  },
  {
    id: 'auto-crop',
    section: 'Document & PDF',
    title: 'Auto Crop & PDF',
    subtitle: 'Auto-detect edges, deskew photos, pair front/back IDs, and export A4 PDF',
    icon: '📄',
    status: 'live',
    description: 'Upload messy camera photos, auto-crop with perspective fix, enhance text, and save to A4 PDF.'
  },
  {
    id: 'merge-pdf',
    section: 'Document & PDF',
    title: 'Merge & Split PDF',
    subtitle: 'Combine PDFs & images, reorder pages, rotate, or split by range locally',
    icon: '📑',
    status: 'live',
    description: 'Drag-and-drop page reordering, 90° rotation, split by page range, and vector PDF merging in browser.'
  },
  {
    id: 'compress',
    section: 'Document & PDF',
    title: 'Compress PDF / Image',
    subtitle: 'Shrink documents to exact KB targets (200 KB / 500 KB) for govt portals',
    icon: '🗜️',
    status: 'live',
    description: 'Target-size JPEG & PDF compression (50 KB, 200 KB, 500 KB) with live visual preview for portals.'
  },
  {
    id: 'pdf-editor',
    section: 'Document & PDF',
    title: 'PDF Editor & E-Sign',
    subtitle: 'Add text, cover boxes, stamps, and handwritten signatures',
    icon: '✍️',
    status: 'live',
    description: 'Interactive text filling, whiteout cover boxes, rubber stamps, and handwritten E-signatures on PDFs.'
  },
  {
    id: 'id-card',
    section: 'ID Card & Print',
    title: 'Auto ID Card & PVC',
    subtitle: 'Arrange front/back Aadhaar, PAN, and Voter cards on A4 print sheets',
    icon: '🪪',
    status: 'live',
    description: 'Smart CR80 card alignment (85.6 × 54 mm), e-Card PDF splitter, duplex & batch 4-up/10-up A4 sheets.'
  },
  {
    id: 'photo-print',
    section: 'ID Card & Print',
    title: 'Photo Print & Bg Remove',
    subtitle: 'AI background removal + passport photo grid sheet generator',
    icon: '📸',
    status: 'live',
    description: 'In-browser SelfieSeg ONNX background removal, studio colors, Name+Date strip, and 4×6 / 5×7 / A4 passport sheets.'
  },
  {
    id: 'photo-sign',
    section: 'ID Card & Print',
    title: 'Photo & Sign Resizer',
    subtitle: 'Exact pixel/DPI/KB presets for SSC, UPSC, PAN, and exam portals',
    icon: '📐',
    status: 'live',
    description: 'One-click dimension, JFIF DPI header, Min-Max KB target compression, and signature paper cleanup.'
  },
  {
    id: 'resume-maker',
    section: 'Career & Resume',
    title: 'Resume & CV Manager',
    subtitle: 'ATS Resume Builder, Indian Biodata Templates, Photo, Draft Auto-Save & A4 Print',
    icon: '📄',
    status: 'live',
    description: 'Separate Career & Resume workspace with ATS score checker, 7+ online styles, and custom saved library.'
  },
  {
    id: 'govt-jobs',
    section: 'Career & Resume',
    title: 'Indian Govt & Job Alerts',
    subtitle: 'Search live Indian govt vacancies, recruitment forms, eligibility & photo/sign specs',
    icon: '🇮🇳',
    status: 'live',
    description: 'Live Indian Govt & private job finder, official portal directory, photo/sign rules & active cafe form board.'
  },
  {
    id: 'qr-studio',
    section: 'Cafe Utilities',
    title: 'QR Code Studio',
    subtitle: 'Offline UPI payment standees, Wi-Fi login cards, URLs & vCard QR sheets',
    icon: '📱',
    status: 'live',
    description: 'Printable shop UPI counter standees, Wi-Fi cards, website QRs, and 4-up A4 sticker sheets.'
  },
  {
    id: 'bill-invoice',
    section: 'Cafe Utilities',
    title: 'Cafe Bill & Invoice',
    subtitle: 'GST & Non-GST billing software with permanent shop branding and UPI QR',
    icon: '🧾',
    status: 'live',
    description: '1-click shop rate card, GST/Non-GST A4/A5 bills, auto-increment invoice numbers & bill history.'
  },
  {
    id: 'reports',
    section: 'Cafe Utilities',
    title: 'Customers & Reports',
    subtitle: 'Customer directory, Khata ledger, Day-wise & Monthly printable collection reports',
    icon: '📊',
    status: 'live',
    description: 'Printable A4 Day-wise & Monthly collection reports, Cash drawer tally, Bank UPI totals & customer Khata.'
  },
  {
    id: 'customers',
    section: 'Cafe Utilities',
    title: 'Customer Details',
    subtitle: 'Full customer profiles, mobile, address, GSTIN, opening due & instant bill launcher',
    icon: '👥',
    status: 'live',
    description: 'Manage complete customer details panel, transaction history, opening balances & WhatsApp reminders.'
  },
  {
    id: 'accounts',
    section: 'Cafe Utilities',
    title: 'Accounts Panel',
    subtitle: 'Accounts overview, Cash/Bank UPI totals, GST, Invoice setup, Stamp PNG & Sign PNG',
    icon: '🏦',
    status: 'live',
    description: 'Unified accounts panel for Bank/UPI accounts, GST settings, invoice numbering & Stamp/Signature PNG.'
  },
  {
    id: 'settings',
    section: 'System',
    hiddenInNav: true,
    title: 'All Software Settings',
    subtitle: 'Manage Theme, Transitions, Shop Branding, GST Billing, UPI QR & Rate Card',
    icon: '⚙️',
    status: 'live',
    description: 'Configure appearance, shop identity, tax defaults & printable service rates permanently.'
  }
];

export function createRouter({ onRoute }) {
  const handlers = new Map();
  let currentId = 'home';

  function register(id, handler) {
    handlers.set(id, handler);
  }

  function navigate(id) {
    const tool = TOOLS_CATALOG.find((t) => t.id === id) || TOOLS_CATALOG[0];
    currentId = tool.id;
    onRoute(tool, handlers.get(tool.id) || null);
  }

  function getCurrentId() {
    return currentId;
  }

  return { register, navigate, getCurrentId };
}

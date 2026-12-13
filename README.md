# CSC Desk Pro v1.2.0

**Powered by [Intellectual Technology](https://intellectualtechnology.in)** · Support & Licensing: **M. 9803721979**  
All-in-one privacy-first **Cyber Cafe, Common Service Centre (CSC), Document Studio & Billing Software** for Windows and Web.

---

## Core Modules

### Workspace & AI Document Tools
- **Auto Crop & PDF (`src/tools/auto-crop.js`)**: DocCornerNet ML corner detection, 4-point perspective deskew, CamScan image filters, front/back ID pairing, zoom controls, direct print & A4 PDF generation.
- **Merge & Split PDF (`src/tools/merge-pdf.js`)**: Reorder, rotate, split ranges, and merge PDFs/images locally.
- **Compress PDF / Image (`src/tools/compress.js`)**: Exact target-KB compression (20 KB / 50 KB / 200 KB / 500 KB) for government portals.
- **PDF Editor & E-Sign (`src/tools/pdf-editor.js`)**: Inline text editing, undo/redo, whiteout boxes, stamps, and handwritten signatures.

### ID Card, Passport & Exam Print Studio
- **Auto ID Card & PVC (`src/tools/id-card.js`)**: CR-80 Aadhaar/PAN/Voter layouts, e-Card PDF splitter, 4-up / 10-up duplex print sheets.
- **Photo Print & Bg Remove (`src/tools/photo-print.js`)**: Offline SelfieSeg & UltraFace ONNX portrait extraction, studio backgrounds, Name+DOB strip, and 4×6 / 5×7 / A4 passport sheets.
- **Photo & Sign Resizer (`src/tools/photo-sign.js`)**: Portal presets (SSC, UPSC, IBPS, PAN) with DPI JFIF headers and signature cleanup.

### Career & Resume (`src/tools/resume-maker.js`, `src/tools/govt-jobs.js`)
- **Resume & CV Manager**: Live ATS completeness meter, auto-saved draft, 7+ ATS & Indian Biodata templates, custom template library, photo toggle, and A4 PDF/print.
- **Indian Govt & Job Alerts**: Auto daily sync of live Indian recruitment openings (`Title`, `Organization`, `Vacancies`, `Last Date`, `Official Apply Website`), verified official govt portal directory, and pinned counter form board.

### Cafe Utilities, Accounts & CRM
- **QR Code Studio (`src/tools/qr-studio.js`)**: Offline UPI payment standees, Wi-Fi login cards, URLs & vCard 4-up print sheets.
- **Cafe Bill & Invoice (`src/tools/bill-invoice.js`)**: Itemized GST/Non-GST A4/A5 bills, Quick Cash/UPI/Due collections (without service items), UPI Bank/Account tracking, auto-rendered Stamp PNG & Signature PNG, WhatsApp share, and CSV export.
- **Global Floating `Cash · UPI · Due` Popup (`src/core/quick-ledger-popup.js`)**: Always available on every page without losing workspace state, with historical customer typeahead autocomplete.
- **Customer Details (`src/tools/customers.js`)**, **Accounts Panel (`src/tools/accounts.js`)**, **Customers & Reports (`src/tools/reports.js`)** (Day-Wise Cash Drawer Tally, Monthly Report, Party Khata Statements), and **All Software Settings (`src/tools/settings.js`)**.

---

## Building the Windows Desktop Package

1. Generate or place your vendor RSA-2048 private key at `desktop/vendor-tools/vendor_private.xml` *(kept strictly gitignored and never pushed to GitHub)*.
2. Run on Windows PowerShell:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\desktop\build-desktop.ps1
   ```
3. Compiled binaries (`CyberCafeStudioSetup.exe`, `CyberCafeStudio.exe`, `Uninstall.exe`, `CyberCafeKeygen.exe`, SHA-256 checksums, and release notes) are output under `desktop/dist/`, `desktop/stage_payload/`, and `desktop/vendor-tools/`.

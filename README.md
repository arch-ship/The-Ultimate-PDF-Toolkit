# LocalPDF Studio Pro — Modular Zero-Backend Suite

A **100% client-side, privacy-first** document & media studio designed for instant zero-config deployment on **Vercel**.

## Architecture (Non-Monolithic ES Modules)
```text
localpdf-studio-pro/
├── index.html               # App shell, navigation hub, studio views & modals
├── vercel.json              # Vercel headers (COOP/COEP for FFmpeg.wasm multithreading)
├── manifest.json            # Installable PWA manifest
├── sw.js                    # Service Worker for offline shell caching
├── assets/
│   └── icon.svg             # Vector app icon
├── css/
│   └── styles.css           # Glassmorphic theme, sliders, animations & slide-over drawer
└── js/
    ├── app.js               # Studio router, lazy module loader & PWA boot
    ├── state.js             # Shared non-destructive workspace state store
    ├── utils.js             # Toasts, progress overlay, sanitizers & CDN lazy loader
    ├── pdf-core.js          # PDF ingestion, lazy IntersectionObserver grid & bulk actions
    ├── pdf-split-merge.js   # Smart Split slider, Excel auto-naming, Merge, Watermark, Flatten & bake
    ├── pdf-editor.js        # Interactive Page Editor (text, signature pad, whiteout, redact, pen, stamps)
    ├── pdf-tools.js         # Image ↔ PDF, PDF Compressor presets, Watermarks, Flatten & Metadata
    ├── recipes.js           # Chained Workflow Recipes (saved in localStorage)
    ├── audio-studio.js      # Web Audio API studio (waveform, trim, fade, gain, WAV export)
    ├── video-studio.js      # Lazy-loaded FFmpeg.wasm studio (compress, trim, MP3, GIF, mute)
    └── docs-studio.js       # Lazy-loaded DOCX/PPTX tools (extract text, XML find/replace, deck builder)
```

## Deploy to Vercel (Free, Zero Build Step)
1. Unzip this folder and push it to a GitHub repo (or run `npx vercel` inside the folder).
2. In Vercel, choose **Other** / **Static Site** with **no build command** and output directory `.`
3. Deploy — `vercel.json` automatically configures the `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` headers required for **FFmpeg.wasm** in the Video Studio.

## Future Add-Ons (Reserved for Phase 2)
The modular structure is ready to plug in:
1. **Bulk Certificate Generator** (template PDF + Excel mail-merge with drag-and-drop fields & smart filenames).
2. **Canva & Figma Link Importer** (via OAuth / Vercel serverless route `/api/figma`).
3. **Direct Google Drive Folder Upload** (via Google Identity Services OAuth + Drive API v3).

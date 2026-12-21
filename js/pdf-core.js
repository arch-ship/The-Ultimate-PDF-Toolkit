import { state, FILE_BADGE_COLORS, nextUid } from './state.js';
import { showToast, showProgress, updateProgress, hideProgress, yieldToMain, sanitizeFilePrefix } from './utils.js';

const PDFJS_VERSION = '3.11.174';
const THUMBNAIL_SCALE = 0.4;
const MAX_CONCURRENT_RENDERS = 3;

let activeRenders = 0;
const renderQueue = [];
const queuedPageIds = new Set();
let thumbObserver = null;

// Callbacks wired by app.js to break circular imports
let onWorkspaceChangedCb = () => {};
let onEditPageCb = () => {};
let onClearSplitResultsCb = () => {};

export function configurePdfCore({ onWorkspaceChanged, onEditPage, onClearSplitResults }) {
  if (onWorkspaceChanged) onWorkspaceChangedCb = onWorkspaceChanged;
  if (onEditPage) onEditPageCb = onEditPage;
  if (onClearSplitResults) onClearSplitResultsCb = onClearSplitResults;

  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;
  }
  initObserver();
}

function initObserver() {
  if (thumbObserver) thumbObserver.disconnect();
  thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const pageId = entry.target.dataset.pageId;
        if (!pageId) continue;
        const pageObj = state.pages.find((p) => p.id === pageId);
        if (pageObj && !pageObj.rendered && !queuedPageIds.has(pageId)) {
          queuedPageIds.add(pageId);
          renderQueue.push({ pageId, cardEl: entry.target });
          pumpRenderQueue();
        }
      }
    },
    { rootMargin: '220px 0px', threshold: 0.01 }
  );
}

function pumpRenderQueue() {
  while (activeRenders < MAX_CONCURRENT_RENDERS && renderQueue.length > 0) {
    const job = renderQueue.shift();
    activeRenders++;
    renderThumbnailForPage(job.pageId, job.cardEl)
      .catch(() => {})
      .finally(() => {
        activeRenders--;
        queuedPageIds.delete(job.pageId);
        pumpRenderQueue();
      });
  }
}

async function renderThumbnailForPage(pageId, cardEl) {
  const pageObj = state.pages.find((p) => p.id === pageId);
  if (!pageObj || pageObj.rendered) return;

  const canvas = cardEl.querySelector('canvas[data-thumb-canvas]');
  const spinner = cardEl.querySelector('[data-thumb-spinner]');
  if (!canvas) return;

  if (pageObj.blankPage) {
    canvas.width = Math.round(pageObj.blankPage.width * THUMBNAIL_SCALE);
    canvas.height = Math.round(pageObj.blankPage.height * THUMBNAIL_SCALE);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    pageObj.rendered = true;
    canvas.classList.remove('opacity-0');
    if (spinner) spinner.classList.add('hidden');
    if (thumbObserver) thumbObserver.unobserve(cardEl);
    return;
  }

  const source = state.sourceFiles.get(pageObj.fileId);
  if (!source || !source.pdfJsDoc) return;

  try {
    const pdfPage = await source.pdfJsDoc.getPage(pageObj.originalPageIndex + 1);
    const viewport = pdfPage.getViewport({ scale: THUMBNAIL_SCALE });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    pdfPage.cleanup();

    pageObj.rendered = true;
    canvas.classList.remove('opacity-0');
    if (spinner) spinner.classList.add('hidden');
    if (thumbObserver) thumbObserver.unobserve(cardEl);
  } catch (err) {
    if (spinner) {
      spinner.innerHTML = '<span class="text-xs text-rose-500 font-semibold">Preview error</span>';
    }
  }
}

export function getThumbTransform(rotation) {
  const norm = ((rotation % 360) + 360) % 360;
  return (norm === 90 || norm === 270) ? `rotate(${norm}deg) scale(0.74)` : `rotate(${norm}deg)`;
}

export async function handlePdfFiles(fileList) {
  if (!fileList || fileList.length === 0) return;
  if (!window.pdfjsLib || !window.PDFLib) {
    showToast('PDF libraries are still loading. Please check your connection and retry.', 'error');
    return;
  }

  const files = Array.from(fileList);
  let addedFilesCount = 0;
  let addedPagesCount = 0;

  showProgress('Loading PDF files...', 5, `Reading ${files.length} file${files.length > 1 ? 's' : ''} locally...`);

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    updateProgress(`Loading "${file.name}" (${i + 1}/${files.length})...`, Math.round(((i + 0.5) / files.length) * 90));
    await yieldToMain();

    const isPdfExt = /\.pdf$/i.test(file.name);
    const isPdfMime = file.type === 'application/pdf';
    if (!isPdfExt && !isPdfMime) {
      showToast(`Skipped "${file.name}": only PDF files are supported.`, 'error');
      continue;
    }

    try {
      const arrayBuffer = await file.arrayBuffer();
      if (!arrayBuffer || arrayBuffer.byteLength === 0) {
        showToast(`"${file.name}" is empty.`, 'error');
        continue;
      }

      const headerBytes = new Uint8Array(arrayBuffer, 0, Math.min(1024, arrayBuffer.byteLength));
      const headerStr = String.fromCharCode(...headerBytes);
      if (!headerStr.includes('%PDF-')) {
        showToast(`"${file.name}" is not a valid PDF file.`, 'error');
        continue;
      }

      try {
        await window.PDFLib.PDFDocument.load(arrayBuffer, { ignoreEncryption: false });
      } catch (libErr) {
        const msg = String(libErr?.message || libErr).toLowerCase();
        showToast(
          msg.includes('encrypt') || msg.includes('password')
            ? `"${file.name}" is password-protected or encrypted.`
            : `"${file.name}" appears corrupted or unsupported.`,
          'error',
          5500
        );
        continue;
      }

      let pdfJsDoc;
      try {
        pdfJsDoc = await window.pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
      } catch (pdfJsErr) {
        showToast(
          pdfJsErr?.name === 'PasswordException'
            ? `"${file.name}" requires a password.`
            : `Could not render "${file.name}".`,
          'error',
          5000
        );
        continue;
      }

      const numPages = pdfJsDoc.numPages;
      if (!numPages || numPages < 1) {
        pdfJsDoc.destroy();
        showToast(`"${file.name}" contains no pages.`, 'warning');
        continue;
      }

      const fileId = nextUid('file');
      const colorClass = FILE_BADGE_COLORS[state.sourceFiles.size % FILE_BADGE_COLORS.length];
      state.sourceFiles.set(fileId, { id: fileId, name: file.name, arrayBuffer, pdfJsDoc, colorClass });

      if (!state.prefixTouchedByUser && state.pages.length === 0) {
        state.filePrefix = sanitizeFilePrefix(file.name);
        const prefixInput = document.getElementById('input-file-prefix');
        if (prefixInput) prefixInput.value = state.filePrefix;
      }

      for (let p = 0; p < numPages; p++) {
        state.pages.push({
          id: nextUid('page'),
          fileId,
          originalPageIndex: p,
          rotation: 0,
          selected: false,
          rendered: false,
          annotations: [],
        });
      }

      addedFilesCount++;
      addedPagesCount += numPages;
    } catch {
      showToast(`Failed to read "${file.name}".`, 'error');
    }
  }

  hideProgress();
  if (addedFilesCount > 0) {
    onClearSplitResultsCb();
    renderWorkspace();
    showToast(`Added ${addedFilesCount} file${addedFilesCount > 1 ? 's' : ''} (${addedPagesCount} pages).`, 'success');
  }
}

export async function loadSamplePdf() {
  if (!window.PDFLib || !window.pdfjsLib) {
    showToast('PDF libraries are still loading.', 'warning');
    return;
  }
  try {
    showProgress('Creating sample 6-page PDF...', 35, 'Generating vector pages locally...');
    const doc = await window.PDFLib.PDFDocument.create();
    const fontBold = await doc.embedFont(window.PDFLib.StandardFonts.HelveticaBold);
    const fontReg = await doc.embedFont(window.PDFLib.StandardFonts.Helvetica);

    const accents = [
      window.PDFLib.rgb(0.31, 0.27, 0.90),
      window.PDFLib.rgb(0.06, 0.62, 0.45),
      window.PDFLib.rgb(0.85, 0.47, 0.02),
      window.PDFLib.rgb(0.88, 0.11, 0.28),
      window.PDFLib.rgb(0.01, 0.52, 0.78),
      window.PDFLib.rgb(0.49, 0.23, 0.93),
    ];
    const titles = [
      'Project Overview', 'Architecture Notes', 'Quarterly Metrics',
      'Design Guidelines', 'Release Checklist', 'Appendix & Summary'
    ];

    for (let i = 0; i < 6; i++) {
      const page = doc.addPage([595, 842]);
      const accent = accents[i];
      page.drawRectangle({ x: 0, y: 740, width: 595, height: 102, color: accent });
      page.drawText(`Sample Document — Section ${i + 1}`, { x: 48, y: 786, size: 22, font: fontBold, color: window.PDFLib.rgb(1, 1, 1) });
      page.drawText(titles[i], { x: 48, y: 758, size: 13, font: fontReg, color: window.PDFLib.rgb(0.92, 0.94, 1) });
      page.drawText(`Page ${i + 1}`, { x: 48, y: 675, size: 18, font: fontBold, color: window.PDFLib.rgb(0.12, 0.16, 0.24) });
      page.drawText('Click "Edit" on this card to add text, signatures, highlights, or whiteout.', {
        x: 48, y: 645, size: 12, font: fontReg, color: window.PDFLib.rgb(0.35, 0.4, 0.48)
      });
      page.drawRectangle({
        x: 48, y: 420, width: 499, height: 180,
        color: window.PDFLib.rgb(0.96, 0.97, 0.99),
        borderColor: accent, borderWidth: 1.5
      });
      page.drawText(`0${i + 1}`, { x: 245, y: 485, size: 78, font: fontBold, color: accent });
    }

    const pdfBytes = await doc.save();
    const sampleFile = new File([pdfBytes], 'Brochure_Sample.pdf', { type: 'application/pdf' });
    hideProgress();
    await handlePdfFiles([sampleFile]);
  } catch {
    hideProgress();
    showToast('Could not generate sample PDF.', 'error');
  }
}

export function insertBlankPage(width = 595.28, height = 841.89) {
  state.pages.push({
    id: nextUid('blank'),
    fileId: null,
    originalPageIndex: -1,
    rotation: 0,
    selected: false,
    rendered: false,
    blankPage: { width, height },
    annotations: [],
  });
  onClearSplitResultsCb();
  renderWorkspace();
  showToast('Inserted a blank A4 page at the end.', 'success', 2500);
}

export function reversePageOrder() {
  if (state.pages.length < 2) return;
  state.pages.reverse();
  onClearSplitResultsCb();
  renderWorkspace();
  showToast('Reversed page order.', 'info', 2500);
}

export function pruneUnusedSourceFiles() {
  const usedIds = new Set(state.pages.map((p) => p.fileId).filter(Boolean));
  for (const [fileId, source] of state.sourceFiles.entries()) {
    if (!usedIds.has(fileId)) {
      source.pdfJsDoc?.destroy?.();
      state.sourceFiles.delete(fileId);
    }
  }
}

export function clearWorkspaceMemory() {
  renderQueue.length = 0;
  queuedPageIds.clear();
  for (const source of state.sourceFiles.values()) {
    source.pdfJsDoc?.destroy?.();
  }
  state.sourceFiles.clear();
  state.pages = [];
  state.prefixTouchedByUser = false;
  state.filePrefix = 'Document';
  const prefixEl = document.getElementById('input-file-prefix');
  if (prefixEl) prefixEl.value = 'Document';
  onClearSplitResultsCb();
  renderWorkspace();
}

export function renderWorkspace() {
  pruneUnusedSourceFiles();
  const hasPages = state.pages.length > 0;

  document.getElementById('empty-state')?.classList.toggle('hidden', hasPages);
  document.getElementById('workspace-view')?.classList.toggle('hidden', !hasPages);

  const headerControls = document.getElementById('header-workspace-controls');
  if (headerControls) {
    headerControls.classList.toggle('hidden', !hasPages);
    headerControls.classList.toggle('flex', hasPages);
  }

  document.getElementById('mobile-sticky-bar')?.classList.toggle('hidden', !hasPages || state.activeStudio !== 'pdf');

  const grid = document.getElementById('pages-grid');
  if (!grid) return;

  if (!hasPages) {
    renderQueue.length = 0;
    queuedPageIds.clear();
    grid.innerHTML = '';
    onWorkspaceChangedCb();
    return;
  }

  const statFiles = document.getElementById('stat-files');
  const statPages = document.getElementById('stat-pages');
  if (statFiles) statFiles.textContent = `${state.sourceFiles.size} ${state.sourceFiles.size === 1 ? 'file' : 'files'}`;
  if (statPages) statPages.textContent = `${state.pages.length} ${state.pages.length === 1 ? 'page' : 'pages'}`;

  const pills = document.getElementById('source-files-pills');
  if (pills) {
    pills.innerHTML = '';
    for (const source of state.sourceFiles.values()) {
      const pill = document.createElement('span');
      pill.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 border border-slate-200/80 text-slate-700 text-xs font-semibold max-w-[170px]';
      pill.title = source.name;
      pill.innerHTML = `<span class="w-2 h-2 rounded-full shrink-0 ${source.colorClass}"></span><span class="truncate"></span>`;
      pill.querySelector('span.truncate').textContent = source.name;
      pills.appendChild(pill);
    }
  }

  const existingCardMap = new Map();
  for (const child of Array.from(grid.children)) {
    existingCardMap.set(child.dataset.pageId, child);
  }

  const fragment = document.createDocumentFragment();
  const activeIds = new Set();

  state.pages.forEach((pageObj, index) => {
    activeIds.add(pageObj.id);
    let card = existingCardMap.get(pageObj.id);
    if (!card) {
      card = createPageCardElement(pageObj);
      if (thumbObserver && !pageObj.rendered) thumbObserver.observe(card);
    }
    updatePageCardElement(card, pageObj, index, state.pages.length);
    fragment.appendChild(card);
  });

  for (const [oldId, oldEl] of existingCardMap.entries()) {
    if (!activeIds.has(oldId) && thumbObserver) thumbObserver.unobserve(oldEl);
  }

  grid.innerHTML = '';
  grid.appendChild(fragment);

  updateSelectionUI();
  onWorkspaceChangedCb();
}

function createPageCardElement(pageObj) {
  const source = pageObj.fileId ? state.sourceFiles.get(pageObj.fileId) : null;
  const colorClass = source ? source.colorClass : 'bg-slate-400';
  const sourceName = pageObj.blankPage ? 'Blank A4' : (source ? source.name : 'PDF');

  const card = document.createElement('article');
  card.dataset.pageId = pageObj.id;
  card.className = 'page-card bg-white/95 rounded-2xl border-2 border-slate-200/85 shadow-sm overflow-hidden flex flex-col';

  card.innerHTML = `
    <div class="flex items-center justify-between gap-1 px-2 py-1 border-b border-slate-100 bg-slate-50/70">
      <label class="touch-target flex items-center gap-1.5 pl-1 pr-2 cursor-pointer select-none">
        <input type="checkbox" data-action="toggle-select" class="w-5 h-5 rounded-md border-slate-300 text-brand-600 focus:ring-brand-500 cursor-pointer" />
        <span data-page-num class="text-xs font-extrabold text-slate-800 tabular-nums">#1</span>
      </label>
      <div class="flex items-center gap-1.5 min-w-0 pr-1.5">
        <span data-annot-badge class="hidden px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">Edited</span>
        <span class="w-2 h-2 rounded-full shrink-0 ${colorClass}"></span>
        <span data-source-name class="text-[11px] font-medium text-slate-500 truncate max-w-[78px] sm:max-w-[100px]"></span>
      </div>
    </div>

    <div data-action="toggle-select-stage" class="thumb-stage relative aspect-[3/4] w-full flex items-center justify-center overflow-hidden p-2.5 cursor-pointer group">
      <div data-thumb-spinner class="absolute inset-3 rounded-xl shimmer-bg flex items-center justify-center">
        <span class="px-2 py-1 rounded-lg bg-white/85 text-[11px] font-semibold text-slate-500">Rendering...</span>
      </div>
      <canvas data-thumb-canvas class="thumb-canvas opacity-0 max-w-full max-h-full shadow-md rounded-sm bg-white"></canvas>
      <span data-rotation-badge class="hidden absolute bottom-2 right-2 px-2 py-0.5 rounded-lg bg-slate-900/80 text-white text-[10px] font-bold tabular-nums"></span>
      <button type="button" data-action="edit-page" title="Edit Page Annotations"
              class="btn-tactile absolute top-2 right-2 px-2.5 py-1.5 rounded-lg bg-slate-900/80 hover:bg-brand-600 text-white text-[11px] font-bold opacity-95 sm:opacity-0 sm:group-hover:opacity-100 transition-all shadow-md">
        Edit
      </button>
    </div>

    <div class="grid grid-cols-5 border-t border-slate-100 divide-x divide-slate-100 bg-white">
      <button type="button" data-action="move-left" title="Move Left" aria-label="Move page left"
              class="btn-tactile touch-target flex items-center justify-center text-slate-600 hover:bg-brand-50/60 hover:text-brand-600 disabled:opacity-30 disabled:pointer-events-none">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" /></svg>
      </button>
      <button type="button" data-action="rotate" title="Rotate 90° CW" aria-label="Rotate 90 degrees clockwise"
              class="btn-tactile touch-target flex items-center justify-center text-slate-600 hover:bg-brand-50/60 hover:text-brand-600">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
      </button>
      <button type="button" data-action="edit-page" title="Annotate / Edit Page" aria-label="Edit page annotations"
              class="btn-tactile touch-target flex items-center justify-center text-brand-600 hover:bg-brand-50">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
      </button>
      <button type="button" data-action="move-right" title="Move Right" aria-label="Move page right"
              class="btn-tactile touch-target flex items-center justify-center text-slate-600 hover:bg-brand-50/60 hover:text-brand-600 disabled:opacity-30 disabled:pointer-events-none">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" /></svg>
      </button>
      <button type="button" data-action="delete" title="Delete Page" aria-label="Delete page"
              class="btn-tactile touch-target flex items-center justify-center text-slate-500 hover:bg-rose-50 hover:text-rose-600">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
      </button>
    </div>
  `;

  card.querySelector('[data-source-name]').textContent = sourceName;
  return card;
}

export function updatePageCardElement(card, pageObj, index, totalPages) {
  card.querySelector('input[data-action="toggle-select"]').checked = pageObj.selected;
  card.querySelector('[data-page-num]').textContent = `#${index + 1}`;
  card.querySelector('canvas[data-thumb-canvas]').style.transform = getThumbTransform(pageObj.rotation);

  const rotBadge = card.querySelector('[data-rotation-badge]');
  if (pageObj.rotation !== 0) {
    rotBadge.textContent = `${pageObj.rotation}°`;
    rotBadge.classList.remove('hidden');
  } else {
    rotBadge.classList.add('hidden');
  }

  const annotBadge = card.querySelector('[data-annot-badge]');
  const hasAnnots = pageObj.annotations && pageObj.annotations.length > 0;
  annotBadge.classList.toggle('hidden', !hasAnnots);

  card.querySelector('button[data-action="move-left"]').disabled = index === 0;
  card.querySelector('button[data-action="move-right"]').disabled = index === totalPages - 1;

  card.classList.toggle('border-brand-500', pageObj.selected);
  card.classList.toggle('ring-2', pageObj.selected);
  card.classList.toggle('ring-brand-200', pageObj.selected);
  card.classList.toggle('border-slate-200/85', !pageObj.selected);
}

export function updateSelectionUI() {
  const selectedCount = state.pages.filter((p) => p.selected).length;
  const badge = document.getElementById('selection-count-badge');
  const delBtn = document.getElementById('btn-delete-selected');
  if (badge) {
    badge.textContent = `${selectedCount} selected`;
    badge.classList.toggle('bg-brand-100', selectedCount > 0);
    badge.classList.toggle('text-brand-800', selectedCount > 0);
    badge.classList.toggle('bg-slate-100', selectedCount === 0);
    badge.classList.toggle('text-slate-700', selectedCount === 0);
  }
  if (delBtn) delBtn.disabled = selectedCount === 0;
}

export function bindGridDelegation() {
  const grid = document.getElementById('pages-grid');
  if (!grid) return;

  grid.addEventListener('click', (e) => {
    const card = e.target.closest('article[data-page-id]');
    if (!card) return;
    const pageId = card.dataset.pageId;
    const idx = state.pages.findIndex((p) => p.id === pageId);
    if (idx === -1) return;

    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'toggle-select') return;
    if (action === 'edit-page') {
      e.stopPropagation();
      onEditPageCb(pageId);
      return;
    }
    if (action === 'toggle-select-stage') {
      state.pages[idx].selected = !state.pages[idx].selected;
      updatePageCardElement(card, state.pages[idx], idx, state.pages.length);
      updateSelectionUI();
      onWorkspaceChangedCb();
      return;
    }
    if (action === 'rotate') {
      state.pages[idx].rotation = (state.pages[idx].rotation + 90) % 360;
      updatePageCardElement(card, state.pages[idx], idx, state.pages.length);
      onClearSplitResultsCb();
      return;
    }
    if (action === 'move-left' && idx > 0) {
      [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
      onClearSplitResultsCb();
      renderWorkspace();
      return;
    }
    if (action === 'move-right' && idx < state.pages.length - 1) {
      [state.pages[idx + 1], state.pages[idx]] = [state.pages[idx], state.pages[idx + 1]];
      onClearSplitResultsCb();
      renderWorkspace();
      return;
    }
    if (action === 'delete') {
      state.pages.splice(idx, 1);
      onClearSplitResultsCb();
      renderWorkspace();
      showToast('Page removed from workspace.', 'info', 2500);
    }
  });

  grid.addEventListener('change', (e) => {
    if (!e.target.matches('input[data-action="toggle-select"]')) return;
    const card = e.target.closest('article[data-page-id]');
    if (!card) return;
    const idx = state.pages.findIndex((p) => p.id === card.dataset.pageId);
    if (idx === -1) return;
    state.pages[idx].selected = e.target.checked;
    updatePageCardElement(card, state.pages[idx], idx, state.pages.length);
    updateSelectionUI();
    onWorkspaceChangedCb();
  });
}

import { state } from './state.js';
import { showToast } from './utils.js';
import {
  configurePdfCore, handlePdfFiles, loadSamplePdf, renderWorkspace,
  clearWorkspaceMemory, bindGridDelegation, insertBlankPage, reversePageOrder
} from './pdf-core.js';
import {
  updateSplitPreviews, clearLastSplitResults, exportMergedPdf, runSmartSplit,
  handleExcelFile, extractNamesFromExcel, clearExcelData
} from './pdf-split-merge.js';
import { initPdfToolsStudio } from './pdf-tools.js';
import { initPdfEditor, openPageEditor } from './pdf-editor.js';
import { initRecipesStudio } from './recipes.js';
import { initAudioStudio } from './audio-studio.js';
import { initVideoStudio } from './video-studio.js';
import { initDocsStudio } from './docs-studio.js';

// Register Service Worker for offline PWA support
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Configure core PDF callbacks
configurePdfCore({
  onWorkspaceChanged: updateSplitPreviews,
  onEditPage: openPageEditor,
  onClearSplitResults: clearLastSplitResults,
});

// Initialize studios
bindGridDelegation();
initPdfEditor();
initPdfToolsStudio();
initRecipesStudio();

// Studio Tab Router (lazy-initializes Audio, Video, Docs studios on first open)
const studioInited = { audio: false, video: false, docs: false };
function switchStudio(name) {
  state.activeStudio = name;
  document.querySelectorAll('[data-studio-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.studioTab === name);
  });
  document.querySelectorAll('.studio-view').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `studio-${name}`);
  });
  document.getElementById('mobile-sticky-bar')?.classList.toggle('hidden', name !== 'pdf' || state.pages.length === 0);

  if (name === 'audio' && !studioInited.audio) { initAudioStudio(); studioInited.audio = true; }
  if (name === 'video' && !studioInited.video) { initVideoStudio(); studioInited.video = true; }
  if (name === 'docs' && !studioInited.docs) { initDocsStudio(); studioInited.docs = true; }
}

document.querySelectorAll('[data-studio-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchStudio(btn.dataset.studioTab));
});

// File picker wiring
const fileInput = document.getElementById('pdf-file-input');
const triggerFilePicker = () => { fileInput.value = ''; fileInput.click(); };
fileInput?.addEventListener('change', (e) => {
  if (e.target.files?.length) handlePdfFiles(e.target.files);
});

document.getElementById('btn-select-files')?.addEventListener('click', (e) => { e.stopPropagation(); triggerFilePicker(); });
document.getElementById('btn-load-sample')?.addEventListener('click', (e) => { e.stopPropagation(); loadSamplePdf(); });
document.getElementById('dropzone')?.addEventListener('click', triggerFilePicker);
document.getElementById('btn-header-add')?.addEventListener('click', triggerFilePicker);
document.getElementById('btn-sidebar-add')?.addEventListener('click', triggerFilePicker);

function bindDropTarget(el) {
  if (!el) return;
  ['dragenter', 'dragover'].forEach((evt) => {
    el.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('dropzone-active'); });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    el.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); el.classList.remove('dropzone-active'); });
  });
  el.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) handlePdfFiles(e.dataTransfer.files);
  });
}
bindDropTarget(document.getElementById('dropzone'));
bindDropTarget(document.getElementById('workspace-drop-strip'));
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// Bulk toolbar actions
document.getElementById('btn-select-all')?.addEventListener('click', () => { state.pages.forEach((p) => { p.selected = true; }); renderWorkspace(); });
document.getElementById('btn-deselect-all')?.addEventListener('click', () => { state.pages.forEach((p) => { p.selected = false; }); renderWorkspace(); });
document.getElementById('btn-invert-selection')?.addEventListener('click', () => { state.pages.forEach((p) => { p.selected = !p.selected; }); renderWorkspace(); });
document.getElementById('btn-delete-selected')?.addEventListener('click', () => {
  const count = state.pages.filter((p) => p.selected).length;
  if (!count) return;
  state.pages = state.pages.filter((p) => !p.selected);
  clearLastSplitResults();
  renderWorkspace();
  showToast(`Deleted ${count} selected page(s).`, 'info');
});
document.getElementById('btn-insert-blank')?.addEventListener('click', () => insertBlankPage());
document.getElementById('btn-reverse-pages')?.addEventListener('click', reversePageOrder);

// Smart Split tabs & slider
function setSplitMode(mode) {
  state.splitMode = mode;
  const isInt = mode === 'interval';
  const tInt = document.getElementById('tab-split-interval');
  const tExt = document.getElementById('tab-split-extract');
  tInt?.classList.toggle('bg-white', isInt);
  tInt?.classList.toggle('text-brand-700', isInt);
  tInt?.classList.toggle('shadow-sm', isInt);
  tInt?.classList.toggle('text-slate-600', !isInt);
  tExt?.classList.toggle('bg-white', !isInt);
  tExt?.classList.toggle('text-brand-700', !isInt);
  tExt?.classList.toggle('shadow-sm', !isInt);
  tExt?.classList.toggle('text-slate-600', isInt);
  document.getElementById('panel-split-interval')?.classList.toggle('hidden', !isInt);
  document.getElementById('panel-split-extract')?.classList.toggle('hidden', isInt);
  updateSplitPreviews();
}

document.getElementById('tab-split-interval')?.addEventListener('click', () => setSplitMode('interval'));
document.getElementById('tab-split-extract')?.addEventListener('click', () => setSplitMode('extract'));

const intInput = document.getElementById('input-split-interval');
document.getElementById('slider-split-interval')?.addEventListener('input', (e) => {
  if (intInput) intInput.value = e.target.value;
  updateSplitPreviews();
});
intInput?.addEventListener('input', updateSplitPreviews);
document.getElementById('btn-interval-dec')?.addEventListener('click', () => {
  const cur = parseInt(intInput.value, 10) || 2;
  intInput.value = String(Math.max(1, cur - 1));
  updateSplitPreviews();
});
document.getElementById('btn-interval-inc')?.addEventListener('click', () => {
  const cur = parseInt(intInput.value, 10) || 1;
  intInput.value = String(Math.min(Math.max(1, state.pages.length), cur + 1));
  updateSplitPreviews();
});

document.querySelectorAll('input[name="extract-mode"]').forEach((r) => {
  r.addEventListener('change', (e) => { state.extractMode = e.target.value; updateSplitPreviews(); });
});

document.getElementById('input-file-prefix')?.addEventListener('input', () => {
  state.prefixTouchedByUser = true;
  updateSplitPreviews();
});

// Excel auto-naming
const excelInput = document.getElementById('excel-file-input');
document.getElementById('btn-upload-excel')?.addEventListener('click', () => { excelInput.value = ''; excelInput.click(); });
excelInput?.addEventListener('change', (e) => { if (e.target.files?.[0]) handleExcelFile(e.target.files[0]); });
document.getElementById('btn-clear-excel')?.addEventListener('click', () => clearExcelData(false));
document.getElementById('select-excel-sheet')?.addEventListener('change', (e) => { state.excelSheetName = e.target.value; extractNamesFromExcel(); });
document.getElementById('input-excel-col')?.addEventListener('input', extractNamesFromExcel);
document.getElementById('input-excel-row')?.addEventListener('input', extractNamesFromExcel);

// Page numbering
document.getElementById('toggle-page-numbers')?.addEventListener('change', (e) => {
  state.addPageNumbers = e.target.checked;
  document.getElementById('page-number-options')?.classList.toggle('hidden', !e.target.checked);
});
document.querySelectorAll('input[name="numbering-scope"]').forEach((r) => {
  r.addEventListener('change', (e) => { state.resetNumberingPerSplit = e.target.value === 'reset'; });
});

// Split / Merge actions
document.getElementById('btn-header-merge')?.addEventListener('click', exportMergedPdf);
document.getElementById('btn-sidebar-merge')?.addEventListener('click', exportMergedPdf);
document.getElementById('btn-mobile-merge')?.addEventListener('click', exportMergedPdf);
document.getElementById('btn-run-split')?.addEventListener('click', runSmartSplit);

document.getElementById('btn-toggle-split-list')?.addEventListener('click', () => {
  state.splitListExpanded = !state.splitListExpanded;
  document.getElementById('split-results-list')?.classList.toggle('hidden', !state.splitListExpanded);
  document.getElementById('split-results-chevron')?.classList.toggle('rotate-180', state.splitListExpanded);
});

document.getElementById('btn-redownload-zip')?.addEventListener('click', () => {
  if (state.lastZipBlob && state.lastZipFilename) window.saveAs(state.lastZipBlob, state.lastZipFilename);
});

document.getElementById('split-results-list')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-split-idx]');
  if (!btn) return;
  const item = state.lastSplitResults[parseInt(btn.dataset.splitIdx, 10)];
  if (item?.blob) window.saveAs(item.blob, item.filename);
});

// Slide-over drawer (mobile/tablet)
const drawerBackdrop = document.getElementById('drawer-backdrop');
const exportPanel = document.getElementById('export-panel');
function openDrawer() {
  state.drawerOpen = true;
  drawerBackdrop?.classList.remove('hidden');
  requestAnimationFrame(() => {
    drawerBackdrop?.classList.remove('opacity-0');
    drawerBackdrop?.classList.add('opacity-100');
    exportPanel?.classList.add('drawer-open');
  });
  document.body.style.overflow = 'hidden';
}
function closeDrawer() {
  state.drawerOpen = false;
  exportPanel?.classList.remove('drawer-open');
  drawerBackdrop?.classList.remove('opacity-100');
  drawerBackdrop?.classList.add('opacity-0');
  document.body.style.overflow = '';
  setTimeout(() => { if (!state.drawerOpen) drawerBackdrop?.classList.add('hidden'); }, 300);
}
document.getElementById('btn-mobile-split')?.addEventListener('click', openDrawer);
document.getElementById('btn-close-drawer')?.addEventListener('click', closeDrawer);
drawerBackdrop?.addEventListener('click', closeDrawer);

// Clear All Confirmation Modal
const confirmModal = document.getElementById('confirm-modal');
document.getElementById('btn-clear-all')?.addEventListener('click', () => confirmModal?.classList.remove('hidden'));
document.getElementById('btn-confirm-cancel')?.addEventListener('click', () => confirmModal?.classList.add('hidden'));
confirmModal?.addEventListener('click', (e) => { if (e.target === confirmModal) confirmModal.classList.add('hidden'); });
document.getElementById('btn-confirm-proceed')?.addEventListener('click', () => {
  confirmModal?.classList.add('hidden');
  clearExcelData(true);
  clearWorkspaceMemory();
  showToast('Workspace cleared and memory freed.', 'info');
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!confirmModal?.classList.contains('hidden')) confirmModal.classList.add('hidden');
    else if (state.drawerOpen) closeDrawer();
  }
});

import { state, nextUid } from './state.js';
import { showToast } from './utils.js';
import { renderWorkspace } from './pdf-core.js';

const SAVED_SIGS_KEY = 'localpdf_saved_signatures_v1';

let activeTool = 'select';
let toolColor = '#4f46e5';
let toolThickness = 2.5;
let toolOpacity = 1;
let toolFilled = false;
let toolFontSize = 18;
let toolBold = true;

let zoomLevel = 1; // 0.5 .. 2.5
let draftAnnotations = [];
let undoStack = [];
let redoStack = [];
let selectedId = null;

// Smart Replace text blocks extracted from pdf.js getTextContent()
let pdfTextBlocks = [];
let hoveredTextBlock = null;

// Interaction state
let interactionMode = null; // 'move' | 'resize' | 'draw-shape' | 'draw-pen'
let dragStart = null;
let dragOriginAnnot = null;
let currentStroke = null;
let previewShape = null;

// Cached image objects for fast synchronous canvas redraw
const imageCache = new Map();

let bgCanvas, overlayCanvas, bgCtx, overlayCtx, stageWrap;

export function initPdfEditor() {
  bgCanvas = document.getElementById('editor-bg-canvas');
  overlayCanvas = document.getElementById('editor-overlay-canvas');
  stageWrap = document.getElementById('editor-stage-wrap');
  if (!bgCanvas || !overlayCanvas) return;

  bgCtx = bgCanvas.getContext('2d');
  overlayCtx = overlayCanvas.getContext('2d');

  // Tool Rail Buttons
  document.querySelectorAll('[data-editor-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTool(btn.dataset.editorTool));
  });

  // Top Command Bar: Page Navigation
  document.getElementById('btn-editor-prev-page')?.addEventListener('click', () => navigateEditorPage(-1));
  document.getElementById('btn-editor-next-page')?.addEventListener('click', () => navigateEditorPage(1));

  // Top Command Bar: Zoom
  document.getElementById('btn-editor-zoom-out')?.addEventListener('click', () => setZoom(zoomLevel - 0.15));
  document.getElementById('btn-editor-zoom-in')?.addEventListener('click', () => setZoom(zoomLevel + 0.15));
  document.getElementById('btn-editor-zoom-fit')?.addEventListener('click', () => setZoom(1));

  // Top Command Bar: Undo / Redo / Apply All / Save / Cancel
  document.getElementById('btn-editor-undo')?.addEventListener('click', performUndo);
  document.getElementById('btn-editor-redo')?.addEventListener('click', performRedo);
  document.getElementById('btn-editor-apply-all')?.addEventListener('click', applyCurrentToAllPages);
  document.getElementById('btn-editor-cancel')?.addEventListener('click', closeEditorModal);
  document.getElementById('btn-editor-save')?.addEventListener('click', saveAndCloseEditor);

  // Right Inspector Controls
  document.getElementById('editor-color')?.addEventListener('input', (e) => {
    toolColor = e.target.value;
    updateSelectedProp('color', toolColor);
  });

  document.querySelectorAll('[data-color-swatch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toolColor = btn.dataset.colorSwatch;
      const picker = document.getElementById('editor-color');
      if (picker) picker.value = toolColor;
      updateSelectedProp('color', toolColor);
    });
  });

  document.getElementById('editor-text-value')?.addEventListener('input', (e) => {
    updateSelectedProp('text', e.target.value, false);
  });
  document.getElementById('editor-text-size')?.addEventListener('input', (e) => {
    toolFontSize = Math.max(8, Math.min(96, parseInt(e.target.value, 10) || 18));
    updateSelectedProp('size', toolFontSize);
  });
  document.getElementById('editor-text-bold')?.addEventListener('change', (e) => {
    toolBold = e.target.checked;
    updateSelectedProp('bold', toolBold);
  });
  document.getElementById('editor-thickness')?.addEventListener('input', (e) => {
    toolThickness = parseFloat(e.target.value) || 2.5;
    document.getElementById('editor-thickness-val').textContent = `${toolThickness}px`;
    updateSelectedProp('thickness', toolThickness);
  });
  document.getElementById('editor-opacity')?.addEventListener('input', (e) => {
    toolOpacity = parseFloat(e.target.value) || 1;
    document.getElementById('editor-opacity-val').textContent = `${Math.round(toolOpacity * 100)}%`;
    updateSelectedProp('opacity', toolOpacity);
  });
  document.getElementById('editor-shape-filled')?.addEventListener('change', (e) => {
    toolFilled = e.target.checked;
    updateSelectedProp('filled', toolFilled);
  });

  // Selected Object Actions
  document.getElementById('btn-obj-duplicate')?.addEventListener('click', duplicateSelectedObject);
  document.getElementById('btn-obj-front')?.addEventListener('click', () => reorderSelectedObject(1));
  document.getElementById('btn-obj-back')?.addEventListener('click', () => reorderSelectedObject(-1));
  document.getElementById('btn-obj-delete')?.addEventListener('click', deleteSelectedObject);
  document.getElementById('btn-editor-clear')?.addEventListener('click', () => {
    if (!draftAnnotations.length) return;
    pushHistory();
    draftAnnotations = [];
    selectedId = null;
    redrawAll();
    syncInspector();
  });

  // Insert Image / Photo / Seal
  const imgInput = document.getElementById('editor-image-input');
  imgInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageAsCompatibleDataUrl(file);
      const dims = await getImageDimensions(dataUrl);
      const w = 0.28;
      const aspect = dims.height / Math.max(1, dims.width);
      const h = Math.min(0.55, w * aspect * (bgCanvas.width / Math.max(1, bgCanvas.height)));
      pushHistory();
      const annot = {
        id: nextUid('img'),
        type: 'image',
        label: file.name.slice(0, 18),
        dataUrl,
        x: 0.36,
        y: 0.35,
        w,
        h,
        aspectRatio: w / Math.max(0.01, h),
        opacity: 1,
      };
      draftAnnotations.push(annot);
      selectedId = annot.id;
      setActiveTool('select');
      redrawAll();
      syncInspector();
      showToast('Image inserted — drag to move or resize from bottom-right corner.', 'success', 3000);
    } catch {
      showToast('Could not load image file.', 'error');
    }
  });

  // Inspector Tabs (Properties / Layers / Forms)
  document.querySelectorAll('[data-inspector-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.inspectorTab;
      document.querySelectorAll('[data-inspector-tab]').forEach((b) => {
        const active = b.dataset.inspectorTab === tab;
        b.classList.toggle('bg-indigo-600', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('text-slate-400', !active);
      });
      document.getElementById('inspector-pane-props')?.classList.toggle('hidden', tab !== 'props');
      document.getElementById('inspector-pane-layers')?.classList.toggle('hidden', tab !== 'layers');
      document.getElementById('inspector-pane-forms')?.classList.toggle('hidden', tab !== 'forms');
    });
  });

  // Canvas Pointer Events
  overlayCanvas.addEventListener('pointerdown', onPointerDown);
  overlayCanvas.addEventListener('pointermove', onPointerMove);
  overlayCanvas.addEventListener('pointerup', onPointerUp);
  overlayCanvas.addEventListener('pointercancel', onPointerUp);
  overlayCanvas.addEventListener('dblclick', onDoubleClick);

  // Pro Keyboard Shortcuts (only active when editor modal is open)
  window.addEventListener('keydown', onEditorKeydown);

  initSignatureStudio();
}

function setActiveTool(tool) {
  if (tool === 'signature') {
    openSignatureModal();
    return;
  }
  if (tool === 'image') {
    const inp = document.getElementById('editor-image-input');
    if (inp) { inp.value = ''; inp.click(); }
    return;
  }

  activeTool = tool;
  hoveredTextBlock = null;

  document.querySelectorAll('[data-editor-tool]').forEach((btn) => {
    const isAct = btn.dataset.editorTool === activeTool;
    btn.classList.toggle('bg-indigo-600', isAct);
    btn.classList.toggle('text-white', isAct);
    btn.classList.toggle('shadow-md', isAct);
    btn.classList.toggle('text-slate-400', !isAct);
    btn.classList.toggle('hover:bg-slate-800', !isAct);
  });

  overlayCanvas.style.cursor =
    activeTool === 'select' ? 'default' :
    activeTool === 'smart-replace' ? 'text' :
    'crosshair';

  const hintEl = document.getElementById('editor-tool-hint');
  const hints = {
    select: 'Select: Click any object to move, drag corner handle to resize, or press Delete.',
    'smart-replace': 'Smart Replace: Hover & click existing PDF text to mask and edit it in place.',
    text: 'Text: Enter text in the right panel, then click anywhere on the page to place.',
    rect: 'Rectangle: Click and drag on the page to draw a box.',
    circle: 'Ellipse: Click and drag to draw a circle or oval.',
    line: 'Line: Click and drag to draw a straight line.',
    arrow: 'Arrow: Click and drag to draw a pointer arrow.',
    pen: 'Pen: Draw freehand ink anywhere on the page.',
    highlight: 'Highlighter: Drag over text to highlight.',
    whiteout: 'Whiteout: Drag a white box to cleanly erase content.',
    redact: 'Redaction: Drag a solid black bar to hide sensitive details.',
    stamp: 'Stamp: Choose a stamp in the right panel, then click on the page.',
  };
  if (hintEl) hintEl.textContent = hints[activeTool] || '';

  syncInspector();
  redrawAll();
}

function setZoom(nextZoom) {
  zoomLevel = Math.max(0.5, Math.min(2.5, Math.round(nextZoom * 100) / 100));
  const label = document.getElementById('editor-zoom-label');
  if (label) label.textContent = `${Math.round(zoomLevel * 100)}%`;
  if (stageWrap && bgCanvas.width) {
    stageWrap.style.width = `${Math.round(bgCanvas.width * zoomLevel)}px`;
    stageWrap.style.height = `${Math.round(bgCanvas.height * zoomLevel)}px`;
  }
}

function pushHistory() {
  undoStack.push(JSON.stringify(draftAnnotations));
  if (undoStack.length > 50) undoStack.shift();
  redoStack = [];
  updateUndoRedoButtons();
}

function performUndo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(draftAnnotations));
  draftAnnotations = JSON.parse(undoStack.pop());
  if (selectedId && !draftAnnotations.some((a) => a.id === selectedId)) selectedId = null;
  updateUndoRedoButtons();
  redrawAll();
  syncInspector();
}

function performRedo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(draftAnnotations));
  draftAnnotations = JSON.parse(redoStack.pop());
  updateUndoRedoButtons();
  redrawAll();
  syncInspector();
}

function updateUndoRedoButtons() {
  const u = document.getElementById('btn-editor-undo');
  const r = document.getElementById('btn-editor-redo');
  if (u) u.disabled = undoStack.length === 0;
  if (r) r.disabled = redoStack.length === 0;
}

export async function openPageEditor(pageId) {
  const pageObj = state.pages.find((p) => p.id === pageId);
  if (!pageObj) return;

  state.editingPageId = pageId;
  draftAnnotations = JSON.parse(JSON.stringify(pageObj.annotations || [])).map((a) => ({
    ...a,
    id: a.id || nextUid('ann'),
  }));
  undoStack = [];
  redoStack = [];
  selectedId = null;
  pdfTextBlocks = [];
  hoveredTextBlock = null;
  updateUndoRedoButtons();

  const modal = document.getElementById('page-editor-modal');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  const pageIdx = state.pages.indexOf(pageObj);
  document.getElementById('editor-page-counter').textContent = `Page ${pageIdx + 1} of ${state.pages.length}`;
  const prevBtn = document.getElementById('btn-editor-prev-page');
  const nextBtn = document.getElementById('btn-editor-next-page');
  if (prevBtn) prevBtn.disabled = pageIdx === 0;
  if (nextBtn) nextBtn.disabled = pageIdx === state.pages.length - 1;

  if (pageObj.blankPage) {
    bgCanvas.width = 794;
    bgCanvas.height = 1123;
    bgCtx.fillStyle = '#ffffff';
    bgCtx.fillRect(0, 0, bgCanvas.width, bgCanvas.height);
  } else {
    const source = state.sourceFiles.get(pageObj.fileId);
    if (!source?.pdfJsDoc) return;
    const pdfPage = await source.pdfJsDoc.getPage(pageObj.originalPageIndex + 1);
    const vp = pdfPage.getViewport({ scale: 1.5, rotation: pageObj.rotation });
    bgCanvas.width = Math.floor(vp.width);
    bgCanvas.height = Math.floor(vp.height);
    bgCtx.fillStyle = '#ffffff';
    bgCtx.fillRect(0, 0, bgCanvas.width, bgCanvas.height);
    await pdfPage.render({ canvasContext: bgCtx, viewport: vp }).promise;

    // Extract text blocks for Smart Replace tool
    try {
      const textContent = await pdfPage.getTextContent();
      pdfTextBlocks = textContent.items
        .filter((it) => it.str && it.str.trim())
        .map((it) => {
          const tx = window.pdfjsLib.Util.transform(vp.transform, it.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]) || 14;
          const widthPx = (it.width * vp.scale) || Math.max(20, it.str.length * fontHeight * 0.55);
          const xPx = tx[4];
          const yPx = tx[5] - fontHeight * 0.88;
          return {
            str: it.str,
            x: Math.max(0, xPx / vp.width),
            y: Math.max(0, yPx / vp.height),
            w: Math.min(1, (widthPx + 4) / vp.width),
            h: Math.min(1, (fontHeight * 1.25) / vp.height),
            fontSize: Math.max(9, Math.round(fontHeight * (595 / vp.width))),
          };
        });
    } catch {
      pdfTextBlocks = [];
    }

    pdfPage.cleanup();
    await loadAcroFormsInspector(pageObj.fileId);
  }

  overlayCanvas.width = bgCanvas.width;
  overlayCanvas.height = bgCanvas.height;
  setZoom(1);
  setActiveTool(activeTool);
  redrawAll();
  syncInspector();
}

function commitDraftToCurrentPage() {
  const pageObj = state.pages.find((p) => p.id === state.editingPageId);
  if (pageObj) pageObj.annotations = JSON.parse(JSON.stringify(draftAnnotations));
}

function navigateEditorPage(delta) {
  commitDraftToCurrentPage();
  const idx = state.pages.findIndex((p) => p.id === state.editingPageId);
  const nextIdx = idx + delta;
  if (nextIdx >= 0 && nextIdx < state.pages.length) {
    openPageEditor(state.pages[nextIdx].id);
  }
}

function applyCurrentToAllPages() {
  const selected = getSelectedAnnot();
  const itemsToClone = selected ? [selected] : draftAnnotations;
  if (!itemsToClone.length) {
    showToast('Add or select an annotation first to apply across all pages.', 'warning');
    return;
  }
  commitDraftToCurrentPage();
  state.pages.forEach((p) => {
    if (p.id === state.editingPageId) return;
    const clones = JSON.parse(JSON.stringify(itemsToClone)).map((a) => ({ ...a, id: nextUid('ann') }));
    p.annotations = (p.annotations || []).concat(clones);
  });
  showToast(
    selected
      ? `Applied selected item to all ${state.pages.length} pages.`
      : `Applied ${itemsToClone.length} annotation(s) to all ${state.pages.length} pages.`,
    'success'
  );
}

function closeEditorModal() {
  state.editingPageId = null;
  document.getElementById('page-editor-modal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function saveAndCloseEditor() {
  commitDraftToCurrentPage();
  renderWorkspace();
  showToast('Annotations saved — ready for lossless export.', 'success');
  closeEditorModal();
}

/* ==================== Geometry & Hit-Testing ==================== */
function getNormPos(e) {
  const rect = overlayCanvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
  };
}

function getAnnotBounds(a) {
  if (a.type === 'text' || a.type === 'stamp') {
    const px = Math.max(10, Math.round((a.size || 18) * (overlayCanvas.width / 595)));
    overlayCtx.save();
    overlayCtx.font = `${a.bold === false && a.type === 'text' ? 'normal' : 'bold'} ${px}px Inter, Helvetica, Arial, sans-serif`;
    const wPx = Math.max(30, overlayCtx.measureText(a.text || 'Text').width);
    overlayCtx.restore();
    return { x: a.x, y: a.y, w: wPx / overlayCanvas.width, h: (px * 1.25) / overlayCanvas.height };
  }
  if (a.type === 'line' || a.type === 'arrow') {
    const x2 = a.x2 ?? (a.x + (a.w || 0.1));
    const y2 = a.y2 ?? (a.y + (a.h || 0.05));
    return {
      x: Math.min(a.x, x2),
      y: Math.min(a.y, y2),
      w: Math.max(0.02, Math.abs(x2 - a.x)),
      h: Math.max(0.02, Math.abs(y2 - a.y)),
    };
  }
  if ((a.type === 'pen' || a.type === 'highlight') && a.points?.length) {
    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    for (const p of a.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, w: Math.max(0.02, maxX - minX), h: Math.max(0.02, maxY - minY) };
  }
  return { x: a.x, y: a.y, w: a.w || 0.1, h: a.h || 0.05 };
}

function hitTestResizeHandle(pos, annot) {
  if (!annot || annot.type === 'pen' || annot.type === 'highlight') return false;
  const b = getAnnotBounds(annot);
  const hx = b.x + b.w;
  const hy = b.y + b.h;
  const tolX = 14 / overlayCanvas.width;
  const tolY = 14 / overlayCanvas.height;
  return Math.abs(pos.x - hx) <= tolX && Math.abs(pos.y - hy) <= tolY;
}

function hitTestAnnotation(pos) {
  const pad = 6 / overlayCanvas.width;
  for (let i = draftAnnotations.length - 1; i >= 0; i--) {
    const a = draftAnnotations[i];
    const b = getAnnotBounds(a);
    if (pos.x >= b.x - pad && pos.x <= b.x + b.w + pad && pos.y >= b.y - pad && pos.y <= b.y + b.h + pad) {
      return a;
    }
  }
  return null;
}

function getSelectedAnnot() {
  return draftAnnotations.find((a) => a.id === selectedId) || null;
}

/* ==================== Pointer Handlers ==================== */
function onPointerDown(e) {
  const pos = getNormPos(e);

  // 1. Select / Move / Resize tool
  if (activeTool === 'select') {
    const sel = getSelectedAnnot();
    if (sel && hitTestResizeHandle(pos, sel)) {
      pushHistory();
      interactionMode = 'resize';
      dragStart = pos;
      dragOriginAnnot = JSON.parse(JSON.stringify(sel));
      overlayCanvas.setPointerCapture(e.pointerId);
      return;
    }
    const hit = hitTestAnnotation(pos);
    selectedId = hit ? hit.id : null;
    if (hit) {
      pushHistory();
      interactionMode = 'move';
      dragStart = pos;
      dragOriginAnnot = JSON.parse(JSON.stringify(hit));
      overlayCanvas.setPointerCapture(e.pointerId);
    }
    redrawAll();
    syncInspector();
    return;
  }

  // 2. Smart Replace existing PDF text
  if (activeTool === 'smart-replace') {
    const tb = findTextBlockAt(pos);
    if (!tb) {
      showToast('Click directly on highlighted PDF text to replace it.', 'info', 2200);
      return;
    }
    pushHistory();
    const mask = {
      id: nextUid('mask'),
      type: 'whiteout',
      label: `Mask "${tb.str.slice(0, 12)}"`,
      x: tb.x,
      y: tb.y,
      w: tb.w,
      h: tb.h,
      color: '#ffffff',
      opacity: 1,
    };
    const replacement = {
      id: nextUid('txt'),
      type: 'text',
      text: tb.str,
      x: tb.x,
      y: tb.y,
      size: tb.fontSize,
      bold: false,
      color: '#111827',
      opacity: 1,
    };
    draftAnnotations.push(mask, replacement);
    selectedId = replacement.id;
    setActiveTool('select');
    redrawAll();
    syncInspector();
    const txtInput = document.getElementById('editor-text-value');
    if (txtInput) { txtInput.focus(); txtInput.select(); }
    showToast('Original text masked — type replacement text in the right panel.', 'success', 3000);
    return;
  }

  // 3. Place Text
  if (activeTool === 'text') {
    const input = document.getElementById('editor-text-value');
    const txt = (input?.value || '').trim() || 'New Text';
    pushHistory();
    const annot = {
      id: nextUid('txt'),
      type: 'text',
      text: txt,
      x: pos.x,
      y: pos.y,
      size: toolFontSize,
      bold: toolBold,
      color: toolColor,
      opacity: toolOpacity,
    };
    draftAnnotations.push(annot);
    selectedId = annot.id;
    setActiveTool('select');
    redrawAll();
    syncInspector();
    return;
  }

  // 4. Place Stamp
  if (activeTool === 'stamp') {
    const val = document.getElementById('editor-stamp-value')?.value || 'APPROVED';
    const text = val === 'DATE' ? new Date().toLocaleDateString() : val;
    const colors = { APPROVED: '#059669', DRAFT: '#d97706', CONFIDENTIAL: '#dc2626', PAID: '#4f46e5', REVIEWED: '#0284c7', DATE: '#334155' };
    pushHistory();
    const annot = {
      id: nextUid('stmp'),
      type: 'stamp',
      text,
      x: pos.x,
      y: pos.y,
      size: 24,
      bold: true,
      color: colors[val] || '#dc2626',
      opacity: 0.85,
    };
    draftAnnotations.push(annot);
    selectedId = annot.id;
    setActiveTool('select');
    redrawAll();
    syncInspector();
    return;
  }

  // 5. Freehand Pen / Highlighter
  if (activeTool === 'pen' || activeTool === 'highlight') {
    pushHistory();
    interactionMode = 'draw-pen';
    currentStroke = {
      id: nextUid(activeTool),
      type: activeTool,
      color: activeTool === 'highlight' ? '#facc15' : toolColor,
      thickness: activeTool === 'highlight' ? 16 : toolThickness,
      opacity: activeTool === 'highlight' ? 0.35 : toolOpacity,
      points: [pos],
    };
    draftAnnotations.push(currentStroke);
    selectedId = currentStroke.id;
    overlayCanvas.setPointerCapture(e.pointerId);
    redrawAll();
    return;
  }

  // 6. Drag-to-draw Shapes (rect, circle, line, arrow, whiteout, redact)
  if (['rect', 'circle', 'line', 'arrow', 'whiteout', 'redact'].includes(activeTool)) {
    interactionMode = 'draw-shape';
    dragStart = pos;
    previewShape = null;
    overlayCanvas.setPointerCapture(e.pointerId);
  }
}

function onPointerMove(e) {
  const pos = getNormPos(e);

  if (!interactionMode) {
    if (activeTool === 'smart-replace') {
      const tb = findTextBlockAt(pos);
      if (tb !== hoveredTextBlock) {
        hoveredTextBlock = tb;
        redrawAll();
      }
    } else if (activeTool === 'select') {
      const sel = getSelectedAnnot();
      overlayCanvas.style.cursor = (sel && hitTestResizeHandle(pos, sel))
        ? 'nwse-resize'
        : (hitTestAnnotation(pos) ? 'move' : 'default');
    }
    return;
  }

  if (interactionMode === 'move' && dragOriginAnnot) {
    const target = getSelectedAnnot();
    if (!target) return;
    const dx = pos.x - dragStart.x;
    const dy = pos.y - dragStart.y;
    if (target.type === 'pen' || target.type === 'highlight') {
      target.points = dragOriginAnnot.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    } else if (target.type === 'line' || target.type === 'arrow') {
      target.x = dragOriginAnnot.x + dx;
      target.y = dragOriginAnnot.y + dy;
      target.x2 = dragOriginAnnot.x2 + dx;
      target.y2 = dragOriginAnnot.y2 + dy;
    } else {
      target.x = dragOriginAnnot.x + dx;
      target.y = dragOriginAnnot.y + dy;
    }
    redrawAll();
    return;
  }

  if (interactionMode === 'resize' && dragOriginAnnot) {
    const target = getSelectedAnnot();
    if (!target) return;
    if (target.type === 'text' || target.type === 'stamp') {
      const dyPx = (pos.y - dragStart.y) * overlayCanvas.height;
      target.size = Math.max(8, Math.min(96, Math.round((dragOriginAnnot.size || 18) + dyPx * 0.5)));
    } else if (target.type === 'line' || target.type === 'arrow') {
      target.x2 = pos.x;
      target.y2 = pos.y;
    } else {
      const newW = Math.max(0.02, pos.x - dragOriginAnnot.x);
      if (target.type === 'image' && dragOriginAnnot.aspectRatio) {
        target.w = newW;
        target.h = Math.max(0.02, newW / dragOriginAnnot.aspectRatio);
      } else {
        target.w = newW;
        target.h = Math.max(0.015, pos.y - dragOriginAnnot.y);
      }
    }
    redrawAll();
    syncInspector();
    return;
  }

  if (interactionMode === 'draw-pen' && currentStroke) {
    currentStroke.points.push(pos);
    redrawAll();
    return;
  }

  if (interactionMode === 'draw-shape' && dragStart) {
    if (activeTool === 'line' || activeTool === 'arrow') {
      previewShape = {
        type: activeTool,
        x: dragStart.x, y: dragStart.y, x2: pos.x, y2: pos.y,
        color: toolColor, thickness: toolThickness, opacity: toolOpacity,
      };
    } else {
      previewShape = {
        type: activeTool,
        x: Math.min(dragStart.x, pos.x),
        y: Math.min(dragStart.y, pos.y),
        w: Math.abs(pos.x - dragStart.x),
        h: Math.abs(pos.y - dragStart.y),
        color: activeTool === 'redact' ? '#000000' : (activeTool === 'whiteout' ? '#ffffff' : toolColor),
        thickness: toolThickness,
        filled: toolFilled,
        opacity: (activeTool === 'whiteout' || activeTool === 'redact') ? 1 : toolOpacity,
      };
    }
    redrawAll();
  }
}

function onPointerUp() {
  if (interactionMode === 'draw-shape' && previewShape) {
    const valid = (previewShape.type === 'line' || previewShape.type === 'arrow')
      ? Math.hypot(previewShape.x2 - previewShape.x, previewShape.y2 - previewShape.y) > 0.012
      : (previewShape.w > 0.01 && previewShape.h > 0.01);
    if (valid) {
      pushHistory();
      const created = { ...previewShape, id: nextUid(previewShape.type) };
      draftAnnotations.push(created);
      selectedId = created.id;
    }
  }
  interactionMode = null;
  dragStart = null;
  dragOriginAnnot = null;
  currentStroke = null;
  previewShape = null;
  redrawAll();
  syncInspector();
}

function onDoubleClick(e) {
  const hit = hitTestAnnotation(getNormPos(e));
  if (hit && (hit.type === 'text' || hit.type === 'stamp')) {
    selectedId = hit.id;
    syncInspector();
    const input = document.getElementById('editor-text-value');
    if (input) { input.focus(); input.select(); }
  }
}

function findTextBlockAt(pos) {
  for (const tb of pdfTextBlocks) {
    if (pos.x >= tb.x && pos.x <= tb.x + tb.w && pos.y >= tb.y && pos.y <= tb.y + tb.h) return tb;
  }
  return null;
}

/* ==================== Canvas Rendering ==================== */
function drawSingleAnnotation(a) {
  const cw = overlayCanvas.width;
  const ch = overlayCanvas.height;
  overlayCtx.save();

  if (a.type === 'whiteout' || a.type === 'redact') {
    overlayCtx.fillStyle = a.color || (a.type === 'redact' ? '#000000' : '#ffffff');
    overlayCtx.globalAlpha = a.opacity ?? 1;
    overlayCtx.fillRect(a.x * cw, a.y * ch, a.w * cw, a.h * ch);
  } else if (a.type === 'rect') {
    overlayCtx.strokeStyle = a.color || '#4f46e5';
    overlayCtx.lineWidth = (a.thickness || 2.5) * (cw / 595);
    overlayCtx.globalAlpha = a.opacity ?? 1;
    if (a.filled) {
      overlayCtx.save();
      overlayCtx.fillStyle = a.color || '#4f46e5';
      overlayCtx.globalAlpha = Math.min(a.opacity ?? 1, 0.22);
      overlayCtx.fillRect(a.x * cw, a.y * ch, a.w * cw, a.h * ch);
      overlayCtx.restore();
    }
    overlayCtx.strokeRect(a.x * cw, a.y * ch, a.w * cw, a.h * ch);
  } else if (a.type === 'circle') {
    const cx = (a.x + a.w / 2) * cw;
    const cy = (a.y + a.h / 2) * ch;
    const rx = Math.max(1, (a.w * cw) / 2);
    const ry = Math.max(1, (a.h * ch) / 2);
    overlayCtx.strokeStyle = a.color || '#4f46e5';
    overlayCtx.lineWidth = (a.thickness || 2.5) * (cw / 595);
    overlayCtx.globalAlpha = a.opacity ?? 1;
    overlayCtx.beginPath();
    overlayCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (a.filled) {
      overlayCtx.save();
      overlayCtx.fillStyle = a.color || '#4f46e5';
      overlayCtx.globalAlpha = Math.min(a.opacity ?? 1, 0.22);
      overlayCtx.fill();
      overlayCtx.restore();
    }
    overlayCtx.stroke();
  } else if (a.type === 'line' || a.type === 'arrow') {
    const x1 = a.x * cw, y1 = a.y * ch;
    const x2 = (a.x2 ?? a.x) * cw, y2 = (a.y2 ?? a.y) * ch;
    const lw = (a.thickness || 2.5) * (cw / 595);
    overlayCtx.strokeStyle = a.color || '#4f46e5';
    overlayCtx.lineWidth = lw;
    overlayCtx.lineCap = 'round';
    overlayCtx.globalAlpha = a.opacity ?? 1;
    overlayCtx.beginPath();
    overlayCtx.moveTo(x1, y1);
    overlayCtx.lineTo(x2, y2);
    overlayCtx.stroke();
    if (a.type === 'arrow') {
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(12, lw * 4.5);
      overlayCtx.beginPath();
      overlayCtx.moveTo(x2, y2);
      overlayCtx.lineTo(x2 - head * Math.cos(ang - Math.PI / 6), y2 - head * Math.sin(ang - Math.PI / 6));
      overlayCtx.moveTo(x2, y2);
      overlayCtx.lineTo(x2 - head * Math.cos(ang + Math.PI / 6), y2 - head * Math.sin(ang + Math.PI / 6));
      overlayCtx.stroke();
    }
  } else if (a.type === 'text' || a.type === 'stamp') {
    const px = Math.max(10, Math.round((a.size || 18) * (cw / 595)));
    overlayCtx.font = `${a.bold === false && a.type === 'text' ? 'normal' : 'bold'} ${px}px Inter, Helvetica, Arial, sans-serif`;
    overlayCtx.fillStyle = a.color || '#111827';
    overlayCtx.globalAlpha = a.opacity ?? 1;
    overlayCtx.textBaseline = 'top';
    overlayCtx.fillText(a.text || '', a.x * cw, a.y * ch);
  } else if (a.type === 'image' && a.dataUrl) {
    let img = imageCache.get(a.dataUrl);
    if (!img) {
      img = new Image();
      img.onload = () => redrawAll();
      img.src = a.dataUrl;
      imageCache.set(a.dataUrl, img);
    }
    if (img.complete) {
      overlayCtx.globalAlpha = a.opacity ?? 1;
      overlayCtx.drawImage(img, a.x * cw, a.y * ch, a.w * cw, a.h * ch);
    }
  } else if ((a.type === 'pen' || a.type === 'highlight') && a.points?.length > 1) {
    overlayCtx.strokeStyle = a.color || '#4f46e5';
    overlayCtx.lineWidth = (a.thickness || 3) * (cw / 595);
    overlayCtx.lineCap = 'round';
    overlayCtx.lineJoin = 'round';
    overlayCtx.globalAlpha = a.type === 'highlight' ? 0.35 : (a.opacity ?? 1);
    overlayCtx.beginPath();
    overlayCtx.moveTo(a.points[0].x * cw, a.points[0].y * ch);
    for (let i = 1; i < a.points.length; i++) {
      overlayCtx.lineTo(a.points[i].x * cw, a.points[i].y * ch);
    }
    overlayCtx.stroke();
  }

  overlayCtx.restore();
}

function redrawAll() {
  const cw = overlayCanvas.width;
  const ch = overlayCanvas.height;
  overlayCtx.clearRect(0, 0, cw, ch);

  // Smart Replace subtle text overlays
  if (activeTool === 'smart-replace') {
    overlayCtx.save();
    for (const tb of pdfTextBlocks) {
      const isHov = tb === hoveredTextBlock;
      overlayCtx.fillStyle = isHov ? 'rgba(99, 102, 241, 0.22)' : 'rgba(99, 102, 241, 0.06)';
      overlayCtx.strokeStyle = isHov ? '#4f46e5' : 'rgba(99, 102, 241, 0.25)';
      overlayCtx.lineWidth = isHov ? 1.8 : 0.8;
      overlayCtx.fillRect(tb.x * cw, tb.y * ch, tb.w * cw, tb.h * ch);
      overlayCtx.strokeRect(tb.x * cw, tb.y * ch, tb.w * cw, tb.h * ch);
    }
    overlayCtx.restore();
  }

  for (const a of draftAnnotations) drawSingleAnnotation(a);
  if (previewShape) drawSingleAnnotation(previewShape);

  // Selection Bounding Box + Resize Handle
  const sel = getSelectedAnnot();
  if (sel) {
    const b = getAnnotBounds(sel);
    overlayCtx.save();
    overlayCtx.strokeStyle = '#6366f1';
    overlayCtx.lineWidth = 1.6;
    overlayCtx.setLineDash([5, 3]);
    overlayCtx.strokeRect(b.x * cw - 3, b.y * ch - 3, b.w * cw + 6, b.h * ch + 6);
    overlayCtx.setLineDash([]);

    if (sel.type !== 'pen' && sel.type !== 'highlight') {
      const hx = (b.x + b.w) * cw + 3;
      const hy = (b.y + b.h) * ch + 3;
      overlayCtx.fillStyle = '#ffffff';
      overlayCtx.strokeStyle = '#4f46e5';
      overlayCtx.lineWidth = 2;
      overlayCtx.beginPath();
      overlayCtx.arc(hx, hy, 6, 0, Math.PI * 2);
      overlayCtx.fill();
      overlayCtx.stroke();
    }
    overlayCtx.restore();
  }
}

/* ==================== Inspector & Layers Sync ==================== */
function updateSelectedProp(prop, value, recordHistory = true) {
  const sel = getSelectedAnnot();
  if (!sel) return;
  if (recordHistory) pushHistory();
  sel[prop] = value;
  redrawAll();
  renderLayersList();
}

function duplicateSelectedObject() {
  const sel = getSelectedAnnot();
  if (!sel) return;
  pushHistory();
  const copy = JSON.parse(JSON.stringify(sel));
  copy.id = nextUid(sel.type);
  if (copy.points) copy.points = copy.points.map((p) => ({ x: p.x + 0.025, y: p.y + 0.025 }));
  else {
    copy.x = Math.min(0.92, copy.x + 0.025);
    copy.y = Math.min(0.92, copy.y + 0.025);
    if (copy.x2 !== undefined) { copy.x2 += 0.025; copy.y2 += 0.025; }
  }
  draftAnnotations.push(copy);
  selectedId = copy.id;
  redrawAll();
  syncInspector();
}

function reorderSelectedObject(delta) {
  const idx = draftAnnotations.findIndex((a) => a.id === selectedId);
  const next = idx + delta;
  if (idx === -1 || next < 0 || next >= draftAnnotations.length) return;
  pushHistory();
  [draftAnnotations[idx], draftAnnotations[next]] = [draftAnnotations[next], draftAnnotations[idx]];
  redrawAll();
  renderLayersList();
}

function deleteSelectedObject() {
  const idx = draftAnnotations.findIndex((a) => a.id === selectedId);
  if (idx === -1) return;
  pushHistory();
  draftAnnotations.splice(idx, 1);
  selectedId = null;
  redrawAll();
  syncInspector();
}

function syncInspector() {
  const sel = getSelectedAnnot();
  const selActions = document.getElementById('inspector-selected-actions');
  selActions?.classList.toggle('hidden', !sel);

  const textGroup = document.getElementById('inspector-text-group');
  const stampGroup = document.getElementById('inspector-stamp-group');
  const shapeGroup = document.getElementById('inspector-shape-group');

  const showText = activeTool === 'text' || sel?.type === 'text' || sel?.type === 'stamp';
  const showStamp = activeTool === 'stamp';
  const showShape = ['rect', 'circle', 'line', 'arrow', 'pen'].includes(activeTool) ||
    ['rect', 'circle', 'line', 'arrow', 'pen'].includes(sel?.type);

  textGroup?.classList.toggle('hidden', !showText);
  stampGroup?.classList.toggle('hidden', !showStamp);
  shapeGroup?.classList.toggle('hidden', !showShape);

  if (sel) {
    if (sel.text !== undefined) {
      const inp = document.getElementById('editor-text-value');
      if (inp && document.activeElement !== inp) inp.value = sel.text;
    }
    if (sel.size !== undefined) {
      const sz = document.getElementById('editor-text-size');
      if (sz) sz.value = String(sel.size);
    }
    if (sel.color) {
      const col = document.getElementById('editor-color');
      if (col) col.value = sel.color;
    }
    const op = document.getElementById('editor-opacity');
    if (op) {
      op.value = String(sel.opacity ?? 1);
      document.getElementById('editor-opacity-val').textContent = `${Math.round((sel.opacity ?? 1) * 100)}%`;
    }
  }

  renderLayersList();
}

function renderLayersList() {
  const list = document.getElementById('editor-layers-list');
  const badge = document.getElementById('editor-layers-count');
  if (badge) badge.textContent = String(draftAnnotations.length);
  if (!list) return;

  list.innerHTML = '';
  if (!draftAnnotations.length) {
    list.innerHTML = '<li class="text-xs text-slate-500 text-center py-6">No annotations on this page yet.</li>';
    return;
  }

  [...draftAnnotations].reverse().forEach((a) => {
    const li = document.createElement('li');
    const isSel = a.id === selectedId;
    li.className = `flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer transition-colors ${isSel ? 'bg-indigo-600/30 border border-indigo-400/60 text-white' : 'bg-slate-800/70 hover:bg-slate-800 text-slate-300 border border-slate-700/50'}`;
    const label = a.text ? `${a.type}: "${a.text.slice(0, 18)}"` : (a.label || a.type.toUpperCase());
    li.innerHTML = `<span class="truncate font-semibold">${label}</span><button type="button" class="text-rose-400 hover:text-rose-300 font-bold px-1.5">×</button>`;
    li.addEventListener('click', () => {
      selectedId = a.id;
      setActiveTool('select');
      redrawAll();
      syncInspector();
    });
    li.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      selectedId = a.id;
      deleteSelectedObject();
    });
    list.appendChild(li);
  });
}

/* ==================== Native PDF AcroForm Inspector ==================== */
async function loadAcroFormsInspector(fileId) {
  const container = document.getElementById('editor-forms-list');
  const badge = document.getElementById('editor-forms-count');
  if (!container) return;
  container.innerHTML = '';

  const src = fileId ? state.sourceFiles.get(fileId) : null;
  if (!src) {
    if (badge) badge.textContent = '0';
    container.innerHTML = '<p class="text-xs text-slate-500 text-center py-6">No interactive form fields on this page.</p>';
    return;
  }

  try {
    const pdfDoc = await window.PDFLib.PDFDocument.load(src.arrayBuffer);
    const fields = pdfDoc.getForm().getFields();
    if (badge) badge.textContent = String(fields.length);
    if (!fields.length) {
      container.innerHTML = '<p class="text-xs text-slate-500 text-center py-6">No native PDF form fields detected in this file.</p>';
      return;
    }

    fields.forEach((f) => {
      const name = f.getName();
      const key = `${fileId}::${name}`;
      const typeName = f.constructor.name;
      const wrap = document.createElement('div');
      wrap.className = 'space-y-1 bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60';

      if (typeName === 'PDFCheckBox') {
        const checked = key in state.formFieldValues ? Boolean(state.formFieldValues[key]) : f.isChecked();
        wrap.innerHTML = `<label class="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer"><span class="truncate font-semibold">${name}</span><input type="checkbox" ${checked ? 'checked' : ''} class="w-4 h-4 rounded text-indigo-500" /></label>`;
        wrap.querySelector('input').addEventListener('change', (e) => { state.formFieldValues[key] = e.target.checked; });
      } else if (typeName === 'PDFTextField') {
        const curVal = key in state.formFieldValues ? state.formFieldValues[key] : (f.getText() || '');
        wrap.innerHTML = `<label class="block text-[11px] font-semibold text-slate-400 truncate">${name}</label><input type="text" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500" />`;
        const inp = wrap.querySelector('input');
        inp.value = curVal;
        inp.addEventListener('input', (e) => { state.formFieldValues[key] = e.target.value; });
      } else {
        wrap.innerHTML = `<div class="text-[11px] text-slate-400 truncate">${name} (${typeName})</div>`;
      }
      container.appendChild(wrap);
    });
  } catch {
    if (badge) badge.textContent = '0';
    container.innerHTML = '<p class="text-xs text-slate-500 text-center py-6">No native PDF form fields detected.</p>';
  }
}

/* ==================== Keyboard Shortcuts ==================== */
function onEditorKeydown(e) {
  const modal = document.getElementById('page-editor-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  const tag = document.activeElement?.tagName;
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) performRedo();
    else performUndo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    performRedo();
    return;
  }
  if (isTyping) return;

  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selectedId) { e.preventDefault(); deleteSelectedObject(); }
  } else if (e.key === 'Escape') {
    selectedId = null;
    redrawAll();
    syncInspector();
  } else {
    const map = { v: 'select', e: 'smart-replace', t: 'text', r: 'rect', o: 'circle', l: 'line', a: 'arrow', p: 'pen', h: 'highlight', w: 'whiteout', x: 'redact' };
    const mapped = map[e.key.toLowerCase()];
    if (mapped) setActiveTool(mapped);
  }
}

/* ==================== Pro Signature Studio (Draw / Type / Upload / Saved Library) ==================== */
let sigCanvas, sigCtx, sigDrawing = false;

function loadSavedSigs() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_SIGS_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveSigToLibrary(dataUrl) {
  const list = loadSavedSigs();
  if (!list.includes(dataUrl)) {
    list.unshift(dataUrl);
    if (list.length > 4) list.pop();
    try { localStorage.setItem(SAVED_SIGS_KEY, JSON.stringify(list)); } catch {}
  }
  renderSavedSigs();
}

function renderSavedSigs() {
  const wrap = document.getElementById('sig-saved-list');
  if (!wrap) return;
  const list = loadSavedSigs();
  wrap.innerHTML = '';
  if (!list.length) {
    wrap.innerHTML = '<div class="text-[11px] text-slate-400">No saved signatures yet.</div>';
    return;
  }
  list.forEach((url, idx) => {
    const item = document.createElement('div');
    item.className = 'relative group rounded-xl border border-slate-200 bg-white p-1.5 cursor-pointer hover:border-indigo-500';
    item.innerHTML = `<img src="${url}" alt="Saved signature" class="h-10 w-full object-contain" /><button type="button" class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-bold opacity-0 group-hover:opacity-100">×</button>`;
    item.addEventListener('click', () => insertSignatureDataUrl(url));
    item.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      const next = loadSavedSigs().filter((_, i) => i !== idx);
      try { localStorage.setItem(SAVED_SIGS_KEY, JSON.stringify(next)); } catch {}
      renderSavedSigs();
    });
    wrap.appendChild(item);
  });
}

function insertSignatureDataUrl(dataUrl) {
  pushHistory();
  const annot = {
    id: nextUid('sig'),
    type: 'image',
    label: 'Signature',
    dataUrl,
    x: 0.32,
    y: 0.72,
    w: 0.28,
    h: 0.1,
    aspectRatio: 2.8,
    opacity: 1,
  };
  draftAnnotations.push(annot);
  selectedId = annot.id;
  document.getElementById('sig-modal')?.classList.add('hidden');
  setActiveTool('select');
  redrawAll();
  syncInspector();
  showToast('Signature inserted — drag to position or resize.', 'success', 2500);
}

function initSignatureStudio() {
  sigCanvas = document.getElementById('sig-pad-canvas');
  if (!sigCanvas) return;
  sigCtx = sigCanvas.getContext('2d');
  sigCtx.strokeStyle = '#1e1b4b';
  sigCtx.lineWidth = 2.8;
  sigCtx.lineCap = 'round';

  const getSigPos = (e) => {
    const r = sigCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (sigCanvas.width / r.width), y: (e.clientY - r.top) * (sigCanvas.height / r.height) };
  };

  sigCanvas.addEventListener('pointerdown', (e) => {
    sigDrawing = true;
    const p = getSigPos(e);
    sigCtx.beginPath();
    sigCtx.moveTo(p.x, p.y);
  });
  sigCanvas.addEventListener('pointermove', (e) => {
    if (!sigDrawing) return;
    const p = getSigPos(e);
    sigCtx.lineTo(p.x, p.y);
    sigCtx.stroke();
  });
  sigCanvas.addEventListener('pointerup', () => { sigDrawing = false; });
  sigCanvas.addEventListener('pointercancel', () => { sigDrawing = false; });

  document.getElementById('btn-sig-clear')?.addEventListener('click', () => sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height));
  document.getElementById('btn-sig-cancel')?.addEventListener('click', () => document.getElementById('sig-modal')?.classList.add('hidden'));

  document.getElementById('btn-sig-type-apply')?.addEventListener('click', () => {
    const typed = (document.getElementById('sig-type-input')?.value || '').trim();
    if (!typed) return;
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    sigCtx.font = 'italic 44px Georgia, serif';
    sigCtx.fillStyle = '#1e1b4b';
    sigCtx.fillText(typed, 22, 95);
  });

  const sigFileInput = document.getElementById('sig-upload-input');
  document.getElementById('btn-sig-upload')?.addEventListener('click', () => { sigFileInput.value = ''; sigFileInput.click(); });
  sigFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = await readImageAsCompatibleDataUrl(file);
    saveSigToLibrary(url);
    insertSignatureDataUrl(url);
  });

  document.getElementById('btn-sig-insert')?.addEventListener('click', () => {
    const dataUrl = sigCanvas.toDataURL('image/png');
    saveSigToLibrary(dataUrl);
    insertSignatureDataUrl(dataUrl);
  });

  renderSavedSigs();
}

function openSignatureModal() {
  renderSavedSigs();
  document.getElementById('sig-modal')?.classList.remove('hidden');
}

function readImageAsCompatibleDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (file.type === 'image/png' || file.type === 'image/jpeg') return resolve(reader.result);
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        c.getContext('2d').drawImage(img, 0, 0);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getImageDimensions(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.width, height: img.height });
    img.onerror = () => resolve({ width: 300, height: 200 });
    img.src = dataUrl;
  });
}

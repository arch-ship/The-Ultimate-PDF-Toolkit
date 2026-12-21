import { state } from './state.js';
import { showToast } from './utils.js';
import { renderWorkspace } from './pdf-core.js';

/**
 * Interactive PDF Page Editor Modal.
 * Supports: Add Text, Whiteout, Black Redaction, Freehand Pen, Highlighter,
 * Status Stamps (APPROVED / DRAFT / CONFIDENTIAL), and Signature Pad (draw/type/upload).
 * Annotations are stored as normalized (0..1) coordinates and baked losslessly on export via pdf-lib.
 */
let activeTool = 'text'; // 'text' | 'whiteout' | 'redact' | 'pen' | 'highlight' | 'stamp' | 'signature'
let activeColor = '#4f46e5';
let drawing = false;
let currentStroke = null;
let dragStart = null;
let draftAnnotations = [];
let bgCanvas, overlayCanvas, bgCtx, overlayCtx;

export function initPdfEditor() {
  bgCanvas = document.getElementById('editor-bg-canvas');
  overlayCanvas = document.getElementById('editor-overlay-canvas');
  if (!bgCanvas || !overlayCanvas) return;

  bgCtx = bgCanvas.getContext('2d');
  overlayCtx = overlayCanvas.getContext('2d');

  // Tool buttons
  document.querySelectorAll('[data-editor-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTool = btn.dataset.editorTool;
      document.querySelectorAll('[data-editor-tool]').forEach((b) => {
        const isActive = b.dataset.editorTool === activeTool;
        b.classList.toggle('bg-brand-600', isActive);
        b.classList.toggle('text-white', isActive);
        b.classList.toggle('bg-slate-100', !isActive);
        b.classList.toggle('text-slate-700', !isActive);
      });
      document.getElementById('editor-text-opts')?.classList.toggle('hidden', activeTool !== 'text');
      document.getElementById('editor-stamp-opts')?.classList.toggle('hidden', activeTool !== 'stamp');
      if (activeTool === 'signature') openSignatureModal();
    });
  });

  document.getElementById('editor-color')?.addEventListener('input', (e) => { activeColor = e.target.value; });

  document.getElementById('btn-editor-undo')?.addEventListener('click', () => {
    draftAnnotations.pop();
    redrawAnnotations();
  });

  document.getElementById('btn-editor-clear')?.addEventListener('click', () => {
    draftAnnotations = [];
    redrawAnnotations();
  });

  document.getElementById('btn-editor-cancel')?.addEventListener('click', closeEditorModal);
  document.getElementById('btn-editor-save')?.addEventListener('click', saveEditorChanges);

  // Canvas pointer events
  overlayCanvas.addEventListener('pointerdown', onPointerDown);
  overlayCanvas.addEventListener('pointermove', onPointerMove);
  overlayCanvas.addEventListener('pointerup', onPointerUp);
  overlayCanvas.addEventListener('pointercancel', onPointerUp);

  initSignaturePad();
}

export async function openPageEditor(pageId) {
  const pageObj = state.pages.find((p) => p.id === pageId);
  if (!pageObj) return;

  state.editingPageId = pageId;
  draftAnnotations = JSON.parse(JSON.stringify(pageObj.annotations || []));

  const modal = document.getElementById('page-editor-modal');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  const pageIdx = state.pages.indexOf(pageObj);
  document.getElementById('editor-page-title').textContent = `Edit Page #${pageIdx + 1}`;

  if (pageObj.blankPage) {
    bgCanvas.width = 595;
    bgCanvas.height = 842;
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
    pdfPage.cleanup();
  }

  overlayCanvas.width = bgCanvas.width;
  overlayCanvas.height = bgCanvas.height;
  redrawAnnotations();
}

function closeEditorModal() {
  state.editingPageId = null;
  document.getElementById('page-editor-modal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function saveEditorChanges() {
  const pageObj = state.pages.find((p) => p.id === state.editingPageId);
  if (pageObj) {
    pageObj.annotations = draftAnnotations;
    renderWorkspace();
    showToast('Saved page annotations. They will bake into exported PDFs.', 'success');
  }
  closeEditorModal();
}

function getNormPos(e) {
  const rect = overlayCanvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
  };
}

function onPointerDown(e) {
  const pos = getNormPos(e);

  if (activeTool === 'text') {
    const input = document.getElementById('editor-text-value');
    const txt = (input?.value || '').trim();
    if (!txt) {
      showToast('Type text in the box above, then click on the page to place it.', 'warning', 2500);
      input?.focus();
      return;
    }
    const size = parseInt(document.getElementById('editor-text-size')?.value || '18', 10);
    draftAnnotations.push({ type: 'text', x: pos.x, y: pos.y, text: txt, size, color: activeColor });
    redrawAnnotations();
    return;
  }

  if (activeTool === 'stamp') {
    const stampTxt = document.getElementById('editor-stamp-value')?.value || 'APPROVED';
    const stampColors = { APPROVED: '#059669', DRAFT: '#d97706', CONFIDENTIAL: '#dc2626', PAID: '#4f46e5' };
    draftAnnotations.push({
      type: 'stamp',
      x: pos.x,
      y: pos.y,
      text: stampTxt,
      size: 24,
      color: stampColors[stampTxt] || '#dc2626',
      opacity: 0.85,
    });
    redrawAnnotations();
    return;
  }

  if (activeTool === 'pen' || activeTool === 'highlight') {
    drawing = true;
    currentStroke = {
      type: activeTool,
      color: activeTool === 'highlight' ? '#facc15' : activeColor,
      thickness: activeTool === 'highlight' ? 16 : 3,
      points: [pos],
    };
    draftAnnotations.push(currentStroke);
    overlayCanvas.setPointerCapture(e.pointerId);
    redrawAnnotations();
    return;
  }

  if (activeTool === 'whiteout' || activeTool === 'redact') {
    drawing = true;
    dragStart = pos;
    overlayCanvas.setPointerCapture(e.pointerId);
  }
}

function onPointerMove(e) {
  if (!drawing) return;
  const pos = getNormPos(e);

  if (currentStroke) {
    currentStroke.points.push(pos);
    redrawAnnotations();
    return;
  }

  if (dragStart && (activeTool === 'whiteout' || activeTool === 'redact')) {
    redrawAnnotations();
    const x = Math.min(dragStart.x, pos.x) * overlayCanvas.width;
    const y = Math.min(dragStart.y, pos.y) * overlayCanvas.height;
    const w = Math.abs(pos.x - dragStart.x) * overlayCanvas.width;
    const h = Math.abs(pos.y - dragStart.y) * overlayCanvas.height;
    overlayCtx.save();
    overlayCtx.fillStyle = activeTool === 'redact' ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.92)';
    overlayCtx.strokeStyle = activeTool === 'redact' ? '#000' : '#6366f1';
    overlayCtx.lineWidth = 1.5;
    overlayCtx.fillRect(x, y, w, h);
    overlayCtx.strokeRect(x, y, w, h);
    overlayCtx.restore();
  }
}

function onPointerUp(e) {
  if (!drawing) return;
  const pos = getNormPos(e);
  if (dragStart && (activeTool === 'whiteout' || activeTool === 'redact')) {
    const w = Math.abs(pos.x - dragStart.x);
    const h = Math.abs(pos.y - dragStart.y);
    if (w > 0.01 && h > 0.01) {
      draftAnnotations.push({
        type: activeTool,
        x: Math.min(dragStart.x, pos.x),
        y: Math.min(dragStart.y, pos.y),
        w,
        h,
        color: activeTool === 'redact' ? '#000000' : '#ffffff',
        opacity: 1,
      });
    }
  }
  drawing = false;
  currentStroke = null;
  dragStart = null;
  redrawAnnotations();
}

function redrawAnnotations() {
  const cw = overlayCanvas.width;
  const ch = overlayCanvas.height;
  overlayCtx.clearRect(0, 0, cw, ch);

  for (const a of draftAnnotations) {
    overlayCtx.save();
    if (a.type === 'whiteout' || a.type === 'redact' || a.type === 'rect') {
      overlayCtx.fillStyle = a.color || (a.type === 'redact' ? '#000000' : '#ffffff');
      overlayCtx.fillRect(a.x * cw, a.y * ch, a.w * cw, a.h * ch);
    } else if (a.type === 'text' || a.type === 'stamp') {
      const px = Math.max(10, Math.round((a.size || 18) * (cw / 595)));
      overlayCtx.font = `bold ${px}px Inter, Helvetica, Arial, sans-serif`;
      overlayCtx.fillStyle = a.color || '#111827';
      overlayCtx.globalAlpha = a.opacity ?? 1;
      overlayCtx.textBaseline = 'top';
      overlayCtx.fillText(a.text || '', a.x * cw, a.y * ch);
    } else if (a.type === 'image' && a.dataUrl) {
      const img = new Image();
      img.onload = () => overlayCtx.drawImage(img, a.x * cw, a.y * ch, a.w * cw, a.h * ch);
      img.src = a.dataUrl;
    } else if ((a.type === 'pen' || a.type === 'highlight') && a.points?.length > 1) {
      overlayCtx.strokeStyle = a.color || '#4f46e5';
      overlayCtx.lineWidth = (a.thickness || 3) * (cw / 595);
      overlayCtx.lineCap = 'round';
      overlayCtx.lineJoin = 'round';
      overlayCtx.globalAlpha = a.type === 'highlight' ? 0.35 : 1;
      overlayCtx.beginPath();
      overlayCtx.moveTo(a.points[0].x * cw, a.points[0].y * ch);
      for (let i = 1; i < a.points.length; i++) {
        overlayCtx.lineTo(a.points[i].x * cw, a.points[i].y * ch);
      }
      overlayCtx.stroke();
    }
    overlayCtx.restore();
  }
}

/* Signature Pad sub-modal */
let sigCanvas, sigCtx, sigDrawing = false;

function initSignaturePad() {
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

  document.getElementById('btn-sig-clear')?.addEventListener('click', () => {
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
  });
  document.getElementById('btn-sig-cancel')?.addEventListener('click', () => {
    document.getElementById('sig-modal')?.classList.add('hidden');
  });
  document.getElementById('btn-sig-insert')?.addEventListener('click', () => {
    const dataUrl = sigCanvas.toDataURL('image/png');
    draftAnnotations.push({ type: 'image', dataUrl, x: 0.3, y: 0.72, w: 0.28, h: 0.1, opacity: 1 });
    document.getElementById('sig-modal')?.classList.add('hidden');
    redrawAnnotations();
    showToast('Signature placed near bottom of page.', 'success', 2500);
  });
  document.getElementById('btn-sig-type-apply')?.addEventListener('click', () => {
    const typed = (document.getElementById('sig-type-input')?.value || '').trim();
    if (!typed) return;
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    sigCtx.font = 'italic 42px Georgia, serif';
    sigCtx.fillStyle = '#1e1b4b';
    sigCtx.fillText(typed, 24, 92);
  });
}

function openSignatureModal() {
  document.getElementById('sig-modal')?.classList.remove('hidden');
}

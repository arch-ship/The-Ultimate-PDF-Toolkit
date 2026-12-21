import { state } from './state.js';
import {
  showToast, showProgress, updateProgress, hideProgress, yieldToMain,
  sanitizeFilePrefix, sanitizeExcelPdfName, padIndex, formatBytes, hexToRgbNormalized
} from './utils.js';

function parseExcelColumnInput(raw) {
  const val = String(raw || '').trim().toUpperCase();
  if (!val) return null;
  if (/^\d+$/.test(val)) {
    const num = parseInt(val, 10);
    return num >= 1 && num <= 16384 ? num - 1 : null;
  }
  if (/^[A-Z]{1,3}$/.test(val)) {
    let colIndex = 0;
    for (let i = 0; i < val.length; i++) colIndex = colIndex * 26 + (val.charCodeAt(i) - 64);
    return colIndex >= 1 && colIndex <= 16384 ? colIndex - 1 : null;
  }
  return null;
}

function colIndexToLetter(colIdx) {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || 'A';
}

export function makeUniquePdfFilename(baseName, usedLowerSet) {
  let candidate = `${baseName}.pdf`;
  let counter = 2;
  while (usedLowerSet.has(candidate.toLowerCase())) {
    candidate = `${baseName}_${counter}.pdf`;
    counter++;
  }
  usedLowerSet.add(candidate.toLowerCase());
  return candidate;
}

export function clearLastSplitResults() {
  state.lastSplitResults = [];
  state.lastZipBlob = null;
  state.lastZipFilename = '';
  document.getElementById('split-results-container')?.classList.add('hidden');
  const list = document.getElementById('split-results-list');
  if (list) list.innerHTML = '';
}

export function extractNamesFromExcel() {
  state.excelNames = [];
  const configPanel = document.getElementById('excel-config-panel');
  const clearBtn = document.getElementById('btn-clear-excel');
  const uploadLabel = document.getElementById('excel-upload-btn-label');
  const errEl = document.getElementById('excel-error-msg');
  const statusBox = document.getElementById('excel-status-box');
  const summaryEl = document.getElementById('excel-count-summary');
  const previewEl = document.getElementById('excel-names-preview');

  if (!state.excelWorkbook || !state.excelSheetName) {
    configPanel?.classList.add('hidden');
    clearBtn?.classList.add('hidden');
    if (uploadLabel) uploadLabel.textContent = 'Upload Excel / CSV Name List';
    updateSplitPreviews();
    return;
  }

  const colIdx = parseExcelColumnInput(document.getElementById('input-excel-col')?.value);
  const startRow = parseInt(document.getElementById('input-excel-row')?.value, 10);

  if (colIdx === null) {
    if (errEl) { errEl.textContent = 'Enter a valid column letter (A, B...) or number (1, 2...).'; errEl.classList.remove('hidden'); }
    statusBox?.classList.add('hidden');
    updateSplitPreviews();
    return;
  }
  if (!Number.isInteger(startRow) || startRow < 1) {
    if (errEl) { errEl.textContent = 'Enter a valid start row number (1 or greater).'; errEl.classList.remove('hidden'); }
    statusBox?.classList.add('hidden');
    updateSplitPreviews();
    return;
  }

  errEl?.classList.add('hidden');
  statusBox?.classList.remove('hidden');
  state.excelStartCol = colIndexToLetter(colIdx);
  state.excelStartRow = startRow;

  const sheet = state.excelWorkbook.Sheets[state.excelSheetName];
  if (!sheet || !sheet['!ref']) {
    if (summaryEl) summaryEl.textContent = 'Selected sheet is empty.';
    if (previewEl) previewEl.innerHTML = '';
    updateSplitPreviews();
    return;
  }

  const range = window.XLSX.utils.decode_range(sheet['!ref']);
  const names = [];
  for (let r = startRow - 1; r <= range.e.r; r++) {
    const cell = sheet[window.XLSX.utils.encode_cell({ c: colIdx, r })];
    const rawVal = cell ? (cell.w !== undefined ? cell.w : cell.v) : '';
    const cleaned = sanitizeExcelPdfName(rawVal);
    if (cleaned) names.push(cleaned);
  }

  state.excelNames = names;
  const cellRef = `${state.excelStartCol}${startRow}`;
  if (summaryEl) {
    summaryEl.textContent = names.length > 0
      ? `Found ${names.length} ${names.length === 1 ? 'name' : 'names'} from ${cellRef}`
      : `No non-empty cells from ${cellRef}`;
  }

  if (previewEl) {
    previewEl.innerHTML = '';
    const used = new Set();
    names.slice(0, 3).forEach((name, idx) => {
      const li = document.createElement('li');
      li.className = 'truncate';
      li.textContent = `${idx + 1}. ${makeUniquePdfFilename(name, used)}`;
      previewEl.appendChild(li);
    });
    if (names.length > 3) {
      const more = document.createElement('li');
      more.className = 'text-emerald-700/80 font-semibold';
      more.textContent = `+ ${names.length - 3} more...`;
      previewEl.appendChild(more);
    }
  }

  updateSplitPreviews();
}

export async function handleExcelFile(file) {
  if (!file || !window.XLSX) {
    showToast('Excel parser library is still loading.', 'error');
    return;
  }
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
    showToast(`"${file.name}" is not a valid .xlsx, .xls, or .csv file.`, 'error');
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(buffer, { type: 'array' });
    if (!workbook.SheetNames?.length) {
      showToast('Spreadsheet contains no readable sheets.', 'error');
      return;
    }

    state.excelWorkbook = workbook;
    state.excelFileName = file.name;
    state.excelSheetName = workbook.SheetNames[0];

    const selectEl = document.getElementById('select-excel-sheet');
    if (selectEl) {
      selectEl.innerHTML = '';
      workbook.SheetNames.forEach((n) => {
        const opt = document.createElement('option');
        opt.value = n;
        opt.textContent = n;
        selectEl.appendChild(opt);
      });
    }
    document.getElementById('excel-sheet-row')?.classList.toggle('hidden', workbook.SheetNames.length <= 1);
    document.getElementById('excel-upload-btn-label').textContent = file.name;
    document.getElementById('btn-clear-excel')?.classList.remove('hidden');
    document.getElementById('excel-config-panel')?.classList.remove('hidden');

    extractNamesFromExcel();
    showToast(`Loaded "${file.name}" (${state.excelNames.length} names).`, 'success');
  } catch {
    showToast(`Could not parse "${file.name}".`, 'error');
  }
}

export function clearExcelData(silent = false) {
  state.excelWorkbook = null;
  state.excelFileName = '';
  state.excelSheetName = '';
  state.excelNames = [];
  const input = document.getElementById('excel-file-input');
  if (input) input.value = '';
  document.getElementById('excel-config-panel')?.classList.add('hidden');
  document.getElementById('btn-clear-excel')?.classList.add('hidden');
  const label = document.getElementById('excel-upload-btn-label');
  if (label) label.textContent = 'Upload Excel / CSV Name List';
  const prev = document.getElementById('excel-names-preview');
  if (prev) prev.innerHTML = '';
  updateSplitPreviews();
  if (!silent) showToast('Excel name list removed.', 'info', 2500);
}

function syncSliderFill(val, maxVal) {
  const slider = document.getElementById('slider-split-interval');
  if (!slider) return;
  const safeMax = Math.max(1, maxVal);
  const clamped = Math.max(1, Math.min(safeMax, val));
  const pct = safeMax <= 1 ? 100 : ((clamped - 1) / (safeMax - 1)) * 100;
  slider.style.setProperty('--slider-pct', `${pct}%`);
}

export function updateSplitPreviews() {
  const totalPages = state.pages.length;
  const prefixEl = document.getElementById('input-file-prefix');
  const prefix = sanitizeFilePrefix(prefixEl ? prefixEl.value : state.filePrefix);
  state.filePrefix = prefix;

  const inputInt = document.getElementById('input-split-interval');
  const slider = document.getElementById('slider-split-interval');
  const maxLabel = document.getElementById('slider-interval-max');
  const pill = document.getElementById('interval-slider-pill');
  const errMsg = document.getElementById('interval-error-msg');
  const intPrev = document.getElementById('interval-preview-text');
  const extPrev = document.getElementById('extract-preview-text');
  const prefixPrev = document.getElementById('prefix-preview-name');
  const runLabel = document.getElementById('btn-run-split-label');

  if (!inputInt || !slider) return;

  const maxPages = Math.max(1, totalPages);
  inputInt.max = String(maxPages);
  slider.max = String(maxPages);
  if (maxLabel) maxLabel.textContent = `${maxPages} ${maxPages === 1 ? 'pg' : 'pgs'}`;

  let rawInterval = parseInt(inputInt.value, 10);
  if (totalPages > 0 && Number.isInteger(rawInterval) && rawInterval > totalPages) {
    rawInterval = totalPages;
    inputInt.value = String(totalPages);
  }

  const isValid = Number.isInteger(rawInterval) && rawInterval >= 1 && rawInterval <= totalPages;
  if (totalPages === 0) {
    errMsg?.classList.add('hidden');
    if (intPrev) intPrev.textContent = 'Add pages to preview split count';
    if (pill) pill.textContent = '—';
    syncSliderFill(1, 1);
  } else if (!isValid) {
    if (errMsg) { errMsg.textContent = `Enter a number between 1 and ${totalPages}.`; errMsg.classList.remove('hidden'); }
    if (intPrev) intPrev.textContent = 'Invalid interval';
    if (pill) pill.textContent = 'Invalid';
  } else {
    errMsg?.classList.add('hidden');
    state.splitInterval = rawInterval;
    slider.value = String(rawInterval);
    syncSliderFill(rawInterval, totalPages);
    if (pill) pill.textContent = `${rawInterval} ${rawInterval === 1 ? 'page' : 'pages'} / file`;

    const numFiles = Math.ceil(totalPages / rawInterval);
    const firstEnd = Math.min(rawInterval, totalPages);
    const rangeStr = firstEnd === 1 ? 'p1' : `p1-${firstEnd}`;
    if (intPrev) intPrev.textContent = `Will generate ${numFiles} PDF ${numFiles === 1 ? 'file' : 'files'}`;

    if (state.splitMode === 'interval') {
      if (prefixPrev) {
        if (state.excelNames.length > 0) {
          const extra = state.excelNames.length < numFiles ? ` (+${numFiles - state.excelNames.length} fallback)` : '';
          prefixPrev.textContent = `Excel 1st: ${state.excelNames[0]}.pdf${extra}`;
        } else {
          prefixPrev.textContent = `Example: ${prefix}_${padIndex(1, numFiles)}_${rangeStr}.pdf`;
        }
      }
      if (runLabel) runLabel.textContent = numFiles > 1 ? `Split & Download ZIP (${numFiles})` : 'Export Split PDF';
    }
  }

  const selectedEntries = state.pages.map((p, idx) => ({ p, seqNum: idx + 1 })).filter((x) => x.p.selected);
  const selCount = selectedEntries.length;

  if (selCount === 0) {
    if (extPrev) extPrev.textContent = 'Check one or more pages to extract';
    if (state.splitMode === 'extract') {
      if (prefixPrev) prefixPrev.textContent = `Example: ${prefix}_selected.pdf`;
      if (runLabel) runLabel.textContent = 'Extract Selected Pages';
    }
  } else if (state.extractMode === 'combined') {
    if (extPrev) extPrev.textContent = `1 combined PDF (${selCount} pages)`;
    if (state.splitMode === 'extract') {
      if (prefixPrev) {
        prefixPrev.textContent = state.excelNames.length > 0
          ? `Excel Name: ${state.excelNames[0]}.pdf`
          : `Example: ${prefix}_extracted_${selCount}p.pdf`;
      }
      if (runLabel) runLabel.textContent = 'Download Combined PDF';
    }
  } else {
    if (extPrev) extPrev.textContent = `${selCount} individual PDF files`;
    if (state.splitMode === 'extract') {
      if (prefixPrev) {
        if (state.excelNames.length > 0) {
          const extra = state.excelNames.length < selCount ? ` (+${selCount - state.excelNames.length} fallback)` : '';
          prefixPrev.textContent = `Excel 1st: ${state.excelNames[0]}.pdf${extra}`;
        } else {
          prefixPrev.textContent = `Example: ${prefix}_${padIndex(1, selCount)}_p${selectedEntries[0].seqNum}.pdf`;
        }
      }
      if (runLabel) runLabel.textContent = selCount > 1 ? `Extract & Download ZIP (${selCount})` : 'Download Extracted PDF';
    }
  }
}

export async function loadSourcePdfLibCache(pageItems) {
  const cache = new Map();
  const uniqueIds = [...new Set(pageItems.map((p) => p.fileId).filter(Boolean))];
  for (const fileId of uniqueIds) {
    const src = state.sourceFiles.get(fileId);
    if (!src) continue;
    const pdfDoc = await window.PDFLib.PDFDocument.load(src.arrayBuffer);

    // Apply any user-edited AcroForm field values before copying pages
    try {
      const form = pdfDoc.getForm();
      const fields = form.getFields();
      for (const f of fields) {
        const key = `${fileId}::${f.getName()}`;
        if (!(key in state.formFieldValues)) continue;
        const val = state.formFieldValues[key];
        const typeName = f.constructor.name;
        if (typeName === 'PDFTextField') {
          f.setText(String(val ?? ''));
        } else if (typeName === 'PDFCheckBox') {
          if (val) f.check();
          else f.uncheck();
        }
      }
    } catch {
      // Document has no AcroForm or unsupported field type
    }

    cache.set(fileId, pdfDoc);
  }
  return cache;
}

/**
 * Losslessly bakes all Pro Editor annotations (text, stamps, whiteout, redaction,
 * rectangles, circles, lines, arrows, freehand pen, highlights, signatures & images)
 * onto a pdf-lib page.
 */
async function bakeAnnotationsOntoPage(outDoc, pdfPage, annotations = []) {
  if (!annotations || annotations.length === 0) return;
  const { width, height } = pdfPage.getSize();
  const fontBold = await outDoc.embedFont(window.PDFLib.StandardFonts.HelveticaBold);
  const fontReg = await outDoc.embedFont(window.PDFLib.StandardFonts.Helvetica);

  for (const a of annotations) {
    const opacity = a.opacity ?? 1;

    if (a.type === 'whiteout' || a.type === 'redact') {
      const rgb = hexToRgbNormalized(a.color || (a.type === 'redact' ? '#000000' : '#ffffff'));
      const x = a.x * width;
      const w = a.w * width;
      const h = a.h * height;
      const y = height - (a.y * height) - h;
      pdfPage.drawRectangle({ x, y, width: w, height: h, color: window.PDFLib.rgb(rgb.r, rgb.g, rgb.b), opacity });
    } else if (a.type === 'rect') {
      const rgb = hexToRgbNormalized(a.color || '#4f46e5');
      const x = a.x * width;
      const w = a.w * width;
      const h = a.h * height;
      const y = height - (a.y * height) - h;
      const opts = {
        x, y, width: w, height: h,
        borderColor: window.PDFLib.rgb(rgb.r, rgb.g, rgb.b),
        borderWidth: (a.thickness || 2.5) * (width / 595),
        borderOpacity: opacity,
      };
      if (a.filled) {
        opts.color = window.PDFLib.rgb(rgb.r, rgb.g, rgb.b);
        opts.opacity = Math.min(opacity, 0.22);
      }
      pdfPage.drawRectangle(opts);
    } else if (a.type === 'circle') {
      const rgb = hexToRgbNormalized(a.color || '#4f46e5');
      const cx = (a.x + a.w / 2) * width;
      const cy = height - (a.y + a.h / 2) * height;
      const rx = Math.max(1, (a.w * width) / 2);
      const ry = Math.max(1, (a.h * height) / 2);
      const opts = {
        x: cx, y: cy, xScale: rx, yScale: ry,
        borderColor: window.PDFLib.rgb(rgb.r, rgb.g, rgb.b),
        borderWidth: (a.thickness || 2.5) * (width / 595),
        borderOpacity: opacity,
      };
      if (a.filled) {
        opts.color = window.PDFLib.rgb(rgb.r, rgb.g, rgb.b);
        opts.opacity = Math.min(opacity, 0.22);
      }
      pdfPage.drawEllipse(opts);
    } else if (a.type === 'line' || a.type === 'arrow') {
      const rgb = hexToRgbNormalized(a.color || '#4f46e5');
      const x1 = a.x * width;
      const y1 = height - a.y * height;
      const x2 = (a.x2 ?? (a.x + a.w)) * width;
      const y2 = height - (a.y2 ?? (a.y + a.h)) * height;
      const thickness = (a.thickness || 2.5) * (width / 595);
      const col = window.PDFLib.rgb(rgb.r, rgb.g, rgb.b);
      pdfPage.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color: col, opacity });

      if (a.type === 'arrow') {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = Math.max(10, thickness * 4.5);
        for (const offset of [Math.PI / 6, -Math.PI / 6]) {
          pdfPage.drawLine({
            start: { x: x2, y: y2 },
            end: { x: x2 - headLen * Math.cos(angle - offset), y: y2 - headLen * Math.sin(angle - offset) },
            thickness,
            color: col,
            opacity,
          });
        }
      }
    } else if (a.type === 'text' || a.type === 'stamp') {
      const rgb = hexToRgbNormalized(a.color || '#111827');
      const size = Math.max(8, Math.round((a.size || 18) * (width / 595)));
      const x = a.x * width;
      const y = height - (a.y * height) - size;
      const font = (a.bold === false && a.type === 'text') ? fontReg : fontBold;
      pdfPage.drawText(String(a.text || ''), {
        x, y, size, font,
        color: window.PDFLib.rgb(rgb.r, rgb.g, rgb.b),
        opacity,
      });
    } else if (a.type === 'image' && a.dataUrl) {
      try {
        const isPng = a.dataUrl.startsWith('data:image/png');
        const img = isPng ? await outDoc.embedPng(a.dataUrl) : await outDoc.embedJpg(a.dataUrl);
        const w = a.w * width;
        const h = a.h * height;
        const x = a.x * width;
        const y = height - (a.y * height) - h;
        pdfPage.drawImage(img, { x, y, width: w, height: h, opacity });
      } catch {
        // Ignore invalid image data
      }
    } else if ((a.type === 'pen' || a.type === 'highlight') && Array.isArray(a.points) && a.points.length > 1) {
      const rgb = hexToRgbNormalized(a.color || (a.type === 'highlight' ? '#facc15' : '#4f46e5'));
      const thickness = (a.thickness || (a.type === 'highlight' ? 14 : 3)) * (width / 595);
      const op = a.type === 'highlight' ? 0.35 : opacity;
      for (let i = 1; i < a.points.length; i++) {
        const p1 = a.points[i - 1];
        const p2 = a.points[i];
        pdfPage.drawLine({
          start: { x: p1.x * width, y: height - p1.y * height },
          end: { x: p2.x * width, y: height - p2.y * height },
          thickness,
          color: window.PDFLib.rgb(rgb.r, rgb.g, rgb.b),
          opacity: op,
        });
      }
    }
  }
}

export async function buildPdfBlobFromPageItems(pageItems, sourceCache, numberingConfig) {
  const outDoc = await window.PDFLib.PDFDocument.create();
  const fontReg = await outDoc.embedFont(window.PDFLib.StandardFonts.Helvetica);
  const fontBold = await outDoc.embedFont(window.PDFLib.StandardFonts.HelveticaBold);

  if (state.metadata.title) outDoc.setTitle(state.metadata.title);
  if (state.metadata.author) outDoc.setAuthor(state.metadata.author);
  if (state.metadata.subject) outDoc.setSubject(state.metadata.subject);

  for (let i = 0; i < pageItems.length; i++) {
    const item = pageItems[i];
    let targetPage;

    if (item.blankPage) {
      targetPage = outDoc.addPage([item.blankPage.width, item.blankPage.height]);
    } else {
      const srcDoc = sourceCache.get(item.fileId);
      if (!srcDoc) continue;
      const [copiedPage] = await outDoc.copyPages(srcDoc, [item.originalPageIndex]);
      targetPage = outDoc.addPage(copiedPage);
    }

    if (item.rotation !== 0) {
      const currentAngle = targetPage.getRotation().angle || 0;
      targetPage.setRotation(window.PDFLib.degrees((currentAngle + item.rotation) % 360));
    }

    await bakeAnnotationsOntoPage(outDoc, targetPage, item.annotations);

    if (state.watermark.enabled && state.watermark.text.trim()) {
      const { width, height } = targetPage.getSize();
      const rgb = hexToRgbNormalized(state.watermark.color);
      const wmText = state.watermark.text.trim();
      const size = Math.max(12, Math.min(120, Number(state.watermark.fontSize) || 48));
      const tw = fontBold.widthOfTextAtSize(wmText, size);
      targetPage.drawText(wmText, {
        x: Math.max(20, (width - tw * 0.7) / 2),
        y: height / 2,
        size,
        font: fontBold,
        color: window.PDFLib.rgb(rgb.r, rgb.g, rgb.b),
        opacity: Math.max(0.05, Math.min(1, Number(state.watermark.opacity) || 0.22)),
        rotate: window.PDFLib.degrees(Number(state.watermark.angle) || -35),
      });
    }

    if (numberingConfig && numberingConfig.enabled) {
      const label = `Page ${numberingConfig.startNumber + i} of ${numberingConfig.totalNumber}`;
      const fontSize = 10;
      const tw = fontReg.widthOfTextAtSize(label, fontSize);
      const { width } = targetPage.getSize();
      targetPage.drawText(label, {
        x: Math.max(16, (width - tw) / 2),
        y: 18,
        size: fontSize,
        font: fontReg,
        color: window.PDFLib.rgb(0.24, 0.27, 0.34),
      });
    }
  }

  let bytes = await outDoc.save();
  if (state.flattenOutput) {
    bytes = await flattenPdfBytes(bytes, 1.35, 0.82);
  }
  return new Blob([bytes], { type: 'application/pdf' });
}

export async function flattenPdfBytes(pdfBytes, renderScale = 1.35, jpegQuality = 0.82) {
  const pdfJsDoc = await window.pdfjsLib.getDocument({ data: pdfBytes.slice(0) }).promise;
  const flatDoc = await window.PDFLib.PDFDocument.create();
  if (state.metadata.title) flatDoc.setTitle(state.metadata.title);
  if (state.metadata.author) flatDoc.setAuthor(state.metadata.author);

  for (let p = 1; p <= pdfJsDoc.numPages; p++) {
    const pdfPage = await pdfJsDoc.getPage(p);
    const baseVp = pdfPage.getViewport({ scale: 1 });
    const renderVp = pdfPage.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(renderVp.width));
    canvas.height = Math.max(1, Math.floor(renderVp.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await pdfPage.render({ canvasContext: ctx, viewport: renderVp }).promise;
    pdfPage.cleanup();

    const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    const jpgImg = await flatDoc.embedJpg(dataUrl);
    const outPage = flatDoc.addPage([baseVp.width, baseVp.height]);
    outPage.drawImage(jpgImg, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
    canvas.width = 0;
    canvas.height = 0;
    await yieldToMain();
  }

  pdfJsDoc.destroy();
  return flatDoc.save();
}

export async function exportMergedPdf() {
  if (state.isBusy) return;
  if (state.pages.length === 0) {
    showToast('Add at least one PDF before exporting.', 'warning');
    return;
  }

  try {
    showProgress('Preparing merged PDF...', 15, `Loading ${state.sourceFiles.size} source file(s)...`);
    await yieldToMain();
    const cache = await loadSourcePdfLibCache(state.pages);
    updateProgress(`Copying ${state.pages.length} pages...`, 55, state.flattenOutput ? 'Flattening for privacy...' : 'Lossless vector copy...');
    await yieldToMain();

    const blob = await buildPdfBlobFromPageItems(state.pages, cache, {
      enabled: state.addPageNumbers,
      startNumber: 1,
      totalNumber: state.pages.length,
    });

    const filename = `${sanitizeFilePrefix(state.filePrefix)}_merged.pdf`;
    window.saveAs(blob, filename);
    hideProgress();
    showToast(`Downloaded "${filename}" (${formatBytes(blob.size)}).`, 'success');
  } catch (err) {
    console.error(err);
    hideProgress();
    showToast('Failed to export merged PDF.', 'error');
  }
}

export async function runSmartSplit() {
  if (state.isBusy) return;
  if (state.pages.length === 0) {
    showToast('Add at least one PDF before splitting.', 'warning');
    return;
  }

  const prefix = sanitizeFilePrefix(state.filePrefix);
  const chunks = [];
  const usedNames = new Set();

  const resolveName = (index, fallback) => makeUniquePdfFilename(state.excelNames[index] || fallback, usedNames);

  if (state.splitMode === 'interval') {
    const interval = parseInt(document.getElementById('input-split-interval')?.value, 10);
    if (!Number.isInteger(interval) || interval < 1 || interval > state.pages.length) {
      showToast(`Enter a valid split interval between 1 and ${state.pages.length}.`, 'warning');
      return;
    }

    const totalChunks = Math.ceil(state.pages.length / interval);
    for (let c = 0; c < totalChunks; c++) {
      const start = c * interval;
      const end = Math.min(start + interval, state.pages.length);
      const slice = state.pages.slice(start, end);
      const rangeLabel = (start + 1 === end) ? `p${start + 1}` : `p${start + 1}-${end}`;
      chunks.push({
        filename: resolveName(c, `${prefix}_${padIndex(c + 1, totalChunks)}_${rangeLabel}`),
        rangeLabel,
        items: slice,
        startNum: state.resetNumberingPerSplit ? 1 : start + 1,
        totalNum: state.resetNumberingPerSplit ? slice.length : state.pages.length,
      });
    }
  } else {
    const selected = state.pages.map((p, idx) => ({ p, seqNum: idx + 1 })).filter((x) => x.p.selected);
    if (selected.length === 0) {
      showToast('Select at least one page to extract.', 'warning');
      return;
    }

    if (state.extractMode === 'combined') {
      const items = selected.map((x) => x.p);
      chunks.push({
        filename: resolveName(0, `${prefix}_extracted_${items.length}p`),
        rangeLabel: `${items.length} selected pages`,
        items,
        startNum: 1,
        totalNum: items.length,
      });
    } else {
      selected.forEach((entry, idx) => {
        const rangeLabel = `p${entry.seqNum}`;
        chunks.push({
          filename: resolveName(idx, `${prefix}_${padIndex(idx + 1, selected.length)}_${rangeLabel}`),
          rangeLabel,
          items: [entry.p],
          startNum: state.resetNumberingPerSplit ? 1 : idx + 1,
          totalNum: state.resetNumberingPerSplit ? 1 : selected.length,
        });
      });
    }
  }

  try {
    showProgress('Loading source PDFs...', 8);
    await yieldToMain();
    const cache = await loadSourcePdfLibCache(chunks.flatMap((c) => c.items));
    const generated = [];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      updateProgress(`Generating PDF ${i + 1} of ${chunks.length}...`, 10 + Math.round(((i + 1) / chunks.length) * 70), chunk.filename);
      await yieldToMain();

      const blob = await buildPdfBlobFromPageItems(chunk.items, cache, {
        enabled: state.addPageNumbers,
        startNumber: chunk.startNum,
        totalNumber: chunk.totalNum,
      });
      generated.push({ filename: chunk.filename, blob, rangeLabel: chunk.rangeLabel, pageCount: chunk.items.length });
    }

    state.lastSplitResults = generated;

    if (generated.length === 1) {
      state.lastZipBlob = null;
      state.lastZipFilename = '';
      window.saveAs(generated[0].blob, generated[0].filename);
      hideProgress();
      renderSplitResultsList();
      showToast(`Downloaded "${generated[0].filename}" (${formatBytes(generated[0].blob.size)}).`, 'success');
    } else {
      updateProgress('Compressing ZIP...', 85, `Bundling ${generated.length} PDFs...`);
      await yieldToMain();
      const zip = new window.JSZip();
      for (const item of generated) zip.file(item.filename, item.blob);
      const zipBlob = await zip.generateAsync(
        { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } },
        (meta) => updateProgress('Compressing ZIP...', 85 + Math.round((meta.percent / 100) * 14), `${Math.round(meta.percent)}%`)
      );
      const zipName = `${prefix}_split_${generated.length}_files.zip`;
      state.lastZipBlob = zipBlob;
      state.lastZipFilename = zipName;
      window.saveAs(zipBlob, zipName);
      hideProgress();
      renderSplitResultsList();
      showToast(`Downloaded "${zipName}" with ${generated.length} PDFs.`, 'success');
    }
  } catch (err) {
    console.error(err);
    hideProgress();
    showToast('Error while splitting PDF.', 'error');
  }
}

export function renderSplitResultsList() {
  const container = document.getElementById('split-results-container');
  const list = document.getElementById('split-results-list');
  const summary = document.getElementById('split-results-summary');
  const zipBtn = document.getElementById('btn-redownload-zip');
  if (!container || !list) return;

  if (!state.lastSplitResults.length) {
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');
  if (summary) summary.textContent = `Generated Files (${state.lastSplitResults.length})`;
  zipBtn?.classList.toggle('hidden', !state.lastZipBlob);

  list.innerHTML = '';
  state.lastSplitResults.forEach((item, idx) => {
    const li = document.createElement('li');
    li.className = 'flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80';
    const meta = document.createElement('div');
    meta.className = 'min-w-0 flex-1';
    meta.innerHTML = `<div class="text-xs font-bold text-slate-800 truncate"></div><div class="text-[11px] text-slate-500"></div>`;
    meta.children[0].textContent = item.filename;
    meta.children[1].textContent = `${item.rangeLabel} • ${formatBytes(item.blob.size)}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.splitIdx = String(idx);
    btn.className = 'btn-tactile touch-target px-3 py-1.5 rounded-xl bg-white hover:bg-brand-50 border border-slate-200 hover:border-brand-300 text-brand-700 text-xs font-bold shrink-0';
    btn.textContent = 'Download';

    li.append(meta, btn);
    list.appendChild(li);
  });
}

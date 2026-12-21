import { state } from './state.js';
import { showToast, showProgress, updateProgress, hideProgress, yieldToMain, formatBytes, sanitizeFilePrefix } from './utils.js';
import { loadSourcePdfLibCache, buildPdfBlobFromPageItems, flattenPdfBytes } from './pdf-split-merge.js';

/**
 * Image ↔ PDF Converter, PDF Compressor, and Privacy Flatten utilities.
 */
export function initPdfToolsStudio() {
  // 1. Images -> PDF
  const imgInput = document.getElementById('tool-img-to-pdf-input');
  const btnImgToPdf = document.getElementById('btn-tool-img-to-pdf');
  const imgListEl = document.getElementById('tool-img-list');
  const btnExportImgPdf = document.getElementById('btn-export-img-pdf');
  let queuedImages = [];

  btnImgToPdf?.addEventListener('click', () => {
    imgInput.value = '';
    imgInput.click();
  });

  imgInput?.addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []).filter((f) => /^image\/(jpeg|png|webp)$/i.test(f.type));
    if (!files.length) {
      showToast('Please select JPG, PNG, or WebP images.', 'warning');
      return;
    }
    queuedImages = queuedImages.concat(files);
    renderImgList();
  });

  function renderImgList() {
    if (!imgListEl) return;
    imgListEl.innerHTML = '';
    if (!queuedImages.length) {
      btnExportImgPdf?.setAttribute('disabled', 'true');
      return;
    }
    btnExportImgPdf?.removeAttribute('disabled');
    queuedImages.forEach((f, idx) => {
      const chip = document.createElement('span');
      chip.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold';
      chip.textContent = `${idx + 1}. ${f.name.slice(0, 22)}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'text-rose-500 hover:text-rose-700 font-bold ml-1';
      rm.textContent = '×';
      rm.addEventListener('click', () => {
        queuedImages.splice(idx, 1);
        renderImgList();
      });
      chip.appendChild(rm);
      imgListEl.appendChild(chip);
    });
  }

  btnExportImgPdf?.addEventListener('click', async () => {
    if (!queuedImages.length || !window.PDFLib) return;
    const fitMode = document.getElementById('tool-img-page-size')?.value || 'a4';
    const margin = parseInt(document.getElementById('tool-img-margin')?.value || '24', 10);

    try {
      showProgress('Converting images to PDF...', 15);
      const pdfDoc = await window.PDFLib.PDFDocument.create();

      for (let i = 0; i < queuedImages.length; i++) {
        const file = queuedImages[i];
        updateProgress(`Embedding image ${i + 1} of ${queuedImages.length}...`, 15 + Math.round(((i + 1) / queuedImages.length) * 75), file.name);
        await yieldToMain();

        const dataUrl = await fileToCompatibleDataUrl(file);
        const img = dataUrl.startsWith('data:image/png')
          ? await pdfDoc.embedPng(dataUrl)
          : await pdfDoc.embedJpg(dataUrl);

        let pw = 595.28, ph = 841.89; // A4
        if (fitMode === 'letter') { pw = 612; ph = 792; }
        else if (fitMode === 'fit') { pw = img.width + margin * 2; ph = img.height + margin * 2; }

        const page = pdfDoc.addPage([pw, ph]);
        const availW = Math.max(10, pw - margin * 2);
        const availH = Math.max(10, ph - margin * 2);
        const scale = Math.min(availW / img.width, availH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        page.drawImage(img, {
          x: (pw - dw) / 2,
          y: (ph - dh) / 2,
          width: dw,
          height: dh,
        });
      }

      const bytes = await pdfDoc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      window.saveAs(blob, `Images_Combined_${queuedImages.length}p.pdf`);
      hideProgress();
      showToast(`Created PDF with ${queuedImages.length} images (${formatBytes(blob.size)}).`, 'success');
    } catch {
      hideProgress();
      showToast('Failed to convert images to PDF.', 'error');
    }
  });

  // 2. PDF -> PNG/JPG ZIP
  document.getElementById('btn-export-pdf-to-imgs')?.addEventListener('click', async () => {
    if (!state.pages.length) {
      showToast('Load a PDF in the PDF Studio tab first.', 'warning');
      return;
    }
    const fmt = document.getElementById('tool-pdf-img-fmt')?.value || 'png';
    const scale = parseFloat(document.getElementById('tool-pdf-img-scale')?.value || '1.8');

    try {
      showProgress('Rendering PDF pages to images...', 5);
      const cache = await loadSourcePdfLibCache(state.pages);
      const mergedBlob = await buildPdfBlobFromPageItems(state.pages, cache, { enabled: false });
      const pdfBytes = new Uint8Array(await mergedBlob.arrayBuffer());
      const pdfJsDoc = await window.pdfjsLib.getDocument({ data: pdfBytes }).promise;
      const zip = new window.JSZip();
      const prefix = sanitizeFilePrefix(state.filePrefix);
      const mime = fmt === 'jpeg' ? 'image/jpeg' : 'image/png';
      const ext = fmt === 'jpeg' ? 'jpg' : 'png';

      for (let p = 1; p <= pdfJsDoc.numPages; p++) {
        updateProgress(`Exporting page ${p} of ${pdfJsDoc.numPages}...`, Math.round((p / pdfJsDoc.numPages) * 85));
        await yieldToMain();
        const page = await pdfJsDoc.getPage(p);
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        page.cleanup();

        const blob = await new Promise((res) => canvas.toBlob(res, mime, 0.9));
        zip.file(`${prefix}_page_${String(p).padStart(2, '0')}.${ext}`, blob);
        canvas.width = 0;
        canvas.height = 0;
      }
      pdfJsDoc.destroy();

      updateProgress('Zipping images...', 92);
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      window.saveAs(zipBlob, `${prefix}_pages_${ext}.zip`);
      hideProgress();
      showToast(`Exported ${state.pages.length} ${ext.toUpperCase()} images in ZIP.`, 'success');
    } catch {
      hideProgress();
      showToast('Failed to export PDF pages as images.', 'error');
    }
  });

  // 3. PDF Compressor (Presets with before/after size readout)
  document.getElementById('btn-run-compress')?.addEventListener('click', async () => {
    if (!state.pages.length) {
      showToast('Load a PDF in the PDF Studio tab first.', 'warning');
      return;
    }
    const preset = document.getElementById('tool-compress-preset')?.value || 'email';
    const config = {
      portal: { scale: 1.0, quality: 0.56, label: 'Portal (<1MB)' },
      email: { scale: 1.3, quality: 0.72, label: 'Email-ready' },
      high: { scale: 1.75, quality: 0.86, label: 'High Quality' },
    }[preset] || { scale: 1.3, quality: 0.72, label: 'Email-ready' };

    try {
      showProgress('Compressing PDF...', 15, `Preset: ${config.label}`);
      await yieldToMain();
      const cache = await loadSourcePdfLibCache(state.pages);
      const origBlob = await buildPdfBlobFromPageItems(state.pages, cache, {
        enabled: state.addPageNumbers,
        startNumber: 1,
        totalNumber: state.pages.length,
      });
      const origBytes = new Uint8Array(await origBlob.arrayBuffer());

      updateProgress('Optimizing page streams...', 55, 'Re-encoding images locally...');
      await yieldToMain();
      const compressedBytes = await flattenPdfBytes(origBytes, config.scale, config.quality);
      const compBlob = new Blob([compressedBytes], { type: 'application/pdf' });

      const resultBox = document.getElementById('compress-result-box');
      if (resultBox) {
        const savedPct = origBlob.size > 0 ? Math.round(((origBlob.size - compBlob.size) / origBlob.size) * 100) : 0;
        resultBox.classList.remove('hidden');
        resultBox.textContent = savedPct >= 0
          ? `Original: ${formatBytes(origBlob.size)} → Compressed: ${formatBytes(compBlob.size)} (${savedPct}% smaller)`
          : `Original: ${formatBytes(origBlob.size)} → Output: ${formatBytes(compBlob.size)} (Already well-optimized)`;
      }

      const filename = `${sanitizeFilePrefix(state.filePrefix)}_compressed.pdf`;
      window.saveAs(compBlob, filename);
      hideProgress();
      showToast(`Downloaded "${filename}" (${formatBytes(compBlob.size)}).`, 'success');
    } catch {
      hideProgress();
      showToast('Failed to compress PDF.', 'error');
    }
  });

  // 4. Watermark controls
  const wmToggle = document.getElementById('wm-enabled');
  const wmPanel = document.getElementById('wm-options-panel');
  wmToggle?.addEventListener('change', (e) => {
    state.watermark.enabled = e.target.checked;
    wmPanel?.classList.toggle('hidden', !e.target.checked);
  });
  document.getElementById('wm-text')?.addEventListener('input', (e) => { state.watermark.text = e.target.value; });
  document.getElementById('wm-color')?.addEventListener('input', (e) => { state.watermark.color = e.target.value; });
  document.getElementById('wm-opacity')?.addEventListener('input', (e) => { state.watermark.opacity = parseFloat(e.target.value); });
  document.getElementById('wm-angle')?.addEventListener('input', (e) => { state.watermark.angle = parseInt(e.target.value, 10); });
  document.getElementById('wm-size')?.addEventListener('input', (e) => { state.watermark.fontSize = parseInt(e.target.value, 10); });

  // 5. Flatten & Metadata
  document.getElementById('toggle-flatten')?.addEventListener('change', (e) => {
    state.flattenOutput = e.target.checked;
  });
  document.getElementById('meta-title')?.addEventListener('input', (e) => { state.metadata.title = e.target.value; });
  document.getElementById('meta-author')?.addEventListener('input', (e) => { state.metadata.author = e.target.value; });
  document.getElementById('meta-subject')?.addEventListener('input', (e) => { state.metadata.subject = e.target.value; });
}

function fileToCompatibleDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (file.type === 'image/png' || file.type === 'image/jpeg') {
        resolve(result);
        return;
      }
      // Convert WebP to PNG via offscreen canvas for pdf-lib compatibility
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        c.getContext('2d').drawImage(img, 0, 0);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

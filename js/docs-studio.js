import { showToast, loadScriptOnce, formatBytes } from './utils.js';

/**
 * Quick DOCX & PPTX Studio (100% Client-Side, Lazy-Loaded).
 * - Extract & preview text from .docx via mammoth.js
 * - Bulk Find & Replace inside .docx / .pptx XML directly via JSZip
 * - Generate a clean .pptx presentation deck from text slides via PptxGenJS
 */
let initialized = false;
let loadedOfficeFile = null;

export function initDocsStudio() {
  if (initialized) return;
  initialized = true;

  // 1. Read DOCX or Find/Replace in DOCX/PPTX
  const officeInput = document.getElementById('docs-office-input');
  document.getElementById('btn-docs-upload')?.addEventListener('click', () => {
    officeInput.value = '';
    officeInput.click();
  });

  officeInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadedOfficeFile = file;
    document.getElementById('docs-file-label').textContent = `${file.name} (${formatBytes(file.size)})`;
    document.getElementById('docs-replace-panel')?.classList.remove('hidden');

    if (/\.docx$/i.test(file.name)) {
      try {
        await loadScriptOnce('https://cdn.jsdelivr.net/npm/mammoth@1.6.0/mammoth.browser.min.js');
        const arr = await file.arrayBuffer();
        const res = await window.mammoth.extractRawText({ arrayBuffer: arr });
        document.getElementById('docs-text-preview').value = res.value || '';
        showToast('DOCX text extracted locally.', 'success');
      } catch {
        showToast('Loaded file. Text preview requires mammoth.js CDN access.', 'warning');
      }
    } else {
      document.getElementById('docs-text-preview').value = 'PPTX loaded. Use Find & Replace below to update text across all slides while preserving your theme!';
      showToast('PPTX loaded for XML Find & Replace.', 'success');
    }
  });

  // XML Find & Replace across DOCX/PPTX preserving formatting
  document.getElementById('btn-docs-find-replace')?.addEventListener('click', async () => {
    if (!loadedOfficeFile || !window.JSZip) {
      showToast('Upload a .docx or .pptx file first.', 'warning');
      return;
    }
    const findStr = document.getElementById('docs-find-input')?.value || '';
    const replaceStr = document.getElementById('docs-replace-input')?.value || '';
    if (!findStr) {
      showToast('Enter text to find.', 'warning');
      return;
    }

    try {
      const zip = await window.JSZip.loadAsync(await loadedOfficeFile.arrayBuffer());
      const targets = Object.keys(zip.files).filter((k) =>
        /^(word\/document\.xml|word\/header\d*\.xml|word\/footer\d*\.xml|ppt\/slides\/slide\d+\.xml)$/.test(k)
      );
      let count = 0;
      const escapedFind = findStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escapedFind, 'g');

      for (const path of targets) {
        const xml = await zip.file(path).async('string');
        const matches = xml.match(regex);
        if (matches) {
          count += matches.length;
          zip.file(path, xml.replace(regex, replaceStr));
        }
      }

      if (count === 0) {
        showToast(`No exact matches found for "${findStr}".`, 'warning');
        return;
      }

      const outBlob = await zip.generateAsync({ type: 'blob' });
      const outName = loadedOfficeFile.name.replace(/(\.[^.]+)$/, '_edited$1');
      window.saveAs(outBlob, outName);
      showToast(`Replaced ${count} match${count === 1 ? '' : 'es'} and downloaded "${outName}".`, 'success');
    } catch {
      showToast('Could not update Office file XML.', 'error');
    }
  });

  // 2. Quick PPTX Deck Generator (blank lines separate slides)
  document.getElementById('btn-docs-create-pptx')?.addEventListener('click', async () => {
    const raw = (document.getElementById('docs-pptx-outline')?.value || '').trim();
    if (!raw) {
      showToast('Enter slide content first (separate slides with a blank line).', 'warning');
      return;
    }
    try {
      await loadScriptOnce('https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js');
      const pptx = new window.PptxGenJS();
      pptx.layout = 'LAYOUT_16x9';

      const slideBlocks = raw.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
      slideBlocks.forEach((block, idx) => {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        const title = lines[0] || `Slide ${idx + 1}`;
        const body = lines.slice(1).join('\n');
        const slide = pptx.addSlide();
        slide.background = { color: idx === 0 ? '4F46E5' : 'FFFFFF' };

        if (idx === 0) {
          slide.addText(title, { x: 0.7, y: 1.8, w: 8.6, h: 1.2, fontSize: 36, bold: true, color: 'FFFFFF' });
          if (body) slide.addText(body, { x: 0.7, y: 3.1, w: 8.6, h: 1.5, fontSize: 18, color: 'E0E7FF' });
        } else {
          slide.addText(title, { x: 0.6, y: 0.45, w: 8.8, h: 0.8, fontSize: 26, bold: true, color: '1E293B' });
          if (body) slide.addText(body, { x: 0.6, y: 1.4, w: 8.8, h: 3.6, fontSize: 16, color: '334155', valign: 'top' });
        }
      });

      await pptx.writeFile({ fileName: 'LocalPDF_Generated_Deck.pptx' });
      showToast(`Generated ${slideBlocks.length}-slide PPTX deck.`, 'success');
    } catch {
      showToast('Could not generate PPTX deck. Check internet connection for PptxGenJS.', 'error');
    }
  });
}

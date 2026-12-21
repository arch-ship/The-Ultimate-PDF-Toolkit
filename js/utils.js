import { state } from './state.js';

/**
 * Non-blocking toast notification system (never uses alert()).
 */
export function showToast(message, type = 'info', durationMs = 4200) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const palette = {
    success: 'bg-emerald-600/95 text-white border-emerald-500/60',
    error: 'bg-rose-600/95 text-white border-rose-500/60',
    warning: 'bg-amber-500/95 text-slate-950 border-amber-400/60',
    info: 'bg-slate-900/95 text-white border-slate-700/80',
  };
  const classes = palette[type] || palette.info;

  const toast = document.createElement('div');
  toast.className = `toast-enter pointer-events-auto backdrop-blur-md flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border shadow-xl text-sm font-medium ${classes}`;
  toast.setAttribute('role', 'status');

  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  msgSpan.className = 'leading-snug break-words';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.className = 'touch-target -mr-2 -my-2 flex items-center justify-center rounded-xl opacity-80 hover:opacity-100 shrink-0';
  closeBtn.innerHTML = '<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>';

  const removeToast = () => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-6px)';
    toast.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
    setTimeout(() => toast.remove(), 180);
  };

  closeBtn.addEventListener('click', removeToast);
  toast.appendChild(msgSpan);
  toast.appendChild(closeBtn);
  container.appendChild(toast);

  if (durationMs > 0) setTimeout(removeToast, durationMs);
}

/**
 * Progress overlay helpers.
 */
export function showProgress(statusText, percent = 0, subtext = 'All processing happens locally on your device.') {
  state.isBusy = true;
  document.getElementById('progress-status-text').textContent = statusText;
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  document.getElementById('progress-percent').textContent = `${clamped}%`;
  document.getElementById('progress-bar-fill').style.width = `${clamped}%`;
  document.getElementById('progress-subtext').textContent = subtext;
  document.getElementById('progress-modal').classList.remove('hidden');
}

export function updateProgress(statusText, percent, subtext) {
  document.getElementById('progress-status-text').textContent = statusText;
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  document.getElementById('progress-percent').textContent = `${clamped}%`;
  document.getElementById('progress-bar-fill').style.width = `${clamped}%`;
  if (subtext !== undefined) document.getElementById('progress-subtext').textContent = subtext;
}

export function hideProgress() {
  state.isBusy = false;
  document.getElementById('progress-modal').classList.add('hidden');
}

export const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Sanitizers & formatters.
 */
export function sanitizeFilePrefix(raw) {
  const cleaned = (raw || '')
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9_\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return cleaned || 'Document';
}

export function sanitizeExcelPdfName(raw) {
  return String(raw == null ? '' : raw)
    .replace(/\.pdf$/i, '')
    .replace(/[\/\\:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function padIndex(num, total) {
  const width = Math.max(2, String(total).length);
  return String(num).padStart(width, '0');
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function hexToRgbNormalized(hex) {
  const clean = (hex || '#000000').replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

/**
 * Lazy-load an external CDN script once on demand.
 */
const loadedScripts = new Map();
export function loadScriptOnce(src) {
  if (loadedScripts.has(src)) return loadedScripts.get(src);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScripts.delete(src);
      reject(new Error(`Failed to load script: ${src}`));
    };
    document.head.appendChild(script);
  });
  loadedScripts.set(src, promise);
  return promise;
}

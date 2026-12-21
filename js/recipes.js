import { state } from './state.js';
import { showToast } from './utils.js';
import { runSmartSplit, exportMergedPdf, updateSplitPreviews } from './pdf-split-merge.js';

const STORAGE_KEY = 'localpdf_studio_recipes_v1';

const DEFAULT_RECIPES = [
  {
    id: 'builtin_office_bundle',
    name: 'Office Packet (Number + Merge)',
    description: 'Stamps centered footer page numbers and exports one clean merged PDF.',
    action: 'merge',
    splitInterval: 2,
    addPageNumbers: true,
    resetNumberingPerSplit: false,
    watermarkEnabled: false,
    watermarkText: '',
    flattenOutput: false,
  },
  {
    id: 'builtin_split_2',
    name: 'Batch Split Every 2 Pages + ZIP',
    description: 'Splits into 2-page PDFs with reset page numbering and downloads a ZIP.',
    action: 'split',
    splitInterval: 2,
    addPageNumbers: true,
    resetNumberingPerSplit: true,
    watermarkEnabled: false,
    watermarkText: '',
    flattenOutput: false,
  },
  {
    id: 'builtin_secure_share',
    name: 'Confidential Secure Share',
    description: 'Adds "CONFIDENTIAL" watermark and flattens text for privacy.',
    action: 'merge',
    splitInterval: 1,
    addPageNumbers: false,
    resetNumberingPerSplit: true,
    watermarkEnabled: true,
    watermarkText: 'CONFIDENTIAL',
    flattenOutput: true,
  },
];

function loadRecipes() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_RECIPES];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : [...DEFAULT_RECIPES];
  } catch {
    return [...DEFAULT_RECIPES];
  }
}

function saveRecipes(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    showToast('Could not save recipe to browser storage.', 'warning');
  }
}

export function initRecipesStudio() {
  renderRecipes();

  document.getElementById('btn-save-recipe')?.addEventListener('click', () => {
    const nameInput = document.getElementById('recipe-name-input');
    const name = (nameInput?.value || '').trim();
    if (!name) {
      showToast('Enter a name for your recipe preset.', 'warning');
      return;
    }
    const list = loadRecipes();
    list.unshift({
      id: `custom_${Date.now()}`,
      name,
      description: `Interval: ${state.splitInterval}p • Numbers: ${state.addPageNumbers ? 'Yes' : 'No'} • Watermark: ${state.watermark.enabled ? state.watermark.text : 'Off'} • Flatten: ${state.flattenOutput ? 'Yes' : 'No'}`,
      action: document.getElementById('recipe-action-select')?.value || 'split',
      splitInterval: state.splitInterval,
      addPageNumbers: state.addPageNumbers,
      resetNumberingPerSplit: state.resetNumberingPerSplit,
      watermarkEnabled: state.watermark.enabled,
      watermarkText: state.watermark.text,
      flattenOutput: state.flattenOutput,
    });
    saveRecipes(list);
    if (nameInput) nameInput.value = '';
    renderRecipes();
    showToast(`Saved workflow recipe "${name}".`, 'success');
  });
}

function applyRecipe(r, runNow = false) {
  state.splitInterval = r.splitInterval || 2;
  state.addPageNumbers = Boolean(r.addPageNumbers);
  state.resetNumberingPerSplit = Boolean(r.resetNumberingPerSplit);
  state.watermark.enabled = Boolean(r.watermarkEnabled);
  if (r.watermarkText) state.watermark.text = r.watermarkText;
  state.flattenOutput = Boolean(r.flattenOutput);

  const intEl = document.getElementById('input-split-interval');
  if (intEl) intEl.value = String(state.splitInterval);
  const numToggle = document.getElementById('toggle-page-numbers');
  if (numToggle) {
    numToggle.checked = state.addPageNumbers;
    document.getElementById('page-number-options')?.classList.toggle('hidden', !state.addPageNumbers);
  }
  const wmToggle = document.getElementById('wm-enabled');
  if (wmToggle) {
    wmToggle.checked = state.watermark.enabled;
    document.getElementById('wm-options-panel')?.classList.toggle('hidden', !state.watermark.enabled);
  }
  const wmText = document.getElementById('wm-text');
  if (wmText && r.watermarkText) wmText.value = r.watermarkText;
  const flatToggle = document.getElementById('toggle-flatten');
  if (flatToggle) flatToggle.checked = state.flattenOutput;

  updateSplitPreviews();
  showToast(`Applied recipe: "${r.name}".`, 'info');

  if (runNow) {
    if (!state.pages.length) {
      showToast('Load a PDF first to run this recipe.', 'warning');
      return;
    }
    if (r.action === 'merge') exportMergedPdf();
    else runSmartSplit();
  }
}

function renderRecipes() {
  const container = document.getElementById('recipes-list');
  if (!container) return;
  const list = loadRecipes();
  container.innerHTML = '';

  list.forEach((r) => {
    const card = document.createElement('div');
    card.className = 'glass-panel border border-white/90 rounded-2xl p-4 flex flex-col justify-between gap-3';
    card.innerHTML = `
      <div>
        <div class="flex items-center justify-between gap-2 mb-1">
          <h3 class="text-sm font-extrabold text-slate-900">${r.name}</h3>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${r.action === 'merge' ? 'bg-slate-100 text-slate-700' : 'bg-brand-50 text-brand-700'}">${r.action}</span>
        </div>
        <p class="text-xs text-slate-500 leading-relaxed">${r.description || ''}</p>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" data-run-recipe class="btn-premium touch-target flex-1 px-3 py-2 rounded-xl text-white text-xs font-bold">Run Now</button>
        <button type="button" data-apply-recipe class="btn-tactile touch-target px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Apply</button>
        ${r.id.startsWith('custom_') ? '<button type="button" data-del-recipe class="btn-tactile touch-target px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-bold">Del</button>' : ''}
      </div>
    `;
    card.querySelector('[data-run-recipe]').addEventListener('click', () => applyRecipe(r, true));
    card.querySelector('[data-apply-recipe]').addEventListener('click', () => applyRecipe(r, false));
    card.querySelector('[data-del-recipe]')?.addEventListener('click', () => {
      const next = loadRecipes().filter((item) => item.id !== r.id);
      saveRecipes(next);
      renderRecipes();
    });
    container.appendChild(card);
  });
}

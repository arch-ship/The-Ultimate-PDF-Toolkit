/**
 * Shared client-side non-destructive workspace state store.
 */
export const FILE_BADGE_COLORS = [
  'bg-indigo-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500',
  'bg-sky-500', 'bg-purple-500', 'bg-teal-500', 'bg-orange-500'
];

export const state = {
  /** @type {Map<string, { id: string, name: string, arrayBuffer: ArrayBuffer, pdfJsDoc: any, colorClass: string }>} */
  sourceFiles: new Map(),
  /** @type {Array<{ id: string, fileId: string, originalPageIndex: number, rotation: number, selected: boolean, rendered: boolean, blankPage?: { width: number, height: number }, annotations: Array<any> }>} */
  pages: [],

  // Smart Split state
  splitMode: 'interval', // 'interval' | 'extract'
  splitInterval: 2,
  extractMode: 'combined', // 'combined' | 'individual'
  filePrefix: 'Document',
  prefixTouchedByUser: false,

  // Page numbering state
  addPageNumbers: false,
  resetNumberingPerSplit: true,

  // Watermark & Flatten state
  watermark: {
    enabled: false,
    text: 'CONFIDENTIAL',
    opacity: 0.22,
    angle: -35,
    fontSize: 48,
    color: '#dc2626',
  },
  flattenOutput: false,
  metadata: {
    title: '',
    author: '',
    subject: '',
  },

  // Filled AcroForm field values keyed by `${fileId}::${fieldName}`
  formFieldValues: {},

  // Split results
  lastSplitResults: [],
  lastZipBlob: null,
  lastZipFilename: '',
  splitListExpanded: true,

  // Excel auto-naming state
  excelWorkbook: null,
  excelFileName: '',
  excelSheetName: '',
  excelStartCol: 'A',
  excelStartRow: 2,
  excelNames: [],

  // UI flags
  activeStudio: 'pdf',
  drawerOpen: false,
  isBusy: false,

  // Active Page Editor state
  editingPageId: null,
};

let uidCounter = 0;
export function nextUid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${++uidCounter}`;
}

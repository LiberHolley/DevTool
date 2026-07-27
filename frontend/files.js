// --- 文件浏览（多文件夹 Tab + 图标视图 + 预览） ---

const FILES_VIEW_KEY = 'devtools_files_view_mode';
const FILES_PREVIEW_WIDTH_KEY = 'devtools_files_preview_width';
const FILES_PREVIEW_OPEN_KEY = 'devtools_files_preview_open';
const FILES_PREVIEW_COLLAPSED_LEGACY_KEY = 'devtools_files_preview_collapsed';
const FILES_PREVIEW_WIDTH_DEFAULT = 0;
const FILES_PREVIEW_WIDTH_MIN = 240;
const FILES_PREVIEW_WIDTH_DEFAULT_RATIO = 0.45;
const FILES_PREVIEW_WIDTH_MAX_RATIO = 0.82;
const IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif', '.tif', '.tiff',
]);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.m4v', '.mkv', '.avi']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.wma']);
const PDF_EXTS = new Set(['.pdf']);
const MARKDOWN_EXTS = new Set(['.md', '.markdown']);
const HTML_FILE_EXTS = new Set(['.html', '.htm', '.xhtml']);
const OFFICE_PREVIEW_EXTS = new Set([
  '.docx', '.xlsx', '.xlsm', '.xls', '.pptx', '.csv',
  '.rtf', '.odt', '.ods', '.odp', '.epub',
]);
const ARCHIVE_EXTS = new Set(['.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar']);
const TEXT_EXTS = new Set([
  '.txt', '.json', '.xml', '.css', '.js', '.ts', '.tsx', '.jsx',
  '.vue', '.py', '.java', '.c', '.cpp', '.h', '.hpp', '.cs', '.go',
  '.rs', '.rb', '.php', '.sql', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.log', '.sh', '.bat', '.ps1', '.env', '.gitignore', '.dockerfile',
  '.gradle', '.properties', '.cmake', '.mdown', '.tex', '.lua', '.r', '.swift',
  '.kt', '.scala', '.clj', '.hs', '.zig', '.dart', '.graphql', '.wasm', '.reg',
]);
const RICH_PREVIEW_EXTS = new Set([
  ...MARKDOWN_EXTS,
  ...HTML_FILE_EXTS,
  ...OFFICE_PREVIEW_EXTS,
  ...ARCHIVE_EXTS,
  '.json',
]);

let filesTabManager = null;
let computerTabManager = null;
let filesPageInitialized = false;
const THIS_PC_PATH = '__THIS_PC__';
const RECYCLE_BIN_PATH = '__RECYCLE_BIN__';
const filesPreviewBlobUrls = new Map();
const filesThumbBlobUrls = new Map();
const filesThumbObservers = new Map();

const FILES_VIEW_MODES = ['details', 'icons-md', 'thumb', 'masonry'];
const FILES_MASONRY_MIN_COL_WIDTH = 168;
const FILES_MASONRY_GAP = 12;
const filesMasonryLayoutTimers = new Map();
const filesMasonryLayoutRaf = new Map();
const filesMasonryResizeObservers = new Map();
const filesMasonryResizeWidths = new Map();
const FILES_VIEW_LEGACY_MAP = {
  list: 'details',
  'icons-sm': 'icons-md',
  'icons-lg': 'thumb',
};

function normalizeFilesViewMode(mode) {
  if (FILES_VIEW_LEGACY_MAP[mode]) return FILES_VIEW_LEGACY_MAP[mode];
  return FILES_VIEW_MODES.includes(mode) ? mode : 'details';
}

function getFilesViewMode() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('files.view_mode');
    if (scoped) return normalizeFilesViewMode(scoped);
    const legacy = uiGetGlobal('files_view_mode_legacy');
    if (legacy) return normalizeFilesViewMode(legacy);
  }
  return normalizeFilesViewMode(localStorage.getItem(FILES_VIEW_KEY));
}

function setFilesViewMode(mode) {
  const normalized = normalizeFilesViewMode(mode);
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('files.view_mode', normalized);
  }
  localStorage.setItem(FILES_VIEW_KEY, normalized);
}

function getFilesPreviewOpenStored() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('files.preview_open');
    if (scoped === true || scoped === false) return scoped;
    const legacy = uiGetGlobal('files_preview_open_legacy');
    if (legacy === true || legacy === false) return legacy;
  }
  const stored = localStorage.getItem(FILES_PREVIEW_OPEN_KEY);
  if (stored !== null) return stored === '1';
  const legacy = localStorage.getItem(FILES_PREVIEW_COLLAPSED_LEGACY_KEY);
  if (legacy !== null) return legacy === '0';
  return false;
}

function isFilesPreviewOpen(panelEl) {
  return panelEl.querySelector('.files-panel')?.classList.contains('preview-open');
}

function getSelectedFileEntry(panelEl, tab) {
  if (!tab?.selectedPath) return null;
  const item = panelEl.querySelector(`.file-item[data-path="${CSS.escape(tab.selectedPath)}"]`);
  if (!item) {
    return {
      path: tab.selectedPath,
      name: pathBasename(tab.selectedPath),
      is_dir: false,
    };
  }
  return {
    path: item.dataset.path,
    name: item.dataset.name || '',
    is_dir: item.dataset.isDir === 'true',
  };
}

function refreshFilesPreviewForPanel(panelEl) {
  const tabId = panelEl.dataset.id;
  const tab = tabId && filesTabManager ? filesTabManager.getTab(tabId) : null;
  showFilesPreview(panelEl, getSelectedFileEntry(panelEl, tab));
}

function setFilesPreviewOpen(panelEl, open, persist = true) {
  if (persist) {
    if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetProjectScoped('files.preview_open', open);
    }
    localStorage.setItem(FILES_PREVIEW_OPEN_KEY, open ? '1' : '0');
  }

  const panel = panelEl.querySelector('.files-panel');
  const split = panelEl.querySelector('.files-split');
  const shell = panelEl.querySelector('.files-preview-shell');
  const btn = panelEl.querySelector('.files-preview-toggle');
  if (panel) panel.classList.toggle('preview-open', open);
  if (split) split.classList.toggle('preview-open', open);
  if (shell) shell.classList.toggle('hidden', !open);
  if (btn) {
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-pressed', open ? 'true' : 'false');
  }

  if (open) {
    setFilesPreviewWidth(getFilesPreviewWidth(panelEl), panelEl, false);
    refreshFilesPreviewForPanel(panelEl);
  } else {
    revokePreviewBlob(panelEl);
    const body = panelEl.querySelector('.files-preview-body');
    const title = panelEl.querySelector('.files-preview-title');
    if (title) title.textContent = '预览';
    if (body) body.innerHTML = '<div class="files-preview-empty">选择文件或文件夹以预览</div>';
  }
}

function pathBasename(path) {
  if (!path) return '新文件夹';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

function pathSeparator(path) {
  return path && path.includes('\\') ? '\\' : '/';
}

function isComputerTab(tab) {
  return tab?.browserKind === 'computer';
}

function getTabManager(tab) {
  return tab?._manager || (isComputerTab(tab) ? computerTabManager : filesTabManager);
}

function getParentPathForTab(tab, path) {
  if (isComputerTab(tab)) {
    if (!path || path === THIS_PC_PATH) return '';
    if (path === RECYCLE_BIN_PATH) return THIS_PC_PATH;
    const normalized = path.replace(/[/\\]+$/, '');
    if (/^[A-Za-z]:\\?$/.test(normalized)) return THIS_PC_PATH;
    if (/\\?\$Recycle\.Bin\\/i.test(normalized)) {
      const parts = normalized.split(/[/\\]/).filter(Boolean);
      const recycleIdx = parts.findIndex((part) => part.toLowerCase() === '$recycle.bin');
      if (recycleIdx >= 0) {
        const underSid = parts.slice(recycleIdx + 2);
        if (underSid.length <= 1) return RECYCLE_BIN_PATH;
      }
    }
    return getParentPath(path);
  }
  return getParentPath(path);
}

function buildPathSegmentsForTab(tab, fullPath) {
  if (isComputerTab(tab)) {
    if (!fullPath || fullPath === THIS_PC_PATH) {
      const label = typeof t === 'function' ? t('computer.thisPc', '此电脑') : '此电脑';
      return [{ label, path: THIS_PC_PATH }];
    }
    const rootLabel = typeof t === 'function' ? t('computer.thisPc', '此电脑') : '此电脑';
    if (fullPath === RECYCLE_BIN_PATH) {
      const recycleLabel = typeof t === 'function' ? t('computer.recycleBin', '回收站') : '回收站';
      return [
        { label: rootLabel, path: THIS_PC_PATH },
        { label: recycleLabel, path: RECYCLE_BIN_PATH },
      ];
    }
    const normalized = fullPath.replace(/[/\\]+$/, '');
    if (/\\?\$Recycle\.Bin\\/i.test(normalized)) {
      const recycleLabel = typeof t === 'function' ? t('computer.recycleBin', '回收站') : '回收站';
      const parts = normalized.split(/[/\\]/).filter(Boolean);
      const recycleIdx = parts.findIndex((part) => part.toLowerCase() === '$recycle.bin');
      const underSid = recycleIdx >= 0 ? parts.slice(recycleIdx + 2) : [];
      if (underSid.length <= 1) {
        const name = underSid[0] || recycleLabel;
        if (underSid.length === 0) {
          return [
            { label: rootLabel, path: THIS_PC_PATH },
            { label: recycleLabel, path: RECYCLE_BIN_PATH },
          ];
        }
        return [
          { label: rootLabel, path: THIS_PC_PATH },
          { label: recycleLabel, path: RECYCLE_BIN_PATH },
          { label: name, path: fullPath },
        ];
      }
    }
    return [{ label: rootLabel, path: THIS_PC_PATH }, ...buildPathSegments(fullPath)];
  }
  return buildPathSegments(fullPath);
}

function getParentPath(path) {
  if (!path) return '';
  const normalized = path.replace(/[/\\]+$/, '');
  if (/^[A-Za-z]:\\?$/.test(normalized)) return '';
  if (/^\\\\[^\\]+\\[^\\]+$/.test(normalized)) return '';
  const parent = normalized.replace(/[/\\][^/\\]+$/, '');
  if (!parent || parent === normalized) return '';
  if (/^[A-Za-z]:$/.test(parent)) return parent + '\\';
  return parent;
}

function buildPathSegments(fullPath) {
  if (!fullPath) return [];
  const sep = pathSeparator(fullPath);
  let rest = fullPath.replace(/[/\\]+$/, '');
  const segments = [];

  if (rest.startsWith('\\\\')) {
    const uncMatch = rest.match(/^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/);
    if (uncMatch) {
      const root = `\\\\${uncMatch[1]}\\${uncMatch[2]}`;
      segments.push({ label: uncMatch[2], path: root });
      if (uncMatch[3]) {
        let acc = root;
        for (const part of uncMatch[3].split('\\').filter(Boolean)) {
          acc += '\\' + part;
          segments.push({ label: part, path: acc });
        }
      }
      return segments;
    }
  }

  if (/^[A-Za-z]:/.test(rest)) {
    const drive = rest.slice(0, 2);
    segments.push({ label: drive, path: drive + sep });
    rest = rest.slice(2).replace(/^[/\\]/, '');
  }

  if (!rest) return segments;

  const parts = rest.split(/[/\\]/).filter(Boolean);
  let acc = segments.length ? segments[0].path.replace(/[/\\]+$/, '') : '';
  for (const part of parts) {
    acc = acc ? acc + sep + part : part;
    segments.push({ label: part, path: acc });
  }
  return segments;
}

function fileExtension(name) {
  if (!name || !name.includes('.')) return '';
  return name.slice(name.lastIndexOf('.')).toLowerCase();
}

function getFileDisplayName(entry) {
  if (entry.kind === 'recycle_bin') {
    return typeof t === 'function' ? t('computer.recycleBin', '回收站') : '回收站';
  }
  return entry.name;
}

function getFileGlyph(entry) {
  if (entry.bitlocker_locked) return '🔒';
  if (entry.kind === 'recycle_bin') return '🗑️';
  if (entry.kind === 'drive') return '💽';
  if (entry.is_dir) return '📁';
  const ext = fileExtension(entry.name);
  if (IMAGE_EXTS.has(ext)) return '🖼';
  if (VIDEO_EXTS.has(ext)) return '🎬';
  if (AUDIO_EXTS.has(ext)) return '🎵';
  if (TEXT_EXTS.has(ext)) return '📝';
  return '📄';
}

function getPreviewKind(entry) {
  if (entry.is_dir) return 'folder';
  const ext = fileExtension(entry.name);
  const name = (entry.name || '').toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (PDF_EXTS.has(ext)) return 'pdf';
  if (MARKDOWN_EXTS.has(ext)) return 'markdown';
  if (HTML_FILE_EXTS.has(ext)) return 'html-file';
  if (OFFICE_PREVIEW_EXTS.has(ext)) return 'office';
  if (ARCHIVE_EXTS.has(ext) || name.endsWith('.tar.gz') || name.endsWith('.tar.bz2')) return 'archive';
  if (ext === '.json') return 'rich';
  if (TEXT_EXTS.has(ext)) return 'text';
  return 'binary';
}

function storePreviewBlobUrl(panelEl, url) {
  const key = panelEl.dataset.panelKey || panelEl.id || 'default';
  filesPreviewBlobUrls.set(key, url);
}

async function renderMediaFilesPreview(panelEl, body, entry, kind) {
  const blob = await fetchFileBlob(entry.path);
  const url = URL.createObjectURL(blob);
  storePreviewBlobUrl(panelEl, url);
  if (kind === 'image') {
    body.innerHTML = `
      <div class="files-preview-media-wrap files-preview-media-fill">
        <img class="files-preview-image files-preview-image-fill" src="${url}" alt="${escapeAttr(entry.name)}">
      </div>`;
    return;
  }
  if (kind === 'video') {
    body.innerHTML = `
      <div class="files-preview-media-wrap files-preview-media-fill">
        <video class="files-preview-video files-preview-video-fill" controls src="${url}"></video>
      </div>`;
    return;
  }
  body.innerHTML = `
    <div class="files-preview-media-wrap files-preview-audio-wrap files-preview-media-fill">
      <audio class="files-preview-audio" controls src="${url}"></audio>
    </div>`;
}

async function renderPdfFilesPreview(panelEl, body, entry) {
  const blob = await fetchFileBlob(entry.path);
  const url = URL.createObjectURL(blob);
  storePreviewBlobUrl(panelEl, url);
  body.innerHTML = `
    <div class="files-preview-pdf-wrap">
      <iframe class="files-preview-pdf-frame" title="${escapeAttr(entry.name)}" src="${url}"></iframe>
    </div>`;
}

function ensureTabHistory(tab) {
  if (!tab.history || tab.history.length === 0) {
    tab.history = tab.path ? [tab.path] : [];
    tab.historyIndex = tab.path ? 0 : -1;
  }
}

function ensureTabRootPath(tab) {
  if (tab.rootPath) return;
  if (isComputerTab(tab)) {
    tab.rootPath = THIS_PC_PATH;
    return;
  }
  if (tab.history?.length) {
    tab.rootPath = tab.history[0];
    return;
  }
  if (tab.path) tab.rootPath = tab.path;
}

function ensureTabTitle(tab) {
  ensureTabRootPath(tab);
  if (isComputerTab(tab) && tab.rootPath === THIS_PC_PATH) {
    tab.title = typeof t === 'function' ? t('computer.tabTitle', '此电脑') : '此电脑';
    return;
  }
  if (tab.rootPath) {
    tab.title = pathBasename(tab.rootPath);
  }
}

function initTabHistory(tab, path) {
  tab.history = path ? [path] : [];
  tab.historyIndex = path ? 0 : -1;
}

async function pickFolderPath() {
  try {
    const result = await pickSystemPath('folder');
    if (result.cancelled) return null;
    return result.path;
  } catch (e) {
    await showAlert(`选择文件夹失败: ${e.message}`);
    return null;
  }
}

async function createFilesTabFromPicker() {
  const path = await pickFolderPath();
  if (!path) return null;
  const tab = {
    id: generateTabId(),
    path,
    rootPath: path,
    title: pathBasename(path),
    viewMode: getFilesViewMode(),
    selectedPath: null,
  };
  initTabHistory(tab, path);
  return tab;
}

function revokePreviewBlob(panelEl) {
  const key = panelEl.dataset.panelKey || panelEl.id || 'default';
  const url = filesPreviewBlobUrls.get(key);
  if (url) {
    URL.revokeObjectURL(url);
    filesPreviewBlobUrls.delete(key);
  }
}

function revokePanelThumbs(panelEl) {
  const key = panelEl.dataset.panelKey || panelEl.id || 'default';
  const observer = filesThumbObservers.get(key);
  if (observer) {
    observer.disconnect();
    filesThumbObservers.delete(key);
  }
  const prefix = `${key}:`;
  for (const [k, url] of filesThumbBlobUrls.entries()) {
    if (k.startsWith(prefix)) {
      URL.revokeObjectURL(url);
      filesThumbBlobUrls.delete(k);
    }
  }
}

function isFileItemVisibleInList(item, list) {
  if (!item || !list) return false;
  const er = item.getBoundingClientRect();
  const sr = list.getBoundingClientRect();
  return er.bottom > sr.top && er.top < sr.bottom && er.right > sr.left && er.left < sr.right;
}

/** Lower score = load sooner. Off-screen items use a large sentinel. */
function scoreThumbLoadPriority(item, list) {
  if (!item || !list) return 1e9;
  const er = item.getBoundingClientRect();
  const sr = list.getBoundingClientRect();
  if (er.bottom <= sr.top || er.top >= sr.bottom || er.right <= sr.left || er.left >= sr.right) {
    return 1e9;
  }
  const topInView = Math.max(0, er.top - sr.top);
  return topInView * 10000 + er.left;
}

function getThumbSize(viewMode, panelEl) {
  if (viewMode === 'details') return 32;
  if (viewMode === 'thumb') return 256;
  if (viewMode === 'masonry') return 256;
  return 48;
}

function entrySupportsVisualThumbnail(entry) {
  if (!entry || entry.is_dir) return false;
  const ext = fileExtension(entry.name);
  if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext)) return true;
  if (PDF_EXTS.has(ext)) return true;
  return false;
}

function shouldLoadEntryThumbnail(entry, viewMode) {
  if (viewMode === 'icons-md') return false;
  if (viewMode === 'masonry') return entrySupportsVisualThumbnail(entry);
  return true;
}

function applyFileThumbImageFit(img, viewMode = '') {
  if (!img) return;
  const mode = normalizeFilesViewMode(viewMode);
  if (mode === 'masonry') {
    img.style.width = '100%';
    img.style.height = 'auto';
    img.style.maxWidth = '100%';
    img.style.maxHeight = 'none';
    img.style.objectFit = 'contain';
    img.style.aspectRatio = '';
    return;
  }
  img.style.width = 'auto';
  img.style.height = 'auto';
  img.style.maxWidth = '100%';
  img.style.objectFit = 'contain';
  const onReady = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      img.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
    }
  };
  if (img.complete) onReady();
  else img.addEventListener('load', onReady, { once: true });
}

function getFilesMasonryColumnCount(listEl) {
  if (!listEl) return 1;
  const styles = getComputedStyle(listEl);
  const paddingX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
  const available = Math.max(0, listEl.clientWidth - paddingX);
  return Math.max(1, Math.floor((available + FILES_MASONRY_GAP) / (FILES_MASONRY_MIN_COL_WIDTH + FILES_MASONRY_GAP)));
}

function layoutFilesMasonry(panelEl) {
  const list = panelEl?.querySelector('.files-list');
  if (!list?.classList.contains('view-masonry')) return;

  const items = [...list.querySelectorAll('.file-item')];
  if (!items.length) return;

  items.sort((a, b) => Number(a.dataset.masonryOrder || 0) - Number(b.dataset.masonryOrder || 0));
  items.forEach((item) => item.remove());

  const colCount = getFilesMasonryColumnCount(list);
  let grid = list.querySelector('.files-masonry-grid');
  if (!grid) {
    grid = document.createElement('div');
    grid.className = 'files-masonry-grid';
    list.appendChild(grid);
  }

  while (grid.children.length < colCount) {
    grid.appendChild(document.createElement('div'));
  }
  while (grid.children.length > colCount) {
    grid.lastElementChild?.remove();
  }

  const cols = [...grid.children].map((col) => {
    col.className = 'files-masonry-col';
    col.replaceChildren();
    return col;
  });
  const colHeights = cols.map(() => 0);

  items.forEach((item) => {
    let minIdx = 0;
    for (let i = 1; i < colCount; i += 1) {
      if (colHeights[i] < colHeights[minIdx]) minIdx = i;
    }
    cols[minIdx].appendChild(item);
    colHeights[minIdx] += item.offsetHeight + FILES_MASONRY_GAP;
  });
}

function scheduleFilesMasonryLayout(panelEl) {
  const key = panelEl?.dataset?.panelKey || panelEl?.id || 'default';
  const prev = filesMasonryLayoutTimers.get(key);
  if (prev) clearTimeout(prev);
  filesMasonryLayoutTimers.set(key, setTimeout(() => {
    filesMasonryLayoutTimers.delete(key);
    const prevRaf = filesMasonryLayoutRaf.get(key);
    if (prevRaf) cancelAnimationFrame(prevRaf);
    filesMasonryLayoutRaf.set(key, requestAnimationFrame(() => {
      filesMasonryLayoutRaf.delete(key);
      layoutFilesMasonry(panelEl);
    }));
  }, 150));
}

function bindFilesMasonryResize(panelEl) {
  const list = panelEl?.querySelector('.files-list');
  if (!list) return;

  const key = panelEl.dataset.panelKey || panelEl.id || 'default';
  const existing = filesMasonryResizeObservers.get(key);
  if (existing) existing.disconnect();

  filesMasonryResizeWidths.set(key, list.clientWidth);

  const observer = new ResizeObserver((entries) => {
    if (!list.classList.contains('view-masonry')) return;
    for (const entry of entries) {
      const w = entry.contentRect.width;
      const last = filesMasonryResizeWidths.get(key) || 0;
      if (Math.abs(w - last) < 2) continue;
      filesMasonryResizeWidths.set(key, w);
      scheduleFilesMasonryLayout(panelEl);
      break;
    }
  });
  observer.observe(list);
  filesMasonryResizeObservers.set(key, observer);
}

function isDriveBitLockerLocked(entry) {
  return Boolean(entry?.bitlocker_locked);
}

function getFileTypeLabel(entry) {
  if (isDriveBitLockerLocked(entry)) {
    return typeof t === 'function' ? t('computer.driveBitLockerLocked', 'BitLocker 已锁定') : 'BitLocker 已锁定';
  }
  if (entry.kind === 'recycle_bin') {
    return typeof t === 'function' ? t('computer.recycleBin', '回收站') : '回收站';
  }
  if (entry.kind === 'recycle_item') {
    return typeof t === 'function' ? t('computer.recycleItem', '已删除项') : '已删除项';
  }
  if (entry.kind === 'drive') return typeof t === 'function' ? t('computer.drive', '驱动器') : '驱动器';
  if (entry.is_dir) return '文件夹';
  const ext = fileExtension(entry.name);
  if (!ext) return '文件';
  return ext.slice(1).toUpperCase();
}

function formatFileDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getRelativePath(root, full) {
  if (!root || !full) return full || '';
  const normRoot = root.replace(/\\/g, '/').replace(/\/$/, '');
  const normFull = full.replace(/\\/g, '/');
  if (normFull.toLowerCase().startsWith(normRoot.toLowerCase())) {
    const rel = normFull.slice(normRoot.length).replace(/^[/\\]/, '');
    return rel || pathBasename(full);
  }
  return full;
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function openFileEntry(tab, panelEl, entry) {
  if (isDriveBitLockerLocked(entry)) {
    const msg = typeof t === 'function' ? t('computer.driveBitLockerLockedOpen', 'BitLocker 已锁定，无法打开此磁盘') : 'BitLocker 已锁定，无法打开此磁盘';
    await showAlert(msg);
    return;
  }
  if (entry.is_dir) {
    navigateFiles(tab, panelEl, entry.path);
    return;
  }
  try {
    await api('/files/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: entry.path }),
    });
  } catch (e) {
    await showAlert(`打开失败: ${e.message}`);
  }
}

let filesFullscreenBlobUrl = null;
let filesFullscreenEntry = null;
let filesFullscreenEscBound = false;

function revokeFilesFullscreenBlob() {
  if (filesFullscreenBlobUrl) {
    URL.revokeObjectURL(filesFullscreenBlobUrl);
    filesFullscreenBlobUrl = null;
  }
}

function ensureFilesFullscreenViewer() {
  let overlay = document.getElementById('files-fullscreen-viewer');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'files-fullscreen-viewer';
    overlay.className = 'files-fullscreen-viewer hidden';
    overlay.innerHTML = `
      <div class="files-fullscreen-backdrop" data-close-files-fullscreen></div>
      <div class="files-fullscreen-panel" role="dialog" aria-modal="true" aria-label="文件预览">
        <header class="files-fullscreen-header">
          <span id="files-fullscreen-title" class="files-fullscreen-title"></span>
          <div class="files-fullscreen-toolbar">
            <button type="button" class="btn btn-sm" data-action="system-open">用系统程序打开</button>
            <button type="button" class="files-fullscreen-close" data-close-files-fullscreen aria-label="关闭">×</button>
          </div>
        </header>
        <div id="files-fullscreen-body" class="files-fullscreen-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-close-files-fullscreen]').forEach((el) => {
      el.addEventListener('click', closeFilesFullscreenViewer);
    });
    overlay.querySelector('[data-action="system-open"]')?.addEventListener('click', async () => {
      if (!filesFullscreenEntry) return;
      try {
        await api('/files/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filesFullscreenEntry.path }),
        });
      } catch (e) {
        await showAlert(`打开失败: ${e.message}`);
      }
    });
  }

  if (!filesFullscreenEscBound) {
    document.addEventListener('keydown', (e) => {
      const viewer = document.getElementById('files-fullscreen-viewer');
      if (e.key === 'Escape' && viewer && !viewer.classList.contains('hidden')) {
        closeFilesFullscreenViewer();
      }
    });
    filesFullscreenEscBound = true;
  }

  return overlay;
}

function closeFilesFullscreenViewer() {
  const overlay = document.getElementById('files-fullscreen-viewer');
  if (overlay) {
    overlay.querySelectorAll('video').forEach((v) => v.pause());
    overlay.classList.add('hidden');
  }
  revokeFilesFullscreenBlob();
  filesFullscreenEntry = null;
  const body = overlay?.querySelector('#files-fullscreen-body');
  if (body) body.innerHTML = '';
}

async function openFilesFullscreenViewer(entry) {
  const overlay = ensureFilesFullscreenViewer();
  const titleEl = overlay.querySelector('#files-fullscreen-title');
  const body = overlay.querySelector('#files-fullscreen-body');
  if (!body) return;

  filesFullscreenEntry = entry;
  revokeFilesFullscreenBlob();
  if (titleEl) titleEl.textContent = entry.name || '';
  body.innerHTML = '<div class="loading">加载中…</div>';
  overlay.classList.remove('hidden');

  const kind = getPreviewKind(entry);

  try {
    if (kind === 'image') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      filesFullscreenBlobUrl = url;
      body.innerHTML = `
        <div class="files-fullscreen-media">
          <img class="files-fullscreen-image" src="${url}" alt="${escapeAttr(entry.name)}">
        </div>`;
      return;
    }

    if (kind === 'video') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      filesFullscreenBlobUrl = url;
      body.innerHTML = `
        <div class="files-fullscreen-media">
          <video class="files-fullscreen-video" controls autoplay src="${url}"></video>
        </div>`;
      return;
    }

    if (kind === 'audio') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      filesFullscreenBlobUrl = url;
      body.innerHTML = `
        <div class="files-fullscreen-audio-wrap">
          <div class="files-fullscreen-audio-icon" aria-hidden="true">🎵</div>
          <p class="files-fullscreen-audio-name">${escapeHtml(entry.name)}</p>
          <audio class="files-fullscreen-audio" controls autoplay src="${url}"></audio>
        </div>`;
      return;
    }

    if (kind === 'pdf') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      filesFullscreenBlobUrl = url;
      body.innerHTML = `
        <iframe class="files-fullscreen-pdf" title="${escapeAttr(entry.name)}" src="${url}"></iframe>`;
      return;
    }

    if (
      kind === 'markdown' || kind === 'html-file' || kind === 'office'
      || kind === 'archive' || kind === 'rich'
    ) {
      const data = await api(`/files/rich-preview?path=${encodeURIComponent(entry.path)}`);
      const footer = buildRichPreviewFooter(data);
      if (data.format === 'markdown') {
        const rendered = typeof renderMarkdown === 'function'
          ? renderMarkdown(data.content || '')
          : escapeHtml(data.content || '');
        body.innerHTML = `
          <div class="markdown-body files-fullscreen-markdown">${rendered}</div>
          ${footer}`;
        return;
      }
      if (data.format === 'html') {
        body.innerHTML = `
          <div class="markdown-body files-fullscreen-markdown files-preview-office-html">${data.content || ''}</div>
          ${footer}`;
        return;
      }
      if (data.format === 'text') {
        body.innerHTML = `
          <pre class="files-fullscreen-text">${escapeHtml(data.content || '')}</pre>
          ${footer}`;
        return;
      }
      if (data.format === 'pdf') {
        const blob = await fetchFileBlob(entry.path);
        const url = URL.createObjectURL(blob);
        filesFullscreenBlobUrl = url;
        body.innerHTML = `
          <iframe class="files-fullscreen-pdf" title="${escapeAttr(entry.name)}" src="${url}"></iframe>
          ${footer}`;
        return;
      }
    }

    if (kind === 'text') {
      const data = await api(`/files/text-preview?path=${encodeURIComponent(entry.path)}`);
      const trunc = data.truncated ? '<p class="files-preview-hint">内容已截断</p>' : '';
      body.innerHTML = `
        <pre class="files-fullscreen-text">${escapeHtml(data.content || '')}</pre>
        ${trunc}`;
      return;
    }

    body.innerHTML = `
      <div class="files-fullscreen-binary">
        <div class="files-fullscreen-binary-icon" aria-hidden="true">${getFileGlyph(entry)}</div>
        <p class="files-preview-hint">此文件类型无法在应用内预览</p>
        <p class="files-preview-hint">可使用右上角「用系统程序打开」</p>
      </div>`;
  } catch (e) {
    body.innerHTML = `<div class="files-preview-error">加载失败: ${escapeHtml(e.message)}</div>`;
  }
}

async function openFileEntryFullscreen(tab, panelEl, entry) {
  if (isDriveBitLockerLocked(entry)) {
    const msg = typeof t === 'function' ? t('computer.driveBitLockerLockedOpen', 'BitLocker 已锁定，无法打开此磁盘') : 'BitLocker 已锁定，无法打开此磁盘';
    await showAlert(msg);
    return;
  }
  if (entry.is_dir) {
    navigateFiles(tab, panelEl, entry.path);
    return;
  }
  await openFilesFullscreenViewer(entry);
}

async function fetchThumbBlob(path, size) {
  const token = getSessionToken();
  const headers = token ? { 'X-DevTool-Session': token } : {};
  const res = await fetch(
    `${API}/files/thumbnail?path=${encodeURIComponent(path)}&size=${size}`,
    { headers },
  );
  if (!res.ok) throw new Error('缩略图加载失败');
  return res.blob();
}

async function loadFileThumbnails(panelEl, viewMode, entries) {
  if (viewMode === 'icons-md') return;

  const list = panelEl.querySelector('.files-list');
  if (!list) return;

  const key = panelEl.dataset.panelKey || panelEl.id || 'default';
  const existingObserver = filesThumbObservers.get(key);
  if (existingObserver) {
    existingObserver.disconnect();
    filesThumbObservers.delete(key);
  }

  const lazyOnly = panelEl.dataset.panelKey === 'gallery';
  const size = getThumbSize(viewMode, panelEl);
  const entryMap = new Map((entries || []).map((e) => [e.path, e]));
  const items = panelEl.querySelectorAll('.file-item');
  const pending = [];

  for (const item of items) {
    const path = item.dataset.path;
    const entry = entryMap.get(path) || {
      path,
      name: item.dataset.name || '',
      is_dir: item.dataset.isDir === 'true',
    };
    if (!shouldLoadEntryThumbnail(entry, viewMode)) continue;

    const img = item.querySelector('.file-thumb-img');
    const fallback = item.querySelector('.file-glyph-fallback');
    if (!img || !path) continue;

    pending.push({ item, path, img, fallback });
  }

  if (!pending.length) return;

  const loadOne = async ({ item, path, img, fallback }) => {
    if (item.dataset.thumbLoaded === '1' || item.dataset.thumbLoading === '1') return;
    item.dataset.thumbLoading = '1';
    try {
      const blob = await fetchThumbBlob(path, size);
      const url = URL.createObjectURL(blob);
      filesThumbBlobUrls.set(`${key}:${path}`, url);
      img.src = url;
      img.hidden = false;
      applyFileThumbImageFit(img, viewMode);
      if (fallback) fallback.classList.add('hidden');
      item.dataset.thumbLoaded = '1';
    } catch {
      if (fallback) {
        fallback.classList.remove('hidden');
        if (fallback.classList.contains('file-masonry-placeholder')) {
          const failedEntry = entryMap.get(path) || {
            path,
            name: item.dataset.name || '',
            is_dir: item.dataset.isDir === 'true',
          };
          fallback.textContent = getFileGlyph(failedEntry);
          fallback.classList.remove('file-masonry-placeholder');
        }
      }
    } finally {
      delete item.dataset.thumbLoading;
    }
  };

  const maxConcurrent = lazyOnly ? 2 : (viewMode === 'masonry' ? 3 : 4);
  let activeLoads = 0;
  const thumbPriorityQueue = [];
  let scheduleMasonryAfterQueue = viewMode === 'masonry';

  const enqueueThumbLoad = (data) => {
    if (data.item.dataset.thumbLoaded === '1' || data.item.dataset.thumbLoading === '1') return;
    if (thumbPriorityQueue.some((e) => e.data.item === data.item)) return;
    const priority = scoreThumbLoadPriority(data.item, list);
    thumbPriorityQueue.push({ data, priority });
    thumbPriorityQueue.sort((a, b) => a.priority - b.priority);
    pumpThumbLoads();
  };

  const onThumbQueueIdle = () => {
    if (scheduleMasonryAfterQueue) {
      scheduleMasonryAfterQueue = false;
      scheduleFilesMasonryLayout(panelEl);
    }
  };

  const pumpThumbLoads = () => {
    while (activeLoads < maxConcurrent && thumbPriorityQueue.length) {
      const { data } = thumbPriorityQueue.shift();
      activeLoads += 1;
      loadOne(data).finally(() => {
        activeLoads -= 1;
        pumpThumbLoads();
        if (activeLoads === 0 && thumbPriorityQueue.length === 0) onThumbQueueIdle();
      });
    }
    if (activeLoads === 0 && thumbPriorityQueue.length === 0) onThumbQueueIdle();
  };

  const observer = new IntersectionObserver((records) => {
    const visibleRecords = records
      .filter((rec) => rec.isIntersecting)
      .sort((a, b) => scoreThumbLoadPriority(a.target, list) - scoreThumbLoadPriority(b.target, list));
    visibleRecords.forEach((rec) => {
      const data = pending.find((p) => p.item === rec.target);
      if (data) enqueueThumbLoad(data);
      observer.unobserve(rec.target);
    });
  }, { root: list, rootMargin: lazyOnly ? '80px' : '120px', threshold: 0.01 });

  filesThumbObservers.set(key, observer);

  pending.forEach(({ item }) => observer.observe(item));

  const visibleFirst = pending
    .filter(({ item }) => scoreThumbLoadPriority(item, list) < 1e9)
    .sort((a, b) => scoreThumbLoadPriority(a.item, list) - scoreThumbLoadPriority(b.item, list));
  visibleFirst.forEach((data) => enqueueThumbLoad(data));

  if (!lazyOnly) {
    const hiddenLater = pending
      .filter(({ item }) => scoreThumbLoadPriority(item, list) >= 1e9)
      .sort((a, b) => Number(a.item.dataset.masonryOrder || 0) - Number(b.item.dataset.masonryOrder || 0));
    hiddenLater.forEach((data) => enqueueThumbLoad(data));
  }
}

function hideFilesContextMenu() {
  if (typeof hideAppContextMenu === 'function') hideAppContextMenu();
}

async function handleFilesContextAction(action, ctx) {
  if (!ctx) return;
  const { tab, panelEl, entry } = ctx;
  const root = tab.path || '';

  switch (action) {
    case 'open':
      await openFileEntry(tab, panelEl, entry);
      break;
    case 'copy':
      try {
        await api('/files/clipboard-copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paths: [entry.path] }),
        });
      } catch (e) {
        await showAlert(e.message);
      }
      break;
    case 'copy-rel':
      const rel = getRelativePath(root, entry.path);
      if (await copyTextToClipboard(rel)) {
        /* ok */
      } else await showAlert('复制失败');
      break;
    case 'copy-abs':
      if (await copyTextToClipboard(entry.path)) {
        /* ok */
      } else await showAlert('复制失败');
      break;
    case 'delete':
      const label = entry.is_dir ? '文件夹' : '文件';
      if (!(await showConfirm(`确定将${label}「${entry.name}」移到回收站？`, { danger: true }))) return;
      try {
        await api('/files/recycle-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: entry.path }),
        });
        tab.selectedPath = null;
        await loadFilesInPanel(tab, panelEl, tab.path);
      } catch (e) {
        await showAlert(e.message);
      }
      break;
    case 'properties':
      await showFilesPropertiesModal(entry, root);
      break;
    default:
      break;
  }
}

async function showFilesPropertiesModal(entry, root) {
  let overlay = document.getElementById('files-properties-modal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'files-properties-modal';
    overlay.className = 'modal modal-glass hidden';
    overlay.innerHTML = `
      <div class="modal-backdrop" data-close-files-props></div>
      <div class="modal-panel files-props-panel">
        <div class="modal-header">
          <h2>属性</h2>
          <button type="button" class="modal-close" data-close-files-props aria-label="关闭">×</button>
        </div>
        <div id="files-properties-body" class="modal-body"></div>
        <div class="form-actions files-props-actions">
          <button type="button" class="btn btn-primary" data-close-files-props>确定</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-close-files-props]').forEach(el => {
      el.addEventListener('click', () => overlay.classList.add('hidden'));
    });
  }

  const body = overlay.querySelector('#files-properties-body');
  body.innerHTML = '<div class="loading">加载中…</div>';
  overlay.classList.remove('hidden');

  try {
    const props = await loadFileProperties(entry, root);
    body.innerHTML = renderPropertiesListHtml(propertiesRowsFromProps(props));
  } catch (e) {
    body.innerHTML = `<div class="files-preview-error">${escapeHtml(e.message)}</div>`;
  }
}

function getFilesTabRoot(tab) {
  if (!tab) return '';
  ensureTabRootPath(tab);
  return tab.rootPath || tab.path || '';
}

function propertiesRowsFromProps(props) {
  const attr = props.attributes || {};
  const attrParts = [];
  if (attr.readonly) attrParts.push('只读');
  if (attr.hidden) attrParts.push('隐藏');
  if (attr.system) attrParts.push('系统');
  if (attr.archive) attrParts.push('存档');
  const rows = [
    ['名称', props.name],
    ['类型', props.kind],
    ['位置', props.path],
    ['相对路径', props.relative_path || '—'],
    ['大小', props.is_dir ? '—' : formatSize(props.size)],
    ['创建时间', formatFileDate(props.created)],
    ['修改时间', formatFileDate(props.modified)],
    ['访问时间', formatFileDate(props.accessed)],
  ];
  if (attrParts.length) rows.push(['属性', attrParts.join('、')]);
  return rows;
}

function renderPropertiesListHtml(rows, listClass = 'files-props-list') {
  return `<dl class="${listClass}">${rows.map(([k, v]) =>
    `<div class="files-props-row"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`
  ).join('')}</dl>`;
}

async function loadFileProperties(entry, root) {
  const q = new URLSearchParams({ path: entry.path });
  if (root) q.set('root', root);
  return await api(`/files/properties?${q.toString()}`);
}

function buildFilesPreviewInfoHtml(entry, props, options = {}) {
  const glyph = options.glyph || getFileGlyph(entry);
  const extraHtml = options.extraHtml || '';
  const actionsHtml = options.actionsHtml || '';
  return `
    <div class="files-preview-info">
      <div class="files-preview-info-icon" aria-hidden="true">${glyph}</div>
      ${renderPropertiesListHtml(propertiesRowsFromProps(props), 'files-props-list files-preview-props')}
      ${extraHtml}
      ${actionsHtml ? `<div class="files-preview-actions">${actionsHtml}</div>` : ''}
    </div>`;
}

function bindFilesPreviewFolderActions(body, entry, tab, panelEl) {
  body.querySelector('.files-preview-open-dir')?.addEventListener('click', () => {
    if (tab) navigateFiles(tab, panelEl, entry.path);
  });
  body.querySelector('.files-preview-cwd-btn')?.addEventListener('click', () => {
    setTerminalCwd(entry.path);
    switchPage('terminal');
  });
}

function bindFilesPreviewOpenSystem(body, entry) {
  body.querySelector('.files-preview-open-system')?.addEventListener('click', async () => {
    try {
      await api('/files/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: entry.path }),
      });
    } catch (e) {
      await showAlert(`打开失败: ${e.message}`);
    }
  });
}

async function fetchFileBlob(path) {
  const token = getSessionToken();
  const headers = token ? { 'X-DevTool-Session': token } : {};
  const res = await fetch(`${API}/files/raw?path=${encodeURIComponent(path)}`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }
  return res.blob();
}

function buildRichPreviewFooter(data) {
  const hints = [];
  if (data?.truncated) hints.push('内容已截断');
  if (data?.hint) hints.push(data.hint);
  if (!hints.length) return '';
  return `<p class="files-preview-hint">${escapeHtml(hints.join('；'))}</p>`;
}

async function renderRichFilesPreview(panelEl, body, entry, kind) {
  const data = await api(`/files/rich-preview?path=${encodeURIComponent(entry.path)}`);
  const footer = buildRichPreviewFooter(data);

  if (data.format === 'markdown') {
    const rendered = typeof renderMarkdown === 'function'
      ? renderMarkdown(data.content || '')
      : escapeHtml(data.content || '');
    body.innerHTML = `
      <div class="files-preview-rich markdown-body">${rendered}</div>
      ${footer}`;
    return;
  }

  if (data.format === 'html') {
    if (data.source === 'file' || kind === 'html-file') {
      body.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'files-preview-rich files-preview-html-frame-wrap';
      const iframe = document.createElement('iframe');
      iframe.className = 'files-preview-html-frame';
      iframe.setAttribute('sandbox', '');
      iframe.srcdoc = data.content || '';
      wrap.appendChild(iframe);
      body.appendChild(wrap);
      if (footer) {
        const foot = document.createElement('div');
        foot.innerHTML = footer;
        body.appendChild(foot.firstElementChild);
      }
      return;
    }
    body.innerHTML = `
      <div class="files-preview-rich markdown-body files-preview-office-html">${data.content || ''}</div>
      ${footer}`;
    return;
  }

  if (data.format === 'text') {
    body.innerHTML = `
      <pre class="files-preview-text files-preview-text-fill">${escapeHtml(data.content || '')}</pre>
      ${footer}`;
    return;
  }

  if (data.format === 'pdf') {
    await renderPdfFilesPreview(panelEl, body, entry);
    if (footer) {
      const foot = document.createElement('div');
      foot.innerHTML = footer;
      body.appendChild(foot.firstElementChild);
    }
    return;
  }

  throw new Error('无法显示预览');
}

async function showFilesPreview(panelEl, entry) {
  const body = panelEl.querySelector('.files-preview-body');
  const title = panelEl.querySelector('.files-preview-title');
  if (!body) return;

  const tabId = panelEl.dataset.id || panelEl.closest('[data-id]')?.dataset.id;
  const tab = tabId && filesTabManager ? filesTabManager.getTab(tabId) : null;
  const root = getFilesTabRoot(tab);

  revokePreviewBlob(panelEl);
  if (!entry) {
    if (title) title.textContent = '预览';
    body.innerHTML = '<div class="files-preview-empty">选择文件或文件夹以预览</div>';
    return;
  }

  if (title) title.textContent = entry.name || '预览';
  body.innerHTML = '<div class="loading">加载预览…</div>';

  const kind = getPreviewKind(entry);

  try {
    if (kind === 'folder') {
      let extraHtml = '';
      try {
        const data = await api(`/files?path=${encodeURIComponent(entry.path)}`);
        extraHtml = `<p class="files-preview-hint files-preview-info-hint">包含 ${data.entries.length} 个项目</p>`;
      } catch {
        /* ignore */
      }
      const props = await loadFileProperties(entry, root);
      body.innerHTML = buildFilesPreviewInfoHtml(entry, props, {
        glyph: '📁',
        extraHtml,
        actionsHtml: `
          <button type="button" class="btn btn-sm files-preview-open-dir">打开此文件夹</button>
          <button type="button" class="btn btn-sm files-preview-cwd-btn">设为终端目录</button>`,
      });
      bindFilesPreviewFolderActions(body, entry, tab, panelEl);
      return;
    }

    if (kind === 'image' || kind === 'video' || kind === 'audio') {
      await renderMediaFilesPreview(panelEl, body, entry, kind);
      return;
    }

    if (kind === 'pdf') {
      await renderPdfFilesPreview(panelEl, body, entry);
      return;
    }

    if (
      kind === 'markdown' || kind === 'html-file' || kind === 'office'
      || kind === 'archive' || kind === 'rich'
    ) {
      await renderRichFilesPreview(panelEl, body, entry, kind);
      return;
    }

    if (kind === 'text') {
      try {
        const data = await api(`/files/text-preview?path=${encodeURIComponent(entry.path)}`);
        const trunc = data.truncated ? '<p class="files-preview-hint">内容已截断</p>' : '';
        body.innerHTML = `
          <pre class="files-preview-text files-preview-text-fill">${escapeHtml(data.content || '')}</pre>
          ${trunc}`;
        return;
      } catch {
        /* 后端判定为二进制或过大时，尝试富预览或属性信息 */
      }
    }

    if (kind === 'binary') {
      try {
        await renderRichFilesPreview(panelEl, body, entry, kind);
        return;
      } catch {
        try {
          const data = await api(`/files/text-preview?path=${encodeURIComponent(entry.path)}`);
          const trunc = data.truncated ? '<p class="files-preview-hint">内容已截断</p>' : '';
          body.innerHTML = `
            <pre class="files-preview-text files-preview-text-fill">${escapeHtml(data.content || '')}</pre>
            ${trunc}`;
          return;
        } catch {
          /* 显示属性 */
        }
      }
    }

    const props = await loadFileProperties(entry, root);
    body.innerHTML = buildFilesPreviewInfoHtml(entry, props, {
      actionsHtml: '<button type="button" class="btn btn-sm files-preview-open-system">用系统程序打开</button>',
    });
    bindFilesPreviewOpenSystem(body, entry);
  } catch (e) {
    body.innerHTML = `<div class="files-preview-error">预览失败: ${escapeHtml(e.message)}</div>`;
  }
}

function selectFileEntry(tab, panelEl, entry, itemEl) {
  tab.selectedPath = entry.path;
  panelEl.querySelectorAll('.file-item.selected').forEach(el => el.classList.remove('selected'));
  if (itemEl) itemEl.classList.add('selected');
  if (isFilesPreviewOpen(panelEl)) showFilesPreview(panelEl, entry);
}

function applyFilesViewMode(panelEl, mode) {
  const list = panelEl.querySelector('.files-list');
  if (!list) return;
  const viewMode = normalizeFilesViewMode(mode);
  list.classList.remove('view-details', 'view-icons-md', 'view-thumb', 'view-masonry');
  list.classList.add(`view-${viewMode}`);
  panelEl.querySelectorAll('.files-view-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewMode);
  });
  renderFilesListHeader(panelEl, viewMode);
}

function renderFilesListHeader(panelEl, viewMode) {
  const wrap = panelEl.querySelector('.files-list-wrap');
  if (!wrap) return;
  let header = wrap.querySelector('.files-list-header');
  if (viewMode !== 'details') {
    if (header) header.remove();
    return;
  }
  if (!header) {
    header = document.createElement('div');
    header.className = 'files-list-header';
    header.innerHTML = `
      <span class="files-list-header-thumb" aria-hidden="true"></span>
      <span class="files-list-header-name">名称</span>
      <span class="files-list-header-type">类型</span>
      <span class="files-list-header-size">大小</span>
      <span class="files-list-header-date">修改日期</span>
    `;
    wrap.insertBefore(header, wrap.querySelector('.files-list'));
  }
}

function renderFilesPanel(tab, panelEl) {
  ensureTabHistory(tab);
  ensureTabRootPath(tab);
  ensureTabTitle(tab);
  if (!tab.viewMode) tab.viewMode = getFilesViewMode();
  else tab.viewMode = normalizeFilesViewMode(tab.viewMode);
  panelEl.dataset.panelKey = tab.id;

  panelEl.innerHTML = `
    <div class="files-panel">
      <div class="files-nav-bar">
        <div class="files-nav-buttons">
          <button type="button" class="files-nav-btn files-root" data-i18n-title="files.goRoot" title="回到初始文件夹" aria-label="回到初始文件夹">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M8 1.5 2.5 6.5V13a1 1 0 0 0 1 1h3v-4.5h3V14h3a1 1 0 0 0 1-1V6.5L8 1.5Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>
            </svg>
          </button>
          <button type="button" class="files-nav-btn files-back" title="后退" aria-label="后退">←</button>
          <button type="button" class="files-nav-btn files-forward" title="前进" aria-label="前进">→</button>
          <button type="button" class="files-nav-btn files-up" title="上级文件夹" aria-label="上级文件夹">↑</button>
        </div>
        <div class="files-address-bar">
          <div class="files-breadcrumb"></div>
        </div>
        <button type="button" class="files-preview-toggle note-preview-toggle" aria-pressed="false" title="文件预览">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h11A1.5 1.5 0 0 1 15 3.5v8A1.5 1.5 0 0 1 13.5 13h-11A1.5 1.5 0 0 1 1 11.5v-8z" fill="none" stroke="currentColor" stroke-width="1.2"/>
            <path d="M5 6.5 7 8.5 11 4.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>预览</span>
        </button>
        <div class="files-view-modes" role="group" aria-label="视图">
          <button type="button" class="files-view-btn" data-view="details" title="详细信息">☰</button>
          <button type="button" class="files-view-btn" data-view="icons-md" title="中等图标">▦</button>
          <button type="button" class="files-view-btn" data-view="thumb" title="缩略图">▣</button>
          <button type="button" class="files-view-btn" data-view="masonry" title="瀑布流">▥</button>
        </div>
      </div>
      <div class="files-body files-split">
        <div class="files-list-wrap">
          <div class="files-list"><div class="loading">加载中...</div></div>
        </div>
        <div class="files-preview-shell hidden">
          <div class="files-preview-resizer" title="拖动调整预览宽度" aria-hidden="true"></div>
          <aside class="files-preview" aria-label="文件预览">
            <div class="files-preview-header">
              <span class="files-preview-title">预览</span>
            </div>
            <div class="files-preview-body">
              <div class="files-preview-empty">选择文件或文件夹以预览</div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  `;

  panelEl.querySelector('.files-root').addEventListener('click', () => goFilesRoot(tab, panelEl));
  panelEl.querySelector('.files-back').addEventListener('click', () => goFilesBack(tab, panelEl));
  panelEl.querySelector('.files-forward').addEventListener('click', () => goFilesForward(tab, panelEl));
  panelEl.querySelector('.files-up').addEventListener('click', () => {
    const parent = getParentPathForTab(tab, tab.path);
    if (parent || isComputerTab(tab)) navigateFiles(tab, panelEl, parent || tab.rootPath);
  });

  if (isComputerTab(tab)) {
    const rootBtn = panelEl.querySelector('.files-root');
    if (rootBtn) {
      rootBtn.title = typeof t === 'function' ? t('computer.goRoot', '回到此电脑') : '回到此电脑';
      rootBtn.setAttribute('aria-label', rootBtn.title);
    }
  }

  panelEl.querySelectorAll('.files-view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = normalizeFilesViewMode(btn.dataset.view);
      tab.viewMode = mode;
      setFilesViewMode(mode);
      persistFilesTab(tab);
      loadFilesInPanel(tab, panelEl, tab.path);
    });
  });

  applyFilesViewMode(panelEl, tab.viewMode);
  bindFilesPreviewChrome(panelEl);
  const listWrap = panelEl.querySelector('.files-list-wrap');
  if (listWrap && !listWrap.dataset.scrollPersistBound) {
    listWrap.dataset.scrollPersistBound = '1';
    listWrap.addEventListener('scroll', () => {
      clearTimeout(listWrap._filesScrollTimer);
      listWrap._filesScrollTimer = setTimeout(() => {
        tab.listScrollTop = listWrap.scrollTop || 0;
        persistFilesTab(tab);
      }, 200);
    }, { passive: true });
  }
  loadFilesInPanel(tab, panelEl, tab.path || '');
}

function getFilesPreviewDefaultWidth(panelEl) {
  const body = panelEl?.querySelector('.files-body');
  const bodyW = body?.clientWidth || 0;
  if (bodyW > 0) {
    return Math.max(
      FILES_PREVIEW_WIDTH_MIN,
      Math.floor(bodyW * FILES_PREVIEW_WIDTH_DEFAULT_RATIO),
    );
  }
  return 480;
}

function getFilesPreviewWidth(panelEl) {
  let stored = null;
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('files.preview_width');
    if (Number.isFinite(scoped) && scoped >= FILES_PREVIEW_WIDTH_MIN) stored = scoped;
    if (!stored) {
      const legacy = uiGetGlobal('files_preview_width_legacy');
      if (Number.isFinite(legacy) && legacy >= FILES_PREVIEW_WIDTH_MIN) stored = legacy;
    }
  }
  if (!stored) {
    const raw = localStorage.getItem(FILES_PREVIEW_WIDTH_KEY);
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= FILES_PREVIEW_WIDTH_MIN) stored = parsed;
  }
  if (stored != null) {
    if (stored === 320 && panelEl) {
      return getFilesPreviewDefaultWidth(panelEl);
    }
    return stored;
  }
  return getFilesPreviewDefaultWidth(panelEl);
}

function getFilesPreviewMaxWidth(panelEl) {
  const body = panelEl.querySelector('.files-body');
  const bodyW = body?.clientWidth || 0;
  if (bodyW > 0) {
    return Math.max(FILES_PREVIEW_WIDTH_MIN, Math.floor(bodyW * FILES_PREVIEW_WIDTH_MAX_RATIO));
  }
  return 640;
}

function clampFilesPreviewWidth(px, panelEl) {
  const max = getFilesPreviewMaxWidth(panelEl);
  return Math.max(FILES_PREVIEW_WIDTH_MIN, Math.min(px, max));
}

function setFilesPreviewWidth(px, panelEl, persist = true) {
  const w = clampFilesPreviewWidth(px, panelEl);
  if (persist) {
    if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetProjectScoped('files.preview_width', w);
    }
    localStorage.setItem(FILES_PREVIEW_WIDTH_KEY, String(w));
  }
  const panel = panelEl.querySelector('.files-panel');
  if (panel) panel.style.setProperty('--files-preview-width', `${w}px`);
  return w;
}

function applyFilesPreviewLayout(panelEl) {
  setFilesPreviewOpen(panelEl, getFilesPreviewOpenStored(), false);
}

function bindFilesPreviewChrome(panelEl) {
  applyFilesPreviewLayout(panelEl);

  requestAnimationFrame(() => {
    if (isFilesPreviewOpen(panelEl)) {
      setFilesPreviewWidth(getFilesPreviewWidth(panelEl), panelEl, false);
    }
  });

  const toggleBtn = panelEl.querySelector('.files-preview-toggle');
  const resizer = panelEl.querySelector('.files-preview-resizer');

  toggleBtn?.addEventListener('click', () => {
    setFilesPreviewOpen(panelEl, !isFilesPreviewOpen(panelEl));
  });

  resizer?.addEventListener('mousedown', (e) => {
    if (!isFilesPreviewOpen(panelEl)) return;
    e.preventDefault();

    const shell = panelEl.querySelector('.files-preview-shell');
    const startX = e.clientX;
    const startW = shell?.offsetWidth || getFilesPreviewWidth(panelEl);

    const onMove = (ev) => {
      const delta = startX - ev.clientX;
      setFilesPreviewWidth(startW + delta, panelEl, false);
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('files-preview-resizing');
      const shell = panelEl.querySelector('.files-preview-shell');
      if (shell) setFilesPreviewWidth(shell.offsetWidth, panelEl, true);
    };

    document.body.classList.add('files-preview-resizing');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function updateFilesNavState(tab, panelEl) {
  ensureTabHistory(tab);
  ensureTabRootPath(tab);
  const root = panelEl.querySelector('.files-root');
  const back = panelEl.querySelector('.files-back');
  const forward = panelEl.querySelector('.files-forward');
  const up = panelEl.querySelector('.files-up');
  if (root) root.disabled = !tab.rootPath || tab.path === tab.rootPath;
  if (back) back.disabled = tab.historyIndex <= 0;
  if (forward) forward.disabled = tab.historyIndex >= tab.history.length - 1;
  if (up) up.disabled = !getParentPathForTab(tab, tab.path);
}

function renderFilesBreadcrumb(tab, panelEl, currentPath) {
  const breadcrumb = panelEl.querySelector('.files-breadcrumb');
  if (!breadcrumb) return;

  const segments = buildPathSegmentsForTab(tab, currentPath);
  if (segments.length === 0) {
    breadcrumb.innerHTML = '<span class="breadcrumb-empty">未选择路径</span>';
    return;
  }

  breadcrumb.innerHTML = segments.map((seg, i) => {
    const sep = i > 0 ? '<span class="breadcrumb-sep">›</span>' : '';
    const isLast = i === segments.length - 1;
    return `${sep}<button type="button" class="breadcrumb-seg${isLast ? ' current' : ''}" data-path="${escapeAttr(seg.path)}">${escapeHtml(seg.label)}</button>`;
  }).join('');

  breadcrumb.querySelectorAll('.breadcrumb-seg').forEach(btn => {
    btn.addEventListener('click', () => navigateFiles(tab, panelEl, btn.dataset.path));
  });
}

function persistFilesTab(tab) {
  ensureTabRootPath(tab);
  ensureTabTitle(tab);
  const manager = getTabManager(tab);
  const panelEl = manager?.panelsEl?.querySelector(`[data-id="${tab.id}"]`);
  const wrap = panelEl?.querySelector('.files-list-wrap');
  if (wrap) tab.listScrollTop = wrap.scrollTop || 0;
  manager?.updateTab(tab.id, {
    path: tab.path,
    rootPath: tab.rootPath,
    title: tab.title,
    history: tab.history,
    historyIndex: tab.historyIndex,
    viewMode: tab.viewMode,
    selectedPath: tab.selectedPath,
    listScrollTop: tab.listScrollTop || 0,
    browserKind: tab.browserKind,
  });
}

function goFilesRoot(tab, panelEl) {
  ensureTabRootPath(tab);
  if (!tab.rootPath || tab.path === tab.rootPath) return;
  navigateFiles(tab, panelEl, tab.rootPath);
}

function navigateFiles(tab, panelEl, path) {
  ensureTabHistory(tab);
  if (!path && !isComputerTab(tab)) return;

  if (tab.history[tab.historyIndex] !== path) {
    if (tab.historyIndex < tab.history.length - 1) {
      tab.history = tab.history.slice(0, tab.historyIndex + 1);
    }
    tab.history.push(path);
    tab.historyIndex = tab.history.length - 1;
  }

  tab.selectedPath = null;
  loadFilesInPanel(tab, panelEl, path);
}

function goFilesBack(tab, panelEl) {
  ensureTabHistory(tab);
  if (tab.historyIndex <= 0) return;
  tab.historyIndex--;
  tab.selectedPath = null;
  loadFilesInPanel(tab, panelEl, tab.history[tab.historyIndex]);
}

function goFilesForward(tab, panelEl) {
  ensureTabHistory(tab);
  if (tab.historyIndex >= tab.history.length - 1) return;
  tab.historyIndex++;
  tab.selectedPath = null;
  loadFilesInPanel(tab, panelEl, tab.history[tab.historyIndex]);
}

function buildFileItemHtml(entry, viewMode, orderIndex = 0) {
  const glyph = getFileGlyph(entry);
  const mode = normalizeFilesViewMode(viewMode);
  const lockedClass = isDriveBitLockerLocked(entry) ? ' file-item-locked' : '';
  const lockedTag = isDriveBitLockerLocked(entry)
    ? `<span class="file-drive-locked-tag">${escapeHtml(typeof t === 'function' ? t('computer.driveBitLockerLocked', 'BitLocker 已锁定') : 'BitLocker 已锁定')}</span>`
    : '';
  const dataAttrs = `data-path="${escapeAttr(entry.path)}" data-is-dir="${entry.is_dir}" data-name="${escapeAttr(entry.name)}" data-masonry-order="${orderIndex}" data-bitlocker-locked="${entry.bitlocker_locked ? '1' : '0'}"`;

  if (mode === 'details') {
    const typeLabel = getFileTypeLabel(entry);
    const size = isDriveBitLockerLocked(entry)
      ? (typeof t === 'function' ? t('computer.driveBitLockerLocked', 'BitLocker 已锁定') : 'BitLocker 已锁定')
      : (entry.is_dir ? '—' : formatSize(entry.size) || '—');
    const date = formatFileDate(entry.modified);
    return `<div class="file-item file-item-details${lockedClass}" ${dataAttrs}>
      <div class="file-thumb-wrap file-type-thumb" aria-hidden="true">
        <img class="file-thumb-img" alt="" hidden>
        <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}">${glyph}</span>
      </div>
      <span class="file-col file-col-name" title="${escapeAttr(getFileDisplayName(entry))}">${escapeHtml(getFileDisplayName(entry))}${lockedTag}</span>
      <span class="file-col file-col-type">${escapeHtml(typeLabel)}</span>
      <span class="file-col file-col-size">${escapeHtml(size)}</span>
      <span class="file-col file-col-date">${escapeHtml(date)}</span>
    </div>`;
  }

  if (mode === 'icons-md') {
    return `<div class="file-item file-item-icon-md${lockedClass}" ${dataAttrs}>
      <div class="file-thumb-wrap file-type-thumb-md" aria-hidden="true">
        <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}">${glyph}</span>
      </div>
      <span class="file-name" title="${escapeAttr(getFileDisplayName(entry))}">${escapeHtml(getFileDisplayName(entry))}${lockedTag}</span>
    </div>`;
  }

  if (mode === 'masonry') {
    const visual = entrySupportsVisualThumbnail(entry);
    const w = Number(entry.width) || 0;
    const h = Number(entry.height) || 0;
    const hasAspect = visual && w > 0 && h > 0;
    const aspectAttr = hasAspect ? ` data-aspect-w="${w}" data-aspect-h="${h}"` : '';
    const aspectStyle = hasAspect ? ` style="aspect-ratio:${w} / ${h}"` : '';
    const aspectClass = hasAspect ? ' file-thumb-masonry-has-aspect' : '';
    return `<div class="file-item file-item-masonry${visual ? ' file-item-masonry-visual' : ''}${lockedClass}" ${dataAttrs}${aspectAttr}>
      <div class="file-thumb-wrap file-thumb-masonry${visual ? ' file-thumb-masonry-visual' : ''}${aspectClass}"${aspectStyle} aria-hidden="true">
        <img class="file-thumb-img" alt="" hidden>
        <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}${visual ? ' file-masonry-placeholder' : ''}">${visual ? '' : glyph}</span>
      </div>
      <span class="file-name" title="${escapeAttr(getFileDisplayName(entry))}">${escapeHtml(getFileDisplayName(entry))}${lockedTag}</span>
    </div>`;
  }

  return `<div class="file-item file-item-thumb${lockedClass}" ${dataAttrs}>
    <div class="file-thumb-wrap file-thumb-lg" aria-hidden="true">
      <img class="file-thumb-img" alt="" hidden>
      <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}">${glyph}</span>
    </div>
    <span class="file-name" title="${escapeAttr(getFileDisplayName(entry))}">${escapeHtml(getFileDisplayName(entry))}${lockedTag}</span>
  </div>`;
}

function bindFileItems(tab, panelEl, entries) {
  const list = panelEl.querySelector('.files-list');
  list.querySelectorAll('.file-item').forEach(item => {
    const path = item.dataset.path;
    const entry = entries.find(e => e.path === path);
    if (!entry) return;

    item.addEventListener('click', (e) => {
      e.preventDefault();
      selectFileEntry(tab, panelEl, entry, item);
    });

    item.addEventListener('dblclick', (e) => {
      e.preventDefault();
      selectFileEntry(tab, panelEl, entry, item);
      openFileEntryFullscreen(tab, panelEl, entry);
    });
  });

  if (tab.selectedPath) {
    const entry = entries.find(e => e.path === tab.selectedPath);
    let selectedEl = null;
    list.querySelectorAll('.file-item').forEach(el => {
      if (el.dataset.path === tab.selectedPath) selectedEl = el;
    });
    if (selectedEl && entry) {
      selectedEl.classList.add('selected');
      if (isFilesPreviewOpen(panelEl)) showFilesPreview(panelEl, entry);
    } else {
      tab.selectedPath = null;
      if (isFilesPreviewOpen(panelEl)) showFilesPreview(panelEl, null);
    }
  }
}

async function loadFilesInPanel(tab, panelEl, path) {
  const list = panelEl.querySelector('.files-list');
  if (!list) return;

  list.innerHTML = '<div class="loading">加载中...</div>';
  revokePreviewBlob(panelEl);
  revokePanelThumbs(panelEl);
  if (!tab.selectedPath && isFilesPreviewOpen(panelEl)) showFilesPreview(panelEl, null);

  if (!path && !isComputerTab(tab)) {
    list.innerHTML = '<div class="loading">请选择文件夹</div>';
    renderFilesBreadcrumb(tab, panelEl, '');
    updateFilesNavState(tab, panelEl);
    return;
  }

  const browsePath = isComputerTab(tab) ? (path || THIS_PC_PATH) : path;

  try {
    const data = isComputerTab(tab)
      ? await api(`/computer?path=${encodeURIComponent(browsePath)}`)
      : await api(`/files?path=${encodeURIComponent(browsePath)}`);
    tab.path = data.path;
    if (tab.history[tab.historyIndex] !== data.path) {
      tab.history[tab.historyIndex] = data.path;
    }
    persistFilesTab(tab);

    renderFilesBreadcrumb(tab, panelEl, data.path);
    updateFilesNavState(tab, panelEl);
    applyFilesViewMode(panelEl, tab.viewMode || getFilesViewMode());

    if (data.entries.length === 0) {
      const emptyMsg = isComputerTab(tab) && data.path === RECYCLE_BIN_PATH
        ? (typeof t === 'function' ? t('computer.recycleBinEmpty', '回收站是空的') : '回收站是空的')
        : (isComputerTab(tab) && data.path === THIS_PC_PATH ? '未检测到磁盘' : '空目录');
      list.innerHTML = `<div class="loading">${emptyMsg}</div>`;
      return;
    }

    const viewMode = normalizeFilesViewMode(tab.viewMode || getFilesViewMode());
    tab.viewMode = viewMode;
    list.innerHTML = data.entries.map((entry, index) => buildFileItemHtml(entry, viewMode, index)).join('');
    bindFileItems(tab, panelEl, data.entries);
    if (viewMode === 'masonry') {
      layoutFilesMasonry(panelEl);
      bindFilesMasonryResize(panelEl);
    }
    loadFileThumbnails(panelEl, viewMode, data.entries);
    const wrap = panelEl.querySelector('.files-list-wrap');
    if (wrap && Number.isFinite(tab.listScrollTop) && tab.listScrollTop > 0) {
      requestAnimationFrame(() => {
        wrap.scrollTop = tab.listScrollTop;
      });
    }
  } catch (e) {
    list.innerHTML = `<div class="loading">错误: ${escapeHtml(e.message)}</div>`;
    renderFilesBreadcrumb(tab, panelEl, browsePath);
    updateFilesNavState(tab, panelEl);
  }
}

function initFilesPage() {
  if (!filesPageInitialized) {
    filesTabManager = new SubTabManager({
      hostId: 'files-subtabs',
      storageKey: 'devtools_files_tabs',
      uiSubtabKey: 'files',
      uiScope: 'project',
      minTabs: 0,
      emptyLabel: '',
      emptyPanelMessage: '暂无打开的文件夹，点击标签栏右侧 + 选择文件夹',
      getCloseMessage: (tab) => t('files.closeTabConfirm', { title: tab.title }),
      onAddTab: createFilesTabFromPicker,
      onRestoreTab: async () => null,
      renderPanelContent: renderFilesPanel,
    });
    filesPageInitialized = true;
  }

  refreshFilesTabs();
}

function syncFilesTabTitles() {
  if (!filesTabManager) return;
  filesTabManager.tabs.forEach((tab) => {
    ensureTabTitle(tab);
    filesTabManager.updateTab(tab.id, { title: tab.title });
  });
}

async function refreshFilesTabs() {
  if (!filesTabManager) return;
  await filesTabManager.refreshForProject();
  syncFilesTabTitles();
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const item = e.target.closest('.file-item');
    if (!item) return null;
    const host = item.closest('#files-subtabs, #computer-subtabs');
    if (!host) return null;
    const panelEl = item.closest('.subtab-panel');
    const manager = host.id === 'computer-subtabs' ? computerTabManager : filesTabManager;
    if (!panelEl || !manager) return null;
    const tab = manager.getTab(panelEl.dataset.id);
    if (!tab) return null;
    const entry = {
      path: item.dataset.path,
      name: item.dataset.name,
      is_dir: item.dataset.isDir === 'true',
    };
    selectFileEntry(tab, panelEl, entry, item);
    return {
      items: [
        { id: 'open', label: entry.is_dir ? t('ctx.openFolder') : t('ctx.open') },
        { id: '_sep' },
        { id: 'copy', label: t('ctx.copyClipboard') },
        { id: '_sep' },
        { id: 'copy-rel', label: t('ctx.copyRelPath') },
        { id: 'copy-abs', label: t('ctx.copyAbsPath') },
        { id: '_sep' },
        { id: 'delete', label: t('ctx.moveToTrash'), danger: true },
        { id: '_sep' },
        { id: 'properties', label: t('ctx.properties') },
      ],
      state: { tab, panelEl, entry },
      onAction: handleFilesContextAction,
    };
  }, 80);
}

window.FilesBrowser = {
  normalizeFilesViewMode,
  buildPathSegments,
  getParentPath,
  buildFileItemHtml,
  applyFilesViewMode,
  layoutFilesMasonry,
  bindFilesMasonryResize,
  loadFileThumbnails,
  showFilesPreview,
  revokePreviewBlob,
  FILES_PREVIEW_WIDTH_MIN,
  FILES_PREVIEW_WIDTH_DEFAULT_RATIO,
  FILES_PREVIEW_WIDTH_MAX_RATIO,
};

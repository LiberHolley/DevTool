// --- 文件浏览（多文件夹 Tab + 图标视图 + 预览） ---

const FILES_VIEW_KEY = 'devtools_files_view_mode';
const FILES_PREVIEW_WIDTH_KEY = 'devtools_files_preview_width';
const FILES_PREVIEW_COLLAPSED_KEY = 'devtools_files_preview_collapsed';
const FILES_PREVIEW_WIDTH_DEFAULT = 320;
const FILES_PREVIEW_WIDTH_MIN = 200;
const FILES_PREVIEW_WIDTH_MAX_RATIO = 0.65;
const IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif',
]);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac']);
const TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.json', '.xml', '.html', '.htm', '.css', '.js', '.ts',
  '.jsx', '.tsx', '.vue', '.py', '.java', '.c', '.cpp', '.h', '.hpp', '.cs', '.go',
  '.rs', '.rb', '.php', '.sql', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.log', '.sh', '.bat', '.ps1', '.env', '.csv', '.gitignore', '.dockerfile',
]);

let filesTabManager = null;
let filesPageInitialized = false;
const filesPreviewBlobUrls = new Map();
const filesThumbBlobUrls = new Map();
let filesContextMenuEl = null;
let filesContextState = null;
const filesThumbObservers = new Map();

const FILES_VIEW_MODES = ['details', 'icons-md', 'thumb'];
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
  return normalizeFilesViewMode(localStorage.getItem(FILES_VIEW_KEY));
}

function setFilesViewMode(mode) {
  localStorage.setItem(FILES_VIEW_KEY, normalizeFilesViewMode(mode));
}

function pathBasename(path) {
  if (!path) return '新文件夹';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

function pathSeparator(path) {
  return path && path.includes('\\') ? '\\' : '/';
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

function getFileGlyph(entry) {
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
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (TEXT_EXTS.has(ext)) return 'text';
  return 'binary';
}

function ensureTabHistory(tab) {
  if (!tab.history || tab.history.length === 0) {
    tab.history = tab.path ? [tab.path] : [];
    tab.historyIndex = tab.path ? 0 : -1;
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
    alert(`选择文件夹失败: ${e.message}`);
    return null;
  }
}

async function createFilesTabFromPicker() {
  const path = await pickFolderPath();
  if (!path) return null;
  const tab = {
    id: generateTabId(),
    path,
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

function getThumbSize(viewMode) {
  if (viewMode === 'details') return 32;
  if (viewMode === 'thumb') return 256;
  return 48;
}

function shouldLoadEntryThumbnail(entry, viewMode) {
  if (viewMode === 'icons-md') return false;
  if (viewMode === 'thumb') return true;
  if (viewMode === 'details') {
    if (entry.is_dir) return true;
    const ext = fileExtension(entry.name);
    return !IMAGE_EXTS.has(ext) && !VIDEO_EXTS.has(ext);
  }
  return false;
}

function getFileTypeLabel(entry) {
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
    alert(`打开失败: ${e.message}`);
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
        alert(`打开失败: ${e.message}`);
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

  const size = getThumbSize(viewMode);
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
      if (fallback) fallback.classList.add('hidden');
      item.dataset.thumbLoaded = '1';
    } catch {
      if (fallback) fallback.classList.remove('hidden');
    } finally {
      delete item.dataset.thumbLoading;
    }
  };

  const observer = new IntersectionObserver((records) => {
    records.forEach((rec) => {
      if (!rec.isIntersecting) return;
      const data = pending.find((p) => p.item === rec.target);
      if (data) loadOne(data);
      observer.unobserve(rec.target);
    });
  }, { root: list, rootMargin: '120px', threshold: 0.01 });

  filesThumbObservers.set(key, observer);

  pending.forEach(({ item }) => observer.observe(item));

  const visible = pending.filter(({ item }) => isFileItemVisibleInList(item, list));
  const hidden = pending.filter(({ item }) => !isFileItemVisibleInList(item, list));
  const ordered = [...visible, ...hidden];

  const concurrency = 4;
  let cursor = 0;
  async function worker() {
    while (cursor < ordered.length) {
      const job = ordered[cursor++];
      await loadOne(job);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ordered.length) }, () => worker()));
}

function ensureFilesContextMenu() {
  if (filesContextMenuEl) return filesContextMenuEl;
  filesContextMenuEl = document.createElement('div');
  filesContextMenuEl.id = 'files-context-menu';
  filesContextMenuEl.className = 'files-context-menu hidden';
  filesContextMenuEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || !filesContextState) return;
    handleFilesContextAction(btn.dataset.action);
  });
  document.body.appendChild(filesContextMenuEl);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#files-context-menu')) hideFilesContextMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideFilesContextMenu();
  });
  return filesContextMenuEl;
}

function hideFilesContextMenu() {
  if (filesContextMenuEl) filesContextMenuEl.classList.add('hidden');
  filesContextState = null;
}

function showFilesContextMenu(x, y, tab, panelEl, entry) {
  const menu = ensureFilesContextMenu();
  filesContextState = { tab, panelEl, entry };

  const isDir = entry.is_dir;
  menu.innerHTML = `
    <button type="button" class="files-ctx-item" data-action="open">${isDir ? '打开' : '打开'}</button>
    <div class="files-ctx-sep"></div>
    <button type="button" class="files-ctx-item" data-action="copy">复制</button>
    <div class="files-ctx-sep"></div>
    <button type="button" class="files-ctx-item" data-action="copy-rel">复制相对路径</button>
    <button type="button" class="files-ctx-item" data-action="copy-abs">复制绝对路径</button>
    <div class="files-ctx-sep"></div>
    <button type="button" class="files-ctx-item" data-action="delete">删除</button>
    <div class="files-ctx-sep"></div>
    <button type="button" class="files-ctx-item" data-action="properties">属性</button>
  `;

  menu.classList.remove('hidden');
  menu.style.visibility = 'hidden';
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  menu.style.left = `${Math.min(x, window.innerWidth - mw - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - mh - 8)}px`;
  menu.style.visibility = '';
}

async function handleFilesContextAction(action) {
  const ctx = filesContextState;
  hideFilesContextMenu();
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
        alert(e.message);
      }
      break;
    case 'copy-rel':
      const rel = getRelativePath(root, entry.path);
      if (await copyTextToClipboard(rel)) {
        /* ok */
      } else alert('复制失败');
      break;
    case 'copy-abs':
      if (await copyTextToClipboard(entry.path)) {
        /* ok */
      } else alert('复制失败');
      break;
    case 'delete':
      const label = entry.is_dir ? '文件夹' : '文件';
      if (!confirm(`确定将${label}「${entry.name}」移到回收站？`)) return;
      try {
        await api('/files/recycle-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: entry.path }),
        });
        tab.selectedPath = null;
        await loadFilesInPanel(tab, panelEl, tab.path);
      } catch (e) {
        alert(e.message);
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
    overlay.className = 'modal hidden';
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
    const q = new URLSearchParams({ path: entry.path });
    if (root) q.set('root', root);
    const props = await api(`/files/properties?${q.toString()}`);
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

    body.innerHTML = `<dl class="files-props-list">${rows.map(([k, v]) =>
      `<div class="files-props-row"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`
    ).join('')}</dl>`;
  } catch (e) {
    body.innerHTML = `<div class="files-preview-error">${escapeHtml(e.message)}</div>`;
  }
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

function formatFileDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function renderPreviewMeta(entry) {
  const rows = [
    ['名称', entry.name],
    ['路径', entry.path],
    ['类型', entry.is_dir ? '文件夹' : '文件'],
  ];
  if (!entry.is_dir && entry.size != null) {
    rows.push(['大小', formatSize(entry.size)]);
  }
  if (entry.modified) {
    rows.push(['修改时间', formatFileDate(entry.modified)]);
  }
  return `<dl class="files-preview-meta">${rows.map(([k, v]) =>
    `<div class="files-preview-meta-row"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`
  ).join('')}</dl>`;
}

async function showFilesPreview(panelEl, entry) {
  const body = panelEl.querySelector('.files-preview-body');
  const title = panelEl.querySelector('.files-preview-title');
  if (!body) return;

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
      let childHint = '';
      try {
        const data = await api(`/files?path=${encodeURIComponent(entry.path)}`);
        childHint = `<p class="files-preview-hint">包含 ${data.entries.length} 个项目</p>`;
      } catch {
        /* ignore */
      }
      body.innerHTML = `
        <div class="files-preview-folder">
          <div class="files-preview-folder-icon" aria-hidden="true">📁</div>
          ${renderPreviewMeta(entry)}
          ${childHint}
          <div class="files-preview-actions">
            <button type="button" class="btn btn-sm files-preview-open-dir">打开此文件夹</button>
            <button type="button" class="btn btn-sm files-preview-cwd-btn">设为终端目录</button>
          </div>
        </div>`;
      body.querySelector('.files-preview-open-dir')?.addEventListener('click', () => {
        const tabId = panelEl.closest('[data-id]')?.dataset.id;
        const tab = filesTabManager?.getTab(tabId);
        if (tab) navigateFiles(tab, panelEl, entry.path);
      });
      body.querySelector('.files-preview-cwd-btn')?.addEventListener('click', () => {
        setTerminalCwd(entry.path);
        switchPage('terminal');
      });
      return;
    }

    if (kind === 'image') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      const key = panelEl.dataset.panelKey || panelEl.id || 'default';
      filesPreviewBlobUrls.set(key, url);
      body.innerHTML = `
        <div class="files-preview-media-wrap">
          <img class="files-preview-image" src="${url}" alt="${escapeAttr(entry.name)}">
        </div>
        ${renderPreviewMeta(entry)}`;
      return;
    }

    if (kind === 'video') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      const key = panelEl.dataset.panelKey || panelEl.id || 'default';
      filesPreviewBlobUrls.set(key, url);
      body.innerHTML = `
        <div class="files-preview-media-wrap">
          <video class="files-preview-video" controls src="${url}"></video>
        </div>
        ${renderPreviewMeta(entry)}`;
      return;
    }

    if (kind === 'audio') {
      const blob = await fetchFileBlob(entry.path);
      const url = URL.createObjectURL(blob);
      const key = panelEl.dataset.panelKey || panelEl.id || 'default';
      filesPreviewBlobUrls.set(key, url);
      body.innerHTML = `
        <div class="files-preview-media-wrap files-preview-audio-wrap">
          <audio class="files-preview-audio" controls src="${url}"></audio>
        </div>
        ${renderPreviewMeta(entry)}`;
      return;
    }

    if (kind === 'text') {
      const data = await api(`/files/text-preview?path=${encodeURIComponent(entry.path)}`);
      const trunc = data.truncated ? '<p class="files-preview-hint">内容已截断</p>' : '';
      body.innerHTML = `
        <pre class="files-preview-text">${escapeHtml(data.content || '')}</pre>
        ${trunc}
        ${renderPreviewMeta(entry)}`;
      return;
    }

    body.innerHTML = `
      <div class="files-preview-binary">
        <div class="files-preview-folder-icon" aria-hidden="true">${getFileGlyph(entry)}</div>
        <p class="files-preview-hint">此文件类型无法在浏览器中预览</p>
        ${renderPreviewMeta(entry)}
      </div>`;
  } catch (e) {
    body.innerHTML = `
      <div class="files-preview-error">预览失败: ${escapeHtml(e.message)}</div>
      ${renderPreviewMeta(entry)}`;
  }
}

function selectFileEntry(tab, panelEl, entry, itemEl) {
  tab.selectedPath = entry.path;
  panelEl.querySelectorAll('.file-item.selected').forEach(el => el.classList.remove('selected'));
  if (itemEl) itemEl.classList.add('selected');
  showFilesPreview(panelEl, entry);
}

function applyFilesViewMode(panelEl, mode) {
  const list = panelEl.querySelector('.files-list');
  if (!list) return;
  const viewMode = normalizeFilesViewMode(mode);
  list.classList.remove('view-details', 'view-icons-md', 'view-thumb');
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
  if (!tab.viewMode) tab.viewMode = getFilesViewMode();
  else tab.viewMode = normalizeFilesViewMode(tab.viewMode);
  panelEl.dataset.panelKey = tab.id;

  panelEl.innerHTML = `
    <div class="files-panel">
      <div class="files-nav-bar">
        <div class="files-nav-buttons">
          <button type="button" class="files-nav-btn files-back" title="后退" aria-label="后退">←</button>
          <button type="button" class="files-nav-btn files-forward" title="前进" aria-label="前进">→</button>
          <button type="button" class="files-nav-btn files-up" title="上级文件夹" aria-label="上级文件夹">↑</button>
        </div>
        <div class="files-address-bar">
          <div class="files-breadcrumb"></div>
        </div>
        <div class="files-view-modes" role="group" aria-label="视图">
          <button type="button" class="files-view-btn" data-view="details" title="详细信息">☰</button>
          <button type="button" class="files-view-btn" data-view="icons-md" title="中等图标">▦</button>
          <button type="button" class="files-view-btn" data-view="thumb" title="缩略图">▣</button>
        </div>
      </div>
      <div class="files-body">
        <div class="files-list-wrap">
          <div class="files-list"><div class="loading">加载中...</div></div>
        </div>
        <div class="files-preview-shell">
          <div class="files-preview-resizer" title="拖动调整预览宽度" aria-hidden="true"></div>
          <div class="files-preview-collapse-hit">
            <button type="button" class="files-edge-btn files-preview-collapse-btn" title="收起预览" aria-label="收起预览">
              <span aria-hidden="true">›</span>
            </button>
          </div>
          <aside class="files-preview" aria-label="文件预览">
            <div class="files-preview-header">
              <span class="files-preview-title">预览</span>
            </div>
            <div class="files-preview-body">
              <div class="files-preview-empty">选择文件或文件夹以预览</div>
            </div>
          </aside>
        </div>
        <div class="files-preview-expand-hit">
          <button type="button" class="files-edge-btn files-preview-expand-btn" title="展开预览" aria-label="展开预览">
            <span aria-hidden="true">‹</span>
          </button>
        </div>
      </div>
    </div>
  `;

  panelEl.querySelector('.files-back').addEventListener('click', () => goFilesBack(tab, panelEl));
  panelEl.querySelector('.files-forward').addEventListener('click', () => goFilesForward(tab, panelEl));
  panelEl.querySelector('.files-up').addEventListener('click', () => {
    const parent = getParentPath(tab.path);
    if (parent) navigateFiles(tab, panelEl, parent);
  });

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
  loadFilesInPanel(tab, panelEl, tab.path || '');
}

function getFilesPreviewWidth() {
  const v = parseInt(localStorage.getItem(FILES_PREVIEW_WIDTH_KEY), 10);
  return Number.isFinite(v) && v >= FILES_PREVIEW_WIDTH_MIN ? v : FILES_PREVIEW_WIDTH_DEFAULT;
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
  if (persist) localStorage.setItem(FILES_PREVIEW_WIDTH_KEY, String(w));
  const panel = panelEl.querySelector('.files-panel');
  if (panel) panel.style.setProperty('--files-preview-width', `${w}px`);
  return w;
}

function applyFilesPreviewLayout(panelEl) {
  const panel = panelEl.querySelector('.files-panel');
  if (!panel) return;
  const collapsed = localStorage.getItem(FILES_PREVIEW_COLLAPSED_KEY) === '1';
  panel.classList.toggle('preview-collapsed', collapsed);
  if (!collapsed) {
    setFilesPreviewWidth(getFilesPreviewWidth(), panelEl, false);
  }
}

function bindFilesPreviewChrome(panelEl) {
  applyFilesPreviewLayout(panelEl);

  const collapseBtn = panelEl.querySelector('.files-preview-collapse-btn');
  const expandBtn = panelEl.querySelector('.files-preview-expand-btn');
  const resizer = panelEl.querySelector('.files-preview-resizer');

  collapseBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    localStorage.setItem(FILES_PREVIEW_COLLAPSED_KEY, '1');
    applyFilesPreviewLayout(panelEl);
  });

  expandBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    localStorage.setItem(FILES_PREVIEW_COLLAPSED_KEY, '0');
    applyFilesPreviewLayout(panelEl);
  });

  resizer?.addEventListener('mousedown', (e) => {
    if (panelEl.querySelector('.files-panel')?.classList.contains('preview-collapsed')) return;
    e.preventDefault();

    const shell = panelEl.querySelector('.files-preview-shell');
    const startX = e.clientX;
    const startW = shell?.offsetWidth || getFilesPreviewWidth();

    const onMove = (ev) => {
      const delta = startX - ev.clientX;
      setFilesPreviewWidth(startW + delta, panelEl, false);
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('files-preview-resizing');
      const shell = panelEl.querySelector('.files-preview-shell');
      if (shell) {
        localStorage.setItem(FILES_PREVIEW_WIDTH_KEY, String(shell.offsetWidth));
      }
    };

    document.body.classList.add('files-preview-resizing');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function updateFilesNavState(tab, panelEl) {
  ensureTabHistory(tab);
  const back = panelEl.querySelector('.files-back');
  const forward = panelEl.querySelector('.files-forward');
  const up = panelEl.querySelector('.files-up');
  if (back) back.disabled = tab.historyIndex <= 0;
  if (forward) forward.disabled = tab.historyIndex >= tab.history.length - 1;
  if (up) up.disabled = !getParentPath(tab.path);
}

function renderFilesBreadcrumb(tab, panelEl, currentPath) {
  const breadcrumb = panelEl.querySelector('.files-breadcrumb');
  if (!breadcrumb) return;

  const segments = buildPathSegments(currentPath);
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
  filesTabManager.updateTab(tab.id, {
    path: tab.path,
    title: tab.title,
    history: tab.history,
    historyIndex: tab.historyIndex,
    viewMode: tab.viewMode,
    selectedPath: tab.selectedPath,
  });
}

function navigateFiles(tab, panelEl, path) {
  ensureTabHistory(tab);
  if (!path) return;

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

function buildFileItemHtml(entry, viewMode) {
  const glyph = getFileGlyph(entry);
  const mode = normalizeFilesViewMode(viewMode);
  const dataAttrs = `data-path="${escapeAttr(entry.path)}" data-is-dir="${entry.is_dir}" data-name="${escapeAttr(entry.name)}"`;

  if (mode === 'details') {
    const typeLabel = getFileTypeLabel(entry);
    const size = entry.is_dir ? '—' : formatSize(entry.size) || '—';
    const date = formatFileDate(entry.modified);
    return `<div class="file-item file-item-details" ${dataAttrs}>
      <div class="file-thumb-wrap file-type-thumb" aria-hidden="true">
        <img class="file-thumb-img" alt="" hidden>
        <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}">${glyph}</span>
      </div>
      <span class="file-col file-col-name" title="${escapeAttr(entry.name)}">${escapeHtml(entry.name)}</span>
      <span class="file-col file-col-type">${escapeHtml(typeLabel)}</span>
      <span class="file-col file-col-size">${escapeHtml(size)}</span>
      <span class="file-col file-col-date">${escapeHtml(date)}</span>
    </div>`;
  }

  if (mode === 'icons-md') {
    return `<div class="file-item file-item-icon-md" ${dataAttrs}>
      <div class="file-thumb-wrap file-type-thumb-md" aria-hidden="true">
        <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}">${glyph}</span>
      </div>
      <span class="file-name" title="${escapeAttr(entry.name)}">${escapeHtml(entry.name)}</span>
    </div>`;
  }

  return `<div class="file-item file-item-thumb" ${dataAttrs}>
    <div class="file-thumb-wrap file-thumb-lg" aria-hidden="true">
      <img class="file-thumb-img" alt="" hidden>
      <span class="file-glyph-fallback ${entry.is_dir ? 'dir' : ''}">${glyph}</span>
    </div>
    <span class="file-name" title="${escapeAttr(entry.name)}">${escapeHtml(entry.name)}</span>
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

    item.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      selectFileEntry(tab, panelEl, entry, item);
      showFilesContextMenu(e.clientX, e.clientY, tab, panelEl, entry);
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
      showFilesPreview(panelEl, entry);
    } else {
      tab.selectedPath = null;
      showFilesPreview(panelEl, null);
    }
  }
}

async function loadFilesInPanel(tab, panelEl, path) {
  const list = panelEl.querySelector('.files-list');
  if (!list) return;

  list.innerHTML = '<div class="loading">加载中...</div>';
  revokePreviewBlob(panelEl);
  revokePanelThumbs(panelEl);
  if (!tab.selectedPath) showFilesPreview(panelEl, null);

  if (!path) {
    list.innerHTML = '<div class="loading">请选择文件夹</div>';
    renderFilesBreadcrumb(tab, panelEl, '');
    updateFilesNavState(tab, panelEl);
    return;
  }

  try {
    const data = await api(`/files?path=${encodeURIComponent(path)}`);
    tab.path = data.path;
    tab.title = pathBasename(data.path);
    if (tab.history[tab.historyIndex] !== data.path) {
      tab.history[tab.historyIndex] = data.path;
    }
    persistFilesTab(tab);

    renderFilesBreadcrumb(tab, panelEl, data.path);
    updateFilesNavState(tab, panelEl);
    applyFilesViewMode(panelEl, tab.viewMode || getFilesViewMode());

    if (data.entries.length === 0) {
      list.innerHTML = '<div class="loading">空目录</div>';
      return;
    }

    const viewMode = normalizeFilesViewMode(tab.viewMode || getFilesViewMode());
    tab.viewMode = viewMode;
    list.innerHTML = data.entries.map((entry) => buildFileItemHtml(entry, viewMode)).join('');
    bindFileItems(tab, panelEl, data.entries);
    loadFileThumbnails(panelEl, viewMode, data.entries);
  } catch (e) {
    list.innerHTML = `<div class="loading">错误: ${escapeHtml(e.message)}</div>`;
    renderFilesBreadcrumb(tab, panelEl, path);
    updateFilesNavState(tab, panelEl);
  }
}

function initFilesPage() {
  if (!filesPageInitialized) {
    filesTabManager = new SubTabManager({
      hostId: 'files-subtabs',
      storageKey: 'devtools_files_tabs',
      minTabs: 0,
      emptyLabel: '点击 + 打开文件夹',
      emptyPanelMessage: '暂无打开的文件夹，点击标签栏右侧 + 选择文件夹',
      getCloseMessage: (tab) => `确定关闭文件夹标签「${tab.title}」？`,
      onAddTab: createFilesTabFromPicker,
      onRestoreTab: async () => null,
      renderPanelContent: renderFilesPanel,
    });
    filesPageInitialized = true;
  }

  filesTabManager.refreshForProject();
}

async function refreshFilesTabs() {
  if (!filesTabManager) return;
  await filesTabManager.refreshForProject();
}

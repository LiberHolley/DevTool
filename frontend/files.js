// --- 文件浏览（多文件夹 Tab + 图标视图 + 预览） ---

const FILES_VIEW_KEY = 'devtools_files_view_mode';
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

function getFilesViewMode() {
  const v = localStorage.getItem(FILES_VIEW_KEY);
  return v === 'icons-sm' || v === 'icons-lg' ? v : 'list';
}

function setFilesViewMode(mode) {
  localStorage.setItem(FILES_VIEW_KEY, mode);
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
    const result = await api('/pick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'folder' }),
    });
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
            <button type="button" class="btn btn-sm files-preview-cwd-btn">设为命令行目录</button>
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
  list.classList.remove('view-list', 'view-icons-sm', 'view-icons-lg');
  list.classList.add(
    mode === 'icons-sm' ? 'view-icons-sm' : mode === 'icons-lg' ? 'view-icons-lg' : 'view-list',
  );
  panelEl.querySelectorAll('.files-view-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === mode);
  });
}

function renderFilesPanel(tab, panelEl) {
  ensureTabHistory(tab);
  if (!tab.viewMode) tab.viewMode = getFilesViewMode();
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
          <button type="button" class="files-view-btn" data-view="list" title="列表">☰</button>
          <button type="button" class="files-view-btn" data-view="icons-sm" title="小图标">▦</button>
          <button type="button" class="files-view-btn" data-view="icons-lg" title="大图标">▣</button>
        </div>
      </div>
      <div class="files-body">
        <div class="files-list-wrap">
          <div class="files-list"><div class="loading">加载中...</div></div>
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
      const mode = btn.dataset.view;
      tab.viewMode = mode;
      setFilesViewMode(mode);
      applyFilesViewMode(panelEl, mode);
      persistFilesTab(tab);
    });
  });

  applyFilesViewMode(panelEl, tab.viewMode);
  loadFilesInPanel(tab, panelEl, tab.path || '');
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
  const size = entry.is_dir ? '' : formatSize(entry.size);
  const isIcon = viewMode === 'icons-sm' || viewMode === 'icons-lg';

  if (isIcon) {
    return `<div class="file-item file-item-icon" data-path="${escapeAttr(entry.path)}" data-is-dir="${entry.is_dir}">
      <span class="file-glyph ${entry.is_dir ? 'dir' : ''}" aria-hidden="true">${glyph}</span>
      <span class="file-name">${escapeHtml(entry.name)}</span>
    </div>`;
  }

  return `<div class="file-item" data-path="${escapeAttr(entry.path)}" data-is-dir="${entry.is_dir}">
    <span class="file-icon ${entry.is_dir ? 'dir' : ''}" aria-hidden="true">${glyph}</span>
    <span class="file-name">${escapeHtml(entry.name)}</span>
    <span class="file-size">${size}</span>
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

    item.addEventListener('dblclick', () => {
      if (item.dataset.isDir === 'true') {
        navigateFiles(tab, panelEl, item.dataset.path);
        return;
      }
      selectFileEntry(tab, panelEl, entry, item);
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

    const viewMode = tab.viewMode || getFilesViewMode();
    list.innerHTML = data.entries.map(entry => buildFileItemHtml(entry, viewMode)).join('');
    bindFileItems(tab, panelEl, data.entries);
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

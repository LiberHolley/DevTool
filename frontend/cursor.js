// --- Cursor 编辑器（Monaco + VS Code 式布局，多文件夹 Tab） ---

let cursorEditor = null;
let cursorPageReady = false;
let monacoLoadPromise = null;
const openFiles = new Map(); // path -> { model, dirty, language }
let openTabOrder = [];
let activeFilePath = null;
let workspaceRoot = '';
let expandedDirs = new Set();

let cursorFolders = [];
let activeCursorFolderId = null;
let cursorProjectId = null;

function expandedDirsStorageKey() {
  const pid = cursorProjectId || getActiveProjectId() || 'global';
  const fid = activeCursorFolderId || 'none';
  return `devtools_cursor_expanded_dirs:${pid}:${fid}`;
}

function loadExpandedDirs() {
  try {
    const raw = localStorage.getItem(expandedDirsStorageKey());
    if (raw) expandedDirs = new Set(JSON.parse(raw));
    else expandedDirs = new Set();
  } catch {
    expandedDirs = new Set();
  }
}

function saveExpandedDirs() {
  const paths = [...expandedDirs].filter((p) => p && p !== workspaceRoot);
  localStorage.setItem(expandedDirsStorageKey(), JSON.stringify(paths));
}

function activeCursorFolderStorageKey() {
  const id = getActiveProjectId();
  return `devtools_active_cursor_folder:${id || 'global'}`;
}

function saveActiveCursorFolderId() {
  const key = activeCursorFolderStorageKey();
  if (activeCursorFolderId) {
    localStorage.setItem(key, activeCursorFolderId);
  } else {
    localStorage.removeItem(key);
  }
}

function loadStoredActiveCursorFolderId() {
  return localStorage.getItem(activeCursorFolderStorageKey());
}

function getActiveCursorFolder() {
  return cursorFolders.find((f) => f.id === activeCursorFolderId) || null;
}

function pickDefaultCursorFolderId() {
  const valid = cursorFolders.find((f) => !f.missing);
  return valid?.id || cursorFolders[0]?.id || null;
}

function isCursorViewActive() {
  const folder = getActiveCursorFolder();
  return Boolean(activeCursorFolderId && folder && !folder.missing);
}

function getCursorDisabledMessage() {
  if (!getActiveProjectId()) return '请先在侧边栏选择或创建项目';
  if (!cursorFolders.length) return '暂无文件夹，点击右侧 + 添加';
  if (!activeCursorFolderId) return '请选择或添加文件夹';
  const folder = getActiveCursorFolder();
  if (!folder) return '请选择文件夹';
  if (folder.missing) return `文件夹路径无效或不存在：${folder.path || ''}`;
  return '';
}

function updateCursorShellState(message) {
  const shell = document.getElementById('cursor-shell');
  const overlay = document.getElementById('cursor-shell-disabled-overlay');
  const msgEl = document.getElementById('cursor-shell-disabled-msg');
  const enabled = isCursorViewActive();
  if (shell) shell.classList.toggle('is-disabled', !enabled);
  if (overlay) overlay.classList.toggle('hidden', enabled);
  if (msgEl) msgEl.textContent = message || getCursorDisabledMessage();
}

function clearAllOpenFiles() {
  for (const entry of openFiles.values()) {
    entry.model.dispose();
  }
  openFiles.clear();
  openTabOrder = [];
  activeFilePath = null;
  if (cursorEditor && window.monaco) {
    cursorEditor.setModel(monaco.editor.createModel('', 'plaintext'));
  }
  renderCursorTabs();
  updateCursorStatusBar();
}

function loadMonaco() {
  if (window.monaco) return Promise.resolve(window.monaco);
  if (monacoLoadPromise) return monacoLoadPromise;

  monacoLoadPromise = new Promise((resolve, reject) => {
    if (typeof require === 'undefined') {
      reject(new Error('Monaco loader 未加载'));
      return;
    }
    require.config({
      paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs' },
    });
    require(['vs/editor/editor.main'], () => {
      resolve(window.monaco);
    }, reject);
  });
  return monacoLoadPromise;
}

const LIGHT_EDITOR_THEMES = new Set(['light', 'soft']);

function getMonacoTheme() {
  const theme = document.documentElement.getAttribute('data-theme');
  return LIGHT_EDITOR_THEMES.has(theme) ? 'vs' : 'vs-dark';
}

function syncCursorEditorTheme() {
  if (!cursorEditor || !window.monaco) return;
  monaco.editor.setTheme(getMonacoTheme());
}

function syncCursorEditorFontSize() {
  if (!cursorEditor) return;
  const px = typeof getUiFontSizePx === 'function' ? getUiFontSizePx() : 14;
  cursorEditor.updateOptions({ fontSize: px });
}

function guessLanguage(path) {
  const ext = (path.match(/\.[^.\\/]+$/) || [''])[0].toLowerCase();
  const map = {
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
    '.jsx': 'javascript', '.ts': 'typescript', '.tsx': 'typescript',
    '.json': 'json', '.html': 'html', '.htm': 'html', '.css': 'css',
    '.scss': 'scss', '.less': 'less', '.xml': 'xml', '.svg': 'xml',
    '.py': 'python', '.go': 'go', '.rs': 'rust', '.java': 'java',
    '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp', '.cs': 'csharp',
    '.php': 'php', '.rb': 'ruby', '.swift': 'swift', '.kt': 'kotlin',
    '.sql': 'sql', '.sh': 'shell', '.bash': 'shell', '.ps1': 'powershell',
    '.yaml': 'yaml', '.yml': 'yaml', '.md': 'markdown', '.dockerfile': 'dockerfile',
    '.vue': 'html', '.lua': 'lua', '.r': 'r',
  };
  return map[ext] || 'plaintext';
}

function tabLabel(path) {
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || path;
}

function setCursorEmptyMessage(msg) {
  const banner = document.getElementById('cursor-empty-msg');
  const workbench = document.getElementById('cursor-workbench');
  if (banner) {
    if (msg) {
      banner.textContent = msg;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }
  if (workbench) workbench.classList.toggle('is-empty', Boolean(msg));
}

async function initCursorPage() {
  await loadCursorFolders();
}

async function loadCursorFolders() {
  await projectsReady;

  const active = getActiveProject();
  if (!active) {
    cursorFolders = [];
    activeCursorFolderId = null;
    cursorProjectId = null;
    workspaceRoot = '';
    renderCursorFolderTabs();
    updateCursorShellState();
    return;
  }

  cursorProjectId = active.id;

  try {
    cursorFolders = await api(`/projects/${active.id}/cursor/folders`);
  } catch (e) {
    cursorFolders = [];
    renderCursorFolderTabs();
    updateCursorShellState(`加载文件夹失败: ${e.message}`);
    return;
  }

  const stored = loadStoredActiveCursorFolderId();
  const storedFolder = cursorFolders.find((f) => f.id === stored);
  if (storedFolder && !storedFolder.missing) {
    activeCursorFolderId = stored;
  } else {
    activeCursorFolderId = pickDefaultCursorFolderId();
  }
  saveActiveCursorFolderId();
  renderCursorFolderTabs();
  await applyActiveCursorFolder();
}

async function applyActiveCursorFolder() {
  const folder = getActiveCursorFolder();
  updateCursorShellState();

  if (!folder || folder.missing) {
    workspaceRoot = '';
    clearAllOpenFiles();
    const tree = document.getElementById('cursor-file-tree');
    if (tree) tree.innerHTML = '';
    return;
  }

  workspaceRoot = folder.path;
  setCursorEmptyMessage('');
  loadExpandedDirs();
  clearAllOpenFiles();

  try {
    await loadMonaco();
    if (!cursorEditor) {
      createCursorEditor();
    }
    syncCursorEditorTheme();
    syncCursorEditorFontSize();
    await refreshCursorFileTree();
    layoutCursorEditor();
  } catch (err) {
    setCursorEmptyMessage(`编辑器加载失败: ${err.message}`);
  }
}

function renderCursorFolderTabs() {
  const container = document.getElementById('cursor-folder-tabs');
  if (!container) return;
  const color = getActiveProject()?.color || '#58a6ff';

  if (!cursorFolders.length) {
    container.innerHTML = '<span class="repo-tabs-empty">暂无文件夹，点击右侧 + 添加</span>';
    updateCursorShellState();
    return;
  }

  container.innerHTML = cursorFolders.map((f) => {
    const badge = f.missing ? ' (无效)' : '';
    return `
    <div class="git-repo-tab ${f.id === activeCursorFolderId ? 'active' : ''} ${f.missing ? 'missing' : ''}" data-id="${f.id}">
      <span class="git-repo-tab-dot" style="background:${f.missing ? 'var(--warning)' : color}"></span>
      <span class="git-repo-tab-name">${escapeHtml(f.name)}${badge}</span>
      <button type="button" class="git-repo-tab-close" data-id="${f.id}" aria-label="关闭">×</button>
    </div>
  `;
  }).join('');

  container.querySelectorAll('.git-repo-tab').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      if (e.target.closest('.git-repo-tab-close')) return;
      switchCursorFolder(tab.dataset.id);
    });
  });

  container.querySelectorAll('.git-repo-tab-close').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeCursorFolder(btn.dataset.id);
    });
  });

  updateCursorShellState();
}

async function switchCursorFolder(folderId) {
  if (folderId === activeCursorFolderId) return;
  activeCursorFolderId = folderId;
  saveActiveCursorFolderId();
  renderCursorFolderTabs();
  await applyActiveCursorFolder();
}

async function removeCursorFolder(folderId) {
  const folder = cursorFolders.find((f) => f.id === folderId);
  const name = folder?.name || '该文件夹';
  if (!confirm(`确定移除文件夹「${name}」？\n（仅从列表移除，不会删除磁盘文件）`)) return;

  try {
    await api(`/projects/${getActiveProjectId()}/cursor/folders/${folderId}`, { method: 'DELETE' });
  } catch (e) {
    const msg = e.message || '';
    if (!msg.includes('不存在')) {
      alert(`移除失败: ${msg}`);
      return;
    }
  }

  cursorFolders = cursorFolders.filter((f) => f.id !== folderId);
  if (activeCursorFolderId === folderId) {
    activeCursorFolderId = pickDefaultCursorFolderId();
    saveActiveCursorFolderId();
  }
  renderCursorFolderTabs();

  try {
    cursorFolders = await api(`/projects/${getActiveProjectId()}/cursor/folders`);
    if (activeCursorFolderId && !cursorFolders.some((f) => f.id === activeCursorFolderId)) {
      activeCursorFolderId = pickDefaultCursorFolderId();
      saveActiveCursorFolderId();
    }
    renderCursorFolderTabs();
  } catch {
    /* 保留本地已移除状态 */
  }

  if (activeCursorFolderId) {
    await applyActiveCursorFolder();
  } else {
    workspaceRoot = '';
    clearAllOpenFiles();
    const tree = document.getElementById('cursor-file-tree');
    if (tree) tree.innerHTML = '';
    updateCursorShellState();
  }
}

function setCursorFolderAddPath(value) {
  const input = document.getElementById('cursor-folder-add-path');
  const display = document.getElementById('cursor-folder-add-path-display');
  const btn = input?.closest('.path-picker')?.querySelector('.path-picker-btn');
  input.value = value || '';
  if (display) {
    display.textContent = value || '';
    display.style.display = value ? 'block' : 'none';
  }
  if (btn) btn.classList.toggle('has-value', Boolean(value));
  const nameInput = document.getElementById('cursor-folder-add-name');
  if (value && !nameInput.value.trim()) {
    nameInput.value = value.split(/[/\\]/).pop() || '';
  }
}

function openCursorFolderAddModal() {
  if (!getActiveProjectId()) {
    alert('请先选择项目');
    return;
  }
  document.getElementById('cursor-folder-add-form').reset();
  setCursorFolderAddPath('');
  document.getElementById('cursor-folder-add-modal').classList.remove('hidden');
}

function closeCursorFolderAddModal() {
  document.getElementById('cursor-folder-add-modal').classList.add('hidden');
}

async function addCursorFolder(path, name) {
  const projectId = cursorProjectId || getActiveProjectId();
  if (!projectId) return;

  try {
    const folder = await api(`/projects/${projectId}/cursor/folders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, name }),
    });
    closeCursorFolderAddModal();
    cursorFolders = await api(`/projects/${projectId}/cursor/folders`);
    activeCursorFolderId = folder.id;
    saveActiveCursorFolderId();
    renderCursorFolderTabs();
    await applyActiveCursorFolder();
  } catch (err) {
    alert(`添加失败: ${err.message}`);
  }
}

async function submitCursorFolderAdd(e) {
  e.preventDefault();
  const path = document.getElementById('cursor-folder-add-path').value.trim();
  const name = document.getElementById('cursor-folder-add-name').value.trim();
  if (!path) {
    alert('请选择文件夹路径');
    return;
  }

  try {
    const check = await api(`/git/check?path=${encodeURIComponent(path)}`);
    if (!check.is_dir) {
      alert('路径不存在或不是文件夹');
      return;
    }
    await addCursorFolder(check.path || path, name);
  } catch (err) {
    alert(`校验失败: ${err.message}`);
  }
}

function createCursorEditor() {
  const container = document.getElementById('cursor-editor-host');
  if (!container || !window.monaco) return;

  cursorEditor = monaco.editor.create(container, {
    theme: getMonacoTheme(),
    automaticLayout: false,
    fontSize: 14,
    fontFamily: 'var(--font-mono)',
    minimap: { enabled: true },
    scrollBeyondLastLine: false,
    wordWrap: 'off',
    renderWhitespace: 'selection',
    smoothScrolling: true,
    padding: { top: 8 },
  });

  cursorEditor.onDidChangeModelContent(() => {
    if (!activeFilePath || !openFiles.has(activeFilePath)) return;
    const entry = openFiles.get(activeFilePath);
    if (!entry.dirty) {
      entry.dirty = true;
      renderCursorTabs();
      updateCursorStatusBar();
    }
  });

  cursorEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    saveCursorFile(activeFilePath);
  });

  cursorEditor.onDidChangeCursorPosition(() => updateCursorStatusBar());

  window.addEventListener('resize', layoutCursorEditor);
  cursorPageReady = true;
}

function layoutCursorEditor() {
  if (cursorEditor) cursorEditor.layout();
}

async function refreshCursorPage() {
  if (document.getElementById('page-cursor')?.classList.contains('active')) {
    await initCursorPage();
  }
}

async function refreshCursorFileTree() {
  const tree = document.getElementById('cursor-file-tree');
  if (!tree || !workspaceRoot) return;
  tree.innerHTML = '<div class="cursor-tree-loading">加载中…</div>';

  try {
    const data = await api(`/files?path=${encodeURIComponent(workspaceRoot)}`);
    tree.innerHTML = '';
    appendTreeEntries(tree, data.entries || [], 0);
    bindTreeEvents(tree);
    await restoreTreeExpandedState(tree);
  } catch (err) {
    tree.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
  }
}

function createFileTreeNode(entry, depth) {
  const pad = 8 + depth * 14;
  if (entry.is_dir) {
    const node = document.createElement('div');
    node.className = 'cursor-tree-node cursor-tree-dir';
    node.dataset.path = entry.path;
    node.dataset.depth = String(depth);
    node.innerHTML = `
      <button type="button" class="cursor-tree-row" style="padding-left:${pad}px">
        <span class="cursor-tree-chevron" aria-hidden="true">▸</span>
        <span class="cursor-tree-icon" aria-hidden="true">📁</span>
        <span class="cursor-tree-label">${escapeHtml(entry.name)}</span>
      </button>
      <div class="cursor-tree-children hidden"></div>
    `;
    return node;
  }

  const fileNode = document.createElement('div');
  fileNode.className = 'cursor-tree-node cursor-tree-file';
  fileNode.dataset.path = entry.path;
  fileNode.innerHTML = `
    <button type="button" class="cursor-tree-row" style="padding-left:${pad}px">
      <span class="cursor-tree-chevron placeholder" aria-hidden="true"></span>
      <span class="cursor-tree-icon" aria-hidden="true">📄</span>
      <span class="cursor-tree-label">${escapeHtml(entry.name)}</span>
    </button>
  `;
  return fileNode;
}

function appendTreeEntries(parentEl, entries, depth) {
  entries.forEach((entry) => {
    parentEl.appendChild(createFileTreeNode(entry, depth));
  });
}

async function restoreTreeExpandedState(tree) {
  const paths = [...expandedDirs]
    .filter((p) => p && p !== workspaceRoot)
    .sort((a, b) => a.length - b.length);
  for (const path of paths) {
    const node = [...tree.querySelectorAll('.cursor-tree-dir')].find((n) => n.dataset.path === path);
    if (!node) continue;
    const children = node.querySelector('.cursor-tree-children');
    if (children?.classList.contains('hidden')) {
      await expandTreeNode(node);
    }
  }
}

function bindTreeEvents(tree) {
  tree.querySelectorAll('.cursor-tree-row').forEach((row) => {
    row.addEventListener('click', async (e) => {
      e.stopPropagation();
      const node = row.parentElement;
      if (!node) return;
      const path = node.dataset.path;
      if (node.classList.contains('cursor-tree-file')) {
        await openCursorFile(path);
        highlightTreeFile(path);
        return;
      }
      const children = node.querySelector('.cursor-tree-children');
      const expanded = children && !children.classList.contains('hidden');
      if (expanded) {
        children.classList.add('hidden');
        row.querySelector('.cursor-tree-chevron').textContent = '▸';
        expandedDirs.delete(path);
        saveExpandedDirs();
      } else {
        await expandTreeNode(node);
      }
    });
  });
}

async function expandTreeNode(node) {
  if (!node) return;
  const path = node.dataset.path;
  const children = node.querySelector('.cursor-tree-children');
  const row = node.querySelector('.cursor-tree-row');
  if (!children || !row) return;

  if (children.dataset.loaded === '1' && children.children.length) {
    children.classList.remove('hidden');
    row.querySelector('.cursor-tree-chevron').textContent = '▾';
    expandedDirs.add(path);
    saveExpandedDirs();
    return;
  }

  children.innerHTML = '<div class="cursor-tree-loading">…</div>';
  children.classList.remove('hidden');
  row.querySelector('.cursor-tree-chevron').textContent = '▾';

  try {
    const data = await api(`/files?path=${encodeURIComponent(path)}`);
    const depth = parseInt(node.dataset.depth || '0', 10) + 1;
    children.innerHTML = '';
    (data.entries || []).forEach((entry) => {
      children.appendChild(createFileTreeNode(entry, depth));
    });
    children.dataset.loaded = '1';
    bindTreeEvents(children);
    expandedDirs.add(path);
    saveExpandedDirs();
  } catch (err) {
    children.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
  }
}

function highlightTreeFile(path) {
  document.querySelectorAll('.cursor-tree-row.active').forEach((r) => r.classList.remove('active'));
  document.querySelectorAll('.cursor-tree-file').forEach((node) => {
    if (node.dataset.path === path) {
      const row = node.querySelector('.cursor-tree-row');
      if (row) row.classList.add('active');
    }
  });
}

async function openCursorFile(path) {
  if (!path || !cursorEditor) return;

  if (!openFiles.has(path)) {
    try {
      const data = await api(`/files/text?path=${encodeURIComponent(path)}`);
      const lang = guessLanguage(path);
      const model = monaco.editor.createModel(data.content, lang, monaco.Uri.file(path));
      openFiles.set(path, { model, dirty: false, language: lang, truncated: data.truncated });
      openTabOrder.push(path);
    } catch (err) {
      alert(`无法打开文件: ${err.message}`);
      return;
    }
  }

  activeFilePath = path;
  const entry = openFiles.get(path);
  cursorEditor.setModel(entry.model);
  renderCursorTabs();
  updateCursorStatusBar();
  highlightTreeFile(path);
}

function renderCursorTabs() {
  const bar = document.getElementById('cursor-editor-tabs');
  if (!bar) return;

  if (!openTabOrder.length) {
    bar.innerHTML = '<span class="cursor-tabs-empty">选择左侧文件开始编辑</span>';
    return;
  }

  bar.innerHTML = openTabOrder.map((path) => {
    const entry = openFiles.get(path);
    const active = path === activeFilePath;
    const dirty = entry?.dirty;
    return `
      <div class="cursor-editor-tab ${active ? 'active' : ''}" data-path="${escapeAttr(path)}">
        <button type="button" class="cursor-editor-tab-btn" title="${escapeAttr(path)}">
          <span class="cursor-tab-name">${escapeHtml(tabLabel(path))}</span>
          ${dirty ? '<span class="cursor-tab-dirty">●</span>' : ''}
        </button>
        <button type="button" class="cursor-editor-tab-close" aria-label="关闭">×</button>
      </div>
    `;
  }).join('');

  bar.querySelectorAll('.cursor-editor-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.closest('.cursor-editor-tab');
      openCursorFile(tab.dataset.path);
    });
  });

  bar.querySelectorAll('.cursor-editor-tab-close').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tab = btn.closest('.cursor-editor-tab');
      closeCursorFile(tab.dataset.path);
    });
  });
}

function closeCursorFile(path) {
  const entry = openFiles.get(path);
  if (!entry) return;
  if (entry.dirty && !confirm(`放弃 ${tabLabel(path)} 的未保存修改？`)) return;

  entry.model.dispose();
  openFiles.delete(path);
  openTabOrder = openTabOrder.filter((p) => p !== path);

  if (activeFilePath === path) {
    activeFilePath = openTabOrder[openTabOrder.length - 1] || null;
    if (activeFilePath) {
      cursorEditor.setModel(openFiles.get(activeFilePath).model);
      highlightTreeFile(activeFilePath);
    } else {
      cursorEditor.setModel(monaco.editor.createModel('', 'plaintext'));
    }
  }
  renderCursorTabs();
  updateCursorStatusBar();
}

async function saveCursorFile(path) {
  if (!path || !openFiles.has(path)) return;
  const entry = openFiles.get(path);
  try {
    await api('/files/text', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content: entry.model.getValue() }),
    });
    entry.dirty = false;
    renderCursorTabs();
    updateCursorStatusBar();
  } catch (err) {
    alert(`保存失败: ${err.message}`);
  }
}

function updateCursorStatusBar() {
  const pathEl = document.getElementById('cursor-status-path');
  const langEl = document.getElementById('cursor-status-lang');
  const posEl = document.getElementById('cursor-status-pos');
  const rootEl = document.getElementById('cursor-status-root');

  if (rootEl) rootEl.textContent = workspaceRoot || '—';
  if (!activeFilePath || !openFiles.has(activeFilePath)) {
    if (pathEl) pathEl.textContent = '未打开文件';
    if (langEl) langEl.textContent = 'Plain Text';
    if (posEl) posEl.textContent = '';
    return;
  }

  const entry = openFiles.get(activeFilePath);
  if (pathEl) pathEl.textContent = activeFilePath;
  if (langEl) langEl.textContent = entry.language || 'plaintext';
  if (posEl && cursorEditor) {
    const pos = cursorEditor.getPosition();
    if (pos) posEl.textContent = `Ln ${pos.lineNumber}, Col ${pos.column}`;
  }
}

async function openInCursorDesktop() {
  const path = activeFilePath || workspaceRoot;
  if (!path) {
    alert('没有可打开的路径');
    return;
  }
  try {
    await api('/cursor/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  } catch (err) {
    alert(err.message);
  }
}

function bindCursorEvents() {
  document.getElementById('cursor-open-desktop-btn')?.addEventListener('click', openInCursorDesktop);
  document.getElementById('cursor-save-btn')?.addEventListener('click', () => saveCursorFile(activeFilePath));
  document.getElementById('cursor-refresh-tree-btn')?.addEventListener('click', () => refreshCursorFileTree());
  document.getElementById('cursor-folder-add')?.addEventListener('click', openCursorFolderAddModal);
  document.getElementById('cursor-folder-add-cancel')?.addEventListener('click', closeCursorFolderAddModal);
  document.getElementById('cursor-folder-add-form')?.addEventListener('submit', submitCursorFolderAdd);
  document.querySelectorAll('[data-close-cursor-folder-modal]').forEach((el) => {
    el.addEventListener('click', closeCursorFolderAddModal);
  });
}

bindCursorEvents();

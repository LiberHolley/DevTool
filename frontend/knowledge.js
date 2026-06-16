// --- 知识库（用户级全局，Cursor 式文件树 + 编辑器，无 AI 对话栏） ---

let knowledgeBases = [];
let activeKnowledgeId = null;
let knowledgeWorkspaceRoot = '';
let knowledgeFocusedDir = '';
let knowledgeExpandedDirs = new Set();
let knowledgeOpenFiles = new Map();
let knowledgeOpenTabOrder = [];
let knowledgeActiveFilePath = null;
let knowledgeSaveTimer = null;
let knowledgePageBound = false;
let knowledgePreviewOpen = false;
let knowledgeEditor = null;
let knowledgeEditorReady = false;

const KNOWLEDGE_PREVIEW_KEY = 'devtools_knowledge_preview_open';
const KNOWLEDGE_ACTIVE_BASE_KEY = 'devtools_active_knowledge_base';
const KNOWLEDGE_ACTIVE_FILE_PREFIX = 'devtools_knowledge_active_file:';

function activeKnowledgeBaseStorageKey() {
  return KNOWLEDGE_ACTIVE_BASE_KEY;
}

function getActiveKnowledgeBase() {
  return knowledgeBases.find((b) => b.id === activeKnowledgeId) || null;
}

function saveActiveKnowledgeId() {
  if (!activeKnowledgeId) return;
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('knowledge.active_base_id', activeKnowledgeId);
  }
  localStorage.setItem(activeKnowledgeBaseStorageKey(), activeKnowledgeId);
}

function loadStoredActiveKnowledgeId() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('knowledge.active_base_id');
    if (scoped) return scoped;
  }
  return localStorage.getItem(activeKnowledgeBaseStorageKey());
}

function getKnowledgePreviewOpenStored() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('knowledge.preview_open');
    if (scoped === true || scoped === false) return scoped;
  }
  return localStorage.getItem(KNOWLEDGE_PREVIEW_KEY) === '1';
}

function loadKnowledgeExpandedDirs() {
  knowledgeExpandedDirs = new Set();
  if (!activeKnowledgeId) return;
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const arr = uiGetGlobal(`knowledge.expanded_dirs.${activeKnowledgeId}`);
    if (Array.isArray(arr)) {
      knowledgeExpandedDirs = new Set(arr);
      return;
    }
  }
}

function saveKnowledgeExpandedDirs() {
  if (!activeKnowledgeId) return;
  const paths = [...knowledgeExpandedDirs].filter((p) => p && p !== knowledgeWorkspaceRoot);
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(`knowledge.expanded_dirs.${activeKnowledgeId}`, paths);
  }
}

function knowledgeActiveFileStorageKey(baseId = activeKnowledgeId) {
  return `${KNOWLEDGE_ACTIVE_FILE_PREFIX}${baseId || ''}`;
}

function knowledgePathUnderRoot(filePath, root) {
  if (!filePath || !root) return false;
  const norm = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const fileNorm = norm(filePath);
  const rootNorm = norm(root);
  return fileNorm === rootNorm || fileNorm.startsWith(`${rootNorm}/`);
}

function knowledgeParentDirPaths(filePath, root) {
  if (!filePath || !root || !knowledgePathUnderRoot(filePath, root)) return [];
  const paths = [];
  let cur = filePath.replace(/[/\\][^/\\]+$/, '');
  const rootNorm = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  while (cur) {
    const curNorm = cur.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (curNorm.length < rootNorm.length) break;
    if (curNorm !== rootNorm) paths.push(cur);
    if (curNorm === rootNorm) break;
    const next = cur.replace(/[/\\][^/\\]+$/, '');
    if (next === cur) break;
    cur = next;
  }
  return paths.reverse();
}

function saveKnowledgeActiveFilePath(path, baseId = activeKnowledgeId) {
  if (!baseId) return;
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(`knowledge.active_file_path.${baseId}`, path || null);
  }
  const lsKey = knowledgeActiveFileStorageKey(baseId);
  if (path) localStorage.setItem(lsKey, path);
  else localStorage.removeItem(lsKey);
}

function loadStoredKnowledgeActiveFilePath(baseId = activeKnowledgeId) {
  if (!baseId) return null;
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal(`knowledge.active_file_path.${baseId}`);
    if (scoped) return scoped;
  }
  return localStorage.getItem(knowledgeActiveFileStorageKey(baseId));
}

function clearStoredKnowledgeActiveFilePath(baseId = activeKnowledgeId) {
  saveKnowledgeActiveFilePath(null, baseId);
}

function ensureKnowledgeExpandedForFile(path) {
  if (!path || !knowledgeWorkspaceRoot) return;
  let changed = false;
  for (const dir of knowledgeParentDirPaths(path, knowledgeWorkspaceRoot)) {
    if (!knowledgeExpandedDirs.has(dir)) {
      knowledgeExpandedDirs.add(dir);
      changed = true;
    }
  }
  if (changed) saveKnowledgeExpandedDirs();
}

async function restoreKnowledgeActiveFile() {
  const path = loadStoredKnowledgeActiveFilePath();
  if (!path || !knowledgeWorkspaceRoot) return;
  if (!knowledgePathUnderRoot(path, knowledgeWorkspaceRoot)) {
    clearStoredKnowledgeActiveFilePath();
    return;
  }
  ensureKnowledgeExpandedForFile(path);
  const tree = document.getElementById('knowledge-file-tree');
  if (tree) await restoreKnowledgeTreeExpandedState(tree);
  const opened = await openKnowledgeFile(path, { silent: true });
  if (!opened) clearStoredKnowledgeActiveFilePath();
}

function bindKnowledgePageEvents() {
  if (knowledgePageBound) return;
  knowledgePageBound = true;

  document.getElementById('knowledge-tab-add')?.addEventListener('click', openKnowledgeCreateModal);
  document.querySelectorAll('[data-close-knowledge-modal]').forEach((el) => {
    el.addEventListener('click', closeKnowledgeModal);
  });
  document.getElementById('knowledge-create-form')?.addEventListener('submit', submitKnowledgeCreate);
  document.getElementById('knowledge-import-form')?.addEventListener('submit', submitKnowledgeImport);
  document.getElementById('knowledge-new-file')?.addEventListener('click', createKnowledgeFile);
  document.getElementById('knowledge-new-folder')?.addEventListener('click', createKnowledgeFolder);
  document.getElementById('knowledge-refresh-tree')?.addEventListener('click', () => refreshKnowledgeFileTree());
  document.getElementById('knowledge-save-btn')?.addEventListener('click', () => flushKnowledgeSave());

  const searchInput = document.getElementById('knowledge-search-input');
  searchInput?.addEventListener('input', () => {
    if (!searchInput.value.trim()) clearKnowledgeSearchResults();
  });
  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runKnowledgeSearch(searchInput.value.trim());
      return;
    }
    if (e.key === 'Escape') {
      searchInput.value = '';
      clearKnowledgeSearchResults();
    }
  });

  document.getElementById('knowledge-preview-toggle')?.addEventListener('click', () => {
    setKnowledgePreviewOpen(!knowledgePreviewOpen);
  });

  document.querySelectorAll('.knowledge-modal-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchKnowledgeModalTab(btn.dataset.kbTab));
  });

  initTabListDragReorder(document.getElementById('knowledge-tabs'), {
    itemSelector: '.git-repo-tab',
    getItemId: (el) => el.dataset.kbId,
    onReorder: (fromId, beforeId) => {
      knowledgeBases = reorderById(knowledgeBases, fromId, beforeId, (b) => b.id);
      saveTabOrder('knowledge.tab_order', knowledgeBases, (b) => b.id);
      renderKnowledgeTabs();
    },
  });

  initTabListDragReorder(document.getElementById('knowledge-editor-tabs'), {
    itemSelector: '.cursor-editor-tab',
    getItemId: (el) => el.dataset.path,
    onReorder: (fromId, beforeId) => {
      knowledgeOpenTabOrder = reorderById(knowledgeOpenTabOrder, fromId, beforeId, (p) => p);
      renderKnowledgeEditorTabs();
    },
  });
}

function clearKnowledgeSearchResults() {
  const tree = document.getElementById('knowledge-file-tree');
  const results = document.getElementById('knowledge-search-results');
  if (results) {
    results.classList.add('hidden');
    results.innerHTML = '';
  }
  if (tree) tree.classList.remove('hidden');
}

async function runKnowledgeSearch(q) {
  const tree = document.getElementById('knowledge-file-tree');
  const results = document.getElementById('knowledge-search-results');
  if (!results) return;
  if (!q) {
    clearKnowledgeSearchResults();
    return;
  }
  if (tree) tree.classList.add('hidden');
  results.classList.remove('hidden');
  results.innerHTML = '<div class="cursor-tree-loading">…</div>';
  try {
    const data = await api(`/knowledge/search?q=${encodeURIComponent(q)}&limit=30`);
    const items = (data.results || []).filter((r) => r.type === 'knowledge_file' || r.type === 'knowledge_base');
    if (!items.length) {
      results.innerHTML = '<div class="cursor-tree-empty">无匹配文档</div>';
      return;
    }
    results.innerHTML = items.map((item) => `
      <button type="button" class="cursor-search-result-row knowledge-search-item" data-base="${escapeAttr(item.base_id || '')}" data-path="${escapeAttr(item.path || '')}" data-type="${escapeAttr(item.type)}">
        <span class="cursor-tree-icon" aria-hidden="true">${item.type === 'knowledge_base' ? '📚' : '📄'}</span>
        <span class="cursor-search-result-main">
          <span class="cursor-search-result-name">${escapeHtml(item.title || '')}</span>
          <span class="cursor-search-result-path">${escapeHtml(item.subtitle || '')}</span>
        </span>
      </button>
    `).join('');
    results.querySelectorAll('.knowledge-search-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const baseId = btn.dataset.base;
        const path = btn.dataset.path;
        const type = btn.dataset.type;
        if (baseId) await selectKnowledgeBase(baseId);
        if (type === 'knowledge_file' && path) await openKnowledgeFile(path);
        const input = document.getElementById('knowledge-search-input');
        if (input) input.value = '';
        clearKnowledgeSearchResults();
      });
    });
  } catch (e) {
    results.innerHTML = `<div class="cursor-tree-error">${escapeHtml(e.message)}</div>`;
  }
}

function switchKnowledgeModalTab(tab) {
  document.querySelectorAll('.knowledge-modal-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kbTab === tab);
  });
  document.getElementById('knowledge-create-panel')?.classList.toggle('hidden', tab !== 'create');
  document.getElementById('knowledge-import-panel')?.classList.toggle('hidden', tab !== 'import');
}

function openKnowledgeCreateModal() {
  document.getElementById('knowledge-modal')?.classList.remove('hidden');
  switchKnowledgeModalTab('create');
  document.getElementById('knowledge-create-name').value = '';
  document.getElementById('knowledge-import-name').value = '';
  const importPath = document.getElementById('knowledge-import-path');
  if (importPath) importPath.value = '';
  document.getElementById('knowledge-import-path-display').textContent = '';
}

function closeKnowledgeModal() {
  document.getElementById('knowledge-modal')?.classList.add('hidden');
}

async function submitKnowledgeCreate(e) {
  e.preventDefault();
  const name = document.getElementById('knowledge-create-name').value.trim();
  if (!name) return;
  try {
    const base = await api('/knowledge/bases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    closeKnowledgeModal();
    await loadKnowledgeBases();
    selectKnowledgeBase(base.id);
  } catch (err) {
    await showAlert(`创建失败: ${err.message}`);
  }
}

async function submitKnowledgeImport(e) {
  e.preventDefault();
  const name = document.getElementById('knowledge-import-name').value.trim();
  const path = document.getElementById('knowledge-import-path').value.trim();
  if (!name || !path) {
    await showAlert('请填写名称并选择文件夹');
    return;
  }
  try {
    const base = await api('/knowledge/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, path }),
    });
    closeKnowledgeModal();
    await loadKnowledgeBases();
    selectKnowledgeBase(base.id);
  } catch (err) {
    await showAlert(`导入失败: ${err.message}`);
  }
}

function setKnowledgePathField(path) {
  const hidden = document.getElementById('knowledge-import-path');
  const display = document.getElementById('knowledge-import-path-display');
  if (hidden) hidden.value = path || '';
  if (display) display.textContent = path || '';
}

function setKnowledgeSaveStatus(text, state = '') {
  const el = document.getElementById('knowledge-save-status');
  if (!el) return;
  el.textContent = text;
  el.className = 'note-save-status knowledge-save-status' + (state ? ` ${state}` : '');
}

function setKnowledgePreviewOpen(open) {
  knowledgePreviewOpen = open;
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('knowledge.preview_open', open);
  }
  localStorage.setItem(KNOWLEDGE_PREVIEW_KEY, open ? '1' : '0');
  const split = document.getElementById('knowledge-split');
  const pane = document.getElementById('knowledge-preview-pane');
  const btn = document.getElementById('knowledge-preview-toggle');
  if (split) split.classList.toggle('preview-open', open);
  if (pane) pane.classList.toggle('hidden', !open);
  if (btn) {
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-pressed', open ? 'true' : 'false');
  }
  if (open) updateKnowledgePreview();
  layoutKnowledgeEditor();
}

function updateKnowledgePreview() {
  if (!knowledgePreviewOpen) return;
  const previewEl = document.getElementById('knowledge-preview');
  let text = '';
  if (knowledgeActiveFilePath) {
    const entry = knowledgeOpenFiles.get(knowledgeActiveFilePath);
    if (entry?.model) text = entry.model.getValue();
  }
  if (!previewEl) return;
  if (typeof renderMarkdown === 'function') {
    previewEl.innerHTML = renderMarkdown(text);
  } else {
    previewEl.textContent = text;
  }
}

function updateKnowledgeStatusBar() {
  const base = getActiveKnowledgeBase();
  const rootEl = document.getElementById('knowledge-status-root');
  const pathEl = document.getElementById('knowledge-status-path');
  const langEl = document.getElementById('knowledge-status-lang');
  const posEl = document.getElementById('knowledge-status-pos');
  if (rootEl) rootEl.textContent = base?.name || '';
  if (pathEl) {
    pathEl.textContent = knowledgeActiveFilePath || knowledgeFocusedDir || knowledgeWorkspaceRoot || '';
  }
  if (langEl) {
    const entry = knowledgeActiveFilePath ? knowledgeOpenFiles.get(knowledgeActiveFilePath) : null;
    langEl.textContent = entry?.language || '';
  }
  if (posEl && knowledgeEditor) {
    const pos = knowledgeEditor.getPosition();
    posEl.textContent = pos ? `Ln ${pos.lineNumber}, Col ${pos.column}` : '';
  }
}

function getKnowledgeEditorFontFamily() {
  if (typeof getUiMonoFontFamily === 'function') return getUiMonoFontFamily();
  return 'Consolas, monospace';
}

function syncKnowledgeEditorTheme() {
  if (!knowledgeEditor || !window.monaco) return;
  const theme = typeof getMonacoTheme === 'function' ? getMonacoTheme() : 'vs-dark';
  monaco.editor.setTheme(theme);
}

function syncKnowledgeEditorFontSize() {
  if (!knowledgeEditor) return;
  const px = typeof getUiFontSizePx === 'function' ? getUiFontSizePx() : 14;
  knowledgeEditor.updateOptions({
    fontSize: px,
    fontFamily: getKnowledgeEditorFontFamily(),
  });
}

function layoutKnowledgeEditor() {
  if (knowledgeEditor) knowledgeEditor.layout();
}

function createKnowledgeEditor() {
  const host = document.getElementById('knowledge-monaco-host');
  if (!host || !window.monaco || knowledgeEditor) return;

  knowledgeEditor = monaco.editor.create(host, {
    theme: typeof getMonacoTheme === 'function' ? getMonacoTheme() : 'vs-dark',
    automaticLayout: false,
    fontSize: typeof getUiFontSizePx === 'function' ? getUiFontSizePx() : 14,
    fontFamily: getKnowledgeEditorFontFamily(),
    minimap: { enabled: true },
    scrollBeyondLastLine: false,
    wordWrap: 'on',
    renderWhitespace: 'selection',
    smoothScrolling: true,
    padding: { top: 8 },
  });

  knowledgeEditor.onDidChangeModelContent(() => {
    if (!knowledgeActiveFilePath || !knowledgeOpenFiles.has(knowledgeActiveFilePath)) return;
    const entry = knowledgeOpenFiles.get(knowledgeActiveFilePath);
    if (!entry.dirty) {
      entry.dirty = true;
      renderKnowledgeEditorTabs();
      updateKnowledgeStatusBar();
    }
    scheduleKnowledgeSave();
    if (knowledgePreviewOpen) updateKnowledgePreview();
  });

  knowledgeEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    flushKnowledgeSave();
  });

  knowledgeEditor.onDidChangeCursorPosition(() => updateKnowledgeStatusBar());

  window.addEventListener('resize', layoutKnowledgeEditor);
  knowledgeEditorReady = true;
}

async function ensureKnowledgeEditor() {
  if (typeof loadMonaco !== 'function') {
    throw new Error('Monaco 编辑器未加载');
  }
  await loadMonaco();
  if (!knowledgeEditor) createKnowledgeEditor();
  syncKnowledgeEditorTheme();
  syncKnowledgeEditorFontSize();
  layoutKnowledgeEditor();
}

function disposeKnowledgeFileEntry(path) {
  const entry = knowledgeOpenFiles.get(path);
  if (entry?.model) entry.model.dispose();
  knowledgeOpenFiles.delete(path);
}

function clearAllKnowledgeOpenFiles() {
  knowledgeOpenFiles.forEach((entry) => {
    if (entry.model) entry.model.dispose();
  });
  knowledgeOpenFiles.clear();
  knowledgeOpenTabOrder = [];
  knowledgeActiveFilePath = null;
  setKnowledgeSaveStatus('');
  if (knowledgeEditor && window.monaco) {
    knowledgeEditor.setModel(monaco.editor.createModel('', 'plaintext'));
  }
  renderKnowledgeEditorTabs();
  updateKnowledgeStatusBar();
  updateKnowledgePreview();
}

function updateKnowledgeShellState() {
  const shell = document.getElementById('knowledge-shell');
  const overlay = document.getElementById('knowledge-shell-disabled-overlay');
  const msgEl = document.getElementById('knowledge-shell-disabled-msg');
  const banner = document.getElementById('knowledge-empty-banner');
  const workbench = document.getElementById('knowledge-workbench');
  const base = getActiveKnowledgeBase();

  if (!knowledgeBases.length) {
    if (banner) {
      banner.textContent = '暂无知识库，点击 + 创建或导入文件夹';
      banner.classList.remove('hidden');
    }
    if (shell) shell.classList.add('is-disabled');
    if (workbench) workbench.classList.add('is-empty');
    return;
  }

  if (banner) banner.classList.add('hidden');

  if (!base || base.missing) {
    if (overlay) overlay.classList.remove('hidden');
    if (msgEl) msgEl.textContent = base?.missing
      ? `知识库文件夹不存在：${base.path}`
      : '请选择知识库';
    if (shell) shell.classList.add('is-disabled');
    if (workbench) workbench.classList.add('is-empty');
    return;
  }

  if (overlay) overlay.classList.add('hidden');
  if (shell) shell.classList.remove('is-disabled');
  if (workbench) workbench.classList.remove('is-empty');
}

async function loadKnowledgeBases() {
  try {
    const data = await api('/knowledge/bases');
    knowledgeBases = data.bases || [];
    if (typeof sortByStoredTabOrder === 'function') {
      knowledgeBases = sortByStoredTabOrder(knowledgeBases, 'knowledge.tab_order', (b) => b.id);
    }
    renderKnowledgeTabs();
    if (!knowledgeBases.length) {
      activeKnowledgeId = null;
      knowledgeWorkspaceRoot = '';
      knowledgeFocusedDir = '';
      clearAllKnowledgeOpenFiles();
      updateKnowledgeEmptyState();
      updateKnowledgeShellState();
      return;
    }
    const stored = loadStoredActiveKnowledgeId();
    const valid = knowledgeBases.find((b) => b.id === stored && !b.missing);
    if (valid) {
      selectKnowledgeBase(valid.id);
    } else {
      const first = knowledgeBases.find((b) => !b.missing) || knowledgeBases[0];
      selectKnowledgeBase(first?.id);
    }
  } catch (e) {
    const tree = document.getElementById('knowledge-file-tree');
    if (tree) tree.innerHTML = `<div class="cursor-tree-error">${escapeHtml(e.message)}</div>`;
  }
}

function renderKnowledgeTabs() {
  const list = document.getElementById('knowledge-tabs');
  if (!list) return;
  if (!knowledgeBases.length) {
    list.innerHTML = '<span class="git-repo-tabs-empty">暂无知识库</span>';
    return;
  }
  list.innerHTML = knowledgeBases.map((b) => `
    <div class="git-repo-tab ${b.id === activeKnowledgeId ? 'active' : ''} ${b.missing ? 'missing' : ''}" data-kb-id="${escapeAttr(b.id)}" title="${escapeAttr(b.path)}" draggable="true">
      <span class="git-repo-tab-name">${escapeHtml(b.name)}${b.missing ? ' ⚠' : ''}</span>
    </div>
  `).join('');

  list.querySelectorAll('[data-kb-id]').forEach((tab) => {
    tab.addEventListener('click', () => selectKnowledgeBase(tab.dataset.kbId));
  });
}

async function selectKnowledgeBase(id) {
  const base = knowledgeBases.find((b) => b.id === id);
  if (!base) return;
  activeKnowledgeId = id;
  saveActiveKnowledgeId();
  knowledgeWorkspaceRoot = base.path || '';
  knowledgeFocusedDir = knowledgeWorkspaceRoot;
  clearAllKnowledgeOpenFiles();
  loadKnowledgeExpandedDirs();
  renderKnowledgeTabs();
  updateKnowledgeEmptyState();
  updateKnowledgeShellState();
  if (base.missing) {
    const tree = document.getElementById('knowledge-file-tree');
    if (tree) tree.innerHTML = `<div class="cursor-tree-error">文件夹不存在</div>`;
    return;
  }
  try {
    await ensureKnowledgeEditor();
    await refreshKnowledgeFileTree();
    await restoreKnowledgeActiveFile();
    updateKnowledgeStatusBar();
  } catch (err) {
    await showAlert(`编辑器加载失败: ${err.message}`);
  }
}

function updateKnowledgeEmptyState() {
  const overlay = document.getElementById('knowledge-empty-overlay');
  if (!overlay) return;
  if (!knowledgeBases.length) {
    overlay.classList.remove('hidden');
    overlay.querySelector('.knowledge-empty-message').textContent =
      '点击顶部 + 创建知识库，或导入本地文件夹';
    return;
  }
  overlay.classList.add('hidden');
}

async function refreshKnowledgeFileTree() {
  const tree = document.getElementById('knowledge-file-tree');
  const base = getActiveKnowledgeBase();
  if (!tree || !base || base.missing || !knowledgeWorkspaceRoot) return;

  tree.innerHTML = '<div class="cursor-tree-loading">加载中…</div>';
  try {
    const data = await api(`/files?path=${encodeURIComponent(knowledgeWorkspaceRoot)}`);
    tree.innerHTML = '';
    const rootNode = createKnowledgeTreeNode({
      name: base.name || '根目录',
      path: knowledgeWorkspaceRoot,
      is_dir: true,
    }, 0, true);
    tree.appendChild(rootNode);
    const children = rootNode.querySelector('.cursor-tree-children');
    if (children) {
      appendKnowledgeTreeEntries(children, data.entries || [], 1);
      children.classList.remove('hidden');
      children.dataset.loaded = '1';
      const row = rootNode.querySelector('.cursor-tree-row');
      if (row) row.querySelector('.cursor-tree-chevron').textContent = '▼';
    }
    bindKnowledgeTreeEvents(tree);
    await restoreKnowledgeTreeExpandedState(tree);
    knowledgeExpandedDirs.add(knowledgeWorkspaceRoot);
  } catch (err) {
    tree.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
  }
}

function createKnowledgeTreeNode(entry, depth, isRoot = false) {
  const pad = 8 + depth * 14;
  if (entry.is_dir) {
    const node = document.createElement('div');
    node.className = 'cursor-tree-node cursor-tree-dir';
    node.dataset.path = entry.path;
    node.dataset.depth = String(depth);
    const label = isRoot ? entry.name : entry.name;
    node.innerHTML = `
      <button type="button" class="cursor-tree-row" style="padding-left:${pad}px">
        <span class="cursor-tree-chevron" aria-hidden="true">${isRoot ? '▼' : '▶'}</span>
        <span class="cursor-tree-icon" aria-hidden="true">📁</span>
        <span class="cursor-tree-label">${escapeHtml(label)}</span>
      </button>
      <div class="cursor-tree-children ${isRoot ? '' : 'hidden'}"></div>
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

function appendKnowledgeTreeEntries(parentEl, entries, depth) {
  entries.forEach((entry) => {
    parentEl.appendChild(createKnowledgeTreeNode(entry, depth));
  });
}

async function restoreKnowledgeTreeExpandedState(tree) {
  const paths = [...knowledgeExpandedDirs]
    .filter((p) => p && p !== knowledgeWorkspaceRoot)
    .sort((a, b) => a.length - b.length);
  for (const path of paths) {
    const node = [...tree.querySelectorAll('.cursor-tree-dir')].find((n) => n.dataset.path === path);
    if (!node) continue;
    const children = node.querySelector('.cursor-tree-children');
    if (children?.classList.contains('hidden')) {
      await expandKnowledgeTreeNode(node);
    }
  }
}

function bindKnowledgeTreeEvents(container) {
  container.querySelectorAll('.cursor-tree-row').forEach((row) => {
    row.addEventListener('click', async (e) => {
      e.stopPropagation();
      const node = row.parentElement;
      if (!node) return;
      const path = node.dataset.path;
      if (node.classList.contains('cursor-tree-file')) {
        await openKnowledgeFile(path);
        highlightKnowledgeTreeFile(path);
        return;
      }
      knowledgeFocusedDir = path;
      updateKnowledgeStatusBar();
      const children = node.querySelector('.cursor-tree-children');
      const expanded = children && !children.classList.contains('hidden');
      if (expanded) {
        children.classList.add('hidden');
        row.querySelector('.cursor-tree-chevron').textContent = '▶';
        knowledgeExpandedDirs.delete(path);
        saveKnowledgeExpandedDirs();
      } else {
        await expandKnowledgeTreeNode(node);
      }
    });
  });
}

async function expandKnowledgeTreeNode(node) {
  if (!node) return;
  const path = node.dataset.path;
  const children = node.querySelector('.cursor-tree-children');
  const row = node.querySelector('.cursor-tree-row');
  if (!children || !row) return;

  if (children.dataset.loaded === '1' && children.children.length) {
    children.classList.remove('hidden');
    row.querySelector('.cursor-tree-chevron').textContent = '▼';
    knowledgeExpandedDirs.add(path);
    saveKnowledgeExpandedDirs();
    return;
  }

  children.innerHTML = '<div class="cursor-tree-loading">…</div>';
  children.classList.remove('hidden');
  row.querySelector('.cursor-tree-chevron').textContent = '▼';

  try {
    const data = await api(`/files?path=${encodeURIComponent(path)}`);
    const depth = parseInt(node.dataset.depth || '0', 10) + 1;
    children.innerHTML = '';
    appendKnowledgeTreeEntries(children, data.entries || [], depth);
    children.dataset.loaded = '1';
    bindKnowledgeTreeEvents(children);
    knowledgeExpandedDirs.add(path);
    saveKnowledgeExpandedDirs();
  } catch (err) {
    children.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
  }
}

function highlightKnowledgeTreeFile(path) {
  const tree = document.getElementById('knowledge-file-tree');
  if (!tree) return;
  tree.querySelectorAll('.cursor-tree-row.active').forEach((r) => r.classList.remove('active'));
  tree.querySelectorAll('.cursor-tree-file').forEach((node) => {
    if (node.dataset.path === path) {
      const row = node.querySelector('.cursor-tree-row');
      if (row) row.classList.add('active');
    }
  });
}

function renderKnowledgeEditorTabs() {
  const bar = document.getElementById('knowledge-editor-tabs');
  if (!bar) return;
  if (!knowledgeOpenTabOrder.length) {
    bar.innerHTML = '<span class="cursor-tabs-empty">选择左侧文件开始编辑</span>';
    return;
  }
  bar.innerHTML = knowledgeOpenTabOrder.map((path) => {
    const name = path.split(/[/\\]/).pop() || path;
    const entry = knowledgeOpenFiles.get(path);
    const dirty = entry?.dirty;
    const active = path === knowledgeActiveFilePath;
    return `
      <div class="cursor-editor-tab ${active ? 'active' : ''}" data-path="${escapeAttr(path)}" draggable="true">
        <button type="button" class="cursor-editor-tab-btn" title="${escapeAttr(path)}">
          <span class="cursor-tab-name">${escapeHtml(name)}</span>
          ${dirty ? '<span class="cursor-tab-dirty">●</span>' : ''}
        </button>
      </div>`;
  }).join('');

  bar.querySelectorAll('.cursor-editor-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.closest('.cursor-editor-tab');
      switchKnowledgeEditorTab(tab.dataset.path);
    });
  });
}

async function switchKnowledgeEditorTab(path) {
  if (path === knowledgeActiveFilePath) return;
  await flushKnowledgeSave();
  knowledgeActiveFilePath = path;
  saveKnowledgeActiveFilePath(path);
  const entry = knowledgeOpenFiles.get(path);
  if (knowledgeEditor && entry?.model) {
    knowledgeEditor.setModel(entry.model);
  }
  renderKnowledgeEditorTabs();
  highlightKnowledgeTreeFile(path);
  updateKnowledgeStatusBar();
  updateKnowledgePreview();
}

function closeKnowledgeEditorTab(path) {
  disposeKnowledgeFileEntry(path);
  knowledgeOpenTabOrder = knowledgeOpenTabOrder.filter((p) => p !== path);
  if (knowledgeActiveFilePath === path) {
    knowledgeActiveFilePath = knowledgeOpenTabOrder[knowledgeOpenTabOrder.length - 1] || null;
    if (knowledgeActiveFilePath) {
      const entry = knowledgeOpenFiles.get(knowledgeActiveFilePath);
      if (knowledgeEditor && entry?.model) knowledgeEditor.setModel(entry.model);
      saveKnowledgeActiveFilePath(knowledgeActiveFilePath);
    } else {
      clearKnowledgeEditor();
    }
  }
  renderKnowledgeEditorTabs();
  updateKnowledgeStatusBar();
  updateKnowledgePreview();
}

function clearKnowledgeEditor() {
  knowledgeActiveFilePath = null;
  clearStoredKnowledgeActiveFilePath();
  if (knowledgeEditor && window.monaco) {
    knowledgeEditor.setModel(monaco.editor.createModel('', 'plaintext'));
  }
  setKnowledgeSaveStatus('');
  renderKnowledgeEditorTabs();
  updateKnowledgePreview();
  updateKnowledgeStatusBar();
}

async function openKnowledgeFile(path, opts = {}) {
  const silent = opts.silent === true;
  if (!path) return false;
  try {
    await ensureKnowledgeEditor();
  } catch (err) {
    if (!silent) await showAlert(err.message);
    return false;
  }
  setKnowledgeSaveStatus('加载中…');

  if (!knowledgeOpenFiles.has(path)) {
    try {
      const data = await api(`/files/text?path=${encodeURIComponent(path)}`);
      const lang = typeof guessLanguage === 'function' ? guessLanguage(path) : 'plaintext';
      const model = monaco.editor.createModel(data.content || '', lang, monaco.Uri.file(path));
      knowledgeOpenFiles.set(path, { model, dirty: false, language: lang });
      knowledgeOpenTabOrder.push(path);
    } catch (e) {
      setKnowledgeSaveStatus(e.message, 'error');
      if (!silent) await showAlert(`无法打开: ${e.message}`);
      return false;
    }
  }

  knowledgeActiveFilePath = path;
  knowledgeFocusedDir = path.replace(/[/\\][^/\\]+$/, '') || knowledgeWorkspaceRoot;
  ensureKnowledgeExpandedForFile(path);
  saveKnowledgeActiveFilePath(path);
  const entry = knowledgeOpenFiles.get(path);
  if (knowledgeEditor && entry?.model) {
    knowledgeEditor.setModel(entry.model);
  }
  setKnowledgeSaveStatus('已加载');
  renderKnowledgeEditorTabs();
  highlightKnowledgeTreeFile(path);
  updateKnowledgeStatusBar();
  updateKnowledgePreview();
  layoutKnowledgeEditor();
  return true;
}

function scheduleKnowledgeSave() {
  clearTimeout(knowledgeSaveTimer);
  setKnowledgeSaveStatus('编辑中…');
  knowledgeSaveTimer = setTimeout(() => flushKnowledgeSave(), 800);
}

async function flushKnowledgeSave() {
  if (!knowledgeActiveFilePath || !knowledgeEditor) return;
  clearTimeout(knowledgeSaveTimer);
  const entry = knowledgeOpenFiles.get(knowledgeActiveFilePath);
  if (!entry?.model) return;
  const content = entry.model.getValue();
  setKnowledgeSaveStatus('保存中…');
  try {
    await api('/files/text', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: knowledgeActiveFilePath, content }),
    });
    entry.dirty = false;
    setKnowledgeSaveStatus('已保存', 'saved');
    renderKnowledgeEditorTabs();
  } catch (e) {
    setKnowledgeSaveStatus(`保存失败: ${e.message}`, 'error');
  }
}

function knowledgeCreateParentPath() {
  return knowledgeFocusedDir || knowledgeWorkspaceRoot;
}

async function createKnowledgeFile() {
  const base = getActiveKnowledgeBase();
  if (!base || base.missing) return;
  const name = await showPrompt('', '', {
    title: '新文件',
    message: '新文件名（例如 notes.md）',
  });
  if (!name?.trim()) return;
  const parent = knowledgeCreateParentPath();
  const sep = parent.includes('/') ? '/' : '\\';
  const path = parent.endsWith(sep) ? parent + name.trim() : parent + sep + name.trim();
  try {
    await api('/files/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content: '' }),
    });
    await refreshKnowledgeFileTree();
    await openKnowledgeFile(path);
  } catch (e) {
    await showAlert(`创建失败: ${e.message}`);
  }
}

async function createKnowledgeFolder() {
  const base = getActiveKnowledgeBase();
  if (!base || base.missing) return;
  const name = await showPrompt('', '', {
    title: '新文件夹',
    message: '新文件夹名称',
  });
  if (!name?.trim()) return;
  const parent = knowledgeCreateParentPath();
  const sep = parent.includes('/') ? '/' : '\\';
  const path = parent.endsWith(sep) ? parent + name.trim() : parent + sep + name.trim();
  try {
    await api('/files/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    knowledgeFocusedDir = path;
    await refreshKnowledgeFileTree();
  } catch (e) {
    await showAlert(`创建失败: ${e.message}`);
  }
}

async function initKnowledgePage() {
  bindKnowledgePageEvents();
  knowledgePreviewOpen = getKnowledgePreviewOpenStored();
  setKnowledgePreviewOpen(knowledgePreviewOpen);
  await loadKnowledgeBases();
  if (document.getElementById('page-knowledge')?.classList.contains('active')) {
    try {
      await ensureKnowledgeEditor();
      layoutKnowledgeEditor();
    } catch {
      /* 无知识库或 Monaco 尚未就绪 */
    }
  }
}

window.syncKnowledgeEditorTheme = syncKnowledgeEditorTheme;
window.syncKnowledgeEditorFontSize = syncKnowledgeEditorFontSize;

function setKnowledgeImportPath(path) {
  setKnowledgePathField(path);
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const kbTab = e.target.closest('[data-kb-id]');
    if (kbTab && kbTab.closest('#page-knowledge .git-repo-tabs-list')) {
      const id = kbTab.dataset.kbId;
      return {
        items: [{ id: 'open', label: t('ctx.openKnowledge') }],
        state: { id },
        onAction: (action, ctx) => {
          if (action === 'open') selectKnowledgeBase(ctx.id);
        },
      };
    }

    const editorTab = e.target.closest('.cursor-editor-tab');
    if (editorTab && editorTab.closest('#page-knowledge')) {
      const path = editorTab.dataset.path;
      return {
        items: [
          { id: 'open', label: t('ctx.openFileShort') },
          { id: '_sep' },
          { id: 'close', label: t('ctx.closeTab'), danger: true },
        ],
        state: { path },
        onAction: (action, ctx) => {
          if (action === 'open') switchKnowledgeEditorTab(ctx.path);
          if (action === 'close') closeKnowledgeEditorTab(ctx.path);
        },
      };
    }

    const row = e.target.closest('#knowledge-file-tree .cursor-tree-row');
    if (!row) return null;
    const node = row.parentElement;
    if (!node?.dataset.path) return null;
    const path = node.dataset.path;
    const isDir = node.classList.contains('cursor-tree-dir');
    return {
      items: [
        { id: 'open', label: isDir ? t('ctx.openFolder') : t('ctx.openFileShort') },
        { id: '_sep' },
        { id: 'copy-path', label: t('ctx.copyPath') },
        { id: '_sep' },
        { id: 'delete', label: t('ctx.moveToTrash'), danger: true, disabled: isDir },
      ],
      state: { path, isDir, row },
      onAction: async (action, ctx) => {
        if (action === 'open') ctx.row.click();
        if (action === 'copy-path') copyAppClipboard(ctx.path);
        if (action === 'delete' && !ctx.isDir) {
          if (!(await showConfirm(`确定将「${ctx.path.split(/[/\\]/).pop()}」移到回收站？`, { danger: true }))) return;
          try {
            await api('/files/recycle-delete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: ctx.path }),
            });
            disposeKnowledgeFileEntry(ctx.path);
            knowledgeOpenTabOrder = knowledgeOpenTabOrder.filter((p) => p !== ctx.path);
            if (knowledgeActiveFilePath === ctx.path) {
              knowledgeActiveFilePath = knowledgeOpenTabOrder[knowledgeOpenTabOrder.length - 1] || null;
              if (knowledgeActiveFilePath) await switchKnowledgeEditorTab(knowledgeActiveFilePath);
              else clearKnowledgeEditor();
            }
            if (loadStoredKnowledgeActiveFilePath() === ctx.path) {
              clearStoredKnowledgeActiveFilePath();
            }
            renderKnowledgeEditorTabs();
            await refreshKnowledgeFileTree();
          } catch (err) {
            await showAlert(err.message);
          }
        }
      },
    };
  }, 65);
}

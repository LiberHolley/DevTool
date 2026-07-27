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
let knowledgeExplorer = null;
let knowledgeMdSyncDispose = null;
let pendingDeleteKnowledgeId = null;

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

function saveKnowledgeEditorTabsState(baseId = activeKnowledgeId) {
  if (!baseId || typeof uiSetGlobal !== 'function') return;
  const tabs = knowledgeOpenTabOrder.filter((p) => knowledgeOpenFiles.has(p));
  const bar = document.getElementById('knowledge-editor-tabs');
  uiSetGlobal(`knowledge.open_tabs.${baseId}`, {
    tabs,
    activePath: knowledgeActiveFilePath && tabs.includes(knowledgeActiveFilePath)
      ? knowledgeActiveFilePath
      : (tabs[tabs.length - 1] || null),
    tabStripScrollLeft: bar?.scrollLeft || 0,
  });
  if (knowledgeActiveFilePath) {
    saveKnowledgeActiveFilePath(knowledgeActiveFilePath, baseId);
  }
}

function loadKnowledgeEditorTabsState(baseId = activeKnowledgeId) {
  if (!baseId || typeof uiGetGlobal !== 'function') {
    return { tabs: [], activePath: null, tabStripScrollLeft: 0 };
  }
  const blob = uiGetGlobal(`knowledge.open_tabs.${baseId}`);
  if (!blob || !Array.isArray(blob.tabs)) {
    const legacyPath = loadStoredKnowledgeActiveFilePath(baseId);
    return {
      tabs: legacyPath ? [legacyPath] : [],
      activePath: legacyPath || null,
      tabStripScrollLeft: 0,
    };
  }
  return {
    tabs: blob.tabs.filter((p) => typeof p === 'string' && p),
    activePath: typeof blob.activePath === 'string' ? blob.activePath : null,
    tabStripScrollLeft: Number.isFinite(blob.tabStripScrollLeft) ? blob.tabStripScrollLeft : 0,
  };
}

async function restoreKnowledgeEditorTabs() {
  const { tabs, activePath, tabStripScrollLeft } = loadKnowledgeEditorTabsState(activeKnowledgeId);
  const root = knowledgeWorkspaceRoot;
  if (!root || !tabs.length) return;
  for (const path of tabs) {
    if (!knowledgePathUnderRoot(path, root)) continue;
    await openKnowledgeFile(path, { silent: true, skipPersist: true });
  }
  if (activePath && knowledgeOpenFiles.has(activePath)) {
    await openKnowledgeFile(activePath, { silent: true, skipPersist: true });
  } else if (knowledgeOpenTabOrder.length) {
    await openKnowledgeFile(knowledgeOpenTabOrder[knowledgeOpenTabOrder.length - 1], { silent: true, skipPersist: true });
  }
  saveKnowledgeEditorTabsState();
  if (tabStripScrollLeft > 0) {
    requestAnimationFrame(() => {
      const bar = document.getElementById('knowledge-editor-tabs');
      if (bar) bar.scrollLeft = tabStripScrollLeft;
    });
  }
}

async function restoreKnowledgeActiveFile() {
  await restoreKnowledgeEditorTabs();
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
  document.getElementById('knowledge-save-btn')?.addEventListener('click', () => flushKnowledgeSave());
  bindKnowledgeDeleteEvents();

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
      saveKnowledgeEditorTabsState();
    },
  });
}

function initKnowledgeExplorer() {
  if (knowledgeExplorer) return knowledgeExplorer;
  const mount = document.querySelector('#page-knowledge .code-explorer-sidebar');
  if (!mount || typeof createWorkspaceExplorer !== 'function') return null;
  knowledgeExplorer = createWorkspaceExplorer(mount, {
    showRootEntry: true,
    getRootLabel: () => getActiveKnowledgeBase()?.name || '根目录',
    enableFileDrag: false,
    onNoWorkspace: async () => {
      const msg = typeof t === 'function' ? t('knowledge.noBase') : '请先点击顶部 + 创建知识库';
      await showAlert(msg);
      openKnowledgeCreateModal();
    },
    getWorkspaceRoot: () => knowledgeWorkspaceRoot,
    expandedDirs: knowledgeExpandedDirs,
    saveExpandedDirs: saveKnowledgeExpandedDirs,
    getFocusedDir: () => knowledgeFocusedDir,
    setFocusedDir: (p) => {
      knowledgeFocusedDir = p;
      updateKnowledgeStatusBar();
    },
    onOpenFile: (path) => openKnowledgeFile(path),
    onRefreshEditorFile: async (path) => {
      if (!path || !knowledgeOpenFiles.has(path)) return;
      try {
        const data = await api(`/files/text?path=${encodeURIComponent(path)}`);
        const entry = knowledgeOpenFiles.get(path);
        if (!entry?.model) return;
        entry.model.setValue(data.content || '');
        entry.dirty = false;
        renderKnowledgeEditorTabs();
      } catch { /* stale buffer */ }
    },
  });
  return knowledgeExplorer;
}

function switchKnowledgeModalTab(tab) {
  document.querySelectorAll('.knowledge-modal-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kbTab === tab);
  });
  document.getElementById('knowledge-create-panel')?.classList.toggle('hidden', tab !== 'create');
  document.getElementById('knowledge-import-panel')?.classList.toggle('hidden', tab !== 'import');
}

function openKnowledgeCreateModal() {
  const modal = document.getElementById('knowledge-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  switchKnowledgeModalTab('create');
  const createName = document.getElementById('knowledge-create-name');
  if (createName) createName.value = '';
  const importName = document.getElementById('knowledge-import-name');
  if (importName) importName.value = '';
  const importPath = document.getElementById('knowledge-import-path');
  if (importPath) importPath.value = '';
  const importDisplay = document.getElementById('knowledge-import-path-display');
  if (importDisplay) importDisplay.textContent = '';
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
    if (typeof placeNewTabAtEnd === 'function') {
      knowledgeBases = placeNewTabAtEnd(knowledgeBases, base.id, 'knowledge.tab_order', (b) => b.id);
      renderKnowledgeTabs();
    }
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
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const prevLabel = submitBtn?.textContent;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = typeof t === 'function' ? t('knowledge.importing') : '正在复制文件夹到服务器…';
  }
  try {
    const base = await api('/knowledge/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, path }),
    });
    closeKnowledgeModal();
    await loadKnowledgeBases();
    if (typeof placeNewTabAtEnd === 'function') {
      knowledgeBases = placeNewTabAtEnd(knowledgeBases, base.id, 'knowledge.tab_order', (b) => b.id);
      renderKnowledgeTabs();
    }
    selectKnowledgeBase(base.id);
    const stats = base.import_stats;
    if (stats && (stats.failed_count > 0 || stats.skipped_dirs > 0 || stats.skipped_files > 0)) {
      const skipped = (stats.skipped_dirs || 0) + (stats.skipped_files || 0);
      const msg = typeof t === 'function'
        ? t('knowledge.importPartial')
            .replace('{copied}', String(stats.copied_files || 0))
            .replace('{skipped}', String(skipped))
            .replace('{failed}', String(stats.failed_count || 0))
        : `已复制 ${stats.copied_files || 0} 个文件，跳过 ${skipped} 项，${stats.failed_count || 0} 个文件无法读取。`;
      await showAlert(msg);
    }
  } catch (err) {
    await showAlert(`导入失败: ${err.message}`);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      if (prevLabel) submitBtn.textContent = prevLabel;
    }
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
  if (typeof syncMarkdownPreviewFromEditor === 'function' && knowledgeEditor && typeof monacoMarkdownScrollSide === 'function') {
    syncMarkdownPreviewFromEditor(monacoMarkdownScrollSide(knowledgeEditor), previewEl);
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
  const saveBtn = document.getElementById('knowledge-save-btn');
  const entry = knowledgeActiveFilePath ? knowledgeOpenFiles.get(knowledgeActiveFilePath) : null;
  if (saveBtn) saveBtn.disabled = !entry?.dirty;
}

function getKnowledgeEditorFontFamily() {
  if (typeof getUiMonoFontFamily === 'function') return getUiMonoFontFamily();
  return 'Consolas, monospace';
}

function syncKnowledgeEditorTheme() {
  if (typeof syncMonacoEditorThemes === 'function') {
    syncMonacoEditorThemes();
    return;
  }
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

function ensureKnowledgeMdSyncScroll() {
  const previewEl = document.getElementById('knowledge-preview');
  if (!knowledgeEditor || !previewEl || knowledgeMdSyncDispose) return;
  if (typeof bindMarkdownSplitSyncScroll !== 'function' || typeof monacoMarkdownScrollSide !== 'function') return;
  knowledgeMdSyncDispose = bindMarkdownSplitSyncScroll({
    editorSide: monacoMarkdownScrollSide(knowledgeEditor),
    previewEl,
    isEnabled: () => knowledgePreviewOpen,
  });
}

function createKnowledgeEditor() {
  const host = document.getElementById('knowledge-monaco-host');
  if (!host || !window.monaco || knowledgeEditor) return;

  if (typeof syncMonacoEditorThemes === 'function') syncMonacoEditorThemes();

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

  ensureKnowledgeMdSyncScroll();

  window.addEventListener('resize', layoutKnowledgeEditor);
  knowledgeEditorReady = true;
}

async function ensureKnowledgeEditor() {
  if (typeof loadMonaco !== 'function') {
    throw new Error('Monaco 编辑器未加载');
  }
  await loadMonaco();
  if (!knowledgeEditor) createKnowledgeEditor();
  else ensureKnowledgeMdSyncScroll();
  syncKnowledgeEditorTheme();
  syncKnowledgeEditorFontSize();
  layoutKnowledgeEditor();
}

function disposeKnowledgeFileEntry(path) {
  const entry = knowledgeOpenFiles.get(path);
  if (entry?.model) entry.model.dispose();
  knowledgeOpenFiles.delete(path);
}

function clearAllKnowledgeOpenFiles(options = {}) {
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
  if (!options.skipPersist) saveKnowledgeEditorTabsState();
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
    if (overlay) overlay.classList.add('hidden');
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
      knowledgeExplorer?.clearFileSearch();
      if (knowledgeExplorer?.els?.fileTree) knowledgeExplorer.els.fileTree.innerHTML = '';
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
    initKnowledgeExplorer();
    knowledgeExplorer?.showError(e.message);
  }
}

function renderKnowledgeTabs() {
  const list = document.getElementById('knowledge-tabs');
  if (!list) return;
  if (!knowledgeBases.length) {
    list.innerHTML = '<span class="git-repo-tabs-empty">暂无知识库</span>';
    return;
  }
  const deleteTitle = typeof t === 'function' ? t('knowledge.deleteTabTitle') : '删除知识库';
  list.innerHTML = knowledgeBases.map((b) => `
    <div class="git-repo-tab ${b.id === activeKnowledgeId ? 'active' : ''} ${b.missing ? 'missing' : ''}" data-kb-id="${escapeAttr(b.id)}" title="${escapeAttr(b.path)}" draggable="true">
      <span class="git-repo-tab-name">${escapeHtml(b.name)}${b.missing ? ' ⚠' : ''}</span>
      <button type="button" class="git-repo-tab-close" data-kb-close="${escapeAttr(b.id)}" aria-label="${escapeAttr(deleteTitle)}" title="${escapeAttr(deleteTitle)}">×</button>
    </div>
  `).join('');

  list.querySelectorAll('[data-kb-id]').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      if (e.target.closest('[data-kb-close]')) return;
      selectKnowledgeBase(tab.dataset.kbId);
    });
  });

  list.querySelectorAll('[data-kb-close]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openKnowledgeDeleteModal(btn.dataset.kbClose);
    });
  });

  if (typeof bindTabStripScrollPersist === 'function') {
    bindTabStripScrollPersist(list, 'scroll.knowledge_base_tabs', 'global');
  } else if (typeof restoreTabStripScroll === 'function') {
    restoreTabStripScroll(list);
  }
}

function bindKnowledgeDeleteEvents() {
  document.getElementById('knowledge-delete-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    confirmDeleteKnowledgeBase();
  });
  document.querySelectorAll('[data-close-knowledge-delete]').forEach((el) => {
    el.addEventListener('click', closeKnowledgeDeleteModal);
  });
}

function openKnowledgeDeleteModal(baseId) {
  const base = knowledgeBases.find((b) => b.id === baseId);
  if (!base) return;
  pendingDeleteKnowledgeId = baseId;
  const hint = document.getElementById('knowledge-delete-hint');
  if (hint) {
    hint.textContent = typeof t === 'function'
      ? t('knowledge.deleteHint', { name: base.name })
      : `将永久删除知识库「${base.name}」及其在服务器 data 目录下的全部文件，无法恢复。`;
  }
  const pwd = document.getElementById('knowledge-delete-password');
  const err = document.getElementById('knowledge-delete-error');
  if (pwd) pwd.value = '';
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
  document.getElementById('knowledge-delete-modal')?.classList.remove('hidden');
  pwd?.focus();
}

function closeKnowledgeDeleteModal() {
  pendingDeleteKnowledgeId = null;
  document.getElementById('knowledge-delete-modal')?.classList.add('hidden');
}

function cleanupKnowledgeBaseUiState(baseId) {
  if (typeof uiSetGlobal === 'function') {
    uiSetGlobal(`knowledge.open_tabs.${baseId}`, null);
    uiSetGlobal(`knowledge.active_file_path.${baseId}`, null);
  }
  localStorage.removeItem(`${KNOWLEDGE_ACTIVE_FILE_PREFIX}${baseId}`);
}

async function confirmDeleteKnowledgeBase() {
  if (!pendingDeleteKnowledgeId) return;
  const baseId = pendingDeleteKnowledgeId;
  const password = document.getElementById('knowledge-delete-password')?.value ?? '';
  const errEl = document.getElementById('knowledge-delete-error');

  try {
    await api(`/knowledge/bases/${baseId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    cleanupKnowledgeBaseUiState(baseId);
    if (activeKnowledgeId === baseId) {
      activeKnowledgeId = null;
      knowledgeWorkspaceRoot = '';
      knowledgeFocusedDir = '';
      clearAllKnowledgeOpenFiles({ skipPersist: true });
    }
    closeKnowledgeDeleteModal();
    knowledgeBases = knowledgeBases.filter((b) => b.id !== baseId);
    if (typeof saveTabOrder === 'function') {
      saveTabOrder('knowledge.tab_order', knowledgeBases, (b) => b.id);
    }
    await loadKnowledgeBases();
  } catch (e) {
    if (errEl) {
      errEl.textContent = e.message || '删除失败';
      errEl.classList.remove('hidden');
    }
  }
}

async function selectKnowledgeBase(id) {
  const base = knowledgeBases.find((b) => b.id === id);
  if (!base) return;
  if (activeKnowledgeId && activeKnowledgeId !== id) {
    saveKnowledgeEditorTabsState(activeKnowledgeId);
  }
  activeKnowledgeId = id;
  saveActiveKnowledgeId();
  knowledgeWorkspaceRoot = base.path || '';
  knowledgeFocusedDir = knowledgeWorkspaceRoot;
  clearAllKnowledgeOpenFiles({ skipPersist: true });
  loadKnowledgeExpandedDirs();
  renderKnowledgeTabs();
  updateKnowledgeEmptyState();
  updateKnowledgeShellState();
  if (base.missing) {
    initKnowledgeExplorer();
    const msg = base.managed === false
      ? (typeof t === 'function' ? t('knowledge.missingLegacy') : '此知识库曾关联本地文件夹，已不再支持。请删除后重新从文件夹导入。')
      : (typeof t === 'function' ? t('knowledge.missingManaged') : '知识库数据不存在');
    knowledgeExplorer?.showError(msg);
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
      '点击顶部 + 创建知识库，或从本地文件夹复制导入';
    return;
  }
  overlay.classList.add('hidden');
}

async function refreshKnowledgeFileTree() {
  initKnowledgeExplorer();
  await knowledgeExplorer?.refresh();
}

function highlightKnowledgeTreeFile(path) {
  knowledgeExplorer?.highlightFile(path);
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

  if (!bar.dataset.editorTabsScrollBound) {
    bar.dataset.editorTabsScrollBound = '1';
    bar.addEventListener('scroll', () => {
      clearTimeout(bar._editorTabsScrollTimer);
      bar._editorTabsScrollTimer = setTimeout(() => saveKnowledgeEditorTabsState(), 200);
    }, { passive: true });
  }

  const stored = loadKnowledgeEditorTabsState();
  if (stored.tabStripScrollLeft > 0) {
    requestAnimationFrame(() => {
      bar.scrollLeft = stored.tabStripScrollLeft;
    });
  }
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
  saveKnowledgeEditorTabsState();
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
  const skipPersist = opts.skipPersist === true;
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
  if (!skipPersist) saveKnowledgeEditorTabsState();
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

async function initKnowledgePage() {
  bindKnowledgePageEvents();
  initKnowledgeExplorer();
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
        items: [
          { id: 'open', label: t('ctx.openKnowledge') },
          { id: '_sep' },
          { id: 'delete', label: t('ctx.deleteKnowledge'), danger: true },
        ],
        state: { id },
        onAction: (action, ctx) => {
          if (action === 'open') selectKnowledgeBase(ctx.id);
          if (action === 'delete') openKnowledgeDeleteModal(ctx.id);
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

    const row = e.target.closest('#page-knowledge .workspace-explorer .cursor-tree-row');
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

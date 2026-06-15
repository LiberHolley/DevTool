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

const CURSOR_CHAT_OPEN_KEY = 'devtools_cursor_chat_open';
const CURSOR_CHAT_WIDTH_KEY = 'devtools_cursor_chat_width';
const CURSOR_CHAT_HISTORY_PREFIX = 'devtools_cursor_chat_history:';
const CURSOR_TAB_CHAT_PREFIX = 'devtools_cursor_tab_chat:';
const CURSOR_CHAT_WORKSPACE_TAB = '__workspace__';
const CURSOR_CHAT_WIDTH_DEFAULT = 380;
const CURSOR_CHAT_WIDTH_MIN = 280;
const CURSOR_CHAT_WIDTH_MAX_RATIO = 0.45;

let cursorChatMessages = [];
let cursorChatTyping = false;
let cursorAccountConnected = false;
let cursorChatNeedsNewSession = false;
let tabChatStore = new Map();
let cursorChatActiveTabPath = null;
let cursorChatRunningTabPath = null;

const CURSOR_CHAT_MODE_KEY = 'devtools_cursor_chat_mode';
const CURSOR_CHAT_MODEL_KEY = 'devtools_cursor_chat_model';
const CURSOR_CHAT_MODES = ['agent', 'plan', 'debug', 'multitask', 'ask'];
const CURSOR_MODE_I18N = {
  agent: 'cursorChat.mode.agent',
  plan: 'cursorChat.mode.plan',
  debug: 'cursorChat.mode.debug',
  multitask: 'cursorChat.mode.multitask',
  ask: 'cursorChat.mode.ask',
};

let cursorChatMode = 'agent';
let cursorChatModel = 'auto';
let cursorAvailableModels = [];
let cursorChatPickerOpen = null;

function expandedDirsStorageKey() {
  const pid = cursorProjectId || getActiveProjectId() || 'global';
  const fid = activeCursorFolderId || 'none';
  return `devtools_cursor_expanded_dirs:${pid}:${fid}`;
}

function loadExpandedDirs() {
  try {
    const fid = activeCursorFolderId || 'none';
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const pid = cursorProjectId || getActiveProjectId() || '';
      const arr = uiGetProject(pid, `cursor.expanded_dirs.${fid}`);
      if (Array.isArray(arr)) {
        expandedDirs = new Set(arr);
        return;
      }
    }
    const raw = localStorage.getItem(expandedDirsStorageKey());
    if (raw) expandedDirs = new Set(JSON.parse(raw));
    else expandedDirs = new Set();
  } catch {
    expandedDirs = new Set();
  }
}

function saveExpandedDirs() {
  const paths = [...expandedDirs].filter((p) => p && p !== workspaceRoot);
  const fid = activeCursorFolderId || 'none';
  const pid = cursorProjectId || getActiveProjectId() || '';
  if (typeof uiSetProject === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded() && pid) {
    uiSetProject(pid, `cursor.expanded_dirs.${fid}`, paths);
  }
  localStorage.setItem(expandedDirsStorageKey(), JSON.stringify(paths));
}

function activeCursorFolderStorageKey() {
  const id = getActiveProjectId();
  return `devtools_active_cursor_folder:${id || 'global'}`;
}

function saveActiveCursorFolderId() {
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('cursor.active_folder_id', activeCursorFolderId || null);
  }
  const key = activeCursorFolderStorageKey();
  if (activeCursorFolderId) {
    localStorage.setItem(key, activeCursorFolderId);
  } else {
    localStorage.removeItem(key);
  }
}

function loadStoredActiveCursorFolderId() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('cursor.active_folder_id');
    if (scoped) return scoped;
  }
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
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  if (theme === 'contrast') return 'hc-black';
  if (LIGHT_EDITOR_THEMES.has(theme)) return 'vs';
  return 'vs-dark';
}

function getCursorEditorFontFamily() {
  if (typeof getUiMonoFontFamily === 'function') {
    return getUiMonoFontFamily();
  }
  return 'Consolas, monospace';
}

function syncCursorEditorTheme() {
  if (!cursorEditor || !window.monaco) return;
  monaco.editor.setTheme(getMonacoTheme());
}

function syncCursorEditorFontSize() {
  if (!cursorEditor) return;
  const px = typeof getUiFontSizePx === 'function' ? getUiFontSizePx() : 14;
  cursorEditor.updateOptions({
    fontSize: px,
    fontFamily: getCursorEditorFontFamily(),
  });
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
  await refreshCursorAccount();
  await loadCursorFolders();
  refreshCodeGitStatus();
}

async function loadCursorFolders() {
  await projectsReady;

  const active = getActiveProject();
  if (!active) {
    cursorFolders = [];
    activeCursorFolderId = null;
    cursorProjectId = null;
    tabChatStore = new Map();
    cursorChatActiveTabPath = null;
    cursorChatMessages = [];
    cursorChatRunningTabPath = null;
    workspaceRoot = '';
    renderCursorFolderTabs();
    updateCursorShellState();
    return;
  }

  cursorProjectId = active.id;

  try {
    cursorFolders = await api(`/projects/${active.id}/cursor/folders`);
    if (typeof sortByStoredTabOrder === 'function') {
      cursorFolders = sortByStoredTabOrder(cursorFolders, 'cursor.folder_tab_order', (f) => f.id);
    }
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
  if (isCursorChatOpen()) renderCursorChatMessages();
}

async function applyActiveCursorFolder() {
  const folder = getActiveCursorFolder();
  updateCursorShellState();

  if (!folder || folder.missing) {
    workspaceRoot = '';
    clearAllOpenFiles();
    const tree = document.getElementById('cursor-file-tree');
    if (tree) tree.innerHTML = '';
    if (typeof syncCodeTerminalCwd === 'function') syncCodeTerminalCwd('');
    return;
  }

  workspaceRoot = folder.path;
  setCursorEmptyMessage('');
  loadExpandedDirs();
  loadTabChatStoreForFolder();
  clearAllOpenFiles();
  activateTabChatContext(null);

  try {
    await loadMonaco();
    if (!cursorEditor) {
      createCursorEditor();
    }
    syncCursorEditorTheme();
    syncCursorEditorFontSize();
    await refreshCursorFileTree();
    layoutCursorEditor();
    if (typeof syncCodeTerminalCwd === 'function') {
      syncCodeTerminalCwd(workspaceRoot);
    }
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
    <div class="git-repo-tab ${f.id === activeCursorFolderId ? 'active' : ''} ${f.missing ? 'missing' : ''}" data-id="${f.id}" draggable="true">
      <span class="git-repo-tab-dot" style="background:${f.missing ? 'var(--warning)' : color}"></span>
      <span class="git-repo-tab-name">${escapeHtml(f.name)}${badge}</span>
    </div>
  `;
  }).join('');

  container.querySelectorAll('.git-repo-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchCursorFolder(tab.dataset.id));
  });

  updateCursorShellState();
}

async function switchCursorFolder(folderId) {
  if (folderId === activeCursorFolderId) return;
  activeCursorFolderId = folderId;
  saveActiveCursorFolderId();
  renderCursorFolderTabs();
  await applyActiveCursorFolder();
  if (typeof syncCodeTerminalCwd === 'function') {
    syncCodeTerminalCwd(workspaceRoot);
  }
}

async function removeCursorFolder(folderId) {
  const folder = cursorFolders.find((f) => f.id === folderId);
  const name = folder?.name || '该文件夹';
  if (!(await showConfirm(`确定移除文件夹「${name}」？\n（仅从列表移除，不会删除磁盘文件）`, { danger: true }))) return;

  try {
    await api(`/projects/${getActiveProjectId()}/cursor/folders/${folderId}`, { method: 'DELETE' });
  } catch (e) {
    const msg = e.message || '';
    if (!msg.includes('不存在')) {
      await showAlert(`移除失败: ${msg}`);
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

async function openCursorFolderAddModal() {
  if (!getActiveProjectId()) {
    await showAlert('请先选择项目');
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
    await showAlert(`添加失败: ${err.message}`);
  }
}

async function submitCursorFolderAdd(e) {
  e.preventDefault();
  const path = document.getElementById('cursor-folder-add-path').value.trim();
  const name = document.getElementById('cursor-folder-add-name').value.trim();
  if (!path) {
    await showAlert('请选择文件夹路径');
    return;
  }

  try {
    const check = await api(`/git/check?path=${encodeURIComponent(path)}`);
    if (!check.is_dir) {
      await showAlert('路径不存在或不是文件夹');
      return;
    }
    await addCursorFolder(check.path || path, name);
  } catch (err) {
    await showAlert(`校验失败: ${err.message}`);
  }
}

function createCursorEditor() {
  const container = document.getElementById('cursor-editor-host');
  if (!container || !window.monaco) return;

  cursorEditor = monaco.editor.create(container, {
    theme: getMonacoTheme(),
    automaticLayout: false,
    fontSize: typeof getUiFontSizePx === 'function' ? getUiFontSizePx() : 14,
    fontFamily: getCursorEditorFontFamily(),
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
  if (typeof fitAllTerminals === 'function') fitAllTerminals();
}

function normalizeChatTabPath(path) {
  return path || CURSOR_CHAT_WORKSPACE_TAB;
}

function defaultTabChatState() {
  return { messages: [], needsNewSession: false, queue: [], typing: false };
}

function tabChatStoreDiskKey() {
  const pid = cursorProjectId || getActiveProjectId() || 'global';
  const fid = activeCursorFolderId || 'none';
  return `${CURSOR_TAB_CHAT_PREFIX}${pid}:${fid}`;
}

function getTabChatState(path) {
  const key = normalizeChatTabPath(path);
  if (!tabChatStore.has(key)) {
    tabChatStore.set(key, defaultTabChatState());
  }
  return tabChatStore.get(key);
}

function persistCurrentTabChatToStore() {
  if (cursorChatActiveTabPath === null) return;
  const state = tabChatStore.get(cursorChatActiveTabPath);
  if (!state) return;
  state.messages = cursorChatMessages;
  state.needsNewSession = cursorChatNeedsNewSession;
}

function loadTabChatStoreForFolder() {
  tabChatStore = new Map();
  try {
    let blob = null;
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const pid = cursorProjectId || getActiveProjectId() || '';
      blob = uiGetProject(pid, `cursor.tab_chats.${activeCursorFolderId || 'none'}`);
    }
    if (!blob) {
      const raw = localStorage.getItem(tabChatStoreDiskKey());
      if (raw) blob = JSON.parse(raw);
    }
    if (blob && typeof blob === 'object') {
      Object.entries(blob).forEach(([path, data]) => {
        tabChatStore.set(path, {
          messages: Array.isArray(data?.messages) ? data.messages : [],
          needsNewSession: Boolean(data?.needsNewSession),
          queue: [],
          typing: false,
        });
      });
      return;
    }
    const legacyRaw = localStorage.getItem(cursorChatHistoryKey());
    if (legacyRaw) {
      const legacyMessages = JSON.parse(legacyRaw);
      if (Array.isArray(legacyMessages) && legacyMessages.length) {
        tabChatStore.set(CURSOR_CHAT_WORKSPACE_TAB, {
          messages: legacyMessages,
          needsNewSession: false,
          queue: [],
          typing: false,
        });
      }
    }
  } catch {
    tabChatStore = new Map();
  }
}

function saveTabChatStoreForFolder() {
  persistCurrentTabChatToStore();
  const blob = {};
  tabChatStore.forEach((state, path) => {
    blob[path] = {
      messages: state.messages.slice(-80),
      needsNewSession: state.needsNewSession,
    };
  });
  const pid = cursorProjectId || getActiveProjectId() || '';
  if (typeof uiSetProject === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded() && pid) {
    uiSetProject(pid, `cursor.tab_chats.${activeCursorFolderId || 'none'}`, blob);
  }
  localStorage.setItem(tabChatStoreDiskKey(), JSON.stringify(blob));
}

function activateTabChatContext(path) {
  persistCurrentTabChatToStore();
  const key = normalizeChatTabPath(path);
  cursorChatActiveTabPath = key;
  const state = getTabChatState(key);
  cursorChatMessages = state.messages;
  cursorChatNeedsNewSession = state.needsNewSession;
  cursorChatTyping = state.typing || cursorChatRunningTabPath === key;
  renderCursorChatMessages();
  renderCursorChatQueue();
  updateCursorChatTabTitle();
  updateCursorChatConnectUI();
  if (!cursorChatRunningTabPath && state.queue.length) {
    drainCursorChatQueue(key);
  }
}

function updateCursorChatTabTitle() {
  const el = document.getElementById('cursor-chat-title');
  if (!el) return;
  const label = activeFilePath
    ? tabLabel(activeFilePath)
    : (typeof t === 'function' ? t('cursorChat.workspace') : '工作区');
  el.textContent = `Chat · ${label}`;
}

function renderCursorChatQueue() {
  const wrap = document.getElementById('cursor-chat-queue');
  const list = document.getElementById('cursor-chat-queue-list');
  if (!wrap || !list) return;
  const state = getTabChatState(activeFilePath);
  const queue = state.queue;
  if (!queue.length) {
    wrap.classList.add('hidden');
    list.innerHTML = '';
    return;
  }
  wrap.classList.remove('hidden');
  list.innerHTML = queue.map((text, index) => `
    <li class="cursor-chat-queue-item">
      <span class="cursor-chat-queue-index">${index + 1}</span>
      <span class="cursor-chat-queue-text">${escapeHtml(text)}</span>
      <button type="button" class="cursor-chat-queue-remove btn-icon btn-icon-sm" data-index="${index}" title="移除" aria-label="移除">×</button>
    </li>
  `).join('');
  list.querySelectorAll('.cursor-chat-queue-remove').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.index, 10);
      if (Number.isFinite(idx) && idx >= 0 && idx < state.queue.length) {
        state.queue.splice(idx, 1);
        renderCursorChatQueue();
      }
    });
  });
}

function isCursorChatBusy() {
  return Boolean(cursorChatRunningTabPath);
}

async function drainCursorChatQueue(tabPath) {
  const key = normalizeChatTabPath(tabPath);
  if (cursorChatRunningTabPath) return;
  const state = getTabChatState(tabPath);
  while (state.queue.length > 0 && !cursorChatRunningTabPath) {
    const next = state.queue.shift();
    renderCursorChatQueue();
    await executeCursorChatTurn(next, tabPath);
  }
}

function cursorChatHistoryKey() {
  const pid = cursorProjectId || getActiveProjectId() || 'global';
  return `${CURSOR_CHAT_HISTORY_PREFIX}${pid}`;
}

function loadCursorChatHistory() {
  loadTabChatStoreForFolder();
  activateTabChatContext(activeFilePath);
}

function saveCursorChatHistory() {
  saveTabChatStoreForFolder();
}

function getCursorChatWidthStored() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('cursor.chat_width');
    if (Number.isFinite(scoped) && scoped >= CURSOR_CHAT_WIDTH_MIN) return scoped;
    const legacy = uiGetGlobal('cursor_chat_width_legacy');
    if (Number.isFinite(legacy) && legacy >= CURSOR_CHAT_WIDTH_MIN) return legacy;
  }
  const v = parseInt(localStorage.getItem(CURSOR_CHAT_WIDTH_KEY), 10);
  return Number.isFinite(v) && v >= CURSOR_CHAT_WIDTH_MIN ? v : CURSOR_CHAT_WIDTH_DEFAULT;
}

function getCursorChatOpenStored() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('cursor.chat_open');
    if (scoped === true || scoped === false) return scoped;
    const legacy = uiGetGlobal('cursor_chat_open_legacy');
    if (legacy === true || legacy === false) return legacy;
  }
  const stored = localStorage.getItem(CURSOR_CHAT_OPEN_KEY);
  if (stored === '1') return true;
  if (stored === '0') return false;
  return null;
}

function isCursorChatOpen() {
  const panel = document.getElementById('cursor-chat-panel');
  return panel && !panel.classList.contains('hidden');
}

function getCursorChatWidth() {
  return getCursorChatWidthStored();
}

function getCursorChatMaxWidth() {
  const workbench = document.getElementById('cursor-workbench');
  const w = workbench?.clientWidth || 0;
  if (w > 0) {
    return Math.max(CURSOR_CHAT_WIDTH_MIN, Math.floor(w * CURSOR_CHAT_WIDTH_MAX_RATIO));
  }
  return 560;
}

function clampCursorChatWidth(px) {
  return Math.max(CURSOR_CHAT_WIDTH_MIN, Math.min(px, getCursorChatMaxWidth()));
}

function setCursorChatWidth(px, persist = true) {
  const w = clampCursorChatWidth(px);
  if (persist) {
    if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetProjectScoped('cursor.chat_width', w);
    }
    localStorage.setItem(CURSOR_CHAT_WIDTH_KEY, String(w));
  }
  const panel = document.getElementById('cursor-chat-panel');
  if (panel) panel.style.setProperty('--cursor-chat-width', `${w}px`);
  return w;
}

function setCursorChatOpen(open, persist = true) {
  if (persist) {
    if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetProjectScoped('cursor.chat_open', open);
    }
    localStorage.setItem(CURSOR_CHAT_OPEN_KEY, open ? '1' : '0');
  }

  const panel = document.getElementById('cursor-chat-panel');
  const chatBtn = document.getElementById('cursor-activity-chat');
  const toolbarChatBtn = document.getElementById('cursor-chat-toolbar-toggle');
  if (panel) panel.classList.toggle('hidden', !open);
  if (chatBtn) {
    chatBtn.classList.toggle('active', open);
    chatBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
  }
  if (toolbarChatBtn) {
    toolbarChatBtn.classList.toggle('active', open);
    toolbarChatBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
  }

  if (open) {
    setCursorChatWidth(getCursorChatWidth(), false);
    refreshCursorAccount().then(() => {
      renderCursorChatMessages();
      renderCursorChatQueue();
      updateCursorChatTabTitle();
      updateCursorChatChanges();
      syncCursorChatPickerLabels();
    });
    const input = document.getElementById('cursor-chat-input');
    if (input && isCursorViewActive() && cursorAccountConnected) input.focus();
  }

  layoutCursorEditor();
}

function initCursorChatPanel() {
  cursorChatMode = getStoredCursorChatMode();
  cursorChatModel = getStoredCursorChatModel();
  syncCursorChatPickerLabels();
  const storedOpen = getCursorChatOpenStored();
  const open = storedOpen === null ? true : storedOpen;
  setCursorChatOpen(open, false);
}

function getStoredCursorChatMode() {
  const raw = localStorage.getItem(CURSOR_CHAT_MODE_KEY);
  return CURSOR_CHAT_MODES.includes(raw) ? raw : 'agent';
}

function getStoredCursorChatModel() {
  return localStorage.getItem(CURSOR_CHAT_MODEL_KEY) || 'auto';
}

function syncCursorChatPickerLabels() {
  const modeLabel = document.getElementById('cursor-chat-mode-label');
  const modelLabel = document.getElementById('cursor-chat-model-label');
  if (modeLabel) {
    modeLabel.textContent = typeof t === 'function'
      ? t(CURSOR_MODE_I18N[cursorChatMode] || CURSOR_MODE_I18N.agent)
      : cursorChatMode;
  }
  if (modelLabel) {
    modelLabel.textContent = cursorChatModel === 'auto'
      ? (typeof t === 'function' ? t('cursorChat.model.auto') : 'Auto')
      : cursorChatModel;
  }

  document.querySelectorAll('#cursor-chat-mode-menu .cursor-chat-picker-option').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === cursorChatMode);
  });
  document.querySelectorAll('#cursor-chat-model-menu .cursor-chat-picker-option').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.model === cursorChatModel);
  });
}

function closeCursorChatPickers() {
  cursorChatPickerOpen = null;
  document.querySelectorAll('.cursor-chat-picker-menu').forEach((menu) => menu.classList.add('hidden'));
  document.querySelectorAll('.cursor-chat-picker-btn').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
}

function openCursorChatPicker(kind) {
  const menuId = kind === 'mode' ? 'cursor-chat-mode-menu' : 'cursor-chat-model-menu';
  const btnId = kind === 'mode' ? 'cursor-chat-mode-btn' : 'cursor-chat-model-btn';
  const menu = document.getElementById(menuId);
  const btn = document.getElementById(btnId);
  if (!menu || !btn) return;

  if (cursorChatPickerOpen === kind) {
    closeCursorChatPickers();
    return;
  }

  closeCursorChatPickers();
  menu.classList.remove('hidden');
  btn.setAttribute('aria-expanded', 'true');
  cursorChatPickerOpen = kind;
}

async function persistCursorChatPreferences(patch = {}) {
  if (!cursorAccountConnected) return;
  const body = {};
  if (patch.mode) body.mode = patch.mode;
  if (patch.model) body.model = patch.model;
  if (!body.mode && !body.model) return;
  try {
    const data = await api('/cursor/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (data.mode) cursorChatMode = data.mode;
    if (data.model) cursorChatModel = data.model;
    localStorage.setItem(CURSOR_CHAT_MODE_KEY, cursorChatMode);
    localStorage.setItem(CURSOR_CHAT_MODEL_KEY, cursorChatModel);
    syncCursorChatPickerLabels();
  } catch {
    /* keep local selection */
  }
}

function setCursorChatMode(mode, { persist = true, newSession = true } = {}) {
  const next = CURSOR_CHAT_MODES.includes(mode) ? mode : 'agent';
  if (next === cursorChatMode) return;
  cursorChatMode = next;
  localStorage.setItem(CURSOR_CHAT_MODE_KEY, cursorChatMode);
  syncCursorChatPickerLabels();
  if (newSession) {
    cursorChatNeedsNewSession = true;
    const state = getTabChatState(activeFilePath);
    state.needsNewSession = true;
  }
  if (persist) persistCursorChatPreferences({ mode: cursorChatMode });
}

function setCursorChatModel(model, { persist = true } = {}) {
  const next = (model || 'auto').trim() || 'auto';
  if (next === cursorChatModel) return;
  cursorChatModel = next;
  localStorage.setItem(CURSOR_CHAT_MODEL_KEY, cursorChatModel);
  syncCursorChatPickerLabels();
  if (persist) persistCursorChatPreferences({ model: cursorChatModel });
}

function cycleCursorChatMode() {
  const idx = CURSOR_CHAT_MODES.indexOf(cursorChatMode);
  const next = CURSOR_CHAT_MODES[(idx + 1) % CURSOR_CHAT_MODES.length];
  setCursorChatMode(next);
}

function getDirtyOpenFilePaths() {
  return openTabOrder.filter((path) => openFiles.get(path)?.dirty);
}

function updateCursorChatChanges() {
  const wrap = document.getElementById('cursor-chat-changes');
  const label = document.getElementById('cursor-chat-changes-label');
  const list = document.getElementById('cursor-chat-changes-list');
  if (!wrap || !label || !list) return;

  const dirtyPaths = getDirtyOpenFilePaths();
  const show = cursorAccountConnected && dirtyPaths.length > 0;

  wrap.classList.toggle('hidden', !show);
  if (!show) {
    list.innerHTML = '';
    list.classList.add('hidden');
    wrap.classList.add('is-collapsed');
    return;
  }

  label.textContent = typeof t === 'function'
    ? t('cursorChat.changesCount', { count: dirtyPaths.length })
    : `${dirtyPaths.length} unsaved file(s)`;

  list.innerHTML = dirtyPaths.map((path) => `
    <li>
      <button type="button" class="cursor-chat-changes-item" data-path="${escapeAttr(path)}">
        <span class="cursor-chat-changes-item-dot" aria-hidden="true">●</span>
        <span class="cursor-chat-changes-item-path">${escapeHtml(tabLabel(path))}</span>
      </button>
    </li>
  `).join('');

  const collapsed = wrap.classList.contains('is-collapsed');
  list.classList.toggle('hidden', collapsed);

  list.querySelectorAll('.cursor-chat-changes-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const path = btn.dataset.path;
      if (path) openCursorFile(path);
    });
  });
}

function toggleCursorChatChangesPanel() {
  const wrap = document.getElementById('cursor-chat-changes');
  const list = document.getElementById('cursor-chat-changes-list');
  const toggle = document.getElementById('cursor-chat-changes-toggle');
  if (!wrap || !list || !toggle) return;

  const collapsed = wrap.classList.toggle('is-collapsed');
  list.classList.toggle('hidden', collapsed);
  toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}

function renderCursorChatModelMenu(models = []) {
  const menu = document.getElementById('cursor-chat-model-menu');
  if (!menu) return;

  const autoTitle = typeof t === 'function' ? t('cursorChat.model.auto') : 'Auto';
  const autoDesc = typeof t === 'function' ? t('cursorChat.model.autoDesc') : 'Pick model automatically';
  const items = [
    `<button type="button" class="cursor-chat-picker-option${cursorChatModel === 'auto' ? ' active' : ''}" data-model="auto" role="option">
      <span class="cursor-chat-picker-option-title">${escapeHtml(autoTitle)}</span>
      <span class="cursor-chat-picker-option-desc">${escapeHtml(autoDesc)}</span>
    </button>`,
  ];

  models.forEach((modelId) => {
    if (!modelId || modelId === 'auto') return;
    const active = cursorChatModel === modelId;
    items.push(`
      <button type="button" class="cursor-chat-picker-option${active ? ' active' : ''}" data-model="${escapeAttr(modelId)}" role="option">
        <span class="cursor-chat-picker-option-title">${escapeHtml(modelId)}</span>
      </button>`);
  });

  menu.innerHTML = items.join('');
  menu.querySelectorAll('.cursor-chat-picker-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCursorChatModel(btn.dataset.model || 'auto');
      closeCursorChatPickers();
    });
  });
}

async function loadCursorChatModels() {
  if (!cursorAccountConnected) return;
  try {
    const data = await api('/cursor/models');
    cursorAvailableModels = Array.isArray(data.models) ? data.models : [];
    renderCursorChatModelMenu(cursorAvailableModels);
  } catch {
    renderCursorChatModelMenu([]);
  }
}

function bindCursorChatPickerEvents() {
  document.getElementById('cursor-chat-mode-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCursorChatPicker('mode');
  });

  document.getElementById('cursor-chat-model-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!cursorAvailableModels.length) loadCursorChatModels();
    openCursorChatPicker('model');
  });

  document.querySelectorAll('#cursor-chat-mode-menu .cursor-chat-picker-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCursorChatMode(btn.dataset.mode || 'agent');
      closeCursorChatPickers();
    });
  });

  document.getElementById('cursor-chat-changes-toggle')?.addEventListener('click', () => {
    toggleCursorChatChangesPanel();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.cursor-chat-picker')) closeCursorChatPickers();
  });

  document.addEventListener('localechange', () => {
    syncCursorChatPickerLabels();
    renderCursorChatModelMenu(cursorAvailableModels);
    updateCursorChatChanges();
  });
}

function updateCursorChatContext() {
  updateCursorChatChanges();
}

function autoResizeCursorChatInput() {
  const input = document.getElementById('cursor-chat-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}

function updateCursorChatConnectUI() {
  const connect = document.getElementById('cursor-chat-connect');
  const messages = document.getElementById('cursor-chat-messages');
  const footer = document.querySelector('.cursor-chat-footer');
  const disconnectBtn = document.getElementById('cursor-chat-disconnect');
  const input = document.getElementById('cursor-chat-input');
  const sendBtn = document.getElementById('cursor-chat-send');

  if (connect) connect.classList.toggle('hidden', cursorAccountConnected);
  if (messages) messages.classList.toggle('hidden', !cursorAccountConnected);
  if (footer) footer.classList.toggle('hidden', !cursorAccountConnected);
  if (disconnectBtn) disconnectBtn.classList.toggle('hidden', !cursorAccountConnected);
  if (input) input.disabled = !cursorAccountConnected;
  if (sendBtn) sendBtn.disabled = !cursorAccountConnected;
}

function applyCursorAccountDisconnected() {
  cursorAccountConnected = false;
  syncCursorChatPickerLabels();
  updateCursorChatConnectUI();
  updateCursorChatChanges();
  renderCursorChatModelMenu([]);
  if (isCursorChatOpen()) renderCursorChatMessages();
}

async function refreshCursorAccount() {
  cursorChatMode = getStoredCursorChatMode();
  cursorChatModel = getStoredCursorChatModel();
  if (typeof getSessionToken === 'function' && !getSessionToken()) {
    applyCursorAccountDisconnected();
    return;
  }
  try {
    const data = await api('/cursor/account');
    cursorAccountConnected = Boolean(data.connected);
    if (data.mode) cursorChatMode = data.mode;
    if (data.model) cursorChatModel = data.model;
    localStorage.setItem(CURSOR_CHAT_MODE_KEY, cursorChatMode);
    localStorage.setItem(CURSOR_CHAT_MODEL_KEY, cursorChatModel);
  } catch {
    cursorAccountConnected = false;
  }
  syncCursorChatPickerLabels();
  updateCursorChatConnectUI();
  updateCursorChatChanges();
  if (cursorAccountConnected) {
    loadCursorChatModels();
  } else {
    renderCursorChatModelMenu([]);
  }
  if (isCursorChatOpen()) renderCursorChatMessages();
}

async function saveCursorApiKey() {
  const input = document.getElementById('cursor-api-key-input');
  const errEl = document.getElementById('cursor-api-key-error');
  const key = input?.value.trim();
  if (!key) {
    if (errEl) {
      errEl.textContent = '请输入 API Key';
      errEl.classList.remove('hidden');
    }
    return;
  }
  if (errEl) errEl.classList.add('hidden');
  try {
    await api('/cursor/api-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: key }),
    });
    if (input) input.value = '';
    await refreshCursorAccount();
  } catch (e) {
    if (errEl) {
      errEl.textContent = e.message;
      errEl.classList.remove('hidden');
    }
  }
}

async function disconnectCursorAccount() {
  if (!(await showConfirm('确定断开 Cursor API Key 连接？'))) return;
  try {
    await api('/cursor/api-key', { method: 'DELETE' });
    cursorChatNeedsNewSession = true;
    await refreshCursorAccount();
  } catch (e) {
    await showAlert(`断开失败: ${e.message}`);
  }
}

function renderCursorChatMessages() {
  const container = document.getElementById('cursor-chat-messages');
  if (!container || !cursorAccountConnected) return;

  if (!cursorChatMessages.length && !cursorChatTyping) {
    container.innerHTML = `
      <div class="cursor-chat-empty">
        <p class="cursor-chat-empty-title">Ask Cursor</p>
        <p class="cursor-chat-empty-desc">基于本地工作区运行 Cursor Agent，可编辑代码、解释文件、运行工具。当前打开的文件会自动加入上下文。</p>
        <div class="cursor-chat-suggestions">
          <button type="button" class="cursor-chat-suggestion" data-prompt="解释当前打开的文件是做什么的">解释当前文件</button>
          <button type="button" class="cursor-chat-suggestion" data-prompt="找出这段代码里可能的问题">检查潜在问题</button>
          <button type="button" class="cursor-chat-suggestion" data-prompt="为当前文件写单元测试">生成单元测试</button>
        </div>
      </div>`;
    bindCursorChatSuggestions(container);
    return;
  }

  const html = cursorChatMessages.map((msg) => {
    const roleLabel = msg.role === 'user' ? 'You' : 'Cursor';
    const content = msg.content || (msg.role === 'assistant' && cursorChatTyping ? '…' : '');
    return `
      <div class="cursor-chat-message ${msg.role}" data-msg-id="${escapeAttr(msg.id || '')}">
        <span class="cursor-chat-message-role">${roleLabel}</span>
        <div class="cursor-chat-bubble">${escapeHtml(content)}</div>
      </div>`;
  }).join('');

  container.innerHTML = html;
  container.scrollTop = container.scrollHeight;
}

function bindCursorChatSuggestions(container) {
  container.querySelectorAll('.cursor-chat-suggestion').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById('cursor-chat-input');
      if (!input) return;
      input.value = btn.dataset.prompt || '';
      autoResizeCursorChatInput();
      input.focus();
    });
  });
}

function updateStreamingAssistantBubble(text, tabPath) {
  if (normalizeChatTabPath(activeFilePath) !== normalizeChatTabPath(tabPath)) return;
  const container = document.getElementById('cursor-chat-messages');
  const state = getTabChatState(tabPath);
  const last = state.messages[state.messages.length - 1];
  if (!container || !last || last.role !== 'assistant') return;
  const bubble = container.querySelector(`[data-msg-id="${last.id}"] .cursor-chat-bubble`);
  if (bubble) bubble.textContent = text;
  container.scrollTop = container.scrollHeight;
}

async function streamCursorChat(message, newSession, tabPath) {
  const state = getTabChatState(tabPath);
  const filePath = tabPath === CURSOR_CHAT_WORKSPACE_TAB ? null : tabPath;
  const token = getSessionToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'X-DevTool-Session': token } : {}),
  };
  const res = await fetch(`${API}/cursor/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message,
      cwd: workspaceRoot || null,
      file_path: filePath,
      project_id: getActiveProjectId() || null,
      new_session: newSession,
      mode: cursorChatMode,
      model: cursorChatModel,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('无法读取响应流');

  const decoder = new TextDecoder();
  let buffer = '';
  let assistantText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonText = trimmed.slice(5).trim();
      if (!jsonText) continue;
      try {
        const payload = JSON.parse(jsonText);
        if (payload.type === 'delta' && payload.text) {
          assistantText += payload.text;
          const last = state.messages[state.messages.length - 1];
          if (last?.role === 'assistant') last.content = assistantText;
          updateStreamingAssistantBubble(assistantText, tabPath);
        } else if (payload.type === 'error') {
          throw new Error(payload.message || 'Cursor 对话失败');
        } else if (payload.type === 'done' && payload.status === 'error') {
          throw new Error('Cursor Agent 执行失败');
        }
      } catch (parseErr) {
        if (parseErr instanceof SyntaxError) continue;
        throw parseErr;
      }
    }
  }

  return assistantText;
}

async function executeCursorChatTurn(text, tabPath) {
  const key = normalizeChatTabPath(tabPath);
  const state = getTabChatState(tabPath);
  cursorChatRunningTabPath = key;
  state.typing = true;

  const isActiveTab = normalizeChatTabPath(activeFilePath) === key;
  if (isActiveTab) {
    cursorChatTyping = true;
    updateCursorChatConnectUI();
  }

  const userMsg = {
    id: `m_${Date.now()}_u`,
    role: 'user',
    content: text,
    time: Date.now(),
  };
  const assistantMsg = {
    id: `m_${Date.now()}_a`,
    role: 'assistant',
    content: '',
    time: Date.now(),
  };

  state.messages.push(userMsg, assistantMsg);
  saveTabChatStoreForFolder();

  if (isActiveTab) {
    renderCursorChatMessages();
  }

  const useNewSession = state.needsNewSession;
  state.needsNewSession = false;

  try {
    const finalText = await streamCursorChat(text, useNewSession, tabPath);
    assistantMsg.content = finalText || '（无文本回复）';
  } catch (e) {
    assistantMsg.content = `错误: ${e.message}`;
  }

  state.typing = false;
  cursorChatRunningTabPath = null;
  saveTabChatStoreForFolder();

  if (isActiveTab) {
    cursorChatTyping = false;
    updateCursorChatConnectUI();
    renderCursorChatMessages();
  }

  await drainCursorChatQueue(tabPath);

  if (!cursorChatRunningTabPath) {
    const activeKey = normalizeChatTabPath(activeFilePath);
    if (activeKey !== key) {
      const activeState = getTabChatState(activeFilePath);
      if (activeState.queue.length) {
        await drainCursorChatQueue(activeFilePath);
      }
    }
  }
}

async function sendCursorChatMessage() {
  if (!cursorAccountConnected) {
    await showAlert('请先连接 Cursor API Key');
    return;
  }

  const input = document.getElementById('cursor-chat-input');
  const text = input?.value.trim();
  if (!text) return;

  input.value = '';
  autoResizeCursorChatInput();

  const tabPath = activeFilePath;
  const state = getTabChatState(tabPath);

  if (isCursorChatBusy()) {
    state.queue.push(text);
    renderCursorChatQueue();
    return;
  }

  await executeCursorChatTurn(text, tabPath);
}

function clearCursorChatHistory() {
  const state = getTabChatState(activeFilePath);
  state.messages = [];
  state.queue = [];
  state.needsNewSession = true;
  cursorChatMessages = state.messages;
  cursorChatNeedsNewSession = true;
  saveTabChatStoreForFolder();
  renderCursorChatMessages();
  renderCursorChatQueue();
  api('/cursor/session/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cwd: workspaceRoot || null,
      file_path: activeFilePath || null,
      project_id: getActiveProjectId() || null,
    }),
  }).catch(() => {});
}

function bindCursorChatEvents() {
  const chatBtn = document.getElementById('cursor-activity-chat');
  const toolbarChatBtn = document.getElementById('cursor-chat-toolbar-toggle');
  const closeBtn = document.getElementById('cursor-chat-close');
  const newBtn = document.getElementById('cursor-chat-new');
  const exportBtn = document.getElementById('cursor-chat-export');
  const refBtn = document.getElementById('cursor-chat-ref-file');
  const sendBtn = document.getElementById('cursor-chat-send');
  const input = document.getElementById('cursor-chat-input');
  const resizer = document.getElementById('cursor-chat-resizer');

  chatBtn?.addEventListener('click', () => {
    setCursorChatOpen(!isCursorChatOpen());
  });

  toolbarChatBtn?.addEventListener('click', () => {
    setCursorChatOpen(!isCursorChatOpen());
  });

  closeBtn?.addEventListener('click', () => setCursorChatOpen(false));
  newBtn?.addEventListener('click', () => clearCursorChatHistory());
  exportBtn?.addEventListener('click', () => {
    const project = typeof getActiveProject === 'function' ? getActiveProject() : null;
    const fileLabel = activeFilePath ? tabLabel(activeFilePath) : '工作区';
    const title = `Cursor ${project?.name || ''} · ${fileLabel}`.trim();
    exportChatAsMarkdown(title, cursorChatMessages);
  });
  refBtn?.addEventListener('click', () => insertCursorChatFileRef());
  document.getElementById('cursor-chat-disconnect')?.addEventListener('click', disconnectCursorAccount);
  document.getElementById('cursor-api-key-save')?.addEventListener('click', saveCursorApiKey);
  sendBtn?.addEventListener('click', () => sendCursorChatMessage());

  input?.addEventListener('input', () => autoResizeCursorChatInput());
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      cycleCursorChatMode();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendCursorChatMessage();
    }
  });

  bindCursorChatPickerEvents();

  resizer?.addEventListener('mousedown', (e) => {
    if (!isCursorChatOpen()) return;
    e.preventDefault();
    const panel = document.getElementById('cursor-chat-panel');
    const startX = e.clientX;
    const startW = panel?.offsetWidth || getCursorChatWidth();

    const onMove = (ev) => {
      const delta = startX - ev.clientX;
      setCursorChatWidth(startW + delta, false);
      layoutCursorEditor();
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('cursor-chat-resizing');
      const p = document.getElementById('cursor-chat-panel');
      if (p) setCursorChatWidth(p.offsetWidth, true);
      layoutCursorEditor();
    };

    document.body.classList.add('cursor-chat-resizing');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

async function insertCursorChatFileRef() {
  const input = document.getElementById('cursor-chat-input');
  if (!input) return;
  const path = activeFilePath;
  if (!path) {
    await showAlert('请先在编辑器中打开文件');
    return;
  }
  const ref = `@${tabLabel(path)} (${path})`;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  const before = input.value.slice(0, start);
  const after = input.value.slice(end);
  const spacer = before && !before.endsWith(' ') ? ' ' : '';
  input.value = `${before}${spacer}${ref}${after ? ' ' : ''}${after}`;
  input.focus();
  autoResizeCursorChatInput();
}

async function initCodePage() {
  await initCursorPage();
  if (typeof initCodeTerminalPanel === 'function') {
    initCodeTerminalPanel();
  }
}

async function refreshCodePage() {
  if (document.getElementById('page-code')?.classList.contains('active')) {
    await initCursorPage();
    if (typeof refreshCodeTerminalForProject === 'function') {
      refreshCodeTerminalForProject();
    }
    refreshCodeGitStatus();
  }
}

function getCodeWorkspaceRoot() {
  return workspaceRoot;
}

window.initCodePage = initCodePage;
window.refreshCodePage = refreshCodePage;
window.getCodeWorkspaceRoot = getCodeWorkspaceRoot;
window.loadMonaco = loadMonaco;
window.guessLanguage = guessLanguage;
window.getMonacoTheme = getMonacoTheme;
window.syncCursorEditorTheme = syncCursorEditorTheme;

async function refreshCursorPage() {
  await refreshCodePage();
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
        <span class="cursor-tree-chevron" aria-hidden="true">▶</span>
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
        row.querySelector('.cursor-tree-chevron').textContent = '▶';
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
    row.querySelector('.cursor-tree-chevron').textContent = '▼';
    expandedDirs.add(path);
    saveExpandedDirs();
    return;
  }

  children.innerHTML = '<div class="cursor-tree-loading">…</div>';
  children.classList.remove('hidden');
  row.querySelector('.cursor-tree-chevron').textContent = '▼';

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
      await showAlert(`无法打开文件: ${err.message}`);
      return;
    }
  }

  activeFilePath = path;
  const entry = openFiles.get(path);
  cursorEditor.setModel(entry.model);
  renderCursorTabs();
  updateCursorStatusBar();
  highlightTreeFile(path);
  activateTabChatContext(path);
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
      <div class="cursor-editor-tab ${active ? 'active' : ''}" data-path="${escapeAttr(path)}" draggable="true">
        <button type="button" class="cursor-editor-tab-btn" title="${escapeAttr(path)}">
          <span class="cursor-tab-name">${escapeHtml(tabLabel(path))}</span>
          ${dirty ? '<span class="cursor-tab-dirty">●</span>' : ''}
        </button>
      </div>
    `;
  }).join('');

  bar.querySelectorAll('.cursor-editor-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.closest('.cursor-editor-tab');
      openCursorFile(tab.dataset.path);
    });
  });

  updateCursorChatChanges();
}

async function closeCursorFile(path) {
  const entry = openFiles.get(path);
  if (!entry) return;
  if (entry.dirty && !(await showConfirm(`放弃 ${tabLabel(path)} 的未保存修改？`, { danger: true }))) return;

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
  activateTabChatContext(activeFilePath);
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
    await showAlert(`保存失败: ${err.message}`);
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
    updateCursorChatContext();
    return;
  }

  const entry = openFiles.get(activeFilePath);
  if (pathEl) pathEl.textContent = activeFilePath;
  if (langEl) langEl.textContent = entry.language || 'plaintext';
  if (posEl && cursorEditor) {
    const pos = cursorEditor.getPosition();
    if (pos) posEl.textContent = `Ln ${pos.lineNumber}, Col ${pos.column}`;
  }
  updateCursorChatContext();
}

async function refreshCodeGitStatus() {
  const btn = document.getElementById('cursor-status-git');
  if (!btn) return;
  const projectId = typeof getActiveProjectId === 'function' ? getActiveProjectId() : null;
  if (!projectId) {
    btn.textContent = '—';
    btn.title = 'Git 状态';
    return;
  }
  try {
    const st = await api(`/projects/${projectId}/git/status`);
    if (st.clean) {
      btn.textContent = `⎇ ${st.branch || 'main'} ✓`;
      btn.title = '工作区干净';
    } else {
      const n = (st.staged?.length || 0) + (st.unstaged?.length || 0) + (st.untracked?.length || 0);
      btn.textContent = `⎇ ${st.branch || '—'} · ${n} 变更`;
      btn.title = `${n} 项未提交变更`;
    }
  } catch {
    btn.textContent = '⎇ —';
    btn.title = '无 Git 仓库';
  }
}

async function openInCursorDesktop() {
  const path = activeFilePath || workspaceRoot;
  if (!path) {
    await showAlert('没有可打开的路径');
    return;
  }
  try {
    await api('/cursor/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  } catch (err) {
    await showAlert(err.message);
  }
}

function bindCursorEvents() {
  document.getElementById('cursor-open-desktop-btn')?.addEventListener('click', openInCursorDesktop);
  document.getElementById('cursor-status-git')?.addEventListener('click', () => {
    if (typeof switchPage === 'function') switchPage('repos');
  });
  document.getElementById('cursor-save-btn')?.addEventListener('click', () => saveCursorFile(activeFilePath));
  document.getElementById('cursor-refresh-tree-btn')?.addEventListener('click', () => refreshCursorFileTree());
  document.getElementById('cursor-folder-add')?.addEventListener('click', openCursorFolderAddModal);
  document.getElementById('cursor-folder-add-cancel')?.addEventListener('click', closeCursorFolderAddModal);
  document.getElementById('cursor-folder-add-form')?.addEventListener('submit', submitCursorFolderAdd);
  document.querySelectorAll('[data-close-cursor-folder-modal]').forEach((el) => {
    el.addEventListener('click', closeCursorFolderAddModal);
  });
  bindCursorChatEvents();
  initCursorChatPanel();

  initTabListDragReorder(document.getElementById('cursor-folder-tabs'), {
    itemSelector: '.git-repo-tab',
    getItemId: (el) => el.dataset.id,
    onReorder: (fromId, beforeId) => {
      cursorFolders = reorderById(cursorFolders, fromId, beforeId, (f) => f.id);
      saveTabOrder('cursor.folder_tab_order', cursorFolders, (f) => f.id);
      renderCursorFolderTabs();
    },
  });

  initTabListDragReorder(document.getElementById('cursor-editor-tabs'), {
    itemSelector: '.cursor-editor-tab',
    getItemId: (el) => el.dataset.path,
    onReorder: (fromId, beforeId) => {
      openTabOrder = reorderById(openTabOrder, fromId, beforeId, (p) => p);
      renderCursorTabs();
    },
  });
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const folderTab = e.target.closest('.git-repo-tab');
    if (folderTab && folderTab.closest('#page-code #cursor-folder-tabs')) {
      const folderId = folderTab.dataset.id;
      return {
        items: [
          { id: 'open', label: t('ctx.open') },
          { id: '_sep' },
          { id: 'remove', label: t('ctx.removeFromList'), danger: true },
        ],
        state: { folderId },
        onAction: (action, ctx) => {
          if (action === 'open') switchCursorFolder(ctx.folderId);
          if (action === 'remove') removeCursorFolder(ctx.folderId);
        },
      };
    }
    const row = e.target.closest('.cursor-tree-row');
    if (!row || !row.closest('#page-code')) return null;
    const node = row.parentElement;
    if (!node) return null;
    const path = node.dataset.path || '';
    const isFile = node.classList.contains('cursor-tree-file');
    return {
      items: [
        { id: 'open', label: isFile ? t('ctx.openFile') : t('ctx.expandCollapse') },
        { id: 'open-desktop', label: t('ctx.openInCursor'), disabled: !path },
        { id: '_sep' },
        { id: 'copy-path', label: t('ctx.copyPath'), disabled: !path },
      ],
      state: { path, row, isFile },
      onAction: async (action, ctx) => {
        if (action === 'open') ctx.row.click();
        if (action === 'open-desktop' && ctx.path) {
          try {
            await api('/cursor/open', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: ctx.path }),
            });
          } catch (err) {
            await showAlert(err.message);
          }
        }
        if (action === 'copy-path' && ctx.path) copyAppClipboard(ctx.path);
      },
    };
  }, 75);

  registerAppContextHandler((e) => {
    const tab = e.target.closest('.cursor-editor-tab');
    if (!tab || !tab.closest('#page-code')) return null;
    const path = tab.dataset.path;
    return {
      items: [
        { id: 'open', label: t('ctx.openFileShort') },
        { id: '_sep' },
        { id: 'close', label: t('ctx.closeTab'), danger: true },
      ],
      state: { path },
      onAction: async (action, ctx) => {
        if (action === 'open') openCursorFile(ctx.path);
        if (action === 'close') await closeCursorFile(ctx.path);
      },
    };
  }, 40);
}

bindCursorEvents();

if (typeof whenUserSessionReady === 'function') {
  whenUserSessionReady().then(() => {
    if (isCursorChatOpen()) refreshCursorAccount();
  });
}

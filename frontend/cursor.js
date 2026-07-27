// --- Cursor 编辑器（Monaco + VS Code 式布局，多文件夹 Tab） ---

let cursorEditor = null;
let cursorPageReady = false;
let monacoLoadPromise = null;
const openFiles = new Map(); // path -> { model, dirty, language }
let openTabOrder = [];
let activeFilePath = null;
let workspaceRoot = '';
let cursorFocusedDir = '';
let expandedDirs = new Set();
let codeExplorer = null;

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
let cursorProxyConfig = {
  enabled: false,
  host: '127.0.0.1',
  port: 7890,
  gpt_only: true,
};
let cursorProxySaveTimer = null;
let cursorProxyDirty = false;
let cursorProxySaveInFlight = null;
let cursorChatNeedsNewSession = false;
let tabChatStore = new Map();
let cursorChatActiveTabPath = null;
let cursorChatRunningTabPath = null;
let cursorChatAbortController = null;
let cursorFoldersLoadLock = null;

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

function cursorModelEntryKey(entry) {
  if (!entry) return '';
  if (entry.key) return entry.key;
  const id = entry.id || '';
  const params = Array.isArray(entry.params) ? entry.params : [];
  if (!params.length) return id;
  const parts = params.map((param) => `${param.id}=${param.value}`).sort().join(',');
  return `${id}::${parts}`;
}

function normalizeCursorAvailableModels(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (typeof item === 'string') {
      const id = item.trim();
      if (!id || id === 'auto') return null;
      return { id, label: id, description: '', params: [], key: id };
    }
    if (!item || typeof item !== 'object') return null;
    const id = String(item.id || '').trim();
    if (!id || id === 'auto') return null;
    const params = Array.isArray(item.params) ? item.params : [];
    const key = String(item.key || '').trim() || cursorModelEntryKey({ id, params });
    return {
      id,
      label: String(item.label || id),
      badge: String(item.badge || ''),
      description: String(item.description || ''),
      params,
      key,
      rank: Number(item.rank) || 0,
      family: String(item.family || 'other'),
    };
  }).filter(Boolean);
}

const CURSOR_MODEL_VISIBILITY_KEY = 'cursor.model_visibility';
const CURSOR_MODEL_MENU_SCROLL_THRESHOLD = 10;
const CURSOR_MODEL_FAMILY_DEFAULT_LIMIT = 3;
const CURSOR_MODEL_FAMILY_LIMITS = {
  gpt: 2,
  flash: 3,
  composer: 3,
  claude: 3,
  gemini: 3,
  grok: 3,
  codex: 3,
  kimi: 3,
};
const CURSOR_MODEL_FAMILY_ORDER = ['gpt', 'composer', 'claude', 'gemini', 'flash', 'grok', 'codex', 'kimi', 'other'];
const CURSOR_MODEL_FAMILY_LABELS = {
  gpt: 'GPT',
  composer: 'Composer',
  claude: 'Claude',
  gemini: 'Gemini',
  flash: 'Flash',
  grok: 'Grok',
  codex: 'Codex',
  kimi: 'Kimi',
  other: 'Other',
};

let cursorModelVisibility = { mode: 'default', visibleKeys: [] };
let cursorModelsDraftKeys = new Set();

function getCursorModelFamilyLabel(family) {
  const key = `cursorChat.model.family.${family}`;
  if (typeof t === 'function') {
    const translated = t(key);
    if (translated && translated !== key) return translated;
  }
  return CURSOR_MODEL_FAMILY_LABELS[family] || family;
}

function getCursorModelFamilyLimit(family) {
  return CURSOR_MODEL_FAMILY_LIMITS[family] ?? CURSOR_MODEL_FAMILY_DEFAULT_LIMIT;
}

function computeDefaultVisibleModelKeys(models = cursorAvailableModels) {
  const byFamily = new Map();
  models.forEach((entry) => {
    const family = entry.family || 'other';
    if (!byFamily.has(family)) byFamily.set(family, []);
    byFamily.get(family).push(entry);
  });
  const keys = [];
  byFamily.forEach((items, family) => {
    const sorted = [...items].sort((a, b) => (b.rank || 0) - (a.rank || 0));
    const limit = getCursorModelFamilyLimit(family);
    sorted.slice(0, limit).forEach((item) => keys.push(item.key));
  });
  return keys;
}

function loadCursorModelVisibility() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const stored = uiGetGlobal(CURSOR_MODEL_VISIBILITY_KEY);
      if (stored && typeof stored === 'object') {
        const mode = stored.mode === 'custom' ? 'custom' : 'default';
        const visibleKeys = Array.isArray(stored.visibleKeys)
          ? stored.visibleKeys.map((k) => String(k)).filter(Boolean)
          : [];
        cursorModelVisibility = { mode, visibleKeys };
        return;
      }
    }
  } catch {
    /* ignore */
  }
  cursorModelVisibility = { mode: 'default', visibleKeys: [] };
}

function saveCursorModelVisibility() {
  const payload = {
    mode: cursorModelVisibility.mode,
    visibleKeys: [...cursorModelVisibility.visibleKeys],
  };
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(CURSOR_MODEL_VISIBILITY_KEY, payload);
  }
}

function getEffectiveVisibleModelKeys() {
  if (!cursorAvailableModels.length) return [];
  if (cursorModelVisibility.mode === 'custom' && cursorModelVisibility.visibleKeys.length) {
    const allowed = new Set(cursorAvailableModels.map((m) => m.key));
    return cursorModelVisibility.visibleKeys.filter((key) => allowed.has(key));
  }
  return computeDefaultVisibleModelKeys();
}

function getVisibleCursorModels() {
  const keys = new Set(getEffectiveVisibleModelKeys());
  return cursorAvailableModels.filter((m) => keys.has(m.key));
}

function openCursorModelsModal() {
  closeCursorChatPickers();
  loadCursorModelVisibility();
  cursorModelsDraftKeys = new Set(getEffectiveVisibleModelKeys());
  renderCursorModelsEditor();
  document.getElementById('cursor-models-modal')?.classList.remove('hidden');
}

function closeCursorModelsModal() {
  document.getElementById('cursor-models-modal')?.classList.add('hidden');
}

function renderCursorModelsEditor() {
  const list = document.getElementById('cursor-models-list');
  if (!list) return;
  const byFamily = new Map();
  cursorAvailableModels.forEach((entry) => {
    const family = entry.family || 'other';
    if (!byFamily.has(family)) byFamily.set(family, []);
    byFamily.get(family).push(entry);
  });
  const families = [...byFamily.keys()].sort((a, b) => {
    const ai = CURSOR_MODEL_FAMILY_ORDER.indexOf(a);
    const bi = CURSOR_MODEL_FAMILY_ORDER.indexOf(b);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  list.innerHTML = families.map((family) => {
    const items = [...byFamily.get(family)].sort((a, b) => (b.rank || 0) - (a.rank || 0));
    const limit = getCursorModelFamilyLimit(family);
    const rows = items.map((entry) => {
      const checked = cursorModelsDraftKeys.has(entry.key);
      const title = [entry.label || entry.id, entry.badge || ''].filter(Boolean).join(' ');
      return `<label class="cursor-models-option">
        <input type="checkbox" class="cursor-models-checkbox" data-model-key="${escapeAttr(entry.key)}" ${checked ? 'checked' : ''}>
        <span class="cursor-models-option-label">${escapeHtml(title)}</span>
      </label>`;
    }).join('');
    return `<section class="cursor-models-family">
      <div class="cursor-models-family-header">
        <span class="cursor-models-family-title">${escapeHtml(getCursorModelFamilyLabel(family))}</span>
        <span class="cursor-models-family-hint">${escapeHtml(typeof t === 'function' ? t('cursorChat.model.familyDefaultHint', { count: limit }) : `默认 ${limit}`)}</span>
      </div>
      <div class="cursor-models-family-options">${rows}</div>
    </section>`;
  }).join('');
  list.querySelectorAll('.cursor-models-checkbox').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.dataset.modelKey;
      if (!key) return;
      if (input.checked) cursorModelsDraftKeys.add(key);
      else cursorModelsDraftKeys.delete(key);
    });
  });
}

function saveCursorModelsModal() {
  let keys = [...cursorModelsDraftKeys];
  if (!keys.length) {
    cursorModelVisibility = { mode: 'default', visibleKeys: [] };
    saveCursorModelVisibility();
    sanitizeCursorChatModelSelection();
    renderCursorChatModelMenu(cursorAvailableModels);
    syncCursorChatPickerLabels();
    closeCursorModelsModal();
    return;
  }
  const defaultKeys = computeDefaultVisibleModelKeys();
  const defaultSet = new Set(defaultKeys);
  const isDefault = keys.length === defaultKeys.length && keys.every((k) => defaultSet.has(k));
  cursorModelVisibility = isDefault
    ? { mode: 'default', visibleKeys: [] }
    : { mode: 'custom', visibleKeys: keys };
  saveCursorModelVisibility();
  sanitizeCursorChatModelSelection();
  renderCursorChatModelMenu(cursorAvailableModels);
  syncCursorChatPickerLabels();
  closeCursorModelsModal();
}

function resetCursorModelsModal() {
  cursorModelsDraftKeys = new Set(computeDefaultVisibleModelKeys());
  renderCursorModelsEditor();
}

function bindCursorModelsModalEvents() {
  document.getElementById('cursor-chat-model-config-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!cursorAvailableModels.length) {
      void loadCursorChatModels().then(() => openCursorModelsModal());
      return;
    }
    openCursorModelsModal();
  });
  document.getElementById('cursor-models-save')?.addEventListener('click', saveCursorModelsModal);
  document.getElementById('cursor-models-reset')?.addEventListener('click', resetCursorModelsModal);
  document.getElementById('cursor-models-cancel')?.addEventListener('click', closeCursorModelsModal);
  document.querySelectorAll('[data-close-cursor-models-modal]').forEach((el) => {
    el.addEventListener('click', closeCursorModelsModal);
  });
}

function getCursorChatModelLabel() {
  if (cursorChatModel === 'auto') {
    return typeof t === 'function' ? t('cursorChat.model.auto') : 'Auto';
  }
  const entry = cursorAvailableModels.find((item) => item.key === cursorChatModel);
  if (entry) return [entry.label || entry.id, entry.badge || ''].filter(Boolean).join(' ');
  return cursorChatModel;
}

let cursorChatPickerOpen = null;
let cursorChatInputSavedRange = null;
let cursorChatInputDraftSaveTimer = null;
const cursorChatAttachmentBlobCache = new Map();

const CURSOR_PROMPTS_LS_KEY = 'devtools_cursor_prompts';
const CURSOR_PROMPTS_UI_KEY = 'cursor.prompts';
const DEFAULT_CURSOR_PROMPTS = [
  { id: 'batch-git-commit', label: '按功能分批次提交', text: '按照功能分批次提交git' },
];

let cursorPrompts = [...DEFAULT_CURSOR_PROMPTS];

function normalizeCursorPrompts(list) {
  if (!Array.isArray(list)) return [...DEFAULT_CURSOR_PROMPTS];
  const items = list
    .map((item, index) => {
      if (!item || typeof item !== 'object') return null;
      const text = String(item.text || '').trim();
      if (!text) return null;
      const label = String(item.label || text.slice(0, 24)).trim() || text.slice(0, 24);
      return {
        id: String(item.id || `prompt-${index}`),
        label,
        text,
      };
    })
    .filter(Boolean);
  return items.length ? items : [...DEFAULT_CURSOR_PROMPTS];
}

function loadCursorPrompts() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const stored = uiGetGlobal(CURSOR_PROMPTS_UI_KEY);
      if (stored) {
        cursorPrompts = normalizeCursorPrompts(stored);
        return;
      }
    }
    const raw = localStorage.getItem(CURSOR_PROMPTS_LS_KEY);
    if (raw) {
      cursorPrompts = normalizeCursorPrompts(JSON.parse(raw));
      return;
    }
  } catch {
    /* ignore */
  }
  cursorPrompts = [...DEFAULT_CURSOR_PROMPTS];
}

function saveCursorPrompts() {
  const payload = cursorPrompts.map(({ id, label, text }) => ({ id, label, text }));
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(CURSOR_PROMPTS_UI_KEY, payload);
  }
  localStorage.setItem(CURSOR_PROMPTS_LS_KEY, JSON.stringify(payload));
}

function syncCursorPromptPickerLabel() {
  const label = document.getElementById('cursor-chat-prompt-label');
  if (!label) return;
  const text = typeof t === 'function' ? t('cursorChat.promptPlaceholder') : '选择提示词…';
  label.textContent = text;
}

function renderCursorPromptMenu() {
  const menu = document.getElementById('cursor-chat-prompt-menu');
  if (!menu) return;
  const customLabel = typeof t === 'function' ? t('cursorChat.promptCustom') : '自定义…';
  const itemsHtml = cursorPrompts.map((p) => {
    const title = p.label || p.text;
    const desc = p.text !== title ? p.text : '';
    return `<button type="button" class="cursor-chat-picker-option cursor-chat-prompt-option" data-prompt-id="${escapeAttr(p.id)}" role="option">
      <span class="cursor-chat-picker-option-title">${escapeHtml(title)}</span>${desc ? `<span class="cursor-chat-picker-option-desc">${escapeHtml(desc)}</span>` : ''}
    </button>`;
  }).join('');
  menu.innerHTML = `${itemsHtml}<div class="cursor-chat-picker-divider" role="separator"></div>
    <button type="button" class="cursor-chat-picker-option cursor-chat-prompt-custom" data-action="custom" role="option">
      <span class="cursor-chat-picker-option-title">${escapeHtml(customLabel)}</span>
    </button>`;

  menu.querySelectorAll('.cursor-chat-prompt-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyCursorPrompt(btn.dataset.promptId || '');
      closeCursorChatPickers();
      syncCursorPromptPickerLabel();
    });
  });
  menu.querySelector('.cursor-chat-prompt-custom')?.addEventListener('click', () => {
    closeCursorChatPickers();
    openCursorPromptsModal();
  });
}

function insertCursorChatText(text) {
  const input = document.getElementById('cursor-chat-input');
  if (!input || !text) return;
  let start;
  let end;
  if (document.activeElement === input) {
    start = input.selectionStart ?? input.value.length;
    end = input.selectionEnd ?? start;
  } else if (cursorChatInputSavedRange) {
    start = cursorChatInputSavedRange.start;
    end = cursorChatInputSavedRange.end;
  } else {
    start = input.value.length;
    end = input.value.length;
  }
  cursorChatInputSavedRange = null;
  const before = input.value.slice(0, start);
  const after = input.value.slice(end);
  let prefix = '';
  let suffix = '';
  if (before && !before.endsWith(' ') && !before.endsWith('\n')) prefix = ' ';
  if (after && !after.startsWith(' ') && !after.startsWith('\n')) suffix = ' ';
  const inserted = `${prefix}${text}${suffix}`;
  input.value = before + inserted + after;
  const newPos = before.length + inserted.length;
  input.focus();
  input.setSelectionRange(newPos, newPos);
  autoResizeCursorChatInput();
  persistCursorChatInputDraft();
}

function applyCursorPrompt(id) {
  const prompt = cursorPrompts.find((p) => p.id === id);
  if (!prompt) return;
  insertCursorChatText(prompt.text);
}

let cursorPromptsDraft = [];
let cursorPromptDragId = null;

function openCursorPromptsModal() {
  loadCursorPrompts();
  cursorPromptsDraft = cursorPrompts.map((p) => ({ ...p }));
  if (!cursorPromptsDraft.length) {
    cursorPromptsDraft = DEFAULT_CURSOR_PROMPTS.map((p) => ({ ...p }));
  }
  renderCursorPromptsEditor();
  document.getElementById('cursor-prompts-modal')?.classList.remove('hidden');
}

function closeCursorPromptsModal() {
  document.getElementById('cursor-prompts-modal')?.classList.add('hidden');
  cursorPromptDragId = null;
}

function renderCursorPromptsEditor() {
  const list = document.getElementById('cursor-prompts-list');
  if (!list) return;
  const dragLabel = typeof t === 'function' ? t('cursorChat.promptsDrag') : '拖拽排序';
  const removeLabel = typeof t === 'function' ? t('cursorChat.promptsRemove') : '删除';
  const placeholder = typeof t === 'function' ? t('cursorChat.promptsInputPlaceholder') : '输入提示词内容';
  list.innerHTML = cursorPromptsDraft.map((p) => `
    <div class="cursor-prompt-row" draggable="true" data-id="${escapeAttr(p.id)}">
      <button type="button" class="cursor-prompt-drag" aria-label="${escapeAttr(dragLabel)}" tabindex="-1">⋮⋮</button>
      <input type="text" class="input cursor-prompt-input" value="${escapeAttr(p.text)}" placeholder="${escapeAttr(placeholder)}">
      <button type="button" class="cursor-prompt-remove" aria-label="${escapeAttr(removeLabel)}">×</button>
    </div>
  `).join('');
  bindCursorPromptsEditorRows(list);
}

function bindCursorPromptsEditorRows(list) {
  list.querySelectorAll('.cursor-prompt-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.cursor-prompt-row');
      const id = row?.dataset.id;
      if (!id) return;
      cursorPromptsDraft = cursorPromptsDraft.filter((p) => p.id !== id);
      renderCursorPromptsEditor();
    });
  });

  list.querySelectorAll('.cursor-prompt-row').forEach((row) => {
    row.addEventListener('dragstart', (e) => {
      if (e.target.closest('.cursor-prompt-input') || e.target.closest('.cursor-prompt-remove')) {
        e.preventDefault();
        return;
      }
      cursorPromptDragId = row.dataset.id || null;
      row.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', cursorPromptDragId || '');
      }
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      list.querySelectorAll('.cursor-prompt-row').forEach((el) => el.classList.remove('drag-over'));
      cursorPromptDragId = null;
    });
    row.addEventListener('dragover', (e) => {
      if (!cursorPromptDragId || row.dataset.id === cursorPromptDragId) return;
      e.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => {
      row.classList.remove('drag-over');
    });
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const fromId = cursorPromptDragId;
      const beforeId = row.dataset.id;
      if (!fromId || !beforeId || fromId === beforeId) return;
      cursorPromptsDraft = reorderById(cursorPromptsDraft, fromId, beforeId, (p) => p.id);
      renderCursorPromptsEditor();
    });
  });

  list.querySelectorAll('.cursor-prompt-drag').forEach((handle) => {
    handle.addEventListener('mousedown', (e) => e.stopPropagation());
  });
}

function collectCursorPromptsFromEditor() {
  const list = document.getElementById('cursor-prompts-list');
  if (!list) return [];
  return [...list.querySelectorAll('.cursor-prompt-row')].map((row, index) => {
    const text = row.querySelector('.cursor-prompt-input')?.value?.trim() || '';
    if (!text) return null;
    const id = row.dataset.id || `prompt-${index}`;
    return { id, label: text.slice(0, 24), text };
  }).filter(Boolean);
}

function saveCursorPromptsFromEditor() {
  cursorPrompts = normalizeCursorPrompts(collectCursorPromptsFromEditor());
  saveCursorPrompts();
  renderCursorPromptMenu();
  syncCursorPromptPickerLabel();
  closeCursorPromptsModal();
}

function addCursorPromptEditorRow() {
  cursorPromptsDraft.push({ id: `prompt-${Date.now()}`, label: '', text: '' });
  renderCursorPromptsEditor();
  const list = document.getElementById('cursor-prompts-list');
  const lastInput = list?.querySelector('.cursor-prompt-row:last-child .cursor-prompt-input');
  lastInput?.focus();
}

function bindCursorPromptsModalEvents() {
  document.querySelectorAll('[data-close-cursor-prompts-modal]').forEach((el) => {
    el.addEventListener('click', closeCursorPromptsModal);
  });
  document.getElementById('cursor-prompts-add-row')?.addEventListener('click', addCursorPromptEditorRow);
  document.getElementById('cursor-prompts-save')?.addEventListener('click', saveCursorPromptsFromEditor);
  document.getElementById('cursor-prompts-cancel')?.addEventListener('click', closeCursorPromptsModal);
}

function bindCursorPromptPickerEvents() {
  document.getElementById('cursor-chat-prompt-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCursorChatPicker('prompt');
  });
}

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

function clearAllOpenFiles(options = {}) {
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
  if (!options.skipPersist) saveCursorEditorTabsState();
}

function cursorPathUnderRoot(filePath, root) {
  if (!filePath || !root) return false;
  const norm = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const fileNorm = norm(filePath);
  const rootNorm = norm(root);
  return fileNorm === rootNorm || fileNorm.startsWith(`${rootNorm}/`);
}

function cursorEditorTabsStateKey(folderId = activeCursorFolderId) {
  return `cursor.editor_tabs.${folderId || 'none'}`;
}

function saveCursorEditorTabsState(folderId = activeCursorFolderId) {
  if (!folderId || typeof uiSetProjectScoped !== 'function') return;
  const tabs = openTabOrder.filter((p) => openFiles.has(p));
  const bar = document.getElementById('cursor-editor-tabs');
  uiSetProjectScoped(cursorEditorTabsStateKey(folderId), {
    tabs,
    activePath: activeFilePath && tabs.includes(activeFilePath) ? activeFilePath : (tabs[tabs.length - 1] || null),
    tabStripScrollLeft: bar?.scrollLeft || 0,
  });
}

function loadCursorEditorTabsState(folderId = activeCursorFolderId) {
  if (!folderId || typeof uiGetProjectScoped !== 'function') {
    return { tabs: [], activePath: null, tabStripScrollLeft: 0 };
  }
  const blob = uiGetProjectScoped(cursorEditorTabsStateKey(folderId));
  if (!blob || !Array.isArray(blob.tabs)) {
    return { tabs: [], activePath: null, tabStripScrollLeft: 0 };
  }
  return {
    tabs: blob.tabs.filter((p) => typeof p === 'string' && p),
    activePath: typeof blob.activePath === 'string' ? blob.activePath : null,
    tabStripScrollLeft: Number.isFinite(blob.tabStripScrollLeft) ? blob.tabStripScrollLeft : 0,
  };
}

async function restoreCursorEditorTabs() {
  clearAllOpenFiles({ skipPersist: true });
  const { tabs, activePath, tabStripScrollLeft } = loadCursorEditorTabsState(activeCursorFolderId);
  const root = workspaceRoot;
  if (root && tabs.length) {
    for (const path of tabs) {
      if (!cursorPathUnderRoot(path, root)) continue;
      await openCursorFile(path, null, { silent: true, skipPersist: true });
    }
    if (activePath && openFiles.has(activePath)) {
      await openCursorFile(activePath, null, { silent: true, skipPersist: true });
    } else if (openTabOrder.length) {
      await openCursorFile(openTabOrder[openTabOrder.length - 1], null, { silent: true, skipPersist: true });
    }
  }
  saveCursorEditorTabsState();
  if (tabStripScrollLeft > 0) {
    requestAnimationFrame(() => {
      const bar = document.getElementById('cursor-editor-tabs');
      if (bar) bar.scrollLeft = tabStripScrollLeft;
    });
  }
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

function readWallpaperSurfaceColor(cssVar, fallback, property = 'background') {
  if (typeof resolveWallpaperCssColor === 'function') {
    return resolveWallpaperCssColor(cssVar, fallback, property);
  }
  const el = typeof getWallpaperSurfaceStyleEl === 'function'
    ? getWallpaperSurfaceStyleEl()
    : document.documentElement;
  const v = getComputedStyle(el).getPropertyValue(cssVar).trim();
  return v || fallback;
}

function parseComputedColorString(colorStr) {
  const s = (colorStr || '').trim();
  let m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (m) {
    return { r: +m[1], g: +m[2], b: +m[3], a: m[4] != null ? +m[4] : 1 };
  }
  m = s.match(/^color\s*\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/i);
  if (m) {
    return {
      r: Math.round(+m[1] * 255),
      g: Math.round(+m[2] * 255),
      b: Math.round(+m[3] * 255),
      a: m[4] != null ? +m[4] : 1,
    };
  }
  return null;
}

function rgbToMonacoHex(r, g, b) {
  const hex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `${hex(r)}${hex(g)}${hex(b)}`;
}

function probeComputedCssColor(cssColor, property = 'color') {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:fixed;left:-9999px;visibility:hidden;pointer-events:none';
  if (property === 'background') probe.style.backgroundColor = cssColor;
  else probe.style.color = cssColor;
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const computed = property === 'background' ? style.backgroundColor : style.color;
  document.body.removeChild(probe);
  return computed;
}

function resolveCssColorRgb(cssColor, property = 'color') {
  if (!cssColor) return null;
  const parsed = parseComputedColorString(cssColor);
  if (parsed) return parsed;
  return parseComputedColorString(probeComputedCssColor(cssColor, property));
}

/** Monaco 仅接受不透明 #RRGGBB / RRGGBB，需解析 color(srgb … / α) 并叠到底色上 */
function cssColorToMonacoHex(cssColor, options = {}) {
  const { property = 'color', backdrop = null } = options;
  const fg = resolveCssColorRgb(cssColor, property);
  if (!fg) return property === 'background' ? '1e1e1e' : 'd4d4d4';
  let { r, g, b, a } = fg;
  if (a < 0.999 && backdrop) {
    const bg = resolveCssColorRgb(backdrop, 'background') || resolveCssColorRgb(backdrop, 'color');
    if (bg) {
      r = Math.round(bg.r * (1 - a) + r * a);
      g = Math.round(bg.g * (1 - a) + g * a);
      b = Math.round(bg.b * (1 - a) + b * a);
    }
  }
  return rgbToMonacoHex(r, g, b);
}

function cssColorToMonacoHash(cssColor, options = {}) {
  return `#${cssColorToMonacoHex(cssColor, options)}`;
}

function isWallpaperTextLegibilityActive() {
  return document.querySelector('.app-root')?.classList.contains('wp-text-legibility');
}

function getWallpaperMonacoTokenRules(isLight, editorBgHash) {
  const fg = cssColorToMonacoHex(
    readWallpaperSurfaceColor('--text-primary', '#d4d4d4', 'color'),
    { property: 'color', backdrop: editorBgHash },
  );
  const muted = cssColorToMonacoHex(
    readWallpaperSurfaceColor('--text-muted', '#858585', 'color'),
    { property: 'color', backdrop: editorBgHash },
  );
  const secondary = cssColorToMonacoHex(
    readWallpaperSurfaceColor('--text-secondary', '#cccccc', 'color'),
    { property: 'color', backdrop: editorBgHash },
  );
  if (isLight) {
    return [
      { token: '', foreground: fg },
      { token: 'comment', foreground: muted },
      { token: 'keyword', foreground: '0000ff' },
      { token: 'string', foreground: 'a31515' },
      { token: 'number', foreground: '098658' },
      { token: 'type', foreground: '267f99' },
      { token: 'function', foreground: '795e26' },
      { token: 'variable', foreground: fg },
      { token: 'identifier', foreground: fg },
    ];
  }
  return [
    { token: '', foreground: fg },
    { token: 'comment', foreground: muted },
    { token: 'keyword', foreground: '569cd6' },
    { token: 'string', foreground: 'ce9178' },
    { token: 'number', foreground: 'b5cea8' },
    { token: 'type', foreground: '4ec9b0' },
    { token: 'function', foreground: 'dcdcaa' },
    { token: 'variable', foreground: '9cdcfe' },
    { token: 'identifier', foreground: secondary },
  ];
}

function getMonacoTheme() {
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  if (theme === 'contrast') return 'devtools-hc-black';
  if (LIGHT_EDITOR_THEMES.has(theme)) return 'devtools-vs';
  return 'devtools-vs-dark';
}

function isWallpaperActive() {
  return document.querySelector('.app-root')?.classList.contains('has-wallpaper');
}

function syncMonacoEditorThemes() {
  if (!window.monaco) return;
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  const isLight = LIGHT_EDITOR_THEMES.has(theme);
  const legibility = isWallpaperTextLegibilityActive();
  const wallpaper = isWallpaperActive();
  const editorBgRaw = readWallpaperSurfaceColor('--surface-base', '#1e1e1e', 'background');
  const editorBgSolid = cssColorToMonacoHash(editorBgRaw, { property: 'background', backdrop: '#181a1f' });
  const editorBg = wallpaper ? '#00000000' : editorBgSolid;
  const lineHl = cssColorToMonacoHash(
    readWallpaperSurfaceColor('--bg-hover', '#2a2d2e', 'background'),
    { property: 'background', backdrop: wallpaper ? editorBgRaw : editorBgSolid },
  );
  const fg = cssColorToMonacoHash(
    readWallpaperSurfaceColor('--text-primary', '#d4d4d4', 'color'),
    { property: 'color', backdrop: editorBgSolid },
  );
  const fgMuted = cssColorToMonacoHash(
    readWallpaperSurfaceColor('--text-muted', '#858585', 'color'),
    { property: 'color', backdrop: editorBgSolid },
  );
  const tokenRules = legibility ? getWallpaperMonacoTokenRules(isLight, editorBgSolid) : [];
  const sharedColors = {
    'editor.background': editorBg,
    'editorGutter.background': editorBg,
    'editor.lineHighlightBackground': lineHl,
    'minimap.background': editorBg,
    'editor.foreground': fg,
    'editorLineNumber.foreground': fgMuted,
    'editorLineNumber.activeForeground': fg,
  };
  monaco.editor.defineTheme('devtools-vs-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: tokenRules,
    colors: sharedColors,
  });
  monaco.editor.defineTheme('devtools-vs', {
    base: 'vs',
    inherit: true,
    rules: tokenRules,
    colors: sharedColors,
  });
  monaco.editor.defineTheme('devtools-hc-black', {
    base: 'hc-black',
    inherit: true,
    rules: tokenRules,
    colors: sharedColors,
  });
  monaco.editor.setTheme(getMonacoTheme());
}

function getCursorEditorFontFamily() {
  if (typeof getUiMonoFontFamily === 'function') {
    return getUiMonoFontFamily();
  }
  return 'Consolas, monospace';
}

function syncCursorEditorTheme() {
  syncMonacoEditorThemes();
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
  initCodeExplorer();
  await refreshCursorAccount();
  await loadCursorFolders({ force: false });
  refreshCodeGitStatus();
}

function initCodeExplorer() {
  if (codeExplorer) return codeExplorer;
  const mount = document.querySelector('#page-code .code-explorer-sidebar');
  if (!mount || typeof createWorkspaceExplorer !== 'function') return null;
  codeExplorer = createWorkspaceExplorer(mount, {
    showRootEntry: false,
    enableFileDrag: true,
    getWorkspaceRoot: () => workspaceRoot,
    expandedDirs,
    saveExpandedDirs,
    getFocusedDir: () => cursorFocusedDir,
    setFocusedDir: (p) => { cursorFocusedDir = p; },
    onOpenFile: (path, reveal) => openCursorFile(path, reveal),
    onRefreshEditorFile: async (path) => {
      if (!path || !openFiles.has(path)) return;
      try {
        const data = await api(`/files/text?path=${encodeURIComponent(path)}`);
        const entry = openFiles.get(path);
        if (!entry?.model) return;
        entry.model.setValue(data.content || '');
        entry.dirty = false;
        renderCursorTabs();
      } catch { /* stale buffer */ }
    },
    workspaceChangedEvent: 'code-workspace-changed',
  });
  return codeExplorer;
}

async function loadCursorFolders(options = {}) {
  const { force = false } = options;
  if (cursorFoldersLoadLock) return cursorFoldersLoadLock;
  cursorFoldersLoadLock = loadCursorFoldersInner(force).finally(() => {
    cursorFoldersLoadLock = null;
  });
  return cursorFoldersLoadLock;
}

async function loadCursorFoldersInner(force = false) {
  await projectsReady;
  saveCurrentFolderChatBeforeSwitch();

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

  const sameProject = cursorProjectId === active.id;
  if (!force && sameProject && cursorFolders.length > 0 && activeCursorFolderId) {
    try {
      cursorFolders = await api(`/projects/${active.id}/cursor/folders`);
      if (typeof sortByStoredTabOrder === 'function') {
        cursorFolders = sortByStoredTabOrder(cursorFolders, 'cursor.folder_tab_order', (f) => f.id);
      }
      const activeFolder = cursorFolders.find((f) => f.id === activeCursorFolderId);
      if (!activeFolder || activeFolder.missing) {
        activeCursorFolderId = pickDefaultCursorFolderId();
        saveActiveCursorFolderId();
        await applyActiveCursorFolder();
      } else {
        renderCursorFolderTabs();
        updateCursorShellState();
        layoutCursorEditor();
        if (isCursorChatOpen()) activateTabChatContext(null);
      }
    } catch (e) {
      renderCursorFolderTabs();
      updateCursorShellState();
      layoutCursorEditor();
    }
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
    document.dispatchEvent(new CustomEvent('code-workspace-changed', { detail: { root: '' } }));
    codeExplorer?.clearFileSearch();
    clearAllOpenFiles();
    tabChatStore = new Map();
    cursorChatActiveTabPath = null;
    cursorChatMessages = [];
    cursorChatRunningTabPath = null;
    codeExplorer?.showError('');
    if (codeExplorer?.els?.fileTree) codeExplorer.els.fileTree.innerHTML = '';
    if (typeof syncCodeTerminalCwd === 'function') syncCodeTerminalCwd('');
    renderCursorChatMessages();
    renderCursorChatQueue();
    updateCursorChatTabTitle();
    updateCursorChatConnectUI();
    return;
  }

  workspaceRoot = folder.path;
  cursorFocusedDir = workspaceRoot;
  document.dispatchEvent(new CustomEvent('code-workspace-changed', { detail: { root: workspaceRoot } }));
  setCursorEmptyMessage('');
  loadExpandedDirs();
  loadTabChatStoreForFolder();
  // 已加载新文件夹的 tabChatStore；若仍保留旧的 cursorChatActiveTabPath，
  // persistCurrentTabChatToStore 会把上一份聊天写进新 store。
  cursorChatActiveTabPath = null;
  activateTabChatContext(null);

  try {
    await loadMonaco();
    if (!cursorEditor) {
      createCursorEditor();
    }
    syncCursorEditorTheme();
    syncCursorEditorFontSize();
    await refreshCursorFileTree();
    await restoreCursorEditorTabs();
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

  if (typeof bindTabStripScrollPersist === 'function') {
    bindTabStripScrollPersist(container, 'scroll.cursor_folder_tabs');
  } else if (typeof restoreTabStripScroll === 'function') {
    restoreTabStripScroll(container);
  }

  updateCursorShellState();
}

async function switchCursorFolder(folderId) {
  if (folderId === activeCursorFolderId) return;
  saveCurrentFolderChatBeforeSwitch();
  saveCursorEditorTabsState(activeCursorFolderId);
  activeCursorFolderId = folderId;
  saveActiveCursorFolderId();
  renderCursorFolderTabs();
  await applyActiveCursorFolder();
  if (typeof syncCodeTerminalCwd === 'function') {
    syncCodeTerminalCwd(workspaceRoot);
  }
  if (isCursorChatOpen()) {
    updateCursorChatTabTitle();
    updateCursorChatThinkingUI();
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
    saveCurrentFolderChatBeforeSwitch();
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
    if (codeExplorer?.els?.fileTree) codeExplorer.els.fileTree.innerHTML = '';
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
    if (typeof placeNewTabAtEnd === 'function') {
      cursorFolders = placeNewTabAtEnd(cursorFolders, folder.id, 'cursor.folder_tab_order', (f) => f.id);
    } else if (typeof sortByStoredTabOrder === 'function') {
      cursorFolders = sortByStoredTabOrder(cursorFolders, 'cursor.folder_tab_order', (f) => f.id);
    }
    saveCurrentFolderChatBeforeSwitch();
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

  syncMonacoEditorThemes();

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

function normalizeChatTabPath(_path) {
  // Chat history belongs to the active Code folder subtab, not editor file tabs.
  return CURSOR_CHAT_WORKSPACE_TAB;
}

function getActiveChatTabPath() {
  return cursorChatActiveTabPath ?? CURSOR_CHAT_WORKSPACE_TAB;
}

function defaultTabChatState() {
  return { messages: [], needsNewSession: false, queue: [], typing: false, inputDraft: '', attachments: [] };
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
  const key = getActiveChatTabPath();
  const state = getTabChatState(key);
  state.messages = cursorChatMessages;
  state.needsNewSession = cursorChatNeedsNewSession;
  const input = document.getElementById('cursor-chat-input');
  state.inputDraft = input?.value || '';
  state.attachments = getCursorChatAttachments();
  if (cursorChatActiveTabPath === null) {
    cursorChatActiveTabPath = key;
  }
}

function chatBlobHasData(blob) {
  if (!blob || typeof blob !== 'object') return false;
  return Object.values(blob).some((data) => {
    if (!data || typeof data !== 'object') return false;
    if (Array.isArray(data.messages) && data.messages.length > 0) return true;
    return typeof data.inputDraft === 'string' && data.inputDraft.length > 0;
  });
}

function chatBlobMessageCount(blob) {
  if (!blob || typeof blob !== 'object') return 0;
  return Object.values(blob).reduce((sum, data) => {
    if (!data || !Array.isArray(data.messages)) return sum;
    return sum + data.messages.length;
  }, 0);
}

function mergeTabChatBlobs(a, b) {
  if (!chatBlobHasData(a)) return chatBlobHasData(b) ? { ...b } : null;
  if (!chatBlobHasData(b)) return { ...a };
  const merged = { ...a };
  Object.entries(b).forEach(([path, data]) => {
    const existing = merged[path];
    if (!existing) {
      merged[path] = data;
      return;
    }
    const aCount = Array.isArray(existing.messages) ? existing.messages.length : 0;
    const bCount = Array.isArray(data?.messages) ? data.messages.length : 0;
    if (bCount > aCount) {
      merged[path] = data;
    } else if (bCount === aCount) {
      const aDraft = String(existing.inputDraft || '').length;
      const bDraft = String(data?.inputDraft || '').length;
      if (bDraft > aDraft) merged[path] = data;
    }
  });
  return merged;
}

function legacyChatMessagesFromDisk(pid) {
  try {
    const legacyRaw = localStorage.getItem(`${CURSOR_CHAT_HISTORY_PREFIX}${pid || 'global'}`);
    if (legacyRaw) {
      const legacyMessages = JSON.parse(legacyRaw);
      if (Array.isArray(legacyMessages) && legacyMessages.length) return legacyMessages;
    }
  } catch { /* ignore */ }
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded() && pid) {
    const fromUi = uiGetProject(pid, 'cursor.chat_history');
    if (Array.isArray(fromUi) && fromUi.length) return fromUi;
  }
  return null;
}

function readTabChatBlobFromDisk() {
  const pid = cursorProjectId || getActiveProjectId() || 'global';
  const uiPid = cursorProjectId || getActiveProjectId() || '';
  let uiBlob = null;
  let lsBlob = null;

  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded() && uiPid) {
    uiBlob = uiGetProject(uiPid, `cursor.tab_chats.${activeCursorFolderId || 'none'}`);
    if (!chatBlobHasData(uiBlob)) uiBlob = null;
  }

  try {
    const raw = localStorage.getItem(tabChatStoreDiskKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (chatBlobHasData(parsed)) lsBlob = parsed;
    }
  } catch { /* ignore */ }

  if (uiBlob && lsBlob) {
    return normalizeFolderChatBlob(mergeTabChatBlobs(lsBlob, uiBlob));
  }
  return normalizeFolderChatBlob(uiBlob || lsBlob || null);
}

function applyTabChatBlob(blob) {
  const normalized = normalizeFolderChatBlob(blob);
  if (!normalized || !chatBlobHasData(normalized)) return false;
  tabChatStore = new Map();
  const data = normalized[CURSOR_CHAT_WORKSPACE_TAB];
  tabChatStore.set(CURSOR_CHAT_WORKSPACE_TAB, {
    messages: Array.isArray(data?.messages) ? data.messages : [],
    needsNewSession: Boolean(data?.needsNewSession),
    queue: [],
    typing: false,
    inputDraft: typeof data?.inputDraft === 'string' ? data.inputDraft : '',
    attachments: Array.isArray(data?.attachments) ? data.attachments.filter(isValidCursorChatAttachment) : [],
  });
  return true;
}

function normalizeFolderChatBlob(blob) {
  if (!blob || typeof blob !== 'object') return null;
  const entries = Object.entries(blob).filter(([, data]) => data && typeof data === 'object');
  if (!entries.length) return null;

  let bestData = blob[CURSOR_CHAT_WORKSPACE_TAB];
  let bestCount = Array.isArray(bestData?.messages) ? bestData.messages.length : 0;

  for (const [, data] of entries) {
    const count = Array.isArray(data.messages) ? data.messages.length : 0;
    if (count > bestCount) {
      bestCount = count;
      bestData = data;
    }
  }

  if (!bestData) {
    for (const [, data] of entries) {
      const draft = typeof data.inputDraft === 'string' ? data.inputDraft.trim() : '';
      const att = Array.isArray(data.attachments) ? data.attachments.length : 0;
      if (draft || att) {
        bestData = data;
        break;
      }
    }
  }

  if (!bestData) return null;

  return {
    [CURSOR_CHAT_WORKSPACE_TAB]: {
      messages: Array.isArray(bestData.messages) ? bestData.messages : [],
      needsNewSession: Boolean(bestData.needsNewSession),
      inputDraft: typeof bestData.inputDraft === 'string' ? bestData.inputDraft : '',
      attachments: Array.isArray(bestData.attachments)
        ? bestData.attachments.filter(isValidCursorChatAttachment)
        : [],
    },
  };
}

function ensureCursorChatPersistenceContext() {
  if (!cursorProjectId && typeof getActiveProjectId === 'function') {
    const pid = getActiveProjectId();
    if (pid) cursorProjectId = pid;
  }
  if (activeCursorFolderId == null && typeof loadStoredActiveCursorFolderId === 'function') {
    const stored = loadStoredActiveCursorFolderId();
    if (stored) activeCursorFolderId = stored;
  }
}

function loadTabChatStoreForFolder() {
  tabChatStore = new Map();
  try {
    if (applyTabChatBlob(readTabChatBlobFromDisk())) return;

    const pid = cursorProjectId || getActiveProjectId() || 'global';
    const legacyMessages = legacyChatMessagesFromDisk(pid);
    if (legacyMessages) {
      tabChatStore.set(CURSOR_CHAT_WORKSPACE_TAB, {
        messages: legacyMessages,
        needsNewSession: false,
        queue: [],
        typing: false,
        inputDraft: '',
        attachments: [],
      });
    }
  } catch {
    tabChatStore = new Map();
  }
}

function saveTabChatStoreForFolder() {
  persistCurrentTabChatToStore();
  const state = getTabChatState(CURSOR_CHAT_WORKSPACE_TAB);
  const blob = {
    [CURSOR_CHAT_WORKSPACE_TAB]: {
      messages: state.messages.slice(-80),
      needsNewSession: state.needsNewSession,
      inputDraft: state.inputDraft || '',
      attachments: Array.isArray(state.attachments) ? state.attachments : [],
    },
  };
  const pid = cursorProjectId || getActiveProjectId() || '';
  if (typeof uiSetProject === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded() && pid) {
    uiSetProject(pid, `cursor.tab_chats.${activeCursorFolderId || 'none'}`, blob);
  }
  localStorage.setItem(tabChatStoreDiskKey(), JSON.stringify(blob));
}

function saveCurrentFolderChatBeforeSwitch() {
  ensureCursorChatPersistenceContext();
  if (!cursorProjectId && typeof getActiveProjectId === 'function') {
    cursorProjectId = getActiveProjectId() || null;
  }
  if (!cursorProjectId) return;
  saveTabChatStoreForFolder();
}

function saveCodePageChatState() {
  ensureCursorChatPersistenceContext();
  if (!cursorProjectId && typeof getActiveProjectId === 'function') {
    cursorProjectId = getActiveProjectId() || null;
  }
  if (!cursorProjectId) return;
  persistCurrentTabChatToStore();
  saveTabChatStoreForFolder();
  if (typeof persistUiStateNow === 'function') {
    persistUiStateNow();
  }
}

function activateTabChatContext(path) {
  if (cursorChatActiveTabPath !== null) {
    persistCurrentTabChatToStore();
  }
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
  updateCursorChatThinkingUI();
  updateCursorChatChanges();
  syncCursorChatInputFromState(state.inputDraft || '');
  renderCursorChatAttachments();
  if (!cursorChatRunningTabPath && state.queue.length) {
    drainCursorChatQueue(key);
  }
  if (!document.getElementById('cursor-context-usage-modal')?.classList.contains('hidden')) {
    loadCursorContextUsage();
  } else {
    scheduleCursorContextRingRefresh();
  }
}

function updateCursorChatTabTitle() {
  const el = document.getElementById('cursor-chat-title');
  if (!el) return;
  const project = typeof getActiveProject === 'function' ? getActiveProject() : null;
  const projectName = project?.name?.trim();
  el.textContent = projectName ? `Cursor · ${projectName}` : 'Cursor';
}

function getCursorChatRunningUserMessage(tabPath = getActiveChatTabPath()) {
  const key = normalizeChatTabPath(tabPath);
  if (cursorChatRunningTabPath !== key) return null;
  const state = getTabChatState(tabPath);
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const msg = state.messages[i];
    if (msg?.role === 'user' && String(msg.content || '').trim()) {
      return String(msg.content).trim();
    }
  }
  return null;
}

function renderCursorChatQueue() {
  const wrap = document.getElementById('cursor-chat-queue');
  const list = document.getElementById('cursor-chat-queue-list');
  if (!wrap || !list) return;
  const tabPath = getActiveChatTabPath();
  const state = getTabChatState(tabPath);
  const queue = state.queue;
  const runningText = getCursorChatRunningUserMessage(tabPath);
  const items = [];
  if (runningText) items.push({ type: 'running', text: runningText });
  queue.forEach((text, index) => {
    items.push({ type: 'queued', text, index });
  });

  if (!items.length) {
    wrap.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  wrap.classList.remove('hidden');
  const runningLabel = typeof t === 'function' ? t('cursorChat.queueRunning') : '执行中';
  const removeLabel = typeof t === 'function' ? t('cursorChat.queueRemove') : '移除';
  const stopLabel = typeof t === 'function' ? t('cursorChat.queueStop') : '停止';
  list.innerHTML = items.map((item, orderIndex) => {
    if (item.type === 'running') {
      return `<li class="cursor-chat-queue-item is-running">
        <span class="cursor-chat-queue-index is-running">${orderIndex + 1}</span>
        <span class="cursor-chat-queue-text">${escapeHtml(item.text)}</span>
        <span class="cursor-chat-queue-status">${escapeHtml(runningLabel)}</span>
        <button type="button" class="cursor-chat-queue-remove btn-icon btn-icon-sm" data-action="cancel-running" title="${escapeAttr(stopLabel)}" aria-label="${escapeAttr(stopLabel)}">×</button>
      </li>`;
    }
    return `<li class="cursor-chat-queue-item">
      <span class="cursor-chat-queue-index">${orderIndex + 1}</span>
      <span class="cursor-chat-queue-text">${escapeHtml(item.text)}</span>
      <button type="button" class="cursor-chat-queue-remove btn-icon btn-icon-sm" data-index="${item.index}" title="${escapeAttr(removeLabel)}" aria-label="${escapeAttr(removeLabel)}">×</button>
    </li>`;
  }).join('');

  list.querySelectorAll('.cursor-chat-queue-remove').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.action === 'cancel-running') {
        cancelCursorChatRunning();
        return;
      }
      const idx = parseInt(btn.dataset.index, 10);
      if (Number.isFinite(idx) && idx >= 0 && idx < state.queue.length) {
        state.queue.splice(idx, 1);
        renderCursorChatQueue();
        saveTabChatStoreForFolder();
      }
    });
  });
}

async function cancelCursorChatRunning() {
  if (!cursorChatRunningTabPath) return;
  try {
    await api('/cursor/chat/cancel', { method: 'POST' });
  } catch (_) {}
  if (cursorChatAbortController) {
    cursorChatAbortController.abort();
  }
}

function isCursorChatBusy(tabPath = getActiveChatTabPath()) {
  const key = normalizeChatTabPath(tabPath);
  if (cursorChatRunningTabPath === key) return true;
  return Boolean(getTabChatState(tabPath).typing);
}

function cursorChatThinkingLabel(generating = false) {
  const key = generating ? 'cursorChat.generating' : 'cursorChat.thinking';
  return typeof t === 'function' ? t(key) : (generating ? '生成回复中' : '正在思考');
}

function cursorChatInlineThinkingHtml(standalone = false) {
  const cls = standalone
    ? 'cursor-chat-thinking-inline is-standalone'
    : 'cursor-chat-thinking-inline';
  return `<span class="${cls}" aria-hidden="true"><span class="cursor-chat-thinking-indicator-dots"><span></span><span></span><span></span></span></span>`;
}

function renderCursorChatMarkdown(text) {
  if (!text) return '';
  if (typeof renderMarkdown === 'function') {
    return `<div class="markdown-body cursor-chat-markdown">${renderMarkdown(text)}</div>`;
  }
  return escapeHtml(text);
}

function buildAssistantBubbleInner(content, isGenerating = false) {
  let inner = content ? renderCursorChatMarkdown(content) : '';
  if (isGenerating) inner += cursorChatInlineThinkingHtml();
  return inner;
}

function buildUserBubbleInner(content) {
  if (!content) return '';
  return `<div class="cursor-chat-user-text">${escapeHtml(content)}</div>`;
}

const CURSOR_CHAT_SCROLL_BOTTOM_THRESHOLD = 48;

function getCursorChatMessagesEl() {
  return document.getElementById('cursor-chat-messages');
}

function isCursorChatScrolledToBottom(container) {
  if (!container) return true;
  const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
  return distance <= CURSOR_CHAT_SCROLL_BOTTOM_THRESHOLD;
}

function scrollCursorChatToBottom(container, force = false) {
  const el = container || getCursorChatMessagesEl();
  if (!el) return;
  if (force || isCursorChatScrolledToBottom(el)) {
    el.scrollTop = el.scrollHeight;
  }
}

function bindCursorChatMessageInteractions(container) {
  if (!container || container.dataset.chatMsgBound === '1') return;
  container.dataset.chatMsgBound = '1';
  container.addEventListener('click', (e) => {
    const bubble = e.target.closest('.cursor-chat-message.user .cursor-chat-bubble');
    if (!bubble || !container.contains(bubble)) return;
    bubble.classList.toggle('is-expanded');
  });
}

function updateCursorChatThinkingUI() {
  const panel = document.getElementById('cursor-chat-panel');
  const status = document.getElementById('cursor-chat-thinking-status');
  const toolbarChatBtn = document.getElementById('cursor-chat-toolbar-toggle');
  const activityChatBtn = document.getElementById('cursor-activity-chat');
  const busy = cursorChatTyping;
  const state = getTabChatState(getActiveChatTabPath());
  const last = state.messages[state.messages.length - 1];
  const generating = busy && Boolean(last?.role === 'assistant' && last.content);

  if (panel) panel.classList.toggle('is-thinking', busy);
  if (status) {
    status.classList.add('hidden');
    status.setAttribute('aria-label', cursorChatThinkingLabel(generating));
  }
  if (toolbarChatBtn) toolbarChatBtn.classList.toggle('is-busy', busy);
  if (activityChatBtn) activityChatBtn.classList.toggle('is-busy', busy);
  renderCursorChatQueue();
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
  activateTabChatContext(null);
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
  loadCursorPrompts();
  loadCursorModelVisibility();
  renderCursorPromptMenu();
  syncCursorPromptPickerLabel();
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
    modelLabel.textContent = getCursorChatModelLabel();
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
  const menus = {
    mode: ['cursor-chat-mode-menu', 'cursor-chat-mode-btn'],
    model: ['cursor-chat-model-menu', 'cursor-chat-model-btn'],
    prompt: ['cursor-chat-prompt-menu', 'cursor-chat-prompt-btn'],
  };
  const pair = menus[kind];
  if (!pair) return;
  const [menuId, btnId] = pair;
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
    const state = getTabChatState(getActiveChatTabPath());
    state.needsNewSession = true;
  }
  if (persist) persistCursorChatPreferences({ mode: cursorChatMode });
  scheduleCursorContextRingRefresh();
}

function setCursorChatModel(model, { persist = true } = {}) {
  const next = (model || 'auto').trim() || 'auto';
  if (next === cursorChatModel) return;
  cursorChatModel = next;
  localStorage.setItem(CURSOR_CHAT_MODEL_KEY, cursorChatModel);
  syncCursorChatPickerLabels();
  if (persist) persistCursorChatPreferences({ model: cursorChatModel });
  scheduleCursorContextRingRefresh();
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

function sanitizeCursorChatModelSelection() {
  if (cursorChatModel === 'auto') return;
  if (!cursorAvailableModels.length) return;
  const visibleKeys = getEffectiveVisibleModelKeys();
  if (!visibleKeys.includes(cursorChatModel)) {
    setCursorChatModel('auto', { persist: true });
  }
}

function renderCursorChatModelMenu(models = []) {
  const menu = document.getElementById('cursor-chat-model-menu');
  const scroll = document.getElementById('cursor-chat-model-menu-scroll');
  if (!menu || !scroll) return;

  const autoTitle = typeof t === 'function' ? t('cursorChat.model.auto') : 'Auto';
  const autoDesc = typeof t === 'function' ? t('cursorChat.model.autoDesc') : 'Pick model automatically';
  const visibleModels = getVisibleCursorModels();
  const items = [
    `<button type="button" class="cursor-chat-picker-option${cursorChatModel === 'auto' ? ' active' : ''}" data-model="auto" role="option">
      <span class="cursor-chat-picker-option-title">${escapeHtml(autoTitle)}</span>
      <span class="cursor-chat-picker-option-desc">${escapeHtml(autoDesc)}</span>
    </button>`,
  ];

  visibleModels.forEach((entry) => {
    const modelKey = entry.key || cursorModelEntryKey(entry);
    if (!modelKey || modelKey === 'auto') return;
    const active = cursorChatModel === modelKey;
    const title = entry.label || entry.id || modelKey;
    const badge = entry.badge || '';
    const desc = entry.description || '';
    items.push(`
      <button type="button" class="cursor-chat-picker-option${active ? ' active' : ''}" data-model="${escapeAttr(modelKey)}" role="option">
        <span class="cursor-chat-picker-option-row">
          <span class="cursor-chat-picker-option-title">${escapeHtml(title)}</span>
          ${badge ? `<span class="cursor-chat-picker-option-badge">${escapeHtml(badge)}</span>` : ''}
        </span>
        ${desc ? `<span class="cursor-chat-picker-option-desc">${escapeHtml(desc)}</span>` : ''}
      </button>`);
  });

  scroll.innerHTML = items.join('');
  menu.classList.toggle('is-scrollable', visibleModels.length > CURSOR_MODEL_MENU_SCROLL_THRESHOLD);
  scroll.querySelectorAll('.cursor-chat-picker-option').forEach((btn) => {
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
    cursorAvailableModels = normalizeCursorAvailableModels(data.models);
    loadCursorModelVisibility();
    sanitizeCursorChatModelSelection();
    renderCursorChatModelMenu(cursorAvailableModels);
    syncCursorChatPickerLabels();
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
    loadCursorChatModels();
    openCursorChatPicker('model');
  });

  bindCursorPromptPickerEvents();
  bindCursorModelsModalEvents();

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
    renderCursorPromptMenu();
    syncCursorPromptPickerLabel();
    updateCursorChatChanges();
    updateCursorChatThinkingUI();
    if (cursorChatTyping) renderCursorChatMessages();
  });
}

function updateCursorChatContext() {
  updateCursorChatTabTitle();
  updateCursorChatChanges();
  const modalOpen = !document.getElementById('cursor-context-usage-modal')?.classList.contains('hidden');
  if (modalOpen) {
    loadCursorContextUsage();
  } else {
    scheduleCursorContextRingRefresh();
  }
}

function autoResizeCursorChatInput() {
  const input = document.getElementById('cursor-chat-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}

function syncCursorChatInputFromState(draft) {
  const input = document.getElementById('cursor-chat-input');
  if (!input) return;
  input.value = draft || '';
  autoResizeCursorChatInput();
}

function persistCursorChatInputDraft(immediate = false) {
  const state = getTabChatState(getActiveChatTabPath());
  const input = document.getElementById('cursor-chat-input');
  state.inputDraft = input?.value || '';
  clearTimeout(cursorChatInputDraftSaveTimer);
  if (immediate) {
    saveTabChatStoreForFolder();
    return;
  }
  cursorChatInputDraftSaveTimer = setTimeout(() => {
    saveTabChatStoreForFolder();
  }, 300);
}

function clearCursorChatInputDraft() {
  const state = getTabChatState(getActiveChatTabPath());
  state.inputDraft = '';
  persistCursorChatInputDraft(true);
}

function syncCursorProxyUI() {
  const enabledEl = document.getElementById('cursor-proxy-enabled');
  const hostEl = document.getElementById('cursor-proxy-host');
  const portEl = document.getElementById('cursor-proxy-port');
  const gptOnlyEl = document.getElementById('cursor-proxy-gpt-only');
  const fieldsEl = document.getElementById('cursor-proxy-fields');
  if (!enabledEl || !hostEl || !portEl || !gptOnlyEl) return;

  enabledEl.checked = Boolean(cursorProxyConfig.enabled);
  hostEl.value = cursorProxyConfig.host || '127.0.0.1';
  portEl.value = String(cursorProxyConfig.port || 7890);
  gptOnlyEl.checked = Boolean(cursorProxyConfig.gpt_only);
  if (fieldsEl) {
    fieldsEl.classList.toggle('is-disabled', !enabledEl.checked);
  }
}

function syncCursorSettingsModalUI() {
  const connectedWrap = document.getElementById('cursor-settings-connected');
  const connectForm = document.getElementById('cursor-settings-connect-form');
  const hintEl = document.getElementById('cursor-settings-key-hint');
  if (!connectedWrap || !connectForm) return;

  connectedWrap.classList.toggle('hidden', !cursorAccountConnected);
  connectForm.classList.toggle('hidden', cursorAccountConnected);
  if (hintEl) {
    hintEl.textContent = cursorAccountKeyHint || '';
  }
  syncCursorProxyUI();
}

function openCursorSettingsModal() {
  const modal = document.getElementById('cursor-settings-modal');
  if (!modal) return;
  syncCursorSettingsModalUI();
  modal.classList.remove('hidden');
}

function closeCursorSettingsModal() {
  const modal = document.getElementById('cursor-settings-modal');
  if (!modal) return;
  void flushCursorProxySave().finally(() => {
    modal.classList.add('hidden');
  });
}

function bindCursorSettingsModalEvents() {
  document.querySelectorAll('[data-close-cursor-settings]').forEach((el) => {
    el.addEventListener('click', closeCursorSettingsModal);
  });
  document.getElementById('cursor-chat-settings')?.addEventListener('click', openCursorSettingsModal);
  document.getElementById('cursor-chat-open-settings')?.addEventListener('click', openCursorSettingsModal);
  document.getElementById('cursor-settings-disconnect')?.addEventListener('click', (e) => {
    e.preventDefault();
    disconnectCursorAccount();
  });
  document.getElementById('cursor-api-key-save')?.addEventListener('click', saveCursorApiKey);
  const keyInput = document.getElementById('cursor-api-key-input');
  keyInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCursorApiKey();
    }
  });
  bindCursorProxyEvents();
}

let cursorAccountKeyHint = '';

function scheduleCursorProxySave() {
  cursorProxyDirty = true;
  if (cursorProxySaveTimer) clearTimeout(cursorProxySaveTimer);
  cursorProxySaveTimer = setTimeout(() => {
    cursorProxySaveTimer = null;
    persistCursorProxyConfig();
  }, 400);
}

function isCursorProxyEditing() {
  const modal = document.getElementById('cursor-settings-modal');
  if (modal && !modal.classList.contains('hidden')) return true;
  return cursorProxyDirty || cursorProxySaveTimer !== null || cursorProxySaveInFlight !== null;
}

async function flushCursorProxySave() {
  if (cursorProxySaveTimer) {
    clearTimeout(cursorProxySaveTimer);
    cursorProxySaveTimer = null;
  }
  if (!cursorProxyDirty && !cursorProxySaveInFlight) return;
  if (cursorProxySaveInFlight) {
    await cursorProxySaveInFlight;
    return;
  }
  await persistCursorProxyConfig();
}

async function persistCursorProxyConfig() {
  const enabledEl = document.getElementById('cursor-proxy-enabled');
  const hostEl = document.getElementById('cursor-proxy-host');
  const portEl = document.getElementById('cursor-proxy-port');
  const gptOnlyEl = document.getElementById('cursor-proxy-gpt-only');
  if (!enabledEl || !hostEl || !portEl || !gptOnlyEl) return;

  const port = parseInt(portEl.value, 10);
  const body = {
    enabled: enabledEl.checked,
    host: (hostEl.value || '').trim() || '127.0.0.1',
    port: Number.isFinite(port) ? port : 7890,
    gpt_only: gptOnlyEl.checked,
  };

  const savePromise = (async () => {
    try {
      const data = await api('/cursor/proxy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (data.proxy) {
        cursorProxyConfig = { ...data.proxy };
      } else {
        cursorProxyConfig = {
          enabled: body.enabled,
          host: body.host,
          port: body.port,
          gpt_only: body.gpt_only,
        };
      }
      cursorProxyDirty = false;
      syncCursorProxyUI();
    } catch (e) {
      cursorProxyDirty = true;
      await showAlert(`保存代理设置失败: ${e.message || e}`);
    }
  })();

  cursorProxySaveInFlight = savePromise;
  try {
    await savePromise;
  } finally {
    if (cursorProxySaveInFlight === savePromise) cursorProxySaveInFlight = null;
  }
}

function bindCursorProxyEvents() {
  const enabledEl = document.getElementById('cursor-proxy-enabled');
  const hostEl = document.getElementById('cursor-proxy-host');
  const portEl = document.getElementById('cursor-proxy-port');
  const gptOnlyEl = document.getElementById('cursor-proxy-gpt-only');
  const fieldsEl = document.getElementById('cursor-proxy-fields');
  if (!enabledEl) return;

  const syncProxyFieldsDisabled = () => {
    if (fieldsEl) fieldsEl.classList.toggle('is-disabled', !enabledEl.checked);
  };

  const onChange = () => {
    syncProxyFieldsDisabled();
    scheduleCursorProxySave();
  };

  enabledEl.addEventListener('change', onChange);
  gptOnlyEl?.addEventListener('change', onChange);
  hostEl?.addEventListener('change', onChange);
  portEl?.addEventListener('change', onChange);
  hostEl?.addEventListener('input', scheduleCursorProxySave);
  portEl?.addEventListener('input', scheduleCursorProxySave);
}

function updateCursorChatConnectUI() {
  const connect = document.getElementById('cursor-chat-connect');
  const messages = document.getElementById('cursor-chat-messages');
  const footer = document.querySelector('.cursor-chat-footer');
  const input = document.getElementById('cursor-chat-input');
  const sendBtn = document.getElementById('cursor-chat-send');
  const hasHistory = cursorChatMessages.length > 0 || cursorChatTyping;

  if (connect) connect.classList.toggle('hidden', cursorAccountConnected);
  if (messages) messages.classList.toggle('hidden', !cursorAccountConnected && !hasHistory);
  if (footer) footer.classList.toggle('hidden', !cursorAccountConnected);
  if (input) input.disabled = !cursorAccountConnected;
  if (sendBtn) sendBtn.disabled = !cursorAccountConnected;
}

function applyCursorAccountDisconnected() {
  cursorAccountConnected = false;
  cursorAccountKeyHint = '';
  syncCursorChatPickerLabels();
  syncCursorProxyUI();
  syncCursorSettingsModalUI();
  updateCursorChatConnectUI();
  updateCursorChatChanges();
  renderCursorChatModelMenu([]);
  if (isCursorChatOpen()) renderCursorChatMessages();
}

async function refreshCursorAccount() {
  if (typeof getSessionToken === 'function' && !getSessionToken()) {
    applyCursorAccountDisconnected();
    return;
  }
  await flushCursorProxySave();
  try {
    const data = await api('/cursor/account');
    cursorAccountConnected = Boolean(data.connected);
    if (data.mode) {
      cursorChatMode = data.mode;
      localStorage.setItem(CURSOR_CHAT_MODE_KEY, cursorChatMode);
    }
    if (data.model) {
      cursorChatModel = data.model;
      localStorage.setItem(CURSOR_CHAT_MODEL_KEY, cursorChatModel);
    }
    if (data.proxy && !isCursorProxyEditing()) {
      cursorProxyConfig = { ...data.proxy };
    }
    cursorAccountKeyHint = data.key_hint || '';
  } catch {
    cursorAccountConnected = false;
  }
  syncCursorChatPickerLabels();
  if (!isCursorProxyEditing()) syncCursorProxyUI();
  syncCursorSettingsModalUI();
  updateCursorChatConnectUI();
  updateCursorChatChanges();
  if (cursorAccountConnected) {
    await loadCursorChatModels();
    sanitizeCursorChatModelSelection();
    scheduleCursorContextRingRefresh();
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
    syncCursorSettingsModalUI();
  } catch (e) {
    if (errEl) {
      errEl.textContent = e.message;
      errEl.classList.remove('hidden');
    }
  }
}

async function disconnectCursorAccount() {
  const title = typeof t === 'function'
    ? t('cursorChat.settings.disconnectConfirmTitle')
    : '断开连接';
  const message = typeof t === 'function'
    ? t('cursorChat.settings.disconnectConfirm')
    : '确定断开 Cursor API Key 连接？断开后将无法继续使用 Cursor 对话。';
  const confirmText = typeof t === 'function'
    ? t('cursorChat.settings.disconnect')
    : '断开连接';
  if (!(await showConfirm(message, { title, danger: true, confirmText }))) return;
  try {
    await api('/cursor/api-key', { method: 'DELETE' });
    cursorChatNeedsNewSession = true;
    await refreshCursorAccount();
    syncCursorSettingsModalUI();
  } catch (e) {
    await showAlert(`断开失败: ${e.message}`);
  }
}

function renderCursorChatMessages(options = {}) {
  const { forceScrollBottom = false } = options;
  const container = document.getElementById('cursor-chat-messages');
  if (!container) return;
  const hasHistory = cursorChatMessages.length > 0 || cursorChatTyping;
  if (!cursorAccountConnected && !hasHistory) return;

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
    updateCursorChatThinkingUI();
    return;
  }

  const wasAtBottom = isCursorChatScrolledToBottom(container);
  const prevScrollTop = container.scrollTop;

  const html = cursorChatMessages.map((msg, index) => {
    const roleLabel = msg.role === 'user'
      ? escapeHtml(typeof getChatUserRoleLabel === 'function' ? getChatUserRoleLabel() : 'You')
      : 'Cursor';
    const isLast = index === cursorChatMessages.length - 1;
    const isThinking = msg.role === 'assistant' && cursorChatTyping && isLast && !msg.content;
    const isGenerating = msg.role === 'assistant' && cursorChatTyping && isLast && Boolean(msg.content);
    let bubbleInner = '';
    if (isThinking) {
      bubbleInner = cursorChatInlineThinkingHtml(true);
    } else if (msg.content || (msg.role === 'assistant' && isGenerating)) {
      bubbleInner = msg.role === 'assistant'
        ? buildAssistantBubbleInner(msg.content, isGenerating)
        : buildUserBubbleInner(msg.content);
    }
    const bubbleClass = (isThinking || isGenerating)
      ? 'cursor-chat-bubble is-thinking'
      : 'cursor-chat-bubble';
    const bubbleAttrs = isThinking
      ? ` role="status" aria-live="polite" aria-label="${escapeAttr(cursorChatThinkingLabel(false))}"`
      : '';
    return `
      <div class="cursor-chat-message ${msg.role}" data-msg-id="${escapeAttr(msg.id || '')}">
        <span class="cursor-chat-message-role">${roleLabel}</span>
        <div class="${bubbleClass}"${bubbleAttrs}>${bubbleInner}</div>
      </div>`;
  }).join('');

  container.innerHTML = html;
  if (forceScrollBottom || wasAtBottom) {
    scrollCursorChatToBottom(container, true);
  } else {
    container.scrollTop = prevScrollTop;
  }
  updateCursorChatThinkingUI();
}

function bindCursorChatSuggestions(container) {
  container.querySelectorAll('.cursor-chat-suggestion').forEach((btn) => {
    btn.addEventListener('click', () => {
      insertCursorChatText(btn.dataset.prompt || '');
    });
  });
}

function updateStreamingAssistantBubble(text, tabPath) {
  if (normalizeChatTabPath(getActiveChatTabPath()) !== normalizeChatTabPath(tabPath)) return;
  const container = document.getElementById('cursor-chat-messages');
  const state = getTabChatState(tabPath);
  const last = state.messages[state.messages.length - 1];
  if (!container || !last || last.role !== 'assistant') return;
  const row = container.querySelector(`[data-msg-id="${last.id}"]`);
  const bubble = row?.querySelector('.cursor-chat-bubble');
  if (!bubble) return;
  const isGenerating = cursorChatTyping && Boolean(text);
  if (text) {
    bubble.classList.toggle('is-thinking', isGenerating);
    bubble.removeAttribute('role');
    bubble.removeAttribute('aria-live');
    bubble.removeAttribute('aria-label');
    bubble.innerHTML = buildAssistantBubbleInner(text, isGenerating);
  } else {
    bubble.classList.add('is-thinking');
    bubble.setAttribute('role', 'status');
    bubble.setAttribute('aria-live', 'polite');
    bubble.setAttribute('aria-label', cursorChatThinkingLabel(false));
    bubble.innerHTML = cursorChatInlineThinkingHtml(true);
  }
  scrollCursorChatToBottom(container);
  updateCursorChatThinkingUI();
}

async function streamCursorChat(message, newSession, tabPath) {
  const state = getTabChatState(tabPath);
  const filePath = tabPath === CURSOR_CHAT_WORKSPACE_TAB ? (activeFilePath || null) : tabPath;
  const token = getSessionToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'X-DevTool-Session': token } : {}),
  };
  const abortController = new AbortController();
  cursorChatAbortController = abortController;

  try {
    const res = await fetch(`${API}/cursor/chat`, {
      method: 'POST',
      headers,
      signal: abortController.signal,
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
      if (abortController.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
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
          } else if (payload.type === 'cancelled') {
            throw new DOMException('Cancelled', 'AbortError');
          } else if (payload.type === 'error') {
            throw new Error(payload.message || 'Cursor 对话失败');
          } else if (payload.type === 'done' && payload.status === 'error') {
            throw new Error(payload.message || 'Cursor Agent 执行失败');
          } else if (payload.type === 'done' && payload.status === 'cancelled') {
            throw new DOMException('Cancelled', 'AbortError');
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
    }

    return assistantText;
  } finally {
    if (cursorChatAbortController === abortController) {
      cursorChatAbortController = null;
    }
  }
}

async function executeCursorChatTurn(text, tabPath) {
  const key = normalizeChatTabPath(tabPath);
  const state = getTabChatState(tabPath);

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
  cursorChatRunningTabPath = key;
  state.typing = true;
  saveTabChatStoreForFolder();

  const isActiveTab = key === getActiveChatTabPath();
  if (isActiveTab) {
    cursorChatTyping = true;
    updateCursorChatConnectUI();
    updateCursorChatThinkingUI();
    renderCursorChatMessages({ forceScrollBottom: true });
    renderCursorChatQueue();
    scheduleCursorContextRingRefresh();
  }

  const useNewSession = state.needsNewSession;
  state.needsNewSession = false;

  try {
    const finalText = await streamCursorChat(text, useNewSession, tabPath);
    assistantMsg.content = finalText || '（无文本回复）';
  } catch (e) {
    if (e?.name === 'AbortError') {
      const cancelledLabel = typeof t === 'function' ? t('cursorChat.cancelled') : '已取消';
      const partial = String(assistantMsg.content || '').trim();
      assistantMsg.content = partial ? `${partial}（${cancelledLabel}）` : cancelledLabel;
    } else {
      assistantMsg.content = `错误: ${e.message}`;
    }
  }

  state.typing = false;
  cursorChatRunningTabPath = null;
  saveTabChatStoreForFolder();

  if (isActiveTab) {
    cursorChatTyping = false;
    updateCursorChatConnectUI();
    updateCursorChatThinkingUI();
    renderCursorChatMessages();
    renderCursorChatQueue();
    scheduleCursorContextRingRefresh();
  }

  await drainCursorChatQueue(tabPath);

  if (!cursorChatRunningTabPath) {
    const activeKey = getActiveChatTabPath();
    if (activeKey !== key) {
      const activeState = getTabChatState(activeKey);
      if (activeState.queue.length) {
        await drainCursorChatQueue(activeKey === CURSOR_CHAT_WORKSPACE_TAB ? null : activeKey);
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
  const text = input?.value.trim() || '';
  const attachments = getCursorChatAttachments();
  if (!text && !attachments.length) return;

  const outgoing = buildCursorChatOutgoingMessage(text);
  input.value = '';
  autoResizeCursorChatInput();
  clearCursorChatInputDraft();
  clearCursorChatAttachments();

  if (!isCursorChatOpen()) setCursorChatOpen(true);

  const chatKey = getActiveChatTabPath();
  const state = getTabChatState(chatKey);

  if (isCursorChatBusy(chatKey)) {
    state.queue.push(outgoing);
    renderCursorChatQueue();
    saveTabChatStoreForFolder();
    return;
  }

  await executeCursorChatTurn(outgoing, chatKey === CURSOR_CHAT_WORKSPACE_TAB ? null : chatKey);
}

const CURSOR_CONTEXT_RING_CIRCUMFERENCE = 2 * Math.PI * 9;
let cursorContextRingTimer = null;

const CURSOR_CONTEXT_LABEL_KEYS = {
  system_prompt: 'cursorChat.context.systemPrompt',
  tool_definitions: 'cursorChat.context.toolDefinitions',
  rules: 'cursorChat.context.rules',
  skills: 'cursorChat.context.skills',
  mcp: 'cursorChat.context.mcp',
  subagent_definitions: 'cursorChat.context.subagentDefinitions',
  summarized_conversation: 'cursorChat.context.summarizedConversation',
  conversation: 'cursorChat.context.conversation',
};

function renderCursorContextRing(percent) {
  const btn = document.getElementById('cursor-chat-context-usage');
  const progress = btn?.querySelector('.cursor-context-ring-progress');
  const label = btn?.querySelector('.cursor-context-ring-label');
  if (!btn || !progress || !label) return;

  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const offset = CURSOR_CONTEXT_RING_CIRCUMFERENCE * (1 - p / 100);
  progress.style.strokeDasharray = String(CURSOR_CONTEXT_RING_CIRCUMFERENCE);
  progress.style.strokeDashoffset = String(offset);

  label.textContent = `${p}%`;
  const title = typeof t === 'function' ? t('cursorChat.contextUsageTitle') : 'Context Usage';
  btn.title = title;
  btn.setAttribute('aria-label', `${title}: ${p}% Full`);

  if (p >= 90) {
    progress.style.stroke = 'var(--danger)';
  } else if (p >= 75) {
    progress.style.stroke = 'var(--warning, #e69500)';
  } else {
    progress.style.stroke = 'var(--accent)';
  }
}

function scheduleCursorContextRingRefresh() {
  if (!cursorAccountConnected) {
    renderCursorContextRing(0);
    return;
  }
  clearTimeout(cursorContextRingTimer);
  cursorContextRingTimer = setTimeout(() => {
    refreshCursorContextRing();
  }, 400);
}

async function refreshCursorContextRing() {
  if (!cursorAccountConnected) {
    renderCursorContextRing(0);
    return;
  }
  try {
    const data = await api('/cursor/context-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(getCursorContextUsagePayload()),
    });
    renderCursorContextRing(data?.percent_full);
    const modalOpen = !document.getElementById('cursor-context-usage-modal')?.classList.contains('hidden');
    if (modalOpen) {
      renderCursorContextUsage(data);
    }
  } catch (_) {}
}

function formatContextUsageTokenLabel(tokens) {
  const n = Number(tokens) || 0;
  if (n >= 1000) {
    const value = (n / 1000).toFixed(1).replace(/\.0$/, '');
    return `~${value}K`;
  }
  return String(n);
}

function getCursorContextUsagePayload() {
  persistCurrentTabChatToStore();
  const tabPath = getActiveChatTabPath();
  const state = getTabChatState(tabPath);
  const input = document.getElementById('cursor-chat-input');
  const filePath = tabPath === CURSOR_CHAT_WORKSPACE_TAB ? (activeFilePath || null) : tabPath;
  return {
    cwd: workspaceRoot || null,
    file_path: filePath,
    project_id: getActiveProjectId() || null,
    mode: cursorChatMode,
    model: cursorChatModel,
    pending_message: buildCursorChatOutgoingMessage(input?.value || state.inputDraft || ''),
    history: state.messages.map((msg) => ({ role: msg.role, content: msg.content })),
  };
}

function renderCursorContextUsage(data) {
  const percentEl = document.getElementById('cursor-context-usage-percent');
  const totalEl = document.getElementById('cursor-context-usage-total');
  const barEl = document.getElementById('cursor-context-usage-bar');
  const listEl = document.getElementById('cursor-context-usage-list');
  const noteEl = document.getElementById('cursor-context-usage-note');
  if (!percentEl || !totalEl || !barEl || !listEl) return;

  const percent = Number(data?.percent_full) || 0;
  renderCursorContextRing(percent);
  const usedLabel = data?.used_label || formatContextUsageTokenLabel(data?.used_tokens || 0);
  const limitLabel = data?.limit_label || formatContextUsageTokenLabel(data?.limit_tokens || 0);
  percentEl.textContent = `${percent}% Full`;
  totalEl.textContent = `${usedLabel} / ${limitLabel} Tokens`;

  const categories = Array.isArray(data?.categories) ? data.categories : [];
  const limit = Number(data?.limit_tokens) || 1;
  const segments = categories.filter((item) => Number(item.tokens) > 0);
  barEl.innerHTML = segments.map((item) => {
    const width = Math.max(0.4, (Number(item.tokens) / limit) * 100);
    return `<span class="cursor-context-usage-segment" style="width:${width}%;background:${escapeAttr(item.color || '#8b949e')}"></span>`;
  }).join('');
  if (!segments.length) {
    barEl.innerHTML = '<span class="cursor-context-usage-segment cursor-context-usage-segment-empty"></span>';
  }

  listEl.innerHTML = categories.map((item) => {
    const labelKey = CURSOR_CONTEXT_LABEL_KEYS[item.id];
    const label = labelKey && typeof t === 'function' ? t(labelKey) : (item.label || item.id);
    const count = formatContextUsageTokenLabel(item.tokens || 0);
    return `<li class="cursor-context-usage-item">
      <span class="cursor-context-usage-swatch" style="background:${escapeAttr(item.color || '#8b949e')}"></span>
      <span class="cursor-context-usage-label">${escapeHtml(label)}</span>
      <span class="cursor-context-usage-count">${escapeHtml(count)} tokens</span>
    </li>`;
  }).join('');

  if (noteEl) {
    noteEl.textContent = typeof t === 'function' ? t('cursorChat.contextUsageEstimated') : 'Token 用量为估算值，实际以 Cursor Agent 为准。';
    noteEl.classList.toggle('hidden', !data?.estimated);
  }
}

async function loadCursorContextUsage() {
  const noteEl = document.getElementById('cursor-context-usage-note');
  try {
    const data = await api('/cursor/context-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(getCursorContextUsagePayload()),
    });
    renderCursorContextUsage(data);
  } catch (e) {
    if (noteEl) {
      noteEl.textContent = `${typeof t === 'function' ? t('cursorChat.contextUsageLoadFailed') : '无法加载 Context Usage'}: ${e.message}`;
      noteEl.classList.remove('hidden');
    }
  }
}

function openCursorContextUsageModal() {
  document.getElementById('cursor-context-usage-modal')?.classList.remove('hidden');
  loadCursorContextUsage();
}

function closeCursorContextUsageModal() {
  document.getElementById('cursor-context-usage-modal')?.classList.add('hidden');
}

function bindCursorContextUsageEvents() {
  renderCursorContextRing(0);
  document.getElementById('cursor-chat-context-usage')?.addEventListener('click', openCursorContextUsageModal);
  document.getElementById('cursor-context-usage-refresh')?.addEventListener('click', loadCursorContextUsage);
  document.querySelectorAll('[data-close-cursor-context-usage]').forEach((el) => {
    el.addEventListener('click', closeCursorContextUsageModal);
  });
}

function clearCursorChatHistory() {
  const state = getTabChatState(getActiveChatTabPath());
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
  const exportBtn = document.getElementById('cursor-chat-export');
  const addFileBtn = document.getElementById('cursor-chat-add-file');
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
  exportBtn?.addEventListener('click', () => {
    const project = typeof getActiveProject === 'function' ? getActiveProject() : null;
    const fileLabel = activeFilePath ? tabLabel(activeFilePath) : '工作区';
    const title = `Cursor ${project?.name || ''} · ${fileLabel}`.trim();
    exportChatAsMarkdown(title, cursorChatMessages);
  });
  addFileBtn?.addEventListener('click', () => pickAndInsertCursorChatFileRef());
  sendBtn?.addEventListener('click', () => sendCursorChatMessage());

  input?.addEventListener('input', () => {
    autoResizeCursorChatInput();
    persistCursorChatInputDraft();
    scheduleCursorContextRingRefresh();
  });
  input?.addEventListener('blur', () => {
    if (!input) return;
    cursorChatInputSavedRange = {
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.selectionStart ?? input.value.length,
    };
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendCursorChatMessage();
    }
  });

  bindCursorChatPickerEvents();
  bindCursorPromptsModalEvents();
  bindCursorContextUsageEvents();
  bindCursorSettingsModalEvents();
  bindCursorChatMessageInteractions(document.getElementById('cursor-chat-messages'));
  syncCursorSettingsModalUI();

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

  bindCursorChatAttachmentEvents();
}

const CURSOR_CHAT_IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|ico)$/i;

function isValidCursorChatAttachment(item) {
  return item && typeof item.id === 'string' && typeof item.path === 'string' && item.path.trim();
}

function isCursorChatImagePath(path, mimeType = '') {
  if (mimeType && mimeType.startsWith('image/')) return true;
  return CURSOR_CHAT_IMAGE_EXT.test(String(path || ''));
}

function formatCursorChatPathRef(path) {
  return `@${tabLabel(path)} (${path})`;
}

function getCursorChatAttachments() {
  return getTabChatState(getActiveChatTabPath()).attachments || [];
}

function newCursorChatAttachmentId() {
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function addCursorChatAttachment(path, name, isImage) {
  const normalized = (path || '').trim();
  if (!normalized) return;
  const state = getTabChatState(getActiveChatTabPath());
  if (!Array.isArray(state.attachments)) state.attachments = [];
  if (state.attachments.some((item) => item.path === normalized)) return;
  const label = name || tabLabel(normalized);
  state.attachments.push({
    id: newCursorChatAttachmentId(),
    path: normalized,
    name: label,
    isImage: isImage ?? isCursorChatImagePath(normalized),
  });
  renderCursorChatAttachments();
  persistCursorChatInputDraft();
  scheduleCursorContextRingRefresh();
}

function removeCursorChatAttachment(id) {
  const state = getTabChatState(getActiveChatTabPath());
  const item = (state.attachments || []).find((x) => x.id === id);
  if (item && cursorChatAttachmentBlobCache.has(item.path)) {
    URL.revokeObjectURL(cursorChatAttachmentBlobCache.get(item.path));
    cursorChatAttachmentBlobCache.delete(item.path);
  }
  state.attachments = (state.attachments || []).filter((x) => x.id !== id);
  renderCursorChatAttachments();
  persistCursorChatInputDraft();
  scheduleCursorContextRingRefresh();
}

function clearCursorChatAttachments() {
  const state = getTabChatState(getActiveChatTabPath());
  (state.attachments || []).forEach((item) => {
    if (cursorChatAttachmentBlobCache.has(item.path)) {
      URL.revokeObjectURL(cursorChatAttachmentBlobCache.get(item.path));
      cursorChatAttachmentBlobCache.delete(item.path);
    }
  });
  state.attachments = [];
  renderCursorChatAttachments();
  persistCursorChatInputDraft();
}

function buildCursorChatOutgoingMessage(text) {
  const attachments = getCursorChatAttachments();
  const refs = attachments.map((item) => formatCursorChatPathRef(item.path));
  const trimmed = (text || '').trim();
  if (trimmed && refs.length) return `${trimmed}\n\n${refs.join('\n')}`;
  if (refs.length) return refs.join('\n');
  return trimmed;
}

async function fetchCursorChatAttachmentBlob(path) {
  const token = getSessionToken();
  const headers = token ? { 'X-DevTool-Session': token } : {};
  const lanToken = typeof getLanToken === 'function' ? getLanToken() : '';
  if (lanToken) headers['X-DevTool-Lan-Token'] = lanToken;
  const res = await fetch(`${API}/files/raw?path=${encodeURIComponent(path)}`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }
  return res.blob();
}

async function ensureCursorChatAttachmentPreviewUrl(path) {
  if (cursorChatAttachmentBlobCache.has(path)) {
    return cursorChatAttachmentBlobCache.get(path);
  }
  const blob = await fetchCursorChatAttachmentBlob(path);
  const url = URL.createObjectURL(blob);
  cursorChatAttachmentBlobCache.set(path, url);
  return url;
}

function renderCursorChatAttachments() {
  const strip = document.getElementById('cursor-chat-attachments');
  if (!strip) return;
  const attachments = getCursorChatAttachments();
  if (!attachments.length) {
    strip.innerHTML = '';
    strip.classList.add('hidden');
    return;
  }
  strip.classList.remove('hidden');
  strip.innerHTML = attachments.map((item) => {
    if (item.isImage) {
      return `
        <div class="cursor-chat-attachment cursor-chat-attachment-image" data-id="${escapeAttr(item.id)}" title="${escapeAttr(item.path)}">
          <img class="cursor-chat-attachment-thumb" data-path="${escapeAttr(item.path)}" alt="${escapeAttr(item.name)}" />
          <span class="cursor-chat-attachment-name">${escapeHtml(item.name)}</span>
          <button type="button" class="cursor-chat-attachment-remove" data-remove-id="${escapeAttr(item.id)}" aria-label="移除">×</button>
        </div>`;
    }
    return `
      <div class="cursor-chat-attachment cursor-chat-attachment-file" data-id="${escapeAttr(item.id)}" title="${escapeAttr(item.path)}">
        <span class="cursor-chat-attachment-file-icon" aria-hidden="true">📄</span>
        <span class="cursor-chat-attachment-name">${escapeHtml(item.name)}</span>
        <button type="button" class="cursor-chat-attachment-remove" data-remove-id="${escapeAttr(item.id)}" aria-label="移除">×</button>
      </div>`;
  }).join('');

  strip.querySelectorAll('.cursor-chat-attachment-thumb').forEach((img) => {
    const path = img.dataset.path;
    if (!path) return;
    ensureCursorChatAttachmentPreviewUrl(path)
      .then((url) => { img.src = url; })
      .catch(() => { img.classList.add('is-broken'); });
  });
}

function bindCursorChatAttachmentEvents() {
  const panel = document.getElementById('cursor-chat-panel');
  const input = document.getElementById('cursor-chat-input');
  const strip = document.getElementById('cursor-chat-attachments');

  strip?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-id]');
    if (!btn) return;
    e.preventDefault();
    removeCursorChatAttachment(btn.dataset.removeId);
  });

  panel?.addEventListener('dragover', (e) => {
    if (!isCursorChatOpen()) return;
    if (![...e.dataTransfer.types].some((t) => t === 'Files' || t === 'application/x-devtool-path' || t === 'text/plain')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    panel.classList.add('cursor-chat-drop-active');
  });

  panel?.addEventListener('dragleave', (e) => {
    if (!panel.contains(e.relatedTarget)) panel.classList.remove('cursor-chat-drop-active');
  });

  panel?.addEventListener('drop', (e) => {
    if (!isCursorChatOpen()) return;
    e.preventDefault();
    panel.classList.remove('cursor-chat-drop-active');
    handleCursorChatDrop(e);
  });

  input?.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    handleCursorChatPasteFiles(files);
  });
}

async function handleCursorChatDrop(e) {
  const pathData = e.dataTransfer.getData('application/x-devtool-path')
    || e.dataTransfer.getData('text/devtool-path')
    || '';
  const plain = (e.dataTransfer.getData('text/plain') || '').trim();
  const candidate = (pathData || plain).trim();
  if (candidate && !candidate.includes('\n') && (/^[A-Za-z]:[\\/]/.test(candidate) || candidate.startsWith('/') || candidate.startsWith('\\\\'))) {
    addCursorChatAttachment(candidate);
    return;
  }
  const files = [...(e.dataTransfer.files || [])];
  if (!files.length) return;
  for (const file of files) {
    try {
      await uploadCursorChatAttachmentFile(file);
    } catch (err) {
      await showAlert(`添加文件失败: ${err.message}`);
    }
  }
}

async function handleCursorChatPasteFiles(files) {
  for (const file of files) {
    try {
      await uploadCursorChatAttachmentFile(file);
    } catch (err) {
      await showAlert(`添加文件失败: ${err.message}`);
    }
  }
}

async function uploadCursorChatAttachmentFile(file) {
  if (!file) return;
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const data = await api('/cursor/chat-attachment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name || 'attachment',
      content_base64: btoa(binary),
      cwd: workspaceRoot || null,
    }),
  });
  addCursorChatAttachment(data.path, data.name || file.name, data.is_image);
}

async function pickAndInsertCursorChatFileRef() {
  try {
    const result = await pickSystemPath('file');
    if (result.cancelled || !result.path) return;
    addCursorChatAttachment(result.path);
  } catch (e) {
    await showAlert(`选择失败: ${e.message}`);
  }
}

async function initCodePage() {
  await initCursorPage();
  if (typeof initCodeTerminalPanel === 'function') {
    initCodeTerminalPanel();
  }
}

async function refreshCodePage() {
  if (document.getElementById('page-code')?.classList.contains('active')) {
    await loadCursorFolders({ force: true });
    if (typeof refreshCodeTerminalForProject === 'function') {
      refreshCodeTerminalForProject();
    }
    refreshCodeGitStatus();
  }
}

window.saveCodePageChatState = saveCodePageChatState;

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
window.syncMonacoEditorThemes = syncMonacoEditorThemes;
window.openCursorSettingsModal = openCursorSettingsModal;
window.closeCursorSettingsModal = closeCursorSettingsModal;

async function refreshCursorPage() {
  await refreshCodePage();
}

async function refreshCursorFileTree() {
  initCodeExplorer();
  await codeExplorer?.refresh();
}

function clearCursorFileSearch() {
  codeExplorer?.clearFileSearch();
}

function highlightTreeFile(path) {
  codeExplorer?.highlightFile(path);
}

async function openCursorFile(path, reveal = null, options = {}) {
  const silent = options.silent === true;
  const skipPersist = options.skipPersist === true;
  if (!path || !cursorEditor) return;

  if (!openFiles.has(path)) {
    try {
      const data = await api(`/files/text?path=${encodeURIComponent(path)}`);
      const lang = guessLanguage(path);
      const model = monaco.editor.createModel(data.content, lang, monaco.Uri.file(path));
      openFiles.set(path, { model, dirty: false, language: lang, truncated: data.truncated });
      openTabOrder.push(path);
    } catch (err) {
      if (!silent) await showAlert(`无法打开文件: ${err.message}`);
      return;
    }
  }

  activeFilePath = path;
  const entry = openFiles.get(path);
  cursorEditor.setModel(entry.model);
  renderCursorTabs();
  updateCursorStatusBar();
  highlightTreeFile(path);
  updateCursorChatContext();
  if (!skipPersist) saveCursorEditorTabsState();

  if (reveal && reveal.line) {
    const line = Number(reveal.line);
    const column = Number(reveal.column || 1);
    if (line > 0) {
      cursorEditor.revealLineInCenter(line);
      cursorEditor.setPosition({ lineNumber: line, column: Math.max(1, column) });
      cursorEditor.focus();
    }
  }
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

  if (!bar.dataset.editorTabsScrollBound) {
    bar.dataset.editorTabsScrollBound = '1';
    bar.addEventListener('scroll', () => {
      clearTimeout(bar._editorTabsScrollTimer);
      bar._editorTabsScrollTimer = setTimeout(() => saveCursorEditorTabsState(), 200);
    }, { passive: true });
  }

  const stored = loadCursorEditorTabsState();
  if (stored.tabStripScrollLeft > 0) {
    requestAnimationFrame(() => {
      bar.scrollLeft = stored.tabStripScrollLeft;
    });
  }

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
    updateCursorChatContext();
  }
  renderCursorTabs();
  updateCursorStatusBar();
  saveCursorEditorTabsState();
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
  const saveBtn = document.getElementById('cursor-save-btn');

  if (rootEl) rootEl.textContent = workspaceRoot || '—';
  if (!activeFilePath || !openFiles.has(activeFilePath)) {
    if (pathEl) pathEl.textContent = '未打开文件';
    if (langEl) langEl.textContent = 'Plain Text';
    if (posEl) posEl.textContent = '';
    if (saveBtn) saveBtn.disabled = true;
    updateCursorChatContext();
    return;
  }

  const entry = openFiles.get(activeFilePath);
  if (saveBtn) saveBtn.disabled = !entry?.dirty;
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
    const st = await api(`/projects/${projectId}/git/status?optional=1`);
    if (!st.available) {
      btn.textContent = '⎇ —';
      btn.title = '无 Git 仓库';
      return;
    }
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

function bindCursorEvents() {
  document.getElementById('cursor-status-git')?.addEventListener('click', () => {
    if (typeof switchPage === 'function') switchPage('repos');
  });
  document.getElementById('cursor-save-btn')?.addEventListener('click', () => saveCursorFile(activeFilePath));
  document.getElementById('cursor-folder-add')?.addEventListener('click', openCursorFolderAddModal);
  document.getElementById('cursor-folder-add-cancel')?.addEventListener('click', closeCursorFolderAddModal);
  document.getElementById('cursor-folder-add-form')?.addEventListener('submit', submitCursorFolderAdd);
  document.querySelectorAll('[data-close-cursor-folder-modal]').forEach((el) => {
    el.addEventListener('click', closeCursorFolderAddModal);
  });
  bindCursorChatEvents();
  initCursorChatPanel();

  window.addEventListener('beforeunload', () => {
    ensureCursorChatPersistenceContext();
    if (!cursorProjectId && typeof getActiveProjectId === 'function') {
      cursorProjectId = getActiveProjectId() || null;
    }
    if (!cursorProjectId) return;
    if (cursorChatActiveTabPath === null && !cursorChatMessages.length && tabChatStore.size === 0) return;
    persistCurrentTabChatToStore();
    saveTabChatStoreForFolder();
  });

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
      saveCursorEditorTabsState();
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
    const row = e.target.closest('#page-code .workspace-explorer .cursor-tree-row');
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

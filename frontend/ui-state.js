// --- 界面状态持久化（服务端 data/users/{id}/ui_state.json） ---

let uiState = { global: {}, projects: {} };
let uiStateLoaded = false;
let uiSaveTimer = null;
const UI_SAVE_DELAY = 450;

function getNested(obj, path) {
  if (!obj || !path) return undefined;
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[k];
  }
  return cur;
}

function setNested(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
}

function isUiStateLoaded() {
  return uiStateLoaded;
}

function uiEnsureProject(projectId) {
  if (!projectId) return null;
  if (!uiState.projects[projectId]) uiState.projects[projectId] = {};
  return uiState.projects[projectId];
}

function uiGetGlobal(path, fallback = undefined) {
  const v = getNested(uiState.global, path);
  return v !== undefined && v !== null ? v : fallback;
}

function uiSetGlobal(path, value) {
  setNested(uiState.global, path, value);
  scheduleUiSave();
}

function uiGetProject(projectId, path, fallback = undefined) {
  if (!projectId) return fallback;
  const bucket = uiState.projects[projectId];
  if (!bucket) return fallback;
  const v = getNested(bucket, path);
  return v !== undefined && v !== null ? v : fallback;
}

function uiSetProject(projectId, path, value) {
  if (!projectId) return;
  uiEnsureProject(projectId);
  setNested(uiState.projects[projectId], path, value);
  scheduleUiSave();
}

function uiGetProjectScoped(path, fallback = undefined) {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  return uiGetProject(pid, path, fallback);
}

function uiSetProjectScoped(path, value) {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  if (pid) uiSetProject(pid, path, value);
}

function uiGetSubtabState(scope, key) {
  if (scope === 'global') {
    const blob = uiGetGlobal(key);
    return blob && Array.isArray(blob.tabs) ? blob : null;
  }
  const blob = uiGetProjectScoped(key);
  return blob && Array.isArray(blob.tabs) ? blob : null;
}

function stripSubtabRuntimeFields(tab) {
  if (!tab || typeof tab !== 'object') return tab;
  const { _manager, ...rest } = tab;
  return rest;
}

function uiSetSubtabState(scope, key, data) {
  const blob = {
    tabs: (data.tabs || []).map(stripSubtabRuntimeFields),
    activeId: data.activeId ?? null,
    scrollLeft: Number.isFinite(data.scrollLeft) ? data.scrollLeft : 0,
  };
  if (scope === 'global') uiSetGlobal(key, blob);
  else uiSetProjectScoped(key, blob);
}

function scheduleUiSave() {
  if (!uiStateLoaded) return;
  clearTimeout(uiSaveTimer);
  uiSaveTimer = setTimeout(persistUiStateNow, UI_SAVE_DELAY);
}

async function persistUiStateNow() {
  if (!uiStateLoaded) return;
  try {
    await api('/ui-state', {
      method: 'PUT',
      body: JSON.stringify({
        global: uiState.global,
        projects: uiState.projects,
      }, (key, value) => (key === '_manager' ? undefined : value)),
    });
  } catch (e) {
    console.warn('保存界面状态失败', e);
  }
}

function uiTabChatBlobHasData(blob) {
  if (!blob || typeof blob !== 'object') return false;
  return Object.values(blob).some((data) => {
    if (!data || typeof data !== 'object') return false;
    if (Array.isArray(data.messages) && data.messages.length > 0) return true;
    return typeof data.inputDraft === 'string' && data.inputDraft.length > 0;
  });
}

function migrateCursorToCodeUiState() {
  const page = uiGetGlobal('active_page');
  if (page === 'cursor') uiSetGlobal('active_page', 'code');

  const order = uiGetGlobal('sidebar_nav_order');
  if (Array.isArray(order) && order.some((p) => p === 'cursor')) {
    uiSetGlobal('sidebar_nav_order', order.map((p) => (p === 'cursor' ? 'code' : p)));
  }
}

function clearUiStateCache() {
  uiState = { global: {}, projects: {} };
  uiStateLoaded = false;
  clearTimeout(uiSaveTimer);
  uiSaveTimer = null;
}

function migrateLegacyLocalStorageToUiState() {
  if (uiGetGlobal('_legacy_migrated')) return;

  const globalStringMap = {
    devtools_active_page: 'active_page',
    devtools_locale: 'locale',
    devtools_theme: 'theme',
    devtools_font_size: 'font_size',
    devtools_font_id: 'font_id',
    devtools_font_ui: 'font_ui',
    devtools_font_mono: 'font_mono',
    devtools_chatgpt_model: 'chatgpt.model',
    devtools_active_knowledge_base: 'knowledge.active_base_id',
  };

  for (const [lsKey, uiPath] of Object.entries(globalStringMap)) {
    const raw = localStorage.getItem(lsKey);
    if (raw == null || uiGetGlobal(uiPath) !== undefined) continue;
    uiSetGlobal(uiPath, raw);
  }

  const globalBoolMap = {
    devtools_restore_page: 'restore_page',
    devtools_sidebar_collapsed: 'sidebar_collapsed',
    devtools_reduce_motion: 'reduce_motion',
    devtools_confirm_exit: 'confirm_exit',
    devtools_knowledge_preview_open: 'knowledge.preview_open',
  };

  for (const [lsKey, uiPath] of Object.entries(globalBoolMap)) {
    const raw = localStorage.getItem(lsKey);
    if (raw == null || uiGetGlobal(uiPath) !== undefined) continue;
    uiSetGlobal(uiPath, raw === '1');
  }

  try {
    const navRaw = localStorage.getItem('devtools_sidebar_nav_order');
    if (navRaw && uiGetGlobal('sidebar_nav_order') === undefined) {
      uiSetGlobal('sidebar_nav_order', JSON.parse(navRaw));
    }
  } catch { /* ignore */ }

  try {
    const histRaw = localStorage.getItem('devtools_chatgpt_history');
    if (histRaw && uiGetGlobal('chatgpt.history') === undefined) {
      uiSetGlobal('chatgpt.history', JSON.parse(histRaw));
    }
  } catch { /* ignore */ }

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;

    const subtabMatch = key.match(/^devtools_(terminal|files)_tabs:[^:]+:(.+)$/);
    if (subtabMatch) {
      const [, kind, projectId] = subtabMatch;
      if (uiGetProject(projectId, kind)) continue;
      try {
        const data = JSON.parse(localStorage.getItem(key));
        if (data && Array.isArray(data.tabs)) uiSetProject(projectId, kind, data);
      } catch { /* ignore */ }
      continue;
    }

    const activeNoteMatch = key.match(/^devtools_active_note:(.+)$/);
    if (activeNoteMatch) {
      const projectId = activeNoteMatch[1];
      if (projectId === 'global') continue;
      if (uiGetProject(projectId, 'notes.active_note_id')) continue;
      const v = localStorage.getItem(key);
      if (v) uiSetProject(projectId, 'notes.active_note_id', v);
      continue;
    }

    const activeRepoMatch = key.match(/^devtools_active_repo:(.+)$/);
    if (activeRepoMatch) {
      const projectId = activeRepoMatch[1];
      if (projectId === 'global') continue;
      if (uiGetProject(projectId, 'repos.active_repo_id')) continue;
      const v = localStorage.getItem(key);
      if (v) uiSetProject(projectId, 'repos.active_repo_id', v);
      continue;
    }

    const activeFolderMatch = key.match(/^devtools_active_cursor_folder:(.+)$/);
    if (activeFolderMatch) {
      const projectId = activeFolderMatch[1];
      if (projectId === 'global') continue;
      if (uiGetProject(projectId, 'cursor.active_folder_id')) continue;
      const v = localStorage.getItem(key);
      if (v) uiSetProject(projectId, 'cursor.active_folder_id', v);
      continue;
    }

    const expandedMatch = key.match(/^devtools_cursor_expanded_dirs:([^:]+):(.+)$/);
    if (expandedMatch) {
      const [, projectId, folderId] = expandedMatch;
      const path = `cursor.expanded_dirs.${folderId}`;
      if (uiGetProject(projectId, path) !== undefined) continue;
      try {
        const arr = JSON.parse(localStorage.getItem(key));
        if (Array.isArray(arr)) uiSetProject(projectId, path, arr);
      } catch { /* ignore */ }
      continue;
    }

    const cursorHistMatch = key.match(/^devtools_cursor_chat_history:(.+)$/);
    if (cursorHistMatch) {
      const projectId = cursorHistMatch[1];
      if (uiGetProject(projectId, 'cursor.chat_history')) continue;
      try {
        const arr = JSON.parse(localStorage.getItem(key));
        if (Array.isArray(arr)) uiSetProject(projectId, 'cursor.chat_history', arr);
      } catch { /* ignore */ }
      continue;
    }

    const tabChatMatch = key.match(/^devtools_cursor_tab_chat:([^:]+):(.+)$/);
    if (tabChatMatch) {
      const [, projectId, folderId] = tabChatMatch;
      const path = `cursor.tab_chats.${folderId}`;
      const existing = uiGetProject(projectId, path);
      if (existing && uiTabChatBlobHasData(existing)) continue;
      try {
        const blob = JSON.parse(localStorage.getItem(key));
        if (blob && typeof blob === 'object' && uiTabChatBlobHasData(blob)) {
          uiSetProject(projectId, path, blob);
        }
      } catch { /* ignore */ }
      continue;
    }

    const knowledgeFileMatch = key.match(/^devtools_knowledge_active_file:(.+)$/);
    if (knowledgeFileMatch) {
      const baseId = knowledgeFileMatch[1];
      if (uiGetGlobal(`knowledge.active_file_path.${baseId}`) !== undefined) continue;
      const v = localStorage.getItem(key);
      if (v) uiSetGlobal(`knowledge.active_file_path.${baseId}`, v);
    }
  }

  const legacyFilesView = localStorage.getItem('devtools_files_view_mode');
  if (legacyFilesView && uiGetGlobal('files_view_mode_legacy') === undefined) {
    uiSetGlobal('files_view_mode_legacy', legacyFilesView);
  }

  const legacyFilesPreview = localStorage.getItem('devtools_files_preview_open');
  if (legacyFilesPreview !== null && uiGetGlobal('files_preview_open_legacy') === undefined) {
    uiSetGlobal('files_preview_open_legacy', legacyFilesPreview === '1');
  }

  const legacyFilesWidth = localStorage.getItem('devtools_files_preview_width');
  if (legacyFilesWidth && uiGetGlobal('files_preview_width_legacy') === undefined) {
    const n = parseInt(legacyFilesWidth, 10);
    if (Number.isFinite(n)) uiSetGlobal('files_preview_width_legacy', n);
  }

  const legacyNotePreview = localStorage.getItem('devtools_note_preview_open');
  if (legacyNotePreview !== null && uiGetGlobal('note_preview_open_legacy') === undefined) {
    uiSetGlobal('note_preview_open_legacy', legacyNotePreview === '1');
  }

  const legacyCursorOpen = localStorage.getItem('devtools_cursor_chat_open');
  if (legacyCursorOpen !== null && uiGetGlobal('cursor_chat_open_legacy') === undefined) {
    uiSetGlobal('cursor_chat_open_legacy', legacyCursorOpen === '1');
  }

  const legacyCursorWidth = localStorage.getItem('devtools_cursor_chat_width');
  if (legacyCursorWidth && uiGetGlobal('cursor_chat_width_legacy') === undefined) {
    const n = parseInt(legacyCursorWidth, 10);
    if (Number.isFinite(n)) uiSetGlobal('cursor_chat_width_legacy', n);
  }

  const legacyBg = localStorage.getItem('devtools_background');
  if (legacyBg && uiGetGlobal('background') === undefined) {
    try {
      const parsed = JSON.parse(legacyBg);
      if (parsed && typeof parsed === 'object') uiSetGlobal('background', parsed);
    } catch { /* ignore */ }
  }

  uiSetGlobal('_legacy_migrated', true);
}

function syncGlobalPrefsToLocalStorage() {
  const stringKeys = [
    ['devtools_theme', 'theme'],
    ['devtools_font_size', 'font_size'],
    ['devtools_font_id', 'font_id'],
    ['devtools_font_ui', 'font_ui'],
    ['devtools_font_mono', 'font_mono'],
  ];
  for (const [lsKey, uiPath] of stringKeys) {
    const v = uiGetGlobal(uiPath);
    if (v !== undefined && v !== null && v !== '') {
      localStorage.setItem(lsKey, String(v));
    } else {
      localStorage.removeItem(lsKey);
    }
  }
  const bg = uiGetGlobal('background');
  if (bg !== undefined && bg !== null) {
    localStorage.setItem('devtools_background', JSON.stringify(bg));
  } else {
    localStorage.removeItem('devtools_background');
  }
}

async function loadUiState() {
  try {
    const data = await api('/ui-state');
    uiState = {
      global: data.global && typeof data.global === 'object' ? data.global : {},
      projects: data.projects && typeof data.projects === 'object' ? data.projects : {},
    };
    migrateLegacyLocalStorageToUiState();
    migrateCursorToCodeUiState();
    uiStateLoaded = true;
    syncGlobalPrefsToLocalStorage();
    if (uiGetGlobal('_legacy_migrated')) scheduleUiSave();
  } catch (e) {
    console.warn('加载界面状态失败', e);
    uiStateLoaded = true;
  }
}

async function resetUiStateOnServer() {
  uiState = { global: {}, projects: {} };
  uiStateLoaded = true;
  try {
    await api('/ui-state', {
      method: 'PUT',
      body: JSON.stringify({ global: { _legacy_migrated: true }, projects: {} }),
    });
  } catch (e) {
    console.warn('重置界面状态失败', e);
  }
}

window.loadUiState = loadUiState;
window.clearUiStateCache = clearUiStateCache;
window.resetUiStateOnServer = resetUiStateOnServer;
window.isUiStateLoaded = isUiStateLoaded;
window.uiGetGlobal = uiGetGlobal;
window.uiSetGlobal = uiSetGlobal;
window.uiGetProject = uiGetProject;
window.uiSetProject = uiSetProject;
window.uiGetProjectScoped = uiGetProjectScoped;
window.uiSetProjectScoped = uiSetProjectScoped;
window.uiGetSubtabState = uiGetSubtabState;
window.uiSetSubtabState = uiSetSubtabState;
window.scheduleUiSave = scheduleUiSave;
window.persistUiStateNow = persistUiStateNow;

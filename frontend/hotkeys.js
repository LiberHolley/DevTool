// --- 快捷键：注册、存储、设置 UI、全局监听 ---

const HOTKEYS_STORAGE_KEY = 'devtools_hotkeys';

const HOTKEY_CATEGORIES = [
  { id: 'global', labelKey: 'hotkeys.cat.global' },
  { id: 'notes', labelKey: 'hotkeys.cat.notes' },
  { id: 'files', labelKey: 'hotkeys.cat.files' },
  { id: 'code', labelKey: 'hotkeys.cat.code' },
  { id: 'repos', labelKey: 'hotkeys.cat.repos' },
  { id: 'chatgpt', labelKey: 'hotkeys.cat.chatgpt' },
  { id: 'apps', labelKey: 'hotkeys.cat.apps' },
  { id: 'terminal', labelKey: 'hotkeys.cat.terminal' },
  { id: 'knowledge', labelKey: 'hotkeys.cat.knowledge' },
  { id: 'vault', labelKey: 'hotkeys.cat.vault' },
];

/** id, category, labelKey, default binding (lowercase, ctrl+alt+shift+key) */
const HOTKEY_DEFS = [
  { id: 'global.openSettings', category: 'global', labelKey: 'hotkeys.global.openSettings', default: 'ctrl+,' },
  { id: 'global.openShortcuts', category: 'global', labelKey: 'hotkeys.global.openShortcuts', default: 'ctrl+shift+/' },
  { id: 'global.commandPalette', category: 'global', labelKey: 'hotkeys.global.commandPalette', default: 'ctrl+k' },
  { id: 'global.toggleSidebar', category: 'global', labelKey: 'hotkeys.global.toggleSidebar', default: 'ctrl+b' },
  { id: 'global.goDashboard', category: 'global', labelKey: 'hotkeys.global.goDashboard', default: 'ctrl+shift+d' },
  { id: 'global.pageNotes', category: 'global', labelKey: 'hotkeys.global.pageNotes', default: 'alt+1' },
  { id: 'global.pageFiles', category: 'global', labelKey: 'hotkeys.global.pageFiles', default: 'alt+2' },
  { id: 'global.pageCode', category: 'global', labelKey: 'hotkeys.global.pageCode', default: 'alt+3' },
  { id: 'global.pageRepos', category: 'global', labelKey: 'hotkeys.global.pageRepos', default: 'alt+4' },
  { id: 'global.pageChatgpt', category: 'global', labelKey: 'hotkeys.global.pageChatgpt', default: 'alt+5' },
  { id: 'global.pageApps', category: 'global', labelKey: 'hotkeys.global.pageApps', default: 'alt+6' },
  { id: 'global.pageTerminal', category: 'global', labelKey: 'hotkeys.global.pageTerminal', default: 'alt+7' },
  { id: 'global.pageKnowledge', category: 'global', labelKey: 'hotkeys.global.pageKnowledge', default: 'alt+8' },
  { id: 'global.pageVault', category: 'global', labelKey: 'hotkeys.global.pageVault', default: 'alt+9' },
  { id: 'global.closeModal', category: 'global', labelKey: 'hotkeys.global.closeModal', default: 'escape' },

  { id: 'notes.new', category: 'notes', labelKey: 'hotkeys.notes.new', default: 'ctrl+n' },
  { id: 'notes.togglePreview', category: 'notes', labelKey: 'hotkeys.notes.togglePreview', default: 'ctrl+shift+v' },

  { id: 'files.newTab', category: 'files', labelKey: 'hotkeys.files.newTab', default: 'ctrl+shift+o' },
  { id: 'files.togglePreview', category: 'files', labelKey: 'hotkeys.files.togglePreview', default: 'ctrl+shift+p' },
  { id: 'files.goRoot', category: 'files', labelKey: 'hotkeys.files.goRoot', default: 'ctrl+alt+home' },

  { id: 'repos.refresh', category: 'repos', labelKey: 'hotkeys.repos.refresh', default: 'ctrl+shift+r' },

  { id: 'code.save', category: 'code', labelKey: 'hotkeys.code.save', default: 'ctrl+s' },
  { id: 'code.toggleChat', category: 'code', labelKey: 'hotkeys.code.toggleChat', default: 'ctrl+shift+i' },

  { id: 'chatgpt.newChat', category: 'chatgpt', labelKey: 'hotkeys.chatgpt.newChat', default: 'ctrl+shift+n' },

  { id: 'apps.add', category: 'apps', labelKey: 'hotkeys.apps.add', default: 'ctrl+shift+a' },

  { id: 'terminal.newTab', category: 'terminal', labelKey: 'hotkeys.terminal.newTab', default: 'ctrl+shift+`' },

  { id: 'knowledge.togglePreview', category: 'knowledge', labelKey: 'hotkeys.knowledge.togglePreview', default: 'ctrl+shift+v' },

  { id: 'vault.focusUnlock', category: 'vault', labelKey: 'hotkeys.vault.focusUnlock', default: 'ctrl+u' },
];

const HOTKEY_DEF_MAP = Object.fromEntries(HOTKEY_DEFS.map((d) => [d.id, d]));

let hotkeyRecording = null;
let hotkeysSettingsBound = false;
let hotkeysListenerBound = false;

function getDefaultBindings() {
  return Object.fromEntries(HOTKEY_DEFS.map((d) => [d.id, d.default]));
}

function readHotkeyOverrides() {
  let overrides = {};
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('hotkeys');
    if (scoped && typeof scoped === 'object') overrides = { ...scoped };
  }
  try {
    const raw = localStorage.getItem(HOTKEYS_STORAGE_KEY);
    if (raw) overrides = { ...JSON.parse(raw), ...overrides };
  } catch {
    /* ignore */
  }
  return overrides;
}

function writeHotkeyOverrides(overrides) {
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('hotkeys', overrides);
  }
  if (Object.keys(overrides).length) {
    localStorage.setItem(HOTKEYS_STORAGE_KEY, JSON.stringify(overrides));
  } else {
    localStorage.removeItem(HOTKEYS_STORAGE_KEY);
  }
}

function getHotkeyBindings() {
  const defaults = getDefaultBindings();
  const overrides = readHotkeyOverrides();
  return { ...defaults, ...overrides };
}

function getBindingForAction(id) {
  const bindings = getHotkeyBindings();
  return bindings[id] || HOTKEY_DEF_MAP[id]?.default || '';
}

function buildOverridesFromBindings(bindings) {
  const overrides = {};
  HOTKEY_DEFS.forEach((def) => {
    const current = bindings[def.id];
    if (current && current !== def.default) overrides[def.id] = current;
  });
  return overrides;
}

async function setHotkeyBinding(id, binding) {
  if (!HOTKEY_DEF_MAP[id] || !binding) return false;
  const bindings = getHotkeyBindings();
  const conflict = HOTKEY_DEFS.find((def) => def.id !== id && bindings[def.id] === binding);
  if (conflict) {
    await showAlert(typeof t === 'function' ? t('hotkeys.conflict', { action: t(conflict.labelKey) }) : `快捷键已被「${conflict.labelKey}」使用`);
    return false;
  }
  bindings[id] = binding;
  writeHotkeyOverrides(buildOverridesFromBindings(bindings));
  return true;
}

function resetHotkeyBinding(id) {
  const bindings = getHotkeyBindings();
  delete bindings[id];
  writeHotkeyOverrides(buildOverridesFromBindings(bindings));
  renderHotkeysSettings();
}

async function resetAllHotkeys() {
  if (!(await showConfirm(typeof t === 'function' ? t('hotkeys.resetAllConfirm') : '确定恢复全部快捷键为默认？'))) return;
  writeHotkeyOverrides({});
  hotkeyRecording = null;
  renderHotkeysSettings();
}

function normalizeKey(key) {
  const k = String(key || '').toLowerCase();
  const map = {
    ' ': 'space',
    arrowup: 'up',
    arrowdown: 'down',
    arrowleft: 'left',
    arrowright: 'right',
    escape: 'escape',
    backspace: 'backspace',
    delete: 'delete',
    enter: 'enter',
    tab: 'tab',
    home: 'home',
    end: 'end',
    pageup: 'pageup',
    pagedown: 'pagedown',
    '~': '`',
  };
  return map[k] || k;
}

function parseBinding(binding) {
  const parts = String(binding || '').toLowerCase().split('+').filter(Boolean);
  const mods = new Set(parts.filter((p) => p === 'ctrl' || p === 'alt' || p === 'shift' || p === 'meta'));
  const keyParts = parts.filter((p) => !mods.has(p));
  return {
    ctrl: mods.has('ctrl') || mods.has('meta'),
    alt: mods.has('alt'),
    shift: mods.has('shift'),
    key: keyParts.join('+'),
  };
}

function eventToBinding(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  const key = normalizeKey(e.key);
  if (!key) return null;
  parts.push(key);
  return parts.join('+');
}

function bindingMatchesEvent(binding, e) {
  const b = parseBinding(binding);
  const ctrl = e.ctrlKey || e.metaKey;
  if (b.ctrl !== ctrl) return false;
  if (b.alt !== e.altKey) return false;
  if (b.shift !== e.shiftKey) return false;
  return b.key === normalizeKey(e.key);
}

function isHotkeyInputTarget(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.closest('.monaco-editor')) return true;
  if (el.closest('.xterm')) return true;
  return false;
}

function shouldDispatchHotkey(e, binding) {
  if (!isHotkeyInputTarget(e.target)) return true;
  const b = parseBinding(binding);
  if (b.ctrl || b.alt) return true;
  if (binding === 'escape') return true;
  return false;
}

function formatKeyDisplay(binding) {
  if (!binding) return '—';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || navigator.userAgent.includes('Mac');
  const parts = binding.split('+');
  const labels = parts.map((part) => {
    if (part === 'ctrl') return isMac ? '⌘' : 'Ctrl';
    if (part === 'alt') return isMac ? '⌥' : 'Alt';
    if (part === 'shift') return isMac ? '⇧' : 'Shift';
    if (part === 'escape') return 'Esc';
    if (part === 'space') return 'Space';
    if (part === '`') return '`';
    if (part === ',') return ',';
    if (part === '/') return '/';
    if (part.length === 1) return part.toUpperCase();
    return part;
  });
  return isMac ? labels.join('') : labels.join('+');
}

function getActivePageName() {
  const active = document.querySelector('.page.active');
  return active ? active.id.replace('page-', '') : null;
}

function toggleSidebarHotkey() {
  const app = document.getElementById('app-layout');
  const collapsed = app?.classList.contains('sidebar-collapsed');
  if (typeof setSidebarCollapsed === 'function') setSidebarCollapsed(!collapsed);
}

function closeTopModalHotkey() {
  const modals = [...document.querySelectorAll('.modal:not(.hidden)')];
  if (!modals.length) return false;
  const top = modals[modals.length - 1];
  const closeBtn = top.querySelector('.modal-close, [data-close-settings], [data-close-repo-init]');
  if (top.id === 'settings-modal' && typeof closeSettingsModal === 'function') {
    closeSettingsModal();
    return true;
  }
  if (top.id === 'cursor-settings-modal' && typeof closeCursorSettingsModal === 'function') {
    closeCursorSettingsModal();
    return true;
  }
  if (closeBtn) {
    closeBtn.click();
    return true;
  }
  top.classList.add('hidden');
  return true;
}

function runHotkeyAction(id) {
  switch (id) {
    case 'global.openSettings':
      if (typeof openSettingsModal === 'function') openSettingsModal('account');
      break;
    case 'global.openShortcuts':
      if (typeof openSettingsModal === 'function') openSettingsModal('shortcuts');
      break;
    case 'global.commandPalette':
      if (typeof openCommandPalette === 'function') openCommandPalette();
      break;
    case 'global.toggleSidebar':
      toggleSidebarHotkey();
      break;
    case 'global.goDashboard':
      if (typeof switchPage === 'function') switchPage('dashboard');
      break;
    case 'global.pageNotes':
      if (typeof switchPage === 'function') switchPage('notes');
      break;
    case 'global.pageFiles':
      if (typeof switchPage === 'function') switchPage('files');
      break;
    case 'global.pageRepos':
      if (typeof switchPage === 'function') switchPage('repos');
      break;
    case 'global.pageCode':
      if (typeof switchPage === 'function') switchPage('code');
      break;
    case 'global.pageChatgpt':
      if (typeof switchPage === 'function') switchPage('chatgpt');
      break;
    case 'global.pageApps':
      if (typeof switchPage === 'function') switchPage('apps');
      break;
    case 'global.pageTerminal':
      if (typeof switchPage === 'function') switchPage('terminal');
      break;
    case 'global.pageKnowledge':
      if (typeof switchPage === 'function') switchPage('knowledge');
      break;
    case 'global.pageVault':
      if (typeof switchPage === 'function') switchPage('vault');
      break;
    case 'global.closeModal':
      closeTopModalHotkey();
      break;
    case 'notes.new':
      if (getActivePageName() === 'notes' && typeof addNote === 'function') addNote();
      break;
    case 'notes.togglePreview':
      if (getActivePageName() === 'notes') document.getElementById('note-preview-toggle')?.click();
      break;
    case 'files.newTab':
      if (getActivePageName() === 'files') {
        document.querySelector('#page-files .subtab-add')?.click();
      }
      break;
    case 'files.togglePreview':
      if (getActivePageName() === 'files') {
        document.querySelector('#page-files .subtab-panel.active .files-preview-toggle')?.click();
      }
      break;
    case 'files.goRoot':
      if (getActivePageName() === 'files') {
        document.querySelector('#page-files .subtab-panel.active .files-root')?.click();
      }
      break;
    case 'repos.refresh':
      if (getActivePageName() === 'repos' && typeof loadRepos === 'function') loadRepos();
      break;
    case 'code.save':
      if (getActivePageName() !== 'code') break;
      const saveBtn = document.getElementById('cursor-save-btn');
      if (saveBtn) saveBtn.click();
      break;
    case 'code.toggleChat':
      if (getActivePageName() === 'code') document.getElementById('cursor-chat-toolbar-toggle')?.click();
      break;
    case 'chatgpt.newChat':
      if (getActivePageName() === 'chatgpt') document.getElementById('chatgpt-new-chat')?.click();
      break;
    case 'apps.add':
      if (getActivePageName() === 'apps') document.getElementById('apps-add-btn')?.click();
      break;
    case 'terminal.newTab':
      if (getActivePageName() === 'terminal') document.querySelector('#page-terminal .subtab-add')?.click();
      break;
    case 'knowledge.togglePreview':
      if (getActivePageName() === 'knowledge') document.getElementById('knowledge-preview-toggle')?.click();
      break;
    case 'vault.focusUnlock':
      if (getActivePageName() !== 'vault') break;
      const unlockPanel = document.getElementById('vault-lock-panel');
      if (unlockPanel && !unlockPanel.classList.contains('hidden')) {
        const setup = document.getElementById('vault-setup-fields');
        const focusId = setup && !setup.classList.contains('hidden') ? 'vault-master-new' : 'vault-master-input';
        const el = document.getElementById(focusId);
        if (el) el.focus();
      } else {
        document.getElementById('vault-add-btn')?.focus();
      }
      break;
    default:
      break;
  }
}

function findMatchingHotkeyAction(e) {
  const bindings = getHotkeyBindings();
  for (const def of HOTKEY_DEFS) {
    const binding = bindings[def.id];
    if (!binding) continue;
    if (!bindingMatchesEvent(binding, e)) continue;
    if (!shouldDispatchHotkey(e, binding)) continue;
    return def.id;
  }
  return null;
}

function onGlobalKeydown(e) {
  if (hotkeyRecording) {
    e.preventDefault();
    e.stopPropagation();
    const binding = eventToBinding(e);
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      hotkeyRecording = null;
      renderHotkeysSettings();
      return;
    }
    if (!binding) return;
    void (async () => {
      if (await setHotkeyBinding(hotkeyRecording, binding)) {
        hotkeyRecording = null;
        renderHotkeysSettings();
      }
    })();
    return;
  }

  if (typeof markdownEditorHandlesKeydown === 'function' && markdownEditorHandlesKeydown(e)) {
    return;
  }

  const actionId = findMatchingHotkeyAction(e);
  if (!actionId) return;

  if (actionId === 'global.closeModal') {
    if (closeTopModalHotkey()) {
      e.preventDefault();
      e.stopPropagation();
    }
    return;
  }

  const binding = getBindingForAction(actionId);
  if (binding === 'ctrl+s' && getActivePageName() === 'code') {
    e.preventDefault();
  }
  e.preventDefault();
  e.stopPropagation();
  runHotkeyAction(actionId);
}

function startHotkeyRecording(id) {
  hotkeyRecording = id;
  renderHotkeysSettings();
}

function renderHotkeysSettings() {
  const root = document.getElementById('settings-hotkeys-list');
  if (!root) return;

  const bindings = getHotkeyBindings();
  const byCategory = Object.fromEntries(HOTKEY_CATEGORIES.map((c) => [c.id, []]));
  HOTKEY_DEFS.forEach((def) => {
    if (byCategory[def.category]) byCategory[def.category].push(def);
  });

  root.innerHTML = HOTKEY_CATEGORIES.map((cat) => {
    const defs = byCategory[cat.id] || [];
    if (!defs.length) return '';
    const rows = defs.map((def) => {
      const binding = bindings[def.id] || def.default;
      const recording = hotkeyRecording === def.id;
      const display = recording
        ? (typeof t === 'function' ? t('hotkeys.recording') : '请按下…')
        : formatKeyDisplay(binding);
      return `
        <div class="settings-hotkeys-row" data-hotkey-id="${escapeAttr(def.id)}">
          <span class="settings-hotkey-label">${escapeHtml(t(def.labelKey))}</span>
          <kbd class="settings-hotkey-key${recording ? ' recording' : ''}">${escapeHtml(display)}</kbd>
          <div class="settings-hotkey-actions">
            <button type="button" class="btn btn-sm settings-hotkey-record" data-hotkey-record="${escapeAttr(def.id)}">${escapeHtml(t('hotkeys.change'))}</button>
            <button type="button" class="btn btn-sm settings-hotkey-reset" data-hotkey-reset="${escapeAttr(def.id)}" title="${escapeAttr(t('hotkeys.reset'))}">↺</button>
          </div>
        </div>
      `;
    }).join('');
    return `
      <section class="settings-hotkeys-category">
        <h4 class="settings-hotkeys-category-title">${escapeHtml(t(cat.labelKey))}</h4>
        <div class="settings-hotkeys-rows">${rows}</div>
      </section>
    `;
  }).join('');

  root.querySelectorAll('[data-hotkey-record]').forEach((btn) => {
    btn.addEventListener('click', () => startHotkeyRecording(btn.dataset.hotkeyRecord));
  });
  root.querySelectorAll('[data-hotkey-reset]').forEach((btn) => {
    btn.addEventListener('click', () => resetHotkeyBinding(btn.dataset.hotkeyReset));
  });
}

function bindHotkeysSettingsEvents() {
  if (hotkeysSettingsBound) return;
  hotkeysSettingsBound = true;
  document.getElementById('settings-hotkeys-reset-all')?.addEventListener('click', resetAllHotkeys);
}

function initHotkeys() {
  bindHotkeysSettingsEvents();
  if (hotkeysListenerBound) return;
  hotkeysListenerBound = true;
  document.addEventListener('keydown', onGlobalKeydown, true);
}

document.addEventListener('localechange', () => {
  if (document.getElementById('settings-panel-shortcuts')?.classList.contains('active')) {
    renderHotkeysSettings();
  }
});

initHotkeys();

if (typeof initUserGate === 'function') initUserGate();

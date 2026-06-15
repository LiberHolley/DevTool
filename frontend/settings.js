// --- 设置弹窗：主题、字体、全局选项 ---

const THEME_KEY = 'devtools_theme';
const FONT_SIZE_KEY = 'devtools_font_size';
const FONT_UI_KEY = 'devtools_font_ui';
const FONT_MONO_KEY = 'devtools_font_mono';
const CONFIRM_EXIT_KEY = 'devtools_confirm_exit';
const REDUCE_MOTION_KEY = 'devtools_reduce_motion';

const THEMES = [
  { id: 'light', nameKey: 'theme.light', descKey: 'theme.lightDesc', colors: ['#f6f8fa', '#ffffff', '#0969da'] },
  { id: 'soft', nameKey: 'theme.soft', descKey: 'theme.softDesc', colors: ['#f8f6f3', '#fffdf8', '#0870c4'] },
  { id: 'dark', nameKey: 'theme.dark', descKey: 'theme.darkDesc', colors: ['#0f1117', '#161b22', '#58a6ff'] },
  { id: 'slate', nameKey: 'theme.slate', descKey: 'theme.slateDesc', colors: ['#181a1f', '#1e2128', '#7c8cff'] },
  { id: 'warm', nameKey: 'theme.warm', descKey: 'theme.warmDesc', colors: ['#1a1814', '#221f1a', '#c9984a'] },
  { id: 'contrast', nameKey: 'theme.contrast', descKey: 'theme.contrastDesc', colors: ['#000000', '#141414', '#ffff00'] },
];

const LEGACY_THEME_MAP = {
  blue: 'slate',
};

const DEFAULT_THEME = 'light';

function normalizeThemeId(id) {
  const raw = id || DEFAULT_THEME;
  const mapped = LEGACY_THEME_MAP[raw] || raw;
  return THEMES.some((t) => t.id === mapped) ? mapped : DEFAULT_THEME;
}

const MONO_FONTS = {
  cascadia: '"Cascadia Code", "Fira Code", "Consolas", monospace',
  consolas: 'Consolas, "Courier New", monospace',
  jetbrains: '"JetBrains Mono", "Cascadia Code", monospace',
  source: '"Source Code Pro", "Consolas", monospace',
};

/** 五档界面字号，默认取中间档 md */
const FONT_SIZES = [
  { id: 'xs', px: 12 },
  { id: 'sm', px: 13 },
  { id: 'md', px: 14 },
  { id: 'lg', px: 17 },
  { id: 'xl', px: 20 },
];

const DEFAULT_FONT_SIZE = FONT_SIZES[Math.floor(FONT_SIZES.length / 2)].id;

let settingsBound = false;

function normalizeFontSize(value) {
  if (FONT_SIZES.some(s => s.id === value)) return value;
  return DEFAULT_FONT_SIZE;
}

function getStoredFontSize() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('font_size');
    if (v) return normalizeFontSize(v);
  }
  const raw = localStorage.getItem(FONT_SIZE_KEY);
  if (!raw) return DEFAULT_FONT_SIZE;
  return normalizeFontSize(raw);
}

function readUiBool(lsKey, uiPath, defaultTrue = true) {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal(uiPath);
    if (v === true || v === '1') return true;
    if (v === false || v === '0') return false;
  }
  const raw = localStorage.getItem(lsKey);
  if (raw === '1') return true;
  if (raw === '0') return false;
  return defaultTrue;
}

function readUiString(lsKey, uiPath, fallback) {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal(uiPath);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  const raw = localStorage.getItem(lsKey);
  return raw || fallback;
}

function writeUiString(lsKey, uiPath, value) {
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(uiPath, value);
  }
  localStorage.setItem(lsKey, value);
}

function writeUiBool(lsKey, uiPath, value) {
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(uiPath, value);
  }
  localStorage.setItem(lsKey, value ? '1' : '0');
}

function populateFontSizeSelect() {
  const select = document.getElementById('settings-font-size');
  if (!select) return;
  const current = getStoredFontSize();
  select.innerHTML = FONT_SIZES.map(s => `
    <option value="${escapeAttr(s.id)}" ${s.id === current ? 'selected' : ''}>${escapeHtml(t(`fontSize.${s.id}`))} (${s.px}px)</option>
  `).join('');
}

function getThemeName(id) {
  const theme = THEMES.find((t) => t.id === normalizeThemeId(id));
  return theme ? t(theme.nameKey) : id;
}

function getUiFontSizePx() {
  const id = getStoredFontSize();
  return FONT_SIZES.find(s => s.id === id)?.px || 14;
}

function getUiMonoFontFamily() {
  const fontMono = readUiString(FONT_MONO_KEY, 'font_mono', 'cascadia');
  return MONO_FONTS[fontMono] || MONO_FONTS.cascadia;
}

window.getUiFontSizePx = getUiFontSizePx;
window.getUiMonoFontFamily = getUiMonoFontFamily;

function applyPreferences() {
  const storedTheme = readUiString(THEME_KEY, 'theme', DEFAULT_THEME);
  const theme = normalizeThemeId(storedTheme);
  if (theme !== storedTheme) {
    writeUiString(THEME_KEY, 'theme', theme);
  }
  const fontSize = getStoredFontSize();
  const fontUi = readUiString(FONT_UI_KEY, 'font_ui', 'system');
  const fontMono = readUiString(FONT_MONO_KEY, 'font_mono', 'cascadia');
  const reduceMotion = readUiBool(REDUCE_MOTION_KEY, 'reduce_motion', false);
  const px = getUiFontSizePx();

  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(THEME_KEY, theme);
  document.documentElement.setAttribute('data-font-size', fontSize);
  document.documentElement.setAttribute('data-font-ui', fontUi);
  document.documentElement.setAttribute('data-font-mono', fontMono);
  document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  document.documentElement.style.setProperty('--ui-font-size', `${px}px`);
  document.documentElement.style.fontSize = `${px}px`;

  const monoStack = MONO_FONTS[fontMono] || MONO_FONTS.cascadia;
  document.documentElement.style.setProperty('--font-mono', monoStack);

  if (typeof syncCursorEditorTheme === 'function') syncCursorEditorTheme();
  if (typeof syncKnowledgeEditorTheme === 'function') syncKnowledgeEditorTheme();
  if (typeof syncKnowledgeEditorFontSize === 'function') syncKnowledgeEditorFontSize();
  if (typeof syncCursorEditorFontSize === 'function') syncCursorEditorFontSize();
  if (typeof applyTerminalThemes === 'function') applyTerminalThemes();
  if (typeof fitAllTerminals === 'function') fitAllTerminals();
}

function shouldConfirmExit() {
  return readUiBool(CONFIRM_EXIT_KEY, 'confirm_exit', true);
}

function openSettingsModal(tab = 'account') {
  const modal = document.getElementById('settings-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  switchSettingsTab(tab);
}

function closeSettingsModal() {
  document.getElementById('settings-modal')?.classList.add('hidden');
}

function switchSettingsTab(tab) {
  document.querySelectorAll('.settings-tab').forEach(btn => {
    const active = btn.dataset.settingsTab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  document.querySelectorAll('.settings-tab-panel').forEach(panel => {
    const id = panel.id.replace('settings-panel-', '');
    panel.classList.toggle('hidden', id !== tab);
    panel.classList.toggle('active', id === tab);
  });

  if (tab === 'account' && typeof loadUserSettingsData === 'function') {
    loadUserSettingsData();
  }
  if (tab === 'appearance') {
    syncAppearanceControls();
    renderThemeGrid();
  }
  if (tab === 'global') {
    refreshGlobalSettingsPanel();
  }
  if (tab === 'shortcuts') {
    if (typeof renderHotkeysSettings === 'function') renderHotkeysSettings();
  }
  if (tab === 'about') {
    refreshAboutPanel();
  }
}

function renderThemeGrid() {
  const grid = document.getElementById('settings-theme-grid');
  if (!grid) return;
  const current = normalizeThemeId(readUiString(THEME_KEY, 'theme', DEFAULT_THEME));

  grid.innerHTML = THEMES.map((theme) => `
    <button type="button" class="settings-theme-card ${theme.id === current ? 'active' : ''}" data-theme-id="${escapeAttr(theme.id)}">
      <span class="settings-theme-swatches">
        ${theme.colors.map(c => `<span class="settings-theme-swatch" style="background:${c}"></span>`).join('')}
      </span>
      <span class="settings-theme-name">${escapeHtml(t(theme.nameKey))}</span>
      <span class="settings-theme-desc">${escapeHtml(t(theme.descKey))}</span>
    </button>
  `).join('');

  grid.querySelectorAll('.settings-theme-card').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = normalizeThemeId(btn.dataset.themeId);
      writeUiString(THEME_KEY, 'theme', id);
      applyPreferences();
      grid.querySelectorAll('.settings-theme-card').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const themeEl = document.getElementById('settings-current-theme');
      if (themeEl) themeEl.textContent = getThemeName(id);
    });
  });
}

function syncAppearanceControls() {
  const sizeEl = document.getElementById('settings-font-size');
  const uiEl = document.getElementById('settings-font-ui');
  const monoEl = document.getElementById('settings-font-mono');
  populateFontSizeSelect();
  if (sizeEl) sizeEl.value = getStoredFontSize();
  if (uiEl) uiEl.value = readUiString(FONT_UI_KEY, 'font_ui', 'system');
  if (monoEl) monoEl.value = readUiString(FONT_MONO_KEY, 'font_mono', 'cascadia');
}

function refreshGlobalSettingsPanel() {
  const restoreEl = document.getElementById('settings-restore-page');
  const confirmEl = document.getElementById('settings-confirm-exit');
  const sidebarEl = document.getElementById('settings-sidebar-collapsed');
  const motionEl = document.getElementById('settings-reduce-motion');

  if (restoreEl) restoreEl.checked = shouldRestoreActivePage();
  if (confirmEl) confirmEl.checked = shouldConfirmExit();
  if (sidebarEl) {
    sidebarEl.checked = readUiBool('devtools_sidebar_collapsed', 'sidebar_collapsed', false);
  }
  if (motionEl) {
    motionEl.checked = readUiBool(REDUCE_MOTION_KEY, 'reduce_motion', false);
  }
  loadBackupSettings();
  loadLanSettings();
  const promptsEl = document.getElementById('settings-cursor-prompts');
  if (promptsEl && typeof window.getCursorPromptsSettingsText === 'function') {
    promptsEl.value = window.getCursorPromptsSettingsText();
  }
}

async function loadBackupSettings() {
  const statusEl = document.getElementById('settings-backup-status');
  try {
    const cfg = await api('/backup/config');
    const enabledEl = document.getElementById('settings-backup-enabled');
    const destEl = document.getElementById('settings-backup-dest');
    const intervalEl = document.getElementById('settings-backup-interval');
    const keepEl = document.getElementById('settings-backup-keep');
    if (enabledEl) enabledEl.checked = Boolean(cfg.enabled);
    if (destEl) destEl.value = cfg.destination || '';
    if (intervalEl) intervalEl.value = cfg.interval_hours || 24;
    if (keepEl) keepEl.value = cfg.keep_count || 7;
    if (statusEl) {
      const last = cfg.last_run_at ? formatDashboardDate(cfg.last_run_at) : '从未';
      const st = cfg.last_status || '—';
      statusEl.textContent = `上次备份：${last} · 状态：${st}`;
    }
  } catch (e) {
    if (statusEl) statusEl.textContent = `加载失败: ${e.message}`;
  }
}

async function saveBackupSettings() {
  const statusEl = document.getElementById('settings-backup-status');
  const body = {
    enabled: document.getElementById('settings-backup-enabled')?.checked || false,
    destination: document.getElementById('settings-backup-dest')?.value?.trim() || '',
    interval_hours: Number(document.getElementById('settings-backup-interval')?.value) || 24,
    keep_count: Number(document.getElementById('settings-backup-keep')?.value) || 7,
  };
  try {
    const cfg = await api('/backup/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (statusEl) {
      const last = cfg.last_run_at ? formatDashboardDate(cfg.last_run_at) : '从未';
      statusEl.textContent = `已保存 · 上次备份：${last}`;
    }
  } catch (e) {
    if (statusEl) statusEl.textContent = `保存失败: ${e.message}`;
  }
}

async function runBackupNow() {
  const statusEl = document.getElementById('settings-backup-status');
  if (statusEl) statusEl.textContent = '正在备份…';
  try {
    const result = await api('/backup/run', { method: 'POST' });
    if (statusEl) statusEl.textContent = `备份完成：${result.path || result.target || '成功'}`;
    loadBackupSettings();
  } catch (e) {
    if (statusEl) statusEl.textContent = `备份失败: ${e.message}`;
  }
}

function saveCursorPromptsSettings() {
  const text = document.getElementById('settings-cursor-prompts')?.value ?? '';
  if (typeof window.saveCursorPromptsFromSettingsText === 'function') {
    window.saveCursorPromptsFromSettingsText(text);
  }
}

async function loadLanSettings() {
  try {
    const data = await api('/lan/status');
    const listEl = document.getElementById('settings-lan-whitelist');
    if (listEl && Array.isArray(data.allowed_ips)) {
      listEl.value = data.allowed_ips.join('\n');
    }
  } catch {
    /* 非局域网模式可能不可用 */
  }
}

async function saveLanSettings() {
  const pin = document.getElementById('settings-lan-pin')?.value || '';
  const raw = document.getElementById('settings-lan-whitelist')?.value || '';
  const allowed_ips = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const body = { allowed_ips };
  if (pin.trim()) body.new_pin = pin.trim();
  try {
    await api('/lan/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const pinEl = document.getElementById('settings-lan-pin');
    if (pinEl) pinEl.value = '';
    await showAlert('局域网设置已保存');
  } catch (e) {
    await showAlert(`保存失败: ${e.message}`);
  }
}

async function regenerateLanPin() {
  if (!(await showConfirm('将生成新的 6 位局域网 PIN，旧 PIN 与已连接设备会失效。继续？'))) return;
  try {
    const data = await api('/lan/regenerate-pin', { method: 'POST' });
    const pin = data?.pin || '';
    await showAlert(pin
      ? `新 PIN 已生成（请妥善保存，关闭后无法再次查看）：\n\n${pin}`
      : 'PIN 已重新生成');
  } catch (e) {
    await showAlert(`生成失败: ${e.message}`);
  }
}

function renderAboutValue(item) {
  const value = item.value;
  if (value === null || value === undefined || value === '') {
    return '<dd>—</dd>';
  }
  const text = String(value);
  if (item.key === 'homepage' || item.key === 'repository') {
    if (/^https?:\/\//i.test(text)) {
      return `<dd><a href="${escapeAttr(text)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a></dd>`;
    }
  }
  if (item.mono) {
    return `<dd class="settings-mono">${escapeHtml(text)}</dd>`;
  }
  return `<dd class="settings-info-text">${escapeHtml(text)}</dd>`;
}

function renderAboutList(items, sourceFile) {
  const dl = document.getElementById('settings-about-list');
  if (!dl) return;

  const configRows = (items || []).map(item => `
    <div class="settings-info-row">
      <dt>${escapeHtml(item.label)}</dt>
      ${renderAboutValue(item)}
    </div>
  `).join('');

  const runtimeRows = `
    <div class="settings-info-row settings-section-divider-row">
      <dt>配置文件</dt>
      <dd class="settings-mono">${escapeHtml(sourceFile || 'app_config.json')}</dd>
    </div>
    <div class="settings-info-row">
      <dt>后端地址</dt>
      <dd id="settings-api-url" class="settings-mono">—</dd>
    </div>
    <div class="settings-info-row">
      <dt>当前主题</dt>
      <dd id="settings-current-theme">—</dd>
    </div>
  `;

  dl.innerHTML = configRows + runtimeRows;
}

async function refreshAboutPanel() {
  const dl = document.getElementById('settings-about-list');
  if (dl) {
    dl.innerHTML = '<div class="settings-info-row settings-about-loading"><dd>加载中…</dd></div>';
  }

  try {
    const data = await api('/app-config');
    renderAboutList(data.items, data.source_file);
  } catch (err) {
    if (dl) {
      dl.innerHTML = `<div class="settings-info-row"><dd class="settings-about-error">加载配置失败: ${escapeHtml(err.message)}</dd></div>`;
    }
  }

  const urlEl = document.getElementById('settings-api-url');
  const themeEl = document.getElementById('settings-current-theme');
  if (urlEl) urlEl.textContent = `${window.location.origin}${typeof API === 'string' ? API : '/api'}`;
  if (themeEl) themeEl.textContent = getThemeName(readUiString(THEME_KEY, 'theme', DEFAULT_THEME));
}

async function clearUiCache() {
  if (!(await showConfirm('确定清除界面缓存？\n将重置记住的页面、子标签等界面状态，不会删除账号与项目数据。'))) return;

  const preserve = new Set([
    THEME_KEY, FONT_SIZE_KEY, FONT_UI_KEY, FONT_MONO_KEY,
    RESTORE_PAGE_KEY, CONFIRM_EXIT_KEY, REDUCE_MOTION_KEY,
    'devtools_sidebar_collapsed',
    'devtools_hotkeys',
    SESSION_TOKEN_KEY,
  ]);

  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (preserve.has(key)) continue;
    if (key.startsWith('devtools_')) keysToRemove.push(key);
  }
  keysToRemove.forEach(k => localStorage.removeItem(k));

  if (typeof resetUiStateOnServer === 'function') {
    resetUiStateOnServer();
  }

  await showAlert('界面缓存已清除，刷新页面后生效。');
}

function bindSettingsEvents() {
  if (settingsBound) return;
  settingsBound = true;

  document.querySelectorAll('[data-close-settings]').forEach(el => {
    el.addEventListener('click', closeSettingsModal);
  });

  document.querySelectorAll('.settings-tab').forEach(btn => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab));
  });

  document.getElementById('settings-font-size')?.addEventListener('change', (e) => {
    const size = normalizeFontSize(e.target.value);
    writeUiString(FONT_SIZE_KEY, 'font_size', size);
    applyPreferences();
  });

  populateFontSizeSelect();

  document.getElementById('settings-font-ui')?.addEventListener('change', (e) => {
    writeUiString(FONT_UI_KEY, 'font_ui', e.target.value);
    applyPreferences();
  });

  document.getElementById('settings-font-mono')?.addEventListener('change', (e) => {
    writeUiString(FONT_MONO_KEY, 'font_mono', e.target.value);
    applyPreferences();
  });

  document.getElementById('settings-restore-page')?.addEventListener('change', (e) => {
    writeUiBool(RESTORE_PAGE_KEY, 'restore_page', e.target.checked);
  });

  document.getElementById('settings-confirm-exit')?.addEventListener('change', (e) => {
    writeUiBool(CONFIRM_EXIT_KEY, 'confirm_exit', e.target.checked);
  });

  document.getElementById('settings-sidebar-collapsed')?.addEventListener('change', (e) => {
    if (typeof setSidebarCollapsed === 'function') {
      setSidebarCollapsed(e.target.checked);
    }
  });

  document.getElementById('settings-reduce-motion')?.addEventListener('change', (e) => {
    writeUiBool(REDUCE_MOTION_KEY, 'reduce_motion', e.target.checked);
    applyPreferences();
  });

  document.getElementById('settings-clear-cache-btn')?.addEventListener('click', clearUiCache);
  document.getElementById('settings-backup-save-btn')?.addEventListener('click', saveBackupSettings);
  document.getElementById('settings-backup-run-btn')?.addEventListener('click', runBackupNow);
  document.getElementById('settings-cursor-prompts-save-btn')?.addEventListener('click', saveCursorPromptsSettings);
  document.getElementById('settings-lan-save-btn')?.addEventListener('click', saveLanSettings);
  document.getElementById('settings-lan-regenerate-btn')?.addEventListener('click', regenerateLanPin);

  document.addEventListener('keydown', (e) => {
    const modal = document.getElementById('settings-modal');
    if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeSettingsModal();
    }
  });

  renderThemeGrid();
}

document.addEventListener('localechange', () => {
  populateFontSizeSelect();
  renderThemeGrid();
  const themeEl = document.getElementById('settings-current-theme');
  if (themeEl) themeEl.textContent = getThemeName(readUiString(THEME_KEY, 'theme', DEFAULT_THEME));
});

applyPreferences();
bindSettingsEvents();

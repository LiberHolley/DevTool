// --- 设置弹窗：主题、字体、全局选项 ---

const THEME_KEY = 'devtools_theme';
const FONT_SIZE_KEY = 'devtools_font_size';
const FONT_UI_KEY = 'devtools_font_ui';
const FONT_MONO_KEY = 'devtools_font_mono';
const CONFIRM_EXIT_KEY = 'devtools_confirm_exit';
const REDUCE_MOTION_KEY = 'devtools_reduce_motion';

const THEMES = [
  { id: 'dark', name: '深色', desc: '经典暗色，适合夜间与低光环境', colors: ['#0f1117', '#161b22', '#58a6ff'] },
  { id: 'slate', name: '石墨', desc: '灰蓝暗色，沉稳低调', colors: ['#181a1f', '#1e2128', '#7c8cff'] },
  { id: 'light', name: '明亮', desc: '标准浅色，清晰干净', colors: ['#f6f8fa', '#ffffff', '#0969da'] },
  { id: 'soft', name: '柔和白', desc: '偏暖浅色，减少刺眼白光', colors: ['#f8f6f3', '#fffdf8', '#0870c4'] },
  { id: 'warm', name: '护眼暖色', desc: '暖调暗色，长时间浏览更舒适', colors: ['#1a1814', '#221f1a', '#c9984a'] },
  { id: 'contrast', name: '高对比度', desc: '黑白高对比，强化文字与边界', colors: ['#000000', '#141414', '#ffff00'] },
];

const LEGACY_THEME_MAP = {
  blue: 'slate',
};

function normalizeThemeId(id) {
  const raw = id || 'dark';
  const mapped = LEGACY_THEME_MAP[raw] || raw;
  return THEMES.some((t) => t.id === mapped) ? mapped : 'dark';
}

const MONO_FONTS = {
  cascadia: '"Cascadia Code", "Fira Code", "Consolas", monospace',
  consolas: 'Consolas, "Courier New", monospace',
  jetbrains: '"JetBrains Mono", "Cascadia Code", monospace',
  source: '"Source Code Pro", "Consolas", monospace',
};

/** 五档界面字号，默认取中间档 md */
const FONT_SIZES = [
  { id: 'xs', label: '特小', px: 12 },
  { id: 'sm', label: '较小', px: 13 },
  { id: 'md', label: '标准', px: 14 },
  { id: 'lg', label: '较大', px: 17 },
  { id: 'xl', label: '特大', px: 20 },
];

const DEFAULT_FONT_SIZE = FONT_SIZES[Math.floor(FONT_SIZES.length / 2)].id;

let settingsBound = false;

function normalizeFontSize(value) {
  if (FONT_SIZES.some(s => s.id === value)) return value;
  return DEFAULT_FONT_SIZE;
}

function getStoredFontSize() {
  const raw = localStorage.getItem(FONT_SIZE_KEY);
  if (!raw) return DEFAULT_FONT_SIZE;
  return normalizeFontSize(raw);
}

function populateFontSizeSelect() {
  const select = document.getElementById('settings-font-size');
  if (!select) return;
  const current = getStoredFontSize();
  select.innerHTML = FONT_SIZES.map(s => `
    <option value="${escapeAttr(s.id)}" ${s.id === current ? 'selected' : ''}>${escapeHtml(s.label)} (${s.px}px)</option>
  `).join('');
}

function getThemeName(id) {
  return THEMES.find((t) => t.id === normalizeThemeId(id))?.name || id;
}

function getUiFontSizePx() {
  const id = getStoredFontSize();
  return FONT_SIZES.find(s => s.id === id)?.px || 14;
}

function applyPreferences() {
  const storedTheme = localStorage.getItem(THEME_KEY) || 'dark';
  const theme = normalizeThemeId(storedTheme);
  if (theme !== storedTheme) {
    localStorage.setItem(THEME_KEY, theme);
  }
  const fontSize = getStoredFontSize();
  const fontUi = localStorage.getItem(FONT_UI_KEY) || 'system';
  const fontMono = localStorage.getItem(FONT_MONO_KEY) || 'cascadia';
  const reduceMotion = localStorage.getItem(REDUCE_MOTION_KEY) === '1';
  const px = getUiFontSizePx();

  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-font-size', fontSize);
  document.documentElement.setAttribute('data-font-ui', fontUi);
  document.documentElement.setAttribute('data-font-mono', fontMono);
  document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  document.documentElement.style.setProperty('--ui-font-size', `${px}px`);
  document.documentElement.style.fontSize = `${px}px`;

  const monoStack = MONO_FONTS[fontMono] || MONO_FONTS.cascadia;
  document.documentElement.style.setProperty('--font-mono', monoStack);

  if (typeof syncCursorEditorTheme === 'function') syncCursorEditorTheme();
  if (typeof syncCursorEditorFontSize === 'function') syncCursorEditorFontSize();
}

function shouldConfirmExit() {
  return localStorage.getItem(CONFIRM_EXIT_KEY) !== '0';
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
  if (tab === 'about') {
    refreshAboutPanel();
  }
}

function renderThemeGrid() {
  const grid = document.getElementById('settings-theme-grid');
  if (!grid) return;
  const current = normalizeThemeId(localStorage.getItem(THEME_KEY) || 'dark');

  grid.innerHTML = THEMES.map(t => `
    <button type="button" class="settings-theme-card ${t.id === current ? 'active' : ''}" data-theme-id="${escapeAttr(t.id)}">
      <span class="settings-theme-swatches">
        ${t.colors.map(c => `<span class="settings-theme-swatch" style="background:${c}"></span>`).join('')}
      </span>
      <span class="settings-theme-name">${escapeHtml(t.name)}</span>
      <span class="settings-theme-desc">${escapeHtml(t.desc)}</span>
    </button>
  `).join('');

  grid.querySelectorAll('.settings-theme-card').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = normalizeThemeId(btn.dataset.themeId);
      localStorage.setItem(THEME_KEY, id);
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
  if (uiEl) uiEl.value = localStorage.getItem(FONT_UI_KEY) || 'system';
  if (monoEl) monoEl.value = localStorage.getItem(FONT_MONO_KEY) || 'cascadia';
}

function refreshGlobalSettingsPanel() {
  const restoreEl = document.getElementById('settings-restore-page');
  const confirmEl = document.getElementById('settings-confirm-exit');
  const sidebarEl = document.getElementById('settings-sidebar-collapsed');
  const motionEl = document.getElementById('settings-reduce-motion');

  if (restoreEl) restoreEl.checked = shouldRestoreActivePage();
  if (confirmEl) confirmEl.checked = shouldConfirmExit();
  if (sidebarEl) {
    sidebarEl.checked = localStorage.getItem('devtools_sidebar_collapsed') === '1';
  }
  if (motionEl) {
    motionEl.checked = localStorage.getItem(REDUCE_MOTION_KEY) === '1';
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
  if (themeEl) themeEl.textContent = getThemeName(localStorage.getItem(THEME_KEY) || 'dark');
}

function clearUiCache() {
  if (!confirm('确定清除界面缓存？\n将重置记住的页面、子标签等本地状态，不会删除账号与项目数据。')) return;

  const preserve = new Set([
    THEME_KEY, FONT_SIZE_KEY, FONT_UI_KEY, FONT_MONO_KEY,
    RESTORE_PAGE_KEY, CONFIRM_EXIT_KEY, REDUCE_MOTION_KEY,
    'devtools_sidebar_collapsed',
  ]);

  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (preserve.has(key)) continue;
    if (key.startsWith('devtools_')) keysToRemove.push(key);
  }
  keysToRemove.forEach(k => localStorage.removeItem(k));

  alert('界面缓存已清除，刷新页面后生效。');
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
    localStorage.setItem(FONT_SIZE_KEY, size);
    applyPreferences();
  });

  populateFontSizeSelect();

  document.getElementById('settings-font-ui')?.addEventListener('change', (e) => {
    localStorage.setItem(FONT_UI_KEY, e.target.value);
    applyPreferences();
  });

  document.getElementById('settings-font-mono')?.addEventListener('change', (e) => {
    localStorage.setItem(FONT_MONO_KEY, e.target.value);
    applyPreferences();
  });

  document.getElementById('settings-restore-page')?.addEventListener('change', (e) => {
    localStorage.setItem(RESTORE_PAGE_KEY, e.target.checked ? '1' : '0');
  });

  document.getElementById('settings-confirm-exit')?.addEventListener('change', (e) => {
    localStorage.setItem(CONFIRM_EXIT_KEY, e.target.checked ? '1' : '0');
  });

  document.getElementById('settings-sidebar-collapsed')?.addEventListener('change', (e) => {
    if (typeof setSidebarCollapsed === 'function') {
      setSidebarCollapsed(e.target.checked);
    }
  });

  document.getElementById('settings-reduce-motion')?.addEventListener('change', (e) => {
    localStorage.setItem(REDUCE_MOTION_KEY, e.target.checked ? '1' : '0');
    applyPreferences();
  });

  document.getElementById('settings-clear-cache-btn')?.addEventListener('click', clearUiCache);

  document.addEventListener('keydown', (e) => {
    const modal = document.getElementById('settings-modal');
    if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeSettingsModal();
    }
  });

  renderThemeGrid();
}

applyPreferences();
bindSettingsEvents();

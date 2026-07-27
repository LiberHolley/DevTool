// --- 设置弹窗：主题、字体、全局选项 ---

const THEME_KEY = 'devtools_theme';
const FONT_SIZE_KEY = 'devtools_font_size';
const FONT_ID_KEY = 'devtools_font_id';
const FONT_UI_KEY = 'devtools_font_ui';
const FONT_MONO_KEY = 'devtools_font_mono';
const CONFIRM_EXIT_KEY = 'devtools_confirm_exit';
const REDUCE_MOTION_KEY = 'devtools_reduce_motion';
const BACKGROUND_KEY = 'devtools_background';
const BACKGROUND_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const SELECTED_FONT_STYLE_ID = 'devtool-selected-font-face';
const FONT_PREVIEW_STYLE_ID = 'devtool-font-preview-faces';
const SELECTED_FONT_FAMILY = 'DevToolSelectedFont';
const DEFAULT_FONT_ID = 'default';
const DEFAULT_FONT_FAMILY = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const BASE_UI_FONT_PX = 14;

const DEFAULT_BACKGROUNDS = [
  { id: 'velis.png', fileName: 'Velis.png', isGlobalDefault: true, url: '/assets/backgrounds/defaults/Velis.png' },
  { id: 'blockearth.png', fileName: 'BlockEarth.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/BlockEarth.png' },
  { id: 'car.png', fileName: 'Car.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/Car.png' },
  { id: 'couple.png', fileName: 'Couple.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/Couple.png' },
  { id: 'dreamcore.png', fileName: 'Dreamcore.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/Dreamcore.png' },
  { id: 'galaxy.png', fileName: 'Galaxy.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/Galaxy.png' },
  { id: 'inkwashpainting.png', fileName: 'InkWashPainting.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/InkWashPainting.png' },
  { id: 'island.png', fileName: 'Island.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/Island.png' },
  { id: 'middleages.png', fileName: 'MiddleAges.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/MiddleAges.png' },
  { id: 'oilpainting.png', fileName: 'OilPainting.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/OilPainting.png' },
  { id: 'scavenger.png', fileName: 'Scavenger.png', isGlobalDefault: false, url: '/assets/backgrounds/defaults/Scavenger.png' }
];

const BACKGROUND_INITIALIZED_KEY = 'devtools_background_initialized';

const THEMES = [
  { id: 'velis', nameKey: 'theme.velis', descKey: 'theme.velisDesc', colors: ['#080b18', '#11142a', '#00e5ff'] },
  { id: 'contrast', nameKey: 'theme.contrast', descKey: 'theme.contrastDesc', colors: ['#000000', '#141414', '#ffff00'] },
];

const LEGACY_THEME_MAP = {
  blue: 'velis',
  light: 'velis',
  soft: 'velis',
  dark: 'velis',
  slate: 'velis',
  warm: 'velis',
};

const DEFAULT_THEME = 'velis';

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

/** 与 Velis 一致：小 / 中 / 大（相对 14px 的缩放） */
const FONT_SIZES = [
  { id: 'small', labelKey: 'fontSize.small', label: '小', scale: 0.875 },
  { id: 'medium', labelKey: 'fontSize.medium', label: '中', scale: 1 },
  { id: 'large', labelKey: 'fontSize.large', label: '大', scale: 1.15 },
];

const DEFAULT_FONT_SIZE = 'medium';
const LEGACY_FONT_SIZE_MAP = { xs: 'small', sm: 'small', md: 'medium', lg: 'large', xl: 'large' };

let settingsBound = false;
let customBackgroundFiles = [];
let fontCatalog = [];
let fontDropdownOpen = false;
let selectedFontStyleKey = '';

const WALLPAPER_BLUR_MAX = 24;
const WALLPAPER_BLUR_DEFAULT = 0;
const WALLPAPER_TRANSPARENCY_DEFAULT = 50;
const POPUP_OPACITY_DEFAULT = 50;
const POPUP_OPACITY_MIN = 50;
const POPUP_TRANSPARENCY_DEFAULT = 100 - POPUP_OPACITY_DEFAULT;
const POPUP_TRANSPARENCY_MAX = 100 - POPUP_OPACITY_MIN;
const POPUP_GLASS_OFFSET = 6;

function isLightWallpaperTheme() {
  return false;
}

/** 壁纸背景下高对比度文字色（实心 rgb，避免半透明发灰） */
function getWallpaperContrastTextColors(isLight) {
  if (isLight) {
    return {
      primary: 'rgb(20, 20, 20)',
      secondary: 'rgb(38, 38, 38)',
      muted: 'rgb(72, 72, 72)',
    };
  }
  return {
    primary: 'rgb(250, 250, 250)',
    secondary: 'rgb(228, 228, 228)',
    muted: 'rgb(190, 190, 190)',
  };
}

/** 从通透度推导各层参数（与 Velis applyAppearance 一致） */
function computeWallpaperEffectFromTransparency(transparency) {
  const t = clampOpacityPercent(transparency, WALLPAPER_TRANSPARENCY_DEFAULT) / 100;
  const isDarkBg = true;
  const surfaceOpacity = Math.max(0, Math.round(100 - t * 100));
  const overlayOpacity = Math.round((1 - t) ** 2 * 18);
  const overlayTint = Math.round((isDarkBg ? -1 : 1) * (1 - t) * t * 50);
  const textContrastMix = Math.round(t * 100);
  const textContrast = getWallpaperContrastTextColors(false);
  return {
    surfaceOpacity,
    overlayOpacity,
    overlayTint,
    textContrastMix,
    textContrast,
    textOpacity: 100,
  };
}

function deriveTransparencyFromLegacy(value) {
  if (value?.transparency != null) {
    return clampOpacityPercent(value.transparency, WALLPAPER_TRANSPARENCY_DEFAULT);
  }
  const surface = clampOpacityPercent(value?.surfaceOpacity, 92);
  return clampOpacityPercent(Math.round((100 - surface) / 0.94), WALLPAPER_TRANSPARENCY_DEFAULT);
}

function normalizeBackgroundBlur(value) {
  if (value?.blur === false || value?.blurPx === 0) return 0;
  if (value?.blur === true) return WALLPAPER_BLUR_DEFAULT;
  const px = clampBlurPx(value?.blurPx, 0);
  return px > 0 ? px : 0;
}

function getDefaultBackgroundById(id) {
  if (!id) return null;
  const key = String(id).toLowerCase();
  return DEFAULT_BACKGROUNDS.find((item) => item.id === key || item.fileName.toLowerCase() === key) || null;
}

function getGlobalDefaultBackground() {
  return DEFAULT_BACKGROUNDS.find((item) => item.isGlobalDefault) || DEFAULT_BACKGROUNDS[0] || null;
}

function normalizeBackground(value) {
  const transparency = deriveTransparencyFromLegacy(value);
  const blurPx = normalizeBackgroundBlur(value);
  const effect = computeWallpaperEffectFromTransparency(transparency);
  const wallpaperFields = {
    transparency,
    blurPx,
    popupTransparency: POPUP_TRANSPARENCY_DEFAULT,
    surfaceOpacity: effect.surfaceOpacity,
    textOpacity: effect.textOpacity,
    overlayOpacity: effect.overlayOpacity,
    overlayTint: effect.overlayTint,
    dimOpacity: effect.overlayOpacity,
  };
  if (!value || typeof value !== 'object') {
    return { type: 'none', ...wallpaperFields };
  }
  if ((value.type === 'default' || value.type === 'preset') && value.id) {
    const item = getDefaultBackgroundById(value.id);
    if (item) return { type: 'default', id: item.id, ...wallpaperFields };
  }
  if (value.type === 'custom' && value.id && typeof value.id === 'string') {
    return { type: 'custom', id: value.id, ...wallpaperFields };
  }
  return { type: 'none', ...wallpaperFields };
}

function clampOpacityPercent(value, fallback = 100) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, n));
}

function clampBlurPx(value, fallback = 0) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(WALLPAPER_BLUR_MAX, n));
}

function blurPxToPercent(blurPx) {
  const px = clampBlurPx(blurPx, 0);
  return Math.round((px / WALLPAPER_BLUR_MAX) * 100);
}

function blurPercentToPx(percent) {
  const p = clampOpacityPercent(percent, 0);
  return Math.round((p / 100) * WALLPAPER_BLUR_MAX);
}

function formatBlurPercentLabel(percent) {
  return `${clampOpacityPercent(percent, 0)}%`;
}

function clampOverlayTint(value, fallback = 0) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-100, Math.min(100, n));
}

const WALLPAPER_SURFACE_THEME_VARS = [
  'bg-primary', 'bg-secondary', 'bg-tertiary', 'bg-title', 'bg-hover',
  'surface-panel', 'surface-base', 'surface-raised', 'surface-hover', 'surface-accent-soft',
];

const WALLPAPER_TEXT_THEME_VARS = ['text-primary', 'text-secondary', 'text-muted'];

function readBackgroundSettings() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('background');
    if (v !== undefined && v !== null) return normalizeBackground(v);
    return normalizeBackground({ type: 'none' });
  }
  try {
    const raw = localStorage.getItem(BACKGROUND_KEY);
    if (raw) return normalizeBackground(JSON.parse(raw));
  } catch { /* ignore */ }
  return normalizeBackground({ type: 'none' });
}

function writeBackgroundSettings(bg) {
  const current = readBackgroundSettings();
  const merged = { ...current, ...bg };
  const normalized = normalizeBackground(merged);
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('background', normalized);
  }
  localStorage.setItem(BACKGROUND_KEY, JSON.stringify(normalized));
}


function isBackgroundInitialized() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('default_background_initialized');
    if (v === true || v === false) return v;
  }
  return localStorage.getItem(BACKGROUND_INITIALIZED_KEY) === '1';
}

function markBackgroundInitialized() {
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('default_background_initialized', true);
  }
  localStorage.setItem(BACKGROUND_INITIALIZED_KEY, '1');
}

/** 首次使用：自动选中与 Velis 相同的默认壁纸 */
function ensureDefaultBackground() {
  const bg = readBackgroundSettings();
  if (bg.type !== 'none') {
    markBackgroundInitialized();
    return;
  }
  if (isBackgroundInitialized()) return;
  const item = getGlobalDefaultBackground();
  if (!item) {
    markBackgroundInitialized();
    return;
  }
  writeBackgroundSettings({
    type: 'default',
    id: item.id,
    transparency: WALLPAPER_TRANSPARENCY_DEFAULT,
    blurPx: 0,
  });
  markBackgroundInitialized();
}

function writeBackgroundOpacity(partial) {
  writeBackgroundSettings(partial);
  applyWallpaper();
}

function cacheThemeVarsForWallpaper(root) {
  const htmlStyle = getComputedStyle(document.documentElement);
  WALLPAPER_SURFACE_THEME_VARS.forEach((name) => {
    root.style.setProperty(`--theme-${name}`, htmlStyle.getPropertyValue(`--${name}`).trim());
  });
  WALLPAPER_TEXT_THEME_VARS.forEach((name) => {
    root.style.setProperty(`--theme-${name}`, htmlStyle.getPropertyValue(`--${name}`).trim());
  });
  root.style.setProperty('--theme-accent', htmlStyle.getPropertyValue('--accent').trim());
}

function clearWallpaperTextContrastVars(el) {
  el.style.removeProperty('--wp-text-contrast-mix');
  el.style.removeProperty('--wp-text-primary');
  el.style.removeProperty('--wp-text-secondary');
  el.style.removeProperty('--wp-text-muted');
}

let wallpaperColorProbe = null;

function parseCssColorToRgb(colorStr) {
  if (!colorStr) return null;
  if (!wallpaperColorProbe) {
    wallpaperColorProbe = document.createElement('span');
    wallpaperColorProbe.style.cssText = 'position:fixed;left:-9999px;visibility:hidden;pointer-events:none';
    document.body.appendChild(wallpaperColorProbe);
  }
  wallpaperColorProbe.style.color = colorStr;
  const computed = getComputedStyle(wallpaperColorProbe).color;
  const m = computed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return null;
  return { r: +m[1], g: +m[2], b: +m[3] };
}

function blendWallpaperTextColor(themeColorStr, contrastColorStr, mixPercent) {
  const theme = parseCssColorToRgb(themeColorStr);
  const contrast = parseCssColorToRgb(contrastColorStr);
  if (!contrast) return contrastColorStr;
  if (!theme || mixPercent <= 0) return themeColorStr;
  if (mixPercent >= 100) return contrastColorStr;
  const t = mixPercent / 100;
  const r = Math.round(theme.r * (1 - t) + contrast.r * t);
  const g = Math.round(theme.g * (1 - t) + contrast.g * t);
  const b = Math.round(theme.b * (1 - t) + contrast.b * t);
  return `rgb(${r}, ${g}, ${b})`;
}

function applyWallpaperTextContrastVars(el, effect) {
  if (!effect?.textContrast) return;
  const mix = effect.textContrastMix;
  el.style.setProperty('--wp-text-contrast-mix', `${mix}%`);
  const htmlStyle = getComputedStyle(document.documentElement);
  const themePrimary = el.style.getPropertyValue('--theme-text-primary').trim()
    || htmlStyle.getPropertyValue('--text-primary').trim();
  const themeSecondary = el.style.getPropertyValue('--theme-text-secondary').trim()
    || htmlStyle.getPropertyValue('--text-secondary').trim();
  const themeMuted = el.style.getPropertyValue('--theme-text-muted').trim()
    || htmlStyle.getPropertyValue('--text-muted').trim();
  el.style.setProperty(
    '--wp-text-primary',
    blendWallpaperTextColor(themePrimary, effect.textContrast.primary, mix),
  );
  el.style.setProperty(
    '--wp-text-secondary',
    blendWallpaperTextColor(themeSecondary, effect.textContrast.secondary, mix),
  );
  el.style.setProperty(
    '--wp-text-muted',
    blendWallpaperTextColor(themeMuted, effect.textContrast.muted, mix),
  );
}

function clearWallpaperThemeCache(root, { reapplyPopupVars = true } = {}) {
  WALLPAPER_SURFACE_THEME_VARS.forEach((name) => root.style.removeProperty(`--theme-${name}`));
  WALLPAPER_TEXT_THEME_VARS.forEach((name) => root.style.removeProperty(`--theme-${name}`));
  root.style.removeProperty('--theme-accent');
  root.style.removeProperty('--wp-surface-opacity');
  root.style.removeProperty('--wp-popup-surface-opacity');
  root.style.removeProperty('--wp-popup-blur');
  root.style.removeProperty('--wp-glass-surface-opacity');
  root.style.removeProperty('--wp-glass-blur');
  root.style.removeProperty('--wp-dim-opacity');
  root.style.removeProperty('--wp-overlay-color');
  root.style.removeProperty('--wp-blur');
  clearWallpaperTextContrastVars(root);
  root.classList.remove('has-wallpaper-blur', 'wp-text-legibility');
  applyWallpaperBodyLayer(false);
  if (reapplyPopupVars) {
    applyGlobalPopupSurfaceVars(readBackgroundSettings());
  }
}

function getWallpaperSurfaceStyleEl() {
  const root = document.querySelector('.app-root');
  if (root?.classList.contains('has-wallpaper')) {
    return document.getElementById('app-layout') || root;
  }
  return document.documentElement;
}

/** 将 CSS 变量解析为 rgb/rgba（Monaco、xterm 等不支持 color-mix 字面量） */
function resolveWallpaperCssColor(cssVar, fallback, property = 'color') {
  const host = getWallpaperSurfaceStyleEl();
  if (!host) return fallback;
  const probe = document.createElement('span');
  probe.style.cssText = 'position:fixed;left:-9999px;visibility:hidden;pointer-events:none';
  if (property === 'background') {
    probe.style.backgroundColor = `var(${cssVar})`;
  } else {
    probe.style.color = `var(${cssVar})`;
  }
  host.appendChild(probe);
  const style = getComputedStyle(probe);
  const resolved = property === 'background' ? style.backgroundColor : style.color;
  host.removeChild(probe);
  if (!resolved || resolved === 'transparent' || resolved === 'rgba(0, 0, 0, 0)') {
    return fallback;
  }
  return resolved;
}

function applyWallpaperBodyLayer(active, surface = 92, effect = null, blurPx = WALLPAPER_BLUR_DEFAULT, bg = null) {
  const body = document.body;
  if (!active) {
    body.classList.remove('app-wallpaper-active');
    body.style.removeProperty('--wp-surface-opacity');
    body.style.removeProperty('--wp-popup-surface-opacity');
    body.style.removeProperty('--wp-popup-blur');
    body.style.removeProperty('--wp-glass-surface-opacity');
    body.style.removeProperty('--wp-glass-blur');
    WALLPAPER_SURFACE_THEME_VARS.forEach((name) => body.style.removeProperty(`--theme-${name}`));
    WALLPAPER_TEXT_THEME_VARS.forEach((name) => body.style.removeProperty(`--theme-${name}`));
    body.style.removeProperty('--theme-accent');
    clearWallpaperTextContrastVars(body);
    return;
  }
  const settings = bg || readBackgroundSettings();
  cacheThemeVarsForWallpaper(body);
  body.classList.add('app-wallpaper-active');
  body.style.setProperty('--wp-surface-opacity', `${surface}%`);
  applyPopupSurfaceVarsToEl(body, settings);
  body.style.setProperty('--wp-popup-blur', `${computePopupBlur(blurPx)}px`);
  body.style.setProperty('--wp-glass-blur', `${computeGlassBlur(blurPx)}px`);
  if (effect) applyWallpaperTextContrastVars(body, effect);
}

function syncWallpaperDependentSurfaces() {
  requestAnimationFrame(() => {
    if (typeof syncMonacoEditorThemes === 'function') syncMonacoEditorThemes();
    if (typeof applyTerminalThemes === 'function') applyTerminalThemes();
  });
}

function computeWallpaperOverlayBackground(tint) {
  const t = clampOverlayTint(tint, 0);
  if (t === 0) return 'var(--theme-bg-primary)';
  if (t < 0) {
    return `color-mix(in srgb, #000 ${Math.abs(t)}%, var(--theme-bg-primary))`;
  }
  return `color-mix(in srgb, #fff ${t}%, var(--theme-bg-primary))`;
}

function computePopupBlur(blurPx) {
  const base = clampBlurPx(blurPx, WALLPAPER_BLUR_DEFAULT);
  return Math.max(10, Math.min(22, Math.round(base * 0.45 + 10)));
}

function clampPopupTransparency(value, fallback = POPUP_TRANSPARENCY_DEFAULT) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(POPUP_TRANSPARENCY_MAX, n));
}

/** 滑块「通透性」：越高越透明；兼容旧版 popupOpacity（越高越不透明） */
function getPopupTransparency(bg) {
  if (bg?.popupTransparency != null) {
    return clampPopupTransparency(bg.popupTransparency);
  }
  if (bg?.popupOpacity != null) {
    return clampPopupTransparency(100 - clampOpacityPercent(bg.popupOpacity, POPUP_OPACITY_DEFAULT));
  }
  return POPUP_TRANSPARENCY_DEFAULT;
}

function resolvePopupOpacity(bg) {
  return Math.max(POPUP_OPACITY_MIN, 100 - getPopupTransparency(bg));
}

function resolveGlassSurfaceOpacity(bg) {
  return Math.max(POPUP_OPACITY_MIN, resolvePopupOpacity(bg) - POPUP_GLASS_OFFSET);
}

function applyGlobalPopupSurfaceVars(bg) {
  const settings = bg || readBackgroundSettings();
  applyPopupSurfaceVarsToEl(document.documentElement, settings);
}

function applyPopupSurfaceVarsToEl(el, bg) {
  if (!el) return;
  const popup = resolvePopupOpacity(bg);
  const glass = resolveGlassSurfaceOpacity(bg);
  el.style.setProperty('--wp-popup-surface-opacity', `${popup}%`);
  el.style.setProperty('--wp-glass-surface-opacity', `${glass}%`);
}

function computeGlassBlur(blurPx) {
  const base = clampBlurPx(blurPx, WALLPAPER_BLUR_DEFAULT);
  return Math.max(14, Math.min(28, Math.round(base * 0.6 + 12)));
}

function applyWallpaperOpacity(root, bg) {
  cacheThemeVarsForWallpaper(root);
  const effect = computeWallpaperEffectFromTransparency(bg.transparency ?? WALLPAPER_TRANSPARENCY_DEFAULT);
  const surface = effect.surfaceOpacity;
  const blur = clampBlurPx(bg.blurPx, 0);
  const popupBlur = computePopupBlur(blur);
  const glassBlur = computeGlassBlur(blur);
  const overlayOpacity = effect.overlayOpacity / 100;
  const overlayTint = effect.overlayTint;
  root.style.setProperty('--wp-surface-opacity', `${surface}%`);
  applyPopupSurfaceVarsToEl(root, bg);
  root.style.setProperty('--wp-popup-blur', `${popupBlur}px`);
  root.style.setProperty('--wp-glass-blur', `${glassBlur}px`);
  applyWallpaperTextContrastVars(root, effect);
  root.classList.toggle('wp-text-legibility', effect.textContrastMix >= 10);
  root.style.setProperty('--wp-overlay-color', computeWallpaperOverlayBackground(overlayTint));
  root.style.setProperty('--wp-dim-opacity', String(overlayOpacity));
  root.style.setProperty('--wp-blur', `${blur}px`);
  root.classList.toggle('has-wallpaper-blur', blur > 0);
  applyWallpaperBodyLayer(true, surface, effect, blur, bg);
  syncWallpaperDependentSurfaces();
}

function syncBackgroundOpacityWrapVisibility() {
  const wrap = document.getElementById('settings-background-opacity-wrap');
  const bg = readBackgroundSettings();
  if (wrap) wrap.classList.toggle('hidden', bg.type === 'none');
}

function syncBackgroundOpacityControls() {
  const bg = readBackgroundSettings();
  const transparencyEl = document.getElementById('settings-background-transparency');
  const blurEl = document.getElementById('settings-background-blur');
  const popupOpacityEl = document.getElementById('settings-popup-opacity');
  const transparencyOut = document.getElementById('settings-background-transparency-value');
  const blurOut = document.getElementById('settings-background-blur-value');
  const popupOpacityOut = document.getElementById('settings-popup-opacity-value');
  const transparency = deriveTransparencyFromLegacy(bg);
  const blurPercent = blurPxToPercent(bg.blurPx);
  const popupTransparency = getPopupTransparency(bg);
  if (transparencyEl) transparencyEl.value = String(transparency);
  if (blurEl) blurEl.value = String(blurPercent);
  if (popupOpacityEl) popupOpacityEl.value = String(popupTransparency);
  if (transparencyOut) transparencyOut.textContent = `${transparency}%`;
  if (blurOut) blurOut.textContent = formatBlurPercentLabel(blurPercent);
  if (popupOpacityOut) popupOpacityOut.textContent = `${popupTransparency}%`;
  syncBackgroundOpacityWrapVisibility();
}

function buildBackgroundImageUrl(bg) {
  if (!bg || bg.type === 'none') return '';
  if (bg.type === 'default' || bg.type === 'preset') {
    const item = getDefaultBackgroundById(bg.id);
    return item ? item.url : '';
  }
  if (bg.type === 'custom') {
    const token = typeof getSessionToken === 'function' ? getSessionToken() : '';
    const params = new URLSearchParams();
    params.set('t', String(Date.now()));
    if (token) params.set('session', token);
    return `${API}/users/me/backgrounds/${encodeURIComponent(bg.id)}?${params.toString()}`;
  }
  return '';
}

function applyWallpaper() {
  const root = document.querySelector('.app-root');
  const el = document.getElementById('app-wallpaper');
  if (!root || !el) return;

  const bg = readBackgroundSettings();
  const url = buildBackgroundImageUrl(bg);
  applyGlobalPopupSurfaceVars(bg);
  if (!url) {
    root.classList.remove('has-wallpaper');
    clearWallpaperThemeCache(root);
    el.style.backgroundImage = '';
    syncBackgroundOpacityWrapVisibility();
    syncWallpaperDependentSurfaces();
    return;
  }

  root.classList.add('has-wallpaper');
  el.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`;
  applyWallpaperOpacity(root, bg);
  syncBackgroundOpacityWrapVisibility();
}

function showBackgroundMsg(message, type = 'error') {
  const el = document.getElementById('settings-background-msg');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    el.classList.remove('error', 'success');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden', 'error', 'success');
  el.classList.add(type === 'success' ? 'success' : 'error');
}

async function loadCustomBackgroundFiles() {
  try {
    const data = await api('/users/me/backgrounds');
    customBackgroundFiles = Array.isArray(data.files) ? data.files : [];
  } catch {
    customBackgroundFiles = [];
  }
}

function isBackgroundActive(bg, current) {
  if (!bg || !current) return false;
  return bg.type === current.type && bg.id === current.id;
}

function renderBackgroundGrid() {
  const grid = document.getElementById('settings-background-grid');
  const customGrid = document.getElementById('settings-background-custom-grid');
  const customWrap = document.getElementById('settings-background-custom-wrap');
  if (!grid) return;

  const current = readBackgroundSettings();
  const noneLabel = typeof t === 'function' ? t('settings.backgroundNone') : '无背景';

  grid.innerHTML = `
    <button type="button" class="settings-background-card ${current.type === 'none' ? 'active' : ''}" data-bg-type="none">
      <span class="settings-background-thumb settings-background-none-thumb">${escapeHtml(noneLabel)}</span>
      <span class="settings-background-name">${escapeHtml(noneLabel)}</span>
    </button>
    ${DEFAULT_BACKGROUNDS.map((item) => {
      const active = isBackgroundActive({ type: 'default', id: item.id }, current);
      const name = item.fileName.replace(/\.[^.]+$/, '');
      return `
        <button type="button" class="settings-background-card ${active ? 'active' : ''}" data-bg-type="default" data-bg-id="${escapeAttr(item.id)}">
          <span class="settings-background-thumb" style="background-image:url('${escapeAttr(item.url)}')"></span>
          <span class="settings-background-name">${escapeHtml(name)}</span>
        </button>`;
    }).join('')}
  `;

  grid.querySelectorAll('.settings-background-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.bgType;
      if (type === 'none') {
        writeBackgroundSettings({ type: 'none' });
      } else if (type === 'default' || type === 'preset') {
        writeBackgroundSettings({ type: 'default', id: btn.dataset.bgId });
      }
      applyWallpaper();
      renderBackgroundGrid();
      showBackgroundMsg('');
    });
  });

  if (customGrid && customWrap) {
    if (customBackgroundFiles.length) {
      customWrap.classList.remove('hidden');
      customGrid.innerHTML = customBackgroundFiles.map((file) => {
        const active = isBackgroundActive({ type: 'custom', id: file.id }, current);
        const url = buildBackgroundImageUrl({ type: 'custom', id: file.id });
        const name = file.name || file.id;
        return `
          <div class="settings-background-card is-custom ${active ? 'active' : ''}" data-bg-type="custom" data-bg-id="${escapeAttr(file.id)}" role="button" tabindex="0">
            <button type="button" class="settings-background-delete" data-bg-delete="${escapeAttr(file.id)}" aria-label="删除">×</button>
            <span class="settings-background-thumb" style="background-image:url('${escapeAttr(url)}')"></span>
            <span class="settings-background-name">${escapeHtml(name)}</span>
          </div>`;
      }).join('');

      customGrid.querySelectorAll('.settings-background-card.is-custom').forEach((card) => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.settings-background-delete')) return;
          writeBackgroundSettings({ type: 'custom', id: card.dataset.bgId });
          applyWallpaper();
          renderBackgroundGrid();
          showBackgroundMsg('');
        });
        card.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          card.click();
        });
      });

      customGrid.querySelectorAll('[data-bg-delete]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = btn.dataset.bgDelete;
          const ok = await showConfirm(
            typeof t === 'function' ? t('settings.backgroundDeleteConfirm') : '删除这张背景图？',
            { danger: true },
          );
          if (!ok) return;
          try {
            await api(`/users/me/backgrounds/${encodeURIComponent(id)}`, { method: 'DELETE' });
            const cur = readBackgroundSettings();
            if (cur.type === 'custom' && cur.id === id) {
              writeBackgroundSettings({ type: 'none' });
              applyWallpaper();
            }
            await loadCustomBackgroundFiles();
            renderBackgroundGrid();
            showBackgroundMsg(
              typeof t === 'function' ? t('settings.backgroundDeleted') : '背景图已删除',
              'success',
            );
          } catch (err) {
            showBackgroundMsg(err.message);
          }
        });
      });
    } else {
      customWrap.classList.add('hidden');
      customGrid.innerHTML = '';
    }
  }
  syncBackgroundOpacityControls();
}

async function reconcileBackgroundSettings() {
  const bg = readBackgroundSettings();
  if (bg.type !== 'custom') return;
  const token = typeof getSessionToken === 'function' ? getSessionToken() : '';
  if (!token) {
    writeBackgroundSettings({ type: 'none' });
    applyWallpaper();
    return;
  }
  try {
    const data = await api('/users/me/backgrounds');
    const files = Array.isArray(data.files) ? data.files : [];
    if (!files.some((f) => f.id === bg.id)) {
      writeBackgroundSettings({ type: 'none' });
      applyWallpaper();
    }
  } catch {
    writeBackgroundSettings({ type: 'none' });
    applyWallpaper();
  }
}

async function syncBackgroundPanel() {
  await reconcileBackgroundSettings();
  await loadCustomBackgroundFiles();
  renderBackgroundGrid();
  syncBackgroundOpacityControls();
  showBackgroundMsg('');
}

async function uploadBackgroundFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    showBackgroundMsg(typeof t === 'function' ? t('settings.backgroundInvalidFile') : '请选择图片文件');
    return;
  }
  if (file.size > BACKGROUND_MAX_UPLOAD_BYTES) {
    showBackgroundMsg(typeof t === 'function' ? t('settings.backgroundFileTooLarge') : '图片过大');
    return;
  }
  showBackgroundMsg('');
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  try {
    const uploaded = await api('/users/me/backgrounds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: base64 }),
    });
    writeBackgroundSettings({ type: 'custom', id: uploaded.id });
    applyWallpaper();
    await syncBackgroundPanel();
    showBackgroundMsg(
      typeof t === 'function' ? t('settings.backgroundUploaded') : '背景图已上传并应用',
      'success',
    );
  } catch (err) {
    showBackgroundMsg(err.message);
  }
}

function normalizeFontSize(value) {
  const mapped = LEGACY_FONT_SIZE_MAP[value] || value;
  if (FONT_SIZES.some(s => s.id === mapped)) return mapped;
  return DEFAULT_FONT_SIZE;
}

function getStoredFontSize() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('font_size');
    if (v) return normalizeFontSize(v);
    return DEFAULT_FONT_SIZE;
  }
  const raw = localStorage.getItem(FONT_SIZE_KEY);
  if (!raw) return DEFAULT_FONT_SIZE;
  return normalizeFontSize(raw);
}

function getStoredFontId() {
  return readUiString(FONT_ID_KEY, 'font_id', DEFAULT_FONT_ID) || DEFAULT_FONT_ID;
}

function fontSizeScale(id) {
  return FONT_SIZES.find((s) => s.id === id)?.scale ?? 1;
}

function getUiFontSizePx() {
  return Math.round(BASE_UI_FONT_PX * fontSizeScale(getStoredFontSize()));
}

function getUiMonoFontFamily() {
  const fontMono = readUiString(FONT_MONO_KEY, 'font_mono', 'cascadia');
  return MONO_FONTS[fontMono] || MONO_FONTS.cascadia;
}

window.getUiFontSizePx = getUiFontSizePx;
window.getUiMonoFontFamily = getUiMonoFontFamily;

function escapeCssString(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n|\f/g, ' ');
}

function quoteCssString(value) {
  return `"${escapeCssString(value)}"`;
}

function fontFormatFromFileName(fileName) {
  const ext = String(fileName || '').split('.').pop()?.toLowerCase();
  if (ext === 'woff2') return 'woff2';
  if (ext === 'woff') return 'woff';
  if (ext === 'otf') return 'opentype';
  return 'truetype';
}

function fontSource(item) {
  if (item?.source === 'system') return 'system';
  if (item?.source === 'builtin') return 'builtin';
  return 'app';
}

function fontLabel(item) {
  return item?.familyName || item?.fileName || item?.id || 'Default';
}

function buildFontFileUrl(fontId) {
  const token = typeof getSessionToken === 'function' ? getSessionToken() : '';
  const params = new URLSearchParams();
  params.set('id', fontId);
  params.set('t', String(Date.now()));
  if (token) params.set('session', token);
  return `${API}/fonts/file?${params.toString()}`;
}

function removeSelectedFontStyle() {
  document.getElementById(SELECTED_FONT_STYLE_ID)?.remove();
  selectedFontStyleKey = '';
}

function resolveSelectedFont(fontId, fonts) {
  return (fonts || fontCatalog).find((item) => item.id === fontId);
}

function applyFont(fontId = getStoredFontId(), fonts = fontCatalog) {
  const root = document.documentElement;
  const activeFont = resolveSelectedFont(fontId, fonts);

  if (activeFont?.source === 'system' && activeFont.familyName) {
    removeSelectedFontStyle();
    root.style.setProperty(
      '--app-font-family',
      `${quoteCssString(activeFont.familyName)}, ${DEFAULT_FONT_FAMILY}`,
    );
    root.style.setProperty('--font-ui', `var(--app-font-family)`);
    return;
  }

  if (!activeFont?.storedPath && activeFont?.id !== DEFAULT_FONT_ID) {
    // Keep trying file if storedPath exists; otherwise fall through
  }

  if (!activeFont?.storedPath) {
    removeSelectedFontStyle();
    root.style.setProperty('--app-font-family', DEFAULT_FONT_FAMILY);
    root.style.setProperty('--font-ui', `var(--app-font-family)`);
    return;
  }

  const url = buildFontFileUrl(activeFont.id);
  const format = fontFormatFromFileName(activeFont.fileName || activeFont.storedPath);
  const nextKey = `${activeFont.id}\n${activeFont.storedPath}`;
  let style = document.getElementById(SELECTED_FONT_STYLE_ID);
  if (selectedFontStyleKey !== nextKey || !style) {
    if (!style) {
      style = document.createElement('style');
      style.id = SELECTED_FONT_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = `@font-face { font-family: ${quoteCssString(SELECTED_FONT_FAMILY)}; src: url(${quoteCssString(url)}) format("${format}"); font-weight: 100 900; font-style: normal; font-display: swap; }`;
    selectedFontStyleKey = nextKey;
  }
  root.style.setProperty(
    '--app-font-family',
    `${quoteCssString(SELECTED_FONT_FAMILY)}, ${DEFAULT_FONT_FAMILY}`,
  );
  root.style.setProperty('--font-ui', `var(--app-font-family)`);
}

function applyUiFontSize(size = getStoredFontSize()) {
  const id = normalizeFontSize(size);
  const scale = fontSizeScale(id);
  const root = document.documentElement;
  root.setAttribute('data-font-size', id);
  root.setAttribute('data-ui-font-size', id);
  root.style.setProperty('--ui-font-size-scale', String(scale));
  root.style.setProperty('--ui-font-size', `${Math.round(BASE_UI_FONT_PX * scale)}px`);
  root.style.fontSize = `${Math.round(BASE_UI_FONT_PX * scale)}px`;
}

function previewFontFamilyName(item) {
  const key = `${item.id}\n${item.storedPath || ''}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `DevToolFontPreview-${(hash >>> 0).toString(36)}`;
}

function upsertFontPreviewStyle(cssText) {
  let style = document.getElementById(FONT_PREVIEW_STYLE_ID);
  if (!cssText) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement('style');
    style.id = FONT_PREVIEW_STYLE_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== cssText) style.textContent = cssText;
}

function buildFontPreviewCss(items) {
  const seen = new Set();
  return (items || [])
    .filter((item) => item.storedPath)
    .map((item) => {
      const family = previewFontFamilyName(item);
      if (seen.has(family)) return '';
      seen.add(family);
      const url = buildFontFileUrl(item.id);
      const format = fontFormatFromFileName(item.fileName || item.storedPath);
      return `@font-face { font-family: ${quoteCssString(family)}; src: url(${quoteCssString(url)}) format("${format}"); font-weight: 100 900; font-style: normal; font-display: swap; }`;
    })
    .filter(Boolean)
    .join('\n');
}

function fontPreviewStyleAttr(item) {
  if (item.storedPath) {
    const fallback = fontSource(item) === 'system' && item.familyName
      ? `${quoteCssString(item.familyName)}, ${DEFAULT_FONT_FAMILY}`
      : DEFAULT_FONT_FAMILY;
    return `font-family:${quoteCssString(previewFontFamilyName(item))}, ${fallback};`;
  }
  if (fontSource(item) === 'system' && item.familyName) {
    return `font-family:${quoteCssString(item.familyName)}, ${DEFAULT_FONT_FAMILY};`;
  }
  return '';
}

function splitFontOptions(options) {
  const builtinFonts = [];
  const systemFonts = [];
  const appFonts = [];
  for (const item of options || []) {
    const source = fontSource(item);
    if (source === 'system') systemFonts.push(item);
    else if (source === 'builtin') builtinFonts.push(item);
    else appFonts.push(item);
  }
  return { builtinFonts, systemFonts, appFonts };
}

function setFontDropdownOpen(open) {
  fontDropdownOpen = !!open;
  const trigger = document.getElementById('settings-font-trigger');
  const panel = document.getElementById('settings-font-panel');
  if (trigger) {
    trigger.classList.toggle('active', fontDropdownOpen);
    trigger.setAttribute('aria-expanded', fontDropdownOpen ? 'true' : 'false');
  }
  if (panel) panel.classList.toggle('hidden', !fontDropdownOpen);
}

function renderFontSizeGroup() {
  const group = document.getElementById('settings-font-size-group');
  if (!group) return;
  const current = getStoredFontSize();
  const aria = typeof t === 'function' ? t('settings.fontSizeTitle') : '字体大小';
  group.setAttribute('aria-label', aria);
  group.innerHTML = FONT_SIZES.map((option) => {
    const active = option.id === current;
    const label = typeof t === 'function' ? t(option.labelKey) : option.label;
    return `
      <button type="button" role="radio" aria-checked="${active ? 'true' : 'false'}"
        class="settings-font-size-option${active ? ' active' : ''}" data-font-size="${escapeAttr(option.id)}">
        <span class="settings-font-size-preview" style="font-size:${Math.round(BASE_UI_FONT_PX * option.scale)}px">A</span>
        <span class="settings-font-size-label">${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');
  group.querySelectorAll('[data-font-size]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const size = normalizeFontSize(btn.getAttribute('data-font-size'));
      writeUiString(FONT_SIZE_KEY, 'font_size', size);
      applyPreferences();
      renderFontSizeGroup();
    });
  });
}

function renderFontDropdownValue() {
  const valueEl = document.getElementById('settings-font-value');
  if (!valueEl) return;
  const currentId = getStoredFontId();
  const selected = resolveSelectedFont(currentId, fontCatalog);
  if (!selected) {
    valueEl.textContent = typeof t === 'function' ? t('settings.fontBuiltin') : '内置字体';
    valueEl.removeAttribute('style');
    return;
  }
  valueEl.textContent = fontLabel(selected);
  const style = fontPreviewStyleAttr(selected);
  if (style) valueEl.setAttribute('style', style);
  else valueEl.removeAttribute('style');
}

function renderFontDropdownPanel() {
  const panel = document.getElementById('settings-font-panel');
  if (!panel) return;
  const currentId = getStoredFontId();
  const { builtinFonts, systemFonts, appFonts } = splitFontOptions(fontCatalog);
  const builtinLabel = typeof t === 'function' ? t('settings.fontBuiltin') : '内置字体';
  const systemLabel = typeof t === 'function' ? t('settings.fontSystem') : '系统字体';
  const folderLabel = typeof t === 'function' ? t('settings.fontCustom') : '自定义字体';
  const deleteLabel = typeof t === 'function' ? t('settings.fontDelete') : '删除字体';

  const renderOption = (item, deletable = false) => {
    const active = item.id === currentId;
    const style = fontPreviewStyleAttr(item);
    const title = item.fileName && item.fileName !== item.familyName
      ? `${fontLabel(item)} · ${item.fileName}`
      : fontLabel(item);
    return `
      <div class="settings-font-option-row${active ? ' active' : ''}" role="option" aria-selected="${active ? 'true' : 'false'}">
        <button type="button" class="settings-dropdown-item settings-font-option${active ? ' active' : ''}" data-font-id="${escapeAttr(item.id)}">
          <span class="settings-dropdown-indicator" aria-hidden="true">${active ? '✓' : ''}</span>
          <span class="settings-dropdown-item-label">
            <span class="settings-font-preview" title="${escapeAttr(title)}" ${style ? `style="${escapeAttr(style)}"` : ''}>${escapeHtml(fontLabel(item))}</span>
          </span>
        </button>
        ${deletable ? `<button type="button" class="settings-font-delete" data-delete-font-id="${escapeAttr(item.id)}" title="${escapeAttr(deleteLabel)}" aria-label="${escapeAttr(deleteLabel)}">×</button>` : ''}
      </div>
    `;
  };

  const sections = [];
  if (builtinFonts.length) {
    sections.push(`<div class="settings-dropdown-group-label">${escapeHtml(builtinLabel)}</div>`);
    sections.push(...builtinFonts.map((item) => renderOption(item)));
  }
  if (appFonts.length) {
    sections.push(`<div class="settings-dropdown-group-label">${escapeHtml(folderLabel)}</div>`);
    sections.push(...appFonts.map((item) => renderOption(item, true)));
  }
  if (systemFonts.length) {
    sections.push(`<div class="settings-dropdown-group-label">${escapeHtml(systemLabel)}</div>`);
    sections.push(...systemFonts.map((item) => renderOption(item)));
  }
  if (!sections.length) {
    sections.push(`<div class="settings-dropdown-group-label">${escapeHtml(builtinLabel)}</div>`);
  }
  panel.innerHTML = sections.join('');
  upsertFontPreviewStyle(buildFontPreviewCss(fontCatalog));
  renderFontDropdownValue();

  panel.querySelectorAll('[data-font-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-font-id') || DEFAULT_FONT_ID;
      writeUiString(FONT_ID_KEY, 'font_id', id);
      applyFont(id);
      setFontDropdownOpen(false);
      renderFontDropdownPanel();
      if (typeof syncCursorEditorFontSize === 'function') syncCursorEditorFontSize();
      if (typeof syncKnowledgeEditorFontSize === 'function') syncKnowledgeEditorFontSize();
    });
  });
  panel.querySelectorAll('[data-delete-font-id]').forEach((btn) => {
    btn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const id = btn.getAttribute('data-delete-font-id');
      if (!id) return;
      const item = resolveSelectedFont(id, fontCatalog);
      const name = fontLabel(item || { id });
      const ok = await (typeof showConfirm === 'function'
        ? showConfirm(typeof t === 'function' ? t('settings.fontDeleteConfirm', { name }) : `删除自定义字体「${name}」？`)
        : Promise.resolve(window.confirm(`删除自定义字体「${name}」？`)));
      if (!ok) return;
      try {
        await api(`/fonts?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (getStoredFontId() === id) {
          writeUiString(FONT_ID_KEY, 'font_id', DEFAULT_FONT_ID);
        }
        await loadFontCatalog();
        applyFont(getStoredFontId());
      } catch (err) {
        if (typeof showAlert === 'function') await showAlert(err.message || String(err));
      }
    });
  });
}

async function loadFontCatalog() {
  try {
    const data = await api('/fonts');
    fontCatalog = Array.isArray(data?.items) ? data.items : [];
  } catch {
    fontCatalog = [];
  }
  if (!resolveSelectedFont(getStoredFontId(), fontCatalog) && fontCatalog.length) {
    const fallback = fontCatalog.find((item) => item.id === DEFAULT_FONT_ID) || fontCatalog[0];
    if (fallback) writeUiString(FONT_ID_KEY, 'font_id', fallback.id);
  }
  renderFontDropdownPanel();
  applyFont(getStoredFontId());
}

async function importFontFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const form = new FormData();
  files.forEach((file) => form.append('files', file, file.name));
  try {
    const data = await api('/fonts/import', { method: 'POST', body: form });
    await loadFontCatalog();
    const first = data?.items?.[0];
    if (first?.id) {
      writeUiString(FONT_ID_KEY, 'font_id', first.id);
      applyFont(first.id);
      renderFontDropdownPanel();
    }
  } catch (err) {
    if (typeof showAlert === 'function') await showAlert(err.message || String(err));
  }
}

function bindFontControls() {
  const trigger = document.getElementById('settings-font-trigger');
  const wrap = document.getElementById('settings-font-dropdown');
  trigger?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setFontDropdownOpen(!fontDropdownOpen);
  });
  document.getElementById('settings-font-import-btn')?.addEventListener('click', () => {
    document.getElementById('settings-font-file')?.click();
  });
  document.getElementById('settings-font-file')?.addEventListener('change', (e) => {
    const files = e.target.files;
    e.target.value = '';
    if (files?.length) void importFontFiles(files);
  });
  document.addEventListener('mousedown', (event) => {
    if (!fontDropdownOpen) return;
    if (wrap && wrap.contains(event.target)) return;
    setFontDropdownOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && fontDropdownOpen) setFontDropdownOpen(false);
  });
}

function readUiBool(lsKey, uiPath, defaultTrue = true) {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal(uiPath);
    if (v === true || v === '1') return true;
    if (v === false || v === '0') return false;
    return defaultTrue;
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
    return fallback;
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

function getThemeName(id) {
  const theme = THEMES.find((t) => t.id === normalizeThemeId(id));
  return theme ? t(theme.nameKey) : id;
}

/** 登录门前仅应用主题/字体，避免共享 localStorage 壁纸导致灰屏 */
function applyBootPreferences() {
  const theme = normalizeThemeId(localStorage.getItem(THEME_KEY) || DEFAULT_THEME);
  const fontSize = normalizeFontSize(localStorage.getItem(FONT_SIZE_KEY) || DEFAULT_FONT_SIZE);
  const fontMono = localStorage.getItem(FONT_MONO_KEY) || 'cascadia';
  const reduceMotion = localStorage.getItem(REDUCE_MOTION_KEY) === '1';

  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  document.documentElement.style.setProperty('--font-mono', MONO_FONTS[fontMono] || MONO_FONTS.cascadia);
  applyUiFontSize(fontSize);
  document.documentElement.style.setProperty('--app-font-family', DEFAULT_FONT_FAMILY);
  document.documentElement.style.setProperty('--font-ui', 'var(--app-font-family)');

  const root = document.querySelector('.app-root');
  if (root) {
    root.classList.remove('has-wallpaper');
    clearWallpaperThemeCache(root, { reapplyPopupVars: false });
  }
  const el = document.getElementById('app-wallpaper');
  if (el) el.style.backgroundImage = '';
  document.documentElement.style.removeProperty('--wp-popup-surface-opacity');
  document.documentElement.style.removeProperty('--wp-glass-surface-opacity');
}

function applyPreferences() {
  ensureDefaultBackground();
  const storedTheme = readUiString(THEME_KEY, 'theme', DEFAULT_THEME);
  const theme = normalizeThemeId(storedTheme);
  if (theme !== storedTheme) {
    writeUiString(THEME_KEY, 'theme', theme);
  }
  const fontSize = getStoredFontSize();
  const fontMono = readUiString(FONT_MONO_KEY, 'font_mono', 'cascadia');
  const reduceMotion = readUiBool(REDUCE_MOTION_KEY, 'reduce_motion', false);

  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(THEME_KEY, theme);
  document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  applyUiFontSize(fontSize);
  if (!fontCatalog.length) {
    void loadFontCatalog().then(() => applyFont(getStoredFontId()));
  } else {
    applyFont(getStoredFontId());
  }

  const monoStack = MONO_FONTS[fontMono] || MONO_FONTS.cascadia;
  document.documentElement.style.setProperty('--font-mono', monoStack);

  if (typeof syncCursorEditorTheme === 'function') syncCursorEditorTheme();
  if (typeof syncKnowledgeEditorTheme === 'function') syncKnowledgeEditorTheme();
  if (typeof syncKnowledgeEditorFontSize === 'function') syncKnowledgeEditorFontSize();
  if (typeof syncCursorEditorFontSize === 'function') syncCursorEditorFontSize();
  if (typeof applyTerminalThemes === 'function') applyTerminalThemes();
  if (typeof fitAllTerminals === 'function') fitAllTerminals();
  applyWallpaper();
}

function shouldConfirmExit() {
  return readUiBool(CONFIRM_EXIT_KEY, 'confirm_exit', true);
}

const VALID_SETTINGS_TABS = ['appearance', 'global', 'shortcuts'];

function getStoredSettingsTab() {
  if (typeof uiGetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const tab = uiGetGlobal('settings_active_tab');
    if (VALID_SETTINGS_TABS.includes(tab)) return tab;
  }
  return 'appearance';
}

function openSettingsModal(tab) {
  const modal = document.getElementById('settings-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  switchSettingsTab(tab && VALID_SETTINGS_TABS.includes(tab) ? tab : getStoredSettingsTab());
}

function closeSettingsModal() {
  document.getElementById('settings-modal')?.classList.add('hidden');
}

function switchSettingsTab(tab) {
  if (!VALID_SETTINGS_TABS.includes(tab)) tab = 'appearance';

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

  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('settings_active_tab', tab);
  }

  if (tab === 'appearance') {
    syncAppearanceControls();
    renderThemeGrid();
    syncBackgroundPanel();
    void loadFontCatalog();
  }
  if (tab === 'global') {
    refreshGlobalSettingsPanel();
    refreshAccountCacheSettingsPanel();
  }
  if (tab === 'shortcuts') {
    if (typeof renderHotkeysSettings === 'function') renderHotkeysSettings();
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
    });
  });
}

function syncAppearanceControls() {
  renderFontSizeGroup();
  renderFontDropdownPanel();
  const motionEl = document.getElementById('settings-reduce-motion');
  if (motionEl) motionEl.checked = readUiBool(REDUCE_MOTION_KEY, 'reduce_motion', false);
}

function refreshGlobalSettingsPanel() {
  const confirmEl = document.getElementById('settings-confirm-exit');

  if (confirmEl) confirmEl.checked = shouldConfirmExit();
  loadBackupSettings();
  loadLanSettings();
}

function refreshAccountCacheSettingsPanel() {
  const restoreEl = document.getElementById('settings-restore-page');
  if (restoreEl) restoreEl.checked = shouldRestoreActivePage();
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
    if (typeof window.setPathField === 'function') {
      window.setPathField('settings-backup-dest', cfg.destination || '');
    } else if (destEl) {
      destEl.value = cfg.destination || '';
    }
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

async function clearUiCache() {
  const confirmMsg = typeof t === 'function'
    ? t('settings.clearCacheConfirm')
    : '确定清除界面缓存？\n将重置记住的页面、子标签、编辑器已打开文件、设置上次标签等界面状态，不会删除账号与项目数据。';
  if (!(await showConfirm(confirmMsg))) return;

  const preserve = new Set([
    THEME_KEY, FONT_SIZE_KEY, FONT_ID_KEY, FONT_UI_KEY, FONT_MONO_KEY,
    RESTORE_PAGE_KEY, CONFIRM_EXIT_KEY, REDUCE_MOTION_KEY, BACKGROUND_KEY,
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

  await showAlert(typeof t === 'function' ? t('settings.clearCacheDone') : '界面缓存已清除，刷新页面后生效。');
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

  bindFontControls();
  renderFontSizeGroup();

  document.getElementById('settings-restore-page')?.addEventListener('change', (e) => {
    writeUiBool(RESTORE_PAGE_KEY, 'restore_page', e.target.checked);
  });

  document.getElementById('settings-confirm-exit')?.addEventListener('change', (e) => {
    writeUiBool(CONFIRM_EXIT_KEY, 'confirm_exit', e.target.checked);
  });

  document.getElementById('settings-reduce-motion')?.addEventListener('change', (e) => {
    writeUiBool(REDUCE_MOTION_KEY, 'reduce_motion', e.target.checked);
    applyPreferences();
  });

  document.getElementById('settings-background-upload-btn')?.addEventListener('click', () => {
    document.getElementById('settings-background-file')?.click();
  });

  document.getElementById('settings-background-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) uploadBackgroundFile(file);
  });

  document.getElementById('settings-background-transparency')?.addEventListener('input', (e) => {
    const v = clampOpacityPercent(e.target.value, WALLPAPER_TRANSPARENCY_DEFAULT);
    const out = document.getElementById('settings-background-transparency-value');
    if (out) out.textContent = `${v}%`;
  });

  document.getElementById('settings-background-transparency')?.addEventListener('change', (e) => {
    const v = clampOpacityPercent(e.target.value, WALLPAPER_TRANSPARENCY_DEFAULT);
    const out = document.getElementById('settings-background-transparency-value');
    if (out) out.textContent = `${v}%`;
    writeBackgroundOpacity({ transparency: v });
  });

  document.getElementById('settings-background-blur')?.addEventListener('input', (e) => {
    const percent = clampOpacityPercent(e.target.value, 0);
    const out = document.getElementById('settings-background-blur-value');
    if (out) out.textContent = formatBlurPercentLabel(percent);
  });

  document.getElementById('settings-background-blur')?.addEventListener('change', (e) => {
    const percent = clampOpacityPercent(e.target.value, 0);
    const out = document.getElementById('settings-background-blur-value');
    if (out) out.textContent = formatBlurPercentLabel(percent);
    writeBackgroundOpacity({ blurPx: blurPercentToPx(percent) });
  });

  document.getElementById('settings-popup-opacity')?.addEventListener('input', (e) => {
    const v = clampPopupTransparency(e.target.value, POPUP_TRANSPARENCY_DEFAULT);
    const out = document.getElementById('settings-popup-opacity-value');
    if (out) out.textContent = `${v}%`;
  });

  document.getElementById('settings-popup-opacity')?.addEventListener('change', (e) => {
    const v = clampPopupTransparency(e.target.value, POPUP_TRANSPARENCY_DEFAULT);
    const out = document.getElementById('settings-popup-opacity-value');
    if (out) out.textContent = `${v}%`;
    writeBackgroundOpacity({ popupTransparency: v });
  });

  document.getElementById('settings-clear-cache-btn')?.addEventListener('click', clearUiCache);
  document.getElementById('settings-backup-save-btn')?.addEventListener('click', saveBackupSettings);
  document.getElementById('settings-backup-run-btn')?.addEventListener('click', runBackupNow);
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
  renderFontSizeGroup();
  renderFontDropdownPanel();
  renderThemeGrid();
  renderBackgroundGrid();
  syncBackgroundOpacityControls();
});

applyBootPreferences();
bindSettingsEvents();
void loadFontCatalog();

window.applyPreferences = applyPreferences;
window.reconcileBackgroundSettings = reconcileBackgroundSettings;
window.applyWallpaper = applyWallpaper;
window.getWallpaperSurfaceStyleEl = getWallpaperSurfaceStyleEl;
window.resolveWallpaperCssColor = resolveWallpaperCssColor;

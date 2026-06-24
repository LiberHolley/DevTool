// --- Embedded VS Code (OpenVSCode Server iframe) ---

let vscodePageBound = false;
let vscodeLastUrl = '';
let vscodeAppearanceSyncTimer = 0;
let vscodeLastAppearanceKey = '';

function bindVscodePageEvents() {
  if (vscodePageBound) return;
  vscodePageBound = true;

  document.getElementById('vscode-reload-btn')?.addEventListener('click', () => {
    vscodeLastUrl = '';
    vscodeLastAppearanceKey = '';
    refreshVscodeEmbed();
  });
  document.getElementById('vscode-open-external-btn')?.addEventListener('click', () => {
    if (vscodeLastUrl) window.open(vscodeLastUrl, '_blank', 'noopener,noreferrer');
  });
  document.getElementById('vscode-retry-btn')?.addEventListener('click', () => {
    vscodeLastUrl = '';
    refreshVscodeEmbed({ forceStart: true });
  });
}

function readVscodeSurfaceColor(cssVar, fallback, property = 'background') {
  if (typeof resolveWallpaperCssColor === 'function') {
    return resolveWallpaperCssColor(cssVar, fallback, property);
  }
  return fallback;
}

function parseVscodeComputedColor(colorStr) {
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
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) {
    const r = parseInt(m[1].slice(0, 2), 16);
    const g = parseInt(m[1].slice(2, 4), 16);
    const b = parseInt(m[1].slice(4, 6), 16);
    const a = m[2] ? parseInt(m[2], 16) / 255 : 1;
    return { r, g, b, a };
  }
  return null;
}

function probeVscodeComputedColor(cssColor, property = 'color') {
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

function resolveVscodeComputedColor(cssColor, property = 'color') {
  if (!cssColor) return null;
  return parseVscodeComputedColor(cssColor)
    || parseVscodeComputedColor(probeVscodeComputedColor(cssColor, property));
}

function readVscodeThemeBase(name, fallback, property = 'background') {
  const bare = String(name).replace(/^--/, '').replace(/^theme-/, '');
  const wallpaper = document.querySelector('.app-root')?.classList.contains('has-wallpaper');
  if (wallpaper && bare !== 'border') {
    const themed = readVscodeSurfaceColor(`--theme-${bare}`, '', property);
    if (themed) return themed;
  }
  const cssVar = bare === 'border' ? '--border' : `--${bare}`;
  return readVscodeSurfaceColor(cssVar, fallback, property);
}

function collectVscodeAppearance() {
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  const wallpaper = document.querySelector('.app-root')?.classList.contains('has-wallpaper');
  const root = document.querySelector('.app-root') || document.documentElement;
  const surfaceRaw = getComputedStyle(root).getPropertyValue('--wp-surface-opacity').trim();
  const surfaceOpacity = surfaceRaw ? parseInt(surfaceRaw, 10) : (wallpaper ? 92 : 100);
  const glassRaw = getComputedStyle(root).getPropertyValue('--wp-glass-surface-opacity').trim();
  const glassOpacity = glassRaw ? parseInt(glassRaw, 10) : Math.max(35, surfaceOpacity - 6);

  return {
    theme,
    wallpaper,
    surfaceOpacity: Number.isFinite(surfaceOpacity) ? surfaceOpacity : 92,
    glassOpacity: Number.isFinite(glassOpacity) ? glassOpacity : Math.max(35, surfaceOpacity - 6),
    fontSize: typeof getUiFontSizePx === 'function' ? getUiFontSizePx() : 14,
    fontFamily: typeof getUiMonoFontFamily === 'function' ? getUiMonoFontFamily() : 'Consolas, monospace',
    colors: {
      editorBackground: readVscodeThemeBase('surface-base', '#0f1117'),
      sideBarBackground: readVscodeThemeBase('bg-secondary', '#161b22'),
      activityBarBackground: readVscodeThemeBase('bg-tertiary', '#1c2128'),
      panelBackground: readVscodeThemeBase('surface-panel', '#161b22'),
      statusBarBackground: readVscodeThemeBase('bg-tertiary', '#1c2128'),
      titleBarBackground: readVscodeThemeBase('bg-secondary', '#161b22'),
      tabBackground: readVscodeThemeBase('bg-secondary', '#161b22'),
      border: readVscodeThemeBase('border', '#30363d', 'color'),
    },
  };
}

function vscodeAppearanceKey(payload = collectVscodeAppearance()) {
  return JSON.stringify({
    theme: payload.theme,
    wallpaper: payload.wallpaper,
    surfaceOpacity: payload.surfaceOpacity,
    glassOpacity: payload.glassOpacity,
    fontSize: payload.fontSize,
    fontFamily: payload.fontFamily,
    colors: payload.colors,
  });
}

function applyVscodeShellAppearance() {
  const page = document.getElementById('page-vscode');
  const shell = document.querySelector('.vscode-page-shell');
  if (!page || !shell) return;
  const wallpaper = document.querySelector('.app-root')?.classList.contains('has-wallpaper');
  shell.classList.toggle('vscode-glass-active', wallpaper);
  page.classList.toggle('vscode-wallpaper-mode', wallpaper);
}

function vscodeAppearanceHeaders() {
  return {
    'X-DevTool-Vscode-Appearance': JSON.stringify(collectVscodeAppearance()),
  };
}

async function syncVscodeAppearance() {
  const payload = collectVscodeAppearance();
  const json = JSON.stringify(payload);
  try {
    return await api('/vscode/sync-appearance', {
      method: 'POST',
      body: json,
    });
  } catch (err) {
    if (err?.status === 405 || err?.status === 404) {
      return api('/vscode/status', { headers: vscodeAppearanceHeaders() });
    }
    throw err;
  }
}

async function syncVscodeAppearanceIfActive(options = {}) {
  const { reloadIframe = false } = options;
  applyVscodeShellAppearance();
  const pageActive = document.getElementById('page-vscode')?.classList.contains('active');
  if (!pageActive) return;

  const payload = collectVscodeAppearance();
  const nextKey = vscodeAppearanceKey(payload);
  if (nextKey === vscodeLastAppearanceKey && !reloadIframe) return;

  clearTimeout(vscodeAppearanceSyncTimer);
  vscodeAppearanceSyncTimer = window.setTimeout(async () => {
    try {
      await syncVscodeAppearance();
      vscodeLastAppearanceKey = nextKey;
    } catch {
      /* ignore sync errors while theme is changing */
    }
    const shouldReload = reloadIframe || payload.wallpaper;
    if (!shouldReload) return;
    const iframe = document.getElementById('vscode-iframe');
    if (!iframe || !vscodeLastUrl) return;
    iframe.src = 'about:blank';
    requestAnimationFrame(() => {
      iframe.src = vscodeLastUrl;
    });
  }, 120);
}

function setVscodeStatus(message) {
  const el = document.getElementById('vscode-status-text');
  if (el) el.textContent = message || '';
}

function setVscodeLoading(message) {
  const loadingEl = document.getElementById('vscode-loading');
  const loadingText = loadingEl?.querySelector('p');
  loadingEl?.classList.remove('hidden');
  if (loadingText) {
    loadingText.textContent = message || (typeof t === 'function' ? t('vscode.starting') : '正在启动 VS Code…');
  }
}

function showVscodeError(message, details, bundle) {
  const errorEl = document.getElementById('vscode-error');
  const msgEl = document.getElementById('vscode-error-message');
  const detailsEl = document.getElementById('vscode-error-details');
  const hintEl = document.getElementById('vscode-error-hint');
  const linkEl = document.getElementById('vscode-download-link');
  const frameWrap = document.getElementById('vscode-frame-wrap');
  if (msgEl) msgEl.textContent = message || (typeof t === 'function' ? t('vscode.error') : '无法加载 VS Code');
  if (detailsEl) detailsEl.textContent = details || '';
  if (hintEl && bundle?.expected_binary) {
    hintEl.textContent = typeof t === 'function'
      ? t('vscode.bundleHint', { path: bundle.expected_binary })
      : `请将 OpenVSCode Server 解压到安装目录，并确保存在：${bundle.expected_binary}`;
    hintEl.classList.remove('hidden');
  } else {
    hintEl?.classList.add('hidden');
  }
  if (linkEl && (bundle?.download_linux_x64 || bundle?.download_win_x64)) {
    linkEl.href = bundle.download_linux_x64 || bundle.download_win_x64;
    linkEl.classList.remove('hidden');
  } else {
    linkEl?.classList.add('hidden');
  }
  errorEl?.classList.remove('hidden');
  frameWrap?.classList.add('hidden');
}

function hideVscodeError() {
  document.getElementById('vscode-error')?.classList.add('hidden');
}

async function maybeRefreshProjectsAfterWorkspace(res) {
  if (!res?.workspace) return;
  const project = typeof getActiveProject === 'function' ? getActiveProject() : null;
  const current = (project?.config?.default_cwd || project?.path || '').trim();
  if (current === res.workspace) return;
  if (typeof loadProjects === 'function') {
    try {
      await loadProjects();
    } catch {
      /* ignore */
    }
  }
}

async function refreshVscodeEmbed(options = {}) {
  const { forceStart = false } = options;
  if (!document.getElementById('page-vscode')?.classList.contains('active')) return;

  const loadingEl = document.getElementById('vscode-loading');
  const frameWrap = document.getElementById('vscode-frame-wrap');
  const iframe = document.getElementById('vscode-iframe');
  const workspaceEl = document.getElementById('vscode-workspace-path');

  bindVscodePageEvents();
  applyVscodeShellAppearance();
  hideVscodeError();
  frameWrap?.classList.add('hidden');
  setVscodeLoading(typeof t === 'function' ? t('vscode.preparing') : '正在准备 VS Code 环境…');

  try {
    const query = forceStart ? '?ensure=1&auto_start=1' : '?ensure=1';
    const res = await api('/vscode/status' + query, { headers: vscodeAppearanceHeaders() });
    if (workspaceEl) {
      workspaceEl.textContent = res.workspace || '—';
      if (res.settings_path) workspaceEl.title = res.settings_path;
    }
    await maybeRefreshProjectsAfterWorkspace(res);
    setVscodeStatus(res.message || '');
    if (res.foreign_server) {
      setVscodeStatus(
        typeof t === 'function'
          ? t('vscode.foreignServer', { path: res.settings_path || '' })
          : `当前 VS Code 未使用 DevTool 设置目录。将自动切换…（${res.settings_path || ''}）`,
      );
    }

    if (!res.running || !res.url) {
      loadingEl?.classList.add('hidden');
      showVscodeError(
        res.message || (typeof t === 'function' ? t('vscode.notRunning') : 'VS Code 服务未运行'),
        res.binary_found === false ? (res.bundled_dir || '') : '',
        res,
      );
      return;
    }

    if (iframe && res.url !== vscodeLastUrl) {
      iframe.src = res.url;
      vscodeLastUrl = res.url;
    }
    vscodeLastAppearanceKey = vscodeAppearanceKey();
    loadingEl?.classList.add('hidden');
    hideVscodeError();
    frameWrap?.classList.remove('hidden');
  } catch (err) {
    loadingEl?.classList.add('hidden');
    showVscodeError(
      typeof t === 'function' ? t('vscode.loadFailed') : '加载 VS Code 失败',
      err?.message || String(err),
    );
  }
}

function initVscodePage() {
  vscodeLastUrl = '';
  vscodeLastAppearanceKey = '';
  applyVscodeShellAppearance();
  refreshVscodeEmbed();
}

function reloadVscodeForProject() {
  if (!document.getElementById('page-vscode')?.classList.contains('active')) return;
  vscodeLastUrl = '';
  refreshVscodeEmbed();
}

window.initVscodePage = initVscodePage;
window.reloadVscodeForProject = reloadVscodeForProject;
window.syncVscodeAppearanceIfActive = syncVscodeAppearanceIfActive;
window.applyVscodeShellAppearance = applyVscodeShellAppearance;

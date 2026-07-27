// --- Tray flyout: Launchpad preview matching main app theme / fonts / wallpaper ---

(function () {
  const host = window.chrome && window.chrome.webview;
  const SESSION_TOKEN_KEY = 'devtools_session_token';
  const iconBlobCache = new Map();

  let activeProject = null;
  let savedApps = [];
  let customShortcuts = [];
  let refreshTimer = null;
  let bootDone = false;

  window.getActiveProjectId = function getActiveProjectId() {
    return activeProject?.id || null;
  };
  window.getActiveProject = function getActiveProject() {
    return activeProject;
  };
  window.hasActiveProjects = function hasActiveProjects() {
    return Boolean(activeProject?.id);
  };

  function postHost(payload) {
    if (!host) return;
    try {
      host.postMessage(JSON.stringify(payload));
    } catch (err) {
      console.warn('[tray-launchpad]', err);
    }
  }

  function tKey(key, fallback, vars) {
    return typeof t === 'function' ? t(key, vars) : fallback;
  }

  function setStatus(message, isError) {
    const el = document.getElementById('tray-status');
    if (!el) return;
    if (!message) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.textContent = message;
    el.classList.toggle('is-error', !!isError);
    el.classList.remove('hidden');
  }

  function escapeAttr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeHtmlLocal(str) {
    if (typeof escapeHtml === 'function') return escapeHtml(str);
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function projectQuery() {
    const id = activeProject?.id;
    return id ? `?project_id=${encodeURIComponent(id)}` : '';
  }

  function hasProject() {
    return Boolean(activeProject?.id);
  }

  function getProjectCwd() {
    const p = activeProject;
    if (!p) return '';
    if (p.config?.default_cwd) return p.config.default_cwd;
    return p.path || '';
  }

  function iconGlyph(icon) {
    const map = {
      terminal: '>_',
      code: '</>',
      files: '▤',
      repos: '⎇',
      folder: '▣',
      page: '→',
      path: '↗',
      url: '🌐',
      command: '$>',
      ps1: 'PS',
      bat: 'BAT',
      env: 'ENV',
      lan: 'LAN',
      custom: '★',
    };
    return map[icon] || map.custom;
  }

  function glyphIconHtml(icon, title) {
    const letter = (title || '?').charAt(0).toUpperCase();
    return `
      <span class="launchpad-icon launchpad-icon-lg launchpad-icon-${escapeAttr(icon || 'custom')}" aria-hidden="true">
        <span class="launchpad-icon-glyph">${escapeHtmlLocal(iconGlyph(icon))}</span>
        <span class="launchpad-icon-fallback">${escapeHtmlLocal(letter)}</span>
      </span>`;
  }

  function appIconHtml(path, name) {
    const letter = (name || '?').charAt(0).toUpperCase();
    return `
      <span class="app-icon-wrap app-icon-lg">
        <img data-icon-path="${escapeAttr(path)}" alt="" class="app-icon-img" loading="lazy">
        <span class="app-icon-fallback">${escapeHtmlLocal(letter)}</span>
      </span>`;
  }

  async function loadAppIconImg(img) {
    const path = img?.dataset?.iconPath;
    if (!path) return;
    const fallback = img.parentElement?.querySelector('.app-icon-fallback');
    if (iconBlobCache.has(path)) {
      const cached = iconBlobCache.get(path);
      if (cached) {
        img.src = cached;
        img.classList.remove('hidden');
        fallback?.classList.add('hidden');
      } else {
        img.classList.add('hidden');
        fallback?.classList.remove('hidden');
      }
      return;
    }
    try {
      const token = typeof getSessionToken === 'function'
        ? getSessionToken()
        : localStorage.getItem(SESSION_TOKEN_KEY);
      const headers = token ? { 'X-DevTool-Session': token } : {};
      const res = await fetch(`/api/apps/icon?path=${encodeURIComponent(path)}`, { headers });
      if (!res.ok) throw new Error('icon failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      iconBlobCache.set(path, url);
      img.src = url;
      img.classList.remove('hidden');
      fallback?.classList.add('hidden');
    } catch {
      iconBlobCache.set(path, null);
      img.classList.add('hidden');
      fallback?.classList.remove('hidden');
    }
  }

  function hydrateIcons(root) {
    root?.querySelectorAll('img.app-icon-img[data-icon-path]').forEach((img) => {
      void loadAppIconImg(img);
    });
  }

  const SYSTEM_TOOLS = [
    {
      id: 'sys_env',
      titleKey: 'launchpad.systemEnv',
      title: '环境变量管理',
      subtitle: '暂不可用',
      icon: 'env',
      action: 'env',
      disabled: true,
    },
    {
      id: 'sys_lan',
      titleKey: 'launchpad.systemLan',
      title: '局域网设备发现',
      subtitleKey: 'launchpad.systemLanHint',
      subtitle: '扫描局域网在线设备',
      icon: 'lan',
      action: 'lan',
    },
  ];

  function renderSystemGrid() {
    const grid = document.getElementById('tray-system-grid');
    if (!grid) return;
    grid.innerHTML = SYSTEM_TOOLS.map((item) => {
      const title = tKey(item.titleKey, item.title);
      const subtitle = item.disabled
        ? tKey('launchpad.systemEnvDisabled', item.subtitle || '暂不可用')
        : tKey(item.subtitleKey, item.subtitle || '');
      return `
        <div class="launchpad-tile launchpad-tile-system${item.disabled ? ' launchpad-tile-disabled' : ''}"
             data-system-action="${escapeAttr(item.action)}"
             ${item.disabled ? 'data-system-disabled="1"' : ''}
             title="${escapeAttr(subtitle || title)}">
          <button type="button" class="launchpad-tile-btn" ${item.disabled ? 'disabled aria-disabled="true"' : ''}>
            ${glyphIconHtml(item.icon, title)}
            <span class="launchpad-tile-title">${escapeHtmlLocal(title)}</span>
            ${subtitle ? `<span class="launchpad-tile-sub">${escapeHtmlLocal(subtitle)}</span>` : ''}
          </button>
        </div>`;
    }).join('');

    grid.querySelectorAll('.launchpad-tile-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tile = btn.closest('.launchpad-tile');
        if (tile?.dataset.systemDisabled === '1') return;
        const action = tile?.dataset.systemAction;
        if (action === 'lan') {
          postHost({ cmd: 'trayOpenMain', action: 'systemLan' });
        } else if (action === 'env') {
          postHost({ cmd: 'trayOpenMain', action: 'systemEnv' });
        }
      });
    });
  }

  function lockedHintHtml() {
    return `<p class="launchpad-empty-hint launchpad-locked-hint">${escapeHtmlLocal(
      tKey('launchpad.requiresProject', '需要先创建项目后才能使用'),
    )}</p>`;
  }

  function renderAppsGrid() {
    const grid = document.getElementById('tray-apps-grid');
    if (!grid) return;
    if (!hasProject()) {
      grid.innerHTML = lockedHintHtml();
      return;
    }
    if (!savedApps.length) {
      grid.innerHTML = `<p class="launchpad-empty-hint">${escapeHtmlLocal(
        tKey('launchpad.installedEmptyHint', '请使用「选择程序」或「选择文件夹」手动添加'),
      )}</p>`;
      return;
    }
    grid.innerHTML = savedApps.map((app) => `
      <div class="launchpad-tile app-card" data-app-id="${escapeAttr(app.id)}" title="${escapeAttr(app.path)}">
        <button type="button" class="launchpad-tile-btn app-launch-btn" title="${escapeAttr(app.name)}">
          ${appIconHtml(app.path, app.name)}
          <span class="launchpad-tile-title app-name">${escapeHtmlLocal(app.name)}</span>
        </button>
      </div>
    `).join('');
    hydrateIcons(grid);
    grid.querySelectorAll('.app-launch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.closest('.app-card')?.dataset.appId;
        if (id) void launchSavedApp(id);
      });
    });
  }

  function shortcutSubtitle(item) {
    if (item.kind === 'page') return tKey(`nav.${item.target}`, item.target);
    if (item.kind === 'url') return item.target || '';
    if (item.kind === 'terminal') return item.target || tKey('launchpad.projectCwd', '项目目录');
    if (item.kind === 'command') {
      const cmd = (item.target || '').trim();
      return cmd.length > 48 ? `${cmd.slice(0, 45)}...` : cmd;
    }
    if (item.target) {
      const parts = String(item.target).split(/[/\\]/);
      return parts[parts.length - 1] || item.target;
    }
    return '';
  }

  function renderCustomGrid() {
    const grid = document.getElementById('tray-custom-grid');
    if (!grid) return;
    if (!hasProject()) {
      grid.innerHTML = lockedHintHtml();
      return;
    }
    if (!customShortcuts.length) {
      grid.innerHTML = `<p class="launchpad-empty-hint">${escapeHtmlLocal(
        tKey('launchpad.customEmpty', '暂无自定义按钮，点击 + 添加'),
      )}</p>`;
      return;
    }
    grid.innerHTML = customShortcuts.map((item) => {
      const title = item.title || '';
      const subtitle = shortcutSubtitle(item);
      const icon = item.icon
        || (item.kind === 'terminal' ? 'terminal'
          : item.kind === 'page' ? 'page'
            : item.kind === 'url' ? 'url'
              : item.kind === 'path' ? 'path'
                : item.kind === 'command' ? 'command'
                  : item.kind === 'ps1' ? 'ps1'
                    : item.kind === 'bat' ? 'bat' : 'custom');
      const pathHint = item.kind === 'path' && item.target && item.target !== '__project__'
        ? item.target
        : '';
      const useAppIcon = pathHint && /\.(exe|lnk|app)$/i.test(pathHint);
      const iconInner = useAppIcon ? appIconHtml(pathHint, title) : glyphIconHtml(icon, title);
      return `
        <div class="launchpad-tile" data-shortcut-id="${escapeAttr(item.id)}" title="${escapeAttr(pathHint || subtitle || title)}">
          <button type="button" class="launchpad-tile-btn">
            ${iconInner}
            <span class="launchpad-tile-title">${escapeHtmlLocal(title)}</span>
            ${subtitle ? `<span class="launchpad-tile-sub">${escapeHtmlLocal(subtitle)}</span>` : ''}
          </button>
        </div>`;
    }).join('');
    hydrateIcons(grid);
    grid.querySelectorAll('.launchpad-tile-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.closest('.launchpad-tile')?.dataset.shortcutId;
        const item = customShortcuts.find((x) => x.id === id);
        if (item) void runShortcut(item);
      });
    });
  }

  function syncProjectSections() {
    document.querySelectorAll('.launchpad-section-project').forEach((el) => {
      el.classList.toggle('launchpad-section-disabled', !hasProject());
    });
    document.querySelector('.tray-launchpad-shell')
      ?.classList.toggle('launchpad-project-locked', !hasProject());
  }

  async function ensureSession() {
    let token = typeof getSessionToken === 'function'
      ? getSessionToken()
      : localStorage.getItem(SESSION_TOKEN_KEY);
    if (token) return token;
    const res = await api('/steam/session', { method: 'POST' });
    if (res?.session_token && typeof setSessionToken === 'function') {
      setSessionToken(res.session_token);
    } else if (res?.session_token) {
      localStorage.setItem(SESSION_TOKEN_KEY, res.session_token);
    }
    return res?.session_token || null;
  }

  async function loadData() {
    setStatus('');
    try {
      await ensureSession();
      if (typeof loadUiState === 'function') await loadUiState();
      if (typeof applyPreferences === 'function') applyPreferences();
      if (typeof applyDocumentI18n === 'function') applyDocumentI18n();

      try {
        activeProject = await api('/projects/active');
      } catch {
        activeProject = null;
      }

      if (hasProject()) {
        savedApps = await api(`/apps${projectQuery()}`);
        const raw = typeof uiGetProjectScoped === 'function'
          ? uiGetProjectScoped('launchpad.shortcuts')
          : null;
        customShortcuts = Array.isArray(raw) ? raw.filter((x) => x && x.id && x.title) : [];
      } else {
        savedApps = [];
        customShortcuts = [];
      }

      syncProjectSections();
      renderSystemGrid();
      renderAppsGrid();
      renderCustomGrid();
      bootDone = true;
    } catch (err) {
      setStatus(err?.message || '加载失败', true);
      renderSystemGrid();
    }
  }

  async function launchSavedApp(appId) {
    try {
      await api(`/apps/${encodeURIComponent(appId)}/launch${projectQuery()}`, { method: 'POST' });
      postHost({ cmd: 'trayHide' });
    } catch (err) {
      setStatus(err?.message || tKey('launchpad.launchFailed', '启动失败'), true);
    }
  }

  function resolveTarget(item) {
    if (item.target === '__project__') return getProjectCwd();
    return item.target || '';
  }

  async function runShortcut(item) {
    try {
      switch (item.kind) {
        case 'page':
          postHost({ cmd: 'trayOpenMain', action: 'page', page: item.target || 'apps' });
          return;
        case 'terminal':
          postHost({
            cmd: 'trayOpenMain',
            action: 'terminal',
            cwd: resolveTarget(item) || getProjectCwd() || '',
          });
          return;
        case 'command':
          postHost({
            cmd: 'trayOpenMain',
            action: 'command',
            command: (item.target || '').trim(),
            cwd: item.cwd || getProjectCwd() || '',
          });
          return;
        case 'path': {
          const path = resolveTarget(item);
          if (!path) {
            setStatus(tKey('launchpad.noProjectPath', '当前项目未配置工作目录'), true);
            return;
          }
          await api('/apps/launch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path }),
          });
          postHost({ cmd: 'trayHide' });
          return;
        }
        case 'url': {
          let url = (item.target || '').trim();
          if (!url) {
            setStatus(tKey('launchpad.urlRequired', '请输入网址'), true);
            return;
          }
          if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
          await api('/apps/open-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
          });
          postHost({ cmd: 'trayHide' });
          return;
        }
        case 'ps1':
        case 'bat': {
          const scriptPath = (item.target || '').trim();
          if (!scriptPath) {
            setStatus(tKey('launchpad.scriptRequired', '请选择或输入脚本路径'), true);
            return;
          }
          await api('/apps/run-script', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              path: scriptPath,
              kind: item.kind,
              cwd: (item.cwd || '').trim() || null,
              args: (item.args || '').trim() || null,
              close_previous: !!item.closePrevious,
            }),
          });
          postHost({ cmd: 'trayHide' });
          return;
        }
        default:
          setStatus(tKey('launchpad.launchFailed', '启动失败'), true);
      }
    } catch (err) {
      setStatus(err?.message || tKey('launchpad.launchFailed', '启动失败'), true);
    }
  }

  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      void loadData();
    }, 40);
  }

  function bindHost() {
    document.getElementById('tray-open-main-btn')?.addEventListener('click', () => {
      postHost({ cmd: 'trayOpenMain', action: 'show' });
    });

    document.addEventListener('mouseenter', () => postHost({ cmd: 'trayMouseEnter' }), true);
    document.addEventListener('mouseleave', () => postHost({ cmd: 'trayMouseLeave' }), true);
    document.body.addEventListener('mouseenter', () => postHost({ cmd: 'trayMouseEnter' }));
    document.body.addEventListener('mouseleave', () => postHost({ cmd: 'trayMouseLeave' }));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') postHost({ cmd: 'trayHide' });
    });

    if (!host) return;
    host.addEventListener('message', (event) => {
      const data = event?.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'trayShow' || data.type === 'trayRefresh') {
        scheduleRefresh();
      }
    });
  }

  // Prevent app.js health badge noise if elements missing
  bindHost();
  void loadData().then(() => {
    postHost({ cmd: 'trayReady' });
  });

  // Expose for debugging
  window.__trayLaunchpadRefresh = () => scheduleRefresh();
  window.__trayLaunchpadBooted = () => bootDone;
})();

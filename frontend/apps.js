// --- 启动台：软件与自定义按钮 ---

let savedApps = [];
let installedApps = [];
let manualPickPath = null;
let customShortcuts = [];
let editingShortcutId = null;
let searchDebounce = null;
const appIconBlobCache = new Map();

function lp(textKey, fallback, vars) {
  return typeof t === 'function' ? t(textKey, vars) : fallback;
}

function getActiveProjectCwd() {
  if (typeof getActiveProject === 'function' && typeof getProjectCwd === 'function') {
    return getProjectCwd(getActiveProject()) || '';
  }
  return '';
}

function isLaunchpadProjectEnabled() {
  return typeof hasActiveProjects === 'function' ? hasActiveProjects() : true;
}

function launchpadProjectLockedHint() {
  return lp('launchpad.requiresProject', '需要先创建项目后才能使用');
}

function syncLaunchpadProjectSections() {
  const enabled = isLaunchpadProjectEnabled();
  document.querySelectorAll('.launchpad-section-project').forEach((el) => {
    el.classList.toggle('launchpad-section-disabled', !enabled);
    el.setAttribute('aria-disabled', enabled ? 'false' : 'true');
  });
  document.querySelector('#page-apps .launchpad-shell')?.classList.toggle('launchpad-project-locked', !enabled);
  launchpadHoverPanelEl?.querySelector('.launchpad-hover-shell')
    ?.classList.toggle('launchpad-project-locked', !enabled);
}

function renderLaunchpadProjectLockedGrid(grid) {
  if (!grid) return;
  grid.innerHTML = `<p class="launchpad-empty-hint launchpad-locked-hint">${escapeHtml(launchpadProjectLockedHint())}</p>`;
}

function getScriptDirectory(scriptPath) {
  const p = (scriptPath || '').trim();
  if (!p) return '';
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return idx > 0 ? p.slice(0, idx) : '';
}

function initApps() {
  bindAppsEvents();
  bindLaunchpadEvents();
  initLaunchpadHoverPreview();
  if (typeof initSystemTools === 'function') initSystemTools();
}

let launchpadHoverCloseTimer = null;
let launchpadHoverDataLoaded = false;
let launchpadHoverPanelEl = null;

function isLaunchpadPageActive() {
  return document.getElementById('page-apps')?.classList.contains('active') === true;
}

function getLaunchpadNavItem() {
  return document.querySelector('#main-nav .nav-item[data-page="apps"]');
}

function isInLaunchpadHoverZone(node) {
  if (!node || !(node instanceof Node)) return false;
  const navItem = getLaunchpadNavItem();
  if (navItem?.contains(node)) return true;
  if (launchpadHoverPanelEl?.contains(node)) return true;
  return false;
}

function ensureLaunchpadHoverPanel() {
  if (launchpadHoverPanelEl) return launchpadHoverPanelEl;

  let panel = document.getElementById('launchpad-hover-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'launchpad-hover-panel';
    panel.className = 'launchpad-hover-panel hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', lp('launchpad.title', '启动台'));
    panel.innerHTML = `
      <div class="launchpad-hover-panel-inner launchpad-shell launchpad-hover-shell">
        <header class="launchpad-header">
          <div>
            <h2 class="launchpad-title">${escapeHtml(lp('launchpad.title', '启动台'))}</h2>
            <p class="launchpad-subtitle">${escapeHtml(lp('launchpad.subtitle', '一键打开终端、常用页面与本地软件'))}</p>
          </div>
        </header>
        <div class="launchpad-body">
          <section class="launchpad-section">
            <h3 class="launchpad-section-title">${escapeHtml(lp('launchpad.systemTitle', '系统'))}</h3>
            <div id="launchpad-hover-system-grid" class="launchpad-grid"></div>
          </section>
          <section class="launchpad-section launchpad-section-project">
            <h3 class="launchpad-section-title">${escapeHtml(lp('launchpad.appsTitle', '我的软件'))}</h3>
            <div id="launchpad-hover-apps-grid" class="launchpad-grid">
              <div class="loading">${escapeHtml(lp('common.loading', '加载中...'))}</div>
            </div>
          </section>
          <section class="launchpad-section launchpad-section-project">
            <h3 class="launchpad-section-title">${escapeHtml(lp('launchpad.customTitle', '自定义按钮'))}</h3>
            <div id="launchpad-hover-custom-grid" class="launchpad-grid"></div>
          </section>
        </div>
      </div>`;
    document.body.appendChild(panel);
  }

  if (panel.dataset.launchpadHoverBound !== '1') {
    panel.dataset.launchpadHoverBound = '1';
    panel.addEventListener('mouseenter', cancelLaunchpadHoverClose);
    panel.addEventListener('mouseleave', (e) => {
      if (!isInLaunchpadHoverZone(e.relatedTarget)) scheduleLaunchpadHoverClose();
    });
  }

  launchpadHoverPanelEl = panel;
  return panel;
}

function positionLaunchpadHoverPanel() {
  const panel = launchpadHoverPanelEl;
  const navItem = getLaunchpadNavItem();
  const sidebar = document.querySelector('.sidebar-shell');
  if (!panel || !navItem || !sidebar) return;

  const sidebarRect = sidebar.getBoundingClientRect();
  const navRect = navItem.getBoundingClientRect();
  const gap = 8;
  const maxWidth = Math.max(280, window.innerWidth - sidebarRect.right - gap - 16);
  const maxHeight = Math.max(240, window.innerHeight - 16);

  panel.style.left = `${sidebarRect.right + gap}px`;
  panel.style.top = `${Math.max(8, Math.min(navRect.top - 8, window.innerHeight - 200))}px`;
  panel.style.width = `${Math.min(520, maxWidth)}px`;
  panel.style.maxHeight = `${maxHeight}px`;
}

function cancelLaunchpadHoverClose() {
  clearTimeout(launchpadHoverCloseTimer);
  launchpadHoverCloseTimer = null;
}

function scheduleLaunchpadHoverClose() {
  cancelLaunchpadHoverClose();
  launchpadHoverCloseTimer = window.setTimeout(() => {
    hideLaunchpadHoverPanel();
  }, 120);
}

function hideLaunchpadHoverPanel() {
  cancelLaunchpadHoverClose();
  if (!launchpadHoverPanelEl) return;
  launchpadHoverPanelEl.classList.add('hidden');
  launchpadHoverPanelEl.setAttribute('aria-hidden', 'true');
}

async function ensureLaunchpadHoverData() {
  loadCustomShortcuts();
  syncLaunchpadProjectSections();
  if (!isLaunchpadProjectEnabled()) {
    launchpadHoverDataLoaded = true;
    renderLaunchpadHoverGrids();
    return;
  }
  if (launchpadHoverDataLoaded) {
    renderLaunchpadHoverGrids();
    return;
  }

  const appsGrid = document.getElementById('launchpad-hover-apps-grid');
  if (appsGrid) appsGrid.innerHTML = `<div class="loading">${escapeHtml(lp('common.loading', '加载中...'))}</div>`;

  try {
    savedApps = await api(`/apps${appsProjectQuery()}`);
    launchpadHoverDataLoaded = true;
  } catch (e) {
    if (appsGrid) {
      appsGrid.innerHTML = `<div class="launchpad-empty-hint">${escapeHtml(lp('launchpad.launchFailed', '启动失败'))}: ${escapeHtml(e.message)}</div>`;
    }
    return;
  }

  renderLaunchpadHoverGrids();
}

function renderLaunchpadHoverGrids() {
  syncLaunchpadProjectSections();
  if (typeof renderSystemGrid === 'function') {
    renderSystemGrid(document.getElementById('launchpad-hover-system-grid'), { preview: true });
  }
  if (!isLaunchpadProjectEnabled()) {
    renderLaunchpadProjectLockedGrid(document.getElementById('launchpad-hover-apps-grid'));
    renderLaunchpadProjectLockedGrid(document.getElementById('launchpad-hover-custom-grid'));
    return;
  }
  renderAppsGrid({
    gridEl: document.getElementById('launchpad-hover-apps-grid'),
    preview: true,
  });
  renderCustomShortcutsGrid(document.getElementById('launchpad-hover-custom-grid'), { preview: true });
}

function refreshLaunchpadHoverPanel() {
  if (!launchpadHoverPanelEl || launchpadHoverPanelEl.classList.contains('hidden')) return;
  renderLaunchpadHoverGrids();
}

async function showLaunchpadHoverPanel() {
  if (typeof isMobileLayout === 'function' && isMobileLayout()) return;
  if (isLaunchpadPageActive()) return;

  const panel = ensureLaunchpadHoverPanel();
  cancelLaunchpadHoverClose();
  positionLaunchpadHoverPanel();
  panel.classList.remove('hidden');
  panel.setAttribute('aria-hidden', 'false');
  await ensureLaunchpadHoverData();
  positionLaunchpadHoverPanel();
}

function initLaunchpadHoverPreview() {
  const navItem = getLaunchpadNavItem();
  if (!navItem) return;
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  ensureLaunchpadHoverPanel();

  navItem.addEventListener('mouseenter', () => {
    if (isLaunchpadPageActive()) return;
    showLaunchpadHoverPanel();
  });

  navItem.addEventListener('mouseleave', (e) => {
    if (!isInLaunchpadHoverZone(e.relatedTarget)) scheduleLaunchpadHoverClose();
  });

  window.addEventListener('resize', () => {
    if (launchpadHoverPanelEl && !launchpadHoverPanelEl.classList.contains('hidden')) {
      positionLaunchpadHoverPanel();
    }
  });
}

window.hideLaunchpadHoverPanel = hideLaunchpadHoverPanel;

function bindLaunchpadEvents() {
  document.querySelectorAll('[data-close-launchpad-shortcut]').forEach((el) => {
    el.addEventListener('click', closeLaunchpadShortcutModal);
  });
  document.getElementById('launchpad-shortcut-kind')?.addEventListener('change', syncLaunchpadShortcutForm);
  document.getElementById('launchpad-shortcut-form')?.addEventListener('submit', submitLaunchpadShortcut);
  document.getElementById('launchpad-custom-grid')?.addEventListener('click', (e) => {
    if (e.target.closest('#launchpad-add-shortcut-btn')) openLaunchpadShortcutModal();
  });
}

function bindAppsEvents() {
  document.getElementById('apps-grid')?.addEventListener('click', (e) => {
    if (e.target.closest('#apps-add-btn')) openAppsModal();
  });
  document.querySelectorAll('[data-close-apps-modal]').forEach((el) => {
    el.addEventListener('click', closeAppsModal);
  });
  document.getElementById('apps-search')?.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => loadInstalledApps(), 250);
  });
  document.getElementById('apps-rescan')?.addEventListener('click', rescanInstalled);
  document.getElementById('apps-manual-add')?.addEventListener('click', addManualApp);
}

function initLaunchpadGridDragReorder(container, options = {}) {
  if (!container || container.dataset.launchpadDragBound === '1') return;
  container.dataset.launchpadDragBound = '1';
  if (!container.style.position) container.style.position = 'relative';

  const {
    itemSelector = '.launchpad-tile:not(.launchpad-tile-add)',
    getItemId = (el) => el.dataset.launchId || el.dataset.id,
    onReorder,
  } = options;
  if (typeof onReorder !== 'function') return;

  let dragId = null;
  let dropBeforeId = null;

  const clearIndicator = () => {
    container.querySelectorAll('.tab-list-drop-indicator').forEach((el) => el.remove());
    dropBeforeId = null;
  };

  const showIndicator = (beforeId) => {
    if (!beforeId || beforeId === dragId) {
      clearIndicator();
      return;
    }
    if (dropBeforeId === beforeId && container.querySelector('.tab-list-drop-indicator')) return;
    container.querySelectorAll('.tab-list-drop-indicator').forEach((el) => el.remove());
    dropBeforeId = beforeId;
    const line = document.createElement('div');
    line.className = 'tab-list-drop-indicator';
    line.setAttribute('aria-hidden', 'true');
    if (typeof positionTabDropIndicator === 'function') {
      positionTabDropIndicator(line, container, beforeId, itemSelector, getItemId);
    }
    container.appendChild(line);
  };

  container.addEventListener('dragstart', (e) => {
    const tile = e.target.closest(itemSelector);
    if (!tile || !container.contains(tile)) return;
    dragId = getItemId(tile);
    dropBeforeId = null;
    tile.classList.add('launchpad-tile-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `launchpad:${dragId}`);
  });

  container.addEventListener('dragend', () => {
    dragId = null;
    container.querySelectorAll(`${itemSelector}.launchpad-tile-dragging`).forEach((el) => {
      el.classList.remove('launchpad-tile-dragging');
    });
    clearIndicator();
  });

  container.addEventListener('dragover', (e) => {
    if (!dragId || !e.dataTransfer.types.includes('text/plain')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const beforeId = typeof getTabDropTarget === 'function'
      ? getTabDropTarget(container, e.clientX, dragId, itemSelector, getItemId)
      : null;
    showIndicator(beforeId);
  });

  container.addEventListener('dragleave', (e) => {
    if (!container.contains(e.relatedTarget)) clearIndicator();
  });

  container.addEventListener('drop', (e) => {
    const raw = e.dataTransfer.getData('text/plain') || '';
    if (!raw.startsWith('launchpad:')) return;
    e.preventDefault();
    const fromId = raw.slice('launchpad:'.length);
    const toId = dropBeforeId
      || (typeof getTabDropTarget === 'function'
        ? getTabDropTarget(container, e.clientX, fromId, itemSelector, getItemId)
        : null);
    clearIndicator();
    dragId = null;
    if (fromId && toId && fromId !== toId) onReorder(fromId, toId);
  });
}

function appsProjectQuery() {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  return pid ? `?project_id=${encodeURIComponent(pid)}` : '';
}

function loadCustomShortcuts() {
  if (typeof uiGetProjectScoped === 'function') {
    const raw = uiGetProjectScoped('launchpad.shortcuts');
    if (Array.isArray(raw)) {
      customShortcuts = raw.filter(isValidShortcut);
      return;
    }
  }
  customShortcuts = [];
}

function resolveShortcutForLaunch(item) {
  if (!item?.id) return item;
  loadCustomShortcuts();
  return customShortcuts.find((x) => x.id === item.id) || item;
}

function saveCustomShortcuts() {
  if (typeof uiSetProjectScoped === 'function') {
    uiSetProjectScoped('launchpad.shortcuts', customShortcuts);
  }
}

function isValidShortcut(item) {
  return item
    && typeof item.id === 'string'
    && ['terminal', 'command', 'ps1', 'bat', 'path', 'page', 'url'].includes(item.kind)
    && typeof item.title === 'string'
    && item.title.trim()
    && (item.kind !== 'command' || (typeof item.target === 'string' && item.target.trim()))
    && (!['ps1', 'bat'].includes(item.kind) || (typeof item.target === 'string' && item.target.trim()));
}

function newShortcutId() {
  return `lp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function loadApps() {
  const appsGrid = document.getElementById('apps-grid');
  const customGrid = document.getElementById('launchpad-custom-grid');
  syncLaunchpadProjectSections();

  if (typeof renderSystemGrid === 'function') {
    renderSystemGrid(document.getElementById('launchpad-system-grid'));
  }

  if (!isLaunchpadProjectEnabled()) {
    launchpadHoverDataLoaded = true;
    renderLaunchpadProjectLockedGrid(appsGrid);
    renderLaunchpadProjectLockedGrid(customGrid);
    refreshLaunchpadHoverPanel();
    return;
  }

  if (appsGrid) appsGrid.innerHTML = '<div class="loading">加载中...</div>';

  loadCustomShortcuts();
  launchpadHoverDataLoaded = false;

  try {
    savedApps = await api(`/apps${appsProjectQuery()}`);
    launchpadHoverDataLoaded = true;
    renderAppsGrid();
  } catch (e) {
    if (appsGrid) {
      appsGrid.innerHTML = `<div class="loading">加载失败: ${escapeHtml(e.message)}</div>`;
    }
  }

  renderCustomShortcutsGrid(customGrid);
  refreshLaunchpadHoverPanel();
}

function launchpadIconHtml(icon, title, sizeClass = 'launchpad-icon-lg') {
  const letter = (title || '?').charAt(0).toUpperCase();
  return `
    <span class="launchpad-icon ${sizeClass} launchpad-icon-${escapeAttr(icon || 'custom')}" aria-hidden="true">
      <span class="launchpad-icon-glyph">${escapeHtml(launchpadIconGlyph(icon))}</span>
      <span class="launchpad-icon-fallback">${escapeHtml(letter)}</span>
    </span>`;
}

function launchpadIconGlyph(icon) {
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

function launchpadTileHtml(item, { removable = false } = {}) {
  const title = item.titleKey ? lp(item.titleKey, item.title) : item.title;
  const subtitle = item.subtitleKey ? lp(item.subtitleKey, item.subtitle || '') : (item.subtitle || '');
  const icon = item.icon || (item.kind === 'terminal' ? 'terminal' : item.kind === 'page' ? 'page' : item.kind === 'url' ? 'url' : item.kind === 'path' ? 'path' : item.kind === 'command' ? 'command' : item.kind === 'ps1' ? 'ps1' : item.kind === 'bat' ? 'bat' : 'custom');
  const pathHint = item.kind === 'path' && item.target && item.target !== '__project__'
    ? item.target
    : (item.kind === 'url' && item.target ? item.target : (item.kind === 'terminal' && item.target ? item.target : (['ps1', 'bat'].includes(item.kind) && item.target ? item.target : '')));
  const useAppIcon = item.kind === 'path' && pathHint && /\.(exe|lnk|app)$/i.test(pathHint);

  let iconInner = launchpadIconHtml(icon, title);
  if (useAppIcon) {
    iconInner = appIconHtml(pathHint, title, 'app-icon-lg');
  }

  return `
    <div class="launchpad-tile${removable ? ' launchpad-tile-custom' : ''}"
         data-launch-id="${escapeAttr(item.id)}"
         data-launch-builtin="${item.builtin ? '1' : '0'}"
         draggable="true"
         title="${escapeAttr(pathHint || subtitle || title)}">
      <button type="button" class="launchpad-tile-btn">
        ${iconInner}
        <span class="launchpad-tile-title">${escapeHtml(title)}</span>
        ${subtitle ? `<span class="launchpad-tile-sub">${escapeHtml(subtitle)}</span>` : ''}
      </button>
    </div>`;
}

function bindLaunchpadTileGrid(grid, onLaunch) {
  if (!grid) return;
  grid.querySelectorAll('.launchpad-tile-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tile = btn.closest('.launchpad-tile');
      if (!tile) return;
      onLaunch(tile.dataset.launchId, tile.dataset.launchBuiltin === '1');
    });
  });
  hydrateAppIcons(grid);
}

function renderCustomShortcutsGrid(gridEl, options = {}) {
  const grid = gridEl || document.getElementById('launchpad-custom-grid');
  if (!grid) return;
  const preview = options.preview === true;
  if (!isLaunchpadProjectEnabled()) {
    renderLaunchpadProjectLockedGrid(grid);
    return;
  }
  delete grid.dataset.launchpadDragBound;

  const tilesHtml = customShortcuts.map((item) => launchpadTileHtml(item, { removable: !preview })).join('');

  grid.innerHTML = preview
    ? (tilesHtml || `<p class="launchpad-empty-hint">${escapeHtml(lp('launchpad.customEmpty', '暂无自定义按钮，点击 + 添加'))}</p>`)
    : tilesHtml + launchpadAddTileHtml(
      'launchpad-add-shortcut-btn',
      'launchpad.addShortcut',
      '添加按钮',
    );

  bindLaunchpadTileGrid(grid, (id) => {
    const item = customShortcuts.find((x) => x.id === id);
    if (item) {
      executeLaunchAction(item);
      if (preview) hideLaunchpadHoverPanel();
    }
  });

  if (preview) {
    grid.querySelectorAll('.launchpad-tile').forEach((tile) => tile.removeAttribute('draggable'));
    return;
  }

  initLaunchpadGridDragReorder(grid, {
    getItemId: (el) => el.dataset.launchId,
    onReorder: (fromId, toId) => {
      if (typeof reorderById !== 'function') return;
      customShortcuts = reorderById(customShortcuts, fromId, toId, (x) => x.id);
      saveCustomShortcuts();
      renderCustomShortcutsGrid(grid);
    },
  });
}

function shortcutSubtitle(item) {
  if (item.kind === 'page') return lp(`nav.${item.target}`, item.target);
  if (item.kind === 'url') return formatUrlSubtitle(item.target);
  if (item.kind === 'terminal') return item.target || lp('launchpad.projectCwd', '项目目录');
  if (item.kind === 'command') {
    const cmd = (item.target || '').trim();
    return cmd.length > 48 ? `${cmd.slice(0, 45)}...` : cmd;
  }
  if (item.kind === 'ps1' || item.kind === 'bat') {
    const parts = (item.target || '').split(/[/\\]/);
    const name = parts[parts.length - 1] || item.target || '';
    const args = (item.args || '').trim();
    if (args) {
      const line = `${name} ${args}`;
      return line.length > 48 ? `${line.slice(0, 45)}...` : line;
    }
    if (item.kind === 'ps1') {
      const dir = (item.cwd || '').trim() || getScriptDirectory(item.target);
      if (dir) {
        const dirParts = dir.split(/[/\\]/);
        const dirName = dirParts[dirParts.length - 1] || dir;
        return dirName ? `${name} · ${dirName}` : name;
      }
    }
    return name;
  }
  if (item.target) {
    const parts = item.target.split(/[/\\]/);
    return parts[parts.length - 1] || item.target;
  }
  return '';
}

function formatUrlSubtitle(url) {
  const raw = (url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`);
    return parsed.hostname + (parsed.pathname !== '/' ? parsed.pathname : '');
  } catch {
    return raw;
  }
}

function normalizeLaunchUrl(url) {
  const raw = (url || '').trim();
  if (!raw) return '';
  return raw.includes('://') ? raw : `https://${raw}`;
}

function isValidLaunchUrl(url) {
  try {
    const parsed = new URL(normalizeLaunchUrl(url));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveLaunchTarget(item) {
  if (item.target === '__project__') return getActiveProjectCwd();
  return item.target || '';
}

async function executeLaunchAction(item) {
  try {
    switch (item.kind) {
      case 'page':
        if (typeof switchPage === 'function') switchPage(item.target);
        break;
      case 'terminal':
        openTerminalAt(resolveLaunchTarget(item) || getActiveProjectCwd());
        break;
      case 'path': {
        const path = resolveLaunchTarget(item);
        if (!path) {
          await showAlert(lp('launchpad.noProjectPath', '当前项目未配置工作目录'));
          return;
        }
        await launchPath(path);
        break;
      }
      case 'url': {
        const url = (item.target || '').trim();
        if (!url) {
          await showAlert(lp('launchpad.urlRequired', '请输入网址'));
          return;
        }
        if (!isValidLaunchUrl(url)) {
          await showAlert(lp('launchpad.urlInvalid', '请输入有效的 http 或 https 网址'));
          return;
        }
        await launchUrl(normalizeLaunchUrl(url));
        break;
      }
      case 'command': {
        const cmd = (item.target || '').trim();
        if (!cmd) {
          await showAlert(lp('launchpad.commandRequired', '请输入命令'));
          return;
        }
        const cwd = item.cwd || getActiveProjectCwd();
        if (typeof runTerminalCommand === 'function') {
          runTerminalCommand(cmd, cwd);
        } else {
          openTerminalAt(cwd);
        }
        break;
      }
      case 'ps1':
      case 'bat': {
        const shortcut = resolveShortcutForLaunch(item);
        const scriptPath = (shortcut.target || '').trim();
        if (!scriptPath) {
          await showAlert(lp('launchpad.scriptRequired', '请选择或输入脚本路径'));
          return;
        }
        const scriptArgs = (shortcut.args || '').trim();
        await launchScript(
          scriptPath,
          shortcut.kind,
          (shortcut.cwd || '').trim() || null,
          scriptArgs || null,
          !!shortcut.closePrevious,
        );
        break;
      }
      default:
        break;
    }
  } catch (e) {
    await showAlert(`${lp('launchpad.launchFailed', '启动失败')}: ${e.message}`);
  }
}

function openTerminalAt(path) {
  if (typeof switchPage === 'function') switchPage('terminal');
  const cwd = path || getActiveProjectCwd();
  requestAnimationFrame(() => {
    if (cwd && typeof setTerminalCwd === 'function') setTerminalCwd(cwd);
  });
}

async function launchPath(path) {
  await api('/apps/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

async function launchUrl(url) {
  await api('/apps/open-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
}

async function launchScript(path, kind, cwd, args, closePrevious = false) {
  const scriptArgs = (args || '').trim();
  await api('/apps/run-script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path,
      kind,
      cwd: cwd || null,
      args: scriptArgs || null,
      close_previous: !!closePrevious,
    }),
  });
}

function openLaunchpadShortcutModal() {
  if (!isLaunchpadProjectEnabled()) {
    void showAlert(launchpadProjectLockedHint());
    return;
  }
  editingShortcutId = null;
  const modal = document.getElementById('launchpad-shortcut-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.getElementById('launchpad-shortcut-form')?.reset();
  if (typeof window.setPathField === 'function') {
    window.setPathField('launchpad-shortcut-target', '');
    window.setPathField('launchpad-shortcut-cwd', '');
  }
  syncLaunchpadShortcutForm();
  updateLaunchpadShortcutModalMode();
}

function editCustomShortcut(id) {
  const item = customShortcuts.find((x) => x.id === id);
  if (!item) return;
  editingShortcutId = id;
  const modal = document.getElementById('launchpad-shortcut-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.getElementById('launchpad-shortcut-form')?.reset();

  const kindEl = document.getElementById('launchpad-shortcut-kind');
  const titleEl = document.getElementById('launchpad-shortcut-title');
  const targetUrlEl = document.getElementById('launchpad-shortcut-target-url');
  const commandEl = document.getElementById('launchpad-shortcut-command');
  const argsEl = document.getElementById('launchpad-shortcut-args');
  const closePrevEl = document.getElementById('launchpad-shortcut-close-previous');
  const pageEl = document.getElementById('launchpad-shortcut-page');

  if (kindEl) kindEl.value = item.kind;
  if (titleEl) titleEl.value = item.title;
  if (pageEl && item.kind === 'page') pageEl.value = item.target || 'terminal';
  if (commandEl && item.kind === 'command') commandEl.value = item.target || '';
  if (item.kind === 'url' && targetUrlEl) {
    targetUrlEl.value = item.target || '';
  } else if (item.kind !== 'page' && item.kind !== 'command' && typeof window.setPathField === 'function') {
    window.setPathField('launchpad-shortcut-target', item.target || '');
  }
  if (typeof window.setPathField === 'function') {
    window.setPathField('launchpad-shortcut-cwd', item.cwd || '');
  }
  if (argsEl) argsEl.value = item.args || '';
  if (closePrevEl) closePrevEl.checked = !!item.closePrevious;

  syncLaunchpadShortcutForm();
  updateLaunchpadShortcutModalMode();
}

function updateLaunchpadShortcutModalMode() {
  const isEdit = !!editingShortcutId;
  const titleEl = document.getElementById('launchpad-shortcut-modal-title');
  const submitBtn = document.getElementById('launchpad-shortcut-submit');
  if (titleEl) {
    titleEl.textContent = lp(
      isEdit ? 'launchpad.editShortcutTitle' : 'launchpad.shortcutModalTitle',
      isEdit ? '编辑启动按钮' : '添加启动按钮',
    );
  }
  if (submitBtn) {
    submitBtn.textContent = lp(
      isEdit ? 'launchpad.confirmSave' : 'launchpad.confirmAdd',
      isEdit ? '保存' : '添加',
    );
  }
}

function closeLaunchpadShortcutModal() {
  editingShortcutId = null;
  document.getElementById('launchpad-shortcut-modal')?.classList.add('hidden');
}

function syncLaunchpadShortcutForm() {
  const kind = document.getElementById('launchpad-shortcut-kind')?.value || 'terminal';
  const targetRow = document.getElementById('launchpad-shortcut-target-row');
  const commandRow = document.getElementById('launchpad-shortcut-command-row');
  const cwdRow = document.getElementById('launchpad-shortcut-cwd-row');
  const argsRow = document.getElementById('launchpad-shortcut-args-row');
  const closePrevRow = document.getElementById('launchpad-shortcut-close-prev-row');
  const pageRow = document.getElementById('launchpad-shortcut-page-row');
  const targetLabel = document.getElementById('launchpad-shortcut-target-label');
  const urlWrap = document.getElementById('launchpad-shortcut-target-url-wrap');
  const pathPickerWrap = document.getElementById('launchpad-shortcut-target-picker-wrap');
  const pathPickerBtn = pathPickerWrap?.querySelector('.path-picker-btn');
  const placeholderEl = pathPickerBtn?.querySelector('.path-picker-placeholder');
  const showTarget = !['page', 'command'].includes(kind);
  const showCommand = kind === 'command';
  const showCwd = ['command', 'ps1', 'bat'].includes(kind);
  const showArgs = kind === 'ps1' || kind === 'bat';
  const showScriptOptions = showArgs;
  const isUrl = kind === 'url';

  if (targetRow) targetRow.classList.toggle('hidden', !showTarget);
  if (commandRow) commandRow.classList.toggle('hidden', !showCommand);
  if (cwdRow) cwdRow.classList.toggle('hidden', !showCwd);
  if (argsRow) argsRow.classList.toggle('hidden', !showArgs);
  if (closePrevRow) closePrevRow.classList.toggle('hidden', !showScriptOptions);
  if (pageRow) pageRow.classList.toggle('hidden', kind !== 'page');
  if (urlWrap) urlWrap.classList.toggle('hidden', !isUrl);
  if (pathPickerWrap) pathPickerWrap.classList.toggle('hidden', isUrl || !showTarget);

  if (pathPickerBtn && showTarget && !isUrl) {
    let pickKind = 'folder';
    if (kind === 'path') pickKind = 'path';
    else if (kind === 'ps1' || kind === 'bat') pickKind = 'file';
    pathPickerBtn.dataset.pickKind = pickKind;
    pathPickerBtn.dataset.pickApi = '/apps/pick';
  }

  if (kind === 'terminal' && targetLabel) {
    targetLabel.textContent = lp('launchpad.shortcutTarget', '工作目录');
    if (placeholderEl) placeholderEl.textContent = lp('pathPicker.folderOptionalTerminal', '点击选择文件夹（留空则用项目默认）');
  } else if (kind === 'path' && targetLabel) {
    targetLabel.textContent = lp('launchpad.pathTarget', '程序或文件夹路径');
    if (placeholderEl) placeholderEl.textContent = lp('pathPicker.fileProgram', '点击选择程序或文件夹');
  } else if (kind === 'url' && targetLabel) {
    targetLabel.textContent = lp('launchpad.urlTarget', '网址');
  } else if (kind === 'ps1' && targetLabel) {
    targetLabel.textContent = lp('launchpad.ps1Target', 'PowerShell 脚本 (.ps1)');
    if (placeholderEl) placeholderEl.textContent = lp('pathPicker.script', '点击选择 .ps1 脚本');
  } else if (kind === 'bat' && targetLabel) {
    targetLabel.textContent = lp('launchpad.batTarget', '批处理脚本 (.bat)');
    if (placeholderEl) placeholderEl.textContent = lp('pathPicker.scriptBat', '点击选择 .bat 脚本');
  }
}

function submitLaunchpadShortcut(e) {
  e.preventDefault();
  const kind = document.getElementById('launchpad-shortcut-kind')?.value || 'terminal';
  const title = document.getElementById('launchpad-shortcut-title')?.value.trim();
  if (!title) return;

  let target = '';
  if (kind === 'page') {
    target = document.getElementById('launchpad-shortcut-page')?.value || 'terminal';
  } else if (kind === 'command') {
    target = document.getElementById('launchpad-shortcut-command')?.value.trim() || '';
  } else if (kind === 'url') {
    target = document.getElementById('launchpad-shortcut-target-url')?.value.trim() || '';
  } else {
    target = document.getElementById('launchpad-shortcut-target')?.value.trim() || '';
  }

  const cwd = document.getElementById('launchpad-shortcut-cwd')?.value.trim() || '';
  const args = document.getElementById('launchpad-shortcut-args')?.value.trim() || '';
  const closePrevious = document.getElementById('launchpad-shortcut-close-previous')?.checked || false;
  let savedCwd = cwd;
  if (kind === 'ps1' && (!savedCwd || savedCwd === getScriptDirectory(target))) {
    savedCwd = '';
  }

  if (kind === 'path' && !target) {
    showAlert(lp('launchpad.pathRequired', '请选择或输入路径'));
    return;
  }

  if (kind === 'command' && !target) {
    showAlert(lp('launchpad.commandRequired', '请输入命令'));
    return;
  }

  if ((kind === 'ps1' || kind === 'bat') && !target) {
    showAlert(lp('launchpad.scriptRequired', '请选择或输入脚本路径'));
    return;
  }

  if (kind === 'url') {
    if (!target) {
      showAlert(lp('launchpad.urlRequired', '请输入网址'));
      return;
    }
    if (!isValidLaunchUrl(target)) {
      showAlert(lp('launchpad.urlInvalid', '请输入有效的 http 或 https 网址'));
      return;
    }
    target = normalizeLaunchUrl(target);
  }

  const shortcut = {
    id: editingShortcutId || newShortcutId(),
    kind,
    title,
    target,
    ...(savedCwd ? { cwd: savedCwd } : {}),
    ...((kind === 'ps1' || kind === 'bat') && args ? { args } : {}),
    ...((kind === 'ps1' || kind === 'bat') && closePrevious ? { closePrevious: true } : {}),
  };

  if (editingShortcutId) {
    const idx = customShortcuts.findIndex((x) => x.id === editingShortcutId);
    if (idx >= 0) customShortcuts[idx] = shortcut;
  } else {
    customShortcuts.push(shortcut);
  }
  saveCustomShortcuts();
  closeLaunchpadShortcutModal();
  renderCustomShortcutsGrid();
}

async function removeCustomShortcut(id) {
  if (!(await showConfirm(lp('launchpad.removeShortcutConfirm', '移除此启动按钮？'), { danger: true }))) return;
  customShortcuts = customShortcuts.filter((x) => x.id !== id);
  saveCustomShortcuts();
  renderCustomShortcutsGrid();
}

function cloneCustomShortcut(id) {
  const idx = customShortcuts.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const source = customShortcuts[idx];
  const clone = {
    kind: source.kind,
    title: source.title,
    target: source.target,
    id: newShortcutId(),
    ...(source.cwd ? { cwd: source.cwd } : {}),
    ...(source.args ? { args: source.args } : {}),
    ...(source.closePrevious ? { closePrevious: true } : {}),
  };
  customShortcuts.splice(idx + 1, 0, clone);
  saveCustomShortcuts();
  renderCustomShortcutsGrid();
}

function appIconUrl(path) {
  return `/api/apps/icon?path=${encodeURIComponent(path)}`;
}

function showAppIconFallback(img) {
  img.classList.add('hidden');
  const fallback = img.nextElementSibling;
  if (fallback) fallback.classList.add('visible');
}

async function loadAppIconImg(img) {
  const path = img.dataset.iconPath;
  if (!path) return;

  if (appIconBlobCache.has(path)) {
    const cached = appIconBlobCache.get(path);
    if (cached) img.src = cached;
    else showAppIconFallback(img);
    return;
  }

  try {
    const token = getSessionToken();
    const headers = token ? { 'X-DevTool-Session': token } : {};
    const res = await fetch(appIconUrl(path), { headers });
    if (!res.ok) throw new Error('icon load failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    appIconBlobCache.set(path, url);
    img.src = url;
  } catch {
    appIconBlobCache.set(path, null);
    showAppIconFallback(img);
  }
}

async function hydrateAppIcons(root) {
  if (!root) return;
  const imgs = root.querySelectorAll('img.app-icon-img[data-icon-path]');
  if (!imgs.length) return;
  if (typeof whenUserSessionReady === 'function') {
    await whenUserSessionReady();
  }
  imgs.forEach((img) => loadAppIconImg(img));
}

function appIconHtml(path, name, sizeClass = 'app-icon-lg') {
  const letter = (name || '?').charAt(0).toUpperCase();
  return `
    <span class="app-icon-wrap ${sizeClass}">
      <img data-icon-path="${escapeAttr(path)}" alt="" class="app-icon-img" loading="lazy">
      <span class="app-icon-fallback">${escapeHtml(letter)}</span>
    </span>`;
}

function launchpadAddTileHtml(btnId, labelKey, fallback) {
  const label = lp(labelKey, fallback);
  return `
    <button type="button" id="${escapeAttr(btnId)}" class="launchpad-tile launchpad-tile-add" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">
      <span class="launchpad-tile-btn launchpad-tile-btn-add">
        <span class="launchpad-icon launchpad-icon-lg launchpad-icon-add" aria-hidden="true">+</span>
        <span class="launchpad-tile-title">${escapeHtml(label)}</span>
      </span>
    </button>`;
}

function appsAddButtonHtml() {
  return launchpadAddTileHtml('apps-add-btn', 'launchpad.addApp', '添加软件');
}

function renderAppsGrid(options = {}) {
  const { gridEl, preview = false } = options;
  const grid = gridEl || document.getElementById('apps-grid');
  if (!grid) return;
  if (!isLaunchpadProjectEnabled()) {
    renderLaunchpadProjectLockedGrid(grid);
    return;
  }
  delete grid.dataset.launchpadDragBound;

  const cardsHtml = savedApps.map((app) => `
    <div class="launchpad-tile app-card" data-id="${app.id}" data-launch-id="${escapeAttr(app.id)}" ${preview ? '' : 'draggable="true"'} title="${escapeAttr(app.path)}">
      <button type="button" class="launchpad-tile-btn app-launch-btn" title="${escapeAttr(app.name)}">
        ${appIconHtml(app.path, app.name, 'app-icon-lg')}
        <span class="launchpad-tile-title app-name">${escapeHtml(app.name)}</span>
      </button>
    </div>
  `).join('');

  if (preview) {
    grid.innerHTML = cardsHtml || `<p class="launchpad-empty-hint">${escapeHtml(lp('launchpad.installedEmptyHint', '请使用「选择程序」或「选择文件夹」手动添加'))}</p>`;
  } else {
    grid.innerHTML = cardsHtml + appsAddButtonHtml();
  }
  hydrateAppIcons(grid);

  grid.querySelectorAll('.app-launch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.app-card');
      launchApp(card.dataset.id);
      if (preview) hideLaunchpadHoverPanel();
    });
  });

  if (preview) return;

  initLaunchpadGridDragReorder(grid, {
    getItemId: (el) => el.dataset.id || el.dataset.launchId,
    onReorder: async (fromId, toId) => {
      if (typeof reorderById !== 'function') return;
      savedApps = reorderById(savedApps, fromId, toId, (a) => a.id);
      renderAppsGrid();
      try {
        await api(`/apps/reorder${appsProjectQuery()}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ app_ids: savedApps.map((a) => a.id) }),
        });
      } catch (e) {
        await showAlert(`${lp('launchpad.launchFailed', '启动失败')}: ${e.message}`);
        await loadApps();
      }
    },
  });
}

async function launchApp(appId) {
  if (!isLaunchpadProjectEnabled()) {
    await showAlert(launchpadProjectLockedHint());
    return;
  }
  try {
    await api(`/apps/${appId}/launch${appsProjectQuery()}`, { method: 'POST' });
  } catch (e) {
    await showAlert(`${lp('launchpad.launchFailed', '启动失败')}: ${e.message}`);
  }
}

function openAppsModal() {
  if (!isLaunchpadProjectEnabled()) {
    void showAlert(launchpadProjectLockedHint());
    return;
  }
  document.getElementById('apps-modal').classList.remove('hidden');
  document.getElementById('apps-search').value = '';
  manualPickPath = null;
  hideManualPreview();
  if (typeof window.setPathField === 'function') {
    window.setPathField('apps-manual-exe', '');
    window.setPathField('apps-manual-folder', '');
  }
  loadInstalledApps();
}

function closeAppsModal() {
  document.getElementById('apps-modal').classList.add('hidden');
}

async function loadInstalledApps() {
  const list = document.getElementById('apps-installed-list');
  const q = document.getElementById('apps-search').value.trim();
  list.innerHTML = '<div class="loading">加载中...</div>';

  try {
    installedApps = await api(`/apps/installed?q=${encodeURIComponent(q)}&limit=300`);
    renderInstalledList();
  } catch (e) {
    list.innerHTML = `<div class="loading">扫描失败: ${escapeHtml(e.message)}</div>`;
  }
}

function renderInstalledList() {
  const list = document.getElementById('apps-installed-list');
  if (installedApps.length === 0) {
    list.innerHTML = `
      <div class="apps-installed-empty">
        <p>${escapeHtml(lp('launchpad.installedEmpty', '未找到匹配的软件'))}</p>
        <p class="hint">${escapeHtml(lp('launchpad.installedEmptyHint', '请使用「选择程序」或「选择文件夹」手动添加'))}</p>
      </div>`;
    return;
  }

  list.innerHTML = installedApps.map((app, i) => `
    <div class="apps-installed-item" data-idx="${i}">
      ${appIconHtml(app.path, app.name, 'app-icon-sm')}
      <div class="apps-installed-body">
        <div class="apps-installed-name">${escapeHtml(app.name)}</div>
        <div class="apps-installed-path">${escapeHtml(app.path)}</div>
      </div>
      <span class="apps-installed-source">${sourceLabel(app.source)}</span>
    </div>
  `).join('');

  hydrateAppIcons(list);

  list.querySelectorAll('.apps-installed-item').forEach((item) => {
    item.addEventListener('click', () => {
      const app = installedApps[Number(item.dataset.idx)];
      addAppFromInstalled(app);
    });
  });
}

function sourceLabel(source) {
  if (source === 'startmenu') return lp('launchpad.sourceStartMenu', '开始菜单');
  if (source === 'registry') return lp('launchpad.sourceRegistry', '已安装');
  return lp('launchpad.sourceManual', '手动');
}

async function addAppFromInstalled(app) {
  try {
    await api(`/apps${appsProjectQuery()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: app.name, path: app.path, source: app.source || 'installed' }),
    });
    closeAppsModal();
    await loadApps();
  } catch (e) {
    await showAlert(`${lp('launchpad.addFailed', '添加失败')}: ${e.message}`);
  }
}

async function rescanInstalled() {
  try {
    await api('/apps/scan', { method: 'POST' });
    await loadInstalledApps();
  } catch (e) {
    await showAlert(`${lp('launchpad.scanFailed', '扫描失败')}: ${e.message}`);
  }
}

function showManualPreview(path) {
  manualPickPath = path;
  document.getElementById('apps-manual-preview').classList.remove('hidden');
  document.getElementById('apps-manual-path').textContent = path;
  document.getElementById('apps-manual-name').value = path.split(/[/\\]/).pop().replace(/\.(exe|lnk)$/i, '');
  const preview = document.getElementById('apps-manual-icon');
  if (preview) {
    preview.innerHTML = appIconHtml(path, path.split(/[/\\]/).pop(), 'app-icon-sm');
    hydrateAppIcons(preview);
  }
}

window.showAppsManualPreview = showManualPreview;

function hideManualPreview() {
  manualPickPath = null;
  document.getElementById('apps-manual-preview').classList.add('hidden');
  document.getElementById('apps-manual-path').textContent = '';
  document.getElementById('apps-manual-name').value = '';
}

async function addManualApp() {
  if (!manualPickPath) return;
  const name = document.getElementById('apps-manual-name').value.trim();
  try {
    await api(`/apps${appsProjectQuery()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name || manualPickPath, path: manualPickPath, source: 'manual' }),
    });
    closeAppsModal();
    await loadApps();
  } catch (e) {
    await showAlert(`${lp('launchpad.addFailed', '添加失败')}: ${e.message}`);
  }
}

initApps();

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const customTile = e.target.closest('.launchpad-tile-custom');
    if (customTile && customTile.closest('#launchpad-custom-grid')) {
      return {
        items: [
          { id: 'launch', label: t('ctx.launch') },
          { id: 'edit', label: t('ctx.edit') },
          { id: 'clone', label: t('ctx.clone') },
          { id: '_sep' },
          { id: 'remove', label: t('ctx.removeFromList'), danger: true },
        ],
        state: { id: customTile.dataset.launchId },
        onAction: async (action, ctx) => {
          if (action === 'launch') {
            const item = customShortcuts.find((x) => x.id === ctx.id);
            if (item) executeLaunchAction(item);
          }
          if (action === 'edit') editCustomShortcut(ctx.id);
          if (action === 'clone') cloneCustomShortcut(ctx.id);
          if (action === 'remove') removeCustomShortcut(ctx.id);
        },
      };
    }

    const card = e.target.closest('.app-card');
    if (card && card.closest('#page-apps')) {
      const id = card.dataset.id;
      return {
        items: [
          { id: 'launch', label: t('ctx.launch') },
          { id: '_sep' },
          { id: 'remove', label: t('ctx.removeFromList'), danger: true },
        ],
        state: { id },
        onAction: async (action, ctx) => {
          if (action === 'launch') launchApp(ctx.id);
          if (action === 'remove') {
            if (!(await showConfirm(lp('launchpad.removeAppConfirm', '从列表中移除此软件？'), { danger: true }))) return;
            api(`/apps/${ctx.id}${appsProjectQuery()}`, { method: 'DELETE' })
              .then(() => loadApps())
              .catch((err) => showAlert(err.message));
          }
        },
      };
    }

    const installed = e.target.closest('.apps-installed-item');
    if (installed && installed.closest('#apps-modal')) {
      return { mirror: true };
    }
    return null;
  }, 50);
}

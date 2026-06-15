// --- 启动台：快捷启动、软件与自定义按钮 ---

let savedApps = [];
let installedApps = [];
let manualPickPath = null;
let customShortcuts = [];
let searchDebounce = null;
const appIconBlobCache = new Map();

const LAUNCHPAD_BUILTIN = [
  {
    id: 'builtin-terminal',
    kind: 'terminal',
    titleKey: 'launchpad.builtinTerminal',
    title: '项目终端',
    subtitleKey: 'launchpad.builtinTerminalDesc',
    subtitle: '项目工作目录',
    target: '',
    icon: 'terminal',
    builtin: true,
  },
  {
    id: 'builtin-code',
    kind: 'page',
    titleKey: 'launchpad.builtinCode',
    title: '代码工作区',
    subtitleKey: 'launchpad.builtinCodeDesc',
    subtitle: '编辑器与终端',
    target: 'code',
    icon: 'code',
    builtin: true,
  },
  {
    id: 'builtin-files',
    kind: 'page',
    titleKey: 'launchpad.builtinFiles',
    title: '文件',
    subtitleKey: 'launchpad.builtinFilesDesc',
    subtitle: '浏览项目文件',
    target: 'files',
    icon: 'files',
    builtin: true,
  },
  {
    id: 'builtin-repos',
    kind: 'page',
    titleKey: 'launchpad.builtinRepos',
    title: '代码仓库',
    subtitleKey: 'launchpad.builtinReposDesc',
    subtitle: 'Git 与提交',
    target: 'repos',
    icon: 'repos',
    builtin: true,
  },
  {
    id: 'builtin-project-folder',
    kind: 'path',
    titleKey: 'launchpad.builtinProjectFolder',
    title: '项目文件夹',
    subtitleKey: 'launchpad.builtinProjectFolderDesc',
    subtitle: '系统资源管理器',
    target: '__project__',
    icon: 'folder',
    builtin: true,
  },
];

function lp(textKey, fallback, vars) {
  return typeof t === 'function' ? t(textKey, vars) : fallback;
}

function getActiveProjectCwd() {
  if (typeof getActiveProject === 'function' && typeof getProjectCwd === 'function') {
    return getProjectCwd(getActiveProject()) || '';
  }
  return '';
}

function initApps() {
  bindAppsEvents();
  bindLaunchpadEvents();
}

function bindLaunchpadEvents() {
  document.getElementById('launchpad-add-shortcut-btn')?.addEventListener('click', openLaunchpadShortcutModal);
  document.querySelectorAll('[data-close-launchpad-shortcut]').forEach((el) => {
    el.addEventListener('click', closeLaunchpadShortcutModal);
  });
  document.getElementById('launchpad-shortcut-kind')?.addEventListener('change', syncLaunchpadShortcutForm);
  document.getElementById('launchpad-shortcut-pick')?.addEventListener('click', pickLaunchpadShortcutTarget);
  document.getElementById('launchpad-shortcut-form')?.addEventListener('submit', submitLaunchpadShortcut);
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
  document.getElementById('apps-pick-exe')?.addEventListener('click', () => pickPath('exe'));
  document.getElementById('apps-pick-folder')?.addEventListener('click', () => pickPath('folder'));
  document.getElementById('apps-manual-add')?.addEventListener('click', addManualApp);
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

function saveCustomShortcuts() {
  if (typeof uiSetProjectScoped === 'function') {
    uiSetProjectScoped('launchpad.shortcuts', customShortcuts);
  }
}

function isValidShortcut(item) {
  return item
    && typeof item.id === 'string'
    && ['terminal', 'path', 'page'].includes(item.kind)
    && typeof item.title === 'string'
    && item.title.trim();
}

function newShortcutId() {
  return `lp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function loadApps() {
  const quickGrid = document.getElementById('launchpad-quick-grid');
  const appsGrid = document.getElementById('apps-grid');
  const customGrid = document.getElementById('launchpad-custom-grid');
  if (quickGrid) quickGrid.innerHTML = '<div class="loading">加载中...</div>';
  if (appsGrid) appsGrid.innerHTML = '<div class="loading">加载中...</div>';

  loadCustomShortcuts();
  renderLaunchpadQuickGrid();

  try {
    savedApps = await api(`/apps${appsProjectQuery()}`);
    renderAppsGrid();
  } catch (e) {
    if (appsGrid) {
      appsGrid.innerHTML = `<div class="loading">加载失败: ${escapeHtml(e.message)}</div>`;
    }
  }

  renderCustomShortcutsGrid(customGrid);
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
    custom: '★',
  };
  return map[icon] || map.custom;
}

function launchpadTileHtml(item, { removable = false } = {}) {
  const title = item.titleKey ? lp(item.titleKey, item.title) : item.title;
  const subtitle = item.subtitleKey ? lp(item.subtitleKey, item.subtitle || '') : (item.subtitle || '');
  const icon = item.icon || (item.kind === 'terminal' ? 'terminal' : item.kind === 'page' ? 'page' : item.kind === 'path' ? 'path' : 'custom');
  const pathHint = item.kind === 'path' && item.target && item.target !== '__project__'
    ? item.target
    : (item.kind === 'terminal' && item.target ? item.target : '');
  const useAppIcon = item.kind === 'path' && pathHint && /\.(exe|lnk|app)$/i.test(pathHint);

  let iconInner = launchpadIconHtml(icon, title);
  if (useAppIcon) {
    iconInner = appIconHtml(pathHint, title, 'app-icon-lg');
  }

  return `
    <div class="launchpad-tile${removable ? ' launchpad-tile-custom' : ''}"
         data-launch-id="${escapeAttr(item.id)}"
         data-launch-builtin="${item.builtin ? '1' : '0'}"
         title="${escapeAttr(pathHint || subtitle || title)}">
      <button type="button" class="launchpad-tile-btn">
        ${iconInner}
        <span class="launchpad-tile-title">${escapeHtml(title)}</span>
        ${subtitle ? `<span class="launchpad-tile-sub">${escapeHtml(subtitle)}</span>` : ''}
      </button>
      ${removable ? `<button type="button" class="launchpad-tile-remove" aria-label="移除">×</button>` : ''}
    </div>`;
}

function bindLaunchpadTileGrid(grid, onLaunch, onRemove) {
  if (!grid) return;
  grid.querySelectorAll('.launchpad-tile-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tile = btn.closest('.launchpad-tile');
      if (!tile) return;
      onLaunch(tile.dataset.launchId, tile.dataset.launchBuiltin === '1');
    });
  });
  if (onRemove) {
    grid.querySelectorAll('.launchpad-tile-remove').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tile = btn.closest('.launchpad-tile');
        if (tile) onRemove(tile.dataset.launchId);
      });
    });
  }
  hydrateAppIcons(grid);
}

function renderLaunchpadQuickGrid() {
  const grid = document.getElementById('launchpad-quick-grid');
  if (!grid) return;
  grid.innerHTML = LAUNCHPAD_BUILTIN.map((item) => launchpadTileHtml(item)).join('');
  bindLaunchpadTileGrid(grid, (id) => {
    const item = LAUNCHPAD_BUILTIN.find((x) => x.id === id);
    if (item) executeLaunchAction(item);
  });
}

function renderCustomShortcutsGrid(gridEl) {
  const grid = gridEl || document.getElementById('launchpad-custom-grid');
  if (!grid) return;

  if (!customShortcuts.length) {
    grid.innerHTML = `<p class="launchpad-empty-hint">${escapeHtml(lp('launchpad.customEmpty', '暂无自定义按钮，点击「添加按钮」创建'))}</p>`;
    return;
  }

  grid.innerHTML = customShortcuts.map((item) => launchpadTileHtml({
    ...item,
    icon: item.kind === 'terminal' ? 'terminal' : item.kind === 'page' ? 'page' : 'path',
    subtitle: shortcutSubtitle(item),
  }, { removable: true })).join('');

  bindLaunchpadTileGrid(grid, (id) => {
    const item = customShortcuts.find((x) => x.id === id);
    if (item) executeLaunchAction(item);
  }, removeCustomShortcut);
}

function shortcutSubtitle(item) {
  if (item.kind === 'page') return lp(`nav.${item.target}`, item.target);
  if (item.kind === 'terminal') return item.target || lp('launchpad.projectCwd', '项目目录');
  if (item.target) {
    const parts = item.target.split(/[/\\]/);
    return parts[parts.length - 1] || item.target;
  }
  return '';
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

function openLaunchpadShortcutModal() {
  const modal = document.getElementById('launchpad-shortcut-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.getElementById('launchpad-shortcut-form')?.reset();
  syncLaunchpadShortcutForm();
}

function closeLaunchpadShortcutModal() {
  document.getElementById('launchpad-shortcut-modal')?.classList.add('hidden');
}

function syncLaunchpadShortcutForm() {
  const kind = document.getElementById('launchpad-shortcut-kind')?.value || 'terminal';
  const targetRow = document.getElementById('launchpad-shortcut-target-row');
  const pageRow = document.getElementById('launchpad-shortcut-page-row');
  const targetLabel = document.getElementById('launchpad-shortcut-target-label');
  const targetInput = document.getElementById('launchpad-shortcut-target');

  if (targetRow) targetRow.classList.toggle('hidden', kind === 'page');
  if (pageRow) pageRow.classList.toggle('hidden', kind !== 'page');

  if (kind === 'terminal' && targetLabel) {
    targetLabel.textContent = lp('launchpad.shortcutTarget', '工作目录');
    if (targetInput) targetInput.placeholder = lp('launchpad.terminalCwdPlaceholder', '留空则使用项目默认目录');
  } else if (kind === 'path' && targetLabel) {
    targetLabel.textContent = lp('launchpad.pathTarget', '程序或文件夹路径');
    if (targetInput) targetInput.placeholder = lp('launchpad.pathTargetPlaceholder', '选择或输入路径');
  }
}

async function pickLaunchpadShortcutTarget() {
  const kind = document.getElementById('launchpad-shortcut-kind')?.value;
  try {
    const pickKind = kind === 'path' ? 'file' : 'folder';
    const result = await pickSystemPath(pickKind, '/apps/pick');
    if (result.cancelled || !result.path) return;
    const input = document.getElementById('launchpad-shortcut-target');
    if (input) input.value = result.path;
    const titleInput = document.getElementById('launchpad-shortcut-title');
    if (titleInput && !titleInput.value.trim()) {
      titleInput.value = result.path.split(/[/\\]/).pop().replace(/\.(exe|lnk)$/i, '') || result.path;
    }
  } catch (e) {
    await showAlert(`${lp('launchpad.pickFailed', '选择失败')}: ${e.message}`);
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
  } else {
    target = document.getElementById('launchpad-shortcut-target')?.value.trim() || '';
  }

  if (kind === 'path' && !target) {
    showAlert(lp('launchpad.pathRequired', '请选择或输入路径'));
    return;
  }

  customShortcuts.push({ id: newShortcutId(), kind, title, target });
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

function appsAddButtonHtml() {
  return `
    <button type="button" id="apps-add-btn" class="launchpad-tile launchpad-tile-add" aria-label="${escapeAttr(lp('launchpad.addApp', '添加软件'))}" title="${escapeAttr(lp('launchpad.addApp', '添加软件'))}">
      <span class="launchpad-tile-btn launchpad-tile-btn-add">
        <span class="launchpad-icon launchpad-icon-lg launchpad-icon-add" aria-hidden="true">+</span>
        <span class="launchpad-tile-title">${escapeHtml(lp('launchpad.addApp', '添加软件'))}</span>
      </span>
    </button>`;
}

function renderAppsGrid() {
  const grid = document.getElementById('apps-grid');
  if (!grid) return;

  const cardsHtml = savedApps.map((app) => `
    <div class="launchpad-tile app-card" data-id="${app.id}" title="${escapeAttr(app.path)}">
      <button type="button" class="launchpad-tile-btn app-launch-btn" title="${escapeAttr(app.name)}">
        ${appIconHtml(app.path, app.name, 'app-icon-lg')}
        <span class="launchpad-tile-title app-name">${escapeHtml(app.name)}</span>
      </button>
    </div>
  `).join('');

  grid.innerHTML = cardsHtml + appsAddButtonHtml();
  hydrateAppIcons(grid);

  grid.querySelectorAll('.app-launch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.app-card');
      launchApp(card.dataset.id);
    });
  });
}

async function launchApp(appId) {
  try {
    await api(`/apps/${appId}/launch${appsProjectQuery()}`, { method: 'POST' });
  } catch (e) {
    await showAlert(`${lp('launchpad.launchFailed', '启动失败')}: ${e.message}`);
  }
}

function openAppsModal() {
  document.getElementById('apps-modal').classList.remove('hidden');
  document.getElementById('apps-search').value = '';
  manualPickPath = null;
  hideManualPreview();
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

async function pickPath(kind) {
  try {
    const result = await pickSystemPath(kind, '/apps/pick');
    if (result.cancelled) return;
    manualPickPath = result.path;
    showManualPreview(result.path);
  } catch (e) {
    await showAlert(`${lp('launchpad.pickFailed', '选择失败')}: ${e.message}`);
  }
}

function showManualPreview(path) {
  document.getElementById('apps-manual-preview').classList.remove('hidden');
  document.getElementById('apps-manual-path').textContent = path;
  document.getElementById('apps-manual-name').value = path.split(/[/\\]/).pop().replace(/\.(exe|lnk)$/i, '');
  const preview = document.getElementById('apps-manual-icon');
  if (preview) {
    preview.innerHTML = appIconHtml(path, path.split(/[/\\]/).pop(), 'app-icon-sm');
    hydrateAppIcons(preview);
  }
}

function hideManualPreview() {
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
          { id: '_sep' },
          { id: 'remove', label: t('ctx.removeFromList'), danger: true },
        ],
        state: { id: customTile.dataset.launchId },
        onAction: async (action, ctx) => {
          if (action === 'launch') {
            const item = customShortcuts.find((x) => x.id === ctx.id);
            if (item) executeLaunchAction(item);
          }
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

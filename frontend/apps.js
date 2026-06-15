// --- Software launcher ---

let savedApps = [];
let installedApps = [];
let manualPickPath = null;
let searchDebounce = null;
const appIconBlobCache = new Map();

function initApps() {
  bindAppsEvents();
}

function bindAppsEvents() {
  document.getElementById('apps-panel')?.addEventListener('click', (e) => {
    if (e.target.closest('#apps-add-btn')) openAppsModal();
  });
  document.querySelectorAll('[data-close-apps-modal]').forEach(el => {
    el.addEventListener('click', closeAppsModal);
  });
  document.getElementById('apps-search').addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => loadInstalledApps(), 250);
  });
  document.getElementById('apps-rescan').addEventListener('click', rescanInstalled);
  document.getElementById('apps-pick-exe').addEventListener('click', () => pickPath('exe'));
  document.getElementById('apps-pick-folder').addEventListener('click', () => pickPath('folder'));
  document.getElementById('apps-manual-add').addEventListener('click', addManualApp);
}

function appsProjectQuery() {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  return pid ? `?project_id=${encodeURIComponent(pid)}` : '';
}

async function loadApps() {
  const grid = document.getElementById('apps-grid');
  const overlay = document.getElementById('apps-empty-overlay');
  if (grid) grid.innerHTML = '<div class="loading">加载中...</div>';
  if (overlay) overlay.classList.add('hidden');

  try {
    savedApps = await api(`/apps${appsProjectQuery()}`);
    renderAppsGrid();
  } catch (e) {
    if (grid) {
      grid.innerHTML = `<div class="loading">加载失败: ${escapeHtml(e.message)}</div>`;
    }
    if (overlay) overlay.classList.add('hidden');
  }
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
    <button type="button" id="apps-add-btn" class="apps-add-tile" aria-label="添加软件" title="添加软件">
      <span class="apps-add-tile-icon" aria-hidden="true">+</span>
    </button>`;
}

function updateAppsEmptyState() {
  const overlay = document.getElementById('apps-empty-overlay');
  const msgEl = document.getElementById('apps-empty-message');
  const empty = savedApps.length === 0;

  if (overlay) overlay.classList.add('hidden');
  if (msgEl && empty) msgEl.textContent = '暂无软件，点击 + 添加';
}

function renderAppsGrid() {
  const grid = document.getElementById('apps-grid');
  updateAppsEmptyState();

  const cardsHtml = savedApps.map(app => `
    <div class="app-card" data-id="${app.id}">
      <button class="app-launch-btn" title="启动">
        ${appIconHtml(app.path, app.name, 'app-icon-lg')}
        <span class="app-name">${escapeHtml(app.name)}</span>
      </button>
      <div class="app-path" title="${escapeAttr(app.path)}">${escapeHtml(app.path)}</div>
      <button type="button" class="btn-icon btn-del btn-del-overlay" data-id="${app.id}" title="移除" aria-label="移除">×</button>
    </div>
  `).join('');

  grid.innerHTML = cardsHtml + appsAddButtonHtml();

  hydrateAppIcons(grid);

  grid.querySelectorAll('.app-launch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.app-card');
      launchApp(card.dataset.id);
    });
  });

  grid.querySelectorAll('.app-card .btn-del').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await showConfirm('从列表中移除此软件？', { danger: true }))) return;
      try {
        await api(`/apps/${btn.dataset.id}${appsProjectQuery()}`, { method: 'DELETE' });
        await loadApps();
      } catch (err) {
        await showAlert(`移除失败: ${err.message}`);
      }
    });
  });
}

async function launchApp(appId) {
  try {
    await api(`/apps/${appId}/launch${appsProjectQuery()}`, { method: 'POST' });
  } catch (e) {
    await showAlert(`启动失败: ${e.message}`);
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
        <p>未找到匹配的软件</p>
        <p class="hint">请使用「选择程序」或「选择文件夹」手动添加</p>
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

  list.querySelectorAll('.apps-installed-item').forEach(item => {
    item.addEventListener('click', () => {
      const app = installedApps[Number(item.dataset.idx)];
      addAppFromInstalled(app);
    });
  });
}

function sourceLabel(source) {
  if (source === 'startmenu') return '开始菜单';
  if (source === 'registry') return '已安装';
  return '手动';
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
    await showAlert(`添加失败: ${e.message}`);
  }
}

async function rescanInstalled() {
  try {
    await api('/apps/scan', { method: 'POST' });
    await loadInstalledApps();
  } catch (e) {
    await showAlert(`扫描失败: ${e.message}`);
  }
}

async function pickPath(kind) {
  try {
    const result = await pickSystemPath(kind, '/apps/pick');
    if (result.cancelled) return;
    manualPickPath = result.path;
    showManualPreview(result.path);
  } catch (e) {
    await showAlert(`选择失败: ${e.message}`);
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
    await showAlert(`添加失败: ${e.message}`);
  }
}

initApps();

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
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
            if (!(await showConfirm('从列表中移除此软件？', { danger: true }))) return;
            api(`/apps/${ctx.id}${appsProjectQuery()}`, { method: 'DELETE' }).then(() => loadApps()).catch((err) => showAlert(err.message));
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

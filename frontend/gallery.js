// --- 图库（加密配置 + 独立密码，多相册水平 Tab + 文件夹浏览） ---

let galleryToken = null;
let galleryAlbums = [];
let galleryActiveAlbumId = null;
let galleryRelativePath = '';
let galleryRootPath = '';
let galleryHistory = [];
let galleryHistoryIndex = -1;
let galleryBrowseData = null;
let gallerySelectedPath = null;
let galleryViewMode = 'thumb';
let galleryInitialized = false;
let galleryPageBound = false;
let galleryFilesChromeBound = false;
let galleryUnlockFailCount = 0;
const GALLERY_UNLOCK_MAX_ATTEMPTS = 3;
const GALLERY_VIEW_MODE_KEY = 'devtools_gallery_view_mode';
const GALLERY_PREVIEW_OPEN_KEY = 'devtools_gallery_preview_open';
const GALLERY_PREVIEW_WIDTH_KEY = 'devtools_gallery_preview_width';

const GALLERY_NAV_STATE_CLASSES = [
  'gallery-state-checking',
  'gallery-state-locked',
  'gallery-state-unlocked',
];

function gl(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function getGalleryPanelRoot() {
  return document.getElementById('gallery-panel-root');
}

function getFilesBrowser() {
  return window.FilesBrowser || null;
}

function getGalleryViewMode() {
  const FB = getFilesBrowser();
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('gallery.view_mode');
    if (scoped && FB) return FB.normalizeFilesViewMode(scoped);
  }
  const stored = localStorage.getItem(GALLERY_VIEW_MODE_KEY);
  if (stored && FB) return FB.normalizeFilesViewMode(stored);
  return FB ? FB.normalizeFilesViewMode('thumb') : 'thumb';
}

function setGalleryViewMode(mode) {
  const FB = getFilesBrowser();
  galleryViewMode = FB ? FB.normalizeFilesViewMode(mode) : mode;
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('gallery.view_mode', galleryViewMode);
  }
  localStorage.setItem(GALLERY_VIEW_MODE_KEY, galleryViewMode);
}

function getGalleryPreviewOpenStored() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('gallery.preview_open');
    if (scoped === true || scoped === false) return scoped;
  }
  const stored = localStorage.getItem(GALLERY_PREVIEW_OPEN_KEY);
  if (stored !== null) return stored === '1';
  return true;
}

function isGalleryPreviewOpen() {
  return getGalleryPanelRoot()?.querySelector('.files-panel')?.classList.contains('preview-open');
}

function getGalleryPreviewDefaultWidth(panelRoot) {
  const FB = getFilesBrowser();
  const body = panelRoot?.querySelector('.files-body');
  const bodyW = body?.clientWidth || 0;
  if (bodyW > 0 && FB) {
    return Math.max(
      FB.FILES_PREVIEW_WIDTH_MIN,
      Math.floor(bodyW * FB.FILES_PREVIEW_WIDTH_DEFAULT_RATIO),
    );
  }
  return 480;
}

function getGalleryPreviewWidth(panelRoot) {
  const FB = getFilesBrowser();
  let stored = null;
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('gallery.preview_width');
    if (Number.isFinite(scoped) && FB && scoped >= FB.FILES_PREVIEW_WIDTH_MIN) stored = scoped;
  }
  if (!stored) {
    const raw = localStorage.getItem(GALLERY_PREVIEW_WIDTH_KEY);
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed) && FB && parsed >= FB.FILES_PREVIEW_WIDTH_MIN) stored = parsed;
  }
  return stored ?? getGalleryPreviewDefaultWidth(panelRoot);
}

function getGalleryPreviewMaxWidth(panelRoot) {
  const FB = getFilesBrowser();
  const body = panelRoot?.querySelector('.files-body');
  const bodyW = body?.clientWidth || 0;
  if (bodyW > 0 && FB) {
    return Math.max(FB.FILES_PREVIEW_WIDTH_MIN, Math.floor(bodyW * FB.FILES_PREVIEW_WIDTH_MAX_RATIO));
  }
  return 640;
}

function clampGalleryPreviewWidth(px, panelRoot) {
  const FB = getFilesBrowser();
  const max = getGalleryPreviewMaxWidth(panelRoot);
  return Math.max(FB?.FILES_PREVIEW_WIDTH_MIN || 240, Math.min(px, max));
}

function setGalleryPreviewWidth(px, panelRoot, persist = true) {
  const w = clampGalleryPreviewWidth(px, panelRoot);
  if (persist) {
    if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetGlobal('gallery.preview_width', w);
    }
    localStorage.setItem(GALLERY_PREVIEW_WIDTH_KEY, String(w));
  }
  const panel = panelRoot?.querySelector('.files-panel');
  if (panel) panel.style.setProperty('--files-preview-width', `${w}px`);
  return w;
}

function getGallerySelectedEntry(entries) {
  if (!gallerySelectedPath) return null;
  return (entries || []).find((e) => e.path === gallerySelectedPath) || null;
}

function showGalleryPreview(entry) {
  const FB = getFilesBrowser();
  const panelRoot = getGalleryPanelRoot();
  if (!FB || !panelRoot) return;
  FB.showFilesPreview(panelRoot, entry);
  if (entry?.is_dir) {
    const body = panelRoot.querySelector('.files-preview-body');
    body?.querySelector('.files-preview-open-dir')?.addEventListener('click', () => {
      navigateGalleryRelative(galleryAbsoluteToRelative(entry.path));
    });
  }
}

function setGalleryPreviewOpen(open, persist = true) {
  const panelRoot = getGalleryPanelRoot();
  const FB = getFilesBrowser();
  if (!panelRoot) return;

  if (persist) {
    if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetGlobal('gallery.preview_open', open);
    }
    localStorage.setItem(GALLERY_PREVIEW_OPEN_KEY, open ? '1' : '0');
  }

  const panel = panelRoot.querySelector('.files-panel');
  const split = panelRoot.querySelector('.files-split');
  const shell = panelRoot.querySelector('.files-preview-shell');
  const btn = panelRoot.querySelector('.gallery-preview-toggle');
  if (panel) panel.classList.toggle('preview-open', open);
  if (split) split.classList.toggle('preview-open', open);
  if (shell) shell.classList.toggle('hidden', !open);
  if (btn) {
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-pressed', open ? 'true' : 'false');
  }

  if (open) {
    setGalleryPreviewWidth(getGalleryPreviewWidth(panelRoot), panelRoot, false);
    showGalleryPreview(getGallerySelectedEntry(galleryBrowseData?.entries?.map(galleryEntryAsFile)));
  } else if (FB) {
    FB.revokePreviewBlob(panelRoot);
    const body = panelRoot.querySelector('.files-preview-body');
    const title = panelRoot.querySelector('.files-preview-title');
    if (title) title.textContent = gl('files.preview', '预览');
    if (body) {
      body.innerHTML = `<div class="files-preview-empty">${escapeHtml(gl('files.previewEmpty', '选择文件或文件夹以预览'))}</div>`;
    }
  }
}

function bindGalleryFilesChrome() {
  if (galleryFilesChromeBound) return;
  galleryFilesChromeBound = true;

  const panelRoot = getGalleryPanelRoot();
  if (!panelRoot) return;

  galleryViewMode = getGalleryViewMode();
  setGalleryPreviewOpen(getGalleryPreviewOpenStored(), false);

  requestAnimationFrame(() => {
    if (isGalleryPreviewOpen()) {
      setGalleryPreviewWidth(getGalleryPreviewWidth(panelRoot), panelRoot, false);
    }
  });

  panelRoot.querySelector('.gallery-preview-toggle')?.addEventListener('click', () => {
    setGalleryPreviewOpen(!isGalleryPreviewOpen());
  });

  panelRoot.querySelector('.gallery-nav-root')?.addEventListener('click', () => {
    if (!galleryRelativePath) return;
    navigateGalleryRelative('');
  });
  panelRoot.querySelector('.gallery-nav-back')?.addEventListener('click', () => goGalleryBack());
  panelRoot.querySelector('.gallery-nav-forward')?.addEventListener('click', () => goGalleryForward());
  panelRoot.querySelector('.gallery-nav-up')?.addEventListener('click', () => {
    if (!galleryRelativePath) return;
    const parent = galleryBrowseData?.parent_relative;
    navigateGalleryRelative(parent == null ? '' : parent);
  });

  panelRoot.querySelectorAll('.gallery-view-modes .files-view-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setGalleryViewMode(btn.dataset.view);
      if (galleryBrowseData) renderGalleryList(galleryBrowseData);
    });
  });

  const resizer = panelRoot.querySelector('.files-preview-resizer');
  resizer?.addEventListener('mousedown', (e) => {
    if (!isGalleryPreviewOpen()) return;
    e.preventDefault();
    const shell = panelRoot.querySelector('.files-preview-shell');
    const startX = e.clientX;
    const startW = shell?.offsetWidth || getGalleryPreviewWidth(panelRoot);
    const onMove = (ev) => {
      setGalleryPreviewWidth(startW + (startX - ev.clientX), panelRoot, false);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('files-preview-resizing');
      const shellEl = panelRoot.querySelector('.files-preview-shell');
      if (shellEl) setGalleryPreviewWidth(shellEl.offsetWidth, panelRoot, true);
    };
    document.body.classList.add('files-preview-resizing');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function ensureGalleryHistory() {
  if (!Array.isArray(galleryHistory) || !galleryHistory.length) {
    galleryHistory = [''];
    galleryHistoryIndex = 0;
  }
}

function resetGalleryHistory() {
  galleryHistory = [''];
  galleryHistoryIndex = 0;
}

function navigateGalleryRelative(rel, pushHistory = true) {
  if (pushHistory) {
    ensureGalleryHistory();
    if (galleryHistory[galleryHistoryIndex] !== rel) {
      if (galleryHistoryIndex < galleryHistory.length - 1) {
        galleryHistory = galleryHistory.slice(0, galleryHistoryIndex + 1);
      }
      galleryHistory.push(rel);
      galleryHistoryIndex = galleryHistory.length - 1;
    }
  }
  galleryRelativePath = rel;
  gallerySelectedPath = null;
  loadGalleryBrowse();
}

function goGalleryBack() {
  ensureGalleryHistory();
  if (galleryHistoryIndex <= 0) return;
  galleryHistoryIndex -= 1;
  galleryRelativePath = galleryHistory[galleryHistoryIndex] || '';
  gallerySelectedPath = null;
  loadGalleryBrowse(false);
}

function goGalleryForward() {
  ensureGalleryHistory();
  if (galleryHistoryIndex >= galleryHistory.length - 1) return;
  galleryHistoryIndex += 1;
  galleryRelativePath = galleryHistory[galleryHistoryIndex] || '';
  gallerySelectedPath = null;
  loadGalleryBrowse(false);
}

function updateGalleryNavState() {
  const panelRoot = getGalleryPanelRoot();
  if (!panelRoot) return;
  ensureGalleryHistory();
  const rootBtn = panelRoot.querySelector('.gallery-nav-root');
  const back = panelRoot.querySelector('.gallery-nav-back');
  const forward = panelRoot.querySelector('.gallery-nav-forward');
  const up = panelRoot.querySelector('.gallery-nav-up');
  if (rootBtn) rootBtn.disabled = !galleryRelativePath;
  if (back) back.disabled = galleryHistoryIndex <= 0;
  if (forward) forward.disabled = galleryHistoryIndex >= galleryHistory.length - 1;
  if (up) up.disabled = !galleryRelativePath;
}

function galleryEntryAsFile(entry) {
  return {
    path: entry.path,
    name: entry.name,
    is_dir: entry.kind === 'dir' || entry.is_dir,
    size: entry.size,
    modified: entry.modified,
    width: entry.width,
    height: entry.height,
  };
}

function galleryAbsoluteToRelative(absPath) {
  if (!galleryRootPath || !absPath) return '';
  const root = galleryRootPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const file = absPath.replace(/\\/g, '/');
  if (file.toLowerCase() === root.toLowerCase()) return '';
  const prefix = `${root}/`;
  if (file.toLowerCase().startsWith(prefix.toLowerCase())) {
    return file.slice(prefix.length);
  }
  return '';
}

function applyGalleryViewModeButtons() {
  const panelRoot = getGalleryPanelRoot();
  if (!panelRoot) return;
  panelRoot.querySelectorAll('.gallery-view-modes .files-view-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === galleryViewMode);
  });
}

function selectGalleryEntry(entry, itemEl) {
  gallerySelectedPath = entry.path;
  const panelRoot = getGalleryPanelRoot();
  panelRoot?.querySelectorAll('.file-item.selected').forEach((el) => el.classList.remove('selected'));
  if (itemEl) itemEl.classList.add('selected');
  if (isGalleryPreviewOpen()) showGalleryPreview(entry);
}

function bindGalleryFileItems(entries) {
  const panelRoot = getGalleryPanelRoot();
  const list = panelRoot?.querySelector('.files-list');
  if (!list) return;
  list.querySelectorAll('.file-item').forEach((item) => {
    const path = item.dataset.path;
    const entry = entries.find((e) => e.path === path);
    if (!entry) return;
    item.addEventListener('click', (e) => {
      e.preventDefault();
      selectGalleryEntry(entry, item);
    });
    item.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (entry.is_dir) navigateGalleryRelative(galleryAbsoluteToRelative(entry.path));
    });
  });
  if (gallerySelectedPath) {
    const selectedEl = list.querySelector(`.file-item[data-path="${CSS.escape(gallerySelectedPath)}"]`);
    const selectedEntry = entries.find((e) => e.path === gallerySelectedPath);
    if (selectedEl && selectedEntry) {
      selectedEl.classList.add('selected');
      if (isGalleryPreviewOpen()) showGalleryPreview(selectedEntry);
    } else {
      gallerySelectedPath = null;
      if (isGalleryPreviewOpen()) showGalleryPreview(null);
    }
  }
}

function galleryApi(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (galleryToken) headers['X-Gallery-Token'] = galleryToken;
  return api(path, { ...options, headers });
}

function setGalleryNavState(state) {
  const btn = document.getElementById('gallery-sidebar-btn');
  if (!btn) return;
  GALLERY_NAV_STATE_CLASSES.forEach((cls) => btn.classList.remove(cls));
  let visual = 'checking';
  if (state === 'unlocked') visual = 'unlocked';
  else if (state === 'locked' || state === 'setup') visual = 'locked';
  btn.classList.add(`gallery-state-${visual}`);

  const label = gl('nav.gallery', '图库');
  const statusMap = {
    checking: gl('gallery.aria.checking', '检查中'),
    locked: gl('gallery.aria.locked', '已锁定'),
    unlocked: gl('gallery.aria.unlocked', '已解锁'),
    setup: gl('gallery.aria.notSetup', '未初始化'),
    error: gl('gallery.aria.error', '状态异常'),
    notLoggedIn: gl('gallery.aria.notLoggedIn', '未登录'),
  };
  const status = statusMap[state] || statusMap.checking;
  btn.setAttribute('aria-label', status ? `${label}，${status}` : label);
}

async function fetchGalleryStatus() {
  const headers = {};
  if (galleryToken) headers['X-Gallery-Token'] = galleryToken;
  return api('/gallery/status', { headers });
}

async function refreshGalleryStatus() {
  if (!getSessionToken()) {
    setGalleryNavState('notLoggedIn');
    return null;
  }
  try {
    const status = await fetchGalleryStatus();
    galleryInitialized = status.initialized;
    if (status.unlocked) {
      setGalleryNavState('unlocked');
    } else if (status.initialized) {
      setGalleryNavState('locked');
    } else {
      setGalleryNavState('setup');
    }
    return status;
  } catch {
    setGalleryNavState('error');
    return null;
  }
}

function setGalleryLockError(message) {
  const el = document.getElementById('gallery-lock-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function resetGalleryUnlockForm() {
  ['gallery-master-input', 'gallery-master-new', 'gallery-master-confirm'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  setGalleryLockError('');
}

async function forceLogoutFromGalleryFailures() {
  galleryUnlockFailCount = 0;
  setGalleryLockError(gl('gallery.tooManyAttempts', '连续输错 3 次图库独立密码，已退出登录'));
  try {
    await api('/users/logout', { method: 'POST' });
  } catch {
    /* ignore */
  }
  if (typeof setSessionToken === 'function') setSessionToken(null);
  await clearGallerySession(false);
  if (typeof showUserGate === 'function') showUserGate('login');
}

async function clearGallerySession(lockServer = true) {
  if (lockServer && galleryToken) {
    try {
      await galleryApi('/gallery/lock', { method: 'POST' });
    } catch {
      /* ignore */
    }
  }
  galleryToken = null;
  galleryAlbums = [];
  galleryActiveAlbumId = null;
  galleryRelativePath = '';
  galleryRootPath = '';
  galleryHistory = [];
  galleryHistoryIndex = -1;
  galleryBrowseData = null;
  gallerySelectedPath = null;
  document.getElementById('gallery-master-modal')?.classList.add('hidden');
}

function showGalleryLockPanel(mode = 'unlock') {
  document.getElementById('gallery-lock-panel')?.classList.remove('hidden');
  document.getElementById('gallery-main-panel')?.classList.add('hidden');

  const isSetup = mode === 'setup';
  document.getElementById('gallery-setup-fields')?.classList.toggle('hidden', !isSetup);
  document.getElementById('gallery-unlock-fields')?.classList.toggle('hidden', isSetup);

  const masterInput = document.getElementById('gallery-master-input');
  const masterNew = document.getElementById('gallery-master-new');
  const masterConfirm = document.getElementById('gallery-master-confirm');
  if (masterInput) masterInput.disabled = isSetup;
  if (masterNew) masterNew.disabled = !isSetup;
  if (masterConfirm) masterConfirm.disabled = !isSetup;

  document.getElementById('gallery-lock-title').textContent = isSetup
    ? gl('gallery.setupTitle', '初始化图库')
    : gl('gallery.unlockTitle', '解锁图库');
  document.getElementById('gallery-lock-desc').textContent = isSetup
    ? gl('gallery.setupDesc', '首次使用请设置图库独立密码，用于加密本地图库配置')
    : gl('gallery.unlockDesc', '输入图库独立密码以查看和管理本地图片与媒体文件');
  document.getElementById('gallery-lock-submit').textContent = isSetup
    ? gl('gallery.setupSubmit', '创建并解锁')
    : gl('gallery.unlockSubmit', '解锁');
  setGalleryLockError('');
}

function showGalleryMainPanel() {
  document.getElementById('gallery-lock-panel')?.classList.add('hidden');
  document.getElementById('gallery-main-panel')?.classList.remove('hidden');
  bindGalleryFilesChrome();
  applyGalleryViewModeButtons();
  setGalleryNavState('unlocked');
}

function hideGalleryPanels() {
  document.getElementById('gallery-lock-panel')?.classList.add('hidden');
  document.getElementById('gallery-main-panel')?.classList.add('hidden');
}

async function lockGallery() {
  await clearGallerySession(true);
  if (galleryInitialized) {
    showGalleryLockPanel('unlock');
    resetGalleryUnlockForm();
  } else {
    hideGalleryPanels();
  }
  await refreshGalleryStatus();
}

let galleryTabDragBound = false;

function saveActiveGalleryAlbumId() {
  if (!galleryActiveAlbumId) return;
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('gallery.active_album_id', galleryActiveAlbumId);
  }
}

function loadStoredActiveGalleryAlbumId() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetGlobal('gallery.active_album_id');
    if (scoped) return scoped;
  }
  return null;
}

function initGalleryTabDrag() {
  const container = document.getElementById('gallery-tabs');
  if (!container || galleryTabDragBound || typeof initTabListDragReorder !== 'function') return;
  galleryTabDragBound = true;
  initTabListDragReorder(container, {
    itemSelector: '.entity-tab',
    getItemId: (el) => el.dataset.id,
    onReorder: (fromId, beforeId) => {
      galleryAlbums = reorderById(galleryAlbums, fromId, beforeId, (a) => a.id);
      if (typeof saveGlobalTabOrder === 'function') {
        saveGlobalTabOrder('gallery.tab_order', galleryAlbums, (a) => a.id);
      }
      renderGalleryTabs();
    },
  });
}

async function switchGalleryAlbum(albumId) {
  if (!albumId || galleryActiveAlbumId === albumId) return;
  galleryActiveAlbumId = albumId;
  galleryRelativePath = '';
  gallerySelectedPath = null;
  galleryRootPath = albumsFind(galleryActiveAlbumId)?.root_path || '';
  resetGalleryHistory();
  saveActiveGalleryAlbumId();
  renderGalleryTabs();
  await loadGalleryBrowse();
}

async function promptRenameGalleryAlbum(albumId) {
  const album = albumsFind(albumId);
  if (!album) return;
  const name = await showPrompt(gl('gallery.albumName', '图库名称'), album.name || '', {
    title: gl('gallery.renameAlbum', '重命名图库'),
    required: true,
  });
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed || trimmed === album.name) return;
  try {
    await galleryApi(`/gallery/albums/${albumId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: trimmed }),
    });
    await loadGalleryAlbums();
    if (galleryActiveAlbumId === albumId) await loadGalleryBrowse();
  } catch (err) {
    await showAlert(err.message);
  }
}

async function deleteGalleryAlbum(albumId) {
  const album = albumsFind(albumId);
  if (!album) return;
  const action = await showConfirm(
    gl('gallery.deleteAlbumConfirm', `删除图库「${album.name}」？仅移除配置，不会删除磁盘文件。`),
    { danger: true },
  );
  if (!action) return;
  try {
    await galleryApi(`/gallery/albums/${albumId}`, { method: 'DELETE' });
    if (galleryActiveAlbumId === albumId) {
      galleryActiveAlbumId = null;
      galleryRelativePath = '';
    }
    await loadGalleryAlbums();
    if (galleryActiveAlbumId) await loadGalleryBrowse();
    else {
      renderGalleryList({ entries: [] });
      renderGalleryBreadcrumb(null);
    }
  } catch (err) {
    await showAlert(err.message);
  }
}

async function loadGalleryAlbums() {
  const data = await galleryApi('/gallery/albums');
  galleryAlbums = Array.isArray(data.albums) ? data.albums : [];
  if (typeof sortByStoredGlobalTabOrder === 'function') {
    galleryAlbums = sortByStoredGlobalTabOrder(galleryAlbums, 'gallery.tab_order', (a) => a.id);
  }
  if (!galleryActiveAlbumId) {
    const stored = loadStoredActiveGalleryAlbumId();
    if (stored && galleryAlbums.some((a) => a.id === stored)) {
      galleryActiveAlbumId = stored;
    } else if (galleryAlbums.length) {
      galleryActiveAlbumId = galleryAlbums[0].id;
    }
  }
  if (galleryActiveAlbumId && !galleryAlbums.find((a) => a.id === galleryActiveAlbumId)) {
    galleryActiveAlbumId = galleryAlbums[0]?.id || null;
    galleryRelativePath = '';
    gallerySelectedPath = null;
    resetGalleryHistory();
  }
  if (galleryActiveAlbumId) {
    galleryRootPath = albumsFind(galleryActiveAlbumId)?.root_path || galleryRootPath;
  }
  renderGalleryTabs();
}

function renderGalleryTabs() {
  const tabsEl = document.getElementById('gallery-tabs');
  if (!tabsEl) return;
  if (!galleryAlbums.length) {
    renderEntityTabs(tabsEl, [], {
      emptyLabel: gl('gallery.noAlbums', '暂无图库，点击 + 添加'),
    });
    renderGalleryList({ entries: [] });
    renderGalleryBreadcrumb(null);
    return;
  }
  renderEntityTabs(tabsEl, galleryAlbums, {
    activeId: galleryActiveAlbumId,
    getLabel: (album) => album.name,
    getTooltip: (album) => album.root_path || '',
    emptyLabel: gl('gallery.noAlbums', '暂无图库，点击 + 添加'),
    scrollKey: 'scroll.gallery_tabs',
    scrollScope: 'global',
  });
  bindEntityTabClicks(tabsEl, {
    onSwitch: (id) => switchGalleryAlbum(id),
    onDblClick: (id) => promptRenameGalleryAlbum(id),
  });
}

function albumsFind(id) {
  return galleryAlbums.find((a) => a.id === id);
}

function renderGalleryBreadcrumb(data) {
  const breadcrumb = document.getElementById('gallery-breadcrumb');
  if (!breadcrumb) return;
  if (!data || !galleryActiveAlbumId) {
    breadcrumb.innerHTML = `<span class="breadcrumb-empty">${escapeHtml(gl('gallery.noAlbumSelected', '未选择图库'))}</span>`;
    return;
  }

  const parts = [];
  const atRoot = !data.relative;
  parts.push(atRoot
    ? `<span class="breadcrumb-seg current">${escapeHtml(data.album_name || gl('gallery.root', '根目录'))}</span>`
    : `<button type="button" class="breadcrumb-seg" data-rel="">${escapeHtml(data.album_name || gl('gallery.root', '根目录'))}</button>`);

  if (data.relative) {
    const segments = data.relative.split('/').filter(Boolean);
    let acc = '';
    segments.forEach((seg, idx) => {
      acc = acc ? `${acc}/${seg}` : seg;
      const isLast = idx === segments.length - 1;
      parts.push('<span class="breadcrumb-sep">›</span>');
      parts.push(isLast
        ? `<span class="breadcrumb-seg current">${escapeHtml(seg)}</span>`
        : `<button type="button" class="breadcrumb-seg" data-rel="${escapeAttr(acc)}">${escapeHtml(seg)}</button>`);
    });
  }

  breadcrumb.innerHTML = parts.join('');
  breadcrumb.querySelectorAll('[data-rel]').forEach((btn) => {
    btn.addEventListener('click', () => navigateGalleryRelative(btn.dataset.rel || ''));
  });
}

function renderGalleryList(data) {
  const panelRoot = getGalleryPanelRoot();
  const list = panelRoot?.querySelector('.files-list');
  const FB = getFilesBrowser();
  if (!list || !FB) return;

  galleryViewMode = getGalleryViewMode();
  applyGalleryViewModeButtons();
  FB.applyFilesViewMode(panelRoot, galleryViewMode);

  const entries = (data?.entries || []).map(galleryEntryAsFile);
  if (!entries.length) {
    list.innerHTML = `<div class="loading">${escapeHtml(gl('gallery.emptyFolder', '当前文件夹没有可显示的图片或媒体文件'))}</div>`;
    if (isGalleryPreviewOpen()) showGalleryPreview(null);
    return;
  }

  list.innerHTML = entries.map((entry, index) => FB.buildFileItemHtml(entry, galleryViewMode, index)).join('');
  bindGalleryFileItems(entries);
  if (galleryViewMode === 'masonry') {
    FB.layoutFilesMasonry(panelRoot);
    FB.bindFilesMasonryResize(panelRoot);
  }
  FB.loadFileThumbnails(panelRoot, galleryViewMode, entries);
}

async function loadGalleryBrowse(updateHistory = true) {
  if (!galleryActiveAlbumId) {
    renderGalleryList({ entries: [] });
    renderGalleryBreadcrumb(null);
    updateGalleryNavState();
    return;
  }
  const panelRoot = getGalleryPanelRoot();
  const list = panelRoot?.querySelector('.files-list');
  if (list) list.innerHTML = '<div class="loading">加载中…</div>';
  try {
    const q = galleryRelativePath ? `&path=${encodeURIComponent(galleryRelativePath)}` : '';
    const data = await galleryApi(`/gallery/browse?album_id=${encodeURIComponent(galleryActiveAlbumId)}${q}`);
    galleryBrowseData = data;
    galleryRootPath = data.root_path || galleryRootPath;
    if (updateHistory) {
      ensureGalleryHistory();
      if (galleryHistory[galleryHistoryIndex] !== galleryRelativePath) {
        galleryHistory[galleryHistoryIndex] = galleryRelativePath;
      }
    }
    renderGalleryBreadcrumb(data);
    renderGalleryList(data);
    updateGalleryNavState();
  } catch (err) {
    if (list) list.innerHTML = `<div class="loading">错误: ${escapeHtml(err.message)}</div>`;
    await showAlert(err.message);
  }
}

async function createGalleryAlbum() {
  const name = await showPrompt(gl('gallery.albumName', '图库名称'), gl('gallery.albumDefaultName', '我的图库'), {
    title: gl('gallery.newAlbum', '新建图库'),
    required: true,
  });
  if (name === null) return;

  let folderPath = '';
  try {
    const picked = await pickSystemPath('folder', '/apps/pick');
    if (picked.cancelled || !picked.path) return;
    folderPath = picked.path;
  } catch (err) {
    await showAlert(err.message);
    return;
  }

  try {
    const album = await galleryApi('/gallery/albums', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), root_path: folderPath }),
    });
    galleryActiveAlbumId = album.id;
    galleryRelativePath = '';
    gallerySelectedPath = null;
    galleryRootPath = album.root_path || '';
    resetGalleryHistory();
    saveActiveGalleryAlbumId();
    await loadGalleryAlbums();
    if (typeof placeNewTabAtEnd === 'function') {
      galleryAlbums = placeNewTabAtEnd(galleryAlbums, album.id, 'gallery.tab_order', (a) => a.id, 'global');
      renderGalleryTabs();
    }
    await loadGalleryBrowse();
  } catch (err) {
    await showAlert(err.message);
  }
}

function bindGalleryPageEvents() {
  if (galleryPageBound) return;
  galleryPageBound = true;

  document.getElementById('gallery-unlock-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const isSetup = !galleryInitialized;
    try {
      if (isSetup) {
        const pwd = document.getElementById('gallery-master-new')?.value || '';
        const confirm = document.getElementById('gallery-master-confirm')?.value || '';
        if (pwd.length < 6) {
          setGalleryLockError(gl('gallery.passwordMin', '图库独立密码至少 6 个字符'));
          return;
        }
        if (pwd !== confirm) {
          setGalleryLockError(gl('gallery.passwordMismatch', '两次输入的图库独立密码不一致'));
          return;
        }
        const res = await api('/gallery/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ master_password: pwd }),
        });
        galleryToken = res.token;
        galleryInitialized = true;
      } else {
        const pwd = document.getElementById('gallery-master-input')?.value || '';
        if (!pwd) {
          setGalleryLockError(gl('gallery.passwordRequired', '请输入图库独立密码'));
          return;
        }
        const res = await api('/gallery/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ master_password: pwd }),
        });
        galleryToken = res.token;
      }
      galleryUnlockFailCount = 0;
      resetGalleryUnlockForm();
      await loadGalleryAlbums();
      showGalleryMainPanel();
      if (galleryActiveAlbumId) {
        galleryRootPath = albumsFind(galleryActiveAlbumId)?.root_path || '';
        resetGalleryHistory();
        await loadGalleryBrowse();
      }
    } catch (err) {
      if (!isSetup && err.status === 401) {
        galleryUnlockFailCount += 1;
        if (galleryUnlockFailCount >= GALLERY_UNLOCK_MAX_ATTEMPTS) {
          await forceLogoutFromGalleryFailures();
          return;
        }
        const remaining = GALLERY_UNLOCK_MAX_ATTEMPTS - galleryUnlockFailCount;
        setGalleryLockError(gl('gallery.passwordWrong', `图库独立密码错误，还可尝试 ${remaining} 次`).replace('{n}', String(remaining)));
        return;
      }
      setGalleryLockError(err.message || gl('gallery.actionFailed', '操作失败'));
    }
  });

  document.getElementById('gallery-lock-btn')?.addEventListener('click', () => lockGallery());

  document.getElementById('gallery-tab-add')?.addEventListener('click', createGalleryAlbum);
  initGalleryTabDrag();

  document.getElementById('gallery-change-master-btn')?.addEventListener('click', () => {
    document.getElementById('gallery-master-modal')?.classList.remove('hidden');
    document.getElementById('gallery-master-error')?.classList.add('hidden');
    document.getElementById('gallery-master-form')?.reset();
  });

  document.querySelectorAll('[data-close-gallery-master]').forEach((el) => {
    el.addEventListener('click', () => document.getElementById('gallery-master-modal')?.classList.add('hidden'));
  });

  document.getElementById('gallery-master-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPwd = document.getElementById('gallery-master-old')?.value || '';
    const newPwd = document.getElementById('gallery-master-new2')?.value || '';
    const confirm = document.getElementById('gallery-master-confirm2')?.value || '';
    const errEl = document.getElementById('gallery-master-error');
    if (newPwd.length < 6) {
      errEl.textContent = gl('gallery.newPasswordMin', '新图库独立密码至少 6 个字符');
      errEl.classList.remove('hidden');
      return;
    }
    if (newPwd !== confirm) {
      errEl.textContent = gl('gallery.newPasswordMismatch', '两次输入的新图库独立密码不一致');
      errEl.classList.remove('hidden');
      return;
    }
    try {
      await galleryApi('/gallery/change-master', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPwd, new_password: newPwd }),
      });
      document.getElementById('gallery-master-modal')?.classList.add('hidden');
      await showAlert(gl('gallery.passwordChanged', '图库独立密码已修改'));
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

async function initGalleryPage() {
  bindGalleryPageEvents();

  let status;
  try {
    status = await fetchGalleryStatus();
  } catch {
    showGalleryLockPanel('unlock');
    setGalleryLockError(gl('gallery.statusError', '无法获取图库状态'));
    return;
  }

  if (!status) {
    showGalleryLockPanel('unlock');
    return;
  }

  galleryInitialized = status.initialized;

  if (!galleryInitialized) {
    await clearGallerySession(false);
    showGalleryLockPanel('setup');
    resetGalleryUnlockForm();
    document.getElementById('gallery-master-new')?.focus();
    setGalleryNavState('setup');
    return;
  }

  if (galleryToken && status.unlocked) {
    try {
      await loadGalleryAlbums();
      showGalleryMainPanel();
      if (galleryActiveAlbumId) await loadGalleryBrowse();
    } catch {
      await clearGallerySession(false);
      showGalleryLockPanel('unlock');
      resetGalleryUnlockForm();
      document.getElementById('gallery-master-input')?.focus();
      setGalleryNavState('locked');
    }
    return;
  }

  if (galleryToken && !status.unlocked) {
    await clearGallerySession(false);
  }

  showGalleryLockPanel('unlock');
  resetGalleryUnlockForm();
  document.getElementById('gallery-master-input')?.focus();
  setGalleryNavState('locked');
}

// refresh sidebar on login — called from users.js afterAuth if needed
document.addEventListener('DOMContentLoaded', () => {
  refreshGalleryStatus();
});

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const tab = e.target.closest('.entity-tab');
    if (!tab || !tab.closest('#page-gallery')) return null;
    const albumId = tab.dataset.id;
    return {
      items: [
        { id: 'rename', label: gl('gallery.renameAlbum', '重命名图库') },
        { id: 'delete', label: gl('gallery.deleteAlbum', '删除图库'), danger: true },
      ],
      state: { albumId },
      onAction: (action, ctx) => {
        if (action === 'rename') promptRenameGalleryAlbum(ctx.albumId);
        if (action === 'delete') deleteGalleryAlbum(ctx.albumId);
      },
    };
  }, 63);
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const btn = e.target.closest('#gallery-sidebar-btn');
    if (!btn) return null;
    const items = [{ id: 'open', label: gl('nav.gallery', '图库') }];
    if (galleryToken) {
      items.push({ id: '_sep' }, { id: 'lock', label: gl('gallery.lock', '锁定') });
    }
    return {
      items,
      onAction: (action) => {
        if (action === 'open') switchPage('gallery');
        if (action === 'lock') lockGallery();
      },
    };
  }, 62);
}

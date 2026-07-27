const API = '/api';
const SESSION_TOKEN_KEY = 'devtools_session_token';
const LAST_USER_ID_KEY = 'devtools_last_user_id';
const DEVICE_LOGIN_USERS_KEY = 'devtools_device_login_users';
const DEVICE_LOGIN_USERS_MAX = 30;

const VALID_PAGES = ['dashboard', 'guide', 'terminal', 'files', 'code', 'vscode', 'repos', 'apps', 'boards', 'notes', 'vault', 'gallery', 'chatgpt', 'dbmgr', 'netassist', 'everything', 'computer', 'taskmgr', 'knowledge'];
const ACTIVE_PAGE_KEY = 'devtools_active_page';
const RESTORE_PAGE_KEY = 'devtools_restore_page';
const SIDEBAR_COLLAPSED_KEY = 'devtools_sidebar_collapsed';
const SIDEBAR_NAV_ORDER_KEY = 'devtools_sidebar_nav_order';
const MOBILE_LAYOUT_MQ = window.matchMedia('(max-width: 1180px)');

function isMobileLayout() {
  return MOBILE_LAYOUT_MQ.matches;
}

function updateSidebarBackdrop() {
  const app = document.getElementById('app-layout');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!app || !backdrop) return;
  const open = isMobileLayout() && !app.classList.contains('sidebar-collapsed');
  backdrop.hidden = !open;
  backdrop.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function initMobileLayout() {
  const backdrop = document.getElementById('sidebar-backdrop');
  backdrop?.addEventListener('click', () => setSidebarCollapsed(true));

  const onLayoutChange = () => {
    document.body.classList.toggle('layout-compact', isMobileLayout());
    const app = document.getElementById('app-layout');
    if (!app) return;
    if (isMobileLayout()) {
      setSidebarCollapsed(true);
    } else {
      let collapsed = false;
      if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
        const v = uiGetGlobal('sidebar_collapsed');
        if (v === true || v === '1') collapsed = true;
        else if (v === false || v === '0') collapsed = false;
        else collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
      } else {
        collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
      }
      app.classList.toggle('sidebar-collapsed', collapsed);
      updateSidebarBackdrop();
      updateSidebarNavTitles();
      updateSidebarToggleLabels();
    }
    if (typeof window.fitAllTerminals === 'function') window.fitAllTerminals();
  };

  if (typeof MOBILE_LAYOUT_MQ.addEventListener === 'function') {
    MOBILE_LAYOUT_MQ.addEventListener('change', onLayoutChange);
  } else if (typeof MOBILE_LAYOUT_MQ.addListener === 'function') {
    MOBILE_LAYOUT_MQ.addListener(onLayoutChange);
  }

  document.body.classList.toggle('layout-compact', isMobileLayout());
  updateSidebarBackdrop();
}
const DEFAULT_NAV_ORDER = ['apps', 'boards', 'notes', 'files', 'code', 'repos', 'terminal', 'vscode'];
const PINNED_NAV_PAGES = ['apps'];
const REORDERABLE_NAV_ORDER = DEFAULT_NAV_ORDER.filter((p) => !PINNED_NAV_PAGES.includes(p));
const DEFAULT_GLOBAL_NAV_ORDER = ['chatgpt', 'knowledge', 'vault'];
const REORDERABLE_NAV_PAGES = [...REORDERABLE_NAV_ORDER];

function getSessionToken() {
  let token = localStorage.getItem(SESSION_TOKEN_KEY);
  if (!token) {
    const legacy = sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (legacy) {
      localStorage.setItem(SESSION_TOKEN_KEY, legacy);
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
      token = legacy;
    }
  }
  return token;
}

function setSessionToken(token) {
  if (token) {
    localStorage.setItem(SESSION_TOKEN_KEY, token);
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } else {
    localStorage.removeItem(SESSION_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    setActiveUserId(null);
    if (typeof clearUiStateCache === 'function') clearUiStateCache();
    clearUserSessionReady();
  }
}

let userSessionReady = false;
let userSessionWaiters = [];

function markUserSessionReady() {
  userSessionReady = true;
  const waiters = userSessionWaiters;
  userSessionWaiters = [];
  waiters.forEach((resolve) => resolve());
}

function clearUserSessionReady() {
  userSessionReady = false;
  userSessionWaiters = [];
}

function whenUserSessionReady() {
  if (userSessionReady) return Promise.resolve();
  return new Promise((resolve) => {
    userSessionWaiters.push(resolve);
  });
}

function isUserSessionReady() {
  return userSessionReady;
}

function shouldRestoreActivePage() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('restore_page');
    if (v === false || v === '0') return false;
    if (v === true || v === '1') return true;
  }
  return localStorage.getItem(RESTORE_PAGE_KEY) !== '0';
}

function saveActivePage(name) {
  if (!shouldRestoreActivePage()) return;
  if (VALID_PAGES.includes(name)) {
    if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetGlobal('active_page', name);
    }
    localStorage.setItem(ACTIVE_PAGE_KEY, name);
  }
}

function normalizeActivePageName(page) {
  if (page === 'cursor') return 'code';
  return page;
}

function getStoredActivePage() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const page = normalizeActivePageName(uiGetGlobal('active_page'));
    if (VALID_PAGES.includes(page)) return page;
  }
  const stored = normalizeActivePageName(localStorage.getItem(ACTIVE_PAGE_KEY));
  return VALID_PAGES.includes(stored) ? stored : 'dashboard';
}

let _activeUserId = '';
let _activeUserName = '';

function setActiveUserId(userId) {
  _activeUserId = userId || '';
}

function getActiveUserId() {
  return _activeUserId;
}

function setActiveUserName(name) {
  _activeUserName = (name && name !== '—') ? String(name).trim() : '';
}

function getActiveUserName() {
  if (_activeUserName) return _activeUserName;
  const el = document.getElementById('sidebar-user-name');
  const text = el?.textContent?.trim();
  return (text && text !== '—') ? text : '';
}

function getChatUserRoleLabel() {
  return getActiveUserName() || 'You';
}

function setLastLoggedInUserId(userId) {
  if (userId) localStorage.setItem(LAST_USER_ID_KEY, userId);
}

function getLastLoggedInUserId() {
  return localStorage.getItem(LAST_USER_ID_KEY) || '';
}

function getDeviceLoginUsers() {
  try {
    const raw = localStorage.getItem(DEVICE_LOGIN_USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((u) => u && u.id && u.name);
  } catch {
    return [];
  }
}

function recordDeviceLoginUser(user) {
  if (!user?.id || !user?.name) return;
  const others = getDeviceLoginUsers().filter((u) => u.id !== user.id);
  others.unshift({
    id: user.id,
    name: user.name,
    lastLoginAt: new Date().toISOString(),
  });
  localStorage.setItem(
    DEVICE_LOGIN_USERS_KEY,
    JSON.stringify(others.slice(0, DEVICE_LOGIN_USERS_MAX)),
  );
}

/** 本机访问（回环地址）；局域网/公网为 false */
function isLocalGateAccess(health) {
  if (health?.client?.is_loopback === true) return true;
  if (health?.client?.is_remote === true) return false;
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

// --- Navigation ---

function switchPage(name, options = {}) {
  const { persist = true } = options;
  if (!VALID_PAGES.includes(name)) return;
  if (
    typeof isProjectRequiredPage === 'function'
    && isProjectRequiredPage(name)
    && typeof hasActiveProjects === 'function'
    && !hasActiveProjects()
  ) {
    if (typeof syncProjectRequiredUi === 'function') syncProjectRequiredUi();
    return;
  }
  if (typeof hideLaunchpadHoverPanel === 'function') hideLaunchpadHoverPanel();

  const vaultPage = document.getElementById('page-vault');
  if (vaultPage?.classList.contains('active') && name !== 'vault') {
    if (typeof lockVaultOnLeave === 'function') lockVaultOnLeave();
  }

  const codePage = document.getElementById('page-code');
  if (codePage?.classList.contains('active') && name !== 'code') {
    if (typeof saveCodePageChatState === 'function') saveCodePageChatState();
  }

  const netassistPage = document.getElementById('page-netassist');
  if (netassistPage?.classList.contains('active') && name !== 'netassist') {
    if (typeof teardownNetAssistPage === 'function') teardownNetAssistPage();
  }

  const vscodePage = document.getElementById('page-vscode');
  if (vscodePage?.classList.contains('active') && name !== 'vscode') {
    if (typeof teardownVscodePage === 'function') teardownVscodePage();
  }

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const pageEl = document.getElementById('page-' + name);
  if (!pageEl) {
    console.warn('[DevTool] 页面不存在:', name);
    return;
  }
  pageEl.classList.add('active');
  const navBtn = document.querySelector(`[data-page="${name}"]`);
  if (navBtn) navBtn.classList.add('active');
  const logoBtn = document.getElementById('sidebar-logo-btn');
  if (logoBtn) logoBtn.classList.toggle('active', name === 'dashboard');
  const guideBtn = document.getElementById('guide-toggle-btn');
  if (guideBtn) guideBtn.classList.toggle('active', name === 'guide');

  if (persist) saveActivePage(name);

  if (isMobileLayout()) setSidebarCollapsed(true);

  if (name !== 'taskmgr' && typeof stopTaskmgrPolling === 'function') stopTaskmgrPolling();
  if (name !== 'dbmgr' && typeof stopDbmgrPolling === 'function') stopDbmgrPolling();
  if (name === 'dashboard') {
    if (typeof startSystemStatsPolling === 'function') startSystemStatsPolling();
    if (typeof startPresencePolling === 'function') startPresencePolling();
    if (typeof startCentralStatusPolling === 'function') startCentralStatusPolling();
    if (typeof updateDashboard === 'function') updateDashboard();
  } else {
    if (typeof stopSystemStatsPolling === 'function') stopSystemStatsPolling();
    if (typeof stopPresencePolling === 'function') stopPresencePolling();
    if (typeof stopCentralStatusPolling === 'function') stopCentralStatusPolling();
  }
  if (name === 'guide') {
    if (typeof initGuidePage === 'function') initGuidePage();
  }
  if (name === 'terminal') initTerminalPage();
  if (name === 'files') initFilesPage();
  if (name === 'code') initCodePage();
  if (name === 'vscode' && typeof initVscodePage === 'function') initVscodePage();
  if (name === 'chatgpt') initChatGptPage();
  if (name === 'netassist') initNetAssistPage();
  if (name === 'dbmgr') initDbmgrPage();
  if (name === 'everything') initEverythingPage();
  if (name === 'computer') initComputerPage();
  if (name === 'taskmgr') initTaskmgrPage();
  if (name === 'gallery') initGalleryPage();
  if (name === 'knowledge') initKnowledgePage();
  if (name === 'notes') initNotesPage();
  if (name === 'boards') initBoardsPage();
  if (name === 'repos') loadRepos();
  if (name === 'apps') loadApps();
  if (name === 'vault') initVaultPage();

  if (name !== 'boards' && typeof stopBoardsPolling === 'function') stopBoardsPolling();

  if (typeof updateProjectEmptyState === 'function') updateProjectEmptyState();
}

async function restoreActivePage() {
  if (typeof hasActiveProjects === 'function' && !hasActiveProjects()) {
    const page = shouldRestoreActivePage() ? getStoredActivePage() : null;
    if (
      page
      && typeof isProjectRequiredPage === 'function'
      && !isProjectRequiredPage(page)
    ) {
      if (page === 'vault' || page === 'gallery') {
        switchPage('dashboard', { persist: false });
        await refreshVaultStatusForRestore();
      } else {
        switchPage(page, { persist: false });
      }
      return;
    }
    if (typeof syncProjectRequiredUi === 'function') syncProjectRequiredUi();
    return;
  }
  const page = shouldRestoreActivePage() ? getStoredActivePage() : 'dashboard';
  if (page === 'vault' || page === 'gallery') {
    switchPage('dashboard', { persist: false });
    await refreshVaultStatusForRestore();
    return;
  }
  switchPage(page, { persist: false });
}

async function refreshVaultStatusForRestore() {
  try {
    const status = await api('/vault/status');
    if (status?.initialized) {
      switchPage('vault', { persist: false });
    }
  } catch {
    /* 保持概览 */
  }
}

function getNavOrder() {
  const normalizeNavOrder = (order) => {
    const mapped = order.map((p) => (p === 'cursor' ? 'code' : p));
    const deduped = [];
    mapped.forEach((p) => {
      if (REORDERABLE_NAV_PAGES.includes(p) && !deduped.includes(p)) deduped.push(p);
    });
    for (const page of REORDERABLE_NAV_ORDER) {
      if (!deduped.includes(page)) deduped.push(page);
    }
    const bi = deduped.indexOf('boards');
    const ni = deduped.indexOf('notes');
    if (bi !== -1 && ni !== -1 && bi > ni) {
      deduped.splice(bi, 1);
      deduped.splice(ni, 0, 'boards');
    }
    const ci = deduped.indexOf('code');
    const ri = deduped.indexOf('repos');
    if (ci !== -1 && ri !== -1 && ri < ci) {
      deduped.splice(ri, 1);
      deduped.splice(deduped.indexOf('code') + 1, 0, 'repos');
    }
    const ti = deduped.indexOf('terminal');
    if (ti !== -1 && !deduped.includes('vscode')) {
      deduped.splice(ti + 1, 0, 'vscode');
    } else if (!deduped.includes('vscode')) {
      deduped.push('vscode');
    }
    return [...PINNED_NAV_PAGES, ...deduped];
  };
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const parsed = uiGetGlobal('sidebar_nav_order');
      if (Array.isArray(parsed)) {
        return normalizeNavOrder(parsed);
      }
    }
    const raw = localStorage.getItem(SIDEBAR_NAV_ORDER_KEY);
    if (!raw) return [...DEFAULT_NAV_ORDER];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_NAV_ORDER];
    return normalizeNavOrder(parsed);
  } catch {
    return [...DEFAULT_NAV_ORDER];
  }
}

function saveNavOrder() {
  const nav = document.getElementById('main-nav');
  if (!nav) return;
  const order = [...nav.querySelectorAll('.nav-item[data-page]')]
    .map((el) => el.dataset.page)
    .filter((page) => !PINNED_NAV_PAGES.includes(page));
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('sidebar_nav_order', order);
  }
  localStorage.setItem(SIDEBAR_NAV_ORDER_KEY, JSON.stringify(order));
}

function applyNavOrder() {
  const nav = document.getElementById('main-nav');
  if (!nav) return;
  const order = getNavOrder();
  const map = new Map(
    [...nav.querySelectorAll('.nav-item[data-page]')].map((el) => [el.dataset.page, el]),
  );
  order.forEach((page) => {
    const el = map.get(page);
    if (el) nav.appendChild(el);
  });
}

function clearNavDropIndicators(nav) {
  nav.querySelectorAll('.nav-item').forEach((el) => {
    el.classList.remove('nav-item-drop-before', 'nav-item-drop-after', 'nav-item-drag-over');
  });
}

function initMainNav() {
  applyNavOrder();

  const nav = document.getElementById('main-nav');
  if (!nav) return;

  let dragEl = null;
  let navDragMoved = false;

  nav.addEventListener('dragover', (e) => {
    if (!dragEl) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  });

  nav.addEventListener('dragleave', (e) => {
    if (!nav.contains(e.relatedTarget)) clearNavDropIndicators(nav);
  });

  nav.querySelectorAll('.nav-item[data-page]').forEach((item) => {
    const isPinned = PINNED_NAV_PAGES.includes(item.dataset.page);
    if (isPinned) {
      item.removeAttribute('draggable');
      item.classList.add('nav-item-pinned');

      item.addEventListener('dragover', (e) => {
        if (!dragEl) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        clearNavDropIndicators(nav);
        item.classList.add('nav-item-drop-after');
      });

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        clearNavDropIndicators(nav);
        if (!dragEl) return;
        navDragMoved = true;
        nav.insertBefore(dragEl, item.nextSibling);
        PINNED_NAV_PAGES.forEach((page) => {
          const pinnedEl = nav.querySelector(`.nav-item[data-page="${page}"]`);
          if (pinnedEl && nav.firstElementChild !== pinnedEl) nav.prepend(pinnedEl);
        });
        saveNavOrder();
      });
    } else {
      item.setAttribute('draggable', 'true');

      item.addEventListener('dragstart', (e) => {
        dragEl = item;
        navDragMoved = false;
        item.classList.add('nav-item-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.dataset.page || '');
        }
      });

      item.addEventListener('dragend', () => {
        item.classList.remove('nav-item-dragging');
        clearNavDropIndicators(nav);
        dragEl = null;
        setTimeout(() => { navDragMoved = false; }, 0);
      });

      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        if (!dragEl || dragEl === item) return;
        clearNavDropIndicators(nav);
        const rect = item.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        item.classList.add(before ? 'nav-item-drop-before' : 'nav-item-drop-after');
      });

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        clearNavDropIndicators(nav);
        if (!dragEl || dragEl === item) return;
        navDragMoved = true;
        const rect = item.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        if (before) nav.insertBefore(dragEl, item);
        else nav.insertBefore(dragEl, item.nextSibling);
        PINNED_NAV_PAGES.forEach((page) => {
          const pinnedEl = nav.querySelector(`.nav-item[data-page="${page}"]`);
          if (pinnedEl && nav.firstElementChild !== pinnedEl) nav.prepend(pinnedEl);
        });
        saveNavOrder();
      });
    }

    item.addEventListener('click', (e) => {
      if (navDragMoved) {
        e.preventDefault();
        return;
      }
      switchPage(item.dataset.page);
    });
  });

  document.querySelectorAll('.global-bar .nav-item[data-page], .personal-bar .nav-item[data-page]').forEach((item) => {
    item.addEventListener('click', () => switchPage(item.dataset.page));
  });
}

document.getElementById('sidebar-logo-btn')?.addEventListener('click', () => switchPage('dashboard'));
document.getElementById('guide-toggle-btn')?.addEventListener('click', () => switchPage('guide'));

function updateSidebarNavTitles() {
  const app = document.getElementById('app-layout');
  const iconOnly = app?.classList.contains('sidebar-collapsed');
  document.querySelectorAll('#main-nav .nav-item, .global-bar .nav-item, .personal-bar .nav-item').forEach((btn) => {
    const labelEl = btn.querySelector('.nav-item-label')
      || btn.querySelector('.nav-icon')?.nextElementSibling;
    const label = labelEl?.textContent?.trim();
    if (iconOnly && label) {
      btn.title = label;
    } else {
      btn.removeAttribute('title');
    }
  });
}

function updateSidebarToggleLabels() {
  const app = document.getElementById('app-layout');
  const collapsed = app?.classList.contains('sidebar-collapsed');
  const collapseBtn = document.getElementById('sidebar-collapse-btn');
  if (!collapseBtn) return;
  const key = collapsed
    ? (isMobileLayout() ? 'sidebar.expand' : 'sidebar.expand')
    : 'sidebar.collapse';
  if (typeof t === 'function') {
    const label = t(key);
    collapseBtn.title = label;
    collapseBtn.setAttribute('aria-label', label);
  }
}

function setSidebarCollapsed(collapsed) {
  const app = document.getElementById('app-layout');
  if (!app) return;
  app.classList.toggle('sidebar-collapsed', collapsed);
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('sidebar_collapsed', collapsed);
  }
  localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
  updateSidebarBackdrop();
  updateSidebarNavTitles();
  updateSidebarToggleLabels();
}

function applySidebarFromUiState() {
  const app = document.getElementById('app-layout');
  if (!app) return;
  let collapsed = false;
  if (isMobileLayout()) {
    collapsed = true;
  } else if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('sidebar_collapsed');
    if (v === true || v === '1') collapsed = true;
    else if (v === false || v === '0') collapsed = false;
    else collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } else {
    collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  }
  app.classList.toggle('sidebar-collapsed', collapsed);
  applyNavOrder();
  updateSidebarBackdrop();
  updateSidebarNavTitles();
  updateSidebarToggleLabels();
}

function initSidebarToggle() {
  applySidebarFromUiState();
  initMobileLayout();
  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const app = document.getElementById('app-layout');
    if (!app) return;
    if (isMobileLayout()) {
      setSidebarCollapsed(!app.classList.contains('sidebar-collapsed'));
      return;
    }
    setSidebarCollapsed(!app.classList.contains('sidebar-collapsed'));
  });
  document.getElementById('sidebar-expand-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSidebarCollapsed(false);
  });
}

initSidebarToggle();
initMainNav();

// --- API helper ---

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getSessionToken();
  if (token) headers.set('X-DevTool-Session', token);
  const lanToken = typeof getLanToken === 'function' ? getLanToken() : '';
  if (lanToken) headers.set('X-DevTool-Lan-Token', lanToken);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API}${path}`, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    let message = err.detail || res.statusText;
    if (Array.isArray(message)) {
      message = message.map((d) => d.msg || d.message || JSON.stringify(d)).join('；');
    } else if (message && typeof message === 'object') {
      message = message.message || message.msg || JSON.stringify(message);
    }
    if (res.status === 403 && err.code === 'lan_pin_required' && typeof showLanGate === 'function') {
      showLanGate();
      throw new Error('需要局域网 PIN');
    }
    const isVaultAuthPath = path.startsWith('/vault/');
    const isGalleryAuthPath = path.startsWith('/gallery/');
    const isCursorAuthPath = path.startsWith('/cursor/');
    if (
      res.status === 401
      && !path.startsWith('/users/login')
      && !path.startsWith('/users/import')
      && !isVaultAuthPath
      && !isGalleryAuthPath
      && !isCursorAuthPath
    ) {
      if (token) setSessionToken(null);
      const gate = document.getElementById('user-gate');
      const gateOpen = gate && !gate.classList.contains('hidden');
      if (!gateOpen && typeof showUserGate === 'function') showUserGate('login');
    }
    if (res.status === 403 && message.includes('设置登录密码') && typeof showSetPasswordGate === 'function') {
      showSetPasswordGate();
    }
    const error = new Error(message);
    error.status = res.status;
    if (err.detail && typeof err.detail === 'object' && !Array.isArray(err.detail)) {
      error.code = err.detail.code;
      error.detail = err.detail;
    }
    throw error;
  }
  return res.json();
}

// --- Health check ---

async function checkHealth() {
  try {
    const data = await api('/health');
    if (typeof setDashboardHealthBadge === 'function') {
      setDashboardHealthBadge(true, data.version);
    }
    if (data.active_user?.name && typeof setSidebarUserName === 'function') {
      setSidebarUserName(data.active_user.name);
    }
    if (typeof updateRemoteAccessBanner === 'function') {
      updateRemoteAccessBanner(data);
    }
  } catch {
    if (typeof setDashboardHealthBadge === 'function') {
      setDashboardHealthBadge(false);
    }
    if (typeof updateRemoteAccessBanner === 'function') {
      updateRemoteAccessBanner(null);
    }
  }
}

function updateRemoteAccessBanner(health) {
  const el = document.getElementById('remote-access-banner');
  if (!el) return;
  const show = Boolean(health?.client?.is_remote);
  el.classList.toggle('hidden', !show);
}

// --- Utilities ---

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// --- 系统路径选择（全局互斥，同时仅一个原生对话框） ---

let systemPathPickInFlight = false;

async function pickSystemPath(kind = 'folder', apiPath = '/pick') {
  if (systemPathPickInFlight) {
    return { path: null, cancelled: true };
  }
  systemPathPickInFlight = true;
  try {
    return await api(apiPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    });
  } finally {
    systemPathPickInFlight = false;
  }
}

function applyPathPickerResult(fieldId, path) {
  if (!fieldId) return;
  if (fieldId === 'repo-add-path' && typeof setRepoAddPath === 'function') {
    setRepoAddPath(path);
    return;
  }
  if (fieldId === 'cursor-folder-add-path' && typeof setCursorFolderAddPath === 'function') {
    setCursorFolderAddPath(path);
    return;
  }
  if (fieldId === 'knowledge-import-path' && typeof setKnowledgeImportPath === 'function') {
    setKnowledgeImportPath(path);
    return;
  }
  if (fieldId === 'apps-manual-exe' || fieldId === 'apps-manual-folder') {
    setPathField(fieldId, path);
    if (typeof window.showAppsManualPreview === 'function') {
      window.showAppsManualPreview(path);
    }
    return;
  }
  setPathField(fieldId, path);
}

function setPathField(id, value) {
  const input = document.getElementById(id);
  if (!input) return;
  const display = document.getElementById(`${id}-display`);
  const btn = input.closest('.path-picker')?.querySelector('.path-picker-btn');
  input.value = value || '';
  if (display) {
    display.textContent = value || '';
    display.style.display = value ? 'block' : 'none';
  }
  if (btn) {
    btn.classList.toggle('has-value', Boolean(value));
  }
}

window.setPathField = setPathField;

async function handlePathPickerButton(btn) {
  const fieldId = btn.dataset.pathId;
  if (!fieldId) return;
  const kind = btn.dataset.pickKind || 'folder';
  const apiPath = btn.dataset.pickApi || '/pick';
  try {
    const result = await pickSystemPath(kind, apiPath);
    if (result.cancelled) return;
    applyPathPickerResult(fieldId, result.path);
  } catch (e) {
    await showAlert(`选择失败: ${e.message}`);
  }
}

function initGlobalPathPickers() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.path-picker-btn[data-path-id]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    handlePathPickerButton(btn);
  });
}

initGlobalPathPickers();

async function exportChatAsMarkdown(title, messages) {
  if (!messages?.length) {
    await showAlert('当前没有可导出的对话');
    return;
  }
  const data = await api('/chat/export-markdown', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: title || '对话', messages }),
  });
  const safe = (title || 'chat').replace(/[^\w\u4e00-\u9fff-]+/g, '_').slice(0, 60);
  const blob = new Blob([data.markdown || ''], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safe}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

// --- Init ---

checkHealth();
setInterval(checkHealth, 30000);

document.addEventListener('localechange', () => {
  checkHealth();
});

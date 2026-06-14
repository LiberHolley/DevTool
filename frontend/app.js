const API = '/api';
const SESSION_TOKEN_KEY = 'devtools_session_token';

const VALID_PAGES = ['dashboard', 'terminal', 'files', 'cursor', 'repos', 'apps', 'notes', 'vault'];
const ACTIVE_PAGE_KEY = 'devtools_active_page';
const RESTORE_PAGE_KEY = 'devtools_restore_page';
const SIDEBAR_COLLAPSED_KEY = 'devtools_sidebar_collapsed';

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
  return localStorage.getItem(RESTORE_PAGE_KEY) !== '0';
}

function saveActivePage(name) {
  if (!shouldRestoreActivePage()) return;
  if (VALID_PAGES.includes(name)) {
    localStorage.setItem(ACTIVE_PAGE_KEY, name);
  }
}

function getStoredActivePage() {
  const stored = localStorage.getItem(ACTIVE_PAGE_KEY);
  return VALID_PAGES.includes(stored) ? stored : 'dashboard';
}

// --- Navigation ---

function switchPage(name, options = {}) {
  const { persist = true } = options;
  if (!VALID_PAGES.includes(name)) return;

  const vaultPage = document.getElementById('page-vault');
  if (vaultPage?.classList.contains('active') && name !== 'vault') {
    if (typeof lockVaultOnLeave === 'function') lockVaultOnLeave();
  }

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('page-' + name).classList.add('active');
  const navBtn = document.querySelector(`[data-page="${name}"]`);
  if (navBtn) navBtn.classList.add('active');
  const logoBtn = document.getElementById('sidebar-logo-btn');
  if (logoBtn) logoBtn.classList.toggle('active', name === 'dashboard');

  if (persist) saveActivePage(name);

  if (name === 'dashboard') {
    if (typeof startSystemStatsPolling === 'function') startSystemStatsPolling();
    if (typeof updateDashboard === 'function') updateDashboard();
  } else if (typeof stopSystemStatsPolling === 'function') {
    stopSystemStatsPolling();
  }
  if (name === 'terminal') initTerminalPage();
  if (name === 'files') initFilesPage();
  if (name === 'cursor') initCursorPage();
  if (name === 'notes') initNotesPage();
  if (name === 'repos') loadRepos();
  if (name === 'apps') loadApps();
  if (name === 'vault') initVaultPage();

  if (typeof updateProjectEmptyState === 'function') updateProjectEmptyState();
}

async function restoreActivePage() {
  const page = shouldRestoreActivePage() ? getStoredActivePage() : 'dashboard';
  if (page === 'vault') {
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

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchPage(btn.dataset.page));
});

document.getElementById('sidebar-logo-btn')?.addEventListener('click', () => switchPage('dashboard'));

function setSidebarCollapsed(collapsed) {
  const app = document.getElementById('app-layout');
  if (!app) return;
  app.classList.toggle('sidebar-collapsed', collapsed);
  localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
}

function initSidebarToggle() {
  const app = document.getElementById('app-layout');
  if (!app) return;
  if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') {
    app.classList.add('sidebar-collapsed');
  }
  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSidebarCollapsed(true);
  });
  document.getElementById('sidebar-expand-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSidebarCollapsed(false);
  });
}

initSidebarToggle();

// --- API helper ---

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getSessionToken();
  if (token) headers.set('X-DevTool-Session', token);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API}${path}`, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const message = err.detail || res.statusText;
    if (res.status === 401 && !path.startsWith('/users/login') && !path.startsWith('/users/import')) {
      setSessionToken(null);
      if (typeof showUserGate === 'function') showUserGate('login');
    }
    if (res.status === 403 && message.includes('设置登录密码') && typeof showSetPasswordGate === 'function') {
      showSetPasswordGate();
    }
    throw new Error(message);
  }
  return res.json();
}

// --- Health check ---

async function checkHealth() {
  const dot = document.getElementById('status-dot');
  const text = document.getElementById('status-text');
  const health = document.getElementById('health-status');

  try {
    const data = await api('/health');
    dot.className = 'status-dot online';
    text.textContent = '已连接';
    health.textContent = `运行中 (v${data.version})`;
    if (data.active_user?.name && typeof setSidebarUserName === 'function') {
      setSidebarUserName(data.active_user.name);
    }
  } catch {
    dot.className = 'status-dot offline';
    text.textContent = '未连接';
    health.textContent = '离线';
  }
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
  if (typeof setPathField === 'function') {
    setPathField(fieldId, path);
  }
}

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
    alert(`选择失败: ${e.message}`);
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

// --- Init ---

checkHealth();
setInterval(checkHealth, 30000);

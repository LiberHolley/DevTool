const API = '/api';
const SESSION_TOKEN_KEY = 'devtools_session_token';

const VALID_PAGES = ['dashboard', 'terminal', 'files', 'repos', 'apps', 'notes', 'vault'];
const ACTIVE_PAGE_KEY = 'devtools_active_page';

function getSessionToken() {
  return sessionStorage.getItem(SESSION_TOKEN_KEY);
}

function setSessionToken(token) {
  if (token) {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
  }
}

function saveActivePage(name) {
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
  document.getElementById(`page-${name}`).classList.add('active');
  const navBtn = document.querySelector(`[data-page="${name}"]`);
  if (navBtn) navBtn.classList.add('active');

  if (persist) saveActivePage(name);

  if (name === 'dashboard') updateDashboard();
  if (name === 'terminal') initTerminalPage();
  if (name === 'files') initFilesPage();
  if (name === 'notes') initNotesPage();
  if (name === 'repos') loadRepos();
  if (name === 'apps') loadApps();
  if (name === 'vault') initVaultPage();
}

function restoreActivePage() {
  switchPage(getStoredActivePage(), { persist: false });
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchPage(btn.dataset.page));
});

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

// --- Init ---

checkHealth();
setInterval(checkHealth, 30000);

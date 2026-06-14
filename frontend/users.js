// --- 本地账号（每账号独立全局配置与项目） ---

const MIN_USER_PASSWORD_LEN = 6;

let usersPageBound = false;
let gateBound = false;
let gateUsers = [];

function setSidebarUserName(name) {
  const el = document.getElementById('sidebar-user-name');
  if (!el) return;
  el.textContent = name || '—';
  el.title = name ? `当前账号：${name}` : '当前账号';
}

function showUserGate(defaultTab = 'login') {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.remove('hidden');
  if (app) app.classList.add('user-gate-hidden');
  switchGateTab(defaultTab);
}

function hideUserGate() {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.add('hidden');
  if (app) app.classList.remove('user-gate-hidden');
}

function switchGateTab(tab) {
  document.querySelectorAll('.user-gate-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.gateTab === tab);
  });
  document.getElementById('user-gate-login').classList.toggle('hidden', tab !== 'login');
  document.getElementById('user-gate-create').classList.toggle('hidden', tab !== 'create');
  document.getElementById('user-gate-import').classList.toggle('hidden', tab !== 'import');
}

function showGateError(id, message) {
  const el = document.getElementById(id);
  if (!el) return;
  if (message) {
    el.textContent = message;
    el.classList.remove('hidden');
  } else {
    el.textContent = '';
    el.classList.add('hidden');
  }
}

function validatePasswordPair(password, confirm, errorId) {
  if (password.length < MIN_USER_PASSWORD_LEN) {
    showGateError(errorId, `密码至少 ${MIN_USER_PASSWORD_LEN} 位`);
    return false;
  }
  if (password !== confirm) {
    showGateError(errorId, '两次密码不一致');
    return false;
  }
  showGateError(errorId, '');
  return true;
}

function renderGateLoginSelect(users) {
  const select = document.getElementById('user-gate-login-select');
  const emptyHint = document.getElementById('user-gate-login-empty');
  const form = document.getElementById('user-gate-login-form');
  if (!select) return;

  gateUsers = users || [];
  if (!gateUsers.length) {
    select.innerHTML = '';
    if (emptyHint) emptyHint.classList.remove('hidden');
    if (form) form.classList.add('hidden');
    return;
  }

  if (emptyHint) emptyHint.classList.add('hidden');
  if (form) form.classList.remove('hidden');
  select.innerHTML = gateUsers.map(u =>
    `<option value="${escapeAttr(u.id)}">${escapeHtml(u.name)}${u.has_password ? '' : '（无密码）'}</option>`
  ).join('');
}

async function enterUserSession() {
  hideUserGate();
  setSidebarUserName(null);
  if (typeof loadProjects === 'function') await loadProjects();
  if (typeof restoreActivePage === 'function') restoreActivePage();
  if (typeof loadSidebarUser === 'function') await loadSidebarUser();
  if (typeof checkHealth === 'function') checkHealth();
}

function applyAuthResponse(res) {
  if (res?.session_token) setSessionToken(res.session_token);
  return res?.user || res;
}

async function initUserGate() {
  bindUserGateEvents();

  const token = getSessionToken();
  if (token) {
    try {
      const user = await api('/users/me');
      hideUserGate();
      setSidebarUserName(user.name);
      return;
    } catch {
      setSessionToken(null);
    }
  }

  try {
    const data = await api('/users');
    renderGateLoginSelect(data.users);
    const defaultTab = data.users?.length ? 'login' : 'create';
    showUserGate(defaultTab);
  } catch (e) {
    console.error('初始化账号门控失败:', e);
    showUserGate('create');
  }
}

function bindUserGateEvents() {
  if (gateBound) return;
  gateBound = true;

  document.querySelectorAll('.user-gate-tab').forEach(btn => {
    btn.addEventListener('click', () => switchGateTab(btn.dataset.gateTab));
  });

  document.getElementById('user-gate-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const userId = document.getElementById('user-gate-login-select').value;
    const password = document.getElementById('user-gate-login-password').value;
    showGateError('user-gate-login-error', '');
    try {
      const res = await api('/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId,
          password,
          revoke_token: getSessionToken(),
        }),
      });
      applyAuthResponse(res);
      await enterUserSession();
    } catch (err) {
      showGateError('user-gate-login-error', err.message);
    }
  });

  document.getElementById('user-gate-create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('user-gate-create-name').value.trim();
    const password = document.getElementById('user-gate-create-password').value;
    const confirm = document.getElementById('user-gate-create-confirm').value;
    if (!name) return;
    if (!validatePasswordPair(password, confirm, 'user-gate-create-error')) return;

    try {
      const res = await api('/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
      });
      applyAuthResponse(res);
      await enterUserSession();
    } catch (err) {
      showGateError('user-gate-create-error', err.message);
    }
  });

  document.getElementById('user-gate-import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = document.getElementById('user-gate-import-password').value;
    const replace = document.getElementById('user-gate-import-replace').checked;
    const text = document.getElementById('user-gate-import-text').value.trim();
    showGateError('user-gate-import-error', '');

    let config = null;
    if (text) {
      try {
        config = JSON.parse(text);
      } catch {
        showGateError('user-gate-import-error', 'JSON 格式无效');
        return;
      }
    } else {
      showGateError('user-gate-import-error', '请上传文件或粘贴配置 JSON');
      return;
    }

    try {
      const res = await api('/users/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config, password, replace_existing: replace }),
      });
      applyAuthResponse(res);
      await enterUserSession();
    } catch (err) {
      showGateError('user-gate-import-error', err.message);
    }
  });

  document.getElementById('user-gate-import-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      document.getElementById('user-gate-import-text').value = text;
    } catch (err) {
      showGateError('user-gate-import-error', `读取文件失败: ${err.message}`);
    }
  });
}

async function loadSidebarUser() {
  try {
    const user = await api('/users/me');
    setSidebarUserName(user.name);
  } catch {
    setSidebarUserName('—');
  }
}

async function promptUserPassword(message = '请输入账号密码') {
  const password = prompt(message);
  if (password === null) return null;
  return password;
}

async function exportUserConfig(copyOnly = false) {
  const password = await promptUserPassword('请输入当前账号密码以导出配置');
  if (password === null) return;

  try {
    const config = await api('/users/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    const json = JSON.stringify(config, null, 2);
    if (copyOnly) {
      await navigator.clipboard.writeText(json);
      alert('配置已复制到剪贴板');
      return;
    }

    const blob = new Blob([json], { type: 'application/json' });
    const name = (config.user?.name || 'devtools').replace(/[^\w\u4e00-\u9fff-]+/g, '_');
    const stamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `devtools-user-${name}-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (err) {
    alert(`导出失败: ${err.message}`);
  }
}

function bindUsersPageEvents() {
  if (usersPageBound) return;
  usersPageBound = true;

  document.getElementById('user-settings-btn').addEventListener('click', openUserSettingsModal);

  document.querySelectorAll('[data-close-user-settings]').forEach(el => {
    el.addEventListener('click', closeUserSettingsModal);
  });

  document.getElementById('user-export-btn').addEventListener('click', () => exportUserConfig(false));
  document.getElementById('user-copy-config-btn').addEventListener('click', () => exportUserConfig(true));
  document.getElementById('user-logout-btn').addEventListener('click', logoutCurrentUser);

  document.getElementById('user-create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('user-create-name').value.trim();
    const password = document.getElementById('user-create-password').value;
    const confirm = document.getElementById('user-create-confirm').value;
    if (!name) return;
    if (password.length < MIN_USER_PASSWORD_LEN) {
      alert(`密码至少 ${MIN_USER_PASSWORD_LEN} 位`);
      return;
    }
    if (password !== confirm) {
      alert('两次密码不一致');
      return;
    }
    try {
      const res = await api('/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
      });
      applyAuthResponse(res);
      location.reload();
    } catch (err) {
      alert(err.message);
    }
  });
}

function openUserSettingsModal() {
  document.getElementById('user-settings-modal').classList.remove('hidden');
  renderUserAccountList();
}

function closeUserSettingsModal() {
  document.getElementById('user-settings-modal').classList.add('hidden');
}

async function renderUserAccountList() {
  const container = document.getElementById('user-account-list');
  if (!container) return;

  try {
    const data = await api('/users');
    const activeId = data.active_user_id;

    if (!data.users?.length) {
      container.innerHTML = '<div class="loading">暂无账号</div>';
      return;
    }

    container.innerHTML = data.users.map(u => {
      const isActive = u.id === activeId;
      return `
        <div class="user-account-item ${isActive ? 'active' : ''}" data-id="${u.id}">
          <div class="user-account-body">
            <span class="user-account-name">${escapeHtml(u.name)}</span>
            ${isActive ? '<span class="user-account-badge">当前</span>' : ''}
            ${!u.has_password ? '<span class="user-account-badge" style="background:var(--warning)">无密码</span>' : ''}
          </div>
          <div class="user-account-actions">
            ${!isActive ? `<button type="button" class="btn btn-sm user-switch-btn" data-id="${u.id}">切换</button>` : ''}
            ${!isActive ? `<button type="button" class="btn btn-sm btn-danger user-del-btn" data-id="${u.id}">删除</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.user-switch-btn').forEach(btn => {
      btn.addEventListener('click', () => switchUserAccount(btn.dataset.id));
    });

    container.querySelectorAll('.user-del-btn').forEach(btn => {
      btn.addEventListener('click', () => deleteUserAccount(btn.dataset.id));
    });
  } catch (err) {
    container.innerHTML = `<div class="loading">加载失败: ${escapeHtml(err.message)}</div>`;
  }
}

async function switchUserAccount(userId) {
  const password = await promptUserPassword('请输入该账号密码以切换');
  if (password === null) return;
  try {
    const res = await api(`/users/active/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    applyAuthResponse(res);
    location.reload();
  } catch (err) {
    alert(err.message);
  }
}

async function deleteUserAccount(userId) {
  if (!confirm('确定删除该账号？其项目、密码库等数据将一并删除。')) return;
  const password = await promptUserPassword('请输入该账号密码以确认删除');
  if (password === null) return;
  try {
    await api(`/users/${userId}?password=${encodeURIComponent(password)}`, { method: 'DELETE' });
    await renderUserAccountList();
    await loadSidebarUser();
  } catch (err) {
    alert(err.message);
  }
}

async function logoutCurrentUser() {
  if (!confirm('退出登录？未保存的数据仍在本地，下次需输入密码登录。')) return;
  try {
    await api('/users/logout', { method: 'POST' });
    setSessionToken(null);
    location.reload();
  } catch (err) {
    alert(err.message);
  }
}

bindUsersPageEvents();
initUserGate();

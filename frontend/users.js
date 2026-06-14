// --- 本地账号（每账号独立全局配置与项目） ---

const MIN_USER_PASSWORD_LEN = 6;

let usersPageBound = false;
let gateBound = false;
let setPasswordBound = false;
let gateUsers = [];
let pendingPasswordUserId = null;
let settingsUserId = null;

function showFieldMsg(elId, message, type = 'error') {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    el.classList.remove('error', 'success');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden', 'error', 'success');
  el.classList.add(type === 'success' ? 'success' : 'error');
}

function setSidebarUserName(name) {
  const label = document.getElementById('sidebar-user-name');
  const btn = document.getElementById('sidebar-user-btn');
  if (label) label.textContent = name || '—';
  if (btn) {
    btn.title = name ? t('sidebar.userTitle', { name }) : t('sidebar.openSettings');
  }
}

function showUserGate(defaultTab = 'create') {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.remove('hidden');
  if (app) app.classList.add('user-gate-hidden');
  if (!gateUsers.length && defaultTab === 'login') {
    defaultTab = 'create';
  }
  switchGateTab(defaultTab);
}

function updateGateForUserList(users) {
  gateUsers = users || [];
  const hasUsers = gateUsers.length > 0;
  const loginTab = document.getElementById('user-gate-tab-login');
  if (loginTab) {
    loginTab.classList.toggle('hidden', !hasUsers);
  }

  const select = document.getElementById('user-gate-login-select');
  if (select && hasUsers) {
    select.innerHTML = gateUsers.map(u =>
      `<option value="${escapeAttr(u.id)}">${escapeHtml(u.name)}${u.has_password ? '' : '（无密码）'}</option>`
    ).join('');
  }

  const activeTab = document.querySelector('.user-gate-tab.active:not(.hidden)');
  if (!hasUsers && activeTab?.dataset.gateTab === 'login') {
    switchGateTab('create');
  } else if (hasUsers && !activeTab) {
    switchGateTab('login');
  }
}

function hideUserGate() {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  const pwdGate = document.getElementById('user-password-gate');
  if (gate) gate.classList.add('hidden');
  // 仅当强制设密门控未显示时，才恢复主界面（原逻辑写反会导致登录后黑屏）
  if (app && pwdGate?.classList.contains('hidden')) {
    app.classList.remove('user-gate-hidden');
  }
}

function showSetPasswordGate(user) {
  const gate = document.getElementById('user-password-gate');
  const loginGate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (loginGate) loginGate.classList.add('hidden');
  if (gate) gate.classList.remove('hidden');
  if (app) app.classList.add('user-gate-hidden');

  pendingPasswordUserId = user?.id || null;
  const nameEl = document.getElementById('user-set-password-name');
  if (nameEl) nameEl.textContent = user?.name || '—';

  if (!user && getSessionToken()) {
    api('/users/me').then((u) => {
      pendingPasswordUserId = u.id;
      if (nameEl) nameEl.textContent = u.name || '—';
    }).catch(() => {});
  }

  const form = document.getElementById('user-set-password-form');
  if (form) form.reset();
  showSetPasswordError('');

  bindSetPasswordEvents();
}

function hideSetPasswordGate() {
  const gate = document.getElementById('user-password-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.add('hidden');
  if (app) app.classList.remove('user-gate-hidden');
  pendingPasswordUserId = null;
}

function showSetPasswordError(message) {
  const el = document.getElementById('user-set-password-error');
  if (!el) return;
  if (message) {
    el.textContent = message;
    el.classList.remove('hidden');
  } else {
    el.textContent = '';
    el.classList.add('hidden');
  }
}

function bindSetPasswordEvents() {
  if (setPasswordBound) return;
  setPasswordBound = true;

  document.getElementById('user-set-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = document.getElementById('user-set-password').value;
    const confirm = document.getElementById('user-set-password-confirm').value;
    if (!validatePasswordPair(password, confirm, 'user-set-password-error')) return;

    let userId = pendingPasswordUserId;
    if (!userId) {
      try {
        const me = await api('/users/me');
        userId = me.id;
      } catch (err) {
        showSetPasswordError(err.message);
        return;
      }
    }

    try {
      await api(`/users/${userId}/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: '', new_password: password }),
      });
      hideSetPasswordGate();
      await enterUserSession();
    } catch (err) {
      showSetPasswordError(err.message);
    }
  });

  document.getElementById('user-set-password-logout').addEventListener('click', async () => {
    try {
      await api('/users/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    setSessionToken(null);
    location.reload();
  });
}

async function afterAuth(res) {
  applyAuthResponse(res);
  const user = res?.user;
  if (res?.must_set_password || user && !user.has_password) {
    showSetPasswordGate(user);
    return;
  }
  await enterUserSession();
}

function switchGateTab(tab) {
  if (tab === 'login' && !gateUsers.length) {
    tab = 'create';
  }
  document.querySelectorAll('.user-gate-tab').forEach(btn => {
    if (btn.classList.contains('hidden')) {
      btn.classList.remove('active');
      return;
    }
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
  updateGateForUserList(users);
}

async function enterUserSession() {
  hideUserGate();
  hideSetPasswordGate();
  setSidebarUserName(null);
  if (typeof loadUiState === 'function') await loadUiState();
  if (typeof syncLocaleFromUiState === 'function') syncLocaleFromUiState();
  if (typeof applyPreferences === 'function') applyPreferences();
  if (typeof applySidebarFromUiState === 'function') applySidebarFromUiState();
  if (typeof loadProjects === 'function') await loadProjects();
  if (typeof restoreActivePage === 'function') await restoreActivePage();
  if (typeof loadSidebarUser === 'function') await loadSidebarUser();
  if (typeof checkHealth === 'function') checkHealth();
  if (typeof refreshVaultStatus === 'function') refreshVaultStatus();
  markUserSessionReady();
}

function applyAuthResponse(res) {
  if (res?.session_token) setSessionToken(res.session_token);
  const user = res?.user || res;
  if (user?.id && typeof setActiveUserId === 'function') setActiveUserId(user.id);
  return user;
}

async function initUserGate() {
  bindUserGateEvents();

  const token = getSessionToken();
  if (token) {
    try {
      const user = await api('/users/me');
      if (user?.id && typeof setActiveUserId === 'function') setActiveUserId(user.id);
      if (!user.has_password) {
        hideUserGate();
        showSetPasswordGate(user);
        return;
      }
      await enterUserSession();
      return;
    } catch {
      setSessionToken(null);
    }
  }

  try {
    const data = await api('/users');
    updateGateForUserList(data.users);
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
      await afterAuth(res);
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
      await afterAuth(res);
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
      await afterAuth(res);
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
    if (user?.id && typeof setActiveUserId === 'function') setActiveUserId(user.id);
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

  document.getElementById('sidebar-user-btn')?.addEventListener('click', () => {
    if (typeof openSettingsModal === 'function') openSettingsModal('account');
  });

  document.getElementById('user-export-btn').addEventListener('click', () => exportUserConfig(false));
  document.getElementById('user-copy-config-btn').addEventListener('click', () => exportUserConfig(true));
  document.getElementById('user-logout-btn').addEventListener('click', logoutCurrentUser);

  document.getElementById('user-settings-name-form').addEventListener('submit', saveUserSettingsName);
  document.getElementById('user-settings-password-form').addEventListener('submit', saveUserSettingsPassword);
}

function openUserSettingsModal() {
  if (typeof openSettingsModal === 'function') openSettingsModal('account');
}

function closeUserSettingsModal() {
  if (typeof closeSettingsModal === 'function') closeSettingsModal();
}

async function loadUserSettingsData() {
  const idEl = document.getElementById('user-settings-id');
  const statusEl = document.getElementById('user-settings-status');
  const createdEl = document.getElementById('user-settings-created');
  const nameInput = document.getElementById('user-settings-name');
  const pwdForm = document.getElementById('user-settings-password-form');

  showFieldMsg('user-settings-name-msg', '');
  showFieldMsg('user-settings-pwd-msg', '');
  if (pwdForm) pwdForm.reset();

  if (idEl) idEl.textContent = '加载中…';
  if (statusEl) statusEl.textContent = '—';
  if (createdEl) createdEl.textContent = '—';

  try {
    const user = await api('/users/me');
    settingsUserId = user.id;
    if (nameInput) nameInput.value = user.name || '';

    if (idEl) idEl.textContent = user.id || '—';
    if (statusEl) {
      statusEl.textContent = user.has_password ? '已设置登录密码' : '尚未设置登录密码';
    }
    if (createdEl) {
      createdEl.textContent = user.created_at && typeof formatDate === 'function'
        ? formatDate(user.created_at)
        : '—';
    }
  } catch (err) {
    settingsUserId = null;
    if (idEl) idEl.textContent = '—';
    if (statusEl) statusEl.textContent = `加载失败`;
    if (createdEl) createdEl.textContent = err.message;
  }
}

async function saveUserSettingsName(e) {
  e.preventDefault();
  if (!settingsUserId) return;

  const name = document.getElementById('user-settings-name').value.trim();
  if (!name) {
    showFieldMsg('user-settings-name-msg', '昵称不能为空');
    return;
  }

  try {
    const user = await api(`/users/${settingsUserId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    setSidebarUserName(user.name);
    showFieldMsg('user-settings-name-msg', '昵称已保存', 'success');
    loadUserSettingsData();
  } catch (err) {
    showFieldMsg('user-settings-name-msg', err.message);
  }
}

async function saveUserSettingsPassword(e) {
  e.preventDefault();
  if (!settingsUserId) return;

  const oldPassword = document.getElementById('user-settings-pwd-old').value;
  const newPassword = document.getElementById('user-settings-pwd-new').value;
  const confirm = document.getElementById('user-settings-pwd-confirm').value;

  if (newPassword.length < MIN_USER_PASSWORD_LEN) {
    showFieldMsg('user-settings-pwd-msg', `密码至少 ${MIN_USER_PASSWORD_LEN} 位`);
    return;
  }
  if (newPassword !== confirm) {
    showFieldMsg('user-settings-pwd-msg', '两次新密码不一致');
    return;
  }

  try {
    await api(`/users/${settingsUserId}/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
    });
    closeUserSettingsModal();
    alert('登录密码已更新，请使用新密码重新登录');
    await api('/users/logout', { method: 'POST' });
    setSessionToken(null);
    location.reload();
  } catch (err) {
    showFieldMsg('user-settings-pwd-msg', err.message);
  }
}

async function logoutCurrentUser() {
  const needConfirm = typeof shouldConfirmExit === 'function' ? shouldConfirmExit() : true;
  if (needConfirm && !confirm('退出登录？下次需输入密码登录。')) return;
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

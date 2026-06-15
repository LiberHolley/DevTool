// --- 本地账号（每账号独立全局配置与项目） ---

const MIN_USER_PASSWORD_LEN = 6;

let usersPageBound = false;
let gateBound = false;
let setPasswordBound = false;
let gateUsers = [];
let gateIsLocalAccess = true;
let pendingPasswordUserId = null;
let settingsUserId = null;
let userExportBound = false;
let userExportProjects = [];

function showUserExportError(message) {
  const el = document.getElementById('user-export-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function renderUserExportProjects(projects) {
  const listEl = document.getElementById('user-export-projects');
  if (!listEl) return;
  userExportProjects = Array.isArray(projects) ? projects : [];
  if (!userExportProjects.length) {
    listEl.innerHTML = '<p class="form-hint">暂无项目，可仅导出全局数据或密码库。</p>';
    return;
  }
  listEl.innerHTML = userExportProjects.map((p) => {
    const id = escapeAttr(p.id || '');
    const name = escapeHtml(p.name || p.id || '未命名项目');
    return `
      <label class="settings-check-row">
        <input type="checkbox" class="user-export-project-cb" value="${id}" checked>
        <span>${name}</span>
      </label>
    `;
  }).join('');
}

function setAllUserExportProjects(checked) {
  document.querySelectorAll('.user-export-project-cb').forEach((el) => {
    el.checked = checked;
  });
}

function getUserExportOptions() {
  const projectIds = Array.from(document.querySelectorAll('.user-export-project-cb:checked'))
    .map((el) => el.value)
    .filter(Boolean);
  const includeGlobal = document.getElementById('user-export-include-global')?.checked ?? true;
  const includeVault = document.getElementById('user-export-include-vault')?.checked ?? false;
  return { project_ids: projectIds, include_global: includeGlobal, include_vault: includeVault };
}

function validateUserExportOptions(options) {
  const hasProjects = options.project_ids.length > 0;
  if (!hasProjects && !options.include_global && !options.include_vault) {
    return '请至少选择一项导出内容';
  }
  return '';
}

async function openUserExportModal() {
  const modal = document.getElementById('user-export-modal');
  if (!modal) return;
  showUserExportError('');
  const pwdEl = document.getElementById('user-export-password');
  if (pwdEl) pwdEl.value = '';
  const globalEl = document.getElementById('user-export-include-global');
  const vaultEl = document.getElementById('user-export-include-vault');
  if (globalEl) globalEl.checked = true;
  if (vaultEl) vaultEl.checked = false;

  const listEl = document.getElementById('user-export-projects');
  if (listEl) listEl.innerHTML = '<p class="form-hint">加载中…</p>';

  modal.classList.remove('hidden');
  try {
    const projects = await api('/projects');
    renderUserExportProjects(projects);
  } catch (err) {
    renderUserExportProjects([]);
    showUserExportError(`加载项目失败: ${err.message}`);
  }
  pwdEl?.focus();
}

function closeUserExportModal() {
  document.getElementById('user-export-modal')?.classList.add('hidden');
  showUserExportError('');
}

async function performUserExport(copyOnly = false) {
  showUserExportError('');
  const password = document.getElementById('user-export-password')?.value ?? '';
  if (!password) {
    showUserExportError('请输入账号密码');
    return;
  }

  const options = getUserExportOptions();
  const validationError = validateUserExportOptions(options);
  if (validationError) {
    showUserExportError(validationError);
    return;
  }

  try {
    const config = await api('/users/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, ...options }),
    });

    const json = JSON.stringify(config, null, 2);
    if (copyOnly) {
      await navigator.clipboard.writeText(json);
      closeUserExportModal();
      await showAlert('配置已复制到剪贴板');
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
    closeUserExportModal();
  } catch (err) {
    showUserExportError(err.message || '导出失败');
  }
}

function bindUserExportModal() {
  if (userExportBound) return;
  userExportBound = true;

  document.querySelectorAll('[data-close-user-export]').forEach((el) => {
    el.addEventListener('click', closeUserExportModal);
  });

  document.getElementById('user-export-open-btn')?.addEventListener('click', openUserExportModal);
  document.getElementById('user-export-select-all')?.addEventListener('click', () => setAllUserExportProjects(true));
  document.getElementById('user-export-select-none')?.addEventListener('click', () => setAllUserExportProjects(false));
  document.getElementById('user-export-download-btn')?.addEventListener('click', () => performUserExport(false));
  document.getElementById('user-export-copy-btn')?.addEventListener('click', () => performUserExport(true));

  document.getElementById('user-export-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    performUserExport(false);
  });

  document.addEventListener('keydown', (e) => {
    const exportModal = document.getElementById('user-export-modal');
    const importModal = document.getElementById('user-import-modal');
    if (e.key === 'Escape' && exportModal && !exportModal.classList.contains('hidden')) {
      closeUserExportModal();
    }
    if (e.key === 'Escape' && importModal && !importModal.classList.contains('hidden')) {
      closeUserImportModal();
    }
  });
}

let userImportBound = false;

function showUserImportError(message) {
  const el = document.getElementById('user-import-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function resetUserImportForm() {
  showUserImportError('');
  const fileEl = document.getElementById('user-import-file');
  const textEl = document.getElementById('user-import-text');
  const pwdEl = document.getElementById('user-import-password');
  if (fileEl) fileEl.value = '';
  if (textEl) textEl.value = '';
  if (pwdEl) pwdEl.value = '';
}

function openUserImportModal() {
  const modal = document.getElementById('user-import-modal');
  if (!modal) return;
  resetUserImportForm();
  modal.classList.remove('hidden');
  document.getElementById('user-import-file')?.focus();
}

function closeUserImportModal() {
  document.getElementById('user-import-modal')?.classList.add('hidden');
  resetUserImportForm();
}

function parseUserImportConfig() {
  const text = document.getElementById('user-import-text')?.value?.trim() || '';
  if (!text) {
    return { error: '请上传配置文件、粘贴 JSON 或从剪贴板粘贴' };
  }
  try {
    const config = JSON.parse(text);
    if (!config || typeof config !== 'object') {
      return { error: 'JSON 格式无效' };
    }
    return { config };
  } catch {
    return { error: 'JSON 格式无效' };
  }
}

async function pasteUserImportFromClipboard() {
  showUserImportError('');
  try {
    const text = await navigator.clipboard.readText();
    const trimmed = text.trim();
    if (!trimmed) {
      showUserImportError('剪贴板为空');
      return;
    }
    const textEl = document.getElementById('user-import-text');
    if (textEl) textEl.value = trimmed;
  } catch {
    showUserImportError('无法读取剪贴板，请手动粘贴');
  }
}

async function performUserImport() {
  showUserImportError('');
  const password = document.getElementById('user-import-password')?.value ?? '';
  if (!password) {
    showUserImportError('请输入配置密码');
    return;
  }

  const parsed = parseUserImportConfig();
  if (parsed.error) {
    showUserImportError(parsed.error);
    return;
  }

  if (!(await showConfirm('确定将配置合并到当前账号？\n同 ID 的项目与全局数据会被覆盖。'))) {
    return;
  }

  try {
    await api('/users/import-current', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: parsed.config, password }),
    });
    closeUserImportModal();
    if (typeof closeSettingsModal === 'function') closeSettingsModal();
    await showAlert('配置已导入，页面将刷新以加载最新数据。');
    if (typeof enterUserSession === 'function') {
      await enterUserSession();
    } else {
      location.reload();
    }
  } catch (err) {
    showUserImportError(err.message || '导入失败');
  }
}

function bindUserImportModal() {
  if (userImportBound) return;
  userImportBound = true;

  document.querySelectorAll('[data-close-user-import]').forEach((el) => {
    el.addEventListener('click', closeUserImportModal);
  });

  document.getElementById('user-import-open-btn')?.addEventListener('click', openUserImportModal);
  document.getElementById('user-import-paste-btn')?.addEventListener('click', pasteUserImportFromClipboard);

  document.getElementById('user-import-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    showUserImportError('');
    try {
      const text = await file.text();
      const textEl = document.getElementById('user-import-text');
      if (textEl) textEl.value = text.trim();
    } catch (err) {
      showUserImportError(`读取文件失败: ${err.message}`);
    }
  });

  document.getElementById('user-import-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    performUserImport();
  });
}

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
  if (typeof setActiveUserName === 'function') setActiveUserName(name);
  if (typeof renderChatGptMessages === 'function') renderChatGptMessages();
  if (typeof renderCursorChatMessages === 'function') renderCursorChatMessages();
}

function showUserGate(defaultTab = 'create') {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.remove('hidden');
  if (app) app.classList.add('user-gate-hidden');
  if (gateIsLocalAccess && !gateUsers.length && defaultTab === 'login') {
    defaultTab = 'create';
  }
  switchGateTab(defaultTab);
}

function clearGateLoginPassword() {
  const pwd = document.getElementById('user-gate-login-password');
  if (pwd) pwd.value = '';
}

function getGateLoginNameValue() {
  const el = document.getElementById('user-gate-login-name');
  if (!el) return '';
  return (el.value || '').trim();
}

function pickLastGateUser(users) {
  const list = users || [];
  if (!list.length) return null;
  const lastId = typeof getLastLoggedInUserId === 'function' ? getLastLoggedInUserId() : '';
  if (lastId) {
    const hit = list.find((u) => u.id === lastId);
    if (hit) return hit;
  }
  return list[0];
}

function renderGateLoginNameField() {
  const wrap = document.getElementById('user-gate-login-name-wrap');
  if (!wrap) return;

  const lastUser = pickLastGateUser(gateUsers);

  if (gateIsLocalAccess) {
    if (!gateUsers.length) {
      wrap.innerHTML = '<select id="user-gate-login-name" class="input" disabled><option value="">暂无账号</option></select>';
      return;
    }
    wrap.innerHTML = `
      <select id="user-gate-login-name" class="input" autocomplete="username" required>
        ${gateUsers.map((u) => {
          const id = escapeAttr(u.id || '');
          const name = escapeHtml(u.name || '未命名');
          const selected = lastUser && u.id === lastUser.id ? ' selected' : '';
          return `<option value="${id}"${selected}>${name}</option>`;
        }).join('')}
      </select>
    `;
    return;
  }

  const deviceUsers = typeof getDeviceLoginUsers === 'function' ? getDeviceLoginUsers() : [];
  const deviceLast = pickLastGateUser(deviceUsers) || lastUser;
  const placeholder = typeof t === 'function' ? t('gate.loginNamePlaceholder') : '输入昵称';
  const datalist = deviceUsers.map((u) =>
    `<option value="${escapeAttr(u.name || '')}"></option>`,
  ).join('');

  wrap.innerHTML = `
    <input
      type="text"
      id="user-gate-login-name"
      class="input"
      maxlength="40"
      autocomplete="username"
      list="user-gate-login-name-list"
      placeholder="${escapeAttr(placeholder)}"
      value="${escapeAttr(deviceLast?.name || '')}"
      required
    >
    <datalist id="user-gate-login-name-list">${datalist}</datalist>
  `;
}

function fillGateLoginNameFromLastUser() {
  renderGateLoginNameField();
}

function resolveGateLoginUserId(nameInput) {
  const raw = (nameInput || '').trim();
  if (!raw) {
    return { error: typeof t === 'function' ? t('gate.loginNameRequired') : '请输入昵称' };
  }

  if (gateIsLocalAccess) {
    const byId = gateUsers.find((u) => u.id === raw);
    if (byId) return { userId: byId.id };
    return { error: typeof t === 'function' ? t('gate.loginNameNotFound') : '账号不存在' };
  }

  const deviceUsers = typeof getDeviceLoginUsers === 'function' ? getDeviceLoginUsers() : [];
  const byDevice = deviceUsers.filter((u) => u.name.toLowerCase() === raw.toLowerCase());
  if (byDevice.length === 1) return { userId: byDevice[0].id, userName: raw };

  const byName = gateUsers.filter((u) => u.name.toLowerCase() === raw.toLowerCase());
  if (byName.length === 1) return { userId: byName[0].id, userName: raw };
  if (byName.length > 1) {
    return { error: typeof t === 'function' ? t('gate.loginNameAmbiguous') : '存在多个同名账号' };
  }

  return { userName: raw };
}

function updateGateForUserList(users, isLocal = true) {
  gateIsLocalAccess = isLocal !== false;
  gateUsers = users || [];
  const hasUsers = gateIsLocalAccess ? gateUsers.length > 0 : true;
  const loginTab = document.getElementById('user-gate-tab-login');
  if (loginTab) {
    loginTab.classList.toggle('hidden', gateIsLocalAccess && !hasUsers);
  }

  if (hasUsers) {
    fillGateLoginNameFromLastUser();
    clearGateLoginPassword();
  }

  const activeTab = document.querySelector('.user-gate-tab.active:not(.hidden)');
  if (gateIsLocalAccess && !hasUsers && activeTab?.dataset.gateTab === 'login') {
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
  await enterUserSession(user);
}

function switchGateTab(tab) {
  if (tab === 'login' && gateIsLocalAccess && !gateUsers.length) {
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
  if (tab === 'login') {
    fillGateLoginNameFromLastUser();
    clearGateLoginPassword();
  }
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

function renderGateLoginSelect(users, isLocal = true) {
  updateGateForUserList(users, isLocal);
}

async function enterUserSession(userHint) {
  hideUserGate();
  hideSetPasswordGate();
  setSidebarUserName(null);
  if (typeof loadUiState === 'function') await loadUiState();
  if (typeof applyUserLocale === 'function') {
    await applyUserLocale(userHint);
  } else if (typeof syncLocaleFromUiState === 'function') {
    syncLocaleFromUiState();
  }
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
  if (typeof resetVaultUnlockFailCount === 'function') resetVaultUnlockFailCount();
  const user = res?.user || res;
  if (user?.id) {
    if (typeof setActiveUserId === 'function') setActiveUserId(user.id);
    if (typeof setLastLoggedInUserId === 'function') setLastLoggedInUserId(user.id);
    if (typeof recordDeviceLoginUser === 'function') recordDeviceLoginUser(user);
  }
  if (user?.name && typeof setActiveUserName === 'function') setActiveUserName(user.name);
  return user;
}

async function initUserGate() {
  bindUserGateEvents();

  const token = getSessionToken();
  if (token) {
    try {
      const user = await api('/users/me');
      if (user?.id && typeof setActiveUserId === 'function') setActiveUserId(user.id);
      if (user?.name && typeof setActiveUserName === 'function') setActiveUserName(user.name);
      if (!user.has_password) {
        hideUserGate();
        showSetPasswordGate(user);
        return;
      }
      await enterUserSession(user);
      return;
    } catch {
      setSessionToken(null);
    }
  }

  try {
    let health = null;
    try {
      const res = await fetch(`${API}/health`);
      if (res.ok) health = await res.json();
    } catch {
      /* ignore */
    }

    gateIsLocalAccess = typeof isLocalGateAccess === 'function'
      ? isLocalGateAccess(health)
      : true;

    let users = [];
    if (gateIsLocalAccess) {
      const data = await api('/users');
      users = data.users || [];
    } else {
      users = typeof getDeviceLoginUsers === 'function' ? getDeviceLoginUsers() : [];
    }

    updateGateForUserList(users, gateIsLocalAccess);
    const defaultTab = (gateIsLocalAccess && !users.length) ? 'create' : 'login';
    if (typeof initGateLocaleFromServer === 'function') {
      await initGateLocaleFromServer();
    }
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
    const nameInput = getGateLoginNameValue();
    const password = document.getElementById('user-gate-login-password').value;
    showGateError('user-gate-login-error', '');

    const resolved = resolveGateLoginUserId(nameInput);
    if (resolved.error) {
      showGateError('user-gate-login-error', resolved.error);
      return;
    }

    const loginBody = {
      password,
      revoke_token: getSessionToken(),
      revoke_other_sessions: document.getElementById('user-gate-login-revoke-others')?.checked || false,
    };
    if (gateIsLocalAccess && resolved.userId) {
      loginBody.user_id = resolved.userId;
    } else if (resolved.userId) {
      loginBody.user_id = resolved.userId;
    } else {
      loginBody.user_name = resolved.userName || nameInput;
    }

    try {
      const res = await api('/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginBody),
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
  const password = await showPrompt(message, '', {
    title: '账号密码',
    message,
    inputType: 'password',
    required: true,
  });
  if (password === null) return null;
  return password;
}

function bindUsersPageEvents() {
  if (usersPageBound) return;
  usersPageBound = true;

  bindUserExportModal();
  bindUserImportModal();

  document.getElementById('sidebar-user-btn')?.addEventListener('click', () => {
    if (typeof openSettingsModal === 'function') openSettingsModal('account');
  });

  document.getElementById('user-logout-btn').addEventListener('click', logoutCurrentUser);

  document.getElementById('user-settings-name-form').addEventListener('submit', saveUserSettingsName);
  document.getElementById('user-settings-password-form').addEventListener('submit', saveUserSettingsPassword);
  document.getElementById('user-revoke-sessions-btn')?.addEventListener('click', revokeOtherUserSessions);
}

function formatSessionTime(iso) {
  if (!iso) return '—';
  return typeof formatDate === 'function' ? formatDate(iso) : iso;
}

function renderUserSwitchList(data, currentUserId) {
  const listEl = document.getElementById('user-switch-list');
  if (!listEl) return;
  const users = (data?.users || []).filter((u) => u.id !== currentUserId);
  if (!users.length) {
    listEl.innerHTML = '<p class="form-hint">暂无其他账号可切换。</p>';
    return;
  }
  listEl.innerHTML = users.map((user) => `
    <div class="user-switch-row">
      <span class="user-switch-name">${escapeHtml(user.name || user.id)}</span>
      <button type="button" class="btn btn-sm" data-switch-user-id="${escapeAttr(user.id)}" data-switch-user-name="${escapeAttr(user.name || '')}">切换</button>
    </div>
  `).join('');
  listEl.querySelectorAll('[data-switch-user-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchToUser(btn.dataset.switchUserId, btn.dataset.switchUserName || '账号');
    });
  });
}

function renderUserSessionsList(sessions) {
  const listEl = document.getElementById('user-sessions-list');
  if (!listEl) return;
  const rows = Array.isArray(sessions) ? sessions : [];
  if (!rows.length) {
    listEl.innerHTML = '<p class="form-hint">当前无有效登录会话。</p>';
    return;
  }
  listEl.innerHTML = rows.map((sess) => `
    <div class="user-session-row${sess.current ? ' is-current' : ''}">
      <div class="user-session-main">
        <strong>${sess.current ? '当前设备' : '其他设备'}</strong>
        <span class="user-session-meta">最近活跃 ${formatSessionTime(sess.last_seen_at)}</span>
      </div>
      <code class="user-session-id">${escapeHtml(sess.id || '—')}</code>
    </div>
  `).join('');
}

async function loadUserSessionsPanel() {
  const listEl = document.getElementById('user-sessions-list');
  if (listEl) listEl.innerHTML = '<p class="form-hint">加载中…</p>';
  try {
    const data = await api('/users/me/sessions');
    renderUserSessionsList(data.sessions);
  } catch (err) {
    if (listEl) listEl.innerHTML = `<p class="form-hint">加载失败: ${escapeHtml(err.message)}</p>`;
  }
}

async function revokeOtherUserSessions() {
  if (!(await showConfirm('确定注销该账号在其他设备上的登录？', { danger: true }))) return;
  try {
    const result = await api('/users/me/sessions/revoke-others', { method: 'POST' });
    await loadUserSessionsPanel();
    await showAlert(result.removed ? `已注销 ${result.removed} 个其他登录` : '没有其他登录需要注销');
  } catch (err) {
    await showAlert(`操作失败: ${err.message}`);
  }
}

async function switchToUser(userId, userName) {
  const password = await promptUserPassword(`切换到「${userName}」请输入密码`);
  if (password === null) return;
  try {
    const res = await api(`/users/active/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    applyAuthResponse(res);
    if (typeof closeSettingsModal === 'function') closeSettingsModal();
    await afterAuth(res);
  } catch (err) {
    await showAlert(`切换失败: ${err.message}`);
  }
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

    try {
      const usersData = await api('/users');
      renderUserSwitchList(usersData, user.id);
    } catch {
      renderUserSwitchList({ users: [] }, user.id);
    }
    await loadUserSessionsPanel();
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
    await showAlert('登录密码已更新，请使用新密码重新登录');
    await api('/users/logout', { method: 'POST' });
    setSessionToken(null);
    location.reload();
  } catch (err) {
    showFieldMsg('user-settings-pwd-msg', err.message);
  }
}

async function logoutCurrentUser() {
  const needConfirm = typeof shouldConfirmExit === 'function' ? shouldConfirmExit() : true;
  if (needConfirm && !(await showConfirm('退出登录？下次需输入密码登录。'))) return;
  try {
    await api('/users/logout', { method: 'POST' });
    setSessionToken(null);
    location.reload();
  } catch (err) {
    await showAlert(err.message);
  }
}

bindUsersPageEvents();
initUserGate();

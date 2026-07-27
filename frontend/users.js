// --- 本地账户（每账户独立全局配置与项目） ---

const MIN_USER_PASSWORD_LEN = 6;

let usersPageBound = false;
let gateBound = false;
let setPasswordBound = false;
let gateUsers = [];
let gateIsLocalAccess = true;
let pendingPasswordUserId = null;

let pendingOnlineRegister = null;

let onlineVerifyBound = false;
/** @type {{ mode: 'register', name: string, email: string, password: string } | null} */
let onlineVerifyContext = null;

let gateCentralReachable = null;
let userGateInitialized = false;
const GATE_CREATE_HINT_DEFAULT = '注册需绑定邮箱，昵称在全平台唯一；发送验证码后请在弹窗中填写 6 位验证码完成注册。';

const SIDEBAR_USER_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 1.5c-2.67 0-8 1.34-8 4v1.5h16V13.5c0-2.66-5.33-4-8-4z"/></svg>';

let avatarBlobCache = new Map();

function setSidebarUserName(name) {
  const labels = [
    document.getElementById('sidebar-user-name'),
    document.getElementById('title-user-name'),
  ];
  labels.forEach((label) => {
    if (label) label.textContent = name || '—';
  });
  const title = name ? t('sidebar.userTitle', { name }) : t('sidebar.openSettings');
  ['sidebar-user-btn', 'title-user-btn'].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });
  if (typeof setActiveUserName === 'function') setActiveUserName(name);
  if (typeof renderChatGptMessages === 'function') renderChatGptMessages();
  if (typeof renderCursorChatMessages === 'function') renderCursorChatMessages();
}

function getAvatarAuthHeaders() {
  const headers = {};
  const token = getSessionToken();
  if (token) headers['X-DevTool-Session'] = token;
  const lanToken = typeof getLanToken === 'function' ? getLanToken() : '';
  if (lanToken) headers['X-DevTool-Lan-Token'] = lanToken;
  return headers;
}

function revokeAvatarBlob(userId) {
  if (!userId) return;
  const cached = avatarBlobCache.get(userId);
  if (cached) URL.revokeObjectURL(cached);
  avatarBlobCache.delete(userId);
}

async function loadAvatarIntoImg(imgEl, userId, force = false) {
  if (!imgEl || !userId) return false;

  if (!force && avatarBlobCache.has(userId)) {
    const cached = avatarBlobCache.get(userId);
    if (cached) {
      imgEl.src = cached;
      imgEl.classList.remove('hidden');
      return true;
    }
    const iconWrap = imgEl.closest('.user-avatar-host');
    if (iconWrap) iconWrap.innerHTML = SIDEBAR_USER_ICON_SVG;
    return false;
  }

  try {
    const res = await fetch(`${API}/users/${encodeURIComponent(userId)}/avatar?t=${Date.now()}`, {
      headers: getAvatarAuthHeaders(),
    });
    if (!res.ok) throw new Error('avatar load failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (avatarBlobCache.has(userId)) {
      URL.revokeObjectURL(avatarBlobCache.get(userId));
    }
    avatarBlobCache.set(userId, url);
    imgEl.src = url;
    imgEl.classList.remove('hidden');
    return true;
  } catch {
    avatarBlobCache.set(userId, null);
    const iconWrap = imgEl.closest('.user-avatar-host');
    if (iconWrap) iconWrap.innerHTML = SIDEBAR_USER_ICON_SVG;
    return false;
  }
}

function updateSidebarUserIcon(userId, hasAvatar) {
  document.querySelectorAll('.user-avatar-host').forEach((iconWrap) => {
    if (hasAvatar && userId) {
      iconWrap.innerHTML = `<img alt="" class="sidebar-user-avatar-img" data-user-avatar-id="${escapeAttr(userId)}">`;
      const img = iconWrap.querySelector('img');
      if (img) loadAvatarIntoImg(img, userId, true);
    } else {
      iconWrap.innerHTML = SIDEBAR_USER_ICON_SVG;
    }
  });
}

function showUserGate(_defaultTab = 'login') {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.remove('hidden');
  if (app) app.classList.add('user-gate-hidden');
}

function stopGateCentralStatusPolling() {
  // 已不再轮询中心服状态，保留函数供 hideUserGate 等调用
}

function startGateCentralStatusPolling() {
  // 已废弃：门控页仅在打开时检测一次中心服
}

function gateCentralLogTime() {
  try {
    return new Date().toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '';
  }
}

function renderGateCentralLog(kind, message) {
  const logEl = document.getElementById('user-gate-central-log');
  if (!logEl) return;
  logEl.className = `user-gate-central-log user-gate-central-log-${kind}`;
  const time = gateCentralLogTime();
  const esc = typeof escapeHtml === 'function' ? escapeHtml : (s) => String(s);
  const timeHtml = time ? `<span class="user-gate-central-log-time">[${esc(time)}]</span> ` : '';
  logEl.innerHTML = `${timeHtml}${esc(message)}`;
}

function updateGateCentralUi(status) {
  const reachable = !!status?.reachable;
  gateCentralReachable = reachable;

  if (reachable) {
    const msg = typeof t === 'function'
      ? t('gate.centralOnline', '中心服务器已连接，可登录或注册新账户。')
      : '中心服务器已连接，可登录或注册新账户。';
    renderGateCentralLog('ok', msg);
  } else {
    const msg = typeof t === 'function'
      ? t('gate.centralOffline', '无法连接中心服务器：可登录已有账户；注册新账户需中心在线。')
      : '无法连接中心服务器：可登录已有账户；注册新账户需中心在线。';
    renderGateCentralLog('warn', msg);
  }

  const fieldset = document.getElementById('user-gate-create-fieldset');
  if (fieldset) fieldset.disabled = !reachable;

  const hint = document.getElementById('user-gate-create-hint');
  if (hint) {
    if (!reachable) {
      hint.textContent = typeof t === 'function'
        ? t('gate.registerOfflineHint', '中心服务器离线，暂无法注册。请启动中心服务器后重试，或使用已有账户登录。')
        : '中心服务器离线，暂无法注册。请启动中心服务器后重试，或使用已有账户登录。';
    } else {
      hint.textContent = typeof t === 'function'
        ? t('gate.registerOnlineHint', GATE_CREATE_HINT_DEFAULT)
        : GATE_CREATE_HINT_DEFAULT;
    }
  }
}

async function refreshGateCentralStatus() {
  // Center server removed — Velis entitlement only.
  gateCentralReachable = false;
  return { reachable: false };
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
  const placeholder = typeof t === 'function' ? t('gate.loginNamePlaceholder') : '输入昵称';
  const datalist = gateUsers.map((u) =>
    `<option value="${escapeAttr(u.name || '')}"></option>`,
  ).join('');

  if (gateIsLocalAccess) {
    wrap.innerHTML = `
      <input
        type="text"
        id="user-gate-login-name"
        class="input"
        maxlength="40"
        autocomplete="username"
        list="user-gate-login-name-list"
        placeholder="${escapeAttr(placeholder)}"
        value="${escapeAttr(lastUser?.name || '')}"
        required
      >
      <datalist id="user-gate-login-name-list">${datalist}</datalist>
    `;
    return;
  }

  const deviceUsers = typeof getDeviceLoginUsers === 'function' ? getDeviceLoginUsers() : [];
  const deviceLast = pickLastGateUser(deviceUsers) || lastUser;
  const deviceDatalist = deviceUsers.map((u) =>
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
    <datalist id="user-gate-login-name-list">${deviceDatalist}</datalist>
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
    const byName = gateUsers.filter((u) => (u.name || '') === raw);
    if (byName.length === 1) return { userId: byName[0].id };
    if (byName.length > 1) {
      return { error: typeof t === 'function' ? t('gate.loginNameAmbiguous') : '存在多个同名账号' };
    }
    return { userName: raw };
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
  const loginTab = document.getElementById('user-gate-tab-login');
  if (loginTab) {
    loginTab.classList.remove('hidden');
  }
  fillGateLoginNameFromLastUser();
  clearGateLoginPassword();
}

function hideUserGate() {
  stopGateCentralStatusPolling();
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.add('hidden');
  if (app) app.classList.remove('user-gate-hidden');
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
  // Steam / Velis：不强制设密门控
  if (res?.steam || res?.user?.account_type === 'steam' || res?.user?.is_steam) {
    await enterUserSession(res?.user || res);
    return;
  }
  const user = res?.user;
  if (res?.must_set_password || (user && !user.has_password)) {
    showSetPasswordGate(user);
    return;
  }
  await enterUserSession(user);
}

function switchGateTab(_tab) {
  // Login/register tabs removed.
}

function resetOnlineRegisterFlow() {
  pendingOnlineRegister = null;
  onlineVerifyContext = null;
  closeOnlineVerifyModal();
  showGateError('user-gate-create-error', '');
}

function showOnlineVerifyError(message) {
  const el = document.getElementById('online-verify-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function openOnlineVerifyModal(ctx, { devCode = '', emailSent = false } = {}) {
  onlineVerifyContext = ctx;
  const modal = document.getElementById('online-verify-modal');
  const desc = document.getElementById('online-verify-desc');
  const devHint = document.getElementById('online-verify-dev-hint');
  const codeEl = document.getElementById('online-verify-code');
  if (desc) {
    if (emailSent) {
      desc.textContent = ctx.email
        ? `验证码已发送至 ${ctx.email}，请填写 6 位数字验证码。`
        : '请填写 6 位数字验证码。';
    } else if (devCode) {
      desc.textContent = '中心服务器未配置邮件服务，请使用下方验证码完成注册（生产环境请在管理后台配置 SMTP）。';
    } else {
      desc.textContent = '未能发送验证码邮件。请在中心服务器管理后台配置 SMTP，或查看服务器控制台。';
    }
  }
  if (devHint) {
    if (devCode) {
      devHint.textContent = emailSent
        ? `开发模式验证码：${devCode}`
        : `验证码：${devCode}`;
      devHint.classList.remove('hidden');
    } else {
      devHint.textContent = '';
      devHint.classList.add('hidden');
    }
  }
  if (codeEl) {
    codeEl.value = '';
  }
  showOnlineVerifyError('');
  modal?.classList.remove('hidden');
  codeEl?.focus();
}

function closeOnlineVerifyModal() {
  document.getElementById('online-verify-modal')?.classList.add('hidden');
  showOnlineVerifyError('');
  const codeEl = document.getElementById('online-verify-code');
  if (codeEl) codeEl.value = '';
}

async function checkOnlineNicknameAvailable(name) {
  await api(`/central/nickname/check?name=${encodeURIComponent(name)}`);
}

async function checkOnlineEmailAvailable(email) {
  await api(`/central/email/check?email=${encodeURIComponent(email)}`);
}

async function sendOnlineRegisterCode(name, email, password) {
  await checkOnlineNicknameAvailable(name);
  await checkOnlineEmailAvailable(email);
  const res = await api('/central/register/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  pendingOnlineRegister = { name, email, password };
  openOnlineVerifyModal(
    { mode: 'register', name, email, password },
    { devCode: res?.dev_code || '', emailSent: !!res?.email_sent },
  );
}

async function confirmOnlineVerifyCode() {
  const code = document.getElementById('online-verify-code')?.value?.trim() || '';
  if (!/^\d{6}$/.test(code)) {
    showOnlineVerifyError('请输入 6 位数字验证码');
    return;
  }
  const ctx = onlineVerifyContext;
  if (!ctx) {
    showOnlineVerifyError('验证会话已失效，请重新发送验证码');
    return;
  }

  try {
    const res = await api('/central/register/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: ctx.name,
        email: ctx.email,
        password: ctx.password,
        code,
      }),
    });
    closeOnlineVerifyModal();
    pendingOnlineRegister = null;
    onlineVerifyContext = null;
    applyAuthResponse(res);
    await afterAuth(res);
  } catch (err) {
    showOnlineVerifyError(err.message);
  }
}

function bindOnlineVerifyModal() {
  if (onlineVerifyBound) return;
  onlineVerifyBound = true;

  document.querySelectorAll('[data-close-online-verify]').forEach((el) => {
    el.addEventListener('click', () => {
      closeOnlineVerifyModal();
      onlineVerifyContext = null;
    });
  });

  document.getElementById('online-verify-confirm-btn')?.addEventListener('click', confirmOnlineVerifyCode);

  document.getElementById('online-verify-code')?.addEventListener('input', (e) => {
    const el = e.target;
    el.value = el.value.replace(/\D/g, '').slice(0, 6);
  });

  document.getElementById('online-verify-code')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmOnlineVerifyCode();
    }
  });

  document.addEventListener('keydown', (e) => {
    const modal = document.getElementById('online-verify-modal');
    if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeOnlineVerifyModal();
      onlineVerifyContext = null;
    }
  });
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
  const hintName = userHint?.name || (typeof getActiveUserName === 'function' ? getActiveUserName() : '');
  setSidebarUserName(hintName || null);
  if (typeof loadUiState === 'function') await loadUiState();
  if (typeof applyUserLocale === 'function') {
    await applyUserLocale(userHint);
  } else if (typeof syncLocaleFromUiState === 'function') {
    syncLocaleFromUiState();
  }
  if (typeof reconcileBackgroundSettings === 'function') {
    try {
      await reconcileBackgroundSettings();
    } catch (e) {
      console.warn('校验背景设置失败:', e);
    }
  }
  if (typeof applyPreferences === 'function') {
    try {
      applyPreferences();
    } catch (e) {
      console.error('应用偏好设置失败:', e);
    }
  }
  if (typeof applySidebarFromUiState === 'function') applySidebarFromUiState();
  if (typeof loadProjects === 'function') await loadProjects();
  if (typeof restoreActivePage === 'function') await restoreActivePage();
  if (typeof loadSidebarUser === 'function') await loadSidebarUser();
  if (typeof checkHealth === 'function') checkHealth();
  if (typeof refreshVaultStatus === 'function') refreshVaultStatus();
  if (typeof loadFeedbackStatus === 'function') loadFeedbackStatus();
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
  if (userGateInitialized) return;
  userGateInitialized = true;

  // Steam / Velis 单用户：校验鉴权文件后自动建会话，无登录页。
  showUserGate();
  const logEl = document.getElementById('user-gate-central-log');
  if (logEl) {
    logEl.className = 'user-gate-central-log user-gate-central-log-pending';
    logEl.textContent = typeof t === 'function'
      ? t('gate.steamBooting', '正在验证 Velis 授权并建立会话…')
      : '正在验证 Velis 授权并建立会话…';
  }
  try {
    const res = await api('/steam/session', { method: 'POST' });
    applyAuthResponse(res);
    await enterUserSession(res?.user || res);
  } catch (e) {
    console.error('Steam 会话初始化失败:', e);
    if (logEl) {
      logEl.className = 'user-gate-central-log user-gate-central-log-warn';
      logEl.textContent = e?.message
        || (typeof t === 'function'
          ? t('gate.steamBootFailed', '未找到 Velis 授权，请先在 Velis 中启用 DevTool DLC 并启动。')
          : '未找到 Velis 授权，请先在 Velis 中启用 DevTool DLC 并启动。');
    }
  }
}

function bindUserGateEvents() {
  // Login/register UI removed — Steam entitlement only.
}

async function loadSidebarUser() {
  try {
    const user = await api('/users/me');
    setSidebarUserName(user.name);
    updateSidebarUserIcon(user.id, user.has_avatar);
    if (user?.id && typeof setActiveUserId === 'function') setActiveUserId(user.id);
  } catch {
    setSidebarUserName('—');
    updateSidebarUserIcon(null, false);
  }
}

function bindUsersPageEvents() {
  if (usersPageBound) return;
  usersPageBound = true;

  document.getElementById('sidebar-user-btn')?.addEventListener('click', () => {
    if (typeof openSettingsModal === 'function') openSettingsModal();
  });
  document.getElementById('title-user-btn')?.addEventListener('click', () => {
    if (typeof openSettingsModal === 'function') openSettingsModal();
  });
}

bindUsersPageEvents();

if (typeof initUserGate === 'function') initUserGate();

// --- 本地账户（每账户独立全局配置与项目） ---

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
let userDeleteBound = false;
let userDeleteVaultInitialized = false;
let userDeleteGalleryInitialized = false;

let pendingOnlineRegister = null;

let onlineVerifyBound = false;
/** @type {{ mode: 'register', name: string, email: string, password: string } | null} */
let onlineVerifyContext = null;

let gateCentralReachable = null;
let userGateInitialized = false;
const GATE_CREATE_HINT_DEFAULT = '注册需绑定邮箱，昵称在全平台唯一；发送验证码后请在弹窗中填写 6 位验证码完成注册。';

const AVATAR_CROP_SIZE = 280;
const AVATAR_OUTPUT_SIZE = 256;
const AVATAR_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const SIDEBAR_USER_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 1.5c-2.67 0-8 1.34-8 4v1.5h16V13.5c0-2.66-5.33-4-8-4z"/></svg>';

let avatarBlobCache = new Map();
let avatarCropBound = false;
let avatarCropState = null;
let avatarCropDragging = false;
let avatarCropDragLastX = 0;
let avatarCropDragLastY = 0;
let avatarCropFileUrl = null;

function st(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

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

function showAvatarImgFallback(imgEl, fallbackEl) {
  if (imgEl) {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
  }
  if (fallbackEl) fallbackEl.classList.remove('hidden');
}

async function loadAvatarIntoImg(imgEl, userId, force = false) {
  if (!imgEl || !userId) return false;
  const fallbackEl = imgEl.closest('.user-avatar-preview-wrap')
    ? document.getElementById('user-settings-avatar-fallback')
    : null;

  if (!force && avatarBlobCache.has(userId)) {
    const cached = avatarBlobCache.get(userId);
    if (cached) {
      imgEl.src = cached;
      imgEl.classList.remove('hidden');
      if (fallbackEl) fallbackEl.classList.add('hidden');
      return true;
    }
    showAvatarImgFallback(imgEl, fallbackEl);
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
    if (fallbackEl) fallbackEl.classList.add('hidden');
    return true;
  } catch {
    avatarBlobCache.set(userId, null);
    const isSettings = imgEl.closest('.user-avatar-preview-wrap');
    if (isSettings) {
      showAvatarImgFallback(imgEl, fallbackEl);
    } else {
      const iconWrap = imgEl.closest('.sidebar-user-icon');
      if (iconWrap) iconWrap.innerHTML = SIDEBAR_USER_ICON_SVG;
    }
    return false;
  }
}

function updateSidebarUserIcon(userId, hasAvatar) {
  const iconWrap = document.querySelector('.sidebar-user-icon');
  if (!iconWrap) return;
  if (hasAvatar && userId) {
    iconWrap.innerHTML = `<img alt="" class="sidebar-user-avatar-img" data-user-avatar-id="${escapeAttr(userId)}">`;
    const img = iconWrap.querySelector('img');
    if (img) loadAvatarIntoImg(img, userId, true);
  } else {
    iconWrap.innerHTML = SIDEBAR_USER_ICON_SVG;
  }
}

function updateSettingsAvatarPreview(userId, hasAvatar) {
  const imgEl = document.getElementById('user-settings-avatar-img');
  const fallbackEl = document.getElementById('user-settings-avatar-fallback');
  const removeBtn = document.getElementById('user-avatar-remove-btn');
  if (!hasAvatar || !userId) {
    showAvatarImgFallback(imgEl, fallbackEl);
    if (removeBtn) removeBtn.classList.add('hidden');
    return;
  }
  if (removeBtn) removeBtn.classList.remove('hidden');
  if (imgEl) loadAvatarIntoImg(imgEl, userId, true);
}

function showAvatarCropError(message) {
  const el = document.getElementById('avatar-crop-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    el.classList.remove('error');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
  el.classList.add('error');
}

function constrainAvatarCropOffset() {
  if (!avatarCropState?.img) return;
  const img = avatarCropState.img;
  const s = avatarCropState.baseScale * avatarCropState.scale;
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  const minOx = (AVATAR_CROP_SIZE - dw) / 2;
  const maxOx = -minOx;
  const minOy = (AVATAR_CROP_SIZE - dh) / 2;
  const maxOy = -minOy;
  avatarCropState.offsetX = Math.min(maxOx, Math.max(minOx, avatarCropState.offsetX));
  avatarCropState.offsetY = Math.min(maxOy, Math.max(minOy, avatarCropState.offsetY));
}

function renderAvatarCropCanvas() {
  const canvas = document.getElementById('avatar-crop-canvas');
  if (!canvas || !avatarCropState?.img) return;
  const ctx = canvas.getContext('2d');
  const img = avatarCropState.img;
  const s = avatarCropState.baseScale * avatarCropState.scale;
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  const cx = (AVATAR_CROP_SIZE - dw) / 2 + avatarCropState.offsetX;
  const cy = (AVATAR_CROP_SIZE - dh) / 2 + avatarCropState.offsetY;
  ctx.clearRect(0, 0, AVATAR_CROP_SIZE, AVATAR_CROP_SIZE);
  ctx.drawImage(img, cx, cy, dw, dh);
}

function exportCroppedAvatarBlob() {
  if (!avatarCropState?.img) return null;
  const img = avatarCropState.img;
  const s = avatarCropState.baseScale * avatarCropState.scale;
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  const cx = (AVATAR_CROP_SIZE - dw) / 2 + avatarCropState.offsetX;
  const cy = (AVATAR_CROP_SIZE - dh) / 2 + avatarCropState.offsetY;
  const srcX = -cx / s;
  const srcY = -cy / s;
  const srcW = AVATAR_CROP_SIZE / s;
  const srcH = AVATAR_CROP_SIZE / s;

  const out = document.createElement('canvas');
  out.width = AVATAR_OUTPUT_SIZE;
  out.height = AVATAR_OUTPUT_SIZE;
  const ctx = out.getContext('2d');
  ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);

  return new Promise((resolve) => {
    out.toBlob((blob) => resolve(blob), 'image/png');
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function closeAvatarCropModal() {
  const modal = document.getElementById('avatar-crop-modal');
  if (modal) modal.classList.add('hidden');
  showAvatarCropError('');
  avatarCropDragging = false;
  if (avatarCropFileUrl) {
    URL.revokeObjectURL(avatarCropFileUrl);
    avatarCropFileUrl = null;
  }
  avatarCropState = null;
  const canvas = document.getElementById('avatar-crop-canvas');
  if (canvas) {
    canvas.classList.remove('is-dragging');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, AVATAR_CROP_SIZE, AVATAR_CROP_SIZE);
  }
  const zoom = document.getElementById('avatar-crop-zoom');
  if (zoom) zoom.value = '1';
}

function openAvatarCropModal(file) {
  const modal = document.getElementById('avatar-crop-modal');
  if (!modal || !file) return;
  showAvatarCropError('');
  if (avatarCropFileUrl) {
    URL.revokeObjectURL(avatarCropFileUrl);
    avatarCropFileUrl = null;
  }

  const img = new Image();
  avatarCropFileUrl = URL.createObjectURL(file);
  img.onload = () => {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!iw || !ih) {
      showFieldMsg('user-settings-avatar-msg', st('settings.avatarInvalidFile', '请选择图片文件'));
      URL.revokeObjectURL(avatarCropFileUrl);
      avatarCropFileUrl = null;
      return;
    }
    avatarCropState = {
      img,
      baseScale: Math.max(AVATAR_CROP_SIZE / iw, AVATAR_CROP_SIZE / ih),
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    };
    const zoom = document.getElementById('avatar-crop-zoom');
    if (zoom) zoom.value = '1';
    renderAvatarCropCanvas();
    modal.classList.remove('hidden');
  };
  img.onerror = () => {
    showFieldMsg('user-settings-avatar-msg', st('settings.avatarInvalidFile', '请选择图片文件'));
    if (avatarCropFileUrl) {
      URL.revokeObjectURL(avatarCropFileUrl);
      avatarCropFileUrl = null;
    }
  };
  img.src = avatarCropFileUrl;
}

async function applyAvatarCrop() {
  const applyBtn = document.getElementById('avatar-crop-apply-btn');
  if (!avatarCropState?.img) return;
  if (applyBtn) applyBtn.disabled = true;
  showAvatarCropError('');
  try {
    const blob = await exportCroppedAvatarBlob();
    if (!blob) throw new Error(st('settings.avatarInvalidFile', '请选择图片文件'));
    const base64 = await blobToBase64(blob);
    const user = await api('/users/me/avatar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: base64 }),
    });
    closeAvatarCropModal();
    revokeAvatarBlob(user.id);
    updateSidebarUserIcon(user.id, true);
    updateSettingsAvatarPreview(user.id, true);
    showFieldMsg('user-settings-avatar-msg', st('settings.avatarSaved', '头像已更新'), 'success');
  } catch (err) {
    showAvatarCropError(err.message);
  } finally {
    if (applyBtn) applyBtn.disabled = false;
  }
}

async function removeUserAvatar() {
  const confirmed = await showConfirm(st('settings.avatarRemoveConfirm', '确定移除当前头像？'));
  if (!confirmed) return;
  try {
    const user = await api('/users/me/avatar', { method: 'DELETE' });
    revokeAvatarBlob(user.id);
    updateSidebarUserIcon(user.id, false);
    updateSettingsAvatarPreview(user.id, false);
    showFieldMsg('user-settings-avatar-msg', st('settings.avatarRemoved', '头像已移除'), 'success');
  } catch (err) {
    showFieldMsg('user-settings-avatar-msg', err.message);
  }
}

function bindAvatarCropModal() {
  if (avatarCropBound) return;
  avatarCropBound = true;

  document.querySelectorAll('[data-close-avatar-crop]').forEach((el) => {
    el.addEventListener('click', closeAvatarCropModal);
  });

  document.getElementById('avatar-crop-apply-btn')?.addEventListener('click', applyAvatarCrop);

  const zoom = document.getElementById('avatar-crop-zoom');
  if (zoom) {
    zoom.addEventListener('input', () => {
      if (!avatarCropState) return;
      avatarCropState.scale = Number(zoom.value) || 1;
      constrainAvatarCropOffset();
      renderAvatarCropCanvas();
    });
  }

  const canvas = document.getElementById('avatar-crop-canvas');
  if (canvas) {
    const onPointerDown = (e) => {
      if (!avatarCropState?.img) return;
      avatarCropDragging = true;
      avatarCropDragLastX = e.clientX;
      avatarCropDragLastY = e.clientY;
      canvas.classList.add('is-dragging');
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e) => {
      if (!avatarCropDragging || !avatarCropState) return;
      avatarCropState.offsetX += e.clientX - avatarCropDragLastX;
      avatarCropState.offsetY += e.clientY - avatarCropDragLastY;
      avatarCropDragLastX = e.clientX;
      avatarCropDragLastY = e.clientY;
      constrainAvatarCropOffset();
      renderAvatarCropCanvas();
    };
    const onPointerUp = (e) => {
      if (!avatarCropDragging) return;
      avatarCropDragging = false;
      canvas.classList.remove('is-dragging');
      if (canvas.releasePointerCapture) {
        try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      }
    };
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
  }
}

function bindAvatarUpload() {
  const fileInput = document.getElementById('user-avatar-file-input');
  const uploadBtn = document.getElementById('user-avatar-upload-btn');
  const removeBtn = document.getElementById('user-avatar-remove-btn');

  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showFieldMsg('user-settings-avatar-msg', st('settings.avatarInvalidFile', '请选择图片文件'));
        return;
      }
      if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
        showFieldMsg('user-settings-avatar-msg', st('settings.avatarFileTooLarge', '图片过大，请选择较小的文件'));
        return;
      }
      showFieldMsg('user-settings-avatar-msg', '');
      openAvatarCropModal(file);
    });
  }

  removeBtn?.addEventListener('click', removeUserAvatar);
  bindAvatarCropModal();
}

function showUserGate(defaultTab = 'login') {
  const gate = document.getElementById('user-gate');
  const app = document.querySelector('.app');
  if (gate) gate.classList.remove('hidden');
  if (app) app.classList.add('user-gate-hidden');
  switchGateTab(defaultTab);
  refreshGateCentralStatus();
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
  const logEl = document.getElementById('user-gate-central-log');
  if (logEl && gateCentralReachable === null) {
    renderGateCentralLog('pending', typeof t === 'function'
      ? t('gate.centralChecking', '正在检测中心服务器…')
      : '正在检测中心服务器…');
  }
  try {
    const status = await api('/central/status');
    updateGateCentralUi(status);
    return status;
  } catch (err) {
    updateGateCentralUi({ reachable: false });
    return { reachable: false };
  }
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
  if (tab === 'create') {
    resetOnlineRegisterFlow();
    refreshGateCentralStatus();
  }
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
  if (typeof refreshGalleryStatus === 'function') refreshGalleryStatus();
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

  bindUserGateEvents();
  bindOnlineVerifyModal();

  // 未验证前先显示门控，避免主界面短暂可操作
  showUserGate('login');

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
    if (typeof initGateLocaleFromServer === 'function') {
      await initGateLocaleFromServer();
    }
    showUserGate('login');
  } catch (e) {
    console.error('初始化账号门控失败:', e);
    showUserGate('login');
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
    if (gateCentralReachable === false) {
      showGateError('user-gate-create-error', typeof t === 'function'
        ? t('gate.registerRequiresCentral', '注册需要中心服务器在线，请先启动中心服务器。')
        : '注册需要中心服务器在线，请先启动中心服务器。');
      return;
    }
    const name = document.getElementById('user-gate-create-name').value.trim();
    const password = document.getElementById('user-gate-create-password').value;
    const confirm = document.getElementById('user-gate-create-confirm').value;
    if (!name) return;

    const email = document.getElementById('user-gate-create-email')?.value?.trim() || '';
    if (!email) {
      showGateError('user-gate-create-error', '请输入邮箱');
      return;
    }
    if (!validatePasswordPair(password, confirm, 'user-gate-create-error')) return;
    showGateError('user-gate-create-error', '');
    try {
      await sendOnlineRegisterCode(name, email, password);
    } catch (err) {
      showGateError('user-gate-create-error', err.message);
    }
  });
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

async function promptUserPassword(message = '请输入账户密码') {
  const password = await showPrompt(message, '', {
    title: '账户密码',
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
    if (typeof openSettingsModal === 'function') openSettingsModal();
  });

  document.getElementById('user-logout-btn').addEventListener('click', logoutCurrentUser);

  document.getElementById('user-settings-name-form').addEventListener('submit', saveUserSettingsName);
  document.getElementById('user-settings-password-form').addEventListener('submit', saveUserSettingsPassword);
  document.getElementById('user-revoke-sessions-btn')?.addEventListener('click', revokeOtherUserSessions);
  bindUserDeleteAccountModal();
  bindAvatarUpload();
  bindOnlineVerifyModal();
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
    listEl.innerHTML = '<p class="form-hint">暂无其他账户可切换。</p>';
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
      switchToUser(btn.dataset.switchUserId, btn.dataset.switchUserName || '账户');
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
  if (typeof openSettingsModal === 'function') openSettingsModal();
}

function closeUserSettingsModal() {
  if (typeof closeSettingsModal === 'function') closeSettingsModal();
}

function formatPresenceStatusLabel(status) {
  const key = String(status || '').toLowerCase();
  const map = {
    online: st('settings.presenceOnline', '在线'),
    offline: st('settings.presenceOffline', '离线'),
    frozen: st('settings.presenceFrozen', '冻结'),
  };
  return map[key] || status || '—';
}

async function loadUserSettingsData() {
  const idEl = document.getElementById('user-settings-id');
  const statusEl = document.getElementById('user-settings-status');
  const presenceEl = document.getElementById('user-settings-presence');
  const usageEl = document.getElementById('user-settings-usage');
  const emailEl = document.getElementById('user-settings-email');
  const createdEl = document.getElementById('user-settings-created');
  const nameInput = document.getElementById('user-settings-name');
  const pwdForm = document.getElementById('user-settings-password-form');

  showFieldMsg('user-settings-name-msg', '');
  showFieldMsg('user-settings-pwd-msg', '');
  showFieldMsg('user-settings-avatar-msg', '');
  if (pwdForm) pwdForm.reset();

  if (idEl) idEl.textContent = '加载中…';
  if (statusEl) statusEl.textContent = '—';
  if (presenceEl) presenceEl.textContent = '—';
  if (usageEl) usageEl.textContent = '—';
  if (emailEl) emailEl.textContent = '—';
  if (createdEl) createdEl.textContent = '—';

  try {
    const user = await api('/users/me');
    settingsUserId = user.id;
    if (nameInput) nameInput.value = user.name || '';

    if (idEl) idEl.textContent = user.id || '—';
    if (emailEl) emailEl.textContent = user.email_masked || '—';
    if (statusEl) {
      statusEl.textContent = user.has_password
        ? st('settings.accountStatusPasswordSet', '已设置登录密码')
        : st('settings.accountStatusNoPassword', '尚未设置登录密码');
    }

    if (user.is_online || user.central_linked) {
      try {
        const presence = await api('/central/presence/me');
        if (presenceEl) {
          presenceEl.textContent = formatPresenceStatusLabel(presence.presence_status);
        }
        if (usageEl) {
          usageEl.textContent = presence.usage_time_text || '0秒';
        }
        if (presence.presence_status === 'frozen' && statusEl) {
          statusEl.textContent = st('settings.accountFrozen', '账户已冻结，请联系管理员');
        }
      } catch {
        if (presenceEl) presenceEl.textContent = st('settings.presenceUnknown', '未知');
        if (usageEl) usageEl.textContent = '—';
      }
    } else {
      if (presenceEl) presenceEl.textContent = st('settings.presenceOffline', '离线');
      if (usageEl) usageEl.textContent = '—';
    }

    renderUserDeletionState(user);
    updateSettingsAvatarPreview(user.id, user.has_avatar);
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

function formatDeletionDate(iso) {
  if (!iso) return '—';
  return typeof formatDate === 'function' ? formatDate(iso) : iso;
}

function renderUserDeletionState(user) {
  const pendingEl = document.getElementById('user-deletion-pending');
  const pendingTextEl = document.getElementById('user-deletion-pending-text');
  const hintEl = document.getElementById('user-deletion-hint');
  const deleteBtn = document.getElementById('user-delete-account-btn');
  const pending = Boolean(user?.deletion_pending && user?.deletion_at);

  if (pendingEl) pendingEl.classList.toggle('hidden', !pending);
  if (deleteBtn) deleteBtn.classList.toggle('hidden', pending);
  if (hintEl) hintEl.classList.toggle('hidden', pending);

  if (pending && pendingTextEl) {
    const when = formatDeletionDate(user.deletion_at);
    pendingTextEl.textContent = st('settings.deletionPendingText', `账号将于 ${when} 彻底删除。在此之前您仍可正常使用，也可取消注销。`)
      .replace('{date}', when);
  }
}

function showUserDeleteError(message) {
  const el = document.getElementById('user-delete-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function syncUserDeletePasswordFields() {
  const vaultField = document.getElementById('user-delete-vault-field');
  const galleryField = document.getElementById('user-delete-gallery-field');
  const vaultInput = document.getElementById('user-delete-vault-password');
  const galleryInput = document.getElementById('user-delete-gallery-password');

  if (vaultField) vaultField.classList.toggle('hidden', !userDeleteVaultInitialized);
  if (galleryField) galleryField.classList.toggle('hidden', !userDeleteGalleryInitialized);
  if (vaultInput) {
    vaultInput.value = '';
    vaultInput.required = userDeleteVaultInitialized;
  }
  if (galleryInput) {
    galleryInput.value = '';
    galleryInput.required = userDeleteGalleryInitialized;
  }
}

async function prepareUserDeleteModal() {
  try {
    const status = await api('/vault/status');
    userDeleteVaultInitialized = Boolean(status?.initialized);
  } catch {
    userDeleteVaultInitialized = false;
  }
  try {
    const status = await api('/gallery/status');
    userDeleteGalleryInitialized = Boolean(status?.initialized);
  } catch {
    userDeleteGalleryInitialized = false;
  }
  syncUserDeletePasswordFields();
}

function resetUserDeleteModal() {
  showUserDeleteError('');
  document.getElementById('user-delete-form')?.reset();
  syncUserDeletePasswordFields();
}

async function openUserDeleteModal() {
  const modal = document.getElementById('user-delete-modal');
  if (!modal) return;
  resetUserDeleteModal();
  await prepareUserDeleteModal();
  modal.classList.remove('hidden');
  document.getElementById('user-delete-account-password')?.focus();
}

function closeUserDeleteModal() {
  document.getElementById('user-delete-modal')?.classList.add('hidden');
  resetUserDeleteModal();
}

async function submitUserDeleteAccount(e) {
  e.preventDefault();
  showUserDeleteError('');

  const password = document.getElementById('user-delete-account-password')?.value ?? '';
  const vaultPassword = document.getElementById('user-delete-vault-password')?.value ?? '';
  const galleryPassword = document.getElementById('user-delete-gallery-password')?.value ?? '';

  if (!password) {
    showUserDeleteError(st('settings.deleteAccountPasswordRequired', '请输入登录密码'));
    return;
  }
  if (userDeleteVaultInitialized && !vaultPassword) {
    showUserDeleteError(st('settings.deleteAccountVaultRequired', '请输入密码库独立密码'));
    return;
  }
  if (userDeleteGalleryInitialized && !galleryPassword) {
    showUserDeleteError(st('settings.deleteAccountGalleryRequired', '请输入图库独立密码'));
    return;
  }

  const confirmed = await showConfirm(
    st('settings.deleteAccountFinalConfirm', '确定注销账户？将立即永久删除所有本地数据，且无法恢复。'),
    { danger: true },
  );
  if (!confirmed) return;

  const submitBtn = document.getElementById('user-delete-submit-btn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    await api('/users/me/delete-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password,
        vault_password: vaultPassword,
        gallery_password: galleryPassword,
      }),
    });
    closeUserDeleteModal();
    setSessionToken(null);
    await showAlert(st('settings.deleteAccountDone', '账户已注销'));
    location.reload();
  } catch (err) {
    showUserDeleteError(err.message);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function cancelAccountDeletion() {
  if (!(await showConfirm(st('settings.cancelDeletionConfirm', '确定取消账号注销？'), { danger: false }))) return;
  try {
    await api('/users/me/cancel-deletion', { method: 'POST' });
    await showAlert(st('settings.cancelDeletionDone', '已取消账号注销'));
    await loadUserSettingsData();
  } catch (err) {
    await showAlert(err.message);
  }
}

function bindUserDeleteAccountModal() {
  if (userDeleteBound) return;
  userDeleteBound = true;

  document.getElementById('user-delete-account-btn')?.addEventListener('click', () => {
    openUserDeleteModal().catch((err) => showAlert(err.message));
  });
  document.getElementById('user-cancel-deletion-btn')?.addEventListener('click', cancelAccountDeletion);
  document.getElementById('user-delete-form')?.addEventListener('submit', submitUserDeleteAccount);
  document.querySelectorAll('[data-close-user-delete]').forEach((el) => {
    el.addEventListener('click', closeUserDeleteModal);
  });
}

bindUsersPageEvents();

if (typeof initUserGate === 'function') initUserGate();

const API = '/api/admin';
const TOKEN_KEY = 'devtools_center_admin_token';

function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${API}${path}`, { ...options, headers });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { detail: text }; }
  if (!res.ok) {
    const msg = data?.detail || data?.message || `HTTP ${res.status}`;
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return data;
}

function showLogin() {
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('app-screen').classList.add('hidden');
}

function showApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-screen').classList.remove('hidden');
}

function switchPage(name) {
  document.querySelectorAll('.nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.page === name);
  });
  document.querySelectorAll('.page').forEach((el) => {
    el.classList.toggle('hidden', el.id !== `page-${name}`);
  });
  if (name === 'dashboard') loadStats();
  if (name === 'users') loadUsers();
  if (name === 'messages') loadMessages();
  if (name === 'notifications') loadNotifications();
  if (name === 'smtp') {
    loadSmtp();
    loadSmtpInbox();
  }
  if (name === 'backup') loadBackup();
  if (name === 'admins') loadAdmins();
}

function fmtDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN');
  } catch {
    return iso;
  }
}

function statusBadge(status) {
  const map = {
    active: ['正常', 'badge-active'],
    frozen: ['冻结', 'badge-frozen'],
    disabled: ['冻结', 'badge-frozen'],
    deleted: ['已注销', 'badge-deleted'],
  };
  const [label, cls] = map[status] || [status, ''];
  return `<span class="badge ${cls}">${label}</span>`;
}

function presenceBadge(status) {
  const map = {
    online: ['在线', 'badge-online'],
    offline: ['离线', 'badge-offline'],
    frozen: ['冻结', 'badge-frozen'],
  };
  const [label, cls] = map[status] || [status || '离线', 'badge-offline'];
  return `<span class="badge ${cls}">${label}</span>`;
}

async function loadStats() {
  const stats = await api('/stats');
  const grid = document.getElementById('stats-grid');
  const items = [
    ['用户总数', stats.users_total],
    ['活跃用户', stats.users_active],
    ['已冻结', stats.users_frozen ?? stats.users_disabled],
    ['已注销', stats.users_deleted],
    ['消息总数', stats.messages_total],
    ['在线会话', stats.sessions_active],
    ['管理员', stats.admins_total],
  ];
  grid.innerHTML = items.map(([label, value]) => `
    <div class="stat-card"><div class="value">${value}</div><div class="label">${label}</div></div>
  `).join('');
}

let pendingDeleteUserId = '';

function openDeleteUserModal(userId, nickname) {
  pendingDeleteUserId = userId || '';
  const modal = document.getElementById('delete-user-modal');
  const desc = document.getElementById('delete-user-desc');
  const pwd = document.getElementById('delete-user-password');
  const err = document.getElementById('delete-user-error');
  if (desc) {
    const name = nickname || '该用户';
    desc.textContent = `确定永久删除用户「${name}」？此操作不可恢复，将删除中心服务器上的账号并注销其在线会话。`;
  }
  if (pwd) pwd.value = '';
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
  modal?.classList.remove('hidden');
  pwd?.focus();
}

function closeDeleteUserModal() {
  pendingDeleteUserId = '';
  document.getElementById('delete-user-modal')?.classList.add('hidden');
  const pwd = document.getElementById('delete-user-password');
  if (pwd) pwd.value = '';
  const err = document.getElementById('delete-user-error');
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
}

function userAvatarCell(u) {
  const letter = ((u.nickname || u.email || '?').trim().charAt(0) || '?').toUpperCase();
  if (!u.has_avatar) {
    return `<span class="admin-user-avatar admin-user-avatar-fallback" title="${escapeAttr(u.nickname || '')}">${escapeHtml(letter)}</span>`;
  }
  const url = `/api/v1/users/${encodeURIComponent(u.id)}/avatar`;
  return `<span class="admin-user-avatar" data-fallback-letter="${escapeAttr(letter)}" title="${escapeAttr(u.nickname || '')}">
    <img src="${escapeAttr(url)}" alt="" loading="lazy" class="admin-user-avatar-img">
  </span>`;
}

function bindAdminUserAvatarFallbacks(root) {
  root?.querySelectorAll('.admin-user-avatar-img').forEach((img) => {
    img.addEventListener('error', () => {
      const wrap = img.closest('.admin-user-avatar');
      if (!wrap || wrap.classList.contains('admin-user-avatar-fallback')) return;
      const letter = wrap.dataset.fallbackLetter || '?';
      wrap.classList.add('admin-user-avatar-fallback');
      wrap.textContent = letter;
    }, { once: true });
  });
}

async function loadUsers() {
  const { users } = await api('/users');
  const tbody = document.getElementById('users-tbody');
  tbody.innerHTML = users.map((u) => {
    const statusAction = u.status === 'active'
      ? `<button class="btn btn-sm btn-ghost" data-freeze="${u.id}">冻结</button>`
      : (u.status === 'frozen' || u.status === 'disabled')
        ? `<button class="btn btn-sm btn-primary" data-enable="${u.id}">解冻</button>`
        : '';
    const deleteBtn = `<button type="button" class="btn btn-sm btn-danger" data-delete-user="${escapeAttr(u.id)}" data-user-nickname="${escapeAttr(u.nickname || '')}">删除</button>`;
    return `<tr>
      <td>${escapeHtml(u.nickname || '')}</td>
      <td class="admin-user-avatar-cell">${userAvatarCell(u)}</td>
      <td>${escapeHtml(u.email || '')}</td>
      <td>${statusBadge(u.status)}</td>
      <td>${presenceBadge(u.presence_status)}</td>
      <td>${escapeHtml(u.usage_time_text || '0秒')}</td>
      <td>${fmtDate(u.created_at)}</td>
      <td>${fmtDate(u.last_login_at)}</td>
      <td class="row-actions">${statusAction}${deleteBtn}</td>
    </tr>`;
  }).join('');

  bindAdminUserAvatarFallbacks(tbody);

  tbody.querySelectorAll('[data-freeze]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('确定冻结该用户？冻结后无法登录 DevTool。')) return;
      await api(`/users/${btn.dataset.freeze}`, { method: 'PATCH', body: JSON.stringify({ status: 'frozen' }) });
      loadUsers();
    });
  });
  tbody.querySelectorAll('[data-enable]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/users/${btn.dataset.enable}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
      loadUsers();
    });
  });
  tbody.querySelectorAll('[data-delete-user]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openDeleteUserModal(btn.dataset.deleteUser, btn.dataset.userNickname);
    });
  });
}

async function loadMessages() {
  const { messages } = await api('/messages?limit=200');
  const tbody = document.getElementById('messages-tbody');
  tbody.innerHTML = messages.map((m) => `<tr>
    <td>${fmtDate(m.created_at)}</td>
    <td>${escapeHtml(m.from_nickname || m.from_user_id)}<br><small>${escapeHtml(m.from_email || '')}</small></td>
    <td>${escapeHtml(m.to_nickname || m.to_user_id)}<br><small>${escapeHtml(m.to_email || '')}</small></td>
    <td class="msg-preview" title="${escapeAttr(m.content)}">${escapeHtml(m.content)}</td>
  </tr>`).join('') || '<tr><td colspan="4">暂无消息</td></tr>';
}

function announcementsToText(list) {
  return (list || []).map((a) => [a.title, a.body, a.url].filter(Boolean).join(' | ')).join('\n');
}

function textToAnnouncements(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split('|').map((p) => p.trim());
    return { title: parts[0] || '', body: parts[1] || '', url: parts[2] || '' };
  });
}

async function loadNotifications() {
  const data = await api('/notifications');
  const upd = data.update || {};
  document.getElementById('update-enabled').checked = !!upd.enabled;
  document.getElementById('update-version').value = upd.version || '';
  document.getElementById('update-title').value = upd.title || '';
  document.getElementById('update-body').value = upd.body || '';
  document.getElementById('update-url').value = upd.download_url || '';
  document.getElementById('announcements-text').value = announcementsToText(data.announcements);
}

async function loadSmtp() {
  const data = await api('/smtp');
  document.getElementById('smtp-enabled').checked = !!data.smtp_enabled;
  document.getElementById('smtp-dev-mode').checked = !!data.dev_mode;
  document.getElementById('smtp-host').value = data.host || '';
  document.getElementById('smtp-port').value = data.port || 587;
  document.getElementById('smtp-use-tls').checked = data.use_tls !== false;
  document.getElementById('smtp-user').value = data.user || '';
  document.getElementById('smtp-from').value = data.from_address || '';
  document.getElementById('smtp-password').value = '';
  const imapHostEl = document.getElementById('smtp-imap-host');
  if (imapHostEl) {
    imapHostEl.value = data.imap_host || '';
    imapHostEl.placeholder = data.imap_host_guess
      ? `留空则使用 ${data.imap_host_guess}`
      : '留空则自动推断';
  }
  const imapPortEl = document.getElementById('smtp-imap-port');
  if (imapPortEl) imapPortEl.value = data.imap_port || 993;
  const imapSslEl = document.getElementById('smtp-imap-ssl');
  if (imapSslEl) imapSslEl.checked = data.imap_use_ssl !== false;
  const imapHint = document.getElementById('smtp-imap-hint');
  if (imapHint) {
    if (!data.password_configured) {
      imapHint.textContent = '请先保存邮箱密码/授权码后才能读取收件箱。';
    } else if (data.imap_ready) {
      imapHint.textContent = `将连接 ${data.imap_host || data.imap_host_guess || 'IMAP'}:${data.imap_port || 993}`;
    } else {
      imapHint.textContent = '请填写 SMTP 服务器与登录邮箱，或手动指定 IMAP 服务器。';
    }
  }
  const feedbackLimitEl = document.getElementById('smtp-feedback-daily-limit');
  if (feedbackLimitEl) feedbackLimitEl.value = data.feedback_daily_limit ?? 10;
  const feedbackToEl = document.getElementById('smtp-feedback-to');
  if (feedbackToEl) feedbackToEl.value = data.feedback_to || '';
  const pwdHint = document.getElementById('smtp-password-hint');
  if (pwdHint) {
    pwdHint.classList.toggle('hidden', !data.password_configured);
  }
  showMsg('smtp-msg', '');
  showMsg('smtp-test-msg', '');
}

function showInboxMsg(text, ok) {
  const el = document.getElementById('smtp-inbox-msg');
  if (!el) return;
  if (!text) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = text;
  el.className = `msg ${ok ? 'ok' : 'err'}`;
  el.classList.remove('hidden');
}

function closeMailViewModal() {
  document.getElementById('mail-view-modal')?.classList.add('hidden');
}

async function openMailView(uid) {
  if (!uid) return;
  const modal = document.getElementById('mail-view-modal');
  const subjectEl = document.getElementById('mail-view-subject');
  const fromEl = document.getElementById('mail-view-from');
  const dateEl = document.getElementById('mail-view-date');
  const bodyEl = document.getElementById('mail-view-body');
  if (subjectEl) subjectEl.textContent = '加载中…';
  if (fromEl) fromEl.textContent = '—';
  if (dateEl) dateEl.textContent = '—';
  if (bodyEl) bodyEl.textContent = '';
  modal?.classList.remove('hidden');
  try {
    const mail = await api(`/smtp/inbox/${encodeURIComponent(uid)}`);
    if (subjectEl) subjectEl.textContent = mail.subject || '(无主题)';
    if (fromEl) fromEl.textContent = mail.from || '—';
    if (dateEl) dateEl.textContent = mail.date ? fmtDate(mail.date) : '—';
    if (bodyEl) {
      bodyEl.textContent = mail.body_text || mail.body_html || '(无正文)';
    }
  } catch (err) {
    if (subjectEl) subjectEl.textContent = '读取失败';
    if (bodyEl) bodyEl.textContent = err.message;
  }
}

async function loadSmtpInbox() {
  const tbody = document.getElementById('smtp-inbox-tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="3" class="hint">加载中…</td></tr>';
  showInboxMsg('');
  try {
    const data = await api('/smtp/inbox?limit=50');
    const messages = data.messages || [];
    if (!messages.length) {
      tbody.innerHTML = '<tr><td colspan="3" class="hint">收件箱为空</td></tr>';
      showInboxMsg(`共 ${data.total || 0} 封邮件`, true);
      return;
    }
    tbody.innerHTML = messages.map((m) => `
      <tr class="inbox-row" data-mail-uid="${escapeAttr(m.uid)}">
        <td>${escapeHtml(m.from || '—')}</td>
        <td class="inbox-subject" title="${escapeAttr(m.subject || '')}">${escapeHtml(m.subject || '(无主题)')}</td>
        <td>${escapeHtml(m.date ? fmtDate(m.date) : '—')}</td>
      </tr>
    `).join('');
    tbody.querySelectorAll('[data-mail-uid]').forEach((row) => {
      row.addEventListener('click', () => openMailView(row.dataset.mailUid));
    });
    showInboxMsg(`显示最近 ${messages.length} 封，共 ${data.total || messages.length} 封`, true);
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="3" class="hint">${escapeHtml(err.message)}</td></tr>`;
    showInboxMsg(err.message, false);
  }
}

async function loadAdmins() {
  const { admins } = await api('/admins');
  const tbody = document.getElementById('admins-tbody');
  tbody.innerHTML = admins.map((a) => `<tr>
    <td>${escapeHtml(a.username)}</td>
    <td>${escapeHtml(a.role)}</td>
    <td>${fmtDate(a.created_at)}</td>
    <td>${a.username === 'admin' ? '' : `<button class="btn btn-sm btn-danger" data-del-admin="${a.id}">删除</button>`}</td>
  </tr>`).join('');

  tbody.querySelectorAll('[data-del-admin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('确定删除该管理员？')) return;
      await api(`/admins/${btn.dataset.delAdmin}`, { method: 'DELETE' });
      loadAdmins();
    });
  });
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

function showMsg(elId, text, ok) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!text) { el.classList.add('hidden'); return; }
  el.textContent = text;
  el.className = `msg ${ok ? 'ok' : 'err'}`;
  el.classList.remove('hidden');
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('login-error');
  errEl.classList.add('hidden');
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('login-username').value.trim(),
        password: document.getElementById('login-password').value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || '登录失败');
    setToken(data.token);
    document.getElementById('admin-name').textContent = data.admin?.username || 'admin';
    showApp();
    switchPage('dashboard');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
});

document.getElementById('logout-btn').addEventListener('click', () => {
  setToken('');
  showLogin();
});

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchPage(btn.dataset.page));
});

document.getElementById('notifications-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/notifications', {
      method: 'PUT',
      body: JSON.stringify({
        update: {
          enabled: document.getElementById('update-enabled').checked,
          version: document.getElementById('update-version').value.trim(),
          title: document.getElementById('update-title').value.trim(),
          body: document.getElementById('update-body').value.trim(),
          download_url: document.getElementById('update-url').value.trim(),
        },
        announcements: textToAnnouncements(document.getElementById('announcements-text').value),
      }),
    });
    showMsg('notifications-msg', '已保存', true);
  } catch (err) {
    showMsg('notifications-msg', err.message, false);
  }
});

document.getElementById('smtp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('smtp-password').value;
  const payload = {
    smtp_enabled: document.getElementById('smtp-enabled').checked,
    dev_mode: document.getElementById('smtp-dev-mode').checked,
    host: document.getElementById('smtp-host').value.trim(),
    port: parseInt(document.getElementById('smtp-port').value, 10) || 587,
    use_tls: document.getElementById('smtp-use-tls').checked,
    user: document.getElementById('smtp-user').value.trim(),
    from_address: document.getElementById('smtp-from').value.trim(),
    imap_host: document.getElementById('smtp-imap-host')?.value?.trim() || '',
    imap_port: parseInt(document.getElementById('smtp-imap-port')?.value, 10) || 993,
    imap_use_ssl: document.getElementById('smtp-imap-ssl')?.checked !== false,
    feedback_daily_limit: parseInt(document.getElementById('smtp-feedback-daily-limit')?.value, 10) || 10,
    feedback_to: document.getElementById('smtp-feedback-to')?.value?.trim() || '',
  };
  if (password) payload.password = password;
  try {
    const data = await api('/smtp', { method: 'PUT', body: JSON.stringify(payload) });
    document.getElementById('smtp-password').value = '';
    const pwdHint = document.getElementById('smtp-password-hint');
    if (pwdHint) pwdHint.classList.toggle('hidden', !data.password_configured);
    showMsg('smtp-msg', 'SMTP 配置已保存', true);
    loadSmtpInbox();
  } catch (err) {
    showMsg('smtp-msg', err.message, false);
  }
});

document.getElementById('smtp-test-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const toEmail = document.getElementById('smtp-test-email').value.trim();
  if (!toEmail) return;
  try {
    const res = await api('/smtp/test', {
      method: 'POST',
      body: JSON.stringify({ to_email: toEmail }),
    });
    showMsg('smtp-test-msg', res.message || '测试邮件已发送', true);
  } catch (err) {
    showMsg('smtp-test-msg', err.message, false);
  }
});

document.querySelectorAll('[data-close-delete-user]').forEach((el) => {
  el.addEventListener('click', closeDeleteUserModal);
});

document.getElementById('delete-user-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('delete-user-error');
  const password = document.getElementById('delete-user-password')?.value || '';
  if (!pendingDeleteUserId) {
    closeDeleteUserModal();
    return;
  }
  if (!password) {
    if (errEl) {
      errEl.textContent = '请输入管理员密码';
      errEl.classList.remove('hidden');
    }
    return;
  }
  try {
    await api(`/users/${pendingDeleteUserId}`, {
      method: 'DELETE',
      body: JSON.stringify({ password }),
    });
    closeDeleteUserModal();
    loadUsers();
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  }
});

document.getElementById('smtp-inbox-refresh')?.addEventListener('click', loadSmtpInbox);

document.querySelectorAll('[data-close-mail-view]').forEach((el) => {
  el.addEventListener('click', closeMailViewModal);
});

document.getElementById('admin-create-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/admins', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('new-admin-user').value.trim(),
        password: document.getElementById('new-admin-pass').value,
      }),
    });
    document.getElementById('new-admin-user').value = '';
    document.getElementById('new-admin-pass').value = '';
    showMsg('admin-create-msg', '已添加', true);
    loadAdmins();
  } catch (err) {
    showMsg('admin-create-msg', err.message, false);
  }
});

function fmtBytes(n) {
  const num = Number(n) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
  return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function downloadBackupBlob(url, fallbackName, options = {}) {
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    const text = await res.text();
    let detail = text;
    try {
      detail = JSON.parse(text)?.detail || text;
    } catch { /* ignore */ }
    throw new Error(typeof detail === 'string' ? detail : `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  let filename = fallbackName;
  const cd = res.headers.get('Content-Disposition') || '';
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  const plain = cd.match(/filename="?([^";]+)"?/i);
  if (star) filename = decodeURIComponent(star[1]);
  else if (plain) filename = plain[1];
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

async function loadBackup() {
  const info = await api('/data/backup');
  const summary = document.getElementById('backup-summary');
  const last = info.last_backup;
  summary.innerHTML = `
    <p><strong>数据目录</strong> <code>${escapeHtml(info.data_dir || '—')}</code></p>
    <p><strong>当前体积</strong> ${fmtBytes(info.data_size_bytes)}</p>
    <p><strong>服务器备份数</strong> ${info.backups_count || 0}</p>
    <p><strong>最近备份</strong> ${last ? `${escapeHtml(last.filename)}（${fmtBytes(last.size_bytes)}，${fmtDate(last.created_at)}）` : '尚无'}</p>
  `;
  const tbody = document.getElementById('backup-tbody');
  const backups = info.backups || [];
  if (!backups.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="hint">暂无备份，点击「备份并下载」创建</td></tr>';
    return;
  }
  tbody.innerHTML = backups.map((b) => `<tr>
    <td><code>${escapeHtml(b.filename)}</code></td>
    <td>${fmtBytes(b.size_bytes)}</td>
    <td>${fmtDate(b.created_at)}</td>
    <td><button type="button" class="btn btn-sm btn-ghost" data-dl-backup="${escapeAttr(b.filename)}">下载</button></td>
  </tr>`).join('');
  tbody.querySelectorAll('[data-dl-backup]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        btn.disabled = true;
        await downloadBackupBlob(`${API}/data/backup/${encodeURIComponent(btn.dataset.dlBackup)}`, btn.dataset.dlBackup);
      } catch (err) {
        showMsg('backup-msg', err.message, false);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

document.getElementById('backup-create-btn').addEventListener('click', async () => {
  const btn = document.getElementById('backup-create-btn');
  btn.disabled = true;
  showMsg('backup-msg', '正在打包 data/ …', true);
  try {
    await downloadBackupBlob(`${API}/data/backup`, 'center-data-backup.zip', { method: 'POST' });
    showMsg('backup-msg', '备份已保存至服务器并完成下载', true);
    await loadBackup();
  } catch (err) {
    showMsg('backup-msg', err.message, false);
  } finally {
    btn.disabled = false;
  }
});

async function boot() {
  const token = getToken();
  if (!token) {
    showLogin();
    return;
  }
  try {
    const me = await api('/me');
    document.getElementById('admin-name').textContent = me.username;
    showApp();
    switchPage('dashboard');
  } catch {
    setToken('');
    showLogin();
  }
}

boot();

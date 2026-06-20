// --- 概览：用户、应用与服务器信息 ---

const SYSTEM_STATS_POLL_MS = 4000;
const PRESENCE_POLL_MS = 10000;
let systemStatsTimer = null;
let systemStatsLoading = false;
let presenceTimer = null;
let presenceLoading = false;

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function formatPercent(value) {
  if (value == null || Number.isNaN(value)) return '—';
  return `${Number(value).toFixed(1)}%`;
}

function formatDashboardDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function usageBarClass(percent) {
  if (percent == null) return '';
  if (percent >= 90) return 'critical';
  if (percent >= 75) return 'warning';
  return '';
}

function renderKvList(items) {
  return items
    .map(({ label, value, mono, title }) => {
      const cls = mono ? 'dashboard-kv-value mono' : 'dashboard-kv-value';
      const titleAttr = title ? ` title="${escapeAttr(title)}"` : '';
      return `
        <div class="dashboard-kv-row">
          <dt>${escapeHtml(label)}</dt>
          <dd class="${cls}"${titleAttr}>${value}</dd>
        </div>
      `;
    })
    .join('');
}

function centralStatusBadge(reachable, checking = false) {
  if (checking) {
    const label = typeof t === 'function' ? t('dashboard.centralChecking', '检测中…') : '检测中…';
    return `<span class="dashboard-tag dashboard-tag-muted">${escapeHtml(label)}</span>`;
  }
  if (reachable) {
    const label = typeof t === 'function' ? t('dashboard.centralOnline', '在线') : '在线';
    return `<span class="dashboard-tag dashboard-tag-ok">${escapeHtml(label)}</span>`;
  }
  const label = typeof t === 'function' ? t('dashboard.centralOffline', '离线') : '离线';
  return `<span class="dashboard-tag dashboard-tag-warn">${escapeHtml(label)}</span>`;
}

function renderDashboardCentralStatus(status, checking = false) {
  const statusEl = document.getElementById('dashboard-central-status');
  const addrEl = document.getElementById('dashboard-central-address');
  if (!statusEl) return;

  const reachable = !!status?.reachable;
  statusEl.innerHTML = centralStatusBadge(reachable, checking);

  if (addrEl) {
    const address = (status?.address || status?.host || '').trim();
    if (checking) {
      addrEl.textContent = typeof t === 'function' ? t('dashboard.centralChecking', '检测中…') : '检测中…';
      addrEl.classList.add('is-muted');
    } else if (address) {
      addrEl.textContent = address;
      addrEl.title = status?.base_url || address;
      addrEl.classList.remove('is-muted');
    } else {
      addrEl.textContent = '—';
      addrEl.title = '';
      addrEl.classList.add('is-muted');
    }
  }
}

async function loadDashboardCentralStatus() {
  renderDashboardCentralStatus(null, true);
  try {
    const status = await api('/central/status');
    renderDashboardCentralStatus(status, false);
  } catch {
    renderDashboardCentralStatus({ reachable: false }, false);
  }
}

function startCentralStatusPolling() {
  // 仅进入概览页时检测一次中心服状态，不持续轮询
  loadDashboardCentralStatus();
}

function stopCentralStatusPolling() {
  // 兼容 app.js 页面切换钩子，无定时器需清理
}

function setDashboardGreeting(name) {
  const el = document.getElementById('dashboard-greeting');
  if (!el) return;
  if (name) {
    el.textContent = `欢迎回来，${name}`;
  } else {
    el.textContent = '本地开发助手 — 查看账号与服务器状态';
  }
}

function setDashboardHealthBadge(online, version) {
  const badge = document.getElementById('dashboard-health-badge');
  if (!badge) return;
  if (online) {
    badge.textContent = version ? `后端在线 · v${version}` : '后端在线';
    badge.className = 'dashboard-health-badge online';
  } else {
    badge.textContent = '后端离线';
    badge.className = 'dashboard-health-badge offline';
  }
}

function renderUsageBar(label, percent, detail) {
  const pct = percent != null ? Math.max(0, Math.min(100, Number(percent))) : null;
  const width = pct != null ? `${pct}%` : '0%';
  const valueText = pct != null ? formatPercent(pct) : '—';
  return `
    <div class="system-usage-row">
      <div class="system-usage-head">
        <span class="system-usage-label">${escapeHtml(label)}</span>
        <span class="system-usage-value">${escapeHtml(valueText)}</span>
      </div>
      <div class="system-usage-track" aria-hidden="true">
        <div class="system-usage-fill ${usageBarClass(pct)}" style="width:${width}"></div>
      </div>
      ${detail ? `<div class="system-usage-detail">${escapeHtml(detail)}</div>` : ''}
    </div>
  `;
}

function renderLockedDiskRow(label, statusText) {
  return `
    <div class="system-usage-row system-usage-row-locked">
      <div class="system-usage-head">
        <span class="system-usage-label">${escapeHtml(label)}</span>
        <span class="dashboard-tag dashboard-tag-warn">${escapeHtml(statusText)}</span>
      </div>
      <div class="system-usage-track system-usage-track-locked" aria-hidden="true">
        <div class="system-usage-fill system-usage-fill-locked" style="width:0"></div>
      </div>
    </div>
  `;
}

function renderSystemStats(data) {
  const hardware = document.getElementById('system-hardware-grid');
  const usageList = document.getElementById('system-usage-list');
  const updated = document.getElementById('system-stats-updated');
  if (!hardware || !usageList) return;

  const cpu = data.cpu || {};
  const mem = data.memory || {};
  const gpus = data.gpus || [];

  const gpuText = gpus.length
    ? gpus.map((g) => escapeHtml(g.name)).join('<br>')
    : '—';

  hardware.innerHTML = renderKvList([
    { label: '主机名', value: escapeHtml(data.hostname || '—') },
    { label: '操作系统', value: escapeHtml(data.os || '—') },
    {
      label: '处理器',
      value: escapeHtml(cpu.model || '—'),
      title: cpu.model || '',
    },
    {
      label: 'CPU 核心',
      value: `${cpu.cores_physical || '—'} 物理 / ${cpu.cores_logical || '—'} 逻辑`,
    },
    { label: '内存容量', value: formatBytes(mem.total_bytes) },
    { label: 'Python', value: escapeHtml(data.python_version || '—'), mono: true },
    { label: '显卡', value: gpuText },
  ]);

  const usageRows = [];
  usageRows.push(renderUsageBar(
    'CPU',
    cpu.usage_percent,
    cpu.cores_logical ? `${cpu.cores_logical} 逻辑核心` : '',
  ));

  if (mem.total_bytes) {
    usageRows.push(renderUsageBar(
      '内存',
      mem.percent,
      `${formatBytes(mem.used_bytes)} / ${formatBytes(mem.total_bytes)}`,
    ));
  }

  gpus.forEach((gpu, i) => {
    const label = gpus.length > 1 ? `显卡 ${i + 1}` : '显卡';
    let detail = '';
    if (gpu.memory_used_bytes && gpu.memory_total_bytes) {
      detail = `${formatBytes(gpu.memory_used_bytes)} / ${formatBytes(gpu.memory_total_bytes)}`;
    } else if (gpu.memory_total_bytes) {
      detail = `显存 ${formatBytes(gpu.memory_total_bytes)}`;
    }
    if (gpu.temperature_c != null) {
      detail = (detail ? `${detail} · ` : '') + `${gpu.temperature_c}°C`;
    }
    if (gpu.usage_percent == null && gpu.source === 'name-only') {
      detail = (detail ? `${detail} · ` : '') + '占用率不可用';
    }
    usageRows.push(renderUsageBar(label, gpu.usage_percent, detail));
  });

  (data.disks || []).forEach((disk) => {
    const label = typeof t === 'function'
      ? t('dashboard.diskLabel', { mount: disk.mount || '—' })
      : `磁盘 ${disk.mount || '—'}`;
    if (disk.bitlocker_locked) {
      const statusText = typeof t === 'function'
        ? t('dashboard.diskBitLockerLocked')
        : 'BitLocker 已锁定，无法读取容量';
      usageRows.push(renderLockedDiskRow(label, statusText));
      return;
    }
    usageRows.push(renderUsageBar(
      label,
      disk.percent,
      `${formatBytes(disk.used_bytes)} / ${formatBytes(disk.total_bytes)}`,
    ));
  });

  usageList.innerHTML = usageRows.join('');

  if (updated) {
    const now = new Date();
    updated.textContent = `更新于 ${now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  }
}

function formatRelativeTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const sec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (sec < 10) return '刚刚';
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return formatDashboardDate(iso);
}

function renderPresenceUserBlock(user, { otherSessionsHint = 0 } = {}) {
  const name = escapeHtml(user.user_name || '未知用户');
  const selfBadge = user.is_self
    ? '<span class="dashboard-tag dashboard-tag-ok">我</span>'
    : '';
  const hint = user.is_self && user.is_online && otherSessionsHint > 0
    ? `<span class="dashboard-online-session-meta">另有 ${otherSessionsHint} 个窗口</span>`
    : '';

  if (!user.is_online) {
    return `
      <div class="dashboard-online-user is-offline${user.is_self ? ' is-self' : ''}">
        <div class="dashboard-online-user-head">
          ${selfBadge}
          <span class="dashboard-online-user-name">${name}</span>
          <span class="dashboard-tag dashboard-tag-muted">未登录</span>
        </div>
      </div>
    `;
  }

  const sessions = (user.sessions || [])
    .slice()
    .sort((a, b) => Number(b.is_current) - Number(a.is_current))
    .map((session) => {
      const label = session.is_current
        ? '<span class="dashboard-tag dashboard-tag-ok">当前窗口</span>'
        : `<span>会话 ${escapeHtml((session.session_id || '').slice(0, 8))}</span>`;
      const time = formatRelativeTime(session.last_seen_at || session.created_at);
      return `
        <div class="dashboard-online-session">
          ${label}
          <span class="dashboard-online-session-meta">${escapeHtml(time)}</span>
        </div>
      `;
    })
    .join('');

  const sessionBadge = user.session_count > 1
    ? `<span class="dashboard-tag dashboard-tag-ok">${user.session_count} 会话</span>`
    : '';

  return `
    <div class="dashboard-online-user is-online${user.is_self ? ' is-self' : ''}">
      <div class="dashboard-online-user-head">
        ${selfBadge}
        <span class="dashboard-online-user-name">${name}</span>
        ${sessionBadge}
        ${hint}
      </div>
      ${sessions}
    </div>
  `;
}

function renderPresence(data) {
  const statsEl = document.getElementById('dashboard-online-stats');
  const listEl = document.getElementById('dashboard-online-list');
  const updatedEl = document.getElementById('dashboard-online-updated');
  if (!statsEl || !listEl) return;

  const onlineUsers = data.online_users_count ?? data.users?.filter((u) => u.is_online).length ?? 0;

  statsEl.innerHTML = `
    <div class="dashboard-online-stat">
      <span class="dashboard-online-stat-value">${data.total_sessions ?? 0}</span>
      <span class="dashboard-online-stat-label">在线会话</span>
    </div>
    <div class="dashboard-online-stat">
      <span class="dashboard-online-stat-value">${onlineUsers}</span>
      <span class="dashboard-online-stat-label">在线用户</span>
    </div>
    <div class="dashboard-online-stat">
      <span class="dashboard-online-stat-value">${data.total_users ?? 0}</span>
      <span class="dashboard-online-stat-label">账号总数</span>
    </div>
  `;

  const users = data.users || [];
  if (!users.length) {
    listEl.innerHTML = '<div class="dashboard-online-empty">暂无账号</div>';
  } else {
    listEl.innerHTML = users
      .map((user) => renderPresenceUserBlock(user, {
        otherSessionsHint: user.is_self ? (data.my_other_sessions_count || 0) : 0,
      }))
      .join('');
  }

  if (updatedEl) {
    const now = new Date();
    updatedEl.textContent = `更新于 ${now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  }
}

async function loadDashboardPresence() {
  if (presenceLoading) return;
  presenceLoading = true;

  const loadingEl = document.getElementById('dashboard-online-loading');
  const errorEl = document.getElementById('dashboard-online-error');
  const contentEl = document.getElementById('dashboard-online-content');

  try {
    const data = await api('/presence');
    if (loadingEl) loadingEl.classList.add('hidden');
    if (errorEl) errorEl.classList.add('hidden');
    if (contentEl) contentEl.classList.remove('hidden');
    renderPresence(data);
  } catch (e) {
    if (loadingEl) loadingEl.classList.add('hidden');
    if (contentEl) contentEl.classList.add('hidden');
    if (errorEl) {
      errorEl.textContent = `无法加载在线状态: ${e.message}`;
      errorEl.classList.remove('hidden');
    }
  } finally {
    presenceLoading = false;
  }
}

function startPresencePolling() {
  stopPresencePolling();
  const loadingEl = document.getElementById('dashboard-online-loading');
  const contentEl = document.getElementById('dashboard-online-content');
  if (loadingEl && contentEl && contentEl.classList.contains('hidden')) {
    loadingEl.classList.remove('hidden');
  }
  loadDashboardPresence();
  presenceTimer = setInterval(loadDashboardPresence, PRESENCE_POLL_MS);
}

function stopPresencePolling() {
  if (presenceTimer) {
    clearInterval(presenceTimer);
    presenceTimer = null;
  }
}

async function loadDashboardUser() {
  const loadingEl = document.getElementById('dashboard-user-loading');
  const errorEl = document.getElementById('dashboard-user-error');
  const listEl = document.getElementById('dashboard-user-list');

  try {
    const user = await api('/users/me');
    const project = typeof getActiveProject === 'function' ? getActiveProject() : null;

    if (loadingEl) loadingEl.classList.add('hidden');
    if (errorEl) errorEl.classList.add('hidden');
    if (listEl) {
      listEl.classList.remove('hidden');
      listEl.innerHTML = renderKvList([
        { label: '用户名', value: escapeHtml(user.name || '—') },
        ...(user.email_masked ? [{ label: '绑定邮箱', value: escapeHtml(user.email_masked) }] : []),
        { label: '账户 ID', value: escapeHtml(user.id || '—'), mono: true },
        { label: '注册时间', value: formatDashboardDate(user.created_at) },
        {
          label: '密码保护',
          value: user.has_password
            ? '<span class="dashboard-tag dashboard-tag-ok">已启用</span>'
            : '<span class="dashboard-tag dashboard-tag-warn">未设置</span>',
        },
        {
          label: '数据目录',
          value: escapeHtml(user.data_dir || '—'),
          mono: true,
          title: user.data_dir || '',
        },
        {
          label: '当前项目',
          value: project
            ? `<span class="dashboard-project-dot" style="background:${escapeAttr(project.color || '#58a6ff')}"></span>${escapeHtml(project.name || '—')}`
            : '—',
        },
        {
          label: 'Git 变更',
          value: '<span id="dashboard-git-status">—</span>',
        },
      ]);
      loadDashboardGitStatus(project);
    }
    setDashboardGreeting(user.name);
  } catch (e) {
    if (loadingEl) loadingEl.classList.add('hidden');
    if (listEl) listEl.classList.add('hidden');
    if (errorEl) {
      errorEl.textContent = `无法加载用户信息: ${e.message}`;
      errorEl.classList.remove('hidden');
    }
    setDashboardGreeting(null);
  }
}

async function loadDashboardGitStatus(project) {
  const el = document.getElementById('dashboard-git-status');
  if (!el) return;
  if (!project?.id) {
    el.textContent = '—';
    return;
  }
  try {
    const st = await api(`/projects/${project.id}/git/status?optional=1`);
    if (!st.available) {
      el.textContent = '无仓库或非 Git 项目';
      return;
    }
    if (st.clean) {
      el.innerHTML = '<span class="dashboard-tag dashboard-tag-ok">干净</span>';
      return;
    }
    const n = (st.staged?.length || 0) + (st.unstaged?.length || 0) + (st.untracked?.length || 0);
    const branch = st.branch ? ` · ${st.branch}` : '';
    el.innerHTML = `<span class="dashboard-tag dashboard-tag-warn">${n} 项未提交</span><span class="dashboard-git-branch">${escapeHtml(branch)}</span>`;
  } catch {
    el.textContent = '无仓库或非 Git 项目';
  }
}

async function loadDashboardApp() {
  const loadingEl = document.getElementById('dashboard-app-loading');
  const errorEl = document.getElementById('dashboard-app-error');
  const listEl = document.getElementById('dashboard-app-list');

  try {
    const data = await api('/app-config');
    const apiBase = `${window.location.origin}${typeof API === 'string' ? API : '/api'}`;

    const rows = (data.items || [])
      .filter((item) => item.value != null && item.value !== '')
      .map((item) => ({
        label: item.label,
        value: item.mono ? escapeHtml(String(item.value)) : escapeHtml(String(item.value)),
        mono: item.mono,
      }));

    rows.push({
      label: 'API 地址',
      value: escapeHtml(apiBase),
      mono: true,
    });

    if (loadingEl) loadingEl.classList.add('hidden');
    if (errorEl) errorEl.classList.add('hidden');
    if (listEl) {
      listEl.classList.remove('hidden');
      listEl.innerHTML = renderKvList(rows);
    }
    loadDashboardCentralStatus();
  } catch (e) {
    if (loadingEl) loadingEl.classList.add('hidden');
    if (listEl) listEl.classList.add('hidden');
    if (errorEl) {
      errorEl.textContent = `无法加载应用信息: ${e.message}`;
      errorEl.classList.remove('hidden');
    }
    loadDashboardCentralStatus();
  }
}

async function loadSystemStats() {
  if (systemStatsLoading) return;
  systemStatsLoading = true;

  const errEl = document.getElementById('system-stats-error');
  const loadingEl = document.getElementById('system-stats-loading');
  const contentEl = document.getElementById('system-stats-content');

  try {
    const data = await api('/system/stats');
    if (errEl) errEl.classList.add('hidden');
    if (loadingEl) loadingEl.classList.add('hidden');
    if (contentEl) contentEl.classList.remove('hidden');
    renderSystemStats(data);
  } catch (e) {
    if (contentEl) contentEl.classList.add('hidden');
    if (loadingEl) loadingEl.classList.add('hidden');
    if (errEl) {
      errEl.textContent = `无法获取服务器信息: ${e.message}`;
      errEl.classList.remove('hidden');
    }
  } finally {
    systemStatsLoading = false;
  }
}

function startSystemStatsPolling() {
  stopSystemStatsPolling();
  const loadingEl = document.getElementById('system-stats-loading');
  const contentEl = document.getElementById('system-stats-content');
  if (loadingEl && contentEl && contentEl.classList.contains('hidden')) {
    loadingEl.classList.remove('hidden');
  }
  loadSystemStats();
  systemStatsTimer = setInterval(loadSystemStats, SYSTEM_STATS_POLL_MS);
}

function stopSystemStatsPolling() {
  if (systemStatsTimer) {
    clearInterval(systemStatsTimer);
    systemStatsTimer = null;
  }
}

async function loadUserGuideInto(ids) {
  const loadingEl = document.getElementById(ids.loading);
  const errorEl = document.getElementById(ids.error);
  const contentEl = document.getElementById(ids.content);

  if (loadingEl) loadingEl.classList.remove('hidden');
  if (errorEl) errorEl.classList.add('hidden');
  if (contentEl) contentEl.classList.add('hidden');

  try {
    const data = await api('/help/user-guide');
    if (loadingEl) loadingEl.classList.add('hidden');
    if (errorEl) errorEl.classList.add('hidden');

    if (data.missing || !data.content?.trim()) {
      if (errorEl) {
        errorEl.textContent = typeof t === 'function'
          ? t('dashboard.helpMissing', { path: data.source_file || 'docs/user-guide.md' })
          : `帮助文档未找到（${data.source_file || 'docs/user-guide.md'}）`;
        errorEl.classList.remove('hidden');
      }
      if (contentEl) contentEl.classList.add('hidden');
      return;
    }

    if (contentEl) {
      const html = typeof renderMarkdown === 'function'
        ? renderMarkdown(data.content)
        : escapeHtml(data.content);
      contentEl.innerHTML = html;
      contentEl.classList.remove('hidden');
    }
  } catch (e) {
    if (loadingEl) loadingEl.classList.add('hidden');
    if (contentEl) contentEl.classList.add('hidden');
    if (errorEl) {
      errorEl.textContent = typeof t === 'function'
        ? t('dashboard.helpError', { message: e.message })
        : `无法加载帮助文档: ${e.message}`;
      errorEl.classList.remove('hidden');
    }
  }
}

function initGuidePage() {
  loadUserGuideInto({
    loading: 'guide-loading',
    error: 'guide-error',
    content: 'guide-content',
  });
}

function updateDashboard() {
  loadDashboardUser();
  loadDashboardApp();
  const onDashboard = document.getElementById('page-dashboard')?.classList.contains('active');
  if (onDashboard && typeof loadCentralNotifications === 'function') {
    loadCentralNotifications();
  }
  if (onDashboard) {
    loadSystemStats();
  }
}

window.setDashboardHealthBadge = setDashboardHealthBadge;
window.startPresencePolling = startPresencePolling;
window.stopPresencePolling = stopPresencePolling;
window.startCentralStatusPolling = startCentralStatusPolling;
window.stopCentralStatusPolling = stopCentralStatusPolling;
window.initGuidePage = initGuidePage;

// --- 概览：应用信息 ---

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

function renderDashboardCentralStatus() {
  /* 中心服务器已移除 */
}

async function loadDashboardCentralStatus() {
  /* 中心服务器已移除 */
}

function startCentralStatusPolling() {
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
    el.textContent = '本地开发助手 — 查看应用状态';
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

function refreshDashboardGreeting() {
  const name = typeof getActiveUserName === 'function' ? getActiveUserName() : '';
  setDashboardGreeting(name || null);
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

function startSystemStatsPolling() {
  /* 概览服务器卡片已移除 */
}

function stopSystemStatsPolling() {
  /* 概览服务器卡片已移除 */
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
  refreshDashboardGreeting();
  loadDashboardApp();
  const onDashboard = document.getElementById('page-dashboard')?.classList.contains('active');
  if (onDashboard && typeof loadCentralNotifications === 'function') {
    loadCentralNotifications();
  }
}

function startPresencePolling() {
  /* 概览登录状态已移除 */
}

function stopPresencePolling() {
  /* 概览登录状态已移除 */
}

window.setDashboardHealthBadge = setDashboardHealthBadge;
window.startPresencePolling = startPresencePolling;
window.stopPresencePolling = stopPresencePolling;
window.startSystemStatsPolling = startSystemStatsPolling;
window.stopSystemStatsPolling = stopSystemStatsPolling;
window.startCentralStatusPolling = startCentralStatusPolling;
window.stopCentralStatusPolling = stopCentralStatusPolling;
window.initGuidePage = initGuidePage;

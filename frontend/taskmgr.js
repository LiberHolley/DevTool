// --- 任务管理器（服务器进程/性能/服务） ---

const TASKMGR_POLL_MS = 2500;
const TASKMGR_SETTINGS_KEY = 'devtools_taskmgr_settings';

let taskmgrBound = false;
let taskmgrPollTimer = null;
let taskmgrActiveTab = 'processes';
let taskmgrSort = 'cpu';
let taskmgrFilter = '';
let taskmgrSelectedPid = null;
let taskmgrLoading = false;
let taskmgrLastProcessData = null;
let taskmgrLastServicesData = null;
let taskmgrLastStartupData = null;

function tm(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function loadTaskmgrSettings() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const saved = uiGetGlobal('taskmgr.settings');
      if (saved && typeof saved === 'object') return saved;
    }
    const raw = localStorage.getItem(TASKMGR_SETTINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveTaskmgrSettings() {
  const settings = {
    tab: taskmgrActiveTab,
    sort: taskmgrSort,
    filter: taskmgrFilter,
  };
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('taskmgr.settings', settings);
  }
  localStorage.setItem(TASKMGR_SETTINGS_KEY, JSON.stringify(settings));
}

function applyTaskmgrSettings() {
  const s = loadTaskmgrSettings();
  if (s.tab) taskmgrActiveTab = s.tab;
  if (s.sort) taskmgrSort = s.sort;
  if (s.filter != null) taskmgrFilter = s.filter;
  const filterEl = document.getElementById('taskmgr-filter');
  if (filterEl && s.filter != null) filterEl.value = s.filter;
}

function formatTaskmgrBytes(bytes) {
  if (bytes == null || Number.isNaN(bytes)) return '—';
  if (typeof formatSize === 'function') return formatSize(bytes);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTaskmgrRate(bps) {
  if (bps == null || Number.isNaN(bps)) return '—';
  if (bps < 1000) return `${bps} bps`;
  if (bps < 1000 * 1000) return `${(bps / 1000).toFixed(1)} Kbps`;
  if (bps < 1000 * 1000 * 1000) return `${(bps / (1000 * 1000)).toFixed(1)} Mbps`;
  return `${(bps / (1000 * 1000 * 1000)).toFixed(2)} Gbps`;
}

function setTaskmgrTab(tab) {
  taskmgrActiveTab = tab;
  saveTaskmgrSettings();
  document.querySelectorAll('.taskmgr-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.taskmgr-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.panel === tab);
  });
  void refreshTaskmgr();
}

function setTaskmgrStatus(text, isError = false) {
  const el = document.getElementById('taskmgr-status');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-error', Boolean(isError));
}

function processMatchesFilter(row, filter) {
  if (!filter) return true;
  const q = filter.toLowerCase();
  return (
    String(row.name || '').toLowerCase().includes(q)
    || String(row.pid || '').includes(q)
    || String(row.username || '').toLowerCase().includes(q)
    || String(row.exe || '').toLowerCase().includes(q)
  );
}

function renderProcessRow(row, { showCategory = false } = {}) {
  const selected = taskmgrSelectedPid === row.pid ? ' selected' : '';
  const cat = showCategory
    ? `<td class="taskmgr-col-category">${escapeHtml(tm(`taskmgr.cat.${row.category}`, row.category))}</td>`
    : '';
  return `
    <tr class="taskmgr-row${selected}" data-pid="${row.pid}" data-exe="${escapeAttr(row.exe || '')}">
      <td class="taskmgr-col-name" title="${escapeAttr(row.name)}">${escapeHtml(row.name)}</td>
      ${cat}
      <td class="taskmgr-col-num">${row.cpu_percent != null ? `${row.cpu_percent.toFixed(1)}%` : '—'}</td>
      <td class="taskmgr-col-num">${formatTaskmgrBytes(row.memory_bytes)}</td>
      <td class="taskmgr-col-num">${row.memory_percent != null ? `${row.memory_percent.toFixed(1)}%` : '—'}</td>
      <td class="taskmgr-col-pid">${row.pid ?? '—'}</td>
      <td class="taskmgr-col-user" title="${escapeAttr(row.username || '')}">${escapeHtml(row.username || '—')}</td>
      <td class="taskmgr-col-status">${escapeHtml(row.status || '—')}</td>
    </tr>`;
}

function renderProcessesTab(data) {
  const body = document.getElementById('taskmgr-processes-body');
  const summary = document.getElementById('taskmgr-processes-summary');
  if (!body) return;
  const filter = taskmgrFilter.trim().toLowerCase();
  const groups = data?.groups || {};
  const order = ['apps', 'background', 'windows'];
  const labels = {
    apps: tm('taskmgr.group.apps', '应用'),
    background: tm('taskmgr.group.background', '后台进程'),
    windows: tm('taskmgr.group.windows', 'Windows 进程'),
  };
  let html = '';
  let visible = 0;
  order.forEach((key) => {
    const items = (groups[key] || []).filter((row) => processMatchesFilter(row, filter));
    if (!items.length) return;
    visible += items.length;
    html += `<tr class="taskmgr-group-row"><td colspan="7">${escapeHtml(labels[key])} (${items.length})</td></tr>`;
    html += items.map((row) => renderProcessRow(row)).join('');
  });
  body.innerHTML = html || `<tr><td colspan="7" class="taskmgr-empty">${escapeHtml(tm('taskmgr.noProcesses', '无匹配进程'))}</td></tr>`;
  if (summary && data?.totals) {
    summary.textContent = tm('taskmgr.processSummary', '进程 {count} · CPU {cpu}% · 内存 {mem}')
      .replace('{count}', String(data.totals.count || visible))
      .replace('{cpu}', String(data.totals.cpu_percent ?? '—'))
      .replace('{mem}', formatTaskmgrBytes(data.totals.memory_bytes));
  }
}

function renderDetailsTab(data) {
  const body = document.getElementById('taskmgr-details-body');
  if (!body) return;
  const filter = taskmgrFilter.trim().toLowerCase();
  const rows = (data?.processes || []).filter((row) => processMatchesFilter(row, filter));
  body.innerHTML = rows.length
    ? rows.map((row) => `
      <tr class="taskmgr-row${taskmgrSelectedPid === row.pid ? ' selected' : ''}" data-pid="${row.pid}" data-exe="${escapeAttr(row.exe || '')}">
        <td class="taskmgr-col-name" title="${escapeAttr(row.name)}">${escapeHtml(row.name)}</td>
        <td class="taskmgr-col-pid">${row.pid ?? '—'}</td>
        <td class="taskmgr-col-status">${escapeHtml(row.status || '—')}</td>
        <td class="taskmgr-col-user" title="${escapeAttr(row.username || '')}">${escapeHtml(row.username || '—')}</td>
        <td class="taskmgr-col-num">${row.cpu_percent != null ? `${row.cpu_percent.toFixed(1)}%` : '—'}</td>
        <td class="taskmgr-col-num">${formatTaskmgrBytes(row.memory_bytes)}</td>
        <td class="taskmgr-col-num">${row.threads ?? '—'}</td>
        <td class="taskmgr-col-path" title="${escapeAttr(row.exe || '')}">${escapeHtml(row.exe || '—')}</td>
        <td class="taskmgr-col-path" title="${escapeAttr(row.cmdline || '')}">${escapeHtml(row.cmdline || '—')}</td>
      </tr>`).join('')
    : `<tr><td colspan="9" class="taskmgr-empty">${escapeHtml(tm('taskmgr.noProcesses', '无匹配进程'))}</td></tr>`;
}

function renderPerformanceTab(data) {
  const wrap = document.getElementById('taskmgr-performance-grid');
  if (!wrap || !data) return;
  const cpu = data.cpu || {};
  const mem = data.memory || {};
  const disks = Array.isArray(data.disks) ? data.disks : [];
  const nics = data.network?.nics || [];
  const gpus = Array.isArray(data.gpus) ? data.gpus : [];

  const cards = [
    {
      title: tm('taskmgr.perf.cpu', 'CPU'),
      value: cpu.usage_percent != null ? `${cpu.usage_percent}%` : '—',
      detail: cpu.model || '',
      pct: cpu.usage_percent,
    },
    {
      title: tm('taskmgr.perf.memory', '内存'),
      value: mem.percent != null ? `${mem.percent}%` : '—',
      detail: `${formatTaskmgrBytes(mem.used_bytes)} / ${formatTaskmgrBytes(mem.total_bytes)}`,
      pct: mem.percent,
    },
  ];

  disks.forEach((disk) => {
    if (disk.bitlocker_locked) {
      cards.push({
        title: disk.mount || tm('taskmgr.perf.disk', '磁盘'),
        value: tm('taskmgr.perf.locked', '已锁定'),
        detail: 'BitLocker',
        pct: null,
      });
      return;
    }
    cards.push({
      title: disk.mount || tm('taskmgr.perf.disk', '磁盘'),
      value: disk.percent != null ? `${disk.percent}%` : '—',
      detail: `${formatTaskmgrBytes(disk.used_bytes)} / ${formatTaskmgrBytes(disk.total_bytes)}`,
      pct: disk.percent,
    });
  });

  nics.slice(0, 4).forEach((nic) => {
    cards.push({
      title: nic.name || tm('taskmgr.perf.network', '网络'),
      value: `${formatTaskmgrRate(nic.send_rate_bps)} ↑`,
      detail: `${formatTaskmgrRate(nic.recv_rate_bps)} ↓`,
      pct: null,
    });
  });

  gpus.slice(0, 2).forEach((gpu) => {
    cards.push({
      title: gpu.name || 'GPU',
      value: gpu.usage_percent != null ? `${gpu.usage_percent}%` : '—',
      detail: gpu.memory_total_bytes ? formatTaskmgrBytes(gpu.memory_used_bytes) : (gpu.driver_version || ''),
      pct: gpu.usage_percent,
    });
  });

  wrap.innerHTML = cards.map((card) => {
    const width = card.pct != null ? Math.max(0, Math.min(100, card.pct)) : 0;
    const bar = card.pct != null
      ? `<div class="taskmgr-perf-bar"><div class="taskmgr-perf-fill" style="width:${width}%"></div></div>`
      : '';
    return `
      <div class="taskmgr-perf-card">
        <div class="taskmgr-perf-card-head">
          <span class="taskmgr-perf-title">${escapeHtml(card.title)}</span>
          <span class="taskmgr-perf-value">${escapeHtml(card.value)}</span>
        </div>
        ${bar}
        <div class="taskmgr-perf-detail">${escapeHtml(card.detail || '')}</div>
      </div>`;
  }).join('');

  const uptimeEl = document.getElementById('taskmgr-performance-uptime');
  if (uptimeEl) {
    uptimeEl.textContent = data.uptime
      ? `${tm('taskmgr.perf.uptime', '运行时间')} ${new Date(data.uptime).toLocaleString()}`
      : '';
  }
}

function renderServicesTab(data) {
  const body = document.getElementById('taskmgr-services-body');
  if (!body) return;
  const filter = taskmgrFilter.trim().toLowerCase();
  const rows = (data?.services || []).filter((row) => {
    if (!filter) return true;
    return (
      String(row.display_name || '').toLowerCase().includes(filter)
      || String(row.name || '').toLowerCase().includes(filter)
      || String(row.status || '').toLowerCase().includes(filter)
    );
  });
  body.innerHTML = rows.length
    ? rows.map((row) => `
      <tr>
        <td class="taskmgr-col-name" title="${escapeAttr(row.display_name || row.name)}">${escapeHtml(row.display_name || row.name || '—')}</td>
        <td>${escapeHtml(row.name || '—')}</td>
        <td>${escapeHtml(row.status || '—')}</td>
        <td>${escapeHtml(row.start_type || '—')}</td>
        <td class="taskmgr-col-pid">${row.pid || '—'}</td>
      </tr>`).join('')
    : `<tr><td colspan="5" class="taskmgr-empty">${escapeHtml(tm('taskmgr.noServices', '无匹配服务'))}</td></tr>`;
}

function renderStartupTab(data) {
  const body = document.getElementById('taskmgr-startup-body');
  if (!body) return;
  const filter = taskmgrFilter.trim().toLowerCase();
  const rows = (data?.items || []).filter((row) => {
    if (!filter) return true;
    return (
      String(row.name || '').toLowerCase().includes(filter)
      || String(row.command || '').toLowerCase().includes(filter)
      || String(row.location || '').toLowerCase().includes(filter)
    );
  });
  body.innerHTML = rows.length
    ? rows.map((row) => `
      <tr>
        <td class="taskmgr-col-name" title="${escapeAttr(row.name)}">${escapeHtml(row.name || '—')}</td>
        <td class="taskmgr-col-path" title="${escapeAttr(row.command)}">${escapeHtml(row.command || '—')}</td>
        <td>${escapeHtml(row.location || '—')}</td>
        <td>${escapeHtml(row.user || '—')}</td>
      </tr>`).join('')
    : `<tr><td colspan="4" class="taskmgr-empty">${escapeHtml(tm('taskmgr.noStartup', '无匹配启动项'))}</td></tr>`;
}

function renderUsersTab(data) {
  const body = document.getElementById('taskmgr-users-body');
  if (!body) return;
  const rows = data?.sessions || [];
  body.innerHTML = rows.length
    ? rows.map((row) => `
      <tr>
        <td>${escapeHtml(row.user || '—')}</td>
        <td>${escapeHtml(row.auth_package || '—')}</td>
        <td>${escapeHtml(row.logon_id != null ? String(row.logon_id) : '—')}</td>
        <td>${escapeHtml(row.started ? String(row.started) : '—')}</td>
      </tr>`).join('')
    : `<tr><td colspan="4" class="taskmgr-empty">${escapeHtml(tm('taskmgr.noUsers', '无会话信息'))}</td></tr>`;
}

async function refreshTaskmgr() {
  if (taskmgrLoading || !document.getElementById('page-taskmgr')?.classList.contains('active')) return;
  taskmgrLoading = true;
  setTaskmgrStatus(tm('taskmgr.refreshing', '刷新中…'));
  try {
    if (taskmgrActiveTab === 'processes' || taskmgrActiveTab === 'details') {
      const data = await api(`/taskmgr/processes?sort=${encodeURIComponent(taskmgrSort)}`);
      taskmgrLastProcessData = data;
      if (taskmgrActiveTab === 'processes') renderProcessesTab(data);
      if (taskmgrActiveTab === 'details') renderDetailsTab(data);
    } else if (taskmgrActiveTab === 'performance') {
      renderPerformanceTab(await api('/taskmgr/performance'));
    } else if (taskmgrActiveTab === 'services') {
      taskmgrLastServicesData = await api('/taskmgr/services');
      renderServicesTab(taskmgrLastServicesData);
    } else if (taskmgrActiveTab === 'startup') {
      taskmgrLastStartupData = await api('/taskmgr/startup');
      renderStartupTab(taskmgrLastStartupData);
    } else if (taskmgrActiveTab === 'users') {
      renderUsersTab(await api('/taskmgr/users'));
    }
    setTaskmgrStatus('');
  } catch (e) {
    setTaskmgrStatus(e.message || String(e), true);
  } finally {
    taskmgrLoading = false;
  }
}

function selectTaskmgrRow(rowEl) {
  taskmgrSelectedPid = rowEl?.dataset?.pid ? parseInt(rowEl.dataset.pid, 10) : null;
  document.querySelectorAll('#page-taskmgr .taskmgr-row').forEach((el) => {
    el.classList.toggle('selected', el === rowEl);
  });
}

async function endTaskmgrProcess(force = false) {
  if (!taskmgrSelectedPid) {
    await showAlert(tm('taskmgr.selectProcess', '请先选择进程'));
    return;
  }
  const ok = await showConfirm(
    force
      ? tm('taskmgr.endTaskForceConfirm', '强制结束进程 {pid}？').replace('{pid}', String(taskmgrSelectedPid))
      : tm('taskmgr.endTaskConfirm', '结束进程 {pid}？').replace('{pid}', String(taskmgrSelectedPid))
  );
  if (!ok) return;
  try {
    await api(`/taskmgr/processes/${taskmgrSelectedPid}/terminate?force=${force ? 'true' : 'false'}`, { method: 'POST' });
    taskmgrSelectedPid = null;
    await refreshTaskmgr();
  } catch (e) {
    await showAlert(`${tm('taskmgr.endTaskFailed', '结束进程失败')}: ${e.message}`);
  }
}

async function openTaskmgrProcessLocation() {
  const row = document.querySelector(`#page-taskmgr .taskmgr-row.selected`);
  const exe = row?.dataset?.exe;
  if (!exe) {
    await showAlert(tm('taskmgr.noExePath', '该进程没有可打开的路径'));
    return;
  }
  const folder = exe.replace(/[/\\][^/\\]+$/, '');
  try {
    await api('/files/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folder }),
    });
  } catch (e) {
    await showAlert(`${tm('taskmgr.openLocationFailed', '打开位置失败')}: ${e.message}`);
  }
}

function startTaskmgrPolling() {
  stopTaskmgrPolling();
  taskmgrPollTimer = setInterval(() => { void refreshTaskmgr(); }, TASKMGR_POLL_MS);
}

function stopTaskmgrPolling() {
  if (taskmgrPollTimer) {
    clearInterval(taskmgrPollTimer);
    taskmgrPollTimer = null;
  }
}

function bindTaskmgrEvents() {
  if (taskmgrBound) return;
  taskmgrBound = true;

  document.querySelectorAll('.taskmgr-tab').forEach((btn) => {
    btn.addEventListener('click', () => setTaskmgrTab(btn.dataset.tab));
  });

  document.getElementById('taskmgr-refresh-btn')?.addEventListener('click', () => { void refreshTaskmgr(); });
  document.getElementById('taskmgr-end-task-btn')?.addEventListener('click', () => { void endTaskmgrProcess(false); });
  document.getElementById('taskmgr-end-task-tree-btn')?.addEventListener('click', () => { void endTaskmgrProcess(true); });
  document.getElementById('taskmgr-open-location-btn')?.addEventListener('click', () => { void openTaskmgrProcessLocation(); });

  document.getElementById('taskmgr-sort')?.addEventListener('change', (e) => {
    taskmgrSort = e.target.value || 'cpu';
    saveTaskmgrSettings();
    void refreshTaskmgr();
  });

  document.getElementById('taskmgr-filter')?.addEventListener('input', (e) => {
    taskmgrFilter = e.target.value || '';
    saveTaskmgrSettings();
    if (taskmgrActiveTab === 'processes' && taskmgrLastProcessData) renderProcessesTab(taskmgrLastProcessData);
    if (taskmgrActiveTab === 'details' && taskmgrLastProcessData) renderDetailsTab(taskmgrLastProcessData);
    if (taskmgrActiveTab === 'services' && taskmgrLastServicesData) renderServicesTab(taskmgrLastServicesData);
    if (taskmgrActiveTab === 'startup' && taskmgrLastStartupData) renderStartupTab(taskmgrLastStartupData);
  });

  document.querySelectorAll('#page-taskmgr .taskmgr-table-body').forEach((body) => {
    body.addEventListener('click', (e) => {
      const row = e.target.closest('.taskmgr-row');
      if (!row) return;
      selectTaskmgrRow(row);
    });
    body.addEventListener('dblclick', (e) => {
      const row = e.target.closest('.taskmgr-row');
      if (!row) return;
      selectTaskmgrRow(row);
      void openTaskmgrProcessLocation();
    });
  });
}

function initTaskmgrPage() {
  bindTaskmgrEvents();
  applyTaskmgrSettings();
  document.querySelectorAll('.taskmgr-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === taskmgrActiveTab);
  });
  document.querySelectorAll('.taskmgr-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.panel === taskmgrActiveTab);
  });
  const sortEl = document.getElementById('taskmgr-sort');
  if (sortEl) sortEl.value = taskmgrSort;
  startTaskmgrPolling();
  void refreshTaskmgr();
}

window.initTaskmgrPage = initTaskmgrPage;
window.stopTaskmgrPolling = stopTaskmgrPolling;

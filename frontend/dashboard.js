// --- 概览：本机硬件与资源占用 ---

const SYSTEM_STATS_POLL_MS = 4000;
let systemStatsTimer = null;
let systemStatsLoading = false;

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

function usageBarClass(percent) {
  if (percent == null) return '';
  if (percent >= 90) return 'critical';
  if (percent >= 75) return 'warning';
  return '';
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

function renderSystemStats(data) {
  const hardware = document.getElementById('system-hardware-grid');
  const usageList = document.getElementById('system-usage-list');
  const updated = document.getElementById('system-stats-updated');
  if (!hardware || !usageList) return;

  const cpu = data.cpu || {};
  const mem = data.memory || {};
  const gpus = data.gpus || [];

  hardware.innerHTML = `
    <div class="info-item">
      <label>主机名</label>
      <span>${escapeHtml(data.hostname || '—')}</span>
    </div>
    <div class="info-item">
      <label>操作系统</label>
      <span>${escapeHtml(data.os || '—')}</span>
    </div>
    <div class="info-item">
      <label>处理器</label>
      <span title="${escapeAttr(cpu.model || '')}">${escapeHtml(cpu.model || '—')}</span>
    </div>
    <div class="info-item">
      <label>CPU 核心</label>
      <span>${cpu.cores_physical || '—'} 物理 / ${cpu.cores_logical || '—'} 逻辑</span>
    </div>
    <div class="info-item">
      <label>内存容量</label>
      <span>${formatBytes(mem.total_bytes)}</span>
    </div>
    <div class="info-item system-gpu-item">
      <label>显卡</label>
      <span class="system-gpu-names">${gpus.length
        ? gpus.map((g) => escapeHtml(g.name)).join('<br>')
        : '—'}</span>
    </div>
  `;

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
    usageRows.push(renderUsageBar(
      `磁盘 ${disk.mount}`,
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
      errEl.textContent = `无法获取系统信息: ${e.message}`;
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

function updateDashboard() {
  if (typeof updateNoteCount === 'function') updateNoteCount();
  if (document.getElementById('page-dashboard')?.classList.contains('active')) {
    loadSystemStats();
  }
}

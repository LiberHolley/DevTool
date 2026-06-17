// --- 启动台 · 系统工具 ---

/** 环境变量管理暂不可用（修改系统/用户环境变量风险较高） */
const SYSTEM_ENV_TOOL_DISABLED = true;

const SYSTEM_TOOLS = [
  {
    id: 'sys_env',
    titleKey: 'launchpad.systemEnv',
    title: '环境变量管理',
    subtitleKey: 'launchpad.systemEnvHint',
    subtitle: '查看与编辑环境变量',
    disabledHintKey: 'launchpad.systemEnvDisabled',
    disabledHint: '暂不可用',
    icon: 'env',
    action: 'env',
    disabled: SYSTEM_ENV_TOOL_DISABLED,
  },
  {
    id: 'sys_lan',
    titleKey: 'launchpad.systemLan',
    title: '局域网设备发现',
    subtitleKey: 'launchpad.systemLanHint',
    subtitle: '扫描局域网在线设备',
    icon: 'lan',
    action: 'lan',
  },
];

let systemToolsBound = false;
let systemEnvScope = 'user';
let systemEnvItems = [];
let systemEnvEditingName = null;
let systemEnvFormVisible = false;

function sysT(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function systemTileHtml(item) {
  const disabled = item.disabled === true;
  const title = item.titleKey ? sysT(item.titleKey, item.title) : item.title;
  const subtitle = disabled && item.disabledHintKey
    ? sysT(item.disabledHintKey, item.disabledHint || '暂不可用')
    : (item.subtitleKey ? sysT(item.subtitleKey, item.subtitle || '') : (item.subtitle || ''));
  const iconInner = typeof launchpadIconHtml === 'function'
    ? launchpadIconHtml(item.icon, title)
    : `<span class="launchpad-icon launchpad-icon-lg launchpad-icon-${escapeAttr(item.icon)}">${escapeHtml(title.charAt(0))}</span>`;

  return `
    <div class="launchpad-tile launchpad-tile-system${disabled ? ' launchpad-tile-disabled' : ''}"
         data-system-action="${escapeAttr(item.action)}"
         ${disabled ? 'data-system-disabled="1"' : ''}
         title="${escapeAttr(subtitle || title)}">
      <button type="button" class="launchpad-tile-btn" ${disabled ? 'disabled aria-disabled="true"' : ''}>
        ${iconInner}
        <span class="launchpad-tile-title">${escapeHtml(title)}</span>
        ${subtitle ? `<span class="launchpad-tile-sub">${escapeHtml(subtitle)}</span>` : ''}
      </button>
    </div>`;
}

function renderSystemGrid(gridEl, options = {}) {
  const grid = gridEl || document.getElementById('launchpad-system-grid');
  if (!grid) return;
  const preview = options.preview === true;
  grid.innerHTML = SYSTEM_TOOLS.map((item) => systemTileHtml(item)).join('');

  grid.querySelectorAll('.launchpad-tile-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tile = btn.closest('.launchpad-tile');
      if (tile?.dataset.systemDisabled === '1') return;
      const action = tile?.dataset.systemAction;
      if (action === 'env') openSystemEnvModal();
      else if (action === 'lan') openSystemLanModal();
      if (preview && typeof hideLaunchpadHoverPanel === 'function') hideLaunchpadHoverPanel();
    });
  });
}

function bindSystemModalClose(modalId, attr) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.querySelectorAll(`[${attr}]`).forEach((el) => {
    el.addEventListener('click', () => modal.classList.add('hidden'));
  });
}

function openSystemEnvModal() {
  if (SYSTEM_ENV_TOOL_DISABLED) return;
  const modal = document.getElementById('system-env-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  hideSystemEnvForm();
  loadSystemEnvVars();
}

function openSystemLanModal() {
  const modal = document.getElementById('system-lan-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
}

function setSystemEnvStatus(text, isError) {
  const el = document.getElementById('system-env-status');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-error', Boolean(isError));
}

function setSystemLanStatus(text, isError) {
  const el = document.getElementById('system-lan-status');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-error', Boolean(isError));
}

function hideSystemEnvForm() {
  systemEnvEditingName = null;
  systemEnvFormVisible = false;
  const form = document.getElementById('system-env-form');
  if (form) form.classList.add('hidden');
}

function showSystemEnvForm(mode, item) {
  systemEnvFormVisible = true;
  const form = document.getElementById('system-env-form');
  const titleEl = document.getElementById('system-env-form-title');
  const nameEl = document.getElementById('system-env-form-name');
  const valueEl = document.getElementById('system-env-form-value');
  if (!form || !nameEl || !valueEl) return;

  systemEnvEditingName = mode === 'edit' && item ? item.name : null;
  if (titleEl) {
    titleEl.textContent = mode === 'edit'
      ? sysT('system.envEdit', '编辑变量')
      : sysT('system.envAdd', '添加变量');
  }
  nameEl.value = item?.name || '';
  nameEl.readOnly = mode === 'edit';
  valueEl.value = item?.value ?? '';
  form.classList.remove('hidden');
  nameEl.focus();
}

function getSystemEnvFilter() {
  return (document.getElementById('system-env-search')?.value || '').trim().toLowerCase();
}

function renderSystemEnvTable() {
  const tbody = document.getElementById('system-env-tbody');
  if (!tbody) return;

  const filter = getSystemEnvFilter();
  const rows = systemEnvItems.filter((item) => {
    if (!filter) return true;
    return item.name.toLowerCase().includes(filter) || String(item.value).toLowerCase().includes(filter);
  });

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="3" class="system-tool-empty">${escapeHtml(sysT('system.envEmpty', '暂无环境变量'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((item) => {
    const value = String(item.value ?? '');
    const shortVal = value.length > 120 ? `${value.slice(0, 120)}…` : value;
    return `
      <tr data-env-name="${escapeAttr(item.name)}">
        <td class="system-env-name">${escapeHtml(item.name)}</td>
        <td class="system-env-value" title="${escapeAttr(value)}">${escapeHtml(shortVal)}</td>
        <td class="system-tool-actions">
          <button type="button" class="btn btn-xs" data-env-copy="${escapeAttr(item.name)}" title="${escapeAttr(sysT('common.copy', '复制'))}">⧉</button>
          <button type="button" class="btn btn-xs" data-env-edit="${escapeAttr(item.name)}" title="${escapeAttr(sysT('launchpad.editShortcut', '编辑'))}">✎</button>
          <button type="button" class="btn btn-xs btn-danger" data-env-delete="${escapeAttr(item.name)}" title="${escapeAttr(sysT('common.delete', '删除'))}">×</button>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-env-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.envCopy;
      const item = systemEnvItems.find((x) => x.name === name);
      if (!item) return;
      try {
        await navigator.clipboard.writeText(String(item.value ?? ''));
        setSystemEnvStatus(sysT('system.envCopied', '已复制到剪贴板'), false);
      } catch {
        setSystemEnvStatus(sysT('system.envCopyFailed', '复制失败'), true);
      }
    });
  });

  tbody.querySelectorAll('[data-env-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.envEdit;
      const item = systemEnvItems.find((x) => x.name === name);
      if (item) showSystemEnvForm('edit', item);
    });
  });

  tbody.querySelectorAll('[data-env-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.envDelete;
      const ok = typeof showConfirm === 'function'
        ? await showConfirm(sysT('system.envDeleteConfirm', '删除此环境变量？'), { title: name })
        : window.confirm(`${sysT('system.envDeleteConfirm', '删除此环境变量？')}\n${name}`);
      if (!ok) return;
      try {
        await api('/system/env', { method: 'DELETE', body: { scope: systemEnvScope, name } });
        await loadSystemEnvVars();
        setSystemEnvStatus(sysT('system.envDeleted', '已删除'), false);
      } catch (e) {
        setSystemEnvStatus(e.message, true);
      }
    });
  });
}

async function loadSystemEnvVars() {
  const tbody = document.getElementById('system-env-tbody');
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="3" class="system-tool-empty">${escapeHtml(sysT('common.loading', '加载中...'))}</td></tr>`;
  }
  setSystemEnvStatus('', false);

  try {
    const data = await api(`/system/env?scope=${encodeURIComponent(systemEnvScope)}`);
    systemEnvItems = Array.isArray(data.items) ? data.items : [];
    renderSystemEnvTable();
    setSystemEnvStatus(`${sysT('system.envCount', '共')} ${data.count ?? systemEnvItems.length} ${sysT('system.envCountSuffix', '项')}`, false);
  } catch (e) {
    systemEnvItems = [];
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="3" class="system-tool-empty is-error">${escapeHtml(e.message)}</td></tr>`;
    }
    setSystemEnvStatus(e.message, true);
  }
}

async function submitSystemEnvForm(e) {
  e.preventDefault();
  const nameEl = document.getElementById('system-env-form-name');
  const valueEl = document.getElementById('system-env-form-value');
  const name = (nameEl?.value || '').trim();
  const value = valueEl?.value ?? '';
  if (!name) return;

  try {
    await api('/system/env', {
      method: 'POST',
      body: { scope: systemEnvScope, name, value },
    });
    hideSystemEnvForm();
    await loadSystemEnvVars();
    setSystemEnvStatus(systemEnvEditingName ? sysT('system.envUpdated', '已更新') : sysT('system.envAdded', '已添加'), false);
  } catch (err) {
    setSystemEnvStatus(err.message, true);
  }
}

function renderSystemLanInterfaces(interfaces) {
  const wrap = document.getElementById('system-lan-interfaces');
  if (!wrap) return;
  const list = Array.isArray(interfaces) ? interfaces : [];
  if (!list.length) {
    wrap.innerHTML = '';
    return;
  }
  wrap.innerHTML = `
    <div class="system-lan-if-list">
      ${list.map((item) => `
        <span class="system-lan-if-chip">
          ${escapeHtml(item.name || '')}: ${escapeHtml(item.ip || '')}${item.netmask ? ` / ${escapeHtml(item.netmask)}` : ''}
        </span>`).join('')}
    </div>`;
}

function renderSystemLanTable(devices) {
  const tbody = document.getElementById('system-lan-tbody');
  if (!tbody) return;
  const rows = Array.isArray(devices) ? devices : [];

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="system-tool-empty">${escapeHtml(sysT('system.lanNoDevices', '未发现设备'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((item) => `
    <tr>
      <td>${escapeHtml(item.ip || '—')}</td>
      <td class="system-lan-mac">${escapeHtml(item.mac || '—')}</td>
      <td>${escapeHtml(item.hostname || '—')}</td>
      <td>${escapeHtml(item.interface || '—')}</td>
      <td>${escapeHtml(item.state || item.source || '—')}</td>
    </tr>`).join('');
}

async function runSystemLanScan() {
  const btn = document.getElementById('system-lan-scan');
  const pingSweep = document.getElementById('system-lan-ping-sweep')?.checked !== false;
  const tbody = document.getElementById('system-lan-tbody');
  if (btn) btn.disabled = true;
  setSystemLanStatus(sysT('system.lanScanning', '正在扫描...'), false);
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="5" class="system-tool-empty">${escapeHtml(sysT('system.lanScanning', '正在扫描...'))}</td></tr>`;
  }

  try {
    const data = await api(`/system/lan/scan?ping_sweep=${pingSweep ? 'true' : 'false'}`, { method: 'POST' });
    renderSystemLanInterfaces(data.interfaces);
    renderSystemLanTable(data.devices);
    const ms = data.duration_ms != null ? ` · ${data.duration_ms} ms` : '';
    setSystemLanStatus(`${sysT('system.lanFound', '发现')} ${data.count ?? 0} ${sysT('system.lanDeviceSuffix', '台设备')}${ms}`, false);
  } catch (e) {
    renderSystemLanTable([]);
    setSystemLanStatus(e.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function bindSystemTools() {
  if (systemToolsBound) return;
  systemToolsBound = true;

  bindSystemModalClose('system-env-modal', 'data-close-system-env');
  bindSystemModalClose('system-lan-modal', 'data-close-system-lan');

  document.querySelectorAll('.system-env-scope').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.system-env-scope').forEach((el) => el.classList.remove('active'));
      btn.classList.add('active');
      systemEnvScope = btn.dataset.envScope || 'user';
      hideSystemEnvForm();
      loadSystemEnvVars();
    });
  });

  document.getElementById('system-env-search')?.addEventListener('input', () => renderSystemEnvTable());
  document.getElementById('system-env-refresh')?.addEventListener('click', () => loadSystemEnvVars());
  document.getElementById('system-env-add')?.addEventListener('click', () => showSystemEnvForm('add'));
  document.getElementById('system-env-form-cancel')?.addEventListener('click', hideSystemEnvForm);
  document.getElementById('system-env-form')?.addEventListener('submit', submitSystemEnvForm);
  document.getElementById('system-lan-scan')?.addEventListener('click', runSystemLanScan);
}

function initSystemTools() {
  bindSystemTools();
  renderSystemGrid(document.getElementById('launchpad-system-grid'));
}

window.renderSystemGrid = renderSystemGrid;
window.initSystemTools = initSystemTools;

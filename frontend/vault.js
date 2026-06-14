// --- 全局密码库（加密存储，主密码解锁） ---

let vaultToken = null;
let vaultEntries = [];
let vaultInitialized = false;
let vaultPageBound = false;
const vaultSaveTimers = new Map();

/** 添加字段时的预设标识 */
const VAULT_FIELD_PRESETS = [
  '账号',
  '密码',
  '手机号',
  '邮箱',
  '网址',
  '用户名',
  'API Key',
  '备注',
];

function vaultApi(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (vaultToken) headers['X-Vault-Token'] = vaultToken;
  return api(path, { ...options, headers });
}

function updateVaultSidebarStatus(text, state = '') {
  const el = document.getElementById('vault-sidebar-status');
  if (!el) return;
  el.textContent = text;
  el.className = 'nav-item-meta' + (state ? ` ${state}` : '');
}

async function refreshVaultStatus() {
  if (!getSessionToken()) {
    updateVaultSidebarStatus('未登录', 'vault-error');
    return null;
  }
  try {
    const status = await api('/vault/status');
    vaultInitialized = status.initialized;
    if (status.initialized) {
      updateVaultSidebarStatus('已锁定', 'vault-locked');
    } else {
      updateVaultSidebarStatus('未设置', 'vault-setup');
    }
    return status;
  } catch {
    updateVaultSidebarStatus('连接失败', 'vault-error');
    return null;
  }
}

function resetVaultUnlockForm() {
  const input = document.getElementById('vault-master-input');
  const newPwd = document.getElementById('vault-master-new');
  const confirm = document.getElementById('vault-master-confirm');
  if (input) input.value = '';
  if (newPwd) newPwd.value = '';
  if (confirm) confirm.value = '';
  setVaultLockError('');
}

function clearVaultTableDom() {
  const tbody = document.getElementById('vault-table-body');
  const empty = document.getElementById('vault-empty');
  const table = tbody?.closest('table');
  if (tbody) tbody.innerHTML = '';
  if (empty) empty.classList.add('hidden');
  if (table) table.classList.add('hidden');
}

async function clearVaultSession(lockServer = true) {
  if (lockServer && vaultToken) {
    try {
      await vaultApi('/vault/lock', { method: 'POST' });
    } catch {
      /* 会话可能已过期 */
    }
  }
  vaultToken = null;
  vaultEntries = [];
  vaultSaveTimers.clear();
  clearVaultTableDom();
  document.getElementById('vault-master-modal')?.classList.add('hidden');
}

async function lockVaultOnLeave() {
  await clearVaultSession(true);
  if (vaultInitialized) {
    showVaultLockPanel('unlock');
    resetVaultUnlockForm();
  } else {
    hideVaultPanels();
  }
  await refreshVaultStatus();
}

function hideVaultPanels() {
  document.getElementById('vault-lock-panel')?.classList.add('hidden');
  document.getElementById('vault-main-panel')?.classList.add('hidden');
}

function showVaultLockPanel(mode = 'unlock') {
  document.getElementById('vault-lock-panel').classList.remove('hidden');
  document.getElementById('vault-main-panel').classList.add('hidden');

  const isSetup = mode === 'setup';
  document.getElementById('vault-setup-fields').classList.toggle('hidden', !isSetup);
  document.getElementById('vault-unlock-fields').classList.toggle('hidden', isSetup);

  const masterInput = document.getElementById('vault-master-input');
  const masterNew = document.getElementById('vault-master-new');
  const masterConfirm = document.getElementById('vault-master-confirm');
  if (masterInput) masterInput.disabled = isSetup;
  if (masterNew) masterNew.disabled = !isSetup;
  if (masterConfirm) masterConfirm.disabled = !isSetup;

  document.getElementById('vault-lock-title').textContent = isSetup ? '初始化密码库' : '解锁密码库';
  document.getElementById('vault-lock-desc').textContent = isSetup
    ? '首次使用请设置主密码，用于加密本地密码库'
    : '输入主密码以查看和管理各平台账号密码';
  document.getElementById('vault-lock-submit').textContent = isSetup ? '创建并解锁' : '解锁';
  document.getElementById('vault-lock-error').classList.add('hidden');
}

function showVaultMainPanel() {
  document.getElementById('vault-lock-panel').classList.add('hidden');
  document.getElementById('vault-main-panel').classList.remove('hidden');
}

function setVaultLockError(msg) {
  const el = document.getElementById('vault-lock-error');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

function collectEntryPayload(entryId) {
  const nameEl = document.querySelector(`.vault-name-input[data-entry-id="${entryId}"]`);
  const notesEl = document.querySelector(`.vault-notes-input[data-entry-id="${entryId}"]`);
  const fieldRows = document.querySelectorAll(`tr[data-entry-id="${entryId}"][data-field-id]`);
  const fields = [];
  fieldRows.forEach(row => {
    const label = row.querySelector('[data-field="label"]')?.value ?? '';
    const value = row.querySelector('[data-field="value"]')?.value ?? '';
    fields.push({
      id: row.dataset.fieldId,
      label,
      value,
    });
  });
  return {
    name: (nameEl?.value || '').trim() || '未命名',
    notes: notesEl?.value || '',
    fields,
  };
}

function scheduleVaultEntrySave(entryId) {
  clearTimeout(vaultSaveTimers.get(entryId));
  vaultSaveTimers.set(entryId, setTimeout(() => saveVaultEntry(entryId), 400));
}

async function saveVaultEntry(entryId) {
  clearTimeout(vaultSaveTimers.get(entryId));
  vaultSaveTimers.delete(entryId);
  const body = collectEntryPayload(entryId);
  try {
    const updated = await vaultApi(`/vault/entries/${entryId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const idx = vaultEntries.findIndex(e => e.id === entryId);
    if (idx >= 0) vaultEntries[idx] = updated;
    if (vaultToken) {
      updateVaultSidebarStatus(`${vaultEntries.length} 条 · 已解锁`, 'vault-unlocked');
    }
  } catch (err) {
    console.error('保存密码条目失败:', err);
  }
}

async function addVaultEntry() {
  try {
    await vaultApi('/vault/entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '新密码',
        notes: '',
        fields: [
          { label: '账号', value: '' },
          { label: '密码', value: '' },
        ],
      }),
    });
    await loadVaultEntries();
  } catch (err) {
    alert(err.message);
  }
}

async function addVaultFieldRow(entryId, label = '新字段') {
  const entry = vaultEntries.find(e => e.id === entryId);
  if (!entry) return;

  const trimmedLabel = (label || '').trim() || '新字段';
  if (entry.fields?.some(f => (f.label || '').trim() === trimmedLabel)) {
    alert(`已有「${trimmedLabel}」字段`);
    return;
  }

  await saveVaultEntry(entryId);
  const fields = [...(entry.fields || []), { label: trimmedLabel, value: '' }];
  try {
    await vaultApi(`/vault/entries/${entryId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: entry.name,
        notes: entry.notes || '',
        fields,
      }),
    });
    await loadVaultEntries();
  } catch (err) {
    alert(err.message);
  }
}

async function removeVaultFieldRow(entryId, fieldId) {
  const entry = vaultEntries.find(e => e.id === entryId);
  if (!entry || !entry.fields || entry.fields.length <= 1) return;
  const fields = entry.fields.filter(f => f.id !== fieldId);
  try {
    await vaultApi(`/vault/entries/${entryId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: entry.name,
        notes: entry.notes || '',
        fields,
      }),
    });
    await loadVaultEntries();
  } catch (err) {
    alert(err.message);
  }
}

async function deleteVaultEntry(entryId) {
  const entry = vaultEntries.find(e => e.id === entryId);
  if (!entry) return;
  const label = entry.name || '未命名';
  if (!confirm(`确定删除「${label}」？`)) return;
  try {
    await vaultApi(`/vault/entries/${entryId}`, { method: 'DELETE' });
    await loadVaultEntries();
  } catch (err) {
    alert(err.message);
  }
}

async function copyVaultText(text, btn) {
  try {
    await navigator.clipboard.writeText(text || '');
    if (btn) {
      btn.title = '已复制';
      setTimeout(() => { btn.title = '复制'; }, 1500);
    }
  } catch {
    alert('复制失败');
  }
}

function bindVaultPageEvents() {
  if (vaultPageBound) return;
  vaultPageBound = true;

  document.getElementById('vault-unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const isSetup = !vaultInitialized;
    try {
      if (isSetup) {
        const pwd = document.getElementById('vault-master-new').value;
        const confirm = document.getElementById('vault-master-confirm').value;
        if (pwd.length < 6) {
          setVaultLockError('主密码至少 6 个字符');
          return;
        }
        if (pwd !== confirm) {
          setVaultLockError('两次输入的主密码不一致');
          return;
        }
        const res = await api('/vault/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ master_password: pwd }),
        });
        vaultToken = res.token;
        vaultInitialized = true;
      } else {
        const pwd = document.getElementById('vault-master-input').value;
        if (!pwd) {
          setVaultLockError('请输入主密码');
          return;
        }
        const res = await api('/vault/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ master_password: pwd }),
        });
        vaultToken = res.token;
      }
      setVaultLockError('');
      document.getElementById('vault-master-input').value = '';
      document.getElementById('vault-master-new').value = '';
      document.getElementById('vault-master-confirm').value = '';
      await loadVaultEntries();
      showVaultMainPanel();
    } catch (err) {
      setVaultLockError(err.message || '操作失败');
    }
  });

  document.getElementById('vault-lock-btn').addEventListener('click', () => lockVault());
  document.getElementById('vault-add-btn').addEventListener('click', () => addVaultEntry());
  document.getElementById('vault-change-master-btn').addEventListener('click', () => {
    document.getElementById('vault-master-modal').classList.remove('hidden');
    document.getElementById('vault-master-error').classList.add('hidden');
    document.getElementById('vault-master-form').reset();
  });

  document.querySelectorAll('[data-close-vault-master]').forEach(el => {
    el.addEventListener('click', () => document.getElementById('vault-master-modal').classList.add('hidden'));
  });

  document.getElementById('vault-master-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPwd = document.getElementById('vault-master-old').value;
    const newPwd = document.getElementById('vault-master-new2').value;
    const confirm = document.getElementById('vault-master-confirm2').value;
    const errEl = document.getElementById('vault-master-error');
    if (newPwd.length < 6) {
      errEl.textContent = '新主密码至少 6 个字符';
      errEl.classList.remove('hidden');
      return;
    }
    if (newPwd !== confirm) {
      errEl.textContent = '两次输入的新主密码不一致';
      errEl.classList.remove('hidden');
      return;
    }
    try {
      await vaultApi('/vault/change-master', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPwd, new_password: newPwd }),
      });
      document.getElementById('vault-master-modal').classList.add('hidden');
      alert('主密码已修改');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

async function initVaultPage() {
  bindVaultPageEvents();
  await clearVaultSession(true);

  let status;
  try {
    status = await api('/vault/status');
  } catch {
    showVaultLockPanel('unlock');
    setVaultLockError('无法获取密码库状态');
    return;
  }

  if (!status) {
    showVaultLockPanel('unlock');
    return;
  }

  vaultInitialized = status.initialized;

  if (!vaultInitialized) {
    showVaultLockPanel('setup');
    resetVaultUnlockForm();
    const focusEl = document.getElementById('vault-master-new');
    if (focusEl) focusEl.focus();
    return;
  }

  showVaultLockPanel('unlock');
  resetVaultUnlockForm();
  const focusEl = document.getElementById('vault-master-input');
  if (focusEl) focusEl.focus();
}

async function loadVaultEntries() {
  vaultEntries = await vaultApi('/vault/entries');
  renderVaultTable();
  if (vaultToken) {
    updateVaultSidebarStatus(`${vaultEntries.length} 条 · 已解锁`, 'vault-unlocked');
  }
}

function renderVaultTable() {
  const tbody = document.getElementById('vault-table-body');
  const empty = document.getElementById('vault-empty');
  const table = tbody.closest('table');

  if (!vaultEntries.length) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
    table.classList.add('hidden');
    return;
  }

  empty.classList.add('hidden');
  table.classList.remove('hidden');

  const rows = [];
  vaultEntries.forEach(entry => {
    const fields = entry.fields || [];
    const rowspan = fields.length + 1;
    const entryName = escapeAttr(entry.name || '未命名');
    const entryNotes = escapeHtml(entry.notes || '');

    fields.forEach((field, index) => {
      const fieldId = field.id;
      const label = escapeAttr(field.label || '');
      const value = escapeAttr(field.value || '');
      let row = `<tr class="vault-field-row" data-entry-id="${entry.id}" data-field-id="${fieldId}">`;

      if (index === 0) {
        row += `
          <td class="vault-col-name" rowspan="${rowspan}">
            <input type="text" class="vault-cell-input vault-name-input" data-entry-id="${entry.id}"
              value="${entryName}" placeholder="密码名字">
            <button type="button" class="vault-entry-del btn btn-sm btn-danger" data-entry-id="${entry.id}">删除</button>
          </td>`;
      }

      row += `
        <td class="vault-col-label">
          <input type="text" class="vault-cell-input" data-field="label" value="${label}" placeholder="标识">
        </td>
        <td class="vault-col-value">
          <div class="vault-value-wrap">
            <input type="text" class="vault-cell-input vault-value-input" data-field="value" value="${value}" placeholder="内容">
            <button type="button" class="vault-copy-btn btn btn-sm" title="复制内容" data-copy="${value}">复制</button>
            ${fields.length > 1 ? `<button type="button" class="vault-field-del btn-icon danger" title="删除此行" data-entry-id="${entry.id}" data-field-id="${fieldId}">×</button>` : ''}
          </div>
        </td>`;

      if (index === 0) {
        row += `
          <td class="vault-col-notes" rowspan="${rowspan}">
            <textarea class="vault-cell-input vault-notes-input" data-entry-id="${entry.id}"
              placeholder="备注">${entryNotes}</textarea>
          </td>`;
      }

      row += '</tr>';
      rows.push(row);
    });

    rows.push(`
      <tr class="vault-add-field-row" data-entry-id="${entry.id}">
        <td class="vault-col-label">
          <select class="vault-add-field-select input" data-entry-id="${entry.id}" aria-label="添加字段">
            <option value="">+ 添加字段…</option>
            ${VAULT_FIELD_PRESETS.map(p => `<option value="${escapeAttr(p)}">${escapeHtml(p)}</option>`).join('')}
            <option value="__custom__">自定义…</option>
          </select>
        </td>
        <td class="vault-col-value"></td>
      </tr>
    `);
  });

  tbody.innerHTML = rows.join('');

  tbody.querySelectorAll('.vault-name-input, .vault-notes-input, [data-field="label"], [data-field="value"]').forEach(el => {
    const entryId = el.dataset.entryId || el.closest('[data-entry-id]')?.dataset.entryId;
    el.addEventListener('input', () => {
      if (entryId) scheduleVaultEntrySave(entryId);
    });
    el.addEventListener('blur', () => {
      if (entryId) saveVaultEntry(entryId);
    });
  });

  tbody.querySelectorAll('.vault-copy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = btn.closest('tr');
      const valueEl = row?.querySelector('[data-field="value"]');
      copyVaultText(valueEl?.value || btn.dataset.copy || '', btn);
    });
  });

  tbody.querySelectorAll('.vault-add-field-select').forEach(sel => {
    sel.addEventListener('change', () => {
      const value = sel.value;
      if (!value) return;
      const entryId = sel.dataset.entryId;
      sel.value = '';
      if (value === '__custom__') {
        const custom = prompt('自定义字段名称', '新字段');
        if (custom === null) return;
        addVaultFieldRow(entryId, custom.trim() || '新字段');
      } else {
        addVaultFieldRow(entryId, value);
      }
    });
  });

  tbody.querySelectorAll('.vault-field-del').forEach(btn => {
    btn.addEventListener('click', () => removeVaultFieldRow(btn.dataset.entryId, btn.dataset.fieldId));
  });

  tbody.querySelectorAll('.vault-entry-del').forEach(btn => {
    btn.addEventListener('click', () => deleteVaultEntry(btn.dataset.entryId));
  });
}

async function lockVault() {
  await lockVaultOnLeave();
}

whenUserSessionReady().then(() => {
  refreshVaultStatus();
  setInterval(() => {
    if (getSessionToken()) refreshVaultStatus();
  }, 60000);
});

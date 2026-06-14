// --- 全局密码库（加密存储，密码库独立密码解锁） ---

let vaultToken = null;
let vaultEntries = [];
let vaultInitialized = false;
let vaultPageBound = false;
const vaultSaveTimers = new Map();
let vaultDragGroup = null;
let vaultFieldMenuEl = null;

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

function getVaultTable() {
  return document.querySelector('#page-vault .vault-table');
}

function vaultApi(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (vaultToken) headers['X-Vault-Token'] = vaultToken;
  return api(path, { ...options, headers });
}

function updateVaultSidebarStatusUnlocked(count) {
  const el = document.getElementById('vault-sidebar-status');
  if (!el) return;
  el.dataset.i18nStatus = 'vault.status.unlocked';
  el.dataset.i18nCount = String(count);
  el.textContent = typeof t === 'function' ? t('vault.status.unlocked', { count }) : `（${count}）`;
  el.className = 'nav-vault-status vault-unlocked';
}

function updateVaultSidebarStatus(i18nKey, state = '') {
  const el = document.getElementById('vault-sidebar-status');
  if (!el) return;
  el.dataset.i18nStatus = i18nKey;
  delete el.dataset.i18nCount;
  el.textContent = typeof t === 'function' ? t(i18nKey) : i18nKey;
  el.className = 'nav-vault-status' + (state ? ` ${state}` : '');
}

async function refreshVaultStatus() {
  if (!getSessionToken()) {
    updateVaultSidebarStatus('vault.status.notLoggedIn', 'vault-error');
    return null;
  }
  try {
    const status = await api('/vault/status');
    vaultInitialized = status.initialized;
    if (status.initialized) {
      updateVaultSidebarStatus('vault.status.locked', 'vault-locked');
    } else {
      updateVaultSidebarStatus('vault.status.notSetup', 'vault-setup');
    }
    return status;
  } catch {
    updateVaultSidebarStatus('vault.status.error', 'vault-error');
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
  const table = getVaultTable();
  const empty = document.getElementById('vault-empty');
  if (table) table.querySelectorAll('.vault-entry-group').forEach((el) => el.remove());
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
  closeVaultFieldMenu();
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
    ? '首次使用请设置密码库独立密码，用于加密本地密码库'
    : '输入密码库独立密码以查看和管理各平台账号密码';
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
  const entry = vaultEntries.find((e) => e.id === entryId);
  const nameEl = document.querySelector(`.vault-name-input[data-entry-id="${entryId}"]`);
  const fieldRows = document.querySelectorAll(
    `tbody[data-entry-id="${entryId}"] tr.vault-field-row[data-field-id]`
  );
  const fields = [];
  fieldRows.forEach((row) => {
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
    notes: entry?.notes || '',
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
    const idx = vaultEntries.findIndex((e) => e.id === entryId);
    if (idx >= 0) vaultEntries[idx] = updated;
    if (vaultToken) {
      updateVaultSidebarStatusUnlocked(vaultEntries.length);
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
  const entry = vaultEntries.find((e) => e.id === entryId);
  if (!entry) return;

  const trimmedLabel = (label || '').trim() || '新字段';
  if (entry.fields?.some((f) => (f.label || '').trim() === trimmedLabel)) {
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
  const entry = vaultEntries.find((e) => e.id === entryId);
  if (!entry || !entry.fields || entry.fields.length <= 1) return;
  const fields = entry.fields.filter((f) => f.id !== fieldId);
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
  const entry = vaultEntries.find((e) => e.id === entryId);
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

async function persistVaultOrder(table) {
  const ids = [...table.querySelectorAll('.vault-entry-group')].map((g) => g.dataset.entryId);
  const byId = Object.fromEntries(vaultEntries.map((e) => [e.id, e]));
  vaultEntries = ids.map((id) => byId[id]).filter(Boolean);
  try {
    await vaultApi('/vault/entries/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_ids: ids }),
    });
    updateVaultIndexNumbers();
  } catch (err) {
    alert(err.message || '保存排序失败');
    await loadVaultEntries();
  }
}

function updateVaultIndexNumbers() {
  document.querySelectorAll('.vault-entry-group').forEach((group, i) => {
    const numEl = group.querySelector('.vault-index-num');
    if (numEl) numEl.textContent = String(i + 1);
  });
}

function closeVaultFieldMenu() {
  if (vaultFieldMenuEl) {
    vaultFieldMenuEl.remove();
    vaultFieldMenuEl = null;
  }
}

function openVaultFieldMenu(entryId, anchor) {
  closeVaultFieldMenu();
  const menu = document.createElement('div');
  menu.className = 'vault-field-menu';
  VAULT_FIELD_PRESETS.forEach((preset) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'vault-field-menu-item';
    item.textContent = preset;
    item.addEventListener('click', () => {
      closeVaultFieldMenu();
      addVaultFieldRow(entryId, preset);
    });
    menu.appendChild(item);
  });
  const custom = document.createElement('button');
  custom.type = 'button';
  custom.className = 'vault-field-menu-item';
  custom.textContent = '自定义…';
  custom.addEventListener('click', () => {
    closeVaultFieldMenu();
    const value = prompt('自定义字段名称', '新字段');
    if (value !== null) addVaultFieldRow(entryId, value.trim() || '新字段');
  });
  menu.appendChild(custom);
  menu.addEventListener('click', (e) => e.stopPropagation());
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, rect.left)}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  vaultFieldMenuEl = menu;
  setTimeout(() => {
    document.addEventListener('click', closeVaultFieldMenu, { once: true });
  }, 0);
}

async function copyVaultText(text, btn) {
  try {
    await navigator.clipboard.writeText(text || '');
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = prev || '复制'; }, 1500);
    }
  } catch {
    alert('复制失败');
  }
}

function updateVaultValueMaskDisplay(input) {
  const field = input.closest('.vault-value-field');
  const mask = field?.querySelector('.vault-value-mask');
  if (!mask) return;
  const masked = input.classList.contains('vault-value-masked');
  const showMask = masked && input.value.length > 0 && document.activeElement !== input;
  mask.classList.toggle('hidden', !showMask);
  input.classList.toggle('vault-value-editing-hidden', showMask);
}

function setVaultValueRevealed(input, revealed) {
  if (!input) return;
  const wrap = input.closest('.vault-value-wrap');
  const btn = wrap?.querySelector('.vault-reveal-btn');
  const showIcon = btn?.querySelector('.vault-eye-show');
  const hideIcon = btn?.querySelector('.vault-eye-hide');

  input.classList.toggle('vault-value-masked', !revealed);
  updateVaultValueMaskDisplay(input);

  if (btn) {
    btn.setAttribute('aria-pressed', revealed ? 'true' : 'false');
    btn.title = revealed ? '隐藏内容' : '显示内容';
    btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('is-revealed', revealed);
  }
  if (showIcon) showIcon.classList.toggle('hidden', revealed);
  if (hideIcon) hideIcon.classList.toggle('hidden', !revealed);
}

function bindVaultValueMasks(root) {
  root.querySelectorAll('.vault-value-input').forEach((input) => {
    setVaultValueRevealed(input, false);
    input.addEventListener('input', () => {
      updateVaultValueMaskDisplay(input);
      const row = input.closest('tr');
      const copyBtn = row?.querySelector('.vault-copy-btn');
      if (copyBtn) copyBtn.dataset.copy = input.value;
    });
    input.addEventListener('focus', () => {
      updateVaultValueMaskDisplay(input);
    });
    input.addEventListener('blur', () => {
      updateVaultValueMaskDisplay(input);
    });
  });

  root.querySelectorAll('.vault-reveal-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = btn.closest('.vault-value-wrap')?.querySelector('.vault-value-input');
      if (!input) return;
      const revealed = input.classList.contains('vault-value-masked');
      setVaultValueRevealed(input, revealed);
      if (revealed) input.focus();
    });
  });
}

function bindVaultEntryDrag(table) {
  table.querySelectorAll('.vault-entry-group').forEach((group) => {
    group.addEventListener('dragover', (e) => {
      if (!vaultDragGroup) return;
      e.preventDefault();
      if (vaultDragGroup === group) return;
      e.dataTransfer.dropEffect = 'move';
      group.classList.add('vault-entry-drop-target');
    });

    group.addEventListener('dragleave', () => {
      group.classList.remove('vault-entry-drop-target');
    });

    group.addEventListener('drop', async (e) => {
      e.preventDefault();
      group.classList.remove('vault-entry-drop-target');
      if (!vaultDragGroup || vaultDragGroup === group) return;

      const groups = [...table.querySelectorAll('.vault-entry-group')];
      const fromIdx = groups.indexOf(vaultDragGroup);
      const toIdx = groups.indexOf(group);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

      if (fromIdx < toIdx) {
        group.parentNode.insertBefore(vaultDragGroup, group.nextSibling);
      } else {
        group.parentNode.insertBefore(vaultDragGroup, group);
      }
      await persistVaultOrder(table);
    });
  });

  table.querySelectorAll('.vault-drag-handle').forEach((handle) => {
    handle.addEventListener('dragstart', (e) => {
      const group = handle.closest('.vault-entry-group');
      if (!group) return;
      vaultDragGroup = group;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', group.dataset.entryId || '');
      group.classList.add('vault-entry-dragging');
    });

    handle.addEventListener('dragend', () => {
      if (vaultDragGroup) vaultDragGroup.classList.remove('vault-entry-dragging');
      vaultDragGroup = null;
      table.querySelectorAll('.vault-entry-group').forEach((g) => {
        g.classList.remove('vault-entry-drop-target');
      });
    });
  });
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
          setVaultLockError('密码库独立密码至少 6 个字符');
          return;
        }
        if (pwd !== confirm) {
          setVaultLockError('两次输入的密码库独立密码不一致');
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
          setVaultLockError('请输入密码库独立密码');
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

  document.querySelectorAll('[data-close-vault-master]').forEach((el) => {
    el.addEventListener('click', () => document.getElementById('vault-master-modal').classList.add('hidden'));
  });

  document.getElementById('vault-master-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPwd = document.getElementById('vault-master-old').value;
    const newPwd = document.getElementById('vault-master-new2').value;
    const confirm = document.getElementById('vault-master-confirm2').value;
    const errEl = document.getElementById('vault-master-error');
    if (newPwd.length < 6) {
      errEl.textContent = '新密码库独立密码至少 6 个字符';
      errEl.classList.remove('hidden');
      return;
    }
    if (newPwd !== confirm) {
      errEl.textContent = '两次输入的新密码库独立密码不一致';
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
      alert('密码库独立密码已修改');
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
    updateVaultSidebarStatusUnlocked(vaultEntries.length);
  }
}

function renderVaultTable() {
  const table = getVaultTable();
  const empty = document.getElementById('vault-empty');
  if (!table) return;

  table.querySelectorAll('.vault-entry-group').forEach((el) => el.remove());

  if (!vaultEntries.length) {
    empty.classList.remove('hidden');
    table.classList.add('hidden');
    return;
  }

  empty.classList.add('hidden');
  table.classList.remove('hidden');

  vaultEntries.forEach((entry, entryIndex) => {
    const fields = entry.fields || [];
    const rowspan = fields.length || 1;
    const entryName = escapeAttr(entry.name || '未命名');
    const indexNum = entryIndex + 1;
    const tbody = document.createElement('tbody');
    tbody.className = 'vault-entry-group';
    tbody.dataset.entryId = entry.id;

    fields.forEach((field, index) => {
      const fieldId = field.id;
      const label = escapeAttr(field.label || '');
      const value = escapeAttr(field.value || '');
      const tr = document.createElement('tr');
      tr.className = 'vault-field-row';
      tr.dataset.fieldId = fieldId;

      if (index === 0) {
        const indexTd = document.createElement('td');
        indexTd.className = 'vault-col-index';
        indexTd.rowSpan = rowspan;
        indexTd.innerHTML = `
          <div class="vault-index-cell">
            <span class="vault-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序">⋮⋮</span>
            <span class="vault-index-num">${indexNum}</span>
          </div>`;
        tr.appendChild(indexTd);

        const nameTd = document.createElement('td');
        nameTd.className = 'vault-col-name';
        nameTd.rowSpan = rowspan;
        nameTd.innerHTML = `
          <input type="text" class="vault-cell-input vault-name-input" data-entry-id="${entry.id}"
            value="${entryName}" placeholder="密码名字">`;
        tr.appendChild(nameTd);
      }

      const labelTd = document.createElement('td');
      labelTd.className = 'vault-col-label';
      labelTd.innerHTML = `
        <input type="text" class="vault-cell-input" data-field="label" value="${label}" placeholder="标识">`;
      tr.appendChild(labelTd);

      const valueTd = document.createElement('td');
      valueTd.className = 'vault-col-value';
      valueTd.innerHTML = `
        <div class="vault-value-wrap">
          <div class="vault-value-field">
            <input type="text" class="vault-cell-input vault-value-input vault-value-masked" data-field="value" value="${value}" placeholder="内容" autocomplete="off">
            <span class="vault-value-mask" aria-hidden="true">******</span>
          </div>
          <button type="button" class="vault-reveal-btn btn-icon" title="显示内容" aria-label="显示内容" aria-pressed="false">
            <svg class="vault-eye-icon vault-eye-show" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M1 8s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4z" stroke="currentColor" stroke-width="1.2"/>
              <circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.2"/>
            </svg>
            <svg class="vault-eye-icon vault-eye-hide hidden" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M2 2l12 12" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
              <path d="M6.5 6.7A2.5 2.5 0 0 0 8 11.5a2.5 2.5 0 0 0 1.6-.6M4 4.2C2.2 5.4 1 8 1 8s2.5 4 7 4a7.1 7.1 0 0 0 3.1-.7M11 11.8c1.8-1.2 3-3.8 3-3.8s-2.5-4-7-4c-.8 0-1.6.1-2.3.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
            </svg>
          </button>
          <button type="button" class="vault-copy-btn btn btn-sm" title="复制内容" data-copy="${value}">复制</button>
          ${fields.length > 1 ? `<button type="button" class="vault-field-del btn-icon danger" title="删除此行" data-entry-id="${entry.id}" data-field-id="${fieldId}">×</button>` : ''}
        </div>`;
      tr.appendChild(valueTd);

      if (index === 0) {
        const actionsTd = document.createElement('td');
        actionsTd.className = 'vault-col-actions';
        actionsTd.rowSpan = rowspan;
        actionsTd.innerHTML = `
          <div class="vault-entry-actions">
            <button type="button" class="vault-add-field-btn btn btn-sm" data-entry-id="${entry.id}">添加字段</button>
            <button type="button" class="vault-entry-del btn-icon danger" data-entry-id="${entry.id}" title="删除" aria-label="删除">×</button>
          </div>`;
        tr.appendChild(actionsTd);
      }

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
  });

  table.querySelectorAll('.vault-name-input, [data-field="label"], [data-field="value"]').forEach((el) => {
    const entryId = el.dataset.entryId || el.closest('[data-entry-id]')?.dataset.entryId;
    el.addEventListener('input', () => {
      if (entryId) scheduleVaultEntrySave(entryId);
    });
    el.addEventListener('blur', () => {
      if (entryId) saveVaultEntry(entryId);
    });
  });

  table.querySelectorAll('.vault-copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = btn.closest('tr');
      const valueEl = row?.querySelector('[data-field="value"]');
      copyVaultText(valueEl?.value || btn.dataset.copy || '', btn);
    });
  });

  bindVaultValueMasks(table);

  table.querySelectorAll('.vault-add-field-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openVaultFieldMenu(btn.dataset.entryId, btn);
    });
  });

  table.querySelectorAll('.vault-field-del').forEach((btn) => {
    btn.addEventListener('click', () => removeVaultFieldRow(btn.dataset.entryId, btn.dataset.fieldId));
  });

  table.querySelectorAll('.vault-entry-del').forEach((btn) => {
    btn.addEventListener('click', () => deleteVaultEntry(btn.dataset.entryId));
  });

  bindVaultEntryDrag(table);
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

document.addEventListener('localechange', () => {
  const el = document.getElementById('vault-sidebar-status');
  if (el?.dataset.i18nStatus === 'vault.status.unlocked' && el.dataset.i18nCount) {
    updateVaultSidebarStatusUnlocked(Number(el.dataset.i18nCount) || vaultEntries.length);
  } else if (vaultToken) {
    updateVaultSidebarStatusUnlocked(vaultEntries.length);
  } else {
    refreshVaultStatus();
  }
});

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const row = e.target.closest('tr.vault-field-row');
    if (!row || !row.closest('#page-vault')) return null;
    const entryId = row.closest('.vault-entry-group')?.dataset.entryId || row.dataset.entryId;
    const valueEl = row.querySelector('[data-field="value"]');
    const value = valueEl?.value || '';
    return {
      items: [
        { id: 'copy-value', label: t('ctx.copyValue'), disabled: !value },
        { id: '_sep' },
        { id: 'delete-entry', label: t('ctx.deletePassword'), danger: true },
      ],
      state: { entryId, value },
      onAction: (action, ctx) => {
        if (action === 'copy-value' && ctx.value) copyAppClipboard(ctx.value);
        if (action === 'delete-entry') deleteVaultEntry(ctx.entryId);
      },
    };
  }, 55);
}

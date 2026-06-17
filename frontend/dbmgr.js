// --- 数据库管理 ---

const DBMGR_SETTINGS_KEY = 'devtools_dbmgr_settings';

let dbmgrBound = false;
let dbmgrDrivers = [];
let dbmgrConnections = [];
let dbmgrActiveId = null;
let dbmgrActiveDatabase = '';
let dbmgrStatusTimer = null;

function db(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function loadDbmgrSettings() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const saved = uiGetGlobal('dbmgr.settings');
      if (saved && typeof saved === 'object') return saved;
    }
    const raw = localStorage.getItem(DBMGR_SETTINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveDbmgrSettings() {
  const settings = {
    activeId: dbmgrActiveId,
    activeDatabase: dbmgrActiveDatabase,
    sql: document.getElementById('dbmgr-sql-input')?.value || '',
  };
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('dbmgr.settings', settings);
  }
  localStorage.setItem(DBMGR_SETTINGS_KEY, JSON.stringify(settings));
}

function getActiveConnection() {
  return dbmgrConnections.find((c) => c.id === dbmgrActiveId) || null;
}

function driverLabel(id) {
  const d = dbmgrDrivers.find((x) => x.id === id);
  return d?.name || id;
}

function setDbmgrStatus(text, kind = '') {
  const el = document.getElementById('dbmgr-status');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-ok', kind === 'ok');
  el.classList.toggle('is-error', kind === 'error');
}

function isSqlDriver(driver) {
  return driver === 'mysql' || driver === 'postgresql' || driver === 'sqlite';
}

function updateSqlHint() {
  const conn = getActiveConnection();
  const hint = document.getElementById('dbmgr-sql-hint');
  if (!hint || !conn) return;
  if (conn.driver === 'mongodb') {
    hint.textContent = db('dbmgr.mongoHint', 'MongoDB 使用 JSON，例如 {"op":"find","collection":"users","filter":{},"limit":20}');
  } else if (conn.driver === 'redis') {
    hint.textContent = db('dbmgr.redisHint', 'Redis 每行一条命令，例如 PING、KEYS *、GET mykey');
  } else {
    hint.textContent = db('dbmgr.sqlHint', '输入 SQL，多条语句用分号分隔');
  }
}

function renderDriverQuick() {
  const wrap = document.getElementById('dbmgr-driver-quick');
  if (!wrap) return;
  wrap.innerHTML = dbmgrDrivers.map((d) => `
    <button type="button" class="dbmgr-driver-chip${d.available ? '' : ' is-unavailable'}" data-driver="${escapeAttr(d.id)}" title="${escapeAttr(d.available ? d.name : `${d.name} (${d.package || ''})`)}">
      ${escapeHtml(d.name)}
    </button>`).join('');
  wrap.querySelectorAll('.dbmgr-driver-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!btn.classList.contains('is-unavailable')) openDbmgrConnectionModal(btn.dataset.driver);
    });
  });
}

function renderConnections() {
  const list = document.getElementById('dbmgr-connections-list');
  if (!list) return;
  if (!dbmgrConnections.length) {
    list.innerHTML = `<p class="dbmgr-empty">${escapeHtml(db('dbmgr.noConnections', '暂无连接，点击 + 或上方快捷类型添加'))}</p>`;
    return;
  }
  list.innerHTML = dbmgrConnections.map((c) => `
    <button type="button" class="dbmgr-conn-item${c.id === dbmgrActiveId ? ' active' : ''}" data-id="${escapeAttr(c.id)}">
      <span class="dbmgr-conn-icon" aria-hidden="true">${escapeHtml(c.driver.slice(0, 2).toUpperCase())}</span>
      <span class="dbmgr-conn-meta">
        <span class="dbmgr-conn-name">${escapeHtml(c.name)}</span>
        <span class="dbmgr-conn-sub">${escapeHtml(driverLabel(c.driver))}${c.database ? ` · ${escapeHtml(c.database)}` : ''}</span>
      </span>
      <span class="dbmgr-conn-status-dot" data-status-for="${escapeAttr(c.id)}"></span>
    </button>`).join('');
  list.querySelectorAll('.dbmgr-conn-item').forEach((btn) => {
    btn.addEventListener('click', () => selectDbmgrConnection(btn.dataset.id));
  });
}

async function refreshConnectionStatuses() {
  await Promise.all(dbmgrConnections.map(async (c) => {
    const dot = document.querySelector(`.dbmgr-conn-status-dot[data-status-for="${CSS.escape(c.id)}"]`);
    if (!dot) return;
    try {
      const st = await api(`/dbmgr/connections/${encodeURIComponent(c.id)}/status`);
      dot.classList.toggle('is-ok', Boolean(st.ok));
      dot.classList.toggle('is-error', !st.ok);
      dot.title = st.ok
        ? `${db('dbmgr.connected', '已连接')} (${st.latency_ms ?? '—'} ms)`
        : (st.message || db('dbmgr.disconnected', '未连接'));
    } catch (e) {
      dot.classList.remove('is-ok');
      dot.classList.add('is-error');
      dot.title = e.message;
    }
  }));
}

async function selectDbmgrConnection(id) {
  dbmgrActiveId = id;
  dbmgrActiveDatabase = '';
  saveDbmgrSettings();
  renderConnections();
  const conn = getActiveConnection();
  updateSqlHint();
  document.getElementById('dbmgr-current-db').textContent = conn?.database || '—';
  await loadDbmgrTree();
  await loadDbmgrHistory();
  await loadDbmgrBackups();
  if (conn) {
    try {
      const st = await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}/status`);
      setDbmgrStatus(
        st.ok ? db('dbmgr.connected', '已连接') : (st.message || db('dbmgr.disconnected', '未连接')),
        st.ok ? 'ok' : 'error',
      );
    } catch (e) {
      setDbmgrStatus(e.message, 'error');
    }
  }
}

async function loadDbmgrTree() {
  const tree = document.getElementById('dbmgr-tree');
  if (!tree) return;
  const conn = getActiveConnection();
  if (!conn) {
    tree.innerHTML = `<p class="dbmgr-empty">${escapeHtml(db('dbmgr.selectConnection', '请选择连接'))}</p>`;
    return;
  }
  tree.innerHTML = `<p class="dbmgr-loading">${escapeHtml(db('dbmgr.loading', '加载中…'))}</p>`;
  try {
    const data = await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}/databases`);
    const dbs = data.databases || [];
    if (!dbs.length) {
      tree.innerHTML = `<p class="dbmgr-empty">${escapeHtml(db('dbmgr.noDatabases', '无数据库'))}</p>`;
      return;
    }
    let html = '';
    for (const dbName of dbs) {
      const open = dbmgrActiveDatabase === dbName;
      html += `
        <div class="dbmgr-tree-db${open ? ' open' : ''}">
          <button type="button" class="dbmgr-tree-db-btn" data-db="${escapeAttr(dbName)}">
            <span class="dbmgr-tree-chevron">${open ? '▾' : '▸'}</span>
            <span>${escapeHtml(dbName)}</span>
          </button>
          <div class="dbmgr-tree-tables" data-db-tables="${escapeAttr(dbName)}">
            ${open ? `<p class="dbmgr-loading">${escapeHtml(db('dbmgr.loading', '加载中…'))}</p>` : ''}
          </div>
        </div>`;
    }
    tree.innerHTML = html;
    tree.querySelectorAll('.dbmgr-tree-db-btn').forEach((btn) => {
      btn.addEventListener('click', () => toggleDbmgrDatabase(btn.dataset.db));
    });
    if (dbmgrActiveDatabase) await loadDbmgrTables(dbmgrActiveDatabase);
  } catch (e) {
    tree.innerHTML = `<p class="dbmgr-empty dbmgr-error">${escapeHtml(e.message)}</p>`;
  }
}

async function toggleDbmgrDatabase(dbName) {
  dbmgrActiveDatabase = dbmgrActiveDatabase === dbName ? '' : dbName;
  saveDbmgrSettings();
  document.getElementById('dbmgr-current-db').textContent = dbmgrActiveDatabase || getActiveConnection()?.database || '—';
  await loadDbmgrTree();
}

async function loadDbmgrTables(dbName) {
  const conn = getActiveConnection();
  const wrap = document.querySelector(`.dbmgr-tree-tables[data-db-tables="${CSS.escape(dbName)}"]`);
  if (!conn || !wrap) return;
  try {
    const data = await api(
      `/dbmgr/connections/${encodeURIComponent(conn.id)}/tables?database=${encodeURIComponent(dbName)}`,
    );
    const tables = data.tables || [];
    if (!tables.length) {
      wrap.innerHTML = `<p class="dbmgr-tree-empty">${escapeHtml(db('dbmgr.noTables', '无表'))}</p>`;
      return;
    }
    wrap.innerHTML = tables.map((t) => `
      <button type="button" class="dbmgr-tree-table" data-table="${escapeAttr(t.name)}">
        <span class="dbmgr-tree-table-kind">${escapeHtml(t.kind || 'table')}</span>
        <span>${escapeHtml(t.name)}</span>
      </button>`).join('');
    wrap.querySelectorAll('.dbmgr-tree-table').forEach((btn) => {
      btn.addEventListener('click', () => insertDbmgrTableQuery(btn.dataset.table));
    });
  } catch (e) {
    wrap.innerHTML = `<p class="dbmgr-tree-empty dbmgr-error">${escapeHtml(e.message)}</p>`;
  }
}

function insertDbmgrTableQuery(tableName) {
  const conn = getActiveConnection();
  const input = document.getElementById('dbmgr-sql-input');
  if (!input || !conn) return;
  if (isSqlDriver(conn.driver)) {
    const q = conn.driver === 'postgresql'
      ? `SELECT * FROM "${tableName}" LIMIT 100;`
      : `SELECT * FROM \`${tableName}\` LIMIT 100;`;
    input.value = q;
  } else if (conn.driver === 'mongodb') {
    input.value = JSON.stringify({
      op: 'find',
      collection: tableName,
      filter: {},
      limit: 50,
    }, null, 2);
  } else if (conn.driver === 'redis') {
    input.value = `TYPE ${tableName}\nGET ${tableName}`;
  }
  saveDbmgrSettings();
}

function renderQueryResult(data) {
  const wrap = document.getElementById('dbmgr-result');
  const meta = document.getElementById('dbmgr-result-meta');
  if (!wrap) return;
  if (meta) {
    meta.textContent = data.duration_ms != null
      ? `${data.row_count ?? 0} ${db('dbmgr.rows', '行')} · ${data.duration_ms} ms`
      : '';
    if (data.message) meta.textContent = [meta.textContent, data.message].filter(Boolean).join(' · ');
  }
  if (data.kind === 'status' && !(data.rows || []).length) {
    wrap.innerHTML = `<div class="dbmgr-result-status">${escapeHtml(data.message || db('dbmgr.executed', '已执行'))}</div>`;
    return;
  }
  const cols = data.columns || [];
  const rows = data.rows || [];
  if (!cols.length) {
    wrap.innerHTML = `<div class="dbmgr-result-status">${escapeHtml(db('dbmgr.noResult', '无结果'))}</div>`;
    return;
  }
  wrap.innerHTML = `
    <table class="dbmgr-result-table">
      <thead><tr>${cols.map((c) => `<th>${escapeHtml(String(c))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td title="${escapeAttr(String(cell ?? ''))}">${escapeHtml(cell == null ? 'NULL' : String(cell))}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`;
}

async function runDbmgrQuery() {
  const conn = getActiveConnection();
  const input = document.getElementById('dbmgr-sql-input');
  if (!conn || !input) return;
  const sql = input.value.trim();
  if (!sql) {
    await showAlert(db('dbmgr.enterQuery', '请输入 SQL 或命令'));
    return;
  }
  setDbmgrStatus(db('dbmgr.running', '执行中…'));
  try {
    const data = await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        database: dbmgrActiveDatabase || conn.database || '',
        sql,
      }),
    });
    renderQueryResult(data);
    setDbmgrStatus(db('dbmgr.executed', '已执行'), 'ok');
    saveDbmgrSettings();
    await loadDbmgrHistory();
  } catch (e) {
    setDbmgrStatus(e.message, 'error');
    renderQueryResult({ kind: 'status', columns: [], rows: [], message: e.message });
  }
}

async function loadDbmgrHistory() {
  const list = document.getElementById('dbmgr-history-list');
  if (!list) return;
  const q = dbmgrActiveId ? `?connection_id=${encodeURIComponent(dbmgrActiveId)}&limit=20` : '?limit=20';
  try {
    const data = await api(`/dbmgr/history${q}`);
    const items = data.items || [];
    if (!items.length) {
      list.innerHTML = `<p class="dbmgr-empty">${escapeHtml(db('dbmgr.noHistory', '暂无查询记录'))}</p>`;
      return;
    }
    list.innerHTML = items.map((item) => `
      <button type="button" class="dbmgr-history-item${item.ok ? '' : ' is-error'}" data-sql="${escapeAttr(item.sql || '')}">
        <span class="dbmgr-history-meta">${escapeHtml(item.at ? new Date(item.at).toLocaleString() : '')} · ${item.duration_ms ?? '—'} ms</span>
        <span class="dbmgr-history-sql">${escapeHtml(item.sql || '')}</span>
      </button>`).join('');
    list.querySelectorAll('.dbmgr-history-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById('dbmgr-sql-input');
        if (input) input.value = btn.dataset.sql || '';
        saveDbmgrSettings();
      });
    });
  } catch (e) {
    list.innerHTML = `<p class="dbmgr-empty dbmgr-error">${escapeHtml(e.message)}</p>`;
  }
}

async function loadDbmgrBackups() {
  const list = document.getElementById('dbmgr-backups-list');
  const conn = getActiveConnection();
  if (!list) return;
  if (!conn) {
    list.innerHTML = `<p class="dbmgr-empty">${escapeHtml(db('dbmgr.selectConnection', '请选择连接'))}</p>`;
    return;
  }
  try {
    const data = await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}/backups`);
    const items = data.items || [];
    if (!items.length) {
      list.innerHTML = `<p class="dbmgr-empty">${escapeHtml(db('dbmgr.noBackups', '暂无备份'))}</p>`;
      return;
    }
    list.innerHTML = items.map((item) => `
      <div class="dbmgr-backup-item">
        <span class="dbmgr-backup-name" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</span>
        <span class="dbmgr-backup-meta">${typeof formatSize === 'function' ? formatSize(item.size) : item.size} · ${escapeHtml(item.modified ? new Date(item.modified).toLocaleString() : '')}</span>
      </div>`).join('');
  } catch (e) {
    list.innerHTML = `<p class="dbmgr-empty dbmgr-error">${escapeHtml(e.message)}</p>`;
  }
}

async function backupDbmgrDatabase() {
  const conn = getActiveConnection();
  if (!conn) return;
  const database = dbmgrActiveDatabase || conn.database || '';
  if (!database && conn.driver !== 'sqlite') {
    await showAlert(db('dbmgr.pickDatabase', '请先在左侧选择数据库'));
    return;
  }
  try {
    setDbmgrStatus(db('dbmgr.backingUp', '备份中…'));
    const data = await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}/backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ database }),
    });
    setDbmgrStatus(db('dbmgr.backupDone', '备份完成'), 'ok');
    await loadDbmgrBackups();
    await showAlert(`${db('dbmgr.backupDone', '备份完成')}: ${data.filename}`);
  } catch (e) {
    setDbmgrStatus(e.message, 'error');
    await showAlert(e.message);
  }
}

async function restoreDbmgrDatabase(file) {
  const conn = getActiveConnection();
  if (!conn || !file) return;
  const database = dbmgrActiveDatabase || conn.database || '';
  if (!database && conn.driver !== 'sqlite') {
    await showAlert(db('dbmgr.pickDatabase', '请先在左侧选择数据库'));
    return;
  }
  if (!(await showConfirm(db('dbmgr.restoreConfirm', '恢复将覆盖目标数据，确定继续？'), { danger: true }))) return;
  const token = getSessionToken();
  const headers = token ? { 'X-DevTool-Session': token } : {};
  const form = new FormData();
  form.append('file', file);
  try {
    setDbmgrStatus(db('dbmgr.restoring', '恢复中…'));
    const res = await fetch(
      `${API}/dbmgr/connections/${encodeURIComponent(conn.id)}/restore?database=${encodeURIComponent(database)}`,
      { method: 'POST', headers, body: form },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || res.statusText);
    }
    setDbmgrStatus(db('dbmgr.restoreDone', '恢复完成'), 'ok');
    await loadDbmgrTree();
    await loadDbmgrBackups();
  } catch (e) {
    setDbmgrStatus(e.message, 'error');
    await showAlert(e.message);
  }
}

function openDbmgrConnectionModal(driver = 'mysql', editConn = null) {
  const modal = document.getElementById('dbmgr-connection-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  modal.dataset.editId = editConn?.id || '';
  document.getElementById('dbmgr-conn-name').value = editConn?.name || driverLabel(driver);
  document.getElementById('dbmgr-conn-driver').value = editConn?.driver || driver;
  document.getElementById('dbmgr-conn-host').value = editConn?.host || '127.0.0.1';
  document.getElementById('dbmgr-conn-port').value = editConn?.port ?? '';
  document.getElementById('dbmgr-conn-user').value = editConn?.username || '';
  document.getElementById('dbmgr-conn-password').value = '';
  document.getElementById('dbmgr-conn-database').value = editConn?.database || '';
  document.getElementById('dbmgr-conn-sqlite-path').value = editConn?.sqlite_path || '';
  updateDbmgrConnectionFormFields();
}

function closeDbmgrConnectionModal() {
  document.getElementById('dbmgr-connection-modal')?.classList.add('hidden');
}

function updateDbmgrConnectionFormFields() {
  const driver = document.getElementById('dbmgr-conn-driver')?.value || 'mysql';
  const isSqlite = driver === 'sqlite';
  document.getElementById('dbmgr-conn-network-fields')?.classList.toggle('hidden', isSqlite);
  document.getElementById('dbmgr-conn-sqlite-field')?.classList.toggle('hidden', !isSqlite);
  const d = dbmgrDrivers.find((x) => x.id === driver);
  const portEl = document.getElementById('dbmgr-conn-port');
  if (portEl && d?.default_port && !portEl.value) portEl.value = String(d.default_port);
}

async function saveDbmgrConnection() {
  const editId = document.getElementById('dbmgr-connection-modal')?.dataset.editId || '';
  const body = {
    name: document.getElementById('dbmgr-conn-name')?.value.trim(),
    driver: document.getElementById('dbmgr-conn-driver')?.value,
    host: document.getElementById('dbmgr-conn-host')?.value.trim(),
    port: parseInt(document.getElementById('dbmgr-conn-port')?.value, 10) || null,
    username: document.getElementById('dbmgr-conn-user')?.value.trim(),
    password: document.getElementById('dbmgr-conn-password')?.value,
    database: document.getElementById('dbmgr-conn-database')?.value.trim(),
    sqlite_path: document.getElementById('dbmgr-conn-sqlite-path')?.value.trim(),
  };
  try {
    if (editId) {
      await api(`/dbmgr/connections/${encodeURIComponent(editId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } else {
      const created = await api('/dbmgr/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      dbmgrActiveId = created.id;
    }
    closeDbmgrConnectionModal();
    await refreshDbmgrConnections();
    if (dbmgrActiveId) await selectDbmgrConnection(dbmgrActiveId);
  } catch (e) {
    await showAlert(e.message);
  }
}

async function testDbmgrConnectionModal() {
  const editId = document.getElementById('dbmgr-connection-modal')?.dataset.editId || '';
  if (!editId) {
    await showAlert(db('dbmgr.saveBeforeTest', '请先保存连接后再测试'));
    return;
  }
  try {
    const st = await api(`/dbmgr/connections/${encodeURIComponent(editId)}/test`, { method: 'POST' });
    await showAlert(st.ok ? `${db('dbmgr.testOk', '连接成功')} (${st.latency_ms} ms)` : (st.message || db('dbmgr.testFailed', '连接失败')));
  } catch (e) {
    await showAlert(e.message);
  }
}

async function deleteDbmgrConnection() {
  const conn = getActiveConnection();
  if (!conn) return;
  if (!(await showConfirm(db('dbmgr.deleteConfirm', `删除连接「${conn.name}」？`), { danger: true }))) return;
  try {
    await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}`, { method: 'DELETE' });
    dbmgrActiveId = null;
    dbmgrActiveDatabase = '';
    await refreshDbmgrConnections();
    await loadDbmgrTree();
    await loadDbmgrHistory();
    await loadDbmgrBackups();
  } catch (e) {
    await showAlert(e.message);
  }
}

async function refreshDbmgrConnections() {
  const data = await api('/dbmgr/connections');
  dbmgrConnections = data.connections || [];
  renderConnections();
  void refreshConnectionStatuses();
}

function bindDbmgrEvents() {
  if (dbmgrBound) return;
  dbmgrBound = true;

  document.getElementById('dbmgr-add-connection')?.addEventListener('click', () => openDbmgrConnectionModal('mysql'));
  document.getElementById('dbmgr-edit-connection')?.addEventListener('click', () => {
    const conn = getActiveConnection();
    if (conn) openDbmgrConnectionModal(conn.driver, conn);
  });
  document.getElementById('dbmgr-delete-connection')?.addEventListener('click', () => { void deleteDbmgrConnection(); });
  document.getElementById('dbmgr-test-connection')?.addEventListener('click', async () => {
    const conn = getActiveConnection();
    if (!conn) return;
    try {
      const st = await api(`/dbmgr/connections/${encodeURIComponent(conn.id)}/test`, { method: 'POST' });
      setDbmgrStatus(st.ok ? db('dbmgr.connected', '已连接') : (st.message || ''), st.ok ? 'ok' : 'error');
      void refreshConnectionStatuses();
    } catch (e) {
      setDbmgrStatus(e.message, 'error');
    }
  });
  document.getElementById('dbmgr-run-query')?.addEventListener('click', () => { void runDbmgrQuery(); });
  document.getElementById('dbmgr-backup-btn')?.addEventListener('click', () => { void backupDbmgrDatabase(); });
  document.getElementById('dbmgr-restore-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) void restoreDbmgrDatabase(file);
    e.target.value = '';
  });
  document.getElementById('dbmgr-sql-input')?.addEventListener('input', () => saveDbmgrSettings());

  document.querySelectorAll('.dbmgr-side-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.dbmgr-side-tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.dbmgr-side-panel').forEach((p) => {
        p.classList.toggle('active', p.dataset.panel === btn.dataset.panel);
      });
    });
  });

  document.getElementById('dbmgr-conn-driver')?.addEventListener('change', updateDbmgrConnectionFormFields);
  document.getElementById('dbmgr-conn-save')?.addEventListener('click', () => { void saveDbmgrConnection(); });
  document.getElementById('dbmgr-conn-test')?.addEventListener('click', () => { void testDbmgrConnectionModal(); });
  document.querySelectorAll('[data-close-dbmgr-modal]').forEach((el) => {
    el.addEventListener('click', closeDbmgrConnectionModal);
  });
}

function applyDbmgrSettings() {
  const s = loadDbmgrSettings();
  if (s.activeId) dbmgrActiveId = s.activeId;
  if (s.activeDatabase) dbmgrActiveDatabase = s.activeDatabase;
  const input = document.getElementById('dbmgr-sql-input');
  if (input && s.sql) input.value = s.sql;
}

async function initDbmgrPage() {
  bindDbmgrEvents();
  applyDbmgrSettings();
  try {
    const drivers = await api('/dbmgr/drivers');
    dbmgrDrivers = drivers.drivers || [];
    const driverSelect = document.getElementById('dbmgr-conn-driver');
    if (driverSelect) {
      driverSelect.innerHTML = dbmgrDrivers.map((d) =>
        `<option value="${escapeAttr(d.id)}">${escapeHtml(d.name)}${d.available ? '' : ' (未安装)'}</option>`).join('');
    }
    renderDriverQuick();
    await refreshDbmgrConnections();
    if (dbmgrActiveId && dbmgrConnections.some((c) => c.id === dbmgrActiveId)) {
      await selectDbmgrConnection(dbmgrActiveId);
    } else if (dbmgrConnections.length) {
      await selectDbmgrConnection(dbmgrConnections[0].id);
    }
    clearInterval(dbmgrStatusTimer);
    dbmgrStatusTimer = setInterval(() => { void refreshConnectionStatuses(); }, 15000);
  } catch (e) {
    setDbmgrStatus(e.message, 'error');
  }
}

function stopDbmgrPolling() {
  if (dbmgrStatusTimer) {
    clearInterval(dbmgrStatusTimer);
    dbmgrStatusTimer = null;
  }
}

window.initDbmgrPage = initDbmgrPage;
window.stopDbmgrPolling = stopDbmgrPolling;

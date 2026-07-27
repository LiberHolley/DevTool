// --- Everything 文件搜索（服务器 SDK + 自动安装/启动） ---

const EVERYTHING_SETTINGS_KEY = 'devtools_everything_settings';

let everythingBound = false;
let everythingAvailable = false;
let everythingSearchToken = 0;
let everythingEnsurePromise = null;

function ev(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function loadEverythingSettings() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const saved = uiGetGlobal('everything.settings');
      if (saved && typeof saved === 'object') return saved;
    }
    const raw = localStorage.getItem(EVERYTHING_SETTINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveEverythingSettings() {
  const settings = {
    limit: document.getElementById('everything-limit')?.value || '200',
    matchPath: document.getElementById('everything-match-path')?.checked || false,
    pathFilter: document.getElementById('everything-path-filter')?.value || '',
    lastQuery: document.getElementById('everything-query')?.value || '',
  };
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('everything.settings', settings);
  }
  localStorage.setItem(EVERYTHING_SETTINGS_KEY, JSON.stringify(settings));
}

function applyEverythingSettings() {
  const s = loadEverythingSettings();
  const limitEl = document.getElementById('everything-limit');
  const matchEl = document.getElementById('everything-match-path');
  const pathEl = document.getElementById('everything-path-filter');
  const queryEl = document.getElementById('everything-query');
  if (limitEl && s.limit != null) limitEl.value = String(s.limit);
  if (matchEl) matchEl.checked = Boolean(s.matchPath);
  if (pathEl && s.pathFilter != null) pathEl.value = s.pathFilter;
  if (queryEl && s.lastQuery != null) queryEl.value = s.lastQuery;
}

function setEverythingStatus(text, ok = false) {
  const el = document.getElementById('everything-status');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-ready', ok);
  el.classList.toggle('is-error', !ok && text && text !== ev('everything.checking', '检测中…') && text !== ev('everything.starting', '正在准备 Everything…') && text !== ev('everything.autoStarting', 'Everything 未运行，正在自动启动…'));
}

function setEverythingUnavailable(message) {
  const wrap = document.getElementById('everything-unavailable');
  const msgEl = document.getElementById('everything-unavailable-msg');
  const searchBtn = document.getElementById('everything-search-btn');
  if (msgEl) msgEl.textContent = message || '';
  if (wrap) wrap.classList.toggle('hidden', !message);
  if (searchBtn) searchBtn.disabled = Boolean(message);
  document.querySelectorAll('.everything-options input').forEach((el) => {
    el.disabled = Boolean(message);
  });
}

function setEverythingVersionNotice(status) {
  const wrap = document.getElementById('everything-version-notice');
  const msgEl = document.getElementById('everything-version-notice-msg');
  if (!wrap || !msgEl) return;

  if (!status?.version_conflict) {
    wrap.classList.add('hidden');
    msgEl.textContent = '';
    return;
  }

  const system = status.system_version || status.ensure?.system_version || '—';
  const expected = status.expected_version || status.ensure?.expected_version || '—';
  const running = status.everything_version || status.ensure?.running_version || '—';
  msgEl.textContent = ev(
    'everything.versionConflict',
    '系统 Everything {system} 与项目要求 {expected} 不一致，已使用独立实例 DevTool（{running}）'
  )
    .replace('{system}', system)
    .replace('{expected}', expected)
    .replace('{running}', running);
  wrap.classList.remove('hidden');
}

function formatInstanceLabel(instance) {
  if (instance === 'DevTool') {
    return ev('everything.instanceDevTool', 'DevTool 独立实例');
  }
  return ev('everything.instanceDefault', '系统默认实例');
}

function renderEverythingMeta(status, data) {
  const pathHint = document.getElementById('everything-sdk-info');
  if (!pathHint) return;
  const parts = [];
  const version = data?.everything_version || status?.everything_version;
  if (version) parts.push(`Everything ${version}`);
  const instance = data?.active_instance || status?.active_instance;
  if (instance) parts.push(formatInstanceLabel(instance));
  const dllPath = data?.dll_path || status?.dll_path;
  if (dllPath) parts.push(dllPath);
  pathHint.textContent = parts.join(' · ');
}

function formatEverythingSize(bytes, isDir) {
  if (isDir) return '—';
  if (bytes == null || Number.isNaN(bytes)) return '—';
  if (typeof formatSize === 'function') return formatSize(bytes);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatEverythingTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function renderEverythingResults(data, status) {
  const body = document.getElementById('everything-results-body');
  const summary = document.getElementById('everything-result-summary');
  if (!body) return;

  const items = Array.isArray(data?.items) ? data.items : [];
  if (summary) {
    if (!data) {
      summary.textContent = '';
    } else {
      const truncated = data.truncated
        ? ev('everything.resultTruncated', '（已达上限）')
        : '';
      summary.textContent = ev('everything.resultCount', '共 {count} 条结果{truncated}')
        .replace('{count}', String(data.count || 0))
        .replace('{truncated}', truncated);
    }
  }
  renderEverythingMeta(status, data);

  if (!items.length) {
    body.innerHTML = `
      <tr class="everything-results-empty">
        <td colspan="5">${escapeHtml(ev('everything.noResults', '未找到匹配文件'))}</td>
      </tr>`;
    return;
  }

  body.innerHTML = items.map((item) => {
    const path = item.path || '';
    const name = item.name || pathBasename(path);
    const dir = Boolean(item.is_dir);
    return `
      <tr class="everything-result-row" data-path="${escapeAttr(path)}" data-is-dir="${dir ? '1' : '0'}">
        <td class="everything-col-name">
          <span class="everything-kind">${dir ? '📁' : '📄'}</span>
          <span class="everything-name" title="${escapeAttr(name)}">${escapeHtml(name)}</span>
        </td>
        <td class="everything-col-path" title="${escapeAttr(path)}">${escapeHtml(path)}</td>
        <td class="everything-col-size">${escapeHtml(formatEverythingSize(item.size, dir))}</td>
        <td class="everything-col-time">${escapeHtml(formatEverythingTime(item.modified))}</td>
        <td class="everything-col-actions">
          <button type="button" class="btn btn-sm btn-ghost everything-open-btn" data-action="open">${escapeHtml(ev('everything.open', '打开'))}</button>
          <button type="button" class="btn btn-sm btn-ghost everything-copy-btn" data-action="copy">${escapeHtml(ev('everything.copyPath', '复制路径'))}</button>
        </td>
      </tr>`;
  }).join('');
}

function pathBasename(path) {
  if (!path) return '';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

function applyEverythingStatus(status) {
  everythingAvailable = Boolean(status?.available);
  if (everythingAvailable) {
    setEverythingStatus(status.message || ev('everything.ready', '就绪'), true);
    setEverythingUnavailable('');
  } else {
    setEverythingStatus(ev('everything.unavailable', '不可用'), false);
    setEverythingUnavailable(status?.message || ev('everything.unavailable', 'Everything 不可用'));
  }
  setEverythingVersionNotice(status);
  renderEverythingMeta(status, null);
}

async function refreshEverythingStatus({ ensure = false, autoStart = false } = {}) {
  const starting = autoStart || ensure;
  setEverythingStatus(
    autoStart
      ? ev('everything.autoStarting', 'Everything 未运行，正在自动启动…')
      : (ensure
        ? ev('everything.starting', '正在准备 Everything…')
        : ev('everything.checking', '检测中…')),
    false
  );
  try {
    const params = new URLSearchParams();
    if (ensure) params.set('ensure', '1');
    if (autoStart) params.set('auto_start', '1');
    const query = params.toString() ? `?${params.toString()}` : '';
    const status = await api(`/everything/status${query}`);
    applyEverythingStatus(status);
    return status;
  } catch (e) {
    everythingAvailable = false;
    setEverythingStatus(ev('everything.unavailable', '不可用'), false);
    setEverythingUnavailable(e.message || String(e));
    setEverythingVersionNotice(null);
    return null;
  }
}

async function autoStartEverything() {
  everythingEnsurePromise = refreshEverythingStatus({ autoStart: true }).finally(() => {
    everythingEnsurePromise = null;
  });
  return everythingEnsurePromise;
}

async function ensureEverythingReady() {
  if (!everythingEnsurePromise) {
    everythingEnsurePromise = refreshEverythingStatus({ ensure: true }).finally(() => {
      everythingEnsurePromise = null;
    });
  }
  return everythingEnsurePromise;
}

async function runEverythingSearch() {
  if (!everythingAvailable) {
    await autoStartEverything();
    if (!everythingAvailable) return;
  }

  const queryEl = document.getElementById('everything-query');
  const query = queryEl?.value?.trim() || '';
  if (!query) {
    await showAlert(ev('everything.queryRequired', '请输入搜索关键词'));
    queryEl?.focus();
    return;
  }

  saveEverythingSettings();

  const limit = Math.max(1, Math.min(5000, parseInt(document.getElementById('everything-limit')?.value, 10) || 200));
  const matchPath = document.getElementById('everything-match-path')?.checked || false;
  const pathFilter = document.getElementById('everything-path-filter')?.value?.trim() || '';

  const token = ++everythingSearchToken;
  const searchBtn = document.getElementById('everything-search-btn');
  if (searchBtn) searchBtn.disabled = true;
  const summary = document.getElementById('everything-result-summary');
  if (summary) summary.textContent = ev('everything.searching', '搜索中…');

  const params = new URLSearchParams();
  params.set('q', query);
  params.set('limit', String(limit));
  params.set('auto_start', 'true');
  if (matchPath) params.set('match_path', 'true');
  if (pathFilter) params.set('path', pathFilter);

  try {
    const data = await api(`/everything/search?${params.toString()}`);
    if (token !== everythingSearchToken) return;
    renderEverythingResults(data, {
      everything_version: data.everything_version,
      active_instance: data.active_instance,
      dll_path: data.dll_path,
      version_conflict: data.version_conflict,
    });
  } catch (e) {
    if (token !== everythingSearchToken) return;
    renderEverythingResults(null, null);
    if (summary) summary.textContent = '';
    await showAlert(`${ev('everything.searchFailed', '搜索失败')}: ${e.message}`);
  } finally {
    if (token === everythingSearchToken && searchBtn) {
      searchBtn.disabled = !everythingAvailable;
    }
  }
}

async function openEverythingPath(path, isDir) {
  if (!path) return;
  try {
    await api('/files/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  } catch (e) {
    await showAlert(`${ev('everything.openFailed', '打开失败')}: ${e.message}`);
  }
}

async function copyEverythingPath(path) {
  if (!path) return;
  if (typeof copyAppClipboard === 'function') {
    await copyAppClipboard(path);
    return;
  }
  try {
    await navigator.clipboard.writeText(path);
  } catch (e) {
    await showAlert(ev('everything.copyFailed', '复制失败'));
  }
}

function bindEverythingEvents() {
  if (everythingBound) return;
  everythingBound = true;

  document.getElementById('everything-search-btn')?.addEventListener('click', () => {
    void runEverythingSearch();
  });

  document.getElementById('everything-query')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void runEverythingSearch();
    }
  });

  ['everything-limit', 'everything-match-path', 'everything-path-filter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', saveEverythingSettings);
  });
  document.getElementById('everything-path-filter')?.addEventListener('blur', saveEverythingSettings);

  document.getElementById('everything-results-body')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    const row = e.target.closest('.everything-result-row');
    if (!row) return;
    const path = row.dataset.path;
    const isDir = row.dataset.isDir === '1';
    if (!btn) {
      void openEverythingPath(path, isDir);
      return;
    }
    const action = btn.dataset.action;
    if (action === 'open') void openEverythingPath(path, isDir);
    if (action === 'copy') void copyEverythingPath(path);
  });

  document.getElementById('everything-results-body')?.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.everything-result-row');
    if (!row) return;
    void openEverythingPath(row.dataset.path, row.dataset.isDir === '1');
  });
}

function initEverythingPage() {
  bindEverythingEvents();
  applyEverythingSettings();
  void autoStartEverything();
  const queryEl = document.getElementById('everything-query');
  if (queryEl && document.getElementById('page-everything')?.classList.contains('active')) {
    queryEl.focus();
    queryEl.select();
  }
}

window.initEverythingPage = initEverythingPage;

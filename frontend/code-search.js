/** Code page sidebar content search (VS Code / Cursor style). */

let codeSearchToken = 0;
let codeSearchDebounceTimer = null;
let codeSearchReplaceCollapsed = false;
let codeSearchLastFiles = [];

function codeSearchT(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function getCodeWorkspaceRoot() {
  return typeof workspaceRoot !== 'undefined' ? workspaceRoot : '';
}

function codeSearchQueryParams() {
  const q = document.getElementById('code-content-search-query')?.value || '';
  const include = document.getElementById('code-search-include')?.value || '';
  const exclude = document.getElementById('code-search-exclude')?.value || '';
  const caseSensitive = document.getElementById('code-search-match-case')?.classList.contains('active') || false;
  const wholeWord = document.getElementById('code-search-whole-word')?.classList.contains('active') || false;
  const regex = document.getElementById('code-search-regex')?.classList.contains('active') || false;
  return { q, include, exclude, caseSensitive, wholeWord, regex };
}

function codeSearchBuildUrl(root, params) {
  const search = new URLSearchParams({
    path: root,
    q: params.q,
    case_sensitive: String(params.caseSensitive),
    whole_word: String(params.wholeWord),
    regex: String(params.regex),
    include: params.include,
    exclude: params.exclude,
    limit: '300',
  });
  return `/files/content-search?${search.toString()}`;
}

function codeSearchHighlightPreview(text, matchText, params) {
  const raw = String(text || '');
  const needle = String(matchText || '');
  if (!needle) return escapeHtml(raw);
  const idx = params.caseSensitive
    ? raw.indexOf(needle)
    : raw.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return escapeHtml(raw);
  const before = escapeHtml(raw.slice(0, idx));
  const hit = escapeHtml(raw.slice(idx, idx + needle.length));
  const after = escapeHtml(raw.slice(idx + needle.length));
  return `${before}<mark class="code-search-mark">${hit}</mark>${after}`;
}

function renderCodeContentSearchResults(files, totalMatches, query) {
  const box = document.getElementById('code-content-search-results');
  if (!box) return;
  codeSearchLastFiles = Array.isArray(files) ? files : [];

  if (!query.trim()) {
    box.innerHTML = '';
    return;
  }

  if (!codeSearchLastFiles.length) {
    box.innerHTML = `<div class="code-search-empty">${escapeHtml(codeSearchT('code.search.noResults', '未找到结果'))}</div>`;
    return;
  }

  const summary = codeSearchT('code.search.resultSummary', '{count} 个结果，{files} 个文件')
    .replace('{count}', String(totalMatches || 0))
    .replace('{files}', String(codeSearchLastFiles.length));

  box.innerHTML = `
    <div class="code-search-summary">${escapeHtml(summary)}</div>
    ${codeSearchLastFiles.map((file) => {
      const matches = file.matches || [];
      return `
        <div class="code-search-file-group" data-path="${escapeAttr(file.path)}">
          <button type="button" class="code-search-file-header" data-path="${escapeAttr(file.path)}">
            <span class="code-search-file-chevron" aria-hidden="true">▼</span>
            <span class="code-search-file-name">${escapeHtml(file.name || file.relative || '')}</span>
            <span class="code-search-file-count">${matches.length}</span>
          </button>
          <div class="code-search-matches">
            ${matches.map((match) => `
              <button type="button" class="code-search-match-row"
                data-path="${escapeAttr(file.path)}"
                data-line="${match.line}"
                data-column="${match.column}">
                <span class="code-search-match-line">${match.line}</span>
                <span class="code-search-match-preview">${codeSearchHighlightPreview(match.preview, match.match, codeSearchQueryParams())}</span>
              </button>
            `).join('')}
          </div>
        </div>`;
    }).join('')}
  `;

  box.querySelectorAll('.code-search-file-header').forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.closest('.code-search-file-group');
      if (!group) return;
      const collapsed = group.classList.toggle('is-collapsed');
      const chevron = btn.querySelector('.code-search-file-chevron');
      if (chevron) chevron.textContent = collapsed ? '▶' : '▼';
    });
  });

  box.querySelectorAll('.code-search-match-row').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const path = btn.dataset.path || '';
      const line = Number(btn.dataset.line || 1);
      const column = Number(btn.dataset.column || 1);
      if (!path || typeof openCursorFile !== 'function') return;
      await openCursorFile(path, { line, column });
    });
  });
}

async function runCodeContentSearch() {
  const root = getCodeWorkspaceRoot();
  const params = codeSearchQueryParams();
  const q = params.q.trim();
  const box = document.getElementById('code-content-search-results');
  if (!q) {
    codeSearchToken += 1;
    if (box) box.innerHTML = '';
    codeSearchLastFiles = [];
    return;
  }
  if (!root) return;

  const token = ++codeSearchToken;
  if (box) box.innerHTML = `<div class="code-search-loading">${escapeHtml(codeSearchT('code.search.searching', '搜索中…'))}</div>`;

  try {
    const data = await api(codeSearchBuildUrl(root, params));
    if (token !== codeSearchToken) return;
    renderCodeContentSearchResults(data.files || [], data.total_matches || 0, q);
  } catch (err) {
    if (token !== codeSearchToken) return;
    if (box) box.innerHTML = `<div class="code-search-error">${escapeHtml(err.message)}</div>`;
  }
}

function scheduleCodeContentSearch() {
  clearTimeout(codeSearchDebounceTimer);
  codeSearchDebounceTimer = setTimeout(() => runCodeContentSearch(), 280);
}

async function refreshOpenEditorFile(path) {
  if (!path || typeof openFiles === 'undefined' || !openFiles.has(path)) return;
  try {
    const data = await api(`/files/text?path=${encodeURIComponent(path)}`);
    const entry = openFiles.get(path);
    if (!entry?.model) return;
    entry.model.setValue(data.content || '');
    entry.dirty = false;
    if (typeof renderCursorTabs === 'function') renderCursorTabs();
  } catch {
    /* ignore stale buffer */
  }
}

async function runCodeReplaceAll() {
  const root = getCodeWorkspaceRoot();
  const params = codeSearchQueryParams();
  const q = params.q.trim();
  if (!q) return;
  if (!root) return;

  const replacement = document.getElementById('code-content-search-replace')?.value || '';
  const preserveCase = document.getElementById('code-search-preserve-case')?.classList.contains('active') || false;

  const confirmText = codeSearchT('code.search.replaceAllConfirm', '将在工作区内替换所有匹配项，是否继续？');
  if (typeof showConfirm === 'function' && !(await showConfirm(confirmText, { danger: true }))) return;

  try {
    const data = await api('/files/content-replace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: root,
        query: q,
        replacement,
        case_sensitive: params.caseSensitive,
        whole_word: params.wholeWord,
        regex: params.regex,
        preserve_case: preserveCase,
        include: params.include,
        exclude: params.exclude,
      }),
    });
    const changedPaths = Array.isArray(data.paths) ? data.paths : [];
    for (const path of changedPaths) {
      await refreshOpenEditorFile(path);
    }
    if (typeof refreshCursorFileTree === 'function') refreshCursorFileTree();
    await runCodeContentSearch();
    const msg = codeSearchT('code.search.replaceDone', '已替换 {count} 处，涉及 {files} 个文件')
      .replace('{count}', String(data.total_replacements || 0))
      .replace('{files}', String(data.changed_files || 0));
    if (typeof showAlert === 'function') await showAlert(msg);
  } catch (err) {
    if (typeof showAlert === 'function') await showAlert(err.message);
  }
}

function setCodeSidebarTab(tabId) {
  const explorer = document.getElementById('code-sidebar-explorer');
  const search = document.getElementById('code-sidebar-search');
  document.querySelectorAll('.code-sidebar-tab').forEach((btn) => {
    const active = btn.dataset.codeSidebarTab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if (explorer) {
    explorer.classList.toggle('hidden', tabId !== 'explorer');
  }
  if (search) {
    const showSearch = tabId === 'search';
    search.classList.toggle('hidden', !showSearch);
    search.hidden = !showSearch;
    if (showSearch) {
      document.getElementById('code-content-search-query')?.focus();
    }
  }
}

function clearCodeContentSearch() {
  codeSearchToken += 1;
  const ids = [
    'code-content-search-query',
    'code-content-search-replace',
    'code-search-include',
    'code-search-exclude',
  ];
  ids.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const box = document.getElementById('code-content-search-results');
  if (box) box.innerHTML = '';
  codeSearchLastFiles = [];
}

function toggleCodeSearchReplaceBlock() {
  const block = document.getElementById('code-search-replace-block');
  const btn = document.getElementById('code-search-toggle-replace');
  if (!block || !btn) return;
  codeSearchReplaceCollapsed = !codeSearchReplaceCollapsed;
  block.classList.toggle('hidden', codeSearchReplaceCollapsed);
  btn.setAttribute('aria-expanded', codeSearchReplaceCollapsed ? 'false' : 'true');
  btn.classList.toggle('is-collapsed', codeSearchReplaceCollapsed);
}

function bindCodeSearchToggle(btnId) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.addEventListener('click', () => {
    btn.classList.toggle('active');
    btn.setAttribute('aria-pressed', btn.classList.contains('active') ? 'true' : 'false');
    scheduleCodeContentSearch();
  });
}

function initCodeContentSearch() {
  document.querySelectorAll('.code-sidebar-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCodeSidebarTab(btn.dataset.codeSidebarTab || 'explorer');
    });
  });

  document.getElementById('code-search-toggle-replace')?.addEventListener('click', toggleCodeSearchReplaceBlock);
  document.getElementById('code-search-replace-all')?.addEventListener('click', () => runCodeReplaceAll());

  bindCodeSearchToggle('code-search-match-case');
  bindCodeSearchToggle('code-search-whole-word');
  bindCodeSearchToggle('code-search-regex');
  bindCodeSearchToggle('code-search-preserve-case');

  const queryInput = document.getElementById('code-content-search-query');
  queryInput?.addEventListener('input', scheduleCodeContentSearch);
  queryInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runCodeContentSearch();
    }
  });

  ['code-search-include', 'code-search-exclude'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('change', scheduleCodeContentSearch);
    el?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runCodeContentSearch();
      }
    });
  });

  document.addEventListener('code-workspace-changed', () => {
    clearCodeContentSearch();
  });

  document.addEventListener('localechange', () => {
    if (codeSearchLastFiles.length) {
      const params = codeSearchQueryParams();
      renderCodeContentSearchResults(codeSearchLastFiles, codeSearchLastFiles.reduce((n, f) => n + (f.matches?.length || 0), 0), params.q);
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCodeContentSearch);
} else {
  initCodeContentSearch();
}

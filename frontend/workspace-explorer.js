// --- 工作区侧边栏：资源管理器 + 内容搜索（Code / 知识库共用） ---

const WORKSPACE_EXPLORER_HTML = `
  <div class="code-sidebar-tabbar" role="tablist" aria-label="侧边栏">
    <button type="button" class="code-sidebar-tab active" data-ws-sidebar-tab="explorer" role="tab" aria-selected="true" data-i18n="code.sidebar.explorer">文件</button>
    <button type="button" class="code-sidebar-tab" data-ws-sidebar-tab="search" role="tab" aria-selected="false" data-i18n="code.sidebar.search">搜索</button>
  </div>
  <div class="code-sidebar-panel ws-explorer-panel" data-ws-panel="explorer" role="tabpanel">
    <div class="cursor-explorer-toolbar">
      <input type="search" class="cursor-explorer-search-input ws-file-search-input" data-i18n-placeholder="code.explorerSearchPlaceholder" placeholder="搜索文件…" autocomplete="off" spellcheck="false" aria-label="搜索文件">
      <div class="cursor-explorer-toolbar-actions">
        <button type="button" class="cursor-sidebar-action ws-new-file-btn" title="新建文件" aria-label="新建文件">+</button>
        <button type="button" class="cursor-sidebar-action ws-new-folder-btn" title="新建文件夹" aria-label="新建文件夹">📁</button>
        <button type="button" class="cursor-sidebar-action ws-refresh-tree-btn" title="刷新" aria-label="刷新">↻</button>
      </div>
    </div>
    <div class="cursor-explorer-tree-wrap">
      <div class="cursor-file-tree ws-file-tree"></div>
      <div class="cursor-file-search-results ws-file-search-results hidden" aria-live="polite"></div>
    </div>
  </div>
  <div class="code-sidebar-panel ws-search-panel hidden" data-ws-panel="search" role="tabpanel" hidden>
    <div class="code-search-panel">
      <div class="code-search-row">
        <button type="button" class="code-search-collapse-btn ws-toggle-replace-btn" aria-expanded="true" title="折叠替换" aria-label="折叠替换">
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div class="code-search-field">
          <input type="text" class="code-search-input ws-content-search-query" data-i18n-placeholder="code.search.queryPlaceholder" placeholder="搜索" autocomplete="off" spellcheck="false" aria-label="搜索">
          <div class="code-search-field-actions">
            <button type="button" class="code-search-toggle ws-match-case-btn" title="区分大小写" aria-label="区分大小写" aria-pressed="false">Aa</button>
            <button type="button" class="code-search-toggle ws-whole-word-btn" title="全字匹配" aria-label="全字匹配" aria-pressed="false">ab</button>
            <button type="button" class="code-search-toggle ws-regex-btn" title="正则表达式" aria-label="正则表达式" aria-pressed="false">.*</button>
          </div>
        </div>
      </div>
      <div class="code-search-replace-block ws-search-replace-block">
        <div class="code-search-row">
          <span class="code-search-collapse-spacer" aria-hidden="true"></span>
          <div class="code-search-field">
            <input type="text" class="code-search-input ws-content-search-replace" data-i18n-placeholder="code.search.replacePlaceholder" placeholder="替换" autocomplete="off" spellcheck="false" aria-label="替换">
            <div class="code-search-field-actions">
              <button type="button" class="code-search-toggle ws-preserve-case-btn" title="保持大小写" aria-label="保持大小写" aria-pressed="false">AB</button>
              <button type="button" class="code-search-action ws-replace-all-btn" data-i18n="code.search.replaceAll">全部替换</button>
            </div>
          </div>
        </div>
      </div>
      <div class="code-search-filter-row">
        <input type="text" class="code-search-filter-input ws-search-include" data-i18n-placeholder="code.search.includePlaceholder" placeholder="files to include" autocomplete="off" spellcheck="false" aria-label="files to include">
      </div>
      <div class="code-search-filter-row">
        <input type="text" class="code-search-filter-input ws-search-exclude" data-i18n-placeholder="code.search.excludePlaceholder" placeholder="files to exclude" autocomplete="off" spellcheck="false" aria-label="files to exclude">
      </div>
      <div class="code-content-search-results ws-content-search-results" aria-live="polite"></div>
    </div>
  </div>
`;

function wsT(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

class WorkspaceExplorer {
  constructor(root, config) {
    this.root = root;
    this.config = config;
    this.fileSearchToken = 0;
    this.contentSearchToken = 0;
    this.contentSearchDebounceTimer = null;
    this.contentSearchReplaceCollapsed = false;
    this.contentSearchLastFiles = [];

    this.els = {
      fileTree: root.querySelector('.ws-file-tree'),
      fileSearchInput: root.querySelector('.ws-file-search-input'),
      fileSearchResults: root.querySelector('.ws-file-search-results'),
      explorerPanel: root.querySelector('[data-ws-panel="explorer"]'),
      searchPanel: root.querySelector('[data-ws-panel="search"]'),
      contentSearchResults: root.querySelector('.ws-content-search-results'),
      contentSearchQuery: root.querySelector('.ws-content-search-query'),
      contentSearchReplace: root.querySelector('.ws-content-search-replace'),
      searchInclude: root.querySelector('.ws-search-include'),
      searchExclude: root.querySelector('.ws-search-exclude'),
      replaceBlock: root.querySelector('.ws-search-replace-block'),
      toggleReplaceBtn: root.querySelector('.ws-toggle-replace-btn'),
    };
  }

  getWorkspaceRoot() {
    return this.config.getWorkspaceRoot?.() || '';
  }

  bind() {
    const { root } = this;

    root.querySelectorAll('[data-ws-sidebar-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setSidebarTab(btn.dataset.wsSidebarTab || 'explorer');
      });
    });

    root.querySelector('.ws-new-file-btn')?.addEventListener('click', () => this.createFile());
    root.querySelector('.ws-new-folder-btn')?.addEventListener('click', () => this.createFolder());
    root.querySelector('.ws-refresh-tree-btn')?.addEventListener('click', () => this.refresh());

    const fileSearchInput = this.els.fileSearchInput;
    fileSearchInput?.addEventListener('input', () => {
      if (!fileSearchInput.value.trim()) this.clearFileSearch();
    });
    fileSearchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.runFileSearch(fileSearchInput.value);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.clearFileSearch();
        fileSearchInput.blur();
      }
    });

    this.els.toggleReplaceBtn?.addEventListener('click', () => this.toggleReplaceBlock());
    root.querySelector('.ws-replace-all-btn')?.addEventListener('click', () => this.runReplaceAll());

    ['ws-match-case-btn', 'ws-whole-word-btn', 'ws-regex-btn', 'ws-preserve-case-btn'].forEach((cls) => {
      const btn = root.querySelector(`.${cls}`);
      if (!btn) return;
      btn.addEventListener('click', () => {
        btn.classList.toggle('active');
        btn.setAttribute('aria-pressed', btn.classList.contains('active') ? 'true' : 'false');
        this.scheduleContentSearch();
      });
    });

    const queryInput = this.els.contentSearchQuery;
    queryInput?.addEventListener('input', () => this.scheduleContentSearch());
    queryInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.runContentSearch();
      }
    });

    [this.els.searchInclude, this.els.searchExclude].forEach((el) => {
      el?.addEventListener('change', () => this.scheduleContentSearch());
      el?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.runContentSearch();
        }
      });
    });

    if (this.config.workspaceChangedEvent) {
      document.addEventListener(this.config.workspaceChangedEvent, () => {
        this.clearContentSearch();
      });
    }

    document.addEventListener('localechange', () => {
      if (this.contentSearchLastFiles.length) {
        const params = this.contentSearchParams();
        const total = this.contentSearchLastFiles.reduce((n, f) => n + (f.matches?.length || 0), 0);
        this.renderContentSearchResults(this.contentSearchLastFiles, total, params.q);
      }
    });
  }

  setSidebarTab(tabId) {
    const explorer = this.els.explorerPanel;
    const search = this.els.searchPanel;
    this.root.querySelectorAll('[data-ws-sidebar-tab]').forEach((btn) => {
      const active = btn.dataset.wsSidebarTab === tabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (explorer) explorer.classList.toggle('hidden', tabId !== 'explorer');
    if (search) {
      const showSearch = tabId === 'search';
      search.classList.toggle('hidden', !showSearch);
      search.hidden = !showSearch;
      if (showSearch) this.els.contentSearchQuery?.focus();
    }
  }

  clearFileSearch() {
    this.fileSearchToken += 1;
    const { fileSearchInput, fileSearchResults, fileTree } = this.els;
    if (fileSearchInput) fileSearchInput.value = '';
    if (fileSearchResults) {
      fileSearchResults.innerHTML = '';
      fileSearchResults.classList.add('hidden');
    }
    fileTree?.classList.remove('hidden');
  }

  setFileSearchMode(active) {
    const { fileTree, fileSearchResults } = this.els;
    if (!fileTree || !fileSearchResults) return;
    fileTree.classList.toggle('hidden', active);
    fileSearchResults.classList.toggle('hidden', !active);
  }

  async refresh() {
    this.clearFileSearch();
    const tree = this.els.fileTree;
    const root = this.getWorkspaceRoot();
    if (!tree || !root) {
      if (tree) tree.innerHTML = '';
      return;
    }

    tree.innerHTML = '<div class="cursor-tree-loading">加载中…</div>';

    try {
      const data = await api(`/files?path=${encodeURIComponent(root)}`);
      tree.innerHTML = '';

      if (this.config.showRootEntry) {
        const label = this.config.getRootLabel?.() || '根目录';
        const rootNode = this.createTreeNode({
          name: label,
          path: root,
          is_dir: true,
        }, 0, true);
        tree.appendChild(rootNode);
        const children = rootNode.querySelector('.cursor-tree-children');
        if (children) {
          this.appendTreeEntries(children, data.entries || [], 1);
          children.classList.remove('hidden');
          children.dataset.loaded = '1';
          const row = rootNode.querySelector('.cursor-tree-row');
          if (row) row.querySelector('.cursor-tree-chevron').textContent = '▼';
        }
        this.config.expandedDirs?.add(root);
      } else {
        this.appendTreeEntries(tree, data.entries || [], 0);
      }

      this.bindTreeEvents(tree);
      await this.restoreExpandedState(tree);
    } catch (err) {
      tree.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
    }
  }

  createTreeNode(entry, depth, isRoot = false) {
    const pad = 8 + depth * 14;
    if (entry.is_dir) {
      const node = document.createElement('div');
      node.className = 'cursor-tree-node cursor-tree-dir';
      node.dataset.path = entry.path;
      node.dataset.depth = String(depth);
      node.innerHTML = `
        <button type="button" class="cursor-tree-row" style="padding-left:${pad}px">
          <span class="cursor-tree-chevron" aria-hidden="true">${isRoot ? '▼' : '▶'}</span>
          <span class="cursor-tree-icon" aria-hidden="true">📁</span>
          <span class="cursor-tree-label">${escapeHtml(entry.name)}</span>
        </button>
        <div class="cursor-tree-children ${isRoot ? '' : 'hidden'}"></div>
      `;
      return node;
    }

    const fileNode = document.createElement('div');
    fileNode.className = 'cursor-tree-node cursor-tree-file';
    fileNode.dataset.path = entry.path;
    if (this.config.enableFileDrag) {
      fileNode.draggable = true;
      fileNode.addEventListener('dragstart', (e) => {
        if (!entry.path) return;
        e.dataTransfer?.setData('application/x-devtool-path', entry.path);
        e.dataTransfer?.setData('text/plain', entry.path);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
    }
    fileNode.innerHTML = `
      <button type="button" class="cursor-tree-row" style="padding-left:${pad}px">
        <span class="cursor-tree-chevron placeholder" aria-hidden="true"></span>
        <span class="cursor-tree-icon" aria-hidden="true">📄</span>
        <span class="cursor-tree-label">${escapeHtml(entry.name)}</span>
      </button>
    `;
    return fileNode;
  }

  appendTreeEntries(parentEl, entries, depth) {
    entries.forEach((entry) => {
      parentEl.appendChild(this.createTreeNode(entry, depth));
    });
  }

  async restoreExpandedState(tree) {
    const workspaceRoot = this.getWorkspaceRoot();
    const expandedDirs = this.config.expandedDirs;
    if (!expandedDirs) return;
    const paths = [...expandedDirs]
      .filter((p) => p && p !== workspaceRoot)
      .sort((a, b) => a.length - b.length);
    for (const path of paths) {
      const node = [...tree.querySelectorAll('.cursor-tree-dir')].find((n) => n.dataset.path === path);
      if (!node) continue;
      const children = node.querySelector('.cursor-tree-children');
      if (children?.classList.contains('hidden')) {
        await this.expandTreeNode(node);
      }
    }
  }

  bindTreeEvents(container) {
    container.querySelectorAll('.cursor-tree-row').forEach((row) => {
      row.addEventListener('click', async (e) => {
        e.stopPropagation();
        const node = row.parentElement;
        if (!node) return;
        const path = node.dataset.path;
        const workspaceRoot = this.getWorkspaceRoot();

        if (node.classList.contains('cursor-tree-file')) {
          if (this.config.setFocusedDir) {
            this.config.setFocusedDir(path.replace(/[/\\][^/\\]+$/, '') || workspaceRoot);
          }
          await this.config.onOpenFile?.(path);
          this.highlightFile(path);
          return;
        }

        if (this.config.setFocusedDir) this.config.setFocusedDir(path);
        const children = node.querySelector('.cursor-tree-children');
        const expanded = children && !children.classList.contains('hidden');
        if (expanded) {
          children.classList.add('hidden');
          row.querySelector('.cursor-tree-chevron').textContent = '▶';
          this.config.expandedDirs?.delete(path);
          this.config.saveExpandedDirs?.();
        } else {
          await this.expandTreeNode(node);
        }
      });
    });
  }

  async expandTreeNode(node) {
    if (!node) return;
    const path = node.dataset.path;
    const children = node.querySelector('.cursor-tree-children');
    const row = node.querySelector('.cursor-tree-row');
    if (!children || !row) return;

    if (children.dataset.loaded === '1' && children.children.length) {
      children.classList.remove('hidden');
      row.querySelector('.cursor-tree-chevron').textContent = '▼';
      this.config.expandedDirs?.add(path);
      this.config.saveExpandedDirs?.();
      return;
    }

    children.innerHTML = '<div class="cursor-tree-loading">…</div>';
    children.classList.remove('hidden');
    row.querySelector('.cursor-tree-chevron').textContent = '▼';

    try {
      const data = await api(`/files?path=${encodeURIComponent(path)}`);
      const depth = parseInt(node.dataset.depth || '0', 10) + 1;
      children.innerHTML = '';
      this.appendTreeEntries(children, data.entries || [], depth);
      children.dataset.loaded = '1';
      this.bindTreeEvents(children);
      this.config.expandedDirs?.add(path);
      this.config.saveExpandedDirs?.();
    } catch (err) {
      children.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
    }
  }

  highlightFile(path) {
    const tree = this.els.fileTree;
    if (!tree) return;
    tree.querySelectorAll('.cursor-tree-row.active').forEach((r) => r.classList.remove('active'));
    tree.querySelectorAll('.cursor-tree-file').forEach((node) => {
      if (node.dataset.path === path) {
        const row = node.querySelector('.cursor-tree-row');
        if (row) row.classList.add('active');
      }
    });
  }

  createParentPath() {
    const root = this.getWorkspaceRoot();
    const focused = this.config.getFocusedDir?.();
    return focused || root;
  }

  async createFile() {
    const root = this.getWorkspaceRoot();
    if (!root) {
      if (this.config.onNoWorkspace) {
        await this.config.onNoWorkspace();
      } else {
        await showAlert(wsT('code.explorer.noWorkspace', '请先选择或创建工作区'));
      }
      return;
    }
    const name = await showPrompt('', '', { title: '新文件', message: '新文件名' });
    if (!name?.trim()) return;
    const parent = this.createParentPath();
    const sep = parent.includes('/') ? '/' : '\\';
    const path = parent.endsWith(sep) ? parent + name.trim() : `${parent}${sep}${name.trim()}`;
    try {
      await api('/files/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content: '' }),
      });
      await this.refresh();
      await this.config.onOpenFile?.(path);
    } catch (err) {
      await showAlert(`创建失败: ${err.message}`);
    }
  }

  async createFolder() {
    const root = this.getWorkspaceRoot();
    if (!root) {
      if (this.config.onNoWorkspace) {
        await this.config.onNoWorkspace();
      } else {
        await showAlert(wsT('code.explorer.noWorkspace', '请先选择或创建工作区'));
      }
      return;
    }
    const name = await showPrompt('', '', { title: '新文件夹', message: '新文件夹名称' });
    if (!name?.trim()) return;
    const parent = this.createParentPath();
    const sep = parent.includes('/') ? '/' : '\\';
    const path = parent.endsWith(sep) ? parent + name.trim() : `${parent}${sep}${name.trim()}`;
    try {
      await api('/files/mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      if (this.config.expandedDirs) {
        this.config.expandedDirs.add(parent);
        this.config.saveExpandedDirs?.();
      }
      await this.refresh();
    } catch (err) {
      await showAlert(`创建失败: ${err.message}`);
    }
  }

  async runFileSearch(query) {
    const q = String(query || '').trim();
    if (!q) {
      this.clearFileSearch();
      return;
    }
    const root = this.getWorkspaceRoot();
    if (!root) return;

    const token = ++this.fileSearchToken;
    const results = this.els.fileSearchResults;
    if (results) {
      results.innerHTML = '<div class="cursor-tree-loading">…</div>';
      this.setFileSearchMode(true);
    }

    try {
      const data = await api(`/files/search?path=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}&limit=200`);
      if (token !== this.fileSearchToken) return;
      this.renderFileSearchResults(data.results || [], q);
    } catch (err) {
      if (token !== this.fileSearchToken) return;
      if (results) {
        results.innerHTML = `<div class="cursor-tree-error">${escapeHtml(err.message)}</div>`;
        this.setFileSearchMode(true);
      }
    }
  }

  renderFileSearchResults(items, query) {
    const results = this.els.fileSearchResults;
    if (!results) return;
    if (!items.length) {
      const emptyText = wsT('code.explorerSearchNoResults', '未找到匹配文件');
      results.innerHTML = `<div class="cursor-tree-empty">${escapeHtml(emptyText)}</div>`;
      this.setFileSearchMode(true);
      return;
    }
    results.innerHTML = items.map((item) => `
      <button type="button" class="cursor-search-result-row" data-path="${escapeAttr(item.path)}" title="${escapeAttr(item.path)}">
        <span class="cursor-tree-icon" aria-hidden="true">📄</span>
        <span class="cursor-search-result-main">
          <span class="cursor-search-result-name">${escapeHtml(item.name)}</span>
          <span class="cursor-search-result-path">${escapeHtml(item.relative || item.name)}</span>
        </span>
      </button>
    `).join('');
    results.querySelectorAll('.cursor-search-result-row').forEach((row) => {
      row.addEventListener('click', async () => {
        const path = row.dataset.path || '';
        await this.config.onOpenFile?.(path);
        this.highlightFile(path);
      });
    });
    this.setFileSearchMode(true);
  }

  contentSearchParams() {
    const root = this.root;
    const q = this.els.contentSearchQuery?.value || '';
    const include = this.els.searchInclude?.value || '';
    const exclude = this.els.searchExclude?.value || '';
    const caseSensitive = root.querySelector('.ws-match-case-btn')?.classList.contains('active') || false;
    const wholeWord = root.querySelector('.ws-whole-word-btn')?.classList.contains('active') || false;
    const regex = root.querySelector('.ws-regex-btn')?.classList.contains('active') || false;
    return { q, include, exclude, caseSensitive, wholeWord, regex };
  }

  contentSearchBuildUrl(root, params) {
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

  contentSearchHighlightPreview(text, matchText, params) {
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

  renderContentSearchResults(files, totalMatches, query) {
    const box = this.els.contentSearchResults;
    if (!box) return;
    this.contentSearchLastFiles = Array.isArray(files) ? files : [];

    if (!query.trim()) {
      box.innerHTML = '';
      return;
    }

    if (!this.contentSearchLastFiles.length) {
      box.innerHTML = `<div class="code-search-empty">${escapeHtml(wsT('code.search.noResults', '未找到结果'))}</div>`;
      return;
    }

    const summary = wsT('code.search.resultSummary', '{count} 个结果，{files} 个文件')
      .replace('{count}', String(totalMatches || 0))
      .replace('{files}', String(this.contentSearchLastFiles.length));

    const params = this.contentSearchParams();
    box.innerHTML = `
      <div class="code-search-summary">${escapeHtml(summary)}</div>
      ${this.contentSearchLastFiles.map((file) => {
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
                  <span class="code-search-match-preview">${this.contentSearchHighlightPreview(match.preview, match.match, params)}</span>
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
        if (!path) return;
        await this.config.onOpenFile?.(path, { line, column });
      });
    });
  }

  async runContentSearch() {
    const root = this.getWorkspaceRoot();
    const params = this.contentSearchParams();
    const q = params.q.trim();
    const box = this.els.contentSearchResults;
    if (!q) {
      this.contentSearchToken += 1;
      if (box) box.innerHTML = '';
      this.contentSearchLastFiles = [];
      return;
    }
    if (!root) return;

    const token = ++this.contentSearchToken;
    if (box) box.innerHTML = `<div class="code-search-loading">${escapeHtml(wsT('code.search.searching', '搜索中…'))}</div>`;

    try {
      const data = await api(this.contentSearchBuildUrl(root, params));
      if (token !== this.contentSearchToken) return;
      this.renderContentSearchResults(data.files || [], data.total_matches || 0, q);
    } catch (err) {
      if (token !== this.contentSearchToken) return;
      if (box) box.innerHTML = `<div class="code-search-error">${escapeHtml(err.message)}</div>`;
    }
  }

  scheduleContentSearch() {
    clearTimeout(this.contentSearchDebounceTimer);
    this.contentSearchDebounceTimer = setTimeout(() => this.runContentSearch(), 280);
  }

  clearContentSearch() {
    this.contentSearchToken += 1;
    [this.els.contentSearchQuery, this.els.contentSearchReplace, this.els.searchInclude, this.els.searchExclude]
      .forEach((el) => { if (el) el.value = ''; });
    if (this.els.contentSearchResults) this.els.contentSearchResults.innerHTML = '';
    this.contentSearchLastFiles = [];
  }

  toggleReplaceBlock() {
    const block = this.els.replaceBlock;
    const btn = this.els.toggleReplaceBtn;
    if (!block || !btn) return;
    this.contentSearchReplaceCollapsed = !this.contentSearchReplaceCollapsed;
    block.classList.toggle('hidden', this.contentSearchReplaceCollapsed);
    btn.setAttribute('aria-expanded', this.contentSearchReplaceCollapsed ? 'false' : 'true');
    btn.classList.toggle('is-collapsed', this.contentSearchReplaceCollapsed);
  }

  async runReplaceAll() {
    const root = this.getWorkspaceRoot();
    const params = this.contentSearchParams();
    const q = params.q.trim();
    if (!q || !root) return;

    const replacement = this.els.contentSearchReplace?.value || '';
    const preserveCase = this.root.querySelector('.ws-preserve-case-btn')?.classList.contains('active') || false;

    const confirmText = wsT('code.search.replaceAllConfirm', '将在工作区内替换所有匹配项，是否继续？');
    if (!(await showConfirm(confirmText, { danger: true }))) return;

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
      if (this.config.onRefreshEditorFile) {
        for (const path of changedPaths) {
          await this.config.onRefreshEditorFile(path);
        }
      }
      await this.refresh();
      await this.runContentSearch();
      const msg = wsT('code.search.replaceDone', '已替换 {count} 处，涉及 {files} 个文件')
        .replace('{count}', String(data.total_replacements || 0))
        .replace('{files}', String(data.changed_files || 0));
      await showAlert(msg);
    } catch (err) {
      await showAlert(err.message);
    }
  }

  showError(message) {
    const tree = this.els.fileTree;
    if (tree) tree.innerHTML = `<div class="cursor-tree-error">${escapeHtml(message)}</div>`;
  }
}

function createWorkspaceExplorer(mountEl, config = {}) {
  if (!mountEl) return null;
  mountEl.classList.add('workspace-explorer');
  mountEl.innerHTML = WORKSPACE_EXPLORER_HTML;
  if (typeof applyI18n === 'function') applyI18n(mountEl);
  const instance = new WorkspaceExplorer(mountEl, config);
  instance.bind();
  return instance;
}

window.createWorkspaceExplorer = createWorkspaceExplorer;

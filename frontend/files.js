// --- 文件浏览（多文件夹 Tab） ---

let filesTabManager = null;
let filesPageInitialized = false;

function pathBasename(path) {
  if (!path) return '新文件夹';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

function pathSeparator(path) {
  return path && path.includes('\\') ? '\\' : '/';
}

function getParentPath(path) {
  if (!path) return '';
  const normalized = path.replace(/[/\\]+$/, '');
  if (/^[A-Za-z]:\\?$/.test(normalized)) return '';
  if (/^\\\\[^\\]+\\[^\\]+$/.test(normalized)) return '';
  const parent = normalized.replace(/[/\\][^/\\]+$/, '');
  if (!parent || parent === normalized) return '';
  if (/^[A-Za-z]:$/.test(parent)) return parent + '\\';
  return parent;
}

function buildPathSegments(fullPath) {
  if (!fullPath) return [];
  const sep = pathSeparator(fullPath);
  let rest = fullPath.replace(/[/\\]+$/, '');
  const segments = [];

  if (rest.startsWith('\\\\')) {
    const uncMatch = rest.match(/^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/);
    if (uncMatch) {
      const root = `\\\\${uncMatch[1]}\\${uncMatch[2]}`;
      segments.push({ label: uncMatch[2], path: root });
      if (uncMatch[3]) {
        let acc = root;
        for (const part of uncMatch[3].split('\\').filter(Boolean)) {
          acc += '\\' + part;
          segments.push({ label: part, path: acc });
        }
      }
      return segments;
    }
  }

  if (/^[A-Za-z]:/.test(rest)) {
    const drive = rest.slice(0, 2);
    segments.push({ label: drive, path: drive + sep });
    rest = rest.slice(2).replace(/^[/\\]/, '');
  }

  if (!rest) return segments;

  const parts = rest.split(/[/\\]/).filter(Boolean);
  let acc = segments.length ? segments[0].path.replace(/[/\\]+$/, '') : '';
  for (const part of parts) {
    acc = acc ? acc + sep + part : part;
    segments.push({ label: part, path: acc });
  }
  return segments;
}

function ensureTabHistory(tab) {
  if (!tab.history || tab.history.length === 0) {
    tab.history = tab.path ? [tab.path] : [];
    tab.historyIndex = tab.path ? 0 : -1;
  }
}

function initTabHistory(tab, path) {
  tab.history = path ? [path] : [];
  tab.historyIndex = path ? 0 : -1;
}

async function pickFolderPath() {
  try {
    const result = await api('/pick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'folder' }),
    });
    if (result.cancelled) return null;
    return result.path;
  } catch (e) {
    alert(`选择文件夹失败: ${e.message}`);
    return null;
  }
}

async function createFilesTab(initialPath) {
  let path = initialPath || '';
  if (!path) {
    path = getProjectCwd() || '';
  }
  if (!path) {
    path = await pickFolderPath();
    if (!path) return null;
  }
  const tab = {
    id: generateTabId(),
    path,
    title: pathBasename(path),
  };
  initTabHistory(tab, path);
  return tab;
}

function renderFilesPanel(tab, panelEl) {
  ensureTabHistory(tab);

  panelEl.innerHTML = `
    <div class="files-panel">
      <div class="files-nav-bar">
        <div class="files-nav-buttons">
          <button type="button" class="files-nav-btn files-back" title="后退" aria-label="后退">←</button>
          <button type="button" class="files-nav-btn files-forward" title="前进" aria-label="前进">→</button>
          <button type="button" class="files-nav-btn files-up" title="上级文件夹" aria-label="上级文件夹">↑</button>
        </div>
        <div class="files-address-bar">
          <div class="files-breadcrumb"></div>
        </div>
        <button type="button" class="btn btn-sm files-pick">选择文件夹</button>
      </div>
      <div class="files-list"><div class="loading">加载中...</div></div>
    </div>
  `;

  panelEl.querySelector('.files-back').addEventListener('click', () => goFilesBack(tab, panelEl));
  panelEl.querySelector('.files-forward').addEventListener('click', () => goFilesForward(tab, panelEl));
  panelEl.querySelector('.files-up').addEventListener('click', () => {
    const parent = getParentPath(tab.path);
    if (parent) navigateFiles(tab, panelEl, parent);
  });

  panelEl.querySelector('.files-pick').addEventListener('click', async () => {
    const picked = await pickFolderPath();
    if (picked) navigateFiles(tab, panelEl, picked);
  });

  loadFilesInPanel(tab, panelEl, tab.path || '');
}

function updateFilesNavState(tab, panelEl) {
  ensureTabHistory(tab);
  const back = panelEl.querySelector('.files-back');
  const forward = panelEl.querySelector('.files-forward');
  const up = panelEl.querySelector('.files-up');
  if (back) back.disabled = tab.historyIndex <= 0;
  if (forward) forward.disabled = tab.historyIndex >= tab.history.length - 1;
  if (up) up.disabled = !getParentPath(tab.path);
}

function renderFilesBreadcrumb(tab, panelEl, currentPath) {
  const breadcrumb = panelEl.querySelector('.files-breadcrumb');
  if (!breadcrumb) return;

  const segments = buildPathSegments(currentPath);
  if (segments.length === 0) {
    breadcrumb.innerHTML = '<span class="breadcrumb-empty">未选择路径</span>';
    return;
  }

  breadcrumb.innerHTML = segments.map((seg, i) => {
    const sep = i > 0 ? '<span class="breadcrumb-sep">›</span>' : '';
    const isLast = i === segments.length - 1;
    return `${sep}<button type="button" class="breadcrumb-seg${isLast ? ' current' : ''}" data-path="${escapeAttr(seg.path)}">${escapeHtml(seg.label)}</button>`;
  }).join('');

  breadcrumb.querySelectorAll('.breadcrumb-seg').forEach(btn => {
    btn.addEventListener('click', () => navigateFiles(tab, panelEl, btn.dataset.path));
  });
}

function persistFilesTab(tab) {
  filesTabManager.updateTab(tab.id, {
    path: tab.path,
    title: tab.title,
    history: tab.history,
    historyIndex: tab.historyIndex,
  });
}

function navigateFiles(tab, panelEl, path) {
  ensureTabHistory(tab);
  if (!path) return;

  if (tab.history[tab.historyIndex] !== path) {
    if (tab.historyIndex < tab.history.length - 1) {
      tab.history = tab.history.slice(0, tab.historyIndex + 1);
    }
    tab.history.push(path);
    tab.historyIndex = tab.history.length - 1;
  }

  loadFilesInPanel(tab, panelEl, path);
}

function goFilesBack(tab, panelEl) {
  ensureTabHistory(tab);
  if (tab.historyIndex <= 0) return;
  tab.historyIndex--;
  loadFilesInPanel(tab, panelEl, tab.history[tab.historyIndex]);
}

function goFilesForward(tab, panelEl) {
  ensureTabHistory(tab);
  if (tab.historyIndex >= tab.history.length - 1) return;
  tab.historyIndex++;
  loadFilesInPanel(tab, panelEl, tab.history[tab.historyIndex]);
}

async function loadFilesInPanel(tab, panelEl, path) {
  const list = panelEl.querySelector('.files-list');
  list.innerHTML = '<div class="loading">加载中...</div>';

  if (!path) {
    list.innerHTML = '<div class="loading">请选择文件夹</div>';
    renderFilesBreadcrumb(tab, panelEl, '');
    updateFilesNavState(tab, panelEl);
    return;
  }

  try {
    const data = await api(`/files?path=${encodeURIComponent(path)}`);
    tab.path = data.path;
    tab.title = pathBasename(data.path);
    if (tab.history[tab.historyIndex] !== data.path) {
      tab.history[tab.historyIndex] = data.path;
    }
    persistFilesTab(tab);

    renderFilesBreadcrumb(tab, panelEl, data.path);
    updateFilesNavState(tab, panelEl);

    if (data.entries.length === 0) {
      list.innerHTML = '<div class="loading">空目录</div>';
      return;
    }

    list.innerHTML = data.entries.map(entry => {
      const icon = entry.is_dir ? '📁' : '📄';
      const size = entry.is_dir ? '' : formatSize(entry.size);
      return `<div class="file-item" data-path="${escapeAttr(entry.path)}" data-is-dir="${entry.is_dir}">
        <span class="file-icon ${entry.is_dir ? 'dir' : ''}">${icon}</span>
        <span class="file-name">${escapeHtml(entry.name)}</span>
        <span class="file-size">${size}</span>
      </div>`;
    }).join('');

    list.querySelectorAll('.file-item').forEach(item => {
      item.addEventListener('click', () => {
        if (item.dataset.isDir === 'true') {
          navigateFiles(tab, panelEl, item.dataset.path);
        }
      });
      item.addEventListener('dblclick', () => {
        if (item.dataset.isDir === 'true') {
          setTerminalCwd(item.dataset.path);
          switchPage('terminal');
        }
      });
    });
  } catch (e) {
    list.innerHTML = `<div class="loading">错误: ${escapeHtml(e.message)}</div>`;
    renderFilesBreadcrumb(tab, panelEl, path);
    updateFilesNavState(tab, panelEl);
  }
}

function initFilesPage() {
  if (!filesPageInitialized) {
    filesTabManager = new SubTabManager({
      hostId: 'files-subtabs',
      storageKey: 'devtools_files_tabs',
      getCloseMessage: (tab) => `确定关闭文件夹标签「${tab.title}」？`,
      onAddTab: async () => {
        const path = await pickFolderPath();
        if (!path) return null;
        const tab = {
          id: generateTabId(),
          path,
          title: pathBasename(path),
        };
        initTabHistory(tab, path);
        return tab;
      },
      onRestoreTab: () => {
        const path = getProjectCwd() || '';
        const tab = {
          id: generateTabId(),
          path,
          title: pathBasename(path),
        };
        initTabHistory(tab, path);
        return tab;
      },
      renderPanelContent: renderFilesPanel,
    });
    filesPageInitialized = true;
  }

  const cwd = getProjectCwd();
  const defaultTab = cwd ? (() => {
    const tab = {
      id: generateTabId(),
      path: cwd,
      title: pathBasename(cwd),
    };
    initTabHistory(tab, cwd);
    return tab;
  })() : null;

  filesTabManager.refreshForProject(defaultTab);
}

async function refreshFilesTabs(defaultPath) {
  if (!filesTabManager) return;
  const cwd = defaultPath || getProjectCwd();
  const defaultTab = cwd ? (() => {
    const tab = {
      id: generateTabId(),
      path: cwd,
      title: pathBasename(cwd),
    };
    initTabHistory(tab, cwd);
    return tab;
  })() : null;
  await filesTabManager.refreshForProject(defaultTab);
}

// --- Git UI (Sublime Merge style, multi-repo tabs) ---

const LANE_COLORS = ['#58a6ff', '#bc8cff', '#3fb950', '#d29922', '#f85149', '#79c0ff'];
const LANE_W = 14;
const ROW_H = 52;

let gitProjectId = null;
let gitRepos = [];
let activeRepoId = null;
let selectedHash = 'WORKING';
let selectedCommitHashes = new Set();
let commitSelectionAnchor = null;
let commitRange = null;
let selectedFile = null;
let selectedStaged = false;
let repoStatus = null;
let commitFiles = [];
let graphCommits = [];
let commitDetail = null;
let gitUser = null;
let selectedTab = 'overview';
let allDiffsCollapsed = false;
let collapsedDiffPaths = new Set();
let lastDiffByKey = new Map();
let diffViewMode = 'inline';
const DIFF_VIEW_MODE_KEY = 'devtools_git_diff_mode';
let pendingRepoAddPath = '';
let pendingRepoAddName = '';
let gitRemoteBusy = false;

const GIT_MANY_FILES_THRESHOLD = 100;
let showAllWorkingFiles = false;

const STATUS_LABELS = {
  modified: 'M', added: 'A', deleted: 'D', untracked: '?',
  renamed: 'R', copied: 'C', conflict: 'U', changed: '~',
};
const STATUS_NAMES_ZH = {
  modified: '修改',
  added: '新增',
  deleted: '删除',
  renamed: '重命名',
  copied: '复制',
  untracked: '未跟踪',
  conflict: '冲突',
  changed: '变更',
};
const STATUS_COLORS = {
  modified: 'var(--warning)', added: 'var(--success)', deleted: 'var(--danger)',
  untracked: 'var(--text-muted)', renamed: 'var(--accent)', copied: 'var(--accent)',
  conflict: 'var(--danger)', changed: 'var(--text-secondary)',
};

function fileDiffKey(file) {
  return `${file.staged ? '1' : '0'}:${file.path}`;
}

function statusNameZh(status) {
  return STATUS_NAMES_ZH[status] || STATUS_NAMES_ZH.changed;
}

function fileTitleText(file) {
  const label = statusNameZh(file.status);
  if (file.old_path && file.old_path !== file.path) {
    return `[${label}] ${file.old_path} → ${file.path}`;
  }
  return `[${label}] ${file.path}`;
}

function isWorkingManyFiles() {
  return selectedHash === 'WORKING' && commitFiles.length > GIT_MANY_FILES_THRESHOLD;
}

function isManyFilesList() {
  return commitFiles.length > GIT_MANY_FILES_THRESHOLD;
}

function isManyFilesOverview() {
  return selectedTab === 'overview' && filesForCurrentTab().length > GIT_MANY_FILES_THRESHOLD;
}

function shouldCollapseWorkingFiles() {
  return isWorkingManyFiles() && !showAllWorkingFiles;
}

function resetWorkingFilesListMode() {
  showAllWorkingFiles = false;
}

function findCommitFile(path, staged) {
  const stagedFlag = staged === true || staged === 'true';
  return commitFiles.find((f) => f.path === path && Boolean(f.staged) === stagedFlag);
}

function computeWorkingFileStats(files) {
  const stats = {
    total: files.length,
    staged: 0,
    unstaged: 0,
    byStatus: {},
  };
  files.forEach((f) => {
    if (f.staged) stats.staged += 1;
    else stats.unstaged += 1;
    const status = f.status || 'changed';
    stats.byStatus[status] = (stats.byStatus[status] || 0) + 1;
  });
  return stats;
}

function formatWorkingFileStatsText(stats) {
  const sectionParts = [];
  if (stats.unstaged) sectionParts.push(`未暂存 ${stats.unstaged.toLocaleString()}`);
  if (stats.staged) sectionParts.push(`已暂存 ${stats.staged.toLocaleString()}`);
  const statusParts = Object.entries(stats.byStatus)
    .sort((a, b) => b[1] - a[1])
    .map(([status, count]) => `${statusNameZh(status)} ${count.toLocaleString()}`);
  return {
    section: sectionParts.join(' · ') || '—',
    status: statusParts.join(' · ') || '—',
  };
}

function setShowAllWorkingFiles(show) {
  if (!isWorkingManyFiles()) {
    showAllWorkingFiles = false;
    return;
  }
  showAllWorkingFiles = show;
  renderFileTabs();
  void renderDetailPanel();
}

function getWorkingActionState() {
  const enabled = isGitViewActive() && selectedHash === 'WORKING';
  const stats = computeWorkingFileStats(commitFiles);
  return {
    enabled,
    canStageAll: enabled && stats.unstaged > 0,
    canDiscardAll: enabled && stats.unstaged > 0,
    canCommit: enabled && stats.staged > 0,
    canCopyPaths: enabled && stats.total > 0,
    canShowAllFiles: enabled && isWorkingManyFiles() && !showAllWorkingFiles,
    canCollapseFiles: enabled && isWorkingManyFiles() && showAllWorkingFiles,
    stats,
  };
}

function setRepoActionButton(btn, disabled, disabledTitle = '') {
  if (!btn) return;
  btn.disabled = disabled;
  if (disabled && disabledTitle) {
    btn.title = disabledTitle;
  } else if (btn.dataset.defaultTitle !== undefined) {
    btn.title = btn.dataset.defaultTitle;
  }
}

function updateWorkingActionButtons() {
  const state = getWorkingActionState();
  const stageAllBtn = document.getElementById('repo-stage-all');
  const discardAllBtn = document.getElementById('repo-discard-all');
  const commitBtn = document.getElementById('repo-commit-btn');

  if (stageAllBtn && stageAllBtn.dataset.defaultTitle === undefined) {
    stageAllBtn.dataset.defaultTitle = stageAllBtn.title || '';
  }
  if (discardAllBtn && discardAllBtn.dataset.defaultTitle === undefined) {
    discardAllBtn.dataset.defaultTitle = discardAllBtn.title || '';
  }

  setRepoActionButton(stageAllBtn, !state.canStageAll, '没有可暂存的未暂存文件');
  setRepoActionButton(discardAllBtn, !state.canDiscardAll, '没有可丢弃的未暂存文件');
  setRepoActionButton(commitBtn, !state.canCommit, '请先暂存更改后再提交');

  document.querySelectorAll('[data-action="stage-all"]').forEach((btn) => {
    btn.disabled = !state.canStageAll;
    btn.title = state.canStageAll ? '' : '没有可暂存的未暂存文件';
  });
  document.querySelectorAll('[data-action="discard-all"]').forEach((btn) => {
    btn.disabled = !state.canDiscardAll;
    btn.title = state.canDiscardAll ? '' : '没有可丢弃的未暂存文件';
  });
  document.querySelectorAll('[data-action="copy-file-paths"]').forEach((btn) => {
    btn.disabled = !state.canCopyPaths;
    btn.title = state.canCopyPaths ? '' : '没有可复制的文件路径';
  });
  document.querySelectorAll('[data-action="show-all-files"]').forEach((btn) => {
    btn.disabled = !state.canShowAllFiles;
  });

  const collapseBtn = document.getElementById('git-collapse-files-btn');
  if (collapseBtn) collapseBtn.disabled = !state.canCollapseFiles;
}

async function copyWorkingFilePaths() {
  if (!commitFiles.length) {
    await showAlert('没有可复制的文件路径');
    return;
  }
  const paths = commitFiles.map((f) => f.path).join('\n');
  if (typeof copyAppClipboard === 'function') {
    await copyAppClipboard(paths);
  }
}

function formatCommitDetailTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: false,
  });
}

function initRepos() {
  diffViewMode = loadDiffViewMode();
  bindRepoEvents();
  syncDiffModeSwitchUI();
}

function loadDiffViewMode() {
  if (typeof uiGetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const v = uiGetGlobal('git.diff_view_mode');
    if (v === 'inline' || v === 'split') return v;
  }
  const stored = localStorage.getItem(DIFF_VIEW_MODE_KEY);
  if (stored === 'inline' || stored === 'split') return stored;
  return 'inline';
}

function saveDiffViewMode() {
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('git.diff_view_mode', diffViewMode);
  }
  localStorage.setItem(DIFF_VIEW_MODE_KEY, diffViewMode);
}

function setDiffViewMode(mode) {
  if (mode !== 'inline' && mode !== 'split') return;
  if (diffViewMode === mode) return;
  diffViewMode = mode;
  saveDiffViewMode();
  syncDiffModeSwitchUI();
  if (lastDiffByKey.size) rerenderDiffContents(lastDiffByKey);
}

function syncDiffModeSwitchUI() {
  document.querySelectorAll('.git-diff-mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.diffMode === diffViewMode);
  });
}

function renderDiffModeSwitchHtml() {
  return `
    <div class="git-diff-mode-switch" role="group" aria-label="Diff 显示方式">
      <button type="button" class="git-diff-mode-btn ${diffViewMode === 'inline' ? 'active' : ''}" data-diff-mode="inline">内联</button>
      <button type="button" class="git-diff-mode-btn ${diffViewMode === 'split' ? 'active' : ''}" data-diff-mode="split">并排</button>
    </div>`;
}

function renderCommitMetaFooterHtml() {
  const foldLabel = allDiffsCollapsed ? '展开全部' : '折叠全部';
  return `
    <div class="git-commit-meta-footer">
      <button type="button" class="btn btn-sm git-fold-all-btn">${escapeHtml(foldLabel)}</button>
      ${renderDiffModeSwitchHtml()}
    </div>`;
}

function rerenderDiffContents(diffByKey) {
  document.querySelectorAll('.git-diff-file').forEach((block) => {
    const key = block.dataset.key;
    const content = block.querySelector('.diff-content');
    if (!content || !diffByKey.has(key)) return;
    content.innerHTML = renderDiff(diffByKey.get(key));
  });
}

function bindRepoEvents() {
  document.getElementById('repo-refresh').addEventListener('click', () => refreshGitView());
  document.getElementById('repo-fetch').addEventListener('click', () => runGitRemoteAction('fetch'));
  document.getElementById('repo-pull').addEventListener('click', () => runGitRemoteAction('pull'));
  document.getElementById('repo-push').addEventListener('click', () => runGitRemoteAction('push'));
  document.getElementById('repo-stage-all').addEventListener('click', () => stageAllWorking());
  document.getElementById('repo-discard-all').addEventListener('click', discardAllWorking);
  document.getElementById('git-collapse-files-btn')?.addEventListener('click', () => setShowAllWorkingFiles(false));
  document.getElementById('repo-commit-btn').addEventListener('click', commitRepo);
  document.getElementById('git-detail-panel')?.addEventListener('click', (e) => {
    const modeBtn = e.target.closest('.git-diff-mode-btn');
    if (modeBtn) setDiffViewMode(modeBtn.dataset.diffMode);
    if (e.target.closest('.git-fold-all-btn')) toggleCollapseAllDiffs();
  });
  document.getElementById('repo-branch').addEventListener('change', checkoutBranch);
  document.getElementById('git-wd-row').addEventListener('click', () => selectCommit('WORKING'));

  document.getElementById('repo-tab-add').addEventListener('click', openRepoAddModal);
  document.getElementById('repo-add-cancel').addEventListener('click', closeRepoAddModal);
  document.getElementById('repo-add-form').addEventListener('submit', submitRepoAdd);

  document.querySelectorAll('[data-close-repo-modal]').forEach(el => {
    el.addEventListener('click', closeRepoAddModal);
  });

  document.getElementById('repo-init-cancel')?.addEventListener('click', closeRepoInitModal);
  document.querySelectorAll('[data-close-repo-init]').forEach(el => {
    el.addEventListener('click', closeRepoInitModal);
  });
  document.getElementById('repo-init-confirm')?.addEventListener('click', () => {
    if (!pendingRepoAddPath) {
      closeRepoInitModal();
      return;
    }
    addGitRepo(pendingRepoAddPath, pendingRepoAddName, true);
  });

  initTabListDragReorder(document.getElementById('git-repo-tabs'), {
    itemSelector: '.git-repo-tab',
    getItemId: (el) => el.dataset.id,
    onReorder: (fromId, beforeId) => {
      gitRepos = reorderById(gitRepos, fromId, beforeId, (r) => r.id);
      saveTabOrder('repos.tab_order', gitRepos, (r) => r.id);
      renderRepoTabs();
    },
  });
}

function activeRepoStorageKey() {
  const id = getActiveProjectId();
  return `devtools_active_repo:${id || 'global'}`;
}

function saveActiveRepoId() {
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('repos.active_repo_id', activeRepoId || null);
  }
  const key = activeRepoStorageKey();
  if (activeRepoId) {
    localStorage.setItem(key, activeRepoId);
  } else {
    localStorage.removeItem(key);
  }
}

function loadStoredActiveRepoId() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('repos.active_repo_id');
    if (scoped) return scoped;
  }
  return localStorage.getItem(activeRepoStorageKey());
}

function getActiveRepo() {
  return gitRepos.find(r => r.id === activeRepoId) || null;
}

function isGitViewActive() {
  const repo = getActiveRepo();
  return Boolean(activeRepoId && repo && repo.is_git && !repo.missing);
}

function getGitDisabledMessage() {
  if (!getActiveProjectId()) return '请先在侧边栏选择或创建项目';
  if (!gitRepos.length) return '暂无仓库，点击右侧 + 添加';
  if (!activeRepoId) return '请选择或添加仓库';
  const repo = getActiveRepo();
  if (!repo) return '请选择仓库';
  if (repo.missing) return `仓库路径无效或不存在：${repo.path || ''}`;
  if (!repo.is_git) return '当前选中的不是 Git 仓库';
  return '';
}

function updateGitShellState(message) {
  const shell = document.getElementById('git-shell');
  const overlay = document.getElementById('git-shell-disabled-overlay');
  const msgEl = document.getElementById('git-shell-disabled-msg');
  const enabled = isGitViewActive();
  if (shell) shell.classList.toggle('is-disabled', !enabled);
  if (overlay) overlay.classList.toggle('hidden', enabled);
  if (msgEl) msgEl.textContent = message || getGitDisabledMessage();
  document.querySelectorAll('#repo-refresh, .git-remote-btn').forEach((btn) => {
    btn.disabled = !enabled || gitRemoteBusy;
  });
  document.getElementById('repo-branch')?.toggleAttribute('disabled', !enabled);
  updateWorkingActionButtons();
}

function setGitRemoteBusy(busy) {
  gitRemoteBusy = busy;
  updateGitShellState();
}

function pickDefaultRepoId() {
  const valid = gitRepos.find(r => !r.missing && r.is_git);
  return valid?.id || gitRepos[0]?.id || null;
}

function gitBase() {
  const id = getActiveProjectId();
  if (!id) throw new Error('请先选择项目');
  gitProjectId = id;
  return `/projects/${id}/git`;
}

function gitUrl(path) {
  const url = `${gitBase()}${path}`;
  if (!activeRepoId) return url;
  return `${url}${url.includes('?') ? '&' : '?'}repo_id=${encodeURIComponent(activeRepoId)}`;
}

async function gitApi(path, options = {}) {
  return api(gitUrl(path), options);
}

function setRepoAddPath(value) {
  const input = document.getElementById('repo-add-path');
  const display = document.getElementById('repo-add-path-display');
  const btn = input?.closest('.path-picker')?.querySelector('.path-picker-btn');
  input.value = value || '';
  if (display) {
    display.textContent = value || '';
    display.style.display = value ? 'block' : 'none';
  }
  if (btn) btn.classList.toggle('has-value', Boolean(value));
  const nameInput = document.getElementById('repo-add-name');
  if (value && !nameInput.value.trim()) {
    nameInput.value = value.split(/[/\\]/).pop() || '';
  }
}

async function openRepoAddModal() {
  if (!getActiveProjectId()) {
    await showAlert('请先选择项目');
    return;
  }
  document.getElementById('repo-add-form').reset();
  setRepoAddPath('');
  document.getElementById('repo-add-modal').classList.remove('hidden');
}

function closeRepoAddModal() {
  document.getElementById('repo-add-modal').classList.add('hidden');
}

function openRepoInitModal(path, name) {
  pendingRepoAddPath = path;
  pendingRepoAddName = name;
  const msg = document.getElementById('repo-init-message');
  if (msg) {
    msg.textContent = `文件夹「${pathBasename(path)}」还不是 Git 仓库。是否初始化并添加？`;
  }
  document.getElementById('repo-init-modal')?.classList.remove('hidden');
}

function closeRepoInitModal() {
  pendingRepoAddPath = '';
  pendingRepoAddName = '';
  document.getElementById('repo-init-modal')?.classList.add('hidden');
}

function pathBasename(path) {
  if (!path) return '';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

async function addGitRepo(path, name, init = false) {
  const projectId = gitProjectId || getActiveProjectId();
  if (!projectId) return;

  try {
    const repo = await api(`/projects/${projectId}/git/repos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, name, init }),
    });
    closeRepoAddModal();
    closeRepoInitModal();
    gitRepos = await api(`/projects/${projectId}/git/repos`);
    if (typeof placeNewTabAtEnd === 'function') {
      gitRepos = placeNewTabAtEnd(gitRepos, repo.id, 'repos.tab_order', (r) => r.id);
    } else if (typeof sortByStoredTabOrder === 'function') {
      gitRepos = sortByStoredTabOrder(gitRepos, 'repos.tab_order', (r) => r.id);
    }
    activeRepoId = repo.id;
    saveActiveRepoId();
    renderRepoTabs();
    selectedHash = 'WORKING';
    selectedFile = null;
    updateGitShellState();
    await loadProjects();
    await refreshGitView();
  } catch (err) {
    await showAlert(`添加失败: ${err.message}`);
  }
}

async function submitRepoAdd(e) {
  e.preventDefault();
  const path = document.getElementById('repo-add-path').value.trim();
  const name = document.getElementById('repo-add-name').value.trim();
  if (!path) {
    await showAlert('请选择 Git 仓库路径');
    return;
  }

  try {
    const check = await api(`/git/check?path=${encodeURIComponent(path)}`);
    if (!check.is_dir) {
      await showAlert('路径不存在或不是文件夹');
      return;
    }
    if (!check.is_git) {
      openRepoInitModal(check.path || path, name);
      return;
    }
    await addGitRepo(check.path || path, name, false);
  } catch (err) {
    await showAlert(`校验失败: ${err.message}`);
  }
}

function showGitEmpty(message) {
  document.getElementById('git-commit-tree').innerHTML =
    `<div class="loading">${escapeHtml(message)}</div>`;
  document.getElementById('git-file-tabs-list').innerHTML =
    '<span class="git-file-tabs-empty">—</span>';
  document.getElementById('repo-branch').innerHTML = '';
  updateWorkingGraphLink([], 0);
  resetDetailPanel();
  updateGitShellState(message);
}

function renderRepoTabs() {
  const container = document.getElementById('git-repo-tabs');
  const color = getActiveProject()?.color || '#58a6ff';

  if (!gitRepos.length) {
    container.innerHTML = '<span class="repo-tabs-empty">暂无仓库，点击右侧 + 添加</span>';
    updateGitShellState();
    return;
  }

  container.innerHTML = gitRepos.map(r => {
    const badge = r.missing ? ' (无效)' : (!r.is_git ? ' (非 Git)' : '');
    return `
    <div class="git-repo-tab ${r.id === activeRepoId ? 'active' : ''} ${r.missing ? 'missing' : ''} ${!r.is_git && !r.missing ? 'not-git' : ''}" data-id="${r.id}" draggable="true">
      <span class="git-repo-tab-dot" style="background:${r.missing || !r.is_git ? 'var(--warning)' : color}"></span>
      <span class="git-repo-tab-name">${escapeHtml(r.name)}${badge}</span>
    </div>
  `;
  }).join('');

  container.querySelectorAll('.git-repo-tab').forEach(tab => {
    tab.addEventListener('click', () => switchRepo(tab.dataset.id));
  });

  if (typeof bindTabStripScrollPersist === 'function') {
    bindTabStripScrollPersist(container, 'scroll.repos_tabs');
  } else if (typeof restoreTabStripScroll === 'function') {
    restoreTabStripScroll(container);
  }

  updateGitShellState();
}

async function switchRepo(repoId) {
  if (repoId === activeRepoId) return;
  activeRepoId = repoId;
  saveActiveRepoId();
  renderRepoTabs();
  selectedHash = 'WORKING';
  selectedFile = null;
  resetWorkingFilesListMode();
  await refreshGitView();
}

async function removeRepo(repoId) {
  const repo = gitRepos.find(r => r.id === repoId);
  const name = repo?.name || '该仓库';
  if (!(await showConfirm(`确定移除仓库「${name}」？\n（仅从列表移除，不会删除磁盘文件）`, { danger: true }))) return;

  try {
    await api(`/projects/${getActiveProjectId()}/git/repos/${repoId}`, { method: 'DELETE' });
  } catch (e) {
    const msg = e.message || '';
    if (!msg.includes('不存在')) {
      await showAlert(`移除失败: ${msg}`);
      return;
    }
  }

  gitRepos = gitRepos.filter(r => r.id !== repoId);
  if (activeRepoId === repoId) {
    activeRepoId = pickDefaultRepoId();
    saveActiveRepoId();
    selectedHash = 'WORKING';
    selectedFile = null;
  }
  renderRepoTabs();

  try {
    gitRepos = await api(`/projects/${getActiveProjectId()}/git/repos`);
    if (activeRepoId && !gitRepos.some(r => r.id === activeRepoId)) {
      activeRepoId = pickDefaultRepoId();
      saveActiveRepoId();
    }
    renderRepoTabs();
  } catch {
    /* 保留本地已移除状态 */
  }

  if (activeRepoId) {
    selectedHash = 'WORKING';
    selectedFile = null;
    await loadProjects();
    await refreshGitView();
  } else {
    showGitEmpty('暂无仓库，点击右侧 + 添加');
  }
}

async function loadRepos() {
  await projectsReady;

  const active = getActiveProject();
  if (!active) {
    gitRepos = [];
    activeRepoId = null;
    renderRepoTabs();
    showGitEmpty('请先在侧边栏选择或创建项目');
    return;
  }

  gitProjectId = active.id;

  try {
    gitRepos = await api(`/projects/${active.id}/git/repos`);
    if (typeof sortByStoredTabOrder === 'function') {
      gitRepos = sortByStoredTabOrder(gitRepos, 'repos.tab_order', (r) => r.id);
    }
  } catch (e) {
    gitRepos = [];
    renderRepoTabs();
    showGitEmpty(`加载仓库失败: ${e.message}`);
    return;
  }

  const stored = loadStoredActiveRepoId();
  const storedRepo = gitRepos.find(r => r.id === stored);
  if (storedRepo && !storedRepo.missing && storedRepo.is_git) {
    activeRepoId = stored;
  } else {
    activeRepoId = pickDefaultRepoId();
  }
  saveActiveRepoId();

  renderRepoTabs();

  if (!gitRepos.length) {
    showGitEmpty('暂无仓库，点击右侧 + 添加');
    return;
  }

  if (!activeRepoId) {
    showGitEmpty('请选择或添加仓库');
    return;
  }

  selectedHash = 'WORKING';
  selectedFile = null;
  await refreshGitView();
}

async function refreshGitView() {
  if (!gitProjectId || !activeRepoId) {
    updateGitShellState();
    return;
  }

  const repo = getActiveRepo();
  if (!repo || repo.missing || !repo.is_git) {
    const msg = repo?.missing
      ? `仓库路径无效或不存在：${repo.path || ''}`
      : '当前选中的不是 Git 仓库';
    showGitEmpty(msg);
    return;
  }

  updateGitShellState();

  try {
    repoStatus = await gitApi('/status');
    const branches = await gitApi('/branches');
    const graph = await gitApi('/graph?limit=80');

    renderBranches(branches);
    renderWorkingRow();
    renderCommitTree(graph);
    await loadCommitView();
  } catch (e) {
    console.error('刷新 Git 视图失败:', e);
    document.getElementById('git-commit-tree').innerHTML =
      `<div class="loading">错误: ${escapeHtml(e.message)}</div>`;
  }
}

async function runGitRemoteAction(action) {
  if (gitRemoteBusy || !isGitViewActive()) return;

  const labels = { fetch: 'Fetch', pull: 'Pull', push: 'Push' };
  const label = labels[action] || action;

  if (action === 'push') {
    const dirty = repoStatus && !repoStatus.clean;
    if (dirty && !(await showConfirm('工作区有未提交的更改，仍要推送到远程吗？'))) return;
  }

  setGitRemoteBusy(true);
  try {
    await gitApi(`/${action}`, { method: 'POST' });
    await refreshGitView();
  } catch (e) {
    await showAlert(`${label} 失败: ${e.message}`);
  } finally {
    setGitRemoteBusy(false);
  }
}

function renderBranches(branches) {
  const select = document.getElementById('repo-branch');
  select.innerHTML = branches.map(b =>
    `<option value="${escapeAttr(b.name)}" ${b.current ? 'selected' : ''}>${escapeHtml(b.name)}</option>`
  ).join('');
}

function renderWorkingRow() {
  const count = (repoStatus?.staged?.length || 0) +
    (repoStatus?.unstaged?.length || 0) + (repoStatus?.untracked?.length || 0);
  document.getElementById('git-wd-count').textContent = count;
  document.getElementById('git-wd-sub').textContent =
    count ? `${count} 个文件变更` : '无更改';
  document.getElementById('git-wd-row').classList.toggle('active', selectedHash === 'WORKING');
}

function buildMainLineSet(commits) {
  return buildBranchLineSet(commits, getCurrentBranchName());
}

function findBranchTip(commits, branchName) {
  if (!branchName) {
    const head = commits.find((c) => c.refs?.some((r) => r.type === 'head'));
    return head?.hash || commits[0]?.hash || null;
  }
  for (const c of commits) {
    if (c.refs?.some((r) => isRefCurrentBranch(r, branchName))) return c.hash;
  }
  return commits[0]?.hash || null;
}

function scoreBranchAncestry(hash, branchName, byHash, seen = new Set()) {
  if (!hash || seen.has(hash) || !byHash.has(hash)) return 0;
  seen.add(hash);
  const c = byHash.get(hash);
  let score = c.refs?.some((r) => isRefCurrentBranch(r, branchName)) ? 100 : 0;
  for (const p of c.parents || []) {
    score += scoreBranchAncestry(p, branchName, byHash, seen);
  }
  return score;
}

function pickParentOnBranch(commit, parents, branchName, byHash) {
  const visible = parents.filter((p) => byHash.has(p));
  if (!visible.length) return parents[0] || null;
  if (visible.length === 1) return visible[0];

  if (commit.refs?.some((r) => isRefCurrentBranch(r, branchName))) {
    return visible[0];
  }

  const taggedParent = visible.find((p) => {
    const pc = byHash.get(p);
    return pc?.refs?.some((r) => isRefCurrentBranch(r, branchName));
  });
  if (taggedParent) return taggedParent;

  let best = visible[0];
  let bestScore = -1;
  for (const p of visible) {
    const score = scoreBranchAncestry(p, branchName, byHash);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

function buildBranchLineSet(commits, branchName) {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const line = new Set();
  let tip = findBranchTip(commits, branchName);
  if (!tip) return line;

  let h = tip;
  const visited = new Set();
  while (h && byHash.has(h) && !visited.has(h)) {
    visited.add(h);
    line.add(h);
    const commit = byHash.get(h);
    const parents = commit.parents || [];
    if (!parents.length) break;
    h = pickParentOnBranch(commit, parents, branchName, byHash);
  }
  return line;
}

function ensureLane(lanes, col) {
  while (lanes.length <= col) lanes.push(null);
}

function findFreeLane(lanes, start = 1) {
  for (let i = start; i < lanes.length; i++) {
    if (lanes[i] == null) return i;
  }
  const n = lanes.length;
  return n === 0 ? 1 : n;
}

function assignParentLane(lanes, parentHash, mainLine, preferCol = null) {
  const existing = lanes.indexOf(parentHash);
  if (existing > 0) return existing;
  // 侧分支延续：分叉点之前的祖先也走同一列，便于辨认分支历史
  if (preferCol != null && preferCol > 0) {
    ensureLane(lanes, preferCol);
    return preferCol;
  }
  if (mainLine.has(parentHash)) {
    ensureLane(lanes, 0);
    return 0;
  }
  const pc = findFreeLane(lanes, 1);
  ensureLane(lanes, pc);
  return pc;
}

function computeGraphRows(commits) {
  if (!commits.length) return [];

  const mainLine = buildMainLineSet(commits);
  const lanes = [];
  const rows = [];

  for (const commit of commits) {
    let col;
    if (mainLine.has(commit.hash)) {
      col = 0;
    } else {
      const idx = lanes.indexOf(commit.hash);
      col = idx > 0 ? idx : findFreeLane(lanes, 1);
      if (col === 0) col = 1;
    }
    ensureLane(lanes, col);

    const parents = commit.parents || [];
    const parentCols = parents.map((p, i) =>
      assignParentLane(lanes, p, mainLine, i === 0 && col > 0 ? col : null),
    );

    if (!parentCols.includes(col)) {
      lanes[col] = null;
    } else {
      const pi = parentCols.indexOf(col);
      lanes[col] = parents[pi];
    }
    for (let i = 0; i < parentCols.length; i++) {
      lanes[parentCols[i]] = parents[i];
    }

    const laneCount = Math.max(
      lanes.length,
      col + 1,
      parentCols.length ? Math.max(...parentCols) + 1 : 1,
      1,
    );

    rows.push({
      commit,
      col,
      parentCols,
      laneCount,
      lanesAfter: [...lanes],
      isMainLine: mainLine.has(commit.hash),
    });
  }
  extendDenseBranchAncestry(rows);
  recomputeGraphLaneLinks(rows);
  return rows;
}

/** 侧分支有多条提交时，把分叉点之前的祖先也归到该列，形成连续分支线 */
function extendDenseBranchAncestry(rows) {
  const hashToRow = new Map(rows.map((r) => [r.commit.hash, r]));
  const oldestIdxByCol = new Map();

  rows.forEach((row, idx) => {
    if (row.col === 0) return;
    const count = rows.filter((r) => r.col === row.col).length;
    if (count < 2) return;
    const prev = oldestIdxByCol.get(row.col);
    if (prev === undefined || idx > prev) oldestIdxByCol.set(row.col, idx);
  });

  for (const [col, startIdx] of oldestIdxByCol) {
    let h = rows[startIdx].commit.parents?.[0];
    while (h) {
      const row = hashToRow.get(h);
      if (!row) break;
      if (row.col === col) break;
      if (!row.isMainLine) break;
      row.isMainLine = false;
      row.col = col;
      h = row.commit.parents?.[0];
    }
  }
}

function recomputeGraphLaneLinks(rows) {
  const byHash = new Map(rows.map((r) => [r.commit.hash, r]));
  const lanes = [];

  for (const row of rows) {
    const parents = row.commit.parents || [];
    row.parentCols = parents.map((p) => byHash.get(p)?.col ?? 0);

    ensureLane(lanes, row.col);
    const sameColParentIdx = row.parentCols.findIndex((pc) => pc === row.col);
    if (sameColParentIdx >= 0) {
      lanes[row.col] = parents[sameColParentIdx];
    } else {
      lanes[row.col] = null;
    }

    parents.forEach((p, i) => {
      const pc = row.parentCols[i];
      ensureLane(lanes, pc);
      lanes[pc] = p;
    });

    row.isMainLine = row.col === 0;
    row.laneCount = Math.max(
      lanes.length,
      row.col + 1,
      row.parentCols.length ? Math.max(...row.parentCols) + 1 : 1,
      1,
    );
    row.lanesAfter = [...lanes];
  }
}

function formatRefDisplayName(name) {
  if (!name) return '';
  if (name.startsWith('refs/heads/')) return name.slice(11);
  if (name.startsWith('refs/tags/')) return name.slice(10);
  if (name.startsWith('origin/')) return name.slice(7);
  return name;
}

function refSortRank(type) {
  if (type === 'head') return 0;
  if (type === 'branch') return 1;
  if (type === 'remote') return 2;
  return 3;
}

function buildGraphNodeRefsHtml(refs, dotX) {
  if (!refs?.length) return '';
  const sorted = [...refs].sort((a, b) => refSortRank(a.type) - refSortRank(b.type));
  const badges = sorted.map(ref => {
    const cls = ref.type === 'head' ? 'git-ref-head' : ref.type === 'tag' ? 'git-ref-tag' : 'git-ref-branch';
    const label = formatRefDisplayName(ref.name);
    return `<span class="git-graph-node-ref git-ref ${cls}" title="${escapeAttr(ref.name)}">${escapeHtml(label)}</span>`;
  }).join('');
  return `<div class="git-graph-node-refs" style="left:${dotX + 10}px">${badges}</div>`;
}

function laneActiveBetween(row, nextRow, lane) {
  if (row.lanesAfter[lane] != null) return true;
  if (nextRow && nextRow.col === lane) return true;
  return false;
}

function renderGraphSvg(rows) {
  if (!rows.length) return '';
  const maxLanes = Math.max(...rows.map(r => r.laneCount), 1);
  const width = maxLanes * LANE_W + 10;
  const height = rows.length * ROW_H;
  const parts = [];

  const branchCol = 0;
  const branchLx = branchCol * LANE_W + 8;
  const branchColor = LANE_COLORS[0];
  const firstY = ROW_H / 2;
  parts.push(
    `<line x1="${branchLx}" y1="0" x2="${branchLx}" y2="${firstY - 5}" stroke="${branchColor}" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round"/>`
  );

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const nextRow = rows[i + 1];
    const y = i * ROW_H + ROW_H / 2;
    const x = row.col * LANE_W + 8;
    const color = row.isMainLine ? LANE_COLORS[0] : LANE_COLORS[row.col % LANE_COLORS.length];

    parts.push(`<circle cx="${x}" cy="${y}" r="5" fill="${color}" class="git-graph-dot"/>`);

    if (nextRow) {
      const nextY = (i + 1) * ROW_H + ROW_H / 2;
      const nextX = nextRow.col * LANE_W + 8;
      const spanLanes = Math.max(row.laneCount, nextRow.laneCount, 1);

      for (let l = 0; l < spanLanes; l++) {
        if (!laneActiveBetween(row, nextRow, l)) continue;
        const lx = l * LANE_W + 8;
        const lc = LANE_COLORS[l % LANE_COLORS.length];
        const y1 = row.col === l ? y + 5 : y;
        const y2 = nextRow.col === l ? nextY - 5 : nextY;
        parts.push(
          `<line x1="${lx}" y1="${y1}" x2="${lx}" y2="${y2}" stroke="${lc}" stroke-width="2" stroke-linecap="round"/>`
        );
      }

      if (row.col !== nextRow.col) {
        const lc = LANE_COLORS[nextRow.col % LANE_COLORS.length];
        parts.push(
          `<line x1="${x}" y1="${y + 5}" x2="${nextX}" y2="${nextY - 5}" stroke="${lc}" stroke-width="2" stroke-linecap="round"/>`
        );
      }

      for (let pi = 1; pi < row.parentCols.length; pi++) {
        const pc = row.parentCols[pi];
        if (pc === row.col || pc === nextRow.col) continue;
        const px = pc * LANE_W + 8;
        const lc = LANE_COLORS[pc % LANE_COLORS.length];
        parts.push(
          `<line x1="${px}" y1="${nextY - 5}" x2="${x}" y2="${y + 5}" stroke="${lc}" stroke-width="2" stroke-linecap="round"/>`
        );
      }
    }
  }

  return `<svg class="git-graph-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
}

function updateWorkingGraphLink(rows, graphWidth) {
  const spacer = document.getElementById('git-wd-graph-spacer');
  const icon = document.querySelector('.git-wd-icon');
  if (!spacer) return;

  if (!rows.length) {
    spacer.style.width = '0';
    spacer.innerHTML = '';
    if (icon) icon.style.color = '';
    return;
  }

  const branchCol = 0;
  const color = LANE_COLORS[0];
  const lx = branchCol * LANE_W + 8;
  const bridge = ROW_H / 2;
  const totalHeight = ROW_H + bridge;

  spacer.style.width = `${graphWidth}px`;
  spacer.innerHTML = `
    <svg class="git-wd-connector-svg" width="${graphWidth}" height="${totalHeight}" aria-hidden="true">
      <line x1="${lx}" y1="${ROW_H / 2}" x2="${lx}" y2="${totalHeight - 5}" stroke="${color}" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round"/>
    </svg>
  `;

  if (icon) icon.style.color = color;
}

function commitSubject(message) {
  if (!message) return '';
  return String(message).split(/\r?\n/)[0].trim();
}

function getCurrentBranchName() {
  return document.getElementById('repo-branch')?.value || repoStatus?.branch || '';
}

function getCommitBranchRefs(refs) {
  if (!refs?.length) return [];
  return refs.filter((ref) => ref.type !== 'tag');
}

function isRefCurrentBranch(ref, currentBranch) {
  if (!currentBranch) return ref.type === 'head';
  const name = ref.name || '';
  if (ref.type === 'head' || ref.type === 'branch') return name === currentBranch;
  if (ref.type === 'remote') {
    return name === currentBranch
      || name === `origin/${currentBranch}`
      || name.endsWith(`/${currentBranch}`);
  }
  return false;
}

function branchRefDisplayKey(ref) {
  if (ref.type === 'remote' && ref.name.startsWith('origin/')) return ref.name.slice(7);
  return ref.name;
}

function dedupeBranchRefs(refs) {
  const rank = { head: 0, branch: 1, remote: 2 };
  const best = new Map();
  for (const ref of refs) {
    const key = branchRefDisplayKey(ref);
    const prev = best.get(key);
    if (!prev || (rank[ref.type] ?? 9) < (rank[prev.type] ?? 9)) {
      best.set(key, ref);
    }
  }
  return [...best.values()];
}

function sortBranchRefsForDisplay(refs, currentBranch) {
  return dedupeBranchRefs(refs).sort((a, b) => {
    const aCur = isRefCurrentBranch(a, currentBranch) ? 0 : 1;
    const bCur = isRefCurrentBranch(b, currentBranch) ? 0 : 1;
    if (aCur !== bCur) return aCur - bCur;
    return refSortRank(a.type) - refSortRank(b.type) || a.name.localeCompare(b.name);
  });
}

function renderCommitRowRight(refs, date) {
  const branches = getCommitBranchRefs(refs);
  if (!branches.length) {
    return `<span class="git-commit-time">${escapeHtml(formatCommitTime(date))}</span>`;
  }
  const currentBranch = getCurrentBranchName();
  const sorted = sortBranchRefsForDisplay(branches, currentBranch);
  const badges = sorted.map((ref) => {
    const label = formatRefDisplayName(ref.name);
    const isCurrent = isRefCurrentBranch(ref, currentBranch);
    const cls = ref.type === 'remote' ? 'git-ref-branch git-ref-remote' : ref.type === 'head' ? 'git-ref-head' : 'git-ref-branch';
    return `<span class="git-commit-branch git-ref ${cls}${isCurrent ? ' is-current' : ''}" title="${escapeAttr(ref.name)}">${escapeHtml(label)}</span>`;
  }).join('');
  return `<span class="git-commit-branches">${badges}</span>`;
}

function renderCommitTree(commits) {
  graphCommits = commits;
  if (selectedHash !== 'WORKING' && commits.length) {
    const valid = new Set(commits.map((c) => c.hash));
    for (const hash of [...selectedCommitHashes]) {
      if (!valid.has(hash)) selectedCommitHashes.delete(hash);
    }
    if (!selectedCommitHashes.size) {
      const fallback = valid.has(selectedHash) ? selectedHash : commits[0].hash;
      selectedHash = fallback;
      selectedCommitHashes = new Set([fallback]);
    } else if (!selectedCommitHashes.has(selectedHash)) {
      selectedHash = getPrimaryCommitHash() || selectedHash;
    }
    if (commitSelectionAnchor && !valid.has(commitSelectionAnchor)) {
      commitSelectionAnchor = getPrimaryCommitHash();
    }
  }
  const container = document.getElementById('git-commit-tree');
  if (!commits.length) {
    container.innerHTML = '<div class="loading">暂无提交</div>';
    updateWorkingGraphLink([], 0);
    return;
  }

  const rows = computeGraphRows(commits);
  const maxLanes = Math.max(...rows.map(r => r.laneCount), 1);
  const graphLaneWidth = maxLanes * LANE_W + 10;
  const graphWidth = graphLaneWidth;
  const svg = renderGraphSvg(rows);

  updateWorkingGraphLink(rows, graphWidth);

  const rowsHtml = rows.map((row) => {
    const c = row.commit;
    const isPrimary = getPrimaryCommitHash() === c.hash;
    const isSelected = selectedCommitHashes.has(c.hash);

    return `
      <div class="git-commit-row ${isSelected ? 'selected' : ''} ${isPrimary ? 'active' : ''}" data-hash="${c.hash}" style="height:${ROW_H}px">
        <div class="git-commit-graph-spacer" style="width:${graphWidth}px"></div>
        <div class="git-commit-body">
          <div class="git-commit-msg" title="${escapeAttr(c.message || '')}">${escapeHtml(commitSubject(c.message))}</div>
          <div class="git-commit-meta">
            <span class="git-commit-author" title="${escapeAttr(c.author || '')}">${escapeHtml(c.author || '')}</span>
            ${renderCommitRowRight(c.refs, c.date)}
          </div>
        </div>
        <span class="git-file-badge">${c.file_count || 0}</span>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="git-tree-wrap">
      <div class="git-graph-column">${svg}</div>
      <div class="git-commits-column">${rowsHtml}</div>
    </div>
  `;

  container.querySelectorAll('.git-commit-row').forEach((row) => {
    row.addEventListener('click', (e) => handleCommitRowClick(row.dataset.hash, e));
  });
  syncCommitRowSelectionUI();
}

function formatCommitTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function isCommitRangeSelection() {
  return selectedHash !== 'WORKING' && selectedCommitHashes.size > 1 && commitRange;
}

function getPrimaryCommitHash() {
  if (selectedHash === 'WORKING') return null;
  const range = getSelectedCommitRange();
  if (range) return range.to;
  if (selectedCommitHashes.size === 1) {
    return [...selectedCommitHashes][0];
  }
  if (selectedCommitHashes.has(selectedHash)) return selectedHash;
  return [...selectedCommitHashes][0] || selectedHash;
}

function pickNewestSelectedHash() {
  let newest = null;
  let newestTs = -Infinity;
  for (const hash of selectedCommitHashes) {
    const commit = graphCommits.find((c) => c.hash === hash);
    if (!commit?.date) continue;
    const ts = new Date(commit.date).getTime();
    if (ts > newestTs) {
      newestTs = ts;
      newest = hash;
    }
  }
  return newest || [...selectedCommitHashes][0] || selectedHash;
}

function getSelectedCommitRange() {
  if (selectedHash === 'WORKING' || selectedCommitHashes.size <= 1) return null;
  const hashes = [...selectedCommitHashes];
  let oldest = hashes[0];
  let newest = hashes[0];
  let oldestTs = Infinity;
  let newestTs = -Infinity;
  for (const hash of hashes) {
    const commit = graphCommits.find((c) => c.hash === hash);
    if (!commit?.date) continue;
    const ts = new Date(commit.date).getTime();
    if (ts < oldestTs) {
      oldestTs = ts;
      oldest = hash;
    }
    if (ts > newestTs) {
      newestTs = ts;
      newest = hash;
    }
  }
  if (oldest === newest) return null;
  return { from: oldest, to: newest };
}

function commitRangeQuery(range) {
  return `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
}

function syncCommitRowSelectionUI() {
  document.getElementById('git-wd-row')?.classList.toggle('active', selectedHash === 'WORKING');
  const primary = getPrimaryCommitHash();
  document.querySelectorAll('.git-commit-row').forEach((row) => {
    const hash = row.dataset.hash;
    row.classList.toggle('selected', selectedCommitHashes.has(hash));
    row.classList.toggle('active', hash === primary && selectedHash !== 'WORKING');
  });
}

function getCommitListIndex(hash) {
  return graphCommits.findIndex((c) => c.hash === hash);
}

function selectCommitRange(fromHash, toHash) {
  const fromIdx = getCommitListIndex(fromHash);
  const toIdx = getCommitListIndex(toHash);
  if (fromIdx < 0 || toIdx < 0) return;
  const lo = Math.min(fromIdx, toIdx);
  const hi = Math.max(fromIdx, toIdx);
  selectedCommitHashes = new Set(graphCommits.slice(lo, hi + 1).map((c) => c.hash));
}

function handleCommitRowClick(hash, event) {
  if (event.shiftKey && commitSelectionAnchor && commitSelectionAnchor !== 'WORKING') {
    selectCommitRange(commitSelectionAnchor, hash);
    selectedHash = hash;
    commitSelectionAnchor = hash;
  } else if (event.ctrlKey || event.metaKey) {
    if (selectedCommitHashes.has(hash)) {
      selectedCommitHashes.delete(hash);
      if (selectedCommitHashes.size === 0) {
        selectedCommitHashes.add(hash);
      } else if (!selectedCommitHashes.has(selectedHash)) {
        selectedHash = pickNewestSelectedHash();
      }
    } else {
      selectedCommitHashes.add(hash);
      selectedHash = hash;
    }
    commitSelectionAnchor = hash;
  } else {
    selectedCommitHashes = new Set([hash]);
    selectedHash = hash;
    commitSelectionAnchor = hash;
  }
  selectedTab = 'overview';
  selectedFile = null;
  collapsedDiffPaths = new Set();
  allDiffsCollapsed = false;
  syncCommitRowSelectionUI();
  void loadCommitView();
}

async function selectCommit(hash) {
  selectedHash = hash;
  selectedCommitHashes = hash === 'WORKING' ? new Set() : new Set([hash]);
  commitSelectionAnchor = hash === 'WORKING' ? null : hash;
  commitRange = null;
  selectedTab = 'overview';
  selectedFile = null;
  collapsedDiffPaths = new Set();
  allDiffsCollapsed = false;
  if (hash !== 'WORKING') resetWorkingFilesListMode();
  syncCommitRowSelectionUI();
  await loadCommitView();
}

async function loadCommitView() {
  const tabs = document.getElementById('git-file-tabs-list');
  tabs.innerHTML = '<span class="git-file-tabs-loading">加载中...</span>';
  const stack = document.getElementById('git-diff-stack');
  if (stack) stack.innerHTML = '<div class="git-diff-loading">加载变更...</div>';

  try {
    let files;
    let detail;
    if (selectedHash === 'WORKING') {
      commitRange = null;
      [files, detail] = await Promise.all([
        gitApi('/commits/WORKING/files'),
        gitApi('/user'),
      ]);
      gitUser = detail;
      commitDetail = null;
    } else {
      const range = getSelectedCommitRange();
      if (range) {
        commitRange = range;
        const q = commitRangeQuery(range);
        [files, detail] = await Promise.all([
          gitApi(`/commit-range/files?${q}`),
          gitApi(`/commit-range/detail?${q}`),
        ]);
      } else {
        commitRange = null;
        const primary = getPrimaryCommitHash() || selectedHash;
        [files, detail] = await Promise.all([
          gitApi(`/commits/${primary}/files`),
          gitApi(`/commits/${primary}/detail`),
        ]);
      }
      commitFiles = files;
      commitDetail = detail;
      if (!commitDetail.is_range) {
        const graphCommit = graphCommits.find((c) => c.hash === getPrimaryCommitHash());
        if (graphCommit?.refs?.length && !commitDetail.refs?.length) {
          commitDetail.refs = graphCommit.refs;
        }
      }
      if (commitDetail.is_range) {
        commitDetail.selection_count = selectedCommitHashes.size;
      }
    }
    if (selectedHash === 'WORKING') {
      commitFiles = files;
      if (commitFiles.length <= GIT_MANY_FILES_THRESHOLD) {
        resetWorkingFilesListMode();
      }
    }
    renderFileTabs();
    await renderDetailPanel();
  } catch (e) {
    tabs.innerHTML = `<span class="git-file-tabs-empty">错误: ${escapeHtml(e.message)}</span>`;
    if (stack) stack.innerHTML = `<div class="git-diff-error">错误: ${escapeHtml(e.message)}</div>`;
  }
}

function fileTabLabel(path) {
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || path;
}

function renderFileTabs() {
  const tabs = document.getElementById('git-file-tabs-list');
  if (!commitFiles.length) {
    tabs.innerHTML = '<span class="git-file-tabs-empty">无文件变更</span>';
    return;
  }

  const overviewActive = selectedTab === 'overview';
  const overviewCount = isManyFilesList()
    ? `<span class="git-file-badge">${commitFiles.length.toLocaleString()}</span>`
    : '';
  const overviewBtn = `
    <button type="button" class="git-file-tab ${overviewActive ? 'active' : ''}" data-tab="overview">
      <span class="git-file-tab-name">综合</span>${overviewCount}
    </button>`;

  let fileTabs = '';
  if (!isManyFilesList()) {
    fileTabs = commitFiles.map((f) => {
    const label = STATUS_LABELS[f.status] || '~';
    const color = STATUS_COLORS[f.status] || 'var(--text-secondary)';
    const tabKey = fileDiffKey(f);
    const isSel = selectedTab === tabKey;
    const name = fileTabLabel(f.path);
    return `
      <button type="button" class="git-file-tab ${isSel ? 'active' : ''}" data-tab="${escapeAttr(tabKey)}" data-path="${escapeAttr(f.path)}" data-staged="${f.staged || false}" title="${escapeAttr(f.path)}">
        <span class="git-file-tab-status" style="color:${color}">${label}</span>
        <span class="git-file-tab-name">${escapeHtml(name)}</span>
      </button>`;
    }).join('');
  }

  tabs.innerHTML = overviewBtn + fileTabs;

  tabs.querySelectorAll('.git-file-tab').forEach((el) => {
    el.addEventListener('click', () => {
      selectedTab = el.dataset.tab;
      if (el.dataset.path) {
        selectedFile = el.dataset.path;
        selectedStaged = el.dataset.staged === 'true';
      } else {
        selectedFile = null;
      }
      renderFileTabs();
      void renderDetailPanel();
    });
  });
}

async function renderDetailPanel() {
  const metaEl = document.getElementById('git-commit-meta');
  const workingEl = document.getElementById('git-working-controls');
  const stackEl = document.getElementById('git-diff-stack');
  if (!metaEl || !workingEl || !stackEl) return;

  if (selectedHash === 'WORKING') {
    metaEl.classList.add('hidden');
    workingEl.classList.remove('hidden');
    updateWorkingAuthorRow();
    syncWorkingBulkToolbar();
    updateWorkingActionButtons();
  } else {
    workingEl.classList.add('hidden');
    metaEl.classList.remove('hidden');
    metaEl.innerHTML = renderCommitMetaHtml(commitDetail);
    updateFoldAllButtonLabel();
  }

  syncDetailPanelLayoutMode();
  syncFoldAllVisibility();

  stackEl.innerHTML = '<div class="git-diff-loading">加载 diff...</div>';
  await renderDiffStack();
  syncDiffModeSwitchUI();
  syncFoldAllVisibility();
  if (selectedHash === 'WORKING') updateWorkingActionButtons();
}

function updateWorkingAuthorRow() {
  const el = document.getElementById('git-commit-author');
  if (!el || !gitUser) return;
  const name = gitUser.name || '未配置';
  const email = gitUser.email || '';
  el.textContent = email ? `${name} <${email}>` : name;
}

function syncWorkingBulkToolbar() {
  const toolbar = document.querySelector('#git-working-controls .git-diff-toolbar');
  if (!toolbar) return;
  const show = selectedHash === 'WORKING' && selectedTab === 'overview';
  toolbar.classList.toggle('hidden', !show);
  const collapseBtn = document.getElementById('git-collapse-files-btn');
  if (collapseBtn) {
    collapseBtn.classList.toggle('hidden', !show || !isWorkingManyFiles() || !showAllWorkingFiles);
  }
  updateWorkingActionButtons();
}

function syncDetailPanelLayoutMode() {
  const panel = document.getElementById('git-detail-panel');
  if (!panel) return;
  panel.classList.toggle('is-overview-scroll', selectedTab === 'overview');
  panel.classList.toggle('is-many-files', isManyFilesOverview());
}

function renderCommitMetaHtml(detail) {
  if (!detail) return '<div class="git-diff-empty">无提交信息</div>';
  const refs = detail.refs || [];
  const refsHtml = refs.length
    ? refs.map((r) => `<span class="git-meta-ref">${escapeHtml(r.name)}</span>`).join('')
    : '<span class="git-meta-muted">—</span>';
  const parents = (detail.parents || []).join(', ') || '—';
  const body = detail.body || detail.subject || '';
  const bodyHtml = body.split('\n').map((line, idx) => {
    if (idx === 0) {
      const prefix = detail.is_range && detail.selection_count > 1
        ? `<span class="git-commit-range-badge">已选 ${detail.selection_count} 个提交</span> `
        : '';
      return `<div class="git-commit-subject">${prefix}${escapeHtml(line)}</div>`;
    }
    if (!line.trim()) return '';
    return `<div class="git-commit-body-line">${escapeHtml(line)}</div>`;
  }).join('');

  const diffFromRow = detail.is_range && detail.diff_from
    ? `<div class="git-meta-row"><dt>DiffFrom</dt><dd><code title="${escapeAttr(detail.range_from || '')}..${escapeAttr(detail.range_to || '')}">${escapeHtml(detail.diff_from)}</code></dd></div>`
    : '';

  return `
    <dl class="git-meta-grid">
      ${diffFromRow}
      <div class="git-meta-row"><dt>Commit</dt><dd><code>${escapeHtml(detail.hash || '')}</code></dd></div>
      <div class="git-meta-row"><dt>Tree</dt><dd><code>${escapeHtml(detail.tree || '—')}</code></dd></div>
      <div class="git-meta-row"><dt>Author</dt><dd>${escapeHtml(detail.author || '—')}</dd></div>
      <div class="git-meta-row"><dt>Date</dt><dd>${escapeHtml(formatCommitDetailTime(detail.date))}</dd></div>
      <div class="git-meta-row"><dt>Parent</dt><dd><code>${escapeHtml(parents)}</code></dd></div>
      <div class="git-meta-row"><dt>Branches</dt><dd class="git-meta-refs">${refsHtml}</dd></div>
      <div class="git-meta-row"><dt>Stats</dt><dd>
        <span>${detail.files_changed || 0} files changed</span>
        <span class="git-stat-del">-${detail.deletions || 0}</span>
        <span class="git-stat-add">+${detail.insertions || 0}</span>
      </dd></div>
    </dl>
    <div class="git-commit-message">${bodyHtml}</div>
    ${renderCommitMetaFooterHtml()}
  `;
}

function filesForCurrentTab() {
  if (selectedTab === 'overview') return commitFiles;
  return commitFiles.filter((f) => fileDiffKey(f) === selectedTab);
}

function isFileCollapsed(file) {
  const key = fileDiffKey(file);
  if (selectedTab !== 'overview') return false;
  if (isManyFilesOverview()) {
    return allDiffsCollapsed || collapsedDiffPaths.has(key);
  }
  return allDiffsCollapsed || collapsedDiffPaths.has(key);
}

function fileHeaderDisplayText(file) {
  if (isManyFilesOverview()) return fileTabLabel(file.path);
  return fileTitleText(file).replace(/^\[[^\]]+\]\s*/, '');
}

function fileActionButtonsHtml(file) {
  if (selectedHash !== 'WORKING') return '';
  if (file.staged) {
    return `
      <button type="button" class="btn btn-sm btn-danger-outline" data-action="discard">丢弃</button>
      <button type="button" class="btn btn-sm" data-action="unstage">取消暂存</button>`;
  }
  return `
    <button type="button" class="btn btn-sm btn-danger-outline" data-action="discard">丢弃</button>
    <button type="button" class="btn btn-sm" data-action="stage">暂存</button>`;
}

function renderWorkingFilesSummaryBlock(files) {
  const stats = computeWorkingFileStats(files);
  const { section, status } = formatWorkingFileStatsText(stats);
  return `
    <div class="git-diff-file git-diff-files-summary" data-summary="all">
      <div class="git-diff-file-header">
        <span class="git-diff-file-toggle git-diff-file-toggle-static" aria-hidden="true">◎</span>
        <span class="git-diff-file-status" style="color:var(--accent)">全部</span>
        <span class="git-diff-file-path git-diff-file-path-stack" title="全部变更文件">
          <span class="git-diff-file-path-main">全部变更文件 · ${stats.total.toLocaleString()} 个</span>
          <span class="git-diff-file-path-sub">${escapeHtml(section)} · ${escapeHtml(status)}</span>
        </span>
        <div class="git-diff-file-actions">
          <button type="button" class="btn btn-sm" data-action="show-all-files">显示全部</button>
          <button type="button" class="btn btn-sm" data-action="copy-file-paths">复制路径</button>
          <button type="button" class="btn btn-sm" data-action="stage-all">暂存全部</button>
          <button type="button" class="btn btn-sm btn-danger-outline" data-action="discard-all">丢弃未暂存</button>
        </div>
      </div>
    </div>`;
}

function renderDiffFileBlock(file, diffText, options = {}) {
  const { lazy = false, compact = false } = options;
  const key = fileDiffKey(file);
  const useCompact = compact || lazy || isManyFilesOverview();
  const collapsed = useCompact ? (lazy || isFileCollapsed(file)) : isFileCollapsed(file);
  const color = STATUS_COLORS[file.status] || 'var(--text-secondary)';
  const diffContent = lazy && !diffText
    ? '<div class="git-diff-lazy-placeholder">展开后加载 diff</div>'
    : renderDiff(diffText || '(无 diff 内容)');

  return `
    <div class="git-diff-file${useCompact ? ' is-compact' : ''}" data-key="${escapeAttr(key)}" data-path="${escapeAttr(file.path)}" data-staged="${file.staged || false}" data-lazy="${lazy ? 'true' : 'false'}">
      <div class="git-diff-file-header">
        <button type="button" class="git-diff-file-toggle" aria-expanded="${collapsed ? 'false' : 'true'}" title="${collapsed ? '展开 diff' : '折叠 diff'}">${collapsed ? '▶' : '▼'}</button>
        <span class="git-diff-file-status" style="color:${color}">${escapeHtml(statusNameZh(file.status))}</span>
        <span class="git-diff-file-path" title="${escapeAttr(file.path)}">${escapeHtml(fileHeaderDisplayText(file))}</span>
        <div class="git-diff-file-actions">${fileActionButtonsHtml(file)}</div>
      </div>
      <div class="git-diff-file-body ${collapsed ? 'is-collapsed' : ''}">
        <div class="diff-content">${diffContent}</div>
      </div>
    </div>`;
}

async function ensureFileDiffLoaded(block, file, diffByKey) {
  if (!block || !file) return;
  const key = fileDiffKey(file);
  const cached = diffByKey.get(key);
  if (cached && cached !== '__loading__') return;
  const content = block.querySelector('.diff-content');
  if (!content) return;
  diffByKey.set(key, '__loading__');
  content.innerHTML = '<div class="git-diff-loading">加载 diff...</div>';
  try {
    const diff = await fetchFileDiff(file);
    diffByKey.set(key, diff);
    content.innerHTML = renderDiff(diff || '(无 diff 内容)');
  } catch (e) {
    diffByKey.delete(key);
    content.innerHTML = `<div class="git-diff-error">错误: ${escapeHtml(e.message)}</div>`;
  }
}

async function fetchFileDiff(file) {
  if (selectedHash === 'WORKING') {
    const data = await gitApi(`/diff?path=${encodeURIComponent(file.path)}&staged=${file.staged}`);
    return data.diff;
  }
  if (isCommitRangeSelection()) {
    const q = `${commitRangeQuery(commitRange)}&path=${encodeURIComponent(file.path)}`;
    const data = await gitApi(`/commit-range/diff?${q}`);
    return data.diff;
  }
  const primary = getPrimaryCommitHash() || selectedHash;
  const data = await gitApi(`/commits/${primary}/diff?path=${encodeURIComponent(file.path)}`);
  return data.diff;
}

async function renderDiffStack() {
  const stackEl = document.getElementById('git-diff-stack');
  if (!stackEl) return;

  const files = filesForCurrentTab();
  if (!files.length) {
    stackEl.innerHTML = '<div class="git-diff-empty">无文件变更</div>';
    return;
  }

  if (shouldCollapseWorkingFiles() && selectedTab === 'overview') {
    stackEl.innerHTML = renderWorkingFilesSummaryBlock(commitFiles);
    lastDiffByKey = new Map();
    bindDiffStackEvents(stackEl);
    updateFoldAllButtonLabel();
    return;
  }

  const useLazyDiff = isManyFilesOverview() && !shouldCollapseWorkingFiles();
  if (!useLazyDiff) {
    stackEl.innerHTML = '<div class="git-diff-loading">加载 diff...</div>';
  }

  try {
    let html = '';
    const diffByKey = new Map();

    if (useLazyDiff) {
      allDiffsCollapsed = true;
      collapsedDiffPaths = new Set(files.map(fileDiffKey));
      const unstaged = files.filter((f) => !f.staged);
      const staged = files.filter((f) => f.staged);
      if (selectedHash === 'WORKING') {
        if (unstaged.length) {
          html += '<div class="git-diff-section-label">未暂存</div>';
          unstaged.forEach((file) => {
            html += renderDiffFileBlock(file, null, { lazy: true, compact: true });
          });
        }
        if (staged.length) {
          html += '<div class="git-diff-section-label">已暂存</div>';
          staged.forEach((file) => {
            html += renderDiffFileBlock(file, null, { lazy: true, compact: true });
          });
        }
      } else {
        files.forEach((file) => {
          html += renderDiffFileBlock(file, null, { lazy: true, compact: true });
        });
      }
    } else {
      const diffs = await Promise.all(files.map(async (file) => {
        try {
          return await fetchFileDiff(file);
        } catch (e) {
          return `错误: ${e.message}`;
        }
      }));
      diffByKey.clear();
      files.forEach((file, idx) => diffByKey.set(fileDiffKey(file), diffs[idx]));

      if (selectedHash === 'WORKING' && selectedTab === 'overview') {
        const unstaged = files.filter((f) => !f.staged);
        const staged = files.filter((f) => f.staged);

        if (unstaged.length) {
          html += '<div class="git-diff-section-label">未暂存</div>';
          unstaged.forEach((file) => {
            html += renderDiffFileBlock(file, diffByKey.get(fileDiffKey(file)));
          });
        }
        if (staged.length) {
          html += '<div class="git-diff-section-label">已暂存</div>';
          staged.forEach((file) => {
            html += renderDiffFileBlock(file, diffByKey.get(fileDiffKey(file)));
          });
        }
      } else {
        html = files.map((file) => renderDiffFileBlock(file, diffByKey.get(fileDiffKey(file)))).join('');
      }
    }

    stackEl.innerHTML = html;
    lastDiffByKey = diffByKey;
    bindDiffStackEvents(stackEl);
    updateFoldAllButtonLabel();
  } catch (e) {
    stackEl.innerHTML = `<div class="git-diff-error">错误: ${escapeHtml(e.message)}</div>`;
  }
}

function bindDiffStackEvents(root) {
  root.querySelectorAll('[data-action="show-all-files"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setShowAllWorkingFiles(true);
    });
  });
  root.querySelectorAll('[data-action="copy-file-paths"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void copyWorkingFilePaths();
    });
  });
  root.querySelectorAll('[data-action="stage-all"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void stageAllWorking();
    });
  });
  root.querySelectorAll('[data-action="discard-all"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void discardAllWorking();
    });
  });

  root.querySelectorAll('.git-diff-file-toggle, .git-diff-file-path').forEach((el) => {
    if (el.classList.contains('git-diff-file-toggle-static')) return;
    el.addEventListener('click', (e) => {
      if (e.target.closest('.git-diff-file-actions')) return;
      const block = el.closest('.git-diff-file');
      if (!block || block.dataset.summary) return;
      const key = block.dataset.key;
      const body = block.querySelector('.git-diff-file-body');
      const btn = block.querySelector('.git-diff-file-toggle');
      const willExpand = body?.classList.contains('is-collapsed');
      allDiffsCollapsed = false;
      if (collapsedDiffPaths.has(key)) {
        collapsedDiffPaths.delete(key);
        body?.classList.remove('is-collapsed');
        if (btn) {
          btn.textContent = '▼';
          btn.setAttribute('aria-expanded', 'true');
        }
      } else {
        collapsedDiffPaths.add(key);
        body?.classList.add('is-collapsed');
        if (btn) {
          btn.textContent = '▶';
          btn.setAttribute('aria-expanded', 'false');
        }
      }
      if (willExpand && block.dataset.lazy === 'true') {
        const file = findCommitFile(block.dataset.path, block.dataset.staged);
        if (file) void ensureFileDiffLoaded(block, file, lastDiffByKey);
      }
      updateFoldAllButtonLabel();
    });
  });

  root.querySelectorAll('.git-diff-file-actions button').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const block = btn.closest('.git-diff-file');
      const path = block?.dataset.path;
      const action = btn.dataset.action;
      if (!path) return;
      if (action === 'stage') await stageFiles([path]);
      if (action === 'unstage') await unstageFiles([path]);
      if (action === 'discard') await discardFiles([path]);
    });
  });
}

function toggleCollapseAllDiffs() {
  if (selectedTab !== 'overview') return;
  allDiffsCollapsed = !allDiffsCollapsed;
  if (allDiffsCollapsed) {
    collapsedDiffPaths = new Set(commitFiles.map(fileDiffKey));
  } else {
    collapsedDiffPaths = new Set();
  }
  document.querySelectorAll('#git-diff-stack .git-diff-file').forEach((block) => {
    const key = block.dataset.key;
    const collapsed = collapsedDiffPaths.has(key);
    block.querySelector('.git-diff-file-body')?.classList.toggle('is-collapsed', collapsed);
    const btn = block.querySelector('.git-diff-file-toggle');
    if (btn) {
      btn.textContent = collapsed ? '▶' : '▼';
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    }
  });
  updateFoldAllButtonLabel();
}

function updateFoldAllButtonLabel() {
  const label = allDiffsCollapsed ? '展开全部' : '折叠全部';
  document.querySelectorAll('.git-fold-all-btn').forEach((btn) => {
    btn.textContent = label;
  });
}

function syncFoldAllVisibility() {
  const show = selectedTab === 'overview' && !shouldCollapseWorkingFiles() && isManyFilesOverview();
  document.querySelectorAll('.git-fold-all-btn').forEach((btn) => {
    btn.classList.toggle('hidden', !show);
  });
}

function resetDetailPanel() {
  const stackEl = document.getElementById('git-diff-stack');
  if (stackEl) stackEl.innerHTML = '<div class="git-diff-empty">选择左侧提交或工作区查看变更</div>';
  document.getElementById('git-commit-meta')?.classList.add('hidden');
  document.getElementById('git-working-controls')?.classList.add('hidden');
  lastDiffByKey = new Map();
  selectedCommitHashes = new Set();
  commitSelectionAnchor = null;
  commitRange = null;
}

function renderDiff(text) {
  if (!text || text === '(无 diff 内容)') {
    return `<span class="diff-empty">${escapeHtml(text)}</span>`;
  }
  return diffViewMode === 'split' ? renderDiffSplit(text) : renderDiffInline(text);
}

function parseHunkHeader(line) {
  const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
  if (!match) return null;
  return {
    oldLine: parseInt(match[1], 10),
    newLine: parseInt(match[2], 10),
  };
}

function formatDiffLineNumber(lineNum) {
  return lineNum > 0 ? String(lineNum) : '';
}

function renderDiffLineRow(cls, oldLn, newLn, content) {
  return `<div class="${cls}"><span class="diff-ln diff-ln-old">${escapeHtml(oldLn)}</span><span class="diff-ln diff-ln-new">${escapeHtml(newLn)}</span><span class="diff-ln-content">${escapeHtml(content)}</span></div>`;
}

function renderDiffInline(text) {
  const lines = text.split('\n');
  let html = '';
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const line of lines) {
    if (line.startsWith('---') || line.startsWith('+++')) {
      html += `<div class="diff-line diff-file diff-line-meta">${escapeHtml(line)}</div>`;
      continue;
    }
    if (line.startsWith('@@')) {
      const header = parseHunkHeader(line);
      if (header) {
        oldLine = header.oldLine;
        newLine = header.newLine;
        inHunk = true;
      }
      html += `<div class="diff-line diff-hunk diff-line-meta">${escapeHtml(line)}</div>`;
      continue;
    }
    if (!inHunk) {
      html += `<div class="diff-line diff-line-meta">${escapeHtml(line)}</div>`;
      continue;
    }

    if (line.startsWith('-')) {
      const oldLn = formatDiffLineNumber(oldLine);
      if (oldLine > 0) oldLine += 1;
      html += renderDiffLineRow('diff-line diff-del', oldLn, '', line);
      continue;
    }
    if (line.startsWith('+')) {
      const newLn = formatDiffLineNumber(newLine);
      if (newLine > 0) newLine += 1;
      html += renderDiffLineRow('diff-line diff-add', '', newLn, line);
      continue;
    }

    const content = line.startsWith(' ') ? line : ` ${line}`;
    const oldLn = formatDiffLineNumber(oldLine);
    const newLn = formatDiffLineNumber(newLine);
    if (oldLine > 0) oldLine += 1;
    if (newLine > 0) newLine += 1;
    html += renderDiffLineRow('diff-line', oldLn, newLn, content);
  }
  return html;
}

function parseSplitHunkLines(hunkLines, oldStart, newStart) {
  const rows = [];
  let oldLine = oldStart;
  let newLine = newStart;
  let idx = 0;
  while (idx < hunkLines.length) {
    const line = hunkLines[idx];
    if (line.startsWith('-') && idx + 1 < hunkLines.length && hunkLines[idx + 1].startsWith('+')) {
      rows.push({
        left: line.slice(1),
        right: hunkLines[idx + 1].slice(1),
        leftCls: 'diff-del',
        rightCls: 'diff-add',
        oldLn: formatDiffLineNumber(oldLine),
        newLn: formatDiffLineNumber(newLine),
      });
      if (oldLine > 0) oldLine += 1;
      if (newLine > 0) newLine += 1;
      idx += 2;
      continue;
    }
    if (line.startsWith('-')) {
      rows.push({
        left: line.slice(1),
        right: '',
        leftCls: 'diff-del',
        rightCls: 'diff-split-empty',
        oldLn: formatDiffLineNumber(oldLine),
        newLn: '',
      });
      if (oldLine > 0) oldLine += 1;
      idx += 1;
      continue;
    }
    if (line.startsWith('+')) {
      rows.push({
        left: '',
        right: line.slice(1),
        leftCls: 'diff-split-empty',
        rightCls: 'diff-add',
        oldLn: '',
        newLn: formatDiffLineNumber(newLine),
      });
      if (newLine > 0) newLine += 1;
      idx += 1;
      continue;
    }
    const content = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      left: content,
      right: content,
      leftCls: '',
      rightCls: '',
      oldLn: formatDiffLineNumber(oldLine),
      newLn: formatDiffLineNumber(newLine),
    });
    if (oldLine > 0) oldLine += 1;
    if (newLine > 0) newLine += 1;
    idx += 1;
  }
  return rows;
}

function renderSplitRows(rows) {
  return `<div class="diff-split-table">${rows.map((row) => `
    <div class="diff-split-row">
      <div class="diff-split-cell diff-split-old ${row.leftCls}">
        <span class="diff-ln">${escapeHtml(row.oldLn)}</span>
        <span class="diff-split-text">${escapeHtml(row.left)}</span>
      </div>
      <div class="diff-split-cell diff-split-new ${row.rightCls}">
        <span class="diff-ln">${escapeHtml(row.newLn)}</span>
        <span class="diff-split-text">${escapeHtml(row.right)}</span>
      </div>
    </div>`).join('')}</div>`;
}

function renderDiffSplit(text) {
  const lines = text.split('\n');
  let html = '';
  let i = 0;

  while (i < lines.length && (lines[i].startsWith('---') || lines[i].startsWith('+++'))) {
    html += `<div class="diff-line diff-file diff-line-meta">${escapeHtml(lines[i])}</div>`;
    i += 1;
  }

  while (i < lines.length) {
    if (!lines[i].startsWith('@@')) {
      i += 1;
      continue;
    }
    const header = parseHunkHeader(lines[i]);
    html += `<div class="diff-line diff-hunk diff-split-hunk diff-line-meta">${escapeHtml(lines[i])}</div>`;
    i += 1;
    const hunkLines = [];
    while (i < lines.length && !lines[i].startsWith('@@') && !lines[i].startsWith('---')) {
      hunkLines.push(lines[i]);
      i += 1;
    }
    html += renderSplitRows(parseSplitHunkLines(
      hunkLines,
      header?.oldLine ?? 0,
      header?.newLine ?? 0,
    ));
  }

  return html || `<span class="diff-empty">${escapeHtml(text)}</span>`;
}

async function stageFiles(paths, options = {}) {
  const { skipConfirm = false } = options;
  if (!skipConfirm && !paths.length) {
    const count = commitFiles.length;
    if (!count) {
      await showAlert('没有可暂存的文件');
      return;
    }
    if (!(await showConfirm(`确定暂存全部 ${count} 个文件的修改？`))) return;
  }
  try {
    await gitApi('/stage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    });
    await refreshGitView();
    if (selectedHash === 'WORKING') await selectCommit('WORKING');
  } catch (e) {
    await showAlert(`暂存失败: ${e.message}`);
  }
}

async function unstageFiles(paths) {
  try {
    await gitApi('/unstage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    });
    await refreshGitView();
    if (selectedHash === 'WORKING') await selectCommit('WORKING');
  } catch (e) {
    await showAlert(`取消暂存失败: ${e.message}`);
  }
}

async function discardFiles(paths, options = {}) {
  const { skipConfirm = false } = options;
  if (!skipConfirm) {
    if (!paths.length) {
      await showAlert('请指定要丢弃的文件');
      return;
    }
    const msg = paths.length === 1
      ? `确定丢弃「${paths[0]}」的本地修改？此操作不可恢复。`
      : `确定丢弃 ${paths.length} 个文件的本地修改？此操作不可恢复。`;
    if (!(await showConfirm(msg, { danger: true }))) return;
  }
  try {
    await gitApi('/discard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    });
    await refreshGitView();
    if (selectedHash === 'WORKING') await selectCommit('WORKING');
  } catch (e) {
    await showAlert(`丢弃失败: ${e.message}`);
  }
}

async function stageAllWorking() {
  if (!getWorkingActionState().canStageAll) return;
  await stageFiles([]);
}

async function discardAllWorking() {
  if (!getWorkingActionState().canDiscardAll) return;
  const paths = commitFiles.filter(f => !f.staged).map(f => f.path);
  if (!paths.length) {
    await showAlert('没有可丢弃的未暂存文件');
    return;
  }
  await discardFiles(paths);
}

async function commitRepo() {
  if (!getWorkingActionState().canCommit) return;
  const message = document.getElementById('repo-commit-msg').value.trim();
  if (!message) {
    await showAlert('请输入提交信息');
    return;
  }
  try {
    await gitApi('/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    document.getElementById('repo-commit-msg').value = '';
    selectedHash = 'WORKING';
    await refreshGitView();
  } catch (e) {
    await showAlert(`提交失败: ${e.message}`);
  }
}

async function checkoutBranch() {
  const branch = document.getElementById('repo-branch').value;
  try {
    await gitApi('/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch }),
    });
    await loadProjects();
    await refreshGitView();
  } catch (e) {
    await showAlert(`切换分支失败: ${e.message}`);
    await refreshGitView();
  }
}

initRepos();

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const repoTab = e.target.closest('.git-repo-tab');
    if (repoTab && repoTab.closest('#page-repos #git-repo-tabs')) {
      const repoId = repoTab.dataset.id;
      return {
        items: [
          { id: 'open', label: t('ctx.open') },
          { id: '_sep' },
          { id: 'remove', label: t('ctx.removeFromList'), danger: true },
        ],
        state: { repoId },
        onAction: (action, ctx) => {
          if (action === 'open') switchRepo(ctx.repoId);
          if (action === 'remove') removeRepo(ctx.repoId);
        },
      };
    }
    const fileTab = e.target.closest('.git-file-tab');
    if (fileTab && fileTab.closest('#page-repos')) {
      const path = fileTab.dataset.path;
      const staged = fileTab.dataset.staged === 'true';
      if (!path) {
        return {
          items: [{ id: 'open', label: '打开综合视图' }],
          onAction: (action) => {
            if (action === 'open') {
              selectedTab = 'overview';
              renderFileTabs();
              void renderDetailPanel();
            }
          },
        };
      }
      return {
        items: [
          { id: 'open', label: '查看 Diff' },
          { id: '_sep' },
          { id: 'copy-path', label: t('ctx.copyPath') },
          { id: 'discard', label: '丢弃', danger: true, disabled: selectedHash !== 'WORKING' },
          { id: staged ? 'unstage' : 'stage', label: staged ? '取消暂存' : '暂存', disabled: selectedHash !== 'WORKING' },
        ],
        state: { path, staged, fileTab },
        onAction: async (action, ctx) => {
          if (action === 'open') ctx.fileTab.click();
          if (action === 'copy-path') copyAppClipboard(ctx.path);
          if (action === 'stage') await stageFiles([ctx.path]);
          if (action === 'unstage') await unstageFiles([ctx.path]);
          if (action === 'discard') await discardFiles([ctx.path]);
        },
      };
    }
    const diffFile = e.target.closest('.git-diff-file');
    if (diffFile && diffFile.closest('#page-repos')) {
      const path = diffFile.dataset.path;
      const staged = diffFile.dataset.staged === 'true';
      return {
        items: [
          { id: 'copy-path', label: t('ctx.copyPath') },
          { id: 'discard', label: '丢弃', danger: true, disabled: selectedHash !== 'WORKING' },
          { id: staged ? 'unstage' : 'stage', label: staged ? '取消暂存' : '暂存', disabled: selectedHash !== 'WORKING' },
        ],
        state: { path, staged },
        onAction: async (action, ctx) => {
          if (action === 'copy-path') copyAppClipboard(ctx.path);
          if (action === 'stage') await stageFiles([ctx.path]);
          if (action === 'unstage') await unstageFiles([ctx.path]);
          if (action === 'discard') await discardFiles([ctx.path]);
        },
      };
    }
    const commitRow = e.target.closest('.git-commit-row');
    if (commitRow && commitRow.closest('#page-repos')) {
      return { mirror: true };
    }
    return null;
  }, 68);
}

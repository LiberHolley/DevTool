// --- Git UI (Sublime Merge style, multi-repo tabs) ---

const LANE_COLORS = ['#58a6ff', '#bc8cff', '#3fb950', '#d29922', '#f85149', '#79c0ff'];
const LANE_W = 14;
const REF_LABEL_W = 92;
const ROW_H = 52;

let gitProjectId = null;
let gitRepos = [];
let activeRepoId = null;
let selectedHash = 'WORKING';
let selectedFile = null;
let selectedStaged = false;
let repoStatus = null;
let commitFiles = [];
let pendingRepoAddPath = '';
let pendingRepoAddName = '';

const STATUS_LABELS = {
  modified: 'M', added: 'A', deleted: 'D', untracked: '?',
  renamed: 'R', copied: 'C', conflict: 'U', changed: '~',
};
const STATUS_COLORS = {
  modified: 'var(--warning)', added: 'var(--success)', deleted: 'var(--danger)',
  untracked: 'var(--text-muted)', renamed: 'var(--accent)', copied: 'var(--accent)',
  conflict: 'var(--danger)', changed: 'var(--text-secondary)',
};

function initRepos() {
  bindRepoEvents();
}

function bindRepoEvents() {
  document.getElementById('repo-refresh').addEventListener('click', () => refreshGitView());
  document.getElementById('repo-stage-all').addEventListener('click', () => stageFiles([]));
  document.getElementById('repo-unstage-all').addEventListener('click', () => unstageFiles([]));
  document.getElementById('repo-discard-all').addEventListener('click', discardAllWorking);
  document.getElementById('repo-commit-btn').addEventListener('click', commitRepo);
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
  clearDiff();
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

  updateGitShellState();
}

async function switchRepo(repoId) {
  if (repoId === activeRepoId) return;
  activeRepoId = repoId;
  saveActiveRepoId();
  renderRepoTabs();
  selectedHash = 'WORKING';
  selectedFile = null;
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
    await loadCommitFiles();
    updateBulkActions();
  } catch (e) {
    console.error('刷新 Git 视图失败:', e);
    document.getElementById('git-commit-tree').innerHTML =
      `<div class="loading">错误: ${escapeHtml(e.message)}</div>`;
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
  const byHash = new Map(commits.map(c => [c.hash, c]));
  const main = new Set();
  let h = commits[0]?.hash;
  while (h && byHash.has(h)) {
    main.add(h);
    h = byHash.get(h).parents?.[0];
  }
  return main;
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

function assignParentLane(lanes, parentHash, mainLine) {
  if (mainLine.has(parentHash)) {
    ensureLane(lanes, 0);
    return 0;
  }
  const existing = lanes.indexOf(parentHash);
  if (existing > 0) return existing;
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
    const parentCols = parents.map(p => assignParentLane(lanes, p, mainLine));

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
  return rows;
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
  if (row.lanesAfter[lane]) return true;
  if (row.parentCols.includes(lane)) return true;
  if (row.col === lane) return true;
  if (nextRow && nextRow.col === lane) return true;
  if (nextRow && nextRow.parentCols.includes(lane)) return true;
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

      for (const pc of row.parentCols) {
        if (pc !== row.col) {
          const px = pc * LANE_W + 8;
          const lc = LANE_COLORS[pc % LANE_COLORS.length];
          const sy = y + 5;
          const ey = nextY - 5;
          parts.push(
            `<line x1="${x}" y1="${sy}" x2="${px}" y2="${ey}" stroke="${lc}" stroke-width="2" stroke-linecap="round"/>`
          );
        }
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

function renderCommitTree(commits) {
  const container = document.getElementById('git-commit-tree');
  if (!commits.length) {
    container.innerHTML = '<div class="loading">暂无提交</div>';
    updateWorkingGraphLink([], 0);
    return;
  }

  const rows = computeGraphRows(commits);
  const maxLanes = Math.max(...rows.map(r => r.laneCount), 1);
  const graphLaneWidth = maxLanes * LANE_W + 10;
  const graphWidth = graphLaneWidth + REF_LABEL_W;
  const svg = renderGraphSvg(rows);

  updateWorkingGraphLink(rows, graphWidth);

  const rowsHtml = rows.map((row) => {
    const c = row.commit;
    const isActive = selectedHash === c.hash;
    const dotX = row.col * LANE_W + 8;
    const nodeRefsHtml = buildGraphNodeRefsHtml(c.refs, dotX);

    return `
      <div class="git-commit-row ${isActive ? 'active' : ''}" data-hash="${c.hash}" style="height:${ROW_H}px">
        <div class="git-commit-graph-spacer" style="width:${graphWidth}px">${nodeRefsHtml}</div>
        <div class="git-commit-body">
          <div class="git-commit-msg">${escapeHtml(c.message)}</div>
          <div class="git-commit-meta">
            <span>${escapeHtml(c.author)}</span>
            <span>${formatCommitTime(c.date)}</span>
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

  container.querySelectorAll('.git-commit-row').forEach(row => {
    row.addEventListener('click', () => selectCommit(row.dataset.hash));
  });
}

function formatCommitTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function selectCommit(hash) {
  selectedHash = hash;
  selectedFile = null;
  document.getElementById('git-wd-row').classList.toggle('active', hash === 'WORKING');
  document.querySelectorAll('.git-commit-row').forEach(r => {
    r.classList.toggle('active', r.dataset.hash === hash);
  });
  await loadCommitFiles();
  updateBulkActions();
  clearDiff();
}

function updateBulkActions() {
  const editable = selectedHash === 'WORKING';
  document.getElementById('repo-commit-msg').disabled = !editable;
  document.getElementById('repo-commit-btn').disabled = !editable;
  document.querySelector('.git-bulk-actions').style.display = editable ? 'flex' : 'none';
  document.querySelector('.git-commit-box').style.display = editable ? 'flex' : 'none';
}

async function loadCommitFiles() {
  const tabs = document.getElementById('git-file-tabs-list');
  tabs.innerHTML = '<span class="git-file-tabs-loading">加载文件...</span>';

  try {
    commitFiles = await gitApi(`/commits/${selectedHash}/files`);
    renderFileTabs();
    if (selectedFile) {
      const still = commitFiles.find(f => f.path === selectedFile);
      if (still) await selectFile(still.path, still.staged);
      else clearDiff();
    } else if (commitFiles.length) {
      await selectFile(commitFiles[0].path, commitFiles[0].staged);
    }
  } catch (e) {
    tabs.innerHTML = `<span class="git-file-tabs-empty">错误: ${escapeHtml(e.message)}</span>`;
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

  const editable = selectedHash === 'WORKING';

  tabs.innerHTML = commitFiles.map(f => {
    const label = STATUS_LABELS[f.status] || '~';
    const color = STATUS_COLORS[f.status] || 'var(--text-secondary)';
    const isSel = selectedFile === f.path;
    const name = fileTabLabel(f.path);
    return `
      <button type="button" class="git-file-tab ${isSel ? 'active' : ''}" data-path="${escapeAttr(f.path)}" data-staged="${f.staged || false}" title="${escapeAttr(f.path)}">
        <span class="git-file-tab-status" style="color:${color}">${label}</span>
        <span class="git-file-tab-name">${escapeHtml(name)}</span>
        ${editable ? `
          <span class="git-file-tab-actions">
            ${f.staged
              ? `<button type="button" class="btn-icon" data-action="unstage" title="Unstage">−</button>`
              : `<button type="button" class="btn-icon" data-action="stage" title="Stage">+</button>`}
            <button type="button" class="btn-icon btn-del" data-action="discard" title="Discard" aria-label="Discard">↩</button>
          </span>` : ''}
      </button>
    `;
  }).join('');

  tabs.querySelectorAll('.git-file-tab').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.git-file-tab-actions')) return;
      selectFile(el.dataset.path, el.dataset.staged === 'true');
    });
    el.querySelectorAll('.btn-icon').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const path = el.dataset.path;
        const action = btn.dataset.action;
        if (action === 'stage') await stageFiles([path]);
        if (action === 'unstage') await unstageFiles([path]);
        if (action === 'discard') {
          if (!(await showConfirm(`丢弃 ${path} 的本地修改？`, { danger: true }))) return;
          await discardFiles([path]);
        }
      });
    });
  });
}

async function selectFile(path, staged) {
  selectedFile = path;
  selectedStaged = staged;
  renderFileTabs();

  document.getElementById('diff-header-path').textContent = path;
  updateDiffFileActions(path, staged);
  const content = document.getElementById('diff-content');
  content.innerHTML = '<span class="diff-loading">加载中...</span>';

  try {
    let diff;
    if (selectedHash === 'WORKING') {
      const data = await gitApi(`/diff?path=${encodeURIComponent(path)}&staged=${staged}`);
      diff = data.diff;
    } else {
      const data = await gitApi(`/commits/${selectedHash}/diff?path=${encodeURIComponent(path)}`);
      diff = data.diff;
    }
    content.innerHTML = renderDiff(diff || '(无 diff 内容)');
  } catch (e) {
    content.innerHTML = `<span class="diff-error">错误: ${escapeHtml(e.message)}</span>`;
  }
}

function updateDiffFileActions(path, staged) {
  const actions = document.getElementById('diff-file-actions');
  if (!actions) return;
  const editable = selectedHash === 'WORKING' && path;
  actions.classList.toggle('hidden', !editable);
  if (!editable) {
    actions.innerHTML = '';
    return;
  }
  actions.innerHTML = staged
    ? `<button type="button" class="btn btn-sm" data-action="unstage">Unstage</button>
       <button type="button" class="btn btn-sm btn-danger-outline" data-action="discard">Discard</button>`
    : `<button type="button" class="btn btn-sm" data-action="stage">Stage</button>
       <button type="button" class="btn btn-sm btn-danger-outline" data-action="discard">Discard</button>`;
  actions.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.action;
      if (action === 'stage') await stageFiles([path]);
      if (action === 'unstage') await unstageFiles([path]);
      if (action === 'discard') {
        if (!(await showConfirm(`丢弃 ${path} 的本地修改？`, { danger: true }))) return;
        await discardFiles([path]);
      }
    });
  });
}

function clearDiff() {
  document.getElementById('diff-header-path').textContent = '选择文件查看变更';
  updateDiffFileActions(null, false);
  document.getElementById('diff-content').innerHTML = '';
}

function renderDiff(text) {
  if (!text || text === '(无 diff 内容)') {
    return `<span class="diff-empty">${escapeHtml(text)}</span>`;
  }
  return text.split('\n').map(line => {
    let cls = 'diff-line';
    if (line.startsWith('+++') || line.startsWith('---')) cls += ' diff-file';
    else if (line.startsWith('@@')) cls += ' diff-hunk';
    else if (line.startsWith('+')) cls += ' diff-add';
    else if (line.startsWith('-')) cls += ' diff-del';
    return `<div class="${cls}">${escapeHtml(line)}</div>`;
  }).join('');
}

async function stageFiles(paths) {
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

async function discardFiles(paths) {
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

async function discardAllWorking() {
  const paths = commitFiles.filter(f => !f.staged).map(f => f.path);
  if (!paths.length) {
    await showAlert('没有可丢弃的未暂存文件');
    return;
  }
  if (!(await showConfirm(`丢弃 ${paths.length} 个文件的本地修改？`, { danger: true }))) return;
  await discardFiles(paths);
}

async function commitRepo() {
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
      return {
        items: [
          { id: 'open', label: t('ctx.viewDiff') },
          { id: '_sep' },
          { id: 'copy-path', label: t('ctx.copyPath') },
          { id: staged ? 'unstage' : 'stage', label: staged ? t('ctx.unstage') : t('ctx.stage'), disabled: selectedHash !== 'WORKING' },
          { id: 'discard', label: t('ctx.discard'), danger: true, disabled: selectedHash !== 'WORKING' },
        ],
        state: { path, staged, fileTab },
        onAction: async (action, ctx) => {
          if (action === 'open') ctx.fileTab.click();
          if (action === 'copy-path') copyAppClipboard(ctx.path);
          if (action === 'stage') await stageFiles([ctx.path]);
          if (action === 'unstage') await unstageFiles([ctx.path]);
          if (action === 'discard') {
            if (!(await showConfirm(`丢弃 ${ctx.path} 的本地修改？`, { danger: true }))) return;
            await discardFiles([ctx.path]);
          }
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

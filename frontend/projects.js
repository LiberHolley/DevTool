// --- Global Project Context (single active project) ---

const PRESET_COLORS = [
  '#58a6ff', '#3fb950', '#d29922', '#f85149',
  '#bc8cff', '#39d353', '#ff7b72', '#79c0ff',
];

/** 依赖当前项目的侧边栏页面（不含启动台、概览、使用指南及密码库等全局功能） */
const PROJECT_PAGES = ['terminal', 'files', 'code', 'vscode', 'repos', 'boards', 'notes'];

function isPageAllowedWithoutProject(pageId) {
  return Boolean(pageId) && !isProjectRequiredPage(pageId);
}

let projects = [];
let activeProject = null;
let selectedColor = PRESET_COLORS[0];
let editingProjectId = null;

async function initProjects() {
  bindProjectEvents();
  renderProjectColorPicker();
  await whenUserSessionReady();
  await loadProjects();
}

/** 等待项目加载完成后再访问 Git 等页面 */
const projectsReady = initProjects();

function bindProjectEvents() {
  document.getElementById('project-empty-create-btn')?.addEventListener('click', () => openProjectCreate());
  document.getElementById('project-current').addEventListener('click', () => openProjectModal('list'));
  document.getElementById('project-list-new-btn').addEventListener('click', () => openProjectCreate());
  document.getElementById('project-form-cancel').addEventListener('click', showProjectListView);
  document.getElementById('project-form').addEventListener('submit', saveProjectForm);
  document.getElementById('project-form-delete').addEventListener('click', () => {
    if (editingProjectId) confirmDeleteProject(editingProjectId);
  });

  document.querySelectorAll('[data-close-modal]').forEach(el => {
    el.addEventListener('click', closeProjectModal);
  });
}

function resetProjectForm() {
  document.getElementById('pd-name').value = '';
  document.getElementById('pd-description').value = '';
  document.getElementById('pd-tags').value = '';
  selectedColor = PRESET_COLORS[0];
  renderProjectColorPicker();
}

function loadProjectForm(project) {
  if (!project) return;

  document.getElementById('pd-name').value = project.name || '';
  document.getElementById('pd-description').value = project.description || '';
  document.getElementById('pd-tags').value = (project.tags || []).join(', ');
  selectedColor = project.color || PRESET_COLORS[0];
  renderProjectColorPicker();
}

function renderProjectColorPicker() {
  const container = document.getElementById('pd-colors');
  if (!container) return;
  container.innerHTML = PRESET_COLORS.map(c =>
    `<button type="button" class="color-swatch ${c === selectedColor ? 'active' : ''}" data-color="${c}" style="background:${c}"></button>`
  ).join('');

  container.querySelectorAll('.color-swatch').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedColor = btn.dataset.color;
      renderProjectColorPicker();
    });
  });
}

function formatProjectPath(path) {
  return path ? path : '未配置路径';
}

function getProjectCwd(project) {
  if (!project) return '';
  return project.config?.default_cwd || project.path || '';
}

function hasActiveProjects() {
  return projects.length > 0;
}

function isProjectRequiredPage(pageId) {
  return PROJECT_PAGES.includes(pageId);
}

function syncProjectNavDisabled(noProjects) {
  const disable = Boolean(noProjects);
  document.querySelectorAll('#main-nav .nav-item[data-page]').forEach((btn) => {
    const page = btn.dataset.page;
    if (!isProjectRequiredPage(page)) return;
    btn.disabled = disable;
    btn.classList.toggle('nav-item-disabled', disable);
    btn.setAttribute('aria-disabled', disable ? 'true' : 'false');
    if (btn.draggable) btn.draggable = !disable;
  });

  if (disable && typeof hideLaunchpadHoverPanel === 'function') {
    hideLaunchpadHoverPanel();
  }
}

function getActiveMainPageId() {
  const activePage = document.querySelector('.main > .page.active');
  return activePage?.id?.replace('page-', '') || '';
}

function ensureNoProjectMainView() {
  if (isPageAllowedWithoutProject(getActiveMainPageId())) return;

  document.querySelectorAll('.main > .page').forEach((page) => page.classList.remove('active'));
  document.querySelectorAll('.nav-item[data-page]').forEach((btn) => {
    if (isProjectRequiredPage(btn.dataset.page)) btn.classList.remove('active');
  });
  document.getElementById('sidebar-logo-btn')?.classList.remove('active');
  document.getElementById('guide-toggle-btn')?.classList.remove('active');
}

function syncProjectRequiredUi() {
  const noProjects = projects.length === 0;
  const emptyEl = document.getElementById('project-empty-state');
  const mainEl = document.querySelector('.main');
  const onAllowedPage = isPageAllowedWithoutProject(getActiveMainPageId());

  syncProjectNavDisabled(noProjects);

  if (emptyEl) emptyEl.classList.toggle('hidden', !noProjects || onAllowedPage);
  if (mainEl) mainEl.classList.toggle('main--no-project', noProjects);

  if (noProjects) {
    if (!onAllowedPage) ensureNoProjectMainView();
    return;
  }

  const activeMainPage = document.querySelector('.main > .page.active');
  if (!activeMainPage && typeof switchPage === 'function') {
    switchPage('dashboard', { persist: false });
  }
}

function updateProjectEmptyState() {
  syncProjectRequiredUi();
}

function refreshAllForActiveProject() {
  renderProjectBar();
  updateProjectEmptyState();

  if (typeof clearNoteEditor === 'function') clearNoteEditor();
  if (typeof clearBoardsView === 'function') clearBoardsView();
  if (typeof loadNotes === 'function') loadNotes();
  if (typeof loadBoards === 'function') loadBoards();
  if (typeof loadApps === 'function') loadApps();
  if (typeof updateDashboard === 'function') updateDashboard();

  const cwd = getProjectCwd(activeProject);

  const activePage = document.querySelector('.page.active');
  if (activePage?.id === 'page-files') {
    refreshFilesTabs();
  }
  if (activePage?.id === 'page-code') {
    if (typeof refreshCodePage === 'function') refreshCodePage();
  }
  if (activePage?.id === 'page-vscode') {
    if (typeof reloadVscodeForProject === 'function') reloadVscodeForProject();
  }
  if (typeof refreshTerminalTabs === 'function') {
    refreshTerminalTabs();
  }
  if (activePage?.id === 'page-terminal') {
    if (activeProject) resetTerminalForProject();
  }
  if (activePage?.id === 'page-repos') {
    loadRepos();
  }
}

function resetTerminalForProject() {
  if (typeof resetTerminalForProjectImpl === 'function') {
    resetTerminalForProjectImpl();
  }
}

async function loadProjects() {
  try {
    projects = await api('/projects');
    try {
      activeProject = await api('/projects/active');
    } catch {
      activeProject = projects[0] || null;
      if (activeProject) {
        await api(`/projects/active/${activeProject.id}`, { method: 'PUT' });
      }
    }
    refreshAllForActiveProject();
  } catch (e) {
    if ((e.message || '').includes('登录')) {
      projects = [];
      activeProject = null;
      return;
    }
    console.error('加载项目失败:', e);
  }
}

function renderProjectBar() {
  const currentEl = document.getElementById('project-current');
  const nameEl = document.getElementById('project-current-name');
  const dotEl = document.getElementById('project-color-dot');

  if (!activeProject) {
    nameEl.textContent = '未选择项目';
    if (currentEl) currentEl.title = '点击新建或选择项目';
    dotEl.style.background = 'var(--text-muted)';
    return;
  }

  nameEl.textContent = activeProject.name;
  const desc = (activeProject.description || '').trim();
  if (currentEl) currentEl.title = desc || '暂无项目描述';
  dotEl.style.background = activeProject.color || PRESET_COLORS[0];
}

function getActiveProjectId() {
  return activeProject?.id || null;
}

function getActiveProject() {
  return activeProject;
}

function getGitProjects() {
  return projects.filter(p => p.is_git);
}

async function switchProject(projectId) {
  try {
    activeProject = await api(`/projects/active/${projectId}`, { method: 'PUT' });
    closeProjectModal();
    refreshAllForActiveProject();
  } catch (e) {
    await showAlert(`切换项目失败: ${e.message}`);
  }
}

function openProjectModal(mode) {
  document.getElementById('project-modal').classList.remove('hidden');
  if (mode === 'list') {
    showProjectListView();
  }
}

function closeProjectModal() {
  document.getElementById('project-modal').classList.add('hidden');
  editingProjectId = null;
}

function showProjectListView() {
  document.getElementById('project-modal-title').textContent = '项目管理';
  document.getElementById('project-list-view').classList.remove('hidden');
  document.getElementById('project-form-view').classList.add('hidden');
  editingProjectId = null;
  renderProjectList();
}

function showProjectFormView(mode) {
  const isEdit = mode === 'edit';
  document.getElementById('project-modal-title').textContent = isEdit ? '编辑项目' : '新建项目';
  document.getElementById('project-list-view').classList.add('hidden');
  document.getElementById('project-form-view').classList.remove('hidden');
  document.getElementById('project-form-submit').textContent = isEdit ? '保存' : '创建';
  document.getElementById('project-form-delete').classList.toggle('hidden', !isEdit);
}

function renderProjectList() {
  const list = document.getElementById('project-list');
  if (projects.length === 0) {
    list.innerHTML = '<div class="loading">暂无项目，点击「新建项目」添加</div>';
    return;
  }

  list.innerHTML = projects.map(p => {
    const isActive = activeProject?.id === p.id;
    const pathClass = p.path ? '' : 'muted';
    return `
      <div class="project-list-item ${isActive ? 'active' : ''}" data-id="${p.id}">
        <span class="project-list-dot" style="background:${p.color}"></span>
        <div class="project-list-body">
          <div class="project-list-name">
            ${escapeHtml(p.name)}
            ${isActive ? '<span class="project-active-badge">当前</span>' : ''}
          </div>
          <div class="project-list-path ${pathClass}">${escapeHtml(formatProjectPath(p.path))}</div>
          <div class="project-list-tags">
            ${p.is_git ? `<span class="tag tag-git">${escapeHtml(p.branch)}</span>` : '<span class="tag">非 Git</span>'}
            ${(p.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')}
          </div>
        </div>
        <div class="project-list-actions">
          <button type="button" class="btn-icon" data-action="edit" title="配置" aria-label="配置">✎</button>
          <button type="button" class="btn-icon btn-del" data-action="delete" title="删除" aria-label="删除">×</button>
        </div>
      </div>
    `;
  }).join('');

  list.querySelectorAll('.project-list-item').forEach(item => {
    item.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]');
      if (action) {
        e.stopPropagation();
        const id = item.dataset.id;
        if (action.dataset.action === 'edit') {
          openProjectEdit(id);
        }
        if (action.dataset.action === 'delete') confirmDeleteProject(id);
        return;
      }
      switchProject(item.dataset.id);
    });
  });
}

function openProjectCreate() {
  editingProjectId = null;
  resetProjectForm();
  showProjectFormView('create');
  document.getElementById('project-modal').classList.remove('hidden');
}

async function openProjectEdit(projectId) {
  const project = projects.find(p => p.id === projectId);
  if (!project) return;

  if (activeProject?.id !== projectId) {
    try {
      activeProject = await api(`/projects/active/${projectId}`, { method: 'PUT' });
      refreshAllForActiveProject();
    } catch (e) {
      await showAlert(`切换项目失败: ${e.message}`);
      return;
    }
  }

  editingProjectId = projectId;
  loadProjectForm(activeProject);
  showProjectFormView('edit');
  document.getElementById('project-modal').classList.remove('hidden');
}

async function buildProjectBody() {
  const name = document.getElementById('pd-name').value.trim();
  if (!name) {
    await showAlert('请填写项目名称');
    return null;
  }

  return {
    name,
    description: document.getElementById('pd-description').value.trim(),
    tags: document.getElementById('pd-tags').value.split(',').map(t => t.trim()).filter(Boolean),
    color: selectedColor,
  };
}

async function saveProjectForm(e) {
  e.preventDefault();
  const body = await buildProjectBody();
  if (!body) return;

  try {
    if (editingProjectId) {
      await api(`/projects/${editingProjectId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      closeProjectModal();
      await loadProjects();
    } else {
      const created = await api('/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      closeProjectModal();
      await loadProjects();
      await switchProject(created.id);
    }
  } catch (err) {
    const msg = err.message === 'Failed to fetch'
      ? '无法连接本地服务，请确认 DevTool 后端已启动'
      : err.message;
    await showAlert(`保存失败: ${msg}`);
  }
}

async function confirmDeleteProject(projectId) {
  const p = projects.find(x => x.id === projectId);
  if (!p) return;
  if (!(await showConfirm(`确定删除项目「${p.name}」？\n（不会删除磁盘上的文件，仅从 DevTool 移除）`, { danger: true }))) return;

  try {
    await api(`/projects/${projectId}`, { method: 'DELETE' });
    if (editingProjectId === projectId) {
      editingProjectId = null;
    }
    await loadProjects();
    showProjectListView();
  } catch (e) {
    await showAlert(`删除失败: ${e.message}`);
  }
}

projectsReady.then(() => {
  if (typeof updateDashboard === 'function') updateDashboard();
}).catch((e) => console.error('项目初始化失败:', e));

window.getActiveProject = getActiveProject;
window.hasActiveProjects = hasActiveProjects;
window.isProjectRequiredPage = isProjectRequiredPage;
window.isPageAllowedWithoutProject = isPageAllowedWithoutProject;
window.syncProjectRequiredUi = syncProjectRequiredUi;
window.loadProjects = loadProjects;

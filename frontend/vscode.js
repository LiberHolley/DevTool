// --- Embedded VS Code (OpenVSCode Server iframe) ---

let vscodePageBound = false;
let vscodeLastUrl = '';

function bindVscodePageEvents() {
  if (vscodePageBound) return;
  vscodePageBound = true;

  document.getElementById('vscode-reload-btn')?.addEventListener('click', () => {
    vscodeLastUrl = '';
    refreshVscodeEmbed();
  });
  document.getElementById('vscode-open-external-btn')?.addEventListener('click', () => {
    if (vscodeLastUrl) window.open(vscodeLastUrl, '_blank', 'noopener,noreferrer');
  });
  document.getElementById('vscode-retry-btn')?.addEventListener('click', () => {
    vscodeLastUrl = '';
    refreshVscodeEmbed({ forceStart: true });
  });
}

function setVscodeStatus(message) {
  const el = document.getElementById('vscode-status-text');
  if (el) el.textContent = message || '';
}

function setVscodeLoading(message) {
  const loadingEl = document.getElementById('vscode-loading');
  const loadingText = loadingEl?.querySelector('p');
  loadingEl?.classList.remove('hidden');
  if (loadingText) {
    loadingText.textContent = message || (typeof t === 'function' ? t('vscode.starting') : '正在启动 VS Code…');
  }
}

function showVscodeError(message, details, bundle) {
  const errorEl = document.getElementById('vscode-error');
  const msgEl = document.getElementById('vscode-error-message');
  const detailsEl = document.getElementById('vscode-error-details');
  const hintEl = document.getElementById('vscode-error-hint');
  const linkEl = document.getElementById('vscode-download-link');
  const frameWrap = document.getElementById('vscode-frame-wrap');
  if (msgEl) msgEl.textContent = message || (typeof t === 'function' ? t('vscode.error') : '无法加载 VS Code');
  if (detailsEl) detailsEl.textContent = details || '';
  if (hintEl && bundle?.expected_binary) {
    hintEl.textContent = typeof t === 'function'
      ? t('vscode.bundleHint', { path: bundle.expected_binary })
      : `请将 OpenVSCode Server 解压到安装目录，并确保存在：${bundle.expected_binary}`;
    hintEl.classList.remove('hidden');
  } else {
    hintEl?.classList.add('hidden');
  }
    if (linkEl && (bundle?.download_linux_x64 || bundle?.download_win_x64)) {
    linkEl.href = bundle.download_linux_x64 || bundle.download_win_x64;
    linkEl.classList.remove('hidden');
  } else {
    linkEl?.classList.add('hidden');
  }
  errorEl?.classList.remove('hidden');
  frameWrap?.classList.add('hidden');
}

function hideVscodeError() {
  document.getElementById('vscode-error')?.classList.add('hidden');
}

async function maybeRefreshProjectsAfterWorkspace(res) {
  if (!res?.workspace) return;
  const project = typeof getActiveProject === 'function' ? getActiveProject() : null;
  const current = (project?.config?.default_cwd || project?.path || '').trim();
  if (current === res.workspace) return;
  if (typeof loadProjects === 'function') {
    try {
      await loadProjects();
    } catch {
      /* ignore */
    }
  }
}

async function refreshVscodeEmbed(options = {}) {
  const { forceStart = false } = options;
  if (!document.getElementById('page-vscode')?.classList.contains('active')) return;

  const loadingEl = document.getElementById('vscode-loading');
  const frameWrap = document.getElementById('vscode-frame-wrap');
  const iframe = document.getElementById('vscode-iframe');
  const workspaceEl = document.getElementById('vscode-workspace-path');

  bindVscodePageEvents();
  hideVscodeError();
  frameWrap?.classList.add('hidden');
  setVscodeLoading(typeof t === 'function' ? t('vscode.preparing') : '正在准备 VS Code 环境…');

  try {
    const query = forceStart ? '?ensure=1&auto_start=1' : '?ensure=1';
    const res = await api('/vscode/status' + query);
    if (workspaceEl) workspaceEl.textContent = res.workspace || '—';
    await maybeRefreshProjectsAfterWorkspace(res);
    setVscodeStatus(res.message || '');

    if (!res.running || !res.url) {
      loadingEl?.classList.add('hidden');
      showVscodeError(
        res.message || (typeof t === 'function' ? t('vscode.notRunning') : 'VS Code 服务未运行'),
        res.binary_found === false ? (res.bundled_dir || '') : '',
        res,
      );
      return;
    }

    if (iframe && res.url !== vscodeLastUrl) {
      iframe.src = res.url;
      vscodeLastUrl = res.url;
    }
    loadingEl?.classList.add('hidden');
    hideVscodeError();
    frameWrap?.classList.remove('hidden');
  } catch (err) {
    loadingEl?.classList.add('hidden');
    showVscodeError(
      typeof t === 'function' ? t('vscode.loadFailed') : '加载 VS Code 失败',
      err?.message || String(err),
    );
  }
}

function initVscodePage() {
  vscodeLastUrl = '';
  refreshVscodeEmbed();
}

function reloadVscodeForProject() {
  if (!document.getElementById('page-vscode')?.classList.contains('active')) return;
  vscodeLastUrl = '';
  refreshVscodeEmbed();
}

window.initVscodePage = initVscodePage;
window.reloadVscodeForProject = reloadVscodeForProject;

// --- 命令行（多终端 Tab） ---

let terminalTabManager = null;
let terminalPageInitialized = false;

function createTerminalTab(cwd) {
  const path = cwd || getProjectCwd() || '';
  const title = path ? pathBasename(path) : '终端';
  return {
    id: generateTabId(),
    cwd: path,
    title,
    history: [],
    historyIndex: -1,
  };
}

function pathBasename(path) {
  if (!path) return '终端';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || '终端';
}

function renderTerminalPanel(tab, panelEl) {
  panelEl.innerHTML = `
    <div class="terminal-panel">
      <div class="terminal-controls">
        <label>工作目录</label>
        <input type="text" class="input terminal-cwd-input" placeholder="留空则使用用户主目录">
      </div>
      <div class="terminal-input-row">
        <span class="prompt">$</span>
        <input type="text" class="terminal-input terminal-cmd-input" placeholder="输入命令，按 Enter 执行..." autocomplete="off">
        <button type="button" class="btn btn-primary terminal-run-btn">执行</button>
      </div>
      <div class="terminal-output">
        <div class="terminal-placeholder">命令输出将显示在这里...</div>
      </div>
    </div>
  `;

  const cwdInput = panelEl.querySelector('.terminal-cwd-input');
  const cmdInput = panelEl.querySelector('.terminal-cmd-input');
  const output = panelEl.querySelector('.terminal-output');
  cwdInput.value = tab.cwd || '';

  cwdInput.addEventListener('change', () => {
    tab.cwd = cwdInput.value.trim();
    tab.title = tab.cwd ? pathBasename(tab.cwd) : '终端';
    terminalTabManager.updateTab(tab.id, { cwd: tab.cwd, title: tab.title });
  });

  const runCommand = async () => {
    const command = cmdInput.value.trim();
    if (!command) return;

    tab.history.unshift(command);
    tab.historyIndex = -1;
    cmdInput.value = '';

    const placeholder = output.querySelector('.terminal-placeholder');
    if (placeholder) placeholder.remove();

    const block = document.createElement('div');
    block.className = 'terminal-block';
    block.innerHTML = `<div class="terminal-cmd">${escapeHtml(command)}</div><div class="terminal-stdout">执行中...</div>`;
    output.prepend(block);
    const stdoutEl = block.querySelector('.terminal-stdout');

    try {
      const result = await api('/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command,
          cwd: cwdInput.value.trim() || null,
        }),
      });

      let html = '';
      if (result.stdout) html += `<div class="terminal-stdout">${escapeHtml(result.stdout)}</div>`;
      if (result.stderr) html += `<div class="terminal-stderr">${escapeHtml(result.stderr)}</div>`;
      if (!result.stdout && !result.stderr) html = '<div class="terminal-stdout">(无输出)</div>';
      html += `<div class="terminal-meta">exit: ${result.exit_code} · cwd: ${escapeHtml(result.cwd)}</div>`;
      stdoutEl.outerHTML = html;
    } catch (e) {
      stdoutEl.className = 'terminal-stderr';
      stdoutEl.textContent = `错误: ${e.message}`;
    }

    output.scrollTop = 0;
  };

  panelEl.querySelector('.terminal-run-btn').addEventListener('click', runCommand);
  cmdInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runCommand();
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (tab.historyIndex < tab.history.length - 1) {
        tab.historyIndex++;
        cmdInput.value = tab.history[tab.historyIndex];
      }
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (tab.historyIndex > 0) {
        tab.historyIndex--;
        cmdInput.value = tab.history[tab.historyIndex];
      } else {
        tab.historyIndex = -1;
        cmdInput.value = '';
      }
    }
  });
}

function initTerminalPage() {
  if (!terminalPageInitialized) {
    terminalTabManager = new SubTabManager({
      hostId: 'terminal-subtabs',
      storageKey: 'devtools_terminal_tabs',
      getCloseMessage: (tab) => `确定关闭终端标签「${tab.title}」？`,
      onAddTab: async () => createTerminalTab(getProjectCwd()),
      onRestoreTab: () => createTerminalTab(getProjectCwd()),
      renderPanelContent: renderTerminalPanel,
    });
    terminalPageInitialized = true;
  }

  const defaultTab = createTerminalTab(getProjectCwd());
  terminalTabManager.refreshForProject(defaultTab);
}

function setTerminalCwd(path) {
  if (!terminalTabManager) return;
  const tab = terminalTabManager.getActiveTab();
  if (!tab) return;

  tab.cwd = path;
  tab.title = pathBasename(path);
  terminalTabManager.updateTab(tab.id, { cwd: path, title: tab.title });

  const panel = terminalTabManager.panelsEl.querySelector(`[data-id="${tab.id}"]`);
  if (panel) {
    const cwdInput = panel.querySelector('.terminal-cwd-input');
    if (cwdInput) cwdInput.value = path;
  }
}

function resetTerminalForProjectImpl() {
  if (!terminalTabManager) return;
  const cwd = getProjectCwd();
  const tab = terminalTabManager.getActiveTab();
  if (tab) {
    tab.cwd = cwd;
    tab.title = cwd ? pathBasename(cwd) : '终端';
    terminalTabManager.updateTab(tab.id, { cwd, title: tab.title });
    const panel = terminalTabManager.panelsEl.querySelector(`[data-id="${tab.id}"]`);
    if (panel) {
      const cwdInput = panel.querySelector('.terminal-cwd-input');
      if (cwdInput) cwdInput.value = cwd;
      const output = panel.querySelector('.terminal-output');
      if (output) {
        const name = getActiveProject()?.name || '未命名';
        output.innerHTML = `<div class="terminal-placeholder">已切换到项目「${escapeHtml(name)}」，工作目录已更新</div>`;
      }
    }
  }
}

async function refreshTerminalTabs() {
  if (!terminalTabManager) return;
  const defaultTab = createTerminalTab(getProjectCwd());
  await terminalTabManager.refreshForProject(defaultTab);
}

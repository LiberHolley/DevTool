const API = '/api';

// --- Navigation ---

function switchPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById(`page-${name}`).classList.add('active');
  document.querySelector(`[data-page="${name}"]`).classList.add('active');

  if (name === 'files') loadFiles('');
  if (name === 'notes') loadNotes();
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchPage(btn.dataset.page));
});

// --- API helper ---

async function api(path, options = {}) {
  const res = await fetch(`${API}${path}`, options);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }
  return res.json();
}

// --- Health check ---

async function checkHealth() {
  const dot = document.getElementById('status-dot');
  const text = document.getElementById('status-text');
  const health = document.getElementById('health-status');

  try {
    const data = await api('/health');
    dot.className = 'status-dot online';
    text.textContent = '已连接';
    health.textContent = `运行中 (v${data.version})`;
  } catch {
    dot.className = 'status-dot offline';
    text.textContent = '未连接';
    health.textContent = '离线';
  }
}

// --- Terminal ---

const terminalCmd = document.getElementById('terminal-command');
const terminalCwd = document.getElementById('terminal-cwd');
const terminalOutput = document.getElementById('terminal-output');
let terminalHistory = [];
let historyIndex = -1;

async function runCommand() {
  const command = terminalCmd.value.trim();
  if (!command) return;

  terminalHistory.unshift(command);
  historyIndex = -1;
  terminalCmd.value = '';

  const placeholder = terminalOutput.querySelector('.terminal-placeholder');
  if (placeholder) placeholder.remove();

  const block = document.createElement('div');
  block.className = 'terminal-block';
  block.innerHTML = `<div class="terminal-cmd">${escapeHtml(command)}</div><div class="terminal-stdout">执行中...</div>`;
  terminalOutput.prepend(block);
  const stdoutEl = block.querySelector('.terminal-stdout');

  try {
    const result = await api('/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command,
        cwd: terminalCwd.value.trim() || null,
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

  terminalOutput.scrollTop = 0;
}

document.getElementById('terminal-run').addEventListener('click', runCommand);
terminalCmd.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runCommand();
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (historyIndex < terminalHistory.length - 1) {
      historyIndex++;
      terminalCmd.value = terminalHistory[historyIndex];
    }
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (historyIndex > 0) {
      historyIndex--;
      terminalCmd.value = terminalHistory[historyIndex];
    } else {
      historyIndex = -1;
      terminalCmd.value = '';
    }
  }
});

// --- Files ---

let currentPath = '';

async function loadFiles(path) {
  const list = document.getElementById('files-list');
  const pathInput = document.getElementById('files-path');
  const breadcrumb = document.getElementById('files-breadcrumb');
  list.innerHTML = '<div class="loading">加载中...</div>';

  try {
    const data = await api(`/files?path=${encodeURIComponent(path)}`);
    currentPath = data.path;
    pathInput.value = data.path;
    breadcrumb.textContent = data.path;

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
          loadFiles(item.dataset.path);
        }
      });
      item.addEventListener('dblclick', () => {
        if (item.dataset.isDir === 'true') {
          terminalCwd.value = item.dataset.path;
          switchPage('terminal');
        }
      });
    });
  } catch (e) {
    list.innerHTML = `<div class="loading">错误: ${escapeHtml(e.message)}</div>`;
  }
}

document.getElementById('files-go').addEventListener('click', () => {
  loadFiles(document.getElementById('files-path').value.trim());
});

document.getElementById('files-up').addEventListener('click', () => {
  const parent = currentPath.replace(/[/\\]$/, '').replace(/[/\\][^/\\]+$/, '');
  if (parent) loadFiles(parent);
});

// --- Notes ---

let notes = [];
let activeNoteId = null;

async function loadNotes() {
  try {
    notes = await api('/notes');
    document.getElementById('note-count').textContent = notes.length;
    renderNotesList();
  } catch (e) {
    console.error('加载笔记失败:', e);
  }
}

function renderNotesList() {
  const list = document.getElementById('notes-list');
  if (notes.length === 0) {
    list.innerHTML = '<div class="loading">暂无笔记</div>';
    return;
  }

  list.innerHTML = notes.map(note => `
    <div class="note-item ${note.id === activeNoteId ? 'active' : ''}" data-id="${note.id}">
      <div class="note-item-title">${escapeHtml(note.title || '无标题')}</div>
      <div class="note-item-date">${formatDate(note.updated_at)}</div>
    </div>
  `).join('');

  list.querySelectorAll('.note-item').forEach(item => {
    item.addEventListener('click', () => selectNote(item.dataset.id));
  });
}

function selectNote(id) {
  activeNoteId = id;
  const note = notes.find(n => n.id === id);
  if (!note) return;

  document.getElementById('note-title').value = note.title;
  document.getElementById('note-tags').value = (note.tags || []).join(', ');
  document.getElementById('note-content').value = note.content;
  renderNotesList();
}

function clearEditor() {
  activeNoteId = null;
  document.getElementById('note-title').value = '';
  document.getElementById('note-tags').value = '';
  document.getElementById('note-content').value = '';
  renderNotesList();
}

document.getElementById('note-new').addEventListener('click', clearEditor);

document.getElementById('note-save').addEventListener('click', async () => {
  const title = document.getElementById('note-title').value.trim();
  const content = document.getElementById('note-content').value;
  const tags = document.getElementById('note-tags').value
    .split(',').map(t => t.trim()).filter(Boolean);

  if (!title) {
    alert('请输入标题');
    return;
  }

  try {
    if (activeNoteId) {
      await api(`/notes/${activeNoteId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, content, tags }),
      });
    } else {
      const note = await api('/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, content, tags }),
      });
      activeNoteId = note.id;
    }
    await loadNotes();
    selectNote(activeNoteId);
  } catch (e) {
    alert(`保存失败: ${e.message}`);
  }
});

document.getElementById('note-delete').addEventListener('click', async () => {
  if (!activeNoteId) return;
  if (!confirm('确定删除这条笔记？')) return;

  try {
    await api(`/notes/${activeNoteId}`, { method: 'DELETE' });
    clearEditor();
    await loadNotes();
  } catch (e) {
    alert(`删除失败: ${e.message}`);
  }
});

// --- Utilities ---

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// --- Init ---

checkHealth();
loadNotes();
setInterval(checkHealth, 30000);

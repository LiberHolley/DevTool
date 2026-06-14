// --- 全局命令面板 (Ctrl+K) ---

let commandPaletteOpen = false;
let commandPaletteIndex = 0;
let commandPaletteResults = [];

function openCommandPalette() {
  const modal = document.getElementById('command-palette-modal');
  const input = document.getElementById('command-palette-input');
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  commandPaletteOpen = true;
  commandPaletteIndex = 0;
  input.value = '';
  input.focus();
  runCommandPaletteSearch('');
}

function closeCommandPalette() {
  document.getElementById('command-palette-modal')?.classList.add('hidden');
  commandPaletteOpen = false;
}

async function runCommandPaletteSearch(q) {
  const list = document.getElementById('command-palette-list');
  if (!list) return;
  try {
    const data = await api(`/search?q=${encodeURIComponent(q)}&limit=25`);
    commandPaletteResults = data.results || [];
    commandPaletteIndex = 0;
    renderCommandPaletteList();
  } catch {
    list.innerHTML = '<div class="command-palette-empty">搜索失败</div>';
  }
}

function renderCommandPaletteList() {
  const list = document.getElementById('command-palette-list');
  if (!list) return;
  if (!commandPaletteResults.length) {
    list.innerHTML = '<div class="command-palette-empty">无匹配结果</div>';
    return;
  }
  list.innerHTML = commandPaletteResults.map((item, i) => {
    const typeLabel = {
      page: '页面',
      project: '项目',
      note: '笔记',
      knowledge_base: '知识库',
      knowledge_file: '文档',
    }[item.type] || item.type;
    return `
      <button type="button" class="command-palette-item${i === commandPaletteIndex ? ' active' : ''}" data-idx="${i}">
        <span class="command-palette-item-title">${escapeHtml(item.title || '')}</span>
        <span class="command-palette-item-meta">${escapeHtml(typeLabel)} · ${escapeHtml(item.subtitle || '')}</span>
      </button>`;
  }).join('');
  list.querySelectorAll('.command-palette-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      commandPaletteIndex = Number(btn.dataset.idx) || 0;
      activateCommandPaletteItem();
    });
  });
}

function activateCommandPaletteItem() {
  const item = commandPaletteResults[commandPaletteIndex];
  if (!item) return;
  closeCommandPalette();
  if (item.type === 'page' && item.page && typeof switchPage === 'function') {
    switchPage(item.page);
    return;
  }
  if (item.type === 'project' && item.project_id && typeof selectProject === 'function') {
    selectProject(item.project_id);
    return;
  }
  if (item.type === 'note') {
    if (typeof switchPage === 'function') switchPage('notes');
    if (item.note_id && typeof switchNote === 'function') {
      setTimeout(() => switchNote(item.note_id), 80);
    }
    return;
  }
  if (item.type === 'knowledge_base') {
    if (typeof switchPage === 'function') switchPage('knowledge');
    if (item.base_id && typeof selectKnowledgeBase === 'function') {
      setTimeout(() => selectKnowledgeBase(item.base_id), 80);
    }
    return;
  }
  if (item.type === 'knowledge_file') {
    if (typeof switchPage === 'function') switchPage('knowledge');
    const open = () => {
      if (item.base_id && typeof selectKnowledgeBase === 'function') selectKnowledgeBase(item.base_id);
      if (item.path && typeof openKnowledgeFile === 'function') {
        setTimeout(() => openKnowledgeFile(item.path), 120);
      }
    };
    setTimeout(open, 80);
    return;
  }
}

function bindCommandPalette() {
  const modal = document.getElementById('command-palette-modal');
  const input = document.getElementById('command-palette-input');
  const backdrop = modal?.querySelector('.command-palette-backdrop');
  backdrop?.addEventListener('click', closeCommandPalette);
  input?.addEventListener('input', () => {
    clearTimeout(bindCommandPalette._timer);
    bindCommandPalette._timer = setTimeout(() => runCommandPaletteSearch(input.value.trim()), 120);
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      commandPaletteIndex = Math.min(commandPaletteIndex + 1, commandPaletteResults.length - 1);
      renderCommandPaletteList();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      commandPaletteIndex = Math.max(commandPaletteIndex - 1, 0);
      renderCommandPaletteList();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      activateCommandPaletteItem();
    }
  });
}

bindCommandPalette();
window.openCommandPalette = openCommandPalette;
window.closeCommandPalette = closeCommandPalette;

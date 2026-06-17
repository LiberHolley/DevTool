// --- 笔记（临时备忘，自动保存 + Tab 布局） ---

let notes = [];
let activeNoteId = null;
let saveTimer = null;
let notesPageBound = false;
let notesMdSyncDispose = null;
let notePreviewOpen = false;

const NOTE_PREVIEW_STORAGE_KEY = 'devtools_note_preview_open';

function activeNoteStorageKey() {
  const id = getActiveProjectId();
  return `devtools_active_note:${id || 'global'}`;
}

function saveActiveNoteId() {
  if (!activeNoteId) return;
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('notes.active_note_id', activeNoteId);
  }
  localStorage.setItem(activeNoteStorageKey(), activeNoteId);
}

function loadStoredActiveNoteId() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('notes.active_note_id');
    if (scoped) return scoped;
  }
  return localStorage.getItem(activeNoteStorageKey());
}

function getNoteTabTitle(note) {
  if (!note) return '新笔记';
  if (note.title?.trim()) return note.title.trim();
  const line = (note.content || '').split('\n').find(l => l.trim());
  if (line) {
    const t = line.trim();
    return t.length > 28 ? `${t.slice(0, 28)}…` : t;
  }
  return '未命名笔记';
}

function focusNoteTitle(selectAll = false) {
  const titleEl = document.getElementById('note-title');
  if (!titleEl || titleEl.disabled) return;
  titleEl.focus();
  if (selectAll) titleEl.select();
}

function setSaveStatus(text, state = '') {
  const el = document.getElementById('note-save-status');
  if (!el) return;
  el.textContent = text;
  el.className = 'note-save-status' + (state ? ` ${state}` : '');
}

function updateNoteCount() {
  const el = document.getElementById('note-count');
  if (el) el.textContent = notes.length ? String(notes.length) : '—';
}

function getNotePreviewOpenStored() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('notes.preview_open');
    if (scoped === true || scoped === false) return scoped;
    const legacy = uiGetGlobal('note_preview_open_legacy');
    if (legacy === true || legacy === false) return legacy;
  }
  const raw = localStorage.getItem(NOTE_PREVIEW_STORAGE_KEY);
  return raw === '1';
}

function clearStoredActiveNoteId() {
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('notes.active_note_id', null);
  }
  localStorage.removeItem(activeNoteStorageKey());
}

function setNotePreviewOpen(open) {
  notePreviewOpen = open;
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('notes.preview_open', open);
  }
  localStorage.setItem(NOTE_PREVIEW_STORAGE_KEY, open ? '1' : '0');

  const split = document.getElementById('notes-split');
  const pane = document.getElementById('note-preview-pane');
  const btn = document.getElementById('note-preview-toggle');
  if (!split || !pane || !btn) return;

  split.classList.toggle('preview-open', open);
  pane.classList.toggle('hidden', !open);
  btn.classList.toggle('active', open);
  btn.setAttribute('aria-pressed', open ? 'true' : 'false');

  if (open) updateNotePreview();
  else document.getElementById('note-preview').innerHTML = '';
}

function inlineMarkdown(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/_([^_]+)_/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
    const safeUrl = escapeHtml(url.trim());
    if (!/^(https?:|mailto:|#)/i.test(url.trim())) return escapeHtml(label);
    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
  });
  return out;
}

function isTableRow(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 1;
}

function isTableSeparator(line) {
  if (!isTableRow(line)) return false;
  return parseTableCells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseTableCells(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return [];
  const inner = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
  return inner.split('|').map((cell) => cell.trim());
}

function parseTableAlignments(separatorLine) {
  return parseTableCells(separatorLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return '';
  });
}

function renderMarkdownTable(tableLines, startLine = 0) {
  const headerCells = parseTableCells(tableLines[0]);
  if (!headerCells.length) return '';
  const alignments = parseTableAlignments(tableLines[1]);
  const bodyLines = tableLines.slice(2);

  const thHtml = headerCells.map((cell, idx) => {
    const align = alignments[idx] ? ` style="text-align:${alignments[idx]}"` : '';
    return `<th${align}>${inlineMarkdown(cell)}</th>`;
  }).join('');

  const rowsHtml = bodyLines.map((rowLine) => {
    const cells = parseTableCells(rowLine);
    const tds = headerCells.map((_, idx) => {
      const align = alignments[idx] ? ` style="text-align:${alignments[idx]}"` : '';
      return `<td${align}>${inlineMarkdown(cells[idx] || '')}</td>`;
    }).join('');
    return `<tr>${tds}</tr>`;
  }).join('');

  return `<div class="md-table-wrap" data-md-line="${startLine}"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function renderMarkdown(text) {
  if (!text) return '';

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inCode = false;
  let codeBuf = [];
  let codeStartLine = 0;
  let inList = null;

  const closeList = () => {
    if (inList) {
      html += `</${inList}>`;
      inList = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      if (!inCode) {
        closeList();
        inCode = true;
        codeBuf = [];
        codeStartLine = i;
      } else {
        inCode = false;
        html += `<pre class="md-pre" data-md-line="${codeStartLine}"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`;
      }
      continue;
    }

    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList();
      const tableLines = [];
      let j = i;
      while (j < lines.length && isTableRow(lines[j])) {
        tableLines.push(lines[j]);
        j++;
      }
      html += renderMarkdownTable(tableLines, i);
      i = j - 1;
      continue;
    }

    if (!line.trim()) {
      closeList();
      continue;
    }

    const h3 = line.match(/^### (.+)$/);
    const h2 = line.match(/^## (.+)$/);
    const h1 = line.match(/^# (.+)$/);
    if (h3) { closeList(); html += `<h3 data-md-line="${i}">${inlineMarkdown(h3[1])}</h3>`; continue; }
    if (h2) { closeList(); html += `<h2 data-md-line="${i}">${inlineMarkdown(h2[1])}</h2>`; continue; }
    if (h1) { closeList(); html += `<h1 data-md-line="${i}">${inlineMarkdown(h1[1])}</h1>`; continue; }

    const bq = line.match(/^>\s?(.*)$/);
    if (bq) { closeList(); html += `<blockquote class="md-quote" data-md-line="${i}">${inlineMarkdown(bq[1])}</blockquote>`; continue; }

    const ul = line.match(/^[-*]\s+(.*)$/);
    if (ul) {
      if (inList !== 'ul') { closeList(); html += '<ul class="md-list">'; inList = 'ul'; }
      html += `<li data-md-line="${i}">${inlineMarkdown(ul[1])}</li>`;
      continue;
    }

    const ol = line.match(/^\d+\.\s+(.*)$/);
    if (ol) {
      if (inList !== 'ol') { closeList(); html += '<ol class="md-list">'; inList = 'ol'; }
      html += `<li data-md-line="${i}">${inlineMarkdown(ol[1])}</li>`;
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      closeList();
      html += `<hr class="md-hr" data-md-line="${i}"/>`;
      continue;
    }

    closeList();
    html += `<p data-md-line="${i}">${inlineMarkdown(line)}</p>`;
  }

  if (inCode) {
    html += `<pre class="md-pre" data-md-line="${codeStartLine}"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`;
  }
  closeList();
  return html;
}

function updateNotePreview() {
  if (!notePreviewOpen) return;
  const previewEl = document.getElementById('note-preview');
  const contentEl = document.getElementById('note-content');
  if (!previewEl || !contentEl) return;
  previewEl.innerHTML = renderMarkdown(contentEl.value);
  if (typeof syncMarkdownPreviewFromEditor === 'function' && typeof textareaMarkdownScrollSide === 'function') {
    syncMarkdownPreviewFromEditor(textareaMarkdownScrollSide(contentEl), previewEl);
  }
}

function ensureNotesMdSyncScroll() {
  const contentEl = document.getElementById('note-content');
  const previewEl = document.getElementById('note-preview');
  if (!contentEl || !previewEl || notesMdSyncDispose) return;
  if (typeof bindMarkdownSplitSyncScroll !== 'function' || typeof textareaMarkdownScrollSide !== 'function') return;
  notesMdSyncDispose = bindMarkdownSplitSyncScroll({
    editorSide: textareaMarkdownScrollSide(contentEl),
    previewEl,
    isEnabled: () => notePreviewOpen,
  });
}

function bindNotesPageEvents() {
  if (notesPageBound) return;
  notesPageBound = true;

  document.getElementById('note-tab-add').addEventListener('click', () => addNote());
  const contentEl = document.getElementById('note-content');
  if (typeof bindMarkdownEditor === 'function') bindMarkdownEditor(contentEl);
  contentEl.addEventListener('input', () => {
    scheduleAutoSave();
    updateNotePreview();
  });
  contentEl.addEventListener('blur', () => flushSave());

  const titleEl = document.getElementById('note-title');
  titleEl.addEventListener('input', () => scheduleAutoSave());
  titleEl.addEventListener('blur', () => flushSave());
  titleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      titleEl.blur();
      contentEl.focus();
    }
  });

  document.getElementById('note-preview-toggle').addEventListener('click', () => {
    setNotePreviewOpen(!notePreviewOpen);
  });

  ensureNotesMdSyncScroll();

  setNotePreviewOpen(getNotePreviewOpenStored());

  initTabListDragReorder(document.getElementById('note-tabs'), {
    itemSelector: '.entity-tab',
    getItemId: (el) => el.dataset.id,
    onReorder: (fromId, beforeId) => {
      notes = reorderById(notes, fromId, beforeId, (n) => n.id);
      saveTabOrder('notes.tab_order', notes, (n) => n.id);
      renderNoteTabs();
    },
  });
}

function initNotesPage() {
  bindNotesPageEvents();
  loadNotesData().then(() => {
    renderNoteTabs();
    if (activeNoteId) {
      loadEditorForNote(activeNoteId);
    } else {
      clearEditorPanel();
    }
  });
}

async function loadNotes() {
  await loadNotesData();
  renderNoteTabs();
  if (activeNoteId && notes.some(n => n.id === activeNoteId)) {
    loadEditorForNote(activeNoteId);
  } else if (notes.length) {
    activeNoteId = notes[0].id;
    saveActiveNoteId();
    loadEditorForNote(activeNoteId);
  } else {
    activeNoteId = null;
    clearEditorPanel();
  }
}

async function loadNotesData() {
  const projectId = getActiveProjectId();
  if (!projectId) {
    notes = [];
    activeNoteId = null;
    updateNoteCount();
    return;
  }

  try {
    const data = await api(`/notes?project_id=${encodeURIComponent(projectId)}`);
    notes = Array.isArray(data) ? data : (data.notes || []);
    if (typeof sortByStoredTabOrder === 'function') {
      notes = sortByStoredTabOrder(notes, 'notes.tab_order', (n) => n.id);
    }
    if (!notes.length) {
      activeNoteId = null;
      clearStoredActiveNoteId();
    } else {
      const stored = loadStoredActiveNoteId();
      activeNoteId = notes.some(n => n.id === stored) ? stored : notes[0]?.id;
      if (activeNoteId) saveActiveNoteId();
    }
    updateNoteCount();
  } catch (e) {
    console.error('加载笔记失败:', e);
    notes = [];
    activeNoteId = null;
    updateNoteCount();
  }
}

function updateNotesEditorState() {
  const panel = document.getElementById('notes-editor-panel');
  const overlay = document.getElementById('notes-empty-overlay');
  const msgEl = document.getElementById('notes-empty-message');
  const hasProject = getActiveProjectId();
  const empty = !hasProject || !notes.length || !activeNoteId;

  if (panel) panel.classList.toggle('is-disabled', empty);
  if (overlay) overlay.classList.toggle('hidden', !empty);
  if (msgEl) {
    msgEl.textContent = !hasProject
      ? '请先选择或创建项目'
      : '暂无笔记，点击右侧 + 新建笔记';
  }
}

function renderNoteTabs() {
  const container = document.getElementById('note-tabs');
  if (!container) return;

  renderEntityTabs(container, notes, {
    activeId: activeNoteId,
    getLabel: (n) => getNoteTabTitle(n),
    emptyLabel: '点击 + 新建笔记',
    scrollKey: 'scroll.notes_tabs',
  });
  bindEntityTabClicks(container, {
    onSwitch: (id) => switchNote(id),
    onDblClick: (id) => {
      if (id === activeNoteId) focusNoteTitle(true);
      else switchNote(id).then(() => focusNoteTitle(true));
    },
  });
  updateNotesEditorState();
}

function loadEditorForNote(id) {
  const note = notes.find(n => n.id === id);
  const contentEl = document.getElementById('note-content');
  const titleEl = document.getElementById('note-title');
  if (!note) {
    clearEditorPanel();
    return;
  }
  activeNoteId = id;
  titleEl.value = note.title || '';
  titleEl.disabled = false;
  contentEl.value = note.content || '';
  contentEl.disabled = false;
  setSaveStatus('已保存', 'saved');
  updateNotePreview();
  updateNotesEditorState();
}

function clearEditorPanel() {
  const contentEl = document.getElementById('note-content');
  const titleEl = document.getElementById('note-title');
  const hasProject = getActiveProjectId();
  const canEdit = hasProject && activeNoteId;
  titleEl.value = '';
  titleEl.disabled = !canEdit;
  contentEl.value = '';
  contentEl.disabled = !canEdit;
  setSaveStatus(
    !hasProject ? '请先选择项目' : activeNoteId ? '已保存' : '',
    'muted',
  );
  updateNotePreview();
  updateNotesEditorState();
}

function clearNoteEditor() {
  clearTimeout(saveTimer);
  saveTimer = null;
  activeNoteId = null;
  notes = [];
  renderNoteTabs();
  clearEditorPanel();
}

function readNoteTitleForSave() {
  const raw = document.getElementById('note-title').value;
  return raw.trim();
}

function scheduleAutoSave() {
  if (!activeNoteId) return;
  setSaveStatus('编辑中…', 'pending');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flushSave(), 400);
}

async function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!activeNoteId) return;

  const content = document.getElementById('note-content').value;
  const title = readNoteTitleForSave();

  try {
    const updated = await api(`/notes/${activeNoteId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        content,
        tags: [],
      }),
    });
    const idx = notes.findIndex(n => n.id === activeNoteId);
    if (idx >= 0) notes[idx] = updated;
    renderNoteTabs();
    setSaveStatus('已保存', 'saved');
    updateNoteCount();
    if (typeof updateDashboard === 'function') updateDashboard();
  } catch (e) {
    setSaveStatus('保存失败', 'error');
    console.error('自动保存失败:', e);
  }
}

async function switchNote(id) {
  if (id === activeNoteId) return;
  await flushSave();
  activeNoteId = id;
  saveActiveNoteId();
  renderNoteTabs();
  loadEditorForNote(id);
}

async function addNote() {
  const projectId = getActiveProjectId();
  if (!projectId) {
    await showAlert('请先选择项目');
    return;
  }

  await flushSave();

  try {
    const note = await api('/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '新笔记',
        content: '',
        tags: [],
        project_id: projectId,
      }),
    });
    notes.push(note);
    if (typeof placeNewTabAtEnd === 'function') {
      notes = placeNewTabAtEnd(notes, note.id, 'notes.tab_order', (n) => n.id);
    } else if (typeof saveTabOrder === 'function') {
      saveTabOrder('notes.tab_order', notes, (n) => n.id);
    }
    activeNoteId = note.id;
    saveActiveNoteId();
    renderNoteTabs();
    loadEditorForNote(note.id);
    updateNoteCount();
    focusNoteTitle(true);
  } catch (e) {
    await showAlert(`新建失败: ${e.message}`);
  }
}

async function closeNote(id) {
  const note = notes.find(n => n.id === id);
  if (!note) return;

  if (!(await showConfirm(`确定关闭并删除「${getNoteTabTitle(note)}」？`, { danger: true }))) return;

  if (activeNoteId === id) {
    await flushSave();
  }

  try {
    const projectId = getActiveProjectId();
    const qs = projectId
      ? `?project_id=${encodeURIComponent(projectId)}`
      : '';
    const result = await api(`/notes/${id}${qs}`, { method: 'DELETE' });
    notes = notes.filter(n => n.id !== id);

    if (activeNoteId === id) {
      activeNoteId = notes[0]?.id || null;
      if (activeNoteId) saveActiveNoteId();
      else clearStoredActiveNoteId();
      if (activeNoteId) loadEditorForNote(activeNoteId);
      else clearEditorPanel();
    }

    renderNoteTabs();
    updateNoteCount();
    if (typeof updateDashboard === 'function') updateDashboard();
  } catch (e) {
    await showAlert(`删除失败: ${e.message}`);
  }
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const tab = e.target.closest('.entity-tab');
    if (!tab || !tab.closest('#page-notes')) return null;
    const noteId = tab.dataset.id;
    return {
      items: [
        { id: 'open', label: t('ctx.openNote') },
        { id: 'delete', label: t('ctx.deleteNote'), danger: true },
      ],
      state: { noteId },
      onAction: (action, ctx) => {
        if (action === 'open') switchNote(ctx.noteId);
        if (action === 'delete') closeNote(ctx.noteId);
      },
    };
  }, 60);
}
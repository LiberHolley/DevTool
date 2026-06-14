// --- 笔记（临时备忘，自动保存 + Tab 布局） ---

let notes = [];
let activeNoteId = null;
let notesRevision = 0;
let saveTimer = null;
let notesPageBound = false;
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

function renderMarkdown(text) {
  if (!text) return '';

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inCode = false;
  let codeBuf = [];
  let inList = null;

  const closeList = () => {
    if (inList) {
      html += `</${inList}>`;
      inList = null;
    }
  };

  for (const line of lines) {
    if (line.startsWith('```')) {
      if (!inCode) {
        closeList();
        inCode = true;
        codeBuf = [];
      } else {
        inCode = false;
        html += `<pre class="md-pre"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`;
      }
      continue;
    }

    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    if (!line.trim()) {
      closeList();
      continue;
    }

    const h3 = line.match(/^### (.+)$/);
    const h2 = line.match(/^## (.+)$/);
    const h1 = line.match(/^# (.+)$/);
    if (h3) { closeList(); html += `<h3>${inlineMarkdown(h3[1])}</h3>`; continue; }
    if (h2) { closeList(); html += `<h2>${inlineMarkdown(h2[1])}</h2>`; continue; }
    if (h1) { closeList(); html += `<h1>${inlineMarkdown(h1[1])}</h1>`; continue; }

    const bq = line.match(/^>\s?(.*)$/);
    if (bq) { closeList(); html += `<blockquote class="md-quote">${inlineMarkdown(bq[1])}</blockquote>`; continue; }

    const ul = line.match(/^[-*]\s+(.*)$/);
    if (ul) {
      if (inList !== 'ul') { closeList(); html += '<ul class="md-list">'; inList = 'ul'; }
      html += `<li>${inlineMarkdown(ul[1])}</li>`;
      continue;
    }

    const ol = line.match(/^\d+\.\s+(.*)$/);
    if (ol) {
      if (inList !== 'ol') { closeList(); html += '<ol class="md-list">'; inList = 'ol'; }
      html += `<li>${inlineMarkdown(ol[1])}</li>`;
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      closeList();
      html += '<hr class="md-hr"/>';
      continue;
    }

    closeList();
    html += `<p>${inlineMarkdown(line)}</p>`;
  }

  if (inCode) {
    html += `<pre class="md-pre"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`;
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
}

function bindNotesPageEvents() {
  if (notesPageBound) return;
  notesPageBound = true;

  document.getElementById('note-tab-add').addEventListener('click', () => addNote());
  const contentEl = document.getElementById('note-content');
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

  setNotePreviewOpen(getNotePreviewOpenStored());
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
    notesRevision = Array.isArray(data) ? 0 : (data.revision || 0);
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

  if (!notes.length) {
    container.innerHTML = '<span class="note-tabs-empty">点击 + 新建笔记</span>';
    updateNotesEditorState();
    return;
  }

  container.innerHTML = notes.map(n => `
    <div class="note-tab ${n.id === activeNoteId ? 'active' : ''}" data-id="${n.id}">
      <span class="note-tab-name">${escapeHtml(getNoteTabTitle(n))}</span>
      <button type="button" class="note-tab-close btn-icon btn-icon-sm btn-del" data-id="${n.id}" aria-label="关闭" title="关闭">×</button>
    </div>
  `).join('');

  container.querySelectorAll('.note-tab').forEach(tab => {
    tab.addEventListener('click', (e) => {
      if (e.target.closest('.note-tab-close')) return;
      switchNote(tab.dataset.id);
    });
    tab.addEventListener('dblclick', (e) => {
      if (e.target.closest('.note-tab-close')) return;
      if (tab.dataset.id === activeNoteId) focusNoteTitle(true);
      else switchNote(tab.dataset.id).then(() => focusNoteTitle(true));
    });
  });

  container.querySelectorAll('.note-tab-close').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeNote(btn.dataset.id);
    });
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

async function handleNotesConflict(err) {
  if (err?.code !== 'stale_revision' && err?.status !== 409) return false;
  if (!confirm('笔记已被其他设备修改。\n是否放弃当前编辑并重新加载？')) {
    return true;
  }
  await loadNotesData();
  if (activeNoteId && notes.some((n) => n.id === activeNoteId)) {
    loadEditorForNote(activeNoteId);
  }
  setSaveStatus('已重新加载', 'saved');
  return true;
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
        expected_revision: notesRevision,
      }),
    });
    const idx = notes.findIndex(n => n.id === activeNoteId);
    if (idx >= 0) notes[idx] = updated;
    if (updated.revision != null) notesRevision = updated.revision;
    renderNoteTabs();
    setSaveStatus('已保存', 'saved');
    updateNoteCount();
    if (typeof updateDashboard === 'function') updateDashboard();
  } catch (e) {
    if (await handleNotesConflict(e)) return;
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
    alert('请先选择项目');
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
        expected_revision: notesRevision,
      }),
    });
    if (note.revision != null) notesRevision = note.revision;
    notes.unshift(note);
    activeNoteId = note.id;
    saveActiveNoteId();
    renderNoteTabs();
    loadEditorForNote(note.id);
    updateNoteCount();
    focusNoteTitle(true);
  } catch (e) {
    alert(`新建失败: ${e.message}`);
  }
}

async function closeNote(id) {
  const note = notes.find(n => n.id === id);
  if (!note) return;

  if (!confirm(`确定关闭并删除「${getNoteTabTitle(note)}」？`)) return;

  if (activeNoteId === id) {
    await flushSave();
  }

  try {
    const projectId = getActiveProjectId();
    const qs = projectId
      ? `?expected_revision=${encodeURIComponent(notesRevision)}&project_id=${encodeURIComponent(projectId)}`
      : `?expected_revision=${encodeURIComponent(notesRevision)}`;
    const result = await api(`/notes/${id}${qs}`, { method: 'DELETE' });
    if (result.revision != null) notesRevision = result.revision;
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
    alert(`删除失败: ${e.message}`);
  }
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const tab = e.target.closest('.note-tab');
    if (!tab || !tab.closest('#page-notes')) return null;
    if (e.target.closest('.note-tab-close')) return null;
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
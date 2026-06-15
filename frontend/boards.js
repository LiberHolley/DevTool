// --- 看板（Kanban，项目级，多 Tab + 列 + 卡片） ---

let boards = [];
let activeBoardId = null;
let boardsRevision = '0';
let boardsPageBound = false;
let boardsPollTimer = null;
let pendingDeleteBoardId = null;
let editingCardId = null;
let pendingNewCardNumber = null;
let boardModalDirty = false;
let boardsRemotePending = false;
let selectedBoardCardId = null;
let boardsKanbanDirty = false;
let suppressBoardCardClick = false;
let boardCardDropTarget = null;
let boardColumnDropTarget = null;
let boardColumnDragId = null;
let pendingColumnRemovals = [];

const BOARD_CARD_DISPLAY_FIELDS = [
  { key: 'title', label: '标题' },
  { key: 'id', label: 'ID' },
  { key: 'stage', label: '阶段' },
  { key: 'priority', label: '优先级' },
  { key: 'assignee', label: '执行人' },
  { key: 'due_at', label: '截至时间' },
  { key: 'updated_by', label: '最后更新人' },
  { key: 'created_at', label: '创建时间' },
  { key: 'updated_at', label: '最后更新时间' },
  { key: 'details', label: '详情' },
];

const BOARD_CARD_DISPLAY_DEFAULT = {
  title: true,
  id: true,
  stage: false,
  priority: false,
  assignee: false,
  due_at: true,
  updated_by: false,
  created_at: false,
  updated_at: false,
  details: false,
};

function getBoardCardDisplaySettings() {
  const base = { ...BOARD_CARD_DISPLAY_DEFAULT };
  if (typeof uiGetProjectScoped === 'function') {
    const saved = uiGetProjectScoped('boards.card_display');
    if (saved && typeof saved === 'object') {
      for (const field of BOARD_CARD_DISPLAY_FIELDS) {
        if (typeof saved[field.key] === 'boolean') {
          base[field.key] = saved[field.key];
        }
      }
    }
  }
  return base;
}

function saveBoardCardDisplaySettings(settings) {
  if (typeof uiSetProjectScoped === 'function') {
    uiSetProjectScoped('boards.card_display', settings);
  }
}

function renderBoardCardFace(card) {
  const display = getBoardCardDisplaySettings();
  const board = getActiveBoard();
  const blocks = [];

  const headParts = [];
  if (display.id) {
    headParts.push(`<span class="board-card-no">${escapeHtml(formatCardIdDisplay(card.id))}</span>`);
  }
  if (display.title && card.title) {
    headParts.push(`<div class="board-card-title">${escapeHtml(card.title)}</div>`);
  }
  if (headParts.length) {
    blocks.push(`<div class="board-card-head">${headParts.join('')}</div>`);
  }

  const metaParts = [];
  if (display.stage && board) {
    metaParts.push(`<span class="board-card-stage">${escapeHtml(getStageTitle(board, card.column_id))}</span>`);
  }
  if (display.assignee && card.assignee) {
    metaParts.push(`<span class="board-card-assignee">${escapeHtml(card.assignee)}</span>`);
  }
  if (display.priority) {
    metaParts.push(`<span class="board-card-priority-bolts" title="优先级 ${normalizeBoardPriority(card.priority)}">${renderBoardPriorityBolts(card.priority, { compact: true })}</span>`);
  }
  if (metaParts.length) {
    blocks.push(`<div class="board-card-meta">${metaParts.join('')}</div>`);
  }

  const extraParts = [];
  if (display.due_at && card.due_at) {
    extraParts.push(`<div class="board-card-due">截止 ${escapeHtml(formatBoardDateTime(card.due_at))}</div>`);
  }
  if (display.updated_by && card.updated_by) {
    extraParts.push(`<div class="board-card-extra">更新人 ${escapeHtml(card.updated_by)}</div>`);
  }
  if (display.created_at && card.created_at) {
    extraParts.push(`<div class="board-card-extra">创建 ${escapeHtml(formatBoardDateTime(card.created_at))}</div>`);
  }
  if (display.updated_at && card.updated_at) {
    extraParts.push(`<div class="board-card-extra">更新 ${escapeHtml(formatBoardDateTime(card.updated_at))}</div>`);
  }
  if (display.details && card.details) {
    extraParts.push(`<div class="board-card-details-preview">${escapeHtml(card.details)}</div>`);
  }
  blocks.push(...extraParts);

  if (!blocks.length) {
    blocks.push('<div class="board-card-head"><span class="board-card-empty-hint">—</span></div>');
  }

  return blocks.join('');
}

function openBoardCardDisplayModal() {
  const form = document.getElementById('board-card-display-form');
  const fieldsEl = document.getElementById('board-card-display-fields');
  if (!form || !fieldsEl) return;
  const settings = getBoardCardDisplaySettings();
  fieldsEl.innerHTML = BOARD_CARD_DISPLAY_FIELDS.map(({ key, label }) => `
    <label class="board-card-display-option">
      <input type="checkbox" name="board-card-display" value="${escapeAttr(key)}" ${settings[key] ? 'checked' : ''}>
      <span>${escapeHtml(label)}</span>
    </label>
  `).join('');
  document.getElementById('board-card-display-modal')?.classList.remove('hidden');
}

function closeBoardCardDisplayModal() {
  document.getElementById('board-card-display-modal')?.classList.add('hidden');
}

function saveBoardCardDisplayModal() {
  const settings = { ...BOARD_CARD_DISPLAY_DEFAULT };
  document.querySelectorAll('#board-card-display-fields input[name="board-card-display"]').forEach((input) => {
    if (input instanceof HTMLInputElement && input.value) {
      settings[input.value] = input.checked;
    }
  });
  saveBoardCardDisplaySettings(settings);
  closeBoardCardDisplayModal();
  renderKanban();
  setBoardSyncStatus('已保存', 'saved');
}

async function moveBoardCardToAdjacentColumn(cardId, direction) {
  const board = getActiveBoard();
  if (!board) return;
  const card = getBoardCardById(cardId);
  if (!card) return;
  const cols = sortedBoardColumns(board);
  const colIdx = cols.findIndex((c) => c.id === card.column_id);
  if (colIdx < 0) return;
  const targetIdx = direction === 'prev' ? colIdx - 1 : colIdx + 1;
  if (targetIdx < 0 || targetIdx >= cols.length) return;
  selectBoardCard(cardId);
  await saveBoardCardDrop(cardId, cols[targetIdx].id, null);
}

function registerBoardCardContextMenu() {
  if (typeof registerAppContextHandler !== 'function') return;
  registerAppContextHandler((e) => {
    const cardEl = e.target.closest('.board-card');
    if (!cardEl || !cardEl.closest('#boards-kanban')) return null;
    const cardId = cardEl.dataset.id;
    if (!cardId) return null;

    const board = getActiveBoard();
    const card = board ? getBoardCardById(cardId) : null;
    const cols = board ? sortedBoardColumns(board) : [];
    const colIdx = card ? cols.findIndex((c) => c.id === card.column_id) : -1;

    const items = [{ id: 'edit', label: '编辑' }];
    if (colIdx > 0) {
      items.push({ id: 'move_column_prev', label: '向前移动一列' });
    }
    if (colIdx >= 0 && colIdx < cols.length - 1) {
      items.push({ id: 'move_column_next', label: '向后移动一列' });
    }
    items.push({ id: 'display_settings', label: '卡片设置' });

    return {
      items,
      state: { cardId },
      onAction: (action, state) => {
        if (action === 'edit') {
          selectBoardCard(state.cardId);
          openBoardCardModal(state.cardId);
        }
        if (action === 'move_column_prev') moveBoardCardToAdjacentColumn(state.cardId, 'prev');
        if (action === 'move_column_next') moveBoardCardToAdjacentColumn(state.cardId, 'next');
        if (action === 'display_settings') openBoardCardDisplayModal();
      },
    };
  }, 45);
}

const BOARDS_POLL_MS = 3000;
const MAX_BOARD_COLUMNS = 5;
const BOARD_PRIORITY_DEFAULT = 1;
const BOARD_PRIORITY_MAX = 5;
const LEGACY_PRIORITY_MAP = { low: 1, medium: 3, high: 4, urgent: 5 };

function normalizeBoardPriority(value) {
  if (value == null || value === '') return BOARD_PRIORITY_DEFAULT;
  const raw = String(value).trim().toLowerCase();
  if (/^[1-5]$/.test(raw)) return parseInt(raw, 10);
  if (Object.prototype.hasOwnProperty.call(LEGACY_PRIORITY_MAP, raw)) {
    return LEGACY_PRIORITY_MAP[raw];
  }
  const n = parseInt(raw, 10);
  if (n >= 1 && n <= BOARD_PRIORITY_MAX) return n;
  return BOARD_PRIORITY_DEFAULT;
}

function boardPriorityClass(priority) {
  return `pri-${normalizeBoardPriority(priority)}`;
}

function renderBoardPriorityBolts(priority, { compact = false } = {}) {
  const level = normalizeBoardPriority(priority);
  const cls = compact ? 'board-card-priority-bolt' : 'board-priority-bolt';
  return Array.from({ length: BOARD_PRIORITY_MAX }, (_, i) => {
    const n = i + 1;
    const active = n <= level ? ' active' : '';
    return `<span class="${cls}${active}" aria-hidden="true">⚡</span>`;
  }).join('');
}

function setBoardCardPriority(level) {
  const n = Math.max(1, Math.min(BOARD_PRIORITY_MAX, normalizeBoardPriority(level)));
  const hidden = document.getElementById('board-card-priority');
  if (hidden) hidden.value = String(n);
  document.querySelectorAll('#board-card-priority-picker .board-priority-bolt').forEach((btn) => {
    const boltLevel = parseInt(btn.dataset.level, 10);
    const active = boltLevel <= n;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function getBoardCardPriority() {
  return normalizeBoardPriority(document.getElementById('board-card-priority')?.value);
}

function bindBoardCardPriorityPicker() {
  const picker = document.getElementById('board-card-priority-picker');
  if (!picker || picker.dataset.bound) return;
  picker.dataset.bound = '1';
  picker.querySelectorAll('.board-priority-bolt').forEach((btn) => {
    btn.addEventListener('click', () => {
      setBoardCardPriority(parseInt(btn.dataset.level, 10));
    });
  });
  setBoardCardPriority(BOARD_PRIORITY_DEFAULT);
}

function parseCardNumericId(id) {
  if (id == null || id === '') return null;
  if (typeof id === 'number' && id > 0) return id;
  let s = String(id).trim();
  if (s.startsWith('#')) s = s.slice(1).trim();
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return n > 0 ? n : null;
  }
  return null;
}

function collectUsedCardNumbers(board) {
  const used = new Set();
  for (const card of board?.cards || []) {
    const n = parseCardNumericId(card.id);
    if (n != null) used.add(n);
  }
  return used;
}

function allocateNextCardNumber(board) {
  const used = collectUsedCardNumbers(board);
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

function formatCardIdDisplay(id) {
  const n = parseCardNumericId(id);
  if (n != null) return `# ${n}`;
  return String(id || '—');
}

function normalizeBoardsRevision(value) {
  if (value == null || value === '') return '0';
  return String(value);
}

function setBoardsRevision(value) {
  boardsRevision = normalizeBoardsRevision(value);
}

async function syncBoardsRevision() {
  const data = await api(`/boards${boardsProjectQuery()}`);
  setBoardsRevision(data.revision);
  return boardsRevision;
}

function boardsProjectQuery(extra = '') {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  const base = pid ? `project_id=${encodeURIComponent(pid)}` : '';
  if (!extra) return base ? `?${base}` : '';
  return base ? `?${base}&${extra}` : `?${extra}`;
}

function saveActiveBoardId() {
  if (!activeBoardId) return;
  if (typeof uiSetProjectScoped === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetProjectScoped('boards.active_board_id', activeBoardId);
  }
}

function loadStoredActiveBoardId() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const scoped = uiGetProjectScoped('boards.active_board_id');
    if (scoped) return scoped;
  }
  return null;
}

function getActiveBoard() {
  return boards.find((b) => b.id === activeBoardId) || null;
}

function formatBoardDateTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

function isoToDatetimeLocal(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

function datetimeLocalToIso(value) {
  if (!value) return null;
  try {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  } catch {
    return null;
  }
}

function setBoardSyncStatus(text, state = '') {
  const el = document.getElementById('board-sync-status');
  if (!el) return;
  el.textContent = text;
  el.className = 'board-sync-status' + (state ? ` ${state}` : '');
}

async function handleBoardsConflict(err) {
  if (err?.code !== 'stale_revision' && err?.status !== 409) return false;
  if (boardModalDirty || boardsKanbanDirty) {
    boardsRemotePending = true;
    setBoardSyncStatus('其他设备已修改，保存后将提示刷新', 'warn');
    return true;
  }
  if (!(await showConfirm('看板已被其他设备修改。\n是否放弃当前编辑并重新加载？'))) {
    return true;
  }
  await loadBoardsData();
  renderBoardTabs();
  renderKanban();
  setBoardSyncStatus('已同步', 'saved');
  return true;
}

function bindBoardsPageEvents() {
  if (boardsPageBound) return;
  boardsPageBound = true;

  document.getElementById('board-tab-add')?.addEventListener('click', () => addBoard());
  document.getElementById('board-columns-settings')?.addEventListener('click', () => openBoardColumnsModal());

  document.getElementById('board-delete-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    confirmDeleteBoard();
  });
  document.querySelectorAll('[data-close-board-delete]').forEach((el) => {
    el.addEventListener('click', closeBoardDeleteModal);
  });

  document.getElementById('board-card-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveBoardCard();
  });
  document.getElementById('board-card-delete-btn')?.addEventListener('click', () => deleteBoardCard());
  document.querySelectorAll('[data-close-board-card]').forEach((el) => {
    el.addEventListener('click', closeBoardCardModal);
  });
  bindBoardCardPriorityPicker();

  document.getElementById('board-columns-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveBoardColumns();
  });
  document.getElementById('board-column-add-row')?.addEventListener('click', () => addBoardColumnEditRow());
  document.querySelectorAll('[data-close-board-columns]').forEach((el) => {
    el.addEventListener('click', closeBoardColumnsModal);
  });

  document.getElementById('board-detail-edit-btn')?.addEventListener('click', () => {
    if (selectedBoardCardId) openBoardCardModal(selectedBoardCardId);
  });

  registerBoardColumnContextMenu();
  registerBoardCardContextMenu();

  document.getElementById('board-card-display-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveBoardCardDisplayModal();
  });
  document.querySelectorAll('[data-close-board-card-display]').forEach((el) => {
    el.addEventListener('click', closeBoardCardDisplayModal);
  });

  initTabListDragReorder(document.getElementById('board-tabs'), {
    itemSelector: '.board-tab',
    getItemId: (el) => el.dataset.id,
    onReorder: (fromId, beforeId) => {
      boards = reorderById(boards, fromId, beforeId, (b) => b.id);
      saveTabOrder('boards.tab_order', boards, (b) => b.id);
      renderBoardTabs();
    },
  });
}

function initBoardsPage() {
  bindBoardsPageEvents();
  loadBoardsData().then(() => {
    renderBoardTabs();
    renderKanban();
    startBoardsPolling();
  });
}

function stopBoardsPolling() {
  if (boardsPollTimer) {
    clearInterval(boardsPollTimer);
    boardsPollTimer = null;
  }
}

function startBoardsPolling() {
  stopBoardsPolling();
  boardsPollTimer = setInterval(() => pollBoardsRevision(), BOARDS_POLL_MS);
}

async function pollBoardsRevision() {
  const projectId = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  if (!projectId) return;
  if (document.getElementById('page-boards')?.classList.contains('active') !== true) return;
  if (boardModalDirty || boardsKanbanDirty) return;

  try {
    const data = await api(`/boards${boardsProjectQuery()}`);
    const remoteRev = normalizeBoardsRevision(data.revision);
    if (remoteRev === boardsRevision) {
      setBoardSyncStatus('已同步', 'saved');
      return;
    }
    boardsRemotePending = true;
    if (!(await showConfirm('看板已在其他设备更新。\n是否立即加载最新内容？'))) {
      setBoardSyncStatus('有新版本（点击列设置旁刷新页面或切换 Tab）', 'warn');
      return;
    }
    boards = Array.isArray(data.boards) ? data.boards : [];
    boardsRevision = remoteRev;
    if (activeBoardId && !boards.some((b) => b.id === activeBoardId)) {
      activeBoardId = boards[0]?.id || null;
      saveActiveBoardId();
    }
    renderBoardTabs();
    renderKanban();
    boardsRemotePending = false;
    setBoardSyncStatus('已同步', 'saved');
  } catch {
    /* 静默 */
  }
}

async function loadBoards() {
  await loadBoardsData();
  renderBoardTabs();
  renderKanban();
}

async function loadBoardsData() {
  const projectId = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  if (!projectId) {
    boards = [];
    activeBoardId = null;
    setBoardsRevision(0);
    return;
  }

  try {
    const data = await api(`/boards${boardsProjectQuery()}`);
    boards = Array.isArray(data.boards) ? data.boards : [];
    if (typeof sortByStoredTabOrder === 'function') {
      boards = sortByStoredTabOrder(boards, 'boards.tab_order', (b) => b.id);
    }
    setBoardsRevision(data.revision);
    if (!boards.length) {
      activeBoardId = null;
    } else {
      const stored = loadStoredActiveBoardId();
      activeBoardId = boards.some((b) => b.id === stored) ? stored : boards[0]?.id;
      if (activeBoardId) saveActiveBoardId();
    }
    setBoardSyncStatus('已同步', 'saved');
  } catch (e) {
    console.error('加载看板失败:', e);
    boards = [];
    activeBoardId = null;
    setBoardsRevision(0);
  }
}

function clearBoardsView() {
  stopBoardsPolling();
  boards = [];
  activeBoardId = null;
  setBoardsRevision(0);
  renderBoardTabs();
  renderKanban();
}

function renderBoardTabs() {
  const container = document.getElementById('board-tabs');
  if (!container) return;

  if (!boards.length) {
    container.innerHTML = '<span class="board-tabs-empty">点击 + 新建看板</span>';
    updateBoardsEmptyState();
    return;
  }

  container.innerHTML = boards.map((b) => `
    <div class="board-tab ${b.id === activeBoardId ? 'active' : ''}" data-id="${escapeHtml(b.id)}" draggable="true">
      <span class="board-tab-name">${escapeHtml(b.title || '未命名看板')}</span>
    </div>
  `).join('');

  container.querySelectorAll('.board-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchBoard(tab.dataset.id));
    tab.addEventListener('dblclick', () => promptRenameBoard(tab.dataset.id));
  });

  updateBoardsEmptyState();
}

function updateBoardsEmptyState() {
  const overlay = document.getElementById('boards-empty-overlay');
  const msgEl = document.getElementById('boards-empty-message');
  const toolbar = document.getElementById('boards-toolbar');
  const workspace = document.getElementById('boards-workspace');
  const hasProject = typeof getActiveProjectId === 'function' && getActiveProjectId();
  const empty = !hasProject || !boards.length || !activeBoardId;

  if (overlay) overlay.classList.toggle('hidden', !empty);
  if (toolbar) toolbar.classList.toggle('hidden', empty);
  if (workspace) workspace.classList.toggle('hidden', empty);
  if (msgEl) {
    msgEl.textContent = !hasProject
      ? '请先选择或创建项目'
      : '暂无看板，点击右侧 + 新建看板';
  }
}

function cardSortCompare(a, b) {
  const oa = Number(a?.order) || 0;
  const ob = Number(b?.order) || 0;
  if (oa !== ob) return oa - ob;
  return String(a?.updated_at || '').localeCompare(String(b?.updated_at || ''));
}

function ensureCardOrders(board) {
  if (!board) return;
  for (const col of board.columns || []) {
    const colCards = (board.cards || [])
      .filter((c) => c.column_id === col.id)
      .sort(cardSortCompare);
    colCards.forEach((c, i) => {
      if (c.order == null || c.order === '') c.order = (i + 1) * 1000;
    });
  }
}

function getBoardCardById(cardId) {
  const board = getActiveBoard();
  if (!board || cardId == null) return null;
  return (board.cards || []).find((c) => String(c.id) === String(cardId)) || null;
}

function getStageTitle(board, columnId) {
  const col = (board?.columns || []).find((c) => c.id === columnId);
  return col?.title || '—';
}

function sortedBoardColumns(board) {
  return [...(board?.columns || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
}

function getBoardColumnCount(board) {
  return sortedBoardColumns(board).length;
}

function canAddBoardColumn(board) {
  return getBoardColumnCount(board) < MAX_BOARD_COLUMNS;
}

function updateBoardColumnAddControls(editRowCount) {
  const addRowBtn = document.getElementById('board-column-add-row');
  if (!addRowBtn) return;
  const count = editRowCount ?? getBoardColumnCount(getActiveBoard());
  const atLimit = count >= MAX_BOARD_COLUMNS;
  addRowBtn.classList.toggle('hidden', atLimit);
  addRowBtn.disabled = atLimit;
}

function getDefaultBoardColumn(board) {
  if (!board) return null;
  const cols = sortedBoardColumns(board);
  return cols.find((c) => c.is_default) || cols[0] || null;
}

function isDefaultBoardColumn(board, columnId) {
  const def = getDefaultBoardColumn(board);
  return Boolean(def && def.id === columnId);
}

function countBoardColumnCards(board, columnId) {
  return (board?.cards || []).filter((c) => c.column_id === columnId).length;
}

async function confirmRemoveBoardColumn(board, column) {
  if (!board || !column) return { proceed: false };
  if (isDefaultBoardColumn(board, column.id)) {
    await showAlert('默认列不可删除');
    return { proceed: false };
  }
  const cardCount = countBoardColumnCards(board, column.id);
  const defaultCol = getDefaultBoardColumn(board);
  if (!(await showConfirm(`确定删除列「${column.title || '未命名'}」？`))) {
    return { proceed: false };
  }
  if (cardCount === 0) {
    return { proceed: true, cardAction: 'move' };
  }
  const moveCards = await showConfirm(
    `该列中有 ${cardCount} 张卡片。\n移动到默认列「${defaultCol?.title || '默认'}」？\n\n确定 = 移动卡片\n取消 = 删除这些卡片`,
    { title: '列中的卡片', confirmText: '移动到默认列', cancelText: '删除卡片' },
  );
  if (moveCards) {
    return { proceed: true, cardAction: 'move' };
  }
  if (!(await showConfirm(
    `确定删除该列及其中 ${cardCount} 张卡片？此操作不可恢复。`,
    { danger: true, confirmText: '删除卡片' },
  ))) {
    return { proceed: false };
  }
  return { proceed: true, cardAction: 'delete_cards' };
}

async function renameBoardColumn(columnId) {
  const board = getActiveBoard();
  if (!board) return;
  const col = (board.columns || []).find((c) => c.id === columnId);
  if (!col) return;
  const newTitle = await showPrompt('列名', col.title || '', {
    title: '修改列名',
    inputLabel: '列名',
    required: true,
  });
  if (newTitle === null) return;
  const trimmed = newTitle.trim();
  if (!trimmed) return;

  boardsKanbanDirty = true;
  try {
    const cols = (board.columns || []).map((c) => (
      c.id === columnId ? { ...c, title: trimmed } : c
    ));
    await persistBoardColumns(buildColumnsPayload({ ...board, columns: cols }));
    renderKanban();
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(e.message || '修改列名失败');
  } finally {
    boardsKanbanDirty = false;
  }
}

function registerBoardColumnContextMenu() {
  if (typeof registerAppContextHandler !== 'function') return;
  registerAppContextHandler((e) => {
    const header = e.target.closest('.board-column-header');
    if (!header || !header.closest('#boards-kanban')) return null;
    const columnId = header.dataset.columnId;
    if (!columnId) return null;
    const board = getActiveBoard();
    const isDefault = board && isDefaultBoardColumn(board, columnId);
    const items = [{ id: 'rename', label: '修改列名' }];
    if (!isDefault) {
      items.push({ id: 'delete', label: '删除列', danger: true });
    }
    return {
      items,
      state: { columnId },
      onAction: (action, state) => {
        if (action === 'rename') renameBoardColumn(state.columnId);
        if (action === 'delete') deleteBoardColumnInline(state.columnId);
      },
    };
  }, 40);
}

function newBoardColumnId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `col-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function buildColumnsPayload(board) {
  return sortedBoardColumns(board).map((col, idx) => ({
    id: col.id,
    title: col.title || '',
    order: idx,
    is_default: isDefaultBoardColumn(board, col.id),
  }));
}

async function persistBoardColumns(columns, options = {}) {
  const board = getActiveBoard();
  if (!board) return null;
  const body = {
    columns,
    expected_revision: boardsRevision,
  };
  if (options.removedColumnActions?.length) {
    body.removed_column_actions = options.removedColumnActions;
  }
  const updated = await api(`/boards/${board.id}/columns${boardsProjectQuery()}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (updated.revision != null) setBoardsRevision(updated.revision);
  const idx = boards.findIndex((b) => b.id === board.id);
  if (idx >= 0) {
    boards[idx] = {
      ...boards[idx],
      columns: updated.columns || [],
      cards: updated.cards || boards[idx].cards,
      updated_at: updated.updated_at,
    };
  }
  return updated;
}

async function persistCardReorder(items) {
  const board = getActiveBoard();
  if (!board || !items.length) return null;
  const updated = await api(`/boards/${board.id}/card-reorder${boardsProjectQuery()}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, expected_revision: boardsRevision }),
  });
  if (updated.revision != null) setBoardsRevision(updated.revision);
  const idx = boards.findIndex((b) => b.id === board.id);
  if (idx >= 0) {
    boards[idx] = {
      ...boards[idx],
      columns: updated.columns || boards[idx].columns,
      cards: updated.cards || boards[idx].cards,
      updated_at: updated.updated_at,
    };
  }
  return updated;
}

function applyCardDrop(draggedId, targetColumnId, beforeCardId) {
  const board = getActiveBoard();
  if (!board) return [];
  const cards = board.cards || [];
  const dragged = cards.find((c) => String(c.id) === String(draggedId));
  if (!dragged) return [];

  const sourceColumnId = dragged.column_id;
  dragged.column_id = targetColumnId;
  const columnIds = sourceColumnId === targetColumnId
    ? [targetColumnId]
    : [sourceColumnId, targetColumnId];

  const items = [];
  for (const colId of columnIds) {
    let colCards = cards.filter((c) => c.column_id === colId);
    if (colId === targetColumnId) {
      colCards = colCards.filter((c) => String(c.id) !== String(draggedId));
      let insertIdx = colCards.length;
      if (beforeCardId) {
        const idx = colCards.findIndex((c) => String(c.id) === String(beforeCardId));
        if (idx >= 0) insertIdx = idx;
      }
      colCards.splice(insertIdx, 0, dragged);
    } else {
      colCards = colCards.filter((c) => String(c.id) !== String(draggedId));
    }
    colCards.sort(cardSortCompare);
    colCards.forEach((c, i) => {
      c.order = (i + 1) * 1000;
      items.push({ id: c.id, column_id: colId, order: c.order });
    });
  }
  return items;
}

function reorderBoardColumns(fromColumnId, toColumnId) {
  const board = getActiveBoard();
  if (!board || fromColumnId === toColumnId) return null;
  if (isDefaultBoardColumn(board, fromColumnId)) return null;

  const cols = sortedBoardColumns(board);
  const fromIdx = cols.findIndex((c) => c.id === fromColumnId);
  if (fromIdx < 0) return null;
  if (toColumnId !== '__end__' && !cols.some((c) => c.id === toColumnId)) return null;

  const [moved] = cols.splice(fromIdx, 1);
  let insertIdx;
  if (toColumnId === '__end__') {
    insertIdx = cols.length;
  } else if (isDefaultBoardColumn(board, toColumnId)) {
    insertIdx = 1;
  } else {
    insertIdx = cols.findIndex((c) => c.id === toColumnId);
    if (insertIdx < 0) return null;
  }
  cols.splice(insertIdx, 0, moved);
  cols.forEach((col, i) => { col.order = i; });
  board.columns = cols;
  return buildColumnsPayload(board);
}

function clearBoardDropIndicators() {
  document.querySelectorAll('.board-card-drop-indicator').forEach((el) => el.remove());
  document.querySelectorAll('.board-column-drop-indicator').forEach((el) => el.remove());
  document.querySelectorAll('.board-column-cards.drag-over').forEach((el) => {
    el.classList.remove('drag-over');
  });
  boardCardDropTarget = null;
  boardColumnDropTarget = null;
}

function getColumnDropTarget(root, clientX, draggedColumnId) {
  if (!root) return null;
  const columns = [...root.querySelectorAll('.board-column')];
  if (!columns.length) return null;

  for (let i = 0; i < columns.length; i++) {
    const colEl = columns[i];
    const columnId = colEl.dataset.columnId;
    if (!columnId || columnId === draggedColumnId) continue;

    const rect = colEl.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right) continue;

    const mid = rect.left + rect.width / 2;
    if (clientX < mid) return columnId;

    for (let j = i + 1; j < columns.length; j++) {
      const nextId = columns[j].dataset.columnId;
      if (nextId && nextId !== draggedColumnId) return nextId;
    }
    return '__end__';
  }

  for (const colEl of columns) {
    const columnId = colEl.dataset.columnId;
    if (!columnId || columnId === draggedColumnId) continue;
    const rect = colEl.getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) return columnId;
  }

  return '__end__';
}

function positionColumnDropIndicator(line, root, insertBeforeColumnId) {
  const rootRect = root.getBoundingClientRect();
  const xOffset = root.scrollLeft - rootRect.left;

  if (insertBeforeColumnId === '__end__') {
    const columns = root.querySelectorAll('.board-column');
    const last = columns[columns.length - 1];
    if (!last) return;
    const rect = last.getBoundingClientRect();
    line.style.left = `${rect.right + xOffset + 4}px`;
    return;
  }

  const board = getActiveBoard();
  const targetEl = root.querySelector(`.board-column[data-column-id="${CSS.escape(insertBeforeColumnId)}"]`);
  if (!targetEl) return;

  const rect = targetEl.getBoundingClientRect();
  if (board && isDefaultBoardColumn(board, insertBeforeColumnId)) {
    line.style.left = `${rect.right + xOffset + 4}px`;
    return;
  }
  line.style.left = `${rect.left + xOffset - 2}px`;
}

function showColumnDropIndicator(insertBeforeColumnId) {
  const root = document.getElementById('boards-kanban');
  if (!root || !insertBeforeColumnId || insertBeforeColumnId === boardColumnDragId) {
    document.querySelectorAll('.board-column-drop-indicator').forEach((el) => el.remove());
    boardColumnDropTarget = null;
    return;
  }

  if (boardColumnDropTarget === insertBeforeColumnId && root.querySelector('.board-column-drop-indicator')) {
    return;
  }

  document.querySelectorAll('.board-column-drop-indicator').forEach((el) => el.remove());
  boardColumnDropTarget = insertBeforeColumnId;

  const line = document.createElement('div');
  line.className = 'board-column-drop-indicator';
  line.setAttribute('aria-hidden', 'true');
  positionColumnDropIndicator(line, root, insertBeforeColumnId);
  root.appendChild(line);
}

function showCardDropIndicator(container, beforeCardId) {
  clearBoardDropIndicators();
  container.classList.add('drag-over');
  boardCardDropTarget = {
    columnId: container.dataset.columnId,
    beforeCardId: beforeCardId || null,
  };
  const indicator = document.createElement('div');
  indicator.className = 'board-card-drop-indicator';
  if (beforeCardId) {
    const beforeEl = container.querySelector(`.board-card[data-id="${CSS.escape(beforeCardId)}"]`);
    if (beforeEl) {
      container.insertBefore(indicator, beforeEl);
      return;
    }
  }
  container.appendChild(indicator);
}

function getCardDropTarget(container, clientY) {
  const cards = [...container.querySelectorAll('.board-card:not(.dragging)')];
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    const mid = rect.top + rect.height / 2;
    if (clientY < mid) {
      return { beforeCardId: card.dataset.id };
    }
  }
  return { beforeCardId: null };
}

function selectBoardCard(cardId) {
  selectedBoardCardId = cardId || null;
  document.querySelectorAll('.board-card.selected').forEach((el) => {
    el.classList.remove('selected');
  });
  if (cardId) {
    document.querySelector(`.board-card[data-id="${CSS.escape(String(cardId))}"]`)?.classList.add('selected');
  }
  renderBoardDetailPanel();
}

function renderBoardDetailPanel() {
  const emptyEl = document.getElementById('board-detail-empty');
  const bodyEl = document.getElementById('board-detail-body');
  const titleEl = document.getElementById('board-detail-title');
  const fieldsEl = document.getElementById('board-detail-fields');
  const board = getActiveBoard();
  const card = selectedBoardCardId ? getBoardCardById(selectedBoardCardId) : null;

  if (!emptyEl || !bodyEl || !fieldsEl) return;

  if (!card || !board) {
    emptyEl.classList.remove('hidden');
    bodyEl.classList.add('hidden');
    return;
  }

  emptyEl.classList.add('hidden');
  bodyEl.classList.remove('hidden');
  if (titleEl) titleEl.textContent = card.title || formatCardIdDisplay(card.id);
  fieldsEl.innerHTML = [
    ['ID', formatCardIdDisplay(card.id)],
    ['阶段', getStageTitle(board, card.column_id)],
    ['优先级', String(normalizeBoardPriority(card.priority))],
    ['执行人', card.assignee || '—'],
    ['最后更新人', card.updated_by || '—'],
    ['创建时间', formatBoardDateTime(card.created_at) || '—'],
    ['最后更新时间', formatBoardDateTime(card.updated_at) || '—'],
    ['截至时间', card.due_at ? formatBoardDateTime(card.due_at) : '—'],
    ['详情', card.details || '—'],
  ].map(([label, value]) => {
    const isDetails = label === '详情';
    return `<dt>${escapeHtml(label)}</dt><dd${isDetails ? ' class="board-detail-details"' : ''}>${escapeHtml(value)}</dd>`;
  }).join('');
}

async function deleteBoardColumnInline(columnId) {
  const board = getActiveBoard();
  if (!board) return;
  const col = (board.columns || []).find((c) => c.id === columnId);
  if (!col) return;

  const confirmed = await confirmRemoveBoardColumn(board, col);
  if (!confirmed.proceed) return;

  const cols = sortedBoardColumns(board).filter((c) => c.id !== columnId);

  boardsKanbanDirty = true;
  try {
    const nextColumns = buildColumnsPayload({ ...board, columns: cols });
    await persistBoardColumns(nextColumns, {
      removedColumnActions: [{ column_id: columnId, card_action: confirmed.cardAction }],
    });
    renderKanban();
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(e.message || '删除列失败');
    await loadBoardsData();
    renderBoardTabs();
    renderKanban();
  } finally {
    boardsKanbanDirty = false;
  }
}

async function addBoardColumnInline() {
  const board = getActiveBoard();
  if (!board) return;
  if (!canAddBoardColumn(board)) return;
  const cols = [...(board.columns || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  cols.push({ id: newBoardColumnId(), title: '新列', order: cols.length });

  boardsKanbanDirty = true;
  try {
    await persistBoardColumns(buildColumnsPayload({ ...board, columns: cols }));
    renderKanban();
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(e.message || '添加列失败');
  } finally {
    boardsKanbanDirty = false;
  }
}

async function saveBoardColumnOrder(fromColumnId, toColumnId) {
  const board = getActiveBoard();
  if (!board) return;
  if (isDefaultBoardColumn(board, fromColumnId)) return;
  const payload = reorderBoardColumns(fromColumnId, toColumnId);
  if (!payload) return;
  boardsKanbanDirty = true;
  try {
    await persistBoardColumns(payload);
    renderKanban();
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(e.message || '列排序失败');
    await loadBoardsData();
    renderBoardTabs();
    renderKanban();
  } finally {
    boardsKanbanDirty = false;
  }
}

async function saveBoardCardDrop(draggedId, targetColumnId, beforeCardId) {
  const items = applyCardDrop(draggedId, targetColumnId, beforeCardId);
  if (!items.length) return;
  boardsKanbanDirty = true;
  try {
    await persistCardReorder(items);
    renderKanban();
    if (selectedBoardCardId && String(selectedBoardCardId) === String(draggedId)) {
      selectBoardCard(draggedId);
    }
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(e.message || '移动卡片失败');
    await loadBoardsData();
    renderBoardTabs();
    renderKanban();
  } finally {
    boardsKanbanDirty = false;
  }
}

function bindKanbanInteractions() {
  const root = document.getElementById('boards-kanban');
  if (!root || root.dataset.bound) return;
  root.dataset.bound = '1';

  root.addEventListener('click', (e) => {
    const addColBtn = e.target.closest('.board-add-column-btn');
    if (addColBtn) {
      addBoardColumnInline();
      return;
    }
    const addCardBtn = e.target.closest('.board-column-add');
    if (addCardBtn) {
      openNewBoardCard(addCardBtn.dataset.columnId);
      return;
    }
    const cardEl = e.target.closest('.board-card');
    if (cardEl && !suppressBoardCardClick) {
      selectBoardCard(cardEl.dataset.id);
    }
  });

  root.addEventListener('dragstart', (e) => {
    const header = e.target.closest('.board-column-header');
    if (header) {
      if (header.dataset.default === '1') {
        e.preventDefault();
        return;
      }
      boardColumnDragId = header.dataset.columnId || null;
      boardColumnDropTarget = null;
      header.classList.add('dragging');
      header.closest('.board-column')?.classList.add('column-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `column:${header.dataset.columnId}`);
      return;
    }
    boardColumnDragId = null;
    const card = e.target.closest('.board-card');
    if (card) {
      boardCardDropTarget = null;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `card:${card.dataset.id}`);
    }
  });

  root.addEventListener('dragend', (e) => {
    boardColumnDragId = null;
    const header = e.target.closest('.board-column-header');
    if (header) {
      header.classList.remove('dragging');
      header.closest('.board-column')?.classList.remove('column-dragging');
    }
    const card = e.target.closest('.board-card');
    if (card) {
      card.classList.remove('dragging');
      suppressBoardCardClick = true;
      setTimeout(() => { suppressBoardCardClick = false; }, 0);
    }
    clearBoardDropIndicators();
  });

  root.addEventListener('dragover', (e) => {
    const data = e.dataTransfer.types.includes('text/plain');
    if (!data) return;

    const header = e.target.closest('.board-column-header');
    const container = e.target.closest('.board-column-cards');

    if (boardColumnDragId) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (e.target.closest('.board-add-column-btn')) {
        showColumnDropIndicator('__end__');
        return;
      }
      const targetId = getColumnDropTarget(root, e.clientX, boardColumnDragId);
      showColumnDropIndicator(targetId);
      return;
    }

    if (container) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const { beforeCardId } = getCardDropTarget(container, e.clientY);
      showCardDropIndicator(container, beforeCardId);
    }
  });

  root.addEventListener('dragleave', (e) => {
    if (boardColumnDragId && !root.contains(e.relatedTarget)) {
      document.querySelectorAll('.board-column-drop-indicator').forEach((el) => el.remove());
      boardColumnDropTarget = null;
      return;
    }
    const container = e.target.closest('.board-column-cards');
    if (container && !container.contains(e.relatedTarget)) {
      container.classList.remove('drag-over');
    }
  });

  root.addEventListener('drop', async (e) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('text/plain') || '';
    if (raw.startsWith('column:')) {
      const fromId = raw.slice(7);
      const toId = boardColumnDropTarget
        || e.target.closest('.board-column-header')?.dataset.columnId
        || e.target.closest('.board-column-cards')?.dataset.columnId
        || e.target.closest('.board-column')?.dataset.columnId;
      clearBoardDropIndicators();
      if (fromId && toId && fromId !== toId && toId !== boardColumnDragId) {
        await saveBoardColumnOrder(fromId, toId);
      }
      return;
    }
    if (raw.startsWith('card:')) {
      const draggedId = raw.slice(5);
      const target = boardCardDropTarget;
      clearBoardDropIndicators();
      if (draggedId && target?.columnId) {
        await saveBoardCardDrop(draggedId, target.columnId, target.beforeCardId);
      }
    }
  });
}

function renderKanban() {
  const root = document.getElementById('boards-kanban');
  if (!root) return;
  const board = getActiveBoard();
  if (!board) {
    root.innerHTML = '';
    renderBoardDetailPanel();
    return;
  }

  ensureCardOrders(board);
  const columns = [...(board.columns || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  const cards = board.cards || [];

  const columnsHtml = columns.map((col) => {
    const colCards = cards
      .filter((c) => c.column_id === col.id)
      .sort(cardSortCompare);
    const cardsHtml = colCards.map((card) => {
      const selected = selectedBoardCardId != null && String(card.id) === String(selectedBoardCardId);
      return `
      <div class="board-card ${boardPriorityClass(card.priority)}${selected ? ' selected' : ''}" data-id="${escapeHtml(card.id)}" draggable="true">
        ${renderBoardCardFace(card)}
      </div>
    `;
    }).join('');

    const isDefaultCol = isDefaultBoardColumn(board, col.id);

    return `
      <div class="board-column" data-column-id="${escapeHtml(col.id)}">
        <div class="board-column-header${isDefaultCol ? ' board-column-header-default' : ''}" draggable="${isDefaultCol ? 'false' : 'true'}" data-column-id="${escapeHtml(col.id)}" data-default="${isDefaultCol ? '1' : '0'}">
          <span class="board-column-title">${escapeHtml(col.title || '列')}</span>
        </div>
        <button type="button" class="board-column-add" data-column-id="${escapeHtml(col.id)}" title="在此列添加卡片" draggable="false">+</button>
        <div class="board-column-cards" data-column-id="${escapeHtml(col.id)}">${cardsHtml}</div>
      </div>
    `;
  }).join('');

  const addColumnBtnHtml = canAddBoardColumn(board)
    ? '<button type="button" class="board-add-column-btn" title="添加列" aria-label="添加列" draggable="false">+</button>'
    : '';
  root.innerHTML = `${columnsHtml}${addColumnBtnHtml}`;
  bindKanbanInteractions();

  if (selectedBoardCardId && !getBoardCardById(selectedBoardCardId)) {
    selectedBoardCardId = null;
  }
  renderBoardDetailPanel();
}

async function switchBoard(id) {
  if (id === activeBoardId) return;
  activeBoardId = id;
  selectedBoardCardId = null;
  saveActiveBoardId();
  renderBoardTabs();
  renderKanban();
}

async function addBoard() {
  const projectId = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  if (!projectId) {
    await showAlert('请先选择项目');
    return;
  }

  try {
    const board = await api('/boards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '新看板',
        project_id: projectId,
        expected_revision: boardsRevision,
      }),
    });
    if (board.revision != null) setBoardsRevision(board.revision);
    boards.push({
      id: board.id,
      title: board.title,
      columns: board.columns || [],
      cards: board.cards || [],
      created_at: board.created_at,
      updated_at: board.updated_at,
    });
    activeBoardId = board.id;
    saveActiveBoardId();
    renderBoardTabs();
    renderKanban();
    promptRenameBoard(board.id);
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(`新建失败: ${e.message}`);
  }
}

async function promptRenameBoard(boardId) {
  const board = boards.find((b) => b.id === boardId);
  if (!board) return;
  const name = await showPrompt('', board.title || '', {
    title: '重命名看板',
    message: '请输入看板名称',
    placeholder: '看板名称',
    required: true,
  });
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed) return;

  try {
    const updated = await api(`/boards/${boardId}${boardsProjectQuery()}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: trimmed, expected_revision: boardsRevision }),
    });
    if (updated.revision != null) setBoardsRevision(updated.revision);
    board.title = updated.title;
    renderBoardTabs();
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(`重命名失败: ${e.message}`);
  }
}

function openBoardDeleteModal(boardId) {
  const board = boards.find((b) => b.id === boardId);
  if (!board) return;
  pendingDeleteBoardId = boardId;
  const hint = document.getElementById('board-delete-hint');
  if (hint) {
    hint.textContent = `将永久删除看板「${board.title || '未命名'}」及其全部卡片，无法恢复。`;
  }
  const pwd = document.getElementById('board-delete-password');
  const err = document.getElementById('board-delete-error');
  if (pwd) pwd.value = '';
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
  document.getElementById('board-delete-modal')?.classList.remove('hidden');
  pwd?.focus();
}

function closeBoardDeleteModal() {
  pendingDeleteBoardId = null;
  document.getElementById('board-delete-modal')?.classList.add('hidden');
}

async function confirmDeleteBoard() {
  if (!pendingDeleteBoardId) return;
  const password = document.getElementById('board-delete-password')?.value ?? '';
  const errEl = document.getElementById('board-delete-error');

  try {
    const result = await api(`/boards/${pendingDeleteBoardId}${boardsProjectQuery()}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, expected_revision: boardsRevision }),
    });
    if (result.revision != null) setBoardsRevision(result.revision);
    boards = boards.filter((b) => b.id !== pendingDeleteBoardId);
    if (activeBoardId === pendingDeleteBoardId) {
      activeBoardId = boards[0]?.id || null;
      if (activeBoardId) saveActiveBoardId();
    }
    closeBoardDeleteModal();
    renderBoardTabs();
    renderKanban();
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    if (errEl) {
      errEl.textContent = e.message || '删除失败';
      errEl.classList.remove('hidden');
    }
  }
}

function openBoardColumnsModal() {
  const board = getActiveBoard();
  if (!board) return;
  boardModalDirty = true;
  pendingColumnRemovals = [];
  renderBoardColumnsEditList(board.columns || []);
  const err = document.getElementById('board-columns-error');
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
  document.getElementById('board-columns-modal')?.classList.remove('hidden');
}

function closeBoardColumnsModal() {
  boardModalDirty = false;
  pendingColumnRemovals = [];
  document.getElementById('board-columns-modal')?.classList.add('hidden');
}

function renderBoardColumnsEditList(columns) {
  const list = document.getElementById('board-columns-list');
  if (!list) return;
  const board = getActiveBoard();
  const sorted = sortedBoardColumns({ columns });
  list.innerHTML = sorted.map((col, idx) => {
    const isDefault = board ? isDefaultBoardColumn(board, col.id) : idx === 0;
    const removeBtn = isDefault
      ? '<span class="board-column-edit-protected" title="默认列不可删除">—</span>'
      : '<button type="button" class="btn btn-sm btn-del board-column-remove" title="删除列">×</button>';
    return `
    <div class="board-column-edit-row" data-col-id="${escapeHtml(col.id || '')}" data-default="${isDefault ? '1' : '0'}">
      <span class="board-column-edit-order">${idx + 1}</span>
      <input type="text" class="input board-column-edit-title" value="${escapeHtml(col.title || '')}" maxlength="40">
      ${removeBtn}
    </div>
  `;
  }).join('');

  list.querySelectorAll('.board-column-remove').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.board-column-edit-row');
      if (!row || row.dataset.default === '1') return;
      const colId = row.dataset.colId;
      const col = (board?.columns || []).find((c) => c.id === colId);
      if (!col) {
        row.remove();
        renumberBoardColumnEditRows();
        updateBoardColumnAddControls();
        return;
      }
      const confirmed = await confirmRemoveBoardColumn(board, col);
      if (!confirmed.proceed) return;
      pendingColumnRemovals.push({
        column_id: colId,
        card_action: confirmed.cardAction,
      });
      row.remove();
      renumberBoardColumnEditRows();
      updateBoardColumnAddControls();
    });
  });

  updateBoardColumnAddControls(sorted.length);
}

function renumberBoardColumnEditRows() {
  document.querySelectorAll('#board-columns-list .board-column-edit-row').forEach((row, idx) => {
    const orderEl = row.querySelector('.board-column-edit-order');
    if (orderEl) orderEl.textContent = String(idx + 1);
  });
}

function addBoardColumnEditRow() {
  const list = document.getElementById('board-columns-list');
  if (!list) return;
  if (list.querySelectorAll('.board-column-edit-row').length >= MAX_BOARD_COLUMNS) return;
  const row = document.createElement('div');
  row.className = 'board-column-edit-row';
  row.dataset.colId = '';
  row.innerHTML = `
    <span class="board-column-edit-order"></span>
    <input type="text" class="input board-column-edit-title" value="新列" maxlength="40">
    <button type="button" class="btn btn-sm btn-del board-column-remove" title="删除列">×</button>
  `;
  row.querySelector('.board-column-remove')?.addEventListener('click', () => {
    row.remove();
    renumberBoardColumnEditRows();
    updateBoardColumnAddControls();
  });
  list.appendChild(row);
  renumberBoardColumnEditRows();
  updateBoardColumnAddControls(list.querySelectorAll('.board-column-edit-row').length);
}

async function saveBoardColumns() {
  const board = getActiveBoard();
  if (!board) return;
  const rows = [...document.querySelectorAll('#board-columns-list .board-column-edit-row')];
  if (!rows.length) {
    const err = document.getElementById('board-columns-error');
    if (err) {
      err.textContent = '至少保留一列';
      err.classList.remove('hidden');
    }
    return;
  }

  const columns = rows.map((row, idx) => ({
    id: row.dataset.colId || undefined,
    title: row.querySelector('.board-column-edit-title')?.value?.trim() || '',
    order: idx,
    is_default: row.dataset.default === '1',
  })).filter((c) => c.title);

  if (!columns.length) {
    const err = document.getElementById('board-columns-error');
    if (err) {
      err.textContent = '列名不能为空';
      err.classList.remove('hidden');
    }
    return;
  }

  if (columns.length > MAX_BOARD_COLUMNS) {
    const err = document.getElementById('board-columns-error');
    if (err) {
      err.textContent = `看板最多 ${MAX_BOARD_COLUMNS} 列`;
      err.classList.remove('hidden');
    }
    return;
  }

  if (!columns.some((c) => c.is_default)) {
    columns[0].is_default = true;
  }

  try {
    const updated = await persistBoardColumns(columns, {
      removedColumnActions: pendingColumnRemovals,
    });
    if (!updated) return;
    pendingColumnRemovals = [];
    if (updated.revision != null) setBoardsRevision(updated.revision);
    const idx = boards.findIndex((b) => b.id === board.id);
    if (idx >= 0) {
      boards[idx] = {
        ...boards[idx],
        columns: updated.columns || [],
        cards: updated.cards || boards[idx].cards,
        updated_at: updated.updated_at,
      };
    }
    closeBoardColumnsModal();
    renderKanban();
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    const err = document.getElementById('board-columns-error');
    if (err) {
      err.textContent = e.message || '保存失败';
      err.classList.remove('hidden');
    }
  }
}

function fillBoardCardStageOptions(board, selectedId) {
  const sel = document.getElementById('board-card-stage');
  if (!sel || !board) return;
  const columns = [...(board.columns || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  sel.innerHTML = columns.map((c) =>
    `<option value="${escapeHtml(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.title)}</option>`,
  ).join('');
}

async function loadBoardAssigneeUsers() {
  try {
    const data = await api('/users');
    return {
      users: data.users || [],
      activeUserId: data.active_user_id || getActiveUserId(),
    };
  } catch {
    return { users: [], activeUserId: getActiveUserId() };
  }
}

function resolveDefaultAssigneeName(users, activeUserId) {
  const uid = activeUserId || getActiveUserId();
  const current = (users || []).find((u) => u.id === uid);
  return current?.name || users?.[0]?.name || '';
}

function fillBoardCardAssigneeOptions(users, selectedName) {
  const sel = document.getElementById('board-card-assignee');
  if (!sel) return;
  const selected = (selectedName || '').trim();
  const knownNames = new Set((users || []).map((u) => u.name).filter(Boolean));
  const options = (users || []).map((u) => {
    const name = u.name || '';
    return `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`;
  });
  if (selected && !knownNames.has(selected)) {
    options.unshift(
      `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`,
    );
  }
  sel.innerHTML = options.join('');
}

function openNewBoardCard(columnId) {
  const board = getActiveBoard();
  if (!board) return;
  editingCardId = null;
  pendingNewCardNumber = allocateNextCardNumber(board);
  boardModalDirty = true;
  document.getElementById('board-card-modal-title').textContent = '新建卡片';
  document.getElementById('board-card-id').value = '';
  document.getElementById('board-card-id-display').value = formatCardIdDisplay(pendingNewCardNumber);
  document.getElementById('board-card-title').value = '';
  fillBoardCardStageOptions(board, columnId);
  setBoardCardPriority(BOARD_PRIORITY_DEFAULT);
  document.getElementById('board-card-due').value = '';
  document.getElementById('board-card-details').value = '';
  document.getElementById('board-card-delete-btn')?.classList.add('hidden');
  const err = document.getElementById('board-card-error');
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
  document.getElementById('board-card-modal')?.classList.remove('hidden');
  document.getElementById('board-card-title')?.focus();
  loadBoardAssigneeUsers().then(({ users, activeUserId }) => {
    fillBoardCardAssigneeOptions(users, resolveDefaultAssigneeName(users, activeUserId));
  });
}

function openBoardCardModal(cardId) {
  const board = getActiveBoard();
  if (!board) return;
  const card = (board.cards || []).find((c) => c.id === cardId);
  if (!card) return;

  editingCardId = cardId;
  boardModalDirty = true;
  document.getElementById('board-card-modal-title').textContent = '编辑卡片';
  document.getElementById('board-card-id').value = card.id;
  document.getElementById('board-card-id-display').value = formatCardIdDisplay(card.id);
  document.getElementById('board-card-title').value = card.title || '';
  fillBoardCardStageOptions(board, card.column_id);
  setBoardCardPriority(card.priority);
  document.getElementById('board-card-due').value = isoToDatetimeLocal(card.due_at);
  document.getElementById('board-card-details').value = card.details || '';
  document.getElementById('board-card-delete-btn')?.classList.remove('hidden');
  const err = document.getElementById('board-card-error');
  if (err) {
    err.textContent = '';
    err.classList.add('hidden');
  }
  document.getElementById('board-card-modal')?.classList.remove('hidden');
  loadBoardAssigneeUsers().then(({ users }) => {
    fillBoardCardAssigneeOptions(users, card.assignee || '');
  });
}

function closeBoardCardModal() {
  boardModalDirty = false;
  editingCardId = null;
  pendingNewCardNumber = null;
  document.getElementById('board-card-modal')?.classList.add('hidden');
}

async function saveBoardCard() {
  const board = getActiveBoard();
  if (!board) return;

  const title = document.getElementById('board-card-title')?.value?.trim() || '';
  const columnId = document.getElementById('board-card-stage')?.value || '';
  const priority = String(getBoardCardPriority());
  const assignee = document.getElementById('board-card-assignee')?.value?.trim() || '';
  const dueRaw = document.getElementById('board-card-due')?.value || '';
  const dueAt = datetimeLocalToIso(dueRaw);
  const details = document.getElementById('board-card-details')?.value || '';
  const errEl = document.getElementById('board-card-error');

  try {
    await syncBoardsRevision();

    const cardBody = {
      title,
      column_id: columnId,
      priority,
      assignee,
      details,
      due_at: dueAt,
      expected_revision: boardsRevision,
    };

    const submitCard = () => {
      if (editingCardId) {
        return api(`/boards/${board.id}/cards/${editingCardId}${boardsProjectQuery()}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...cardBody,
            clear_due_at: !dueRaw,
          }),
        });
      }
      return api(`/boards/${board.id}/cards${boardsProjectQuery()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cardBody),
      });
    };

    let result;
    try {
      result = await submitCard();
    } catch (e) {
      if (e?.code === 'stale_revision' && e?.detail?.current_revision != null) {
        setBoardsRevision(e.detail.current_revision);
        cardBody.expected_revision = boardsRevision;
        result = await submitCard();
      } else {
        throw e;
      }
    }

    if (result.revision != null) setBoardsRevision(result.revision);
    const cards = board.cards || [];
    const cardPayload = {
      id: result.id,
      title: result.title,
      column_id: result.column_id,
      priority: result.priority,
      assignee: result.assignee,
      details: result.details,
      due_at: result.due_at,
      order: result.order,
      created_at: result.created_at,
      updated_at: result.updated_at,
      updated_by: result.updated_by,
    };
    if (editingCardId) {
      const idx = cards.findIndex((c) => c.id === editingCardId);
      if (idx >= 0) cards[idx] = cardPayload;
      selectedBoardCardId = result.id;
    } else {
      cards.push(cardPayload);
      selectedBoardCardId = result.id;
    }
    board.cards = cards;
    closeBoardCardModal();
    renderKanban();
    setBoardSyncStatus('已保存', 'saved');
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    if (errEl) {
      errEl.textContent = e.message || '保存失败';
      errEl.classList.remove('hidden');
    }
  }
}

async function deleteBoardCard() {
  if (!editingCardId) return;
  const board = getActiveBoard();
  if (!board) return;
  if (!(await showConfirm('确定删除此卡片？', { danger: true }))) return;

  try {
    const result = await api(`/boards/${board.id}/cards/${editingCardId}${boardsProjectQuery(`expected_revision=${encodeURIComponent(boardsRevision)}`)}`, {
      method: 'DELETE',
    });
    if (result.revision != null) setBoardsRevision(result.revision);
    board.cards = (board.cards || []).filter((c) => c.id !== editingCardId);
    if (String(selectedBoardCardId) === String(editingCardId)) {
      selectedBoardCardId = null;
    }
    closeBoardCardModal();
    renderKanban();
  } catch (e) {
    if (await handleBoardsConflict(e)) return;
    await showAlert(`删除失败: ${e.message}`);
  }
}

if (typeof registerAppContextHandler === 'function') {
  registerAppContextHandler((e) => {
    const tab = e.target.closest('.board-tab');
    if (!tab || !tab.closest('#page-boards')) return null;
    const boardId = tab.dataset.id;
    return {
      items: [
        { id: 'rename', label: typeof t === 'function' ? t('ctx.renameBoard') : '重命名' },
        { id: 'delete', label: typeof t === 'function' ? t('ctx.deleteBoard') : '删除看板', danger: true },
      ],
      state: { boardId },
      onAction: (action, ctx) => {
        if (action === 'rename') promptRenameBoard(ctx.boardId);
        if (action === 'delete') openBoardDeleteModal(ctx.boardId);
      },
    };
  }, 61);
}

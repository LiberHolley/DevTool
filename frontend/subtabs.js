// --- 子布局 Tab 管理（页面顶部横向标签） ---

const SUBTAB_RUNTIME_TAB_KEYS = ['_manager'];

function serializeSubtabTab(tab) {
  if (!tab || typeof tab !== 'object') return tab;
  const out = { ...tab };
  for (const key of SUBTAB_RUNTIME_TAB_KEYS) delete out[key];
  return out;
}

function generateTabId() {
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

class SubTabManager {
  constructor(options) {
    this.hostEl = document.getElementById(options.hostId);
    if (!this.hostEl) throw new Error(`SubTab host not found: ${options.hostId}`);

    this.storageKey = options.storageKey;
    this.uiSubtabKey = options.uiSubtabKey || (options.storageKey || '').replace(/^devtools_/, '').replace(/_tabs$/, '');
    this.uiScope = options.uiScope || 'project';
    this.minTabs = options.minTabs != null ? options.minTabs : 1;
    this.emptyLabel = options.emptyLabel || '';
    this.emptyPanelMessage = options.emptyPanelMessage || '';
    this.tabs = [];
    this.activeId = null;

    this.onAddTab = options.onAddTab;
    this.onRestoreTab = options.onRestoreTab || options.onAddTab;
    this.onTabClose = options.onTabClose;
    this.getCloseMessage = options.getCloseMessage || function() {
      return typeof t === 'function' ? t('subtab.closeConfirm') : '确定关闭此标签页？';
    };
    this.renderPanelContent = options.renderPanelContent;
    this.onActivate = options.onActivate;

    this._tabStripScrollLeft = 0;
    this._scrollSaveTimer = null;

    this.hostEl.innerHTML = `
      <div class="subtab-shell">
        <div class="subtab-bar">
          <div class="subtab-list"></div>
          <button type="button" class="subtab-add" aria-label="新建标签">+</button>
        </div>
        <div class="subtab-panels"></div>
      </div>
    `;

    this.listEl = this.hostEl.querySelector('.subtab-list');
    this.panelsEl = this.hostEl.querySelector('.subtab-panels');
    this.hostEl.querySelector('.subtab-add').addEventListener('click', () => this.addTab());

    initTabListDragReorder(this.listEl, {
      itemSelector: '.subtab-item',
      getItemId: (el) => el.dataset.id,
      onReorder: (fromId, beforeId) => this.reorderTabs(fromId, beforeId),
    });

    this.listEl?.addEventListener('scroll', () => {
      clearTimeout(this._scrollSaveTimer);
      this._scrollSaveTimer = setTimeout(() => {
        this._tabStripScrollLeft = this.listEl?.scrollLeft || 0;
        this.saveToStorage();
      }, 200);
    }, { passive: true });

    if (typeof registerAppContextHandler === 'function') {
      registerAppContextHandler((e) => {
        const tab = e.target.closest('.subtab-item');
        if (!tab || !this.hostEl.contains(tab)) return null;
        const tabId = tab.dataset.id;
        return {
          items: [
            { id: 'close', label: typeof t === 'function' ? t('ctx.closeTab') : '关闭标签', danger: true },
          ],
          state: { tabId },
          onAction: (action, ctx) => {
            if (action === 'close') this.closeTab(ctx.tabId);
          },
        };
      }, 55);
    }
  }

  getPersistKey() {
    const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : 'global';
    const uid = typeof getActiveUserId === 'function' ? getActiveUserId() : '';
    const userPart = uid || 'anonymous';
    return `${this.storageKey}:${userPart}:${pid || 'global'}`;
  }

  loadFromStorage() {
    if (typeof uiGetSubtabState === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const data = uiGetSubtabState(this.uiScope, this.uiSubtabKey);
      if (data) {
        this.tabs = (data.tabs || []).map(serializeSubtabTab);
        this.activeId = data.activeId;
        this._tabStripScrollLeft = Number.isFinite(data.scrollLeft) ? data.scrollLeft : 0;
        return;
      }
    }
    try {
      const raw = localStorage.getItem(this.getPersistKey());
      if (!raw) return;
      const data = JSON.parse(raw);
      this.tabs = (data.tabs || []).map(serializeSubtabTab);
      this.activeId = data.activeId;
      this._tabStripScrollLeft = Number.isFinite(data.scrollLeft) ? data.scrollLeft : 0;
    } catch (e) {
      this.tabs = [];
      this.activeId = null;
      this._tabStripScrollLeft = 0;
    }
  }

  saveToStorage() {
    const payload = {
      tabs: this.tabs.map(serializeSubtabTab),
      activeId: this.activeId,
      scrollLeft: this.listEl?.scrollLeft || this._tabStripScrollLeft || 0,
    };
    if (typeof uiSetSubtabState === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetSubtabState(this.uiScope, this.uiSubtabKey, payload);
      return;
    }
    localStorage.setItem(this.getPersistKey(), JSON.stringify(payload));
  }

  async init(defaultTab) {
    this.loadFromStorage();
    if (this.tabs.length === 0) {
      if (defaultTab) {
        this.tabs = [defaultTab];
        this.activeId = defaultTab.id;
        this.saveToStorage();
      } else if (this.minTabs > 0) {
        const tab = await this.onRestoreTab();
        if (!tab) return;
        this.tabs = [tab];
        this.activeId = tab.id;
        this.saveToStorage();
      }
    }
    if (this.tabs.length && !this.tabs.some(t => t.id === this.activeId)) {
      this.activeId = this.tabs[0]?.id;
    }
    this.render();
  }

  async refreshForProject(defaultTab) {
    this.loadFromStorage();
    if (this.tabs.length === 0) {
      if (defaultTab) {
        this.tabs = [defaultTab];
        this.activeId = defaultTab.id;
        this.saveToStorage();
      } else if (this.minTabs > 0) {
        const tab = await this.onRestoreTab();
        if (!tab) return;
        this.tabs = [tab];
        this.activeId = tab.id;
        this.saveToStorage();
      }
    }
    if (this.tabs.length && !this.tabs.some(t => t.id === this.activeId)) {
      this.activeId = this.tabs[0]?.id;
    }
    this.render();
  }

  async addTab() {
    const tab = await this.onAddTab();
    if (!tab) return;
    this.tabs.push(tab);
    this.activeId = tab.id;
    this.saveToStorage();
    this.render();
    this.activate(tab.id);
  }

  async closeTab(id) {
    const tab = this.tabs.find(t => t.id === id);
    if (!tab) return;
    if (!(await showConfirm(this.getCloseMessage(tab)))) return;

    if (this.onTabClose) this.onTabClose(tab);
    const idx = this.tabs.findIndex(t => t.id === id);
    this.tabs.splice(idx, 1);

    if (this.tabs.length === 0) {
      if (this.minTabs > 0) {
        const newTab = await this.onRestoreTab();
        if (!newTab) return;
        this.tabs = [newTab];
        this.activeId = newTab.id;
      } else {
        this.activeId = null;
      }
    } else if (this.activeId === id) {
      this.activeId = this.tabs[Math.max(0, idx - 1)].id;
    }

    this.saveToStorage();
    this.render();
    if (this.onActivate) this.onActivate(this.getActiveTab());
  }

  activate(id) {
    this.activeId = id;
    this.saveToStorage();
    this.listEl.querySelectorAll('.subtab-item').forEach(el => {
      el.classList.toggle('active', el.dataset.id === id);
    });
    this.panelsEl.querySelectorAll('.subtab-panel').forEach(el => {
      el.classList.toggle('active', el.dataset.id === id);
    });
    if (this.onActivate) this.onActivate(this.getActiveTab());
  }

  updateTab(id, updates) {
    const tab = this.tabs.find(t => t.id === id);
    if (!tab) return;
    Object.assign(tab, updates);
    this.saveToStorage();
    const tabEl = this.listEl.querySelector(`[data-id="${id}"]`);
    if (tabEl && updates.title) {
      tabEl.querySelector('.subtab-title').textContent = updates.title;
    }
  }

  getActiveTab() {
    return this.tabs.find(t => t.id === this.activeId);
  }

  getTab(id) {
    return this.tabs.find(t => t.id === id);
  }

  reorderTabs(fromId, beforeId) {
    if (!fromId || fromId === beforeId) return;
    this.tabs = reorderById(this.tabs, fromId, beforeId, (t) => t.id);
    this.saveToStorage();
    this.render();
  }

  render() {
    if (this.tabs.length === 0) {
      this.listEl.innerHTML = this.emptyLabel
        ? `<span class="subtab-list-empty">${escapeHtml(this.emptyLabel)}</span>`
        : '';
      this.panelsEl.innerHTML = this.emptyPanelMessage
        ? `<div class="subtab-empty-panel"><p class="subtab-empty-message">${escapeHtml(this.emptyPanelMessage)}</p></div>`
        : '';
      return;
    }

    this.panelsEl.querySelectorAll('.subtab-empty-panel').forEach((el) => el.remove());

    this.listEl.innerHTML = this.tabs.map(tab => `
      <div class="subtab-item ${tab.id === this.activeId ? 'active' : ''}" data-id="${tab.id}" draggable="true">
        <span class="subtab-title">${escapeHtml(tab.title || '未命名')}</span>
      </div>
    `).join('');

    this.panelsEl.querySelectorAll('.subtab-panel').forEach(el => {
      if (!this.tabs.some(t => t.id === el.dataset.id)) el.remove();
    });

    for (const tab of this.tabs) {
      let panel = this.panelsEl.querySelector(`[data-id="${tab.id}"]`);
      if (!panel) {
        panel = document.createElement('div');
        panel.className = 'subtab-panel';
        panel.dataset.id = tab.id;
        this.panelsEl.appendChild(panel);
        this.renderPanelContent(tab, panel);
      }
      panel.classList.toggle('active', tab.id === this.activeId);
    }

    this.listEl.querySelectorAll('.subtab-item').forEach(el => {
      el.addEventListener('click', () => this.activate(el.dataset.id));
    });

    this.restoreTabStripScroll();
  }

  restoreTabStripScroll() {
    const left = this._tabStripScrollLeft || 0;
    if (!this.listEl || left <= 0) return;
    requestAnimationFrame(() => {
      if (this.listEl) this.listEl.scrollLeft = left;
    });
  }
}

window.SubTabManager = SubTabManager;
window.generateTabId = generateTabId;

function reorderById(list, fromId, beforeId, getId = (item) => item?.id) {
  if (!Array.isArray(list) || !fromId || fromId === beforeId) return list;
  const arr = [...list];
  const fromIdx = arr.findIndex((item) => getId(item) === fromId);
  if (fromIdx < 0) return list;
  const [moved] = arr.splice(fromIdx, 1);
  if (beforeId === '__end__') {
    arr.push(moved);
    return arr;
  }
  const toIdx = arr.findIndex((item) => getId(item) === beforeId);
  if (toIdx < 0) arr.push(moved);
  else arr.splice(toIdx, 0, moved);
  return arr;
}

function sortByStoredTabOrder(list, orderKey, getId = (item) => item?.id) {
  if (!Array.isArray(list) || !orderKey || typeof uiGetProjectScoped !== 'function') return list;
  const order = uiGetProjectScoped(orderKey);
  if (!Array.isArray(order) || !order.length) return list;
  const rank = new Map(order.map((id, idx) => [String(id), idx]));
  return [...list].sort((a, b) => {
    const ra = rank.has(String(getId(a))) ? rank.get(String(getId(a))) : 99999;
    const rb = rank.has(String(getId(b))) ? rank.get(String(getId(b))) : 99999;
    return ra - rb;
  });
}

function saveTabOrder(orderKey, list, getId = (item) => item?.id) {
  if (!orderKey || !Array.isArray(list) || typeof uiSetProjectScoped !== 'function') return;
  uiSetProjectScoped(orderKey, list.map((item) => getId(item)));
}

function sortByStoredGlobalTabOrder(list, orderKey, getId = (item) => item?.id) {
  if (!Array.isArray(list) || !orderKey || typeof uiGetGlobal !== 'function') return list;
  const order = uiGetGlobal(orderKey);
  if (!Array.isArray(order) || !order.length) return list;
  const rank = new Map(order.map((id, idx) => [String(id), idx]));
  return [...list].sort((a, b) => {
    const ra = rank.has(String(getId(a))) ? rank.get(String(getId(a))) : 99999;
    const rb = rank.has(String(getId(b))) ? rank.get(String(getId(b))) : 99999;
    return ra - rb;
  });
}

function saveGlobalTabOrder(orderKey, list, getId = (item) => item?.id) {
  if (!orderKey || !Array.isArray(list) || typeof uiSetGlobal !== 'function') return;
  uiSetGlobal(orderKey, list.map((item) => getId(item)));
}

/** Keep stored order, then move a newly created tab to the far right. */
function placeNewTabAtEnd(list, newId, orderKey, getId = (item) => item?.id, scope = 'project') {
  if (!Array.isArray(list) || !newId || !orderKey) return list;
  let ordered = list;
  if (scope === 'global') {
    if (typeof sortByStoredGlobalTabOrder === 'function') {
      ordered = sortByStoredGlobalTabOrder(list, orderKey, getId);
    }
  } else if (typeof sortByStoredTabOrder === 'function') {
    ordered = sortByStoredTabOrder(list, orderKey, getId);
  }
  const next = reorderById(ordered, newId, '__end__', getId);
  if (scope === 'global') saveGlobalTabOrder(orderKey, next, getId);
  else saveTabOrder(orderKey, next, getId);
  return next;
}

const tabStripScrollTimers = new WeakMap();

function readTabStripScroll(stateKey, scope = 'project') {
  if (!stateKey) return 0;
  let raw;
  if (scope === 'global' && typeof uiGetGlobal === 'function') {
    raw = uiGetGlobal(stateKey);
  } else if (typeof uiGetProjectScoped === 'function') {
    raw = uiGetProjectScoped(stateKey);
  }
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function writeTabStripScroll(stateKey, scrollLeft, scope = 'project') {
  if (!stateKey) return;
  const left = Math.max(0, Math.round(scrollLeft || 0));
  if (scope === 'global' && typeof uiSetGlobal === 'function') {
    uiSetGlobal(stateKey, left);
  } else if (typeof uiSetProjectScoped === 'function') {
    uiSetProjectScoped(stateKey, left);
  }
}

function bindTabStripScrollPersist(container, stateKey, scope = 'project') {
  if (!container || !stateKey || container.dataset.scrollPersistBound === '1') return;
  container.dataset.scrollPersistBound = '1';
  container._tabStripScrollKey = stateKey;
  container._tabStripScrollScope = scope;

  const onScroll = () => {
    let timer = tabStripScrollTimers.get(container);
    clearTimeout(timer);
    timer = setTimeout(() => {
      writeTabStripScroll(stateKey, container.scrollLeft, scope);
    }, 200);
    tabStripScrollTimers.set(container, timer);
  };
  container.addEventListener('scroll', onScroll, { passive: true });
  container._restoreTabStripScroll = () => {
    const left = readTabStripScroll(stateKey, scope);
    if (left > 0) container.scrollLeft = left;
  };
  container._restoreTabStripScroll();
}

function restoreTabStripScroll(container) {
  if (container?._restoreTabStripScroll) {
    requestAnimationFrame(() => container._restoreTabStripScroll());
  }
}

/**
 * Render entity tab strip items (boards, notes, gallery albums).
 * Tab bar shell uses .entity-tabs-bar / .entity-tabs-list / .entity-tab-add in HTML.
 */
function renderEntityTabs(container, items, options = {}) {
  if (!container) return;
  const {
    activeId,
    getId = (item) => item?.id,
    getLabel = (item) => item?.title || item?.name || '未命名',
    getTooltip,
    emptyLabel = '暂无项目',
    tabClass = 'entity-tab',
    nameClass = 'entity-tab-name',
    emptyClass = 'entity-tabs-empty',
    draggable = true,
  } = options;

  if (!items?.length) {
    container.innerHTML = `<span class="${emptyClass}">${escapeHtml(emptyLabel)}</span>`;
    return;
  }

  container.innerHTML = items.map((item) => {
    const id = getId(item);
    const idStr = String(id ?? '');
    const active = idStr && String(activeId) === idStr;
    const tooltip = getTooltip ? getTooltip(item) : '';
    const tipAttr = tooltip ? ` title="${escapeAttr(tooltip)}"` : '';
    return `
    <div class="${tabClass}${active ? ' active' : ''}" data-id="${escapeAttr(idStr)}"${draggable ? ' draggable="true"' : ''}${tipAttr}>
      <span class="${nameClass}">${escapeHtml(getLabel(item))}</span>
    </div>
  `;
  }).join('');

  if (options.scrollKey) {
    bindTabStripScrollPersist(container, options.scrollKey, options.scrollScope || 'project');
  } else {
    restoreTabStripScroll(container);
  }
}

function bindEntityTabClicks(container, options = {}) {
  const {
    tabSelector = '.entity-tab',
    onSwitch,
    onDblClick,
  } = options;
  if (!container || typeof onSwitch !== 'function') return;
  container.querySelectorAll(tabSelector).forEach((tab) => {
    tab.addEventListener('click', () => {
      const id = tab.dataset.id;
      if (id) onSwitch(id);
    });
    if (onDblClick) {
      tab.addEventListener('dblclick', () => {
        const id = tab.dataset.id;
        if (id) onDblClick(id);
      });
    }
  });
}

function getTabDropTarget(container, clientX, dragId, itemSelector, getItemId) {
  const items = [...container.querySelectorAll(itemSelector)].filter((el) => getItemId(el) !== dragId);
  if (!items.length) return null;

  for (let i = 0; i < items.length; i += 1) {
    const el = items[i];
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right) continue;
    const mid = rect.left + rect.width / 2;
    if (clientX < mid) return getItemId(el);
    for (let j = i + 1; j < items.length; j += 1) return getItemId(items[j]);
    return '__end__';
  }

  for (const el of items) {
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left + rect.width / 2) return getItemId(el);
  }
  return '__end__';
}

function positionTabDropIndicator(line, container, beforeId, itemSelector, getItemId) {
  const rootRect = container.getBoundingClientRect();
  const xOffset = container.scrollLeft - rootRect.left;

  if (beforeId === '__end__') {
    const items = container.querySelectorAll(itemSelector);
    const last = items[items.length - 1];
    if (!last) return;
    const rect = last.getBoundingClientRect();
    line.style.left = `${rect.right + xOffset + 3}px`;
    return;
  }

  let targetEl = null;
  for (const el of container.querySelectorAll(itemSelector)) {
    if (getItemId(el) === beforeId) {
      targetEl = el;
      break;
    }
  }
  if (!targetEl) return;
  const rect = targetEl.getBoundingClientRect();
  line.style.left = `${rect.left + xOffset - 2}px`;
}

function initTabListDragReorder(container, options = {}) {
  if (!container || container.dataset.tabDragBound === '1') return;
  container.dataset.tabDragBound = '1';
  if (!container.style.position) container.style.position = 'relative';

  const {
    itemSelector,
    getItemId = (el) => el.dataset.id || el.dataset.kbId || el.dataset.path,
    onReorder,
  } = options;
  if (!itemSelector || typeof onReorder !== 'function') return;

  let dragId = null;
  let dropBeforeId = null;

  const clearIndicator = () => {
    container.querySelectorAll('.tab-list-drop-indicator').forEach((el) => el.remove());
    dropBeforeId = null;
  };

  const showIndicator = (beforeId) => {
    if (!beforeId || beforeId === dragId) {
      clearIndicator();
      return;
    }
    if (dropBeforeId === beforeId && container.querySelector('.tab-list-drop-indicator')) return;
    container.querySelectorAll('.tab-list-drop-indicator').forEach((el) => el.remove());
    dropBeforeId = beforeId;
    const line = document.createElement('div');
    line.className = 'tab-list-drop-indicator';
    line.setAttribute('aria-hidden', 'true');
    positionTabDropIndicator(line, container, beforeId, itemSelector, getItemId);
    container.appendChild(line);
  };

  container.addEventListener('dragstart', (e) => {
    const item = e.target.closest(itemSelector);
    if (!item || !container.contains(item)) return;
    if (e.target.closest('button')) {
      e.preventDefault();
      return;
    }
    dragId = getItemId(item);
    dropBeforeId = null;
    item.classList.add('tab-item-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `tab:${dragId}`);
  });

  container.addEventListener('dragend', () => {
    dragId = null;
    container.querySelectorAll(`${itemSelector}.tab-item-dragging`).forEach((el) => {
      el.classList.remove('tab-item-dragging');
    });
    clearIndicator();
  });

  container.addEventListener('dragover', (e) => {
    if (!dragId || !e.dataTransfer.types.includes('text/plain')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const beforeId = getTabDropTarget(container, e.clientX, dragId, itemSelector, getItemId);
    showIndicator(beforeId);
  });

  container.addEventListener('dragleave', (e) => {
    if (!container.contains(e.relatedTarget)) clearIndicator();
  });

  container.addEventListener('drop', (e) => {
    const raw = e.dataTransfer.getData('text/plain') || '';
    if (!raw.startsWith('tab:')) return;
    e.preventDefault();
    const fromId = raw.slice(4);
    const toId = dropBeforeId
      || getTabDropTarget(container, e.clientX, fromId, itemSelector, getItemId);
    clearIndicator();
    dragId = null;
    if (fromId && toId && fromId !== toId) onReorder(fromId, toId);
  });
}

window.reorderById = reorderById;
window.placeNewTabAtEnd = placeNewTabAtEnd;
window.sortByStoredTabOrder = sortByStoredTabOrder;
window.saveTabOrder = saveTabOrder;
window.sortByStoredGlobalTabOrder = sortByStoredGlobalTabOrder;
window.saveGlobalTabOrder = saveGlobalTabOrder;
window.renderEntityTabs = renderEntityTabs;
window.bindEntityTabClicks = bindEntityTabClicks;
window.initTabListDragReorder = initTabListDragReorder;
window.getTabDropTarget = getTabDropTarget;
window.positionTabDropIndicator = positionTabDropIndicator;
window.bindTabStripScrollPersist = bindTabStripScrollPersist;
window.restoreTabStripScroll = restoreTabStripScroll;

// --- 子布局 Tab 管理（页面顶部横向标签） ---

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
        this.tabs = data.tabs || [];
        this.activeId = data.activeId;
        return;
      }
    }
    try {
      const raw = localStorage.getItem(this.getPersistKey());
      if (!raw) return;
      const data = JSON.parse(raw);
      this.tabs = data.tabs || [];
      this.activeId = data.activeId;
    } catch (e) {
      this.tabs = [];
      this.activeId = null;
    }
  }

  saveToStorage() {
    if (typeof uiSetSubtabState === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetSubtabState(this.uiScope, this.uiSubtabKey, {
        tabs: this.tabs,
        activeId: this.activeId,
      });
      return;
    }
    localStorage.setItem(this.getPersistKey(), JSON.stringify({
      tabs: this.tabs,
      activeId: this.activeId,
    }));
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
    if (!confirm(this.getCloseMessage(tab))) return;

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
      <div class="subtab-item ${tab.id === this.activeId ? 'active' : ''}" data-id="${tab.id}">
        <span class="subtab-title">${escapeHtml(tab.title || '未命名')}</span>
        <button type="button" class="subtab-close btn-icon btn-icon-sm" data-id="${tab.id}" aria-label="关闭" title="关闭">×</button>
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
      el.addEventListener('click', (e) => {
        if (e.target.closest('.subtab-close')) return;
        this.activate(el.dataset.id);
      });
    });

    this.listEl.querySelectorAll('.subtab-close').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeTab(btn.dataset.id);
      });
    });
  }
}

window.SubTabManager = SubTabManager;
window.generateTabId = generateTabId;

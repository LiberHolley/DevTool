// --- 此电脑（多 Tab + 磁盘浏览，复用文件页 UI） ---

let computerPageInitialized = false;

function createComputerTab() {
  const tab = {
    id: generateTabId(),
    browserKind: 'computer',
    path: THIS_PC_PATH,
    rootPath: THIS_PC_PATH,
    title: typeof t === 'function' ? t('computer.tabTitle', '此电脑') : '此电脑',
    viewMode: getFilesViewMode(),
    selectedPath: null,
  };
  initTabHistory(tab, THIS_PC_PATH);
  return tab;
}

function renderComputerPanel(tab, panelEl) {
  tab.browserKind = 'computer';
  tab._manager = computerTabManager;
  if (!tab.rootPath) tab.rootPath = THIS_PC_PATH;
  if (!tab.path) tab.path = THIS_PC_PATH;
  renderFilesPanel(tab, panelEl);
}

function initComputerPage() {
  if (!computerPageInitialized) {
    computerTabManager = new SubTabManager({
      hostId: 'computer-subtabs',
      storageKey: 'devtools_computer_tabs',
      uiSubtabKey: 'computer',
      uiScope: 'global',
      minTabs: 1,
      emptyLabel: '',
      emptyPanelMessage: '',
      getCloseMessage: (tab) => (
        typeof t === 'function'
          ? t('computer.closeTabConfirm', { title: tab.title })
          : `确定关闭「${tab.title}」？`
      ),
      onAddTab: async () => createComputerTab(),
      onRestoreTab: async () => createComputerTab(),
      renderPanelContent: renderComputerPanel,
    });
    computerPageInitialized = true;
  }
  void computerTabManager.refreshForProject();
}

window.initComputerPage = initComputerPage;

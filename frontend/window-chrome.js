// --- Desktop window chrome (WebView2 host only; mirrors Velis title bar) ---

(function () {
  const host = window.chrome && window.chrome.webview;

  const menuBtn = document.getElementById('desktop-main-menu-btn');
  const menuEl = document.getElementById('desktop-main-menu');
  const titleLeft = document.getElementById('desktop-title-left');

  function post(cmd) {
    if (!host) return;
    try {
      host.postMessage(JSON.stringify({ cmd }));
    } catch (err) {
      console.warn('[window-chrome]', err);
    }
  }

  function setMainMenuOpen(open) {
    if (!menuEl || !menuBtn) return;
    menuEl.classList.toggle('hidden', !open);
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function isMainMenuOpen() {
    return !!(menuEl && !menuEl.classList.contains('hidden'));
  }

  function runMenuAction(action) {
    setMainMenuOpen(false);
    switch (action) {
      case 'settings':
        if (typeof openSettingsModal === 'function') openSettingsModal();
        break;
      case 'help':
        if (typeof switchPage === 'function') switchPage('guide');
        break;
      case 'about':
        if (typeof openAboutModal === 'function') openAboutModal();
        break;
      case 'exit':
        post('close');
        break;
      default:
        break;
    }
  }

  function bindMainMenu() {
    if (!menuBtn || !menuEl) return;

    menuBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setMainMenuOpen(!isMainMenuOpen());
    });

    menuEl.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-menu-action]');
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      runMenuAction(btn.getAttribute('data-menu-action'));
    });

    document.addEventListener('mousedown', (event) => {
      if (!isMainMenuOpen()) return;
      if (titleLeft && titleLeft.contains(event.target)) return;
      setMainMenuOpen(false);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isMainMenuOpen()) {
        setMainMenuOpen(false);
      }
    });
  }

  bindMainMenu();

  if (!host) return;

  document.documentElement.classList.add('has-desktop-chrome');
  document.body.classList.add('has-desktop-chrome');

  const bar = document.getElementById('desktop-title-bar');
  if (!bar) return;
  bar.classList.remove('hidden');

  const pinBtn = document.getElementById('win-pin-btn');
  const minBtn = document.getElementById('win-min-btn');
  const maxBtn = document.getElementById('win-max-btn');
  const closeBtn = document.getElementById('win-close-btn');
  const dragEl = document.getElementById('desktop-title-drag');
  const maxIcon = document.getElementById('win-max-icon');
  const restoreIcon = document.getElementById('win-restore-icon');

  function setPinned(pinned) {
    if (!pinBtn) return;
    pinBtn.classList.toggle('is-pinned', !!pinned);
    const label = pinned
      ? (typeof t === 'function' ? t('window.unpin') : '取消置顶')
      : (typeof t === 'function' ? t('window.pin') : '窗口置顶');
    pinBtn.title = label;
    pinBtn.setAttribute('aria-label', label);
    pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
  }

  function setMaximized(maximized) {
    if (maxIcon) maxIcon.classList.toggle('hidden', !!maximized);
    if (restoreIcon) restoreIcon.classList.toggle('hidden', !maximized);
    if (!maxBtn) return;
    const label = maximized
      ? (typeof t === 'function' ? t('window.restore') : '还原')
      : (typeof t === 'function' ? t('window.maximize') : '最大化');
    maxBtn.title = label;
    maxBtn.setAttribute('aria-label', label);
  }

  function applyLabels() {
    if (minBtn) {
      const label = typeof t === 'function' ? t('window.minimize') : '最小化';
      minBtn.title = label;
      minBtn.setAttribute('aria-label', label);
    }
    if (closeBtn) {
      const label = typeof t === 'function' ? t('window.close') : '关闭';
      closeBtn.title = label;
      closeBtn.setAttribute('aria-label', label);
    }
    if (menuBtn) {
      const label = typeof t === 'function' ? t('menu.main') : '主菜单';
      menuBtn.title = label;
      menuBtn.setAttribute('aria-label', label);
    }
    setPinned(pinBtn?.classList.contains('is-pinned'));
    setMaximized(restoreIcon && !restoreIcon.classList.contains('hidden'));
  }

  pinBtn?.addEventListener('click', () => post('togglePin'));
  minBtn?.addEventListener('click', () => post('minimize'));
  maxBtn?.addEventListener('click', () => post('toggleMaximize'));
  closeBtn?.addEventListener('click', () => post('close'));

  dragEl?.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('.window-control-btn, .title-user-badge, .title-icon-btn, .desktop-title-brand, .desktop-main-menu')) return;
    post('drag');
  });

  dragEl?.addEventListener('dblclick', (event) => {
    if (event.target.closest('.window-control-btn, .title-user-badge, .title-icon-btn, .desktop-title-brand, .desktop-main-menu')) return;
    post('toggleMaximize');
  });

  host.addEventListener('message', (event) => {
    const data = event?.data;
    if (!data) return;
    if (data.type === 'windowState') {
      setMaximized(!!data.maximized);
      setPinned(!!data.pinned);
      return;
    }
    if (data.type === 'trayAction') {
      handleTrayAction(data);
    }
  });

  function handleTrayAction(data) {
    const action = String(data.action || 'show');
    switch (action) {
      case 'page':
        if (data.page && typeof switchPage === 'function') switchPage(data.page);
        break;
      case 'terminal':
        if (typeof openTerminalAt === 'function') openTerminalAt(data.cwd || '');
        else if (typeof switchPage === 'function') switchPage('terminal');
        break;
      case 'command':
        if (typeof runTerminalCommand === 'function' && data.command) {
          runTerminalCommand(data.command, data.cwd || '');
        } else if (typeof openTerminalAt === 'function') {
          openTerminalAt(data.cwd || '');
        }
        break;
      case 'systemLan':
        if (typeof openSystemLanModal === 'function') openSystemLanModal();
        else if (typeof switchPage === 'function') switchPage('apps');
        break;
      case 'systemEnv':
        if (typeof openSystemEnvModal === 'function') openSystemEnvModal();
        else if (typeof switchPage === 'function') switchPage('apps');
        break;
      case 'show':
      default:
        break;
    }
  }

  document.addEventListener('localechange', applyLabels);
  applyLabels();
  post('queryState');
})();

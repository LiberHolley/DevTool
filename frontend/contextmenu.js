// --- 全站自定义右键菜单（屏蔽浏览器默认菜单） ---

const appContextHandlers = [];
let appContextMenuEl = null;
let appContextAction = null;

const MIRROR_CLICK_SELECTOR = [
  'button:not([disabled])',
  '.nav-item',
  '.entity-tab',
  '.note-tab',
  '.board-tab',
  '.subtab-item',
  '.git-repo-tab',
  '.git-file-tab',
  '.cursor-editor-tab',
  '.terminal-cmd-list-item',
  '.knowledge-file-item',
  '.app-card',
  '.apps-installed-item',
  '.git-wd-row',
  '.git-commit-row',
  '.card',
  '[data-page]',
].join(',');

function registerAppContextHandler(fn, priority = 0) {
  appContextHandlers.push({ fn, priority });
  appContextHandlers.sort((a, b) => b.priority - a.priority);
}

function shouldAllowNativeContextMenu(target) {
  if (!target) return false;
  return Boolean(target.closest(
    'input:not([type=checkbox]):not([type=radio]), textarea, select, ' +
    '.monaco-editor, .monaco-scrollable-element, [contenteditable="true"]',
  ));
}

async function copyAppClipboard(text) {
  const value = (text || '').toString();
  if (!value) return false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      /* fall through to execCommand */
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

window.copyAppClipboard = copyAppClipboard;

function hideAppContextMenu() {
  if (appContextMenuEl) appContextMenuEl.classList.add('hidden');
  appContextAction = null;
}

function showAppContextMenu(x, y, items, onAction) {
  if (!appContextMenuEl) return;
  appContextAction = onAction;

  appContextMenuEl.innerHTML = items.map((item) => {
    if (item.id === '_sep') return '<div class="app-ctx-sep"></div>';
    const disabled = item.disabled ? ' disabled' : '';
    const danger = item.danger ? ' danger' : '';
    return `<button type="button" class="app-ctx-item${danger}" data-action="${escapeAttr(item.id)}"${disabled}>${escapeHtml(item.label)}</button>`;
  }).join('');

  appContextMenuEl.classList.remove('hidden');
  appContextMenuEl.style.visibility = 'hidden';
  const mw = appContextMenuEl.offsetWidth;
  const mh = appContextMenuEl.offsetHeight;
  appContextMenuEl.style.left = `${Math.min(x, window.innerWidth - mw - 8)}px`;
  appContextMenuEl.style.top = `${Math.min(y, window.innerHeight - mh - 8)}px`;
  appContextMenuEl.style.visibility = '';
}

function mirrorPrimaryClick(target) {
  const el = target.closest(MIRROR_CLICK_SELECTOR);
  if (!el || el.disabled) return;
  el.click();
}

function onDocumentContextMenu(e) {
  if (shouldAllowNativeContextMenu(e.target)) return;
  if (e.target.closest('#app-context-menu, #files-context-menu')) return;

  e.preventDefault();

  for (const { fn } of appContextHandlers) {
    try {
      const result = fn(e);
      if (!result) continue;
      if (result.mirror) {
        mirrorPrimaryClick(e.target);
        return;
      }
      if (result.items?.length) {
        showAppContextMenu(e.clientX, e.clientY, result.items, (action) => {
          hideAppContextMenu();
          if (result.onAction) result.onAction(action, result.state);
        });
        return;
      }
      return;
    } catch (err) {
      console.error('context menu handler error:', err);
    }
  }

  mirrorPrimaryClick(e.target);
}

function initAppContextMenu() {
  if (appContextMenuEl) return;

  appContextMenuEl = document.createElement('div');
  appContextMenuEl.id = 'app-context-menu';
  appContextMenuEl.className = 'app-context-menu hidden';
  appContextMenuEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.disabled || !appContextAction) return;
    appContextAction(btn.dataset.action);
  });
  document.body.appendChild(appContextMenuEl);

  document.addEventListener('contextmenu', onDocumentContextMenu, true);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#app-context-menu')) hideAppContextMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideAppContextMenu();
  });

  registerBuiltinContextHandlers();
}

function registerBuiltinContextHandlers() {
  registerAppContextHandler((e) => {
    const bubble = e.target.closest('.chatgpt-bubble, .cursor-chat-bubble');
    if (!bubble) return null;
    const text = bubble.textContent || '';
    if (!text.trim()) return null;
    return {
      items: [
        { id: 'copy', label: t('ctx.copy') },
      ],
      onAction: (action) => {
        if (action === 'copy') copyAppClipboard(text);
      },
    };
  }, 30);

  registerAppContextHandler((e) => {
    const out = e.target.closest('.terminal-output, .terminal-block');
    if (!out || !out.closest('#page-terminal')) return null;
    const text = out.innerText || '';
    if (!text.trim()) return null;
    return {
      items: [
        { id: 'copy', label: t('ctx.copyOutput') },
      ],
      onAction: (action) => {
        if (action === 'copy') copyAppClipboard(text);
      },
    };
  }, 25);

  registerAppContextHandler((e) => {
    const nav = e.target.closest('.nav-item[data-page], #sidebar-logo-btn');
    if (!nav) return null;
    return { mirror: true };
  }, 5);

  registerAppContextHandler((e) => {
    if (!e.target.closest('#app-layout, .user-gate-panel')) return null;
    if (e.target.closest('button, a, .nav-item, .card, .file-item, .note-tab')) return null;
    return {
      items: [
        { id: 'refresh', label: t('ctx.refresh') },
      ],
      onAction: (action) => {
        if (action === 'refresh') location.reload();
      },
    };
  }, 1);
}

initAppContextMenu();

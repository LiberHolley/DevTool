// --- 终端（VS Code / Cursor 风格：xterm + WebSocket PTY） ---

const TERMINAL_CLIENTS = new Map();
const XTERM_SCRIPT_BASE = 'vendor/xterm';

let xtermAssetsPromise = null;

function isXtermReady() {
  return Boolean(getTerminalConstructor());
}

function loadScriptIsolated(src, scriptId) {
  return new Promise((resolve, reject) => {
    const prevDefine = window.define;
    const prevModule = window.module;
    const prevExports = window.exports;

    const cleanup = () => {
      window.define = prevDefine;
      window.module = prevModule;
      window.exports = prevExports;
    };

    const existing = document.getElementById(scriptId);
    if (existing) existing.remove();

    const el = document.createElement('script');
    el.id = scriptId;
    el.src = src;
    el.onload = () => {
      cleanup();
      resolve();
    };
    el.onerror = () => {
      cleanup();
      reject(new Error(`无法加载 ${src}`));
    };

    window.define = undefined;
    window.module = undefined;
    window.exports = undefined;
    document.head.appendChild(el);
  });
}

function ensureXtermLoaded() {
  if (isXtermReady()) return Promise.resolve();
  if (xtermAssetsPromise) return xtermAssetsPromise;

  xtermAssetsPromise = loadScriptIsolated(`${XTERM_SCRIPT_BASE}/xterm.min.js`, 'xterm-core-script')
    .then(() => loadScriptIsolated(`${XTERM_SCRIPT_BASE}/addon-fit.min.js`, 'xterm-fit-script'))
    .then(() => loadScriptIsolated(`${XTERM_SCRIPT_BASE}/addon-webgl.min.js`, 'xterm-webgl-script'))
    .then(() => {
      if (!isXtermReady()) {
        throw new Error('xterm 未注册到全局（可能与 Monaco AMD 冲突，请强刷页面）');
      }
    })
    .catch((err) => {
      xtermAssetsPromise = null;
      throw err;
    });

  return xtermAssetsPromise;
}

function getTerminalConstructor() {
  if (globalThis.Terminal) return globalThis.Terminal;
  if (window.Terminal) return window.Terminal;
  const mod = typeof window.module !== 'undefined' && window.module?.exports;
  if (mod?.Terminal) return mod.Terminal;
  if (mod?.default?.Terminal) return mod.default.Terminal;
  return null;
}

function getFitAddonConstructor() {
  let raw = globalThis.FitAddon || window.FitAddon;
  if (!raw) {
    const mod = typeof window.module !== 'undefined' && window.module?.exports;
    raw = mod?.FitAddon || mod?.default?.FitAddon;
  }
  if (!raw) return null;
  return raw.FitAddon || raw;
}

function getWebglAddonConstructor() {
  let raw = globalThis.WebglAddon || window.WebglAddon;
  if (!raw) {
    const mod = typeof window.module !== 'undefined' && window.module?.exports;
    raw = mod?.WebglAddon || mod?.default?.WebglAddon;
  }
  if (!raw) return null;
  return raw.WebglAddon || raw;
}

function mergeUint8Arrays(chunks) {
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (let i = 0; i < chunks.length; i += 1) total += chunks[i].length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    out.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return out;
}

function parseCssRgbColor(colorStr) {
  const s = (colorStr || '').trim();
  const m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (!m) return null;
  return { r: +m[1], g: +m[2], b: +m[3], a: m[4] != null ? +m[4] : 1 };
}

/** xterm / WebGL 需要不透明底色，壁纸通透时避免半透明合成拖慢绘制 */
function toOpaqueTerminalColor(colorStr, backdrop = 'rgb(15, 17, 23)') {
  const fg = parseCssRgbColor(colorStr);
  if (!fg) return colorStr || backdrop;
  if (fg.a >= 0.999) return `rgb(${fg.r}, ${fg.g}, ${fg.b})`;
  const bg = parseCssRgbColor(backdrop) || { r: 15, g: 17, b: 23, a: 1 };
  const r = Math.round(bg.r * (1 - fg.a) + fg.r * fg.a);
  const g = Math.round(bg.g * (1 - fg.a) + fg.g * fg.a);
  const b = Math.round(bg.b * (1 - fg.a) + fg.b * fg.a);
  return `rgb(${r}, ${g}, ${b})`;
}

function isWallpaperActiveForTerminal() {
  return document.querySelector('.app-root')?.classList.contains('has-wallpaper');
}

let sharedXtermThemeCache = { key: '', theme: null };

function getXtermThemeCacheKey() {
  const root = document.querySelector('.app-root');
  const wp = root?.classList.contains('has-wallpaper') ? '1' : '0';
  const leg = root?.classList.contains('wp-text-legibility') ? '1' : '0';
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  const surface = root?.style.getPropertyValue('--wp-surface-opacity').trim() || '';
  return `${theme}|${wp}|${leg}|${surface}`;
}

function buildSharedXtermTheme() {
  const key = getXtermThemeCacheKey();
  if (sharedXtermThemeCache.key === key && sharedXtermThemeCache.theme) {
    return sharedXtermThemeCache.theme;
  }

  const resolve = typeof resolveWallpaperCssColor === 'function'
    ? resolveWallpaperCssColor
    : null;
  const styleEl = typeof getWallpaperSurfaceStyleEl === 'function'
    ? getWallpaperSurfaceStyleEl()
    : document.documentElement;
  const s = getComputedStyle(styleEl);
  const pick = (name, fallback, property = 'color') => {
    if (resolve) return resolve(name, fallback, property);
    const v = s.getPropertyValue(name).trim();
    return v || fallback;
  };

  const backdrop = pick('--theme-bg-primary', pick('--bg-primary', '#0f1117', 'background'), 'background');
  const bgRaw = pick('--terminal-bg', pick('--surface-base', '#0f1117', 'background'), 'background');
  const bg = toOpaqueTerminalColor(bgRaw, backdrop);
  const fg = pick('--text-primary', pick('--terminal-fg', '#f0f6fc'), 'color');

  const theme = {
    background: bg,
    foreground: fg,
    cursor: pick('--terminal-cursor', pick('--accent', '#58a6ff')),
    cursorAccent: bg,
    selectionBackground: pick('--terminal-selection', '#3a4048'),
    black: pick('--terminal-ansi-black', '#484f58'),
    red: pick('--terminal-ansi-red', '#ff7b72'),
    green: pick('--terminal-ansi-green', '#3fb950'),
    yellow: pick('--terminal-ansi-yellow', '#e3b341'),
    blue: pick('--terminal-ansi-blue', '#79c0ff'),
    magenta: pick('--terminal-ansi-magenta', '#d2a8ff'),
    cyan: pick('--terminal-ansi-cyan', '#56d4dd'),
    white: pick('--terminal-ansi-white', '#f0f6fc'),
    brightBlack: pick('--terminal-ansi-bright-black', '#8b949e'),
    brightRed: pick('--terminal-ansi-bright-red', '#ffa198'),
    brightGreen: pick('--terminal-ansi-bright-green', '#56d364'),
    brightYellow: pick('--terminal-ansi-bright-yellow', '#f0cc66'),
    brightBlue: pick('--terminal-ansi-bright-blue', '#a5d6ff'),
    brightMagenta: pick('--terminal-ansi-bright-magenta', '#e6c8ff'),
    brightCyan: pick('--terminal-ansi-bright-cyan', '#7ee8f0'),
    brightWhite: pick('--terminal-ansi-bright-white', '#ffffff'),
  };

  sharedXtermThemeCache = { key, theme };
  return theme;
}

let terminalTabManager = null;
let terminalPageInitialized = false;
let terminalPersistOverride = null;

function setTerminalPersistOverride(fn) {
  terminalPersistOverride = fn || null;
}

window.setTerminalPersistOverride = setTerminalPersistOverride;

function createTerminalTab(cwd) {
  const path = cwd || getProjectCwd() || '';
  const title = path ? pathBasename(path) : '终端';
  return {
    id: generateTabId(),
    cwd: path,
    title,
  };
}

function normalizeTerminalTab(tab) {
  if (!tab) return tab;
  return tab;
}

function persistTerminalTab(tab, extra = {}) {
  if (extra && typeof extra === 'object') Object.assign(tab, extra);
  if (terminalPersistOverride) {
    terminalPersistOverride(tab);
    return;
  }
  if (!terminalTabManager || !tab) return;
  terminalTabManager.updateTab(tab.id, {
    cwd: tab.cwd,
    title: tab.title,
  });
}

function pathBasename(path) {
  if (!path) return '终端';
  const parts = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || '终端';
}

function disposeAllTerminalClients() {
  TERMINAL_CLIENTS.forEach((client) => client.dispose());
  TERMINAL_CLIENTS.clear();
}

function getTerminalWsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = getSessionToken();
  const q = token ? `?session=${encodeURIComponent(token)}` : '';
  return `${proto}//${location.host}/api/terminal/ws${q}`;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function utf8ToBase64(str) {
  return bytesToBase64(new TextEncoder().encode(str));
}

class TerminalPtyClient {
  constructor(tab, panelEl, options = {}) {
    this.tab = tab;
    this.panelEl = panelEl;
    this.embedded = options.embedded || false;
    this.term = null;
    this.fitAddon = null;
    this.webglAddon = null;
    this.ws = null;
    this.shellLabel = null;
    this._textEncoder = new TextEncoder();
    this._outputChunks = [];
    this._outputRaf = 0;
    this._resizeTimer = null;
    this._pendingResize = null;
    this._lastResizeCols = 0;
    this._lastResizeRows = 0;
    this.pendingCommand = null;
  }

  mount() {
    const host = this.panelEl.querySelector('.terminal-xterm-host');
    if (!host) return;

    ensureXtermLoaded()
      .then(() => this.mountXterm(host))
      .catch((err) => {
        host.innerHTML = `<div class="terminal-placeholder">xterm 加载失败: ${escapeHtml(err.message)}</div>`;
      });
  }

  mountXterm(host) {
    if (this.term) {
      this.fit();
      return;
    }

    const TerminalCtor = getTerminalConstructor();
    if (!TerminalCtor) {
      host.innerHTML = '<div class="terminal-placeholder">xterm 未加载，请刷新页面</div>';
      return;
    }

    this.term = new TerminalCtor({
      cursorBlink: true,
      allowTransparency: false,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
        || 'Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.2,
      theme: buildSharedXtermTheme(),
      scrollback: 2000,
      smoothScrollDuration: 0,
      windowsMode: /Windows/i.test(navigator.userAgent),
    });

    const FitCtor = getFitAddonConstructor();
    if (FitCtor) {
      this.fitAddon = new FitCtor();
      this.term.loadAddon(this.fitAddon);
    }

    this.term.open(host);

    const useWebgl = !isWallpaperActiveForTerminal();
    const WebglCtor = useWebgl ? getWebglAddonConstructor() : null;
    if (WebglCtor) {
      try {
        this.webglAddon = new WebglCtor();
        this.term.loadAddon(this.webglAddon);
        if (typeof this.webglAddon.onContextLoss === 'function') {
          this.webglAddon.onContextLoss(() => {
            try {
              this.webglAddon?.dispose();
            } catch {
              /* ignore */
            }
            this.webglAddon = null;
          });
        }
      } catch {
        this.webglAddon = null;
      }
    }

    this.term.onData((data) => this.sendInput(data));
    this.fit();
    this.connect();
  }

  getXtermTheme() {
    return buildSharedXtermTheme();
  }

  connect() {
    if (this.ws) return;

    try {
      this.ws = new WebSocket(getTerminalWsUrl());
      this.ws.binaryType = 'arraybuffer';
    } catch (e) {
      this.writeRaw(`\r\n\x1b[31m无法连接终端: ${e.message}\x1b[0m\r\n`);
      return;
    }

    this.ws.addEventListener('open', () => {
      this.sendInit('init');
    });

    this.ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') {
        const buf = ev.data instanceof ArrayBuffer ? ev.data : ev.data?.buffer;
        if (buf) this.queueOutput(new Uint8Array(buf));
        return;
      }
      try {
        this.handleMessage(JSON.parse(ev.data));
      } catch {
        /* ignore */
      }
    });

    this.ws.addEventListener('close', () => {
      this.ws = null;
    });

    this.ws.addEventListener('error', () => {
      this.writeRaw('\r\n\x1b[31m终端 WebSocket 连接失败\x1b[0m\r\n');
    });
  }

  getDims() {
    if (this.fitAddon) {
      try {
        this.fitAddon.fit();
      } catch {
        /* hidden panel */
      }
    }
    return {
      cols: this.term?.cols || 80,
      rows: this.term?.rows || 24,
    };
  }

  sendInit(type) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const dims = this.getDims();
    this._lastResizeCols = dims.cols;
    this._lastResizeRows = dims.rows;
    this.ws.send(JSON.stringify({
      type,
      cwd: this.tab.cwd || '',
      cols: dims.cols,
      rows: dims.rows,
    }));
  }

  sendInput(data) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(this._textEncoder.encode(data));
  }

  queueOutput(data) {
    if (!data || !data.length) return;
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this._outputChunks.push(bytes);

    let pendingBytes = 0;
    for (let i = 0; i < this._outputChunks.length; i += 1) {
      pendingBytes += this._outputChunks[i].length;
    }

    // 大块输出（如 cat / 日志）合并到下一帧，避免卡顿
    if (pendingBytes > 8192) {
      if (!this._outputRaf) {
        this._outputRaf = requestAnimationFrame(() => this.flushOutput());
      }
      return;
    }

    if (this._outputRaf) {
      cancelAnimationFrame(this._outputRaf);
      this._outputRaf = 0;
    }
    this.flushOutput();
  }

  flushOutput() {
    this._outputRaf = 0;
    if (!this.term || this._outputChunks.length === 0) return;
    const chunks = this._outputChunks;
    this._outputChunks = [];
    this.term.write(chunks.length === 1 ? chunks[0] : mergeUint8Arrays(chunks));
  }

  handleMessage(msg) {
    if (msg.type === 'output' && msg.data) {
      this.queueOutput(base64ToBytes(msg.data));
      return;
    }
    if (msg.type === 'ready') {
      if (msg.cwd) {
        this.tab.cwd = msg.cwd;
        this.tab.title = pathBasename(msg.cwd);
        persistTerminalTab(this.tab);
        const cwdEl = this.panelEl.querySelector('.terminal-cwd-display');
        if (cwdEl) cwdEl.textContent = msg.cwd;
      }
      if (this.shellLabel && msg.shell) {
        this.shellLabel.textContent = msg.shell;
      }
      if (this.pendingCommand) {
        const cmd = this.pendingCommand;
        this.pendingCommand = null;
        requestAnimationFrame(() => this.sendInput(`${cmd}\r`));
      }
      return;
    }
    if (msg.type === 'error' && msg.message) {
      this.writeRaw(`\r\n\x1b[31m${msg.message}\x1b[0m\r\n`);
      return;
    }
    if (msg.type === 'exit') {
      this.writeRaw('\r\n\x1b[33m[进程已结束 — 点击 ↻ 重启终端]\x1b[0m\r\n');
      this.notifyTerminalExit(this.tab.title || '终端');
    }
  }

  notifyTerminalExit(title) {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      new Notification('DevTool 终端', { body: `${title}：命令已结束` });
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then((p) => {
        if (p === 'granted') new Notification('DevTool 终端', { body: `${title}：命令已结束` });
      });
    }
  }

  writeRaw(text) {
    this.queueOutput(this._textEncoder.encode(text));
  }

  restart(cwd) {
    if (cwd !== undefined) {
      this.tab.cwd = cwd || '';
      this.tab.title = this.tab.cwd ? pathBasename(this.tab.cwd) : '终端';
      persistTerminalTab(this.tab);
      const cwdEl = this.panelEl.querySelector('.terminal-cwd-display');
      if (cwdEl) cwdEl.textContent = this.tab.cwd;
    }
    if (this.term) this.term.clear();
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendInit('restart');
      return;
    }
    this.disconnect();
    this.connect();
  }

  kill() {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'close' }));
    }
    this.disconnect();
    this.writeRaw('\r\n\x1b[33m[终端已终止 — 点击 ↻ 重启]\x1b[0m\r\n');
  }

  disconnect() {
    if (!this.ws) return;
    try {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'close' }));
      }
      this.ws.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  dispose() {
    if (this._outputRaf) {
      cancelAnimationFrame(this._outputRaf);
      this._outputRaf = 0;
    }
    this._outputChunks = [];
    if (this._resizeTimer) {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = null;
    }
    this.disconnect();
    if (this.webglAddon) {
      try {
        this.webglAddon.dispose();
      } catch {
        /* ignore */
      }
      this.webglAddon = null;
    }
    if (this.term) {
      this.term.dispose();
      this.term = null;
    }
    this.fitAddon = null;
    TERMINAL_CLIENTS.delete(this.tab.id);
  }

  notifyResize(cols, rows, immediate = false) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (cols === this._lastResizeCols && rows === this._lastResizeRows) return;
    const send = () => {
      this._resizeTimer = null;
      const pending = this._pendingResize;
      this._pendingResize = null;
      if (!pending || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (pending.cols === this._lastResizeCols && pending.rows === this._lastResizeRows) return;
      this._lastResizeCols = pending.cols;
      this._lastResizeRows = pending.rows;
      this.ws.send(JSON.stringify({
        type: 'resize',
        cols: pending.cols,
        rows: pending.rows,
      }));
    };
    this._pendingResize = { cols, rows };
    if (immediate) {
      if (this._resizeTimer) {
        clearTimeout(this._resizeTimer);
        this._resizeTimer = null;
      }
      send();
      return;
    }
    if (this._resizeTimer) return;
    this._resizeTimer = setTimeout(send, 80);
  }

  fit() {
    if (!this.term) return;
    try {
      if (this.fitAddon) this.fitAddon.fit();
      this.notifyResize(this.term.cols, this.term.rows);
    } catch {
      /* panel hidden */
    }
  }

  applyTheme() {
    if (!this.term) return;
    this.term.options.theme = buildSharedXtermTheme();
  }
}

function fitAllTerminals() {
  if (fitAllTerminals._raf) return;
  fitAllTerminals._raf = requestAnimationFrame(() => {
    fitAllTerminals._raf = 0;
    TERMINAL_CLIENTS.forEach((client) => client.fit());
  });
}
fitAllTerminals._raf = 0;

window.fitAllTerminals = fitAllTerminals;
window.applyTerminalThemes = function applyTerminalThemes() {
  TERMINAL_CLIENTS.forEach((c) => c.applyTheme());
};

function getTerminalClient(tab) {
  return TERMINAL_CLIENTS.get(tab.id);
}

function setTerminalCwdField(panelEl, path) {
  const display = panelEl.querySelector('.terminal-cwd-display');
  const btn = panelEl.querySelector('.terminal-cwd-picker-btn');
  if (display) display.textContent = path || '';
  if (btn) btn.classList.toggle('has-value', Boolean(path));
}

function updateTerminalTabCwd(tab, panelEl, path) {
  tab.cwd = path || '';
  tab.title = tab.cwd ? pathBasename(tab.cwd) : '终端';
  persistTerminalTab(tab, { cwd: tab.cwd, title: tab.title });
  setTerminalCwdField(panelEl, tab.cwd);
  const client = getTerminalClient(tab);
  if (client) client.restart(tab.cwd);
}

async function pickTerminalCwd(tab, panelEl) {
  try {
    const result = await pickSystemPath('folder');
    if (result.cancelled) return;
    updateTerminalTabCwd(tab, panelEl, result.path);
  } catch (e) {
    await showAlert(`选择文件夹失败: ${e.message}`);
  }
}

function renderTerminalPanel(tab, panelEl, options = {}) {
  const embedded = options.embedded || panelEl.id === 'code-terminal-host';

  const existing = TERMINAL_CLIENTS.get(tab.id);
  if (existing) existing.dispose();

  panelEl.innerHTML = `
    <div class="terminal-panel terminal-panel-vscode${embedded ? ' terminal-panel-embedded' : ''}">
      <div class="terminal-action-bar${embedded ? ' terminal-action-bar-embedded' : ''}">
        <div class="terminal-action-left">
          ${embedded ? '' : `
            <button type="button" class="terminal-action-btn terminal-cwd-picker-btn" title="选择工作目录" aria-label="选择工作目录">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3.17a1.5 1.5 0 0 1 1.06.44l.77.77A1.5 1.5 0 0 0 8.83 5H12.5A1.5 1.5 0 0 1 14 6.5v7A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-7Z" stroke="currentColor" stroke-width="1.2"/>
              </svg>
            </button>
            <span class="terminal-cwd-display terminal-action-cwd" title="工作目录"></span>
          `}
          <span class="terminal-shell-label"></span>
        </div>
        <div class="terminal-action-spacer"></div>
        <button type="button" class="terminal-action-btn terminal-restart-btn" title="新建终端" aria-label="新建终端">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M13.5 2.5v4h-4M2.5 13.5v-4h4M12.2 3.8A5.5 5.5 0 1 0 13.5 8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
        <button type="button" class="terminal-action-btn terminal-kill-btn" title="Kill Terminal" aria-label="Kill Terminal">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
      <div class="terminal-xterm-host" aria-label="Terminal"></div>
    </div>
  `;

  setTerminalCwdField(panelEl, tab.cwd || '');

  const client = new TerminalPtyClient(tab, panelEl, { embedded });
  client.shellLabel = panelEl.querySelector('.terminal-shell-label');
  TERMINAL_CLIENTS.set(tab.id, client);
  client.mount();

  panelEl.querySelector('.terminal-cwd-picker-btn')?.addEventListener('click', () => {
    pickTerminalCwd(tab, panelEl);
  });

  panelEl.querySelector('.terminal-restart-btn')?.addEventListener('click', () => {
    client.restart(tab.cwd);
  });

  panelEl.querySelector('.terminal-kill-btn')?.addEventListener('click', () => {
    client.kill();
  });

  requestAnimationFrame(() => client.fit());
}

function ensureTerminalTabManager() {
  if (terminalPageInitialized) return;
  terminalTabManager = new SubTabManager({
    hostId: 'terminal-subtabs',
    storageKey: 'devtools_terminal_tabs',
    uiSubtabKey: 'terminal',
    uiScope: 'project',
    minTabs: 1,
    getCloseMessage: (tab) => t('terminal.closeTabConfirm', { title: tab.title }),
    onAddTab: async () => createTerminalTab(getProjectCwd()),
    onRestoreTab: () => createTerminalTab(getProjectCwd()),
    renderPanelContent: renderTerminalPanel,
    onTabClose: (tab) => {
      const client = getTerminalClient(tab);
      if (client) client.dispose();
    },
    onActivate: (tab) => {
      if (!tab) return;
      setTimeout(() => {
        const client = getTerminalClient(tab);
        if (client) client.fit();
      }, 30);
    },
  });
  terminalPageInitialized = true;
}

function initTerminalPage() {
  setTerminalPersistOverride(null);
  ensureTerminalTabManager();
  const defaultTab = createTerminalTab(getProjectCwd());
  terminalTabManager.refreshForProject(defaultTab);
}

function setTerminalCwd(path) {
  if (!terminalTabManager) return;
  const tab = terminalTabManager.getActiveTab();
  if (!tab) return;

  tab.cwd = path;
  tab.title = pathBasename(path);
  persistTerminalTab(tab, { cwd: path, title: tab.title });

  const panel = terminalTabManager.panelsEl.querySelector(`[data-id="${tab.id}"]`);
  if (panel) {
    setTerminalCwdField(panel, path);
    const client = getTerminalClient(tab);
    if (client) client.restart(path);
  }
}

function runTerminalCommand(command, cwd) {
  const cmd = (command || '').trim();
  if (!cmd) return;
  ensureTerminalTabManager();
  if (typeof switchPage === 'function') switchPage('terminal');

  const workCwd = (cwd || '').trim() || getProjectCwd() || '';
  let attempts = 0;

  const tryRun = () => {
    attempts += 1;
    const tab = terminalTabManager?.getActiveTab();
    if (!tab) return;
    const panel = terminalTabManager.panelsEl?.querySelector(`[data-id="${tab.id}"]`);
    if (!panel) {
      if (attempts < 30) requestAnimationFrame(tryRun);
      return;
    }

    tab.cwd = workCwd;
    tab.title = workCwd ? pathBasename(workCwd) : '终端';
    persistTerminalTab(tab, { cwd: workCwd, title: tab.title });
    setTerminalCwdField(panel, workCwd);

    const client = getTerminalClient(tab);
    if (!client) {
      if (attempts < 30) requestAnimationFrame(tryRun);
      return;
    }

    client.pendingCommand = cmd;
    client.restart(workCwd);
  };

  requestAnimationFrame(tryRun);
}

function resetTerminalForProjectImpl() {
  if (!terminalTabManager) return;
  const cwd = getProjectCwd();
  const tab = terminalTabManager.getActiveTab();
  if (tab) {
    tab.cwd = cwd;
    tab.title = cwd ? pathBasename(cwd) : '终端';
    persistTerminalTab(tab, { cwd, title: tab.title });
    const panel = terminalTabManager.panelsEl.querySelector(`[data-id="${tab.id}"]`);
    if (panel) {
      setTerminalCwdField(panel, cwd);
      const client = getTerminalClient(tab);
      if (client) client.restart(cwd);
    }
  }
}

async function refreshTerminalTabs() {
  ensureTerminalTabManager();
  disposeAllTerminalClients();
  const defaultTab = createTerminalTab(getProjectCwd());
  await terminalTabManager.refreshForProject(defaultTab);
}

document.addEventListener('localechange', () => fitAllTerminals());
document.addEventListener('themechange', () => {
  TERMINAL_CLIENTS.forEach((c) => c.applyTheme());
});

// --- Code 页内嵌终端 ---

const CODE_BOTTOM_MIN = 120;
const CODE_BOTTOM_MAX = 480;
const CODE_BOTTOM_DEFAULT = 220;

let codeTerminalTab = null;
let codeBottomPanelBound = false;

function loadCodeTerminalState() {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  const cwd = typeof getCodeWorkspaceRoot === 'function'
    ? getCodeWorkspaceRoot()
    : (getProjectCwd() || '');
  const stored = pid && typeof uiGetProject === 'function' ? uiGetProject(pid, 'code_terminal') : null;
  const base = createTerminalTab(cwd);
  if (stored && typeof stored === 'object' && stored.cwd) {
    return { ...base, id: 'code_terminal', cwd: cwd || stored.cwd || '' };
  }
  return { ...base, id: 'code_terminal' };
}

function persistCodeTerminal(tab) {
  const pid = typeof getActiveProjectId === 'function' ? getActiveProjectId() : '';
  if (!pid || typeof uiSetProject !== 'function') return;
  uiSetProject(pid, 'code_terminal', { cwd: tab.cwd });
}

function applyCodeBottomPanelState() {
  const panel = document.getElementById('code-bottom-panel');
  if (!panel) return;
  const stored = typeof uiGetProjectScoped === 'function'
    ? uiGetProjectScoped('code_bottom_panel')
    : null;
  const collapsed = stored?.collapsed ?? false;
  const height = stored?.height ?? CODE_BOTTOM_DEFAULT;
  const clamped = Math.min(CODE_BOTTOM_MAX, Math.max(CODE_BOTTOM_MIN, height));
  panel.dataset.collapsed = collapsed ? 'true' : 'false';
  panel.style.setProperty('--code-bottom-height', `${clamped}px`);
  const toggle = document.getElementById('code-bottom-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}

function persistCodeBottomPanel() {
  const panel = document.getElementById('code-bottom-panel');
  if (!panel || typeof uiSetProjectScoped !== 'function') return;
  const collapsed = panel.dataset.collapsed === 'true';
  const raw = panel.style.getPropertyValue('--code-bottom-height');
  const parsed = parseInt(raw || CODE_BOTTOM_DEFAULT, 10);
  uiSetProjectScoped('code_bottom_panel', {
    collapsed,
    height: Number.isFinite(parsed) ? parsed : CODE_BOTTOM_DEFAULT,
    activePanel: 'terminal',
  });
}

function bindCodeBottomPanel() {
  if (codeBottomPanelBound) return;
  const panel = document.getElementById('code-bottom-panel');
  const resizer = document.getElementById('code-bottom-resizer');
  const toggle = document.getElementById('code-bottom-toggle');
  if (!panel) return;
  codeBottomPanelBound = true;

  applyCodeBottomPanelState();

  toggle?.addEventListener('click', () => {
    const collapsed = panel.dataset.collapsed === 'true';
    panel.dataset.collapsed = collapsed ? 'false' : 'true';
    toggle.setAttribute('aria-expanded', collapsed ? 'true' : 'false');
    persistCodeBottomPanel();
    if (typeof layoutCursorEditor === 'function') layoutCursorEditor();
    setTimeout(fitAllTerminals, 50);
  });

  if (resizer) {
    resizer.addEventListener('mousedown', (e) => {
      if (panel.dataset.collapsed === 'true') return;
      e.preventDefault();
      const startY = e.clientY;
      const startH = panel.offsetHeight;

      const onMove = (ev) => {
        const delta = startY - ev.clientY;
        const newH = Math.min(CODE_BOTTOM_MAX, Math.max(CODE_BOTTOM_MIN, startH + delta));
        panel.style.setProperty('--code-bottom-height', `${newH}px`);
        if (typeof layoutCursorEditor === 'function') layoutCursorEditor();
        fitAllTerminals();
      };

      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        document.body.classList.remove('code-bottom-resizing');
        persistCodeBottomPanel();
        if (typeof layoutCursorEditor === 'function') layoutCursorEditor();
        fitAllTerminals();
      };

      document.body.classList.add('code-bottom-resizing');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }
}

function initCodeTerminalPanel() {
  const host = document.getElementById('code-terminal-host');
  if (!host) return;

  setTerminalPersistOverride(persistCodeTerminal);
  codeTerminalTab = loadCodeTerminalState();
  renderTerminalPanel(codeTerminalTab, host, { embedded: true });
  bindCodeBottomPanel();

  const root = typeof getCodeWorkspaceRoot === 'function' ? getCodeWorkspaceRoot() : '';
  if (root) syncCodeTerminalCwd(root);
}

function syncCodeTerminalCwd(path) {
  if (!codeTerminalTab) {
    codeTerminalTab = loadCodeTerminalState();
  }
  const host = document.getElementById('code-terminal-host');
  if (!host) return;
  const cwd = path || '';
  codeTerminalTab.cwd = cwd;
  codeTerminalTab.title = cwd ? pathBasename(cwd) : '终端';
  persistCodeTerminal(codeTerminalTab);
  const client = getTerminalClient(codeTerminalTab);
  if (client) {
    client.restart(cwd);
  }
}

function refreshCodeTerminalForProject() {
  const host = document.getElementById('code-terminal-host');
  if (!host) return;
  setTerminalPersistOverride(persistCodeTerminal);
  codeTerminalTab = loadCodeTerminalState();
  renderTerminalPanel(codeTerminalTab, host, { embedded: true });
  const root = typeof getCodeWorkspaceRoot === 'function'
    ? getCodeWorkspaceRoot()
    : (getProjectCwd() || '');
  syncCodeTerminalCwd(root);
  applyCodeBottomPanelState();
}

window.initCodeTerminalPanel = initCodeTerminalPanel;
window.syncCodeTerminalCwd = syncCodeTerminalCwd;
window.refreshCodeTerminalForProject = refreshCodeTerminalForProject;
window.runTerminalCommand = runTerminalCommand;

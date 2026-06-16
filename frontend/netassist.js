// --- 网络助手 (NetAssist 风格 TCP/UDP 调试) ---

const NETASSIST_SETTINGS_KEY = 'devtools_netassist_settings';
const NETASSIST_PRESETS_KEY = 'netassist.presets';

let netassistBound = false;
let netassistWs = null;
let netassistConnected = false;
let netassistRunning = false;
let netassistLogLines = [];
let netassistClients = new Map();
let netassistActiveClientId = null;
let netassistLoopTimer = null;
let netassistLoopRemaining = 0;

function na(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function getNetAssistWsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = getSessionToken();
  const q = token ? `?session=${encodeURIComponent(token)}` : '';
  return `${proto}//${location.host}/api/netassist/ws${q}`;
}

function loadNetAssistSettings() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const saved = uiGetGlobal('netassist.settings');
      if (saved && typeof saved === 'object') return saved;
    }
    const raw = localStorage.getItem(NETASSIST_SETTINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveNetAssistSettings() {
  const settings = collectNetAssistSettings();
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('netassist.settings', settings);
  }
  localStorage.setItem(NETASSIST_SETTINGS_KEY, JSON.stringify(settings));
}

function loadNetAssistPresets() {
  try {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      const saved = uiGetGlobal(NETASSIST_PRESETS_KEY);
      if (Array.isArray(saved)) return saved;
    }
    const raw = localStorage.getItem('devtools_netassist_presets');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveNetAssistPresets(presets) {
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal(NETASSIST_PRESETS_KEY, presets);
  }
  localStorage.setItem('devtools_netassist_presets', JSON.stringify(presets));
}

function collectNetAssistSettings() {
  return {
    mode: getNetAssistMode(),
    tcpServerHost: document.getElementById('netassist-tcp-server-host')?.value || '0.0.0.0',
    tcpServerPort: document.getElementById('netassist-tcp-server-port')?.value || '8080',
    tcpClientHost: document.getElementById('netassist-tcp-client-host')?.value || '127.0.0.1',
    tcpClientPort: document.getElementById('netassist-tcp-client-port')?.value || '8080',
    udpLocalPort: document.getElementById('netassist-udp-local-port')?.value || '8888',
    udpRemoteHost: document.getElementById('netassist-udp-remote-host')?.value || '127.0.0.1',
    udpRemotePort: document.getElementById('netassist-udp-remote-port')?.value || '9999',
    udpBroadcast: document.getElementById('netassist-udp-broadcast')?.checked || false,
    recvFormat: document.getElementById('netassist-recv-format')?.value || 'ascii',
    sendFormat: document.getElementById('netassist-send-format')?.value || 'ascii',
    checksum: document.getElementById('netassist-checksum')?.value || 'none',
    appendNewline: document.getElementById('netassist-append-newline')?.checked || false,
    loopInterval: document.getElementById('netassist-loop-interval')?.value || '1000',
    loopCount: document.getElementById('netassist-loop-count')?.value || '0',
  };
}

function applyNetAssistSettings(settings) {
  const s = settings || {};
  const mode = s.mode || 'tcp_server';
  document.querySelectorAll('input[name="netassist-mode"]').forEach((el) => {
    el.checked = el.value === mode;
  });
  syncNetAssistModeFields();

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null) el.value = val;
  };
  const setCheck = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  };

  setVal('netassist-tcp-server-host', s.tcpServerHost);
  setVal('netassist-tcp-server-port', s.tcpServerPort);
  setVal('netassist-tcp-client-host', s.tcpClientHost);
  setVal('netassist-tcp-client-port', s.tcpClientPort);
  setVal('netassist-udp-local-port', s.udpLocalPort);
  setVal('netassist-udp-remote-host', s.udpRemoteHost);
  setVal('netassist-udp-remote-port', s.udpRemotePort);
  setCheck('netassist-udp-broadcast', s.udpBroadcast);
  setVal('netassist-recv-format', s.recvFormat);
  setVal('netassist-send-format', s.sendFormat);
  setVal('netassist-checksum', s.checksum);
  setCheck('netassist-append-newline', s.appendNewline);
  setVal('netassist-loop-interval', s.loopInterval);
  setVal('netassist-loop-count', s.loopCount);
}

function getNetAssistMode() {
  const checked = document.querySelector('input[name="netassist-mode"]:checked');
  return checked?.value || 'tcp_server';
}

function syncNetAssistModeFields() {
  const mode = getNetAssistMode();
  document.getElementById('netassist-fields-tcp-server')?.classList.toggle('hidden', mode !== 'tcp_server');
  document.getElementById('netassist-fields-tcp-client')?.classList.toggle('hidden', mode !== 'tcp_client');
  document.getElementById('netassist-fields-udp')?.classList.toggle('hidden', mode !== 'udp');
  document.getElementById('netassist-clients-wrap')?.classList.toggle('hidden', mode !== 'tcp_server');
  setNetAssistConfigDisabled(netassistRunning);
}

function setNetAssistConfigDisabled(disabled) {
  document.querySelectorAll('.netassist-config input, .netassist-config select').forEach((el) => {
    el.disabled = disabled;
  });
}

function setNetAssistStatus(text, connected = false) {
  const el = document.getElementById('netassist-status');
  if (!el) return;
  el.textContent = text || na('netassist.disconnected', '未连接');
  el.classList.toggle('is-connected', connected);
}

function setNetAssistToggleButton() {
  const btn = document.getElementById('netassist-toggle-btn');
  if (!btn) return;
  if (netassistRunning) {
    btn.textContent = na('netassist.disconnect', '断开');
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-danger-outline');
  } else {
    btn.textContent = na('netassist.connect', '连接');
    btn.classList.add('btn-primary');
    btn.classList.remove('btn-danger-outline');
  }
}

function showNetAssistConfigError(message) {
  const el = document.getElementById('netassist-config-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function bytesFromBase64(b64) {
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function formatNetAssistBytes(bytes, fmt) {
  if (fmt === 'hex') {
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  }
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  }
}

function appendNetAssistLog(kind, text) {
  const line = { kind, text, ts: Date.now() };
  netassistLogLines.push(line);
  if (netassistLogLines.length > 5000) netassistLogLines.shift();

  const logEl = document.getElementById('netassist-log');
  if (!logEl) return;
  const row = document.createElement('div');
  row.className = `netassist-log-line ${kind}`;
  row.textContent = text;
  logEl.appendChild(row);

  if (document.getElementById('netassist-log-autoscroll')?.checked) {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function clearNetAssistLog() {
  netassistLogLines = [];
  const logEl = document.getElementById('netassist-log');
  if (logEl) logEl.innerHTML = '';
  updateNetAssistStats({ sent_bytes: 0, recv_bytes: 0, sent_count: 0, recv_count: 0 });
}

function updateNetAssistStats(stats) {
  const el = document.getElementById('netassist-stats');
  if (!el || !stats) return;
  el.textContent = na(
    'netassist.stats',
    `收 ${stats.recv_bytes} B / ${stats.recv_count} 包 · 发 ${stats.sent_bytes} B / ${stats.sent_count} 包`,
  )
    .replace('{recvBytes}', String(stats.recv_bytes))
    .replace('{recvCount}', String(stats.recv_count))
    .replace('{sentBytes}', String(stats.sent_bytes))
    .replace('{sentCount}', String(stats.sent_count));
}

function renderNetAssistClients() {
  const listEl = document.getElementById('netassist-clients-list');
  if (!listEl) return;
  const clients = [...netassistClients.entries()];
  if (!clients.length) {
    listEl.innerHTML = `<p class="form-hint">${escapeHtml(na('netassist.noClients', '暂无客户端连接'))}</p>`;
    return;
  }
  listEl.innerHTML = clients.map(([id, address]) => `
    <div class="netassist-client-row${id === netassistActiveClientId ? ' active' : ''}" data-client-id="${escapeAttr(id)}">
      <span>${escapeHtml(address)}</span>
      <code>${escapeHtml(id.slice(0, 8))}</code>
    </div>
  `).join('');
  listEl.querySelectorAll('[data-client-id]').forEach((row) => {
    row.addEventListener('click', () => {
      netassistActiveClientId = row.dataset.clientId;
      renderNetAssistClients();
    });
  });
}

function renderNetAssistPresets() {
  const listEl = document.getElementById('netassist-presets-list');
  if (!listEl) return;
  const presets = loadNetAssistPresets();
  if (!presets.length) {
    listEl.innerHTML = `<span class="form-hint">${escapeHtml(na('netassist.noPresets', '暂无快捷指令'))}</span>`;
    return;
  }
  listEl.innerHTML = presets.map((item, index) => `
    <button type="button" class="btn btn-sm netassist-preset-btn" data-preset-index="${index}" title="${escapeAttr(item.data || '')}">
      ${escapeHtml(item.name || `指令 ${index + 1}`)}
    </button>
  `).join('');
  listEl.querySelectorAll('[data-preset-index]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = presets[Number(btn.dataset.presetIndex)];
      if (!preset) return;
      const input = document.getElementById('netassist-send-input');
      if (input) input.value = preset.data || '';
      const fmtEl = document.getElementById('netassist-send-format');
      if (fmtEl && preset.format) fmtEl.value = preset.format;
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const idx = Number(btn.dataset.presetIndex);
      const next = presets.filter((_, i) => i !== idx);
      saveNetAssistPresets(next);
      renderNetAssistPresets();
    });
  });
}

function buildNetAssistStartConfig() {
  const mode = getNetAssistMode();
  if (mode === 'tcp_server') {
    return {
      mode,
      host: document.getElementById('netassist-tcp-server-host')?.value.trim() || '0.0.0.0',
      port: Number(document.getElementById('netassist-tcp-server-port')?.value || 0),
    };
  }
  if (mode === 'tcp_client') {
    return {
      mode,
      host: document.getElementById('netassist-tcp-client-host')?.value.trim() || '127.0.0.1',
      port: Number(document.getElementById('netassist-tcp-client-port')?.value || 0),
    };
  }
  return {
    mode: 'udp',
    local_port: Number(document.getElementById('netassist-udp-local-port')?.value || 0),
    remote_host: document.getElementById('netassist-udp-remote-host')?.value.trim() || '127.0.0.1',
    remote_port: Number(document.getElementById('netassist-udp-remote-port')?.value || 0),
    broadcast: document.getElementById('netassist-udp-broadcast')?.checked || false,
  };
}

function netassistWsSend(payload) {
  if (!netassistWs || netassistWs.readyState !== WebSocket.OPEN) {
    throw new Error(na('netassist.wsNotReady', 'WebSocket 未连接'));
  }
  netassistWs.send(JSON.stringify(payload));
}

function handleNetAssistMessage(msg) {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'ready':
      netassistConnected = true;
      setNetAssistStatus(na('netassist.wsReady', '就绪'), false);
      break;
    case 'status':
      netassistRunning = Boolean(msg.running);
      setNetAssistConfigDisabled(netassistRunning);
      setNetAssistToggleButton();
      setNetAssistStatus(msg.message || '', netassistRunning);
      if (!netassistRunning) {
        netassistClients.clear();
        netassistActiveClientId = null;
        renderNetAssistClients();
        stopNetAssistLoop();
      }
      appendNetAssistLog('sys', `[${msg.message || ''}]`);
      break;
    case 'data': {
      const recvFmt = document.getElementById('netassist-recv-format')?.value || msg.format || 'ascii';
      const bytes = bytesFromBase64(msg.data_b64);
      const payload = formatNetAssistBytes(bytes, recvFmt);
      const dir = msg.direction === 'send' ? 'TX' : 'RX';
      const showTs = document.getElementById('netassist-log-timestamp')?.checked;
      const prefix = showTs ? `[${msg.time}] ` : '';
      const addr = msg.address ? ` ${msg.address}` : '';
      appendNetAssistLog(msg.direction === 'send' ? 'send' : 'recv', `${prefix}${dir}${addr}: ${payload}`);
      break;
    }
    case 'stats':
      updateNetAssistStats(msg);
      break;
    case 'client_connected':
      netassistClients.set(msg.client_id, msg.address);
      if (!netassistActiveClientId) netassistActiveClientId = msg.client_id;
      renderNetAssistClients();
      appendNetAssistLog('sys', `[+] ${msg.address}`);
      break;
    case 'client_disconnected':
      netassistClients.delete(msg.client_id);
      if (netassistActiveClientId === msg.client_id) {
        netassistActiveClientId = netassistClients.size ? netassistClients.keys().next().value : null;
      }
      renderNetAssistClients();
      appendNetAssistLog('sys', `[-] ${msg.address || msg.client_id}`);
      break;
    case 'clients':
      netassistClients = new Map((msg.clients || []).map((c) => [c.client_id, c.address]));
      renderNetAssistClients();
      break;
    case 'error':
      showNetAssistConfigError(msg.message);
      appendNetAssistLog('err', `[!] ${msg.message}`);
      break;
    default:
      break;
  }
}

function connectNetAssistWs() {
  if (netassistWs && (netassistWs.readyState === WebSocket.OPEN || netassistWs.readyState === WebSocket.CONNECTING)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(getNetAssistWsUrl());
    netassistWs = ws;
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error(na('netassist.wsFailed', 'WebSocket 连接失败')));
    ws.onclose = () => {
      netassistConnected = false;
      netassistRunning = false;
      setNetAssistConfigDisabled(false);
      setNetAssistToggleButton();
      setNetAssistStatus(na('netassist.disconnected', '未连接'), false);
      stopNetAssistLoop();
      if (netassistWs === ws) netassistWs = null;
    };
    ws.onmessage = (event) => {
      try {
        handleNetAssistMessage(JSON.parse(event.data));
      } catch {
        /* ignore */
      }
    };
  });
}

async function toggleNetAssistConnection() {
  showNetAssistConfigError('');
  saveNetAssistSettings();
  try {
    await connectNetAssistWs();
    if (netassistRunning) {
      netassistWsSend({ type: 'stop' });
      return;
    }
    netassistWsSend({ type: 'start', config: buildNetAssistStartConfig() });
    if (getNetAssistMode() === 'tcp_server') {
      setTimeout(() => netassistWsSend({ type: 'list_clients' }), 300);
    }
  } catch (err) {
    showNetAssistConfigError(err.message);
    appendNetAssistLog('err', `[!] ${err.message}`);
  }
}

function stopNetAssistLoop() {
  if (netassistLoopTimer) {
    clearInterval(netassistLoopTimer);
    netassistLoopTimer = null;
  }
  netassistLoopRemaining = 0;
}

function sendNetAssistData() {
  showNetAssistConfigError('');
  if (!netassistRunning) {
    showNetAssistConfigError(na('netassist.notRunning', '请先连接'));
    return;
  }
  const text = document.getElementById('netassist-send-input')?.value ?? '';
  if (!text.trim()) return;

  const payload = {
    type: 'send',
    text,
    format: document.getElementById('netassist-send-format')?.value || 'ascii',
    recv_format: document.getElementById('netassist-recv-format')?.value || 'ascii',
    append_newline: document.getElementById('netassist-append-newline')?.checked || false,
    checksum: document.getElementById('netassist-checksum')?.value || 'none',
  };
  if (getNetAssistMode() === 'tcp_server' && netassistActiveClientId) {
    payload.client_id = netassistActiveClientId;
  }

  try {
    netassistWsSend(payload);
  } catch (err) {
    showNetAssistConfigError(err.message);
  }
}

function startNetAssistLoopIfNeeded() {
  stopNetAssistLoop();
  if (!document.getElementById('netassist-loop-send')?.checked) return;
  const interval = Math.max(100, Number(document.getElementById('netassist-loop-interval')?.value || 1000));
  const total = Number(document.getElementById('netassist-loop-count')?.value || 0);
  netassistLoopRemaining = total > 0 ? total : Infinity;
  netassistLoopTimer = setInterval(() => {
    if (!netassistRunning) {
      stopNetAssistLoop();
      return;
    }
    sendNetAssistData();
    if (Number.isFinite(netassistLoopRemaining)) {
      netassistLoopRemaining -= 1;
      if (netassistLoopRemaining <= 0) stopNetAssistLoop();
    }
  }, interval);
}

function exportNetAssistLog() {
  const text = netassistLogLines.map((line) => line.text).join('\n');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `netassist-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

async function saveNetAssistPreset() {
  const data = document.getElementById('netassist-send-input')?.value ?? '';
  if (!data.trim()) {
    await showAlert(na('netassist.presetEmpty', '发送区为空，无法保存'));
    return;
  }
  const name = await showPrompt(na('netassist.presetName', '快捷指令名称'), na('netassist.presetDefaultName', '指令'), {
    title: na('netassist.savePreset', '保存当前'),
    required: true,
  });
  if (name === null) return;
  const presets = loadNetAssistPresets();
  presets.push({
    name: name.trim() || na('netassist.presetDefaultName', '指令'),
    data,
    format: document.getElementById('netassist-send-format')?.value || 'ascii',
  });
  saveNetAssistPresets(presets.slice(-20));
  renderNetAssistPresets();
}

function bindNetAssistEvents() {
  if (netassistBound) return;
  netassistBound = true;

  document.querySelectorAll('input[name="netassist-mode"]').forEach((el) => {
    el.addEventListener('change', () => {
      syncNetAssistModeFields();
      saveNetAssistSettings();
    });
  });

  document.getElementById('netassist-toggle-btn')?.addEventListener('click', toggleNetAssistConnection);
  document.getElementById('netassist-send-btn')?.addEventListener('click', () => {
    sendNetAssistData();
    startNetAssistLoopIfNeeded();
  });
  document.getElementById('netassist-clear-log')?.addEventListener('click', clearNetAssistLog);
  document.getElementById('netassist-export-log')?.addEventListener('click', exportNetAssistLog);
  document.getElementById('netassist-save-preset')?.addEventListener('click', saveNetAssistPreset);

  document.querySelectorAll('.netassist-config input, .netassist-send-panel input, .netassist-send-panel select, .netassist-log-toolbar select')
    .forEach((el) => {
      el.addEventListener('change', saveNetAssistSettings);
    });

  document.getElementById('netassist-send-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendNetAssistData();
      startNetAssistLoopIfNeeded();
    }
  });

  document.getElementById('netassist-loop-send')?.addEventListener('change', () => {
    if (!document.getElementById('netassist-loop-send')?.checked) stopNetAssistLoop();
  });
}

function teardownNetAssistPage() {
  stopNetAssistLoop();
  if (netassistWs) {
    try {
      if (netassistRunning) netassistWsSend({ type: 'stop' });
    } catch {
      /* ignore */
    }
    netassistWs.close();
    netassistWs = null;
  }
  netassistConnected = false;
  netassistRunning = false;
}

function initNetAssistPage() {
  bindNetAssistEvents();
  applyNetAssistSettings(loadNetAssistSettings());
  syncNetAssistModeFields();
  renderNetAssistPresets();
  setNetAssistToggleButton();
  connectNetAssistWs().catch(() => {
    setNetAssistStatus(na('netassist.wsFailed', 'WebSocket 连接失败'), false);
  });
}

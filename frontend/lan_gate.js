// --- 局域网 PIN 门控 ---

const LAN_TOKEN_KEY = 'devtools_lan_token';

function getLanToken() {
  return localStorage.getItem(LAN_TOKEN_KEY) || '';
}

function setLanToken(token) {
  if (token) localStorage.setItem(LAN_TOKEN_KEY, token);
  else localStorage.removeItem(LAN_TOKEN_KEY);
}

function showLanGate() {
  const gate = document.getElementById('lan-gate');
  if (gate) gate.classList.remove('hidden');
  document.getElementById('lan-pin-input')?.focus();
}

function hideLanGate() {
  document.getElementById('lan-gate')?.classList.add('hidden');
  document.getElementById('lan-pin-error')?.classList.add('hidden');
}

function formatApiErrorDetail(data) {
  const detail = data?.detail;
  if (!detail) return '';
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => d.msg || d.message || JSON.stringify(d)).join('；');
  }
  if (typeof detail === 'object') {
    return detail.message || detail.msg || JSON.stringify(detail);
  }
  return String(detail);
}

async function submitLanPin(e) {
  e.preventDefault();
  const pin = document.getElementById('lan-pin-input')?.value || '';
  const errEl = document.getElementById('lan-pin-error');
  try {
    const res = await fetch(`${API}/lan/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: pin.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (errEl) {
        const msg = formatApiErrorDetail(data) || 'PIN 错误';
        errEl.textContent = msg === 'PIN 错误'
          ? `${msg}。请确认使用半角数字；若忘记 PIN，请在服务端 DevTool「设置 → 局域网」重新生成。`
          : msg;
        errEl.classList.remove('hidden');
      }
      return;
    }
    setLanToken(data.lan_token);
    hideLanGate();
    if (typeof checkHealth === 'function') checkHealth();
    if (typeof whenUserSessionReady === 'function') {
      whenUserSessionReady().then(() => {
        if (typeof restoreActivePage === 'function') restoreActivePage();
      });
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || '验证失败';
      errEl.classList.remove('hidden');
    }
  }
}

function initLanGate() {
  document.getElementById('lan-pin-form')?.addEventListener('submit', submitLanPin);
}

initLanGate();

window.getLanToken = getLanToken;
window.setLanToken = setLanToken;
window.showLanGate = showLanGate;

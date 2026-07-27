// --- ChatGPT 对话（OpenAI API，账号级全局） ---

const CHATGPT_HISTORY_KEY = 'devtools_chatgpt_history';
const CHATGPT_MODEL_KEY = 'devtools_chatgpt_model';

let chatgptPageBound = false;
let chatgptMessages = [];
let chatgptTyping = false;
let chatgptConnected = false;

async function loadChatGptHistory() {
  try {
    const res = await api('/chatgpt/history');
    chatgptMessages = Array.isArray(res.messages) ? res.messages : [];
  } catch {
    try {
      if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
        const arr = uiGetGlobal('chatgpt.history');
        if (Array.isArray(arr)) {
          chatgptMessages = arr;
          return;
        }
      }
      const raw = localStorage.getItem(CHATGPT_HISTORY_KEY);
      chatgptMessages = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(chatgptMessages)) chatgptMessages = [];
    } catch {
      chatgptMessages = [];
    }
  }
}

async function saveChatGptHistory() {
  const trimmed = chatgptMessages.slice(-80);
  try {
    await api('/chatgpt/history', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: trimmed }),
    });
  } catch (e) {
    console.warn('保存 ChatGPT 历史失败', e);
  }
  if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    uiSetGlobal('chatgpt.history', null);
  }
  localStorage.removeItem(CHATGPT_HISTORY_KEY);
}

function getChatGptModelStored() {
  return '';
}

async function saveChatGptModel(model) {
  try {
    await api('/chatgpt/model', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    });
  } catch (e) {
    console.warn('保存 ChatGPT 模型失败', e);
  }
}

function normalizeChatGptApiKey(raw) {
  return String(raw || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '');
}

function setChatGptConnectLoading(loading) {
  const btn = document.getElementById('chatgpt-api-key-save');
  if (!btn) return;
  if (loading) {
    if (!btn.dataset.defaultLabel) btn.dataset.defaultLabel = btn.textContent || '';
    btn.disabled = true;
    btn.textContent = typeof t === 'function' ? t('status.connecting') : '连接中…';
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.defaultLabel || '连接';
  }
}

function showChatGptApiKeyError(message) {
  const errEl = document.getElementById('chatgpt-api-key-error');
  if (errEl) {
    errEl.textContent = message || '';
    errEl.classList.toggle('hidden', !message);
  }
}

function bindChatGptPageEvents() {
  if (chatgptPageBound) return;
  chatgptPageBound = true;

  document.getElementById('chatgpt-api-key-save')?.addEventListener('click', saveChatGptApiKey);
  document.getElementById('chatgpt-api-key-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveChatGptApiKey();
    }
  });
  document.getElementById('chatgpt-disconnect')?.addEventListener('click', disconnectChatGpt);
  document.getElementById('chatgpt-new-chat')?.addEventListener('click', () => {
    chatgptMessages = [];
    saveChatGptHistory();
    renderChatGptMessages();
  });
  document.getElementById('chatgpt-export')?.addEventListener('click', () => {
    exportChatAsMarkdown('ChatGPT 对话', chatgptMessages);
  });
  document.getElementById('chatgpt-send')?.addEventListener('click', sendChatGptMessage);

  const input = document.getElementById('chatgpt-input');
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatGptMessage();
    }
  });
  input?.addEventListener('input', autoResizeChatGptInput);

  document.querySelectorAll('#chatgpt-suggestions .chatgpt-suggestion').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!input) return;
      input.value = btn.dataset.prompt || '';
      autoResizeChatGptInput();
      input.focus();
    });
  });
}

function autoResizeChatGptInput() {
  const input = document.getElementById('chatgpt-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}

function updateChatGptConnectUI() {
  const connect = document.getElementById('chatgpt-connect');
  const messages = document.getElementById('chatgpt-messages');
  const footer = document.getElementById('chatgpt-footer');
  const disconnectBtn = document.getElementById('chatgpt-disconnect');
  const input = document.getElementById('chatgpt-input');
  const sendBtn = document.getElementById('chatgpt-send');

  if (connect) connect.classList.toggle('hidden', chatgptConnected);
  if (messages) messages.classList.toggle('hidden', !chatgptConnected);
  if (footer) footer.classList.toggle('hidden', !chatgptConnected);
  if (disconnectBtn) disconnectBtn.classList.toggle('hidden', !chatgptConnected);
  if (input) input.disabled = !chatgptConnected || chatgptTyping;
  if (sendBtn) sendBtn.disabled = !chatgptConnected || chatgptTyping;
}

async function refreshChatGptAccount() {
  try {
    const data = await api('/chatgpt/account');
    chatgptConnected = Boolean(data.connected);
    const modelSelect = document.getElementById('chatgpt-model');
    if (modelSelect && data.model) {
      modelSelect.value = data.model;
      modelSelect.disabled = !chatgptConnected;
    }
  } catch {
    chatgptConnected = false;
  }
  updateChatGptConnectUI();
  renderChatGptMessages();
}

async function saveChatGptApiKey() {
  const input = document.getElementById('chatgpt-api-key-input');
  const key = normalizeChatGptApiKey(input?.value);
  if (!key) {
    const msg = '请输入 API Key（应以 sk- 开头）';
    showChatGptApiKeyError(msg);
    input?.focus();
    return;
  }
  showChatGptApiKeyError('');
  setChatGptConnectLoading(true);
  try {
    await api('/chatgpt/api-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: key }),
    });
    if (input) input.value = '';
    await refreshChatGptAccount();
    await loadChatGptModels();
    renderChatGptMessages();
  } catch (e) {
    const msg = e?.message || '连接失败';
    showChatGptApiKeyError(msg);
    if (typeof showAlert === 'function') await showAlert(msg);
  } finally {
    setChatGptConnectLoading(false);
  }
}

async function disconnectChatGpt() {
  if (!(await showConfirm('确定断开 OpenAI API Key 连接？'))) return;
  try {
    await api('/chatgpt/api-key', { method: 'DELETE' });
    await refreshChatGptAccount();
  } catch (e) {
    await showAlert(`断开失败: ${e.message}`);
  }
}

async function loadChatGptModels() {
  const select = document.getElementById('chatgpt-model');
  if (!select || !chatgptConnected) return;
  try {
    const data = await api('/chatgpt/models');
    const models = data.models || [];
    const account = await api('/chatgpt/account');
    select.innerHTML = models.map((m) =>
      `<option value="${escapeAttr(m)}">${escapeHtml(m)}</option>`
    ).join('');
    if (account.model && models.includes(account.model)) select.value = account.model;
    select.onchange = () => saveChatGptModel(select.value);
  } catch {
    /* keep defaults */
  }
}

function renderChatGptMessages() {
  const container = document.getElementById('chatgpt-messages');
  if (!container) return;

  if (!chatgptConnected) return;

  if (!chatgptMessages.length && !chatgptTyping) {
    container.innerHTML = `
      <div class="chatgpt-welcome">
        <h3>ChatGPT</h3>
        <p>使用 OpenAI API Key 在页面内对话。对话历史保存在当前账号下，切换项目不会丢失。</p>
        <div id="chatgpt-suggestions" class="chatgpt-suggestions">
          <button type="button" class="chatgpt-suggestion" data-prompt="用三句话介绍 TypeScript 的优势">TypeScript 简介</button>
          <button type="button" class="chatgpt-suggestion" data-prompt="帮我写一个 Python 读取 JSON 文件的示例">Python 读 JSON</button>
          <button type="button" class="chatgpt-suggestion" data-prompt="解释 REST API 与 GraphQL 的区别">REST vs GraphQL</button>
        </div>
      </div>`;
    document.querySelectorAll('#chatgpt-suggestions .chatgpt-suggestion').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById('chatgpt-input');
        if (!input) return;
        input.value = btn.dataset.prompt || '';
        autoResizeChatGptInput();
        input.focus();
      });
    });
    return;
  }

  container.innerHTML = chatgptMessages.map((msg) => {
    const roleLabel = msg.role === 'user'
      ? escapeHtml(typeof getChatUserRoleLabel === 'function' ? getChatUserRoleLabel() : 'You')
      : 'ChatGPT';
    return `
      <div class="chatgpt-message ${msg.role}" data-msg-id="${escapeAttr(msg.id || '')}">
        <span class="chatgpt-message-role">${roleLabel}</span>
        <div class="chatgpt-bubble">${escapeHtml(msg.content || '')}</div>
      </div>`;
  }).join('');
  container.scrollTop = container.scrollHeight;
}

function updateStreamingChatGptBubble(text) {
  const container = document.getElementById('chatgpt-messages');
  const last = chatgptMessages[chatgptMessages.length - 1];
  if (!container || !last || last.role !== 'assistant') return;
  const bubble = container.querySelector(`[data-msg-id="${last.id}"] .chatgpt-bubble`);
  if (bubble) bubble.textContent = text;
  container.scrollTop = container.scrollHeight;
}

async function streamChatGpt(message, newSession) {
  const token = getSessionToken();
  const modelSelect = document.getElementById('chatgpt-model');
  const model = modelSelect?.value || '';
  const history = newSession ? [] : chatgptMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role, content: m.content }));

  const res = await fetch(`${API}/chatgpt/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-DevTool-Session': token } : {}),
    },
    body: JSON.stringify({
      message,
      history,
      model: model || null,
      new_session: newSession,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('无法读取响应流');

  const decoder = new TextDecoder();
  let buffer = '';
  let assistantText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonText = trimmed.slice(5).trim();
      if (!jsonText) continue;
      try {
        const payload = JSON.parse(jsonText);
        if (payload.type === 'delta' && payload.text) {
          assistantText += payload.text;
          const last = chatgptMessages[chatgptMessages.length - 1];
          if (last?.role === 'assistant') last.content = assistantText;
          updateStreamingChatGptBubble(assistantText);
        } else if (payload.type === 'error') {
          throw new Error(payload.message || 'ChatGPT 对话失败');
        }
      } catch (parseErr) {
        if (parseErr instanceof SyntaxError) continue;
        throw parseErr;
      }
    }
  }

  return assistantText;
}

async function sendChatGptMessage() {
  if (chatgptTyping || !chatgptConnected) return;
  const input = document.getElementById('chatgpt-input');
  const text = input?.value.trim();
  if (!text) return;

  chatgptMessages.push({
    id: `u-${Date.now()}`,
    role: 'user',
    content: text,
  });
  chatgptMessages.push({
    id: `a-${Date.now()}`,
    role: 'assistant',
    content: '',
  });
  if (input) {
    input.value = '';
    autoResizeChatGptInput();
  }

  chatgptTyping = true;
  updateChatGptConnectUI();
  renderChatGptMessages();

  try {
    await streamChatGpt(text, false);
    await saveChatGptHistory();
  } catch (e) {
    const last = chatgptMessages[chatgptMessages.length - 1];
    if (last?.role === 'assistant' && !last.content) {
      chatgptMessages.pop();
    }
    await showAlert(`发送失败: ${e.message}`);
  } finally {
    chatgptTyping = false;
    updateChatGptConnectUI();
    renderChatGptMessages();
    await saveChatGptHistory();
  }
}

async function initChatGptPage() {
  bindChatGptPageEvents();
  await loadChatGptHistory();
  await refreshChatGptAccount();
  if (chatgptConnected) await loadChatGptModels();
  renderChatGptMessages();
}

bindChatGptPageEvents();
window.initChatGptPage = initChatGptPage;

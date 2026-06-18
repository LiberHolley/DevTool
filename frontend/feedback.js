/** 用户反馈：经中心服务器 SMTP 发送，每日限额登录时同步并本地缓存 */

const FEEDBACK_STORAGE = {
  limit: 'devtools_feedback_daily_limit',
  used: 'devtools_feedback_used_today',
  date: 'devtools_feedback_usage_date',
};

const FEEDBACK_MAX_LEN = 8000;

function feedbackToday() {
  return new Date().toISOString().slice(0, 10);
}

function cacheFeedbackStatus(data) {
  if (!data || typeof data !== 'object') return;
  const limit = Number(data.daily_limit);
  const used = Number(data.used_today);
  if (Number.isFinite(limit) && limit > 0) {
    localStorage.setItem(FEEDBACK_STORAGE.limit, String(limit));
  }
  if (Number.isFinite(used) && used >= 0) {
    localStorage.setItem(FEEDBACK_STORAGE.used, String(used));
  }
  localStorage.setItem(FEEDBACK_STORAGE.date, data.date || feedbackToday());
}

function getCachedFeedbackStatus() {
  const today = feedbackToday();
  const storedDate = localStorage.getItem(FEEDBACK_STORAGE.date) || '';
  const limit = parseInt(localStorage.getItem(FEEDBACK_STORAGE.limit) || '10', 10) || 10;
  let used = parseInt(localStorage.getItem(FEEDBACK_STORAGE.used) || '0', 10) || 0;
  if (storedDate !== today) used = 0;
  return {
    daily_limit: limit,
    used_today: used,
    remaining: Math.max(0, limit - used),
    date: today,
  };
}

function canSendFeedback() {
  return getCachedFeedbackStatus().remaining > 0;
}

function tFeedback(key, fallback, vars) {
  if (typeof t === 'function') return t(key, vars, fallback);
  let text = fallback;
  if (vars && typeof text === 'string') {
    Object.entries(vars).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }
  return text;
}

function setFeedbackStatus(text, isError) {
  const el = document.getElementById('feedback-status');
  if (!el) return;
  if (!text) {
    el.textContent = '';
    el.classList.add('hidden');
    el.classList.remove('is-error');
    return;
  }
  el.textContent = text;
  el.classList.remove('hidden');
  el.classList.toggle('is-error', Boolean(isError));
}

function updateFeedbackQuotaHint(status) {
  const hint = document.getElementById('feedback-quota-hint');
  const submitBtn = document.getElementById('feedback-submit-btn');
  const textarea = document.getElementById('feedback-message');
  const s = status || getCachedFeedbackStatus();
  if (hint) {
    hint.textContent = tFeedback(
      'feedback.quota',
      '今日还可发送 {remaining} / {limit} 条',
      { remaining: s.remaining, limit: s.daily_limit },
    );
    hint.classList.toggle('is-error', s.remaining <= 0);
  }
  const disabled = s.remaining <= 0;
  if (submitBtn) submitBtn.disabled = disabled;
  if (textarea) textarea.disabled = disabled;
}

async function loadFeedbackStatus() {
  try {
    const data = await api('/feedback/status');
    cacheFeedbackStatus(data);
    updateFeedbackQuotaHint(data);
    return data;
  } catch (err) {
    console.warn('加载反馈限额失败:', err);
    const cached = getCachedFeedbackStatus();
    updateFeedbackQuotaHint(cached);
    return cached;
  }
}

async function refreshFeedbackPanel() {
  await loadFeedbackStatus();
  setFeedbackStatus('', false);
  const textarea = document.getElementById('feedback-message');
  if (textarea && !textarea.disabled) textarea.value = '';
}

async function submitFeedback(message) {
  const trimmed = (message || '').trim();
  if (!trimmed) {
    throw new Error(tFeedback('feedback.empty', '反馈内容不能为空'));
  }
  if (trimmed.length > FEEDBACK_MAX_LEN) {
    throw new Error(tFeedback('feedback.tooLong', `反馈内容不能超过 ${FEEDBACK_MAX_LEN} 个字符`, { max: FEEDBACK_MAX_LEN }));
  }
  if (!canSendFeedback()) {
    const s = getCachedFeedbackStatus();
    throw new Error(tFeedback('feedback.limitReached', '今日反馈已达上限（{limit} 条），请明天再试', { limit: s.daily_limit }));
  }

  const data = await api('/feedback', {
    method: 'POST',
    body: JSON.stringify({ message: trimmed }),
  });
  cacheFeedbackStatus(data);
  updateFeedbackQuotaHint(data);
  return data;
}

function bindFeedbackForm() {
  const form = document.getElementById('feedback-form');
  if (!form || form.dataset.bound === '1') return;
  form.dataset.bound = '1';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const textarea = document.getElementById('feedback-message');
    const submitBtn = document.getElementById('feedback-submit-btn');
    const message = textarea?.value || '';
    setFeedbackStatus('', false);
    if (submitBtn) submitBtn.disabled = true;
    try {
      await submitFeedback(message);
      if (textarea) textarea.value = '';
      setFeedbackStatus(tFeedback('feedback.sent', '反馈已发送，感谢你的意见！'), false);
    } catch (err) {
      setFeedbackStatus(err.message || tFeedback('feedback.sendFailed', '发送失败'), true);
      updateFeedbackQuotaHint();
    } finally {
      if (submitBtn && canSendFeedback()) submitBtn.disabled = false;
    }
  });
}

function initFeedback() {
  bindFeedbackForm();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initFeedback);
} else {
  initFeedback();
}

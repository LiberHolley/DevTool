// 统一应用弹窗（确认 / 提示 / 输入），风格与看板删除弹窗一致

let appDialogResolver = null;
let appDialogType = null;
let appDialogBound = false;

function getAppDialogEls() {
  return {
    modal: document.getElementById('app-dialog-modal'),
    title: document.getElementById('app-dialog-title'),
    message: document.getElementById('app-dialog-message'),
    inputWrap: document.getElementById('app-dialog-input-wrap'),
    inputLabel: document.getElementById('app-dialog-input-label'),
    input: document.getElementById('app-dialog-input'),
    error: document.getElementById('app-dialog-error'),
    actions: document.getElementById('app-dialog-actions'),
    form: document.getElementById('app-dialog-form'),
  };
}

function finishAppDialog(result) {
  const { modal } = getAppDialogEls();
  modal?.classList.add('hidden');
  const resolve = appDialogResolver;
  appDialogResolver = null;
  appDialogType = null;
  resolve?.(result);
}

function cancelAppDialog() {
  if (appDialogType === 'alert') finishAppDialog(undefined);
  else if (appDialogType === 'confirm') finishAppDialog(false);
  else finishAppDialog(null);
}

function submitAppDialog() {
  const { input, inputWrap, error } = getAppDialogEls();
  if (appDialogType === 'alert') {
    finishAppDialog(undefined);
    return;
  }
  if (appDialogType === 'confirm') {
    finishAppDialog(true);
    return;
  }
  const val = input?.value ?? '';
  const needsInput = inputWrap && !inputWrap.classList.contains('hidden');
  if (needsInput && input?.dataset.required === '1' && !val.trim()) {
    if (error) {
      error.textContent = '请输入内容';
      error.classList.remove('hidden');
    }
    return;
  }
  finishAppDialog(val);
}

function bindAppDialog() {
  if (appDialogBound) return;
  appDialogBound = true;

  document.querySelectorAll('[data-close-app-dialog]').forEach((el) => {
    el.addEventListener('click', cancelAppDialog);
  });

  getAppDialogEls().form?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitAppDialog();
  });

  getAppDialogEls().actions?.addEventListener('click', (e) => {
    if (e.target.closest('[data-app-dialog-cancel]')) {
      e.preventDefault();
      cancelAppDialog();
    }
  });
}

/**
 * @param {string|object} optionsOrMessage
 * @returns {Promise<any>}
 */
function showAppDialog(optionsOrMessage) {
  bindAppDialog();
  const options = typeof optionsOrMessage === 'string'
    ? { message: optionsOrMessage }
    : (optionsOrMessage || {});

  const {
    title = '提示',
    message = '',
    type = 'alert',
    defaultValue = '',
    placeholder = '',
    inputLabel = '',
    inputType = 'text',
    confirmText,
    cancelText = '取消',
    danger = false,
    required = false,
  } = options;

  return new Promise((resolve) => {
    if (appDialogResolver) cancelAppDialog();

    appDialogResolver = resolve;
    appDialogType = type;

    const els = getAppDialogEls();
    if (!els.modal) {
      finishAppDialog(type === 'confirm' ? false : type === 'prompt' ? null : undefined);
      return;
    }

    els.title.textContent = title;
    els.message.textContent = message;
    els.message.classList.toggle('hidden', !message);

    if (els.error) {
      els.error.textContent = '';
      els.error.classList.add('hidden');
    }

    const showInput = type === 'prompt';
    els.inputWrap?.classList.toggle('hidden', !showInput);
    if (els.inputLabel) {
      els.inputLabel.textContent = inputLabel || '内容';
      els.inputLabel.classList.toggle('hidden', !showInput || !inputLabel);
    }
    if (els.input) {
      els.input.type = inputType;
      els.input.value = defaultValue ?? '';
      els.input.placeholder = placeholder;
      els.input.dataset.required = required ? '1' : '0';
    }

    const okLabel = confirmText
      || (type === 'alert' ? '确定' : danger ? '确认删除' : '确定');
    const okClass = danger ? 'btn btn-danger' : 'btn btn-primary';
    const cancelHtml = type === 'alert'
      ? ''
      : `<button type="button" class="btn" data-app-dialog-cancel>${escapeHtml(cancelText)}</button>`;

    els.actions.innerHTML = `
      <button type="submit" class="${okClass}">${escapeHtml(okLabel)}</button>
      ${cancelHtml}
    `;

    els.modal.classList.remove('hidden');
    if (showInput) {
      els.input?.focus();
      els.input?.select();
    } else {
      els.actions.querySelector('button[type="submit"]')?.focus();
    }
  });
}

function showAlert(message, options = {}) {
  const opts = { ...options };
  if (typeof message === 'string') opts.message = message;
  return showAppDialog({
    ...opts,
    type: 'alert',
    title: opts.title || '提示',
    confirmText: opts.confirmText || opts.okText || '确定',
  });
}

function showConfirm(message, options = {}) {
  const opts = { ...options };
  if (typeof message === 'string') opts.message = message;
  return showAppDialog({
    ...opts,
    type: 'confirm',
    title: opts.title || '确认',
    confirmText: opts.confirmText || (opts.danger ? '确认' : '确定'),
  });
}

function showPrompt(message, defaultValue = '', options = {}) {
  const opts = { ...options };
  if (typeof message === 'string' && opts.message == null) opts.message = message;
  if (typeof defaultValue === 'string' && opts.defaultValue == null) opts.defaultValue = defaultValue;
  return showAppDialog({
    ...opts,
    type: 'prompt',
    title: opts.title || '输入',
    defaultValue: opts.defaultValue ?? '',
  });
}

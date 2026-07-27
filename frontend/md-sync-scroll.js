// Markdown 编辑区与预览区同步滚动（按源文档行号映射）

function getOffsetTopWithin(el, container) {
  let top = 0;
  let node = el;
  while (node && node !== container) {
    top += node.offsetTop;
    node = node.parentElement;
  }
  return top;
}

function findMdAnchorForLine(previewEl, line) {
  const exact = previewEl.querySelector(`[data-md-line="${line}"]`);
  if (exact) return exact;
  const anchors = previewEl.querySelectorAll('[data-md-line]');
  let best = null;
  let bestLine = -1;
  anchors.forEach((el) => {
    const l = parseInt(el.getAttribute('data-md-line'), 10);
    if (!Number.isNaN(l) && l <= line && l >= bestLine) {
      bestLine = l;
      best = el;
    }
  });
  return best;
}

function scrollPreviewToLine(previewEl, line) {
  if (!previewEl) return;
  const anchor = findMdAnchorForLine(previewEl, line);
  if (anchor) {
    previewEl.scrollTop = getOffsetTopWithin(anchor, previewEl);
    return;
  }
  const max = previewEl.scrollHeight - previewEl.clientHeight;
  if (max <= 0) return;
  const anchors = previewEl.querySelectorAll('[data-md-line]');
  if (!anchors.length) return;
  const lastLine = parseInt(anchors[anchors.length - 1].getAttribute('data-md-line'), 10) || 0;
  if (lastLine <= 0) return;
  previewEl.scrollTop = (line / lastLine) * max;
}

function getPreviewTopLine(previewEl) {
  const scrollTop = previewEl.scrollTop;
  const anchors = previewEl.querySelectorAll('[data-md-line]');
  let line = 0;
  for (const el of anchors) {
    if (getOffsetTopWithin(el, previewEl) <= scrollTop + 2) {
      const l = parseInt(el.getAttribute('data-md-line'), 10);
      if (!Number.isNaN(l)) line = l;
    } else break;
  }
  return line;
}

function getTextareaTopLine(textarea) {
  const style = getComputedStyle(textarea);
  const padTop = parseFloat(style.paddingTop) || 0;
  const lineHeight = parseFloat(style.lineHeight);
  if (lineHeight > 0) {
    const totalLines = (textarea.value.match(/\n/g)?.length || 0) + 1;
    const approx = Math.max(0, Math.floor((textarea.scrollTop + padTop) / lineHeight));
    return Math.min(approx, totalLines - 1);
  }
  return 0;
}

function scrollTextareaToLine(textarea, line) {
  const style = getComputedStyle(textarea);
  const lineHeight = parseFloat(style.lineHeight) || 20;
  const padTop = parseFloat(style.paddingTop) || 0;
  textarea.scrollTop = Math.max(0, line * lineHeight - padTop);
}

function textareaMarkdownScrollSide(textarea) {
  return {
    getTopLine() {
      return getTextareaTopLine(textarea);
    },
    scrollToLine(line) {
      scrollTextareaToLine(textarea, line);
    },
    onScroll(handler) {
      const fn = () => handler(getTextareaTopLine(textarea));
      textarea.addEventListener('scroll', fn, { passive: true });
      return () => textarea.removeEventListener('scroll', fn);
    },
  };
}

function monacoMarkdownScrollSide(editor) {
  return {
    getTopLine() {
      const range = editor.getVisibleRanges()[0];
      return range ? range.startLineNumber - 1 : 0;
    },
    scrollToLine(line) {
      editor.revealLineNearTop(Math.max(1, line + 1));
    },
    onScroll(handler) {
      const sub = editor.onDidScrollChange(() => {
        const range = editor.getVisibleRanges()[0];
        if (range) handler(range.startLineNumber - 1);
      });
      return () => sub.dispose();
    },
  };
}

function bindMarkdownSplitSyncScroll({ editorSide, previewEl, isEnabled }) {
  if (!editorSide || !previewEl) return () => {};

  let locked = null;
  const release = () => requestAnimationFrame(() => { locked = null; });

  const onPreviewScroll = () => {
    if (locked === 'editor' || isEnabled && !isEnabled()) return;
    locked = 'preview';
    editorSide.scrollToLine(getPreviewTopLine(previewEl));
    release();
  };

  const offEditor = editorSide.onScroll((line) => {
    if (locked === 'preview' || isEnabled && !isEnabled()) return;
    locked = 'editor';
    scrollPreviewToLine(previewEl, line);
    release();
  });

  previewEl.addEventListener('scroll', onPreviewScroll, { passive: true });

  return () => {
    offEditor?.();
    previewEl.removeEventListener('scroll', onPreviewScroll);
  };
}

function syncMarkdownPreviewFromEditor(editorSide, previewEl) {
  if (!editorSide || !previewEl) return;
  scrollPreviewToLine(previewEl, editorSide.getTopLine());
}

window.bindMarkdownSplitSyncScroll = bindMarkdownSplitSyncScroll;
window.syncMarkdownPreviewFromEditor = syncMarkdownPreviewFromEditor;
window.textareaMarkdownScrollSide = textareaMarkdownScrollSide;
window.monacoMarkdownScrollSide = monacoMarkdownScrollSide;

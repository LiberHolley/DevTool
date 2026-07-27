// Markdown 编辑器辅助：回车续行、列表缩进等（用于笔记 textarea）

function normalizeMdLines(text) {
  return text.replace(/\r\n/g, '\n').split('\n');
}

function isInFencedCodeBlock(lines, lineIndex) {
  let inCode = false;
  for (let i = 0; i <= lineIndex; i += 1) {
    if (/^\s*```/.test(lines[i])) inCode = !inCode;
  }
  return inCode;
}

function getTextareaLineRange(value, pos) {
  const lineStart = value.lastIndexOf('\n', pos - 1) + 1;
  const nextBreak = value.indexOf('\n', pos);
  const lineEnd = nextBreak === -1 ? value.length : nextBreak;
  return { lineStart, lineEnd };
}

function applyTextareaEdit(textarea, start, end, insert, cursorPos) {
  const { value } = textarea;
  textarea.value = value.slice(0, start) + insert + value.slice(end);
  const pos = cursorPos == null ? start + insert.length : cursorPos;
  textarea.selectionStart = pos;
  textarea.selectionEnd = pos;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function parseMarkdownLine(line) {
  const task = line.match(/^(\s*)([-*+])\s+\[([ xX])\]\s*(.*)$/);
  if (task) {
    return {
      kind: 'task',
      indent: task[1],
      marker: task[2],
      checked: task[3],
      content: task[4],
    };
  }

  const ordered = line.match(/^(\s*)(\d+)([.)])\s*(.*)$/);
  if (ordered) {
    return {
      kind: 'ordered',
      indent: ordered[1],
      number: parseInt(ordered[2], 10),
      delimiter: ordered[3],
      content: ordered[4],
    };
  }

  const bullet = line.match(/^(\s*)([-*+])\s+(.*)$/);
  if (bullet) {
    return {
      kind: 'bullet',
      indent: bullet[1],
      marker: bullet[2],
      content: bullet[3],
    };
  }

  const quote = line.match(/^((?:>\s*)+)(.*)$/);
  if (quote) {
    return {
      kind: 'quote',
      prefix: quote[1],
      content: quote[2],
    };
  }

  const heading = line.match(/^(#{1,6}\s+)(.*)$/);
  if (heading) {
    return {
      kind: 'heading',
      prefix: heading[1],
      content: heading[2],
    };
  }

  const code = line.match(/^(\t|\s{4,})(.*)$/);
  if (code) {
    return {
      kind: 'code',
      indent: code[1],
      content: code[2],
    };
  }

  return { kind: 'text', content: line };
}

function isEmptyListContent(parsed) {
  if (!parsed || parsed.kind === 'text' || parsed.kind === 'heading') return false;
  if (parsed.kind === 'quote') return !parsed.content.trim();
  if (parsed.kind === 'code') return !parsed.content.trim();
  return !parsed.content.trim();
}

function listPrefix(parsed) {
  if (parsed.kind === 'task') {
    return `${parsed.indent}${parsed.marker} [${parsed.checked}] `;
  }
  if (parsed.kind === 'ordered') {
    return `${parsed.indent}${parsed.number}${parsed.delimiter} `;
  }
  if (parsed.kind === 'bullet') {
    return `${parsed.indent}${parsed.marker} `;
  }
  return '';
}

function outdentListLine(parsed) {
  const indent = parsed.indent || '';
  if (indent.length >= 2) {
    const nextIndent = indent.slice(2);
    if (parsed.kind === 'task') {
      return `${nextIndent}${parsed.marker} [ ] `;
    }
    if (parsed.kind === 'ordered') {
      return `${nextIndent}1${parsed.delimiter} `;
    }
    if (parsed.kind === 'bullet') {
      return `${nextIndent}${parsed.marker} `;
    }
  }
  return '';
}

function continueListLine(parsed) {
  if (parsed.kind === 'task') {
    return `${parsed.indent}${parsed.marker} [ ] `;
  }
  if (parsed.kind === 'ordered') {
    return `${parsed.indent}${parsed.number + 1}${parsed.delimiter} `;
  }
  if (parsed.kind === 'bullet') {
    return `${parsed.indent}${parsed.marker} `;
  }
  if (parsed.kind === 'quote') {
    return parsed.prefix;
  }
  if (parsed.kind === 'code') {
    return parsed.indent;
  }
  return null;
}

function computeMarkdownEnterAction(value, cursorPos) {
  const lines = normalizeMdLines(value);
  const lineIndex = value.slice(0, cursorPos).split('\n').length - 1;
  const { lineStart, lineEnd } = getTextareaLineRange(value, cursorPos);
  const currentLine = value.slice(lineStart, lineEnd);

  if (isInFencedCodeBlock(lines, lineIndex)) return null;

  const parsed = parseMarkdownLine(currentLine);
  const controllable = ['task', 'ordered', 'bullet', 'quote', 'code', 'heading'].includes(parsed.kind);
  if (!controllable) return null;

  if (isEmptyListContent(parsed)) {
    if (parsed.kind === 'quote') {
      return { type: 'replace-line', lineStart, lineEnd, text: '', cursor: lineStart };
    }
    if (parsed.kind === 'code') {
      const shorter = parsed.indent.length > 1 ? parsed.indent.slice(1) : '';
      return { type: 'replace-line', lineStart, lineEnd, text: shorter, cursor: lineStart + shorter.length };
    }
    if (parsed.kind === 'heading') {
      return { type: 'replace-line', lineStart, lineEnd, text: '', cursor: lineStart };
    }
    const outdented = outdentListLine(parsed);
    return { type: 'replace-line', lineStart, lineEnd, text: outdented, cursor: lineStart + outdented.length };
  }

  const nextPrefix = continueListLine(parsed);
  if (!nextPrefix) return null;

  return {
    type: 'insert',
    start: cursorPos,
    end: cursorPos,
    text: `\n${nextPrefix}`,
    cursor: cursorPos + 1 + nextPrefix.length,
  };
}

function computeMarkdownTabAction(value, cursorPos, shiftKey) {
  const { lineStart, lineEnd } = getTextareaLineRange(value, cursorPos);
  const currentLine = value.slice(lineStart, lineEnd);
  const parsed = parseMarkdownLine(currentLine);
  const listKinds = ['task', 'ordered', 'bullet'];
  if (!listKinds.includes(parsed.kind)) return null;

  if (shiftKey) {
    const indent = parsed.indent || '';
    if (indent.length < 2) return null;
    const nextLine = `${indent.slice(2)}${listPrefix(parsed).slice(indent.length)}${parsed.content}`;
    return {
      type: 'replace-line',
      lineStart,
      lineEnd,
      text: nextLine,
      cursor: lineStart + Math.max(0, cursorPos - lineStart - 2),
    };
  }

  const nextLine = `  ${currentLine}`;
  return {
    type: 'replace-line',
    lineStart,
    lineEnd,
    text: nextLine,
    cursor: lineStart + (cursorPos - lineStart) + 2,
  };
}

function computeMarkdownBackspaceAction(value, cursorPos) {
  if (cursorPos === 0) return null;
  const { lineStart, lineEnd } = getTextareaLineRange(value, cursorPos);
  if (cursorPos !== lineEnd) return null;

  const currentLine = value.slice(lineStart, lineEnd);
  const parsed = parseMarkdownLine(currentLine);

  if (parsed.kind === 'quote' && !parsed.content.trim()) {
    return { type: 'replace-line', lineStart, lineEnd, text: '', cursor: lineStart };
  }
  if (parsed.kind === 'heading' && !parsed.content.trim()) {
    return { type: 'replace-line', lineStart, lineEnd, text: '', cursor: lineStart };
  }

  const prefix = listPrefix(parsed);
  if (!prefix || parsed.content.trim()) return null;
  if (currentLine !== prefix.trimEnd() && currentLine !== prefix) return null;

  return { type: 'replace-line', lineStart, lineEnd, text: parsed.indent || '', cursor: lineStart + (parsed.indent?.length || 0) };
}

function applyMarkdownEditorAction(textarea, action) {
  if (!action) return false;
  if (action.type === 'replace-line') {
    applyTextareaEdit(textarea, action.lineStart, action.lineEnd, action.text, action.cursor);
    return true;
  }
  if (action.type === 'insert') {
    applyTextareaEdit(textarea, action.start, action.end, action.text, action.cursor);
    return true;
  }
  return false;
}

function normalizeMdShortcutKey(key) {
  const k = String(key || '').toLowerCase();
  const map = {
    '~': '`',
  };
  return map[k] || k;
}

const MD_FORMAT_SHORTCUTS = [
  { ctrl: true, shift: false, alt: false, key: 'b', action: 'bold' },
  { ctrl: true, shift: false, alt: false, key: 'i', action: 'italic' },
  { ctrl: true, shift: false, alt: false, key: 'k', action: 'link' },
  { ctrl: true, shift: false, alt: false, key: '`', action: 'code' },
];

function getMarkdownFormatShortcut(e) {
  if (!e || e.isComposing) return null;
  const ctrl = e.ctrlKey || e.metaKey;
  if (!ctrl || e.altKey) return null;
  const key = normalizeMdShortcutKey(e.key);
  return MD_FORMAT_SHORTCUTS.find((item) => (
    item.ctrl === ctrl
    && item.shift === e.shiftKey
    && item.alt === e.altKey
    && item.key === key
  )) || null;
}

function isMarkdownEditorTextarea(el) {
  return Boolean(el && el.tagName === 'TEXTAREA' && el.dataset.mdEditorBound === '1');
}

function markdownEditorHandlesKeydown(e) {
  if (!isMarkdownEditorTextarea(e.target)) return false;
  return Boolean(getMarkdownFormatShortcut(e));
}

function applyMarkdownInlineWrap(textarea, marker, placeholder) {
  const { value, selectionStart: start, selectionEnd: end } = textarea;
  const selected = value.slice(start, end);
  const before = value.slice(Math.max(0, start - marker.length), start);
  const after = value.slice(end, end + marker.length);

  if (selected && before === marker && after === marker) {
    applyTextareaEdit(textarea, start - marker.length, end + marker.length, selected, start - marker.length);
    return;
  }

  const text = selected || placeholder;
  const insert = `${marker}${text}${marker}`;
  applyTextareaEdit(textarea, start, end, insert, start + insert.length);

  if (!selected) {
    const innerStart = start + marker.length;
    textarea.selectionStart = innerStart;
    textarea.selectionEnd = innerStart + placeholder.length;
  }
}

function applyMarkdownLink(textarea) {
  const { value, selectionStart: start, selectionEnd: end } = textarea;
  const selected = value.slice(start, end);
  const label = selected || 'text';
  const insert = `[${label}](url)`;
  applyTextareaEdit(textarea, start, end, insert, start + insert.length);

  const urlStart = start + label.length + 3;
  textarea.selectionStart = urlStart;
  textarea.selectionEnd = urlStart + 3;
}

function handleMarkdownFormatShortcut(e, textarea) {
  const shortcut = getMarkdownFormatShortcut(e);
  if (!shortcut) return false;

  e.preventDefault();
  e.stopPropagation();

  switch (shortcut.action) {
    case 'bold':
      applyMarkdownInlineWrap(textarea, '**', 'bold');
      break;
    case 'italic':
      applyMarkdownInlineWrap(textarea, '*', 'italic');
      break;
    case 'link':
      applyMarkdownLink(textarea);
      break;
    case 'code':
      applyMarkdownInlineWrap(textarea, '`', 'code');
      break;
    default:
      return false;
  }
  return true;
}

function handleMarkdownEditorKeydown(e, textarea) {
  if (!textarea || textarea.disabled || textarea.readOnly) return false;

  if (handleMarkdownFormatShortcut(e, textarea)) return true;

  const { selectionStart, selectionEnd } = textarea;
  if (selectionStart !== selectionEnd) return false;

  if (e.key === 'Enter' && !e.isComposing) {
    if (e.shiftKey) return false;
    const action = computeMarkdownEnterAction(textarea.value, selectionStart);
    if (!action) return false;
    e.preventDefault();
    applyMarkdownEditorAction(textarea, action);
    return true;
  }

  if (e.key === 'Tab' && !e.isComposing) {
    const action = computeMarkdownTabAction(textarea.value, selectionStart, e.shiftKey);
    if (!action) return false;
    e.preventDefault();
    applyMarkdownEditorAction(textarea, action);
    return true;
  }

  if (e.key === 'Backspace' && !e.isComposing) {
    const action = computeMarkdownBackspaceAction(textarea.value, selectionStart);
    if (!action) return false;
    e.preventDefault();
    applyMarkdownEditorAction(textarea, action);
    return true;
  }

  return false;
}

function bindMarkdownEditor(textarea) {
  if (!textarea || textarea.dataset.mdEditorBound === '1') return;
  textarea.dataset.mdEditorBound = '1';
  textarea.addEventListener('keydown', (e) => {
    handleMarkdownEditorKeydown(e, textarea);
  });
}

window.isMarkdownEditorTextarea = isMarkdownEditorTextarea;
window.markdownEditorHandlesKeydown = markdownEditorHandlesKeydown;

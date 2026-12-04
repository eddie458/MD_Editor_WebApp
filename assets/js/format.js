// Pretty and compact JSON and XML. Both work on the text itself, so numbers, escapes, quotes
// and the order of keys and attributes stay exactly as written.

/** Line and column of a character position, counting from 1. */
function lineCol(text, pos) {
  const before = text.slice(0, pos);
  const line = before.split('\n').length;
  return { line, col: pos - before.lastIndexOf('\n') };
}

function jsonError(text, err) {
  const message = String(err?.message || err);
  const at = /at position (\d+)/.exec(message);
  if (at) {
    const { line, col } = lineCol(text, Number(at[1]));
    return new Error(`This isn’t valid JSON (line ${line}, column ${col}): ${message.replace(/^JSON\.parse: /, '').replace(/ in JSON at position \d+.*$/, '')}.`);
  }
  return new Error(`This isn’t valid JSON: ${message.replace(/^JSON\.parse: /, '')}`);
}

/**
 * Re-indent JSON (indent: a number of spaces or '\t'; 0 makes it compact). Throws an Error
 * that says where the JSON is broken.
 */
export function formatJson(input, indent = 2) {
  const text = input.replace(/^﻿/, '');
  try {
    JSON.parse(text);
  } catch (err) {
    throw jsonError(text, err);
  }
  const unit = indent === '\t' ? '\t' : ' '.repeat(indent);
  const compact = indent === 0;
  let out = '';
  let level = 0;
  const newline = () => (compact ? '' : `\n${unit.repeat(level)}`);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '{' || c === '[') {
      let j = i + 1;
      while (/\s/.test(text[j] || '')) j++;
      if (text[j] === (c === '{' ? '}' : ']')) {
        out += c + text[j];
        i = j;
      } else {
        level++;
        out += c + newline();
      }
    } else if (c === '}' || c === ']') {
      level--;
      out += newline() + c;
    } else if (c === ',') {
      out += c + newline();
    } else if (c === ':') {
      out += compact ? ':' : ': ';
    } else if (!/\s/.test(c)) {
      out += c;
    }
  }
  return out;
}

// ------------------------------------------------------------------ XML

const XML_TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>|<\/[^>]+>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/gi;

function tokenize(text) {
  const tokens = [];
  for (const match of text.matchAll(XML_TOKEN)) {
    const value = match[0];
    let type = 'other';
    if (value[0] !== '<') type = 'text';
    else if (value.startsWith('</')) type = 'close';
    else if (/^<[!?]/.test(value)) type = 'other';
    else if (/\/\s*>$/.test(value)) type = 'empty';
    else type = 'open';
    tokens.push({ type, value });
  }
  return tokens;
}

function checkXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const error = doc.querySelector('parsererror');
  if (error) {
    const detail = (error.querySelector('div')?.textContent || error.textContent || '').trim().split('\n')[0];
    throw new Error(`This isn’t valid XML: ${detail || 'the markup is broken.'}`);
  }
}

/** Re-indent XML (indent: spaces or '\t'). Text inside an element that holds only text stays on its line. */
export function formatXml(input, indent = 2) {
  const text = input.replace(/^﻿/, '').trim();
  checkXml(text);
  const unit = indent === '\t' ? '\t' : ' '.repeat(indent);
  const tokens = tokenize(text);
  const lines = [];
  let level = 0;
  const pad = () => unit.repeat(level);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'text') {
      const value = t.value.trim();
      if (value) lines.push(pad() + value);
    } else if (t.type === 'open') {
      const next = tokens[i + 1];
      const after = tokens[i + 2];
      if (next?.type === 'close') {
        lines.push(pad() + t.value + next.value);
        i++;
      } else if (next?.type === 'text' && after?.type === 'close') {
        lines.push(pad() + t.value + next.value.trim() + after.value);
        i += 2;
      } else {
        lines.push(pad() + t.value);
        level++;
      }
    } else if (t.type === 'close') {
      level = Math.max(0, level - 1);
      lines.push(pad() + t.value);
    } else {
      lines.push(pad() + t.value);
    }
  }
  return lines.join('\n');
}

/** XML without the line breaks and indents between tags. */
export function compactXml(input) {
  const text = input.replace(/^﻿/, '').trim();
  checkXml(text);
  return tokenize(text).map((t) => (t.type === 'text' && !t.value.trim() ? '' : t.value)).join('');
}

// Copy code as an image: the code is drawn with its colors on a canvas and the picture goes
// to the clipboard as a PNG (or is downloaded, where the browser can't copy pictures).
import { toast } from './ui.js';
import { downloadBytes } from './files.js';

const MAX_LINES = 400;
const MAX_WIDTH = 2400;
const PAD = 28;

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Draw lines of colored text. lines: [[{ text, color, bold, italic }]]; returns a PNG Blob.
 * options: font (CSS family), size (px), title (shown in the window bar), dark, tabSize.
 */
async function drawCode(lines, { font, size = 14, title = '', dark = false, tabSize = 4 }) {
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const lineHeight = Math.round(size * 1.55);
  const shown = lines.slice(0, MAX_LINES);
  const cut = lines.length > MAX_LINES;
  try {
    await document.fonts.load(`${size}px ${font}`);
  } catch {
    // Draw with whatever font is ready.
  }
  const measure = document.createElement('canvas').getContext('2d');
  const fontFor = (part) => `${part.italic ? 'italic ' : ''}${part.bold ? '700 ' : ''}${size}px ${font}`;
  const expand = (text, column) => text.replace(/\t/g, () => ' '.repeat(tabSize - (column % tabSize || 0)));
  let width = 0;
  for (const line of shown) {
    let w = 0;
    let column = 0;
    for (const part of line) {
      const text = expand(part.text, column);
      column += text.length;
      measure.font = fontFor(part);
      w += measure.measureText(text).width;
    }
    width = Math.max(width, w);
  }
  const bar = 34;
  const cardWidth = Math.ceil(Math.min(MAX_WIDTH, Math.max(320, width + PAD * 2)));
  const cardHeight = bar + PAD + shown.length * lineHeight + (cut ? lineHeight : 0) + PAD - 8;
  const margin = 24;
  const canvas = document.createElement('canvas');
  canvas.width = (cardWidth + margin * 2) * scale;
  canvas.height = (cardHeight + margin * 2) * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Backdrop and window.
  const gradient = ctx.createLinearGradient(0, 0, cardWidth + margin * 2, cardHeight + margin * 2);
  gradient.addColorStop(0, dark ? '#283048' : '#c7d7fe');
  gradient.addColorStop(1, dark ? '#1c1f2b' : '#e4ecfd');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, cardWidth + margin * 2, cardHeight + margin * 2);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = dark ? '#17191e' : '#ffffff';
  ctx.beginPath();
  ctx.roundRect(margin, margin, cardWidth, cardHeight, 10);
  ctx.fill();
  ctx.restore();
  ['#ff5f57', '#febc2e', '#28c840'].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(margin + 18 + i * 18, margin + 17, 5.5, 0, Math.PI * 2);
    ctx.fill();
  });
  if (title) {
    ctx.fillStyle = dark ? '#a2a9b3' : '#59616b';
    ctx.font = `13px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(title, margin + cardWidth / 2, margin + 21, cardWidth - 140);
    ctx.textAlign = 'left';
  }

  // The code, clipped to the window.
  ctx.save();
  ctx.beginPath();
  ctx.rect(margin + PAD - 4, margin + bar, cardWidth - PAD * 2 + 8, cardHeight - bar);
  ctx.clip();
  ctx.textBaseline = 'middle';
  let y = margin + bar + PAD / 2 + lineHeight / 2;
  const fallbackColor = dark ? '#e4e6ea' : '#1f2328';
  for (const line of shown) {
    let x = margin + PAD;
    let column = 0;
    for (const part of line) {
      const text = expand(part.text, column);
      column += text.length;
      ctx.font = fontFor(part);
      ctx.fillStyle = part.color || fallbackColor;
      ctx.fillText(text, x, y);
      x += ctx.measureText(text).width;
    }
    y += lineHeight;
  }
  if (cut) {
    ctx.fillStyle = dark ? '#737b86' : '#8a919a';
    ctx.font = `italic ${size}px ${font}`;
    ctx.fillText(`… ${lines.length - MAX_LINES} more lines`, margin + PAD, y);
  }
  ctx.restore();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'));
}

/**
 * Put the picture on the clipboard. The clipboard write starts right away (Safari needs that
 * inside the click); the picture is drawn while it waits.
 */
async function deliver(blobPromise, fileName) {
  if (navigator.clipboard?.write && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      toast('Copied the code as a picture. Paste it where you like.', { type: 'success', timeout: 3000 });
      return;
    } catch {
      // Fall through to a download.
    }
  }
  try {
    const blob = await blobPromise;
    downloadBytes(new Uint8Array(await blob.arrayBuffer()), fileName, 'image/png');
    toast('This browser can’t copy pictures, so it was downloaded instead.', { timeout: 4000 });
  } catch (err) {
    toast(err.message || 'The picture could not be made.', { type: 'error' });
  }
}

/** Split DOM text into lines of colored parts, reading the colors the page shows. */
function linesFromDom(root) {
  const lines = [[]];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const style = getComputedStyle(node.parentElement);
    const look = { color: style.color, bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic' };
    node.textContent.split('\n').forEach((piece, i) => {
      if (i > 0) lines.push([]);
      if (piece) lines[lines.length - 1].push({ text: piece, ...look });
    });
  }
  while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();
  return lines;
}

/** A code block in the Read view. */
export function copyCodeBlockImage(codeEl, language = '') {
  const style = getComputedStyle(codeEl);
  const dark = document.documentElement.dataset.theme === 'dark';
  const blob = drawCode(linesFromDom(codeEl), {
    font: style.fontFamily,
    size: Math.max(12, Math.min(18, parseFloat(style.fontSize) || 14)),
    title: language || '',
    dark,
  });
  return deliver(blob, 'code.png');
}

/**
 * The selection (or all) of a CodeMirror editor. highlighter: the tok-* class highlighter
 * from cm.js; the colors come from the page's --tok-* values.
 */
export function copyEditorImage(cm, view, highlighter, { title = '', tabSize = 4 } = {}) {
  const { state } = view;
  const range = state.selection.main;
  const from = range.empty ? 0 : state.doc.lineAt(range.from).from;
  const to = range.empty ? state.doc.length : state.doc.lineAt(range.to).to;
  const text = state.sliceDoc(from, to).replace(/\s+$/, '');
  const colors = {};
  const colorFor = (classes) => {
    const cls = classes.split(' ').find((c) => c.startsWith('tok-'));
    if (!cls) return null;
    if (!(cls in colors)) colors[cls] = cssVar(`--${cls}`) || null;
    return colors[cls];
  };
  // Color every character, then gather runs of the same color line by line.
  const marks = new Array(text.length).fill(null);
  const tree = cm.ensureSyntaxTree(state, to, 1500) || cm.syntaxTree(state);
  cm.highlightTree(tree, highlighter, (start, end, classes) => {
    const color = colorFor(classes);
    const look = { color, italic: classes.includes('tok-comment') || classes.includes('tok-emphasis'), bold: classes.includes('tok-strong') || classes.includes('tok-heading') };
    for (let i = Math.max(start, from); i < Math.min(end, from + text.length); i++) marks[i - from] = look;
  }, from, to);
  const lines = [[]];
  let current = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') {
      lines.push([]);
      current = null;
      continue;
    }
    const look = marks[i] || {};
    const line = lines[lines.length - 1];
    if (current && current.color === look.color && current.bold === look.bold && current.italic === look.italic) {
      current.text += c;
    } else {
      current = { text: c, color: look.color || null, bold: !!look.bold, italic: !!look.italic };
      line.push(current);
    }
  }
  const style = getComputedStyle(view.contentDOM);
  const blob = drawCode(lines, {
    font: style.fontFamily,
    size: Math.max(12, Math.min(18, parseFloat(style.fontSize) || 14)),
    title,
    dark: document.documentElement.dataset.theme === 'dark',
    tabSize,
  });
  const base = (title || 'code').replace(/\.[^.]+$/, '');
  return deliver(blob, `${base}.png`);
}

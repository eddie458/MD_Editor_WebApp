// Math with KaTeX: $…$ inside a line and $$…$$ as a block, shown in the Read view, in
// printouts and in exports. KaTeX only typesets: commands that could link, load files or run
// anything (\href, \url, \includegraphics, \htmlClass…) stay off (trust: false).

let katexPromise = null;

export function loadKatex() {
  katexPromise ??= import('../vendor/math.js').then((m) => m.katex);
  return katexPromise;
}

const OPTIONS = {
  throwOnError: false,
  trust: false,
  strict: 'ignore',
  maxSize: 50,
  maxExpand: 1000,
};

/** Typeset one formula into `el`. output: 'htmlAndMathml' (on screen) or 'mathml' (HTML export). */
export function typeset(katex, tex, el, { display = false, output = 'htmlAndMathml' } = {}) {
  try {
    katex.render(tex, el, { ...OPTIONS, displayMode: display, output });
  } catch (err) {
    el.textContent = tex;
    el.classList.add('math-error');
    el.title = err?.message || 'This formula has an error.';
  }
}

/** KaTeX markup for one formula (used by the visual editor's previews). */
export async function mathToString(tex, display = true) {
  const katex = await loadKatex();
  try {
    return katex.renderToString(tex, { ...OPTIONS, displayMode: display });
  } catch {
    return '';
  }
}

/**
 * Typeset every formula placeholder in `root` (see the math rules in viewer.js). The TeX
 * source is the placeholder's text, so it stays readable if KaTeX can't load.
 */
export async function renderMath(root, { output = 'htmlAndMathml' } = {}) {
  const nodes = [...root.querySelectorAll('.math-inline, .math-display')];
  if (!nodes.length) return;
  let katex;
  try {
    katex = await loadKatex();
  } catch {
    return; // Offline: the formulas stay as text.
  }
  for (const el of nodes) {
    const tex = el.textContent;
    // A paragraph holding nothing but $$…$$ is shown as a block, as most editors do.
    const lone = el.classList.contains('math-double') && el.parentElement?.tagName === 'P'
      && [...el.parentElement.childNodes].every((n) => n === el || (n.nodeType === 3 && !n.textContent.trim()));
    if (lone) el.parentElement.classList.add('math-paragraph');
    el.dataset.tex = tex;
    typeset(katex, tex, el, { display: el.classList.contains('math-display') || lone, output });
  }
}

// ------------------------------------------------------------------ markdown-it rules

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Characters before position `pos` that are backslashes. */
function backslashesBefore(src, pos) {
  let n = 0;
  while (pos - 1 - n >= 0 && src.charCodeAt(pos - 1 - n) === 0x5c) n++;
  return n;
}

/**
 * $…$ and $$…$$ inside a paragraph, with the same rules as the visual editor (remark-math):
 * no space just inside the dollars, and no digit right after the closing one, so "$5 and $10"
 * stays text.
 */
function mathInline(state, silent) {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x24) return false;
  let open = 1;
  while (src.charCodeAt(start + open) === 0x24) open++;
  if (open > 2) return false;
  let pos = start + open;
  let close = -1;
  while ((pos = src.indexOf('$', pos)) !== -1 && pos < state.posMax) {
    let run = 1;
    while (src.charCodeAt(pos + run) === 0x24) run++;
    if (run === open && backslashesBefore(src, pos) % 2 === 0) {
      close = pos;
      break;
    }
    pos += run;
  }
  if (close === -1) return false;
  const content = src.slice(start + open, close);
  if (!content || /^\s/.test(content) || /\s$/.test(content) || /\d/.test(src[close + open] || '')) return false;
  if (!silent) {
    const token = state.push('math_inline', 'span', 0);
    token.content = content;
    token.markup = open === 2 ? '$$' : '$';
  }
  state.pos = close + open;
  return true;
}

/** $$ on a line of its own (or $$ … $$ on one line) starts a display formula. */
function mathBlock(state, startLine, endLine, silent) {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (state.src.slice(pos, pos + 2) !== '$$') return false;
  const first = state.src.slice(pos + 2, max).trim();
  let lines = [];
  let next = startLine;
  if (first.length >= 2 && first.endsWith('$$') && !first.endsWith('\\$$')) {
    lines = [first.slice(0, -2)];
  } else {
    if (first) lines.push(first);
    let found = false;
    while (++next < endLine) {
      pos = state.bMarks[next] + state.tShift[next];
      max = state.eMarks[next];
      if (pos < max && state.sCount[next] < state.blkIndent) break;
      const line = state.src.slice(pos, max).trim();
      // TeX doesn't allow blank lines in a formula; stopping there also keeps a stray "$$"
      // from swallowing the paragraphs after it.
      if (!line) break;
      if (line.endsWith('$$')) {
        if (line.length > 2) lines.push(line.slice(0, -2));
        found = true;
        break;
      }
      lines.push(state.src.slice(state.bMarks[next] + Math.min(state.tShift[next], state.blkIndent), max));
    }
    if (!found) return false;
  }
  if (silent) return true;
  state.line = next + 1;
  const token = state.push('math_block', 'div', 0);
  token.block = true;
  token.content = lines.join('\n').trim();
  token.map = [startLine, state.line];
  token.markup = '$$';
  return true;
}

export function mathPlugin(md) {
  md.inline.ruler.after('escape', 'math_inline', mathInline);
  md.block.ruler.after('blockquote', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.math_inline = (tokens, idx) => {
    const t = tokens[idx];
    return `<span class="math-inline${t.markup === '$$' ? ' math-double' : ''}">${escapeHtml(t.content)}</span>`;
  };
  md.renderer.rules.math_block = (tokens, idx) => `<div class="math-display">${escapeHtml(tokens[idx].content)}</div>\n`;
}

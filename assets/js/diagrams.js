// Mermaid diagrams: a ```mermaid code block is drawn as a picture. The diagram code is only
// drawn, never run: Mermaid's strict security level turns off click handlers and HTML in
// labels, diagram code can't change the security options, and the finished picture is
// cleaned again (DOMPurify) with its styles limited to the diagram itself.
import { h } from './ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
let mermaidPromise = null;
let configuredTheme = null;
let counter = 0;
let queue = Promise.resolve();
let purifier = null;
const cache = new Map();

function loadMermaid() {
  mermaidPromise ??= import('../vendor/mermaid.js').then((m) => m.mermaid);
  return mermaidPromise;
}

export function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

async function ready(theme) {
  const mermaid = await loadMermaid();
  if (configuredTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
      fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
      suppressErrorRendering: true,
      maxTextSize: 200_000,
      // Mermaid 12 lays out with ELK by default, which isn't bundled (see tools/entries/stubs/elk.js):
      // use its built-in layout instead.
      layout: 'dagre',
      state: { layout: 'dagre' },
      // A %%{init}%% line or front matter in a diagram can't change these.
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges',
        'themeCSS', 'fontFamily', 'altFontFamily', 'dompurifyConfig', 'layout'],
    });
    configuredTheme = theme;
  }
  return mermaid;
}

/** Keep only the style rules that belong to this diagram, and nothing that loads files. */
function scopeCss(css, id) {
  const sheet = new CSSStyleSheet();
  try {
    sheet.replaceSync(css.replace(/@import[^;]*;?/gi, ''));
  } catch {
    return '';
  }
  const prefix = `#${id}`;
  const keep = [];
  for (const rule of sheet.cssRules) {
    if (rule instanceof CSSStyleRule) {
      const selectors = rule.selectorText.split(',').map((s) => s.trim());
      if (!selectors.every((s) => s === prefix || s.startsWith(`${prefix} `) || s.startsWith(`${prefix}.`) || s.startsWith(`${prefix}>`))) continue;
    } else if (!(rule instanceof CSSKeyframesRule)) {
      continue;
    }
    keep.push(rule.cssText.replace(/url\s*\([^)]*\)/gi, 'none'));
  }
  return keep.join('\n');
}

async function getPurifier() {
  if (!purifier) {
    const { DOMPurify } = await import('../vendor/markdown.js');
    purifier = DOMPurify(window);
    purifier.addHook('uponSanitizeElement', (node, data) => {
      // HTML labels live in <foreignObject>; it is allowed only inside the SVG.
      if (data.tagName === 'foreignobject' && node.parentElement?.namespaceURI !== SVG_NS) node.remove();
    });
  }
  return purifier;
}

async function cleanSvg(svg, id) {
  const purify = await getPurifier();
  const fragment = purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject', 'style'],
    ADD_ATTR: ['xmlns', 'dominant-baseline', 'text-anchor'],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    RETURN_DOM_FRAGMENT: true,
  });
  for (const style of fragment.querySelectorAll('style')) style.textContent = scopeCss(style.textContent, id);
  const holder = document.createElement('div');
  holder.append(fragment);
  return holder.innerHTML;
}

/**
 * Draw one diagram. Resolves to clean SVG markup; rejects with Mermaid's message when the
 * diagram has a mistake. Diagrams are drawn one at a time (Mermaid isn't safe to run twice at once).
 */
export function renderDiagram(source, theme = currentTheme()) {
  const key = `${theme}\n${source}`;
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  const job = queue.then(async () => {
    const mermaid = await ready(theme);
    const id = `mde-diagram-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, source);
      const clean = await cleanSvg(svg, id);
      if (cache.size > 50) cache.delete(cache.keys().next().value);
      cache.set(key, clean);
      return clean;
    } finally {
      // Mermaid leaves its scratch elements behind when a diagram fails.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  });
  queue = job.catch(() => {});
  return job;
}

function errorMessage(err) {
  const text = String(err?.message || err || '').split('\n').filter(Boolean).slice(0, 4).join('\n');
  return text || 'Unknown error.';
}

/** Draw every diagram placeholder in `root` (see the fence rule in viewer.js). */
export async function renderDiagrams(root, { theme = currentTheme() } = {}) {
  const blocks = [...root.querySelectorAll('.diagram[data-kind="mermaid"]')];
  for (const block of blocks) {
    const figure = block.querySelector('.diagram-figure');
    const source = block.querySelector('.diagram-source code')?.textContent ?? '';
    if (!figure) continue;
    block.dataset.theme = theme;
    try {
      figure.innerHTML = await renderDiagram(source, theme);
      block.classList.remove('diagram-failed');
      block.classList.add('diagram-ready');
    } catch (err) {
      block.classList.add('diagram-failed');
      figure.replaceChildren(h('p', { class: 'diagram-error', text: `This diagram couldn’t be drawn: ${errorMessage(err)}` }));
    }
    figure.removeAttribute('aria-busy');
  }
}

/** The placeholder markup the Markdown renderer writes for a ```mermaid block. */
export function diagramPlaceholder(escapedSource) {
  return '<figure class="diagram" data-kind="mermaid">'
    + '<div class="diagram-figure" aria-busy="true"><span class="diagram-loading">Drawing the diagram…</span></div>'
    + `<details class="diagram-code"><summary>Diagram code</summary><pre class="diagram-source"><code class="language-mermaid">${escapedSource}</code></pre></details>`
    + '</figure>\n';
}

// Redraw diagrams on screen when the theme changes, so their colors match.
new MutationObserver(() => {
  // Printing switches to light colors for a moment; the print copy is drawn light already.
  if (document.body.classList.contains('printing')) return;
  const theme = currentTheme();
  const stale = [...document.querySelectorAll('.doc-content .diagram.diagram-ready[data-kind="mermaid"]')]
    .filter((block) => block.dataset.theme !== theme);
  if (!stale.length) return;
  const holder = { querySelectorAll: () => stale };
  renderDiagrams(holder, { theme }).catch(() => {});
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/** Error text for the visual editor's preview. */
export { errorMessage as diagramErrorMessage };

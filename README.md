# MD Editor

A private editor for Markdown, plain text and code, for your own website. It runs on ordinary PHP
hosting, such as Hostinger shared hosting, with no Node.js, database server or build step on the
server.

- **Anyone** who opens the site can drop a Markdown, text or code file on it to read it. The file
  stays in their browser and is never uploaded.
- **You**, signed in, get a library: folders, tags, search, a visual editor, a source editor, a
  code editor and images. Everything is saved on your hosting account.

## Features

**Viewer**
- Drag and drop files anywhere on the page, or use **Open file** (⌘O / Ctrl+O). Markdown files
  (`.md`, `.markdown`…) open as Markdown, `.txt` and `.log` files as text, and anything else as
  code. Pictures and other binary files aren't opened as documents.
- GitHub-style Markdown: tables, task lists, footnotes, alerts such as `> [!NOTE]` and
  highlighted code blocks. Front matter is shown as a small card.
- Math with [KaTeX](https://katex.org): `$E = mc^2$` inside a sentence, or a formula between two
  lines of `$$`.
- Diagrams with [Mermaid](https://mermaid.js.org) in a ` ```mermaid ` code block: flowcharts,
  sequence, class, state and ER diagrams, Gantt charts, pie charts, mind maps, timelines and
  more. They follow the light or dark theme.
- A line with only `[toc]` becomes a table of contents. A line with `<!-- pagebreak -->` starts a
  new page when the document is printed.
- Code blocks have buttons to copy the code, as text or as a picture.
- Text files in UTF-8, UTF-16 or Windows-1252 (ANSI) are detected and shown correctly. Their line
  endings (LF or CRLF) are kept when you save.

**Library** (signed in)
- Folders and subfolders, tags, favorites, recent documents and a trash with undo.
- Full-text search over titles, text and tags. Accents don't matter ("cafe" finds "café").
- Drag documents from the list onto a folder in the sidebar to move them.
- **Save to library** keeps a file you opened from your computer, and it warns about duplicates.
- **Lock against changes** (in a document's **More** menu) keeps a finished document or a code
  file from being changed by accident. It opens read-only, and the server refuses to save it
  until you unlock it.

**Markdown documents** have three views:
- **Read**: the finished document.
- **Edit**: a visual editor ([Milkdown Crepe](https://milkdown.dev)). Type `/` for headings,
  lists, tables, code and images. Formulas and diagrams show a preview as you type.
- **Source**: the Markdown text, with highlighting ([CodeMirror 6](https://codemirror.net)).

In every view, the **outline** beside the document lists its headings. Click one to go there; the
heading you are reading is highlighted. While you edit (in **Edit** or **Source**):
- **Find and replace** (⌘F) with match case, whole word and regular expressions. With a regular
  expression, `$1` in the replacement puts back what the first group matched.
- **Paste as Markdown**: paste from a web page, Word or Google Docs, and headings, bold and italic,
  lists, links, tables and code blocks arrive as Markdown.
- **Emoji**: the smiley button opens a searchable picker that remembers the ones you use. In
  **Edit**, `:rocket:` becomes 🚀 when you type the closing colon. In **Source**, typing `:roc`
  suggests emoji.

**Text documents** (`.txt`)
- Find and replace with match case, whole word and regular expressions.
- Go to line, word wrap and line numbers.
- **Download as…** picks the encoding (UTF-8, UTF-8 with BOM, UTF-16 LE/BE, Windows-1252,
  ISO-8859-1) and line endings (LF, CRLF, CR). It warns about characters the encoding can't hold.

**Code files**
- Syntax colors for 143 languages, among them Python, JavaScript, TypeScript, PHP, HTML, CSS,
  JSON, XML, YAML, SQL, shell, PowerShell, C, C++, C#, Java, Kotlin, Swift, Go, Rust and Ruby.
  The file name picks the language. Click it in the status bar to choose another.
- Code is only shown and edited, never run. There is no run button, terminal, debugger or error
  checker, and the server stores every code file as `.code`, whatever its language.
- Bracket matching, closing brackets added for you, folding, and ⌘/ to comment lines out.
- Spaces or tabs and the tab width, per file, from the status bar. Defaults for these, and for
  showing spaces and tabs and font ligatures, are in **Settings → Code files**.
- **Copy as a picture**: the code, or only the selected lines, drawn with its colors.
- **Copy a link to lines** (in **More**, with lines selected): the link opens the file with those
  lines highlighted. Text documents have it too.
- **New → Code file…** asks for a file name such as `main.py`.

**Text tools** (the wand button, in text documents, code files and the Markdown Source view)
- Change case; sort lines (A to Z, Z to A, shortest first, reversed or shuffled); remove
  duplicate, repeated, empty or blank lines; join lines.
- Trim or squeeze spaces, turn tabs into spaces or leading spaces into tabs.
- URL, Base64 and HTML encoding and decoding.
- Pretty or compact JSON and XML. Numbers stay exactly as written: `1.50` stays `1.50`.
- Insert the date and time, and in code files comment or uncomment lines.

A tool changes the selection, or the whole document when nothing is selected. ⌘Z undoes it.

**Print and export** (**More → Export as PDF or web page…**)
- **PDF**: your browser's print dialog opens; choose **Save as PDF** as the printer. Pick the
  paper size and margins, add a table of contents, and start each level-1 or level-2 heading on a
  new page. Documents always print in the light theme.
- **Web page**: one `.html` file with the styles, pictures, diagrams and formulas inside. It has no
  scripts and opens in any browser, also offline.

**On a phone or tablet**
- The sidebar slides in from the side, the document toolbar keeps the main buttons (the others
  move to **More**), and the outline opens over the document.
- Buttons are larger for fingers, and the search box opens when you tap it.

**Everywhere**
- A font, size and line spacing for each document, plus defaults in **Settings**. The fonts are
  the system font, Inter, Atkinson Hyperlegible, Literata, Merriweather, JetBrains Mono,
  Fira Code, IBM Plex Mono and OpenDyslexic. They are served from your site, not from a font
  service.
- Images: drop or paste them into the editor. They are stored privately and shown only to you
  when you are signed in.
- Autosave after 1 to 30 seconds (or only on ⌘S / Ctrl+S). Unsaved changes are also kept in the
  browser until the server has them.
- If the same document was changed in another tab or on another device, nothing is overwritten
  silently. You choose to keep your version, load the other one, or save yours as a copy.
- Light and dark themes, or follow the system.
- Earlier versions are saved automatically before changes overwrite them. The screen to browse
  them comes in Phase 3.

## Install

See **[docs/DEPLOY.md](docs/DEPLOY.md)** for the step-by-step Hostinger guide. In short:

1. In hPanel, set PHP to 8.3 with `pdo_sqlite` on, and install SSL for your subdomain.
2. Under **Advanced → GIT**, connect this GitHub repository and deploy `main` into the subdomain's
   folder. Every push then deploys automatically.
3. Open the site. The setup page checks the server and asks for a one-time code from
   `md-data/setup-code.txt` (in File Manager). Then you create your account.

**Requirements:** PHP 8.1 or newer (8.3 recommended) with `pdo_sqlite` (SQLite with FTS5), and
Apache or LiteSpeed with `.htaccess` support. Hostinger has all of these. `fileinfo` and
`mbstring` are optional.

## Using it

### Keyboard shortcuts

On Windows and Linux, use Ctrl where this says ⌘.

| Keys | Does |
| --- | --- |
| ⌘S | Save now (or **Save to library** for a file you opened) |
| ⌘O | Open files from your computer |
| ⌘P | Print, or save as PDF from the print dialog (**Export** has the page options) |
| `/` | Jump to the search box |
| ⌘F | Find and replace while editing (Ctrl+H also works on Windows, except in the **Edit** view) |
| Enter, ⇧Enter | Next or previous match, in the find bar |
| ⌘⌥G (Ctrl+G) | Go to line |
| ⌘/ | Comment or uncomment lines (code files) |
| ⌘B, ⌘I, ⌘E, ⌘⇧X | Bold, italic, code, strikethrough (Source view) |
| ⌘K | Insert a link (Source view) |
| ⌘⌥1 … ⌘⌥6, ⌘⌥0 | Heading level 1–6, or back to a paragraph (Source view) |

### Search

| Type | Finds documents that… |
| --- | --- |
| `pears bananas` | contain every word |
| `"red apples"` | contain the exact phrase |
| `pears -bananas` | contain "pears" but not "bananas" |
| `pears -"green pears"` | leave out a whole phrase |
| `pea` | contain words that start with "pea" (the last word you type matches as a prefix) |

The type menu above the results narrows them to Markdown documents, text documents or code files.

### About the visual editor

- The visual editor writes Markdown in one consistent style: `-` for bullets, `---` for rules, and
  tables padded into columns.
- Opening a document in **Edit** never changes it. The style is applied only to documents you
  actually edit there. Use **Source** if you want the text exactly as you type it.
- YAML front matter (the `---` block at the top) is shown as a card above the visual editor and
  is saved exactly as written. To change it, use **Source**.

## How it is built

- **Server**: plain PHP 8 and SQLite. No framework and no Composer. `index.php` serves the app,
  `api/` the JSON API, `media.php` your images (after checking that you are signed in) and
  `setup.php` the first run.
- **Data**: in `md-data`, next to `public_html`, so it is outside anything the web server
  publishes. Git deploys never touch it. Documents are kept as real files: `.md` and `.txt`, and
  `.code` for code files whatever their language. The database holds titles, folders, tags,
  settings and an FTS5 search index.
- **Browser**: ES modules with no build step (`assets/js`). The large libraries (Milkdown,
  CodeMirror, markdown-it, DOMPurify, highlight.js, KaTeX, Mermaid, Turndown and the emoji list)
  are bundled once into `assets/vendor` and loaded only when needed. A document without diagrams
  never downloads Mermaid, for example.

### Security

- One account, created by the setup page. Running setup needs a one-time code that can only be
  read from the hosting account.
- Passwords are hashed with `password_hash`. Repeated wrong passwords pause sign-in.
- Sessions use HTTP-only, SameSite cookies, which are also Secure on HTTPS. They end after 12 hours
  without activity, or 30 days with **Keep me signed in**.
- Every change needs a CSRF token and a same-origin request.
- A strict Content Security Policy with a per-page nonce means no inline scripts run.
- Rendered Markdown goes through DOMPurify, and `javascript:` links are removed. Nothing in a
  document ever runs, whether it is a script, an `onerror=` attribute or code in a code block.
- Code files are text to the app and the server. Nothing runs them, and they are stored as
  `.code` outside the web folder, so the server can't execute one either.
- Formulas are drawn by KaTeX with `trust` off, so they can't add links, pictures or HTML.
  Diagrams are drawn by Mermaid in `strict` mode: no scripts or click actions, and a diagram
  can't change those settings.
- Exported web pages contain no scripts.
- `.htaccess` blocks `app/`, `tools/`, `tests/`, `docs/`, hidden files, databases and stray
  `.md`/`.txt` files from the web.

## Development

Everything below runs on your own computer. The server never needs it.

**Run it locally.** From the repository folder:

```bash
MDE_DATA_DIR="$HOME/md-editor-test-data" php -S 127.0.0.1:8080 tools/dev-router.php
```

Then open <http://127.0.0.1:8080/>. The router applies the same rules as `.htaccess`. On
`127.0.0.1` the setup page doesn't ask for a setup code.

**Run the checks.** This covers titles, summaries, word counts and search syntax, including real
FTS5 queries in a throwaway in-memory database:

```bash
php tests/run.php
```

**Rebuild the browser libraries.** Only needed to update Milkdown, CodeMirror and the others, or
the fonts. It needs Node.js 18 or newer on your computer:

```bash
cd tools && npm install && npm run build
```

This rewrites `assets/vendor` and `assets/fonts`. Exact versions are pinned in
`tools/package.json`, and the build records them in `assets/vendor/versions.json`. Commit the
rebuilt files: the server uses them as they are.

### Project layout

```
index.php, setup.php, media.php   Entry points
api/index.php                     JSON API
app/                              PHP classes (blocked from the web)
assets/js/                        The browser app (ES modules, no build step)
assets/css/, assets/img/          Styles and icons
assets/vendor/, assets/fonts/     Built libraries and fonts (committed)
tools/                            Build script and local dev router (blocked from the web)
tests/run.php                     Checks for the PHP helpers
docs/DEPLOY.md                    Hostinger deployment guide
```

## Roadmap

- **Phase 1** (done): the viewer, the library, the visual and source editors, text documents and
  fonts.
- **Phase 2** (done): code files, text tools, math and diagrams, the outline, PDF and web page
  export, paste as Markdown, find and replace in the visual editor, emoji and the phone layout.
- **Phase 3**: version history screen, comparing two files, more trash tools, import/export and
  backups.
- **Later, if needed**: auto-completion, and MySQL as an alternative to SQLite.

## Licenses

The open-source libraries and fonts bundled in `assets/vendor` and `assets/fonts` are listed with
their licenses in [assets/vendor/THIRD_PARTY_LICENSES.txt](assets/vendor/THIRD_PARTY_LICENSES.txt).
The app also links to this file from **Settings → About**.

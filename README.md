# MD Editor

A private Markdown and plain-text editor for your own website. It runs on ordinary PHP hosting,
such as Hostinger shared hosting, with no Node.js, database server or build step on the server.

- **Anyone** who opens the site can drop a `.md` or `.txt` file on it to read it. The file stays
  in their browser and is never uploaded.
- **You**, signed in, get a library: folders, tags, search, a visual editor and a source editor,
  and images. Everything is saved on your hosting account.

## Features (Phase 1)

**Viewer**
- Drag and drop `.md` or `.txt` files anywhere on the page, or use **Open file** (⌘O / Ctrl+O).
- GitHub-style Markdown: tables, task lists, footnotes, alerts such as `> [!NOTE]` and
  highlighted code blocks. Front matter is shown as a small card.
- Text files in UTF-8, UTF-16 or Windows-1252 (ANSI) are detected and shown correctly. Their line
  endings (LF or CRLF) are kept when you save.

**Library** (signed in)
- Folders and subfolders, tags, favorites, recent documents and a trash with undo.
- Full-text search over titles, text and tags. Accents don't matter ("cafe" finds "café").
- Drag documents from the list onto a folder in the sidebar to move them.
- **Save to library** keeps a file you opened from your computer, and it warns about duplicates.

**Markdown documents** have three views:
- **Read**: the finished document.
- **Edit**: a visual editor ([Milkdown Crepe](https://milkdown.dev)). Type `/` for headings,
  lists, tables, code and images.
- **Source**: the Markdown text, with highlighting ([CodeMirror 6](https://codemirror.net)).

**Text documents** (`.txt`)
- Find and replace with match case, whole word and regular expressions.
- Go to line, word wrap and line numbers.
- **Download as…** picks the encoding (UTF-8, UTF-8 with BOM, UTF-16 LE/BE, Windows-1252,
  ISO-8859-1) and line endings (LF, CRLF, CR). It warns about characters the encoding can't hold.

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
| ⌘P | Print the current document |
| `/` | Jump to the search box |
| ⌘F | Find and replace (Source view and text documents; Ctrl+H also works on Windows) |
| ⌘⌥G (Ctrl+G) | Go to line |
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

The type menu above the results narrows them to Markdown or text documents.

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
  publishes. Git deploys never touch it. Documents are kept as real `.md`/`.txt` files. The
  database holds titles, folders, tags, settings and an FTS5 search index.
- **Browser**: ES modules with no build step (`assets/js`). The large libraries (Milkdown,
  CodeMirror, markdown-it, DOMPurify, highlight.js) are bundled once into `assets/vendor` and
  loaded only when needed.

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

- **Phase 2**:
  - math (KaTeX) and diagrams (Mermaid);
  - document outline and themes;
  - HTML and PDF export;
  - paste as Markdown;
  - find and replace in the visual editor;
  - emoji picker;
  - mobile layout;
  - a code editor for source files (edit and save only; code is never run);
  - text tools such as sort lines, change case and trim.
- **Phase 3**: version history screen, more trash tools, import/export and backups.
- **Later, if needed**: MySQL as an alternative to SQLite.

## Licenses

The open-source libraries and fonts bundled in `assets/vendor` and `assets/fonts` are listed with
their licenses in [assets/vendor/THIRD_PARTY_LICENSES.txt](assets/vendor/THIRD_PARTY_LICENSES.txt).
The app also links to this file from **Settings → About**.

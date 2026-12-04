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
- **Paste to open**: paste Markdown or other text anywhere on the page (outside an editor or a
  text box) and it opens as a new document. Formatted text from a web page or Word arrives as
  Markdown, and pasted files open like dropped ones. Nothing is uploaded until you save it.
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
  endings (LF or CRLF) are kept when you save. If the letters still look wrong (`Ã©` for `é`),
  click the encoding in the status bar to reopen the file in another one, ISO-8859-1 included.
- A text file can be shown as Markdown, and a Markdown file as plain text (**More**).

**Library** (signed in)
- Folders and subfolders, tags, favorites, recent documents and a trash with undo. What is in the
  trash is deleted for good after 30 days, and each document there shows how many days it has
  left.
- Full-text search over titles, text and tags. Accents don't matter ("cafe" finds "café").
- A list or a grid of cards, sorted by date, name or size, and narrowed by type and by when a
  document was last edited (today, the past week, month or year).
- Drag documents from the list onto a folder in the sidebar to move them.
- **Save to library** keeps a file you opened from your computer, and it warns about duplicates.
- **Lock against changes** (in a document's **More** menu) keeps a finished document or a code
  file from being changed by accident. It opens read-only, and the server refuses to save it
  until you unlock it.
- **Turn into a Markdown document** (**More**, in a text document) makes a `.txt` a `.md` without
  changing a character of it, and **Turn into a plain text document** goes back.
- **Version history…** (in a document's **More** menu, or its menu in the library) lists the
  earlier versions of a document. Pick one to see what changed, compared with the current text or
  with the version after it, side by side or in one column. **Restore this version** brings it
  back, and the text it replaces is kept as a version too, so a restore can be undone the same way.
- **Compare with…** (in the same menus) shows two documents side by side, with the changed words
  marked and the unchanged stretches folded away; it can ignore spaces. The other one can be an
  open tab, any document in the library or a file from your computer.

**Import and export** (signed in)
- **Import a folder…** or **Import a .zip file…** (in the **New** menu), or drop a folder or a
  `.zip` on the page. Markdown, text and code files come in with their subfolders. The pictures
  the Markdown shows (PNG, JPEG, GIF and WebP beside it) are uploaded with it, and its links are
  changed to point at them. Before anything is added you see what will be imported and where:
  into a new folder or an existing one.
- Files whose text is already in the library are left out, unless you tick **Also import files
  that are already in the library**, so importing the same folder twice adds nothing twice. A
  picture is stored once, however many documents show it.
- Hidden and system files (`.git`, `__MACOSX`, `Thumbs.db`…) are skipped. Other files, pictures
  that can't be added (such as SVG) and anything that failed are listed at the end. **Stop**
  ends an import between two files.
- **Just open them** opens the files in the browser without importing them, pictures included.
  This is also what visitors who aren't signed in get. **Save to library** then uploads a file's
  pictures with it.
- **Export everything as .zip** (in the account menu, or **Settings → Backup**) saves the whole
  library as one `.zip`: every document in its folders (`.md`, `.txt` and code files under their
  own names), the pictures beside them in `images` folders, and `md-editor.json` with what files
  can't hold: tags, favorites, locks, fonts and dates. Importing that `.zip`, here or on another
  MD Editor, brings it all back, so it doubles as a backup. Documents in the trash are left out.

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

**Copy as formatted text** (**More**) puts the document on the clipboard ready for an email, Word
or Google Docs: headings, lists, links, tables and colored code keep their look, and diagrams
become pictures. Where only plain text fits, the Markdown is pasted instead.

**Text documents** (`.txt`)
- Find and replace with match case, whole word and regular expressions.
- Go to line, word wrap and line numbers.
- **Download as…** picks the encoding (UTF-8, UTF-8 with BOM, UTF-16 LE/BE, Windows-1252,
  ISO-8859-1) and line endings (LF, CRLF, CR). It warns about characters the encoding can't hold.

**Code files**
- Syntax colors for 143 languages, among them Python, JavaScript, TypeScript, PHP, HTML, CSS,
  JSON, XML, YAML, SQL, shell, PowerShell, C, C++, C#, Java, Kotlin, Swift, Go, Rust and Ruby.
  The file name picks the language. For a name that says nothing, such as `deploy`, the first
  line decides (`#!/usr/bin/env python3`, `<?php`, `<?xml`…), or else what the code looks like.
  Click the language in the status bar to choose another.
- **Pretty view** for JSON and XML (the `{ }` button): the file formatted and indented, read
  only, while the file itself stays exactly as it is.
- Code is only shown and edited, never run. There is no run button, terminal, debugger or error
  checker, and the server stores every code file as `.code`, whatever its language.
- Bracket matching, closing brackets added for you, folding, and ⌘/ to comment lines out.
- Spaces or tabs and the tab width, per file, from the status bar. Defaults for these, and for
  showing spaces and tabs and font ligatures, are in **Settings → Code files**.
- **Copy as a picture**: the code, or only the selected lines, drawn with its colors.
- **Copy all the code**, or **Copy as a Markdown code block** (the selection or all of it, with
  the language named after the opening ```` ``` ````), from **More**.
- **Copy a link to lines** (in **More**, with lines selected): the link opens the file with those
  lines highlighted. Text documents have it too.
- **New → Code file…** asks for a file name such as `main.py`.

**Text tools** (the wand button, in text documents, code files and the Markdown Source view)
- Change case; sort lines (A to Z, Z to A, shortest first, reversed or shuffled); remove
  duplicate, repeated, empty or blank lines.
- Lines: duplicate, move up or down, delete, join into one line, or split long lines at a width
  you choose (indentation is kept).
- Trim or squeeze spaces, turn tabs into spaces or leading spaces into tabs.
- URL, Base64 and HTML encoding and decoding.
- Pretty or compact JSON and XML, changing the text. Numbers stay exactly as written: `1.50`
  stays `1.50`.
- Insert the date and time, and in code files comment or uncomment lines.
- Copy the file name, its path in the library or all the text (and, in code files, a Markdown
  code block).
- **Paste HTML source**: the HTML on the clipboard as text, tags and all, instead of what it shows.
- With a selection (or the word at the cursor): search the web for it, open it as a link, or jump
  to its next or previous match.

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
- Light, sepia and dark themes, or follow the system.
- **Page width** for Markdown: narrow, normal, wide or the full window (in the font picker or
  **Settings**), kept on each device.
- **Full screen** (the button with four corners, in **More** on a phone): only the document,
  without the library, tabs and top bar. Esc or the same button leaves it.
- Words, characters and the reading time in the status bar of Markdown and text documents.
- Earlier versions are kept automatically before changes overwrite them: the first time, then at
  most every ten minutes while you work (every minute when you save with ⌘S). The newest 50 of
  each document are kept, and **Version history…** shows them.

## Install

See **[docs/DEPLOY.md](docs/DEPLOY.md)** for the step-by-step Hostinger guide. In short:

1. In hPanel, set PHP to 8.3 with `pdo_sqlite` on, and install SSL for your subdomain.
2. Under **Advanced → GIT**, connect this GitHub repository and deploy `main` into the subdomain's
   folder. Every push then deploys automatically.
3. Open the site. The setup page checks the server and asks for a one-time code from
   `md-data/setup-code.txt` (in File Manager). Then you create your account.

**Requirements:** PHP 8.1 or newer (8.3 recommended) with `pdo_sqlite` (SQLite 3.27 or newer, with
FTS5), and Apache or LiteSpeed with `.htaccess` support. Hostinger offers all of these, and the
setup page checks them before anything is created. `fileinfo` and `mbstring` are optional.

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
| ⇧⌥↓, ⌥↑, ⌥↓ | Duplicate a line, move lines up or down (text and code editors, Source view) |
| ⇧⌘K | Delete the line |
| ⌘V | Outside an editor: open the clipboard's text as a new document |
| Esc | Leave full screen |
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

The type menu above the results narrows them to Markdown documents, text documents or code files,
and the date menu to documents edited recently.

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
- The text tools' **Search the web** sends the selected text to DuckDuckGo, and **Open as a
  link** visits the selected address, each in a new tab and only when you click it.
- `.htaccess` blocks `app/`, `tools/`, `tests/`, `docs/`, hidden files, databases and stray
  `.md`/`.txt` files from the web. The cron script also refuses to run from anywhere but the
  command line.
- Imports are unpacked in the browser, and nothing in them runs. A path in a `.zip` can't climb
  out of the import (`../`), links to other files and password-protected entries are skipped, and
  a `.zip` that unpacks to more than it says it holds (a "zip bomb") is stopped. An import takes
  at most 5,000 documents and 1 GB at a time.

## Development

Everything below runs on your own computer. The server never needs it.

**Run it locally.** From the repository folder:

```bash
MDE_DATA_DIR="$HOME/md-editor-test-data" php -S 127.0.0.1:8080 tools/dev-router.php
```

Then open <http://127.0.0.1:8080/>. The router applies the same rules as `.htaccess`. On
`127.0.0.1` the setup page doesn't ask for a setup code.

**Run the checks.** This covers titles, summaries, word counts and search syntax, including real
FTS5 queries in a throwaway in-memory database. In a throwaway data folder it also checks turning
text into Markdown, the date filter, version history and restoring, the export, what imports keep
(dates, favorites, duplicates, pictures), finding pictures that are already stored, and the trash
emptying itself:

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
- **Phase 2** (done): code files with a JSON/XML pretty view, text tools, math and diagrams, the
  outline, PDF and web page export, paste as Markdown, find and replace in the visual editor,
  emoji, the phone layout, and the reading and library extras: sepia, page width, full screen,
  reading time, copy as formatted text, paste to open, a grid view and a date filter.
- **Phase 3** (done): the version history screen with restoring, comparing two files, a trash
  that empties itself after 30 days, importing a folder or `.zip` with its pictures, and
  exporting the whole library as a `.zip` that is also a backup.
- **Later, if needed**: auto-completion, and MySQL as an alternative to SQLite.

## Licenses

The open-source libraries and fonts bundled in `assets/vendor` and `assets/fonts` are listed with
their licenses in [assets/vendor/THIRD_PARTY_LICENSES.txt](assets/vendor/THIRD_PARTY_LICENSES.txt).
The app also links to this file from **Settings → About**.

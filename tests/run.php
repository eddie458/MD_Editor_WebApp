<?php
declare(strict_types=1);

// Quick checks for the text and search helpers. From the repo folder:
//
//   php tests/run.php
//
// Needs only PHP. The search checks run against a throwaway in-memory SQLite database, and
// the library checks against a throwaway data folder in the system's temporary folder (removed
// afterwards); both are skipped when pdo_sqlite is missing. Nothing here touches your documents.
// (This folder is blocked from the web by .htaccess.)

require dirname(__DIR__) . '/app/bootstrap.php';
ini_set('display_errors', '1');

use Mde\App;
use Mde\Db;
use Mde\Documents;
use Mde\Files;
use Mde\HttpError;
use Mde\Media;
use Mde\Schema;
use Mde\Search;
use Mde\Setup;
use Mde\TextInfo;

$results = ['pass' => 0, 'fail' => 0, 'skip' => 0];

$check = static function (string $name, mixed $actual, mixed $expected) use (&$results): void {
    if ($actual === $expected) {
        $results['pass']++;
        return;
    }
    $results['fail']++;
    echo "FAIL  $name\n"
        . '      expected: ' . var_export($expected, true) . "\n"
        . '      actual:   ' . var_export($actual, true) . "\n";
};

// ------------------------------------------------------------------ TextInfo::plain

$check('plain: emphasis and code marks', TextInfo::plain('Some *italic*, **bold**, ~~struck~~ and `code`'), 'Some italic, bold, struck and code');
$check('plain: links keep their text', TextInfo::plain('A [link](https://example.com) here'), 'A link here');
$check('plain: images keep their alt text', TextInfo::plain('![A diagram](media/x.png)'), 'A diagram');
$check('plain: footnote references are dropped', TextInfo::plain('And a footnote.[^1]'), 'And a footnote.');
$check('plain: escaped punctuation stays', TextInfo::plain('\# not a heading, \*not italic\*'), '# not a heading, *not italic*');
$check('plain: quotes', TextInfo::plain('> > Nested quote'), 'Nested quote');
$check('plain: task list items', TextInfo::plain('- [x] Done task'), 'Done task');
$check('plain: numbered list items', TextInfo::plain('12. Twelfth'), 'Twelfth');
$check('plain: HTML tags', TextInfo::plain('<b>bold</b> and <br> text'), 'bold and text');

// ------------------------------------------------------------------ Titles

$check('title: front matter wins', TextInfo::deriveTitle('markdown', "---\ntitle: \"From front matter\"\n---\n# Heading\n"), 'From front matter');
$check('title: first heading', TextInfo::deriveTitle('markdown', "Intro line\n\n## The **real** title\n"), 'The real title');
$check('title: headings inside code blocks do not count', TextInfo::deriveTitle('markdown', "```\n# comment\n```\n# Proper heading\n"), 'Proper heading');
$check('title: escaped hash in a heading', TextInfo::deriveTitle('markdown', "# \\#1 priority\n"), '#1 priority');
$check('title: first line when there is no heading', TextInfo::deriveTitle('markdown', "\n\nJust *some* text\nmore\n"), 'Just some text');
$check('title: text file first line', TextInfo::deriveTitle('text', "\r\n  Shopping list  \r\npears\r\n"), 'Shopping list');
$check('title: empty document', TextInfo::deriveTitle('markdown', "\n \n"), null);
$check('title: long first lines are clipped', TextInfo::deriveTitle('text', str_repeat('word ', 30)), rtrim(substr(str_repeat('word ', 30), 0, 79)) . '…');
$check(
    'title: [toc], page breaks and formula blocks are skipped',
    TextInfo::deriveTitle('markdown', "\\[toc]\n\n\\\\pagebreak\n\n\$\$\nE = mc^2\n\$\$\n\nEnergy notes\n"),
    'Energy notes'
);
$check('title: code file first line', TextInfo::deriveTitle('code', "\n#!/usr/bin/env python3\nprint(1)\n"), '#!/usr/bin/env python3');

// ------------------------------------------------------------------ Summaries

$check(
    'summary: first paragraph after the title',
    TextInfo::summary('markdown', "---\ntitle: x\n---\n# Title\n\nFirst *paragraph* line\nsecond line.[^1]\n\nNext paragraph\n"),
    'First paragraph line second line.'
);
$check('summary: skips code blocks and images', TextInfo::summary('markdown', "```\ncode\n```\n![pic](a.png)\n\nReal text\n"), 'Real text');
$check('summary: skips [toc] and page breaks', TextInfo::summary('markdown', "# Title\n\n[toc]\n\n<!-- pagebreak -->\n\nFirst text.\n"), 'First text.');
$check(
    'summary: skips them as the visual editor saves them',
    TextInfo::summary('markdown', "\\[toc]\n\n\\\\pagebreak\n\n\\\\newpage\n\nAfter the marks.\n"),
    'After the marks.'
);
$check('summary: skips formula blocks', TextInfo::summary('markdown', "\$\$\n\\int_0^1 x\\,dx\n\$\$\n\nAfter math.\n"), 'After math.');
$check('summary: a formula block ends the paragraph', TextInfo::summary('markdown', "Before it.\n\$\$\nx^2\n\$\$\nAfter it.\n"), 'Before it.');
$check('summary: inline formulas stay in the text', TextInfo::summary('markdown', "Area is \$\\pi r^2\$ here.\n"), 'Area is $\pi r^2$ here.');
$check('summary: code files collapse whitespace', TextInfo::summary('code', "def main():\n    return 1\n"), 'def main(): return 1');
$check(
    'summary: a long file cut inside a character',
    TextInfo::summary('code', str_repeat('a', 1999) . 'é and more'),
    str_repeat('a', 239) . '…'
);
$check('summary: text files join lines', TextInfo::summary('text', "pears\r\nbananas\r\n\r\napples\r\n"), 'pears bananas apples');

// ------------------------------------------------------------------ Small helpers

$check('words: accents and dashes', TextInfo::wordCount('Café crème — naïve résumé'), 4);
$check('words: apostrophes and hyphens join', TextInfo::wordCount("don't stop-me now"), 3);
$check('front matter: split', TextInfo::splitFrontMatter("---\na: 1\n---\nbody"), ['a: 1', 'body']);
$check('front matter: none', TextInfo::splitFrontMatter("# No front matter\n---\n"), [null, "# No front matter\n---\n"]);
$check('front matter: value without quotes', TextInfo::frontMatterValue("title: 'Quoted'\ntags: [a]", 'title'), 'Quoted');
$check('clip: counts characters, not bytes', TextInfo::clip('ééééé', 4), 'ééé…');
$check('utf-8: valid', TextInfo::isUtf8('café'), true);
$check('utf-8: Windows-1252 bytes are not', TextInfo::isUtf8("caf\xE9"), false);

// ------------------------------------------------------------------ Search syntax

$check('query: one word matches as a prefix', Search::ftsQuery('pears'), '"pears"*');
$check('query: every word must appear', Search::ftsQuery('pears bananas'), '"pears" "bananas"*');
$check('query: phrases are not prefixes', Search::ftsQuery('"red apples"'), '"red apples"');
$check('query: -word leaves documents out', Search::ftsQuery('pears -bananas'), '"pears" NOT "bananas"*');
$check('query: -"phrase" leaves documents out', Search::ftsQuery('a -"b c" d'), '"a" "d"* NOT "b c"');
$check('query: only exclusions finds nothing', Search::ftsQuery('-bananas'), null);
$check('query: blank', Search::ftsQuery('   '), null);
$check('query: punctuation only', Search::ftsQuery('!!! ?? -'), null);
$check('query: an unclosed quote is ignored', Search::ftsQuery('say "hello'), '"say" "hello"*');
$check('query: quotes inside words are dropped', Search::ftsQuery('ab"c'), '"ab" "c"*');

if (!extension_loaded('pdo_sqlite')) {
    $results['skip']++;
    echo "SKIP  search against SQLite: pdo_sqlite is not available\n";
} else {
    $db = new PDO('sqlite::memory:');
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    // The same index the app builds (see Schema.php).
    $db->exec("CREATE VIRTUAL TABLE documents_fts USING fts5(title, content, tags, tokenize = '" . Schema::FTS_TOKENIZE . "')");
    $insert = $db->prepare('INSERT INTO documents_fts (rowid, title, content, tags) VALUES (?, ?, ?, ?)');
    foreach ([
        1 => ['Fruit', 'Pears and bananas', 'groceries'],
        2 => ['Notes', 'Only pears here', ''],
        3 => ['Café', 'Café crème — naïve résumé', 'french'],
        4 => ['Salad', 'Red apples and green pears', 'groceries home'],
    ] as $id => [$title, $content, $tags]) {
        $insert->execute([$id, $title, $content, $tags]);
    }
    $find = static function (string $typed) use ($db): array {
        $query = Search::ftsQuery($typed);
        if ($query === null) {
            return [];
        }
        $statement = $db->prepare('SELECT rowid FROM documents_fts WHERE documents_fts MATCH ? ORDER BY rowid');
        $statement->execute([$query]);
        return array_map('intval', $statement->fetchAll(PDO::FETCH_COLUMN));
    };
    $check('search: a word', $find('pears'), [1, 2, 4]);
    $check('search: a word being typed', $find('pea'), [1, 2, 4]);
    $check('search: all words must appear', $find('pears green'), [4]);
    $check('search: exclude a word', $find('pears -bananas'), [2, 4]);
    $check('search: exclude two words', $find('pears -bananas -green'), [2]);
    $check('search: exclude a phrase', $find('pears -"green pears"'), [1, 2]);
    $check('search: phrase in order', $find('"red apples"'), [4]);
    $check('search: phrase out of order', $find('"apples red"'), []);
    $check('search: accents are ignored', $find('cafe creme'), [3]);
    $check('search: accents typed match too', $find('résumé'), [3]);
    $check('search: tags are searched', $find('groceries'), [1, 4]);
    $check('search: odd input never errors', $find('C++ (x) "a* b" NEAR/2 ^c'), []);
}

// ------------------------------------------------------------------ Setup page: the search check

if (extension_loaded('pdo_sqlite')) {
    $check('setup: this SQLite can build the search index', Schema::hasFts5(), true);
    // Every SQLite refuses remove_diacritics 3 the way one older than 3.27 refuses 2.
    $check('setup: a refused tokenizer fails the check', Schema::hasFts5('unicode61 remove_diacritics 3'), false);
    $check('setup: the SQLite version is read', (bool)preg_match('/^\d+\.\d+\.\d+/', (string)Schema::sqliteVersion()), true);
    $fts = array_values(array_filter(Setup::checks(null), static fn (array $c): bool => $c['id'] === 'fts5'));
    $check('setup: the search check passes here', $fts[0]['status'] ?? null, 'ok');
}
$check('setup: search status, available', Setup::searchStatus(true, '3.46.1'), ['ok', 'Available (SQLite 3.46.1).']);
$check('setup: search status, SQLite too old', Setup::searchStatus(false, '3.26.0'), ['fail', "This PHP's SQLite is version 3.26.0, and search needs 3.27 or newer."]);
$check('setup: search status, 3.27 without FTS5', Setup::searchStatus(false, '3.27.0'), ['fail', "This PHP's SQLite 3.27.0 was built without FTS5."]);
$check('setup: search status, version unknown', Setup::searchStatus(false, null), ['fail', "This PHP's SQLite was built without FTS5."]);

// ------------------------------------------------------------------ Library: text into Markdown, the date filter

if (!extension_loaded('pdo_sqlite')) {
    $results['skip']++;
    echo "SKIP  library checks: pdo_sqlite is not available\n";
} else {
    $dataDir = sys_get_temp_dir() . '/mde-test-' . bin2hex(random_bytes(6));
    foreach (['', '/files', '/versions', '/media'] as $sub) {
        mkdir($dataDir . $sub, 0700, true);
    }
    file_put_contents($dataDir . '/config.php', "<?php\nreturn [];\n");
    $previousDataDir = getenv('MDE_DATA_DIR');
    putenv('MDE_DATA_DIR=' . $dataDir);
    App::reset();
    $app = App::boot();
    /** The error code a call stops with, or null when it doesn't. */
    $errorOf = static function (callable $fn): ?string {
        try {
            $fn();
            return null;
        } catch (HttpError $e) {
            return $e->errorCode;
        }
    };
    try {
        $docs = new Documents($app);
        $text = $docs->create(['type' => 'text', 'content' => "Shopping list\npears\n", 'eol' => 'crlf']);
        $txtPath = $app->path('files/' . $docs->row($text['id'])['file_path']);
        $bytes = file_get_contents($txtPath);

        $md = $docs->convert($text['id'], 'markdown');
        $mdPath = $app->path('files/' . $docs->row($text['id'])['file_path']);
        $check('convert: a text document becomes Markdown', [$md['type'], $md['ext'], substr($mdPath, -3)], ['markdown', 'md', '.md']);
        $check('convert: the file keeps its bytes and line endings', file_get_contents($mdPath), $bytes);
        $check('convert: the .txt file is gone', is_file($txtPath), false);
        $check('convert: same content, same hash', $md['hash'], $text['hash']);

        $back = $docs->convert($text['id'], 'text');
        $check('convert: and back to plain text', [$back['type'], $back['ext'], is_file($mdPath), file_get_contents($txtPath)], ['text', 'txt', false, $bytes]);
        $check('convert: to the same type changes nothing', $docs->convert($text['id'], 'text'), $back);

        $auto = $docs->create(['type' => 'text', 'content' => "# Big title\nbody\n"]);
        $check('convert: an automatic title follows the new type', [$auto['title'], $docs->convert($auto['id'], 'markdown')['title']], ['# Big title', 'Big title']);
        $named = $docs->create(['type' => 'text', 'title' => 'My list', 'content' => "# Heading\n"]);
        $check('convert: a chosen title stays', $docs->convert($named['id'], 'markdown')['title'], 'My list');

        $code = $docs->create(['type' => 'code', 'title' => 'main.py', 'content' => "print('hello')\n"]);
        $check('convert: code files are refused', $errorOf(static fn () => $docs->convert($code['id'], 'markdown')), 'bad_type');
        $check('convert: only Markdown or plain text', $errorOf(static fn () => $docs->convert($text['id'], 'code')), 'bad_type');
        $docs->update($text['id'], ['locked' => true]);
        $check('convert: locked documents are refused', $errorOf(static fn () => $docs->convert($text['id'], 'markdown')), 'locked');
        $docs->update($text['id'], ['locked' => false]);
        $docs->trash($named['id']);
        $check('convert: documents in the trash are refused', $errorOf(static fn () => $docs->convert($named['id'], 'text')), 'trashed');

        $check('since: a time as stored', Documents::cleanSince('2026-12-01T08:00:00Z'), '2026-12-01T08:00:00Z');
        $check('since: other formats are ignored', Documents::cleanSince('2026-12-01'), null);
        $check('since: impossible dates are ignored', Documents::cleanSince('2026-02-30T00:00:00Z'), null);
        $check('since: anything but text is ignored', Documents::cleanSince(['2026-12-01T08:00:00Z']), null);

        $app->db()->exec("UPDATE documents SET updated_at = '2020-01-01T00:00:00Z' WHERE id = " . (int)$code['id']);
        $ids = static fn (array $list): array => array_map(static fn (array $d): int => (int)$d['id'], $list);
        $recent = $ids($docs->list(['since' => '2025-01-01T00:00:00Z']));
        $check('since: the library leaves older documents out', [in_array($code['id'], $recent, true), in_array($text['id'], $recent, true)], [false, true]);
        $check('since: a filter it can\'t read shows everything', in_array($code['id'], $ids($docs->list(['since' => 'last week'])), true), true);
        $search = new Search($app);
        $check('since: search finds the older document without it', count($search->run('hello', [])), 1);
        $check('since: and leaves it out with it', count($search->run('hello', ['since' => '2025-01-01T00:00:00Z'])), 0);

        // -------------------------------------------------------------- Version history
        $db = $app->db();
        $check('schema: the database is at the latest version', (int)$db->query('PRAGMA user_version')->fetchColumn(), Schema::latest());
        $columns = static fn (string $table): array => array_column($db->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC), 'name');
        $check('schema: versions know when their text was saved', in_array('content_at', $columns('versions'), true), true);
        $check('schema: pictures have a fingerprint', in_array('hash', $columns('media'), true), true);

        $page = $docs->create(['type' => 'markdown', 'content' => "# One\n\nfirst\n"]);
        $id = (int)$page['id'];
        $two = $docs->save($id, "# Two\n\nsecond\n", $page['hash'], false, false, 'crlf')['document'];
        $list = $docs->versions($id)['versions'];
        $check('versions: the first save keeps the original', [count($list), $list[0]['reason'], $list[0]['hash']], [1, 'original', $page['hash']]);
        $db->exec("UPDATE versions SET created_at = '2020-01-01T00:00:00Z' WHERE document_id = $id"); // as if saved long ago
        $three = $docs->save($id, "# Three\n", $two['hash'], false, false)['document'];
        $list = $docs->versions($id)['versions'];
        $check('versions: newest first', array_column($list, 'hash'), [$two['hash'], $page['hash']]);
        $original = (int)$list[1]['id'];
        $check('versions: the text of one', $docs->version($id, $original)['content'], "# One\n\nfirst\n");
        $check('versions: only the document\'s own', $errorOf(static fn () => $docs->version((int)$text['id'], $original)), 'version_missing');

        $check('restore: refused when the text changed since', $errorOf(static fn () => $docs->restoreVersion($id, $original, $page['hash'])), 'conflict');
        $file = $app->path('files/' . $docs->row($id)['file_path']);
        $restored = $docs->restoreVersion($id, $original, $three['hash']);
        $check(
            'restore: the old text is back, title too',
            [$restored['unchanged'], $restored['content'], $restored['document']['title'], file_get_contents($file), $docs->row($id)['eol']],
            [false, "# One\n\nfirst\n", 'One', "# One\n\nfirst\n", 'lf']
        );
        $list = $docs->versions($id)['versions'];
        $check('restore: the text it replaced is kept first', [$list[0]['reason'], $list[0]['hash']], ['restore', $three['hash']]);
        $check('restore: the same text again changes nothing', $docs->restoreVersion($id, $original, null)['unchanged'], true);
        $docs->restoreVersion($id, (int)$list[1]['id'], null);
        $check('restore: a version with Windows line endings keeps them', [file_get_contents($file), $docs->row($id)['eol']], ["# Two\r\n\r\nsecond\r\n", 'crlf']);
        $docs->update($id, ['locked' => true]);
        $check('restore: locked documents are refused', $errorOf(static fn () => $docs->restoreVersion($id, $original, null)), 'locked');
        $docs->update($id, ['locked' => false]);
        $docs->trash($id);
        $check('restore: documents in the trash are refused', $errorOf(static fn () => $docs->restoreVersion($id, $original, null)), 'trashed');
        $docs->restore($id);

        // -------------------------------------------------------------- Export
        $check('meta: whether the title follows the text', [$docs->meta($docs->row($id))['title_auto'], $docs->meta($docs->row((int)$named['id']))['title_auto']], [true, false]);
        $exported = $ids($docs->exportList());
        $check('export: documents in the trash are left out', [in_array($id, $exported, true), in_array((int)$named['id'], $exported, true)], [true, false]);
        $opened = $docs->row($id)['opened_at'];
        $check(
            'export: the text, with \n line breaks, leaving out trashed and missing ones',
            $docs->contents([$id, (int)$named['id'], 999999, 0, -3, $id]),
            [['id' => $id, 'content' => "# Two\n\nsecond\n"]]
        );
        $check('export: reading it does not count as opening it', $docs->row($id)['opened_at'], $opened);
        $check('export: at most 100 at a time', $errorOf(static fn () => $docs->contents(range(1, 101))), 'too_many');

        // -------------------------------------------------------------- Importing
        $start = Db::now();
        $imported = $docs->create([
            'type' => 'markdown', 'content' => "# Imported\n", 'imported' => true, 'favorite' => true, 'locked' => true,
            'updated_at' => '2024-03-14T21:09:26Z', 'created_at' => '2025-01-01T00:00:00Z',
        ]);
        $row = $docs->row((int)$imported['id']);
        $check(
            'import: the file\'s own dates, never created after it last changed',
            [$row['updated_at'], $row['content_updated_at'], $row['created_at']],
            ['2024-03-14T21:09:26Z', '2024-03-14T21:09:26Z', '2024-03-14T21:09:26Z']
        );
        $check('import: not counted as opened; favorite and locked', [$row['opened_at'], (int)$row['favorite'], (int)$row['locked']], [null, 1, 1]);
        $older = $docs->create(['type' => 'text', 'content' => "older\n", 'imported' => true, 'updated_at' => '2024-03-14T21:09:26Z', 'created_at' => '2020-02-02T02:02:02Z']);
        $check('import: an earlier created date is kept', $docs->row((int)$older['id'])['created_at'], '2020-02-02T02:02:02Z');
        $future = $docs->row((int)$docs->create(['type' => 'text', 'content' => "future\n", 'updated_at' => '2999-01-01T00:00:00Z'])['id']);
        $check('import: a date in the future becomes now', strcmp($future['updated_at'], Db::now()) <= 0 && strcmp($future['updated_at'], $start) >= 0, true);
        $odd = $docs->row((int)$docs->create(['type' => 'text', 'content' => "odd\n", 'updated_at' => 'yesterday'])['id']);
        $check('import: a date it can\'t read means now', [strcmp($odd['updated_at'], $start) >= 0, $odd['opened_at'] !== null], [true, true]);
        $check('duplicates: the same text is refused', $errorOf(static fn () => $docs->create(['type' => 'markdown', 'content' => "# Imported\n"])), 'duplicate');
        $check('duplicates: unless asked for', $docs->create(['type' => 'markdown', 'content' => "# Imported\n", 'allow_duplicate' => true])['title'], 'Imported');
        $check('duplicates: empty files never are', $errorOf(static fn () => [$docs->create(['type' => 'text', 'content' => '']), $docs->create(['type' => 'text', 'content' => ''])]), null);

        // -------------------------------------------------------------- Pictures
        $png = "\x89PNG\r\n\x1a\n not really a picture";
        $pngHash = hash('sha256', $png);
        $addMedia = static function (?int $documentId, string $name, string $original, int $size, ?string $hash, ?string $bytes) use ($db, $app): void {
            Db::run($db, 'INSERT INTO media (document_id, file_name, original_name, mime, size, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
                $documentId, $name, $original, 'image/png', $size, $hash, Db::now(),
            ]);
            if ($bytes !== null) {
                file_put_contents($app->path('media/' . $name), $bytes);
            }
        };
        $loose = str_repeat('a', 32) . '.png';
        $taken = str_repeat('b', 32) . '.png';
        $twin = str_repeat('c', 32) . '.png';
        $addMedia(null, $loose, 'logo.png', strlen($png), null, $png); // uploaded before fingerprints existed
        $addMedia($id, $taken, 'other.png', 3, null, null);
        $withPicture = $docs->create(['type' => 'markdown', 'content' => "![](media/$loose)\n", 'media' => [$loose, $taken, '../config.php', 42]]);
        $owners = Db::all($db, 'SELECT document_id FROM media WHERE file_name IN (?, ?) ORDER BY file_name', [$loose, $taken]);
        $check('import: its pictures go with it, others\' stay theirs', array_map('intval', array_column($owners, 'document_id')), [(int)$withPicture['id'], $id]);

        $media = new Media($app);
        $found = $media->find([
            ['hash' => $pngHash, 'size' => strlen($png), 'name' => $loose],
            ['hash' => strtoupper($pngHash), 'size' => strlen($png)],
            ['hash' => hash('sha256', 'other'), 'size' => strlen($png), 'name' => $loose],
            ['hash' => str_repeat('0', 64), 'size' => 1],
            ['hash' => 'not a hash', 'size' => 1],
            'nonsense',
        ]);
        $check('media: found by the name an export gave it', $found[0]['name'] ?? null, $loose);
        $check('media: and given its fingerprint then', Db::value($db, 'SELECT hash FROM media WHERE file_name = ?', [$loose]), $pngHash);
        $check('media: found by fingerprint', $found[1]['url'] ?? null, "media/$loose");
        $check('media: the same name with other bytes is not it; unknown and odd ones are null', array_slice($found, 2), [null, null, null, null]);
        $addMedia(null, $twin, 'twin.png', strlen($png), $pngHash, $png);
        unlink($app->path('media/' . $loose));
        $check('media: a picture whose file is gone is skipped', $media->find([['hash' => $pngHash, 'size' => strlen($png), 'name' => $loose]])[0]['name'] ?? null, $twin);
        $check('media: at most 500 at a time', [$errorOf(static fn () => $media->find(array_fill(0, 501, []))), $errorOf(static fn () => $media->find(['a' => 1]))], ['bad_request', 'bad_request']);
        $check('media: original names for export', [$media->originalNames()[$twin] ?? null, $media->originalNames()[$loose] ?? null], ['twin.png', 'logo.png']);

        // -------------------------------------------------------------- The trash empties itself
        $ago = static fn (int $days, int $seconds = 0): string => gmdate('Y-m-d\TH:i:s\Z', time() - $days * 86400 - $seconds);
        $old = $docs->create(['type' => 'text', 'content' => "old trash\n"]);
        $docs->save((int)$old['id'], "old trash, edited\n", null, false, true);
        $oldRow = $docs->row((int)$old['id']);
        $recent = $docs->create(['type' => 'text', 'content' => "recent trash\n"]);
        $docs->trash((int)$old['id']);
        $docs->trash((int)$recent['id']);
        Db::run($db, 'UPDATE documents SET trashed_at = ? WHERE id = ?', [$ago(30, 60), $old['id']]);
        Db::run($db, 'UPDATE documents SET trashed_at = ? WHERE id = ?', [$ago(29), $recent['id']]);
        $check('trash: (the old one has versions)', is_dir($app->path('versions/' . $oldRow['uid'])), true);
        $check('trash: nothing goes when it is kept for ever', $docs->purgeExpired(0), 0);
        $check('trash: what is older than the limit goes', $docs->purgeExpired(30), 1);
        $check(
            'trash: its row, file and versions are gone',
            [$errorOf(static fn () => $docs->row((int)$old['id'])), is_file($app->path('files/' . $oldRow['file_path'])), is_dir($app->path('versions/' . $oldRow['uid']))],
            ['not_found', false, false]
        );
        $check('trash: newer ones stay', $docs->row((int)$recent['id'])['trashed_at'] !== null, true);

        Db::run($db, 'UPDATE documents SET trashed_at = ? WHERE id = ?', [$ago(31), $recent['id']]);
        $docs->purgeExpiredDaily();
        $check('daily: opening the library empties the old trash', $errorOf(static fn () => $docs->row((int)$recent['id'])), 'not_found');
        $later = $docs->create(['type' => 'text', 'content' => "later trash\n"]);
        $docs->trash((int)$later['id']);
        Db::run($db, 'UPDATE documents SET trashed_at = ? WHERE id = ?', [$ago(31), $later['id']]);
        $docs->purgeExpiredDaily();
        $check('daily: at most once a day', $errorOf(static fn () => $docs->row((int)$later['id'])), null);
        Db::run($db, 'UPDATE settings SET value = ? WHERE key = ?', [(string)(time() - 86400 - 5), 'maintenance.trash_checked_at']);
        $docs->purgeExpiredDaily();
        $check('daily: and again a day later', $errorOf(static fn () => $docs->row((int)$later['id'])), 'not_found');

        $configFile = $dataDir . '/config.php';
        $daysFor = static function (string $value) use ($configFile): int {
            file_put_contents($configFile, "<?php\nreturn ['trash_days' => $value];\n");
            if (function_exists('opcache_invalidate')) {
                opcache_invalidate($configFile, true);
            }
            App::reset();
            return (new Documents(App::boot()))->trashDays();
        };
        $check('trash days: as set, 0 to keep the trash', [$daysFor('7'), $daysFor("'14'"), $daysFor('0')], [7, 14, 0]);
        $check('trash days: anything else means 30', $daysFor("'soon'"), 30);
        $check('trash days: never below 0 or over ten years', [$daysFor('-5'), $daysFor('99999')], [0, 3650]);
        $check('trash days: 30 when not set', $daysFor('null'), 30);
    } finally {
        $docs = $search = $app = null;
        App::reset();
        putenv($previousDataDir === false ? 'MDE_DATA_DIR' : 'MDE_DATA_DIR=' . $previousDataDir);
        Files::removeTree($dataDir);
    }
}

// ------------------------------------------------------------------ Result

printf("\n%d passed, %d failed%s\n", $results['pass'], $results['fail'], $results['skip'] ? ", {$results['skip']} skipped" : '');
exit($results['fail'] > 0 ? 1 : 0);

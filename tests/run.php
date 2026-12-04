<?php
declare(strict_types=1);

// Quick checks for the text and search helpers. From the repo folder:
//
//   php tests/run.php
//
// Needs only PHP. The search checks run against a throwaway in-memory SQLite database
// and are skipped when pdo_sqlite is missing. Nothing here touches your documents.
// (This folder is blocked from the web by .htaccess.)

require dirname(__DIR__) . '/app/bootstrap.php';
ini_set('display_errors', '1');

use Mde\Search;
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
    $db->exec("CREATE VIRTUAL TABLE documents_fts USING fts5(title, content, tags, tokenize = 'unicode61 remove_diacritics 2')");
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

// ------------------------------------------------------------------ Result

printf("\n%d passed, %d failed%s\n", $results['pass'], $results['fail'], $results['skip'] ? ", {$results['skip']} skipped" : '');
exit($results['fail'] > 0 ? 1 : 0);

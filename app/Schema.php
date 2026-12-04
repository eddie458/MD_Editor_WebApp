<?php
declare(strict_types=1);

namespace Mde;

/** Database tables, created and upgraded in numbered steps. */
final class Schema
{
    /**
     * How the search index splits text into words. remove_diacritics 2 lets "cafe" find "café",
     * even in letters with two accents; SQLite only knows it from version 3.27 on.
     */
    public const FTS_TOKENIZE = 'unicode61 remove_diacritics 2';
    public const FTS_MIN_SQLITE = '3.27';

    /** @var array<int, list<string>> Each step runs once, in order. */
    private const MIGRATIONS = [
        1 => [
            'CREATE TABLE users (
                id INTEGER PRIMARY KEY,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )',
            'CREATE TABLE login_attempts (
                id INTEGER PRIMARY KEY,
                ip TEXT NOT NULL,
                username TEXT NOT NULL DEFAULT \'\',
                success INTEGER NOT NULL DEFAULT 0,
                attempted_at INTEGER NOT NULL
            )',
            'CREATE INDEX login_attempts_ip ON login_attempts (ip, attempted_at)',
            'CREATE INDEX login_attempts_user ON login_attempts (username, attempted_at)',

            'CREATE TABLE folders (
                id INTEGER PRIMARY KEY,
                parent_id INTEGER REFERENCES folders (id),
                name TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )',
            'CREATE UNIQUE INDEX folders_name ON folders (IFNULL(parent_id, 0), name COLLATE NOCASE)',

            // One row per document. The text itself is a real file in files/.
            'CREATE TABLE documents (
                id INTEGER PRIMARY KEY,
                uid TEXT NOT NULL UNIQUE,
                title TEXT NOT NULL,
                title_auto INTEGER NOT NULL DEFAULT 1,
                type TEXT NOT NULL,
                ext TEXT NOT NULL,
                language TEXT,
                folder_id INTEGER REFERENCES folders (id) ON DELETE SET NULL,
                file_path TEXT NOT NULL,
                size INTEGER NOT NULL DEFAULT 0,
                content_hash TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT \'\',
                word_count INTEGER NOT NULL DEFAULT 0,
                eol TEXT NOT NULL DEFAULT \'lf\',
                font_family TEXT,
                font_size INTEGER,
                line_height REAL,
                favorite INTEGER NOT NULL DEFAULT 0,
                trashed_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                content_updated_at TEXT NOT NULL,
                opened_at TEXT
            )',
            'CREATE INDEX documents_folder ON documents (folder_id)',
            'CREATE INDEX documents_updated ON documents (updated_at)',
            'CREATE INDEX documents_hash ON documents (content_hash)',

            'CREATE TABLE tags (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                created_at TEXT NOT NULL
            )',
            'CREATE TABLE document_tags (
                document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
                tag_id INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
                PRIMARY KEY (document_id, tag_id)
            )',
            'CREATE INDEX document_tags_tag ON document_tags (tag_id)',

            // Snapshots taken before saves, shown on the version history screen.
            'CREATE TABLE versions (
                id INTEGER PRIMARY KEY,
                document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
                file_path TEXT NOT NULL,
                size INTEGER NOT NULL,
                content_hash TEXT NOT NULL,
                reason TEXT NOT NULL DEFAULT \'save\',
                created_at TEXT NOT NULL
            )',
            'CREATE INDEX versions_document ON versions (document_id, id)',

            'CREATE TABLE media (
                id INTEGER PRIMARY KEY,
                document_id INTEGER REFERENCES documents (id) ON DELETE SET NULL,
                file_name TEXT NOT NULL UNIQUE,
                original_name TEXT NOT NULL DEFAULT \'\',
                mime TEXT NOT NULL,
                size INTEGER NOT NULL,
                width INTEGER,
                height INTEGER,
                created_at TEXT NOT NULL
            )',

            'CREATE TABLE settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )',

            // Full-text search over titles, text and tag names (rowid = documents.id).
            "CREATE VIRTUAL TABLE documents_fts USING fts5(title, content, tags, tokenize = '" . self::FTS_TOKENIZE . "')",
        ],
        // Phase 2: a document can be locked against editing (code files, finished notes).
        2 => [
            'ALTER TABLE documents ADD COLUMN locked INTEGER NOT NULL DEFAULT 0',
        ],
        // Phase 3: when the text in each snapshot was saved (created_at is when it was replaced).
        3 => [
            'ALTER TABLE versions ADD COLUMN content_at TEXT',
        ],
        // Phase 3: a fingerprint (SHA-256) of each picture, so the same picture is stored once
        // and importing a folder or .zip again can tell which pictures are already here.
        4 => [
            'ALTER TABLE media ADD COLUMN hash TEXT',
            'CREATE INDEX media_hash ON media (hash)',
        ],
    ];

    public static function latest(): int
    {
        return max(array_keys(self::MIGRATIONS));
    }

    public static function migrate(\PDO $pdo): void
    {
        $current = (int)$pdo->query('PRAGMA user_version')->fetchColumn();
        if ($current >= self::latest()) {
            return;
        }
        Db::transaction($pdo, static function () use ($pdo): void {
            // Read again under the write lock, in case another request just migrated.
            $current = (int)$pdo->query('PRAGMA user_version')->fetchColumn();
            foreach (self::MIGRATIONS as $version => $statements) {
                if ($version <= $current) {
                    continue;
                }
                foreach ($statements as $sql) {
                    $pdo->exec($sql);
                }
                $pdo->exec('PRAGMA user_version = ' . (int)$version);
            }
        });
    }

    /**
     * True when this PHP's SQLite can build the search index: FTS5 with the tokenizer above. An
     * SQLite older than 3.27 has FTS5 but refuses remove_diacritics 2. (The checks pass another
     * tokenizer to see a refusal.)
     */
    public static function hasFts5(string $tokenize = self::FTS_TOKENIZE): bool
    {
        if (!extension_loaded('pdo_sqlite')) {
            return false;
        }
        try {
            $pdo = new \PDO('sqlite::memory:', null, null, [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION]);
            $pdo->exec("CREATE VIRTUAL TABLE t USING fts5(x, tokenize = '" . str_replace("'", "''", $tokenize) . "')");
            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    /** This PHP's SQLite version, such as "3.46.1", or null when it can't be read. */
    public static function sqliteVersion(): ?string
    {
        if (!extension_loaded('pdo_sqlite')) {
            return null;
        }
        try {
            $version = (new \PDO('sqlite::memory:'))->query('SELECT sqlite_version()')->fetchColumn();
            return is_string($version) ? $version : null;
        } catch (\Throwable) {
            return null;
        }
    }
}

<?php
declare(strict_types=1);

namespace Mde;

/**
 * Library documents. Each one is a real file in the data folder's files/ directory
 * (.md, .txt or .code, under a random ID), described by a row in the documents table.
 *
 * Code documents keep their file name (such as "main.py") as the title. Their files are
 * stored as .code whatever the language, so a stored file can never be run by the server.
 */
final class Documents
{
    public const TYPES = ['markdown', 'text', 'code'];
    public const MARKDOWN_EXTS = ['md', 'markdown', 'mdown', 'mkd'];
    public const TEXT_EXTS = ['txt', 'text', 'log'];
    public const MAX_BYTES = 10 * 1024 * 1024;
    public const MAX_TITLE = 200;
    /** A code file's extension, taken from its name ("py" in "main.py"). */
    private const CODE_EXT = '/^[a-z0-9][a-z0-9_+-]{0,15}$/';
    private const MAX_LANGUAGE = 40;

    /** Snapshots: one before the first change, then at most one per gap, and the newest 50 kept. */
    private const SNAPSHOT_GAP = 600;
    private const SNAPSHOT_GAP_MANUAL = 60;
    private const SNAPSHOTS_KEPT = 50;

    private Tags $tags;

    public function __construct(private App $app)
    {
        $this->tags = new Tags($app);
    }

    private function db(): \PDO
    {
        return $this->app->db();
    }

    // ------------------------------------------------------------------ Reading

    /** @return array<string, mixed> */
    public function row(int $id): array
    {
        $row = Db::one($this->db(), 'SELECT * FROM documents WHERE id = ?', [$id]);
        if ($row === null) {
            throw new HttpError(404, 'not_found', 'That document does not exist any more.');
        }
        return $row;
    }

    /**
     * The shape the browser receives.
     *
     * @param array<string, mixed> $row
     * @param list<string>|null $tags
     * @return array<string, mixed>
     */
    public function meta(array $row, ?array $tags = null): array
    {
        return [
            'id' => (int)$row['id'],
            'title' => (string)$row['title'],
            'type' => (string)$row['type'],
            'ext' => (string)$row['ext'],
            'folder_id' => $row['folder_id'] !== null ? (int)$row['folder_id'] : null,
            'tags' => $tags ?? $this->tags->forDocument((int)$row['id']),
            'size' => (int)$row['size'],
            'hash' => (string)$row['content_hash'],
            'summary' => (string)$row['summary'],
            'words' => (int)$row['word_count'],
            'eol' => (string)$row['eol'],
            'language' => $row['language'] !== null && $row['language'] !== '' ? (string)$row['language'] : null,
            'locked' => (bool)($row['locked'] ?? 0),
            'font' => [
                'family' => $row['font_family'] !== null ? (string)$row['font_family'] : null,
                'size' => $row['font_size'] !== null ? (int)$row['font_size'] : null,
                'line_height' => $row['line_height'] !== null ? (float)$row['line_height'] : null,
            ],
            'favorite' => (bool)$row['favorite'],
            'trashed_at' => $row['trashed_at'],
            'created_at' => $row['created_at'],
            'updated_at' => $row['updated_at'],
            'content_updated_at' => $row['content_updated_at'],
            'opened_at' => $row['opened_at'],
        ];
    }

    /**
     * @param array<string, mixed> $f view (all|recent|favorites|trash|folder|tag), folder, tag, type, sort, order
     * @return list<array<string, mixed>>
     */
    public function list(array $f): array
    {
        $where = [];
        $params = [];
        $view = (string)($f['view'] ?? 'all');
        $where[] = $view === 'trash' ? 'd.trashed_at IS NOT NULL' : 'd.trashed_at IS NULL';
        if ($view === 'favorites') {
            $where[] = 'd.favorite = 1';
        } elseif ($view === 'folder') {
            $folder = (int)($f['folder'] ?? 0);
            if ($folder > 0) {
                $where[] = 'd.folder_id = ?';
                $params[] = $folder;
            } else {
                $where[] = 'd.folder_id IS NULL';
            }
        } elseif ($view === 'tag') {
            $where[] = 'd.id IN (SELECT document_id FROM document_tags WHERE tag_id = ?)';
            $params[] = (int)($f['tag'] ?? 0);
        }
        $type = (string)($f['type'] ?? '');
        if (in_array($type, self::TYPES, true)) {
            $where[] = 'd.type = ?';
            $params[] = $type;
        }

        $sort = (string)($f['sort'] ?? 'updated');
        $column = match ($sort) {
            'name' => 'd.title COLLATE NOCASE',
            'created' => 'd.created_at',
            'size' => 'd.size',
            default => 'd.updated_at',
        };
        $direction = ($f['order'] ?? ($sort === 'name' ? 'asc' : 'desc')) === 'asc' ? 'ASC' : 'DESC';
        $limit = 1000;
        if ($view === 'recent') {
            $column = 'COALESCE(d.opened_at, d.updated_at)';
            $direction = 'DESC';
            $limit = 30;
        } elseif ($view === 'trash') {
            $column = 'd.trashed_at';
            $direction = 'DESC';
        }

        $rows = Db::all($this->db(), 'SELECT d.* FROM documents d WHERE ' . implode(' AND ', $where)
            . " ORDER BY $column $direction, d.id DESC LIMIT $limit", $params);
        $tags = $this->tags->forDocuments(array_map(static fn (array $r): int => (int)$r['id'], $rows));
        return array_map(fn (array $r): array => $this->meta($r, $tags[(int)$r['id']] ?? []), $rows);
    }

    /** @return array{document: array<string, mixed>, content: string} */
    public function open(int $id): array
    {
        $row = $this->row($id);
        $content = self::forBrowser($this->readFile($row));
        Db::run($this->db(), 'UPDATE documents SET opened_at = ? WHERE id = ?', [Db::now(), $id]);
        return ['document' => $this->meta($row), 'content' => $content];
    }

    /** @param array<string, mixed> $row */
    private function readFile(array $row): string
    {
        $bytes = @file_get_contents($this->app->path('files/' . $row['file_path']));
        if ($bytes === false) {
            throw new HttpError(500, 'file_missing', 'The file for "' . $row['title'] . '" is missing from the data folder.');
        }
        return $bytes;
    }

    // ------------------------------------------------------------------ Writing

    /**
     * @param array<string, mixed> $in type, title, content, folder_id, tags, eol, ext, font, allow_duplicate
     * @return array<string, mixed>
     */
    public function create(array $in): array
    {
        $db = $this->db();
        $type = (string)($in['type'] ?? 'markdown');
        if (!in_array($type, self::TYPES, true)) {
            throw new HttpError(422, 'bad_type', 'Only Markdown, text and code documents can be saved.');
        }
        if ($type === 'code') {
            $ext = '';
        } else {
            $ext = strtolower(ltrim((string)($in['ext'] ?? ''), '.'));
            $allowed = $type === 'markdown' ? self::MARKDOWN_EXTS : self::TEXT_EXTS;
            if (!in_array($ext, $allowed, true)) {
                $ext = $allowed[0];
            }
        }
        $content = self::checkContent($in['content'] ?? '');
        $eol = self::checkEol($in['eol'] ?? 'lf');
        $bytes = self::forDisk($content, $eol);
        $this->checkSize($bytes);
        $hash = hash('sha256', $bytes);

        if (empty($in['allow_duplicate']) && $bytes !== '') {
            $same = Db::all($db, 'SELECT * FROM documents WHERE content_hash = ? AND trashed_at IS NULL LIMIT 5', [$hash]);
            if ($same) {
                throw new HttpError(409, 'duplicate', 'This file is already in your library.', [
                    'duplicates' => array_map(fn (array $r): array => $this->meta($r), $same),
                ]);
            }
        }

        $title = self::cleanTitle((string)($in['title'] ?? ''), false);
        $titleAuto = $title === '' ? 1 : 0;
        if ($type === 'code') {
            // A code file is known by its name, never by its first line.
            $title = $title === '' ? 'untitled.txt' : $title;
            $titleAuto = 0;
            $ext = self::codeExt($title);
        } elseif ($title === '') {
            $title = TextInfo::deriveTitle($type, $content) ?? 'Untitled';
        }
        $language = self::cleanLanguage($in['language'] ?? null);
        $font = Settings::cleanFont($in['font'] ?? []);
        $tags = Tags::clean($in['tags'] ?? []);
        $uid = bin2hex(random_bytes(12));
        $relative = $uid . '.' . self::diskExt($type, $ext);
        $path = $this->app->path('files/' . $relative);

        Files::atomicWrite($path, $bytes);
        try {
            return Db::transaction($db, function () use ($db, $in, $type, $ext, $language, $content, $eol, $bytes, $hash, $title, $titleAuto, $font, $tags, $uid, $relative): array {
                $folder = (new Folders($this->app))->validId($in['folder_id'] ?? null);
                $now = Db::now();
                Db::run($db, 'INSERT INTO documents (uid, title, title_auto, type, ext, language, folder_id, file_path, size, content_hash,
                        summary, word_count, eol, font_family, font_size, line_height, created_at, updated_at, content_updated_at, opened_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
                    $uid, $title, $titleAuto, $type, $ext, $language, $folder, $relative, strlen($bytes), $hash,
                    TextInfo::summary($type, $content), TextInfo::wordCount($content), $eol,
                    $font['family'], $font['size'], $font['line_height'], $now, $now, $now, $now,
                ]);
                $id = (int)$db->lastInsertId();
                $this->tags->setForDocument($id, $tags);
                SearchIndex::put($db, $id, $title, $content, $tags);
                return $this->meta($this->row($id), $tags);
            });
        } catch (\Throwable $e) {
            @unlink($path);
            throw $e;
        }
    }

    /**
     * Save new content. $baseHash is the version the browser started from: if the file
     * changed since (another tab or device), the save stops with a conflict unless $force.
     *
     * @return array{document: array<string, mixed>, unchanged: bool}
     */
    public function save(int $id, mixed $content, ?string $baseHash, bool $force, bool $manual, mixed $eol = null): array
    {
        $db = $this->db();
        $content = self::checkContent($content);
        return Db::transaction($db, function () use ($db, $id, $content, $baseHash, $force, $manual, $eol): array {
            $row = $this->row($id);
            if ($row['trashed_at'] !== null) {
                throw new HttpError(409, 'trashed', 'This document is in the trash. Restore it before saving.');
            }
            if ((int)($row['locked'] ?? 0) === 1) {
                throw new HttpError(409, 'locked', 'This document is locked. Unlock it to save changes.');
            }
            $eol = $eol === null ? (string)$row['eol'] : self::checkEol($eol);
            $bytes = self::forDisk($content, $eol);
            $this->checkSize($bytes);
            $hash = hash('sha256', $bytes);
            if ($hash === $row['content_hash']) {
                return ['document' => $this->meta($row), 'unchanged' => true];
            }
            if ($baseHash !== null && !$force && !hash_equals((string)$row['content_hash'], $baseHash)) {
                throw new HttpError(409, 'conflict', 'This document was changed somewhere else after you opened it.', [
                    'document' => $this->meta($row),
                ]);
            }

            $this->snapshot($row, $manual);
            Files::atomicWrite($this->app->path('files/' . $row['file_path']), $bytes);

            $title = (string)$row['title'];
            if ((int)$row['title_auto'] === 1) {
                $title = TextInfo::deriveTitle((string)$row['type'], $content) ?? $title;
            }
            $now = Db::now();
            Db::run($db, 'UPDATE documents SET title = ?, size = ?, content_hash = ?, summary = ?, word_count = ?, eol = ?,
                    updated_at = ?, content_updated_at = ? WHERE id = ?', [
                $title, strlen($bytes), $hash, TextInfo::summary((string)$row['type'], $content),
                TextInfo::wordCount($content), $eol, $now, $now, $id,
            ]);
            $tags = $this->tags->forDocument($id);
            SearchIndex::put($db, $id, $title, $content, $tags);
            return ['document' => $this->meta($this->row($id), $tags), 'unchanged' => false];
        });
    }

    /**
     * Change the title, folder, tags, favorite flag, font, language or lock. The file is not touched.
     *
     * @param array<string, mixed> $in
     * @return array<string, mixed>
     */
    public function update(int $id, array $in): array
    {
        $db = $this->db();
        return Db::transaction($db, function () use ($db, $id, $in): array {
            $row = $this->row($id);
            $sets = [];
            $params = [];
            $touch = false;
            if (array_key_exists('title', $in)) {
                $title = self::cleanTitle((string)$in['title'], true);
                $sets[] = 'title = ?';
                $params[] = $title;
                $sets[] = 'title_auto = 0';
                if ($row['type'] === 'code') {
                    // Renaming "notes.txt" to "notes.py" changes the extension (the stored file keeps its name).
                    $sets[] = 'ext = ?';
                    $params[] = self::codeExt($title);
                }
                SearchIndex::setTitle($db, $id, $title);
                $touch = true;
            }
            if (array_key_exists('language', $in)) {
                $sets[] = 'language = ?';
                $params[] = self::cleanLanguage($in['language']);
            }
            if (array_key_exists('locked', $in)) {
                $sets[] = 'locked = ?';
                $params[] = !empty($in['locked']) ? 1 : 0;
            }
            if (array_key_exists('folder_id', $in)) {
                $sets[] = 'folder_id = ?';
                $params[] = (new Folders($this->app))->validId($in['folder_id']);
                $touch = true;
            }
            if (array_key_exists('favorite', $in)) {
                $sets[] = 'favorite = ?';
                $params[] = !empty($in['favorite']) ? 1 : 0;
            }
            if (array_key_exists('font', $in)) {
                $font = Settings::cleanFont($in['font']);
                array_push($sets, 'font_family = ?', 'font_size = ?', 'line_height = ?');
                array_push($params, $font['family'], $font['size'], $font['line_height']);
            }
            if (array_key_exists('tags', $in)) {
                $tags = Tags::clean($in['tags']);
                $this->tags->setForDocument($id, $tags);
                SearchIndex::setTags($db, $id, $tags);
                $touch = true;
            }
            if ($touch) {
                $sets[] = 'updated_at = ?';
                $params[] = Db::now();
            }
            if ($sets) {
                $params[] = $id;
                Db::run($db, 'UPDATE documents SET ' . implode(', ', $sets) . ' WHERE id = ?', $params);
            }
            return $this->meta($this->row($id));
        });
    }

    /** @return array<string, mixed> */
    public function duplicate(int $id): array
    {
        $row = $this->row($id);
        $content = self::forBrowser($this->readFile($row));
        $title = (string)$row['title'];
        if ($row['type'] === 'code' && preg_match('/^(.+)(\.[^.]+)$/', $title, $m)) {
            $title = $m[1] . ' (copy)' . $m[2]; // "main (copy).py"
        } else {
            $title .= ' (copy)';
        }
        return $this->create([
            'type' => $row['type'],
            'ext' => $row['ext'],
            'language' => $row['language'],
            'title' => TextInfo::clip($title, self::MAX_TITLE),
            'content' => $content,
            'eol' => $row['eol'],
            'folder_id' => $row['folder_id'],
            'tags' => $this->tags->forDocument($id),
            'font' => ['family' => $row['font_family'], 'size' => $row['font_size'], 'line_height' => $row['line_height']],
            'allow_duplicate' => true,
        ]);
    }

    public function trash(int $id): void
    {
        $this->row($id);
        Db::run($this->db(), 'UPDATE documents SET trashed_at = ? WHERE id = ? AND trashed_at IS NULL', [Db::now(), $id]);
    }

    /** @return array<string, mixed> */
    public function restore(int $id): array
    {
        $this->row($id);
        Db::run($this->db(), 'UPDATE documents SET trashed_at = NULL WHERE id = ?', [$id]);
        return $this->meta($this->row($id));
    }

    /** Delete for good: the file, its snapshots and its row. Only documents in the trash. */
    public function purge(int $id): void
    {
        $db = $this->db();
        $row = $this->row($id);
        if ($row['trashed_at'] === null) {
            throw new HttpError(409, 'not_in_trash', 'Move the document to the trash first.');
        }
        Db::transaction($db, function () use ($db, $id): void {
            Db::run($db, 'DELETE FROM documents WHERE id = ?', [$id]);
            SearchIndex::remove($db, $id);
            Db::run($db, 'DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM document_tags)');
        });
        @unlink($this->app->path('files/' . $row['file_path']));
        Files::removeTree($this->app->path('versions/' . $row['uid']));
    }

    public function emptyTrash(): int
    {
        $ids = array_map('intval', array_column(Db::all($this->db(), 'SELECT id FROM documents WHERE trashed_at IS NOT NULL'), 'id'));
        foreach ($ids as $id) {
            $this->purge($id);
        }
        return count($ids);
    }

    /** @return array<string, int> */
    public function counts(): array
    {
        $row = Db::one($this->db(), 'SELECT
                SUM(trashed_at IS NULL) AS all_docs,
                SUM(trashed_at IS NULL AND favorite = 1) AS favorites,
                SUM(trashed_at IS NULL AND folder_id IS NULL) AS unfiled,
                SUM(trashed_at IS NOT NULL) AS trash
            FROM documents') ?? [];
        return [
            'all' => (int)($row['all_docs'] ?? 0),
            'favorites' => (int)($row['favorites'] ?? 0),
            'unfiled' => (int)($row['unfiled'] ?? 0),
            'trash' => (int)($row['trash'] ?? 0),
        ];
    }

    // ------------------------------------------------------------------ Helpers

    /**
     * Copy the current file to versions/ before it is overwritten, when a snapshot is due.
     *
     * @param array<string, mixed> $row
     */
    private function snapshot(array $row, bool $manual): void
    {
        $db = $this->db();
        $last = Db::value($db, 'SELECT created_at FROM versions WHERE document_id = ? ORDER BY id DESC LIMIT 1', [$row['id']]);
        $gap = $manual ? self::SNAPSHOT_GAP_MANUAL : self::SNAPSHOT_GAP;
        if ($last !== null && time() - (int)strtotime((string)$last) < $gap) {
            return;
        }
        $source = $this->app->path('files/' . $row['file_path']);
        if (!is_file($source)) {
            return;
        }
        $relative = $row['uid'] . '/' . gmdate('Ymd-His') . '-' . substr((string)$row['content_hash'], 0, 8)
            . '.' . self::diskExt((string)$row['type'], (string)$row['ext']);
        $target = $this->app->path('versions/' . $relative);
        Files::ensureDir(dirname($target));
        if (!@copy($source, $target)) {
            return; // A missing snapshot must never block a save.
        }
        Db::run($db, 'INSERT INTO versions (document_id, file_path, size, content_hash, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
            $row['id'], $relative, (int)$row['size'], $row['content_hash'], $last === null ? 'original' : ($manual ? 'manual' : 'save'), Db::now(),
        ]);
        $old = Db::all($db, 'SELECT id, file_path FROM versions WHERE document_id = ? ORDER BY id DESC LIMIT -1 OFFSET ' . self::SNAPSHOTS_KEPT, [$row['id']]);
        foreach ($old as $version) {
            @unlink($this->app->path('versions/' . $version['file_path']));
            Db::run($db, 'DELETE FROM versions WHERE id = ?', [$version['id']]);
        }
    }

    /** Text as the editors use it: no byte order mark, and \n line breaks. */
    public static function forBrowser(string $bytes): string
    {
        if (str_starts_with($bytes, "\xEF\xBB\xBF")) {
            $bytes = substr($bytes, 3);
        }
        if (!TextInfo::isUtf8($bytes)) {
            // Files saved by this app are always UTF-8; anything else is read as Windows-1252.
            $bytes = function_exists('mb_convert_encoding')
                ? (string)mb_convert_encoding($bytes, 'UTF-8', 'Windows-1252')
                : (string)iconv('Windows-1252', 'UTF-8//IGNORE', $bytes);
        }
        return str_replace(["\r\n", "\r"], "\n", $bytes);
    }

    /** Text as stored: UTF-8 with the document's line endings. */
    public static function forDisk(string $content, string $eol): string
    {
        $content = str_replace(["\r\n", "\r"], "\n", $content);
        return $eol === 'crlf' ? str_replace("\n", "\r\n", $content) : $content;
    }

    public static function checkContent(mixed $content): string
    {
        if (!is_string($content)) {
            throw new HttpError(422, 'bad_content', 'The document text is missing.');
        }
        if (!TextInfo::isUtf8($content)) {
            throw new HttpError(422, 'bad_content', 'The document text is not valid UTF-8.');
        }
        return $content;
    }

    public static function checkEol(mixed $eol): string
    {
        return $eol === 'crlf' ? 'crlf' : 'lf';
    }

    private function checkSize(string $bytes): void
    {
        if (strlen($bytes) > self::MAX_BYTES) {
            throw new HttpError(413, 'too_large', 'Documents can be up to ' . (self::MAX_BYTES / 1024 / 1024) . ' MB.');
        }
    }

    /** The extension a stored file gets: code is always .code, so the server never runs it. */
    private static function diskExt(string $type, string $ext): string
    {
        return $type === 'code' ? 'code' : $ext;
    }

    /** A code file's extension from its name: "py" for "main.py", "" for "Dockerfile". */
    private static function codeExt(string $name): string
    {
        $dot = strrpos($name, '.');
        if ($dot === false || $dot === 0) {
            return '';
        }
        $ext = strtolower(substr($name, $dot + 1));
        return preg_match(self::CODE_EXT, $ext) ? $ext : '';
    }

    /** A language name chosen in the code editor ("Python"), or null for "from the file name". */
    private static function cleanLanguage(mixed $language): ?string
    {
        if (!is_string($language)) {
            return null;
        }
        $language = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', $language));
        return $language === '' ? null : TextInfo::clip($language, self::MAX_LANGUAGE);
    }

    private static function cleanTitle(string $title, bool $required): string
    {
        $title = trim((string)preg_replace('/\s+/u', ' ', (string)preg_replace('/[\x00-\x1F\x7F]/u', '', $title)));
        if ($title === '' && $required) {
            throw new HttpError(422, 'bad_title', 'Give the document a title.');
        }
        return TextInfo::clip($title, self::MAX_TITLE);
    }
}

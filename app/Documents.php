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

    /** The settings row that remembers when old trash was last emptied (not a user setting). */
    private const TRASH_CHECK_KEY = 'maintenance.trash_checked_at';
    /** contents(): documents per call, and bytes per call when there is more than one. */
    private const CONTENTS_MAX = 100;
    private const CONTENTS_MAX_BYTES = 24 * 1024 * 1024;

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
            'title_auto' => (bool)$row['title_auto'],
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
     * @param array<string, mixed> $f view (all|recent|favorites|trash|folder|tag), folder, tag, type,
     *                                 since (edited at or after, "2026-12-01T08:00:00Z"), sort, order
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
        $since = self::cleanSince($f['since'] ?? null);
        if ($since !== null) {
            $where[] = 'd.updated_at >= ?';
            $params[] = $since;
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
     * @param array<string, mixed> $in type, title, content, folder_id, tags, eol, ext, font, allow_duplicate;
     *                                 and for imports: favorite, locked, created_at, updated_at (the file's
     *                                 own dates), imported (not counted as opened) and media (uploaded
     *                                 image names that belong to the new document)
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

        $now = Db::now();
        $updated = self::cleanTime($in['updated_at'] ?? null) ?? $now;
        $created = self::cleanTime($in['created_at'] ?? null) ?? $updated;
        if (strcmp($created, $updated) > 0) {
            $created = $updated;
        }
        $opened = empty($in['imported']) ? $now : null;
        $media = array_values(array_filter(
            is_array($in['media'] ?? null) ? $in['media'] : [],
            static fn (mixed $name): bool => is_string($name) && preg_match(Media::NAME_PATTERN, $name) === 1,
        ));

        Files::atomicWrite($path, $bytes);
        try {
            return Db::transaction($db, function () use ($db, $in, $type, $ext, $language, $content, $eol, $bytes, $hash, $title, $titleAuto, $font, $tags, $uid, $relative, $created, $updated, $opened, $media): array {
                $folder = (new Folders($this->app))->validId($in['folder_id'] ?? null);
                Db::run($db, 'INSERT INTO documents (uid, title, title_auto, type, ext, language, folder_id, file_path, size, content_hash,
                        summary, word_count, eol, font_family, font_size, line_height, favorite, locked, created_at, updated_at, content_updated_at, opened_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
                    $uid, $title, $titleAuto, $type, $ext, $language, $folder, $relative, strlen($bytes), $hash,
                    TextInfo::summary($type, $content), TextInfo::wordCount($content), $eol,
                    $font['family'], $font['size'], $font['line_height'], !empty($in['favorite']) ? 1 : 0, !empty($in['locked']) ? 1 : 0,
                    $created, $updated, $updated, $opened,
                ]);
                $id = (int)$db->lastInsertId();
                foreach (array_slice($media, 0, 1000) as $name) {
                    Db::run($db, 'UPDATE media SET document_id = ? WHERE file_name = ? AND document_id IS NULL', [$id, $name]);
                }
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

    /**
     * Turn a plain text document into a Markdown document, or a Markdown document into plain
     * text. The text stays exactly as it is: the stored file gets the other extension (.md or
     * .txt), and the title, summary and search entry follow the new type.
     *
     * @return array<string, mixed>
     */
    public function convert(int $id, mixed $to): array
    {
        if ($to !== 'markdown' && $to !== 'text') {
            throw new HttpError(422, 'bad_type', 'A document can be turned into Markdown or plain text.');
        }
        $db = $this->db();
        $row = $this->row($id);
        $this->checkConvertible($row, $to);
        if ($row['type'] === $to) {
            return $this->meta($row);
        }
        $bytes = $this->readFile($row);
        $ext = $to === 'markdown' ? self::MARKDOWN_EXTS[0] : self::TEXT_EXTS[0];
        $relative = $row['uid'] . '.' . $ext;
        $path = $this->app->path('files/' . $relative);
        $oldPath = $this->app->path('files/' . $row['file_path']);
        Files::atomicWrite($path, $bytes);
        try {
            $meta = Db::transaction($db, function () use ($db, $id, $to, $ext, $relative, $bytes, $row): array {
                $now = $this->row($id);
                $this->checkConvertible($now, $to);
                if ($now['file_path'] !== $row['file_path'] || $now['content_hash'] !== $row['content_hash']) {
                    throw new HttpError(409, 'conflict', 'This document was changed somewhere else. Try again.');
                }
                $content = self::forBrowser($bytes);
                $title = (string)$now['title'];
                if ((int)$now['title_auto'] === 1) {
                    $title = TextInfo::deriveTitle($to, $content) ?? $title;
                }
                Db::run($db, 'UPDATE documents SET type = ?, ext = ?, file_path = ?, title = ?, summary = ?, updated_at = ? WHERE id = ?', [
                    $to, $ext, $relative, $title, TextInfo::summary($to, $content), Db::now(), $id,
                ]);
                $tags = $this->tags->forDocument($id);
                SearchIndex::put($db, $id, $title, $content, $tags);
                return $this->meta($this->row($id), $tags);
            });
        } catch (\Throwable $e) {
            if ($relative !== $row['file_path']) {
                @unlink($path);
            }
            throw $e;
        }
        if ($relative !== $row['file_path']) {
            @unlink($oldPath);
        }
        return $meta;
    }

    /** @param array<string, mixed> $row */
    private function checkConvertible(array $row, string $to): void
    {
        if ($row['trashed_at'] !== null) {
            throw new HttpError(409, 'trashed', 'This document is in the trash. Restore it first.');
        }
        if ((int)($row['locked'] ?? 0) === 1) {
            throw new HttpError(409, 'locked', 'This document is locked. Unlock it first.');
        }
        if ($row['type'] === 'code') {
            throw new HttpError(422, 'bad_type', 'Only Markdown and plain text documents can be turned into each other.');
        }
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

    /** How many days a document stays in the trash: "trash_days" in config.php, 30 by default, 0 for ever. */
    public function trashDays(): int
    {
        $days = $this->app->config['trash_days'] ?? 30;
        return is_numeric($days) ? max(0, min(3650, (int)$days)) : 30;
    }

    /** Delete for good what has been in the trash for more than $days days. Returns how many. */
    public function purgeExpired(int $days): int
    {
        if ($days <= 0) {
            return 0;
        }
        $cutoff = gmdate('Y-m-d\TH:i:s\Z', time() - $days * 86400);
        $rows = Db::all($this->db(), 'SELECT id FROM documents WHERE trashed_at IS NOT NULL AND trashed_at < ?', [$cutoff]);
        $count = 0;
        foreach ($rows as $row) {
            try {
                $this->purge((int)$row['id']);
                $count++;
            } catch (HttpError) {
                // Restored or deleted by another request in the meantime.
            }
        }
        return $count;
    }

    /**
     * Empty the old part of the trash at most once a day, when the library is opened, so it
     * happens even without a cron job. It never makes the request fail.
     */
    public function purgeExpiredDaily(): void
    {
        $days = $this->trashDays();
        if ($days === 0) {
            return;
        }
        try {
            $db = $this->db();
            $last = Db::value($db, 'SELECT value FROM settings WHERE key = ?', [self::TRASH_CHECK_KEY]);
            if ($last !== null && time() - (int)$last < 86400) {
                return;
            }
            Db::run($db, 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [self::TRASH_CHECK_KEY, (string)time()]);
            $this->purgeExpired($days);
        } catch (\Throwable $e) {
            error_log('[MD Editor] Emptying old trash failed: ' . $e->getMessage());
        }
    }

    // ------------------------------------------------------------------ Version history

    /**
     * The snapshots of a document, newest first. "saved_at" is when that text was saved; older
     * snapshots (from before Phase 3) only know when they were replaced.
     *
     * @return array{document: array<string, mixed>, versions: list<array<string, mixed>>}
     */
    public function versions(int $id): array
    {
        $row = $this->row($id);
        $rows = Db::all($this->db(), 'SELECT * FROM versions WHERE document_id = ? ORDER BY id DESC', [$id]);
        return ['document' => $this->meta($row), 'versions' => array_map([self::class, 'versionMeta'], $rows)];
    }

    /** @return array{version: array<string, mixed>, content: string} */
    public function version(int $id, int $versionId): array
    {
        $this->row($id);
        $version = $this->versionRow($id, $versionId);
        return ['version' => self::versionMeta($version), 'content' => self::forBrowser($this->readVersionFile($version))];
    }

    /**
     * Make an earlier version the document's text again. The text it replaces is kept as a
     * version first, so a restore can be undone the same way. $baseHash is the text the browser
     * shows: if the document changed since, nothing happens (a conflict).
     *
     * @return array{document: array<string, mixed>, content: string, unchanged: bool}
     */
    public function restoreVersion(int $id, int $versionId, ?string $baseHash): array
    {
        $db = $this->db();
        return Db::transaction($db, function () use ($db, $id, $versionId, $baseHash): array {
            $row = $this->row($id);
            if ($row['trashed_at'] !== null) {
                throw new HttpError(409, 'trashed', 'This document is in the trash. Restore it first.');
            }
            if ((int)($row['locked'] ?? 0) === 1) {
                throw new HttpError(409, 'locked', 'This document is locked. Unlock it first.');
            }
            if ($baseHash !== null && !hash_equals((string)$row['content_hash'], $baseHash)) {
                throw new HttpError(409, 'conflict', 'This document was changed somewhere else after you opened it.', [
                    'document' => $this->meta($row),
                ]);
            }
            $version = $this->versionRow($id, $versionId);
            $old = $this->readVersionFile($version);
            // Stored as this app always stores text: UTF-8, with the line endings it had then.
            $eol = str_contains($old, "\r\n") ? 'crlf' : 'lf';
            $content = self::forBrowser($old);
            $bytes = self::forDisk($content, $eol);
            $this->checkSize($bytes);
            $hash = hash('sha256', $bytes);
            if ($hash === $row['content_hash']) {
                return ['document' => $this->meta($row), 'content' => $content, 'unchanged' => true];
            }

            $this->snapshot($row, true, 'restore');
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
            return ['document' => $this->meta($this->row($id), $tags), 'content' => $content, 'unchanged' => false];
        });
    }

    /** @return array<string, mixed> */
    private function versionRow(int $id, int $versionId): array
    {
        $version = Db::one($this->db(), 'SELECT * FROM versions WHERE id = ? AND document_id = ?', [$versionId, $id]);
        if ($version === null) {
            throw new HttpError(404, 'version_missing', 'That version does not exist any more.');
        }
        return $version;
    }

    /** @param array<string, mixed> $version */
    private function readVersionFile(array $version): string
    {
        $bytes = @file_get_contents($this->app->path('versions/' . $version['file_path']));
        if ($bytes === false) {
            throw new HttpError(404, 'version_missing', 'The file for this version is missing from the data folder.');
        }
        return $bytes;
    }

    /**
     * @param array<string, mixed> $version
     * @return array<string, mixed>
     */
    private static function versionMeta(array $version): array
    {
        return [
            'id' => (int)$version['id'],
            'size' => (int)$version['size'],
            'hash' => (string)$version['content_hash'],
            'reason' => (string)$version['reason'],
            'saved_at' => $version['content_at'] ?? $version['created_at'],
            'replaced_at' => $version['created_at'],
        ];
    }

    // ------------------------------------------------------------------ Export

    /**
     * Every document outside the trash, oldest first, for "Export the library".
     *
     * @return list<array<string, mixed>>
     */
    public function exportList(): array
    {
        $rows = Db::all($this->db(), 'SELECT * FROM documents WHERE trashed_at IS NULL ORDER BY id');
        $tags = $this->tags->forDocuments(array_map(static fn (array $r): int => (int)$r['id'], $rows));
        return array_map(fn (array $r): array => $this->meta($r, $tags[(int)$r['id']] ?? []), $rows);
    }

    /**
     * The text of several documents at once, for exports. Unlike open(), reading them this way
     * does not count as opening them. At most 100 documents, and 24 MB unless it is just one.
     *
     * @param list<int> $ids
     * @return list<array{id: int, content: string}>
     */
    public function contents(array $ids): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $ids), static fn (int $i): bool => $i > 0)));
        if (count($ids) > self::CONTENTS_MAX) {
            throw new HttpError(422, 'too_many', 'Ask for at most ' . self::CONTENTS_MAX . ' documents at once.');
        }
        if (!$ids) {
            return [];
        }
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $rows = Db::all($this->db(), "SELECT * FROM documents WHERE id IN ($marks) AND trashed_at IS NULL ORDER BY id", $ids);
        $total = array_sum(array_map(static fn (array $r): int => (int)$r['size'], $rows));
        if (count($rows) > 1 && $total > self::CONTENTS_MAX_BYTES) {
            throw new HttpError(413, 'too_large', 'Ask for fewer documents at once.');
        }
        return array_map(fn (array $r): array => ['id' => (int)$r['id'], 'content' => self::forBrowser($this->readFile($r))], $rows);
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
     * With $forceReason ("restore") the snapshot is taken now, unless the newest one already
     * holds the same text.
     *
     * @param array<string, mixed> $row
     */
    private function snapshot(array $row, bool $manual, ?string $forceReason = null): void
    {
        $db = $this->db();
        $lastRow = Db::one($db, 'SELECT created_at, content_hash FROM versions WHERE document_id = ? ORDER BY id DESC LIMIT 1', [$row['id']]);
        $last = $lastRow['created_at'] ?? null;
        if ($forceReason !== null) {
            if ($lastRow !== null && $lastRow['content_hash'] === $row['content_hash']) {
                return;
            }
        } else {
            $gap = $manual ? self::SNAPSHOT_GAP_MANUAL : self::SNAPSHOT_GAP;
            if ($last !== null && time() - (int)strtotime((string)$last) < $gap) {
                return;
            }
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
        $reason = $forceReason ?? ($last === null ? 'original' : ($manual ? 'manual' : 'save'));
        Db::run($db, 'INSERT INTO versions (document_id, file_path, size, content_hash, reason, created_at, content_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
            $row['id'], $relative, (int)$row['size'], $row['content_hash'], $reason, Db::now(), $row['content_updated_at'] ?? null,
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

    /**
     * A "since" filter: a UTC time as the database stores them ("2026-12-01T08:00:00Z"),
     * or null for none. Anything else is ignored.
     */
    public static function cleanSince(mixed $since): ?string
    {
        if (!is_string($since) || !preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/', $since)) {
            return null;
        }
        $time = \DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s\Z', $since, new \DateTimeZone('UTC'));
        return $time !== false && $time->format('Y-m-d\TH:i:s\Z') === $since ? $since : null;
    }

    /** A file's own date for an import: a UTC time like cleanSince(), never later than now. */
    private static function cleanTime(mixed $time): ?string
    {
        $time = self::cleanSince($time);
        if ($time === null) {
            return null;
        }
        $now = Db::now();
        return strcmp($time, $now) > 0 ? $now : $time;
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

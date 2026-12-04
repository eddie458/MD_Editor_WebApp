<?php
declare(strict_types=1);

namespace Mde;

/** Tags: created when first used, removed when no document carries them. */
final class Tags
{
    public const MAX_PER_DOCUMENT = 30;
    public const MAX_LENGTH = 50;

    public function __construct(private App $app)
    {
    }

    /**
     * Tidy tag names: trim, drop a leading "#", collapse spaces, remove duplicates.
     *
     * @param mixed $tags A list of names, or one comma-separated string
     * @return list<string>
     */
    public static function clean(mixed $tags): array
    {
        if (is_string($tags)) {
            $tags = explode(',', $tags);
        }
        if (!is_array($tags)) {
            return [];
        }
        $clean = [];
        $seen = [];
        foreach ($tags as $tag) {
            if (!is_string($tag) && !is_int($tag)) {
                continue;
            }
            $tag = (string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$tag);
            $tag = trim((string)preg_replace('/\s+/u', ' ', ltrim(trim($tag), '#')));
            if ($tag === '') {
                continue;
            }
            $tag = TextInfo::clip($tag, self::MAX_LENGTH);
            $key = function_exists('mb_strtolower') ? mb_strtolower($tag) : strtolower($tag);
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $clean[] = $tag;
            if (count($clean) >= self::MAX_PER_DOCUMENT) {
                break;
            }
        }
        return $clean;
    }

    /** @param list<string> $names Already cleaned */
    public function setForDocument(int $docId, array $names): void
    {
        $db = $this->app->db();
        Db::run($db, 'DELETE FROM document_tags WHERE document_id = ?', [$docId]);
        foreach ($names as $name) {
            $id = Db::value($db, 'SELECT id FROM tags WHERE name = ?', [$name]);
            if ($id === null) {
                Db::run($db, 'INSERT INTO tags (name, created_at) VALUES (?, ?)', [$name, Db::now()]);
                $id = (int)$db->lastInsertId();
            }
            Db::run($db, 'INSERT OR IGNORE INTO document_tags (document_id, tag_id) VALUES (?, ?)', [$docId, (int)$id]);
        }
        $this->removeUnused();
    }

    /** @return list<string> */
    public function forDocument(int $docId): array
    {
        return $this->forDocuments([$docId])[$docId] ?? [];
    }

    /**
     * @param list<int> $ids
     * @return array<int, list<string>>
     */
    public function forDocuments(array $ids): array
    {
        if (!$ids) {
            return [];
        }
        $result = [];
        foreach (array_chunk($ids, 500) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $rows = Db::all(
                $this->app->db(),
                "SELECT dt.document_id, t.name FROM document_tags dt JOIN tags t ON t.id = dt.tag_id
                 WHERE dt.document_id IN ($marks) ORDER BY t.name COLLATE NOCASE",
                array_map('intval', $chunk),
            );
            foreach ($rows as $row) {
                $result[(int)$row['document_id']][] = (string)$row['name'];
            }
        }
        return $result;
    }

    /** @return list<array{id: int, name: string, count: int}> */
    public function all(): array
    {
        $rows = Db::all($this->app->db(), 'SELECT t.id, t.name, COUNT(d.id) AS count
            FROM tags t
            LEFT JOIN document_tags dt ON dt.tag_id = t.id
            LEFT JOIN documents d ON d.id = dt.document_id AND d.trashed_at IS NULL
            GROUP BY t.id ORDER BY t.name COLLATE NOCASE');
        return array_map(static fn (array $r): array => [
            'id' => (int)$r['id'], 'name' => (string)$r['name'], 'count' => (int)$r['count'],
        ], $rows);
    }

    /** Rename a tag; if the new name already exists, the two tags are merged. */
    public function rename(int $id, string $name): void
    {
        $db = $this->app->db();
        $clean = self::clean([$name]);
        if (!$clean) {
            throw new HttpError(422, 'bad_tag', 'Give the tag a name.');
        }
        $name = $clean[0];
        Db::transaction($db, function () use ($db, $id, $name): void {
            if (Db::value($db, 'SELECT id FROM tags WHERE id = ?', [$id]) === null) {
                throw new HttpError(404, 'not_found', 'That tag does not exist.');
            }
            $docIds = array_map('intval', array_column(Db::all($db, 'SELECT document_id FROM document_tags WHERE tag_id = ?', [$id]), 'document_id'));
            $existing = Db::value($db, 'SELECT id FROM tags WHERE name = ? AND id <> ?', [$name, $id]);
            if ($existing !== null) {
                Db::run($db, 'INSERT OR IGNORE INTO document_tags (document_id, tag_id) SELECT document_id, ? FROM document_tags WHERE tag_id = ?', [(int)$existing, $id]);
                Db::run($db, 'DELETE FROM tags WHERE id = ?', [$id]);
            } else {
                Db::run($db, 'UPDATE tags SET name = ? WHERE id = ?', [$name, $id]);
            }
            $this->reindex($docIds);
        });
    }

    public function delete(int $id): void
    {
        $db = $this->app->db();
        Db::transaction($db, function () use ($db, $id): void {
            $docIds = array_map('intval', array_column(Db::all($db, 'SELECT document_id FROM document_tags WHERE tag_id = ?', [$id]), 'document_id'));
            Db::run($db, 'DELETE FROM tags WHERE id = ?', [$id]);
            $this->reindex($docIds);
        });
    }

    /** @param list<int> $docIds */
    private function reindex(array $docIds): void
    {
        $tags = $this->forDocuments($docIds);
        foreach ($docIds as $docId) {
            SearchIndex::setTags($this->app->db(), $docId, $tags[$docId] ?? []);
        }
    }

    private function removeUnused(): void
    {
        Db::run($this->app->db(), 'DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM document_tags)');
    }
}

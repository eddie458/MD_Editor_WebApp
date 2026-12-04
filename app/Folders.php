<?php
declare(strict_types=1);

namespace Mde;

/** Nested folders for the library. */
final class Folders
{
    public const MAX_NAME = 100;

    public function __construct(private App $app)
    {
    }

    /** @return list<array{id: int, parent_id: ?int, name: string, count: int}> */
    public function all(): array
    {
        $rows = Db::all($this->app->db(), 'SELECT f.id, f.parent_id, f.name,
                (SELECT COUNT(*) FROM documents d WHERE d.folder_id = f.id AND d.trashed_at IS NULL) AS count
            FROM folders f ORDER BY f.name COLLATE NOCASE');
        return array_map(static fn (array $r): array => [
            'id' => (int)$r['id'],
            'parent_id' => $r['parent_id'] !== null ? (int)$r['parent_id'] : null,
            'name' => (string)$r['name'],
            'count' => (int)$r['count'],
        ], $rows);
    }

    public function exists(int $id): bool
    {
        return Db::value($this->app->db(), 'SELECT 1 FROM folders WHERE id = ?', [$id]) !== null;
    }

    /** Accepts null, 0 or "" for "no folder" (the top of the library). */
    public function validId(mixed $id): ?int
    {
        if ($id === null || $id === '' || $id === 0 || $id === '0') {
            return null;
        }
        if (!is_numeric($id) || !$this->exists((int)$id)) {
            throw new HttpError(422, 'bad_folder', 'That folder does not exist any more.');
        }
        return (int)$id;
    }

    /** @return array{id: int, parent_id: ?int, name: string, count: int} */
    public function create(string $name, mixed $parentId): array
    {
        $db = $this->app->db();
        $name = self::cleanName($name);
        return Db::transaction($db, function () use ($db, $name, $parentId): array {
            $parent = $this->validId($parentId);
            $this->assertFreeName($name, $parent, null);
            $now = Db::now();
            Db::run($db, 'INSERT INTO folders (parent_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [$parent, $name, $now, $now]);
            return ['id' => (int)$db->lastInsertId(), 'parent_id' => $parent, 'name' => $name, 'count' => 0];
        });
    }

    /** @param array<string, mixed> $in Rename with "name", move with "parent_id". */
    public function update(int $id, array $in): void
    {
        $db = $this->app->db();
        Db::transaction($db, function () use ($db, $id, $in): void {
            $row = Db::one($db, 'SELECT * FROM folders WHERE id = ?', [$id]);
            if ($row === null) {
                throw new HttpError(404, 'not_found', 'That folder does not exist any more.');
            }
            $name = array_key_exists('name', $in) ? self::cleanName((string)$in['name']) : (string)$row['name'];
            $parent = array_key_exists('parent_id', $in) ? $this->validId($in['parent_id']) : ($row['parent_id'] !== null ? (int)$row['parent_id'] : null);
            // A folder cannot move inside itself or one of its own subfolders.
            for ($check = $parent; $check !== null;) {
                if ($check === $id) {
                    throw new HttpError(422, 'bad_move', 'A folder cannot go inside itself.');
                }
                $up = Db::value($db, 'SELECT parent_id FROM folders WHERE id = ?', [$check]);
                $check = $up !== null ? (int)$up : null;
            }
            $this->assertFreeName($name, $parent, $id);
            Db::run($db, 'UPDATE folders SET name = ?, parent_id = ?, updated_at = ? WHERE id = ?', [$name, $parent, Db::now(), $id]);
        });
    }

    /** Delete a folder. Its documents and subfolders move up one level; nothing is lost. */
    public function delete(int $id): void
    {
        $db = $this->app->db();
        Db::transaction($db, function () use ($db, $id): void {
            $row = Db::one($db, 'SELECT * FROM folders WHERE id = ?', [$id]);
            if ($row === null) {
                throw new HttpError(404, 'not_found', 'That folder does not exist any more.');
            }
            $parent = $row['parent_id'] !== null ? (int)$row['parent_id'] : null;
            // Free this folder's name first, so a subfolder with the same name can move up.
            Db::run($db, 'UPDATE folders SET name = ? WHERE id = ?', ['deleting-' . $id . '-' . bin2hex(random_bytes(4)), $id]);
            Db::run($db, 'UPDATE documents SET folder_id = ? WHERE folder_id = ?', [$parent, $id]);
            foreach (Db::all($db, 'SELECT id, name FROM folders WHERE parent_id = ?', [$id]) as $child) {
                $name = (string)$child['name'];
                for ($n = 2; $this->nameTaken($name, $parent, (int)$child['id'], $id); $n++) {
                    $name = $child['name'] . ' (' . $n . ')';
                }
                Db::run($db, 'UPDATE folders SET parent_id = ?, name = ?, updated_at = ? WHERE id = ?', [$parent, $name, Db::now(), (int)$child['id']]);
            }
            Db::run($db, 'DELETE FROM folders WHERE id = ?', [$id]);
        });
    }

    public static function cleanName(string $name): string
    {
        $name = trim((string)preg_replace('/\s+/u', ' ', (string)preg_replace('/[\x00-\x1F\x7F]/u', '', $name)));
        if ($name === '') {
            throw new HttpError(422, 'bad_name', 'Give the folder a name.');
        }
        if (preg_match_all('/./us', $name) > self::MAX_NAME) {
            throw new HttpError(422, 'bad_name', 'Folder names can be up to ' . self::MAX_NAME . ' characters.');
        }
        return $name;
    }

    /** $exceptIds: folders to ignore (the folder itself, or one that is being deleted). */
    private function nameTaken(string $name, ?int $parent, ?int ...$exceptIds): bool
    {
        $ids = array_map('intval', array_filter($exceptIds, static fn (?int $i): bool => $i !== null)) ?: [0];
        $marks = implode(',', array_fill(0, count($ids), '?'));
        return Db::value(
            $this->app->db(),
            "SELECT 1 FROM folders WHERE IFNULL(parent_id, 0) = ? AND name = ? COLLATE NOCASE AND id NOT IN ($marks)",
            [$parent ?? 0, $name, ...$ids],
        ) !== null;
    }

    private function assertFreeName(string $name, ?int $parent, ?int $exceptId): void
    {
        if ($this->nameTaken($name, $parent, $exceptId)) {
            throw new HttpError(409, 'name_taken', 'There is already a folder called "' . $name . '" here.');
        }
    }
}

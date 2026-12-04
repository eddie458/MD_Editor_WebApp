<?php
declare(strict_types=1);

namespace Mde;

/** Keeps the full-text search table in step with documents and their tags. */
final class SearchIndex
{
    /** @param list<string> $tags */
    public static function put(\PDO $db, int $docId, string $title, string $content, array $tags): void
    {
        Db::run($db, 'DELETE FROM documents_fts WHERE rowid = ?', [$docId]);
        Db::run($db, 'INSERT INTO documents_fts (rowid, title, content, tags) VALUES (?, ?, ?, ?)', [
            $docId, $title, $content, implode(' ', $tags),
        ]);
    }

    public static function setTitle(\PDO $db, int $docId, string $title): void
    {
        Db::run($db, 'UPDATE documents_fts SET title = ? WHERE rowid = ?', [$title, $docId]);
    }

    /** @param list<string> $tags */
    public static function setTags(\PDO $db, int $docId, array $tags): void
    {
        Db::run($db, 'UPDATE documents_fts SET tags = ? WHERE rowid = ?', [implode(' ', $tags), $docId]);
    }

    public static function remove(\PDO $db, int $docId): void
    {
        Db::run($db, 'DELETE FROM documents_fts WHERE rowid = ?', [$docId]);
    }
}

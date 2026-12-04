<?php
declare(strict_types=1);

namespace Mde;

/** Full-text search across titles, text and tags (SQLite FTS5). */
final class Search
{
    /** Marks around matched words in snippets; the browser turns them into highlights. */
    public const MARK_OPEN = "\u{E000}";
    public const MARK_CLOSE = "\u{E001}";

    public function __construct(private App $app)
    {
    }

    /**
     * Turn what the user typed into an FTS5 query. Every word must appear; "quoted words"
     * must appear together; the last word also matches longer words, so results show up
     * while typing.
     */
    public static function ftsQuery(string $input): ?string
    {
        preg_match_all('/(-?)"([^"]*)"|([^\s"]+)/u', $input, $matches, PREG_SET_ORDER);
        $include = [];
        $exclude = [];
        $last = null;
        foreach ($matches as $match) {
            $isWord = isset($match[3]) && $match[3] !== '';
            $text = trim($isWord ? $match[3] : $match[2]);
            // "-word" or -"some phrase" leaves out documents that contain it.
            $negate = $isWord ? (strlen($text) > 1 && $text[0] === '-') : $match[1] === '-';
            if ($negate && $isWord) {
                $text = substr($text, 1);
            }
            // Keep only text the tokenizer can index (letters and numbers), so stray
            // punctuation can never turn into an FTS syntax error.
            if (!preg_match('/[\p{L}\p{N}]/u', $text)) {
                continue;
            }
            $term = '"' . str_replace('"', '', $text) . '"';
            if ($negate) {
                $exclude[] = $term;
                $last = $isWord ? ['exclude', count($exclude) - 1] : null;
            } else {
                $include[] = $term;
                $last = $isWord ? ['include', count($include) - 1] : null;
            }
        }
        // FTS5 can only leave things out of a match, so a search needs one term to look for.
        if (!$include) {
            return null;
        }
        // The last word may still be being typed: match it as a prefix.
        if ($last !== null) {
            ${$last[0]}[$last[1]] .= '*';
        }
        return implode(' ', $include) . ($exclude ? ' NOT ' . implode(' NOT ', $exclude) : '');
    }

    /**
     * @param array<string, mixed> $filters type, folder, tag, since (see Documents::cleanSince)
     * @return list<array<string, mixed>>
     */
    public function run(string $input, array $filters = [], int $limit = 50): array
    {
        $query = self::ftsQuery($input);
        if ($query === null) {
            return [];
        }
        $where = ['documents_fts MATCH ?', 'd.trashed_at IS NULL'];
        $params = [self::MARK_OPEN, self::MARK_CLOSE, self::MARK_OPEN, self::MARK_CLOSE, $query];
        $type = (string)($filters['type'] ?? '');
        if (in_array($type, Documents::TYPES, true)) {
            $where[] = 'd.type = ?';
            $params[] = $type;
        }
        if (!empty($filters['folder'])) {
            $where[] = 'd.folder_id = ?';
            $params[] = (int)$filters['folder'];
        }
        if (!empty($filters['tag'])) {
            $where[] = 'd.id IN (SELECT document_id FROM document_tags WHERE tag_id = ?)';
            $params[] = (int)$filters['tag'];
        }
        $since = Documents::cleanSince($filters['since'] ?? null);
        if ($since !== null) {
            $where[] = 'd.updated_at >= ?';
            $params[] = $since;
        }
        $limit = max(1, min($limit, 200));

        try {
            $rows = Db::all($this->app->db(), "SELECT d.*,
                    highlight(documents_fts, 0, ?, ?) AS title_marked,
                    snippet(documents_fts, 1, ?, ?, '…', 24) AS snippet
                FROM documents_fts JOIN documents d ON d.id = documents_fts.rowid
                WHERE " . implode(' AND ', $where) . "
                ORDER BY bm25(documents_fts, 10.0, 1.0, 5.0)
                LIMIT $limit", $params);
        } catch (\PDOException) {
            return []; // An unusual query the index can't read finds nothing rather than failing.
        }

        $documents = new Documents($this->app);
        $tags = (new Tags($this->app))->forDocuments(array_map(static fn (array $r): int => (int)$r['id'], $rows));
        return array_map(static function (array $r) use ($documents, $tags): array {
            $meta = $documents->meta($r, $tags[(int)$r['id']] ?? []);
            $meta['title_marked'] = (string)$r['title_marked'];
            $meta['snippet'] = (string)$r['snippet'];
            return $meta;
        }, $rows);
    }
}

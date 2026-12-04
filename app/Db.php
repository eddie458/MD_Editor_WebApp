<?php
declare(strict_types=1);

namespace Mde;

/** The SQLite database: one file in the data folder. */
final class Db
{
    private static int $depth = 0;

    public static function connect(string $file): \PDO
    {
        if (!extension_loaded('pdo_sqlite')) {
            throw new \RuntimeException('The pdo_sqlite PHP extension is switched off. Turn it on in hPanel > Advanced > PHP Configuration > PHP extensions.');
        }
        $pdo = new \PDO('sqlite:' . $file, null, null, [
            \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
            \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC,
            \PDO::ATTR_TIMEOUT => 15,
        ]);
        $pdo->exec('PRAGMA busy_timeout = 15000');
        $pdo->exec('PRAGMA foreign_keys = ON');
        try {
            // Write-ahead logging lets reads continue while a save runs. Some file systems
            // refuse it; SQLite then keeps its default journal, which is fine.
            $pdo->query('PRAGMA journal_mode = WAL')?->fetchAll();
        } catch (\Throwable) {
        }
        $pdo->exec('PRAGMA synchronous = NORMAL');
        Schema::migrate($pdo);
        return $pdo;
    }

    /**
     * Run $fn inside a write transaction. BEGIN IMMEDIATE takes the write lock at the start,
     * so two saves of the same document queue up instead of failing halfway.
     *
     * @template T
     * @param callable(): T $fn
     * @return T
     */
    public static function transaction(\PDO $pdo, callable $fn): mixed
    {
        if (self::$depth > 0) {
            return $fn();
        }
        $pdo->exec('BEGIN IMMEDIATE');
        self::$depth++;
        try {
            $result = $fn();
            self::$depth--;
            $pdo->exec('COMMIT');
            return $result;
        } catch (\Throwable $e) {
            self::$depth--;
            try {
                $pdo->exec('ROLLBACK');
            } catch (\Throwable) {
            }
            throw $e;
        }
    }

    /** Current time as an ISO 8601 UTC string, which also sorts correctly as text. */
    public static function now(): string
    {
        return gmdate('Y-m-d\TH:i:s\Z');
    }

    /**
     * @param list<mixed> $params
     * @return array<string, mixed>|null
     */
    public static function one(\PDO $pdo, string $sql, array $params = []): ?array
    {
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    /**
     * @param list<mixed> $params
     * @return list<array<string, mixed>>
     */
    public static function all(\PDO $pdo, string $sql, array $params = []): array
    {
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    /** @param list<mixed> $params */
    public static function run(\PDO $pdo, string $sql, array $params = []): int
    {
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->rowCount();
    }

    /** @param list<mixed> $params */
    public static function value(\PDO $pdo, string $sql, array $params = []): mixed
    {
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $value = $stmt->fetchColumn();
        return $value === false ? null : $value;
    }
}

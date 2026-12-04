<?php
declare(strict_types=1);

namespace Mde;

/** The installed app: its data folder, its configuration and its database. */
final class App
{
    private static ?App $instance = null;
    private ?\PDO $db = null;

    /** @param array<string, mixed> $config */
    private function __construct(public readonly ?string $dataDir, public readonly array $config)
    {
    }

    public static function boot(): self
    {
        if (self::$instance !== null) {
            return self::$instance;
        }
        $dataDir = Paths::findDataDir();
        $config = [];
        if ($dataDir !== null) {
            $loaded = require $dataDir . '/config.php';
            $config = is_array($loaded) ? $loaded : [];
            if (is_dir($dataDir . '/logs')) {
                ini_set('error_log', $dataDir . '/logs/php-errors.log');
            }
        }
        return self::$instance = new self($dataDir, $config);
    }

    /** Forget the cached instance (used right after setup writes the config). */
    public static function reset(): void
    {
        self::$instance = null;
    }

    public function installed(): bool
    {
        return $this->dataDir !== null;
    }

    public function db(): \PDO
    {
        if ($this->db === null) {
            if ($this->dataDir === null) {
                throw new \RuntimeException('The app is not set up yet.');
            }
            $file = (string)($this->config['db']['path'] ?? 'app.sqlite');
            $this->db = Db::connect($this->path($file));
        }
        return $this->db;
    }

    /** A path inside the data folder. */
    public function path(string $sub = ''): string
    {
        if ($this->dataDir === null) {
            throw new \RuntimeException('The app is not set up yet.');
        }
        return $sub === '' ? $this->dataDir : $this->dataDir . '/' . ltrim($sub, '/');
    }
}

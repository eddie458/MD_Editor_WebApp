<?php
declare(strict_types=1);

namespace Mde;

/** First-run setup: checks the server, creates the data folder and the admin account. */
final class Setup
{
    public const CODE_FILE = 'setup-code.txt';
    private const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

    /**
     * Server checks shown on the setup page. "fail" blocks setup; "warn" does not.
     *
     * @return list<array{id: string, label: string, status: string, detail: string, fix: string}>
     */
    public static function checks(?string $dataDir): array
    {
        $checks = [];
        $add = static function (string $id, string $label, string $status, string $detail, string $fix = '') use (&$checks): void {
            $checks[] = compact('id', 'label', 'status', 'detail', 'fix');
        };

        $add('php', 'PHP 8.1 or newer', PHP_VERSION_ID >= 80100 ? 'ok' : 'fail', 'This server runs PHP ' . PHP_VERSION . '.',
            'In hPanel, open Advanced > PHP Configuration and choose PHP 8.3.');

        $sqlite = extension_loaded('pdo_sqlite');
        $add('sqlite', 'SQLite database (pdo_sqlite)', $sqlite ? 'ok' : 'fail',
            $sqlite ? 'Available.' : 'The pdo_sqlite extension is switched off.',
            'In hPanel, open Advanced > PHP Configuration > PHP extensions, tick pdo_sqlite and sqlite3, and save.');

        if ($sqlite) {
            [$status, $detail] = self::searchStatus(Schema::hasFts5(), Schema::sqliteVersion());
            $add('fts5', 'Full-text search (SQLite FTS5)', $status, $detail,
                'In hPanel, choose a newer PHP version (8.3 or later) under Advanced > PHP Configuration. If the check still fails, ask Hostinger support for PHP with SQLite '
                . Schema::FTS_MIN_SQLITE . ' or newer, built with FTS5.');
        }

        $add('fileinfo', 'File type detection (fileinfo)', extension_loaded('fileinfo') ? 'ok' : 'warn',
            extension_loaded('fileinfo') ? 'Available.' : 'Missing; uploads are still checked with the image reader.',
            'Optional: tick fileinfo under PHP extensions in hPanel.');

        $add('mbstring', 'Multibyte text (mbstring)', extension_loaded('mbstring') ? 'ok' : 'warn',
            extension_loaded('mbstring') ? 'Available.' : 'Missing; the app works without it.',
            'Optional: tick mbstring under PHP extensions in hPanel.');

        if ($dataDir === null) {
            $add('data', 'Private data folder', 'fail', 'PHP cannot create a folder for your documents next to the website folder.',
                'Create a folder called md-data next to public_html in hPanel > File Manager, then reload this page.');
        } elseif (Paths::isInsideApp($dataDir)) {
            $add('data', 'Private data folder', 'warn', $dataDir,
                'This folder is inside the website folder. .htaccess blocks it from the web, but a Git deploy could replace it. If you can, create md-data next to public_html instead and reload this page.');
        } else {
            $add('data', 'Private data folder', 'ok', $dataDir, '');
        }

        $https = Http::isHttps();
        $add('https', 'Secure connection (HTTPS)', $https || Http::isLocalRequest() ? 'ok' : 'warn',
            $https ? 'This page was loaded over HTTPS.' : ($_SERVER['HTTP_HOST'] ?? '') . ' was opened without HTTPS.',
            'In hPanel, open Security > SSL, install the free certificate, then open this site with https://.');

        $limit = Http::uploadLimit();
        $add('uploads', 'Image upload limit', $limit >= 8 * 1024 * 1024 ? 'ok' : 'warn', round($limit / 1024 / 1024, 1) . ' MB per upload.',
            'To allow bigger images, raise upload_max_filesize and post_max_size under Advanced > PHP Configuration > PHP options.');

        return $checks;
    }

    /**
     * The search check's status and detail. An SQLite older than 3.27 has FTS5 but can't build
     * the search index, so the detail names its version.
     *
     * @return array{0: string, 1: string}
     */
    public static function searchStatus(bool $canBuild, ?string $version): array
    {
        if ($canBuild) {
            return ['ok', $version !== null ? "Available (SQLite $version)." : 'Available.'];
        }
        if ($version !== null && version_compare($version, Schema::FTS_MIN_SQLITE, '<')) {
            return ['fail', "This PHP's SQLite is version $version, and search needs " . Schema::FTS_MIN_SQLITE . ' or newer.'];
        }
        return ['fail', "This PHP's SQLite" . ($version !== null ? " $version" : '') . ' was built without FTS5.'];
    }

    /** @param list<array{status: string}> $checks */
    public static function blocked(array $checks): bool
    {
        foreach ($checks as $check) {
            if ($check['status'] === 'fail') {
                return true;
            }
        }
        return false;
    }

    /** The first data folder candidate that exists and is writable, or that PHP can create. */
    public static function chooseDataDir(): ?string
    {
        foreach (Paths::dataDirCandidates() as $dir) {
            if (@is_dir($dir)) {
                if (@is_writable($dir)) {
                    return $dir;
                }
                continue;
            }
            $parent = dirname($dir);
            if (@is_dir($parent) && @is_writable($parent)) {
                return $dir;
            }
        }
        return null;
    }

    /** Create the data folder and its subfolders, with files that keep web servers out. */
    public static function prepareDataDir(string $dir): void
    {
        Files::ensureDir($dir);
        foreach (['files', 'media', 'versions', 'logs'] as $sub) {
            Files::ensureDir($dir . '/' . $sub);
        }
        if (!is_dir($dir . '/sessions')) {
            @mkdir($dir . '/sessions', 0700, true);
        }
        Files::protectFolder($dir);
    }

    /** A request from this computer (localhost) does not need the setup code. */
    public static function needsCode(): bool
    {
        return !Http::isLocalRequest();
    }

    /** The one-time code written to the data folder; reading it proves you control the hosting account. */
    public static function code(string $dir): string
    {
        $file = $dir . '/' . self::CODE_FILE;
        $existing = @file_get_contents($file);
        if (is_string($existing) && preg_match('/\b([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})\b/', $existing, $m)) {
            return $m[1];
        }
        $chars = '';
        for ($i = 0; $i < 12; $i++) {
            $chars .= self::CODE_ALPHABET[random_int(0, strlen(self::CODE_ALPHABET) - 1)];
        }
        $code = implode('-', str_split($chars, 4));
        $text = "MD Editor setup code: $code\n\nType this code on the setup page to create your admin account.\n"
            . "The file is deleted automatically once setup is done.\n";
        if (@file_put_contents($file, $text) === false) {
            throw new \RuntimeException('Cannot write ' . $file);
        }
        @chmod($file, 0644);
        return $code;
    }

    public static function codeMatches(string $dir, string $typed): bool
    {
        $normal = static fn (string $s): string => strtoupper((string)preg_replace('/[^A-Za-z0-9]/', '', $s));
        return hash_equals($normal(self::code($dir)), $normal($typed));
    }

    /**
     * Create the database and the admin account, then write config.php (which marks the app
     * as set up). If the folder already holds a library, its admin password reconnects it.
     */
    public static function install(string $dir, string $username, string $password): void
    {
        self::prepareDataDir($dir);
        $db = Db::connect($dir . '/app.sqlite');
        Db::transaction($db, static function () use ($db, $username, $password): void {
            $existing = Db::one($db, 'SELECT id, password_hash FROM users ORDER BY id LIMIT 1');
            if ($existing !== null) {
                $match = Db::one($db, 'SELECT password_hash FROM users WHERE username = ?', [$username]);
                if ($match === null || !password_verify($password, (string)$match['password_hash'])) {
                    throw new HttpError(409, 'library_exists', 'This data folder already holds a library. Sign in with its admin username and password to reconnect it, or delete app.sqlite in the data folder to start over.');
                }
                return; // Reconnecting an existing library.
            }
            $now = Db::now();
            Db::run($db, 'INSERT INTO users (username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?)', [
                $username, password_hash($password, PASSWORD_DEFAULT), $now, $now,
            ]);
        });
        $config = [
            'version' => 1,
            'created_at' => Db::now(),
            'db' => ['driver' => 'sqlite', 'path' => 'app.sqlite'],
            'secret' => bin2hex(random_bytes(32)),
        ];
        Files::atomicWrite($dir . '/config.php', "<?php\n// MD Editor settings, written by the setup page. Keep this file private.\nreturn "
            . var_export($config, true) . ";\n");
        @unlink($dir . '/' . self::CODE_FILE);
    }
}

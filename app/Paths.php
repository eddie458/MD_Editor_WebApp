<?php
declare(strict_types=1);

namespace Mde;

/** Where the app and its private data folder live. */
final class Paths
{
    public const DATA_FOLDER = 'md-data';

    /**
     * Possible data folders, best first:
     * 1. MDE_DATA_DIR, if the server sets it (optional, for custom setups and tests).
     * 2. md-data beside public_html, so no web address can reach it.
     * 3. md-data inside the app folder, blocked by .htaccess (last resort).
     *
     * @return list<string>
     */
    public static function dataDirCandidates(): array
    {
        $candidates = [];
        foreach ([getenv('MDE_DATA_DIR'), $_SERVER['MDE_DATA_DIR'] ?? null, $_SERVER['REDIRECT_MDE_DATA_DIR'] ?? null] as $env) {
            if (is_string($env) && trim($env) !== '') {
                $candidates[] = rtrim(trim($env), '/\\');
            }
        }
        $candidates[] = self::besideWebRoot();
        $candidates[] = MDE_ROOT . '/' . self::DATA_FOLDER;
        return array_values(array_unique($candidates));
    }

    /** md-data next to the nearest folder called public_html, or next to the app folder. */
    public static function besideWebRoot(): string
    {
        $dir = MDE_ROOT;
        while (true) {
            if (basename($dir) === 'public_html') {
                return dirname($dir) . '/' . self::DATA_FOLDER;
            }
            $parent = dirname($dir);
            if ($parent === $dir) {
                break;
            }
            $dir = $parent;
        }
        return dirname(MDE_ROOT) . '/' . self::DATA_FOLDER;
    }

    /** The data folder that holds config.php, or null before setup has run. */
    public static function findDataDir(): ?string
    {
        foreach (self::dataDirCandidates() as $dir) {
            if (@is_file($dir . '/config.php')) {
                return $dir;
            }
        }
        return null;
    }

    /** True when the folder sits inside the app folder, which Git deploys can touch. */
    public static function isInsideApp(string $dir): bool
    {
        $root = rtrim(str_replace('\\', '/', MDE_ROOT), '/') . '/';
        return str_starts_with(rtrim(str_replace('\\', '/', $dir), '/') . '/', $root);
    }

    /** URL path of the app folder, such as "/" or "/md/". */
    public static function basePath(): string
    {
        $dir = str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/index.php')));
        for ($i = 0; $i < MDE_ENTRY_DEPTH; $i++) {
            $dir = str_replace('\\', '/', dirname($dir));
        }
        return rtrim($dir, '/') . '/';
    }
}

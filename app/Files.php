<?php
declare(strict_types=1);

namespace Mde;

/** Safe file writing in the data folder. */
final class Files
{
    public static function ensureDir(string $dir): void
    {
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new \RuntimeException('Cannot create the folder ' . $dir);
        }
    }

    /** Write to a temporary file first, then swap it in, so a crash never leaves half a file. */
    public static function atomicWrite(string $path, string $bytes): void
    {
        $dir = dirname($path);
        self::ensureDir($dir);
        $tmp = $dir . '/.tmp-' . bin2hex(random_bytes(6));
        if (@file_put_contents($tmp, $bytes, LOCK_EX) !== strlen($bytes)) {
            @unlink($tmp);
            throw new \RuntimeException('Cannot write ' . $path . ' (is the disk full, or the folder read-only?)');
        }
        if (!@rename($tmp, $path)) {
            @unlink($tmp);
            throw new \RuntimeException('Cannot replace ' . $path);
        }
    }

    public static function removeTree(string $dir): void
    {
        if (!is_dir($dir)) {
            return;
        }
        $items = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST,
        );
        foreach ($items as $item) {
            $item->isDir() ? @rmdir($item->getPathname()) : @unlink($item->getPathname());
        }
        @rmdir($dir);
    }

    /** Files that keep the web server out of a folder, in case it ever ends up inside public_html. */
    public static function protectFolder(string $dir): void
    {
        $htaccess = "# Private data: never served.\n<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order deny,allow\n  Deny from all\n</IfModule>\n";
        if (!is_file($dir . '/.htaccess')) {
            @file_put_contents($dir . '/.htaccess', $htaccess);
        }
        if (!is_file($dir . '/index.html')) {
            @file_put_contents($dir . '/index.html', '');
        }
    }
}

<?php
declare(strict_types=1);

// Loaded first by every page and API call. The app/ folder itself is blocked from the web.

if (PHP_VERSION_ID < 80100) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'MD Editor needs PHP 8.1 or newer, and this server runs PHP ' . PHP_VERSION . ".\n"
        . "In hPanel, open Advanced > PHP Configuration and choose PHP 8.3.\n";
    exit;
}

const MDE_VERSION = '0.1.0';
define('MDE_ROOT', dirname(__DIR__));

// How many folders below the app folder the entry script sits (api/index.php is 1 deep).
if (!defined('MDE_ENTRY_DEPTH')) {
    define('MDE_ENTRY_DEPTH', 0);
}

spl_autoload_register(static function (string $class): void {
    if (strncmp($class, 'Mde\\', 4) !== 0) {
        return;
    }
    $file = __DIR__ . '/' . str_replace('\\', '/', substr($class, 4)) . '.php';
    if (is_file($file)) {
        require $file;
    }
});

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);
date_default_timezone_set('UTC');

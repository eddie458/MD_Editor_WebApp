<?php
declare(strict_types=1);

// Local testing only, with PHP's built-in web server (it ignores .htaccess, so this file
// applies the same rules). From the repo folder:
//
//   MDE_DATA_DIR=/path/to/test-data php -S 127.0.0.1:8080 tools/dev-router.php
//
// Then open http://127.0.0.1:8080/ in your browser. Hostinger does not use this file.

$root = dirname(__DIR__);
$path = rawurldecode((string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH));

$blocked = preg_match('#^/(app|tools|tests|docs|md-data|node_modules)(/|$)#i', $path)
    || preg_match('#(^|/)\.(?!well-known/)#', $path)
    || (!str_starts_with($path, '/assets/') && preg_match('#\.(md|markdown|txt|sqlite|sqlite-wal|sqlite-shm|db|log|lock|json|mjs|sh|ini|bak)$#i', $path));
if ($blocked) {
    http_response_code(403);
    header('Content-Type: text/plain');
    echo 'Forbidden';
    return true;
}

if (preg_match('#^/media/([a-f0-9]{32}\.(?:png|jpg|gif|webp))$#', $path, $m)) {
    $_GET['f'] = $m[1];
    $_SERVER['SCRIPT_NAME'] = '/media.php';
    require $root . '/media.php';
    return true;
}

// Same caching rule as .htaccess, so local testing behaves like the server.
if (preg_match('#\.(js|css|svg)$#', $path)) {
    header('Cache-Control: no-cache');
}

return false; // Serve the file (or run the PHP script) as usual.

<?php
declare(strict_types=1);

namespace Mde;

/**
 * PHP sessions, stored in the data folder (not the server's shared temp folder), with
 * secure, HTTP-only cookies and an anti-forgery (CSRF) token.
 */
final class Session
{
    public const NAME = 'mde_sid';
    public const MAX_LIFETIME = 30 * 86400;

    /**
     * Start (or resume) the session. Visitors who never signed in get no session at all,
     * unless $create is true (the sign-in form needs one for its CSRF token).
     */
    public static function start(App $app, bool $create): bool
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return true;
        }
        if (!$create && empty($_COOKIE[self::NAME])) {
            return false;
        }
        $dir = $app->path('sessions');
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        session_save_path($dir);
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        ini_set('session.use_trans_sid', '0');
        ini_set('session.cookie_httponly', '1');
        ini_set('session.gc_maxlifetime', (string)self::MAX_LIFETIME);
        ini_set('session.gc_probability', '1');
        ini_set('session.gc_divisor', '200');
        session_cache_limiter('');
        session_name(self::NAME);
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => Paths::basePath(),
            'secure' => Http::isHttps(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        return session_start();
    }

    /** Release the session lock early, so parallel requests (autosave, uploads) don't queue. */
    public static function close(): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
    }

    public static function csrfToken(): string
    {
        if (empty($_SESSION['csrf']) || !is_string($_SESSION['csrf'])) {
            $_SESSION['csrf'] = bin2hex(random_bytes(32));
        }
        return $_SESSION['csrf'];
    }

    public static function checkCsrf(): void
    {
        $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($_POST['_csrf'] ?? '');
        $expected = $_SESSION['csrf'] ?? '';
        if (!is_string($sent) || !is_string($expected) || $expected === '' || !hash_equals($expected, $sent)) {
            throw new HttpError(403, 'bad_csrf', 'Your session has expired. Reload the page and try again.');
        }
    }

    /** Re-send the session cookie with an expiry date (for "Keep me signed in"). */
    public static function setCookieExpiry(int $expires): void
    {
        setcookie(self::NAME, (string)session_id(), [
            'expires' => $expires,
            'path' => Paths::basePath(),
            'secure' => Http::isHttps(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }

    public static function destroy(): void
    {
        if (session_status() !== PHP_SESSION_ACTIVE) {
            return;
        }
        $_SESSION = [];
        self::setCookieExpiry(time() - 3600);
        session_destroy();
    }
}

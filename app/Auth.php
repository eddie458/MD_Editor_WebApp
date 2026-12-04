<?php
declare(strict_types=1);

namespace Mde;

/** The admin account: signing in and out, slowing down password guessing, changing the password. */
final class Auth
{
    /** Failed attempts from one address within the window before sign-in is paused. */
    public const IP_LIMIT = 8;
    /** Failed attempts for one username from all addresses within the window. */
    public const USER_LIMIT = 30;
    public const WINDOW = 900;
    /** Without "Keep me signed in", 12 hours without activity signs you out. */
    public const IDLE_LIMIT = 12 * 3600;
    public const REMEMBER_LIMIT = 30 * 86400;
    public const MIN_PASSWORD = 10;

    /** Verified against when the username is unknown, so both cases take the same time. */
    private const DUMMY_HASH = '$2y$12$4mkrGeBeDourD8ytvGoMzuJJgrJEUy474/1LvGRNkJ29zkmlLz0tm';

    /** @return array{id: int, username: string}|null */
    public static function user(App $app): ?array
    {
        if (session_status() !== PHP_SESSION_ACTIVE || !isset($_SESSION['uid']) || !is_int($_SESSION['uid'])) {
            return null;
        }
        $now = time();
        $remember = !empty($_SESSION['remember']);
        $limit = $remember ? self::REMEMBER_LIMIT : self::IDLE_LIMIT;
        if ($now - (int)($_SESSION['seen'] ?? 0) > $limit) {
            self::forget();
            return null;
        }
        $row = Db::one($app->db(), 'SELECT id, username, password_hash FROM users WHERE id = ?', [$_SESSION['uid']]);
        // A password change elsewhere signs out every other session.
        if ($row === null || !hash_equals((string)($_SESSION['pwf'] ?? ''), self::fingerprint((string)$row['password_hash']))) {
            self::forget();
            return null;
        }
        if ($now - (int)$_SESSION['seen'] > 300) {
            $_SESSION['seen'] = $now;
            if ($remember) {
                Session::setCookieExpiry($now + self::REMEMBER_LIMIT);
            }
        }
        return ['id' => (int)$row['id'], 'username' => (string)$row['username']];
    }

    /** @return array{id: int, username: string} */
    public static function login(App $app, string $username, string $password, bool $remember): array
    {
        $db = $app->db();
        $ip = Http::clientIp();
        $now = time();
        $username = trim($username);
        $userKey = strtolower($username);

        Db::run($db, 'DELETE FROM login_attempts WHERE attempted_at < ?', [$now - 86400]);
        $since = $now - self::WINDOW;
        $ipFails = (int)Db::value($db, 'SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND success = 0 AND attempted_at >= ?', [$ip, $since]);
        $userFails = (int)Db::value($db, 'SELECT COUNT(*) FROM login_attempts WHERE username = ? AND success = 0 AND attempted_at >= ?', [$userKey, $since]);

        if ($ipFails >= self::IP_LIMIT || $userFails >= self::USER_LIMIT) {
            $byIp = $ipFails >= self::IP_LIMIT;
            $oldest = (int)Db::value(
                $db,
                $byIp
                    ? 'SELECT MIN(attempted_at) FROM (SELECT attempted_at FROM login_attempts WHERE ip = ? AND success = 0 AND attempted_at >= ? ORDER BY attempted_at DESC LIMIT ' . self::IP_LIMIT . ')'
                    : 'SELECT MIN(attempted_at) FROM (SELECT attempted_at FROM login_attempts WHERE username = ? AND success = 0 AND attempted_at >= ? ORDER BY attempted_at DESC LIMIT ' . self::USER_LIMIT . ')',
                [$byIp ? $ip : $userKey, $since],
            );
            $retry = max(60, $oldest + self::WINDOW - $now);
            throw new HttpError(429, 'too_many_attempts', sprintf(
                'Too many failed sign-in attempts. Try again in %d minute%s.',
                (int)ceil($retry / 60),
                ceil($retry / 60) == 1 ? '' : 's',
            ), ['retry_after' => $retry]);
        }

        // Each failure after the third makes the next answer slower.
        if ($ipFails >= 3) {
            usleep(min($ipFails - 2, 5) * 1_000_000);
        }

        $row = $username === '' ? null : Db::one($db, 'SELECT id, username, password_hash FROM users WHERE username = ?', [$username]);
        $valid = password_verify($password, $row !== null ? (string)$row['password_hash'] : self::DUMMY_HASH);

        if ($row === null || !$valid) {
            Db::run($db, 'INSERT INTO login_attempts (ip, username, success, attempted_at) VALUES (?, ?, 0, ?)', [$ip, $userKey, $now]);
            throw new HttpError(401, 'invalid_credentials', 'That username and password don\'t match.');
        }

        Db::run($db, 'DELETE FROM login_attempts WHERE ip = ? AND success = 0', [$ip]);
        Db::run($db, 'INSERT INTO login_attempts (ip, username, success, attempted_at) VALUES (?, ?, 1, ?)', [$ip, $userKey, $now]);

        $hash = (string)$row['password_hash'];
        if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {
            $hash = password_hash($password, PASSWORD_DEFAULT);
            Db::run($db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [$hash, Db::now(), $row['id']]);
        }

        session_regenerate_id(true);
        $_SESSION = [
            'uid' => (int)$row['id'],
            'pwf' => self::fingerprint($hash),
            'seen' => $now,
            'remember' => $remember,
            'csrf' => bin2hex(random_bytes(32)),
        ];
        if ($remember) {
            Session::setCookieExpiry($now + self::REMEMBER_LIMIT);
        }
        return ['id' => (int)$row['id'], 'username' => (string)$row['username']];
    }

    public static function logout(): void
    {
        Session::destroy();
    }

    public static function changePassword(App $app, int $userId, string $current, string $new): void
    {
        $db = $app->db();
        $row = Db::one($db, 'SELECT password_hash FROM users WHERE id = ?', [$userId]);
        if ($row === null || !password_verify($current, (string)$row['password_hash'])) {
            throw new HttpError(422, 'wrong_password', 'Your current password is not right.');
        }
        self::validatePassword($new);
        $hash = password_hash($new, PASSWORD_DEFAULT);
        Db::run($db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [$hash, Db::now(), $userId]);
        // Keep this session signed in; every other session is signed out.
        $_SESSION['pwf'] = self::fingerprint($hash);
        session_regenerate_id(true);
    }

    public static function validatePassword(string $password): void
    {
        $length = preg_match_all('/./us', $password);
        if ($length < self::MIN_PASSWORD) {
            throw new HttpError(422, 'weak_password', 'Use a password of at least ' . self::MIN_PASSWORD . ' characters.');
        }
        if (strlen($password) > 1024) {
            throw new HttpError(422, 'weak_password', 'That password is too long.');
        }
    }

    public static function validateUsername(string $username): string
    {
        $username = trim($username);
        if (!preg_match('/^[A-Za-z0-9._@-]{3,40}$/', $username)) {
            throw new HttpError(422, 'bad_username', 'Use 3 to 40 letters, numbers, dots, dashes or underscores for the username.');
        }
        return $username;
    }

    private static function fingerprint(string $hash): string
    {
        return substr(hash('sha256', $hash), 0, 32);
    }

    private static function forget(): void
    {
        unset($_SESSION['uid'], $_SESSION['pwf'], $_SESSION['seen'], $_SESSION['remember']);
    }
}

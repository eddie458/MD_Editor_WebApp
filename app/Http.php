<?php
declare(strict_types=1);

namespace Mde;

/** Request and response helpers. */
final class Http
{
    public static function isHttps(): bool
    {
        $https = strtolower((string)($_SERVER['HTTPS'] ?? ''));
        if ($https !== '' && $https !== 'off') {
            return true;
        }
        if ((string)($_SERVER['SERVER_PORT'] ?? '') === '443') {
            return true;
        }
        return strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
    }

    /** A request made on this computer to localhost, as when testing on the Mac. */
    public static function isLocalRequest(): bool
    {
        $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
        $host = strtolower((string)preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
        return in_array($ip, ['127.0.0.1', '::1'], true)
            && in_array($host, ['localhost', '127.0.0.1', '[::1]'], true);
    }

    public static function clientIp(): string
    {
        return (string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
    }

    public static function method(): string
    {
        return strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    }

    /** Security headers for every PHP response (.htaccess adds them too where supported). */
    public static function commonHeaders(): void
    {
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: same-origin');
        header('X-Frame-Options: DENY');
    }

    /** @param array<string, mixed> $data */
    public static function json(array $data, int $status = 200): never
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        exit;
    }

    public static function text(int $status, string $message): never
    {
        http_response_code($status);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        echo $message;
        exit;
    }

    /**
     * The request body: JSON for most API calls, form fields for uploads.
     *
     * @return array<string, mixed>
     */
    public static function body(): array
    {
        $type = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
        if (str_contains($type, 'application/json')) {
            $raw = file_get_contents('php://input');
            if ($raw === false || $raw === '') {
                return [];
            }
            try {
                $data = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                throw new HttpError(400, 'bad_json', 'The request could not be read. Reload the page and try again.');
            }
            if (!is_array($data)) {
                throw new HttpError(400, 'bad_json', 'The request could not be read. Reload the page and try again.');
            }
            return $data;
        }
        return $_POST;
    }

    /** Requests that change data must come from this site (a second check next to the CSRF token). */
    public static function sameOrigin(): bool
    {
        $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
        if ($origin === '') {
            return true; // Older browsers omit Origin on same-site requests; the CSRF token still applies.
        }
        $host = parse_url($origin, PHP_URL_HOST);
        if (!is_string($host)) {
            return false;
        }
        $port = parse_url($origin, PHP_URL_PORT);
        $originHost = $host . ($port !== null && $port !== false ? ':' . $port : '');
        return strcasecmp($originHost, (string)($_SERVER['HTTP_HOST'] ?? '')) === 0;
    }

    /** Bytes from a php.ini size such as "64M". */
    public static function iniBytes(string $value): int
    {
        $value = trim($value);
        if ($value === '') {
            return 0;
        }
        $number = (int)$value;
        return match (strtolower(substr($value, -1))) {
            'g' => $number * 1024 * 1024 * 1024,
            'm' => $number * 1024 * 1024,
            'k' => $number * 1024,
            default => $number,
        };
    }

    /** The largest upload PHP accepts on this server. */
    public static function uploadLimit(): int
    {
        $limits = array_filter([
            self::iniBytes((string)ini_get('upload_max_filesize')),
            self::iniBytes((string)ini_get('post_max_size')),
        ], static fn (int $n): bool => $n > 0);
        return $limits ? min($limits) : 2 * 1024 * 1024;
    }
}

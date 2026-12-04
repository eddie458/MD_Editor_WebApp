<?php
declare(strict_types=1);

namespace Mde;

/**
 * Uploaded images. Only PNG, JPEG, GIF and WebP are accepted. Each file gets a random name in
 * the data folder's media/ directory, outside the web folder, and PHP hands it out only to a
 * signed-in user, as an image that browsers will not run as code. The same picture is stored
 * once: uploading it again returns the one already there (found by its SHA-256 fingerprint).
 */
final class Media
{
    public const MAX_BYTES = 20 * 1024 * 1024;

    /** @var array<int, array{0: string, 1: string}> image type => [extension, MIME type] */
    private const TYPES = [
        IMAGETYPE_PNG => ['png', 'image/png'],
        IMAGETYPE_JPEG => ['jpg', 'image/jpeg'],
        IMAGETYPE_GIF => ['gif', 'image/gif'],
        IMAGETYPE_WEBP => ['webp', 'image/webp'],
    ];
    private const MIME_BY_EXT = ['png' => 'image/png', 'jpg' => 'image/jpeg', 'gif' => 'image/gif', 'webp' => 'image/webp'];
    public const NAME_PATTERN = '/^[a-f0-9]{32}\.(png|jpg|gif|webp)$/';
    private const FIND_MAX = 500;

    public function __construct(private App $app)
    {
    }

    public static function maxUpload(): int
    {
        return min(self::MAX_BYTES, Http::uploadLimit());
    }

    /**
     * @param mixed $file One entry of $_FILES
     * @return array<string, mixed>
     */
    public function upload(mixed $file, mixed $documentId): array
    {
        if (!is_array($file) || !isset($file['error'], $file['tmp_name']) || is_array($file['error'])) {
            throw new HttpError(400, 'no_file', 'No image was received.');
        }
        $limitMb = round(self::maxUpload() / 1024 / 1024, 1);
        switch ((int)$file['error']) {
            case UPLOAD_ERR_OK:
                break;
            case UPLOAD_ERR_INI_SIZE:
            case UPLOAD_ERR_FORM_SIZE:
                throw new HttpError(413, 'too_large', "Images can be up to $limitMb MB on this server.");
            case UPLOAD_ERR_NO_FILE:
                throw new HttpError(400, 'no_file', 'No image was received.');
            default:
                throw new HttpError(500, 'upload_failed', 'The server could not store the upload (error ' . (int)$file['error'] . ').');
        }
        $tmp = (string)$file['tmp_name'];
        if (!is_uploaded_file($tmp)) {
            throw new HttpError(400, 'no_file', 'No image was received.');
        }
        $size = (int)filesize($tmp);
        if ($size > self::MAX_BYTES) {
            throw new HttpError(413, 'too_large', "Images can be up to $limitMb MB.");
        }

        $info = @getimagesize($tmp);
        if (!is_array($info) || !isset(self::TYPES[$info[2]])) {
            throw new HttpError(415, 'unsupported_type', 'Only PNG, JPEG, GIF and WebP images can be uploaded.');
        }
        [$ext, $mime] = self::TYPES[$info[2]];
        if (function_exists('finfo_open')) {
            $finfo = finfo_open(FILEINFO_MIME_TYPE);
            $detected = $finfo ? finfo_file($finfo, $tmp) : false;
            if (is_string($detected) && $detected !== $mime) {
                throw new HttpError(415, 'unsupported_type', 'That file does not look like the image it claims to be.');
            }
        }

        $hash = (string)hash_file('sha256', $tmp);
        $same = $this->byHash($hash, $size);
        if ($same !== null) {
            return $same; // PHP deletes the uploaded copy when the request ends.
        }

        $name = bin2hex(random_bytes(16)) . '.' . $ext;
        $dir = $this->app->path('media');
        Files::ensureDir($dir);
        if (!@move_uploaded_file($tmp, $dir . '/' . $name)) {
            throw new HttpError(500, 'upload_failed', 'The server could not store the image.');
        }

        $db = $this->app->db();
        $docId = is_numeric($documentId) && (int)$documentId > 0 ? (int)$documentId : null;
        if ($docId !== null && Db::value($db, 'SELECT 1 FROM documents WHERE id = ?', [$docId]) === null) {
            $docId = null;
        }
        $original = TextInfo::clip((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)($file['name'] ?? '')), 200);
        Db::run($db, 'INSERT INTO media (document_id, file_name, original_name, mime, size, width, height, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
            $docId, $name, TextInfo::isUtf8($original) ? $original : '', $mime, $size, (int)$info[0], (int)$info[1], $hash, Db::now(),
        ]);
        return [
            'url' => 'media/' . $name,
            'name' => $name,
            'mime' => $mime,
            'size' => $size,
            'width' => (int)$info[0],
            'height' => (int)$info[1],
        ];
    }

    /**
     * Pictures that are already stored, so an import can link to them instead of uploading them
     * again. Each item is {hash, size} (the SHA-256 and byte size of a picture) and may name the
     * stored picture an MD Editor export came from ({name}). Answers in the same order, with the
     * picture (like upload() returns) or null.
     *
     * @return list<?array<string, mixed>>
     */
    public function find(mixed $items): array
    {
        if (!is_array($items) || !array_is_list($items) || count($items) > self::FIND_MAX) {
            throw new HttpError(422, 'bad_request', 'Ask about up to ' . self::FIND_MAX . ' pictures at a time.');
        }
        $found = [];
        foreach ($items as $item) {
            $hash = is_array($item) && is_string($item['hash'] ?? null) ? strtolower($item['hash']) : '';
            $size = is_array($item) && is_int($item['size'] ?? null) ? $item['size'] : -1;
            if (preg_match('/^[a-f0-9]{64}$/', $hash) !== 1 || $size < 0) {
                $found[] = null;
                continue;
            }
            $name = $item['name'] ?? null;
            $byName = is_string($name) && preg_match(self::NAME_PATTERN, $name) === 1 ? $this->byName($name, $hash, $size) : null;
            $found[] = $byName ?? $this->byHash($hash, $size);
        }
        return $found;
    }

    /**
     * The name each picture had when it was uploaded ("logo.png"), by its stored name, so an
     * export can give pictures readable names.
     *
     * @return array<string, string>
     */
    public function originalNames(): array
    {
        $names = [];
        foreach (Db::all($this->app->db(), 'SELECT file_name, original_name FROM media') as $row) {
            $names[(string)$row['file_name']] = (string)$row['original_name'];
        }
        return $names;
    }

    /** A stored picture with this fingerprint and size, if its file is still there. */
    private function byHash(string $hash, int $size): ?array
    {
        $rows = Db::all($this->app->db(), 'SELECT * FROM media WHERE hash = ? AND size = ? ORDER BY id LIMIT 5', [$hash, $size]);
        foreach ($rows as $row) {
            if (is_file($this->app->path('media/' . $row['file_name']))) {
                return self::info($row);
            }
        }
        return null;
    }

    /**
     * The stored picture called $name, if it is the same picture. Pictures uploaded before
     * fingerprints existed get theirs now.
     */
    private function byName(string $name, string $hash, int $size): ?array
    {
        $db = $this->app->db();
        $row = Db::one($db, 'SELECT * FROM media WHERE file_name = ?', [$name]);
        $path = $this->app->path('media/' . $name);
        if ($row === null || (int)$row['size'] !== $size || !is_file($path)) {
            return null;
        }
        $stored = (string)($row['hash'] ?? '');
        if ($stored === '') {
            $stored = (string)hash_file('sha256', $path);
            Db::run($db, 'UPDATE media SET hash = ? WHERE id = ?', [$stored, (int)$row['id']]);
        }
        return hash_equals($stored, $hash) ? self::info($row) : null;
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function info(array $row): array
    {
        return [
            'url' => 'media/' . $row['file_name'],
            'name' => (string)$row['file_name'],
            'mime' => (string)$row['mime'],
            'size' => (int)$row['size'],
            'width' => $row['width'] !== null ? (int)$row['width'] : null,
            'height' => $row['height'] !== null ? (int)$row['height'] : null,
        ];
    }

    /** Send one image to a signed-in user (media.php). */
    public static function serveRequest(): never
    {
        Http::commonHeaders();
        $app = App::boot();
        if (!$app->installed()) {
            Http::text(404, 'Not found');
        }
        $name = (string)($_GET['f'] ?? '');
        if (!preg_match(self::NAME_PATTERN, $name, $m)) {
            Http::text(404, 'Not found');
        }
        $user = Session::start($app, false) ? Auth::user($app) : null;
        Session::close();
        if ($user === null) {
            Http::text(403, 'Sign in to see this image.');
        }
        $path = $app->path('media/' . $name);
        if (!is_file($path)) {
            Http::text(404, 'Not found');
        }
        $size = (int)filesize($path);
        $etag = '"' . substr(sha1($name . $size), 0, 20) . '"';
        header('ETag: ' . $etag);
        // Names are random and files never change, so the browser may keep them (privately).
        header('Cache-Control: private, max-age=31536000, immutable');
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
        if (trim((string)($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === $etag) {
            http_response_code(304);
            exit;
        }
        header('Content-Type: ' . self::MIME_BY_EXT[$m[1]]);
        header('Content-Length: ' . $size);
        header('Content-Disposition: inline; filename="' . $name . '"');
        readfile($path);
        exit;
    }
}

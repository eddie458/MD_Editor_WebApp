<?php
declare(strict_types=1);

namespace Mde;

/**
 * Uploaded images. Only PNG, JPEG, GIF and WebP are accepted. Each file gets a random name in
 * the data folder's media/ directory, outside the web folder, and PHP hands it out only to a
 * signed-in user, as an image that browsers will not run as code.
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
        Db::run($db, 'INSERT INTO media (document_id, file_name, original_name, mime, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
            $docId, $name, TextInfo::isUtf8($original) ? $original : '', $mime, $size, (int)$info[0], (int)$info[1], Db::now(),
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

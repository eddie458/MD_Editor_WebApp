<?php
declare(strict_types=1);

namespace Mde;

/**
 * The JSON API behind api/?a=<action>. Reading uses GET; every change uses POST with the
 * session's CSRF token in the X-CSRF-Token header.
 */
final class Api
{
    /**
     * action => [HTTP method, handler, needs sign-in, keeps the session open for writing]
     *
     * @var array<string, array{0: string, 1: string, 2: bool, 3: bool}>
     */
    private const ROUTES = [
        'session' => ['GET', 'session', false, false],
        'csrf' => ['GET', 'csrf', false, true],
        'login' => ['POST', 'login', false, true],
        'logout' => ['POST', 'logout', true, true],
        'password' => ['POST', 'password', true, true],

        'library' => ['GET', 'library', true, false],
        'documents' => ['GET', 'documents', true, false],
        'search' => ['GET', 'search', true, false],
        'document' => ['GET', 'document', true, false],
        'document.create' => ['POST', 'documentCreate', true, false],
        'document.save' => ['POST', 'documentSave', true, false],
        'document.update' => ['POST', 'documentUpdate', true, false],
        'document.duplicate' => ['POST', 'documentDuplicate', true, false],
        'document.convert' => ['POST', 'documentConvert', true, false],
        'document.trash' => ['POST', 'documentTrash', true, false],
        'document.restore' => ['POST', 'documentRestore', true, false],
        'document.purge' => ['POST', 'documentPurge', true, false],
        'trash.empty' => ['POST', 'trashEmpty', true, false],
        'versions' => ['GET', 'versions', true, false],
        'version' => ['GET', 'version', true, false],
        'version.restore' => ['POST', 'versionRestore', true, false],
        'export.list' => ['GET', 'exportList', true, false],
        'export.contents' => ['GET', 'exportContents', true, false],

        'folder.create' => ['POST', 'folderCreate', true, false],
        'folder.update' => ['POST', 'folderUpdate', true, false],
        'folder.delete' => ['POST', 'folderDelete', true, false],
        'tag.rename' => ['POST', 'tagRename', true, false],
        'tag.delete' => ['POST', 'tagDelete', true, false],

        'media.upload' => ['POST', 'mediaUpload', true, false],
        'media.find' => ['POST', 'mediaFind', true, false],
        'settings' => ['GET', 'settings', true, false],
        'settings.save' => ['POST', 'settingsSave', true, false],
    ];

    /** @var array{id: int, username: string}|null */
    private ?array $user = null;
    private ?string $csrf = null;
    /** @var array<string, mixed> */
    private array $body = [];

    private function __construct(private App $app)
    {
    }

    public static function handle(): never
    {
        Http::commonHeaders();
        header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
        try {
            $app = App::boot();
            if (!$app->installed()) {
                throw new HttpError(503, 'not_installed', 'The app is not set up yet. Open the setup page first.');
            }
            $action = (string)($_GET['a'] ?? '');
            $route = self::ROUTES[$action] ?? null;
            if ($route === null) {
                throw new HttpError(404, 'unknown_action', 'Unknown API action.');
            }
            [$method, $handler, $needsUser, $writesSession] = $route;
            if (Http::method() !== $method) {
                throw new HttpError(405, 'wrong_method', "Use $method for this action.");
            }

            $api = new self($app);
            $started = Session::start($app, in_array($action, ['csrf', 'login'], true));
            $api->user = $started ? Auth::user($app) : null;
            $api->csrf = $started ? Session::csrfToken() : null;
            if ($method === 'POST') {
                if (!$started) {
                    throw new HttpError(403, 'bad_csrf', 'Your session has expired. Reload the page and try again.');
                }
                Session::checkCsrf();
                if (!Http::sameOrigin()) {
                    throw new HttpError(403, 'bad_origin', 'This request did not come from the app.');
                }
            }
            if ($needsUser && $api->user === null) {
                throw new HttpError(401, 'signed_out', 'Please sign in again.');
            }
            if (!$writesSession) {
                Session::close(); // Let other requests (autosave, uploads) run at the same time.
            }
            if ($method === 'POST' && $action !== 'media.upload') {
                $api->body = Http::body();
            }
            $result = $api->{$handler}();
            Session::close();
            Http::json(['ok' => true] + $result);
        } catch (HttpError $e) {
            Session::close();
            Http::json(['ok' => false, 'error' => ['code' => $e->errorCode, 'message' => $e->getMessage()] + $e->extra], $e->status);
        } catch (\Throwable $e) {
            Session::close();
            error_log('[MD Editor] ' . $e::class . ': ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine() . "\n" . $e->getTraceAsString());
            Http::json(['ok' => false, 'error' => [
                'code' => 'server_error',
                'message' => 'Something went wrong on the server. The details are in the data folder\'s logs.',
            ]], 500);
        }
    }

    // ------------------------------------------------------------------ Input helpers

    private function int(string $key): int
    {
        $value = $this->body[$key] ?? ($_GET[$key] ?? null);
        if (!is_numeric($value)) {
            throw new HttpError(422, 'missing_' . $key, "Missing $key.");
        }
        return (int)$value;
    }

    private function str(string $key, string $default = ''): string
    {
        $value = $this->body[$key] ?? $default;
        return is_scalar($value) ? (string)$value : $default;
    }

    // ------------------------------------------------------------------ Session

    /** @return array<string, mixed> */
    private function session(): array
    {
        return [
            'authenticated' => $this->user !== null,
            'user' => $this->user !== null ? ['username' => $this->user['username']] : null,
            'csrf' => $this->csrf,
            'version' => MDE_VERSION,
            'limits' => [
                'upload' => Media::maxUpload(),
                'document' => Documents::MAX_BYTES,
                'trash_days' => (new Documents($this->app))->trashDays(),
            ],
            'settings' => $this->user !== null ? (new Settings($this->app))->all() : null,
        ];
    }

    /** @return array<string, mixed> */
    private function csrf(): array
    {
        return ['csrf' => $this->csrf, 'authenticated' => $this->user !== null];
    }

    /** @return array<string, mixed> */
    private function login(): array
    {
        $user = Auth::login($this->app, $this->str('username'), $this->str('password'), !empty($this->body['remember']));
        $this->user = $user;
        $this->csrf = Session::csrfToken();
        return $this->session();
    }

    /** @return array<string, mixed> */
    private function logout(): array
    {
        Auth::logout();
        return ['authenticated' => false];
    }

    /** @return array<string, mixed> */
    private function password(): array
    {
        Auth::changePassword($this->app, $this->user['id'] ?? 0, $this->str('current'), $this->str('new'));
        return ['changed' => true];
    }

    // ------------------------------------------------------------------ Library

    /** @return array<string, mixed> */
    private function library(): array
    {
        (new Documents($this->app))->purgeExpiredDaily();
        return [
            'folders' => (new Folders($this->app))->all(),
            'tags' => (new Tags($this->app))->all(),
            'counts' => (new Documents($this->app))->counts(),
        ];
    }

    /** @return array<string, mixed> */
    private function documents(): array
    {
        return ['documents' => (new Documents($this->app))->list($_GET)];
    }

    /** @return array<string, mixed> */
    private function search(): array
    {
        $q = trim((string)($_GET['q'] ?? ''));
        return ['query' => $q, 'results' => (new Search($this->app))->run($q, $_GET)];
    }

    /** @return array<string, mixed> */
    private function document(): array
    {
        return (new Documents($this->app))->open($this->int('id'));
    }

    /** @return array<string, mixed> */
    private function documentCreate(): array
    {
        return ['document' => (new Documents($this->app))->create($this->body)];
    }

    /** @return array<string, mixed> */
    private function documentSave(): array
    {
        $base = $this->body['base_hash'] ?? null;
        return (new Documents($this->app))->save(
            $this->int('id'),
            $this->body['content'] ?? null,
            is_string($base) && $base !== '' ? $base : null,
            !empty($this->body['force']),
            !empty($this->body['manual']),
            $this->body['eol'] ?? null,
        );
    }

    /** @return array<string, mixed> */
    private function documentUpdate(): array
    {
        $fields = array_intersect_key($this->body, array_flip(['title', 'folder_id', 'favorite', 'font', 'tags', 'language', 'locked']));
        return ['document' => (new Documents($this->app))->update($this->int('id'), $fields)];
    }

    /** @return array<string, mixed> */
    private function documentConvert(): array
    {
        return ['document' => (new Documents($this->app))->convert($this->int('id'), $this->body['type'] ?? null)];
    }

    /** @return array<string, mixed> */
    private function documentDuplicate(): array
    {
        return ['document' => (new Documents($this->app))->duplicate($this->int('id'))];
    }

    /** @return array<string, mixed> */
    private function documentTrash(): array
    {
        (new Documents($this->app))->trash($this->int('id'));
        return ['trashed' => true];
    }

    /** @return array<string, mixed> */
    private function documentRestore(): array
    {
        return ['document' => (new Documents($this->app))->restore($this->int('id'))];
    }

    /** @return array<string, mixed> */
    private function documentPurge(): array
    {
        (new Documents($this->app))->purge($this->int('id'));
        return ['deleted' => true];
    }

    /** @return array<string, mixed> */
    private function trashEmpty(): array
    {
        return ['deleted' => (new Documents($this->app))->emptyTrash()];
    }

    // ------------------------------------------------------------------ Version history and export

    /** @return array<string, mixed> */
    private function versions(): array
    {
        return (new Documents($this->app))->versions($this->int('id'));
    }

    /** @return array<string, mixed> */
    private function version(): array
    {
        return (new Documents($this->app))->version($this->int('id'), $this->int('version'));
    }

    /** @return array<string, mixed> */
    private function versionRestore(): array
    {
        $base = $this->body['base_hash'] ?? null;
        return (new Documents($this->app))->restoreVersion(
            $this->int('id'),
            $this->int('version'),
            is_string($base) && $base !== '' ? $base : null,
        );
    }

    /** @return array<string, mixed> */
    private function exportList(): array
    {
        return [
            'documents' => (new Documents($this->app))->exportList(),
            'folders' => (new Folders($this->app))->all(),
            'media' => (object)(new Media($this->app))->originalNames(),
        ];
    }

    /** @return array<string, mixed> */
    private function exportContents(): array
    {
        $ids = explode(',', (string)($_GET['ids'] ?? ''));
        return ['documents' => (new Documents($this->app))->contents(array_map('intval', $ids))];
    }

    // ------------------------------------------------------------------ Folders and tags

    /** @return array<string, mixed> */
    private function folderCreate(): array
    {
        return ['folder' => (new Folders($this->app))->create($this->str('name'), $this->body['parent_id'] ?? null)];
    }

    /** @return array<string, mixed> */
    private function folderUpdate(): array
    {
        $fields = array_intersect_key($this->body, array_flip(['name', 'parent_id']));
        (new Folders($this->app))->update($this->int('id'), $fields);
        return ['updated' => true];
    }

    /** @return array<string, mixed> */
    private function folderDelete(): array
    {
        (new Folders($this->app))->delete($this->int('id'));
        return ['deleted' => true];
    }

    /** @return array<string, mixed> */
    private function tagRename(): array
    {
        (new Tags($this->app))->rename($this->int('id'), $this->str('name'));
        return ['renamed' => true];
    }

    /** @return array<string, mixed> */
    private function tagDelete(): array
    {
        (new Tags($this->app))->delete($this->int('id'));
        return ['deleted' => true];
    }

    // ------------------------------------------------------------------ Images and settings

    /** @return array<string, mixed> */
    private function mediaUpload(): array
    {
        if (empty($_FILES) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > Http::uploadLimit()) {
            throw new HttpError(413, 'too_large', 'That image is bigger than this server accepts (' . round(Http::uploadLimit() / 1024 / 1024, 1) . ' MB).');
        }
        return ['media' => (new Media($this->app))->upload($_FILES['file'] ?? null, $_POST['document_id'] ?? null)];
    }

    /** @return array<string, mixed> */
    private function mediaFind(): array
    {
        return ['media' => (new Media($this->app))->find($this->body['items'] ?? null)];
    }

    /** @return array<string, mixed> */
    private function settings(): array
    {
        return ['settings' => (new Settings($this->app))->all()];
    }

    /** @return array<string, mixed> */
    private function settingsSave(): array
    {
        return ['settings' => (new Settings($this->app))->save($this->body)];
    }
}

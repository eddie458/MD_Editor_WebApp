<?php
declare(strict_types=1);

// First-run setup: checks the server, creates the private data folder and the admin account.
// Once setup is done, this page only redirects to the app.
const MDE_ENTRY_DEPTH = 0;
require __DIR__ . '/app/bootstrap.php';

use Mde\App;
use Mde\Auth;
use Mde\Http;
use Mde\HttpError;
use Mde\Paths;
use Mde\Session;
use Mde\Setup;

Http::commonHeaders();
header('Cache-Control: no-store');

$app = App::boot();
if ($app->installed()) {
    header('Location: ./', true, 302);
    exit;
}

$nonce = base64_encode(random_bytes(16));
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-$nonce'; style-src 'self' 'unsafe-inline'; "
    . "img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");

$dataDir = Setup::chooseDataDir();
$checks = Setup::checks($dataDir);
$blocked = Setup::blocked($checks);
$needsCode = Setup::needsCode();
$error = null;
$prepareError = null;
$username = 'admin';

if (!$blocked && $dataDir !== null) {
    try {
        Setup::prepareDataDir($dataDir);
        if ($needsCode) {
            Setup::code($dataDir);
        }
    } catch (Throwable $e) {
        $prepareError = $e->getMessage();
        $blocked = true;
    }
}

// The form is protected by a random value that must match a cookie (no session exists yet).
$token = (string)($_COOKIE['mde_setup'] ?? '');
if (!preg_match('/^[a-f0-9]{64}$/', $token)) {
    $token = bin2hex(random_bytes(32));
    setcookie('mde_setup', $token, [
        'expires' => 0, 'path' => Paths::basePath(), 'secure' => Http::isHttps(), 'httponly' => true, 'samesite' => 'Strict',
    ]);
}

if (Http::method() === 'POST' && !$blocked && $dataDir !== null) {
    $username = trim((string)($_POST['username'] ?? ''));
    try {
        if (!hash_equals($token, (string)($_POST['_token'] ?? ''))) {
            throw new HttpError(403, 'bad_token', 'The form expired. Please try again.');
        }
        if ($needsCode && !Setup::codeMatches($dataDir, (string)($_POST['code'] ?? ''))) {
            sleep(1);
            throw new HttpError(403, 'bad_code', 'That setup code is not right. Copy it from setup-code.txt in the data folder.');
        }
        $username = Auth::validateUsername($username);
        $password = (string)($_POST['password'] ?? '');
        if ($password !== (string)($_POST['password_again'] ?? '')) {
            throw new HttpError(422, 'mismatch', 'The two passwords are not the same.');
        }
        Auth::validatePassword($password);

        Setup::install($dataDir, $username, $password);

        // Sign in straight away.
        App::reset();
        $app = App::boot();
        if (Session::start($app, true)) {
            Auth::login($app, $username, $password, false);
            Session::close();
        }
        setcookie('mde_setup', '', ['expires' => time() - 3600, 'path' => Paths::basePath()]);
        header('Location: ./', true, 303);
        exit;
    } catch (HttpError $e) {
        $error = $e->getMessage();
    } catch (Throwable $e) {
        error_log('[MD Editor setup] ' . $e->getMessage());
        $error = 'Setup could not finish: ' . $e->getMessage();
    }
}

$e = static fn (string $s): string => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$icons = ['ok' => '✓', 'warn' => '!', 'fail' => '✕'];
?><!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Set up MD Editor</title>
  <link rel="icon" href="assets/img/icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/fonts/fonts.css">
  <link rel="stylesheet" href="assets/css/app.css">
  <script nonce="<?= $e($nonce) ?>">
    (function () {
      try {
        var t = localStorage.getItem('mde.theme') || 'system';
        var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      } catch (e) {}
    })();
  </script>
  <script type="module" src="assets/js/setup-check.js"></script>
</head>
<body class="setup-page">
  <main class="setup-card">
    <div class="setup-brand">
      <img src="assets/img/icon.svg" alt="" width="36" height="36">
      <div>
        <h1>Set up MD Editor</h1>
        <p class="muted">This page runs once. It checks your hosting, creates a private folder for your documents and your admin account.</p>
      </div>
    </div>

    <h2>Server check</h2>
    <ul class="checks">
      <?php foreach ($checks as $check): ?>
        <li class="check check-<?= $e($check['status']) ?>">
          <span class="check-icon" aria-hidden="true"><?= $icons[$check['status']] ?></span>
          <div>
            <strong><?= $e($check['label']) ?></strong>
            <span class="check-detail"><?= $e($check['detail']) ?></span>
            <?php if ($check['status'] !== 'ok' && $check['fix'] !== ''): ?>
              <span class="check-fix"><?= $e($check['fix']) ?></span>
            <?php endif; ?>
          </div>
        </li>
      <?php endforeach; ?>
      <li class="check check-pending" id="htaccess-check" hidden>
        <span class="check-icon" aria-hidden="true">…</span>
        <div>
          <strong>Private folders blocked from the web</strong>
          <span class="check-detail">Checking…</span>
          <span class="check-fix" hidden>The web server did not apply the .htaccess rules, so the app's private folders can be opened by anyone. On Hostinger this file is applied automatically; check that .htaccess was deployed with the other files.</span>
        </div>
      </li>
    </ul>

    <?php if ($prepareError !== null): ?>
      <p class="form-error" role="alert"><?= $e('The data folder could not be prepared: ' . $prepareError) ?></p>
    <?php endif; ?>

    <?php if ($blocked): ?>
      <p class="setup-blocked">Fix the items marked ✕, then <a href="setup.php">check again</a>.</p>
    <?php else: ?>
      <h2>Your admin account</h2>
      <form method="post" class="setup-form" autocomplete="off">
        <input type="hidden" name="_token" value="<?= $e($token) ?>">
        <?php if ($error !== null): ?>
          <p class="form-error" role="alert"><?= $e($error) ?></p>
        <?php endif; ?>

        <?php if ($needsCode): ?>
          <div class="field">
            <label for="code">Setup code</label>
            <input id="code" name="code" required autocomplete="one-time-code" placeholder="XXXX-XXXX-XXXX" spellcheck="false" autocapitalize="characters">
            <p class="hint">
              This proves the site is yours. In hPanel, open <strong>File Manager</strong> and open
              <code><?= $e($dataDir . '/' . Setup::CODE_FILE) ?></code>. Copy the code from it here.
              The file is deleted when setup finishes.
            </p>
          </div>
        <?php endif; ?>

        <div class="field">
          <label for="username">Username</label>
          <input id="username" name="username" required minlength="3" maxlength="40" value="<?= $e($username) ?>" autocomplete="username" spellcheck="false" autocapitalize="off">
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" required minlength="<?= Auth::MIN_PASSWORD ?>" autocomplete="new-password">
          <p class="hint">At least <?= Auth::MIN_PASSWORD ?> characters. A few random words make a strong password.</p>
        </div>
        <div class="field">
          <label for="password_again">Password again</label>
          <input id="password_again" name="password_again" type="password" required minlength="<?= Auth::MIN_PASSWORD ?>" autocomplete="new-password">
        </div>
        <p class="hint">Your documents will be stored in <code><?= $e((string)$dataDir) ?></code>, outside the public website folder.</p>
        <button type="submit" class="btn btn-primary btn-large">Create account and open the app</button>
      </form>
    <?php endif; ?>
  </main>
</body>
</html>

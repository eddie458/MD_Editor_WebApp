<?php
declare(strict_types=1);

// The app page. Everything visible is built in the browser by assets/js/main.js.
const MDE_ENTRY_DEPTH = 0;
require __DIR__ . '/app/bootstrap.php';

use Mde\App;
use Mde\Http;

$app = App::boot();
if (!$app->installed()) {
    header('Location: setup.php', true, 302);
    exit;
}

$nonce = base64_encode(random_bytes(16));
Http::commonHeaders();
header('Cache-Control: no-store');
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-$nonce'; style-src 'self' 'unsafe-inline'; "
    . "img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; "
    . "form-action 'self'; frame-ancestors 'none'");
?><!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>MD Editor</title>
  <link rel="icon" href="assets/img/icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/fonts/fonts.css">
  <link rel="stylesheet" href="assets/vendor/milkdown.css">
  <link rel="stylesheet" href="assets/vendor/katex/katex.css">
  <link rel="stylesheet" href="assets/css/app.css">
  <script nonce="<?= htmlspecialchars($nonce, ENT_QUOTES) ?>">
    // Apply the saved theme and page width before the page paints, so they never flash.
    (function () {
      try {
        var t = localStorage.getItem('mde.theme') || 'system';
        var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = t === 'sepia' ? 'sepia' : dark ? 'dark' : 'light';
        var w = localStorage.getItem('mde.width');
        if (w === 'narrow' || w === 'wide' || w === 'full') document.documentElement.dataset.width = w;
        // On a phone the library is a drawer that starts closed.
        if (localStorage.getItem('mde.sidebar') === 'hidden' || window.matchMedia('(max-width: 860px)').matches) {
          document.documentElement.dataset.sidebar = 'hidden';
        }
      } catch (e) {}
    })();
  </script>
  <script type="module" src="assets/js/main.js"></script>
</head>
<body>
  <div class="app" id="app" data-auth="unknown">
    <header class="topbar">
      <button type="button" class="icon-btn auth-only" id="sidebar-toggle" title="Show or hide the library" aria-label="Show or hide the library"></button>
      <a class="brand" href="./" aria-label="MD Editor home">
        <img src="assets/img/icon.svg" alt="" width="22" height="22">
        <span>MD Editor</span>
      </a>
      <div class="topbar-search auth-only">
        <input type="search" id="search-input" placeholder="Search the library" autocomplete="off" spellcheck="false" aria-label="Search the library">
      </div>
      <div class="topbar-spacer"></div>
      <div class="topbar-actions">
        <button type="button" class="btn auth-only" id="new-button" aria-haspopup="menu" title="New document"><span class="btn-label">New</span></button>
        <button type="button" class="btn" id="open-button" title="Open Markdown, text or code files from your computer (Ctrl+O)"><span class="btn-label">Open file</span></button>
        <button type="button" class="icon-btn" id="theme-button" aria-label="Theme: light, sepia or dark"></button>
        <button type="button" class="icon-btn auth-only" id="settings-button" title="Settings" aria-label="Settings"></button>
        <button type="button" class="btn btn-primary guest-only" id="signin-button">Sign in</button>
        <button type="button" class="btn btn-quiet auth-only" id="account-button" aria-haspopup="menu"></button>
      </div>
      <input type="file" id="file-input" multiple hidden>
    </header>
    <div class="workspace">
      <aside class="sidebar auth-only" id="sidebar" aria-label="Library"></aside>
      <main class="main">
        <nav class="tabbar" id="tabbar" aria-label="Open documents"></nav>
        <div class="panes" id="panes">
          <div class="loading-screen"><span class="spinner" aria-hidden="true"></span> Loading…</div>
        </div>
      </main>
    </div>
    <div class="drop-overlay" id="drop-overlay" hidden>
      <div class="drop-overlay-card">Drop to open</div>
    </div>
    <div class="toasts" id="toasts" role="status" aria-live="polite"></div>
    <div id="print-root" class="print-root" aria-hidden="true"></div>
  </div>
  <noscript>MD Editor needs JavaScript. Turn it on in your browser and reload the page.</noscript>
</body>
</html>

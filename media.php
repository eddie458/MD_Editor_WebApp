<?php
declare(strict_types=1);

// Serves uploaded images (media/<name>, rewritten here by .htaccess) to the signed-in user.
const MDE_ENTRY_DEPTH = 0;
require __DIR__ . '/app/bootstrap.php';

Mde\Media::serveRequest();

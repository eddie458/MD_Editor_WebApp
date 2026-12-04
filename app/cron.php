<?php
declare(strict_types=1);

// Daily upkeep, for a cron job in hPanel (Advanced > Cron Jobs; see docs/DEPLOY.md). For
// example, every night, with the app deployed into public_html/notes:
//
//   /usr/bin/php /home/u123456789/domains/example.com/public_html/notes/app/cron.php
//
// It deletes for good what has been in the trash for more than 30 days ("trash_days" in
// md-data/config.php changes the number; 0 keeps the trash until you empty it yourself).
// The app also does this once a day when the library is opened, so the cron job is optional:
// it only makes the timing exact. The app/ folder is blocked from the web, and this script
// refuses to run from anywhere but the command line.

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/bootstrap.php';

$app = Mde\App::boot();
if (!$app->installed()) {
    fwrite(STDERR, "MD Editor is not set up yet, or its data folder was not found.\n");
    exit(1);
}

$documents = new Mde\Documents($app);
$days = $documents->trashDays();
if ($days === 0) {
    echo "The trash is kept until you empty it (trash_days is 0), so there is nothing to do.\n";
    exit(0);
}
$count = $documents->purgeExpired($days);
echo gmdate('Y-m-d H:i') . " UTC: deleted $count document" . ($count === 1 ? '' : 's')
    . " that had been in the trash for more than $days days.\n";

<?php
declare(strict_types=1);

// JSON API: api/?a=<action>. See app/Api.php for the list of actions.
const MDE_ENTRY_DEPTH = 1;
require dirname(__DIR__) . '/app/bootstrap.php';

Mde\Api::handle();

<?php
declare(strict_types=1);

namespace Mde;

/** An error that becomes a JSON response with an HTTP status and a short code. */
final class HttpError extends \RuntimeException
{
    /** @param array<string, mixed> $extra */
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        string $message,
        public readonly array $extra = [],
    ) {
        parent::__construct($message);
    }
}

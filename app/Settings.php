<?php
declare(strict_types=1);

namespace Mde;

/** App preferences, such as the default font for each file type. */
final class Settings
{
    /** Font IDs the font picker offers; the browser maps them to the self-hosted fonts. */
    public const FONTS = [
        'system', 'inter', 'atkinson-hyperlegible-next', 'literata', 'merriweather',
        'jetbrains-mono', 'fira-code', 'ibm-plex-mono', 'opendyslexic',
    ];
    public const FONT_SIZE_MIN = 10;
    public const FONT_SIZE_MAX = 40;
    public const LINE_HEIGHT_MIN = 1.0;
    public const LINE_HEIGHT_MAX = 2.5;

    public const DEFAULTS = [
        'markdown.font_family' => 'system',
        'markdown.font_size' => 17,
        'markdown.line_height' => 1.7,
        'markdown.default_mode' => 'visual',
        'text.font_family' => 'jetbrains-mono',
        'text.font_size' => 15,
        'text.line_height' => 1.6,
        'text.wrap' => true,
        'text.line_numbers' => true,
        'code.font_family' => 'jetbrains-mono',
        'code.font_size' => 14,
        'code.line_height' => 1.55,
        'code.wrap' => false,
        'code.line_numbers' => true,
        'code.tab_size' => 4,
        'code.indent' => 'spaces',
        'code.whitespace' => false,
        'code.ligatures' => false,
        'autosave.delay' => 3,
    ];

    public function __construct(private App $app)
    {
    }

    /** @return array<string, mixed> */
    public function all(): array
    {
        $values = self::DEFAULTS;
        foreach (Db::all($this->app->db(), 'SELECT key, value FROM settings') as $row) {
            $key = (string)$row['key'];
            if (!array_key_exists($key, self::DEFAULTS)) {
                continue;
            }
            try {
                $values[$key] = self::validate($key, json_decode((string)$row['value'], true, 4, JSON_THROW_ON_ERROR));
            } catch (\Throwable) {
                // A stored value that no longer fits falls back to the default.
            }
        }
        return $values;
    }

    /**
     * @param array<string, mixed> $in
     * @return array<string, mixed>
     */
    public function save(array $in): array
    {
        $db = $this->app->db();
        Db::transaction($db, function () use ($db, $in): void {
            foreach ($in as $key => $value) {
                if (!array_key_exists((string)$key, self::DEFAULTS)) {
                    continue;
                }
                $clean = self::validate((string)$key, $value);
                Db::run($db, 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
                    (string)$key, json_encode($clean),
                ]);
            }
        });
        return $this->all();
    }

    public static function validate(string $key, mixed $value): mixed
    {
        $bad = static fn (string $what): HttpError => new HttpError(422, 'bad_setting', $what);
        return match ($key) {
            'markdown.font_family', 'text.font_family', 'code.font_family' => in_array($value, self::FONTS, true) ? $value : throw $bad('Pick one of the listed fonts.'),
            'markdown.font_size', 'text.font_size', 'code.font_size' => is_numeric($value) && (int)$value >= self::FONT_SIZE_MIN && (int)$value <= self::FONT_SIZE_MAX
                ? (int)$value : throw $bad('Font size must be between ' . self::FONT_SIZE_MIN . ' and ' . self::FONT_SIZE_MAX . '.'),
            'markdown.line_height', 'text.line_height', 'code.line_height' => is_numeric($value) && (float)$value >= self::LINE_HEIGHT_MIN && (float)$value <= self::LINE_HEIGHT_MAX
                ? round((float)$value, 2) : throw $bad('Line spacing must be between 1 and 2.5.'),
            'markdown.default_mode' => in_array($value, ['visual', 'source', 'read'], true) ? $value : throw $bad('Pick Visual, Source or Read.'),
            'text.wrap', 'text.line_numbers', 'code.wrap', 'code.line_numbers', 'code.whitespace', 'code.ligatures' => (bool)$value,
            'code.tab_size' => in_array((int)$value, [2, 4, 8], true) ? (int)$value : throw $bad('Tab width must be 2, 4 or 8.'),
            'code.indent' => in_array($value, ['spaces', 'tabs'], true) ? $value : throw $bad('Indent with spaces or tabs.'),
            'autosave.delay' => is_numeric($value) && (int)$value >= 0 && (int)$value <= 60 ? (int)$value : throw $bad('Autosave delay must be 0 to 60 seconds.'),
            default => throw $bad('Unknown setting.'),
        };
    }

    /**
     * A document's own font choice; a null field means "use the default for this file type".
     *
     * @return array{family: ?string, size: ?int, line_height: ?float}
     */
    public static function cleanFont(mixed $font): array
    {
        $font = is_array($font) ? $font : [];
        $family = $font['family'] ?? null;
        $size = $font['size'] ?? null;
        $lineHeight = $font['line_height'] ?? null;
        return [
            'family' => is_string($family) && in_array($family, self::FONTS, true) ? $family : null,
            'size' => is_numeric($size) ? max(self::FONT_SIZE_MIN, min(self::FONT_SIZE_MAX, (int)$size)) : null,
            'line_height' => is_numeric($lineHeight) ? round(max(self::LINE_HEIGHT_MIN, min(self::LINE_HEIGHT_MAX, (float)$lineHeight)), 2) : null,
        ];
    }
}

<?php
declare(strict_types=1);

namespace Mde;

/** Titles, summaries and word counts worked out from a document's text. */
final class TextInfo
{
    /**
     * Split YAML front matter (the "---" block at the very top) from the Markdown body.
     *
     * @return array{0: ?string, 1: string}
     */
    public static function splitFrontMatter(string $markdown): array
    {
        if (preg_match('/\A---[ \t]*\n(.*?)\n(?:---|\.\.\.)[ \t]*(?:\n|\z)/s', $markdown, $m)) {
            return [$m[1], substr($markdown, strlen($m[0]))];
        }
        return [null, $markdown];
    }

    /** A simple "key: value" from front matter, without quotes. */
    public static function frontMatterValue(?string $frontMatter, string $key): ?string
    {
        if ($frontMatter === null) {
            return null;
        }
        if (!preg_match('/^' . preg_quote($key, '/') . '[ \t]*:[ \t]*(.+?)[ \t]*$/mi', $frontMatter, $m)) {
            return null;
        }
        $value = trim($m[1]);
        if (strlen($value) >= 2 && ($value[0] === '"' || $value[0] === "'") && substr($value, -1) === $value[0]) {
            $value = substr($value, 1, -1);
        }
        $value = trim($value);
        return $value === '' ? null : $value;
    }

    /** Front matter title, else the first heading, else the first line of text. */
    public static function deriveTitle(string $type, string $content): ?string
    {
        $body = $content;
        if ($type === 'markdown') {
            [$frontMatter, $body] = self::splitFrontMatter($content);
            $title = self::frontMatterValue($frontMatter, 'title');
            if ($title !== null) {
                return self::clip($title, 200);
            }
            $inFence = false;
            foreach (explode("\n", $body) as $line) {
                if (preg_match('/^\s{0,3}(```|~~~)/', $line)) {
                    $inFence = !$inFence;
                    continue;
                }
                if (!$inFence && preg_match('/^\s{0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/', $line, $m)) {
                    $heading = self::plain($m[1]);
                    if ($heading !== '') {
                        return self::clip($heading, 200);
                    }
                }
            }
        }
        $inMath = false;
        foreach (explode("\n", $body) as $line) {
            if ($type === 'markdown') {
                // Formula blocks, [toc] and page breaks make poor titles.
                if (preg_match('/^\s{0,3}\$\$\s*$/', $line)) {
                    $inMath = !$inMath;
                    continue;
                }
                if ($inMath || self::isMarker(trim($line))) {
                    continue;
                }
            }
            $line = $type === 'markdown' ? self::plain($line) : trim($line);
            if ($line !== '' && !preg_match('/^[-=*_`~]{3,}$/', $line)) {
                return self::clip($line, 80);
            }
        }
        return null;
    }

    /** The first paragraph as plain text, for the library list. */
    public static function summary(string $type, string $content): string
    {
        if ($type !== 'markdown') {
            $head = substr($content, 0, 2000);
            if (strlen($content) > 2000) {
                // Drop a character cut in half at the end, or the /u pattern below fails.
                $head = (string)preg_replace('/[\xC0-\xFF][\x80-\xBF]*$/', '', $head);
            }
            return self::clip(trim((string)preg_replace('/\s+/u', ' ', $head)), 240);
        }
        [, $body] = self::splitFrontMatter($content);
        $inFence = false;
        $inMath = false;
        $paragraph = [];
        foreach (explode("\n", $body) as $line) {
            if (preg_match('/^\s{0,3}(```|~~~)/', $line)) {
                $inFence = !$inFence;
                if ($paragraph) {
                    break;
                }
                continue;
            }
            if ($inFence) {
                continue;
            }
            // A $$ … $$ formula block is not prose.
            if (preg_match('/^\s{0,3}\$\$\s*$/', $line)) {
                $inMath = !$inMath;
                if ($paragraph) {
                    break;
                }
                continue;
            }
            if ($inMath) {
                continue;
            }
            $trimmed = trim($line);
            $isBlockStart = $trimmed === ''
                || preg_match('/^#{1,6}\s/', $trimmed)
                || preg_match('/^([-*_])(\s*\1){2,}$/', $trimmed)
                || preg_match('/^\|/', $trimmed)
                || preg_match('/^<[^>]+>$/', $trimmed)
                || self::isMarker($trimmed)
                || preg_match('/^!\[[^\]]*\]\([^)]*\)$/', $trimmed);
            if ($isBlockStart) {
                if ($paragraph) {
                    break;
                }
                continue;
            }
            $paragraph[] = self::plain($trimmed);
            if (strlen(implode(' ', $paragraph)) > 400) {
                break;
            }
        }
        return self::clip(trim(implode(' ', $paragraph)), 240);
    }

    /** A [toc] line or a page break, also as the visual editor saves them (\[toc], \\pagebreak). */
    private static function isMarker(string $trimmed): bool
    {
        return preg_match('/^\\\\?\[(?:\\\\?\[)?toc\\\\?\](?:\\\\?\])?$/i', $trimmed) === 1
            || preg_match('/^\\\\{1,2}(?:pagebreak|newpage)$/i', $trimmed) === 1;
    }

    public static function wordCount(string $content): int
    {
        return (int)preg_match_all("/[\\p{L}\\p{N}]+(?:['’\\-][\\p{L}\\p{N}]+)*/u", $content);
    }

    /** Remove common Markdown marks from one line of text. */
    public static function plain(string $text): string
    {
        // Backslash-escaped punctuation ("\#", "\*") is plain text: hide it from the rules below.
        $text = (string)preg_replace_callback('/\\\\([!-\/:-@\[-`{-~])/', static fn(array $m): string => "\x01" . ord($m[1]) . "\x02", $text);
        $text = (string)preg_replace('/\[\^[^\]\s]+\](?!:)/u', '', $text);
        $text = (string)preg_replace('/!\[([^\]]*)\]\([^)]*\)/u', '$1', $text);
        $text = (string)preg_replace('/\[([^\]]*)\]\([^)]*\)/u', '$1', $text);
        $text = (string)preg_replace('/<[^>]+>/u', '', $text);
        $text = (string)preg_replace('/^\s{0,3}(>\s*)+/u', '', $text);
        $text = (string)preg_replace('/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/u', '', $text);
        $text = (string)preg_replace('/[*_~`]+/u', '', $text);
        $text = (string)preg_replace_callback('/\x01(\d+)\x02/', static fn(array $m): string => chr((int)$m[1]), $text);
        return trim((string)preg_replace('/\s+/u', ' ', $text));
    }

    public static function clip(string $text, int $max): string
    {
        if (preg_match_all('/./us', $text) <= $max) {
            return $text;
        }
        preg_match('/^.{0,' . ($max - 1) . '}/us', $text, $m);
        return rtrim($m[0] ?? '') . '…';
    }

    /** True when the text is valid UTF-8. */
    public static function isUtf8(string $text): bool
    {
        return preg_match('//u', $text) === 1;
    }
}

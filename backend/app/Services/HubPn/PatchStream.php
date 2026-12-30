<?php

namespace App\Services\HubPn;

use InvalidArgumentException;

/**
 * Streaming parser for working-copy patch payloads.
 *
 * A patch can contain tens of thousands of added rows (tens of MB of JSON).
 * Decoding the whole payload into PHP arrays at once exhausts the memory limit
 * of a PHP-FPM worker, so the `added` array is read one row at a time and
 * handed to a callback in bounded chunks. Only the small metadata (version,
 * baseRows, edits, deleted) is kept in memory.
 */
final class PatchStream
{
    public const CHUNK_ROWS = 200;

    /**
     * One flat JSON row (an array of strings/numbers/null/bools), matched
     * without whitespace assumptions. PCRE scans a row in C, which is much
     * faster than walking every cell in PHP; unusual rows (nested values,
     * malformed JSON) fall back to valueEnd().
     */
    private const ROW_PATTERN = '/\[\s*(?:"(?:[^"\\\\]|\\\\.)*"|null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)?(?:\s*,\s*(?:"(?:[^"\\\\]|\\\\.)*"|null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?))*\s*\]/A';

    public function __construct(private readonly PatchService $patches = new PatchService())
    {
    }

    /**
     * Parse a bare patch or a `{ "patch": { ... } }` wrapper.
     *
     * @param  callable(array<int, array<int, string>>): void  $onAddedChunk
     * @return array{version: int, publishedAt: string, baseRows: int, added: int, edits: array<string, array<string, string>>, deleted: array<int, int>}
     */
    public function parse(string $json, callable $onAddedChunk, int $maxAddedRows = 0, int $chunkRows = self::CHUNK_ROWS): array
    {
        $len = strlen($json);
        $pos = $this->skipWhitespace($json, 0, $len);

        if ($pos >= $len || $json[$pos] !== '{') {
            throw new InvalidArgumentException('Invalid working copy payload.');
        }

        $ctx = [
            'version' => 1,
            'publishedAt' => '',
            'baseRows' => 0,
            'edits' => [],
            'deleted' => [],
            'added' => 0,
        ];

        $buffer = [];

        try {
            $pos = $this->parseObject($json, $pos, $len, $ctx, $buffer, $onAddedChunk, $maxAddedRows, max(1, $chunkRows));

            if ($this->skipWhitespace($json, $pos, $len) < $len) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }
        } catch (InvalidArgumentException $exception) {
            throw $exception;
        } catch (\Throwable) {
            throw new InvalidArgumentException('Invalid working copy payload.');
        }

        $this->flush($buffer, $onAddedChunk);

        $meta = $this->patches->normalize([
            'version' => $ctx['version'],
            'publishedAt' => $ctx['publishedAt'],
            'baseRows' => $ctx['baseRows'],
            'added' => [],
            'edits' => $ctx['edits'],
            'deleted' => $ctx['deleted'],
        ]);

        return [
            'version' => $meta['version'],
            'publishedAt' => $meta['publishedAt'],
            'baseRows' => $meta['baseRows'],
            'added' => $ctx['added'],
            'edits' => $meta['edits'],
            'deleted' => $meta['deleted'],
        ];
    }

    /**
     * @param  array<string, mixed>  $ctx
     * @param  array<int, array<int, string>>  $buffer
     * @param  callable(array<int, array<int, string>>): void  $onAddedChunk
     */
    private function parseObject(
        string $json,
        int $pos,
        int $len,
        array &$ctx,
        array &$buffer,
        callable $onAddedChunk,
        int $maxAddedRows,
        int $chunkRows,
    ): int {
        // $json[$pos] === '{'
        $pos++;

        while (true) {
            $pos = $this->skipWhitespace($json, $pos, $len);

            if ($pos >= $len) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            if ($json[$pos] === '}') {
                return $pos + 1;
            }

            if ($json[$pos] !== '"') {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            $keyEnd = $this->stringEnd($json, $pos, $len);
            $key = json_decode(substr($json, $pos, $keyEnd - $pos), true);

            if (! is_string($key)) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            $pos = $this->skipWhitespace($json, $keyEnd, $len);

            if ($pos >= $len || $json[$pos] !== ':') {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            $pos = $this->skipWhitespace($json, $pos + 1, $len);

            if ($pos >= $len) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            if ($key === 'patch' && $json[$pos] === '{') {
                $pos = $this->parseObject($json, $pos, $len, $ctx, $buffer, $onAddedChunk, $maxAddedRows, $chunkRows);
            } elseif ($key === 'added' && $json[$pos] === '[') {
                $pos = $this->parseAdded($json, $pos, $len, $ctx, $buffer, $onAddedChunk, $maxAddedRows, $chunkRows);
            } else {
                $valueEnd = $this->valueEnd($json, $pos, $len);
                $value = json_decode(substr($json, $pos, $valueEnd - $pos), true);

                switch ($key) {
                    case 'version':
                        $ctx['version'] = is_numeric($value) ? (int) $value : 1;
                        break;
                    case 'baseRows':
                        $ctx['baseRows'] = is_numeric($value) ? (int) $value : 0;
                        break;
                    case 'publishedAt':
                        $ctx['publishedAt'] = is_string($value) ? $value : '';
                        break;
                    case 'edits':
                        $ctx['edits'] = is_array($value) ? $value : [];
                        break;
                    case 'deleted':
                        $ctx['deleted'] = is_array($value) ? $value : [];
                        break;
                }

                $pos = $valueEnd;
            }

            $pos = $this->skipWhitespace($json, $pos, $len);

            if ($pos >= $len) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            if ($json[$pos] === ',') {
                $pos++;

                continue;
            }

            if ($json[$pos] === '}') {
                return $pos + 1;
            }

            throw new InvalidArgumentException('Invalid working copy payload.');
        }
    }

    /**
     * @param  array<string, mixed>  $ctx
     * @param  array<int, array<int, string>>  $buffer
     * @param  callable(array<int, array<int, string>>): void  $onAddedChunk
     */
    private function parseAdded(
        string $json,
        int $pos,
        int $len,
        array &$ctx,
        array &$buffer,
        callable $onAddedChunk,
        int $maxAddedRows,
        int $chunkRows,
    ): int {
        // $json[$pos] === '['
        $pos++;
        $pos = $this->skipWhitespace($json, $pos, $len);

        if ($pos < $len && $json[$pos] === ']') {
            return $pos + 1;
        }

        while (true) {
            $pos = $this->skipWhitespace($json, $pos, $len);

            if ($pos >= $len) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            if ($json[$pos] === '[' && preg_match(self::ROW_PATTERN, $json, $match, 0, $pos) === 1) {
                $rowText = $match[0];
                $rowEnd = $pos + strlen($rowText);
            } else {
                $rowEnd = $this->valueEnd($json, $pos, $len);
                $rowText = substr($json, $pos, $rowEnd - $pos);
            }

            $row = json_decode($rowText, true);
            $values = $this->patches->normalizeAddedRow($row);

            if ($values !== null) {
                $buffer[] = $values;
                $ctx['added']++;

                if ($maxAddedRows > 0 && $ctx['added'] > $maxAddedRows) {
                    throw new InvalidArgumentException('Too many added rows in the working copy (max '.$maxAddedRows.').');
                }

                if (count($buffer) >= $chunkRows) {
                    $this->flush($buffer, $onAddedChunk);
                }
            }

            $pos = $this->skipWhitespace($json, $rowEnd, $len);

            if ($pos >= $len) {
                throw new InvalidArgumentException('Invalid working copy payload.');
            }

            if ($json[$pos] === ',') {
                $pos++;

                continue;
            }

            if ($json[$pos] === ']') {
                return $pos + 1;
            }

            throw new InvalidArgumentException('Invalid working copy payload.');
        }
    }

    /**
     * @param  array<int, array<int, string>>  $buffer
     * @param  callable(array<int, array<int, string>>): void  $onAddedChunk
     */
    private function flush(array &$buffer, callable $onAddedChunk): void
    {
        if ($buffer === []) {
            return;
        }

        $rows = $buffer;
        $buffer = [];
        $onAddedChunk($rows);
    }

    private function skipWhitespace(string $s, int $pos, int $len): int
    {
        while ($pos < $len) {
            $ch = $s[$pos];

            if ($ch !== ' ' && $ch !== "\n" && $ch !== "\r" && $ch !== "\t") {
                break;
            }

            $pos++;
        }

        return $pos;
    }

    /**
     * Find the offset right after the JSON value starting at $pos.
     */
    private function valueEnd(string $s, int $pos, int $len): int
    {
        $ch = $s[$pos];

        if ($ch === '"') {
            return $this->stringEnd($s, $pos, $len);
        }

        if ($ch === '{' || $ch === '[') {
            $depth = 0;
            $i = $pos;

            while ($i < $len) {
                $c = $s[$i];

                if ($c === '"') {
                    $i = $this->stringEnd($s, $i, $len);

                    continue;
                }

                if ($c === '{' || $c === '[') {
                    $depth++;
                    $i++;

                    continue;
                }

                if ($c === '}' || $c === ']') {
                    $depth--;
                    $i++;

                    if ($depth === 0) {
                        return $i;
                    }

                    continue;
                }

                $i++;
            }

            throw new InvalidArgumentException('Invalid working copy payload.');
        }

        $i = $pos;

        while ($i < $len) {
            $c = $s[$i];

            if ($c === ',' || $c === '}' || $c === ']' || $c === ' ' || $c === "\n" || $c === "\r" || $c === "\t") {
                break;
            }

            $i++;
        }

        return $i;
    }

    /**
     * Find the offset right after the JSON string starting at $pos (on the opening quote).
     */
    private function stringEnd(string $s, int $pos, int $len): int
    {
        $i = $pos + 1;

        while ($i < $len) {
            $i += strcspn($s, "\"\\", $i);

            if ($i >= $len) {
                break;
            }

            if ($s[$i] === '\\') {
                $i += 2;

                continue;
            }

            return $i + 1;
        }

        throw new InvalidArgumentException('Invalid working copy payload.');
    }
}

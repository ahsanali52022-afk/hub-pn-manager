<?php

namespace App\Services\HubPn;

use InvalidArgumentException;

/**
 * Normalises, merges and summarises sheet change patches.
 *
 * A patch is: { version, baseRows, added: string[][], edits: { "<baseRow>": { "<col>": value } }, deleted: number[] }
 * The shared published overlay additionally carries `publishedAt`.
 */
final class PatchService
{
    /**
     * @param  array<string, mixed>|null  $raw
     * @return array{version: int, publishedAt: string, baseRows: int, added: array<int, array<int, string>>, edits: array<string, array<string, string>>, deleted: array<int, int>}
     */
    public function normalize(mixed $raw, int $maxAddedRows = 0): array
    {
        if (! is_array($raw)) {
            $raw = [];
        }

        $editsIn = is_array($raw['edits'] ?? null) ? $raw['edits'] : [];
        $deletedSet = [];

        if (is_array($raw['deleted'] ?? null)) {
            foreach ($raw['deleted'] as $value) {
                if (! is_numeric($value)) {
                    continue;
                }

                $number = (int) $value;

                if ($number >= 0 && (string) $number === (string) $value) {
                    $deletedSet[$number] = true;
                }
            }
        }

        $edits = [];

        foreach ($editsIn as $rowKey => $cells) {
            $rowKey = (string) $rowKey;

            if (! ctype_digit($rowKey) || ! is_array($cells)) {
                continue;
            }

            $rowIndex = (int) $rowKey;

            if (isset($deletedSet[$rowIndex])) {
                continue;
            }

            $out = [];

            foreach ($cells as $colKey => $value) {
                $colKey = (string) $colKey;

                if (! ctype_digit($colKey)) {
                    continue;
                }

                $out[$colKey] = $value === null ? '' : (string) $value;
            }

            if ($out !== []) {
                $edits[$rowKey] = $out;
            }
        }

        $added = [];

        if (is_array($raw['added'] ?? null)) {
            foreach ($raw['added'] as $row) {
                $values = $this->normalizeAddedRow($row);

                if ($values === null) {
                    continue;
                }

                $added[] = $values;

                if ($maxAddedRows > 0 && count($added) > $maxAddedRows) {
                    throw new InvalidArgumentException('Too many added rows in the working copy (max '.$maxAddedRows.').');
                }
            }
        }

        $deleted = array_keys($deletedSet);
        sort($deleted, SORT_NUMERIC);

        return [
            'version' => (int) ($raw['version'] ?? 1) ?: 1,
            'publishedAt' => is_string($raw['publishedAt'] ?? null) ? $raw['publishedAt'] : '',
            'baseRows' => (int) ($raw['baseRows'] ?? 0),
            'added' => $added,
            'edits' => $edits,
            'deleted' => $deleted,
        ];
    }

    /**
     * Normalise one added row: it must be a JSON list; values become strings.
     *
     * @return array<int, string>|null
     */
    public function normalizeAddedRow(mixed $row): ?array
    {
        if (! is_array($row) || ! array_is_list($row)) {
            return null;
        }

        $values = [];

        foreach ($row as $value) {
            $values[] = $value === null ? '' : (is_scalar($value) ? (string) $value : '');
        }

        return $values;
    }

    /**
     * Normalise only the metadata part of a patch. Added rows are stored in
     * chunked tables (see PatchChunks) and are not part of the returned array.
     *
     * @return array{version: int, publishedAt: string, baseRows: int, added: array<int, array<int, string>>, edits: array<string, array<string, string>>, deleted: array<int, int>}
     */
    public function normalizeMeta(mixed $raw): array
    {
        if (is_array($raw)) {
            $raw['added'] = [];
        } else {
            $raw = [];
        }

        return $this->normalize($raw);
    }

    /**
     * @param  array<string, mixed>  $patch
     */
    public function isEmpty(array $patch): bool
    {
        return ($patch['publishedAt'] ?? '') === ''
            && ($patch['added'] ?? []) === []
            && ($patch['deleted'] ?? []) === []
            && ($patch['edits'] ?? []) === [];
    }

    /**
     * Merge the remote (published) overlay with a member's local patch:
     * - local cell edits override remote cells
     * - deleted base refs are unioned + sorted
     * - remote added rows come first, then local added rows
     * - edits for deleted refs are pruned
     *
     * @param  array<string, mixed>|null  $remoteRaw
     * @param  array<string, mixed>  $localRaw
     * @return array{version: int, publishedAt: string, baseRows: int, added: array<int, array<int, string>>, edits: array<string, array<string, string>>, deleted: array<int, int>}
     */
    public function merge(?array $remoteRaw, array $localRaw, ?int $expectedBaseRows = null): array
    {
        $local = $this->normalize($localRaw);
        $remote = $remoteRaw === null ? null : $this->normalize($remoteRaw);

        $merged = $this->mergeMeta($remote, $local, $expectedBaseRows, ($remote['added'] ?? []) !== []);

        $added = [];

        if ($remote !== null) {
            foreach ($remote['added'] as $row) {
                $added[] = $row;
            }
        }

        foreach ($local['added'] as $row) {
            $added[] = $row;
        }

        $merged['added'] = $added;

        return $merged;
    }

    /**
     * Merge only the metadata parts of the remote and local patches (edits and
     * deleted base rows). Added rows are appended separately in chunked storage,
     * so the caller passes whether the remote overlay already has added rows
     * (needed for the baseRows compatibility check).
     *
     * @param  array<string, mixed>|null  $remoteRaw
     * @param  array<string, mixed>  $localRaw
     * @return array{version: int, publishedAt: string, baseRows: int, added: array<int, array<int, string>>, edits: array<string, array<string, string>>, deleted: array<int, int>}
     */
    public function mergeMeta(?array $remoteRaw, array $localRaw, ?int $expectedBaseRows = null, bool $remoteHasAdded = false): array
    {
        $local = $this->normalizeMeta($localRaw);
        $remote = $remoteRaw === null ? null : $this->normalizeMeta($remoteRaw);

        if ($expectedBaseRows !== null) {
            if ($local['baseRows'] === 0) {
                $local['baseRows'] = $expectedBaseRows;
            }

            if ($local['baseRows'] !== $expectedBaseRows) {
                throw new InvalidArgumentException(
                    'The working copy baseRows ('.$local['baseRows'].') does not match this dataset ('.$expectedBaseRows.').'
                );
            }
        }

        $remoteEmpty = $remote === null || (
            ($remote['publishedAt'] ?? '') === ''
            && ! $remoteHasAdded
            && ($remote['deleted'] ?? []) === []
            && ($remote['edits'] ?? []) === []
        );

        if ($remote !== null && $remote['baseRows'] > 0 && $local['baseRows'] > 0
            && $remote['baseRows'] !== $local['baseRows'] && ! $remoteEmpty) {
            throw new InvalidArgumentException(
                'Published overlay baseRows ('.$remote['baseRows'].') does not match the working copy ('.$local['baseRows'].').'
            );
        }

        $edits = [];
        $deletedSet = [];

        if ($remote !== null) {
            $edits = $remote['edits'];

            foreach ($remote['deleted'] as $ref) {
                $deletedSet[$ref] = true;
            }
        }

        foreach ($local['edits'] as $rowKey => $cells) {
            $existing = $edits[$rowKey] ?? [];

            foreach ($cells as $colKey => $value) {
                $existing[$colKey] = $value;
            }

            $edits[$rowKey] = $existing;
        }

        foreach ($local['deleted'] as $ref) {
            $deletedSet[$ref] = true;
        }

        foreach (array_keys($deletedSet) as $ref) {
            unset($edits[(string) $ref]);
        }

        $deleted = array_keys($deletedSet);
        sort($deleted, SORT_NUMERIC);

        return [
            'version' => 1,
            'publishedAt' => now()->toIso8601String(),
            'baseRows' => $local['baseRows'] ?: ($remote['baseRows'] ?? 0),
            'added' => [],
            'edits' => $edits === [] ? [] : $edits,
            'deleted' => $deleted,
        ];
    }

    /**
     * Lightweight summary of a patch (used for the change badges).
     *
     * @param  array<string, mixed>  $patch
     * @return array{added: int, edited: int, deleted: int}
     */
    public function counts(array $patch): array
    {
        $deleted = is_array($patch['deleted'] ?? null) ? count($patch['deleted']) : 0;
        $edited = is_array($patch['edits'] ?? null) ? count($patch['edits']) : 0;

        return [
            'added' => is_array($patch['added'] ?? null) ? count($patch['added']) : 0,
            'edited' => $edited,
            'deleted' => $deleted,
        ];
    }
}

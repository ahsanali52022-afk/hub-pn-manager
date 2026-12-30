<?php

namespace App\Services\HubPn;

use Generator;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Chunked storage for the large `added` row lists of working copies and the
 * published overlay. Keeping added rows out of the patch JSON keeps every
 * endpoint's memory use bounded, no matter how many rows a member imports.
 */
final class PatchChunks
{
    private const STREAM_BATCH = 25;

    /** Keep multi-row inserts well below MySQL's default max_allowed_packet. */
    private const INSERT_BATCH_BYTES = 4 * 1024 * 1024;

    public function stateAddedCount(int $stateId): int
    {
        return (int) DB::table('hub_pn_state_chunks')->where('state_id', $stateId)->sum('row_count');
    }

    public function publishedAddedCount(): int
    {
        return (int) DB::table('hub_pn_published_chunks')->sum('row_count');
    }

    public function deleteStateChunks(int $stateId): void
    {
        DB::table('hub_pn_state_chunks')->where('state_id', $stateId)->delete();
    }

    /**
     * Insert one chunk of normalised rows for a working copy.
     *
     * @param  array<int, array<int, string>>  $rows
     */
    public function insertStateChunk(int $stateId, int $seq, array $rows): void
    {
        DB::table('hub_pn_state_chunks')->insert([
            'state_id' => $stateId,
            'seq' => $seq,
            'row_count' => count($rows),
            'rows_json' => $this->encodeRows($rows),
        ]);
    }

    /**
     * Append every added row of a working copy to the published overlay
     * (after the rows that are already published).
     *
     * @return int number of added rows copied
     */
    public function copyStateChunksToPublished(int $stateId): int
    {
        $copied = 0;
        $lastId = 0;

        while (true) {
            $chunks = DB::table('hub_pn_state_chunks')
                ->select('id', 'row_count', 'rows_json')
                ->where('state_id', $stateId)
                ->where('id', '>', $lastId)
                ->orderBy('id')
                ->limit(self::STREAM_BATCH)
                ->get();

            if ($chunks->isEmpty()) {
                return $copied;
            }

            $insert = [];
            $insertBytes = 0;

            foreach ($chunks as $chunk) {
                $lastId = (int) $chunk->id;
                $bytes = strlen((string) $chunk->rows_json);

                if ($insert !== [] && $insertBytes + $bytes > self::INSERT_BATCH_BYTES) {
                    DB::table('hub_pn_published_chunks')->insert($insert);
                    $insert = [];
                    $insertBytes = 0;
                }

                $insert[] = [
                    'row_count' => (int) $chunk->row_count,
                    'rows_json' => $chunk->rows_json,
                ];
                $insertBytes += $bytes;
                $copied += (int) $chunk->row_count;
            }

            if ($insert !== []) {
                DB::table('hub_pn_published_chunks')->insert($insert);
            }
        }
    }

    /**
     * @return Generator<int, string> rows_json chunks in display order
     */
    public function stateChunkRows(int $stateId): Generator
    {
        return $this->chunkRows('hub_pn_state_chunks', $stateId);
    }

    /**
     * @return Generator<int, string> rows_json chunks in display order
     */
    public function publishedChunkRows(): Generator
    {
        return $this->chunkRows('hub_pn_published_chunks');
    }

    /**
     * Echo a patch as JSON without ever holding all added rows in memory.
     *
     * @param  array<string, mixed>  $meta  normalised metadata (added rows are ignored)
     * @param  iterable<int, string>  $rowChunks  each item is a JSON array of rows
     */
    public function streamPatchJson(array $meta, iterable $rowChunks): void
    {
        $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE;

        $head = json_encode([
            'version' => (int) ($meta['version'] ?? 1) ?: 1,
            'publishedAt' => (string) ($meta['publishedAt'] ?? ''),
            'baseRows' => (int) ($meta['baseRows'] ?? 0),
        ], $flags);

        if ($head === false) {
            throw new RuntimeException('Could not encode the patch metadata.');
        }

        echo substr($head, 0, -1).',"added":[';

        $first = true;

        foreach ($rowChunks as $rowsJson) {
            // Each stored chunk is a JSON array like [[...],[...]]; splice its rows in.
            $inner = substr((string) $rowsJson, 1, -1);

            if ($inner === '' || $inner === false) {
                continue;
            }

            echo ($first ? '' : ',').$inner;
            $first = false;
        }

        $edits = json_encode($meta['edits'] ?? [], $flags);
        $deleted = json_encode(array_values($meta['deleted'] ?? []), $flags);

        echo '],"edits":'.($edits === false ? '[]' : $edits)
            .',"deleted":'.($deleted === false ? '[]' : $deleted).'}';
    }

    /**
     * @return Generator<int, string>
     */
    private function chunkRows(string $table, ?int $stateId = null): Generator
    {
        $lastId = 0;

        while (true) {
            $query = DB::table($table)
                ->select('id', 'rows_json')
                ->where('id', '>', $lastId)
                ->orderBy('id')
                ->limit(self::STREAM_BATCH);

            if ($stateId !== null) {
                $query->where('state_id', $stateId);
            }

            $chunks = $query->get();

            if ($chunks->isEmpty()) {
                return;
            }

            foreach ($chunks as $chunk) {
                $lastId = (int) $chunk->id;

                yield (string) $chunk->rows_json;
            }
        }
    }

    /**
     * @param  array<int, array<int, string>>  $rows
     */
    private function encodeRows(array $rows): string
    {
        $json = json_encode($rows, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);

        if ($json === false) {
            throw new RuntimeException('Could not encode added rows.');
        }

        return $json;
    }
}

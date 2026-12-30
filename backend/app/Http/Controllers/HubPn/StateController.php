<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Models\HubPnPublished;
use App\Models\HubPnState;
use App\Services\HubPn\DatasetService;
use App\Services\HubPn\PatchChunks;
use App\Services\HubPn\PatchService;
use App\Services\HubPn\PatchStream;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Personal (unpublished) working copy of the sheet for the signed-in member.
 */
class StateController extends Controller
{
    public function __construct(
        private readonly PatchService $patches,
        private readonly PatchStream $stream,
        private readonly PatchChunks $chunks,
        private readonly DatasetService $dataset,
    ) {
    }

    public function show(Request $request): JsonResponse|StreamedResponse
    {
        $state = HubPnState::query()->where('user_id', $request->user()->getKey())->first();
        $baseRows = $this->baseRows();
        $publishedAt = HubPnPublished::query()->find(1)?->published_at?->toIso8601String();

        if (! $state) {
            return response()->json([
                'state' => null,
                'base_rows' => $baseRows,
                'published_at' => $publishedAt,
            ]);
        }

        $stateId = (int) $state->getKey();
        $meta = $this->patches->normalizeMeta($state->patch);
        $added = $this->chunks->stateAddedCount($stateId);
        $counts = [
            'added' => $added,
            'edited' => count($meta['edits']),
            'deleted' => count($meta['deleted']),
        ];
        $updatedAt = $state->updated_at?->toIso8601String();
        $chunks = $this->chunks;

        // Stream the response: a working copy with tens of thousands of added
        // rows is tens of MB and must never be built as one PHP array.
        return response()->stream(function () use ($chunks, $stateId, $meta, $counts, $updatedAt, $baseRows, $publishedAt): void {
            echo '{"state":{"patch":';
            $chunks->streamPatchJson($meta, $chunks->stateChunkRows($stateId));
            echo ',"counts":'.json_encode($counts)
                .',"updated_at":'.json_encode($updatedAt).'}'
                .',"base_rows":'.$baseRows
                .',"published_at":'.json_encode($publishedAt).'}';
        }, 200, ['Content-Type' => 'application/json']);
    }

    public function update(Request $request): JsonResponse
    {
        $rawBody = (string) $request->getContent();

        if (strlen($rawBody) > (int) config('hubpn.max_state_bytes', 64 * 1024 * 1024)) {
            return response()->json([
                'message' => 'The working copy is too large to save.',
            ], 413);
        }

        $this->ensureMemoryForUpload(strlen($rawBody));

        $baseRows = $this->baseRows();
        $userId = (int) $request->user()->getKey();

        try {
            $result = DB::transaction(function () use ($rawBody, $baseRows, $userId): array {
                $state = HubPnState::query()->where('user_id', $userId)->lockForUpdate()->first();

                if (! $state) {
                    $state = new HubPnState(['user_id' => $userId]);
                }

                // Save the state row first so its id can own the added-row chunks.
                $state->patch = $this->patches->normalize([]);
                $state->save();

                $stateId = (int) $state->getKey();
                $this->chunks->deleteStateChunks($stateId);

                $seq = 0;
                $parsed = $this->stream->parse(
                    $rawBody,
                    function (array $rows) use ($stateId, &$seq): void {
                        $this->chunks->insertStateChunk($stateId, $seq++, $rows);
                    },
                    (int) config('hubpn.max_added_rows', 200000),
                );

                // Accept either the bare patch or { patch: {...} }; the parser
                // already unwraps `patch`. baseRows always follows this dataset.
                $patch = $this->patches->normalizeMeta([
                    'version' => $parsed['version'],
                    'publishedAt' => '',
                    'baseRows' => $baseRows,
                    'edits' => $parsed['edits'],
                    'deleted' => $parsed['deleted'],
                ]);

                if ($baseRows > 0) {
                    $patch['deleted'] = array_values(array_filter(
                        $patch['deleted'],
                        fn (int $ref): bool => $ref >= 0 && $ref < $baseRows,
                    ));

                    $patch['edits'] = array_filter(
                        $patch['edits'],
                        fn (string $key): bool => ctype_digit($key) && (int) $key < $baseRows,
                        ARRAY_FILTER_USE_KEY,
                    );
                }

                $state->patch = $patch;
                $state->save();

                return [
                    'state' => $state,
                    'counts' => [
                        'added' => $parsed['added'],
                        'edited' => count($patch['edits']),
                        'deleted' => count($patch['deleted']),
                    ],
                ];
            });
        } catch (InvalidArgumentException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }

        return response()->json([
            'message' => 'Working copy saved.',
            'counts' => $result['counts'],
            'updated_at' => $result['state']->updated_at?->toIso8601String(),
        ]);
    }

    public function destroy(Request $request): JsonResponse
    {
        $state = HubPnState::query()->where('user_id', $request->user()->getKey())->first();

        if ($state) {
            $this->chunks->deleteStateChunks((int) $state->getKey());
            $state->delete();
        }

        return response()->json(['message' => 'Working copy cleared.']);
    }

    private function baseRows(): int
    {
        try {
            return (int) ($this->dataset->info()['nrows'] ?? 0);
        } catch (\Throwable) {
            return 0;
        }
    }

    /**
     * The raw body is already held in memory while it is stream-parsed; give
     * default 128M PHP-FPM pools enough headroom for a valid large upload.
     */
    private function ensureMemoryForUpload(int $bytes): void
    {
        $current = $this->iniBytes((string) ini_get('memory_limit'));

        if ($current <= 0) {
            return;
        }

        $needed = 64 * 1024 * 1024 + $bytes * 2;

        if ($current < $needed) {
            @ini_set('memory_limit', (string) $needed);
        }
    }

    private function iniBytes(string $value): int
    {
        $value = trim($value);

        if ($value === '' || $value === '-1') {
            return -1;
        }

        $unit = strtolower($value[strlen($value) - 1]);
        $number = (int) $value;

        return match ($unit) {
            'g' => $number * 1024 * 1024 * 1024,
            'm' => $number * 1024 * 1024,
            'k' => $number * 1024,
            default => $number,
        };
    }
}

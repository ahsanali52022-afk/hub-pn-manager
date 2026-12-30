<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Models\HubPnPublished;
use App\Models\HubPnPublish;
use App\Models\HubPnState;
use App\Services\HubPn\DatasetService;
use App\Services\HubPn\PatchChunks;
use App\Services\HubPn\PatchService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Shared published overlay: everyone reads it; any signed-in member can
 * publish their personal working copy into it.
 */
class PublishedController extends Controller
{
    public function __construct(
        private readonly PatchService $patches,
        private readonly PatchChunks $chunks,
        private readonly DatasetService $dataset,
    ) {
    }

    public function show(): StreamedResponse
    {
        $baseRows = $this->baseRows();
        $row = HubPnPublished::query()->find(1);
        $meta = $row ? $this->patches->normalizeMeta($row->patch) : $this->patches->normalize([]);

        $meta['baseRows'] = $meta['baseRows'] ?: $baseRows;
        $meta['publishedAt'] = $row?->published_at?->toIso8601String()
            ?? ($meta['publishedAt'] ?: '');

        $chunks = $this->chunks;

        // Stream the overlay: added rows live in chunk tables and may be tens of MB.
        return response()->stream(function () use ($chunks, $meta): void {
            $chunks->streamPatchJson($meta, $chunks->publishedChunkRows());
        }, 200, ['Content-Type' => 'application/json']);
    }

    public function publish(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'message' => ['nullable', 'string', 'max:255'],
        ]);

        $user = $request->user();
        $baseRows = $this->baseRows();

        try {
            $result = DB::transaction(function () use ($user, $baseRows, $validated): array {
                $state = HubPnState::query()->where('user_id', $user->getKey())->lockForUpdate()->first();

                if (! $state) {
                    throw new InvalidArgumentException('There are no local changes to publish.');
                }

                $stateId = (int) $state->getKey();
                $local = $this->patches->normalizeMeta($state->patch);
                $counts = [
                    'added' => $this->chunks->stateAddedCount($stateId),
                    'edited' => count($local['edits']),
                    'deleted' => count($local['deleted']),
                ];

                if ($counts['added'] + $counts['edited'] + $counts['deleted'] === 0) {
                    throw new InvalidArgumentException('There are no local changes to publish.');
                }

                $current = HubPnPublished::query()->lockForUpdate()->find(1);
                $remote = $current ? $this->patches->normalizeMeta($current->patch) : null;
                $remoteAdded = $current ? $this->chunks->publishedAddedCount() : 0;

                $now = now();
                $merged = $this->patches->mergeMeta($remote, $local, $baseRows > 0 ? $baseRows : null, $remoteAdded > 0);
                $merged['publishedAt'] = $now->toIso8601String();

                HubPnPublished::query()->updateOrCreate(
                    ['id' => 1],
                    [
                        'patch' => $merged,
                        'published_at' => $now,
                        'published_by' => $user->getKey(),
                    ],
                );

                // Existing published rows stay first; the member's rows are appended.
                $this->chunks->copyStateChunksToPublished($stateId);

                HubPnPublish::query()->create([
                    'user_id' => $user->getKey(),
                    'message' => $validated['message'] ?? null,
                    'counts' => $counts,
                    'created_at' => now(),
                ]);

                // The member's personal working copy is now part of the shared overlay.
                $this->chunks->deleteStateChunks($stateId);
                $state->delete();

                return [
                    'counts' => $counts,
                    'published_at' => $now->toIso8601String(),
                ];
            });
        } catch (InvalidArgumentException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }

        // The merged overlay (including every added row) can be tens of MB;
        // clients read it from GET /hub-pn/published instead of this response.
        return response()->json([
            'message' => 'Published to the shared sheet.',
            'published_at' => $result['published_at'],
            'counts' => $result['counts'],
        ]);
    }

    private function baseRows(): int
    {
        try {
            return (int) ($this->dataset->info()['nrows'] ?? 0);
        } catch (\Throwable) {
            return 0;
        }
    }
}

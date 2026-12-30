<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Models\HubPnPublished;
use App\Models\HubPnPublish;
use App\Models\HubPnState;
use App\Services\HubPn\DatasetService;
use App\Services\HubPn\PatchService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

/**
 * Shared published overlay: everyone reads it; any signed-in member can
 * publish their personal working copy into it.
 */
class PublishedController extends Controller
{
    public function __construct(
        private readonly PatchService $patches,
        private readonly DatasetService $dataset,
    ) {
    }

    public function show(): JsonResponse
    {
        return response()->json($this->publishedPatch());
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

                $local = $this->patches->normalize($state->patch, (int) config('hubpn.max_added_rows', 200000));
                $counts = $this->patches->counts($local);

                if ($counts['added'] + $counts['edited'] + $counts['deleted'] === 0) {
                    throw new InvalidArgumentException('There are no local changes to publish.');
                }

                $current = HubPnPublished::query()->lockForUpdate()->find(1);
                $remote = $current ? $this->patches->normalize($current->patch) : null;

                $merged = $this->patches->merge($remote, $local, $baseRows > 0 ? $baseRows : null);
                $merged['publishedAt'] = now()->toIso8601String();

                HubPnPublished::query()->updateOrCreate(
                    ['id' => 1],
                    [
                        'patch' => $merged,
                        'published_at' => now(),
                        'published_by' => $user->getKey(),
                    ],
                );

                HubPnPublish::query()->create([
                    'user_id' => $user->getKey(),
                    'message' => $validated['message'] ?? null,
                    'counts' => $counts,
                    'created_at' => now(),
                ]);

                // The member's personal working copy is now part of the shared overlay.
                $state->delete();

                return [
                    'patch' => $merged,
                    'counts' => $counts,
                    'published_at' => $merged['publishedAt'],
                ];
            });
        } catch (InvalidArgumentException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }

        return response()->json([
            'message' => 'Published to the shared sheet.',
            'published_at' => $result['published_at'],
            'counts' => $result['counts'],
            'patch' => $result['patch'],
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

    /**
     * @return array<string, mixed>
     */
    private function publishedPatch(): array
    {
        $baseRows = $this->baseRows();
        $row = HubPnPublished::query()->find(1);
        $patch = $row ? $this->patches->normalize($row->patch) : $this->patches->normalize([]);

        $patch['baseRows'] = $patch['baseRows'] ?: $baseRows;
        $patch['publishedAt'] = $row?->published_at?->toIso8601String()
            ?? ($patch['publishedAt'] ?: '');

        return $patch;
    }
}

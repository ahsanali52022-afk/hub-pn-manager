<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Models\HubPnPublished;
use App\Models\HubPnState;
use App\Services\HubPn\DatasetService;
use App\Services\HubPn\PatchService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use InvalidArgumentException;

/**
 * Personal (unpublished) working copy of the sheet for the signed-in member.
 */
class StateController extends Controller
{
    public function __construct(
        private readonly PatchService $patches,
        private readonly DatasetService $dataset,
    ) {
    }

    public function show(Request $request): JsonResponse
    {
        $state = HubPnState::query()->where('user_id', $request->user()->getKey())->first();
        $baseRows = $this->baseRows();

        return response()->json([
            'state' => $state ? [
                'patch' => $this->patches->normalize($state->patch),
                'counts' => $this->patches->counts($state->patch),
                'updated_at' => $state->updated_at?->toIso8601String(),
            ] : null,
            'base_rows' => $baseRows,
            'published_at' => HubPnPublished::query()->find(1)?->published_at?->toIso8601String(),
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $rawBody = (string) $request->getContent();

        if (strlen($rawBody) > (int) config('hubpn.max_state_bytes', 32 * 1024 * 1024)) {
            return response()->json([
                'message' => 'The working copy is too large to save.',
            ], 413);
        }

        $payload = json_decode($rawBody, true);

        if (! is_array($payload)) {
            return response()->json(['message' => 'Invalid working copy payload.'], 422);
        }

        // Accept either the bare patch or { patch: {...} }.
        if (isset($payload['patch']) && is_array($payload['patch'])) {
            $payload = $payload['patch'];
        }

        $baseRows = $this->baseRows();

        try {
            $patch = $this->patches->normalize($payload, (int) config('hubpn.max_added_rows', 200000));
        } catch (InvalidArgumentException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }

        $patch['baseRows'] = $baseRows;
        $patch['publishedAt'] = '';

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

        $state = HubPnState::query()->updateOrCreate(
            ['user_id' => $request->user()->getKey()],
            ['patch' => $patch],
        );

        return response()->json([
            'message' => 'Working copy saved.',
            'counts' => $this->patches->counts($patch),
            'updated_at' => $state->updated_at?->toIso8601String(),
        ]);
    }

    public function destroy(Request $request): JsonResponse
    {
        HubPnState::query()->where('user_id', $request->user()->getKey())->delete();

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
}

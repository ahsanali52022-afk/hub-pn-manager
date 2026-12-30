<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Services\HubPn\LeopardsPortal;
use App\Services\HubPn\SettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Throwable;

/**
 * Leopards ERP portal credentials (username + password) — administrators only.
 */
class SettingsController extends Controller
{
    public function show(SettingsService $settings): JsonResponse
    {
        return response()->json($settings->publicSettings());
    }

    public function update(Request $request, SettingsService $settings): JsonResponse
    {
        $validated = $request->validate([
            'portal_url' => ['required', 'url', 'max:255'],
            'portal_username' => ['required', 'string', 'max:255'],
            'portal_password' => ['nullable', 'string', 'max:255'],
        ]);

        $settings->update($validated);

        return response()->json([
            'message' => 'Settings saved.',
            'settings' => $settings->publicSettings(),
        ]);
    }

    public function testConnection(SettingsService $settings): JsonResponse
    {
        try {
            app(LeopardsPortal::class)->login();

            return response()->json([
                'message' => 'Connected to the Leopards portal successfully.',
            ]);
        } catch (Throwable $exception) {
            return response()->json([
                'message' => $exception->getMessage(),
            ], 422);
        }
    }
}

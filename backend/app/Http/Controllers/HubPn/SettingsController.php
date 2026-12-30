<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Services\HubPn\EcomPortal;
use App\Services\HubPn\LeopardsPortal;
use App\Services\HubPn\SettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Throwable;

/**
 * Leopards ERP and ECOM portal credentials — administrators only.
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
            'portal_url' => ['sometimes', 'required', 'url', 'max:255'],
            'portal_username' => ['sometimes', 'required', 'string', 'max:255'],
            'portal_password' => ['sometimes', 'nullable', 'string', 'max:255'],
            'ecom_url' => ['sometimes', 'nullable', 'url', 'max:255'],
            'ecom_username' => ['sometimes', 'nullable', 'string', 'max:255'],
            'ecom_password' => ['sometimes', 'nullable', 'string', 'max:255'],
            'lfs_username' => ['sometimes', 'nullable', 'string', 'max:255'],
            'lfs_password' => ['sometimes', 'nullable', 'string', 'max:255'],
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

    public function testEcomConnection(SettingsService $settings): JsonResponse
    {
        try {
            app(EcomPortal::class)->login();

            return response()->json([
                'message' => 'Connected to the Leopards ECOM portal successfully.',
            ]);
        } catch (Throwable $exception) {
            return response()->json([
                'message' => $exception->getMessage(),
            ], 422);
        }
    }

    public function testLfsConnection(SettingsService $settings): JsonResponse
    {
        try {
            $lfs = $settings->lfsConfig();

            if (blank($lfs['username']) || blank($lfs['password'])) {
                throw new \RuntimeException('LFS portal credentials are not configured. Add the LFS username and password on the Settings page.');
            }

            app(LeopardsPortal::class)
                ->withCredentials((string) $lfs['username'], (string) $lfs['password'])
                ->login();

            return response()->json([
                'message' => 'Connected to the Leopards portal with the LFS login successfully.',
            ]);
        } catch (Throwable $exception) {
            return response()->json([
                'message' => $exception->getMessage(),
            ], 422);
        }
    }
}

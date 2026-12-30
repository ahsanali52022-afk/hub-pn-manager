<?php

use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\HubPn\DatasetController;
use App\Http\Controllers\HubPn\IpSummaryController;
use App\Http\Controllers\HubPn\PublishedController;
use App\Http\Controllers\HubPn\SettingsController;
use App\Http\Controllers\HubPn\StateController;
use Illuminate\Support\Facades\Route;

Route::post('auth/login', [AuthController::class, 'login'])->middleware('throttle:20,1');

Route::middleware('auth:sanctum')->group(function (): void {
    Route::get('auth/me', [AuthController::class, 'me']);
    Route::post('auth/logout', [AuthController::class, 'logout']);
    Route::post('auth/password', [AuthController::class, 'changePassword']);

    Route::prefix('hub-pn')->group(function (): void {
        Route::get('meta', [DatasetController::class, 'meta']);
        Route::get('dataset', [DatasetController::class, 'dataset']);
        Route::get('sheets/{file}', [DatasetController::class, 'sheet'])->where('file', '[A-Za-z0-9][A-Za-z0-9._-]*');

        Route::get('published', [PublishedController::class, 'show']);
        Route::post('publish', [PublishedController::class, 'publish']);

        Route::get('state', [StateController::class, 'show']);
        Route::put('state', [StateController::class, 'update']);
        Route::delete('state', [StateController::class, 'destroy']);

        Route::get('ip-summary', [IpSummaryController::class, 'show']);
        Route::post('ip-summary/fetch', [IpSummaryController::class, 'fetch'])->middleware('throttle:10,1');

        Route::middleware('admin')->group(function (): void {
            Route::get('settings', [SettingsController::class, 'show']);
            Route::put('settings', [SettingsController::class, 'update']);
            Route::post('settings/test', [SettingsController::class, 'testConnection'])->middleware('throttle:10,1');
            Route::post('settings/test-ecom', [SettingsController::class, 'testEcomConnection'])->middleware('throttle:10,1');
            Route::post('settings/test-lfs', [SettingsController::class, 'testLfsConnection'])->middleware('throttle:10,1');
        });
    });
});

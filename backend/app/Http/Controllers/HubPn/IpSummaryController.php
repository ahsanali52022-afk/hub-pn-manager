<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Services\HubPn\EcomIpSummaryService;
use App\Services\HubPn\SettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Leopards ECOM Hub Pending -> IP Summary report (Multan / MUX zone) saved in
 * the database by a queued fetch.
 */
class IpSummaryController extends Controller
{
    public function __construct(
        private readonly EcomIpSummaryService $reports,
        private readonly SettingsService $settings,
    ) {
    }

    public function show(): JsonResponse
    {
        $report = $this->reports->report();

        return response()->json([
            'import' => $report['import'],
            'summary' => $report['summary'],
            'source_url' => 'https://ecomadmin.leopardscourier.com/hub_pending/ip_summary',
            'zone_label' => 'Multan (MUX)',
            'region' => EcomIpSummaryService::REGION,
            'zone' => EcomIpSummaryService::ZONE,
        ]);
    }

    public function fetch(Request $request): JsonResponse
    {
        $ecom = $this->settings->ecomConfig();

        if (blank($ecom['username'] ?? null) || blank($ecom['password'] ?? null)) {
            return response()->json([
                'message' => 'ECOM login is not configured. Add the Leopards ECOM username and password on the Settings page first.',
            ], 422);
        }

        $result = $this->reports->queueFetch($request->user()?->getKey());

        return response()->json([
            'message' => $result['started']
                ? 'Fresh Multan IP Summary report fetch started.'
                : 'A fresh report is already being fetched.',
            'import' => $result['import'],
        ], 202);
    }
}

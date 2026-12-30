<?php

namespace App\Jobs;

use App\Services\HubPn\EcomIpSummaryService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Downloads the ECOM IP Summary export for the Multan zone and saves it to
 * the database. Runs on the queue because the ECOM export can take minutes.
 */
class FetchHubPnIpSummary implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 1;

    public int $timeout = 1800;

    public function __construct(public readonly int $importId)
    {
    }

    public function handle(EcomIpSummaryService $service): void
    {
        $service->run($this->importId);
    }
}

<?php

namespace Tests\Feature;

use App\Jobs\FetchHubPnIpSummary;
use App\Models\HubPnIpSummaryImport;
use App\Models\User;
use App\Services\HubPn\EcomIpSummaryService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class HubPnIpSummaryTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Cache::flush();

        config([
            'leopards.ecom.base_url' => 'https://ecom.test',
            'leopards.ecom.api_url' => 'https://adminapi.leopardscourier.com',
            'leopards.ecom.username' => 'ecom-user',
            'leopards.ecom.password' => 'ecom-pass',
            'leopards.ecom.verify_tls' => false,
        ]);
    }

    private function fakeCsv(): string
    {
        return implode("\r\n", [
            'Status,CN_ID,COD_Amount,Current_Status,Final_Status,Current_City,Current_Zone,Current_Region,pickupdate,PickUpMonth,PickUpYear,Type',
            '"Hub Pending",MX0001,1500.50,NR,Hub Pending,"MULTAN, CANTT",MUX,CENTRAL,2026-12-01,12,2026,Forward Leg',
            '"Delivered",MX0002,0,HV,"Delivered But Payment Not Rec",MULTAN,MUX,CENTRAL,2026-12-02,12,2026,Forward Leg',
            '"In Transit",MX0003,"1,200.00",IT,In Transit - DP,LODHRAN,MUX,CENTRAL,2026-11-15,11,2026,Return Leg',
        ]);
    }

    public function test_fetch_button_queues_the_report_and_saves_the_export_rows(): void
    {
        Queue::fake();
        $user = User::factory()->create();
        Sanctum::actingAs($user);

        $this->postJson('/api/hub-pn/ip-summary/fetch')
            ->assertStatus(202)
            ->assertJsonPath('import.status', 'queued');

        $import = HubPnIpSummaryImport::query()->firstOrFail();
        Queue::assertPushed(FetchHubPnIpSummary::class, fn (FetchHubPnIpSummary $job): bool => $job->importId === $import->id);

        Http::fake([
            'https://ecom.test/api/login_api' => Http::response(['status' => 1, 'token' => 'ecom-token'], 200),
            'https://adminapi.leopardscourier.com/api/hub_pending/generate_hub_pending_reports_excel*' => Http::response($this->fakeCsv(), 200, ['Content-Type' => 'application/csv']),
        ]);

        (new FetchHubPnIpSummary($import->id))->handle(app(EcomIpSummaryService::class));

        $import->refresh();
        $this->assertSame('completed', $import->status);
        $this->assertSame(3, (int) $import->rows_count);
        $this->assertCount(12, $import->headers);
        $this->assertDatabaseCount('hub_pn_ip_summary_rows', 3);

        $row = DB::table('hub_pn_ip_summary_rows')->where('cn_id', 'MX0001')->first();
        $this->assertSame('Hub Pending', $row->final_status);
        $this->assertSame('MULTAN, CANTT', $row->current_city);
        $this->assertSame(1500.5, (float) $row->cod_amount);
        $this->assertSame('MUX', $row->current_zone);

        Http::assertSent(function ($request): bool {
            return str_starts_with($request->url(), 'https://adminapi.leopardscourier.com/api/hub_pending/generate_hub_pending_reports_excel?')
                && $request->hasHeader('Authorization', 'Bearer ecom-token')
                && $request['region'] === 'CENTRAL'
                && $request['zone'] === 'MUX'
                && $request['month'] === (string) now()->year;
        });

        $report = $this->getJson('/api/hub-pn/ip-summary')
            ->assertOk()
            ->assertJsonPath('import.status', 'completed')
            ->assertJsonPath('import.rows_count', 3)
            ->assertJsonPath('summary.total_rows', 3)
            ->assertJsonPath('summary.distinct_cn', 3)
            ->assertJsonPath('summary.by_final_status.0.final_status', 'Delivered But Payment Not Rec');

        $cities = array_column($report->json('summary.top_cities'), 'city');
        $this->assertContains('MULTAN', $cities);
        $this->assertContains('LODHRAN', $cities);
        $this->assertSame(2700.5, (float) $report->json('summary.cod_total'));
    }

    public function test_a_running_fetch_is_not_queued_twice(): void
    {
        Queue::fake();
        Sanctum::actingAs(User::factory()->create());

        HubPnIpSummaryImport::query()->create([
            'status' => 'queued',
            'region' => EcomIpSummaryService::REGION,
            'zone' => EcomIpSummaryService::ZONE,
            'year' => (int) now()->year,
        ]);

        $this->postJson('/api/hub-pn/ip-summary/fetch')
            ->assertStatus(202)
            ->assertJsonPath('import.status', 'queued');

        Queue::assertNothingPushed();
        $this->assertDatabaseCount('hub_pn_ip_summary_imports', 1);
    }

    public function test_a_failed_export_is_recorded_and_replaces_no_rows(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $import = HubPnIpSummaryImport::query()->create([
            'status' => 'queued',
            'region' => EcomIpSummaryService::REGION,
            'zone' => EcomIpSummaryService::ZONE,
            'year' => (int) now()->year,
        ]);

        Http::fake([
            'https://ecom.test/api/login_api' => Http::response(['status' => 1, 'token' => 'ecom-token'], 200),
            'https://adminapi.leopardscourier.com/api/hub_pending/generate_hub_pending_reports_excel*' => Http::response(['message' => 'Export unavailable'], 500),
        ]);

        (new FetchHubPnIpSummary($import->id))->handle(app(EcomIpSummaryService::class));

        $import->refresh();
        $this->assertSame('failed', $import->status);
        $this->assertStringContainsString('HTTP 500', (string) $import->error);
        $this->assertDatabaseCount('hub_pn_ip_summary_rows', 0);

        $this->getJson('/api/hub-pn/ip-summary')
            ->assertOk()
            ->assertJsonPath('import.status', 'failed')
            ->assertJsonPath('summary', null);
    }

    public function test_fetching_requires_configured_ecom_credentials(): void
    {
        config(['leopards.ecom.username' => '', 'leopards.ecom.password' => '']);
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/hub-pn/ip-summary/fetch')
            ->assertStatus(422)
            ->assertJsonPath('message', 'ECOM login is not configured. Add the Leopards ECOM username and password on the Settings page first.');
    }
}

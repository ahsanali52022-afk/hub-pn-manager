<?php

namespace App\Services\HubPn;

use App\Models\HubPnIpSummaryImport;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * Fetches the Leopards ECOM "Hub Pending -> IP Summary Report" CSV export for
 * the Multan (MUX) zone and stores every row in the database.
 *
 * The ECOM export is generated on demand and can take a couple of minutes, so
 * this runs in a queued job (see App\Jobs\FetchHubPnIpSummary).
 */
final class EcomIpSummaryService
{
    public const REGION = 'CENTRAL';

    public const ZONE = 'MUX';

    private const BATCH_ROWS = 500;

    public function __construct(private readonly EcomPortal $ecom)
    {
    }

    /**
     * Queue a fresh import unless one is already queued or running.
     *
     * @return array{import: array<string, mixed>, started: bool}
     */
    public function queueFetch(?int $userId = null): array
    {
        $active = HubPnIpSummaryImport::query()
            ->whereIn('status', ['queued', 'running'])
            ->orderByDesc('id')
            ->first();

        if ($active) {
            return ['import' => $this->importPayload($active), 'started' => false];
        }

        $import = HubPnIpSummaryImport::query()->create([
            'status' => 'queued',
            'region' => self::REGION,
            'zone' => self::ZONE,
            'year' => (int) now()->year,
            'requested_by' => $userId,
        ]);

        \App\Jobs\FetchHubPnIpSummary::dispatch($import->id);

        return ['import' => $this->importPayload($import), 'started' => true];
    }

    /**
     * Download, parse and store the export for one import record.
     */
    public function run(int $importId): void
    {
        $import = HubPnIpSummaryImport::query()->find($importId);

        if (! $import || in_array($import->status, ['completed', 'running'], true)) {
            return;
        }

        $startedAt = microtime(true);
        $temp = tempnam(sys_get_temp_dir(), 'hubpn_ip_');

        $import->update([
            'status' => 'running',
            'error' => null,
            'started_at' => now(),
            'finished_at' => null,
        ]);

        try {
            if ($temp === false) {
                throw new RuntimeException('Could not create a temporary file for the ECOM report.');
            }

            $this->downloadCsv($import, $temp);
            $stored = $this->storeCsv($import, $temp);

            DB::table('hub_pn_ip_summary_rows')->where('import_id', '!=', $import->id)->delete();

            $import->update([
                'status' => 'completed',
                'rows_count' => $stored['rows'],
                'file_size' => $stored['bytes'],
                'duration_ms' => (int) round((microtime(true) - $startedAt) * 1000),
                'error' => null,
                'finished_at' => now(),
            ]);
        } catch (Throwable $exception) {
            DB::table('hub_pn_ip_summary_rows')->where('import_id', $import->id)->delete();

            $import->update([
                'status' => 'failed',
                'rows_count' => 0,
                'duration_ms' => (int) round((microtime(true) - $startedAt) * 1000),
                'error' => Str::limit($exception->getMessage(), 1000),
                'finished_at' => now(),
            ]);
        } finally {
            if (is_string($temp) && is_file($temp)) {
                @unlink($temp);
            }
        }
    }

    /**
     * Latest import plus summary statistics for the saved rows.
     *
     * @return array{import: array<string, mixed>|null, summary: array<string, mixed>|null}
     */
    public function report(): array
    {
        $import = HubPnIpSummaryImport::query()->orderByDesc('id')->first();

        if (! $import) {
            return ['import' => null, 'summary' => null];
        }

        $payload = ['import' => $this->importPayload($import), 'summary' => null];

        if ($import->status !== 'completed') {
            return $payload;
        }

        $base = DB::table('hub_pn_ip_summary_rows')->where('import_id', $import->id);

        $byStatus = (clone $base)
            ->select('final_status')
            ->selectRaw('COUNT(*) as total')
            ->selectRaw('COALESCE(SUM(cod_amount), 0) as cod_total')
            ->groupBy('final_status')
            ->orderByDesc('total')
            ->get()
            ->map(fn ($row): array => [
                'final_status' => (string) ($row->final_status ?? ''),
                'count' => (int) $row->total,
                'cod_total' => round((float) $row->cod_total, 2),
            ])
            ->all();

        $topCities = (clone $base)
            ->select('current_city')
            ->selectRaw('COUNT(*) as total')
            ->groupBy('current_city')
            ->orderByDesc('total')
            ->limit(15)
            ->get()
            ->map(fn ($row): array => [
                'city' => (string) ($row->current_city ?? ''),
                'count' => (int) $row->total,
            ])
            ->all();

        $byMonth = (clone $base)
            ->select('pickup_month')
            ->selectRaw('COUNT(*) as total')
            ->groupBy('pickup_month')
            ->orderBy('pickup_month')
            ->get()
            ->map(fn ($row): array => [
                'month' => $row->pickup_month === null ? null : (int) $row->pickup_month,
                'count' => (int) $row->total,
            ])
            ->all();

        $payload['summary'] = [
            'total_rows' => (clone $base)->count(),
            'distinct_cn' => (clone $base)->whereNotNull('cn_id')->distinct()->count('cn_id'),
            'cod_total' => round((float) (clone $base)->sum('cod_amount'), 2),
            'by_final_status' => $byStatus,
            'top_cities' => $topCities,
            'by_pickup_month' => $byMonth,
        ];

        return $payload;
    }

    /**
     * @return array<string, mixed>
     */
    public function importPayload(HubPnIpSummaryImport $import): array
    {
        return [
            'id' => $import->id,
            'status' => $import->status,
            'region' => $import->region,
            'zone' => $import->zone,
            'year' => $import->year,
            'columns' => is_array($import->headers) ? count($import->headers) : 0,
            'rows_count' => (int) $import->rows_count,
            'file_size' => (int) $import->file_size,
            'duration_ms' => $import->duration_ms === null ? null : (int) $import->duration_ms,
            'error' => $import->error,
            'requested_by' => $import->requested_by,
            'started_at' => $import->started_at?->toIso8601String(),
            'finished_at' => $import->finished_at?->toIso8601String(),
            'created_at' => $import->created_at?->toIso8601String(),
        ];
    }

    private function downloadCsv(HubPnIpSummaryImport $import, string $target): void
    {
        $apiUrl = rtrim((string) config('leopards.ecom.api_url', 'https://adminapi.leopardscourier.com'), '/');
        $url = $apiUrl.'/api/hub_pending/generate_hub_pending_reports_excel';

        $params = [
            'region' => $import->region ?: self::REGION,
            'zone' => $import->zone ?: self::ZONE,
            'month' => (string) ($import->year ?: now()->year),
            'type' => '',
            'attemp' => '',
            'location' => '',
            'final_status' => '',
            'brand' => '',
            'agging' => '0,1,2,3,4-6,7-8,8+',
        ];

        $token = $this->ecom->token();

        $response = $this->requestExport($url, $params, $token);

        if (in_array($response->status(), [401, 419], true)) {
            $this->ecom->forgetToken();
            $token = $this->ecom->token(true);
            $response = $this->requestExport($url, $params, $token);
        }

        if (! $response->successful()) {
            $message = '';

            try {
                $json = $response->json();
                $message = is_array($json) ? trim((string) ($json['message'] ?? '')) : '';
            } catch (Throwable) {
                $message = '';
            }

            throw new RuntimeException(
                'Leopards ECOM report export returned HTTP '.$response->status().'.'.($message !== '' ? ' '.$message : '')
            );
        }

        $stream = $response->toPsrResponse()->getBody();
        $out = fopen($target, 'wb');

        if ($out === false) {
            throw new RuntimeException('Could not open the temporary report file for writing.');
        }

        try {
            while (! $stream->eof()) {
                $chunk = $stream->read(1024 * 1024);

                if ($chunk === '') {
                    break;
                }

                fwrite($out, $chunk);
            }
        } finally {
            fclose($out);
            $stream->close();
        }
    }

    /**
     * @param  array<string, string>  $params
     */
    private function requestExport(string $url, array $params, string $token): \Illuminate\Http\Client\Response
    {
        $config = $this->ecomConfigForRequest();

        try {
            return \Illuminate\Support\Facades\Http::withToken($token)
                ->accept('text/csv, application/json, */*')
                ->withHeaders([
                    'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    'Origin' => rtrim((string) ($config['base_url'] ?? 'https://ecomadmin.leopardscourier.com'), '/'),
                    'Referer' => rtrim((string) ($config['base_url'] ?? 'https://ecomadmin.leopardscourier.com'), '/').'/hub_pending/ip_summary',
                    'X-Requested-With' => 'XMLHttpRequest',
                ])
                ->withOptions([
                    'verify' => $this->ecom->verifyOption($config),
                    'stream' => true,
                    'connect_timeout' => 30,
                ])
                ->timeout(1800)
                ->get($url, $params);
        } catch (Throwable $exception) {
            throw new RuntimeException('Leopards ECOM report request failed: '.$exception->getMessage(), 0, $exception);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function ecomConfigForRequest(): array
    {
        // EcomPortal reads the same settings; re-use its resolved config values.
        return app(SettingsService::class)->ecomConfig();
    }

    /**
     * @return array{rows: int, bytes: int}
     */
    private function storeCsv(HubPnIpSummaryImport $import, string $path): array
    {
        $handle = fopen($path, 'rb');

        if ($handle === false) {
            throw new RuntimeException('Could not open the downloaded ECOM report.');
        }

        try {
            $header = fgetcsv($handle, 0, ',', '"', '');

            if (! is_array($header) || count($header) < 5) {
                throw new RuntimeException('The ECOM report export did not return a valid CSV file.');
            }

            $header[0] = preg_replace('/^\xEF\xBB\xBF/', '', (string) $header[0]);
            $header = array_map(fn ($value): string => trim((string) $value), $header);
            $columns = array_flip($header);

            foreach (['CN_ID', 'Final_Status', 'Current_Zone', 'Current_City'] as $required) {
                if (! isset($columns[$required])) {
                    throw new RuntimeException('The ECOM report CSV is missing the '.$required.' column.');
                }
            }

            $width = count($header);
            $total = 0;

            DB::transaction(function () use ($handle, $header, $columns, $width, $import, &$total): void {
                DB::table('hub_pn_ip_summary_rows')->where('import_id', $import->id)->delete();

                $batch = [];
                $index = 0;

                while (($row = fgetcsv($handle, 0, ',', '"', '')) !== false) {
                    if ($row === [null] || (count($row) === 1 && trim((string) $row[0]) === '')) {
                        continue;
                    }

                    $row = array_values($row);

                    if (count($row) < $width) {
                        $row = array_pad($row, $width, '');
                    } elseif (count($row) > $width) {
                        $row = array_slice($row, 0, $width);
                    }

                    $value = function (string $name) use ($row, $columns): string {
                        $idx = $columns[$name] ?? null;

                        return $idx === null ? '' : trim((string) ($row[$idx] ?? ''));
                    };

                    $codRaw = str_replace([',', ' '], '', $value('COD_Amount'));
                    $cod = is_numeric($codRaw) ? round((float) $codRaw, 2) : null;
                    $month = is_numeric($value('PickUpMonth')) ? (int) $value('PickUpMonth') : null;
                    $year = is_numeric($value('PickUpYear')) ? (int) $value('PickUpYear') : null;

                    $batch[] = [
                        'import_id' => $import->id,
                        'row_index' => $index++,
                        'cn_id' => $this->clip($value('CN_ID'), 60),
                        'status' => $this->clip($value('Status'), 80),
                        'current_status' => $this->clip($value('Current_Status'), 20),
                        'final_status' => $this->clip($value('Final_Status'), 120),
                        'current_city' => $this->clip($value('Current_City'), 120),
                        'current_zone' => $this->clip($value('Current_Zone'), 20),
                        'current_region' => $this->clip($value('Current_Region'), 40),
                        'pickup_date' => $this->clip($value('pickupdate'), 40),
                        'pickup_month' => $month,
                        'pickup_year' => $year,
                        'type' => $this->clip($value('Type'), 40),
                        'cod_amount' => $cod,
                        'data' => json_encode($row, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE),
                    ];

                    $total++;

                    if (count($batch) >= self::BATCH_ROWS) {
                        DB::table('hub_pn_ip_summary_rows')->insert($batch);
                        $batch = [];
                    }
                }

                if ($batch !== []) {
                    DB::table('hub_pn_ip_summary_rows')->insert($batch);
                }

                $import->update([
                    'headers' => $header,
                    'rows_count' => $total,
                ]);
            });

            if ($total === 0) {
                throw new RuntimeException('The ECOM report export did not contain any rows.');
            }

            return ['rows' => $total, 'bytes' => (int) filesize($path)];
        } finally {
            fclose($handle);
        }
    }

    private function clip(string $value, int $length): ?string
    {
        $value = trim($value);

        if ($value === '') {
            return null;
        }

        return mb_substr($value, 0, $length);
    }
}

<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const CHUNK_ROWS = 200;

    public function up(): void
    {
        // Added rows are kept in chunks (200 rows per chunk) instead of inside
        // the single patch JSON document. Large working copies (tens of
        // thousands of imported rows) would otherwise exhaust the PHP memory
        // limit whenever they are saved, merged, published or loaded.
        if (! Schema::hasTable('hub_pn_state_chunks')) {
            Schema::create('hub_pn_state_chunks', function (Blueprint $table) {
                $table->id();
                $table->foreignId('state_id')->constrained('hub_pn_states')->cascadeOnDelete();
                $table->unsignedInteger('seq');
                $table->unsignedInteger('row_count');
                $table->longText('rows_json');
                $table->index(['state_id', 'seq']);
            });
        }

        if (! Schema::hasTable('hub_pn_published_chunks')) {
            Schema::create('hub_pn_published_chunks', function (Blueprint $table) {
                $table->id();
                $table->unsignedInteger('row_count');
                $table->longText('rows_json');
            });
        }

        $this->extractLegacyAddedRows();
    }

    public function down(): void
    {
        Schema::dropIfExists('hub_pn_published_chunks');
        Schema::dropIfExists('hub_pn_state_chunks');
    }

    /**
     * Move `added` rows out of existing patch documents into the chunk tables.
     */
    private function extractLegacyAddedRows(): void
    {
        if ((string) ini_get('memory_limit') !== '-1') {
            @ini_set('memory_limit', '1024M');
        }

        $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE;

        foreach ([
            ['hub_pn_states', 'hub_pn_state_chunks', true],
            ['hub_pn_published', 'hub_pn_published_chunks', false],
        ] as [$table, $chunkTable, $withStateId]) {
            if (! Schema::hasTable($table)) {
                continue;
            }

            DB::table($table)->orderBy('id')->chunkById(25, function ($rows) use ($table, $chunkTable, $withStateId, $flags): void {
                foreach ($rows as $row) {
                    $raw = is_string($row->patch) ? $row->patch : '';
                    $patch = json_decode($raw, true);

                    if (! is_array($patch) || ! is_array($patch['added'] ?? null) || $patch['added'] === []) {
                        continue;
                    }

                    $seq = 0;

                    foreach (array_chunk($patch['added'], self::CHUNK_ROWS) as $chunk) {
                        $normalized = [];

                        foreach ($chunk as $addedRow) {
                            if (! is_array($addedRow) || ! array_is_list($addedRow)) {
                                continue;
                            }

                            $values = [];

                            foreach ($addedRow as $value) {
                                $values[] = $value === null ? '' : (is_scalar($value) ? (string) $value : '');
                            }

                            $normalized[] = $values;
                        }

                        if ($normalized === []) {
                            continue;
                        }

                        $insert = [
                            'row_count' => count($normalized),
                            'rows_json' => json_encode($normalized, $flags),
                        ];

                        if ($withStateId) {
                            $insert['state_id'] = (int) $row->id;
                            $insert['seq'] = $seq++;
                        }

                        DB::table($chunkTable)->insert($insert);
                    }

                    $patch['added'] = [];

                    DB::table($table)->where('id', $row->id)->update([
                        'patch' => json_encode($patch, $flags),
                    ]);
                }
            });
        }
    }
};

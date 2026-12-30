<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // One row per "Get fresh Multan report" fetch from the Leopards ECOM
        // Hub Pending IP Summary export.
        Schema::create('hub_pn_ip_summary_imports', function (Blueprint $table) {
            $table->id();
            $table->string('status', 20)->default('queued'); // queued | running | completed | failed
            $table->string('region', 40)->nullable();
            $table->string('zone', 40)->nullable();
            $table->unsignedSmallInteger('year')->nullable();
            $table->longText('headers')->nullable();
            $table->unsignedInteger('rows_count')->default(0);
            $table->unsignedBigInteger('file_size')->default(0);
            $table->unsignedInteger('duration_ms')->nullable();
            $table->text('error')->nullable();
            $table->foreignId('requested_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('started_at')->nullable();
            $table->timestamp('finished_at')->nullable();
            $table->timestamps();
            $table->index(['status', 'id']);
        });

        // Each exported CSV row, stored as a JSON array matching headers.
        // Key columns are copied out for fast summaries and filters.
        Schema::create('hub_pn_ip_summary_rows', function (Blueprint $table) {
            $table->id();
            $table->foreignId('import_id')->constrained('hub_pn_ip_summary_imports')->cascadeOnDelete();
            $table->unsignedInteger('row_index');
            $table->string('cn_id', 60)->nullable();
            $table->string('status', 80)->nullable();
            $table->string('current_status', 20)->nullable();
            $table->string('final_status', 120)->nullable();
            $table->string('current_city', 120)->nullable();
            $table->string('current_zone', 20)->nullable();
            $table->string('current_region', 40)->nullable();
            $table->string('pickup_date', 40)->nullable();
            $table->unsignedSmallInteger('pickup_month')->nullable();
            $table->unsignedSmallInteger('pickup_year')->nullable();
            $table->string('type', 40)->nullable();
            $table->decimal('cod_amount', 14, 2)->nullable();
            $table->longText('data');
            $table->index(['import_id', 'final_status']);
            $table->index(['import_id', 'current_city']);
            $table->index(['import_id', 'current_zone']);
            $table->index(['import_id', 'cn_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('hub_pn_ip_summary_rows');
        Schema::dropIfExists('hub_pn_ip_summary_imports');
    }
};

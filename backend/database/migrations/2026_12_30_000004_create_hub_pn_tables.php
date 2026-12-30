<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Each signed-in member keeps a personal (unpublished) working copy of
        // the sheet as a patch: added rows, base-row edits and deleted base rows.
        Schema::create('hub_pn_states', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->unique()->constrained()->cascadeOnDelete();
            $table->longText('patch');
            $table->timestamps();
        });

        // Shared published overlay (single row, id = 1): everyone sees it and
        // published rows are read-only for members.
        Schema::create('hub_pn_published', function (Blueprint $table) {
            $table->id();
            $table->longText('patch');
            $table->timestamp('published_at')->nullable();
            $table->foreignId('published_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });

        // Audit trail of publish actions.
        Schema::create('hub_pn_publishes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->string('message', 255)->nullable();
            $table->json('counts')->nullable();
            $table->timestamp('created_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('hub_pn_publishes');
        Schema::dropIfExists('hub_pn_published');
        Schema::dropIfExists('hub_pn_states');
    }
};

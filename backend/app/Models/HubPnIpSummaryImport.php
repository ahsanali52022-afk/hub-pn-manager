<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * One fetch of the Leopards ECOM Hub Pending IP Summary export.
 */
class HubPnIpSummaryImport extends Model
{
    protected $fillable = [
        'status',
        'region',
        'zone',
        'year',
        'headers',
        'rows_count',
        'file_size',
        'duration_ms',
        'error',
        'requested_by',
        'started_at',
        'finished_at',
    ];

    protected function casts(): array
    {
        return [
            'headers' => 'array',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
        ];
    }

    public function requester(): BelongsTo
    {
        return $this->belongsTo(User::class, 'requested_by');
    }

    public function rows(): HasMany
    {
        return $this->hasMany(HubPnIpSummaryRow::class, 'import_id');
    }
}

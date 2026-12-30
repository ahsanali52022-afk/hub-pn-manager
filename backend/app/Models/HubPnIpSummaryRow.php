<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One exported IP Summary CSV row stored as a JSON array of values that match
 * the parent import's `headers`.
 */
class HubPnIpSummaryRow extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'import_id',
        'row_index',
        'cn_id',
        'status',
        'current_status',
        'final_status',
        'current_city',
        'current_zone',
        'current_region',
        'pickup_date',
        'pickup_month',
        'pickup_year',
        'type',
        'cod_amount',
        'data',
    ];

    protected function casts(): array
    {
        return [
            'data' => 'array',
            'cod_amount' => 'float',
        ];
    }

    public function import(): BelongsTo
    {
        return $this->belongsTo(HubPnIpSummaryImport::class, 'import_id');
    }
}

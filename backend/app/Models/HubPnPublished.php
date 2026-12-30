<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Shared published overlay (singleton row, id = 1). Every visitor sees this
 * overlay on top of the base dataset and its rows are read-only for members.
 */
class HubPnPublished extends Model
{
    protected $table = 'hub_pn_published';

    protected $fillable = [
        'patch',
        'published_at',
        'published_by',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'patch' => 'array',
            'published_at' => 'datetime',
        ];
    }

    public function publisher(): BelongsTo
    {
        return $this->belongsTo(User::class, 'published_by');
    }
}

<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A member's personal (unpublished) working copy of the All Sheet:
 * added rows, edits on base rows and deleted base row indexes.
 */
class HubPnState extends Model
{
    protected $fillable = [
        'user_id',
        'patch',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'patch' => 'array',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}

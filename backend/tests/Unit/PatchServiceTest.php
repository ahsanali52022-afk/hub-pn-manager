<?php

namespace Tests\Unit;

use App\Services\HubPn\PatchService;
use PHPUnit\Framework\TestCase;

class PatchServiceTest extends TestCase
{
    public function test_normalize_shape_and_limits(): void
    {
        $service = new PatchService;

        $patch = $service->normalize([
            'version' => 1,
            'baseRows' => 100,
            'added' => [['a', null, 5], 'not-a-row'],
            'edits' => [
                '3' => ['4' => 'note', 'x' => 'skip'],
                '5' => ['1' => 'gone'],
                'bad' => ['1' => 'skip'],
            ],
            'deleted' => [5, '5', -1, 'nope', 7],
        ]);

        $this->assertSame([['a', '', '5']], $patch['added']);
        $this->assertSame(['3' => ['4' => 'note']], $patch['edits']);
        $this->assertSame([5, 7], $patch['deleted']);
        $this->assertSame(['added' => 1, 'edited' => 1, 'deleted' => 2], $service->counts($patch));
    }

    public function test_merge_overrides_cells_unions_deletes_and_appends_added_rows(): void
    {
        $service = new PatchService;

        $remote = [
            'version' => 1,
            'publishedAt' => '2026-01-01T00:00:00+00:00',
            'baseRows' => 100,
            'added' => [['remote-row']],
            'edits' => ['1' => ['10' => 'r1', '11' => 'r2'], '2' => ['10' => 'r'], '8' => ['10' => 'pruned']],
            'deleted' => [8],
        ];

        $local = [
            'version' => 1,
            'baseRows' => 100,
            'added' => [['local-row']],
            'edits' => ['1' => ['10' => 'l1'], '9' => ['10' => 'x']],
            'deleted' => [2, 12],
        ];

        $merged = $service->merge($remote, $local, 100);

        $this->assertSame([['remote-row'], ['local-row']], $merged['added']);
        $this->assertSame(['10' => 'l1', '11' => 'r2'], $merged['edits']['1']);
        $this->assertArrayNotHasKey('2', $merged['edits']);
        $this->assertArrayNotHasKey('8', $merged['edits']);
        $this->assertSame(['10' => 'x'], $merged['edits']['9']);
        $this->assertSame([2, 8, 12], $merged['deleted']);
        $this->assertNotSame('', $merged['publishedAt']);
    }

    public function test_merge_rejects_a_mismatched_base_row_count(): void
    {
        $service = new PatchService;

        $this->expectException(\InvalidArgumentException::class);

        $service->merge(
            ['version' => 1, 'publishedAt' => '2026-01-01T00:00:00+00:00', 'baseRows' => 50, 'added' => [['x']], 'edits' => [], 'deleted' => []],
            ['version' => 1, 'baseRows' => 100, 'added' => [], 'edits' => [], 'deleted' => []],
            100,
        );
    }
}

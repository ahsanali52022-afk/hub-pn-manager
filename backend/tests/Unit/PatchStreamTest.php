<?php

namespace Tests\Unit;

use App\Services\HubPn\PatchService;
use App\Services\HubPn\PatchStream;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;

class PatchStreamTest extends TestCase
{
    public function test_it_streams_added_rows_in_chunks_and_normalises_metadata(): void
    {
        $stream = new PatchStream;
        $chunks = [];

        $payload = json_encode([
            'version' => 1,
            'baseRows' => 100,
            'added' => [
                ['a', null, 5, true, false],
                'not-a-row',
                ['second "row"', 'with \\ backslash'],
                ['third'],
            ],
            'edits' => [
                '3' => ['4' => 'note', 'x' => 'skip'],
                '5' => ['1' => 'gone'],
                'bad' => ['1' => 'skip'],
            ],
            'deleted' => [5, '5', -1, 'nope', 7],
        ]);

        $result = $stream->parse($payload, function (array $rows) use (&$chunks): void {
            $chunks[] = $rows;
        }, 0, 2);

        $this->assertSame([['a', '', '5', '1', ''], ['second "row"', 'with \\ backslash']], $chunks[0]);
        $this->assertSame([['third']], $chunks[1]);
        $this->assertSame(3, $result['added']);
        $this->assertSame(100, $result['baseRows']);
        $this->assertSame(1, $result['version']);
        $this->assertSame(['3' => ['4' => 'note']], $result['edits']);
        $this->assertSame([5, 7], $result['deleted']);
    }

    public function test_it_accepts_a_patch_wrapped_in_a_patch_key(): void
    {
        $stream = new PatchStream;
        $rows = [];

        $result = $stream->parse(json_encode([
            'patch' => [
                'version' => 1,
                'baseRows' => 10,
                'added' => [['wrapped']],
                'edits' => [],
                'deleted' => [],
            ],
        ]), function (array $chunk) use (&$rows): void {
            $rows = array_merge($rows, $chunk);
        });

        $this->assertSame([['wrapped']], $rows);
        $this->assertSame(10, $result['baseRows']);
        $this->assertSame(1, $result['added']);
    }

    public function test_it_handles_empty_and_missing_parts(): void
    {
        $stream = new PatchStream;
        $called = 0;

        $result = $stream->parse('  { "added": [], "edits": {}, "deleted": [] }  ', function () use (&$called): void {
            $called++;
        });

        $this->assertSame(0, $called);
        $this->assertSame(0, $result['added']);
        $this->assertSame(1, $result['version']);
        $this->assertSame([], $result['edits']);
        $this->assertSame([], $result['deleted']);
    }

    public function test_it_rejects_too_many_added_rows(): void
    {
        $stream = new PatchStream;

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Too many added rows');

        $stream->parse(json_encode(['added' => [['a'], ['b'], ['c']]]), function (): void {
        }, 2);
    }

    public function test_it_rejects_invalid_json(): void
    {
        $stream = new PatchStream;

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Invalid working copy payload.');

        $stream->parse('{"added": [["unterminated"', function (): void {
        });
    }

    public function test_normalize_meta_ignores_added_rows_and_matches_patch_shape(): void
    {
        $service = new PatchService;

        $meta = $service->normalizeMeta([
            'version' => 1,
            'baseRows' => 100,
            'added' => [['a'], ['b']],
            'edits' => ['1' => ['2' => 'x']],
            'deleted' => [3],
        ]);

        $this->assertSame([], $meta['added']);
        $this->assertSame(['1' => ['2' => 'x']], $meta['edits']);
        $this->assertSame([3], $meta['deleted']);
        $this->assertSame(['added' => 0, 'edited' => 1, 'deleted' => 1], $service->counts($meta));
    }

    public function test_merge_meta_needs_remote_added_flag_for_the_base_rows_check(): void
    {
        $service = new PatchService;

        $remote = ['version' => 1, 'publishedAt' => '', 'baseRows' => 50, 'added' => [], 'edits' => [], 'deleted' => []];
        $local = ['version' => 1, 'baseRows' => 100, 'added' => [], 'edits' => ['1' => ['2' => 'x']], 'deleted' => []];

        // No published rows/edits/deletes/publishedAt: the stale baseRows is ignored.
        $merged = $service->mergeMeta($remote, $local, 100, false);
        $this->assertSame(100, $merged['baseRows']);

        // With added rows present, the mismatch is rejected.
        $this->expectException(InvalidArgumentException::class);
        $service->mergeMeta($remote, $local, 100, true);
    }
}

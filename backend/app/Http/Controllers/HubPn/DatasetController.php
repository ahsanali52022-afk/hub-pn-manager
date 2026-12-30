<?php

namespace App\Http\Controllers\HubPn;

use App\Http\Controllers\Controller;
use App\Models\HubPnPublished;
use App\Services\HubPn\DatasetService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use RuntimeException;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class DatasetController extends Controller
{
    public function __construct(private readonly DatasetService $dataset)
    {
    }

    /**
     * Sheet metadata (columns, row count, source file) plus the published
     * overlay summary.
     */
    public function meta(): JsonResponse
    {
        try {
            $info = $this->dataset->info();
        } catch (RuntimeException $exception) {
            return response()->json(['message' => $exception->getMessage()], 503);
        }

        $published = HubPnPublished::query()->find(1);

        return response()->json([
            'data' => [
                'sheet' => $info['sheet'] ?? 'all',
                'source_file' => $info['sourceFile'] ?? '',
                'generated_at' => $info['generatedAt'] ?? '',
                'rows' => (int) ($info['nrows'] ?? 0),
                'columns' => $info['columns'] ?? [],
                'published_at' => $published?->published_at?->toIso8601String(),
            ],
        ]);
    }

    /**
     * The gzip-compressed dictionary-encoded "all" sheet binary (all.bin.gz).
     */
    public function dataset(Request $request): BinaryFileResponse|JsonResponse
    {
        try {
            $path = $this->dataset->datasetPath();
        } catch (RuntimeException $exception) {
            return response()->json(['message' => $exception->getMessage()], 503);
        }

        return response()->file($path, [
            'Content-Type' => 'application/gzip',
            'Content-Disposition' => 'inline; filename="all.bin.gz"',
            'Cache-Control' => 'private, max-age=300',
        ]);
    }

    /**
     * Lookup sheets under data/sheets: manifest.json (JSON) and *.json.gz.
     */
    public function sheet(Request $request, string $file): BinaryFileResponse|JsonResponse
    {
        try {
            if ($file === 'manifest.json') {
                return response()->file($this->dataset->manifestPath(), [
                    'Content-Type' => 'application/json',
                    'Cache-Control' => 'private, max-age=300',
                ]);
            }

            $path = $this->dataset->sheetPath($file);
        } catch (RuntimeException $exception) {
            return response()->json(['message' => $exception->getMessage()], 404);
        }

        return response()->file($path, [
            'Content-Type' => 'application/gzip',
            'Content-Disposition' => 'inline; filename="'.$file.'"',
            'Cache-Control' => 'private, max-age=300',
        ]);
    }
}

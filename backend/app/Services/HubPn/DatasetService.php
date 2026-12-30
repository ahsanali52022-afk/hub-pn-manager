<?php

namespace App\Services\HubPn;

use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Resolves the "all" sheet dataset files (all.bin.gz, info.json, sheets/*).
 *
 * Files are served from the configured data_path (the repository ../data
 * folder in local/standalone installs). When a file is not available locally,
 * it is downloaded once from the public mirror (data_url) and cached under
 * cache_path so the same backend can be embedded in the Logistic Bhubtian API
 * without committing the 20 MB dataset again.
 */
final class DatasetService
{
    public function datasetPath(): string
    {
        return $this->resolve((string) config('hubpn.dataset_file', 'all.bin.gz'));
    }

    public function infoPath(): string
    {
        return $this->resolve((string) config('hubpn.info_file', 'info.json'));
    }

    public function manifestPath(): string
    {
        return $this->resolve((string) config('hubpn.manifest_file', 'sheets/manifest.json'));
    }

    /**
     * @return array<string, mixed>
     */
    public function info(): array
    {
        $path = $this->infoPath();

        if (! is_file($path)) {
            return [];
        }

        $decoded = json_decode((string) file_get_contents($path), true);

        return is_array($decoded) ? $decoded : [];
    }

    /**
     * @return array<string, mixed>
     */
    public function manifest(): array
    {
        $path = $this->manifestPath();

        if (! is_file($path)) {
            return [];
        }

        $decoded = json_decode((string) file_get_contents($path), true);

        return is_array($decoded) ? $decoded : [];
    }

    /**
     * @return array<int, string>
     */
    public function sheetFiles(): array
    {
        $files = [];

        foreach (($this->manifest()['sheets'] ?? []) as $sheet) {
            if (is_array($sheet) && is_string($sheet['file'] ?? null)) {
                $files[] = $sheet['file'];
            }
        }

        return array_values(array_unique($files));
    }

    public function sheetPath(string $file): string
    {
        if (! preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]*\.json\.gz$/', $file)) {
            throw new RuntimeException('Invalid lookup sheet name.');
        }

        if (! in_array($file, $this->sheetFiles(), true)) {
            throw new RuntimeException('Unknown lookup sheet.');
        }

        return $this->resolve('sheets/'.$file);
    }

    /**
     * Resolve a data file relative to the configured data_path first and the
     * download cache second. Downloads from the public mirror on demand.
     */
    public function resolve(string $relative): string
    {
        $relative = ltrim(str_replace('\\', '/', $relative), '/');

        if (str_contains($relative, '..')) {
            throw new RuntimeException('Invalid data file path.');
        }

        $dataPath = $this->absolutePath((string) config('hubpn.data_path'));

        if ($dataPath !== '') {
            $local = $dataPath.DIRECTORY_SEPARATOR.$relative;

            if (is_file($local)) {
                return $local;
            }
        }

        $cachePath = $this->absolutePath((string) config('hubpn.cache_path'));
        $cached = $cachePath.DIRECTORY_SEPARATOR.$relative;

        if (is_file($cached) && filesize($cached) > 0) {
            return $cached;
        }

        $remote = rtrim((string) config('hubpn.data_url'), '/');

        if ($remote === '') {
            throw new RuntimeException('Dataset file is not available: '.$relative);
        }

        $directory = dirname($cached);

        if (! is_dir($directory) && ! mkdir($directory, 0775, true) && ! is_dir($directory)) {
            throw new RuntimeException('Could not create the dataset cache directory.');
        }

        try {
            $response = Http::timeout(180)
                ->withOptions(['sink' => $cached.'.part', 'verify' => $this->verifyOption()])
                ->get($remote.'/'.$relative);
        } catch (\Throwable $exception) {
            @unlink($cached.'.part');

            throw new RuntimeException('Could not download dataset file from the mirror: '.$exception->getMessage(), 0, $exception);
        }

        if (! $response->successful()) {
            @unlink($cached.'.part');

            throw new RuntimeException('Could not download dataset file from the mirror ('.$response->status().'): '.$relative);
        }

        if (! @rename($cached.'.part', $cached)) {
            @unlink($cached.'.part');

            throw new RuntimeException('Could not store dataset file: '.$relative);
        }

        return $cached;
    }

    /**
     * CA bundle for the mirror download: explicit Hub PN / Leopards bundle,
     * otherwise the cURL defaults.
     */
    private function verifyOption(): string|bool
    {
        $candidates = [
            (string) config('hubpn.ca_bundle', ''),
            (string) config('leopards.portal.ca_bundle', ''),
            resource_path('certs/cacert.pem'),
            storage_path('app/certs/cacert.pem'),
        ];

        foreach ($candidates as $candidate) {
            if ($candidate !== '' && is_file($candidate)) {
                return $candidate;
            }
        }

        return true;
    }

    private function absolutePath(string $path): string
    {
        $path = rtrim(trim($path), '/\\');

        if ($path === '') {
            return '';
        }

        $isAbsolute = str_starts_with($path, '/')
            || str_starts_with($path, '\\\\')
            || (bool) preg_match('/^[A-Za-z]:[\\\\\\/]/', $path);

        return $isAbsolute ? $path : base_path($path);
    }
}

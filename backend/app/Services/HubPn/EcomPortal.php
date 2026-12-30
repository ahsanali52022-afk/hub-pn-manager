<?php

namespace App\Services\HubPn;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Throwable;

/**
 * Minimal Leopards ECOM Admin portal client.
 *
 * Signs in with the credentials saved in the Hub PN ECOM login slot (falls
 * back to the hub .env values) and caches the bearer token. Used by the
 * Settings "Test ECOM connection" button and the Hub Pending IP Summary
 * report fetcher.
 */
class EcomPortal
{
    public function __construct(private readonly SettingsService $settings)
    {
    }

    /**
     * Verify the saved ECOM credentials with a fresh login.
     */
    public function login(): void
    {
        $this->fetchToken();
    }

    /**
     * Return a cached bearer token, signing in again when needed.
     */
    public function token(bool $forceRefresh = false): string
    {
        $key = $this->tokenCacheKey();

        if (! $forceRefresh) {
            $cached = Cache::get($key);

            if (is_string($cached) && $cached !== '') {
                return $cached;
            }
        }

        $token = $this->fetchToken();
        Cache::put($key, $token, now()->addMinutes(35));

        return $token;
    }

    public function forgetToken(): void
    {
        Cache::forget($this->tokenCacheKey());
    }

    private function tokenCacheKey(): string
    {
        $config = $this->settings->ecomConfig();

        return 'hubpn.ecom.token.'.sha1(
            ((string) ($config['base_url'] ?? '')).'|'.((string) ($config['username'] ?? '')).'|'.((string) ($config['password'] ?? ''))
        );
    }

    private function fetchToken(): string
    {
        $config = $this->settings->ecomConfig();
        $username = trim((string) ($config['username'] ?? ''));
        $password = (string) ($config['password'] ?? '');

        if ($username === '' || $password === '') {
            throw new RuntimeException('ECOM portal credentials are not configured. Add the Leopards ECOM username and password on the Settings page.');
        }

        $baseUrl = rtrim((string) ($config['base_url'] ?? ''), '/');

        if ($baseUrl === '') {
            throw new RuntimeException('ECOM portal URL is not configured.');
        }

        $verify = $this->verifyOption($config);
        $timeout = (int) ($config['timeout'] ?? 30);

        try {
            $response = Http::asForm()
                ->acceptJson()
                ->withHeaders([
                    'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    'Origin' => $baseUrl,
                    'Referer' => $baseUrl.'/',
                    'X-Requested-With' => 'XMLHttpRequest',
                ])
                ->withOptions([
                    'verify' => $verify,
                    'connect_timeout' => $timeout,
                ])
                ->timeout($timeout)
                ->post($baseUrl.'/api/login_api', [
                    'user_id' => $username,
                    'password' => $password,
                ]);
        } catch (Throwable $exception) {
            throw new RuntimeException('Leopards ECOM portal request failed: '.$exception->getMessage(), 0, $exception);
        }

        $payload = null;

        try {
            $payload = $response->json();
        } catch (Throwable) {
            $payload = null;
        }

        if (! $response->successful()) {
            $message = is_array($payload) ? trim((string) ($payload['message'] ?? '')) : '';

            throw new RuntimeException(
                'Leopards ECOM portal returned HTTP '.$response->status().'.'.($message !== '' ? ' '.$message : '')
            );
        }

        if (! is_array($payload) || (int) ($payload['status'] ?? 0) !== 1 || blank($payload['token'] ?? null)) {
            $message = is_array($payload) ? trim((string) ($payload['message'] ?? '')) : '';

            throw new RuntimeException(
                $message !== ''
                    ? 'Leopards ECOM login failed: '.$message
                    : 'Leopards ECOM login failed. Please check the ECOM username and password on the Settings page.'
            );
        }

        return (string) $payload['token'];
    }

    /**
     * @param  array<string, mixed>  $config
     */
    public function verifyOption(array $config): bool|string
    {
        $verifyTls = (bool) ($config['verify_tls'] ?? true);

        if (! $verifyTls) {
            return false;
        }

        $caBundle = $config['ca_bundle'] ?? null;

        return is_string($caBundle) && $caBundle !== '' && is_file($caBundle) ? $caBundle : true;
    }
}

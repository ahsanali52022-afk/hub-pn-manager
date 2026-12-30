<?php

namespace App\Services\HubPn;

use Illuminate\Support\Facades\Http;
use RuntimeException;
use Throwable;

/**
 * Minimal Leopards ECOM Admin portal client. Currently supports the login
 * handshake so the Settings page can verify the ECOM username/password.
 * Future sync jobs can call login() and reuse the same configuration.
 */
class EcomPortal
{
    public function __construct(private readonly SettingsService $settings)
    {
    }

    public function login(): void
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

        $verifyTls = (bool) ($config['verify_tls'] ?? true);
        $caBundle = $config['ca_bundle'] ?? null;
        $verify = $verifyTls
            ? (($caBundle !== null && is_file((string) $caBundle)) ? (string) $caBundle : true)
            : false;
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

        if (! $response->successful()) {
            throw new RuntimeException('Leopards ECOM portal returned HTTP '.$response->status().'.');
        }

        $payload = $response->json();

        if (! is_array($payload) || (int) ($payload['status'] ?? 0) !== 1 || blank($payload['token'] ?? null)) {
            $message = is_array($payload) ? trim((string) ($payload['message'] ?? '')) : '';

            throw new RuntimeException(
                $message !== ''
                    ? 'Leopards ECOM login failed: '.$message
                    : 'Leopards ECOM login failed. Please check the ECOM username and password on the Settings page.'
            );
        }
    }
}

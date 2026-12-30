<?php

namespace App\Services\HubPn;

use GuzzleHttp\Client;
use GuzzleHttp\Cookie\CookieJar;
use GuzzleHttp\Exception\GuzzleException;
use Illuminate\Support\Facades\Log;
use Psr\Http\Message\ResponseInterface;
use RuntimeException;

/**
 * Minimal Leopards ERP (leopardsweb.com) client. Currently supports the login
 * handshake so the Settings page can verify the portal username/password.
 * Future sync jobs can call login() and reuse request() for report endpoints.
 */
class LeopardsPortal
{
    private Client $client;

    private CookieJar $cookies;

    private bool $loggedIn = false;

    /** @var array<string, mixed> */
    private array $config;

    public function __construct(SettingsService $settings)
    {
        $this->config = $settings->portalConfig();
        $this->cookies = new CookieJar;

        $caBundle = $this->config['ca_bundle'] ?? null;
        $verify = $this->config['verify_tls']
            ? (($caBundle !== null && is_file($caBundle)) ? $caBundle : true)
            : false;

        $this->client = new Client([
            'base_uri' => $this->baseUrl(),
            'cookies' => $this->cookies,
            'verify' => $verify,
            'allow_redirects' => false,
            'http_errors' => false,
            'connect_timeout' => 30,
            'timeout' => $this->config['timeouts']['bulk'] ?? 240,
            'headers' => [
                'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
                'Accept' => 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                'Accept-Language' => 'en-US,en;q=0.9',
            ],
        ]);
    }

    /**
     * A client using the same portal URL but another set of credentials (for
     * example the dedicated LFS 2.0 portal user).
     */
    public function withCredentials(string $username, string $password): self
    {
        $clone = clone $this;
        $clone->config['username'] = $username;
        $clone->config['password'] = $password;
        $clone->loggedIn = false;

        return $clone;
    }

    public function login(): void
    {
        if ($this->loggedIn) {
            return;
        }

        $username = (string) ($this->config['username'] ?? '');
        $password = (string) ($this->config['password'] ?? '');

        if ($username === '' || $password === '') {
            throw new RuntimeException('Portal credentials are not configured. Add the Leopards portal username and password on the Settings page.');
        }

        Log::info('Hub PN Manager: signing in to the Leopards portal');

        $page = $this->request('GET', $this->baseUrl(), [
            'timeout' => $this->config['timeouts']['login'] ?? 60,
        ], allowRedirect: true);

        $html = (string) $page->getBody();

        if (! preg_match('/name="__RequestVerificationToken" type="hidden" value="([^"]+)"/', $html, $matches)) {
            throw new RuntimeException('Could not find the portal login token. The portal may be down or its login page changed.');
        }

        $response = $this->request('POST', $this->baseUrl(), [
            'form_params' => [
                '__RequestVerificationToken' => $matches[1],
                'Email' => $username,
                'Password' => $password,
                'Userid_encrypted' => '',
                'slidervalue' => 'false',
            ],
            'headers' => [
                'Referer' => $this->baseUrl(),
                'Origin' => $this->origin(),
            ],
            'timeout' => $this->config['timeouts']['login'] ?? 60,
        ], allowRedirect: true);

        $location = $response->getHeaderLine('Location');

        if ($response->getStatusCode() !== 302 || ! str_contains($location, 'MainDashboard')) {
            throw new RuntimeException('Leopards portal login failed. Please check the username and password on the Settings page.');
        }

        $this->loggedIn = true;

        Log::info('Hub PN Manager: signed in to the Leopards portal');
    }

    public function isLoggedIn(): bool
    {
        return $this->loggedIn;
    }

    /**
     * @param  array<string, mixed>  $options
     */
    private function request(string $method, string $url, array $options = [], bool $allowRedirect = false): ResponseInterface
    {
        try {
            $response = $this->client->request($method, $url, $options);
        } catch (GuzzleException $exception) {
            throw new RuntimeException('Leopards portal request failed: '.$exception->getMessage(), 0, $exception);
        }

        if ($response->getStatusCode() >= 400) {
            throw new RuntimeException("Leopards portal returned HTTP {$response->getStatusCode()}.");
        }

        if (! $allowRedirect && $response->getStatusCode() === 302) {
            throw new RuntimeException('Leopards portal redirected the request. The session may have expired; please try again.');
        }

        return $response;
    }

    private function baseUrl(): string
    {
        return rtrim((string) $this->config['base_url'], '/').'/';
    }

    private function origin(): string
    {
        $parts = parse_url($this->baseUrl());

        return ($parts['scheme'] ?? 'https').'://'.($parts['host'] ?? 'leopardsweb.com');
    }
}

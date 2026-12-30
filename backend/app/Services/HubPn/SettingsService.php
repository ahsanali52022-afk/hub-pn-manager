<?php

namespace App\Services\HubPn;

use App\Models\Setting;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Schema;
use Throwable;

/**
 * Stores the Leopards ERP portal and Leopards ECOM portal (username +
 * password) credentials used by the portal's Settings page. Passwords are
 * encrypted at rest (Laravel Crypt) with an "enc:" prefix, the same scheme
 * used by the Leopards API project.
 */
final class SettingsService
{
    private const KEY_URL = 'hubpn_portal_url';

    private const KEY_USERNAME = 'hubpn_portal_username';

    private const KEY_PASSWORD = 'hubpn_portal_password';

    private const KEY_ECOM_URL = 'hubpn_ecom_url';

    private const KEY_ECOM_USERNAME = 'hubpn_ecom_username';

    private const KEY_ECOM_PASSWORD = 'hubpn_ecom_password';

    private const KEY_LFS_USERNAME = 'hubpn_lfs_username';

    private const KEY_LFS_PASSWORD = 'hubpn_lfs_password';

    /** @var array<string, string|null>|null */
    private ?array $cache = null;

    private bool $tableAvailable;

    public function __construct()
    {
        $this->tableAvailable = Schema::hasTable('settings');
    }

    /**
     * @return array<string, mixed>
     */
    public function publicSettings(): array
    {
        $portal = $this->portalConfig();
        $ecom = $this->ecomConfig();
        $lfs = $this->lfsConfig();

        return [
            'portal_url' => $portal['base_url'],
            'portal_username' => $portal['username'],
            'portal_password_set' => filled($portal['password']),
            'ecom_url' => $ecom['base_url'],
            'ecom_username' => $ecom['username'],
            'ecom_password_set' => filled($ecom['password']),
            'lfs_username' => $lfs['username'],
            'lfs_password_set' => filled($lfs['password']),
            'updated_at' => $this->updatedAt(),
        ];
    }

    /**
     * @return array{base_url: string, username: string, password: string, verify_tls: bool, ca_bundle: ?string, timeouts: array<string, int>}
     */
    public function portalConfig(): array
    {
        $password = $this->decryptedValue(self::KEY_PASSWORD);

        return [
            'base_url' => (string) $this->value(self::KEY_URL, config('leopards.portal.base_url', 'https://leopardsweb.com/leop/')),
            'username' => (string) $this->value(
                self::KEY_USERNAME,
                config('leopards.portal.username') ?: config('leopards.portal.email', ''),
            ),
            'password' => filled($password) ? $password : (string) config('leopards.portal.password', ''),
            'verify_tls' => (bool) config('leopards.portal.verify_tls', true),
            'ca_bundle' => config('leopards.portal.ca_bundle'),
            'timeouts' => (array) config('leopards.portal.timeouts', ['login' => 60, 'bulk' => 240]),
        ];
    }

    /**
     * Leopards ECOM Admin portal credentials (separate from the ERP login).
     *
     * @return array{base_url: string, username: string, password: string, verify_tls: bool, ca_bundle: ?string, timeout: int}
     */
    public function ecomConfig(): array
    {
        $password = $this->decryptedValue(self::KEY_ECOM_PASSWORD);
        $caBundle = config('leopards.ecom.ca_bundle');
        $fallbackBundle = storage_path('app/certs/cacert.pem');

        if (blank($caBundle) && is_file($fallbackBundle)) {
            $caBundle = $fallbackBundle;
        }

        return [
            'base_url' => (string) $this->value(
                self::KEY_ECOM_URL,
                config('leopards.ecom.base_url', 'https://ecomadmin.leopardscourier.com'),
            ),
            'username' => (string) $this->value(
                self::KEY_ECOM_USERNAME,
                config('leopards.ecom.username', '') ?: '',
            ),
            'password' => filled($password) ? $password : (string) (config('leopards.ecom.password') ?? ''),
            'verify_tls' => (bool) config('leopards.ecom.verify_tls', true),
            'ca_bundle' => is_string($caBundle) && $caBundle !== '' ? $caBundle : null,
            'timeout' => (int) config('leopards.ecom.timeout', 30),
        ];
    }

    /**
     * Dedicated LFS 2.0 portal login. It signs in to the Leopards ERP portal
     * URL (same handshake as portalConfig) with its own username/password.
     *
     * @return array{base_url: string, username: string, password: string}
     */
    public function lfsConfig(): array
    {
        $password = $this->decryptedValue(self::KEY_LFS_PASSWORD);

        return [
            'base_url' => $this->portalConfig()['base_url'],
            'username' => (string) $this->value(self::KEY_LFS_USERNAME, config('leopards.lfs.username', '') ?: ''),
            'password' => filled($password) ? $password : (string) (config('leopards.lfs.password') ?? ''),
        ];
    }

    /**
     * @param  array{portal_url?: string, portal_username?: string, portal_password?: string|null, ecom_url?: string|null, ecom_username?: string|null, ecom_password?: string|null, lfs_username?: string|null, lfs_password?: string|null}  $values
     */
    public function update(array $values): void
    {
        if (! $this->tableAvailable) {
            throw new \RuntimeException('The settings table is missing. Run php artisan migrate first.');
        }

        if (array_key_exists('portal_url', $values) && is_string($values['portal_url']) && trim($values['portal_url']) !== '') {
            $this->put(self::KEY_URL, rtrim(trim($values['portal_url']), '/').'/');
        }

        if (array_key_exists('portal_username', $values) && is_string($values['portal_username']) && trim($values['portal_username']) !== '') {
            $this->put(self::KEY_USERNAME, trim($values['portal_username']));
        }

        $password = $values['portal_password'] ?? null;

        if (is_string($password) && $password !== '') {
            $this->put(self::KEY_PASSWORD, 'enc:'.Crypt::encryptString($password));
        }

        if (array_key_exists('ecom_url', $values) && is_string($values['ecom_url']) && trim($values['ecom_url']) !== '') {
            $this->put(self::KEY_ECOM_URL, rtrim(trim($values['ecom_url']), '/').'/');
        }

        if (array_key_exists('ecom_username', $values) && is_string($values['ecom_username']) && trim($values['ecom_username']) !== '') {
            $this->put(self::KEY_ECOM_USERNAME, trim($values['ecom_username']));
        }

        $ecomPassword = $values['ecom_password'] ?? null;

        if (is_string($ecomPassword) && $ecomPassword !== '') {
            $this->put(self::KEY_ECOM_PASSWORD, 'enc:'.Crypt::encryptString($ecomPassword));
        }

        if (array_key_exists('lfs_username', $values) && is_string($values['lfs_username']) && trim($values['lfs_username']) !== '') {
            $this->put(self::KEY_LFS_USERNAME, trim($values['lfs_username']));
        }

        $lfsPassword = $values['lfs_password'] ?? null;

        if (is_string($lfsPassword) && $lfsPassword !== '') {
            $this->put(self::KEY_LFS_PASSWORD, 'enc:'.Crypt::encryptString($lfsPassword));
        }

        $this->cache = null;
    }

    private function put(string $key, string $value): void
    {
        Setting::query()->updateOrCreate(
            ['key' => $key],
            ['value' => $value],
        );
    }

    private function updatedAt(): ?string
    {
        if (! $this->tableAvailable) {
            return null;
        }

        $row = Setting::query()
            ->whereIn('key', [
                self::KEY_URL,
                self::KEY_USERNAME,
                self::KEY_PASSWORD,
                self::KEY_ECOM_URL,
                self::KEY_ECOM_USERNAME,
                self::KEY_ECOM_PASSWORD,
                self::KEY_LFS_USERNAME,
                self::KEY_LFS_PASSWORD,
            ])
            ->orderByDesc('updated_at')
            ->first();

        return $row?->updated_at?->toIso8601String();
    }

    private function decryptedValue(string $key): ?string
    {
        $value = $this->value($key);

        if (! is_string($value) || $value === '') {
            return null;
        }

        if (! str_starts_with($value, 'enc:')) {
            return $value;
        }

        try {
            return Crypt::decryptString(substr($value, 4));
        } catch (Throwable) {
            return null;
        }
    }

    private function value(string $key, mixed $default = null): mixed
    {
        if (! $this->tableAvailable) {
            return $default;
        }

        if ($this->cache === null) {
            $this->cache = Setting::query()
                ->whereIn('key', [
                    self::KEY_URL,
                    self::KEY_USERNAME,
                    self::KEY_PASSWORD,
                    self::KEY_ECOM_URL,
                    self::KEY_ECOM_USERNAME,
                    self::KEY_ECOM_PASSWORD,
                    self::KEY_LFS_USERNAME,
                    self::KEY_LFS_PASSWORD,
                ])
                ->pluck('value', 'key')
                ->all();
        }

        if (array_key_exists($key, $this->cache) && $this->cache[$key] !== null && $this->cache[$key] !== '') {
            return $this->cache[$key];
        }

        return $default;
    }
}

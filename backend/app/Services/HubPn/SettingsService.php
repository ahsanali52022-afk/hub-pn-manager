<?php

namespace App\Services\HubPn;

use App\Models\Setting;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Schema;
use Throwable;

/**
 * Stores the Leopards ERP portal (username + password) credentials used by the
 * portal's Settings page. The password is encrypted at rest (Laravel Crypt)
 * with an "enc:" prefix, the same scheme used by the Leopards API project.
 */
final class SettingsService
{
    private const KEY_URL = 'hubpn_portal_url';

    private const KEY_USERNAME = 'hubpn_portal_username';

    private const KEY_PASSWORD = 'hubpn_portal_password';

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

        return [
            'portal_url' => $portal['base_url'],
            'portal_username' => $portal['username'],
            'portal_password_set' => filled($portal['password']),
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
     * @param  array{portal_url: string, portal_username: string, portal_password?: string|null}  $values
     */
    public function update(array $values): void
    {
        if (! $this->tableAvailable) {
            throw new \RuntimeException('The settings table is missing. Run php artisan migrate first.');
        }

        $this->put(self::KEY_URL, rtrim(trim($values['portal_url']), '/').'/');
        $this->put(self::KEY_USERNAME, trim($values['portal_username']));

        $password = $values['portal_password'] ?? null;

        if (is_string($password) && $password !== '') {
            $this->put(self::KEY_PASSWORD, 'enc:'.Crypt::encryptString($password));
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
            ->whereIn('key', [self::KEY_URL, self::KEY_USERNAME, self::KEY_PASSWORD])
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
                ->whereIn('key', [self::KEY_URL, self::KEY_USERNAME, self::KEY_PASSWORD])
                ->pluck('value', 'key')
                ->all();
        }

        if (array_key_exists($key, $this->cache) && $this->cache[$key] !== null && $this->cache[$key] !== '') {
            return $this->cache[$key];
        }

        return $default;
    }
}

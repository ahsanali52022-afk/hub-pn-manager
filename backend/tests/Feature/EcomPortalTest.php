<?php

namespace Tests\Feature;

use App\Services\HubPn\EcomPortal;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Tests\TestCase;

class EcomPortalTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        config([
            'leopards.ecom.base_url' => 'https://ecom.test',
            'leopards.ecom.username' => 'ecom-user',
            'leopards.ecom.password' => 'ecom-pass',
            'leopards.ecom.verify_tls' => false,
        ]);
    }

    public function test_ecom_login_succeeds_with_a_token_response(): void
    {
        Http::fake([
            'https://ecom.test/api/login_api' => Http::response(['status' => 1, 'token' => 'abc'], 200),
        ]);

        app(EcomPortal::class)->login();

        Http::assertSent(function ($request): bool {
            return $request->url() === 'https://ecom.test/api/login_api'
                && $request['user_id'] === 'ecom-user'
                && $request['password'] === 'ecom-pass';
        });
    }

    public function test_ecom_login_reports_rejected_credentials(): void
    {
        Http::fake([
            'https://ecom.test/api/login_api' => Http::response(['status' => 0, 'message' => 'Invalid credentials'], 200),
        ]);

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('Leopards ECOM login failed: Invalid credentials');

        app(EcomPortal::class)->login();
    }

    public function test_ecom_login_requires_credentials(): void
    {
        config(['leopards.ecom.username' => '', 'leopards.ecom.password' => '']);

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('ECOM portal credentials are not configured');

        app(EcomPortal::class)->login();
    }
}

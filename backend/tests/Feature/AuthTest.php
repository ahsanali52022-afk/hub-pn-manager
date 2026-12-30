<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    public function test_protected_api_routes_require_authentication(): void
    {
        $this->getJson('/api/hub-pn/meta')->assertStatus(401);
        $this->getJson('/api/hub-pn/state')->assertStatus(401);
        $this->getJson('/api/hub-pn/settings')->assertStatus(401);
    }

    public function test_a_user_can_log_in(): void
    {
        $admin = User::factory()->admin()->create([
            'email' => 'admin@example.test',
            'password' => 'secret-password',
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'admin@example.test',
            'password' => 'secret-password',
        ]);

        $response
            ->assertOk()
            ->assertJsonPath('user.email', $admin->email)
            ->assertJsonPath('user.is_admin', true)
            ->assertJsonStructure(['token']);

        $this->assertDatabaseCount('personal_access_tokens', 1);
    }

    public function test_invalid_credentials_are_rejected(): void
    {
        User::factory()->admin()->create([
            'email' => 'admin@example.test',
            'password' => 'secret-password',
        ]);

        $this->postJson('/api/auth/login', [
            'email' => 'admin@example.test',
            'password' => 'wrong-password',
        ])->assertStatus(422);
    }

    public function test_an_authenticated_user_can_read_their_profile_and_sign_out(): void
    {
        $user = User::factory()->create(['name' => 'Sheet Editor']);
        $token = $user->createToken('test')->plainTextToken;

        $this->withHeader('Authorization', 'Bearer '.$token)
            ->getJson('/api/auth/me')
            ->assertOk()
            ->assertJsonPath('user.name', 'Sheet Editor')
            ->assertJsonPath('user.is_admin', false);

        $this->withHeader('Authorization', 'Bearer '.$token)
            ->postJson('/api/auth/logout')
            ->assertOk();

        $this->assertDatabaseCount('personal_access_tokens', 0);
    }

    public function test_a_user_can_change_their_password(): void
    {
        $user = User::factory()->admin()->create([
            'password' => 'old-password',
        ]);

        Sanctum::actingAs($user);

        $this->postJson('/api/auth/password', [
            'current_password' => 'old-password',
            'password' => 'new-password-123',
            'password_confirmation' => 'new-password-123',
        ])->assertOk();

        $this->assertTrue(Hash::check('new-password-123', $user->fresh()->password));
    }
}

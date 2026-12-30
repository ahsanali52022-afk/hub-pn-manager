<?php

namespace Tests\Feature;

use App\Models\HubPnPublished;
use App\Models\HubPnState;
use App\Models\Setting;
use App\Models\User;
use App\Services\HubPn\LeopardsPortal;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Mockery;
use RuntimeException;
use Tests\TestCase;

class HubPnApiTest extends TestCase
{
    use RefreshDatabase;

    private function baseRows(): int
    {
        $info = json_decode((string) file_get_contents(base_path('../data/info.json')), true);

        return (int) $info['nrows'];
    }

    public function test_meta_returns_the_sheet_summary(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson('/api/hub-pn/meta')
            ->assertOk()
            ->assertJsonPath('data.sheet', 'all')
            ->assertJsonPath('data.rows', $this->baseRows())
            ->assertJsonPath('data.published_at', null);
    }

    public function test_dataset_and_lookup_sheets_are_served(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->get('/api/hub-pn/dataset')
            ->assertOk()
            ->assertHeader('Content-Type', 'application/gzip');

        $this->get('/api/hub-pn/sheets/manifest.json')
            ->assertOk()
            ->assertHeader('Content-Type', 'application/json');

        $this->get('/api/hub-pn/sheets/Sheet3.json.gz')
            ->assertOk()
            ->assertHeader('Content-Type', 'application/gzip');

        $this->get('/api/hub-pn/sheets/not-a-real-sheet.json.gz')->assertNotFound();
        $this->get('/api/hub-pn/sheets/..%2F..%2F.env')->assertNotFound();
    }

    public function test_a_member_can_save_read_and_clear_their_working_copy(): void
    {
        $user = User::factory()->create();
        Sanctum::actingAs($user);

        $this->getJson('/api/hub-pn/state')
            ->assertOk()
            ->assertJsonPath('state', null)
            ->assertJsonPath('base_rows', $this->baseRows());

        $patch = [
            'version' => 1,
            'baseRows' => 1,
            'added' => [['900001', 'CN-1', 'Note']],
            'edits' => ['5' => ['40' => 'clarified'], '6' => ['41' => 'ignored-because-deleted']],
            'deleted' => [6],
        ];

        $this->putJson('/api/hub-pn/state', $patch)
            ->assertOk()
            ->assertJsonPath('counts.added', 1)
            ->assertJsonPath('counts.edited', 1)
            ->assertJsonPath('counts.deleted', 1);

        $response = $this->getJson('/api/hub-pn/state')->assertOk();
        $response->assertJsonPath('state.patch.baseRows', $this->baseRows());
        $response->assertJsonPath('state.patch.added.0.0', '900001');
        $response->assertJsonPath('state.patch.edits.5.40', 'clarified');
        $this->assertArrayNotHasKey('6', $response->json('state.patch.edits'));
        $response->assertJsonPath('state.patch.deleted.0', 6);

        $this->deleteJson('/api/hub-pn/state')->assertOk();
        $this->assertDatabaseCount('hub_pn_states', 0);
    }

    public function test_working_copies_are_private_per_user(): void
    {
        $first = User::factory()->create();
        $second = User::factory()->create();

        Sanctum::actingAs($first);
        $this->putJson('/api/hub-pn/state', ['added' => [['a']], 'edits' => [], 'deleted' => []])->assertOk();

        Sanctum::actingAs($second);
        $this->getJson('/api/hub-pn/state')->assertOk()->assertJsonPath('state', null);
    }

    public function test_publishing_merges_the_working_copy_into_the_shared_overlay(): void
    {
        $first = User::factory()->create();
        $second = User::factory()->create();

        Sanctum::actingAs($first);
        $this->putJson('/api/hub-pn/state', [
            'added' => [['900001', 'CN-A']],
            'edits' => ['10' => ['40' => 'first note'], '11' => ['40' => 'keep me']],
            'deleted' => [12],
        ])->assertOk();

        $this->postJson('/api/hub-pn/publish', ['message' => 'First publish'])
            ->assertOk()
            ->assertJsonPath('counts.added', 1)
            ->assertJsonPath('counts.edited', 2)
            ->assertJsonPath('counts.deleted', 1)
            ->assertJsonPath('patch.added.0.1', 'CN-A');

        $this->assertDatabaseCount('hub_pn_states', 0);
        $this->assertDatabaseCount('hub_pn_publishes', 1);

        // Second member publishes overlapping edits and another added row.
        Sanctum::actingAs($second);
        $this->putJson('/api/hub-pn/state', [
            'added' => [['900002', 'CN-B']],
            'edits' => ['10' => ['40' => 'second note', '41' => 'extra'], '13' => ['40' => 'new']],
            'deleted' => [14],
        ])->assertOk();

        $response = $this->postJson('/api/hub-pn/publish')->assertOk();
        $response->assertJsonPath('patch.added.0.1', 'CN-A');
        $response->assertJsonPath('patch.added.1.1', 'CN-B');
        $response->assertJsonPath('patch.edits.10.40', 'second note');
        $response->assertJsonPath('patch.edits.10.41', 'extra');
        $response->assertJsonPath('patch.edits.11.40', 'keep me');
        $response->assertJsonPath('patch.deleted', [12, 14]);
        $this->assertNotEmpty($response->json('patch.publishedAt'));

        $published = HubPnPublished::query()->find(1);
        $this->assertNotNull($published);
        $this->assertSame($second->id, (int) $published->published_by);
        $this->assertDatabaseCount('hub_pn_publishes', 2);

        // Anyone signed in sees the shared overlay.
        $this->getJson('/api/hub-pn/published')
            ->assertOk()
            ->assertJsonPath('added.0.1', 'CN-A')
            ->assertJsonPath('edits.10.40', 'second note')
            ->assertJsonPath('deleted', [12, 14]);
    }

    public function test_publishing_without_local_changes_is_rejected(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/hub-pn/publish')->assertStatus(422);
        $this->assertDatabaseCount('hub_pn_published', 0);
    }

    public function test_state_payload_is_size_limited(): void
    {
        config(['hubpn.max_state_bytes' => 64]);
        Sanctum::actingAs(User::factory()->create());

        $this->call(
            'PUT',
            '/api/hub-pn/state',
            [],
            [],
            [],
            ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'],
            json_encode(['added' => [array_fill(0, 50, 'x')]]),
        )->assertStatus(413);
    }

    public function test_settings_store_the_portal_password_encrypted_and_only_for_admins(): void
    {
        $member = User::factory()->create();
        Sanctum::actingAs($member);

        $this->getJson('/api/hub-pn/settings')->assertStatus(403);
        $this->putJson('/api/hub-pn/settings', [
            'portal_url' => 'https://leopardsweb.com/leop/',
            'portal_username' => 'mux@leopardscourier.com',
            'portal_password' => 'secret',
        ])->assertStatus(403);

        $admin = User::factory()->admin()->create();
        Sanctum::actingAs($admin);

        $this->getJson('/api/hub-pn/settings')
            ->assertOk()
            ->assertJsonPath('portal_url', 'https://leopardsweb.com/leop/')
            ->assertJsonPath('portal_username', '')
            ->assertJsonPath('portal_password_set', false);

        $this->putJson('/api/hub-pn/settings', [
            'portal_url' => 'https://leopardsweb.com/leop',
            'portal_username' => 'mux@leopardscourier.com',
            'portal_password' => 'portal-secret',
        ])->assertOk()
            ->assertJsonPath('settings.portal_url', 'https://leopardsweb.com/leop/')
            ->assertJsonPath('settings.portal_username', 'mux@leopardscourier.com')
            ->assertJsonPath('settings.portal_password_set', true);

        $stored = Setting::query()->where('key', 'hubpn_portal_password')->value('value');
        $this->assertStringStartsWith('enc:', (string) $stored);
        $this->assertStringNotContainsString('portal-secret', (string) $stored);

        // Leaving the password blank keeps the saved one.
        $this->putJson('/api/hub-pn/settings', [
            'portal_url' => 'https://leopardsweb.com/leop/',
            'portal_username' => 'mux@leopardscourier.com',
            'portal_password' => '',
        ])->assertOk()->assertJsonPath('settings.portal_password_set', true);

        $this->assertStringStartsWith('enc:', (string) Setting::query()->where('key', 'hubpn_portal_password')->value('value'));

        // The portal config decrypts it for the login service.
        $config = app(\App\Services\HubPn\SettingsService::class)->portalConfig();
        $this->assertSame('portal-secret', $config['password']);
        $this->assertSame('mux@leopardscourier.com', $config['username']);
    }

    public function test_settings_connection_test_reports_success_and_failure(): void
    {
        Sanctum::actingAs(User::factory()->admin()->create());

        $fake = Mockery::mock(LeopardsPortal::class);
        $fake->shouldReceive('login')->once()->andReturnNull();
        $this->app->instance(LeopardsPortal::class, $fake);

        $this->postJson('/api/hub-pn/settings/test')
            ->assertOk()
            ->assertJsonPath('message', 'Connected to the Leopards portal successfully.');

        $failing = Mockery::mock(LeopardsPortal::class);
        $failing->shouldReceive('login')->once()->andThrow(new RuntimeException('Login failed'));
        $this->app->instance(LeopardsPortal::class, $failing);

        $this->postJson('/api/hub-pn/settings/test')
            ->assertStatus(422)
            ->assertJsonPath('message', 'Login failed');
    }
}

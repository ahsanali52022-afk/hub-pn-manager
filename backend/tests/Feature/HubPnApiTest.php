<?php

namespace Tests\Feature;

use App\Models\HubPnPublished;
use App\Models\HubPnState;
use App\Models\Setting;
use App\Models\User;
use App\Services\HubPn\EcomPortal;
use App\Services\HubPn\LeopardsPortal;
use App\Services\HubPn\SettingsService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Mockery;
use RuntimeException;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Tests\TestCase;

class HubPnApiTest extends TestCase
{
    use RefreshDatabase;

    private function baseRows(): int
    {
        $info = json_decode((string) file_get_contents(base_path('../data/info.json')), true);

        return (int) $info['nrows'];
    }

    /**
     * GET /state and GET /published stream their JSON (the overlay can be tens
     * of MB), so decode the captured stream instead of using ->json().
     *
     * @return array<string, mixed>
     */
    private function streamedJson(TestResponse $response): array
    {
        $response->assertOk();
        $content = $response->baseResponse instanceof StreamedResponse
            ? $response->streamedContent()
            : $response->getContent();

        return json_decode((string) $content, true, 512, JSON_THROW_ON_ERROR);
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

        $data = $this->streamedJson($this->getJson('/api/hub-pn/state'));
        $this->assertSame($this->baseRows(), $data['state']['patch']['baseRows']);
        $this->assertSame('900001', $data['state']['patch']['added'][0][0]);
        $this->assertSame('clarified', $data['state']['patch']['edits']['5']['40']);
        $this->assertArrayNotHasKey('6', $data['state']['patch']['edits']);
        $this->assertSame([6], $data['state']['patch']['deleted']);
        $this->assertSame(['added' => 1, 'edited' => 1, 'deleted' => 1], $data['state']['counts']);
        $this->assertSame($this->baseRows(), $data['base_rows']);
        $this->assertSame(1, DB::table('hub_pn_state_chunks')->count());

        $this->deleteJson('/api/hub-pn/state')->assertOk();
        $this->assertDatabaseCount('hub_pn_states', 0);
        $this->assertDatabaseCount('hub_pn_state_chunks', 0);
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

        $firstPublish = $this->postJson('/api/hub-pn/publish', ['message' => 'First publish'])
            ->assertOk()
            ->assertJsonPath('counts.added', 1)
            ->assertJsonPath('counts.edited', 2)
            ->assertJsonPath('counts.deleted', 1)
            ->assertJsonMissingPath('patch');

        $this->assertNotEmpty($firstPublish->json('published_at'));
        $this->assertDatabaseCount('hub_pn_states', 0);
        $this->assertDatabaseCount('hub_pn_state_chunks', 0);
        $this->assertDatabaseCount('hub_pn_publishes', 1);

        // Anyone signed in sees the shared overlay (streamed as JSON).
        $firstOverlay = $this->streamedJson($this->getJson('/api/hub-pn/published'));
        $this->assertSame('CN-A', $firstOverlay['added'][0][1]);
        $this->assertSame('first note', $firstOverlay['edits']['10']['40']);
        $this->assertSame([12], $firstOverlay['deleted']);
        $this->assertSame($firstPublish->json('published_at'), $firstOverlay['publishedAt']);

        // Second member publishes overlapping edits and another added row.
        Sanctum::actingAs($second);
        $this->putJson('/api/hub-pn/state', [
            'added' => [['900002', 'CN-B']],
            'edits' => ['10' => ['40' => 'second note', '41' => 'extra'], '13' => ['40' => 'new']],
            'deleted' => [14],
        ])->assertOk();

        $this->postJson('/api/hub-pn/publish')->assertOk();
        $this->assertDatabaseCount('hub_pn_state_chunks', 0);
        $this->assertDatabaseCount('hub_pn_published_chunks', 2);

        $overlay = $this->streamedJson($this->getJson('/api/hub-pn/published'));
        $this->assertSame('CN-A', $overlay['added'][0][1]);
        $this->assertSame('CN-B', $overlay['added'][1][1]);
        $this->assertSame('second note', $overlay['edits']['10']['40']);
        $this->assertSame('extra', $overlay['edits']['10']['41']);
        $this->assertSame('keep me', $overlay['edits']['11']['40']);
        $this->assertSame('new', $overlay['edits']['13']['40']);
        $this->assertSame([12, 14], $overlay['deleted']);
        $this->assertNotEmpty($overlay['publishedAt']);

        $published = HubPnPublished::query()->find(1);
        $this->assertNotNull($published);
        $this->assertSame($second->id, (int) $published->published_by);
        $this->assertSame([], $published->patch['added']);
        $this->assertDatabaseCount('hub_pn_publishes', 2);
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

    public function test_a_large_working_copy_is_saved_in_chunks_and_published_in_order(): void
    {
        $first = User::factory()->create();
        $second = User::factory()->create();
        Sanctum::actingAs($first);

        $baseRows = $this->baseRows();
        $added = [];

        for ($i = 0; $i < 1050; $i++) {
            $row = array_fill(0, 71, '');
            $row[0] = (string) (900000 + $i);
            $row[1] = 'CN-'.$i;
            $row[40] = 'Note '.$i;
            $added[] = $row;
        }

        $payload = json_encode([
            'version' => 1,
            'baseRows' => $baseRows,
            'added' => $added,
            'edits' => [],
            'deleted' => [],
        ]);

        $this->call('PUT', '/api/hub-pn/state', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ], $payload)->assertOk()->assertJsonPath('counts.added', 1050);

        $this->assertSame(6, DB::table('hub_pn_state_chunks')->count());
        $this->assertSame(1050, (int) DB::table('hub_pn_state_chunks')->sum('row_count'));

        $state = HubPnState::query()->where('user_id', $first->id)->firstOrFail();
        $this->assertSame([], $state->patch['added']);

        $saved = $this->streamedJson($this->getJson('/api/hub-pn/state'));
        $this->assertCount(1050, $saved['state']['patch']['added']);
        $this->assertSame('900000', $saved['state']['patch']['added'][0][0]);
        $this->assertSame('CN-1049', $saved['state']['patch']['added'][1049][1]);
        $this->assertSame('Note 1049', $saved['state']['patch']['added'][1049][40]);
        $this->assertSame(['added' => 1050, 'edited' => 0, 'deleted' => 0], $saved['state']['counts']);

        $this->postJson('/api/hub-pn/publish', ['message' => 'Big publish'])
            ->assertOk()
            ->assertJsonPath('counts.added', 1050)
            ->assertJsonMissingPath('patch');

        $this->assertDatabaseCount('hub_pn_states', 0);
        $this->assertDatabaseCount('hub_pn_state_chunks', 0);
        $this->assertSame(6, DB::table('hub_pn_published_chunks')->count());

        $overlay = $this->streamedJson($this->getJson('/api/hub-pn/published'));
        $this->assertCount(1050, $overlay['added']);
        $this->assertSame('CN-0', $overlay['added'][0][1]);
        $this->assertSame('CN-1049', $overlay['added'][1049][1]);
        $this->assertSame('Note 1049', $overlay['added'][1049][40]);

        // Another member's publish is appended after the already published rows.
        Sanctum::actingAs($second);
        $this->putJson('/api/hub-pn/state', ['added' => [['second-row']], 'edits' => [], 'deleted' => []])->assertOk();
        $this->postJson('/api/hub-pn/publish')->assertOk()->assertJsonPath('counts.added', 1);

        $overlay = $this->streamedJson($this->getJson('/api/hub-pn/published'));
        $this->assertCount(1051, $overlay['added']);
        $this->assertSame('CN-0', $overlay['added'][0][1]);
        $this->assertSame('CN-1049', $overlay['added'][1049][1]);
        $this->assertSame('second-row', $overlay['added'][1050][0]);
    }

    public function test_invalid_state_payload_keeps_the_previous_working_copy(): void
    {
        $user = User::factory()->create();
        Sanctum::actingAs($user);

        $this->putJson('/api/hub-pn/state', [
            'added' => [['keep-me']],
            'edits' => [],
            'deleted' => [],
        ])->assertOk();

        $this->call('PUT', '/api/hub-pn/state', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ], '{"added": [["broken"')->assertStatus(422);

        config(['hubpn.max_added_rows' => 2]);

        $this->call('PUT', '/api/hub-pn/state', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ], json_encode(['added' => [['1'], ['2'], ['3']]]))->assertStatus(422);

        $data = $this->streamedJson($this->getJson('/api/hub-pn/state'));
        $this->assertSame('keep-me', $data['state']['patch']['added'][0][0]);
        $this->assertSame(1, $data['state']['counts']['added']);
        $this->assertSame(1, DB::table('hub_pn_state_chunks')->count());
    }

    public function test_legacy_patch_documents_are_migrated_into_chunks(): void
    {
        $user = User::factory()->create();
        $now = now();
        $added = [];

        for ($i = 0; $i < 450; $i++) {
            $added[] = [(string) $i, 'LEGACY-'.$i];
        }

        $stateId = DB::table('hub_pn_states')->insertGetId([
            'user_id' => $user->id,
            'patch' => json_encode([
                'version' => 1,
                'publishedAt' => '',
                'baseRows' => $this->baseRows(),
                'added' => $added,
                'edits' => [],
                'deleted' => [],
            ]),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('hub_pn_published')->insert([
            'id' => 1,
            'patch' => json_encode([
                'version' => 1,
                'publishedAt' => '2026-01-01T00:00:00+00:00',
                'baseRows' => $this->baseRows(),
                'added' => [['legacy-published-row']],
                'edits' => [],
                'deleted' => [],
            ]),
            'published_at' => $now,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $migration = require database_path('migrations/2026_12_31_000001_create_hub_pn_chunks_tables.php');
        $migration->up();

        $this->assertSame(3, DB::table('hub_pn_state_chunks')->where('state_id', $stateId)->count());
        $this->assertSame(450, (int) DB::table('hub_pn_state_chunks')->where('state_id', $stateId)->sum('row_count'));
        $this->assertSame(1, DB::table('hub_pn_published_chunks')->count());

        $storedState = json_decode((string) DB::table('hub_pn_states')->where('id', $stateId)->value('patch'), true);
        $this->assertSame([], $storedState['added']);

        Sanctum::actingAs($user);
        $state = $this->streamedJson($this->getJson('/api/hub-pn/state'));
        $this->assertSame(450, $state['state']['counts']['added']);
        $this->assertSame('LEGACY-0', $state['state']['patch']['added'][0][1]);
        $this->assertSame('LEGACY-449', $state['state']['patch']['added'][449][1]);

        $overlay = $this->streamedJson($this->getJson('/api/hub-pn/published'));
        $this->assertSame([['legacy-published-row']], $overlay['added']);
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
        $this->postJson('/api/hub-pn/settings/test-ecom')->assertStatus(403);

        $admin = User::factory()->admin()->create();
        Sanctum::actingAs($admin);

        $this->getJson('/api/hub-pn/settings')
            ->assertOk()
            ->assertJsonPath('portal_url', 'https://leopardsweb.com/leop/')
            ->assertJsonPath('portal_username', '')
            ->assertJsonPath('portal_password_set', false)
            ->assertJsonPath('ecom_url', 'https://ecomadmin.leopardscourier.com')
            ->assertJsonPath('ecom_username', '')
            ->assertJsonPath('ecom_password_set', false)
            ->assertJsonPath('lfs_username', '')
            ->assertJsonPath('lfs_password_set', false);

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
        $config = app(SettingsService::class)->portalConfig();
        $this->assertSame('portal-secret', $config['password']);
        $this->assertSame('mux@leopardscourier.com', $config['username']);

        // A separate ECOM login slot can be saved without touching the ERP login.
        $this->putJson('/api/hub-pn/settings', [
            'ecom_url' => 'https://ecomadmin.leopardscourier.com',
            'ecom_username' => 'ecom-user',
            'ecom_password' => 'ecom-secret',
        ])->assertOk()
            ->assertJsonPath('settings.ecom_url', 'https://ecomadmin.leopardscourier.com/')
            ->assertJsonPath('settings.ecom_username', 'ecom-user')
            ->assertJsonPath('settings.ecom_password_set', true)
            ->assertJsonPath('settings.portal_url', 'https://leopardsweb.com/leop/')
            ->assertJsonPath('settings.portal_username', 'mux@leopardscourier.com')
            ->assertJsonPath('settings.portal_password_set', true);

        $storedEcom = Setting::query()->where('key', 'hubpn_ecom_password')->value('value');
        $this->assertStringStartsWith('enc:', (string) $storedEcom);
        $this->assertStringNotContainsString('ecom-secret', (string) $storedEcom);

        // Leaving the ECOM password blank keeps the saved one.
        $this->putJson('/api/hub-pn/settings', [
            'ecom_url' => 'https://ecomadmin.leopardscourier.com/',
            'ecom_username' => 'ecom-user',
            'ecom_password' => '',
        ])->assertOk()->assertJsonPath('settings.ecom_password_set', true);

        $ecomConfig = app(SettingsService::class)->ecomConfig();
        $this->assertSame('ecom-secret', $ecomConfig['password']);
        $this->assertSame('ecom-user', $ecomConfig['username']);
        $this->assertSame('https://ecomadmin.leopardscourier.com/', $ecomConfig['base_url']);

        // The dedicated LFS portal login is a third, separate slot.
        $this->putJson('/api/hub-pn/settings', [
            'lfs_username' => 'lfs-user',
            'lfs_password' => 'lfs-secret',
        ])->assertOk()
            ->assertJsonPath('settings.lfs_username', 'lfs-user')
            ->assertJsonPath('settings.lfs_password_set', true)
            ->assertJsonPath('settings.portal_username', 'mux@leopardscourier.com')
            ->assertJsonPath('settings.ecom_username', 'ecom-user');

        $storedLfs = Setting::query()->where('key', 'hubpn_lfs_password')->value('value');
        $this->assertStringStartsWith('enc:', (string) $storedLfs);
        $this->assertStringNotContainsString('lfs-secret', (string) $storedLfs);

        $lfsConfig = app(SettingsService::class)->lfsConfig();
        $this->assertSame('lfs-user', $lfsConfig['username']);
        $this->assertSame('lfs-secret', $lfsConfig['password']);

        // Leaving the LFS password blank keeps the saved one.
        $this->putJson('/api/hub-pn/settings', [
            'lfs_username' => 'lfs-user',
            'lfs_password' => '',
        ])->assertOk()->assertJsonPath('settings.lfs_password_set', true);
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

        $fakeEcom = Mockery::mock(EcomPortal::class);
        $fakeEcom->shouldReceive('login')->once()->andReturnNull();
        $this->app->instance(EcomPortal::class, $fakeEcom);

        $this->postJson('/api/hub-pn/settings/test-ecom')
            ->assertOk()
            ->assertJsonPath('message', 'Connected to the Leopards ECOM portal successfully.');

        $failingEcom = Mockery::mock(EcomPortal::class);
        $failingEcom->shouldReceive('login')->once()->andThrow(new RuntimeException('ECOM login failed'));
        $this->app->instance(EcomPortal::class, $failingEcom);

        $this->postJson('/api/hub-pn/settings/test-ecom')
            ->assertStatus(422)
            ->assertJsonPath('message', 'ECOM login failed');

        $this->putJson('/api/hub-pn/settings', [
            'lfs_username' => 'lfs-user',
            'lfs_password' => 'lfs-secret',
        ])->assertOk();

        $fakeLfs = Mockery::mock(LeopardsPortal::class);
        $fakeLfs->shouldReceive('withCredentials')->once()->with('lfs-user', 'lfs-secret')->andReturnSelf();
        $fakeLfs->shouldReceive('login')->once()->andReturnNull();
        $this->app->instance(LeopardsPortal::class, $fakeLfs);

        $this->postJson('/api/hub-pn/settings/test-lfs')
            ->assertOk()
            ->assertJsonPath('message', 'Connected to the Leopards portal with the LFS login successfully.');

        $failingLfs = Mockery::mock(LeopardsPortal::class);
        $failingLfs->shouldReceive('withCredentials')->once()->with('lfs-user', 'lfs-secret')->andReturnSelf();
        $failingLfs->shouldReceive('login')->once()->andThrow(new RuntimeException('LFS login failed'));
        $this->app->instance(LeopardsPortal::class, $failingLfs);

        $this->postJson('/api/hub-pn/settings/test-lfs')
            ->assertStatus(422)
            ->assertJsonPath('message', 'LFS login failed');
    }
}

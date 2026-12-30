<?php

namespace Tests\Unit;

use App\Http\Request;
use PHPUnit\Framework\TestCase;

class HubPnRequestTest extends TestCase
{
    public function test_the_working_copy_upload_is_not_treated_as_json_input(): void
    {
        $body = '{"added":[["x"]]}';
        $request = Request::create('/api/hub-pn/state', 'PUT', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
        ], $body);

        $this->assertFalse($request->isJson());
        $this->assertSame($body, $request->getContent());
    }

    public function test_other_json_requests_stay_json(): void
    {
        $publish = Request::create('/api/hub-pn/publish', 'POST', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
        ], '{"message":"hi"}');
        $this->assertTrue($publish->isJson());

        $read = Request::create('/api/hub-pn/state', 'GET', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
        ]);
        $this->assertTrue($read->isJson());
    }
}

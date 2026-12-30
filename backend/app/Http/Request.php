<?php

namespace App\Http;

use Illuminate\Http\Request as BaseRequest;

/**
 * Request that leaves the large hub-pn working-copy upload as a raw body.
 *
 * Laravel eagerly json_decodes every JSON request while capturing it, which
 * exhausts PHP-FPM memory for a working copy with tens of thousands of added
 * rows. StateController stream-parses that body itself, so isJson() reports
 * false for that one endpoint and capture leaves the body untouched.
 */
class Request extends BaseRequest
{
    public function isJson(): bool
    {
        if ($this->isHubPnStateUpload()) {
            return false;
        }

        return parent::isJson();
    }

    private function isHubPnStateUpload(): bool
    {
        return strtoupper($this->getMethod()) === 'PUT'
            && trim($this->getPathInfo(), '/') === 'api/hub-pn/state';
    }
}

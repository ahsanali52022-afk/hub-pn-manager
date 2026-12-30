<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Middleware\ValidatePostSize as Middleware;

/**
 * Skips the php.ini post_max_size guard for the hub-pn working-copy upload.
 * That endpoint reads its raw JSON body and enforces hubpn.max_state_bytes,
 * so a default 8M post_max_size must not reject a large (but valid) working copy.
 */
class ValidatePostSize extends Middleware
{
    public function handle($request, Closure $next)
    {
        if (strtoupper($request->getMethod()) === 'PUT'
            && trim($request->getPathInfo(), '/') === 'api/hub-pn/state') {
            return $next($request);
        }

        return parent::handle($request, $next);
    }
}

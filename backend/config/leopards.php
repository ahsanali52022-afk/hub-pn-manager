<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Leopards ERP portal (leopardsweb.com) — used by the Settings page
    | "Test connection" button and by future sync jobs.
    |--------------------------------------------------------------------------
    */

    'portal' => [
        'base_url' => env('LEOPARDS_PORTAL_URL', 'https://leopardsweb.com/leop/'),
        'username' => env('LEOPARDS_PORTAL_USERNAME', env('LEOPARDS_PORTAL_EMAIL')),
        'password' => env('LEOPARDS_PORTAL_PASSWORD'),
        'verify_tls' => (bool) env('LEOPARDS_VERIFY_TLS', true),
        'ca_bundle' => env('LEOPARDS_CA_BUNDLE', storage_path('app/certs/cacert.pem')),
        'timeouts' => [
            'login' => (int) env('LEOPARDS_LOGIN_TIMEOUT', 60),
            'bulk' => (int) env('LEOPARDS_BULK_TIMEOUT', 240),
        ],
    ],

];

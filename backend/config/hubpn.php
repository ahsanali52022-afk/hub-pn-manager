<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Hub PN Manager dataset files
    |--------------------------------------------------------------------------
    |
    | all.bin.gz, info.json and sheets/* are read from `data_path` when present
    | (the repository's ../data folder). When the backend is deployed without
    | them (for example inside the Logistic Bhubtian API), the files are
    | downloaded once from `data_url` and cached in `cache_path`.
    |
    */

    'data_path' => env('HUBPN_DATA_PATH') ?: base_path('../data'),

    'data_url' => rtrim((string) (env('HUBPN_DATA_URL') ?? 'https://ahsanali52022-afk.github.io/hub-pn-manager/data'), '/'),

    'cache_path' => env('HUBPN_CACHE_PATH') ?: storage_path('app/private/hub-pn/data'),

    // Optional CA bundle for mirror downloads (falls back to the Leopards
    // portal bundle in config/leopards.php, resources/certs or cURL defaults).
    'ca_bundle' => env('HUBPN_CA_BUNDLE') ?: null,

    'dataset_file' => 'all.bin.gz',

    'info_file' => 'info.json',

    'manifest_file' => 'sheets/manifest.json',

    // Maximum accepted personal working-copy payload (raw JSON body bytes).
    // Also keep nginx client_max_body_size above this value.
    'max_state_bytes' => (int) (env('HUBPN_MAX_STATE_BYTES') ?: 64 * 1024 * 1024),

    // Maximum number of added rows in a personal working copy.
    'max_added_rows' => (int) (env('HUBPN_MAX_ADDED_ROWS') ?: 200000),

];

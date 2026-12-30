<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;

class AdminUserSeeder extends Seeder
{
    public function run(): void
    {
        $email = (string) env('ADMIN_EMAIL', 'admin@leopards.local');
        $password = (string) env('ADMIN_PASSWORD', 'Admin@12345');
        $name = (string) env('ADMIN_NAME', 'Administrator');

        User::query()->updateOrCreate(
            ['email' => $email],
            [
                'name' => $name,
                'password' => $password,
                'is_admin' => true,
            ],
        );
    }
}

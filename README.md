# Hub PN Manager — All Sheet Portal (Nuxt + Laravel)

The **Hub PN Manager** portal for the Leopards **MUX Zone**: the full `all` sheet
(255,618 rows × 71 columns) with live Excel formulas, search / multi-select
filters, edit / add / delete, bulk import / update, export (CSV / Excel / JSON),
the full Data Dashboard, INPROCESS COD DATA and Last Activity pivots — now with a
**Nuxt 4 frontend** and a **Laravel 13 REST API backend**.

It is also the **14th workspace card** on the Logistic Bhubtian Operations Hub
(`https://bhu.twobros.pk` → `/hub-pn/`), using the hub sign-in.

---

## What is in this repository

| Path | Description |
|---|---|
| `frontend/` | **Nuxt 4** app (login, All Sheet portal, Settings). Port **3045** in local dev. |
| `backend/` | **Laravel** REST API (Sanctum auth, working copies, publish overlay, dataset serving, encrypted Leopards portal credentials + connection test). Port **8020** in local dev. |
| `data/` | The processed `all` sheet dataset (`all.bin.gz`, `info.json`, `sheets/*`) used by both the backend and the original static app. |
| `index.html`, `css/`, `js/`, `vendor/`, `scripts/` | The original static GitHub Pages app (kept as-is; see [README-legacy-static.md](README-legacy-static.md)). |

---

## Features

- **All Sheet table** — 255,618 rows × 71 columns (`A:BH` + tracking `BO:BY`), same headers and values, exact search, multi-select quick filters and per-column filters, sorting, column chooser, sticky columns, pagination.
- **Live Excel formulas** — the same JavaScript formula engine (`C, D, E, R, S, T, U, AB … BF, AT, BH, BP, BQ`) with lookup sheets (`Sheet3`, `Sheet2`, `arival`, `ATEMPT`, external caches). `NOW()` uses the browser's current date.
- **Add / Edit / Delete rows** — personal **working copy** saved on the Laravel backend per signed-in member (`GET/PUT /api/hub-pn/state`), with an IndexedDB browser cache. It follows the member across devices/browsers.
- **Bulk Add from File** — CSV / TSV / Excel / JSON with header auto-mapping, duplicate-CN skipping and preview.
- **Import & Update** — update existing rows by any match column, add new CNs, options for empty cells / only-existing.
- **Export** — all or filtered rows as CSV (streamed, native Save As), Excel (up to 30,000 rows) or JSON backup.
- **Publish (shared updates)** — merges the member's working copy into the shared **published overlay** stored in the database (`POST /api/hub-pn/publish`). Everyone sees published rows/edits/deletes; published additions are read-only and survive Reset. No GitHub token needed any more.
- **Full Data Dashboard** — KPI cards, status donut, monthly trend, Top origins / destinations / brands / couriers, ageing buckets, status details, fill rates, **INPROCESS COD DATA** pivot; every value is clickable for drill-down with paging, CSV download and inline `clarence` / `Remark a` / `clarence end` editing.
- **Last Activity tab** — `SHIPMENTS NOT LIVE OVER THEN 03 DAYS` pivot live from the database (search, CSV export, drill-down).
- **Settings (administrators only)** — **Leopards ERP, ECOM and LFS portal logins** (`/hub-pn/settings`):
  - **Leopards portal login** (ERP, default `https://leopardsweb.com/leop/`) and separate **Leopards ECOM portal login** (ECOM Admin, default `https://ecomadmin.leopardscourier.com/`) and **LFS 2.0 portal login** slots, each with its own Username and Password.
  - All passwords are **encrypted at rest** (`enc:` + Laravel `Crypt`, application key) and never returned to the browser — only a `password saved` badge.
  - Leaving a password blank when saving keeps the previously saved one for that slot.
  - **Test connection** signs in to the Leopards ERP portal; **Test ECOM connection** signs in to the Leopards ECOM Admin portal (`POST /api/hub-pn/settings/test-ecom`); **Test LFS connection** signs in to the Leopards portal with the LFS user (`POST /api/hub-pn/settings/test-lfs`).
  - Account password change is also available on the same page.
- **IP Summary (Multan / MUX zone)** — new **IP Summary** tab in the portal:
  - **Get fresh Multan report** queues a backend job that signs in to the Leopards ECOM Admin portal with the saved ECOM login and downloads `ecomadmin.leopardscourier.com/hub_pending/ip_summary` (export for region `CENTRAL`, zone `MUX`, current year, all statuses).
  - The CSV rows (all 74 columns) are stored in `hub_pn_ip_summary_rows` (headers in `hub_pn_ip_summary_imports`) and the latest saved report drives KPI cards plus **Final Status** and **Top Cities** breakdowns in the tab.
  - Fetching runs on the Laravel queue (`FetchHubPnIpSummary`, timeout 30 min) because the ECOM export takes a few minutes; the tab polls the import status until it completes or fails.

---

## Architecture

```
Browser (Nuxt 4 portal)
  ├─ public/portal/js/*  — All Sheet engine, formulas, dashboard, pivots, import/export
  │                         (data + working copies fetched from the Laravel API)
  └─ pages: /login, / (portal), /settings
        │  Authorization: Bearer <Sanctum token>
        ▼
Laravel API (/api)
  ├─ POST   /auth/login, GET /auth/me, POST /auth/logout, POST /auth/password
  ├─ GET    /hub-pn/meta                 sheet metadata (rows, columns, published_at)
  ├─ GET    /hub-pn/dataset              all.bin.gz (stream)
  ├─ GET    /hub-pn/sheets/{file}        manifest.json + lookup sheets (*.json.gz)
  ├─ GET    /hub-pn/published            shared published overlay
  ├─ POST   /hub-pn/publish              merge caller working copy → shared overlay
  ├─ GET    /hub-pn/ip-summary           latest Multan ECOM IP Summary report
  ├─ POST   /hub-pn/ip-summary/fetch     queue fresh Multan IP Summary export fetch
  ├─ GET    /hub-pn/state                caller personal working copy
  ├─ PUT    /hub-pn/state                save personal working copy
  ├─ DELETE /hub-pn/state                clear personal working copy
  └─ GET/PUT /hub-pn/settings, POST /hub-pn/settings/test, /test-ecom, /test-lfs   (admin only)
        │
        ▼
SQLite / MySQL: users, settings, hub_pn_states, hub_pn_state_chunks, hub_pn_published, hub_pn_published_chunks, hub_pn_publishes, hub_pn_ip_summary_imports, hub_pn_ip_summary_rows
```

- **Working copy** (`hub_pn_states`, one row per member): `{ version, baseRows, edits: { "<baseRow>": { "<col>": value } }, deleted: number[] }`; its `added` rows live in `hub_pn_state_chunks` (200 rows per chunk).
- **Published overlay** (`hub_pn_published`, singleton): same patch shape + `publishedAt` / `published_by`; its `added` rows live in `hub_pn_published_chunks`.
  Publishing merges: local cell edits override remote cells, deleted base rows are unioned, remote added rows come first then local added rows, edits on deleted rows are pruned. Every publish is recorded in `hub_pn_publishes`.
- **Large working copies** — added rows are saved, published, copied and served in chunks (`PatchStream` / `PatchChunks`), so tens of thousands of added rows do not exhaust PHP memory. `PUT /api/hub-pn/state` reads its raw JSON body (the capture-time Laravel JSON decode, `post_max_size` guard and input-trimming middleware are skipped for that route), and `GET /state`, `GET /published` stream their JSON. `POST /publish` returns only counts/timestamps; clients load the merged overlay with `GET /published`.
- **Dataset files** — `backend/config/hubpn.php` reads from `HUBPN_DATA_PATH` (default `../data`, i.e. this repo's `data/` folder). When the backend is deployed without the files (for example inside the Logistic Bhubtian API), the files are downloaded once from `HUBPN_DATA_URL` (default the public GitHub Pages `data/` folder) and cached in `storage/app/private/hub-pn/data`.

---

## Local development

Requirements: PHP 8.3+ (with pdo_sqlite), Composer, Node.js 20+.

### Backend

```powershell
cd backend
composer install
copy .env.example .env
php artisan key:generate
php artisan migrate --seed
php -S 127.0.0.1:8020 -t public
```

Default admin (from `.env` `ADMIN_EMAIL` / `ADMIN_PASSWORD`):

| Email | Password |
|---|---|
| `admin@leopards.local` | `Admin@12345` |

Change the password from **Settings → Change my password** after the first sign-in.

### Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open <http://localhost:3045>, sign in, then open **Settings** (top-right) to add
the Leopards portal username and password and press **Test connection**.

Or run `.\start.ps1` from the repository root to launch both.

### Tests

```powershell
cd backend
php artisan test
```

Covers auth, working copies (private per user, size limits), publish merge semantics, settings encryption/admin gate, connection test, and dataset/lookup sheet serving.

---

## Using it from the Operations Hub (bhu.twobros.pk)

- The production build of `frontend/` is generated with `NUXT_APP_BASE_URL=/hub-pn/`
  and copied into the hub's `public/hub-pn/` folder, so the portal is served at
  **https://bhu.twobros.pk/hub-pn/**.
- The hub's `/api/*` proxy forwards API calls to the Logistic Bhubtian Laravel API,
  where the same `hub-pn` module is mounted under `/api/hub-pn/*`.
- **Card** — the home page shows the **Hub PN Manager** card (14th card, after AI
  Video Studio) only to members with the optional **`hubpn.access`** right
  (administrators always have it; grant it in the Accounts portal). The card opens
  `/hub-pn/` in a new tab.
- **Sign-in** — when opened from the hub, the portal reuses the hub's
  `bhubtian_token` cookie automatically (no second login). The Settings page is
  available to hub administrators only.

### Rebuilding the embedded copy

```powershell
cd frontend
$env:NUXT_APP_BASE_URL='/hub-pn/'
npm run generate
robocopy .output\public "..\..\Logistic Bhubtian\frontend\public\hub-pn" /MIR
```

### Standalone deployment

Generate/build the frontend with `NUXT_PUBLIC_API_BASE` pointing at the Laravel
backend URL (or serve both behind the same origin with `/api`), and deploy
`backend/` to any PHP 8.3+ / Laravel host. Environment variables: see
`backend/.env.example`.

---

## API quick reference

All `/api/hub-pn/*` and `/api/auth/*` (except login) routes require
`Authorization: Bearer <token>` from `POST /api/auth/login`.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/login` | `{ email, password }` → `{ token, user }` |
| GET | `/api/auth/me` | current user |
| POST | `/api/auth/logout` | revoke current token |
| POST | `/api/auth/password` | `{ current_password, password, password_confirmation }` |
| GET | `/api/hub-pn/meta` | sheet info + published timestamp |
| GET | `/api/hub-pn/dataset` | `all.bin.gz` stream |
| GET | `/api/hub-pn/sheets/manifest.json` | lookup sheets manifest |
| GET | `/api/hub-pn/sheets/{file}.json.gz` | lookup sheet (must be listed in manifest) |
| GET | `/api/hub-pn/published` | shared overlay patch |
| POST | `/api/hub-pn/publish` | `{ message? }` → merges caller's state, clears it |
| GET | `/api/hub-pn/state` | `{ state: { patch, counts, updated_at } \| null, base_rows, published_at }` |
| PUT | `/api/hub-pn/state` | patch `{ added, edits, deleted }` (max 64 MB / 200k added rows; streamed) |
| DELETE | `/api/hub-pn/state` | clear working copy |
| GET | `/api/hub-pn/settings` | admin: `{ portal_url, portal_username, portal_password_set, ecom_url, ecom_username, ecom_password_set, updated_at }` |
| PUT | `/api/hub-pn/settings` | admin: ERP `{ portal_url, portal_username, portal_password? }` and/or ECOM `{ ecom_url, ecom_username, ecom_password? }` |
| POST | `/api/hub-pn/settings/test` | admin: sign in to the Leopards ERP portal with saved creds |
| POST | `/api/hub-pn/settings/test-ecom` | admin: sign in to the Leopards ECOM portal with saved creds |
| POST | `/api/hub-pn/settings/test-lfs` | admin: sign in to the Leopards portal with the LFS user |
| GET | `/api/hub-pn/ip-summary` | latest Multan IP Summary import + saved summary statistics |
| POST | `/api/hub-pn/ip-summary/fetch` | queue a fresh Multan (MUX) IP Summary export fetch (uses ECOM login) |

---

## Credits

- All Sheet formula engine, dashboard and UI: original Hub PN Manager client (this repository, root files).
- Excel parsing/writing: [SheetJS Community Edition](https://sheetjs.com/) (`xlsx.full.min.js`, Apache-2.0).
- Built for **Logistic Bhubtian / Leopards MUX Zone** by **TWO BROS**.

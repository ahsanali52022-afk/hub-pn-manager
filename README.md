# Hub PN Manager — All Sheet Web App

GitHub Pages par host hone wali pure-client-side web app jo `master hub pn 10-oct-26.xlsx` workbook ki **`all`** sheet ka table bilkul usi shakal me dikhati hai (same 71 columns, same headers, same rows) — search, filter, edit, delete, bulk add from file (CSV / Excel / JSON), import & update aur export (CSV / JSON / Excel) ke sath.

> Live dashboard / summary charts nahi hain — sirf sheet ka pura table aur uske tools.

## Features

- **Poora `all` sheet table** — 255,618 rows × 71 columns, sheet order me:
  - Columns `A:BH` (60 columns, row index, CN, consignee, dates, amount, status, ageing, remarks, tracking fields, etc.)
  - Tracking columns `BO:BY` (11 columns: `CN, DispatchDate, ArrivalDate, CourierDate, DeliveryDate, Status, CourierCode, Courier, BagNo, Origin, Destination` — first 132,835 rows me filled)
  - Sheet ke 6 bilkul khali helper columns `BI:BN` skip kiye gaye hain.
- **Exact headers & values** — har column ka wahi header (duplicate names jaise `new cn`, `123`, `Origin`, `Destination`, `CourierCode`, `Courier`, `BagNo` bhi sheet ki tarah). Excel serial dates (`Booking Date`, `Pick Date`, `Last Activity`, `status check date`, `add`, `CourierDate`) readable ISO (`YYYY-MM-DD`) me convert ki gayi hain.
- **Search** — sab 71 columns par ek sath; multiple words likhein to sab words match hone zaroori hain (AND, kisi bhi column me).
- **Filters** — quick dropdowns (Status, Origin, Destination, Pick Month, Year, TYPE), on/off **Column filters** row (har column ke neeche contains filter), aur active filters ke removable chips. "Clear filters" sab saaf kar deta hai.
- **Sort** — kisi bhi column header par click: ascending → descending → off.
- **Sticky columns** — pehla data column aur Actions column horizontally scroll karte waqt screen par fix rehte hain.
- **Columns chooser** — 71 me se koi bhi columns hide/show karein (All / None / Core presets, search ke sath). Selection browser me yaad rehti hai.
- **Add / Edit / Delete rows** — 71 fields ka form (dropdown suggestions ke sath). Local changes browser ki **IndexedDB** me save hote hain aur refresh ke baad bhi rehte hain. Edited rows amber, nayi (local) rows green dikhti hain. Add Row me index column (A) khud fill hota hai.
- **Bulk Add from File** — CSV / TSV / TXT / Excel (`.xlsx`, `.xls`) / JSON file se hazaron rows ek sath naye records ke tor par add karein.
  - Headers se **auto column mapping** (duplicate headers jaise do `new cn`, do `Origin`, `status`/`Status` bhi sahi map hote hain; har file column ka target manually change ho sakta hai; "Skip this column" option bhi hai).
  - Headerless files ke liye "First row contains column headers" uncheck karein (position ke mutabiq mapping).
  - Import se pehle **preview** aur progress bar.
- **Import & Update** — file ke records ko selectable match column (default **CN**, trailing comma/case ignore) se existing rows se match kar ke update karta hai, naye CN add karta hai. Options: "Only update existing rows", "Empty cells do not overwrite existing values", "Auto-fill empty index column (A)".
- **Export** — All rows ya current filtered result:
  - **CSV** (UTF-8 BOM, Excel-ready; full data ~113 MB, chunked download)
  - **JSON backup** (re-importable via Import & Update)
  - **Excel (.xlsx)** (max 30,000 rows per export; bare data ke liye CSV use karein)
- **Reset local changes** — sab local add/edit/delete hata kar original `all` sheet data wapis.
- **No backend** — static files (GitHub Pages); koi login ya server nahi. Data browser me hi process hota hai.

## Local Run

`file://` se directly nahi chalega (browser fetch/DecompressionStream restrictions). Folder me simple HTTP server chalayein:

```powershell
cd hub-pn-manager
python -m http.server 8791
# browser me kholein: http://localhost:8791/
```

Pehli dafa `data/all.bin.gz` (~20.5 MB) download + browser me decompress hoti hai (kuch seconds).

## GitHub Pages Deployment

Repo: `hub-pn-manager` (branch `main`, root folder). Ek dafa push hone ke baad:

```powershell
gh auth login
cd hub-pn-manager
git add -A
git commit -m "All sheet web app: full table, search, bulk add, import/update, export"
gh repo create ahsanali52022-afk/hub-pn-manager --public --source . --remote origin --push
gh api -X POST repos/ahsanali52022-afk/hub-pn-manager/pages -f "source[branch]=main" -f "source[path]=/"
```

Live URL: `https://ahsanali52022-afk.github.io/hub-pn-manager/`

> Update ke baad `index.html` me CSS/JS ke `?v=` version number barha dein taake browsers purani cached files na dikhayein.

## Data Source & Regeneration

- Source: `E:\master hub pn 10-oct-26.xlsx`, sheet **`all`**, range `A1:BY255619` (row 1 headers + 255,618 data rows).
- Web dataset: `data/all.bin.gz` — dictionary-encoded columnar binary (magic `HPNA1`), gzip compressed; metadata (`strings` pool + per-column info) binary ke andar hi hai. `data/info.json` sirf human-readable stats ke liye hai.
- Dobara build karne ke liye (Python 3.13, dependencies: `lxml`, `orjson` ya `json`):

```powershell
python scripts/build_data.py "E:\master hub pn 10-oct-26.xlsx"
# ya cached parse ke sath:
python scripts/build_data.py "E:\master hub pn 10-oct-26.xlsx" --cache parse_cache.pkl
```

## Project Structure

```
index.html               App shell (Table / Import-Export / Help tabs, modals)
css/style.css            Styling (sticky table, modals, responsive)
js/engine.js             Data engine: binary load, IndexedDB local store, filter/sort, bulk add/upsert
js/app.js                UI wiring: table, search, filters, modals, import/export, mapping
vendor/xlsx.full.min.js  SheetJS CE 0.20.3 (Excel read/write, Apache-2.0)
data/all.bin.gz          Processed "all" sheet dataset (~20.5 MB)
data/info.json           Column stats (human readable)
scripts/build_data.py    Excel -> binary dataset builder
```

## Storage Details

- Base dataset immutable hai (`data/all.bin.gz`).
- Local additions / edits / deletes IndexedDB database `hubpn_all_v1` me save hote hain (stores: `rows`, `edits`, `deleted`, `meta`).
- Dusre computer/browser par data le jane ke liye **Export → JSON backup** karein aur wahan **Import & Update** karein (ya CSV export bhi import ho sakta hai).

## Credits

- Excel parsing/writing in browser: [SheetJS Community Edition](https://sheetjs.com/) (`vendor/xlsx.full.min.js`, Apache-2.0).

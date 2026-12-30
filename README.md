# Hub PN Manager — All Sheet Web App

GitHub Pages par host hone wali pure-client-side web app jo `master hub pn 10-oct-26.xlsx` workbook ki **`all`** sheet ka table bilkul usi shakal me dikhati hai (same 71 columns, same headers, same rows) — search, filter, edit, delete, bulk add from file (CSV / Excel / JSON), import & update, export (CSV / JSON / Excel), aur local changes ko live site par **Publish** karne ke sath.

## Publish (shared updates)

Aap ke add / edit / delete personal changes pehle browser ki IndexedDB me save hote hain. Unhe sab visitors ke liye live site par dikhane ke liye:

1. Table toolbar ya **Import / Export → Local Data & Storage** card me **⇧ Publish** button dabayein.
2. GitHub **Fine-grained Personal Access Token** enter karein:
   - GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
   - Repository access: **Only select repositories** → `ahsanali52022-afk/hub-pn-manager`.
   - Permissions → Repository permissions → **Contents: Read and write**.
3. **Publish to Live Site** dabayein. App GitHub Contents API se `data/published.json` read kar ke aap ke changes merge karta hai (naye local edits remote cells ko override karte hain, deletes union hote hain, added rows append hoti hain) aur `main` branch par commit karta hai. Conflict (409 / non-fast-forward) par ek dafa automatically retry hota hai. Network hiccup par requests 3 dafa retry hoti hain; agar PUT upload phir bhi fail ho to app automatically alternate GitHub Git Data API route (POST/PATCH) se commit karta hai.
4. Commit ke baad app raw.githubusercontent.com par naya `publishedAt` aane tak wait karta hai, phir aap ke personal local changes clear kar ke page reload karta hai — naya overlay sab visitors ko dikhne lagta hai.

Notes:
- Agar token permission error (403) aaye to Publish modal me **Download changes** button se local changes ki JSON patch file (`hubpn-local-changes-*.json`) save karein; admin usay `data/published.json` me merge kar ke live kar sakta hai.
- Token sirf `api.github.com` par bheja jata hai. "Remember token" tick karne par hi woh isi browser ke `localStorage` (`hubpn_publish_token`) me save hota hai — shared PC par tick na karein.
- Published added rows table me 🔒 **Published** lock ke sath purple highlight me aati hain aur **read-only** hoti hain (edit / delete nahi ho sakti; dashboard drill-down me bhi edit locked hai).
- Reset local changes aap ke personal changes clear karta hai magar published (shared) additions / deletes barqarar rehte hain.
- `data/published.json` schema: `{ version: 1, publishedAt, baseRows, added: [values[]...], edits: { "<baseRowIndex>": { "<colIndex>": "<value>" } }, deleted: [baseRowIndex...] }`. Formula columns added rows se strip kar ke publish hoti hain aur load par dobara calculate hoti hain.
- Boot par overlay `data/published.json` se load hota hai (GitHub Pages par pehle raw.githubusercontent.com se, phir relative path se); placeholder/khali file par koi overlay nahi lagta.

## Features

- **Poora `all` sheet table** — 255,618 rows × 71 columns, sheet order me:
  - Columns `A:BH` (60 columns, row index, CN, consignee, dates, amount, status, ageing, remarks, tracking fields, etc.)
  - Tracking columns `BO:BY` (11 columns: `CN, DispatchDate, ArrivalDate, CourierDate, DeliveryDate, Status, CourierCode, Courier, BagNo, Origin, Destination` — first 132,835 rows me filled)
  - Sheet ke 6 bilkul khali helper columns `BI:BN` skip kiye gaye hain.
- **Exact headers & values** — har column ka wahi header (duplicate names jaise `new cn`, `123`, `Origin`, `Destination`, `CourierCode`, `Courier`, `BagNo` bhi sheet ki tarah). Excel serial dates (`Booking Date`, `Pick Date`, `Last Activity`, `status check date`, `add`, `CourierDate`) readable ISO (`YYYY-MM-DD`) me convert ki gayi hain.
- **Live Excel formulas** — `all` sheet ki formulas JavaScript me live evaluate hoti hain:
  - Full-row auto columns: `C` (`CONCAT(B,",")`), `D` (`RIGHT(B,10)` — "new cn"), `E` (`CONCAT(D,",")`), `R`/`S` (`TEXT(Q,"mmm-yyyy")` / `TEXT(Q,"yyyy")`), `T` (`DAYS(NOW(),Q)`), `U` (`VLOOKUP(T,[1]Sheet2!M:N,2,0)`), `AB` (origin/city match), `AC` (type 2 leg), `AD` (`VLOOKUP(M,Sheet3!AH:AH,1,0)`), `AE`/`AF`/`AG`/`AH` (arrival date, days, jc status), `AI`/`AJ` (last-activity ageing + `Sheet3` lookup), `AK`, `AL`, `AN`, `AO` (amount type), `AP` (`ATEMPT` attempts), `BB` (`Sheet3` lookup), `BC`/`BD`/`BE`/`BF` (cross-row `D:D` / `BP:BP` lookups).
  - Formula rows: `AT` (tracking URL), `BH` (station lookup), `BP` (`RIGHT(BO,10)`), `BQ` (`TEXT(BS,"HH:MM")`) — base data me sirf unhi rows par jahan workbook me formula tha; naye / local rows par ye bhi hamesha auto calculate hote hain.
  - `NOW()` browser ki **current local date** se aati hai; is liye ageing/SLA/status wale columns har page load aur edit par live recalculate hote hain (workbook ke purane cached values se days barh sakte hain).
  - Formula cells modal me **ƒ** badge ke sath **read-only** hain; inputs edit karne par poora affected row + cross-row lookups foran recalc hote hain. Local (add/import) rows ki **tamam 30 formula columns** (incl. `D`, `E`, `AT`, `BH`, `BP`, `BQ`) save/import ke foran baad auto calculate ho kar IndexedDB me save hoti hain. Local rows me `D` `B` se derive hota hai aur `BO` khali ho to tracking `BP` ke liye `B` use hota hai.
  - Import/Update formula columns ignore karta hai (base formula cells lock hain; naye / existing local rows ki tamam 30 formulas khud calculate aur persist hoti hain). Export me calculated values jati hain.
  - **Lookup sheets** `data/sheets/` me original workbook names ke sath packaged hain: `Sheet3.json.gz` (full **Sheet3**), `Sheet2.json.gz`, `arival.json.gz`, `ATEMPT.json.gz`, aur external-link caches `ext1-Sheet2.json.gz` (`[1]Sheet2`), `ext3-Sheet3.json.gz` (`[3]Sheet3`), `ext6-Sheet1.json.gz` (packaged, not loaded). `manifest.json` details/list deta hai jo Help tab me bhi dikhti hai.
- **Search** — sab 71 columns par ek sath; multiple words likhein to sab words match hone zaroori hain (AND, kisi bhi column me).
- **Filters (multi-select)** — quick dropdowns (Status, Origin, Destination, Pick Month, Year, TYPE) aur on/off **Column filters** row (har column ke neeche us column ka multi-select value picker — search + checkboxes, `(blank)` bhi shamil). Ek column me multiple values OR, alag columns AND. Active filters removable chips me dikhte hain; "Clear filters" sab saaf kar deta hai.
- **Sort** — kisi bhi column header par click: ascending → descending → off.
- **Sticky columns** — pehla data column aur Actions column horizontally scroll karte waqt screen par fix rehte hain.
- **Columns chooser** — 71 me se koi bhi columns hide/show karein (All / None / Core presets, search ke sath). Selection browser me yaad rehti hai.
- **Add / Edit / Delete rows** — 71 fields ka form (dropdown suggestions ke sath; live formula fields ƒ read-only). **Table me kisi bhi row ki kisi bhi value par click karne se us row ka poora data modal me khul jata hai** (Edit / Del buttons bhi kaam karte hain); modal me tamam editable columns jaise `clarence`, `Remark a`, `clarence end` edit ho sakte hain. Local changes browser ki **IndexedDB** me save hote hain aur refresh ke baad bhi rehte hain. Edited rows amber, nayi (local) rows green dikhti hain. Add Row me index column (A) khud fill hota hai aur formula columns save par calculate hote hain.
- **Bulk Add from File** — CSV / TSV / TXT / Excel (`.xlsx`, `.xls`) / JSON file se hazaron rows ek sath naye records ke tor par add karein.
  - **Duplicate CN skip:** jis row ka CN (column B) pehle se table me maujood hai (base ya local rows me) ya file ke andar dobara aata hai, wo row skip ho jati hai; sirf nayi CNs add hoti hain. Result me `added` aur `skipped` rows ki ginti dikhti hai (blank CN wali rows skip nahi hotin).
  - Headers se **auto column mapping** (duplicate headers jaise do `new cn`, do `Origin`, `status`/`Status` bhi sahi map hote hain; har file column ka target manually change ho sakta hai; "Skip this column" option bhi hai).
  - Headerless files ke liye "First row contains column headers" uncheck karein (position ke mutabiq mapping).
  - Import se pehle **preview** aur progress bar.
- **Import & Update** — file ke records ko selectable match column (default **CN**, trailing comma/case ignore) se existing rows se match kar ke update karta hai, naye CN add karta hai. Options: "Only update existing rows", "Empty cells do not overwrite existing values", "Auto-fill empty index column (A)".
- **Export** — All rows ya current filtered result:
  - **CSV** (UTF-8 BOM, Excel-ready; full data ~113 MB, batched streaming)
  - **JSON backup** (re-importable via Import & Update)
  - **Excel (.xlsx)** (max 30,000 rows per export; bare data ke liye CSV use karein)
  - Modern browsers me export pehle native **Save As** dialog (`showSaveFilePicker`) kholta hai aur CSV/JSON batches seedha disk par stream hoti hain (bari files ke liye memory-friendly aur reliable). Save dialog cancel karne par kuch save nahi hota; picker support na hone par normal Blob download fallback chalta hai. Drill-down modal ka CSV download bhi isi streaming path ko use karta hai.
- **Reset local changes** — sab local add/edit/delete hata kar original `all` sheet data wapis aur formulas dobara live recalc.
- **Full Data Dashboard tab** — poori `all` sheet ka live dashboard (pure client-side SVG/CSS, koi external CDN nahi):
  - KPI cards: Total / Filtered Shipments, Unique CNs (+ tracking CNs), Total Amount, Deposit Received & Outstanding, Avg Amount / Row + max single, Tracked Shipments + DeliveryDate.
  - Status donut (top 9 + Other) with click/hover tooltips, monthly trend chart (Shipments / Amount toggle), top origins, top destinations, ageing buckets (live `NOW()`), top brands, top couriers, full status details table (shipments, share, amount, avg) with totals, aur Data Overview & Completeness (date ranges, year split, fill rates).
  - **INPROCESS COD DATA pivot table** — workbook `hub pn data` sheet wale pivot format me: `Count of cn`, Row Labels = `main station` (Column BB), month columns `Jan-2026` … `Dec-2026` (Column R Pick Month), status columns `AC, AR, DC, DP, FW, IT, NR, PN, RC, RO, SP, (blank), #N/A` (Column P in-process statuses), aur `Grand Total`. Default pivot Year 2026 (Column S); dashboard filters apply hote hain aur Year / Month filter se pivot year aur month columns live adjust hote hain. Blank / `#N/A` main station rows pivot ki tarah hidden hain. **Kisi bhi value / row label / Grand Total par click karne se drill-down modal khulta hai** jisme us cell ke underlying rows (CN, status, `clarence`, `Remark a`, `clarence end`, Pick Date/Month/Year, main station, C. CITY, Origin, Destination, Consignee, Booking Date, Amount, ageing, Courier) paging aur CSV download ke sath dikhte hain. Drill-down report me `clarence` (AQ), `Remark a` (AR) aur `clarence end` (AS) cells par click kar ke value seedha inline edit karein — **Enter = save**, **Esc = cancel**; save hone par main table, filters aur dashboard foran update hote hain aur change IndexedDB me persist rehta hai.
  - **Every value is clickable** — KPI cards, status donut slices + legend, monthly chart bars/labels + peak note, top origins / destinations / brands / couriers, ageing buckets (incl. Unknown), status details rows + Total, fill rates, data overview facts (rows, date ranges, year split links, amount range, deposit / tracking rows), aur brand/courier blank notes — click karne par us value ke matching rows usi drill-down modal me khulte hain (dashboard filters applied, paging, CSV download, aur `clarence` / `Remark a` / `clarence end` inline edit; published rows read-only).
  - **Multi-select full filters**: search all columns + Status, Origin, Destination, Pick Month, Year, TYPE, Brand, Ageing bucket, Pick Date from/to, Amount min/max, aur **All-column filters** (kisi bhi 71 columns par multi-select value picker — search ke sath, `(blank)` bhi shamil; ek column me multiple values OR, alag columns AND) — har filter har KPI, chart aur table par apply hota hai; active filter chips removable hain aur "Clear filters" sab reset karta hai. Badi value lists (jaise CN) safely first 300 shown values dikhati hain, search se narrow karein.
  - Local add / edit / delete aur reset dashboard par bhi reflect hote hain (IndexedDB data se live calculate hota hai).
- **Last Activity tab** — **SHIPMENTS NOT LIVE OVER THEN 03 DAYS** pivot ab `all` sheet database se live calculate hota hai (source: `all.bin.gz` + local add / edit / delete + published overlay; koi static pivot data nahi). Excel pivot format: `Count of cn`, Row Labels = Column BB main station (blank / #N/A hidden), Column Labels = Column AI l.a rang (`4 Days, 5 Days, 6  Days, 7 Days, 8 Days, 9- 10 Days, 11- 13 Days, 14- 15 Days, 15 Days Plus, #N/A`), Grand Total — status `CL` (closed) aur 0–3 days buckets exclude. Search box se stations filter hote hain (Grand Total visible stations ke mutabiq update) aur Export CSV current pivot deta hai. **Kisi bhi station / bucket cell / Grand Total par click karne se underlying live CN rows** usi drill-down modal me khulte hain (CN, status, Last Activity, l.a rang, `clarence`, `Remark a`, `clarence end`, Pick Date/Month/Year, main station, C. CITY, Origin, Destination, Consignee, Booking Date, Amount, ageing, Courier) — inline edit (Enter = save, Esc = cancel), paging aur CSV download ke sath; published rows read-only. Local edits / add / delete aur reset par pivot foran update hota hai.
- **No backend** — static files (GitHub Pages); koi login ya server nahi. Data browser me hi process hota hai.

## Local Run

`file://` se directly nahi chalega (browser fetch/DecompressionStream restrictions). Folder me simple HTTP server chalayein:

```powershell
cd hub-pn-manager
python -m http.server 8791
# browser me kholein: http://localhost:8791/
```

Pehli dafa `data/all.bin.gz` (~20.5 MB) + lookup sheets (`data/sheets/`, ~1.5 MB compressed) download, decompress aur live formula recalc hoti hai (kuch seconds; loader progress dikhata hai).

## GitHub Pages Deployment

Repo: `hub-pn-manager` (branch `main`, root folder). Ek dafa push hone ke baad:

```powershell
gh auth login
cd hub-pn-manager
git add -A
git commit -m "All sheet web app: live Excel formulas, lookup sheets (Sheet3), table tools"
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

- Lookup sheets (`Sheet3`, `Sheet2`, `arival `, `ATEMPT`, external caches) dobara generate karne ke liye:

```powershell
python scripts/build_sheets.py "E:\master hub pn 10-oct-26.xlsx"
```

  Ye `data/sheets/` me gzip JSON files + `manifest.json` banata hai. `Sheet3` apne original workbook name se scrape/load hoti hai; external caches `ext1-`, `ext3-`, `ext6-` prefix ke sath hain.

## Project Structure

```
index.html                   App shell (Table / Dashboard / Last Activity / Import-Export / Help tabs, modals)
css/style.css                Styling (sticky table, dashboard cards/charts, modals, formula badges, responsive)
js/engine.js                 Data engine: binary load, IndexedDB local store, filter/sort, bulk add/upsert, formula hooks
js/formulas.js               Live Excel formula engine + lookup sheet loader (Sheet3, arival, ATEMPT, external caches)
js/app.js                    UI wiring: table, search, filters, modals, import/export, mapping, formula read-only fields
js/dashboard.js              Full Data Dashboard: aggregation, full filters, KPI cards, SVG charts, tables, INPROCESS COD + Last Activity pivots
js/publish.js                Publish local changes to data/published.json via GitHub Contents API (+ overlay fetch/merge)
js/last_activity.js          Last Activity tab: live pivot rendering, search, CSV export, cell drill-down
vendor/xlsx.full.min.js      SheetJS CE 0.20.3 (Excel read/write, Apache-2.0)
data/all.bin.gz              Processed "all" sheet dataset (~20.5 MB)
data/info.json               Column stats (human readable)
data/last_activity.js        Old static Last Activity extraction (reference only; app live pivot use karta hai)
data/published.json          Shared published overlay (publish button se yahan commit hota hai; initial placeholder)
data/sheets/                 Lookup sheets (Sheet3.json.gz etc.) + manifest.json
scripts/build_data.py        Excel -> binary dataset builder
scripts/build_sheets.py      Excel -> lookup sheet gzip JSON builder
scripts/extract_last_activity.py  Last Activity extraction script
```

## Storage Details

- Base dataset immutable hai (`data/all.bin.gz`).
- Personal local additions / edits / deletes IndexedDB database `hubpn_all_v1` me save hote hain (stores: `rows`, `edits`, `deleted`, `meta`). Published added rows kabhi IndexedDB me write nahi hoti (`pub: true` in-memory only).
- Shared published changes `data/published.json` me rehte hain aur boot par base data ke upar apply hote hain (base edits base dictionaries me bake, deletes `pubDeleted`, added rows read-only local rows). Publish ke baad personal changes clear ho jate hain; Reset personal changes clear karta hai magar published overlay barqarar rehta hai.
- GitHub publish token (optional) sirf checkbox tick karne par `localStorage` key `hubpn_publish_token` me save hota hai.
- Dusre computer/browser par data le jane ke liye **Export → JSON backup** karein aur wahan **Import & Update** karein (ya CSV export bhi import ho sakta hai).

## Credits

- Excel parsing/writing in browser: [SheetJS Community Edition](https://sheetjs.com/) (`vendor/xlsx.full.min.js`, Apache-2.0).

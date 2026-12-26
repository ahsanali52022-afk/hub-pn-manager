# Hub PN COD Manager

A browser-based dashboard and record manager for the **Master Hub PN COD** data (`master hub pn 10-oct-26.xlsx`). No backend required — hosted as a static site on GitHub Pages.

**Live site:** https://ahsanali52022-afk.github.io/hub-pn-manager/

## Features

- **Dashboard**
  - KPI cards: total shipments, hubs, top hub, master record count
  - Monthly COD trend chart
  - Status breakdown donut with counts and percentages
  - Top 10 hubs bar chart
  - Hub-wise monthly matrix (heatmap, sortable, searchable)
  - Hub × Status matrix (heatmap, sortable, searchable)
- **Shipments (34,862 records)**
  - Search by CN, origin, destination, client, brand, remarks
  - Filters: status, origin, destination, brand, client, year, pick month, type
  - Pagination (10 / 25 / 50 / 100 per page)
  - Add / edit / delete records (saved in browser `localStorage` as a small change-log)
  - Export records to CSV (opens in Excel)
- **Import / Export**
  - Download records CSV, full JSON backup, and summary CSV
  - Import CSV or JSON (updates matching CN#, adds new CN#)
  - Reset to original dataset

## Data source

Extracted from `E:\master hub pn 10-oct-26.xlsx`:

| Sheet | Usage |
|---|---|
| `hub pn data` | Two pivot tables: Hub-wise monthly COD counts & Hub × Status counts |
| `refresh` | 34,853 CN-level shipment records |
| `master data` | 9 extra records merged in (status, final status, remarks, bag info) |

Generated data files:

- `data/summary.js` — dashboard pivot data (~15 KB)
- `data/records.js` — compact record dataset (~7.8 MB)

## Local run

Because the data is loaded via `<script>` tags, you can simply open `index.html` in a browser. For a local server:

```powershell
python -m http.server 8791
# open http://127.0.0.1:8791/
```

## Regenerate data from the Excel file

```powershell
python scripts/extract_data.py "E:\master hub pn 10-oct-26.xlsx"
```

Requires Python 3 with `openpyxl`.

## Project structure

```
index.html              Single-page app shell
css/style.css           Styling and responsive layout
js/app.js               Dashboard, filters, records CRUD, import/export
data/summary.js         Pivot summary data
data/records.js         Shipment records (compact arrays)
scripts/extract_data.py Excel → JS data extractor
```

## Deploy

Pushed to GitHub and served via GitHub Pages from the `main` branch root.

<script setup lang="ts">
// Hub PN Manager portal — the original All Sheet UI markup is kept with its
// element ids so the proven client-side engine (formulas, dashboard, pivots,
// import / export) runs unchanged. Data and working copies are loaded from the
// Laravel backend (see public/portal/js/*.js).
definePageMeta({ layout: false })

const config = useRuntimeConfig()
const auth = useAuth()
const baseURL = String(config.app.baseURL || '/')

const portalScripts = [
  `${baseURL}portal/vendor/xlsx.full.min.js`,
  `${baseURL}portal/js/engine.js?v=4`,
  `${baseURL}portal/js/formulas.js?v=4`,
  `${baseURL}portal/js/last_activity.js?v=4`,
  `${baseURL}portal/js/multiselect.js?v=4`,
  `${baseURL}portal/js/publish.js?v=4`,
  `${baseURL}portal/js/ip_summary.js?v=1`,
  `${baseURL}portal/js/app.js?v=4`,
  `${baseURL}portal/js/dashboard.js?v=4`,
]

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script')
    el.src = src
    el.async = false
    el.onload = () => resolve()
    el.onerror = () => reject(new Error(`Could not load ${src}`))
    document.head.appendChild(el)
  })
}

const signOut = () => {
  auth.logout()
}

onMounted(async () => {
  const apiBase = String(config.public.apiBase || '/api').replace(/\/+$/, '')

  ;(window as any).HUBPN = {
    apiBase,
    headers: () => ({ Authorization: `Bearer ${auth.token.value || ''}` }),
    onUnauthorized: () => {
      auth.clearAuth()
      window.location.assign(`${baseURL}login/`)
    },
  }

  try {
    for (const src of portalScripts) {
      await loadScript(src)
    }
  } catch (error) {
    console.error(error)
    const title = document.getElementById('loaderTitle')
    const msg = document.getElementById('loaderMsg')
    if (title) title.textContent = 'Failed to load the portal'
    if (msg) msg.textContent = error instanceof Error ? error.message : String(error)
  }
})
</script>

<template>

  <header class="topbar">
    <div class="container topbar-inner">
      <div class="brand">
        <div class="logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/>
          </svg>
        </div>
        <div>
          <h1>Hub PN Manager <span class="pill">ALL SHEET</span></h1>
          <p id="subtitle">Master table · loading…</p>
        </div>
      </div>
      <nav class="tabs" aria-label="Primary">
        <button class="tab active" data-view="table">Table</button>
        <button class="tab" data-view="dashboard">Dashboard</button>
        <button class="tab" data-view="lastactivity">Last Activity</button>
        <button class="tab" data-view="ipsummary">IP Summary</button>
        <button class="tab" data-view="data">Import / Export</button>
        <button class="tab" data-view="help">Help</button>
      </nav>
      <div class="topbar-actions">
        <span class="topbar-user" :title="auth.user.value?.email || ''">{{ auth.user.value?.name || 'Member' }}<em v-if="auth.isAdmin.value"> · Admin</em></span>
        <a class="topbar-link" :href="baseURL + 'settings/'" title="Leopards ERP, ECOM & LFS portal logins">⚙ Settings</a>
        <button class="topbar-link" type="button" @click="signOut">Sign out</button>
      </div>
    </div>
  </header>

  <main class="container wide">
    <!-- Loading overlay -->
    <div class="loader" id="loader">
      <div class="loader-box">
        <div class="spinner"></div>
        <h2 id="loaderTitle">Loading master table…</h2>
        <p id="loaderMsg">Fetching dataset…</p>
        <div class="progress"><div class="progress-bar" id="loaderBar"></div></div>
      </div>
    </div>

    <div id="appContent" hidden>
      <!-- ================= TABLE VIEW ================= -->
      <section class="view active" id="view-table">
        <article class="card table-card">
          <div class="toolbar">
            <div class="search-wrap">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>
              <input type="search" id="globalSearch" class="search-input" autocomplete="off" placeholder="Search all columns… CN, consignee, city, courier, status, remarks" />
              <button class="search-clear" id="searchClear" aria-label="Clear search" hidden>✕</button>
            </div>
            <div class="ms" id="qStatus"></div>
            <div class="ms" id="qOrigin"></div>
            <div class="ms" id="qDestination"></div>
            <div class="ms" id="qMonth"></div>
            <div class="ms" id="qYear"></div>
            <div class="ms" id="qType"></div>
            <button class="btn btn-ghost btn-sm" id="clearFiltersBtn">Clear filters</button>
            <button class="btn btn-sm" id="toggleColFiltersBtn" title="Show a filter box under every column header">Column filters</button>
            <button class="btn btn-sm" id="columnsBtn" title="Choose visible columns">Columns <span class="count-badge" id="columnsCount">71</span></button>
          </div>

          <div class="toolbar2">
            <div class="actions">
              <button class="btn btn-primary" id="addRowBtn">+ Add Row</button>
              <button class="btn" id="bulkAddBtn">⇪ Bulk Add from File</button>
              <button class="btn" id="importBtn">⇅ Import / Update</button>
              <button class="btn" id="exportBtn">⇩ Export</button>
            </div>
            <div class="actions">
              <button class="btn btn-sm btn-publish" id="publishBtn" title="Local changes ko live site par publish karein" disabled>⇧ Publish <span class="count-badge" id="publishCount">0</span></button>
              <button class="btn btn-sm btn-ghost" id="resetBtn" title="Discard local additions / edits / deletes">Reset local changes</button>
            </div>
          </div>

          <div class="chips" id="activeFilters" hidden></div>

          <div class="table-wrap" id="tableWrap">
            <table class="sheet-table" id="dataTable">
              <colgroup id="dataColgroup"></colgroup>
              <thead id="dataThead"></thead>
              <tbody id="dataTbody"></tbody>
            </table>
          </div>

          <div class="table-foot">
            <span class="muted" id="tableInfo">—</span>
            <div class="pager">
              <label class="muted pager-size">Rows
                <select id="pageSize" class="input input-sm">
                  <option value="25">25</option>
                  <option value="50" selected>50</option>
                  <option value="100">100</option>
                  <option value="200">200</option>
                </select>
              </label>
              <button class="btn btn-sm" id="firstPage" title="First page">«</button>
              <button class="btn btn-sm" id="prevPage">‹ Prev</button>
              <span id="pageNum" class="page-num">1 / 1</span>
              <button class="btn btn-sm" id="nextPage">Next ›</button>
              <button class="btn btn-sm" id="lastPage" title="Last page">»</button>
              <span class="pager-jump">Go to
                <input type="number" id="pageJump" class="input input-sm" min="1" value="1" />
              </span>
            </div>
          </div>
        </article>
      </section>

      <!-- ================= DASHBOARD VIEW ================= -->
      <section class="view" id="view-dashboard">
        <article class="card dash-hero">
          <div class="card-head">
            <div>
              <h2>Full Data Dashboard</h2>
              <p class="muted">Sheet <strong>all</strong> ke tamam rows (local add / edit / delete shamil) ka live summary — upar ke multi-select filters (kisi bhi column par) lagane par har KPI, chart aur table foran update hota hai. <strong>Kisi bhi value par click karein</strong> us ke matching rows drill-down modal me dekhne ke liye.</p>
              <p class="muted" id="dashUpdated">Dashboard loading…</p>
            </div>
            <div class="card-actions dash-actions">
              <span class="pill dash-pill" id="dashRowsBadge">—</span>
              <button class="btn btn-sm" id="dashRefreshBtn" type="button">↻ Refresh</button>
            </div>
          </div>

          <div class="dash-filters" id="dashFilters">
            <div class="dash-f-search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>
              <input type="search" id="dashSearch" class="input" autocomplete="off" placeholder="Search all columns… CN, consignee, city, courier, status, remarks" />
            </div>
            <div class="ms" id="dashFStatus"></div>
            <div class="ms" id="dashFOrigin"></div>
            <div class="ms" id="dashFDest"></div>
            <div class="ms" id="dashFMonth"></div>
            <div class="ms" id="dashFYear"></div>
            <div class="ms" id="dashFType"></div>
            <div class="ms" id="dashFBrand"></div>
            <div class="ms" id="dashFAgeing"></div>
          </div>
          <div class="dash-filters dash-filters-2">
            <label class="dash-date">Pick Date from
              <input type="date" id="dashFFrom" class="input input-sm" />
            </label>
            <label class="dash-date">to
              <input type="date" id="dashFTo" class="input input-sm" />
            </label>
            <label class="dash-date">Amount ≥
              <input type="number" id="dashFMinAmt" class="input input-sm" min="0" step="any" placeholder="0" />
            </label>
            <label class="dash-date">Amount ≤
              <input type="number" id="dashFMaxAmt" class="input input-sm" min="0" step="any" placeholder="any" />
            </label>
            <button class="btn btn-sm btn-ghost" id="dashClearBtn" type="button">Clear filters</button>
          </div>
          <div class="dash-col-filters" id="dashColFiltersWrap">
            <div class="dash-col-bar">
              <span class="dash-col-title">All-column filters</span>
              <select id="dashColSelect" class="input input-sm" title="Choose any column to filter"><option value="">Choose any column…</option></select>
              <button class="btn btn-sm" id="dashColAddBtn" type="button">+ Add column filter</button>
              <span class="muted dash-col-hint">Kisi bhi column par multi-select — ek column me multiple values (OR), alag columns (AND).</span>
            </div>
            <div class="dash-col-list" id="dashColFilters" hidden></div>
          </div>
          <div class="chips" id="dashChips" hidden></div>
          <p class="muted dash-filtered-info" id="dashFilteredInfo"></p>
        </article>

        <div class="kpis dash-kpis" id="dashKpis"></div>

        <div class="dash-grid dash-grid-wide">
          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Status Breakdown</h2>
                <p class="muted">Column P · status · top 9 + Other</p>
              </div>
            </div>
            <div class="dash-donut-wrap">
              <div class="dash-donut" id="dashStatusDonut"></div>
              <div class="dash-legend" id="dashStatusLegend"></div>
            </div>
          </article>

          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Monthly Trend</h2>
                <p class="muted">Column R · Pick Month (live formula)</p>
              </div>
              <div class="dash-toggle-group" role="group" aria-label="Monthly chart metric">
                <button type="button" class="dash-toggle active" data-dash-metric="count">Shipments</button>
                <button type="button" class="dash-toggle" data-dash-metric="amount">Amount</button>
              </div>
            </div>
            <div class="dash-chart" id="dashMonthlyChart"></div>
            <p class="muted dash-chart-note" id="dashMonthlyNote"></p>
          </article>
        </div>

        <article class="card dash-card dash-pivot-card">
          <div class="card-head">
            <div>
              <h2>INPROCESS COD DATA</h2>
              <p class="muted" id="dashPivotNote">Excel pivot format · Count of cn · main station × Pick Month / status</p>
            </div>
            <span class="pill dash-pill" id="dashPivotBadge">—</span>
          </div>
          <div class="table-wrap dash-pivot-wrap">
            <table class="dash-pivot-table" id="dashPivotTable" aria-label="INPROCESS COD DATA pivot table"></table>
          </div>
        </article>

        <div class="dash-grid dash-grid-3">
          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Top Origins</h2>
                <p class="muted" id="dashOriginsNote">Column F · Origin</p>
              </div>
            </div>
            <div class="dbar-list" id="dashOrigins"></div>
          </article>

          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Top Destinations</h2>
                <p class="muted" id="dashDestinationsNote">Column G · Destination</p>
              </div>
            </div>
            <div class="dbar-list" id="dashDestinations"></div>
          </article>

          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Ageing Distribution</h2>
                <p class="muted" id="dashAgeingNote">Column T · ageing</p>
              </div>
            </div>
            <div class="dbar-list" id="dashAgeing"></div>
          </article>
        </div>

        <div class="dash-grid dash-grid-2">
          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Top Brands</h2>
                <p class="muted" id="dashBrandsNote">Column O · BRAND · top 10</p>
              </div>
            </div>
            <div class="dbar-list" id="dashBrands"></div>
          </article>

          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Top Couriers</h2>
                <p class="muted" id="dashCouriersNote">Column Z · Courier · top 10</p>
              </div>
            </div>
            <div class="dbar-list" id="dashCouriers"></div>
          </article>
        </div>

        <div class="dash-grid dash-grid-wide">
          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Status Details</h2>
                <p class="muted">Har status ke shipments, share aur amount</p>
              </div>
            </div>
            <div class="table-wrap dash-table-wrap">
              <table class="data-table simple dash-status-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th class="num">Shipments</th>
                    <th class="num">Share</th>
                    <th class="num">Amount (Rs)</th>
                    <th class="num">Avg / Row</th>
                  </tr>
                </thead>
                <tbody id="dashStatusTable">
                  <tr><td colspan="5" class="muted" style="text-align:center;padding:18px">Loading…</td></tr>
                </tbody>
              </table>
            </div>
          </article>

          <article class="card dash-card">
            <div class="card-head">
              <div>
                <h2>Data Overview &amp; Completeness</h2>
                <p class="muted">Key facts aur columns ki fill rate (filtered rows par)</p>
              </div>
            </div>
            <div class="dash-fill-grid" id="dashFillRates"></div>
            <div class="dash-facts" id="dashFacts"></div>
          </article>
        </div>
      </section>

      <!-- ================= IMPORT / EXPORT VIEW ================= -->
      <section class="view" id="view-data">
        <div class="grid-2">
          <article class="card">
            <div class="card-head">
              <div>
                <h2>Bulk Add from File</h2>
                <p class="muted">CSV, Excel (.xlsx/.xls) ya JSON file se naye records ek sath (bulk) add karein.</p>
              </div>
            </div>
            <div class="btn-row">
              <button class="btn btn-primary" id="bulkAddBtn2">Choose File &amp; Bulk Add</button>
            </div>
            <ul class="info-list">
              <li>File ke rows table me <strong>naye records</strong> ke tor par add hote hain.</li>
              <li><strong>Duplicate CN skip:</strong> jis row ka CN (column B) pehle se table me maujood hai — ya file me dobara aata hai — wo row automatically skip ho jati hai; sirf nayi CNs add hoti hain. (Bina CN wali rows add hoti hain.)</li>
              <li>Headers auto-detect hote hain; import se pehle column mapping check / change kar sakte hain.</li>
              <li><strong>Formula columns</strong> (ƒ) import file se ignore hote hain — naye rows ki tamam 30 formulas (incl. <code>D</code>, <code>E</code>, <code>AT</code>, <code>BH</code>, <code>BP</code>, <code>BQ</code>) save/import ke foran baad live calculate aur persist hoti hain.</li>
              <li>Bulk add ke baad <strong>Export</strong> se backup zaroor le lein.</li>
            </ul>
          </article>

          <article class="card">
            <div class="card-head">
              <div>
                <h2>Import &amp; Update</h2>
                <p class="muted">File ke records ko CN ke mutabiq existing rows me update karein, naye CN add karein.</p>
              </div>
            </div>
            <div class="btn-row">
              <button class="btn btn-primary" id="importBtn2">Choose File &amp; Import</button>
            </div>
            <ul class="info-list">
              <li>Matching CN wali rows update hoti hain, baqi nayi rows add hoti hain.</li>
              <li>Import mode me "Only update existing rows" bhi choose kar sakte hain.</li>
              <li><strong>Formula columns</strong> (ƒ) base rows ke liye ignore hote hain (locked formula cells); naye / local rows ki formulas khud recalculate hoti hain.</li>
              <li>CSV, Excel aur JSON (.json) teeno formats supported hain.</li>
            </ul>
          </article>
        </div>

        <div class="grid-2">
          <article class="card">
            <div class="card-head">
              <div>
                <h2>Export Data</h2>
                <p class="muted">Poora table ya current search / filter ka result download karein.</p>
              </div>
            </div>
            <div class="btn-row">
              <button class="btn btn-primary" id="exportBtn2">Open Export Options</button>
              <button class="btn" id="exportCsvQuick">Quick CSV (All Rows)</button>
            </div>
            <ul class="info-list">
              <li><strong>CSV</strong> — Excel me directly khulti hai (UTF-8, commas/special characters safe).</li>
              <li><strong>Excel (.xlsx)</strong> — filtered / chhote data ke liye best (bara data CSV me export karein).</li>
              <li><strong>JSON</strong> — backup / dobara import karne ke liye.</li>
              <li>Export me aap ke local changes (add / edit / delete) shamil hote hain.</li>
              <li>Bari CSV/JSON files <strong>Save As</strong> dialog se seedha disk par likhi jati hain (streaming) — 100+ MB files bhi save hoti hain. Purane browsers me normal download fallback chalta hai.</li>
            </ul>
          </article>

          <article class="card">
            <div class="card-head">
              <div>
                <h2>Local Data &amp; Storage</h2>
                <p class="muted">Aap ki tabdeeliyan aap ke account ke sath Laravel server par save hoti hain.</p>
              </div>
            </div>
            <div class="btn-row">
              <button class="btn btn-publish" id="publishBtn2" title="Local changes ko live site par publish karein" disabled>⇧ Publish Local Changes</button>
              <button class="btn btn-danger" id="resetBtn2">Reset to Original Data</button>
            </div>
            <ul class="info-list">
              <li>Original dataset Laravel API ke through load hota hai — <strong>all</strong> ka exact data.</li>
              <li>Add / edit / delete / import sab aap ke account ki working copy me save hote hain (Laravel backend + browser cache) — refresh ya doosre computer par bhi milte hain.</li>
              <li><strong>Publish</strong> daba kar apni working copy shared sheet me merge + publish karein — phir sab members ko live portal par woh changes nazar aayenge (shared, read-only rows).</li>
              <li>Dusre computer par le jane ke liye <strong>Export JSON / CSV</strong> karein aur wahan <strong>Import</strong> karein.</li>
              <li>Reset karne se aap ke personal local changes hat jate hain aur original <strong>all</strong> sheet data wapis aa jata hai; published (shared) rows barqarar rehti hain.</li>
            </ul>
          </article>
        </div>
      </section>

      <!-- ================= HELP VIEW ================= -->
      <section class="view" id="view-help">
        <article class="card">
          <div class="card-head">
            <div>
              <h2>About this app</h2>
              <p class="muted">Sheet <strong>all</strong> — <span id="helpSource">master hub pn 10-oct-26.xlsx</span></p>
            </div>
          </div>
          <ul class="info-list">
            <li>This web app reproduces the <strong>all</strong> sheet as a searchable, editable table — every populated column of the sheet is included with the same header names and row values.</li>
            <li>Sheet range <code>A1:BY255619</code>: left table <code>A:BH</code> (60 columns, 255,618 data rows) plus tracking columns <code>BO:BY</code> (11 columns, filled for the first 132,836 rows). Six completely empty helper columns <code>BI:BN</code> are skipped.</li>
            <li>Date-formatted cells (Booking Date, Pick Date, Last Activity, arrival date, add, CourierDate) are converted from Excel serial numbers to <code>YYYY-MM-DD</code> for readability.</li>
            <li><strong>Search</strong> works across all columns at once; combine multiple words (all words must match, in any column). Table ke quick dropdowns aur <em>Column filters</em> row me har filter <strong>multi-select</strong> hai (value picker me search + checkboxes) — ek column me multiple values OR, alag columns AND. <em>Column filters</em> button dabane par har column header ke neeche us column ka multi-select filter khul jata hai.</li>
            <li><strong>Click any column header</strong> to sort (ascending / descending). Horizontal scroll karein — pehle columns screen par fix rehte hain.</li>
            <li><strong>Click any table value</strong> — kisi bhi row ki kisi bhi cell par click karne se us row ka poora data row modal me khul jata hai. Wahan se saare editable columns (jaise <code>clarence</code>, <code>Remark a</code>, <code>clarence end</code>) edit kar ke Save karein; Edit / Del buttons bhi kaam karte hain.</li>
            <li><strong>Add Row</strong> / <strong>Edit</strong> / <strong>Delete</strong> local changes hain; <strong>Bulk Add from File</strong> se CSV / Excel / JSON ke records ek sath add hote hain. Bulk Add me jo CN (column B) pehle se table me maujood hai ya file ke andar duplicate hai, wo rows skip ho jati hain — result me added aur skipped rows ki ginti dikhti hai.</li>
            <li><strong>Import &amp; Update</strong> file ke CN ko existing rows se match kar ke update karta hai aur naye CN add karta hai.</li>
            <li><strong>Export</strong> - CSV (full / filtered), Excel (filtered / up to 30,000 rows), JSON backup. Bari files native <strong>Save As</strong> dialog ke zariye stream ho kar disk par save hoti hain; picker support na hone par normal download fallback chalta hai.</li>
            <li><strong>Live Excel formulas</strong> — <code>C, D, E, R, S, T, U, AB, AC, AD, AE, AF, AG, AH, AI, AJ, AK, AL, AN, AO, AP, BB, BC, BD, BE, BF</code> har row par live calculate hote hain; <code>AT, BH, BP, BQ</code> base sheet ki formula rows par live hain aur naye / local rows par hamesha auto calculate hote hain. Formula cells header/modal me <span class="f-fx">ƒ</span> se mark hote hain aur edit modal me locked (read-only) rehte hain. Inputs (Pick Date, status, TYPE, C. CITY, Booking/Last Activity, amounts, etc.) edit karne par formulas foran recalculate hote hain. <span id="helpFormulaStatus" class="muted">loading…</span></li>
            <li><strong>NOW() live hai</strong> — ageing, SLA, status dates har baar page load / recalc par current local date (<code>NOW()</code>) se calculate hote hain, is liye excel ke purane cached values se ageing har roz barhti hai.</li>
            <li><strong>Local rows (add / import)</strong> — tamam 30 formula columns (incl. <code>D</code>, <code>E</code>, <code>AT</code>, <code>BH</code>, <code>BP</code>, <code>BQ</code>) khud auto calculate ho kar aap ki working copy me save hoti hain; <code>A</code> index auto-number hota hai. Local row me <code>D</code> <code>B</code> se derive hota hai aur <code>BO</code> khali ho to tracking formulas ke liye <code>B</code> use hota hai. Base rows par formula cells edit nahi hoti.</li>
            <li><strong>Publish (shared updates)</strong> — jab aap ke paas personal local changes hon (add / edit / delete), <strong>Publish</strong> button dabayein. Laravel backend aap ke changes ko shared published overlay me merge karta hai (naye edits override, deletes union, added rows append); phir tamam members ko woh changes dikhte hain. Publish ke liye kisi GitHub token ki zaroorat nahi — sirf portal me signed in hona chahiye. Publish ke baad aap ke personal changes clear ho jate hain; published added rows table me lock icon ke sath <strong>read-only</strong> hoti hain (edit / delete nahi ho sakti) aur Reset par bhi barqarar rehti hain.</li>
            <li><strong>Dashboard</strong> tab - poori <code>all</code> sheet ka live dashboard: KPI cards (shipments, unique CNs, total amount, deposit, average, tracked), status donut, monthly trend (Shipments / Amount), <strong>INPROCESS COD DATA</strong> pivot table (Excel format: <code>Count of cn</code>, Row Labels = main station BB, Jan-2026..Dec-2026 months, in-process statuses AC, AR, DC, DP, FW, IT, NR, PN, RC, RO, SP, (blank), #N/A, Grand Total; default Year 2026, dashboard filters ke sath live update; kisi bhi number, row label ya Grand Total par click karne par us ke underlying rows ek drill-down modal me khulte hain — paging aur CSV download ke sath; drill-down report me <code>clarence</code> (AQ), <code>Remark a</code> (AR) aur <code>clarence end</code> (AS) columns par click kar ke values seedha inline edit karein — Enter = save, Esc = cancel, aur change table + dashboard dono me live update hota hai), top origins, destinations, ageing buckets, brands, couriers, status details table aur data completeness/fill rates. Dashboard par <strong>multi-select full filters</strong> (search all columns, status, origin, destination, pick month, year, TYPE, brand, ageing bucket, pick date range, amount range, aur <strong>All-column filters</strong> — kisi bhi 71 columns par multi-select values; ek column me multiple values OR, alag columns AND) lagte hain aur har KPI/chart/table filtered data par update hota hai. Local add/edit/delete bhi shamil hote hain. <strong>Dashboard ki har value clickable hai</strong> — KPI cards, status donut slices/legend, monthly chart bars/labels, top origins / destinations / brands / couriers, ageing buckets, status details rows, fill rates, data overview facts aur pivot — click karne par us value ke matching rows usi drill-down modal me khulte hain (dashboard filters applied, paging, CSV download, aur <code>clarence</code> / <code>Remark a</code> / <code>clarence end</code> inline edit; published rows read-only).</li>
            <li><strong>Last Activity</strong> tab - <strong>SHIPMENTS NOT LIVE OVER THEN 03 DAYS</strong> pivot ab <code>all</code> sheet database se live calculate hota hai (source: <code>all.bin.gz</code> + local add / edit / delete + published overlay; koi static pivot data nahi). Excel pivot format: <code>Count of cn</code>, Row Labels = Column BB main station (blank / #N/A hidden), Column Labels = Column AI l.a rang (<code>4 Days, 5 Days, 6  Days, 7 Days, 8 Days, 9- 10 Days, 11- 13 Days, 14- 15 Days, 15 Days Plus, #N/A</code>), Grand Total. Status <code>CL</code> (closed) aur 0–3 days buckets exclude hain. Search box se stations filter karein (Grand Total visible stations ke mutabiq update hota hai) aur Export CSV se current pivot download karein. Kisi bhi station, bucket cell ya Grand Total par click karne se underlying live rows usi drill-down modal me khulte hain (status, Last Activity, l.a rang, clarence / Remark a / clarence end inline edit, paging + CSV download; published rows read-only). Local edits / add / delete aur reset par pivot foran live update hota hai.</li>
            <li>Data Laravel API se load hota hai aur portal sign-in ke sath protected hai — standalone par apna account, bhu.twobros.pk par hub account.</li>
          </ul>
        </article>
        <article class="card">
          <div class="card-head">
            <div>
              <h2>Lookup sheets (formulas ke liye)</h2>
              <p class="muted">Workbook ki lookup sheets original names ke sath <code>data/sheets/</code> me packaged hain — <code>Sheet3</code> apne hi workbook name se load hoti hai.</p>
            </div>
          </div>
          <ul class="info-list" id="helpLookupSheets">
            <li class="muted">Loading info…</li>
          </ul>
          <ul class="info-list">
            <li><code>Sheet3.json.gz</code> = original <strong>Sheet3</strong> (AD, AI, AN, BB formulas); same-workbook <code>Sheet2</code>, <code>arival </code>, <code>ATEMPT</code> bhi unke original names se hain.</li>
            <li><code>ext1-Sheet2.json.gz</code> / <code>ext3-Sheet3.json.gz</code> = workbook ke cached external links <code>[1]Sheet2</code> aur <code>[3]Sheet3</code> (U, AS, BH, AL formulas). <code>ext6-Sheet1.json.gz</code> packaged hai magar load nahi hota (sirf 9 stray rows me use hota tha).</li>
            <li>Sheet <code>all</code> ke inputs badalne par VLOOKUP / IF / DAYS / TEXT / RIGHT / CONCAT / IFERROR live evaluate hote hain; lookup files dubara generate karne ke liye <code>python scripts/build_sheets.py "path\to\workbook.xlsx"</code> chalayein.</li>
          </ul>
        </article>
        <article class="card">
          <div class="card-head">
            <div>
              <h2>Column guide (key columns)</h2>
              <p class="muted">Sheet column letters are shown in each header tooltip and in the Columns dialog.</p>
            </div>
          </div>
          <div class="table-wrap" style="max-height:none">
            <table class="data-table simple">
              <thead><tr><th>Column</th><th>Header</th><th>Description</th></tr></thead>
              <tbody>
                <tr><td>A</td><td>0</td><td>Row index (Sr#) — auto-filled for newly added rows</td></tr>
                <tr><td>B / C / D / E</td><td>cn / cn, / new cn / new cn</td><td>CN number (with trailing comma variants and 10-digit short CN)</td></tr>
                <tr><td>F / G</td><td>Origin / Destination</td><td>Origin and destination city / hub</td></tr>
                <tr><td>H / I</td><td>Consignee / Consignee Address</td><td>Receiver name and address</td></tr>
                <tr><td>J / K</td><td>Booking Date / Amount</td><td>Booking date and COD amount</td></tr>
                <tr><td>L / M / N / O</td><td>Deposit Received / shipper A/C / SHIPPER / BRAND</td><td>Shipper and brand details</td></tr>
                <tr><td>P</td><td>status</td><td>Current shipment status (DP, RO, NR, AC, …)</td></tr>
                <tr><td>Q / R / S / T / U</td><td>Pick Date / Pick Month / Year / ageing / ageing 2</td><td>Pickup and ageing details</td></tr>
                <tr><td>V / W / X / Y / Z / AA</td><td>Last Activity / C. CITY / TYPE / CourierCode / Courier / BagNo</td><td>Last activity date, city, type, courier &amp; bag</td></tr>
                <tr><td>AB / AC</td><td>REGIN / type 2</td><td>Region and shipment leg type</td></tr>
                <tr><td>AD … BB</td><td>Top shipments, arrival ageing, arrival datde, ar days, jc status, l.a rang, last activity age, shipment SLA, Critical Clients, sla, shipment type, AMOUNT, NUM OF ATTEMPT, clarence, Remark a, clarence end, remarks, status check date, RD remarks, MEATING REMARKS, bag arrival date, email date, MEATING REMARKS 2, zain file, main station</td><td>Derived tracking / follow-up columns (same as sheet)</td></tr>
                <tr><td>BC / BD / BE / BF</td><td>321 / 123 / 789 / short cn</td><td>Live formula helper columns (VLOOKUP D/BP, D=BP, RIGHT(D,10))</td></tr>
                <tr><td>BG / BH</td><td>add / 123</td><td>Added date and station lookup (BH live formula on formula rows)</td></tr>
                <tr><td>BO … BY</td><td>CN, DispatchDate, ArrivalDate, CourierDate, DeliveryDate, Status, CourierCode, Courier, BagNo, Origin, Destination</td><td>Right-side tracking columns (filled for the first 132,836 rows)</td></tr>
              </tbody>
            </table>
          </div>
        </article>
      </section>

      <!-- ================= LAST ACTIVITY VIEW ================= -->
      <section class="view" id="view-lastactivity">
        <article class="card">
          <div class="card-head">
            <div>
              <h2>Last Activity — SHIPMENTS NOT LIVE OVER THEN 03 DAYS</h2>
              <p class="muted">Live <strong>all</strong> sheet database se calculate (local add / edit / delete + published overlay shamil) — <span id="lastActivityMeta">loading…</span></p>
            </div>
            <div class="card-actions">
              <button class="btn btn-sm" id="lastActivityRefreshBtn" type="button">↻ Refresh</button>
              <button class="btn btn-ghost" id="lastActivityExportBtn" type="button">Export CSV</button>
            </div>
          </div>
          <div class="toolbar" style="margin-bottom:12px;">
            <div class="search-box" style="max-width:420px;flex:1;">
              <input type="text" id="lastActivitySearch" placeholder="Search station / hub..." />
            </div>
            <div class="toolbar-right">
              <span class="muted" id="lastActivityShowing"></span>
            </div>
          </div>
          <div class="table-wrap dash-pivot-wrap">
            <table class="dash-pivot-table" id="lastActivityTable" aria-label="Last Activity pivot table">
              <thead id="lastActivityHead"></thead>
              <tbody id="lastActivityBody">
                <tr><td class="muted" style="padding:18px;text-align:center;">Loading…</td></tr>
              </tbody>
            </table>
          </div>
          <p class="muted" id="lastActivityNote" style="margin-top:10px;font-size:12px;">
            Count of cn · Row Labels = Column BB main station · Column Labels = Column AI l.a rang (4 Days se 15 Days Plus + #N/A; 0–3 days excluded) · status CL (closed) excluded · kisi bhi value / station / Grand Total par click karein us ke underlying live rows dekhne ke liye (paging, CSV download, inline edit).
          </p>
        </article>
      </section>

      <!-- ================= IP SUMMARY (MULTAN / MUX) VIEW ================= -->
      <section class="view" id="view-ipsummary">
        <article class="card">
          <div class="card-head">
            <div>
              <h2>Hub Pending — IP Summary (Multan / MUX Zone)</h2>
              <p class="muted">
                Leopards ECOM Admin
                <a href="https://ecomadmin.leopardscourier.com/hub_pending/ip_summary" target="_blank" rel="noopener">Hub Pending → IP Summary</a>
                report ka fresh export (region <strong>CENTRAL</strong>, zone <strong>MUX</strong>, current year, saare statuses) download kar ke database me save karta hai.
                ECOM login <a :href="baseURL + 'settings/'">Settings</a> me save karein.
              </p>
              <p class="muted" id="ipSummaryMeta">Loading saved report…</p>
            </div>
            <div class="card-actions">
              <button class="btn btn-primary" id="ipSummaryFetchBtn" type="button">⟳ Get fresh Multan report</button>
              <button class="btn btn-sm" id="ipSummaryRefreshBtn" type="button">↻ Refresh</button>
              <a class="btn btn-sm" :href="baseURL + 'settings/'" title="Leopards ERP, ECOM & LFS portal logins">⚙ ECOM &amp; LFS settings</a>
            </div>
          </div>

          <div class="ip-msg" id="ipSummaryMsg" hidden></div>
          <div class="ip-status-row" id="ipSummaryStatus"></div>
          <div class="ip-kpis" id="ipSummaryKpis"></div>

          <div class="ip-summary-grid">
            <article class="card dash-card">
              <div class="card-head">
                <div>
                  <h2>Final Status Breakdown</h2>
                  <p class="muted">Saved report rows grouped by <code>Final_Status</code></p>
                </div>
              </div>
              <div class="table-wrap dash-table-wrap">
                <table class="data-table simple">
                  <thead>
                    <tr>
                      <th>Final Status</th>
                      <th class="num">CNs</th>
                      <th class="num">COD Amount (Rs)</th>
                    </tr>
                  </thead>
                  <tbody id="ipSummaryStatusBody">
                    <tr><td colspan="3" class="muted" style="text-align:center;padding:18px">Loading…</td></tr>
                  </tbody>
                </table>
              </div>
            </article>

            <article class="card dash-card">
              <div class="card-head">
                <div>
                  <h2>Top Cities</h2>
                  <p class="muted">Saved report rows grouped by <code>Current_City</code></p>
                </div>
              </div>
              <div class="table-wrap dash-table-wrap">
                <table class="data-table simple">
                  <thead>
                    <tr>
                      <th>City</th>
                      <th class="num">CNs</th>
                    </tr>
                  </thead>
                  <tbody id="ipSummaryCityBody">
                    <tr><td colspan="2" class="muted" style="text-align:center;padding:18px">Loading…</td></tr>
                  </tbody>
                </table>
              </div>
            </article>
          </div>

          <p class="muted" style="margin-top:12px;font-size:12px;">
            Fresh report ECOM portal par generate hoti hai (2–5 minute). Button dabane ke baad page khula rakhein — status khud “Saved” ho jayega aur summary database se update ho jayegi.
          </p>
        </article>
      </section>
    </div>
  </main>

  <footer class="footer">
    <div class="container wide footer-inner">
      <span id="footerSource">Source: master hub pn 10-oct-26.xlsx · sheet "all"</span>
      <span id="footerMeta"></span>
    </div>
  </footer>

  <!-- ================= ROW MODAL ================= -->
  <div class="modal-backdrop" id="rowModal" hidden>
    <div class="modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="rowModalTitle">
      <div class="modal-head">
        <h3 id="rowModalTitle">Add Row</h3>
        <button class="icon-btn" id="rowModalClose" aria-label="Close">✕</button>
      </div>
      <form id="rowForm">
        <div class="modal-body modal-scroll">
          <p class="hint" id="rowModalHint"></p>
          <div class="form-grid form-grid-3" id="rowFormGrid"></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" id="rowModalCancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="rowModalSave">Save Row</button>
        </div>
      </form>
    </div>
  </div>

  <!-- ================= IMPORT MODAL ================= -->
  <div class="modal-backdrop" id="importModal" hidden>
    <div class="modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="importTitle">
      <div class="modal-head">
        <h3 id="importTitle">Bulk Add from File</h3>
        <button class="icon-btn" id="importClose" aria-label="Close">✕</button>
      </div>
      <div class="modal-body modal-scroll">
        <p class="hint" id="importModeDesc"></p>

        <div class="dropzone" id="importDropzone">
          <input type="file" id="importFileInput" accept=".csv,.tsv,.txt,.xlsx,.xls,.json,text/csv,application/json" hidden />
          <div class="dz-icon">⇪</div>
          <div>
            <strong id="importDzTitle">Choose a file or drop it here</strong>
            <p class="muted">CSV, TSV, Excel (.xlsx / .xls) or JSON — max recommended ~50,000 rows per import</p>
          </div>
          <button type="button" class="btn btn-primary" id="importChooseBtn">Choose File</button>
        </div>
        <div class="file-info" id="importFileInfo" hidden></div>

        <div class="import-options" id="importOptions" hidden>
          <label class="check"><input type="checkbox" id="importHeader" checked /> First row contains column headers</label>
          <label class="check" id="importMatchWrap"><span>Match existing rows by</span>
            <select id="importMatchCol" class="input input-sm"></select>
          </label>
          <label class="check" id="importNoNewWrap"><input type="checkbox" id="importNoNew" /> Only update existing rows (skip new rows)</label>
          <label class="check" id="importKeepEmptyWrap"><input type="checkbox" id="importKeepEmpty" checked /> Empty cells in file do not overwrite existing values</label>
          <label class="check" id="importAutoIndexWrap"><input type="checkbox" id="importAutoIndex" checked /> Auto-fill empty index column (A)</label>
        </div>
        <p class="hint">ƒ Formula columns file se ignore hoti hain: base rows ke formula cells locked hain, aur naye / local rows ki tamam 30 formulas (incl. D, E, AT, BH, BP, BQ) khud calculate aur persist hoti hain.</p>

        <div id="importMapSection" hidden>
          <div class="section-head">
            <h4>Column mapping <span class="muted" id="importMapCount"></span></h4>
            <button type="button" class="btn btn-sm btn-ghost" id="importAutoMapBtn">Auto-map by header names</button>
          </div>
          <div class="table-wrap map-wrap">
            <table class="data-table simple" id="importMapTable">
              <thead><tr><th>File column</th><th>Sample value</th><th>→ Sheet column</th></tr></thead>
              <tbody></tbody>
            </table>
          </div>
        </div>

        <div id="importPreviewSection" hidden>
          <div class="section-head"><h4>Preview <span class="muted" id="importPreviewCount"></span></h4></div>
          <div class="table-wrap preview-wrap" id="importPreviewWrap"></div>
        </div>

        <div id="importProgressWrap" hidden>
          <div class="progress"><div class="progress-bar" id="importProgressBar"></div></div>
          <p class="muted" id="importProgressText"></p>
        </div>
        <div id="importMsg" class="msg"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" id="importCancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="importGoBtn" disabled>Import Rows</button>
      </div>
    </div>
  </div>

  <!-- ================= EXPORT MODAL ================= -->
  <div class="modal-backdrop" id="exportModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="exportTitle">
      <div class="modal-head">
        <h3 id="exportTitle">Export Data</h3>
        <button class="icon-btn" id="exportClose" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-block">
          <h4>What to export</h4>
          <label class="radio"><input type="radio" name="exportScope" value="all" checked /> <span>All rows <b id="exportAllCount">—</b></span></label>
          <label class="radio"><input type="radio" name="exportScope" value="filtered" /> <span>Current filtered result <b id="exportFilteredCount">—</b></span></label>
        </div>
        <div class="form-block">
          <h4>Format</h4>
          <label class="radio"><input type="radio" name="exportFormat" value="csv" checked /> <span><b>CSV</b> — opens in Excel, Google Sheets, etc.</span></label>
          <label class="radio"><input type="radio" name="exportFormat" value="xlsx" /> <span><b>Excel (.xlsx)</b> — up to 30,000 rows per export</span></label>
          <label class="radio"><input type="radio" name="exportFormat" value="json" /> <span><b>JSON backup</b> — re-importable into this app</span></label>
        </div>
        <p class="hint">Export me current local changes shamil hote hain. Bari files (CSV/JSON) native <strong>Save As</strong> dialog ke zariye seedha disk par stream hoti hain; agar browser Save dialog support na kare to normal download fallback use hota hai.</p>
        <div id="exportProgressWrap" hidden>
          <div class="progress"><div class="progress-bar" id="exportProgressBar"></div></div>
          <p class="muted" id="exportProgressText"></p>
        </div>
        <div id="exportMsg" class="msg"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" id="exportCancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="exportGoBtn">Download</button>
      </div>
    </div>
  </div>

  <!-- ================= PUBLISH MODAL ================= -->
  <div class="modal-backdrop" id="publishModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="publishTitle">
      <div class="modal-head">
        <h3 id="publishTitle">Publish Local Changes</h3>
        <button class="icon-btn" id="publishClose" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <p class="hint">Yeh aap ke personal local changes ko shared sheet me merge + publish karega — phir tamam members ko live portal par nazar aayenge. Publish ke liye kisi token ki zaroorat nahi. Publish ke baad aap ke personal changes clear ho jayenge; published added rows read-only rahengi. Backup ke liye <strong>Download changes</strong> se JSON file bhi save kar sakte hain.</p>
        <div class="publish-summary" id="publishSummary"></div>
        <div class="form-block">
          <label for="publishMessage" class="pub-label">Publish note (optional)</label>
          <input type="text" id="publishMessage" class="input pub-input" autocomplete="off" placeholder="Publish local changes" />
        </div>
        <div id="publishProgressWrap" hidden>
          <div class="progress"><div class="progress-bar" id="publishProgressBar"></div></div>
          <p class="muted" id="publishProgressText"></p>
        </div>
        <div id="publishMsg" class="msg"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" id="publishDownloadBtn" title="Local changes ko JSON file me download karein (admin live merge ke liye)">⬇ Download changes</button>
        <button type="button" class="btn btn-ghost" id="publishCancel">Cancel</button>
        <button type="button" class="btn btn-publish" id="publishGoBtn">Publish to Shared Sheet</button>
      </div>
    </div>
  </div>

  <!-- ================= COLUMNS MODAL ================= -->
  <div class="modal-backdrop" id="columnsModal" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="columnsTitle">
      <div class="modal-head">
        <h3 id="columnsTitle">Visible Columns</h3>
        <button class="icon-btn" id="columnsClose" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <div class="col-tools">
          <input type="search" id="columnSearch" class="input input-sm" placeholder="Find column…" />
          <button class="btn btn-sm" id="colAllBtn">All</button>
          <button class="btn btn-sm" id="colNoneBtn">None</button>
          <button class="btn btn-sm" id="colCoreBtn" title="Show key shipment columns only">Core</button>
        </div>
        <div class="col-list" id="columnsList"></div>
      </div>
      <div class="modal-foot">
        <span class="muted col-foot-note" id="columnsSelectedNote">—</span>
        <button type="button" class="btn btn-ghost" id="columnsCancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="columnsApply">Apply</button>
      </div>
    </div>
  </div>

  <!-- ================= PIVOT DRILL-DOWN MODAL ================= -->
  <div class="modal-backdrop" id="pivotDrillModal" hidden>
    <div class="modal modal-xl" role="dialog" aria-modal="true" aria-labelledby="pivotDrillTitle">
      <div class="modal-head">
        <div>
          <h3 id="pivotDrillTitle">INPROCESS COD DATA</h3>
          <p class="pivot-drill-sub" id="pivotDrillSub"></p>
        </div>
        <button class="icon-btn" id="pivotDrillClose" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <div class="pivot-drill-tools">
          <span class="pill" id="pivotDrillCount">—</span>
          <span class="pill drill-edit-hint" title="Column AQ, AR, AS — click a cell, Enter = save, Esc = cancel">✎ clarence / Remark a / clarence end editable</span>
          <span class="muted" id="pivotDrillInfo"></span>
        </div>
        <div class="pivot-drill-wrap" id="pivotDrillWrap">
          <table class="pivot-drill-table" id="pivotDrillTable" aria-label="Pivot drill-down rows"></table>
        </div>
      </div>
      <div class="modal-foot pivot-drill-foot">
        <div class="pager">
          <button class="btn btn-sm" id="pivotDrillFirst" type="button" title="First page">« First</button>
          <button class="btn btn-sm" id="pivotDrillPrev" type="button">‹ Prev</button>
          <span class="page-num" id="pivotDrillPage">1 / 1</span>
          <button class="btn btn-sm" id="pivotDrillNext" type="button">Next ›</button>
          <button class="btn btn-sm" id="pivotDrillLast" type="button" title="Last page">Last »</button>
        </div>
        <span class="pivot-drill-foot-gap"></span>
        <button class="btn btn-sm" id="pivotDrillCsv" type="button">⇩ Download CSV</button>
        <button class="btn btn-sm btn-ghost" id="pivotDrillClose2" type="button">Close</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast" hidden></div>

  
</template>

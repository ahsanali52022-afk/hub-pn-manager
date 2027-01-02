/* Hub PN Manager — Full Data Dashboard.
 * Aggregates the whole "all" sheet (including local edits/adds/deletes, skipping
 * deleted rows) with full dashboard filters, and renders KPI cards + pure
 * SVG/CSS charts (no external CDN). Reads window.hubpnEngine from js/app.js. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  const nf = new Intl.NumberFormat("en-US");
  const fmtInt = (n) => nf.format(Math.round(Number(n) || 0));

  function fmtMoneyCompact(v) {
    v = Number(v) || 0;
    const sign = v < 0 ? "-" : "";
    const a = Math.abs(v);
    if (a >= 1e9) return sign + "Rs " + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return sign + "Rs " + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return sign + "Rs " + (a / 1e3).toFixed(1) + "K";
    return sign + "Rs " + nf.format(Math.round(a));
  }
  function fmtMoneyFull(v) {
    return "Rs " + fmtInt(v);
  }
  function fmtAxisMoney(v) {
    v = Number(v) || 0;
    if (v >= 1e9) return "Rs " + (v / 1e9).toFixed(1) + "B";
    if (v >= 1e6) return "Rs " + (v / 1e6).toFixed(0) + "M";
    if (v >= 1e3) return "Rs " + (v / 1e3).toFixed(0) + "K";
    return "Rs " + Math.round(v);
  }
  function fmtAxisCount(v) {
    v = Number(v) || 0;
    if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + "K";
    return String(Math.round(v));
  }
  function fmtCompactInt(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return fmtInt(n);
  }
  function fmtPct(part, total) {
    if (!total) return "0.0%";
    const p = (part / total) * 100;
    if (p > 0 && p < 0.05) return "<0.1%";
    return p.toFixed(1) + "%";
  }
  function fmtShipments(n) {
    return fmtInt(n) + (Number(n) === 1 ? " shipment" : " shipments");
  }
  function niceMax(v) {
    if (!(v > 0)) return 1;
    const exp = Math.floor(Math.log10(v));
    const base = Math.pow(10, exp);
    const f = v / base;
    const m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return m * base;
  }
  function isIsoDate(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s);
  }

  const STATUS_PALETTE = [
    "#4f46e5", "#0ea5e9", "#14b8a6", "#22c55e", "#eab308",
    "#f97316", "#ef4444", "#ec4899", "#8b5cf6",
  ];
  const OTHER_COLOR = "#94a3b8";

  const AGE_DEFS = [
    { label: "0–7 din", max: 7, color: "linear-gradient(90deg,#16a34a,#4ade80)" },
    { label: "8–15 din", max: 15, color: "linear-gradient(90deg,#0d9488,#2dd4bf)" },
    { label: "16–30 din", max: 30, color: "linear-gradient(90deg,#0284c7,#38bdf8)" },
    { label: "31–60 din", max: 60, color: "linear-gradient(90deg,#d97706,#fbbf24)" },
    { label: "61–180 din", max: 180, color: "linear-gradient(90deg,#ea580c,#fb923c)" },
    { label: "181–365 din", max: 365, color: "linear-gradient(90deg,#e11d48,#fb7185)" },
    { label: "365+ din", max: Infinity, color: "linear-gradient(90deg,#9f1239,#e11d48)" },
  ];

  const MONTH_IDX = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };
  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function parseMonth(s) {
    const m = /^([A-Za-z]{3})-(\d{4})$/.exec(String(s || "").trim());
    if (!m) return null;
    const mi = MONTH_IDX[m[1].toLowerCase()];
    if (mi === undefined) return null;
    return { y: Number(m[2]), mi, t: new Date(Number(m[2]), mi, 1).getTime() };
  }

  /* INPROCESS COD DATA pivot (workbook \"hub pn data\" sheet: main station × Pick
   * Month / status, Count of cn of in-process statuses). Default follows the
   * dashboard Year filter: "All Years" shows every Pick Month (R) value in the
   * data; selecting year(s) limits the pivot to those years. */
  const PIVOT_STATUSES = ["AC", "AR", "DC", "DP", "FW", "IT", "NR", "PN", "RC", "RO", "SP", "", "#N/A"];
  const PIVOT_STATUS_LABELS = PIVOT_STATUSES.map((s) => (s === "" ? "(blank)" : s));
  const PIVOT_STATUS_IDX = new Map(PIVOT_STATUSES.map((s, i) => [s, i]));
  /* INPROCESS COD DATA Pick Month (R) Column Labels grouping:
   * - 2025 months combine into a single "2025" column
   * - 2026 keeps its last 4 months (Sep, Oct, Nov, Dec) as individual columns;
   *   Jan–Aug 2026 are combined into 4-month slabs (Jan-Apr-2026, May-Aug-2026)
   * - any other year stays month-wise (new values auto-added). */
  const INPROCESS_MONTH_GROUP_YEARS = new Set([2025]);
  function inprocessMonthLabel(raw) {
    const s = raw == null ? "" : String(raw).trim();
    if (s === "") return "";
    const pm = parseMonth(s);
    if (!pm) return s;
    if (INPROCESS_MONTH_GROUP_YEARS.has(pm.y)) return String(pm.y);
    if (pm.y === 2026) {
      if (pm.mi < 4) return "Jan-Apr-2026";
      if (pm.mi < 8) return "May-Aug-2026";
    }
    return s;
  }
  function parsePivotMonthOrder(s) {
    const txt = String(s || "").trim();
    const pm = parseMonth(txt);
    if (pm) return pm;
    const slab = /^([A-Za-z]{3})-([A-Za-z]{3})-(\d{4})$/.exec(txt);
    if (slab) {
      const mi = MONTH_IDX[slab[1].toLowerCase()];
      const y = Number(slab[3]);
      if (mi !== undefined) return { y, mi, t: new Date(y, mi, 1).getTime() };
    }
    const ym = /^(\d{4})$/.exec(txt);
    if (ym) {
      const y = Number(ym[1]);
      return { y, mi: 0, t: new Date(y, 0, 1).getTime() };
    }
    return null;
  }
  /* Any status other than closed CL (and hidden DS / DV) counts as in-process.
   * New status values appearing in the data are added to Column Labels
   * automatically (known statuses keep workbook order, new ones appended). */
  const PIVOT_EXCLUDED_STATUSES = new Set(["CL"]);
  function isInprocessPivotStatus(st) {
    return !PIVOT_EXCLUDED_STATUSES.has(st);
  }

  /* DP / FW / RO / RF DATA pivot (Dashboard): Count of cn, Row Labels =
   * Column BB main station, Column Labels = dynamic Column AI l.a rang values
   * for rows whose Column P status is DP, FW, RO or RF. */
  const DFRF_STATUSES = ["DP", "FW", "RO", "RF"];
  const DFRF_STATUS_SET = new Set(DFRF_STATUSES);

  function lastActivityBucketKey(v) {
    return String(v == null ? "" : v).trim().replace(/\s+/g, " ").toLowerCase();
  }
  /* Last Activity pivot (live from the "all" sheet): Count of cn, Row Labels =
   * Column BB main station, Column Labels = the Column AI l.a rang values that
   * actually exist in the current data (dynamic — only present values show;
   * known workbook buckets keep their order, any other AI value is appended).
   * Closed shipments (status CL) and 0-3 day buckets are excluded, matching the
   * workbook "last activity" pivot filters. */
  const LAST_ACTIVITY_BUCKETS = [
    "4 Days", "5 Days", "6  Days", "7 Days", "8 Days", "9- 10 Days",
    "11- 13 Days", "14- 15 Days", "15 Days Plus", "No Activity",
  ];
  const LAST_ACTIVITY_BUCKET_ORDER = new Map(
    LAST_ACTIVITY_BUCKETS.map((label, i) => [lastActivityBucketKey(label), i])
  );
  const LAST_ACTIVITY_BUCKET_LABELS = new Map(
    LAST_ACTIVITY_BUCKETS.map((label) => [lastActivityBucketKey(label), label])
  );
  /* DP / FW / RO / RF pivot Column Labels: dynamic Column AI l.a rang values
   * (0 Days through 15 Days Plus, known order, unknown values appended). */
  const DFRF_RANGE_LABELS = ["0 Days", "1 Days", "2 Days", "3 Days"].concat(LAST_ACTIVITY_BUCKETS);
  const DFRF_RANGE_ORDER = new Map(
    DFRF_RANGE_LABELS.map((label, i) => [lastActivityBucketKey(label), i])
  );
  const DFRF_RANGE_CANON = new Map(
    DFRF_RANGE_LABELS.map((label) => [lastActivityBucketKey(label), label])
  );
  const DFRF_RANGE_EXCLUDED = new Set([
    "", "-", "#n/a", "#value!", "#ref!", "#div/0!", "#name?", "#num!", "#null!",
  ]);
  function dfrfRangeAllowed(key) {
    return !!key && !DFRF_RANGE_EXCLUDED.has(key);
  }
  const LAST_ACTIVITY_EXCLUDED_BUCKETS = new Set([
    "", "-", "#n/a", "#value!", "#ref!", "#div/0!", "#name?", "#num!", "#null!",
    "0 days", "1 days", "2 days", "3 days",
  ]);
  function lastActivityBucketAllowed(key) {
    return !!key && !LAST_ACTIVITY_EXCLUDED_BUCKETS.has(key);
  }
  const LAST_ACTIVITY_CLOSED_STATUS = "CL";

  /* Columns shown in the pivot drill-down modal (click a pivot value). */
  const PIVOT_DRILL_COLS = [
    { x: "B", label: "cn", cls: "" },
    { x: "P", label: "status", cls: "" },
    { x: "V", label: "Last Activity", cls: "" },
    { x: "AI", label: "l.a rang", cls: "" },
    { x: "AQ", label: "clarence", cls: "drill-edit-col", edit: true },
    { x: "AR", label: "Remark a", cls: "drill-edit-col", edit: true },
    { x: "AS", label: "clarence end", cls: "drill-edit-col", edit: true },
    { x: "Q", label: "Pick Date", cls: "" },
    { x: "R", label: "Pick Month", cls: "" },
    { x: "S", label: "Year", cls: "num" },
    { x: "BB", label: "main station", cls: "" },
    { x: "W", label: "C. CITY", cls: "" },
    { x: "F", label: "Origin", cls: "" },
    { x: "G", label: "Destination", cls: "" },
    { x: "H", label: "Consignee", cls: "" },
    { x: "J", label: "Booking Date", cls: "" },
    { x: "K", label: "Amount", cls: "num" },
    { x: "L", label: "Deposit Received", cls: "num" },
    { x: "O", label: "BRAND", cls: "" },
    { x: "T", label: "ageing", cls: "num" },
    { x: "Z", label: "Courier", cls: "" },
  ];
  const PIVOT_DRILL_PAGE = 100;

  /* Pivot year comes from the dashboard Year quick filter. Single selected
   * year -> that year; no year / multiple years -> "" (all years that pass
   * the current dashboard filters, so every Pick Month value is included). */
  function resolvePivotYear(f) {
    const years = normValues(f && f.year).map((s) => String(s).trim()).filter(Boolean);
    if (years.length === 1) return years[0];
    return "";
  }

  /* Live Last Activity pivot from the current database state (base + local
   * rows, edits / published overlay applied, deleted rows skipped). Optional
   * refs (from buildFilteredRefs) limits the pivot to filtered rows. */
  function computeLastActivityPivot(engine, refs) {
    const map = colMap(engine);
    const cCn = map.B, cStatus = map.P, cHub = map.BB, cAi = map.AI;
    const hubMap = new Map();        // hub label -> { label, counts: Map(key -> n), total }
    const bucketCounts = new Map();  // l.a rang key -> row count
    const bucketLabels = new Map();  // l.a rang key -> observed label
    let grandTotal = 0;
    const match = (ref) => {
      const st = pivotRowValue(engine, ref, cStatus).trim();
      if (st === LAST_ACTIVITY_CLOSED_STATUS) return;
      if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(st)) return;
      if (pivotRowValue(engine, ref, cCn).trim() === "") return;
      const aiRaw = pivotRowValue(engine, ref, cAi);
      const key = lastActivityBucketKey(aiRaw);
      if (!lastActivityBucketAllowed(key)) return;
      const hub = pivotRowValue(engine, ref, cHub).trim();
      if (hub === "" || hub === "-" || hub.toUpperCase() === "#N/A") return;
      let h = hubMap.get(hub);
      if (!h) {
        h = { label: hub, counts: new Map(), total: 0 };
        hubMap.set(hub, h);
      }
      h.counts.set(key, (h.counts.get(key) || 0) + 1);
      h.total++;
      grandTotal++;
      bucketCounts.set(key, (bucketCounts.get(key) || 0) + 1);
      if (!bucketLabels.has(key)) {
        const txt = String(aiRaw == null ? "" : aiRaw).trim();
        bucketLabels.set(key, txt || key);
      }
    };
    if (Array.isArray(refs)) {
      for (let i = 0; i < refs.length; i++) match(refs[i]);
    } else {
      const deletedSet = engine.deleted || new Set();
      const pubDeletedSet = engine.pubDeleted || new Set();
      for (let i = 0; i < engine.nBase; i++) {
        if (deletedSet.has(i) || pubDeletedSet.has(i)) continue;
        match(i);
      }
      const local = engine.local || [];
      for (let li = 0; li < local.length; li++) match(engine.nBase + li);
    }

    /* Column labels are dynamic: every l.a rang value present in the data gets
     * a column (known buckets in workbook order, any new value appended). */
    const bucketKeys = Array.from(bucketCounts.keys());
    bucketKeys.sort((a, b) => {
      const oa = LAST_ACTIVITY_BUCKET_ORDER.has(a) ? LAST_ACTIVITY_BUCKET_ORDER.get(a) : Infinity;
      const ob = LAST_ACTIVITY_BUCKET_ORDER.has(b) ? LAST_ACTIVITY_BUCKET_ORDER.get(b) : Infinity;
      if (oa !== ob) return oa - ob;
      const la = LAST_ACTIVITY_BUCKET_LABELS.get(a) || bucketLabels.get(a) || a;
      const lb = LAST_ACTIVITY_BUCKET_LABELS.get(b) || bucketLabels.get(b) || b;
      return la.localeCompare(lb, undefined, { numeric: true, sensitivity: "base" });
    });
    const buckets = bucketKeys.map(
      (k) => LAST_ACTIVITY_BUCKET_LABELS.get(k) || bucketLabels.get(k) || k
    );
    const hubs = Array.from(hubMap.values())
      .map((h) => ({
        label: h.label,
        cells: bucketKeys.map((k) => h.counts.get(k) || 0),
        total: h.total,
      }))
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    const totals = {
      cells: bucketKeys.map((k) => bucketCounts.get(k) || 0),
      total: grandTotal,
    };
    return { buckets, bucketKeys, hubs, totals };
  }

  function ageBucketIndex(ageRaw) {
    const age = Number(ageRaw);
    if (ageRaw === "" || !Number.isFinite(age) || age < 0) return -1;
    for (let k = 0; k < AGE_DEFS.length; k++) {
      if (age <= AGE_DEFS[k].max) return k;
    }
    return AGE_DEFS.length - 1;
  }

  /* ============================================================
   * Column lookup + filter state
   * ============================================================ */
  const FILTER_DEFAULTS = {
    search: "",
    status: [],
    origin: [],
    destination: [],
    month: [],
    year: [],
    type: [],
    brand: [],
    ageing: [],
    from: "",
    to: "",
    minAmt: "",
    maxAmt: "",
  };
  function freshFilters() {
    const o = {};
    for (const k in FILTER_DEFAULTS) {
      o[k] = Array.isArray(FILTER_DEFAULTS[k]) ? [] : FILTER_DEFAULTS[k];
    }
    o.cols = {};
    return o;
  }
  let filters = freshFilters();
  /* INPROCESS COD DATA pivot-only Column Labels filter (does not affect KPIs
   * or other dashboard widgets): selected Pick Month / Column P status columns. */
  const pivotColFilters = { month: [], status: [] };
  /* DP / FW / RO / RF pivot-only Column Labels filter: status (multi-select)
   * and l.a rang Column AI values (multi-select). */
  const dfrfColFilters = { status: [], range: [] };

  function normValues(v) {
    if (Array.isArray(v)) {
      const out = [];
      for (let i = 0; i < v.length; i++) {
        const s = v[i] == null ? "" : String(v[i]);
        if (out.indexOf(s) === -1) out.push(s);
      }
      return out;
    }
    if (v == null) return [];
    const s = String(v);
    if (s === "") return [];
    return [s];
  }

  function colMap(engine) {
    const idxByX = {};
    engine.cols.forEach((c, i) => { idxByX[c.x] = i; });
    return idxByX;
  }

  /* ============================================================
   * Clickable dashboard values → drill-down payloads
   * Every clickable element carries data-dd = JSON payload describing
   * which rows to show when clicked. Rows always respect dashboard filters.
   * ============================================================ */
  function ddAttr(payload) {
    return ` data-dd="${esc(JSON.stringify(payload))}"`;
  }
  function ddClickAttrs(payload, tip) {
    return ddAttr(payload) + ` role="button" tabindex="0" title="${esc(tip || "Click to view matching rows")}"`;
  }
  function colHeader(engine, x) {
    const c = colMap(engine)[x];
    if (c === undefined || c < 0) return "";
    return (engine.cols[c] && engine.cols[c].header) || "";
  }
  function colFullLabel(engine, x) {
    const h = colHeader(engine, x);
    return x + (h ? " · " + h : "");
  }
  function allDrillRefs(engine, refs) {
    if (refs) return refs;
    const out = [];
    const deletedSet = engine.deleted || new Set();
    const pubDeletedSet = engine.pubDeleted || new Set();
    for (let i = 0; i < engine.nBase; i++) {
      if (deletedSet.has(i) || pubDeletedSet.has(i)) continue;
      if (engine.isHiddenStatus && engine.isHiddenStatus(i)) continue;
      out.push(i);
    }
    const local = engine.local || [];
    for (let li = 0; li < local.length; li++) {
      const ref = engine.nBase + li;
      if (engine.isHiddenStatus && engine.isHiddenStatus(ref)) continue;
      out.push(ref);
    }
    return out;
  }
  function drillSpecForPayload(engine, payload) {
    if (!payload || !lastData) return null;
    const k = payload.k;
    const map = colMap(engine);
    const base = allDrillRefs(engine, lastRefs);
    const filterNote = hasActiveDashFilters() ? "Dashboard filters applied" : "Full data (no filters)";
    if (k === "all") {
      return {
        title: payload.title || (hasActiveDashFilters() ? "Filtered rows" : "All rows"),
        desc: (payload.desc || "All matching rows") + " · " + filterNote,
        refs: base,
      };
    }
    const cOf = (x) => { const c = map[x]; return c === undefined ? -1 : c; };
    const pv = (ref, c) => (c >= 0 ? pivotRowValue(engine, ref, c) : "");
    let match = null;
    let title = "";
    let desc = "";
    if (k === "nonblank") {
      const x = String(payload.x || "");
      const c = cOf(x);
      if (c < 0) return null;
      match = (ref) => pv(ref, c) !== "";
      title = payload.title || `Non-empty: ${colFullLabel(engine, x)}`;
      desc = payload.desc || `Rows where Column ${x} (${colHeader(engine, x) || x}) is not empty`;
    } else if (k === "eq") {
      const x = String(payload.x || "");
      const c = cOf(x);
      if (c < 0) return null;
      const v = payload.v == null ? "" : String(payload.v);
      const vLabel = v === "" ? "(blank)" : v;
      match = (ref) => pv(ref, c) === v;
      title = payload.title || `${colFullLabel(engine, x)}: ${vLabel}`;
      desc = payload.desc || `Column ${x} = ${vLabel}`;
    } else if (k === "in") {
      const x = String(payload.x || "");
      const c = cOf(x);
      if (c < 0) return null;
      const vals = Array.isArray(payload.vals) ? payload.vals.map((v) => String(v == null ? "" : v)) : [];
      const set = new Set(vals);
      match = (ref) => set.has(pv(ref, c));
      const labels = vals.map((v) => (v === "" ? "(blank)" : v));
      title = payload.title || `${colFullLabel(engine, x)}: ${labels.length} values`;
      desc = payload.desc || `Column ${x} = ${labels.join(", ")}`;
    } else if (k === "statusOther") {
      const rest = (lastData.statuses || []).slice(9);
      if (!rest.length) return null;
      const set = new Set(rest.map((s) => s.key));
      const c = cOf("P");
      if (c < 0) return null;
      const labels = rest.map((s) => s.label);
      match = (ref) => set.has(pv(ref, c));
      title = payload.title || `Other statuses (${rest.length})`;
      desc = payload.desc || `Column P status = ${labels.join(", ")}`;
    } else if (k === "age") {
      const c = cOf("T");
      if (c < 0) return null;
      const wanted = String(payload.v == null ? "" : payload.v);
      match = (ref) => {
        const bi = ageBucketIndex(pv(ref, c));
        return (bi === -1 ? "unknown" : String(bi)) === wanted;
      };
      title = payload.title || `Ageing: ${ageingLabel(wanted)}`;
      desc = payload.desc || "Column T ageing bucket";
    } else if (k === "month") {
      const c = cOf("R");
      if (c < 0) return null;
      const v = String(payload.v == null ? "" : payload.v);
      const m = (lastData.months || []).find((x) => x.key === v);
      match = (ref) => pv(ref, c) === v;
      title = payload.title || `Pick Month: ${m ? m.labelFull : v}`;
      desc = payload.desc || `Column R Pick Month = ${v}`;
    } else if (k === "pickYear") {
      const c = cOf("R");
      if (c < 0) return null;
      const v = String(payload.v == null ? "" : payload.v);
      match = (ref) => {
        const pm = parseMonth(pv(ref, c));
        return !!pm && String(pm.y) === v;
      };
      title = payload.title || `Year ${v}`;
      desc = payload.desc || `Column R Pick Month year = ${v}`;
    } else if (k === "iso") {
      const x = String(payload.x || "");
      const c = cOf(x);
      if (c < 0) return null;
      match = (ref) => isIsoDate(pv(ref, c));
      title = payload.title || `Valid dates: ${colFullLabel(engine, x)}`;
      desc = payload.desc || `Rows where Column ${x} (${colHeader(engine, x) || x}) has a valid date`;
    } else {
      return null;
    }
    const refs = [];
    for (let i = 0; i < base.length; i++) {
      const ref = base[i];
      if (match(ref)) refs.push(ref);
    }
    return { title, desc: desc + " · " + filterNote, refs };
  }

  function hasActiveDashFilters() {
    for (const k in FILTER_DEFAULTS) {
      if (Array.isArray(FILTER_DEFAULTS[k])) {
        if (normValues(filters[k]).length > 0) return true;
      } else if (String(filters[k] || "").trim() !== "") return true;
    }
    const cols = filters.cols || {};
    for (const x in cols) {
      if (normValues(cols[x]).length > 0) return true;
    }
    return false;
  }

  function activeFilterCount() {
    let n = 0;
    for (const k in FILTER_DEFAULTS) {
      if (Array.isArray(FILTER_DEFAULTS[k])) {
        if (normValues(filters[k]).length > 0) n++;
      } else if (String(filters[k] || "").trim() !== "") n++;
    }
    const cols = filters.cols || {};
    for (const x in cols) {
      if (normValues(cols[x]).length > 0) n++;
    }
    return n;
  }

  /* Build the ref list matching the dashboard filters (multi-select quick +
   * all-column filters go through the engine's fast mask path; ageing/date/
   * amount ranges applied here). Semantics: OR within one column, AND across
   * columns / filters. */
  function buildFilteredRefs(engine, f, map) {
    const quick = [];
    const addAny = (x, values) => {
      const c = map[x];
      if (c === undefined || c < 0) return;
      const arr = normValues(values);
      if (!arr.length) return;
      quick.push({ c, values: arr });
    };
    addAny("P", f.status);
    addAny("F", f.origin);
    addAny("G", f.destination);
    addAny("R", f.month);
    addAny("S", f.year);
    addAny("X", f.type);
    addAny("O", f.brand);
    const gcols = f.cols || {};
    for (const x of Object.keys(gcols)) {
      const vals = normValues(gcols[x]);
      if (!vals.length) continue;
      const c = map[x];
      if (c === undefined || c < 0) continue;
      quick.push({ c, values: vals });
    }

    let refs = engine.filterSorted({ search: f.search || "", quick });

    const ageVals = normValues(f.ageing);
    const wantAge = ageVals.length > 0;
    const ageSet = new Set(ageVals);
    const from = typeof f.from === "string" ? f.from : "";
    const to = typeof f.to === "string" ? f.to : "";
    const minRaw = String(f.minAmt == null ? "" : f.minAmt).trim();
    const maxRaw = String(f.maxAmt == null ? "" : f.maxAmt).trim();
    const minA = minRaw === "" ? null : Number(minRaw);
    const maxA = maxRaw === "" ? null : Number(maxRaw);
    const hasMin = minA !== null && Number.isFinite(minA);
    const hasMax = maxA !== null && Number.isFinite(maxA);
    if (!wantAge && !from && !to && !hasMin && !hasMax) return refs;

    const cAge = map.T;
    const cPick = map.Q;
    const cAmt = map.K;
    const out = [];
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i];
      if (wantAge) {
        const raw = cAge !== undefined ? engine.getValue(ref, cAge) : "";
        const bi = ageBucketIndex(raw);
        const key = bi === -1 ? "unknown" : String(bi);
        if (!ageSet.has(key)) continue;
      }
      if (from || to) {
        const pd = cPick !== undefined ? String(engine.getValue(ref, cPick) || "") : "";
        if (!isIsoDate(pd)) continue;
        if (from && pd < from) continue;
        if (to && pd > to) continue;
      }
      if (hasMin || hasMax) {
        const raw = cAmt !== undefined ? String(engine.getValue(ref, cAmt) || "").trim() : "";
        const n = raw === "" ? NaN : Number(raw);
        if (!Number.isFinite(n)) continue;
        if (hasMin && n < minA) continue;
        if (hasMax && n > maxA) continue;
      }
      out.push(ref);
    }
    return out;
  }

  /* ============================================================
   * Aggregation over the dataset (base + locals, edits applied)
   * ============================================================ */
  function computeData(engine, refs, pivotYear, pivotColSel, dfrfColSel) {
    const map = colMap(engine);
    const desc = (x) => {
      const c = map[x];
      if (c === undefined || c < 0) return null;
      const col = engine.cols[c];
      return { c, x, header: col.header, dict: col.dict, ids: col.ids, fill: 0 };
    };
    const D = {
      cn: desc("B"),
      origin: desc("F"),
      dest: desc("G"),
      booking: desc("J"),
      amount: desc("K"),
      deposit: desc("L"),
      brand: desc("O"),
      status: desc("P"),
      pick: desc("Q"),
      pickMonth: desc("R"),
      year: desc("S"),
      ageing: desc("T"),
      lastActivity: desc("V"),
      courier: desc("Z"),
      trackingCn: desc("BO"),
      delivery: desc("BS"),
      hub: desc("BB"),
      aiRange: desc("AI"),
    };
    const pYear = String(pivotYear == null ? "" : pivotYear).trim();
    const pColState = pivotColSel || pivotColFilters;
    const pMonthSel = normValues(pColState.month);
    const pStatusSel = normValues(pColState.status);
    const pMonthSelSet = new Set(pMonthSel);
    const pStatusSelSet = new Set(pStatusSel);
    const dColState = dfrfColSel || dfrfColFilters;
    const dStatusSel = normValues(dColState.status);
    const dRangeSel = normValues(dColState.range);
    const dStatusSelSet = new Set(dStatusSel);
    const dRangeSelSet = new Set(dRangeSel);
    // Available Column Labels values from the current dashboard-filtered rows
    // (before the pivot-only column filter, so the filter options stay usable).
    const pivotMonthAvailable = new Map();
    const pivotStatusAvailable = new Map();
    const pivotHubMap = new Map();
    let pivotGrandTotal = 0;
    const dfrfHubMap = new Map();
    const dfrfRangeAvailable = new Map();
    const dfrfRangeLabels = new Map();
    let dfrfGrandTotal = 0;

    const nBase = engine.nBase;
    const edits = engine.edits;
    const hasEdits = edits && edits.size > 0;
    const deleted = engine.deleted;
    const pubDeleted = engine.pubDeleted || new Set();
    const local = engine.local || [];

    function rvBase(d, i, ed) {
      if (!d) return "";
      if (ed !== undefined && Object.prototype.hasOwnProperty.call(ed, d.c)) {
        const v = ed[d.c];
        return v == null ? "" : String(v);
      }
      return d.dict[d.ids[i]];
    }
    function rvLocal(d, li) {
      if (!d) return "";
      const lv = local[li] && local[li].values;
      if (!lv) return "";
      const v = lv[d.c];
      return v == null ? "" : String(v);
    }

    function bump(mapObj, key, amt) {
      let o = mapObj.get(key);
      if (!o) { o = { n: 0, amt: 0 }; mapObj.set(key, o); }
      o.n++;
      o.amt += amt;
    }

    const uniqueCns = new Set();
    const statusMap = new Map();
    const originMap = new Map();
    const destMap = new Map();
    const monthMap = new Map();
    const brandMap = new Map();
    const courierMap = new Map();

    const ageCounts = new Array(AGE_DEFS.length).fill(0);
    let ageUnknown = 0;

    let totalRows = 0;
    let amountSum = 0;
    let amountCount = 0;
    let amountMax = 0;
    let minAmount = Infinity;
    let depositSum = 0;
    let pickMin = "", pickMax = "";
    let bookingMin = "", bookingMax = "";
    let lastMin = "", lastMax = "";

    function processRow(isLocal, i, ed) {
      const rv = isLocal ? (d) => rvLocal(d, i) : (d) => rvBase(d, i, ed);
      const rowStatus = rv(D.status);
      if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(rowStatus)) return;
      totalRows++;

      const cn = rv(D.cn);
      if (D.cn && cn !== "") D.cn.fill++;
      if (cn) uniqueCns.add(cn);

      const amtRaw = rv(D.amount);
      let amt = 0;
      if (amtRaw !== "") {
        const an = Number(amtRaw);
        if (Number.isFinite(an)) {
          amt = an;
          if (an > amountMax) amountMax = an;
          if (an < minAmount) minAmount = an;
        }
        if (D.amount) D.amount.fill++;
        amountSum += amt;
        amountCount++;
      }

      const depRaw = rv(D.deposit);
      if (depRaw !== "") {
        if (D.deposit) D.deposit.fill++;
        const dn = Number(depRaw);
        if (Number.isFinite(dn)) depositSum += dn;
      }

      const status = rowStatus;
      if (D.status && status !== "") D.status.fill++;
      bump(statusMap, status, amt);

      const origin = rv(D.origin);
      if (D.origin && origin !== "") D.origin.fill++;
      bump(originMap, origin, amt);

      const dest = rv(D.dest);
      if (D.dest && dest !== "") D.dest.fill++;
      bump(destMap, dest, amt);

      const month = rv(D.pickMonth);
      if (month !== "") bump(monthMap, month, amt);

      /* INPROCESS COD DATA pivot row: Count of cn for in-process statuses in
       * the pivot year, grouped by main station. Blank / "-" stations are
       * hidden like the workbook pivot. Column Labels values come from the
       * actual Column R Pick Month and Column P status values in the data. */
      if (cn.trim() !== "" && isInprocessPivotStatus(status)) {
        const yRaw = rv(D.year);
        if (pYear === "" || String(yRaw == null ? "" : yRaw).trim() === pYear) {
          const hub = rv(D.hub).trim();
          if (hub !== "" && hub !== "-" && hub.toUpperCase() !== "#N/A") {
            const pMonthRaw = rv(D.pickMonth);
            const pMonth = inprocessMonthLabel(pMonthRaw);
            if (pMonth !== "") pivotMonthAvailable.set(pMonth, (pivotMonthAvailable.get(pMonth) || 0) + 1);
            pivotStatusAvailable.set(status, (pivotStatusAvailable.get(status) || 0) + 1);
            const monthOk = pMonthSelSet.size === 0 || pMonthSelSet.has(pMonth);
            const statusOk = pStatusSelSet.size === 0 || pStatusSelSet.has(status);
            if (monthOk && statusOk) {
              let hp = pivotHubMap.get(hub);
              if (!hp) {
                hp = { label: hub, total: 0, monthCounts: new Map(), statusCounts: new Map() };
                pivotHubMap.set(hub, hp);
              }
              hp.total++;
              pivotGrandTotal++;
              if (pMonth !== "") hp.monthCounts.set(pMonth, (hp.monthCounts.get(pMonth) || 0) + 1);
              hp.statusCounts.set(status, (hp.statusCounts.get(status) || 0) + 1);
            }
          }
        }
      }

      /* DP / FW / RO / RF DATA pivot row: Count of cn for DP / FW / RO / RF
       * statuses grouped by main station × Column AI l.a rang. Dashboard
       * filters apply; the pivot-only Column Labels filter adjusts statuses /
       * l.a rang columns without affecting KPIs or other widgets. */
      const dfStatus = status.trim();
      const dfAiRaw = rv(D.aiRange);
      const dfRangeKey = lastActivityBucketKey(dfAiRaw);
      if (cn.trim() !== "" && DFRF_STATUS_SET.has(dfStatus)) {
        const hub = rv(D.hub).trim();
        if (hub !== "" && hub !== "-" && hub.toUpperCase() !== "#N/A" && dfrfRangeAllowed(dfRangeKey)) {
          if (!dfrfRangeAvailable.has(dfRangeKey)) {
            const txt = String(dfAiRaw == null ? "" : dfAiRaw).trim();
            dfrfRangeAvailable.set(dfRangeKey, (dfrfRangeAvailable.get(dfRangeKey) || 0) + 1);
            dfrfRangeLabels.set(dfRangeKey, DFRF_RANGE_CANON.get(dfRangeKey) || txt || dfRangeKey);
          } else {
            dfrfRangeAvailable.set(dfRangeKey, dfrfRangeAvailable.get(dfRangeKey) + 1);
          }
          const statusOk = dStatusSelSet.size === 0 || dStatusSelSet.has(dfStatus);
          const rangeOk = dRangeSelSet.size === 0 || dRangeSelSet.has(dfRangeKey);
          if (statusOk && rangeOk) {
            let hd = dfrfHubMap.get(hub);
            if (!hd) {
              hd = { label: hub, counts: new Map(), total: 0 };
              dfrfHubMap.set(hub, hd);
            }
            hd.total++;
            dfrfGrandTotal++;
            hd.counts.set(dfRangeKey, (hd.counts.get(dfRangeKey) || 0) + 1);
          }
        }
      }

      const brand = rv(D.brand);
      if (D.brand && brand !== "") D.brand.fill++;
      bump(brandMap, brand, amt);

      const courier = rv(D.courier);
      if (D.courier && courier !== "") D.courier.fill++;
      bump(courierMap, courier, amt);

      const tcn = rv(D.trackingCn);
      if (D.trackingCn && tcn !== "") D.trackingCn.fill++;

      const del = rv(D.delivery);
      if (D.delivery && del !== "") D.delivery.fill++;

      const ageRaw = rv(D.ageing);
      const bi = ageBucketIndex(ageRaw);
      if (bi === -1) ageUnknown++;
      else ageCounts[bi]++;

      const bdate = rv(D.booking);
      if (bdate !== "") {
        if (D.booking) D.booking.fill++;
        if (isIsoDate(bdate)) {
          if (!bookingMin || bdate < bookingMin) bookingMin = bdate;
          if (!bookingMax || bdate > bookingMax) bookingMax = bdate;
        }
      }

      const pdate = rv(D.pick);
      if (pdate !== "") {
        if (D.pick) D.pick.fill++;
        if (isIsoDate(pdate)) {
          if (!pickMin || pdate < pickMin) pickMin = pdate;
          if (!pickMax || pdate > pickMax) pickMax = pdate;
        }
      }

      const ldate = rv(D.lastActivity);
      if (ldate !== "") {
        if (D.lastActivity) D.lastActivity.fill++;
        if (isIsoDate(ldate)) {
          if (!lastMin || ldate < lastMin) lastMin = ldate;
          if (!lastMax || ldate > lastMax) lastMax = ldate;
        }
      }
    }

    if (refs) {
      for (let k = 0; k < refs.length; k++) {
        const ref = refs[k];
        if (ref < nBase) {
          processRow(false, ref, hasEdits ? edits.get(ref) : undefined);
        } else {
          processRow(true, ref - nBase, undefined);
        }
      }
    } else {
      const deletedSet = deleted || new Set();
      for (let i = 0; i < nBase; i++) {
        if (deletedSet.has(i) || pubDeleted.has(i)) continue;
        processRow(false, i, hasEdits ? edits.get(i) : undefined);
      }
      for (let li = 0; li < local.length; li++) processRow(true, li, undefined);
    }

    const allPivotMonths = Array.from(pivotMonthAvailable.keys());
    allPivotMonths.sort((a, b) => {
      const pa = parsePivotMonthOrder(a), pb = parsePivotMonthOrder(b);
      if (pa && pb) return pa.t - pb.t || a.localeCompare(b);
      if (pa) return -1;
      if (pb) return 1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    });
    const allPivotStatuses = Array.from(pivotStatusAvailable.keys());
    allPivotStatuses.sort((a, b) => {
      const ia = PIVOT_STATUS_IDX.has(a) ? PIVOT_STATUS_IDX.get(a) : PIVOT_STATUSES.length;
      const ib = PIVOT_STATUS_IDX.has(b) ? PIVOT_STATUS_IDX.get(b) : PIVOT_STATUSES.length;
      return ia - ib || String(a).localeCompare(String(b));
    });
    const hubList = Array.from(pivotHubMap.values());
    /* Dynamic Column Labels: selected values plus auto-hide any column that
     * has zero rows after the other Column Labels filter / dashboard filters. */
    const pivotMonths = allPivotMonths
      .filter((m) => pMonthSelSet.size === 0 || pMonthSelSet.has(m))
      .filter((m) => {
        for (let i = 0; i < hubList.length; i++) {
          if ((hubList[i].monthCounts.get(m) || 0) > 0) return true;
        }
        return false;
      });
    const pivotStatuses = allPivotStatuses
      .filter((s) => pStatusSelSet.size === 0 || pStatusSelSet.has(s))
      .filter((s) => {
        for (let i = 0; i < hubList.length; i++) {
          if ((hubList[i].statusCounts.get(s) || 0) > 0) return true;
        }
        return false;
      });
    const pivotStatusLabels = pivotStatuses.map((s) => (s === "" ? "(blank)" : s));
    const pivotTotals = {
      months: pivotMonths.map((m) => {
        let n = 0;
        for (let i = 0; i < hubList.length; i++) n += hubList[i].monthCounts.get(m) || 0;
        return n;
      }),
      statuses: pivotStatuses.map((s) => {
        let n = 0;
        for (let i = 0; i < hubList.length; i++) n += hubList[i].statusCounts.get(s) || 0;
        return n;
      }),
      total: pivotGrandTotal,
    };
    const pivotHubs = hubList.map((hp) => ({
      label: hp.label,
      total: hp.total,
      months: pivotMonths.map((m) => hp.monthCounts.get(m) || 0),
      statuses: pivotStatuses.map((s) => hp.statusCounts.get(s) || 0),
    })).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    const inprocessPivot = {
      year: pYear,
      months: pivotMonths,
      statuses: pivotStatuses,
      statusLabels: pivotStatusLabels,
      monthOptions: allPivotMonths,
      statusOptions: allPivotStatuses,
      selectedMonths: pMonthSel,
      selectedStatuses: pStatusSel,
      hubs: pivotHubs,
      totals: pivotTotals,
    };

    const allDfrfRangeKeys = Array.from(dfrfRangeAvailable.keys());
    allDfrfRangeKeys.sort((a, b) => {
      const oa = DFRF_RANGE_ORDER.has(a) ? DFRF_RANGE_ORDER.get(a) : Infinity;
      const ob = DFRF_RANGE_ORDER.has(b) ? DFRF_RANGE_ORDER.get(b) : Infinity;
      if (oa !== ob) return oa - ob;
      const la = dfrfRangeLabels.get(a) || a;
      const lb = dfrfRangeLabels.get(b) || b;
      return la.localeCompare(lb, undefined, { numeric: true, sensitivity: "base" });
    });
    const dfrfRangeOptions = allDfrfRangeKeys.map((k) => ({
      value: k,
      label: dfrfRangeLabels.get(k) || k,
    }));
    const dfrfHubList = Array.from(dfrfHubMap.values());
    /* Dynamic Column Labels: selected l.a rang values plus auto-hide columns
     * that have zero rows after status / dashboard filters. */
    const dfrfRangeKeys = allDfrfRangeKeys
      .filter((k) => dRangeSelSet.size === 0 || dRangeSelSet.has(k))
      .filter((k) => {
        for (let i = 0; i < dfrfHubList.length; i++) {
          if ((dfrfHubList[i].counts.get(k) || 0) > 0) return true;
        }
        return false;
      });
    const dfrfRanges = dfrfRangeKeys.map((k) => ({
      key: k,
      label: dfrfRangeLabels.get(k) || k,
    }));
    const dfrfPivot = {
      statuses: DFRF_STATUSES.slice(),
      statusOptions: DFRF_STATUSES.slice(),
      ranges: dfrfRanges,
      rangeKeys: dfrfRangeKeys,
      rangeOptions: dfrfRangeOptions,
      selectedStatuses: dStatusSel,
      selectedRanges: dRangeSel,
      hubs: dfrfHubList.map((hd) => ({
        label: hd.label,
        total: hd.total,
        counts: dfrfRangeKeys.map((k) => hd.counts.get(k) || 0),
      })).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)),
      totals: {
        counts: dfrfRangeKeys.map((k) => {
          let n = 0;
          for (let i = 0; i < dfrfHubList.length; i++) n += dfrfHubList[i].counts.get(k) || 0;
          return n;
        }),
        total: dfrfGrandTotal,
      },
    };

    /* statuses (all, sorted desc by shipments) */
    const statuses = Array.from(statusMap.entries())
      .map(([key, o]) => ({ key, label: key === "" ? "(blank)" : key, n: o.n, amt: o.amt }))
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));

    /* months (valid mmm-yyyy, chronological) */
    const months = [];
    for (const [key, o] of monthMap.entries()) {
      const p = parseMonth(key);
      if (!p) continue;
      const name = MONTH_NAMES[p.mi];
      months.push({
        key,
        t: p.t,
        year: String(p.y),
        labelFull: name + " " + p.y,
        short: name + " " + String(p.y).slice(2),
        n: o.n,
        amt: o.amt,
      });
    }
    months.sort((a, b) => a.t - b.t);

    const yearMap = new Map();
    for (const m of months) yearMap.set(m.year, (yearMap.get(m.year) || 0) + m.n);
    const years = Array.from(yearMap.entries()).sort((a, b) => Number(b[0]) - Number(a[0]));

    function listFromMap(mapObj, topN) {
      const items = [];
      let blank = { n: 0, amt: 0 };
      let unique = 0;
      for (const [key, o] of mapObj.entries()) {
        if (key === "") { blank = o; continue; }
        unique++;
        items.push({ label: key, n: o.n, amt: o.amt });
      }
      items.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
      return { top: items.slice(0, topN), blank, unique, all: items };
    }

    const origins = listFromMap(originMap, 10);
    const destinations = listFromMap(destMap, 10);
    const brands = listFromMap(brandMap, 10);
    const couriers = listFromMap(courierMap, 10);

    const ageBuckets = AGE_DEFS.map((d, i) => ({ label: d.label, n: ageCounts[i], color: d.color }));
    if (ageUnknown > 0) ageBuckets.push({ label: "Unknown", n: ageUnknown, color: "linear-gradient(90deg,#94a3b8,#cbd5e1)" });

    const fillDefs = [
      ["CN", D.cn],
      ["Booking Date", D.booking],
      ["Pick Date", D.pick],
      ["Last Activity", D.lastActivity],
      ["Amount", D.amount],
      ["Destination", D.dest],
      ["Status", D.status],
      ["Courier", D.courier],
      ["Brand", D.brand],
      ["Deposit Received", D.deposit],
      ["Tracking CN", D.trackingCn],
      ["DeliveryDate", D.delivery],
    ];
    const fillRates = fillDefs.filter(([, d]) => d).map(([label, d]) => ({
      label: label + " (" + d.x + ")",
      x: d.x,
      header: d.header,
      filled: d.fill,
      total: totalRows,
      pct: totalRows ? (d.fill / totalRows) * 100 : 0,
    }));

    let universeRows = nBase - (engine.deletedBaseCount ? engine.deletedBaseCount() : (deleted ? deleted.size : 0)) + local.length;
    if (refs) universeRows = Math.max(universeRows, 0);

    return {
      totalRows,
      universeRows,
      uniqueCns: uniqueCns.size,
      amountSum,
      amountCount,
      amountMax,
      minAmount: minAmount === Infinity ? 0 : minAmount,
      avgAmount: totalRows ? amountSum / totalRows : 0,
      depositSum,
      depositCount: D.deposit ? D.deposit.fill : 0,
      trackingRows: D.trackingCn ? D.trackingCn.fill : 0,
      deliveryRows: D.delivery ? D.delivery.fill : 0,
      statuses,
      months,
      years,
      origins,
      destinations,
      brands,
      couriers,
      ageBuckets,
      fillRates,
      inprocessPivot,
      dfrfPivot,
      pickMin, pickMax, bookingMin, bookingMax, lastMin, lastMax,
    };
  }

  /* ============================================================
   * Dashboard filter bar — multi-select widgets
   * ============================================================ */
  const QUICK_FILTER_DEFS = [
    { key: "status", x: "P", allLabel: "All Status", title: "Filter by status" },
    { key: "origin", x: "F", allLabel: "All Origins", title: "Filter by origin" },
    { key: "destination", x: "G", allLabel: "All Destinations", title: "Filter by destination" },
    {
      key: "month", x: "R", allLabel: "All Pick Months", title: "Filter by Pick Month",
      sort: (a, b) => {
        const pa = parseMonth(a), pb = parseMonth(b);
        if (pa && pb) return pb.t - pa.t;
        if (pa) return -1;
        if (pb) return 1;
        return a.localeCompare(b);
      },
    },
    {
      key: "year", x: "S", allLabel: "All Years", title: "Filter by Year",
      sort: (a, b) => (Number(b) - Number(a)) || String(b).localeCompare(String(a)),
    },
    { key: "type", x: "X", allLabel: "All TYPE", title: "Filter by TYPE" },
    { key: "brand", x: "O", allLabel: "All Brands", title: "Filter by BRAND" },
    { key: "ageing", allLabel: "All Ageing", title: "Filter by ageing bucket" },
  ];

  function selectValues(engine, c, raw) {
    if (!engine || c === undefined || c < 0) return [];
    try { return engine.uniqueFilterValues(c, raw ? "raw" : undefined) || []; } catch (e) { return []; }
  }

  function valueLabel(v) {
    return v === "" ? "(blank)" : String(v);
  }

  function ageingLabel(v) {
    if (v === "unknown") return "Unknown";
    const d = AGE_DEFS[Number(v)];
    return d ? d.label : String(v);
  }

  function columnHasBlank(engine, c) {
    const col = engine && engine.cols && engine.cols[c];
    if (!col) return false;
    if (col.ids && typeof col.ids.includes === "function" && col.ids.includes(0)) return true;
    const local = engine.local || [];
    for (let i = 0; i < local.length; i++) {
      const v = local[i].values[c];
      if (v == null || String(v) === "") return true;
    }
    if (engine.edits && engine.edits.size) {
      const pubDeleted = engine.pubDeleted;
      for (const [ri, ed] of engine.edits) {
        if (engine.deleted && engine.deleted.has(ri)) continue;
        if (pubDeleted && pubDeleted.has(ri)) continue;
        if (!Object.prototype.hasOwnProperty.call(ed, c)) continue;
        if (ed[c] == null || String(ed[c]) === "") return true;
      }
    }
    return false;
  }

  function columnOptions(engine, c, opts) {
    const out = [];
    let vals = selectValues(engine, c, true);
    const alpha = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    if (opts && opts.sort) vals = vals.slice().sort(opts.sort);
    else if (vals.length <= 4000) vals = vals.slice().sort(alpha);
    if (columnHasBlank(engine, c)) out.push({ value: "", label: "(blank)" });
    for (let i = 0; i < vals.length; i++) {
      out.push({ value: vals[i], label: valueLabel(vals[i]) });
    }
    return out;
  }

  function ageingOptions() {
    const out = AGE_DEFS.map((d, i) => ({ value: String(i), label: d.label }));
    out.push({ value: "unknown", label: "Unknown" });
    return out;
  }

  function columnFilterName(engine, x) {
    if (!engine) return x;
    const map = colMap(engine);
    const c = map[x];
    if (c === undefined || c < 0) return x;
    const h = engine.cols[c].header || "";
    return h ? x + " · " + h : x;
  }

  let showTimer = null;
  function scheduleShow(delay) {
    clearTimeout(showTimer);
    showTimer = setTimeout(() => show(), delay == null ? 140 : delay);
  }

  /* ---- multi-select dropdown widget (shared js/multiselect.js) ---- */
  function closeOpenWidget() {
    if (window.HubMultiSelect) window.HubMultiSelect.closeOpen();
  }

  function createMultiSelect(host, cfg) {
    if (!window.HubMultiSelect) return null;
    return window.HubMultiSelect.create(host, cfg);
  }

  const quickWidgets = {};
  const colWidgets = new Map();
  const pivotFilterWidgets = {};
  let pivotFilterWidgetsBuilt = false;

  function buildPivotFilterWidgets() {
    if (pivotFilterWidgetsBuilt) return;
    if (!window.HubMultiSelect) return;
    pivotFilterWidgetsBuilt = true;
    const labelOf = (v) => (v === "" ? "(blank)" : String(v));
    const defs = [
      {
        key: "month",
        hostId: "dashPivotFMonth",
        allLabel: "Pick Month: All",
        shortLabel: "Pick Month",
        title: "Column Labels filter — Pick Month (Column R) multi-select",
      },
      {
        key: "status",
        hostId: "dashPivotFStatus",
        allLabel: "Status (P): All",
        shortLabel: "Status (P)",
        title: "Column Labels filter — Column P status multi-select",
      },
    ];
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      const host = $(def.hostId);
      if (!host) continue;
      const w = createMultiSelect(host, {
        id: "pivotcol:" + def.key,
        allLabel: def.allLabel,
        shortLabel: def.shortLabel,
        title: def.title,
        labelOf,
        getSelected: () => normValues(pivotColFilters[def.key]),
        setSelected: (arr) => {
          pivotColFilters[def.key] = normValues(arr);
          scheduleShow(120);
        },
        getOptions: () => {
          const p = lastData && lastData.inprocessPivot;
          if (!p) return [];
          const list = def.key === "month" ? (p.monthOptions || []) : (p.statusOptions || []);
          return list.map((v) => ({ value: v, label: labelOf(v) }));
        },
      });
      if (w) pivotFilterWidgets[def.key] = w;
    }
  }

  function syncPivotFilterWidgets() {
    if (!pivotFilterWidgetsBuilt) return;
    for (const k in pivotFilterWidgets) {
      if (pivotFilterWidgets[k]) pivotFilterWidgets[k].sync();
    }
    const clearBtn = $("dashPivotFilterClear");
    if (clearBtn) {
      clearBtn.disabled = !(normValues(pivotColFilters.month).length || normValues(pivotColFilters.status).length);
    }
  }

  const dfrfFilterWidgets = {};
  let dfrfFilterWidgetsBuilt = false;

  function buildDfrfFilterWidgets() {
    if (dfrfFilterWidgetsBuilt) return;
    if (!window.HubMultiSelect) return;
    dfrfFilterWidgetsBuilt = true;
    const defs = [
      {
        key: "status",
        hostId: "dashDfrfFStatus",
        allLabel: "Status: All",
        shortLabel: "Status",
        title: "Column Labels filter — status (DP / FW / RO / RF) multi-select",
      },
      {
        key: "range",
        hostId: "dashDfrfFRange",
        allLabel: "l.a rang: All",
        shortLabel: "l.a rang",
        title: "Column Labels filter — Column AI l.a rang multi-select",
      },
    ];
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      const host = $(def.hostId);
      if (!host) continue;
      const w = createMultiSelect(host, {
        id: "dfrfcol:" + def.key,
        allLabel: def.allLabel,
        shortLabel: def.shortLabel,
        title: def.title,
        labelOf: (v) => {
          if (def.key === "range" && lastData && lastData.dfrfPivot) {
            const opts = lastData.dfrfPivot.rangeOptions || [];
            for (let j = 0; j < opts.length; j++) {
              if (opts[j].value === v) return opts[j].label;
            }
          }
          return v === "" ? "(blank)" : String(v);
        },
        getSelected: () => normValues(dfrfColFilters[def.key]),
        setSelected: (arr) => {
          dfrfColFilters[def.key] = normValues(arr);
          scheduleShow(120);
        },
        getOptions: () => {
          const p = lastData && lastData.dfrfPivot;
          if (!p) return [];
          if (def.key === "status") {
            return (p.statusOptions || []).map((v) => ({ value: v, label: String(v) }));
          }
          return (p.rangeOptions || []).slice();
        },
      });
      if (w) dfrfFilterWidgets[def.key] = w;
    }
  }

  function syncDfrfFilterWidgets() {
    if (!dfrfFilterWidgetsBuilt) return;
    for (const k in dfrfFilterWidgets) {
      if (dfrfFilterWidgets[k]) dfrfFilterWidgets[k].sync();
    }
    const clearBtn = $("dashDfrfFilterClear");
    if (clearBtn) {
      clearBtn.disabled = !(normValues(dfrfColFilters.status).length || normValues(dfrfColFilters.range).length);
    }
  }

  function buildQuickWidget(def) {
    const host = $(filterElId(def.key));
    if (!host) return null;
    const cfg = {
      id: "quick:" + def.key,
      allLabel: def.allLabel,
      shortLabel: def.allLabel.replace(/^All\s+/i, ""),
      title: def.title + " (multi-select)",
      getSelected: () => normValues(filters[def.key]),
      setSelected: (arr) => {
        filters[def.key] = arr;
        scheduleShow(140);
      },
      getOptions: () => {
        const engine = window.hubpnEngine;
        if (!engine) return [];
        if (def.key === "ageing") return ageingOptions();
        const m = colMap(engine);
        const c = m[def.x];
        if (c === undefined || c < 0) return [];
        return columnOptions(engine, c, { sort: def.sort });
      },
    };
    if (def.key === "ageing") cfg.labelOf = ageingLabel;
    return createMultiSelect(host, cfg);
  }

  function ensureColumnWidget(x) {
    if (colWidgets.has(x)) return colWidgets.get(x);
    const engine = window.hubpnEngine;
    if (!engine) return null;
    const map = colMap(engine);
    const c = map[x];
    if (c === undefined || c < 0) return null;
    const name = columnFilterName(engine, x);
    const item = document.createElement("div");
    item.className = "dash-col-item";
    item.dataset.col = x;
    const host = document.createElement("div");
    host.className = "ms";
    host.dataset.col = x;
    const xBtn = document.createElement("button");
    xBtn.type = "button";
    xBtn.className = "ms-remove";
    xBtn.dataset.colRemove = x;
    xBtn.title = "Remove " + name + " filter";
    xBtn.setAttribute("aria-label", "Remove " + name + " filter");
    xBtn.textContent = "✕";
    item.appendChild(host);
    item.appendChild(xBtn);
    const cfg = {
      id: "col:" + x,
      allLabel: name,
      shortLabel: name,
      title: "Filter by " + name + " (multi-select)",
      getSelected: () => normValues((filters.cols || {})[x]),
      setSelected: (arr) => {
        if (!filters.cols) filters.cols = {};
        filters.cols[x] = arr;
        scheduleShow(140);
      },
      getOptions: () => {
        const eng = window.hubpnEngine;
        if (!eng) return [];
        const m = colMap(eng);
        const cc = m[x];
        if (cc === undefined || cc < 0) return [];
        return columnOptions(eng, cc);
      },
    };
    const w = createMultiSelect(host, cfg);
    if (!w) return null;
    w.item = item;
    colWidgets.set(x, w);
    return w;
  }

  function renderColumnFilters() {
    const host = $("dashColFilters");
    if (!host) return;
    const engine = window.hubpnEngine;
    if (!engine) return;
    const keys = Object.keys(filters.cols || {});
    for (const [x, w] of Array.from(colWidgets.entries())) {
      if (keys.indexOf(x) === -1) {
        if (w.isOpen) closeOpenWidget();
        w.item.remove();
        colWidgets.delete(x);
      }
    }
    for (let i = 0; i < keys.length; i++) {
      const x = keys[i];
      const w = colWidgets.get(x) || ensureColumnWidget(x);
      if (!w) continue;
      if (w.item.parentNode !== host) host.appendChild(w.item);
      w.sync();
    }
    host.hidden = keys.length === 0;
  }

  function fillColumnPicker(engine) {
    const sel = $("dashColSelect");
    if (!sel) return;
    const opts = [`<option value="">Choose any column…</option>`];
    for (let c = 0; c < engine.cols.length; c++) {
      const col = engine.cols[c];
      opts.push(`<option value="${esc(col.x)}">${esc(col.x + " · " + (col.header || ""))}</option>`);
    }
    sel.innerHTML = opts.join("");
    sel.value = "";
  }

  function addColumnFilterFromPicker() {
    const sel = $("dashColSelect");
    const engine = window.hubpnEngine;
    if (!sel || !engine) return;
    const x = sel.value;
    if (!x) return;
    const map = colMap(engine);
    if (map[x] === undefined || map[x] < 0) return;
    if (!filters.cols) filters.cols = {};
    if (!Object.prototype.hasOwnProperty.call(filters.cols, x)) filters.cols[x] = [];
    renderColumnFilters();
    const w = colWidgets.get(x);
    if (w) {
      w.item.scrollIntoView({ block: "nearest", inline: "nearest" });
      w.open();
    }
    sel.value = "";
  }

  function buildFilters() {
    const engine = window.hubpnEngine;
    if (!engine || !engine.cols || !engine.cols.length) return;

    if (!buildFilters._quickBuilt) {
      buildFilters._quickBuilt = true;
      for (let i = 0; i < QUICK_FILTER_DEFS.length; i++) {
        const def = QUICK_FILTER_DEFS[i];
        quickWidgets[def.key] = buildQuickWidget(def);
      }
    }
    if (!buildFilters._pickerBuilt) {
      buildFilters._pickerBuilt = true;
      fillColumnPicker(engine);
    }

    // keep text inputs in sync (without disturbing the field being typed in)
    for (const key of ["search", "minAmt", "maxAmt", "from", "to"]) {
      const el = $(filterElId(key));
      if (el && document.activeElement !== el && el.value !== String(filters[key] || "")) {
        el.value = String(filters[key] || "");
      }
    }
    for (const k in quickWidgets) {
      if (quickWidgets[k]) quickWidgets[k].sync();
    }
    buildPivotFilterWidgets();
    syncPivotFilterWidgets();
    buildDfrfFilterWidgets();
    syncDfrfFilterWidgets();
    renderColumnFilters();

    // event bindings (first call only)
    if (!buildFilters._bound) {
      buildFilters._bound = true;
      const pClear = $("dashPivotFilterClear");
      if (pClear) {
        pClear.addEventListener("click", () => {
          pivotColFilters.month = [];
          pivotColFilters.status = [];
          closeOpenWidget();
          show();
        });
      }
      const dClear = $("dashDfrfFilterClear");
      if (dClear) {
        dClear.addEventListener("click", () => {
          dfrfColFilters.status = [];
          dfrfColFilters.range = [];
          closeOpenWidget();
          show();
        });
      }
      ["search", "minAmt", "maxAmt"].forEach((key) => {
        const el = $(filterElId(key));
        if (el) el.addEventListener("input", () => {
          filters[key] = el.value;
          scheduleShow(300);
        });
      });
      ["from", "to"].forEach((key) => {
        const el = $(filterElId(key));
        if (el) el.addEventListener("change", () => {
          filters[key] = el.value;
          scheduleShow(20);
        });
      });
      const picker = $("dashColSelect");
      if (picker) {
        picker.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            addColumnFilterFromPicker();
          }
        });
      }
      const addBtn = $("dashColAddBtn");
      if (addBtn) addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        addColumnFilterFromPicker();
      });
      const clearBtn = $("dashClearBtn");
      if (clearBtn) clearBtn.addEventListener("click", clearFilters);
      const chips = $("dashChips");
      if (chips) {
        chips.addEventListener("click", (e) => {
          const btn = e.target.closest("[data-dash-chip]");
          if (btn) {
            const key = btn.dataset.dashChip;
            if (!key || !Object.prototype.hasOwnProperty.call(FILTER_DEFAULTS, key)) return;
            const isArr = Array.isArray(FILTER_DEFAULTS[key]);
            filters[key] = isArr ? [] : "";
            if (!isArr) {
              const el = $(filterElId(key));
              if (el) el.value = "";
            }
            show();
            return;
          }
          const colBtn = e.target.closest("[data-dash-col-chip]");
          if (colBtn) {
            const x = colBtn.dataset.dashColChip;
            if (x && filters.cols && Object.prototype.hasOwnProperty.call(filters.cols, x)) {
              delete filters.cols[x];
              show();
            }
          }
        });
      }
      const colHost = $("dashColFilters");
      if (colHost) {
        colHost.addEventListener("click", (e) => {
          const btn = e.target.closest("[data-col-remove]");
          if (!btn) return;
          const x = btn.dataset.colRemove;
          if (x && filters.cols && Object.prototype.hasOwnProperty.call(filters.cols, x)) {
            delete filters.cols[x];
            show();
          }
        });
      }
    }
  }

  function filterElId(key) {
    return {
      search: "dashSearch",
      status: "dashFStatus",
      origin: "dashFOrigin",
      destination: "dashFDest",
      month: "dashFMonth",
      year: "dashFYear",
      type: "dashFType",
      brand: "dashFBrand",
      ageing: "dashFAgeing",
      from: "dashFFrom",
      to: "dashFTo",
      minAmt: "dashFMinAmt",
      maxAmt: "dashFMaxAmt",
    }[key];
  }

  function clearFilters() {
    closeOpenWidget();
    filters = freshFilters();
    pivotColFilters.month = [];
    pivotColFilters.status = [];
    dfrfColFilters.status = [];
    dfrfColFilters.range = [];
    ["search", "minAmt", "maxAmt", "from", "to"].forEach((key) => {
      const el = $(filterElId(key));
      if (el) el.value = "";
    });
    show();
  }

  const FILTER_LABELS = {
    search: "Search",
    status: "Status",
    origin: "Origin",
    destination: "Destination",
    month: "Pick Month",
    year: "Year",
    type: "TYPE",
    brand: "Brand",
    ageing: "Ageing",
    from: "Pick Date ≥",
    to: "Pick Date ≤",
    minAmt: "Amount ≥",
    maxAmt: "Amount ≤",
  };

  function formatSelectedSummary(labels, max) {
    if (labels.length <= max) return labels.join(", ");
    return labels.slice(0, max).join(", ") + " +" + (labels.length - max);
  }

  function renderFilterChips() {
    const host = $("dashChips");
    if (!host) return;
    const engine = window.hubpnEngine;
    const chips = [];
    for (const key of Object.keys(FILTER_DEFAULTS)) {
      if (Array.isArray(FILTER_DEFAULTS[key])) {
        const vals = normValues(filters[key]);
        if (!vals.length) continue;
        const labels = vals.map((v) => (key === "ageing" ? ageingLabel(v) : valueLabel(v)));
        chips.push(`<button type="button" class="chip" data-dash-chip="${key}" title="Remove filter — ${esc(labels.join(", "))}">` +
          `<span>${esc(FILTER_LABELS[key])}: ${esc(formatSelectedSummary(labels, 2))}</span> ✕</button>`);
        continue;
      }
      let val = String(filters[key] || "").trim();
      if (!val) continue;
      chips.push(`<button type="button" class="chip" data-dash-chip="${key}" title="Remove filter">` +
        `<span>${esc(FILTER_LABELS[key])}: ${esc(val)}</span> ✕</button>`);
    }
    const cols = filters.cols || {};
    for (const x of Object.keys(cols)) {
      const vals = normValues(cols[x]);
      if (!vals.length) continue;
      const name = columnFilterName(engine, x);
      const labels = vals.map(valueLabel);
      chips.push(`<button type="button" class="chip" data-dash-col-chip="${esc(x)}" title="Remove filter — ${esc(name)}: ${esc(labels.join(", "))}">` +
        `<span>${esc(name)}: ${esc(formatSelectedSummary(labels, 2))}</span> ✕</button>`);
    }
    host.innerHTML = chips.join("");
    host.hidden = chips.length === 0;
  }

  /* ============================================================
   * Rendering
   * ============================================================ */
  let lastData = null;
  let lastRefs = null;
  let lastMetric = "count";
  let showToken = 0;
  let drill = null;
  let drillEditing = null;

  function renderKpis(engine, d) {
    const cs = engine.changeSummary ? engine.changeSummary() : { added: 0, edited: 0, deleted: 0 };
    const fCount = activeFilterCount();
    const hasLocalChanges = cs.added || cs.edited || cs.deleted;
    const localNote = hasLocalChanges ? ` · local: +${fmtInt(cs.added)} / ${fmtInt(cs.edited)} edit / ${fmtInt(cs.deleted)} del` : "";
    const shipmentLabel = fCount ? "Filtered Shipments" : "Total Shipments";
    const kpis = [
      { label: shipmentLabel, value: fmtInt(d.totalRows), note: (fCount ? `of ${fmtInt(d.universeRows)} rows · ${fmtInt(d.universeRows - d.totalRows)} filtered out` : `${fmtInt(engine.nBase)} original sheet rows`) + localNote, dd: { k: "all", title: shipmentLabel, desc: fCount ? "Rows matching current dashboard filters" : "All rows in the dashboard" } },
      { label: "Unique CNs", value: fmtInt(d.uniqueCns), note: "Tracking CNs: " + fmtInt(d.trackingRows), dd: { k: "nonblank", x: "B", title: "Unique CNs", desc: `Rows with a CN (Column B) · unique CNs: ${fmtInt(d.uniqueCns)}` } },
      { label: "Total Amount", value: fmtMoneyCompact(d.amountSum), note: fmtMoneyFull(d.amountSum), dd: { k: "nonblank", x: "K", title: "Total Amount", desc: `Rows with Amount (Column K) · total: ${fmtMoneyFull(d.amountSum)}` } },
      { label: "Deposit Received", value: fmtMoneyCompact(d.depositSum), note: "Outstanding: " + fmtMoneyCompact(d.amountSum - d.depositSum), dd: { k: "nonblank", x: "L", title: "Deposit Received", desc: `Rows with Deposit Received (Column L) · total: ${fmtMoneyFull(d.depositSum)}` } },
      { label: "Avg Amount / Row", value: "Rs " + fmtInt(d.avgAmount), note: "Max single: " + fmtMoneyFull(d.amountMax), dd: { k: "all", title: "Avg Amount / Row", desc: "All rows used for the average amount" } },
      { label: "Tracked Shipments", value: fmtInt(d.trackingRows), note: fmtPct(d.trackingRows, d.totalRows) + " of rows · DeliveryDate " + fmtInt(d.deliveryRows), dd: { k: "nonblank", x: "BO", title: "Tracked Shipments", desc: "Rows with Tracking CN (Column BO)" } },
    ];
    const host = $("dashKpis");
    if (host) {
      host.innerHTML = kpis.map((k) =>
        `<div class="kpi dash-kpi kpi-click"${ddClickAttrs(k.dd, "Click to view matching rows — " + k.label)}>` +
          `<div class="kpi-label">${esc(k.label)}</div>` +
          `<div class="kpi-value" title="${esc(k.value)}">${esc(k.value)}</div>` +
          `<div class="kpi-note">${esc(k.note)}</div>` +
        `</div>`
      ).join("");
    }
  }

  function renderStatusDonut(d) {
    const top = d.statuses.slice(0, 9);
    const rest = d.statuses.slice(9);
    const slices = top.map((s, i) => ({ label: s.label, n: s.n, amt: s.amt, color: STATUS_PALETTE[i], dd: { k: "eq", x: "P", v: s.key } }));
    if (rest.length) {
      let n = 0, amt = 0;
      for (const s of rest) { n += s.n; amt += s.amt; }
      slices.push({ label: "Other (" + rest.length + ")", n, amt, color: OTHER_COLOR, other: true, dd: { k: "statusOther" } });
    }
    const sum = slices.reduce((a, s) => a + s.n, 0) || 1;
    const R = 70;
    const C = 2 * Math.PI * R;
    let off = 0;
    let circles = "";
    for (const s of slices) {
      const len = (s.n / sum) * C;
      if (len <= 0) continue;
      const tip = `${s.label}: ${fmtShipments(s.n)} (${fmtPct(s.n, sum)}) · Rs ${fmtInt(s.amt)} · click to view rows`;
      circles += `<circle cx="100" cy="100" r="${R}" fill="none" stroke="${s.color}" stroke-width="26" ` +
        `stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" ` +
        `transform="rotate(-90 100 100)" class="donut-slice"${ddAttr(s.dd)}><title>${esc(tip)}</title></circle>`;
      off += len;
    }
    const donutHost = $("dashStatusDonut");
    if (donutHost) {
      const centerDd = ` class="donut-center"${ddAttr({ k: "all", title: "Status Breakdown — Total", desc: "All rows matching current dashboard filters" })}`;
      donutHost.innerHTML = d.totalRows
        ? `<svg viewBox="0 0 200 200" role="img" aria-label="Shipments by status">` +
            `<circle cx="100" cy="100" r="${R}" fill="none" stroke="#eef2f7" stroke-width="26"/>` +
            circles +
            `<g${centerDd}><title>Click to view all ${esc(fmtInt(d.totalRows))} rows</title>` +
            `<text x="100" y="96" text-anchor="middle" class="donut-num">${esc(fmtCompactInt(sum))}</text>` +
            `<text x="100" y="114" text-anchor="middle" class="donut-sub">Shipments</text></g>` +
          `</svg>`
        : `<p class="muted" style="padding:20px 0">No rows match the current filters.</p>`;
    }
    const legHost = $("dashStatusLegend");
    if (legHost) {
      legHost.innerHTML = slices.map((s) =>
        `<div class="dleg dleg-click"${ddClickAttrs(s.dd, s.label + ": " + fmtInt(s.n) + " shipments · " + fmtPct(s.n, sum) + " · Rs " + fmtInt(s.amt) + " — click to view rows")}>` +
          `<span class="dleg-dot" style="background:${s.color}"></span>` +
          `<span class="dleg-name">${esc(s.label)}</span>` +
          `<span class="dleg-count">${fmtInt(s.n)}</span>` +
          `<span class="dleg-pct">${fmtPct(s.n, sum)}</span>` +
        `</div>`
      ).join("");
    }
  }

  function renderMonthlyChart(d, metric) {
    const host = $("dashMonthlyChart");
    const note = $("dashMonthlyNote");
    if (!host) return;
    const months = d.months;
    if (!months.length) {
      host.innerHTML = `<p class="muted" style="padding:20px 0">Monthly trend ke liye koi valid Pick Month nahi mila.</p>`;
      if (note) note.textContent = "";
      return;
    }
    const W = 860, H = 300, ml = 62, mr = 14, mt = 16, mb = 56;
    const pw = W - ml - mr, ph = H - mt - mb;
    const vals = months.map((m) => (metric === "amount" ? m.amt : m.n));
    const rawMax = Math.max.apply(null, vals.concat([1]));
    const max = niceMax(rawMax);
    const bw = pw / months.length;
    const barW = Math.min(32, Math.max(5, bw * 0.62));
    const gradTop = metric === "amount" ? "#0d9488" : "#6366f1";
    const gradBot = metric === "amount" ? "#22d3ee" : "#a5b4fc";

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly trend">`;
    svg += `<defs><linearGradient id="dashBarGrad" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0%" stop-color="${gradTop}"/><stop offset="100%" stop-color="${gradBot}"/>` +
      `</linearGradient></defs>`;
    for (let i = 0; i <= 4; i++) {
      const y = mt + ph - (ph * i) / 4;
      const v = (max * i) / 4;
      svg += `<line x1="${ml}" y1="${y.toFixed(1)}" x2="${W - mr}" y2="${y.toFixed(1)}" ` +
        `stroke="${i === 0 ? "#cbd5e1" : "#e2e8f0"}" stroke-width="1"/>`;
      svg += `<text x="${ml - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="dchart-axis">` +
        esc(metric === "amount" ? fmtAxisMoney(v) : fmtAxisCount(v)) + `</text>`;
    }
    months.forEach((m, i) => {
      const v = vals[i];
      const h = Math.max(0.5, (v / max) * ph);
      const x = ml + i * bw + (bw - barW) / 2;
      const y = mt + ph - h;
      const tip = `${m.labelFull}: ${fmtShipments(m.n)} · Rs ${fmtInt(m.amt)} · click to view rows`;
      const mdd = ` class="dchart-bar"${ddAttr({ k: "month", v: m.key })}`;
      svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" ` +
        `rx="3" fill="url(#dashBarGrad)"${mdd}><title>${esc(tip)}</title></rect>`;
      const cx = ml + i * bw + bw / 2;
      const ly = mt + ph + 15;
      svg += `<text x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="end" ` +
        `transform="rotate(-42 ${cx.toFixed(1)} ${ly.toFixed(1)})" class="dchart-xlabel dchart-click"${ddAttr({ k: "month", v: m.key })}>${esc(m.short)}</text>`;
    });
    svg += `</svg>`;
    host.innerHTML = svg;

    const peakIdx = vals.indexOf(rawMax);
    const peak = months[peakIdx];
    if (note) {
      const peakAttrs = ` class="dnote-click"${ddClickAttrs({ k: "month", v: peak.key }, "Click to view " + peak.labelFull + " rows")}`;
      if (metric === "amount") {
        const avg = d.amountSum / months.length;
        note.innerHTML = `Peak amount month: <strong${peakAttrs}>${esc(peak.labelFull)}</strong> — ${fmtMoneyFull(peak.amt)} · Avg/month: ${fmtMoneyCompact(avg)}`;
      } else {
        const total = months.reduce((a, m) => a + m.n, 0);
        note.innerHTML = `Peak month: <strong${peakAttrs}>${esc(peak.labelFull)}</strong> — ${esc(fmtShipments(peak.n))} · Avg/month: ${fmtInt(total / months.length)}`;
      }
    }
  }

  function renderBarList(hostId, items, opts) {
    opts = opts || {};
    const host = $(hostId);
    if (!host) return;
    if (!items || !items.length || !opts.total) {
      host.innerHTML = `<p class="muted">No data available.</p>`;
      return;
    }
    const total = opts.total || 1;
    const max = Math.max.apply(null, items.map((i) => i.n).concat([1]));
    host.innerHTML = items.map((it, i) => {
      const width = Math.max(1.2, (it.n / max) * 100);
      const tip = `${it.label}: ${fmtShipments(it.n)} (${fmtPct(it.n, total)}) · Rs ${fmtInt(it.amt)}`;
      const bg = it.color || opts.color || "";
      const payload = opts.drill ? opts.drill(it, i) : null;
      const dd = payload ? ddAttr(payload) + ` role="button" tabindex="0"` : "";
      const clickCls = payload ? " dbar-click" : "";
      const clickTip = payload ? " · click to view rows" : "";
      return `<div class="dbar${clickCls}"${dd} title="${esc(tip + clickTip)}">` +
        `<div class="dbar-head">` +
          `<span class="dbar-label">${opts.rank ? `<span class="dbar-rank">${i + 1}</span>` : ""}${esc(it.label)}</span>` +
          `<span class="dbar-val">${fmtInt(it.n)}<small>${fmtPct(it.n, total)}</small></span>` +
        `</div>` +
        `<div class="dbar-track"><div class="dbar-fill" style="width:${width.toFixed(2)}%${bg ? ";background:" + bg : ""}"></div></div>` +
      `</div>`;
    }).join("");
  }

  function renderStatusTable(d) {
    const host = $("dashStatusTable");
    if (!host) return;
    const colorByKey = new Map();
    d.statuses.forEach((s, i) => colorByKey.set(s.key, i < 9 ? STATUS_PALETTE[i] : OTHER_COLOR));
    const total = d.totalRows || 1;
    const rows = d.statuses.map((s) => {
      const avg = s.n ? s.amt / s.n : 0;
      return `<tr class="drow-click"${ddClickAttrs({ k: "eq", x: "P", v: s.key }, "Status " + s.label + " — click to view " + fmtInt(s.n) + " rows")}>` +
        `<td><span class="sdot" style="background:${colorByKey.get(s.key)}"></span><strong>${esc(s.label)}</strong></td>` +
        `<td class="num">${fmtInt(s.n)}</td>` +
        `<td class="num">${fmtPct(s.n, total)}</td>` +
        `<td class="num">${fmtInt(s.amt)}</td>` +
        `<td class="num">${fmtInt(avg)}</td>` +
      `</tr>`;
    }).join("");
    const avgTotal = d.totalRows ? d.amountSum / d.totalRows : 0;
    const foot = `<tr class="drow-click"${ddClickAttrs({ k: "all", title: "Status Details — Total", desc: "All rows matching current dashboard filters" }, "Total — click to view " + fmtInt(d.totalRows) + " rows")}>` +
      `<td>Total</td>` +
      `<td class="num">${fmtInt(d.totalRows)}</td>` +
      `<td class="num">${d.totalRows ? "100.0%" : "0.0%"}</td>` +
      `<td class="num">${fmtInt(d.amountSum)}</td>` +
      `<td class="num">${fmtInt(avgTotal)}</td>` +
    `</tr>`;
    host.innerHTML = d.statuses.length
      ? rows + foot
      : `<tr><td colspan="5" class="muted" style="text-align:center;padding:18px">No rows match the current filters.</td></tr>`;
  }

  function renderFacts(engine, d, ms) {
    const host = $("dashFacts");
    const fillHost = $("dashFillRates");
    if (!host || !fillHost) return;
    const cs = engine.changeSummary ? engine.changeSummary() : { added: 0, edited: 0, deleted: 0 };
    const hasChanges = cs.added || cs.edited || cs.deleted;
    const changeText = hasChanges
      ? `+${fmtInt(cs.added)} added · ${fmtInt(cs.edited)} edited · ${fmtInt(cs.deleted)} deleted`
      : "None (original sheet data)";
    const yHtml = d.years.length
      ? d.years.map(([y, n]) => {
          const yr = String(y);
          const dd = { k: "pickYear", v: yr, title: "Year " + yr, desc: `Pick Month (Column R) year = ${yr}` };
          return `<span class="dnote-click"${ddClickAttrs(dd, "Year " + yr + ": " + fmtInt(n) + " rows — click to view rows")}>${esc(yr)}: ${fmtInt(n)}</span>`;
        }).join(" · ")
      : "—";
    const fs = engine.formulaStatus ? engine.formulaStatus() : { loaded: false };
    const formulaText = fs.loaded
      ? `Live ✓ · NOW() = ${fs.nowDate} (serial ${fs.now}) · recalc ${fmtInt(ms)} ms`
      : "Not loaded";
    const fCount = activeFilterCount();
    const facts = [
      { label: "Sheet / source", val: `${engine.meta ? engine.meta.sheet : "all"} · ${(engine.meta && engine.meta.sourceFile) || "master hub pn 10-oct-26.xlsx"}` },
      { label: "Rows in dashboard", val: `${fmtInt(d.totalRows)} of ${fmtInt(d.universeRows)}${fCount ? ` · ${fCount} filter(s) active` : " · no filters"}`, dd: { k: "all", title: "Rows in dashboard", desc: "All rows matching current dashboard filters" } },
      { label: "Pick Date range", val: d.pickMin && d.pickMax ? `${d.pickMin} → ${d.pickMax}` : "—", dd: d.pickMin && d.pickMax ? { k: "iso", x: "Q", title: "Pick Date range", desc: `Rows with a valid Pick Date (Column Q) · ${d.pickMin} → ${d.pickMax}` } : null },
      { label: "Booking Date range", val: d.bookingMin && d.bookingMax ? `${d.bookingMin} → ${d.bookingMax}` : "—", dd: d.bookingMin && d.bookingMax ? { k: "iso", x: "J", title: "Booking Date range", desc: `Rows with a valid Booking Date (Column J) · ${d.bookingMin} → ${d.bookingMax}` } : null },
      { label: "Last Activity range", val: d.lastMin && d.lastMax ? `${d.lastMin} → ${d.lastMax}` : "—", dd: d.lastMin && d.lastMax ? { k: "iso", x: "V", title: "Last Activity range", desc: `Rows with a valid Last Activity (Column V) · ${d.lastMin} → ${d.lastMax}` } : null },
      { label: "Year split (Pick Date)", val: yHtml, html: true },
      { label: "Unique Origins / Destinations", val: `${fmtInt(d.origins.unique)} / ${fmtInt(d.destinations.unique)}` },
      { label: "Amount range", val: d.totalRows ? `${fmtMoneyFull(d.minAmount)} → ${fmtMoneyFull(d.amountMax)}` : "—", dd: d.totalRows ? { k: "nonblank", x: "K", title: "Amount range", desc: `Rows with Amount (Column K) · range ${fmtMoneyFull(d.minAmount)} → ${fmtMoneyFull(d.amountMax)}` } : null },
      { label: "Deposit received rows", val: `${fmtInt(d.depositCount)} (${fmtPct(d.depositCount, d.totalRows)}) · ${fmtMoneyCompact(d.depositSum)}`, dd: { k: "nonblank", x: "L", title: "Deposit received rows", desc: "Rows with Deposit Received (Column L)" } },
      { label: "Tracking data (BO CN)", val: `${fmtInt(d.trackingRows)} (${fmtPct(d.trackingRows, d.totalRows)}) · DeliveryDate ${fmtInt(d.deliveryRows)}`, dd: { k: "nonblank", x: "BO", title: "Tracking data (BO CN)", desc: "Rows with Tracking CN (Column BO)" } },
      { label: "Local changes", val: changeText },
      { label: "Live formulas", val: formulaText },
    ];
    host.innerHTML = facts.map((f) => {
      const attrs = f.dd ? ddClickAttrs(f.dd, "Click to view matching rows — " + f.label) : "";
      const cls = "dfact" + (f.dd ? " dfact-click" : "") + (f.html ? " dfact-html" : "");
      const inner = f.html ? f.val : esc(f.val);
      return `<div class="${cls}"${attrs}><span>${esc(f.label)}</span><strong>${inner}</strong></div>`;
    }).join("");

    fillHost.innerHTML = d.fillRates.map((f) => {
      const cls = f.pct >= 80 ? "" : f.pct >= 30 ? " warn" : " low";
      const title = f.label + ": " + fmtInt(f.filled) + " / " + fmtInt(f.total) + " rows";
      const dd = f.x ? { k: "nonblank", x: f.x, title: "Fill rate — " + f.label, desc: `Rows where ${f.label} is filled (${fmtInt(f.filled)} of ${fmtInt(f.total)})` } : null;
      const attrs = dd ? ddClickAttrs(dd, title + " — click to view filled rows") : ` title="${esc(title)}"`;
      return `<div class="dfill${dd ? " dfill-click" : ""}"${attrs}>` +
        `<div class="dfill-head"><span class="dfill-label">${esc(f.label)}</span>` +
        `<span class="dfill-val">${fmtInt(f.filled)} · ${f.pct.toFixed(1)}%</span></div>` +
        `<div class="dfill-track"><div class="dfill-bar${cls}" style="width:${Math.max(0.6, Math.min(100, f.pct)).toFixed(1)}%"></div></div>` +
      `</div>`;
    }).join("");
  }

  function inprocessPivotColFilterActive() {
    return normValues(pivotColFilters.month).length > 0 || normValues(pivotColFilters.status).length > 0;
  }

  function renderInprocessPivot(d) {
    const host = $("dashPivotTable");
    if (!host) return;
    const p = d.inprocessPivot;
    if (!p) return;
    const months = p.months || [];
    const statuses = p.statuses || [];
    const statusLabels = p.statusLabels || [];
    const nCols = 1 + months.length + statusLabels.length + 1;
    let groups = `<th class="pivot-left pivot-count">Count of cn</th>`;
    if (months.length) groups += `<th class="pivot-group" colspan="${months.length}" title="Column Labels — Column R Pick Month">Column Labels</th>`;
    if (statusLabels.length) groups += `<th class="pivot-group" colspan="${statusLabels.length}" title="Column Labels — Column P status">Column Labels</th>`;
    groups += `<th class="pivot-group pivot-gt-head"></th>`;
    let html = `<thead>` +
      `<tr class="pivot-group-row">${groups}</tr>` +
      `<tr class="pivot-col-row">` +
        `<th class="pivot-left">Row Labels</th>` +
        months.map((m) => `<th title="Column R · Pick Month">${esc(m)}</th>`).join("") +
        statuses.map((s, i) => `<th title="Column P · status">${esc(statusLabels[i])}</th>`).join("") +
        `<th class="pivot-gt-head">Grand Total</th>` +
      `</tr>` +
    `</thead><tbody>`;
    if (!p.hubs.length) {
      const msg = inprocessPivotColFilterActive()
        ? "No in-process rows match the selected Column Labels filter (Pick Month / status)."
        : "No in-process rows match the current dashboard filters.";
      html += `<tr><td class="pivot-empty muted" colspan="${nCols}">${esc(msg)}</td></tr>`;
    } else {
      const pcell = (n, attrs, extraCls) => {
        const cls = "num" + (extraCls ? " " + extraCls : "");
        if (!n) return `<td class="${cls}"></td>`;
        return `<td class="${cls} pivot-click" data-pv-cell="1"${attrs} title="Click to view ${esc(String(n))} rows">${esc(String(n))}</td>`;
      };
      for (const h of p.hubs) {
        const hubAttr = ` data-pv-hub="${esc(h.label)}"`;
        html += `<tr>` +
          `<th scope="row" class="pivot-left pivot-click" data-pv-cell="1"${hubAttr} title="Click to view all rows of ${esc(h.label)}">${esc(h.label)}</th>` +
          h.months.map((n, i) => pcell(n, `${hubAttr} data-pv-month="${esc(months[i])}"`, "")).join("") +
          h.statuses.map((n, i) => pcell(n, `${hubAttr} data-pv-status="${esc(statuses[i])}"`, "")).join("") +
          pcell(h.total, hubAttr, "pivot-gt") +
        `</tr>`;
      }
      const t = p.totals;
      html += `<tr class="pivot-total-row">` +
        `<th scope="row" class="pivot-left pivot-click" data-pv-cell="1" title="Click to view all in-process rows">Grand Total</th>` +
        t.months.map((n, i) => pcell(n, `data-pv-month="${esc(months[i])}"`, "")).join("") +
        t.statuses.map((n, i) => pcell(n, `data-pv-status="${esc(statuses[i])}"`, "")).join("") +
        pcell(t.total, "", "pivot-gt") +
      `</tr>`;
    }
    html += `</tbody>`;
    host.innerHTML = html;

    const note = $("dashPivotNote");
    if (note) {
      const mOpts = p.monthOptions || [];
      const sOpts = p.statusOptions || [];
      const mCount = fmtInt(months.length) + (mOpts.length !== months.length ? ` of ${fmtInt(mOpts.length)}` : "");
      const sCount = fmtInt(statuses.length) + (sOpts.length !== statuses.length ? ` of ${fmtInt(sOpts.length)}` : "");
      const colBits = [];
      if ((p.selectedMonths || []).length) colBits.push(`Pick Month = ${p.selectedMonths.map((m) => m === "" ? "(blank)" : m).join(", ")}`);
      if ((p.selectedStatuses || []).length) colBits.push(`status = ${p.selectedStatuses.map((s) => s === "" ? "(blank)" : s).join(", ")}`);
      const selYearVals = normValues(filters.year);
      const yearText = p.year
        ? `Year ${p.year}`
        : (selYearVals.length ? `Years ${selYearVals.join(", ")}` : "All Years");
      note.textContent = `Count of cn · Row Labels = Column BB main station · Column Labels = Column R Pick Month (${mCount}) + ` +
        `Column P in-process status (${sCount}) · ` +
        `${yearText} · ` +
        `${fmtInt(p.hubs.length)} stations` +
        (colBits.length ? ` · Column Labels filter: ${colBits.join(" · ")}` : "") +
        ` · kisi bhi value par click karein us ke rows dekhne ke liye · dashboard filters applied`;
    }
    const badge = $("dashPivotBadge");
    if (badge) {
      const selYearValsBadge = normValues(filters.year);
      const badgeYear = p.year || (selYearValsBadge.length ? selYearValsBadge.join(", ") : "All Years");
      badge.textContent = `${fmtInt(p.totals.total)} in-process CNs · ${badgeYear}` +
        (inprocessPivotColFilterActive() ? " · column filter" : "");
    }
    syncPivotFilterWidgets();
  }

  function dfrfColFilterActive() {
    return normValues(dfrfColFilters.status).length > 0 || normValues(dfrfColFilters.range).length > 0;
  }

  function renderDfrfPivot(d) {
    const host = $("dashDfrfTable");
    if (!host) return;
    const p = d.dfrfPivot;
    if (!p) return;
    const ranges = p.ranges || [];
    const nCols = 1 + ranges.length + 1;
    let groups = `<th class="pivot-left pivot-count">Count of cn</th>`;
    if (ranges.length) groups += `<th class="pivot-group" colspan="${ranges.length}" title="Column Labels — Column AI l.a rang">Column Labels</th>`;
    groups += `<th class="pivot-group pivot-gt-head"></th>`;
    let html = `<thead>` +
      `<tr class="pivot-group-row">${groups}</tr>` +
      `<tr class="pivot-col-row">` +
        `<th class="pivot-left">Row Labels</th>` +
        ranges.map((b) => `<th title="Column AI · l.a rang">${esc(b.label)}</th>`).join("") +
        `<th class="pivot-gt-head">Grand Total</th>` +
      `</tr>` +
    `</thead><tbody>`;
    if (!p.hubs.length) {
      const msg = dfrfColFilterActive()
        ? "No DP / FW / RO / RF rows match the selected Column Labels filter (status / l.a rang)."
        : "No DP / FW / RO / RF rows match the current dashboard filters.";
      html += `<tr><td class="pivot-empty muted" colspan="${nCols}">${esc(msg)}</td></tr>`;
    } else {
      const pcell = (n, attrs, extraCls) => {
        const cls = "num" + (extraCls ? " " + extraCls : "");
        if (!n) return `<td class="${cls}"></td>`;
        return `<td class="${cls} pivot-click" data-df-cell="1"${attrs} title="Click to view ${esc(fmtInt(n))} rows">${esc(fmtInt(n))}</td>`;
      };
      for (const h of p.hubs) {
        const hubAttr = ` data-df-hub="${esc(h.label)}"`;
        html += `<tr>` +
          `<th scope="row" class="pivot-left pivot-click" data-df-cell="1"${hubAttr} title="Click to view all DP / FW / RO / RF rows of ${esc(h.label)}">${esc(h.label)}</th>` +
          h.counts.map((n, i) => pcell(n, `${hubAttr} data-df-range="${esc(ranges[i].key)}"`, "")).join("") +
          pcell(h.total, hubAttr, "pivot-gt") +
        `</tr>`;
      }
      const t = p.totals;
      html += `<tr class="pivot-total-row">` +
        `<th scope="row" class="pivot-left pivot-click" data-df-cell="1" title="Click to view all DP / FW / RO / RF rows">Grand Total</th>` +
        t.counts.map((n, i) => pcell(n, `data-df-range="${esc(ranges[i].key)}"`, "")).join("") +
        pcell(t.total, "", "pivot-gt") +
      `</tr>`;
    }
    html += `</tbody>`;
    host.innerHTML = html;

    const note = $("dashDfrfNote");
    if (note) {
      const rOpts = p.rangeOptions || [];
      const sOpts = p.statusOptions || [];
      const colBits = [];
      if ((p.selectedStatuses || []).length) colBits.push(`status = ${p.selectedStatuses.join(", ")}`);
      if ((p.selectedRanges || []).length) {
        const labels = p.selectedRanges.map((k) => {
          for (let j = 0; j < rOpts.length; j++) if (rOpts[j].value === k) return rOpts[j].label;
          return k;
        });
        colBits.push(`l.a rang = ${labels.join(", ")}`);
      }
      note.textContent = `Count of cn · Row Labels = Column BB main station · Column Labels = Column AI l.a rang (` +
        `${fmtInt(ranges.length)}${rOpts.length !== ranges.length ? ` of ${fmtInt(rOpts.length)}` : ""}) · ` +
        `statuses DP / FW / RO / RF · ${fmtInt(p.hubs.length)} stations` +
        (colBits.length ? ` · Column Labels filter: ${colBits.join(" · ")}` : "") +
        ` · dashboard filters applied · kisi bhi value par click karein rows dekhne ke liye`;
    }
    const badge = $("dashDfrfBadge");
    if (badge) {
      badge.textContent = `${fmtInt(p.totals.total)} CNs · DP / FW / RO / RF · l.a rang` +
        (dfrfColFilterActive() ? " · column filter" : "");
    }
    syncDfrfFilterWidgets();
  }

  /* ============================================================
   * Pivot drill-down (click a pivot value → show matching rows)
   * ============================================================ */
  function pivotRowValue(engine, ref, c) {
    if (ref < engine.nBase) {
      const ed = engine.edits && engine.edits.size ? engine.edits.get(ref) : undefined;
      if (ed && Object.prototype.hasOwnProperty.call(ed, c)) {
        const v = ed[c];
        return v == null ? "" : String(v);
      }
      const col = engine.cols[c];
      const v = col.dict[col.ids[ref]];
      return v == null ? "" : String(v);
    }
    const rec = engine.local && engine.local[ref - engine.nBase];
    const v = rec && rec.values ? rec.values[c] : "";
    return v == null ? "" : String(v);
  }

  /* Refs behind one pivot cell using the same rules as computeData's pivot:
   * Count of cn, in-process status, pivot Year, valid main station,
   * plus the optional hub / Pick Month / status for the clicked cell. */
  function pivotCellRefs(engine, opts) {
    const map = colMap(engine);
    const cCn = map.B, cStatus = map.P, cHub = map.BB, cYear = map.S, cMonth = map.R;
    const year = opts.year == null ? "" : String(opts.year).trim();
    const hubWanted = opts.hub ? String(opts.hub) : "";
    const monthWanted = opts.month ? String(opts.month) : "";
    const statusWanted = opts.status != null ? String(opts.status) : null;
    const allowedMonths = Array.isArray(opts.allowedMonths) && opts.allowedMonths.length
      ? new Set(opts.allowedMonths.map((v) => String(v))) : null;
    const allowedStatuses = Array.isArray(opts.allowedStatuses) && opts.allowedStatuses.length
      ? new Set(opts.allowedStatuses.map((v) => String(v))) : null;
    const out = [];
    const match = (ref) => {
      const st = pivotRowValue(engine, ref, cStatus);
      if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(st)) return false;
      if (!isInprocessPivotStatus(st)) return false;
      if (allowedStatuses && !allowedStatuses.has(st)) return false;
      if (statusWanted !== null && st !== statusWanted) return false;
      if (pivotRowValue(engine, ref, cCn).trim() === "") return false;
      if (year !== "" && pivotRowValue(engine, ref, cYear).trim() !== year) return false;
      const pMonth = inprocessMonthLabel(pivotRowValue(engine, ref, cMonth));
      if (allowedMonths && !allowedMonths.has(pMonth)) return false;
      if (monthWanted && pMonth !== monthWanted) return false;
      const hub = pivotRowValue(engine, ref, cHub).trim();
      if (hub === "" || hub === "-" || hub.toUpperCase() === "#N/A") return false;
      if (hubWanted && hub !== hubWanted) return false;
      return true;
    };
    const refs = opts.refs;
    if (refs) {
      for (let k = 0; k < refs.length; k++) {
        const ref = refs[k];
        if (match(ref)) out.push(ref);
      }
      return out;
    }
    const deletedSet = engine.deleted || new Set();
    const pubDeletedSet = engine.pubDeleted || new Set();
    for (let i = 0; i < engine.nBase; i++) {
      if (deletedSet.has(i) || pubDeletedSet.has(i)) continue;
      if (match(i)) out.push(i);
    }
    const local = engine.local || [];
    for (let li = 0; li < local.length; li++) {
      const ref = engine.nBase + li;
      if (match(ref)) out.push(ref);
    }
    return out;
  }

  /* Refs behind one DP / FW / RO / RF pivot cell: status in DP/FW/RO/RF,
   * cn non-blank, valid main station, Column AI l.a rang, optional hub /
   * status / l.a rang Column Labels filters. */
  function dfrfCellRefs(engine, opts) {
    opts = opts || {};
    const map = colMap(engine);
    const cCn = map.B, cStatus = map.P, cHub = map.BB, cAi = map.AI;
    const hubWanted = opts.hub ? String(opts.hub) : "";
    const rangeWanted = opts.rangeKey != null && opts.rangeKey !== "" ? String(opts.rangeKey) : null;
    const allowedStatuses = Array.isArray(opts.allowedStatuses) && opts.allowedStatuses.length
      ? new Set(opts.allowedStatuses.map(String)) : null;
    const allowedRanges = Array.isArray(opts.allowedRanges) && opts.allowedRanges.length
      ? new Set(opts.allowedRanges.map(String)) : null;
    const out = [];
    const match = (ref) => {
      const st = pivotRowValue(engine, ref, cStatus).trim();
      if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(st)) return false;
      if (!DFRF_STATUS_SET.has(st)) return false;
      if (allowedStatuses && !allowedStatuses.has(st)) return false;
      if (pivotRowValue(engine, ref, cCn).trim() === "") return false;
      const aiKey = lastActivityBucketKey(pivotRowValue(engine, ref, cAi));
      if (rangeWanted !== null) {
        if (aiKey !== rangeWanted) return false;
      } else if (allowedRanges) {
        if (!allowedRanges.has(aiKey)) return false;
      } else if (!dfrfRangeAllowed(aiKey)) {
        return false;
      }
      const hub = pivotRowValue(engine, ref, cHub).trim();
      if (hub === "" || hub === "-" || hub.toUpperCase() === "#N/A") return false;
      if (hubWanted && hub !== hubWanted) return false;
      return true;
    };
    if (Array.isArray(opts.refs)) {
      for (let i = 0; i < opts.refs.length; i++) {
        const ref = opts.refs[i];
        if (match(ref)) out.push(ref);
      }
      return out;
    }
    const deletedSet = engine.deleted || new Set();
    const pubDeletedSet = engine.pubDeleted || new Set();
    for (let i = 0; i < engine.nBase; i++) {
      if (deletedSet.has(i) || pubDeletedSet.has(i)) continue;
      if (match(i)) out.push(i);
    }
    const local = engine.local || [];
    for (let li = 0; li < local.length; li++) {
      const ref = engine.nBase + li;
      if (match(ref)) out.push(ref);
    }
    return out;
  }

  function openDfrfDrill(opts) {
    const engine = window.hubpnEngine;
    if (!engine || !$("pivotDrillModal")) return;
    opts = opts || {};
    const p = lastData && lastData.dfrfPivot;
    const hub = opts.hub ? String(opts.hub) : "";
    const rangeKey = opts.rangeKey ? String(opts.rangeKey) : "";
    const allowedStatuses = Array.isArray(opts.allowedStatuses)
      ? opts.allowedStatuses.map(String)
      : ((p && p.selectedStatuses) || []);
    const allowedRanges = Array.isArray(opts.allowedRanges)
      ? opts.allowedRanges.map(String)
      : ((p && p.selectedRanges) || []);
    let rangeLabel = "";
    if (rangeKey && p) {
      const rOpts = (p.rangeOptions || []).concat(p.ranges || []);
      for (let i = 0; i < rOpts.length; i++) {
        const o = rOpts[i];
        if (o && o.value === rangeKey) { rangeLabel = o.label; break; }
        if (o && o.key === rangeKey) { rangeLabel = o.label; break; }
      }
      if (!rangeLabel) rangeLabel = rangeKey;
    }
    const filterRefs = Array.isArray(opts.refs) ? opts.refs : null;
    const refs = dfrfCellRefs(engine, {
      hub,
      rangeKey,
      allowedStatuses,
      allowedRanges,
      refs: filterRefs,
    });
    const stationLabel = hub || "All stations";
    const label = rangeLabel ? `${stationLabel} · ${rangeLabel}` : stationLabel;
    const descParts = [];
    descParts.push(hub ? `Station: ${hub}` : "All stations");
    if (allowedStatuses.length) descParts.push(`Statuses: ${allowedStatuses.join(", ")}`);
    else descParts.push("Statuses: DP, FW, RO, RF");
    if (rangeLabel) descParts.push(`l.a rang: ${rangeLabel}`);
    else if (allowedRanges.length) descParts.push(`l.a rang filter: ${allowedRanges.length} selected`);
    else descParts.push("All l.a rang values");
    const desc = descParts.join(" · ") + (filterRefs ? " · Dashboard filters applied" : "");
    const slug = String(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "drill";
    openRowsDrill({
      refs,
      title: label,
      desc,
      modalTitle: "DP / FW / RO / RF DATA — " + label,
      sub: `Count of cn · ${desc} · Column BB main station / AI l.a rang`,
      infoNote: "sheet order · live all sheet · statuses DP, FW, RO, RF" +
        (filterRefs ? " · Dashboard filters applied" : ""),
      csvName: `dp-fw-ro-rf-${slug}.csv`,
    });
  }

  /* Refs behind one Last Activity pivot cell using the same rules as
   * computeLastActivityPivot (status != CL, cn non-blank, allowed l.a rang
   * value, valid main station). opts: { hub, bucket, hubs } — bucket is the
   * l.a rang column label (empty/absent = all buckets); hubs (optional) limits
   * totals to search-filtered hubs. */
  function lastActivityCellRefs(engine, opts) {
    opts = opts || {};
    const map = colMap(engine);
    const cCn = map.B, cStatus = map.P, cHub = map.BB, cAi = map.AI;
    const hubWanted = opts.hub ? String(opts.hub) : "";
    let bucketLabel = opts.bucket != null ? String(opts.bucket) : "";
    if (bucketLabel === "" && opts.bucketIndex != null) {
      const bi = Number(opts.bucketIndex);
      if (Number.isFinite(bi) && bi >= 0 && bi < LAST_ACTIVITY_BUCKETS.length) {
        bucketLabel = LAST_ACTIVITY_BUCKETS[bi];
      }
    }
    const bucketKey = bucketLabel !== "" ? lastActivityBucketKey(bucketLabel) : null;
    const allowedHubs = Array.isArray(opts.hubs) ? new Set(opts.hubs.map(String)) : null;
    const out = [];
    const match = (ref) => {
      const st = pivotRowValue(engine, ref, cStatus).trim();
      if (st === LAST_ACTIVITY_CLOSED_STATUS) return false;
      if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(st)) return false;
      if (pivotRowValue(engine, ref, cCn).trim() === "") return false;
      const aiKey = lastActivityBucketKey(pivotRowValue(engine, ref, cAi));
      if (bucketKey !== null) {
        if (aiKey !== bucketKey) return false;
      } else if (!lastActivityBucketAllowed(aiKey)) {
        return false;
      }
      const hub = pivotRowValue(engine, ref, cHub).trim();
      if (hub === "" || hub === "-" || hub.toUpperCase() === "#N/A") return false;
      if (hubWanted) {
        if (hub !== hubWanted) return false;
      } else if (allowedHubs && !allowedHubs.has(hub)) {
        return false;
      }
      return true;
    };
    if (Array.isArray(opts.refs)) {
      for (let i = 0; i < opts.refs.length; i++) {
        const ref = opts.refs[i];
        if (match(ref)) out.push(ref);
      }
      return out;
    }
    const deletedSet = engine.deleted || new Set();
    const pubDeletedSet = engine.pubDeleted || new Set();
    for (let i = 0; i < engine.nBase; i++) {
      if (deletedSet.has(i) || pubDeletedSet.has(i)) continue;
      if (match(i)) out.push(i);
    }
    const local = engine.local || [];
    for (let li = 0; li < local.length; li++) {
      const ref = engine.nBase + li;
      if (match(ref)) out.push(ref);
    }
    return out;
  }

  function openLastActivityDrill(opts) {
    const engine = window.hubpnEngine;
    if (!engine || !$("pivotDrillModal")) return;
    opts = opts || {};
    const hub = opts.hub ? String(opts.hub) : "";
    let bucket = opts.bucket != null ? String(opts.bucket) : "";
    if (bucket === "" && opts.bucketIndex != null) {
      const bi = Number(opts.bucketIndex);
      if (Number.isFinite(bi) && bi >= 0 && bi < LAST_ACTIVITY_BUCKETS.length) {
        bucket = LAST_ACTIVITY_BUCKETS[bi];
      }
    }
    const hubs = Array.isArray(opts.hubs) ? opts.hubs.map(String) : null;
    const filterRefs = Array.isArray(opts.refs) ? opts.refs : null;
    const refs = lastActivityCellRefs(engine, { hub, bucket, hubs, refs: filterRefs });
    const stationLabel = hub || (hubs ? `Filtered stations (${hubs.length})` : "All stations");
    const label = bucket ? `${stationLabel} · ${bucket}` : stationLabel;
    const descParts = [];
    if (hub) descParts.push(`Station: ${hub}`);
    else if (hubs) descParts.push(`Stations: ${hubs.length} search-matched`);
    else descParts.push("All stations");
    if (bucket) descParts.push(`l.a rang: ${bucket}`);
    else descParts.push("All 4+ days l.a rang buckets");
    const desc = descParts.join(" · ") + " · status ≠ CL" + (filterRefs ? " · Last Activity filters applied" : "");
    const slug = String(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "drill";
    openRowsDrill({
      refs,
      title: label,
      desc,
      modalTitle: "SHIPMENTS NOT LIVE OVER THEN 03 DAYS — " + label,
      sub: `Count of cn · ${desc} · Column BB main station / AI l.a rang`,
      infoNote: "sheet order · live all sheet · status ≠ CL · 4+ days buckets" +
        (filterRefs ? " · Last Activity filters applied" : ""),
      csvName: `last-activity-${slug}.csv`,
    });
  }

  function pivotCellEdited(engine, ref, c) {
    if (ref >= engine.nBase) {
      const lr = engine.local && engine.local[ref - engine.nBase];
      if (lr && lr.pub && engine.pubEdits) {
        const ed = engine.pubEdits.get(lr.pubIndex);
        return !!(ed && Object.prototype.hasOwnProperty.call(ed, c));
      }
      return false;
    }
    const ed = engine.edits && engine.edits.get(ref);
    return !!(ed && Object.prototype.hasOwnProperty.call(ed, c));
  }

  function renderPivotDrill() {
    if (!drill) return;
    const engine = window.hubpnEngine;
    if (!engine) return;
    drillEditing = null;
    const mode = drill.mode || "rows";
    const editHint = document.querySelector("#pivotDrillModal .drill-edit-hint");
    if (editHint) editHint.hidden = mode === "table";
    const map = colMap(engine);
    const cols = mode === "table"
      ? (drill.tableCols || []).map((c) => ({ label: c.label || "", cls: c.cls || "" }))
      : PIVOT_DRILL_COLS.map((c) => ({ x: c.x, label: c.label, cls: c.cls, c: map[c.x], edit: !!c.edit }));
    const total = mode === "table" ? (drill.tableRows || []).length : drill.refs.length;
    const pages = Math.max(1, Math.ceil(total / drill.pageSize));
    if (drill.page > pages) drill.page = pages;
    if (drill.page < 1) drill.page = 1;
    const start = (drill.page - 1) * drill.pageSize;
    const end = Math.min(total, start + drill.pageSize);

    let html = `<thead><tr>` +
      cols.map((c) => {
        const thCls = (c.cls || "") + (c.edit ? " drill-edit-h" : "");
        const editTitle = c.edit ? ` title="Column ${esc(c.x)} — click any cell to edit"` : "";
        const mark = c.edit ? ` <span class="drill-edit-mark" aria-hidden="true">✎</span>` : "";
        return `<th class="${thCls}"${editTitle}>${esc(c.label)}${mark}</th>`;
      }).join("") +
      `</tr></thead><tbody>`;
    if (!total) {
      html += `<tr><td colspan="${cols.length}" class="muted" style="text-align:center;padding:18px">No rows.</td></tr>`;
    } else if (mode === "table") {
      const hl = drill.highlight || null;
      for (let k = start; k < end; k++) {
        const row = (drill.tableRows && drill.tableRows[k]) || [];
        const hlRow = hl && hl.r === k;
        html += `<tr${hlRow ? ` class="drill-hl-row"` : ""}>` + cols.map((c, ci) => {
          let v = row[ci];
          if (v == null) v = "";
          const cls = [c.cls || "", hlRow && hl.c === ci ? "drill-hl" : ""].filter(Boolean).join(" ");
          return `<td${cls ? ` class="${cls}"` : ""}>${esc(v)}</td>`;
        }).join("") + `</tr>`;
      }
    } else {
      for (let k = start; k < end; k++) {
        const ref = drill.refs[k];
        html += `<tr>` + cols.map((c) => {
          let v = c.c !== undefined && c.c >= 0 ? pivotRowValue(engine, ref, c.c) : "";
          if ((c.x === "K" || c.x === "L") && v !== "" && Number.isFinite(Number(v))) v = fmtInt(Number(v));
          if (c.edit) {
            const edCls = pivotCellEdited(engine, ref, c.c) ? " drill-edited" : "";
            return `<td class="${c.cls} drill-edit${edCls}" data-edit-col="${c.c}" data-ref="${ref}" ` +
              `title="Click to edit ${esc(c.label)}">${esc(v)}</td>`;
          }
          return `<td class="${c.cls}">${esc(v)}</td>`;
        }).join("") + `</tr>`;
      }
    }
    html += `</tbody>`;
    const table = $("pivotDrillTable");
    if (table) table.innerHTML = html;

    const countEl = $("pivotDrillCount");
    if (countEl) countEl.textContent = mode === "table"
      ? fmtInt(total) + " " + (drill.countLabel || "rows")
      : fmtShipments(total);
    const infoEl = $("pivotDrillInfo");
    if (infoEl) {
      infoEl.textContent = total
        ? `Showing ${fmtInt(start + 1)}–${fmtInt(end)} of ${fmtInt(total)} · ` +
          (drill.infoNote || (mode === "table" ? "row order" : "sheet order · dashboard filters applied"))
        : "No matching rows.";
    }
    const pageEl = $("pivotDrillPage");
    if (pageEl) pageEl.textContent = `${fmtInt(drill.page)} / ${fmtInt(pages)}`;
    const atFirst = drill.page <= 1, atLast = drill.page >= pages;
    ["pivotDrillFirst", "pivotDrillPrev"].forEach((id) => { const b = $(id); if (b) b.disabled = atFirst; });
    ["pivotDrillNext", "pivotDrillLast"].forEach((id) => { const b = $(id); if (b) b.disabled = atLast; });
    const csvBtn = $("pivotDrillCsv");
    if (csvBtn) csvBtn.disabled = total === 0;
    const wrap = $("pivotDrillWrap");
    if (wrap) wrap.scrollTop = 0;
  }

  /* Inline editing for clarence (AQ), Remark a (AR), clarence end (AS) in drill-down. */
  function drillEditColLabel(engine, col) {
    const def = PIVOT_DRILL_COLS.find((c) => c.edit && colMap(engine)[c.x] === col);
    return def ? def.label : (engine.cols[col] && engine.cols[col].header) || "value";
  }

  function cancelDrillEdit() {
    const st = drillEditing;
    if (!st) return;
    drillEditing = null;
    st.td.classList.remove("drill-editing");
    st.td.textContent = st.original;
  }

  function beginDrillEdit(td) {
    if (!drill || drillEditing) return;
    const engine = window.hubpnEngine;
    if (!engine) return;
    const ref = Number(td.dataset.ref);
    const col = Number(td.dataset.editCol);
    if (!Number.isFinite(ref) || !Number.isFinite(col)) return;
    const cur = pivotRowValue(engine, ref, col);
    const label = drillEditColLabel(engine, col);
    td.classList.add("drill-editing");
    td.innerHTML = `<input type="text" class="drill-edit-input" value="${esc(cur)}" ` +
      `aria-label="${esc(label)}" title="Enter = save · Esc = cancel" />`;
    const input = td.firstElementChild;
    if (!input) { td.classList.remove("drill-editing"); td.textContent = cur; return; }
    const st = { td, ref, col, input, original: cur, label };
    drillEditing = st;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitDrillEdit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelDrillEdit();
      }
    });
    input.addEventListener("blur", () => {
      if (drillEditing === st) commitDrillEdit();
    });
    input.focus();
    if (input.select) input.select();
  }

  async function commitDrillEdit() {
    const st = drillEditing;
    if (!st) return;
    drillEditing = null;
    const engine = window.hubpnEngine;
    const td = st.td;
    const val = st.input ? st.input.value : st.original;
    if (!engine || val === st.original) {
      td.classList.remove("drill-editing");
      td.textContent = st.original;
      return;
    }
    td.classList.add("drill-saving");
    try {
      const vals = engine.getRowValues(st.ref);
      vals[st.col] = val;
      const changed = await engine.updateRow(st.ref, vals);
      td.classList.remove("drill-editing", "drill-saving");
      td.textContent = val;
      if (changed > 0) {
        td.classList.toggle("drill-edited", pivotCellEdited(engine, st.ref, st.col));
        if (window.HubApp && window.HubApp.notifyDataChanged) {
          window.HubApp.notifyDataChanged({ resetPage: false });
        } else {
          refresh();
        }
        notify(`Saved ✓ ${st.label} updated`);
      }
    } catch (err) {
      console.error(err);
      td.classList.remove("drill-editing", "drill-saving");
      td.textContent = st.original;
      notify("Save fail ho gaya: " + (err && err.message ? err.message : String(err)));
    }
  }

  function showDrillModal() {
    const modal = $("pivotDrillModal");
    if (!modal) return;
    renderPivotDrill();
    modal.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function openRowsDrill(cfg) {
    if (!$("pivotDrillModal")) return;
    drill = {
      mode: "rows",
      refs: cfg.refs || [],
      page: 1,
      pageSize: cfg.pageSize || PIVOT_DRILL_PAGE,
      title: cfg.title || "Rows",
      desc: cfg.desc || "",
      csvName: cfg.csvName || "",
      infoNote: cfg.infoNote || "",
    };
    const titleEl = $("pivotDrillTitle");
    if (titleEl) titleEl.textContent = cfg.modalTitle || cfg.title || "Rows";
    const subEl = $("pivotDrillSub");
    if (subEl) subEl.textContent = cfg.sub || cfg.desc || "";
    showDrillModal();
  }

  function openTableDrill(cfg) {
    if (!$("pivotDrillModal")) return;
    drill = {
      mode: "table",
      refs: null,
      tableCols: cfg.cols || [],
      tableRows: cfg.rows || [],
      highlight: cfg.highlight || null,
      page: 1,
      pageSize: cfg.pageSize || PIVOT_DRILL_PAGE,
      title: cfg.title || "Details",
      desc: cfg.desc || "",
      csvName: cfg.csvName || "",
      countLabel: cfg.countLabel || "rows",
      infoNote: cfg.infoNote || "",
    };
    const titleEl = $("pivotDrillTitle");
    if (titleEl) titleEl.textContent = cfg.modalTitle || cfg.title || "Details";
    const subEl = $("pivotDrillSub");
    if (subEl) subEl.textContent = cfg.sub || "";
    showDrillModal();
  }

  function openValueDrill(payload) {
    const engine = window.hubpnEngine;
    if (!engine || !lastData || !$("pivotDrillModal")) return;
    const spec = drillSpecForPayload(engine, payload);
    if (!spec) return;
    openRowsDrill({
      refs: spec.refs,
      title: spec.title,
      modalTitle: "Dashboard — " + spec.title,
      sub: `Dashboard drill-down · ${spec.desc}`,
    });
  }

  function parseDdPayload(el) {
    if (!el) return null;
    try { return JSON.parse(el.getAttribute("data-dd") || "null"); } catch (err) { return null; }
  }

  function openPivotDrill(cell) {
    const engine = window.hubpnEngine;
    const modal = $("pivotDrillModal");
    if (!engine || !lastData || !lastData.inprocessPivot || !modal) return;
    const p = lastData.inprocessPivot;
    const hub = cell.getAttribute("data-pv-hub") || "";
    const month = cell.getAttribute("data-pv-month") || "";
    const hasStatus = cell.hasAttribute("data-pv-status");
    const status = hasStatus ? cell.getAttribute("data-pv-status") : null;
    const refs = pivotCellRefs(engine, {
      refs: lastRefs,
      year: p.year,
      hub,
      month,
      status,
      allowedMonths: (p.selectedMonths || []).length ? p.selectedMonths : null,
      allowedStatuses: (p.selectedStatuses || []).length ? p.selectedStatuses : null,
    });
    const statusLabel = hasStatus ? (status === "" ? "(blank)" : status) : "";
    const label = !hub && !month && !hasStatus
      ? "All stations · Grand Total"
      : [hub || "All stations", month, statusLabel].filter(Boolean).join(" · ");
    const descParts = [];
    if (hub) descParts.push(`Station: ${hub}`);
    if (month) descParts.push(`Pick Month: ${month}`);
    if (hasStatus) descParts.push(`Status: ${statusLabel}`);
    if (!hub && !month && !hasStatus) descParts.push("All in-process rows");
    if ((p.selectedMonths || []).length) descParts.push(`Column months filter: ${p.selectedMonths.join(", ")}`);
    if ((p.selectedStatuses || []).length) descParts.push(`Column status filter: ${p.selectedStatuses.map((s) => s === "" ? "(blank)" : s).join(", ")}`);
    const desc = descParts.join(" · ") + ` · ${p.year ? "Year " + p.year : "All Years"}`;
    openRowsDrill({
      refs,
      title: label,
      desc,
      modalTitle: "INPROCESS COD DATA — " + label,
      sub: `Count of cn · ${desc} · Column BB main station / R Pick Month / P status`,
    });
  }

  function closePivotDrill() {
    const modal = $("pivotDrillModal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if (!document.querySelector(".modal-backdrop:not([hidden])")) document.body.style.overflow = "";
    drillEditing = null;
    drill = null;
  }

  let drillToastTimer = null;
  function notify(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(drillToastTimer);
    drillToastTimer = setTimeout(() => { el.hidden = true; }, 3400);
  }

  function byteSizeOf(part) {
    if (typeof part === "string") return new Blob([part]).size;
    if (part && typeof part.size === "number") return part.size;
    if (part && typeof part.byteLength === "number") return part.byteLength;
    return 0;
  }

  async function downloadPivotDrillCsv() {
    if (!drill) return;
    const engine = window.hubpnEngine;
    if (!engine) return;
    const tableMode = (drill.mode || "rows") === "table";
    const refs = drill.refs || [];
    const tableRows = drill.tableRows || [];
    const total = tableMode ? tableRows.length : refs.length;
    if (!total) return;
    const map = colMap(engine);
    const cols = tableMode
      ? (drill.tableCols || []).map((c) => ({ label: c.label || "" }))
      : PIVOT_DRILL_COLS.map((c) => ({ label: c.label, c: map[c.x] }));
    const csvCell = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const slug = (drill.title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "rows";
    const filename = drill.csvName || (tableMode ? `${slug}.csv` : `inprocess-${slug}.csv`);
    const headerLine = "\uFEFF" + cols.map((c) => csvCell(c.label)).join(",") + "\r\n";
    const rowLineAt = (k) => {
      if (tableMode) {
        const row = tableRows[k] || [];
        return cols.map((c, ci) => csvCell(row[ci])).join(",") + "\r\n";
      }
      const ref = refs[k];
      return cols.map((c) => csvCell(c.c !== undefined && c.c >= 0 ? pivotRowValue(engine, ref, c.c) : "")).join(",") + "\r\n";
    };

    // Native Save As picker must be triggered before the first await (user activation).
    let handle = null;
    if (typeof window.showSaveFilePicker === "function" && window.isSecureContext !== false) {
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: "CSV file", accept: { "text/csv": [".csv"] } }],
        });
      } catch (err) {
        if (err && (err.name === "AbortError" || err.code === 20)) return;
        console.warn("Save picker unavailable — falling back to browser download:", err);
        handle = null;
      }
    }

    const csvBtn = $("pivotDrillCsv");
    const prevLabel = csvBtn ? csvBtn.textContent : "";
    let writer = null;
    try {
      if (handle) {
        try {
          writer = await handle.createWritable();
        } catch (err) {
          console.warn("Save file open failed — falling back to browser download:", err);
          writer = null;
        }
      }
      if (writer) {
        if (csvBtn) { csvBtn.disabled = true; csvBtn.textContent = "Saving…"; }
        await writer.write(headerLine);
        const BATCH = 1000;
        let buf = "";
        for (let k = 0; k < total; k++) {
          buf += rowLineAt(k);
          if ((k + 1) % BATCH === 0 || k === total - 1) {
            await writer.write(buf);
            buf = "";
            if (csvBtn) csvBtn.textContent = `Saving… ${fmtInt(k + 1)}/${fmtInt(total)}`;
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        await writer.close();
        const outName = (handle && handle.name) || filename;
        notify(`CSV save ho gayi: ${outName} (${fmtInt(total)} rows)`);
        return;
      }
      const lines = [cols.map((c) => csvCell(c.label)).join(",")];
      for (let k = 0; k < total; k++) {
        lines.push(rowLineAt(k).replace(/\r\n$/, ""));
      }
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      if (writer) { try { await writer.abort(); } catch (e) { /* ignore */ } }
      console.error(err);
      notify("CSV save fail ho gaya: " + (err && err.message ? err.message : String(err)));
    } finally {
      if (csvBtn) { csvBtn.disabled = false; csvBtn.textContent = prevLabel; }
    }
  }

  function drillPage(delta) {
    if (!drill) return;
    const total = (drill.mode || "rows") === "table" ? (drill.tableRows || []).length : drill.refs.length;
    const pages = Math.max(1, Math.ceil(total / drill.pageSize));
    const target = delta === "first" ? 1 : delta === "last" ? pages : drill.page + delta;
    drill.page = Math.max(1, Math.min(pages, target));
    renderPivotDrill();
  }

  function renderAll(engine, d, ms) {
    const stamp = new Date();
    const p = (x) => String(x).padStart(2, "0");
    const time = `${p(stamp.getHours())}:${p(stamp.getMinutes())}:${p(stamp.getSeconds())}`;
    const fs = engine.formulaStatus ? engine.formulaStatus() : { loaded: false };
    const cs = engine.changeSummary ? engine.changeSummary() : { added: 0, edited: 0, deleted: 0 };
    const changed = cs.added || cs.edited || cs.deleted;
    const fCount = activeFilterCount();

    const badge = $("dashRowsBadge");
    if (badge) {
      badge.textContent = (fCount ? fmtInt(d.totalRows) + " of " + fmtInt(d.universeRows) : fmtInt(d.totalRows)) +
        " rows" + (fCount ? " · filtered" : "") + (changed ? " · local changes" : "");
    }
    const upd = $("dashUpdated");
    if (upd) {
      upd.textContent =
        `Updated ${time} · calculated in ${fmtInt(ms)} ms` +
        (fCount ? ` · ${fCount} filter(s) active` : " · full data") +
        (fs.loaded ? ` · live NOW() = ${fs.nowDate}` : "");
    }
    const info = $("dashFilteredInfo");
    if (info) {
      info.textContent = fCount
        ? `Filtered view: ${fmtInt(d.totalRows)} of ${fmtInt(d.universeRows)} rows (${fmtPct(d.totalRows, d.universeRows)}) — neeche ke tamam KPIs, charts aur tables isi filtered data par hain.`
        : `Full data: tamam ${fmtInt(d.totalRows)} rows par calculate ho raha hai. Upar ke filters se dashboard ko filter karein.`;
    }

    renderFilterChips();
    renderKpis(engine, d);
    renderStatusDonut(d);
    renderMonthlyChart(d, lastMetric);
    renderInprocessPivot(d);
    renderDfrfPivot(d);

    renderBarList("dashOrigins", d.origins.top, {
      rank: true,
      total: d.totalRows,
      color: "linear-gradient(90deg,#4f46e5,#22d3ee)",
      drill: (it) => ({ k: "eq", x: "F", v: it.label }),
    });
    renderBarList("dashDestinations", d.destinations.top, {
      rank: true,
      total: d.totalRows,
      color: "linear-gradient(90deg,#0d9488,#34d399)",
      drill: (it) => ({ k: "eq", x: "G", v: it.label }),
    });
    renderBarList("dashAgeing", d.ageBuckets, {
      total: d.totalRows,
      drill: (it, i) => ({ k: "age", v: it.label === "Unknown" ? "unknown" : String(i) }),
    });
    renderBarList("dashBrands", d.brands.top, {
      rank: true,
      total: d.totalRows,
      color: "linear-gradient(90deg,#d97706,#fbbf24)",
      drill: (it) => ({ k: "eq", x: "O", v: it.label }),
    });
    renderBarList("dashCouriers", d.couriers.top, {
      rank: true,
      total: d.totalRows,
      color: "linear-gradient(90deg,#7c3aed,#e879f9)",
      drill: (it) => ({ k: "eq", x: "Z", v: it.label }),
    });

    const bNote = $("dashBrandsNote");
    if (bNote) {
      const bd = { k: "eq", x: "O", v: "", title: "Brand not set", desc: "Rows where Column O BRAND is blank" };
      bNote.innerHTML = `Column O · BRAND · top 10` +
        (d.brands.blank.n ? ` · not set: <span class="dnote-click"${ddClickAttrs(bd, "Click to view rows where BRAND is blank")}>${fmtInt(d.brands.blank.n)} (${fmtPct(d.brands.blank.n, d.totalRows)})</span>` : "");
    }
    const cNote = $("dashCouriersNote");
    if (cNote) {
      const cd = { k: "eq", x: "Z", v: "", title: "Courier not assigned", desc: "Rows where Column Z Courier is blank" };
      cNote.innerHTML = `Column Z · Courier · top 10` +
        (d.couriers.blank.n ? ` · not assigned: <span class="dnote-click"${ddClickAttrs(cd, "Click to view rows where Courier is blank")}>${fmtInt(d.couriers.blank.n)} (${fmtPct(d.couriers.blank.n, d.totalRows)})</span>` : "");
    }

    const oNote = $("dashOriginsNote");
    if (oNote) oNote.textContent = `Column F · Origin · top 10 of ${fmtInt(d.origins.unique)} origins`;
    const dNote = $("dashDestinationsNote");
    if (dNote) dNote.textContent = `Column G · Destination · top 10 of ${fmtInt(d.destinations.unique)} destinations`;
    const aNote = $("dashAgeingNote");
    if (aNote) aNote.textContent = `Column T · ageing (live NOW()) · din ke buckets`;

    renderStatusTable(d);
    renderFacts(engine, d, ms);
  }

  /* ============================================================
   * Entry points
   * ============================================================ */
  function runShow() {
    const engine = window.hubpnEngine;
    if (!engine || !engine.cols || !engine.cols.length) return;
    buildFilters();
    const token = ++showToken;
    const btn = $("dashRefreshBtn");
    if (btn) btn.disabled = true;
    const upd = $("dashUpdated");
    const prevText = upd ? upd.textContent : "";
    if (upd) upd.textContent = hasActiveDashFilters() ? "Applying filters & calculating dashboard…" : "Calculating full data dashboard…";
    // yield to paint the loading state before the synchronous aggregation
    setTimeout(() => {
      if (token !== showToken) return;
      const t0 = performance.now();
      try {
        const map = colMap(engine);
        let refs = null;
        if (hasActiveDashFilters()) refs = buildFilteredRefs(engine, filters, map);
        const data = computeData(engine, refs, resolvePivotYear(filters), pivotColFilters, dfrfColFilters);
        const ms = performance.now() - t0;
        lastRefs = refs;
        lastData = data;
        renderAll(engine, data, ms);
      } catch (err) {
        console.error(err);
        if (upd) upd.textContent = (prevText || "") + " · Error: " + (err && err.message ? err.message : String(err));
      } finally {
        if (token === showToken && btn) btn.disabled = false;
      }
    }, 30);
  }
  function show() { runShow(); }
  function refresh() { runShow(); }

  function init() {
    const refreshBtn = $("dashRefreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", refresh);
    const view = $("view-dashboard");
    if (view) {
      view.addEventListener("click", (e) => {
        const metricBtn = e.target.closest("[data-dash-metric]");
        if (metricBtn && lastData) {
          lastMetric = metricBtn.dataset.dashMetric === "amount" ? "amount" : "count";
          view.querySelectorAll("[data-dash-metric]").forEach((b) => {
            b.classList.toggle("active", b === metricBtn);
          });
          renderMonthlyChart(lastData, lastMetric);
          return;
        }
        const cell = e.target.closest("#dashPivotTable [data-pv-cell]");
        if (cell) {
          openPivotDrill(cell);
          return;
        }
        const dfCell = e.target.closest("#dashDfrfTable [data-df-cell]");
        if (dfCell) {
          const p = lastData && lastData.dfrfPivot;
          openDfrfDrill({
            hub: dfCell.getAttribute("data-df-hub") || "",
            rangeKey: dfCell.getAttribute("data-df-range") || "",
            allowedStatuses: (p && p.selectedStatuses) || [],
            allowedRanges: (p && p.selectedRanges) || [],
            refs: lastRefs,
          });
          return;
        }
        const ddEl = e.target.closest("[data-dd]");
        if (ddEl && view.contains(ddEl)) openValueDrill(parseDdPayload(ddEl));
      });
      view.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const ddEl = e.target.closest ? e.target.closest("[data-dd]") : null;
        if (!ddEl || !view.contains(ddEl)) return;
        if (ddEl.closest("[data-dash-metric]")) return;
        e.preventDefault();
        openValueDrill(parseDdPayload(ddEl));
      });
    }

    /* drill-down modal wiring */
    const modal = $("pivotDrillModal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closePivotDrill();
      });
    }
    const drillTable = $("pivotDrillTable");
    if (drillTable) {
      drillTable.addEventListener("click", (e) => {
        if (e.target.closest("input")) return;
        const td = e.target.closest("td.drill-edit[data-edit-col]");
        if (td) beginDrillEdit(td);
      });
    }
    [["pivotDrillClose", closePivotDrill], ["pivotDrillClose2", closePivotDrill],
     ["pivotDrillFirst", () => drillPage("first")], ["pivotDrillPrev", () => drillPage(-1)],
     ["pivotDrillNext", () => drillPage(1)], ["pivotDrillLast", () => drillPage("last")],
     ["pivotDrillCsv", downloadPivotDrillCsv]].forEach(([id, fn]) => {
      const el = $(id);
      if (el) el.addEventListener("click", fn);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && drill) closePivotDrill();
    });
  }

  init();
  window.HubDashboard = {
    show, refresh, computeData, buildFilteredRefs, resolvePivotYear,
    freshFilters, normValues, columnOptions, columnFilterName, ageingOptions, ageingLabel,
    pivotColFilters, dfrfColFilters,
    pivotCellRefs, openPivotDrill, openValueDrill, openTableDrill, openRowsDrill, closePivotDrill,
    dfrfCellRefs, openDfrfDrill,
    computeLastActivityPivot, lastActivityCellRefs, openLastActivityDrill,
    renderPivotDrill, downloadPivotDrillCsv,
    getDrill: () => drill,
    getFilters: () => {
      const out = {};
      for (const k in filters) {
        if (k === "cols") {
          out.cols = {};
          for (const x in filters.cols || {}) out.cols[x] = normValues(filters.cols[x]);
        } else {
          out[k] = Array.isArray(filters[k]) ? filters[k].slice() : filters[k];
        }
      }
      return out;
    },
  };
})();

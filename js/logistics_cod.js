/* Hub PN Manager — Logistics COD (Cash on Delivery) live reports & tables.
 * Computed from the "all" sheet database (base + local add/edit/delete +
 * published overlay) via window.hubpnEngine. Full Dashboard-style filters,
 * clickable KPIs / tables / pivot for live row drill-down (paging, CSV,
 * inline edit) and per-table CSV export. */
(function () {
  "use strict";

  var model = null;
  var computedAt = null;
  var activeRefs = null;
  var filtersActive = false;
  var pivotMetric = "amt";
  var tableExports = {};

  var AGE_LABELS = [
    "0–7 din", "8–15 din", "16–30 din", "31–60 din",
    "61–180 din", "181–365 din", "365+ din", "Unknown",
  ];
  var PIVOT_METRICS = {
    amt: "COD Amount",
    dep: "Deposit Received",
    out: "Outstanding",
    n: "Count of cn",
  };

  var FILTER_DEFAULTS = {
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
  var filters = freshFilters();

  var QUICK_FILTER_DEFS = [
    { key: "status", x: "P", allLabel: "All Status", title: "Filter by status" },
    { key: "origin", x: "F", allLabel: "All Origins", title: "Filter by origin" },
    { key: "destination", x: "G", allLabel: "All Destinations", title: "Filter by destination" },
    {
      key: "month", x: "R", allLabel: "All Pick Months", title: "Filter by Pick Month",
      sort: function (a, b) {
        var pa = parseMonth(a), pb = parseMonth(b);
        if (pa && pb) return pb.t - pa.t;
        if (pa) return -1;
        if (pb) return 1;
        return a.localeCompare(b);
      },
    },
    {
      key: "year", x: "S", allLabel: "All Years", title: "Filter by Year",
      sort: function (a, b) { return (Number(b) - Number(a)) || String(b).localeCompare(String(a)); },
    },
    { key: "type", x: "X", allLabel: "All TYPE", title: "Filter by TYPE" },
    { key: "brand", x: "O", allLabel: "All Brands", title: "Filter by BRAND" },
    { key: "ageing", allLabel: "All Ageing", title: "Filter by ageing bucket" },
  ];

  var FILTER_LABELS = {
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
    minAmt: "COD Amount ≥",
    maxAmt: "COD Amount ≤",
  };

  var quickWidgets = {};
  var colWidgets = new Map();
  var filtersBuilt = false;
  var filtersBound = false;
  var filterTimer = null;

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtInt(n) {
    return Math.round(Number(n) || 0).toLocaleString("en-US");
  }

  function round2(n) {
    var v = Number(n);
    return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  }

  function fmtMoneyCompact(v) {
    v = Number(v) || 0;
    var sign = v < 0 ? "-" : "";
    var a = Math.abs(v);
    if (a >= 1e9) return sign + "Rs " + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return sign + "Rs " + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return sign + "Rs " + (a / 1e3).toFixed(1) + "K";
    return sign + "Rs " + fmtInt(Math.round(a));
  }

  function fmtMoneyFull(v) {
    return "Rs " + fmtInt(v);
  }

  function fmtPctNum(v) {
    var n = Number(v);
    if (!Number.isFinite(n)) return "0.0%";
    if (n > 0 && n < 0.05) return "<0.1%";
    return n.toFixed(1) + "%";
  }

  function pad2(n) { return String(n).padStart(2, "0"); }
  function clockText(d) {
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }

  function api() { return window.HubDashboard; }

  function normValues(v) {
    if (Array.isArray(v)) {
      var out = [];
      for (var i = 0; i < v.length; i++) {
        var s = v[i] == null ? "" : String(v[i]);
        if (out.indexOf(s) === -1) out.push(s);
      }
      return out;
    }
    if (v == null) return [];
    var str = String(v);
    return str === "" ? [] : [str];
  }

  function freshFilters() {
    var o = {};
    for (var k in FILTER_DEFAULTS) {
      o[k] = Array.isArray(FILTER_DEFAULTS[k]) ? [] : FILTER_DEFAULTS[k];
    }
    o.cols = {};
    return o;
  }

  function parseMonth(s) {
    var m = /^([A-Za-z]{3})-(\d{4})$/.exec(String(s || "").trim());
    if (!m) return null;
    var months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    var mi = months[m[1].toLowerCase()];
    if (mi === undefined) return null;
    return { y: Number(m[2]), mi: mi, t: new Date(Number(m[2]), mi, 1).getTime() };
  }

  function hasActiveFilters() {
    for (var k in FILTER_DEFAULTS) {
      if (Array.isArray(FILTER_DEFAULTS[k])) {
        if (normValues(filters[k]).length > 0) return true;
      } else if (String(filters[k] || "").trim() !== "") return true;
    }
    var cols = filters.cols || {};
    for (var x in cols) {
      if (normValues(cols[x]).length > 0) return true;
    }
    return false;
  }

  function activeFilterCount() {
    var n = 0;
    for (var k in FILTER_DEFAULTS) {
      if (Array.isArray(FILTER_DEFAULTS[k])) {
        if (normValues(filters[k]).length > 0) n++;
      } else if (String(filters[k] || "").trim() !== "") n++;
    }
    var cols = filters.cols || {};
    for (var x in cols) {
      if (normValues(cols[x]).length > 0) n++;
    }
    return n;
  }

  function valueLabel(v) {
    return v === "" ? "(blank)" : String(v);
  }

  function ageingLabel(v) {
    var dash = api();
    return dash && dash.ageingLabel ? dash.ageingLabel(v) : String(v);
  }

  function filterElId(key) {
    return {
      search: "codSearch",
      status: "codFStatus",
      origin: "codFOrigin",
      destination: "codFDest",
      month: "codFMonth",
      year: "codFYear",
      type: "codFType",
      brand: "codFBrand",
      ageing: "codFAgeing",
      from: "codFFrom",
      to: "codFTo",
      minAmt: "codFMinAmt",
      maxAmt: "codFMaxAmt",
    }[key];
  }

  function columnFilterName(x) {
    var dash = api();
    if (dash && dash.columnFilterName) return dash.columnFilterName(window.hubpnEngine, x);
    return x;
  }

  function closeOpenWidget() {
    if (window.HubMultiSelect) window.HubMultiSelect.closeOpen();
  }

  function scheduleRefresh(delay) {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(function () { refresh(); }, delay == null ? 160 : delay);
  }

  function buildQuickWidget(def) {
    var host = document.getElementById(filterElId(def.key));
    if (!host || !window.HubMultiSelect) return null;
    var cfg = {
      id: "cod-quick:" + def.key,
      allLabel: def.allLabel,
      shortLabel: def.allLabel.replace(/^All\s+/i, ""),
      title: def.title + " (multi-select)",
      getSelected: function () { return normValues(filters[def.key]); },
      setSelected: function (arr) {
        filters[def.key] = arr;
        scheduleRefresh(140);
      },
      getOptions: function () {
        var engine = window.hubpnEngine;
        var dash = api();
        if (!engine || !dash) return [];
        if (def.key === "ageing") return dash.ageingOptions();
        var map = {};
        engine.cols.forEach(function (col, i) { map[col.x] = i; });
        var c = map[def.x];
        if (c === undefined || c < 0) return [];
        return dash.columnOptions(engine, c, { sort: def.sort });
      },
    };
    if (def.key === "ageing") cfg.labelOf = ageingLabel;
    return window.HubMultiSelect.create(host, cfg);
  }

  function ensureColumnWidget(x) {
    if (colWidgets.has(x)) return colWidgets.get(x);
    var engine = window.hubpnEngine;
    if (!engine || !window.HubMultiSelect) return null;
    var map = {};
    engine.cols.forEach(function (col, i) { map[col.x] = i; });
    var c = map[x];
    if (c === undefined || c < 0) return null;
    var name = columnFilterName(x);
    var item = document.createElement("div");
    item.className = "dash-col-item";
    item.dataset.col = x;
    var host = document.createElement("div");
    host.className = "ms";
    host.dataset.col = x;
    var xBtn = document.createElement("button");
    xBtn.type = "button";
    xBtn.className = "ms-remove";
    xBtn.dataset.colRemove = x;
    xBtn.title = "Remove " + name + " filter";
    xBtn.setAttribute("aria-label", "Remove " + name + " filter");
    xBtn.textContent = "✕";
    item.appendChild(host);
    item.appendChild(xBtn);
    var cfg = {
      id: "cod-col:" + x,
      allLabel: name,
      shortLabel: name,
      title: "Filter by " + name + " (multi-select)",
      getSelected: function () { return normValues((filters.cols || {})[x]); },
      setSelected: function (arr) {
        if (!filters.cols) filters.cols = {};
        filters.cols[x] = arr;
        scheduleRefresh(140);
      },
      getOptions: function () {
        var eng = window.hubpnEngine;
        var dash = api();
        if (!eng || !dash) return [];
        var m = {};
        eng.cols.forEach(function (col, i) { m[col.x] = i; });
        var cc = m[x];
        if (cc === undefined || cc < 0) return [];
        return dash.columnOptions(eng, cc);
      },
    };
    var w = window.HubMultiSelect.create(host, cfg);
    if (!w) return null;
    w.item = item;
    colWidgets.set(x, w);
    return w;
  }

  function renderColumnFilters() {
    var host = document.getElementById("codColFilters");
    if (!host) return;
    var engine = window.hubpnEngine;
    if (!engine) return;
    var keys = Object.keys(filters.cols || {});
    Array.from(colWidgets.entries()).forEach(function (pair) {
      var x = pair[0], w = pair[1];
      if (keys.indexOf(x) === -1) {
        if (w.isOpen) closeOpenWidget();
        if (w.item && w.item.parentNode) w.item.parentNode.removeChild(w.item);
        colWidgets.delete(x);
      }
    });
    for (var i = 0; i < keys.length; i++) {
      var x = keys[i];
      var w = colWidgets.get(x) || ensureColumnWidget(x);
      if (!w) continue;
      if (w.item.parentNode !== host) host.appendChild(w.item);
      w.sync();
    }
    host.hidden = keys.length === 0;
  }

  function fillColumnPicker() {
    var sel = document.getElementById("codColSelect");
    var engine = window.hubpnEngine;
    if (!sel || !engine) return;
    var opts = ['<option value="">Choose any column…</option>'];
    for (var c = 0; c < engine.cols.length; c++) {
      var col = engine.cols[c];
      opts.push('<option value="' + esc(col.x) + '">' + esc(col.x + " · " + (col.header || "")) + "</option>");
    }
    sel.innerHTML = opts.join("");
    sel.value = "";
  }

  function addColumnFilterFromPicker() {
    var sel = document.getElementById("codColSelect");
    var engine = window.hubpnEngine;
    if (!sel || !engine) return;
    var x = sel.value;
    if (!x) return;
    var map = {};
    engine.cols.forEach(function (col, i) { map[col.x] = i; });
    if (map[x] === undefined || map[x] < 0) return;
    if (!filters.cols) filters.cols = {};
    if (!Object.prototype.hasOwnProperty.call(filters.cols, x)) filters.cols[x] = [];
    renderColumnFilters();
    var w = colWidgets.get(x);
    if (w) {
      w.item.scrollIntoView({ block: "nearest", inline: "nearest" });
      w.open();
    }
    sel.value = "";
  }

  function renderFilterChips() {
    var host = document.getElementById("codChips");
    if (!host) return;
    var chips = [];
    for (var key in FILTER_DEFAULTS) {
      if (Array.isArray(FILTER_DEFAULTS[key])) {
        var vals = normValues(filters[key]);
        if (!vals.length) continue;
        var labels = vals.map(function (v) { return key === "ageing" ? ageingLabel(v) : valueLabel(v); });
        chips.push('<button type="button" class="chip" data-cod-chip="' + key + '" title="Remove filter — ' + esc(labels.join(", ")) + '">' +
          "<span>" + esc(FILTER_LABELS[key]) + ": " + esc(labels.length <= 2 ? labels.join(", ") : labels.slice(0, 2).join(", ") + " +" + (labels.length - 2)) + "</span> ✕</button>");
        continue;
      }
      var val = String(filters[key] || "").trim();
      if (!val) continue;
      chips.push('<button type="button" class="chip" data-cod-chip="' + key + '" title="Remove filter">' +
        "<span>" + esc(FILTER_LABELS[key]) + ": " + esc(val) + "</span> ✕</button>");
    }
    var cols = filters.cols || {};
    for (var x in cols) {
      var cvals = normValues(cols[x]);
      if (!cvals.length) continue;
      var name = columnFilterName(x);
      var clabels = cvals.map(valueLabel);
      chips.push('<button type="button" class="chip" data-cod-col-chip="' + esc(x) + '" title="Remove filter — ' + esc(name) + ': ' + esc(clabels.join(", ")) + '">' +
        "<span>" + esc(name) + ": " + esc(clabels.length <= 2 ? clabels.join(", ") : clabels.slice(0, 2).join(", ") + " +" + (clabels.length - 2)) + "</span> ✕</button>");
    }
    host.innerHTML = chips.join("");
    host.hidden = chips.length === 0;
  }

  function buildFilters() {
    var engine = window.hubpnEngine;
    var dash = api();
    if (!engine || !engine.cols || !engine.cols.length || !dash) return;

    if (!filtersBuilt) {
      filtersBuilt = true;
      for (var i = 0; i < QUICK_FILTER_DEFS.length; i++) {
        var def = QUICK_FILTER_DEFS[i];
        quickWidgets[def.key] = buildQuickWidget(def);
      }
      fillColumnPicker();
    }

    ["search", "minAmt", "maxAmt", "from", "to"].forEach(function (key) {
      var el = document.getElementById(filterElId(key));
      if (el && document.activeElement !== el && el.value !== String(filters[key] || "")) {
        el.value = String(filters[key] || "");
      }
    });
    for (var k in quickWidgets) {
      if (quickWidgets[k]) quickWidgets[k].sync();
    }
    renderColumnFilters();

    if (!filtersBound) {
      filtersBound = true;
      ["search", "minAmt", "maxAmt"].forEach(function (key) {
        var el = document.getElementById(filterElId(key));
        if (el) el.addEventListener("input", function () {
          filters[key] = el.value;
          scheduleRefresh(300);
        });
      });
      ["from", "to"].forEach(function (key) {
        var el = document.getElementById(filterElId(key));
        if (el) el.addEventListener("change", function () {
          filters[key] = el.value;
          scheduleRefresh(20);
        });
      });
      var picker = document.getElementById("codColSelect");
      if (picker) picker.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          addColumnFilterFromPicker();
        }
      });
      var addBtn = document.getElementById("codColAddBtn");
      if (addBtn) addBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        addColumnFilterFromPicker();
      });
      var clearBtn = document.getElementById("codClearBtn");
      if (clearBtn) clearBtn.addEventListener("click", clearFilters);
      var chips = document.getElementById("codChips");
      if (chips) chips.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-cod-chip]");
        if (btn) {
          var key = btn.getAttribute("data-cod-chip");
          if (!key || !Object.prototype.hasOwnProperty.call(FILTER_DEFAULTS, key)) return;
          filters[key] = Array.isArray(FILTER_DEFAULTS[key]) ? [] : "";
          var el = document.getElementById(filterElId(key));
          if (el && !Array.isArray(FILTER_DEFAULTS[key])) el.value = "";
          refresh();
          return;
        }
        var colBtn = e.target.closest("[data-cod-col-chip]");
        if (colBtn) {
          var x = colBtn.getAttribute("data-cod-col-chip");
          if (x && filters.cols && Object.prototype.hasOwnProperty.call(filters.cols, x)) {
            delete filters.cols[x];
            refresh();
          }
        }
      });
      var colHost = document.getElementById("codColFilters");
      if (colHost) colHost.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-col-remove]");
        if (!btn) return;
        var x = btn.getAttribute("data-col-remove");
        if (x && filters.cols && Object.prototype.hasOwnProperty.call(filters.cols, x)) {
          delete filters.cols[x];
          refresh();
        }
      });
    }
  }

  function clearFilters() {
    closeOpenWidget();
    filters = freshFilters();
    ["search", "minAmt", "maxAmt", "from", "to"].forEach(function (key) {
      var el = document.getElementById(filterElId(key));
      if (el) el.value = "";
    });
    refresh();
  }

  /* ============================================================
   * COD model computation
   * ============================================================ */
  function colIdx(engine) {
    var map = {};
    for (var i = 0; i < engine.cols.length; i++) map[engine.cols[i].x] = i;
    return map;
  }

  function parseMoney(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return 0;
    s = s.replace(/,/g, "").replace(/[^0-9.\-]/g, "");
    var n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }

  function ageKeyOf(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (s === "") return "unknown";
    var n = Number(s);
    if (!Number.isFinite(n) || n < 0) return "unknown";
    if (n <= 7) return "0";
    if (n <= 15) return "1";
    if (n <= 30) return "2";
    if (n <= 60) return "3";
    if (n <= 180) return "4";
    if (n <= 365) return "5";
    return "6";
  }

  function newStat(key, label) {
    return {
      key: key,
      label: label == null ? valueLabel(key) : label,
      n: 0,
      amt: 0,
      dep: 0,
      out: 0,
      depRows: 0,
      dv: 0,
      ro: 0,
      cl: 0,
      other: 0,
      pct: 0,
      avg: 0,
      share: 0,
      months: null,
    };
  }

  function getOrCreate(map, key, label) {
    var st = map.get(key);
    if (!st) {
      st = newStat(key, label);
      map.set(key, st);
    }
    return st;
  }

  function addTo(stat, amt, dep, out, status) {
    stat.n++;
    stat.amt += amt;
    stat.dep += dep;
    stat.out += out;
    if (dep > 0) stat.depRows++;
    if (status === "DV") stat.dv++;
    else if (status === "RO") stat.ro++;
    else if (status === "CL") stat.cl++;
    else stat.other++;
  }

  function addPivot(stat, monthKey, monthLabel, amt, dep, out, status) {
    if (!stat.months) stat.months = new Map();
    var ms = stat.months.get(monthKey);
    if (!ms) {
      ms = newStat(monthKey, monthLabel);
      stat.months.set(monthKey, ms);
    }
    addTo(ms, amt, dep, out, status);
  }

  function finalize(stat, total) {
    stat.pct = stat.amt > 0 ? (stat.dep / stat.amt) * 100 : 0;
    stat.avg = stat.n > 0 ? stat.amt / stat.n : 0;
    stat.share = total && total.n > 0 ? (stat.n / total.n) * 100 : 0;
    return stat;
  }

  function monthTime(key) {
    var pm = parseMonth(key);
    return pm ? pm.t : -Infinity;
  }

  function sortMonths(list, desc) {
    return list.slice().sort(function (a, b) {
      var ta = monthTime(a.key), tb = monthTime(b.key);
      if (ta === tb) return String(a.label).localeCompare(String(b.label));
      if (!isFinite(ta)) return 1;
      if (!isFinite(tb)) return -1;
      return desc ? tb - ta : ta - tb;
    });
  }

  function buildModel(engine, refs) {
    var map = colIdx(engine);
    var cAmt = map.K, cDep = map.L, cStatus = map.P, cMonth = map.R;
    var cAge = map.T, cBrand = map.O, cOrigin = map.F, cDest = map.G;
    var cHub = map.BB, cCourier = map.Z;

    function val(ref, c) {
      if (c === undefined) return "";
      var v = engine.getValue(ref, c);
      return v == null ? "" : String(v);
    }

    var total = newStat("Grand Total", "Grand Total");
    var stationMap = new Map();
    var monthMap = new Map();
    var statusMap = new Map();
    var brandMap = new Map();
    var ageMap = new Map();
    var originMap = new Map();
    var destMap = new Map();
    var courierMap = new Map();

    function processRef(ref) {
      var status = val(ref, cStatus).trim();
      if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(status)) return;
      var amt = parseMoney(val(ref, cAmt));
      var dep = parseMoney(val(ref, cDep));
      var out = amt - dep;
      var month = val(ref, cMonth).trim();
      var hub = val(ref, cHub).trim();
      var brand = val(ref, cBrand).trim();
      var origin = val(ref, cOrigin).trim();
      var dest = val(ref, cDest).trim();
      var courier = val(ref, cCourier).trim();
      var ageKey = ageKeyOf(val(ref, cAge));
      var ageLabel = ageKey === "unknown" ? "Unknown" : AGE_LABELS[Number(ageKey)];

      addTo(total, amt, dep, out, status);

      var stHub = getOrCreate(stationMap, hub);
      addTo(stHub, amt, dep, out, status);
      addPivot(stHub, month, valueLabel(month), amt, dep, out, status);

      var stMonth = getOrCreate(monthMap, month);
      addTo(stMonth, amt, dep, out, status);

      addTo(getOrCreate(statusMap, status), amt, dep, out, status);
      addTo(getOrCreate(brandMap, brand), amt, dep, out, status);
      addTo(getOrCreate(ageMap, ageKey, ageLabel), amt, dep, out, status);
      addTo(getOrCreate(originMap, origin), amt, dep, out, status);
      addTo(getOrCreate(destMap, dest), amt, dep, out, status);
      addTo(getOrCreate(courierMap, courier), amt, dep, out, status);
    }

    if (Array.isArray(refs)) {
      for (var i = 0; i < refs.length; i++) processRef(refs[i]);
    } else {
      var deletedSet = engine.deleted || new Set();
      var pubDeletedSet = engine.pubDeleted || new Set();
      for (var b = 0; b < engine.nBase; b++) {
        if (deletedSet.has(b) || pubDeletedSet.has(b)) continue;
        processRef(b);
      }
      var local = engine.local || [];
      for (var li = 0; li < local.length; li++) processRef(engine.nBase + li);
    }

    finalize(total, total);
    total.share = 100;

    function sortByAmt(a, b) {
      return (b.amt - a.amt) || (b.n - a.n) || a.label.localeCompare(b.label);
    }
    function sortByN(a, b) {
      return (b.n - a.n) || (b.amt - a.amt) || a.label.localeCompare(b.label);
    }

    var stations = Array.from(stationMap.values()).sort(sortByAmt);
    for (var si = 0; si < stations.length; si++) finalize(stations[si], total);

    var monthStats = Array.from(monthMap.values());
    for (var mi = 0; mi < monthStats.length; mi++) finalize(monthStats[mi], total);
    var monthsAsc = sortMonths(monthStats, false).map(function (m) {
      return { key: m.key, label: m.label };
    });
    var monthlyDesc = sortMonths(monthStats, true);

    var statuses = Array.from(statusMap.values()).sort(sortByN);
    for (var sti = 0; sti < statuses.length; sti++) finalize(statuses[sti], total);

    var brands = Array.from(brandMap.values()).sort(sortByAmt);
    for (var bi = 0; bi < brands.length; bi++) finalize(brands[bi], total);

    var ages = Array.from(ageMap.values()).sort(function (a, b) {
      var oa = a.key === "unknown" ? 99 : Number(a.key);
      var ob = b.key === "unknown" ? 99 : Number(b.key);
      return oa - ob;
    });
    for (var ai = 0; ai < ages.length; ai++) finalize(ages[ai], total);

    var origins = Array.from(originMap.values()).sort(sortByAmt);
    for (var oi = 0; oi < origins.length; oi++) finalize(origins[oi], total);

    var destinations = Array.from(destMap.values()).sort(sortByAmt);
    for (var di = 0; di < destinations.length; di++) finalize(destinations[di], total);

    var couriers = Array.from(courierMap.values()).sort(sortByAmt);
    for (var ci = 0; ci < couriers.length; ci++) finalize(couriers[ci], total);

    var outstandingStations = stations.slice().sort(function (a, b) {
      return (b.out - a.out) || (b.amt - a.amt) || a.label.localeCompare(b.label);
    });

    return {
      total: total,
      stations: stations,
      monthsAsc: monthsAsc,
      monthlyDesc: monthlyDesc,
      monthTotals: monthMap,
      statuses: statuses,
      brands: brands,
      ages: ages,
      origins: origins,
      destinations: destinations,
      couriers: couriers,
      outstandingStations: outstandingStations,
    };
  }

  function computeModel() {
    var engine = window.hubpnEngine;
    var dash = api();
    if (!engine || !engine.cols || !engine.cols.length ||
        !dash || typeof dash.buildFilteredRefs !== "function") {
      return null;
    }
    filtersActive = hasActiveFilters();
    if (filtersActive) {
      var map = colIdx(engine);
      activeRefs = dash.buildFilteredRefs(engine, filters, map);
    } else {
      activeRefs = null;
    }
    model = buildModel(engine, activeRefs);
    computedAt = new Date();
    return model;
  }

  /* ============================================================
   * Rendering
   * ============================================================ */
  function renderKpis() {
    var host = document.getElementById("codKpis");
    if (!host) return;
    var t = model.total;
    var kpis = [
      {
        label: "Total COD Shipments", value: fmtInt(t.n),
        note: (filtersActive ? "Filtered rows" : "All live rows") + " · " + fmtInt(model.stations.length) + " stations",
        payload: { kind: "kpi", cond: "all" },
      },
      {
        label: "Total COD Amount", value: fmtMoneyCompact(t.amt),
        note: fmtMoneyFull(t.amt),
        payload: { kind: "kpi", cond: "all" },
      },
      {
        label: "Deposit Received", value: fmtMoneyCompact(t.dep),
        note: fmtPctNum(t.pct) + " of COD · " + fmtInt(t.depRows) + " rows",
        payload: { kind: "kpi", cond: "deposit" },
      },
      {
        label: "Outstanding COD", value: fmtMoneyCompact(t.out),
        note: fmtPctNum(t.amt ? (t.out / t.amt) * 100 : 0) + " pending",
        payload: { kind: "kpi", cond: "pending" },
      },
      {
        label: "Collection %", value: fmtPctNum(t.pct),
        note: "Deposit ÷ COD",
        payload: { kind: "kpi", cond: "all" },
      },
      {
        label: "Avg COD / Shipment", value: "Rs " + fmtInt(t.avg),
        note: "Per shipment",
        payload: { kind: "kpi", cond: "all" },
      },
      {
        label: "Delivered (DV)", value: fmtInt(t.dv),
        note: fmtPctNum(t.n ? (t.dv / t.n) * 100 : 0) + " of shipments",
        payload: { kind: "kpi", cond: "delivered" },
      },
      {
        label: "Deposit Rows", value: fmtInt(t.depRows),
        note: "Deposit > 0 · " + fmtPctNum(t.n ? (t.depRows / t.n) * 100 : 0) + " of shipments",
        payload: { kind: "kpi", cond: "deposit" },
      },
    ];
    host.innerHTML = kpis.map(function (k) {
      return '<div class="kpi dash-kpi kpi-click" data-cod-cell="1" data-cod-payload="' + esc(JSON.stringify(k.payload)) +
        '" role="button" tabindex="0" title="Click to view matching rows — ' + esc(k.label) + '">' +
        '<div class="kpi-label">' + esc(k.label) + '</div>' +
        '<div class="kpi-value" title="' + esc(k.value) + '">' + esc(k.value) + '</div>' +
        '<div class="kpi-note">' + esc(k.note) + '</div>' +
      '</div>';
    }).join("");
  }

  function pivotCellHtml(stat, payload, extraCls) {
    var cls = "num" + (extraCls ? " " + extraCls : "");
    if (!stat || !stat.n) return '<td class="' + cls + '"></td>';
    var v = stat[pivotMetric] || 0;
    var text = pivotMetric === "n" ? fmtInt(v) : fmtMoneyCompact(v);
    var title = PIVOT_METRICS[pivotMetric] + ": " + (pivotMetric === "n" ? fmtInt(v) + " CNs" : fmtMoneyFull(v)) +
      " · click to view rows";
    return '<td class="' + cls + ' pivot-click" data-cod-cell="1" data-cod-payload="' +
      esc(JSON.stringify(payload)) + '" title="' + esc(title) + '">' + esc(text) + '</td>';
  }

  function renderPivot() {
    var head = document.getElementById("codPivotHead");
    var body = document.getElementById("codPivotBody");
    var note = document.getElementById("codPivotNote");
    if (!body) return;
    if (!model) {
      if (head) head.innerHTML = "";
      body.innerHTML = '<tr><td class="muted" style="padding:18px;text-align:center;">Live dataset load ho raha hai…</td></tr>';
      return;
    }
    var months = model.monthsAsc;
    var metricLabel = PIVOT_METRICS[pivotMetric] || PIVOT_METRICS.amt;
    if (note) {
      note.textContent = "Excel pivot format · " + metricLabel +
        " · Row Labels = Column BB main station · Column Labels = Column R Pick Month";
    }
    var nCols = months.length + 2;
    if (!months.length) {
      if (head) head.innerHTML = "";
      body.innerHTML = '<tr><td class="muted" style="padding:18px;text-align:center;">Current filters se koi row match nahi hui.</td></tr>';
      return;
    }
    if (head) {
      head.innerHTML =
        '<tr class="pivot-group-row">' +
          '<th class="pivot-left pivot-count">' + esc(metricLabel) + '</th>' +
          '<th class="pivot-group" colspan="' + months.length + '">Column Labels</th>' +
          '<th class="pivot-group pivot-gt-head"></th>' +
        '</tr>' +
        '<tr class="pivot-col-row">' +
          '<th class="pivot-left">Row Labels</th>' +
          months.map(function (m) { return '<th>' + esc(m.label) + '</th>'; }).join("") +
          '<th class="pivot-gt-head">Grand Total</th>' +
        '</tr>';
    }

    var html = "";
    for (var i = 0; i < model.stations.length; i++) {
      var st = model.stations[i];
      var rowPayload = { kind: "pivot", stationActive: true, station: st.key, monthActive: false, month: "" };
      html += '<tr>' +
        '<th scope="row" class="pivot-left pivot-click" data-cod-cell="1" data-cod-payload="' +
          esc(JSON.stringify(rowPayload)) + '" title="Click to view all rows of ' + esc(st.label) + '">' +
          esc(st.label) + '</th>';
      for (var mi = 0; mi < months.length; mi++) {
        var mk = months[mi].key;
        var ms = st.months ? st.months.get(mk) : null;
        html += pivotCellHtml(ms, { kind: "pivot", stationActive: true, station: st.key, monthActive: true, month: mk }, "");
      }
      html += pivotCellHtml(st, rowPayload, "pivot-gt") + '</tr>';
    }

    var t = model.total;
    var totalPayload = { kind: "pivot", stationActive: false, station: "", monthActive: false, month: "" };
    html += '<tr class="pivot-total-row">' +
      '<th scope="row" class="pivot-left pivot-click" data-cod-cell="1" data-cod-payload="' +
        esc(JSON.stringify(totalPayload)) + '" title="Click to view all matching rows">Grand Total</th>';
    for (var mj = 0; mj < months.length; mj++) {
      var mkey = months[mj].key;
      var mstat = model.monthTotals.get(mkey);
      html += pivotCellHtml(mstat, { kind: "pivot", stationActive: false, station: "", monthActive: true, month: mkey }, "");
    }
    html += pivotCellHtml(t, totalPayload, "pivot-gt") + '</tr>';
    body.innerHTML = html || '<tr><td class="muted" colspan="' + nCols + '" style="padding:18px;text-align:center;">No rows.</td></tr>';
  }

  function totalRow(stat, label) {
    var r = {};
    for (var k in stat) r[k] = stat[k];
    r.total = true;
    r.key = "";
    r.label = label || "Grand Total";
    return r;
  }

  function dimClick(dim, cond, r) {
    if (r.total) return { kind: "kpi", cond: cond || "all" };
    return { kind: "dim", dim: dim, value: r.key, cond: cond || "all" };
  }

  function renderReportTable(tableId, cols, rows, opts) {
    var table = document.getElementById(tableId);
    if (!table) return;
    var html = "<thead><tr>";
    for (var h = 0; h < cols.length; h++) {
      html += '<th' + (cols[h].num ? ' class="num"' : '') + '>' + esc(cols[h].label) + '</th>';
    }
    html += "</tr></thead><tbody>";
    if (!rows.length) {
      html += '<tr><td class="muted" colspan="' + cols.length + '" style="padding:18px;text-align:center;">No matching rows.</td></tr>';
    } else {
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        html += '<tr' + (r.total ? ' class="cod-total-row"' : '') + '>';
        for (var c = 0; c < cols.length; c++) {
          var col = cols[c];
          var raw = r[col.key];
          var text = col.fmt ? col.fmt(raw, r) : (raw == null ? "" : String(raw));
          var cls = col.num ? "num" : "";
          var payload = col.click ? col.click(r) : null;
          if (payload) {
            html += '<td class="' + cls + ' cod-click" data-cod-cell="1" data-cod-payload="' +
              esc(JSON.stringify(payload)) + '" title="Click to view matching rows">' + esc(text) + '</td>';
          } else {
            html += '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(text) + '</td>';
          }
        }
        html += '</tr>';
      }
    }
    html += "</tbody>";
    table.innerHTML = html;

    var exportRows = rows.map(function (r) {
      return cols.map(function (col) {
        if (col.exp) return col.exp(r);
        var v = r[col.key];
        if (typeof v === "number") return Number.isFinite(v) ? round2(v) : "";
        return v == null ? "" : v;
      });
    });
    tableExports[opts.key] = {
      filename: opts.filename,
      headers: cols.map(function (col) { return col.label; }),
      rows: exportRows,
    };
  }

  function pctCol(dim, key) {
    return {
      key: key || "pct",
      label: "Collection %",
      num: true,
      fmt: function (v) { return fmtPctNum(v); },
      exp: function (r) { return (Number(r.pct) || 0).toFixed(1); },
      click: function (r) { return dimClick(dim, "all", r); },
    };
  }

  function renderSummaryTables() {
    var suffix = filtersActive ? "-filtered" : "";
    var total = model.total;

    var stationCols = [
      { key: "label", label: "Main Station", click: function (r) { return dimClick("station", "all", r); } },
      { key: "n", label: "Shipments", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "all", r); } },
      { key: "amt", label: "COD Amount (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "all", r); } },
      { key: "dep", label: "Deposit Received (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "deposit", r); } },
      { key: "out", label: "Outstanding (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "pending", r); } },
      pctCol("station"),
      { key: "depRows", label: "Deposit Rows", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "deposit", r); } },
      { key: "dv", label: "Delivered (DV)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "delivered", r); } },
      { key: "ro", label: "Return (RO)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "returned", r); } },
      { key: "cl", label: "Closed (CL)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "closed", r); } },
      { key: "avg", label: "Avg COD (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "all", r); } },
    ];
    renderReportTable("codStationTable", stationCols,
      model.stations.concat([totalRow(total)]),
      { key: "station", filename: "logistics-cod-stations" + suffix + ".csv" });

    function simpleCols(dim, labelHeader, includeShare, includeDepRows) {
      var cols = [
        { key: "label", label: labelHeader, click: function (r) { return dimClick(dim, "all", r); } },
        { key: "n", label: "Shipments", num: true, fmt: fmtInt, click: function (r) { return dimClick(dim, "all", r); } },
      ];
      if (includeShare) {
        cols.push({
          key: "share", label: "Share", num: true,
          fmt: function (v) { return fmtPctNum(v); },
          exp: function (r) { return (Number(r.share) || 0).toFixed(1); },
          click: function (r) { return dimClick(dim, "all", r); },
        });
      }
      cols.push(
        { key: "amt", label: "COD Amount (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick(dim, "all", r); } },
        { key: "dep", label: "Deposit Received (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick(dim, "deposit", r); } },
        { key: "out", label: "Outstanding (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick(dim, "pending", r); } },
        pctCol(dim)
      );
      if (includeDepRows) {
        cols.push({ key: "depRows", label: "Deposit Rows", num: true, fmt: fmtInt, click: function (r) { return dimClick(dim, "deposit", r); } });
      }
      cols.push({ key: "avg", label: "Avg COD (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick(dim, "all", r); } });
      return cols;
    }

    renderReportTable("codMonthTable", simpleCols("month", "Pick Month", false, true),
      model.monthlyDesc.concat([totalRow(total)]),
      { key: "month", filename: "logistics-cod-monthly" + suffix + ".csv" });

    renderReportTable("codStatusTable", simpleCols("status", "Status", true, false),
      model.statuses.concat([totalRow(total)]),
      { key: "status", filename: "logistics-cod-status" + suffix + ".csv" });

    renderReportTable("codBrandTable", simpleCols("brand", "Brand", false, true),
      model.brands.concat([totalRow(total)]),
      { key: "brand", filename: "logistics-cod-brands" + suffix + ".csv" });

    renderReportTable("codAgeingTable", simpleCols("ageing", "Ageing Bucket", false, true),
      model.ages.concat([totalRow(total)]),
      { key: "ageing", filename: "logistics-cod-ageing" + suffix + ".csv" });

    var originRows = model.origins.slice(0, 20);
    originRows.push(totalRow(total, "All filtered rows"));
    renderReportTable("codOriginTable", simpleCols("origin", "Origin", false, false), originRows,
      { key: "origin", filename: "logistics-cod-top-origins" + suffix + ".csv" });
    var originNote = document.getElementById("codOriginNote");
    if (originNote) originNote.textContent = "Column F Origin · top " + Math.min(20, model.origins.length) + " of " + model.origins.length + " by COD amount";

    var destRows = model.destinations.slice(0, 20);
    destRows.push(totalRow(total, "All filtered rows"));
    renderReportTable("codDestTable", simpleCols("destination", "Destination", false, false), destRows,
      { key: "destination", filename: "logistics-cod-top-destinations" + suffix + ".csv" });
    var destNote = document.getElementById("codDestNote");
    if (destNote) destNote.textContent = "Column G Destination · top " + Math.min(20, model.destinations.length) + " of " + model.destinations.length + " by COD amount";

    var courierRows = model.couriers.slice(0, 15);
    courierRows.push(totalRow(total, "All filtered rows"));
    renderReportTable("codCourierTable", simpleCols("courier", "Courier", false, false), courierRows,
      { key: "courier", filename: "logistics-cod-top-couriers" + suffix + ".csv" });
    var courierNote = document.getElementById("codCourierNote");
    if (courierNote) courierNote.textContent = "Column Z Courier · top " + Math.min(15, model.couriers.length) + " of " + model.couriers.length + " by COD amount";

    var outstandingCols = [
      { key: "label", label: "Main Station", click: function (r) { return dimClick("station", "all", r); } },
      { key: "n", label: "Shipments", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "all", r); } },
      { key: "amt", label: "COD Amount (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "all", r); } },
      { key: "dep", label: "Deposit Received (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "deposit", r); } },
      { key: "out", label: "Outstanding (Rs)", num: true, fmt: fmtInt, click: function (r) { return dimClick("station", "pending", r); } },
      pctCol("station"),
    ];
    var outRows = model.outstandingStations.slice(0, 15);
    outRows.push(totalRow(total, "All stations total"));
    renderReportTable("codOutstandingTable", outstandingCols, outRows,
      { key: "outstanding", filename: "logistics-cod-top-outstanding" + suffix + ".csv" });
  }

  function render() {
    var meta = document.getElementById("codMeta");
    if (!model) {
      if (meta) meta.textContent = "loading…";
      return;
    }
    var t = model.total;
    var fCount = activeFilterCount();
    if (meta) {
      meta.textContent =
        "Live all sheet · " + fmtInt(t.n) + " rows · " + fmtInt(model.stations.length) + " stations · COD " +
        fmtMoneyCompact(t.amt) + " · Deposit " + fmtMoneyCompact(t.dep) + " · Outstanding " +
        fmtMoneyCompact(t.out) + " · " + (filtersActive ? fmtInt(fCount) + " filter(s) active" : "full data") +
        " · updated " + clockText(computedAt);
    }
    var info = document.getElementById("codFilteredInfo");
    if (info) {
      info.textContent = filtersActive
        ? "Filtered view: " + fmtInt(t.n) + " rows across " + fmtInt(model.stations.length) +
          " stations — " + fmtInt(fCount) + " filter(s) active; tamam tables, pivot, drill-down aur CSV isi filtered data par hain."
        : "Full data: live all sheet ke tamam Logistics COD reports. Upar ke full filters (ya all-column filters) se sab tables / pivot filter karein.";
    }
    renderFilterChips();
    renderKpis();
    renderPivot();
    renderSummaryTables();
  }

  /* ============================================================
   * Drill-down refs for every clickable value
   * ============================================================ */
  function rawVal(engine, c, ref) {
    if (c === undefined) return "";
    var v = engine.getValue(ref, c);
    return v == null ? "" : String(v).trim();
  }

  function allActiveRefs(engine) {
    var out = [];
    var deleted = engine.deleted || new Set();
    var pubDeleted = engine.pubDeleted || new Set();
    for (var i = 0; i < engine.nBase; i++) {
      if (deleted.has(i) || pubDeleted.has(i)) continue;
      if (engine.isHiddenStatus && engine.isHiddenStatus(i)) continue;
      out.push(i);
    }
    var local = engine.local || [];
    for (var li = 0; li < local.length; li++) {
      var ref = engine.nBase + li;
      if (engine.isHiddenStatus && engine.isHiddenStatus(ref)) continue;
      out.push(ref);
    }
    return out;
  }

  function dimColumn(map, dim) {
    return {
      station: map.BB,
      status: map.P,
      month: map.R,
      brand: map.O,
      origin: map.F,
      destination: map.G,
      courier: map.Z,
    }[dim];
  }

  function dimValue(engine, map, ref, dim) {
    if (dim === "ageing") return ageKeyOf(rawVal(engine, map.T, ref));
    return rawVal(engine, dimColumn(map, dim), ref);
  }

  function condMatch(engine, map, ref, cond) {
    if (!cond || cond === "all") return true;
    var amt = parseMoney(engine.getValue(ref, map.K));
    var dep = parseMoney(engine.getValue(ref, map.L));
    if (cond === "amount") return amt > 0;
    if (cond === "deposit") return dep > 0;
    if (cond === "pending") return (amt - dep) > 0;
    var st = rawVal(engine, map.P, ref);
    if (engine.isHiddenStatusValue && engine.isHiddenStatusValue(st)) return false;
    if (cond === "delivered") return st === "DV";
    if (cond === "returned") return st === "RO";
    if (cond === "closed") return st === "CL";
    if (cond === "inprocess") return st !== "DV" && st !== "RO" && st !== "CL";
    return true;
  }

  function refsForPayload(payload) {
    var engine = window.hubpnEngine;
    if (!engine || !payload) return [];
    var map = colIdx(engine);
    var base = activeRefs ? activeRefs : allActiveRefs(engine);
    var out = [];
    var i, ref;

    if (payload.kind === "kpi") {
      var cond = payload.cond || "all";
      if (cond === "all") return base.slice();
      for (i = 0; i < base.length; i++) {
        ref = base[i];
        if (condMatch(engine, map, ref, cond)) out.push(ref);
      }
      return out;
    }

    if (payload.kind === "dim") {
      var dim = payload.dim;
      var value = String(payload.value == null ? "" : payload.value);
      var dcond = payload.cond || "all";
      for (i = 0; i < base.length; i++) {
        ref = base[i];
        if (dimValue(engine, map, ref, dim) !== value) continue;
        if (!condMatch(engine, map, ref, dcond)) continue;
        out.push(ref);
      }
      return out;
    }

    if (payload.kind === "pivot") {
      var station = String(payload.station == null ? "" : payload.station);
      var month = String(payload.month == null ? "" : payload.month);
      for (i = 0; i < base.length; i++) {
        ref = base[i];
        if (payload.stationActive && rawVal(engine, map.BB, ref) !== station) continue;
        if (payload.monthActive && rawVal(engine, map.R, ref) !== month) continue;
        out.push(ref);
      }
      return out;
    }
    return [];
  }

  var DIM_INFO = {
    station: { name: "Main Station", col: "BB" },
    status: { name: "Status", col: "P" },
    month: { name: "Pick Month", col: "R" },
    brand: { name: "Brand", col: "O" },
    origin: { name: "Origin", col: "F" },
    destination: { name: "Destination", col: "G" },
    courier: { name: "Courier", col: "Z" },
    ageing: { name: "Ageing bucket", col: "T" },
  };

  var COND_DESC = {
    all: "",
    deposit: " · rows with Deposit Received (Column L) > 0",
    pending: " · rows with Outstanding (Amount − Deposit) > 0",
    amount: " · rows with COD Amount (Column K) > 0",
    delivered: " · status (Column P) = DV (Delivered)",
    returned: " · status (Column P) = RO (Return)",
    closed: " · status (Column P) = CL (Closed)",
    inprocess: " · other / in-process statuses",
  };

  function describePayload(payload) {
    if (payload.kind === "kpi") {
      var cond = payload.cond || "all";
      if (cond === "deposit") return { title: "Deposit Received rows", desc: "Rows with Deposit Received (Column L) > 0" };
      if (cond === "pending") return { title: "Outstanding COD rows", desc: "Rows with Outstanding (Amount − Deposit Received) > 0" };
      if (cond === "delivered") return { title: "Delivered (DV) rows", desc: "Rows with status (Column P) = DV" };
      if (cond === "returned") return { title: "Return (RO) rows", desc: "Rows with status (Column P) = RO" };
      if (cond === "closed") return { title: "Closed (CL) rows", desc: "Rows with status (Column P) = CL" };
      if (cond === "amount") return { title: "COD Amount rows", desc: "Rows with COD Amount (Column K) > 0" };
      return { title: "All COD rows", desc: "All rows matching current Logistics COD filters" };
    }
    if (payload.kind === "dim") {
      var info = DIM_INFO[payload.dim] || { name: payload.dim || "Value", col: "" };
      var raw = String(payload.value == null ? "" : payload.value);
      var label = raw === "" ? "(blank)" : raw;
      if (payload.dim === "ageing") label = raw === "unknown" ? "Unknown" : (AGE_LABELS[Number(raw)] || raw);
      return {
        title: info.name + ": " + label,
        desc: "Column " + info.col + " " + info.name + " = " + label + (COND_DESC[payload.cond || "all"] || ""),
      };
    }
    if (payload.kind === "pivot") {
      var stPart = payload.stationActive
        ? "Station: " + (payload.station === "" ? "(blank)" : payload.station)
        : "All stations";
      var mPart = payload.monthActive
        ? "Pick Month: " + (payload.month === "" ? "(blank)" : payload.month)
        : "All months";
      return {
        title: stPart + " · " + mPart,
        desc: "Main Station (Column BB) × Pick Month (Column R) pivot · " + stPart + " · " + mPart,
      };
    }
    return { title: "COD rows", desc: "" };
  }

  function slugify(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "rows";
  }

  function openCodDrill(payload) {
    var dash = api();
    if (!dash || typeof dash.openRowsDrill !== "function") return;
    var refs = refsForPayload(payload);
    var info = describePayload(payload);
    dash.openRowsDrill({
      refs: refs,
      title: info.title,
      modalTitle: "Logistics COD — " + info.title,
      sub: "Logistics COD · " + info.desc,
      desc: info.desc,
      infoNote: "sheet order · live all sheet" + (filtersActive ? " · Logistics COD filters applied" : ""),
      csvName: "logistics-cod-" + slugify(info.title) + ".csv",
    });
  }

  /* ============================================================
   * CSV exports
   * ============================================================ */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function downloadCsv(filename, text) {
    var blob = new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8;" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function exportPivotCsv() {
    if (!model) return;
    var months = model.monthsAsc;
    var headers = ["Main Station"].concat(months.map(function (m) { return m.label; })).concat(["Grand Total"]);
    var lines = [headers.map(csvCell).join(",")];
    function metricOf(stat) {
      if (!stat) return 0;
      return pivotMetric === "n" ? stat.n : round2(stat[pivotMetric] || 0);
    }
    for (var i = 0; i < model.stations.length; i++) {
      var st = model.stations[i];
      var row = [st.label];
      for (var m = 0; m < months.length; m++) {
        row.push(metricOf(st.months ? st.months.get(months[m].key) : null));
      }
      row.push(metricOf(st));
      lines.push(row.map(csvCell).join(","));
    }
    var totalRow = ["Grand Total"];
    for (var j = 0; j < months.length; j++) totalRow.push(metricOf(model.monthTotals.get(months[j].key)));
    totalRow.push(metricOf(model.total));
    lines.push(totalRow.map(csvCell).join(","));
    downloadCsv("logistics-cod-pivot-" + pivotMetric + (filtersActive ? "-filtered" : "") + ".csv", lines.join("\r\n"));
  }

  function exportTable(key) {
    if (key === "pivot") { exportPivotCsv(); return; }
    var data = tableExports[key];
    if (!data) return;
    var lines = [data.headers.map(csvCell).join(",")];
    for (var i = 0; i < data.rows.length; i++) {
      lines.push(data.rows[i].map(csvCell).join(","));
    }
    downloadCsv(data.filename, lines.join("\r\n"));
  }

  /* ============================================================
   * Events / refresh
   * ============================================================ */
  function setPivotMetric(metric) {
    if (!PIVOT_METRICS[metric] || metric === pivotMetric) return;
    pivotMetric = metric;
    var btns = document.querySelectorAll("#view-logisticscod [data-cod-metric]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("active", btns[i].getAttribute("data-cod-metric") === metric);
    }
    renderPivot();
  }

  function onViewClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var expBtn = t.closest("[data-cod-export]");
    if (expBtn) {
      e.preventDefault();
      exportTable(expBtn.getAttribute("data-cod-export"));
      return;
    }
    var metricBtn = t.closest("[data-cod-metric]");
    if (metricBtn) {
      setPivotMetric(metricBtn.getAttribute("data-cod-metric"));
      return;
    }
    var cell = t.closest("[data-cod-cell]");
    if (!cell) return;
    var payload = null;
    try { payload = JSON.parse(cell.getAttribute("data-cod-payload") || "null"); } catch (err) { payload = null; }
    if (payload) openCodDrill(payload);
  }

  function refresh() {
    buildFilters();
    computeModel();
    render();
  }

  function init() {
    var refreshBtn = document.getElementById("codRefreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", refresh);
    var view = document.getElementById("view-logisticscod");
    if (view) view.addEventListener("click", onViewClick);
    render();
  }

  window.HubLogisticsCOD = { show: refresh, refresh: refresh };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

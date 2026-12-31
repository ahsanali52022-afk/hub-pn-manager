/* Hub PN Manager — Last Activity pivot (live from the "all" sheet database).
 * Mirrors the workbook "last activity" pivot: Count of cn, Row Labels = Column
 * BB main station, Column Labels = the Column AI l.a rang values present in
 * the current data (dynamic: only existing values show, no empty columns),
 * status CL excluded. Recomputed from window.hubpnEngine (base +
 * local + published overlay) so local edits/adds/deletes update it live.
 * Full filters (search, status, origin, destination, month, year, type,
 * brand, ageing, pick date, amount, all-column multi-select) filter both the
 * pivot and its CN drill-down rows. */
(function () {
  "use strict";

  var model = null;
  var computedAt = null;
  var activeRefs = null;
  var filtersActive = false;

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
    minAmt: "Amount ≥",
    maxAmt: "Amount ≤",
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
    return Number(n || 0).toLocaleString("en-US");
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
      search: "laSearch",
      status: "laFStatus",
      origin: "laFOrigin",
      destination: "laFDest",
      month: "laFMonth",
      year: "laFYear",
      type: "laFType",
      brand: "laFBrand",
      ageing: "laFAgeing",
      from: "laFFrom",
      to: "laFTo",
      minAmt: "laFMinAmt",
      maxAmt: "laFMaxAmt",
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
      id: "la-quick:" + def.key,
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
      id: "la-col:" + x,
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
    var host = document.getElementById("laColFilters");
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
    var sel = document.getElementById("laColSelect");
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
    var sel = document.getElementById("laColSelect");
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
    var host = document.getElementById("laChips");
    if (!host) return;
    var engine = window.hubpnEngine;
    var chips = [];
    for (var key in FILTER_DEFAULTS) {
      if (Array.isArray(FILTER_DEFAULTS[key])) {
        var vals = normValues(filters[key]);
        if (!vals.length) continue;
        var labels = vals.map(function (v) { return key === "ageing" ? ageingLabel(v) : valueLabel(v); });
        chips.push('<button type="button" class="chip" data-la-chip="' + key + '" title="Remove filter — ' + esc(labels.join(", ")) + '">' +
          "<span>" + esc(FILTER_LABELS[key]) + ": " + esc(labels.length <= 2 ? labels.join(", ") : labels.slice(0, 2).join(", ") + " +" + (labels.length - 2)) + "</span> ✕</button>");
        continue;
      }
      var val = String(filters[key] || "").trim();
      if (!val) continue;
      chips.push('<button type="button" class="chip" data-la-chip="' + key + '" title="Remove filter">' +
        "<span>" + esc(FILTER_LABELS[key]) + ": " + esc(val) + "</span> ✕</button>");
    }
    var cols = filters.cols || {};
    for (var x in cols) {
      var cvals = normValues(cols[x]);
      if (!cvals.length) continue;
      var name = columnFilterName(x);
      var clabels = cvals.map(valueLabel);
      chips.push('<button type="button" class="chip" data-la-col-chip="' + esc(x) + '" title="Remove filter — ' + esc(name) + ': ' + esc(clabels.join(", ")) + '">' +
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
      var picker = document.getElementById("laColSelect");
      if (picker) picker.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          addColumnFilterFromPicker();
        }
      });
      var addBtn = document.getElementById("laColAddBtn");
      if (addBtn) addBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        addColumnFilterFromPicker();
      });
      var clearBtn = document.getElementById("laClearBtn");
      if (clearBtn) clearBtn.addEventListener("click", clearFilters);
      var chips = document.getElementById("laChips");
      if (chips) chips.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-la-chip]");
        if (btn) {
          var key = btn.getAttribute("data-la-chip");
          if (!key || !Object.prototype.hasOwnProperty.call(FILTER_DEFAULTS, key)) return;
          filters[key] = Array.isArray(FILTER_DEFAULTS[key]) ? [] : "";
          var el = document.getElementById(filterElId(key));
          if (el && !Array.isArray(FILTER_DEFAULTS[key])) el.value = "";
          refresh();
          return;
        }
        var colBtn = e.target.closest("[data-la-col-chip]");
        if (colBtn) {
          var x = colBtn.getAttribute("data-la-col-chip");
          if (x && filters.cols && Object.prototype.hasOwnProperty.call(filters.cols, x)) {
            delete filters.cols[x];
            refresh();
          }
        }
      });
      var colHost = document.getElementById("laColFilters");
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

  function searchTerms() {
    var input = document.getElementById("lastActivitySearch");
    var q = input ? String(input.value || "").trim().toLowerCase() : "";
    return q ? q.split(/\s+/).filter(Boolean) : [];
  }

  function visibleModel() {
    if (!model) return null;
    var terms = searchTerms();
    var search = terms.length > 0;
    var hubs = model.hubs;
    if (search) {
      hubs = model.hubs.filter(function (h) {
        var hay = String(h.label || "").toLowerCase();
        for (var i = 0; i < terms.length; i++) {
          if (hay.indexOf(terms[i]) === -1) return false;
        }
        return true;
      });
    }
    var cells = model.buckets.map(function (_, i) {
      var n = 0;
      for (var k = 0; k < hubs.length; k++) n += hubs[k].cells[i];
      return n;
    });
    var total = 0;
    for (var k = 0; k < hubs.length; k++) total += hubs[k].total;
    /* Dynamic columns: show only l.a rang values that actually have rows in
     * the current view; any empty bucket column is hidden. */
    var bucketIdx = [];
    for (var i = 0; i < cells.length; i++) {
      if (cells[i] > 0) bucketIdx.push(i);
    }
    var buckets = bucketIdx.map(function (i) { return model.buckets[i]; });
    return {
      hubs: hubs,
      totals: { cells: cells, total: total },
      search: search,
      terms: terms,
      bucketIdx: bucketIdx,
      buckets: buckets,
    };
  }

  function computeModel() {
    var engine = window.hubpnEngine;
    var dash = api();
    if (!engine || !engine.cols || !engine.cols.length ||
        !dash || typeof dash.computeLastActivityPivot !== "function") {
      return null;
    }
    filtersActive = hasActiveFilters();
    if (filtersActive && typeof dash.buildFilteredRefs === "function") {
      var map = {};
      engine.cols.forEach(function (col, i) { map[col.x] = i; });
      activeRefs = dash.buildFilteredRefs(engine, filters, map);
    } else {
      activeRefs = null;
    }
    model = dash.computeLastActivityPivot(engine, activeRefs);
    computedAt = new Date();
    return model;
  }

  function render() {
    var head = document.getElementById("lastActivityHead");
    var bodyEl = document.getElementById("lastActivityBody");
    var showing = document.getElementById("lastActivityShowing");
    var meta = document.getElementById("lastActivityMeta");
    if (!bodyEl) return;

    if (!model) {
      if (head) head.innerHTML = "";
      bodyEl.innerHTML = '<tr><td class="muted" style="padding:18px;text-align:center;">Live dataset load ho raha hai…</td></tr>';
      return;
    }

    var view = visibleModel();
    var buckets = view.buckets;
    var bidx = view.bucketIdx;
    var nCols = 1 + buckets.length + 1;
    var fCount = activeFilterCount();

    if (meta) {
      meta.textContent =
        "Live all sheet · " + fmtInt(model.hubs.length) + " stations · " + fmtInt(model.totals.total) +
        " CNs · " + (filtersActive ? fmtInt(fCount) + " filter(s) active" : "full data") +
        " · status CL, DS, DV excluded · 0–3 days excluded · updated " + clockText(computedAt);
    }
    if (showing) {
      showing.textContent = "Showing " + fmtInt(view.hubs.length) + " of " + fmtInt(model.hubs.length) +
        " stations · " + fmtInt(view.totals.total) + " CNs" +
        (view.search ? ' · station search: "' + view.terms.join(" ") + '"' : "") +
        (filtersActive ? " · full filters applied" : "");
    }
    var info = document.getElementById("laFilteredInfo");
    if (info) {
      info.textContent = filtersActive
        ? "Filtered view: " + fmtInt(model.totals.total) + " CNs across " + fmtInt(model.hubs.length) +
          " stations — " + fmtInt(fCount) + " filter(s) active; pivot, drill-down aur CSV isi filtered data par hain."
        : "Full data: live all sheet ka poora Last Activity pivot. Upar ke full filters (ya all-column filters) se pivot filter karein.";
    }
    renderFilterChips();

    /* Excel-like pivot header (same structure/classes as INPROCESS COD DATA). */
    if (head) {
      head.innerHTML =
        '<tr class="pivot-group-row">' +
          '<th class="pivot-left pivot-count">Count of cn</th>' +
          '<th class="pivot-group" colspan="' + buckets.length + '">Column Labels</th>' +
          '<th class="pivot-group pivot-gt-head"></th>' +
        '</tr>' +
        '<tr class="pivot-col-row">' +
          '<th class="pivot-left">Row Labels</th>' +
          buckets.map(function (b) { return '<th>' + esc(b) + '</th>'; }).join("") +
          '<th class="pivot-gt-head">Grand Total</th>' +
        '</tr>';
    }

    if (!view.hubs.length) {
      var emptyMsg = view.search
        ? "Search se koi station match nahi hua."
        : (filtersActive ? "Current full filters se koi row match nahi hui." : "No matching rows in the live all sheet.");
      bodyEl.innerHTML = '<tr><td class="pivot-empty muted" colspan="' + nCols + '">' + esc(emptyMsg) + '</td></tr>';
      return;
    }

    var html = "";
    function cell(n, attrs, extraCls) {
      var cls = "num" + (extraCls ? " " + extraCls : "");
      if (!n) return '<td class="' + cls + '"></td>';
      return '<td class="' + cls + ' pivot-click" data-la-cell="1"' + attrs +
        ' title="Click to view ' + esc(fmtInt(n)) + ' live rows">' + esc(fmtInt(n)) + '</td>';
    }

    for (var r = 0; r < view.hubs.length; r++) {
      var h = view.hubs[r];
      var hubAttr = ' data-la-hub="' + esc(h.label) + '"';
      html += '<tr>' +
        '<th scope="row" class="pivot-left pivot-click" data-la-cell="1"' + hubAttr +
          ' data-la-bucket="" title="Click to view all rows of ' + esc(h.label) + '">' + esc(h.label) + '</th>' +
        bidx.map(function (i, k) {
          return cell(h.cells[i], hubAttr + ' data-la-bucket="' + esc(buckets[k]) + '"', "");
        }).join("") +
        cell(h.total, hubAttr + ' data-la-bucket=""', "pivot-gt") +
      '</tr>';
    }

    var t = view.totals;
    html += '<tr class="pivot-total-row">' +
      '<th scope="row" class="pivot-left pivot-click" data-la-cell="1" data-la-hub="" data-la-bucket="" ' +
        'title="Click to view all matching rows">Grand Total</th>' +
      bidx.map(function (i, k) {
        return cell(t.cells[i], ' data-la-hub="" data-la-bucket="' + esc(buckets[k]) + '"', "");
      }).join("") +
      cell(t.total, ' data-la-hub="" data-la-bucket=""', "pivot-gt") +
    '</tr>';

    bodyEl.innerHTML = html;
  }

  function refresh() {
    buildFilters();
    computeModel();
    render();
  }

  function onCellClick(e) {
    var el = e.target && e.target.closest ? e.target.closest("[data-la-cell]") : null;
    if (!el) return;
    var dash = api();
    if (!dash || typeof dash.openLastActivityDrill !== "function") return;
    var hub = el.getAttribute("data-la-hub") || "";
    var bucket = el.getAttribute("data-la-bucket") || "";
    var view = visibleModel();
    var hubs = null;
    if (!hub && view && view.search) hubs = view.hubs.map(function (h) { return h.label; });
    dash.openLastActivityDrill({
      hub: hub,
      bucket: bucket,
      hubs: hubs,
      refs: activeRefs,
    });
  }

  function toCsvValue(v) {
    var s = String(v == null ? "" : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv() {
    if (!model) return;
    var view = visibleModel();
    var bidx = view.bucketIdx;
    var headers = ["Row Labels"].concat(view.buckets).concat(["Grand Total"]);
    var lines = [headers.map(toCsvValue).join(",")];
    for (var r = 0; r < view.hubs.length; r++) {
      var h = view.hubs[r];
      var vals = bidx.map(function (i) { return h.cells[i]; });
      lines.push([h.label].concat(vals, [h.total]).map(toCsvValue).join(","));
    }
    var t = view.totals;
    var totalCells = bidx.map(function (i) { return t.cells[i]; });
    lines.push(["Grand Total"].concat(totalCells, [t.total]).map(toCsvValue).join(","));
    var blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "last-activity" + (filtersActive ? "-filtered" : "") + ".csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function init() {
    var input = document.getElementById("lastActivitySearch");
    if (input) input.addEventListener("input", render);
    var refreshBtn = document.getElementById("lastActivityRefreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", refresh);
    var btn = document.getElementById("lastActivityExportBtn");
    if (btn) btn.addEventListener("click", exportCsv);
    var bodyEl = document.getElementById("lastActivityBody");
    if (bodyEl) bodyEl.addEventListener("click", onCellClick);
    render();
  }

  window.HubLastActivity = { show: refresh, refresh: refresh };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

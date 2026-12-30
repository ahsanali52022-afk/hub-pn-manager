/* Hub PN Manager — Last Activity pivot (live from the "all" sheet database).
 * Mirrors the workbook "last activity" pivot: Count of cn, Row Labels = Column
 * BB main station, Column Labels = Column AI l.a rang (4 Days .. 15 Days Plus
 * + #N/A), status CL excluded. Recomputed from window.hubpnEngine (base +
 * local + published overlay) so local edits/adds/deletes update it live. */
(function () {
  "use strict";

  var model = null;
  var computedAt = null;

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

  function searchTerms() {
    var input = document.getElementById("lastActivitySearch");
    var q = input ? String(input.value || "").trim().toLowerCase() : "";
    return q ? q.split(/\s+/).filter(Boolean) : [];
  }

  function visibleModel() {
    if (!model) return null;
    var terms = searchTerms();
    if (!terms.length) {
      return { hubs: model.hubs, totals: model.totals, search: false, terms: [] };
    }
    var hubs = model.hubs.filter(function (h) {
      var hay = String(h.label || "").toLowerCase();
      for (var i = 0; i < terms.length; i++) {
        if (hay.indexOf(terms[i]) === -1) return false;
      }
      return true;
    });
    var cells = model.buckets.map(function (_, i) {
      var n = 0;
      for (var k = 0; k < hubs.length; k++) n += hubs[k].cells[i];
      return n;
    });
    var total = 0;
    for (var k = 0; k < hubs.length; k++) total += hubs[k].total;
    return { hubs: hubs, totals: { cells: cells, total: total }, search: true, terms: terms };
  }

  function computeModel() {
    var engine = window.hubpnEngine;
    var dash = api();
    if (!engine || !engine.cols || !engine.cols.length ||
        !dash || typeof dash.computeLastActivityPivot !== "function") {
      return null;
    }
    model = dash.computeLastActivityPivot(engine);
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
    var buckets = model.buckets;
    var nCols = 1 + buckets.length + 1;

    if (meta) {
      meta.textContent =
        "Live all sheet · " + fmtInt(model.hubs.length) + " stations · " + fmtInt(model.totals.total) +
        " CNs · status CL excluded · 0–3 days excluded · updated " + clockText(computedAt);
    }
    if (showing) {
      showing.textContent = "Showing " + fmtInt(view.hubs.length) + " of " + fmtInt(model.hubs.length) +
        " stations · " + fmtInt(view.totals.total) + " CNs" +
        (view.search ? ' · search: "' + view.terms.join(" ") + '"' : "");
    }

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
      bodyEl.innerHTML = '<tr><td class="pivot-empty muted" colspan="' + nCols + '">' +
        (view.search ? "Search se koi station match nahi hua." : "No matching rows in the live all sheet.") +
        '</td></tr>';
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
        h.cells.map(function (n, i) {
          return cell(n, hubAttr + ' data-la-bucket="' + i + '"', "");
        }).join("") +
        cell(h.total, hubAttr + ' data-la-bucket=""', "pivot-gt") +
      '</tr>';
    }

    var t = view.totals;
    html += '<tr class="pivot-total-row">' +
      '<th scope="row" class="pivot-left pivot-click" data-la-cell="1" data-la-hub="" data-la-bucket="" ' +
        'title="Click to view all matching rows">Grand Total</th>' +
      t.cells.map(function (n, i) {
        return cell(n, ' data-la-hub="" data-la-bucket="' + i + '"', "");
      }).join("") +
      cell(t.total, ' data-la-hub="" data-la-bucket=""', "pivot-gt") +
    '</tr>';

    bodyEl.innerHTML = html;
  }

  function refresh() {
    computeModel();
    render();
  }

  function onCellClick(e) {
    var el = e.target && e.target.closest ? e.target.closest("[data-la-cell]") : null;
    if (!el) return;
    var dash = api();
    if (!dash || typeof dash.openLastActivityDrill !== "function") return;
    var hub = el.getAttribute("data-la-hub") || "";
    var bRaw = el.getAttribute("data-la-bucket");
    var bucketIndex = bRaw === null || bRaw === "" ? -1 : Number(bRaw);
    if (!isFinite(bucketIndex)) bucketIndex = -1;
    var view = visibleModel();
    var hubs = null;
    if (!hub && view && view.search) hubs = view.hubs.map(function (h) { return h.label; });
    dash.openLastActivityDrill({ hub: hub, bucketIndex: bucketIndex, hubs: hubs });
  }

  function toCsvValue(v) {
    var s = String(v == null ? "" : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv() {
    if (!model) return;
    var view = visibleModel();
    var headers = ["Row Labels"].concat(model.buckets).concat(["Grand Total"]);
    var lines = [headers.map(toCsvValue).join(",")];
    for (var r = 0; r < view.hubs.length; r++) {
      var h = view.hubs[r];
      lines.push([h.label].concat(h.cells, [h.total]).map(toCsvValue).join(","));
    }
    var t = view.totals;
    lines.push(["Grand Total"].concat(t.cells, [t.total]).map(toCsvValue).join(","));
    var blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "last-activity.csv";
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

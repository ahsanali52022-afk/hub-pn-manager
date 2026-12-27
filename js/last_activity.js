(function () {
  "use strict";

  var data = window.HUB_LAST_ACTIVITY || { rows: [], columnNames: [], columns: [], sourceFile: "", sheet: "", generatedAt: "" };
  var rawRows = Array.isArray(data.rows) ? data.rows.slice() : [];
  var filtered = rawRows.slice();

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeRows() {
    // Pivot-like sheet: first row may be a title, second a subheader, third actual headers.
    // Prefer an exact "Row Labels" header row; otherwise fall back to a likely header row.
    var headerIdx = -1;
    for (var i = 0; i < rawRows.length; i++) {
      var r = rawRows[i];
      var a = String(r[0] == null ? "" : r[0]).toLowerCase().trim();
      if (a === "row labels") { headerIdx = i; break; }
    }
    if (headerIdx === -1) {
      for (var j = 0; j < rawRows.length; j++) {
        var r2 = rawRows[j];
        var a2 = String(r2[0] == null ? "" : r2[0]).toLowerCase().trim();
        var b2 = String(r2[1] == null ? "" : r2[1]).toLowerCase().trim();
        if (a2 && b2 && j < 5 && (a2.includes("label") || b2.includes("day"))) { headerIdx = j; break; }
      }
    }
    return { headerIdx: headerIdx };
  }

  function getModel() {
    var info = normalizeRows();
    var title = "";
    var headers = [];
    var body = [];
    if (info.headerIdx === -1) {
      headers = data.columnNames && data.columnNames.length ? data.columnNames : ["Column A", "Column B"];
      body = rawRows.slice();
    } else {
      // title = rows before headerIdx
      for (var t = 0; t < info.headerIdx; t++) {
        var tr = rawRows[t].filter(function (v) { return v != null && String(v).trim() !== ""; }).join(" — ");
        if (tr) title += (title ? " | " : "") + tr;
      }
      headers = rawRows[info.headerIdx].map(function (v, i) { return v == null || v === "" ? ("Column " + (i + 1)) : String(v); });
      body = rawRows.slice(info.headerIdx + 1);
    }
    return { title: title, headers: headers, body: body };
  }

  var model = getModel();
  var filteredBody = model.body.slice();

  function render() {
    var head = document.getElementById("lastActivityHead");
    var bodyEl = document.getElementById("lastActivityBody");
    var showing = document.getElementById("lastActivityShowing");
    var meta = document.getElementById("lastActivityMeta");
    if (!bodyEl) return;

    if (meta) {
      meta.textContent = model.body.length + " row(s) · " + (data.sourceFile || "") + (data.generatedAt ? " · generated " + data.generatedAt : "") + (model.title ? " · " + model.title : "");
    }
    if (showing) showing.textContent = "Showing " + filteredBody.length + " of " + model.body.length;

    if (head) {
      var h = "<tr><th>#</th>";
      for (var i = 0; i < model.headers.length; i++) h += "<th>" + esc(model.headers[i]) + "</th>";
      h += "</tr>";
      head.innerHTML = h;
    }

    if (!filteredBody.length) {
      bodyEl.innerHTML = '<tr><td colspan="' + (model.headers.length + 1) + '" class="muted" style="padding:18px;text-align:center;">No rows.</td></tr>';
      return;
    }

    var html = "";
    for (var r = 0; r < filteredBody.length; r++) {
      var row = filteredBody[r];
      var isTotal = String(row[0] == null ? "" : row[0]).toLowerCase().indexOf("grand total") !== -1;
      html += "<tr" + (isTotal ? ' style="font-weight:700;background:#f8fafc;"' : "") + ">";
      html += "<td>" + (r + 1) + "</td>";
      for (var c = 0; c < model.headers.length; c++) {
        var val = row[c];
        html += "<td>" + esc(val) + "</td>";
      }
      html += "</tr>";
    }
    bodyEl.innerHTML = html;
  }

  function applyFilter() {
    var input = document.getElementById("lastActivitySearch");
    var q = (input ? input.value : "").trim().toLowerCase();
    if (!q) {
      filteredBody = model.body.slice();
      render();
      return;
    }
    var terms = q.split(/\s+/).filter(Boolean);
    filteredBody = model.body.filter(function (row) {
      var hay = row.map(function (v) { return String(v == null ? "" : v).toLowerCase(); }).join(" ");
      for (var i = 0; i < terms.length; i++) {
        if (hay.indexOf(terms[i]) === -1) return false;
      }
      return true;
    });
    render();
  }

  function toCsvValue(v) {
    var s = String(v == null ? "" : v);
    if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv() {
    var lines = [model.headers.map(toCsvValue).join(",")];
    var src = filteredBody;
    for (var i = 0; i < src.length; i++) {
      var row = src[i];
      var out = [];
      for (var c = 0; c < model.headers.length; c++) out.push(toCsvValue(row[c]));
      lines.push(out.join(","));
    }
    var blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "last-activity.csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function init() {
    var input = document.getElementById("lastActivitySearch");
    if (input) input.addEventListener("input", applyFilter);
    var btn = document.getElementById("lastActivityExportBtn");
    if (btn) btn.addEventListener("click", exportCsv);
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

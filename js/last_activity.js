(function () {
  "use strict";

  var data = window.HUB_LAST_ACTIVITY || { rows: [], columnNames: [], columns: [], sourceFile: "", sheet: "", generatedAt: "" };
  var rawRows = Array.isArray(data.rows) ? data.rows.slice() : [];

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeRows() {
    var headerIdx = -1;
    for (var i = 0; i < rawRows.length; i++) {
      var a = String(rawRows[i][0] == null ? "" : rawRows[i][0]).toLowerCase().trim();
      if (a === "row labels") { headerIdx = i; break; }
    }
    if (headerIdx === -1) {
      for (var j = 0; j < rawRows.length; j++) {
        var a2 = String(rawRows[j][0] == null ? "" : rawRows[j][0]).toLowerCase().trim();
        var b2 = String(rawRows[j][1] == null ? "" : rawRows[j][1]).toLowerCase().trim();
        if (a2 && b2 && j < 5 && (a2.includes("label") || b2.includes("day"))) { headerIdx = j; break; }
      }
    }
    return { headerIdx: headerIdx };
  }

  function getModel() {
    var info = normalizeRows();
    var title = "";
    var topHeader = ""; // e.g. Count of cn / Column Labels
    var headers = [];
    var body = [];
    if (info.headerIdx === -1) {
      headers = data.columnNames && data.columnNames.length ? data.columnNames : ["Row Labels", "Value"];
      body = rawRows.slice();
    } else {
      for (var t = 0; t < info.headerIdx; t++) {
        var row = rawRows[t];
        var a = row[0] == null ? "" : String(row[0]).trim();
        var b = row[1] == null ? "" : String(row[1]).trim();
        if (t === 0 && a) title = a;
        else if (a || b) topHeader += (topHeader ? " | " : "") + [a, b].filter(Boolean).join(" — ");
      }
      headers = rawRows[info.headerIdx].map(function (v, i) { return v == null || v === "" ? ("Column " + (i + 1)) : String(v); });
      body = rawRows.slice(info.headerIdx + 1);
    }
    return { title: title, topHeader: topHeader, headers: headers, body: body };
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
      meta.textContent = model.body.length + " row(s) · " + (data.sourceFile || "") + (data.generatedAt ? " · generated " + data.generatedAt : "");
    }
    if (showing) showing.textContent = "Showing " + filteredBody.length + " of " + model.body.length;

    // Excel-like pivot header: title row + column labels row + field headers
    if (head) {
      var h = "";
      if (model.title) {
        h += '<tr><th colspan="' + (model.headers.length + 1) + '" style="text-align:left;background:#f1f5f9;color:#0f172a;font-size:14px;font-weight:700;padding:10px 12px;">' + esc(model.title) + '</th></tr>';
      }
      if (model.topHeader) {
        h += '<tr><th colspan="' + (model.headers.length + 1) + '" style="text-align:left;background:#f8fafc;color:#475569;font-size:12px;font-weight:600;padding:8px 12px;">' + esc(model.topHeader) + '</th></tr>';
      }
      h += "<tr>";
      h += '<th style="width:56px;background:#eef2ff;color:#334155;">#</th>';
      for (var i = 0; i < model.headers.length; i++) {
        var align = i === 0 ? "left" : "right";
        h += '<th style="text-align:' + align + ';background:#eef2ff;color:#334155;font-weight:700;">' + esc(model.headers[i]) + '</th>';
      }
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
      var label = String(row[0] == null ? "" : row[0]);
      var isTotal = label.toLowerCase().indexOf("grand total") !== -1;
      var rowStyle = isTotal ? ' style="font-weight:800;background:#e2e8f0;color:#0f172a;"' : "";
      html += "<tr" + rowStyle + ">";
      html += '<td style="color:#64748b;' + (isTotal ? "font-weight:700;" : "") + '">' + (r + 1) + "</td>";
      for (var c = 0; c < model.headers.length; c++) {
        var val = row[c];
        var align = c === 0 ? "left" : "right";
        var cellStyle = "text-align:" + align + ";" + (c === 0 ? "font-weight:600;" : "font-variant-numeric:tabular-nums;");
        var display = val;
        if (c > 0 && val != null && String(val).trim() !== "" && !isNaN(Number(String(val).replace(/,/g, "")))) {
          var n = Number(String(val).replace(/,/g, ""));
          if (isFinite(n)) display = n.toLocaleString("en-PK");
        }
        html += "<td class=\"la-click\" data-la-r=\"" + r + "\" data-la-c=\"" + c + "\" title=\"Click to view details\" style=\"" + cellStyle + "\">" + esc(display) + "</td>";
      }
      html += "</tr>";
    }
    bodyEl.innerHTML = html;
  }

  function openLastActivityDrill(r, c) {
    var api = window.HubDashboard;
    var row = filteredBody[r];
    if (!api || typeof api.openTableDrill !== "function" || !row) return;
    var headers = model.headers;
    var labels = headers.map(function (h) { return String(h == null ? "" : h); });
    var clickedVal = row[c];
    var clickedLabel = labels[c] || ("Column " + (c + 1));
    var rowLabel = String(row[0] == null ? "" : row[0]);
    var shown = clickedVal;
    if (c > 0 && clickedVal != null && String(clickedVal).trim() !== "" && !isNaN(Number(String(clickedVal).replace(/,/g, "")))) {
      var num = Number(String(clickedVal).replace(/,/g, ""));
      if (isFinite(num)) shown = num.toLocaleString("en-PK");
    }
    var cols = labels.map(function (label, idx) {
      return { label: label, cls: idx === 0 ? "la-col-first" : "num" };
    });
    var rows = filteredBody.map(function (src) {
      var out = [];
      for (var i = 0; i < labels.length; i++) {
        var v = src[i];
        out.push(v == null ? "" : String(v));
      }
      return out;
    });
    var searchEl = document.getElementById("lastActivitySearch");
    var q = searchEl ? String(searchEl.value || "").trim() : "";
    api.openTableDrill({
      title: "Last Activity — " + rowLabel + " · " + clickedLabel,
      modalTitle: "Last Activity — " + rowLabel + " · " + clickedLabel,
      sub: "Sheet last activity · Row: " + rowLabel + " · " + clickedLabel + ": " + shown +
        (q ? " · search filter: \"" + q + "\"" : "") + " · clicked cell highlighted",
      cols: cols,
      rows: rows,
      highlight: { r: r, c: c },
      countLabel: "rows",
      infoNote: q ? "search filter applied · clicked cell highlighted" : "full sheet · clicked cell highlighted",
      csvName: "last-activity-drill.csv",
    });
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
    var bodyEl = document.getElementById("lastActivityBody");
    if (bodyEl) {
      bodyEl.addEventListener("click", function (e) {
        var td = e.target && e.target.closest ? e.target.closest("td[data-la-r][data-la-c]") : null;
        if (!td) return;
        var r = Number(td.getAttribute("data-la-r"));
        var c = Number(td.getAttribute("data-la-c"));
        if (!isFinite(r) || !isFinite(c)) return;
        openLastActivityDrill(r, c);
      });
    }
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

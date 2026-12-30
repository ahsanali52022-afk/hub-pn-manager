/* Hub PN Manager — Leopards ECOM Hub Pending "IP Summary" report (Multan / MUX).
 *
 * Talks to the Laravel backend:
 *   GET  /hub-pn/ip-summary        latest saved import + summary statistics
 *   POST /hub-pn/ip-summary/fetch  queue a fresh export fetch (ECOM login slot)
 *
 * The ECOM export takes a few minutes to generate, so the fetch runs on the
 * queue and this view polls until the import is completed or failed.
 */
(function (global) {
  "use strict";

  const POLL_MS = 4000;
  let loadedOnce = false;
  let polling = null;
  let busy = false;
  let currentImport = null;

  function apiBase() {
    const base = (global.HUBPN && global.HUBPN.apiBase) || "/api";
    return String(base).replace(/\/+$/, "");
  }

  function authHeaders(extra) {
    const headers = Object.assign({ Accept: "application/json" }, extra || {});
    if (global.HUBPN && typeof global.HUBPN.headers === "function") {
      Object.assign(headers, global.HUBPN.headers());
    }
    return headers;
  }

  async function apiFetch(path, opts) {
    const o = opts || {};
    const init = {
      method: o.method || "GET",
      headers: authHeaders(o.body != null ? { "Content-Type": "application/json" } : null),
      cache: "no-store",
    };
    if (o.body != null) init.body = typeof o.body === "string" ? o.body : JSON.stringify(o.body);
    let res;
    try {
      res = await fetch(apiBase() + path, init);
    } catch (err) {
      throw new Error("Server se connect nahi ho saka. Internet / API check karein.");
    }
    let json = null;
    try { json = await res.json(); } catch (e) { json = null; }
    if (res.status === 401 && global.HUBPN && typeof global.HUBPN.onUnauthorized === "function") {
      global.HUBPN.onUnauthorized();
    }
    if (!res.ok) {
      const msg = (json && (json.message || (json.errors && Object.values(json.errors)[0] && Object.values(json.errors)[0][0]))) ||
        ("Request failed (" + res.status + ")");
      const err = new Error(msg);
      err.status = res.status;
      err.payload = json;
      throw err;
    }
    return json;
  }

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }
  function fmtInt(n) { return Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 }); }
  function fmtMoney(n) {
    return Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function fmtDuration(ms) {
    ms = Number(ms || 0);
    if (!ms) return "—";
    const s = Math.round(ms / 1000);
    if (s < 60) return s + "s";
    return Math.floor(s / 60) + "m " + (s % 60) + "s";
  }

  function showMsg(text, kind) {
    const box = $("ipSummaryMsg");
    if (!box) return;
    if (!text) { box.hidden = true; box.textContent = ""; box.className = "ip-msg"; return; }
    box.hidden = false;
    box.className = "ip-msg" + (kind ? " " + kind : "");
    box.textContent = text;
  }

  function stopPolling() {
    if (polling) { clearTimeout(polling); polling = null; }
  }

  function schedulePoll() {
    stopPolling();
    polling = setTimeout(function () {
      polling = null;
      void load(true);
    }, POLL_MS);
  }

  function setBusy(value) {
    busy = value;
    const btn = $("ipSummaryFetchBtn");
    if (btn) {
      btn.disabled = value;
      btn.textContent = value ? "Fetching report…" : "⟳ Get fresh Multan report";
    }
  }

  function statusLabel(status) {
    return {
      queued: "Queued",
      running: "Generating on ECOM…",
      completed: "Saved",
      failed: "Failed",
    }[status] || String(status || "—");
  }

  function statusClass(status) {
    return {
      queued: "is-queued",
      running: "is-running",
      completed: "is-ok",
      failed: "is-err",
    }[status] || "";
  }

  function renderNoReport() {
    const meta = $("ipSummaryMeta");
    if (meta) meta.textContent = "No report saved yet. Add the Leopards ECOM login in Settings, then press “Get fresh Multan report”.";
    const status = $("ipSummaryStatus");
    if (status) status.innerHTML = '<span class="ip-status-badge">No report yet</span><span class="muted">Database me abhi koi IP Summary report save nahi hai.</span>';
    const kpis = $("ipSummaryKpis");
    if (kpis) kpis.innerHTML = "";
    const body = $("ipSummaryStatusBody");
    if (body) body.innerHTML = '<tr><td colspan="3" class="muted" style="text-align:center;padding:18px">No report saved yet.</td></tr>';
    const cities = $("ipSummaryCityBody");
    if (cities) cities.innerHTML = '<tr><td colspan="2" class="muted" style="text-align:center;padding:18px">No report saved yet.</td></tr>';
    setBusy(false);
  }

  function renderReport(report) {
    const imp = report && report.import ? report.import : null;
    const summary = report && report.summary ? report.summary : null;
    currentImport = imp;

    if (!imp) {
      renderNoReport();
      stopPolling();
      return;
    }

    const active = imp.status === "queued" || imp.status === "running";
    setBusy(active);

    const meta = $("ipSummaryMeta");
    if (meta) {
      meta.textContent = [
        "Zone: " + (report.zone_label || "Multan (MUX)"),
        "Year: " + (imp.year || "—"),
        "Status: " + statusLabel(imp.status),
        "Rows saved: " + fmtInt(imp.rows_count),
        "Columns: " + (imp.columns || "—"),
        "File: " + (imp.file_size ? (imp.file_size / 1048576).toFixed(1) + " MB" : "—"),
        "Fetch time: " + fmtDuration(imp.duration_ms),
        "Last update: " + fmtDate(imp.finished_at || imp.started_at || imp.created_at),
      ].join("  ·  ");
    }

    const status = $("ipSummaryStatus");
    if (status) {
      let extra = "";
      if (imp.status === "queued") extra = "Worker ke pick karne ka intezar hai…";
      else if (imp.status === "running") extra = "ECOM portal export generate kar raha hai — is me 2–5 minute lag sakte hain. Page khula rakhein, list khud update ho jayegi.";
      else if (imp.status === "completed") extra = "Fresh report database me save hai.";
      else if (imp.status === "failed") extra = imp.error || "Report fetch failed.";
      status.innerHTML = '<span class="ip-status-badge ' + statusClass(imp.status) + '">' + esc(statusLabel(imp.status)) + "</span>" +
        '<span class="muted">' + esc(extra) + "</span>";
    }

    if (imp.status === "failed") {
      showMsg("Report fetch failed: " + (imp.error || "Unknown error"), "err");
    } else if (imp.status === "completed") {
      showMsg("");
    }

    const kpis = $("ipSummaryKpis");
    if (summary) {
      const byStatus = summary.by_final_status || [];
      const hubPending = byStatus.find(function (row) { return row.final_status === "Hub Pending"; });
      const deliveredUnpaid = byStatus.find(function (row) { return row.final_status === "Delivered But Payment Not Rec"; });
      if (kpis) {
        kpis.innerHTML = [
          ["Total rows", fmtInt(summary.total_rows), "saved in database"],
          ["Unique CNs", fmtInt(summary.distinct_cn), "distinct CN_ID"],
          ["Hub Pending", fmtInt(hubPending ? hubPending.count : 0), "Final_Status = Hub Pending"],
          ["Delivered – payment not rec.", fmtInt(deliveredUnpaid ? deliveredUnpaid.count : 0), "Final_Status = Delivered But Payment Not Rec"],
          ["Total COD", "Rs " + fmtMoney(summary.cod_total), "sum of COD_Amount"],
        ].map(function (card) {
          return '<div class="ip-kpi"><span class="ip-kpi-label">' + esc(card[0]) + '</span><strong class="ip-kpi-value">' + esc(card[1]) + '</strong><span class="ip-kpi-sub">' + esc(card[2]) + "</span></div>";
        }).join("");
      }

      const statusBody = $("ipSummaryStatusBody");
      if (statusBody) {
        statusBody.innerHTML = byStatus.length
          ? byStatus.map(function (row) {
              return "<tr><td>" + esc(row.final_status || "(empty)") + '</td><td class="num">' + fmtInt(row.count) + '</td><td class="num">' + fmtMoney(row.cod_total) + "</td></tr>";
            }).join("")
          : '<tr><td colspan="3" class="muted" style="text-align:center;padding:18px">No rows.</td></tr>';
      }

      const cityBody = $("ipSummaryCityBody");
      if (cityBody) {
        cityBody.innerHTML = (summary.top_cities || []).length
          ? summary.top_cities.map(function (row) {
              return "<tr><td>" + esc(row.city || "(empty)") + '</td><td class="num">' + fmtInt(row.count) + "</td></tr>";
            }).join("")
          : '<tr><td colspan="2" class="muted" style="text-align:center;padding:18px">No rows.</td></tr>';
      }
    } else {
      if (kpis) kpis.innerHTML = "";
      const statusBody = $("ipSummaryStatusBody");
      if (statusBody) {
        statusBody.innerHTML = active
          ? '<tr><td colspan="3" class="muted" style="text-align:center;padding:18px">Report is being generated…</td></tr>'
          : '<tr><td colspan="3" class="muted" style="text-align:center;padding:18px">No summary available.</td></tr>';
      }
      const cityBody = $("ipSummaryCityBody");
      if (cityBody) {
        cityBody.innerHTML = active
          ? '<tr><td colspan="2" class="muted" style="text-align:center;padding:18px">Report is being generated…</td></tr>'
          : '<tr><td colspan="2" class="muted" style="text-align:center;padding:18px">No summary available.</td></tr>';
      }
    }

    if (active) {
      if (!polling) schedulePoll();
    } else {
      stopPolling();
    }
  }

  async function load(silent) {
    loadedOnce = true;
    if (!silent) showMsg("");
    try {
      const report = await apiFetch("/hub-pn/ip-summary");
      renderReport(report);
    } catch (err) {
      if (!silent) showMsg(err && err.message ? err.message : String(err), "err");
      stopPolling();
    }
  }

  async function fetchFresh() {
    if (busy) return;
    setBusy(true);
    showMsg("");
    try {
      const res = await apiFetch("/hub-pn/ip-summary/fetch", { method: "POST" });
      showMsg(res && res.message ? res.message : "Fresh report fetch started.", "info");
      if (res && res.import) {
        renderReport({ import: res.import, summary: null, zone_label: "Multan (MUX)" });
      } else {
        await load(true);
      }
    } catch (err) {
      setBusy(false);
      showMsg(err && err.message ? err.message : String(err), "err");
    }
  }

  function show() {
    if (!loadedOnce) void load(false);
  }

  function init() {
    const btn = $("ipSummaryFetchBtn");
    if (btn) btn.addEventListener("click", function () { void fetchFresh(); });
    const refresh = $("ipSummaryRefreshBtn");
    if (refresh) refresh.addEventListener("click", function () { void load(false); });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  global.HubIpSummary = { show, load, fetchFresh };
})(window);

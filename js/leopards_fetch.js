/* Hub PN Manager — Leopards Bulk Reports fetch (Column C · cn,).
 * Sends Column C values to https://leopardsweb.com/leop/CMS/CodReports in
 * chunks (default 40,000) using the two captured Current Status (type=5)
 * request templates:
 *   Type 4 (MIS off): type=5, slidervalue=false
 *   Type 5 (MIS on):  type=5, slidervalue=true + slidervalue=false
 * with cnsStr, type, from, to, city, file, city2 fields.
 *
 * Because leopardsweb.com does not send CORS headers and its login session
 * cookie lives on that origin, the modal also generates a standalone
 * same-origin runner script that can be pasted into the logged-in Leopards ERP
 * tab's DevTools console to send the exact same requests and download the
 * responses. */
(function () {
  "use strict";

  var API_URL = "https://leopardsweb.com/leop/CMS/CodReports";
  var PORTAL_LOGIN_URL = "https://leopardsweb.com/leop/";
  var INDEX_URL = "https://leopardsweb.com/leop/CMS/CodReports/Index";
  var LOGIN_STORAGE_KEY = "hubpn_leopards_login_v1";
  var MAX_CHUNK = 40000;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var state = {
    values: [],
    valuesScope: "",
    chunks: [],
    counts: [],
    opts: null,
    results: [],
    running: false,
    aborted: false,
    abort: null,
    downloads: [],
    tab: "fetch",
  };

  function $(id) { return document.getElementById(id); }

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

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  function pad2(n) { return String(n).padStart(2, "0"); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function todayYmd() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function fmtLeopardsDate(ymd) {
    var s = String(ymd || "").trim();
    if (!s) return "";
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return s;
    var mi = Number(m[2]) - 1;
    if (mi < 0 || mi > 11) return s;
    return pad2(Number(m[3])) + "-" + MONTHS[mi] + "-" + m[1];
  }

  function isLeopardsOrigin() {
    return /(^|\.)leopardsweb\.com$/i.test(location.hostname || "");
  }

  function looksLikeEmail(s) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim());
  }

  function serverMessage(html) {
    var s = String(html || "");
    var m = /class="alert[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(s);
    if (m) {
      var v = m[1].split(/<button/i)[0].replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
      if (v) return v;
    }
    if (/No Record Found/i.test(s)) return "No Record Found";
    var t = /<title>([\s\S]*?)<\/title>/i.exec(s);
    return t ? t[1].replace(/\s+/g, " ").trim() : "HTML response";
  }

  function colCIndex() {
    var eng = window.hubpnEngine;
    if (!eng || !eng.cols || !eng.cols.length) return -1;
    for (var i = 0; i < eng.cols.length; i++) {
      if (eng.cols[i].x === "C") return i;
    }
    return eng.cols.length > 2 ? 2 : -1;
  }

  function collectValues(scope) {
    var eng = window.hubpnEngine;
    var c = colCIndex();
    if (!eng || c < 0) return [];
    var refs = [];
    if (scope === "filtered") {
      if (window.HubApp && typeof window.HubApp.getFilteredRefs === "function") {
        refs = window.HubApp.getFilteredRefs();
      }
    } else {
      var deleted = eng.deleted || new Set();
      var pubDeleted = eng.pubDeleted || new Set();
      for (var b = 0; b < eng.nBase; b++) {
        if (deleted.has(b) || pubDeleted.has(b)) continue;
        refs.push(b);
      }
      var local = eng.local || [];
      for (var li = 0; li < local.length; li++) refs.push(eng.nBase + li);
    }
    var out = [];
    for (var k = 0; k < refs.length; k++) {
      var v = eng.getValue(refs[k], c);
      v = v == null ? "" : String(v).trim();
      if (v) out.push(v);
    }
    return out;
  }

  function getValues(scope) {
    if (state.valuesScope === scope) return state.values;
    state.values = collectValues(scope);
    state.valuesScope = scope;
    return state.values;
  }

  function invalidateValues() {
    state.valuesScope = "";
    state.values = [];
  }

  function readOptions() {
    var chunkSize = Math.floor(Number($("leopardsChunkSize").value) || 0);
    if (!chunkSize || chunkSize < 1) chunkSize = MAX_CHUNK;
    if (chunkSize > MAX_CHUNK) chunkSize = MAX_CHUNK;
    var types = [];
    if ($("leopardsType4") && $("leopardsType4").checked) {
      types.push({ type: "5", slidervalues: ["false"], label: "Type 4 (MIS off)", fileTag: "4" });
    }
    if ($("leopardsType5") && $("leopardsType5").checked) {
      types.push({ type: "5", slidervalues: ["true", "false"], label: "Type 5 (MIS on)", fileTag: "5" });
    }
    return {
      scope: $("leopardsScope") && $("leopardsScope").value === "filtered" ? "filtered" : "all",
      chunkSize: chunkSize,
      from: fmtLeopardsDate($("leopardsFrom") ? $("leopardsFrom").value : ""),
      to: fmtLeopardsDate($("leopardsTo") ? $("leopardsTo").value : ""),
      types: types,
      autoDownload: !!($("leopardsAutoDownload") && $("leopardsAutoDownload").checked),
    };
  }

  function updateSummary() {
    var opts = readOptions();
    var values = getValues(opts.scope);
    var chunkCount = values.length ? Math.ceil(values.length / opts.chunkSize) : 0;
    var reqCount = chunkCount * opts.types.length;
    var typeParts = opts.types.map(function (t) { return t.label + " × " + fmtInt(chunkCount); });
    var summary = $("leopardsSummary");
    if (summary) {
      summary.innerHTML =
        '<span class="pub-chip">Column C values: ' + esc(fmtInt(values.length)) + '</span>' +
        '<span class="pub-chip">Chunk size: ' + esc(fmtInt(opts.chunkSize)) + '</span>' +
        '<span class="pub-chip">Chunks: ' + esc(fmtInt(chunkCount)) + '</span>' +
        '<span class="pub-chip">Requests: ' + esc(fmtInt(reqCount)) +
          (typeParts.length ? ' (' + esc(typeParts.join(" + ")) + ')' : '') + '</span>' +
        '<span class="pub-chip">Date: ' + esc(opts.from || "(blank)") + ' → ' + esc(opts.to || "(blank)") + '</span>' +
        '<span class="muted">Scope: ' + (opts.scope === "filtered" ? "current filtered table rows" : "all live rows") +
          ' · Endpoint: <code>POST ' + esc(API_URL) + '</code></span>';
    }
    var loginSummary = $("leopardsLoginSummary");
    if (loginSummary) {
      loginSummary.innerHTML =
        '<span class="pub-chip">Column C values: ' + esc(fmtInt(values.length)) + '</span>' +
        '<span class="pub-chip">Chunk size: ' + esc(fmtInt(opts.chunkSize)) + '</span>' +
        '<span class="pub-chip">Chunks: ' + esc(fmtInt(chunkCount)) + '</span>' +
        '<span class="pub-chip">Requests: ' + esc(fmtInt(reqCount)) +
          (typeParts.length ? ' (' + esc(typeParts.join(" + ")) + ')' : '') + '</span>' +
        '<span class="pub-chip">Date: ' + esc(opts.from || "(blank)") + ' → ' + esc(opts.to || "(blank)") + '</span>' +
        '<span class="muted">Auto-Login Runner inhi fetch options ko use karega · Portal: <code>POST ' + esc(PORTAL_LOGIN_URL) + '</code></span>';
    }
    var foot = $("leopardsFootNote");
    if (foot) {
      foot.textContent = reqCount
        ? fmtInt(reqCount) + " request(s) · " + fmtInt(values.length) + " Column C values · chunk " + fmtInt(opts.chunkSize)
        : "Column C values ya request type select karein.";
    }
    refreshButtons(values.length, opts.types.length);
  }

  function refreshButtons(valueCount, typeCount) {
    var go = $("leopardsGoBtn");
    var runner = $("leopardsRunnerBtn");
    var autoRunner = $("leopardsAutoRunnerBtn");
    var oneClick = $("leopardsOneClickBtn");
    var stop = $("leopardsStopBtn");
    if (state.running) {
      if (go) go.disabled = true;
      if (runner) runner.disabled = true;
      if (autoRunner) autoRunner.disabled = true;
      if (oneClick) oneClick.disabled = true;
      if (stop) stop.hidden = false;
      return;
    }
    if (go) go.disabled = !(valueCount > 0 && typeCount > 0);
    if (runner) runner.disabled = !(valueCount > 0 && typeCount > 0);
    if (autoRunner) autoRunner.disabled = !(valueCount > 0 && typeCount > 0);
    if (oneClick) oneClick.disabled = !(valueCount > 0 && typeCount > 0);
    if (stop) stop.hidden = true;
  }

  function setInputsDisabled(disabled) {
    ["leopardsScope", "leopardsChunkSize", "leopardsFrom", "leopardsTo", "leopardsType4", "leopardsType5", "leopardsAutoDownload"].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = disabled;
    });
  }

  function setMsg(text, cls) {
    var el = $("leopardsMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }

  function setLoginMsg(text, cls) {
    var el = $("leopardsLoginMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }

  function switchTab(tab) {
    var login = tab === "login";
    state.tab = login ? "login" : "fetch";
    var tabs = document.querySelectorAll("[data-leopards-tab]");
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute("data-leopards-tab") === state.tab;
      tabs[i].classList.toggle("active", active);
      tabs[i].setAttribute("aria-selected", active ? "true" : "false");
    }
    var fp = $("leopardsPanelFetch");
    var lp = $("leopardsPanelLogin");
    if (fp) fp.hidden = login;
    if (lp) lp.hidden = !login;
    if (login) updateSummary();
  }

  function loadStoredLogin() {
    try {
      var raw = localStorage.getItem(LOGIN_STORAGE_KEY);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (obj && typeof obj.email === "string") {
        return { email: obj.email, password: typeof obj.password === "string" ? obj.password : "" };
      }
    } catch (e) {}
    return null;
  }

  function saveStoredLogin() {
    var rem = $("leopardsLoginRemember");
    try {
      if (rem && rem.checked) {
        localStorage.setItem(LOGIN_STORAGE_KEY, JSON.stringify({
          email: $("leopardsLoginEmail") ? $("leopardsLoginEmail").value.trim() : "",
          password: $("leopardsLoginPassword") ? $("leopardsLoginPassword").value : "",
        }));
      } else {
        localStorage.removeItem(LOGIN_STORAGE_KEY);
      }
    } catch (e) {}
  }

  function readCredentials() {
    return {
      email: $("leopardsLoginEmail") ? $("leopardsLoginEmail").value.trim() : "",
      password: $("leopardsLoginPassword") ? $("leopardsLoginPassword").value : "",
    };
  }

  function updateProgress(done, total) {
    var bar = $("leopardsProgressBar");
    var txt = $("leopardsProgressText");
    var pct = total ? Math.round((done / total) * 100) : 0;
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    if (txt) txt.textContent = fmtInt(done) + " / " + fmtInt(total) + " requests complete";
  }

  function buildChunkStrings(values, chunkSize) {
    var chunks = [];
    var counts = [];
    for (var i = 0; i < values.length; i += chunkSize) {
      var part = values.slice(i, i + chunkSize);
      counts.push(part.length);
      chunks.push(part.join("\r\n") + "\r\n");
    }
    return { chunks: chunks, counts: counts };
  }

  function buildRequests(chunks, counts, opts) {
    var reqs = [];
    for (var ci = 0; ci < chunks.length; ci++) {
      for (var ti = 0; ti < opts.types.length; ti++) {
        var t = opts.types[ti];
        reqs.push({
          seq: reqs.length + 1,
          chunkIndex: ci,
          chunkNo: ci + 1,
          chunkCount: chunks.length,
          count: counts[ci],
          type: t.type,
          fileTag: t.fileTag || t.type,
          typeLabel: t.label,
          slidervalues: t.slidervalues.slice(),
          cnsStr: chunks[ci],
          from: opts.from,
          to: opts.to,
        });
      }
    }
    return reqs;
  }

  function buildFormData(req) {
    var fd = new FormData();
    fd.append("cnsStr", req.cnsStr);
    for (var i = 0; i < req.slidervalues.length; i++) fd.append("slidervalue", req.slidervalues[i]);
    fd.append("type", req.type);
    fd.append("from", req.from);
    fd.append("to", req.to);
    fd.append("city", "");
    fd.append("file", new Blob([], { type: "application/octet-stream" }), "");
    fd.append("city2", "");
    return fd;
  }

  function extFor(ct) {
    var s = String(ct || "").toLowerCase();
    if (s.indexOf("spreadsheetml") >= 0) return "xlsx";
    if (s.indexOf("ms-excel") >= 0) return "xls";
    if (s.indexOf("text/csv") >= 0) return "csv";
    if (s.indexOf("application/pdf") >= 0) return "pdf";
    if (s.indexOf("application/json") >= 0) return "json";
    if (s.indexOf("application/zip") >= 0) return "zip";
    if (s.indexOf("text/plain") >= 0) return "txt";
    if (s.indexOf("xml") >= 0) return "xml";
    if (s.indexOf("text/html") >= 0) return "html";
    return "bin";
  }

  function filenameFromDisposition(cd) {
    if (!cd) return "";
    var m = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(cd);
    if (m) {
      var raw = m[1].trim().replace(/^"|"$/g, "");
      try { return decodeURIComponent(raw); } catch (e) { return raw; }
    }
    m = /filename\s*=\s*"?([^";]+)"?/i.exec(cd);
    return m ? m[1].trim() : "";
  }

  function safeName(s) {
    return String(s || "").replace(/[\\\/:*?"<>|\r\n]+/g, "_").slice(0, 160);
  }

  function responseFilename(req, cd, ct) {
    var tag = req.fileTag || req.type;
    var server = safeName(filenameFromDisposition(cd));
    if (server) return "t" + tag + "-c" + pad2(req.chunkNo) + "-" + server;
    var fromPart = String(req.from || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return "leopards-t" + tag + "-chunk-" + pad2(req.chunkNo) + "-of-" + pad2(req.chunkCount) +
      (fromPart ? "-" + fromPart : "") + "." + extFor(ct);
  }

  function trigDownloadUrl(url, name) {
    var a = document.createElement("a");
    a.href = url;
    a.download = name || "download";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function cleanupDownloads() {
    for (var i = 0; i < state.downloads.length; i++) {
      try { URL.revokeObjectURL(state.downloads[i]); } catch (e) {}
    }
    state.downloads = [];
    if (state.results) {
      for (var r = 0; r < state.results.length; r++) {
        state.results[r].blobUrl = "";
        state.results[r].blob = null;
      }
    }
  }

  function isLoginResponse(res, preview) {
    if (res && res.redirected && !/CodReports/i.test(res.url || "")) return true;
    var p = String(preview || "");
    if (/Sign\s*In/i.test(p) && /<form/i.test(p) && !/\bCN\b|Consignment|CodReports/i.test(p)) return true;
    return false;
  }

  function statusLabel(r) {
    if (r.status === "pending") return "Pending";
    if (r.status === "sending") return "Sending…";
    if (r.status === "ok") return "OK" + (r.downloaded ? " ✓" : "");
    if (r.status === "error") return "Failed";
    if (r.status === "warn") return "Warning";
    if (r.status === "skipped") return "Skipped";
    if (r.status === "stopped") return "Stopped";
    return r.status;
  }

  function statusClass(r) {
    if (r.status === "ok") return "lf-ok";
    if (r.status === "error") return "lf-err";
    if (r.status === "warn" || r.status === "stopped") return "lf-warn";
    if (r.status === "sending") return "lf-sending";
    return "lf-pending";
  }

  function renderResults() {
    var table = $("leopardsResults");
    if (!table) return;
    if (!state.results.length) {
      table.innerHTML = "";
      return;
    }
    var html = "<thead><tr>" +
      "<th>#</th><th>Request</th><th>CNs</th><th>Status</th><th>HTTP</th><th>Size</th><th>Result</th>" +
      "</tr></thead><tbody>";
    for (var i = 0; i < state.results.length; i++) {
      var r = state.results[i];
      var req = r.req;
      var detail = "";
      if (r.blobUrl) {
        detail = '<a class="lf-dl" href="' + esc(r.blobUrl) + '" download="' + esc(r.fileName) + '">' +
          esc(r.fileName) + '</a>' + (r.downloaded ? ' <span class="muted">(downloaded)</span>' : '');
      } else if (r.detail) {
        detail = esc(r.detail);
      } else if (r.status === "pending") {
        detail = '<span class="muted">Waiting…</span>';
      } else if (r.status === "sending") {
        detail = '<span class="muted">Request ja rahi hai…</span>';
      }
      html += '<tr' + (r.status === "sending" ? ' class="lf-row-active"' : '') + '>' +
        '<td>' + req.seq + '</td>' +
        '<td>' + esc(req.typeLabel + " · Chunk " + req.chunkNo + "/" + req.chunkCount) + '</td>' +
        '<td>' + esc(fmtInt(req.count)) + '</td>' +
        '<td class="' + statusClass(r) + '">' + esc(statusLabel(r)) + '</td>' +
        '<td>' + (r.http != null ? esc(r.http) : "—") + '</td>' +
        '<td>' + (r.size != null ? esc(fmtBytes(r.size)) : "—") + '</td>' +
        '<td class="lf-detail">' + detail + '</td>' +
        '</tr>';
    }
    table.innerHTML = html + "</tbody>";
  }

  function corsHint() {
    return "Leopards server CORS allow nahi karta / login session nahi mila. Isi modal se 'Download Leopards Runner (.js)' lein aur Leopards ERP tab (logged in) ke DevTools Console me chalayein — wahi requests same-origin cookies ke sath jayengi.";
  }

  async function runRequests() {
    if (state.running) return;
    if (!isLeopardsOrigin()) {
      setMsg("Direct Send Requests GitHub Pages par CORS ki wajah se block hai (portal me login hone ke bawajood 'Failed to fetch' aata hai). Neeche 'Download Runner (.js)' lein aur Leopards portal tab me F12 → Sources → Snippets me chalayein.", "err");
      return;
    }
    var opts = readOptions();
    if (!opts.types.length) {
      setMsg("Kam az kam ek request type (Type 4 ya Type 5) select karein.", "err");
      return;
    }
    invalidateValues();
    var values = getValues(opts.scope);
    if (!values.length) {
      setMsg(opts.scope === "filtered"
        ? "Current filtered table rows me Column C ki koi value nahi mili."
        : "Column C me koi value nahi mili.", "err");
      return;
    }
    var built = buildChunkStrings(values, opts.chunkSize);
    state.chunks = built.chunks;
    state.counts = built.counts;
    state.opts = opts;
    var reqs = buildRequests(built.chunks, built.counts, opts);
    state.results = reqs.map(function (req) {
      return {
        req: req,
        status: "pending",
        http: null,
        size: null,
        contentType: "",
        detail: "",
        fileName: "",
        blobUrl: "",
        blob: null,
        preview: "",
        downloaded: false,
      };
    });

    cleanupDownloads();
    state.running = true;
    state.aborted = false;
    state.abort = new AbortController();
    setInputsDisabled(true);
    refreshButtons(values.length, opts.types.length);
    setMsg("", "");
    var wrap = $("leopardsProgressWrap");
    if (wrap) wrap.hidden = false;
    renderResults();
    updateProgress(0, state.results.length);

    var errorNote = "";
    var errorCls = "err";
    var total = state.results.length;
    var completed = 0;
    try {
      for (var i = 0; i < state.results.length; i++) {
        if (state.aborted) break;
        var r = state.results[i];
        r.status = "sending";
        renderResults();
        updateProgress(completed, total);
        try {
          var res = await fetch(API_URL, {
            method: "POST",
            mode: "cors",
            credentials: "include",
            body: buildFormData(r.req),
            signal: state.abort.signal,
          });
          r.http = res.status;
          var ct = res.headers.get("content-type") || "";
          var cd = res.headers.get("content-disposition") || "";
          var blob = await res.blob();
          r.size = blob.size;
          r.contentType = ct;
          var preview = "";
          if (/text\/html/i.test(ct)) {
            try { preview = await blob.text(); } catch (e) { preview = ""; }
          } else if (/text\/plain|json|xml/i.test(ct)) {
            try { preview = await blob.slice(0, 1500).text(); } catch (e) { preview = ""; }
          }
          r.preview = preview;
          var loginRedirect = isLoginResponse(res, preview);
          if (!res.ok) {
            r.status = "error";
            r.detail = "HTTP " + res.status + (preview ? " — " + preview.replace(/\s+/g, " ").slice(0, 160) : "");
          } else if (loginRedirect) {
            r.status = "warn";
            r.detail = "Login page mila — Leopards ERP me sign in karein.";
            errorNote = "Leopards login page mila — pehle https://leopardsweb.com/leop/ par sign in karein, phir dobara try karein ya Runner script use karein.";
            errorCls = "warn";
            for (var j = i + 1; j < state.results.length; j++) {
              state.results[j].status = "skipped";
              state.results[j].detail = "Login page redirect — baqi requests skip.";
            }
            break;
          } else if (/text\/html/i.test(ct)) {
            r.status = "warn";
            r.detail = "Leopards: " + (serverMessage(preview) || "HTML response (file nahi)");
          } else {
            r.fileName = responseFilename(r.req, cd, ct);
            r.blob = blob;
            r.blobUrl = URL.createObjectURL(blob);
            state.downloads.push(r.blobUrl);
            r.status = "ok";
            if (opts.autoDownload) {
              trigDownloadUrl(r.blobUrl, r.fileName);
              r.downloaded = true;
            }
          }
        } catch (err) {
          if (state.aborted || (err && err.name === "AbortError")) {
            r.status = "stopped";
            r.detail = "Stop kiya gaya.";
            for (var s = i + 1; s < state.results.length; s++) {
              state.results[s].status = "stopped";
              state.results[s].detail = "Stopped.";
            }
            break;
          }
          var msgText = err && err.message ? err.message : String(err);
          r.status = "error";
          r.detail = msgText;
          errorNote = "Request fail: " + msgText + " — " + corsHint();
          errorCls = "err";
          for (var m = i + 1; m < state.results.length; m++) {
            state.results[m].status = "skipped";
            state.results[m].detail = "Pehli request fail hone ki wajah se skip.";
          }
          break;
        }
        completed = i + 1;
        renderResults();
        updateProgress(completed, total);
        if (state.aborted) break;
        if (i < state.results.length - 1) await sleep(350);
      }
    } finally {
      state.running = false;
      state.abort = null;
      setInputsDisabled(false);
      renderResults();
      updateProgress(total - state.results.filter(function (x) { return x.status === "pending" || x.status === "sending"; }).length, total);
      var okCount = state.results.filter(function (x) { return x.status === "ok"; }).length;
      var issueCount = state.results.filter(function (x) { return x.status === "error" || x.status === "warn"; }).length;
      if (state.aborted) {
        setMsg("Stopped — " + fmtInt(okCount) + " / " + fmtInt(total) + " requests complete.", "warn");
      } else if (errorNote) {
        setMsg(errorNote, errorCls);
      } else if (issueCount) {
        setMsg(fmtInt(okCount) + " / " + fmtInt(total) + " requests OK · " + fmtInt(issueCount) + " issue(s) — details table me dekhein.", "warn");
      } else {
        setMsg("All " + fmtInt(total) + " requests complete ✓" +
          (opts.autoDownload ? " — responses download ho gaye." : " — har row ke file link se download karein."), "ok");
      }
      refreshButtons(values.length, opts.types.length);
      var modal = $("leopardsModal");
      if (modal && modal.hidden) cleanupDownloads();
    }
  }

  function stopRun() {
    if (!state.running) return;
    state.aborted = true;
    if (state.abort) {
      try { state.abort.abort(); } catch (e) {}
    }
  }

  /* ============================================================
   * Same-origin runner script for the logged-in Leopards ERP tab
   * ============================================================ */
  function bytesToB64(u8) {
    var parts = [];
    var CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH)));
    }
    return btoa(parts.join(""));
  }

  async function gzipBase64(text) {
    if (typeof CompressionStream === "undefined") return null;
    try {
      var stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
      var buf = await new Response(stream).arrayBuffer();
      return bytesToB64(new Uint8Array(buf));
    } catch (e) {
      return null;
    }
  }

  function buildRunnerScript(payloadJson, compressedB64, creds) {
    var meta = JSON.parse(payloadJson);
    var metaNoChunks = {
      counts: meta.counts,
      from: meta.from,
      to: meta.to,
      types: meta.types.map(function (t) { return { type: t.type, slidervalues: t.slidervalues, label: t.label, fileTag: t.fileTag || t.type }; }),
    };
    function jsLiteral(value) {
      return JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");
    }
    var metaLiteral = jsLiteral(metaNoChunks);
    var hasCreds = !!(creds && creds.email && creds.password);
    var credsLiteral = hasCreds ? jsLiteral({ email: creds.email, password: creds.password }) : "null";
    var dataDecl;
    if (compressedB64) {
      dataDecl = "  var COMPRESSED = " + JSON.stringify(compressedB64) + ";\n" +
        "  var PLAIN = null;\n" +
        "  var META = " + metaLiteral + ";\n" +
        "  var CREDS = " + credsLiteral + ";\n";
    } else {
      dataDecl = "  var COMPRESSED = \"\";\n" +
        "  var PLAIN = " + jsLiteral(meta.chunks) + ";\n" +
        "  var META = " + metaLiteral + ";\n" +
        "  var CREDS = " + credsLiteral + ";\n";
    }
    return [
      "/* Leopards Bulk Runner — Hub PN Manager generated script.",
      " * 1) https://leopardsweb.com/leop/ par ye tab kholein (pehle se login hona zaroori nahi).",
      " * 2) DevTools (F12) -> Sources -> Snippets -> + New snippet me is file ka poora content paste karke Ctrl+Enter dabayein (Console me paste karna ho to Chrome 'allow pasting' maang sakta hai).",
      hasCreds
        ? " * 3) Script me Email/Password embedded hain — pehle auto-login karegi, phir requests bhejegi."
        : " * 3) Agar login nahi hain to script apne panel me Email/Password poochhegi, phir requests bhejegi.",
      " * 4) Script same-origin session ke sath requests bhej kar responses download karegi.",
      " */",
      "(function () {",
      "  \"use strict\";",
      "  var API = \"https://leopardsweb.com/leop/CMS/CodReports\";",
      "  var LOGIN_URL = \"https://leopardsweb.com/leop/\";",
      "  var INDEX_URL = \"https://leopardsweb.com/leop/CMS/CodReports/Index\";",
      "  var TICKETS_URL = \"https://leopardsweb.com/leop/CMS/EscalatedTickets/Mine\";",
      dataDecl,
      "  function pad2(n) { return String(n).padStart(2, \"0\"); }",
      "  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }",
      "  function extFor(ct) {",
      "    var s = String(ct || \"\").toLowerCase();",
      "    if (s.indexOf(\"spreadsheetml\") >= 0) return \"xlsx\";",
      "    if (s.indexOf(\"ms-excel\") >= 0) return \"xls\";",
      "    if (s.indexOf(\"text/csv\") >= 0) return \"csv\";",
      "    if (s.indexOf(\"application/pdf\") >= 0) return \"pdf\";",
      "    if (s.indexOf(\"application/json\") >= 0) return \"json\";",
      "    if (s.indexOf(\"application/zip\") >= 0) return \"zip\";",
      "    if (s.indexOf(\"text/plain\") >= 0) return \"txt\";",
      "    if (s.indexOf(\"xml\") >= 0) return \"xml\";",
      "    if (s.indexOf(\"text/html\") >= 0) return \"html\";",
      "    return \"bin\";",
      "  }",
      "  function filenameFromDisposition(cd) {",
      "    if (!cd) return \"\";",
      "    var m = /filename\\*\\s*=\\s*(?:UTF-8'')?([^;]+)/i.exec(cd);",
      "    if (m) {",
      "      var raw = m[1].trim().replace(/^\"|\"$/g, \"\");",
      "      try { return decodeURIComponent(raw); } catch (e) { return raw; }",
      "    }",
      "    m = /filename\\s*=\\s*\"?([^\";]+)\"?/i.exec(cd);",
      "    return m ? m[1].trim() : \"\";",
      "  }",
      "  function safeName(s) { return String(s || \"\").replace(/[\\\\\\/:*?\"<>|\\r\\n]+/g, \"_\").slice(0, 160); }",
      "  function trigDownload(blob, name) {",
      "    var url = URL.createObjectURL(blob);",
      "    var a = document.createElement(\"a\");",
      "    a.href = url; a.download = name || \"download\"; a.rel = \"noopener\";",
      "    document.body.appendChild(a); a.click(); a.remove();",
      "    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);",
      "  }",
      "  async function loadChunks() {",
      "    if (PLAIN) return PLAIN;",
      "    var bin = atob(COMPRESSED);",
      "    var bytes = new Uint8Array(bin.length);",
      "    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);",
      "    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(\"gzip\"));",
      "    var data = JSON.parse(await new Response(stream).text());",
      "    return Array.isArray(data) ? data : data.chunks;",
      "  }",
      "  function loginPageHtml(html) {",
      "    var s = String(html || \"\");",
      "    return /id=\"myForm\"/i.test(s) && /name=\"Password\"/i.test(s);",
      "  }",
      "  async function checkLoggedIn() {",
      "    try {",
      "      var res = await fetch(INDEX_URL, { credentials: \"include\" });",
      "      if (!res.ok) return false;",
      "      var html = await res.text();",
      "      if (loginPageHtml(html)) return false;",
      "      var t = await fetch(TICKETS_URL + \"?_=\" + Date.now(), {",
      "        credentials: \"include\",",
      "        headers: { \"Accept\": \"application/json, text/javascript, */*; q=0.01\", \"X-Requested-With\": \"XMLHttpRequest\" }",
      "      });",
      "      if (t.redirected && !/EscalatedTickets/i.test(t.url || \"\")) return false;",
      "      var tt = await t.text();",
      "      if (loginPageHtml(tt)) return false;",
      "      return true;",
      "    } catch (e) { return false; }",
      "  }",
      "  function extractLoginError(html) {",
      "    var s = String(html || \"\");",
      "    var m = /class=\"error-box-msg\"[^>]*>([\\s\\S]*?)<\\//i.exec(s) || /id=\"message\"[^>]*>([\\s\\S]*?)<\\//i.exec(s);",
      "    if (!m) return \"\";",
      "    return m[1].replace(/<[^>]+>/g, \"\").replace(/&amp;/g, \"&\").replace(/\\s+/g, \" \").trim();",
      "  }",
      "  function serverMessage(html) {",
      "    var s = String(html || \"\");",
      "    var m = /class=\"alert[^\"]*\"[^>]*>([\\s\\S]*?)<\\/div>/i.exec(s);",
      "    if (m) {",
      "      var v = m[1].split(/<button/i)[0].replace(/<[^>]+>/g, \" \").replace(/&amp;/g, \"&\").replace(/\\s+/g, \" \").trim();",
      "      if (v) return v;",
      "    }",
      "    if (/No Record Found/i.test(s)) return \"No Record Found\";",
      "    var t = /<title>([\\s\\S]*?)<\\/title>/i.exec(s);",
      "    return t ? t[1].replace(/\\s+/g, \" \").trim() : \"HTML response\";",
      "  }",
      "  async function portalLogin(email, password) {",
      "    var page = await fetch(LOGIN_URL, { credentials: \"include\" });",
      "    var html = await page.text();",
      "    var m = /name=\"__RequestVerificationToken\"[^>]*value=\"([^\"]+)\"/i.exec(html) || /value=\"([^\"]+)\"[^>]*name=\"__RequestVerificationToken\"/i.exec(html);",
      "    if (!m) throw new Error(\"Leopards login page se token nahi mila.\");",
      "    var token = m[1].replace(/&amp;/g, \"&\");",
      "    var body = new URLSearchParams();",
      "    body.append(\"__RequestVerificationToken\", token);",
      "    body.append(\"Userid_encrypted\", \"\");",
      "    body.append(\"Email\", email);",
      "    body.append(\"Password\", password);",
      "    body.append(\"slidervalue\", \"false\");",
      "    var res = await fetch(LOGIN_URL, {",
      "      method: \"POST\",",
      "      credentials: \"include\",",
      "      headers: { \"Content-Type\": \"application/x-www-form-urlencoded;charset=UTF-8\" },",
      "      body: body.toString()",
      "    });",
      "    var text = await res.text();",
      "    if (!res.ok) throw new Error(\"Login HTTP \" + res.status);",
      "    if (loginPageHtml(text)) {",
      "      var errMsg = extractLoginError(text);",
      "      throw new Error(errMsg || \"Login fail — email/password check karein.\");",
      "    }",
      "  }",
      "  (async function main() {",
      "    var old = document.getElementById(\"lf-runner-panel\");",
      "    if (old) old.remove();",
      "    var box = document.createElement(\"div\");",
      "    box.id = \"lf-runner-panel\";",
      "    box.style.cssText = \"position:fixed;top:14px;right:14px;z-index:2147483647;background:#0f172a;color:#fff;padding:14px 16px;border-radius:12px;font:13px/1.45 system-ui,Segoe UI,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.45);width:340px;max-width:calc(100vw - 28px);\";",
      "    box.innerHTML = '<div style=\"font-weight:800;font-size:14px;margin-bottom:6px;\">Leopards Bulk Fetch</div>' +",
      "      '<div id=\"lf-runner-status\" style=\"font-size:12.5px;margin-bottom:8px;\">Payload load ho raha hai…</div>' +",
      "      '<div style=\"height:6px;background:rgba(255,255,255,.16);border-radius:999px;overflow:hidden;margin-bottom:10px;\"><div id=\"lf-runner-bar\" style=\"height:100%;width:0%;background:#22c55e;transition:width .2s;\"></div></div>' +",
      "      '<div id=\"lf-runner-login\" style=\"display:none;margin-bottom:10px;\">' +",
      "        '<div id=\"lf-runner-login-err\" style=\"color:#fca5a5;font-size:12px;margin-bottom:6px;\"></div>' +",
      "        '<input id=\"lf-runner-email\" type=\"email\" placeholder=\"Leopards Email Address\" autocomplete=\"username\" style=\"width:100%;box-sizing:border-box;padding:7px 9px;border-radius:7px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#fff;margin-bottom:6px;font-size:12.5px;\" />' +",
      "        '<input id=\"lf-runner-pass\" type=\"password\" placeholder=\"Password\" autocomplete=\"current-password\" style=\"width:100%;box-sizing:border-box;padding:7px 9px;border-radius:7px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#fff;margin-bottom:6px;font-size:12.5px;\" />' +",
      "        '<button id=\"lf-runner-loginbtn\" type=\"button\" style=\"width:100%;background:#e6a800;color:#111;border:0;border-radius:8px;padding:7px 10px;font-weight:800;cursor:pointer;margin-bottom:10px;\">Login &amp; Send</button>' +",
      "      '</div>' +",
      "      '<div style=\"display:flex;gap:8px;justify-content:flex-end;\"><button id=\"lf-runner-stop\" type=\"button\" style=\"background:#ef4444;color:#fff;border:0;border-radius:8px;padding:6px 10px;font-weight:700;cursor:pointer;\">Stop</button>' +",
      "      '<button id=\"lf-runner-close\" type=\"button\" style=\"background:rgba(255,255,255,.14);color:#fff;border:0;border-radius:8px;padding:6px 10px;font-weight:700;cursor:pointer;\">Close</button></div>';",
      "    document.body.appendChild(box);",
      "    var statusEl = box.querySelector(\"#lf-runner-status\");",
      "    var barEl = box.querySelector(\"#lf-runner-bar\");",
      "    var stopEl = box.querySelector(\"#lf-runner-stop\");",
      "    var closeEl = box.querySelector(\"#lf-runner-close\");",
      "    var loginBox = box.querySelector(\"#lf-runner-login\");",
      "    var loginErr = box.querySelector(\"#lf-runner-login-err\");",
      "    var emailInput = box.querySelector(\"#lf-runner-email\");",
      "    var passInput = box.querySelector(\"#lf-runner-pass\");",
      "    var loginBtn = box.querySelector(\"#lf-runner-loginbtn\");",
      "    var stopped = false, controller = null;",
      "    stopEl.addEventListener(\"click\", function () { stopped = true; if (controller) { try { controller.abort(); } catch (e) {} } statusEl.textContent = \"Stopping…\"; });",
      "    closeEl.addEventListener(\"click\", function () { stopped = true; if (controller) { try { controller.abort(); } catch (e) {} } box.remove(); });",
      "    if (!/(^|\\.)leopardsweb\\.com$/i.test(location.hostname) && !/^(localhost|127\\.0\\.0\\.1)$/i.test(location.hostname)) {",
      "      statusEl.textContent = \"Ye script sirf https://leopardsweb.com/leop/ tab me chalayein — GitHub Pages par nahi.\";",
      "      box.style.background = \"#7f1d1d\";",
      "      return;",
      "    }",
      "    function askLogin(reason) {",
      "      return new Promise(function (resolve) {",
      "        loginBox.style.display = \"block\";",
      "        loginErr.textContent = reason || \"\";",
      "        if (CREDS && CREDS.email && !emailInput.value) emailInput.value = CREDS.email;",
      "        statusEl.textContent = \"Leopards login zaroori hai — Email & Password enter karke Login & Send dabayein.\";",
      "        loginBtn.disabled = false;",
      "        loginBtn.onclick = async function () {",
      "          if (stopped) { resolve(false); return; }",
      "          var em = emailInput.value.trim(), pw = passInput.value;",
      "          if (!em || !pw) { loginErr.textContent = \"Email aur password dono likhein.\"; return; }",
      "          if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(em)) { loginErr.textContent = \"Leopards Email Address sahi likhein (username nahi, jaise name@company.com).\"; return; }",
      "          loginBtn.disabled = true;",
      "          loginErr.textContent = \"\";",
      "          statusEl.textContent = \"Leopards portal login ho raha hai…\";",
      "          try {",
      "            await portalLogin(em, pw);",
      "            var okLogin = await checkLoggedIn();",
      "            if (okLogin) { loginBox.style.display = \"none\"; statusEl.textContent = \"Login successful ✓\"; resolve(true); return; }",
      "            loginErr.textContent = \"Login confirm nahi hua — email/password check karein.\";",
      "          } catch (err) {",
      "            loginErr.textContent = err && err.message ? err.message : String(err);",
      "          }",
      "          loginBtn.disabled = false;",
      "          statusEl.textContent = \"Login fail — dobara try karein.\";",
      "        };",
      "        passInput.onkeydown = function (e) { if (e.key === \"Enter\") loginBtn.click(); };",
      "      });",
      "    }",
      "    var chunks;",
      "    try { chunks = await loadChunks(); }",
      "    catch (err) { statusEl.textContent = \"Payload load fail: \" + err; return; }",
      "    var loggedIn = await checkLoggedIn();",
      "    var loginReason = \"\";",
      "    if (!loggedIn && CREDS && CREDS.email && CREDS.password) {",
      "      if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(CREDS.email)) {",
      "        loginReason = \"Auto-login fail: Email Address sahi nahi (username nahi, jaise name@company.com).\";",
      "      } else {",
      "        statusEl.textContent = \"Leopards portal auto-login ho raha hai…\";",
      "        try { await portalLogin(CREDS.email, CREDS.password); }",
      "        catch (err) { loginReason = \"Auto-login fail: \" + (err && err.message ? err.message : err); }",
      "        loggedIn = await checkLoggedIn();",
      "        if (loggedIn) { loginReason = \"\"; statusEl.textContent = \"Auto-login successful ✓\"; }",
      "      }",
      "    }",
      "    if (!loggedIn && !stopped) {",
      "      var loginOk = await askLogin(loginReason);",
      "      if (!loginOk) return;",
      "    }",
      "    if (stopped) return;",
      "    var requests = [];",
      "    for (var ci = 0; ci < chunks.length; ci++) {",
      "      for (var ti = 0; ti < META.types.length; ti++) {",
      "        requests.push({ cnsStr: chunks[ci], count: META.counts[ci], chunkNo: ci + 1, chunkCount: chunks.length, type: META.types[ti].type, fileTag: META.types[ti].fileTag || META.types[ti].type, slidervalues: META.types[ti].slidervalues, typeLabel: META.types[ti].label });",
      "      }",
      "    }",
      "    var ok = 0, fail = 0, empty = 0, loginBlocked = false;",
      "    for (var i = 0; i < requests.length; i++) {",
      "      if (stopped) break;",
      "      var req = requests[i];",
      "      statusEl.textContent = \"Request \" + (i + 1) + \" / \" + requests.length + \" · \" + req.typeLabel + \" · Chunk \" + req.chunkNo + \"/\" + req.chunkCount + \" (\" + req.count + \" CNs)\";",
      "      var fd = new FormData();",
      "      fd.append(\"cnsStr\", req.cnsStr);",
      "      for (var si = 0; si < req.slidervalues.length; si++) fd.append(\"slidervalue\", req.slidervalues[si]);",
      "      fd.append(\"type\", req.type);",
      "      fd.append(\"from\", META.from);",
      "      fd.append(\"to\", META.to);",
      "      fd.append(\"city\", \"\");",
      "      fd.append(\"file\", new Blob([], { type: \"application/octet-stream\" }), \"\");",
      "      fd.append(\"city2\", \"\");",
      "      controller = new AbortController();",
      "      try {",
      "        var res = await fetch(API, { method: \"POST\", body: fd, credentials: \"include\", signal: controller.signal });",
      "        if (!res.ok) {",
      "          fail++;",
      "          console.warn(\"Leopards Bulk Fetch: HTTP \" + res.status + \" (request \" + (i + 1) + \")\");",
      "        } else {",
      "          var blob = await res.blob();",
      "          var ct = res.headers.get(\"content-type\") || \"\";",
      "          var cd = res.headers.get(\"content-disposition\") || \"\";",
      "          var preview = \"\";",
      "          var isHtml = /text\\/html/i.test(ct);",
      "          if (isHtml) {",
      "            try { preview = await blob.text(); } catch (e) { preview = \"\"; }",
      "          } else if (/text\\/plain|json|xml/i.test(ct)) {",
      "            try { preview = await blob.slice(0, 1500).text(); } catch (e) { preview = \"\"; }",
      "          }",
      "          var loginRedirect = (res.redirected && !/CodReports/i.test(res.url || \"\")) || (/Sign\\s*In/i.test(preview) && /<form/i.test(preview) && !/\\bCN\\b|Consignment|CodReports/i.test(preview));",
      "          if (loginRedirect) {",
      "            fail++;",
      "            statusEl.textContent = \"Leopards login page mila — pehle https://leopardsweb.com/leop/ par sign in karein, phir script dobara chalayein.\";",
      "            box.style.background = \"#7f1d1d\";",
      "            loginBlocked = true;",
      "            console.warn(\"Leopards Bulk Fetch: login redirect — sign in karein.\");",
      "            break;",
      "          } else if (isHtml) {",
      "            empty++;",
      "            var srvMsg = serverMessage(preview);",
      "            console.warn(\"Leopards Bulk Fetch: empty/warning \" + (i + 1) + \"/\" + requests.length + \" — \" + srvMsg);",
      "          } else {",
      "            var server = safeName(filenameFromDisposition(cd));",
      "            var tag = req.fileTag || req.type;",
      "            var fileName = server ? (\"t\" + tag + \"-c\" + pad2(req.chunkNo) + \"-\" + server) : (\"leopards-t\" + tag + \"-chunk-\" + pad2(req.chunkNo) + \"-of-\" + pad2(req.chunkCount) + \".\" + extFor(ct));",
      "            trigDownload(blob, fileName);",
      "            ok++;",
      "            console.log(\"Leopards Bulk Fetch: OK \" + (i + 1) + \"/\" + requests.length + \" → \" + fileName + \" (\" + blob.size + \" bytes)\");",
      "          }",
      "        }",
      "      } catch (err) {",
      "        if (stopped || (err && err.name === \"AbortError\")) { console.log(\"Leopards Bulk Fetch: stopped\"); break; }",
      "        fail++;",
      "        console.warn(\"Leopards Bulk Fetch: request \" + (i + 1) + \" failed:\", err);",
      "      }",
      "      var doneCount = ok + fail + empty;",
      "      barEl.style.width = Math.round((doneCount / requests.length) * 100) + \"%\";",
      "      statusEl.textContent = doneCount + \" / \" + requests.length + \" complete · files \" + ok + \" · empty \" + empty + \" · failed \" + fail + \" · browser multiple downloads allow karein\";",
      "      await sleep(400);",
      "    }",
      "    if (loginBlocked) {",
      "      /* login message already shown; keep it visible */",
      "    } else if (!stopped) {",
      "      barEl.style.width = \"100%\";",
      "      statusEl.textContent = \"Done: \" + ok + \" / \" + requests.length + \" files downloaded\" + (empty ? \" · \" + empty + \" empty (No Record / HTML)\" : \"\") + (fail ? \" · \" + fail + \" failed\" : \"\") + (ok ? \"\" : \" — koi file download nahi hui\");",
      "    } else {",
      "      statusEl.textContent = \"Stopped · files \" + ok + \" · empty \" + empty + \" · failed \" + fail;",
      "    }",
      "    console.log(\"Leopards Bulk Fetch finished. files=\" + ok + \" empty=\" + empty + \" failed=\" + fail);",
      "  })();",
      "})();",
    ].join("\n");
  }

  /* ============================================================
   * One-Click Fetcher (.cmd) — Windows batch wrapper + embedded
   * PowerShell. Double-click par khud portal login karta hai,
   * curl.exe se saari requests bhejta hai aur files ek folder me
   * save kar ke folder khol deta hai (portal/Snippets ki zaroorat nahi).
   * ============================================================ */
  var ONE_CLICK_PS_TEMPLATE = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:workDir = ''

function Fail([string]$msg) {
  Write-Host ''
  Write-Host ('ERROR: ' + $msg) -ForegroundColor Red
  if ($script:workDir -and (Test-Path -LiteralPath $script:workDir)) {
    Remove-Item -LiteralPath $script:workDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  Read-Host 'Band karne ke liye Enter dabayein'
  exit 1
}

function Decode-B64([string]$b64) {
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))
}

function Invoke-CurlText([string[]]$curlArgs) {
  $oldEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $out = @()
  $code = 0
  try {
    $out = & curl.exe @curlArgs 2>$null
    if ($null -ne $LASTEXITCODE) { $code = [int]$LASTEXITCODE }
  } catch {
    $out = @($_.Exception.Message)
    $code = 1
  } finally {
    $ErrorActionPreference = $oldEap
  }
  return @{ output = (($out | Out-String).Trim()); exit = [int]$code }
}

function Test-LoginPage([string]$html) {
  if (-not $html) { return $false }
  return ($html -match 'id="myForm"') -and ($html -match 'name="Password"')
}

function Get-LoginError([string]$html) {
  $m = [regex]::Match([string]$html, 'class="error-box-msg"[^>]*>([\s\S]*?)<')
  if (-not $m.Success) { $m = [regex]::Match([string]$html, 'id="message"[^>]*>([\s\S]*?)<') }
  if (-not $m.Success) { return '' }
  return ([regex]::Replace($m.Groups[1].Value, '<[^>]+>', ' ')).Trim()
}

function Get-ServerMessage([string]$html) {
  $s = [string]$html
  $m = [regex]::Match($s, 'class="alert[^"]*"[^>]*>([\s\S]*?)</div>')
  if ($m.Success) {
    $v = [regex]::Replace($m.Groups[1].Value, '<button[\s\S]*$', ' ')
    $v = [regex]::Replace($v, '<[^>]+>', ' ')
    $v = $v.Replace('&amp;', '&')
    $v = ([regex]::Replace($v, '\s+', ' ')).Trim()
    if ($v) { return $v }
  }
  if ($s -match 'No Record Found') { return 'No Record Found' }
  $t = [regex]::Match($s, '<title>([\s\S]*?)</title>')
  if ($t.Success) { return ([regex]::Replace($t.Groups[1].Value, '\s+', ' ')).Trim() }
  return 'HTML response'
}

function Get-DispositionFilename([string]$cd) {
  if (-not $cd) { return '' }
  $m = [regex]::Match($cd, 'filename\s*=\s*"?([^";]+)"?', 'IgnoreCase')
  if (-not $m.Success) { return '' }
  return $m.Groups[1].Value.Trim()
}

function Sanitize-Name([string]$s) {
  $v = [regex]::Replace([string]$s, '[\\/:*?"<>|\r\n]+', '_')
  if ($v.Length -gt 160) { $v = $v.Substring(0, 160) }
  return $v
}

function Get-Ext([string]$ct) {
  $s = ([string]$ct).ToLowerInvariant()
  if ($s.Contains('spreadsheetml')) { return 'xlsx' }
  if ($s.Contains('ms-excel')) { return 'xls' }
  if ($s.Contains('text/csv')) { return 'csv' }
  if ($s.Contains('application/pdf')) { return 'pdf' }
  if ($s.Contains('application/json')) { return 'json' }
  if ($s.Contains('application/zip')) { return 'zip' }
  if ($s.Contains('text/plain')) { return 'txt' }
  if ($s.Contains('xml')) { return 'xml' }
  if ($s.Contains('text/html')) { return 'html' }
  return 'bin'
}

function Merge-XlsxFiles([string[]]$files, [string]$outPath) {
  Add-Type -AssemblyName System.IO.Compression -ErrorAction SilentlyContinue
  if (-not ('LeopardsXlsxMerger' -as [type])) {
    $cs = @'
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Xml;

public static class LeopardsXlsxMerger
{
    private const string MainNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private const string RelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

    private sealed class Cell
    {
        public string Col;
        public string Style;
        public string Kind;
        public string Value;
    }

    public static string Merge(string[] files, string outPath)
    {
        if (files == null || files.Length == 0) return "0 rows from 0 files";
        string tempPath = outPath + ".tmp";
        try
        {
            if (File.Exists(tempPath)) File.Delete(tempPath);
            int outRow = 0;
            int dataRows = 0;
            int skippedHeaders = 0;
            int mergedFiles = 0;
            string headerKey = null;
            bool headerSet = false;

            byte[] stylesBytes = null;
            try
            {
                using (FileStream f0 = new FileStream(files[0], FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (ZipArchive z0 = new ZipArchive(f0, ZipArchiveMode.Read))
                {
                    ZipArchiveEntry se = z0.GetEntry("xl/styles.xml");
                    if (se != null)
                    {
                        using (Stream ss = se.Open())
                        using (MemoryStream ms = new MemoryStream())
                        {
                            ss.CopyTo(ms);
                            stylesBytes = ms.ToArray();
                        }
                    }
                }
            }
            catch { stylesBytes = null; }

            using (FileStream fsOut = new FileStream(tempPath, FileMode.Create, FileAccess.ReadWrite, FileShare.None))
            using (ZipArchive outZip = new ZipArchive(fsOut, ZipArchiveMode.Create, false, Encoding.UTF8))
            {
                WriteEntryText(outZip, "[Content_Types].xml",
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                    "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">" +
                    "<Default ContentType=\"application/xml\" Extension=\"xml\"/>" +
                    "<Default ContentType=\"application/vnd.openxmlformats-package.relationships+xml\" Extension=\"rels\"/>" +
                    "<Override ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\" PartName=\"/xl/workbook.xml\"/>" +
                    "<Override ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\" PartName=\"/xl/worksheets/sheet1.xml\"/>" +
                    "<Override ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\" PartName=\"/xl/styles.xml\"/>" +
                    "</Types>");
                WriteEntryText(outZip, "_rels/.rels",
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                    "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                    "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>" +
                    "</Relationships>");
                WriteEntryText(outZip, "xl/workbook.xml",
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                    "<workbook xmlns=\"" + MainNs + "\" xmlns:r=\"" + RelNs + "\">" +
                    "<bookViews><workbookView/></bookViews>" +
                    "<sheets><sheet name=\"Combined\" sheetId=\"1\" r:id=\"rId1\"/></sheets>" +
                    "<calcPr fullCalcOnLoad=\"1\"/>" +
                    "</workbook>");
                WriteEntryText(outZip, "xl/_rels/workbook.xml.rels",
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                    "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                    "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>" +
                    "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>" +
                    "</Relationships>");
                if (stylesBytes == null) stylesBytes = Encoding.UTF8.GetBytes(DefaultStylesXml());
                ZipArchiveEntry styleEntry = outZip.CreateEntry("xl/styles.xml", CompressionLevel.Optimal);
                using (Stream st = styleEntry.Open()) { st.Write(stylesBytes, 0, stylesBytes.Length); }

                ZipArchiveEntry sheetEntry = outZip.CreateEntry("xl/worksheets/sheet1.xml", CompressionLevel.Optimal);
                using (Stream sheetStream = sheetEntry.Open())
                using (XmlWriter w = XmlWriter.Create(sheetStream, WriterSettings()))
                {
                    w.WriteStartDocument();
                    w.WriteStartElement("worksheet", MainNs);
                    w.WriteStartElement("sheetData", MainNs);
                    for (int fi = 0; fi < files.Length; fi++)
                    {
                        if (!File.Exists(files[fi])) continue;
                        bool fileMerged = false;
                        try
                        {
                            using (FileStream fin = new FileStream(files[fi], FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                            using (ZipArchive zip = new ZipArchive(fin, ZipArchiveMode.Read))
                            {
                                string sheetPath = FindSheetPath(zip);
                                ZipArchiveEntry shEntry = zip.GetEntry(sheetPath);
                                if (shEntry == null) continue;
                                List<string> shared = ReadSharedStrings(zip);
                                bool isFirstRow = true;
                                using (XmlReader r = XmlReader.Create(shEntry.Open(), ReaderSettings()))
                                {
                                    while (r.Read())
                                    {
                                        if (r.NodeType != XmlNodeType.Element || r.LocalName != "row") continue;
                                        List<Cell> cells = new List<Cell>();
                                        if (!r.IsEmptyElement) ReadRow(r, shared, cells);
                                        if (cells.Count == 0) continue;
                                        string key = RowKey(cells);
                                        if (isFirstRow)
                                        {
                                            isFirstRow = false;
                                            if (!headerSet)
                                            {
                                                headerKey = key;
                                                headerSet = true;
                                            }
                                            else if (headerKey != null && key == headerKey)
                                            {
                                                skippedHeaders++;
                                                continue;
                                            }
                                        }
                                        outRow++;
                                        if (outRow > 1048576)
                                        {
                                            throw new InvalidOperationException("Excel ki limit 1,048,576 rows se zyada ho gayi - files alag alag rakhi gayi hain.");
                                        }
                                        WriteRow(w, outRow, cells);
                                        if (outRow > 1) dataRows++;
                                        fileMerged = true;
                                    }
                                }
                            }
                        }
                        catch (InvalidOperationException) { throw; }
                        catch (Exception ex)
                        {
                            Console.WriteLine("  merge skip: " + Path.GetFileName(files[fi]) + " (" + ex.Message + ")");
                            continue;
                        }
                        if (fileMerged) mergedFiles++;
                    }
                    w.WriteEndElement();
                    w.WriteEndElement();
                    w.WriteEndDocument();
                }
            }
            if (File.Exists(outPath)) File.Delete(outPath);
            File.Move(tempPath, outPath);
            int data = outRow > 0 ? outRow - 1 : 0;
            return data.ToString("N0", CultureInfo.InvariantCulture) + " data rows + 1 header from " + mergedFiles + " file(s), " + skippedHeaders + " duplicate header(s) skipped";
        }
        catch
        {
            try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
            throw;
        }
    }

    private static XmlReaderSettings ReaderSettings()
    {
        XmlReaderSettings s = new XmlReaderSettings();
        s.DtdProcessing = DtdProcessing.Prohibit;
        s.IgnoreComments = true;
        s.IgnoreWhitespace = false;
        s.IgnoreProcessingInstructions = true;
        return s;
    }

    private static XmlWriterSettings WriterSettings()
    {
        XmlWriterSettings s = new XmlWriterSettings();
        s.Encoding = new UTF8Encoding(false);
        s.Indent = false;
        s.CheckCharacters = true;
        s.CloseOutput = false;
        return s;
    }

    private static string DefaultStylesXml()
    {
        return "<?xml version=\"1.0\" encoding=\"utf-8\"?>" +
            "<styleSheet xmlns=\"" + MainNs + "\">" +
            "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts>" +
            "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills>" +
            "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>" +
            "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\"/></cellStyleXfs>" +
            "<cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" xfId=\"0\"/></cellXfs>" +
            "</styleSheet>";
    }

    private static void WriteEntryText(ZipArchive zip, string name, string text)
    {
        ZipArchiveEntry e = zip.CreateEntry(name, CompressionLevel.Optimal);
        using (Stream s = e.Open())
        using (StreamWriter sw = new StreamWriter(s, new UTF8Encoding(false)))
        {
            sw.Write(text);
        }
    }

    private static string FindSheetPath(ZipArchive zip)
    {
        string p = "xl/worksheets/sheet1.xml";
        if (zip.GetEntry(p) != null) return p;
        foreach (ZipArchiveEntry e in zip.Entries)
        {
            string n = e.FullName.Replace('\\', '/');
            if (n.StartsWith("xl/worksheets/", StringComparison.OrdinalIgnoreCase) && n.EndsWith(".xml", StringComparison.OrdinalIgnoreCase))
                return e.FullName;
        }
        return p;
    }

    private static List<string> ReadSharedStrings(ZipArchive zip)
    {
        List<string> list = new List<string>();
        ZipArchiveEntry e = zip.GetEntry("xl/sharedStrings.xml");
        if (e == null) return list;
        using (XmlReader r = XmlReader.Create(e.Open(), ReaderSettings()))
        {
            StringBuilder sb = null;
            while (r.Read())
            {
                if (r.NodeType == XmlNodeType.Element)
                {
                    if (r.LocalName == "si")
                    {
                        if (r.IsEmptyElement) list.Add("");
                        else sb = new StringBuilder();
                    }
                    else if (sb != null && r.LocalName == "t")
                    {
                        if (!r.IsEmptyElement)
                        {
                            int depth = r.Depth;
                            while (r.Read())
                            {
                                XmlNodeType nt = r.NodeType;
                                if (nt == XmlNodeType.Text || nt == XmlNodeType.Whitespace || nt == XmlNodeType.SignificantWhitespace || nt == XmlNodeType.CDATA)
                                    sb.Append(r.Value);
                                else if (nt == XmlNodeType.EndElement && r.Depth == depth)
                                    break;
                            }
                        }
                    }
                }
                else if (r.NodeType == XmlNodeType.EndElement && r.LocalName == "si")
                {
                    if (sb != null) { list.Add(sb.ToString()); sb = null; }
                }
            }
        }
        return list;
    }

    private static string ReadSimpleText(XmlReader r)
    {
        if (r.IsEmptyElement) return "";
        int depth = r.Depth;
        StringBuilder sb = new StringBuilder();
        while (r.Read())
        {
            XmlNodeType nt = r.NodeType;
            if (nt == XmlNodeType.Text || nt == XmlNodeType.Whitespace || nt == XmlNodeType.SignificantWhitespace || nt == XmlNodeType.CDATA)
                sb.Append(r.Value);
            else if (nt == XmlNodeType.EndElement && r.Depth == depth)
                break;
        }
        return sb.ToString();
    }

    private static void ReadRow(XmlReader r, List<string> shared, List<Cell> cells)
    {
        int rowDepth = r.Depth;
        int nextCol = 0;
        while (r.Read())
        {
            if (r.NodeType == XmlNodeType.EndElement && r.LocalName == "row" && r.Depth == rowDepth) break;
            if (r.NodeType != XmlNodeType.Element || r.LocalName != "c") continue;
            string cellRef = r.GetAttribute("r");
            string t = r.GetAttribute("t");
            string style = r.GetAttribute("s");
            string col = null;
            int colIdx = nextCol;
            if (!string.IsNullOrEmpty(cellRef))
            {
                int i = 0;
                while (i < cellRef.Length && char.IsLetter(cellRef[i])) i++;
                if (i > 0)
                {
                    col = cellRef.Substring(0, i).ToUpperInvariant();
                    colIdx = ColumnIndex(col);
                }
            }
            else
            {
                col = ColumnLetters(colIdx);
            }
            nextCol = colIdx + 1;
            if (r.IsEmptyElement) continue;
            string val = null;
            bool hasVal = false;
            int cDepth = r.Depth;
            while (r.Read())
            {
                if (r.NodeType == XmlNodeType.EndElement && r.LocalName == "c" && r.Depth == cDepth) break;
                if (r.NodeType == XmlNodeType.Element)
                {
                    if (r.LocalName == "v")
                    {
                        hasVal = true;
                        val = ReadSimpleText(r);
                    }
                    else if (r.LocalName == "is")
                    {
                        hasVal = true;
                        val = ReadSimpleText(r);
                    }
                }
            }
            if (!hasVal) continue;
            if (val == null) val = "";
            Cell cell = new Cell();
            cell.Col = col;
            cell.Style = style;
            if (t == "s")
            {
                int idx;
                if (int.TryParse(val, NumberStyles.Integer, CultureInfo.InvariantCulture, out idx) && idx >= 0 && idx < shared.Count)
                    val = shared[idx];
                cell.Kind = "s";
                cell.Value = val;
                if (val.Length == 0) continue;
            }
            else if (t == "inlineStr" || t == "str")
            {
                cell.Kind = "s";
                cell.Value = val;
                if (val.Length == 0) continue;
            }
            else if (t == "b")
            {
                cell.Kind = "b";
                cell.Value = val;
            }
            else if (t == "e")
            {
                cell.Kind = "e";
                cell.Value = val;
            }
            else
            {
                cell.Kind = "n";
                cell.Value = val;
            }
            cells.Add(cell);
        }
    }

    private static string RowKey(List<Cell> cells)
    {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < cells.Count; i++)
        {
            sb.Append(cells[i].Col).Append('=').Append(cells[i].Value).Append('\u0001');
        }
        return sb.ToString();
    }

    private static void WriteRow(XmlWriter w, int rowNo, List<Cell> cells)
    {
        w.WriteStartElement("row", MainNs);
        w.WriteAttributeString("r", rowNo.ToString(CultureInfo.InvariantCulture));
        for (int i = 0; i < cells.Count; i++)
        {
            Cell c = cells[i];
            w.WriteStartElement("c", MainNs);
            w.WriteAttributeString("r", c.Col + rowNo.ToString(CultureInfo.InvariantCulture));
            if (!string.IsNullOrEmpty(c.Style)) w.WriteAttributeString("s", c.Style);
            if (c.Kind == "s")
            {
                w.WriteAttributeString("t", "inlineStr");
                w.WriteStartElement("is", MainNs);
                w.WriteStartElement("t", MainNs);
                w.WriteAttributeString("xml", "space", null, "preserve");
                w.WriteString(CleanXml(c.Value));
                w.WriteEndElement();
                w.WriteEndElement();
            }
            else
            {
                if (c.Kind == "b") w.WriteAttributeString("t", "b");
                else if (c.Kind == "e") w.WriteAttributeString("t", "e");
                w.WriteElementString("v", MainNs, CleanXml(c.Value));
            }
            w.WriteEndElement();
        }
        w.WriteEndElement();
    }

    private static string CleanXml(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        StringBuilder sb = null;
        for (int i = 0; i < s.Length; i++)
        {
            char ch = s[i];
            bool ok = ch == '\t' || ch == '\n' || ch == '\r' || (ch >= 0x20 && ch != 0xFFFE && ch != 0xFFFF);
            if (!ok && sb == null)
            {
                sb = new StringBuilder(s.Length);
                sb.Append(s, 0, i);
            }
            else if (ok && sb != null) sb.Append(ch);
        }
        return sb == null ? s : sb.ToString();
    }

    private static int ColumnIndex(string col)
    {
        int n = 0;
        for (int i = 0; i < col.Length; i++)
        {
            char ch = char.ToUpperInvariant(col[i]);
            if (ch < 'A' || ch > 'Z') break;
            n = n * 26 + (ch - 'A' + 1);
        }
        return Math.Max(0, n - 1);
    }

    private static string ColumnLetters(int idx)
    {
        if (idx < 0) idx = 0;
        StringBuilder sb = new StringBuilder();
        int n = idx + 1;
        while (n > 0)
        {
            int rem = (n - 1) % 26;
            sb.Insert(0, (char)('A' + rem));
            n = (n - 1) / 26;
        }
        return sb.ToString();
    }
}
'@
    Add-Type -TypeDefinition $cs -ReferencedAssemblies @('System.IO.Compression', 'System.Xml')
  }
  return [LeopardsXlsxMerger]::Merge($files, $outPath)
}

function Show-LoginDialog([string]$errMsg, [string]$prefillEmail) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $script:dlgResult = $null
    $script:dlgForm = New-Object System.Windows.Forms.Form
    $script:dlgForm.Text = 'Leopards Login'
    $script:dlgForm.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
    $script:dlgForm.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
    $script:dlgForm.MaximizeBox = $false
    $script:dlgForm.MinimizeBox = $false
    $script:dlgForm.TopMost = $true
    $script:dlgForm.ClientSize = [System.Drawing.Size]::new(430, 270)
    $script:dlgForm.Font = [System.Drawing.Font]::new('Segoe UI', 10)

    $lblTitle = New-Object System.Windows.Forms.Label
    $lblTitle.Text = 'Leopards ERP Login - Email Address aur Password enter karein'
    $lblTitle.Location = [System.Drawing.Point]::new(18, 12)
    $lblTitle.Size = [System.Drawing.Size]::new(394, 40)
    $script:dlgForm.Controls.Add($lblTitle)

    $lblErr = New-Object System.Windows.Forms.Label
    $lblErr.Text = [string]$errMsg
    $lblErr.ForeColor = [System.Drawing.Color]::FromArgb(185, 28, 28)
    $lblErr.Location = [System.Drawing.Point]::new(18, 54)
    $lblErr.Size = [System.Drawing.Size]::new(394, 36)
    $script:dlgForm.Controls.Add($lblErr)
    $script:dlgErr = $lblErr

    $lblEmail = New-Object System.Windows.Forms.Label
    $lblEmail.Text = 'Email Address (username nahi)'
    $lblEmail.Location = [System.Drawing.Point]::new(18, 96)
    $lblEmail.Size = [System.Drawing.Size]::new(394, 20)
    $script:dlgForm.Controls.Add($lblEmail)

    $txtEmail = New-Object System.Windows.Forms.TextBox
    $txtEmail.Location = [System.Drawing.Point]::new(18, 118)
    $txtEmail.Size = [System.Drawing.Size]::new(394, 26)
    $txtEmail.Text = [string]$prefillEmail
    $script:dlgForm.Controls.Add($txtEmail)
    $script:dlgEmail = $txtEmail

    $lblPass = New-Object System.Windows.Forms.Label
    $lblPass.Text = 'Password'
    $lblPass.Location = [System.Drawing.Point]::new(18, 152)
    $lblPass.Size = [System.Drawing.Size]::new(394, 20)
    $script:dlgForm.Controls.Add($lblPass)

    $txtPass = New-Object System.Windows.Forms.TextBox
    $txtPass.Location = [System.Drawing.Point]::new(18, 174)
    $txtPass.Size = [System.Drawing.Size]::new(394, 26)
    $txtPass.UseSystemPasswordChar = $true
    $script:dlgForm.Controls.Add($txtPass)
    $script:dlgPass = $txtPass

    $btnOk = New-Object System.Windows.Forms.Button
    $btnOk.Text = 'Login & Start'
    $btnOk.Location = [System.Drawing.Point]::new(214, 224)
    $btnOk.Size = [System.Drawing.Size]::new(116, 32)
    $btnOk.DialogResult = [System.Windows.Forms.DialogResult]::None
    $script:dlgForm.Controls.Add($btnOk)

    $btnCancel = New-Object System.Windows.Forms.Button
    $btnCancel.Text = 'Cancel'
    $btnCancel.Location = [System.Drawing.Point]::new(340, 224)
    $btnCancel.Size = [System.Drawing.Size]::new(72, 32)
    $btnCancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $script:dlgForm.Controls.Add($btnCancel)
    $script:dlgForm.AcceptButton = $btnOk
    $script:dlgForm.CancelButton = $btnCancel

    $btnOk.Add_Click({
      $em = $script:dlgEmail.Text.Trim()
      $pw = $script:dlgPass.Text
      if (-not $em -or -not $pw) {
        $script:dlgErr.Text = 'Email Address aur Password dono likhein.'
        return
      }
      if ($em -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$') {
        $script:dlgErr.Text = 'Email Address sahi likhein (username nahi, jaise name@company.com).'
        return
      }
      $script:dlgResult = New-Object psobject -Property @{ Email = $em; Password = $pw }
      $script:dlgForm.DialogResult = [System.Windows.Forms.DialogResult]::OK
      $script:dlgForm.Close()
    })
    $script:dlgForm.Add_Shown({
      $script:dlgForm.Activate()
      if ($script:dlgEmail.Text) { $script:dlgPass.Focus() } else { $script:dlgEmail.Focus() }
    })
    [void]$script:dlgForm.ShowDialog()
    $script:dlgForm.Dispose()
    return $script:dlgResult
  } catch {
    Write-Host ('Login window nahi khul saki: ' + $_.Exception.Message) -ForegroundColor Yellow
    $em = Read-Host ('Leopards Email Address [' + $prefillEmail + ']')
    if (-not $em) { $em = $prefillEmail }
    $pw = Read-Host 'Leopards Password'
    if (-not $em -or -not $pw) { return $null }
    return (New-Object psobject -Property @{ Email = $em.Trim(); Password = $pw })
  }
}

function Invoke-PortalLogin([string]$email, [string]$password, [string]$jar, [string]$loginUrl, [string]$indexUrl, [string]$workDir) {
  $result = @{ ok = $false; error = '' }
  if (Test-Path -LiteralPath $jar) { Remove-Item -LiteralPath $jar -Force -ErrorAction SilentlyContinue }
  $loginHtmlFile = Join-Path $workDir 'login.html'
  $loginResp = Join-Path $workDir 'login-resp.html'
  $indexFile = Join-Path $workDir 'index.html'

  $curlArgs = @('-sS', '-L', '--max-time', '60', '-c', $jar, '-b', $jar, '-o', $loginHtmlFile, '-w', '%{http_code}', $loginUrl)
  $curlRes = Invoke-CurlText $curlArgs
  $code = [string]$curlRes.output
  $curlExit = [int]$curlRes.exit
  if ($curlExit -ne 0 -or $code -notmatch '^2\d\d$') {
    $result.error = 'Leopards login page open nahi hua (HTTP ' + $code + ', curl exit ' + $curlExit + '). Internet check karein.'
    return $result
  }
  $loginHtml = ''
  if (Test-Path -LiteralPath $loginHtmlFile) { $loginHtml = [System.IO.File]::ReadAllText($loginHtmlFile) }
  $tokMatch = [regex]::Match($loginHtml, 'name="__RequestVerificationToken"[^>]*value="([^"]+)"')
  if (-not $tokMatch.Success) { $tokMatch = [regex]::Match($loginHtml, 'value="([^"]+)"[^>]*name="__RequestVerificationToken"') }
  if (-not $tokMatch.Success) {
    $result.error = 'Leopards login page se token nahi mila.'
    return $result
  }
  $token = [System.Net.WebUtility]::HtmlDecode($tokMatch.Groups[1].Value)

  $curlArgs = @('-sS', '-L', '--max-time', '60', '-c', $jar, '-b', $jar, '-o', $loginResp, '-w', '%{http_code}',
    '--data-urlencode', ('__RequestVerificationToken=' + $token),
    '--data-urlencode', 'Userid_encrypted=',
    '--data-urlencode', ('Email=' + $email),
    '--data-urlencode', ('Password=' + $password),
    '--data-urlencode', 'slidervalue=false',
    $loginUrl)
  $curlRes = Invoke-CurlText $curlArgs
  $curlExit = [int]$curlRes.exit
  if ($curlExit -ne 0) {
    $result.error = 'Login request fail (curl exit ' + $curlExit + '). Internet check karein.'
    return $result
  }
  $loginRespHtml = ''
  if (Test-Path -LiteralPath $loginResp) { $loginRespHtml = [System.IO.File]::ReadAllText($loginResp) }
  if (Test-LoginPage $loginRespHtml) {
    $errMsg = Get-LoginError $loginRespHtml
    if (-not $errMsg) { $errMsg = 'Email/password check karein.' }
    $result.error = $errMsg
    return $result
  }

  $curlArgs = @('-sS', '-L', '--max-time', '60', '-c', $jar, '-b', $jar, '-o', $indexFile, '-w', '%{http_code}', $indexUrl)
  $curlRes = Invoke-CurlText $curlArgs
  $curlExit = [int]$curlRes.exit
  $indexHtml = ''
  if (Test-Path -LiteralPath $indexFile) { $indexHtml = [System.IO.File]::ReadAllText($indexFile) }
  if (Test-LoginPage $indexHtml) {
    $errMsg = Get-LoginError $loginRespHtml
    if ($errMsg) { $result.error = $errMsg } else { $result.error = 'Login confirm nahi hua - email/password check karein.' }
    return $result
  }

  $ticketsResp = Join-Path $workDir 'tickets.json'
  $ticketsUrl = 'https://leopardsweb.com/leop/CMS/EscalatedTickets/Mine?_=' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $curlArgs = @('-sS', '-L', '--max-time', '60', '-c', $jar, '-b', $jar,
    '-H', 'X-Requested-With: XMLHttpRequest',
    '-H', 'Accept: application/json, text/javascript, */*; q=0.01',
    '-o', $ticketsResp, '-w', '%{http_code}', $ticketsUrl)
  $curlRes = Invoke-CurlText $curlArgs
  $ticketsText = ''
  if (Test-Path -LiteralPath $ticketsResp) { $ticketsText = [System.IO.File]::ReadAllText($ticketsResp) }
  if (Test-LoginPage $ticketsText) {
    $errMsg = Get-LoginError $loginRespHtml
    if ($errMsg) { $result.error = $errMsg } else { $result.error = 'Login confirm nahi hua - email/password check karein.' }
    return $result
  }
  $result.ok = $true
  return $result
}

try {
  $payloadB64 = '__PAYLOAD_B64__'
  $email = Decode-B64 '__EMAIL_B64__'
  $password = Decode-B64 '__PASS_B64__'
  $apiUrl = '__API__'
  $loginUrl = '__LOGIN__'
  $indexUrl = '__INDEX__'

  $curlCmd = Get-Command curl.exe -ErrorAction SilentlyContinue
  if (-not $curlCmd) { Fail 'curl.exe nahi mila. Windows 10/11 me curl.exe built-in hota hai - Windows update karein.' }

  $gzip = [System.Convert]::FromBase64String($payloadB64)
  $ms = New-Object System.IO.MemoryStream
  $ms.Write($gzip, 0, $gzip.Length)
  $ms.Position = 0
  $gz = [System.IO.Compression.GzipStream]::new($ms, [System.IO.Compression.CompressionMode]::Decompress)
  $sr = [System.IO.StreamReader]::new($gz, [System.Text.Encoding]::UTF8)
  $json = $sr.ReadToEnd()
  $sr.Dispose()
  $gz.Dispose()
  $ms.Dispose()
  $data = ConvertFrom-Json -InputObject $json
  $chunks = @($data.chunks)
  $counts = @($data.counts)
  $types = @($data.types)
  $fromDate = [string]$data.from
  $toDate = [string]$data.to
  $total = $chunks.Count * $types.Count

  $scriptDir = Split-Path -Parent $env:SELF
  if (-not $scriptDir) { $scriptDir = (Get-Location).Path }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $outDir = Join-Path $scriptDir ('LeopardsBulk-' + $stamp)
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
  $script:workDir = Join-Path ([System.IO.Path]::GetTempPath()) ('leopards-bulk-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $script:workDir | Out-Null
  $jar = Join-Path $script:workDir 'cookies.txt'
  $emptyFile = Join-Path $script:workDir 'empty.bin'
  [System.IO.File]::WriteAllBytes($emptyFile, [byte[]]@())

  $lastErr = ''
  $needDialog = (-not $email) -or (-not $password) -or ($email -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$')
  if ($needDialog) { $lastErr = 'Leopards Email Address aur Password enter karein.' }
  while ($true) {
    if ($needDialog) {
      Write-Host 'Login window khul rahi hai...'
      $entry = Show-LoginDialog $lastErr $email
      if ($null -eq $entry) { Fail 'Login cancel kar diya gaya.' }
      $email = [string]$entry.Email
      $password = [string]$entry.Password
    }
    Write-Host ('Login ho raha hai: ' + $email)
    $login = Invoke-PortalLogin $email $password $jar $loginUrl $indexUrl $script:workDir
    if ($login.ok) { break }
    $lastErr = [string]$login.error
    Write-Host ('Login fail: ' + $lastErr) -ForegroundColor Yellow
    Write-Host 'Login window khul rahi hai - Email/Password dobara enter karein...'
    $needDialog = $true
  }

  Write-Host ('Login successful. ' + $chunks.Count + ' chunk(s) x ' + $types.Count + ' type(s) = ' + $total + ' request(s).')
  Write-Host ''

  $ok = 0
  $empty = 0
  $emptyChunkIdx = @()
  $fail = 0
  $blocked = $false
  $seq = 0
  $chunkFiles = @()
  $downloadedXlsx = @()
  for ($ci = 0; $ci -lt $chunks.Count; $ci++) {
    $cf = Join-Path $script:workDir ('chunk_' + ($ci + 1) + '.txt')
    [System.IO.File]::WriteAllText($cf, [string]$chunks[$ci], (New-Object System.Text.UTF8Encoding($false)))
    $chunkFiles += $cf
  }

  for ($ci = 0; $ci -lt $chunks.Count; $ci++) {
    if ($blocked) { break }
    for ($ti = 0; $ti -lt $types.Count; $ti++) {
      if ($blocked) { break }
      $seq++
      $t = $types[$ti]
      $type = [string]$t.type
      $fileTag = [string]$t.fileTag
      if (-not $fileTag) { $fileTag = $type }
      $label = [string]$t.label
      $count = [string]$counts[$ci]
      $chunkNo = $ci + 1
      $chunkNoTxt = $chunkNo.ToString('00')
      Write-Host ('[' + $seq + '/' + $total + '] ' + $label + ' - Chunk ' + $chunkNo + '/' + $chunks.Count + ' (' + $count + ' CNs)...') -NoNewline
      $hdr = Join-Path $script:workDir 'headers.txt'
      $resp = Join-Path $script:workDir 'response.bin'
      if (Test-Path -LiteralPath $hdr) { Remove-Item -LiteralPath $hdr -Force }
      if (Test-Path -LiteralPath $resp) { Remove-Item -LiteralPath $resp -Force }
      $maxAttempts = 2
      $curlExit = 1
      $code = ''
      $attempt = 0
      while ($attempt -lt $maxAttempts) {
        $attempt++
        if (Test-Path -LiteralPath $hdr) { Remove-Item -LiteralPath $hdr -Force }
        if (Test-Path -LiteralPath $resp) { Remove-Item -LiteralPath $resp -Force }
        $curlArgs = @('-sS', '-L', '--max-time', '600', '-b', $jar, '-c', $jar, '-D', $hdr, '-o', $resp, '-w', '%{http_code}',
          '-F', ('cnsStr=<' + $chunkFiles[$ci]))
        foreach ($sl in @($t.slidervalues)) {
          $curlArgs += @('-F', ('slidervalue=' + [string]$sl))
        }
        $curlArgs += @('-F', ('type=' + $type), '-F', ('from=' + $fromDate), '-F', ('to=' + $toDate), '-F', 'city=', '-F', ('file=@' + $emptyFile + ';filename='), '-F', 'city2=', $apiUrl)
        $curlRes = Invoke-CurlText $curlArgs
        $curlExit = [int]$curlRes.exit
        $code = ([string]$curlRes.output).Trim()
        if ($curlExit -eq 0 -and $code -match '^2\d\d$') { break }
        $transient = ($curlExit -in @(18, 28, 52, 56)) -or ($code -match '^5\d\d$')
        if ($transient -and $attempt -lt $maxAttempts) {
          Write-Host (' retry (HTTP ' + $code + ', curl ' + $curlExit + ')...') -NoNewline -ForegroundColor Yellow
          Start-Sleep -Seconds 5
          continue
        }
        break
      }
      if ($curlExit -ne 0 -or $code -notmatch '^2\d\d$') {
        $fail++
        Write-Host (' FAILED (HTTP ' + $code + ', curl ' + $curlExit + ')') -ForegroundColor Red
        continue
      }
      $ct = ''
      $cd = ''
      if (Test-Path -LiteralPath $hdr) {
        $headers = [System.IO.File]::ReadAllText($hdr)
        $ctMatches = [regex]::Matches($headers, '(?im)^content-type:\s*(.+?)\s*$')
        if ($ctMatches.Count -gt 0) { $ct = $ctMatches[$ctMatches.Count - 1].Groups[1].Value.Trim() }
        $cdMatches = [regex]::Matches($headers, '(?im)^content-disposition:\s*(.+?)\s*$')
        if ($cdMatches.Count -gt 0) { $cd = $cdMatches[$cdMatches.Count - 1].Groups[1].Value.Trim() }
      }
      if ($ct -match 'text/html') {
        $html = ''
        if (Test-Path -LiteralPath $resp) { $html = [System.IO.File]::ReadAllText($resp) }
        if (Test-LoginPage $html) {
          $blocked = $true
          $fail++
          Write-Host ' LOGIN PAGE MILA (session expire)' -ForegroundColor Red
          break
        }
        $empty++
        if ($emptyChunkIdx -notcontains $ci) { $emptyChunkIdx += $ci }
        Write-Host (' EMPTY - ' + (Get-ServerMessage $html)) -ForegroundColor Yellow
        continue
      }
      $serverName = Sanitize-Name (Get-DispositionFilename $cd)
      if ($serverName) {
        $fileName = 't' + $fileTag + '-c' + $chunkNoTxt + '-' + $serverName
      } else {
        $fileName = 'leopards-t' + $fileTag + '-chunk-' + $chunkNoTxt + '-of-' + $chunks.Count.ToString('00') + '.' + (Get-Ext $ct)
      }
      $dest = Join-Path $outDir $fileName
      Copy-Item -LiteralPath $resp -Destination $dest -Force
      if ($fileName.ToLowerInvariant().EndsWith('.xlsx')) { $downloadedXlsx += $dest }
      $ok++
      Write-Host (' OK -> ' + $fileName) -ForegroundColor Green
    }
  }

  $emptyListName = ''
  $emptyCnCount = 0
  if ($emptyChunkIdx.Count -gt 0) {
    $seenCn = New-Object 'System.Collections.Generic.HashSet[string]'
    $emptyList = New-Object 'System.Collections.Generic.List[string]'
    foreach ($eci in $emptyChunkIdx) {
      $chunkText = [string]$chunks[$eci]
      foreach ($cnRaw in [regex]::Split($chunkText, '\r?\n')) {
        $cn = $cnRaw.Trim()
        if ($cn -and $seenCn.Add($cn)) { $emptyList.Add($cn) }
      }
    }
    $emptyListName = 'NoRecordFound-CNs.txt'
    $emptyListPath = Join-Path $outDir $emptyListName
    $emptyArr = $emptyList.ToArray()
    [System.IO.File]::WriteAllLines($emptyListPath, $emptyArr, (New-Object System.Text.UTF8Encoding($false)))
    $emptyCnCount = $emptyArr.Length
  }

  Write-Host ''
  $line = 'Done: ' + $ok + ' / ' + $total + ' files downloaded'
  if ($empty -gt 0) { $line += ' - ' + $empty + ' empty (No Record / HTML)' }
  if ($fail -gt 0) { $line += ' - ' + $fail + ' failed' }
  if ($ok -eq 0) { $line += ' - koi file download nahi hui' }
  Write-Host $line -ForegroundColor Cyan
  if ($emptyListName) {
    $chunkLabels = @()
    foreach ($eci in $emptyChunkIdx) { $chunkLabels += ('Chunk ' + ($eci + 1)) }
    Write-Host ('No Record Found CNs: ' + ($chunkLabels -join ', ') + ' -> ' + $emptyListName + ' (' + $emptyCnCount + ' CNs)') -ForegroundColor Yellow
  }
  if ($blocked) {
    Write-Host 'Leopards login page mila - email/password check karein aur nayi .cmd file banayein.' -ForegroundColor Red
  }
  $combinedName = ''
  if ($ok -gt 0 -and $downloadedXlsx.Count -gt 0) {
    $combinedPath = Join-Path $outDir ('Leopards-Combined-' + $stamp + '.xlsx')
    Write-Host ''
    Write-Host ('Merging ' + $downloadedXlsx.Count + ' xlsx file(s) into one Excel sheet...') -NoNewline
    try {
      $mergeInfo = Merge-XlsxFiles $downloadedXlsx $combinedPath
      $combinedName = Split-Path -Leaf $combinedPath
      Write-Host (' OK -> ' + $combinedName) -ForegroundColor Green
      Write-Host ('  ' + $mergeInfo + ' (header sirf ek dafa, baqi sab ek dusre ke neeche)') -ForegroundColor Cyan
    } catch {
      if (Test-Path -LiteralPath $combinedPath) { Remove-Item -LiteralPath $combinedPath -Force -ErrorAction SilentlyContinue }
      Write-Host (' SKIP - ' + $_.Exception.Message) -ForegroundColor Yellow
    }
  }
  if ($ok -gt 0 -or $emptyListName) {
    if ($combinedName) { Write-Host ('Combined Excel: ' + $combinedName) -ForegroundColor Green }
    if ($emptyListName) { Write-Host ('No Record Found CNs file: ' + $emptyListName + ' (' + $emptyCnCount + ' CNs)') -ForegroundColor Yellow }
    Write-Host ('Folder: ' + $outDir)
    Start-Process -FilePath explorer.exe -ArgumentList ('"' + $outDir + '"')
  } else {
    if (Test-Path -LiteralPath $outDir) { Remove-Item -LiteralPath $outDir -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if ($script:workDir -and (Test-Path -LiteralPath $script:workDir)) {
    Remove-Item -LiteralPath $script:workDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  Read-Host 'Band karne ke liye Enter dabayein'
  if ($ok -eq 0) { exit 1 } else { exit 0 }
} catch {
  Fail ('Unexpected error: ' + $_.Exception.Message)
}
`;

  function utf8ToB64(text) {
    return bytesToB64(new TextEncoder().encode(String(text)));
  }

  function buildOneClickCmd(compressedB64, creds) {
    var hasEmbedded = !!(creds && creds.email && creds.password);
    var replacements = {
      "__PAYLOAD_B64__": compressedB64,
      "__EMAIL_B64__": hasEmbedded ? utf8ToB64(creds.email) : "",
      "__PASS_B64__": hasEmbedded ? utf8ToB64(creds.password) : "",
      "__API__": API_URL,
      "__LOGIN__": PORTAL_LOGIN_URL,
      "__INDEX__": INDEX_URL,
    };
    var ps = ONE_CLICK_PS_TEMPLATE;
    Object.keys(replacements).forEach(function (key) {
      ps = ps.split(key).join(replacements[key]);
    });
    var marker = "#PS-START#";
    var batch = [
      "@echo off",
      "setlocal",
      "title Leopards One-Click Bulk Fetch",
      'set "SELF=%~f0"',
      'powershell -NoProfile -Sta -ExecutionPolicy Bypass -Command "$c=[IO.File]::ReadAllText($env:SELF);$m=\'#PS-\'+ \'START#\';$i=$c.IndexOf($m);if($i -lt 0){exit 2};Invoke-Expression $c.Substring($i+10)"',
      'set "RC=%ERRORLEVEL%"',
      'if not "%RC%"=="0" (',
      '  echo.',
      '  echo One-click fetch failed or was cancelled. Error code: %RC%',
      ')',
      'exit /b %RC%',
      marker,
      ""
    ].join("\r\n");
    return batch + ps;
  }

  async function downloadRunner(useLoginCreds, oneClick) {
    var opts = readOptions();
    var isLoginTab = !!useLoginCreds || !!oneClick;
    var msgEl = isLoginTab ? setLoginMsg : setMsg;
    if (!opts.types.length) {
      msgEl("Kam az kam ek request type (Type 4 ya Type 5) select karein.", "err");
      return;
    }
    var creds = null;
    if (isLoginTab) {
      creds = readCredentials();
      if (oneClick) {
        var hasEmail = !!creds.email, hasPass = !!creds.password;
        if (hasEmail !== hasPass) {
          setLoginMsg("Email aur Password dono likhein, ya dono khali chhorne dein — khali chhodne par .cmd double-click par login window khud poochhega.", "err");
          if (!creds.email && $("leopardsLoginEmail")) $("leopardsLoginEmail").focus();
          else if (!creds.password && $("leopardsLoginPassword")) $("leopardsLoginPassword").focus();
          return;
        }
        if (hasEmail && !looksLikeEmail(creds.email)) {
          setLoginMsg("Leopards Email Address sahi likhein (jaise name@company.com) — portal username accept nahi karta.", "err");
          if ($("leopardsLoginEmail")) $("leopardsLoginEmail").focus();
          return;
        }
        if (hasEmail) saveStoredLogin();
      } else {
        if (!creds.email || !creds.password) {
          setLoginMsg("Leopards Email Address aur Password dono likhein, phir Auto-Login Runner (.js) banayein.", "err");
          if (!creds.email && $("leopardsLoginEmail")) $("leopardsLoginEmail").focus();
          else if ($("leopardsLoginPassword")) $("leopardsLoginPassword").focus();
          return;
        }
        if (!looksLikeEmail(creds.email)) {
          setLoginMsg("Leopards Email Address sahi likhein (jaise name@company.com) — portal username accept nahi karta.", "err");
          if ($("leopardsLoginEmail")) $("leopardsLoginEmail").focus();
          return;
        }
        saveStoredLogin();
      }
    }
    invalidateValues();
    var values = getValues(opts.scope);
    if (!values.length) {
      msgEl("Column C me koi value nahi mili.", "err");
      return;
    }
    var btn = oneClick ? $("leopardsOneClickBtn") : (isLoginTab ? $("leopardsAutoRunnerBtn") : $("leopardsRunnerBtn"));
    if (btn) btn.disabled = true;
    msgEl(oneClick ? "One-Click Fetcher (.cmd) ban raha hai…" : "Runner script ban raha hai…", "");
    try {
      var built = buildChunkStrings(values, opts.chunkSize);
      var payload = {
        chunks: built.chunks,
        counts: built.counts,
        from: opts.from,
        to: opts.to,
        types: opts.types.map(function (t) { return { type: t.type, slidervalues: t.slidervalues, label: t.label, fileTag: t.fileTag || t.type }; }),
      };
      var json = JSON.stringify(payload);
      var b64 = await gzipBase64(json);
      if (oneClick && !b64) throw new Error("Is browser me gzip support nahi — Chrome ya Edge me try karein.");
      var content = oneClick ? buildOneClickCmd(b64, creds) : buildRunnerScript(json, b64, creds);
      var blob = new Blob([content], { type: oneClick ? "application/octet-stream" : "text/javascript;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var fileName = oneClick ? "Leopards-OneClick.cmd" : (creds ? "leopards-auto-login-runner.js" : "leopards-bulk-runner.js");
      trigDownloadUrl(url, fileName);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 60000);
      state.chunks = built.chunks;
      state.counts = built.counts;
      state.opts = opts;
      var reqCount = built.chunks.length * opts.types.length;
      if (oneClick) {
        var loginHint = (creds && creds.email && creds.password)
          ? "pehle aap ke Email/Password se login karega (fail hone par login window khulegi jismein dobara enter kar sakte hain)"
          : "login window khud khulegi jismein Email Address aur Password enter karne hain";
        setLoginMsg("One-Click Fetcher download ho gaya (" + fmtBytes(blob.size) + ", " + fmtInt(reqCount) + " requests, " + fmtInt(built.chunks.length) + " chunk). Ab " + fileName + " ko double-click karein — " + loginHint + ", phir saari files ek naye LeopardsBulk folder me save karke folder khol dega (EMPTY / No Record Found chunks ke CNs bhi usi folder me NoRecordFound-CNs.txt me save honge). Chrome download bar me 'Keep' poochhe to Keep karein; Windows SmartScreen warning aaye to More info → Run anyway." + ((creds && creds.email && creds.password) ? " Password is file ke andar hai — kaam ke baad delete kar dein." : ""), "ok");
      } else if (creds) {
        setLoginMsg("Auto-Login Runner download ho gaya (" + fmtBytes(blob.size) + ", " + fmtInt(reqCount) + " requests). Ab Leopards portal tab (https://leopardsweb.com/leop/) kholein → F12 → Sources → Snippets → + New snippet → is file ka poora content paste → Ctrl+Enter. Script pehle aap ke Email/Password se login karegi (already logged in ho to skip) aur phir files download karegi. Agar email/password ghalat ho to runner panel me error aayega aur dobara enter karke Login & Send kar sakte hain.", "ok");
      } else {
        setMsg("Runner download ho gaya (" + fmtBytes(blob.size) + "). Ab Leopards portal tab (https://leopardsweb.com/leop/) kholein → F12 → Sources → Snippets → + New snippet → is file ka poora content paste → Ctrl+Enter. Agar login nahi hain to runner apne panel me Email/Password poochhega, phir " +
          fmtInt(reqCount) + " requests same-origin session ke sath bhej kar files download karega.", "ok");
      }
    } catch (err) {
      msgEl((oneClick ? "One-Click Fetcher fail: " : "Runner script fail: ") + (err && err.message ? err.message : String(err)), "err");
    } finally {
      var values2 = getValues(opts.scope);
      var canRun = values2.length > 0 && opts.types.length > 0 && !state.running;
      if ($("leopardsRunnerBtn")) $("leopardsRunnerBtn").disabled = !canRun;
      if ($("leopardsAutoRunnerBtn")) $("leopardsAutoRunnerBtn").disabled = !canRun;
      if ($("leopardsOneClickBtn")) $("leopardsOneClickBtn").disabled = !canRun;
    }
  }

  /* ============================================================
   * Modal open / close / wiring
   * ============================================================ */
  function openModalLf() {
    var modal = $("leopardsModal");
    if (!modal) return;
    invalidateValues();
    cleanupDownloads();
    state.results = [];
    state.running = false;
    state.aborted = false;
    state.abort = null;
    setInputsDisabled(false);
    var wrap = $("leopardsProgressWrap");
    if (wrap) wrap.hidden = true;
    renderResults();
    updateProgress(0, 0);
    setMsg("", "");
    setLoginMsg("", "");
    switchTab("fetch");
    var fromEl = $("leopardsFrom");
    var toEl = $("leopardsTo");
    if (fromEl && !fromEl.value) fromEl.value = todayYmd();
    if (toEl && !toEl.value) toEl.value = todayYmd();
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    updateSummary();
  }

  function closeModalLf() {
    var modal = $("leopardsModal");
    if (!modal || modal.hidden) return;
    if (state.running) stopRun();
    modal.hidden = true;
    if (!document.querySelector(".modal-backdrop:not([hidden])")) document.body.style.overflow = "";
    if (!state.running) cleanupDownloads();
    var rem = $("leopardsLoginRemember");
    if ((!rem || !rem.checked) && $("leopardsLoginPassword")) $("leopardsLoginPassword").value = "";
  }

  function init() {
    var modal = $("leopardsModal");
    if (!modal) return;
    document.querySelectorAll("[data-leopards-fetch]").forEach(function (btn) {
      btn.addEventListener("click", openModalLf);
    });
    var closeIds = ["leopardsClose", "leopardsCancel"];
    closeIds.forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("click", closeModalLf);
    });
    modal.addEventListener("click", function (e) {
      if (e.target === modal) closeModalLf();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !modal.hidden) {
        e.preventDefault();
        closeModalLf();
      }
    });
    ["leopardsScope", "leopardsFrom", "leopardsTo", "leopardsType4", "leopardsType5"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("change", updateSummary);
    });
    var chunkEl = $("leopardsChunkSize");
    if (chunkEl) {
      chunkEl.addEventListener("change", function () {
        var v = Math.floor(Number(chunkEl.value) || 0);
        if (v < 1) v = MAX_CHUNK;
        if (v > MAX_CHUNK) v = MAX_CHUNK;
        chunkEl.value = String(v);
        updateSummary();
      });
      chunkEl.addEventListener("input", updateSummary);
    }
    var goBtn = $("leopardsGoBtn");
    if (goBtn) goBtn.addEventListener("click", runRequests);
    var stopBtn = $("leopardsStopBtn");
    if (stopBtn) stopBtn.addEventListener("click", stopRun);
    var onLeopards = isLeopardsOrigin();
    var corsBanner = $("leopardsCorsBanner");
    if (corsBanner) corsBanner.hidden = onLeopards;
    var goAction = $("leopardsGoBtn");
    if (goAction && !onLeopards) goAction.hidden = true;
    var runnerBtn = $("leopardsRunnerBtn");
    if (runnerBtn) {
      if (!onLeopards) {
        runnerBtn.classList.remove("btn-ghost");
        runnerBtn.classList.add("btn-primary");
      }
      runnerBtn.addEventListener("click", function () { downloadRunner(false); });
    }
    var autoRunnerBtn = $("leopardsAutoRunnerBtn");
    if (autoRunnerBtn) autoRunnerBtn.addEventListener("click", function () { downloadRunner(true, false); });
    var oneClickBtn = $("leopardsOneClickBtn");
    if (oneClickBtn) oneClickBtn.addEventListener("click", function () { downloadRunner(true, true); });
    document.querySelectorAll("[data-leopards-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () { switchTab(btn.getAttribute("data-leopards-tab")); });
    });
    var showBtn = $("leopardsLoginShow");
    if (showBtn) {
      showBtn.addEventListener("click", function () {
        var pw = $("leopardsLoginPassword");
        if (!pw) return;
        var show = pw.type === "password";
        pw.type = show ? "text" : "password";
        showBtn.setAttribute("aria-pressed", show ? "true" : "false");
        showBtn.textContent = show ? "🙈" : "👁";
      });
    }
    var remEl = $("leopardsLoginRemember");
    if (remEl) remEl.addEventListener("change", saveStoredLogin);
    ["leopardsLoginEmail", "leopardsLoginPassword"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", function () {
        if ($("leopardsLoginRemember") && $("leopardsLoginRemember").checked) saveStoredLogin();
      });
    });
    var stored = loadStoredLogin();
    if (stored) {
      if ($("leopardsLoginEmail")) $("leopardsLoginEmail").value = stored.email || "";
      if ($("leopardsLoginPassword")) $("leopardsLoginPassword").value = stored.password || "";
      if (remEl) remEl.checked = true;
    }
    var fromEl = $("leopardsFrom");
    var toEl = $("leopardsTo");
    if (fromEl && !fromEl.value) fromEl.value = todayYmd();
    if (toEl && !toEl.value) toEl.value = todayYmd();
  }

  window.HubLeopardsFetch = {
    open: openModalLf,
    close: closeModalLf,
    collectValues: collectValues,
    buildFormData: buildFormData,
    getState: function () { return state; },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

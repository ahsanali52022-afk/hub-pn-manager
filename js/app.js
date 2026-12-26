/* Hub PN COD Manager — client-side data management */
(function () {
  "use strict";

  const SUMMARY = window.HUB_SUMMARY || {};
  const RAW = window.HUB_RECORDS_RAW || { cols: [], rows: [] };
  const STORAGE_KEY = "hubpn.changes.v1";

  const EXPORT_FIELDS = [
    ["cn", "CN#"], ["origin", "Origin"], ["destination", "Destination"],
    ["bookingDate", "Booking Date"], ["amount", "COD Amount"], ["depositReceived", "Deposit Received"],
    ["brand", "Brands"], ["client", "Client"], ["status", "C.Status"], ["finalStatus", "Final Status"],
    ["pickDate", "Pick Date"], ["pickMonth", "Pick Month"], ["year", "Year"],
    ["ageing", "Ageing"], ["pnAging", "PN Aging"], ["type", "Type"],
    ["companyAcc", "Company Acc.#"], ["city", "City"], ["courierCode", "CourierCode"],
    ["courier", "Courier"], ["bagNo", "BagNo"], ["remarks", "Remarks"],
    ["remarks2", "Remarks 2"], ["finalRemarks", "Final Remarks"], ["sr", "Sr#"],
  ];

  const STANDARD_STATUSES = ["AC", "AR", "DC", "DP", "FW", "IT", "NR", "PN", "RC", "RO", "SP"];
  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const IMPORT_ALIASES = {};
  EXPORT_FIELDS.forEach(([k, h]) => { IMPORT_ALIASES[h.toLowerCase()] = k; });
  Object.assign(IMPORT_ALIASES, {
    "cn": "cn", "cn#,": "cn", "cn#": "cn", "sr": "sr", "sr#": "sr",
    "origin": "origin", "destination": "destination", "bookingdate": "bookingDate",
    "amount": "amount", "codamount": "amount", "cod amount": "amount",
    "depositreceived": "depositReceived", "deposit received": "depositReceived",
    "brand": "brand", "brands": "brand", "client": "client", "status": "status",
    "c.status": "status", "c.status ": "status", "finalstatus": "finalStatus",
    "final status": "finalStatus", "pickdate": "pickDate", "pick date": "pickDate",
    "pickmonth": "pickMonth", "pick month": "pickMonth", "year": "year",
    "ageing": "ageing", "aging": "ageing", "pnaging": "pnAging", "pn aging": "pnAging",
    "type": "type", "companyacc": "companyAcc", "company acc.#": "companyAcc",
    "companyacc#": "companyAcc", "city": "city", "c .city": "city",
    "couriercode": "courierCode", "courier": "courier", "bagno": "bagNo",
    "bag no": "bagNo", "remarks": "remarks", "remarks2": "remarks2",
    "remarks 2": "remarks2", "finalremarks": "finalRemarks", "final remarks": "finalRemarks",
  });

  const STATUS_COLORS = {
    NR: "#6366f1", AC: "#0ea5e9", RO: "#ef4444", IT: "#14b8a6", PN: "#f59e0b",
    AR: "#22c55e", DP: "#f97316", FW: "#ec4899", DC: "#64748b", SP: "#a855f7",
    RC: "#94a3b8", "(blank)": "#cbd5e1", "#N/A": "#cbd5e1",
  };

  const state = {
    base: [],
    baseIds: new Set(),
    records: [],
    changes: { upserts: {}, deleted: [] },
    searchIndex: new Map(),
    page: 1,
    pageSize: 25,
    editingId: null,
    hubMonthSort: { key: "Grand Total", dir: "desc" },
    hubStatusSort: { key: "Grand Total", dir: "desc" },
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const fmt = (n) => (Number(n) || 0).toLocaleString("en-US");
  const compact = (n) => {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
    return fmt(n);
  };
  const esc = (v) => String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  /* ---------- data & storage (base dataset + small local delta) ---------- */
  function hydrateBase() {
    state.base = (RAW.rows || []).map((row) => {
      const rec = {};
      (RAW.cols || []).forEach((c, i) => { rec[c] = row[i] == null ? null : row[i]; });
      if (rec.cn != null) rec.cn = String(rec.cn);
      rec.id = rec.cn;
      return rec;
    });
    state.baseIds = new Set(state.base.map((r) => r.id));
  }

  function loadChanges() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && typeof d === "object") {
          return {
            upserts: d.upserts && typeof d.upserts === "object" ? d.upserts : {},
            deleted: Array.isArray(d.deleted) ? d.deleted : [],
          };
        }
      }
    } catch (e) { /* ignore corrupt storage */ }
    return { upserts: {}, deleted: [] };
  }

  function applyChanges() {
    const { upserts, deleted } = state.changes;
    const deletedSet = new Set(deleted);
    const out = [];
    for (const rec of state.base) {
      if (deletedSet.has(rec.id)) continue;
      out.push(upserts[rec.id] ? { ...rec, ...upserts[rec.id], id: rec.id } : rec);
    }
    Object.keys(upserts).forEach((id) => {
      if (!state.baseIds.has(id) && !deletedSet.has(id)) {
        const r = upserts[id];
        out.push({ ...r, id: r.cn || id });
      }
    });
    // newest Sr first, blanks last
    out.sort((a, b) => (Number(b.sr) || 0) - (Number(a.sr) || 0));
    state.records = out;
    rebuildIndex();
  }

  function rebuildIndex() {
    const map = new Map();
    for (const r of state.records) {
      const hay = [r.cn, r.origin, r.destination, r.brand, r.client, r.status, r.finalStatus,
        r.pickMonth, r.year, r.type, r.pnAging, r.remarks, r.remarks2, r.finalRemarks,
        r.city, r.courier, r.bagNo, r.companyAcc, r.bookingDate, r.pickDate].join(" ").toLowerCase();
      map.set(r.id, hay);
    }
    state.searchIndex = map;
  }

  function persist() {
    try {
      const { upserts, deleted } = state.changes;
      if (!Object.keys(upserts).length && !deleted.length) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify({ upserts, deleted }));
      return true;
    } catch (e) {
      toast("Browser storage full — Export backup first, then reset or import smaller file.");
      return false;
    }
  }

  function hasLocalEdits() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      return !!(d && ((d.upserts && Object.keys(d.upserts).length) || (d.deleted && d.deleted.length)));
    } catch (e) { return false; }
  }

  function toast(msg, ms = 2400) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  /* ---------- tabs ---------- */
  function switchView(name) {
    $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
    if (name === "shipments") renderRecordsTable();
    if (name === "data") renderKpis();
  }

  function initTabs() {
    $$(".tab").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));
  }

  /* ---------- KPIs ---------- */
  function renderKpis() {
    const grand = (SUMMARY.grandTotals || {}).monthly || {};
    const total = grand["Grand Total"] || 0;
    const hubs = (SUMMARY.hubs || []).length;
    const top = (SUMMARY.hubs || [])[0];
    const years = Array.from(new Set(state.records.map((r) => r.year).filter(Boolean))).sort();

    $("#kpiTotal").textContent = fmt(total);
    const months = SUMMARY.months || [];
    $("#kpiTotalNote").textContent = `Jan–Dec ${months.length ? (months[0].split("-")[1] || "") : ""} · hub PN pivot`;

    $("#kpiHubs").textContent = fmt(hubs);
    $("#kpiTopHub").textContent = top ? top.hub : "—";
    $("#kpiTopHubNote").textContent = top ? `${fmt(top["Grand Total"])} shipments` : "—";
    $("#kpiRecords").textContent = fmt(state.records.length);
    $("#kpiRecordsNote").textContent = (years.length ? `Years ${years[0]}–${years[years.length - 1]}` : "Shipment records") +
      (hasLocalEdits() ? " · locally edited" : "");

    $("#subtitle").textContent = `Master Hub PN data · ${SUMMARY.sourceFile || ""}`;
    $("#footerSource").textContent = `Source: ${SUMMARY.sourceFile || "master hub pn 10-oct-26.xlsx"}`;
    $("#footerMeta").textContent = `Generated ${SUMMARY.generatedAt || ""}`;
  }

  /* ---------- dashboard charts ---------- */
  function renderMonthChart() {
    const months = SUMMARY.months || [];
    const grand = (SUMMARY.grandTotals || {}).monthly || {};
    const values = months.map((m) => Number(grand[m]) || 0);
    const max = Math.max(...values, 1);
    const html = `<div class="bar-chart">` + months.map((m, i) => {
      const short = m.split("-")[0].slice(0, 3);
      const h = Math.max(3, Math.round((values[i] / max) * 100));
      return `<div class="bar-col" title="${esc(m)}: ${fmt(values[i])}">
        <span class="bar-val">${compact(values[i])}</span>
        <div class="bar" style="height:${h}%"></div>
        <span class="bar-label">${esc(short)}</span>
      </div>`;
    }).join("") + `</div>`;
    $("#monthChart").innerHTML = html;
  }

  function renderStatusDonut() {
    const grand = (SUMMARY.grandTotals || {}).status || {};
    const statuses = SUMMARY.statuses || [];
    const items = statuses
      .map((s) => ({ name: s, value: Number(grand[s]) || 0 }))
      .filter((d) => d.value > 0)
      .sort((a, b) => b.value - a.value);
    const total = items.reduce((a, b) => a + b.value, 0) || 1;
    const r = 68, c = 2 * Math.PI * r;
    let offset = 0;
    const segs = items.map((d) => {
      const len = (d.value / total) * c;
      const color = STATUS_COLORS[d.name] || "#64748b";
      const seg = `<circle cx="90" cy="90" r="${r}" fill="none" stroke="${color}" stroke-width="26"
        stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}"
        stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 90 90)">
        <title>${esc(d.name)}: ${fmt(d.value)}</title></circle>`;
      offset += len;
      return seg;
    }).join("");
    $("#statusDonut").innerHTML = `
      <svg viewBox="0 0 180 180" width="180" height="180" aria-label="Status breakdown">
        <circle cx="90" cy="90" r="${r}" fill="none" stroke="#eef2f7" stroke-width="26"></circle>
        ${segs}
      </svg>
      <div class="donut-center"><strong>${compact(total)}</strong><span>Total CN</span></div>`;

    $("#statusLegend").innerHTML = items.map((d) => `
      <div class="legend-item">
        <span class="legend-dot" style="background:${STATUS_COLORS[d.name] || "#64748b"}"></span>
        <span>${esc(d.name)}</span>
        <b>${fmt(d.value)}</b>
        <span class="muted">${((d.value / total) * 100).toFixed(1)}%</span>
      </div>`).join("");
  }

  function renderTopHubsChart() {
    const hubs = (SUMMARY.hubs || []).slice(0, 10);
    const max = Math.max(...hubs.map((h) => Number(h["Grand Total"]) || 0), 1);
    $("#topHubsChart").innerHTML = `<div class="hbar-list">` + hubs.map((h) => {
      const v = Number(h["Grand Total"]) || 0;
      return `<div class="hbar-row" title="${esc(h.hub)}: ${fmt(v)}">
        <span class="hbar-name">${esc(h.hub)}</span>
        <div class="hbar-track"><div class="hbar-fill" style="width:${Math.max(2, (v / max) * 100)}%"></div></div>
        <span class="hbar-val">${fmt(v)}</span>
      </div>`;
    }).join("") + `</div>`;
  }

  function heatBg(value, max) {
    if (!value || !max) return "transparent";
    const ratio = value / max;
    const alpha = 0.05 + ratio * 0.55;
    return `rgba(79, 70, 229, ${alpha.toFixed(2)})`;
  }

  function renderHubMonthTable() {
    const months = SUMMARY.months || [];
    const q = ($("#hubSearch").value || "").toLowerCase().trim();
    const rows = (SUMMARY.hubs || []).filter((r) => !q || r.hub.toLowerCase().includes(q));
    const sort = state.hubMonthSort;
    const sorted = [...rows].sort((a, b) => {
      if (sort.key === "hub") return sort.dir === "asc" ? a.hub.localeCompare(b.hub) : b.hub.localeCompare(a.hub);
      const av = a[sort.key] ?? 0, bv = b[sort.key] ?? 0;
      return sort.dir === "asc" ? av - bv : bv - av;
    });
    const colMax = {};
    months.forEach((m) => { colMax[m] = Math.max(...rows.map((r) => Number(r[m]) || 0), 1); });
    colMax["Grand Total"] = Math.max(...rows.map((r) => Number(r["Grand Total"]) || 0), 1);

    const arrow = (key) => sort.key === key ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
    const thead = `<tr>
      <th class="sticky-col sortable" data-key="hub">Hub${arrow("hub")}</th>
      ${months.map((m) => `<th class="num sortable" data-key="${esc(m)}" title="${esc(m)}">${esc(m.split("-")[0].slice(0, 3))}-${esc((m.split("-")[1] || "").slice(2))}${arrow(m)}</th>`).join("")}
      <th class="num sortable" data-key="Grand Total">Total${arrow("Grand Total")}</th>
    </tr>`;
    const tbody = sorted.map((r) => `<tr>
      <td class="sticky-col">${esc(r.hub)}</td>
      ${months.map((m) => {
        const v = Number(r[m]) || 0;
        return `<td class="hm" style="background:${heatBg(v, colMax[m])}" title="${esc(r.hub)} · ${esc(m)}: ${fmt(v)}">${v ? fmt(v) : "–"}</td>`;
      }).join("")}
      <td class="hm" style="background:${heatBg(Number(r["Grand Total"]) || 0, colMax["Grand Total"])};font-weight:800">${fmt(r["Grand Total"])}</td>
    </tr>`).join("");

    const totalRow = (SUMMARY.grandTotals || {}).monthly || {};
    const tfoot = !q || "grand total".includes(q) ? `<tr class="total-row">
        <td class="sticky-col">Grand Total</td>
        ${months.map((m) => `<td class="hm">${fmt(totalRow[m])}</td>`).join("")}
        <td class="hm">${fmt(totalRow["Grand Total"])}</td>
      </tr>` : "";

    const table = $("#hubMonthTable");
    table.querySelector("thead").innerHTML = thead;
    table.querySelector("tbody").innerHTML = (tbody || `<tr><td class="empty" colspan="${months.length + 2}">No hubs match search</td></tr>`) + tfoot;
    table.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
      const key = th.dataset.key;
      if (state.hubMonthSort.key === key) state.hubMonthSort.dir = state.hubMonthSort.dir === "asc" ? "desc" : "asc";
      else state.hubMonthSort = { key, dir: key === "hub" ? "asc" : "desc" };
      renderHubMonthTable();
    }));
  }

  function renderHubStatusTable() {
    const statuses = SUMMARY.statuses || [];
    const q = ($("#matrixSearch").value || "").toLowerCase().trim();
    const rows = (SUMMARY.statusesByHub || []).filter((r) => !q || r.hub.toLowerCase().includes(q));
    const sort = state.hubStatusSort;
    const sorted = [...rows].sort((a, b) => {
      if (sort.key === "hub") return sort.dir === "asc" ? a.hub.localeCompare(b.hub) : b.hub.localeCompare(a.hub);
      const av = a[sort.key] ?? 0, bv = b[sort.key] ?? 0;
      return sort.dir === "asc" ? av - bv : bv - av;
    });
    const colMax = {};
    statuses.forEach((s) => { colMax[s] = Math.max(...rows.map((r) => Number(r[s]) || 0), 1); });
    colMax["Grand Total"] = Math.max(...rows.map((r) => Number(r["Grand Total"]) || 0), 1);

    const arrow = (key) => sort.key === key ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
    const thead = `<tr>
      <th class="sticky-col sortable" data-key="hub">Hub${arrow("hub")}</th>
      ${statuses.map((s) => `<th class="num sortable" data-key="${esc(s)}" title="${esc(s)}">${esc(s)}${arrow(s)}</th>`).join("")}
      <th class="num sortable" data-key="Grand Total">Total${arrow("Grand Total")}</th>
    </tr>`;
    const tbody = sorted.map((r) => `<tr>
      <td class="sticky-col">${esc(r.hub)}</td>
      ${statuses.map((s) => {
        const v = Number(r[s]) || 0;
        return `<td class="hm" style="background:${heatBg(v, colMax[s])}" title="${esc(r.hub)} · ${esc(s)}: ${fmt(v)}">${v ? fmt(v) : "–"}</td>`;
      }).join("")}
      <td class="hm" style="background:${heatBg(Number(r["Grand Total"]) || 0, colMax["Grand Total"])};font-weight:800">${fmt(r["Grand Total"])}</td>
    </tr>`).join("");

    const totalRow = (SUMMARY.grandTotals || {}).status || {};
    const tfoot = !q || "grand total".includes(q) ? `<tr class="total-row">
        <td class="sticky-col">Grand Total</td>
        ${statuses.map((s) => `<td class="hm">${fmt(totalRow[s])}</td>`).join("")}
        <td class="hm">${fmt(totalRow["Grand Total"])}</td>
      </tr>` : "";

    const table = $("#hubStatusTable");
    table.querySelector("thead").innerHTML = thead;
    table.querySelector("tbody").innerHTML = (tbody || `<tr><td class="empty" colspan="${statuses.length + 2}">No hubs match search</td></tr>`) + tfoot;
    table.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
      const key = th.dataset.key;
      if (state.hubStatusSort.key === key) state.hubStatusSort.dir = state.hubStatusSort.dir === "asc" ? "desc" : "asc";
      else state.hubStatusSort = { key, dir: key === "hub" ? "asc" : "desc" };
      renderHubStatusTable();
    }));
  }

  /* ---------- shipment filters / table ---------- */
  function monthKey(m) {
    const parts = String(m || "").split("-");
    const mi = MONTH_NAMES.indexOf(parts[0]);
    return (Number(parts[1]) || 0) * 12 + (mi < 0 ? 0 : mi);
  }

  function uniqueValues(records, key) {
    const set = new Set();
    for (const r of records) {
      const v = r[key];
      if (v != null && v !== "") set.add(String(v));
    }
    return Array.from(set);
  }

  function fillSelect(sel, values, placeholder) {
    const el = $(sel);
    if (!el) return;
    const current = el.value;
    el.innerHTML = `<option value="">${esc(placeholder)}</option>` +
      values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
    if (values.map(String).includes(current)) el.value = current;
  }

  function refreshFilterOptions() {
    const recs = state.records;
    const statuses = Array.from(new Set([...uniqueValues(recs, "status"), ...STANDARD_STATUSES]));
    fillSelect("#fStatus", statuses, "All Status");
    fillSelect("#fOrigin", uniqueValues(recs, "origin").sort((a, b) => a.localeCompare(b)), "All Origin");
    fillSelect("#fDestination", uniqueValues(recs, "destination").sort((a, b) => a.localeCompare(b)), "All Destination");
    fillSelect("#fBrand", uniqueValues(recs, "brand").sort((a, b) => a.localeCompare(b)), "All Brands");
    fillSelect("#fClient", uniqueValues(recs, "client").sort((a, b) => a.localeCompare(b)), "All Clients");
    fillSelect("#fYear", uniqueValues(recs, "year").sort().reverse(), "All Years");
    fillSelect("#fMonth", uniqueValues(recs, "pickMonth").sort((a, b) => monthKey(b) - monthKey(a)), "All Pick Months");
    fillSelect("#fType", uniqueValues(recs, "type").sort(), "All Types");

    const dl = $("#originList");
    if (dl) dl.innerHTML = uniqueValues(recs, "origin").sort().map((v) => `<option value="${esc(v)}"></option>`).join("");
  }

  function filteredRecords() {
    const q = ($("#fSearch").value || "").toLowerCase().trim();
    const f = {
      status: $("#fStatus").value, origin: $("#fOrigin").value, destination: $("#fDestination").value,
      brand: $("#fBrand").value, client: $("#fClient").value, year: $("#fYear").value,
      pickMonth: $("#fMonth").value, type: $("#fType").value,
    };
    return state.records.filter((r) => {
      if (f.status && String(r.status || "") !== f.status) return false;
      if (f.origin && String(r.origin || "") !== f.origin) return false;
      if (f.destination && String(r.destination || "") !== f.destination) return false;
      if (f.brand && String(r.brand || "") !== f.brand) return false;
      if (f.client && String(r.client || "") !== f.client) return false;
      if (f.year && String(r.year || "") !== f.year) return false;
      if (f.pickMonth && String(r.pickMonth || "") !== f.pickMonth) return false;
      if (f.type && String(r.type || "") !== f.type) return false;
      if (q && !(state.searchIndex.get(r.id) || "").includes(q)) return false;
      return true;
    });
  }

  function renderRecordsTable() {
    const rows = filteredRecords();
    const totalPages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    const start = (state.page - 1) * state.pageSize;
    const pageRows = rows.slice(start, start + state.pageSize);

    const tbody = $("#recordsTable tbody");
    if (!pageRows.length) {
      tbody.innerHTML = `<tr><td class="empty" colspan="14">No records found. Filters change karein ya naya record add karein.</td></tr>`;
    } else {
      tbody.innerHTML = pageRows.map((r) => `<tr>
          <td><strong>${esc(r.cn)}</strong></td>
          <td>${esc(r.origin || "—")}</td>
          <td>${esc(r.destination || "—")}</td>
          <td>${esc(r.bookingDate || "—")}</td>
          <td class="num">${r.amount ? fmt(r.amount) : "—"}</td>
          <td>${esc(r.brand || "—")}</td>
          <td>${esc(r.client || "—")}</td>
          <td>${r.status ? `<span class="badge badge-${esc(r.status)}">${esc(r.status)}</span>` : "—"}</td>
          <td>${esc(r.pickMonth || "—")}</td>
          <td class="num">${r.ageing != null ? esc(r.ageing) : "—"}</td>
          <td>${r.pnAging ? `<span class="badge">${esc(r.pnAging)}</span>` : "—"}</td>
          <td>${esc(r.type || "—")}</td>
          <td>${esc(r.pickDate || "—")}</td>
          <td>
            <div class="row-actions">
              <button class="icon-btn" data-edit="${esc(r.id)}">Edit</button>
              <button class="icon-btn danger" data-del="${esc(r.id)}">Del</button>
            </div>
          </td>
        </tr>`).join("");
    }

    $("#pageInfo").textContent = `Showing ${rows.length ? start + 1 : 0}–${Math.min(start + state.pageSize, rows.length)} of ${fmt(rows.length)} records (${fmt(state.records.length)} total)`;
    $("#pageNum").textContent = `${state.page} / ${totalPages}`;
    $("#prevPage").disabled = state.page <= 1;
    $("#nextPage").disabled = state.page >= totalPages;
    $("#recordsMeta").textContent = `${fmt(state.records.length)} shipment records · ${fmt(rows.length)} match current filters`;

    tbody.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => openModal(b.dataset.edit)));
    tbody.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => deleteRecord(b.dataset.del)));
  }

  function deleteRecord(id) {
    const rec = state.records.find((r) => r.id === id);
    if (!rec) return;
    if (!confirm(`Delete record ${rec.cn}? Local changes me se hat jayega (original data "Reset" se wapis aa sakta hai).`)) return;
    delete state.changes.upserts[id];
    if (state.baseIds.has(id) && !state.changes.deleted.includes(id)) state.changes.deleted.push(id);
    if (!persist()) { /* keep change in memory anyway */ }
    applyChanges();
    refreshFilterOptions();
    renderAll();
    toast(`Record ${rec.cn} deleted`);
  }

  /* ---------- modal ---------- */
  function openModal(id) {
    const form = $("#recordForm");
    form.reset();
    const rec = id ? state.records.find((r) => r.id === id) : null;
    state.editingId = rec ? rec.id : null;
    $("#modalTitle").textContent = rec ? `Edit Record · ${rec.cn}` : "Add Record";
    const data = rec || { type: "Forward" };
    EXPORT_FIELDS.forEach(([key]) => {
      const el = form.elements[key];
      if (!el) return;
      el.value = data[key] ?? "";
    });
    form.elements.cn.readOnly = !!rec;
    if (!rec) {
      form.elements.year.value = String(new Date().getFullYear());
    }
    $("#modalBackdrop").hidden = false;
    setTimeout(() => { const f = form.elements.cn; if (f && !rec) f.focus(); }, 30);
  }

  function closeModal() {
    $("#modalBackdrop").hidden = true;
    state.editingId = null;
  }

  function saveForm(e) {
    e.preventDefault();
    const form = e.target;
    const data = {};
    EXPORT_FIELDS.forEach(([key]) => {
      const el = form.elements[key];
      if (!el) return;
      let v = String(el.value || "").trim();
      if (key === "amount" || key === "ageing") v = v === "" ? null : Number(v);
      data[key] = v === "" ? null : v;
    });
    if (!data.cn) return;
    data.cn = String(data.cn).replace(/,$/, "");
    data.id = data.cn;

    const existing = state.editingId ? state.records.find((r) => r.id === state.editingId) : null;
    if (!existing && state.records.some((r) => r.id === data.id)) {
      if (!confirm(`CN ${data.cn} pehle se exist karta hai. Replace karna hai?`)) return;
    }

    let merged;
    if (existing) {
      // CN change is disabled in edit mode; keep original id
      merged = { ...existing, ...data, id: existing.id, cn: existing.cn };
    } else {
      const maxSr = state.base.reduce((m, r) => Math.max(m, Number(r.sr) || 0), 0);
      const maxSrNew = Object.values(state.changes.upserts).reduce((m, r) => Math.max(m, Number(r.sr) || 0), maxSr);
      merged = { ...data, id: data.cn, cn: data.cn, sr: maxSrNew + 1, source: "local" };
    }
    state.changes.upserts[merged.id] = merged;
    state.changes.deleted = state.changes.deleted.filter((x) => x !== merged.id);
    persist();
    closeModal();
    applyChanges();
    refreshFilterOptions();
    renderAll();
    toast(existing ? "Record updated" : "Record added");
  }

  /* ---------- CSV helpers ---------- */
  function csvEscape(v) {
    if (v == null) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function recordsToCsv(records) {
    const head = EXPORT_FIELDS.map(([, h]) => csvEscape(h)).join(",");
    const lines = records.map((r) => EXPORT_FIELDS.map(([k]) => csvEscape(r[k])).join(","));
    return "\uFEFF" + head + "\r\n" + lines.join("\r\n") + "\r\n";
  }

  function summaryToCsv() {
    const months = SUMMARY.months || [];
    const lines = [];
    lines.push(["Hub", ...months, "Grand Total"].map(csvEscape).join(","));
    (SUMMARY.hubs || []).forEach((r) => lines.push([r.hub, ...months.map((m) => r[m] ?? 0), r["Grand Total"] ?? 0].map(csvEscape).join(",")));
    const gt = (SUMMARY.grandTotals || {}).monthly || {};
    lines.push(["Grand Total", ...months.map((m) => gt[m] ?? 0), gt["Grand Total"] ?? 0].map(csvEscape).join(","));
    lines.push("");
    const statuses = SUMMARY.statuses || [];
    lines.push(["Hub", ...statuses, "Grand Total"].map(csvEscape).join(","));
    (SUMMARY.statusesByHub || []).forEach((r) => lines.push([r.hub, ...statuses.map((s) => r[s] ?? 0), r["Grand Total"] ?? 0].map(csvEscape).join(",")));
    const gs = (SUMMARY.grandTotals || {}).status || {};
    lines.push(["Grand Total", ...statuses.map((s) => gs[s] ?? 0), gs["Grand Total"] ?? 0].map(csvEscape).join(","));
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, "");
    const rows = [];
    let row = [], cur = "", inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; }
          else inQ = false;
        } else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.some((c) => c.trim() !== "")) rows.push(row);
        row = [];
      } else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); if (row.some((c) => c.trim() !== "")) rows.push(row); }
    return rows;
  }

  function download(filename, text, type) {
    const blob = new Blob([text], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  }

  function exportRecordsCsv() {
    download(`hub-pn-records-${stamp()}.csv`, recordsToCsv(state.records), "text/csv;charset=utf-8");
    toast("Records CSV downloaded");
  }

  function exportRecordsJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      count: state.records.length,
      records: state.records,
    };
    download(`hub-pn-backup-${stamp()}.json`, JSON.stringify(payload, null, 1), "application/json");
    toast("Backup JSON downloaded");
  }

  function exportSummaryCsv() {
    download(`hub-pn-summary-${stamp()}.csv`, summaryToCsv(), "text/csv;charset=utf-8");
    toast("Summary CSV downloaded");
  }

  function normalizeImported(rawRecords) {
    return rawRecords.map((raw) => {
      const rec = {};
      Object.keys(raw || {}).forEach((k) => {
        if (k === "id") return;
        const key = IMPORT_ALIASES[String(k).trim().toLowerCase()] || k;
        let v = raw[k];
        if (v == null) return;
        if (typeof v === "string") v = v.trim();
        rec[key] = v === "" ? null : v;
      });
      if (!rec.cn) return null;
      rec.cn = String(rec.cn).replace(/,$/, "");
      rec.id = rec.cn;
      if (rec.amount != null) rec.amount = Number(String(rec.amount).replace(/[^0-9.-]/g, "")) || 0;
      if (rec.ageing != null && rec.ageing !== "") rec.ageing = Number(String(rec.ageing).replace(/[^0-9.-]/g, "")) || 0;
      if (rec.year != null) rec.year = String(rec.year);
      return rec;
    }).filter(Boolean);
  }

  function handleImport(file) {
    const msg = $("#importMsg");
    msg.className = "msg";
    msg.textContent = "Reading file…";
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || "");
        let imported;
        if (/\.json$/i.test(file.name) || text.trim().startsWith("[")) {
          const parsed = JSON.parse(text);
          const arr = Array.isArray(parsed) ? parsed : (parsed.records || []);
          imported = normalizeImported(arr);
        } else if (text.trim().startsWith("{")) {
          const parsed = JSON.parse(text);
          imported = normalizeImported(parsed.records || []);
        } else {
          const rows = parseCsv(text);
          if (rows.length < 2) throw new Error("CSV me header ke baad koi row nahi mili");
          const head = rows[0];
          const objs = rows.slice(1).map((r) => {
            const o = {};
            head.forEach((h, i) => { o[h] = r[i] ?? ""; });
            return o;
          });
          imported = normalizeImported(objs);
        }
        if (!imported.length) throw new Error("Koi valid record nahi mila (CN# column zaroori hai)");
        if (!confirm(`Import ${imported.length} records? Matching CN# update honge, naye CN# add honge.`)) {
          msg.textContent = "Import cancelled";
          return;
        }
        const byId = new Map(state.records.map((r) => [r.id, r]));
        let added = 0, updated = 0;
        imported.forEach((rec) => {
          const existing = byId.get(rec.id);
          const merged = existing ? { ...existing, ...rec, id: existing.id } : { ...rec, source: "import" };
          if (existing) updated++; else added++;
          state.changes.upserts[rec.id] = merged;
          state.changes.deleted = state.changes.deleted.filter((x) => x !== rec.id);
        });
        const ok = persist();
        applyChanges();
        refreshFilterOptions();
        renderAll();
        msg.className = ok ? "msg ok" : "msg err";
        msg.textContent = `✓ Import complete — ${added} added, ${updated} updated${ok ? "" : " (storage full: backup export karein)"}`;
        toast(`${added} added, ${updated} updated`);
      } catch (err) {
        msg.className = "msg err";
        msg.textContent = "Import error: " + (err && err.message ? err.message : String(err));
      }
    };
    reader.onerror = () => {
      msg.className = "msg err";
      msg.textContent = "File read nahi ho saki";
    };
    reader.readAsText(file, "utf-8");
  }

  function resetData() {
    if (!confirm("Sab local edits delete kar ke original dataset wapis laayein?")) return;
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    state.changes = { upserts: {}, deleted: [] };
    applyChanges();
    refreshFilterOptions();
    renderAll();
    const msg = $("#importMsg");
    msg.className = "msg ok";
    msg.textContent = "✓ Original data restore ho gaya";
    toast("Original data restored");
  }

  /* ---------- render all / init ---------- */
  function renderAll() {
    renderKpis();
    renderMonthChart();
    renderStatusDonut();
    renderTopHubsChart();
    renderHubMonthTable();
    renderHubStatusTable();
    refreshFilterOptions();
    renderRecordsTable();
  }

  function initFilters() {
    const rerender = () => { state.page = 1; renderRecordsTable(); };
    $("#fSearch").addEventListener("input", rerender);
    ["#fStatus", "#fOrigin", "#fDestination", "#fBrand", "#fClient", "#fYear", "#fMonth", "#fType"].forEach((id) => {
      $(id).addEventListener("change", rerender);
    });
    $("#clearFiltersBtn").addEventListener("click", () => {
      $("#fSearch").value = "";
      ["#fStatus", "#fOrigin", "#fDestination", "#fBrand", "#fClient", "#fYear", "#fMonth", "#fType"].forEach((id) => { $(id).value = ""; });
      rerender();
    });
    $("#pageSize").addEventListener("change", (e) => { state.pageSize = Number(e.target.value) || 25; state.page = 1; renderRecordsTable(); });
    $("#prevPage").addEventListener("click", () => { state.page = Math.max(1, state.page - 1); renderRecordsTable(); });
    $("#nextPage").addEventListener("click", () => { state.page += 1; renderRecordsTable(); });
    $("#hubSearch").addEventListener("input", renderHubMonthTable);
    $("#matrixSearch").addEventListener("input", renderHubStatusTable);
  }

  function init() {
    state.pageSize = Number($("#pageSize").value) || 25;
    hydrateBase();
    state.changes = loadChanges();
    applyChanges();
    initTabs();
    initFilters();

    $("#addRecordBtn").addEventListener("click", () => openModal(null));
    $("#modalClose").addEventListener("click", closeModal);
    $("#modalCancel").addEventListener("click", closeModal);
    $("#modalBackdrop").addEventListener("click", (e) => { if (e.target.id === "modalBackdrop") closeModal(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modalBackdrop").hidden) closeModal(); });
    $("#recordForm").addEventListener("submit", saveForm);

    $("#exportCsvBtn").addEventListener("click", exportRecordsCsv);
    $("#exportCsvBtn2").addEventListener("click", exportRecordsCsv);
    $("#exportJsonBtn").addEventListener("click", exportRecordsJson);
    $("#exportSummaryCsvBtn").addEventListener("click", exportSummaryCsv);
    $("#resetDataBtn").addEventListener("click", resetData);
    $("#importFile").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleImport(file);
      e.target.value = "";
    });

    renderAll();
  }

  document.addEventListener("DOMContentLoaded", init);
})();

/* Hub PN Manager — UI wiring for the "all" sheet dataset (255,618 rows × 71 columns).
 * Depends on js/engine.js (window.HubEngine) and vendor/xlsx.full.min.js (optional, for Excel import/export). */
(function () {
  "use strict";

  /* ============================================================
   * Helpers
   * ============================================================ */
  const $ = (id) => document.getElementById(id);
  const tick = () => new Promise((r) => setTimeout(r, 0));

  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }
  function escAttr(v) {
    return esc(v).replace(/\r?\n/g, " ");
  }

  const fmtIntFmt = new Intl.NumberFormat("en-US");
  const fmtNumFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const fmtInt = (n) => fmtIntFmt.format(Number(n) || 0);
  const fmtNum = (n) => fmtNumFmt.format(Number(n) || 0);
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }
  function dateStamp() {
    const d = new Date();
    const p = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }
  function fmtDateTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    try {
      return d.toLocaleString("en-GB", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return d.toISOString();
    }
  }
  function colLetter(c) {
    let s = "";
    c = Number(c);
    while (c >= 0) {
      s = String.fromCharCode((c % 26) + 65) + s;
      c = Math.floor(c / 26) - 1;
    }
    return s;
  }

  /* ============================================================
   * Constants & state
   * ============================================================ */
  const ACTION_W = 92;
  const VIS_KEY = "hubpn_visible_cols_v1";
  const XLSX_ROW_LIMIT = 30000;
  const MAX_SUGGESTIONS = 60;

  const CORE_COLS = [0, 1, 5, 6, 7, 10, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 39, 45, 60, 63, 64, 65];

  const QUICK_DEFS = [
    { key: "status", sel: "qStatus", field: "status", label: "Status", allLabel: "All Status", sort: null },
    { key: "origin", sel: "qOrigin", field: "origin", label: "Origin", allLabel: "All Origin", sort: null },
    { key: "destination", sel: "qDestination", field: "destination", label: "Destination", allLabel: "All Destination", sort: null },
    { key: "month", sel: "qMonth", field: "pickMonth", label: "Pick Month", allLabel: "All Pick Months", sort: "month" },
    { key: "year", sel: "qYear", field: "year", label: "Year", allLabel: "All Years", sort: "year" },
    { key: "type", sel: "qType", field: "type", label: "TYPE", allLabel: "All TYPE", sort: null },
  ];

  const WIDTH_OVERRIDE = {
    0: 72, 1: 132, 2: 132, 3: 120, 4: 120, 5: 88, 6: 108, 7: 160, 8: 220, 9: 98,
    10: 88, 11: 124, 12: 104, 13: 150, 14: 110, 15: 68, 16: 98, 17: 88, 18: 64, 19: 66,
    20: 74, 21: 120, 22: 104, 23: 62, 24: 102, 25: 130, 26: 98, 27: 64, 28: 64, 29: 92,
    30: 92, 31: 92, 32: 72, 33: 76, 34: 78, 35: 100, 36: 88, 37: 92, 38: 52, 39: 94,
    40: 78, 41: 104, 42: 124, 43: 170, 44: 88, 45: 180, 46: 112, 47: 120, 48: 140, 49: 104,
    50: 92, 51: 150, 52: 66, 53: 104, 54: 116, 55: 116, 56: 54, 57: 100, 58: 94, 59: 68,
    60: 124, 61: 102, 62: 98, 63: 98, 64: 98, 65: 72, 66: 102, 67: 130, 68: 98, 69: 88, 70: 108,
  };

  const engine = new HubEngine();
  window.hubpnEngine = engine;
  const IDX = {};
  const state = {
    search: "",
    quick: { status: [], origin: [], destination: [], month: [], year: [], type: [] },
    colFilters: {}, // column index -> array of selected values (multi-select)
    sort: null,
    page: 1,
    pageSize: 50,
    showColFilters: false,
    visibleCols: [],
    refs: [],
  };
  const dsdvState = {
    search: "",
    year: "",
    pivot: null,
    busy: false,
    colMonth: [],
    colStatus: [],
  };
  const DSDV_STATUSES = ["DS", "DV"];
  const DSDV_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DSDV_MONTH_IDX = (() => {
    const m = {};
    for (let i = 0; i < DSDV_MONTH_NAMES.length; i++) m[DSDV_MONTH_NAMES[i].toLowerCase()] = i;
    return m;
  })();
  const dsdvFilterWidgets = {};
  let dsdvFilterWidgetsBuilt = false;

  function normVals(v) {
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
    return s === "" ? [] : [s];
  }
  function hasColFilter(c) {
    return normVals(state.colFilters[c]).length > 0;
  }
  function anyColFilters() {
    for (const k in state.colFilters) if (hasColFilter(k)) return true;
    return false;
  }

  let publishBusy = false;
  let toastTimer = null;
  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
  }

  function colWidth(c) {
    if (WIDTH_OVERRIDE[c]) return WIDTH_OVERRIDE[c];
    const h = engine.cols[c].header || "";
    return Math.min(200, Math.max(78, h.length * 7 + 46));
  }
  function colX(c) {
    return engine.cols[c].x || colLetter(c);
  }
  function hasActiveFilters() {
    if (state.search.trim()) return true;
    for (const def of QUICK_DEFS) if (normVals(state.quick[def.key]).length > 0) return true;
    return anyColFilters();
  }

  /* Fast row reader — avoids per-cell Map lookups. Returns `out` (array of strings). */
  function readRowValues(ref, out) {
    const nCols = engine.cols.length;
    if (ref < engine.nBase) {
      const ed = engine.edits.size ? engine.edits.get(ref) : undefined;
      for (let c = 0; c < nCols; c++) {
        if (ed && Object.prototype.hasOwnProperty.call(ed, c)) {
          const v = ed[c];
          out[c] = v == null ? "" : v;
        } else {
          const col = engine.cols[c];
          out[c] = col.dict[col.ids[ref]];
        }
      }
    } else {
      const lv = engine.local[ref - engine.nBase].values;
      for (let c = 0; c < nCols; c++) {
        const v = lv[c];
        out[c] = v == null ? "" : v;
      }
    }
    return out;
  }

  /* ============================================================
   * Modals
   * ============================================================ */
  function openModal(el) {
    el.hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeModal(el) {
    el.hidden = true;
    if (!document.querySelector(".modal-backdrop:not([hidden])")) document.body.style.overflow = "";
  }
  function isModalOpen(el) { return el && !el.hidden; }

  /* ============================================================
   * Table rendering
   * ============================================================ */
  function renderHead() {
    const cols = state.visibleCols;
    if (window.HubMultiSelect) window.HubMultiSelect.closeOpen();
    const cg = $("dataColgroup");
    let cgHtml = `<col style="width:${ACTION_W}px" />`;
    for (let i = 0; i < cols.length; i++) cgHtml += `<col style="width:${colWidth(cols[i])}px" />`;
    cg.innerHTML = cgHtml;

    let h1 = `<tr><th class="actions-th" style="width:${ACTION_W}px" title="Row actions">Actions</th>`;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      const col = engine.cols[c];
      const sticky = i === 0;
      const sorted = state.sort && state.sort.c === c;
      const cls = [];
      if (col.numeric) cls.push("num");
      if (sticky) cls.push("sticky-col");
      if (sorted) cls.push("sorted");
      const style = sticky ? ` style="left:${ACTION_W}px"` : "";
      const ind = sorted ? (state.sort.dir === "asc" ? "▲" : "▼") : "";
      const isFx = engine.isFormulaCol ? engine.isFormulaCol(c) : false;
      const tip = `${col.header || "(blank)"} — column ${colX(c)}${isFx ? " · live formula" : ""} · click to sort`;
      h1 += `<th class="${cls.join(" ")}" data-col="${c}"${style} title="${escAttr(tip)}">` +
        `<div class="th-inner"><span class="th-text">${esc(col.header || "(blank)")}</span>` +
        `<span class="th-col">${esc(colX(c))}</span>` +
        (isFx ? `<span class="th-fx" title="Live formula column">ƒ</span>` : "") +
        (ind ? `<span class="sort-ind">${ind}</span>` : "") +
        `</div></th>`;
    }
    h1 += "</tr>";

    let h2 = "";
    if (state.showColFilters) {
      const anyColFilter = anyColFilters();
      h2 = `<tr class="filter-row"><th class="actions-th">` +
        `<button type="button" class="icon-btn" id="clrColFilters" title="Clear column filters"${anyColFilter ? "" : " hidden"}>Clear</button>` +
        `</th>`;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        const sticky = i === 0;
        const style = sticky ? ` style="left:${ACTION_W}px"` : "";
        h2 += `<th class="${sticky ? "sticky-col" : ""}" data-col="${c}"${style}>` +
          `<div class="ms ms-header" data-head-ms="${c}"></div>` +
          `</th>`;
      }
      h2 += "</tr>";
    }
    $("dataThead").innerHTML = h1 + h2;
    if (state.showColFilters) initHeadFilterWidgets();
  }

  /* Multi-select dropdown filters in the table header row (all columns). */
  function columnHasBlank(c) {
    const col = engine.cols[c];
    if (!col) return false;
    if (col.ids && typeof col.ids.includes === "function" && col.ids.includes(0)) return true;
    for (let i = 0; i < engine.local.length; i++) {
      const v = engine.local[i].values[c];
      if (v == null || String(v) === "") return true;
    }
    if (engine.edits.size) {
      const pubDeleted = engine.pubDeleted;
      for (const [ri, ed] of engine.edits) {
        if (engine.deleted.has(ri)) continue;
        if (pubDeleted && pubDeleted.has(ri)) continue;
        if (!Object.prototype.hasOwnProperty.call(ed, c)) continue;
        if (ed[c] == null || String(ed[c]) === "") return true;
      }
    }
    return false;
  }
  function columnFilterOptions(c) {
    const out = [];
    let vals = [];
    try { vals = engine.uniqueFilterValues(c, "raw") || []; } catch (e) { vals = []; }
    if (vals.length <= 4000) {
      vals = vals.slice().sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    }
    if (columnHasBlank(c)) out.push({ value: "", label: "(blank)" });
    for (let i = 0; i < vals.length; i++) out.push({ value: vals[i], label: vals[i] });
    return out;
  }
  function updateColFilterClearBtn() {
    const btn = $("clrColFilters");
    if (btn) btn.hidden = !anyColFilters();
  }
  let tableFilterTimer = null;
  function scheduleTableApply(delay) {
    clearTimeout(tableFilterTimer);
    tableFilterTimer = setTimeout(() => applyFilters({ resetPage: true }), delay == null ? 160 : delay);
  }
  function initHeadFilterWidgets() {
    if (!window.HubMultiSelect) return;
    const hosts = document.querySelectorAll("#dataThead tr.filter-row [data-head-ms]");
    for (let i = 0; i < hosts.length; i++) {
      const host = hosts[i];
      const c = Number(host.dataset.headMs);
      if (!Number.isFinite(c) || !engine.cols[c]) continue;
      const col = engine.cols[c];
      const name = `${colX(c)} · ${col.header || "(blank)"}`;
      window.HubMultiSelect.create(host, {
        id: "head:" + c,
        allLabel: "All",
        title: "Filter by " + name + " (multi-select)",
        plainSelected: true,
        hideCount: true,
        fixedPanel: true,
        labelOf: (v) => (v === "" ? "(blank)" : String(v)),
        getSelected: () => normVals(state.colFilters[c]),
        setSelected: (arr) => {
          if (arr.length) state.colFilters[c] = arr;
          else delete state.colFilters[c];
          updateColFilterClearBtn();
          scheduleTableApply(160);
        },
        getOptions: () => columnFilterOptions(c),
      });
    }
  }

  function renderBody() {
    const cols = state.visibleCols;
    const nCols = engine.cols.length;
    const refs = state.refs;
    const total = refs.length;
    const size = state.pageSize;
    const pages = Math.max(1, Math.ceil(total / size));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    const start = total ? (state.page - 1) * size : 0;
    const end = Math.min(total, start + size);

    const tbody = $("dataTbody");
    if (!total) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="${cols.length + 1}">Koi row match nahi hui — search ya filters change karein.</td></tr>`;
    } else {
      const vals = new Array(nCols);
      const parts = [];
      for (let i = start; i < end; i++) {
        const ref = refs[i];
        const isLocal = ref >= engine.nBase;
        const isPub = isLocal && engine.isPublishedLocal(ref);
        const isEdited = !isLocal && engine.edits.has(ref);
        readRowValues(ref, vals);
        const rowCls = isPub ? "row-published" : isLocal ? "row-local" : isEdited ? "row-edited" : "";
        parts.push(`<tr data-ref="${ref}" class="${rowCls}">`);
        if (isPub) {
          parts.push(`<td class="actions-td"><div class="row-actions">` +
            `<button type="button" class="icon-btn primary" data-act="edit" data-ref="${ref}" title="Edit published row (local save + Publish)">Edit</button>` +
            `<span class="row-lock" title="Published (shared) row — edit save + Publish se share; delete nahi ho sakti">🔒</span>` +
            `</div></td>`);
        } else {
          parts.push(`<td class="actions-td"><div class="row-actions">` +
            `<button type="button" class="icon-btn primary" data-act="edit" data-ref="${ref}" title="Edit row">Edit</button>` +
            `<button type="button" class="icon-btn danger" data-act="del" data-ref="${ref}" title="Delete row">Del</button>` +
            `</div></td>`);
        }
        for (let k = 0; k < cols.length; k++) {
          const c = cols[k];
          const col = engine.cols[c];
          const v = vals[c];
          const sticky = k === 0;
          const cls = [];
          if (sticky) cls.push("sticky-col");
          if (col.numeric) cls.push("num");
          let content;
          if (c === 15 && v) {
            const safe = /^[A-Za-z0-9_-]{1,8}$/.test(v) ? ` st-${v.toUpperCase()}` : "";
            content = `<span class="cell-badge${safe}">${esc(v)}</span>`;
          } else if (v === "") {
            cls.push("empty-val");
            content = "";
          } else {
            content = esc(v);
          }
          const style = sticky ? ` style="left:${ACTION_W}px"` : "";
          parts.push(`<td class="${cls.join(" ")}"${style} title="${escAttr(v)}">${content}</td>`);
        }
        parts.push("</tr>");
      }
      tbody.innerHTML = parts.join("");
    }

    /* footer / pager */
    const curTotal = engine.rowCount();
    let info;
    if (!total) {
      info = curTotal ? `No matching rows (of ${fmtInt(curTotal)} total)` : "No rows";
    } else {
      const filteredNote = total !== curTotal ? ` filtered (of ${fmtInt(curTotal)} total)` : "";
      info = `Showing ${fmtInt(start + 1)}–${fmtInt(end)} of ${fmtInt(total)} rows${filteredNote} · Page ${fmtInt(state.page)} of ${fmtInt(pages)}`;
    }
    $("tableInfo").textContent = info;
    $("pageNum").textContent = `${fmtInt(state.page)} / ${fmtInt(pages)}`;
    const jump = $("pageJump");
    jump.max = String(pages);
    if (document.activeElement !== jump) jump.value = String(state.page);
    $("firstPage").disabled = $("prevPage").disabled = state.page <= 1;
    $("nextPage").disabled = $("lastPage").disabled = state.page >= pages;
  }

  function updateResetButtons() {
    const s = engine.changeSummary();
    const totalChanges = s.added + s.edited + s.deleted;
    const busy = publishBusy;
    $("resetBtn").disabled = totalChanges === 0 || busy;
    $("resetBtn2").disabled = totalChanges === 0 || busy;
    const pubTitle = totalChanges
      ? `Publish ${fmtInt(totalChanges)} local changes (+${fmtInt(s.added)} added, ${fmtInt(s.edited)} edited, ${fmtInt(s.deleted)} deleted) to live site`
      : "Koi local change nahi — pehle add / edit / delete karein";
    const pb = $("publishBtn");
    if (pb) {
      pb.disabled = totalChanges === 0 || busy;
      pb.title = pubTitle;
    }
    const pc = $("publishCount");
    if (pc) pc.textContent = String(totalChanges);
    const pb2 = $("publishBtn2");
    if (pb2) {
      pb2.disabled = totalChanges === 0 || busy;
      pb2.title = pubTitle;
      pb2.textContent = totalChanges
        ? `⇧ Publish Local Changes (${fmtInt(totalChanges)})`
        : "⇧ Publish Local Changes";
    }
  }

  function renderChips() {
    const chips = [];
    const q = state.search.trim();
    if (q) chips.push({ kind: "search", key: "", text: `Search: “${q}”`, title: `Search: ${q}` });
    const summary = (labels) => {
      if (labels.length <= 2) return labels.join(", ");
      return labels.slice(0, 2).join(", ") + " +" + (labels.length - 2);
    };
    for (const def of QUICK_DEFS) {
      const vals = normVals(state.quick[def.key]);
      if (!vals.length) continue;
      const labels = vals.map((v) => (v === "" ? "(blank)" : v));
      const text = `${def.label}: ${summary(labels)}`;
      chips.push({ kind: "quick", key: def.key, text, title: `${def.label}: ${labels.join(", ")}` });
    }
    const keys = Object.keys(state.colFilters).map(Number).sort((a, b) => a - b);
    for (const c of keys) {
      const vals = normVals(state.colFilters[c]);
      if (!vals.length) continue;
      const labels = vals.map((v) => (v === "" ? "(blank)" : v));
      const label = `${colX(c)} · ${engine.cols[c].header || "(blank)"}: ${summary(labels)}`;
      chips.push({ kind: "col", key: String(c), text: label, title: label });
    }
    const host = $("activeFilters");
    if (!chips.length) {
      host.hidden = true;
      host.innerHTML = "";
      return;
    }
    host.hidden = false;
    host.innerHTML = chips.map((ch) =>
      `<span class="chip"><span title="${escAttr(ch.title)}">${esc(ch.text)}</span>` +
      `<button type="button" data-chip="${ch.kind}" data-key="${escAttr(ch.key)}" title="Remove filter" aria-label="Remove filter">✕</button></span>`
    ).join("");
  }

  function renderFooterMeta() {
    if (!engine.meta) return;
    const meta = engine.meta;
    const s = engine.changeSummary();
    const changes = s.added + s.edited + s.deleted;
    let extra = "";
    if (changes) {
      const bits = [];
      if (s.added) bits.push(`+${fmtInt(s.added)} added`);
      if (s.edited) bits.push(`${fmtInt(s.edited)} edited`);
      if (s.deleted) bits.push(`${fmtInt(s.deleted)} deleted`);
      extra = ` · local changes: ${bits.join(", ")} (browser me saved)`;
    }
    const pi = engine.publishedInfo;
    if (pi) {
      const pbits = [];
      if (pi.added) pbits.push(`+${fmtInt(pi.added)} added`);
      if (pi.edited) pbits.push(`${fmtInt(pi.edited)} edited`);
      if (pi.deleted) pbits.push(`${fmtInt(pi.deleted)} deleted`);
      extra += ` · published${pi.publishedAt ? " " + fmtDateTime(pi.publishedAt) : ""}` +
        (pbits.length ? ` (${pbits.join(", ")}, shared — added rows editable, delete locked)` : "");
    }
    const fst = engine.formulaStatus ? engine.formulaStatus() : { loaded: false };
    const fx = fst.loaded ? ` · live formulas ✓ (NOW ${fst.nowDate})` : "";
    $("footerMeta").textContent = `${fmtInt(engine.rowCount())} rows currently (${fmtInt(engine.nBase)} original) · ${engine.nCols()} columns · data/all.bin.gz` +
      (meta.generatedAt ? ` · generated ${meta.generatedAt}` : "") + fx + extra;
    updateResetButtons();
  }

  function renderHelpFormulaInfo() {
    const st = engine.formulaStatus ? engine.formulaStatus() : { loaded: false };
    const statusEl = $("helpFormulaStatus");
    if (statusEl) {
      statusEl.textContent = st.loaded
        ? `Live · NOW() = ${st.nowDate} (Excel serial ${st.now}) · full recalc ${fmtInt(st.ms)} ms`
        : "Not loaded";
    }
    const listEl = $("helpLookupSheets");
    if (listEl && window.HubFormulas && window.HubFormulas.sheetList) {
      const escHtml = (v) => esc(v);
      listEl.innerHTML = window.HubFormulas.sheetList.map((s) => {
        const status = s.loaded ? `${fmtInt(s.rows)} rows` : "packaged, not loaded";
        const used = s.usedBy && s.usedBy.length ? ` · used by ${escHtml(s.usedBy.join(", "))}` : "";
        return `<li><code>${escHtml(s.file)}</code> — <strong>${escHtml(s.sheet)}</strong> ` +
          `(${escHtml(s.kind || "sheet")}) · ${escHtml(status)}${used}` +
          (s.note ? `<br /><span class="muted">${escHtml(s.note)}</span>` : "") + `</li>`;
      }).join("");
    }
  }

  function renderMeta() {
    const meta = engine.meta || {};
    const src = meta.sourceFile || "master hub pn 10-oct-26.xlsx";
    const sheet = meta.sheet || "all";
    $("subtitle").textContent = `Sheet "${sheet}" · ${fmtInt(engine.nBase)} rows × ${engine.nCols()} columns · ${src}`;
    $("footerSource").textContent = `Source: ${src} · sheet "${sheet}"` + (meta.sheetRange ? ` · range ${meta.sheetRange}` : "");
    const hs = $("helpSource");
    if (hs) hs.textContent = `${src} · sheet "${sheet}"`;
    renderHelpFormulaInfo();
    renderFooterMeta();
  }

  function filterParams() {
    const quick = [];
    for (const def of QUICK_DEFS) {
      const vals = normVals(state.quick[def.key]);
      const c = IDX[def.field];
      if (vals.length && c >= 0) quick.push({ c, values: vals });
    }
    const colFilters = [];
    for (const k of Object.keys(state.colFilters)) {
      const vals = normVals(state.colFilters[k]);
      if (vals.length) colFilters.push({ c: Number(k), values: vals });
    }
    return { search: state.search, quick: quick.concat(colFilters), sort: state.sort };
  }

  function applyFilters(opts) {
    opts = opts || {};
    if (opts.resetPage !== false) state.page = 1;
    state.refs = engine.filterSorted(filterParams());
    renderBody();
    renderChips();
    renderFooterMeta();
    updateColFilterClearBtn();
  }

  /* ============================================================
   * DS / DV DATA pivot
   * Excel-style pivot over DS / DV rows only (Column P):
   * Count of cn, Row Labels = Column BB main station, Column R
   * Pick Month (Jan..Dec of selected year), DS / DV status columns,
   * Grand Total. Click any value for drill-down rows. These rows
   * remain excluded from the main table and normal reports.
   * ============================================================ */
  function isDsdvActive() {
    const v = document.getElementById("view-dsdv");
    return !!(v && v.classList.contains("active"));
  }

  function dsdvCol(letter) {
    for (let i = 0; i < engine.cols.length; i++) {
      if ((engine.cols[i].x || colLetter(i)) === letter) return i;
    }
    return -1;
  }

  function dsdvMonthSortVal(m) {
    const match = /^([A-Za-z]{3})-(\d{4})$/.exec(String(m || "").trim());
    if (!match) return null;
    const mi = DSDV_MONTH_IDX[match[1].toLowerCase()];
    if (mi === undefined) return null;
    return Number(match[2]) * 12 + mi;
  }

  function dsdvColFilterActive() {
    return normVals(dsdvState.colMonth).length > 0 || normVals(dsdvState.colStatus).length > 0;
  }

  function buildDsdvFilterWidgets() {
    if (dsdvFilterWidgetsBuilt || !window.HubMultiSelect) return;
    dsdvFilterWidgetsBuilt = true;
    const labelOf = (v) => (v === "" ? "(blank)" : String(v));
    const defs = [
      {
        key: "month",
        hostId: "dsdvFMonth",
        allLabel: "Pick Month: All",
        shortLabel: "Pick Month",
        title: "DS / DV Column Labels filter — Pick Month (Column R) multi-select",
      },
      {
        key: "status",
        hostId: "dsdvFStatus",
        allLabel: "Status (P): All",
        shortLabel: "Status (P)",
        title: "DS / DV Column Labels filter — Column P status multi-select",
      },
    ];
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      const host = $(def.hostId);
      if (!host) continue;
      const w = window.HubMultiSelect.create(host, {
        id: "dsdvcol:" + def.key,
        allLabel: def.allLabel,
        shortLabel: def.shortLabel,
        title: def.title,
        labelOf,
        getSelected: () => normVals(def.key === "month" ? dsdvState.colMonth : dsdvState.colStatus),
        setSelected: (arr) => {
          if (def.key === "month") dsdvState.colMonth = normVals(arr);
          else dsdvState.colStatus = normVals(arr);
          refreshDsdv();
        },
        getOptions: () => {
          const P = dsdvState.pivot;
          const p = P && P.pivots ? P.pivots[dsdvState.year] : null;
          if (!p) return [];
          const list = def.key === "month" ? (p.monthOptions || []) : (p.statusOptions || []);
          return list.map((v) => ({ value: v, label: labelOf(v) }));
        },
      });
      if (w) dsdvFilterWidgets[def.key] = w;
    }
  }

  function syncDsdvFilterWidgets() {
    if (!dsdvFilterWidgetsBuilt) return;
    for (const k in dsdvFilterWidgets) {
      if (dsdvFilterWidgets[k]) dsdvFilterWidgets[k].sync();
    }
    const clearBtn = $("dsdvColFilterClear");
    if (clearBtn) clearBtn.disabled = !dsdvColFilterActive();
  }

  function buildDsdvPivot() {
    const counts = engine.hiddenStatusCounts ? engine.hiddenStatusCounts() : { DS: 0, DV: 0, total: 0 };
    const cStatus = dsdvCol("P"), cCn = dsdvCol("B"), cMonth = dsdvCol("R"), cYear = dsdvCol("S"), cHub = dsdvCol("BB");
    const selectedMonths = normVals(dsdvState.colMonth);
    const selectedStatuses = normVals(dsdvState.colStatus).map((s) => String(s).trim().toUpperCase());
    const monthSelSet = new Set(selectedMonths);
    const statusSelSet = new Set(selectedStatuses);
    const byYear = {};
    if (cStatus >= 0 && cCn >= 0 && cMonth >= 0 && cYear >= 0 && cHub >= 0) {
      const refs = engine.filterSorted({ statusMode: "only" });
      for (let k = 0; k < refs.length; k++) {
        const ref = refs[k];
        const st = String(engine.getValue(ref, cStatus) || "").trim().toUpperCase();
        if (st !== "DS" && st !== "DV") continue;
        if (String(engine.getValue(ref, cCn) || "").trim() === "") continue;
        const yRaw = String(engine.getValue(ref, cYear) || "").trim();
        const year = yRaw === "" ? "(blank)" : yRaw;
        const hRaw = String(engine.getValue(ref, cHub) || "").trim();
        const hubLabel = hRaw === "" ? "(blank)" : hRaw;
        const monthRaw = String(engine.getValue(ref, cMonth) || "").trim();
        let p = byYear[year];
        if (!p) {
          p = {
            year,
            monthAvailable: new Map(),
            statusAvailable: new Map(),
            hubs: new Map(),
            total: 0,
          };
          byYear[year] = p;
        }
        if (monthRaw !== "") p.monthAvailable.set(monthRaw, (p.monthAvailable.get(monthRaw) || 0) + 1);
        p.statusAvailable.set(st, (p.statusAvailable.get(st) || 0) + 1);
        const monthOk = monthSelSet.size === 0 || monthSelSet.has(monthRaw);
        const statusOk = statusSelSet.size === 0 || statusSelSet.has(st);
        if (!monthOk || !statusOk) continue;
        let h = p.hubs.get(hubLabel);
        if (!h) {
          h = { label: hubLabel, total: 0, monthCounts: new Map(), statusCounts: new Map() };
          p.hubs.set(hubLabel, h);
        }
        h.total++;
        h.statusCounts.set(st, (h.statusCounts.get(st) || 0) + 1);
        if (monthRaw !== "") h.monthCounts.set(monthRaw, (h.monthCounts.get(monthRaw) || 0) + 1);
        p.total++;
      }
    }
    const years = Object.keys(byYear).sort((a, b) => {
      const na = Number(a), nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return nb - na;
      return b.localeCompare(a);
    });
    const pivots = {};
    for (let i = 0; i < years.length; i++) {
      const raw = byYear[years[i]];
      const allMonths = Array.from(raw.monthAvailable.keys()).sort((a, b) => {
        const va = dsdvMonthSortVal(a), vb = dsdvMonthSortVal(b);
        if (va !== null && vb !== null) return va - vb || a.localeCompare(b);
        if (va !== null) return -1;
        if (vb !== null) return 1;
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
      });
      const allStatuses = DSDV_STATUSES.filter((s) => raw.statusAvailable.has(s));
      const months = allMonths.filter((m) => monthSelSet.size === 0 || monthSelSet.has(m));
      const statuses = allStatuses.filter((s) => statusSelSet.size === 0 || statusSelSet.has(s));
      const hubList = Array.from(raw.hubs.values());
      const hubs = hubList.map((h) => ({
        label: h.label,
        total: h.total,
        months: months.map((m) => h.monthCounts.get(m) || 0),
        statuses: statuses.map((s) => h.statusCounts.get(s) || 0),
      })).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
      const totals = {
        months: months.map((_, idx) => hubs.reduce((acc, h) => acc + h.months[idx], 0)),
        statuses: statuses.map((_, idx) => hubs.reduce((acc, h) => acc + h.statuses[idx], 0)),
        total: hubs.reduce((acc, h) => acc + h.total, 0),
      };
      pivots[years[i]] = {
        year: raw.year,
        months,
        statuses,
        monthOptions: allMonths,
        statusOptions: allStatuses,
        selectedMonths,
        selectedStatuses,
        hubs,
        totals,
      };
    }
    let year = dsdvState.year;
    if (!year || !pivots[year]) year = pivots["2026"] ? "2026" : (years[0] || "2026");
    dsdvState.year = year;
    return { years, pivots, counts };
  }

  function dsdvFilteredPivot(p) {
    if (!p) {
      return {
        hubs: [],
        months: [],
        statuses: [],
        totals: { months: [], statuses: [], total: 0 },
        filtered: false,
      };
    }
    const tokens = dsdvState.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = tokens.length > 0;
    let hubs = p.hubs;
    if (filtered) {
      hubs = p.hubs.filter((h) => {
        const l = h.label.toLowerCase();
        for (let i = 0; i < tokens.length; i++) if (l.indexOf(tokens[i]) === -1) return false;
        return true;
      });
    }
    const rawMonths = new Array(p.months.length).fill(0);
    const rawStatuses = new Array(p.statuses.length).fill(0);
    let total = 0;
    for (let k = 0; k < hubs.length; k++) {
      const h = hubs[k];
      total += h.total;
      for (let i = 0; i < h.months.length; i++) rawMonths[i] += h.months[i];
      for (let i = 0; i < h.statuses.length; i++) rawStatuses[i] += h.statuses[i];
    }
    /* Dynamic Column Labels: show only columns that actually have rows in the
     * current visible view (station search / filters / selected columns). */
    const keepMonths = [];
    const keepStatuses = [];
    for (let i = 0; i < rawMonths.length; i++) if (rawMonths[i] > 0) keepMonths.push(i);
    for (let i = 0; i < rawStatuses.length; i++) if (rawStatuses[i] > 0) keepStatuses.push(i);
    const months = keepMonths.map((i) => p.months[i]);
    const statuses = keepStatuses.map((i) => p.statuses[i]);
    const mappedHubs = hubs.map((h) => ({
      label: h.label,
      total: h.total,
      months: keepMonths.map((i) => h.months[i]),
      statuses: keepStatuses.map((i) => h.statuses[i]),
    }));
    const totals = {
      months: keepMonths.map((i) => rawMonths[i]),
      statuses: keepStatuses.map((i) => rawStatuses[i]),
      total,
    };
    return { hubs: mappedHubs, months, statuses, totals, filtered };
  }

  function refreshDsdv(opts) {
    opts = opts || {};
    if (!engine.cols.length) return;
    dsdvState.pivot = buildDsdvPivot();
    const sel = $("dsdvYear");
    if (sel) {
      sel.innerHTML = dsdvState.pivot.years.map((y) => `<option value="${escAttr(y)}">${esc(y)}</option>`).join("");
      sel.value = dsdvState.year;
    }
    renderDsdvPivot();
  }

  function renderDsdvPivot() {
    const host = $("dsdvPivotTable");
    if (!host) return;
    const P = dsdvState.pivot;
    const p = P && P.pivots ? P.pivots[dsdvState.year] : null;
    const note = $("dsdvPivotNote");
    const badge = $("dsdvPivotBadge");
    if (!p) {
      host.innerHTML = `<tbody><tr><td class="pivot-empty muted">Koi DS / DV row nahi mili.</td></tr></tbody>`;
      if (note) note.textContent = "DS / DV DATA — koi row nahi";
      if (badge) badge.textContent = "0 DS/DV CNs";
      syncDsdvFilterWidgets();
      return;
    }
    const f = dsdvFilteredPivot(p);
    const months = f.months || [];
    const statuses = f.statuses || [];
    const nCols = 1 + months.length + statuses.length + 1;
    let groups = `<th class="pivot-left pivot-count">Count of cn</th>`;
    if (months.length) groups += `<th class="pivot-group" colspan="${months.length}" title="Column Labels — Column R Pick Month">Column Labels</th>`;
    if (statuses.length) groups += `<th class="pivot-group" colspan="${statuses.length}" title="Column Labels — Column P status (DS / DV)">Column Labels</th>`;
    groups += `<th class="pivot-group pivot-gt-head"></th>`;
    let html = `<thead>` +
      `<tr class="pivot-group-row">${groups}</tr>` +
      `<tr class="pivot-col-row">` +
        `<th class="pivot-left">Row Labels</th>` +
        months.map((m) => `<th title="Column R · Pick Month">${esc(m)}</th>`).join("") +
        statuses.map((s) => `<th title="Column P · status">${esc(s)}</th>`).join("") +
        `<th class="pivot-gt-head">Grand Total</th>` +
      `</tr>` +
    `</thead><tbody>`;
    if (!f.hubs.length) {
      let emptyMsg = "Is year me koi DS / DV row nahi hai.";
      if (f.filtered) emptyMsg = "Koi DS / DV station match nahi hua — station search clear karein.";
      else if (dsdvColFilterActive()) emptyMsg = "Selected Column Labels filter me koi DS / DV row nahi hai.";
      html += `<tr><td class="pivot-empty muted" colspan="${nCols}">${esc(emptyMsg)}</td></tr>`;
    } else {
      const pcell = (n, attrs, extraCls) => {
        const cls = "num" + (extraCls ? " " + extraCls : "");
        if (!n) return `<td class="${cls}"></td>`;
        return `<td class="${cls} pivot-click" data-dsdv-cell="1"${attrs} title="Click to view ${escAttr(String(n))} rows">${esc(String(n))}</td>`;
      };
      for (let k = 0; k < f.hubs.length; k++) {
        const h = f.hubs[k];
        const hubAttr = ` data-pv-hub="${escAttr(h.label)}"`;
        html += `<tr>` +
          `<th scope="row" class="pivot-left pivot-click" data-dsdv-cell="1"${hubAttr} title="Click to view all rows of ${escAttr(h.label)}">${esc(h.label)}</th>` +
          h.months.map((n, i) => pcell(n, `${hubAttr} data-pv-month="${escAttr(months[i])}"`, "")).join("") +
          h.statuses.map((n, i) => pcell(n, `${hubAttr} data-pv-status="${escAttr(statuses[i])}"`, "")).join("") +
          pcell(h.total, hubAttr, "pivot-gt") +
        `</tr>`;
      }
      const t = f.totals;
      html += `<tr class="pivot-total-row">` +
        `<th scope="row" class="pivot-left pivot-click" data-dsdv-cell="1" title="Click to view all DS / DV rows">Grand Total</th>` +
        t.months.map((n, i) => pcell(n, ` data-pv-month="${escAttr(months[i])}"`, "")).join("") +
        t.statuses.map((n, i) => pcell(n, ` data-pv-status="${escAttr(statuses[i])}"`, "")).join("") +
        pcell(t.total, "", "pivot-gt") +
      `</tr>`;
    }
    html += `</tbody>`;
    host.innerHTML = html;

    const counts = P.counts || { DS: 0, DV: 0, total: 0 };
    if (note) {
      const mOpts = p.monthOptions || [];
      const sOpts = p.statusOptions || [];
      const mCount = fmtInt(months.length) + (mOpts.length !== months.length ? ` of ${fmtInt(mOpts.length)}` : "");
      const sCount = fmtInt(statuses.length) + (sOpts.length !== statuses.length ? ` of ${fmtInt(sOpts.length)}` : "");
      const colBits = [];
      if ((p.selectedMonths || []).length) colBits.push(`Pick Month = ${p.selectedMonths.join(", ")}`);
      if ((p.selectedStatuses || []).length) colBits.push(`status = ${p.selectedStatuses.join(", ")}`);
      note.textContent = `Count of cn · Row Labels = Column BB main station · Column Labels = Column R Pick Month (${mCount}) + ` +
        `Column P DS / DV status (${sCount}) · Year ${p.year}` +
        (f.filtered ? ` · station search matched ${fmtInt(f.hubs.length)} of ${fmtInt(p.hubs.length)} stations` : "") +
        (colBits.length ? ` · Column Labels filter: ${colBits.join(" · ")}` : "") +
        ` · ${fmtInt(f.totals.total)} rows this year · ` +
        `saare DS / DV (all years): ${fmtInt(counts.total)} CNs (DS ${fmtInt(counts.DS)}, DV ${fmtInt(counts.DV)}) · ` +
        `kisi bhi value par click karein us ke rows dekhne ke liye`;
    }
    if (badge) {
      badge.textContent = `${fmtInt(f.totals.total)} DS/DV CNs · ${p.year}` +
        (f.filtered ? ` · ${fmtInt(f.hubs.length)}/${fmtInt(p.hubs.length)} stations` : "") +
        (dsdvColFilterActive() ? " · column filter" : "");
    }
    syncDsdvFilterWidgets();
  }

  function dsdvPivotCellRefs(opts) {
    const cStatus = dsdvCol("P"), cCn = dsdvCol("B"), cMonth = dsdvCol("R"), cYear = dsdvCol("S"), cHub = dsdvCol("BB");
    const out = [];
    if (cStatus < 0 || cCn < 0 || cMonth < 0 || cYear < 0 || cHub < 0) return out;
    const year = String(opts.year);
    const hubWanted = opts.hub ? String(opts.hub) : "";
    const monthWanted = opts.month ? String(opts.month) : "";
    const hasStatus = opts.status != null;
    const statusWanted = hasStatus ? String(opts.status).trim().toUpperCase() : null;
    const allowedHubs = Array.isArray(opts.allowedHubs) ? new Set(opts.allowedHubs.map(String)) : null;
    const allowedMonths = Array.isArray(opts.allowedMonths) && opts.allowedMonths.length
      ? new Set(opts.allowedMonths.map(String)) : null;
    const allowedStatuses = Array.isArray(opts.allowedStatuses) && opts.allowedStatuses.length
      ? new Set(opts.allowedStatuses.map((s) => String(s).trim().toUpperCase())) : null;
    const refs = engine.filterSorted({ statusMode: "only" });
    for (let k = 0; k < refs.length; k++) {
      const ref = refs[k];
      const st = String(engine.getValue(ref, cStatus) || "").trim().toUpperCase();
      if (st !== "DS" && st !== "DV") continue;
      if (allowedStatuses && !allowedStatuses.has(st)) continue;
      if (hasStatus && st !== statusWanted) continue;
      if (String(engine.getValue(ref, cCn) || "").trim() === "") continue;
      const yRaw = String(engine.getValue(ref, cYear) || "").trim();
      const yLabel = yRaw === "" ? "(blank)" : yRaw;
      if (yLabel !== year) continue;
      const hRaw = String(engine.getValue(ref, cHub) || "").trim();
      const hLabel = hRaw === "" ? "(blank)" : hRaw;
      if (hubWanted) {
        if (hLabel !== hubWanted) continue;
      } else if (allowedHubs && !allowedHubs.has(hLabel)) {
        continue;
      }
      const monthVal = String(engine.getValue(ref, cMonth) || "").trim();
      if (allowedMonths && !allowedMonths.has(monthVal)) continue;
      if (monthWanted && monthVal !== monthWanted) continue;
      out.push(ref);
    }
    return out;
  }

  function openDsdvPivotDrill(cell) {
    const P = dsdvState.pivot;
    const p = P && P.pivots ? P.pivots[dsdvState.year] : null;
    if (!p || !window.HubDashboard || !window.HubDashboard.openRowsDrill) return;
    const hub = cell.getAttribute("data-pv-hub") || "";
    const month = cell.getAttribute("data-pv-month") || "";
    const hasStatus = cell.hasAttribute("data-pv-status");
    const status = hasStatus ? cell.getAttribute("data-pv-status") : null;
    const f = dsdvFilteredPivot(p);
    const hasSearch = !!dsdvState.search.trim();
    const allowedHubs = hasSearch ? f.hubs.map((h) => h.label) : null;
    const allowedMonths = (p.selectedMonths || []).length ? p.selectedMonths : null;
    const allowedStatuses = (p.selectedStatuses || []).length ? p.selectedStatuses : null;
    const refs = dsdvPivotCellRefs({ year: p.year, hub, month, status, allowedHubs, allowedMonths, allowedStatuses });
    const statusLabel = hasStatus ? status : "";
    const totalLabel = hasSearch ? `Filtered stations (${fmtInt(f.hubs.length)})` : "All stations";
    const label = !hub && !month && !hasStatus
      ? `${totalLabel} · Grand Total`
      : [hub || totalLabel, month, statusLabel].filter(Boolean).join(" · ");
    const descParts = [];
    if (hub) descParts.push(`Station: ${hub}`);
    else if (hasSearch) descParts.push(`Stations: ${fmtInt(f.hubs.length)} search-matched`);
    if (month) descParts.push(`Pick Month: ${month}`);
    if (hasStatus) descParts.push(`Status: ${statusLabel}`);
    if (!hub && !month && !hasStatus) descParts.push("All DS / DV rows");
    if (allowedMonths) descParts.push(`Column months filter: ${allowedMonths.join(", ")}`);
    if (allowedStatuses) descParts.push(`Column status filter: ${allowedStatuses.join(", ")}`);
    const desc = descParts.join(" · ") + ` · Year ${p.year}`;
    window.HubDashboard.openRowsDrill({
      refs,
      title: label,
      desc,
      modalTitle: "DS / DV DATA — " + label,
      sub: `Count of cn · ${desc} · Column BB main station / R Pick Month / P status (DS / DV)`,
    });
  }

  function exportDsdvCsv() {
    if (dsdvState.busy) return;
    const P = dsdvState.pivot;
    const p = P && P.pivots ? P.pivots[dsdvState.year] : null;
    if (!p) { toast("DS / DV pivot me koi row nahi hai."); return; }
    const f = dsdvFilteredPivot(p);
    const rows = [["Row Labels"].concat(f.months, f.statuses, ["Grand Total"])];
    for (let k = 0; k < f.hubs.length; k++) {
      const h = f.hubs[k];
      rows.push([h.label].concat(h.months, h.statuses, [h.total]));
    }
    const t = f.totals;
    rows.push(["Grand Total"].concat(t.months, t.statuses, [t.total]));
    let csv = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
    downloadBlob(new Blob([csv], { type: EXPORT_MIME.csv }), `DS-DV-pivot-${p.year}-${dateStamp()}.csv`);
    toast(`DS / DV pivot CSV download ho gayi ✓ (${fmtInt(f.hubs.length)} stations)`);
  }

  /* ============================================================
   * Quick filters (multi-select dropdowns)
   * ============================================================ */
  const quickWidgets = {};

  function quickOptionsFor(def) {
    const c = IDX[def.field];
    if (c === undefined || c < 0) return [];
    const out = [];
    let vals = [];
    try { vals = engine.uniqueFilterValues(c, "raw") || []; } catch (e) { vals = []; }
    const alpha = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    if (def.sort === "month") {
      vals = vals.slice().sort((a, b) => HubEngineUtil.monthSortKey(b) - HubEngineUtil.monthSortKey(a) || a.localeCompare(b));
    } else if (def.sort === "year") {
      vals = vals.slice().sort((a, b) => (Number(b) - Number(a)) || String(b).localeCompare(String(a)));
    } else if (vals.length <= 4000) {
      vals = vals.slice().sort(alpha);
    }
    if (columnHasBlank(c)) out.push({ value: "", label: "(blank)" });
    for (let i = 0; i < vals.length; i++) out.push({ value: vals[i], label: vals[i] });
    return out;
  }

  function buildQuickWidgets() {
    if (!window.HubMultiSelect) return;
    for (const def of QUICK_DEFS) {
      if (quickWidgets[def.key]) continue;
      const host = $(def.sel);
      if (!host) continue;
      quickWidgets[def.key] = window.HubMultiSelect.create(host, {
        id: "table-quick:" + def.key,
        allLabel: def.allLabel,
        shortLabel: def.label,
        title: "Filter by " + def.label + " (multi-select)",
        getSelected: () => normVals(state.quick[def.key]),
        setSelected: (arr) => {
          state.quick[def.key] = arr;
          scheduleTableApply(160);
        },
        getOptions: () => quickOptionsFor(def),
        labelOf: (v) => (v === "" ? "(blank)" : String(v)),
      });
    }
  }

  function refreshQuickSelects() {
    if (!engine.cols.length) return;
    buildQuickWidgets();
    for (const def of QUICK_DEFS) {
      const w = quickWidgets[def.key];
      if (w) w.sync();
    }
  }

  function clearAllFilters() {
    state.search = "";
    $("globalSearch").value = "";
    $("searchClear").hidden = true;
    for (const def of QUICK_DEFS) {
      state.quick[def.key] = [];
      const w = quickWidgets[def.key];
      if (w) w.sync();
    }
    state.colFilters = {};
    renderHead();
    applyFilters({ resetPage: true });
  }

  /* ============================================================
   * Column chooser
   * ============================================================ */
  let colModalSel = new Set();

  function loadVisibleCols() {
    const all = [];
    for (let c = 0; c < engine.nCols(); c++) all.push(c);
    try {
      const raw = localStorage.getItem(VIS_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          const clean = Array.from(new Set(arr.filter((x) => Number.isInteger(x) && x >= 0 && x < engine.nCols()))).sort((a, b) => a - b);
          if (clean.length) return clean;
        }
      }
    } catch (e) { /* ignore */ }
    return all;
  }

  function openColumnsModal() {
    colModalSel = new Set(state.visibleCols);
    $("columnSearch").value = "";
    renderColumnsList();
    openModal($("columnsModal"));
  }
  function renderColumnsList() {
    const q = $("columnSearch").value.trim().toLowerCase();
    let html = "";
    let shown = 0;
    engine.cols.forEach((col, c) => {
      const hay = `${colX(c)} ${col.header || ""} ${c}`.toLowerCase();
      if (q && hay.indexOf(q) === -1) return;
      shown++;
      const checked = colModalSel.has(c) ? " checked" : "";
      const metaTxt = col.nonnull ? `${fmtInt(col.nonnull)} filled` : "empty";
      html += `<label class="col-item" data-c="${c}" title="${escAttr((col.header || "(blank)") + " — column " + colX(c))}">` +
        `<input type="checkbox" data-c="${c}"${checked} />` +
        `<span class="ci-letter">${esc(colX(c))}</span>` +
        `<span class="ci-name">${esc(col.header || "(blank)")}</span>` +
        `<span class="ci-meta">${metaTxt}${col.date ? " · date" : ""}</span>` +
        `</label>`;
    });
    $("columnsList").innerHTML = html || `<p class="muted" style="padding:8px 6px">Koi column match nahi hua.</p>`;
    $("columnsSelectedNote").textContent = `${colModalSel.size} of ${engine.nCols()} columns selected`;
  }
  function applyColumnsModal() {
    if (!colModalSel.size) {
      toast("Kam az kam ek column select karein.");
      return;
    }
    state.visibleCols = Array.from(colModalSel).sort((a, b) => a - b);
    try { localStorage.setItem(VIS_KEY, JSON.stringify(state.visibleCols)); } catch (e) { /* ignore */ }
    $("columnsCount").textContent = String(state.visibleCols.length);
    closeModal($("columnsModal"));
    renderHead();
    renderBody();
    $("tableWrap").scrollLeft = 0;
    toast(`${state.visibleCols.length} columns shown`);
  }

  /* ============================================================
   * Row add / edit modal
   * ============================================================ */
  let rowEditingRef = null;
  let rowBaseValues = null;
  let rowReadOnly = false;
  let rowSaving = false;
  let datalistsBuilt = false;
  let datalistsDirty = true;
  const datalistCols = new Set();

  function ensureRowDatalists() {
    if (datalistsBuilt && !datalistsDirty) return;
    let host = $("rowDatalists");
    if (!host) {
      host = document.createElement("div");
      host.id = "rowDatalists";
      host.hidden = true;
      $("rowForm").appendChild(host);
    }
    datalistCols.clear();
    let html = "";
    const nCols = engine.nCols();
    for (let c = 0; c < nCols; c++) {
      const col = engine.cols[c];
      if (col.dict.length - 1 > MAX_SUGGESTIONS) continue;
      const vals = engine.uniqueFilterValues(c);
      if (!vals.length || vals.length > MAX_SUGGESTIONS) continue;
      datalistCols.add(c);
      html += `<datalist id="dl_${c}">` + vals.map((v) => `<option value="${escAttr(v)}"></option>`).join("") + "</datalist>";
    }
    host.innerHTML = html;
    datalistsBuilt = true;
    datalistsDirty = false;
  }

  function openRowModal(ref) {
    ensureRowDatalists();
    const nCols = engine.nCols();
    rowEditingRef = ref;
    const isPubRow = ref !== null && engine.isPublishedLocal && engine.isPublishedLocal(ref);
    rowReadOnly = false;
    let values, baseValues, title, hint;
    if (ref === null) {
      values = new Array(nCols).fill("");
      values[0] = String(engine.nextIndex());
      baseValues = null;
      title = "Add Row";
      hint = "Naya record local row ke tor par add hoga (table me sab se neeche). Index (A) khud fill hota hai — aap change bhi kar sakte hain. ƒ wale formula columns save par live calculate honge. Save karne ke baad ye is browser me save rehta hai.";
    } else {
      values = engine.getRowValues(ref);
      if (ref < engine.nBase) {
        baseValues = new Array(nCols);
        for (let c = 0; c < nCols; c++) baseValues[c] = engine.getBaseValue(ref, c);
        title = "Edit Row (sheet row)";
        hint = `Sheet row #${fmtInt(ref + 1)} edit ho rahi hai. Jo cells change karenge wo local edits me save honge (highlight honge); "Reset local changes" se original value wapis aa jayegi. ƒ formula cells locked hain aur input edit karne par live recalculate hote hain.`;
      } else if (isPubRow) {
        baseValues = null;
        title = "Edit Published Row (local override)";
        hint = "Ye row shared published data (data/published.json) se aayi hai. Formula cells locked hain, baqi inputs (jaise clarence, Remark a, clarence end) edit kar sakte hain — save is browser me local override ke tor par hoga aur Publish se sab visitors ke liye update ho jayega. Published row delete nahi ho sakti.";
      } else {
        baseValues = values.slice();
        title = "Edit Local Row";
        hint = "Ye local row (add / import ki hui) edit ho rahi hai. Save karne par change is browser me save rahega. Tamam ƒ formula columns (D, E, AT, BH, BP, BQ bhi) input change karne par auto calculate ho kar save hote hain.";
      }
    }
    rowBaseValues = baseValues;
    $("rowModalTitle").textContent = title;
    $("rowModalHint").textContent = hint;

    const parts = [];
    for (let c = 0; c < nCols; c++) {
      const col = engine.cols[c];
      const isFormula = ref === null ? engine.isLocalFormulaCol(c) : engine.isFormulaCell(ref, c);
      const locked = isFormula;
      const changed = !locked && baseValues && values[c] !== baseValues[c];
      const listAttr = datalistCols.has(c) && !locked ? ` list="dl_${c}"` : "";
      const labelCls = [];
      if (changed) labelCls.push("field-changed");
      if (isFormula) labelCls.push("field-formula");
      const labelAttr = labelCls.length ? ` class="${labelCls.join(" ")}"` : "";
      const fxBadge = isFormula ? `<span class="f-fx" title="Live formula — auto calculated, not editable">ƒ</span>` : "";
      let roAttr = "";
      if (isFormula) {
        roAttr = ` readonly tabindex="-1" title="Live formula cell — value auto calculate hoti hai"` +
          (values[c] === "" ? ` placeholder="ƒ auto"` : "");
      }
      parts.push(`<label data-col="${c}"${labelAttr}>` +
        `<span>${esc(col.header || "(blank)")}<span class="f-col">${esc(colX(c))}</span>${fxBadge}</span>` +
        `<input id="rf_${c}" data-col="${c}" type="text" autocomplete="off" spellcheck="false" value="${escAttr(values[c])}"${listAttr}${roAttr} />` +
        `</label>`);
    }
    $("rowFormGrid").innerHTML = parts.join("");
    const saveBtn = $("rowModalSave");
    const cancelBtn = $("rowModalCancel");
    if (saveBtn) saveBtn.hidden = rowReadOnly;
    if (cancelBtn) cancelBtn.textContent = rowReadOnly ? "Close" : "Cancel";
    openModal($("rowModal"));
    const focusCol = IDX.cn >= 0 ? IDX.cn : 0;
    setTimeout(() => {
      const el = rowReadOnly ? $("rowModalCancel") : $("rf_" + focusCol);
      if (el) { el.focus(); if (el.select) el.select(); }
    }, 30);
  }

  function closeRowModal() {
    if (rowSaving) return;
    closeModal($("rowModal"));
    rowEditingRef = null;
    rowBaseValues = null;
    rowReadOnly = false;
  }

  async function saveRowForm(e) {
    e.preventDefault();
    if (rowSaving) return;
    if (rowReadOnly) {
      toast("Ye row read-only hai — edit nahi ho sakti.");
      return;
    }
    const nCols = engine.nCols();
    const vals = new Array(nCols);
    for (let c = 0; c < nCols; c++) {
      const inp = $("rf_" + c);
      vals[c] = inp ? inp.value : "";
    }
    const ref = rowEditingRef;
    const saveBtn = $("rowModalSave");

    if (ref === null) {
      let any = false;
      for (let c = 0; c < nCols; c++) if (vals[c].trim() !== "") { any = true; break; }
      if (!any) { toast("Kam az kam ek field fill karein."); return; }
      if (vals[0].trim() === "") vals[0] = String(engine.nextIndex());
      rowSaving = true;
      saveBtn.disabled = true;
      try {
        await engine.addRow(vals);
        rowSaving = false;
        closeRowModal();
        refreshQuickSelects();
        datalistsDirty = true;
        const jump = !hasActiveFilters() && !state.sort;
        applyFilters({ resetPage: false });
        if (jump) {
          state.page = Math.max(1, Math.ceil(state.refs.length / state.pageSize));
          renderBody();
          const wrap = $("tableWrap");
          wrap.scrollTop = wrap.scrollHeight;
        }
        toast("Row add ho gayi ✓");
      } catch (err) {
        console.error(err);
        toast("Row add nahi hui: " + err.message);
      } finally {
        rowSaving = false;
        saveBtn.disabled = false;
      }
      return;
    }

    rowSaving = true;
    saveBtn.disabled = true;
    try {
      const changed = await engine.updateRow(ref, vals);
      rowSaving = false;
      closeRowModal();
      if (changed > 0) {
        refreshQuickSelects();
        datalistsDirty = true;
        applyFilters({ resetPage: false });
        toast(`Row updated ✓ (${fmtInt(changed)} cell${changed === 1 ? "" : "s"} changed)`);
      } else {
        toast("Koi change nahi hua.");
      }
    } catch (err) {
      console.error(err);
      toast("Row update nahi hui: " + err.message);
    } finally {
      rowSaving = false;
      saveBtn.disabled = false;
    }
  }

  async function handleDeleteRow(ref) {
    if (engine.isPublishedLocal && engine.isPublishedLocal(ref)) {
      toast("Published row delete nahi ho sakti (edit ho sakti hai).");
      return;
    }
    if (engine.isPublishedDeletedBase && engine.isPublishedDeletedBase(ref)) {
      toast("Ye row published delete hai — delete nahi ho sakti.");
      return;
    }
    const isLocal = engine.isLocal(ref);
    const cn = (IDX.cn >= 0 ? engine.getValue(ref, IDX.cn) : "") || engine.getValue(ref, 0);
    const label = cn ? `CN ${cn}` : `row #${fmtInt(ref + 1)}`;
    const msg = isLocal
      ? `Local row (${label}) permanently delete karein?`
      : `Sheet row (${label}) delete mark karein?\n\nYe local delete hai — "Reset local changes" se wapis aa sakti hai.`;
    if (!window.confirm(msg)) return;
    try {
      const ok = await engine.deleteRow(ref);
      if (!ok) { toast("Row delete nahi hui."); return; }
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: false });
      toast("Row deleted ✓");
    } catch (err) {
      console.error(err);
      toast("Delete failed: " + err.message);
    }
  }

  /* ============================================================
   * Remove Duplicates (by column)
   * ============================================================ */
  let dedupeBusy = false;
  let dedupePlan = null;
  let dedupeTimer = null;

  function dedupeSelectedCol() {
    const sel = $("dedupeColSelect");
    return sel && sel.value !== "" ? Number(sel.value) : -1;
  }
  function dedupeSelectedScope() {
    const el = document.querySelector('input[name="dedupeScope"]:checked');
    return el ? el.value : "all";
  }
  function dedupeIncludeBlank() {
    const cb = $("dedupeIncludeBlank");
    return !!(cb && cb.checked);
  }
  function setDedupeMsg(text, cls) {
    const el = $("dedupeMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function dedupeRowLabel(ref) {
    const cnCol = IDX.cn !== undefined && IDX.cn >= 0 ? IDX.cn : -1;
    const cn = cnCol >= 0 ? engine.getValue(ref, cnCol) : "";
    return cn ? `CN ${cn}` : `row #${fmtInt(ref + 1)}`;
  }
  function populateDedupeCols() {
    const sel = $("dedupeColSelect");
    if (!sel) return;
    sel.innerHTML = engine.cols.map((col, i) =>
      `<option value="${i}">${esc(colX(i))} · ${esc(col.header || "(blank)")} (#${i})</option>`
    ).join("");
    if (IDX.cn !== undefined && IDX.cn >= 0) sel.value = String(IDX.cn);
    else sel.value = "0";
  }
  function refreshDedupeScopeCounts() {
    const allEl = $("dedupeAllCount");
    const filtEl = $("dedupeFilteredCount");
    if (allEl) allEl.textContent = `(${fmtInt(engine.rowCount())} rows)`;
    if (filtEl) filtEl.textContent = `(${fmtInt(state.refs.length)} rows)`;
  }

  function computeDedupePlan() {
    const c = dedupeSelectedCol();
    if (c < 0 || !engine.cols[c]) return null;
    const scope = dedupeSelectedScope();
    const includeBlank = dedupeIncludeBlank();
    let refs = scope === "filtered" ? state.refs.slice() : engine.filterSorted({});
    refs.sort((a, b) => a - b);
    const seen = new Map();
    const groups = new Map();
    const deleteRefs = [];
    let blankSkipped = 0;
    let duplicateRows = 0;
    let protectedCount = 0;
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i];
      const raw = engine.getValue(ref, c);
      const val = raw == null ? "" : String(raw);
      const key = val.trim().toLowerCase();
      if (key === "" && !includeBlank) { blankSkipped++; continue; }
      if (!seen.has(key)) { seen.set(key, ref); continue; }
      duplicateRows++;
      let g = groups.get(key);
      if (!g) {
        g = {
          key,
          label: val.trim() === "" ? "(blank)" : val.trim(),
          firstRef: seen.get(key),
          firstLabel: dedupeRowLabel(seen.get(key)),
          count: 0,
          deleteCount: 0,
          protectedCount: 0,
        };
        groups.set(key, g);
      }
      g.count++;
      if (engine.isPublishedLocal(ref) || engine.isPublishedDeletedBase(ref)) {
        protectedCount++;
        g.protectedCount++;
      } else {
        g.deleteCount++;
        deleteRefs.push(ref);
      }
    }
    const topGroups = Array.from(groups.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      col: c,
      scope,
      includeBlank,
      scopeRows: refs.length,
      distinct: seen.size,
      blankSkipped,
      duplicateRows,
      protectedCount,
      deleteRefs,
      groups: topGroups,
    };
  }

  function renderDedupePlan() {
    const plan = dedupePlan;
    const sumEl = $("dedupeSummary");
    const sec = $("dedupePreviewSection");
    const wrap = $("dedupePreviewWrap");
    const countEl = $("dedupePreviewCount");
    const btn = $("dedupeGoBtn");
    const note = $("dedupeFootNote");
    if (!plan || !sumEl || !btn) return;
    const col = engine.cols[plan.col];
    const colLabel = `${colX(plan.col)} · ${col.header || "(blank)"}`;
    sumEl.innerHTML =
      `<span class="pub-chip add">${fmtInt(plan.scopeRows)} rows in scope</span>` +
      `<span class="pub-chip edit">${fmtInt(plan.distinct)} distinct values</span>` +
      `<span class="pub-chip del">${fmtInt(plan.deleteRefs.length)} rows delete hongi</span>` +
      (plan.protectedCount ? `<span class="pub-chip">${fmtInt(plan.protectedCount)} published rows protected (skip)</span>` : "") +
      `<span class="muted">Column <strong>${esc(colLabel)}</strong> par duplicate check — har value ki pehli row rakhi jayegi.` +
      (plan.blankSkipped ? ` ${fmtInt(plan.blankSkipped)} blank rows skip ki gayi (blank duplicates count nahi huye).` : "") +
      (plan.duplicateRows
        ? ` Total ${fmtInt(plan.duplicateRows)} duplicate rows mili.`
        : " Koi duplicate value nahi mili.") +
      `</span>`;
    if (sec && wrap) {
      if (!plan.groups.length) {
        sec.hidden = true;
        wrap.innerHTML = "";
      } else {
        sec.hidden = false;
        const top = plan.groups.slice(0, 15);
        if (countEl) {
          countEl.textContent = `(${fmtInt(plan.groups.length)} duplicate value${plan.groups.length === 1 ? "" : "s"}` +
            (plan.groups.length > top.length ? ` · top ${top.length} shown` : "") + ")";
        }
        wrap.innerHTML = `<table class="data-table simple"><thead><tr>` +
          `<th>Value</th><th class="num">Duplicate rows</th><th>First row (keep)</th><th>Action</th>` +
          `</tr></thead><tbody>` +
          top.map((g) =>
            `<tr><td><strong>${esc(g.label)}</strong></td>` +
            `<td class="num">${fmtInt(g.count)}</td>` +
            `<td>${esc(g.firstLabel)}</td>` +
            `<td>${g.deleteCount ? fmtInt(g.deleteCount) + " delete" : ""}` +
            (g.deleteCount && g.protectedCount ? " + " : "") +
            (g.protectedCount ? fmtInt(g.protectedCount) + " published skip" : "") +
            `</td></tr>`
          ).join("") +
          `</tbody></table>`;
      }
    }
    const n = plan.deleteRefs.length;
    btn.disabled = dedupeBusy || n === 0;
    btn.textContent = dedupeBusy ? "Removing…" : (n ? `Remove ${fmtInt(n)} Duplicates` : "Remove Duplicates");
    if (note) {
      note.textContent = n
        ? `${fmtInt(n)} duplicate rows local delete hongi · "Reset local changes" se reversible jab tak publish na karein`
        : "Koi deletable duplicate row nahi mili.";
    }
  }

  function computeAndRenderDedupePlan() {
    dedupePlan = computeDedupePlan();
    setDedupeMsg("", "");
    renderDedupePlan();
  }

  function scheduleDedupePlan() {
    clearTimeout(dedupeTimer);
    if (!dedupeBusy) setDedupeMsg("Calculating duplicate groups…", "");
    dedupeTimer = setTimeout(() => {
      if (!isModalOpen($("dedupeModal")) || dedupeBusy) return;
      try {
        computeAndRenderDedupePlan();
      } catch (err) {
        console.error(err);
        dedupePlan = null;
        setDedupeMsg("Duplicate preview failed: " + (err && err.message ? err.message : String(err)), "err");
      }
    }, 30);
  }

  function openDedupeModal() {
    if (!engine.cols.length) return;
    dedupeBusy = false;
    populateDedupeCols();
    const allRadio = document.querySelector('input[name="dedupeScope"][value="all"]');
    if (allRadio) allRadio.checked = true;
    const cb = $("dedupeIncludeBlank");
    if (cb) cb.checked = false;
    refreshDedupeScopeCounts();
    setDedupeMsg("", "");
    const btn = $("dedupeGoBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Remove Duplicates"; }
    const sec = $("dedupePreviewSection");
    if (sec) sec.hidden = true;
    const sum = $("dedupeSummary");
    if (sum) sum.innerHTML = "";
    const note = $("dedupeFootNote");
    if (note) note.textContent = "";
    dedupePlan = null;
    openModal($("dedupeModal"));
    scheduleDedupePlan();
  }

  function closeDedupeModal() {
    if (dedupeBusy) return;
    clearTimeout(dedupeTimer);
    closeModal($("dedupeModal"));
    dedupePlan = null;
  }

  async function runDedupe() {
    if (dedupeBusy) return;
    const plan = dedupePlan;
    if (!plan || !plan.deleteRefs.length) {
      toast("Koi deletable duplicate row nahi mili.");
      return;
    }
    dedupeBusy = true;
    const btn = $("dedupeGoBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Removing…"; }
    setDedupeMsg(`Removing ${fmtInt(plan.deleteRefs.length)} duplicate rows…`, "");
    try {
      const res = await engine.deleteRows(plan.deleteRefs);
      const col = engine.cols[plan.col];
      const colLabel = `${colX(plan.col)} · ${col ? col.header : ""}`;
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: true });
      refreshInsightViews();
      dedupeBusy = false;
      clearTimeout(dedupeTimer);
      closeModal($("dedupeModal"));
      dedupePlan = null;
      toast(`${fmtInt(res.deleted)} duplicate rows removed ✓ (${colLabel})` +
        (res.skipped ? ` · ${fmtInt(res.skipped)} skipped` : ""));
    } catch (err) {
      console.error(err);
      dedupeBusy = false;
      setDedupeMsg("Remove duplicates failed: " + (err && err.message ? err.message : String(err)), "err");
      if (btn) { btn.disabled = false; btn.textContent = "Remove Duplicates"; }
    }
  }

  /* ============================================================
   * Bulk Remove Rows
   * ============================================================ */
  let bulkRemoveBusy = false;
  let bulkRemovePlan = null;
  let bulkRemoveTimer = null;

  function bulkRemoveSelectedMode() {
    const el = document.querySelector('input[name="bulkRemoveMode"]:checked');
    return el ? el.value : "list";
  }
  function bulkRemoveSelectedCol() {
    const sel = $("bulkRemoveColSelect");
    return sel && sel.value !== "" ? Number(sel.value) : -1;
  }
  function bulkMatchKey(v) {
    return String(v == null ? "" : v).trim().replace(/,$/, "").trim().toUpperCase();
  }
  function bulkRemoveListValues() {
    const ta = $("bulkRemoveValues");
    if (!ta) return [];
    const seen = new Set();
    const out = [];
    const parts = String(ta.value || "").split(/[\s,;]+/);
    for (let i = 0; i < parts.length; i++) {
      const raw = parts[i].trim();
      if (!raw) continue;
      const key = bulkMatchKey(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, label: raw });
    }
    return out;
  }
  function setBulkRemoveMsg(text, cls) {
    const el = $("bulkRemoveMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function populateBulkRemoveCols() {
    const sel = $("bulkRemoveColSelect");
    if (!sel) return;
    sel.innerHTML = engine.cols.map((col, i) =>
      `<option value="${i}">${esc(colX(i))} · ${esc(col.header || "(blank)")} (#${i})</option>`
    ).join("");
    if (IDX.cn !== undefined && IDX.cn >= 0) sel.value = String(IDX.cn);
    else sel.value = "0";
  }
  function refreshBulkRemoveCounts() {
    const fEl = $("bulkRemoveFilteredCount");
    const aEl = $("bulkRemoveAllCount");
    if (fEl) fEl.textContent = `(${fmtInt(state.refs.length)} rows)`;
    if (aEl) aEl.textContent = `(${fmtInt(engine.rowCount())} rows)`;
  }
  function bulkAllActiveRefs() {
    const out = [];
    const del = engine.deleted || new Set();
    const pubDel = engine.pubDeleted || new Set();
    for (let i = 0; i < engine.nBase; i++) {
      if (del.has(i) || pubDel.has(i)) continue;
      out.push(i);
    }
    const local = engine.local || [];
    for (let li = 0; li < local.length; li++) out.push(engine.nBase + li);
    return out;
  }
  function bulkPreviewRow(ref) {
    const cCn = IDX.cn !== undefined && IDX.cn >= 0 ? IDX.cn : engine.findCol("cn");
    const cSt = IDX.status !== undefined && IDX.status >= 0 ? IDX.status : engine.findCol("status");
    const cHub = engine.findCol("main station");
    return {
      ref,
      cn: cCn >= 0 ? String(engine.getValue(ref, cCn) || "") : "",
      status: cSt >= 0 ? String(engine.getValue(ref, cSt) || "") : "",
      hub: cHub >= 0 ? String(engine.getValue(ref, cHub) || "") : "",
      source: engine.isLocal(ref) ? "Local added" : "Base",
    };
  }

  function computeBulkRemovePlan() {
    const mode = bulkRemoveSelectedMode();
    const col = bulkRemoveSelectedCol();
    const deleteRefs = [];
    const preview = [];
    let candidates;
    let targetValues = null;
    let scopeRows = 0;
    let matchedRows = 0;
    let protectedCount = 0;
    let unmatchedValues = [];

    if (mode === "filtered") {
      candidates = state.refs.slice();
    } else if (mode === "all") {
      candidates = bulkAllActiveRefs();
    } else {
      if (col < 0 || !engine.cols[col]) return null;
      targetValues = bulkRemoveListValues();
      if (!targetValues.length) {
        return {
          mode, col, scopeRows: 0, matchedRows: 0, deleteRefs: [],
          protectedCount: 0, unmatchedValues: [], preview: [],
          listValues: 0, targetValues: [],
        };
      }
      const targetKeys = new Set(targetValues.map((v) => v.key));
      candidates = bulkAllActiveRefs();
      const matchedKeys = new Set();
      for (let i = 0; i < candidates.length; i++) {
        const ref = candidates[i];
        const key = bulkMatchKey(engine.getValue(ref, col));
        if (!targetKeys.has(key)) continue;
        scopeRows++;
        matchedKeys.add(key);
        const isProtected = engine.isPublishedLocal(ref) || engine.isPublishedDeletedBase(ref);
        if (isProtected) {
          protectedCount++;
          continue;
        }
        deleteRefs.push(ref);
        if (preview.length < 25) preview.push(bulkPreviewRow(ref));
      }
      unmatchedValues = targetValues.filter((v) => !matchedKeys.has(v.key)).map((v) => v.label);
      return {
        mode, col, scopeRows: candidates.length, matchedRows: scopeRows, deleteRefs,
        protectedCount, unmatchedValues, preview,
        listValues: targetValues.length, targetValues,
      };
    }

    scopeRows = candidates.length;
    for (let i = 0; i < candidates.length; i++) {
      const ref = candidates[i];
      matchedRows++;
      const isProtected = engine.isPublishedLocal(ref) || engine.isPublishedDeletedBase(ref);
      if (isProtected) {
        protectedCount++;
        continue;
      }
      deleteRefs.push(ref);
      if (preview.length < 25) preview.push(bulkPreviewRow(ref));
    }
    return {
      mode, col, scopeRows, matchedRows, deleteRefs, protectedCount,
      unmatchedValues, preview, listValues: 0, targetValues: [],
    };
  }

  function renderBulkRemovePlan() {
    const plan = bulkRemovePlan;
    const sumEl = $("bulkRemoveSummary");
    const sec = $("bulkRemovePreviewSection");
    const wrap = $("bulkRemovePreviewWrap");
    const countEl = $("bulkRemovePreviewCount");
    const btn = $("bulkRemoveGoBtn");
    const note = $("bulkRemoveFootNote");
    const confirmEl = $("bulkRemoveConfirm");
    const listBlock = $("bulkRemoveListBlock");
    const listCount = $("bulkRemoveListCount");
    if (listBlock) listBlock.hidden = (bulkRemoveSelectedMode() !== "list");
    if (!plan || !sumEl || !btn) return;
    const confirmed = !!(confirmEl && confirmEl.checked);
    const n = plan.deleteRefs.length;
    const col = plan.col >= 0 ? engine.cols[plan.col] : null;
    const colLabel = col ? `${colX(plan.col)} · ${col.header || "(blank)"}` : "—";
    if (listCount) {
      listCount.textContent = bulkRemoveSelectedMode() === "list"
        ? `${fmtInt(plan.listValues || 0)} unique value(s) list me hain · match column ${colLabel}`
        : "";
    }
    const chips = [];
    if (plan.mode === "list") {
      chips.push(`<span class="pub-chip add">${fmtInt(plan.matchedRows)} matching rows</span>`);
      chips.push(`<span class="pub-chip del">${fmtInt(n)} rows delete hongi</span>`);
      if (plan.unmatchedValues.length) {
        chips.push(`<span class="pub-chip">${fmtInt(plan.unmatchedValues.length)} values unmatched</span>`);
      }
    } else {
      chips.push(`<span class="pub-chip add">${fmtInt(plan.matchedRows)} rows in scope</span>`);
      chips.push(`<span class="pub-chip del">${fmtInt(n)} rows delete hongi</span>`);
    }
    if (plan.protectedCount) {
      chips.push(`<span class="pub-chip">${fmtInt(plan.protectedCount)} published rows protected (skip)</span>`);
    }
    let noteText = "";
    if (plan.mode === "list" && (plan.listValues || 0) === 0) {
      noteText = "Neeche values list paste karein — matching rows ka preview yahan dikhega.";
    } else if (plan.mode === "list" && plan.unmatchedValues.length) {
      const shown = plan.unmatchedValues.slice(0, 10).join(", ");
      noteText = `Unmatched values: ${esc(shown)}` +
        (plan.unmatchedValues.length > 10 ? ` … +${fmtInt(plan.unmatchedValues.length - 10)} more` : "");
    } else if (!n) {
      noteText = plan.mode === "list"
        ? "Koi deletable matching row nahi mili."
        : "Scope me koi deletable row nahi hai.";
    }
    sumEl.innerHTML = chips.join("") +
      `<span class="muted">Mode: ${plan.mode === "list" ? `Pasted list (${esc(colLabel)})` : plan.mode === "filtered" ? "Current filtered result" : "Poora table"} · ` +
      `rows local delete hongi · <strong>Reset local changes</strong> se reversible jab tak publish na karein.</span>`;
    if (sec && wrap) {
      if (!plan.preview.length && plan.mode !== "list" && !n) {
        sec.hidden = true;
        wrap.innerHTML = "";
      } else if (!plan.preview.length) {
        sec.hidden = true;
        wrap.innerHTML = "";
      } else {
        sec.hidden = false;
        if (countEl) {
          countEl.textContent = `(first ${fmtInt(plan.preview.length)} of ${fmtInt(n)} deletable rows)`;
        }
        wrap.innerHTML = `<table class="data-table simple"><thead><tr>` +
          `<th>#</th><th>CN</th><th>Status</th><th>Main Station</th><th>Source</th>` +
          `</tr></thead><tbody>` +
          plan.preview.map((r, i) =>
            `<tr><td>${fmtInt(i + 1)}</td><td>${esc(r.cn || "—")}</td>` +
            `<td>${esc(r.status || "—")}</td><td>${esc(r.hub || "—")}</td>` +
            `<td>${esc(r.source)}</td></tr>`
          ).join("") +
          `</tbody></table>`;
      }
    }
    if (note) {
      note.innerHTML = noteText || (n
        ? `${fmtInt(n)} rows local delete hongi · published rows protected hain · Reset se reversible`
        : "");
    }
    btn.disabled = bulkRemoveBusy || n === 0 || !confirmed;
    btn.textContent = bulkRemoveBusy ? "Removing…" : (n ? `Remove ${fmtInt(n)} Rows` : "Remove Rows");
  }

  function computeAndRenderBulkRemovePlan() {
    try {
      bulkRemovePlan = computeBulkRemovePlan();
      setBulkRemoveMsg("", "");
      renderBulkRemovePlan();
    } catch (err) {
      console.error(err);
      bulkRemovePlan = null;
      setBulkRemoveMsg("Bulk remove preview failed: " + (err && err.message ? err.message : String(err)), "err");
    }
  }

  function scheduleBulkRemovePlan() {
    clearTimeout(bulkRemoveTimer);
    const confirmEl = $("bulkRemoveConfirm");
    if (confirmEl) confirmEl.checked = false;
    if (!bulkRemoveBusy) setBulkRemoveMsg("Calculating matching rows…", "");
    const btn = $("bulkRemoveGoBtn");
    if (btn) btn.disabled = true;
    bulkRemoveTimer = setTimeout(() => {
      if (!isModalOpen($("bulkRemoveModal")) || bulkRemoveBusy) return;
      computeAndRenderBulkRemovePlan();
    }, 80);
  }

  function openBulkRemoveModal() {
    if (!engine.cols.length) return;
    bulkRemoveBusy = false;
    populateBulkRemoveCols();
    const listRadio = document.querySelector('input[name="bulkRemoveMode"][value="list"]');
    if (listRadio) listRadio.checked = true;
    const ta = $("bulkRemoveValues");
    if (ta) ta.value = "";
    const confirmEl = $("bulkRemoveConfirm");
    if (confirmEl) confirmEl.checked = false;
    refreshBulkRemoveCounts();
    setBulkRemoveMsg("", "");
    const btn = $("bulkRemoveGoBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Remove Rows"; }
    const sec = $("bulkRemovePreviewSection");
    if (sec) sec.hidden = true;
    const sum = $("bulkRemoveSummary");
    if (sum) sum.innerHTML = "";
    const note = $("bulkRemoveFootNote");
    if (note) note.textContent = "";
    const block = $("bulkRemoveListBlock");
    if (block) block.hidden = false;
    bulkRemovePlan = null;
    openModal($("bulkRemoveModal"));
    computeAndRenderBulkRemovePlan();
  }

  function closeBulkRemoveModal() {
    if (bulkRemoveBusy) return;
    clearTimeout(bulkRemoveTimer);
    closeModal($("bulkRemoveModal"));
    bulkRemovePlan = null;
  }

  async function runBulkRemove() {
    if (bulkRemoveBusy) return;
    const plan = bulkRemovePlan;
    const confirmEl = $("bulkRemoveConfirm");
    if (!plan || !plan.deleteRefs.length) {
      toast("Koi deletable row nahi mili.");
      return;
    }
    if (!confirmEl || !confirmEl.checked) {
      setBulkRemoveMsg("Pehle confirmation checkbox tick karein.", "warn");
      return;
    }
    bulkRemoveBusy = true;
    const btn = $("bulkRemoveGoBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Removing…"; }
    setBulkRemoveMsg(`Removing ${fmtInt(plan.deleteRefs.length)} rows…`, "");
    try {
      const res = await engine.deleteRows(plan.deleteRefs);
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: true });
      refreshInsightViews();
      bulkRemoveBusy = false;
      clearTimeout(bulkRemoveTimer);
      closeModal($("bulkRemoveModal"));
      bulkRemovePlan = null;
      toast(`${fmtInt(res.deleted)} rows removed ✓` +
        (res.skipped ? ` · ${fmtInt(res.skipped)} skipped` : ""));
    } catch (err) {
      console.error(err);
      bulkRemoveBusy = false;
      setBulkRemoveMsg("Bulk remove failed: " + (err && err.message ? err.message : String(err)), "err");
      if (btn) { btn.disabled = false; btn.textContent = `Remove ${fmtInt(plan.deleteRefs.length)} Rows`; }
    }
  }

  /* ============================================================
   * Fix Dates & Formulas
   * ============================================================ */
  let dateFixBusy = false;
  let dateFixTimer = null;
  let dateFixDiag = null;

  function dateFixSelectedOrder() {
    const el = document.querySelector('input[name="dateFixOrder"]:checked');
    return el && el.value === "dmy" ? "dmy" : "mdy";
  }
  function setDateFixMsg(text, cls) {
    const el = $("dateFixMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function dateFixDiagnostics() {
    const keys = ["Q", "V", "AF", "BS"];
    const colsByX = {};
    engine.cols.forEach((col, i) => { if (keys.indexOf(col.x) !== -1) colsByX[col.x] = i; });
    const cols = Object.keys(colsByX).map((x) => colsByX[x]);
    let slash = 0, ambiguous = 0;
    const samples = [];
    const scanRef = (ref) => {
      for (let k = 0; k < cols.length; k++) {
        const raw = engine.getValue(ref, cols[k]);
        const v = String(raw == null ? "" : raw).trim();
        const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]|$)/.exec(v);
        if (!m) continue;
        const a = +m[1], b = +m[2];
        slash++;
        if (a <= 12 && b <= 12) ambiguous++;
        if (samples.length < 5) samples.push(v);
      }
    };
    const del = engine.deleted || new Set();
    const pubDel = engine.pubDeleted || new Set();
    for (let i = 0; i < engine.nBase; i++) {
      if (del.has(i) || pubDel.has(i)) continue;
      scanRef(i);
    }
    const local = engine.local || [];
    for (let li = 0; li < local.length; li++) scanRef(engine.nBase + li);
    return { slash, ambiguous, samples };
  }
  function renderDateFixSummary() {
    const sumEl = $("dateFixSummary");
    if (!sumEl || !window.HubFormulas) return;
    const current = window.HubFormulas.getSlashDateOrder ? window.HubFormulas.getSlashDateOrder() : "mdy";
    const selected = dateFixSelectedOrder();
    const curLabel = current === "dmy" ? "D/M/YYYY (EU)" : "M/D/YYYY (US)";
    const selLabel = selected === "dmy" ? "D/M/YYYY (EU)" : "M/D/YYYY (US)";
    const d = dateFixDiag;
    const chips = [
      `<span class="pub-chip">Current setting: ${esc(curLabel)}</span>`,
      `<span class="pub-chip ${selected === current ? "add" : "edit"}">Apply par: ${esc(selLabel)}</span>`,
    ];
    if (d) {
      chips.push(`<span class="pub-chip">${fmtInt(d.slash)} slash-date values</span>`);
      if (d.ambiguous) chips.push(`<span class="pub-chip edit">${fmtInt(d.ambiguous)} ambiguous dates</span>`);
    }
    let note = "";
    if (!d) {
      note = "Dates check ho rahi hain…";
    } else if (!d.slash) {
      note = "Current data me koi slash-date value nahi mili — sab dates ISO / serial format me hain.";
    } else if (d.ambiguous) {
      note = `Ambiguous dates (dono numbers ≤12) selected format <strong>${esc(selLabel)}</strong> ke mutabiq interpret hongi. ` +
        `Example: ${esc(d.samples.slice(0, 3).join(", "))}. Published imported rows US M/D/YYYY me hain, is liye US setting recommended hai.`;
    } else {
      note = "Tamam slash dates unambiguous hain — parser dono formats auto handle kar leta hai. Apply se formulas dobara calculate ho jayenge.";
    }
    sumEl.innerHTML = chips.join("") + `<span class="muted">${note}</span>`;
  }
  function setDateFixControlsBusy(busy) {
    const btn = $("dateFixGoBtn");
    if (btn) {
      btn.disabled = !!busy;
      btn.textContent = busy ? "Recalculating…" : "Apply & Recalculate";
    }
    for (const id of ["dateFixClose", "dateFixCancel"]) {
      const el = $(id);
      if (el) el.disabled = !!busy;
    }
    const radios = document.querySelectorAll('input[name="dateFixOrder"]');
    for (let i = 0; i < radios.length; i++) radios[i].disabled = !!busy;
  }
  function openDateFixModal() {
    if (!engine.cols.length || !window.HubFormulas || dateFixBusy) return;
    const current = window.HubFormulas.getSlashDateOrder ? window.HubFormulas.getSlashDateOrder() : "mdy";
    const radio = document.querySelector(`input[name="dateFixOrder"][value="${current}"]`);
    if (radio) radio.checked = true;
    setDateFixMsg("", "");
    dateFixDiag = null;
    setDateFixControlsBusy(false);
    openModal($("dateFixModal"));
    renderDateFixSummary();
    clearTimeout(dateFixTimer);
    dateFixTimer = setTimeout(() => {
      if (!isModalOpen($("dateFixModal")) || dateFixBusy) return;
      try {
        dateFixDiag = dateFixDiagnostics();
        renderDateFixSummary();
      } catch (err) {
        console.error(err);
        setDateFixMsg("Date check failed: " + (err && err.message ? err.message : String(err)), "err");
      }
    }, 30);
  }
  function closeDateFixModal() {
    if (dateFixBusy) return;
    clearTimeout(dateFixTimer);
    closeModal($("dateFixModal"));
    dateFixDiag = null;
  }
  async function applyDateFix() {
    if (dateFixBusy || !window.HubFormulas) return;
    const order = dateFixSelectedOrder();
    dateFixBusy = true;
    setDateFixControlsBusy(true);
    setDateFixMsg("Date setting save ho rahi hai aur tamam 30 formula columns recalculate ho rahe hain… (10–15 seconds lag sakte hain, modal band na karein)", "");
    await new Promise((r) => setTimeout(r, 50));
    try {
      window.HubFormulas.setSlashDateOrder(order, true);
      const st = window.HubFormulas.recalcAll(engine);
      if (engine._persistLocalRange && engine.local.length) {
        await engine._persistLocalRange(0, engine.local.length);
      }
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: false });
      refreshInsightViews();
      renderHelpFormulaInfo();
      dateFixBusy = false;
      clearTimeout(dateFixTimer);
      closeModal($("dateFixModal"));
      dateFixDiag = null;
      setDateFixControlsBusy(false);
      const label = order === "dmy" ? "D/M/YYYY (EU)" : "M/D/YYYY (US)";
      toast(`Date format set: ${label} ✓ · formulas recalculated` +
        (st && st.ms ? ` (${fmtInt(st.ms)} ms)` : ""));
    } catch (err) {
      console.error(err);
      dateFixBusy = false;
      setDateFixControlsBusy(false);
      setDateFixMsg("Fix failed: " + (err && err.message ? err.message : String(err)), "err");
    }
  }

  /* ============================================================
   * Sheet 3 — live editable lookup sheet
   * Edits mutate the in-memory Sheet3 payload, rebuild lookup maps and
   * recalculate all formulas so changes apply to the "all" data live.
   * ============================================================ */
  const SHEET3_FILE = "Sheet3.json.gz";
  const SHEET3_EDIT_KEY = "hubpn_sheet3_edits_v1";
  const SHEET3_LOOKUP_COLS = { E: 1, F: 1, M: 1, N: 1, AA: 1, AC: 1, AH: 1 };
  const sheet3State = {
    loaded: false,
    columns: [],
    headers: {},
    rows: [],
    orig: new Map(),      // row array index -> pristine row snapshot
    edits: {},            // excel row number -> { colLetter: value }
    search: "",
    page: 1,
    pageSize: 50,
    filtered: [],
    editingIdx: -1,
    saveBusy: false,
    resetBusy: false,
    busy: false,
  };

  function sheet3Payload() {
    const F = window.HubFormulas;
    return F && F.sheets ? F.sheets[SHEET3_FILE] : null;
  }
  function sheet3Cell(row, ci) {
    const v = row[ci + 1];
    return v == null ? "" : String(v);
  }
  function sheet3Header(ci) {
    const letter = sheet3State.columns[ci];
    const h = sheet3State.headers ? sheet3State.headers[letter] : "";
    return h ? `${letter} · ${h}` : letter;
  }
  function sheet3ColWidth(ci) {
    const label = sheet3Header(ci);
    return Math.min(190, Math.max(82, label.length * 7 + 44));
  }
  function sheet3EditCellCount() {
    let n = 0;
    for (const rowNo of Object.keys(sheet3State.edits || {})) {
      const e = sheet3State.edits[rowNo];
      if (e) n += Object.keys(e).length;
    }
    return n;
  }
  function sheet3EditRowCount() {
    let n = 0;
    for (const rowNo of Object.keys(sheet3State.edits || {})) {
      if (sheet3State.edits[rowNo] && Object.keys(sheet3State.edits[rowNo]).length) n++;
    }
    return n;
  }
  function sheet3LoadEdits() {
    let parsed = null;
    try {
      const raw = localStorage.getItem(SHEET3_EDIT_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch (e) { parsed = null; }
    const clean = {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const rowNo of Object.keys(parsed)) {
        if (!/^\d+$/.test(rowNo)) continue;
        const src = parsed[rowNo];
        if (!src || typeof src !== "object" || Array.isArray(src)) continue;
        const out = {};
        for (const letter of Object.keys(src)) {
          if (!SHEET3_LOOKUP_COLS[letter] && sheet3State.columns.indexOf(letter) === -1) continue;
          out[letter] = src[letter] == null ? "" : String(src[letter]);
        }
        if (Object.keys(out).length) clean[rowNo] = out;
      }
    }
    sheet3State.edits = clean;
  }
  function sheet3SaveEdits() {
    try {
      if (Object.keys(sheet3State.edits).length) {
        localStorage.setItem(SHEET3_EDIT_KEY, JSON.stringify(sheet3State.edits));
      } else {
        localStorage.removeItem(SHEET3_EDIT_KEY);
      }
    } catch (e) { console.warn("Sheet3 edits save nahi hue:", e); }
  }
  function sheet3ApplyStoredEdits() {
    const rows = sheet3State.rows;
    const idxByNo = new Map();
    for (let i = 0; i < rows.length; i++) idxByNo.set(String(rows[i][0]), i);
    const cols = sheet3State.columns;
    for (const rowNo of Object.keys(sheet3State.edits)) {
      const idx = idxByNo.get(rowNo);
      if (idx === undefined) continue;
      const row = rows[idx];
      const ed = sheet3State.edits[rowNo];
      let snap = sheet3State.orig.get(idx);
      for (const letter of Object.keys(ed)) {
        const ci = cols.indexOf(letter);
        if (ci < 0) continue;
        if (!snap) { snap = row.slice(); sheet3State.orig.set(idx, snap); }
        row[ci + 1] = ed[letter];
      }
    }
  }

  /** Called in boot right after lookup sheets load, before attachFormulas recalc. */
  function initSheet3Live() {
    const payload = sheet3Payload();
    if (!payload || !Array.isArray(payload.rows) || !Array.isArray(payload.columns)) {
      sheet3State.loaded = false;
      return;
    }
    sheet3State.loaded = true;
    sheet3State.columns = payload.columns.slice();
    sheet3State.headers = payload.headers || {};
    sheet3State.rows = payload.rows;
    sheet3State.orig = new Map();
    sheet3LoadEdits();
    sheet3ApplyStoredEdits();
    if (sheet3EditCellCount() > 0 && window.HubFormulas && window.HubFormulas.rebuildLookups) {
      window.HubFormulas.rebuildLookups();
    }
  }

  function isSheet3Active() {
    const v = document.getElementById("view-sheet3");
    return !!(v && v.classList.contains("active"));
  }

  function refreshSheet3Table(opts) {
    opts = opts || {};
    if (!sheet3State.loaded) return;
    if (opts.resetPage) sheet3State.page = 1;
    const tokens = sheet3State.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    const rows = sheet3State.rows;
    const nCols = sheet3State.columns.length;
    for (let i = 0; i < rows.length; i++) {
      if (!tokens.length) { out.push(i); continue; }
      const row = rows[i];
      let ok = true;
      for (let t = 0; t < tokens.length && ok; t++) {
        const tok = tokens[t];
        let found = false;
        for (let ci = 0; ci < nCols; ci++) {
          if (String(row[ci + 1] == null ? "" : row[ci + 1]).toLowerCase().indexOf(tok) !== -1) {
            found = true;
            break;
          }
        }
        if (!found) ok = false;
      }
      if (ok) out.push(i);
    }
    sheet3State.filtered = out;
    renderSheet3Head();
    renderSheet3Body();
    const editCells = sheet3EditCellCount();
    const editRows = sheet3EditRowCount();
    const meta = $("sheet3Meta");
    if (meta) {
      const st = engine.formulaStatus ? engine.formulaStatus() : { loaded: false };
      meta.textContent = `Sheet3 · ${fmtInt(rows.length)} rows × ${fmtInt(nCols)} columns · ` +
        `${st.loaded ? "live formulas ✓" : "formulas loading"} · ` +
        `local Sheet3 edits: ${fmtInt(editRows)} row${editRows === 1 ? "" : "s"} / ${fmtInt(editCells)} cell${editCells === 1 ? "" : "s"}`;
    }
    const ei = $("sheet3EditsInfo");
    if (ei) {
      ei.textContent = editCells
        ? `${fmtInt(editCells)} edited cell${editCells === 1 ? "" : "s"} (${fmtInt(editRows)} row${editRows === 1 ? "" : "s"}) — changes all-sheet formulas par live apply hain`
        : "Koi local Sheet3 edit nahi — original lookup values";
    }
    const resetBtn = $("sheet3ResetBtn");
    if (resetBtn) resetBtn.disabled = editCells === 0 || sheet3State.busy;
    const expBtn = $("sheet3ExportBtn");
    if (expBtn) expBtn.disabled = sheet3State.busy;
  }

  function renderSheet3Head() {
    const cols = sheet3State.columns;
    const cg = $("sheet3Colgroup");
    if (cg) {
      let h = `<col style="width:${ACTION_W}px" /><col style="width:70px" />`;
      for (let ci = 0; ci < cols.length; ci++) h += `<col style="width:${sheet3ColWidth(ci)}px" />`;
      cg.innerHTML = h;
    }
    let html = `<tr><th class="actions-th" style="width:${ACTION_W}px">Actions</th><th style="width:70px">Row</th>`;
    for (let ci = 0; ci < cols.length; ci++) {
      const letter = cols[ci];
      const isLk = !!SHEET3_LOOKUP_COLS[letter];
      const title = `${sheet3Header(ci)}${isLk ? " · formula lookup column" : ""}`;
      html += `<th class="${isLk ? "s3-lookup-th" : ""}" title="${escAttr(title)}">` +
        `<div class="th-inner"><span class="th-text">${esc(sheet3Header(ci))}</span>` +
        (isLk ? `<span class="th-fx" title="Formula lookup column — edit karne par all-sheet formulas recalc hote hain">ƒ</span>` : "") +
        `</div></th>`;
    }
    html += "</tr>";
    $("sheet3Thead").innerHTML = html;
  }

  function renderSheet3Body() {
    const cols = sheet3State.columns;
    const list = sheet3State.filtered;
    const total = list.length;
    const size = sheet3State.pageSize;
    const pages = Math.max(1, Math.ceil(total / size));
    if (sheet3State.page > pages) sheet3State.page = pages;
    if (sheet3State.page < 1) sheet3State.page = 1;
    const start = total ? (sheet3State.page - 1) * size : 0;
    const end = Math.min(total, start + size);
    const tbody = $("sheet3Tbody");
    if (!total) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="${cols.length + 2}">Koi Sheet3 row match nahi hui — search change karein.</td></tr>`;
    } else {
      const parts = [];
      for (let k = start; k < end; k++) {
        const idx = list[k];
        const row = sheet3State.rows[idx];
        const rowNo = String(row[0]);
        const isEdited = !!(sheet3State.edits[rowNo] && Object.keys(sheet3State.edits[rowNo]).length);
        parts.push(`<tr data-s3-idx="${idx}" class="${isEdited ? "row-edited" : ""}">`);
        parts.push(`<td class="actions-td"><div class="row-actions">` +
          `<button type="button" class="icon-btn primary" data-s3-act="edit" data-s3-idx="${idx}" title="Edit Sheet3 row">Edit</button>` +
          `</div></td>`);
        parts.push(`<td class="num" title="Excel row ${escAttr(rowNo)}">${esc(rowNo)}</td>`);
        for (let ci = 0; ci < cols.length; ci++) {
          const v = sheet3Cell(row, ci);
          const letter = cols[ci];
          const cls = [];
          if (v === "") cls.push("empty-val");
          const editedCell = !!(sheet3State.edits[rowNo] && Object.prototype.hasOwnProperty.call(sheet3State.edits[rowNo], letter));
          if (editedCell) cls.push("s3-edited-cell");
          parts.push(`<td class="${cls.join(" ")}" title="${escAttr(v)}">${esc(v)}</td>`);
        }
        parts.push("</tr>");
      }
      tbody.innerHTML = parts.join("");
    }
    let info;
    if (!total) {
      info = "No matching Sheet3 rows";
    } else {
      info = `Showing ${fmtInt(start + 1)}–${fmtInt(end)} of ${fmtInt(total)} Sheet3 rows` +
        (total !== sheet3State.rows.length ? ` filtered (of ${fmtInt(sheet3State.rows.length)} total)` : "") +
        ` · Page ${fmtInt(sheet3State.page)} of ${fmtInt(pages)}`;
    }
    $("sheet3TableInfo").textContent = info;
    $("sheet3PageNum").textContent = `${fmtInt(sheet3State.page)} / ${fmtInt(pages)}`;
    const jump = $("sheet3PageJump");
    jump.max = String(pages);
    if (document.activeElement !== jump) jump.value = String(sheet3State.page);
    $("sheet3FirstPage").disabled = $("sheet3PrevPage").disabled = sheet3State.page <= 1;
    $("sheet3NextPage").disabled = $("sheet3LastPage").disabled = sheet3State.page >= pages;
  }

  function goSheet3Page(p) {
    const total = sheet3State.filtered.length;
    const pages = Math.max(1, Math.ceil(total / sheet3State.pageSize));
    p = Math.max(1, Math.min(pages, Number(p) || 1));
    sheet3State.page = p;
    renderSheet3Body();
    const wrap = $("sheet3TableWrap");
    if (wrap) wrap.scrollTop = 0;
  }

  function setSheet3RowMsg(text, cls) {
    const el = $("sheet3RowMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function setSheet3ModalBusy(busy) {
    for (const id of ["sheet3RowSave", "sheet3RowCancel", "sheet3RowClose"]) {
      const el = $(id);
      if (el) el.disabled = !!busy;
    }
    const save = $("sheet3RowSave");
    if (save) save.textContent = busy ? "Recalculating…" : "Save & Recalculate";
    const inputs = document.querySelectorAll("#sheet3FormGrid input");
    for (let i = 0; i < inputs.length; i++) inputs[i].disabled = !!busy;
  }

  function openSheet3RowModal(idx) {
    if (!sheet3State.loaded || sheet3State.saveBusy) return;
    const row = sheet3State.rows[idx];
    if (!row) return;
    sheet3State.editingIdx = idx;
    const cols = sheet3State.columns;
    const parts = [];
    for (let ci = 0; ci < cols.length; ci++) {
      const letter = cols[ci];
      const isLk = !!SHEET3_LOOKUP_COLS[letter];
      const h = sheet3State.headers ? sheet3State.headers[letter] : "";
      parts.push(`<label data-s3col="${ci}">` +
        `<span>${esc(h || letter)}<span class="f-col">${esc(letter)}</span>${isLk ? `<span class="f-fx" title="Formula lookup column">ƒ</span>` : ""}</span>` +
        `<input id="s3f_${ci}" data-s3col="${ci}" type="text" autocomplete="off" spellcheck="false" value="${escAttr(sheet3Cell(row, ci))}" />` +
        `</label>`);
    }
    $("sheet3FormGrid").innerHTML = parts.join("");
    $("sheet3RowTitle").textContent = `Edit Sheet3 Row ${row[0]}`;
    setSheet3RowMsg("", "");
    setSheet3ModalBusy(false);
    openModal($("sheet3RowModal"));
    setTimeout(() => {
      const el = $("s3f_0");
      if (el) { el.focus(); if (el.select) el.select(); }
    }, 30);
  }
  function closeSheet3RowModal() {
    if (sheet3State.saveBusy) return;
    closeModal($("sheet3RowModal"));
    sheet3State.editingIdx = -1;
  }

  async function saveSheet3RowForm(e) {
    e.preventDefault();
    if (sheet3State.saveBusy || !sheet3State.loaded) return;
    const idx = sheet3State.editingIdx;
    const row = sheet3State.rows[idx];
    if (!row) { closeSheet3RowModal(); return; }
    const cols = sheet3State.columns;
    const nCols = cols.length;
    const newVals = new Array(nCols);
    let changed = false;
    let changedLookup = false;
    let snap = sheet3State.orig.get(idx);
    for (let ci = 0; ci < nCols; ci++) {
      const inp = $("s3f_" + ci);
      const v = inp ? inp.value : "";
      newVals[ci] = v;
      if (v !== sheet3Cell(row, ci)) {
        changed = true;
        if (SHEET3_LOOKUP_COLS[cols[ci]]) changedLookup = true;
      }
    }
    if (!changed) {
      setSheet3RowMsg("Koi change nahi hua.", "");
      return;
    }
    if (!snap) { snap = row.slice(); sheet3State.orig.set(idx, snap); }
    const rowNo = String(row[0]);
    const ed = Object.assign({}, sheet3State.edits[rowNo] || {});
    for (let ci = 0; ci < nCols; ci++) {
      const letter = cols[ci];
      const origVal = snap[ci + 1] == null ? "" : String(snap[ci + 1]);
      if (newVals[ci] !== origVal) ed[letter] = newVals[ci];
      else delete ed[letter];
      row[ci + 1] = newVals[ci];
    }
    if (Object.keys(ed).length) sheet3State.edits[rowNo] = ed;
    else delete sheet3State.edits[rowNo];
    sheet3SaveEdits();
    refreshSheet3Table({ resetPage: false });

    setSheet3ModalBusy(true);
    sheet3State.saveBusy = true;
    sheet3State.busy = true;
    const lookupMsg = changedLookup
      ? "Sheet3 save ho gayi — lookup formulas recalculate ho rahe hain… (10–15 seconds)"
      : "Sheet3 save ho gayi — koi lookup column change nahi hua, formulas wahi rahenge.";
    setSheet3RowMsg(lookupMsg, "");
    await new Promise((r) => setTimeout(r, 50));
    try {
      let st = null;
      if (changedLookup) {
        if (!window.HubFormulas) throw new Error("Formula engine loaded nahi hai.");
        window.HubFormulas.rebuildLookups();
        st = window.HubFormulas.recalcAll(engine);
        if (engine._persistLocalRange && engine.local.length) {
          await engine._persistLocalRange(0, engine.local.length);
        }
        refreshQuickSelects();
        datalistsDirty = true;
        applyFilters({ resetPage: false });
        refreshInsightViews();
        renderHelpFormulaInfo();
      }
      sheet3State.saveBusy = false;
      sheet3State.busy = false;
      setSheet3ModalBusy(false);
      closeModal($("sheet3RowModal"));
      sheet3State.editingIdx = -1;
      refreshSheet3Table({ resetPage: false });
      if (changedLookup) {
        toast(`Sheet3 updated ✓ · all-sheet formulas recalculated` +
          (st && st.ms ? ` (${fmtInt(st.ms)} ms)` : ""));
      } else {
        toast("Sheet3 updated ✓ (lookup columns unchanged — formulas same)");
      }
    } catch (err) {
      console.error(err);
      sheet3State.saveBusy = false;
      sheet3State.busy = false;
      setSheet3ModalBusy(false);
      refreshSheet3Table({ resetPage: false });
      setSheet3RowMsg("Sheet3 save/recalc fail: " + (err && err.message ? err.message : String(err)), "err");
    }
  }

  async function resetSheet3Edits() {
    if (sheet3State.busy || !sheet3State.loaded) return;
    if (!sheet3EditCellCount()) { toast("Koi Sheet3 edit nahi hai."); return; }
    if (!window.confirm("Sheet3 ke tamam local edits hata kar original lookup values wapis laayein? Is se all-sheet formulas dobara recalculate honge.")) return;
    sheet3State.busy = true;
    refreshSheet3Table({ resetPage: false });
    const meta = $("sheet3Meta");
    if (meta) meta.textContent = "Sheet3 reset ho rahi hai — formulas recalculate ho rahe hain… (10–15 seconds)";
    await new Promise((r) => setTimeout(r, 50));
    try {
      const cols = sheet3State.columns;
      for (const [idx, snap] of sheet3State.orig.entries()) {
        const row = sheet3State.rows[idx];
        if (!row || !snap) continue;
        for (let ci = 0; ci < cols.length; ci++) row[ci + 1] = snap[ci + 1];
      }
      sheet3State.orig = new Map();
      sheet3State.edits = {};
      sheet3SaveEdits();
      let st = null;
      if (window.HubFormulas) {
        window.HubFormulas.rebuildLookups();
        st = window.HubFormulas.recalcAll(engine);
        if (engine._persistLocalRange && engine.local.length) {
          await engine._persistLocalRange(0, engine.local.length);
        }
      }
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: false });
      refreshInsightViews();
      renderHelpFormulaInfo();
      sheet3State.busy = false;
      refreshSheet3Table({ resetPage: false });
      toast("Sheet3 edits reset ✓ · original values wapis" + (st && st.ms ? ` (${fmtInt(st.ms)} ms)` : ""));
    } catch (err) {
      console.error(err);
      sheet3State.busy = false;
      refreshSheet3Table({ resetPage: false });
      toast("Sheet3 reset fail: " + (err && err.message ? err.message : String(err)));
    }
  }

  function exportSheet3Csv() {
    if (!sheet3State.loaded || sheet3State.busy) return;
    const list = sheet3State.filtered.slice();
    if (!list.length) { toast("Sheet3 me koi row export karne ke liye nahi."); return; }
    const cols = sheet3State.columns;
    let csv = "\uFEFF" + ["Excel Row"].concat(cols.map((_, ci) => sheet3Header(ci))).map(csvCell).join(",") + "\r\n";
    const rows = sheet3State.rows;
    for (let k = 0; k < list.length; k++) {
      const row = rows[list[k]];
      let line = csvCell(row[0]);
      for (let ci = 0; ci < cols.length; ci++) line += "," + csvCell(sheet3Cell(row, ci));
      csv += line + "\r\n";
    }
    downloadBlob(new Blob([csv], { type: EXPORT_MIME.csv }), `Sheet3-${dateStamp()}.csv`);
    toast(`Sheet3 CSV download ho gayi ✓ (${fmtInt(list.length)} rows)`);
  }

  /* Refresh dashboard / last-activity pivots when their view is currently visible. */
  function refreshInsightViews() {
    if (isDsdvActive()) refreshDsdv();
    const dashView = document.getElementById("view-dashboard");
    if (dashView && dashView.classList.contains("active") && window.HubDashboard) {
      window.HubDashboard.refresh();
    }
    const laView = document.getElementById("view-lastactivity");
    if (laView && laView.classList.contains("active") && window.HubLastActivity) {
      window.HubLastActivity.refresh();
    }
    const codView = document.getElementById("view-logisticscod");
    if (codView && codView.classList.contains("active") && window.HubLogisticsCOD) {
      window.HubLogisticsCOD.refresh();
    }
  }

  /* Called by other views (e.g. dashboard drill-down inline edit) after they
   * mutate the engine, so the table, quick filters and dashboard stay in sync. */
  function notifyDataChanged(opts) {
    opts = opts || {};
    if (engine.cols.length) {
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: !!opts.resetPage });
    }
    refreshInsightViews();
  }

  window.HubApp = { openRowModal, notifyDataChanged, getFilteredRefs: () => state.refs.slice() };

  async function resetAllLocal() {
    const s = engine.changeSummary();
    const total = s.added + s.edited + s.deleted;
    if (!total) { toast("Koi local change nahi hai."); return; }
    const msg = "Reset local changes?\n\n" +
      `${fmtInt(s.added)} added, ${fmtInt(s.edited)} edited, ${fmtInt(s.deleted)} deleted rows discard ho jayengi ` +
      `aur original "all" sheet data wapis aa jayega.` +
      (engine.publishedInfo ? "\n\nPublished (shared) rows barqarar rahengi (un ke local overrides discard ho jayenge)." : "");
    if (!window.confirm(msg)) return;
    try {
      await engine.resetLocal();
      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: true });
      refreshInsightViews();
      toast("Original data restore ho gaya ✓");
    } catch (err) {
      console.error(err);
      toast("Reset failed: " + err.message);
    }
  }

  /* ============================================================
   * Publish modal (GitHub Contents API → data/published.json)
   * ============================================================ */
  function showPublishMsg(text, cls) {
    const el = $("publishMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function setPublishProgress(text, pct) {
    const wrap = $("publishProgressWrap");
    const bar = $("publishProgressBar");
    const txt = $("publishProgressText");
    if (!wrap) return;
    if (!text && !pct) wrap.hidden = true;
    else wrap.hidden = false;
    if (bar) bar.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + "%";
    if (txt) txt.textContent = text || "";
  }
  function renderPublishSummary() {
    const host = $("publishSummary");
    if (!host) return;
    const s = engine.changeSummary();
    const total = s.added + s.edited + s.deleted;
    host.innerHTML =
      `<span class="pub-chip add">+${fmtInt(s.added)} added</span>` +
      `<span class="pub-chip edit">${fmtInt(s.edited)} edited</span>` +
      `<span class="pub-chip del">${fmtInt(s.deleted)} deleted</span>` +
      `<span class="muted">${total
        ? "Ye changes shared published overlay me merge + chunked commit honge. Publish ke baad aap ke personal changes clear ho jayenge; published added rows ke edits bhi publish ho jayenge (delete locked rehti hai)."
        : "Koi personal local change nahi hai — pehle kuch add / edit / delete karein."}</span>`;
  }
  function syncPublishGoBtn() {
    const btn = $("publishGoBtn");
    if (!btn) return;
    const s = engine.changeSummary();
    btn.disabled = publishBusy || (s.added + s.edited + s.deleted) === 0;
  }
  function setPublishBusyUi(busy) {
    publishBusy = !!busy;
    for (const id of ["publishToken", "publishRemember", "publishMessage", "publishClose", "publishCancel", "publishDownloadBtn"]) {
      const el = $(id);
      if (el) el.disabled = publishBusy;
    }
    updateResetButtons();
    syncPublishGoBtn();
  }
  function openPublishModal() {
    if (publishBusy) return;
    const P = window.HubPublish;
    if (!P) { toast("Publish module load nahi hua — page refresh karein."); return; }
    const s = engine.changeSummary();
    if ((s.added + s.edited + s.deleted) === 0) {
      toast("Publish karne ke liye koi local change nahi hai.");
      return;
    }
    const saved = P.getToken();
    $("publishToken").value = saved;
    $("publishRemember").checked = !!saved;
    $("publishMessage").value = "";
    $("publishMessage").placeholder =
      `Publish local changes (+${s.added} added, ${s.edited} edited, ${s.deleted} deleted)`;
    setPublishProgress("", 0);
    showPublishMsg("", "");
    renderPublishSummary();
    syncPublishGoBtn();
    openModal($("publishModal"));
    setTimeout(() => {
      const target = saved ? $("publishGoBtn") : $("publishToken");
      if (target) target.focus();
    }, 30);
  }
  function closePublishModal() {
    if (publishBusy) return;
    closeModal($("publishModal"));
  }
  function downloadLocalChangesFile() {
    const s = engine.changeSummary();
    if ((s.added + s.edited + s.deleted) === 0) {
      showPublishMsg("Download karne ke liye koi local change nahi hai.", "err");
      return;
    }
    const patch = engine.collectLocalPatch();
    const out = {
      version: 1,
      publishedAt: new Date().toISOString(),
      baseRows: patch.baseRows,
      added: patch.added,
      addedEdits: patch.addedEdits || {},
      edits: patch.edits,
      deleted: patch.deleted,
    };
    const now = new Date();
    const pad = (x) => String(x).padStart(2, "0");
    const name = "hubpn-local-changes-" + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
      "-" + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds()) + ".json";
    downloadBlob(new Blob([JSON.stringify(out)], { type: "application/json;charset=utf-8" }), name);
    showPublishMsg(
      "Changes file download ho gayi: " + name + " (+" + fmtInt(s.added) + " added, " +
      fmtInt(s.edited) + " edited, " + fmtInt(s.deleted) + " deleted). Isay admin ko dein ya Downloads folder me rakhein.",
      "ok"
    );
  }
  async function runPublish() {
    if (publishBusy) return;
    const P = window.HubPublish;
    if (!P) { showPublishMsg("Publish module load nahi hua — page refresh karein.", "err"); return; }
    const s = engine.changeSummary();
    if ((s.added + s.edited + s.deleted) === 0) {
      showPublishMsg("Publish karne ke liye koi local change nahi hai.", "err");
      return;
    }
    const token = $("publishToken").value.trim();
    if (!token) {
      showPublishMsg("GitHub Fine-grained token enter karein (Contents: Read and write).", "err");
      $("publishToken").focus();
      return;
    }
    setPublishBusyUi(true);
    setPublishProgress("Publish shuru ho raha hai…", 2);
    showPublishMsg("", "");
    let result;
    try {
      result = await P.publish({
        token,
        commitMessage: $("publishMessage").value.trim(),
        engine,
        onProgress: (text, pct) => setPublishProgress(text, pct),
      });
    } catch (err) {
      console.warn("Publish failed:", err);
      setPublishBusyUi(false);
      setPublishProgress("", 0);
      const msg = err && err.message ? err.message : String(err);
      showPublishMsg("Publish fail ho gaya: " + msg, "err");
      if (/token|401|403/i.test(msg)) {
        const el = $("publishToken");
        if (el) { el.focus(); if (el.select) el.select(); }
      }
      return;
    }

    // Commit succeeded → remember/clear token per user's choice
    if ($("publishRemember").checked) P.saveToken(token);
    else P.clearToken();

    setPublishProgress("Commit ho gaya ✓ — live site par reflect hone ka intezar…", 72);
    let live = false;
    try {
      live = await P.waitForPublished(result.publishedAt, {
        onProgress: (text, pct) => setPublishProgress(text, pct),
      });
    } catch (err) {
      console.warn("Published overlay wait failed", err);
    }
    // Fold published added-row edits into shared base, then clear personal changes.
    try {
      if (engine.commitPublishedEdits) engine.commitPublishedEdits();
      await engine.resetLocal();
    } catch (err) { console.warn("Local reset after publish failed", err); }

    const doneMsg = `Published ✓ (+${fmtInt(result.counts.added)} added, ${fmtInt(result.counts.edited)} edited, ${fmtInt(result.counts.deleted)} deleted)`;
    if (live) {
      setPublishProgress("Live site par publish ho gaya ✓ — page refresh ho raha hai…", 100);
      showPublishMsg(doneMsg, "ok");
      await new Promise((r) => setTimeout(r, 700));
      const url = new URL(window.location.href);
      url.searchParams.set("_pub", String(Date.now()));
      window.location.replace(url.toString());
      return;
    }
    // CDN raw still stale after timeout: commit is safe, personal changes already cleared.
    setPublishBusyUi(false);
    renderPublishSummary();
    setPublishProgress("Commit ho gaya ✓ — live CDN update me 1–2 minute lag sakta hai.", 100);
    showPublishMsg(doneMsg + " — page 1–2 minute baad refresh karein (Ctrl+F5).", "warn");
    refreshQuickSelects();
    datalistsDirty = true;
    applyFilters({ resetPage: true });
    refreshInsightViews();
  }

  /* ============================================================
   * Import (CSV / TSV / Excel / JSON)
   * ============================================================ */
  const imp = {
    mode: "bulk",
    fileName: "",
    fileSize: 0,
    sheetName: "",
    rawRows: null,
    width: 0,
    headers: [],
    dataRows: [],
    mapping: [],
    headerOn: true,
    busy: false,
    readToken: 0,
  };

  function showImportMsg(text, cls) {
    const el = $("importMsg");
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function setImportProgress(frac, done, total) {
    const pct = Math.max(0, Math.min(100, Math.round((Number(frac) || 0) * 100)));
    $("importProgressBar").style.width = pct + "%";
    $("importProgressText").textContent = total != null
      ? `${pct}% · ${fmtInt(done || 0)} / ${fmtInt(total || 0)} rows`
      : `${pct}%`;
  }

  function openImportModal(mode) {
    imp.mode = mode === "upsert" ? "upsert" : "bulk";
    imp.busy = false;
    imp.readToken++;
    imp.rawRows = null;
    imp.dataRows = [];
    imp.mapping = [];
    imp.width = 0;
    imp.headers = [];
    imp.fileName = "";
    imp.fileSize = 0;
    imp.sheetName = "";

    const upsert = imp.mode === "upsert";
    $("importTitle").textContent = upsert ? "Update Data from File" : "Import Data from File";
    $("importModeDesc").textContent = upsert
      ? "File ke rows match column (default CN) se existing rows se match honge aur sirf matching rows update hongi. Jo rows match nahi karti wo skip ho jayengi — koi nayi row add nahi hogi. Naye records ke liye 'Import Data' use karein."
      : "File ke rows table me naye records ke tor par import (add) honge — existing rows update nahi hongi. Agar CN (column B) pehle se table me maujood hai ya file me dobara aata hai to wo row skip ho jayegi. File choose karein — CSV, TSV, Excel (.xlsx / .xls) ya JSON.";
    $("importGoBtn").textContent = upsert ? "Update Rows" : "Import Rows";
    $("importGoBtn").disabled = true;
    $("importHeader").checked = true;
    $("importNoNew").checked = true;
    $("importKeepEmpty").checked = true;
    $("importAutoIndex").checked = true;
    $("importMatchWrap").hidden = !upsert;
    $("importNoNewWrap").hidden = true;
    $("importKeepEmptyWrap").hidden = !upsert;
    $("importAutoIndexWrap").hidden = false;
    $("importMatchCol").value = String(IDX.cn >= 0 ? IDX.cn : 0);
    $("importFileInfo").hidden = true;
    $("importFileInfo").textContent = "";
    $("importOptions").hidden = true;
    $("importMapSection").hidden = true;
    $("importPreviewSection").hidden = true;
    $("importProgressWrap").hidden = true;
    $("importProgressBar").style.width = "0%";
    $("importProgressText").textContent = "";
    $("importDzTitle").textContent = "Choose a file or drop it here";
    $("importFileInput").value = "";
    $("importMapTable").querySelector("tbody").innerHTML = "";
    $("importPreviewWrap").innerHTML = "";
    showImportMsg("", "");
    openModal($("importModal"));
  }

  function closeImportModal() {
    if (imp.busy) return;
    imp.readToken++;
    closeModal($("importModal"));
  }

  function decodeText(buf) {
    const u8 = new Uint8Array(buf);
    try {
      if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
      if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
    } catch (e) { /* ignore */ }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch (e) {
      try { return new TextDecoder("windows-1252").decode(buf); }
      catch (e2) { return new TextDecoder("utf-8").decode(buf); }
    }
  }

  function detectDelimiter(text) {
    let sample = text.slice(0, 30000);
    let line = "";
    const lines = sample.split(/\r?\n/);
    for (const l of lines) { if (l.trim() !== "") { line = l; break; } }
    const cands = [",", "\t", ";", "|"];
    let best = ",", bestN = 0;
    for (const d of cands) {
      let n = 0, inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') i++;
          else inQ = !inQ;
        } else if (!inQ && ch === d) n++;
      }
      if (n > bestN) { bestN = n; best = d; }
    }
    return best;
  }

  function parseDelimited(text, delim) {
    const rows = [];
    let row = [], cell = "", inQ = false;
    const n = text.length;
    for (let i = 0; i < n; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += ch;
      } else if (ch === '"' && cell === "") {
        inQ = true;
      } else if (ch === delim) {
        row.push(cell);
        cell = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cell);
        cell = "";
        rows.push(row);
        row = [];
      } else {
        cell += ch;
      }
    }
    if (cell !== "" || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  }

  function cellToStr(v) {
    if (v == null) return "";
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  }

  function jsonToRows(data) {
    if (Array.isArray(data)) {
      if (!data.length) return [];
      if (Array.isArray(data[0])) return data.map((r) => (Array.isArray(r) ? r.map(cellToStr) : [cellToStr(r)]));
      if (data[0] && typeof data[0] === "object") {
        const keys = [];
        const seen = new Set();
        for (const o of data) {
          if (o && typeof o === "object") for (const k of Object.keys(o)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
        }
        const rows = [keys.slice()];
        for (const o of data) rows.push(keys.map((k) => cellToStr(o ? o[k] : "")));
        return rows;
      }
      return data.map((v) => [cellToStr(v)]);
    }
    if (data && typeof data === "object") {
      const rowsSrc = data.rows || data.data || data.records;
      const headers = data.headers || data.columns;
      if (Array.isArray(rowsSrc)) {
        if (rowsSrc.length && !Array.isArray(rowsSrc[0]) && typeof rowsSrc[0] === "object") return jsonToRows(rowsSrc);
        const body = rowsSrc.map((r) => (Array.isArray(r) ? r.map(cellToStr) : [cellToStr(r)]));
        if (Array.isArray(headers)) {
          const hdr = headers.map(cellToStr);
          const width = Math.max(hdr.length, body.reduce((m, r) => Math.max(m, r.length), 0));
          const pad = (r) => { const a = r.slice(); while (a.length < width) a.push(""); return a; };
          return [pad(hdr)].concat(body.map(pad));
        }
        return body;
      }
    }
    throw new Error("JSON me rows array nahi mila.");
  }

  async function parseImportFile(file) {
    const name = String(file.name || "").toLowerCase();
    const ext = name.indexOf(".") !== -1 ? name.slice(name.lastIndexOf(".") + 1) : "";
    const type = String(file.type || "").toLowerCase();

    if (ext === "xlsx" || ext === "xls" || ext === "xlsm" || type.indexOf("spreadsheet") !== -1) {
      if (typeof XLSX === "undefined") throw new Error("Excel library load nahi hui (vendor/xlsx.full.min.js).");
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(new Uint8Array(buf), { type: "array", cellDates: true });
      if (!wb.SheetNames || !wb.SheetNames.length) throw new Error("Excel file me koi sheet nahi hai.");
      const sheetName = wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: false, dateNF: "yyyy-mm-dd" });
      return { rows: aoa.map((r) => (Array.isArray(r) ? r.map(cellToStr) : [cellToStr(r)])), sheetName };
    }

    if (ext === "json" || type.indexOf("json") !== -1) {
      const text = decodeText(await file.arrayBuffer());
      let data;
      try { data = JSON.parse(text); }
      catch (e) { throw new Error("JSON file valid nahi hai (" + e.message + ")."); }
      return { rows: jsonToRows(data), sheetName: "" };
    }

    /* CSV / TSV / TXT */
    const buf = await file.arrayBuffer();
    let text = decodeText(buf);
    let delim = null;
    const sepMatch = /^sep=(.)\r?\n/i.exec(text);
    if (sepMatch) {
      delim = sepMatch[1];
      text = text.slice(sepMatch[0].length);
    }
    if (!delim) delim = ext === "tsv" ? "\t" : detectDelimiter(text);
    return { rows: parseDelimited(text, delim), sheetName: "" };
  }

  function normHeader(s) {
    return String(s == null ? "" : s).toLowerCase().replace(/\s+/g, " ").trim();
  }
  function compactHeader(s) {
    return normHeader(s).replace(/[^a-z0-9]/g, "");
  }
  function autoMapHeaders(headers, width) {
    const cols = engine.cols;
    const byNorm = new Map();
    const byCompact = new Map();
    cols.forEach((c, i) => {
      const k = normHeader(c.header);
      if (!byNorm.has(k)) byNorm.set(k, []);
      byNorm.get(k).push(i);
      const kc = compactHeader(c.header);
      if (kc) {
        if (!byCompact.has(kc)) byCompact.set(kc, []);
        byCompact.get(kc).push(i);
      }
    });
    const aliases = {
      sr: 0, srno: 0, sno: 0, serial: 0, serialno: 0, index: 0, "0": 0,
      consigneename: 7, address: 8, consigneeaddress: 8, cod: 10, codamount: 10,
      bookingdate: 9, pickdate: 16, pickmonth: 17, year: 18, lastactivity: 21,
      customername: 7, customer: 7, receiver: 7, receivername: 7, phone: 7, contact: 7,
    };
    const used = new Set();
    const mapping = new Array(width).fill(-1);
    for (let j = 0; j < width; j++) {
      const h = headers[j];
      if (!h) continue;
      const hn = normHeader(h);
      const hc = compactHeader(h);
      if (!hc) continue;
      const cands = byNorm.get(hn) || [];
      let pick = cands.find((i) => !used.has(i) && cols[i].header === h);
      if (pick === undefined) pick = cands.find((i) => !used.has(i));
      if (pick === undefined) {
        const cc = byCompact.get(hc) || [];
        pick = cc.find((i) => !used.has(i));
      }
      if (pick === undefined && Object.prototype.hasOwnProperty.call(aliases, hc)) {
        const a = aliases[hc];
        if (a < cols.length && !used.has(a)) pick = a;
      }
      if (pick !== undefined) {
        mapping[j] = pick;
        used.add(pick);
      }
    }
    return mapping;
  }

  function mappedCount() {
    let n = 0;
    for (let j = 0; j < imp.mapping.length; j++) if (imp.mapping[j] >= 0) n++;
    return n;
  }

  function rebuildImportTable() {
    const raw = imp.rawRows || [];
    const headerOn = $("importHeader").checked;
    imp.headerOn = headerOn;
    let width = 0;
    for (const r of raw) if (r.length > width) width = r.length;
    if (!width) throw new Error("File me koi column nahi mila.");

    const norm = new Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const src = raw[i];
      const a = new Array(width);
      for (let j = 0; j < width; j++) {
        const v = src[j];
        a[j] = v == null ? "" : String(v).trim();
      }
      norm[i] = a;
    }
    let headers, data;
    if (headerOn) {
      headers = norm[0];
      data = norm.slice(1);
    } else {
      headers = new Array(width);
      for (let j = 0; j < width; j++) headers[j] = "Column " + (j + 1);
      data = norm;
    }
    data = data.filter((r) => {
      for (let j = 0; j < r.length; j++) if (r[j] !== "") return true;
      return false;
    });
    imp.width = width;
    imp.headers = headers;
    imp.dataRows = data;
    imp.mapping = headerOn
      ? autoMapHeaders(headers, width)
      : Array.from({ length: width }, (_, j) => (j < engine.nCols() ? j : -1));

    $("importFileInfo").textContent = `✓ ${imp.fileName} · ${fmtBytes(imp.fileSize)}` +
      (imp.sheetName ? ` · sheet: ${imp.sheetName}` : "") +
      ` · ${fmtInt(data.length)} data rows · ${width} columns`;
    $("importMapSection").hidden = false;
    $("importPreviewSection").hidden = false;
    renderImportMapping();
    renderImportPreview();
    updateImportGo();
    if (!data.length) showImportMsg("File me header ke baad koi data row nahi mili. Agar file me header row nahi hai to \"First row contains column headers\" uncheck karein.", "warn");
    else showImportMsg("", "");
  }

  function renderImportMapping() {
    const width = imp.width;
    const sampleRow = imp.dataRows[0] || [];
    const parts = [];
    for (let j = 0; j < width; j++) {
      const label = imp.headerOn ? (imp.headers[j] || "(blank header)") : "Column " + (j + 1);
      const sample = sampleRow[j] || "";
      const sampleShort = sample.length > 42 ? sample.slice(0, 42) + "…" : sample;
      let opts = `<option value="-1"${imp.mapping[j] === -1 ? " selected" : ""}>— Skip this column —</option>`;
      for (let i = 0; i < engine.nCols(); i++) {
        const c = engine.cols[i];
        opts += `<option value="${i}"${imp.mapping[j] === i ? " selected" : ""}>${esc(colX(i))} · ${esc(c.header || "(blank)")} (#${i})</option>`;
      }
      parts.push(`<tr><td><span class="map-src">${esc(label)}</span></td>` +
        `<td title="${escAttr(sample)}">${esc(sampleShort)}</td>` +
        `<td><select data-src="${j}">${opts}</select></td></tr>`);
    }
    $("importMapTable").querySelector("tbody").innerHTML = parts.join("");
    updateImportMapCount();
  }

  function updateImportMapCount() {
    $("importMapCount").textContent = `${mappedCount()} of ${imp.width} file columns mapped to sheet columns`;
  }

  function renderImportPreview() {
    const pairs = [];
    for (let j = 0; j < imp.mapping.length; j++) if (imp.mapping[j] >= 0) pairs.push([j, imp.mapping[j]]);
    const count = imp.dataRows.length;
    const rows = imp.dataRows.slice(0, 5);
    $("importPreviewCount").textContent = `${fmtInt(count)} data rows · showing first ${rows.length}` +
      (pairs.length ? "" : " · koi column mapped nahi");
    const host = $("importPreviewWrap");
    if (!pairs.length) {
      host.innerHTML = `<p class="muted" style="padding:10px 12px">Column mapping me kam az kam ek column select karein.</p>`;
      return;
    }
    let html = "<table><thead><tr>";
    for (const p of pairs) html += `<th>${esc(colX(p[1]))} · ${esc(engine.cols[p[1]].header || "(blank)")}</th>`;
    html += "</tr></thead><tbody>";
    for (const r of rows) {
      html += "<tr>";
      for (const p of pairs) {
        const v = r[p[0]] || "";
        html += `<td title="${escAttr(v)}">${esc(v)}</td>`;
      }
      html += "</tr>";
    }
    html += "</tbody></table>";
    host.innerHTML = html;
  }

  function updateImportGo() {
    if (imp.busy) return;
    const n = imp.dataRows.length;
    const mapped = mappedCount();
    $("importGoBtn").disabled = !(n > 0 && mapped > 0);
    $("importGoBtn").textContent = imp.mode === "upsert"
      ? (n ? `Update ${fmtInt(n)} Rows` : "Update Rows")
      : (n ? `Import ${fmtInt(n)} Rows` : "Import Rows");
  }

  async function handleImportFile(file) {
    if (!file || imp.busy) return;
    const token = ++imp.readToken;
    showImportMsg("", "");
    $("importFileInput").value = "";
    $("importGoBtn").disabled = true;
    $("importOptions").hidden = true;
    $("importMapSection").hidden = true;
    $("importPreviewSection").hidden = true;
    $("importProgressWrap").hidden = true;
    imp.rawRows = null;
    imp.dataRows = [];
    imp.mapping = [];
    $("importDzTitle").textContent = "Choose a file or drop it here";
    $("importFileInfo").hidden = false;
    $("importFileInfo").textContent = `Reading "${file.name}" (${fmtBytes(file.size)})…`;
    try {
      const parsed = await parseImportFile(file);
      if (token !== imp.readToken) return;
      if (!parsed.rows || !parsed.rows.length) throw new Error("File me koi row nahi mili.");
      imp.fileName = file.name;
      imp.fileSize = file.size;
      imp.sheetName = parsed.sheetName || "";
      imp.rawRows = parsed.rows;
      $("importOptions").hidden = false;
      rebuildImportTable();
    } catch (err) {
      if (token !== imp.readToken) return;
      console.error(err);
      imp.rawRows = null;
      imp.dataRows = [];
      imp.mapping = [];
      $("importFileInfo").textContent = `✕ ${file.name} · ${fmtBytes(file.size)}`;
      $("importOptions").hidden = true;
      showImportMsg("File read nahi hui: " + err.message, "err");
    }
  }

  function buildImportList() {
    const nCols = engine.nCols();
    const pairs = [];
    for (let j = 0; j < imp.mapping.length; j++) if (imp.mapping[j] >= 0) pairs.push([j, imp.mapping[j]]);
    const rows = imp.dataRows;
    const out = new Array(rows.length);
    for (let r = 0; r < rows.length; r++) {
      const src = rows[r];
      const vals = new Array(nCols).fill("");
      for (let k = 0; k < pairs.length; k++) {
        const v = src[pairs[k][0]];
        if (v !== "" && v != null) vals[pairs[k][1]] = v;
      }
      out[r] = vals;
    }
    return out;
  }

  async function runImport() {
    if (imp.busy || !imp.dataRows.length) return;
    if (!mappedCount()) { showImportMsg("Pehle kam az kam ek column map karein.", "warn"); return; }
    const n = imp.dataRows.length;
    const mode = imp.mode;
    imp.busy = true;
    const disableIds = ["importGoBtn", "importCancel", "importClose", "importHeader", "importNoNew", "importKeepEmpty", "importAutoIndex", "importAutoMapBtn", "importMatchCol", "importChooseBtn"];
    for (const id of disableIds) $(id).disabled = true;
    $("importProgressWrap").hidden = false;
    setImportProgress(0, 0, n);
    showImportMsg(mode === "upsert" ? `Updating ${fmtInt(n)} rows…` : `Importing ${fmtInt(n)} rows…`, "");
    await tick();
    try {
      const list = buildImportList();
      let msg;
      let msgCls = "ok";
      if (mode === "upsert") {
        const res = await engine.upsertRows(list, {
          matchCol: Number($("importMatchCol").value),
          keepEmpty: $("importKeepEmpty").checked,
          onlyExisting: true,
          autoIndex: $("importAutoIndex").checked,
          onProgress: (f, d, t) => setImportProgress(f, d || 0, t || n),
        });
        const skipped = res.skipped || 0;
        const unchanged = res.unchanged || 0;
        msg = `Update complete — ${fmtInt(res.updated)} rows updated` +
          (unchanged ? `, ${fmtInt(unchanged)} unchanged` : "") +
          (skipped ? `, ${fmtInt(skipped)} skipped (match nahi mila)` : "") + ".";
        if (!res.updated && skipped) msgCls = "warn";
        toast(`Update complete ✓ — ${fmtInt(res.updated)} updated` + (skipped ? ` · ${fmtInt(skipped)} skipped` : ""));
      } else {
        const res = await engine.bulkAdd(list, {
          autoIndex: $("importAutoIndex").checked,
          skipExisting: true,
          matchCol: IDX.cn >= 0 ? IDX.cn : 1,
          onProgress: (f, d, t) => setImportProgress(f, d, t),
        });
        const skipped = res.skipped || 0;
        if (res.added > 0) {
          msg = `${fmtInt(res.added)} new rows imported ✓` +
            (skipped ? ` · ${fmtInt(skipped)} rows skipped (CN pehle se table me hai ya file me duplicate hai)` : "");
          toast(`${fmtInt(res.added)} new rows imported ✓` + (skipped ? ` · ${fmtInt(skipped)} skipped` : ""));
        } else {
          msg = `Koi nayi row import nahi hui — ${fmtInt(skipped)} rows skipped (CN pehle se table me hai ya file me duplicate hai). Existing rows update karne ke liye 'Update Data' use karein.`;
          msgCls = "warn";
          toast(`${fmtInt(skipped)} rows skipped — CN already exists`);
        }
      }
      setImportProgress(1, n, n);

      /* clear pending file so the same rows can't be imported twice by mistake */
      imp.rawRows = null;
      imp.dataRows = [];
      imp.mapping = [];
      imp.width = 0;
      imp.fileName = "";
      $("importOptions").hidden = true;
      $("importMapSection").hidden = true;
      $("importPreviewSection").hidden = true;
      $("importFileInfo").hidden = true;
      $("importDzTitle").textContent = "Choose a file or drop it here";
      $("importMapTable").querySelector("tbody").innerHTML = "";
      $("importPreviewWrap").innerHTML = "";
      showImportMsg(msg, msgCls);

      refreshQuickSelects();
      datalistsDirty = true;
      applyFilters({ resetPage: true });
      $("importGoBtn").textContent = mode === "upsert" ? "Update Rows" : "Import Rows";
    } catch (err) {
      console.error(err);
      showImportMsg("Import fail ho gaya: " + err.message, "err");
    } finally {
      imp.busy = false;
      for (const id of disableIds) $(id).disabled = false;
      if (imp.dataRows.length) {
        $("importOptions").hidden = false;
        $("importMapSection").hidden = false;
        $("importPreviewSection").hidden = false;
        updateImportGo();
      } else {
        $("importGoBtn").disabled = true;
      }
    }
  }

  /* ============================================================
   * Export (CSV / JSON / XLSX)
   * ============================================================ */
  const exp = { busy: false };

  function showExportMsg(text, cls) {
    const el = $("exportMsg");
    el.textContent = text || "";
    el.className = "msg" + (cls ? " " + cls : "");
  }
  function setExportProgress(frac, text) {
    const pct = Math.max(0, Math.min(100, Math.round((Number(frac) || 0) * 100)));
    $("exportProgressBar").style.width = pct + "%";
    $("exportProgressText").textContent = text || `${pct}%`;
  }

  function openExportModal(opts) {
    opts = opts || {};
    $("exportAllCount").textContent = `(${fmtInt(engine.rowCount())} rows)`;
    $("exportFilteredCount").textContent = `(${fmtInt(state.refs.length)} rows)`;
    const scope = opts.scope || (hasActiveFilters() ? "filtered" : "all");
    const scopeEl = document.querySelector(`input[name="exportScope"][value="${scope}"]`);
    if (scopeEl) scopeEl.checked = true;
    const format = opts.format || "csv";
    const fmtEl = document.querySelector(`input[name="exportFormat"][value="${format}"]`);
    if (fmtEl) fmtEl.checked = true;
    $("exportProgressWrap").hidden = true;
    $("exportProgressBar").style.width = "0%";
    $("exportProgressText").textContent = "";
    $("exportGoBtn").disabled = false;
    $("exportCancel").disabled = false;
    $("exportClose").disabled = false;
    $("exportGoBtn").textContent = "Download";
    showExportMsg("", "");
    openModal($("exportModal"));
    if (opts.autoRun) runExport(scope, format);
  }

  function closeExportModal() {
    if (exp.busy) return;
    closeModal($("exportModal"));
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 2000);
  }

  const EXPORT_MIME = {
    csv: "text/csv;charset=utf-8",
    json: "application/json;charset=utf-8",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
  const EXPORT_PICKER_TYPES = {
    csv: [{ description: "CSV file", accept: { "text/csv": [".csv"] } }],
    json: [{ description: "JSON file", accept: { "application/json": [".json"] } }],
    xlsx: [{
      description: "Excel workbook",
      accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] },
    }],
  };

  function canUseFilePicker() {
    return typeof window.showSaveFilePicker === "function" && window.isSecureContext !== false;
  }

  /* Native Save As dialog + direct-to-disk streaming. Big blobs (100+ MB) sometimes
   * fail in embedded browsers / download managers, so prefer showSaveFilePicker when
   * available and fall back to the classic Blob download otherwise.
   * NOTE: call this before any await so the click's user activation is still valid. */
  async function pickExportTarget(format, filename) {
    if (!canUseFilePicker()) return { mode: "blob" };
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: EXPORT_PICKER_TYPES[format] || EXPORT_PICKER_TYPES.csv,
      });
      return { mode: "file", handle, filename: (handle && handle.name) || filename };
    } catch (err) {
      if (err && (err.name === "AbortError" || err.code === 20)) return { mode: "cancel" };
      console.warn("Save picker unavailable — falling back to browser download:", err);
      return { mode: "blob" };
    }
  }

  function partBytes(part) {
    if (typeof part === "string") return new Blob([part]).size;
    if (part && typeof part.size === "number") return part.size;
    if (part && typeof part.byteLength === "number") return part.byteLength;
    return 0;
  }

  async function openExportSink(target, mime) {
    if (target && target.mode === "file" && target.handle) {
      try {
        const writer = await target.handle.createWritable();
        let bytes = 0;
        let closed = false;
        const sink = {
          isFile: true,
          async write(part) { await writer.write(part); bytes += partBytes(part); },
          async finish() { await writer.close(); closed = true; return { bytes }; },
          async abort() {
            if (closed) return;
            closed = true;
            try { await writer.abort(); } catch (e) { /* ignore */ }
          },
        };
        return { sink, mode: "file", filename: target.filename || "" };
      } catch (err) {
        console.warn("Save file open failed — falling back to browser download:", err);
      }
    }
    const chunks = [];
    let bytes = 0;
    const sink = {
      isFile: false,
      async write(part) { chunks.push(part); bytes += partBytes(part); },
      async finish() { return { blob: new Blob(chunks, { type: mime }), bytes }; },
      async abort() {},
    };
    return { sink, mode: "blob", filename: "" };
  }

  function csvCell(v) {
    const s = v == null ? "" : String(v);
    if (/[",\r\n]/.test(s) || /^[ \t]|[ \t]$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  async function exportCsv(refs, sink) {
    const nCols = engine.nCols();
    const total = refs.length;
    let header = "";
    for (let c = 0; c < nCols; c++) header += (c ? "," : "") + csvCell(engine.cols[c].header);
    await sink.write("\uFEFF" + header + "\r\n");
    const vals = new Array(nCols);
    const BATCH = 1500;
    let buf = "";
    for (let i = 0; i < total; i++) {
      readRowValues(refs[i], vals);
      let line = "";
      for (let c = 0; c < nCols; c++) line += (c ? "," : "") + csvCell(vals[c]);
      buf += line + "\r\n";
      if ((i + 1) % BATCH === 0 || i === total - 1) {
        await sink.write(buf);
        buf = "";
        setExportProgress((i + 1) / total, `Writing CSV… ${fmtInt(i + 1)} / ${fmtInt(total)} rows`);
        await tick();
      }
    }
    return { rows: total };
  }

  async function exportJson(refs, sink) {
    const nCols = engine.nCols();
    const total = refs.length;
    const head = "{\n \"app\": \"hub-pn-manager\",\n \"version\": 1,\n \"sheet\": " + JSON.stringify(engine.meta ? engine.meta.sheet : "all") +
      ",\n \"exportedAt\": " + JSON.stringify(new Date().toISOString()) +
      ",\n \"headers\": " + JSON.stringify(engine.cols.map((c) => c.header)) +
      ",\n \"rows\": [\n";
    await sink.write(head);
    const vals = new Array(nCols);
    const BATCH = 500;
    let buf = "";
    for (let i = 0; i < total; i++) {
      readRowValues(refs[i], vals);
      buf += (i ? ",\n" : "") + JSON.stringify(vals);
      if ((i + 1) % BATCH === 0 || i === total - 1) {
        await sink.write(buf);
        buf = "";
        setExportProgress((i + 1) / total, `Writing JSON… ${fmtInt(i + 1)} / ${fmtInt(total)} rows`);
        await tick();
      }
    }
    await sink.write("\n]\n}\n");
    return { rows: total };
  }

  async function exportXlsx(refs, sink) {
    if (typeof XLSX === "undefined") throw new Error("Excel library load nahi hui (vendor/xlsx.full.min.js).");
    const nCols = engine.nCols();
    const truncated = Math.max(0, refs.length - XLSX_ROW_LIMIT);
    const useRefs = truncated ? refs.slice(0, XLSX_ROW_LIMIT) : refs;
    const total = useRefs.length;
    setExportProgress(0.03, `Excel sheet ban rahi hai… ${fmtInt(total)} rows`);
    await tick();
    const aoa = new Array(total + 1);
    aoa[0] = engine.cols.map((c) => c.header);
    const vals = new Array(nCols);
    for (let i = 0; i < total; i++) {
      readRowValues(useRefs[i], vals);
      aoa[i + 1] = vals.slice();
      if ((i + 1) % 3000 === 0) {
        setExportProgress(0.05 + 0.55 * ((i + 1) / total), `Preparing rows… ${fmtInt(i + 1)} / ${fmtInt(total)}`);
        await tick();
      }
    }
    setExportProgress(0.65, "Building worksheet…");
    await tick();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "all");
    setExportProgress(0.8, "Compressing .xlsx file…");
    await tick();
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array", compression: true });
    await tick();
    setExportProgress(0.94, "Writing file…");
    await sink.write(out);
    return { rows: total, truncated };
  }

  function resetExportUi() {
    exp.busy = false;
    $("exportGoBtn").disabled = false;
    $("exportCancel").disabled = false;
    $("exportClose").disabled = false;
  }

  async function runExport(scope, format) {
    if (exp.busy) return;
    const refs = scope === "filtered" ? state.refs : engine.filterSorted({});
    if (!refs.length) {
      showExportMsg("Koi row export karne ke liye available nahi hai.", "warn");
      return;
    }
    exp.busy = true;
    $("exportGoBtn").disabled = true;
    $("exportCancel").disabled = true;
    $("exportClose").disabled = true;
    $("exportProgressWrap").hidden = false;
    setExportProgress(0, "Save location choose karein…");
    showExportMsg("", "");
    const stamp = dateStamp();
    const suffix = scope === "filtered" ? "-filtered" : "";
    const ext = format === "json" ? "json" : format === "xlsx" ? "xlsx" : "csv";
    const filename = `hub-pn-all-${stamp}${suffix}.${ext}`;
    // Picker must be triggered before any await in this click's call stack.
    const target = await pickExportTarget(ext, filename);
    if (target.mode === "cancel") {
      resetExportUi();
      setExportProgress(0, "Cancelled");
      showExportMsg("Save dialog cancel ho gaya — koi file save nahi hui.", "warn");
      return;
    }
    let sink = null;
    try {
      const opened = await openExportSink(target, EXPORT_MIME[ext] || EXPORT_MIME.csv);
      sink = opened.sink;
      const mode = opened.mode;
      const outName = opened.filename || filename;
      setExportProgress(0.01, mode === "file" ? `Saving: ${outName}…` : "Export shuru ho raha hai…");
      await tick();
      let r;
      if (ext === "json") r = await exportJson(refs, sink);
      else if (ext === "xlsx") r = await exportXlsx(refs, sink);
      else r = await exportCsv(refs, sink);
      const saved = await sink.finish();
      setExportProgress(1, "Complete ✓");
      if (mode === "file") {
        if (ext === "json") {
          showExportMsg(`JSON backup save ho gaya: ${outName} (${fmtInt(r.rows)} rows, ${fmtBytes(saved.bytes)}). Isay "Import Data" / "Update Data" se dobara import kar sakte hain.`, "ok");
          toast("JSON export complete ✓");
        } else if (ext === "xlsx") {
          if (r.truncated > 0) {
            const msg = `Excel me max 30,000 rows ki limit hai — pehli ${fmtInt(r.rows)} rows ${outName} me save hui, ${fmtInt(r.truncated)} rows chhoot gayi. Baqi data ke liye CSV export karein.`;
            showExportMsg(msg, "warn");
            toast("Excel export complete (first 30,000 rows) — baqi ke liye CSV use karein");
          } else {
            showExportMsg(`Excel file save ho gayi: ${outName} (${fmtInt(r.rows)} rows, ${fmtBytes(saved.bytes)}).`, "ok");
            toast("Excel export complete ✓");
          }
        } else {
          showExportMsg(`CSV file save ho gayi: ${outName} (${fmtInt(r.rows)} rows, ${fmtBytes(saved.bytes)}).`, "ok");
          toast("CSV export complete ✓");
        }
      } else {
        downloadBlob(saved.blob, filename);
        if (ext === "json") {
          showExportMsg(`JSON backup download ho gaya — ${fmtInt(r.rows)} rows, ${fmtBytes(saved.bytes)}. Isay "Import Data" / "Update Data" se dobara import kar sakte hain.`, "ok");
          toast("JSON export complete ✓");
        } else if (ext === "xlsx") {
          if (r.truncated > 0) {
            const msg = `Excel me max 30,000 rows ki limit hai — pehli ${fmtInt(r.rows)} rows export hui, ${fmtInt(r.truncated)} rows chhoot gayi. Baqi data ke liye CSV export karein.`;
            showExportMsg(msg, "warn");
            toast("Excel export complete (first 30,000 rows) — baqi ke liye CSV use karein");
          } else {
            showExportMsg(`Excel file download ho gayi — ${fmtInt(r.rows)} rows, ${fmtBytes(saved.bytes)}.`, "ok");
            toast("Excel export complete ✓");
          }
        } else {
          showExportMsg(`CSV download ho gayi — ${fmtInt(r.rows)} rows, ${fmtBytes(saved.bytes)}.`, "ok");
          toast("CSV export complete ✓");
        }
      }
    } catch (err) {
      if (sink) await sink.abort();
      console.error(err);
      showExportMsg("Export fail ho gaya: " + (err && err.message ? err.message : String(err)), "err");
    } finally {
      resetExportUi();
    }
  }

  /* ============================================================
   * Tabs & event wiring
   * ============================================================ */
  function switchView(view) {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    if (view === "dsdv") refreshDsdv({ resetPage: false });
    if (view === "sheet3") refreshSheet3Table({ resetPage: false });
    if (view === "dashboard" && window.HubDashboard) window.HubDashboard.show();
    if (view === "lastactivity" && window.HubLastActivity) window.HubLastActivity.show();
    if (view === "logisticscod" && window.HubLogisticsCOD) window.HubLogisticsCOD.show();
  }

  function bindEvents() {
    /* tabs */
    document.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => switchView(tab.dataset.view));
    });

    /* search */
    const onSearchInput = () => {
      state.search = $("globalSearch").value;
      $("searchClear").hidden = !state.search;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applyFilters({ resetPage: true }), 320);
    };
    let searchTimer = null;
    $("globalSearch").addEventListener("input", onSearchInput);
    $("globalSearch").addEventListener("search", onSearchInput);
    $("globalSearch").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(searchTimer);
        state.search = $("globalSearch").value;
        applyFilters({ resetPage: true });
      }
    });
    $("searchClear").addEventListener("click", () => {
      clearTimeout(searchTimer);
      state.search = "";
      $("globalSearch").value = "";
      $("searchClear").hidden = true;
      applyFilters({ resetPage: true });
      $("globalSearch").focus();
    });

    /* quick multi-select filters are wired by refreshQuickSelects() / buildQuickWidgets() */
    $("clearFiltersBtn").addEventListener("click", clearAllFilters);

    $("toggleColFiltersBtn").addEventListener("click", () => {
      state.showColFilters = !state.showColFilters;
      $("toggleColFiltersBtn").classList.toggle("btn-primary", state.showColFilters);
      renderHead();
    });

    /* active filter chips */
    $("activeFilters").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-chip]");
      if (!btn) return;
      const kind = btn.dataset.chip;
      if (kind === "search") {
        state.search = "";
        $("globalSearch").value = "";
        $("searchClear").hidden = true;
      } else if (kind === "quick") {
        const key = btn.dataset.key;
        state.quick[key] = [];
        const w = quickWidgets[key];
        if (w) w.sync();
      } else if (kind === "col") {
        const c = Number(btn.dataset.key);
        delete state.colFilters[c];
        renderHead();
      }
      applyFilters({ resetPage: true });
    });

    /* column filters (delegated on thead) — header multi-select widgets are wired in initHeadFilterWidgets() */
    $("dataThead").addEventListener("click", (e) => {
      const t = e.target;
      if (t.closest("tr.filter-row")) {
        if (t.closest("#clrColFilters")) {
          state.colFilters = {};
          renderHead();
          applyFilters({ resetPage: true });
        }
        return;
      }
      const th = t.closest("th[data-col]");
      if (!th) return;
      const c = Number(th.dataset.col);
      if (state.sort && state.sort.c === c) {
        state.sort = state.sort.dir === "asc" ? { c, dir: "desc" } : null;
      } else {
        state.sort = { c, dir: "asc" };
      }
      renderHead();
      applyFilters({ resetPage: true });
    });

    /* table row actions + click any table value to view / edit the full row */
    $("dataTbody").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-act]");
      if (btn) {
        const ref = Number(btn.dataset.ref);
        if (btn.dataset.act === "edit") openRowModal(ref);
        else if (btn.dataset.act === "del") handleDeleteRow(ref);
        return;
      }
      if (e.target.closest("td.actions-td")) return;
      const tr = e.target.closest("tr[data-ref]");
      if (!tr) return;
      const ref = Number(tr.dataset.ref);
      if (!Number.isNaN(ref)) openRowModal(ref);
    });

    /* pagination */
    $("pageSize").addEventListener("change", (e) => {
      state.pageSize = Number(e.target.value) || 50;
      state.page = 1;
      renderBody();
      $("tableWrap").scrollTop = 0;
    });
    const goPage = (p) => {
      const total = state.refs.length;
      const pages = Math.max(1, Math.ceil(total / state.pageSize));
      p = Math.max(1, Math.min(pages, Number(p) || 1));
      state.page = p;
      renderBody();
      const wrap = $("tableWrap");
      if (wrap) wrap.scrollTop = 0;
    };
    $("firstPage").addEventListener("click", () => goPage(1));
    $("prevPage").addEventListener("click", () => goPage(state.page - 1));
    $("nextPage").addEventListener("click", () => goPage(state.page + 1));
    $("lastPage").addEventListener("click", () => goPage(Math.max(1, Math.ceil(state.refs.length / state.pageSize))));
    $("pageJump").addEventListener("change", (e) => goPage(e.target.value));
    $("pageJump").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); goPage(e.target.value); }
    });

    /* remove duplicates modal */
    $("dedupeBtn").addEventListener("click", openDedupeModal);
    $("dedupeClose").addEventListener("click", closeDedupeModal);
    $("dedupeCancel").addEventListener("click", closeDedupeModal);
    $("dedupeGoBtn").addEventListener("click", runDedupe);
    $("dedupeColSelect").addEventListener("change", () => { refreshDedupeScopeCounts(); scheduleDedupePlan(); });
    $("dedupeIncludeBlank").addEventListener("change", scheduleDedupePlan);
    $("dedupeModal").addEventListener("change", (e) => {
      if (e.target && e.target.name === "dedupeScope") scheduleDedupePlan();
    });

    /* bulk remove modal */
    $("bulkRemoveBtn").addEventListener("click", openBulkRemoveModal);
    $("bulkRemoveClose").addEventListener("click", closeBulkRemoveModal);
    $("bulkRemoveCancel").addEventListener("click", closeBulkRemoveModal);
    $("bulkRemoveGoBtn").addEventListener("click", runBulkRemove);
    $("bulkRemoveColSelect").addEventListener("change", () => { refreshBulkRemoveCounts(); scheduleBulkRemovePlan(); });
    $("bulkRemoveValues").addEventListener("input", scheduleBulkRemovePlan);
    $("bulkRemoveConfirm").addEventListener("change", renderBulkRemovePlan);
    $("bulkRemoveModal").addEventListener("change", (e) => {
      if (e.target && e.target.name === "bulkRemoveMode") {
        refreshBulkRemoveCounts();
        scheduleBulkRemovePlan();
      }
    });

    /* date / formula fix modal */
    $("dateFixBtn").addEventListener("click", openDateFixModal);
    $("dateFixClose").addEventListener("click", closeDateFixModal);
    $("dateFixCancel").addEventListener("click", closeDateFixModal);
    $("dateFixGoBtn").addEventListener("click", applyDateFix);
    $("dateFixModal").addEventListener("change", (e) => {
      if (e.target && e.target.name === "dateFixOrder") renderDateFixSummary();
    });

    /* DS / DV DATA pivot */
    let dsdvSearchTimer = null;
    const onDsdvSearch = () => {
      dsdvState.search = $("dsdvSearch").value;
      $("dsdvSearchClear").hidden = !dsdvState.search;
      clearTimeout(dsdvSearchTimer);
      dsdvSearchTimer = setTimeout(() => renderDsdvPivot(), 160);
    };
    $("dsdvSearch").addEventListener("input", onDsdvSearch);
    $("dsdvSearch").addEventListener("search", onDsdvSearch);
    $("dsdvSearch").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(dsdvSearchTimer);
        dsdvState.search = $("dsdvSearch").value;
        renderDsdvPivot();
      }
    });
    $("dsdvSearchClear").addEventListener("click", () => {
      clearTimeout(dsdvSearchTimer);
      dsdvState.search = "";
      $("dsdvSearch").value = "";
      $("dsdvSearchClear").hidden = true;
      renderDsdvPivot();
      $("dsdvSearch").focus();
    });
    $("dsdvYear").addEventListener("change", (e) => {
      dsdvState.year = e.target.value;
      renderDsdvPivot();
    });
    buildDsdvFilterWidgets();
    syncDsdvFilterWidgets();
    $("dsdvColFilterClear").addEventListener("click", () => {
      dsdvState.colMonth = [];
      dsdvState.colStatus = [];
      if (window.HubMultiSelect) window.HubMultiSelect.closeOpen();
      refreshDsdv();
    });
    $("dsdvExportBtn").addEventListener("click", exportDsdvCsv);
    $("dsdvPivotTable").addEventListener("click", (e) => {
      const cell = e.target.closest("#dsdvPivotTable [data-dsdv-cell]");
      if (cell) openDsdvPivotDrill(cell);
    });

    /* Sheet 3 live lookup table */
    let sheet3SearchTimer = null;
    const onSheet3Search = () => {
      sheet3State.search = $("sheet3Search").value;
      $("sheet3SearchClear").hidden = !sheet3State.search;
      clearTimeout(sheet3SearchTimer);
      sheet3SearchTimer = setTimeout(() => refreshSheet3Table({ resetPage: true }), 220);
    };
    $("sheet3Search").addEventListener("input", onSheet3Search);
    $("sheet3Search").addEventListener("search", onSheet3Search);
    $("sheet3Search").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(sheet3SearchTimer);
        sheet3State.search = $("sheet3Search").value;
        refreshSheet3Table({ resetPage: true });
      }
    });
    $("sheet3SearchClear").addEventListener("click", () => {
      clearTimeout(sheet3SearchTimer);
      sheet3State.search = "";
      $("sheet3Search").value = "";
      $("sheet3SearchClear").hidden = true;
      refreshSheet3Table({ resetPage: true });
      $("sheet3Search").focus();
    });
    $("sheet3ExportBtn").addEventListener("click", exportSheet3Csv);
    $("sheet3ResetBtn").addEventListener("click", resetSheet3Edits);
    $("sheet3Tbody").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-s3-act]");
      if (btn) {
        openSheet3RowModal(Number(btn.dataset.s3Idx));
        return;
      }
      if (e.target.closest("td.actions-td")) return;
      const tr = e.target.closest("tr[data-s3-idx]");
      if (!tr) return;
      openSheet3RowModal(Number(tr.dataset.s3Idx));
    });
    $("sheet3RowForm").addEventListener("submit", saveSheet3RowForm);
    $("sheet3RowClose").addEventListener("click", closeSheet3RowModal);
    $("sheet3RowCancel").addEventListener("click", closeSheet3RowModal);
    $("sheet3RowModal").addEventListener("click", (e) => { if (e.target === $("sheet3RowModal")) closeSheet3RowModal(); });
    $("sheet3PageSize").addEventListener("change", (e) => {
      sheet3State.pageSize = Number(e.target.value) || 50;
      sheet3State.page = 1;
      renderSheet3Body();
      $("sheet3TableWrap").scrollTop = 0;
    });
    $("sheet3FirstPage").addEventListener("click", () => goSheet3Page(1));
    $("sheet3PrevPage").addEventListener("click", () => goSheet3Page(sheet3State.page - 1));
    $("sheet3NextPage").addEventListener("click", () => goSheet3Page(sheet3State.page + 1));
    $("sheet3LastPage").addEventListener("click", () => goSheet3Page(Math.max(1, Math.ceil(sheet3State.filtered.length / sheet3State.pageSize))));
    $("sheet3PageJump").addEventListener("change", (e) => goSheet3Page(e.target.value));

    /* columns modal */
    $("columnsBtn").addEventListener("click", openColumnsModal);
    $("columnsClose").addEventListener("click", () => closeModal($("columnsModal")));
    $("columnsCancel").addEventListener("click", () => closeModal($("columnsModal")));
    $("columnsApply").addEventListener("click", applyColumnsModal);
    $("columnSearch").addEventListener("input", renderColumnsList);
    $("columnsList").addEventListener("change", (e) => {
      const cb = e.target.closest('input[type="checkbox"][data-c]');
      if (!cb) return;
      const c = Number(cb.dataset.c);
      if (cb.checked) colModalSel.add(c); else colModalSel.delete(c);
      $("columnsSelectedNote").textContent = `${colModalSel.size} of ${engine.nCols()} columns selected`;
    });
    $("colAllBtn").addEventListener("click", () => {
      colModalSel = new Set(engine.cols.map((_, c) => c));
      renderColumnsList();
    });
    $("colNoneBtn").addEventListener("click", () => {
      colModalSel = new Set();
      renderColumnsList();
    });
    $("colCoreBtn").addEventListener("click", () => {
      colModalSel = new Set(CORE_COLS.filter((c) => c < engine.nCols()));
      renderColumnsList();
    });

    /* row modal */
    $("addRowBtn").addEventListener("click", () => openRowModal(null));
    $("rowModalClose").addEventListener("click", closeRowModal);
    $("rowModalCancel").addEventListener("click", closeRowModal);
    $("rowForm").addEventListener("submit", saveRowForm);
    $("rowFormGrid").addEventListener("input", (e) => {
      const inp = e.target.closest("input[data-col]");
      if (!inp) return;
      const label = inp.closest("label");
      if (!label) return;
      if (rowBaseValues) {
        const c = Number(inp.dataset.col);
        label.classList.toggle("field-changed", inp.value !== rowBaseValues[c]);
      }
    });

    /* import modal */
    $("bulkAddBtn").addEventListener("click", () => openImportModal("bulk"));
    $("bulkAddBtn2").addEventListener("click", () => openImportModal("bulk"));
    $("importBtn").addEventListener("click", () => openImportModal("upsert"));
    $("importBtn2").addEventListener("click", () => openImportModal("upsert"));
    $("importClose").addEventListener("click", closeImportModal);
    $("importCancel").addEventListener("click", closeImportModal);

    const dz = $("importDropzone");
    dz.addEventListener("click", (e) => {
      if (imp.busy) return;
      if (e.target.closest("#importChooseBtn")) return;
      $("importFileInput").click();
    });
    $("importChooseBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!imp.busy) $("importFileInput").click();
    });
    $("importFileInput").addEventListener("change", () => {
      const f = $("importFileInput").files && $("importFileInput").files[0];
      if (f) handleImportFile(f);
    });
    dz.addEventListener("dragenter", (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add("dragover"); });
    dz.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", (e) => {
      e.preventDefault();
      if (!dz.contains(e.relatedTarget)) dz.classList.remove("dragover");
    });
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove("dragover");
      if (imp.busy) return;
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) handleImportFile(files[0]);
    });
    window.addEventListener("dragover", (e) => { if (!isModalOpen($("importModal"))) return; e.preventDefault(); });
    window.addEventListener("drop", (e) => {
      if (!isModalOpen($("importModal"))) return;
      if (!dz.contains(e.target)) e.preventDefault();
    });

    $("importHeader").addEventListener("change", () => {
      if (!imp.rawRows || imp.busy) return;
      try { rebuildImportTable(); }
      catch (err) { showImportMsg("File process nahi hui: " + err.message, "err"); }
    });
    $("importAutoMapBtn").addEventListener("click", () => {
      if (!imp.dataRows) return;
      imp.mapping = imp.headerOn
        ? autoMapHeaders(imp.headers, imp.width)
        : Array.from({ length: imp.width }, (_, j) => (j < engine.nCols() ? j : -1));
      renderImportMapping();
      renderImportPreview();
      updateImportGo();
    });
    $("importMapTable").addEventListener("change", (e) => {
      const sel = e.target.closest("select[data-src]");
      if (!sel) return;
      const j = Number(sel.dataset.src);
      imp.mapping[j] = Number(sel.value);
      updateImportMapCount();
      renderImportPreview();
      updateImportGo();
    });
    $("importGoBtn").addEventListener("click", runImport);

    /* export modal */
    $("exportBtn").addEventListener("click", () => openExportModal({}));
    $("exportBtn2").addEventListener("click", () => openExportModal({}));
    $("exportCsvQuick").addEventListener("click", () => openExportModal({ scope: "all", format: "csv", autoRun: true }));
    $("exportClose").addEventListener("click", closeExportModal);
    $("exportCancel").addEventListener("click", closeExportModal);
    $("exportGoBtn").addEventListener("click", () => {
      const scopeEl = document.querySelector('input[name="exportScope"]:checked');
      const fmtEl = document.querySelector('input[name="exportFormat"]:checked');
      runExport(scopeEl ? scopeEl.value : "all", fmtEl ? fmtEl.value : "csv");
    });

    /* reset buttons */
    $("resetBtn").addEventListener("click", resetAllLocal);
    $("resetBtn2").addEventListener("click", resetAllLocal);

    /* publish modal */
    $("publishBtn").addEventListener("click", openPublishModal);
    $("publishBtn2").addEventListener("click", openPublishModal);
    $("publishClose").addEventListener("click", closePublishModal);
    $("publishCancel").addEventListener("click", closePublishModal);
    $("publishGoBtn").addEventListener("click", runPublish);
  $("publishDownloadBtn").addEventListener("click", downloadLocalChangesFile);
    for (const id of ["publishToken", "publishMessage"]) {
      const el = $(id);
      if (el) el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); runPublish(); }
      });
    }

    /* backdrop clicks */
    $("rowModal").addEventListener("click", (e) => { if (e.target === $("rowModal")) closeRowModal(); });
    $("publishModal").addEventListener("click", (e) => { if (e.target === $("publishModal")) closePublishModal(); });
    $("dedupeModal").addEventListener("click", (e) => { if (e.target === $("dedupeModal")) closeDedupeModal(); });
    $("bulkRemoveModal").addEventListener("click", (e) => { if (e.target === $("bulkRemoveModal")) closeBulkRemoveModal(); });
    $("dateFixModal").addEventListener("click", (e) => { if (e.target === $("dateFixModal")) closeDateFixModal(); });
    $("columnsModal").addEventListener("click", (e) => { if (e.target === $("columnsModal")) closeModal($("columnsModal")); });
    $("importModal").addEventListener("click", (e) => { if (e.target === $("importModal")) closeImportModal(); });
    $("exportModal").addEventListener("click", (e) => { if (e.target === $("exportModal")) closeExportModal(); });

    /* escape key */
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (isModalOpen($("rowModal"))) closeRowModal();
      else if (isModalOpen($("sheet3RowModal"))) closeSheet3RowModal();
      else if (isModalOpen($("publishModal"))) closePublishModal();
      else if (isModalOpen($("dedupeModal"))) closeDedupeModal();
      else if (isModalOpen($("bulkRemoveModal"))) closeBulkRemoveModal();
      else if (isModalOpen($("dateFixModal"))) closeDateFixModal();
      else if (isModalOpen($("columnsModal"))) closeModal($("columnsModal"));
      else if (isModalOpen($("importModal"))) closeImportModal();
      else if (isModalOpen($("exportModal"))) closeExportModal();
    });
  }

  /* ============================================================
   * Boot
   * ============================================================ */
  function populateImportMatchCol() {
    const sel = $("importMatchCol");
    sel.innerHTML = engine.cols.map((col, i) =>
      `<option value="${i}">${esc(colX(i))} · ${esc(col.header || "(blank)")} (#${i})</option>`
    ).join("");
    sel.value = String(IDX.cn >= 0 ? IDX.cn : 0);
  }

  async function boot() {
    bindEvents();
    $("loaderBar").style.width = "3%";
    $("loaderMsg").textContent = "Fetching dataset (data/all.bin.gz, ~20.5 MB)…";
    try {
      await engine.load("data/all.bin.gz", (frac, received, total) => {
        const pct = Math.max(3, Math.round(frac * 45));
        $("loaderBar").style.width = pct + "%";
        if (frac >= 0.98) {
          $("loaderMsg").textContent = "Decompressing 79 MB dataset in browser…";
        } else {
          $("loaderMsg").textContent = `Downloading dataset… ${(received / 1048576).toFixed(1)} MB` +
            (total ? ` / ${(total / 1048576).toFixed(1)} MB` : "");
        }
      });
    } catch (err) {
      console.error(err);
      $("loaderTitle").textContent = "Failed to load dataset";
      $("loaderMsg").textContent = (err && err.message ? err.message : String(err)) +
        " — Local testing ke liye folder me `python -m http.server` chala kar http://localhost:8000 kholein, ya GitHub Pages URL use karein.";
      const sp = document.querySelector("#loader .spinner");
      if (sp) sp.style.display = "none";
      const pr = document.querySelector("#loader .progress");
      if (pr) pr.style.display = "none";
      return;
    }

    $("loaderTitle").textContent = "Opening local changes…";
    $("loaderMsg").textContent = "Reading IndexedDB…";
    $("loaderBar").style.width = "46%";
    await tick();
    try {
      await engine.initDB();
      await engine.loadLocal();
    } catch (err) {
      console.warn("Local storage load failed, continuing with original data", err);
    }

    $("loaderTitle").textContent = "Loading shared published data…";
    $("loaderMsg").textContent = "Checking published overlay (manifest + chunks)…";
    $("loaderBar").style.width = "47%";
    await tick();
    try {
      if (window.HubPublish) {
        const patch = await window.HubPublish.fetchPublished();
        if (patch) engine.applyPublishedPatch(patch);
      }
    } catch (err) {
      console.warn("Published overlay load failed, continuing with base data", err);
    }

    $("loaderTitle").textContent = "Loading lookup sheets…";
    $("loaderMsg").textContent = "Fetching Sheet3, Sheet2, arival, ATEMPT & external caches…";
    $("loaderBar").style.width = "48%";
    await tick();
    try {
      if (!window.HubFormulas) throw new Error("Formula engine (js/formulas.js) load nahi hua.");
      const F = window.HubFormulas;
      await F.load((done, total, meta) => {
        const pct = 48 + Math.round((Math.max(0, done - 1) / Math.max(1, total)) * 20);
        $("loaderBar").style.width = pct + "%";
        $("loaderMsg").textContent = `Loading lookup sheet ${done}/${total}: ${meta.sheet} (${meta.file})…`;
      });
      initSheet3Live();
      $("loaderTitle").textContent = "Recalculating live formulas…";
      $("loaderMsg").textContent = "NOW() ke sath 255,618 rows ke formulas calculate ho rahe hain…";
      $("loaderBar").style.width = "70%";
      await tick();
      await engine.attachFormulas(F);
    } catch (err) {
      console.error(err);
      $("loaderTitle").textContent = "Failed to load live formulas";
      $("loaderMsg").textContent = (err && err.message ? err.message : String(err)) +
        " — Check karein ke data/sheets/ folder (manifest.json, Sheet3.json.gz, etc.) server par mojood hai.";
      const sp = document.querySelector("#loader .spinner");
      if (sp) sp.style.display = "none";
      const pr = document.querySelector("#loader .progress");
      if (pr) pr.style.display = "none";
      return;
    }

    $("loaderBar").style.width = "96%";
    await tick();

    IDX.index = engine.colIndex.index;
    IDX.cn = engine.colIndex.cn;
    IDX.newCn = engine.colIndex.newCn;
    IDX.origin = engine.colIndex.origin;
    IDX.destination = engine.colIndex.destination;
    IDX.status = engine.colIndex.status;
    IDX.pickMonth = engine.colIndex.pickMonth;
    IDX.year = engine.colIndex.year;
    IDX.type = engine.colIndex.type;
    IDX.amount = engine.colIndex.amount;

    state.visibleCols = loadVisibleCols();
    $("columnsCount").textContent = String(state.visibleCols.length);

    refreshQuickSelects();
    populateImportMatchCol();
    renderMeta();
    renderHead();
    applyFilters({ resetPage: true });

    $("loaderBar").style.width = "100%";
    $("loader").hidden = true;
    $("appContent").hidden = false;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();

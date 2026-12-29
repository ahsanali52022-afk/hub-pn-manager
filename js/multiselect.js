/* Hub PN Manager — shared multi-select dropdown filter widget.
 * Used by both the Table view (quick + column filters) and the Dashboard
 * (quick + all-column filters). OR within one column, AND across columns. */
(function () {
  "use strict";

  const LIMIT = 300;
  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }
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
    return s === "" ? [] : [s];
  }
  function valueLabel(v) {
    return v === "" ? "(blank)" : String(v);
  }
  function fmtInt(n) {
    n = Number(n) || 0;
    try { return new Intl.NumberFormat("en-US").format(Math.round(n)); }
    catch (e) { return String(Math.round(n)); }
  }

  let openWidget = null;

  function closeOpen() {
    const w = openWidget;
    openWidget = null;
    if (w) w.close();
  }

  function create(host, cfg) {
    if (!host || !cfg) return null;
    host.classList.add("ms");
    host.innerHTML =
      `<button type="button" class="input input-sm ms-btn" aria-haspopup="listbox" aria-expanded="false">` +
        `<span class="ms-label"></span>` +
        `<span class="ms-count" hidden></span>` +
        `<span class="ms-caret" aria-hidden="true">▾</span>` +
      `</button>` +
      `<div class="ms-panel" hidden>` +
        `<div class="ms-panel-head"><input type="search" class="input input-sm ms-search" placeholder="Search values…" autocomplete="off" aria-label="Search filter values" /></div>` +
        `<div class="ms-tools">` +
          `<button type="button" class="ms-link" data-ms-act="all">Select all shown</button>` +
          `<button type="button" class="ms-link" data-ms-act="none">Clear</button>` +
          `<span class="ms-stat"></span>` +
        `</div>` +
        `<div class="ms-list" role="listbox" aria-multiselectable="true"></div>` +
        `<div class="ms-foot"><span class="muted">Selection live apply hoti hai</span>` +
          `<button type="button" class="btn btn-sm" data-ms-act="done">Done</button></div>` +
      `</div>`;

    const btn = host.querySelector(".ms-btn");
    const labelEl = host.querySelector(".ms-label");
    const countEl = host.querySelector(".ms-count");
    const panel = host.querySelector(".ms-panel");
    const searchEl = host.querySelector(".ms-search");
    const statEl = host.querySelector(".ms-stat");
    const listEl = host.querySelector(".ms-list");
    const allBtn = host.querySelector('[data-ms-act="all"]');
    const noneBtn = host.querySelector('[data-ms-act="none"]');
    const doneBtn = host.querySelector('[data-ms-act="done"]');

    const w = {
      id: cfg.id || "",
      host, cfg, btn, labelEl, countEl, panel, searchEl, statEl, listEl,
      allBtn, noneBtn, isOpen: false, options: [], shown: [],
    };
    let searchTimer = null;

    w.positionFixed = function () {
      if (!cfg.fixedPanel || !w.isOpen) return;
      panel.style.position = "fixed";
      panel.style.left = "8px";
      panel.style.top = "8px";
      panel.style.right = "auto";
      const r = btn.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const pr = panel.getBoundingClientRect();
      const pw = pr.width || 260;
      const ph = pr.height || 320;
      let left = r.left;
      if (left + pw > vw - 8) left = vw - pw - 8;
      if (left < 8) left = 8;
      let top = r.bottom + 5;
      if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 5);
      panel.style.left = Math.round(left) + "px";
      panel.style.top = Math.round(top) + "px";
    };

    w.sync = function () {
      const selected = normValues(cfg.getSelected());
      const labels = selected.map((v) => (cfg.labelOf ? cfg.labelOf(v) : valueLabel(v)));
      const fullTitle = cfg.title || cfg.allLabel || "";
      if (!selected.length) {
        labelEl.textContent = cfg.allLabel || "All";
        btn.title = fullTitle;
      } else {
        let text;
        if (cfg.plainSelected) {
          text = labels[0] + (labels.length > 1 ? " +" + (labels.length - 1) : "");
        } else {
          const head = cfg.shortLabel || cfg.allLabel || "";
          text = head + ": " + labels[0] + (labels.length > 1 ? " +" + (labels.length - 1) : "");
        }
        labelEl.textContent = text;
        btn.title = fullTitle + " — " + labels.join(", ");
      }
      labelEl.classList.toggle("active", selected.length > 0);
      if (selected.length > 0 && !cfg.hideCount) {
        countEl.hidden = false;
        countEl.textContent = String(selected.length);
      } else {
        countEl.hidden = true;
        countEl.textContent = "";
      }
      const selSet = new Set(selected);
      listEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        const on = selSet.has(cb.value);
        cb.checked = on;
        const opt = cb.closest(".ms-opt");
        if (opt) opt.classList.toggle("checked", on);
      });
      allBtn.disabled = w.shown.length === 0;
      noneBtn.disabled = selected.length === 0;
    };

    w.render = function () {
      const q = (searchEl.value || "").trim().toLowerCase();
      const selected = new Set(normValues(cfg.getSelected()));
      const opts = w.options;
      const limit = cfg.limit || LIMIT;
      const shown = [];
      let capped = false;
      let totalMatches = 0;
      if (!q) {
        for (let i = 0; i < opts.length; i++) {
          if (selected.has(opts[i].value)) shown.push(opts[i]);
        }
        totalMatches = opts.length;
        for (let i = 0; i < opts.length; i++) {
          if (selected.has(opts[i].value)) continue;
          if (shown.length >= limit) { capped = true; break; }
          shown.push(opts[i]);
        }
      } else {
        for (let i = 0; i < opts.length; i++) {
          const o = opts[i];
          if (o.value.toLowerCase().indexOf(q) === -1 && o.label.toLowerCase().indexOf(q) === -1) continue;
          totalMatches++;
          if (shown.length < limit) shown.push(o);
          else capped = true;
        }
      }
      w.shown = shown.map((o) => o.value);
      if (!shown.length) {
        listEl.innerHTML = `<div class="ms-empty">No matching values.</div>`;
      } else {
        listEl.innerHTML = shown.map((o) => {
          const checked = selected.has(o.value);
          return `<label class="ms-opt${checked ? " checked" : ""}" title="${esc(o.label)}">` +
            `<input type="checkbox" value="${esc(o.value)}"${checked ? " checked" : ""} />` +
            `<span class="ms-opt-text">${esc(o.label)}</span></label>`;
        }).join("");
      }
      listEl.scrollTop = 0;
      let stat;
      if (!q) stat = fmtInt(opts.length) + " values";
      else stat = fmtInt(totalMatches) + (totalMatches === 1 ? " match" : " matches");
      if (capped) stat += " · first " + limit + " shown";
      statEl.textContent = stat;
      statEl.title = stat;
      w.sync();
    };

    w.close = function () {
      if (!w.isOpen) return;
      w.isOpen = false;
      if (openWidget === w) openWidget = null;
      host.classList.remove("open", "ms-fixed");
      panel.hidden = true;
      panel.style.position = "";
      panel.style.left = "";
      panel.style.top = "";
      panel.style.right = "";
      panel.classList.remove("ms-panel-portal");
      btn.setAttribute("aria-expanded", "false");
      if (w._onViewport) {
        window.removeEventListener("scroll", w._onViewport, true);
        window.removeEventListener("resize", w._onViewport);
        w._onViewport = null;
      }
      if (w._scrollEls) {
        for (let i = 0; i < w._scrollEls.length; i++) {
          w._scrollEls[i].removeEventListener("scroll", w._closeOnScroll);
        }
        w._scrollEls = null;
      }
      if (panel.parentNode === document.body) {
        portalCleanup(w);
      }
    };

    function portalCleanup(widget) {
      // Move a portaled panel back under its host so removing the host cleans it up.
      try { widget.host.appendChild(widget.panel); } catch (e) { /* host may be detached */ }
    }

    w.open = function () {
      if (openWidget && openWidget !== w) closeOpen();
      if (w.isOpen) return;
      let opts;
      try { opts = cfg.getOptions() || []; }
      catch (err) { console.error(err); opts = []; }
      w.options = opts;
      w.isOpen = true;
      openWidget = w;
      host.classList.add("open");
      host.classList.remove("ms-right", "ms-fixed");
      if (cfg.fixedPanel) {
        if (panel.parentNode !== document.body) document.body.appendChild(panel);
        panel.classList.add("ms-panel-portal");
      } else if (panel.parentNode !== host) {
        host.appendChild(panel);
      }
      panel.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      searchEl.value = "";
      w.render();
      if (cfg.fixedPanel) {
        w.positionFixed();
        const onViewport = (ev) => {
          if (ev && ev.target && (ev.target === panel || (panel.contains && panel.contains(ev.target)))) return;
          w.close();
        };
        w._onViewport = onViewport;
        w._closeOnScroll = () => w.close();
        w._scrollEls = [];
        window.addEventListener("scroll", onViewport, true);
        window.addEventListener("resize", onViewport);
        // also close when an ancestor scroll container scrolls (panel would drift)
        let anc = host.parentElement;
        while (anc && anc !== document.body && anc !== document.documentElement) {
          let oy = "";
          try { oy = getComputedStyle(anc).overflowY; } catch (e) { oy = ""; }
          if (oy === "auto" || oy === "scroll") {
            anc.addEventListener("scroll", w._closeOnScroll);
            w._scrollEls.push(anc);
          }
          anc = anc.parentElement;
        }
      } else {
        const rect = panel.getBoundingClientRect();
        const vw = document.documentElement.clientWidth || window.innerWidth || 0;
        if (rect.right > vw - 8 && rect.width > 0) host.classList.add("ms-right");
      }
    };

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (w.isOpen) w.close();
      else w.open();
    });
    panel.addEventListener("click", (e) => e.stopPropagation());
    searchEl.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { if (w.isOpen) w.render(); }, 120);
    });
    listEl.addEventListener("change", (e) => {
      const cb = e.target.closest('input[type="checkbox"]');
      if (!cb) return;
      const sel = new Set(normValues(cfg.getSelected()));
      if (cb.checked) sel.add(cb.value);
      else sel.delete(cb.value);
      cfg.setSelected(Array.from(sel));
      w.sync();
    });
    allBtn.addEventListener("click", () => {
      const sel = new Set(normValues(cfg.getSelected()));
      for (let i = 0; i < w.shown.length; i++) sel.add(w.shown[i]);
      cfg.setSelected(Array.from(sel));
      w.sync();
    });
    noneBtn.addEventListener("click", () => {
      cfg.setSelected([]);
      w.sync();
    });
    doneBtn.addEventListener("click", () => w.close());

    w.sync();
    return w;
  }

  document.addEventListener("click", (e) => {
    if (!openWidget) return;
    const t = e.target;
    if (openWidget.host.contains(t)) return;
    if (openWidget.panel && openWidget.panel.contains(t)) return;
    closeOpen();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openWidget) closeOpen();
  });

  window.HubMultiSelect = { create, closeOpen, valueLabel, normValues };
})();

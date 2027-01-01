/* Hub PN Manager — data engine for the "all" sheet dataset.
 * Loads a compact binary dataset (dictionary-encoded columns), keeps local edits
 * in IndexedDB and provides fast search / filter / sort over 255k+ rows. */
(function (global) {
  "use strict";

  const DB_NAME = "hubpn_all_v1";
  const DB_VERSION = 1;
  const STORE_ROWS = "rows";       // { id, values: string[] }        (local added rows)
  const STORE_EDITS = "edits";     // { k: baseRowIndex, cols: {c: value} }
  const STORE_DELETED = "deleted"; // { k: baseRowIndex }
  const STORE_META = "meta";       // { k, v }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
    });
  }

  function normalizeText(v) {
    return String(v == null ? "" : v).trim().replace(/,$/, "").toUpperCase();
  }

  // Shipment statuses that are hidden from every table / analysis view.
  const HIDDEN_STATUSES = { DS: 1, DV: 1 };
  function isHiddenStatusValue(v) {
    return !!HIDDEN_STATUSES[String(v == null ? "" : v).trim().toUpperCase()];
  }

  function toLower(v) {
    return v == null ? "" : String(v).toLowerCase();
  }

  class Engine {
    constructor() {
      this.meta = null;
      this.cols = [];
      this.nBase = 0;
      this.edits = new Map();    // baseRow -> { colIdx: stringValue }
      this.pubEdits = new Map(); // published added row index -> { colIdx: stringValue } (local override)
      this.deleted = new Set();  // baseRow
      this.pubDeleted = new Set(); // baseRow deleted by published.json
      this.publishedInfo = null;  // summary of applied published.json overlay
      this._pubSeq = 0;
      this.local = [];           // [{ id, values: string[], pub?: true, pubIndex?, pubValues? }]
      this.nextLocalId = 1;
      this.db = null;
      this._nextIndex = null;
      this._tokCache = new Map();
      this.colIndex = {};
      this.formulas = null;          // HubFormulas singleton once attached
      this.formulaInfo = null;       // cached column/mask metadata
      this._formulaMaps = null;      // D:D / BP:BP lookup maps
      this._formulaLastRecalc = null;
      this.baseColMasks = null;      // per column: 1 = all base rows, Uint8Array = partial mask
      this.localFormulaFlags = null; // per column: 1 = auto formula on local rows
    }

    /* ---------------- loading ---------------- */

    async load(url, onProgress) {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error("Dataset file not found (" + res.status + "). " +
          "Agar aap ne index.html directly file:// se khola hai to local server ya GitHub Pages use karein.");
      }
      const total = Number(res.headers.get("Content-Length")) || 0;
      let compressed;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const parts = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value);
          received += value.length;
          if (onProgress) onProgress(total ? Math.min(0.98, received / total) : 0, received, total);
        }
        compressed = new Blob(parts);
      } else {
        compressed = await res.blob();
      }
      if (typeof DecompressionStream === "undefined") {
        throw new Error("This browser is too old (DecompressionStream not supported). Please use latest Chrome, Edge or Firefox.");
      }
      const stream = compressed.stream().pipeThrough(new DecompressionStream("gzip"));
      const buffer = await new Response(stream).arrayBuffer();
      if (onProgress) onProgress(1, total, total);
      this._parseBuffer(buffer);
    }

    _parseBuffer(buffer) {
      if (buffer.byteLength < 12) throw new Error("Dataset file is truncated");
      const dv = new DataView(buffer, 0, 12);
      let magic = "";
      for (let i = 0; i < 5; i++) magic += String.fromCharCode(dv.getUint8(i));
      if (magic !== "HPNA1") throw new Error("Invalid dataset file (bad magic)");
      const metaLen = dv.getUint32(8, true);
      const metaText = new TextDecoder("utf-8").decode(new Uint8Array(buffer, 12, metaLen));
      const meta = JSON.parse(metaText);
      const strings = meta.strings || [""];
      const nrows = meta.nrows | 0;
      const cols = [];
      let pos = (12 + metaLen + 3) & ~3;
      for (const mc of meta.columns) {
        const w = mc.width;
        const align = w >= 4 ? 4 : (w === 2 ? 2 : 1);
        if (pos % align) pos += align - (pos % align);
        let ids;
        if (w === 1) ids = new Uint8Array(buffer, pos, nrows);
        else if (w === 2) ids = new Uint16Array(buffer, pos, nrows);
        else ids = new Uint32Array(buffer, pos, nrows);
        pos += nrows * w;
        const gids = mc.dict;
        const dict = new Array(gids.length);
        for (let i = 0; i < gids.length; i++) dict[i] = strings[gids[i]] || "";
        dict[0] = "";
        cols.push({
          x: mc.x,
          header: mc.header,
          width: w,
          numeric: !!mc.numeric,
          date: !!mc.date,
          nonnull: mc.nonnull || 0,
          dict,
          ids,
          _lower: null,
          _index: null,
          _numVals: null,
          _sortKeys: null,
        });
      }
      this.meta = {
        name: meta.name || "all",
        sheet: meta.sheet || "all",
        sourceFile: meta.sourceFile || "",
        generatedAt: meta.generatedAt || "",
        nrows,
        sheetRange: meta.sheetRange || "",
      };
      this.cols = cols;
      this.nBase = nrows;

      const headerIndex = {};
      cols.forEach((c, i) => { if (!(c.header in headerIndex)) headerIndex[c.header] = i; });
      this.colIndex = {
        index: 0,
        cn: this.findCol("cn"),
        newCn: this.findCol("new cn"),
        origin: this.findCol("Origin"),
        destination: this.findCol("Destination"),
        status: this.findCol("status"),
        pickMonth: this.findCol("Pick Month"),
        year: this.findCol("Year"),
        type: this.findCol("TYPE"),
        amount: this.findCol("Amount"),
      };
    }

    findCol(header) {
      for (let i = 0; i < this.cols.length; i++) if (this.cols[i].header === header) return i;
      return -1;
    }

    /* ---------------- IndexedDB ---------------- */

    async initDB() {
      if (this.db || typeof indexedDB === "undefined") return;
      try {
        this.db = await new Promise((resolve, reject) => {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_ROWS)) db.createObjectStore(STORE_ROWS, { keyPath: "id" });
            if (!db.objectStoreNames.contains(STORE_EDITS)) db.createObjectStore(STORE_EDITS, { keyPath: "k" });
            if (!db.objectStoreNames.contains(STORE_DELETED)) db.createObjectStore(STORE_DELETED, { keyPath: "k" });
            if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: "k" });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
        });
      } catch (e) {
        console.warn("IndexedDB unavailable, changes will not persist", e);
        this.db = null;
      }
    }

    async loadLocal() {
      if (!this.db) return;
      const getAll = (name) => new Promise((resolve, reject) => {
        const req = this.db.transaction(name, "readonly").objectStore(name).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      const [rows, edits, deleted, metas] = await Promise.all([
        getAll(STORE_ROWS), getAll(STORE_EDITS), getAll(STORE_DELETED), getAll(STORE_META),
      ]);
      rows.sort((a, b) => a.id - b.id);
      this.local = rows.map((r) => ({ id: r.id, values: r.values || [] }));
      this.edits = new Map();
      this.pubEdits = new Map();
      for (const e of edits) {
        if (typeof e.k === "string" && e.k.indexOf("pub:") === 0) {
          const idx = Number(e.k.slice(4));
          if (Number.isInteger(idx) && idx >= 0) this.pubEdits.set(idx, e.cols || {});
        } else {
          const ref = Number(e.k);
          if (Number.isInteger(ref) && ref >= 0) this.edits.set(ref, e.cols || {});
        }
      }
      this.deleted = new Set(deleted.map((d) => d.k));
      let maxId = 0;
      for (const r of this.local) if (r.id > maxId) maxId = r.id;
      const metaNext = metas.find((m) => m.k === "nextLocalId");
      this.nextLocalId = Math.max(metaNext ? Number(metaNext.v) || 1 : 1, maxId + 1);
      this._nextIndex = null;
    }

    /* ---------------- published overlay (data/published.json) ---------------- */

    async loadPublished(fetcher) {
      if (typeof fetcher !== "function") return null;
      try {
        const patch = await fetcher();
        if (patch) return this.applyPublishedPatch(patch);
      } catch (err) {
        console.warn("Published overlay load failed, continuing with base data", err);
      }
      this.publishedInfo = null;
      return null;
    }

    _setBaseValueRaw(ref, c, value) {
      const col = this.cols[c];
      if (!col || ref < 0 || ref >= this.nBase) return;
      const v = value == null ? "" : String(value);
      if (!(col.ids instanceof Uint32Array)) {
        const arr = new Uint32Array(this.nBase);
        arr.set(col.ids);
        col.ids = arr;
        col.width = 4;
      }
      let id = 0;
      if (v !== "") {
        if (!col._index) this.dictIndex(c);
        id = col._index.get(v);
        if (id === undefined) {
          id = col.dict.length;
          col.dict.push(v);
          col._index.set(v, id);
        }
      }
      col.ids[ref] = id;
      col._lower = null;
      col._numVals = null;
      col._sortKeys = null;
    }

    /**
     * Apply the shared published overlay before formulas are attached.
     * Base edits are baked into base dictionaries (so they behave like base data),
     * published deletes live in pubDeleted, and published added rows are appended
     * to local with pub: true (in-memory only, never written to IndexedDB).
     * Published added rows may also carry shared addedEdits (keyed by added row
     * index), and this browser's own local overrides (pubEdits) are layered on top.
     */
    applyPublishedPatch(patch) {
      const n = this.nBase;
      const nCols = this.cols.length;
      if (!patch || typeof patch !== "object") {
        this.publishedInfo = null;
        return null;
      }
      const edits = patch.edits && typeof patch.edits === "object" && !Array.isArray(patch.edits) ? patch.edits : {};
      let editRows = 0;
      for (const key of Object.keys(edits)) {
        if (!/^\d+$/.test(key)) continue;
        const ref = Number(key);
        if (!Number.isInteger(ref) || ref < 0 || ref >= n) continue;
        const ch = edits[key];
        if (!ch || typeof ch !== "object" || Array.isArray(ch)) continue;
        let any = false;
        for (const ck of Object.keys(ch)) {
          if (!/^\d+$/.test(ck)) continue;
          const c = Number(ck);
          if (!Number.isInteger(c) || c < 0 || c >= nCols) continue;
          this._setBaseValueRaw(ref, c, ch[ck]);
          any = true;
        }
        if (any) editRows++;
      }
      this.pubDeleted = new Set();
      const delList = Array.isArray(patch.deleted) ? patch.deleted : [];
      for (const raw of delList) {
        const ref = Number(raw);
        if (Number.isInteger(ref) && ref >= 0 && ref < n) this.pubDeleted.add(ref);
      }
      let addedCount = 0;
      let addedEditRows = 0;
      const added = Array.isArray(patch.added) ? patch.added : [];
      const addedEdits = patch.addedEdits && typeof patch.addedEdits === "object" && !Array.isArray(patch.addedEdits)
        ? patch.addedEdits : {};
      for (let i = 0; i < added.length; i++) {
        const src = added[i];
        if (!Array.isArray(src)) continue;
        const vals = new Array(nCols);
        for (let c = 0; c < nCols; c++) {
          const v = src[c];
          vals[c] = v == null ? "" : String(v);
        }
        // Shared published edits for this added row (keyed by added-row index).
        const sharedEd = addedEdits[i] != null ? addedEdits[i] : addedEdits[String(i)];
        let sharedTouched = false;
        if (sharedEd && typeof sharedEd === "object" && !Array.isArray(sharedEd)) {
          for (const ck of Object.keys(sharedEd)) {
            if (!/^\d+$/.test(ck)) continue;
            const c = Number(ck);
            if (!Number.isInteger(c) || c < 0 || c >= nCols) continue;
            const v = sharedEd[ck];
            vals[c] = v == null ? "" : String(v);
            sharedTouched = true;
          }
        }
        if (sharedTouched) addedEditRows++;
        const pubValues = vals.slice();
        // Layer this browser's unsaved/local overrides on top.
        const localEd = this.pubEdits.get(i);
        if (localEd && typeof localEd === "object") {
          for (const ck of Object.keys(localEd)) {
            const c = Number(ck);
            if (!Number.isInteger(c) || c < 0 || c >= nCols) continue;
            const v = localEd[ck];
            vals[c] = v == null ? "" : String(v);
          }
        }
        this.local.push({
          id: "pub-" + (++this._pubSeq),
          pub: true,
          pubIndex: i,
          pubValues,
          values: vals,
        });
        addedCount++;
      }
      this._nextIndex = null;
      this._tokCache.clear();
      const publishedAt = typeof patch.publishedAt === "string" ? patch.publishedAt : "";
      if (!editRows && !addedCount && !this.pubDeleted.size && !publishedAt) {
        this.publishedInfo = null;
        return null;
      }
      this.publishedInfo = {
        publishedAt,
        baseRows: Number(patch.baseRows) || n,
        added: addedCount,
        edited: editRows + addedEditRows,
        deleted: this.pubDeleted.size,
      };
      return this.publishedInfo;
    }

    /** Build a shareable patch of this browser's personal (non-published) changes. */
    collectLocalPatch() {
      const nCols = this.cols.length;
      const isLocalFx = (c) => !!(
        (this.localFormulaFlags && this.localFormulaFlags[c]) ||
        (this.formulaInfo && this.formulaInfo.localAutoSet && this.formulaInfo.localAutoSet.has(c))
      );
      const added = [];
      for (const lr of this.local) {
        if (lr.pub) continue;
        const vals = new Array(nCols);
        for (let c = 0; c < nCols; c++) {
          vals[c] = isLocalFx(c) ? "" : (lr.values[c] == null ? "" : String(lr.values[c]));
        }
        added.push(vals);
      }
      const edits = {};
      for (const [ref, ed] of this.edits) {
        if (ref < 0 || ref >= this.nBase) continue;
        if (this.deleted.has(ref) || this.pubDeleted.has(ref)) continue;
        const out = {};
        for (const ck of Object.keys(ed)) {
          const c = Number(ck);
          if (!Number.isInteger(c) || c < 0 || c >= nCols) continue;
          if (this.isFormulaCell(ref, c)) continue;
          const v = ed[ck] == null ? "" : String(ed[ck]);
          const baseVal = this.cols[c].dict[this.cols[c].ids[ref]];
          if (v === baseVal) continue;
          out[ck] = v;
        }
        if (Object.keys(out).length) edits[String(ref)] = out;
      }
      const addedEdits = {};
      for (const lr of this.local) {
        if (!lr.pub) continue;
        const ed = this.pubEdits.get(lr.pubIndex);
        if (!ed) continue;
        const out = {};
        const pubVals = lr.pubValues || [];
        for (const ck of Object.keys(ed)) {
          const c = Number(ck);
          if (!Number.isInteger(c) || c < 0 || c >= nCols) continue;
          if (isLocalFx(c)) continue;
          const v = ed[ck] == null ? "" : String(ed[ck]);
          const baseVal = pubVals[c] == null ? "" : String(pubVals[c]);
          if (v === baseVal) continue;
          out[ck] = v;
        }
        if (Object.keys(out).length) addedEdits[String(lr.pubIndex)] = out;
      }
      const deleted = [];
      for (const ref of this.deleted) {
        if (ref < 0 || ref >= this.nBase) continue;
        if (this.pubDeleted.has(ref)) continue;
        deleted.push(ref);
      }
      deleted.sort((a, b) => a - b);
      return { version: 1, baseRows: this.nBase, added, edits, addedEdits, deleted };
    }

    /* ---------------- live formulas integration ---------------- */

    /**
     * Attach the formula engine: build per-column formula masks from the original
     * base data, drop any stale edits on formula cells, then run a full recalc.
     */
    async attachFormulas(F) {
      if (!F) return null;
      this.formulas = F;
      const info = F.getInfo(this);
      this.formulaInfo = info;
      const cols = this.cols;
      const n = this.nBase;
      const colBO = cols[info.c.sBO], colAT = cols[info.c.sAT], colBH = cols[info.c.sBH];
      const bp = new Uint8Array(n);
      const bq = new Uint8Array(n);
      const at = new Uint8Array(n);
      const bh = new Uint8Array(n);
      const urlPrefix = F.URL_PREFIX || "";
      for (let i = 0; i < n; i++) {
        if (colBO.dict[colBO.ids[i]] !== "") { bp[i] = 1; bq[i] = 1; }
        const atv = colAT.dict[colAT.ids[i]];
        if (atv && atv.lastIndexOf(urlPrefix, 0) === 0) at[i] = 1;
        if (colBH.dict[colBH.ids[i]] !== "") bh[i] = 1;
      }
      info.masks = { at, bh, bp, bq };
      const bm = info.baseMaskByCol || (info.baseMaskByCol = new Map());
      bm.clear();
      bm.set(info.c.sAT, at);
      bm.set(info.c.sBH, bh);
      bm.set(info.c.sBP, bp);
      bm.set(info.c.sBQ, bq);

      // per-column fast lookup masks
      const baseColMasks = new Array(cols.length).fill(null);
      for (const d of info.fullBase) baseColMasks[d.c] = 1;
      for (const d of info.sparseBase) {
        if (baseColMasks[d.c] !== 1) baseColMasks[d.c] = info.masks[d.maskName];
      }
      this.baseColMasks = baseColMasks;
      const localFlags = new Uint8Array(cols.length);
      for (const d of info.autoLocal) localFlags[d.c] = 1;
      this.localFormulaFlags = localFlags;

      // remove stale edits on formula cells (old versions allowed editing them)
      const cleanEntries = [];
      for (const [ref, ed] of Array.from(this.edits.entries())) {
        let changedEdit = false;
        for (const k of Object.keys(ed)) {
          if (this.isFormulaCell(ref, Number(k))) {
            delete ed[k];
            changedEdit = true;
          }
        }
        if (changedEdit) {
          if (Object.keys(ed).length) cleanEntries.push([ref, ed]);
          else { this.edits.delete(ref); cleanEntries.push([ref, null]); }
        }
      }
      if (this.db && cleanEntries.length) {
        const chunk = 1500;
        for (let s = 0; s < cleanEntries.length; s += chunk) {
          const tx = this.db.transaction(STORE_EDITS, "readwrite");
          const st = tx.objectStore(STORE_EDITS);
          for (let j = s; j < Math.min(cleanEntries.length, s + chunk); j++) {
            const [ref, ed] = cleanEntries[j];
            if (ed) st.put({ k: ref, cols: ed }); else st.delete(ref);
          }
          await txDone(tx);
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      const stamp = F.recalcAll(this);
      this._formulaLastRecalc = stamp;
      // Persist local rows whose formula values changed (fills blanks saved by older versions).
      if (stamp && Array.isArray(stamp.localChanged) && stamp.localChanged.length) {
        await this._persistLocalIndexes(stamp.localChanged);
      }
      return stamp;
    }

    isFormulaCell(ref, c) {
      const info = this.formulaInfo;
      if (!info) return false;
      if (ref < this.nBase) {
        const m = this.baseColMasks ? this.baseColMasks[c] : null;
        if (!m) return false;
        return m === 1 ? true : !!m[ref];
      }
      return !!(this.localFormulaFlags && this.localFormulaFlags[c]);
    }

    isFormulaCol(c) {
      const info = this.formulaInfo;
      return !!(info && info.allFormulaColSet && info.allFormulaColSet.has(c));
    }

    isLocalFormulaCol(c) {
      return !!(this.localFormulaFlags && this.localFormulaFlags[c]);
    }

    _stripLocalFormulaValues(vals) {
      const flags = this.localFormulaFlags;
      if (!flags) return;
      for (let c = 0; c < flags.length; c++) if (flags[c]) vals[c] = "";
    }

    formulaStatus() {
      if (!this.formulas || !this.formulas.loaded) return { loaded: false };
      const st = this._formulaLastRecalc || {};
      return {
        loaded: true,
        ms: st.ms || 0,
        now: st.now || 0,
        nowDate: st.nowDate || this.formulas.nowDateStr(),
        lookupSheets: (this.formulas.sheetList || []).filter((s) => s.loaded),
      };
    }

    async _setMeta(k, v) {
      if (!this.db) return;
      const tx = this.db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ k, v });
      await txDone(tx);
    }

    /** Write local rows (by 0-based local index) back to IndexedDB, e.g. after formulas changed. */
    async _persistLocalIndexes(indexes) {
      if (!this.db || !indexes || !indexes.length) return;
      const chunk = 1000;
      for (let s = 0; s < indexes.length; s += chunk) {
        const end = Math.min(indexes.length, s + chunk);
        const tx = this.db.transaction(STORE_ROWS, "readwrite");
        const st = tx.objectStore(STORE_ROWS);
        for (let j = s; j < end; j++) {
          const lr = this.local[indexes[j]];
          if (lr && !lr.pub) st.put({ id: lr.id, values: lr.values });
        }
        await txDone(tx);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    /** Write local rows in the half-open local index range [start, end) back to IndexedDB. */
    async _persistLocalRange(start, end) {
      if (!this.db || !this.local.length) return;
      const s0 = Math.max(0, start == null ? 0 : start | 0);
      const e0 = Math.min(this.local.length, end == null ? this.local.length : end | 0);
      if (e0 <= s0) return;
      const chunk = 1000;
      for (let s = s0; s < e0; s += chunk) {
        const stop = Math.min(e0, s + chunk);
        const tx = this.db.transaction(STORE_ROWS, "readwrite");
        const st = tx.objectStore(STORE_ROWS);
        for (let j = s; j < stop; j++) {
          const lr = this.local[j];
          if (lr && !lr.pub) st.put({ id: lr.id, values: lr.values });
        }
        await txDone(tx);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    /* ---------------- basic row access ---------------- */

    nCols() { return this.cols.length; }

    rowCount() {
      const stCol = this.colIndex ? this.colIndex.status : -1;
      if (stCol === undefined || stCol < 0 || !this.cols[stCol]) {
        return this.nBase - this.deletedBaseCount() + this.local.length;
      }
      const col = this.cols[stCol];
      const sDict = col.dict;
      let hiddenIds = null;
      for (let di = 1; di < sDict.length; di++) {
        if (isHiddenStatusValue(sDict[di])) {
          if (!hiddenIds) hiddenIds = new Set();
          hiddenIds.add(di);
        }
      }
      let count = 0;
      const deleted = this.deleted, pubDeleted = this.pubDeleted, edits = this.edits;
      for (let i = 0; i < this.nBase; i++) {
        if (deleted.has(i) || pubDeleted.has(i)) continue;
        if (hiddenIds && hiddenIds.has(col.ids[i])) {
          // An edit may have changed the status away from DS/DV.
          if (!edits.has(i) || this.isHiddenStatus(i)) continue;
        } else if (edits.has(i) && this.isHiddenStatus(i)) {
          continue;
        }
        count++;
      }
      for (let li = 0; li < this.local.length; li++) {
        if (this.isHiddenStatus(this.nBase + li)) continue;
        count++;
      }
      return count;
    }

    /** True when the row's status (Column P) is DS or DV (hidden everywhere). */
    isHiddenStatus(ref) {
      const c = this.colIndex && this.colIndex.status;
      if (c === undefined || c < 0) return false;
      return isHiddenStatusValue(this.getValue(ref, c));
    }

    isHiddenStatusValue(v) { return isHiddenStatusValue(v); }

    /**
     * Counts of current rows whose status (Column P) is DS or DV.
     * These rows stay out of the normal views and are shown in the separate DS / DV tab.
     */
    hiddenStatusCounts() {
      const c = this.colIndex && this.colIndex.status;
      if (c === undefined || c < 0 || !this.cols[c]) return { DS: 0, DV: 0, total: 0 };
      const col = this.cols[c];
      const ids = col.ids;
      const dict = col.dict;
      const edits = this.edits, deleted = this.deleted, pubDeleted = this.pubDeleted;
      let ds = 0, dv = 0;
      for (let i = 0; i < this.nBase; i++) {
        if (deleted.has(i) || pubDeleted.has(i)) continue;
        const ed = edits.size ? edits.get(i) : undefined;
        const raw = ed && Object.prototype.hasOwnProperty.call(ed, c) ? ed[c] : dict[ids[i]];
        const k = String(raw == null ? "" : raw).trim().toUpperCase();
        if (k === "DS") ds++; else if (k === "DV") dv++;
      }
      for (let li = 0; li < this.local.length; li++) {
        const raw = this.local[li].values[c];
        const k = String(raw == null ? "" : raw).trim().toUpperCase();
        if (k === "DS") ds++; else if (k === "DV") dv++;
      }
      return { DS: ds, DV: dv, total: ds + dv };
    }

    deletedBaseCount() {
      if (!this.pubDeleted.size) return this.deleted.size;
      let c = this.deleted.size + this.pubDeleted.size;
      for (const r of this.pubDeleted) if (this.deleted.has(r)) c--;
      return c;
    }

    isBaseDeleted(ref) {
      return this.deleted.has(ref) || this.pubDeleted.has(ref);
    }

    isPublishedDeletedBase(ref) {
      return ref < this.nBase && this.pubDeleted.has(ref);
    }

    isPublishedLocal(ref) {
      if (ref < this.nBase) return false;
      const lr = this.local[ref - this.nBase];
      return !!(lr && lr.pub);
    }

    /** Personal (non-published) local changes only — what Publish would share. */
    changeSummary() {
      let added = 0, edited = 0, deleted = 0;
      for (const lr of this.local) if (!lr.pub) added++;
      for (const ref of this.edits.keys()) {
        if (!this.isBaseDeleted(ref)) edited++;
      }
      for (const ed of this.pubEdits.values()) {
        if (ed && Object.keys(ed).length) edited++;
      }
      for (const ref of this.deleted) {
        if (!this.pubDeleted.has(ref)) deleted++;
      }
      return { added, edited, deleted };
    }

    isLocal(ref) { return ref >= this.nBase; }
    isEditedBase(ref) { return ref < this.nBase && this.edits.has(ref); }

    getValue(ref, c) {
      if (ref < this.nBase) {
        const ed = this.edits.get(ref);
        if (ed && Object.prototype.hasOwnProperty.call(ed, c)) {
          const v = ed[c];
          return v == null ? "" : v;
        }
        return this.cols[c].dict[this.cols[c].ids[ref]];
      }
      const lr = this.local[ref - this.nBase];
      if (!lr) return "";
      const v = lr.values[c];
      return v == null ? "" : v;
    }

    getBaseValue(ref, c) {
      return this.cols[c].dict[this.cols[c].ids[ref]];
    }

    getRowValues(ref) {
      const out = new Array(this.cols.length);
      for (let c = 0; c < out.length; c++) out[c] = this.getValue(ref, c);
      return out;
    }

    nextIndex() {
      if (this._nextIndex == null) {
        let mx = 0;
        const col = this.cols[0];
        if (col) {
          for (let i = 1; i < col.dict.length; i++) {
            const n = Number(col.dict[i]);
            if (Number.isFinite(n) && n > mx) mx = n;
          }
        }
        for (const lr of this.local) {
          const n = Number(lr.values[0]);
          if (Number.isFinite(n) && n > mx) mx = n;
        }
        this._nextIndex = mx + 1;
      }
      if (this.edits.size) {
        // edits on the index column could be larger than the cached max
        let bump = 0;
        for (const ed of this.edits.values()) {
          if (Object.prototype.hasOwnProperty.call(ed, 0)) {
            const n = Number(ed[0]);
            if (Number.isFinite(n) && n > bump) bump = n;
          }
        }
        if (bump >= this._nextIndex) this._nextIndex = bump + 1;
      }
      return this._nextIndex;
    }

    /* ---------------- dictionaries ---------------- */

    dictIndex(c) {
      const col = this.cols[c];
      if (!col._index) {
        const m = new Map();
        for (let i = 1; i < col.dict.length; i++) if (!m.has(col.dict[i])) m.set(col.dict[i], i);
        col._index = m;
      }
      return col._index;
    }

    lowerDict(c) {
      const col = this.cols[c];
      if (!col._lower) {
        const d = col.dict;
        const out = new Array(d.length);
        for (let i = 0; i < d.length; i++) out[i] = d[i].toLowerCase();
        col._lower = out;
      }
      return col._lower;
    }

    uniqueFilterValues(c, extraSets) {
      const col = this.cols[c];
      const hideStatus = c === (this.colIndex && this.colIndex.status);
      const set = new Set();
      for (let i = 1; i < col.dict.length; i++) {
        const v = col.dict[i];
        if (v !== "" && !(hideStatus && isHiddenStatusValue(v))) set.add(v);
      }
      // include values from local rows / edits
      for (const lr of this.local) {
        const v = lr.values[c];
        if (v && !(hideStatus && isHiddenStatusValue(v))) set.add(v);
      }
      if (this.edits.size) {
        for (const ed of this.edits.values()) {
          if (Object.prototype.hasOwnProperty.call(ed, c) && ed[c] &&
              !(hideStatus && isHiddenStatusValue(ed[c]))) set.add(ed[c]);
        }
      }
      const arr = Array.from(set);
      if (extraSets === "month") {
        arr.sort((a, b) => monthSortKey(b) - monthSortKey(a) || a.localeCompare(b));
      } else if (extraSets !== "raw") {
        arr.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
      }
      return arr;
    }

    /* ---------------- mutations ---------------- */

    async addRow(values) {
      const vals = new Array(this.cols.length);
      for (let c = 0; c < vals.length; c++) vals[c] = values[c] == null ? "" : String(values[c]);
      if (vals[0] !== undefined && vals[0] === "") vals[0] = String(this.nextIndex());
      this._stripLocalFormulaValues(vals);
      const rec = { id: this.nextLocalId++, values: vals };
      if (this.db) {
        const tx = this.db.transaction(STORE_ROWS, "readwrite");
        tx.objectStore(STORE_ROWS).put(rec);
        await txDone(tx);
        await this._setMeta("nextLocalId", this.nextLocalId);
      }
      this.local.push(rec);
      const n0 = Number(vals[0]);
      if (Number.isFinite(n0) && this._nextIndex != null && n0 >= this._nextIndex) this._nextIndex = n0 + 1;
      const ref = this.nBase + this.local.length - 1;
      if (this.formulas && this.formulas.loaded) {
        this.formulas.recalcRow(this, ref);
        this.formulas.refreshLookups(this);
      }
      // Save the fully calculated row (formula values included) to IndexedDB.
      await this._persistLocalRange(this.local.length - 1, this.local.length);
      return ref;
    }

    async updateRow(ref, newValues) {
      const nCols = this.cols.length;
      let changed = 0;
      if (this.isPublishedDeletedBase(ref)) return 0;
      const info = this.formulaInfo;
      const crossCols = info ? [info.c.sB, info.c.sD, info.c.sBO, info.c.sBP] : null;
      if (ref < this.nBase) {
        const cur = this.edits.get(ref);
        const ed = cur ? Object.assign({}, cur) : {};
        const oldCross = crossCols ? crossCols.map((cc) =>
          Object.prototype.hasOwnProperty.call(ed, cc) ? ed[cc] : this.cols[cc].dict[this.cols[cc].ids[ref]]) : null;
        for (let c = 0; c < nCols; c++) {
          if (this.isFormulaCell(ref, c)) continue;
          const nv = newValues[c] == null ? "" : String(newValues[c]);
          const baseVal = this.cols[c].dict[this.cols[c].ids[ref]];
          const had = Object.prototype.hasOwnProperty.call(ed, c);
          if (nv === baseVal) {
            if (had) { delete ed[c]; changed++; }
          } else if (!had || ed[c] !== nv) {
            ed[c] = nv;
            changed++;
          }
        }
        let crossChanged = false;
        if (crossCols && changed > 0) {
          for (let i = 0; i < crossCols.length; i++) {
            const cc = crossCols[i];
            const curV = Object.prototype.hasOwnProperty.call(ed, cc) ? ed[cc] : this.cols[cc].dict[this.cols[cc].ids[ref]];
            if (curV !== oldCross[i]) { crossChanged = true; break; }
          }
        }
        if (Object.keys(ed).length) this.edits.set(ref, ed); else this.edits.delete(ref);
        if (this.db) {
          const tx = this.db.transaction(STORE_EDITS, "readwrite");
          if (Object.keys(ed).length) tx.objectStore(STORE_EDITS).put({ k: ref, cols: ed });
          else tx.objectStore(STORE_EDITS).delete(ref);
          await txDone(tx);
        }
        if (this.formulas && this.formulas.loaded && changed > 0) {
          this.formulas.recalcRow(this, ref);
          if (crossChanged) this.formulas.refreshLookups(this);
        }
        if (crossChanged && this.local.length) await this._persistLocalRange(0, this.local.length);
      } else {
        const lr = this.local[ref - this.nBase];
        if (!lr) return 0;
        const isPub = !!lr.pub;
        const pubVals = isPub && Array.isArray(lr.pubValues) ? lr.pubValues : null;
        const ed = isPub ? Object.assign({}, this.pubEdits.get(lr.pubIndex) || {}) : null;
        const oldCross = crossCols ? crossCols.map((cc) => lr.values[cc] == null ? "" : String(lr.values[cc])) : null;
        const nv = new Array(nCols);
        for (let c = 0; c < nCols; c++) {
          if (this.isLocalFormulaCol(c)) {
            nv[c] = lr.values[c] == null ? "" : lr.values[c];
            continue;
          }
          nv[c] = newValues[c] == null ? "" : String(newValues[c]);
          if (nv[c] !== lr.values[c]) changed++;
          if (isPub) {
            const baseVal = pubVals && pubVals[c] != null ? String(pubVals[c]) : "";
            const had = Object.prototype.hasOwnProperty.call(ed, c);
            if (nv[c] === baseVal) {
              if (had) delete ed[c];
            } else {
              ed[c] = nv[c];
            }
          }
        }
        let crossChanged = false;
        if (crossCols && changed > 0) {
          for (let i = 0; i < crossCols.length; i++) {
            const cc = crossCols[i];
            const curV = nv[cc] == null ? "" : nv[cc];
            if (curV !== oldCross[i]) { crossChanged = true; break; }
          }
        }
        lr.values = nv;
        const n0 = Number(nv[0]);
        if (Number.isFinite(n0) && this._nextIndex != null && n0 >= this._nextIndex) this._nextIndex = n0 + 1;
        if (isPub) {
          const hasEd = ed && Object.keys(ed).length > 0;
          if (hasEd) this.pubEdits.set(lr.pubIndex, ed);
          else this.pubEdits.delete(lr.pubIndex);
          if (this.db) {
            const tx = this.db.transaction(STORE_EDITS, "readwrite");
            const key = "pub:" + lr.pubIndex;
            if (hasEd) tx.objectStore(STORE_EDITS).put({ k: key, cols: ed });
            else tx.objectStore(STORE_EDITS).delete(key);
            await txDone(tx);
          }
        } else if (this.db) {
          const tx = this.db.transaction(STORE_ROWS, "readwrite");
          tx.objectStore(STORE_ROWS).put({ id: lr.id, values: nv });
          await txDone(tx);
        }
        if (this.formulas && this.formulas.loaded && changed > 0) {
          this.formulas.recalcRow(this, ref);
          if (crossChanged) this.formulas.refreshLookups(this);
        }
        if (crossChanged) await this._persistLocalRange(0, this.local.length);
        else if (!isPub && changed > 0) await this._persistLocalRange(ref - this.nBase, ref - this.nBase + 1);
      }
      return changed;
    }

    async deleteRow(ref) {
      if (this.isPublishedLocal(ref) || this.isPublishedDeletedBase(ref)) return false;
      if (ref < this.nBase) {
        this.deleted.add(ref);
        const hadEdit = this.edits.delete(ref);
        if (this.db) {
          const tx = this.db.transaction([STORE_DELETED, STORE_EDITS], "readwrite");
          tx.objectStore(STORE_DELETED).put({ k: ref });
          if (hadEdit) tx.objectStore(STORE_EDITS).delete(ref);
          await txDone(tx);
        }
        if (this.formulas && this.formulas.loaded) {
          this.formulas.refreshLookups(this);
          if (this.local.length) await this._persistLocalRange(0, this.local.length);
        }
        return true;
      }
      const idx = ref - this.nBase;
      if (idx < 0 || idx >= this.local.length) return false;
      const removed = this.local.splice(idx, 1)[0];
      if (this.db && removed) {
        const tx = this.db.transaction(STORE_ROWS, "readwrite");
        tx.objectStore(STORE_ROWS).delete(removed.id);
        await txDone(tx);
      }
      if (this.formulas && this.formulas.loaded) {
        this.formulas.refreshLookups(this);
        if (this.local.length) await this._persistLocalRange(0, this.local.length);
      }
      return true;
    }

    /* After a successful publish, fold local overrides on published added rows
     * into their shared base values so Reset / reload keeps the published edits. */
    commitPublishedEdits() {
      for (const lr of this.local) {
        if (!lr.pub) continue;
        const ed = this.pubEdits.get(lr.pubIndex);
        if (!ed) continue;
        const pv = Array.isArray(lr.pubValues) ? lr.pubValues.slice() : [];
        for (const ck of Object.keys(ed)) {
          const c = Number(ck);
          if (!Number.isInteger(c) || c < 0 || c >= this.cols.length) continue;
          pv[c] = ed[ck] == null ? "" : String(ed[ck]);
        }
        lr.pubValues = pv;
      }
      this.pubEdits.clear();
    }

    /* Bulk delete (used by Remove Duplicates). Skips already-deleted and
     * published rows (published rows may be edited but never deleted). Base
     * deletions are batched in IndexedDB. */
    async deleteRows(refs) {
      if (!Array.isArray(refs) || !refs.length) return { deleted: 0, skipped: 0 };
      const baseDel = [];
      const localIds = new Set();
      let skipped = 0;
      for (let i = 0; i < refs.length; i++) {
        const ref = Number(refs[i]);
        if (!Number.isInteger(ref) || ref < 0) { skipped++; continue; }
        if (ref < this.nBase) {
          if (this.deleted.has(ref) || this.pubDeleted.has(ref)) { skipped++; continue; }
          baseDel.push(ref);
        } else {
          const lr = this.local[ref - this.nBase];
          if (!lr || lr.pub || localIds.has(lr.id)) { skipped++; continue; }
          localIds.add(lr.id);
        }
      }
      let deletedCount = 0;
      if (baseDel.length) {
        for (let i = 0; i < baseDel.length; i++) {
          const ref = baseDel[i];
          this.deleted.add(ref);
          this.edits.delete(ref);
          deletedCount++;
        }
        if (this.db) {
          const chunk = 1500;
          for (let s = 0; s < baseDel.length; s += chunk) {
            const stop = Math.min(baseDel.length, s + chunk);
            const tx = this.db.transaction([STORE_DELETED, STORE_EDITS], "readwrite");
            const delStore = tx.objectStore(STORE_DELETED);
            const edStore = tx.objectStore(STORE_EDITS);
            for (let j = s; j < stop; j++) {
              const ref = baseDel[j];
              delStore.put({ k: ref });
              edStore.delete(ref);
            }
            await txDone(tx);
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      }
      if (localIds.size) {
        const before = this.local.length;
        this.local = this.local.filter((lr) => !localIds.has(lr.id));
        deletedCount += before - this.local.length;
        if (this.db) {
          const ids = Array.from(localIds);
          const chunk = 1500;
          for (let s = 0; s < ids.length; s += chunk) {
            const stop = Math.min(ids.length, s + chunk);
            const tx = this.db.transaction(STORE_ROWS, "readwrite");
            const st = tx.objectStore(STORE_ROWS);
            for (let j = s; j < stop; j++) st.delete(ids[j]);
            await txDone(tx);
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      }
      if (deletedCount && this.formulas && this.formulas.loaded) {
        this.formulas.refreshLookups(this);
        if (this.local.length) await this._persistLocalRange(0, this.local.length);
      }
      return { deleted: deletedCount, skipped };
    }

    async resetLocal() {
      this.edits.clear();
      this.pubEdits.clear();
      this.deleted.clear();
      // Published added rows are shared — keep them in memory and restore their
      // published values (discard local overrides).
      this.local = this.local.filter((r) => r.pub);
      for (const lr of this.local) {
        if (lr.pub && Array.isArray(lr.pubValues)) lr.values = lr.pubValues.slice();
      }
      this.nextLocalId = 1;
      this._nextIndex = null;
      this._tokCache.clear();
      if (this.db) {
        const tx = this.db.transaction([STORE_ROWS, STORE_EDITS, STORE_DELETED, STORE_META], "readwrite");
        tx.objectStore(STORE_ROWS).clear();
        tx.objectStore(STORE_EDITS).clear();
        tx.objectStore(STORE_DELETED).clear();
        tx.objectStore(STORE_META).clear();
        await txDone(tx);
      }
      if (this.formulas && this.formulas.loaded) {
        this._formulaLastRecalc = this.formulas.recalcAll(this);
      }
    }

    /* ---------------- bulk operations ---------------- */

    async _appendPrepared(prep, onProgress) {
      const batchSize = 1000;
      let done = 0;
      for (let start = 0; start < prep.length; start += batchSize) {
        const batch = prep.slice(start, start + batchSize);
        const recs = [];
        let tx = null;
        if (this.db) tx = this.db.transaction(STORE_ROWS, "readwrite");
        const store = tx ? tx.objectStore(STORE_ROWS) : null;
        for (const vals of batch) {
          const rec = { id: this.nextLocalId++, values: vals };
          recs.push(rec);
          if (store) store.put(rec);
        }
        if (tx) await txDone(tx);
        for (const rec of recs) this.local.push(rec);
        done += batch.length;
        if (onProgress) onProgress(prep.length ? done / prep.length : 1, done, prep.length);
        // let the UI breathe between batches
        await new Promise((r) => setTimeout(r, 0));
      }
      if (this.db && prep.length) await this._setMeta("nextLocalId", this.nextLocalId);
      return done;
    }

    async bulkAdd(rowValuesList, opts = {}) {
      const autoIndex = opts.autoIndex !== false;
      const skipExisting = opts.skipExisting !== false;
      const matchCol = opts.matchCol == null ? (this.colIndex.cn >= 0 ? this.colIndex.cn : 1) : opts.matchCol;
      const nCols = this.cols.length;
      const nRows = rowValuesList.length;
      const nextIdx = this.nextIndex();
      let idxCounter = nextIdx;
      const localFlags = this.localFormulaFlags;

      // CN numbers already present in active rows (base + local) are skipped.
      const seen = new Set();
      if (skipExisting) {
        const mcCol = this.cols[matchCol];
        const hasBaseEdits = this.edits.size > 0;
        for (let i = 0; i < this.nBase; i++) {
          if (this.deleted.has(i) || this.pubDeleted.has(i)) continue;
          let v = mcCol.dict[mcCol.ids[i]];
          if (hasBaseEdits) {
            const ed = this.edits.get(i);
            if (ed && Object.prototype.hasOwnProperty.call(ed, matchCol)) v = ed[matchCol];
          }
          const k = normalizeText(v);
          if (k) seen.add(k);
        }
        for (let li = 0; li < this.local.length; li++) {
          const k = normalizeText(this.local[li].values[matchCol]);
          if (k) seen.add(k);
        }
      }

      const prep = [];
      let skipped = 0;
      for (let i = 0; i < nRows; i++) {
        const src = rowValuesList[i] || [];
        if (skipExisting) {
          const key = normalizeText(src[matchCol]);
          if (key && seen.has(key)) { skipped++; continue; }
          if (key) seen.add(key);
        }
        const vals = new Array(nCols);
        for (let c = 0; c < nCols; c++) {
          vals[c] = (localFlags && localFlags[c]) ? "" : (src[c] == null ? "" : String(src[c]));
        }
        if (autoIndex && vals[0] === "") vals[0] = String(idxCounter++);
        const n0 = Number(vals[0]);
        if (Number.isFinite(n0) && n0 >= idxCounter) idxCounter = n0 + 1;
        prep.push(vals);
      }
      this._nextIndex = idxCounter;
      const added = prep.length;
      const startLocalIdx = this.local.length;
      await this._appendPrepared(prep, opts.onProgress);
      if (this.formulas && this.formulas.loaded && added) {
        this.formulas.recalcLocalRange(this, this.nBase + startLocalIdx, this.nBase + this.local.length);
        this.formulas.refreshLookups(this);
      }
      if (added) await this._persistLocalRange(startLocalIdx, this.local.length);
      return { added, updated: 0, skipped };
    }

    async upsertRows(rowValuesList, opts = {}) {
      const matchCol = opts.matchCol == null ? (this.colIndex.cn >= 0 ? this.colIndex.cn : 0) : opts.matchCol;
      const keepEmpty = opts.keepEmpty !== false;
      const onlyExisting = !!opts.onlyExisting;
      const autoIndex = opts.autoIndex !== false;
      const nCols = this.cols.length;
      const nRows = rowValuesList.length;
      const mcCol = this.cols[matchCol];

      // Build match index from current rows (first occurrence wins)
      const index = new Map();
      const hasBaseEdits = this.edits.size > 0;
      for (let i = 0; i < this.nBase; i++) {
        if (this.deleted.has(i) || this.pubDeleted.has(i)) continue;
        let v = mcCol.dict[mcCol.ids[i]];
        if (hasBaseEdits) {
          const ed = this.edits.get(i);
          if (ed && Object.prototype.hasOwnProperty.call(ed, matchCol)) v = ed[matchCol];
        }
        const k = normalizeText(v);
        if (k && !index.has(k)) index.set(k, i);
      }
      for (let li = 0; li < this.local.length; li++) {
        const k = normalizeText(this.local[li].values[matchCol]);
        if (k && !index.has(k)) index.set(k, this.nBase + li);
      }

      const touchedEdits = new Map(); // baseRow -> edit object (copy)
      const dirtyLocal = new Set();   // local row refs
      const dirtyPub = new Set();     // published added-row refs (updated via pubEdits)
      const pendingPubEdits = new Map(); // published added-row index -> edit object (copy)
      const newRows = [];
      let added = 0, updated = 0, skipped = 0, unchanged = 0;
      let idxCounter = this.nextIndex();

      const baseColMasks = this.baseColMasks;
      const localFlags = this.localFormulaFlags;
      const info = this.formulaInfo;
      const crossCols = info ? [info.c.sB, info.c.sD, info.c.sBO, info.c.sBP] : null;
      const hasFormulaEngine = !!(this.formulas && this.formulas.loaded);
      const startLocalLen = this.local.length;
      let crossNeeded = false;

      for (let r = 0; r < nRows; r++) {
        const src = rowValuesList[r] || [];
        const incoming = new Array(nCols);
        for (let c = 0; c < nCols; c++) incoming[c] = src[c] == null ? "" : String(src[c]);
        const key = normalizeText(incoming[matchCol]);
        const ref = key ? index.get(key) : undefined;

        if (ref !== undefined) {
          if (ref < this.nBase) {
            let ed = touchedEdits.get(ref);
            if (!ed) {
              const cur = this.edits.get(ref);
              ed = cur ? Object.assign({}, cur) : {};
            }
            const baseVals = (cc) => Object.prototype.hasOwnProperty.call(ed, cc)
              ? ed[cc] : this.cols[cc].dict[this.cols[cc].ids[ref]];
            const oldCross = crossCols ? crossCols.map(baseVals) : null;
            let didChange = false;
            for (let c = 0; c < nCols; c++) {
              const fm = baseColMasks ? baseColMasks[c] : null;
              if (fm === 1 || (fm && fm[ref])) continue;
              const nv = incoming[c];
              if (keepEmpty && nv === "") continue;
              const had = Object.prototype.hasOwnProperty.call(ed, c);
              const curVal = had ? ed[c] : this.cols[c].dict[this.cols[c].ids[ref]];
              if (curVal === nv) continue;
              const baseVal = this.cols[c].dict[this.cols[c].ids[ref]];
              if (nv === baseVal) delete ed[c]; else ed[c] = nv;
              didChange = true;
            }
            if (didChange) {
              touchedEdits.set(ref, ed);
              updated++;
              if (crossCols) {
                for (let i = 0; i < crossCols.length; i++) {
                  if (baseVals(crossCols[i]) !== oldCross[i]) { crossNeeded = true; break; }
                }
              }
            } else if (!touchedEdits.has(ref)) unchanged++;
          } else {
            const li = ref - this.nBase;
            const virtual = li >= this.local.length;
            const lr = virtual ? null : this.local[li];
            const isPub = !!(!virtual && lr.pub);
            const pubBase = isPub && Array.isArray(lr.pubValues) ? lr.pubValues : null;
            let pubEd = null;
            if (isPub) {
              pubEd = pendingPubEdits.get(lr.pubIndex);
              if (!pubEd) {
                const cur = this.pubEdits.get(lr.pubIndex);
                pubEd = cur ? Object.assign({}, cur) : {};
              }
            }
            const lrVals = virtual ? newRows[li - this.local.length] : lr.values;
            const oldCross = crossCols ? crossCols.map((cc) => lrVals[cc] == null ? "" : String(lrVals[cc])) : null;
            let didChange = false;
            for (let c = 0; c < nCols; c++) {
              if (localFlags && localFlags[c]) continue;
              const nv = incoming[c];
              if (keepEmpty && nv === "") continue;
              if (lrVals[c] !== nv) {
                lrVals[c] = nv;
                didChange = true;
                if (isPub) {
                  const baseVal = pubBase && pubBase[c] != null ? String(pubBase[c]) : "";
                  const had = Object.prototype.hasOwnProperty.call(pubEd, c);
                  if (nv === baseVal) {
                    if (had) delete pubEd[c];
                  } else {
                    pubEd[c] = nv;
                  }
                }
              }
            }
            if (didChange) {
              if (isPub) {
                pendingPubEdits.set(lr.pubIndex, pubEd);
                dirtyPub.add(ref);
              } else if (!virtual) {
                dirtyLocal.add(ref);
              }
              updated++;
              if (crossCols) {
                for (let i = 0; i < crossCols.length; i++) {
                  const cc = crossCols[i];
                  if (String(lrVals[cc] == null ? "" : lrVals[cc]) !== oldCross[i]) { crossNeeded = true; break; }
                }
              }
            } else unchanged++;
          }
        } else {
          if (onlyExisting) { skipped++; continue; }
          const vals = new Array(nCols);
          for (let c = 0; c < nCols; c++) {
            vals[c] = (localFlags && localFlags[c]) ? "" : incoming[c];
          }
          if (autoIndex && vals[0] === "") vals[0] = String(idxCounter++);
          const n0 = Number(vals[0]);
          if (Number.isFinite(n0) && n0 >= idxCounter) idxCounter = n0 + 1;
          newRows.push(vals);
          added++;
          // later rows matching a just-added row update it
          if (key) index.set(key, this.nBase + this.local.length + newRows.length - 1);
        }
        if (opts.onProgress && r % 2000 === 1999) {
          opts.onProgress((r + 1) / nRows, r + 1, nRows);
          await new Promise((res) => setTimeout(res, 0));
        }
      }

      // ---- persist base edits ----
      if (touchedEdits.size) {
        const entries = Array.from(touchedEdits.entries());
        for (const [ref, ed] of entries) {
          if (Object.keys(ed).length) this.edits.set(ref, ed); else this.edits.delete(ref);
        }
        if (this.db) {
          const chunk = 1500;
          for (let s = 0; s < entries.length; s += chunk) {
            const tx = this.db.transaction(STORE_EDITS, "readwrite");
            const st = tx.objectStore(STORE_EDITS);
            for (let j = s; j < Math.min(entries.length, s + chunk); j++) {
              const [ref, ed] = entries[j];
              if (Object.keys(ed).length) st.put({ k: ref, cols: ed }); else st.delete(ref);
            }
            await txDone(tx);
            await new Promise((res) => setTimeout(res, 0));
          }
        }
      }

      // ---- persist published added-row local overrides (pubEdits) ----
      if (pendingPubEdits.size) {
        for (const [pubIndex, ed] of pendingPubEdits.entries()) {
          if (ed && Object.keys(ed).length) this.pubEdits.set(pubIndex, ed);
          else this.pubEdits.delete(pubIndex);
        }
        if (this.db) {
          const chunk = 1500;
          const entries = Array.from(pendingPubEdits.entries());
          for (let s = 0; s < entries.length; s += chunk) {
            const tx = this.db.transaction(STORE_EDITS, "readwrite");
            const st = tx.objectStore(STORE_EDITS);
            for (let j = s; j < Math.min(entries.length, s + chunk); j++) {
              const [pubIndex, ed] = entries[j];
              const key = "pub:" + pubIndex;
              if (ed && Object.keys(ed).length) st.put({ k: key, cols: ed });
              else st.delete(key);
            }
            await txDone(tx);
            await new Promise((res) => setTimeout(res, 0));
          }
        }
      }

      // ---- persist dirty local rows ----
      if (dirtyLocal.size && this.db) {
        const refs = Array.from(dirtyLocal);
        const chunk = 1500;
        for (let s = 0; s < refs.length; s += chunk) {
          const tx = this.db.transaction(STORE_ROWS, "readwrite");
          const st = tx.objectStore(STORE_ROWS);
          for (let j = s; j < Math.min(refs.length, s + chunk); j++) {
            const lr = this.local[refs[j] - this.nBase];
            if (lr) st.put({ id: lr.id, values: lr.values });
          }
          await txDone(tx);
          await new Promise((res) => setTimeout(res, 0));
        }
      }

      // ---- append new rows ----
      if (newRows.length) {
        this._nextIndex = idxCounter;
        const before = newRows.length;
        // if dirty local were marked with refs before appending, refs are stable (new appended after)
        let appended = 0;
        const batchSize = 1000;
        for (let start = 0; start < before; start += batchSize) {
          const batch = newRows.slice(start, start + batchSize);
          const recs = [];
          let tx = null;
          if (this.db) tx = this.db.transaction(STORE_ROWS, "readwrite");
          const st = tx ? tx.objectStore(STORE_ROWS) : null;
          for (const vals of batch) {
            const rec = { id: this.nextLocalId++, values: vals };
            recs.push(rec);
            if (st) st.put(rec);
          }
          if (tx) await txDone(tx);
          for (const rec of recs) this.local.push(rec);
          appended += batch.length;
          if (opts.onProgress) opts.onProgress(Math.min(1, appended / before), appended, before);
          await new Promise((res) => setTimeout(res, 0));
        }
        if (this.db) await this._setMeta("nextLocalId", this.nextLocalId);
      }

      if (hasFormulaEngine) {
        const F = this.formulas;
        if (touchedEdits.size) {
          for (const ref of touchedEdits.keys()) F.recalcRow(this, ref);
        }
        for (const ref of dirtyLocal) F.recalcRow(this, ref);
        for (const ref of dirtyPub) F.recalcRow(this, ref);
        if (newRows.length) {
          F.recalcLocalRange(this, this.nBase + startLocalLen, this.nBase + this.local.length);
        }
        if (crossNeeded || newRows.length) F.refreshLookups(this);
      }

      // Persist recalculated local rows: cross-lookup refresh can change all of them.
      if (crossNeeded) {
        await this._persistLocalRange(0, this.local.length);
      } else {
        if (dirtyLocal.size) {
          const idxs = [];
          for (const ref of dirtyLocal) idxs.push(ref - this.nBase);
          await this._persistLocalIndexes(idxs);
        }
        if (newRows.length) await this._persistLocalRange(startLocalLen, this.local.length);
      }

      return { added, updated, skipped, unchanged };
    }

    /* ---------------- filtering / sorting ---------------- */

    _tokenColumnMask(c, tok) {
      const cacheKey = tok + "\u0001" + c;
      const cached = this._tokCache.get(cacheKey);
      if (cached !== undefined) return cached;
      const lower = this.lowerDict(c);
      const dm = new Uint8Array(lower.length);
      let any = 0;
      for (let i = 1; i < lower.length; i++) {
        if (lower[i].indexOf(tok) !== -1) { dm[i] = 1; any++; }
      }
      const result = any ? dm : null;
      if (this._tokCache.size > 400) this._tokCache.clear();
      this._tokCache.set(cacheKey, result);
      return result;
    }

    _matchesGeneric(ref, quick, colFilters, tokens) {
      for (let k = 0; k < quick.length; k++) {
        const f = quick[k];
        const val = this.getValue(ref, f.c);
        if (f.values) {
          let ok = false;
          for (let vi = 0; vi < f.values.length; vi++) {
            if (f.values[vi] === val) { ok = true; break; }
          }
          if (!ok) return false;
        } else if (val !== f.value) {
          return false;
        }
      }
      for (let k = 0; k < colFilters.length; k++) {
        if (this.getValue(ref, colFilters[k].c).toLowerCase().indexOf(colFilters[k].text) === -1) return false;
      }
      for (let t = 0; t < tokens.length; t++) {
        const tok = tokens[t];
        let ok = false;
        for (let c = 0; c < this.cols.length; c++) {
          if (this.getValue(ref, c).toLowerCase().indexOf(tok) !== -1) { ok = true; break; }
        }
        if (!ok) return false;
      }
      return true;
    }

    /**
     * opts = {
     *   search: string,
     *   quick: [{c, value}] ya [{c, values:[...]}]  (values = ek column me OR)
     *   cols: [{c, text}],
     *   sort: {c, dir} | null
     * }
     * Returns array of row refs (base rows 0..nBase-1, local rows nBase..).
     */
    filterSorted(opts = {}) {
      const n = this.nBase;
      const nCols = this.cols.length;
      const search = (opts.search || "").trim().toLowerCase();
      const tokens = search ? search.split(/\s+/).filter(Boolean) : [];
      const quick = [];
      for (const raw of opts.quick || []) {
        if (!raw || raw.c < 0) continue;
        if (Array.isArray(raw.values)) {
          const vals = raw.values.map((v) => String(v == null ? "" : v));
          if (vals.length) quick.push({ c: raw.c, values: vals });
        } else if (raw.value !== "" && raw.value != null) {
          quick.push({ c: raw.c, value: raw.value });
        }
      }
      const colFilters = (opts.cols || [])
        .map((f) => ({ c: f.c, text: (f.text || "").trim().toLowerCase() }))
        .filter((f) => f.c >= 0 && f.text !== "");
      const sort = opts.sort && opts.sort.c >= 0 ? opts.sort : null;
      /* statusMode: "exclude" (default — hide DS/DV), "only" (DS/DV table), "all" */
      const statusMode = opts.statusMode === "only" ? "only" : (opts.statusMode === "all" ? "all" : "exclude");

      const edits = this.edits;
      const deleted = this.deleted;
      const pubDeleted = this.pubDeleted;
      const hasFilters = quick.length > 0 || colFilters.length > 0 || tokens.length > 0;
      const stCol = this.colIndex ? this.colIndex.status : -1;
      let hiddenStatusIds = null;
      if (stCol >= 0 && this.cols[stCol]) {
        const sDict = this.cols[stCol].dict;
        for (let di = 1; di < sDict.length; di++) {
          if (isHiddenStatusValue(sDict[di])) {
            if (!hiddenStatusIds) hiddenStatusIds = new Set();
            hiddenStatusIds.add(di);
          }
        }
      }
      const stIds = hiddenStatusIds ? this.cols[stCol].ids : null;
      let out = [];

      if (!hasFilters) {
        out = new Array(n);
        let k = 0;
        if (statusMode === "all" && deleted.size === 0 && pubDeleted.size === 0 && edits.size === 0) {
          for (let i = 0; i < n; i++) out[k++] = i;
        } else if (statusMode === "all") {
          for (let i = 0; i < n; i++) {
            if (deleted.has(i) || pubDeleted.has(i)) continue;
            out[k++] = i;
          }
        } else {
          for (let i = 0; i < n; i++) {
            if (deleted.has(i) || pubDeleted.has(i)) continue;
            const hidden = edits.size && edits.has(i)
              ? this.isHiddenStatus(i)
              : !!(hiddenStatusIds && stIds && hiddenStatusIds.has(stIds[i]));
            if (statusMode === "only" ? !hidden : hidden) continue;
            out[k++] = i;
          }
        }
        out.length = k;
      } else {
        const mask = new Uint8Array(n);
        let alive = 0;
        for (let i = 0; i < n; i++) {
          if (deleted.has(i) || pubDeleted.has(i)) continue;
          const isEdited = edits.has(i);
          const hidden = (stCol >= 0 && stIds)
            ? (isEdited ? this.isHiddenStatus(i) : !!(hiddenStatusIds && hiddenStatusIds.has(stIds[i])))
            : false;
          if (statusMode === "exclude" && hidden) continue;
          if (statusMode === "only" && !hidden) continue;
          if (isEdited) continue; // matched later via _matchesGeneric
          mask[i] = 1; alive++;
        }
        // quick equality filters (single value, ya values array = OR within column)
        for (let k = 0; k < quick.length && alive > 0; k++) {
          const f = quick[k];
          const col = this.cols[f.c];
          const ids = col.ids;
          if (f.values) {
            const allow = new Uint8Array(col.dict.length);
            let count = 0;
            const idx = this.dictIndex(f.c);
            for (let vi = 0; vi < f.values.length; vi++) {
              const v = f.values[vi];
              const id = v === "" ? 0 : idx.get(v);
              if (id !== undefined && id < allow.length && !allow[id]) { allow[id] = 1; count++; }
            }
            if (!count) {
              alive = 0;
              mask.fill(0);
              break;
            }
            for (let i = 0; i < n; i++) {
              if (mask[i] && !allow[ids[i]]) { mask[i] = 0; alive--; }
            }
          } else {
            const id = f.value === "" ? 0 : this.dictIndex(f.c).get(f.value);
            if (id === undefined) {
              alive = 0;
              mask.fill(0);
              break;
            }
            for (let i = 0; i < n; i++) {
              if (mask[i] && ids[i] !== id) { mask[i] = 0; alive--; }
            }
          }
        }
        // per-column contains filters
        for (let k = 0; k < colFilters.length && alive > 0; k++) {
          const f = colFilters[k];
          const lower = this.lowerDict(f.c);
          const dm = new Uint8Array(lower.length);
          let any = 0;
          for (let i = 1; i < lower.length; i++) if (lower[i].indexOf(f.text) !== -1) { dm[i] = 1; any++; }
          if (!any) { alive = 0; mask.fill(0); break; }
          const ids = this.cols[f.c].ids;
          for (let i = 0; i < n; i++) {
            if (mask[i] && !dm[ids[i]]) { mask[i] = 0; alive--; }
          }
        }
        // global search tokens (AND across tokens, OR across columns)
        for (let t = 0; t < tokens.length && alive > 0; t++) {
          const tok = tokens[t];
          const hit = new Uint8Array(n);
          let remaining = alive;
          for (let c = 0; c < nCols && remaining > 0; c++) {
            const dm = this._tokenColumnMask(c, tok);
            if (!dm) continue;
            const ids = this.cols[c].ids;
            for (let i = 0; i < n; i++) {
              if (mask[i] && !hit[i] && dm[ids[i]]) { hit[i] = 1; remaining--; if (remaining === 0) break; }
            }
          }
          for (let i = 0; i < n; i++) {
            if (mask[i] && !hit[i]) { mask[i] = 0; alive--; }
          }
        }
        out = new Array(alive);
        let k = 0;
        for (let i = 0; i < n; i++) if (mask[i]) out[k++] = i;
        out.length = k;
      }

      // special rows: edited base rows (only while filtering — the unfiltered base
      // scan above already includes them in their original order) + local rows
      if (hasFilters && edits.size) {
        for (const idx of edits.keys()) {
          if (deleted.has(idx) || pubDeleted.has(idx)) continue;
          const hidden = this.isHiddenStatus(idx);
          if (statusMode === "exclude" && hidden) continue;
          if (statusMode === "only" && !hidden) continue;
          if (this._matchesGeneric(idx, quick, colFilters, tokens)) out.push(idx);
        }
      }
      for (let li = 0; li < this.local.length; li++) {
        const ref = n + li;
        const hidden = this.isHiddenStatus(ref);
        if (statusMode === "exclude" && hidden) continue;
        if (statusMode === "only" && !hidden) continue;
        if (!hasFilters || this._matchesGeneric(ref, quick, colFilters, tokens)) out.push(ref);
      }

      if (sort) out = this._sortRefs(out, sort);
      return out;
    }

    _sortKeys(c) {
      const col = this.cols[c];
      if (!col._sortKeys) {
        if (col.numeric) {
          const arr = new Float64Array(col.dict.length);
          for (let i = 1; i < col.dict.length; i++) {
            const v = col.dict[i];
            if (v === "") { arr[i] = NaN; continue; }
            const num = Number(v);
            arr[i] = Number.isFinite(num) ? num : NaN;
          }
          col._sortKeys = arr;
        } else {
          col._sortKeys = this.lowerDict(c);
        }
      }
      return col._sortKeys;
    }

    _sortRefs(refs, sort) {
      const c = sort.c;
      const dir = sort.dir === "desc" ? -1 : 1;
      const col = this.cols[c];
      const nBase = this.nBase;
      const isNum = col.numeric;
      const ids = col.ids;
      const keys = this._sortKeys(c);
      const edits = this.edits;
      const local = this.local;
      const items = new Array(refs.length);
      for (let k = 0; k < refs.length; k++) {
        const ref = refs[k];
        let val;
        if (ref < nBase) {
          const ed = edits.size ? edits.get(ref) : undefined;
          if (ed && Object.prototype.hasOwnProperty.call(ed, c)) {
            const ev = ed[c];
            if (isNum) {
              const num = ev === "" ? NaN : Number(String(ev).replace(/,/g, ""));
              val = Number.isFinite(num) ? num : NaN;
            } else val = toLower(ev);
          } else {
            val = keys[ids[ref]];
          }
        } else {
          const lv = local[ref - nBase].values[c];
          if (isNum) {
            const num = lv === "" || lv == null ? NaN : Number(String(lv).replace(/,/g, ""));
            val = Number.isFinite(num) ? num : NaN;
          } else val = toLower(lv);
        }
        if (isNum) {
          items[k] = { ref, key: val, empty: Number.isNaN(val) };
        } else {
          items[k] = { ref, key: val, empty: val === "" };
        }
      }
      items.sort((a, b) => {
        if (a.empty !== b.empty) return a.empty ? 1 : -1;
        if (a.empty) return a.ref - b.ref;
        if (isNum) return (a.key - b.key) * dir;
        return (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) * dir;
      });
      const out = new Array(items.length);
      for (let k = 0; k < items.length; k++) out[k] = items[k].ref;
      return out;
    }

    /* ---------------- aggregates ---------------- */

    columnNumbers(c) {
      const col = this.cols[c];
      if (!col._numVals) {
        const arr = new Float64Array(col.dict.length);
        for (let i = 1; i < col.dict.length; i++) {
          const n = Number(String(col.dict[i]).replace(/,/g, ""));
          arr[i] = Number.isFinite(n) ? n : 0;
        }
        col._numVals = arr;
      }
      return col._numVals;
    }

    sumColumn(refs, c) {
      if (c < 0 || !refs.length) return 0;
      const col = this.cols[c];
      const nums = this.columnNumbers(c);
      const ids = col.ids;
      const nBase = this.nBase;
      const edits = this.edits;
      let sum = 0;
      for (let k = 0; k < refs.length; k++) {
        const ref = refs[k];
        if (ref < nBase) {
          if (edits.size) {
            const ed = edits.get(ref);
            if (ed && Object.prototype.hasOwnProperty.call(ed, c)) {
              const n = Number(String(ed[c]).replace(/,/g, ""));
              if (Number.isFinite(n)) sum += n;
              continue;
            }
          }
          sum += nums[ids[ref]];
        } else {
          const n = Number(String(this.local[ref - nBase].values[c]).replace(/,/g, ""));
          if (Number.isFinite(n)) sum += n;
        }
      }
      return sum;
    }

    countUnique(refs, c) {
      if (c < 0 || !refs.length) return 0;
      const col = this.cols[c];
      const ids = col.ids;
      const dict = col.dict;
      const nBase = this.nBase;
      const edits = this.edits;
      const set = new Set();
      for (let k = 0; k < refs.length; k++) {
        const ref = refs[k];
        if (ref < nBase) {
          if (edits.size) {
            const ed = edits.get(ref);
            if (ed && Object.prototype.hasOwnProperty.call(ed, c)) {
              if (ed[c]) set.add(ed[c]);
              continue;
            }
          }
          const v = dict[ids[ref]];
          if (v !== "") set.add(v);
        } else {
          const v = this.local[ref - nBase].values[c];
          if (v) set.add(v);
        }
      }
      return set.size;
    }
  }

  function monthSortKey(m) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const s = String(m || "");
    const parts = s.split("-");
    if (parts.length === 2) {
      const mi = months.indexOf(parts[0]);
      return (Number(parts[1]) || 0) * 12 + (mi < 0 ? 0 : mi);
    }
    const n = Number(s);
    if (Number.isFinite(n)) return n * 12;
    return 0;
  }

  global.HubEngine = Engine;
  global.HubEngineUtil = { normalizeText, monthSortKey };
})(window);

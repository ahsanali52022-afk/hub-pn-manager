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

  function toLower(v) {
    return v == null ? "" : String(v).toLowerCase();
  }

  class Engine {
    constructor() {
      this.meta = null;
      this.cols = [];
      this.nBase = 0;
      this.edits = new Map();    // baseRow -> { colIdx: stringValue }
      this.deleted = new Set();  // baseRow
      this.local = [];           // [{ id, values: string[] }]
      this.nextLocalId = 1;
      this.db = null;
      this._nextIndex = null;
      this._tokCache = new Map();
      this.colIndex = {};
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
      this.edits = new Map(edits.map((e) => [e.k, e.cols || {}]));
      this.deleted = new Set(deleted.map((d) => d.k));
      let maxId = 0;
      for (const r of this.local) if (r.id > maxId) maxId = r.id;
      const metaNext = metas.find((m) => m.k === "nextLocalId");
      this.nextLocalId = Math.max(metaNext ? Number(metaNext.v) || 1 : 1, maxId + 1);
      this._nextIndex = null;
    }

    async _setMeta(k, v) {
      if (!this.db) return;
      const tx = this.db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ k, v });
      await txDone(tx);
    }

    /* ---------------- basic row access ---------------- */

    nCols() { return this.cols.length; }

    rowCount() {
      return this.nBase - this.deleted.size + this.local.length;
    }

    changeSummary() {
      return { added: this.local.length, edited: this.edits.size, deleted: this.deleted.size };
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
      const set = new Set();
      for (let i = 1; i < col.dict.length; i++) {
        const v = col.dict[i];
        if (v !== "") set.add(v);
      }
      // include values from local rows / edits
      for (const lr of this.local) {
        const v = lr.values[c];
        if (v) set.add(v);
      }
      if (this.edits.size) {
        for (const ed of this.edits.values()) {
          if (Object.prototype.hasOwnProperty.call(ed, c) && ed[c]) set.add(ed[c]);
        }
      }
      const arr = Array.from(set);
      if (extraSets === "month") {
        arr.sort((a, b) => monthSortKey(b) - monthSortKey(a) || a.localeCompare(b));
      } else {
        arr.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
      }
      return arr;
    }

    /* ---------------- mutations ---------------- */

    async addRow(values) {
      const vals = new Array(this.cols.length);
      for (let c = 0; c < vals.length; c++) vals[c] = values[c] == null ? "" : String(values[c]);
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
      return this.nBase + this.local.length - 1;
    }

    async updateRow(ref, newValues) {
      const nCols = this.cols.length;
      let changed = 0;
      if (ref < this.nBase) {
        const cur = this.edits.get(ref);
        const ed = cur ? Object.assign({}, cur) : {};
        for (let c = 0; c < nCols; c++) {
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
        if (Object.keys(ed).length) this.edits.set(ref, ed); else this.edits.delete(ref);
        if (this.db) {
          const tx = this.db.transaction(STORE_EDITS, "readwrite");
          if (Object.keys(ed).length) tx.objectStore(STORE_EDITS).put({ k: ref, cols: ed });
          else tx.objectStore(STORE_EDITS).delete(ref);
          await txDone(tx);
        }
      } else {
        const lr = this.local[ref - this.nBase];
        if (!lr) return 0;
        const nv = new Array(nCols);
        for (let c = 0; c < nCols; c++) {
          nv[c] = newValues[c] == null ? "" : String(newValues[c]);
          if (nv[c] !== lr.values[c]) changed++;
        }
        lr.values = nv;
        const n0 = Number(nv[0]);
        if (Number.isFinite(n0) && this._nextIndex != null && n0 >= this._nextIndex) this._nextIndex = n0 + 1;
        if (this.db) {
          const tx = this.db.transaction(STORE_ROWS, "readwrite");
          tx.objectStore(STORE_ROWS).put({ id: lr.id, values: nv });
          await txDone(tx);
        }
      }
      return changed;
    }

    async deleteRow(ref) {
      if (ref < this.nBase) {
        this.deleted.add(ref);
        const hadEdit = this.edits.delete(ref);
        if (this.db) {
          const tx = this.db.transaction([STORE_DELETED, STORE_EDITS], "readwrite");
          tx.objectStore(STORE_DELETED).put({ k: ref });
          if (hadEdit) tx.objectStore(STORE_EDITS).delete(ref);
          await txDone(tx);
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
      return true;
    }

    async resetLocal() {
      this.edits.clear();
      this.deleted.clear();
      this.local = [];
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
      const nCols = this.cols.length;
      const nRows = rowValuesList.length;
      const nextIdx = this.nextIndex();
      let idxCounter = nextIdx;
      const prep = new Array(nRows);
      for (let i = 0; i < nRows; i++) {
        const src = rowValuesList[i] || [];
        const vals = new Array(nCols);
        for (let c = 0; c < nCols; c++) vals[c] = src[c] == null ? "" : String(src[c]);
        if (autoIndex && vals[0] === "") vals[0] = String(idxCounter++);
        const n0 = Number(vals[0]);
        if (Number.isFinite(n0) && n0 >= idxCounter) idxCounter = n0 + 1;
        prep[i] = vals;
      }
      this._nextIndex = idxCounter;
      await this._appendPrepared(prep, opts.onProgress);
      return { added: nRows, updated: 0, skipped: 0 };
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
        if (this.deleted.has(i)) continue;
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
      const newRows = [];
      let added = 0, updated = 0, skipped = 0, unchanged = 0;
      let idxCounter = this.nextIndex();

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
            let didChange = false;
            for (let c = 0; c < nCols; c++) {
              const nv = incoming[c];
              if (keepEmpty && nv === "") continue;
              const had = Object.prototype.hasOwnProperty.call(ed, c);
              const curVal = had ? ed[c] : this.cols[c].dict[this.cols[c].ids[ref]];
              if (curVal === nv) continue;
              const baseVal = this.cols[c].dict[this.cols[c].ids[ref]];
              if (nv === baseVal) delete ed[c]; else ed[c] = nv;
              didChange = true;
            }
            if (didChange) { touchedEdits.set(ref, ed); updated++; }
            else if (!touchedEdits.has(ref)) unchanged++;
          } else {
            const lr = this.local[ref - this.nBase];
            let didChange = false;
            for (let c = 0; c < nCols; c++) {
              const nv = incoming[c];
              if (keepEmpty && nv === "") continue;
              if (lr.values[c] !== nv) { lr.values[c] = nv; didChange = true; }
            }
            if (didChange) { dirtyLocal.add(ref); updated++; }
            else unchanged++;
          }
        } else {
          if (onlyExisting) { skipped++; continue; }
          const vals = incoming.slice();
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
        if (this.getValue(ref, quick[k].c) !== quick[k].value) return false;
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
     *   quick: [{c, value}],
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
      const quick = (opts.quick || []).filter((f) => f && f.value !== "" && f.value != null && f.c >= 0);
      const colFilters = (opts.cols || [])
        .map((f) => ({ c: f.c, text: (f.text || "").trim().toLowerCase() }))
        .filter((f) => f.c >= 0 && f.text !== "");
      const sort = opts.sort && opts.sort.c >= 0 ? opts.sort : null;

      const edits = this.edits;
      const deleted = this.deleted;
      const hasFilters = quick.length > 0 || colFilters.length > 0 || tokens.length > 0;
      let out = [];

      if (!hasFilters) {
        out = new Array(Math.max(0, n - deleted.size));
        let k = 0;
        if (deleted.size === 0) {
          for (let i = 0; i < n; i++) out[k++] = i;
        } else {
          for (let i = 0; i < n; i++) {
            if (!deleted.has(i)) out[k++] = i;
          }
        }
        out.length = k;
      } else {
        const mask = new Uint8Array(n);
        let alive = 0;
        for (let i = 0; i < n; i++) {
          if (!deleted.has(i) && !edits.has(i)) { mask[i] = 1; alive++; }
        }
        // quick equality filters
        for (let k = 0; k < quick.length && alive > 0; k++) {
          const f = quick[k];
          const col = this.cols[f.c];
          const id = this.dictIndex(f.c).get(f.value);
          if (id === undefined) {
            alive = 0;
            break;
          }
          const ids = col.ids;
          for (let i = 0; i < n; i++) {
            if (mask[i] && ids[i] !== id) { mask[i] = 0; alive--; }
          }
        }
        // per-column contains filters
        for (let k = 0; k < colFilters.length && alive > 0; k++) {
          const f = colFilters[k];
          const lower = this.lowerDict(f.c);
          const dm = new Uint8Array(lower.length);
          let any = 0;
          for (let i = 1; i < lower.length; i++) if (lower[i].indexOf(f.text) !== -1) { dm[i] = 1; any++; }
          if (!any) { alive = 0; break; }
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
          if (deleted.has(idx)) continue;
          if (this._matchesGeneric(idx, quick, colFilters, tokens)) out.push(idx);
        }
      }
      for (let li = 0; li < this.local.length; li++) {
        const ref = n + li;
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

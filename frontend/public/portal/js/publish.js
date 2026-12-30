/* Hub PN Manager — Laravel backend sync for the shared published overlay.
 *
 * Personal working copies live on the Laravel backend per signed-in member
 * (GET/PUT /hub-pn/state). "Publish" merges the member's working copy into the
 * shared published overlay (POST /hub-pn/publish) so every signed-in member
 * sees it. The overlay is loaded read-only at boot by js/app.js.
 *
 * Exposes window.HubPublish:
 *   fetchPublished()                 load shared overlay from the backend
 *   fetchState() / saveState(patch)  personal working copy (server)
 *   syncPersonalState(engine)        reconcile browser cache with the server at boot
 *   normalizePatch(raw) / isEmptyPatch(patch)
 *   publish({commitMessage, engine, onProgress})
 *   waitForPublished(publishedAt, opts)
 */
(function (global) {
  "use strict";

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
      throw err;
    }
    return json;
  }

  /* ---------------- patch normalize ---------------- */

  function normalizePatch(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const editsIn = raw.edits && typeof raw.edits === "object" && !Array.isArray(raw.edits) ? raw.edits : {};
    const edits = {};
    for (const key of Object.keys(editsIn)) {
      if (!/^\d+$/.test(key)) continue;
      const ch = editsIn[key];
      if (!ch || typeof ch !== "object" || Array.isArray(ch)) continue;
      const out = {};
      let any = false;
      for (const ck of Object.keys(ch)) {
        if (!/^\d+$/.test(ck)) continue;
        out[ck] = ch[ck] == null ? "" : String(ch[ck]);
        any = true;
      }
      if (any) edits[key] = out;
    }
    const addedIn = Array.isArray(raw.added) ? raw.added : [];
    const added = [];
    for (let i = 0; i < addedIn.length; i++) {
      const row = addedIn[i];
      if (!Array.isArray(row)) continue;
      const vals = new Array(row.length);
      for (let c = 0; c < row.length; c++) vals[c] = row[c] == null ? "" : String(row[c]);
      added.push(vals);
    }
    const delSet = new Set();
    if (Array.isArray(raw.deleted)) {
      for (const v of raw.deleted) {
        const n = Number(v);
        if (Number.isInteger(n) && n >= 0) delSet.add(n);
      }
    }
    for (const key of Object.keys(edits)) {
      if (delSet.has(Number(key))) delete edits[key];
    }
    const deleted = Array.from(delSet).sort((a, b) => a - b);
    return {
      version: Number(raw.version) || 1,
      publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : "",
      baseRows: Number(raw.baseRows) || 0,
      added,
      edits,
      deleted,
    };
  }

  function isEmptyPatch(patch) {
    if (!patch) return true;
    return !patch.publishedAt &&
      !(patch.added && patch.added.length) &&
      !(patch.deleted && patch.deleted.length) &&
      !Object.keys(patch.edits || {}).length;
  }

  function patchHasChanges(patch) {
    if (!patch) return false;
    return !!(
      (patch.added && patch.added.length) ||
      (patch.deleted && patch.deleted.length) ||
      Object.keys(patch.edits || {}).length
    );
  }

  /* ---------------- published overlay / personal state ---------------- */

  async function fetchPublished() {
    try {
      const data = await apiFetch("/hub-pn/published");
      const patch = normalizePatch(data);
      return patch && !isEmptyPatch(patch) ? patch : null;
    } catch (err) {
      console.warn("Published overlay load failed", err);
      return null;
    }
  }

  async function fetchState() {
    const data = await apiFetch("/hub-pn/state");
    return data && data.state ? data.state : null;
  }

  async function saveState(patch) {
    return apiFetch("/hub-pn/state", { method: "PUT", body: patch });
  }

  /**
   * Reconcile the browser's IndexedDB cache with the signed-in member's
   * server working copy. The server is authoritative; a dirty local cache
   * (last save failed / offline edits) is pushed instead.
   */
  async function syncPersonalState(engine) {
    const localPatch = normalizePatch(engine.collectLocalPatch()) || normalizePatch({});
    const localHas = patchHasChanges(localPatch);
    let dirty = false;
    try {
      if (typeof engine.getMeta === "function") dirty = !!(await engine.getMeta("hubpn_dirty"));
    } catch (e) { dirty = false; }

    let remote = null;
    try {
      remote = await fetchState();
    } catch (err) {
      console.warn("Server working copy load failed, using browser cache", err);
      return { source: "browser" };
    }

    const remotePatch = remote && remote.patch ? normalizePatch(remote.patch) : null;
    const remoteHas = patchHasChanges(remotePatch);

    if (dirty && localHas) {
      await saveState(localPatch);
      if (typeof engine.setMeta === "function") await engine.setMeta("hubpn_dirty", 0);
      return { source: "pushed" };
    }

    if (remoteHas) {
      await engine.applyPersonalPatch(remotePatch);
      return { source: "server" };
    }

    if (localHas) {
      await saveState(localPatch);
      return { source: "pushed" };
    }

    return { source: "none" };
  }

  /* ---------------- publish ---------------- */

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  async function publish(opts) {
    const o = opts || {};
    const engine = o.engine;
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : function () {};
    if (!engine) throw new Error("Engine load nahi hua.");
    const cs = engine.changeSummary();
    if (!cs.added && !cs.edited && !cs.deleted) {
      throw new Error("Publish karne ke liye koi local change nahi hai.");
    }
    const defaultMsg = "Publish local changes (+" + cs.added + " added, " + cs.edited + " edited, " + cs.deleted + " deleted)";
    const commitMessage = String(o.commitMessage || "").trim() || defaultMsg;

    onProgress("Working copy server par save ho rahi hai…", 15);
    await saveState(engine.collectLocalPatch());
    if (typeof engine.setMeta === "function") await engine.setMeta("hubpn_dirty", 0);

    onProgress("Shared sheet me merge + publish ho raha hai…", 55);
    const result = await apiFetch("/hub-pn/publish", {
      method: "POST",
      body: { message: commitMessage },
    });
    onProgress("Publish ho gaya ✓", 80);

    return {
      publishedAt: result.published_at || (result.patch && result.patch.publishedAt) || "",
      // Publish responses no longer include the whole merged overlay (it can be
      // tens of MB); the portal reloads GET /hub-pn/published after publishing.
      merged: result.patch ? normalizePatch(result.patch) : null,
      counts: result.counts || { added: cs.added, edited: cs.edited, deleted: cs.deleted },
    };
  }

  /** Confirm the freshly published timestamp is being served by the backend. */
  async function waitForPublished(publishedAt, opts) {
    const o = opts || {};
    const timeoutMs = Number(o.timeoutMs) || 10000;
    const intervalMs = Number(o.intervalMs) || 800;
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : function () {};
    if (!publishedAt) return false;
    const deadline = Date.now() + timeoutMs;
    let waited = 0;
    while (Date.now() < deadline) {
      // /hub-pn/meta carries published_at without the (possibly very large)
      // overlay rows, so confirming a publish does not re-download them.
      try {
        const meta = await apiFetch("/hub-pn/meta");
        const liveAt = meta && meta.data ? meta.data.published_at : "";
        if (liveAt && liveAt === publishedAt) return true;
      } catch (err) {
        console.warn("Published timestamp check failed", err);
      }
      await sleep(intervalMs);
      waited += intervalMs;
      const pct = Math.min(96, 80 + Math.round((waited / timeoutMs) * 16));
      onProgress("Live sheet update confirm ho raha hai… (" + Math.round(waited / 1000) + "s)", pct);
    }
    return false;
  }

  global.HubPublish = {
    apiFetch, apiBase,
    normalizePatch, isEmptyPatch,
    fetchPublished, fetchState, saveState, syncPersonalState,
    publish, waitForPublished,
  };
})(window);

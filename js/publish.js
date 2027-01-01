/* Hub PN Manager — Publish local changes to the shared published overlay.
 *
 * Personal changes stay in the browser's IndexedDB. "Publish" merges them into
 * the shared published overlay in the GitHub repo so every visitor sees them.
 * The overlay is stored as a small manifest + gzip-compressed binary chunks
 * under data/published-v2/ (uploaded through the GitHub Git Data API), because
 * GitHub's Contents API rejects single files/requests above a modest size.
 * The legacy data/published.json file stays untouched and is still read as a
 * fallback when no chunked manifest exists yet.
 *
 * Exposes window.HubPublish:
 *   fetchPublished()                 load shared overlay (raw / relative fallback)
 *   tryFetchPublished(kind)          "raw" or "relative" single attempt
 *   normalizePatch(raw)              validate + shape patch
 *   isEmptyPatch(patch)              true for placeholder / empty files
 *   mergePatches(remote, local)      merge remote overlay with local changes
 *   publish({token, commitMessage, engine, onProgress})
 *   waitForPublished(publishedAt, opts)
 *   getToken() / saveToken(v) / clearToken()
 */
(function (global) {
  "use strict";

  const REPO = "ahsanali52022-afk/hub-pn-manager";
  const BRANCH = "main";
  const FILE_PATH = "data/published.json"; // legacy single-file overlay (fallback)
  const MANIFEST_PATH = "data/published-v2/manifest.json";
  const PARTS_DIR = "data/published-v2";
  const MANIFEST_FORMAT = "hubpn-published-chunks";
  const MANIFEST_VERSION = 2;
  const CHUNK_BYTES = 2 * 1024 * 1024;
  const TOKEN_KEY = "hubpn_publish_token";
  const RAW_BASE = "https://raw.githubusercontent.com/" + REPO + "/" + BRANCH;
  const RAW_URL = RAW_BASE + "/" + FILE_PATH;
  const RAW_MANIFEST_URL = RAW_BASE + "/" + MANIFEST_PATH;
  const API_BASE = "https://api.github.com/repos/" + REPO;
  const API_URL = API_BASE + "/contents/" + FILE_PATH;
  const GIT_API_BASE = API_BASE + "/git";

  /* ---------------- token storage ---------------- */

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }
  function saveToken(value) {
    try {
      const v = String(value == null ? "" : value).trim();
      if (v) localStorage.setItem(TOKEN_KEY, v);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }
  function clearToken() { saveToken(""); }

  /* ---------------- UTF-8 / binary base64 ---------------- */

  function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function utf8ToBase64(str) {
    return bytesToBase64(new TextEncoder().encode(String(str)));
  }

  function base64ToUtf8(b64) {
    return new TextDecoder("utf-8").decode(base64ToBytes(b64));
  }

  async function gzipBytes(bytes) {
    if (typeof CompressionStream === "undefined" || typeof Response === "undefined") return null;
    try {
      const cs = new CompressionStream("gzip");
      const writer = cs.writable.getWriter();
      await writer.write(bytes);
      await writer.close();
      const out = await new Response(cs.readable).arrayBuffer();
      return new Uint8Array(out);
    } catch (e) {
      return null;
    }
  }

  async function gunzipBytes(bytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Is browser me gzip decompression support nahi hai — Chrome/Edge/Firefox ka naya version use karein.");
    }
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  }

  /* ---------------- patch normalize / merge ---------------- */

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
    const addedEditsIn = raw.addedEdits && typeof raw.addedEdits === "object" && !Array.isArray(raw.addedEdits)
      ? raw.addedEdits : {};
    const addedEdits = {};
    for (const key of Object.keys(addedEditsIn)) {
      if (!/^\d+$/.test(key)) continue;
      const ch = addedEditsIn[key];
      if (!ch || typeof ch !== "object" || Array.isArray(ch)) continue;
      const out = {};
      let any = false;
      for (const ck of Object.keys(ch)) {
        if (!/^\d+$/.test(ck)) continue;
        out[ck] = ch[ck] == null ? "" : String(ch[ck]);
        any = true;
      }
      if (any) addedEdits[key] = out;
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
      addedEdits,
      edits,
      deleted,
    };
  }

  function isEmptyPatch(patch) {
    if (!patch) return true;
    return !patch.publishedAt &&
      !(patch.added && patch.added.length) &&
      !Object.keys(patch.addedEdits || {}).length &&
      !(patch.deleted && patch.deleted.length) &&
      !Object.keys(patch.edits || {}).length;
  }

  function cloneEdits(edits) {
    const out = {};
    for (const key of Object.keys(edits || {})) {
      out[key] = Object.assign({}, edits[key]);
    }
    return out;
  }

  /**
   * Merge the current remote overlay with this browser's personal changes:
   * - local cell edits override remote cells
   * - deleted base refs are unioned + sorted
   * - remote added rows come first, then local added rows
   * - added-row edits (addedEdits, keyed by added index) merge cell-by-cell
   * - edits for deleted refs are pruned
   */
  function mergePatches(remoteRaw, localRaw) {
    const local = normalizePatch(localRaw) || normalizePatch({}) || {
      version: 1, publishedAt: "", baseRows: 0, added: [], addedEdits: {}, edits: {}, deleted: [],
    };
    const remote = normalizePatch(remoteRaw);
    if (remote && remote.baseRows && local.baseRows && remote.baseRows !== local.baseRows && !isEmptyPatch(remote)) {
      throw new Error(
        "Published file ka baseRows (" + remote.baseRows + ") is dataset (" + local.baseRows + ") se match nahi karta. " +
        "Purani/ghalat published.json ko check karein."
      );
    }
    const added = [];
    const addedEdits = {};
    const edits = {};
    const delSet = new Set();
    if (remote) {
      for (const row of remote.added) added.push(row.slice());
      const rae = cloneEdits(remote.addedEdits);
      for (const key of Object.keys(rae)) addedEdits[key] = rae[key];
      const re = cloneEdits(remote.edits);
      for (const key of Object.keys(re)) edits[key] = re[key];
      for (const ref of remote.deleted) delSet.add(ref);
    }
    const le = cloneEdits(local.edits);
    for (const key of Object.keys(le)) {
      edits[key] = Object.assign(edits[key] || {}, le[key]);
    }
    const lae = cloneEdits(local.addedEdits);
    for (const key of Object.keys(lae)) {
      addedEdits[key] = Object.assign(addedEdits[key] || {}, lae[key]);
    }
    for (const ref of local.deleted) delSet.add(ref);
    for (const row of local.added) added.push(row.slice());
    for (const key of Object.keys(addedEdits)) {
      if (!/^\d+$/.test(key) || Number(key) >= added.length || !Object.keys(addedEdits[key]).length) {
        delete addedEdits[key];
      }
    }
    for (const ref of delSet) delete edits[String(ref)];
    const deleted = Array.from(delSet).sort((a, b) => a - b);
    return {
      version: 1,
      publishedAt: new Date().toISOString(),
      baseRows: local.baseRows || (remote ? remote.baseRows : 0),
      added,
      addedEdits,
      edits,
      deleted,
    };
  }

  /* ---------------- chunked overlay format ---------------- */

  function isValidManifest(m) {
    if (!m || typeof m !== "object" || Array.isArray(m)) return false;
    if (Number(m.version) !== MANIFEST_VERSION || m.format !== MANIFEST_FORMAT) return false;
    if (m.encoding !== "gzip" && m.encoding !== "identity") return false;
    if (!Array.isArray(m.parts) || !m.parts.length) return false;
    for (let i = 0; i < m.parts.length; i++) {
      const p = m.parts[i];
      if (!p || typeof p.path !== "string") return false;
      if (!/^data\/published-v2\/part-\d+\.bin$/.test(p.path)) return false;
    }
    return true;
  }

  function partPaths(manifest) {
    const out = new Set();
    if (manifest && Array.isArray(manifest.parts)) {
      for (const p of manifest.parts) if (p && typeof p.path === "string") out.add(p.path);
    }
    return out;
  }

  function concatBytes(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], off);
      off += parts[i].length;
    }
    return out;
  }

  async function decodeChunkedPatch(encoding, buffers) {
    let bytes = concatBytes(buffers);
    if (encoding === "gzip") bytes = await gunzipBytes(bytes);
    const text = new TextDecoder("utf-8").decode(bytes);
    return normalizePatch(JSON.parse(text));
  }

  /* Compact patch serialization: trim trailing empty cells from added rows
   * (engine treats missing cells as empty strings, so this is lossless). */
  function serializePatch(patch) {
    const added = [];
    const srcAdded = Array.isArray(patch.added) ? patch.added : [];
    for (let i = 0; i < srcAdded.length; i++) {
      const row = Array.isArray(srcAdded[i]) ? srcAdded[i] : [];
      let last = row.length - 1;
      while (last >= 0 && String(row[last] == null ? "" : row[last]) === "") last--;
      added.push(last < 0 ? [] : row.slice(0, last + 1));
    }
    return JSON.stringify({
      version: 1,
      publishedAt: patch.publishedAt || "",
      baseRows: Number(patch.baseRows) || 0,
      added,
      addedEdits: patch.addedEdits || {},
      edits: patch.edits || {},
      deleted: patch.deleted || [],
    });
  }

  /* ---------------- fetching overlay ---------------- */

  async function fetchPatchFrom(url) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return null;
      const text = await res.text();
      if (!text || !text.trim()) return null;
      const data = JSON.parse(text);
      return normalizePatch(data);
    } catch (err) {
      return null;
    }
  }

  function manifestUrlFor(kind, t) {
    return (kind === "raw" ? RAW_MANIFEST_URL : MANIFEST_PATH) + "?t=" + t;
  }

  function partUrlFor(kind, path, t) {
    return (kind === "raw" ? RAW_BASE + "/" + path : path) + "?t=" + t;
  }

  async function fetchManifest(kind, t) {
    try {
      const res = await fetch(manifestUrlFor(kind, t || Date.now()), { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      return isValidManifest(data) ? data : null;
    } catch (err) {
      return null;
    }
  }

  async function fetchBytesWithRetry(url) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        return new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        lastErr = err;
        if (attempt < 2) await sleep(350 * (attempt + 1));
      }
    }
    throw lastErr || new Error("fetch failed");
  }

  async function fetchChunkedPatchFrom(kind, t) {
    const manifest = await fetchManifest(kind, t);
    if (!manifest) return null;
    try {
      const buffers = await Promise.all(manifest.parts.map((p) => fetchBytesWithRetry(partUrlFor(kind, p.path, t))));
      return await decodeChunkedPatch(manifest.encoding, buffers);
    } catch (err) {
      return null;
    }
  }

  function tryFetchPublished(kind) {
    const t = Date.now();
    return (async () => {
      const chunked = await fetchChunkedPatchFrom(kind, t);
      if (chunked) return chunked;
      if (kind === "raw") return fetchPatchFrom(RAW_URL + "?t=" + t);
      return fetchPatchFrom(FILE_PATH + "?t=" + t);
    })();
  }

  async function fetchPublished() {
    let host = "";
    let proto = "";
    try { host = location.hostname; proto = location.protocol; } catch (e) { /* ignore */ }
    const isLocal = !host || host === "localhost" || host === "127.0.0.1" || proto === "file:";
    const order = isLocal ? ["relative", "raw"] : ["raw", "relative"];
    for (const kind of order) {
      const p = await tryFetchPublished(kind);
      if (!p) continue;
      if (!isEmptyPatch(p)) return p;
      // Placeholder file: raw is authoritative for live site (no overlay);
      // on local dev, relative placeholder may be a fixture, so try raw once.
      if (kind === "raw") return null;
    }
    return null;
  }

  /* ---------------- GitHub publish (Git Data API, chunked) ---------------- */

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function githubHeaders(token, withBody) {
    const h = {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (withBody) h["Content-Type"] = "application/json";
    return h;
  }

  function apiErrorMessage(json, status) {
    if (json && typeof json.message === "string" && json.message) return json.message;
    return "HTTP " + status;
  }

  function explainGitHubError(status, msg) {
    if (status === 401) {
      return "GitHub token invalid ya expired hai (401). Naya fine-grained PAT banayein.";
    }
    if (status === 403) {
      return "GitHub ne permission deny ki (403). Token me repo '" + REPO + "' ke liye Contents: Read and write permission honi chahiye. " +
        (msg ? "(" + msg + ")" : "");
    }
    if (status === 404) {
      return "Repo ya file nahi mili (404). Token ko repo '" + REPO + "' ka access diya hai? " +
        (msg ? "(" + msg + ")" : "");
    }
    return "GitHub error (" + status + "): " + msg;
  }

  /* Fetch with short retries for flaky connections / proxies. Network failures
   * are tagged HubNetworkError so callers can report a friendly message. */
  async function requestGitHub(url, init, label, onProgress, pct) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await fetch(url, init);
      } catch (err) {
        lastErr = err;
        if (attempt < 2) {
          if (onProgress) onProgress((label || "GitHub request") + " — network retry " + (attempt + 1) + "/2…", pct);
          await sleep(450 * (attempt + 1));
        }
      }
    }
    const e = new Error(label + " network fail: " + (lastErr && lastErr.message ? lastErr.message : String(lastErr)));
    e.name = "HubNetworkError";
    e.cause = lastErr;
    throw e;
  }

  async function readJsonResponse(res) {
    try { return await res.json(); } catch (e) { return null; }
  }

  async function readHeadSha(token, onProgress) {
    const res = await requestGitHub(GIT_API_BASE + "/ref/heads/" + encodeURIComponent(BRANCH), {
      method: "GET",
      headers: githubHeaders(token, false),
      cache: "no-store",
    }, "branch read", onProgress, 8);
    const json = await readJsonResponse(res);
    if (!res.ok) throw new Error(explainGitHubError(res.status, apiErrorMessage(json, res.status)));
    const sha = json && json.object && json.object.sha;
    if (!sha) throw new Error("GitHub branch head sha nahi mila.");
    return sha;
  }

  async function readManifestAt(token, sha, onProgress) {
    const url = API_BASE + "/contents/" + MANIFEST_PATH + "?ref=" + encodeURIComponent(sha) + "&t=" + Date.now();
    const res = await requestGitHub(url, {
      method: "GET",
      headers: githubHeaders(token, false),
      cache: "no-store",
    }, "published manifest check", onProgress, 12);
    if (res.status === 404) return null;
    const json = await readJsonResponse(res);
    if (!res.ok) throw new Error(explainGitHubError(res.status, apiErrorMessage(json, res.status)));
    let text = "";
    if (json && typeof json.content === "string" && json.content && json.encoding === "base64") {
      text = base64ToUtf8(json.content);
    } else if (json && json.size > 0) {
      const rawRes = await requestGitHub(
        RAW_BASE + "/" + MANIFEST_PATH + "?t=" + Date.now(),
        { cache: "no-store" },
        "published manifest read", onProgress, 14
      );
      if (rawRes.ok) text = await rawRes.text();
    }
    if (!text || !text.trim()) return null;
    let manifest = null;
    try { manifest = JSON.parse(text); } catch (e) { manifest = null; }
    if (!isValidManifest(manifest)) {
      throw new Error("Published manifest (data/published-v2/manifest.json) ka format match nahi karta.");
    }
    return manifest;
  }

  async function readRawFileBytesAt(token, sha, path, label, onProgress, pct) {
    const url = API_BASE + "/contents/" + path + "?ref=" + encodeURIComponent(sha) + "&t=" + Date.now();
    const res = await requestGitHub(url, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      cache: "no-store",
    }, label, onProgress, pct);
    if (!res.ok) {
      const json = await readJsonResponse(res);
      throw new Error(explainGitHubError(res.status, apiErrorMessage(json, res.status)));
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async function readRemotePatch(token, onProgress) {
    try {
      if (onProgress) onProgress("GitHub se current published data check ho raha hai…", 8);
      const sha = await readHeadSha(token, onProgress);
      const manifest = await readManifestAt(token, sha, onProgress);
      if (manifest) {
        if (onProgress) onProgress("Published chunks (" + manifest.parts.length + ") read ho rahe hain…", 18);
        const buffers = [];
        for (let i = 0; i < manifest.parts.length; i++) {
          const p = manifest.parts[i];
          const pct = 18 + Math.round((i / Math.max(1, manifest.parts.length)) * 18);
          if (onProgress) onProgress("Published chunk " + (i + 1) + "/" + manifest.parts.length + " read ho raha hai…", pct);
          buffers.push(await readRawFileBytesAt(token, sha, p.path, "chunk read", onProgress, pct));
        }
        let remote = null;
        try {
          remote = await decodeChunkedPatch(manifest.encoding, buffers);
        } catch (err) {
          throw new Error("Published chunks read ho gaye lekin data decode nahi hua: " + (err && err.message ? err.message : String(err)));
        }
        return { sha, remote, manifest };
      }
      // No chunked manifest yet: fall back to legacy data/published.json.
      if (onProgress) onProgress("Legacy data/published.json read ho raha hai…", 20);
      const legacyUrl = API_BASE + "/contents/" + FILE_PATH + "?ref=" + encodeURIComponent(sha) + "&t=" + Date.now();
      const res = await requestGitHub(legacyUrl, {
        method: "GET",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github.raw+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        cache: "no-store",
      }, "published.json read", onProgress, 24);
      if (res.status === 404) return { sha, remote: null, manifest: null };
      if (!res.ok) {
        const json = await readJsonResponse(res);
        throw new Error(explainGitHubError(res.status, apiErrorMessage(json, res.status)));
      }
      const text = new TextDecoder("utf-8").decode(new Uint8Array(await res.arrayBuffer()));
      let remote = null;
      if (text && text.trim()) {
        try { remote = normalizePatch(JSON.parse(text)); } catch (e) { remote = null; }
      }
      return { sha, remote, manifest: null };
    } catch (err) {
      if (err && err.name === "HubNetworkError") {
        throw new Error("Network error — GitHub tak nahi pohanch saka (published data check). Internet / proxy / adblock check karein ya doosra browser/network try karein. (" + err.message + ")");
      }
      throw err;
    }
  }

  async function postBlob(token, bytes, label, onProgress, pct) {
    const res = await requestGitHub(GIT_API_BASE + "/blobs", {
      method: "POST",
      headers: githubHeaders(token, true),
      body: JSON.stringify({ content: bytesToBase64(bytes), encoding: "base64" }),
      cache: "no-store",
    }, label, onProgress, pct);
    const json = await readJsonResponse(res);
    if (!res.ok) throw new Error(explainGitHubError(res.status, apiErrorMessage(json, res.status)));
    const sha = json && json.sha;
    if (!sha) throw new Error("GitHub blob sha nahi mila.");
    return sha;
  }

  async function putPublishedChunked(token, headSha, prevManifest, merged, commitMessage, onProgress) {
    const jsonText = serializePatch(merged);
    const rawBytes = new TextEncoder().encode(jsonText);

    if (onProgress) onProgress("Published data compress ho raha hai…", 42);
    let payloadBytes = rawBytes;
    let encoding = "identity";
    const gz = await gzipBytes(rawBytes);
    if (gz && gz.length < rawBytes.length) {
      payloadBytes = gz;
      encoding = "gzip";
    }

    const parts = [];
    for (let off = 0, idx = 0; off < payloadBytes.length; off += CHUNK_BYTES, idx++) {
      const end = Math.min(off + CHUNK_BYTES, payloadBytes.length);
      parts.push({
        path: PARTS_DIR + "/part-" + String(idx).padStart(2, "0") + ".bin",
        bytes: payloadBytes.subarray(off, end),
        size: end - off,
      });
    }
    if (!parts.length) {
      parts.push({ path: PARTS_DIR + "/part-00.bin", bytes: new Uint8Array(0), size: 0 });
    }

    const partShas = [];
    for (let i = 0; i < parts.length; i++) {
      const pct = 44 + Math.round((i / parts.length) * 14);
      if (onProgress) onProgress("Chunk " + (i + 1) + "/" + parts.length + " GitHub par upload ho raha hai…", pct);
      const sha = await postBlob(token, parts[i].bytes, "chunk upload", onProgress, pct);
      partShas.push(sha);
    }

    const manifest = {
      version: MANIFEST_VERSION,
      format: MANIFEST_FORMAT,
      publishedAt: merged.publishedAt || "",
      baseRows: Number(merged.baseRows) || 0,
      encoding,
      chunkSize: CHUNK_BYTES,
      rawBytes: rawBytes.length,
      totalBytes: payloadBytes.length,
      parts: parts.map((p) => ({ path: p.path, size: p.size })),
    };
    if (onProgress) onProgress("Manifest upload ho raha hai…", 59);
    const manifestSha = await postBlob(
      token,
      new TextEncoder().encode(JSON.stringify(manifest)),
      "manifest upload",
      onProgress,
      59
    );

    if (onProgress) onProgress("GitHub commit tree ban raha hai…", 62);
    const commitRes = await requestGitHub(GIT_API_BASE + "/commits/" + headSha, {
      method: "GET",
      headers: githubHeaders(token, false),
      cache: "no-store",
    }, "base commit read", onProgress, 62);
    const commitJson = await readJsonResponse(commitRes);
    if (!commitRes.ok) throw new Error(explainGitHubError(commitRes.status, apiErrorMessage(commitJson, commitRes.status)));
    const baseTree = commitJson && commitJson.tree && commitJson.tree.sha;
    if (!baseTree) throw new Error("GitHub base tree sha nahi mila.");

    const treeEntries = parts.map((p, i) => ({
      path: p.path,
      mode: "100644",
      type: "blob",
      sha: partShas[i],
    }));
    treeEntries.push({ path: MANIFEST_PATH, mode: "100644", type: "blob", sha: manifestSha });
    const currentPaths = new Set(parts.map((p) => p.path));
    for (const oldPath of partPaths(prevManifest)) {
      if (!currentPaths.has(oldPath)) {
        treeEntries.push({ path: oldPath, mode: "100644", type: "blob", sha: null });
      }
    }

    const treeRes = await requestGitHub(GIT_API_BASE + "/trees", {
      method: "POST",
      headers: githubHeaders(token, true),
      body: JSON.stringify({ base_tree: baseTree, tree: treeEntries }),
      cache: "no-store",
    }, "tree create", onProgress, 64);
    const treeJson = await readJsonResponse(treeRes);
    if (!treeRes.ok) throw new Error(explainGitHubError(treeRes.status, apiErrorMessage(treeJson, treeRes.status)));
    const treeSha = treeJson && treeJson.sha;
    if (!treeSha) throw new Error("GitHub tree sha nahi mila.");

    if (onProgress) onProgress("GitHub commit ban raha hai…", 66);
    const newCommitRes = await requestGitHub(GIT_API_BASE + "/commits", {
      method: "POST",
      headers: githubHeaders(token, true),
      body: JSON.stringify({ message: commitMessage, tree: treeSha, parents: [headSha] }),
      cache: "no-store",
    }, "commit create", onProgress, 66);
    const newCommitJson = await readJsonResponse(newCommitRes);
    if (!newCommitRes.ok) throw new Error(explainGitHubError(newCommitRes.status, apiErrorMessage(newCommitJson, newCommitRes.status)));
    const newSha = newCommitJson && newCommitJson.sha;
    if (!newSha) throw new Error("GitHub commit sha nahi mila.");

    if (onProgress) onProgress("Branch update ho rahi hai…", 69);
    const patchRes = await requestGitHub(GIT_API_BASE + "/refs/heads/" + encodeURIComponent(BRANCH), {
      method: "PATCH",
      headers: githubHeaders(token, true),
      body: JSON.stringify({ sha: newSha, force: false }),
      cache: "no-store",
    }, "branch update", onProgress, 69);
    const patchJson = await readJsonResponse(patchRes);
    return {
      res: patchRes,
      json: patchRes.ok ? { commit: { sha: newSha }, ref: patchJson } : patchJson,
    };
  }

  async function publish(opts) {
    const o = opts || {};
    const token = String(o.token || "").trim();
    const engine = o.engine;
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : function () {};
    if (!token) throw new Error("GitHub token zaroori hai. Fine-grained PAT enter karein.");
    if (!engine) throw new Error("Engine load nahi hua.");
    const cs = engine.changeSummary();
    if (!cs.added && !cs.edited && !cs.deleted) {
      throw new Error("Publish karne ke liye koi local change nahi hai.");
    }
    const localPatch = engine.collectLocalPatch();
    const editedRows = Object.keys(localPatch.edits).length + Object.keys(localPatch.addedEdits || {}).length;
    const defaultMsg = "Publish local changes (+" + cs.added + " added, " + cs.edited + " edited, " + cs.deleted + " deleted)";
    const commitMessage = String(o.commitMessage || "").trim() || defaultMsg;

    for (let attempt = 0; attempt < 2; attempt++) {
      onProgress(attempt === 0 ? "Published file check ho rahi hai…" : "Conflict — latest file ke sath dobara merge ho raha hai…", attempt === 0 ? 5 : 30);
      const { sha, remote, manifest } = await readRemotePatch(token, onProgress);
      onProgress("Local changes merge ho rahe hain…", 40);
      const merged = mergePatches(remote, localPatch);
      let put;
      try {
        put = await putPublishedChunked(token, sha, manifest, merged, commitMessage, onProgress);
      } catch (err) {
        if (err && err.name === "HubNetworkError") {
          throw new Error("Network error — GitHub tak nahi pohanch saka (upload fail). Internet / proxy / adblock check karein ya doosra browser/network try karein. (" + err.message + ")");
        }
        throw err;
      }
      const { res, json } = put;
      if (res.ok) {
        onProgress("Commit ho gaya ✓", 70);
        return {
          commitSha: json && json.commit ? json.commit.sha : "",
          publishedAt: merged.publishedAt,
          merged,
          counts: { added: localPatch.added.length, edited: editedRows, deleted: localPatch.deleted.length },
        };
      }
      const msg = apiErrorMessage(json, res.status);
      const shaConflict = res.status === 409 ||
        (res.status === 422 && /sha|fast.?forward|update is not|expected/i.test(msg));
      if (shaConflict && attempt === 0) {
        await sleep(600);
        continue;
      }
      throw new Error(explainGitHubError(res.status, msg));
    }
    throw new Error("Publish fail ho gaya — conflict dobara aa gaya. Dobara try karein.");
  }

  /** Poll raw.githubusercontent until the newly published timestamp is visible. */
  async function waitForPublished(publishedAt, opts) {
    const o = opts || {};
    const timeoutMs = Number(o.timeoutMs) || 60000;
    const intervalMs = Number(o.intervalMs) || 3000;
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : function () {};
    const deadline = Date.now() + timeoutMs;
    let waited = 0;
    while (Date.now() < deadline) {
      await sleep(intervalMs);
      waited += intervalMs;
      const t = Date.now();
      const m = await fetchManifest("raw", t);
      if (m && m.publishedAt === publishedAt) {
        try {
          const buffers = await Promise.all(m.parts.map((p) => fetchBytesWithRetry(partUrlFor("raw", p.path, t))));
          const patch = await decodeChunkedPatch(m.encoding, buffers);
          if (patch && patch.publishedAt === publishedAt) return true;
        } catch (e) { /* chunks not on CDN yet */ }
      }
      const pct = Math.min(95, 72 + Math.round((waited / timeoutMs) * 23));
      onProgress("Live site par publish reflect hone ka intezar… (" + Math.round(waited / 1000) + "s)", pct);
    }
    return false;
  }

  global.HubPublish = {
    REPO, BRANCH, FILE_PATH, MANIFEST_PATH, TOKEN_KEY, RAW_URL, API_URL,
    normalizePatch, isEmptyPatch, mergePatches,
    fetchPublished, tryFetchPublished,
    publish, waitForPublished,
    getToken, saveToken, clearToken,
    utf8ToBase64, base64ToUtf8,
  };
})(window);

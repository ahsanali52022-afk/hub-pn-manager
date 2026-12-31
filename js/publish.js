/* Hub PN Manager — Publish local changes to the shared published overlay.
 *
 * Personal changes stay in the browser's IndexedDB. "Publish" merges them into
 * data/published.json in the GitHub repo (via the GitHub Contents API) so every
 * visitor sees them. The overlay is loaded at boot by js/app.js; published
 * added rows can carry cell overrides in addedEdits and support per-browser
 * local overrides that publish through this same patch.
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
  const FILE_PATH = "data/published.json";
  const TOKEN_KEY = "hubpn_publish_token";
  const RAW_URL = "https://raw.githubusercontent.com/" + REPO + "/" + BRANCH + "/" + FILE_PATH;
  const API_URL = "https://api.github.com/repos/" + REPO + "/contents/" + FILE_PATH;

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

  /* ---------------- UTF-8 base64 (chunked for large files) ---------------- */

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(String(str));
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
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

  function tryFetchPublished(kind) {
    const t = Date.now();
    if (kind === "raw") return fetchPatchFrom(RAW_URL + "?t=" + t);
    return fetchPatchFrom("data/published.json?t=" + t);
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

  /* ---------------- GitHub Contents API publish ---------------- */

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
   * are tagged HubNetworkError so callers can try the alternate Git Data route. */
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

  async function readRemotePatch(token, onProgress) {
    if (onProgress) onProgress("GitHub se current published.json check ho raha hai…", 10);
    let res;
    try {
      res = await requestGitHub(API_URL + "?ref=" + encodeURIComponent(BRANCH) + "&t=" + Date.now(), {
        method: "GET",
        headers: githubHeaders(token, false),
        cache: "no-store",
      }, "published.json check", onProgress, 10);
    } catch (err) {
      if (err && err.name === "HubNetworkError") {
        throw new Error("Network error — GitHub tak nahi pohanch saka (published.json check). Internet / proxy / adblock check karein ya doosra browser/network try karein. (" + err.message + ")");
      }
      throw err;
    }
    if (res.status === 404) return { sha: null, remote: null };
    let json = null;
    try { json = await res.json(); } catch (e) { json = null; }
    if (!res.ok) {
      const msg = apiErrorMessage(json, res.status);
      throw new Error(explainGitHubError(res.status, msg));
    }
    const sha = json && json.sha ? json.sha : null;
    let text = "";
    if (json && typeof json.content === "string" && json.content && json.encoding === "base64") {
      text = base64ToUtf8(json.content);
    } else if (json && json.size > 0) {
      // Contents API omits content for files > 1 MB — read raw branch copy instead.
      try {
        const rawRes = await requestGitHub(RAW_URL + "?t=" + Date.now(), { cache: "no-store" }, "published.json read", onProgress, 20);
        if (rawRes.ok) text = await rawRes.text();
      } catch (e) { /* remote stays null; publish continues with local patch */ }
    }
    let remote = null;
    if (text && text.trim()) {
      try { remote = normalizePatch(JSON.parse(text)); } catch (e) { remote = null; }
    }
    return { sha, remote };
  }

  async function putPublished(token, merged, sha, commitMessage, onProgress) {
    if (onProgress) onProgress("GitHub par commit ho raha hai…", 55);
    const payload = {
      message: commitMessage,
      content: utf8ToBase64(JSON.stringify(merged)),
      branch: BRANCH,
    };
    if (sha) payload.sha = sha;
    const res = await requestGitHub(API_URL, {
      method: "PUT",
      headers: githubHeaders(token, true),
      body: JSON.stringify(payload),
      cache: "no-store",
    }, "commit upload", onProgress, 55);
    let json = null;
    try { json = await res.json(); } catch (e) { json = null; }
    return { res, json };
  }

  /* Alternate route when PUT contents API is blocked by browser/network/proxy:
   * Git Data API uses POST/PATCH (blob → tree → commit → ref update). */
  async function putPublishedViaGitData(token, merged, commitMessage, onProgress) {
    const base = "https://api.github.com/repos/" + REPO + "/git";
    const headers = githubHeaders(token, true);
    const parseJson = async (res) => { try { return await res.json(); } catch (e) { return null; } };

    const getJson = async (url, label, pct) => {
      const res = await requestGitHub(url, { method: "GET", headers: githubHeaders(token, false), cache: "no-store" }, label, onProgress, pct);
      const json = await parseJson(res);
      if (!res.ok) throw new Error(explainGitHubError(res.status, apiErrorMessage(json, res.status)));
      return json;
    };
    const post = async (path, payload, label, pct) => {
      const res = await requestGitHub(base + path, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        cache: "no-store",
      }, label, onProgress, pct);
      const json = await parseJson(res);
      return { res, json };
    };

    if (onProgress) onProgress("Alternate GitHub route — branch head read ho raha hai…", 57);
    const refJson = await getJson(base + "/ref/heads/" + encodeURIComponent(BRANCH), "branch read", 57);
    const parentSha = refJson && refJson.object && refJson.object.sha;
    if (!parentSha) throw new Error("GitHub branch head sha nahi mila.");
    const commitJson = await getJson(base + "/commits/" + parentSha, "base commit read", 60);
    const baseTree = commitJson && commitJson.tree && commitJson.tree.sha;
    if (!baseTree) throw new Error("GitHub base tree sha nahi mila.");

    if (onProgress) onProgress("Alternate GitHub route — file upload ho raha hai…", 62);
    const blob = await post("/blobs", { content: utf8ToBase64(JSON.stringify(merged)), encoding: "base64" }, "blob upload", 62);
    if (!blob.res.ok) return { res: blob.res, json: blob.json };
    const blobSha = blob.json && blob.json.sha;
    if (!blobSha) throw new Error("GitHub blob sha nahi mila.");

    if (onProgress) onProgress("Alternate GitHub route — tree ban raha hai…", 65);
    const tree = await post("/trees", {
      base_tree: baseTree,
      tree: [{ path: FILE_PATH, mode: "100644", type: "blob", sha: blobSha }],
    }, "tree create", 65);
    if (!tree.res.ok) return { res: tree.res, json: tree.json };
    const treeSha = tree.json && tree.json.sha;
    if (!treeSha) throw new Error("GitHub tree sha nahi mila.");

    if (onProgress) onProgress("Alternate GitHub route — commit ban raha hai…", 67);
    const commit = await post("/commits", {
      message: commitMessage,
      tree: treeSha,
      parents: [parentSha],
    }, "commit create", 67);
    if (!commit.res.ok) return { res: commit.res, json: commit.json };
    const newSha = commit.json && commit.json.sha;
    if (!newSha) throw new Error("GitHub commit sha nahi mila.");

    if (onProgress) onProgress("Alternate GitHub route — branch update ho rahi hai…", 69);
    const patchRes = await requestGitHub(base + "/refs/heads/" + encodeURIComponent(BRANCH), {
      method: "PATCH",
      headers,
      body: JSON.stringify({ sha: newSha, force: false }),
      cache: "no-store",
    }, "branch update", onProgress, 69);
    const patchJson = await parseJson(patchRes);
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
      const { sha, remote } = await readRemotePatch(token, onProgress);
      onProgress("Local changes merge ho rahe hain…", 40);
      const merged = mergePatches(remote, localPatch);
      let put;
      try {
        put = await putPublished(token, merged, sha, commitMessage, onProgress);
      } catch (err) {
        if (err && err.name === "HubNetworkError") {
          onProgress("Direct upload network fail — alternate GitHub route try ho raha hai…", 57);
          try {
            put = await putPublishedViaGitData(token, merged, commitMessage, onProgress);
          } catch (err2) {
            if (err2 && err2.name === "HubNetworkError") {
              throw new Error(
                "Network error — GitHub tak nahi pohanch saka (upload fail). Internet / proxy / adblock check karein ya doosra browser/network try karein. (" +
                err2.message + ")"
              );
            }
            throw err2;
          }
        } else {
          throw err;
        }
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
        (res.status === 422 && /sha|fast.?forward|update is not/i.test(msg));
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
    const timeoutMs = Number(o.timeoutMs) || 45000;
    const intervalMs = Number(o.intervalMs) || 3000;
    const onProgress = typeof o.onProgress === "function" ? o.onProgress : function () {};
    const deadline = Date.now() + timeoutMs;
    let waited = 0;
    while (Date.now() < deadline) {
      await sleep(intervalMs);
      waited += intervalMs;
      const patch = await tryFetchPublished("raw");
      if (patch && patch.publishedAt === publishedAt) return true;
      const pct = Math.min(95, 72 + Math.round((waited / timeoutMs) * 23));
      onProgress("Live site par publish reflect hone ka intezar… (" + Math.round(waited / 1000) + "s)", pct);
    }
    return false;
  }

  global.HubPublish = {
    REPO, BRANCH, FILE_PATH, TOKEN_KEY, RAW_URL, API_URL,
    normalizePatch, isEmptyPatch, mergePatches,
    fetchPublished, tryFetchPublished,
    publish, waitForPublished,
    getToken, saveToken, clearToken,
    utf8ToBase64, base64ToUtf8,
  };
})(window);

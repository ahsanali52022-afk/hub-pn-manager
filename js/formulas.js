/* Hub PN Manager — live Excel formula engine for the "all" sheet.
 *
 * Reproduces the workbook's formulas (A1-style columns of the "all" sheet) in
 * JavaScript using the lookup sheets packaged under data/sheets/.
 *
 * Lookup sheets (gzip JSON, loaded with DecompressionStream):
 *   Sheet3.json.gz        full same-workbook Sheet3 (same name as workbook)
 *   Sheet2.json.gz        same-workbook Sheet2 pivot (completeness)
 *   arival.json.gz        same-workbook 'arival ' A:C
 *   ATEMPT.json.gz        same-workbook ATEMPT A:F
 *   ext1-Sheet2.json.gz   [1]Sheet2 cache M:N, W:X
 *   ext3-Sheet3.json.gz   [3]Sheet3 cache E:F, AE:AF
 *
 * NOW() uses the browser's local current date (Excel serial, UTC-free).
 *
 * Exposes window.HubFormulas:
 *   load(onProgress)              fetch lookup sheets + build lookup maps
 *   getInfo(engine)               column index + formula-mask metadata cache
 *   recalcAll(engine)             full recalculation (base + local rows)
 *   recalcRow(engine, ref)        recalc one row (after edit/add)
 *   refreshLookups(engine)        rebuild D / BP maps + recalc BC, BD, BE, BF
 *   todaySerial() / serialToDate()/ URL_PREFIX / FORMULA_HELP
 */
(function (global) {
  "use strict";

  const SHEETS_DIR = "data/sheets/";
  const URL_PREFIX = "https://navigator.com.pk/Reports/OnlineTracking?Cn_Number=";
  const NA = "#N/A";

  const ERR = Object.create(null);
  ["#N/A", "#VALUE!", "#REF!", "#DIV/0!", "#NAME?", "#NUM!", "#NULL!"].forEach((e) => { ERR[e] = 1; });

  const NUM_RE = /^-?\d+(\.\d+)?$/;
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/;
  const DMY_RE = /^(\d{1,2})[-/ ]([A-Za-z]{3,9})[-/ ](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
  const SLASH_DMY_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
  const SLASH_YMD_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTH_MAP = Object.create(null);
  MONTHS.forEach((m, i) => {
    MONTH_MAP[m.toLowerCase()] = i + 1;
    MONTH_MAP[["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][i]] = i + 1;
  });

  const STORE_EPOCH_UTC = Date.UTC(1899, 11, 30);
  const DAY_MS = 86400000;

  /* Slash-date interpretation. The imported/published rows are US M/D/YYYY
   * (e.g. 12/29/2026, 05/06/2026 = 6 May). If month-first is not a valid
   * date the parser falls back to D/M/YYYY; the preference can be changed
   * from the "Fix Dates & Formulas" button and is saved per browser. */
  const SLASH_ORDER_KEY = "hubpn_slash_date_order";
  let slashDateOrder = "mdy";
  try {
    const savedOrder = global.localStorage && global.localStorage.getItem(SLASH_ORDER_KEY);
    if (savedOrder === "dmy" || savedOrder === "mdy") slashDateOrder = savedOrder;
  } catch (e) { /* localStorage unavailable */ }

  function getSlashDateOrder() { return slashDateOrder; }
  function setSlashDateOrder(order, persist) {
    slashDateOrder = order === "dmy" ? "dmy" : "mdy";
    if (persist !== false) {
      try {
        if (global.localStorage) global.localStorage.setItem(SLASH_ORDER_KEY, slashDateOrder);
      } catch (e) { /* ignore */ }
    }
    return slashDateOrder;
  }

  /* ---------------- small helpers ---------------- */

  function isErr(v) {
    return typeof v === "string" && v.charCodeAt(0) === 35 && ERR[v] === 1;
  }
  function low(v) { return v == null ? "" : String(v).toLowerCase(); }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function pad4(n) { const s = String(n); return s.length >= 4 ? s : "0000".slice(s.length) + s; }
  function ifErr(v, fallback) { return isErr(v) ? fallback : v; }

  function todaySerial(d) {
    d = d || new Date();
    return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - STORE_EPOCH_UTC) / DAY_MS);
  }
  function nowDateStr(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function ymdToSerial(y, m, d) {
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
    if (y < 100) y += 2000; // 2-digit year fallback
    const ms = Date.UTC(y, m - 1, d);
    const dt = new Date(ms);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return Math.round((ms - STORE_EPOCH_UTC) / DAY_MS);
  }

  function serialYMD(n) {
    n = Math.floor(n);
    if (n === 0) return { y: 1900, m: 1, d: 0 };
    if (n === 60) return { y: 1900, m: 2, d: 29 }; // Excel 1900 leap-year bug
    const base = n < 60 ? Date.UTC(1899, 11, 31) : STORE_EPOCH_UTC;
    const dt = new Date(base + n * DAY_MS);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
  }

  /** Excel date coercion: number serial, ISO / DD-MMM-YYYY / slash dates, blank = 0. */
  function parseSerial(v) {
    if (isErr(v)) return v;
    if (typeof v === "number") return v;
    if (v == null || v === "") return 0;
    const s = String(v).trim();
    if (s === "") return 0;
    if (NUM_RE.test(s)) return Number(s);

    let m = ISO_RE.exec(s);
    if (m) {
      const serial = ymdToSerial(+m[1], +m[2], +m[3]);
      if (serial === null) return "#VALUE!";
      if (m[4] !== undefined) {
        const hh = +m[4], mi = +m[5], ss = m[6] ? +m[6] : 0;
        if (hh > 23 || mi > 59 || ss > 59) return "#VALUE!";
        return serial + (hh * 3600 + mi * 60 + ss) / 86400;
      }
      return serial;
    }

    m = DMY_RE.exec(s);
    if (m) {
      const mon = MONTH_MAP[m[2].toLowerCase().slice(0, 3)] || MONTH_MAP[m[2].toLowerCase()];
      if (!mon) return "#VALUE!";
      const year = m[3].length <= 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const serial = ymdToSerial(year, mon, +m[1]);
      if (serial === null) return "#VALUE!";
      if (m[4] !== undefined) {
        const hh = +m[4], mi = +m[5], ss = m[6] ? +m[6] : 0;
        if (hh > 23 || mi > 59 || ss > 59) return "#VALUE!";
        return serial + (hh * 3600 + mi * 60 + ss) / 86400;
      }
      return serial;
    }

    m = SLASH_DMY_RE.exec(s);
    if (m) {
      let a = +m[1], b = +m[2];
      const year = +m[3];
      // Slash dates: preferred order (default US M/D/YYYY) with a safe
      // fallback to the other order when the preferred reading is invalid.
      let serial;
      if (slashDateOrder === "dmy") {
        serial = ymdToSerial(year, b, a);
        if (serial === null) serial = ymdToSerial(year, a, b);
      } else {
        serial = ymdToSerial(year, a, b);
        if (serial === null) serial = ymdToSerial(year, b, a);
      }
      if (serial === null) return "#VALUE!";
      if (m[4] !== undefined) {
        const hh = +m[4], mi = +m[5], ss = m[6] ? +m[6] : 0;
        if (hh > 23 || mi > 59 || ss > 59) return "#VALUE!";
        return serial + (hh * 3600 + mi * 60 + ss) / 86400;
      }
      return serial;
    }
    m = SLASH_YMD_RE.exec(s);
    if (m) {
      const serial = ymdToSerial(+m[1], +m[2], +m[3]);
      if (serial === null) return "#VALUE!";
      if (m[4] !== undefined) {
        const hh = +m[4], mi = +m[5], ss = m[6] ? +m[6] : 0;
        if (hh > 23 || mi > 59 || ss > 59) return "#VALUE!";
        return serial + (hh * 3600 + mi * 60 + ss) / 86400;
      }
      return serial;
    }

    const cleaned = s.replace(/,/g, "");
    if (NUM_RE.test(cleaned)) return Number(cleaned);
    return "#VALUE!";
  }

  /** TEXT(value, "HH:MM") for the DeliveryDate (BS) column. Blank -> "00:00". */
  function formatTimeHHMM(v) {
    if (isErr(v)) return v;
    const sn = parseSerial(v);
    if (typeof sn === "string") {
      const m = /(\d{1,2}):(\d{2})/.exec(String(v));
      if (m) return pad2(Number(m[1])) + ":" + m[2];
      return sn;
    }
    let mins = Math.round((sn - Math.floor(sn)) * 1440);
    mins = ((mins % 1440) + 1440) % 1440;
    return pad2(Math.floor(mins / 60)) + ":" + pad2(mins % 60);
  }

  /* ---------------- lookup keys (typed, case-insensitive, no trim) ---------------- */

  function numKeyStr(s) {
    let neg = false;
    if (s.charCodeAt(0) === 45) { neg = true; s = s.slice(1); }
    const dot = s.indexOf(".");
    let ip = dot >= 0 ? s.slice(0, dot) : s;
    let fp = dot >= 0 ? s.slice(dot + 1) : "";
    ip = ip.replace(/^0+(?=\d)/, "");
    fp = fp.replace(/0+$/, "");
    const out = fp ? ip + "." + fp : ip;
    return neg && out !== "0" ? "-" + out : out;
  }

  /** Query-side Excel-ish type guess: numeric unless leading zero (text). */
  function typedKey(v) {
    if (v == null) return null;
    const s = typeof v === "string" ? v : String(v);
    if (s === "") return null;
    if (NUM_RE.test(s) && !(s.length > 1 && s.charCodeAt(0) === 48) &&
        !(s.length > 1 && s.charCodeAt(0) === 45 && s.charCodeAt(1) === 48)) {
      return "n:" + numKeyStr(s);
    }
    return "s:" + s.toLowerCase();
  }

  /** Lookup-column key: "num" columns coerce numeric-looking values to numbers, "str" keeps text. */
  function mapKey(type, s) {
    if (type === "num" && NUM_RE.test(s)) return "n:" + numKeyStr(s);
    return "s:" + s.toLowerCase();
  }

  /* ---------------- Excel comparisons / AND helpers ---------------- */

  function excelEq(a, b) {
    if (isErr(a)) return a;
    if (isErr(b)) return b;
    return (a == null ? "" : String(a)).toLowerCase() === (b == null ? "" : String(b)).toLowerCase();
  }
  function excelNe(a, b) {
    if (isErr(a)) return a;
    if (isErr(b)) return b;
    return (a == null ? "" : String(a)).toLowerCase() !== (b == null ? "" : String(b)).toLowerCase();
  }
  function xEq(x, targetLower) {
    if (isErr(x)) return x;
    return (x == null ? "" : String(x)).toLowerCase() === targetLower;
  }
  function pNeRc(p) {
    if (isErr(p)) return p;
    return (p == null ? "" : String(p)).toLowerCase() !== "rc";
  }
  function tGt5(t) {
    if (isErr(t)) return t;
    return Number(t) > 5;
  }
  function afCmp(afDays, op, n) {
    if (typeof afDays !== "number" || !Number.isFinite(afDays)) return false;
    if (op === "<") return afDays < n;
    if (op === "=") return afDays === n;
    return afDays <= n;
  }
  function and3(a, b, c) {
    if (typeof a === "string") return a;
    if (typeof b === "string") return b;
    if (typeof c === "string") return c;
    return !!(a && b && c);
  }
  function and4(a, b, c, d) {
    if (typeof a === "string") return a;
    if (typeof b === "string") return b;
    if (typeof c === "string") return c;
    if (typeof d === "string") return d;
    return !!(a && b && c && d);
  }
  function cleanFormulaValue(v, slot) {
    if (v === undefined || v === null || v === "" || isErr(v)) {
      return slot === S_AI ? "No Activity" : "-";
    }
    return v;
  }
  function numLike(v) {
    if (v == null || v === "") return 0;
    const s = String(v).trim();
    if (s === "") return 0;
    const cleaned = s.replace(/,/g, "");
    return NUM_RE.test(cleaned) ? Number(cleaned) : null;
  }

  /* ---------------- lookup actions ---------------- */

  function lk(entry, key) {
    if (isErr(key)) return key;
    const k = typedKey(key);
    if (k === null) return NA;
    const v = entry.map.get(k);
    return v === undefined ? NA : v;
  }
  function lkMemo(entry, key) {
    if (isErr(key)) return key;
    const memo = entry.memo;
    let v = memo.get(key);
    if (v !== undefined) return v;
    const k = typedKey(key);
    if (k === null) return NA;
    v = entry.map.get(k);
    if (v === undefined) v = NA;
    memo.set(key, v);
    return v;
  }

  /* ---------------- result slots ---------------- */

  const S_C = 0, S_R = 1, S_S = 2, S_T = 3, S_U = 4, S_AB = 5, S_AC = 6, S_AD = 7, S_AE = 8,
    S_AF = 9, S_AG = 10, S_AH = 11, S_AI = 12, S_AJ = 13, S_AK = 14, S_AL = 15, S_AN = 16,
    S_AO = 17, S_AP = 18, S_BB = 19, S_BC = 20, S_BD = 21, S_BE = 22, S_BF = 23, S_BP = 24,
    S_BQ = 25, S_AT = 26, S_BH = 27, S_D = 28, S_E = 29, NSLOTS = 30;
  const EMPTY_SET = new Set();

  /* All 30 formula columns are calculated on every base row and every local row. */
  const FULL_BASE_DEFS = [
    ["C", S_C], ["D", S_D], ["E", S_E], ["R", S_R], ["S", S_S], ["T", S_T], ["U", S_U],
    ["AB", S_AB], ["AC", S_AC], ["AD", S_AD], ["AE", S_AE], ["AF", S_AF], ["AG", S_AG],
    ["AH", S_AH], ["AI", S_AI], ["AJ", S_AJ], ["AK", S_AK], ["AL", S_AL], ["AN", S_AN],
    ["AO", S_AO], ["AP", S_AP], ["AT", S_AT], ["BB", S_BB], ["BC", S_BC], ["BD", S_BD],
    ["BE", S_BE], ["BF", S_BF], ["BH", S_BH], ["BP", S_BP], ["BQ", S_BQ],
  ];
  /* New / imported local rows use the same complete formula set. */
  const AUTO_LOCAL_DEFS = FULL_BASE_DEFS.slice();
  const SPARSE_BASE_DEFS = [];
  const LOOKUP_DEFS = [["BC", S_BC], ["BD", S_BD], ["BE", S_BE], ["BF", S_BF]];

  /* ---------------- row evaluator ---------------- */

  /**
   * Evaluate all formula outputs for one row. Inputs are strings ("" for blank).
   * Results are written into res[slot]. See prototype-validated Excel semantics:
   * errors propagate, comparisons are case-insensitive without trimming, AND
   * evaluates every argument (errors win even after FALSE).
   */
  function evalRow(B, D, F, G, K, M, P, Q, V, W, X, AA, BO, BS, L, maps, now, res) {
    /* C = CONCAT(B, ",") */
    res[S_C] = isErr(B) ? B : (B || "") + ",";

    /* D = RIGHT(B, 10), E = CONCAT(D, ",") — helper "new cn" columns derived from CN (B). */
    const Dv = isErr(B) ? B : (B ? B.slice(-10) : (isErr(D) ? D : (D || "")));
    res[S_D] = Dv;
    res[S_E] = isErr(Dv) ? Dv : Dv + ",";

    /* R = TEXT(Q,"mmm-yyyy"), S = TEXT(Q,"yyyy"), T = DAYS(NOW(),Q) */
    const qs = parseSerial(Q);
    if (typeof qs === "string") {
      res[S_R] = qs;
      res[S_S] = qs;
    } else {
      const ymd = serialYMD(qs);
      res[S_R] = MONTHS[ymd.m - 1] + "-" + pad4(ymd.y);
      res[S_S] = pad4(ymd.y);
    }
    const Tnum = typeof qs === "number" ? now - Math.floor(qs) : qs;
    const T = typeof Tnum === "number" ? String(Tnum) : Tnum;
    res[S_T] = T;

    /* U = VLOOKUP(T, [1]Sheet2!M:N, 2, 0) */
    res[S_U] = lkMemo(L.ext1MN, T);

    /* AB = IF(F=W,"SAME CITY","OTHER CITY") */
    const abEq = excelEq(F, W);
    res[S_AB] = typeof abEq === "string" ? abEq : (abEq ? "SAME CITY" : "OTHER CITY");

    /* AC = IF(X="Return Leg","Return Leg",IF(X="forward Leg",IF(AND(G<>F,F=W,P<>"rc",T>5),"Return Leg","Forward Leg"))) */
    if (isErr(X)) {
      res[S_AC] = X;
    } else {
      const xl = low(X);
      if (xl === "return leg") {
        res[S_AC] = "Return Leg";
      } else if (xl === "forward leg") {
        const ac = and4(excelNe(G, F), excelEq(F, W), pNeRc(P), tGt5(T));
        res[S_AC] = typeof ac === "string" ? ac : (ac ? "Return Leg" : "Forward Leg");
      } else {
        res[S_AC] = "FALSE";
      }
    }

    /* AD = IFERROR(VLOOKUP(M, Sheet3!AH:AH, 1, 0), "-") */
    res[S_AD] = ifErr(lkMemo(L.sheet3AH, M), "-");

    /* AF = IFERROR(IF(P="ro","-",...IF(P="Dv","-",VLOOKUP(CONCAT(W,D),'arival '!A:C,3,0)))), VLOOKUP(D,'arival '!B:C,2,0))
     * Lookup sheets store the full CN, so try full CN (B) first and fall back to short CN (D). */
    let AF;
    {
      const bTxt = isErr(B) ? "" : (B == null ? "" : String(B));
      const dTxt = isErr(D) ? "" : (D == null ? "" : String(D));
      let inner;
      if (isErr(P)) {
        inner = P;
      } else {
        const pl = low(P);
        if (pl === "ro" || pl === "rf" || pl === "fw" || pl === "dp" || pl === "ds" || pl === "dv") {
          inner = "-";
        } else if (isErr(W)) {
          inner = W;
        } else if (isErr(D)) {
          inner = D;
        } else {
          inner = lk(L.arivalAC, (W || "") + bTxt);
          if (isErr(inner) && dTxt && dTxt !== bTxt) inner = lk(L.arivalAC, (W || "") + dTxt);
        }
      }
      if (isErr(inner) && !isErr(P)) {
        AF = lk(L.arivalBC, bTxt);
        if (isErr(AF) && dTxt && dTxt !== bTxt) AF = lk(L.arivalBC, dTxt);
      } else {
        AF = inner;
      }
      if (isErr(AF)) AF = "-";
    }
    res[S_AF] = AF;

    /* AF derived days (DAYS(NOW(), AF)) shared by AE / AG / AH */
    const afSerial = parseSerial(AF);
    const afDays = typeof afSerial === "number" ? now - Math.floor(afSerial) : afSerial;

    /* AE = IF(AF="-","-",IF(IF(AF="-","-",DAYS(NOW(),AF))>30,"30+",IF(AF="-","-",DAYS(NOW(),AF)))) */
    if (isErr(AF)) {
      res[S_AE] = AF;
    } else if (AF === "-") {
      res[S_AE] = "-";
    } else if (isErr(afDays)) {
      res[S_AE] = afDays;
    } else {
      res[S_AE] = afDays > 30 ? "30+" : String(afDays);
    }

    /* AG = IF(P="ro","-",...IF(P="Dv","-",DAYS(NOW(),AF))) */
    if (isErr(P)) {
      res[S_AG] = P;
    } else {
      const pl = low(P);
      if (pl === "ro" || pl === "rf" || pl === "fw" || pl === "dp" || pl === "ds" || pl === "dv") {
        res[S_AG] = "-";
      } else {
        res[S_AG] = typeof afDays === "number" ? String(afDays) : afDays;
      }
    }

    /* AH = IF(AND(X="forward Leg",F<>W,DAYS(NOW(),AF)<7),"INPROCESS",IF(AND(X="forward",F<>W,DAYS(NOW(),AF)=7),"FINAL DAY",IF(AND(X="forward Leg",F=W,DAYS(NOW(),AF)=5),"INPROCESS",IF(AND(X="RETURN",F<>W,DAYS(NOW(),AF)<5),"INPROCESS",IF(AND(X="RETURN",F<>W,DAYS(NOW(),AF)=5),"FINAL DAY","QUALIFIED FOR JC"))))) */
    {
      let r;
      let b = and3(xEq(X, "forward leg"), excelNe(F, W), afCmp(afDays, "<", 7));
      if (typeof b === "string") r = b;
      else if (b) r = "INPROCESS";
      else {
        b = and3(xEq(X, "forward"), excelNe(F, W), afCmp(afDays, "=", 7));
        if (typeof b === "string") r = b;
        else if (b) r = "FINAL DAY";
        else {
          b = and3(xEq(X, "forward leg"), excelEq(F, W), afCmp(afDays, "=", 5));
          if (typeof b === "string") r = b;
          else if (b) r = "INPROCESS";
          else {
            b = and3(xEq(X, "return"), excelNe(F, W), afCmp(afDays, "<", 5));
            if (typeof b === "string") r = b;
            else if (b) r = "INPROCESS";
            else {
              b = and3(xEq(X, "return"), excelNe(F, W), afCmp(afDays, "=", 5));
              if (typeof b === "string") r = b;
              else if (b) r = "FINAL DAY";
              else r = "QUALIFIED FOR JC";
            }
          }
        }
      }
      if (isErr(r)) r = "QUALIFIED FOR JC";
      res[S_AH] = r;
    }

    /* AJ = DAYS(NOW(), V), AI = VLOOKUP(AJ, Sheet3!M:N, 2, 0) */
    const vTxt = V == null ? "" : String(V).trim();
    let AJ = "-";
    if (vTxt !== "" && !isErr(V)) {
      const vs = parseSerial(V);
      if (typeof vs === "number") AJ = String(now - Math.floor(vs));
    }
    res[S_AJ] = AJ;
    let ai = AJ === "-" ? "No Activity" : lkMemo(L.sheet3MN, AJ);
    if (isErr(ai)) {
      const ajNum = Number(AJ);
      if (AJ !== "-" && Number.isFinite(ajNum)) {
        if (ajNum >= 16) ai = "15 Days Plus";
        else if (ajNum < 0) ai = "0 Days";
        else ai = "No Activity";
      } else {
        ai = "No Activity";
      }
    }
    res[S_AI] = ai;

    /* AK: VLOOKUP(X="forward Leg" ? D : 11, [2]Data!B:J, 9, 0) never matches; IFERROR -> 7; minus 1.
     * An error in X also makes the IF error, which IFERROR catches -> 7 - 1 = 6. */
    res[S_AK] = (isErr(X) || low(X) === "forward leg") ? "6" : "10";

    /* AL = IFERROR(VLOOKUP(M, [3]Sheet3!AE:AF, 2, 0), "-") */
    res[S_AL] = ifErr(lkMemo(L.ext3AEAF, M), "-");

    /* AN = IFERROR(VLOOKUP(M, Sheet3!AA:AC, 3, 0), "New") */
    res[S_AN] = ifErr(lkMemo(L.sheet3AAAC, M), "New");

    /* AO = IF(K<=25000,"LIGHT AMOUNT","HEAVY AMOUNT") */
    if (isErr(K)) {
      res[S_AO] = K;
    } else {
      const kn = numLike(K);
      res[S_AO] = (kn !== null && kn <= 25000) ? "LIGHT AMOUNT" : "HEAVY AMOUNT";
    }

    /* AP = IFERROR(VLOOKUP(D, ATEMPT!A:F, 6, 0), "-") */
    {
      const bTxt = isErr(B) ? "" : (B == null ? "" : String(B));
      const dTxt = isErr(D) ? "" : (D == null ? "" : String(D));
      let ap = bTxt ? lk(L.atemptAF, bTxt) : NA;
      if (isErr(ap) && dTxt && dTxt !== bTxt) ap = lk(L.atemptAF, dTxt);
      res[S_AP] = ifErr(ap, "-");
    }

    /* BB = VLOOKUP(W, Sheet3!E:F, 2, 0) */
    res[S_BB] = ifErr(lkMemo(L.sheet3EF, W), "-");

    /* BP = RIGHT(BO,10), BQ = TEXT(BS,"HH:MM") */
    const BP = isErr(BO) ? BO : (BO || "").slice(-10);
    res[S_BP] = BP;
    res[S_BQ] = formatTimeHHMM(BS);

    /* BC = VLOOKUP(BP, D:D, 1, 0), BD = VLOOKUP(D, BP:BP, 1, 0), BE = D=BP, BF = RIGHT(D,10) */
    res[S_BC] = lk(maps.d, BP);
    res[S_BD] = lk(maps.bp, D);
    const beEq = excelEq(D, BP);
    res[S_BE] = typeof beEq === "string" ? beEq : (beEq ? "TRUE" : "FALSE");
    res[S_BF] = isErr(D) ? D : (D || "").slice(-10);

    /* AT = IF(AA="",CONCAT(url,D),CONCAT(url,AA)) */
    if (isErr(AA)) res[S_AT] = AA;
    else if (AA === "") res[S_AT] = isErr(D) ? D : URL_PREFIX + (D || "");
    else res[S_AT] = URL_PREFIX + AA;

    /* BH = VLOOKUP(G, [3]Sheet3!E:F, 2, 0) */
    res[S_BH] = ifErr(lkMemo(L.ext3EF, G), "-");

    /* Every formula column always shows a clean result: never blank and never an error. */
    for (let s = 0; s < NSLOTS; s++) res[s] = cleanFormulaValue(res[s], s);
  }

  /* ---------------- interning helpers ---------------- */

  function readVal(ed, c, col, i) {
    if (ed !== undefined && Object.prototype.hasOwnProperty.call(ed, c)) return ed[c];
    return col.dict[col.ids[i]];
  }

  function internInPlace(col, idxMap, val) {
    if (val === "") return 0;
    let id = idxMap.get(val);
    if (id === undefined) {
      id = col.dict.length;
      col.dict.push(val);
      idxMap.set(val, id);
    }
    return id;
  }

  function invalidateColCaches(col) {
    col._lower = null;
    col._numVals = null;
    col._sortKeys = null;
  }

  /* ---------------- HubFormulas singleton ---------------- */

  const HubFormulas = {
    URL_PREFIX: URL_PREFIX,
    S: {
      C: S_C, D: S_D, E: S_E, R: S_R, S: S_S, T: S_T, U: S_U, AB: S_AB, AC: S_AC, AD: S_AD,
      AE: S_AE, AF: S_AF, AG: S_AG, AH: S_AH, AI: S_AI, AJ: S_AJ, AK: S_AK, AL: S_AL, AN: S_AN,
      AO: S_AO, AP: S_AP, BB: S_BB, BC: S_BC, BD: S_BD, BE: S_BE, BF: S_BF, BP: S_BP,
      BQ: S_BQ, AT: S_AT, BH: S_BH,
    },
    loaded: false,
    sheets: {},
    sheetList: [],
    L: null,

    todaySerial: todaySerial,
    nowDateStr: nowDateStr,
    parseSerial: parseSerial,
    getSlashDateOrder: getSlashDateOrder,
    setSlashDateOrder: setSlashDateOrder,
    typedKey: typedKey,
    isErr: isErr,

    /* ---------- loading lookup sheets ---------- */

    async fetchGzJson(file) {
      const res = await fetch(SHEETS_DIR + file);
      if (!res.ok) throw new Error("Lookup sheet file nahi mili: " + file + " (" + res.status + ")");
      if (typeof DecompressionStream === "undefined") {
        throw new Error("This browser is too old (DecompressionStream not supported). Please use latest Chrome, Edge or Firefox.");
      }
      const buf = await res.arrayBuffer();
      const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
      const text = await new Response(stream).text();
      return JSON.parse(text);
    },

    async load(onProgress) {
      const mres = await fetch(SHEETS_DIR + "manifest.json");
      if (!mres.ok) throw new Error("Lookup manifest nahi mila: data/sheets/manifest.json (" + mres.status + ")");
      const manifest = await mres.json();
      const list = manifest.sheets || [];
      const toLoad = list.filter((s) => s.loaded !== false);
      let done = 0;
      const sheets = {};
      const infoList = [];
      for (const meta of list) {
        infoList.push({
          file: meta.file, sheet: meta.sheet, kind: meta.kind, rows: meta.rows,
          columns: meta.columns || [], loaded: meta.loaded !== false, usedBy: meta.usedBy || [],
          note: meta.note || "",
        });
      }
      await Promise.all(toLoad.map(async (meta) => {
        const payload = await this.fetchGzJson(meta.file);
        sheets[meta.file] = payload;
        done++;
        if (onProgress) onProgress(done, toLoad.length, meta);
      }));
      this.sheets = sheets;
      this.sheetList = infoList;
      this.manifest = manifest;
      this._buildLookups();
      this.loaded = true;
      return { sheets: infoList, loadedCount: toLoad.length };
    },

    _buildMap(payload, keyCol, retCol, type) {
      const map = new Map();
      if (!payload) return map;
      const cols = payload.columns || [];
      const ki = cols.indexOf(keyCol);
      const ri = cols.indexOf(retCol);
      if (ki < 0 || ri < 0) return map;
      const kr = ki + 1, rr = ri + 1;
      const rows = payload.rows || [];
      let prevKey = null, prevVal = null;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const kv = row[kr];
        if (kv === undefined || kv === null || kv === "") continue;
        const k = mapKey(type, String(kv));
        if (k === prevKey) continue; // rows are sorted; same key twice in a row
        if (map.has(k)) { prevKey = k; continue; }
        if (!map.has(k)) {
          let rv = row[rr];
          if (rv === undefined || rv === null || rv === "") rv = "0";
          map.set(k, String(rv));
        }
        prevKey = k;
      }
      return map;
    },

    _buildLookups() {
      const sh = this.sheets;
      const def = (id, file, keyCol, retCol, type, memo) => {
        const map = this._buildMap(sh[file], keyCol, retCol, type);
        return { id, file, keyCol, retCol, type, map, memo: memo ? new Map() : null };
      };
      const L = {
        sheet3AH: def("sheet3AH", "Sheet3.json.gz", "AH", "AH", "num", true),
        sheet3MN: def("sheet3MN", "Sheet3.json.gz", "M", "N", "num", true),
        sheet3AAAC: def("sheet3AAAC", "Sheet3.json.gz", "AA", "AC", "num", true),
        sheet3EF: def("sheet3EF", "Sheet3.json.gz", "E", "F", "str", true),
        ext3AEAF: def("ext3AEAF", "ext3-Sheet3.json.gz", "AE", "AF", "num", true),
        ext3EF: def("ext3EF", "ext3-Sheet3.json.gz", "E", "F", "str", true),
        ext1MN: def("ext1MN", "ext1-Sheet2.json.gz", "M", "N", "num", true),
        ext1WX: def("ext1WX", "ext1-Sheet2.json.gz", "W", "X", "str", true),
        arivalAC: def("arivalAC", "arival.json.gz", "A", "C", "str", false),
        arivalBC: def("arivalBC", "arival.json.gz", "B", "C", "str", false),
        atemptAF: def("atemptAF", "ATEMPT.json.gz", "A", "F", "str", false),
        ext6AB: def("ext6AB", "ext6-Sheet1.json.gz", "A", "B", "str", false),
      };
      this.L = L;
      const sizes = {};
      for (const k of Object.keys(L)) sizes[k] = L[k].map.size;
      this.lookupSizes = sizes;
    },

    /* ---------- column / mask metadata ---------- */

    getInfo(engine) {
      if (engine.formulaInfo) return engine.formulaInfo;
      const xToC = Object.create(null);
      engine.cols.forEach((col, c) => { if (col.x) xToC[col.x] = c; });
      const need = (x) => {
        const c = xToC[x];
        if (c === undefined) throw new Error("Formula column " + x + " dataset me nahi mila");
        return c;
      };
      const fullBase = FULL_BASE_DEFS.map(([x, slot]) => ({ x, c: need(x), slot, mask: null }));
      const autoLocal = AUTO_LOCAL_DEFS.map(([x, slot]) => ({ x, c: need(x), slot }));
      const sparseBase = SPARSE_BASE_DEFS.map(([x, slot, maskName]) => ({ x, c: need(x), slot, maskName }));
      // base formula columns = fullBase + sparseBase (unique, fullBase first)
      const baseCols = fullBase.slice();
      for (const d of sparseBase) {
        if (!baseCols.some((f) => f.c === d.c)) {
          baseCols.push({ x: d.x, c: d.c, slot: d.slot, maskName: d.maskName, sparse: true });
        }
      }
      const lookupDefs = LOOKUP_DEFS.map(([x, slot]) => ({ x, c: need(x), slot }));
      const allFormulaColSet = new Set();
      fullBase.forEach((d) => allFormulaColSet.add(d.c));
      sparseBase.forEach((d) => allFormulaColSet.add(d.c));
      const localAutoSet = new Set(autoLocal.map((d) => d.c));
      const fullBaseSet = new Set(fullBase.map((d) => d.c));
      const c = {
        sB: need("B"), sD: need("D"), sF: need("F"), sG: need("G"), sK: need("K"), sM: need("M"),
        sP: need("P"), sQ: need("Q"), sV: need("V"), sW: need("W"), sX: need("X"), sAA: need("AA"),
        sBO: need("BO"), sBS: need("BS"), sBP: need("BP"), sBQ: need("BQ"), sAT: need("AT"), sBH: need("BH"),
      };
      const info = {
        xToC, c, fullBase, autoLocal, sparseBase, baseCols, lookupDefs,
        allFormulaColSet, localAutoSet, fullBaseSet,
        masks: null, baseMaskByCol: new Map(),
        colObjs: {}, // filled per recalc
      };
      engine.formulaInfo = info;
      return info;
    },

    /* ---------- cross-row lookup maps (D:D and BP:BP) ---------- */

    buildDataMaps(engine, info) {
      const cB = info.c.sB, cD = info.c.sD, cBO = info.c.sBO;
      const colB = engine.cols[cB], colD = engine.cols[cD], colBO = engine.cols[cBO];
      const n = engine.nBase;
      const edits = engine.edits, deleted = engine.deleted;
      const pubDeleted = engine.pubDeleted || EMPTY_SET;
      const Dmap = new Map();
      const BPmap = new Map();
      for (let i = 0; i < n; i++) {
        if (deleted.has(i) || pubDeleted.has(i)) continue;
        const ed = edits.size ? edits.get(i) : undefined;
        const b = readVal(ed, cB, colB, i);
        let d;
        if (isErr(b)) d = b;
        else if (b !== "") d = String(b).slice(-10);
        else d = readVal(ed, cD, colD, i);
        if (d !== "") {
          const k = typedKey(d);
          if (k !== null && !Dmap.has(k)) Dmap.set(k, d);
        }
        let bo = readVal(ed, cBO, colBO, i);
        if (bo === "") bo = b;
        const bp = isErr(bo) ? bo : (bo || "").slice(-10);
        if (bp !== "") {
          const k = typedKey(bp);
          if (k !== null && !BPmap.has(k)) BPmap.set(k, bp);
        }
      }
      const local = engine.local;
      for (let li = 0; li < local.length; li++) {
        const vals = local[li].values;
        const b = vals[cB] == null ? "" : String(vals[cB]);
        // local rows derive D from B (same formula as evalRow) and fall back BO -> B
        let d = vals[cD] == null ? "" : String(vals[cD]);
        if (isErr(b)) d = b;
        else if (b !== "") d = b.slice(-10);
        if (d !== "") {
          const k = typedKey(d);
          if (k !== null && !Dmap.has(k)) Dmap.set(k, d);
        }
        let bo = vals[cBO] == null ? "" : String(vals[cBO]);
        if (bo === "") bo = b;
        const bp = isErr(bo) ? bo : bo.slice(-10);
        if (bp !== "") {
          const k = typedKey(bp);
          if (k !== null && !BPmap.has(k)) BPmap.set(k, bp);
        }
      }
      return { d: { map: Dmap }, bp: { map: BPmap } };
    },

    /* ---------- row readers ---------- */

    _readBaseInputs(engine, info, i, ed) {
      const cols = engine.cols;
      const c = info.c;
      const B = readVal(ed, c.sB, cols[c.sB], i);
      const dRaw = readVal(ed, c.sD, cols[c.sD], i);
      // D is the "new cn" helper formula derived from CN (B), same as local rows.
      const D = isErr(B) ? B : (B !== "" ? String(B).slice(-10) : dRaw);
      // BO (tracking CN) falls back to CN (B) when blank.
      const boRaw = readVal(ed, c.sBO, cols[c.sBO], i);
      const BO = boRaw === "" ? B : boRaw;
      return [
        B, D,
        readVal(ed, c.sF, cols[c.sF], i),
        readVal(ed, c.sG, cols[c.sG], i),
        readVal(ed, c.sK, cols[c.sK], i),
        readVal(ed, c.sM, cols[c.sM], i),
        readVal(ed, c.sP, cols[c.sP], i),
        readVal(ed, c.sQ, cols[c.sQ], i),
        readVal(ed, c.sV, cols[c.sV], i),
        readVal(ed, c.sW, cols[c.sW], i),
        readVal(ed, c.sX, cols[c.sX], i),
        readVal(ed, c.sAA, cols[c.sAA], i),
        BO,
        readVal(ed, c.sBS, cols[c.sBS], i),
      ];
    },

    _readLocalInputs(info, vals) {
      const c = info.c;
      const s = (cc) => (vals[cc] == null ? "" : String(vals[cc]));
      const B = s(c.sB);
      // D ("new cn") is derived from B when B is present; blank B keeps any stored D.
      const D = isErr(B) ? B : (B !== "" ? B.slice(-10) : s(c.sD));
      // BO (tracking CN) falls back to CN (B) for new/imported rows when left blank.
      const BO = s(c.sBO) !== "" ? s(c.sBO) : B;
      return [
        B, D, s(c.sF), s(c.sG), s(c.sK), s(c.sM), s(c.sP), s(c.sQ), s(c.sV), s(c.sW),
        s(c.sX), s(c.sAA), BO, s(c.sBS),
      ];
    },

    _evalInputs(inputs, maps, now, res) {
      evalRow(inputs[0], inputs[1], inputs[2], inputs[3], inputs[4], inputs[5], inputs[6], inputs[7],
        inputs[8], inputs[9], inputs[10], inputs[11], inputs[12], inputs[13], this.L, maps, now, res);
    },

    /* ---------- full recalculation ---------- */

    recalcAll(engine) {
      if (!this.loaded) throw new Error("Lookup sheets load nahi hui hain");
      const t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
      const info = this.getInfo(engine);
      const now = todaySerial();
      const nowDate = nowDateStr();
      const maps = this.buildDataMaps(engine, info);
      engine._formulaMaps = maps;
      const n = engine.nBase;
      const cols = engine.cols;
      const edits = engine.edits, deleted = engine.deleted, local = engine.local;
      const pubDeleted = engine.pubDeleted || EMPTY_SET;
      const masks = info.masks;
      const res = new Array(NSLOTS);

      // interners for every base formula column (fresh dicts, only values actually used)
      const interners = info.baseCols.map((d) => {
        const dict = [""];
        const map = new Map();
        map.set("", 0);
        return { c: d.c, x: d.x, slot: d.slot, maskName: d.maskName || null, mask: d.maskName ? masks[d.maskName] : null, dict, map, ids: new Uint32Array(n) };
      });

      for (let i = 0; i < n; i++) {
        if (deleted.has(i) || pubDeleted.has(i)) continue;
        const ed = edits.size ? edits.get(i) : undefined;
        const inputs = this._readBaseInputs(engine, info, i, ed);
        this._evalInputs(inputs, maps, now, res);
        for (let k = 0; k < interners.length; k++) {
          const d = interners[k];
          let val;
          if (d.mask === null) {
            val = res[d.slot];
          } else if (d.mask[i]) {
            val = res[d.slot];
          } else {
            // Static non-formula value (original base value) stays untouched for rows without a formula.
            const col = cols[d.c];
            val = col.dict[col.ids[i]];
          }
          let id = d.map.get(val);
          if (id === undefined) {
            id = d.dict.length;
            d.dict.push(val);
            d.map.set(val, id);
          }
          d.ids[i] = id;
        }
      }

      // local rows: every formula column auto-calculates (D/E, AT, BH, BP, BQ included)
      const localChanged = [];
      for (let li = 0; li < local.length; li++) {
        const vals = local[li].values;
        let rowChanged = false;
        const inputs = this._readLocalInputs(info, vals);
        this._evalInputs(inputs, maps, now, res);
        for (let k = 0; k < info.autoLocal.length; k++) {
          const d = info.autoLocal[k];
          const nv = res[d.slot];
          if (vals[d.c] !== nv) rowChanged = true;
          vals[d.c] = nv;
        }
        if (rowChanged && !local[li].pub) localChanged.push(li);
      }

      // swap in fresh formula columns
      for (let k = 0; k < interners.length; k++) {
        const d = interners[k];
        const col = cols[d.c];
        col.dict = d.dict;
        col.ids = d.ids;
        col.width = 4;
        col._index = null;
        invalidateColCaches(col);
      }
      engine._tokCache.clear();
      const ms = ((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now()) - t0;
      const stamp = { ms: Math.round(ms), now, nowDate, localChanged };
      engine._formulaLastRecalc = stamp;
      return stamp;
    },

    /* ---------- one row (edit / add) ---------- */

    recalcRow(engine, ref) {
      if (!this.loaded) return;
      const info = this.getInfo(engine);
      const maps = engine._formulaMaps || (engine._formulaMaps = this.buildDataMaps(engine, info));
      const now = todaySerial();
      const res = new Array(NSLOTS);
      const cols = engine.cols;
      if (ref < engine.nBase) {
        if (engine.deleted.has(ref) || (engine.pubDeleted && engine.pubDeleted.has(ref))) return;
        const ed = engine.edits.size ? engine.edits.get(ref) : undefined;
        const inputs = this._readBaseInputs(engine, info, ref, ed);
        this._evalInputs(inputs, maps, now, res);
        const masks = info.masks;
        for (let k = 0; k < info.fullBase.length; k++) {
          const d = info.fullBase[k];
          this._setBaseCell(engine, d.c, ref, res[d.slot]);
        }
        for (let k = 0; k < info.sparseBase.length; k++) {
          const d = info.sparseBase[k];
          if (masks[d.maskName][ref]) this._setBaseCell(engine, d.c, ref, res[d.slot]);
        }
      } else {
        const lr = engine.local[ref - engine.nBase];
        if (!lr) return;
        const vals = lr.values;
        const inputs = this._readLocalInputs(info, vals);
        this._evalInputs(inputs, maps, now, res);
        for (let k = 0; k < info.autoLocal.length; k++) {
          const d = info.autoLocal[k];
          vals[d.c] = res[d.slot];
        }
      }
      engine._tokCache.clear();
    },

    /** Recalculate the auto formula columns of a contiguous range of local rows. */
    recalcLocalRange(engine, startRef, endRef) {
      if (!this.loaded) return;
      const info = this.getInfo(engine);
      const maps = engine._formulaMaps || (engine._formulaMaps = this.buildDataMaps(engine, info));
      const now = todaySerial();
      const res = new Array(NSLOTS);
      const local = engine.local, nb = engine.nBase;
      const start = Math.max(nb, startRef), end = Math.min(nb + local.length, endRef);
      for (let ref = start; ref < end; ref++) {
        const lr = local[ref - nb];
        if (!lr) continue;
        const vals = lr.values;
        const inputs = this._readLocalInputs(info, vals);
        this._evalInputs(inputs, maps, now, res);
        for (let k = 0; k < info.autoLocal.length; k++) {
          const d = info.autoLocal[k];
          vals[d.c] = res[d.slot];
        }
      }
      engine._tokCache.clear();
    },

    _setBaseCell(engine, c, ref, val) {
      const col = engine.cols[c];
      const n = engine.nBase;
      if (!(col.ids instanceof Uint32Array)) {
        const arr = new Uint32Array(n);
        arr.set(col.ids);
        col.ids = arr;
        col.width = 4;
      }
      if (!col._index) engine.dictIndex(c);
      col.ids[ref] = internInPlace(col, col._index, val);
      invalidateColCaches(col);
    },

    /* ---------- recalc cross-row dependent columns (BC, BD, BE, BF) ---------- */

    refreshLookups(engine) {
      if (!this.loaded) return;
      const info = this.getInfo(engine);
      const maps = this.buildDataMaps(engine, info);
      engine._formulaMaps = maps;
      const n = engine.nBase;
      const cols = engine.cols;
      const edits = engine.edits, deleted = engine.deleted, local = engine.local;
      const pubDeleted = engine.pubDeleted || EMPTY_SET;
      const masks = info.masks;
      const cB = info.c.sB, cD = info.c.sD, cBO = info.c.sBO;
      const colB = cols[cB], colD = cols[cD], colBO = cols[cBO];

      // target columns + indexes (in-place append; ids become Uint32Array)
      const targets = info.lookupDefs.map((d) => {
        const col = cols[d.c];
        if (!(col.ids instanceof Uint32Array)) {
          const arr = new Uint32Array(n);
          arr.set(col.ids);
          col.ids = arr;
          col.width = 4;
        }
        if (!col._index) engine.dictIndex(d.c);
        return { c: d.c, col, map: col._index };
      });
      const tBC = targets[0], tBD = targets[1], tBE = targets[2], tBF = targets[3];

      for (let i = 0; i < n; i++) {
        if (deleted.has(i) || pubDeleted.has(i)) continue;
        const ed = edits.size ? edits.get(i) : undefined;
        const b = readVal(ed, cB, colB, i);
        let d;
        if (isErr(b)) d = b;
        else if (b !== "") d = String(b).slice(-10);
        else d = readVal(ed, cD, colD, i);
        let bo = readVal(ed, cBO, colBO, i);
        if (bo === "") bo = b;
        const bp = isErr(bo) ? bo : (bo || "").slice(-10);
        const bc = cleanFormulaValue(lk(maps.d, bp), S_BC);
        const bd = cleanFormulaValue(lk(maps.bp, d), S_BD);
        const beEq = excelEq(d, bp);
        const be = typeof beEq === "string" ? beEq : (beEq ? "TRUE" : "FALSE");
        const bf = isErr(d) ? d : (d || "").slice(-10);
        tBC.col.ids[i] = internInPlace(tBC.col, tBC.map, bc);
        tBD.col.ids[i] = internInPlace(tBD.col, tBD.map, bd);
        tBE.col.ids[i] = internInPlace(tBE.col, tBE.map, cleanFormulaValue(be, S_BE));
        tBF.col.ids[i] = internInPlace(tBF.col, tBF.map, cleanFormulaValue(bf, S_BF));
      }

      for (let li = 0; li < local.length; li++) {
        const vals = local[li].values;
        const b = vals[cB] == null ? "" : String(vals[cB]);
        let d = vals[cD] == null ? "" : String(vals[cD]);
        if (isErr(b)) d = b;
        else if (b !== "") d = b.slice(-10);
        let bo = vals[cBO] == null ? "" : String(vals[cBO]);
        if (bo === "") bo = b;
        const bp = isErr(bo) ? bo : bo.slice(-10);
        const bc = cleanFormulaValue(lk(maps.d, bp), S_BC);
        const bd = cleanFormulaValue(lk(maps.bp, d), S_BD);
        const beEq = excelEq(d, bp);
        const be = typeof beEq === "string" ? beEq : (beEq ? "TRUE" : "FALSE");
        const bf = isErr(d) ? d : d.slice(-10);
        vals[tBC.c] = bc;
        vals[tBD.c] = bd;
        vals[tBE.c] = cleanFormulaValue(be, S_BE);
        vals[tBF.c] = cleanFormulaValue(bf, S_BF);
      }

      for (const t of targets) {
        t.col._index = null;
        invalidateColCaches(t.col);
      }
      engine._tokCache.clear();
    },

    /** Rebuild lookup maps after a live lookup sheet (e.g. Sheet3) was edited. */
    rebuildLookups() {
      this._buildLookups();
      return this.lookupSizes || {};
    },

    /** Human-readable list of loaded lookup sheets for the Help tab. */
    describeSheets() {
      return this.sheetList.map((s) => {
        const status = s.loaded ? `${Number(s.rows || 0).toLocaleString("en-US")} rows` : "packaged but not loaded";
        const used = s.usedBy && s.usedBy.length ? ` — used by ${s.usedBy.join(", ")}` : "";
        return `${s.file} [${s.sheet}] — ${status}${used}`;
      });
    },
  };

  global.HubFormulas = HubFormulas;
})(typeof window !== "undefined" ? window : globalThis);

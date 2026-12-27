"""Build the compact web dataset for the 'all' sheet of the master Hub PN workbook.

Reads sheet "all" (A1:BY349395, 255,618 data rows) and writes data/all.bin.gz:

  * magic  b"HPNA1\\0\\0\\0" (8 bytes)
  * uint32 little-endian length of the UTF-8 JSON metadata
  * JSON metadata: global string pool + per-column dictionary ids / flags
  * per-column Uint8 / Uint16 / Uint32 little-endian arrays of dictionary ids
    (row-major ids for every kept column, each column 4-byte aligned)

Usage:
    python scripts/build_data.py "E:\\master hub pn 10-oct-26.xlsx"
    python scripts/build_data.py "E:\\master hub pn 10-oct-26.xlsx" --cache extract.pkl

--cache reuses a previously parsed pickle of the sheet (dev speed-up).
The script keeps columns A:BH (60 cols, includes the empty 'sla' column) and
BO:BY (11 tracking columns). Completely empty helper columns BI:BN are skipped.
"""
import gzip
import json
import os
import pickle
import re
import struct
import sys
import time
import zipfile
from array import array
from datetime import datetime, timedelta
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent.parent / "data"
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

KEEP_COLS = list(range(0, 60)) + list(range(66, 77))  # A:BH + BO:BY
DATE_COLS = {9: "Booking Date", 16: "Pick Date", 21: "Last Activity",
             46: "status check date", 58: "add", 69: "CourierDate"}
NUM_RE = re.compile(r"^-?\d+(\.\d+)?$")


def col_letter(ci):
    s = ""
    ci += 1
    while ci:
        ci, r = divmod(ci - 1, 26)
        s = chr(65 + r) + s
    return s


def excel_date(v):
    """Convert an Excel date serial (1900 date system) to ISO text."""
    try:
        n = float(v)
    except Exception:
        return None
    if not (20000 <= n <= 80000):
        return None
    days = int(n)
    frac = n - days
    try:
        d = datetime(1899, 12, 30) + timedelta(days=days)
    except Exception:
        return None
    if frac > 1e-6:
        minutes = int(round(frac * 24 * 60))
        d = d + timedelta(minutes=minutes)
        if d.hour == 0 and d.minute == 0:
            return d.strftime("%Y-%m-%d")
        return d.strftime("%Y-%m-%d %H:%M")
    return d.strftime("%Y-%m-%d")


def parse_xlsx_all(path):
    """Streamingly parse sheet 'all' from the xlsx (first sheet named 'all')."""
    from lxml import etree

    z = zipfile.ZipFile(path)

    # locate worksheet XML for sheet named "all"
    wb = etree.fromstring(z.read("xl/workbook.xml"))
    rels = etree.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    rid_map = {}
    for rel in rels:
        rid_map[rel.get("Id")] = rel.get("Target").lstrip("/")
    sheet_target = None
    for sh in wb.iter(NS + "sheet"):
        if sh.get("name") == "all":
            rid = sh.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
            sheet_target = rid_map[rid]
        # also capture r:id via any attribute ending in }id
    if sheet_target is None:
        for sh in wb.iter(NS + "sheet"):
            if sh.get("name") == "all":
                for k, v in sh.attrib.items():
                    if k.endswith("}id"):
                        sheet_target = rid_map[v]
    if sheet_target is None:
        raise RuntimeError("Sheet named 'all' not found")
    sheet_path = "xl/" + sheet_target if not sheet_target.startswith("xl/") else sheet_target

    sst = []
    with z.open("xl/sharedStrings.xml") as f:
        for event, elem in etree.iterparse(f, events=("end",), tag=NS + "si", recover=True):
            sst.append("".join(elem.itertext()))
            elem.clear()

    maxcol = 77
    headers = None
    dicts = [{None: 0} for _ in range(maxcol)]
    counts = [[0] for _ in range(maxcol)]
    ids = [array("I") for _ in range(maxcol)]

    def make_id(col, val):
        d = dicts[col]
        i = d.get(val)
        if i is None:
            i = len(d)
            d[val] = i
            counts[col].append(0)
        counts[col][i] += 1
        return i

    def col_idx(ref):
        n = 0
        for ch in ref:
            o = ord(ch)
            if 65 <= o <= 90:
                n = n * 26 + (o - 64)
            else:
                break
        return n - 1

    nrows = 0
    with z.open(sheet_path) as f:
        for event, elem in etree.iterparse(f, events=("end",), tag=NS + "row", recover=True, huge_tree=True):
            rnum = int(elem.get("r"))
            vals = {}
            for c in elem:
                tag = c.tag
                if not isinstance(tag, str) or not tag.endswith("}c"):
                    continue
                ci = col_idx(c.get("r"))
                if ci >= maxcol:
                    continue
                t = c.get("t")
                v = c.find(NS + "v")
                if t == "s":
                    val = sst[int(v.text)] if v is not None and v.text is not None else None
                elif t == "inlineStr":
                    is_ = c.find(NS + "is")
                    val = "".join(is_.itertext()) if is_ is not None else None
                elif t == "b":
                    val = ("TRUE" if v.text == "1" else "FALSE") if v is not None else None
                elif t == "e":
                    val = v.text if v is not None else None
                elif v is not None and v.text is not None:
                    val = v.text
                else:
                    val = None
                if val is not None:
                    val = str(val)
                    if val == "":
                        val = None
                if val is not None:
                    vals[ci] = val
            if rnum == 1:
                headers = [vals.get(ci) for ci in range(maxcol)]
            elif any(ci != 0 for ci in vals):
                nrows += 1
                for ci in range(maxcol):
                    ids[ci].append(make_id(ci, vals.get(ci)))
            elem.clear()
            if elem.getparent() is not None:
                elem.getparent().remove(elem)

    data = {
        "headers": headers,
        "dicts": [list(d.keys()) for d in dicts],
        "ids": ids,
        "counts": counts,
        "nrows": nrows,
    }
    return data


def load_pickle(path):
    with open(path, "rb") as f:
        return pickle.load(f)


def build(data, out_dir=OUT_DIR, source_name="master hub pn 10-oct-26.xlsx"):
    headers = data["headers"]
    dicts = data["dicts"]
    ids = data["ids"]
    counts = data["counts"]
    nrows = data["nrows"]

    # ---- 1. convert + remap date columns, compute flags ----
    cols_out = []
    for ci in KEEP_COLS:
        vals = list(dicts[ci])          # index 0 is None
        cts = list(counts[ci])
        is_date = ci in DATE_COLS
        if is_date:
            expected = DATE_COLS[ci]
            if (headers[ci] or "").strip() != expected:
                raise RuntimeError(f"Date column header mismatch at {ci}: {headers[ci]!r} != {expected!r}")
            new_map = {None: 0}
            new_vals = [None]
            new_cts = [cts[0]]
            remap = [0] * len(vals)
            for old_id in range(1, len(vals)):
                v = vals[old_id]
                nv = excel_date(v)
                if nv is None:
                    nv = v
                nid = new_map.get(nv)
                if nid is None:
                    nid = len(new_vals)
                    new_map[nv] = nid
                    new_vals.append(nv)
                    new_cts.append(0)
                new_cts[nid] += cts[old_id]
                remap[old_id] = nid
            # remap row ids
            old_arr = ids[ci]
            new_arr = array("I", (remap[x] for x in old_arr))
            vals, cts, ids_ci = new_vals, new_cts, new_arr
        else:
            ids_ci = ids[ci]

        non_nulls = [str(v) for v in vals[1:] if v is not None]
        nonnull = sum(cts[1:])
        numeric = bool(non_nulls) and not is_date and all(NUM_RE.match(v) for v in non_nulls)
        cols_out.append({
            "src": ci, "x": col_letter(ci), "header": headers[ci],
            "vals": vals, "counts": cts, "ids": ids_ci,
            "date": is_date, "numeric": numeric, "nonnull": nonnull,
        })

    # ---- 2. global string pool (dedupe across columns) ----
    pool = [""]  # index 0 = empty / null
    pool_index = {"": 0}
    for col in cols_out:
        gids = [0] * len(col["vals"])
        for lid in range(1, len(col["vals"])):
            v = col["vals"][lid]
            sv = "" if v is None else str(v)
            gid = pool_index.get(sv)
            if gid is None:
                gid = len(pool)
                pool.append(sv)
                pool_index[sv] = gid
            gids[lid] = gid
        col["dict_gids"] = gids

    # ---- 3. meta + binary ----
    meta_cols = []
    for col in cols_out:
        n_dict = len(col["vals"])
        width = 1 if n_dict <= 256 else (2 if n_dict <= 65536 else 4)
        meta_cols.append({
            "x": col["x"],
            "header": "" if col["header"] is None else str(col["header"]),
            "width": width,
            "numeric": col["numeric"],
            "date": col["date"],
            "nonnull": col["nonnull"],
            "dict": col["dict_gids"],
        })

    meta = {
        "format": "HPNA1",
        "name": "all",
        "sheet": "all",
        "sourceFile": source_name,
        "generatedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "nrows": nrows,
        "sheetRange": "A1:BY255619",
        "strings": pool,
        "columns": meta_cols,
    }
    meta_bytes = json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    data_start = (12 + len(meta_bytes) + 3) & ~3

    chunks = [b"HPNA1\0\0\0", struct.pack("<I", len(meta_bytes)), meta_bytes]
    pad = data_start - (12 + len(meta_bytes))
    if pad:
        chunks.append(b"\0" * pad)
    pos = data_start
    for col, mc in zip(cols_out, meta_cols):
        w = mc["width"]
        align = 4 if w == 4 else (2 if w == 2 else 1)
        misalign = pos % align
        if misalign:
            p = align - misalign
            chunks.append(b"\0" * p)
            pos += p
        arr = col["ids"]
        if w == 1:
            b = array("B", arr).tobytes() if len(arr) else b""
        elif w == 2:
            b = array("H", arr).tobytes() if len(arr) else b""
        else:
            b = array("I", arr).tobytes() if len(arr) else b""
        assert len(b) == nrows * w, (len(b), nrows * w, col["x"])
        chunks.append(b)
        pos += len(b)

    raw = b"".join(chunks)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "all.bin.gz"
    gz = gzip.compress(raw, compresslevel=9)
    out_path.write_bytes(gz)

    # small web info file (for README / quick inspection)
    info = {
        "sourceFile": source_name,
        "sheet": "all",
        "generatedAt": meta["generatedAt"],
        "nrows": nrows,
        "columns": [
            {"index": i, "x": c["x"], "header": c["header"], "numeric": c["numeric"],
             "date": c["date"], "nonnull": c["nonnull"], "unique": len(c["vals"]) - 1}
            for i, c in enumerate(cols_out)
        ],
    }
    (out_dir / "info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"rows: {nrows}")
    print(f"columns kept: {len(meta_cols)} (of 77 sheet columns)")
    print(f"global strings: {len(pool)}")
    print(f"raw binary: {len(raw) / 1e6:.1f} MB -> gzip: {len(gz) / 1e6:.2f} MB ({out_path})")
    print(f"meta json: {len(meta_bytes) / 1e6:.1f} MB")
    return info


def main():
    args = sys.argv[1:]
    cache = None
    if "--cache" in args:
        i = args.index("--cache")
        cache = args[i + 1]
        del args[i:i + 2]
    src = args[0] if args else r"E:\master hub pn 10-oct-26.xlsx"
    t0 = time.time()
    if cache and os.path.exists(cache):
        print("loading cache", cache)
        data = load_pickle(cache)
    else:
        print("parsing", src)
        data = parse_xlsx_all(src)
        if cache:
            with open(cache, "wb") as f:
                pickle.dump(data, f, protocol=4)
    build(data, source_name=Path(src).name)
    print(f"done in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()

"""Build lookup-sheet data files for the live formula engine.

The 'all' sheet formulas reference these sheets / lookup tables:

  * Sheet3 (same workbook, full sheet under its original name)
  * Sheet2 (same workbook, small pivot - kept for completeness)
  * 'arival ' (same workbook, columns A:C)
  * ATEMPT (same workbook, columns A:F)
  * [1]Sheet2 (external-link cache, columns M:N and W:X)
  * [3]Sheet3 (external-link cache, columns E:F and AE:AF)
  * [6]Sheet1 (external-link cache, columns A:H - not needed by live formulas)

Each sheet is written as gzip-compressed JSON to data/sheets/ using the sheet's
workbook name (Sheet3.json.gz, Sheet2.json.gz, ATEMPT.json.gz, arival.json.gz).
External-workbook caches are prefixed with the external-link number so their
names do not clash: ext1-Sheet2.json.gz, ext3-Sheet3.json.gz, ext6-Sheet1.json.gz.

JSON layout (one file per sheet):

    {
      "sheet": "Sheet3",
      "workbook": "master hub pn 10-oct-26.xlsx",
      "kind": "internal" | "external-cache",
      "source": "xl/worksheets/sheet25.xml",
      "columns": ["A", "B", ...],          # columns included, in sheet order
      "headers": {"A": "IT", ...},         # row 1 values (if any)
      "rows": [[2, "IT", "Hub Pending", ...], ...]   # [excelRow, ...values]
    }

Usage:
    python scripts/build_sheets.py "E:\\master hub pn 10-oct-26.xlsx"
"""
import gzip
import json
import os
import sys
import time
import zipfile
from datetime import datetime, timezone

from lxml import etree

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

SRC = sys.argv[1] if len(sys.argv) > 1 else r"E:\master hub pn 10-oct-26.xlsx"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "sheets")
WORKBOOK_NAME = os.path.basename(SRC)


def col_to_idx(ref):
    n = 0
    for ch in ref:
        o = ord(ch)
        if 65 <= o <= 90:
            n = n * 26 + (o - 64)
        else:
            break
    return n - 1


def idx_to_col(ci):
    s = ""
    ci += 1
    while ci:
        ci, r = divmod(ci - 1, 26)
        s = chr(65 + r) + s
    return s


def cell_value(cell, sst):
    """Return the displayed raw value of a worksheet cell (string) or None."""
    t = cell.get("t")
    if t == "s":
        v = cell.find(NS + "v")
        if v is None or v.text is None:
            return None
        try:
            return sst[int(v.text)]
        except (ValueError, IndexError):
            return None
    if t == "inlineStr":
        is_el = cell.find(NS + "is")
        return "".join(is_el.itertext()) if is_el is not None else None
    v = cell.find(NS + "v")
    if v is None or v.text is None:
        return None
    if t == "b":
        return "TRUE" if v.text == "1" else "FALSE"
    if t == "e":
        return v.text
    return v.text


def parse_shared_strings(z):
    t0 = time.time()
    sst = []
    with z.open("xl/sharedStrings.xml") as f:
        for event, elem in etree.iterparse(f, events=("end",), tag=NS + "si", recover=True):
            sst.append("".join(elem.itertext()))
            elem.clear()
    print(f"shared strings: {len(sst):,} ({time.time() - t0:.1f}s)", flush=True)
    return sst


def parse_internal_sheet(z, member, sst, wanted_cols=None):
    """Parse an internal worksheet into {row: {colIdx: value}} (non-empty cells only)."""
    rows = {}
    with z.open(member) as f:
        for event, elem in etree.iterparse(f, events=("end",), tag=NS + "row", recover=True, huge_tree=True):
            r = int(elem.get("r"))
            vals = {}
            for cell in elem:
                tag = cell.tag
                if not isinstance(tag, str) or not tag.endswith("}c"):
                    continue
                ci = col_to_idx(cell.get("r"))
                if wanted_cols is not None and ci not in wanted_cols:
                    continue
                val = cell_value(cell, sst)
                if val is not None and val != "":
                    vals[ci] = val
            if vals:
                rows[r] = vals
            elem.clear()
            if elem.getparent() is not None:
                elem.getparent().remove(elem)
    return rows


def parse_external_sheet(z, member, sheet_id, wanted_cols):
    """Parse a sheetData block from an external-link cache file."""
    rows = {}
    with z.open(member) as f:
        for event, elem in etree.iterparse(f, events=("end",), tag=NS + "row", recover=True, huge_tree=True):
            sd = elem.getparent()
            while sd is not None and not (isinstance(sd.tag, str) and sd.tag.endswith("}sheetData")):
                sd = sd.getparent()
            sid = int(sd.get("sheetId")) if sd is not None else -1
            if sid == sheet_id:
                r = int(elem.get("r"))
                vals = {}
                for cell in elem:
                    tag = cell.tag
                    if not isinstance(tag, str) or not tag.endswith("}cell"):
                        continue
                    ci = col_to_idx(cell.get("r"))
                    if ci not in wanted_cols:
                        continue
                    v = cell.find(NS + "v")
                    if v is not None and v.text not in (None, ""):
                        vals[ci] = v.text
                if vals:
                    rows[r] = vals
            elem.clear()
            if elem.getparent() is not None:
                elem.getparent().remove(elem)
    return rows


def sheet_payload(sheet_name, kind, source, rows, wanted_cols=None):
    """Convert {row: {colIdx: value}} into the compact JSON payload."""
    if not rows:
        return {"sheet": sheet_name, "columns": [], "headers": {}, "rows": []}
    all_ci = set()
    for r, vals in rows.items():
        all_ci.update(vals.keys())
    if wanted_cols is not None:
        all_ci &= set(wanted_cols)
    cols = sorted(all_ci)
    headers = {}
    for ci in cols:
        if ci in rows.get(1, {}):
            headers[idx_to_col(ci)] = rows[1][ci]
    data = []
    for r in sorted(rows):
        if r < 2:
            continue
        vals = rows[r]
        row_arr = [r]
        any_val = False
        for ci in cols:
            v = vals.get(ci)
            if v is None:
                v = ""
            else:
                any_val = True
            row_arr.append(v)
        if any_val:
            data.append(row_arr)
    return {
        "sheet": sheet_name,
        "workbook": WORKBOOK_NAME,
        "kind": kind,
        "source": source,
        "columns": [idx_to_col(ci) for ci in cols],
        "headers": headers,
        "rows": data,
    }


def write_gz_json(path, obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with open(path, "wb") as f:
        with gzip.GzipFile(filename="", mode="wb", fileobj=f, compresslevel=9, mtime=0) as gz:
            gz.write(raw)
    return len(raw), os.path.getsize(path)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    t0 = time.time()
    z = zipfile.ZipFile(SRC)
    sst = parse_shared_strings(z)

    manifest_sheets = []

    def add_sheet(file_name, payload, loaded, used_by, note=""):
        path = os.path.join(OUT_DIR, file_name)
        raw_len, gz_len = write_gz_json(path, payload)
        entry = {
            "file": file_name,
            "sheet": payload["sheet"],
            "kind": payload["kind"],
            "source": payload["source"],
            "rows": len(payload["rows"]),
            "columns": payload["columns"],
            "loaded": loaded,
            "usedBy": used_by,
        }
        if note:
            entry["note"] = note
        manifest_sheets.append(entry)
        print(f"  {file_name}: {len(payload['rows']):,} rows x {len(payload['columns'])} cols, "
              f"{raw_len / 1048576:.2f} MB raw -> {gz_len / 1024:.1f} KB gz ({time.time() - t0:.1f}s)", flush=True)

    # ---- internal Sheet3: full sheet under its original workbook name ----
    print("parsing Sheet3 (full)...", flush=True)
    rows = parse_internal_sheet(z, "xl/worksheets/sheet25.xml", sst)
    add_sheet("Sheet3.json.gz", sheet_payload("Sheet3", "internal", "xl/worksheets/sheet25.xml", rows),
              True, ["AD", "AI", "AN", "BB"],
              "Full Sheet3 (all non-empty columns A:AO) under its original workbook name; used by live VLOOKUPs.")

    # ---- internal Sheet2 (pivot, not referenced by live formulas) ----
    print("parsing Sheet2...", flush=True)
    rows = parse_internal_sheet(z, "xl/worksheets/sheet9.xml", sst)
    add_sheet("Sheet2.json.gz", sheet_payload("Sheet2", "internal", "xl/worksheets/sheet9.xml", rows),
              True, [], "Same-workbook Sheet2 pivot (kept for completeness; formulas use [1]Sheet2 cache).")

    # ---- arival (A:C) ----
    print("parsing arival (A:C)...", flush=True)
    rows = parse_internal_sheet(z, "xl/worksheets/sheet16.xml", sst, {0, 1, 2})
    add_sheet("arival.json.gz", sheet_payload("arival ", "internal", "xl/worksheets/sheet16.xml", rows, {0, 1, 2}),
              True, ["AF"], "Same-workbook 'arival ' sheet, columns A:C.")

    # ---- ATEMPT (A:F) ----
    print("parsing ATEMPT (A:F)...", flush=True)
    rows = parse_internal_sheet(z, "xl/worksheets/sheet19.xml", sst, set(range(6)))
    add_sheet("ATEMPT.json.gz", sheet_payload("ATEMPT", "internal", "xl/worksheets/sheet19.xml", rows, set(range(6))),
              True, ["AP"], "Same-workbook ATEMPT sheet, columns A:F.")

    # ---- [1]Sheet2 (external-link cache: M:N, W:X) ----
    print("parsing [1]Sheet2 (M:N, W:X)...", flush=True)
    rows = parse_external_sheet(z, "xl/externalLinks/externalLink1.xml", 4, {12, 13, 22, 23})
    add_sheet("ext1-Sheet2.json.gz", sheet_payload("Sheet2", "external-cache", "xl/externalLinks/externalLink1.xml#sheetId=4", rows),
              True, ["U", "AS"], "Cached external [1]Sheet2, columns M:N (pn days -> format) and W:X (city -> zone).")

    # ---- [3]Sheet3 (external-link cache: E:F, AE:AF) ----
    print("parsing [3]Sheet3 (E:F, AE:AF)...", flush=True)
    rows = parse_external_sheet(z, "xl/externalLinks/externalLink3.xml", 29, {4, 5, 30, 31})
    add_sheet("ext3-Sheet3.json.gz", sheet_payload("Sheet3", "external-cache", "xl/externalLinks/externalLink3.xml#sheetId=29", rows),
              True, ["BH", "AL"], "Cached external [3]Sheet3, columns E:F and AE:AF.")

    # ---- [6]Sheet1 (external-link cache: A:H; not needed for live formulas) ----
    print("parsing [6]Sheet1 (A:H)...", flush=True)
    rows = parse_external_sheet(z, "xl/externalLinks/externalLink6.xml", 0, set(range(8)))
    add_sheet("ext6-Sheet1.json.gz", sheet_payload("Sheet1", "external-cache", "xl/externalLinks/externalLink6.xml#sheetId=0", rows),
              False, ["V (9 stray rows)"], "Cached external [6]Sheet1 (CN -> CourierDate); not loaded by the browser.")

    manifest = {
        "sourceFile": WORKBOOK_NAME,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "note": "Lookup sheets for the live formula engine. Sheet3 is included under its original workbook name. "
                "External caches are prefixed with their external-link number. [2]Data is omitted because its lookup "
                "key column (Status) has zero matches in the 'all' sheet (formula AK resolves to 6 or 10).",
        "sheets": manifest_sheets,
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    print(f"done in {time.time() - t0:.1f}s -> {OUT_DIR}", flush=True)


if __name__ == "__main__":
    main()

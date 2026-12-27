"""Extract 'last activity' sheet from the master Excel workbook.

Usage:
  python scripts/extract_last_activity.py "E:\master hub pn 10-oct-26.xlsx"
"""
import json, re, sys, warnings
from datetime import datetime, timedelta
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

warnings.filterwarnings("ignore")
SRC = sys.argv[1] if len(sys.argv) > 1 else r"E:\master hub pn 10-oct-26.xlsx"
OUT = Path(__file__).resolve().parent.parent / "data" / "last_activity.js"
SHEET_NAME = "last activity"


def clean(v):
    if v is None: return None
    if isinstance(v, str):
        v = v.replace("\ufffd", "").strip()
        return v if v != "" else None
    return v

def excel_date(v):
    try:
        n = float(v)
    except Exception:
        return v
    if 20000 < n < 90000:
        d = datetime(1899, 12, 30) + timedelta(days=int(n))
        frac = n - int(n)
        if frac > 0.0001:
            total_sec = int(round(frac * 86400))
            h, rem = divmod(total_sec, 3600)
            m, s = divmod(rem, 60)
            if h or m or s:
                return d.strftime("%Y-%m-%d %H:%M")
        return d.strftime("%Y-%m-%d")
    return v


def main():
    with zipfile.ZipFile(SRC) as z:
        ss = []
        with z.open("xl/sharedStrings.xml") as f:
            for _, el in ET.iterparse(f, events=("end",)):
                if el.tag.endswith("}si"):
                    ss.append("".join(t.text or "" for t in el.iter() if t.tag.endswith("}t")))
                    el.clear()

        wb = z.read('xl/workbook.xml').decode('utf-8', 'ignore')
        rels = z.read('xl/_rels/workbook.xml.rels').decode('utf-8', 'ignore')
        relmap = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels))
        sheets = re.findall(r'name="([^"]+)"[^>]*r:id="([^"]+)"', wb)
        target = None
        for name, rid in sheets:
            if name.lower().strip() == SHEET_NAME:
                t = relmap[rid].lstrip('/')
                if not t.startswith('xl/'): t = 'xl/' + t
                target = t
                break
        if not target:
            raise SystemExit(f"Sheet not found: {SHEET_NAME}")
        data = z.read(target).decode('utf-8', 'ignore')

    pat_row = re.compile(r'<row\b([^>]*)>(.*?)</row>', re.S)
    pat_cell = re.compile(r'<c\b([^>]*)>(.*?)</c>', re.S)
    headers = []
    rows = []
    for rattrs, rbody in pat_row.findall(data):
        m = re.search(r'r="(\d+)"', rattrs)
        rn = int(m.group(1)) if m else -1
        vals = {}
        for attrs, cbody in pat_cell.findall(rbody):
            refm = re.search(r'r="([A-Z]+)(\d+)"', attrs)
            col = refm.group(1) if refm else "?"
            t = re.search(r't="([^"]+)"', attrs)
            v = re.search(r'<v>(.*?)</v>', cbody, re.S)
            raw = v.group(1) if v else ""
            if t and t.group(1) == "s" and raw.lstrip('-').isdigit():
                idx = int(raw)
                raw = ss[idx] if 0 <= idx < len(ss) else raw
            elif t and t.group(1) == "inlineStr":
                raw = "".join(re.findall(r'<t[^>]*>(.*?)</t>', cbody, re.S))
            raw = clean(raw)
            if raw is not None:
                vals[col] = raw
        if rn == 1:
            cols_sorted = sorted(vals.keys(), key=lambda x: (len(x), x))
            headers = [(c, vals[c]) for c in cols_sorted]
        else:
            if any(v is not None and str(v).strip() != "" for v in vals.values()):
                rows.append({"_row": rn, **vals})

    date_headers = {c for c, name in headers if any(k in str(name).lower() for k in ["date", "activity", "time", "booking", "pick", "arrival", "dispatch", "delivery"])}
    for r in rows:
        for c in date_headers:
            if c in r:
                r[c] = excel_date(r[c])

    cols = [c for c, _ in headers]
    col_names = [name for _, name in headers]
    records = [[r.get(c) for c in cols] for r in rows]
    payload = {
        "sourceFile": Path(SRC).name,
        "sheet": SHEET_NAME,
        "generatedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "columns": cols,
        "columnNames": col_names,
        "rows": records,
        "count": len(records),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("window.HUB_LAST_ACTIVITY = " + json.dumps(payload, ensure_ascii=False) + ";\n", encoding="utf-8")
    print("rows:", len(records), "cols:", len(cols), "->", OUT)


if __name__ == "__main__":
    main()

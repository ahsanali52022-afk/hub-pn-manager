"""Extract Hub PN COD data from the master Excel workbook into small JS data files.

Usage: python scripts/extract_data.py "E:\\master hub pn 10-oct-26.xlsx"
"""
import json
import sys
import warnings
from datetime import datetime, date, timedelta
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore")

SRC = sys.argv[1] if len(sys.argv) > 1 else r"E:\master hub pn 10-oct-26.xlsx"
OUT = Path(__file__).resolve().parent.parent / "data"


def clean(v):
    if v is None:
        return None
    if isinstance(v, datetime):
        if v.hour == 0 and v.minute == 0 and v.second == 0:
            return v.strftime("%Y-%m-%d")
        return v.strftime("%Y-%m-%d %H:%M")
    if isinstance(v, date):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, float) and v.is_integer():
        return int(v)
    if isinstance(v, str):
        v = v.replace("\ufffd", "").strip()
        return v if v != "" else None
    return v


def num(v):
    if isinstance(v, (int, float)):
        return v if not isinstance(v, float) or not v.is_integer() else int(v)
    try:
        s = str(v).replace(",", "").strip()
        f = float(s)
        return int(f) if f.is_integer() else round(f, 2)
    except Exception:
        return 0


def excel_serial_to_date(v):
    """Convert an Excel date serial (e.g. 45174) to YYYY-MM-DD."""
    try:
        n = float(v)
    except Exception:
        return clean(v)
    if n < 20000 or n > 80000:
        return clean(v)
    d = datetime(1899, 12, 30) + timedelta(days=int(n))
    return d.strftime("%Y-%m-%d")


def acc_to_str(v):
    """Company account numbers often arrive as Excel dates; keep as YYYYMMDD digits."""
    if v is None:
        return None
    if isinstance(v, (datetime, date)):
        return v.strftime("%Y%m%d")
    if isinstance(v, str) and len(v) >= 10 and v[4] == "-" and v[7] == "-":
        return v[:10].replace("-", "")
    return clean(v)


def main():
    wb = openpyxl.load_workbook(SRC, read_only=True, data_only=True)

    # ---------- hub pn data (two pivots side by side) ----------
    ws = wb["hub pn data"]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]

    header_idx = next(i for i, r in enumerate(rows) if any(str(c).strip() == "Row Labels" for c in r if c is not None))
    header = rows[header_idx]
    label_cols = [j for j, c in enumerate(header) if c is not None and str(c).strip() == "Row Labels"]
    summaries = []
    for k, start in enumerate(label_cols):
        end = label_cols[k + 1] if k + 1 < len(label_cols) else len(header)
        cols = []
        for j in range(start + 1, end):
            c = header[j]
            if c is None:
                continue
            cols.append((j, str(clean(c))))
        data = []
        grand = None
        for r in rows[header_idx + 1:]:
            if start >= len(r) or r[start] is None:
                continue
            label = str(clean(r[start])).strip()
            if not label:
                continue
            vals = {name: (num(r[j]) if j < len(r) else 0) for j, name in cols}
            if label.lower() == "grand total":
                grand = {"hub": "Grand Total", **vals}
            elif all(v == 0 for v in vals.values()):
                continue
            else:
                data.append({"hub": label, **vals})
        summaries.append({"columns": [name for _, name in cols], "rows": data, "grandTotal": grand})

    months = [c for c in summaries[0]["columns"] if c != "Grand Total"]
    statuses = [c for c in summaries[1]["columns"] if c != "Grand Total"]
    top_hubs = sorted(summaries[0]["rows"], key=lambda x: x.get("Grand Total", 0), reverse=True)

    # ---------- refresh sheet: full CN-level records ----------
    raw_map = {}  # cn -> dict

    def blank_record(cn):
        return {
            "id": cn, "sr": None, "cn": cn, "origin": None, "destination": None,
            "bookingDate": None, "amount": None, "depositReceived": None,
            "companyAcc": None, "client": None, "brand": None, "status": None,
            "finalStatus": None, "pickDate": None, "pickMonth": None, "year": None,
            "ageing": None, "pnAging": None, "type": None,
            "source": None,
        }

    ws_r = wb["refresh"]
    rrows = list(ws_r.iter_rows(values_only=True))
    for r in rrows[1:]:
        if len(r) < 2:
            continue
        cn = clean(r[1])
        if not cn or str(cn).lower() in ("cn#", "cn"):
            continue
        cn = str(cn).strip().rstrip(",")
        rec = blank_record(cn)
        rec.update({
            "sr": num(clean(r[0])) if len(r) > 0 else None,
            "origin": clean(r[3]) if len(r) > 3 else None,
            "destination": clean(r[4]) if len(r) > 4 else None,
            "bookingDate": clean(r[5]) if len(r) > 5 else None,
            "amount": num(clean(r[6])) if len(r) > 6 and r[6] not in (None, "") else None,
            "depositReceived": clean(r[7]) if len(r) > 7 else None,
            "companyAcc": acc_to_str(r[8]) if len(r) > 8 else None,
            "client": clean(r[9]) if len(r) > 9 else None,
            "brand": clean(r[10]) if len(r) > 10 else None,
            "status": clean(r[11]) if len(r) > 11 else None,
            "pickDate": excel_serial_to_date(r[12]) if len(r) > 12 else None,
            "pickMonth": clean(r[13]) if len(r) > 13 else None,
            "year": str(clean(r[14])) if len(r) > 14 and clean(r[14]) is not None else None,
            "ageing": num(clean(r[15])) if len(r) > 15 and r[15] not in (None, "") else None,
            "pnAging": clean(r[16]) if len(r) > 16 else None,
            "type": clean(r[19]) if len(r) > 19 else None,
            "source": "refresh",
        })
        raw_map[cn] = rec

    # ---------- master data sheet: small sample with extra status info ----------
    ws_m = wb["master data"]
    mrows = [list(r) for r in ws_m.iter_rows(values_only=True)]
    master_map = {
        0: "sr", 3: "origin", 4: "destination", 5: "bookingDate", 6: "amount",
        7: "depositReceived", 9: "brand", 10: "status", 11: "finalStatus",
        12: "pickDate", 13: "pickMonth", 14: "year", 15: "ageing",
        18: "city", 19: "type", 20: "courierCode", 21: "courier", 22: "bagNo",
        23: "remarks", 24: "remarks2", 25: "finalRemarks",
    }
    master_added = 0
    for r in mrows[1:]:
        if len(r) < 2:
            continue
        cn = clean(r[1])
        if not cn:
            continue
        cn = str(cn).strip().rstrip(",")
        if cn in raw_map:
            rec = raw_map[cn]
        else:
            rec = blank_record(cn)
            rec["source"] = "master"
            raw_map[cn] = rec
            master_added += 1
        for idx, key in master_map.items():
            val = clean(r[idx]) if idx < len(r) else None
            if val is None:
                continue
            if key in ("amount", "ageing", "sr"):
                rec[key] = num(val)
            elif key == "year":
                rec[key] = str(val)
            else:
                rec[key] = val

    records = list(raw_map.values())
    # sort by sr descending (newest first), blanks last
    records.sort(key=lambda x: (x["sr"] is not None, x["sr"] or 0), reverse=True)

    # ---------- extras ----------
    meta = {
        "sourceFile": Path(SRC).name,
        "generatedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "months": months,
        "statuses": statuses,
        "hubs": top_hubs,
        "statusColumns": summaries[1]["columns"],
        "statusesByHub": summaries[1]["rows"],
        "grandTotals": {
            "monthly": summaries[0]["grandTotal"],
            "status": summaries[1]["grandTotal"],
        },
        "recordCount": len(records),
        "recordYearRange": sorted({r["year"] for r in records if r.get("year")}),
    }

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "summary.js").write_text(
        "window.HUB_SUMMARY = " + json.dumps(meta, ensure_ascii=False) + ";\n", encoding="utf-8"
    )

    cols = ["cn", "sr", "origin", "destination", "bookingDate", "amount", "depositReceived",
            "companyAcc", "client", "brand", "status", "finalStatus", "pickDate", "pickMonth",
            "year", "ageing", "pnAging", "type", "city", "courierCode", "courier", "bagNo",
            "remarks", "remarks2", "finalRemarks"]
    compact_rows = [[rec.get(c) for c in cols] for rec in records]
    (OUT / "records.js").write_text(
        "window.HUB_RECORDS_RAW = {\n  cols: " + json.dumps(cols) + ",\n  rows: " + json.dumps(compact_rows, ensure_ascii=False) + "\n};\n",
        encoding="utf-8",
    )

    (OUT / "summary.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print("months:", len(months), months)
    print("hubs:", len(meta["hubs"]), "statuses:", len(statuses), statuses)
    print("monthly grand total:", summaries[0]["grandTotal"])
    print("status grand total:", summaries[1]["grandTotal"])
    print("records:", len(records), "(from refresh:", len(raw_map) - master_added, "+ master-only:", master_added, ")")
    size = (OUT / "records.js").stat().st_size
    print("records.js size: %.2f MB" % (size / 1024 / 1024))


if __name__ == "__main__":
    main()

"""Extract 'last activity' sheet from the master Excel workbook.

Usage:
  python scripts/extract_last_activity.py "E:\master hub pn 10-oct-26.xlsx"
"""
import zipfile, re, json, sys, warnings, xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

warnings.filterwarnings("ignore")
SRC = sys.argv[1] if len(sys.argv) > 1 else r"E:\master hub pn 10-oct-26.xlsx"
OUT = Path(__file__).resolve().parent.parent / "data" / "last_activity.js"

def clean(v):
    if v is None: return None
    if isinstance(v, str):
        v = v.replace('\ufffd', '').strip()
        return v if v != '' else None
    return v

with zipfile.ZipFile(SRC) as z:
    ss = []
    with z.open('xl/sharedStrings.xml') as f:
        for _, el in ET.iterparse(f, events=('end',)):
            if el.tag.endswith('}si'):
                ss.append(''.join(t.text or '' for t in el.iter() if t.tag.endswith('}t')))
                el.clear()
    wb = z.read('xl/workbook.xml').decode('utf-8', 'ignore')
    rels = z.read('xl/_rels/workbook.xml.rels').decode('utf-8', 'ignore')
    relmap = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels))
    sheets = re.findall(r'name="([^"]+)"[^>]*r:id="([^"]+)"', wb)
    target = None
    for name, rid in sheets:
        if name.lower().strip() == 'last activity':
            t = relmap[rid].lstrip('/')
            if not t.startswith('xl/'):
                t = 'xl/' + t
            target = t
            break
    data = z.read(target).decode('utf-8', 'ignore')

pat_row = re.compile(r'<row\b([^>]*)>(.*?)</row>', re.S)
pat_cell = re.compile(r'<c\b([^>]*)>(.*?)</c>', re.S)
rows = []
all_cols = set()
for rattrs, rbody in pat_row.findall(data):
    m = re.search(r'r="(\d+)"', rattrs)
    rn = int(m.group(1)) if m else -1
    vals = {}
    for attrs, cbody in pat_cell.findall(rbody):
        refm = re.search(r'r="([A-Z]+)(\d+)"', attrs)
        col = refm.group(1) if refm else '?'
        t = re.search(r't="([^"]+)"', attrs)
        v = re.search(r'<v>(.*?)</v>', cbody, re.S)
        raw = v.group(1) if v else ''
        if t and t.group(1) == 's' and raw.lstrip('-').isdigit():
            idx = int(raw)
            raw = ss[idx] if 0 <= idx < len(ss) else raw
        elif t and t.group(1) == 'inlineStr':
            raw = ''.join(re.findall(r'<t[^>]*>(.*?)</t>', cbody, re.S))
        raw = clean(raw)
        if raw is not None:
            vals[col] = raw
            all_cols.add(col)
    if any(v is not None and str(v).strip() != '' for v in vals.values()):
        rows.append({'_row': rn, **vals})

def col_num(c):
    n = 0
    for ch in c:
        n = n * 26 + (ord(ch) - 64)
    return n

def col_letter(n):
    s = ''
    while n > 0:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s

max_col = max(all_cols, key=col_num)
cols = [col_letter(i) for i in range(1, col_num(max_col) + 1)]
last = 0
for i, c in enumerate(cols):
    if any(r.get(c) not in (None, '') for r in rows):
        last = i
cols = cols[:last + 1]
records = [[r.get(c) for c in cols] for r in rows]

# Normalize pivot: some rows put Grand Total in col K (#N/A) when #N/A is empty.
# Detect by checking if last col is empty but second-last equals sum of B..J.
if len(cols) >= 12:
    # assume cols like A..K,L where K='#N/A', L='Grand Total' based on header row
    header_row = None
    for rec in records:
        if str(rec[0]).strip().lower() == 'row labels':
            header_row = rec
            break
    if header_row:
        # find Grand Total and #N/A column indexes
        gt_idx = None
        na_idx = None
        for i, h in enumerate(header_row):
            hl = str(h).strip().lower()
            if hl == 'grand total': gt_idx = i
            if hl == '#n/a': na_idx = i
        if gt_idx is not None and na_idx is not None:
            for rec in records:
                label = str(rec[0]).strip().lower()
                if label in ('row labels', 'count of cn', 'status', ''):
                    continue
                if rec[gt_idx] in (None, '') and rec[na_idx] not in (None, ''):
                    # check if na_idx value looks like grand total (sum of numeric buckets)
                    nums = []
                    for i in range(1, na_idx):
                        v = rec[i]
                        try:
                            nums.append(float(str(v).replace(',', '')))
                        except Exception:
                            pass
                    try:
                        na_val = float(str(rec[na_idx]).replace(',', ''))
                    except Exception:
                        na_val = None
                    if na_val is not None and nums and abs(sum(nums) - na_val) < 0.01:
                        rec[gt_idx] = rec[na_idx]
                        rec[na_idx] = None

payload = {
    "sourceFile": "master hub pn 10-oct-26.xlsx",
    "sheet": "last activity",
    "generatedAt": datetime.now().strftime('%Y-%m-%d %H:%M'),
    "columns": cols,
    "columnNames": cols,
    "rows": records,
    "count": len(records),
}
with open(OUT, 'w', encoding='utf-8') as f:
    f.write('window.HUB_LAST_ACTIVITY = ' + json.dumps(payload, ensure_ascii=False) + ';\n')
print('cols', cols)
print('rows:', len(records), '->', OUT)
for r in records[:8]:
    print(r)



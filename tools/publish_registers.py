"""Builds the 4 Amunet II consumption registers from the live database and uploads them to
OneDrive (Registers folder) through the Worker. Runs in GitHub Actions after every entry/review,
hourly as a safety net, or by hand:

    API_URL=https://amn2-api.xxx.workers.dev ADMIN_KEY=... python3 publish_registers.py
    python3 publish_registers.py --out ./local_copy        (build only, no upload)

Layout follows the previous project registers (Aqua / Southwind):
  Summary          "Consumption Register - <Company>" blocks, months across
  <company> sheets Date | Consumption (L) | Serial No | Hyper Link | ... one per company
  All Entries      every field incl. env review – the audit trail
  Read Me
Values are written (no formulas): the files are regenerated from the database each time,
so NOBODY should edit them – review happens on the review page.
"""
import io, json, os, sys, datetime, urllib.request, urllib.parse
from collections import defaultdict
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter as L

API = os.environ.get("API_URL", "").rstrip("/")
KEY = os.environ.get("ADMIN_KEY", "")
OUT = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else None

FILES = {"DSL": "AMN2_Diesel_Consumption_Register.xlsx", "DRW": "AMN2_Drinking_Water_Consumption_Register.xlsx",
         "CNW": "AMN2_Construction_Water_Consumption_Register.xlsx", "TLW": "AMN2_Toilet_Water_Consumption_Register.xlsx"}
TITLE = {"DSL": "Diesel Consumption Register", "DRW": "Drinking (Potable) Water Consumption Register",
         "CNW": "Construction Water Consumption Register", "TLW": "Toilet Water Consumption Register"}
ROWLABEL = {"DRW": "Drinking (potable) water", "CNW": "Non-potable water – construction use", "TLW": "Non-potable water – toilets"}
COLOUR = {"DSL": "B45309", "DRW": "0369A1", "CNW": "4D7C0F", "TLW": "7C3AED"}
DIESEL_DENSITY = float(os.environ.get("DIESEL_DENSITY", "0.845"))  # kg/L – ASSUMPTION
BRAND, RED, GREY = "0050A0", "C8204F", "F3F6F5"
H = Font(bold=True, color="FFFFFF"); B = Font(bold=True)
fill = lambda c: PatternFill("solid", fgColor=c)
STRIKE = Font(color="912018", strike=True)
LINK = Font(color="0563C1", underline="single")


def api(method, path, data=None, headers=None):
    req = urllib.request.Request(API + path, method=method, data=data, headers={"Authorization": f"Bearer {KEY}", **(headers or {})})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read() or b"{}")


def banner(ws, text, sub, span, colour):
    ws["A1"] = text; ws["A1"].font = Font(bold=True, size=14, color="FFFFFF")
    ws["A2"] = sub; ws["A2"].font = Font(size=9, color="FFFFFF")
    for r in (1, 2):
        for c in range(1, span + 1): ws.cell(r, c).fill = fill(colour)


def months_span(entries):
    if not entries: today = datetime.date.today(); return [datetime.date(today.year, 1, 1)]
    first = min(e["entry_date"] for e in entries); last = max(e["entry_date"] for e in entries)
    y, m = int(first[:4]), 1                       # start at January of the first year, like the old registers
    ly, lm = int(last[:4]), 12
    out = []
    while (y, m) <= (ly, lm):
        out.append(datetime.date(y, m, 1)); m += 1
        if m == 13: y, m = y + 1, 1
    return out


def sheet_name(name, used):
    n = "".join(ch for ch in name if ch not in '[]:*?/\\')[:28].strip() or "Company"
    base, i = n, 2
    while n.lower() in used: n = f"{base[:25]} {i}"; i += 1
    used.add(n.lower()); return n


def build(code, stream, companies, entries, generated):
    colour = COLOUR[code]
    is_diesel = code == "DSL"
    f = 1 if stream["stdUnit"] == "L" else 1000                 # -> litres for company sheets
    to_m3 = 0.001 if stream["stdUnit"] == "L" else 1
    valid = [e for e in entries if e.get("review_status") != "Rejected"]
    months = months_span(entries)
    by_co = defaultdict(list)
    for e in entries: by_co[e["company_code"]].append(e)
    cos = [c for c in companies if c["active"] or by_co.get(c["code"])]
    wb = Workbook(); s = wb.active; s.title = "Summary"

    # ---------------- Summary (old-register style blocks)
    n = len(months)
    banner(s, f"AMUNET II WIND FARM – {TITLE[code].upper()}", f"Generated {generated} (Cairo) from the consumption system · Rejected entries excluded · do not edit – regenerated automatically", n + 3, colour)
    s.column_dimensions["A"].width = 36; s.column_dimensions["B"].width = 2
    for i in range(n): s.column_dimensions[L(3 + i)].width = 9.5
    s.column_dimensions[L(3 + n)].width = 12
    lines = ([("Diesel (L)", 1, "#,##0"), ("Diesel (m³)", 0.001, "#,##0.###"), ("Diesel (tonnes)", DIESEL_DENSITY / 1000, "#,##0.###")]
             if is_diesel else [(f"{ROWLABEL[code]} (m³)", 1, "#,##0.###")])
    r = 4
    if is_diesel:
        s.cell(r, 1, f"Diesel tonnes use density {DIESEL_DENSITY} kg/L (assumption – replace with supplier spec). L ÷ 1000 = m³, not tonnes.").font = Font(italic=True, size=9, color="912018")
        r += 1
    grand = [[0.0] * n for _ in lines]
    grand_n = [0] * n
    for c in cos:
        r += 1
        s.cell(r, 1, f"Consumption Register - {c['name']}").font = Font(bold=True, size=12, color=BRAND)
        if not c["active"]: s.cell(r, 3, "(inactive)").font = Font(italic=True, color="912018")
        for i, m in enumerate(months):
            if i == 0 or m.month == 1: s.cell(r + 1, 3 + i, m.year).font = B
            mc = s.cell(r + 2, 3 + i, m.strftime("%b")); mc.font = H; mc.fill = fill(BRAND); mc.alignment = Alignment(horizontal="center")
        t = s.cell(r + 2, 3 + n, "Total"); t.font = H; t.fill = fill(RED)
        sums = defaultdict(float); cnt = defaultdict(int)
        for e in by_co.get(c["code"], []):
            if e.get("review_status") == "Rejected": continue
            k = e["entry_date"][:7]; sums[k] += e["qty_std"]; cnt[k] += 1
        for j, (lbl, mult, fmt) in enumerate(lines + [("No. of deliveries", None, "0")]):
            rr = r + 3 + j
            s.cell(rr, 1, lbl).font = B if mult else Font(italic=True)
            tot = 0
            for i, m in enumerate(months):
                k = m.strftime("%Y-%m")
                v = sums[k] * mult if mult else cnt[k]
                cell = s.cell(rr, 3 + i, round(v, 4)); cell.number_format = fmt
                if j == 0: cell.fill = fill(GREY)
                tot += v
                if mult: grand[j][i] += v
                else: grand_n[i] += v
            tc = s.cell(rr, 3 + n, round(tot, 4)); tc.number_format = fmt; tc.font = B
        r += 3 + len(lines) + 1
    r += 1
    s.cell(r, 1, "PROJECT TOTAL (all companies)").font = Font(bold=True, size=12, color=RED)
    for i, m in enumerate(months):
        mc = s.cell(r + 1, 3 + i, m.strftime("%b %y")); mc.font = H; mc.fill = fill(RED)
    for j, (lbl, mult, fmt) in enumerate(lines):
        rr = r + 2 + j; s.cell(rr, 1, lbl).font = B
        for i in range(n): s.cell(rr, 3 + i, round(grand[j][i], 4)).number_format = fmt
        s.cell(rr, 3 + n, round(sum(grand[j]), 4)).number_format = fmt
    s.freeze_panes = "C4"; s.sheet_view.zoomScale = 85

    # ---------------- company sheets (old style: Date | Consumption | Serial No | Hyper Link)
    used = {"summary", "all entries", "read me"}
    for c in cos:
        ws = wb.create_sheet(sheet_name(c["name"], used)); ws.sheet_properties.tabColor = colour
        heads = [("Date", 12), ("Consumption (L)", 16), ("Serial No", 16), ("Hyper Link", 15), ("Submitted By", 20), ("Review Status", 14), ("Invoice No", 14), ("Truck Plate", 13), ("Driver Name", 18), ("Review Comments", 30)]
        for i, (h, w) in enumerate(heads, 1):
            cell = ws.cell(1, i, h); cell.font = H; cell.fill = fill(BRAND); ws.column_dimensions[L(i)].width = w
        ws["A2"] = f"{c['name']} ({c['code']}) – {stream['name']}"; ws["A2"].font = B
        r = 3; cur = None; month_rows = []
        for e in sorted(by_co.get(c["code"], []), key=lambda x: (x["entry_date"], x["serial_no"])):
            mk = e["entry_date"][:7]
            if mk != cur:
                if cur: r = month_total(ws, r, month_rows, cur); month_rows = []
                cur = mk; r += 1
                ws.cell(r, 1, datetime.date(int(mk[:4]), int(mk[5:]), 1).strftime("%B %Y")).font = Font(bold=True, color=BRAND)
                r += 1
            d = datetime.date.fromisoformat(e["entry_date"])
            vals = [d, round(e["qty_std"] * f, 3), e["serial_no"], "Open invoice" if e.get("invoice_link") else "(no link)", e["submitter_name"],
                    e.get("review_status") or "Pending", e.get("invoice_no"), e.get("truck_plate"), e.get("driver_name"), e.get("review_comments")]
            for i, v in enumerate(vals, 1): ws.cell(r, i, v)
            ws.cell(r, 1).number_format = "dd/mm/yyyy"; ws.cell(r, 2).number_format = "#,##0.##"
            if e.get("invoice_link"): ws.cell(r, 4).hyperlink = e["invoice_link"]; ws.cell(r, 4).font = LINK
            if e.get("review_status") == "Rejected":
                for i in (1, 2, 3, 5, 6): ws.cell(r, i).font = STRIKE
            else: month_rows.append(r)
            r += 1
        if cur: month_total(ws, r, month_rows, cur)
        if not by_co.get(c["code"]): ws.cell(4, 1, "No entries yet.").font = Font(italic=True, color="5B6B67")
        ws.freeze_panes = "A2"

    # ---------------- All entries (audit trail)
    a = wb.create_sheet("All Entries")
    cols = [("Serial No", "serial_no", 15), ("Ref ID", "ref_id", 28), ("Entry Date", "entry_date", 11), ("Company", "company_name", 22), ("Company Code", "company_code", 9),
            ("Quantity", "qty", 10), ("Unit", "unit", 6), (f"Register Qty ({stream['stdUnit']})", "qty_std", 12), ("Details", "details", 28), ("Submitted By", "submitter_name", 18),
            ("Position", "position", 14), ("Phone", "phone", 13), ("Remarks", "remarks", 26), ("Invoice Link", "invoice_link", 14), ("Supporting Files", "files", 10),
            ("OneDrive Folder", "folder_path", 44), ("Submitted (UTC)", "submitted_at", 18), ("Invoice No", "invoice_no", 14), ("Truck Plate", "truck_plate", 12),
            ("Driver Name", "driver_name", 16), ("Review Status", "review_status", 13), ("Reviewed By", "reviewed_by", 14), ("Review Date", "review_date", 11), ("Review Comments", "review_comments", 28)]
    for i, (h, _, w) in enumerate(cols, 1):
        cell = a.cell(1, i, h); cell.font = H; cell.fill = fill(BRAND); a.column_dimensions[L(i)].width = w
    for r, e in enumerate(entries, 2):
        for i, (_, k, _) in enumerate(cols, 1):
            v = e.get(k)
            if k == "details": v = "; ".join(f"{kk}: {vv}" for kk, vv in (v or {}).items())
            elif k == "files": v = max(0, len(v or []) - 1)
            elif k == "invoice_link": v = "Open" if v else ""
            elif k == "entry_date": v = datetime.date.fromisoformat(v)
            elif k == "submitted_at" and v: v = v[:16].replace("T", " ")
            cell = a.cell(r, i, v)
            if k == "invoice_link" and e.get("invoice_link"): cell.hyperlink = e["invoice_link"]; cell.font = LINK
            if k == "entry_date": cell.number_format = "dd/mm/yyyy"
        if e.get("review_status") == "Rejected":
            for i in range(1, len(cols) + 1): a.cell(r, i).fill = fill("FEE4E2")
    a.auto_filter.ref = f"A1:{L(len(cols))}{max(2, len(entries) + 1)}"; a.freeze_panes = "C2"

    # ---------------- Read me
    rm = wb.create_sheet("Read Me")
    banner(rm, "How this register works", "Amunet II E&S consumption monitoring – IFC PS3 / EBRD PR3 resource efficiency; LESA sampling.", 2, colour)
    notes = [("Generated", f"{generated} (Cairo) – rebuilt automatically after every new entry or review. Do not edit this file: changes are overwritten. Review on the review page."),
             ("Source", "Each row = one invoice/manifest submitted through the Amunet II consumption form. The original document is in OneDrive under <company>/<stream>/<year>/<MM - Month>/ and opens from 'Open invoice'."),
             ("Serial No", "yyyy-MMdd-NN (delivery date + running number per company in this register). The same serial starts the invoice file name in OneDrive."),
             ("Review", "Env team checks each invoice (invoice no., date, truck no., driver, quantity, receiver signature). Verified = complete; Rejected = incomplete or wrong (company re-submits). Rejected rows stay visible, struck through, and are excluded from all totals."),
             ("Units", "Company sheets in litres; Summary in m³ (water) or L / m³ / tonnes (diesel)."),
             ("Sampling", "Choose a company sheet and month, pick rows, open the invoice. 'All Entries' can be filtered by any column.")]
    for r, (k, v) in enumerate(notes, 4):
        rm.cell(r, 1, k).font = B; rm.cell(r, 2, v).alignment = Alignment(wrap_text=True, vertical="top")
    rm.column_dimensions["A"].width = 16; rm.column_dimensions["B"].width = 110
    bio = io.BytesIO(); wb.save(bio); return bio.getvalue()


def month_total(ws, r, rows, mk):
    c = ws.cell(r, 1, "Sum (L)"); c.font = B
    t = ws.cell(r, 2, f"=SUM({','.join(f'B{x}' for x in rows)})" if rows else 0); t.font = B; t.number_format = "#,##0.##"
    t.fill = fill(GREY); c.fill = fill(GREY)
    return r + 1


def main():
    if not API or not KEY: sys.exit("Set API_URL and ADMIN_KEY")
    data = api("GET", "/admin/export")
    generated = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)).strftime("%Y-%m-%d %H:%M")
    for code, stream in data["streams"].items():
        entries = [e for e in data["entries"] if e["stream_code"] == code]
        content = build(code, stream, data["companies"], entries, generated)
        name = FILES[code]
        if OUT:
            os.makedirs(OUT, exist_ok=True); open(os.path.join(OUT, name), "wb").write(content); print("built", name, len(entries), "entries")
        else:
            res = api("PUT", "/admin/register/" + urllib.parse.quote(name), content, {"Content-Type": "application/octet-stream", "Content-Length": str(len(content))})
            print("uploaded", name, len(entries), "entries", res)


if __name__ == "__main__":
    main()

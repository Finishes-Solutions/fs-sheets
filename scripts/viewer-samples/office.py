"""v0.15 viewer: realistic Office and image samples for developing the file viewer (dev only).
Needs python-docx, python-pptx, openpyxl and Pillow:  pip install python-docx python-pptx openpyxl pillow
Usage: python3 office.py <out-dir>"""
import datetime as dt
import io
import random
import re
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def font(size):
    for p in ["/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]:
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            pass
    return ImageFont.load_default()


def site_photo(w, h, seed=1):
    """A soft, photo-like construction scene (sky, building, scaffold) so zoom has detail to look at."""
    random.seed(seed)
    img = Image.new("RGB", (w, h))
    px = ImageDraw.Draw(img)
    for y in range(h):
        t = y / h
        px.line([(0, y), (w, y)], fill=(int(120 + 90 * t), int(160 + 70 * t), int(205 + 40 * t)))
    px.rectangle([0, int(h * .72), w, h], fill=(122, 112, 98))
    for _ in range(int(w * h / 4000)):
        x, y = random.randrange(w), random.randrange(int(h * .72), h)
        c = random.randint(90, 150)
        px.point((x, y), fill=(c, c - 8, c - 20))
    bx0, bx1, by0 = int(w * .18), int(w * .78), int(h * .22)
    px.rectangle([bx0, by0, bx1, int(h * .74)], fill=(196, 190, 180))
    cols, rows = 14, 9
    for r in range(rows):
        for c in range(cols):
            x = bx0 + (bx1 - bx0) * (c + .2) / cols
            y = by0 + (h * .5) * (r + .2) / rows
            px.rectangle([x, y, x + (bx1 - bx0) / cols * .6, y + h * .5 / rows * .55], fill=(70 + r * 6, 90 + r * 5, 110 + c * 3))
    step = max(8, w // 60)
    for x in range(bx1, int(w * .92), step):
        px.line([(x, by0 - h * .05), (x, h * .74)], fill=(60, 60, 60), width=max(1, w // 1200))
    for y in range(int(by0 - h * .05), int(h * .74), step * 2):
        px.line([(bx1, y), (w * .92, y)], fill=(60, 60, 60), width=max(1, w // 1500))
    px.line([(w * .1, h * .72), (w * .1, h * .08)], fill=(230, 180, 40), width=max(2, w // 300))
    px.line([(w * .02, h * .1), (w * .6, h * .1)], fill=(230, 180, 40), width=max(2, w // 400))
    px.text((bx0 + 10, int(h * .76)), "Level 4 slab pour - Grid C-F - 2026-11-18", fill=(250, 250, 250), font=font(max(14, w // 60)))
    return img.filter(ImageFilter.GaussianBlur(radius=max(0.4, w / 6000)))


def img_bytes(img, fmt="JPEG"):
    b = io.BytesIO()
    img.save(b, fmt)
    return b.getvalue()


# ---- images ----
site_photo(1600, 1000, 2).save(out / "level-4-slab-pour.png", optimize=True)
site_photo(6000, 4000, 3).save(out / "north-elevation-6000px.jpg", quality=88, progressive=True)

# ---- docx ----
from docx import Document
from docx.shared import Inches

doc = Document()
doc.add_heading("Daily Site Report", 0)
p = doc.add_paragraph("Project: Harbor View Residences · Report #148 · Wednesday, 18 November 2026")
p.runs[0].italic = True
doc.add_heading("1. Summary", level=1)
para = doc.add_paragraph("Concrete pour for the Level 4 slab (grids C–F) completed at 14:20. Weather was dry with light wind; "
                         "the pump truck arrived 25 minutes late, which pushed finishing into the afternoon. ")
para.add_run("No safety incidents were recorded.").bold = True
doc.add_heading("2. Work completed", level=1)
for t in ["Level 4 slab pour, 182 m³, grids C–F", "Stair core B formwork stripped and inspected", "MEP rough-in inspection passed on Level 2", "Window delivery for north elevation received (64 units)"]:
    doc.add_paragraph(t, style="List Bullet")
doc.add_heading("3. Labour on site", level=1)
table = doc.add_table(rows=1, cols=4)
table.style = "Table Grid"
for i, h in enumerate(["Trade", "Company", "Workers", "Hours"]):
    table.rows[0].cells[i].text = h
for row in [("Concrete", "Bayline Concrete", "14", "112"), ("Formwork", "Apex Forming", "9", "72"), ("Electrical", "Volt Partners", "6", "48"), ("Plumbing", "Northside Mechanical", "4", "30"), ("General labour", "Harbor GC", "8", "64")]:
    cells = table.add_row().cells
    for i, v in enumerate(row):
        cells[i].text = v
doc.add_heading("4. Photos", level=1)
doc.add_picture(io.BytesIO(img_bytes(site_photo(1200, 750, 5))), width=Inches(5.8))
cap = doc.add_paragraph("Figure 1. Slab finishing on grid D, looking north.")
cap.runs[0].italic = True
doc.add_heading("5. Issues and next steps", level=1)
doc.add_heading("Open issues", level=2)
for t in ["Pump truck delay: request 06:30 arrival for Level 5.", "RFI-212: confirm embed plate spacing at grid E/4.", "Two damaged window frames to be returned to supplier."]:
    doc.add_paragraph(t, style="List Number")
doc.add_heading("Tomorrow", level=2)
doc.add_paragraph("Curing and moisture checks on Level 4; start Level 5 column rebar; crane inspection 08:00.")
doc.add_paragraph("Reported by M. Alvarez, Site Superintendent.", style="Quote")
doc.save(out / "daily-site-report.docx")

# ---- pptx ----
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as PC
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches as PI
from pptx.util import Pt as PP

prs = Presentation()  # the default 4:3 template, so its placeholders sit where PowerPoint puts them
s = prs.slides.add_slide(prs.slide_layouts[0])
s.shapes.title.text = "Harbor View Residences"
s.placeholders[1].text = "Monthly progress review · November 2026"
s = prs.slides.add_slide(prs.slide_layouts[1])
s.shapes.title.text = "Highlights"
body = s.placeholders[1].text_frame
body.text = "Structure topped out to Level 4 (on schedule)"
for t, lvl in [("182 m³ poured this week", 1), ("Envelope: north elevation windows delivered", 0), ("Budget: 2.1% under forecast", 0), ("Contingency drawdown at 38%", 1)]:
    pp = body.add_paragraph()
    pp.text = t
    pp.level = lvl
s = prs.slides.add_slide(prs.slide_layouts[5])
s.shapes.title.text = "Schedule by phase"
rows = [("Phase", "Planned", "Actual", "Status"), ("Foundations", "Jun 30", "Jul 4", "Done"), ("Structure L1–L4", "Nov 20", "Nov 18", "Done"), ("Structure L5–L8", "Feb 15", "—", "In progress"), ("Envelope", "Apr 30", "—", "Not started")]
tbl = s.shapes.add_table(len(rows), 4, PI(0.5), PI(1.8), PI(9), PI(3.2)).table
for r, row in enumerate(rows):
    for c, v in enumerate(row):
        tbl.cell(r, c).text = v
s = prs.slides.add_slide(prs.slide_layouts[5])
s.shapes.title.text = "Site photo and key risks"
s.shapes.add_picture(io.BytesIO(img_bytes(site_photo(1200, 750, 9))), PI(0.4), PI(1.8), width=PI(5))
box = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, PI(5.7), PI(1.8), PI(3.9), PI(3.1))
box.fill.solid()
box.fill.fore_color.rgb = PC(0x26, 0x26, 0x26)
box.line.fill.background()
tf = box.text_frame
tf.word_wrap = True
tf.text = "Key risks"
tf.paragraphs[0].runs[0].font.bold = True
tf.paragraphs[0].runs[0].font.size = PP(24)
tf.paragraphs[0].runs[0].font.color.rgb = PC(255, 255, 255)
for t in ["Crane availability in January", "Window lead times (12 weeks)", "Winter concrete curing"]:
    pp = tf.add_paragraph()
    pp.text = "• " + t
    pp.runs[0].font.size = PP(16)
    pp.runs[0].font.color.rgb = PC(0xE5, 0xE5, 0xE5)
s = prs.slides.add_slide(prs.slide_layouts[5])
s.shapes.title.text = "Cost to date (USD thousands)"
cd = CategoryChartData()
cd.categories = ["Jul", "Aug", "Sep", "Oct", "Nov"]
cd.add_series("Actual", (820, 1340, 1910, 2480, 3120))
s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, PI(0.6), PI(1.7), PI(8.8), PI(5.2), cd)
s = prs.slides.add_slide(prs.slide_layouts[1])
s.shapes.title.text = "Next month"
body = s.placeholders[1].text_frame
body.text = "Pour Levels 5 and 6"
for t in ["Begin curtain wall installation on north face", "Close out RFI-212 and RFI-215", "Owner walkthrough on December 14"]:
    body.add_paragraph().text = t
prs.save(out / "monthly-progress-review.pptx")

# ---- xlsx: two sheets, formulas with cached values ----
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

wb = Workbook()
ws = wb.active
ws.title = "Budget"
ws.append(["Cost code", "Description", "Quantity", "Unit cost", "Total", "% of budget"])
items = [("03-300", "Cast-in-place concrete", 1820, 185.5), ("05-120", "Structural steel", 96, 4200), ("06-100", "Rough carpentry", 410, 38.25), ("07-210", "Insulation", 2900, 6.4), ("08-500", "Windows", 256, 1180), ("09-250", "Gypsum board", 5400, 12.75), ("22-000", "Plumbing", 1, 412000), ("26-000", "Electrical", 1, 538500)]
n = len(items)
for i, (code, desc, q, u) in enumerate(items, start=2):
    ws.append([code, desc, q, u, f"=C{i}*D{i}", f"=E{i}/$E${n + 2}"])
ws.append(["", "Total", "", "", f"=SUM(E2:E{n + 1})", f"=SUM(F2:F{n + 1})"])
for c in ws[1]:
    c.font = Font(bold=True, color="FFFFFF")
    c.fill = PatternFill("solid", fgColor="262626")
    c.alignment = Alignment(horizontal="center")
for c in ws[n + 2]:
    c.font = Font(bold=True)
for r in range(2, n + 3):
    ws[f"D{r}"].number_format = '#,##0.00'
    ws[f"E{r}"].number_format = '"$"#,##0'
    ws[f"F{r}"].number_format = '0.0%'
for col, wdt in zip("ABCDEF", [11, 28, 10, 12, 14, 12]):
    ws.column_dimensions[col].width = wdt
ws2 = wb.create_sheet("Schedule")
ws2.append(["Task", "Start", "Finish", "Days", "Done"])
tasks = [("Foundations", dt.date(2026, 5, 4), dt.date(2026, 7, 4), 1), ("Structure L1–L4", dt.date(2026, 7, 6), dt.date(2026, 11, 18), 1), ("Structure L5–L8", dt.date(2026, 11, 23), dt.date(2027, 2, 15), .2), ("Envelope", dt.date(2027, 1, 11), dt.date(2027, 4, 30), 0), ("Interiors", dt.date(2027, 3, 1), dt.date(2027, 8, 27), 0)]
for i, (t, a, b, d) in enumerate(tasks, start=2):
    ws2.append([t, a, b, f"=C{i}-B{i}", d])
    ws2[f"B{i}"].number_format = "d mmm yyyy"
    ws2[f"C{i}"].number_format = "d mmm yyyy"
    ws2[f"E{i}"].number_format = "0%"
for c in ws2[1]:
    c.font = Font(bold=True)
ws2.merge_cells("A9:E9")
ws2["A9"] = "Dates are planned unless the task is complete."
ws2["A9"].font = Font(italic=True, color="777777")
for col, wdt in zip("ABCDE", [20, 14, 14, 8, 8]):
    ws2.column_dimensions[col].width = wdt
xpath = out / "project-budget.xlsx"
wb.save(xpath)

# openpyxl stores formulas without results; add the values Excel would have cached so the preview shows numbers.
vals = {}
tot = sum(q * u for _, _, q, u in items)
for i, (_, _, q, u) in enumerate(items, start=2):
    vals[("Budget", f"E{i}")] = q * u
    vals[("Budget", f"F{i}")] = q * u / tot
vals[("Budget", f"E{n + 2}")] = tot
vals[("Budget", f"F{n + 2}")] = 1.0
for i, (_, a, b, _) in enumerate(tasks, start=2):
    vals[("Schedule", f"D{i}")] = (b - a).days
parts = {"Budget": "xl/worksheets/sheet1.xml", "Schedule": "xl/worksheets/sheet2.xml"}
with zipfile.ZipFile(xpath) as src:
    data = {nm: src.read(nm) for nm in src.namelist()}
for sheet, part in parts.items():
    def fix(m, sheet=sheet):
        v = vals.get((sheet, m.group(2)))
        if v is None:
            return m.group(0)
        return f"{m.group(1)}<f>{m.group(3)}</f><v>{v}</v></c>"
    xml = re.sub(r'(<c r="([A-Z]+\d+)"[^>]*>)<f>([^<]*)</f>(?:<v\s*/>|<v></v>)?</c>', fix, data[part].decode())
    data[part] = xml.encode()
with zipfile.ZipFile(xpath, "w", zipfile.ZIP_DEFLATED) as z:
    for nm, b in data.items():
        z.writestr(nm, b)
print("office samples ok")

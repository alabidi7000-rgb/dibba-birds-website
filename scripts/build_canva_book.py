#!/usr/bin/env python3
"""RAFEF DIBBA Book Builder — Generates Print-Ready A4 PDF (Canva-importable vector)
AND Editable A4 Portrait PowerPoint (.pptx) directly from the single source of truth.
"""
import base64
import html
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape as xml_esc

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from qr_pure import qr_to_png, qr_to_svg  # noqa: E402

BOOK_DIR = ROOT / "book"
QR_DIR = BOOK_DIR / "qr_png"
BOOK_DIR.mkdir(parents=True, exist_ok=True)
QR_DIR.mkdir(parents=True, exist_ok=True)

MONTHS_SHORT = ["ين", "فب", "ما", "أب", "مي", "يو", "يل", "أغ", "سب", "أك", "نو", "دي"]
MONTHS_FULL = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]

# Diagnostic comparison notes for the 3 agreed prototype test species
COMPARE_NOTES = {
    "bird-1": "في طوره الأبيض قد يلتبس بـ «بلشون أبيض صغير #5»؛ يتميّز بلشون الصخر بمنقار أسمك يميل أحياناً للصفرة أو البني الفاتح وبجسم أكثر امتلاءً، بينما منقار البلشون الأبيض الصغير أسود رفيع جداً.",
    "bird-5": "يشبه الطور الأبيض من «بلشون الصخر #1» و«بلشون القطعان #4»؛ يُميَّز البلشون الأبيض الصغير بمنقاره الأسود الرفيع تماماً وأرجله السوداء المنتهية بأقدام صفراء زاهية وريشاته الخلفية الطويلة.",
    "bird-64": "تشبه «الخرشنة المتوجة الكبيرة #65»؛ لكن الخرشنة المتوجة الصغيرة أصغر حجماً، ومنقارها أنحف ولونه برتقالي زاهٍ مائل للحمرة، بينما منقار المتوجة الكبيرة أسمك وأكثر اصفراراً مع ظهر أغمق."
}

# Clean known OCR typos for display in the book prototype without touching data.js prematurely
def clean_ocr_display(text: str) -> str:
    fixes = {
        "طقٍس الفت": "طقس لافت",
        "ذكر،الخرشنة": "ذكر الخرشنة",
        "سمكًة لألنثى": "سمكة للأنثى",
        "في.الصيد": "في الصيد",
        "لالتقاط.الأسماك": "لالتقاط الأسماك",
    }
    for k, v in fixes.items():
        text = text.replace(k, v)
    return text


def load_birds_from_data_js():
    node_script = """
    const fs = require('fs');
    const MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
    const code = fs.readFileSync('data.js', 'utf8');
    const fn = new Function('MONTHS', code + '; return { GUIDE_BIRDS };');
    console.log(JSON.stringify(fn(MONTHS).GUIDE_BIRDS));
    """
    out = subprocess.check_output(["node", "-e", node_script], cwd=str(ROOT), text=True)
    return json.loads(out)


def img_data_uri(rel_path: str) -> str:
    p = ROOT / rel_path
    ext = p.suffix.lower().lstrip(".")
    mime = "image/png" if ext == "png" else "image/jpeg"
    b64 = base64.b64encode(p.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def svg_data_uri(svg_str: str) -> str:
    b64 = base64.b64encode(svg_str.encode("utf-8")).decode("ascii")
    return f"data:image/svg+xml;base64,{b64}"


def build_html_and_pdf(sample_birds):
    ea_logo = img_data_uri("assets/brand/environment-authority-oman.png")
    rafef_logo = img_data_uri("assets/brand/rafef-dibba-emblem.png")
    cover_photo = img_data_uri("assets/dibba-coast-real.jpg")
    khor_photo = img_data_uri("assets/musandam-khor-aerial-real.jpg")
    platform_qr = svg_data_uri(qr_to_svg("https://dibbawetlands.github.io/", dark="#0B3A2E"))

    species_pages_html = []
    page_num = 4
    for b in sample_birds:
        qr_url = f"https://dibbawetlands.github.io/#{b['id']}"
        qr_uri = svg_data_uri(qr_to_svg(qr_url, dark="#0B3A2E"))
        photo_uri = img_data_uri(b["photo"])
        desc = html.escape(clean_ocr_display(b["description"]))
        fun = html.escape(clean_ocr_display(b.get("funFact", "")))
        compare = html.escape(COMPARE_NOTES.get(b["id"], ""))
        diet_str = b.get("diet", "غير محدد").replace(" الحشرات المائية", " · الحشرات المائية").replace(" الحشرات الأرضية", " · الحشرات الأرضية").replace(" الأسماك الصغيرة", " · الأسماك الصغيرة")
        for w in ["الأسماك", "القشريات", "الرخويات", "البرمائيات", "ديدان", "الديدان"]:
            diet_str = diet_str.replace(" " + w, " · " + w)
        diet_str = diet_str.replace("·  ·", "·").strip(" ·")
        months_cells = []
        for idx, val in enumerate(b["months"]):
            cls = "m-confirmed" if val == 2 else ("m-expected" if val == 1 else "m-none")
            months_cells.append(f'<div class="m-cell {cls}"><span>{MONTHS_SHORT[idx]}</span></div>')

        group_label = "البلشونات" if b["group"] == "herons" else "الطيور البحرية والنوارس والخراشن"
        species_pages_html.append(f"""
        <section class="page species-page">
          <div class="sp-top-bar">
            <div class="sp-group-tag">{group_label}</div>
            <div class="sp-brand-mini">رَفيف دِبّا · RAFEF DIBBA</div>
          </div>

          <header class="sp-header">
            <div class="sp-num">#{b['number']:02d}</div>
            <div class="sp-titles">
              <h1>{html.escape(b['nameAr'])}</h1>
              <div class="sp-sub">
                <span class="sp-en">{html.escape(b['nameEn'])}</span>
                <span class="dot">•</span>
                <span class="sp-sci">{html.escape(b['scientific'])}</span>
              </div>
            </div>
            <div class="sp-iucn">{html.escape(b['iucnCode'])}<span>{html.escape(b['iucnLabel'])}</span></div>
          </header>

          <div class="sp-meta-strip">
            <div><strong>الفصيلة:</strong> {html.escape(b['family'])}</div>
            <div><strong>الطول:</strong> {html.escape(b['length'])}</div>
            <div><strong>التواجد:</strong> {html.escape(b['residency'])}</div>
          </div>

          <div class="sp-photo-frame">
            <img src="{photo_uri}" alt="{html.escape(b['nameAr'])}" />
            <div class="sp-photo-caption">صورة مرجعية للنوع — سيتم إدراج لوحة التعرف العلمية المعتمدة فور رفعها</div>
          </div>

          <div class="sp-body-grid">
            <div class="sp-card">
              <h3>الوصف وسمات التعرف</h3>
              <p>{desc}</p>
            </div>

            <div class="sp-compare-box">
              <h3>يشبه ماذا؟ (فروق تشخيصية)</h3>
              <p>{compare}</p>
            </div>

            <div class="sp-two-col">
              <div class="sp-mini-card">
                <h4>الغذاء الرئيسي</h4>
                <p>{html.escape(diet_str)}</p>
              </div>
              <div class="sp-mini-card accent">
                <h4>معلومة ميدانية لافتة</h4>
                <p>{fun}</p>
              </div>
            </div>
          </div>

          <div class="sp-months-box">
            <div class="sp-months-head">
              <strong>شريط التواجد الشهري في ولاية دبا</strong>
              <div class="sp-legend">
                <span><i class="lg confirmed"></i>سجل ميداني مؤكد</span>
                <span><i class="lg expected"></i>وجود متوقع</span>
                <span><i class="lg none"></i>غير مسجل</span>
              </div>
            </div>
            <div class="sp-months-row">{''.join(months_cells)}</div>
          </div>

          <footer class="sp-footer">
            <div class="sp-qr-wrap">
              <img src="{qr_uri}" class="qr-img" alt="QR" />
              <div class="sp-qr-text">
                <strong>امسح الرمز للاستماع لصوت الطائر واستعراض الخريطة</strong>
                <span>{qr_url}</span>
                <span class="credit">الصوت الموثّق: {html.escape(b.get('audioXcid', ''))} · Xeno-canto</span>
              </div>
            </div>
            <div class="sp-page-no">{page_num}</div>
          </footer>
        </section>
        """)
        page_num += 1

    full_html = f"""<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<style>
  @page {{
    size: A4 portrait;
    margin: 0;
  }}
  * {{ box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
  body {{
    margin: 0;
    padding: 0;
    font-family: 'DejaVu Sans', 'FreeSans', sans-serif;
    background: #FAF8F3;
    color: #162621;
  }}
  .page {{
    width: 210mm;
    height: 297mm;
    position: relative;
    overflow: hidden;
    page-break-after: always;
    background: #FAF8F3;
  }}
  .page:last-child {{ page-break-after: auto; }}

  /* COVER PAGE */
  .cover-page {{
    background: #0B3A2E;
    color: #FAF8F3;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 16mm 18mm 14mm;
  }}
  .cover-top {{
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 4mm;
  }}
  .ea-logo {{
    height: 22mm;
    object-fit: contain;
    background: rgba(250,248,243,0.95);
    padding: 2.5mm 6mm;
    border-radius: 4mm;
  }}
  .inst-title {{
    font-size: 10.5pt;
    font-weight: 700;
    color: #FAF8F3;
    letter-spacing: 0.2px;
  }}
  .cover-visual {{
    position: relative;
    margin: 4mm 0;
    border-radius: 7mm;
    overflow: hidden;
    border: 1.5mm solid #C99038;
    height: 118mm;
  }}
  .cover-visual img.photo {{
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }}
  .cover-emblem-wrap {{
    position: absolute;
    bottom: 6mm;
    left: 6mm;
    width: 34mm;
    height: 34mm;
    border-radius: 50%;
    background: #FAF8F3;
    padding: 1.5mm;
    box-shadow: 0 4px 18px rgba(0,0,0,0.35);
  }}
  .cover-emblem-wrap img {{
    width: 100%;
    height: 100%;
    border-radius: 50%;
    object-fit: contain;
  }}
  .cover-title-block {{
    text-align: right;
    border-right: 2mm solid #DA7A28;
    padding-right: 6mm;
  }}
  .cover-kicker {{
    font-size: 11pt;
    color: #C99038;
    font-weight: 700;
    margin-bottom: 2.5mm;
  }}
  .cover-title-block h1 {{
    margin: 0;
    font-size: 25pt;
    line-height: 1.38;
    color: #FAF8F3;
  }}
  .cover-title-block p {{
    margin: 3.5mm 0 0;
    font-size: 11pt;
    color: #D7EAE5;
    line-height: 1.6;
  }}
  .cover-bottom {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 0.4mm solid rgba(250,248,243,0.25);
    padding-top: 4mm;
    font-size: 9pt;
    color: #C99038;
  }}

  /* TITLE & EDITION PAGE */
  .edition-page {{
    padding: 20mm 18mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }}
  .ed-head {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 0.7mm solid #0B3A2E;
    padding-bottom: 6mm;
  }}
  .ed-head img.emblem {{ width: 24mm; height: 24mm; }}
  .ed-head img.ea {{ height: 18mm; }}
  .ed-body h2 {{ color: #0B3A2E; font-size: 18pt; margin: 0 0 4mm; }}
  .ed-body p {{ font-size: 10.2pt; line-height: 1.8; color: #263A34; margin: 0 0 5mm; }}
  .ed-box {{
    background: #FFFFFF;
    border: 0.4mm solid #D4DFDB;
    border-right: 1.8mm solid #166E65;
    border-radius: 3.5mm;
    padding: 5mm 6mm;
    margin-bottom: 5mm;
  }}
  .ed-box h3 {{ margin: 0 0 2.5mm; font-size: 11pt; color: #0B3A2E; }}
  .ed-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4mm;
    font-size: 9.5pt;
    line-height: 1.65;
  }}
  .ed-footer {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #0B3A2E;
    color: #FAF8F3;
    border-radius: 4mm;
    padding: 5mm 6mm;
  }}
  .ed-footer img {{ width: 22mm; height: 22mm; background: #FFF; border-radius: 2mm; padding: 1mm; }}

  /* CHAPTER DIVIDER */
  .divider-page {{
    background: linear-gradient(160deg, #0B3A2E 0%, #166E65 65%, #0B3A2E 100%);
    color: #FAF8F3;
    padding: 22mm 18mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }}
  .div-badge {{
    display: inline-block;
    background: #DA7A28;
    color: #FFFFFF;
    padding: 2mm 6mm;
    border-radius: 99px;
    font-size: 10pt;
    font-weight: 700;
  }}
  .div-main h1 {{ font-size: 32pt; margin: 5mm 0 3mm; }}
  .div-main .en {{ font-size: 14pt; color: #C99038; font-weight: 700; direction: ltr; display: inline-block; }}
  .div-main p {{ font-size: 11pt; line-height: 1.85; color: #E4F2EE; margin-top: 6mm; max-width: 155mm; }}
  .div-img {{
    height: 105mm;
    border-radius: 6mm;
    overflow: hidden;
    border: 1.2mm solid #C99038;
  }}
  .div-img img {{ width: 100%; height: 100%; object-fit: cover; }}

  /* SPECIES PAGE */
  .species-page {{
    padding: 11mm 14mm 10mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }}
  .sp-top-bar {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 8.5pt;
    color: #166E65;
    border-bottom: 0.4mm solid #D4DFDB;
    padding-bottom: 2.2mm;
  }}
  .sp-group-tag {{
    background: #166E65;
    color: #FAF8F3;
    padding: 1mm 4mm;
    border-radius: 99px;
    font-weight: 700;
  }}
  .sp-header {{
    display: flex;
    align-items: center;
    gap: 4mm;
    margin-top: 3mm;
  }}
  .sp-num {{
    background: #0B3A2E;
    color: #C99038;
    font-size: 16pt;
    font-weight: 700;
    padding: 2.5mm 4mm;
    border-radius: 3mm;
    direction: ltr;
  }}
  .sp-titles {{ flex: 1; }}
  .sp-titles h1 {{ margin: 0; font-size: 19pt; color: #0B3A2E; }}
  .sp-sub {{
    margin-top: 1mm;
    font-size: 9.8pt;
    color: #166E65;
    direction: ltr;
    text-align: right;
  }}
  .sp-sci {{ font-style: italic; font-weight: 700; color: #0B3A2E; }}
  .sp-iucn {{
    background: #E8F5EE;
    border: 0.4mm solid #166E65;
    color: #0B3A2E;
    border-radius: 3mm;
    padding: 1.8mm 3.5mm;
    text-align: center;
    font-size: 11pt;
    font-weight: 700;
  }}
  .sp-iucn span {{ display: block; font-size: 7.5pt; font-weight: 400; }}
  .sp-meta-strip {{
    display: flex;
    justify-content: space-between;
    gap: 3mm;
    background: #FFFFFF;
    border: 0.35mm solid #D4DFDB;
    border-radius: 2.5mm;
    padding: 2.2mm 4mm;
    font-size: 8.8pt;
    margin-top: 2.8mm;
  }}
  .sp-photo-frame {{
    margin-top: 3mm;
    background: #FFFFFF;
    border: 0.45mm solid #D4DFDB;
    border-radius: 4mm;
    overflow: hidden;
    text-align: center;
  }}
  .sp-photo-frame img {{
    width: 100%;
    height: 78mm;
    object-fit: contain;
    background: #FFFFFF;
    display: block;
  }}
  .sp-photo-caption {{
    font-size: 7.5pt;
    color: #556B65;
    padding: 1.5mm 3mm;
    background: #F4F7F6;
  }}
  .sp-body-grid {{
    display: flex;
    flex-direction: column;
    gap: 2.8mm;
    margin-top: 3mm;
  }}
  .sp-card {{
    background: #FFFFFF;
    border: 0.35mm solid #D4DFDB;
    border-right: 1.4mm solid #0B3A2E;
    border-radius: 3mm;
    padding: 3mm 4.5mm;
  }}
  .sp-card h3, .sp-compare-box h3 {{
    margin: 0 0 1.4mm;
    font-size: 10pt;
    color: #0B3A2E;
  }}
  .sp-card p, .sp-compare-box p {{
    margin: 0;
    font-size: 8.9pt;
    line-height: 1.65;
    color: #21352F;
  }}
  .sp-compare-box {{
    background: #FFF9F2;
    border: 0.4mm solid #E8C79B;
    border-right: 1.5mm solid #DA7A28;
    border-radius: 3mm;
    padding: 3mm 4.5mm;
  }}
  .sp-compare-box h3 {{ color: #B45A12; }}
  .sp-two-col {{
    display: grid;
    grid-template-columns: 1fr 1.35fr;
    gap: 3mm;
  }}
  .sp-mini-card {{
    background: #FFFFFF;
    border: 0.35mm solid #D4DFDB;
    border-radius: 3mm;
    padding: 2.8mm 4mm;
  }}
  .sp-mini-card.accent {{
    background: #F1F8F6;
    border-color: #B7D7D1;
  }}
  .sp-mini-card h4 {{ margin: 0 0 1.2mm; font-size: 9pt; color: #166E65; }}
  .sp-mini-card p {{ margin: 0; font-size: 8.4pt; line-height: 1.55; color: #21352F; }}

  .sp-months-box {{
    margin-top: 2.8mm;
    background: #FFFFFF;
    border: 0.35mm solid #D4DFDB;
    border-radius: 3mm;
    padding: 2.6mm 4mm;
  }}
  .sp-months-head {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 8.3pt;
    margin-bottom: 2mm;
    color: #0B3A2E;
  }}
  .sp-legend {{ display: flex; gap: 3.5mm; font-size: 7.5pt; color: #4A605A; }}
  .lg {{ display: inline-block; width: 2.6mm; height: 2.6mm; border-radius: 0.7mm; margin-left: 1mm; vertical-align: middle; }}
  .lg.confirmed {{ background: #0B3A2E; }}
  .lg.expected {{ background: #C99038; }}
  .lg.none {{ background: #E3EAE7; }}
  .sp-months-row {{
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 1.4mm;
  }}
  .m-cell {{
    text-align: center;
    padding: 1.6mm 0;
    border-radius: 1.5mm;
    font-size: 7.8pt;
    font-weight: 700;
  }}
  .m-confirmed {{ background: #0B3A2E; color: #FAF8F3; }}
  .m-expected {{ background: #C99038; color: #FFFFFF; }}
  .m-none {{ background: #E9EFED; color: #7C928C; }}

  .sp-footer {{
    margin-top: 3mm;
    border-top: 0.45mm solid #0B3A2E;
    padding-top: 2.5mm;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }}
  .sp-qr-wrap {{ display: flex; align-items: center; gap: 3mm; }}
  .qr-img {{ width: 17.5mm; height: 17.5mm; border: 0.3mm solid #D4DFDB; border-radius: 1.8mm; padding: 0.6mm; background: #FFF; }}
  .sp-qr-text {{ display: flex; flex-direction: column; gap: 0.8mm; font-size: 7.6pt; color: #263A34; }}
  .sp-qr-text strong {{ color: #0B3A2E; font-size: 8.2pt; }}
  .sp-qr-text .credit {{ color: #556B65; font-size: 7.2pt; }}
  .sp-page-no {{
    background: #0B3A2E;
    color: #FAF8F3;
    width: 8mm;
    height: 8mm;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 9pt;
    font-weight: 700;
  }}

  /* BACK COVER */
  .back-page {{
    background: #0B3A2E;
    color: #FAF8F3;
    padding: 24mm 20mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    text-align: center;
  }}
  .back-emblem {{ width: 42mm; height: 42mm; border-radius: 50%; background: #FAF8F3; padding: 2mm; }}
  .back-box {{
    background: rgba(250,248,243,0.08);
    border: 0.4mm solid rgba(201,144,56,0.5);
    border-radius: 5mm;
    padding: 8mm 9mm;
    max-width: 155mm;
    font-size: 10.5pt;
    line-height: 1.9;
    color: #E7F2EF;
  }}
  .back-qr-card {{
    background: #FAF8F3;
    color: #0B3A2E;
    border-radius: 4.5mm;
    padding: 4.5mm 7mm;
    display: flex;
    align-items: center;
    gap: 5mm;
    text-align: right;
  }}
  .back-qr-card img {{ width: 24mm; height: 24mm; }}
</style>
</head>
<body>

  <!-- PAGE 1: FRONT COVER -->
  <section class="page cover-page">
    <div class="cover-top">
      <img src="{ea_logo}" class="ea-logo" alt="شعار هيئة البيئة" />
      <div class="inst-title">هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا</div>
    </div>

    <div class="cover-visual">
      <img src="{cover_photo}" class="photo" alt="ساحل ولاية دبا" />
      <div class="cover-emblem-wrap">
        <img src="{rafef_logo}" alt="شعار رَفيف دِبّا" />
      </div>
    </div>

    <div class="cover-title-block">
      <div class="cover-kicker">مبادرة رَفيف دِبّا | RAFEF DIBBA — النسخة النموذجية للاعتماد الطباعي</div>
      <h1>دليل طيور السواحل والأراضي الرطبة بولاية دبا</h1>
      <p>مرجع علمي وميداني مصوّر يوثّق 76 نوعاً من الطيور الساحلية والمائية في ولاية دبا بمحافظة مسندم، مع رموز QR تفاعلية للأصوات الموثّقة والخريطة الرقمية.</p>
    </div>

    <div class="cover-bottom">
      <span>سلطنة عُمان · محافظة مسندم · ولاية دبا</span>
      <span>dibbawetlands.github.io</span>
    </div>
  </section>

  <!-- PAGE 2: TITLE & EDITION PAGE -->
  <section class="page edition-page">
    <div class="ed-head">
      <img src="{ea_logo}" class="ea" alt="شعار هيئة البيئة" />
      <img src="{rafef_logo}" class="emblem" alt="شعار رَفيف دِبّا" />
    </div>

    <div class="ed-body">
      <h2>صفحة العنوان وبيانات الإصدار النموذجي</h2>
      <p>يُقدَّم هذا النموذج الطباعي (مقاس A4 عمودي) لاختبار واعتماد الهوية البصرية وتصميم صفحة الطائر قبل تعميمها على جميع الأنواع الـ 76 المعتمدة في الدليل المطبوع والمنصة الرقمية.</p>

      <div class="ed-box">
        <h3>الانتساب المؤسسي والهوية المعتمدة</h3>
        <div class="ed-grid">
          <div><strong>الجهة الرسمية:</strong> هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا</div>
          <div><strong>المنصة الرقمية:</strong> رَفيف دِبّا | RAFEF DIBBA</div>
          <div><strong>نطاق الدليل:</strong> 76 نوعاً معتمداً (5 مجموعات رئيسية)</div>
          <div><strong>سنوات الرصد:</strong> 2023 – 2026 م</div>
        </div>
      </div>

      <div class="ed-box">
        <h3>دليل قراءة بطاقة النوع في هذا الكتاب</h3>
        <div class="ed-grid">
          <div><strong>رقم النوع (#01–#76):</strong> موحّد تماماً مع الموسوعة الرقمية.</div>
          <div><strong>مربع «يشبه ماذا؟»:</strong> يبرز أهم الفروق التشخيصية الميدانية.</div>
          <div><strong>شريط الأشهر الـ 12:</strong> يميّز بين السجل الميداني المؤكد والوجود المتوقع.</div>
          <div><strong>رمز QR التفاعلي:</strong> يفتح صفحة الطائر وأصواته الموثّقة مباشرةً.</div>
        </div>
      </div>
    </div>

    <div class="ed-footer">
      <div>
        <strong style="display:block;font-size:10.5pt;margin-bottom:1.5mm;">المنصة الرقمية التفاعلية المرافقة للكتاب</strong>
        <span style="font-size:9pt;color:#D7EAE5;">امسح الرمز للوصول إلى الموسوعة، الأصوات، الخريطة، كاشف رَفيف، ورَفيف AI</span>
      </div>
      <img src="{platform_qr}" alt="Platform QR" />
    </div>
  </section>

  <!-- PAGE 3: CHAPTER DIVIDER -->
  <section class="page divider-page">
    <div>
      <span class="div-badge">المجموعة الأولى · الأنواع #01 – #10</span>
    </div>

    <div class="div-main">
      <h1>البلشونات والواق</h1>
      <div class="en">Herons, Egrets &amp; Bitterns (Ardeidae)</div>
      <p>تضم هذه المجموعة 10 أنواع معتمدة من البلشونات والواق التي ترتاد الأخوار الساحلية والمسطحات الطينية وشواطئ القرم في ولاية دبا، وتتميّز بأعناقها الطويلة ومناقيرها المدببة واستراتيجياتها الدقيقة في الترقب والصيد.</p>
    </div>

    <div class="div-img">
      <img src="{khor_photo}" alt="خور مسندم الساحلي" />
    </div>

    <div style="display:flex;justify-content:space-between;font-size:9pt;color:#C99038;border-top:0.35mm solid rgba(250,248,243,0.25);padding-top:3.5mm;">
      <span>دليل طيور السواحل والأراضي الرطبة بولاية دبا</span>
      <span>3</span>
    </div>
  </section>

  {''.join(species_pages_html)}

  <!-- PAGE 7: BACK COVER -->
  <section class="page back-page">
    <img src="{rafef_logo}" class="back-emblem" alt="شعار رَفيف دِبّا" />

    <div class="back-box">
      <strong>رَفيف دِبّا | RAFEF DIBBA</strong><br/>
      مبادرة علمية ورقمية متخصصة في توثيق وحماية التنوع الحيوي للطيور الساحلية والأراضي الرطبة في ولاية دبا بمحافظة مسندم، سلطنة عُمان. يجمع هذا الإصدار بين دقة التوثيق الميداني والوصول الفوري للأصوات والخرائط التفاعلية عبر رموز الاستجابة السريعة (QR).
    </div>

    <div class="back-qr-card">
      <img src="{platform_qr}" alt="QR المنصة" />
      <div>
        <strong style="display:block;font-size:10.5pt;margin-bottom:1.5mm;">استكشف المنصة الرقمية الحية</strong>
        <div dir="ltr" style="font-size:9pt;color:#166E65;text-align:right;">https://dibbawetlands.github.io/</div>
        <div style="font-size:8pt;color:#556B65;margin-top:1mm;">موسوعة 76 طائراً · 299 تسجيلاً صوتياً · خريطة تفاعلية · كاشف رَفيف</div>
      </div>
    </div>

    <div style="display:flex;flex-direction:column;align-items:center;gap:3mm;">
      <img src="{ea_logo}" class="ea-logo" style="height:17mm;" alt="شعار هيئة البيئة" />
      <div style="font-size:9.5pt;color:#C99038;font-weight:700;">هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا</div>
    </div>
  </section>

</body>
</html>
"""
    html_path = BOOK_DIR / "prototype_a4.html"
    pdf_path = BOOK_DIR / "RAFEF_DIBBA_Book_Prototype_A4.pdf"
    html_path.write_text(full_html, encoding="utf-8")

    subprocess.check_call([
        "/usr/bin/google-chrome",
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--print-to-pdf-no-header",
        f"--print-to-pdf={pdf_path}",
        html_path.as_uri()
    ])
    return pdf_path


# ---------------- PURE-PYTHON EDITABLE OOXML PPTX BUILDER (A4 Portrait for Canva) ----------------
def mm(val: float) -> int:
    return int(round(val * 36000))  # 1 mm = 36,000 EMU


def _rect_xml(sp_id, name, x, y, cx, cy, fill_hex, border_hex=None):
    ln = f'<a:ln w="12700"><a:solidFill><a:srgbClr val="{border_hex}"/></a:solidFill></a:ln>' if border_hex else '<a:ln><a:noFill/></a:ln>'
    return f"""<p:sp>
  <p:nvSpPr><p:cNvPr id="{sp_id}" name="{xml_esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>
    <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 4000"/></a:avLst></a:prstGeom>
    <a:solidFill><a:srgbClr val="{fill_hex}"/></a:solidFill>
    {ln}
  </p:spPr>
  <p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>
</p:sp>"""


def _text_xml(sp_id, name, x, y, cx, cy, text, size_pt=12, color_hex="162621", bold=False, align="r", rtl=True):
    b_attr = ' b="1"' if bold else ''
    rtl_attr = ' rtl="1"' if rtl else ' rtl="0"'
    algn = align  # r, l, ctr
    paras = []
    for line in text.split("\n"):
        paras.append(
            f'<a:p><a:pPr algn="{algn}"{rtl_attr}/>'
            f'<a:r><a:rPr lang="ar-OM" sz="{int(size_pt*100)}"{b_attr} dirty="0">'
            f'<a:solidFill><a:srgbClr val="{color_hex}"/></a:solidFill>'
            f'<a:latin typeface="DejaVu Sans"/><a:cs typeface="DejaVu Sans"/>'
            f'</a:rPr><a:t>{xml_esc(line)}</a:t></a:r></a:p>'
        )
    return f"""<p:sp>
  <p:nvSpPr><p:cNvPr id="{sp_id}" name="{xml_esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    <a:noFill/>
  </p:spPr>
  <p:txBody><a:bodyPr wrap="square" lIns="45720" tIns="22860" rIns="45720" bIns="22860"/><a:lstStyle/>{''.join(paras)}</p:txBody>
</p:sp>"""


def _pic_xml(sp_id, name, rid, x, y, cx, cy):
    return f"""<p:pic>
  <p:nvPicPr><p:cNvPr id="{sp_id}" name="{xml_esc(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="0"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
  <p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
  <p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
</p:pic>"""


def build_editable_pptx(sample_birds):
    pptx_path = BOOK_DIR / "RAFEF_DIBBA_Book_Prototype_Canva.pptx"
    W, H = mm(210), mm(297)

    # Pre-generate QR PNGs
    platform_qr_png = QR_DIR / "platform_qr.png"
    qr_to_png("https://dibbawetlands.github.io/", str(platform_qr_png), scale=10)
    bird_qrs = {}
    for b in sample_birds:
        p = QR_DIR / f"{b['id']}_qr.png"
        qr_to_png(f"https://dibbawetlands.github.io/#{b['id']}", str(p), scale=10)
        bird_qrs[b["id"]] = p

    media_files = {}  # media_name -> Path
    def add_media(path: Path) -> str:
        ext = path.suffix.lower()
        name = f"image_{len(media_files)+1}{ext}"
        media_files[name] = path
        return name

    slides_xml = []
    slides_rels = []

    def make_slide(bg_hex, shapes_fn):
        rels = []
        def embed_img(path: Path):
            mname = add_media(path)
            rid = f"rId{len(rels)+2}"
            rels.append((rid, f"../media/{mname}"))
            return rid
        shapes = shapes_fn(embed_img)
        xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="{bg_hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      {''.join(shapes)}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>"""
        rel_items = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>']
        for rid, target in rels:
            rel_items.append(f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="{target}"/>')
        rel_xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{''.join(rel_items)}</Relationships>"""
        slides_xml.append(xml)
        slides_rels.append(rel_xml)

    ea_path = ROOT / "assets/brand/environment-authority-oman.png"
    rafef_path = ROOT / "assets/brand/rafef-dibba-emblem.png"
    cover_path = ROOT / "assets/dibba-coast-real.jpg"
    khor_path = ROOT / "assets/musandam-khor-aerial-real.jpg"

    # Slide 1: Cover
    def s_cover(embed):
        r_ea = embed(ea_path)
        r_cov = embed(cover_path)
        r_raf = embed(rafef_path)
        return [
            _rect_xml(2, "EA_Pill", mm(70), mm(14), mm(70), mm(24), "FAF8F3"),
            _pic_xml(3, "EA_Logo", r_ea, mm(76), mm(16), mm(58), mm(20)),
            _text_xml(4, "Inst", mm(15), mm(40), mm(180), mm(10), "هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا", 11, "FAF8F3", True, "ctr"),
            _rect_xml(5, "CoverBorder", mm(17), mm(55), mm(176), mm(112), "C99038"),
            _pic_xml(6, "CoverPhoto", r_cov, mm(19), mm(57), mm(172), mm(108)),
            _rect_xml(7, "EmblemBg", mm(23), mm(128), mm(34), mm(34), "FAF8F3"),
            _pic_xml(8, "RafefEmblem", r_raf, mm(25), mm(130), mm(30), mm(30)),
            _rect_xml(9, "AccentBar", mm(190), mm(178), mm(3), mm(62), "DA7A28"),
            _text_xml(10, "Kicker", mm(20), mm(178), mm(166), mm(10), "مبادرة رَفيف دِبّا | RAFEF DIBBA — النسخة النموذجية", 11, "C99038", True, "r"),
            _text_xml(11, "Title", mm(20), mm(190), mm(166), mm(32), "دليل طيور السواحل\nوالأراضي الرطبة بولاية دبا", 24, "FAF8F3", True, "r"),
            _text_xml(12, "Sub", mm(20), mm(226), mm(166), mm(24), "مرجع علمي وميداني مصوّر يوثّق 76 نوعاً من الطيور الساحلية والمائية في ولاية دبا بمحافظة مسندم، مع رموز QR تفاعلية للأصوات الموثّقة والخريطة الرقمية.", 11, "D7EAE5", False, "r"),
            _text_xml(13, "Footer", mm(20), mm(275), mm(170), mm(10), "سلطنة عُمان · محافظة مسندم · ولاية دبا  |  dibbawetlands.github.io", 9.5, "C99038", False, "ctr"),
        ]
    make_slide("0B3A2E", s_cover)

    # Slide 2: Edition
    def s_edition(embed):
        r_ea = embed(ea_path)
        r_raf = embed(rafef_path)
        r_qr = embed(platform_qr_png)
        return [
            _pic_xml(2, "EA_Logo", r_ea, mm(142), mm(16), mm(48), mm(18)),
            _pic_xml(3, "Rafef", r_raf, mm(18), mm(14), mm(24), mm(24)),
            _rect_xml(4, "Line", mm(18), mm(42), mm(174), mm(1), "0B3A2E"),
            _text_xml(5, "H1", mm(18), mm(48), mm(174), mm(14), "صفحة العنوان وبيانات الإصدار النموذجي", 18, "0B3A2E", True, "r"),
            _text_xml(6, "Intro", mm(18), mm(64), mm(174), mm(24), "يُقدَّم هذا الملف القابل للتعديل في Canva (مقاس A4 عمودي) لاختبار الهوية البصرية وتصميم صفحة الطائر قبل تعميمها على جميع الأنواع الـ 76.", 11, "263A34", False, "r"),
            _rect_xml(7, "Box1", mm(18), mm(94), mm(174), mm(56), "FFFFFF", "D4DFDB"),
            _text_xml(8, "Box1T", mm(24), mm(99), mm(162), mm(46), "الانتساب المؤسسي والهوية المعتمدة\n• الجهة الرسمية: هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا\n• المنصة الرقمية: رَفيف دِبّا | RAFEF DIBBA\n• نطاق الدليل: 76 نوعاً معتمداً (5 مجموعات رئيسية) · رصد 2023–2026 م", 10.5, "0B3A2E", False, "r"),
            _rect_xml(9, "Box2", mm(18), mm(158), mm(174), mm(58), "FFFFFF", "D4DFDB"),
            _text_xml(10, "Box2T", mm(24), mm(163), mm(162), mm(48), "دليل قراءة بطاقة النوع\n• رقم النوع (#01–#76): موحّد تماماً مع الموسوعة الرقمية.\n• مربع «يشبه ماذا؟»: يوضح أهم الفروق التشخيصية الميدانية.\n• شريط الأشهر الـ 12: يميّز بين السجل الميداني المؤكد (أخضر غامق) والمتوقع (ذهبي).\n• رمز QR: يفتح صفحة الطائر وأصواته الموثّقة مباشرةً.", 10.5, "263A34", False, "r"),
            _rect_xml(11, "FootBox", mm(18), mm(242), mm(174), mm(34), "0B3A2E"),
            _pic_xml(12, "PlatformQR", r_qr, mm(24), mm(247), mm(24), mm(24)),
            _text_xml(13, "FootTxt", mm(54), mm(248), mm(132), mm(22), "المنصة الرقمية التفاعلية المرافقة للكتاب\nhttps://dibbawetlands.github.io/", 11, "FAF8F3", True, "r"),
        ]
    make_slide("FAF8F3", s_edition)

    # Slide 3: Chapter Divider
    def s_divider(embed):
        r_khor = embed(khor_path)
        return [
            _rect_xml(2, "Tag", mm(120), mm(22), mm(70), mm(11), "DA7A28"),
            _text_xml(3, "TagT", mm(120), mm(23.5), mm(70), mm(8), "المجموعة الأولى · الأنواع #01 – #10", 10, "FFFFFF", True, "ctr"),
            _text_xml(4, "H1", mm(18), mm(48), mm(174), mm(20), "البلشونات والواق", 30, "FAF8F3", True, "r"),
            _text_xml(5, "En", mm(18), mm(70), mm(174), mm(12), "Herons, Egrets & Bitterns (Ardeidae)", 14, "C99038", True, "r", False),
            _text_xml(6, "Desc", mm(18), mm(88), mm(174), mm(34), "تضم هذه المجموعة 10 أنواع معتمدة من البلشونات والواق التي ترتاد الأخوار الساحلية والمسطحات الطينية وشواطئ القرم في ولاية دبا، وتتميّز بأعناقها الطويلة ومناقيرها المدببة واستراتيجياتها الدقيقة في الصيد.", 11.5, "E4F2EE", False, "r"),
            _rect_xml(7, "ImgFrame", mm(18), mm(134), mm(174), mm(114), "C99038"),
            _pic_xml(8, "KhorImg", r_khor, mm(20), mm(136), mm(170), mm(110)),
            _text_xml(9, "Pg", mm(18), mm(272), mm(174), mm(10), "دليل طيور السواحل والأراضي الرطبة بولاية دبا  |  3", 9.5, "C99038", False, "ctr"),
        ]
    make_slide("166E65", s_divider)

    # Slides 4-6: 3 Sample Species
    pno = 4
    for b in sample_birds:
        def make_sp(bird=b, page_no=pno):
            def fn(embed):
                r_ph = embed(ROOT / bird["photo"])
                r_qr = embed(bird_qrs[bird["id"]])
                grp = "البلشونات" if bird["group"] == "herons" else "الطيور البحرية والنوارس والخراشن"
                desc = clean_ocr_display(bird["description"])
                fun = clean_ocr_display(bird.get("funFact", ""))
                comp = COMPARE_NOTES.get(bird["id"], "")
                diet_str = " · ".join([d for d in bird.get("diet", "").split() if d][:6])
                items = [
                    _rect_xml(2, "GrpPill", mm(138), mm(11), mm(56), mm(8), "166E65"),
                    _text_xml(3, "GrpT", mm(138), mm(11.8), mm(56), mm(6.5), grp, 8.5, "FAF8F3", True, "ctr"),
                    _text_xml(4, "BrandTop", mm(16), mm(11.8), mm(70), mm(6.5), "رَفيف دِبّا · RAFEF DIBBA", 8.5, "166E65", True, "l"),
                    _rect_xml(5, "NumBox", mm(168), mm(23), mm(26), mm(15), "0B3A2E"),
                    _text_xml(6, "NumT", mm(168), mm(25), mm(26), mm(11), f"#{bird['number']:02d}", 15, "C99038", True, "ctr", False),
                    _text_xml(7, "NameAr", mm(48), mm(22), mm(116), mm(11), bird["nameAr"], 18, "0B3A2E", True, "r"),
                    _text_xml(8, "NameSci", mm(48), mm(33), mm(116), mm(7), f"{bird['nameEn']}  •  {bird['scientific']}", 10, "166E65", True, "r", False),
                    _rect_xml(9, "IUCNBox", mm(16), mm(23), mm(28), mm(15), "E8F5EE", "166E65"),
                    _text_xml(10, "IUCNT", mm(16), mm(24.5), mm(28), mm(12), f"{bird['iucnCode']}\n{bird['iucnLabel']}", 9, "0B3A2E", True, "ctr"),
                    _rect_xml(11, "MetaBar", mm(16), mm(42), mm(178), mm(10), "FFFFFF", "D4DFDB"),
                    _text_xml(12, "MetaT", mm(18), mm(43.5), mm(174), mm(7), f"الفصيلة: {bird['family']}   |   الطول: {bird['length']}   |   التواجد: {bird['residency']}", 8.8, "162621", False, "r"),
                    _rect_xml(13, "PhotoBg", mm(16), mm(55), mm(178), mm(80), "FFFFFF", "D4DFDB"),
                    _pic_xml(14, "BirdPhoto", r_ph, mm(18), mm(57), mm(174), mm(76)),
                    _rect_xml(15, "DescBox", mm(16), mm(139), mm(178), mm(36), "FFFFFF", "D4DFDB"),
                    _text_xml(16, "DescT", mm(20), mm(141), mm(170), mm(32), f"الوصف وسمات التعرف:\n{desc}", 8.8, "21352F", False, "r"),
                    _rect_xml(17, "CompBox", mm(16), mm(178), mm(178), mm(26), "FFF9F2", "DA7A28"),
                    _text_xml(18, "CompT", mm(20), mm(180), mm(170), mm(22), f"يشبه ماذا؟ (فروق تشخيصية):\n{comp}", 8.6, "8A3E0A", False, "r"),
                    _rect_xml(19, "DietBox", mm(112), mm(207), mm(82), mm(25), "FFFFFF", "D4DFDB"),
                    _text_xml(20, "DietT", mm(115), mm(209), mm(76), mm(21), f"الغذاء الرئيسي:\n{diet_str}", 8.4, "166E65", False, "r"),
                    _rect_xml(21, "FunBox", mm(16), mm(207), mm(92), mm(25), "F1F8F6", "B7D7D1"),
                    _text_xml(22, "FunT", mm(19), mm(209), mm(86), mm(21), f"معلومة ميدانية لافتة:\n{fun}", 8.2, "21352F", False, "r"),
                    _rect_xml(23, "MonthsBg", mm(16), mm(236), mm(178), mm(22), "FFFFFF", "D4DFDB"),
                    _text_xml(24, "MonthsH", mm(20), mm(237.5), mm(170), mm(6), "شريط التواجد الشهري في ولاية دبا  (أخضر: مؤكد · ذهبي: متوقع · رمادي: غير مسجل)", 8, "0B3A2E", True, "r"),
                ]
                # 12 month cells (RTL right-to-left)
                sid = 30
                cell_w = 13.6
                gap = 0.9
                start_x = 188 - cell_w
                for idx, val in enumerate(bird["months"]):
                    cx = start_x - idx * (cell_w + gap)
                    fill = "0B3A2E" if val == 2 else ("C99038" if val == 1 else "E9EFED")
                    tc = "FAF8F3" if val in (1, 2) else "7C928C"
                    items.append(_rect_xml(sid, f"M{idx}", mm(cx), mm(245), mm(cell_w), mm(9.5), fill))
                    items.append(_text_xml(sid + 1, f"MT{idx}", mm(cx), mm(246.2), mm(cell_w), mm(7), MONTHS_SHORT[idx], 7.8, tc, True, "ctr"))
                    sid += 2
                # Footer QR + Page number
                items.extend([
                    _pic_xml(sid, "QR", r_qr, mm(174), mm(263), mm(20), mm(20)),
                    _text_xml(sid + 1, "QRT", mm(44), mm(264), mm(126), mm(18), f"امسح الرمز للاستماع لصوت الطائر واستعراض الخريطة\nhttps://dibbawetlands.github.io/#{bird['id']}\nالصوت الموثّق: {bird.get('audioXcid', '')} · Xeno-canto", 8, "0B3A2E", False, "r"),
                    _rect_xml(sid + 2, "PgBg", mm(16), mm(268), mm(10), mm(10), "0B3A2E"),
                    _text_xml(sid + 3, "PgT", mm(16), mm(269.5), mm(10), mm(7), str(page_no), 9.5, "FAF8F3", True, "ctr", False),
                ])
                return items
            return fn
        make_slide("FAF8F3", make_sp())
        pno += 1

    # Slide 7: Back Cover
    def s_back(embed):
        r_raf = embed(rafef_path)
        r_ea = embed(ea_path)
        r_qr = embed(platform_qr_png)
        return [
            _rect_xml(2, "EmbBg", mm(83), mm(24), mm(44), mm(44), "FAF8F3"),
            _pic_xml(3, "Rafef", r_raf, mm(86), mm(27), mm(38), mm(38)),
            _rect_xml(4, "SummaryBox", mm(24), mm(84), mm(162), mm(68), "166E65", "C99038"),
            _text_xml(5, "SummaryT", mm(30), mm(92), mm(150), mm(54), "رَفيف دِبّا | RAFEF DIBBA\nمبادرة علمية ورقمية متخصصة في توثيق وحماية التنوع الحيوي للطيور الساحلية والأراضي الرطبة في ولاية دبا بمحافظة مسندم، سلطنة عُمان. يجمع هذا الإصدار بين دقة التوثيق الميداني والوصول الفوري للأصوات والخرائط التفاعلية عبر رموز QR.", 11.5, "FAF8F3", False, "ctr"),
            _rect_xml(6, "QRCard", mm(38), mm(168), mm(134), mm(34), "FAF8F3"),
            _pic_xml(7, "PQR", r_qr, mm(44), mm(173), mm(24), mm(24)),
            _text_xml(8, "PQRT", mm(72), mm(174), mm(94), mm(22), "استكشف المنصة الرقمية الحية\nhttps://dibbawetlands.github.io/\n76 طائراً · 299 صوتاً · خريطة تفاعلية", 9.5, "0B3A2E", True, "r"),
            _rect_xml(9, "EABg", mm(76), mm(236), mm(58), mm(20), "FAF8F3"),
            _pic_xml(10, "EA", r_ea, mm(80), mm(238), mm(50), mm(16)),
            _text_xml(11, "InstB", mm(20), mm(260), mm(170), mm(12), "هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا", 10, "C99038", True, "ctr"),
        ]
    make_slide("0B3A2E", s_back)

    # Assemble minimal valid OOXML .pptx zip
    sld_ids = []
    pres_rels = [
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    ]
    ct_slides = []
    for idx in range(1, len(slides_xml) + 1):
        rid = f"rId{idx + 1}"
        sld_ids.append(f'<p:sldId id="{255 + idx}" r:id="{rid}"/>')
        pres_rels.append(f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{idx}.xml"/>')
        ct_slides.append(f'<Override PartName="/ppt/slides/slide{idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>')

    content_types = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  {''.join(ct_slides)}
</Types>"""

    root_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>"""

    presentation_xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>{''.join(sld_ids)}</p:sldIdLst>
  <p:sldSz cx="{W}" cy="{H}" type="custom"/>
  <p:notesSz cx="{H}" cy="{W}"/>
</p:presentation>"""

    pres_rels_xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{''.join(pres_rels)}</Relationships>"""

    slide_master = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>"""

    slide_master_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>"""

    slide_layout = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>"""

    slide_layout_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>"""

    theme_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="RAFEF DIBBA">
  <a:themeElements>
    <a:clrScheme name="RAFEF">
      <a:dk1><a:srgbClr val="0B3A2E"/></a:dk1><a:lt1><a:srgbClr val="FAF8F3"/></a:lt1>
      <a:dk2><a:srgbClr val="166E65"/></a:dk2><a:lt2><a:srgbClr val="FFFFFF"/></a:lt2>
      <a:accent1><a:srgbClr val="DA7A28"/></a:accent1><a:accent2><a:srgbClr val="C99038"/></a:accent2>
      <a:accent3><a:srgbClr val="166E65"/></a:accent3><a:accent4><a:srgbClr val="0B3A2E"/></a:accent4>
      <a:accent5><a:srgbClr val="556B65"/></a:accent5><a:accent6><a:srgbClr val="D4DFDB"/></a:accent6>
      <a:hlink><a:srgbClr val="166E65"/></a:hlink><a:folHlink><a:srgbClr val="0B3A2E"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="RAFEF"><a:majorFont><a:latin typeface="DejaVu Sans"/><a:ea typeface=""/><a:cs typeface="DejaVu Sans"/></a:majorFont><a:minorFont><a:latin typeface="DejaVu Sans"/><a:ea typeface=""/><a:cs typeface="DejaVu Sans"/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="RAFEF"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>"""

    with zipfile.ZipFile(pptx_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("ppt/presentation.xml", presentation_xml)
        zf.writestr("ppt/_rels/presentation.xml.rels", pres_rels_xml)
        zf.writestr("ppt/slideMasters/slideMaster1.xml", slide_master)
        zf.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", slide_master_rels)
        zf.writestr("ppt/slideLayouts/slideLayout1.xml", slide_layout)
        zf.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", slide_layout_rels)
        zf.writestr("ppt/theme/theme1.xml", theme_xml)
        for idx, (sxml, rxml) in enumerate(zip(slides_xml, slides_rels), start=1):
            zf.writestr(f"ppt/slides/slide{idx}.xml", sxml)
            zf.writestr(f"ppt/slides/_rels/slide{idx}.xml.rels", rxml)
        for mname, mpath in media_files.items():
            zf.write(mpath, f"ppt/media/{mname}")

    return pptx_path


if __name__ == "__main__":
    birds = load_birds_from_data_js()
    sample = [next(b for b in birds if b["id"] == sid) for sid in ("bird-1", "bird-5", "bird-64")]
    pdf = build_html_and_pdf(sample)
    pptx = build_editable_pptx(sample)
    print("GENERATED PDF:", pdf, f"({pdf.stat().st_size // 1024} KB)")
    print("GENERATED PPTX:", pptx, f"({pptx.stat().st_size // 1024} KB)")

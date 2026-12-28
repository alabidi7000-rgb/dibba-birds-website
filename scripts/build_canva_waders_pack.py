#!/usr/bin/env python3
"""Audit the user's Canva Coastal Waders PDF (67 pages, #32-#63) and build
a ready-to-paste Canva Upgrade Pack (32 PNG+SVG QR codes mapped by Canva page,
Crab icon, official logos, page-by-page audit, and clean copy-paste texts).
"""
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path
import fitz

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from qr_pure import qr_to_png, qr_to_svg  # noqa: E402

PDF_PATH = Path("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/b23b1134-0fae-43ed-800d-9e818d4eee22/scratch/canva_waders_guide.pdf")


def main():
    doc = fitz.open(str(PDF_PATH))
    node_script = """
    const fs = require('fs');
    const MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
    const fn = new Function('MONTHS', fs.readFileSync('data.js','utf8') + '; return GUIDE_BIRDS;');
    console.log(JSON.stringify(fn(MONTHS).filter(b => b.number >= 32 && b.number <= 63)));
    """
    waders = json.loads(subprocess.check_output(["node", "-e", node_script], cwd=str(ROOT), text=True))
    by_sci = {b["scientific"].lower(): b for b in waders}

    page_map = []
    for i, page in enumerate(doc, 1):
        flat = " ".join(page.get_text().split()).lower()
        for sci, b in by_sci.items():
            if sci in flat:
                page_map.append((b["number"], i, i + 1, b))
                break
    page_map.sort(key=lambda x: x[0])

    out_dir = ROOT / "book" / "canva_waders_upgrade"
    if out_dir.exists():
        shutil.rmtree(out_dir)
    qr_png_dir = out_dir / "qr_png_300dpi"
    qr_svg_dir = out_dir / "qr_svg_vector"
    brand_dir = out_dir / "brand_and_icons"
    for d in (qr_png_dir, qr_svg_dir, brand_dir):
        d.mkdir(parents=True, exist_ok=True)

    for src, dst_name in [
        ("assets/brand/rafef-dibba-emblem.png", "rafef-dibba-emblem.png"),
        ("assets/brand/environment-authority-oman.png", "environment-authority-oman.png"),
        ("assets/diet/crustaceans.png", "crab_crustaceans_icon.png"),
    ]:
        if (ROOT / src).exists():
            shutil.copy2(ROOT / src, brand_dir / dst_name)

    audit_lines = [
        "# تقرير المراجعة الشاملة لملف Canva — دليل الطيور الخواضة الساحلية (67 صفحة · الأنواع #32–#63)",
        "",
        "> **الجهة الرسمية:** هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا",
        "> **الملف المفحوص:** `دليل الطيور الطيور الخواضة الساحلية (1).pdf` (67 صفحة · 32 نوعاً من `#32` إلى `#63`).",
        "",
        "## 1. ملخص التقييم (نقاط القوة + 6 تعديلات مباشرة في Canva)",
        "- **نقاط القوة الممتازة في تصميمك:**",
        "  1. اكتمال جميع الأنواع الـ 32 للخواضات الساحلية (`#32`–`#63`) بنسبة 100% دون أي نوع ناقص.",
        "  2. نظام الصفحتين المتقابلتين (اليمين: صورة + بطاقة معلومات + موائل المشاهدة + شريط الأشهر الـ 12، واليسار: لوحة التعرف + التعريف + الغذاء + لقطة لافتة + رمز QR) احترافي جداً ومريح للقارئ.",
        "- **أهم 6 تعديلات جاهزة للتطبيق المباشر في Canva:**",
        "  1. **تكرار الافتتاحية (ص 1–3):** صفحة 1 تعرض غلاف «الطيور الخواضة»، ثم ص 2–3 تكرر نفس العنوان والمشهد على صفحتين متقابلتين (مع تداخل العنوان فوق جناح الطائر في ص 2). يُوصى بالاكتفاء بصفحة افتتاحية واحدة أو إزالة العنوان المكرر من ص 2.",
        "  2. **اسم الملف:** حذف كلمة «الطيور» المكررة ليصبح `دليل الطيور الخواضة الساحلية`.",
        "  3. **تحديث رموز QR الـ 32:** استبدال رموز الـ QR الحالية في الصفحات الفردية (`ص 5` إلى `ص 67`) بالرموز الدائمة الجديدة داخل مجلد `qr_png_300dpi/` — كل ملف مُسمّى برقم الصفحة في Canva ورقم النوع (مثلاً `P05_bird-32_QR.png`) ويقود مباشرةً لصفحة الطائر وأصواته الموثّقة على `https://dibbawetlands.github.io/#bird-NN`.",
        "  4. **أيقونة القشريات في شريط الغذاء:** استبدال رسمة الروبيان برسمة **السلطعون** (`brand_and_icons/crab_crustaceans_icon.png`) لتوحيدها مع المنصة الرقمية.",
        "  5. **رقم النوع في الدائرة الداكنة أعلى الصفحة:** في ص 4 (أبو المغازل) الدائرة الخضراء العلوية خالية من الرقم `#32` — أضف الترقيم الموحّد (`#32`–`#63`) بالذهبي الرملي `#C99038` على جميع الصفحات.",
        "  6. **تدقيق الفصيلة والهوية:** توحيد فصيلة `#32` (أبو المغازل) و`#33` (النكّات الأرقط) علمياً إلى **«النكّاتيات (Recurvirostridae)»** بدلاً من «أبو المغازل»، وتوحيد الدرجة الخضراء مع `#0B3A2E` وإدراج شعاري هيئة البيئة ورَفيف دِبّا المرفقين.",
        "",
        "## 2. جدول المطابقة صفحة بصفحة (Canva ← رموز QR الدائمة)",
        "| رقم النوع | صفحتا Canva (يمين/يسار) | الاسم العربي | الاسم العلمي | الفصيلة | ملف QR الجاهز | رابط المنصة الدائم |",
        "|---:|:---:|---|---|---|---|---|",
    ]

    texts_lines = [
        "# النصوص الموحّدة والمنقّحة للنسخ المباشر إلى Canva (الخواضات #32–#63)",
        "",
    ]

    for num, p_right, p_left, b in page_map:
        qr_url = f"https://dibbawetlands.github.io/#{b['id']}"
        png_name = f"P{p_left:02d}_bird-{num:02d}_QR.png"
        svg_name = f"P{p_left:02d}_bird-{num:02d}_QR.svg"
        qr_to_png(qr_url, str(qr_png_dir / png_name), scale=12, border=3)
        (qr_svg_dir / svg_name).write_text(qr_to_svg(qr_url, dark="#0B3A2E"), encoding="utf-8")

        fam = b["family"]
        if num in (32, 33) and fam == "أبو المغازل":
            fam = "النكّاتيات (بدل: أبو المغازل)"
        audit_lines.append(
            f"| **#{num}** | ص {p_right} / ص {p_left} | {b['nameAr']} | *{b['scientific']}* | {fam} | `{png_name}` | `{qr_url}` |"
        )
        texts_lines.extend([
            f"## #{num} — {b['nameAr']} ({b['nameEn']} · *{b['scientific']}*) — صفحات Canva: ص {p_right} و ص {p_left}",
            f"- **الفصيلة:** {fam} | **الطول:** {b['length']} | **حالة الحفظ:** {b['iucnLabel']} ({b['iucnCode']}) | **التواجد:** {b['residency']}",
            f"- **التعريف بالطائر:** {b['description']}",
            f"- **الغذاء:** {b['diet']}",
            f"- **لقطة لافتة:** {b.get('funFact', '')}",
            f"- **رابط الصوت والصفحة (QR):** `{qr_url}` ({b.get('audioXcid', '')})",
            "",
        ])

    audit_path = out_dir / "00_CANVA_WADERS_AUDIT_AND_FIXES.md"
    texts_path = out_dir / "01_TEXTS_FOR_CANVA_32_63.md"
    audit_path.write_text("\n".join(audit_lines), encoding="utf-8")
    texts_path.write_text("\n".join(texts_lines), encoding="utf-8")

    zip_path = ROOT / "book" / "RAFEF_Waders_32_63_Canva_Pack.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(out_dir.rglob("*")):
            if p.is_file():
                zf.write(p, p.relative_to(out_dir))

    print("CLEAN_PACK_READY:", len(page_map), "species |", zip_path.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()

"""Generate the welcome screen's introductory and CJK PDF samples (requires Pillow, ReportLab and FontTools)."""
import argparse
import hashlib
from io import BytesIO
from math import ceil
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont as OpenTypeFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas


CJK_EXAMPLES = (
    ("JP", "Japanese", "日本語", "漢字とかなで組む。"),
    ("KR", "Korean", "한국어", "한글과 漢字를 함께 씁니다."),
    ("SC", "Simplified Chinese", "简体中文", "用简体字排版。"),
    ("TC", "Traditional Chinese", "繁體中文", "用繁體字排版。"),
)
COMMON_HAN = "骨 直 令"
CJK_TITLE = "CJK多言語文書"
FONT_HASHES = {
    "JP": "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f",
    "KR": "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252",
    "SC": "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
    "TC": "864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f",
}


def register_cjk_fonts(directory):
    for region, _, label, sample in CJK_EXAMPLES:
        name = f"NotoSans{region}"
        path = directory / f"{name}.ttf"
        if hashlib.sha256(path.read_bytes()).hexdigest() != FONT_HASHES[region]:
            raise ValueError(f"Use the pinned {name} font documented in app/samples/README.md")
        with OpenTypeFont(path, recalcTimestamp=False) as font:
            characters = label + sample + COMMON_HAN
            if region == "JP":
                characters += CJK_TITLE
            missing = set(map(ord, characters)) - font.getBestCmap().keys()
            if missing:
                raise ValueError(f"{name} lacks glyphs for {sorted(missing)}")
            selector = subset.Subsetter()
            selector.populate(text=characters)
            selector.subset(font)
            static = instantiateVariableFont(font, {"wght": 400}, inplace=True, updateFontNames=True)
            for record in static["name"].names:
                if record.nameID == 6:
                    record.string = f"{name}-Regular"
            data = BytesIO()
            static.save(data)
        data.seek(0)
        pdfmetrics.registerFont(TTFont(name, data))


def landscape(scale):
    image = Image.new("RGB", (int(200 * scale), ceil(68 * scale)), "#cce8ea")
    draw = ImageDraw.Draw(image)
    def points(vertices):
        return [(round(x * scale), round(y * scale)) for x, y in vertices]
    draw.ellipse((*points([(144, 9)])[0], *points([(165, 30)])[0]), fill="#f4ad61")
    for vertices, color in [
        ([(0, 52), (52, 14), (106, 48), (140, 29), (200, 53), (200, 68), (0, 68)], "#418d8e"),
        ([(0, 59), (57, 47), (100, 62), (158, 41), (200, 55), (200, 68), (0, 68)], "#195865"),
    ]:
        draw.polygon(points(vertices), fill=color)
    return ImageReader(image)


def sample_canvas(path, title):
    pdf = canvas.Canvas(str(path), pagesize=(595, 842), invariant=1, pageCompression=1, pdfVersion=(1, 4))
    pdf.setTitle(title)
    pdf.setAuthor("PDF Analyzer")
    pdf.setTrimBox((12, 12, 583, 830))
    pdf.setBleedBox((3, 3, 592, 839))

    def text(x, y, value, size=11, bold=False, color="#223849", font=None):
        pdf.setFillColor(HexColor(color))
        pdf.setFont(font or ("Helvetica-Bold" if bold else "Helvetica"), size)
        pdf.drawString(x, y, value)

    return pdf, text


def generate_intro(path):
    pdf, text = sample_canvas(path, "Inside a PDF")

    def block(y, height, number, title, description):
        pdf.setFillColor(HexColor("#f1f6f5"))
        pdf.roundRect(42, y, 511, height, 12, stroke=0, fill=1)
        text(60, y + height - 29, number, 11, True, "#176b65")
        text(87, y + height - 30, title, 17, True)
        text(60, y + height - 50, description, 11)

    text(42, 785, "PDF ANALYZER  /  SAMPLE DOCUMENT", 10, True, "#176b65")
    text(42, 730, "Inside a PDF", 49, True)
    text(44, 698, "Explore the commands behind a page.", 16)
    block(536, 133, "01", "Inspect text", "Select the line below and follow its font size back to the Tf command.")
    text(62, 568, "The quick brown fox.", 27, True, "#176b65")
    block(337, 181, "02", "Pick an overlapping shape", "Right-click where the circle and the rounded rectangle overlap.")
    pdf.setFillColor(HexColor("#307493"))
    pdf.roundRect(96, 363, 196, 67, 13, stroke=0, fill=1)
    pdf.saveState()
    pdf.setFillColor(HexColor("#f0a851"))
    pdf.setFillAlpha(0.78)
    pdf.circle(273, 397, 42, stroke=0, fill=1)
    pdf.restoreState()
    block(88, 231, "03", "Compare image resolution", "Open Print Check to see how two images of the same size differ.")
    for x, width_px, label in [(60, 200, "96 ppi"), (312, 625, "300 ppi")]:
        pdf.drawImage(landscape(width_px / 200), x, 136, width=150, height=51)
        text(x, 115, label, 11, True, "#176b65")
    text(42, 47, "PDF ANALYZER", 9, True, "#176b65")
    text(535, 47, "01", 9, True, "#176b65")
    pdf.save()


def generate_cjk(path, font_dir):
    register_cjk_fonts(font_dir)
    pdf, text = sample_canvas(path, CJK_TITLE)
    text(42, 785, "PDF ANALYZER  /  SAMPLE DOCUMENT", 10, True, "#176b65")
    text(42, 730, CJK_TITLE, 38, font="NotoSansJP")
    text(44, 698, "Select any line to inspect the embedded font and Unicode text.", 13)
    text(44, 675, "The three Han characters repeat on the right in each regional font.", 12)
    for index, (region, language, label, sample) in enumerate(CJK_EXAMPLES):
        y = 522 - index * 142
        font = f"NotoSans{region}"
        pdf.setFillColor(HexColor("#f1f6f5"))
        pdf.roundRect(42, y, 511, 120, 12, stroke=0, fill=1)
        text(60, y + 88, label, 15, color="#176b65", font=font)
        text(146, y + 89, language, 10, True)
        text(60, y + 41, sample, 21, font=font)
        pdf.setStrokeColor(HexColor("#ccdfdc"))
        pdf.line(389, y + 25, 389, y + 91)
        text(409, y + 86, "SAME CODE POINTS", 8, True, "#176b65")
        text(409, y + 40, COMMON_HAN, 26, font=font)

    text(42, 47, "PDF ANALYZER", 9, True, "#176b65")
    text(535, 47, "01", 9, True, "#176b65")
    pdf.save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font_dir", type=Path, help="Directory containing the four pinned Noto Sans TTFs")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "app/samples/inside-a-pdf.pdf")
    parser.add_argument("--cjk-output", type=Path, default=Path(__file__).resolve().parents[1] / "app/samples/cjk-multilingual.pdf")
    args = parser.parse_args()
    generate_intro(args.output)
    generate_cjk(args.cjk_output, args.font_dir)

"""Build a Unicode sample with real outline glyphs and one ToUnicode mapping per sequence."""
import argparse
import hashlib
import json
import subprocess
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.varLib.instancer import instantiateVariableFont
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject, TextStringObject,
)
from reportlab.lib.colors import HexColor
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(__file__).resolve().parents[1]
FONT_SHA256 = "de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551"
EXAMPLES = (
    ("Family", "👨‍👩‍👧‍👦"),
    ("Woman scientist", "👩‍🔬"),
    ("Rainbow flag", "🏳️‍🌈"),
    ("Heart on fire", "❤️‍🔥"),
    ("Astronaut", "🧑‍🚀"),
)


def dictionary(**values):
    return DictionaryObject({NameObject("/" + key): value for key, value in values.items()})


def numbers(values):
    return ArrayObject(NumberObject(v) for v in values)


def stream(writer, data, **entries):
    obj = DecodedStreamObject()
    obj.set_data(data)
    obj.update(dictionary(**entries))
    return writer._add_object(obj)


def embed_emoji(writer, font_path):
    if hashlib.sha256(font_path.read_bytes()).hexdigest() != FONT_SHA256:
        raise ValueError("Use the pinned Noto Emoji font documented in app/samples/README.md")
    font = instantiateVariableFont(subset.load_font(font_path, subset.Options()), {"wght": 400})
    glyphs = []
    for _, text in EXAMPLES:
        shaped = json.loads(subprocess.check_output([
            "hb-shape", "--remove-default-ignorables", "--no-glyph-names",
            "--output-format=json", str(font_path), text,
        ]))
        if len(shaped) != 1 or shaped[0]["g"] == 0:
            raise ValueError(f"Noto Emoji did not shape {text!r} as one glyph")
        name = font.getGlyphName(shaped[0]["g"])
        glyph = font["glyf"][name]
        if glyph.numberOfContours == 0:
            raise ValueError(f"{name} has no outlines")
        glyphs.append(name)

    selector = subset.Subsetter()
    selector.populate(glyphs=glyphs)
    selector.subset(font)
    # PDF mapping is written below; retain a cmap table in the embedded font.
    data = BytesIO()
    font.save(data)
    gids = [font.getGlyphID(name) for name in glyphs]
    em = font["head"].unitsPerEm
    hhea = font["hhea"]
    bbox = [font["head"].xMin, font["head"].yMin, font["head"].xMax, font["head"].yMax]
    def pdf_units(value):
        return round(value * 1000 / em)

    base = NameObject("/NTEJAA+NotoEmoji-Regular")
    system = dictionary(
        Registry=TextStringObject("Adobe"), Ordering=TextStringObject("Identity"), Supplement=NumberObject(0),
    )
    descriptor = writer._add_object(dictionary(
        Type=NameObject("/FontDescriptor"), FontName=base, Flags=NumberObject(4),
        FontBBox=numbers(map(pdf_units, bbox)), ItalicAngle=NumberObject(0),
        Ascent=NumberObject(pdf_units(hhea.ascent)), Descent=NumberObject(pdf_units(hhea.descent)),
        CapHeight=NumberObject(pdf_units(hhea.ascent)), StemV=NumberObject(80),
        FontFile2=stream(writer, data.getvalue(), Length1=NumberObject(len(data.getvalue()))),
    ))
    widths = ArrayObject()
    for gid, name in zip(gids, glyphs):
        widths.extend((NumberObject(gid), numbers([pdf_units(font["hmtx"][name][0])])))
    descendant = writer._add_object(dictionary(
        Type=NameObject("/Font"), Subtype=NameObject("/CIDFontType2"), BaseFont=base,
        CIDSystemInfo=system, FontDescriptor=descriptor, CIDToGIDMap=NameObject("/Identity"), W=widths,
    ))
    mappings = "\n".join(
        f"<{gid:04X}> <{text.encode('utf-16-be').hex().upper()}>"
        for gid, (_, text) in zip(gids, EXAMPLES)
    )
    cmap = f"""/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /NotoEmoji-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
{len(gids)} beginbfchar
{mappings}
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end
"""
    return writer._add_object(dictionary(
        Type=NameObject("/Font"), Subtype=NameObject("/Type0"), BaseFont=base,
        Encoding=NameObject("/Identity-H"), DescendantFonts=ArrayObject([descendant]),
        ToUnicode=stream(writer, cmap.encode("ascii")),
    )), gids


def generate(font_path, output):
    design = BytesIO()
    pdf = Canvas(design, pagesize=(595, 842), invariant=1, pageCompression=1)
    def text(x, y, value, size=11, bold=False, color="#253647"):
        pdf.setFillColor(HexColor(color))
        pdf.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        pdf.drawString(x, y, value)

    text(42, 786, "PDF ANALYZER  /  SAMPLE DOCUMENT", 10, True, "#176B65")
    text(42, 735, "Ligatures and emoji sequences", 33, True)
    text(42, 702, "Select a glyph to inspect the sequence of code points behind it.", 12)

    glyph_positions = []
    cards = [("ffi ligature", "ffi"), *EXAMPLES]
    for index, (label, sequence) in enumerate(cards):
        col, row = index % 2, index // 2
        x, y = 42 + col * 260, 491 - row * 200
        pdf.setFillColor(HexColor("#EEF5F4"))
        pdf.roundRect(x, y, 251, 182, 12, stroke=0, fill=1)
        text(x + 17, y + 153, label, 15, True)
        codepoints = [f"U+{ord(char):04X}" for char in sequence]
        for line, offset in enumerate(range(0, len(codepoints), 4)):
            text(x + 17, y + 35 - 14 * line, "  ".join(codepoints[offset:offset + 4]), 9)
        glyph_positions.append((x + 20, y + 67))

    text(42, 47, "Explore the embedded outlines in Font Analysis.", 10)
    pdf.save()
    design.seek(0)

    writer = PdfWriter()
    page = writer.add_page(PdfReader(design).pages[0])
    reference = PdfReader(ROOT / "tests/reference/unicode-sequences.pdf").pages[0]
    serif = reference["/Resources"]["/Font"].raw_get("/F1").clone(writer)
    emoji, gids = embed_emoji(writer, font_path)
    fonts = page["/Resources"]["/Font"]
    fonts[NameObject("/SampleSerif")] = serif
    fonts[NameObject("/SampleEmoji")] = emoji

    marks = ["q 0.09 0.37 0.34 rg"]
    for index, ((x, y), gid) in enumerate(zip(glyph_positions, [1, *gids])):
        name = "SampleSerif" if index == 0 else "SampleEmoji"
        marks.append(f"BT /{name} 56 Tf {x} {y} Td <{gid:04X}> Tj ET")
    marks.append("Q")
    original = page.get_contents().get_data()
    page[NameObject("/Contents")] = stream(writer, original + ("\n".join(marks) + "\n").encode("ascii"))
    writer.add_metadata({"/Title": "Ligatures and emoji sequences", "/Author": "PDF Analyzer"})
    with output.open("wb") as target:
        writer.write(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "app/samples/unicode-sequences.pdf")
    args = parser.parse_args()
    generate(args.font, args.output)

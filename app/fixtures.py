"""Small deterministic PDF with known geometry, shared/nested Forms and CJK text."""
from pathlib import Path

from pypdf import PdfWriter
from pypdf.generic import (ArrayObject, DictionaryObject, NameObject, NumberObject,
                           DecodedStreamObject)


def dictionary(**values):
    return DictionaryObject({NameObject('/' + k): v for k, v in values.items()})


def numbers(*values):
    return ArrayObject([NumberObject(v) for v in values])


def create_fixture(path: Path):
    writer = PdfWriter()
    page = writer.add_blank_page(600, 700)
    font = writer._add_object(dictionary(Type=NameObject('/Font'), Subtype=NameObject('/Type1'),
                                         BaseFont=NameObject('/Helvetica')))
    cid = dictionary(Type=NameObject('/Font'), Subtype=NameObject('/CIDFontType0'),
                     BaseFont=NameObject('/HeiseiMin-W3'), DW=NumberObject(1000))
    from pypdf.generic import TextStringObject
    cid[NameObject('/CIDSystemInfo')] = dictionary(Registry=TextStringObject('Adobe'),
                                                  Ordering=TextStringObject('Japan1'), Supplement=NumberObject(2))
    japanese = writer._add_object(dictionary(Type=NameObject('/Font'), Subtype=NameObject('/Type0'),
        BaseFont=NameObject('/HeiseiMin-W3'), Encoding=NameObject('/UniJIS-UCS2-H'),
        DescendantFonts=ArrayObject([writer._add_object(cid)])))

    def stream(data, **attrs):
        obj = DecodedStreamObject()
        obj.update(dictionary(**attrs))
        obj.set_data(data)
        return writer._add_object(obj)

    image = stream(bytes([35, 155, 160, 245, 185, 60] * 2), Type=NameObject('/XObject'),
        Subtype=NameObject('/Image'), Width=NumberObject(2), Height=NumberObject(2),
        ColorSpace=NameObject('/DeviceRGB'), BitsPerComponent=NumberObject(8))
    inner = stream(b'0.15 0.55 0.75 rg 0 0 80 40 re f\n',
                   Type=NameObject('/XObject'), Subtype=NameObject('/Form'), BBox=numbers(0, 0, 80, 40),
                   Resources=dictionary())
    outer = stream(b'q 1 0 0 1 10 10 cm /Inner Do Q\n', Type=NameObject('/XObject'),
                   Subtype=NameObject('/Form'), BBox=numbers(0, 0, 100, 60),
                   Resources=dictionary(XObject=dictionary(Inner=inner)))
    resources = dictionary(Font=dictionary(F1=font, FJ=japanese), XObject=dictionary(Fm=outer, Im=image))
    # Inherit Resources through /Pages; split Contents while q stays open.
    page[NameObject('/Parent')].get_object()[NameObject('/Resources')] = resources
    page.pop(NameObject('/Resources'), None)
    first = stream(b'''BT /F1 24 Tf 40 650 Td (PDF Structure / provenance probe) Tj ET
BT /FJ 18 Tf 40 615 Td <65e5672c8a9e> Tj ET
0.15 0.55 0.75 rg 40 500 120 60 re f
0.8 0.3 0.15 RG 3 w 210 500 m 330 560 l S
q 1 0 0 1 40 380 cm /Fm Do Q
q 1.5 0 0 1.5 240 380 cm /Fm Do Q
q 90 0 0 60 40 260 cm /Im Do Q
q 45 0 0 30 240 260 cm /Im Do Q
q 40 150 70 40 re W n
''')
    second = stream(b'''0.7 0.3 0.5 rg 20 130 150 80 re f Q
q 30 0 0 30 180 160 cm BI /W 1 /H 1 /CS /RGB /BPC 8 ID \x00\xaa\xff EI Q
BT /F1 14 Tf 40 80 Td [(shared Forms) -100 ( / two image scales)] TJ ET
''')
    page[NameObject('/Contents')] = ArrayObject([first, second])
    # Nonzero CropBox origin + Rotate + UserUnit exercise coordinate conversion.
    page2 = writer.add_blank_page(600, 700)
    page2[NameObject('/Resources')] = resources
    page2[NameObject('/CropBox')] = numbers(20, 30, 580, 670)
    page2[NameObject('/Rotate')] = NumberObject(90)
    page2[NameObject('/UserUnit')] = NumberObject(2)
    page2[NameObject('/Contents')] = stream(b'q 100 0 0 50 100 100 cm /Im Do Q\n')
    writer.write(path)

import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from fontTools.cffLib import FDArrayIndex, FDSelect, FontDict
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DecodedStreamObject, DictionaryObject, NameObject,
    NumberObject, TextStringObject,
)

from app.font_inspection import inspect_font
from app.node_glyphs import initial_cid_index, node_glyphs, unused_empty_glyphs
from app.trace import prepare


def dictionary(**entries):
    return DictionaryObject({NameObject('/' + key): value for key, value in entries.items()})


def stream(writer, data):
    obj = DecodedStreamObject()
    obj.set_data(data)
    return writer._add_object(obj)


def truetype_program(*, include_cmap=False, extra_empty=False):
    builder = FontBuilder(1000, isTTF=True)
    order = ['.notdef', 'sample', 'space', 'unused'] if extra_empty else ['.notdef', 'sample']
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap({0x3087: 'sample'})
    pen = TTGlyphPen(None)
    pen.moveTo((50, 50))
    pen.lineTo((450, 50))
    pen.lineTo((250, 450))
    pen.closePath()
    builder.setupGlyf({name: pen.glyph() if name == 'sample' else TTGlyphPen(None).glyph() for name in order})
    builder.setupHorizontalMetrics({name: (500, 50 if name == 'sample' else 0) for name in order})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupNameTable({'familyName': 'PDF Analyzer Test', 'styleName': 'Regular'})
    builder.setupOS2()
    builder.setupPost(keepGlyphNames=False)
    if not include_cmap:
        del builder.font['cmap']
    data = io.BytesIO()
    builder.save(data)
    return data.getvalue()


def cff_program(cids, ordering, *, wrapped=False):
    names = ['.notdef', *(f'cid{cid:05}' for cid in cids)]
    builder = FontBuilder(1000, isTTF=False)
    builder.setupGlyphOrder(names)
    pen = T2CharStringPen(500, None)
    builder.setupCFF('CIDTestFont', {'ROS': ('Adobe', ordering, 7)},
                     {name: pen.getCharString() for name in names}, {})
    cff = builder.font['CFF '].cff
    top = cff.topDictIndex[0]
    top.CIDCount = max(cids) + 1
    top.FDArray = FDArrayIndex()
    font_dict = FontDict()
    font_dict.Private = top.Private
    top.FDArray.append(font_dict)
    del top.Private
    top.FDSelect = FDSelect(format=0)
    top.FDSelect.gidArray = [0] * len(names)
    data = io.BytesIO()
    if wrapped:
        builder.setupCharacterMap({})
        builder.setupHorizontalMetrics({name: (500, 0) for name in names})
        builder.setupHorizontalHeader(ascent=800, descent=-200)
        builder.setupNameTable({'familyName': 'PDF Analyzer CFF Test', 'styleName': 'Regular'})
        builder.setupOS2()
        builder.setupPost()
        builder.save(data)
    else:
        cff.compile(data, builder.font)
    return data.getvalue()


class PdfIssueRegressions(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name) / 'sample.pdf'

    def test_empty_content_stream_does_not_stop_analysis(self):
        writer = PdfWriter()
        empty = stream(writer, b'')
        blanks = [b'', b' \t\n', b'% Comment only\n', b'']
        for index, data in enumerate(blanks):
            blank = writer.add_blank_page(100, 100)
            content = DecodedStreamObject()
            content.set_data(data)
            if index == len(blanks) - 1:
                content = content.flate_encode()
            blank[NameObject('/Contents')] = empty if index == 0 else writer._add_object(content)
        drawing = writer.add_blank_page(100, 100)
        form = stream(writer, b'')
        form.get_object().update(dictionary(
            Type=NameObject('/XObject'), Subtype=NameObject('/Form'),
            BBox=ArrayObject([NumberObject(value) for value in (0, 0, 100, 100)]),
        ))
        drawing[NameObject('/Resources')] = dictionary(XObject=dictionary(Fm=form))
        drawing[NameObject('/Contents')] = ArrayObject([
            stream(writer, b'q'), empty,
            stream(writer, b'/Fm Do 10 10 20 20 re f'), empty, stream(writer, b'Q'),
        ])
        writer.write(self.source)
        qpdf_result = SimpleNamespace(returncode=0, stdout=json.dumps({'qpdf': [{}, {}]}), stderr=b'')
        trace = self.source.with_name('trace.pdf')
        result = prepare(self.source, trace, qpdf_result=qpdf_result)
        self.assertEqual([page['rows'] for page in result['pages'][:-1]], [[] for _ in blanks])
        self.assertEqual([row['operator'] for row in result['pages'][-1]['rows']], ['q', 'Do', 're', 'f', 'Q'])
        self.assertEqual(result['pages'][-1]['rows'][1]['children'], [])
        self.assertFalse(result['warnings'])
        pages = PdfReader(trace).pages
        self.assertEqual([page['/Contents'].get_data() for page in pages[:-1]], blanks)
        painted = [item.get_object().get_data() for item in pages[-1]['/Contents']]
        self.assertEqual(painted[:2], [b'q', b''])
        self.assertEqual(painted[-2:], [b'', b'Q'])
        self.assertEqual(painted[2].count(b'BMC'), 2)
        self.assertEqual(painted[2].count(b'EMC'), 2)
        self.assertEqual(pages[-1]['/Resources']['/XObject']['/Fm'].get_data(), b'')

    def font_fixture(self, encoding, *, truetype=False, cff=False, to_unicode=None,
                     cid=7926, code=None, collection='Japan1', cid_info=None,
                     cff_ordering='Japan1', include_cmap=False, repeat=False, wrapped_cff=False, extra_empty=False):
        writer = PdfWriter()
        page = writer.add_blank_page(100, 100)
        descendant = dictionary(
            Type=NameObject('/Font'),
            Subtype=NameObject('/CIDFontType2' if truetype else '/CIDFontType0'),
            BaseFont=NameObject('/TestFont'),
            CIDSystemInfo=cid_info if cid_info is not None else dictionary(
                Registry=TextStringObject('Adobe'), Ordering=TextStringObject(collection),
                Supplement=NumberObject(7),
            ),
        )
        if truetype:
            descendant[NameObject('/FontDescriptor')] = writer._add_object(dictionary(
                Type=NameObject('/FontDescriptor'), FontFile2=stream(writer, truetype_program(include_cmap=include_cmap, extra_empty=extra_empty)),
            ))
            gids = b'\x00\x01\x00\x02\x00\x03' if extra_empty else b'\x00\x01'
            descendant[NameObject('/CIDToGIDMap')] = stream(writer, bytes(cid * 2) + gids)
        if cff:
            program = stream(writer, cff_program([cid], cff_ordering, wrapped=wrapped_cff))
            program.get_object()[NameObject('/Subtype')] = NameObject(
                '/OpenType' if wrapped_cff else '/CIDFontType0C',
            )
            descendant[NameObject('/FontDescriptor')] = writer._add_object(dictionary(
                Type=NameObject('/FontDescriptor'), FontFile3=program,
            ))
        font = dictionary(Type=NameObject('/Font'), Subtype=NameObject('/Type0'),
                          BaseFont=NameObject('/TestFont'), Encoding=NameObject(encoding),
                          DescendantFonts=ArrayObject([writer._add_object(descendant)]))
        if to_unicode:
            font[NameObject('/ToUnicode')] = stream(writer, to_unicode)
        ref = writer._add_object(font)
        code = cid if code is None else code
        operands = f'<{code:04X}>'
        if repeat:
            operands = f'{operands} -100 {operands}'
        if extra_empty:
            operands += f' <{code + 1:04X}>'
        content = stream(writer, f'BT /F1 10 Tf [{operands}] TJ ET'.encode('ascii'))
        page[NameObject('/Contents')] = content
        page[NameObject('/Resources')] = dictionary(Font=dictionary(F1=ref))
        writer.write(self.source)
        return ref.idnum, {'stream': content.idnum, 'generation': 0, 'index': 2}

    def test_vertical_collection_resolves_small_kana_without_tounicode(self):
        for encoding, expected in [('/Identity-V', 'ょ'), ('/Identity-H', '')]:
            with self.subTest(encoding=encoding):
                font, context = self.font_fixture(encoding)
                listing = inspect_font(self.source, font, 0)
                node = node_glyphs(self.source, font, 0, context, listing)
                glyph = node['entries'][1]
                self.assertEqual(glyph['cid'], 7926)
                self.assertIsNone(glyph['text'])
                self.assertEqual(glyph['glyph']['character'], expected)
                self.assertEqual(glyph['glyph']['unicode_source'], 'Adobe-Japan1' if expected else None)

    def test_cid_truetype_without_cmap_lists_glyphs_and_resolves_text(self):
        font, context = self.font_fixture('/Identity-V', truetype=True)
        listing = inspect_font(self.source, font, 0)
        self.assertNotIn('CMap', listing['font'])
        glyph = listing['glyphs'][1]
        self.assertEqual(glyph['cids'], [7926])
        node = node_glyphs(self.source, font, 0, context, listing)
        self.assertEqual(node['entries'][1]['glyph']['character'], 'ょ')
        result = inspect_font(self.source, font, 0, glyph['Name'], cid=7926)
        self.assertTrue(result['path'])
        self.assertEqual(result['cid_details']['cid'], 7926)

    def test_tounicode_stays_separate_from_collection_fallback(self):
        font, context = self.font_fixture(
            '/Identity-V', to_unicode=b'1 beginbfchar <1EF6> <3088> endbfchar',
        )
        listing = inspect_font(self.source, font, 0)
        glyph = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
        self.assertEqual(glyph['text'], 'よ')
        self.assertEqual(glyph['glyph']['character'], 'ょ')


    def test_embedded_cff_resolves_vertical_kana_for_identity_and_predefined_cmaps(self):
        cases = [('/Identity-V', 7926, 7926, 'ょ'), ('/Identity-H', 7926, 7926, ''),
                 ('/V', 0x2467, 7926, 'ょ'), ('/H', 0x2467, 912, 'ょ')]
        for encoding, code, cid, text in cases:
            with self.subTest(encoding=encoding):
                font, context = self.font_fixture(encoding, cff=True, code=code, cid=cid)
                listing = inspect_font(self.source, font, 0)
                glyph = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
                self.assertEqual(glyph['cid'], cid)
                self.assertEqual(glyph['glyph']['Name'], f'cid{cid:05}')
                self.assertEqual(glyph['glyph']['character'], text)

    def test_vertical_lookup_preserves_existing_collection_candidate(self):
        # The Adobe-Japan1 tables assign different characters to CID 736 in H and V.
        for embedded in (False, True):
            with self.subTest(embedded=embedded):
                font, context = self.font_fixture('/Identity-V', cid=736, cff=embedded)
                listing = inspect_font(self.source, font, 0)
                glyph = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
                self.assertEqual(glyph['glyph']['character'], '→')

    def test_cid_truetype_horizontal_with_tounicode(self):
        font, context = self.font_fixture(
            '/Identity-H', truetype=True, cid=912,
            to_unicode=b'1 beginbfchar <0390> <3088> endbfchar',
        )
        listing = inspect_font(self.source, font, 0)
        entry = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
        self.assertEqual(entry['text'], 'よ')
        self.assertEqual(entry['glyph']['character'], 'ょ')
        self.assertIsNone(entry['glyph']['cid'])
        result = inspect_font(self.source, font, 0, entry['glyph']['Name'], cid=912)
        self.assertTrue(result['path'])
        self.assertEqual(result['pdf_tounicode']['mappings'][0]['text'], 'よ')

    def test_unavailable_collection_preserves_tounicode(self):
        for cid_info in (None, NameObject('/Invalid')):
            with self.subTest(cid_info=cid_info):
                font, context = self.font_fixture(
                    '/Identity-V', cff=True, collection='Identity', cid_info=cid_info, cff_ordering='Identity',
                    to_unicode=b'1 beginbfchar <1EF6> <3087> endbfchar',
                )
                listing = inspect_font(self.source, font, 0)
                entry = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
                self.assertEqual(entry['text'], 'ょ')
                self.assertEqual(entry['glyph']['character'], '')


    def test_cff_fallback_uses_embedded_collection_when_pdf_dictionary_differs(self):
        cases = [('Japan1', 'Identity', None, 7926, 'ょ'),
                 ('Japan1', 'Identity', NameObject('/Invalid'), 912, 'ょ'),
                 ('Identity', 'Japan1', None, 7926, '')]
        for wrapped in (False, True):
            for cff_ordering, collection, cid_info, cid, text in cases:
                with self.subTest(wrapped=wrapped, cff=cff_ordering, pdf=collection, cid=cid):
                    font, context = self.font_fixture(
                        '/Identity-V', cff=True, cff_ordering=cff_ordering, wrapped_cff=wrapped,
                        collection=collection, cid_info=cid_info, cid=cid, repeat=True,
                    )
                    listing = inspect_font(self.source, font, 0)
                    entries = node_glyphs(self.source, font, 0, context, listing)['entries']
                    self.assertEqual([entry['value'] for entry in entries if entry['kind'] == 'adjustment'], [-100])
                    self.assertEqual([entry['glyph']['character'] for entry in entries
                                      if entry['kind'] == 'glyph'], [text, text])

    def test_cid_truetype_keeps_embedded_cmap_candidate(self):
        font, context = self.font_fixture('/Identity-V', truetype=True, cid=736, include_cmap=True)
        listing = inspect_font(self.source, font, 0)
        entry = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
        self.assertEqual(entry['glyph']['character'], 'ょ')
        self.assertEqual(entry['glyph']['unicode_source'], 'OpenType cmap')


    def test_cid_truetype_with_predefined_cmaps_and_unknown_collection(self):
        cases = [('/V', 0x2467, 7926, 'Japan1', 'ょ'), ('/H', 0x2467, 912, 'Japan1', 'ょ'),
                 ('/Identity-V', 7926, 7926, 'Identity', '')]
        for encoding, code, cid, collection, text in cases:
            with self.subTest(encoding=encoding, collection=collection):
                font, context = self.font_fixture(
                    encoding, truetype=True, code=code, cid=cid, collection=collection,
                )
                listing = inspect_font(self.source, font, 0)
                entry = node_glyphs(self.source, font, 0, context, listing)['entries'][1]
                self.assertEqual(entry['cid'], cid)
                self.assertEqual(entry['glyph']['character'], text)

    def test_hide_only_unused_empty_gids(self):
        font, context = self.font_fixture(
            '/Identity-H', truetype=True, cid=912, extra_empty=True,
            to_unicode=b'2 beginbfchar <0390> <3087> <0391> <0020> endbfchar',
        )
        stream_ref = f"{context['stream']} {context['generation']} R"
        source = dict(operator='TJ', stream=stream_ref, index=context['index'], font={'ref': f'{font} 0 R'})
        manifest = {'pages': [{'number': 1, 'rows': [source]}], 'sources': {'s1': source}}
        index_file = self.source.with_name('initial-cid-index.json')
        index_file.write_text(json.dumps(initial_cid_index(manifest)))
        listing = inspect_font(self.source, font, 0, include_empty=True)
        self.assertEqual([g['GID'] for g in listing['glyphs'] if g.get('empty_outline')], [0, 2, 3])
        self.assertEqual(unused_empty_glyphs(self.source, font, 0, listing), [(0, 0), (0, 3)])
        node = node_glyphs(self.source, font, 0, context, listing)
        self.assertEqual(node['entries'][-1]['text'], ' ')
        self.assertEqual(node['entries'][-1]['glyph']['GID'], 2)

        # An unvisited form may use another GID. Keep all candidates in that case.
        manifest['structure'] = {'qpdf': [{}, {'obj:99 0 R': {'stream': {'dict': {
            '/Subtype': '/Form', '/Length': 10,
        }}}}]}
        index_file.write_text(json.dumps(initial_cid_index(manifest)))
        self.assertEqual(unused_empty_glyphs(self.source, font, 0, listing), [])

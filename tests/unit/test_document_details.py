import io
import unittest
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject, TextStringObject, NumberObject, ArrayObject, DecodedStreamObject
from app.document_metadata import document_details

class DocumentDetailsTest(unittest.TestCase):
    def pdf(self, xml):
        writer=PdfWriter();page=writer.add_blank_page(300,400)
        writer.add_metadata({'/GTS_PDFXVersion':'PDF/X-4'})
        stream=DecodedStreamObject();stream.set_data(xml)
        stream.update({NameObject('/Type'):NameObject('/Metadata'),NameObject('/Subtype'):NameObject('/XML')})
        writer.root_object[NameObject('/Metadata')]=writer._add_object(stream)
        annotation=DictionaryObject({NameObject('/Subtype'):NameObject('/Text'),NameObject('/Contents'):TextStringObject('<script>bad()</script>'),NameObject('/T'):TextStringObject('Author'),NameObject('/F'):NumberObject(4),NameObject('/Rect'):ArrayObject([NumberObject(n) for n in [1,2,20,30]])})
        page[NameObject('/Annots')]=writer._add_object(ArrayObject([writer._add_object(annotation)]))
        writer.add_outline_item('Chapter',0)
        data=io.BytesIO();writer.write(data);data.seek(0);return data
    def test_namespaces_attributes_and_children(self):
        data=document_details(self.pdf(b'<x xmlns:a="http://www.aiim.org/pdfa/ns/id/" xmlns:u="http://www.aiim.org/pdfua/ns/id/" a:part="3"><a:conformance>U</a:conformance><u:part>1</u:part></x>'))
        self.assertEqual({r['standard'] for r in data['declarations']},{'PDF/X','PDF/A','PDF/UA'})
        self.assertEqual(data['annotations'][0]['contents'],'<script>bad()</script>')
        self.assertTrue(data['annotations'][0]['print'])
        self.assertEqual(data['bookmarks'][0]['page'],1)
        self.assertFalse(data['errors'])
    def test_invalid_and_entity_xmp_preserves_other_sections(self):
        for xml in [b'<broken',b'<!DOCTYPE x [<!ENTITY a "expanded">]><x>&a;</x>']:
            data=document_details(self.pdf(xml))
            self.assertTrue(data['errors']);self.assertEqual(len(data['annotations']),1)
            self.assertFalse(data['xmp_fields'])
    def test_absent(self):
        w=PdfWriter();w.add_blank_page(300,400);b=io.BytesIO();w.write(b);b.seek(0)
        data=document_details(b);self.assertEqual(data['declarations'],[]);self.assertEqual(data['annotations'],[])

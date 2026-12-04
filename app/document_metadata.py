"""Decode qpdf binary Info strings without changing the original object tree."""
from pypdf.generic._utils import decode_pdfdocencoding


def decode_info(structure):
    objects = structure.get('qpdf', [{}, {}])[1]
    info = objects.get('trailer', {}).get('value', {}).get('/Info', {})
    if isinstance(info, str):
        info = objects.get('obj:' + info, {}).get('value', {})
    result = {}
    if not isinstance(info, dict):
        return result
    for key, value in info.items():
        if not isinstance(value, str) or not value.startswith('b:'):
            continue
        try:
            raw = bytes.fromhex(value[2:])
            if raw.startswith(b'\xfe\xff'):
                text, encoding = raw[2:].decode('utf-16-be'), 'UTF-16BE'
            else:
                try:
                    text, encoding = raw.decode('utf-8'), 'UTF-8'
                except UnicodeDecodeError:
                    text, encoding = decode_pdfdocencoding(raw), 'PDFDocEncoding'
            result[key] = {'text': text, 'encoding': encoding}
        except (ValueError, UnicodeError):
            pass
    return result


def document_details(source, password=''):
    """Read declarations and annotations; neither validate conformance nor run actions."""
    from pypdf import PdfReader
    import xml.etree.ElementTree as ET
    reader = PdfReader(source)
    if reader.is_encrypted:
        reader.decrypt(password)
    def ref(value):
        value = getattr(value, 'indirect_reference', value)
        return f'{value.idnum} {value.generation} R' if hasattr(value, 'idnum') else None
    def scalar(value):
        value = value.get_object() if hasattr(value, 'get_object') else value
        return str(value) if value is not None else ''
    result = {'declarations': [], 'xmp': '', 'xmp_fields': [], 'annotations': [], 'bookmarks': [], 'errors': []}
    info = reader.metadata or {}
    for key in ('/GTS_PDFXVersion', '/GTS_PDFXConformance'):
        if key in info:
            result['declarations'].append({'standard': 'PDF/X', 'field': key, 'value': str(info[key]), 'source': 'Info'})
    namespaces = {'http://www.npes.org/pdfx/ns/id/': 'PDF/X',
                  'http://ns.adobe.com/pdfx/1.3/': 'PDF/X',
                  'http://www.aiim.org/pdfa/ns/id/': 'PDF/A',
                  'http://www.aiim.org/pdfua/ns/id/': 'PDF/UA'}
    try:
        metadata = reader.root_object.get('/Metadata')
        if metadata is not None:
            raw = metadata.get_object().get_data()
            result['xmp'] = raw.decode('utf-16' if raw.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig', errors='replace')
            # No DTD/entity expansion, including UTF-16 encoded declarations.
            if b'<!DOCTYPE' in raw.replace(b'\x00', b'').upper() or b'<!ENTITY' in raw.replace(b'\x00', b'').upper():
                raise ValueError('DTD/entity declarations are not supported')
            root = ET.fromstring(raw)
            def add(name, value):
                if not name.startswith('{') or not value.strip():
                    return
                namespace, field = name[1:].split('}', 1)
                row = {'namespace': namespace, 'field': field, 'value': value.strip()}
                result['xmp_fields'].append(row)
                if namespace in namespaces:
                    result['declarations'].append({'standard': namespaces[namespace], 'field': field, 'value': value.strip(), 'source': 'XMP'})
            for element in root.iter():
                if not len(element):
                    add(element.tag, element.text or '')
                for name, value in element.attrib.items():
                    add(name, value)
    except Exception as exc:
        result['errors'].append('XMP: ' + type(exc).__name__)
    for number, page in enumerate(reader.pages, 1):
        try:
            annotations = page.get('/Annots', [])
            annotations = annotations.get_object() if hasattr(annotations, 'get_object') else annotations
            for item in annotations:
                try:
                    annotation = item.get_object()
                    flags = int(annotation.get('/F', 0))
                    row = {'page': number, 'ref': ref(item), 'subtype': scalar(annotation.get('/Subtype')),
                           'contents': scalar(annotation.get('/Contents')), 'author': scalar(annotation.get('/T')),
                           'subject': scalar(annotation.get('/Subj')), 'field_type': scalar(annotation.get('/FT')),
                           'field_value': scalar(annotation.get('/V')), 'modified': scalar(annotation.get('/M')),
                           'flags': flags, 'print': bool(flags & 4 and not flags & 2),
                           'rect': [scalar(v) for v in annotation.get('/Rect', [])]}
                    action = annotation.get('/A')
                    if action is not None:
                        action = action.get_object()
                        row['action'] = scalar(action.get('/S'))
                        if '/URI' in action:
                            row['uri'] = scalar(action['/URI'])
                    result['annotations'].append(row)
                except Exception as exc:
                    result['errors'].append(f'Annotation page {number}: {type(exc).__name__}')
        except Exception as exc:
            result['errors'].append(f'Annotations page {number}: {type(exc).__name__}')
    try:
        def outline(items, depth=0):
            for item in items:
                if isinstance(item, list):
                    outline(item, depth + 1)
                else:
                    page = reader.get_destination_page_number(item)
                    result['bookmarks'].append({'title': str(item.title), 'depth': depth, 'page': page + 1 if page is not None and page >= 0 else None})
        outline(reader.outline)
    except Exception as exc:
        result['errors'].append('Bookmarks: ' + type(exc).__name__)
    return result

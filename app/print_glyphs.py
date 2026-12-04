"""Checks of used glyphs, independent of ToUnicode/extracted text."""
from io import BytesIO
from fontTools.ttLib import TTFont
from fontTools.agl import toUnicode
from fontTools.cffLib import CFFFontSet
from fontTools.encodings.StandardEncoding import StandardEncoding
from fontTools.encodings.MacRoman import MacRoman
from pdfminer.encodingdb import ENCODING
from pdfminer.cmapdb import CMapDB
from pypdf.generic import IndirectObject
from app.font_geometry import parse_type1
from app.node_glyphs import iter_rows

MAX_FONTS = 0
MAX_CODES = 0
MAX_ROWS = 0
MAX_PROGRAM = 0


def glyph_checker(font):
    composite = font.get('/Subtype') == '/Type0'
    descendant = font['/DescendantFonts'][0].get_object() if composite else font
    encoding = font.get('/Encoding')
    encoding = encoding.get_object() if encoding is not None else None
    cmap = None
    if composite and encoding not in ('/Identity-H', '/Identity-V'):
        if not isinstance(encoding, str): raise ValueError('encoding')
        cmap = CMapDB.get_cmap(encoding.lstrip('/')).code2cid
    descriptor = descendant.get('/FontDescriptor', {})
    descriptor = descriptor.get_object() if hasattr(descriptor, 'get_object') else descriptor
    program = next((descriptor[k].get_object() for k in ('/FontFile2','/FontFile3','/FontFile') if k in descriptor), None)
    vector = None
    names = None
    cid_to_gid = None
    unicode_map = None
    if descendant.get('/Subtype') == '/Type3':
        names = {str(k).lstrip('/') for k in font['/CharProcs']}
    elif program is None:
        raise ValueError('unembedded')
    else:
        raw = program.get_data()
        if MAX_PROGRAM and len(raw) > MAX_PROGRAM: raise ValueError('limit')
        if '/Length2' in program or raw.startswith(b'%!PS'):
            parsed = parse_type1(raw).font
            names = set(parsed['CharStrings'])
            vector = parsed.get('Encoding')
        elif program.get('/Subtype') in ('/Type1C','/CIDFontType0C'):
            cff = CFFFontSet(); cff.decompile(BytesIO(raw), None)
            top = cff[cff.fontNames[0]]
            names = set(top.charset)
            vector = getattr(top, 'Encoding', None)
            if vector == 'StandardEncoding': vector = StandardEncoding
            if composite:
                cids = {int(name[3:]) for name in names if name.startswith('cid') and name[3:].isdigit()}
                cid_to_gid = lambda cid: cid if cid in cids and cid != 0 else 0
        else:
            with TTFont(BytesIO(raw), lazy=True) as tt:
                order = tt.getGlyphOrder()
                count = len(order)
                if not composite:
                    if int(descriptor.get('/Flags', 0)) & 4: raise ValueError('encoding')
                    unicode_map = tt.getBestCmap()
                    if not unicode_map: raise ValueError('encoding')
                    names = set(order[1:])
            if composite and descendant.get('/Subtype') != '/CIDFontType2': raise ValueError('encoding')
            mapping = descendant.get('/CIDToGIDMap', '/Identity')
            mapping = mapping.get_object() if hasattr(mapping, 'get_object') else mapping
            if mapping == '/Identity': cid_to_gid = lambda cid: cid if cid < count else 0
            elif hasattr(mapping, 'get_data'):
                data = mapping.get_data()
                if len(data) > 131072 or len(data) % 2: raise ValueError('mapping')
                def mapped(cid):
                    gid = int.from_bytes(data[2*cid:2*cid+2], 'big')
                    return gid if gid < count else 0
                cid_to_gid = mapped
            else: raise ValueError('mapping')
    if composite and cid_to_gid is None: raise ValueError('encoding')
    if not composite:
        base = encoding.get('/BaseEncoding') if isinstance(encoding, dict) else encoding
        if base == '/WinAnsiEncoding':
            vector = ['.notdef'] * 256
            for name, standard, mac, win, pdf in ENCODING:
                if win is not None: vector[win] = name
        elif base == '/MacRomanEncoding': vector = MacRoman
        elif base == '/StandardEncoding': vector = StandardEncoding
        elif base is not None: raise ValueError('encoding')
        if not isinstance(vector, list):
            # Type3 requires explicit Differences; unspecified codes remain unknown.
            if descendant.get('/Subtype') == '/Type3': vector = [None] * 256
            else: raise ValueError('encoding')
        vector = list(vector)
        if isinstance(encoding, dict):
            code = 0
            for item in encoding.get('/Differences', []):
                if isinstance(item, int): code = item
                else:
                    if 0 <= code < len(vector): vector[code] = str(item).lstrip('/')
                    code += 1

    def check(raw):
        offset = 0
        while offset < len(raw):
            start = offset
            if not composite:
                code = raw[offset]; offset += 1
                name = vector[code] if code < len(vector) else None
                if unicode_map is not None and name not in (None, '.notdef'):
                    character = toUnicode(name)
                    missing = None if len(character) != 1 else unicode_map.get(ord(character)) not in names
                else:
                    missing = None if name is None else name == '.notdef' or name not in names
            elif cmap is None:
                offset = min(offset+2, len(raw))
                cid = int.from_bytes(raw[start:offset], 'big') if offset-start == 2 else None
                missing = None if cid is None else cid_to_gid(cid) == 0
            else:
                node = cmap
                while offset < len(raw) and isinstance(node, dict):
                    node = node.get(raw[offset]); offset += 1
                missing = None if not isinstance(node, int) else cid_to_gid(node) == 0
            yield raw[start:offset].hex().upper(), missing
    return check


def missing_glyphs(reader, pages, operations):
    group = {'key': 'glyphs', 'checked': 0, 'findings': []}
    cache = {}; codes = 0; row_count = 0; unknown = set()
    def unverified(ref, use, reason):
        if (ref, reason) in unknown: return
        unknown.add((ref, reason))
        group['findings'].append({'code': 'glyphUnverified', 'ref': ref, 'page': use['page'],
                                  'use': use, 'values': {'reason': reason}})
    for page in pages:
        for row in iter_rows(page.get('rows', [])):
            if row['operator'] not in ('Tj','TJ',"'",'"'): continue
            use = {'page': page['number'], 'key': row['key']}
            ref = row.get('font', {}).get('ref')
            row_count += 1
            if (MAX_ROWS and row_count > MAX_ROWS) or (MAX_CODES and codes >= MAX_CODES):
                unverified(ref, use, 'limit'); return group
            try:
                operands, operator = operations[(row['stream'], row['index'])]
                parts = operands[0] if operator == b'TJ' else [operands[-1]]
                raw_parts = [bytes(p) for p in parts if not isinstance(p, (int, float))]
                if not any(raw_parts): continue
                if ref not in cache:
                    if MAX_FONTS and len(cache) >= MAX_FONTS:
                        unverified(ref, use, 'limit'); continue
                    try:
                        number, generation, _ = ref.split()
                        cache[ref] = glyph_checker(reader.get_object(IndirectObject(int(number), int(generation), reader)))
                    except Exception:
                        cache[ref] = None
                check = cache[ref]
                if check is None:
                    unverified(ref, use, 'unsupported'); continue
                missing = set()
                for raw in raw_parts:
                    for code, absent in check(raw):
                        codes += 1
                        if MAX_CODES and codes > MAX_CODES:
                            unverified(ref, use, 'limit'); return group
                        if absent is None: unverified(ref, use, 'encoding')
                        else:
                            group['checked'] += 1
                            if absent: missing.add(code)
                if missing:
                    group['findings'].append({'code': 'missingGlyph', 'ref': ref, 'page': page['number'],
                        'use': use, 'values': {'codes': ' '.join(sorted(missing)[:16]), 'count': len(missing)}})
            except Exception:
                unverified(ref, use, 'unsupported')
    return group

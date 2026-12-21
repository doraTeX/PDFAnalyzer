"""Font-unit outlines and CFF structure; no rasterization or host font substitution."""
from io import BytesIO
from fontTools import agl, t1Lib
from fontTools.cffLib import CFFFontSet
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from pdfminer.cmapdb import CMapDB
from app.cid_mapping import cid_details
from app.font_metrics import opentype_metrics, postscript_metrics, add_metric


# These are the CID-to-Unicode tables shipped by the pinned pdfminer.six.
UNICODE_COLLECTIONS = {'Adobe-Japan1', 'Adobe-GB1', 'Adobe-CNS1', 'Adobe-Korea1'}


def unicode_info(name, ros=None, *, vertical=False):
    cid = int(name[3:]) if name.startswith('cid') and name[3:].isdigit() else None
    text, origin = '', None
    collection = f'{ros[0]}-{ros[1]}' if ros else None
    if cid is not None and collection in UNICODE_COLLECTIONS:
        # Keep existing collection mappings, supplementing missing CIDs in vertical text.
        for writing_mode in ((False, True) if vertical else (False,)):
            try:
                text = CMapDB.get_unicode_map(collection, vertical=writing_mode).get_unichr(cid)
                if text:
                    origin = collection
                    break
            except KeyError:
                continue
            except CMapDB.CMapNotFound:
                break
    if not text:
        text = agl.toUnicode(name)
        if text:
            origin = 'Adobe Glyph List'
    return {'cid': cid, 'unicode': ' '.join(f'U+{ord(c):04X}' for c in text),
            'character': text, 'unicode_source': origin}


def index_info(data, offset, strings=False):
    """CFF1 INDEX offsets (absolute byte positions, end exclusive)."""
    count = int.from_bytes(data[offset:offset+2], 'big')
    result = {'Offset': offset, 'Count': count, 'Entries': []}
    if not count:
        return result, offset+2
    size = data[offset+2]
    if not 1 <= size <= 4:
        raise ValueError('Invalid CFF INDEX offset size')
    start = offset+3
    offsets = [int.from_bytes(data[start+i*size:start+(i+1)*size], 'big') for i in range(count+1)]
    base = start+(count+1)*size-1
    if offsets[0] != 1 or base+offsets[-1] > len(data):
        raise ValueError('Invalid CFF INDEX bounds')
    for i in range(count):
        a, b = base+offsets[i], base+offsets[i+1]
        if a > b:
            raise ValueError('Invalid CFF INDEX order')
        entry = {'Index': i, 'Start': a, 'End': b, 'Length': b-a}
        if strings:
            entry['Value'] = data[a:b].decode('latin-1')
        result['Entries'].append(entry)
    result['OffSize'] = size
    return result, base+offsets[-1]


def cff_layout(data):
    if data[0] != 1:
        return {'Header': {'Major': data[0], 'Minor': data[1], 'HeaderSize': data[2]}}
    result = {'Header': {'Major': data[0], 'Minor': data[1], 'HeaderSize': data[2], 'OffSize': data[3]}}
    offset = data[2]
    for key, strings in [('Name INDEX', True), ('Top DICT INDEX', False), ('String INDEX', True), ('Global Subr INDEX', False)]:
        result[key], offset = index_info(data, offset, strings)
    for i, entry in enumerate(result['String INDEX']['Entries']):
        entry['SID'] = i+391
    return result


def parse_type1(data):
    font = t1Lib.T1Font.__new__(t1Lib.T1Font)
    font.data, font.encoding = data, 'ascii'
    font.parse()
    return font


def glyph_outline(data, subtype, name, font_index=0):
    tt = None
    ros = None
    metrics=[]
    if (subtype == 'Length1') or data.startswith(b'%!PS-AdobeFont'):
        font = parse_type1(data).font
        glyphset = font['CharStrings']
        matrix, font_box = font.get('FontMatrix'), font.get('FontBBox')
        metadata = unicode_info(name)
        metrics=postscript_metrics(font.get('FontInfo',{}),'Type1 FontInfo')
    elif subtype in ('/Type1C', '/CIDFontType0C'):
        cff = CFFFontSet(); cff.decompile(BytesIO(data), None)
        top = cff[cff.fontNames[font_index]]
        glyphset = top.CharStrings
        matrix, font_box = getattr(top, 'FontMatrix', [0.001,0,0,0.001,0,0]), getattr(top, 'FontBBox', None)
        ros = getattr(top, 'ROS', None)
        metadata = unicode_info(name, ros)
        metrics=postscript_metrics(top,'CFF Top DICT')
    else:
        tt = TTFont(BytesIO(data), fontNumber=font_index)
        glyphset = tt.getGlyphSet()
        metrics=opentype_metrics(tt,name)
        units = tt['head'].unitsPerEm
        matrix, font_box = [1/units, 0, 0, 1/units, 0, 0], [tt['head'].xMin, tt['head'].yMin, tt['head'].xMax, tt['head'].yMax]
        cmap = tt.getBestCmap() if 'cmap' in tt else None
        chars = [chr(code) for code, glyph in (cmap or {}).items() if glyph == name]
        if 'CFF ' in tt:
            ros = getattr(tt['CFF '].cff.topDictIndex[0], 'ROS', None)
        metadata = unicode_info(name, ros)
        if chars:
            metadata.update(unicode=' '.join(f'U+{ord(c):04X}' for c in chars), character=''.join(chars), unicode_source='OpenType cmap')
    if tt is None and matrix and len(matrix)==6 and matrix[1]==matrix[2]==0 and matrix[0]==matrix[3] and matrix[0]>0:
        add_metric(metrics,'emSize',1/matrix[0],'FontMatrix (1/a)')
    try:
        if name not in glyphset:
            raise ValueError('Glyph does not exist in embedded font')
        pen = DecomposingRecordingPen(glyphset, skipMissingComponents=False)
        glyphset[name].draw(pen)
        svg, bounds = SVGPathPen(None), BoundsPen(None)
        pen.replay(svg); pen.replay(bounds)
        width = getattr(glyphset[name], 'width', None)
        return {'name': name, **metadata,
                'cid_details': cid_details(ros, 0 if ros and name == '.notdef' else metadata['cid']),
                'path': svg.getCommands(),
                'commands': pen.value, 'bounds': bounds.bounds, 'advance': width,
                'metrics':metrics, 'font_matrix': matrix, 'font_bounds': font_box, 'coordinate_system': 'font units'}
    finally:
        if tt:
            tt.close()

"""CIDFontType2 context; glyph IDs are local to each embedded font."""
from pypdf.generic import StreamObject
from app.cid_mapping import cid_details


def cid_context(font, glyph_count):
    info = font.get('/CIDSystemInfo', {}).get_object()
    ros = (str(info.get('/Registry', '')), str(info.get('/Ordering', '')), int(info.get('/Supplement', 0)))
    mapping = font.get('/CIDToGIDMap', '/Identity').get_object() if '/CIDToGIDMap' in font else '/Identity'
    reverse = {}
    if mapping == '/Identity':
        reverse = {i: [i] for i in range(min(glyph_count, 65536))}
        source = 'Identity'
    elif isinstance(mapping, StreamObject):
        raw = mapping.get_data()
        if len(raw) % 2 or len(raw) > 131072:
            raise ValueError('Invalid CIDToGIDMap length')
        source = 'CIDToGIDMap'
        for cid in range(len(raw)//2):
            gid = int.from_bytes(raw[cid*2:cid*2+2], 'big')
            # Zero denotes a missing glyph, not a usable character mapping.
            if gid < glyph_count and (gid != 0 or cid == 0):
                reverse.setdefault(gid, []).append(cid)
    else:
        raise ValueError('Unsupported CIDToGIDMap')
    return ros, reverse, source


def enrich_glyph(result, ros, reverse, source, gid):
    cids = reverse.get(gid, [])
    result['cids'] = cids
    result['cid_mapping_source'] = source
    result['cid_details'] = cid_details(ros, cids[0] if cids else None)

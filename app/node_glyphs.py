"""Resolve original text operands to font glyphs, preserving occurrence order."""
import json
from pathlib import Path
from app.font_geometry import unicode_info
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from pypdf.generic import IndirectObject, ContentStream
from pdfminer.cmapdb import CMapDB
from pdfminer.encodingdb import ENCODING
from app.font_tounicode import mappings, StandardEncoding, MacRoman, parse_type1, CFFFontSet, BytesIO

LIMIT=20000
INITIAL_SCAN_LIMIT=5000

class InvalidNodeContext(ValueError):
    pass

def text_operation(reader, context, cache):
    key=(context['stream'],context['generation'])
    try:
        if key not in cache:
            stream=reader.get_object(IndirectObject(*key,reader))
            if not hasattr(stream,'get_data'):raise InvalidNodeContext()
            cache[key]=ContentStream(stream,reader,forced_encoding='bytes').operations
        index=context['index']
        if index<0:raise InvalidNodeContext()
        operands,operator=cache[key][index]
        if operator not in (b'TJ',b'Tj',b"'",b'"') or not operands:raise InvalidNodeContext()
        return operands,operator
    except (KeyError,IndexError,TypeError,AttributeError,ValueError) as exc:
        raise InvalidNodeContext('invalidNodeContext') from exc


def cid_collection(font):
    """Get optional collection metadata without making text decoding depend on it."""
    try:
        descendant = font['/DescendantFonts'][0].get_object()
        info = descendant['/CIDSystemInfo']
        return str(info['/Registry']), str(info['/Ordering'])
    except (AttributeError, IndexError, KeyError, PdfReadError, TypeError, ValueError):
        return None


def glyph_decoder(font, glyphs):
    """Build the code-to-glyph mapping once for a font."""
    byname={g['Name']:g for g in glyphs}
    bycid={}
    for g in glyphs:
        for cid in g.get('cids', [g['cid']] if g.get('cid') is not None else []):bycid[cid]=g
    composite=font.get('/Subtype')=='/Type0'
    encoding=font.get('/Encoding')
    names={}
    cmap = None
    vertical = False
    if composite:
        vertical = encoding == '/Identity-V'
        if encoding not in ('/Identity-H','/Identity-V'):
            if not isinstance(encoding,str):raise ValueError('Embedded Encoding CMap is not supported for node glyph analysis')
            cmap = CMapDB.get_cmap(encoding.lstrip('/'))
            vertical = cmap.is_vertical()
            cmap = cmap.code2cid
    else:
        descriptor=font['/FontDescriptor'] if '/FontDescriptor' in font else {}
        program=descriptor.get('/FontFile',descriptor.get('/FontFile3',descriptor.get('/FontFile2')))
        program=program.get_object() if program else None
        base=encoding.get_object() if encoding is not None else None
        base=base.get('/BaseEncoding') if isinstance(base,dict) else base
        # PDF standard encodings specify glyph names, not a Unicode reverse guess.
        if base=='/WinAnsiEncoding':
            names={win:byname.get(name) for name,standard,mac,win,pdf in ENCODING if win is not None}
        vector=None
        if base=='/StandardEncoding':vector=StandardEncoding
        elif base=='/MacRomanEncoding':vector=MacRoman
        elif encoding is None and program is not None:
            raw=program.get_data()
            if '/Length2' in program or raw.startswith(b'%!PS'):
                vector=parse_type1(raw).font.get('Encoding')
            elif program.get('/Subtype')=='/Type1C':
                cff=CFFFontSet();cff.decompile(BytesIO(raw),None)
                vector=cff[cff.fontNames[0]].Encoding
                if vector=='StandardEncoding':vector=StandardEncoding
        if isinstance(vector,list):
            names={code:byname.get(name) for code,name in enumerate(vector)}
        if isinstance(encoding.get_object() if encoding is not None else None,dict):
            pos=0
            for item in encoding.get_object().get('/Differences',[]):
                if isinstance(item,int):pos=item
                else:names[pos]=byname.get(str(item).lstrip('/'));pos+=1

    def decode(raw):
        offset=0
        while offset<len(raw):
            start=offset;cid=None
            if not composite:
                offset+=1;g=names.get(raw[start])
            elif cmap is None:
                offset=min(len(raw),offset+2)
                cid=int.from_bytes(raw[start:offset],'big') if offset-start==2 else None
                g=bycid.get(cid)
            else:
                node=cmap
                while offset<len(raw) and isinstance(node,dict):
                    node=node.get(raw[offset]);offset+=1
                    if node is None:break
                cid=node if isinstance(node,int) else None;g=bycid.get(cid)
            yield start, offset, cid, g

    return decode, vertical


def node_glyphs(source, objnum, generation, context, listing, password='', *, reader=None, cache=None):
    if reader is None:
        reader=PdfReader(source)
        if reader.is_encrypted:reader.decrypt(password)
    font=reader.get_object(IndirectObject(objnum,generation,reader))
    operands,operator=text_operation(reader,context,{} if cache is None else cache)
    parts=operands[0] if operator==b'TJ' else [operands[-1]]
    glyphs=listing.get('glyphs',[])
    font_data = listing['font']
    cff_fonts = list(font_data.get('Fonts', {}).values())
    if cff_fonts:
        glyphs=[dict(g,font_index=i) for i,f in enumerate(cff_fonts) for g in f.get('Charset',[])]
    cff_collections = [tuple(font.get('ROS', ())[:2]) for font in cff_fonts]
    wrapped_fonts = font_data.get('CFF ', {}).get('Fonts', {})
    wrapped_collection = tuple(next(iter(wrapped_fonts.values()), {}).get('ROS', ())[:2])
    decode, vertical = glyph_decoder(font, glyphs)
    ros = cid_collection(font) if font.get('/Subtype') == '/Type0' else None
    unicode={}
    if '/ToUnicode' in font:
        try:unicode=mappings(font['/ToUnicode'])
        except (ValueError,KeyError,IndexError,TypeError,OverflowError):pass
    collection_candidates = {}
    def collection_candidate(cid, collection):
        key = (cid, collection)
        if key not in collection_candidates:
            info = unicode_info(f'cid{cid}', collection, vertical=vertical)
            collection_candidates[key] = {field: info[field] for field in ('unicode', 'character', 'unicode_source')}
        return collection_candidates[key]

    entries=[];occurrence=0;truncated=False
    for part_index,part in enumerate(parts):
        if len(entries)>=LIMIT:truncated=True;break
        if isinstance(part,(int,float)):
            entries.append({'kind':'adjustment','value':float(part),'part':part_index});continue
        raw=bytes(part)
        entries.append({'kind':'string','part':part_index,'bytes':len(raw)})
        for start, offset, cid, g in decode(raw):
            if len(entries)>=LIMIT:truncated=True;break
            if cid is not None:
                if listing.get('cid_only'):
                    g = {'Name': '__cid__', 'cid': cid, **collection_candidate(cid, ros)}
                elif g is not None and not g.get('unicode_source'):
                    # Use the same embedded CFF collection as the font's Charset lookup.
                    embedded = cff_collections[g['font_index']] if cff_fonts else wrapped_collection
                    candidate = collection_candidate(cid, embedded or ros)
                    if candidate['character']:
                        g = {**g, **candidate}
            code=raw[start:offset];occurrence+=1
            entries.append({'kind':'glyph','occurrence':occurrence,'part':part_index,'offset':start,
                            'code':code.hex().upper(),'cid':cid,'text':unicode.get(code),
                            'glyph':g,'status':'mapped' if g else 'unresolved'})
    return {'operator':operator.decode(),'entries':entries,'truncated':truncated}


def initial_cid_index(manifest):
    """Bounded occurrence index written once during analysis, without PDF text."""
    fonts={};scanned=0
    all_fonts_known = True
    for page in manifest.get('pages', []):
        stack=iter_rows(page.get('rows', []))
        for row in stack:
            scanned+=1
            if scanned>LIMIT:return {'fonts':fonts,'complete':False}
            if row.get('operator') not in ('Tj','TJ',"'",'"'):continue
            target=row.get('font',{}).get('ref')
            if not target:
                all_fonts_known = False
                continue
            record=fonts.setdefault(target,{'contexts':[],'complete':True})
            if len(record['contexts'])>=INITIAL_SCAN_LIMIT:
                record['complete']=False;continue
            num,gen,_=row['stream'].split()
            record['contexts'].append({'page':page['number'],'stream':int(num),
                                       'generation':int(gen),'index':row['index']})
    # Page tracing follows page streams and invoked Form XObjects. Leave the
    # list intact if another content source may use a glyph we have not seen.
    traced = {source['stream'] for source in manifest.get('sources', {}).values()}
    objects = manifest.get('structure', {}).get('qpdf', [{}, {}])[1]
    for key, obj in objects.items():
        stream = obj.get('stream', {}).get('dict', {})
        value = obj.get('value')
        if (stream.get('/PatternType') == 1
                or stream.get('/Subtype') == '/Form' and key[4:] not in traced and stream.get('/Length') != 0
                or isinstance(value, dict) and value.get('/Subtype') == '/Type3'):
            all_fonts_known = False
            break
    return {'fonts': fonts, 'complete': True, 'usage_complete': all_fonts_known}


def iter_rows(rows):
    # Iterator stack avoids copying all siblings and preserves Form occurrence order.
    stack=[iter(rows)]
    while stack:
        row=next(stack[-1],None)
        if row is None:stack.pop();continue
        yield row
        if row.get('children'):stack.append(iter(row['children']))


def unused_empty_glyphs(source, objnum, generation, listing, password=''):
    """Only hide empty slots when all indexed uses of the font can be resolved."""
    glyphs = listing.get('glyphs', [])
    cff_fonts = listing['font'].get('Fonts', {})
    if cff_fonts:
        glyphs = [dict(g, font_index=i) for i, f in enumerate(cff_fonts.values()) for g in f.get('Charset', [])]
    candidates = {(g.get('font_index', 0), g['GID']) for g in glyphs if g.get('empty_outline')}
    if not candidates:
        return []
    try:
        index = json.loads(Path(source).with_name('initial-cid-index.json').read_text())
        record = index['fonts'].get(f'{objnum} {generation} R', {'contexts': [], 'complete': True})
        if not index['complete'] or not index.get('usage_complete') or not record['complete']:
            return []
        reader = PdfReader(source)
        if reader.is_encrypted:
            reader.decrypt(password)
        font = reader.get_object(IndirectObject(objnum, generation, reader))
        if font.get('/Type') != '/Font':
            return []
        decode, _ = glyph_decoder(font, glyphs)
        cache = {}
        remaining = 1_000_000
        for context in record['contexts']:
            operands, operator = text_operation(reader, context, cache)
            parts = operands[0] if operator == b'TJ' else [operands[-1]]
            for part in parts:
                if isinstance(part, (int, float)):
                    continue
                raw = bytes(part)
                remaining -= len(raw)
                if remaining < 0:
                    return []
                for _, _, _, glyph in decode(raw):
                    if glyph is None:
                        return []
                    candidates.discard((glyph.get('font_index', 0), glyph['GID']))
                if not candidates:
                    return []
        return sorted(candidates)
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError, PdfReadError,
            CMapDB.CMapNotFound):
        return []


def first_used_cid(source, objnum, generation, listing, password=''):
    """Parse each stream at most once; cap automatic discovery, never guess CID 0."""
    index_path=Path(source).with_name('initial-cid-index.json')
    if index_path.exists():
        index=json.loads(index_path.read_text())
    else:
        # Compatibility for older analysis results: never load a huge manifest here.
        manifest_path=Path(source).with_name('manifest.json')
        if not manifest_path.exists() or manifest_path.stat().st_size>8*1024*1024:
            return {'status':'unavailable'}
        index=initial_cid_index(json.loads(manifest_path.read_text()))
    record=index['fonts'].get(f'{objnum} {generation} R',{'contexts':[],'complete':True})
    reader=PdfReader(source)
    if reader.is_encrypted:reader.decrypt(password)
    cache={}
    for item in record['contexts'][:INITIAL_SCAN_LIMIT]:
        page=item['page'];context={k:item[k] for k in ('stream','generation','index')}
        try:
            operands,operator=text_operation(reader,context,cache)
            parts=operands[0] if operator==b'TJ' else [operands[-1]]
            # Skip empty text before decoding Encoding/ToUnicode or building glyph maps.
            # Oversized TJ arrays still go through the existing truncation checks.
            if len(parts)<LIMIT and all(isinstance(part,(int,float)) or isinstance(part,bytes) and not part for part in parts):
                continue
            data=node_glyphs(source,objnum,generation,context,listing,password,reader=reader,cache=cache)
        except (ValueError,KeyError,TypeError,IndexError,AttributeError,CMapDB.CMapNotFound):
            return {'status':'unresolved','page':page}
        for entry in data['entries']:
            if entry['kind']!='glyph':continue
            if entry['cid'] is None:return {'status':'unresolved','page':page}
            return {'status':'available','cid':entry['cid'],'code':entry['code'],
                    'page':page,'context':context}
        if data['truncated']:return {'status':'unresolved','page':page}
    return {'status':'unused' if index['complete'] and record['complete'] else 'unresolved'}

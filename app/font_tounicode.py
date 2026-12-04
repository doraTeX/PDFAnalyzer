"""Exact PDF character-code mappings; never label font fallback text as ToUnicode."""
import re
from io import BytesIO
from pypdf.generic import StreamObject, DictionaryObject
from pdfminer.cmapdb import CMapDB
from fontTools.encodings.StandardEncoding import StandardEncoding
from fontTools.encodings.MacRoman import MacRoman
from app.font_geometry import parse_type1
from fontTools.cffLib import CFFFontSet
from app.unicode_metadata import characters


def mappings(stream):
    data=stream.get_data()
    if b'usecmap' in data or '/UseCMap' in stream:
        raise ValueError('Inherited ToUnicode CMap is not supported')
    result={}
    def put(src,dst):
        if len(result)>=65536:raise ValueError('ToUnicode mapping limit')
        if not 1<=len(src)<=4:raise ValueError('Invalid character code')
        result[src]=dst.decode('utf-16-be',errors='strict')
    for match in re.finditer(rb'beginbf(char|range)\b(.*?)endbf\1\b',re.sub(rb'%[^\r\n]*',b'',data),re.S):
        tokens=re.findall(rb'<([0-9a-fA-F\s]*)>|(\[|\])',match[2])
        tokens=[bytes.fromhex(a.decode()) if not b else b.decode() for a,b in tokens]
        i=0
        while i<len(tokens):
            if match[1]==b'char':put(tokens[i],tokens[i+1]);i+=2;continue
            lo,hi,dest=tokens[i:i+3];i+=3
            a,b=int.from_bytes(lo,'big'),int.from_bytes(hi,'big')
            if len(lo)!=len(hi) or b<a or b-a>65535:raise ValueError('Invalid ToUnicode range')
            for offset in range(b-a+1):
                if dest=='[':value=tokens[i];i+=1
                else:value=(int.from_bytes(dest,'big')+offset).to_bytes(len(dest),'big')
                put((a+offset).to_bytes(len(lo),'big'),value)
            if dest=='[':
                if tokens[i]!=']':raise ValueError('Invalid ToUnicode array')
                i+=1
    return result


def code_cid(code,encoding):
    if encoding in ('/Identity-H','/Identity-V'):
        if len(code)!=2:raise ValueError('Invalid Identity code length')
        return int.from_bytes(code,'big')
    if not isinstance(encoding,str):raise ValueError('Embedded Encoding CMap not supported')
    cmap=CMapDB.get_cmap(encoding.lstrip('/'))
    node=cmap.code2cid
    for b in code:
        if not isinstance(node,dict) or b not in node:return None
        node=node[b]
    return node if isinstance(node,int) else None


def simple_codes(font,program,name):
    encoding=font.get('/Encoding')
    if encoding is not None:encoding=encoding.get_object()
    base=encoding.get('/BaseEncoding') if isinstance(encoding,DictionaryObject) else encoding
    names=None
    if base=='/StandardEncoding':names=list(StandardEncoding)
    elif base=='/MacRomanEncoding':names=list(MacRoman)
    elif base=='/WinAnsiEncoding':
        # Unicode to glyph names is ambiguous: only explicit Differences are exact here.
        names=None
    elif encoding is None:
        raw=program.get_data()
        if '/Length2' in program or raw.startswith(b'%!PS'):
            names=parse_type1(raw).font.get('Encoding')
        elif program.get('/Subtype')=='/Type1C':
            cff=CFFFontSet();cff.decompile(BytesIO(raw),None);names=cff[cff.fontNames[0]].Encoding
            if names=='StandardEncoding':names=list(StandardEncoding)
    result={i for i,n in enumerate(names) if n==name} if isinstance(names,list) else set()
    if isinstance(encoding,DictionaryObject):
        position=0
        for value in encoding.get('/Differences',[]):
            if isinstance(value,int):position=value
            else:
                result.discard(position)
                if str(value).lstrip('/')==name:result.add(position)
                position+=1
    if names is None and not result:raise ValueError('Glyph encoding correspondence unavailable')
    return result


def inspect_tounicode(font,program,result,name):
    output={'status':'absent','mappings':[]}
    if '/ToUnicode' not in font:return output
    output['status']='unresolved'
    try:
        stream=font['/ToUnicode']
        if not isinstance(stream,StreamObject):raise ValueError('ToUnicode is not a stream')
        table=mappings(stream)
        composite=font.get('/Subtype')=='/Type0'
        if composite:
            candidates=result.get('cids')
            if candidates is None:
                cid=result.get('cid_details',{}).get('cid',result.get('cid'))
                candidates=[] if cid is None else [cid]
            if not candidates:return output
            selected=result.get('cid_details',{}).get('cid')
            if selected is not None:candidates=[selected]
        else:codes=simple_codes(font,program,name)
        for code,text in table.items():
            if (code_cid(code,font.get('/Encoding')) in candidates) if composite else (len(code)==1 and code[0] in codes):
                output['mappings'].append({'code':code.hex().upper(),'text':text,'characters':characters(text)})
        output['status']='mapped' if output['mappings'] else 'no_mapping'
    except (ValueError,KeyError,IndexError,AttributeError,OverflowError,TypeError,CMapDB.CMapNotFound):
        output['status']='unresolved'
    return output

"""Read a bounded CMap header as tokens, without executing PostScript."""
from io import BytesIO
from pdfminer.psparser import PSBaseParser, PSLiteral, PSException, literal_name

def cmap_ros(data):
    parser=PSBaseParser(BytesIO(data[:65536]))
    active=False;pending=None;values={}
    try:
        for _ in range(4096):
            _,token=parser.nexttoken()
            if isinstance(token,PSLiteral):
                name=literal_name(token)
                if name=='CIDSystemInfo':active=True
                pending=name if active and name in ('Registry','Ordering','Supplement') else None
            elif pending:
                if pending in ('Registry','Ordering') and isinstance(token,bytes):values[pending]=token.decode('latin-1')
                elif pending=='Supplement' and type(token) is int:values[pending]=token
                pending=None
                if len(values)==3:return values
            elif active and getattr(token,'name',b'') in (b'end',b'beginbfchar',b'beginbfrange',b'begincidchar',b'begincidrange'):
                break
    except (PSException,ValueError,TypeError):
        pass
    return None

"""Unicode Consortium UCD metadata, queried locally without transmitting PDF text."""
import re
from functools import lru_cache
from pathlib import Path
from bisect import bisect_right
ROOT = Path(__file__).parent / 'data' / 'unicode'
VERSION = '18.0.0'


@lru_cache(maxsize=1)
def database():
    tables = {}
    for filename, key in [('Blocks.txt','block'), ('DerivedAge.txt','age'), ('DerivedName.txt','name')]:
        rows = []
        for line in (ROOT/filename).read_text().splitlines():
            line=line.split('#')[0].strip()
            if not line: continue
            span,value=line.split(';',1);span=span.strip().split('..')
            rows.append((int(span[0],16),int(span[-1],16),value.strip()))
        rows.sort();tables[key]=([r[0] for r in rows],rows)
    categories=[];start=None
    for line in (ROOT/'UnicodeData.txt').read_text().splitlines():
        fields=line.split(';');cp=int(fields[0],16)
        if fields[1].endswith(', First>'):start=cp
        elif fields[1].endswith(', Last>'):
            categories.append((start,cp,fields[2]));start=None
        else:categories.append((cp,cp,fields[2]))
    tables['category']=([r[0] for r in categories],categories)
    return tables


def characters(text):
    result=[];tables=database()
    for ch in dict.fromkeys(text):
        cp=ord(ch);row={'character':ch,'codepoint':f'U+{cp:04X}','ucd_version':VERSION}
        for key,(starts,values) in tables.items():
            i=bisect_right(starts,cp)-1
            row[key]=values[i][2] if i>=0 and cp<=values[i][1] else None
        row['category']=row['category'] or 'Cn'
        if row['name']:row['name']=row['name'].replace('*',f'{cp:04X}')
        row['japanese_codes'] = japanese_codes(ch)
        result.append(row)
    return result


def jis_level(plane, row, cell):
    """Classify an assigned JIS X 0213 position (0 denotes non-kanji).

    The 0208 positions retain their levels in plane 1. The unused tails
    of rows 47 and 84 contain level 3 additions, not levels 1 and 2.
    """
    if plane == 2:
        return 4
    if row <= 13:
        return 0
    if 16 <= row <= 46 or (row == 47 and cell <= 51):
        return 1
    if 48 <= row <= 83 or (row == 84 and cell <= 6):
        return 2
    return 3


def japanese_codes(text):
    """Strict Unicode encoding, distinct from CID candidates and PDF bytes."""
    result = {'jis0208': None}
    # Keep related encoding families together in display order.
    for label, codec in [('ISO-2022-JP', 'iso2022_jp'),
                         ('EUC-JP', 'euc_jp'), ('EUC-JIS-2004', 'euc_jis_2004'),
                         ('Shift_JIS', 'shift_jis'), ('Windows-31J (CP932)', 'cp932'),
                         ('Shift_JIS-2004', 'shift_jis_2004')]:
        try:
            raw = text.encode(codec)
            # Exclude compatibility aliases that decode to a different character.
            if raw.decode(codec) != text:
                continue
            display = raw
            if codec == 'iso2022_jp':
                # Display character bytes, without designation/reset sequences.
                display = re.sub(rb'\x1b(?:\$[@B]|\([BJ])', b'', raw)
            result[label] = display.hex(' ').upper()
            # EUC-JP's two-byte G1 region is JIS X 0208; exclude ASCII,
            # JIS X 0201 kana (8E prefix) and JIS X 0212 (8F prefix).
            if codec == 'euc_jp' and len(raw) == 2 and all(0xA1 <= b <= 0xFE for b in raw):
                result['jis0208'] = dict(row=raw[0]-0xA0, cell=raw[1]-0xA0)
            if codec == 'euc_jis_2004':
                if len(raw) == 2 and all(0xA1 <= b <= 0xFE for b in raw):
                    result['jis'] = dict(plane=1, row=raw[0]-0xA0, cell=raw[1]-0xA0)
                elif (len(raw) == 3 and raw[0] == 0x8F
                      and all(0xA1 <= b <= 0xFE for b in raw[1:])
                      and raw[1]-0xA0 in {1,3,4,5,8,12,13,14,15,*range(78,95)}):
                    result['jis'] = dict(plane=2, row=raw[1]-0xA0, cell=raw[2]-0xA0)
        except UnicodeError:
            continue
    for key in ('jis0208', 'jis'):
        position = result.get(key)
        if position:
            position['level'] = jis_level(position.get('plane', 1), position['row'], position['cell'])
    return result

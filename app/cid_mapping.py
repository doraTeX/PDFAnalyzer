"""Offline lookup of Adobe encoding candidates, separate from PDF text extraction."""
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).parent / 'data' / 'cid-mappings'
TABLES = {'Adobe-Japan1': 7, 'Adobe-CNS1': 7, 'Adobe-GB1': 5,
          'Adobe-Korea1': 2, 'Adobe-KR': 9}


@lru_cache(maxsize=5)
def table_index(collection):
    """Cache line offsets only, not all decoded mapping strings."""
    path = ROOT / f'{collection}-{TABLES[collection]}.txt'
    offsets, columns, version = {}, [], ''
    with path.open('rb') as stream:
        while True:
            offset = stream.tell()
            line = stream.readline()
            if not line:
                break
            if line.startswith(b'# cid2code.txt'):
                version = line.decode('ascii').strip('# \r\n')
            if line.startswith(b'#') or not line.strip():
                continue
            values = line.decode('ascii').strip().split('\t')
            if values[0] == 'CID':
                columns = values[1:]
            else:
                offsets[int(values[0])] = offset
    return path, columns, offsets, version


def cid_details(ros, cid):
    result = {'ros': list(ros) if ros else None, 'cid': cid, 'status': 'unavailable', 'mappings': []}
    if not ros or cid is None:
        return result
    collection = f'{ros[0]}-{ros[1]}'
    if collection not in TABLES:
        return result
    path, columns, offsets, version = table_index(collection)
    result.update(table=path.name, version=version, table_supplement=TABLES[collection],
                  newer_supplement=int(ros[2]) > TABLES[collection], status='missing')
    if cid not in offsets:
        return result
    with path.open('rb') as stream:
        stream.seek(offsets[cid])
        values = stream.readline().decode('ascii').strip().split('\t')[1:]
    for encoding, value in zip(columns, values):
        if value == '*':
            continue
        candidates = []
        for code in value.split(','):
            vertical = code.endswith('v')
            candidates.append({'hex': code[:-1] if vertical else code, 'vertical': vertical})
        result['mappings'].append({'encoding': encoding, 'candidates': candidates})
    result['status'] = 'available'
    return result

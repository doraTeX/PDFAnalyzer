"""Inspect retained OpenType layout tables, not shaping history of PDF text."""
from fontTools.ttLib.tables.otBase import BaseTable


def layout_tables(font):
    result = {}
    for tag in ('GSUB', 'GPOS'):
        if tag not in font:
            continue
        remaining = [100000]
        def convert(value, depth=0):
            remaining[0] -= 1
            if remaining[0] < 0 or depth > 64:
                return {'Truncated': True}
            if value is None or isinstance(value, (str, int, float, bool)):
                return value
            if isinstance(value, bytes):
                return value.hex()
            if isinstance(value, (list, tuple)):
                out=[]
                for child in value:
                    out.append(convert(child,depth+1))
                    if remaining[0]<0:break
                return out
            if isinstance(value, BaseTable):
                value.ensureDecompiled()
            if not isinstance(value, dict):
                value = vars(value)
            out={}
            for key,child in value.items():
                if str(key).startswith('_'):continue
                out[str(key)] = convert(child,depth+1)
                if remaining[0]<0:break
            return out
        try:
            table=font[tag].table
            features=getattr(getattr(table,'FeatureList',None),'FeatureRecord',[])
            lookups=getattr(getattr(table,'LookupList',None),'Lookup',[])
            result[tag]={'Features':[r.FeatureTag for r in features],
                         'FeatureCount':len(features), 'LookupCount':len(lookups),
                         'Data':convert(table)}
        except (ValueError,TypeError,AttributeError,KeyError,IndexError) as exc:
            result[tag]={'Error':str(exc)}
    return result

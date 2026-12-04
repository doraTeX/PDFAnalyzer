"""Recorded font metrics with explicit provenance; never infer from glyph shapes."""
import math


def add_metric(rows, key, value, source, axis=None, plot=None, unit='fontUnits'):
    if not isinstance(value, (int, float)) or not math.isfinite(value):
        return
    row={'id':source,'kind':key,'value':value,'source':source,'unit':unit}
    if axis and (plot is None or math.isfinite(plot)):
        row.update(axis=axis,position=value if plot is None else plot)
    # OS/2 defines zero cap/x height as unspecified, not a baseline metric.
    if key in ('capHeight','xHeight') and value==0:
        row.pop('axis',None);row.pop('position',None);row['unspecified']=True
    rows.append(row)


def opentype_metrics(tt, name):
    rows=[]
    fields={'OS/2': [('sTypoAscender','ascender','y'),('sTypoDescender','descender','y'),
                      ('sCapHeight','capHeight','y'),('sxHeight','xHeight','y'),
                      ('sTypoLineGap','lineGap',None),('usWinAscent','winAscent','y'),
                      ('usWinDescent','winDescent','y'),('yStrikeoutPosition','strikePosition','y'),
                      ('yStrikeoutSize','strikeThickness',None)],
            'hhea':[('ascent','ascender','y'),('descent','descender','y'),('lineGap','lineGap',None)],
            'post':[('underlinePosition','underlinePosition','y'),('underlineThickness','underlineThickness',None)],
            'head':[('unitsPerEm','emSize',None)]}
    for tag,items in fields.items():
        if tag not in tt:continue
        for attr,key,axis in items:
            value=getattr(tt[tag],attr,None)
            add_metric(rows,key,value,f'{tag}.{attr}',axis,
                       -value if key=='winDescent' and isinstance(value,(int,float)) else None)
    if 'hmtx' in tt and name in tt['hmtx'].metrics:
        advance,lsb=tt['hmtx'].metrics[name]
        add_metric(rows,'leftBearing',lsb,'hmtx.leftSideBearing')
    if 'vmtx' in tt and name in tt['vmtx'].metrics:
        advance,tsb=tt['vmtx'].metrics[name]
        add_metric(rows,'verticalAdvance',advance,'vmtx.advanceHeight')
        add_metric(rows,'topBearing',tsb,'vmtx.topSideBearing')
    return rows


def postscript_metrics(info, source):
    rows=[]
    for field,key,axis in [('UnderlinePosition','underlinePosition','y'),('UnderlineThickness','underlineThickness',None)]:
        value=info.get(field) if isinstance(info,dict) else getattr(info,field,None)
        add_metric(rows,key,value,source+'.'+field,axis)
    return rows


def descriptor_metrics(result, descriptor):
    rows=result.setdefault('metrics',[])
    matrix=result.get('font_matrix')
    # PDF descriptor heights are in 1/1000 text-space units. Convert only when
    # the font axes are aligned: rotated/sheared matrices do not define a y-line.
    aligned=(matrix and len(matrix)==6 and matrix[1]==matrix[2]==0 and matrix[3]>0)
    for field,key in [('Ascent','ascender'),('Descent','descender'),('CapHeight','capHeight'),('XHeight','xHeight')]:
        value=descriptor.get('/'+field)
        if value is None:continue
        try:value=float(value)
        except (TypeError,ValueError,OverflowError):continue
        plot=(value/1000-matrix[5])/matrix[3] if aligned else None
        add_metric(rows,key,value,'PDF FontDescriptor.'+field,'y' if aligned else None,plot,'pdfMetricUnits')

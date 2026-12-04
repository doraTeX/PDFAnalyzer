"""サーバー版で遅延解析とストリームの比較用データを生成。既存テストは使わない。"""
import json,hashlib,subprocess,gzip
from pathlib import Path
from app.font_inspection import inspect_font
from pypdf import PdfReader
from pypdf.generic import ContentStream
from app.node_glyphs import node_glyphs
out={}
for name in ['probe','encrypted','five-distinct-boxes','pi','unicode-sequences','constitution-vertical']:
 source=Path('/new/tests/reference')/(name+'.pdf') if name in ('probe','encrypted','pi','unicode-sequences') else Path('/new/app/samples')/(name+'.pdf')
 pwd='user-secret' if name=='encrypted' else ''
 command=['qpdf','--password='+pwd,str(source)]
 raw=json.loads(subprocess.check_output([*command,'--json=2','--json-key=qpdf','--json-stream-data=none']))
 streams=[]
 for key,obj in raw['qpdf'][1].items():
  if 'stream' not in obj:continue
  ref=key.removeprefix('obj:');n,g,_=ref.split()
  for decoded in [False,True]:
   data=subprocess.check_output([*command,f'--show-object={n},{g}','--filtered-stream-data' if decoded else '--raw-stream-data',*(['--decode-level=all'] if decoded else [])])
   streams.append({'ref':ref,'decoded':decoded,'size':len(data),'sha256':hashlib.sha256(data).hexdigest()})
 fonts=[];nodes=[]
 baseline=json.loads(gzip.decompress((Path('/new/tests/reference')/(name+'.json.gz')).read_bytes()))
 for f in baseline['fonts']:
  listing=f.get('result',{});gs=listing.get('glyphs',[])
  if not gs:
   gs=[g for fnt in listing.get('font',{}).get('Fonts',{}).values() for g in fnt.get('Charset',[])]
  if not gs:continue
  glyph=next((g['Name'] for g in gs if g['Name'] not in ('.notdef','space','cid00633')),gs[0]['Name'])
  n,g,_=f['ref'].split()
  try:result=inspect_font(str(source),int(n),int(g),glyph,password=pwd)
  except Exception:continue
  fonts.append({'ref':f['ref'],'glyph':glyph,'result':result})
 for f in baseline['fonts']:
  if not f.get('result'):continue
  row=next((row for page in baseline['manifest']['pages'] for row in page['rows'] if row['operator'] in ('TJ','Tj') and row.get('font',{}).get('ref')==f['ref']),None)
  if not row:continue
  n,g,_=f['ref'].split();sn,sg,_=row['stream'].split();context={'stream':int(sn),'generation':int(sg),'index':row['index']}
  try:value=node_glyphs(str(source),int(n),int(g),context,f['result'],pwd)
  except Exception:continue
  nodes.append({'ref':f['ref'],'context':context,'result':value})
 out[name]={'streams':streams,'fonts':fonts,'nodes':nodes}
 print(name,len(streams),len(fonts),flush=True)
Path('/out/lazy.json.gz').write_bytes(gzip.compress(json.dumps(out).encode(),mtime=0))

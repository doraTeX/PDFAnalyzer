"""固定したサーバー版コンテナ内で比較用データを作る（新しい試験用PDFも生成）。"""
import json
from pathlib import Path
from pypdf import PdfReader, PdfWriter
from app.trace import prepare
from app.fixtures import create_fixture
from app.font_inspection import inspect_font
from app.inspection import image_details
OUT=Path('/out');OUT.mkdir(exist_ok=True)
create_fixture(OUT/'probe.pdf')
w=PdfWriter(PdfReader(OUT/'probe.pdf'));w.encrypt('user-secret','owner-secret',algorithm='AES-256');w.write(OUT/'encrypted.pdf')
for name,path,password in [('probe',OUT/'probe.pdf',''),('encrypted',OUT/'encrypted.pdf','user-secret'),*[(p.stem,p,'') for p in Path('/app/app/samples').glob('*.pdf')]]:
 folder=OUT/name;folder.mkdir(exist_ok=True);(folder/'input.pdf').write_bytes(path.read_bytes())
 result=prepare(folder/'input.pdf',folder/'trace.pdf',password=password)
 fonts=[];images=[]
 for r in result['resources']:
  if not r.get('ref') or r['ref']=='direct':continue
  num,gen,_=r['ref'].split()
  if r['category']=='Font':
   try:fonts.append({'ref':r['ref'],'result':inspect_font(str(folder/'input.pdf'),int(num),int(gen),password=password)})
   except Exception as e:fonts.append({'ref':r['ref'],'error':type(e).__name__})
  if r['category']=='Image':
   try:images.append({'ref':r['ref'],'result':image_details(folder/'input.pdf',int(num),int(gen),password=password)})
   except Exception as e:images.append({'ref':r['ref'],'error':type(e).__name__})
 (folder/'reference.json').write_text(json.dumps({'manifest':result,'fonts':fonts,'images':images}))
 print(name,len(result['pages']),len(fonts),len(images),flush=True)

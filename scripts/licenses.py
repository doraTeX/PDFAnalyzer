"""同梱物のライセンス原文を配布物へまとめる。"""
from pathlib import Path
import zipfile,shutil,json
out=Path('dist/licenses');out.mkdir(exist_ok=True)
for record in json.loads(Path('assets.lock.json').read_text()):
 wheel=Path('vendor')/record['path']
 with zipfile.ZipFile(wheel) as z:
  for name in z.namelist():
   if not name.endswith('/') and any(x in name.lower().split('/')[-1] for x in ('license','copying','notice','copyright')):
    target=out/wheel.stem/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(z.read(name))
for directory in ['node_modules/pdfjs-dist','node_modules/@wasm-zoo/qpdf','app/data','app/samples','third_party']:
 for source in Path(directory).rglob('*'):
  if source.is_file() and any(x in source.name.lower() for x in ('license','copying','notice','copyright','source','provenance.json','sbom.cdx.json','buildinfo.txt','third-party.txt','libjpeg-readme.txt')):
   target=out/source;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source,target)

# 自作部分の許諾と適用範囲も静的配布物・Dockerイメージへ同梱する。
shutil.copyfile('LICENSE', out/'PDFanalyzer-LICENSE')
shutil.copyfile('third_party/README.md', out/'THIRD_PARTY_SCOPE.md')

from html import escape
files = sorted(p for p in out.rglob('*') if p.is_file())
links = ''.join('<li><a href="'+escape(str(p.relative_to(out)),quote=True)+'">'+escape(str(p.relative_to(out)))+'</a></li>' for p in files)
(out/'index.html').write_text('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>第三者ライセンス</title><h1>第三者ライセンス・出典</h1><p>PDF Analyzerの自作部分はMIT License（Copyright (c) 2026 Yusuke Terada）です。第三者のコード・データ・フォント・商標にはそれぞれの条件が適用されます。</p><ul>'+links+'</ul></html>')

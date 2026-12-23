// ビルド時のみ通信する。取得した資産は固定ハッシュで検証する。
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const lockFile='assets.lock.json';
let records;
try {records=JSON.parse(await readFile(lockFile,'utf8'));} catch {
  records=[];
  const lock=JSON.parse(await readFile('node_modules/pyodide/pyodide-lock.json','utf8'));
  const {dependencies:{pyodide}}=JSON.parse(await readFile('package.json','utf8'));
  const purePython=[['pypdf','7.4.2'],['fonttools','4.69.1'],['pdfminer.six','20260107'],['charset-normalizer','3.5.3']];
  async function pureWheel(name,version,directory){
    const response=await fetch(`https://pypi.org/pypi/${name}/${version}/json`);
    if(!response.ok)throw Error(response.status);
    const wheel=(await response.json()).urls.find(asset=>asset.filename.endsWith('none-any.whl'));
    if(!wheel)throw Error('Pure Python wheel unavailable: '+name);
    return {path:directory+'/'+wheel.filename,url:wheel.url,sha256:wheel.digests.sha256};
  }
  const seen=new Set(['pycparser']);
  function include(name){if(seen.has(name))return;seen.add(name);const p=lock.packages[name];for(const d of p.depends)include(d);records.push({path:'pyodide/'+p.file_name,url:`https://cdn.jsdelivr.net/pyodide/v${pyodide}/full/`+p.file_name,sha256:p.sha256});}
  for(const name of ['pillow','cryptography'])include(name);
  records.push(await pureWheel('pycparser','3.12','pyodide'));
  for(const [name,version] of purePython)records.push(await pureWheel(name,version,'python-wheels'));
  await writeFile(lockFile,JSON.stringify(records,null,2)+'\n');
}
for(const r of records){
  const file='vendor/'+r.path;await mkdir(file.slice(0,file.lastIndexOf('/')),{recursive:true});
  let data;try{data=await readFile(file);}catch{const response=await fetch(r.url);if(!response.ok)throw Error(r.url);data=Buffer.from(await response.arrayBuffer());}
  if(createHash('sha256').update(data).digest('hex')!==r.sha256)throw Error('Checksum: '+r.path);
  await writeFile(file,data);console.log(r.path,data.length);
}

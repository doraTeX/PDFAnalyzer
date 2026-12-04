// ビルド時のみ通信する。取得した資産は固定ハッシュで検証する。
import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const lockFile='assets.lock.json';
let records;
try {records=JSON.parse(await readFile(lockFile,'utf8'));} catch {
  records=[];
  const lock=JSON.parse(await readFile('node_modules/pyodide/pyodide-lock.json','utf8'));
  const seen=new Set();
  function include(name){if(seen.has(name))return;seen.add(name);const p=lock.packages[name];for(const d of p.depends)include(d);records.push({path:'pyodide/'+p.file_name,url:'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/'+p.file_name,sha256:p.sha256});}
  for(const name of ['pillow','cryptography'])include(name);
  for(const [name,version] of [['pypdf','6.20.1'],['fonttools','4.66.1'],['pdfminer.six','20260107'],['charset-normalizer','3.4.4']]){
    const r=await fetch(`https://pypi.org/pypi/${name}/${version}/json`);if(!r.ok)throw Error(r.status);
    const p=(await r.json()).urls.find(x=>x.filename.endsWith('none-any.whl'));if(!p)throw Error('Pure Python wheel unavailable: '+name);
    records.push({path:'python-wheels/'+p.filename,url:p.url,sha256:p.digests.sha256});
  }
  await writeFile(lockFile,JSON.stringify(records,null,2)+'\n');
}
for(const r of records){
  const file='vendor/'+r.path;await mkdir(file.slice(0,file.lastIndexOf('/')),{recursive:true});
  let data;try{data=await readFile(file);}catch{const response=await fetch(r.url);if(!response.ok)throw Error(r.url);data=Buffer.from(await response.arrayBuffer());}
  if(createHash('sha256').update(data).digest('hex')!==r.sha256)throw Error('Checksum: '+r.path);
  await writeFile(file,data);console.log(r.path,data.length);
}

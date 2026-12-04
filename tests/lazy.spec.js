import {test,expect} from '@playwright/test';import fs from 'node:fs';import {gunzipSync} from 'node:zlib';import {compare} from './compare.js';
const reference=JSON.parse(gunzipSync(fs.readFileSync('tests/reference/lazy.json.gz')));
for(const [name,expected] of Object.entries(reference))test(name+' の元ストリーム・展開後バイト・グリフ輪郭が一致',async({page})=>{
 const bytes=fs.readFileSync(['probe','encrypted','pi','unicode-sequences'].includes(name)?`tests/reference/${name}.pdf`:`app/samples/${name}.pdf`).toString('base64');
 await page.goto('/');const actual=await page.evaluate(async({name,bytes,expected})=>{
  const {openFile,browserFetch}=await import('/browser/backend.js');const d=await openFile(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name+'.pdf'));
  const url=`/api/documents/${d.id}`;if(d.password_required)await browserFetch(url+'/unlock',{method:'POST',body:JSON.stringify({password:'user-secret'})});
  for(;;){const p=await (await browserFetch(url+'/progress')).json();if(p.state==='complete')break;if(p.state==='failed')throw Error(JSON.stringify(p));await new Promise(r=>setTimeout(r,50));}
  const streams=[],fonts=[],nodes=[];
  for(const s of expected.streams){const [n,g]=s.ref.split(' '),r=await browserFetch(`${url}/objects/${n}/${g}/download?decoded=${s.decoded}`);if(!r.ok)throw Error(await r.text());const buffer=await r.arrayBuffer();const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(x=>x.toString(16).padStart(2,'0')).join('');streams.push({...s,size:buffer.byteLength,sha256:hash});}
  // チャンク整形にも移譲したバイトが届くことを確認。
  const s=expected.streams[0],[n,g]=s.ref.split(' ');const chunk=await (await browserFetch(`${url}/objects/${n}/${g}/stream?decoded=false`)).json();if(chunk.total!==s.size)throw Error('Stream chunk mismatch');
  const short=await(await browserFetch(`${url}/objects/${n}/${g}/stream?decoded=false&length=1`)).json();if(short.length!==1)throw Error('Stream length not respected');
  for(const f of expected.fonts){const [n,g]=f.ref.split(' ');const r=await browserFetch(`${url}/objects/${n}/${g}/font-program?glyph=${encodeURIComponent(f.glyph)}`);if(!r.ok)throw Error(await r.text());fonts.push({...f,result:await r.json()});}
  for(const f of expected.nodes){const [n,g]=f.ref.split(' '),c=f.context;const r=await browserFetch(`${url}/objects/${n}/${g}/font-program?node_stream=${c.stream}&node_generation=${c.generation}&node_index=${c.index}`);if(!r.ok)throw Error(await r.text());nodes.push({...f,result:(await r.json()).node});}
  return {streams,fonts,nodes};
 },{name,bytes,expected});compare(expected,actual);
});
test('qpdf JSONのファイル出力に実際のストリームデータが存在する',async({page})=>{
 await page.goto('/');const result=await page.evaluate(async(bytes)=>{
 const w=new Worker('/browser/qpdf-worker.js');const file=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer;
 const r=await new Promise((resolve,reject)=>{w.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);w.postMessage({id:1,file,args:['/input.pdf','--json=2','--json-stream-data=file','--json-stream-prefix=/stream'],collectStreams:true},[file]);});w.terminate();
 const entries=Object.values(JSON.parse(new TextDecoder().decode(r.stdout)).qpdf[1]).filter(x=>x.stream);return {status:r.status,count:entries.length,allPresent:entries.every(x=>r.files[x.stream.datafile]?.length>0)};
 },fs.readFileSync('tests/reference/probe.pdf').toString('base64'));expect(result).toEqual({status:0,count:6,allPresent:true});
});

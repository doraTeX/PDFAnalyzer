import {readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
const b=await chromium.launch();const p=await b.newPage();await p.goto('http://localhost:8010/');
const result=await p.evaluate(async(bytes)=>{
 const input=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer;
 const w=new Worker('/browser/qpdf-worker.js');let i=0;const run=m=>new Promise((resolve,reject)=>{w.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);w.postMessage({id:++i,...m});});
 const check=await run({file:input,password:'',collectStreams:true,args:['--password-file=/password','/input.pdf','--json=2','--json-stream-data=file','--json-stream-prefix=/stream']});
 const json=JSON.parse(new TextDecoder().decode(check.stdout)),entries=Object.values(json.qpdf[1]);const streams=entries.filter(x=>x.stream);const files=streams.map(x=>x.stream.datafile);
 const sizes=Object.fromEntries(Object.entries(check.files).map(([k,v])=>[k,v.length]));const read=await run({args:['--version'],files:[]});w.terminate();return {status:check.status,streams:files,sizes,version:new TextDecoder().decode(read.stdout)};
},(await readFile(new URL('../tests/reference/probe.pdf',import.meta.url))).toString('base64'));console.log(result);await b.close();

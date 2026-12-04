// アセットがキャッシュ済みの文書ごとの初期化・解析時間を計測。
import {chromium} from '@playwright/test';import {writeFile} from 'node:fs/promises';
const b=await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});const p=await b.newPage();await p.goto(process.env.BASE_URL||'http://localhost:8010');
const result=await p.evaluate(async()=>{
 const q=new Worker('/browser/qpdf-worker.js');const copyright=await new Promise((resolve,reject)=>{q.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(new TextDecoder().decode(data.stdout));q.postMessage({id:1,args:['--copyright']});});q.terminate();
 async function run(){const worker=new Worker('/browser/python-worker.js',{type:'module'});const start=performance.now();return new Promise((resolve,reject)=>{worker.onmessage=({data:m})=>{if(m.error){worker.terminate();reject(Error(m.error));}if(m.ready){worker.terminate();resolve(performance.now()-start);}};worker.postMessage({id:1,request:{action:'initialize'}});});}
 const first=await run(),warm=await run();const api=await import('/browser/backend.js');const results=[];
 for(const sample of ['five-distinct-boxes','pi','unicode-sequences','constitution-vertical']){const bytes=await (await fetch(`/samples/${sample}.pdf`)).arrayBuffer(),start=performance.now();const d=await api.openFile(new File([bytes],sample+'.pdf'));for(;;){const p=await (await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='complete')break;if(p.state==='failed')throw Error(JSON.stringify(p));await new Promise(r=>setTimeout(r,25));}results.push({sample,bytes:bytes.byteLength,milliseconds:Math.round(performance.now()-start)});await api.browserFetch(`/api/documents/${d.id}`,{method:'DELETE'});}
 return {copyright,firstInitializationMs:Math.round(first),cachedInitializationMs:Math.round(warm),results};
});await writeFile('third_party/qpdf-COPYRIGHT',result.copyright);delete result.copyright;console.log(JSON.stringify(result,null,2));await b.close();

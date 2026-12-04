import {chromium} from '@playwright/test';
const b=await chromium.launch();const p=await b.newPage();p.on('pageerror',e=>console.error('PAGE',e.message));await p.goto('http://localhost:8010/');
console.log(await p.evaluate(async()=>{
 const run=(path,message)=>new Promise((resolve,reject)=>{const w=new Worker(path,{type:path.includes('python')?'module':'classic'});w.onerror=e=>{w.terminate();reject(Error(e.message));};w.onmessage=({data})=>{if(data.id){w.terminate();resolve(data);}};w.postMessage({id:1,...message});});
 return Promise.all([run('/browser/qpdf-worker.js',{args:['--version']}),run('/browser/python-worker.js',{request:{action:'probe'}})]);
}));await b.close();

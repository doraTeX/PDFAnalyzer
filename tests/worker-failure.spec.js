import {test,expect} from '@playwright/test';
test('Worker障害を明示し他文書の解析結果を維持する',async({page})=>{
 await page.addInitScript(()=>{window.testWorkers=[];const Original=window.Worker;window.Worker=class extends Original{constructor(...args){super(...args);window.testWorkers.push(this);}};});await page.goto('/');
 const result=await page.evaluate(async()=>{const api=await import('/browser/backend.js'),bytes=await (await fetch('/samples/five-distinct-boxes.pdf')).arrayBuffer();
 const open=async name=>{const d=await api.openFile(new File([bytes],name));for(;;){const p=await (await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='complete')return d;if(p.state==='failed')throw Error(JSON.stringify(p));await new Promise(r=>setTimeout(r,50));}};
 const keep=await open('keep.pdf'),broken=await open('broken.pdf');window.testWorkers[2].dispatchEvent(new ErrorEvent('error',{message:'Injected worker failure'}));
 const failure=await (await api.browserFetch(`/api/documents/${broken.id}/progress`)).json();const kept=(await api.browserFetch(`/api/documents/${keep.id}/manifest?part=index`)).ok;return {state:failure.state,kept,busy:api.isProcessing()};
 });expect(result).toEqual({state:'failed',kept:true,busy:false});
});

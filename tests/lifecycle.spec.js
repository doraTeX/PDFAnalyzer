import {test,expect} from '@playwright/test';
test('中断・不正PDFの後も他文書を保持し新しいPDFを開ける',async({page})=>{
 await page.goto('/');
 const result=await page.evaluate(async()=>{
  const api=await import('/browser/backend.js');const bytes=await (await fetch('/samples/five-distinct-boxes.pdf')).arrayBuffer();
  const open=name=>api.openFile(new File([bytes],name));
  const wait=async d=>{for(;;){const p=await (await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='complete')return;if(p.state==='failed')throw Error(JSON.stringify(p));await new Promise(r=>setTimeout(r,50));}};
  const first=await open('keep.pdf');await wait(first);
  const second=open('cancel.pdf').then(()=>false,()=>true);api.cancelAnalysis();const cancelled=await second;
  const kept=(await api.browserFetch(`/api/documents/${first.id}/manifest?part=index`)).ok;
  const bad=await api.openFile(new File(['not a PDF'],'invalid.pdf')).then(()=>false,()=>true);
  const third=await open('new.pdf');await wait(third);
  const reopened=(await api.browserFetch(`/api/documents/${third.id}/manifest?part=index`)).ok;
  return {cancelled,kept,bad,reopened,busy:api.isProcessing()};
 });expect(result).toEqual({cancelled:true,kept:true,bad:true,reopened:true,busy:false});
});

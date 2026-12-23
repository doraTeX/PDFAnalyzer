import {handleConsent} from './consent-helper.js';
import {test,expect} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
let fixtures;
test.beforeAll(()=>{fixtures=mkdtempSync(join(tmpdir(),'pdfanalyzer-limits-'));execFileSync(process.env.PYTHON||(process.platform==='darwin'?process.env.HOME+'/Library/Frameworks/TetsuPython.framework/Versions/Current/bin/python3':'python3'),['scripts/generate-robustness-fixtures.py',fixtures]);});
test.afterAll(()=>rmSync(fixtures,{recursive:true,force:true}));
for(const name of ['deep-nesting','truncated'])test(name+'を短いエラーで断り既存文書を維持',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#file').setInputFiles(join(fixtures,name+'.pdf'));
 await expect(page.locator('#status')).toHaveClass(/error/,{timeout:30000});
 const expected={'deep-nesting':'nestingLimit','truncated':'invalidPdf'};
 await expect(page.locator('#analysis-error-details pre')).toContainText(expected[name]);
 if(name==='truncated'){await expect(page.locator('#analysis-error-details pre')).toContainText(/qpdf:|PdfStreamError:/);await expect(page.locator('#analysis-error-details pre')).not.toContainText('this.program:');}
 const message=await page.locator('#status').innerText();expect(message.length).toBeLessThan(300);expect(message).not.toMatch(/Traceback|PythonError|this.program/);
 await expect(page.locator('#workspace')).toBeVisible();await page.waitForFunction(()=>window.__probe?.verified);
 expect(await page.locator('#status').evaluate(el=>el.getBoundingClientRect().height)).toBeLessThan(100);
});
for(const name of ['pages-5000','object-limit','raw-stream-limit'])test(name+'を旧固定上限で拒否しない',async({page})=>{
 await handleConsent(page);
 await page.goto('/');
 const result=await page.evaluate(async bytes=>{
  const api=await import('/browser/backend.js'),d=await api.openFile(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],'capacity.pdf'));
  try {for(;;){const p=await(await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='failed')throw Error(JSON.stringify(p));if(p.state==='complete')break;await new Promise(r=>setTimeout(r,100));}
   return (await(await api.browserFetch(`/api/documents/${d.id}/manifest?part=index`)).json()).pages.length;
  }finally {await api.browserFetch(`/api/documents/${d.id}`,{method:'DELETE'});}
 },readFileSync(join(fixtures,name+'.pdf')).toString('base64'));
 expect(result).toBe(name==='pages-5000'?5000:1);
});
test('CMYKはICC変換を使い監査時のサーバー版と同じRGBを得る',async({page})=>{
 await page.goto('/');await page.locator('#file').setInputFiles(join(fixtures,'cmyk.pdf'));await page.waitForFunction(()=>window.__probe?.verified);
 const rgba=await page.locator('#canvas').evaluate(c=>[...c.getContext('2d').getImageData(Math.round(c.width*85/200),Math.round(c.height*115/200),1,1).data]);expect(rgba).toEqual([209,106,140,255]);
});
test('4文書を開けて、対象を指定しない中断で背景文書を閉じない',async({page})=>{
 await page.goto('/');const result=await page.evaluate(async()=>{
 const api=await import('/browser/backend.js'),b=await(await fetch('/samples/five-distinct-boxes.pdf')).arrayBuffer();const ids=[];
 for(let i=0;i<4;i++){const d=await api.openFile(new File([b],i+'.pdf'));ids.push(d.id);for(;;){const p=await(await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='complete')break;if(p.state==='failed')throw Error(JSON.stringify(p));await new Promise(r=>setTimeout(r,50));}}
 const pending=api.browserFetch(`/api/documents/${ids[0]}/objects/4/0/stream`);const cancelled=api.cancelAnalysis();await pending;
 return {count:ids.length,cancelled,retained:(await api.browserFetch(`/api/documents/${ids[0]}/manifest?part=index`)).ok};
 });expect(result).toEqual({count:4,cancelled:false,retained:true});
});
test('中断したタブを除去し、他の文書と次の解析を維持する',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#file').setInputFiles(join(fixtures,'ops-1.0m.pdf'));
 await page.locator('#cancel-analysis').click();await expect(page.locator('#cancel-analysis')).toBeHidden();
 await expect(page.locator('#document-tabs')).not.toContainText('ops-1.0m.pdf');await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#file').setInputFiles(join(fixtures,'cmyk.pdf'));await page.waitForFunction(()=>window.__probe?.verified&&document.querySelector('#filename').textContent==='cmyk.pdf');
});
test('PDF由来の文字列を実行しない',async({page})=>{
 await page.goto('/');await page.locator('#file').setInputFiles(join(fixtures,'xss-probe.pdf'));await page.waitForFunction(()=>window.__probe?.verified);
 expect(await page.locator('img[onerror],script[src="x"],a[href^="javascript:"]').count()).toBe(0);
});

for(const name of ['normal-167','normal-416','normal-a4','normal-photos'])test(name+'は解析・描画できる',async({page})=>{
 await handleConsent(page);
 await page.goto('/');await page.locator('#file').setInputFiles(join(fixtures,name+'.pdf'));
 await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
 await expect(page.locator('#status')).not.toHaveClass(/error/);
 expect(await page.evaluate(()=>window.__probe.imageSizeLimited)).toBe(false);
 if(name==='normal-a4'||name==='normal-photos'){
  const pixels=await page.locator('#canvas').evaluate(c=>{const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<a.length;i+=4)if(a[i]<240||a[i+1]<240||a[i+2]<240)n++;return n;});expect(pixels).toBeGreaterThan(1000);
 }
});
test('巨大フォントは確認後にグリフ検査を未判定にする',async({page})=>{
 await handleConsent(page);
 await page.goto('/');await page.locator('#file').setInputFiles(join(fixtures,'font-bomb-70mb.pdf'));
 await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
 await expect(page.locator('#workspace')).toBeVisible();
 await page.locator('#mode-checks').click();
 await page.locator('#tree summary').filter({hasText:'グリフ欠損 —'}).click();
 await expect(page.locator('#tree')).toContainText('未判定');
 await expect(page.locator('#status')).not.toHaveClass(/error/);
});

test('A4可逆画像の統計は明示操作時に展開できる',async({page})=>{
 await page.goto('/');const result=await page.evaluate(async bytes=>{
  const api=await import('/browser/backend.js');const d=await api.openFile(new File([new Uint8Array(bytes)],'a4.pdf'));
  try {for(;;){const p=await(await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='complete')break;if(p.state==='failed')throw Error(JSON.stringify(p));await new Promise(r=>setTimeout(r,50));}
   return await(await api.browserFetch(`/api/documents/${d.id}/objects/5/0/image-stats`)).json();
  }finally{await api.browserFetch(`/api/documents/${d.id}`,{method:'DELETE'});}
 },[...readFileSync(join(fixtures,'normal-a4.pdf'))]);
 expect(result.width).toBe(2480);expect(result.height).toBe(3508);expect(result.channels).toHaveLength(3);
});
test('診断詳細を折りたたみで表示し、本文へ混ぜない',async({page})=>{
 await page.goto('/');await page.locator('#file').setInputFiles(join(fixtures,'deep-nesting.pdf'));
 await expect(page.locator('#status')).toHaveClass(/error/,{timeout:30000});
 const details=page.locator('#analysis-error-details');await expect(details).toBeVisible();
 expect(await details.getAttribute('open')).toBeNull();await details.locator('summary').click();
 await expect(details.locator('pre')).toContainText('nestingLimit');
 await expect(details.locator('.code-copy')).toBeVisible();
 await expect(page.locator('#status')).toContainText('入れ子');
 await page.locator('#language').selectOption('en');
 await expect(page.locator('#status')).toContainText('nesting');
});

test('旧32Mi画素上限を超える画像も描画し、既存文書を維持する',async({page})=>{
 await handleConsent(page);
 let crashed=false;page.on('crash',()=>{crashed=true;});
 await page.goto('/');await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#file').setInputFiles(join(fixtures,'render-image-limit.pdf'));
 await page.waitForFunction(()=>window.__probe?.verified && !window.__probe?.imageSizeLimited && document.querySelector('#filename').textContent==='render-image-limit.pdf');
 await expect(page.locator('#status')).not.toContainText('省略');
 const rgba=await page.locator('#canvas').evaluate(c=>[...c.getContext('2d').getImageData(Math.round(c.width*130/200),Math.round(c.height*70/200),1,1).data]);expect(rgba).toEqual([255,0,0,255]);
 await page.locator('#language').selectOption('en');await expect(page.locator('#status')).not.toContainText('omitted');
 await page.locator('#close').click();await page.waitForFunction(()=>window.__probe?.verified && !window.__probe?.imageSizeLimited);
 expect(crashed).toBe(false);
});

for(const name of ['ops-1.0m','bomb-1gib-content','bomb-40x70mb'])test(name+'を展開途中で確認し、中止後も既存文書と次の解析を維持',async({page})=>{
 let confirmations=0;await handleConsent(page,async dialog=>{confirmations++;await expect(dialog).toContainText('他のPDF');await expect(dialog.locator('[data-action=cancel]')).toBeFocused();return false;});
 await page.goto('/');await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#file').setInputFiles(join(fixtures,name+'.pdf'));
 await expect.poll(()=>confirmations,{timeout:30000}).toBe(1);
 await expect(page.locator('#cancel-analysis')).toBeHidden({timeout:30000});
 await page.getByRole('tab',{name:'five-distinct-boxes.pdf'}).click();
 await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#file').setInputFiles(join(fixtures,'cmyk.pdf'));await page.waitForFunction(()=>window.__probe?.verified&&document.querySelector('#filename').textContent==='cmyk.pdf');
 expect(confirmations).toBe(1);
});

test('ストリーム展開の確認を中止・続行でき、元文書は維持される',async({page})=>{
 let count=0;await handleConsent(page,()=>++count!==1);
 await page.goto('/');
 const result=await page.evaluate(async bytes=>{
  const api=await import('/browser/backend.js');
  // Load as an unreferenced stream: analyze metadata without expanding it.
  const d=await api.openFile(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],'stream.pdf'));
  for(;;){const p=await(await api.browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='failed')throw Error(JSON.stringify(p));if(p.state==='complete')break;await new Promise(r=>setTimeout(r,50));}
  const url=`/api/documents/${d.id}/objects/5/0/stream`;
  const first=await(await api.browserFetch(url)).json();
  const second=await(await api.browserFetch(url)).json();
  const retained=(await api.browserFetch(`/api/documents/${d.id}/manifest?part=index`)).ok;
  await api.browserFetch(`/api/documents/${d.id}`,{method:'DELETE'});
  return {first:first.detail?.code,total:second.total,length:second.length,retained};
 },readFileSync(join(fixtures,'standalone-stream-70mb.pdf')).toString('base64'));
 expect(count).toBe(2);expect(result).toEqual({first:'cancelled',total:70_000_000,length:4096,retained:true});
});

for(const [name,count] of [['distributed-commands',1],['bomb-40x70mb',39]])test(name+'の未解析ストリーム候補数を表示する',async({page})=>{
 await page.goto('/');await page.locator('#file').setInputFiles(join(fixtures,name+'.pdf'));
 const dialog=page.locator('#resource-consent');await expect(dialog).toBeVisible({timeout:30000});
 await expect(dialog).toContainText(`候補: ${count}本`);
 await dialog.locator('[data-action=cancel]').click();await expect(dialog).toHaveCount(0);
});

for(const name of ['bomb-1gib-content','font-bomb-70mb'])test(name+'の推定展開量と強い警告を区別する',async({page})=>{
 await page.goto('/');
 await page.locator('#file').setInputFiles(join(fixtures,name+'.pdf'));
 const dialog=page.locator('#resource-consent');await expect(dialog).toBeVisible({timeout:30000});
 await expect(dialog).toContainText('推定展開量（現在のストリーム）');
 if(name.startsWith('bomb'))await expect(dialog).toContainText('非常に大きな展開量');
 else await expect(dialog).not.toContainText('非常に大きな展開量');
 await dialog.locator('[data-action=cancel]').click();await expect(page.locator('#cancel-analysis')).toBeHidden();
 await expect(page.locator('#status')).toContainText('キャンセル');
});

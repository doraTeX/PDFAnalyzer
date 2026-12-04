import {test,expect} from '@playwright/test';
import {createServer} from 'node:http';
import {cp,mkdtemp,rm,readFile,writeFile,readdir,appendFile} from 'node:fs/promises';
import {join,extname} from 'node:path';import {tmpdir} from 'node:os';import {createHash} from 'node:crypto';
let root,server,url,unavailableAsset,failedAssetRequests=0;
async function version({dropFirstActivation=false}={}){const files=[];async function scan(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())await scan(p);else if(!['sw.js','assets.json','_headers','.assetsignore'].includes(e.name)){const b=await readFile(p);files.push({url:'/'+p.slice(root.length+1),size:b.length,sha256:createHash('sha256').update(b).digest('hex')});}}}await scan(root);files.sort((a,b)=>a.url.localeCompare(b.url));let template=await readFile('browser/sw-template.js','utf8');if(dropFirstActivation)template=`
let droppedActivation=false;
self.addEventListener('message',event=>{
 if(event.data==='activate'&&!droppedActivation){
  droppedActivation=true;
  event.stopImmediatePropagation();
 }
});
`+template;const manifest={version:createHash('sha256').update(template).update(JSON.stringify(files)).digest('hex').slice(0,20),files};await writeFile(join(root,'assets.json'),JSON.stringify(manifest));await writeFile(join(root,'sw.js'),template.replace('__MANIFEST__',JSON.stringify(manifest)));return manifest.version;}
test.beforeAll(async()=>{root=await mkdtemp(join(tmpdir(),'pdfanalyzer-sw-'));await cp('dist',root,{recursive:true});server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname===unavailableAsset){failedAssetRequests++;res.writeHead(503);res.end();return;}const p=join(root,pathname==='/'?'index.html':pathname);const b=await readFile(p);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml'})[extname(p)]||'application/octet-stream','Cache-Control':'no-store','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});res.end(b);}catch{res.writeHead(404);res.end();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));url='http://127.0.0.1:'+server.address().port;});
test.afterAll(async()=>{await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});});
test('未準備の旧版を自動更新し、開いた文書は更新承認まで保持する',async({page})=>{
 const old=await version();await page.goto(url);await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await appendFile(join(root,'static/style.css'),'\n/* version two */');const next=await version();expect(next).not.toBe(old);
 await page.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update();});
 await expect.poll(()=>page.evaluate(()=>caches.keys()).catch(()=>null),{timeout:60000}).toEqual(['pdfanalyzer-'+next]);
 await page.waitForLoadState();await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await appendFile(join(root,'static/style.css'),'\n/* version three */');const third=await version();await page.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update();});
 await expect(page.locator('[data-update]')).toBeVisible();await expect(page.locator('#workspace')).toBeVisible();expect(await page.evaluate(()=>window.__probe?.verified)).toBe(true);
 await page.locator('[data-update]').click();await expect.poll(()=>page.evaluate(()=>caches.keys()).catch(()=>null),{timeout:60000}).toEqual(['pdfanalyzer-'+third]);
 await expect(page.locator('#welcome')).toBeVisible();
});
test('キャッシュ改変を実行せず修復し、削除は全版に適用',async({page})=>{
 await page.goto(url);await page.waitForFunction(()=>navigator.serviceWorker.controller);await page.reload();
 await page.evaluate(async()=>{const key=(await caches.keys()).find(k=>k.startsWith('pdfanalyzer-'));const c=await caches.open(key);const original=await c.match('/static/theme.js');await c.put('/static/theme.js',new Response((await original.text())+'\nwindow.cacheInjected=true;',{headers:{'Content-Type':'text/javascript'}}));});
 await page.reload();expect(await page.evaluate(()=>window.cacheInjected)).toBeUndefined();
 await expect(page.locator('.browser-update')).toBeHidden();
 await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await page.locator('#new-document-tab').click();
 await page.evaluate(async()=>{await(await caches.open('pdfanalyzer-old-test')).put('/x',new Response('old'));});
 await page.getByRole('button',{name:'保存したプログラムを削除',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>caches.keys())).toEqual([]);
});

test('遅延資産の版不一致後、busy解除で自動更新して復旧する',async({page})=>{
 await version();await page.goto(url);await page.waitForFunction(()=>navigator.serviceWorker.controller);await page.reload();
 // ZIP末尾への追加はZIPとしては有効だが、旧版のハッシュとは異なる。
 await appendFile(join(root,'core.zip'),Buffer.from([0]));const next=await version();
 await page.getByRole('button',{name:'数式・図形入り文書',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>caches.keys()).catch(()=>null),{timeout:60000}).toEqual(['pdfanalyzer-'+next]);
 await page.waitForLoadState();await expect(page.locator('#welcome')).toBeVisible();
 await expect(page.locator('[data-update-notice]')).toContainText('もう一度PDFを開いてください');
 expect(await page.evaluate(()=>sessionStorage.getItem('pdfanalyzer-update-notice'))).toBeNull();
 await page.locator('#language').selectOption('en');await expect(page.locator('[data-update-notice]')).toContainText('Please open your PDF again');
 await page.getByRole('button',{name:'Document with equations and diagrams',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
 await expect(page.locator('[data-update-notice]')).toHaveCount(0);await expect(page.locator('.browser-update')).toBeHidden();
 await page.reload();await expect(page.locator('[data-update-notice]')).toHaveCount(0);
});

test('保存済みの版を再訪時に自動更新し、次回のオフライン起動に使う',async({page,context})=>{
 const old=await version();
 await page.goto(url);
 await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await page.getByRole('button',{name:'オフライン利用の準備',exact:true}).click();
 await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了',{timeout:60000});
 await appendFile(join(root,'static/style.css'),'\n/* saved version update */');
 const next=await version();
 expect(next).not.toBe(old);
 await page.reload();
 await expect.poll(()=>page.evaluate(()=>caches.keys()).catch(()=>null),{timeout:60000}).toEqual(['pdfanalyzer-'+next]);
 await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了');
 await context.setOffline(true);
 await page.reload();
 await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了');
 await page.getByRole('button',{name:'数式・図形入り文書',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified===true);
});

test('オンライン復帰で新版を検出し、PDFと別タブが閉じるまで切り替えを待つ',async({page,context})=>{
 const old=await version();
 await page.goto(url);
 await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await page.getByRole('button',{name:'オフライン利用の準備',exact:true}).click();
 await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了',{timeout:60000});
 const other=await context.newPage();
 await other.goto(url);
 await other.getByRole('button',{name:'数式・図形入り文書',exact:true}).click();
 await other.waitForFunction(()=>window.__probe?.verified===true);
 await page.getByRole('button',{name:'数式・図形入り文書',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified===true);
 await context.setOffline(true);
 await appendFile(join(root,'static/style.css'),'\n/* online recovery update */');
 const next=await version();
 await context.setOffline(false);
 await expect(page.locator('[data-update-available]')).toContainText('新しいバージョン',{timeout:30000});
 await expect(page.locator('#workspace')).toBeVisible();
 await page.locator('#close').click();
 await expect(page.locator('[data-update-available]')).toContainText('別のブラウザタブで開いている PDF Analyzer を閉じると更新できます');
 expect(await page.evaluate(()=>caches.keys())).toContain('pdfanalyzer-'+old);
 await expect(other.locator('#workspace')).toBeVisible();
 await other.close();
 await expect.poll(()=>page.evaluate(()=>caches.keys()).catch(()=>null),{timeout:60000}).toEqual(['pdfanalyzer-'+next]);
 await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了');
});

test('新版の取得に失敗しても旧版でオフライン起動できる',async({page,context})=>{
 const old=await version();
 await page.goto(url);
 await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await page.getByRole('button',{name:'オフライン利用の準備',exact:true}).click();
 await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了',{timeout:60000});
 await appendFile(join(root,'static/style.css'),'\n/* incomplete release */');
 await version();
 unavailableAsset='/static/style.css';
 failedAssetRequests=0;
 try{
  await page.reload();
  await expect.poll(()=>failedAssetRequests).toBeGreaterThan(0);
  await page.waitForFunction(async()=>!(await navigator.serviceWorker.getRegistration()).installing);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.offline-tools')).toContainText('オフライン準備完了');
  expect(await page.evaluate(async()=>{
   const registration=await navigator.serviceWorker.getRegistration();
   return new Promise(resolve=>{
    const channel=new MessageChannel();
    channel.port1.onmessage=event=>resolve(event.data.version);
    registration.active.postMessage('status',[channel.port2]);
   });
  })).toBe(old);
 }finally{
  unavailableAsset=undefined;
 }
});


test('更新の切り替えに応答がなくても、画面が戻り再試行できる',async({page})=>{
 await version();
 await page.goto(url);
 await page.waitForFunction(()=>navigator.serviceWorker.controller);
 await page.getByRole('button',{name:'シンプル文書',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified===true);

 const next=await version({dropFirstActivation:true});
 await page.evaluate(async()=>{await (await navigator.serviceWorker.getRegistration()).update();});
 const button=page.locator('[data-update]');
 const feedback=page.locator('[data-update-available]');
 await button.click();
 await expect(feedback).toContainText('新版へ切り替え中');
 await expect(feedback).toContainText('更新の応答がありません',{timeout:15000});
 await expect(button).toBeEnabled();
 expect(await page.evaluate(()=>document.body.inert)).toBe(false);
 await expect(page.locator('#workspace')).toBeVisible();

 await button.click();
 await expect.poll(()=>page.evaluate(()=>caches.keys()).catch(()=>null),{timeout:30000})
  .toEqual(['pdfanalyzer-'+next]);
 await expect(page.locator('#welcome')).toBeVisible();
});

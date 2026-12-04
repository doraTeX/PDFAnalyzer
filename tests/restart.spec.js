import {test,expect,chromium} from '@playwright/test';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
test('ブラウザ終了後もプログラムを保持し新規PDFをオフライン解析できる',async({baseURL})=>{
 const dir=await mkdtemp(join(tmpdir(),'pdfanalyzer-restart-'));let context;
 const launch=()=>chromium.launchPersistentContext(dir,{channel:process.env.BROWSER_CHANNEL||undefined});const url=baseURL;
 try{context=await launch();let page=await context.newPage();await page.goto(url);await page.getByRole('button',{name:'オフライン利用の準備',exact:true}).click();await expect(page.getByText('オフライン準備完了',{exact:true})).toBeVisible({timeout:60000});await context.close();
 context=await launch();await context.setOffline(true);page=await context.newPage();await page.goto(url);await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
 }finally{await context?.close();await rm(dir,{recursive:true,force:true});}
});

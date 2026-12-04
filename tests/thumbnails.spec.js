import {test,expect} from '@playwright/test';
const sample='縦組和文文書 (pLaTeX)';
async function open(page){await page.goto('/');await page.getByRole('button',{name:sample,exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);await expect(page.locator('#thumbnail-list canvas').first()).toBeVisible();}
test('横並びサムネールから移動・高さ変更・折りたたみ・再開',async({page})=>{
 await open(page);await expect(page.locator('.page-thumbnail')).toHaveCount(27);
 expect(await page.locator('#thumbnail-list canvas').count()).toBeLessThan(20);
 await page.locator('.page-thumbnail[data-page="3"]').click();await page.waitForFunction(()=>window.__probe?.page===3&&window.__probe.verified);
 await expect(page.locator('.page-thumbnail[data-page="3"]')).toHaveAttribute('aria-current','page');
 await page.locator('#last-page').click();await page.waitForFunction(()=>window.__probe?.page===27&&window.__probe.verified);
 await expect(page.locator('.page-thumbnail[data-page="27"]')).toBeInViewport();
 const pane=page.locator('#page-thumbnails'),handle=page.locator('.thumbnail-splitter');
 const oldHeight=(await pane.boundingBox()).height;const box=await handle.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+3);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y-90,{steps:6});await page.mouse.up();
 await expect.poll(async()=>(await pane.boundingBox()).height).toBeGreaterThan(oldHeight+60);
 const expanded=(await pane.boundingBox()).height;
 await page.locator('.thumbnail-toolbar button').click();await expect(page.locator('#thumbnail-list')).toBeHidden();
 await page.locator('.thumbnail-toolbar button').click();await expect(page.locator('#thumbnail-list')).toBeVisible();expect((await pane.boundingBox()).height).toBeCloseTo(expanded,0);
 const box2=await handle.boundingBox(),rect=await pane.boundingBox();await page.mouse.move(box2.x+100,box2.y+3);await page.mouse.down();await page.mouse.move(box2.x+100,rect.y+rect.height-15,{steps:8});await page.mouse.up();
 await expect(page.locator('#thumbnail-list')).toBeHidden();
 await page.locator('.thumbnail-toolbar button').click();await expect(page.locator('#thumbnail-list canvas').first()).toBeVisible();
 await page.locator('#language').selectOption('en');await expect(page.locator('.thumbnail-toolbar button')).toHaveText('▾ Pages');
 await expect(page.locator('.page-thumbnail[data-page="27"] canvas')).toBeVisible();
 await page.screenshot({path:'/tmp/pdfa-thumbnails.png'});
});
test('文書切替・リロードでPDFを保存せずペイン設定だけを維持',async({page})=>{
 await open(page);await page.locator('.thumbnail-toolbar button').click();
 await page.locator('#new-document-tab').click();await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await expect(page.locator('.page-thumbnail')).toHaveCount(4);await expect(page.locator('#thumbnail-list')).toBeHidden();
 await page.locator('#document-tabs').getByText('constitution-vertical.pdf',{exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);
 await expect(page.locator('.page-thumbnail')).toHaveCount(27);
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('pdfanalyzer.thumbnailPane.v1')));expect(Object.keys(saved).sort()).toEqual(['height','open']);expect(saved.open).toBe(false);
 await page.reload();await page.getByRole('button',{name:sample,exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified);await expect(page.locator('#thumbnail-list')).toBeHidden();
});

// 非公開原稿を含めず、閲覧方向の直接辞書・間接参照を再現する。
function directionPdf(direction,indirect=false){
 const count=12,reference=3+count*2;
 const pref=direction?` /ViewerPreferences ${indirect?reference+' 0 R':`<< /Direction /${direction} >>`}`:'';
 const objects=[`<< /Type /Catalog /Pages 2 0 R${pref} >>`,`<< /Type /Pages /Count ${count} /Kids [${Array.from({length:count},(_,i)=>`${3+i*2} 0 R`).join(' ')}] >>`];
 for(let i=0;i<count;i++){objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents ${4+i*2} 0 R >>`);const data=`0 0 1 rg 20 20 ${30+i} 40 re f`;objects.push(`<< /Length ${data.length} >>\nstream\n${data}\nendstream`);}
 if(indirect)objects.push(`<< /Direction /${direction} >>`);
 let pdf='%PDF-1.7\n',offsets=[0];for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;}
 const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 return Buffer.from(pdf);
}
for(const indirect of [false,true])test(`R2Lの${indirect?'間接参照':'直接辞書'}で右から左に並び、文書切替で方向を戻す`,async({page})=>{
 await page.goto('/');await page.locator('#file').setInputFiles({name:'rtl-test.pdf',mimeType:'application/pdf',buffer:directionPdf('R2L',indirect)});
 await page.waitForFunction(()=>window.__probe?.verified);
 const list=page.locator('#thumbnail-list'),first=page.locator('.page-thumbnail[data-page="1"]'),second=page.locator('.page-thumbnail[data-page="2"]');
 await expect(list).toHaveAttribute('dir','rtl');await expect(first).toBeInViewport();expect((await first.boundingBox()).x).toBeGreaterThan((await second.boundingBox()).x);
 expect((await page.locator('#first-page').boundingBox()).x).toBeGreaterThan((await page.locator('#last-page').boundingBox()).x);
 await expect(page.locator('#next')).toHaveText('←');await expect(page.locator('#prev')).toHaveText('→');
 await page.locator('#next').click();await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===2);
 await second.click();await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===2);
 await second.focus();await page.keyboard.press('ArrowLeft');await expect(page.locator('.page-thumbnail[data-page="3"]')).toBeFocused();await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===3);
 await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===2);
 await page.keyboard.press('End');await page.keyboard.press('Enter');await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===12);await expect(page.locator('.page-thumbnail[data-page="12"]')).toBeInViewport();
 await page.locator('#file').setInputFiles({name:'ltr-test.pdf',mimeType:'application/pdf',buffer:directionPdf(indirect?'L2R':null)});await page.waitForFunction(()=>window.__probe?.verified&&document.querySelector('#filename').textContent==='ltr-test.pdf');
 await expect(list).toHaveAttribute('dir','ltr');expect((await first.boundingBox()).x).toBeLessThan((await second.boundingBox()).x);
 expect((await page.locator('#first-page').boundingBox()).x).toBeLessThan((await page.locator('#last-page').boundingBox()).x);await expect(page.locator('#next')).toHaveText('→');
 await first.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===2);await page.keyboard.press('ArrowLeft');await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===1);
 await page.locator('#document-tabs').getByText('rtl-test.pdf',{exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified&&window.__probe.page===12);await expect(list).toHaveAttribute('dir','rtl');await expect(page.locator('.page-thumbnail[data-page="12"]')).toBeInViewport();
});

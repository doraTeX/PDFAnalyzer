import {test,expect} from '@playwright/test';
test('日本語PDFをブラウザ内で解析しHTTP送信しない',async({page})=>{
 const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push({url:r.url(),method:r.method()}));
 await page.goto('/');
 const result=await page.evaluate(async()=>{const {openFile,browserFetch,prepareBinaries}=await import('/browser/backend.js');await prepareBinaries();const bytes=await (await fetch('/samples/constitution-vertical.pdf')).arrayBuffer();const d=await openFile(new File([bytes],'constitution.pdf'));for(;;){const p=await (await browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='failed')throw Error(JSON.stringify(p));if(p.state==='complete')break;await new Promise(r=>setTimeout(r,100));}return await (await browserFetch(`/api/documents/${d.id}/manifest?part=index`)).json();});
 expect(result.pages.length).toBe(27);expect(result.resources.length).toBeGreaterThan(0);expect(result.print_checks.groups.map(g=>g.key)).toEqual(expect.arrayContaining(['fonts','colorSpaces','glyphs','thinLines','annotations']));
 expect(requests.filter(r=>r.url.includes('/api/')||r.method!=='GET'||new URL(r.url).origin!==new URL(page.url()).origin)).toEqual([]);expect(errors).toEqual([]);
});

test('サンプルをUIから開き原本と計装コピーの描画を比較する',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
 await expect(page.locator('#workspace')).toBeVisible({timeout:60000});
 await page.waitForFunction(()=>window.__probe?.verified===true,{timeout:60000});
 expect(await page.evaluate(()=>window.__probe)).toMatchObject({verified:true});
 await page.screenshot({path:'/tmp/pdfanalyzer-browser-ui.png'});
 expect(errors).toEqual([]);
});

test('全ページ検索のハイライト・クリアとフォント解析画面',async({page})=>{
 await page.goto('/');
 await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
 await expect(page.locator('#workspace')).toBeVisible({timeout:30000});
 await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
 await page.locator('#search').fill('TJ');await expect(page.locator('mark.search-hit').first()).toBeVisible({timeout:30000});
 await expect(page.locator('mark.search-hit').first()).toHaveCSS('background-color','rgb(255, 228, 92)');
 await page.locator('#clear-object-focus').click();await expect(page.locator('#search')).toHaveValue('');await expect(page.locator('mark.search-hit')).toHaveCount(0);
 await page.locator('#mode-fonts').click();await page.locator('#font-analysis').click();await expect(page.locator('#font-viewer')).toBeVisible();await expect(page.locator('#font-viewer .font-glyph-row').first()).toBeVisible({timeout:30000});
});
for(const sample of ['数式・図形入り文書','合字・絵文字シーケンス','シンプル文書','CJK多言語文書','TeXのアンダースコア','1ptとtcolorbox','縦組・ルビ付き文書 (LuaTeX-ja)'])test(sample+' の原本と計装コピーを同一ブラウザで比較',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:sample,exact:true}).click();await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
});

test('ロゴは開始画面のタブを再利用し、PDFの表示位置を保持する',async({page})=>{
 await page.goto('/');
 const home=page.getByRole('button',{name:'PDF Analyzer：開始画面を開く',exact:true});
 const tabs=page.locator('#document-tabs').getByRole('tab');
 await home.click();
 await expect(page.locator('#document-tabs')).toBeHidden();
 await page.getByRole('button',{name:'5つのページBox・回転',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified===true);
 const pdf=page.getByRole('tab',{name:'five-distinct-boxes.pdf',exact:true});
 await page.locator('#page').selectOption('3');
 await page.waitForFunction(()=>window.__probe?.page===3&&window.__probe.verified);
 await home.click();
 await expect(page.locator('#welcome')).toBeVisible();
 await expect(tabs).toHaveCount(2);
 await home.click();
 await expect(tabs).toHaveCount(2);
 await pdf.click();
 await page.waitForFunction(()=>window.__probe?.page===3&&window.__probe.verified);
 await home.click();
 await expect(page.locator('#welcome')).toBeVisible();
 await expect(tabs).toHaveCount(2);
 await page.locator('#new-document-tab').click();
 await expect(tabs).toHaveCount(3);
});

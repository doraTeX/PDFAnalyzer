import {test,expect} from '@playwright/test';
test('オフライン準備後に再起動し未解析PDFを開く',async({page,context})=>{
 await page.goto('/');await expect(page.getByText('オフライン利用は未準備',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'オフライン利用の準備',exact:true}).click();
 await expect(page.getByText('オフライン準備完了',{exact:true})).toBeVisible({timeout:60000});
 await context.setOffline(true);await page.close();page=await context.newPage();await page.goto('/');
 await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
 expect(await page.evaluate(async()=>(await fetch('/licenses/')).ok)).toBe(true);
 expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('constitution');
});

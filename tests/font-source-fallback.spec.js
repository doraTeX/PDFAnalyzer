import {test,expect} from '@playwright/test';
import {fontSettingSources} from '../app/static/model-index.js';
test('font source fallback restores state and isolates forms for older manifests',()=>{
 const r=(operator,index,children=[])=>({operator,index,key:`k${index}`,stream:'9 0 R',children});
 const rows=[r('Tf',17),r('TJ',25),r('q',26),r('Tf',27),r('TJ',28),r('Q',29),r('Do',30,[r('TJ',31),r('Tf',32),r('TJ',33)]),r('TJ',34),r('gs',35),r('TJ',36)];
 const sources=fontSettingSources(rows,1,[{category:'ExtGState',value:'20 0 R',uses:[{page:1,key:'k35'}]}],{'obj:20 0 R':{value:{'/Font':['6 0 R',12]}}});
 for(const [key,source] of [[25,17],[28,27],[31,17],[33,32],[34,17],[36,35]])expect(sources.get(`k${key}`).index).toBe(source);
});
test('constitution TJ 25 has a visible jump to Tf 17',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
 await page.locator('#search').fill('ここに主権');await page.locator('mark.search-hit').first().click();
 const jump=page.getByRole('button',{name:'設定元のTf命令へ移動：#17 · 9 0 R',exact:true});
 await expect(jump).toBeVisible();await jump.click();
 await expect(page.locator('#tree .selected')).toContainText('/F3 10.4969 Tf');
 await expect(page.locator('.font-source-link')).toHaveCount(0);
});

import {test,expect} from '@playwright/test';
test('glyph switching preserves inspector scroll, including rapid keyboard selection',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
 await page.locator('#mode-fonts').click();await page.locator('#font-analysis').click();
 const panel=page.locator('.font-analysis-details'),info=page.locator('.font-glyph-info');
 await expect(info).toContainText('GID');
 await panel.evaluate(el=>el.scrollTo(0,450));
 const before=await panel.evaluate(el=>el.scrollTop);expect(before).toBeGreaterThan(100);
 const first=await info.textContent();
 await page.locator('.font-glyph-row').nth(3).click();
 await expect(info).not.toHaveText(first);
 await expect.poll(()=>panel.evaluate(el=>el.scrollTop)).toBe(before);
 // Wait beyond queued disclosure events to ensure the restored position sticks.
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 expect(await panel.evaluate(el=>el.scrollTop)).toBe(before);
 const previous=await info.textContent();
 await page.locator('.font-glyph-list').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');
 await expect(info).not.toHaveText(previous);
 await expect.poll(()=>panel.evaluate(el=>el.scrollTop)).toBe(before);
});

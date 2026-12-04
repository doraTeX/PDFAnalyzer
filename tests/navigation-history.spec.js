import {test,expect} from '@playwright/test';
async function open(page){
 await page.goto('/');await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
}
const command=(page,n)=>page.locator('#tree .command').filter({has:page.locator('.index',{hasText:new RegExp(`^#${n}$`)})});
async function startCommands(page){
 await page.locator('#search-kind').selectOption('command');await page.locator('#object-ref').fill('19');await page.locator('#jump-object').click();
 await expect(command(page,19)).toHaveClass(/selected/);
}
test('explicit selection, tabs, pages and scroll restore; same selection preserves forward history',async({page})=>{
 await open(page);await startCommands(page);
 await page.locator('#detail-panel').evaluate(el=>el.scrollTop=160);
 const scroll=await page.locator('#detail-panel').evaluate(el=>el.scrollTop);
 await command(page,21).click();await page.locator('#history-back').click();
 await expect(command(page,19)).toHaveClass(/selected/);
 await expect.poll(()=>page.locator('#detail-panel').evaluate(el=>el.scrollTop)).toBe(scroll);
 await command(page,23).hover();await expect(page.locator('#history-forward')).toBeEnabled();
 await command(page,19).click();await expect(page.locator('#history-forward')).toBeEnabled();
 await page.locator('#history-forward').click();await expect(command(page,21)).toHaveClass(/selected/);
 await page.locator('#mode-fonts').click();await page.locator('#history-back').click();
 await expect(page.locator('#tab-structure')).toHaveAttribute('aria-selected','true');await expect(command(page,21)).toHaveClass(/selected/);
 await page.locator('#history-forward').click();await expect(page.locator('#mode-fonts')).toHaveAttribute('aria-selected','true');
 await expect(page.locator('#history-back')).toBeEnabled();
 await page.locator('#page-number').fill('2');await page.locator('#page-number').press('Enter');await expect(page.locator('#page')).toHaveValue('2');
 await page.locator('#history-back').click();await expect(page.locator('#page')).toHaveValue('1');
 await page.locator('#mode-checks').click();await expect(page.locator('#history-forward')).toBeDisabled();
});
test('continuous keyboard selections and search edits are grouped',async({page})=>{
 await open(page);await startCommands(page);
 await command(page,19).focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');
 await expect(command(page,21)).toHaveClass(/selected/);
 await page.locator('#history-back').click();await expect(command(page,19)).toHaveClass(/selected/);
 await page.locator('#history-forward').click();await expect(command(page,21)).toHaveClass(/selected/);
 await page.locator('#search-kind').selectOption('text');await page.locator('#search').pressSequentially('Type',{delay:40});
 await expect(page.locator('#search')).toHaveValue('Type');await page.locator('#history-back').click();await expect(page.locator('#search')).toHaveValue('');
 await page.locator('#history-forward').click();await expect(page.locator('#search')).toHaveValue('Type');
});

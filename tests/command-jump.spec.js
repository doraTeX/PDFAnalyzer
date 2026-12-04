import {test,expect} from '@playwright/test';
test('command number lookup reveals a command and preserves object lookup',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'縦組和文文書 (pLaTeX)',exact:true}).click();
  await page.waitForFunction(()=>window.__probe?.verified===true,null,{timeout:60000});
  await page.locator('#search-kind').selectOption('command');
  await page.locator('#object-ref').fill('#0');
  await page.locator('#object-ref').press('Enter');
  await expect(page.locator('.command.selected .index')).toHaveText('#0');
  await expect(page.locator('#object-ref')).toHaveValue('#0');
  await page.locator('#object-ref').fill('999999');
  await page.locator('#jump-object').click();
  await expect(page.locator('.command.selected .index')).toHaveText('#0');
  await page.locator('#search-kind').selectOption('object');
  await page.locator('#object-ref').fill('1');
  await page.locator('#jump-object').click();
  await expect(page.locator('#object-ref')).toHaveValue('1 0 R');
});

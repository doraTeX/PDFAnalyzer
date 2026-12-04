import {test,expect} from '@playwright/test';
for(const lang of ['ja','en'])test(`resource consent ${lang}: cancel focus, Escape, continue, abort and queue`,async({page})=>{
 await page.goto('/');
 await page.evaluate(async lang=>{document.documentElement.lang=lang;const {askResourceConsent}=await import('/browser/resource-consent.js');window.consentAbort=new AbortController();window.result=[];window.ask=()=>askResourceConsent({kind:'operations',amount:200001},window.consentAbort.signal).then(v=>window.result.push(v));window.ask();},lang);
 const dialog=page.locator('#resource-consent');await expect(dialog).toContainText(lang==='ja'?'200,001':'200,001');await expect(dialog.locator('[data-action=cancel]')).toBeFocused();
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
 await page.evaluate(()=>{window.ask();window.ask();});await dialog.locator('[data-action=continue]').click();await expect(dialog).toBeVisible();await expect(dialog.locator('[data-action=cancel]')).toBeFocused();
 await page.evaluate(()=>window.consentAbort.abort());await expect(dialog).toHaveCount(0);expect(await page.evaluate(()=>window.result)).toEqual([false,true,false]);
});

test('resource estimates distinguish command counts and flag incomplete expansion', async()=>{
 const {resourceSummary}=await import('../browser/resource-consent.js');
 for(const ja of [true,false]) {
  const half=resourceSummary({kind:'operations',amount:200001,estimatedCommands:500000},ja).join('\n');
  const million=resourceSummary({kind:'operations',amount:200001,estimatedCommands:1000000},ja).join('\n');
  expect(half).toContain('4.8 GiB');expect(million).toContain('8.6 GiB');
  expect(million).toContain(ja?'タブが終了':'terminating the tab');
  const unknown=resourceSummary({kind:'occurrences',amount:200001},ja).join('\n');
  expect(unknown).not.toContain('2.5');
  const expansion=resourceSummary({kind:'decodeLimit',amount:67108864,compressed:1048576,consumedCompressed:65536},ja).join('\n');
  expect(expansion).toContain('1024.0×');
  expect(expansion).toContain(ja?'最終的な展開量は未確定':'final decoded size is not yet known');
  expect(resourceSummary({kind:'decodeLimit',amount:67108864,compressed:1048576},ja).join('\n')).not.toContain('64.0×');
 }
});

test('decoded size estimates distinguish large expansion from a single font in both languages',async()=>{
 const {resourceSummary}=await import('../browser/resource-consent.js');
 for(const ja of [true,false]) {
  const big=resourceSummary({kind:'decodeLimit',amount:67108864,estimatedDecoded:1073741824,unreadStreams:39},ja).join('\n');
  expect(big).toContain('1.00 GiB');expect(big).toContain('8.0 GiB');expect(big).toContain('39');
  expect(big).toContain(ja?'タブが終了':'terminating the tab');
  expect(big).toContain(ja?'メモリ目安（現在のストリーム分）':'Estimated memory (current stream)');
  expect(big).toContain(ja?'文書全体では':'whole document');
  expect(big).toContain(ja?'確定値ではありません':'not a final measured value');
  expect(big).not.toContain(ja?'最終的な展開量は未確定':'final decoded size is not yet known');
  const font=resourceSummary({kind:'decodeLimit',amount:67108864,estimatedDecoded:70000000},ja).join('\n');
  expect(font).not.toContain(ja?'文書全体では':'whole document');
  expect(font).not.toContain(ja?'最終的な展開量は未確定':'final decoded size is not yet known');
  expect(font).toContain('66.8 MiB');expect(font).not.toContain(ja?'タブが終了':'terminating the tab');
 }
});

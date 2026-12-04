import {test,expect} from '@playwright/test';
const key='pdfanalyzer.readingPositions.v2';
async function open(page,name){
 await page.evaluate(async name=>{
  const bytes=await (await fetch('/samples/constitution-vertical.pdf')).arrayBuffer();
  const transfer=new DataTransfer();transfer.items.add(new File([bytes],name,{type:'application/pdf'}));
  const input=document.querySelector('input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 },name);
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
}
test('renamed PDF restores page, zoom and scroll after reload; other PDF stays independent',async({page})=>{
 await page.goto('/');await open(page,'private-name.pdf');
 await page.locator('#page').selectOption('3');
 await page.waitForFunction(()=>window.__probe?.page===3 && window.__probe.verified);
 await page.locator('#zoom').selectOption('2');
 await page.waitForFunction(()=>window.__probe?.verified && document.querySelector('#canvas').width>800);
 await page.locator('#preview-scroll').evaluate(el=>el.scrollTo(180,300));
 await expect.poll(()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]')[0]?.[1]?.y,key)).toBe(150);
 const stored=await page.evaluate(key=>localStorage.getItem(key),key);
 expect(stored).not.toContain('private-name');
 expect(JSON.parse(stored)[0][0]).toMatch(/^[a-f0-9]{64}$/);
 await page.reload();await open(page,'renamed.pdf');
 await expect(page.locator('#page')).toHaveValue('3');await expect(page.locator('#zoom')).toHaveValue('2');
 await expect.poll(()=>page.locator('#preview-scroll').evaluate(el=>el.scrollTop)).toBe(300);
 // Opening a different document must not inherit this record.
 await page.evaluate(async()=>{
  const bytes=await (await fetch('/samples/pi.pdf')).arrayBuffer();const d=new DataTransfer();d.items.add(new File([bytes],'different.pdf'));
  const input=document.querySelector('input[type=file]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await expect(page.locator('#filename')).toHaveText('different.pdf',{timeout:30000});
 await page.waitForFunction(()=>window.__probe?.verified);
 await expect(page.locator('#page')).toHaveValue('1');await expect(page.locator('#zoom')).toHaveValue('fit');
 await page.getByRole('tab',{name:'renamed.pdf'}).click();
 await page.waitForFunction(()=>window.__probe?.page===3 && window.__probe.verified);
 await expect(page.locator('#zoom')).toHaveValue('2');
 await expect.poll(()=>page.locator('#preview-scroll').evaluate(el=>el.scrollTop)).toBe(300);
});
test('invalid records and unavailable storage do not prevent viewing',async({page})=>{
 await page.goto('/');
 expect(await page.evaluate(async()=>{
  const {POSITION_KEY,readPosition,writePosition}=await import('/static/reading-position.js');
  const hash='a'.repeat(64);localStorage.setItem(POSITION_KEY,'{broken');
  if(readPosition(hash,10)!==null)return false;
  writePosition(hash,{page:3,zoom:'fit',x:0,y:0});
  if(readPosition(hash,2)!==null || readPosition(hash,3)?.page!==3)return false;
  Storage.prototype.setItem=()=>{throw new Error('blocked');};
  writePosition(hash,{page:2,zoom:'fit',x:0,y:0});return true;
 })).toBe(true);
 await open(page,'storage-blocked.pdf');
});

test('positions use browser-specific identifiers, expire, and can be cleared without immediate re-save',async({page})=>{
 await page.goto('/');
 expect(await page.evaluate(async()=>{
  const {contentFingerprint,POSITION_KEY,POSITION_MAX_AGE,readPosition,writePosition,clearPositions}=await import('/static/reading-position.js');
  const bytes=new TextEncoder().encode('same PDF bytes');
  const hash=await contentFingerprint(bytes);
  const raw=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(hash===raw||hash!==await contentFingerprint(bytes))return false;
  const value={page:1,zoom:'fit',x:0,y:0};writePosition(hash,value);
  clearPositions();writePosition(hash,value);
  if(localStorage.getItem(POSITION_KEY))return false;
  readPosition(hash,1);writePosition(hash,value);
  const entries=JSON.parse(localStorage.getItem(POSITION_KEY));entries[0][1].savedAt=Date.now()-POSITION_MAX_AGE-1;
  localStorage.setItem(POSITION_KEY,JSON.stringify(entries));
  return readPosition(hash,1)===null&&JSON.parse(localStorage.getItem(POSITION_KEY)).length===0;
 })).toBe(true);
});

test('clear button deletes records and identical bytes receive different IDs in another browser profile',async({page,browser})=>{
 await page.goto('/');
 const fingerprint=()=>page.evaluate(async()=>{
  const api=await import('/static/reading-position.js');
  const hash=await api.contentFingerprint(new TextEncoder().encode('test document'));
  api.writePosition(hash,{page:1,zoom:'fit',x:0,y:0});return hash;
 });
 const first=await fingerprint();await page.locator('#clear-reading-positions').click();
 expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBeNull();
 const context=await browser.newContext();try{
  const other=await context.newPage();await other.goto('/');
  const second=await other.evaluate(async()=>{const {contentFingerprint}=await import('/static/reading-position.js');return contentFingerprint(new TextEncoder().encode('test document'));});
  expect(second).toMatch(/^[a-f0-9]{64}$/);expect(second).not.toBe(first);
 }finally{await context.close();}
});

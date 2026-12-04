// Exercise the real app modal even while page.evaluate awaits a worker response.
export async function handleConsent(page, decide=()=>true) {
 await page.exposeFunction('__handleConsent',async()=>{
  const dialog=page.locator('#resource-consent');
  await dialog.waitFor({state:'visible'});
  const accepted=await decide(dialog);
  await dialog.locator(`[data-action="${accepted?'continue':'cancel'}"]`).click();
 });
 await page.addInitScript(()=>{
  new MutationObserver(records=>{
   if(records.some(r=>[...r.addedNodes].some(n=>n.id==='resource-consent')))window.__handleConsent();
  }).observe(document,{childList:true,subtree:true});
 });
}

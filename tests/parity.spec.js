import {gunzipSync} from 'node:zlib';
import {test,expect} from '@playwright/test';import fs from 'node:fs';
import {compare} from './compare.js';
import {serverComparable} from './parity-schema.js';
for(const name of ['probe','encrypted','five-distinct-boxes','pi','unicode-sequences','constitution-vertical'])test(name+' の構造・フォント・画像がサーバー版と一致',async({page})=>{
 const path='tests/reference/'+name;
 const baseline=JSON.parse(gunzipSync(fs.readFileSync(path+'.json.gz')));const bytes=fs.readFileSync(['probe','encrypted','pi','unicode-sequences'].includes(name)?path+'.pdf':'app/samples/'+name+'.pdf').toString('base64');
 await page.goto('/');const actual=await page.evaluate(async({bytes,name,fonts,images})=>{
  const {openFile,browserFetch}=await import('/browser/backend.js');
  const req=async url=>{const r=await browserFetch(url);const v=await r.json();if(!r.ok)throw Error(JSON.stringify(v));return v;};
  const d=await openFile(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name+'.pdf'));
  if(d.password_required){const r=await browserFetch(`/api/documents/${d.id}/unlock`,{method:'POST',body:JSON.stringify({password:'user-secret'})});if(!r.ok)throw Error('Unlock failed');}
  for(;;){const p=await req(`/api/documents/${d.id}/progress`);if(p.state==='failed')throw Error(JSON.stringify(p));if(p.state==='complete')break;await new Promise(r=>setTimeout(r,100));}
  const manifest=await req(`/api/documents/${d.id}/manifest`),outFonts=[],outImages=[];
  for(const f of fonts){const [n,g]=f.ref.split(' ');const r=await browserFetch(`/api/documents/${d.id}/objects/${n}/${g}/font-program`);outFonts.push({ref:f.ref,result:await r.json(),ok:r.ok});}
  for(const i of images){const [n,g]=i.ref.split(' ');outImages.push({ref:i.ref,result:await req(`/api/documents/${d.id}/objects/${n}/${g}/image-stats`)});}
  await browserFetch(`/api/documents/${d.id}`,{method:'DELETE'});return {manifest,fonts:outFonts,images:outImages};
 },{bytes,name,fonts:baseline.fonts,images:baseline.images});
 compare(baseline.manifest,serverComparable(actual.manifest));
 for(let i=0;i<baseline.fonts.length;i++){const b=baseline.fonts[i],a=actual.fonts[i];if(b.error){expect(a.ok).toBe(false);}else{expect(a.ok).toBe(true);if(a.result.initial_cid!==undefined&&b.result.initial_cid===undefined)delete a.result.initial_cid;compare(b.result,a.result,'font');}}
 compare(baseline.images,actual.images,'images');
});

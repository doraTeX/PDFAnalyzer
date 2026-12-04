// ビルドが版と固定資産一覧を埋め込む。利用者PDFを保存する経路はない。
const manifest=__MANIFEST__;
const CACHE='pdfanalyzer-'+manifest.version;
const known=new Map(manifest.files.map(f=>[f.url,f]));
const marker='/__offline-ready';
async function checked(response,entry,notify=true){if(!response.ok)throw Error('取得失敗: '+entry.url);const b=await response.clone().arrayBuffer();const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('');if(h!==entry.sha256){if(notify)for(const client of await self.clients.matchAll())client.postMessage({type:'asset-version-mismatch'});throw Error('資産の版が一致しません: '+entry.url);}return response;}
async function prepare(cache,onProgress=()=>{}){
 await cache.delete(marker);
 let completed=0;
 for(const file of manifest.files){
  let saved=await cache.match(file.url);
  if(saved)try{await checked(saved,file,false);}catch{saved=null;}
  if(!saved){
   const response=await checked(await fetch(file.url,{cache:'no-store'}),file,false);
   await cache.put(file.url,response);
  }
  onProgress({completed:++completed,total:manifest.files.length});
 }
 await cache.put(marker,Response.json({version:manifest.version}));
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 // A waiting worker may activate naturally when the last tab closes.
 // Install the full replacement before that can happen if a saved version exists.
 for(const key of await caches.keys()){
  if(key!==CACHE&&key.startsWith('pdfanalyzer-')&&await (await caches.open(key)).match(marker)){
   await prepare(cache);
   return;
  }
 }
 for(const path of ['/index.html','/assets.json']){
  if(known.has(path))await cache.put(path,await checked(await fetch(path,{cache:'no-store'}),known.get(path),false));
 }
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('pdfanalyzer-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{const u=new URL(event.request.url);if(u.origin!==location.origin)return;const path=u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname;
 if(!known.has(path))return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE);const saved=await cache.match(path);if(saved){try{return await checked(saved,known.get(path),false);}catch{await cache.delete(path);await cache.delete(marker);}}const response=await checked(await fetch(event.request),known.get(path));await cache.put(path,response.clone());return response;})());
});
let preparing;
self.addEventListener('message',event=>{const port=event.ports[0];if(event.data==='activate'){event.waitUntil((async()=>{const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});if(clients.length>1){port?.postMessage({done:true,code:'other-tabs',error:'他のPDF Analyzerタブを閉じてから更新してください。 / Close other PDF Analyzer tabs before updating.'});return;}await self.skipWaiting();port?.postMessage({done:true});})().catch(error=>port?.postMessage({done:true,error:error.message})));return;}
 if(!port)return;
 event.waitUntil((async()=>{try{
 const cache=await caches.open(CACHE);
 if(event.data==='status'){let complete=!!await cache.match(marker);if(complete)for(const f of manifest.files){const r=await cache.match(f.url);if(!r){complete=false;break;}try{await checked(r,f,false);}catch{complete=false;break;}}port.postMessage({done:true,complete,version:manifest.version});return;}
 if(event.data==='clear'){for(const key of await caches.keys())if(key.startsWith('pdfanalyzer-'))await caches.delete(key);port.postMessage({done:true,complete:false});return;}
 if(event.data!=='prepare')throw Error('Unknown operation');
 if(preparing)throw Error('準備は既に実行中です');
 preparing=true;
 try{
  await prepare(cache,progress=>port.postMessage(progress));
  port.postMessage({done:true,complete:true,version:manifest.version});
 }finally{preparing=false;}
 }catch(e){port.postMessage({done:true,error:e.message});}})());
});

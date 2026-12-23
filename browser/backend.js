import {askResourceConsent} from './resource-consent.js';
import {contentFingerprint} from '/static/reading-position.js';
// HTTPに似た境界を提供するが、/apiへのネットワーク通信は一切行わない。
const documents=new Map();let next=1;let activeJob=null;const jobs=new Map();
function begin(d){jobs.set(d,(jobs.get(d)||0)+1);activeJob=d;}
function end(d){const n=(jobs.get(d)||1)-1;if(n>0)jobs.set(d,n);else jobs.delete(d);activeJob=[...jobs.keys()].at(-1)||null;}
const text=new TextDecoder();
let versionMismatch=false;
navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='asset-version-mismatch')versionMismatch=true;});
function diagnostic(value){if(versionMismatch)value={code:'browserVersionMismatch'};const info=typeof value==='object'&&value?.code?value:{code:'browserAnalysisFailed'};return Object.assign(Error(info.code),{uiKey:info.code,values:info.values||{}});}
export function openingDocumentId(){return [...documents.values()].find(d=>d.opening)?.id;}
export function hasOpenDocuments(){return documents.size>0;}

async function confirmHeavy(doc, values={}){
 if(doc.closed)return false;
 if(doc.allowHeavy)return true;
 if(!doc.consentPending)doc.consentPending=askResourceConsent(values,doc.abortController.signal).then(accepted=>{
  if(accepted&&!doc.closed)doc.allowHeavy=true;
  return accepted&&!doc.closed;
 }).finally(()=>{doc.consentPending=null;});
 return doc.consentPending;
}

class RPC {
 constructor(path,type,doc){this.worker=new Worker(path,{type});this.pending=new Map();this.dead=false;this.doc=doc;
  this.worker.onmessage=({data:m})=>{if(m.progress){doc.progress=m.progress;return;}if(m.ready){doc.initializationMs=m.ms;return;}const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);m.error?p.reject(diagnostic(m.error)):p.resolve(m);};
  this.worker.onerror=()=>{doc.py.close(diagnostic({code:'browserAnalysisFailed'}));doc.q.close();jobs.delete(doc);end(doc);doc.progress={state:'failed',error:{code:'browserAnalysisFailed'}};};
 }
 async call(message,transfer=[]){
  if(this.dead)throw diagnostic({code:'cancelled'});
  const payload={...message,allowHeavy:!!this.doc.allowHeavy};
  if(message.request)payload.request={...message.request,allowHeavy:!!this.doc.allowHeavy};
  try{return await new Promise((resolve,reject)=>{const id=next++;this.pending.set(id,{resolve,reject});this.worker.postMessage({id,...payload},transfer);});}
  catch(e){if(e.uiKey!=='heavyOperation')throw e;if(payload.allowHeavy)throw diagnostic({code:'browserResourceLimit'});if(!await confirmHeavy(this.doc,e.values))throw diagnostic({code:'cancelled'});return this.call(message);}
 }
 close(error=diagnostic({code:'cancelled'})){this.dead=true;this.worker.terminate();for(const p of this.pending.values())p.reject(error);this.pending.clear();}
}
function dispose(d,{notify=true}={}){d.closed=true;d.abortController.abort();d.streamCache?.clear();d.py.close();d.q.close();const wasOpen=documents.delete(d.id);jobs.delete(d);end(d);
 if(notify&&wasOpen&&!hasOpenDocuments())document.dispatchEvent(new Event('browser-documents-empty'));
}
export function isProcessing(id){return id?jobs.has(documents.get(id)):!!activeJob;}
export function cancelAnalysis(id=openingDocumentId()){const d=documents.get(id);if(!d||!jobs.has(d))return false;dispose(d);window.dispatchEvent(new CustomEvent('browser-document-cancelled',{detail:{id}}));return true;}
async function qrun(d,args){
 const r=await d.q.call({args:['--password-file=/password','/input.pdf',...args],password:d.password});
 const values={diagnostic:r.stderr.slice(0,2000)};
 // qpdf can report success after excluding deeply nested objects from its JSON.
 if(/^WARNING:.*limits error\(parser-max-nesting\):/m.test(r.stderr))throw diagnostic({code:'nestingLimit',values});
 if(![0,3].includes(r.status))throw diagnostic({code:'invalidPdf',values});
 return r;
}
function security(raw,empty,password){const current=raw.encrypt,base=empty?.encrypt;const safe={};for(const k of ['encrypted','ownerpasswordmatched','userpasswordmatched','capabilities'])safe[k]=current[k];safe.parameters=Object.fromEntries(Object.entries(current.parameters).filter(([k])=>k!=='key'));return {...safe,open_password_required:current.encrypted&&!base,user_password:!current.encrypted||base?.userpasswordmatched?'absent':'present',owner_password:!current.encrypted||base?.ownerpasswordmatched?'absent':password&&current.ownerpasswordmatched?'present':'unknown',authenticated_as:!current.encrypted?'none':current.ownerpasswordmatched?'owner':'user'};}
async function authenticate(d,password=''){
 if(/[\r\n]/.test(password))throw Error('passwordLineBreak');d.password=password;
 const r=await d.q.call({args:['--password-file=/password','/input.pdf','--json=2','--json-key=encrypt'],password});
 if(![0,3].includes(r.status)){if((r.stderr+text.decode(r.stdout)).toLowerCase().includes('invalid password'))return false;throw diagnostic({code:'invalidPdf',values:{diagnostic:r.stderr.slice(0,2000)}});}
 const value=JSON.parse(text.decode(r.stdout));if(!password)d.emptySecurity=value;d.security=security(value,d.emptySecurity,password);return true;
}
function start(d){begin(d);d.progress={state:'running',stage:'structure'};d.analysis=(async()=>{try{
 const q=await qrun(d,['--json=2','--json-key=qpdf','--json-stream-data=none']);
 await d.py.call({request:{action:'analyze',password:d.password,structure:text.decode(q.stdout),warning:q.stderr}});
 if(!d.closed)d.progress={state:'complete'};
 }catch(e){d.progress={state:'failed',error:{code:e.uiKey||'browserAnalysisFailed',values:e.values||{}}};}finally{end(d);}})();}
export async function openFile(file){
 if(versionMismatch)throw diagnostic({code:'browserVersionMismatch'});
 const id=crypto.randomUUID().replaceAll('-','');const d={id,abortController:new AbortController(),opening:true,filename:file.name,password:'',progress:{state:'running',stage:'structure'}};
 d.py=new RPC('/browser/python-worker.js','module',d);d.q=new RPC('/browser/qpdf-worker.js','classic',d);documents.set(id,d);begin(d);
 try{if(file.size>128*1024*1024&&!await confirmHeavy(d,{kind:"input",amount:file.size}))throw diagnostic({code:"cancelled"});const buffer=await file.arrayBuffer();const copy=buffer.slice(0);
 const fingerprint=await contentFingerprint(buffer);
 await Promise.all([d.q.call({file:buffer,args:['--version']},[buffer]),d.py.call({file:copy,request:{action:'initialize'}},[copy])]);
 if(d.closed)throw diagnostic({code:'cancelled'});
 if(!await authenticate(d)){d.progress={state:'locked',filename:file.name};return {id,filename:file.name,fingerprint,password_required:true};}
 start(d);return {id,filename:file.name,fingerprint};
 }catch(e){dispose(d);throw e;}finally{d.opening=false;end(d);}
}
export async function pdfBytes(id,variant){const d=documents.get(id);const r=await d.py.call({request:{action:'pdf',variant}});return r.bytes;}
async function route(url,options){
 const u=new URL(url,location.href),parts=u.pathname.split('/');
 if(u.pathname==='/api/limits')return {upload_mib:0,pages:0};
 if(u.pathname==='/api/demo'){const name={boxes:'five-distinct-boxes.pdf',pi:'pi.pdf',constitution:'constitution-vertical.pdf',sequences:'unicode-sequences.pdf',intro:'inside-a-pdf.pdf',cjk:'cjk-multilingual.pdf',underscore:'underscore.pdf',tcolorbox:'1pt_line_tcolorbox.pdf',gauche:'gauche-the-cellist.pdf'}[u.searchParams.get('sample')||'intro'];if(!name)throw Error('Unknown sample');const r=await fetch('/samples/'+name);if(!r.ok)throw Error('Sample unavailable');return openFile(new File([await r.blob()],name));}
 const d=documents.get(parts[3]);if(!d)throw diagnostic({code:'noDocument'});
 if(options.method==='DELETE'||parts[4]==='close'){dispose(d);return {};}
 if(parts[4]==='keepalive')return {expires_in:0,keepalive_ms:30000};
 if(parts[4]==='progress')return d.progress;
 if(parts[4]==='document-info'){begin(d);try{return (await d.py.call({request:{action:'document-info'}})).result;}finally{end(d);}}
 if(parts[4]==='security')return d.security;
 if(parts[4]==='unlock'){if(!await authenticate(d,JSON.parse(options.body).password))return new Response(JSON.stringify({detail:{code:'incorrectPassword'}}),{status:422});start(d);return {id:d.id,filename:d.filename};}
 if(parts[4]==='manifest')return (await d.py.call({request:{action:'manifest',part:u.searchParams.get('part'),page:u.searchParams.get('page')}})).result;
 if(parts[4]==='objects'){
  const num=Number(parts[5]),gen=Number(parts[6]),action=parts[7],s=u.searchParams;
  if(!Number.isInteger(num)||!Number.isInteger(gen))throw Error('Invalid reference');
  begin(d);
  try{
   if(action==='stream'||action==='download'){
    const decoded=s.get('decoded')!=='false';const key=`${num}/${gen}/${decoded}`;d.streamCache ||= new Map();
    let bytes=d.streamCache.get(key);
    if(!bytes){bytes=(await qrun(d,[`--show-object=${num},${gen}`,decoded?'--filtered-stream-data':'--raw-stream-data',...(decoded?['--decode-level=all']:[])])).stdout;
      if(bytes.length<=16*1024*1024){while(d.streamCache.size&&[...d.streamCache.values()].reduce((n,b)=>n+b.length,0)+bytes.length>16*1024*1024)d.streamCache.delete(d.streamCache.keys().next().value);d.streamCache.set(key,bytes);}}
    const r={stdout:bytes.slice()};
    if(action==='download')return new Response(r.stdout,{headers:{'Content-Type':'application/octet-stream'}});
    return (await d.py.call({stream:r.stdout,request:{action:'stream',decoded,offset:Number(s.get('offset')||0),length:Number(s.get('length')||4096)}},[r.stdout.buffer])).result;
   }
   if(action==='image-stats')return (await d.py.call({request:{action:'image',num,gen}})).result;
   if(action==='font-program')return (await d.py.call({request:{action:'font',num,gen,glyph:s.get('glyph'),font_index:Number(s.get('font_index')||0),glyph_usage:s.has('glyph_usage'),cid:s.has('cid')?Number(s.get('cid')):null,node:s.has('node_stream')?{stream:Number(s.get('node_stream')),generation:Number(s.get('node_generation')||0),index:Number(s.get('node_index'))}:null}})).result;
  }finally{end(d);}
 }
 throw Error('Unknown browser operation: '+u.pathname);
}
export async function browserFetch(url,options={}){if(!String(url).startsWith('/api/'))throw Error('Only local analysis routes allowed');try{const result=await route(url,options);return result instanceof Response?result:Response.json(result);}catch(e){return Response.json({detail:{code:e.uiKey||'browserAnalysisFailed',values:e.values||{}}},{status:422});}}
window.addEventListener('pagehide',()=>{for(const d of documents.values())dispose(d,{notify:false});});
document.addEventListener('click',async e=>{const a=e.target.closest('a');if(!a||!a.getAttribute('href')?.startsWith('/api/'))return;e.preventDefault();const r=await browserFetch(a.getAttribute('href'));if(!r.ok)return;const url=URL.createObjectURL(await r.blob()),link=document.createElement('a');link.href=url;link.download='stream.bin';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
// 文書内容にかかわらず同じセットを取得。PDF.jsからはメモリ上の資産だけを参照。
let binaries;
export async function prepareBinaries(){binaries ||= fetch('/pdf-data.json').then(r=>{if(!r.ok)throw Error('PDF assets unavailable');return r.json();});await binaries;}
export class BinaryDataFactory {async fetch({kind,filename}){const data=await binaries;const value=data[kind+'/'+filename];if(value===undefined)throw Error('Unknown bundled PDF asset');return Uint8Array.from(atob(value),c=>c.charCodeAt(0));}}

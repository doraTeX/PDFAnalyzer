import {hasOpenDocuments} from './backend.js';
// オフライン保存はプログラムと同梱サンプルのみ。実行中の文書を更新で閉じない。
const box=document.createElement('div');box.className='offline-tools';
const button=document.createElement('button'),clear=document.createElement('button'),label=document.createElement('span');button.disabled=true;clear.disabled=true;box.append(button,clear,label);document.getElementById('welcome-actions').prepend(box);
const tr=(ja,en)=>document.documentElement.lang==='en'?en:ja;
// 再読み込みをまたぐ通知には固定値だけを保存し、PDFの情報は保存しない。
const updateNoticeKey='pdfanalyzer-update-notice';
let showUpdateNotice=false;
try{showUpdateNotice=sessionStorage.getItem(updateNoticeKey)==='1';sessionStorage.removeItem(updateNoticeKey);}catch{}
let state='unknown';
let savingOffline=false;
const labels=()=>{button.textContent=tr('オフライン利用の準備','Prepare for offline use');clear.textContent=tr('保存したプログラムを削除','Remove cached program');if(state==='complete')label.textContent=tr('オフライン準備完了','Ready for offline use');if(state==='incomplete')label.textContent=tr('オフライン利用は未準備','Offline use is not prepared');};labels();document.getElementById('language').addEventListener('change',labels);
const timeoutError=()=>Object.assign(Error('Service Worker did not respond'),{code:'worker-timeout'});
const rpc=(worker,message,onProgress,timeoutMs=45000)=>new Promise((resolve,reject)=>{
 const channel=new MessageChannel();
 let timer;
 const finish=(error,result)=>{
  clearTimeout(timer);
  channel.port1.close();
  if(error)reject(error);
  else resolve(result);
 };
 const resetTimeout=()=>{
  clearTimeout(timer);
  timer=setTimeout(()=>finish(timeoutError()),timeoutMs);
 };
 channel.port1.onmessage=({data})=>{
  if(data.done)finish(data.error?Object.assign(Error(data.error),{code:data.code}):null,data);
  else{resetTimeout();onProgress?.(data);}
 };
 resetTimeout();
 try{worker.postMessage(message,[channel.port2]);}catch(error){finish(error);}
});

function activateWorker(waiting){
 const serviceWorker=navigator.serviceWorker;
 return new Promise((resolve,reject)=>{
  const finish=error=>{
   clearTimeout(timer);
   serviceWorker.removeEventListener('controllerchange',onChange);
   if(error)reject(error);
   else resolve();
  };
  const onChange=()=>{if(serviceWorker.controller===waiting)finish();};
  const timer=setTimeout(()=>finish(timeoutError()),12000);
  serviceWorker.addEventListener('controllerchange',onChange);
  rpc(waiting,'activate',undefined,6000).catch(finish);
  onChange();
 });
}
if('serviceWorker' in navigator){
 try{const registration=await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'});await navigator.serviceWorker.ready;
 const worker=()=>navigator.serviceWorker.controller||registration.active;
 let retryAutoUpdate=()=>{};
 const progress=p=>{state='busy';label.textContent=tr('保存中','Saving')+` ${p.completed} / ${p.total}`;};
 button.onclick=async()=>{savingOffline=true;button.disabled=true;clear.disabled=true;try{await rpc(worker(),'prepare',progress);await navigator.storage?.persist?.().catch(()=>false);state='complete';labels();}catch(e){state='error';label.textContent=tr('準備できませんでした: ','Could not prepare: ')+e.message;}finally{savingOffline=false;button.disabled=false;clear.disabled=false;retryAutoUpdate();}};
 clear.onclick=async()=>{await rpc(worker(),'clear');state='incomplete';labels();};
 button.disabled=false;clear.disabled=false;
 const initial=await rpc(worker(),'status');if(state==='unknown'){state=initial.complete?'complete':'incomplete';labels();}
 const updateArea=document.createElement('div');updateArea.className='browser-update';updateArea.hidden=true;document.querySelector('header').after(updateArea);
 const notice=document.createElement('span');notice.dataset.updateNotice='true';
 const noticeText=()=>{notice.textContent=tr('新しい版に更新しました。もう一度PDFを開いてください。','Updated to the new version. Please open your PDF again.');};
 if(showUpdateNotice){noticeText();updateArea.append(notice);updateArea.hidden=false;document.getElementById('language').addEventListener('change',noticeText);}
 const dismissNotice=()=>{notice.remove();showUpdateNotice=false;document.getElementById('language').removeEventListener('change',noticeText);if(!updateArea.childElementCount)updateArea.hidden=true;};
 document.addEventListener('pdf-render-complete',dismissNotice);
 let versionMismatch=false;
 const canAutoUpdate=()=>navigator.onLine&&!savingOffline&&!hasOpenDocuments()&&!document.body.classList.contains('busy');
 new MutationObserver(()=>retryAutoUpdate()).observe(document.body,{attributes:true,attributeFilter:['class']});
 document.addEventListener('browser-documents-empty',()=>retryAutoUpdate());

 let offeredWorker;
 let removeOffer=()=>{};
 const hideOffer=()=>{
  removeOffer();
  offeredWorker=undefined;
  retryAutoUpdate=()=>{};
  if(!updateArea.childElementCount)updateArea.hidden=true;
 };
 const offer=()=>{
  const waiting=registration.waiting;
  if(!waiting||waiting===offeredWorker)return;
  removeOffer();
  offeredWorker=waiting;
  const announcement=document.createElement('span');
  announcement.dataset.updateAvailable='true';
  announcement.setAttribute('role','status');
  const update=document.createElement('button');
  update.dataset.update='true';
  const language=document.getElementById('language');
  let prepared=false;
  let retryTimer;
  let status='available';
  let updateProgress;

  const updateText=()=>{
   const messages={
    available:['新しいバージョンがあります。','A new version is available.'],
    preparing:['新版を準備中…','Preparing the new version…'],
    activating:['新版へ切り替え中…','Switching to the new version…'],
    saving:['オフライン用の保存が終わると更新できます。','The update can start when offline setup finishes.'],
    blocked:['別のブラウザタブで開いている PDF Analyzer を閉じると更新できます。','Close the other browser tabs running PDF Analyzer to update.'],
    timeout:['更新の応答がありません。もう一度お試しください。','The update did not respond. Please try again.'],
    failed:['新版を準備できませんでした。','Could not prepare the new version.'],
   };
   announcement.textContent=tr(...messages[status])+(status==='preparing'&&updateProgress?` ${updateProgress.completed} / ${updateProgress.total}`:'');
   update.textContent=hasOpenDocuments()
    ?tr('新版へ更新（開いているPDFは閉じます）','Update (closes open PDFs)')
    :tr('新版へ更新','Update now');
  };
  const performUpdate=async(auto)=>{
   if(update.disabled)return;
   if(registration.waiting!==waiting){
    if(registration.waiting)offer();
    else{hideOffer();void checkUpdate(true);}
    return;
   }
   if(savingOffline){status='saving';updateText();return;}
   clearTimeout(retryTimer);
   update.disabled=true;
   let switching=false;
   try{
    if(!prepared){
     status='preparing';
     updateProgress=undefined;
     updateText();
     const saved=await rpc(waiting,'status');
     if(!saved.complete)await rpc(waiting,'prepare',progress=>{
      updateProgress=progress;
      updateText();
     });
     prepared=true;
    }
    status='available';
    if(registration.waiting!==waiting){
     if(registration.waiting)offer();
     else hideOffer();
     return;
    }
    if(auto&&!canAutoUpdate())return;

    status='activating';
    updateText();
    document.body.inert=true;
    await activateWorker(waiting);
    switching=true;
    if(versionMismatch){try{sessionStorage.setItem(updateNoticeKey,'1');}catch{}}
    location.reload();
   }catch(error){
    if(error.code==='other-tabs'){
     status='blocked';
     retryTimer=setTimeout(()=>retryAutoUpdate(),3000);
    }else{
     status=error.code==='worker-timeout'?'timeout':'failed';
    }
   }finally{
    if(!switching){
     document.body.inert=false;
     if(offeredWorker===waiting){
      update.disabled=false;
      updateText();
     }
    }
   }
  };
  retryAutoUpdate=(retryFailed=false)=>{
   if(status==='saving'&&!savingOffline)status='available';
   updateText();
   if(canAutoUpdate()&&(!['failed','timeout'].includes(status)||retryFailed))void performUpdate(true);
  };
  language.addEventListener('change',updateText);
  removeOffer=()=>{
   clearTimeout(retryTimer);
   language.removeEventListener('change',updateText);
   announcement.remove();
   update.remove();
  };
  update.onclick=()=>performUpdate(false);
  updateArea.append(announcement,update);
  updateArea.hidden=false;
  retryAutoUpdate();
 };
 const watchInstalling=()=>registration.installing?.addEventListener('statechange',offer);
 registration.addEventListener('updatefound',watchInstalling);watchInstalling();offer();
 // Fixed same-origin program URL only: no document identifiers in update checks.
 let checking=false,lastCheck=0;
 const checkUpdate=async(force=false)=>{if(checking||!navigator.onLine||(!force&&Date.now()-lastCheck<60000))return;checking=true;lastCheck=Date.now();try{await registration.update();offer();}catch{/* Offline or unreachable: keep the saved program usable. */}finally{checking=false;}};
 void checkUpdate(true);
 window.addEventListener('online',()=>{
  retryAutoUpdate(true);
  void checkUpdate(true);
 });
 navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data?.type!=='asset-version-mismatch')return;
  versionMismatch=true;
  void checkUpdate(true);
 });
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){retryAutoUpdate(true);void checkUpdate();}});
 }catch(e){state='error';label.textContent=tr('オフライン準備を利用できません: ','Offline preparation unavailable: ')+e.message;}
}else{button.disabled=true;clear.disabled=true;label.textContent=tr('この環境ではオフライン保存を利用できません','Offline storage is unavailable in this environment');}

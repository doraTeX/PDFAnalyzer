import {t} from './i18n.js';
export function installFontLayout(main,preview,inspector){
  const key='pdfstructure.fontColumns';let saved={};try{saved=JSON.parse(localStorage.getItem(key)) || {};}catch{}
  function set(side,value){saved[side]=Math.max(15,Math.min(40,value));main.style.setProperty(side==='left'?'--font-list-width':'--font-inspector-width',saved[side]+'%');}
  for(const side of ['left','right']){
    if(Number.isFinite(saved[side]))set(side,saved[side]);
    const initial=side==='left'?25:30;
    const handle=document.createElement('div');handle.className='font-splitter vertical '+side;
    handle.tabIndex=0;handle.setAttribute('role','separator');handle.setAttribute('aria-orientation','vertical');handle.setAttribute('aria-label',t(side==='left'?'fontSplitColumns':'fontSplitInspector'));
    handle.setAttribute('aria-valuemin','15');handle.setAttribute('aria-valuemax','40');handle.setAttribute('aria-valuenow',String(saved[side] || initial));
    main.insertBefore(handle,side==='left'?preview:inspector);
    const update=value=>{set(side,value);handle.setAttribute('aria-valuenow',String(Math.round(saved[side])));};
    const persist=()=>{try{localStorage.setItem(key,JSON.stringify(saved));}catch{}};
    let pointer=null;
    handle.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();handle.focus();pointer=e.pointerId;handle.setPointerCapture(pointer);};
    handle.onpointermove=e=>{if(e.pointerId!==pointer)return;const box=main.getBoundingClientRect();update(100*(side==='left'?e.clientX-box.left:box.right-e.clientX)/box.width);};
    handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=()=>{pointer=null;persist();};
    handle.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();update((saved[side] || initial)+(e.key==='ArrowRight'?2:-2)*(side==='left'?1:-1));persist();};
  }
}

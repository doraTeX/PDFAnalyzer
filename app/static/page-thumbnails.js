import {t} from './i18n.js';
import {boxViewport} from './page-boxes.js';

const storageKey='pdfanalyzer.thumbnailPane.v1';
const minimum=80, collapsed=32;
// PDFやページ番号を保存せず、ペインの開閉と高さだけを保存する。
export class PageThumbnails {
  constructor({parent,onSelect,onDirectionChange=()=>{}}) {
    this.parent=parent;this.onSelect=onSelect;this.onDirectionChange=onDirectionChange;this.items=[];this.visible=new Set();this.generation=0;
    let saved;try{saved=JSON.parse(localStorage.getItem(storageKey));}catch{}
    this.open=typeof saved?.open==='boolean'?saved.open:true;
    this.height=Number.isFinite(saved?.height)?Math.max(minimum,Math.min(600,saved.height)):180;
    this.root=document.createElement('section');this.root.id='page-thumbnails';
    this.handle=document.createElement('div');this.handle.className='thumbnail-splitter';this.handle.tabIndex=0;
    this.handle.setAttribute('role','separator');this.handle.setAttribute('aria-orientation','horizontal');this.handle.setAttribute('aria-controls','thumbnail-list');
    const toolbar=document.createElement('div');toolbar.className='thumbnail-toolbar';
    this.toggle=document.createElement('button');this.toggle.type='button';this.toggle.setAttribute('aria-controls','thumbnail-list');
    this.toggle.onclick=()=>this.setOpen(!this.open);toolbar.append(this.toggle);
    this.list=document.createElement('div');this.list.id='thumbnail-list';
    this.root.append(this.handle,toolbar,this.list);parent.append(this.root);
    this.observer=new IntersectionObserver(entries=>{
      for(const e of entries){const item=this.items[Number(e.target.dataset.page)-1];if(!item)continue;
        if(e.isIntersecting)this.visible.add(item);else{this.visible.delete(item);this.release(item);}}
      this.schedule();
    },{root:this.list,rootMargin:'0px 180px',threshold:0});
    this.resizeObserver=new ResizeObserver(()=>this.layout());this.resizeObserver.observe(parent);this.resizeObserver.observe(this.list);
    document.getElementById('language').addEventListener('change',()=>queueMicrotask(()=>this.translate()));
    document.getElementById('crop-only').addEventListener('change',()=>this.refresh());
    this.list.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      const button=e.target.closest('[data-page]');if(!button)return;e.preventDefault();e.stopPropagation();
      const n=Number(button.dataset.page)-1;
      const index=e.key==='Home'?0:e.key==='End'?this.items.length-1:Math.max(0,Math.min(this.items.length-1,n+(e.key==='ArrowRight'?1:-1)*(this.list.dir==='rtl'?-1:1)));
      this.items[index]?.button.focus();
      if(index!==n&&['ArrowLeft','ArrowRight'].includes(e.key))this.onSelect(index+1);
    });
    this.handle.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;e.preventDefault();this.handle.focus();
      this.drag={id:e.pointerId,y:e.clientY,height:this.root.clientHeight,previous:this.height};
      this.handle.setPointerCapture(e.pointerId);this.root.classList.add('resizing');
    });
    this.handle.addEventListener('pointermove',e=>{
      if(!this.drag||this.drag.id!==e.pointerId)return;
      const requested=this.drag.height+this.drag.y-e.clientY;
      this.open=requested>=56;
      this.height=this.open?Math.max(minimum,Math.min(this.maximum(),requested)):this.drag.previous;
      this.layout();
    });
    const finish=()=>{if(!this.drag)return;this.drag=null;this.root.classList.remove('resizing');this.persist();this.schedule();};
    for(const event of ['pointerup','pointercancel','lostpointercapture'])this.handle.addEventListener(event,finish);
    this.handle.addEventListener('keydown',e=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();
      if(e.key==='Home'){this.setOpen(false);return;}
      const height=e.key==='End'?this.maximum():(this.open?this.height:minimum)+(e.key==='ArrowUp'?1:-1)*(e.shiftKey?48:16);
      if(height<56)this.setOpen(false);else{this.height=Math.max(minimum,Math.min(this.maximum(),height));this.setOpen(true);}
    });
    this.layout();this.translate();
  }
  maximum(){return Math.max(minimum,Math.min(600,this.parent.clientHeight*.6));}
  persist(){try{localStorage.setItem(storageKey,JSON.stringify({open:this.open,height:this.height}));}catch{}}
  setOpen(open){this.open=open;this.layout();this.persist();if(open)this.revealCurrent();}
  layout(){
    const height=this.open?Math.min(this.height,this.maximum()):collapsed;
    this.root.style.height=height+'px';this.list.hidden=!this.open;
    this.toggle.setAttribute('aria-expanded',String(this.open));
    this.handle.setAttribute('aria-valuemin',collapsed);this.handle.setAttribute('aria-valuemax',Math.round(this.maximum()));this.handle.setAttribute('aria-valuenow',Math.round(height));
    // ヘッダー・番号・スクロールバーの分を除き、画像の高さを領域へ合わせる。
    this.imageHeight=Math.max(24,this.list.clientHeight-40);
    this.list.style.setProperty('--thumbnail-height',this.imageHeight+'px');
    for(const item of this.items)item.frame.style.width=Math.max(12,this.imageHeight*item.ratio)+'px';
    if(!this.open){this.task?.cancel();for(const item of this.items)this.release(item);}
    this.translate();this.schedule();
  }
  translate(){
    this.root.setAttribute('aria-label',t('pageThumbnails'));
    this.toggle.textContent=(this.open?'▾ ':'▴ ')+t('pageThumbnails');
    this.toggle.title=t(this.open?'hideThumbnails':'showThumbnails');
    this.handle.setAttribute('aria-label',t('resizeThumbnails'));
    for(const item of this.items)item.button.setAttribute('aria-label',t('thumbnailPage',{page:item.number}));
  }
  setDocument(pdf,pages=[]){
    if(this.pdf===pdf)return;
    this.generation++;this.task?.cancel();clearTimeout(this.timer);this.observer.disconnect();
    for(const item of this.items)this.release(item);
    this.visible.clear();this.items=[];this.list.replaceChildren();this.pdf=pdf;this.current=null;this.list.dir='ltr';this.list.scrollLeft=0;this.onDirectionChange('ltr');
    if(!pdf)return;
    this.items=pages.map((info,index)=>{
      const rect=info.boxes?.MediaBox?.rect||[0,0,595,842];let ratio=(rect[2]-rect[0])/(rect[3]-rect[1]);
      const rotation=info.effective?.['/Rotate']?.value||0;if(Math.abs(rotation)%180===90)ratio=1/ratio;
      const button=document.createElement('button');button.type='button';button.className='page-thumbnail';button.dataset.page=index+1;
      const frame=document.createElement('span');frame.className='thumbnail-image';frame.setAttribute('aria-hidden','true');
      const label=document.createElement('span');label.className='thumbnail-number';label.textContent=index+1;
      button.append(frame,label);button.onclick=()=>this.onSelect(index+1);this.list.append(button);
      const item={button,frame,number:index+1,info,ratio:Number.isFinite(ratio)&&ratio>0?Math.min(20,ratio):1};this.observer.observe(button);return item;
    });
    this.layout();
    // 原本の閲覧方向を使う。遅れて届いた別文書の設定は適用しない。
    const items=this.items;
    void pdf.getViewerPreferences().then(preferences=>{
      if(this.pdf!==pdf||this.items!==items)return;
      this.list.dir=preferences?.get('Direction')==='R2L'?'rtl':'ltr';
      this.onDirectionChange(this.list.dir);
      this.list.scrollLeft=0;this.revealCurrent();
    }).catch(()=>{});
  }
  setCurrent(page){
    if(this.current===page)return;this.current=page;
    for(const item of this.items){if(item.number===page)item.button.setAttribute('aria-current','page');else item.button.removeAttribute('aria-current');}
    this.revealCurrent();
  }
  revealCurrent(){if(this.open)this.items[this.current-1]?.button.scrollIntoView({block:'nearest',inline:'nearest'});}
  release(item){if(item.canvas){item.canvas.width=item.canvas.height=0;item.canvas.remove();item.canvas=null;}item.signature=null;}
  refresh(){for(const item of this.items)item.signature=null;this.generation++;this.task?.cancel();this.schedule();}
  schedule(){clearTimeout(this.timer);if(this.open&&this.pdf)this.timer=setTimeout(()=>this.paint(),120);}
  async paint(){
    if(this.painting||!this.open||!this.pdf)return;this.painting=true;
    try{
      const generation=this.generation,pdf=this.pdf;
      while(this.open&&generation===this.generation){
        const height=this.imageHeight,dpr=Math.min(2,window.devicePixelRatio||1),signature=`${height}:${dpr}:${document.getElementById('crop-only').checked}`;
        const pending=[...this.visible].filter(item=>item.signature!==signature);
        const item=pending.find(item=>item.number===this.current)||pending[0];if(!item)break;
        item.signature=signature;let canvas;
        try{
          const page=await pdf.getPage(item.number);if(generation!==this.generation||!this.open)break;
          const base=boxViewport(page,item.info,1),ratio=base.width/base.height;
          item.ratio=Math.min(20,ratio);item.frame.style.width=Math.max(12,height*item.ratio)+'px';
          // 非常に横長なページもcanvasの割当量を制限する。
          const scale=Math.min(height*dpr/base.height,2048/base.width,Math.sqrt(1024*1024/(base.width*base.height)));
          const viewport=boxViewport(page,item.info,scale);canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
          this.task=page.render({canvas,viewport,annotationMode:0});await this.task.promise;
          if(generation===this.generation&&this.open&&this.visible.has(item)){
            this.release(item);item.canvas=canvas;item.signature=signature;item.frame.replaceChildren(canvas);canvas=null;
          }
        }catch(error){if(generation===this.generation&&error.name!=='RenderingCancelledException'){item.frame.textContent='—';item.button.title=t('thumbnailUnavailable');}}
        finally{if(canvas)canvas.width=canvas.height=0;this.task=null;}
      }
    }finally{
      this.painting=false;
      const signature=`${this.imageHeight}:${Math.min(2,window.devicePixelRatio||1)}:${document.getElementById('crop-only').checked}`;
      if(this.open&&this.pdf&&[...this.visible].some(item=>item.signature!==signature))this.schedule();
    }
  }
}

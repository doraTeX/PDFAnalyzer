// Geometry belongs to the transient panel; PDF selection remains in the caller.
export class FloatingPanel {
  constructor(panel, heading, content) {
    this.panel=panel;this.manualSize=false;this.drag=null;
    const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
    const start=(event,edge)=>{
      if(event.button!==0 || (!edge && event.target.closest('button')))return;
      event.preventDefault();
      const r=panel.getBoundingClientRect();
      this.drag={x:event.clientX,y:event.clientY,left:r.left,top:r.top,right:r.right,bottom:r.bottom,edge};
      if(edge)this.manualSize=true;
      event.currentTarget.setPointerCapture(event.pointerId);
    };
    const move=event=>{
      if(!this.drag)return;
      const d=this.drag,dx=event.clientX-d.x,dy=event.clientY-d.y;
      let l=d.left,t=d.top,r=d.right,b=d.bottom;
      if(!d.edge){
        l=clamp(l+dx,8,innerWidth-8-(r-l));t=clamp(t+dy,8,innerHeight-8-(b-t));
        panel.style.left=`${l}px`;panel.style.top=`${t}px`;return;
      }
      const minW=Math.min(220,innerWidth-16),minH=Math.min(110,innerHeight-16);
      if(d.edge.includes('w'))l=clamp(l+dx,8,r-minW);
      if(d.edge.includes('e'))r=clamp(r+dx,l+minW,innerWidth-8);
      if(d.edge.includes('n'))t=clamp(t+dy,8,b-minH);
      if(d.edge.includes('s'))b=clamp(b+dy,t+minH,innerHeight-8);
      Object.assign(panel.style,{left:`${l}px`,top:`${t}px`,width:`${r-l}px`,height:`${b-t}px`});
    };
    const bind=(element,edge)=>{
      element.addEventListener('pointerdown',event=>start(event,edge));
      element.addEventListener('pointermove',move);
      for(const name of ['pointerup','pointercancel','lostpointercapture'])element.addEventListener(name,()=>{this.drag=null;});
    };
    bind(heading,'');
    for(const edge of ['n','s','e','w','ne','nw','se','sw']){
      const handle=document.createElement('span');handle.className='floating-resize';handle.dataset.edge=edge;
      handle.setAttribute('aria-hidden','true');panel.append(handle);bind(handle,edge);
    }
    new MutationObserver(()=>{if(panel.matches(':popover-open')&&!this.manualSize)this.fit();})
      .observe(content,{childList:true,subtree:true,characterData:true});
    window.addEventListener('resize',()=>{if(panel.matches(':popover-open')){this.drag=null;this.manualSize?this.constrain():this.fit();}});
  }
  open(x,y){
    this.manualSize=false;this.drag=null;
    Object.assign(this.panel.style,{left:`${x}px`,top:`${y}px`});
    this.panel.showPopover();this.fit();
  }
  fit(){
    Object.assign(this.panel.style,{width:'max-content',height:'auto'});
    this.constrain();
  }
  constrain(){
    const p=this.panel,r=p.getBoundingClientRect();
    p.style.left=`${Math.max(8,Math.min(r.left,innerWidth-r.width-8))}px`;
    p.style.top=`${Math.max(8,Math.min(r.top,innerHeight-r.height-8))}px`;
  }
}

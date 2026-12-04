// Fixed-height rows for long command trees. All expansion state is independent
// of mounted DOM rows, including recursively opened descendants.
export class VirtualCommands {
  constructor(host,groups,{tree,open,rowElement,selected,onElement,onRemove}) {
    Object.assign(this,{host,tree,open,rowElement,selected,onElement,onRemove});
    this.entries=new Map();this.roots=[];this.visible=[];this.height=28;this.range='';
    const stack=groups.map(node=>({node,parent:null,depth:0})).reverse();
    while(stack.length) {
      const entry=stack.pop();entry.key=entry.node.row.key;entry.children=[];this.entries.set(entry.key,entry);
      if(entry.parent)entry.parent.children.push(entry);else this.roots.push(entry);
      for(let i=entry.node.children.length-1;i>=0;i--)stack.push({node:entry.node.children[i],parent:entry,depth:entry.depth+1});
    }
    this.spacer=document.createElement('div');this.spacer.className='virtual-command-space';
    this.spacer.setBranchOpen=(value,recursive)=>{for(const e of recursive?this.entries.values():this.roots)if(e.children.length)this.open.set(e.key,value);this.rebuild();};
    host.append(this.spacer);
    this.onScroll=()=>{if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=null;this.render();});};
    tree.addEventListener('scroll',this.onScroll,{passive:true});
    this.observer=new ResizeObserver(this.onScroll);this.observer.observe(tree);this.observer.observe(host);
    this.rebuild();
  }
  dispose(){this.tree.removeEventListener('scroll',this.onScroll);this.observer.disconnect();cancelAnimationFrame(this.frame);}
  rebuild(){
    this.visible=[];const stack=[...this.roots].reverse();
    while(stack.length){const e=stack.pop();this.visible.push(e);if(this.open.get(e.key))for(let i=e.children.length-1;i>=0;i--)stack.push(e.children[i]);}
    this.positions=new Map(this.visible.map((e,i)=>[e.key,i]));
    this.spacer.style.height=this.visible.length*this.height+'px';this.range='';this.render();
  }
  expand(entry,value,recursive=false){
    const stack=[entry];while(stack.length){const e=stack.pop();if(e.children.length)this.open.set(e.key,value);if(recursive)for(const child of e.children)stack.push(child);}
    this.rebuild();
  }
  collapse(){for(const key of this.entries.keys())this.open.set(key,false);this.rebuild();}
  reveal(key){
    const entry=this.entries.get(key);if(!entry)return null;
    for(let p=entry.parent;p;p=p.parent)this.open.set(p.key,true);
    this.rebuild();return this.scrollTo(entry);
  }
  scrollTo(entry){
    const index=this.positions.get(entry.key);if(index===undefined)return null;
    const top=this.spacer.getBoundingClientRect().top-this.tree.getBoundingClientRect().top+this.tree.scrollTop;
    const y=top+index*this.height;
    if(y<this.tree.scrollTop || y+this.height>this.tree.scrollTop+this.tree.clientHeight)
      this.tree.scrollTop=Math.max(0,y-this.tree.clientHeight/2);
    this.range='';this.render();return this.spacer.querySelector(`[data-virtual-index="${index}"]`);
  }
  render(){
    if(!this.host.isConnected)return;
    const rect=this.spacer.getBoundingClientRect(), viewport=this.tree.getBoundingClientRect();
    const start=Math.max(0,Math.min(this.visible.length,Math.floor((viewport.top-rect.top)/this.height)-12));
    const end=Math.min(this.visible.length,Math.max(start,Math.ceil((viewport.bottom-rect.top)/this.height)+12));
    const range=`${start}:${end}`;if(this.range===range)return;this.range=range;
    const focused=this.spacer.contains(document.activeElement)?document.activeElement.dataset.key:null;
    const fragment=document.createDocumentFragment();
    for(let i=start;i<end;i++) {
      const e=this.visible[i],el=this.rowElement(e.node.row);
      el.dataset.virtualIndex=i;el.style.top=i*this.height+'px';el.style.paddingLeft=(12+e.depth*16)+'px';
      el.setAttribute('role','treeitem');el.setAttribute('aria-level',e.depth+1);
      if(e.children.length)el.setAttribute('aria-expanded',String(!!this.open.get(e.key)));
      const marker=document.createElement('span');marker.className='virtual-disclosure';marker.textContent=e.children.length?(this.open.get(e.key)?'▾':'▸'):'';el.prepend(marker);
      if(this.selected()===e.key)el.classList.add('selected');
      const choose=el.onclick;
      el.onclick=async event=>{if(e.children.length){this.expand(e,!this.open.get(e.key),event.altKey);const next=this.scrollTo(e);next?.focus({preventScroll:true});}await choose(event);};
      el.onkeydown=async event=>{
        if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(event.key))return;
        const at=this.positions.get(e.key);
        if((event.key==='ArrowUp' && at===0) || (event.key==='ArrowDown' && at===this.visible.length-1) || (event.key==='ArrowLeft' && !event.altKey && !e.parent && !this.open.get(e.key)))return;
        event.preventDefault();event.stopPropagation();let target=e;
        if(event.key==='ArrowDown')target=this.visible[at+1] || e;
        if(event.key==='ArrowUp')target=this.visible[at-1] || e;
        if(event.key==='ArrowRight' && e.children.length){if(event.altKey || !this.open.get(e.key))this.expand(e,true,event.altKey);else target=e.children[0];}
        if(event.key==='ArrowLeft'){if(e.children.length && (event.altKey || this.open.get(e.key)))this.expand(e,false,event.altKey);else target=e.parent || e;}
        if(event.key==='Enter' && e.children.length)this.expand(e,!this.open.get(e.key),event.altKey);
        const next=this.scrollTo(target);await next?.selectFromKeyboard?.();next?.focus({preventScroll:true});
      };
      this.onElement(e.key,el);fragment.append(el);
    }
    for(const old of this.spacer.children)this.onRemove(old.dataset.key,old);
    this.spacer.replaceChildren(fragment);
    for(const el of this.spacer.children)this.onElement(el.dataset.key,el);
    if(focused){const el=[...this.spacer.children].find(el=>el.dataset.key===focused);el?.focus({preventScroll:true});}
  }
}

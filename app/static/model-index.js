// Index immutable document data once; tree views only store IDs and UI state.
export function flattenRows(items) {
  const result=[], stack=[...items].reverse();
  while(stack.length) {const row=stack.pop();result.push(row);for(let i=(row.children?.length || 0)-1;i>=0;i--)stack.push(row.children[i]);}
  return result;
}
// Resolve provenance from the command sequence, including manifests opened
// before explicit font.source metadata was introduced.
export function fontSettingSources(rows, page, resources, objects={}) {
  const result=new Map(), overrides=new Set();
  for(const resource of resources){
    const value=typeof resource.value==='string'?objects['obj:'+resource.value]?.value:resource.value;
    if(resource.category==='ExtGState' && value && typeof value==='object' && '/Font' in value)
      for(const use of resource.uses || [])if(use.page===page)overrides.add(use.key);
  }
  const visit=(items,source=null)=>{
    const saved=[];
    for(const row of items){
      if(row.operator==='q')saved.push(source);
      else if(row.operator==='Q' && saved.length)source=saved.pop();
      if(row.operator==='Tf' || overrides.has(row.key))
        source={page,key:row.key,stream:row.stream,index:row.index,operator:row.operator};
      if(source)result.set(row.key,source);
      if(row.children?.length)visit(row.children,source);
    }
  };
  visit(rows);return result;
}
export class DocumentIndex {
  constructor(manifest) {
    this.pages=new Map();this.streamPages=new Map();this.resources=new Map();this.references=new Map();
    for(const resource of manifest.resources) {this.resources.set(resource.id,resource);if(resource.ref)this.references.set(resource.ref,resource);}
    this.manifest=manifest;this.fonts=new Map();
    for(const [ref,pages] of Object.entries(manifest.stream_pages || {}))this.streamPages.set(ref,pages);
    for(const page of manifest.pages) if(page.rows)this.addPage(page,manifest.sources);
  }
  addPage(page,sources) {
      const manifest=this.manifest,fonts=this.fonts;
      Object.assign(manifest.sources,sources);
      Object.assign(manifest.pages[page.number-1],page);
      page=manifest.pages[page.number-1];
      if(manifest.transport_version===1) for(const row of flattenRows(page.rows)) {
        for(const [key,value] of Object.entries(manifest.sources[row.id]))if(!(key in row))row[key]=value;
        if(row.font) {
          const key=JSON.stringify(row.font);
          if(!fonts.has(key)){const r=this.resources.get(row.font.resource_id);fonts.set(key,{...r?.font,ref:r?.ref,...row.font});}
          row.font=fonts.get(key);
        }
      }
      const refs=new Set(), stack=[...page.rows];
      while(stack.length){const row=stack.pop();refs.add(row.stream);for(const child of row.children || [])stack.push(child);}
      for(const ref of refs) {if(!this.streamPages.has(ref))this.streamPages.set(ref,[]);if(!this.streamPages.get(ref).includes(page.number))this.streamPages.get(ref).push(page.number);}
      let rows,byKey,streams;
      this.pages.set(page.number,{
        get rows(){return rows ||= flattenRows(page.rows);},
        get byKey(){return byKey ||= new Map(this.rows.map(row=>[row.key,row]));},
        get streams(){
          if(streams)return streams;
          streams=new Map();const arrays=[page.rows];
          while(arrays.length){
            const items=arrays.pop(),direct=new Map();
            for(const row of items){if(!direct.has(row.stream))direct.set(row.stream,[]);direct.get(row.stream).push(row);if(row.children?.length)arrays.push(row.children);}
            for(const [ref,entries] of direct){if(!streams.has(ref))streams.set(ref,[]);streams.get(ref).push(entries);}
          }
          return streams;
        }
      });
  }
  fontSource(page,key) {
    const data=this.pages.get(page);
    if(!data)return null;
    data.fontSources ||= fontSettingSources(this.manifest.pages[page-1].rows,page,this.resources.values(),this.manifest.structure?.qpdf?.[1]);
    return data.fontSources.get(key);
  }
  streamRows(page,ref,key) {
    const groups=this.pages.get(page)?.streams.get(ref) || [];
    return groups.find(rows=>rows.some(row=>row.key===key)) || groups[0] || [];
  }
}
export class HitIndex {
  constructor(rows,bounds) {
    this.cells=new Map();this.large=[];this.parents=new Map();
    for(const row of rows)for(const child of row.children || [])this.parents.set(child.key,row.key);
    rows.forEach((row,order)=>{
      const box=bounds.get(row.key);if(!box)return;
      const item={row,order,box}, [x0,y0,x1,y1]=box.map(v=>Math.max(0,Math.min(31,Math.floor(v*32))));
      if((x1-x0+1)*(y1-y0+1)>64) {this.large.push(item);return;}
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const cell=y*32+x;if(!this.cells.has(cell))this.cells.set(cell,[]);this.cells.get(cell).push(item);}
    });
  }
  containing(x,y) {
    if(x<0 || x>1 || y<0 || y>1)return [];
    const cell=Math.min(31,Math.floor(y*32))*32+Math.min(31,Math.floor(x*32));
    return [...this.large,...(this.cells.get(cell) || [])].filter(({box:b})=>x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3]);
  }
  hit(x,y) {
    let best=null;
    for(const item of this.containing(x,y))
      if(!best || item.row.depth>best.row.depth || (item.row.depth===best.row.depth && item.order>best.order))best=item;
    return best?.row.key || null;
  }
  candidates(x,y) {
    const hits=this.containing(x,y).filter(item=>item.row.paint)
      .sort((a,b)=>b.row.depth-a.row.depth || b.order-a.order);
    // Drop only ancestors of another hit, not shallower leaves on other branches.
    const ancestors=new Set();
    for(const {row} of hits)for(let key=this.parents.get(row.key);key;key=this.parents.get(key)) {
      if(ancestors.has(key))break;
      ancestors.add(key);
    }
    return hits.filter(item=>!ancestors.has(item.row.key)).map(item=>item.row.key);
  }
}

import {codeBlock} from "./code-block.js";
import {rememberDisclosure,treeDisclosureKey} from "./ui-preferences.js";
import {unicodePresence,unicodeMapping} from "./font-text.js";
import {printCheckNodes} from "./print-checks.js";
import { t } from "./i18n.js";

const groupCache=new WeakMap();
const refPattern = /^\d+ \d+ R$/;
export const isRef = value => typeof value === "string" && refPattern.test(value);
export function groupOperations(rows) {
  if(groupCache.has(rows)) return groupCache.get(rows);
  const root = [], stack = [{ children: root, end: null }];
  for (const row of rows) {
    const node = { row, children: row.children?.length ? groupOperations(row.children) : [] };
    stack.at(-1).children.push(node);
    const end = { q: "Q", BT: "ET", BMC: "EMC", BDC: "EMC", BX: "EX" }[row.operator];
    if (end) stack.push({ children: node.children, end });
    else if (row.operator === stack.at(-1).end) stack.pop();
  }
  groupCache.set(rows,root);
  return root;
}
export const fontState = font => t(font.embedded ? (font.subset ? "embeddedSubset" : "embedded") : "notEmbedded");
export function short(value) {
  if (Array.isArray(value)) return `[ ] (${value.length})`;
  if (value && typeof value === "object") return `<< >> (${Object.keys(value).length}) ${value["/Type"] || ""} ${value["/Subtype"] || ""}`;
  if (typeof value === "string" && value.startsWith("u:")) return JSON.stringify(value.slice(2));
  return String(value);
}

// Syntax is reconstructed from parsed PDF values, not the original byte spelling.
function objectLabelParts(label, raw, ref, cycle) {
  const parts=[], add=(kind,text)=>parts.push({kind,text});
  const repeated=ref && (label===ref || label==="obj:"+ref);
  if(!repeated)add(label.startsWith("/")?"syntax":"annotation",label);
  if(ref){
    if(parts.length)add("annotation"," → ");
    else add("annotation",t("referenceLabel")+" ");
    add("syntax",ref);
  }
  if(parts.length)add("annotation",": ");
  if(cycle)add("annotation",t("cycle"));
  else if(raw && typeof raw==="object"){
    add("annotation",t(Array.isArray(raw)?"arraySummary":"dictionarySummary",{count:Object.keys(raw).length}));
    if(!Array.isArray(raw))for(const key of ["/Type","/Subtype"]){
      if(typeof raw[key]==="string") {add("annotation"," · ");add("syntax",key+" "+raw[key]);}
    }
  } else if(typeof raw==="string" && raw.startsWith("u:")) {
    // JSON quoting is an application rendering of decoded text, not PDF syntax.
    add("annotation",JSON.stringify(raw.slice(2)));
  } else if(typeof raw==="string" && raw.startsWith("b:"))add("syntax","<"+raw.slice(2)+">");
  else add("syntax",String(raw));
  return parts;
}

// Nodes are created only as their ancestors open. References are expanded along
// each path, stopping only a cycle on that path (shared objects remain inspectable).
export class StructureTree {
  constructor(container, options) {
    this.container = container;
    this.matches=(text,query)=>text.toLowerCase().includes(query.toLowerCase());
    Object.assign(this, options);
    this.open = new Set();
    this.referencePaths=new Map();this.searchText=new Map();this.elements=new Map();
    this.nodes=new Map();this.lists=new Map();this.viewers=new Map();this.pending=new Set();
  }
  reset() { delete this.container.loadAll;delete this.container.ensureNode;this.open.clear();this.referencePaths.clear();this.searchText.clear();this.elements.clear();this.index=null;this.fontObjects=null;this.objects=null;this.fontPrograms?.clear();this.nodes.clear();this.lists.clear();this.viewers.clear(); }
  render(mode, page, query = "", scope = "all") {
    delete this.container.loadAll;delete this.container.ensureNode;
    this.elements.clear();this.nodes.clear();
    this.mode = mode;
    this.page = page;
    const m = this.manifest(), objects = m.structure.qpdf[1];
    this.objects = objects;
    if(this.fontObjects!==objects) {
      this.fontObjects=objects;this.fontPrograms = new Set();
      for(const record of Object.values(objects)) {
        const data=record.value || record.stream?.dict;
        if(data && !Array.isArray(data)) for(const key of ["/FontFile","/FontFile2","/FontFile3"])
          if(isRef(data[key])) this.fontPrograms.add(data[key]);
      }
    }
    let nodes;
    if (mode === "checks") {
      nodes = printCheckNodes(m.print_checks, query);
    } else if (mode === "document") {
      const trailer = objects.trailer?.value || {};
      nodes = [
        this.object(t("catalog"), trailer["/Root"], "catalog"),
        ...(trailer["/Info"] ? [this.object(t("documentInfo"), trailer["/Info"], "info")] : []),
        this.object("Trailer", trailer, "trailer"),
      ];
    } else if (mode === "pages") {
      nodes = m.pages.map(p => ({
        id: `page:${p.number}`, label: `${t("page")} ${p.number} · ${p.ref}`,
        page: p.number, ref:p.ref, children: () => [
          this.object(t("pageDictionary"), p.ref, `page:${p.number}/dict`),
          this.object(t("inherited"), p.effective, `page:${p.number}/effective`),
          this.commandNode(`page:${p.number}/ops`,p),
        ],
      }));
    } else if (mode === "objects") {
      nodes = Object.keys(objects).filter(k => k.startsWith("obj:"))
        .sort((a,b) => parseInt(a.slice(4)) - parseInt(b.slice(4)))
        .map(k => this.object(k.slice(4), k.slice(4), k));
    } else {
      let resources = m.resources.filter(r => scope === "all" || r.pages.includes(Number(scope)));
      if (mode === "fonts") resources = resources.filter(r => r.category === "Font");
      if (query) resources = resources.filter(r => this.matches(JSON.stringify(r),query));
      if (mode === "fonts") nodes = resources.sort((a,b)=>a.font.name.localeCompare(b.font.name)).map(r => this.resource(r));
      else {
        const categories = [...new Set(resources.map(r => r.category))];
        nodes = categories.map(category => {
          const entries = resources.filter(r => r.category === category);
          return { id: category, label: `${t(category)} (${entries.filter(r=>r.uses.length).length}/${entries.length})`,
            children: () => category === "ColorSpace" ? ["device","special","indexed"].map(group => ({
              id: category+"/"+group, label: `${t(group)} (${entries.filter(r=>r.group===group).length})`,
              children: () => entries.filter(r=>r.group===group).map(r=>this.resource(r)),
            })) : entries.map(r => this.resource(r)) };
        });
      }
    }
    // Search the complete object table, not only currently expanded nodes.
    if (query && ["document","pages","objects"].includes(mode)) {
      nodes = Object.entries(objects).filter(([k,v]) =>
        this.matches(this.searchable(k,v),query))
        .map(([k,v]) => this.object(k, k.startsWith("obj:") ? k.slice(4) : v.value, "search/"+k));
    }
    this.total=nodes.length;
    this.container.replaceChildren();
    this.append(nodes, this.container);
  }
  commandNode(id,page,ref=null){
    const node={id,label:t("commands"),page:page.number,streamRef:ref};
    const rows=()=>ref?this.index.streamRows(page.number,ref,this.revealKey):page.rows;
    if(page.rows)node.commandRows=rows();
    else node.mount=async parent=>{
      try{
        await this.ensurePage(page.number);
        if(parent.isConnected)this.commands(rows(),parent,page.number,ref);
      }catch(error){if(parent.isConnected)parent.textContent=t(error.uiKey || "error",error.values || {message:error.message});}
    };
    return node;
  }
  object(label, value, id, ancestors = [], ownerRef=null, propertyPath=[]) {
    const ref = isRef(value) ? value : null;
    const wrapped = ref ? this.objects["obj:"+ref] : null;
    const raw = wrapped ? (wrapped.value ?? wrapped.stream?.dict) : value;
    const cycle = ref && ancestors.includes(ref);
    const labelParts=objectLabelParts(label,raw,ref,cycle);
    const node = { id, label: labelParts.map(part=>part.text).join(""), labelParts,
      value: raw, ref, ownerRef:ref || ownerRef, propertyPath:ref?[]:propertyPath, jump: cycle ? ref : null };
    if (!cycle && raw && typeof raw === "object") {
      node.children = () => {
        const next = ref ? [...ancestors, ref] : ancestors;
        const items = Object.entries(raw).map(([k,v])=>this.object(k,v,id+"/"+k,next,ref || ownerRef,ref?[k]:[...propertyPath,k]));
        if (wrapped?.stream) {
          if(this.fontPrograms.has(ref)) items.push({
            id:id+"/font-program", label:t("fontProgram"), ownerRef:ref, propertyPath:["font-program"],
            mount: parent=>this.fontProgram(parent,ref,id+"/font-program"),
          });
          const numbers=this.index?.streamPages.get(ref) || [];
          const sourcePage=this.manifest().pages[(numbers.includes(this.page)?this.page:numbers[0])-1];
          if (sourcePage) items.push({...this.commandNode(id+"/commands",sourcePage,ref),ownerRef:ref,propertyPath:["commands"]});
          for (const decoded of [true,false]) items.push({
            id:id+(decoded?"/decoded":"/raw"), label:t(decoded?"decodedStream":"rawStream"),
            ownerRef:ref, propertyPath:[decoded?"decoded":"raw"],
            mount: parent=>this.stream(parent,ref,decoded),
          });
        }
        return items;
      };
    }
    return node;
  }
  async fontProgram(parent,ref,id) {
    const loading=document.createElement("span");loading.textContent=t("fontLoading");
    parent.append(loading);
    try {
      const result=await this.request(this.objectUrl(ref)+"/font-program");
      loading.remove();
      const note=document.createElement("p");note.className="font-note";
      note.textContent=t("glyphUnicodeNote");
      parent.append(note);
      const inspect=document.createElement("button");inspect.textContent=t("fontAnalysis");inspect.onclick=()=>this.openFont(ref);parent.append(inspect);
      const order=["Encoding","FontType","FontMatrix","FontName","FontBBox","PaintType","FontInfo","Private","CharStrings"];
      const keys=[...order.filter(k=>k in result.font),...Object.keys(result.font).filter(k=>!order.includes(k))];
      this.append([{id:id+"/root",label:result.format, value:result.font,
        children:()=>keys.map(k=>this.fontNode(k,result.font[k],id+"/"+k))}],parent);
    } catch(error) {
      loading.textContent=t(error.uiKey || "fontDecodeFailed",error.values || {message:error.message});
      loading.className="error";
      const retry=document.createElement("button");retry.textContent=t("retry");
      retry.onclick=()=>{parent.replaceChildren();this.fontProgram(parent,ref,id);};
      parent.append(retry);
    }
  }
  fontNode(key,value,id) {
    const container=value!==null && typeof value==="object";
    const glyph=container && !Array.isArray(value) && "Unicode (glyph name)" in value;
    const name=key==="Unicode (glyph name)"?t("glyphNameUnicode"):key;
    const label=glyph ? "/"+key+(value["Unicode (glyph name)"]?" "+value["Unicode (glyph name)"]:"")
      : name+": "+(container
        ? (Array.isArray(value)?t("fontArray"):t("fontDictionary"))+" ("+Object.keys(value).length+")"+
          (Array.isArray(value) && value.length<=8 && value.every(v=>typeof v==="number") ? " ["+value.join(" ")+"]" : "")
        : value===null ? "—" : String(value));
    const node={id,label,value};
    if(container) node.children=()=>{
      const entries=Object.entries(value);
      const cff=value.Fonts && value.Header;
      const top=value.CharStrings && value.Charset && value["Top DICT (raw)"];
      if(cff || top){
        const groups=cff ? [
          ["fontGroupOverview",k=>k==="Header" || k==="Fonts"],
          ["fontGroupStorage",k=>k.includes("INDEX")],
          ["fontGroupSubrs",k=>k==="GlobalSubrs"]
        ] : [
          ["fontGroupOverview",k=>!["CharStrings","Charset","FDSelect","Private","FDArray"].includes(k) && !k.includes("INDEX") && !k.includes("(raw)")],
          ["fontGroupGlyphs",k=>["CharStrings","Charset","FDSelect"].includes(k)],
          ["fontGroupHints",k=>["Private","FDArray"].includes(k)],
          ["fontGroupStorage",()=>true]
        ];
        const used=new Set();
        return groups.map(([label,match])=>{
          const items=entries.filter(([k])=>!used.has(k) && match(k));items.forEach(([k])=>used.add(k));
          return {id:id+"/group-"+label,label:t(label),children:()=>items.map(([k,v])=>this.fontNode(k,v,id+"/"+encodeURIComponent(k)))};
        }).filter(g=>g.children().length);
      }
      return entries.map(([k,v])=>this.fontNode(k,v,id+"/"+encodeURIComponent(k)));
    };
    return node;
  }
  searchable(key,value) {
    if(!this.searchText.has(key)) this.searchText.set(key,(key+" "+JSON.stringify(value)));
    return this.searchText.get(key);
  }
  // Find an object path without opening unrelated lazy branches or following cycles.
  referencePath(value, ref) {
    const cacheKey=isRef(value)?value+":"+ref:null;
    if(cacheKey && this.referencePaths.has(cacheKey))return this.referencePaths.get(cacheKey);
    const queue=[{value,path:[]}], seen=new Set();
    for(let i=0;i<queue.length;i++) {
      let {value,path}=queue[i];
      if(value===ref) {if(cacheKey)this.referencePaths.set(cacheKey,path);return path;}
      if(isRef(value)) {
        if(seen.has(value)) continue;
        seen.add(value);
        const record=this.objects["obj:"+value];
        value=record?.value ?? record?.stream?.dict;
      }
      if(value && typeof value==="object") for(const [key,child] of Object.entries(value))
        if(isRef(child) || (child && typeof child==="object")) queue.push({value:child,path:[...path,key]});
    }
    return null;
  }
  openPath(root, path=[]) {
    let parent=this.container, id=root, element;
    for(const [index,part] of [null,...path].entries()) {
      if(part!==null) id+="/"+part;
      element=this.elements.get(id);
      if(!element?.isConnected){parent.ensureNode?.(id);element=this.elements.get(id); }
      if(!element?.isConnected)element=null;
      if(!element) return null;
      element.setBranchOpen?.(true);
      parent=element.querySelector(":scope > .object-children");
      if(!parent && index<path.length) return null;
    }
    return element;
  }
  revealReference(ref) {
    const m=this.manifest(), trailer=this.objects.trailer?.value || {};
    if(this.mode==="objects") return this.openPath("obj:"+ref);
    const roots=this.mode==="document"
      ? [["catalog",trailer["/Root"]],["info",trailer["/Info"]],["trailer",trailer]]
      : this.mode==="pages" ? [...m.pages].sort((a,b)=>(b.number===this.page)-(a.number===this.page))
        .map(p=>[`page:${p.number}`,p.ref]) : [];
    for(const [root,value] of roots) {
      const path=this.referencePath(value,ref);
      if(path!==null) return this.openPath(root,this.mode==="pages"?["dict",...path]:path);
    }
    return null;
  }
  revealCommand(key, page) {
    const p=this.manifest().pages.find(p=>p.number===page);
    if(!p) return null;
    const contains=row=>row.key===key || row.children?.some(contains);
    const top=p.rows.find(contains);
    if(!top) return null;
    if(this.mode==="objects") {
      const find=items=>{for(const row of items){if(row.key===key)return row;const result=find(row.children || []);if(result)return result;}};
      const row=find(p.rows);
      const stream=this.openPath("obj:"+row.stream);
      if(stream) this.openPath(stream.dataset.node,["commands"]);
    } else {
      const pageNode=this.revealReference(p.ref);
      if(!pageNode) return null;
      const record=this.objects["obj:"+p.ref]?.value;
      const contents=record?.["/Contents"];
      const path=this.referencePath(contents,top.stream);
      if(path===null) return null;
      this.openPath(pageNode.dataset.node,["/Contents",...path,"commands"]);
    }
    return this.revealOperation(key);
  }
  resource(r) {
    const font = r.font;
    const label = font ? `${font.name} (${fontState(font)})`
      : `${r.names.join(", ") || r.family || r.category} ${r.width ? r.width+" × "+r.height+" px" : ""}`;
    return { id:"resource/"+r.id, label:`${label} ${r.ref ? "["+r.ref+"]" : ""}`, resource:r, ref:r.ref,
      children:()=>[
        ...(font ? Object.entries({
          [t("fontType")]:font.type, [t("encoding")]:font.encoding,
          [t("baseFont")]:font.base_name, ToUnicode:unicodePresence(font),
          [t("unicodeMapping")]:unicodeMapping(font),
        }).map(([label,value])=>({label:label+": "+value})) : []),
        {label:`${t("declaredPages")}: ${r.pages.join(", ")}`},
        {label:`${t("usedPages")}: ${r.used_pages.join(", ") || "—"}`},
        ...(r.bytes ? [{label:`${t("streamSize")}: ${r.bytes} bytes`}] : []),
        { id:"uses/"+r.id, label:`${t("uses")} (${r.uses.length})`, children:()=>r.uses.map((use,i)=>({
          id:`uses/${r.id}/${i}`, label:`${t("page")} ${use.page} · ${use.stream} #${use.index} ${use.operator} [${t("role_"+use.role)}]`,
          use, children:()=>[
            {label:t("matrix")+": "+use.ctm.join(" ")},
            ...(use.ppi ? [{label:"ppi: "+use.ppi.map(n=>n===null?"—":n.toFixed(2)).join(" × ")}] : []),
          ],
        })) },
        this.object(t("dictionary"),r.value,"resource/"+r.id+"/dict"),
        ...(r.category === "Image" && r.ref ? [{
          id:"stats/"+r.id, label:t("channelStats"), mount:async parent=>{
            try {
              const result = await this.request(this.objectUrl(r.ref)+"/image-stats");
              const pre=document.createElement("pre");
              pre.textContent=`${result.mode} · ${result.width} × ${result.height}\n`+
                result.channels.map(c=>`${c.name}: min ${c.min}, max ${c.max}, Δ ${c.difference}`).join("\n");
              parent.append(pre);
            } catch(e) { parent.textContent=t(e.uiKey || "error", e.values || {message:e.message}); }
          },
        }] : []),
      ] };
  }
  async settled() {while(this.pending.size)await Promise.allSettled([...this.pending]);}
  append(nodes, parent) {
    const id=parent.parentElement?.dataset.node || this.mode+":root";
    // Font descendants retain the same resource context, including lazy dictionaries.
    const fontResource=this.mode==="fonts" ? this.nodes.get(id)?.resource : null;
    if(fontResource?.font) nodes=nodes.map((node,index)=>({
      ...node, id:node.id || id+"/field/"+index, resource:fontResource,
      use:node.use || this.nodes.get(id)?.use,
    }));
    const state=this.lists.get(id) || {count:200,extra:[]};
    this.lists.set(id,state);
    let offset=0;const mounted=new Set(), positions=new Map(nodes.map((node,i)=>[node,i])), ordered=[];
    const more=document.createElement("button");more.textContent=t("loadMore");
    const addNode=node=>{
      if(mounted.has(node))return;mounted.add(node);
      const position=positions.get(node);let low=0,high=ordered.length;
      while(low<high){const mid=(low+high)>>1;if(ordered[mid].position<position)low=mid+1;else high=mid;}
      const element=this.element(node);parent.insertBefore(element,ordered[low]?.element || null);ordered.splice(low,0,{position,element});
    };
    const add=()=>{
      more.remove();
      for(const node of nodes.slice(offset,offset+200))addNode(node);
      offset=Math.min(nodes.length,offset+200);state.count=Math.max(state.count,offset);
      if(offset<nodes.length)parent.append(more);
    };
    more.onclick=add;
    parent.loadAll=()=>{while(offset<nodes.length)add();};
    parent.ensureNode=target=>{
      const node=nodes.find(node=>node.id===target);if(!node)return;
      more.remove();addNode(node);if(!state.extra.includes(target))state.extra.push(target);
      if(offset<nodes.length)parent.append(more);
    };
    const count=state.count;
    do {add();}while(offset<Math.min(count,nodes.length));
    for(const target of state.extra)parent.ensureNode(target);
  }
  element(node) {
    const branch=!!(node.children || node.mount || node.commandRows);
    const element=document.createElement(branch?"details":"div");
    element.className="object-node";
    const label=document.createElement(branch?"summary":"div");
    label.className="object-label";
    const annotate=["document","pages","objects","commands"].includes(this.mode) || (this.mode==="fonts" && !!node.labelParts);
    if(annotate && node.labelParts)for(const part of node.labelParts){
      const span=document.createElement("span");span.className="pdf-"+part.kind+(part.kind==="annotation" && !/^[\s:·→]*$/.test(part.text)?" pdf-annotation-tag":"");
      span.textContent=part.text;span.title=t(part.kind==="syntax"?"pdfSyntaxHint":"appAnnotation");label.append(span);
    } else {
      const span=document.createElement("span");span.className=annotate?"pdf-annotation pdf-annotation-tag":"";
      span.textContent=node.label;if(annotate)span.title=t("appAnnotation");label.append(span);
    }
    label.tabIndex=0;
    if (node.id) {element.dataset.node=node.id;this.elements.set(node.id,element);this.nodes.set(node.id,node);}
    label.selectFromKeyboard=()=>this.onKeyboardSelect(node);
    label.onclick=()=>this.onSelect(node);
    label.onmousemove=()=>this.onHover(node);
    label.onmouseleave=()=>this.onLeave();
    label.onkeydown=e=>{if(e.key==="Enter" && !branch) this.onSelect(node);};
    element.append(label);
    if (branch) {
      const children=document.createElement("div");
      children.className="object-children";
      element.append(children);
      let loaded=false;
      const fill=()=>{
        if(loaded) return;
        loaded=true;
        if(node.children) this.append(node.children(),children);
        if(node.commandRows) this.commands(node.commandRows,children,node.page,node.streamRef);
        if(node.mount) {const task=Promise.resolve(node.mount(children)).then(()=>{
          if(element.open && element.recursiveOpen) {
            children.loadAll?.();
            for(const child of children.children) child.setBranchOpen?.(true,true);
          }
        });this.pending.add(task);task.finally(()=>this.pending.delete(task));}
      };
      element.ontoggle=()=>{
        if(!element.isConnected) return;
        if(element.open) {this.open.add(node.id);fill();}
        else {this.open.delete(node.id);element.recursiveOpen=false;}
      };
      element.setBranchOpen=(open,recursive=false)=>{
        element.recursiveOpen=open && recursive;
        element.open=open;
        if(open) {this.open.add(node.id);fill();}
        else this.open.delete(node.id);
        if(recursive) {
          if(open) children.loadAll?.();
          // Construct lazy descendants only when opening. Closing clears saved
          // descendant state even for branches not currently mounted.
          if(!open && node.id) for(const id of [...this.open])
            if(id.startsWith(node.id+"/")) this.open.delete(id);
          for(const child of children.children)
            if(child.setBranchOpen) child.setBranchOpen(open,true);
        }
      };
      label.onclick=event=>{
        if(event.altKey) {
          event.preventDefault();
          element.setBranchOpen(!element.open,true);
        } else this.onSelect(node);
      };
      const preferenceKey=treeDisclosureKey(node.id);
      if(preferenceKey)rememberDisclosure(element,preferenceKey);
      if(this.open.has(node.id))element.open=true;
      if(element.open)fill();
    }
    return element;
  }
  objectUrl(ref) {
    const [num,gen]=ref.split(" ");
    return `/api/documents/${this.docId()}/objects/${num}/${gen}`;
  }
  async stream(parent,ref,decoded) {
    const viewerId=parent.parentElement.dataset.node;
    const objectUrl=this.objectUrl(ref);
    const saved=this.viewers.get(viewerId);
    const toolbar=document.createElement("div");
    toolbar.className="stream-tools";
    const previous=document.createElement("button"), next=document.createElement("button");
    previous.textContent="←";next.textContent="→";
    const offset=document.createElement("input");
    offset.type="number";offset.min=0;offset.value=saved?.offset || 0;offset.setAttribute("aria-label",t("offset"));
    const format=document.createElement("select");
    format.setAttribute("aria-label",t("streamFormat"));
    previous.setAttribute("aria-label",t("previousChunk"));next.setAttribute("aria-label",t("nextChunk"));
    format.add(new Option(t("text"),"text"));format.add(new Option("Hex","hex"));
    const info=document.createElement("span"), pre=document.createElement("pre");
    pre.className="stream-bytes";
    const download=document.createElement("a");
    download.className="stream-download";
    download.title=t("download");
    download.setAttribute("aria-label",t("download"));
    const icon=document.createElementNS("http://www.w3.org/2000/svg","svg");
    icon.setAttribute("viewBox","0 0 24 24");
    icon.setAttribute("width","18");icon.setAttribute("height","18");
    icon.setAttribute("aria-hidden","true");
    icon.setAttribute("fill","none");icon.setAttribute("stroke","currentColor");
    icon.setAttribute("stroke-width","1.8");
    icon.setAttribute("stroke-linecap","round");icon.setAttribute("stroke-linejoin","round");
    const path=document.createElementNS("http://www.w3.org/2000/svg","path");
    path.setAttribute("d","M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5");
    icon.append(path);download.append(icon);
    download.href=objectUrl+`/download?decoded=${decoded}`;
    toolbar.append(previous,offset,next,format,download);
    parent.append(toolbar,info,codeBlock(pre));
    if(saved?.format)format.value=saved.format;
    let serial=0, initialFormat=!saved?.format;
    const load=async()=>{
      const token=++serial;
      try {
        const data=await this.request(objectUrl+`/stream?decoded=${decoded}&offset=${Math.max(0,Number(offset.value))}`);
        if(token!==serial) return;
        if(initialFormat) {format.value=data.default_format;initialFormat=false;}
        offset.value=data.offset;offset.max=data.total;
        this.viewers.set(viewerId,{offset:data.offset,format:format.value});
        info.textContent=`${data.offset}–${data.offset+data.length} / ${data.total} bytes`;
        pre.textContent=format.value==="text"?data.text:data.lines.map(line=>
          `${String(line.offset).padStart(10,"0")}  0x${line.offset.toString(16).padStart(8,"0")}:  ${line.hex.padEnd(47)}  ${line.ascii}`).join("\n");
        previous.disabled=data.offset===0;next.disabled=data.offset+data.length>=data.total;
      } catch(e) {pre.textContent=t(e.uiKey || "error",e.values || {message:e.message});}
    };
    previous.onclick=()=>{offset.value=Math.max(0,Number(offset.value)-4096);load();};
    next.onclick=()=>{offset.value=Number(offset.value)+4096;load();};
    offset.onchange=load;
    format.onchange=()=>{initialFormat=false;load();};
    await load();
  }
}

import {readPosition,writePosition,clearPositions} from "./reading-position.js";
import {browserFetch as fetch,openFile,pdfBytes,prepareBinaries,BinaryDataFactory,cancelAnalysis,isProcessing,openingDocumentId} from "/browser/backend.js";
import {FloatingPanel} from "./floating-panel.js";
import {PageThumbnails} from "./page-thumbnails.js";
import {codeBlock} from "./code-block.js";
import {commandTextParts} from "./command-text.js";
import {rememberDisclosure} from "./ui-preferences.js";
import {unicodePresence,unicodeMapping,collectSourceText} from "./font-text.js";
import "./pane-layout.js";
import {boundedScale,boxViewport,showBoxDetails,drawBoxes as drawPageBoxes} from "./page-boxes.js";
import {askPassword,showSecurity} from "./security.js";
import {operatorHelp} from "./operator-help.js";
import "./theme.js";
import {FontViewer} from "./font-viewer.js";
import {VirtualCommands} from "./virtual-commands.js";
import {DocumentIndex, HitIndex, flattenRows} from "./model-index.js";
import * as pdfjs from "/vendor/pdfjs/build/pdf.mjs";
import { collectBounds, pixelDifference } from "./provenance.js";
import { installTreeKeyboard } from "./tree-keyboard.js";
import { StructureTree, groupOperations, fontState } from "./structure.js";
import { t, applyLanguage, setLanguage } from "./i18n.js";

pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/build/pdf.worker.mjs";
const $ = (id) => document.getElementById(id);
const overlapPanel=new FloatingPanel($("overlap-picker"),document.querySelector(".overlap-picker-heading"),$("overlap-picker-items"));
for(const id of ["page-boxes-panel","notes"])rememberDisclosure($(id),id);
let doc,
  manifest,
  original,
  traced,
  currentPage = 1,
  bounds = new Map(),
  rows = new Map();
let selected = null,
  picking = true,
  renderSerial = 0,
  renderTasks = [];
let busy = false,
  verified = false,
  loadingTasks = [];
const thumbnails=new PageThumbnails({parent:$("preview-panel"),onSelect:navigatePage,onDirectionChange:direction=>{
  const rtl=direction==="rtl";
  $("first-page").parentElement.style.flexDirection=rtl?"row-reverse":"row";
  $("first-page").textContent=rtl?"⇥":"⇤";
  $("prev").textContent=rtl?"→":"←";
  $("next").textContent=rtl?"←":"→";
  $("last-page").textContent=rtl?"⇤":"⇥";
}});
let limitedRenderScale = null;
function showZoomLimit() {
  $("zoom-limit").hidden=limitedRenderScale===null;
  $("zoom-limit").textContent=limitedRenderScale===null?"":t("zoomLimited",{percent:Number((limitedRenderScale*100).toPrecision(4))});
}
let statusState = { key: "ready", error: false, values: {} };
let detailKey = null;
let textExtraction=null;
let modelIndex=null,hitIndex=null,hoverFrame=null,lastHover=null;
const commandElements=new Map();
const commandHosts=[];
const groupBoxCache=new Map();
let treePage=null;
let activeNode = null;
const pdfOptions = {
  disableAutoFetch: true, disableStream: true, rangeChunkSize: 65536,
  cMapUrl: "/vendor/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
  wasmUrl: "/vendor/pdfjs/wasm/",
  iccUrl: "/vendor/pdfjs/iccs/",
  isEvalSupported: false,
  stopAtErrors: true,
  maxImageSize: -1, // Retain images; bound display allocations through the renderer.
  canvasMaxAreaInBytes: -1, // Let PDF.js determine the browser canvas capability.
};

const commandOpen = new Map();
const groupKeys = new Map();
const fontViewer=new FontViewer({manifest:()=>manifest,docId:()=>doc.id,request});
function openSelectedFont(font){
  if(!font)return fontViewer.open();
  const ref=fontViewer.programRef(font);
  if(ref)return fontViewer.open(ref);
  return fontViewer.open();
}
$("font-analysis").onclick=()=>fontViewer.open();
$("security").onclick=async()=>{try{const id=doc.id;const [security,details]=await Promise.all([request(`/api/documents/${id}/security`),request(`/api/documents/${id}/document-info`)]);if(doc?.id===id)showSecurity(security,manifest.structure,details,async item=>{if(doc?.id!==id)return;if(item.page && item.page!==currentPage){saveNavigation();currentPage=item.page;await renderPage();if(item.ref)jumpObject(item.ref,false);}else if(item.ref)jumpObject(item.ref);});}catch(e){status(e.uiKey || "error",true,e.values || {message:e.message});}};
const structureTree = new StructureTree($("tree"), {
  manifest: () => manifest, docId: () => doc.id, request, matches: searchMatches,
  commands: (items, parent, page, streamRef) => appendCommands(items, parent, page, streamRef),
  revealOperation: key=>findCommand(key),
  ensurePage,
  openFont: ref=>fontViewer.open(ref),
  onSelect: node=>selectTreeNode(node),
  onKeyboardSelect: node=>selectTreeNode(node,false,"keyboard"),
  onHover: node => { if(node.use && node.resource?.font) {
      const key="font-use:"+node.use.key;if(lastHover===key)return;lastHover=key;
      cancelAnimationFrame(hoverFrame);hoverFrame=requestAnimationFrame(()=>{
        hoverFrame=null;highlightFontUse(node.use);
      });
    } else if(node.use?.page === currentPage) scheduleHover(node.use.key);
    else if(node.resource) {const key="resource:"+node.resource.id;if(lastHover===key)return;lastHover=key;cancelAnimationFrame(hoverFrame);hoverFrame=requestAnimationFrame(()=>{hoverFrame=null;highlightResource(node.resource);});} },
  onLeave: restoreSelection,
});

const backHistory = [], forwardHistory = [];
let restoringHistory = false, focusedObject = null;
let historyGroup=null, historyTime=0, keyboardNavigation=false;
document.addEventListener('keydown',event=>{
  keyboardNavigation=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(event.key);
},true);
document.addEventListener('pointerdown',()=>{keyboardNavigation=false;historyGroup=null;},true);
function viewIdentity(state){
  return JSON.stringify([state.page,state.controls,state.paintOnly,state.selected,state.activeNode?.id,state.focusedObject]);
}
const historyControls = ["mode", "scope", "search-kind", "search", "object-ref", "zoom"];
let positionReady=false, readingActive=false, positionTimer=null;
function saveReadingPosition(){
  clearTimeout(positionTimer);
  if(!positionReady || !doc?.fingerprint || !manifest)return;
  const panel=$("preview-scroll");
  writePosition(doc.fingerprint,{page:currentPage,zoom:$("zoom").value,
    x:panel.scrollLeft/renderedScale,y:panel.scrollTop/renderedScale});
}
$("preview-scroll").addEventListener("scroll",()=>{
  clearTimeout(positionTimer);positionTimer=setTimeout(saveReadingPosition,200);
},{passive:true});
document.addEventListener("visibilitychange",()=>{if(document.hidden)saveReadingPosition();});
window.addEventListener("pagehide",saveReadingPosition);
const scrollPanels = ["tree", "tree-panel", "preview-scroll", "detail-panel"];

function updateHistoryButtons() {
  $("history-back").disabled = restoringHistory || !backHistory.length;
  $("history-forward").disabled = restoringHistory || !forwardHistory.length;
}
function captureView() {
  // Store only view state, never detached DOM trees or event-handler closures.
  return {
    focusedObject, page: currentPage, lastStructureMode,
    controls: Object.fromEntries(historyControls.map(id=>[id,$(id).value])),
    paintOnly: $("paint-only").checked, selected,
    activeNode:activeNode && {id:activeNode.id,ref:activeNode.ref,ownerRef:activeNode.ownerRef,
      propertyPath:activeNode.propertyPath,label:activeNode.label,page:activeNode.page,use:activeNode.use,
      resourceId:activeNode.resource?.id, value:typeof activeNode.value!=="object"?activeNode.value:undefined},
    lists:new Map([...structureTree.lists].map(([key,value])=>[key,{count:value.count,extra:[...value.extra]}])),
    viewers:new Map([...structureTree.viewers].map(([key,value])=>[key,{...value}])) ,
    open: new Set(structureTree.open), commands: new Map([...commandOpen].filter(([,open])=>open)),

    scroll: Object.fromEntries(scrollPanels.map(id=>[id,[$(id).scrollLeft,$(id).scrollTop]])),
  };
}
function saveNavigation(group=keyboardNavigation?'keyboard':null) {
  if(restoringHistory || !manifest)return;
  const now=performance.now();
  if(group && historyGroup===group && now-historyTime<650){historyTime=now;return;}
  const state=captureView();
  if(!backHistory.length || viewIdentity(backHistory.at(-1))!==viewIdentity(state))backHistory.push(state);
  if(backHistory.length>100)backHistory.shift();
  forwardHistory.length = 0;
  historyGroup=group;historyTime=now;
  updateHistoryButtons();
}
async function selectTreeNode(node,followReference=true,group=null){
  if(!activeNode || activeNode.id!==node.id)saveNavigation(group);
  return inspectNode(node,followReference);
}
async function navigateHistory(direction) {
  if(restoringHistory || busy || !manifest) return;
  const source=direction<0?backHistory:forwardHistory;
  const target=direction<0?forwardHistory:backHistory;
  if(!source.length) return;
  clearTimeout(searchTimer);cancelAnimationFrame(hoverFrame);historyGroup=null;keyboardNavigation=false;
  const state=source.pop();
  target.push(captureView());
  if(target.length>100)target.shift();
  restoringHistory=true;
  setBusy(true);
  $("workspace").inert=true;$("document-tools").inert=true;
  updateHistoryButtons();
  try {
    await restoreView(state);
  } finally {
    restoringHistory=false;
    $("workspace").inert=false;$("document-tools").inert=false;
    setBusy(false);
    updateHistoryButtons();
  }
}
async function restoreView(state,force=false) {
    const renderNeeded=force || currentPage!==state.page || $("zoom").value!==state.controls.zoom;
    for(const [id,value] of Object.entries(state.controls)) {
      if(id==="zoom" && value!=="fit") setZoomValue(Number(value));
      else $(id).value=value;
    }
    lastStructureMode=state.lastStructureMode || lastStructureMode;
    syncModeTabs();
    $("paint-only").checked=state.paintOnly;
    focusedObject=state.focusedObject;
    currentPage=state.page;
    if(renderNeeded) await renderPage();
    structureTree.open=new Set(state.open);
    commandOpen.clear(); for(const [key,value] of state.commands) commandOpen.set(key,value);
    structureTree.lists=new Map([...state.lists].map(([k,v])=>[k,{count:v.count,extra:[...v.extra]}]));structureTree.viewers=new Map([...state.viewers].map(([k,v])=>[k,{...v}]));
    buildTree();
    await structureTree.settled();
    $("paint-only").parentElement.hidden=$("mode").value!=="commands";
    $("scope").hidden=!["resources","fonts"].includes($("mode").value);
    selected=state.selected; activeNode=state.activeNode ? (structureTree.nodes.get(state.activeNode.id) || {...state.activeNode,resource:modelIndex.resources.get(state.activeNode.resourceId)}) : null;
    if(activeNode) {await inspectNode(activeNode, false);selected=state.selected;}
    else if(selected) select(selected);
    else {drawBoxes([]);emptyDetail();}
    $("object-ref").value=state.controls["object-ref"];
    // Layout must be ready before restoring both axes, without scrolling selection into view.
    await new Promise(resolve=>requestAnimationFrame(resolve));
    for(const [id,[left,top]] of Object.entries(state.scroll)) $(id).scrollTo(left,top);
}
$("history-back").onclick=()=>navigateHistory(-1);
$("history-forward").onclick=()=>navigateHistory(1);

async function inspectNode(node, followReference = true) {
  if(node.check && followReference) {
    const finding=node.check;
    if(finding.use) {
      saveNavigation();
      currentPage=finding.use.page;
      await ensurePage(currentPage);
      $("mode").value="commands";$("search").value="";
      await renderPage();buildTree();select(finding.use.key);revealRow(findCommand(finding.use.key));
    } else if(finding.ref) {
      saveNavigation();
      if(finding.page && currentPage!==finding.page) {currentPage=finding.page;await renderPage();}
      jumpObject(finding.ref, false);
    }
    return;
  }
  if(node.jump && followReference) { jumpObject(node.jump); return; }
  if(node.use && !node.resource?.font) {
    if(currentPage !== node.use.page) { currentPage=node.use.page; await renderPage(); }
    select(node.use.key);activeNode=node;
    structureTree.elements.get(node.id)?.firstElementChild?.classList.add("selected");
    return;
  }
  if(node.use && node.resource?.font && currentPage!==node.use.page) {
    currentPage=node.use.page;await renderPage();
  }
  if(node.page && !node.commandRows && currentPage !== node.page) {
    currentPage=node.page; await renderPage();
  }
  if(activeNode!==node || followReference) syncObjectReference(node.ref || node.ownerRef || node.resource?.ref || node.jump);
  activeNode=node; selected=detailKey=null;
  $("tree").querySelectorAll(".selected").forEach(el=>el.classList.remove("selected"));
  if(node.id) structureTree.elements.get(node.id)?.firstElementChild?.classList.add("selected");
  if(node.resource) {
    if(node.use)highlightFontUse(node.use);else highlightResource(node.resource);
    const r=node.resource, f=r.font;
    $("selection-kind").textContent=r.ref || "—";
    $("detail").replaceChildren();
    const fields = f ? [
      ["usedFont",f.name+" ("+fontState(f)+")"],["fontType",f.type],
      ["encoding",f.encoding],["baseFont",f.base_name],["ToUnicode",unicodePresence(f)],["unicodeMapping",unicodeMapping(f)],
    ] : [["resource",r.names.join(", ") || r.family || t(r.category)]];
    fields.push(["declaredPages",r.pages.join(", ")],["usedPages",r.used_pages.join(", ") || "—"],
      ["uses",String(r.uses.length)]);
    if(r.bytes) fields.push(["streamSize",r.bytes+" bytes"]);
    for(const [label,value] of fields) {
      const field=document.createElement("div");field.className="field";
      const caption=document.createElement("label");caption.textContent=t(label);
      const pre=document.createElement("pre");pre.textContent=value;
      field.append(caption,pre);$("detail").append(field);
    }
    const actions=document.createElement("div");actions.className="inspector-actions";
    if(f) {
      const button=document.createElement("button");button.textContent=t("fontAnalysis");
      button.onclick=()=>openSelectedFont(f);actions.append(button);
    }
    if(r.ref) {
      const button=document.createElement("button");button.textContent=t("jumpObject");
      button.onclick=()=>jumpObject(r.ref);actions.append(button);
    }
    if(actions.childElementCount)$("detail").append(actions);
    inspectorStream(r.ref);
    inspectorCmap(node.ownerRef || node.ref);
    return;
  }
  drawBoxes([]);
  $("selection-kind").textContent=node.ref || "";
  const pre=document.createElement("pre");
  pre.className="object-detail";
  pre.textContent=node.value !== undefined ? JSON.stringify(node.value,null,2) : node.label;
  $("detail").replaceChildren(codeBlock(pre));
  inspectorStream(node.ref || node.ownerRef);
  inspectorCmap(node.ref || node.ownerRef);
}
function inspectorCmap(ref){
  if(!ref || !manifest?.structure.qpdf[1]['obj:'+ref]?.stream)return;
  const host=document.createElement('section');host.className='inspector-cmap';$("detail").append(host);
  const [num,gen]=ref.split(' ');
  const isToUnicode=manifest.resources.some(r=>r.font && manifest.structure.qpdf[1]['obj:'+r.ref]?.value?.['/ToUnicode']===ref);
  request(`/api/documents/${doc.id}/objects/${num}/${gen}/stream?decoded=true&length=1`).then(data=>{
    if(!host.isConnected || !data.cmap_ros)return;
    const title=document.createElement('h3');title.textContent=t(isToUnicode?'toUnicodeRos':'cmapRos')+' · '+ref;
    const table=document.createElement('table');
    for(const name of ['Registry','Ordering','Supplement']){
      const tr=document.createElement('tr'),th=document.createElement('th'),td=document.createElement('td');
      th.textContent=name;td.textContent=data.cmap_ros[name];tr.append(th,td);table.append(tr);
    }
    host.append(title,table);
  }).catch(()=>{});
}
function inspectorStream(ref) {
  if(!ref || !manifest?.structure.qpdf[1]["obj:"+ref]?.stream)return;
  const panel=document.createElement("details"), summary=document.createElement("summary");
  panel.className="inspector-section inspector-stream";
  summary.textContent=`${t("sourceStream")} · ${ref}`;
  const mode=document.createElement("select"), body=document.createElement("div");
  mode.setAttribute("aria-label",t("sourceStream"));
  mode.add(new Option(t("rawStream"),"raw"));
  mode.add(new Option(t("decodedStream"),"decoded"));
  panel.append(summary,mode,body);
  rememberDisclosure(panel,"inspector/sourceStream");
  $("detail").append(panel);
  let mounted=false;
  const show=()=>{
    if(!panel.open || !panel.isConnected)return;
    mounted=true;
    panel.dataset.node=`inspector-stream/${doc.id}/${ref}/${mode.value}`;
    body.replaceChildren();
    const content=document.createElement("div");
    // Each selection owns its viewer; late responses only update detached content.
    content.dataset.node=panel.dataset.node;
    const viewer=document.createElement("div");content.append(viewer);body.append(content);
    structureTree.stream(viewer,ref,mode.value==="decoded");
  };
  panel.addEventListener("toggle",()=>{if(!mounted)show();});
  mode.onchange=show;
  show();
}
function restoreSelection() {
  if(hoverFrame!==null)cancelAnimationFrame(hoverFrame);hoverFrame=null;lastHover=null;
  if(activeNode) inspectNode(activeNode, false);
  else showSelection(selected);
}
function highlightFontUse(use) {
  const box=use.page===currentPage && verified ? bounds.get(use.key) : null;
  drawBoxes(box?[box]:[]);
}
function highlightResource(resource) {
  drawBoxes(resource.uses.filter(u=>u.page===currentPage).map(u=>bounds.get(u.key)).filter(Boolean));
}
function jumpObject(ref, recordHistory = true) {
  const input=ref.trim(),unwrapped=input.startsWith("[") && input.endsWith("]")?input.slice(1,-1).trim():input;
  const match=unwrapped.match(/^(\d+)(?:\s+(\d+)\s+R)?$/);
  const normalized=match?`${Number(match[1])} ${Number(match[2] || 0)} R`:null;
  if(!normalized || !manifest?.structure.qpdf[1]["obj:"+normalized]) {status("noObject",true);return;}
  if(restoringHistory) return;
  if(recordHistory) saveNavigation();
  focusedObject=normalized;
  $("search-kind").value="object";
  $("mode").value="objects";$("search").value="";
  $("object-ref").value=normalized;
  structureTree.open.add("obj:"+normalized);
  buildTree();
  inspectNode(structureTree.object(normalized,normalized,"obj:"+normalized));
  $("tree").scrollTo(0,0);
  status("ready");
}
function drawBoxes(boxes) {
  $("overlay").replaceChildren();
  if(!verified) return;
  for(const box of boxes) {
    const rect=document.createElementNS("http://www.w3.org/2000/svg","rect");
    for(const [name,value] of Object.entries({
      x:box[0]*$("canvas").width,y:box[1]*$("canvas").height,
      width:(box[2]-box[0])*$("canvas").width,height:(box[3]-box[1])*$("canvas").height,
    })) rect.setAttribute(name,value);
    $("overlay").append(rect);
  }
}
function status(key, error = false, values = {}) {
  statusState = { key, error, values };
  $("status").textContent = t(key, values);
  $("status").classList.toggle("error", error);
  document.getElementById('analysis-error-details')?.remove();
  if(error){
    const details=document.createElement('details');details.id='analysis-error-details';
    const summary=document.createElement('summary');summary.textContent=t('errorDetails');
    const pre=document.createElement('pre');pre.textContent=key+(values.diagnostic?'\n'+values.diagnostic:'');
    details.append(summary,codeBlock(pre));$('status').after(details);
  }

}
function setBusy(value) {
  busy = value;
  document.body.classList.toggle("busy", value);
  $("open-start-screen").disabled = value;
  renderDocumentTabs();
}
const responseCache=new Map();let responseCacheBytes=0;
async function request(url, options) {
  const cacheable=!options && /\/objects\//.test(url);
  if(cacheable && responseCache.has(url)){const value=responseCache.get(url);responseCache.delete(url);responseCache.set(url,value);return value.data;}
  const response = await fetch(url, options);
  if (!response.ok) {
    let detail = {
      code: "error",
      values: { message: `HTTP ${response.status}` },
    };
    try {
      const received = (await response.json()).detail;
      if (received?.code) detail = received;
      else if (received) detail = {code:"invalidRequest"};
    } catch {}
    throw Object.assign(new Error(detail.code), {
      uiKey: detail.code,
      values: detail.values || {},
    });
  }
  const data=await response.json();
  if(cacheable){
    const bytes=Number(response.headers.get("content-length")) || JSON.stringify(data).length*2;
    if(bytes<=4*1024*1024){
      while(responseCache.size && (responseCacheBytes+bytes>16*1024*1024 || responseCache.size>=32)){
        const key=responseCache.keys().next().value;responseCacheBytes-=responseCache.get(key).bytes;responseCache.delete(key);
      }
      responseCache.set(url,{data,bytes});responseCacheBytes+=bytes;
    }
  }
  return data;
}

let keepaliveInterval=30000;
const documents=new Map();
let activeWelcome=null,welcomeSerial=0,draggedDocument=null;
function clearTabDrag(){
  draggedDocument=null;
  for(const item of $("document-tabs").querySelectorAll(".document-tab"))item.classList.remove("dragging","drop-before","drop-after");
}
function reorderDocument(source,target,after){
  if(busy || source===target || !documents.has(source) || !documents.has(target))return;
  const entries=[...documents],moving=entries.find(([id])=>id===source);
  const remaining=entries.filter(([id])=>id!==source);
  remaining.splice(remaining.findIndex(([id])=>id===target)+(after?1:0),0,moving);
  documents.clear();for(const [id,entry] of remaining)documents.set(id,entry);
  renderDocumentTabs();
}
async function addWelcomeTab(){
  if(busy)return;
  setBusy(true);
  try{
    await closeDocument({retain:true});
    activeWelcome="welcome-"+(++welcomeSerial);
    documents.set(activeWelcome,{welcome:true});
    $("close").disabled=false;
    status("ready");
  }finally{setBusy(false);}
}

function openStartScreen(){
  if(busy || !doc)return;
  const existing=[...documents].find(([,entry])=>entry.welcome);
  return existing ? activateDocument(existing[0]) : addWelcomeTab();
}

function renderDocumentTabs(){
  const bar=$("document-tabs");if(!bar)return;
  bar.hidden=documents.size===0;bar.classList.toggle("welcome-active",!!activeWelcome);bar.replaceChildren();
  for(const [id,entry] of documents){
    const item=document.createElement("div");item.className="document-tab";item.draggable=!busy;
    item.ondragstart=e=>{
      if(busy){e.preventDefault();return;}
      draggedDocument=id;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",id);item.classList.add("dragging");
    };
    item.ondragover=e=>{
      if(!draggedDocument || busy || draggedDocument===id)return;
      e.preventDefault();e.dataTransfer.dropEffect="move";
      for(const sibling of bar.querySelectorAll(".document-tab"))sibling.classList.remove("drop-before","drop-after");
      const rect=item.getBoundingClientRect();item.classList.add(e.clientX<rect.left+rect.width/2?"drop-before":"drop-after");
    };
    item.ondragleave=()=>item.classList.remove("drop-before","drop-after");
    item.ondrop=e=>{
      if(!draggedDocument)return;e.preventDefault();
      const source=draggedDocument,rect=item.getBoundingClientRect(),after=e.clientX>=rect.left+rect.width/2;
      clearTabDrag();reorderDocument(source,id,after);
    };
    item.ondragend=clearTabDrag;
    const tab=document.createElement("button");tab.type="button";tab.role="tab";
    const title=entry.welcome?t("newDocumentTab"):entry.doc.filename;
    tab.textContent=title;tab.title=title;
    tab.setAttribute("aria-selected",String(id===(doc?.id || activeWelcome)));tab.disabled=busy;
    tab.onclick=()=>activateDocument(id);
    const close=document.createElement("button");close.type="button";close.textContent="×";
    close.setAttribute("aria-label",t("closeDocumentTab",{name:title}));close.disabled=busy;
    close.onclick=()=>closeTab(id);item.append(tab,close);bar.append(item);
    tab.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight","Home","End","Delete"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      const ids=[...documents.keys()],index=ids.indexOf(id);
      if(e.key==="Delete"){closeTab(id);return;}
      const next=e.key==="Home"?0:e.key==="End"?ids.length-1:(index+(e.key==="ArrowRight"?1:-1)+ids.length)%ids.length;
      activateDocument(ids[next]).then(()=>bar.querySelector('[aria-selected="true"]')?.focus());
    };
  }
  const add=document.createElement("button");add.id="new-document-tab";add.type="button";add.textContent="+";
  add.setAttribute("aria-label",t("newDocumentTab"));add.title=t("newDocumentTab");add.disabled=busy;
  add.onclick=addWelcomeTab;
  bar.append(add);
}
let closingTab = null;
async function loadFiles(files){
  if(closingTab)await closingTab;
  if(busy){status("analysisBusy",true);return;}
  for(const file of files)await loadDocument(file);
}
async function activateDocument(id,internal=false){
  if(!id || id===(doc?.id || activeWelcome) || (!internal && busy))return;
  const saved=documents.get(id);if(!saved || (!saved.welcome && !saved.manifest))return;
  setBusy(true);$("workspace").inert=true;$("document-tools").inert=true;
  try{
    await closeDocument({retain:true});
    if(saved.welcome){activeWelcome=id;$("close").disabled=false;status("ready");return;}
    ({doc,manifest,original,traced,loadingTasks}=saved);
    thumbnails.setDocument(original,manifest.pages);
    modelIndex=new DocumentIndex(manifest);structureTree.index=modelIndex;
    lastStructureMode=saved.lastStructureMode;
    $("crop-only").checked=saved.cropOnly;setPicking(saved.picking);
    backHistory.push(...saved.back);forwardHistory.push(...saved.forward);
    $("filename").textContent=doc.filename;translateDocument();
    $("workspace").hidden=false;$("document-tools").hidden=false;$("welcome").hidden=true;$("close").disabled=false;
    await renewLease();
    if(doc?.id!==id)return;
    await restoreView(saved.view,true);
    positionReady=true;readingActive=true;saveReadingPosition();
  } catch(error){
    status(error.uiKey || "error",true,error.values || {message:error.message});
  } finally{
    $("workspace").inert=false;$("document-tools").inert=false;setBusy(false);updateHistoryButtons();
  }
}
function closeTab(id){
  const task=closeTabNow(id);closingTab=task;
  task.finally(()=>{if(closingTab===task)closingTab=null;});
  return task;
}
async function closeTabNow(id){
  if(!id || busy)return;
  if(id===(doc?.id || activeWelcome)){
    setBusy(true);
    try{
      const ids=[...documents.keys()],i=ids.indexOf(id),next=ids[i+1] || ids[i-1];
      await closeDocument();await activateDocument(next,true);
      if(!doc)status("closed");
    } finally{setBusy(false);}
  } else {
    const saved=documents.get(id);documents.delete(id);renderDocumentTabs();
    await Promise.allSettled((saved?.loadingTasks || []).map(task=>task.destroy()));
    if(!saved?.welcome)await fetch(`/api/documents/${id}`,{method:"DELETE"}).catch(()=>{});
  }
}
// Inactive tabs keep their own server leases; never substitute another document.
setInterval(async()=>{
  for(const [id,saved] of documents){
    if(saved.welcome || id===doc?.id || saved.renewing || Date.now()<(saved.nextRenew || 0))continue;
    saved.renewing=true;saved.nextRenew=Date.now()+keepaliveInterval;
    try{
      const lease=await request(`/api/documents/${id}/keepalive`,{method:"POST"});
      saved.nextRenew=Date.now()+Math.max(1000,lease.keepalive_ms);
    }
    catch(error){
      if(["noDocument","documentExpired"].includes(error.uiKey) && id!==doc?.id){
        documents.delete(id);
        await Promise.allSettled((saved.loadingTasks || []).map(task=>task.destroy()));
        renderDocumentTabs();
      }
    } finally{saved.renewing=false;}
  }
},1000);

let leaseTimer=null, leaseExpiry=null;
function stopLease(){
  clearInterval(leaseTimer);leaseTimer=null;leaseExpiry=null;
  $("document-expiry").textContent="";
}
async function renewLease(){
  const id=doc?.id;if(!id)return;
  try {
    const result=await request(`/api/documents/${id}/keepalive`,{method:"POST"});
    if(doc?.id!==id)return;
    keepaliveInterval=Math.max(1000,result.keepalive_ms);
    leaseExpiry=result.expires_at;
    $("document-expiry").textContent=leaseExpiry?t("documentExpiry",{time:new Date(leaseExpiry*1000).toLocaleTimeString(document.documentElement.lang,{hour:"2-digit",minute:"2-digit"})}):"";
    if(leaseTimer===null)leaseTimer=setInterval(renewLease,Math.max(1000,result.keepalive_ms));
  } catch(error){
    if(doc?.id===id && ["noDocument","documentExpired"].includes(error.uiKey)){
      await closeTab(id);status("documentExpired",true);
    }
  }
}
window.addEventListener("pagehide",()=>{
  if(pendingDocument && pendingDocument.id!==doc?.id)fetch(`/api/documents/${pendingDocument.id}/close`);
  for(const [id,saved] of documents)if(!saved.welcome && id!==doc?.id)fetch(`/api/documents/${id}/close`);
  if(doc)fetch(`/api/documents/${doc.id}/close`);
});
window.addEventListener("pageshow",event=>{if(event.persisted)renewLease();});

async function closeDocument({retain=false}={}) {
  saveReadingPosition();positionReady=false;readingActive=false;
  closeOverlapPicker();
  const closingId=doc?.id;
  if(activeWelcome && !retain)documents.delete(activeWelcome);
  activeWelcome=null;
  if(retain && doc && manifest){
    documents.set(doc.id,{doc,manifest,original,traced,loadingTasks,view:captureView(),
      back:[...backHistory],forward:[...forwardHistory],picking,lastStructureMode,
      cropOnly:$("crop-only").checked,boxesOpen:$("page-boxes-panel").open,nextRenew:Date.now()+keepaliveInterval});
  } else if(closingId)documents.delete(closingId);
  thumbnails.setDocument(null);
  stopLease();
  $("scope").value="all";$("search-kind").value="text";$("search").value="";$("paint-only").checked=false;
  fontViewer.close();
  clearTimeout(pinchTimer);pinchTimer=null;pendingPinch=null;
  renderSerial++;
  renderTasks.forEach((t) => t.cancel());
  if(!retain)await Promise.allSettled(loadingTasks.map((task) => task.destroy()));
  loadingTasks = [];
  renderTasks = [];renderedPages=[];
  window.__probe = null;
  limitedRenderScale=null;showZoomLimit();
  if (doc && !retain) {try {await fetch(`/api/documents/${doc.id}`, { method: "DELETE" });} catch {}}
  doc = manifest = original = traced = null;
  textExtraction=null;
  bounds.clear();
  clearTimeout(searchTimer);cancelAnimationFrame(hoverFrame);
  responseCache.clear();responseCacheBytes=0;pageLoads.clear();
  rows=new Map();modelIndex=hitIndex=null;commandElements.clear();lastHover=null;
  for(const host of commandHosts)host.dispose?.();commandHosts.length=0;treePage=null;
  structureTree.reset(); $("tree").replaceChildren();$("detail").replaceChildren();$("overlay").replaceChildren();
  $("canvas").width=$("canvas").height=1;
  commandOpen.clear(); groupKeys.clear();groupBoxCache.clear();
  backHistory.length=forwardHistory.length=0; focusedObject=null;historyGroup=null;keyboardNavigation=false;
  updateHistoryButtons();
  selected = detailKey = activeNode = null;
  syncObjectReference(null);
  $("workspace").hidden = true;
  $("document-tools").hidden = true;
  $("welcome").hidden = false;
  $("close").disabled = true;
  $("filename").textContent = t("noFile");
  renderDocumentTabs();
}

let progressState=null, progressTimer=null;
function drawLoadingProgress() {
  if(!progressState) return;
  const {stage,completed,total,started}=progressState;
  if(stage==="queued"){ $("progress-bar").value=0;return; }
  const measured=total>0;
  const elapsed=Math.max(0,(performance.now()-started)/1000);
  const percent=measured ? Math.min(100,Math.round(completed/total*100)) : null;
  const remaining=measured && completed>0 && completed<total && elapsed>=1 ? " · "+t("progressRemaining",{seconds:Math.ceil(elapsed*(total-completed)/completed)}) : "";
  const detail=measured ? `${completed} / ${total} (${percent}%)${remaining}`
    : `${Math.floor(elapsed)} s`;
  $("progress-label").textContent=t("progress_"+stage)+" — "+detail;
  if(measured)$("progress-bar").value=percent;else $("progress-bar").removeAttribute("value");
  $("progress-bar").setAttribute("aria-valuetext",t("progress_"+stage)+" — "+detail);
}
function loadingProgress(stage, completed=null, total=null) {
  $("load-progress").hidden=false;
  const started=progressState?.stage===stage ? progressState.started : performance.now();
  progressState={stage,completed,total,started};
  drawLoadingProgress();
  if(progressTimer===null) progressTimer=setInterval(drawLoadingProgress,250);
}
function finishLoadingProgress() {
  clearInterval(progressTimer);progressTimer=null;progressState=null;
  $("load-progress").hidden=true;
}
async function uploadDocument(file) { return openFile(file); }
async function waitForAnalysis() {
  for(;;) {
    const progress=await request(`/api/documents/${doc.id}/progress`);
    if(progress.state==="complete") return;
    if(progress.state==="failed") throw Object.assign(new Error(progress.error.code),{
      uiKey:progress.error.code,values:progress.error.values});
    if(progress.state==="queued"){
      loadingProgress("queued");
      $("progress-label").textContent=t("progress_queued",{position:progress.position});
    } else loadingProgress(progress.stage,progress.completed,progress.total);
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
}

let pendingDocument=null;
async function loadDocument(file, sample) {
  if(closingTab)await closingTab;
  if(busy){status("analysisBusy",true);return;}
  setBusy(true);
  let candidate=null,pendingTimer=null,swapped=false,replacedWelcomeEntries=null;
  const previousTab=doc?.id || activeWelcome;
  const welcomeToReplace=activeWelcome;
  try {
    if(file){
      const header=new TextDecoder("latin1").decode(await file.slice(0,1024).arrayBuffer());
      if(!header.includes("%PDF-")){status("invalidPdf",true);return;}
    }
    status("analyzing");
    loadingProgress(file?"upload":"structure");
    await prepareBinaries();
    candidate = file ? await uploadDocument(file) : await request(`/api/demo?background=true${sample ? `&sample=${encodeURIComponent(sample)}` : ""}`, {method:"POST"});
    pendingDocument=candidate;
    pendingTimer=setInterval(()=>request(`/api/documents/${candidate.id}/keepalive`,{method:"POST"}).catch(()=>{}),30000);
    let password;
    if(candidate.password_required){
      finishLoadingProgress();password=await askPassword(candidate,request);
      if(password===null){
        await fetch(`/api/documents/${candidate.id}`,{method:"DELETE"}).catch(()=>{});
        status("cancelled");return;
      }
    }
    await closeDocument({retain:true});
    doc=candidate;swapped=true;$("workspace").inert=true;$("document-tools").inert=true;setPicking(true);
    await renewLease();
    await waitForAnalysis();
    loadingProgress("manifest");
    const [index,structure]=await Promise.all([
      request(`/api/documents/${doc.id}/manifest?compact=true&part=index`),
      request(`/api/documents/${doc.id}/manifest?part=structure`),
    ]);
    manifest={...index,structure};
    modelIndex=new DocumentIndex(manifest);structureTree.index=modelIndex;
    loadingProgress("preview");
    const buffers=await Promise.all(["original","trace"].map(variant=>pdfBytes(doc.id,variant)));
    loadingTasks = ["original", "trace"].map((variant,index) =>
      pdfjs.getDocument({
        ...pdfOptions,
        password,
        data: buffers[index],
        useWorkerFetch:false, BinaryDataFactory,
      }),
    );
    [original, traced] = await Promise.all(
      loadingTasks.map((task) => {
        const limitedPages=new Set(), reducedPages=new Set();
        task.onImagePreviewReduced=({pageIndex})=>reducedPages.add(pageIndex+1);
        task.onImageSizeLimit=({pageIndex})=>limitedPages.add(pageIndex+1);
        return task.promise.then(pdf=>{pdf.imageSizeLimitedPages=limitedPages;pdf.imagePreviewReducedPages=reducedPages;return pdf;});
      }),
    );
    thumbnails.setDocument(original,manifest.pages);
    password=undefined;
    $("filename").textContent = doc.filename;
    translateDocument();
    $("workspace").hidden = false;
    $("document-tools").hidden = false;
    $("welcome").hidden = true;
    $("close").disabled = false;
    const remembered=readPosition(doc.fingerprint,manifest.pages.length);
    currentPage = remembered?.page || 1;
    $("zoom").value="fit";
    if(remembered && remembered.zoom!=="fit")setZoomValue(Number(remembered.zoom));
    if(welcomeToReplace && documents.has(welcomeToReplace)){
      replacedWelcomeEntries=[...documents];
      const entries=replacedWelcomeEntries.map(([id,value])=>id===welcomeToReplace?[doc.id,{doc}]:[id,value]);
      documents.clear();for(const [id,value] of entries)documents.set(id,value);
    }else documents.set(doc.id,{doc});
    renderDocumentTabs();
    await renderPage();
    if(window.__probe){
      if(remembered)$("preview-scroll").scrollTo(remembered.x*renderedScale,remembered.y*renderedScale);
      positionReady=true;readingActive=true;saveReadingPosition();
    }
  } catch (error) {
    if(swapped){
      await closeDocument();
      if(replacedWelcomeEntries){documents.clear();for(const [id,value] of replacedWelcomeEntries)documents.set(id,value);}
      await activateDocument(previousTab || documents.keys().next().value,true);
    }
    else if(candidate)await fetch(`/api/documents/${candidate.id}`,{method:"DELETE"}).catch(()=>{});
    status(error.uiKey || "error",true,error.values || {message:error.message});
  } finally {
    clearInterval(pendingTimer);pendingDocument=null;$("workspace").inert=false;$("document-tools").inert=false;
    finishLoadingProgress();
    setBusy(false);
  }
}

const flatten=flattenRows;

const pageLoads=new Map();
async function ensurePage(number){
  if(manifest.pages[number-1]?.rows)return;
  const id=doc.id;
  if(!pageLoads.has(number))pageLoads.set(number,(async()=>{
    const data=await request(`/api/documents/${id}/manifest?compact=true&page=${number}`);
    if(doc?.id!==id)return;
    modelIndex.addPage(data.page,data.sources);
  })().finally(()=>pageLoads.delete(number)));
  await pageLoads.get(number);
}
let renderedPages=[];
async function renderPage() {
  const rememberAfterRender=positionReady || !!readingActive;positionReady=false;clearTimeout(positionTimer);
  closeOverlapPicker();
  const requestedPage=currentPage,requestedDocument=doc?.id;
  thumbnails.setCurrent(currentPage);
  const serial = ++renderSerial;
  window.__probe = null;
  verified=false;
  $("pick").disabled=true;
  renderTasks.forEach((t) => t.cancel());
  try{await ensurePage(requestedPage);}catch(error){
    if(serial===renderSerial)status(error.uiKey || "error",true,error.values || {message:error.message});
    return;
  }
  if(serial!==renderSerial || currentPage!==requestedPage || doc?.id!==requestedDocument)return;
  await Promise.allSettled(renderTasks.map((t) => t.promise));
  if (serial !== renderSerial) return;
  for(const page of renderedPages)if(page.pageNumber!==currentPage)page.cleanup();
  renderedPages=renderedPages.filter(page=>page.pageNumber===currentPage);
  status("rendering");
  const samePage=treePage===currentPage;
  if(!samePage){selected = detailKey = activeNode = null;syncObjectReference(null);}
  lastHover=null;
  verified = false;
  $("pick").disabled=true;
  bounds.clear();groupBoxCache.clear();
  $("overlay").replaceChildren();
  emptyDetail();
  const pageInfo = manifest.pages[currentPage - 1];
  rows = modelIndex.pages.get(currentPage).byKey;
  if(!samePage){buildTree();treePage=currentPage;}
  $("first-page").disabled = $("prev").disabled = currentPage === 1;
  $("last-page").disabled = $("next").disabled = currentPage === manifest.pages.length;
  $("page-number").max = manifest.pages.length;
  $("page-number").value = currentPage;
  $("page").value = String(currentPage);
  try {
    const [page, tracePage] = await Promise.all([
      original.getPage(currentPage),
      traced.getPage(currentPage),
    ]);
    if (serial !== renderSerial) return;
    renderedPages=[page,tracePage];
    const base=boxViewport(page,pageInfo,1);
    const panel=$("preview-scroll"), padding=getComputedStyle(panel);
    const availableWidth=panel.clientWidth-parseFloat(padding.paddingLeft)-parseFloat(padding.paddingRight)-2;
    const availableHeight=panel.clientHeight-parseFloat(padding.paddingTop)-parseFloat(padding.paddingBottom)-2;
    const requestedScale = $("zoom").value==="fit" ? Math.min(Math.max(1,availableWidth)/base.width,Math.max(1,availableHeight)/base.height) : Number($("zoom").value);
    const scale = boundedScale(base,requestedScale);
    renderedScale=scale;
    const viewport = boxViewport(page,pageInfo,scale);
    const displayCanvas = $("canvas"), canvas = document.createElement("canvas"),
      traceCanvas = document.createElement("canvas");
    for (const c of [canvas, traceCanvas]) {
      c.width = Math.ceil(viewport.width);
      c.height = Math.ceil(viewport.height);
      c.getContext("2d", {alpha:false,willReadFrequently:true});
    }
    $("overlay").setAttribute("width", canvas.width);
    $("overlay").setAttribute("height", canvas.height);
    $("overlay").setAttribute(
      "viewBox",
      `0 0 ${canvas.width} ${canvas.height}`,
    );
    // BBoxes are recorded only on the first render; discard them when zoom changes.
    tracePage.recordedBBoxes = null;
    const annotationMode = pdfjs.AnnotationMode.DISABLE;
    renderTasks = [
      page.render({ canvas, viewport, annotationMode }),
      tracePage.render({
        canvas: traceCanvas,
        viewport,
        annotationMode,
        recordOperations: false,
      }),
    ];
    await Promise.all(renderTasks.map((t) => t.promise));
    if(serial!==renderSerial)return;
    // Compare fresh canvases through the same normal rasterization path. The
    // instrumentation renderer is a separate pass, never the reference raster.
    let difference=pixelDifference(canvas,traceCanvas);
    const replayed=difference.pixels!==0;
    if(replayed) {
      // The first streamed render can yield at different points after adding
      // source tags. Chrome can rasterize those batches differently. Replay both
      // complete operator lists once; acceptance still requires exact equality.
      renderTasks=[page.render({canvas,viewport,annotationMode}),
        tracePage.render({canvas:traceCanvas,viewport,annotationMode,recordOperations:false})];
      await Promise.all(renderTasks.map(task=>task.promise));
      if(serial!==renderSerial)return;
      difference=pixelDifference(canvas,traceCanvas);
    }
    const trackingTask=tracePage.render({canvas:traceCanvas,viewport,annotationMode,recordOperations:true});
    renderTasks.push(trackingTask);await trackingTask.promise;
    const operators = await tracePage.getOperatorList({ annotationMode });
    if (serial !== renderSerial) return;
    bounds = collectBounds(
      operators,
      tracePage.recordedBBoxes,
      manifest.prefix,
      currentPage,
      pdfjs.OPS,
    );
    hitIndex=new HitIndex(modelIndex.pages.get(currentPage).rows,bounds);
    displayCanvas.width=canvas.width;displayCanvas.height=canvas.height;
    displayCanvas.getContext("2d").drawImage(canvas,0,0);
    limitedRenderScale=scale<requestedScale*(1-1e-10)?scale:null;showZoomLimit();
    showBoxDetails(pageInfo,page.rotate);drawPageBoxes(pageInfo,viewport,canvas.width,canvas.height);
    const imageSizeLimited = original.imageSizeLimitedPages.has(currentPage) || traced.imageSizeLimitedPages.has(currentPage);
    verified = difference.pixels === 0 && !imageSizeLimited;
    const paints = [...rows.values()].filter((r) => r.paint);
    const tagged = paints.filter((r) => bounds.has(r.key)).length;
    const mapped = paints.filter((r) => bounds.get(r.key)).length;
    const unexpected = [...bounds.keys()].filter((key) => !rows.has(key));
    if (unexpected.length) verified = false;
    $("pick").disabled=!verified;
    $("pick").title=t(verified?"overlapHelp":"selectionUnavailable");
    $("selection-warning").hidden=verified;
    $("selection-warning").textContent=t("selectionUnavailable");
    window.__probe = {
      page: currentPage,
      tagged,
      expected: paints.length,
      mapped,
      unexpected,
      difference,
      replayed,
      verified,
      imageSizeLimited,
      imagePreviewReduced: original.imagePreviewReducedPages.has(currentPage) || traced.imagePreviewReducedPages.has(currentPage),
      bounds: Object.fromEntries(bounds),
      rows: [...rows.values()],
    };
    translateVerification();
    if(samePage)restoreSelection();
    positionReady=rememberAfterRender;
    saveReadingPosition();
    document.dispatchEvent(new Event("pdf-render-complete"));
    status(window.__probe.imageSizeLimited ? "renderedImageLimit" : verified ? (window.__probe.imagePreviewReduced ? "renderedImageReduced" : "rendered") : "mismatch", !verified);
  } catch (error) {
    if (error.name !== "RenderingCancelledException" && serial === renderSerial)
      status(
        error.uiKey || "error",
        true,
        error.values || { message: error.message },
      );
  }
}

let lastStructureMode="document";
function syncModeTabs() {
  const mode=$("mode").value;
  const structure=!["fonts","checks"].includes(mode);
  if(structure)lastStructureMode=mode;
  for(const tab of $("mode-tabs").querySelectorAll('[role="tab"]')) {
    const active=tab.dataset.mode===(structure?"structure":mode);
    tab.setAttribute("aria-selected",String(active));
    tab.tabIndex=active?0:-1;
  }
  $("structure-views").hidden=!structure;
  for(const radio of document.querySelectorAll('[name="structure-view"]'))radio.checked=radio.value===lastStructureMode;
  $("tree-content").setAttribute("aria-labelledby",structure?"tab-structure":"mode-"+mode);
  const key=mode==="fonts"?"searchFonts":mode==="checks"?"searchChecks":mode==="resources"?"searchResources":mode==="commands"?"searchCommands":"searchObjects";
  $("document-tools").hidden=!doc;
  document.querySelector(".tree-search-row").hidden=!structure;
  const byObject=$("search-kind").value!=="text";
  updateCaseTooltip();$("search-case").hidden=byObject;$("search").hidden=byObject;$("object-ref").hidden=!byObject;$("jump-object").hidden=!byObject;
  $("search").placeholder=t(key);
}
let countFrame=null;
let globalSearchRun=0, globalSearchCount=null;
async function searchDocumentCommands(query, run, documentId, mode) {
  const valid=()=>run===globalSearchRun && doc?.id===documentId &&
    $("mode").value===mode && $("search").value===query;
  const progress=document.createElement("div");progress.className="global-search-progress";
  progress.setAttribute("role","status");$("tree").append(progress);
  const pages=manifest.pages, textSource=traced, textPrefix=manifest.prefix;
  let incompleteText=false;
  try {
    for(const page of pages) {
      if(!valid())return;
      progress.textContent=t("searchPageProgress",{page:page.number,total:pages.length});
      if(!page.rows)await ensurePage(page.number);
      if(!valid())return;
      let text=new Map();
      try{
        const pdfPage=await textSource.getPage(page.number);
        text=collectSourceText((await pdfPage.getTextContent({includeMarkedContent:true,disableNormalization:true})).items,textPrefix,page.number);
      }catch{incompleteText=true;}
      if(!valid())return;
      const matches=modelIndex.pages.get(page.number).rows
        .filter(row=>searchMatches(row.text+" "+row.stream+" "+(text.get(row.key)||""),query))
        .map(row=>({...row,searchText:searchMatches(row.text+" "+row.stream,query)?undefined:text.get(row.key),children:[]}));
      if(matches.length) {
        const branch=document.createElement("details");branch.className="global-command-results";branch.open=true;
        branch.dataset.page=page.number;
        const summary=document.createElement("summary");
        summary.textContent=`${t("page")} ${page.number} · ${t("commands")} (${matches.length})`;
        const content=document.createElement("div");content.className="command-children";
        branch.append(summary,content);progress.before(branch);
        appendCommands(matches,content,page.number);
        globalSearchCount+=matches.length;updateTreeCount();
      }
    }
    if(valid()){if(incompleteText)progress.textContent=t("searchIncomplete");else progress.remove();}
  } catch(error) {
    if(valid())progress.textContent=t("searchIncomplete")+" "+t(error.uiKey || "error",error.values || {message:error.message});
  }
}
function updateTreeCount(){
  if(!manifest)return;
  if(globalSearchCount!==null){
    $("command-count").textContent=t("searchMatchCount",{count:globalSearchCount});
    $("command-count").title=$("command-count").textContent;
    $("command-count").setAttribute("aria-label",$("command-count").textContent);return;
  }
  const commands=$("mode").value==="commands";
  const total=commands?rows.size:structureTree.total || 0;
  const count=commands?$("tree").querySelectorAll(".command").length:$("tree").querySelectorAll(":scope > .object-node").length;
  $("command-count").textContent=`${Math.min(count,total)} / ${total}`;
  $("command-count").title=t("rowCount",{count:Math.min(count,total),total});
  $("command-count").setAttribute("aria-label",$("command-count").title);
}
const treeObserver=new MutationObserver(()=>{
  if(countFrame!==null)return;
  countFrame=requestAnimationFrame(()=>{countFrame=null;treeObserver.disconnect();highlightSearchMatches();treeObserver.observe($("tree"),{childList:true,subtree:true,characterData:true});updateTreeCount();});
});
treeObserver.observe($("tree"),{childList:true,subtree:true,characterData:true});
function buildTree() {
  commandTextObserver.disconnect();
  const searchRun=++globalSearchRun;globalSearchCount=null;
  delete $("tree").loadAll;delete $("tree").ensureNode;
  if(!manifest) return;
  const mode=$("mode").value;
  syncModeTabs();
  $("tree").setAttribute("aria-label",t(({document:"documentStructure",pages:"pagesView",resources:"resource",objects:"objects",commands:"commands",fonts:"Font",checks:"printChecks"})[mode]));
  $("paint-only").parentElement.hidden=mode!=="commands";
  $("scope").hidden=!["resources","fonts"].includes(mode);
  $("font-analysis").hidden=mode!=="fonts";
  $("tree-primary-actions").hidden=!["fonts","resources","commands"].includes(mode);
  updateSearchClear();
  document.querySelector(".tree-filters").hidden=["fonts","checks"].includes(mode);
  document.querySelector(".tree-tools").hidden=mode==="checks";
  $("object-ref").title=t($("search-kind").value==="command"?"commandJumpHelp":"objectJumpHelp");
  $("object-ref").placeholder=$("search-kind").value==="command"?"#709":t("objectJumpExample");
  $("object-ref").setAttribute("aria-label",t($("search-kind").value==="command"?"commandJumpLabel":"objectRef"));
  $("clear-object-focus").title=t("clearSearch");
  for(const host of commandHosts)host.dispose?.();commandHosts.length=0;
  groupKeys.clear();commandElements.clear();lastHover=null;
  if(mode === "commands") {
    $("tree").replaceChildren();
    appendCommands(manifest.pages[currentPage-1].rows,$("tree"),currentPage);
  } else {
    structureTree.render(mode,currentPage,$("search").value,$("scope").value);
    if(mode==="objects" && focusedObject) $("tree").replaceChildren(
      structureTree.element(structureTree.object(focusedObject,focusedObject,"obj:"+focusedObject)));
  }
  const query=$("search").value;
  if(query && ["document","pages","objects"].includes(mode) && !focusedObject){
    globalSearchCount=structureTree.total;
    void searchDocumentCommands(query,searchRun,doc.id,mode);
  }
  updateTreeCount();
}

function updateCaseTooltip(){
  $("search-case-tooltip").textContent=t($("search-case").getAttribute('aria-pressed')==='true'?'matchCaseOn':'matchCaseOff');
}
function hideCaseTooltip(){ $("search-case-tooltip").hidden=true; }
function showCaseTooltip(){
  const button=$("search-case"),tooltip=$("search-case-tooltip");
  if(button.hidden)return;
  updateCaseTooltip();
  const rect=button.getBoundingClientRect();
  tooltip.hidden=false;
  tooltip.style.left=Math.max(8,Math.min(rect.right-tooltip.offsetWidth,innerWidth-tooltip.offsetWidth-8))+"px";
  tooltip.style.top=(rect.bottom+6)+"px";
}
$("search-case").addEventListener("mouseenter",showCaseTooltip);
$("search-case").addEventListener("mouseleave",hideCaseTooltip);
$("search-case").addEventListener("focus",showCaseTooltip);
$("search-case").addEventListener("blur",hideCaseTooltip);
$("search-case").addEventListener("keydown",event=>{if(event.key==="Escape")hideCaseTooltip();});
window.addEventListener("resize",hideCaseTooltip);
document.addEventListener("scroll",hideCaseTooltip,true);
$("search-kind").addEventListener("change",hideCaseTooltip);
function searchMatches(text,query){
  return $("search-case").getAttribute('aria-pressed')==='true'
    ? text.includes(query) : text.toLowerCase().includes(query.toLowerCase());
}
$("search-case").onclick=()=>{
  const button=$("search-case");button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
  updateCaseTooltip();clearTimeout(searchTimer);buildTree();
};
const rawCommandRows=new Set();
const textOperators=new Set(["Tj","TJ","'",'"']);
let commandTextDocument=null, commandTextCache=new Map(), commandTextQueue=Promise.resolve();
const commandTextObserver=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
    commandTextObserver.unobserve(entry.target);
    entry.target.loadText();
  }
});
function commandTextTag(row,el,{interactive=true}={}){
  const tag=document.createElement("span");tag.className="command-text";
  el.querySelector(".op").after(tag);
  const documentId=doc.id, toggleKey=documentId+'/'+row.key;
  const op=el.querySelector('.op');
  let available=false;
  const display=()=>{
    const raw=interactive && rawCommandRows.has(toggleKey);
    op.textContent=raw?row.text:row.operator;tag.hidden=raw;
    op.classList.toggle('text-toggle',raw);op.tabIndex=raw?0:-1;
    op.title=raw?t('showDecodedText'):t('pdfSyntaxHint');
  };
  const toggle=event=>{
    if(!available || (event.type==='keydown' && !['Enter',' '].includes(event.key)))return;
    event.preventDefault();event.stopPropagation();
    if(selected!==row.key || activeNode){void el.onclick();el.focus();return;}
    if(rawCommandRows.has(toggleKey))rawCommandRows.delete(toggleKey);else rawCommandRows.add(toggleKey);
    display();(rawCommandRows.has(toggleKey)?op:tag).focus();
  };
  if(interactive){
    tag.tabIndex=0;tag.setAttribute('role','button');tag.setAttribute('aria-label',t('showRawCommand'));
    tag.onclick=toggle;tag.onkeydown=toggle;
    op.addEventListener('click',event=>{if(rawCommandRows.has(toggleKey))toggle(event);});
    op.addEventListener('keydown',event=>{if(rawCommandRows.has(toggleKey))toggle(event);});
  }
  tag.loadText=()=>{
    if(row.searchText!==undefined){
      available=true;display();
      const span=document.createElement('span');span.className='pdf-annotation pdf-annotation-tag';
      span.textContent=row.searchText;span.title=t('extractedText');tag.replaceChildren(span);return;
    }
    if(commandTextDocument!==documentId){commandTextDocument=documentId;commandTextCache=new Map();}
    const key=[row.font?.ref,row.stream,row.index].join('/');
    if(!commandTextCache.has(key)){
      const pending=commandTextQueue.then(async()=>{
        if(doc.id!==documentId)throw new Error('stale');
        if(!row.font?.ref)throw new Error('no font');
        const [num,gen]=row.font.ref.split(' '),[stream,generation]=row.stream.split(' ');
        return request(`/api/documents/${documentId}/objects/${num}/${gen}/font-program?`+
          new URLSearchParams({node_stream:stream,node_generation:generation,node_index:row.index}));
      });
      commandTextCache.set(key,pending);
      commandTextQueue=pending.catch(()=>{});
      pending.catch(()=>{if(commandTextCache.get(key)===pending)commandTextCache.delete(key);});
    }
    commandTextCache.get(key).then(data=>{
      if(!tag.isConnected || doc.id!==documentId)return;
      const parts=commandTextParts(data.node,{vertical:row.font?.encoding?.endsWith('-V')===true});
      if(!parts.some(part=>['unicode','font','candidate'].includes(part.kind)))return;
      available=true;display();
      tag.replaceChildren();
      for(const part of parts){
        const span=document.createElement('span');span.className='pdf-annotation pdf-annotation-tag text-'+part.kind;
        const prefix=part.kind==='unicode'?'ToUnicode':t(part.kind==='font'?'treeFontMapping':part.kind==='candidate'?'treeFontCandidate':part.kind==='incomplete'?'treeTextIncomplete':'treeTextUnknown');
        span.textContent=['unicode','font'].includes(part.kind)?part.text:prefix+(part.text?': '+part.text:'');
        span.title=prefix+(part.text?': '+part.text:'')+(part.source?' · '+part.source:'');tag.append(span);
      }
    }).catch(()=>{
      if(tag.isConnected){tag.replaceChildren();el.querySelector('.op').textContent=row.text;}
    });
  };
  el.loadText=tag.loadText;
  commandTextObserver.observe(el);
}
function appendCommands(items, parent, page, streamRef=null) {
  const query=$("mode").value==="commands" ? $("search").value : "";
  const paintOnly=$("mode").value==="commands" && $("paint-only").checked;
  const rowElement = (row, summary=false) => {
    const el=document.createElement(summary?"summary":"div");
    el.className="command"+(row.paint?" paint":"");
    el.dataset.key=row.key;el.tabIndex=0;
    if(!commandElements.get(row.key)?.isConnected)commandElements.set(row.key,el);
    for(const [cls,text] of [["dot",""],["index","#"+row.index],["op",row.text],["ref",row.stream]]) {
      if(cls==="ref" && row.stream===streamRef)continue;
      const span=document.createElement("span");span.className=cls+(cls==="op"?" pdf-syntax":cls==="dot"?"":" pdf-annotation pdf-annotation-tag");span.textContent=text;span.title=t(cls==="op"?"pdfSyntaxHint":"appAnnotation");el.append(span);
    }
    if(textOperators.has(row.operator))commandTextTag(row,el);
    el.title=row.text+"\n"+row.stream+" · "+row.key;
    el.onmousemove=()=>{if(page===currentPage) scheduleHover(row.key);};
    el.onmouseleave=restoreSelection;
    el.onclick=async()=>{
      if(selected!==row.key || page!==currentPage || activeNode)saveNavigation();
      if(page!==currentPage) {currentPage=page;await renderPage();}
      select(row.key);
    };
    el.selectFromKeyboard=el.onclick;
    el.onkeydown=e=>{if(e.key==="Enter" && !summary) el.click();};
    return el;
  };
  const groups=groupOperations(items), models=new Map(), parents=new Map();
  const scan=groups.map(node=>[node,null]);
  while(scan.length){const [node,parentKey]=scan.pop();models.set(node.row.key,node);parents.set(node.row.key,parentKey);if(node.children.length)groupKeys.set(node.row.key,node);for(const child of node.children)scan.push([child,node.row.key]);}
  const filtered=(query || paintOnly) ? flatten(items).filter(row=>(!paintOnly || row.paint) && searchMatches(row.text+" "+row.stream,query)).map(row=>({row,children:[]})) : null;
  if((filtered?.length ?? models.size)>1000) {
    const view=new VirtualCommands(parent,filtered || groups,{tree:$("tree"),open:commandOpen,rowElement,
      selected:()=>selected,onElement:(key,el)=>commandElements.set(key,el),
      onRemove:(key,el)=>{if(commandElements.get(key)===el)commandElements.delete(key);}});
    commandHosts.push(view);return;
  }
  const branches=new Map();
  commandHosts.push({reveal:key=>{
    if(!models.has(key))return null;
    const path=[];for(let k=parents.get(key);k;k=parents.get(k))path.unshift(k);
    for(const k of path)branches.get(k)?.setBranchOpen(true);
    return commandElements.get(key);
  }});
  function append(nodes, target) {
    for(const node of nodes) {
      if(node.children.length) {
        const group=document.createElement("details");
        group.className="command-group";
        group.open=commandOpen.get(node.row.key) ?? false;
        branches.set(node.row.key,group);
        group.append(rowElement(node.row,true));
        const children=document.createElement("div");children.className="command-children";
        group.append(children);
        let loaded=false;
        const fill=()=>{if(!loaded){loaded=true;append(node.children,children);}};
        group.ontoggle=()=>{if(group.isConnected){commandOpen.set(node.row.key,group.open);if(group.open)fill();}};
        group.setBranchOpen=(open,recursive=false)=>{
          group.open=open;
          commandOpen.set(node.row.key,open);
          if(open)fill();
          if(recursive) for(const child of children.children)
            if(child.setBranchOpen) child.setBranchOpen(open,true);
        };
        const summary=group.firstElementChild, selectRow=summary.onclick;
        summary.onclick=event=>{
          if(event.altKey) {
            event.preventDefault();
            group.setBranchOpen(!group.open,true);
          } else selectRow(event);
        };
        target.append(group);
        if(group.open)fill();
      } else target.append(rowElement(node.row));
    }
  }
  if(query || paintOnly) {
    for(const row of flatten(items)) if((!paintOnly || row.paint) && searchMatches(row.text+" "+row.stream,query))
      parent.append(rowElement(row));
  } else append(groups,parent);
}

function findCommand(key) {
  const existing=commandElements.get(key);
  if(existing?.isConnected)return existing;
  for(const host of commandHosts){const element=host.reveal?.(key);if(element)return element;}
  return null;
}
function groupBox(key) {
  if(groupBoxCache.has(key))return groupBoxCache.get(key);
  const group=groupKeys.get(key);if(!group)return null;
  let box=null;const stack=[group];
  while(stack.length){const node=stack.pop(),b=bounds.get(node.row.key);if(b)box=box?[Math.min(box[0],b[0]),Math.min(box[1],b[1]),Math.max(box[2],b[2]),Math.max(box[3],b[3])]:[...b];stack.push(...node.children);}
  groupBoxCache.set(key,box);return box;
}
function syncObjectReference(ref) {
  if($("search-kind").value==="command")return;
  $("object-ref").value=typeof ref==='string' && /^\d+ \d+ R$/.test(ref) ? ref : "";
}
function select(key) {
  syncObjectReference(rows.get(key)?.stream);
  activeNode=null;
  selected = key;
  document
    .querySelectorAll("#tree .selected")
    .forEach((el) => el.classList.remove("selected"));
  const element = findCommand(key);
  element?.classList.add("selected");
  showSelection(key);
}

function sourceText(){
  const pageNumber=currentPage,documentId=doc.id,source=traced,prefix=manifest.prefix;
  if(textExtraction?.documentId===documentId && textExtraction.pageNumber===pageNumber)return textExtraction.promise;
  const promise=source.getPage(pageNumber)
    .then(page=>page.getTextContent({includeMarkedContent:true}))
    .then(content=>collectSourceText(content.items,prefix,pageNumber));
  textExtraction={documentId,pageNumber,promise};
  return promise;
}
function showSelection(key) {
  $("overlay").replaceChildren();
  const row = rows.get(key);
  detailKey = key;
  if (!row) {
    emptyDetail();
    return;
  }
  const box=verified ? (bounds.get(key) || groupBox(key)) : null;
  drawBoxes(box?[box]:[]);
  $("selection-kind").textContent = t(row.paint ? "paint" : "state");
  const title = document.createElement("h2");
  title.className = "detail-title";
  title.textContent = row.operator;
  $("detail").replaceChildren(title);
  function section(label, key, defaultOpen=true) {
    const panel=document.createElement("details");panel.className="inspector-section";
    const summary=document.createElement("summary");summary.textContent=t(label);
    panel.append(summary);panel.open=defaultOpen;rememberDisclosure(panel,key);
    $("detail").append(panel);return panel;
  }
  function field(label, value, parent=$("detail")) {
    const collapsible=label==="operatorSyntax";
    const div = document.createElement(collapsible?"details":"div");
    div.className = "field"+(collapsible?" operator-syntax":"");
    const labelEl = document.createElement(collapsible?"summary":"label");
    labelEl.textContent = t(label);
    const valueEl = document.createElement(label === "operatorMeaning" ? "p" : "pre");
    if(["operatorMeaning", "operatorNote"].includes(label)) valueEl.className=label === "operatorNote" ? "operator-note" : "operator-explanation";
    valueEl.textContent = value;
    div.append(labelEl, collapsible || parent.classList.contains("command-details") ? codeBlock(valueEl) : valueEl);
    if(collapsible){rememberDisclosure(div,"inspector/syntax");}
    parent.append(div);
    return div;
  }
  if(["Tj","TJ","'",'"'].includes(row.operator)){
    const extracted=field("extractedText",t("textExtracting"));extracted.classList.add("extracted-text");
    sourceText().then(text=>{
      if(extracted.isConnected)extracted.querySelector('pre').textContent=text.has(key)?text.get(key):t("textUnavailable");
    }).catch(()=>{if(extracted.isConnected)extracted.querySelector('pre').textContent=t("textUnavailable");});
  }
  const explanation=operatorHelp(row.operator,document.documentElement.lang);
  field("operatorMeaning", explanation.description);
  const syntaxField=field("operatorSyntax", explanation.syntax);
  if(explanation.operands?.length){
    const list=document.createElement("dl");list.className="operator-operands";
    for(const operand of explanation.operands){
      const name=document.createElement("dt"),description=document.createElement("dd");
      name.textContent=operand.name;description.textContent=operand.description;list.append(name,description);
    }
    syntaxField.append(list);
  }
  if(explanation.note) field("operatorNote", explanation.note);
  const commandDetails=section("commandDetails","inspector/commandDetails",false);
  commandDetails.classList.add("command-details");
  field("source", `${row.stream} / #${row.index}`,commandDetails);
  field("operation", row.text,commandDetails);
  field("callPath", row.key,commandDetails);
  field("matrix", row.ctm.map((n) => Number(n.toFixed(4))).join("  "),commandDetails);
  if (row.resource)
    field(
      "resource",
      `${row.resource.name} → ${row.resource.ref}\n${row.resource.subtype}`,commandDetails,
    );
  inspectorStream(row.stream);
  if (row.font) {
    const fontDetails=section("inspectorFont","inspector/font");
    field("usedFont", row.font.name+" ("+fontState(row.font)+")\n"+row.font.ref,fontDetails);
    field("fontType",row.font.type,fontDetails);
    field("ToUnicode",unicodePresence(row.font),fontDetails);
    field("unicodeMapping",unicodeMapping(row.font),fontDetails);
    field("encoding",row.font.encoding,fontDetails);
    const english=document.documentElement.lang==='en';
    const tfDetails=document.createElement('fieldset');tfDetails.className='font-size-box';
    const tfTitle=document.createElement('legend');tfTitle.textContent=t("fontSize");tfDetails.append(tfTitle);fontDetails.append(tfDetails);
    const sizeField=document.createElement('div');sizeField.className='field';
    const sizeValue=document.createElement('pre');sizeValue.textContent=String(row.font.size);sizeField.append(sizeValue);tfDetails.append(sizeField);
    const fontSource=row.font.source || modelIndex.fontSource(currentPage,row.key);
    if(fontSource && fontSource.key!==row.key){
      const source=fontSource;
      const jump=document.createElement('button');jump.className='font-source-link';
      const description=english?`Go to setting command: ${source.operator} · #${source.index} · ${source.stream}`:`設定元の${source.operator}命令へ移動：#${source.index} · ${source.stream}`;
      jump.title=description;jump.setAttribute('aria-label',description);
      jump.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19 19 5M7 5h12v12"/></svg>';
      jump.onclick=async()=>{
        saveNavigation();currentPage=source.page;await ensurePage(currentPage);
        $("mode").value="commands";$("search").value="";$("paint-only").checked=false;focusedObject=null;
        await renderPage();buildTree();select(source.key);revealRow(findCommand(source.key));
      };
      tfDetails.append(jump);
    }
    const properties=row.font.recorded_properties || {};
    const add=(list,name,value)=>{const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=String(value);list.append(dt,dd);};
    const size=Number(row.font.size);
    if(Number.isFinite(size)){
      const conversions=document.createElement('div');
      const conversion=(name,value)=>{const item=document.createElement('div');item.className='field';const label=document.createElement('label'),text=document.createElement('pre');label.textContent=name;text.textContent=value;item.append(label,text);conversions.append(item);};
      conversion(english?'Unit conversion':'単位換算',`${size} pt / ${(size*25.4/72).toFixed(3)} mm / ${(size*25.4/72*4).toFixed(3)} Q`);
      for(const name of ['/Ascent','/Descent','/Leading'])if(typeof properties[name]==='number')conversion(name+' × Tf / 1000',`${(properties[name]*size/1000).toFixed(3)} pt`);
      tfDetails.append(conversions);
      const note=document.createElement('p');note.className='font-size-note';note.textContent=english?'Size conversions precede text/page transforms and UserUnit; they are not measured on-page dimensions.':'サイズ換算は文字・ページの変換行列とUserUnitの適用前です。紙面上の実寸ではありません。';tfDetails.append(note);
    }
    if(Object.keys(properties).length){
      const descriptor=document.createElement('fieldset');descriptor.className='font-descriptor-section font-size-box';
      const heading=document.createElement('legend');heading.textContent='FontDescriptor';descriptor.append(heading);fontDetails.append(descriptor);
      if(typeof row.font.descriptor==='string' && /^\d+ \d+ R$/.test(row.font.descriptor)){
        const jump=document.createElement('button');jump.className='font-descriptor-link';
        const description=english?`Go to FontDescriptor: ${row.font.descriptor}`:`FontDescriptorの元情報へ移動：${row.font.descriptor}`;
        jump.title=description;jump.setAttribute('aria-label',description);
        jump.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19 19 5M7 5h12v12"/></svg>';
        jump.onclick=()=>jumpObject(row.font.descriptor);descriptor.append(jump);
      }
      const info=document.createElement('dl');info.className='font-property-values';
      for(const [name,value] of Object.entries(properties))add(info,name,value);
      if(Number.isInteger(properties['/Flags'])){
        const flags=properties['/Flags'];
        add(info,english?'Traits (Flags)':'特性（Flags）',[[1,'FixedPitch'],[2,'Serif'],[4,'Symbolic'],[8,'Script'],[32,'Nonsymbolic'],[64,'Italic'],[65536,'AllCap'],[131072,'SmallCap'],[262144,'ForceBold']].filter(([bit])=>flags & bit).map(([,name])=>name).join(', ') || '—');
      }
      descriptor.append(info);
    }
    const button=document.createElement("button");button.textContent=t("fontList");
    button.onclick=()=>{
      saveNavigation();
      $("mode").value="fonts";$("scope").value="all";$("search").value="";
      structureTree.open.add("resource/"+row.font.resource_id);
      buildTree();
      [...$("tree").querySelectorAll("[data-node]")].find(el=>el.dataset.node==="resource/"+row.font.resource_id)?.scrollIntoView({block:"nearest"});
    };
    const analysis=document.createElement("button");analysis.textContent=t("fontAnalysis");
    analysis.onclick=()=>openSelectedFont(row.font);
    const actions=document.createElement("div");actions.className="inspector-actions";
    actions.append(button,analysis);
    if(["TJ","Tj","'",'"'].includes(row.operator)){
      const nodeAnalysis=document.createElement("button");nodeAnalysis.textContent=t("nodeFontAnalysis");
      nodeAnalysis.onclick=()=>fontViewer.open(row.font.ref,{operator:row.operator,stream:row.stream,index:row.index});
      actions.append(nodeAnalysis);
    }
    fontDetails.append(actions);
  }
  if (row.image) {
    const unit = manifest.pages[currentPage - 1].user_unit;
    const ppi = [row.image.width, row.image.height].map((pixels, i) => {
      const length = row.image.axis_lengths[i] * unit;
      return length ? ((pixels * 72) / length).toFixed(2) : "—";
    });
    field(
      "imagePpi",
      `${row.image.width} × ${row.image.height} px\n${ppi.join(" × ")} ppi`,
    );
  }
  field(
    "correspondence",
    t(
      !row.paint
        ? "noOwnBounds"
        : !verified
          ? "unverified"
          : !bounds.has(key)
            ? "missingTag"
            : !box
              ? "emptyBounds"
              : "matched",
    ),
  );
}

function scheduleHover(key) {
  if(lastHover===key)return;
  lastHover=key;
  if(hoverFrame!==null)cancelAnimationFrame(hoverFrame);
  hoverFrame=requestAnimationFrame(()=>{hoverFrame=null;showSelection(key);});
}
function hitTest(event, all=false) {
  if(!verified || !hitIndex)return all?[]:null;
  const rect=$("canvas").getBoundingClientRect();
  return hitIndex[all?"candidates":"hit"]((event.clientX-rect.left)/rect.width,(event.clientY-rect.top)/rect.height);
}
$("paper").addEventListener("mousemove", (event) => {
  if(event.altKey){if(lastHover!==null)restoreSelection();return;}
  if (picking) {const key=hitTest(event);if(key)scheduleHover(key);else if(lastHover!==null)restoreSelection();}
});
$("paper").addEventListener("mouseleave", () => {if(lastHover!==null)restoreSelection();});
function revealRow(element) {
  if(!element) return;
  for(let parent=element.parentElement;parent;parent=parent.parentElement)
    if(parent.tagName==="DETAILS") parent.setBranchOpen?.(true) ?? (parent.open=true);
  element.scrollIntoView({block:"nearest"});
  element.focus({preventScroll:true});
  element.classList.remove("source-reveal");
  void element.offsetWidth;
  element.classList.add("source-reveal");
}
function restoreTabSelection(key, node) {
  const mode=$("mode").value;
  if(key) {
    let element;
    if(mode==="commands") element=findCommand(key);
    else if(["document","pages","objects"].includes(mode)) element=structureTree.revealCommand(key,currentPage);
    if(element) { select(key);revealRow(element);return true; }
    const row=rows.get(key);
    const resource=mode==="fonts" ? manifest.resources.find(r=>r.id===row?.font?.resource_id)
      : manifest.resources.find(r=>(row?.resource?.ref && r.ref===row.resource.ref) || (row?.font?.resource_id && r.id===row.font.resource_id));
    if(resource && ["fonts","resources"].includes(mode)) return revealResource(resource, key);
  }
  if((node?.ref || node?.ownerRef) && ["document","pages","objects"].includes(mode)) {
    let element=structureTree.revealReference(node.ref || node.ownerRef);
    if(element && node.propertyPath?.length) element=structureTree.openPath(element.dataset.node,node.propertyPath);
    if(element) {inspectNode({...node,id:element.dataset.node},false);revealRow(element.firstElementChild);return true;}
  }
  if(["resources","fonts"].includes(mode)) {
    const ref=node?.ref || node?.ownerRef;
    const resource=node?.resource || (ref && manifest.resources.find(r=>r.ref===ref));
    if(resource) return revealResource(resource);
  }
  return false;
}
function revealResource(resource, key=null) {
  const mode=$("mode").value;
  if(mode==="fonts" && resource.category!=="Font") return false;
  if($("scope").value!=="all" && !resource.pages.includes(Number($("scope").value))) {
    $("scope").value="all";buildTree();
  }
  if(mode==="resources") {
    structureTree.openPath(resource.category);
    if(resource.category==="ColorSpace") structureTree.openPath(resource.category,[resource.group]);
  }
  const element=structureTree.openPath("resource/"+resource.id);
  if(!element) return false;
  inspectNode({resource,ref:resource.ref,id:element.dataset.node},false);
  // Keep the exact occurrence when a command is represented by its resource.
  if(key) selected=key;
  revealRow(element.firstElementChild);return true;
}
function selectPreviewKey(key) {
  if(selected!==key || activeNode)saveNavigation();
  if(!["document","pages","objects","commands"].includes($("mode").value)) $("mode").value="commands";
  $("search").value="";$("paint-only").checked=false;focusedObject=null;
  structureTree.revealKey=key;
  buildTree();
  if(!restoreTabSelection(key,null)) {
    $("mode").value="commands";buildTree();restoreTabSelection(key,null);
  }
}
function closeOverlapPicker() {
  if($("overlap-picker").matches(":popover-open"))$("overlap-picker").hidePopover();
}
$("overlap-picker-close").onclick=closeOverlapPicker;
$("overlap-picker").addEventListener("toggle",event=>{
  if(event.newState==="closed")restoreSelection();
});

$("preview-scroll").addEventListener("scroll",closeOverlapPicker);
$("paper").addEventListener("contextmenu",event=>{
  if(restoringHistory || busy || !verified)return;
  const candidates=hitTest(event,true);
  if(candidates.length<2)return;
  event.preventDefault();
  closeOverlapPicker();
  const popup=$("overlap-picker"),list=$("overlap-picker-items");
  list.replaceChildren();
  const documentId=doc.id,page=currentPage;
  for(const key of candidates){
    const row=rows.get(key),button=document.createElement("button");
    button.type="button";button.className="overlap-candidate";button.dataset.key=key;
    button.setAttribute("aria-pressed",String(key===selected));
    const content=document.createElement("span");content.className="overlap-command";
    const number=document.createElement("span");number.className="pdf-annotation pdf-annotation-tag";number.textContent=`#${row.index}`;
    const op=document.createElement("span");op.className="op pdf-syntax";op.textContent=row.text;
    content.append(number,op);
    const source=document.createElement("small");source.className="overlap-source";
    const ref=document.createElement("span");ref.className="pdf-annotation pdf-annotation-tag";ref.textContent=row.stream;
    source.append(`${t("page")} ${page} · `,ref);source.title=row.key;
    button.append(content,source);
    if(textOperators.has(row.operator))commandTextTag(row,button,{interactive:false});
    button.onmouseenter=button.onfocus=()=>showSelection(key);
    button.onmouseleave=()=>restoreSelection();
    button.onclick=()=>{
      closeOverlapPicker();
      if(doc?.id!==documentId || currentPage!==page)return;
      selectPreviewKey(key);
      status("overlapSelection",false,{index:candidates.indexOf(key)+1,total:candidates.length});
    };
    list.append(button);
  }
  list.onkeydown=event=>{
    if(!["ArrowDown","ArrowUp","Home","End"].includes(event.key))return;
    const buttons=[...list.children],index=buttons.indexOf(document.activeElement);
    const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:
      (index+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length;
    event.preventDefault();buttons[next].focus();
  };
  overlapPanel.open(event.clientX,event.clientY);
  list.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
});
$("paper").addEventListener("click", (event) => {
  if(restoringHistory || busy || performance.now()<suppressPreviewClickUntil) return;
  closeOverlapPicker();
  const candidates=event.altKey?hitTest(event,true):null;
  const position=candidates?.length?(candidates.indexOf(selected)+1)%candidates.length:-1;
  const key=candidates?candidates[position]:hitTest(event);
  if (!key) return;
  if(event.altKey)event.preventDefault();
  selectPreviewKey(key);
  if(candidates)status("overlapSelection",false,{index:position+1,total:candidates.length});
  else status("ready");
});
function setPicking(value) {
  picking = value;
  $("pick").setAttribute("aria-pressed", picking);
  $("paper").classList.toggle("picking", picking);
}
$("pick").addEventListener("click", () => setPicking(!picking));
$("open-start-screen").addEventListener("click", openStartScreen);
document.querySelectorAll("[data-sample]").forEach(button => {
  button.addEventListener("click", () => loadDocument(undefined, button.dataset.sample));
});
$("download-pdf").addEventListener("click", async () => {
  if (!doc || !original) return;
  const {filename} = doc;
  try {
    const bytes = await original.getData();
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    status("error", true, { message: error.message });
  }
});
$("open-file").onclick=()=>$("file").click();
$("select-file").onclick=()=>$("welcome-file").click();
for (const id of ["file", "welcome-file"])
  $(id).addEventListener("change", (event) => {
    if (event.target.files.length) loadFiles([...event.target.files]);
    event.target.value = "";
  });
let dragDepth=0;
document.addEventListener("dragenter",event=>{if(draggedDocument)return;event.preventDefault();dragDepth++;$("dropzone").classList.add("drag");});
document.addEventListener("dragover",event=>event.preventDefault());
document.addEventListener("dragleave",()=>{if(--dragDepth<=0){dragDepth=0;$("dropzone").classList.remove("drag");}});
document.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth=0;$("dropzone").classList.remove("drag");
  if(busy && !closingTab){status("analysisBusy",true);return;}
  if (event.dataTransfer.files.length) loadFiles([...event.dataTransfer.files]);
});
$("close").addEventListener("click", async () => {
  if (!busy) {
    await closeTab(doc?.id || activeWelcome);
  }
});
function navigatePage(value) {
  if(!manifest || busy || restoringHistory)return;
  const number=Number(value);
  const target=Number.isInteger(number) && value!=="" ? Math.max(1,Math.min(manifest.pages.length,number)) : currentPage;
  $("page-number").value=target;
  if(target===currentPage)return;
  saveNavigation();
  currentPage=target;renderPage();
}
$("page").addEventListener("change",()=>navigatePage($("page").value));
$("prev").addEventListener("click",()=>navigatePage(currentPage-1));
$("next").addEventListener("click",()=>navigatePage(currentPage+1));
$("first-page").addEventListener("click",()=>navigatePage(1));
$("last-page").addEventListener("click",()=>navigatePage(manifest?.pages.length));
$("page-number").addEventListener("change",()=>navigatePage($("page-number").value));
$("page-number").addEventListener("keydown",event=>{
  if(event.key==="Enter"){event.preventDefault();navigatePage(event.target.value);}
});
document.addEventListener("keydown",event=>{
  if(!["PageUp","PageDown","Home","End"].includes(event.key) || event.defaultPrevented ||
    event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
    event.target.closest("input,textarea,select,[contenteditable],dialog,[role=dialog]") ||
    document.querySelector("dialog[open]") || $("workspace").hidden)return;
  event.preventDefault();
  const target=event.key==="Home" ? 1 : event.key==="End" ? manifest?.pages.length
    : currentPage+(event.key==="PageDown"?1:-1);
  navigatePage(target);
});
let renderedScale=1;
let pinchTimer=null, pendingPinch=null, touchPinch=null, gestureBase=null, suppressPreviewClickUntil=0;
function setZoomValue(scale) {
  const value=String(Math.round(Math.max(0.25,Math.min(4,scale))*1000)/1000);
  const select=$("zoom");
  select.querySelectorAll("option[data-custom]").forEach(option=>option.remove());
  if(![...select.options].some(option=>option.value===value)) {
    const option=new Option((Number(value)*100).toFixed(1).replace(/\.0$/,"")+"%",value);
    option.dataset.custom="true";select.add(option);
  }
  select.value=value;
  return Number(value);
}
function pinchZoom(scale,clientX,clientY) {
  if(!manifest || busy || restoringHistory) return;
  suppressPreviewClickUntil=performance.now()+400;
  const rect=$("canvas").getBoundingClientRect();
  const zoom=setZoomValue(scale);
  pendingPinch={zoom,clientX,clientY,x:(clientX-rect.left)/rect.width,
    y:(clientY-rect.top)/rect.height,page:currentPage,id:doc.id};
  if(pinchTimer) return;
  // Throttle, rather than debounce, so a continuing gesture updates the preview.
  pinchTimer=setTimeout(async()=>{
    pinchTimer=null;
    const anchor=pendingPinch;pendingPinch=null;
    if(!anchor || doc?.id!==anchor.id || currentPage!==anchor.page || restoringHistory) return;
    await renderPage();
    if(doc?.id!==anchor.id || currentPage!==anchor.page || Number($("zoom").value)!==anchor.zoom) return;
    const current=$("canvas").getBoundingClientRect();
    $("preview-scroll").scrollBy(current.left+anchor.x*current.width-anchor.clientX,
      current.top+anchor.y*current.height-anchor.clientY);
  },80);
}
$("preview-scroll").addEventListener("wheel",event=>{
  if(!event.ctrlKey || !manifest) return;
  event.preventDefault();
  if(gestureBase!==null) return;
  const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?500:1);
  pinchZoom(($("zoom").value==="fit"?renderedScale:Number($("zoom").value))*Math.exp(-delta*0.01),event.clientX,event.clientY);
},{passive:false});
function touchMetrics(event) {
  const [a,b]=event.touches;
  return {distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
    x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2};
}
$("preview-scroll").addEventListener("touchstart",event=>{
  if(event.touches.length===2) {
    const m=touchMetrics(event);touchPinch={distance:m.distance,scale:renderedScale};
    event.preventDefault();
  }
},{passive:false});
$("preview-scroll").addEventListener("touchmove",event=>{
  if(event.touches.length!==2 || !touchPinch || gestureBase!==null) return;
  event.preventDefault();
  const m=touchMetrics(event);
  if(touchPinch.distance) pinchZoom(touchPinch.scale*m.distance/touchPinch.distance,m.x,m.y);
},{passive:false});
$("preview-scroll").addEventListener("touchend",event=>{if(event.touches.length<2) touchPinch=null;});
$("preview-scroll").addEventListener("touchcancel",()=>{touchPinch=null;});
$("preview-scroll").addEventListener("gesturestart",event=>{
  event.preventDefault();gestureBase=renderedScale;
},{passive:false});
$("preview-scroll").addEventListener("gesturechange",event=>{
  event.preventDefault();
  if(gestureBase!==null) pinchZoom(gestureBase*event.scale,event.clientX,event.clientY);
},{passive:false});
$("preview-scroll").addEventListener("gestureend",event=>{
  event.preventDefault();gestureBase=null;
},{passive:false});
$("zoom").addEventListener("change", () => {
  if($("zoom").value==="fit")$("zoom").querySelectorAll("option[data-custom]").forEach(option=>option.remove());
  renderPage();
});
function updateSearchClear(){
  const input=$("search-kind").value!=="text"?$("object-ref"):$("search");
  $("clear-object-focus").hidden=!input.value;
}
$("object-ref").addEventListener("input",updateSearchClear);
function highlightSearchMatches(){
  const tree=$("tree");
  for(const mark of tree.querySelectorAll("mark.search-hit"))mark.replaceWith(document.createTextNode(mark.textContent));
  tree.normalize();
  const query=$("search").value;
  if(!query || $("search-kind").value!=="text" || ["fonts","checks"].includes($("mode").value))return;
  const pattern=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),$("search-case").getAttribute("aria-pressed")==="true"?"gu":"giu");
  const walker=document.createTreeWalker(tree,NodeFilter.SHOW_TEXT);
  const nodes=[];
  while(walker.nextNode()){
    const node=walker.currentNode;
    if(node.parentElement.closest(".object-label, .command .op, .command .ref, .command-text") && !node.parentElement.closest("[hidden]"))nodes.push(node);
  }
  for(const node of nodes){
    const text=node.textContent;pattern.lastIndex=0;
    const matches=[...text.matchAll(pattern)];if(!matches.length)continue;
    const fragment=document.createDocumentFragment();let offset=0;
    for(const match of matches){
      fragment.append(text.slice(offset,match.index));
      const mark=document.createElement("mark");mark.className="search-hit";mark.textContent=match[0];fragment.append(mark);
      offset=match.index+match[0].length;
    }
    fragment.append(text.slice(offset));node.replaceWith(fragment);
  }
}
let searchTimer;
$("search-kind").onchange=()=>{
  clearTimeout(searchTimer);saveNavigation();
  focusedObject=null;$("search").value="";$("object-ref").value="";
  $("scope").value="all";$("paint-only").checked=false;
  buildTree();status("ready");
};
$("search").addEventListener("beforeinput",()=>saveNavigation("search"));
$("search").addEventListener("input", ()=>{updateSearchClear();clearTimeout(searchTimer);const apply=()=>{focusedObject=null;buildTree();};if(["fonts","resources"].includes($("mode").value))apply();else searchTimer=setTimeout(apply,120);});
const modeTabs=[...$("mode-tabs").querySelectorAll('[role="tab"]')];
function changeMode(mode) {
  if($("mode").value===mode)return;
  saveNavigation();
  const key=selected, node=activeNode;
  $("mode").value=mode;
  $("search").value="";
  focusedObject=null;
  structureTree.revealKey=key;
  buildTree();
  restoreTabSelection(key,node);
}
for(const radio of document.querySelectorAll('[name="structure-view"]'))radio.onchange=()=>changeMode(radio.value);
for(const tab of modeTabs) {
  tab.onclick=()=>changeMode(tab.dataset.mode==="structure"?lastStructureMode:tab.dataset.mode);
  tab.onkeydown=event=>{
    const index=modeTabs.indexOf(tab);
    let next;
    if(event.key==="ArrowRight") next=(index+1)%modeTabs.length;
    else if(event.key==="ArrowLeft") next=(index-1+modeTabs.length)%modeTabs.length;
    else if(event.key==="Home") next=0;
    else if(event.key==="End") next=modeTabs.length-1;
    else return;
    event.preventDefault();
    modeTabs[next].click();
    modeTabs[next].focus();
  };
}
$("scope").addEventListener("change",()=>{
  if(["fonts","resources"].includes($("mode").value) && $("scope").value!=="all")navigatePage($("scope").value);
  buildTree();
});
$("clear-object-focus").onclick=()=>{
  clearTimeout(searchTimer);saveNavigation();focusedObject=null;$("search").value="";$("object-ref").value="";buildTree();status("ready");
  ($("search-kind").value!=="text"?$("object-ref"):$("search")).focus();
};
function jumpSearchTarget() {
  if($("search-kind").value!=="command")return jumpObject($("object-ref").value);
  const match=$("object-ref").value.trim().match(/^#?(\d+)$/);
  const candidates=match?[...rows.values()].filter(row=>row.index===Number(match[1])):[];
  if(!candidates.length){status("noCommand",true);return;}
  saveNavigation();
  $("search").value="";$("paint-only").checked=false;focusedObject=null;
  const reveal=row=>{
    $("mode").value="commands";buildTree();select(row.key);revealRow(findCommand(row.key));
  };
  if(candidates.length===1){reveal(candidates[0]);return;}
  $("mode").value="commands";buildTree();
  for(const host of commandHosts)host.dispose?.();commandHosts.length=0;
  commandElements.clear();$("tree").replaceChildren();
  appendCommands(candidates.map(row=>({...row,children:[]})),$("tree"),currentPage);
  for(const row of candidates){const el=commandElements.get(row.key);if(el)el.onclick=()=>reveal(row);}
  globalSearchCount=candidates.length;updateTreeCount();
}
$("jump-object").onclick=jumpSearchTarget;
$("object-ref").onkeydown=e=>{if(e.key==="Enter") jumpSearchTarget();};
$("collapse").onclick=()=>{
  structureTree.open.clear();
  for(const key of commandOpen.keys()) commandOpen.set(key,false);
  for(const host of commandHosts)host.collapse?.();
  $("tree").querySelectorAll("details").forEach(el=>{el.setBranchOpen?.(false,true);el.open=false;});
  $("tree").querySelectorAll(".command-group > summary").forEach(el=>commandOpen.set(el.dataset.key,false));
};
$("paint-only").addEventListener("change", buildTree);

function emptyDetail() {
  $("selection-kind").textContent = "—";
  const p = document.createElement("p");
  p.className = "muted";
  p.textContent = t("selectionHelp");
  $("detail").replaceChildren(p);
}

function translateDocument() {
  showZoomLimit();
  if (!doc) $("filename").textContent = t("noFile");
  if (!manifest) return;
  syncModeTabs();
  showBoxDetails(manifest.pages[currentPage-1],renderedPages.find(page=>page.pageNumber===currentPage)?.rotate);
  $("page").replaceChildren(
    ...manifest.pages.map(
      (p) =>
        new Option(
          t("pageOption", { number: p.number }),
          p.number,
        ),
    ),
  );
  $("page").value = String(currentPage);
  const scope=$("scope").value || "all";
  $("scope").replaceChildren(new Option(t("allPages"),"all"),
    ...manifest.pages.map(p=>new Option(t("page")+" "+p.number,p.number)));
  $("scope").value=scope;
  if(!$("scope").value)$("scope").value="all";
  $("limitations").replaceChildren(
    ...[
      t("quantizedBounds"),
      t("coverage"),
      t("unsupportedPdf"),
      ...manifest.warnings.map((message) => typeof message==="object"?t(message.code,message.values):t("rawWarning", { message })),
    ].map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }),
  );
}

function translateVerification() {
  const probe = window.__probe;
  if (!probe) {
    $("render-summary").textContent = t("preparing");
    return;
  }
  $("render-summary").textContent = t("renderSummary", {
    ...probe,
    pixels: probe.difference.pixels,
  });
  $("verification").textContent =
    t("verification", probe.difference) +
    t(probe.verified ? "highlightEnabled" : "highlightDisabled") +
    (probe.imageSizeLimited ? " " + t("renderedImageLimit") : "") +
    (probe.imagePreviewReduced ? " " + t("renderedImageReduced") : "");
}

$("language").addEventListener("change", () => {
  setLanguage($("language").value);
  translateDocument();
  translateVerification();
  status(statusState.key, statusState.error, statusState.values);
  if (manifest) {
    const scroll=$("tree").scrollTop;
    buildTree();
    if(selected) select(selected);
    $("tree").scrollTop=scroll;
    // buildTree sets the count for the active view.
    if(activeNode) inspectNode(activeNode, false);
    else showSelection(selected || detailKey);
  } else emptyDetail();
});
installTreeKeyboard($("tree"));
applyLanguage();updateCaseTooltip();
translateDocument();
translateVerification();
status("ready");

let resizeTimer;
let previewSize="";
new ResizeObserver(entries=>{
  const {width,height}=entries[0].contentRect;
  const size=`${width}:${height}`;
  if(size===previewSize) return;
  previewSize=size;
  clearTimeout(resizeTimer);
  if(!manifest || !original || busy || restoringHistory || $("zoom").value!=="fit") return;
  resizeTimer=setTimeout(()=>{
    if(manifest && !busy && !restoringHistory && $("zoom").value==="fit") renderPage();
  },120);
}).observe($("preview-scroll"));


$("language").addEventListener("change",()=>{renderDocumentTabs();updateCaseTooltip();});

$("crop-only").addEventListener("change",()=>{if(manifest)renderPage();});

const stop=document.createElement("button");stop.id="cancel-analysis";stop.hidden=true;const cancelTarget=()=>openingDocumentId()||pendingDocument?.id||doc?.id;stop.onclick=()=>cancelAnalysis(cancelTarget());document.querySelector("header").append(stop);
setInterval(()=>{const id=cancelTarget();stop.hidden=!id||!isProcessing(id);stop.textContent=t("cancelDocumentProcessing");},150);


void import("/browser/offline.js");

window.addEventListener('browser-document-cancelled',async({detail:{id}})=>{
  while(busy)await new Promise(resolve=>setTimeout(resolve,50));
  if(doc?.id===id||documents.has(id))await closeTab(id);
  status('cancelled');
});

document.getElementById("clear-reading-positions").addEventListener("click",()=>clearPositions());

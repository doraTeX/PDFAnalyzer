const workspace=document.getElementById("workspace");
const storageKey="pdfstructure.paneWidths";
const minimum={tree:240,detail:220};
const panels={tree:document.getElementById("tree-panel"),detail:document.getElementById("detail-panel")};
const handles={tree:document.getElementById("tree-splitter"),detail:document.getElementById("detail-splitter")};
let saved={};
try { saved=JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
for(const side of ["tree","detail"]){
  if(Number.isFinite(saved[side]))workspace.style.setProperty(`--${side}-width`,Math.max(minimum[side],Math.min(1600,saved[side]))+"px");
}
function maximum(side){
  const other=side==="tree"?"detail":"tree";
  return Math.max(minimum[side],workspace.clientWidth-panels[other].getBoundingClientRect().width-312);
}
function setWidth(side,width){
  const value=Math.round(Math.max(minimum[side],Math.min(maximum(side),width)));
  workspace.style.setProperty(`--${side}-width`,value+"px");
}
function persist(){
  for(const side of ["tree","detail"])saved[side]=panels[side].getBoundingClientRect().width;
  try { localStorage.setItem(storageKey,JSON.stringify(saved)); } catch {}
}
for(const side of ["tree","detail"]){
  const handle=handles[side];
  let drag=null;
  handle.addEventListener("pointerdown",event=>{
    if(event.button!==0)return;
    event.preventDefault();
    handle.focus();
    drag={id:event.pointerId,x:event.clientX,width:panels[side].getBoundingClientRect().width};
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("dragging");document.body.classList.add("resizing-panes");
  });
  handle.addEventListener("pointermove",event=>{
    if(!drag || event.pointerId!==drag.id)return;
    setWidth(side,drag.width+(event.clientX-drag.x)*(side==="tree"?1:-1));
  });
  const finish=()=>{
    if(!drag)return;
    drag=null;handle.classList.remove("dragging");document.body.classList.remove("resizing-panes");persist();
  };
  handle.addEventListener("pointerup",finish);
  handle.addEventListener("pointercancel",finish);
  handle.addEventListener("lostpointercapture",finish);
  handle.addEventListener("keydown",event=>{
    if(!["ArrowLeft","ArrowRight"].includes(event.key))return;
    event.preventDefault();
    const delta=(event.key==="ArrowRight"?1:-1)*(side==="tree"?1:-1)*(event.shiftKey?50:10);
    setWidth(side,panels[side].getBoundingClientRect().width+delta);persist();
  });
  new ResizeObserver(()=>{
    handle.setAttribute("aria-valuemin",minimum[side]);
    handle.setAttribute("aria-valuemax",Math.max(maximum(side),panels[side].clientWidth));
    handle.setAttribute("aria-valuenow",Math.round(panels[side].getBoundingClientRect().width));
  }).observe(panels[side]);
}

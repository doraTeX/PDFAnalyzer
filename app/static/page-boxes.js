import {rememberDisclosure} from "./ui-preferences.js";
import {t} from "./i18n.js";
const colors={MediaBox:"#8b5cf6",CropBox:"#111827",BleedBox:"#2563eb",TrimBox:"#15803d",ArtBox:"#d97706"};
const svgNS="http://www.w3.org/2000/svg";
const same=(a,b)=>a && b && a.every((v,i)=>Math.abs(v-b[i])<1e-7);
const number=value=>Number(value.toFixed(3)).toLocaleString(undefined,{maximumFractionDigits:3});
const size=values=>values?values.map(number).join(" × "):"—";
export function boxViewport(page,info,scale){
  const base=page.getViewport({scale});
  // ISO 32000-1 14.11.2: boundaries outside MediaBox are effectively intersected
  // with MediaBox. Keep raw values in the inspector, never enlarge the canvas for them.
  const media=info.boxes?.MediaBox?.rect;
  if(!media)return base;
  const crop=info.boxes?.CropBox?.rect;
  let viewBox=media;
  if(document.getElementById("crop-only")?.checked && crop){
    const clipped=[Math.max(media[0],crop[0]),Math.max(media[1],crop[1]),
      Math.min(media[2],crop[2]),Math.min(media[3],crop[3])];
    if(clipped[2]>clipped[0] && clipped[3]>clipped[1])viewBox=clipped;
  }
  return new base.constructor({viewBox,userUnit:page.userUnit,rotation:page.rotate,scale});
}
export function boundedScale(base,requested){
  // Honor the requested display resolution. Canvas allocation failures are
  // reported by the renderer rather than silently clamping to a service quota.
  return requested;
}
export function showBoxDetails(info, renderedRotation){
  const root=document.getElementById("page-box-values");
  const expanded=root.querySelector(".same-box-details")?.open || false;
  root.replaceChildren();
  if(!info?.boxes)return;
  const rotationEntry=info.effective?.['/Rotate'];
  const raw=rotationEntry?.value ?? 0;
  const rotation=renderedRotation ?? (Number.isInteger(raw) && raw%90===0 ? ((raw%360)+360)%360 : 0);
  const rotationLine=document.createElement("p");rotationLine.className="page-rotation";
  const rotationLabel=document.createElement("strong");rotationLabel.textContent=t("pageRotation")+": ";
  const rotationValue=document.createElement("span");rotationValue.textContent=t(rotation===0?"rotationNone":"rotationClockwise",{angle:rotation});
  const rotationSource=document.createElement("span");rotationSource.className="box-source";
  rotationSource.textContent=t("boxSource_"+(!rotationEntry?"default":rotationEntry.from===info.ref?"explicit":"inherited"));
  rotationLine.append(rotationLabel,rotationValue,rotationSource);root.append(rotationLine);
  const caption=document.createElement("p");caption.className="box-caption";
  caption.textContent=t("boxDimensions");root.append(caption);
  let entries=root;
  const all=Object.values(info.boxes),mediaBox=info.boxes.MediaBox;
  if(all.length===5 && all.every(box=>same(box.rect,mediaBox?.rect))){
    const details=document.createElement("details");details.className="same-box-details";details.open=expanded;rememberDisclosure(details,"page/sameBoxes");
    const summary=document.createElement("summary");summary.textContent=t("boxesSame",{size:size(mediaBox.size_bp)+" bp · "+size(mediaBox.size_mm)+" mm"});
    details.append(summary);root.append(details);entries=details;
  }
  for(const [name,box] of Object.entries(info.boxes)){
    const entry=document.createElement("div");entry.className="box-entry";entry.dataset.box=name;
    const title=document.createElement("strong");title.style.borderColor=colors[name];title.textContent=name;
    const source=document.createElement("span");source.className="box-source";
    source.textContent=t("boxSource_"+box.source)+(box.fallback?" → "+box.fallback:"");
    const dimensions=document.createElement("div");dimensions.className="box-dimensions";
    dimensions.textContent=size(box.size_bp)+" bp · "+size(box.size_mm)+" mm";
    const media=info.boxes.MediaBox?.rect;
    if((box.source==="explicit" || box.source==="inherited") && box.rect && media && (box.rect[0]<media[0] || box.rect[1]<media[1] || box.rect[2]>media[2] || box.rect[3]>media[3])){
      source.textContent+=" · "+t("boxClippedToMedia");
    }
    entry.title=box.rect?"["+box.rect.join(" ")+"]"+(box.from?" · "+box.from:""):"";
    entry.append(title,source,dimensions);entries.append(entry);
  }
  const note=document.createElement("p");note.className="box-caption";
  note.textContent=t("boxUnit",{unit:info.user_unit || 1});root.append(note);
}
export function drawBoxes(info,viewport,width,height){
  const root=document.getElementById("box-overlay");root.replaceChildren();
  root.setAttribute("width",width);root.setAttribute("height",height);
  root.setAttribute("viewBox",`0 0 ${width} ${height}`);
  const boxes=info.boxes || {},crop=boxes.CropBox?.rect;
  const transform=rect=>{
    const a=[...viewport.convertToViewportPoint(rect[0],rect[1]),...viewport.convertToViewportPoint(rect[2],rect[3])];
    return [Math.min(a[0],a[2]),Math.min(a[1],a[3]),Math.abs(a[2]-a[0]),Math.abs(a[3]-a[1])];
  };
  // The normal display region is CropBox intersected with MediaBox.
  const media=boxes.MediaBox?.rect;
  const visible=crop && media?[Math.max(crop[0],media[0]),Math.max(crop[1],media[1]),
                               Math.min(crop[2],media[2]),Math.min(crop[3],media[3])]:crop;
  if(visible){
    const shade=document.createElementNS(svgNS,"path");
    let d=`M0 0H${width}V${height}H0Z`;
    if(visible[2]>visible[0] && visible[3]>visible[1]){
      const [x,y,w,h]=transform(visible);d+=` M${x} ${y}h${w}v${h}h${-w}Z`;
    }
    shade.setAttribute("d",d);shade.setAttribute("fill-rule","evenodd");
    shade.setAttribute("fill","#6b7280");shade.setAttribute("fill-opacity",".48");
    shade.classList.add("outside-crop");root.append(shade);
  }
  const outlines=document.createElementNS(svgNS,"g");outlines.classList.add("box-outlines");
  let index=0;
  for(const [name,box] of Object.entries(boxes)){
    if(!box.rect || (name!=="CropBox" && same(box.rect,crop)))continue;
    if(name==="CropBox" && same(crop,viewport.viewBox))continue;
    const [x,y,w,h]=transform(box.rect),rect=document.createElementNS(svgNS,"rect");
    Object.entries({x,y,width:w,height:h,fill:"none",stroke:colors[name],"stroke-width":1.5,
      "vector-effect":"non-scaling-stroke","stroke-dasharray":["","6 3","3 3","9 3 2 3","2 2"][index++]}).forEach(([k,v])=>rect.setAttribute(k,v));
    rect.dataset.box=name;outlines.append(rect);
  }
  root.append(outlines);updateBoxVisibility();
}
export function updateBoxVisibility(){
  document.querySelector("#box-overlay .box-outlines")?.setAttribute("visibility",
    document.getElementById("box-lines").checked?"visible":"hidden");
}
document.getElementById("box-lines").addEventListener("change",updateBoxVisibility);

import {t} from './i18n.js';
import {readFontPreferences,saveFontPreference} from './font-preferences.js';
const NS='http://www.w3.org/2000/svg';
const el=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e;};
const svg=(tag,attrs)=>{const e=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);return e;};
const number=n=>Number(n.toFixed(3)).toString();
export class FontMetrics {
  constructor(container,changed){this.container=container;this.changed=changed;this.preferences=new Map(Object.entries(readFontPreferences('metrics')));this.rows=[];}
  load(data){
    this.data=data;this.rows=[{id:'baseline',kind:'baseline',axis:'y',position:0,value:0,source:'',unit:'fontUnits'},
      {id:'origin',kind:'origin',axis:'x',position:0,value:0,source:'',unit:'fontUnits'}];
    if(data.cid_only)this.rows=[];
    if(data.advance!=null)this.rows.push({id:'advance',kind:'advance',axis:'x',position:data.advance,value:data.advance,source:'',unit:'fontUnits'});
    this.rows.push(...(data.metrics || []));
    for(const [key,box] of [['glyphBox',data.bounds],['fontBox',data.font_bounds]])if(box)this.rows.push({id:key,kind:key,box,source:'',unit:'fontUnits'});
    this.container.replaceChildren();const summary=el('summary',t('glyphMetrics'));this.container.append(summary);
    const table=el('table');table.className='font-metrics-table';const seen=new Set();
    for(const row of this.rows){
      const drawable=!!(row.axis || row.box),defaultOn=drawable && !row.box && !seen.has(row.kind) && !['winAscent','winDescent','underlinePosition','strikePosition'].includes(row.kind);
      if(row.axis)seen.add(row.kind);
      row.enabled=drawable && (this.preferences.has(row.id)?this.preferences.get(row.id):defaultOn);
      const tr=el('tr'),label=el('label'),check=el('input');check.type='checkbox';check.checked=row.enabled;check.disabled=!drawable;
      check.setAttribute('aria-label',t('metric_'+row.kind)+(row.source?' · '+row.source:''));
      check.onchange=()=>{row.enabled=check.checked;this.preferences.set(row.id,check.checked);saveFontPreference('metrics',row.id,check.checked);this.changed();};
      label.append(check,document.createTextNode(t('metric_'+row.kind)));
      const name=el('td');name.append(label);const value=el('td',row.box?row.box.map(number).join(', '):number(row.value));
      const source=el('td');source.append(el('span',row.source),el('small',t(row.unit)+(row.unspecified?' · '+t('metricUnspecified'):'')));
      if(row.unit==='pdfMetricUnits' && row.axis)source.append(el('small',t('metricPlot')+': '+number(row.position)));
      tr.append(name,value,source);table.append(tr);
    }
    this.container.append(table);
    const missing=['ascender','descender','capHeight','xHeight'].filter(key=>!this.rows.some(r=>r.kind===key && !r.unspecified));
    if(missing.length)this.container.append(el('p',t('metricMissing')+': '+missing.map(k=>t('metric_'+k)).join(' / ')));
  }
  fit(active){
    const d=this.data,b=[...(d.bounds || d.font_bounds || [0,0,1000,1000])];
    if(active)for(const r of this.rows.filter(r=>r.enabled)){
      if(r.axis==='y'){b[1]=Math.min(b[1],r.position);b[3]=Math.max(b[3],r.position);}
      if(r.axis==='x'){b[0]=Math.min(b[0],r.position);b[2]=Math.max(b[2],r.position);}
      if(r.box){b[0]=Math.min(b[0],r.box[0]);b[1]=Math.min(b[1],r.box[1]);b[2]=Math.max(b[2],r.box[2]);b[3]=Math.max(b[3],r.box[3]);}
    }
    const w=Math.max(1,b[2]-b[0]),h=Math.max(1,b[3]-b[1]),pad=Math.max(w,h)*.15;
    this.box=b;return [b[0]-pad,-b[3]-pad,w+2*pad+(active?w*.65:0),h+2*pad];
  }
  draw(canvas,view){
    const [x,y,w,h]=view,size=Math.max(w,h),thin=size/700,font=size/55;
    const rows=this.rows.filter(r=>r.enabled),labels=[];
    const palette=['#27877b','#96652c','#b04e65','#6375bc','#a46bba','#58823d'];
    rows.forEach((r,i)=>{
      const color=palette[this.rows.indexOf(r)%palette.length],title=t('metric_'+r.kind)+(r.box?'':': '+number(r.position));
      let shape;
      if(r.box)shape=svg('rect',{x:r.box[0],y:-r.box[3],width:r.box[2]-r.box[0],height:r.box[3]-r.box[1]});
      else shape=svg('path',{d:r.axis==='y'?`M${x} ${-r.position}h${w}`:`M${r.position} ${y}v${h}`});
      shape.setAttribute('class','glyph-metric-line');shape.setAttribute('data-metric',r.id);shape.setAttribute('fill','none');shape.setAttribute('stroke',color);shape.setAttribute('stroke-width',thin);shape.setAttribute('stroke-dasharray',r.id==='baseline'||r.id==='origin'?'none':'5 4');
      const tip=svg('title',{});tip.textContent=title+(r.source?' · '+r.source:'');shape.append(tip);canvas.append(shape);
      labels.push({r,color,title,desired:r.axis==='y'?-r.position:r.box?-r.box[3]:y+h-font});
    });
    // Labels live in a reserved right margin; stagger coincident metrics.
    let last=y;
    for(const [i,{r,color,title,desired}] of labels.sort((a,b)=>a.desired-b.desired).entries()){
      const ly=Math.max(Math.min(desired,y+h-font-(labels.length-i-1)*font*1.3),last+font*1.3);last=ly;
      const text=svg('text',{x:this.box[2]+font,y:ly,'font-size':font,fill:color,class:'glyph-metric-label'});text.textContent=title;
      const tip=svg('title',{});tip.textContent=r.source;text.append(tip);canvas.append(text);
    }
  }
}

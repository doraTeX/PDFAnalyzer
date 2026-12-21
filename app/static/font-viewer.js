import {cancelAnalysis,isProcessing} from '/browser/backend.js';
import {codeBlock} from "./code-block.js";
import {t} from './i18n.js';
import {FontMetrics} from './font-metrics.js';
import {rememberDisclosure} from './ui-preferences.js';
import {readFontPreferences,saveFontPreference} from './font-preferences.js';
import {installFontLayout} from './font-layout.js';
import {StructureTree} from './structure.js';
import {installTreeKeyboard} from './tree-keyboard.js';
const NS='http://www.w3.org/2000/svg';
function svg(tag,attrs={}){const el=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);return el;}
function element(tag,text){const el=document.createElement(tag);if(text)el.textContent=text;return el;}
function cmapCandidates(data){
  return data.unicode_source==='OpenType cmap' ? (data.unicode || '').trim().split(/\s+/).filter(Boolean) : [];
}
function unicodeSummary(data){
  const candidates=cmapCandidates(data);
  if(candidates.length>1)return t('unicodeAlternatives')+': '+candidates.map(cp=>{
    const number=Number.parseInt(cp.slice(2),16);
    return cp+'「'+String.fromCodePoint(number)+'」';
  }).join(' / ');
  return [data.unicode,data.character].filter(Boolean).join(' ');
}
export class FontViewer {
  constructor({manifest,docId,request}){Object.assign(this,{manifest,docId,request});this.serial=0;}
  close(){this.serial++;this.dialog?.close();this.dialog?.remove();this.dialog=null;this.tree?.reset();this.tree=null;this.geometry=this.data=this.currentGlyph=null;this.glyphs=this.filtered=[];this.hiddenGids=new Set();for(const key of ["fontSelect","search","glyphVisibility","showAllGids","glyphList","internal","internalHelp","canvas","info","glyphSpace","cidDetails","cidForm","cidInput","tabs","controls","noOutline","unicodeInfo"])this[key]=null;}
  programRef(font){
    const resources=this.manifest().resources;
    if(font){
      const resource=resources.find(r=>r.font===font || (font.ref && r.ref===font.ref)) || resources.find(r=>r.font?.descriptor===font.descriptor && r.font?.base_name===font.base_name);
      if(resource?.ref && (font.embedded || font.type?.includes('(CID)')))return resource.ref;
    }
    const objects=this.manifest().structure.qpdf[1];
    const descriptor=objects['obj:'+font?.descriptor]?.value || font?.descriptor || {};
    for(const key of ['/FontFile','/FontFile2','/FontFile3'])
      if(typeof descriptor[key]==='string')return descriptor[key];
    return null;
  }
  programs(){
    const m=this.manifest(),result=new Map();
    for(const r of m.resources.filter(r=>r.category==='Font')){
      const ref=this.programRef(r.font);
      if(ref)result.set(ref,`${r.font.base_name} · ${ref}`);
    }
    return result;
  }
  async open(ref=null,node=null,selection=null){
    this.close();this.initialSelection=selection;this.nodeContext=node;this.dialog=element('dialog');this.dialog.id='font-viewer';this.dialog.setAttribute('aria-label',t('fontAnalysis'));
    const bar=element('div');bar.className='font-viewer-bar';const title=element('strong',t(node?'nodeFontAnalysis':'fontAnalysis'));title.id='font-viewer-title';bar.append(title);this.dialog.setAttribute('aria-labelledby',title.id);
    this.fontSelect=element('select');this.fontSelect.setAttribute('aria-label',t('usedFont'));
    const programs=this.programs();if(ref && !programs.has(ref))programs.set(ref,ref);
    for(const [value,label] of programs)this.fontSelect.add(new Option(label,value));
    if(ref)this.fontSelect.value=ref;
    const close=element('button',t('close'));close.onclick=()=>this.close();bar.append(this.fontSelect);
    if(node){const full=element('button',t('fontAnalysis'));full.className='font-open-full';
      full.onclick=()=>{const g=this.currentGlyph;this.open(this.ref,null,g?{name:g.Name,font_index:g.font_index || 0,cid:g.nodeCid}:null);};bar.append(full);}
    bar.append(close);
    this.fontSelect.disabled=!!node;
    this.fontSelect.onchange=()=>this.load(this.fontSelect.value);
    const main=element('div');main.className='font-viewer-main';
    const left=element('section');left.className='font-viewer-left';
    const tabs=element('div');tabs.className='font-viewer-tabs';this.tabs=tabs;
    this.search=element('input');this.search.placeholder=t('glyphSearch');this.search.setAttribute('aria-label',t('glyphSearch'));
    this.glyphVisibility=element('label');this.glyphVisibility.className='font-glyph-visibility';this.glyphVisibility.hidden=true;
    this.showAllGids=element('input');this.showAllGids.type='checkbox';
    this.glyphVisibility.append(this.showAllGids,document.createTextNode(t('showAllGids')));
    this.glyphList=element('div');this.glyphList.className='font-glyph-list';this.glyphList.tabIndex=0;
    this.internal=element('div');this.internal.className='font-internals';this.internal.hidden=true;this.internal.setAttribute('role','tree');
    this.internalHelp=element('div',t('treeHelp'));this.internalHelp.className='tree-help';this.internalHelp.hidden=true;
    for(const [label,internal] of [[t('glyphs'),false],[t('fontProgram'),true]]){const button=element('button',label);button.onclick=()=>{this.internal.hidden=!internal;this.internalHelp.hidden=!internal;this.glyphList.hidden=internal;this.search.hidden=internal;this.glyphVisibility.hidden=internal || !this.hiddenGids?.size;};tabs.append(button);}
    this.cidForm=element('form');this.cidForm.className='font-cid-form';this.cidForm.hidden=true;
    const cidLabel=element('label',t('cidInput'));this.cidInput=element('input');this.cidInput.type='number';this.cidInput.min='0';this.cidInput.max='65535';this.cidInput.step='1';this.cidInput.required=true;this.cidInput.value='0';cidLabel.append(this.cidInput);
    const lookup=element('button',t('cidLookup'));lookup.type='submit';this.cidForm.append(cidLabel,lookup,element('p',t('cidManualNote')));
    this.cidForm.onsubmit=e=>{e.preventDefault();if(this.cidForm.reportValidity())this.lookupCid();};
    left.append(tabs);
    if(node){const context=element('p',node.operator+' · '+node.stream+' · #'+node.index);context.className='node-glyph-context';left.append(context);}
    left.append(this.cidForm,this.search,this.glyphVisibility,this.glyphList,this.internalHelp,this.internal);
    const right=element('section');right.className='font-viewer-right';
    const controls=element('div');controls.className='font-outline-controls';this.layers={};const savedLayers=readFontPreferences('layers');
    for(const key of ['glyphFill','glyphPoints','glyphHandles','glyphGrid','glyphMetrics']){
      const label=element('label'),input=element('input');input.type='checkbox';input.checked=savedLayers[key] ?? true;
      input.onchange=()=>{this.layers[key]=input.checked;saveFontPreference('layers',key,input.checked);if(key==='glyphMetrics' && this.geometry)this.fitMetrics();this.draw();};this.layers[key]=input.checked;label.append(input,document.createTextNode(t(key)));controls.append(label);
    }
    const fit=element('button',t('fitPage'));fit.onclick=()=>{if(this.geometry){this.fitMetrics();this.draw();}};controls.append(fit);
    this.canvas=svg('svg',{'aria-label':t('glyphOutline'),role:'img'});this.canvas.classList.add('font-outline');
    this.info=element('pre');this.info.className='font-glyph-info';
    this.cidDetails=element('details');this.cidDetails.className='font-cid-details';this.cidDetails.open=true;rememberDisclosure(this.cidDetails,'font/cidCodes');
    const bottom=element('section');this.detailsPanel=bottom;bottom.className='font-analysis-details';this.unicodeInfo=element('section');this.unicodeInfo.className='font-unicode-info';
    this.metricsPanel=element('details');this.metricsPanel.className='font-metrics';this.metricsPanel.open=true;rememberDisclosure(this.metricsPanel,'font/metrics');
    this.metrics=new FontMetrics(this.metricsPanel,()=>{if(this.geometry){this.fitMetrics();this.draw();}});
    bottom.append(this.info,this.metricsPanel,this.unicodeInfo,this.cidDetails);
    this.controls=controls;this.noOutline=element('p',t('noEmbeddedOutline'));this.noOutline.className='font-no-outline';this.noOutline.hidden=true;
    right.append(controls,this.canvas,this.noOutline);main.append(left,right,bottom);installFontLayout(main,right,bottom);const cancel=element('button',t('cancelDocumentProcessing'));const cancelId=this.docId();cancel.onclick=()=>cancelAnalysis(cancelId);bar.append(cancel);
    const cancelTimer=setInterval(()=>cancel.hidden=!isProcessing(cancelId),150);this.dialog.addEventListener('close',()=>clearInterval(cancelTimer),{once:true});this.dialog.append(bar,main);document.body.append(this.dialog);
    this.dialog.addEventListener('cancel',()=>this.close());this.dialog.showModal();
    this.search.oninput=()=>this.renderGlyphs();this.glyphList.onscroll=()=>this.renderGlyphWindow();
    this.showAllGids.onchange=()=>{
      this.renderGlyphs();
      if(this.filtered.includes(this.currentGlyph))return;
      const first=this.filtered.find(g=>g.Name!=='.notdef') || this.filtered[0];
      if(first)this.selectGlyph(first);
      else if(!this.search.value.trim()){
        this.serial++;this.currentGlyph=null;this.geometry=null;this.canvas.replaceChildren();
        this.metricsPanel.replaceChildren();this.cidDetails.replaceChildren();this.unicodeInfo.replaceChildren();
        this.info.textContent=t('noGlyphs');
      }
    };
    this.glyphList.onkeydown=e=>{if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;e.preventDefault();let i=this.filtered.findIndex(g=>g.Name===this.currentGlyph?.Name && g.font_index===this.currentGlyph?.font_index && g.occurrence===this.currentGlyph?.occurrence);i=Math.max(0,Math.min(this.filtered.length-1,i+(e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0)));const step=e.key==='ArrowUp'?-1:1;while(i>=0 && i<this.filtered.length && this.filtered[i].nodeEntry && this.filtered[i].nodeEntry.kind!=='glyph')i+=step;const g=this.filtered[i];if(g){this.glyphList.scrollTop=Math.max(0,i*(this.rowHeight || 30)-this.glyphList.clientHeight/2);this.selectGlyph(g);this.renderGlyphWindow();}};
    installTreeKeyboard(this.internal);this.installPanZoom();
    if(this.fontSelect.value)await this.load(this.fontSelect.value);
    else {
      this.info.textContent=t('noEmbeddedFonts')+'\n'+t('cidRequiresRos');
      for(const r of this.manifest().resources.filter(r=>r.category==='Font')){
        this.info.textContent+='\n'+`${r.font?.name || r.names.join(', ')} · ${r.font?.type || '—'}`;
      }
    }
  }
  async load(ref){
    const selection=this.initialSelection;this.initialSelection=null;
    const token=++this.serial;this.ref=ref;this.geometry=null;this.canvas.replaceChildren();this.info.textContent=t('fontLoading');this.metricsPanel.replaceChildren();this.cidDetails.replaceChildren();this.unicodeInfo.replaceChildren();this.glyphList.replaceChildren();this.internal.replaceChildren();this.hiddenGids=new Set();this.glyphVisibility.hidden=true;
    const [num,gen]=ref.split(' ');this.url=`/api/documents/${this.docId()}/objects/${num}/${gen}/font-program`;
    try{
      const context=this.nodeContext;
      const [stream,generation]=context?.stream.split(' ') || [];
      const query=context?new URLSearchParams({node_stream:stream,node_generation:generation,node_index:context.index}):'glyph_usage=1';
      const data=await this.request(this.url+'?'+query);if(token!==this.serial)return;
      this.data=data;
      this.hiddenGids=new Set((data.unused_empty_glyphs || []).map(([fontIndex,gid])=>`${fontIndex}:${gid}`));
      this.glyphVisibility.hidden=!this.hiddenGids.size;
      this.dialog.querySelector('.font-viewer-main').classList.toggle('cid-only',!!data.cid_only);
      this.cidForm.hidden=!data.cid_only;this.tabs.hidden=!!data.cid_only;this.search.hidden=!!data.cid_only;this.glyphList.hidden=!!data.cid_only;this.internal.hidden=true;this.internalHelp.hidden=true;
      this.controls.hidden=!!data.cid_only;this.canvas.toggleAttribute('hidden',!!data.cid_only);this.noOutline.hidden=!data.cid_only;
      if(data.cid_only && !context){
        const initial=Number.isInteger(selection?.cid)?{status:'available',cid:selection.cid}:data.initial_cid;
        this.cidInput.value=initial?.status==='available'?String(initial.cid):'';
        this.info.textContent=selection?t('cidOnlyInfo'):t(initial?.status==='available'?'cidInitialUsed':'cidInitialUnknown',initial || {});
        if(initial?.status==='available'){
          const lookupSerial=this.serial+1;await this.lookupCid();
          if(!selection && this.serial===lookupSerial && this.info)this.info.prepend(document.createTextNode(t('cidInitialUsed',initial)+'\n'));
        }
        return;
      }
      this.glyphs=data.glyphs?.map(g=>({...g,font_index:0})) || [];
      if(data.font.Fonts)Object.values(data.font.Fonts).forEach((font,i)=>this.glyphs.push(...(font.Charset || []).map(g=>({...g,font_index:i}))));
      this.tree=new StructureTree(this.internal,{onSelect:node=>{const name=node.value?.Name || decodeURIComponent(node.id.split('/').at(-1));const g=this.glyphs.find(g=>g.Name===name);if(g)this.selectGlyph(g);},onKeyboardSelect:node=>this.tree.onSelect(node),onHover:()=>{},onLeave:()=>{}});
      this.tree.mode='font';this.tree.append([this.tree.fontNode(data.format,data.font,'font-root')],this.internal);
      if(data.node){
        this.tabs.firstElementChild.textContent=t('nodeGlyphs');
        this.glyphs=data.node.entries.map((entry,i)=>({...entry.glyph,Name:entry.glyph?.Name || '',font_index:entry.glyph?.font_index || 0,nodeEntry:entry,occurrence:i,nodeCid:entry.cid}));
        this.controls.hidden=!!data.cid_only;this.canvas.toggleAttribute('hidden',!!data.cid_only);this.noOutline.hidden=!data.cid_only;
        const occurrences=data.node.entries.filter(entry=>entry.kind==='glyph');
        const summary=element('p');summary.className='node-text-summary';
        summary.textContent=occurrences.some(entry=>entry.text!=null)
          ?t('nodePdfText')+': '+occurrences.map(entry=>entry.text ?? t('nodeUnmappedText')).join('')+(data.node.truncated?' …':'')
          :t('nodeNoPdfText');
        this.tabs.after(summary);
        this.glyphList.hidden=false;this.search.hidden=false;this.cidForm.hidden=true;
        if(data.node.truncated){const notice=element('p',t('nodeGlyphLimit'));notice.className='node-glyph-context';this.tabs.after(notice);}
      }
      this.search.value='';this.renderGlyphs();
      const first=this.filtered.find(g=>selection && g.Name===selection.name && (g.font_index || 0)===selection.font_index) || this.filtered.find(g=>g.Name && g.Name!=='.notdef') || this.filtered.find(g=>!g.nodeEntry || g.nodeEntry.kind==='glyph');
      if(first)await this.selectGlyph(first);
      else this.info.textContent=t('noGlyphs');
    }catch(error){if(token===this.serial)this.info.textContent=t(error.uiKey || 'fontDecodeFailed',error.values || {message:error.message});}
  }
  async lookupCid(){
    const token=++this.serial;this.geometry=null;this.canvas.replaceChildren();
    try{
      const data=await this.request(this.url+`?glyph=__cid__&cid=${Number(this.cidInput.value)}`);
      if(token!==this.serial)return;
      this.preserveDetailsScroll(token);
      this.info.textContent=t('cidOnlyInfo');this.metrics.load(data);this.showUnicode(data);this.showCidDetails(data.cid_details);
    }catch(error){if(token===this.serial)this.info.textContent=t(error.uiKey || 'fontDecodeFailed',error.values || {message:error.message});}
  }
  renderGlyphs(){
    const query=this.search.value.trim().toLowerCase();
    this.filtered=this.glyphs.filter(g=>(this.showAllGids.checked || !this.hiddenGids.has(`${g.font_index || 0}:${g.GID}`)) && `${g.nodeEntry?JSON.stringify(g.nodeEntry):''} ${g.GID} ${g.Name} ${g.cids?.join(' ') || g.cid || ''} ${g.unicode} ${g.character}`.toLowerCase().includes(query));
    this.rowHeight=this.nodeContext?64:30;
    this.glyphList.scrollTop=0;this.glyphSpace=element('div');this.glyphSpace.style.cssText=`position:relative;height:${this.filtered.length*this.rowHeight}px`;
    this.glyphList.replaceChildren(this.glyphSpace);this.renderGlyphWindow();
  }
  renderGlyphWindow(){
    if(!this.glyphSpace)return;
    const start=Math.max(0,Math.floor(this.glyphList.scrollTop/this.rowHeight)-5),end=Math.min(this.filtered.length,start+Math.ceil(this.glyphList.clientHeight/this.rowHeight)+10);
    this.glyphSpace.replaceChildren();
    for(let i=start;i<end;i++){
      const g=this.filtered[i],entry=g.nodeEntry;
      let label=entry ? entry.kind==='string'?t('nodeString',{part:entry.part+1,bytes:entry.bytes}):
        entry.kind==='adjustment'?t('nodeAdjustment',{value:entry.value}):
        '#'+entry.occurrence+' <'+entry.code+'> '+(g.Name==='__cid__'?'CID '+entry.cid:g.Name || t('nodeGlyphUnresolved'))+(entry.cid===null || g.Name==='__cid__'?'':' · CID '+entry.cid)+(entry.text!=null?'\nToUnicode: '+entry.text:'')+(g.character?'\n'+t('nodeFontCandidate')+': '+unicodeSummary(g)+' ['+(g.unicode_source==='OpenType cmap'?t('unicodeFromCmap'):g.unicode_source || '—')+']':'')
        : `${g.GID}: ${g.Name}${g.cids?.length?' · CID '+g.cids.join(', '):''} ${unicodeSummary(g)}`;
      const button=element('button',label);button.className='font-glyph-row';button.style.top=i*this.rowHeight+'px';
      if(entry){button.classList.add('node-glyph-row');button.style.height=this.rowHeight+'px';}
      button.dataset.glyph=g.Name;button.title=label;
      button.setAttribute('aria-pressed',String(g.Name===this.currentGlyph?.Name && g.font_index===this.currentGlyph?.font_index && g.occurrence===this.currentGlyph?.occurrence));
      if(entry && entry.kind!=='glyph'){button.disabled=true;button.classList.add('node-glyph-marker');}
      button.onclick=()=>this.selectGlyph(g);this.glyphSpace.append(button);
    }
  }
  preserveDetailsScroll(token){
    const panel=this.detailsPanel,top=panel.scrollTop,left=panel.scrollLeft;
    // Restore after replacement and disclosure layout, only for the newest glyph.
    requestAnimationFrame(()=>{
      if(token===this.serial && panel.isConnected)panel.scrollTo(left,top);
    });
  }
  async selectGlyph(g,cid=null){
    if(g.nodeEntry && g.nodeEntry.kind!=='glyph')return;
    if(cid===null && g.nodeCid!==undefined)cid=g.nodeCid;
    const token=++this.serial;this.currentGlyph=g;this.renderGlyphWindow();
    if(g.nodeEntry && !g.Name){
      this.preserveDetailsScroll(token);this.metricsPanel.replaceChildren();this.cidDetails.replaceChildren();this.unicodeInfo.replaceChildren();
      this.geometry=null;this.canvas.replaceChildren();this.info.textContent=t('nodeGlyphUnresolved')+' · <'+g.nodeEntry.code+'>';
      return;
    }
    try{
      const data=await this.request(this.url+`?glyph=${encodeURIComponent(g.Name)}&font_index=${g.font_index || 0}${cid===null?'':'&cid='+cid}`);if(token!==this.serial)return;
      this.preserveDetailsScroll(token);
      if(g.nodeEntry && data.pdf_tounicode){data.pdf_tounicode.mappings=data.pdf_tounicode.mappings.filter(row=>row.code===g.nodeEntry.code);}
      if(data.cid_only){
        this.geometry=null;this.canvas.replaceChildren();this.info.textContent='#'+g.nodeEntry.occurrence+' · <'+g.nodeEntry.code+'> · CID '+cid;
        this.metrics.load(data);this.showUnicode(data);this.showCidDetails(data.cid_details);return;
      }
      this.geometry=data;this.showUnicode(data);this.showCidDetails(data.cid_details,data.cids,data.cid_mapping_source);
      this.metrics.load(data);this.fitMetrics();
      this.info.textContent=[`${g.Name} · GID ${g.GID}${g.cid!==null && g.cid!==undefined?' · CID '+g.cid:''}`,`${unicodeSummary(data) || unicodeSummary(g) || '—'} · ${t('unicodeSource')}: ${data.unicode_source==='OpenType cmap'?t('unicodeFromCmap'):data.unicode_source || g.unicode_source || '—'}`,`${t('glyphAdvance')}: ${data.advance==null?'—':Number(data.advance.toFixed(3))} · ${t('glyphBounds')}: ${data.bounds?.join(', ') || '—'}`,t('fontUnitsNote')].join('\n');if(g.nodeEntry)this.info.textContent='#'+g.nodeEntry.occurrence+' · <'+g.nodeEntry.code+'>\n'+this.info.textContent;this.baseInfo=this.info.textContent;this.draw();
    }catch(error){if(token===this.serial){this.preserveDetailsScroll(token);this.metricsPanel.replaceChildren();this.cidDetails.replaceChildren();this.unicodeInfo.replaceChildren();this.geometry=null;this.canvas.replaceChildren();this.info.textContent=t(error.uiKey || 'fontDecodeFailed',error.values || {message:error.message});}}
  }
  showUnicode(data){
    this.unicodeInfo.replaceChildren();
    const layout=element('section');layout.append(element('h3',t('openTypeLayout')));
    const tables=['GSUB','GPOS'].filter(tag=>this.data?.font?.[tag]);
    for(const tag of ['GSUB','GPOS']){
      const table=this.data?.font?.[tag];
      if(!table){layout.append(element('p',tag+': '+t('layoutAbsent')));continue;}
      if('Error' in table){
        layout.append(element('p',tag+': '+t('layoutError')));
      }else{
        layout.append(element('p',tag+': '+t('layoutCounts',{features:table.FeatureCount ?? table.Features?.length ?? 0,lookups:table.LookupCount ?? table.Data?.LookupList?.Lookup?.length ?? 0})));
        if(table.Features?.length)layout.append(element('p',table.Features.join(', ')));
      }
      const button=element('button',t('showLayoutRules'));button.onclick=()=>{
        this.internal.hidden=false;this.internalHelp.hidden=false;this.glyphList.hidden=true;this.search.hidden=true;
        this.tree.elements.get('font-root')?.setBranchOpen(true);
        const branch=this.tree.elements.get('font-root/'+tag);branch?.setBranchOpen(true);
        const summary=branch?.querySelector('summary');
        if(summary){let parent=summary.parentElement;while(parent && parent!==this.internal){if(parent.tagName==='DETAILS')parent.open=true;parent=parent.parentElement;}summary.scrollIntoView({block:'nearest'});summary.focus();}
      };layout.append(button);
    }
    if(tables.length)layout.append(element('p',t('layoutNotHistory')));
    this.unicodeInfo.append(layout);
    const technical=element('details');technical.className='glyph-technical';technical.append(element('summary',t('glyphTechnical')));rememberDisclosure(technical,'font/technical');
    const font=this.data?.font;
    const cff=font?.Fonts ? Object.values(font.Fonts)[this.currentGlyph?.font_index || 0] : null;
    const glyph=(cff || font)?.CharStrings?.[this.currentGlyph?.Name];
    const section=(label,value,note=null)=>{
      if(!value)return;
      const branch=element('details');branch.append(element('summary',t(label)));
      branch.addEventListener('toggle',()=>{if(branch.open && branch.children.length===1){
        if(note)branch.append(element('p',t(note)));
        branch.append(codeBlock(element('pre',typeof value==='string'?value:JSON.stringify(value,null,2))));
      }});rememberDisclosure(branch,'font/'+label);technical.append(branch);
    };
    section('glyphSourceInstructions',glyph?.Instructions?.join('\n'));
    section('glyphStorage',glyph?.Storage);
    section('glyphResolvedPath',data.commands,'glyphPathNote');
    if(technical.children.length>1)this.unicodeInfo.append(technical);
    const pdf=element('section');pdf.append(element('h3',t('pdfTextMapping')));
    const mapping=data.pdf_tounicode || {status:'no_context',mappings:[]};
    if(mapping.status!=='mapped')pdf.append(element('p',t('toUnicode_'+mapping.status)));
    for(const row of mapping.mappings){
      pdf.append(element('p',`<${row.code}> → ${row.text} (${[...row.text].map(c=>'U+'+c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')).join(' ')})`));
    }
    pdf.className='pdf-text-mapping';
    const fontSection=element('section');fontSection.className='font-unicode-mapping';
    fontSection.append(element('h3',t(data.unicode_source?.startsWith('Adobe-')?'collectionUnicodeMapping':'fontUnicodeMapping')));
    if(cmapCandidates(data).length>1){const note=element('p',t('unicodeAlternativesNote'));note.className='unicode-alternatives-note';fontSection.append(note);}
    this.unicodeInfo.append(pdf);
    if(data.unicode_characters?.length)this.unicodeInfo.append(fontSection);
    const sequences=mapping.mappings.map(row=>({text:row.text,target:pdf,characters:row.characters}));
    if(data.character && data.unicode_source==='Adobe Glyph List')sequences.push({text:data.character,target:fontSection,characters:data.unicode_characters || []});
    for(const sequence of sequences){
      if([...sequence.text].length<2)continue;
      const section=element('section');section.className='unicode-sequence';
      section.append(element('h3',t('unicodeSequence')));
      const preview=element('div',sequence.text);preview.className='unicode-sequence-preview';section.append(preview);
      const list=element('ol');list.className='unicode-sequence-points';
      for(const ch of sequence.text){
        const cp='U+'+ch.codePointAt(0).toString(16).toUpperCase().padStart(4,'0');
        const metadata=sequence.characters.find(c=>c.codepoint===cp);
        list.append(element('li',cp+' '+(metadata?.name || t('unicodeUnnamed'))));
      }
      section.append(list);sequence.target.append(section);
    }
    const pdfChars=new Map();
    for(const row of mapping.mappings)for(const c of row.characters)pdfChars.set(c.codepoint,c);
    const fontChars=new Map((data.unicode_characters || []).map(c=>[c.codepoint,c]));
    const groups=[[pdf,pdfChars,true],[fontSection,fontChars,false]];
    const fontUnicodeSource=c=>data.unicode_source?.startsWith('Adobe-') && data.cid!==null && data.cid!==undefined
      ? data.unicode_source+' (CID '+data.cid+' → '+c.codepoint+')'
      : data.unicode_source==='OpenType cmap'?t('unicodeFromCmap')
      : data.unicode_source==='Adobe Glyph List'?t('unicodeFromGlyphName')
      : data.unicode_source || '—';
    const facts=rows=>{
      const list=element('dl');list.className='character-facts';
      for(const [label,value] of rows){list.append(element('dt',label),element('dd',value || '—'));}
      return list;
    };
    for(const [parent,chars,fromPdf] of groups){
    if(!chars.size)continue;
    let target=parent;
    if(fromPdf && mapping.mappings.some(row=>[...row.text].length>1)){
      target=element('details');target.className='unicode-component-details';
      target.append(element('summary',t('unicodeComponents')));rememberDisclosure(target,'font/unicodeComponents');parent.append(target);
    }
    let firstCharacter=true,candidateIndex=0;
    for(const c of chars.values()){
      candidateIndex++;
      if(!fromPdf && pdfChars.has(c.codepoint)){
        const shared=element('div');shared.className='unicode-shared-reference';
        if(cmapCandidates(data).length>1)shared.append(element('h4',t('unicodeCandidate',{index:candidateIndex,total:chars.size})));
        shared.append(facts([[t('unicodeCodepoint'),c.codepoint],
        [document.documentElement.lang==='en'?'Unicode plane':'Unicode面',String(Math.floor(c.character.codePointAt(0)/65536))],[t('unicodeSource'),fontUnicodeSource(c)]]));
        target.append(shared);continue;
      }
      const pair=element('article');pair.className='character-sections';
      const section=element('section');section.className='unicode-character-section';
      if(firstCharacter){
        const heading=element('div');heading.className='unicode-section-heading';
        heading.append(element('h3',t('unicodeCharacterInfo')),element('small',t('unicodeDataSource')));
        section.append(heading);firstCharacter=false;
      }
      if(!fromPdf && cmapCandidates(data).length>1)section.append(element('h4',t('unicodeCandidate',{index:candidateIndex,total:chars.size})));
      const card=element('div');card.className='unicode-character-card';
      const symbol=element('span',c.character);symbol.className='unicode-character-symbol';
      const fields=element('div');fields.append(element('strong',c.name || t('unicodeUnnamed')));
      fields.append(facts([
        [t('unicodeSource'),fromPdf?t('unicodeFromPdf'):
          fontUnicodeSource(c)],
        [t('unicodeCodepoint'),c.codepoint],
        [document.documentElement.lang==='en'?'Unicode plane':'Unicode面',String(Math.floor(c.character.codePointAt(0)/65536))],
        [t('unicodeBlock'),t('unicodeBlock_'+c.block)===('unicodeBlock_'+c.block)?c.block:t('unicodeBlock_'+c.block)],
        [t('unicodeCategory'),(t('unicodeCategory_'+c.category)===('unicodeCategory_'+c.category)?c.category:t('unicodeCategory_'+c.category))+' ('+c.category+')'],
        [t('unicodeAge'),c.age?'Unicode '+c.age:'—']
      ]));
      card.append(symbol,fields);section.append(card);pair.append(section);
      if(Object.keys(c.japanese_codes || {}).length){
        const codesSection=element('section');codesSection.className='japanese-character-codes';
        codesSection.append(element('h3',t('japaneseCodes')));
        const codes=c.japanese_codes;
        const positionLabel=(key,pos)=>t(key,pos)+t(pos.level===0?'jisNonKanji':'jisLevel',pos);
        const rows=[['JIS X 0208',codes.jis0208?positionLabel('jisRowCell',codes.jis0208):t('jisNotIncluded')]];
        if(codes.jis)rows.push(['JIS X 0213',positionLabel('jisPosition',codes.jis)]);
        for(const [label,value] of Object.entries(codes))if(!['jis','jis0208'].includes(label))rows.push([label,value]);
        codesSection.append(facts(rows));pair.append(codesSection);
      }
      target.append(pair);
    }
    }
  }
  showCidDetails(data,cids,source){
    this.cidDetails.replaceChildren(element('summary',t('cidInvestigation')));
    if(!data)return;
    const body=element('div');this.cidDetails.append(body);
    if(source)body.append(element('p',`CID → GID: ${source}`));
    if(cids?.length>1){
      const label=element('label',t('cidChoose')),select=element('select');
      for(const cid of cids)select.add(new Option(String(cid),String(cid)));
      select.value=String(data.cid);select.onchange=()=>this.selectGlyph(this.currentGlyph,Number(select.value));
      label.append(select);body.append(label);
    }
    const info=element('dl');info.className='character-facts cid-source-info';
    const rows=data.ros?[['Registry',data.ros[0]],['Ordering',data.ros[1]],['Supplement',data.ros[2]],['CID',data.cid ?? '—']]:[];
    if(data.table)rows.push([t('cidReferenceFile'),data.table]);
    if(data.version)rows.push([t('cidOriginalTable'),data.version]);
    for(const [name,value] of rows)info.append(element('dt',name),element('dd',String(value)));
    body.append(info);
    if(data.status==='unavailable'){body.append(element('p',t('cidUnavailable')));return;}
    if(data.newer_supplement)body.append(element('p',t('cidNewerSupplement')));
    if(data.status==='missing'){body.append(element('p',t('cidMissing')));return;}
    if(!data.mappings.length){body.append(element('p',t('cidNoCodes')));return;}
    body.append(element('h3',t('cidCandidatesHeading')),element('p',t('cidCandidatesNote')));
    const table=element('table'),head=element('tr');
    head.append(element('th',t('encoding')),element('th',t('cidCodes')));table.append(head);
    for(const row of data.mappings){
      const tr=element('tr');tr.append(element('td',row.encoding),element('td',row.candidates.map(c=>`0x${c.hex.toUpperCase()}${c.vertical?' ('+t('cidVertical')+')':''}`).join(', ')));table.append(tr);
    }
    body.append(table);
  }
  fitMetrics(){this.initialView=this.metrics.fit(this.layers.glyphMetrics);this.view=[...this.initialView];}
  updateView(){this.canvas.setAttribute('viewBox',this.view.join(' '));}
  draw(){
    if(!this.geometry)return;const d=this.geometry;this.canvas.replaceChildren();this.updateView();
    const size=Math.max(this.initialView[2],this.initialView[3]),thin=size/700,radius=size/150;
    if(this.layers.glyphGrid){const step=10**Math.floor(Math.log10(size/10));const [x,y,w,h]=this.initialView;let path='';for(let a=Math.floor(x/step)*step;a<x+w;a+=step)path+=`M${a} ${y}v${h}`;for(let b=Math.floor(y/step)*step;b<y+h;b+=step)path+=`M${x} ${b}h${w}`;this.canvas.append(svg('path',{d:path,class:'glyph-grid','stroke-width':thin/2,fill:'none'}));}
    const group=svg('g',{transform:'scale(1 -1)'});this.canvas.append(group);
    if(this.layers.glyphMetrics)this.metrics.draw(this.canvas,this.initialView);
    group.append(svg('path',{d:d.path,class:'glyph-outline-path',fill:this.layers.glyphFill?'var(--glyph-fill)':'none',stroke:'var(--glyph-stroke)','stroke-width':thin}));
    let last=null,first=null,index=0;
    const point=(p,control=false,start=false)=>{if(!p || !this.layers.glyphPoints)return;const dot=svg('circle',{cx:p[0],cy:p[1],r:control?radius*0.6:radius,class:control?'glyph-control-point':start?'glyph-start-point':'glyph-on-point'});const title=svg('title');title.textContent=`#${index++} (${p[0]}, ${p[1]})`;dot.append(title);dot.style.cursor="crosshair";dot.onpointerdown=e=>e.stopPropagation();dot.onclick=()=>{this.info.textContent=this.baseInfo+`\n${t("glyphPoint")}: ${title.textContent} · ${control?t("offCurve"):t("onCurve")}`;};group.append(dot);};
    const handle=(a,b)=>{if(a && b && this.layers.glyphHandles)group.append(svg('line',{x1:a[0],y1:a[1],x2:b[0],y2:b[1],class:'glyph-handle','stroke-width':thin}));};
    for(const [op,pts] of d.commands){
      if(op==='moveTo'){first=last=pts[0];point(last,false,true);}
      else if(op==='lineTo'){for(const p of pts){point(p);last=p;}}
      else if(op==='curveTo'){handle(last,pts[0]);handle(pts[1],pts[2]);point(pts[0],true);point(pts[1],true);point(pts[2]);last=pts[2];}
      else if(op==='qCurveTo'){let current=last;for(let i=0;i<pts.length-1;i++){const control=pts[i],next=pts[i+1],end=i===pts.length-2?(next || first):[(control[0]+next[0])/2,(control[1]+next[1])/2];handle(current,control);handle(control,end);point(control,true);point(end);current=end;}last=current;}
      else if(op==='closePath')last=first;
    }
  }
  installPanZoom(){
    this.canvas.addEventListener('wheel',e=>{if(!this.view)return;e.preventDefault();const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(this.canvas.getScreenCTM().inverse()),x=(p.x-this.view[0])/this.view[2],y=(p.y-this.view[1])/this.view[3],f=Math.exp(Math.max(-0.3,Math.min(0.3,e.deltaY*0.002)));if(this.view[2]*f<this.initialView[2]/50 || this.view[2]*f>this.initialView[2]*10)return;this.view=[this.view[0]+this.view[2]*x*(1-f),this.view[1]+this.view[3]*y*(1-f),this.view[2]*f,this.view[3]*f];this.updateView();},{passive:false});
    let drag=null;this.canvas.onpointerdown=e=>{if(!this.view)return;drag={x:e.clientX,y:e.clientY,view:[...this.view],scale:this.canvas.getScreenCTM().a};this.canvas.setPointerCapture(e.pointerId);};
    this.canvas.onpointermove=e=>{if(!drag)return;this.view=[drag.view[0]-(e.clientX-drag.x)/drag.scale,drag.view[1]+(drag.y-e.clientY)/drag.scale,...drag.view.slice(2)];this.updateView();};this.canvas.onpointerup=this.canvas.onpointercancel=()=>drag=null;
  }
}

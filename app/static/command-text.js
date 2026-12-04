import {verticalDisplayCandidates} from './vertical-display.js';
// Preserve sequences from ToUnicode and alternatives from cmap as different kinds.
export function commandTextParts(node, {vertical=false}={}) {
  const glyphs=(node?.entries || []).filter(e=>e.kind==='glyph');
  if(!node?.truncated && glyphs.length && glyphs.every(e=>e.text!=null))
    return [{kind:'unicode',text:glyphs.map(e=>e.text).join('')}];
  const parts=[];
  for(const entry of glyphs){
    if(entry.text!=null){
      const last=parts.at(-1);
      if(last?.kind==='unicode')last.text+=entry.text;
      else parts.push({kind:'unicode',text:entry.text});
    }else{
      const g=entry.glyph, cps=g?.unicode_source==='OpenType cmap'?(g.unicode || '').trim().split(/\s+/).filter(Boolean):[];
      let text=cps.length>1?cps.map(cp=>`${String.fromCodePoint(parseInt(cp.slice(2),16))} (${cp})`).join(' / '):g?.character;
      const restored=vertical && g?.unicode_source==='Adobe-Japan1' ? verticalDisplayCandidates[entry.cid] : null;
      if(restored?.length===1)text=restored[0];
      const kind=text?(cps.length>1?'candidate':'font'):'unknown';
      const last=parts.at(-1);
      if(kind==='font' && last?.kind===kind && last.source===g?.unicode_source)last.text+=text;
      else parts.push({kind,text:text || `<${entry.code}>`,source:g?.unicode_source});
    }
  }
  if(node?.truncated)parts.push({kind:'incomplete',text:'…'});
  return parts.length?parts:[{kind:'unknown',text:''}];
}

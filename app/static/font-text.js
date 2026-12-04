import {t} from './i18n.js';
export function unicodePresence(font){return t(font.to_unicode?'unicodePresent':'unicodeAbsent');}
export function unicodeMapping(font){
  return t('unicodeMapping_'+(font.unicode_mapping || (font.to_unicode?'to_unicode':'unknown')),
    {collection:font.cid_collection || '',encoding:font.encoding || 'Encoding'});
}

/** Retain source tags from PDF.js text extraction; never match text by ordinal or bounds. */
export function collectSourceText(items,prefix,pageNumber){
  const path=[`p${pageNumber}`],frames=[],counts=new Map(),pieces=new Map();
  for(const item of items){
    if(item.type==='beginMarkedContent' || item.type==='beginMarkedContentProps'){
      const tagged=typeof item.tag==='string' && item.tag.startsWith(prefix+'_');
      frames.push(tagged);
      if(tagged){
        const base=path.at(-1)+'/'+item.tag.slice(prefix.length+1);
        const ordinal=(counts.get(base)||0)+1;counts.set(base,ordinal);
        path.push(`${base}:${ordinal}`);
      }
    }else if(item.type==='endMarkedContent'){
      if(frames.pop())path.pop();
    }else if(typeof item.str==='string' && path.length>1){
      const key=path.at(-1);
      if(!pieces.has(key))pieces.set(key,[]);
      pieces.get(key).push(item.str+(item.hasEOL?'\n':''));
    }
  }
  return new Map([...pieces].map(([key,value])=>[key,value.join('').replace(/\n+$/,'')]));
}

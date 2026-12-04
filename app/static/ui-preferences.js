const KEY='pdfanalyzer.disclosures.v1';
export function disclosurePreferences(){
  try{
    const data=JSON.parse(localStorage.getItem(KEY) || '{}');
    if(!data || typeof data!=='object' || Array.isArray(data))return {};
    return Object.fromEntries(Object.entries(data).filter(([key,value])=>key.length<120 && typeof value==='boolean'));
  }catch{return {};}
}
export function rememberDisclosure(element,key){
  const value=disclosurePreferences()[key];
  if(typeof value==='boolean')element.open=value;
  let last=element.open;
  element.addEventListener('toggle',()=>{
    if(!element.isConnected || element.open===last)return;
    last=element.open;
    try{localStorage.setItem(KEY,JSON.stringify({...disclosurePreferences(),[key]:last}));}catch{}
  });
}
// Persist only application-defined categories, never document names or references.
export function treeDisclosureKey(id){
  if(['catalog','info','trailer','Font','Image','Form','ExtGState','ColorSpace','Pattern','Shading','Properties','ColorSpace/device','ColorSpace/special','ColorSpace/indexed','font-root'].includes(id))return 'tree/'+id;
  if(/^checks\/[A-Za-z]+$/.test(id))return 'tree/'+id;
  const group=id?.match(/\/group-(fontGroupOverview|fontGroupStorage|fontGroupSubrs|fontGroupGlyphs|fontGroupHints)$/);
  return group?'tree/'+group[1]:null;
}

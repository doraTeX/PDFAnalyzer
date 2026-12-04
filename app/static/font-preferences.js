const KEY='pdfanalyzer.fontDisplay.v1';
export function readFontPreferences(section){
  try{
    const value=JSON.parse(localStorage.getItem(KEY) || '{}')?.[section];
    if(!value || typeof value!=='object' || Array.isArray(value))return {};
    return Object.fromEntries(Object.entries(value).filter(([key,v])=>key.length<160 && typeof v==='boolean'));
  }catch{return {};}
}
export function saveFontPreference(section,key,value){
  try{
    const preferences={metrics:readFontPreferences('metrics'),layers:readFontPreferences('layers')};
    preferences[section][key]=value;
    localStorage.setItem(KEY,JSON.stringify(preferences));
  }catch{/* Disabled storage must not interrupt font inspection. */}
}

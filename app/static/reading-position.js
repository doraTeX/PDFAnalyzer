// Only content fingerprints and view coordinates are persisted, never PDF bytes or names.
export const POSITION_KEY='pdfanalyzer.readingPositions.v2';
const OLD_KEY='pdfanalyzer.readingPositions.v1', SECRET_KEY='pdfanalyzer.positionKey.v2';
export const POSITION_MAX_AGE=90*24*60*60*1000;
const blocked=new Set(),opened=new Set();let signingKey;
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
export async function contentFingerprint(buffer){
 try{
  signingKey ||= (async()=>{
   let secret;
   try{secret=localStorage.getItem(SECRET_KEY);localStorage.removeItem(OLD_KEY);}catch{}
   if(!/^[a-f0-9]{64}$/.test(secret||'')){
    secret=hex(crypto.getRandomValues(new Uint8Array(32)));
    try{localStorage.setItem(SECRET_KEY,secret);}catch{}
   }
   return crypto.subtle.importKey('raw',Uint8Array.from(secret.match(/../g),b=>parseInt(b,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  })();
  const hash=hex(await crypto.subtle.sign('HMAC',await signingKey,buffer));opened.add(hash);return hash;
 }catch{return null;}
}
export function clearPositions(){
 for(const hash of opened)blocked.add(hash);
 for(const [hash] of entries())blocked.add(hash);
 try{localStorage.removeItem(POSITION_KEY);localStorage.removeItem(OLD_KEY);}catch{}
}
const validHash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function valid(value){
  return value && Number.isInteger(value.page) && value.page>0 &&
    (value.zoom==='fit' || (typeof value.zoom==='string' && Number(value.zoom)>=0.25 && Number(value.zoom)<=4)) &&
    ['x','y'].every(key=>Number.isFinite(value[key]) && value[key]>=0);
}
function entries(){
  try{
    const data=JSON.parse(localStorage.getItem(POSITION_KEY)||'[]');
    const kept=Array.isArray(data)?data.filter(item=>Array.isArray(item)&&validHash(item[0])&&valid(item[1])&&Number.isFinite(item[1].savedAt)&&item[1].savedAt<=Date.now()&&Date.now()-item[1].savedAt<POSITION_MAX_AGE):[];
    if(Array.isArray(data)&&kept.length!==data.length)localStorage.setItem(POSITION_KEY,JSON.stringify(kept));
    return kept;
  }catch{return [];}
}
export function readPosition(hash,pageCount){
  if(!validHash(hash))return null;
  blocked.delete(hash);
  const value=entries().find(item=>item[0]===hash)?.[1];
  return value?.page<=pageCount?value:null;
}
export function writePosition(hash,value){
  if(!validHash(hash)||!valid(value)||blocked.has(hash))return;
  const {page,zoom,x,y}=value;
  const data=[[hash,{page,zoom,x,y,savedAt:Date.now()}],...entries().filter(item=>item[0]!==hash)].slice(0,2000);
  // Storage can be disabled or full. Viewing a PDF must still work.
  try{localStorage.setItem(POSITION_KEY,JSON.stringify(data));}catch{}
}

// Purge old unsalted records and expired entries when the application loads.
try{localStorage.removeItem(OLD_KEY);}catch{}
entries();

import {codeBlock} from "./code-block.js";
import {t} from './i18n.js';
const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
function dialog(title){const d=el('dialog');d.className='security-dialog';const heading=el('h2',t(title));heading.id='dialog-'+title;d.setAttribute('aria-labelledby',heading.id);d.append(heading);document.body.append(d);return d;}
export function askPassword(doc,request){
  return new Promise(resolve=>{
    const d=dialog('passwordTitle');d.id='password-dialog';
    const form=el('form'),hint=el('p',t('passwordHint')),label=el('label',t('passwordLabel')),input=el('input');
    input.type='password';input.autocomplete='off';input.required=true;input.id='pdf-password';label.htmlFor=input.id;
    const error=el('p');error.setAttribute('role','alert');
    const submit=el('button',t('unlock')),cancel=el('button',t('cancel'));cancel.type='button';
    form.append(hint,label,input,error,submit,cancel);d.append(form);
    let working=false;
    function close(value){input.value='';d.close();d.remove();resolve(value);}
    cancel.onclick=()=>close(null);
    d.oncancel=e=>{e.preventDefault();if(!working)close(null);};
    form.onsubmit=async e=>{
      e.preventDefault();if(working)return;working=true;submit.disabled=cancel.disabled=true;error.textContent='';
      let password=input.value;input.value='';
      try{await request(`/api/documents/${doc.id}/unlock`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});close(password);}
      catch(e){error.textContent=t(e.uiKey || 'error',e.values || {message:e.message});input.focus();}
      finally{password='';working=false;submit.disabled=cancel.disabled=false;}
    };
    d.showModal();input.focus();
  });
}
export function showSecurity(data,structure,details={},onNavigate=()=>{}){
  const d=dialog('documentInfo');d.id='security-dialog';
  const objects=structure?.qpdf?.[1] || {};
  const infoRef=objects.trailer?.value?.['/Info'];
  const info=typeof infoRef==='string'?objects['obj:'+infoRef]?.value:infoRef;
  const columns=el('div');columns.className='document-info-columns';
  const metadataSection=el('section'),securitySection=el('section');
  const metadataHeading=el('h3',t('documentMetadata'));metadataHeading.id='document-metadata-heading';
  metadataSection.setAttribute('aria-labelledby',metadataHeading.id);metadataSection.append(metadataHeading);
  const securityHeading=el('h3',t('security'));securityHeading.id='document-security-heading';
  securitySection.setAttribute('aria-labelledby',securityHeading.id);securitySection.append(securityHeading);
  columns.append(metadataSection,securitySection);d.append(columns);
  const metadata=el('dl');
  for(const [key,raw] of Object.entries(info || {})) {
    const name=key.slice(1), translated=t('metadata_'+name);
    let value=typeof raw==='string' && raw.startsWith('u:')?raw.slice(2):raw;
    const decoded=structure?.decoded_info?.[key];
    if(decoded)value=decoded.text;
    if(['CreationDate','ModDate'].includes(name) && typeof value==='string') {
      const m=/^D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(.*)$/.exec(value);
      if(m)value=`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]} ${m[7]}`.trim();
    }
    const description=el('dd',typeof value==='object'?JSON.stringify(value):String(value));
    if(decoded)description.append(el('small',' '+t('metadataDecoded',{encoding:decoded.encoding})));
    metadata.append(el('dt',translated==='metadata_'+name?name:translated),description);
  }
  metadataSection.append(metadata.children.length?metadata:el('p',t('metadataEmpty')));
  const list=el('dl');
  const field=(name,value)=>{list.append(el('dt',t(name)),el('dd',String(value)));};
  field('encryption',t(data.encrypted?'encryptedYes':'encryptedNo'));
  field('userPassword',t(data.user_password==='absent'?'passwordAbsent':data.user_password));
  field('ownerPassword',t(data.owner_password));
  field('authenticatedAs',t('auth_'+data.authenticated_as));
  for(const [key,value] of Object.entries(data.capabilities))field('permission_'+key,t(value?'allowed':'forbidden'));
  if(data.encrypted){const p=data.parameters;field('encryptionMethod',`${p.method} · ${p.bits} bit`);field('encryptionRevision',`V=${p.V}, R=${p.R}, P=${p.P}`);}
  securitySection.append(list);
  if(data.user_password==='present' && data.open_password_required===false)
    securitySection.append(el('p',t('openPasswordException')));
  const label=(ja,en)=>document.documentElement.lang==='en'?en:ja;
  const section=(title)=>{const node=el('details');node.append(el('summary',title));d.append(node);return node;};
  const declarations=section(label('PDF/X・PDF/A・PDF/UA 適合宣言','PDF/X · PDF/A · PDF/UA declarations'));
  declarations.open=true;
  const declared=el('dl');
  for(const item of details.declarations || [])declared.append(el('dt',`${item.standard} · ${item.field} (${item.source})`),el('dd',item.value));
  declarations.append(declared.children.length?declared:el('p',label('適合宣言が見つかりません。','No conformance declarations found.')));
  const xmp=section('XMP');
  const fields=el('dl');for(const item of details.xmp_fields || []){const term=el('dt',item.field);term.title=item.namespace;fields.append(term,el('dd',item.value));}xmp.append(fields);
  if(details.xmp){const raw=el('details');raw.append(el('summary',label('元のXMP','Original XMP')),codeBlock(el('pre',details.xmp)));xmp.append(raw);}
  else xmp.append(el('p',label('XMPなし','No XMP')));
  const annotations=section(label('注釈','Annotations')+` (${details.annotations?.length || 0})`);
  const annotationLabels={subtype:label('種類','Type'),contents:label('内容','Contents'),author:label('作成者／フィールド名（T）','Author / field name (T)'),subject:label('件名','Subject'),modified:label('更新日時','Modified'),rect:label('矩形（PDF座標）','Rectangle (PDF coordinates)'),flags:label('フラグ','Flags'),action:label('アクション種別','Action type'),uri:'URI',field_type:label('フィールド種別','Field type'),field_value:label('フィールド値','Field value')};
  for(const item of details.annotations || []){
    const entry=el('details');entry.append(el('summary',`${item.page} · ${item.subtype} · ${item.ref || ''}`));
    const fields=el('dl');for(const [key,name] of Object.entries(annotationLabels)){const value=item[key];if(value!==undefined && value!=='')fields.append(el('dt',name),el('dd',Array.isArray(value)?value.join(', '):String(value)));}
    fields.append(el('dt',label('印刷フラグ','Print flag')),el('dd',item.print?'ON':'OFF'));entry.append(fields);
    const go=el('button',label('ページ・PDFオブジェクトへ移動','Go to page / PDF object'));go.onclick=()=>{d.close();d.remove();onNavigate(item);};entry.append(go);annotations.append(entry);
  }
  const bookmarks=section(label('しおり','Bookmarks')+` (${details.bookmarks?.length || 0})`);
  for(const item of details.bookmarks || []){const go=el('button',`${item.page || '—'} · ${item.title}`);go.style.marginInlineStart=`${item.depth}em`;go.style.display='block';go.disabled=!item.page;go.onclick=()=>{d.close();d.remove();onNavigate(item);};bookmarks.append(go);}
  if(details.errors?.length){const errors=section(label('取得できなかった情報','Information unavailable'));errors.append(el('pre',details.errors.join('\n')));}
  const actions=el('div');actions.className='document-info-actions';
  const download=el('div');download.className='document-info-download';
  const button=el('button');button.type='button';
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
  const path=document.createElementNS(icon.namespaceURI,'path');
  path.setAttribute('d','M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5');icon.append(path);button.append(icon);
  const formatPicker=el('select');formatPicker.setAttribute('aria-label',label('ダウンロード形式','Download format'));
  formatPicker.add(new Option('JSON','json'));formatPicker.add(new Option('Markdown','md'));
  const updateDownloadLabel=()=>{const text=label('ダウンロード','Download')+' ('+formatPicker.selectedOptions[0].textContent+')';button.title=text;button.setAttribute('aria-label',text);};
  formatPicker.onchange=updateDownloadLabel;updateDownloadLabel();
  const picker=el('span');picker.className='document-info-download-format';picker.append(formatPicker);
  button.onclick=()=>{
    const format=formatPicker.value,report={info:info || {},security:data,...details};
    const content=format==='json'?JSON.stringify(report,null,2):'# PDF document information\n\n'+Object.entries(report).map(([key,value])=>'## '+key+'\n\n    '+JSON.stringify(value,null,2).replaceAll('\n','\n    ')).join('\n\n');
    const url=URL.createObjectURL(new Blob([content],{type:format==='json'?'application/json':'text/markdown'}));const a=el('a');a.href=url;a.download='pdf-document-info.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  download.append(button,picker);actions.append(download);
  const close=el('button',t('close'));close.onclick=()=>{d.close();d.remove();};actions.append(close);d.append(actions);
  d.oncancel=()=>d.remove();d.showModal();
}

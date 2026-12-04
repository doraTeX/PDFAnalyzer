import {t} from './i18n.js';
export function printCheckNodes(report,query='') {
  const notice={id:'checks/notice',label:t('printCheckNotice'),value:t('printCheckScope')};
  if(!report)return [notice,{id:'checks/missing',label:t('printCheckMissing')}];
  const groups=report.groups.map(group=>({
    id:'checks/'+group.key,
    label:`${t('check_'+group.key)} — ${group.findings.length?t(group.severity==='info'?'checkInfo':'checkReview',{count:group.findings.length}):t(group.checked?'checkNoFindings':'checkNoTargets')}`,
    value:t('scope_'+group.key),
    children:()=>[
      {id:'checks/'+group.key+'/scope',label:t('scope_'+group.key)},
      ...group.findings.map((finding,i)=>({
        id:`checks/${group.key}/${i}`,check:finding.pages?.length?{...finding,ref:null}:finding,
        label:[finding.page?`${t('page')} ${finding.page}`:null,t('check_'+finding.code,{...finding.values,reason:finding.values?.reason?t('glyphReason_'+finding.values.reason):''}),finding.usage?t('printUsage_'+finding.usage):null,finding.ref].filter(Boolean).join(' · '),
        value:t('scope_'+group.key),
        children:finding.pages?.length?()=>[...finding.pages.map((child,j)=>({id:`checks/${group.key}/${i}/${j}`,check:child,label:`${t('page')} ${child.page}${child.use?' · '+child.use.key:''}` })), ...(finding.ref?[{id:`checks/${group.key}/${i}/definition`,check:{ref:finding.ref},label:finding.ref}]:[])]:undefined,
      })).filter(n=>!query || n.label.toLowerCase().includes(query.toLowerCase())),
    ],
  }));
  return [notice,...groups];
}

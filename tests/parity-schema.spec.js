import {test,expect} from '@playwright/test';
import {gunzipSync} from 'node:zlib';import fs from 'node:fs';
import {compare} from './compare.js';import {serverComparable,PREFLIGHT_EXTENSIONS} from './parity-schema.js';
test('parity rejects unexpected additions, missing fields, and changed baseline values',()=>{
 const baseline=JSON.parse(gunzipSync(fs.readFileSync('tests/reference/probe.json.gz'))).manifest;
 const current=structuredClone(baseline);
 for(const resource of current.resources)if(resource.font)resource.font.recorded_properties={};
 const rows=[...current.pages.flatMap(p=>p.rows)];
 while(rows.length){const row=rows.pop();if(row.font){row.font.recorded_properties={};row.font.source={index:0,key:'p1/s1:1',operator:'Tf',page:1,stream:'4 0 R'};}rows.push(...row.children);}
 current.print_checks.version=3;current.print_checks.groups.push(...PREFLIGHT_EXTENSIONS.map(key=>({key})));
 compare(baseline,serverComparable(current));
 for(const change of [v=>v.unexpected=true,v=>delete v.pages[0].rows,v=>v.print_checks.groups[0].unexpected=true]){
  const mutated=structuredClone(current);change(mutated);expect(()=>compare(baseline,serverComparable(mutated))).toThrow();
 }
 const mutated=structuredClone(current);mutated.print_checks.version=4;expect(()=>serverComparable(mutated)).toThrow();
});

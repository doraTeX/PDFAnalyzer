import assert from 'node:assert/strict';
// Explicit WASM extensions only. Unknown additions still fail compare().
export const FONT_EXTENSIONS=['recorded_properties'];
export const ROW_FONT_EXTENSIONS=['source',...FONT_EXTENSIONS];
export const PREFLIGHT_EXTENSIONS=['thinLines','annotations','cmykAmounts'];
export function serverComparable(manifest){
 const value=structuredClone(manifest);
 const stripFont=(font,row=false)=>{
  assert.ok(font.recorded_properties && typeof font.recorded_properties==='object','recorded_properties required');
  for(const key of Object.keys(font.recorded_properties))assert.ok(['/FontFamily','/FontStretch','/FontWeight','/Flags','/ItalicAngle','/Ascent','/Descent','/Leading','/CapHeight','/XHeight'].includes(key),'unexpected recorded property '+key);
  if(row){assert.deepEqual(Object.keys(font.source).sort(),['index','key','operator','page','stream']);assert.ok(['Tf','gs'].includes(font.source.operator));delete font.source;}
  delete font.recorded_properties;
 };
 for(const resource of value.resources)if(resource.font)stripFont(resource.font);
 const rows=value.pages.flatMap(page=>page.rows);
 while(rows.length){const row=rows.pop();if(row.font)stripFont(row.font,true);rows.push(...row.children);}
 assert.equal(value.print_checks.version,3);
 for(const key of PREFLIGHT_EXTENSIONS)assert.equal(value.print_checks.groups.filter(g=>g.key===key).length,1);
 value.print_checks.version=2;
 value.print_checks.groups=value.print_checks.groups.filter(g=>!PREFLIGHT_EXTENSIONS.includes(g.key));
 return value;
}

import assert from 'node:assert/strict';
// 原本・文字コード・参照は厳密比較。数値だけ相対1e-10/絶対1e-9を許容。
export function compare(a,b,path='root'){
 if(typeof a==='number'&&typeof b==='number'){assert.ok(Math.abs(a-b)<=1e-9+Math.abs(a)*1e-10,path);return;}
 if(a&&b&&typeof a==='object'&&typeof b==='object'){
  assert.deepEqual(Object.keys(b).sort(),Object.keys(a).sort(),path);for(const k of Object.keys(a)){if(path==='root'&&k==='prefix')continue;compare(a[k],b[k],path+'.'+k);}return;
 }
 assert.equal(b,a,path);
}

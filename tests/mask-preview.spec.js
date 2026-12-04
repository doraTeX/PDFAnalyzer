import {test,expect} from '@playwright/test';
import {maskPreview} from '../app/static/mask-preview.js';
test('packed stencil reduction averages coverage, polarity and non-byte-aligned rows',()=>{
 const long=maskPreview(new Uint8Array(8),64,1,false,1024,16);
 expect(long.width).toBe(16);expect(long.height).toBe(1);
 const a=maskPreview(new Uint8Array([0b01000000,0b11100000]),3,2,false,1);
 expect(a.width*a.height).toBe(1);expect(a.data[3]).toBe(85);
 const b=maskPreview(new Uint8Array([0b01000000,0b11100000]),3,2,true,1);
 expect(b.data[3]).toBe(170);
 const c=maskPreview(new Uint8Array([0,255]),8,2,false,16);
 expect([...c.data].filter((_,i)=>i%4===3)).toEqual([...Array(8).fill(255),...Array(8).fill(0)]);
});

import {deflateSync} from 'node:zlib';
function stencilPdf(){
 const packed=Buffer.alloc(8192*8192/8,0xff);
 // Opaque left half, transparent right half, every row.
 for(let y=0;y<8192;y++)packed.fill(0,y*1024,y*1024+512);
 const compressed=deflateSync(packed),body=Buffer.from('q 100 0 0 100 0 0 cm /I Do Q');
 const stream=(dict,bytes)=>Buffer.concat([Buffer.from(`<< ${dict} /Length ${bytes.length} >>\nstream\n`),bytes,Buffer.from('\nendstream')]);
 const objs=[Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),Buffer.from('<< /Type /Pages /Count 1 /Kids [3 0 R] >>'),Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /I 5 0 R >> >> /Contents 4 0 R >>'),stream('',body),stream('/Type /XObject /Subtype /Image /Width 8192 /Height 8192 /BitsPerComponent 1 /ImageMask true /Filter /FlateDecode',compressed)];
 let out=Buffer.from('%PDF-1.7\n'),offsets=[];
 for(const [i,obj] of objs.entries()){offsets.push(out.length);out=Buffer.concat([out,Buffer.from(`${i+1} 0 obj\n`),obj,Buffer.from('\nendobj\n')]);}
 const start=out.length;return Buffer.concat([out,Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${start}\n%%EOF`)]);
}
test('renderer reduces packed stencils only when the canvas budget requires it',async({page})=>{
 await page.goto('/');
 const result=await page.evaluate(async bytes=>{
  const pdfjs=await import('/vendor/pdfjs/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/build/pdf.worker.mjs';
  const task=pdfjs.getDocument({data:new Uint8Array(bytes),maxImageSize:-1,canvasMaxAreaInBytes:1024*1024});
  let reduced=false;task.onImagePreviewReduced=()=>{reduced=true;};
  const pdf=await task.promise,p=await pdf.getPage(1),canvas=document.createElement('canvas');canvas.width=canvas.height=100;
  await p.render({canvas,viewport:p.getViewport({scale:1})}).promise;
  const ctx=canvas.getContext('2d'),left=[...ctx.getImageData(25,50,1,1).data],right=[...ctx.getImageData(75,50,1,1).data];
  await task.destroy();return {reduced,left,right};
 },[...stencilPdf()]);
 expect(result).toEqual({reduced:true,left:[0,0,0,255],right:[255,255,255,255]});
});

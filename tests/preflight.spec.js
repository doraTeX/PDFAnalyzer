import {test,expect} from '@playwright/test';
function preflightPdf(){
 const stream=(dictionary,body)=>`<< ${dictionary} /Length ${Buffer.byteLength(body)} >>\nstream\n${body}endstream`;
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /F1 5 0 R >> >> /Annots [<< /Type /Annot /Subtype /Text /Rect [1 1 20 20] /F 4 >>] /Contents 4 0 R >>',
  stream('', '.8 .8 .8 .8 k 0 0 200 200 re f 0 w 10 10 m 100 100 l S /F1 Do\n'),
  stream('/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /F2 6 0 R >> >>','0.1 w 10 10 m 100 100 l S 0 1 0 rg 20 20 100 100 re f /F2 Do\n'),
  stream('/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << >>','0 0 1 rg 40 40 50 50 re f\n'),
 ];
 let pdf='%PDF-1.7\n',offsets=[0];
 objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});
 const start=Buffer.byteLength(pdf);
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
 for(const offset of offsets.slice(1))pdf+=`${String(offset).padStart(10,'0')} 00000 n \n`;
 pdf+=`trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${start}\n%%EOF`;
 return Buffer.from(pdf);
}

test('WASM preflight detects path ink, inherited hairlines, thin Form strokes and annotation flags',async({page})=>{
 await page.goto('/');
 const report=await page.evaluate(async(bytes)=>{
  const {openFile,browserFetch,prepareBinaries}=await import('/browser/backend.js');
  await prepareBinaries();
  const d=await openFile(new File([new Uint8Array(bytes)],'preflight.pdf'));
  for(;;){const p=await(await browserFetch(`/api/documents/${d.id}/progress`)).json();if(p.state==='failed')throw Error(JSON.stringify(p));if(p.state==='complete')break;await new Promise(r=>setTimeout(r,100));}
  return (await(await browserFetch(`/api/documents/${d.id}/manifest?part=index`)).json()).print_checks;
 },[...preflightPdf()]);
 const group=key=>report.groups.find(g=>g.key===key);
 expect(group('thinLines').findings.map(f=>f.code)).toEqual(['hairline','thinLine']);
 expect(group('thinLines').findings[1].values).toEqual({minimum:0.1,maximum:0.1});
 expect(group('cmykAmounts').findings[0]).toMatchObject({code:'highCmykFill',values:{percent:320},use:{page:1}});
 expect(group('annotations').findings[0].code).toBe('printedAnnotation');
 await page.locator('#welcome-file').setInputFiles({name:'preflight.pdf',mimeType:'application/pdf',buffer:preflightPdf()});
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
 await page.getByRole('tab',{name:'印刷用チェック',exact:true}).click();
 await expect(page.getByText(/細線・ヘアライン —/)).toBeVisible();
 await page.getByText(/細線・ヘアライン —/).click();
 await page.getByText(/0幅のヘアライン：/).click();
 await expect(page.locator('#tree-content .selected')).toContainText('S');
 await page.screenshot({path:'/tmp/pdfanalyzer-preflight.png'});
});

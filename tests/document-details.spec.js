import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
function fixture(){
 const stream=(dict,body)=>`<< ${dict} /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`;
 const xml='<x xmlns:a="http://www.aiim.org/pdfa/ns/id/" xmlns:u="http://www.aiim.org/pdfua/ns/id/" a:part="3"><a:conformance>U</a:conformance><u:part>1</u:part></x>';
 const objects=[
 '<< /Type /Catalog /Pages 2 0 R /Metadata 5 0 R /Outlines 10 0 R >>',
 '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
 '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 6 0 R >> >> /Annots [8 0 R] /Contents 4 0 R >>',
 stream('','BT /F1 12 Tf 20 200 Td (A) Tj ET'),
 stream('/Type /Metadata /Subtype /XML',xml),
 '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 7 0 R /FontDescriptor 12 0 R >>',
 stream('','/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Test def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <41> <D835DC39> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end'),
 '<< /Type /Annot /Subtype /Text /Rect [1 2 20 30] /F 4 /Contents (<script>bad</script>) /T (Author) >>',
 '<< /GTS_PDFXVersion (PDF/X-4) >>',
 '<< /Type /Outlines /First 11 0 R /Last 11 0 R /Count 1 >>',
 '<< /Title (Chapter) /Parent 10 0 R /Dest [3 0 R /Fit] >>',
 '<< /Type /FontDescriptor /FontName /Helvetica /FontFamily (Helvetica) /Flags 32 /Ascent 800 /Descent -200 /Leading 100 /ItalicAngle 0 /FontBBox [0 -200 1000 800] >>'
 ];
 let pdf='%PDF-1.7\n',offsets=[0];objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const start=Buffer.byteLength(pdf);
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Root 1 0 R /Info 9 0 R /Size ${objects.length+1} >>\nstartxref\n${start}\n%%EOF`;
 return Buffer.from(pdf);
}
test('document declarations, XMP, annotations, export, navigation and supplementary Unicode search',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.locator('#welcome-file').setInputFiles({name:'details.pdf',mimeType:'application/pdf',buffer:fixture()});
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
 await page.locator('#security').click();const dialog=page.locator('#security-dialog');await expect(dialog).toBeVisible();
 await expect(dialog).toContainText('PDF/X-4');await expect(dialog).toContainText('PDF/A · part');await expect(dialog).toContainText('PDF/UA · part');
 await dialog.locator(':scope > details > summary').filter({hasText:/^注釈/}).click();
 await dialog.getByText('1 · /Text · 8 0 R',{exact:true}).click();
 await expect(dialog).toContainText('<script>bad</script>');expect(await dialog.locator('script').count()).toBe(0);
 await page.screenshot({path:'/tmp/pdfanalyzer-document-details.png'});
 const download=page.waitForEvent('download');await dialog.getByRole('button',{name:'ダウンロード (JSON)',exact:true}).click();
 const file=await download;const chunks=[];for await(const c of await file.createReadStream())chunks.push(c);
 const exported=JSON.parse(Buffer.concat(chunks).toString());expect(exported.annotations[0].contents).toBe('<script>bad</script>');expect(exported.bookmarks[0].page).toBe(1);
 await dialog.getByRole('combobox',{name:'ダウンロード形式'}).selectOption('md');
 const markdown=page.waitForEvent('download');await dialog.getByRole('button',{name:'ダウンロード (Markdown)',exact:true}).click();
 expect((await markdown).suggestedFilename()).toBe('pdf-document-info.md');
 await expect(dialog).not.toContainText('規格への適合性を検証した結果');
 await dialog.getByRole('button',{name:'ページ・PDFオブジェクトへ移動'}).click();await expect(dialog).toHaveCount(0);await expect(page.locator('#object-ref')).toHaveValue('8 0 R');
 await page.locator('#search-kind').selectOption('text');await page.locator('#search').fill('𝐹');await expect(page.locator('mark.search-hit').first()).toBeVisible({timeout:30000});
 await page.locator('mark.search-hit').first().click();await expect(page.locator('#detail')).toContainText('/FontFamily');await expect(page.locator('#detail')).toContainText('Helvetica');
 await expect(page.locator('.font-size-box .font-descriptor-section')).toHaveCount(0);
 await page.getByRole('button',{name:'設定元のTf命令へ移動：#1 · 4 0 R',exact:true}).click();
 await expect(page.locator('#tree .selected')).toContainText('/F1 12 Tf');
 await expect(page.locator('#detail .font-source-link')).toHaveCount(0);
 await page.getByRole('button',{name:'FontDescriptorの元情報へ移動：12 0 R',exact:true}).click();
 await expect(page.locator('#object-ref')).toHaveValue('12 0 R');
 await expect(page.locator('#tree')).toContainText('/Ascent');
 expect(errors).toEqual([]);
});

test('downloads the active tab’s original PDF and filename while offline', async ({ page, context }) => {
  const input = fixture();
  const sample = await readFile('app/samples/five-distinct-boxes.pdf');
  await page.goto('/');
  const savePdf = page.getByRole('button', { name: 'PDFを保存', exact: true });
  await expect(savePdf).toBeHidden();

  await page.locator('#welcome-file').setInputFiles({ name: '文書.pdf', mimeType: 'application/pdf', buffer: input });
  await page.waitForFunction(() => window.__probe?.verified);
  await page.locator('#new-document-tab').click();
  await page.locator('[data-sample="boxes"]').click();
  await page.waitForFunction(() => window.__probe?.verified);

  await expect(savePdf.locator('svg')).toBeVisible();
  await expect(savePdf).toHaveText('');
  await expect(savePdf).toHaveAttribute('title', 'PDFを保存');

  await context.setOffline(true);
  const downloadOriginal = async (filename, expectedBytes) => {
    const pending = page.waitForEvent('download');
    await savePdf.click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(filename);
    expect(await readFile(await download.path())).toEqual(expectedBytes);
  };
  await downloadOriginal('five-distinct-boxes.pdf', sample);
  await page.getByRole('tab', { name: '文書.pdf', exact: true }).click();
  await downloadOriginal('文書.pdf', input);
});

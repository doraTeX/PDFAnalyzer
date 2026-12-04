import {test,expect} from '@playwright/test';
import {HitIndex} from '../app/static/model-index.js';
test('overlap candidates retain different-depth leaves and exclude hit ancestors',()=>{
 const leaf={key:'leaf',depth:5,paint:true},parent={key:'form',depth:4,paint:true,children:[leaf]};
 const shallow={key:'shallow',depth:3,paint:true},sibling={key:'sibling',depth:5,paint:true};
 const state={key:'state',depth:6,paint:false};
 const rows=[shallow,parent,leaf,sibling,state];
 const bounds=new Map(rows.map(row=>[row.key,[0,0,1,1]]));
 const index=new HitIndex(rows,bounds);
 expect(index.candidates(.5,.5)).toEqual(['sibling','leaf','shallow']);
 expect(index.hit(.5,.5)).toBe('state'); // Normal selection keeps its existing priority.
 bounds.set('leaf',[.8,.8,1,1]);
 expect(new HitIndex(rows,bounds).candidates(.5,.5)).toEqual(['sibling','form','shallow']);
 expect(index.candidates(2,2)).toEqual([]);
});
// Synthetic overlapping paints: a page background, a Form paint and a nested Form paint.
function overlapPdf(){
 const stream=(dictionary,body)=>`<< ${dictionary} /Length ${Buffer.byteLength(body)} >>\nstream\n${body}endstream`;
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /F1 5 0 R >> >> /Contents 4 0 R >>',
  stream('', '1 0 0 rg 0 0 200 200 re f /F1 Do\n'),
  stream('/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /F2 6 0 R >> >>','0 1 0 rg 20 20 100 100 re f /F2 Do\n'),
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
test('Alt-click cycles leaf candidates and normal click restores default selection',async({page})=>{
 await page.goto('/');
 await page.locator('#welcome-file').setInputFiles({name:'overlap.pdf',mimeType:'application/pdf',buffer:overlapPdf()});
 await page.waitForFunction(()=>window.__probe?.verified,null,{timeout:60000});
 const spot=await page.evaluate(async()=>{
  const {HitIndex}=await import('/static/model-index.js');
  const {rows,bounds}=window.__probe,index=new HitIndex(rows,new Map(Object.entries(bounds)));
  for(let y=.1;y<.95;y+=.025)for(let x=.1;x<.95;x+=.025){
   const keys=index.candidates(x,y);
   if(keys.length>1)return {x,y,keys,normal:index.hit(x,y)};
  }
 });
 expect(spot).toBeTruthy();
 const box=await page.locator('#canvas').boundingBox();
 const x=box.x+box.width*spot.x,y=box.y+box.height*spot.y;
 await page.mouse.click(x,y);
 await expect(page.locator('.command.selected').first()).toHaveAttribute('data-key',spot.normal);
 let current=spot.normal;
 await page.keyboard.down('Alt');
 try{
  for(let n=0;n<=spot.keys.length;n++){
   current=spot.keys[(spot.keys.indexOf(current)+1)%spot.keys.length];
   await page.mouse.click(x,y);
   await expect(page.locator('.command.selected').first()).toHaveAttribute('data-key',current);
   await expect(page.locator('#status')).toContainText(`${spot.keys.indexOf(current)+1} / ${spot.keys.length}`);
  }
 }finally{await page.keyboard.up('Alt');}
 await page.mouse.click(x,y);
 await expect(page.locator('.command.selected').first()).toHaveAttribute('data-key',spot.normal);
 await expect(page.locator('.overlap-help')).toBeVisible();
 await expect(page.locator('.preview-toolbar .overlap-help')).toHaveCount(1);
 await page.mouse.click(x,y,{button:'right'});
 const popup=page.locator('#overlap-picker');
 await expect(popup).toBeVisible();
 await expect(popup.locator('.overlap-candidate')).toHaveCount(spot.keys.length);
 await expect(popup.locator('.overlap-candidate').first()).toContainText('#');
 await expect(popup.locator('.overlap-candidate').first().locator('.pdf-annotation-tag')).toHaveCount(2);
 await expect(popup.locator('.overlap-command .op').first()).toBeVisible();
 // All short candidates fit without a list scrollbar at the default size.
 expect(await page.locator('#overlap-picker-items').evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBe(true);
 const initial=await popup.boundingBox();
 const heading=await popup.locator('.overlap-picker-heading').boundingBox();
 await page.mouse.move(heading.x+25,heading.y+10);await page.mouse.down();
 await page.mouse.move(heading.x+85,heading.y+40);await page.mouse.up();
 const moved=await popup.boundingBox();
 expect(moved.x-initial.x).toBeCloseTo(60,0);expect(moved.y-initial.y).toBeCloseTo(30,0);
 const edge=await popup.locator('[data-edge="se"]').boundingBox();
 await page.mouse.move(edge.x+5,edge.y+5);await page.mouse.down();
 await page.mouse.move(edge.x+85,edge.y+55);await page.mouse.up();
 const resized=await popup.boundingBox();
 expect(resized.width-moved.width).toBeCloseTo(80,0);expect(resized.height-moved.height).toBeCloseTo(50,0);
 const west=await popup.locator('[data-edge="w"]').boundingBox();
 await page.mouse.move(west.x+3,west.y+20);await page.mouse.down();
 await page.mouse.move(west.x-27,west.y+20);await page.mouse.up();
 expect((await popup.boundingBox()).width-resized.width).toBeCloseTo(30,0);
 const target=popup.locator('.overlap-candidate').last();
 const targetKey=await target.getAttribute('data-key');
 await target.click();
 await expect(popup).not.toBeVisible();
 await expect(page.locator('.command.selected').first()).toHaveAttribute('data-key',targetKey);
 await page.mouse.click(x,y,{button:'right'});
 await expect(popup).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(popup).not.toBeVisible();
 await page.mouse.click(x,y,{button:'right'});
 await expect(popup).toBeVisible();
 await page.locator('#overlap-picker-close').click();
 await expect(popup).not.toBeVisible();
 await page.mouse.click(x,y,{button:'right'});
 await page.keyboard.press('Home');
 await expect(popup.locator('.overlap-candidate').first()).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.locator('.command.selected').first()).toHaveAttribute('data-key',spot.keys[0]);
 await page.mouse.click(x,y,{button:'right'});
 await expect(popup).toBeVisible();
 expect((await popup.boundingBox()).width).toBeCloseTo(initial.width,0);
 await page.locator('#overlap-picker-items').evaluate(list=>{
   for(let i=0;i<40;i++)list.append(list.firstElementChild.cloneNode(true));
 });
 await expect.poll(()=>page.locator('#overlap-picker-items').evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
 const limited=await popup.boundingBox(),viewport=page.viewportSize();
 expect(limited.y).toBeGreaterThanOrEqual(7);expect(limited.y+limited.height).toBeLessThanOrEqual(viewport.height-7);
 await page.setViewportSize({width:800,height:600});
 await expect.poll(async()=>{const r=await popup.boundingBox();return r.x+r.width<=793&&r.y+r.height<=593;}).toBe(true);
 await expect(popup.locator('.overlap-picker-heading')).toBeVisible();

});

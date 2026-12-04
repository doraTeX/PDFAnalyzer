// Area-average a packed PDF stencil without allocating a full-resolution RGBA image.
// Original PDF bytes and dimensions remain untouched; this is a display bitmap only.
export function maskPreview(data, width, height, inverseDecode, maxPixels, maxDimension=Infinity) {
  const scale=Math.min(1,Math.sqrt(maxPixels/(width*height)),maxDimension/width,maxDimension/height);
  const outWidth=Math.max(1,Math.floor(width*scale)),outHeight=Math.max(1,Math.floor(height*scale));
  const rgba=new Uint8ClampedArray(outWidth*outHeight*4),stride=Math.ceil(width/8);
  for(let y=0;y<outHeight;y++) {
    const top=Math.floor(y*height/outHeight),bottom=Math.floor((y+1)*height/outHeight);
    for(let x=0;x<outWidth;x++) {
      const left=Math.floor(x*width/outWidth),right=Math.floor((x+1)*width/outWidth);
      let opaque=0;
      for(let sy=top;sy<bottom;sy++)for(let sx=left;sx<right;sx++) {
        const bit=((data[sy*stride+(sx>>3)]||0)>>(7-(sx&7)))&1;
        opaque+=inverseDecode?bit:1-bit;
      }
      rgba[(y*outWidth+x)*4+3]=Math.round(255*opaque/((bottom-top)*(right-left)));
    }
  }
  return {data:rgba,width:outWidth,height:outHeight};
}

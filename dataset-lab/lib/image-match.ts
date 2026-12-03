function signature(ctx: CanvasRenderingContext2D) {
  const pixels=ctx.getImageData(0,0,40,64).data;
  const values=Array.from({length:40*64},(_,i)=>(pixels[4*i]*.299+pixels[4*i+1]*.587+pixels[4*i+2]*.114)*pixels[4*i+3]/255);
  const mean=values.reduce((a,b)=>a+b)/values.length;
  const norm=Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0));
  if(norm<1)throw new Error("Use a reference with visible detail.");
  return values.map(v=>(v-mean)/norm);
}
export async function nearestSlice(file:Blob) {
  if(file.size>12_000_000) throw new Error("Choose an image smaller than 12 MB.");
  const source=await createImageBitmap(file);
  const canvas=document.createElement("canvas");canvas.width=40;canvas.height=64;
  const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
  ctx.drawImage(source,0,0,40,64);source.close();
  const target=signature(ctx);const sprite=new Image();sprite.src="/volumes.png";await sprite.decode();
  let best=-Infinity, index=0;
  for(let i=0;i<121;i++){
    ctx.drawImage(sprite,(i%11)*40,Math.floor(i/11)*64,40,64,0,0,40,64);
    const other=signature(ctx);const score=other.reduce((s,v,j)=>s+v*target[j],0);
    if(score>best){best=score;index=i;}
  }
  return index;
}

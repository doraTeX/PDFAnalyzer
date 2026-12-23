// CLIのグローバル状態を持ち越さない。バイナリと入力だけをWorker内で再利用。
importScripts('/qpdf/qpdf-core.js');
const binary=fetch('/qpdf/qpdf-core.wasm').then(r=>{if(!r.ok)throw Error('qpdf unavailable');return r.arrayBuffer();});
let input,password='',queue=Promise.resolve();
function collector(limit=Infinity){const chunks=[];let block=new Uint8Array(65536),used=0,total=0,exceeded=false;return {
 get exceeded(){return exceeded;},
 get total(){return total;},
 write(b){if(b===null)return;if(++total>limit){exceeded=true;throw Error("heavyOperation");}block[used++]=b;if(used===block.length){chunks.push(block);block=new Uint8Array(65536);used=0;}},
 bytes(){const out=new Uint8Array(total);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}out.set(block.subarray(0,used),offset);return out;}
};}
self.onmessage=({data:m})=>{queue=queue.then(async()=>{let stdout,stderr;try{
 if(m.file)input=new Uint8Array(m.file);if(m.password!==undefined)password=m.password;
 stdout=collector(m.allowHeavy?Infinity:64*1024*1024);stderr=collector(m.allowHeavy?Infinity:1024*1024);
 const q=await createQpdfCore({thisProgram:'qpdf',wasmBinary:await binary,printErr:()=>{}});
 // Keep byte-oriented output and enforce the same limits during the CLI call.
 for(const [fd,name,output] of [[1,'qpdf-stdout',stdout],[2,'qpdf-stderr',stderr]]){
   q.FS.createDevice('/dev',name,null,byte=>output.write(byte));
   q.FS.close(q.FS.getStream(fd));
   if(q.FS.open('/dev/'+name,'w').fd!==fd)throw Error('qpdf output device unavailable');
 }
 if(input)q.FS.writeFile('/input.pdf',input);q.FS.writeFile('/password',new TextEncoder().encode(password));
 let status=0;try{status=q.callMain(m.args)||0;}catch(e){if(typeof e.status==='number')status=e.status;else throw e;}
 if(stdout.exceeded||stderr.exceeded)throw Error("heavyOperation");
 const output=stdout.bytes(),files={};
 const paths=m.collectStreams?q.FS.readdir('/').filter(p=>p.startsWith('stream-')).map(p=>'/'+p):(m.files||[]);
 for(const p of paths)files[p]=q.FS.readFile(p);
 self.postMessage({id:m.id,status,stdout:output,stderr:new TextDecoder().decode(stderr.bytes()).replace(/^this\.program:/gm,'qpdf:'),files},[output.buffer,...Object.values(files).map(v=>v.buffer)]);
}catch(e){self.postMessage({id:m.id,error:{code:stdout?.exceeded||stderr?.exceeded||String(e).includes('heavyOperation')?'heavyOperation':/上限|memory|allocation/i.test(String(e))?'browserResourceLimit':'invalidPdf',values:stdout?.exceeded?{kind:'qpdfOutput',amount:stdout.total,threshold:64*1024*1024,lowerBound:true}:stderr?.exceeded?{kind:'qpdfDiagnostics',amount:stderr.total,threshold:1024*1024,lowerBound:true}:{}}});}});};

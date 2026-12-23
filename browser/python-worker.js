import {loadPyodide} from '/pyodide/pyodide.mjs';
let py;const started=performance.now();
const ready=(async()=>{
  py=await loadPyodide({indexURL:'/pyodide/',stdout:()=>{},stderr:()=>{}});
  await py.loadPackage(['pillow','cryptography']);
  const sitePackages=py.runPython("import sysconfig; sysconfig.get_path('purelib')");
  for(const url of await (await fetch('/wheels.json')).json())py.unpackArchive(await (await fetch(url)).arrayBuffer(),'zip',{extractDir:sitePackages});
  py.unpackArchive(await (await fetch('/core.zip')).arrayBuffer(),'zip',{extractDir:'/home/pyodide'});
  py.globals.set('report_progress',(stage,completed=null,total=null)=>self.postMessage({progress:{state:'running',stage,completed,total}}));
  await py.runPythonAsync('from app.browser_bridge import dispatch');
  self.postMessage({ready:true,ms:performance.now()-started});
})();
let queue=Promise.resolve();
self.onmessage=({data:m})=>{queue=queue.then(async()=>{try{await ready;if(m.file)py.FS.writeFile('/home/pyodide/input.pdf',new Uint8Array(m.file));
  if(m.stream)py.FS.writeFile('/home/pyodide/stream.bin',m.stream);
  py.globals.set('request_json',JSON.stringify(m.request));
  const result=await py.runPythonAsync('dispatch(request_json, report_progress)');
  if(m.request.action==='pdf'){const bytes=py.FS.readFile('/home/pyodide/'+m.request.variant+'.pdf');self.postMessage({id:m.id,bytes},[bytes.buffer]);}
  else {const parsed=JSON.parse(result);self.postMessage(parsed?.__error?{id:m.id,error:parsed.__error}:{id:m.id,result:parsed});}
}catch(e){self.postMessage({id:m.id,error:{code:/memory|allocation/i.test(String(e))?"browserResourceLimit":"browserAnalysisFailed",values:{diagnostic:String(e).slice(0,2000)}}});}});};

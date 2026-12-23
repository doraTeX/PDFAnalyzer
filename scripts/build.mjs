// 静的配布物を生成。実行時の外部CDN取得は行わない。
import {cp,mkdir,readFile,writeFile,readdir,stat,rm} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
const python = process.env.PYTHON || 'python3';
const {version: appVersion} = JSON.parse(await readFile('package.json', 'utf8'));
if (typeof appVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(appVersion)) {
  throw Error('Invalid application version in package.json');
}
let tracked;
if (process.env.CORE_FILE_MANIFEST) {
  // Dockerでは.gitを送らず、リポジトリ管理された配布対象一覧を使用する。
  const paths=JSON.parse(await readFile(process.env.CORE_FILE_MANIFEST,'utf8'));
  if (!Array.isArray(paths) || !paths.length || paths.some(p=>typeof p!=='string'||!p.startsWith('app/')||p.split('/').some(x=>x==='..'||x==='.'||!x)||p.includes('\\')||p.startsWith('app/static/')||p.startsWith('app/samples/'))) throw Error('Invalid core file manifest');
  for (const p of paths) if (!(await stat(p)).isFile()) throw Error('Missing core file: '+p);
  tracked=new Set(paths);
} else {
  try{tracked=new Set(execFileSync('git',['ls-files'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split('\n'));}
  catch{throw Error('Building requires a Git checkout or CORE_FILE_MANIFEST.');}
}
await import('./assets.mjs');
const allowed=p=>!p.split(/[\\/]/).some(n=>n==='.DS_Store'||n==='Thumbs.db'||n==='__pycache__'||n.startsWith('._')||n.endsWith('.pyc'));
const copyOptions={recursive:true,filter:allowed};
await rm('dist',{recursive:true,force:true});await mkdir('dist',{recursive:true});
await cp('app/static','dist/static',copyOptions);
const indexTemplate = await readFile('app/static/index.html', 'utf8');
const versionPlaceholder = '__APP_VERSION__';
if (!indexTemplate.includes(versionPlaceholder)) throw Error('Missing version placeholder in index.html');
const index = indexTemplate.replace(versionPlaceholder, `v${appVersion}`);
await writeFile('dist/static/index.html', index);
await writeFile('dist/index.html', index.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest"></head>'));
await cp('browser','dist/browser',copyOptions);
await mkdir('dist/pyodide',{recursive:true});
for(const name of ['pyodide.mjs','pyodide.asm.mjs','pyodide.asm.wasm','python_stdlib.zip'])await cp('node_modules/pyodide/'+name,'dist/pyodide/'+name);
const assets=JSON.parse(await readFile('assets.lock.json','utf8'));
for(const {path} of assets){
  const target='dist/'+path;
  await mkdir(target.slice(0,target.lastIndexOf('/')),{recursive:true});
  await cp('vendor/'+path,target);
}
const pythonPackages=JSON.parse(await readFile('node_modules/pyodide/pyodide-lock.json','utf8'));
const pycparser=assets.find(({path})=>path.startsWith('pyodide/pycparser-'));
const pycparserWheel=pycparser.path.split('/').at(-1);
Object.assign(pythonPackages.packages.pycparser,{file_name:pycparserWheel,version:pycparserWheel.split('-')[1],sha256:pycparser.sha256});
await writeFile('dist/pyodide/pyodide-lock.json',JSON.stringify(pythonPackages));
await mkdir('dist/qpdf',{recursive:true});
for(const name of ['qpdf-core.js','qpdf-core.wasm'])await cp('node_modules/@wasm-zoo/qpdf/'+name,'dist/qpdf/'+name);
await mkdir('dist/vendor/pdfjs/build',{recursive:true});
for(const name of ['pdf.mjs','pdf.worker.mjs'])await cp('node_modules/pdfjs-dist/build/'+name,'dist/vendor/pdfjs/build/'+name);
execFileSync(python,['scripts/patch_pdfjs.py','dist/vendor/pdfjs/build/pdf.worker.mjs']);
await cp('app/samples','dist/samples',copyOptions);
const files=[];
async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=dir+'/'+entry.name;if(entry.isDirectory()){if(entry.name!=='__pycache__')await walk(p);}else if(allowed(p))files.push(p);}}
await walk('app');
// ソースと文字対応表を一括取得し、文書由来の資産URLを生じさせない。
const core=files.filter(p=>tracked.has(p)&&!p.startsWith('app/static/')&&!p.startsWith('app/samples/'));
execFileSync(python,['-c','import sys,zipfile; z=zipfile.ZipFile("dist/core.zip","w",zipfile.ZIP_DEFLATED); [z.writestr(zipfile.ZipInfo(p,(2026,1,1,0,0,0)),open(p,"rb").read(),compress_type=zipfile.ZIP_DEFLATED) for p in sorted(sys.argv[1:])]',...core]);
const wheels=assets.filter(x=>x.path.startsWith('python-wheels/')).map(x=>'/'+x.path);
await writeFile('dist/wheels.json',JSON.stringify(wheels));
await writeFile('dist/manifest.webmanifest',JSON.stringify({name:'PDF Analyzer',short_name:'PDF Analyzer',start_url:'/',display:'standalone',background_color:'#ffffff',theme_color:'#2457d6',icons:[{src:'/static/favicon.svg',type:'image/svg+xml',sizes:'any',purpose:'any'}]}));
const pdfData={};for(const [kind,dir] of [['cMapUrl','cmaps'],['standardFontDataUrl','standard_fonts'],['wasmUrl','wasm']])for(const name of await readdir('node_modules/pdfjs-dist/'+dir)){if(name.includes('LICENSE'))continue;pdfData[kind+'/'+name]=(await readFile('node_modules/pdfjs-dist/'+dir+'/'+name)).toString('base64');}
await writeFile('dist/pdf-data.json',JSON.stringify(pdfData));
const iccData={wasm:(await readFile('node_modules/pdfjs-dist/wasm/qcms_bg.wasm')).toString('base64'),profile:(await readFile('node_modules/pdfjs-dist/iccs/CGATS001Compat-v2-micro.icc')).toString('base64')};
await writeFile('dist/icc-data.json',JSON.stringify(iccData));
await writeFile('dist/.assetsignore','.DS_Store\n**/.DS_Store\n**/._*\n**/Thumbs.db\n');

execFileSync(python,['scripts/licenses.py']);
const all=[];async function scan(dir){for(const e of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))){const p=dir+'/'+e.name;if(e.name==='.assetsignore')continue;if(!allowed(p))throw Error('Forbidden build asset: '+p);if(e.isDirectory())await scan(p);else{const b=await readFile(p);all.push({url:p.slice(4),size:b.length,sha256:createHash('sha256').update(b).digest('hex')});}}}await scan('dist');
const swTemplate=await readFile('browser/sw-template.js','utf8');
const version=createHash('sha256').update(swTemplate).update(JSON.stringify(all)).digest('hex').slice(0,20);
await writeFile('dist/assets.json',JSON.stringify({version,files:all}));
console.log('Build:',version,'files:',all.length,'bytes:',all.reduce((a,b)=>a+b.size,0));
const sw=swTemplate.replace('__MANIFEST__',JSON.stringify({version,files:all}));await writeFile('dist/sw.js',sw);
const headers=`/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Referrer-Policy: no-referrer
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'
/sw.js
  Cache-Control: no-cache
`;
await writeFile('dist/_headers',headers);
for(const f of all)if(f.size>25*1024*1024)throw Error('Static Assetsの上限超過: '+f.url);

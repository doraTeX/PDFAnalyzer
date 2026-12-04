// Serialize modal prompts, including requests from different document workers.
let queue = Promise.resolve();
export function resourceSummary(v = {}, ja = true) {
 const mib = n => `${(n / 1048576).toFixed(1)} MiB`;
 const labels = ja ? {operations:'読み取った命令数',occurrences:'たどった命令数',decoded:'展開済みデータ（累計）',decodeLimit:'展開データの下限',image:'単一画像のRGBA換算',pageImages:'ページ内画像のRGBA換算',input:'PDFファイル',qpdfOutput:'構造解析の出力（下限）',qpdfDiagnostics:'診断出力（下限）'} : {operations:'Commands read',occurrences:'Commands traversed',decoded:'Decoded data (cumulative)',decodeLimit:'Decoded data lower bound',image:'Single image in RGBA',pageImages:'Page images in RGBA',input:'PDF file',qpdfOutput:'Structure output (lower bound)',qpdfDiagnostics:'Diagnostic output (lower bound)'};
 const lines = [];
 const commands = ['operations','occurrences'].includes(v.kind);
 if(labels[v.kind] && Number.isFinite(v.amount)) {
  lines.push(`${labels[v.kind]}: ${commands ? v.amount.toLocaleString() : mib(v.amount)}`);
  if(commands) {
   if(Number.isFinite(v.estimatedCommands) && v.estimatedCommands >= v.amount) {
    const estimateGiB=1 + v.estimatedCommands * 8192 / 1073741824;
    lines.push(ja ? `推定命令数: 約${Math.round(v.estimatedCommands).toLocaleString()}（読取済み＋現在のストリーム全体）` : `Estimated commands: ~${Math.round(v.estimatedCommands).toLocaleString()} (read streams + current full stream)`);
    lines.push(ja ? `メモリ目安: 約${estimateGiB.toFixed(1)} GiB（バイト進捗からの推定。未読ストリーム・Formの反復分は含みません）` : `Estimated memory: ~${estimateGiB.toFixed(1)} GiB (extrapolated from byte progress; unread streams and repeated Forms excluded)`);
    if(estimateGiB>=8)lines.push(ja?'非常に大きな処理量です。続行するとタブが終了する危険があります。':'This is a very large workload. Continuing risks terminating the tab.');
   } else lines.push(ja?'総命令数・必要メモリは未確定です。':'Total commands and required memory are not yet known.');
  }
 }
 const ratioBytes=v.consumedCompressed || (v.kind==='decodeLimit'?0:v.compressed);
 if(ratioBytes > 0 && v.amount > 0) lines.push(`${ja?(v.consumedCompressed?'消費済み圧縮データの展開比':'圧縮データに対する展開比'):(v.consumedCompressed?'Expansion ratio of consumed input':'Expansion ratio')}: ${(v.amount/ratioBytes).toFixed(1)}×`);
 const hasDecodedEstimate=Number.isFinite(v.estimatedDecoded) && v.estimatedDecoded > 0;
 if(!hasDecodedEstimate && (v.kind==='decodeLimit' || (ratioBytes > 0 && v.amount / ratioBytes >= 100))) lines.push(ja?'展開処理が大きくなっています。最終的な展開量は未確定です。':'Decoding is producing a large amount of data. The final decoded size is not yet known.');
 if(hasDecodedEstimate) {
  lines.push(ja?'推定は観測区間からの外挿で、確定値ではありません。':'The estimate is extrapolated from the observed interval, not a final measured value.');
  const decodedGiB=v.estimatedDecoded/1073741824;
  lines.push(ja ? `推定展開量（現在のストリーム）: 約${mib(v.estimatedDecoded)} / ${decodedGiB.toFixed(2)} GiB（観測区間の展開比から推定）` : `Estimated decoded size (current stream): ~${mib(v.estimatedDecoded)} / ${decodedGiB.toFixed(2)} GiB (extrapolated from the observed ratio)`);
  lines.push(ja ? `メモリ目安（現在のストリーム分）: 約${(1+decodedGiB*7).toFixed(1)} GiB（内容や処理により変動）` : `Estimated memory (current stream): ~${(1+decodedGiB*7).toFixed(1)} GiB (depends on content and processing)`);
  if(v.estimatedDecoded>=512*1048576)lines.push(ja?'非常に大きな展開量です。続行するとタブが終了する危険があります。':'This is a very large decoded size. Continuing risks terminating the tab.');
 }
 if(Number.isInteger(v.unreadStreams) && v.unreadStreams>0)lines.push(ja?`推定に含まれない未解析のページ・Formストリーム候補: ${v.unreadStreams.toLocaleString()}本（未使用を含む場合があります）`:`Unparsed page/Form stream candidates excluded from the estimate: ${v.unreadStreams.toLocaleString()} (may include unused streams)`);
 if(Number.isInteger(v.unreadStreams) && v.unreadStreams>0 && (hasDecodedEstimate || commands))lines.push(ja?'残りの候補を含む文書全体では、メモリ使用量がさらに増える場合があります。':'Memory use for the whole document, including the remaining candidates, may be higher.');
 if(!lines.length) lines.push(ja?'解析器が展開処理の確認目安に達しました。最終的な展開量は未確定です。':'The parser reached a processing warning threshold. The final decoded size is not yet known.');
 if(v.page) lines.push(`${ja?'ページ':'Page'}: ${v.page}`);
 return lines;
}
export function askResourceConsent(values, signal) {
 const show = () => new Promise(resolve => {
  if(signal.aborted) { resolve(false); return; }
  const ja = document.documentElement.lang.startsWith('ja');
  const dialog = document.createElement('dialog'); dialog.id='resource-consent'; dialog.className='security-dialog';
  dialog.setAttribute('aria-labelledby','resource-consent-title');
  const title=document.createElement('h2');title.id='resource-consent-title';title.textContent=ja?'負荷の大きい処理を続行しますか？':'Continue memory-intensive processing?';dialog.append(title);
  for(const line of resourceSummary(values,ja)){const p=document.createElement('p');p.textContent=line;dialog.append(p);}
  const warning=document.createElement('p');warning.textContent=ja?'大量のメモリを使用する可能性があります。続行すると、このタブで開いている他のPDFも失われる場合があります。続行後は容量制限を設けません。':'This may use a large amount of memory. Continuing may crash this tab and lose other open PDFs. Continuing removes capacity limits.';dialog.append(warning);
  const buttons=document.createElement('div');buttons.style.cssText='display:flex;justify-content:flex-end;gap:12px';
  const cancel=document.createElement('button'), proceed=document.createElement('button');cancel.textContent=ja?'中止':'Cancel';proceed.textContent=ja?'続行':'Continue';cancel.dataset.action='cancel';proceed.dataset.action='continue';cancel.autofocus=true;buttons.append(cancel,proceed);dialog.append(buttons);
  let finished=false;const finish=accepted=>{if(finished)return;finished=true;signal.removeEventListener('abort',abort);dialog.close();dialog.remove();resolve(accepted);};const abort=()=>finish(false);
  cancel.onclick=()=>finish(false);proceed.onclick=()=>finish(true);dialog.oncancel=e=>{e.preventDefault();finish(false);};dialog.onclose=()=>finish(false);signal.addEventListener('abort',abort,{once:true});document.body.append(dialog);dialog.showModal();cancel.focus({preventScroll:true});
 });
 const result=queue.then(show);queue=result.catch(()=>false);return result;
}

import {t} from "./i18n.js";

// Keep controls outside the pre so copying always preserves only its current text.
export function codeBlock(pre) {
  const block=document.createElement("div");block.className="code-block";
  const button=document.createElement("button");button.type="button";button.className="code-copy";
  button.dataset.i18nAria="copyCode";button.setAttribute("aria-label",t("copyCode"));button.title=t("copyCode");
  button.innerHTML='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4"/></svg>';
  const status=document.createElement("span");status.className="code-copy-status";status.setAttribute("role","status");
  let timer, fade;
  button.addEventListener("mouseenter",()=>{button.title=t("copyCode");});
  button.addEventListener("click",async event=>{
    event.stopPropagation();
    clearTimeout(timer);
    fade?.cancel();
    let duration=2500;
    try {
      await navigator.clipboard.writeText(pre.textContent);
      status.textContent=t("codeCopied");
      duration=1500;
      fade=status.animate([{opacity:1},{opacity:0}],{duration,easing:"linear",fill:"forwards"});
    } catch {
      status.textContent=t("codeCopyFailed");
    }
    timer=setTimeout(()=>{status.textContent="";},duration);
  });
  block.append(pre,button,status);return block;
}

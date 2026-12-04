const choices = ["system", "light", "dark"];
const preference = matchMedia("(prefers-color-scheme: dark)");
let theme = "system";
try {
  const saved = localStorage.getItem("pdfstructure.theme");
  if (choices.includes(saved)) theme = saved;
} catch {}
function applyTheme() {
  document.documentElement.dataset.theme = theme === "system"
    ? (preference.matches ? "dark" : "light") : theme;
  for (const button of document.querySelectorAll("[data-theme-choice]"))
    button.setAttribute("aria-checked", String(button.dataset.themeChoice === theme));
}
for (const button of document.querySelectorAll("[data-theme-choice]")) {
  button.onclick = () => {
    theme = button.dataset.themeChoice;
    try { localStorage.setItem("pdfstructure.theme", theme); } catch {}
    applyTheme();
    closeMenu(true);
  };
}
preference.addEventListener("change", applyTheme);
applyTheme();

const toggle=document.getElementById("theme-toggle");
const menu=document.getElementById("theme-menu");
const items=[...menu.querySelectorAll("[data-theme-choice]")];
function closeMenu(focus=false) {
  menu.hidden=true;toggle.setAttribute("aria-expanded","false");
  if(focus) toggle.focus();
}
function openMenu() {
  menu.hidden=false;toggle.setAttribute("aria-expanded","true");
  items.find(item=>item.dataset.themeChoice===theme).focus();
}
toggle.onclick=()=>menu.hidden?openMenu():closeMenu();
toggle.onkeydown=event=>{
  if(event.key==="ArrowDown" || event.key==="ArrowUp") {event.preventDefault();openMenu();}
};
menu.onkeydown=event=>{
  const index=items.indexOf(document.activeElement);
  if(event.key==="Escape") {event.preventDefault();closeMenu(true);}
  else if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)) {
    event.preventDefault();
    const next=event.key==="Home"?0:event.key==="End"?items.length-1:
      (index+(event.key==="ArrowDown"?1:-1)+items.length)%items.length;
    items[next].focus();
  } else if(event.key==="Tab") closeMenu(true);
};
document.addEventListener("click",event=>{
  if(!document.getElementById("theme-controls").contains(event.target)) closeMenu();
});

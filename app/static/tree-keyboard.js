// Shared keyboard navigation for dictionaries, resources and content operations.
export function installTreeKeyboard(tree) {
  const selector = ".object-label, .command";
  function isVisible(item) {
    // Closed <details> descendants can still report layout rectangles in Chromium.
    for (let parent=item.closest("details"); parent; parent=parent.parentElement.closest("details"))
      if (!parent.open && parent.querySelector(":scope > summary") !== item) return false;
    return item.getClientRects().length > 0;
  }
  const visible = () => [...tree.querySelectorAll(selector)].filter(isVisible);
  function branch(item) {
    return item.tagName === "SUMMARY" ? item.parentElement : null;
  }
  function parentItem(item) {
    const parent = item.parentElement.closest("details");
    const ancestor = parent === branch(item) ? parent.parentElement.closest("details") : parent;
    return ancestor?.querySelector(":scope > summary");
  }
  let refreshFrame=null;
  const refresh=()=>{
    refreshFrame=null;
    const all=[...tree.querySelectorAll(selector)],shown=all.filter(isVisible);
    const active=shown.find(el=>el===document.activeElement) || shown.find(el=>el.classList.contains("selected")) || shown[0];
    for(const item of all){
      item.tabIndex=item===active?0:-1;
      item.setAttribute("role","treeitem");
      item.setAttribute("aria-selected",String(item.classList.contains("selected")));
      const group=branch(item);
      if(group)item.setAttribute("aria-expanded",String(group.open));
      if(!item.closest(".virtual-command-space")){
        let level=1,parent=item.parentElement;
        while(parent && parent!==tree){if(parent.classList.contains("object-children") || parent.classList.contains("command-children"))level++;parent=parent.parentElement;}
        if(!item.hasAttribute("aria-level") || item.classList.contains("object-label"))item.setAttribute("aria-level",level);
      }
    }
    for(const group of tree.querySelectorAll(".object-children,.command-children"))group.setAttribute("role","group");
  };
  const schedule=()=>{if(refreshFrame===null)refreshFrame=requestAnimationFrame(refresh);};
  const observer=new MutationObserver(schedule);
  observer.observe(tree,{childList:true,subtree:true,attributes:true,attributeFilter:["open","class"]});
  tree.addEventListener("focusin",schedule);schedule();
  let moving = false;
  tree.addEventListener("keydown", async event => {
    const item = event.target.closest(selector);
    // Inputs, selectors and stream controls keep their native keyboard behavior.
    if (!item || !tree.contains(item) || event.target !== item ||
        !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    if (moving) return;
    let target = item;
    const group = branch(item);
    const items = visible(), index = items.indexOf(item);
    if (event.key === "ArrowDown") target = items[index + 1] || item;
    if (event.key === "ArrowUp") target = items[index - 1] || item;
    if (event.key === "ArrowRight" && group) {
      if (event.altKey || !group.open) group.setBranchOpen(true,event.altKey);
      else target = [...group.querySelectorAll(selector)]
        .find(child => child !== item && isVisible(child)) || item;
    }
    if (event.key === "ArrowLeft") {
      if (group && (event.altKey || group.open)) group.setBranchOpen(false,event.altKey);
      else target = parentItem(item) || item;
    }
    moving = true;
    try {
      const key = target.dataset.key, nodeId = target.parentElement.dataset.node;
      target.focus({ preventScroll: true });
      await target.selectFromKeyboard?.();
      // Selecting a page/usage may rebuild the tree while rendering its preview.
      if (!target.isConnected) target = [...tree.querySelectorAll(selector)].find(el =>
        key ? el.dataset.key === key : nodeId && el.parentElement.dataset.node === nodeId);
      if (target) {
        tree.querySelectorAll(".selected").forEach(el => el.classList.remove("selected"));
        target.classList.add("selected");
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    } finally {
      moving = false;
    }
  });
}

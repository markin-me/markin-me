import "/static/vendor/wa/components/option/option.js";
import "/static/vendor/wa/components/select/select.js";

const style = document.createElement("link");
style.rel = "stylesheet";
style.href = "/static/css/shared-select.css"+new URL(import.meta.url).search;
document.head.append(style);

// Preserve the field's value, validation and existing change handlers.
export function enhanceSelect(field) {
  if (field.syncControl) return field.syncControl();
  const control = document.createElement("wa-select");
  control.className = "shared-choice wa-theme-default";
  control.size = "small";
  control.label = field.getAttribute("aria-label") || field.name;
  control.multiple = field.multiple;
  const entries = new Map();
  for (const option of field.options) {
    const item = document.createElement("wa-option");
    item.value = String(option.index);
    entries.set(option, item);
    control.append(item);
  }
  field.syncControl = () => {
    for (const [option,item] of entries) {
      if (item.textContent !== option.text) item.textContent = option.text;
      if (option.hidden) item.remove();
      else if (!item.parentNode) control.append(item);
      item.disabled = option.disabled;
    }
    control.disabled = field.disabled;
    control.value = field.multiple ? Array.from(field.selectedOptions, o=>String(o.index)) : String(field.selectedIndex);
    return control;
  };
  field.syncControl();
  control.addEventListener("change", event => {
    event.stopPropagation();
    if (field.multiple) {
      for (const option of field.options) option.selected = control.value.includes(String(option.index));
    } else field.selectedIndex = Number(control.value);
    field.dispatchEvent(new Event("change",{bubbles:true}));
  });
  control.addEventListener("keydown",event=>{
    if (event.key==="Escape" && control.open) {
      event.stopPropagation();
      event.preventDefault();
      control.hide();
      control.focus({preventScroll:true});
    }
  });
  field.addEventListener("change", field.syncControl);
  if (field.hasAttribute("data-search")) import("/static/vendor/wa/components/popover/popover.js");
  if (field.hasAttribute("data-search") || field.options.length > 5 || field.multiple || field.hasAttribute("data-responsive")) {
    control.addEventListener("wa-show", event=>{
      if (event.target!==control || (!field.hasAttribute("data-search") && !matchMedia("(max-width:768px)").matches)) return;
      event.preventDefault();
      openOptions(control,field);
    });
  }
  field.after(control);
  field.hidden = true;
  return control;
}

function openOptions(control,field) {
  const choices = document.createElement("div");
  choices.className = "shared-options";
  const selected = new Set(field.selectedOptions);
  let close;
  let commitOnClose = false;
  const commit = () => {
    for (const option of field.options) option.selected = selected.has(option);
    field.dispatchEvent(new Event("change",{bubbles:true}));
  };
  for (const option of field.options) {
    if (option.hidden) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.text;
    button.disabled = option.disabled;
    button.setAttribute("aria-pressed",String(option.selected));
    button.onclick = () => {
      if (!field.multiple) {
        selected.clear();
        selected.add(option);
        commitOnClose = true;
        close();
      } else {
        if (selected.has(option)) selected.delete(option);
        else selected.add(option);
        button.setAttribute("aria-pressed",String(selected.has(option)));
      }
    };
    choices.append(button);
  }
  const cleanup = new AbortController();
  const finish = () => {
    cleanup.abort();
    if (control.isConnected) {
      control.focus({preventScroll:true});
      if (commitOnClose) commit();
    }
  };
  const buttons = Array.from(choices.children);
  let search;
  if (field.hasAttribute("data-search")) {
    search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Поиск";
    search.setAttribute("aria-label",control.label);
    const empty = document.createElement("small");
    empty.textContent = "Ничего не найдено";
    empty.hidden = true;
    choices.prepend(search);
    choices.append(empty);
    search.oninput = ()=>{
      const text = search.value.trim().toLowerCase();
      for (const button of buttons) button.hidden = !button.textContent.toLowerCase().includes(text);
      empty.hidden = buttons.some(button=>!button.hidden);
    };
    choices.onkeydown = event=>{
      const visible = buttons.filter(button=>!button.hidden && !button.disabled);
      const index = visible.indexOf(event.target);
      if (event.key==="ArrowDown" || event.key==="ArrowUp") {
        event.preventDefault();
        (event.key==="ArrowDown" ? visible[index+1] : visible[index-1] || search)?.focus();
      } else if (event.key==="Enter" && event.target===search) {
        event.preventDefault();
        visible[0]?.click();
      }
    };
  }
  let handle;
  if (search && !matchMedia("(max-width:768px)").matches) {
    const popover = document.createElement("wa-popover");
    popover.className="wa-theme-default shared-search";
    popover.anchor = control;
    popover.append(choices);
    close = ()=>popover.open=false;
    popover.addEventListener("wa-after-hide",()=>{popover.remove();finish();},{once:true});
    popover.addEventListener("wa-after-show",()=>search.focus(),{once:true});
    control.after(popover);
    popover.open = true;
    return;
  }
  if (typeof window.createCheckoutSelectionSheet === "function") {
    let opened = false;
    const sheet = window.createCheckoutSelectionSheet({
      container:document.body,bottomSheet:true,destroyOnClose:true,
      historyState:{shopCheckoutSelection:true},hostClass:"shop-cart-delivery-conditions-host",
      onOpenState(active) {
        const closed = opened && !active;
        opened = active;
        if (closed) finish();
      }
    });
    close = () => sheet.close();
    sheet.open({title:control.label,showApply:field.multiple,onApply:()=>{commitOnClose=true;},
      bodyBuilder:body=>body.append(choices)});
    handle = choices.closest(".shop-checkout-benefits-overlay-panel").querySelector(".shop-checkout-benefits-overlay-header");
    window.addEventListener("keydown",event=>{
      if (event.key==="Escape") {event.stopImmediatePropagation();close();}
    },{capture:true,signal:cleanup.signal});
  } else {
    // Standalone pages run without shop checkout scripts.
    void import("/static/vendor/wa/components/drawer/drawer.js");
    const drawer = document.createElement("wa-drawer");
    drawer.label = control.label;
    drawer.placement = "bottom";
    drawer.append(choices);
    close = () => drawer.open = false;
    if (field.multiple) {
      const apply = document.createElement("button");
      apply.slot = "footer";
      apply.textContent = "Выбрать";
      apply.onclick = ()=>{commit();close();};
      drawer.append(apply);
    }
    drawer.addEventListener("wa-after-hide",()=>{drawer.remove();finish();},{once:true});
    control.after(drawer);
    drawer.addEventListener("wa-after-show",()=>search?.focus(),{once:true});
    drawer.open = true;
    handle = drawer;
  }
  let start;
  handle.addEventListener("touchstart",e=>{start=e.touches[0].clientY;},{passive:true});
  handle.addEventListener("touchend",e=>{
    if (e.changedTouches[0].clientY-start>70 && !choices.scrollTop) close();
  });
  requestAnimationFrame(()=>{
    const target = search || choices.querySelector('button[aria-pressed="true"]:enabled') || buttons.find(button=>!button.disabled);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"nearest"});
  });
}

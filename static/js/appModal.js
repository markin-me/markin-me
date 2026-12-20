(function () {
  const $ = (sel, root = document) => root.querySelector(sel);

  const backdrop = $("#appModalBackdrop");
  const modal = $("#appModal");
  const titleEl = $("#appModalTitle");
  const headerNotice = $("#appModalHeaderNotice");
  const bodyEl = $("#appModalBody");
  const btnClose = $("#appModalCloseBtn");
  const btnCancel = $("#appModalCancelBtn");
  const btnSecondarySave = $("#appModalSecondarySaveBtn");
  const btnSave = $("#appModalSaveBtn");
  const footerNotice = $("#appModalFooterNotice");

  if (!backdrop || !modal || !titleEl || !headerNotice || !bodyEl || !btnClose || !btnCancel || !btnSecondarySave || !btnSave || !footerNotice) {
    return;
  }

  let currentOnSave = null;
  let currentOnSecondarySave = null;
  let currentOnClose = null;
  let resumablePage = null;
  let parentPage = null;
  let currentPresentationClass = null;
  let closeSeq = 0;
  let dismissConfirmation = null;

  const openingAnimations = new WeakMap();
  const closingAnimations = new WeakMap();
  let pendingClose = null;
  let dismissHighlight = null;
  let releaseAuthViewport = null;

  function fitMobileAuthViewport() {
    releaseAuthViewport?.();
    releaseAuthViewport = null;
    if (!bodyEl.querySelector(':scope > .shop-auth--browser.shop-auth--client-layout')
        || !window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
    const viewport = window.visualViewport;
    const scrollX = window.scrollX, scrollY = window.scrollY;
    const page = document.documentElement;
    page.style.setProperty('--auth-page-scroll-top', `${-scrollY}px`);
    page.style.setProperty('--auth-page-scroll-left', `${-scrollX}px`);
    page.classList.add('app-modal-auth-scroll-locked');
    const preventScroll = event => { if (event.cancelable) event.preventDefault(); };
    document.addEventListener('touchmove', preventScroll, { passive: false });
    document.addEventListener('wheel', preventScroll, { passive: false });
    let frame = 0, previous = '';
    const properties = ['--auth-viewport-side', '--auth-viewport-scale', '--auth-viewport-top', '--auth-viewport-left'];
    const update = () => {
      frame = 0;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      if (width <= 0 || height <= 0) return;
      const installedShop = page.classList.contains('shop-ios-standalone') && document.body.matches('.page-shop:not(.page-kso)');
      const safe = installedShop ? getComputedStyle(page) : null;
      const safeTop = safe ? parseFloat(safe.getPropertyValue('--shop-pwa-safe-top')) || 0 : 0;
      const safeBottom = safe ? parseFloat(safe.getPropertyValue('--shop-pwa-safe-bottom')) || 0 : 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const visibleTop = installedShop ? Math.max(viewportTop, safeTop) : viewportTop;
      const fullHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      const visibleBottom = installedShop ? Math.min(viewportTop + height, fullHeight - safeBottom) : viewportTop + height;
      const availableHeight = Math.max(1, visibleBottom - visibleTop);
      const side = Math.min(400, Math.max(1, document.documentElement.clientWidth - 24));
      const scale = Math.min(1, Math.max(1, width - 24) / side, Math.max(1, availableHeight - 24) / side);
      const values = [`${side}px`, String(scale), `${visibleTop + availableHeight / 2}px`, `${(viewport?.offsetLeft ?? 0) + width / 2}px`];
      const signature = values.join('|');
      if (signature === previous) return;
      previous = signature;
      properties.forEach((property, index) => modal.style.setProperty(property, values[index]));
      modal.classList.add('app-modal-auth-viewport');
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
    viewport?.addEventListener('resize', queue);
    viewport?.addEventListener('scroll', queue);
    window.addEventListener('resize', queue);
    update();
    releaseAuthViewport = () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', queue);
      viewport?.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      document.removeEventListener('touchmove', preventScroll);
      document.removeEventListener('wheel', preventScroll);
      modal.classList.remove('app-modal-auth-viewport');
      properties.forEach(property => modal.style.removeProperty(property));
      page.classList.remove('app-modal-auth-scroll-locked');
      page.style.removeProperty('--auth-page-scroll-top');
      page.style.removeProperty('--auth-page-scroll-left');
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
    };
  }

  function canAnimate(target) {
    return target && document.body.matches(".page-shop:not(.page-kso),[data-admin-active-page]")
      && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      && !target.classList.contains("shop-profile-instant-return");
  }

  function getMotionOptions() {
    const styles = getComputedStyle(document.documentElement);
    const value = styles.getPropertyValue("--dur-med").trim() || "340ms";
    return {
      duration: parseFloat(value) * (value.endsWith("ms") ? 1 : 1000),
      easing: styles.getPropertyValue("--ease-smooth").trim() || "cubic-bezier(.2,.8,.2,1)",
    };
  }

  function cancelCloseAnimation(target) {
    closingAnimations.get(target)?.cancel();
  }

  function animateClose(target, { backdrop: overlayBackdrop = null, scale: zoomPanel = true, onFinish, onCancel } = {}) {
    if (!canAnimate(target) || !target.isConnected || !target.getClientRects().length) return false;
    if (closingAnimations.has(target)) return true;
    const elements = overlayBackdrop ? [overlayBackdrop, target] : [target];
    const frames = elements.map(element => {
      const style = getComputedStyle(element);
      return { opacity: style.opacity, scale: style.scale === "none" ? "1" : style.scale };
    });
    elements.forEach(cancelOpenAnimation);
    const wasInert = target.inert;
    target.inert = true;
    elements.forEach(element => element.classList.add("shop-modal-closing"));
    const motionOptions = { ...getMotionOptions(), fill: "forwards" };
    const animations = elements.map((element, index) => element.animate(
      element === target && zoomPanel ? [frames[index], { opacity: 0, scale: "1.15" }]
        : [{ opacity: frames[index].opacity }, { opacity: 0 }],
      motionOptions
    ));
    const finish = completed => {
      if (closingAnimations.get(target) !== record) return;
      closingAnimations.delete(target);
      animations.forEach(animation => animation.cancel());
      elements.forEach(element => element.classList.remove("shop-modal-closing"));
      target.inert = wasInert;
      if (completed) onFinish?.();
      else onCancel?.();
    };
    const record = { cancel: () => finish(false) };
    closingAnimations.set(target, record);
    animations[animations.length - 1].onfinish = () => finish(true);
    return true;
  }

  function cancelOpenAnimation(target) {
    const animation = openingAnimations.get(target);
    if (!animation) return;
    openingAnimations.delete(target);
    animation.cancel();
    target.classList.remove("shop-modal-opening");
  }

  function animateOpen(target, { backdrop: overlayBackdrop = null, scale: zoomPanel = true } = {}) {
    cancelCloseAnimation(target);
    if (!canAnimate(target)) return;
    // Keep positioning transforms independent from the shared scale animation.
    const { duration, easing } = getMotionOptions();
    const start = (element, zoom) => {
      cancelOpenAnimation(element);
      element.classList.add("shop-modal-opening");
      const animation = element.animate(
        zoom ? [{ opacity: 0, scale: "1.15" }, { opacity: 1, scale: "1" }]
          : [{ opacity: 0 }, { opacity: 1 }],
        { duration, easing }
      );
      openingAnimations.set(element, animation);
      const cleanup = () => {
        if (openingAnimations.get(element) !== animation) return;
        openingAnimations.delete(element);
        element.classList.remove("shop-modal-opening");
      };
      animation.onfinish = cleanup;
      animation.oncancel = cleanup;
    };
    if (overlayBackdrop) start(overlayBackdrop, false);
    start(target, zoomPanel);
  }

  function highlightElement(target, { lastElement = target, duration = 4200, radius = 30, padding = 12, onDismiss, guide } = {}) {
    dismissHighlight?.({ immediate: true });
    if (!target?.isConnected || !target.getClientRects().length) return null;
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop shop-modal-spotlight is-active";
    overlay.setAttribute("aria-hidden", "true");
    const layers = [modal, backdrop, target.closest("#shopCartPage, #shopCartPanel"), document.querySelector(".shop-mobile-bottom-container")];
    if (guide || target.closest(".plan-checkout")) layers.push(target.closest(".shop-details-page, #shopBonusProgramPage"));
    if (guide?.interactive) overlay.style.pointerEvents="none";
    overlay.style.zIndex = String(Math.max(...layers.filter(Boolean).map(element => Number(getComputedStyle(element).zIndex) || 0)) + 1);
    let removed = false;
    let closing = false;
    let frame = 0;
    let timer = 0;
    let reveal;
    const pulse = guide?.pulseTarget ? document.createElement("span") : null;
    if (pulse) {
      pulse.className = "plan-guide-pulse";
      pulse.setAttribute("aria-hidden","true");
      pulse.style.borderRadius = getComputedStyle(guide.pulseTarget).borderRadius;
      guide.element.append(pulse);
    }
    // ResizeObserver does not report translations of a target or its ancestors.
    const motion = new Set();
    const trackMotion = () => {
      for (const node of new Set([target,lastElement])) {
        for (let parent=node; parent; parent=parent.parentElement) {
          for (const animation of parent.getAnimations()) {
            if (animation.playState==="running" && Number.isFinite(animation.effect?.getComputedTiming().endTime))
              motion.add(animation);
          }
        }
      }
    };
    const motionStarted = event => {
      if (event.target.contains(target) || event.target.contains(lastElement)) {
        trackMotion();
        if (motion.size) queueUpdate();
      }
    };
    const update = () => {
      frame = 0;
      if (guide) ({target,lastElement}=guide);
      if (motion.size) {
        for (const animation of motion) if (animation.playState!=="running") motion.delete(animation);
        if (motion.size) queueUpdate();
      }
      if (!target.isConnected || !target.getClientRects().length) { dismiss(); return; }
      if (guide && guide.layout()===false) return;
      const rect = guide?.bounds || target.getBoundingClientRect();
      const end = guide?.bounds || lastElement.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      const shoulder=guide?.shoulder;
      const left = Math.max(0, (shoulder?.left ?? rect.left) - padding);
      const top = Math.max(0, rect.top - padding);
      const right = Math.min(width, (shoulder ? Math.max(rect.right,end.right) : rect.right) + padding);
      const bottom = Math.min(height, (guide?.separateLast ? rect.bottom : shoulder?.bottom ?? end.bottom) + padding);
      if (guide?.interactive) {
        overlay.hidden=guide.element.hidden=right<=left || bottom<=top;
        if (overlay.hidden) return;
      } else if (right <= left || bottom <= top) { dismiss(); return; }
      const r = Math.max(0, Math.min(radius, (right - left) / 2, (bottom - top) / 2));
      const outer = `M0 0H${width}V${height}H0Z`;
      const roundedRect=(left,top,right,bottom,r)=>
        `M${left+r} ${top}H${right-r}Q${right} ${top} ${right} ${top+r}V${bottom-r}Q${right} ${bottom} ${right-r} ${bottom}H${left+r}Q${left} ${bottom} ${left} ${bottom-r}V${top+r}Q${left} ${top} ${left+r} ${top}Z`;
      const extra=guide?.separateLast && end.width && end.height
        ? roundedRect(end.left-padding,end.top-padding,end.right+padding,end.bottom+padding,Math.min(end.width,end.height)/2+padding)
        : "";
      const spotlight=(left,top,right,bottom,r)=>{
        const x=rect.left-padding;
        const y=shoulder?.top-padding;
        if (shoulder && x>left && x<right && y>top && y<bottom) {
          const cap=Math.min(r,(y-top)/2,(right-x)/2,(x-left)/2);
          const corner=Math.min(r,(bottom-y)/2,(x-left)/2);
          return `path(evenodd, "${outer} M${x+cap} ${top}H${right-cap}Q${right} ${top} ${right} ${top+cap}V${bottom-corner}Q${right} ${bottom} ${right-corner} ${bottom}H${left+corner}Q${left} ${bottom} ${left} ${bottom-corner}V${y+corner}Q${left} ${y} ${left+corner} ${y}H${x-cap}Q${x} ${y} ${x} ${y-cap}V${top+cap}Q${x} ${top} ${x+cap} ${top}Z")`;
        }
        return `path(evenodd, "${outer} ${roundedRect(left,top,right,bottom,r)} ${extra}")`;
      };
      if (pulse) {
        pulse.hidden=!guide.pulseTarget;
        if (!pulse.hidden) {
          const box=guide.pulseTarget===lastElement ? end : rect;
          Object.assign(pulse.style,{left:box.left+"px",top:box.top+"px",width:box.width+"px",height:box.height+"px"});
        }
      }
      const path=spotlight(left,top,right,bottom,r);
      if (reveal && path!==reveal.destination) {
        reveal.animation.cancel();
        reveal=null;
      }
      overlay.style.clipPath=path;
      if (guide && !guide.element.classList.contains("is-ready")) {
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          const inset=Math.min(18,r*.75);
          const animation=overlay.animate([{clipPath:spotlight(left+inset,top+inset,right-inset,bottom-inset,r-inset)},{clipPath:path}],
            {duration:230,easing:"ease-out"});
          reveal={animation,destination:path};
        }
        guide.element.classList.add("is-ready");
      }
    };
    const queueUpdate = () => { if (!closing && !frame) frame = requestAnimationFrame(update); };
    const observer = new ResizeObserver(queueUpdate);
    const detach = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("scroll", queueUpdate, true);
      window.removeEventListener("resize", queueUpdate);
      window.visualViewport?.removeEventListener("resize", queueUpdate);
      window.visualViewport?.removeEventListener("scroll", queueUpdate);
      document.removeEventListener("transitionrun",motionStarted,true);
      document.removeEventListener("animationstart",motionStarted,true);
      document.removeEventListener("keydown", onKey, true);
    };
    const remove = () => {
      if (removed) return;
      removed = true;
      detach();
      cancelOpenAnimation(overlay);
      overlay.remove();
      guide?.element.remove();
      if (dismissHighlight === dismiss) dismissHighlight = null;
    };
    const dismiss = ({ immediate = false } = {}) => {
      if (removed) return;
      if (!closing) { closing = true; detach(); onDismiss?.(); }
      else if (!immediate) return;
      if (immediate) { cancelCloseAnimation(overlay); remove(); }
      else if (!animateClose(overlay, { scale: false, onFinish: remove })) remove();
    };
    const onKey = event => { if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); if(guide?.onEscape)guide.onEscape();else dismiss(); } };
    overlay.addEventListener("click", () => dismiss());
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("scroll", queueUpdate, true);
    window.addEventListener("resize", queueUpdate, { passive: true });
    if (guide?.interactive) window.visualViewport?.addEventListener("resize",queueUpdate);
    observer.observe(target);
    if (guide?.cards) for (const card of guide.cards) observer.observe(card);
    if (lastElement !== target) observer.observe(lastElement);
    dismissHighlight = dismiss;
    document.body.appendChild(overlay);
    if (guide) {
      document.addEventListener("transitionrun",motionStarted,true);
      document.addEventListener("animationstart",motionStarted,true);
      window.visualViewport?.addEventListener("scroll",queueUpdate);
      trackMotion();
      guide.refresh = () => {
        trackMotion();
        if (guide.pending) overlay.style.clipPath="none";
        observer.disconnect();
        observer.observe(guide.target);
        observer.observe(guide.lastElement);
        observer.observe(guide.element.firstElementChild);
        queueUpdate();
      };
      guide.element.style.zIndex = String(Number(overlay.style.zIndex) + 1);
      document.body.appendChild(guide.element);
      observer.observe(guide.element.firstElementChild);
    }
    update();
    if (closing) return null;
    animateOpen(overlay, { scale: false });
    if (duration > 0) timer = setTimeout(dismiss, duration);
    return dismiss;
  }

  let lastActiveEl = null;

  let currentOptions = {
    closeOnBackdrop: true,
    closeOnEsc: true,
    saveOnCtrlEnter: true,
    enterAction: "",
  };

  const defaultBtnText = {
    cancel: btnCancel.textContent || "Отменить",
    secondarySave: btnSecondarySave.textContent || "Принять +",
    save: btnSave.textContent || "Сохранить",
  };

  function isOpen() {
    return modal.classList.contains("is-open");
  }

  function setTitle(text) {
    titleEl.textContent = text || "";
  }

  function clearBody() {
    modal.dispatchEvent(new Event("app-modal-content-clear"));
    for (const child of bodyEl.children) child.__shopProductPresentationCleanup?.();
    bodyEl.innerHTML = "";
  }

  function setFooterNotice(text) {
    footerNotice.textContent = text || "";
    footerNotice.classList.toggle("hidden", !text);
  }

  function setHeaderNotice(text) {
    headerNotice.textContent = text || "";
    headerNotice.classList.toggle("hidden", !text);
    modal.classList.toggle("has-header-notice", !!text);
  }

  function setContent(content) {
    releaseAuthViewport?.();
    releaseAuthViewport = null;
    clearBody();

    // 1) selector на <template>
    if (typeof content === "string" && content.trim().startsWith("#")) {
      const tpl = document.querySelector(content.trim());
      if (tpl && tpl.tagName === "TEMPLATE") {
        bodyEl.appendChild(tpl.content.cloneNode(true));
        return;
      }
    }

    // 2) HTML строка
    if (typeof content === "string") {
      bodyEl.innerHTML = content;
      return;
    }

    // 3) Node / DocumentFragment
    if (content && typeof content === "object" && "nodeType" in content) {
      bodyEl.appendChild(content);
      return;
    }

    bodyEl.textContent = "";
  }

  function focusFirstControl() {
    const auth = bodyEl.querySelector('.shop-auth');
    if (auth) {
      auth.tabIndex = -1;
      auth.focus({ preventScroll: true });
      return;
    }
    const el = bodyEl.querySelector(
      "input:not([type='hidden']):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])"
    );
    if (el) el.focus({ preventScroll: !!el.closest(".bonus-join-page") });
  }

  function setButtons(opts) {
    const o = opts || {};

    if (typeof o.cancelText === "string") btnCancel.textContent = o.cancelText;
    else btnCancel.textContent = defaultBtnText.cancel;

    if (typeof o.saveText === "string") btnSave.textContent = o.saveText;
    else btnSave.textContent = defaultBtnText.save;

    if (typeof o.secondarySaveText === "string") btnSecondarySave.textContent = o.secondarySaveText;
    else btnSecondarySave.textContent = defaultBtnText.secondarySave;

    // show/hide
    if (o.showCancel === false) btnCancel.classList.add("hidden");
    else btnCancel.classList.remove("hidden");

    if (o.showSave === false) btnSave.classList.add("hidden");
    else btnSave.classList.remove("hidden");

    if (typeof o.onSecondarySave === "function") btnSecondarySave.classList.remove("hidden");
    else btnSecondarySave.classList.add("hidden");
  }

  function setBusy(isBusy) {
    const busy = Boolean(isBusy);
    modal.classList.toggle("is-busy", busy);
    btnClose.disabled = busy;
    btnCancel.disabled = busy;
    btnSecondarySave.disabled = busy;
    btnSave.disabled = busy;
  }

  function open(opts, resuming = false) {
    const options = opts || {};
    const nested = !resuming && options.subpage && resumablePage && isOpen();
    if (nested) {
      parentPage = { parent: parentPage, options: resumablePage, scrollTop: bodyEl.scrollTop, focus: document.activeElement };
      resumablePage.onSuspend?.();
    } else if (parentPage && !resuming) {
      const previous = parentPage;
      parentPage = null;
      for(let page=previous;page;page=page.parent)page.options.onClose?.({reason:"navigate"});
    }
    resumablePage = options.onResume ? options : null;
    dismissHighlight?.({ immediate: true });
    cancelCloseAnimation(modal);

    // запомним, откуда открыли
    if (!nested && !resuming) lastActiveEl = document.activeElement;

    setTitle(options.title || "");
    setContent(options.content || "");
    if (currentPresentationClass) modal.classList.remove(currentPresentationClass);
    currentPresentationClass = options.presentationClass || null;
    if (currentPresentationClass) modal.classList.add(currentPresentationClass);
    setHeaderNotice(options.headerNotice || "");
    setFooterNotice("");
    modal.classList.toggle("app-modal-footer-hidden", options.hideFooter === true);

    currentOnSave = typeof options.onSave === "function" ? options.onSave : null;
    currentOnSecondarySave = typeof options.onSecondarySave === "function" ? options.onSecondarySave : null;
    currentOnClose = typeof options.onClose === "function" ? options.onClose : null;

    currentOptions = {
      asMobilePage: options.asMobilePage === true,
      returnOnDismiss: options.returnOnDismiss === true,
      closeOnBackdrop: options.closeOnBackdrop !== false,
      closeOnEsc: options.closeOnEsc !== false,
      saveOnCtrlEnter: options.saveOnCtrlEnter !== false,
      enterAction: options.enterAction === "secondary" ? "secondary" : "",
    };

    setButtons(options);
    setBusy(false);

    const asPage = options.asMobilePage === true;
    if (asPage) {
      modal.dataset.mobilePage = "1";
      modal.setAttribute("role","region");
      modal.removeAttribute("aria-modal");
    }
    backdrop.classList.toggle("hidden",asPage);
    modal.classList.remove("hidden");
    backdrop.classList.toggle("is-active",!asPage);
    modal.classList.add("is-open");
    fitMobileAuthViewport();
    if (!asPage && !nested && !resuming) animateOpen(modal, { backdrop, scale: !modal.classList.contains('app-modal-auth-viewport') });
    backdrop.setAttribute("aria-hidden", String(asPage));
    modal.setAttribute("aria-hidden", "false");

    document.body.classList.add("modal-open");
    if (nested) bodyEl.scrollTop = 0;
    if (!resuming) setTimeout(focusFirstControl, 0);
  }

  function close(reason, { immediate = false } = {}) {
    if(dismissConfirmation){dismissConfirmation(false);return;}
    if (!isOpen()) return;
    if (parentPage && (reason === "back" || (currentOptions.returnOnDismiss &&
        ["esc","close","cancel","backdrop"].includes(reason)))) {
      const parent = parentPage;
      parentPage = parent.parent;
      currentOnClose?.({reason:"subpage-back"});
      open(parent.options, true);
      parent.options.onResume();
      bodyEl.scrollTop = parent.scrollTop;
      parent.focus?.focus?.({preventScroll:true});
      return;
    }
    if (modal.dataset.mobilePage==="1" && currentOptions.asMobilePage) {
      immediate = true;
      delete modal.dataset.mobilePage;
      modal.setAttribute("role","dialog");
      modal.setAttribute("aria-modal","true");
    }
    if (immediate) cancelCloseAnimation(modal);
    if (!immediate) {
      if (pendingClose) return pendingClose;
      let resolveClose;
      const completion = new Promise(resolve => { resolveClose = resolve; });
      if (animateClose(modal, {
        backdrop,
        scale: !modal.classList.contains('app-modal-auth-viewport'),
        onFinish: () => {
          pendingClose = null;
          modal.classList.add("hidden");
          backdrop.classList.add("hidden");
          close(reason, { immediate: true });
          resolveClose(true);
        },
        onCancel: () => { pendingClose = null; resolveClose(false); },
      })) {
        pendingClose = completion;
        return completion;
      }
      resolveClose(false);
    }

    const closeToken = ++closeSeq;
    setBusy(false);

    backdrop.classList.remove("is-active");
    modal.classList.remove("is-open");
    releaseAuthViewport?.();
    releaseAuthViewport = null;
    cancelOpenAnimation(modal);
    cancelOpenAnimation(backdrop);
    backdrop.setAttribute("aria-hidden", "true");
    modal.setAttribute("aria-hidden", "true");

    document.body.classList.remove("modal-open");

    // очистка
    setTimeout(() => {
      if (isOpen()) return;
      if (closeSeq !== closeToken) return;
      clearBody();
      setTitle("");
      setButtons({});
    }, 120);

    const cb = currentOnClose;
    const parent = parentPage;
    parentPage = resumablePage = null;
    currentOnSave = null;
    currentOnSecondarySave = null;
    setHeaderNotice("");
    setFooterNotice("");
    modal.classList.remove("app-modal-footer-hidden");
    currentOnClose = null;

    // вернуть фокус туда, откуда открыли
    try {
      if (lastActiveEl && typeof lastActiveEl.focus === "function") lastActiveEl.focus();
    } catch (_) {}
    lastActiveEl = null;

    if (cb) {
      try {
        cb({ reason: reason || "close" });
      } catch (e) {
        console.error(e);
      }
    }
    for(let page=parent;page;page=page.parent)page.options.onClose?.({reason:reason || "close"});
  }

  async function handleSave() {
    if (!currentOnSave) {
      close("save");
      return;
    }

    try {
      setBusy(true);
      const res = currentOnSave({ modal, body: bodyEl, setBusy });
      const ok = res && typeof res.then === "function" ? await res : res;
      if (ok === false) {
        setBusy(false);
        return;
      }
      close("save");
    } catch (e) {
      console.error(e);
      setBusy(false);
    }
  }

  async function handleSecondarySave() {
    if (!currentOnSecondarySave) return;
    try {
      setBusy(true);
      const res = currentOnSecondarySave({ modal, body: bodyEl, setBusy });
      const ok = res && typeof res.then === "function" ? await res : res;
      if (ok === false) {
        setBusy(false);
        return;
      }
      close("secondary-save");
    } catch (e) {
      console.error(e);
      setBusy(false);
    }
  }

  btnClose.addEventListener("click", () => close("close"));
  btnCancel.addEventListener("click", () => close("cancel"));
  btnSecondarySave.addEventListener("click", handleSecondarySave);

  backdrop.addEventListener("click", () => {
    if (!currentOptions.closeOnBackdrop) return;
    close("backdrop");
  });

  btnSave.addEventListener("click", handleSave);

  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;

    if (e.key === "Escape") {
      if (!currentOptions.closeOnEsc) return;
      e.preventDefault();
      close("esc");
    }

    if (currentOptions.saveOnCtrlEnter && (e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSave();
    }

    if (currentOptions.enterAction === "secondary" && !e.ctrlKey && !e.metaKey && e.key === "Enter") {
      e.preventDefault();
      handleSecondarySave();
    }
  });

  let pendingConfirmation = null;
  function confirm(options = {}) {
    dismissHighlight?.({ immediate: true });
    if (pendingConfirmation) return pendingConfirmation;
    const profileSettings=Array.from(document.querySelectorAll('.shop-profile-settings-redesign')).find(element=>element.getClientRects().length);
    const activeEl=document.activeElement;
    const profileHost=profileSettings?.closest('#shopProfileSettingsPage')||profileSettings||modal;
    const host=options.host instanceof HTMLElement && options.host.isConnected ? options.host : null;
    const hostHadClass=host?.classList.contains('app-modal-confirmation-host');
    const hostPosition=host?.style.position || '';
    const hostNeedsPosition=host && getComputedStyle(host).position==='static';
    const underlying=(host ? Array.from(host.children) : profileSettings
      ?(isOpen()&&modal.contains(profileSettings)?Array.from(modal.children):[profileHost])
      :Array.from(document.body.children)).map(element=>({element,inert:element.inert}));
    const overlay=document.createElement('div');overlay.className='app-modal-confirmation';
    if(options.topLayer && !overlay.showPopover)throw new Error("MODAL_TOP_LAYER_UNAVAILABLE");
    if(options.appearance)overlay.dataset.appearance=String(options.appearance);
    const panel=document.createElement('section');panel.className='app-modal-confirmation-panel';
    panel.setAttribute('role','alertdialog');panel.setAttribute('aria-modal','true');
    panel.setAttribute('aria-labelledby','appModalConfirmationTitle');
    if(options.message)panel.setAttribute('aria-describedby','appModalConfirmationMessage');
    const heading=document.createElement('h2');heading.id='appModalConfirmationTitle';heading.textContent=options.title||'Подтверждение';
    const message=document.createElement('p');message.id='appModalConfirmationMessage';message.textContent=options.message||'';
    const actions=document.createElement('div');actions.className='app-modal-confirmation-actions';
    if(options.actionsLayout==='split')actions.classList.add('app-modal-confirmation-actions-split');
    const cancel=document.createElement('button');cancel.type='button';cancel.textContent=options.cancelText||'Отмена';
    const accept=document.createElement('button');accept.type='button';accept.textContent=options.saveText||'Подтвердить';
    if(options.showCancel!==false)actions.append(cancel);
    actions.append(accept);panel.append(heading);if(options.message)panel.append(message);panel.append(actions);overlay.append(panel);
    if (options.content instanceof HTMLElement) panel.insertBefore(options.content, actions);
    const choices=Array.isArray(options.choices)?options.choices:[];
    let choiceBusy=false;
    const choiceButtons=choices.map(choice=>{
      const button=document.createElement('button');button.type='button';button.textContent=choice.label;button.disabled=Boolean(choice.disabled);
      if(choice.shine)button.dataset.shine='';
      if(choice.icon){const icon=document.createElement('img');icon.src=choice.icon;icon.alt='';button.prepend(icon);}
      button.onclick=async()=>{
        if(choiceBusy)return;
        if(typeof options.onChoice!=='function'){dismissConfirmation(choice.value);return;}
        const previousRect=button.getBoundingClientRect();
        const providers=button.parentElement;
        if(options.keepChoiceOpen){
          choiceButtons.forEach(item=>{item.hidden=item!==button;});
          providers.classList.add('has-selected-provider');
          if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
            const nextRect=button.getBoundingClientRect();
            button.animate([{transform:`translateX(${previousRect.left-nextRect.left}px)`},{transform:'translateX(0)'}],{duration:250,easing:'cubic-bezier(.2,.8,.2,1)'});
          }
        }
        choiceBusy=true;
        choiceButtons.forEach(item=>{item.disabled=true;});cancel.disabled=true;
        const originalContent=Array.from(button.childNodes);
        button.classList.add('is-opening');button.setAttribute('aria-busy','true');
        button.textContent=`Открываем ${choice.label}…`;
        let providerReady=false;
        try{
          const result=await options.onChoice(choice.value);
          providerReady=Boolean(result?.ready);
          if(options.keepChoiceOpen){
            button.replaceChildren(...originalContent);
            if(result?.ready){
              const icon=button.querySelector('img');
              button.textContent=`Открыть ${choice.label}`;
              if(icon)button.prepend(icon);
            }
            if(result?.message)message.textContent=result.message;
          }
        }finally{
          choiceBusy=false;
          if(options.keepChoiceOpen){
            if(!providerReady){
              providers.classList.remove('has-selected-provider');
              choiceButtons.forEach(item=>{item.hidden=false;});
            }
            button.classList.remove('is-opening');button.removeAttribute('aria-busy');
            if(!button.querySelector('img'))button.replaceChildren(...originalContent);
            choiceButtons.forEach((item,index)=>{item.disabled=Boolean(choices[index].disabled);});cancel.disabled=false;
          }else dismissConfirmation(choice.value);
        }
      };return button;
    });
    if(choiceButtons.length){
      const providers=document.createElement('div');providers.className='app-modal-confirmation-choices';providers.append(...choiceButtons);
      panel.insertBefore(providers,actions);accept.remove();
    }
    underlying.forEach(({element})=>{element.inert=true;});
    overlay.style.zIndex=String(Math.max(Number(options.zIndex)||0,Math.max(Number(getComputedStyle(modal).zIndex)||0,Number(getComputedStyle(backdrop).zIndex)||0,Number(getComputedStyle(profileHost).zIndex)||0)+1));
    if(host)host.classList.add('app-modal-confirmation-host');
    if(hostNeedsPosition)host.style.position='relative';
    (host || document.body).append(overlay);
    if(options.topLayer){
      overlay.popover="manual";
      overlay.showPopover();
    }
    animateOpen(panel, { backdrop: overlay });
    async function handleConfirmationSave(){
      if(choiceBusy)return;
      if(typeof options.onSave!=='function'){dismissConfirmation(true);return;}
      choiceBusy=true;accept.disabled=true;cancel.disabled=true;accept.setAttribute('aria-busy','true');
      try{
        const result=await options.onSave();
        choiceBusy=false;
        if(result!==false)dismissConfirmation(true);
      }catch(error){choiceBusy=false;console.error(error);}
      finally{accept.disabled=false;cancel.disabled=false;accept.removeAttribute('aria-busy');}
    }
    const onKey=event=>{
      if(choiceBusy){if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();event.stopImmediatePropagation();}return;}
      if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();dismissConfirmation(false);}
      else if(event.key==='Tab'){
        event.preventDefault();event.stopImmediatePropagation();
        const buttons=Array.from(panel.querySelectorAll('button:not(:disabled):not([hidden]), input:not(:disabled):not([type="hidden"])'))
          .filter(button=>!options.topLayer || button.getClientRects().length);
        const index=buttons.indexOf(document.activeElement);
        buttons[(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();
      }else if(!choiceButtons.length&&(event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();event.stopImmediatePropagation();void handleConfirmationSave();}
    };
    pendingConfirmation=new Promise(resolve=>{
      dismissConfirmation=(accepted, immediate=false, onDismiss=null)=>{
        if(choiceBusy)return;
        if(!immediate && animateClose(panel,{backdrop:overlay,onFinish:()=>dismissConfirmation(accepted,true,onDismiss)}))return;
        onDismiss?.();
        document.removeEventListener('keydown',onKey,true);
        overlay.remove();
        if(host && !hostHadClass)host.classList.remove('app-modal-confirmation-host');
        if(hostNeedsPosition && host.style.position==='relative')host.style.position=hostPosition;
        underlying.forEach(({element,inert})=>{element.inert=inert;});
        dismissConfirmation=null;pendingConfirmation=null;
        activeEl?.focus?.({preventScroll:true});
        resolve(accepted);
      };
      cancel.onclick=event=>{event.stopPropagation();if(choiceBusy)return;dismissConfirmation(options.cancelValue ?? false,false,options.onCancel);};
      accept.onclick=event=>{event.stopPropagation();void handleConfirmationSave();};
      overlay.onclick=event=>{event.stopPropagation();if(event.target===overlay)dismissConfirmation(false);};
    });
    document.addEventListener('keydown',onKey,true);
    if(options.topLayer)panel.querySelector('input:not([type="hidden"])')?.focus({preventScroll:true});
    else (choiceButtons.find(button=>!button.disabled)||(options.showCancel===false||options.initialFocus==='save'?accept:cancel)).focus();
    return pendingConfirmation;
  }

  let alertQueue = Promise.resolve();
  function showAlert(messageOrOptions) {
    const options = messageOrOptions && typeof messageOrOptions === "object"
      ? messageOrOptions
      : { message: String(messageOrOptions == null ? "" : messageOrOptions) };
    const show = () => pendingConfirmation
      ? pendingConfirmation.then(show)
      : confirm({
        title: options.title || "Внимание",
        message: options.message || "",
        showCancel: false,
        saveText: options.saveText || "Понятно",
      });
    alertQueue = alertQueue.then(show, show);
    return alertQueue;
  }

  window.AppModal = {
    animateOpen,
    animateClose,
    highlightElement,
    cancelCloseAnimation,
    cancelOpenAnimation,
    alert: showAlert,
    confirm,
    open,
    close,
    setTitle,
    setContent,
    setHeaderNotice,
    setFooterNotice,
    setButtons,
    setBusy,
    isOpen,
    hasParent: () => !!parentPage,
    get body() {
      return bodyEl;
    },
  };
  window.alert = (message) => { void showAlert(message); };
})();

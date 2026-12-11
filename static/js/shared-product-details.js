(function () {
  "use strict";

  const passportPayloads = new Map();
  const passportRequests = new Map();
  const scriptLoads = new Map();
  let source = {};
  let currentOptions = {};
  let productContext = null;
  let runtime = null;
  const defaultPrices = new Map();
  const imageTemplates = new Map();
  const imageReady = new Map();
  const preloaded = new Set();
  const normalizeIds = (ids) => [...new Set((Array.isArray(ids) ? ids : [ids]).map(Number).filter(id => id > 0))];
  const nativeRuntime = () => document.body.classList.contains("page-shop") && typeof window.getSharedShopProductRuntime === "function" ? window.getSharedShopProductRuntime() : null;
  const getPassport = (id) => source.getPassport?.(Number(id)) || nativeRuntime()?.getProductPassport(Number(id)) || passportPayloads.get(Number(id)) || null;
  const getProduct = (id) => source.getProduct?.(Number(id)) || nativeRuntime()?.state.productCache.get(Number(id)) || getPassport(id)?.product || null;
  const getCartItems = () => currentOptions.cartContext?.getItems() || [];

  async function request(url, options = {}) {
    if (source.request) return source.request(url, options);
    const response = await fetch(url, {
      ...options, credentials: "same-origin",
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
      body: options.body && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body,
    });
    const result = await response.json();
    if (!response.ok || result.ok === false) throw Object.assign(new Error(result.error || `HTTP_${response.status}`), { payload: result });
    return result;
  }

  async function fetchPassports(productIds) {
    const ids = normalizeIds(productIds);
    const incomplete = ids.filter(id => {
      const passport = getPassport(id);
      return !passport || !Object.prototype.hasOwnProperty.call(passport.product || {}, "cost_price") || !['order', 'preorder'].includes(passport.product?.sale_mode)
        || !Array.isArray(passport.optionGroups || passport.options)
        || !Array.isArray(passport.ingredients) || !Array.isArray(passport.variants)
        || (nativeRuntime() && (passport.packaging_assignments_included !== true || passport.component_assignments_included !== true));
    });
    if (document.body.matches(".page-shop:not(.page-kso)")) {
      if (incomplete.length) await window.preloadProductPassportsBatch(incomplete, { details: true });
      ids.forEach(id => { if (!getPassport(id)) throw new Error(`PRODUCT_PASSPORT_UNAVAILABLE:${id}`); });
      return;
    }
    const missing = incomplete.filter(id => !passportRequests.has(id));
    if (missing.length) {
      const task = (async () => {
        for (let offset = 0; offset < missing.length; offset += 100) {
          const chunk = missing.slice(offset, offset + 100);
          if (source.ensurePassports) await source.ensurePassports(chunk);
          else if (nativeRuntime()) await window.preloadProductPassportsBatch(chunk, { details: true });
          else {
            const json = await request("/api/public/products/batch/passports", { method: "POST", body: { ids: chunk } });
            Object.entries(json.data || {}).forEach(([id, passport]) => passportPayloads.set(Number(id), passport));
          }
        }
      })().finally(() => missing.forEach(id => passportRequests.delete(id)));
      missing.forEach(id => passportRequests.set(id, task));
    }
    await Promise.all([...new Set(incomplete.map(id => passportRequests.get(id)).filter(Boolean))]);
    ids.forEach(id => { if (!getPassport(id)) throw new Error(`PRODUCT_PASSPORT_UNAVAILABLE:${id}`); });
  }

  function loadScript(name) {
    if (scriptLoads.has(name)) return scriptLoads.get(name);
    const task = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const assetKey = name === 'configurator' ? 'sharedProductConfigurator' : 'sharedProductDetailsContent';
      script.src = window.__PRODUCT_DETAIL_ASSET_URLS__?.[assetKey]
        || window.__ADMIN_ASSET_URLS__?.[assetKey]
        || `/static/js/shared-product-${name}.js?v=components-v4-preorder`;
      script.onload = resolve;
      script.onerror = () => { scriptLoads.delete(name); script.remove(); reject(new Error(`PRODUCT_COMPONENT_UNAVAILABLE:${name}`)); };
      document.head.appendChild(script);
    });
    scriptLoads.set(name, task);
    return task;
  }

  async function ensureDetails() {
    await Promise.all([loadScript("details-content"), loadScript("configurator")]);
  }

  function getStockEntry(id) {
    if (source.getStock) return source.getStock(Number(id));
    const passport = getPassport(id);
    if (!passport?.stock) return null;
    return { qty: passport.stock.stock_qty, isUnlimited: passport.stock.stock_qty == null, isAvailable: passport.availability?.is_available !== false };
  }

  function isAvailable(product) {
    if (source.isAvailable) return source.isAvailable(product);
    return product?.is_available == null || product.is_available === true || Number(product.is_available) === 1;
  }

  function getRemaining(id) {
    if (currentOptions.cartContext) return currentOptions.cartContext.getRemaining(Number(id));
    const entry = getStockEntry(id);
    return entry?.qty == null ? Infinity : Number(entry.qty);
  }

  function showError(message) {
    if (source.showToast) source.showToast(message);
    else window.alert(message);
  }

  function getRuntime() {
    const storefrontRuntime = nativeRuntime();
    if (storefrontRuntime) return storefrontRuntime;
    if (runtime) return runtime;
    const data = {
      productCache: { get: getProduct, has: id => !!getProduct(id) },
      get cart() { return getCartItems(); },
      get unitConversions() { return source.getUnitConversions?.() || [...passportPayloads.values()].find(p => p.unitConversions)?.unitConversions || []; },
      get autoAdd() { return source.getAutoAdd?.(); },
    };
    runtime = window.SharedProductRuntime.create({
      $: (selector, root = document) => root.querySelector(selector), RegExp,
      state: data,
      defaultPriceCache: defaultPrices,
      optimizedImageTemplateCache: imageTemplates, OPTIMIZED_IMAGE_TEMPLATE_LIMIT: 300,
      comboGridImageReadyCache: imageReady, COMBO_GRID_IMAGE_READY_LIMIT: 300,
      preloadedImages: preloaded,
      moneyFmt: new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }),
      get showPreorderMediaLabel() { return source.showPreorderMediaLabel === true; },
      getPreorderToday: () => source.getPreorderToday?.(),
      get priceRoundingRuntime() { return source.getRounding?.() || { mode: "none", precision: 2 }; },
      get openProductCtx() { return productContext; },
      set openProductCtx(value) { productContext = value; },
      getProductPassport: getPassport,
      ensureProduct: async id => {
        if (!getProduct(id) || !['order', 'preorder'].includes(getProduct(id)?.sale_mode)) await fetchPassports([id]);
        const product = getPassport(id)?.product || getProduct(id);
        if (product && !['order', 'preorder'].includes(product.sale_mode)) throw new Error('PREORDER_SETTINGS_INVALID');
        return product;
      },
      resolveProductDetailsConfig: async id => {
        await fetchPassports([id]);
        const passport = getPassport(id);
        return resolveSelectionPassportDetails(passport, runtime);
      },
      resolveProductVariants: async id => (await runtime.resolveProductDetailsConfig(id)).variants,
      resolveProductOptionGroups: async id => (await runtime.resolveProductDetailsConfig(id)).optionGroups,
      isProductAvailable: isAvailable,
      getAvailableStock: getRemaining,
      getStockLevelEntry: getStockEntry,
      isProductBlockedByIngredientRequirements: id => getPassport(id)?.defaultConfig?.is_fulfillable === false,
      calcProductStockConsumed: (id, items) => getRuntime().getCartProductStockConsumed(id, items),
      getConversionFactor: (from, to) => {
        if (Number(from) === Number(to)) return 1;
        const direct = data.unitConversions.find(row => Number(row.from_unit_id) === Number(from) && Number(row.to_unit_id) === Number(to) && Number(row.is_active) === 1);
        if (direct) return Number(direct.factor);
        const inverse = data.unitConversions.find(row => Number(row.to_unit_id) === Number(from) && Number(row.from_unit_id) === Number(to) && Number(row.is_active) === 1);
        return inverse && Number(inverse.factor) ? 1 / Number(inverse.factor) : null;
      },
      cartItemsResolved: getCartItems,
      cartCountTotal: () => getCartItems().reduce((sum, item) => sum + Number(item.qty || 0), 0),
      getCartItemByKey: key => getCartItems().find(item => item.key === key),
      checkStockForItemsPayload: async (items, options) => {
        const json = await request("/api/public/orders/stock-check", { method: "POST", body: { items } });
        const result = json.data || {};
        if (result.available === false && options?.showToastOnOut) showError(options.toastMessage);
        return { ...result, available: result.available !== false };
      },
      apiJson: request,
      showToast: showError,
      mobileProductActionsState: {},
      getCustomerToken: () => source.getCustomerToken?.() || null,
      isKsoCatalogCache: false,
      openProductBuyXGetYBenefitDetail: product => {
        if (!source.openBenefit) throw new Error("PRODUCT_BENEFIT_ACTION_UNAVAILABLE");
        return source.openBenefit(product);
      },
    });
    return runtime;
  }

  function createSurface(host, className) {
    const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    const existing = shadow.querySelector(`.${className}`);
    if (existing) return existing;
    const styles = document.createElement("link");
    styles.rel = "stylesheet";
    styles.href = window.__PRODUCT_DETAIL_ASSET_URLS__?.sharedProductDetailsStyles
      || window.__ADMIN_ASSET_URLS__?.sharedProductDetailsStyles;
    const icons = document.createElement("link");
    icons.rel = "stylesheet";
    icons.href = "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css";
    const root = document.createElement("div");
    root.className = className;
    shadow.append(styles, icons, root);
    return root;
  }

  function ensureOverlay() {
    if (document.getElementById("newOrderProductOverlay")) return document.getElementById("newOrderProductOverlay");
    const wrap = document.createElement("div");
    wrap.id = "newOrderProductOverlay";
    wrap.className = "new-order-option-overlay hidden";
    wrap.innerHTML = `
      <div class="new-order-option-sheet new-order-product-sheet">
        <div class="new-order-option-sheet-head">
          <button class="new-order-option-sheet-back" type="button" data-action="product-overlay-close"><i class="fas fa-arrow-left"></i></button>
        </div>
        <div class="new-order-option-sheet-list no-scrollbar new-order-product-sheet-list" id="newOrderProductOverlayList"></div>
        <div class="new-order-product-sheet-footer shop-pd-footer">
          <div class="qty-pill qty-pill--muted new-order-product-sheet-qty">
            <button class="qty-pill__btn qty-pill__btn--minus" type="button" data-action="product-overlay-qty-minus">−</button>
            <span class="qty-pill__center" id="newOrderProductOverlayQtyValue">1</span>
            <button class="qty-pill__btn qty-pill__btn--plus" type="button" data-action="product-overlay-qty-plus">+</button>
          </div>
          <button class="shop-checkout-btn shop-pd-action new-order-product-sheet-add" type="button" id="newOrderProductOverlayAddBtn" data-action="product-overlay-add">РІ РєРѕСЂР·РёРЅСѓ</button>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    return wrap;
  }

  function renderCompositionRow(row, context) {
    const { item, active, isGiftReward, fixedGiftComposition, getCartItemCheckoutRequireAll, escapeHtml, selectionMode = false, hideOptionConfiguration = false, hideVariants = false, bulletRelated = false } = context;
  const comboLineText = row.rowKind === "combo"
    ? [String(row.unitLabel || "").trim(), String(row.productName || "").trim()].filter(Boolean).join(" ").trim()
    : "";
  const baseLineRaw = selectionMode && row.rowKind === 'product' ? '' : row.rowKind === "combo"
    ? (comboLineText ? `1 x ${comboLineText}` : `1 x ${String(row.productName || "—").trim() || "—"}`)
    : (row.unitLabel
      ? `${String(row.unitLabel || "").trim()} ${String(row.productName || "").trim()}`.trim()
      : (row.rowKind === "option" ? String(row.productName || "").trim() : ""));
  const baseLine = baseLineRaw ? escapeHtml(baseLineRaw) : "";
  const cartItemIsCombo = String(item?.type || "") === "combo";
  const isCheckoutComposedCombo = cartItemIsCombo && Number(item?.combo_id || 0) <= 0;
  const comboRequireAll = getCartItemCheckoutRequireAll(item);
  const canRemoveComboSection = row.rowKind === "combo"
    && isCheckoutComposedCombo
    && comboRequireAll === false
    && Number.isFinite(Number(row.sectionIndex))
    && Number(row.sectionIndex) >= 0;
  const canRemoveProductRow = !hideVariants && row.rowKind === "product" && row.variantValues.length > 1;
  const removeBtn = !selectionMode && !fixedGiftComposition && (canRemoveProductRow || canRemoveComboSection)
    ? `
      <button
        type="button"
        class="new-order-right-cart-variant-chip new-order-right-cart-variant-remove"
        data-action="right-cart-row-remove"
        data-order-id="${Number(active?.id || 0)}"
        data-cart-item-id="${Number(item?.id || 0)}"
        data-row-kind="${row.rowKind}"
        data-section-index="${row.sectionIndex}"
        aria-label="Удалить позицию"
        title="Удалить позицию"
      >×</button>
    `
    : "";
  const optionIcon = row.rowKind === "option" && !fixedGiftComposition && !hideOptionConfiguration
    ? `<button type="button" class="new-order-right-cart-variant-chip new-order-right-cart-variant-option-icon" data-action="right-cart-open-product" data-order-id="${Number(active?.id || 0)}" data-cart-item-id="${Number(item?.id || 0)}" data-product-id="${Number(item?.product_id || 0)}" title="Опции товара"><i class="fas fa-sliders-h"></i></button>`
    : "";
  const productOptionIcon = row.rowKind === "product" && row.hasOptions && !fixedGiftComposition && !hideOptionConfiguration
    ? `<button type="button" class="new-order-right-cart-variant-chip new-order-right-cart-variant-option-icon" data-action="right-cart-open-product" data-order-id="${Number(active?.id || 0)}" data-cart-item-id="${Number(item?.id || 0)}" data-product-id="${Number(item?.product_id || 0)}" title="Опции товара"><i class="fas fa-sliders-h"></i></button>`
    : "";
  const chips = !hideVariants && row.variantValues.length > 1 && !fixedGiftComposition
    ? `
      <div class="new-order-right-cart-variant-scroll no-scrollbar">
        <div class="new-order-right-cart-variant-row">
          ${row.rowKind === "option" ? "" : `${removeBtn}${productOptionIcon}`}
          ${row.variantValues.map((label, variantIndex) => `
            <button
              type="button"
              class="new-order-right-cart-variant-chip ${variantIndex === row.selectedVariantIndex ? "is-selected" : ""}"
              data-action="right-cart-variant-select"
              data-order-id="${Number(active?.id || 0)}"
              data-cart-item-id="${Number(item?.id || 0)}"
              data-row-kind="${row.rowKind}"
              data-section-index="${row.sectionIndex}"
              data-option-index="${Number(row.optionIndex || 0)}"
              data-variant-index="${variantIndex}"
            >${escapeHtml(label)}</button>
          `).join("")}
        </div>
      </div>
    `
    : "";
  const optionQtyControls = row.rowKind === "option" && row.showQtyControls && !fixedGiftComposition
    ? `
      <div class="new-order-right-cart-ing-controls">
        <button type="button" class="new-order-right-cart-ing-btn${row.canMinus ? "" : " is-disabled"}" data-action="right-cart-option-qty-minus" data-order-id="${Number(active?.id || 0)}" data-cart-item-id="${Number(item?.id || 0)}" data-option-index="${Number(row.optionIndex || 0)}">−</button>
        <span class="new-order-right-cart-ing-qty">${Number(row.optionQty || 0)}</span>
        <button type="button" class="new-order-right-cart-ing-btn${row.canPlus ? "" : " is-disabled"}" data-action="right-cart-option-qty-plus" data-order-id="${Number(active?.id || 0)}" data-cart-item-id="${Number(item?.id || 0)}" data-option-index="${Number(row.optionIndex || 0)}">+</button>
      </div>
    `
    : "";
  const optionRemoveBtn = row.rowKind === "option" && !row.isLocked && !fixedGiftComposition
    ? `
      <button
        type="button"
        class="new-order-right-cart-variant-chip new-order-right-cart-variant-remove"
        data-action="right-cart-option-remove"
        data-order-id="${Number(active?.id || 0)}"
        data-cart-item-id="${Number(item?.id || 0)}"
        data-option-index="${Number(row.optionIndex || 0)}"
        aria-label="Удалить опцию"
        title="Удалить опцию"
      >×</button>
    `
    : "";
  const ingredientRows = Array.isArray(row.ingredients) ? row.ingredients : [];
  const ingredientsHtml = ingredientRows.length
    ? `
      <div class="new-order-right-cart-ingredients">
        ${ingredientRows.map((ing, ingIndex) => {
          const ingName = String(ing?.ingredient_name || "").trim();
          const qty = Number(ing?.qty || 0);
          const unitLabel = String(ing?.unit_label || "").trim();
          if (bulletRelated) {
            if (!(qty > 0)) return "";
            const quantityLabel = qty === 1 && /^\d/.test(unitLabel) ? "" : String(qty);
            const line = [quantityLabel, unitLabel, ingName].filter(Boolean).join(" ");
            return `<div class="new-order-right-cart-related-line">&bull; ${escapeHtml(line)}</div>`;
          }
          if (fixedGiftComposition || (selectionMode && ing.is_variable != null && Number(ing.is_variable) !== 1)) {
            return `
              <div class="new-order-right-cart-ing-row">
                <div class="new-order-right-cart-ing-qty">${escapeHtml(String(qty))}${unitLabel ? ` ${escapeHtml(unitLabel)}` : ""}</div>
                <div class="new-order-right-cart-ing-name" title="${escapeHtml(ingName)}">${escapeHtml(ingName)}</div>
              </div>
            `;
          }
          const min = Number(ing?.qty_min ?? 0);
          const max = Number(ing?.qty_max ?? qty);
          const canMinus = qty > min;
          const canPlus = qty < max;
          return `
            <div class="new-order-right-cart-ing-row">
              <div class="new-order-right-cart-ing-controls">
                <button type="button" class="new-order-right-cart-ing-btn${canMinus ? "" : " is-disabled"}" data-action="right-cart-ingredient-minus" data-order-id="${Number(active?.id || 0)}" data-cart-item-id="${Number(item?.id || 0)}" data-row-kind="${row.rowKind}" data-section-index="${row.sectionIndex}" data-ingredient-index="${ingIndex}">−</button>
                <span class="new-order-right-cart-ing-qty">${escapeHtml(String(qty))}${unitLabel ? ` ${escapeHtml(unitLabel)}` : ""}</span>
                <button type="button" class="new-order-right-cart-ing-btn${canPlus ? "" : " is-disabled"}" data-action="right-cart-ingredient-plus" data-order-id="${Number(active?.id || 0)}" data-cart-item-id="${Number(item?.id || 0)}" data-row-kind="${row.rowKind}" data-section-index="${row.sectionIndex}" data-ingredient-index="${ingIndex}">+</button>
              </div>
              <div class="new-order-right-cart-ing-name" title="${escapeHtml(ingName)}">${escapeHtml(ingName)}</div>
            </div>
          `;
        }).join("")}
      </div>
    `
    : "";
  const optionTitle = row.rowKind === "option" && bulletRelated
    ? `<div class="new-order-right-cart-related-line">&bull; ${escapeHtml([Number(row.optionQty || 1) !== 1 || !row.unitLabel ? String(Number(row.optionQty || 1)) : "", row.unitLabel, row.productName].filter(Boolean).join(" "))}</div>`
    : row.rowKind === "option"
    ? `<div class="new-order-right-cart-option-title">${
        row.showQtyControls
          ? `${escapeHtml(String(Number(row.optionQty || 0)))} ${baseLine || escapeHtml(row.productName || "")}`
          : (baseLine || escapeHtml(row.productName || ""))
      }</div>`
    : "";
  const optionControlsRow = row.rowKind === "option"
    ? `
      <div class="new-order-right-cart-option-controls-row">
        ${optionRemoveBtn}
        ${optionIcon}
        ${row.showQtyControls ? optionQtyControls : chips}
      </div>
    `
    : "";
  const productControlsRow = row.rowKind !== "option" && row.variantValues.length <= 1 && !isGiftReward && (removeBtn || productOptionIcon)
    ? `<div class="new-order-right-cart-option-controls-row">${removeBtn}${productOptionIcon}</div>`
    : "";
  const rowClass = row.rowKind === "combo"
    ? "new-order-right-cart-composition-row new-order-right-cart-combo-row"
    : "new-order-right-cart-composition-row";
  const comboTitleClass = row.rowKind === "combo" ? "new-order-right-cart-combo-title" : "";
  const html = `<div class="${rowClass}">${row.rowKind === "option" ? `${optionTitle}${optionControlsRow}` : (baseLine ? `<div class="${comboTitleClass}">${baseLine}</div>` : "")}${row.rowKind === "option" ? "" : `${chips}${productControlsRow}`}${ingredientsHtml}</div>`;
  return selectionMode ? html.replace(/data-action="right-cart-/g, 'data-action="selection-') : html;
  }

  function normalizePriceRoundingSettings(source) {
    const modeRaw = source && typeof source === "object"
      ? (typeof source.price_rounding_mode === "string" ? source.price_rounding_mode : source.mode)
      : "none";
    const mode = typeof modeRaw === "string" ? modeRaw : "none";
    const allowed = new Set(["none", "down", "up", "nearest"]);
    const safeMode = allowed.has(mode) ? mode : "none";
    const precisionValue = source && typeof source === "object"
      ? (Object.prototype.hasOwnProperty.call(source, "price_rounding_precision") ? source.price_rounding_precision : source.precision)
      : null;
    const precisionRaw = Number(precisionValue);
    const precision = precisionRaw === 0 ? 0 : 2;
    return { mode: safeMode, precision };
  }

  let overlayGeneration = 0;
  let closeSelectionOverlay = null;
  async function openPresentation(options) {
    await ensureDetails();
    const content = document.createElement("div");
    content.className = "shop-product-immersive-content" + (options.combo ? " shop-combo-presentation-content" : "");
    let disposed = false;
    const close = () => window.AppModal.close("back");
    let stepBack = close;
    const back = () => stepBack();
    const modal = document.getElementById("appModal");
    const closeButton = document.getElementById("appModalCloseBtn");
    const handleClose = event => {
      if (!event.target.closest("#appModalCloseBtn")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      back();
    };
    const handleKey = event => {
      if (event.key !== "Escape" || disposed) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      back();
    };
    window.AppModal.open({
      title: options.product?.name || options.combo?.title || "", content,
      presentationClass: "shop-product-immersive",
      showCancel: false, showSave: false, closeOnBackdrop: true, closeOnEsc: false,
      onClose: () => {
        disposed = true;
        content.__shopProductPresentationCleanup?.();
        modal.removeEventListener("click", handleClose, true);
        document.removeEventListener("keydown", handleKey, true);
        modal.classList.remove("shop-product-immersive", "shared-product-presentation");
        options.onBack?.();
      },
    });
    modal.classList.add("shared-product-presentation");
    modal.addEventListener("click", handleClose, true);
    document.addEventListener("keydown", handleKey, true);
    const current = () => !disposed && content.isConnected && (!options.isCurrent || options.isCurrent());
    options.onOpen?.(modal, close, back);
    const setStepBack = callback => {
      stepBack = callback || close;
      if (closeButton) closeButton.innerHTML = options.combo || stepBack !== close
        ? '<i class="fas fa-arrow-left" aria-hidden="true"></i>' : '<i class="fas fa-xmark" aria-hidden="true"></i>';
    };
    setStepBack(close);
    const save = async value => {
      if (!current()) return false;
      const saved = await options.onSave(value);
      if (saved !== false && current()) close();
      return saved;
    };
    try {
      if (options.combo) {
        await mountCombo({ ...options, container: content, onBack: close, onStepBack: setStepBack, onSave: save, isCurrent: current });
      } else {
        await mount({ ...options, container: content, onBack: close, onSave: save, isCurrent: current });
      }
    } catch (error) {
      console.error("Shared catalog presentation failed", error);
      if (current()) { content.textContent = "\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044c \u043a\u0430\u0440\u0442\u043e\u0447\u043a\u0443"; }
    }
  }

  async function open(options = {}) {
    if (options.presentation) return openPresentation(options);
    closeSelectionOverlay?.(true);
    const overlay = ensureOverlay();
    const generation = ++overlayGeneration;
    const list = overlay.querySelector('#newOrderProductOverlayList');
    const host = document.createElement('div');
    host.className = 'new-order-shared-product-host';
    list.replaceChildren(host);
    overlay.classList.add('is-shared-product');
    overlay.classList.remove('hidden');
    window.AppModal?.animateOpen(overlay.querySelector('.new-order-product-sheet'), { backdrop: overlay });
    const onKey = event => { if (event.key === 'Escape') close(); };
    const close = (immediate = false, onClosed = null) => {
      if (generation !== overlayGeneration) return;
      if (immediate !== true && window.AppModal?.animateClose(overlay.querySelector('.new-order-product-sheet'), {
        backdrop: overlay,
        onFinish: () => close(true, onClosed),
      })) return;
      overlayGeneration += 1;
      document.removeEventListener('keydown', onKey);
      overlay.classList.add('hidden');
      overlay.onclick = null;
      list.replaceChildren();
      closeSelectionOverlay = null;
      options.onBack?.();
      onClosed?.();
    };
    closeSelectionOverlay = close;
    overlay.onclick = event => {
      if (event.target === overlay || event.target.closest('[data-action="product-overlay-close"]')) close();
    };
    document.addEventListener('keydown', onKey);
    try {
      await mount({ ...options, container: host, onBack: close,
        isCurrent: () => generation === overlayGeneration && host.isConnected,
        onSave: value => { if (generation === overlayGeneration) close(false, () => options.onSave?.(value)); },
      });
    } catch (error) { close(); throw error; }
  }

  function resolveSelectionPassportDetails(passport, ui) {
    const byId = {};
    (passport.options || []).forEach(entry => { byId[Number(entry.group?.id || entry.group_id || entry.id)] = entry; });
    return {
      ingredients: ui.getConfigurableIngredients(passport.product, passport.ingredients || []),
      variants: ui.normalizeComboVariantList(passport.variants || []),
      optionGroups: Array.isArray(passport.optionGroups)
        ? passport.optionGroups
        : (Array.isArray(passport.options)
          ? passport.options
          : (Array.isArray(passport.option_groups)
            ? passport.option_groups
            : ui.buildProductOptionGroupsFromBatch(Number(passport.product.id || passport.product.product_id), passport.optionAssignments || [], passport.option_groups || byId))),
    };
  }

  const selectionDetails = new Map();
  function sameSelectionPassport(previous, current) {
    return Boolean(previous && current && ['product', 'ingredients', 'variants', 'options', 'optionGroups',
      'option_groups', 'optionAssignments', 'defaultConfig', 'nestedIngredients', 'units', 'unitConversions',
      'productUnitLinks', 'stock', 'availability'].every(key => previous[key] === current[key]));
  }
  async function prepareSelections(ids, { pricingOnly = false, costing = false } = {}) {
    let pending = normalizeIds(ids);
    const visited = new Set();
    do {
      await fetchPassports(pending);
      pending.forEach(id => {
        visited.add(id);
        const passport = getPassport(id);
        if (!passport?.product) throw new Error(`PRODUCT_PASSPORT_UNAVAILABLE:${id}`);
        if (!sameSelectionPassport(selectionDetails.get(id)?.passport, passport)) {
          selectionDetails.set(id, { passport: { ...passport }, details: resolveSelectionPassportDetails(passport, getRuntime()) });
        }
      });
      const relatedIds = normalizeIds(pending.flatMap(id => {
        const passport = getPassport(id), details = selectionDetails.get(id)?.details;
        const selected = new Set((passport.defaultConfig?.option_items || []).map(item => Number(item.id)));
        return [...(pricingOnly ? [] : passport.ingredients || []).map(row => row.ingredient_id),
          ...(details.optionGroups || []).filter(group => !pricingOnly || costing || (!group.is_packaging
            && Number(group.is_component ?? group.is_component_default) === 1))
            .flatMap(group => (group.items || []).filter(item => {
              if (!pricingOnly || costing) return true;
              const config = typeof item.configuration_json === 'string' ? JSON.parse(item.configuration_json) : item.configuration_json;
              return selected.has(Number(item.id)) && (config?.option_items || []).length > 0;
            })
              .map(row => row.target_product_id || row.product_id))];
      }));
      if (!pricingOnly) {
        if (relatedIds.length) await fetchPassports(relatedIds);
        return;
      }
      pending = relatedIds.filter(id => !visited.has(id));
    } while (pending.length);
  }

  function getSelection(id, selected, includePackaging = true) {
    const passport = getPassport(id);
    if (!passport?.product) return null;
    let cached = selectionDetails.get(Number(id));
    if (!sameSelectionPassport(cached?.passport, passport)) {
      cached = { passport: { ...passport }, details: resolveSelectionPassportDetails(passport, getRuntime()) };
      selectionDetails.set(Number(id), cached);
    }
    const details = cached.details;
    const configuration = JSON.parse(JSON.stringify({ ...(passport.defaultConfig || {}), ...(selected || {}) }));
    const optionGroups = details.optionGroups || [];
    const assignedGroups = new Set((passport.optionAssignments || [])
      .filter(assignment => Number(assignment.is_active ?? 1) === 1).map(assignment => Number(assignment.group_id)));
    optionGroups.forEach(group => assignedGroups.add(Number(group.id || group.group_id || group.group?.id)));
    const optionsById = new Map(optionGroups.flatMap(group => (group.items || []).map(item => [Number(item.id), { group, item }])));
    configuration.option_items = (configuration.option_items || []).filter(option => {
      if (optionsById.has(Number(option.id))) return true;
      return !Array.isArray(passport.optionAssignments) || option.group_id == null || assignedGroups.has(Number(option.group_id));
    });
    const selectedOptionIds = new Set(configuration.option_items.map(option => Number(option.id)));
    for (const [optionId, { group, item }] of optionsById) {
      if (!item.is_locked || selectedOptionIds.has(optionId) || (!includePackaging && Number(group.is_packaging) === 1)) continue;
      const current = (passport.defaultConfig?.option_items || []).find(option => Number(option.id) === optionId);
      if (!current) throw new Error(`OPTION_CONFIGURATION_UNAVAILABLE:product=${id},option=${optionId},group=${group.id || group.group_id}`);
      configuration.option_items.push(JSON.parse(JSON.stringify(current)));
    }
    configuration.option_item_ids = configuration.option_items.map(option => Number(option.id));
    const ingredients = (details.ingredients || []).map(ingredient => {
      const choice = (configuration.ingredients || []).find(row => Number(row.ingredient_id) === Number(ingredient.ingredient_id));
      const variable = ingredient.is_variable == null || Number(ingredient.is_variable) === 1;
      return { ...ingredient, ingredient_id: Number(ingredient.ingredient_id),
        ingredient_name: ingredient.ingredient_name || choice?.ingredient_name || choice?.name || '',
        qty: Number(variable ? choice?.quantity ?? choice?.qty ?? ingredient.quantity ?? 0 : ingredient.quantity ?? 0),
        qty_min: Number(variable ? ingredient.quantity_min ?? 0 : ingredient.quantity),
        qty_max: Number(variable ? ingredient.quantity_max ?? ingredient.quantity : ingredient.quantity),
        qty_step: Number(ingredient.quantity_step || 1),
        unit_label: ingredient.unit_short_title || ingredient.unit_title || ingredient.unit_code || choice?.unit_label || '',
      };
    });
    configuration.ingredients = ingredients.map(ingredient => ({
      ingredient_id: ingredient.ingredient_id, quantity: ingredient.qty,
    }));
    const group = (details.variants || []).find(row => Number(row.id || row.variant_group_id) === Number(configuration.variant_group_id)) || details.variants?.[0];
    const labels = variantGroup => (variantGroup?.values || []).map(value => {
      const label = String(value ?? '').trim(), unit = variantGroup.unit_short_title || variantGroup.unit_code || '';
      return unit && /\d$/.test(label) ? `${label} ${unit}` : label;
    });
    const mainLabels = labels(group);
    const mainIndex = Number(configuration.variant_value_index ?? group?.default_value_index ?? 0);
    const rows = [{ rowKind: 'product', sectionIndex: 0, productName: '', unitLabel: mainLabels[mainIndex] || '',
      variantValues: mainLabels, selectedVariantIndex: mainIndex, ingredients,
      hasOptions: (details.optionGroups || []).length > 0, variantGroup: group }];
    (configuration.option_items || []).forEach((option, optionIndex) => {
      const optionGroup = (details.optionGroups || []).find(row => row.items?.some(item => Number(item.id) === Number(option.id)));
      const item = optionGroup?.items?.find(row => Number(row.id) === Number(option.id));
      if (!item) return;
      const variantGroup = item.variants?.find(row => Number(row.id || row.variant_group_id) === Number(option.variant_group_id)) || item.variants?.[0];
      const variantValues = labels(variantGroup);
      const index = Number(option.variant_value_index ?? variantGroup?.default_value_index ?? 0);
      const qty = Number(option.qty ?? option.quantity ?? 1);
      const minimum = Number(item.qty_min ?? 1), maximum = Number(item.qty_max ?? 1);
      const optionPassport = getPassport(option.target_product_id || option.product_id);
      const configurableOptionIngredients = getRuntime().getConfigurableIngredients(optionPassport?.product,
        optionPassport?.ingredients || []);
      const optionIngredients = configurableOptionIngredients.map(ingredient => {
        const selected = (option.ingredients || []).find(row => Number(row.ingredient_id) === Number(ingredient.ingredient_id));
        const quantity = selected?.quantity ?? selected?.qty ?? ingredient.quantity;
        return { ...ingredient, ...selected, qty: quantity, qty_min: quantity, qty_max: quantity,
          unit_label: ingredient.unit_short_title || ingredient.unit_title || ingredient.unit_code || selected?.unit_label || '' };
      });
      rows.push({ rowKind: 'option', optionIndex, sectionIndex: 0,
        isPackaging: Number(optionGroup?.is_packaging ?? optionGroup?.group?.is_packaging) === 1,
        isLocked: Boolean(item.is_locked),
        productName: item.title || item.name || option.title || '',
        unitLabel: variantValues[index] || option.variant_label || '', variantValues, selectedVariantIndex: index,
        optionQty: qty, showQtyControls: getRuntime().getOptionGroupUiType(optionGroup) === 'multiple_item',
        canMinus: qty > minimum, canPlus: qty < maximum, minimum, maximum, variantGroup,
        ingredients: optionIngredients,
      });
    });
    return { configuration, rows: rows.filter(row => row.rowKind === 'option' || row.unitLabel || row.ingredients.length || row.hasOptions), passport };
  }

  function isPackagingOption(productId, option) {
    if (Number(option?.is_packaging) === 1) return true;
    const passport = getPassport(productId);
    return (passport?.optionGroups || passport?.options || []).some(group => Number(group.is_packaging ?? group.group?.is_packaging) === 1
      && (group.items || []).some(item => Number(item.id) === Number(option?.id)));
  }

  function getPackagingItems(productId, options, quantity = 1) {
    const groups = getPassport(productId)?.optionGroups || getPassport(productId)?.options || [];
    return getRuntime().collectPackagingItems(getRuntime().resolveOptionPackaging(options, groups).map(option => ({
      ...option, is_packaging: isPackagingOption(productId, option),
    })), quantity);
  }

  function renderPackagingDetails(productId, options, quantity = 1, { selections = null } = {}) {
    const items = Array.isArray(selections)
      ? getRuntime().collectPackagingItems(selections.flatMap(selection =>
        getPackagingItems(selection.product_id, selection.option_items || []).map(item => ({ ...item, is_packaging: true }))), quantity)
      : getPackagingItems(productId, options, quantity);
    if (!items.length) return '';
    return '<details class="shop-packaging-accordion new-order-right-cart-packaging"><summary>Упаковка</summary><div class="cart-sub-details">' +
      items.map(item => '<div class="cart-sub-detail-item">&bull; ' + getRuntime().escapeHtml(item.qty + ' ' + (item.title || item.label || item.name || '')) + '</div>').join('') + '</div></details>';
  }

  function getPackagingSelection(id, configuration, includePackaging) {
    const passport = getPassport(id);
    if (!passport) return { ...(configuration || {}) };
    const chosen = getSelection(id, configuration, includePackaging).configuration;
    if (includePackaging) return chosen;
    const groups = passport ? resolveSelectionPassportDetails(passport, getRuntime()).optionGroups : [];
    const packagingGroups = groups.filter(group => Number(group.is_packaging ?? group.group?.is_packaging) === 1);
    const packagingIds = new Set(packagingGroups.flatMap(group => (group.items || []).map(item => Number(item.id))));
    const packagingGroupIds = new Set(packagingGroups.map(group => Number(group.id || group.group?.id || group.group_id)));
    return { ...chosen, option_items: (chosen.option_items || []).filter(item => Number(item.is_packaging) !== 1
      && !packagingIds.has(Number(item.id || item.option_item_id)) && !packagingGroupIds.has(Number(item.group_id))) };
  }

  function getSelectionCost(id, configuration, parents = new Set(), includePackaging = true, respectSources = false) {
    id = Number(id);
    if (parents.has(id)) throw new Error('PRODUCT_CONFIGURATION_CYCLE');
    const passport = getPassport(id);
    if (!passport?.product) throw new Error(`PRODUCT_PASSPORT_UNAVAILABLE:${id}`);
    const ui = getRuntime(), product = passport.product;
    const chosen = getPackagingSelection(id, configuration, includePackaging);
    const group = (passport.variants || []).find(row => Number(row.id || row.variant_group_id) === Number(chosen.variant_group_id));
    const index = Number(chosen.variant_value_index ?? group?.default_value_index ?? 0);
    let cost = ui.getVariantUnitPrice({ ...product, pricing_config_json: respectSources ? product.pricing_config_json : null,
      price: respectSources && !ui.usesProductPriceSource(product, "composition") ? 0 : Number(product.cost_price || 0) },
      group ? [{ ...group, discount_tiers: [] }] : [], { selectedIndex: index });
    for (const ingredient of respectSources && !ui.usesProductPriceSource(product, "composition") ? [] : passport.ingredients || []) {
      const selected = (chosen.ingredients || []).find(row => Number(row.ingredient_id) === Number(ingredient.ingredient_id));
      if (!selected || (ingredient.is_variable != null && Number(ingredient.is_variable) !== 1)) continue;
      const selectedQuantity = Number(selected.quantity ?? selected.qty ?? ingredient.quantity);
      const baseQuantity = Number(ingredient.quantity || 0);
      if (selectedQuantity === baseQuantity) continue;
      const targetPassport = getPassport(ingredient.ingredient_id);
      const target = targetPassport?.product;
      const links = ingredient.ingredient_unit_links?.length ? ingredient.ingredient_unit_links
        : passport.editor?.relatedProductUnitLinks?.[ingredient.ingredient_id] || targetPassport?.productUnitLinks || [];
      const measure = { ...ingredient,
        ingredient_base_unit_id: target?.base_unit_id || target?.unit_id || ingredient.ingredient_base_unit_id || ingredient.ingredient_unit_id,
        ingredient_unit_links: links };
      const unitCost = Number(target?.cost_price ?? ingredient.ingredient_cost_price ?? 0)
        / Number(target?.base_qty || ingredient.ingredient_base_qty || 1);
      const current = ui.getQtyInBase(measure, selectedQuantity);
      const base = ui.getQtyInBase(measure, baseQuantity);
      if (current == null || base == null) throw new Error('INGREDIENT_UNIT_CONVERSION_UNAVAILABLE');
      cost += (current - base) * unitCost;
    }
    const rawCostConfig = product.pricing_config_json;
    const savedCostConfig = typeof rawCostConfig === 'string' ? JSON.parse(rawCostConfig) : rawCostConfig;
    let savedPackagingApplied = false;
    const nextParents = new Set(parents).add(id);
    for (const option of respectSources && !ui.usesProductPriceSource(product, "options") ? [] : chosen.option_items || []) {
      const optionGroup = (passport.optionGroups || passport.options || []).find(group => group.items?.some(item => Number(item.id) === Number(option.id)));
      const definition = optionGroup?.items?.find(item => Number(item.id) === Number(option.id));
      if (Number(optionGroup?.is_packaging) === 1 && Number(optionGroup.packaging_add_separately) !== 1 && savedCostConfig?.saved_packaging) {
        if (!savedPackagingApplied) cost += savedCostConfig.saved_packaging.cost;
        savedPackagingApplied = true;
        continue;
      }
      const optionProductId = Number(option.target_product_id || option.product_id || definition?.target_product_id);
      if (!(optionProductId > 0)) continue;
      const raw = definition?.configuration_json;
      const configured = typeof raw === 'string' ? JSON.parse(raw) : raw;
      cost += getSelectionCost(optionProductId, { ...configured, ...option }, nextParents,
        Number(optionGroup?.is_component ?? optionGroup?.is_component_default) !== 1)
        * Number(option.qty ?? option.quantity ?? 1);
    }
    return Math.max(0, cost);
  }

  function getSelectionPackagingTotals(id, configuration) {
    const passport = getPassport(Number(id));
    if (!passport?.product) throw new Error('PRODUCT_PASSPORT_UNAVAILABLE:' + id);
    const chosen = { ...(passport.defaultConfig || {}), ...(configuration || {}) };
    const totals = { price: 0, cost: 0, addSeparately: false };
    for (const option of getConfiguredSelectionOptions(id, chosen).filter(option => isPackagingOption(id, option))) {
      const targetId = Number(option.target_product_id || option.product_id);
      const qty = Number(option.qty ?? option.quantity ?? 1);
      const group = (passport.optionGroups || passport.options || []).find(group => Number(group.is_packaging) === 1
        && group.items?.some(item => Number(item.id) === Number(option.id)));
      totals.addSeparately ||= Number(group?.packaging_add_separately) === 1;
      const pricing = getRuntime().getOptionItemDisplayPricing(option, option);
      totals.price += Number(pricing.currentPrice) * qty;
      totals.cost += getSelectionCost(targetId, option, new Set(), false) * qty;
    }
    return totals;
  }

  function getTargetMarginPrice(id, configuration, includePackaging = true) {
    const product = getPassport(Number(id))?.product;
    const config = typeof product?.pricing_config_json === 'string' ? JSON.parse(product.pricing_config_json) : product?.pricing_config_json;
    if (config?.mode !== 'auto' || config.target_margin == null) return null;
    const margin = Number(config.target_margin);
    if (!Number.isFinite(margin) || margin >= 100) throw new Error('INVALID_TARGET_MARGIN');
    const passport = getPassport(Number(id));
    const chosen = getPackagingSelection(id, configuration, includePackaging);
    const group = (passport.variants || []).find(row => Number(row.id || row.variant_group_id) === Number(chosen.variant_group_id));
    const index = Number(chosen.variant_value_index ?? group?.default_value_index ?? 0);
    const factor = getRuntime().getVariantPriceFactor(product, group, index);
    const ui = getRuntime();
    const selectedOptions = ui.usesProductPriceSource(product, "options") ? getConfiguredSelectionOptions(id, chosen) : [];
    const isPackaging = option => (passport.optionGroups || passport.options || []).some(group => Number(group.is_packaging) === 1
      && group.items?.some(item => Number(item.id) === Number(option.id)));
    const packaging = selectedOptions.filter(isPackaging);
    const extras = selectedOptions.filter(option => !isPackaging(option));
    const ownPrice = ui.getVariantUnitPrice(product, group ? [group] : [], { selectedIndex: index });
    const packagingCost = config.saved_packaging?.cost ?? packaging.reduce((sum, option) => {
      const target = getProduct(option.target_product_id || option.product_id);
      if (!target) throw new Error('PRODUCT_PASSPORT_UNAVAILABLE:' + option.target_product_id);
      return sum + Number(target.cost_price || 0) * Number(option.qty ?? option.quantity ?? 1);
    }, 0);
    const separate = (passport.optionGroups || passport.options || []).some(group => Number(group.is_packaging) === 1
      && Number(group.packaging_add_separately) === 1);
    const packagingPrice = separate ? ui.getSelectedOptionItemsPricingTotals(packaging, product).currentTotal
      : packaging.length ? config.saved_packaging?.price ?? packagingCost / (1 - margin / 100) : 0;
    const ingredientState = new Map((chosen.ingredients || []).map(row => [Number(row.ingredient_id), { quantity: row.quantity ?? row.qty }]));
    const ingredientPricing = ui.calculateIngredientPricing(ui.usesProductPriceSource(product, "composition") ? passport.ingredients || [] : [], ingredientState);
    return ownPrice + packagingPrice * (separate ? 1 : factor) + ui.getSelectedOptionItemsPricingTotals(extras, product).currentTotal + ingredientPricing.currentDiff;
  }

  function getConfiguredSelectionOptions(id, chosen) {
    const passport = getPassport(Number(id));
    const details = resolveSelectionPassportDetails(passport, getRuntime());
    const ui = getRuntime();
    return (chosen.option_items || []).map(choice => {
      const item = (details.optionGroups || []).flatMap(group => group.items || []).find(row => Number(row.id) === Number(choice.id));
      if (!item) throw new Error(`OPTION_CONFIGURATION_UNAVAILABLE:product=${id},option=${choice.id},group=${choice.group_id ?? ''}`);
      const group = item.variants?.find(row => Number(row.id || row.variant_group_id) === Number(choice.variant_group_id)) || item.variants?.[0];
      const selectedIndex = Number(choice.variant_value_index ?? group?.default_value_index ?? 0);
      const optionGroup = (details.optionGroups || []).find(row => row.items?.some(value => Number(value.id) === Number(choice.id)));
      const option = { ...item, ...choice, target_product_id: item.target_product_id || item.product_id,
        variants: item.variants, configuration_json: item.configuration_json,
        is_component: !optionGroup?.is_packaging && Number(optionGroup?.is_component ?? optionGroup?.is_component_default) === 1 };
      if (group) Object.assign(option, ui.buildOptionItemVariantState(item, group, selectedIndex));
      return option;
    });
  }

  function getSelectionPresentation(id, configuration, includePackaging = true) {
    const selection = getSelection(id, getPackagingSelection(id, configuration, includePackaging), includePackaging);
    if (!selection) return null;
    const ui = getRuntime(), product = selection.passport.product;
    const details = selectionDetails.get(Number(id)).details;
    const chosen = selection.configuration;
    const variant = (details.variants || []).find(row => Number(row.id || row.variant_group_id) === Number(chosen.variant_group_id)) || details.variants?.[0];
    const index = Number(chosen.variant_value_index ?? variant?.default_value_index ?? 0);
    const variantPrice = ui.getVariantUnitPrice(product, variant ? [variant] : [], { selectedIndex: index });
    const options = getConfiguredSelectionOptions(id, chosen);
    const optionPricing = ui.getSelectedOptionItemsPricingTotals(options, product);
    const ingredientState = new Map((chosen.ingredients || []).map(row => [Number(row.ingredient_id), { quantity: row.quantity ?? row.qty }]));
    const ingredientPricing = ui.calculateIngredientPricing(ui.usesProductPriceSource(product, "composition") ? details.ingredients || [] : [], ingredientState);
    const rawConfig = product.pricing_config_json;
    const config = typeof rawConfig === 'string' ? JSON.parse(rawConfig) : rawConfig;
    if (config?.saved_packaging && config.target_margin == null && !(selection.passport.optionGroups || selection.passport.options || []).some(group => Number(group.is_packaging) === 1 && Number(group.packaging_add_separately) === 1) && ui.usesProductPriceSource(product, "options")) {
      const packaging = options.filter(option => isPackagingOption(id, option));
      if (packaging.length) {
        const current = ui.getSelectedOptionItemsPricingTotals(packaging, product);
        optionPricing.currentTotal += config.saved_packaging.price - current.currentTotal;
        optionPricing.originalComparableTotal += config.saved_packaging.price - current.originalComparableTotal;
      }
    }
    const ordinaryPrice = Math.max(variantPrice, ui.scaleProductBasePriceForCurrentUnit(product, variantPrice, Number(product.old_price || 0)))
      + optionPricing.originalComparableTotal + ingredientPricing.originalDiff;
    const marginPrice = getTargetMarginPrice(id, chosen, includePackaging);
    const unitPrice = ui.applyProductPromoPricing(product,
      marginPrice ?? variantPrice + optionPricing.currentTotal + ingredientPricing.currentDiff, marginPrice ?? ordinaryPrice);
    const discount = ui.calculateProductDiscountAmount(unitPrice, product.discount);
    const price = ui.roundPrice(Math.max(0, unitPrice - discount));
    const originalComparable = marginPrice != null
      ? marginPrice + Math.max(0, optionPricing.originalComparableTotal - optionPricing.currentTotal)
      : ordinaryPrice;
    const oldPrice = ui.roundPrice(Math.max(originalComparable, unitPrice));
    const label = selection.rows.find(row => row.rowKind === 'product')?.unitLabel || '';
    const title = ui.getCatalogProductTitle({ ...product, default_variant: { ...product.default_variant, variant_label: label } });
    return { title, price, priceText: ui.money(price), oldPrice: oldPrice > price ? oldPrice : 0,
      oldPriceText: oldPrice > price ? ui.money(oldPrice) : '' };
  }

  async function mountCombo(options) {
    await ensureDetails();
    const ids = normalizeIds((options.combo.blocks || []).flatMap(block => (block.products || []).map(product => product.product_id)));
    await fetchPassports(ids);
    if (options.isCurrent && !options.isCurrent()) return;
    currentOptions = options;
    const ui = getRuntime();
    const warm = new Map(), resolved = new Map();
    const state = { productCache: ui.state.productCache, get cart() { return options.cartContext.getItems(); } };
    const context = Object.create(ui);
    Object.defineProperties(context, {
      state: { value: state },
      getSharedShopProductRuntime: { value: () => ui },
      comboDiscountedPrice: { value: options.discountPrice },
      getComboBlockPreviewCacheKey: { value: (block, discount) => JSON.stringify([block, discount]) },
      getSharedComboBlockPreviewResolved: { value: key => resolved.get(key) },
      setSharedComboBlockPreviewResolved: { value: (key, value) => resolved.set(key, value) },
      getSharedComboBlockPreviewWarm: { value: key => warm.get(key) },
      setSharedComboBlockPreviewWarm: { value: (key, value) => warm.set(key, value) },
      comboBlockPreviewWarmCache: { value: warm },
      preloadProductDetailsConfigBatch: { value: fetchPassports },
      preloadProductPassportsBatch: { value: fetchPassports },
      resolveCartOptionPackaging: { value: window.SharedProductDetails.resolveSelectionOptionPackaging },
      getCartOptionGroupsByItemId: { value: id => {
        const groups = resolveSelectionPassportDetails(getPassport(id), ui).optionGroups;
        return new Map(groups.flatMap(group => (group.items || []).map(item => [Number(item.id), group])));
      } },
      formatOptionLineForOrder: { value: option => [option.variant_label || (Number(option.qty || 1) + " \u0448\u0442"), option.title || option.name || option.label].filter(Boolean).join(" ") },
      createCartPackagingAccordion: { value: (id, items, qty, config = {}) => {
        const element = document.createElement("details");
        const update = count => {
          const template = document.createElement("template");
          template.innerHTML = renderPackagingDetails(id, items, count, config);
          const details = template.content.firstElementChild;
          element.hidden = !details;
          if (details) { element.className = details.className + " cart-packaging-accordion"; element.replaceChildren(...details.childNodes); }
          else element.replaceChildren();
        };
        update(qty);
        return { element, update };
      } },
      mountProductDetails: { value: child => mount({ ...child, cartContext: options.cartContext, presentation: true, showIngredientControls: false }) },
    });
    return ui.renderComboDetailsInto(options.container, options.combo, options, context);
  }

  async function mount(options = {}) {
    const id = Number(options.productId || options.product?.id || 0);
    if (!(id > 0) || !options.container) throw new Error("INVALID_PRODUCT_DETAILS_TARGET");
    if (options.passports) prepare(options.passports);
    await Promise.all([ensureDetails(), fetchPassports([id])]);
    if (options.isCurrent && !options.isCurrent()) return null;
    currentOptions = options;
    const native = document.body.classList.contains("page-shop") && typeof window.getSharedShopProductRuntime === "function";
    const renderer = native ? window.getSharedShopProductRuntime() : getRuntime();
    let target = options.container;
    if ((!native || options.mode === "subscription") && !options.presentation) {
      const previous = createSurface(options.container, "shared-product-details-root");
      target = document.createElement("div");
      target.className = "shared-product-details-root";
      previous.replaceWith(target);
      if (options.mode === "admin-order" || options.mode === "selection") target.classList.add("shared-product-details-root--admin-order");
    }
    const product = options.product || getProduct(id);
    await renderer.renderProductDetailsInto(target, product, {
      ...options, mode: native ? options.mode : (options.mode || "subscription"),
      prefillItem: options.initialValue || options.prefillItem || null,
      readOnly: options.mode === "readonly" || options.readOnly === true,
    });
    return { productId: id, product };
  }

  function prepare(passports) {
    if (!source.getPassport) Object.entries(passports || {}).forEach(([id, passport]) => passportPayloads.set(Number(id), passport));
  }

  async function getSummaries(productIds = []) {
  await fetchPassports(productIds);
    const ui = nativeRuntime() || getRuntime();
    const ids = normalizeIds(productIds);
  const entries = await Promise.all(ids.map(async (productId) => {
    const passport = typeof ui.getProductPassport === "function" ? ui.getProductPassport(productId) : null;
    const product = passport?.product || ui.state.productCache.get(productId) || null;
    if (!product) return [productId, null];
    const config = passport?.defaultConfig && typeof passport.defaultConfig === "object"
      ? passport.defaultConfig
      : buildImmediateUpsellDefaults(product);
    const variantLabel = ui.str(config?.variant_label || product?.default_variant?.variant_label || "").trim();
    const title = [variantLabel, ui.str(product?.name || product?.title || "").trim()].filter(Boolean).join(" ");
    const lines = [
      ...(Array.isArray(config?.ingredients) ? config.ingredients.map(ui.formatIngredientLineForOrder) : []),
      ...(Array.isArray(config?.option_items) ? config.option_items.filter(option => !isPackagingOption(productId, option)).map((option) => {
        const title = ui.str(option?.title || option?.name || "").trim();
        const variantLabel = ui.str(option?.variant_label || "").trim();
        if (variantLabel) return `${variantLabel} ${title}`;
        const qty = Math.max(1, Number(option?.qty || option?.quantity || 1));
        return qty > 1 ? `${qty} шт ${title}` : title;
      }) : []),
    ].map((line) => ui.str(line || "").trim()).filter(Boolean);
    const price = Number(await ui.calculateDefaultPrice(product)) || 0;
    let oldPrice = 0;
    if (product?.discount && Number(product?.original_price || 0) > price) {
      oldPrice = Number(product.original_price || 0);
    } else {
      const scaledOld = ui.scaleProductBasePriceForCurrentUnit(product, price, Number(product?.old_price || 0));
      if (scaledOld > price) oldPrice = scaledOld;
    }
    const discountPercent = oldPrice > price && oldPrice > 0
      ? Math.round(((oldPrice - price) / oldPrice) * 100)
      : 0;
    return [productId, { productId, title, lines, price, oldPrice, discountPercent }];
  }));
  return Object.fromEntries(entries.filter(([, summary]) => summary));
}

  window.SharedProductDetails = Object.freeze({
    configure(options) { source = options || {}; },
    retainPaidAutoAddItem: item => getRuntime().retainPaidAutoAddItem(item),
    getAutoAddConfigurationKey: item => getRuntime().getAutoAddConfigurationKey(item),
    getSelectionPackagingTotals, normalizePriceRoundingSettings, mount, mountCombo, open, prepare, ensureOverlay, renderCompositionRow, prepareSelections, getSelection, getSelectionPresentation, getConfiguredSelectionOptions, ensureDetails, preload: ensureDetails,
    prefetch: fetchPassports, getSummaries,
    getOptionItemDisplayPricing: (item, variant, includePackaging = true) => {
      const ui = getRuntime();
      if (includePackaging || item?.price_mode === "fixed") return ui.getOptionItemDisplayPricing(item, variant);
      const id = Number(item?.target_product_id || item?.product_id || 0);
      const raw = item.configuration_json;
      const configuration = typeof raw === "string" ? JSON.parse(raw) : raw;
      const chosen = { ...configuration };
      if (variant?.variant_group_id != null) chosen.variant_group_id = variant.variant_group_id;
      if (variant?.variant_value_index != null) chosen.variant_value_index = variant.variant_value_index;
      const target = getProduct(id);
      if (target) {
        const group = (item.variants || []).find(group => Number(group.id || group.variant_group_id) === Number(chosen.variant_group_id)) || item.variants?.[0];
        const index = Number(chosen.variant_value_index ?? group?.default_value_index ?? 0);
        const base = ui.getVariantUnitPrice(target, group ? [group] : [], { selectedIndex: index }) + Number(configuration?.ingredient_price_diff || 0);
        const oldBase = ui.getVariantUnitPrice({ ...target, price: Math.max(Number(target.old_price || 0), Number(target.price || 0)) }, group ? [group] : [], { selectedIndex: index });
        const beforeDiscount = ui.applyProductPromoPricing(target, base, Math.max(base, oldBase));
        const discount = ui.calculateProductDiscountAmount(beforeDiscount, target.discount);
        const delta = item.price_mode === "delta" ? Number(item.price_value || 0) : 0;
        const currentPrice = ui.roundPrice(Math.max(0, beforeDiscount - discount + delta));
        const originalPrice = ui.roundPrice(Math.max(base, oldBase) + delta);
        const showOld = originalPrice > currentPrice;
        return { currentPrice, originalPrice: showOld ? originalPrice : 0, showOld,
          badgeText: showOld ? ui.getDiscountBadgeTextForPricePair(currentPrice, originalPrice) : "" };
      }
      const presentation = getSelectionPresentation(id, chosen, false);
      if (!presentation) throw new Error(`PRODUCT_PASSPORT_UNAVAILABLE:${id}`);
      const delta = item.price_mode === "delta" ? Number(item.price_value || 0) : 0;
      const currentPrice = ui.roundPrice(Math.max(0, presentation.price + delta));
      const originalPrice = presentation.oldPrice > 0 ? ui.roundPrice(presentation.oldPrice + delta) : 0;
      const showOld = originalPrice > currentPrice;
      return { currentPrice, originalPrice: showOld ? originalPrice : 0, showOld,
        badgeText: showOld ? ui.getDiscountBadgeTextForPricePair(currentPrice, originalPrice) : "" };
    },
    getSelectionCost, getTargetMarginPrice,
    getVariantPriceFactor: (product, group, index) => getRuntime().getVariantPriceFactor(product, group, index),
    getOptionPackagingPricing: option => getRuntime().getOptionPackagingPricing(option),
    isPackagingOption, getPackagingItems, renderPackagingDetails,
    resolveSelectionOptionPackaging: (id, options) => getRuntime().resolveOptionPackaging(options,
      getPassport(id)?.optionGroups || getPassport(id)?.options || [],
      (definition, option) => window.SharedProductDetails.getOptionItemDisplayPricing({ ...definition, ...option,
        configuration_json: definition.configuration_json, is_component: true }, option, false).currentPrice),
    applyProductPromoPricing: (product, current, original) => getRuntime().applyProductPromoPricing(product, current, original),
    getConfiguredBasePrice: (product, group, index) => getRuntime().getVariantUnitPrice({ ...product, pricing_config_json: null }, group ? [group] : [], { selectedIndex: index }),
    getPassport: async id => { await fetchPassports([id]); return getPassport(id); },
    getPreorderDescription: (product, configuration, preorderContext) => getRuntime().getProductPreorderDescription(product, configuration, preorderContext),
    getPreorderInfo: (product, configuration) => getRuntime().getProductPreorderInfo(product, configuration),
    getPreorderProducts: (product, configuration) => getRuntime().getProductPreorderProducts(product, configuration),
    getPreorderWeekdaysHtml: weekdays => getRuntime().getPreorderWeekdaysHtml(weekdays),
    createCatalogSurface: host => createSurface(host, "shared-product-catalog"),
    createCard: (product, context) => getRuntime().createCatalogProductCard(product, context),
    createComboCard: (combo, context) => getRuntime().createCatalogComboCard(combo, context),
    createComboProductRow: options => getRuntime().createComboProductRow(options),
    createComboPickerFooter: options => getRuntime().createComboPickerFooter(options),
    getConfigurationLabel: (product, { showIngredientControls = true } = {}) => {
      const passport = getPassport(product?.id);
      return getRuntime().getCatalogMediaPillLabel({ ...product, ...passport?.product,
        options: passport?.optionGroups || passport?.options || product?.options, variants: passport?.variants || product?.variants,
      }, true, 0, { configurationOnly: true, showIngredientControls });
    },
    syncCard: (card, product, qty, context) => getRuntime().applyCardState(card, product, qty, null, context),
  });
})();

// Shared implementation used by the storefront and administrative order entry.
SharedProductRuntime.register(function (runtime) {
  "use strict";

function buildProductDetailsContent(
  product,
  optionGroups,
  selectionState,
  ingredients,
  ingredientState,
  variants,
  variantState,
  {
    onBack,
    mode,
    onSelectionChange,
    onIngredientChange,
    onVariantChange,
    canSelectVariantIndex = null,
    canDraftMutationApply = null,
    qtyPill,
    onQtyMinus,
    onQtyPlus,
    onQtyCenterClick,
    setDefaultVariantForOptionItem = () => {},
    guardDraftMutation = null,
    getQuantity = () => 1,
    groupPackaging = false,
    presentation = false,
    showIngredientControls = true,
    expandOptions = false,
    getPreorderConfiguration = () => null,
  } = {}
) {
  const wrap = document.createElement("div");
  wrap.className = "shop-pd";

  const scroll = document.createElement("div");
  scroll.className = "shop-pd-scroll";

  const isStorefront = presentation || document.body?.matches(".page-shop");
  const usePackagingAccordion = isStorefront || groupPackaging;
  const canShowProductField = (key) => !isStorefront || product?.[key] == null || Number(product[key]) === 1;
  let refreshPackaging = () => {};

  function formatProductNutritionValue(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return "0";
    const rounded = Math.round(num * 100) / 100;
    return String(rounded).replace(".", ",");
  }

  function readProductNutritionNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const num = Number(String(value).replace(",", "."));
    return Number.isFinite(num) ? num : null;
  }

  function calcProductNutritionKcal(values) {
    const protein = readProductNutritionNumber(values?.protein);
    const fat = readProductNutritionNumber(values?.fat);
    const carbs = readProductNutritionNumber(values?.carbs);
    if (protein == null || fat == null || carbs == null) return null;
    return Math.round((protein * 4 + fat * 9 + carbs * 4) * 100) / 100;
  }

  function normalizeProductNutrition(values) {
    const protein = readProductNutritionNumber(values?.protein);
    const fat = readProductNutritionNumber(values?.fat);
    const carbs = readProductNutritionNumber(values?.carbs);
    const kcal = readProductNutritionNumber(values?.kcal);
    return {
      kcal: kcal != null ? kcal : calcProductNutritionKcal({ protein, fat, carbs }),
      protein,
      fat,
      carbs,
    };
  }

  function addNutritionPortion(target, source, grams, multiplier = 1) {
    const nutrition = normalizeProductNutrition(source);
    const qtyGrams = Number(grams);
    const qtyMultiplier = Number(multiplier || 1);
    if (!Number.isFinite(qtyGrams) || qtyGrams === 0 || !Number.isFinite(qtyMultiplier) || qtyMultiplier <= 0) return 0;
    ["protein", "fat", "carbs"].forEach((key) => {
      const value = nutrition[key];
      if (value != null) target[key] += value * qtyGrams / 100 * qtyMultiplier;
    });
    return qtyGrams * qtyMultiplier;
  }

  function addNutritionValues(target, source, multiplier = 1) {
    const nutrition = normalizeProductNutrition(source);
    const qtyMultiplier = Number(multiplier || 1);
    if (!Number.isFinite(qtyMultiplier) || qtyMultiplier <= 0) return;
    ["protein", "fat", "carbs"].forEach((key) => {
      const value = nutrition[key];
      if (value != null) target[key] += value * qtyMultiplier;
    });
  }

  function cloneNutritionTotals(values = {}) {
    const nutrition = normalizeProductNutrition(values);
    return {
      protein: nutrition.protein != null ? nutrition.protein : 0,
      fat: nutrition.fat != null ? nutrition.fat : 0,
      carbs: nutrition.carbs != null ? nutrition.carbs : 0,
    };
  }

  function nutritionPer100FromTotals(totals, grams) {
    const qtyGrams = readProductNutritionNumber(grams);
    if (qtyGrams == null || qtyGrams <= 0) return null;
    return normalizeProductNutrition({
      protein: Number(totals?.protein || 0) / qtyGrams * 100,
      fat: Number(totals?.fat || 0) / qtyGrams * 100,
      carbs: Number(totals?.carbs || 0) / qtyGrams * 100,
    });
  }

  function parseProductNutritionVariantValue(value) {
    const match = String(value ?? "").replace(",", ".").match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : NaN;
  }

  function getSelectedVariantGrams(variantGroups, stateEntry, sourceProduct) {
    const groups = Array.isArray(variantGroups) ? variantGroups : [];
    const group = groups.find(row => Number(row.id || row.variant_group_id) === Number(stateEntry?.variant_group_id)) || groups[0];
    const idx = Number(stateEntry?.selectedIndex ?? stateEntry?.variant_value_index ?? group?.default_value_index);
    const values = Array.isArray(group?.values) ? group.values : [];
    if (!group || !Number.isFinite(idx) || idx < 0 || idx >= values.length) return null;
    const value = parseProductNutritionVariantValue(values[idx]);
    const baseQty = Number(sourceProduct?.base_qty ?? sourceProduct?.product_base_qty);
    const baseUnit = Number(sourceProduct?.base_unit_id ?? sourceProduct?.product_base_unit_id);
    const baseGrams = getProductBaseNutritionGrams(sourceProduct);
    const factor = readProductNutritionNumber(group.unit_to_grams_factor)
      ?? (baseUnit > 0 && Number(group.unit_id) === baseUnit && baseQty > 0 && baseGrams > 0 ? baseGrams / baseQty : null);
    if (!Number.isFinite(value) || value <= 0 || factor == null || factor <= 0) return null;
    return value * factor;
  }

  function getProductBaseNutritionGrams(sourceProduct) {
    return readProductNutritionNumber(sourceProduct?.base_qty_grams ?? sourceProduct?.nutrition_portion_grams);
  }

  function addConfiguredProductNutrition(target, sourceProduct, sourceVariants, sourceVariantState, multiplier = 1) {
    const selectedGrams = getSelectedVariantGrams(sourceVariants, sourceVariantState, sourceProduct);
    const baseGrams = getProductBaseNutritionGrams(sourceProduct);
    const grams = selectedGrams != null ? selectedGrams : baseGrams;
    const per100 = sourceProduct?.nutrition_per_100g && typeof sourceProduct.nutrition_per_100g === "object"
      ? sourceProduct.nutrition_per_100g
      : null;
    const portion = sourceProduct?.nutrition_per_portion && typeof sourceProduct.nutrition_per_portion === "object"
      ? sourceProduct.nutrition_per_portion
      : null;
    const qtyMultiplier = Number(multiplier || 1);
    if (grams != null && per100) {
      return addNutritionPortion(target, per100, grams, qtyMultiplier);
    }
    if (portion) {
      addNutritionValues(target, portion, qtyMultiplier);
      return baseGrams != null ? baseGrams * qtyMultiplier : 0;
    }
    return 0;
  }

  function getCurrentProductNutritionTotals() {
    const totals = { protein: 0, fat: 0, carbs: 0 };
    let totalGrams = 0;
    const activeIngredients = Array.isArray(ingredients) ? ingredients : [];
    const hasCompleteNutrition = source => !source?.nutrition_incomplete
      && ["protein", "fat", "carbs"].every(key => readProductNutritionNumber(source?.nutrition_per_100g?.[key]) != null);
    const selectedOptions = runtime.collectSelectedOptionItems(optionGroups, selectionState).filter(item => !item.is_packaging);
    const hasOwnPortion = !selectedOptions.length || activeIngredients.length > 0
      || (runtime.getProductPassport?.(Number(product?.id))?.ingredients?.length > 0)
      || getProductBaseNutritionGrams(product) > 0 || variants?.length > 0
      || ["protein", "fat", "carbs"].some(key => readProductNutritionNumber(product?.nutrition_per_100g?.[key]) != null);
    let complete = !hasOwnPortion || hasCompleteNutrition(product);
    if (activeIngredients.length) {
      const basePortion = product?.nutrition_per_portion && typeof product.nutrition_per_portion === "object"
        ? product.nutrition_per_portion
        : null;
      const recipeTotals = basePortion
        ? cloneNutritionTotals(basePortion)
        : { protein: 0, fat: 0, carbs: 0 };
      let recipeGrams = getProductBaseNutritionGrams(product) || 0;
      activeIngredients.forEach((ing) => {
        const ingId = Number(ing.ingredient_id || 0);
        const stateEntry = ingredientState?.get(ingId);
        const qty = stateEntry && stateEntry.quantity !== undefined ? Number(stateEntry.quantity) : Number(ing.quantity ?? 1);
        const baseQty = Number(ing.quantity ?? 1);
        const calcQty = basePortion ? qty - baseQty : qty;
        const unitToGrams = readProductNutritionNumber(ing.unit_to_grams_factor);
        if (qty > 0 && (!hasCompleteNutrition(ing) || !(unitToGrams > 0))) complete = false;
        const diffGrams = unitToGrams != null ? calcQty * unitToGrams : null;
        recipeGrams += addNutritionPortion(recipeTotals, ing.nutrition_per_100g, diffGrams);
      });
      const recipePer100 = nutritionPer100FromTotals(recipeTotals, recipeGrams);
      const selectedVariantGrams = getSelectedVariantGrams(variants, variantState, product);
      if (variants?.length && selectedVariantGrams == null) complete = false;
      const selectedGrams = selectedVariantGrams != null ? selectedVariantGrams : recipeGrams;
      if (recipePer100 && selectedGrams > 0) {
        totalGrams += addNutritionPortion(totals, recipePer100, selectedGrams);
      } else {
        addNutritionValues(totals, recipeTotals);
        totalGrams += recipeGrams;
      }
    } else if (hasOwnPortion) {
      if (variants?.length && getSelectedVariantGrams(variants, variantState, product) == null) complete = false;
      totalGrams += addConfiguredProductNutrition(totals, product, variants, variantState);
    }

    selectedOptions.forEach((item) => {
      const itemQty = Number(item.qty || 1) || 1;
      const grams = addConfiguredProductNutrition(totals, item, item.variants, item, itemQty);
      if (!hasCompleteNutrition(item) || !(grams > 0)
        || (item.variants?.length && getSelectedVariantGrams(item.variants, item, item) == null)) complete = false;
      totalGrams += grams;
    });

    totals.kcal = calcProductNutritionKcal(totals);
    return { totals, totalGrams, complete };
  }

  let nutritionMode = "per100";
  let refreshNutritionCard = () => {};

  function appendProductNutritionCard() {
    const nutrition = product?.nutrition_per_100g && typeof product.nutrition_per_100g === "object"
      ? product.nutrition_per_100g
      : {};

    const card = document.createElement("div");
    card.className = "shop-pd-nutrition-card";
    card.innerHTML = `
      <div class="shop-pd-nutrition-head">
        <div>
          <div class="shop-pd-nutrition-title">КБЖУ</div>
          <div class="shop-pd-nutrition-subtitle" data-nutrition-subtitle>Значения на 100 г</div>
        </div>
        <div class="shop-pd-nutrition-actions" role="group" aria-label="Режим КБЖУ">
          <button class="shop-pd-nutrition-mode is-active" type="button" data-nutrition-mode="per100">100 г</button>
          <button class="shop-pd-nutrition-mode" type="button" data-nutrition-mode="portion">Порция</button>
        </div>
      </div>
      <div class="shop-pd-nutrition-grid">
        <div class="shop-pd-nutrition-cell"><span>Ккал</span><strong data-nutrition-value="kcal">${runtime.escapeHtml(formatProductNutritionValue(nutrition.kcal))}</strong></div>
        <div class="shop-pd-nutrition-cell"><span>Белки</span><strong data-nutrition-value="protein">${runtime.escapeHtml(formatProductNutritionValue(nutrition.protein))}</strong></div>
        <div class="shop-pd-nutrition-cell"><span>Жиры</span><strong data-nutrition-value="fat">${runtime.escapeHtml(formatProductNutritionValue(nutrition.fat))}</strong></div>
        <div class="shop-pd-nutrition-cell"><span>Углеводы</span><strong data-nutrition-value="carbs">${runtime.escapeHtml(formatProductNutritionValue(nutrition.carbs))}</strong></div>
      </div>
    `;
    const subtitle = card.querySelector("[data-nutrition-subtitle]");
    const valueEls = {
      kcal: card.querySelector('[data-nutrition-value="kcal"]'),
      protein: card.querySelector('[data-nutrition-value="protein"]'),
      fat: card.querySelector('[data-nutrition-value="fat"]'),
      carbs: card.querySelector('[data-nutrition-value="carbs"]'),
    };
    refreshNutritionCard = () => {
      const current = getCurrentProductNutritionTotals();
      card.hidden = !current.complete || !(current.totalGrams > 0);
      if (card.hidden) return;
      const values = nutritionMode === "portion"
        ? current.totals
        : (
            current.totalGrams > 0
              ? normalizeProductNutrition({
                  protein: current.totals.protein / current.totalGrams * 100,
                  fat: current.totals.fat / current.totalGrams * 100,
                  carbs: current.totals.carbs / current.totalGrams * 100,
                })
              : nutrition
          );
      if (subtitle) subtitle.textContent = nutritionMode === "portion" ? "Значения на порцию" : "Значения на 100 г";
      Object.keys(valueEls).forEach((key) => {
        if (valueEls[key]) valueEls[key].textContent = formatProductNutritionValue(values[key]);
      });
      card.querySelectorAll("[data-nutrition-mode]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.nutritionMode === nutritionMode);
      });
    };
    card.querySelectorAll("[data-nutrition-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        nutritionMode = btn.dataset.nutritionMode === "portion" ? "portion" : "per100";
        refreshNutritionCard();
      });
    });
    scroll.appendChild(card);
    refreshNutritionCard();
  }

  function appendProductDescriptionCard() {
    if (!canShowProductField("show_description")) return;
    const text = runtime.str(product?.description || "").trim();
    if (!text) return;

    const card = document.createElement("div");
    card.className = "shop-pd-info-card shop-pd-description-card";
    const title = document.createElement("div");
    title.className = "shop-pd-info-card-title";
    title.textContent = "Описание";
    const body = document.createElement("div");
    body.className = "shop-pd-info-card-body";
    body.textContent = text;
    card.appendChild(title);
    card.appendChild(body);
    scroll.appendChild(card);
  }

  function appendProductClientCompositionCard() {
    if (isStorefront) return;
    if (product?.blocks_config?.ingredients !== true || !canShowProductField("show_client_composition")) return;
    const text = runtime.str(product?.client_composition || "").trim();
    if (!text) return;

    const card = document.createElement("div");
    card.className = "shop-pd-info-card shop-pd-composition-card";
    const title = document.createElement("div");
    title.className = "shop-pd-info-card-title";
    title.textContent = "Состав";
    const body = document.createElement("div");
    body.className = "shop-pd-info-card-body";
    const passport = runtime.getProductPassport?.(Number(product?.id));
    const subcompositions = new Map();
    for (const ingredient of passport?.ingredients || []) {
      const id = Number(ingredient.ingredient_id);
      const rows = passport.nestedIngredients?.[id] || runtime.getProductPassport?.(id)?.ingredients || [];
      const composition = rows.map(row => row.ingredient_name).filter(Boolean).join(", ");
      if (composition) subcompositions.set(runtime.str(ingredient.ingredient_name).trim().toLowerCase(), composition);
    }
    const popover = document.createElement("div");
    popover.className = "shop-pd-composition-popover";
    popover.hidden = true;
    let activeButton = null;
    const closePopover = () => {
      activeButton?.setAttribute("aria-expanded", "false");
      activeButton = null;
      popover.hidden = true;
    };
    for (const part of text.split(/([,;\n])/)) {
      const composition = subcompositions.get(part.trim().toLowerCase());
      if (!composition) {
        body.append(part);
        continue;
      }
      body.append(part.trimEnd());
      const button = document.createElement("button");
      button.type = "button";
      button.className = "shop-pd-composition-info";
      button.setAttribute("aria-label", "Посмотреть состав: " + part.trim());
      button.setAttribute("aria-expanded", "false");
      button.innerHTML = '<i class="fas fa-info-circle" aria-hidden="true"></i>';
      button.addEventListener("click", () => {
        const wasOpen = activeButton === button;
        closePopover();
        if (wasOpen) return;
        activeButton = button;
        button.setAttribute("aria-expanded", "true");
        popover.textContent = "Состав: " + composition;
        popover.style.top = `${button.getBoundingClientRect().bottom - card.getBoundingClientRect().top + 4}px`;
        popover.hidden = false;
        button.focus({ preventScroll: true });
      });
      button.addEventListener("blur", closePopover);
      button.addEventListener("keydown", event => {
        if (event.key === "Escape" && activeButton) {
          event.stopPropagation();
          closePopover();
        }
      });
      body.append(button, part.match(/\s*$/)[0]);
    }
    card.appendChild(title);
    card.appendChild(body);
    card.appendChild(popover);
    scroll.appendChild(card);
  }

  // Умный скролл: при раскрытии секций (например, опций) доскролливаем так,
  // чтобы блок оказался сразу под хедером на мобильных.
  function smartScrollIntoView(targetEl) {
    try {
      if (!targetEl || !scroll) return;

      // Только мобильный режим — на десктопе и так всё видно.
      if (!window.matchMedia || !window.matchMedia("(max-width: 768px)").matches) {
        return;
      }

      const header = document.querySelector("header");
      let offset = 0;
      if (header) {
        const headerRect = header.getBoundingClientRect();
        const headerH =
          headerRect.height ||
          header.offsetHeight ||
          parseFloat(getComputedStyle(header).height) ||
          0;
        // Немного запаса под хедером
        offset = headerH + 8;
      }

      const scrollRect = scroll.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();

      // Положение верха блока относительно начала скролл-контейнера
      const currentTop = targetRect.top - scrollRect.top;
      const desiredTop = offset;
      const delta = currentTop - desiredTop;

      // Если и так почти на месте — ничего не делаем
      if (Math.abs(delta) < 4) return;

      scroll.scrollBy({
        top: delta,
        behavior: "smooth",
      });
    } catch {
      // В случае ошибки просто не скроллим, чтобы не ломать UX
    }
  }

  // Плавное открытие/закрытие списка (аккордеон по высоте),
  // чтобы не было резких "схлопываний"
  function slideDown(listEl, duration = 180) {
    if (!listEl) return;
    listEl.classList.remove("hidden");
    listEl.style.overflow = "hidden";
    listEl.style.maxHeight = "0px";

    // Следующий кадр — анимируем до полной высоты
    const run = () => {
      const full = listEl.scrollHeight || 0;
      listEl.style.transition = `max-height ${duration}ms ease`;
      listEl.style.maxHeight = `${full}px`;
    };
    if (window.requestAnimationFrame) {
      requestAnimationFrame(run);
    } else {
      run();
    }

    const onEnd = () => {
      listEl.style.maxHeight = "";
      listEl.style.overflow = "";
      listEl.style.transition = "";
      listEl.removeEventListener("transitionend", onEnd);
    };
    listEl.addEventListener("transitionend", onEnd);
  }

  function slideUp(listEl, duration = 180, afterHide) {
    if (!listEl) {
      if (typeof afterHide === "function") afterHide();
      return;
    }
    const full = listEl.scrollHeight || 0;
    listEl.style.overflow = "hidden";
    listEl.style.maxHeight = `${full}px`;
    listEl.style.transition = `max-height ${duration}ms ease`;

    // Следующий кадр — анимируем до 0
    const run = () => {
      listEl.style.maxHeight = "0px";
    };
    if (window.requestAnimationFrame) {
      requestAnimationFrame(run);
    } else {
      run();
    }

    const onEnd = () => {
      listEl.classList.add("hidden");
      listEl.style.maxHeight = "";
      listEl.style.overflow = "";
      listEl.style.transition = "";
      listEl.removeEventListener("transitionend", onEnd);
      if (typeof afterHide === "function") afterHide();
    };
    listEl.addEventListener("transitionend", onEnd);
  }

  function setOptionVariantAccordionState(accordionEl, open, duration = 220) {
    if (!accordionEl) return;
    const willOpen = !!open;
    const OPEN_PADDING_TOP_PX = 8;
    const OPEN_MARGIN_TOP_PX = 8;
    const OPEN_BORDER_TOP_WIDTH_PX = 1;
    const currentTeardown = accordionEl.__variantAccordionTeardown;
    if (typeof currentTeardown === "function") {
      try { currentTeardown(); } catch {}
      accordionEl.__variantAccordionTeardown = null;
    }

    if (willOpen) {
      accordionEl.classList.add("is-open");
      accordionEl.style.display = "block";
      const full = accordionEl.scrollHeight || 0;
      accordionEl.style.overflow = "hidden";
      accordionEl.style.maxHeight = "0px";
      accordionEl.style.opacity = "0";
      accordionEl.style.paddingTop = "0px";
      accordionEl.style.marginTop = "0px";
      accordionEl.style.borderTopWidth = "0px";
      accordionEl.style.transition = `max-height ${duration}ms ease, opacity ${duration}ms ease, padding-top ${duration}ms ease, margin-top ${duration}ms ease, border-top-width ${duration}ms ease`;
      const run = () => {
        const target = accordionEl.scrollHeight || full;
        accordionEl.style.maxHeight = `${target}px`;
        accordionEl.style.opacity = "1";
        accordionEl.style.paddingTop = `${OPEN_PADDING_TOP_PX}px`;
        accordionEl.style.marginTop = `${OPEN_MARGIN_TOP_PX}px`;
        accordionEl.style.borderTopWidth = `${OPEN_BORDER_TOP_WIDTH_PX}px`;
      };
      if (window.requestAnimationFrame) requestAnimationFrame(run);
      else run();
      const onEnd = () => {
        accordionEl.style.maxHeight = "";
        accordionEl.style.overflow = "";
        accordionEl.style.transition = "";
        accordionEl.removeEventListener("transitionend", onEnd);
        accordionEl.__variantAccordionTeardown = null;
      };
      accordionEl.__variantAccordionTeardown = onEnd;
      accordionEl.addEventListener("transitionend", onEnd);
      return;
    }

    if (!accordionEl.classList.contains("is-open")) {
      accordionEl.style.display = "none";
      return;
    }
    const full = accordionEl.scrollHeight || 0;
    accordionEl.style.display = "block";
    accordionEl.style.overflow = "hidden";
    accordionEl.style.maxHeight = `${full}px`;
    accordionEl.style.opacity = "1";
    const computed = window.getComputedStyle(accordionEl);
    accordionEl.style.paddingTop = computed.paddingTop || `${OPEN_PADDING_TOP_PX}px`;
    accordionEl.style.marginTop = computed.marginTop || `${OPEN_MARGIN_TOP_PX}px`;
    accordionEl.style.borderTopWidth = computed.borderTopWidth || `${OPEN_BORDER_TOP_WIDTH_PX}px`;
    accordionEl.style.transition = `max-height ${duration}ms ease, opacity ${duration}ms ease, padding-top ${duration}ms ease, margin-top ${duration}ms ease, border-top-width ${duration}ms ease`;
    const run = () => {
      accordionEl.style.maxHeight = "0px";
      accordionEl.style.opacity = "0";
      accordionEl.style.paddingTop = "0px";
      accordionEl.style.marginTop = "0px";
      accordionEl.style.borderTopWidth = "0px";
    };
    if (window.requestAnimationFrame) requestAnimationFrame(run);
    else run();
    const onEnd = () => {
      accordionEl.classList.remove("is-open");
      accordionEl.style.display = "none";
      accordionEl.style.maxHeight = "";
      accordionEl.style.opacity = "";
      accordionEl.style.paddingTop = "";
      accordionEl.style.marginTop = "";
      accordionEl.style.borderTopWidth = "";
      accordionEl.style.overflow = "";
      accordionEl.style.transition = "";
      accordionEl.removeEventListener("transitionend", onEnd);
      accordionEl.__variantAccordionTeardown = null;
    };
    accordionEl.__variantAccordionTeardown = onEnd;
    accordionEl.addEventListener("transitionend", onEnd);
  }

  /* ================= HERO (ФОТО + СТРЕЛКИ DESKTOP + СВАЙП MOBILE + DOTS) ================= */

  const photos = runtime.safePhotos(product);
  let activeIndex = 0;

  const hero = document.createElement("div");
  hero.className = "shop-product-hero";

  const media = document.createElement("div");
  media.className = "shop-product-hero-media";

  const img = runtime.createOptimizedImage(photos[0] || "/static/img/placeholder.png", {
    type: 'product-hero',
    className: 'shop-product-hero-image',
    alt: '',
    priority: true,
  });
  img.style.objectFit = "cover";
  media.appendChild(img);
  const preorderBadge = document.createElement("span");
  preorderBadge.className = "sp-media-pill is-preorder hidden";
  media.appendChild(preorderBadge);
  const bogoBadge = typeof runtime.createCatalogBuyXGetYBadge === "function"
    ? runtime.createCatalogBuyXGetYBadge(product)
    : null;
  if (bogoBadge) {
    bogoBadge.classList.add("shop-product-hero-bogo-badge");
    media.appendChild(bogoBadge);
  }

  hero.appendChild(media);

  let dots = null;

  function setActive(nextIndex) {
    if (!photos.length) return;

    const len = photos.length;
    let i = Number(nextIndex);

    if (!Number.isFinite(i)) i = 0;
    i = (i % len + len) % len;

    if (activeIndex === i) return;
    activeIndex = i;

    img.src = photos[i] || "/static/img/placeholder.png";

    if (dots) {
      dots.querySelectorAll(".shop-product-hero-dot").forEach((d, idx) => {
        d.classList.toggle("is-active", idx === i);
      });
    }
  }

  // стрелки (desktop; на мобилке скрываются CSS-ом)
  if (photos.length > 1) {
    const btnPrev = document.createElement("button");
    btnPrev.type = "button";
    btnPrev.className = "shop-product-hero-arrow is-prev";
    btnPrev.innerHTML = `<i class="fas fa-chevron-left"></i>`;
    btnPrev.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setActive(activeIndex - 1);
    });

    const btnNext = document.createElement("button");
    btnNext.type = "button";
    btnNext.className = "shop-product-hero-arrow is-next";
    btnNext.innerHTML = `<i class="fas fa-chevron-right"></i>`;
    btnNext.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setActive(activeIndex + 1);
    });

    hero.appendChild(btnPrev);
    hero.appendChild(btnNext);
  }

  // dots + клики по точкам
  if (photos.length > 1) {
    dots = document.createElement("div");
    dots.className = "shop-product-hero-dots";

    photos.forEach((_, i) => {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className =
        "shop-product-hero-dot" + (i === 0 ? " is-active" : "");

      dot.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        setActive(i);
      });

      dots.appendChild(dot);
    });

    hero.appendChild(dots);
  }

  // свайп (mobile)
  if (photos.length > 1) {
    let startX = 0;
    let startY = 0;
    let tracking = false;

    media.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        tracking = true;
        startX = t.clientX;
        startY = t.clientY;
      },
      { passive: true }
    );

    media.addEventListener(
      "touchend",
      (e) => {
        if (!tracking) return;
        tracking = false;

        const t = e.changedTouches && e.changedTouches[0];
        if (!t) return;

        const dx = t.clientX - startX;
        const dy = t.clientY - startY;

        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
          if (dx < 0) setActive(activeIndex + 1);
          else setActive(activeIndex - 1);
        }
      },
      { passive: true }
    );
  }

  scroll.appendChild(hero);

  const runGuardedMutation = (mutator, opts = {}) => {
    if (typeof mutator !== "function") return false;
    if (typeof guardDraftMutation !== "function") {
      mutator();
      return true;
    }
    return !!guardDraftMutation(mutator, opts);
  };

  const canApplyDraftMutation = (mutator) => {
    if (typeof mutator !== "function") return true;
    if (typeof canDraftMutationApply === "function") {
      try {
        return canDraftMutationApply(mutator) !== false;
      } catch {
        return true;
      }
    }
    return true;
  };

  const variantAvailabilityRefreshers = [];
  const registerVariantAvailabilityRefresher = (refreshFn) => {
    if (typeof refreshFn === "function") {
      variantAvailabilityRefreshers.push(refreshFn);
    }
  };
  const refreshVariantAvailability = ({ showToastOnOut = false, forceNow = false } = {}) => {
    if (!variantAvailabilityRefreshers.length) return Promise.resolve();
    return Promise.all(
      variantAvailabilityRefreshers.map((refreshFn) =>
        Promise.resolve(refreshFn({ showToastOnOut, forceNow })).catch(() => {})
      )
    ).then(() => {});
  };

  const createOptionVariantAvailabilityController = ({
    values = [],
    getSelectedIndex,
    setDraftForIndex,
    isOptionItemSelected,
  } = {}) => {
    const buttonsByIndex = new Map();
    const availabilityByIndex = new Map();
    let refreshSeq = 0;
    let refreshTimer = null;

    const applyButtonState = (idx) => {
      const btn = buttonsByIndex.get(Number(idx));
      if (!btn) return;
      const selectedIdx = Number(typeof getSelectedIndex === "function" ? getSelectedIndex() : -1);
      const isSelected = selectedIdx === Number(idx);
      const knownAvailable = availabilityByIndex.has(Number(idx))
        ? availabilityByIndex.get(Number(idx)) !== false
        : true;
      const shouldDisable = !knownAvailable && !isSelected;
      btn.classList.toggle("is-unavailable", shouldDisable);
      btn.disabled = shouldDisable;
      btn.setAttribute("aria-disabled", shouldDisable ? "true" : "false");
    };

    const refreshNow = () => {
      if (!Array.isArray(values) || !values.length) return;

      const selectedNow = typeof isOptionItemSelected === "function" ? !!isOptionItemSelected() : true;
      if (!selectedNow) {
        values.forEach((_, idx) => {
          availabilityByIndex.set(Number(idx), true);
          applyButtonState(idx);
        });
        return;
      }

      values.forEach((_, idx) => {
        const allowed = canApplyDraftMutation(() => {
          if (typeof setDraftForIndex === "function") {
            setDraftForIndex(idx);
          }
        });
        availabilityByIndex.set(Number(idx), allowed);
        applyButtonState(idx);
      });
    };

    const scheduleRefresh = ({ forceNow = false } = {}) => {
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      if (forceNow) {
        refreshNow();
        return;
      }
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        refreshNow();
      }, 20);
    };

    const registerButton = (idx, btn) => {
      if (!btn) return;
      const key = Number(idx);
      buttonsByIndex.set(key, btn);
      availabilityByIndex.set(key, true);
      applyButtonState(key);
    };

    return {
      applyButtonState,
      scheduleRefresh,
      registerButton,
    };
  };

  /* ================= META ПОД ФОТО ================= */

  const meta = document.createElement("div");
  meta.className = "shop-pd-meta";

  const title = document.createElement("div");
  title.className = "shop-pd-title";
  title.textContent = runtime.str(product.name);

  // Цена отображается только в кнопке «В корзину» (shop-pd-action-price)

  const shortDescText = runtime.str(product.description_short || "").trim();
  const shortDesc = document.createElement("div");
  shortDesc.className = "shop-pd-short";
  if (shortDescText) shortDesc.textContent = shortDescText;

  meta.appendChild(title);
  if (shortDescText && canShowProductField("show_description_short")) meta.appendChild(shortDesc);
  const preorderConditions = document.createElement('div');
  preorderConditions.className = 'shop-pd-preorder hidden';
  meta.appendChild(preorderConditions);
  let preorderSignature = null;
  function refreshPreorder() {
    const configuration = getPreorderConfiguration();
    const info = runtime.getProductPreorderInfo(product, configuration);
    const lines = runtime.getProductPreorderDescription(product, configuration);
    const signature = JSON.stringify([info?.label, lines]);
    if (signature === preorderSignature) return;
    preorderSignature = signature;
    preorderBadge.textContent = info?.label || '';
    preorderBadge.classList.toggle('hidden', !info);
    preorderConditions.replaceChildren(...lines.map(text => {
      const line = document.createElement('div');
      line.textContent = text;
      return line;
    }));
    preorderConditions.classList.toggle('hidden', !lines.length);
  }
  refreshPreorder();

  scroll.appendChild(meta);

  /* ================= VARIANTS (SHOP) ================= */
  if (Array.isArray(variants) && variants.length) {
    const variantGroup = variants[0];
    const values = Array.isArray(variantGroup.values) ? variantGroup.values : [];
    const unitLabel =
      runtime.str(variantGroup.unit_short_title || variantGroup.unit_code || variantGroup.unit_title || "").trim();

    const useVariantCapsule = isStorefront && !document.body.classList.contains('page-kso');
    const variantWrap = document.createElement("div");
    variantWrap.className = useVariantCapsule ? 'shop-pd-options shop-pd-variants--capsule' : 'shop-pd-options';

    if (!useVariantCapsule) {
      const variantSectionTitle = document.createElement("div");
      variantSectionTitle.className = "shop-pd-section-title shop-pd-variants-title";
      variantSectionTitle.textContent = "Варианты товара:";
      variantWrap.appendChild(variantSectionTitle);

      const variantTitle = document.createElement("div");
      variantTitle.className = "shop-pd-variant-group-title";
      variantTitle.textContent = variantGroup.title || "Варианты";
      variantWrap.appendChild(variantTitle);
    }

    const valuesWrap = document.createElement("div");
    if (useVariantCapsule) {
      valuesWrap.className = 'shop-pd-variant-segments';
      valuesWrap.setAttribute('role', 'group');
      valuesWrap.setAttribute('aria-label', runtime.str(variantGroup.title || product.name));
    } else {
      valuesWrap.className = "shop-pd-option-cards";
      valuesWrap.style.display = "flex";
      valuesWrap.style.gap = "8px";
      valuesWrap.style.overflowX = "auto";
      valuesWrap.style.flexWrap = "nowrap";
      valuesWrap.style.paddingBottom = "4px";
    }

    const hasLetters = (v) => /[a-zа-я]/i.test(String(v || ""));
    const formatValueLabel = (val) => {
      const valueText = runtime.str(val);
      if (!valueText) return "";
      if (!unitLabel || hasLetters(valueText)) return valueText;
      return `${valueText} ${unitLabel}`;
    };

    const variantButtonsByIndex = new Map();
    const variantAvailabilityByIndex = new Map();
    let variantAvailabilityRefreshSeq = 0;
    let variantAvailabilityRefreshTimer = null;

    const applyVariantButtonState = (idx) => {
      const btn = variantButtonsByIndex.get(Number(idx));
      if (!btn) return;
      const selectedIdx = Number(variantState.selectedIndex);
      const isSelected = selectedIdx === Number(idx);
      const knownAvailable = variantAvailabilityByIndex.has(Number(idx))
        ? variantAvailabilityByIndex.get(Number(idx)) !== false
        : true;
      const shouldDisable = !knownAvailable && !isSelected;
      if (useVariantCapsule) btn.setAttribute('aria-pressed', String(isSelected));
      btn.classList.toggle("is-unavailable", shouldDisable);
      btn.disabled = shouldDisable;
      btn.setAttribute("aria-disabled", shouldDisable ? "true" : "false");
    };

    const applySelectedIndex = (idx) => {
      variantState.selectedIndex = idx;
      variantState.value = values[idx];
      variantState.label = formatValueLabel(values[idx]);
      valuesWrap.querySelectorAll("[data-variant-index]").forEach((btn) => {
        const buttonIndex = Number(btn.dataset.variantIndex);
        btn.classList.toggle("is-selected", buttonIndex === idx);
        applyVariantButtonState(buttonIndex);
      });
    };

    const setSelectedIndex = async (
      idx,
      { showToastOnOut = true, guard = true } = {}
    ) => {
      if (!Number.isFinite(Number(idx))) return false;
      const nextIdx = Number(idx);
      const mutator = () => applySelectedIndex(nextIdx);
      const applied = guard
        ? await runGuardedMutation(mutator, { showToastOnOut })
        : (mutator(), true);
      if (!applied) return false;
      if (typeof onVariantChange === "function") {
        refreshNutritionCard();
        onVariantChange();
      }
      return true;
    };

    const getDraftQtyForVariantCheck = () => {
      const centerText = runtime.str(qtyPill?.center?.textContent || "").trim();
      const qtyNum = Number(centerText);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) return 1;
      return qtyNum;
    };

    const refreshVariantAvailabilityNow = () => {
      if (typeof canSelectVariantIndex !== "function" || !values.length) return;
      const desiredQty = getDraftQtyForVariantCheck();

      values.forEach((_, idx) => {
        const available = canSelectVariantIndex(idx, { desiredQty }) !== false;
        variantAvailabilityByIndex.set(Number(idx), available);
        applyVariantButtonState(idx);
      });

      const selectedIdx = Number(variantState.selectedIndex);
      const selectedAvailable =
        !Number.isFinite(selectedIdx) ||
        selectedIdx < 0 ||
        variantAvailabilityByIndex.get(selectedIdx) !== false;

      if (!selectedAvailable) {
        const fallbackIdx = values.findIndex((_, idx) =>
          variantAvailabilityByIndex.get(Number(idx)) !== false
        );
        if (fallbackIdx >= 0 && fallbackIdx !== selectedIdx) {
          setSelectedIndex(fallbackIdx, { showToastOnOut: false, guard: false });
        }
      }
    };

    const scheduleVariantAvailabilityRefresh = ({ forceNow = false } = {}) => {
      if (variantAvailabilityRefreshTimer) {
        clearTimeout(variantAvailabilityRefreshTimer);
        variantAvailabilityRefreshTimer = null;
      }
      if (forceNow) {
        refreshVariantAvailabilityNow();
        return;
      }
      variantAvailabilityRefreshTimer = setTimeout(() => {
        variantAvailabilityRefreshTimer = null;
        refreshVariantAvailabilityNow();
      }, 20);
    };

    registerVariantAvailabilityRefresher(scheduleVariantAvailabilityRefresh);

    values.forEach((value, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shop-pd-option-card is-clickable";
      btn.style.width = "auto";
      btn.style.flex = "0 0 auto";
      btn.dataset.variantIndex = String(idx);
      btn.textContent = formatValueLabel(value);
      if (variantState.selectedIndex === idx) {
        btn.classList.add("is-selected");
      }
      variantButtonsByIndex.set(Number(idx), btn);
      variantAvailabilityByIndex.set(Number(idx), true);
      applyVariantButtonState(idx);
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        await setSelectedIndex(idx, { showToastOnOut: true, guard: true });
      });
      valuesWrap.appendChild(btn);
    });

    variantWrap.appendChild(valuesWrap);
    scroll.appendChild(variantWrap);

    // Инициализируем выбранный вариант: используем default_value_index из API (индивидуальный или групповой)
    if (Number.isFinite(variantState.selectedIndex) && !variantState.label) {
      void setSelectedIndex(variantState.selectedIndex, {
        showToastOnOut: false,
        guard: false,
      });
    } else if (!Number.isFinite(variantState.selectedIndex) && values.length) {
      // Используем default_value_index (индивидуальный или групповой), если задан, иначе 0
      const defaultIndex = variantGroup.default_value_index != null 
        ? Number(variantGroup.default_value_index) 
        : 0;
      // Проверяем что индекс валидный
      const validIndex = defaultIndex >= 0 && defaultIndex < values.length ? defaultIndex : 0;
      void setSelectedIndex(validIndex, {
        showToastOnOut: false,
        guard: false,
      });
    }

    scheduleVariantAvailabilityRefresh({ showToastOnOut: false, forceNow: true });
  }

  /* ================= OPTIONS (БЕЗ ИЗМЕНЕНИЙ) ================= */

  let optionsWrap = null;
  if (optionGroups.length) {
    optionsWrap = document.createElement("div");
    optionsWrap.className = "shop-pd-options";

    const optionsTitle = document.createElement("div");
    optionsTitle.className = "shop-pd-section-title shop-pd-options-title";
    optionsTitle.textContent = "Опции товара:";
    optionsWrap.appendChild(optionsTitle);

    const getOptionWord = (count) => {
      const abs = Math.abs(Number(count || 0));
      const mod10 = abs % 10;
      const mod100 = abs % 100;
      if (mod10 === 1 && mod100 !== 11) return "опции";
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "опций";
      return "опций";
    };

    const getOptionGroupSelectedCount = (groupState, groupType) => {
      if (!groupState) return 0;
      if (groupType === "single") return Number(groupState.selectedId || 0) > 0 ? 1 : 0;
      if (groupType === "multiple_group") return [...(groupState.selectedIds || [])].reduce((sum, id) => sum + Number(groupState.qtyById?.get(id) || 1), 0);
      if (groupType === "multiple_item") {
        let count = 0;
        groupState.qtyById?.forEach((qty) => {
          if (Number(qty || 0) > 0) count += 1;
        });
        return count;
      }
      return 0;
    };

    const getOptionGroupMaxCount = (group, groupState, groupType) => {
      const stateMax = Number(groupState?.maxSelect);
      if (Number.isFinite(stateMax) && stateMax > 0) return stateMax;
      const groupMax = Number(group?.max_select);
      if (Number.isFinite(groupMax) && groupMax > 0) return groupMax;
      if (groupType === "single") return 1;
      if (groupType === "multiple_item") {
        const totalMax = (group.items || []).reduce((sum, item) => {
          const max = Number(item?.qty_max ?? 1);
          return sum + (Number.isFinite(max) && max > 0 ? 1 : 0);
        }, 0);
        return totalMax || 1;
      }
      return groupType === "multiple_group" ? Infinity : Math.max(1, (group.items || []).length);
    };

    const getOptionGroupHint = (group, groupState, groupType) => {
      const maxCount = getOptionGroupMaxCount(group, groupState, groupType);
      if (!Number.isFinite(maxCount)) return `??????? ${getOptionGroupSelectedCount(groupState, groupType)}`;
      if (group?.is_required || Number(groupState?.minSelect) > 0) {
        const selectedCount = getOptionGroupSelectedCount(groupState, groupType);
        return `Выбрано ${selectedCount} из ${maxCount} ${getOptionWord(maxCount)}`;
      }
      return `Выберите до ${maxCount} ${getOptionWord(maxCount)}`;
    };
    const expandedOptionGroups = expandOptions ? new Map() : runtime.renderProductDetailsInto._expandedOptionGroups || new Map();
    if (!expandOptions) runtime.renderProductDetailsInto._expandedOptionGroups = expandedOptionGroups;

    const getOptionVariantContext = (item, groupState, allowVariants) => {
      const itemId = Number(item?.id);
      const variantGroup = allowVariants && Array.isArray(item?.variants) ? item.variants[0] : null;
      const values = Array.isArray(variantGroup?.values) ? variantGroup.values : [];
      const hasVariants = Boolean(variantGroup && values.length);
      const unitLabel = runtime.str(
        variantGroup?.unit_short_title ||
        variantGroup?.unit_code ||
        variantGroup?.unit_title ||
        ""
      ).trim();
      const hasLetters = (value) => /[a-zа-я]/i.test(String(value || ""));
      const formatValueLabel = (value) => {
        const valueText = runtime.str(value);
        if (!valueText) return "";
        if (!unitLabel || hasLetters(valueText)) return valueText;
        return `${valueText} ${unitLabel}`;
      };
      const currentVariant = groupState?.variantByItemId?.get(itemId);
      const defaultIdx = variantGroup?.default_value_index != null
        ? Number(variantGroup.default_value_index)
        : (values.length ? 0 : null);
      const selectedIdx = Number.isFinite(Number(currentVariant?.variant_value_index))
        ? Number(currentVariant.variant_value_index)
        : defaultIdx;

      if (
        hasVariants &&
        !currentVariant &&
        Number.isFinite(selectedIdx) &&
        selectedIdx >= 0 &&
        selectedIdx < values.length
      ) {
        groupState.variantByItemId.set(
          itemId,
          runtime.buildOptionItemVariantState(item, variantGroup, selectedIdx, values[selectedIdx])
        );
      }

      return {
        hasVariants,
        variantGroup,
        values,
        selectedIdx: Number.isFinite(Number(selectedIdx)) ? Number(selectedIdx) : null,
        formatValueLabel,
      };
    };

    const createOptionProductSpinSide = (side, enabled, onClick) => {
      if (!enabled) {
        const placeholder = document.createElement("span");
        placeholder.className = `shop-pd-option-product-spin-placeholder is-${side}`;
        return placeholder;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `shop-pd-option-product-spin-btn is-${side}`;
      btn.textContent = side === "minus" ? "−" : "+";
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof onClick === "function") onClick(e);
      });
      return btn;
    };

    const renderOptionProductSpinCenter = (center, item, variantData, variantLabel, qtyMultiplier = 1, hidePrice = false) => {
      if (!center) return;
      if (hidePrice) {
        const value = document.createElement("div");
        value.className = "shop-pd-option-product-value";
        value.textContent = variantLabel || `${qtyMultiplier} шт`;
        center.replaceChildren(value);
        return;
      }
      const pricing = runtime.getOptionItemDisplayPricing(item, variantData);
      const qty = Math.max(1, Number(qtyMultiplier || 1));
      const packaging = runtime.getOptionPackagingPricing(item);
      const currentTotal = runtime.roundPrice((Number(pricing.currentPrice || 0) + packaging.current) * qty);
      const oldTotal = pricing.showOld
        ? runtime.roundPrice((Number(pricing.originalPrice || 0) + packaging.original) * qty)
        : 0;
      center.innerHTML = "";

      const oldPrice = document.createElement("div");
      oldPrice.className = "shop-pd-option-product-old";
      oldPrice.textContent = pricing.showOld ? runtime.money(oldTotal) : "";
      center.appendChild(oldPrice);

      const price = document.createElement("div");
      price.className = "shop-pd-option-product-price";
      price.textContent = runtime.money(currentTotal);
      center.appendChild(price);

      const value = document.createElement("div");
      value.className = "shop-pd-option-product-value";
      value.textContent = variantLabel || "";
      center.appendChild(value);
    };

    const createOptionProductCard = ({
      item,
      groupState,
      groupType,
      allowVariants,
      isSelected,
      isUnavailable,
      onCardClick,
      onVariantChange,
      selectForSpin,
      resetQty,
      onRemoveSelection = null,
      selectedQty = 0,
      qtyText = "",
      canQtyMinus = false,
      canQtyPlus = false,
      onQtyMinus,
      onQtyPlus,
      readOnly = false,
      hidePrice = false,
      existingCard = null,
    }) => {
      const itemId = Number(item.id);
      const usePhotoTitleLayout = isStorefront && !document.body.classList.contains('page-kso');
      const variantCtx = getOptionVariantContext(item, groupState, allowVariants);
      const currentVariant = groupState.variantByItemId.get(itemId);
      const variantLabel = variantCtx.hasVariants && variantCtx.selectedIdx != null
        ? variantCtx.formatValueLabel(variantCtx.values[variantCtx.selectedIdx])
        : "";
      const photoQty = Number(selectedQty || 0);
      const pricing = runtime.getOptionItemDisplayPricing(item, currentVariant);

      const card = existingCard || document.createElement("div");
      const existingPhoto = card.querySelector('.shop-pd-option-product-photo');
      for (const child of [...card.childNodes]) if (child !== existingPhoto) child.remove();
      card.dataset.optionItemId = String(itemId);
      card.__optionCardClick = onCardClick;
      card.className = "shop-pd-option-product-card";
      card.classList.toggle('shop-pd-option-product-card--photo-title', usePhotoTitleLayout);
      card.classList.toggle('is-read-only', readOnly);
      card.classList.toggle("is-selected", !!isSelected);
      card.classList.toggle("is-unavailable", !!isUnavailable);
      if (!readOnly) {
        card.tabIndex = 0;
        card.setAttribute("role", "button");
        if (!existingCard) {
          card.addEventListener("click", (e) => {
            e.preventDefault();
            card.__optionCardClick?.(e);
          });
          card.addEventListener("keydown", (e) => {
            if (e.target !== card || (e.key !== "Enter" && e.key !== " ")) return;
            e.preventDefault();
            card.__optionCardClick?.(e);
          });
        }
      } else {
        card.setAttribute("aria-label", `${item.title || item.name}, включено в комплект упаковки`);
      }

      const photoWrap = existingPhoto || document.createElement("div");
      photoWrap.className = "shop-pd-option-product-photo";
      photoWrap.querySelector('.shop-pd-option-product-photo-qty')?.remove();
      if (!existingPhoto && item.photo) {
        photoWrap.appendChild(runtime.createOptimizedImage(item.photo, {
          type: "thumb",
          className: "shop-pd-option-product-img",
          alt: "",
        }));
      } else if (!existingPhoto) {
        const placeholder = document.createElement("div");
        placeholder.className = "shop-pd-option-product-img is-placeholder";
        placeholder.textContent = "—";
        photoWrap.appendChild(placeholder);
      }
      if (!usePhotoTitleLayout && isSelected && photoQty > 0) {
        const qtyOverlay = document.createElement("div");
        qtyOverlay.className = "shop-pd-option-product-photo-qty";
        const quantityUnit = runtime.str(item.quantity_unit || item.unit_short_title || item.unit_label || item.unit_code || '\u0448\u0442');
        qtyOverlay.textContent = usePhotoTitleLayout && readOnly ? `${photoQty} ${quantityUnit}` : (variantLabel || String(photoQty));
        photoWrap.appendChild(qtyOverlay);
      }
      if (photoWrap.parentNode !== card) card.appendChild(photoWrap);

      if (!hidePrice && pricing.badgeText) {
        const badge = document.createElement("span");
        badge.className = "shop-pd-option-product-discount";
        badge.textContent = pricing.badgeText;
        card.appendChild(badge);
      }

      if (!readOnly && groupType === "multiple_item" && isSelected && typeof resetQty === "function") {
        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "shop-pd-option-product-reset";
        reset.textContent = "×";
        reset.setAttribute("aria-label", "Сбросить количество");
        reset.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          resetQty();
        });
        card.appendChild(reset);
      }

      const name = document.createElement("div");
      name.className = "shop-pd-option-product-name";
      name.textContent = runtime.str(item.title);
      card.appendChild(name);
      if (usePhotoTitleLayout) requestAnimationFrame(() => {
        if (!name.isConnected) return;
        const truncated = name.scrollHeight > name.clientHeight + 1;
        name.classList.toggle('is-truncated', truncated);
        if (truncated) name.title = name.textContent;
      });

      const spin = document.createElement("div");
      spin.className = "shop-pd-option-product-spin";
      const center = document.createElement(usePhotoTitleLayout && !readOnly && isSelected ? 'button' : 'div');
      if (center.tagName === 'BUTTON') center.type = 'button';
      center.className = "shop-pd-option-product-spin-center";
      if (readOnly) center.style.gridColumn = usePhotoTitleLayout ? "1 / -1" : "2";

      const canSwitchVariant = (nextIdx) => {
        if (readOnly || !variantCtx.hasVariants) return false;
        if (!Number.isFinite(nextIdx) || nextIdx < 0 || nextIdx >= variantCtx.values.length) return false;
        if (!isSelected) return true;
        return canApplyDraftMutation(() => {
          groupState.variantByItemId.set(
            itemId,
            runtime.buildOptionItemVariantState(item, variantCtx.variantGroup, nextIdx, variantCtx.values[nextIdx])
          );
        });
      };
      const currentIdx = variantCtx.selectedIdx;
      const prevIdx = Number.isFinite(currentIdx) ? currentIdx - 1 : null;
      const nextIdx = Number.isFinite(currentIdx) ? currentIdx + 1 : null;
      const hasPrevVariant = variantCtx.hasVariants && canSwitchVariant(prevIdx);
      const hasNextVariant = variantCtx.hasVariants && canSwitchVariant(nextIdx);

      const applyVariantIdx = (idx) => {
        if (!canSwitchVariant(idx)) return;
        const mutator = () => {
          if (!isSelected && typeof selectForSpin === "function" && selectForSpin() === false) {
            return;
          }
          groupState.variantByItemId.set(
            itemId,
            runtime.buildOptionItemVariantState(item, variantCtx.variantGroup, idx, variantCtx.values[idx])
          );
        };
        const applied = runGuardedMutation(mutator, { showToastOnOut: true });
        if (!applied) return;
        if (typeof onVariantChange === "function") onVariantChange();
      };

      const useQtyButtons = groupType === "multiple_group" || (usePhotoTitleLayout ? groupType === "multiple_item" : groupType !== "multiple_item");
      const canRemoveSelection = usePhotoTitleLayout && isSelected && typeof onRemoveSelection === 'function';
      const canDecrease = variantCtx.hasVariants ? hasPrevVariant : (useQtyButtons && canQtyMinus);
      const leftEnabled = canDecrease || canRemoveSelection;
      const rightEnabled = variantCtx.hasVariants ? hasNextVariant : (useQtyButtons && canQtyPlus);
      const leftAction = canDecrease ? (variantCtx.hasVariants ? () => applyVariantIdx(prevIdx) : onQtyMinus) : onRemoveSelection;
      const rightAction = variantCtx.hasVariants ? () => applyVariantIdx(nextIdx) : onQtyPlus;
      if (center.tagName === 'BUTTON') {
        center.disabled = !rightEnabled;
        center.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          if (rightEnabled) rightAction?.();
        });
      }

      if (!readOnly && (!usePhotoTitleLayout || isSelected)) spin.appendChild(createOptionProductSpinSide("minus", leftEnabled, leftAction));
      renderOptionProductSpinCenter(
        center,
        item,
        currentVariant,
        variantLabel,
        groupType === "multiple_item" || groupType === "multiple_group" ? selectedQty : 1,
        hidePrice
      );
      if (usePhotoTitleLayout) {
        const prices = document.createElement('div');
        prices.className = 'shop-pd-option-product-prices';
        center.querySelectorAll('.shop-pd-option-product-old, .shop-pd-option-product-price').forEach(node => prices.appendChild(node));
        spin.appendChild(prices);
        const value = center.querySelector('.shop-pd-option-product-value');
        if (value) {
          const quantityUnit = runtime.str(item.quantity_unit || item.unit_short_title || item.unit_label || item.unit_code || '\u0448\u0442');
          value.textContent = variantLabel || `${photoQty > 0 ? photoQty : 1} ${quantityUnit}`;
        }
        center.hidden = !isSelected;
      }
      spin.appendChild(center);
      if (usePhotoTitleLayout && !readOnly && !isSelected) {
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.className = 'shop-pd-option-product-choose';
        choose.textContent = '\u0412\u044b\u0431\u0440\u0430\u0442\u044c';
        choose.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          card.__optionCardClick?.(event);
        });
        spin.appendChild(choose);
      } else if (!readOnly) spin.appendChild(createOptionProductSpinSide("plus", rightEnabled, rightAction));
      card.appendChild(spin);

      return card;
    };

    const renderProductOptionCardsGroup = (group, groupState, groupType, titleText, { append = true, existingBlock = null } = {}) => {
      if (!["single", "multiple_group", "multiple_item"].includes(groupType)) return false;

      const allowVariants = Boolean(group.allow_variants);
      const block = existingBlock || document.createElement("div");
      const existingItems = block.querySelector('.shop-pd-option-product-cards');
      for (const child of [...block.children]) if (child !== existingItems) child.remove();
      block.className = "shop-pd-option-block shop-pd-option-product-block";

      const titleRow = document.createElement("div");
      titleRow.className = "shop-pd-option-product-head";
      const minSelect = groupState.minSelect ?? group.min_select ?? 0;
      const maxSelect = groupState.maxSelect ?? group.max_select ?? null;
      const titleName = document.createElement("div");
      titleName.className = "shop-pd-section-title shop-pd-option-product-title";
      titleName.textContent = titleText;
      const titleHint = document.createElement("div");
      titleHint.className = "shop-pd-option-product-hint";
      titleHint.textContent = getOptionGroupHint(group, groupState, groupType);
      titleRow.appendChild(titleName);
      titleRow.appendChild(titleHint);
      block.prepend(titleRow);

      const itemsWrap = existingItems || document.createElement("div");
      itemsWrap.className = "shop-pd-option-product-cards";
      if (!existingItems) block.appendChild(itemsWrap);
      const existingCards = new Map([...itemsWrap.children].map(card => [Number(card.dataset.optionItemId), card]));
      const renderedItemIds = new Set();
      const orderedCards = [];

      const rerender = () => {
        renderProductOptionCardsGroup(group, groupState, groupType, titleText, { append: false, existingBlock: block });
      };
      const notifyChanged = () => {
        refreshNutritionCard();
        if (typeof onSelectionChange === "function") onSelectionChange();
      };

      if (groupType === "single" && group?.is_required && (!groupState.selectedId || Number(groupState.selectedId) <= 0)) {
        const firstAvailable = (group.items || []).find((item) => {
          const itemId = Number(item.id);
          const optionProductId = Number(item.target_product_id || 0);
          if (!(Number.isFinite(optionProductId) && optionProductId > 0)) return true;
          return canApplyDraftMutation(() => {
            groupState.selectedId = itemId;
          });
        });
        if (firstAvailable?.id) groupState.selectedId = Number(firstAvailable.id);
      }

      const groupKey = Number(group?.id || 0) || titleText;
      const isExpanded = isStorefront || (expandedOptionGroups.has(groupKey) ? expandedOptionGroups.get(groupKey) === true : expandOptions);
      let availableCardCount = 0;

      (group.items || []).forEach((item) => {
        const itemId = Number(item.id);
        const optionProductId = Number(item.target_product_id || 0);
        const hasOptionProductId = Number.isFinite(optionProductId) && optionProductId > 0;

        let selected = false;
        let unavailable = false;
        let qtyText = "";
        let canQtyMinus = false;
        let canQtyPlus = false;
        let onQtyMinus = null;
        let onQtyPlus = null;

        if (groupType === "single") {
          selected = Number(groupState.selectedId || 0) === itemId;
          unavailable = !selected && hasOptionProductId && !canApplyDraftMutation(() => {
            groupState.selectedId = itemId;
          });
          if (unavailable) return;
        } else if (groupType === "multiple_group") {
          selected = groupState.selectedIds.has(itemId);
          const currentQty = selected ? Number(groupState.qtyById.get(itemId) || 1) : 0;
          const total = getOptionGroupSelectedCount(groupState, groupType);
          const setQuantity = quantity => {
            if (quantity > 0) {
              groupState.selectedIds.add(itemId);
              groupState.qtyById.set(itemId, quantity);
            } else {
              groupState.selectedIds.delete(itemId);
              groupState.qtyById.delete(itemId);
            }
          };
          const canAdd = maxSelect == null || total < Number(maxSelect);
          unavailable = !selected && hasOptionProductId && !canApplyDraftMutation(() => setQuantity(1));
          if (unavailable) return;
          qtyText = currentQty > 0 ? `${currentQty} ??` : "";
          canQtyMinus = !item.is_locked && currentQty > 0 && total > Number(minSelect);
          canQtyPlus = !item.is_locked && canAdd && (!hasOptionProductId || canApplyDraftMutation(() => setQuantity(currentQty + 1)));
          onQtyMinus = () => {
            if (!canQtyMinus) return;
            setQuantity(currentQty - 1);
            rerender();
            notifyChanged();
          };
          onQtyPlus = () => {
            if (!canQtyPlus) return;
            if (!runGuardedMutation(() => {
              setQuantity(currentQty + 1);
              if (allowVariants && typeof setDefaultVariantForOptionItem === "function") setDefaultVariantForOptionItem(item, groupState.variantByItemId);
            }, { showToastOnOut: true })) return;
            rerender();
            notifyChanged();
          };
        } else if (groupType === "multiple_item") {
          const itemMin = Number(item.qty_min ?? 1);
          const itemMax = Number(item.qty_max ?? 1);
          const currentQty = Number(groupState.qtyById.get(itemId) || 0);
          selected = currentQty > 0;
          const canApplyOptionQtyMutation = (nextQty) => {
            if (!hasOptionProductId) return true;
            const safeQty = Math.max(0, Number(nextQty || 0));
            return canApplyDraftMutation(() => {
              if (safeQty > 0) groupState.qtyById.set(itemId, safeQty);
              else groupState.qtyById.delete(itemId);
            });
          };
          const targetQty = Math.max(currentQty, itemMin, 1);
          unavailable = !selected && !canApplyOptionQtyMutation(targetQty);
          if (unavailable) return;
          qtyText = currentQty > 0 ? `${currentQty} шт` : "";
          canQtyMinus = currentQty > itemMin;
          canQtyPlus = currentQty < itemMax && canApplyOptionQtyMutation(currentQty > 0 ? currentQty + 1 : Math.max(itemMin, 1));
          onQtyMinus = () => {
            const current = Number(groupState.qtyById.get(itemId) || 0);
            const nextQty = Math.max(itemMin, current - 1);
            groupState.qtyById.set(itemId, nextQty);
            rerender();
            notifyChanged();
          };
          onQtyPlus = () => {
            const current = Number(groupState.qtyById.get(itemId) || 0);
            const nextQty = current > 0 ? Math.min(itemMax, current + 1) : Math.max(itemMin, 1);
            const applied = runGuardedMutation(() => {
              groupState.qtyById.set(itemId, nextQty);
              if (allowVariants && typeof setDefaultVariantForOptionItem === "function") {
                setDefaultVariantForOptionItem(item, groupState.variantByItemId);
              }
            }, { showToastOnOut: true });
            if (!applied) return;
            rerender();
            notifyChanged();
          };
        }

        availableCardCount += 1;
        if (!isExpanded && availableCardCount > 3) return;

        renderedItemIds.add(itemId);
        const card = createOptionProductCard({
          item,
          existingCard: existingCards.get(itemId),
          groupState,
          groupType,
          allowVariants,
          isSelected: selected,
          isUnavailable: unavailable,
          qtyText,
          selectedQty: groupType === "multiple_item" || groupType === "multiple_group"
            ? Number(groupState.qtyById.get(itemId) || 0)
            : (selected ? 1 : 0),
          canQtyMinus,
          canQtyPlus,
          onQtyMinus,
          onQtyPlus,
          onRemoveSelection: !item.is_locked && (
            groupType === 'single' ? !group?.is_required && minSelect <= 0 :
            groupType === 'multiple_group' ? getOptionGroupSelectedCount(groupState, groupType) - Number(groupState.qtyById.get(itemId) || 1) >= minSelect :
            groupState.qtyById.size > minSelect
          ) ? () => {
            if (groupType === 'single') groupState.selectedId = 0;
            else if (groupType === 'multiple_group') { groupState.selectedIds.delete(itemId); groupState.qtyById.delete(itemId); }
            else groupState.qtyById.delete(itemId);
            rerender();
            notifyChanged();
          } : null,
          resetQty: groupType === "multiple_item" && groupState.qtyById.size > minSelect ? () => {
            if (item.is_locked || groupState.qtyById.size <= minSelect) return;
            groupState.qtyById.delete(itemId);
            rerender();
            notifyChanged();
          } : null,
          selectForSpin: () => {
            if (selected) return true;
            if (groupType === "single") {
              groupState.selectedId = itemId;
              return true;
            }
            if (groupType === "multiple_group") {
              const count = getOptionGroupSelectedCount(groupState, groupType);
              if (maxSelect != null && count >= maxSelect) return false;
              groupState.selectedIds.add(itemId);
              groupState.qtyById.set(itemId, 1);
              return true;
            }
            if (groupType === "multiple_item") {
              const itemMin = Number(item.qty_min ?? 1);
              groupState.qtyById.set(itemId, Math.max(itemMin, 1));
              return true;
            }
            return true;
          },
          onVariantChange: () => {
            rerender();
            notifyChanged();
          },
          onCardClick: () => {
            if (groupType === "single") {
              if (selected && (item.is_locked || group?.is_required || minSelect > 0)) return;
              if (selected) {
                groupState.selectedId = 0;
              } else if (!selected) {
                const applied = runGuardedMutation(() => {
                  groupState.selectedId = itemId;
                  if (allowVariants && typeof setDefaultVariantForOptionItem === "function") {
                    setDefaultVariantForOptionItem(item, groupState.variantByItemId);
                  }
                }, { showToastOnOut: true });
                if (!applied) return;
              }
            } else if (groupType === "multiple_group") {
              onQtyPlus?.();
              return;
            } else if (groupType === "multiple_item") {
              const current = Number(groupState.qtyById.get(itemId) || 0);
              const itemMin = Number(item.qty_min ?? 1);
              const itemMax = Number(item.qty_max ?? 1);
              const nextQty = current > 0 ? Math.min(itemMax, current + 1) : Math.max(itemMin, 1);
              if (nextQty <= current) return;
              const applied = runGuardedMutation(() => {
                groupState.qtyById.set(itemId, nextQty);
                if (allowVariants && typeof setDefaultVariantForOptionItem === "function") {
                  setDefaultVariantForOptionItem(item, groupState.variantByItemId);
                }
              }, { showToastOnOut: true });
              if (!applied) return;
            }
            rerender();
            notifyChanged();
          },
        });
        orderedCards.push(card);
      });
      for (const [id, card] of existingCards) if (!renderedItemIds.has(id)) card.remove();
      let anchor = itemsWrap.firstChild;
      for (const card of orderedCards) {
        if (card !== anchor) itemsWrap.insertBefore(card, anchor);
        anchor = card.nextSibling;
      }

      if (!isStorefront && availableCardCount > 3) {
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "shop-pd-option-product-more";
        toggle.textContent = isExpanded ? "Показать меньше" : "Показать все";
        toggle.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          expandedOptionGroups.set(groupKey, !isExpanded);
          rerender();
        });
        block.appendChild(toggle);
      }

      for (const selected of usePackagingAccordion ? [] : runtime.collectSelectedOptionItems([group], selectionState)) {
        if (!selected.packaging_items?.length) continue;
        const title = document.createElement("div");
        title.className = "shop-pd-section-title shop-pd-option-product-title";
        title.textContent = `\u0423\u043f\u0430\u043a\u043e\u0432\u043a\u0430 \u00b7 ${selected.title}`;
        const cards = document.createElement("div");
        cards.className = "shop-pd-option-product-cards";
        for (const item of selected.packaging_items) {
          cards.appendChild(createOptionProductCard({
            item, groupState, groupType: "multiple_item", allowVariants: false,
            isSelected: true, selectedQty: item.qty * selected.qty,
            readOnly: true, hidePrice: item.hide_price,
          }));
        }
        block.append(title, cards);
      }
      if (append) optionsWrap.appendChild(block);
      return block;
    };

    const packagingBlocks = new Map();
    const packagingAccordion = document.createElement("details");
    packagingAccordion.className = "shop-packaging-accordion";
    packagingAccordion.open = isStorefront && !document.body.classList.contains('page-kso') ? false : Boolean(isStorefront || expandOptions);
    const packagingSummary = document.createElement("summary");
    packagingSummary.textContent = "\u0423\u043f\u0430\u043a\u043e\u0432\u043a\u0430";
    if (isStorefront) {
      const label = document.createElement("span");
      label.className = "shop-packaging-heading";
      label.textContent = packagingSummary.textContent;
      packagingSummary.replaceChildren(label);
    }
    const packagingCards = document.createElement("div");
    packagingCards.className = "shop-pd-option-product-cards shop-packaging-cards";
    if (isStorefront) {
      let drag = null;
      let dragged = false;
      packagingCards.addEventListener("dragstart", event => event.preventDefault());
      packagingCards.addEventListener("pointerdown", event => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        dragged = false;
        drag = { x: event.clientX, scrollLeft: packagingCards.scrollLeft };
        packagingCards.setPointerCapture(event.pointerId);
        packagingCards.classList.add("is-dragging");
      });
      packagingCards.addEventListener("pointermove", event => {
        if (!drag) return;
        const distance = event.clientX - drag.x;
        if (Math.abs(distance) > 4) dragged = true;
        if (dragged) {
          event.preventDefault();
          packagingCards.scrollLeft = drag.scrollLeft - distance;
        }
      });
      const endDrag = () => {
        drag = null;
        packagingCards.classList.remove("is-dragging");
      };
      packagingCards.addEventListener("pointerup", endDrag);
      packagingCards.addEventListener("pointercancel", endDrag);
      packagingCards.addEventListener("lostpointercapture", endDrag);
      packagingCards.addEventListener("click", event => {
        if (!dragged) return;
        event.preventDefault();
        event.stopPropagation();
        dragged = false;
      }, true);
      packagingCards.addEventListener("wheel", event => {
        if (event.ctrlKey) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? packagingCards.clientWidth : 1;
        const previous = packagingCards.scrollLeft;
        packagingCards.scrollLeft += delta * scale;
        if (packagingCards.scrollLeft !== previous) event.preventDefault();
      }, { passive: false });
    }
    packagingAccordion.append(packagingSummary, packagingCards);
    let packagingSignature = "";
    if (usePackagingAccordion) refreshPackaging = () => {
      const itemsById = new Map(optionGroups.flatMap(group => group.items || []).map(item => [Number(item.id), item]));
      const selected = runtime.collectSelectedOptionItems(optionGroups, selectionState)
        .map(item => ({ ...itemsById.get(Number(item.id)), ...item }));
      const items = runtime.collectPackagingItems(selected, getQuantity());
      const signature = JSON.stringify(items);
      if (signature === packagingSignature) return;
      packagingSignature = signature;
      packagingAccordion.hidden = !items.length;
      packagingCards.replaceChildren(...items.map(item => {
        const card = createOptionProductCard({
          item, groupState: { variantByItemId: new Map() }, groupType: "multiple_item", allowVariants: false,
          isSelected: true, selectedQty: item.qty, readOnly: true, hidePrice: true,
        });
        if (item.qty > 1) card.classList.add("shop-packaging-stack");
        return card;
      }));
    };
    const presentationGroups = new Map();
    optionGroups.forEach((group) => {
      const groupState = selectionState.get(group.id);
      if (group.is_packaging) {
        if (usePackagingAccordion) return;
        const key = group.packaging_group_id ?? group.id;
        let cards = packagingBlocks.get(key);
        if (!cards) {
          const block = document.createElement("div");
          block.className = "shop-pd-option-block shop-pd-option-product-block";
          const title = document.createElement("div");
          title.className = "shop-pd-section-title shop-pd-option-product-title";
          title.textContent = group.title && group.title !== "Упаковка" ? `Упаковка · ${group.title}` : "Упаковка";
          cards = document.createElement("div");
          cards.className = "shop-pd-option-product-cards";
          block.append(title, cards);
          optionsWrap.appendChild(block);
          packagingBlocks.set(key, cards);
        }
        const item = group.items[0];
        if (item && groupState) {
          cards.appendChild(createOptionProductCard({
            item,
            groupState,
            groupType: "multiple_item",
            allowVariants: true,
            isSelected: true,
            selectedQty: Math.max(1, Number(item.qty_min || 1)),
            readOnly: true,
            hidePrice: Number(group.hide_packaging_price) === 1,
          }));
        }
        return;
      }
      const groupType = groupState?.type || runtime.getOptionGroupUiType(group);
      const titleText = group.title || "Опция";
      if (isStorefront && !document.body.classList.contains('page-kso') && group.presentation_group_id != null) {
        const block = renderProductOptionCardsGroup(group, groupState, groupType, titleText, { append: false });
        if (block) {
          const key = String(group.presentation_group_id);
          let grid = presentationGroups.get(key);
          if (!grid) {
            const section = document.createElement('div');
            section.className = 'shop-pd-option-block shop-pd-option-product-block';
            const head = document.createElement('div');
            head.className = 'shop-pd-option-product-head';
            const title = document.createElement('div');
            title.className = 'shop-pd-section-title shop-pd-option-product-title';
            title.textContent = titleText;
            head.appendChild(title);
            grid = document.createElement('div');
            grid.className = 'shop-pd-option-product-cards shop-pd-option-merged-grid';
            section.append(head, grid);
            optionsWrap.appendChild(section);
            presentationGroups.set(key, grid);
          }
          grid.appendChild(block);
          return;
        }
      }
      if (renderProductOptionCardsGroup(group, groupState, groupType, titleText)) return;

      if (groupType === "single") {
        if (
          group?.is_required &&
          (!groupState.selectedId || Number(groupState.selectedId) <= 0)
        ) {
          const first = (group.items || [])[0];
          if (first?.id) groupState.selectedId = Number(first.id);
        }

        const block = document.createElement("div");
        block.className = "shop-pd-option-accordion";

        const titleRow = document.createElement("div");
        titleRow.className = "shop-pd-option-summary";
        titleRow.innerHTML = `<span>${titleText}</span><span></span>`;
        block.appendChild(titleRow);

        const slotWrap = document.createElement("div");
        slotWrap.className = "shop-pd-option-cards" + (expandOptions ? " hidden" : "");
        block.appendChild(slotWrap);

        const list = document.createElement("div");
        list.className = "shop-pd-option-cards" + (expandOptions ? "" : " hidden");
        block.appendChild(list);

        const findSelected = () =>
          (group.items || []).find(
            (it) => Number(it.id) === Number(groupState.selectedId)
          ) || null;

        const openList = () => {
          slotWrap.classList.add("hidden");
          list.classList.remove("hidden");
          // При раскрытии прокручиваем карточку так, чтобы блок опции оказался под хедером
          if (block) {
            if (window.requestAnimationFrame) {
              requestAnimationFrame(() => smartScrollIntoView(block));
            } else {
              smartScrollIntoView(block);
            }
          }
        };
        const closeList = () => {
          // Если уже закрыто — ничего не делаем
          if (list.classList.contains("hidden")) return;

          // Плавно схлопываем список по высоте за 300мс.
          // Скролл не трогаем — остаёмся на том же месте.
          slideUp(list, 300, () => {
            slotWrap.classList.remove("hidden");
          });
        };

        function renderSlot() {
          slotWrap.innerHTML = "";
          const selected = findSelected();
          const selectedId = selected ? Number(selected.id) : null;
          
          // Варианты выбранной опции
          const itemVariants = selected && Array.isArray(selected.variants) ? selected.variants : [];
          const hasVariants = itemVariants.length > 0 && itemVariants[0]?.values?.length > 0;
          
          // Функция для расчёта цены с учётом варианта
          const getPriceWithVariant = () => {
            const basePrice = Number(selected?.price || 0);
            if (!selectedId) return basePrice;
            const variantData = groupState.variantByItemId.get(selectedId);
            if (variantData && Number.isFinite(variantData.variant_price_diff)) {
              return basePrice + variantData.variant_price_diff;
            }
            return basePrice;
          };

          const card = document.createElement("div");
          card.className = "shop-pd-option-card is-clickable";
          card.style.position = "relative";
          if (hasVariants) {
            card.classList.add("has-variants");
          }

          // Основной контент карточки
          const cardContent = document.createElement("div");
          cardContent.className = "shop-pd-option-card-content";

          const thumbWrap = document.createElement("div");
          thumbWrap.className = "shop-pd-option-thumb-wrap";
          const thumb = document.createElement(
            selected?.photo ? "img" : "div"
          );
          thumb.className = "shop-pd-option-thumb";
          if (selected?.photo) thumb.src = selected.photo;
          else thumb.textContent = "—";
          thumbWrap.appendChild(thumb);
          if (selected) {
            runtime.decorateOptionItemThumb(thumbWrap, selected, groupState.variantByItemId.get(selectedId));
          }
          cardContent.appendChild(thumbWrap);

          const info = document.createElement("div");
          info.className = "shop-pd-option-info";
          info.style.flex = "1";
          info.style.minWidth = "0";
          
          // Первая строка: вариант + название
          const firstLine = document.createElement("div");
          firstLine.className = "shop-pd-option-name";
          
          let variantLabelEl = null;
          if (selected && hasVariants) {
            variantLabelEl = document.createElement("span");
            const savedVariant = groupState.variantByItemId.get(selectedId);
            if (savedVariant && savedVariant.variant_label) {
              variantLabelEl.textContent = savedVariant.variant_label + " ";
            }
          }
          
          const nameEl = document.createElement("span");
          nameEl.textContent = selected ? runtime.str(selected.title) : "Выбрать";
          
          if (variantLabelEl && variantLabelEl.textContent) {
            firstLine.appendChild(variantLabelEl);
          }
          firstLine.appendChild(nameEl);
          info.appendChild(firstLine);
          
          // Вторая строка: цена
          const priceEl = document.createElement("div");
          priceEl.className = "shop-pd-option-price";
          if (selected) {
            runtime.renderOptionItemPrice(priceEl, selected, groupState.variantByItemId.get(selectedId));
          }
          info.appendChild(priceEl);
          
          cardContent.appendChild(info);

          // ВАЖНО: для single шестерёнка НЕ должна быть на выбранной карточке.
          // Её показываем только внутри списка после "Изменить".

          card.appendChild(cardContent);

          // Кнопка "Изменить" в правом верхнем углу
          const edit = document.createElement("button");
          edit.type = "button";
          edit.className = "shop-pd-option-edit";
          edit.textContent = "Изменить >";
          edit.style.cssText = `
            position: absolute;
            top: 8px;
            right: 8px;
            background: none;
            border: none;
            padding: 4px 8px;
            color: var(--text-muted, #888);
            font-size: 13px;
            cursor: pointer;
            z-index: 10;
          `;
          edit.addEventListener("click", (e) => {
            e.stopPropagation();
            openList();
          });
          card.appendChild(edit);
          card.addEventListener("click", openList);
          slotWrap.appendChild(card);
        }

        // ===== ДОБАВИЛИ "ПУСТУЮ" КАРТОЧКУ ДЛЯ НЕОБЯЗАТЕЛЬНОЙ ОПЦИИ =====
        if (!group?.is_required) {
          const emptyCard = document.createElement("div");
          emptyCard.className = "shop-pd-option-card is-clickable";
          emptyCard.addEventListener("click", () => {
            groupState.selectedId = 0; // сброс выбора
            renderSlot();
            closeList();
            refreshNutritionCard();
            if (onSelectionChange) onSelectionChange();
          });

          emptyCard.innerHTML = `
            <div class="shop-pd-option-thumb">—</div>
            <div class="shop-pd-option-info">
              <div class="shop-pd-option-name">Не выбирать</div>
            </div>
          `;
          list.appendChild(emptyCard);
        }
        // =================================================================

        // Контроллеры аккордеонов вариантов внутри этой группы,
        // чтобы одновременно был открыт только один.
        const singleVariantControllers = [];

        (group.items || []).forEach((item) => {
          const itemId = Number(item.id);
          const optionProductId = Number(item.target_product_id || 0);
          const hasOptionProductId = Number.isFinite(optionProductId) && optionProductId > 0;
          const isOptionUnavailableNow = () => {
            if (!hasOptionProductId) return false;
            const allowed = canApplyDraftMutation(() => {
              groupState.selectedId = itemId;
            });
            return !allowed;
          };
          const isSelectedNow = () => Number(groupState.selectedId || 0) === itemId;
          const shouldHideCardNow = () => !isSelectedNow() && isOptionUnavailableNow();
          if (shouldHideCardNow()) return;
          const allowVariants = Boolean(group.allow_variants);
          const itemVariants = Array.isArray(item.variants) ? item.variants : [];
          const hasVariants = allowVariants && itemVariants.length > 0 && itemVariants[0]?.values?.length > 0;

          const card = document.createElement("div");
          card.className = "shop-pd-option-card is-clickable";
          if (hasVariants) card.classList.add("has-variants");
          const refreshOptionCardState = () => {
            const isSelected = isSelectedNow();
            const unavailable = !isSelected && isOptionUnavailableNow();
            card.classList.toggle("is-unavailable", unavailable);
            card.style.display = unavailable ? "none" : "";
          };
          refreshOptionCardState();

          // content row
          const row = document.createElement("div");
          row.className = "shop-pd-option-card-content";

          const thumbWrap = document.createElement("div");
          thumbWrap.className = "shop-pd-option-thumb-wrap";
          if (item.photo) {
            const img = runtime.createOptimizedImage(item.photo, {
              type: 'thumb',
              className: 'shop-pd-option-thumb',
              alt: ''
            });
            thumbWrap.appendChild(img);
          } else {
            const placeholder = document.createElement("div");
            placeholder.className = "shop-pd-option-thumb";
            placeholder.textContent = "—";
            thumbWrap.appendChild(placeholder);
          }
          row.appendChild(thumbWrap);

          const infoWrap = document.createElement("div");
          infoWrap.className = "shop-pd-option-info";

          const nameWrap = document.createElement("div");
          nameWrap.className = "shop-pd-option-name";
          nameWrap.textContent = runtime.str(item.title);
          infoWrap.appendChild(nameWrap);

          if (hasVariants) {
            const variantLabel = document.createElement("div");
            variantLabel.className = "shop-pd-option-variant-label";
            variantLabel.style.display = "none";
            infoWrap.appendChild(variantLabel);
          }

          const initialPriceEl = document.createElement("div");
          initialPriceEl.className = "shop-pd-option-price";
          infoWrap.appendChild(initialPriceEl);

          row.appendChild(infoWrap);

          let variantLabelEl = hasVariants ? row.querySelector(".shop-pd-option-variant-label") : null;
          const priceEl = row.querySelector(".shop-pd-option-price");
          if (priceEl) {
            runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
          }
          runtime.decorateOptionItemThumb(thumbWrap, item, groupState.variantByItemId.get(itemId));
          const savedVariant = groupState.variantByItemId.get(itemId);
          
          // Автоматически выбираем дефолтный вариант при рендере, если он ещё не выбран
          if (hasVariants && !savedVariant) {
            const variantGroup = itemVariants[0];
            const values = variantGroup.values || [];
            if (values.length > 0) {
              const unitLabel = runtime.str(
                variantGroup.unit_short_title || variantGroup.unit_code || variantGroup.unit_title || ""
              ).trim();
              const hasLetters = (v) => /[a-zа-я]/i.test(String(v || ""));
              const formatValueLabel = (val) => {
                const valueText = runtime.str(val);
                if (!valueText) return "";
                if (!unitLabel || hasLetters(valueText)) return valueText;
                return `${valueText} ${unitLabel}`;
              };
              
              // Определяем дефолтный индекс: сначала из группы, потом первый (0)
              const defaultIdx = variantGroup.default_value_index != null 
                ? Number(variantGroup.default_value_index) 
                : (values.length > 0 ? 0 : null);
              
              if (defaultIdx != null && defaultIdx >= 0 && defaultIdx < values.length) {
                // Рассчитываем цену дефолтного варианта
                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, defaultIdx);
                const priceDiff = unitPrice - Number(item.price || 0);
                
                // Сохраняем дефолтный вариант в state
                groupState.variantByItemId.set(
                  itemId,
                  runtime.buildOptionItemVariantState(item, variantGroup, defaultIdx, values[defaultIdx])
                );
                
                // Обновляем отображение цены и лейбла варианта
                if (priceEl) {
                  runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
                }
                runtime.decorateOptionItemThumb(thumbWrap, item, groupState.variantByItemId.get(itemId));
                if (variantLabelEl) {
                  variantLabelEl.textContent = formatValueLabel(values[defaultIdx]);
                  variantLabelEl.style.display = "block";
                }
              }
            }
          } else if (variantLabelEl && savedVariant?.variant_label) {
            // Если вариант уже выбран, обновляем отображение
            variantLabelEl.textContent = savedVariant.variant_label;
            variantLabelEl.style.display = "block";
            if (priceEl) {
              runtime.renderOptionItemPrice(priceEl, item, savedVariant);
            }
            runtime.decorateOptionItemThumb(thumbWrap, item, savedVariant);
          }

          // gear + accordion (only inside list for single)
          let gearBtn = null;
          let variantAccordion = null;
          let accordionOpen = false;

          const setGearState = (open) => {
            accordionOpen = !!open;
            if (!gearBtn || !variantAccordion) return;
            setOptionVariantAccordionState(variantAccordion, accordionOpen);
            gearBtn.classList.toggle("is-open", accordionOpen);
          };

          if (hasVariants) {
            gearBtn = document.createElement("button");
            gearBtn.type = "button";
            gearBtn.className = "shop-pd-option-gear-btn";
            gearBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;
            gearBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              if (accordionOpen) {
                setGearState(false);
              } else {
                singleVariantControllers.forEach((ctrl) => {
                  if (ctrl.itemId !== itemId) ctrl.setOpen(false);
                });
                if (typeof setDefaultVariantForOptionItem === "function") {
                  setDefaultVariantForOptionItem(item, groupState.variantByItemId);
                }
                groupState.selectedId = itemId;
                refreshNutritionCard();
                if (typeof onSelectionChange === "function") onSelectionChange();
                setGearState(true);
              }
            });

            variantAccordion = document.createElement("div");
            variantAccordion.className = "shop-pd-option-variant-accordion";

            const variantScroll = document.createElement("div");
            variantScroll.className = "shop-pd-option-variant-scroll";

            // Drag-to-scroll
            let isDown = false;
            let startX;
            let scrollLeft;
            variantScroll.addEventListener("mousedown", (e) => {
              isDown = true;
              variantScroll.style.cursor = "grabbing";
              startX = e.pageX - variantScroll.offsetLeft;
              scrollLeft = variantScroll.scrollLeft;
            });
            variantScroll.addEventListener("mouseleave", () => {
              isDown = false;
              variantScroll.style.cursor = "grab";
            });
            variantScroll.addEventListener("mouseup", () => {
              isDown = false;
              variantScroll.style.cursor = "grab";
            });
            variantScroll.addEventListener("mousemove", (e) => {
              if (!isDown) return;
              e.preventDefault();
              const x = e.pageX - variantScroll.offsetLeft;
              const walk = (x - startX) * 1.5;
              variantScroll.scrollLeft = scrollLeft - walk;
            });

            const variantGroup = itemVariants[0];
            const values = variantGroup.values || [];
            const unitLabel = runtime.str(
              variantGroup.unit_short_title || variantGroup.unit_code || variantGroup.unit_title || ""
            ).trim();
            const hasLetters = (v) => /[a-zа-я]/i.test(String(v || ""));
            const formatValueLabel = (val) => {
              const valueText = runtime.str(val);
              if (!valueText) return "";
              if (!unitLabel || hasLetters(valueText)) return valueText;
              return `${valueText} ${unitLabel}`;
            };

            const currentVariant = groupState.variantByItemId.get(itemId);
            // Определяем дефолтный индекс: сначала из привязки, потом из группы, потом первый (0)
            const defaultIdx = variantGroup.default_value_index != null ? Number(variantGroup.default_value_index) : 
                              (values.length > 0 ? 0 : null);
            let selectedIdx = currentVariant?.variant_value_index ?? defaultIdx;
            
            // Если вариант еще не выбран, но есть дефолт - автоматически выбираем его
            if (selectedIdx != null && !currentVariant && defaultIdx != null && values[defaultIdx] != null) {
              const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, defaultIdx);
              const priceDiff = unitPrice - Number(item.price || 0);
              groupState.variantByItemId.set(
                itemId,
                runtime.buildOptionItemVariantState(item, variantGroup, defaultIdx, values[defaultIdx])
              );
            }

            const optionVariantAvailabilityCtrl = createOptionVariantAvailabilityController({
              values,
              getSelectedIndex: () => Number(groupState.variantByItemId.get(itemId)?.variant_value_index),
              setDraftForIndex: (idx) => {
                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, idx);
                const priceDiff = unitPrice - Number(item.price || 0);
                groupState.variantByItemId.set(
                  itemId,
                  runtime.buildOptionItemVariantState(item, variantGroup, idx, values[idx])
                );
              },
              isOptionItemSelected: () => Number(groupState.selectedId || 0) === itemId,
            });
            registerVariantAvailabilityRefresher(optionVariantAvailabilityCtrl.scheduleRefresh);

            values.forEach((value, idx) => {
              const variantBtn = document.createElement("button");
              variantBtn.type = "button";
              variantBtn.className = `shop-pd-option-variant-btn ${selectedIdx === idx ? "is-selected" : ""}`;
              variantBtn.textContent = formatValueLabel(value);
              variantBtn.dataset.variantIndex = String(idx);
              optionVariantAvailabilityCtrl.registerButton(idx, variantBtn);
              if (selectedIdx === idx) {
                variantBtn.style.background = "var(--accent-color, #ff7a00)";
                variantBtn.style.color = "#fff";
                variantBtn.style.borderColor = "var(--accent-color, #ff7a00)";
              }

              variantBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                if (variantBtn.disabled) return;

                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, idx);
                const priceDiff = unitPrice - Number(item.price || 0);
                const applied = await runGuardedMutation(() => {

                // 1) Фиксируем выбранный вариант для этой опции
                groupState.variantByItemId.set(
                  itemId,
                  runtime.buildOptionItemVariantState(item, variantGroup, idx, value)
                );

                // 2) Сразу считаем, что выбран именно этот товар-опция
                //    (последний кликнутый вариант = актуальный выбор группы)
                groupState.selectedId = itemId;
                }, { showToastOnOut: true });
                if (!applied) return;

                // 3) Мгновенно обновляем цену и вариант в карточке списка
                if (priceEl) {
                  runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
                }

                // 4) Перекрашиваем кнопки вариантов в скролле
                variantScroll.querySelectorAll(".shop-pd-option-variant-btn").forEach((btn) => {
                  const btnIdx = Number(btn.dataset.variantIndex);
                  const isSel = btnIdx === idx;
                  btn.classList.toggle("is-selected", isSel);
                  if (isSel) {
                    btn.style.background = "var(--accent-color, #ff7a00)";
                    btn.style.color = "#fff";
                    btn.style.borderColor = "var(--accent-color, #ff7a00)";
                  } else {
                    btn.style.background = "var(--bg-secondary, #f5f5f5)";
                    btn.style.color = "var(--text-primary, #333)";
                    btn.style.borderColor = "var(--border-color, #ddd)";
                  }
                  optionVariantAvailabilityCtrl.applyButtonState(btnIdx);
                });

                // 5) Обновляем подпись варианта в первой строке (вариант + название)
                if (variantLabelEl) {
                  variantLabelEl.textContent = formatValueLabel(value) + " ";
                }

                // 6) Обновляем summary-карточку, чтобы сверху сразу отобразился новый вариант
                renderSlot();

                // 7) Уведомляем об изменении — пересчёт цены на кнопке "В корзину" и т.п.
                refreshNutritionCard();
                if (typeof onSelectionChange === "function") onSelectionChange();
              });

              variantScroll.appendChild(variantBtn);
            });

            optionVariantAvailabilityCtrl.scheduleRefresh({ forceNow: true });

            variantAccordion.appendChild(variantScroll);
            row.appendChild(gearBtn);

            // Регистрируем контроллер для управления открытым аккордеоном
            singleVariantControllers.push({
              itemId,
              setOpen: setGearState,
            });
          }

          card.appendChild(row);
          if (variantAccordion) card.appendChild(variantAccordion);

          // Выбор товара (клик по карточке) — но не по шестерёнке/вариантам
          card.addEventListener("click", async (e) => {
            if (e.target.closest(".shop-pd-option-gear-btn") || e.target.closest(".shop-pd-option-variant-accordion")) {
              return;
            }
            if (Number(groupState.selectedId || 0) !== itemId && isOptionUnavailableNow()) {
              runtime.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
              return;
            }
            const applied = runGuardedMutation(() => {
              groupState.selectedId = itemId;
              if (hasVariants && typeof setDefaultVariantForOptionItem === "function") {
                setDefaultVariantForOptionItem(item, groupState.variantByItemId);
              }
            }, { showToastOnOut: true });
            if (!applied) return;
            renderSlot();
            closeList();
            refreshNutritionCard();
            if (typeof onSelectionChange === "function") onSelectionChange();
          });

          // Доступность рассчитывается локально в isOptionUnavailableNow()

          list.appendChild(card);
        });

        renderSlot();
        optionsWrap.appendChild(block);
        return;
      }

      // Обработка типа "multiple_group" - несколько товаров с общим лимитом группы
      if (groupType === "multiple_group") {
        const allowVariants = Boolean(group.allow_variants);
        const block = document.createElement("div");
        block.className = "shop-pd-option-block";

        const titleRow = document.createElement("div");
        titleRow.className = "shop-pd-section-title";
        const minSelect = groupState.minSelect ?? group.min_select ?? 0;
        const maxSelect = groupState.maxSelect ?? group.max_select ?? null;
        const limitText = minSelect > 0 || maxSelect != null 
          ? ` (${minSelect > 0 ? `мин: ${minSelect}` : ""}${minSelect > 0 && maxSelect != null ? ", " : ""}${maxSelect != null ? `макс: ${maxSelect}` : ""})`
          : "";
        titleRow.textContent = `${titleText}${limitText}`;
        block.appendChild(titleRow);

        const itemsWrap = document.createElement("div");
        itemsWrap.className = "shop-pd-option-cards";
        block.appendChild(itemsWrap);

        const updateSelectedCount = () => {
          const selectedCount = groupState.selectedIds.size;
          const isValid = (minSelect === 0 || selectedCount >= minSelect) && 
                         (maxSelect == null || selectedCount <= maxSelect);
          
          // Обновляем состояние валидности (можно добавить визуальную индикацию)
          return { count: selectedCount, isValid };
        };

        // Контроллеры аккордеонов вариантов для multiple_group,
        // чтобы одновременно был открыт только один.
        const multiVariantControllers = [];

        (group.items || []).forEach((item) => {
          const itemId = Number(item.id);
          const optionProductId = Number(item.target_product_id || 0);
          const hasOptionProductId = Number.isFinite(optionProductId) && optionProductId > 0;
          const isOptionUnavailableNow = () => {
            if (!hasOptionProductId) return false;
            const allowed = canApplyDraftMutation(() => {
              groupState.selectedIds.add(itemId);
            });
            return !allowed;
          };
          const isSelectedNow = () => groupState.selectedIds.has(itemId);
          if (!isSelectedNow() && isOptionUnavailableNow()) return;
          const isSelected = isSelectedNow();

          // Варианты товара-опции
          const itemVariants = Array.isArray(item.variants) ? item.variants : [];
          const hasVariants = allowVariants && itemVariants.length > 0 && itemVariants[0]?.values?.length > 0;

          const card = document.createElement("div");
          card.className = `shop-pd-option-card is-clickable ${isSelected ? "is-selected" : ""}`;
          card.classList.toggle("is-unavailable", !isSelected && isOptionUnavailableNow());
          if (hasVariants) {
            card.classList.add("has-variants");
          }
          
          // Функция для расчёта цены с учётом варианта
          const getPriceWithVariant = () => {
            const basePrice = Number(item.price || 0);
            const variantData = groupState.variantByItemId.get(itemId);
            if (variantData && Number.isFinite(variantData.variant_price_diff)) {
              return basePrice + variantData.variant_price_diff;
            }
            return basePrice;
          };
          
          const checkbox = document.createElement("span");
          checkbox.className = "shop-pd-option-radio" + (isSelected ? " is-checked" : "");
          checkbox.checked = isSelected;
          
          // Элементы для обновления
          let priceEl = null;
          let variantLabelEl = null;
          
          const updateCard = () => {
            const newIsSelected = isSelectedNow();
            const unavailable = !newIsSelected && isOptionUnavailableNow();
            card.classList.toggle("is-selected", newIsSelected);
            card.classList.toggle("is-unavailable", unavailable);
            card.style.display = unavailable ? "none" : "";
            checkbox.checked = newIsSelected;
            checkbox.classList.toggle("is-checked", newIsSelected);
            if (priceEl) {
              runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
            }
            if (thumbWrap) {
              runtime.decorateOptionItemThumb(thumbWrap, item, groupState.variantByItemId.get(itemId));
            }
            if (variantLabelEl) {
              const variantData = groupState.variantByItemId.get(itemId);
              if (variantData && variantData.variant_label) {
                variantLabelEl.textContent = variantData.variant_label + " ";
              } else {
                variantLabelEl.textContent = "";
              }
            }
          };
          
          // Основной контент карточки
          const cardContent = document.createElement("div");
          cardContent.className = "shop-pd-option-card-content";

          // Фото
          const thumbWrap = document.createElement("div");
          thumbWrap.className = "shop-pd-option-thumb-wrap";
          if (item.photo) {
            const img = runtime.createOptimizedImage(item.photo, {
              type: 'thumb',
              className: 'shop-pd-option-thumb',
              alt: ''
            });
            thumbWrap.appendChild(img);
          } else {
            const placeholder = document.createElement("div");
            placeholder.className = "shop-pd-option-thumb";
            placeholder.textContent = "—";
            thumbWrap.appendChild(placeholder);
          }
          runtime.decorateOptionItemThumb(thumbWrap, item, groupState.variantByItemId.get(itemId));
          cardContent.appendChild(thumbWrap);

          // Информация
          const infoWrap = document.createElement("div");
          infoWrap.className = "shop-pd-option-info";

          // Первая строка: вариант + название
          const firstLine = document.createElement("div");
          firstLine.className = "shop-pd-option-name";
          
          if (hasVariants) {
            variantLabelEl = document.createElement("span");
            const savedVariant = groupState.variantByItemId.get(itemId);
            if (savedVariant && savedVariant.variant_label) {
              variantLabelEl.textContent = savedVariant.variant_label + " ";
            }
          }
          
          const nameEl = document.createElement("span");
          nameEl.textContent = runtime.str(item.title);
          
          if (variantLabelEl && variantLabelEl.textContent) {
            firstLine.appendChild(variantLabelEl);
          }
          firstLine.appendChild(nameEl);
          infoWrap.appendChild(firstLine);

          // Вторая строка: цена
          priceEl = document.createElement("div");
          priceEl.className = "shop-pd-option-price";
          runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
          infoWrap.appendChild(priceEl);

          cardContent.appendChild(infoWrap);

          // Шестерёнка для вариантов
          let gearBtn = null;
          let variantAccordion = null;
          
          if (hasVariants) {
            gearBtn = document.createElement("button");
            gearBtn.type = "button";
            gearBtn.className = "shop-pd-option-gear-btn";
            gearBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;
            cardContent.appendChild(gearBtn);
            cardContent.appendChild(checkbox);

            // Аккордеон с вариантами
            variantAccordion = document.createElement("div");
            variantAccordion.className = "shop-pd-option-variant-accordion";

            const variantScroll = document.createElement("div");
            variantScroll.className = "shop-pd-option-variant-scroll";

            // Drag-to-scroll
            let isDown = false;
            let startX;
            let scrollLeft;
            variantScroll.addEventListener("mousedown", (e) => {
              isDown = true;
              variantScroll.style.cursor = "grabbing";
              startX = e.pageX - variantScroll.offsetLeft;
              scrollLeft = variantScroll.scrollLeft;
            });
            variantScroll.addEventListener("mouseleave", () => {
              isDown = false;
              variantScroll.style.cursor = "grab";
            });
            variantScroll.addEventListener("mouseup", () => {
              isDown = false;
              variantScroll.style.cursor = "grab";
            });
            variantScroll.addEventListener("mousemove", (e) => {
              if (!isDown) return;
              e.preventDefault();
              const x = e.pageX - variantScroll.offsetLeft;
              const walk = (x - startX) * 1.5;
              variantScroll.scrollLeft = scrollLeft - walk;
            });

            const variantGroup = itemVariants[0];
            const values = variantGroup.values || [];
            const unitLabel = runtime.str(variantGroup.unit_short_title || variantGroup.unit_code || variantGroup.unit_title || "").trim();
            
            const hasLetters = (v) => /[a-zа-я]/i.test(String(v || ""));
            const formatValueLabel = (val) => {
              const valueText = runtime.str(val);
              if (!valueText) return "";
              if (!unitLabel || hasLetters(valueText)) return valueText;
              return `${valueText} ${unitLabel}`;
            };

            const currentVariant = groupState.variantByItemId.get(itemId);
            // Определяем дефолтный индекс: сначала из привязки, потом из группы, потом первый (0)
            const defaultIdx = variantGroup.default_value_index != null ? Number(variantGroup.default_value_index) : 
                              (values.length > 0 ? 0 : null);
            let selectedIdx = currentVariant?.variant_value_index ?? defaultIdx;
            
            // Если вариант еще не выбран, но есть дефолт - автоматически выбираем его
            if (selectedIdx != null && !currentVariant && defaultIdx != null && values[defaultIdx] != null) {
              const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, defaultIdx);
              const priceDiff = unitPrice - Number(item.price || 0);
              groupState.variantByItemId.set(
                itemId,
                runtime.buildOptionItemVariantState(item, variantGroup, defaultIdx, values[defaultIdx])
              );
            }

            const optionVariantAvailabilityCtrl = createOptionVariantAvailabilityController({
              values,
              getSelectedIndex: () => Number(groupState.variantByItemId.get(itemId)?.variant_value_index),
              setDraftForIndex: (idx) => {
                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, idx);
                const priceDiff = unitPrice - Number(item.price || 0);
                groupState.variantByItemId.set(
                  itemId,
                  runtime.buildOptionItemVariantState(item, variantGroup, idx, values[idx])
                );
              },
              isOptionItemSelected: () => groupState.selectedIds.has(itemId),
            });
            registerVariantAvailabilityRefresher(optionVariantAvailabilityCtrl.scheduleRefresh);

            values.forEach((value, idx) => {
              const variantBtn = document.createElement("button");
              variantBtn.type = "button";
              variantBtn.className = `shop-pd-option-variant-btn ${selectedIdx === idx ? "is-selected" : ""}`;
              variantBtn.textContent = formatValueLabel(value);
              variantBtn.dataset.variantIndex = String(idx);
              optionVariantAvailabilityCtrl.registerButton(idx, variantBtn);

              variantBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                if (variantBtn.disabled) return;
                
                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, idx);
                const priceDiff = unitPrice - Number(item.price || 0);
                const applyVariantChange = () => {
                  groupState.variantByItemId.set(
                    itemId,
                    runtime.buildOptionItemVariantState(item, variantGroup, idx, value)
                  );
                };
                if (groupState.selectedIds.has(itemId)) {
                  const applied = await runGuardedMutation(applyVariantChange, {
                    showToastOnOut: true,
                  });
                  if (!applied) return;
                } else {
                  applyVariantChange();
                }

                variantScroll.querySelectorAll(".shop-pd-option-variant-btn").forEach((btn) => {
                  const btnIdx = Number(btn.dataset.variantIndex);
                  btn.classList.toggle("is-selected", btnIdx === idx);
                  optionVariantAvailabilityCtrl.applyButtonState(btnIdx);
                });

                updateCard();
                refreshNutritionCard();
                if (onSelectionChange) onSelectionChange();
              });

              variantScroll.appendChild(variantBtn);
            });

            optionVariantAvailabilityCtrl.scheduleRefresh({ forceNow: true });

            variantAccordion.appendChild(variantScroll);

            let accordionOpen = false;
            gearBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              accordionOpen = !accordionOpen;
              if (accordionOpen) {
                // Перед открытием закрываем другие аккордеоны в группе
                multiVariantControllers.forEach((ctrl) => {
                  if (ctrl.itemId !== itemId) ctrl.close();
                });
                // Дефолтный подсвеченный вариант
                if (typeof setDefaultVariantForOptionItem === "function") {
                  setDefaultVariantForOptionItem(item, groupState.variantByItemId);
                }
                setOptionVariantAccordionState(variantAccordion, true);
                gearBtn.classList.add("is-open");
                updateCard();
                refreshNutritionCard();
                if (typeof onSelectionChange === "function") onSelectionChange();
              } else {
                setOptionVariantAccordionState(variantAccordion, false);
                gearBtn.classList.remove("is-open");
              }
            });

            // Регистрируем контроллер, чтобы можно было закрыть этот аккордеон при открытии другого
            multiVariantControllers.push({
              itemId,
              close: () => {
                accordionOpen = false;
                setOptionVariantAccordionState(variantAccordion, false);
                gearBtn.classList.remove("is-open");
              },
            });
          }

          // Если нет вариантов — чекбокс добавляем после инфо (справа)
          if (!hasVariants) {
            cardContent.appendChild(checkbox);
          }

          card.appendChild(cardContent);

          if (variantAccordion) {
            card.appendChild(variantAccordion);
          }

          card.addEventListener("click", async (e) => {
            // Не переключаем если кликнули на шестерёнку или вариант
            if (e.target.closest(".shop-pd-option-gear-btn") || e.target.closest(".shop-pd-option-variant-accordion")) {
              return;
            }

            const { count } = updateSelectedCount();
            const currentlySelected = groupState.selectedIds.has(itemId);
            const maxReached = maxSelect != null && count >= maxSelect && !currentlySelected;
            
            if (maxReached) {
              return;
            }

            if (currentlySelected) {
              if (item.is_locked || count <= minSelect) return;
              groupState.selectedIds.delete(itemId);
            } else {
              if (isOptionUnavailableNow()) {
                runtime.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
                return;
              }
              const applied = runGuardedMutation(() => {
                groupState.selectedIds.add(itemId);
                if (hasVariants && typeof setDefaultVariantForOptionItem === "function") {
                  setDefaultVariantForOptionItem(item, groupState.variantByItemId);
                }
              }, { showToastOnOut: true });
              if (!applied) return;
            }

            updateCard();
            refreshNutritionCard();
            if (onSelectionChange) onSelectionChange();
          });
          
          itemsWrap.appendChild(card);

        });

        optionsWrap.appendChild(block);
        return;
      }

      // Обработка типа "multiple_item" - несколько товаров с индивидуальными лимитами
      if (groupType === "multiple_item") {
        const allowVariants = Boolean(group.allow_variants);
        const block = document.createElement("div");
        block.className = "shop-pd-option-block";

        const titleRow = document.createElement("div");
        titleRow.className = "shop-pd-section-title";
        titleRow.textContent = titleText;
        block.appendChild(titleRow);

        const itemsWrap = document.createElement("div");
        itemsWrap.className = "shop-pd-option-cards";
        block.appendChild(itemsWrap);

        (group.items || []).forEach((item) => {
          const itemId = Number(item.id);
          const optionProductId = Number(item.target_product_id || 0);
          const hasOptionProductId = Number.isFinite(optionProductId) && optionProductId > 0;
          const itemMin = item.qty_min ?? 1;
          const itemMax = item.qty_max ?? 1;
          const canApplyOptionQtyMutation = (nextQty) => {
            if (!hasOptionProductId) return true;
            const safeQty = Math.max(0, Number(nextQty || 0));
            return canApplyDraftMutation(() => {
              if (safeQty > 0) groupState.qtyById.set(itemId, safeQty);
              else groupState.qtyById.delete(itemId);
            });
          };
          const isOptionUnavailableNow = () => {
            const currentOptQty = groupState.qtyById.get(itemId) || 0;
            const targetQty = Math.max(currentOptQty, 1);
            return !canApplyOptionQtyMutation(targetQty);
          };
          const isOptionUnavailableForPlus = () => {
            const currentOptQty = groupState.qtyById.get(itemId) || 0;
            const nextQty = currentOptQty === 0
              ? Math.max(itemMin, 1)
              : Math.min(itemMax, currentOptQty + 1);
            if (nextQty <= currentOptQty) return false;
            return !canApplyOptionQtyMutation(nextQty);
          };
          const isSelectedNow = () => (Number(groupState.qtyById.get(itemId)) || 0) > 0;
          if (!isSelectedNow() && isOptionUnavailableNow()) return;
          // Текущее количество из state
          const currentQty = groupState.qtyById.get(itemId) || 0;
          const isSelected = currentQty > 0;
          
          // Варианты товара-опции
          const itemVariants = Array.isArray(item.variants) ? item.variants : [];
          const hasVariants = allowVariants && itemVariants.length > 0 && itemVariants[0]?.values?.length > 0;

          const card = document.createElement("div");
          card.className = `shop-pd-option-card ${isSelected ? "is-selected" : ""}`;
          card.classList.toggle("is-unavailable", !isSelected && isOptionUnavailableNow());

          const qtyControls = document.createElement("div");
          qtyControls.className = "shop-pd-option-qty-controls";
          qtyControls.style.display = "flex";
          qtyControls.style.gap = "8px";
          qtyControls.style.alignItems = "center";
          qtyControls.style.marginLeft = "auto";

          const btnMinus = document.createElement("button");
          btnMinus.type = "button";
          btnMinus.className = "btn btn-sm shop-pd-option-qty-btn";
          btnMinus.textContent = "−";
          // Кнопка "-" отключена если qty <= itemMin (обязательные опции нельзя убрать)
          btnMinus.disabled = currentQty <= itemMin;
          btnMinus.addEventListener("click", (e) => {
            e.stopPropagation();
            const current = groupState.qtyById.get(itemId) || 0;
            // Уменьшаем, но не ниже itemMin
            const newQty = Math.max(itemMin, current - 1);
            if (newQty > 0) {
              groupState.qtyById.set(itemId, newQty);
              if (hasVariants && typeof setDefaultVariantForOptionItem === "function") setDefaultVariantForOptionItem(item, groupState.variantByItemId);
            } else {
              if (item.is_locked || groupState.qtyById.size <= Number(groupState.minSelect || 0)) return;
              groupState.qtyById.delete(itemId);
            }
            updateItemCard();
            refreshNutritionCard();
            if (onSelectionChange) onSelectionChange();
          });

          const qtyDisplay = document.createElement("span");
          qtyDisplay.style.minWidth = "24px";
          qtyDisplay.style.textAlign = "center";
          qtyDisplay.textContent = String(currentQty);

          const btnPlus = document.createElement("button");
          btnPlus.type = "button";
          btnPlus.className = "btn btn-sm shop-pd-option-qty-btn";
          btnPlus.textContent = "+";
          btnPlus.disabled = currentQty >= itemMax || isOptionUnavailableForPlus();

          const bindPressFx = (btn) => {
            if (!btn) return;
            const pressOn = () => {
              if (btn.disabled) return;
              btn.classList.add("is-pressed");
            };
            const pressOff = () => btn.classList.remove("is-pressed");
            btn.addEventListener("pointerdown", pressOn);
            btn.addEventListener("pointerup", pressOff);
            btn.addEventListener("pointercancel", pressOff);
            btn.addEventListener("pointerleave", pressOff);
            btn.addEventListener("blur", pressOff);
          };
          bindPressFx(btnMinus);
          bindPressFx(btnPlus);
          btnPlus.addEventListener("click", (e) => {
            e.stopPropagation();
            if (isOptionUnavailableForPlus()) {
              btnPlus.disabled = true;
              runtime.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
              return;
            }
            const current = groupState.qtyById.get(itemId) || 0;
            let newQty;
            if (current === 0) {
              newQty = Math.max(itemMin, 1);
            } else {
              newQty = Math.min(itemMax, current + 1);
            }
            const applied = runGuardedMutation(() => {
              groupState.qtyById.set(itemId, newQty);
              if (newQty > 0 && hasVariants && typeof setDefaultVariantForOptionItem === "function") {
                setDefaultVariantForOptionItem(item, groupState.variantByItemId);
              }
            }, { showToastOnOut: true });
            if (!applied) {
              btnPlus.disabled = true;
              return;
            }
            updateItemCard();
            refreshNutritionCard();
            if (onSelectionChange) onSelectionChange();
          });

          qtyControls.appendChild(btnMinus);
          qtyControls.appendChild(qtyDisplay);
          qtyControls.appendChild(btnPlus);

          // Функция для расчёта цены опции с учётом варианта
          const getItemPriceWithVariant = () => {
            const basePrice = Number(item.price || 0);
            const variantData = groupState.variantByItemId.get(itemId);
            if (variantData && Number.isFinite(variantData.variant_price_diff)) {
              return basePrice + variantData.variant_price_diff;
            }
            return basePrice;
          };

          // Элемент для отображения выбранного варианта
          let variantLabelEl = null;
          let priceEl = null;
          let _optionVariantCtrl = null;

          const updateItemCard = () => {
            const newQty = groupState.qtyById.get(itemId) || 0;
            const newIsSelected = newQty > 0;
            const unavailable = !newIsSelected && isOptionUnavailableNow();
            card.classList.toggle("is-selected", newIsSelected);
            card.classList.toggle("is-unavailable", unavailable);
            card.style.display = unavailable ? "none" : "";
            qtyDisplay.textContent = String(newQty);
            // Кнопка "-" отключена если qty <= itemMin (обязательные опции нельзя убрать)
            btnMinus.disabled = newQty <= itemMin;
            btnPlus.disabled = newQty >= itemMax || isOptionUnavailableForPlus();

            // Обновляем цену с учётом варианта
            if (priceEl) {
              runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
            }

            // Обновляем отображение выбранного варианта
            if (variantLabelEl) {
              const variantData = groupState.variantByItemId.get(itemId);
              if (variantData && variantData.variant_label) {
                variantLabelEl.textContent = variantData.variant_label + " ";
              } else {
                variantLabelEl.textContent = "";
              }
            }

            // Обновляем доступность вариантов при изменении qty
            if (_optionVariantCtrl) {
              _optionVariantCtrl.scheduleRefresh();
            }
          };

          // Создаём основной контент карточки
          const cardContent = document.createElement("div");
          cardContent.className = "shop-pd-option-card-content";
          cardContent.style.display = "flex";
          cardContent.style.alignItems = "center";
          cardContent.style.width = "100%";
          cardContent.style.gap = "8px";

          // Фото
          if (item.photo) {
            const img = runtime.createOptimizedImage(item.photo, {
              type: 'thumb',
              className: 'shop-pd-option-thumb',
              alt: ''
            });
            cardContent.appendChild(img);
          } else {
            const placeholder = document.createElement("div");
            placeholder.className = "shop-pd-option-thumb";
            placeholder.textContent = "—";
            cardContent.appendChild(placeholder);
          }

          // Информация (название, вариант, цена)
          const infoWrap = document.createElement("div");
          infoWrap.className = "shop-pd-option-info";

          // Первая строка: вариант + название
          const firstLine = document.createElement("div");
          firstLine.className = "shop-pd-option-name";
          
          variantLabelEl = document.createElement("span");
          variantLabelEl.style.fontSize = "inherit";
          variantLabelEl.style.fontWeight = "inherit";
          variantLabelEl.style.color = "inherit";
          const savedVariant = groupState.variantByItemId.get(itemId);
          if (savedVariant && savedVariant.variant_label) {
            variantLabelEl.textContent = savedVariant.variant_label + " ";
          }
          
          const nameEl = document.createElement("span");
          nameEl.textContent = runtime.str(item.title);
          
          if (variantLabelEl.textContent) {
            firstLine.appendChild(variantLabelEl);
          }
          firstLine.appendChild(nameEl);
          infoWrap.appendChild(firstLine);

          // Вторая строка: цена
          priceEl = document.createElement("div");
          priceEl.className = "shop-pd-option-price";
          runtime.renderOptionItemPrice(priceEl, item, groupState.variantByItemId.get(itemId));
          infoWrap.appendChild(priceEl);

          cardContent.appendChild(infoWrap);

          // Шестерёнка для вариантов (если есть варианты)
          let gearBtn = null;
          let variantAccordion = null;
          
          if (hasVariants) {
            gearBtn = document.createElement("button");
            gearBtn.type = "button";
            gearBtn.className = "shop-pd-option-gear-btn";
            gearBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;

            // Аккордеон с вариантами
            variantAccordion = document.createElement("div");
            variantAccordion.className = "shop-pd-option-variant-accordion";

            const variantScroll = document.createElement("div");
            variantScroll.className = "shop-pd-option-variant-scroll";

            // Drag-to-scroll для мыши
            let isDown = false;
            let startX;
            let scrollLeft;
            variantScroll.addEventListener("mousedown", (e) => {
              isDown = true;
              variantScroll.style.cursor = "grabbing";
              startX = e.pageX - variantScroll.offsetLeft;
              scrollLeft = variantScroll.scrollLeft;
            });
            variantScroll.addEventListener("mouseleave", () => {
              isDown = false;
              variantScroll.style.cursor = "grab";
            });
            variantScroll.addEventListener("mouseup", () => {
              isDown = false;
              variantScroll.style.cursor = "grab";
            });
            variantScroll.addEventListener("mousemove", (e) => {
              if (!isDown) return;
              e.preventDefault();
              const x = e.pageX - variantScroll.offsetLeft;
              const walk = (x - startX) * 1.5;
              variantScroll.scrollLeft = scrollLeft - walk;
            });

            // Рендерим варианты (берём первую группу)
            const variantGroup = itemVariants[0];
            const values = variantGroup.values || [];
            const unitLabel = runtime.str(variantGroup.unit_short_title || variantGroup.unit_code || variantGroup.unit_title || "").trim();
            
            const hasLetters = (v) => /[a-zа-я]/i.test(String(v || ""));
            const formatValueLabel = (val) => {
              const valueText = runtime.str(val);
              if (!valueText) return "";
              if (!unitLabel || hasLetters(valueText)) return valueText;
              return `${valueText} ${unitLabel}`;
            };

            // Текущий выбранный индекс
            const currentVariant = groupState.variantByItemId.get(itemId);
            // Определяем дефолтный индекс: сначала из привязки, потом из группы, потом первый (0)
            const defaultIdx = variantGroup.default_value_index != null ? Number(variantGroup.default_value_index) : 
                              (values.length > 0 ? 0 : null);
            let selectedIdx = currentVariant?.variant_value_index ?? defaultIdx;
            
            // Если вариант еще не выбран, но есть дефолт - автоматически выбираем его
            if (selectedIdx != null && !currentVariant && defaultIdx != null && values[defaultIdx] != null) {
              const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, defaultIdx);
              const priceDiff = unitPrice - Number(item.price || 0);
              groupState.variantByItemId.set(
                itemId,
                runtime.buildOptionItemVariantState(item, variantGroup, defaultIdx, values[defaultIdx])
              );
            }

            const optionVariantAvailabilityCtrl = createOptionVariantAvailabilityController({
              values,
              getSelectedIndex: () => Number(groupState.variantByItemId.get(itemId)?.variant_value_index),
              setDraftForIndex: (idx) => {
                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, idx);
                const priceDiff = unitPrice - Number(item.price || 0);
                groupState.variantByItemId.set(
                  itemId,
                  runtime.buildOptionItemVariantState(item, variantGroup, idx, values[idx])
                );
              },
              isOptionItemSelected: () => (Number(groupState.qtyById.get(itemId)) || 0) > 0,
            });
            _optionVariantCtrl = optionVariantAvailabilityCtrl;
            registerVariantAvailabilityRefresher(optionVariantAvailabilityCtrl.scheduleRefresh);

            values.forEach((value, idx) => {
              const variantBtn = document.createElement("button");
              variantBtn.type = "button";
              variantBtn.className = `shop-pd-option-variant-btn ${selectedIdx === idx ? "is-selected" : ""}`;
              variantBtn.textContent = formatValueLabel(value);
              variantBtn.dataset.variantIndex = String(idx);
              optionVariantAvailabilityCtrl.registerButton(idx, variantBtn);

              variantBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                if (variantBtn.disabled) return;

                // Обновляем выбранный вариант в state
                const unitPrice = runtime.getOptionItemVariantUnitPrice(item, variantGroup, idx);
                const priceDiff = unitPrice - Number(item.price || 0);

                const applyVariantChange = () => {
                  groupState.variantByItemId.set(
                    itemId,
                    runtime.buildOptionItemVariantState(item, variantGroup, idx, value)
                  );
                };
                if ((Number(groupState.qtyById.get(itemId)) || 0) > 0) {
                  const applied = await runGuardedMutation(applyVariantChange, {
                    showToastOnOut: true,
                  });
                  if (!applied) return;
                } else {
                  applyVariantChange();
                }

                // Обновляем UI всех кнопок вариантов
                variantScroll.querySelectorAll(".shop-pd-option-variant-btn").forEach((btn) => {
                  const btnIdx = Number(btn.dataset.variantIndex);
                  btn.classList.toggle("is-selected", btnIdx === idx);
                  optionVariantAvailabilityCtrl.applyButtonState(btnIdx);
                });

                // Обновляем карточку (цена, лейбл варианта)
                updateItemCard();
                refreshNutritionCard();
                if (onSelectionChange) onSelectionChange();
              });

              variantScroll.appendChild(variantBtn);
            });

            optionVariantAvailabilityCtrl.scheduleRefresh({ forceNow: true });

            variantAccordion.appendChild(variantScroll);

            let accordionOpen = false;
            gearBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              accordionOpen = !accordionOpen;
              if (accordionOpen) {
                if (typeof setDefaultVariantForOptionItem === "function") {
                  setDefaultVariantForOptionItem(item, groupState.variantByItemId);
                }
                refreshNutritionCard();
                if (typeof onSelectionChange === "function") onSelectionChange();
              }
              setOptionVariantAccordionState(variantAccordion, accordionOpen);
              gearBtn.classList.toggle("is-open", accordionOpen);
            });

            cardContent.appendChild(gearBtn);
          }

          cardContent.appendChild(qtyControls);
          card.appendChild(cardContent);
          
          // Добавляем аккордеон после основного контента
          if (variantAccordion) {
            card.appendChild(variantAccordion);
          }

          if (hasVariants) {
            card.classList.add("has-variants");
          }

          itemsWrap.appendChild(card);

        });

        optionsWrap.appendChild(block);
        return;
      }
    });

    if (usePackagingAccordion) {
      optionsWrap.appendChild(packagingAccordion);
      refreshPackaging();
    }
  }

  /* ================= INGREDIENTS ================= */
  if (showIngredientControls && ingredients && ingredients.length > 0) {
    const ingredientsWrap = document.createElement("div");
    ingredientsWrap.className = "shop-pd-ingredients";

    const title = document.createElement("div");
    title.className = "shop-pd-section-title shop-pd-ingredient-title";
    title.textContent = "Состав товара:";
    ingredientsWrap.appendChild(title);

    const ingredientsCards = document.createElement("div");
    ingredientsCards.className = "shop-pd-ingredient-cards";
    ingredientsWrap.appendChild(ingredientsCards);

    ingredients.forEach((ing) => {
      const ingId = Number(ing.ingredient_id);
      const hasIngredientProductId = Number.isFinite(ingId) && ingId > 0;
      const isIngUnavailableForPlus = () => {
        if (!hasIngredientProductId) return false;
        const currentIngQty = Number(ingredientState?.get(ingId)?.quantity ?? ing.quantity ?? 1);
        const step = Number(ing.quantity_step || 1) || 1;
        const nextQty = currentIngQty + step;
        const allowed = canApplyDraftMutation(() => {
          const stateEntry = ingredientState.get(ingId);
          const nextState = stateEntry && typeof stateEntry === "object"
            ? { ...stateEntry, quantity: nextQty }
            : { quantity: nextQty };
          ingredientState.set(ingId, nextState);
        });
        return !allowed;
      };
      const isVariable = ing.is_variable == null ? true : Number(ing.is_variable) === 1;
      const state = (() => {
        const entry = ingredientState?.get(ingId);
        if (entry && typeof entry === "object") return { ...entry };
        return {
        quantity: Number(ing.quantity ?? 1),
        };
      })();

      // Получаем min/max/step из данных ингредиента (для переменного: null/не число min = 0, иначе defaultQty)
      const defaultQty = Number(ing.quantity ?? 1);
      const rawMin = ing.quantity_min != null && Number.isFinite(Number(ing.quantity_min)) ? Number(ing.quantity_min) : null;
      const min = rawMin !== null ? rawMin : (isVariable ? 0 : defaultQty);
      const max = ing.quantity_max != null ? Number(ing.quantity_max) : defaultQty;
      const step = ing.quantity_step != null ? Number(ing.quantity_step) : 1;
      
      // Начальное количество: берем из state или из ing.quantity, затем ограничиваем и округляем до шага
      let initialQty = isVariable ? (state.quantity ?? defaultQty) : defaultQty;
      initialQty = Math.max(min, Math.min(max, initialQty));
      
      // Округляем до шага при инициализации (относительно min)
      let currentQty = initialQty;
      if (step > 0) {
        // Формула: min + round((value - min) / step) * step
        const stepsFromMin = Math.round((initialQty - min) / step);
        currentQty = min + (stepsFromMin * step);
        // Убеждаемся, что после округления значение все еще в пределах min/max
        currentQty = Math.max(min, Math.min(max, currentQty));
      }
      
      // Сохраняем округленное значение в state
      state.quantity = currentQty;
      ingredientState?.set(ingId, state);
      const unitLabel = ing.unit_short_title || ing.unit_title || ing.unit_code || "";
      
      const block = document.createElement("div");
      block.className = "shop-pd-option-card shop-pd-ingredient-card";
      block.setAttribute("data-ingredient-id", ingId);

      const cardContent = document.createElement("div");
      cardContent.className = "shop-pd-option-card-content shop-pd-ingredient-card-content";

      const photo = document.createElement("div");
      photo.className = "shop-pd-option-thumb shop-pd-ingredient-photo";
      if (ing.ingredient_photos && ing.ingredient_photos.length > 0) {
        const img = runtime.createOptimizedImage(ing.ingredient_photos[0], {
          type: 'thumb',
          className: '',
          alt: ''
        });
        photo.appendChild(img);
      } else {
        photo.textContent = "—";
      }

      const info = document.createElement("div");
      info.className = "shop-pd-option-info shop-pd-ingredient-info";

      const name = document.createElement("div");
      name.className = "shop-pd-option-name shop-pd-ingredient-name";
      name.textContent = ing.ingredient_name || "";

      const qtyDisplay = document.createElement("div");
      qtyDisplay.className = "shop-pd-ingredient-qty-value";
      qtyDisplay.textContent = `${currentQty} ${unitLabel}`.trim();
      const createIngredientQtyPlaceholder = (side) => {
        const placeholder = document.createElement("span");
        placeholder.className = `shop-pd-ingredient-qty-placeholder shop-pd-ingredient-qty-placeholder--${side}`;
        placeholder.setAttribute("aria-hidden", "true");
        return placeholder;
      };

      if (isVariable) {
        const controls = document.createElement("div");
        controls.className = "shop-pd-ingredient-controls";
        const canMinus = currentQty > min;
        const canPlus = currentQty < max && !isIngUnavailableForPlus();

        let btnMinus = null;
        if (canMinus) {
          btnMinus = document.createElement("button");
          btnMinus.type = "button";
          btnMinus.className = "shop-pd-ingredient-qty-btn shop-pd-ingredient-qty-btn--minus";
          btnMinus.setAttribute("data-action", "ingredient-minus");
          btnMinus.textContent = "−";
        }

        let btnPlus = null;
        if (canPlus) {
          btnPlus = document.createElement("button");
          btnPlus.type = "button";
          btnPlus.className = "shop-pd-ingredient-qty-btn shop-pd-ingredient-qty-btn--plus";
          btnPlus.setAttribute("data-action", "ingredient-plus");
          btnPlus.textContent = "+";
        }

        const bindPressFx = (btn) => {
          if (!btn) return;
          const pressOn = () => {
            if (btn.disabled) return;
            btn.classList.add("is-pressed");
          };
          const pressOff = () => btn.classList.remove("is-pressed");
          btn.addEventListener("pointerdown", pressOn);
          btn.addEventListener("pointerup", pressOff);
          btn.addEventListener("pointercancel", pressOff);
          btn.addEventListener("pointerleave", pressOff);
          btn.addEventListener("blur", pressOff);
        };
        bindPressFx(btnMinus);
        bindPressFx(btnPlus);

        controls.appendChild(btnMinus || createIngredientQtyPlaceholder("minus"));
        controls.appendChild(qtyDisplay);
        controls.appendChild(btnPlus || createIngredientQtyPlaceholder("plus"));

        info.appendChild(name);
        info.appendChild(controls);
        
        cardContent.appendChild(photo);
        cardContent.appendChild(info);

        // Handlers: минус — вычитаем шаг, округляем до шага от min, ограничиваем min..max
        if (btnMinus) btnMinus.addEventListener("click", (e) => {
          e.stopPropagation();
          const currentStateQty = Number(ingredientState?.get(ingId)?.quantity ?? currentQty);
          let newQty = currentStateQty - step;
          // Для переменного: если после вычитания получилось ≤0 — разрешаем 0 (на случай если min в данных не 0)
          if (isVariable && newQty <= 0) {
            newQty = 0;
          } else {
            if (step > 0) {
              const stepsFromMin = Math.round((newQty - min) / step);
              newQty = min + (stepsFromMin * step);
            }
            newQty = Math.max(min, Math.min(max, newQty));
          }
          if (newQty !== currentStateQty && typeof onIngredientChange === "function") {
            const prevState = ingredientState?.get(ingId);
            const nextState = prevState && typeof prevState === "object"
              ? { ...prevState, quantity: newQty }
              : { quantity: newQty };
            ingredientState?.set(ingId, nextState);
            refreshNutritionCard();
            onIngredientChange();
          }
        });

        if (btnPlus) btnPlus.addEventListener("click", (e) => {
          e.stopPropagation();
          if (isIngUnavailableForPlus()) {
            runtime.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
            return;
          }
          const currentStateQty = Number(ingredientState?.get(ingId)?.quantity ?? currentQty);
          let newQty = currentStateQty + step;
          if (step > 0) {
            const stepsFromMin = Math.round((newQty - min) / step);
            newQty = min + (stepsFromMin * step);
          }
          newQty = Math.max(min, Math.min(max, newQty));
          if (newQty !== currentStateQty && typeof onIngredientChange === "function") {
            const applied = runGuardedMutation(() => {
              const prevState = ingredientState?.get(ingId);
              const nextState = prevState && typeof prevState === "object"
                ? { ...prevState, quantity: newQty }
                : { quantity: newQty };
              ingredientState?.set(ingId, nextState);
            }, { showToastOnOut: true });
            if (!applied) {
              return;
            }
            refreshNutritionCard();
            onIngredientChange();
          }
        });

      } else {
        const controls = document.createElement("div");
        controls.className = "shop-pd-ingredient-controls shop-pd-ingredient-controls--fixed";
        controls.appendChild(qtyDisplay);

        info.appendChild(name);
        info.appendChild(controls);
        
        cardContent.appendChild(photo);
        cardContent.appendChild(info);
      }

      block.appendChild(cardContent);

      ingredientsCards.appendChild(block);
    });

    ingredientsCards.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest
        ? e.target.closest('[data-action="ingredient-minus"], [data-action="ingredient-plus"]')
        : null;
      if (!btn || !ingredientsCards.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();

      const block = btn.closest("[data-ingredient-id]");
      const ingId = Number(block?.getAttribute("data-ingredient-id") || 0);
      if (!Number.isFinite(ingId) || ingId <= 0) return;
      const ing = ingredients.find((item) => Number(item?.ingredient_id || 0) === ingId);
      if (!ing) return;

      const isVariableIng = ing.is_variable == null ? true : Number(ing.is_variable) === 1;
      if (!isVariableIng) return;

      const defaultQty = Number(ing.quantity ?? 1);
      const rawMin = ing.quantity_min != null && Number.isFinite(Number(ing.quantity_min)) ? Number(ing.quantity_min) : null;
      const min = rawMin !== null ? rawMin : 0;
      const max = ing.quantity_max != null ? Number(ing.quantity_max) : defaultQty;
      const step = ing.quantity_step != null ? Number(ing.quantity_step) : 1;
      const currentStateQty = Number(ingredientState?.get(ingId)?.quantity ?? defaultQty);
      const isPlus = btn.getAttribute("data-action") === "ingredient-plus";

      let newQty = currentStateQty + (isPlus ? step : -step);
      if (!isPlus && newQty <= 0) {
        newQty = 0;
      } else {
        if (step > 0) {
          const stepsFromMin = Math.round((newQty - min) / step);
          newQty = min + (stepsFromMin * step);
        }
        newQty = Math.max(min, Math.min(max, newQty));
      }
      if (newQty === currentStateQty) return;

      const applyNextQty = () => {
        const prevState = ingredientState?.get(ingId);
        const nextState = prevState && typeof prevState === "object"
          ? { ...prevState, quantity: newQty }
          : { quantity: newQty };
        ingredientState?.set(ingId, nextState);
      };

      if (isPlus) {
        const applied = runGuardedMutation(applyNextQty, { showToastOnOut: true });
        if (!applied) return;
      } else {
        applyNextQty();
      }

      refreshNutritionCard();
      if (typeof onIngredientChange === "function") onIngredientChange();
    }, true);

    scroll.appendChild(ingredientsWrap);
  }

  if (optionsWrap) {
    scroll.appendChild(optionsWrap);
  }

  appendProductDescriptionCard();
  appendProductNutritionCard();
  appendProductClientCompositionCard();

  const actionCard = runtime.createProductBuyXGetYActionCard(product);
  if (actionCard) scroll.appendChild(actionCard);

  wrap.appendChild(scroll);

  const footer = document.createElement("div");
  footer.className = "shop-pd-footer";

  const qtyWrap = document.createElement("div");
  qtyWrap.className = "qty-pill-wrap";
  if (qtyPill?.pill) qtyWrap.appendChild(qtyPill.pill);

  // ===== qty pill handlers (ТОЛЬКО ПОДКЛЮЧИЛИ КЛИКИ) =====
  if (qtyPill?.btnMinus && typeof onQtyMinus === "function") {
    qtyPill.btnMinus.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onQtyMinus();
    });
  }

  if (qtyPill?.btnPlus && typeof onQtyPlus === "function") {
    qtyPill.btnPlus.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onQtyPlus();
    });
  }

  if (qtyPill?.center && typeof onQtyCenterClick === "function") {
    qtyPill.center.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onQtyCenterClick();
    });
  }
  // =======================================================

  const actionBtn = document.createElement("button");
  actionBtn.type = "button";
  actionBtn.className = "shop-checkout-btn shop-pd-action";

  if (qtyPill?.pill) footer.appendChild(qtyWrap);
  footer.appendChild(actionBtn);
  wrap.appendChild(footer);

  return { wrap, actionBtn, qtyWrap, basePriceEl: null, refreshVariantAvailability, refreshNutritionCard, refreshPackaging, refreshPreorder, heroMedia: media };
}

  function renderComboDetailsInto(container, combo, { onBack, cartKey, prefillItem, favoriteButton, onSave, cartContext, isCurrent, presentation = false, onStepBack, saveLabel } = {}, context) {
    const allowIngredientChanges = !presentation && !document.body?.matches(".page-shop");
    const useProductOptions = !allowIngredientChanges;
    if (!container) return;
    const catalogOpenSeq = context.standaloneComboLoadSeq;
    const comboRenderScope = onSave ? null : context.storefrontCatalogScope();
    const comboRenderGeneration = context.storefrontCatalogGeneration;
    let comboDisposed = false;
    const isComboRenderCurrent = () => !comboDisposed && (!isCurrent || isCurrent()) && (!document.body.matches(".page-shop:not(.page-kso)")
      || catalogOpenSeq === context.standaloneComboLoadSeq);
    const isStandaloneComboPage = container === context.standaloneDetailsContent;
    const presentationShell = container.closest('.shop-product-immersive');
    const isModernCombo = !!presentationShell && (presentation || document.body.matches('.page-shop:not(.page-kso)'));
    const isModalComboPage = isModernCombo && !isStandaloneComboPage;
    let comboViewRevision = 0;
    let preparedComboFlight = null;
    let pendingComboFlight = null;
    const syncComboPresentationHeader = (picker = false) => {
      if (!isModernCombo) return;
      const mainScroll = cachedMainView?.querySelector('.shop-combo-detail-scroll')?.scrollTop || 0;
      presentationShell.style.setProperty('--product-header-progress', picker ? '1' : String(Math.min(1, mainScroll / 80)));
      const header = presentationShell.querySelector('.shop-details-page-header, .app-modal-header');
      const title = header?.querySelector('.shop-details-page-header-title, .app-modal-title');
      if (title) title.textContent = picker ? '\u0417\u0430\u043c\u0435\u043d\u0438\u0442\u044c \u0431\u043b\u044e\u0434\u043e' : (combo.title || '');
      const favorite = header?.querySelector('#shopDetailsPageFavoriteBtn, #shopSheetFavBtn');
      const token = context.getCustomerToken();
      if (favorite) favorite.classList.toggle('hidden', picker || !token || token.startsWith('g_') || favorite.disabled);
    };
    const syncComboCustomer = () => {
      if (!container.querySelector('.shop-combo-product-configuration')) syncComboPresentationHeader(container.classList.contains('shop-combo-replacing'));
    };
    if (isModernCombo) {
      window.addEventListener('shop:customer-profile-changed', syncComboCustomer);
      container.__shopProductPresentationCleanup = () => {
        comboDisposed = true;
        window.removeEventListener('shop:customer-profile-changed', syncComboCustomer);
        container.querySelector('.shop-combo-product-configuration')?.__shopProductPresentationCleanup?.();
        presentationShell.style.removeProperty('--product-header-progress');
        if (pendingComboFlight) {
          const flight = pendingComboFlight;
          pendingComboFlight = null;
          requestAnimationFrame(() => requestAnimationFrame(() => context.getSharedShopProductRuntime().animateProductCartFlight(flight)));
        }
        delete container.__shopProductPresentationCleanup;
      };
    }

    const comboIdForRender = Number(combo?.id || combo?.combo_id || 0);
    const isStaticComboView = !cartKey && !prefillItem;
    const shouldRandomizeInitialPreset = isStaticComboView;
    const canReuseStaticComboView =
      isStaticComboView &&
      !shouldRandomizeInitialPreset &&
      Number.isFinite(comboIdForRender) &&
      comboIdForRender > 0 &&
      container.__shopRenderedViewType === "combo" &&
      Number(container.__shopRenderedComboId || 0) === comboIdForRender &&
      container.__shopRenderedComboMain === true;
    if (canReuseStaticComboView) return;

    if (!isStaticComboView) {
      container.__shopRenderedViewType = "";
      container.__shopRenderedProductId = "";
      container.__shopRenderedComboId = "";
      container.__shopRenderedComboMain = false;
    }

    const blocks = Array.isArray(combo.blocks) ? (useProductOptions
      ? combo.blocks.map(block => ({ ...block, products: [...(block.products || [])] })) : combo.blocks) : [];
    const discountPercent = Number(combo.discount_percent) || 0;
    let comboQty = 1;
    const makeEmptyComboBlockState = () => ({
      product_id: null,
      variant_label: "",
      variant_group_id: null,
      variant_group_title: "",
      variant_unit: "",
      unit_id: null,
      ingredients_display: [],
      unit_price_override: null,
      unit_price_before_discount: null,
    });
    const selectionStateByBlock = blocks.map(() => makeEmptyComboBlockState());
    const configuredSelections = new Map();
    const pickerPreviewErrors = new Map();
    let configuringComboProduct = false;
    let expandedPickerProductIndex = null;
    let comboPickerRenderTimer = null;
    const COMBO_PICKER_GEAR_ROTATE_MS = 300;
    const comboProductPreviewCache = new Map();
    let cachedMainView = null;
    let cachedMainStateKey = "";
    let cachedPickerView = null;
    let cachedPickerStateKey = "";
    const pickerBlockHydrating = new Set();
    const pickerBlockPreviewLoading = new Set();
    const pickerDefaultsInitializedByBlock = new Set();

    const selectedIndexByBlock = blocks.map((block) => {
      const products = block.products || [];
      const defaultIdx = products.findIndex((p) => p.is_default);
      return defaultIdx >= 0 ? defaultIdx : 0;
    });

    function getComboPreviewFromProductPayload(prod) {
      if (useProductOptions) return null;
      const preview = prod?.preview && typeof prod.preview === "object" ? prod.preview : null;
      if (!preview) return null;
      const rawUnitPrice = preview.unit_price_before_discount != null && Number.isFinite(Number(preview.unit_price_before_discount))
        ? Number(preview.unit_price_before_discount)
        : null;
      return {
        variant_label: String(preview.variant_label || ""),
        variant_group_id: preview.variant_group_id != null ? Number(preview.variant_group_id) : null,
        variant_value_index: preview.variant_value_index != null ? Number(preview.variant_value_index) : null,
        variant_group_title: String(preview.variant_group_title || ""),
        variant_unit: String(preview.variant_unit || ""),
        unit_id: preview.unit_id != null ? Number(preview.unit_id) : null,
        ingredients_display: Array.isArray(preview.ingredients_display)
          ? preview.ingredients_display.map((ing) => cloneComboDraftValue(ing))
          : [],
        hasConfigurable: Boolean(preview.hasConfigurable),
        unit_price_before_discount: rawUnitPrice,
        unit_price_override: rawUnitPrice != null
          ? context.roundPrice(context.comboDiscountedPrice(rawUnitPrice, discountPercent))
          : (
            preview.unit_price_override != null && Number.isFinite(Number(preview.unit_price_override))
              ? Number(preview.unit_price_override)
              : null
          ),
        is_available: preview.is_available !== false,
      };
    }

    function resolveDesktopComboPanelBackHandler(overrideBack = null) {
      if (typeof overrideBack === "function") {
        return (event) => {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          if (event && typeof event.stopImmediatePropagation === "function") {
            event.stopImmediatePropagation();
          } else if (event && typeof event.stopPropagation === "function") {
            event.stopPropagation();
          }
          overrideBack();
        };
      }
      if (context.openProductCtx && typeof context.openProductCtx.onBack === "function") {
        return () => {
          context.openProductCtx.onBack();
        };
      }
      return () => {
        void context.restorePreviousPanel();
      };
    }

    function syncDesktopComboPanelHeader(overrideBack = null) {
      if (context.openCartSheetCtx || typeof context.setCartHeader !== "function") return;
      context.setCartHeader({
        title: "",
        hideTitle: true,
        showAddressChip: false,
        showProfileActions: false,
        showBack: true,
        onBack: resolveDesktopComboPanelBackHandler(overrideBack),
        showFav: true,
      });
    }

    function randomShuffle(list) {
      const arr = Array.isArray(list) ? list.slice() : [];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    }

    function getComboBlockUniqKey(block) {
      const products = Array.isArray(block?.products) ? block.products : [];
      const pids = products
        .map((p) => Number(p?.product_id || 0))
        .filter((id) => Number.isFinite(id) && id > 0)
        .sort((a, b) => a - b);
      return pids.join(",");
    }

    const editingComboItem = cartKey ? context.state.cart.find((x) => x.key === cartKey) : null;
    const seedComboItem = editingComboItem && String(editingComboItem?.type || "") === "combo"
      ? editingComboItem
      : (
        prefillItem &&
        (String(prefillItem?.type || "") === "combo" || Array.isArray(prefillItem?.selections))
          ? prefillItem
          : null
      );
    const isEditFromCart = !!(editingComboItem && String(editingComboItem?.type || "") === "combo");

    if (seedComboItem && (seedComboItem.selections || []).some((selection, index) =>
      !blocks[index]?.products?.some(product => Number(product.product_id) === Number(selection.product_id)))) {
      context.showToast('\u0421\u043e\u0441\u0442\u0430\u0432 \u043a\u043e\u043c\u0431\u043e \u0438\u0437\u043c\u0435\u043d\u0438\u043b\u0441\u044f. \u0423\u0434\u0430\u043b\u0438\u0442\u0435 \u043f\u043e\u0437\u0438\u0446\u0438\u044e \u0438 \u0441\u043e\u0431\u0435\u0440\u0438\u0442\u0435 \u043a\u043e\u043c\u0431\u043e \u0437\u0430\u043d\u043e\u0432\u043e.');
      onBack?.();
      return;
    }

    if (seedComboItem) {
      comboQty = Math.max(1, Number(seedComboItem.qty || seedComboItem.quantity || 1));
      const selList = Array.isArray(seedComboItem.selections) ? seedComboItem.selections : [];
      blocks.forEach((block, bi) => {
        const sel = selList[bi];
        if (sel && block.products && block.products.length) {
          const idx = block.products.findIndex((p) => Number(p.product_id) === Number(sel.product_id));
          selectedIndexByBlock[bi] = idx >= 0 ? idx : 0;
        }
        if (sel && selectionStateByBlock[bi]) {
          const st = selectionStateByBlock[bi];
          st.product_id = Number(sel.product_id) || null;
          st.variant_label = String(sel.variant_label || "");
          st.variant_group_id = sel.variant_group_id != null ? Number(sel.variant_group_id) : null;
          st.variant_value_index = sel.variant_value_index != null ? Number(sel.variant_value_index) : null;
          st.variant_group_title = String(sel.variant_group_title || "");
          st.variant_unit = String(sel.variant_unit || "");
          st.unit_id = sel.unit_id != null ? Number(sel.unit_id) : null;
          st.ingredients_display = Array.isArray(sel.ingredients_display) ? sel.ingredients_display : [];
          if (Array.isArray(sel.option_items)) st.option_items = cloneComboDraftValue(sel.option_items);
          if (Array.isArray(sel.option_item_ids)) st.option_item_ids = sel.option_item_ids.slice();
          st.unit_price_override = sel.unit_price_override != null ? Number(sel.unit_price_override) : null;
          st.unit_price_before_discount = null;
        }
      });
    }

    function applyRandomizedInitialSelections() {
      if (!shouldRandomizeInitialPreset || seedComboItem) return;
      if (!Array.isArray(blocks) || !blocks.length) return;

      const blockOrder = randomShuffle(blocks.map((_b, idx) => idx));
      const usedByGroup = new Map();

      for (const blockIndex of blockOrder) {
        const block = blocks[blockIndex];
        const products = Array.isArray(block?.products) ? block.products : [];
        if (!products.length) continue;

        const groupKey = getComboBlockUniqKey(block);
        const usedSet = usedByGroup.get(groupKey) || new Set();
        if (!usedByGroup.has(groupKey)) usedByGroup.set(groupKey, usedSet);

        const allIndices = randomShuffle(products.map((_p, idx) => idx));
        const preferred = allIndices.filter((idx) => {
          const pid = Number(products[idx]?.product_id || 0);
          return Number.isFinite(pid) && pid > 0 && !usedSet.has(pid);
        });
        const fallback = allIndices.filter((idx) => !preferred.includes(idx));
        const attempts = preferred.concat(fallback);

        let chosenIdx = -1;
        for (const idx of attempts) {
          if (canUseComboBlockSelectionAtIndex(blockIndex, idx)) {
            chosenIdx = idx;
            break;
          }
        }
        if (chosenIdx < 0) chosenIdx = Number(selectedIndexByBlock[blockIndex] || 0);

        selectedIndexByBlock[blockIndex] = chosenIdx;
        const chosenPid = Number(products[chosenIdx]?.product_id || 0);
        if (Number.isFinite(chosenPid) && chosenPid > 0) usedSet.add(chosenPid);

        const draftState = selectionStateByBlock[blockIndex];
        if (draftState && Number(draftState.product_id || 0) !== chosenPid) {
          Object.keys(draftState).forEach((k) => delete draftState[k]);
          Object.assign(draftState, makeEmptyComboBlockState());
        }
      }
    }

    function getSelectedProduct(blockIndex) {
      const block = blocks[blockIndex];
      if (!block || !block.products || !block.products.length) return null;
      const rawIdx = Number(selectedIndexByBlock[blockIndex]);
      const idx = Number.isFinite(rawIdx) ? rawIdx : 0;
      return block.products[Math.max(0, Math.min(idx, block.products.length - 1))];
    }

    function totalPrice() {
      const sumOld = blocks.reduce((sum, _, blockIndex) => {
        const p = getSelectedProduct(blockIndex);
        if (!p) return sum;
        const state = selectionStateByBlock[blockIndex] || {};
        const oldPrice = state.unit_price_before_discount != null && Number.isFinite(state.unit_price_before_discount)
          ? Number(state.unit_price_before_discount)
          : Number(p.price) || 0;
        return sum + oldPrice;
      }, 0);
      return context.roundPrice(context.comboDiscountedPrice(sumOld, discountPercent));
    }

    let comboSavePending = false;
    async function saveComboToCart({ qty }) {
      if (!isComboRenderCurrent()) return;
      if (onSave) {
        const selections = buildComboSelections();
        if (selections.length !== blocks.length || !canUseComboDraftQtyLocal(qty)) {
          context.showToast("\u041d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
          return;
        }
        await onSave({ qty: Math.max(1, Number(qty) || 1), selections });
        return;
      }
      const scope = context.storefrontCatalogScope();
      const generation = context.storefrontCatalogGeneration;
      if (!context.isKsoCatalogCache && (scope !== comboRenderScope || generation !== comboRenderGeneration)) {
        context.showToast('\u041a\u0430\u0442\u0430\u043b\u043e\u0433 \u0438\u0437\u043c\u0435\u043d\u0438\u043b\u0441\u044f. \u041e\u0442\u043a\u0440\u043e\u0439\u0442\u0435 \u043a\u043e\u043c\u0431\u043e \u043f\u043e\u0432\u0442\u043e\u0440\u043d\u043e');
        return;
      }
      const previousCartSnapshot = context.cloneCartState(context.state.cart);
      const cartInputKey = JSON.stringify(previousCartSnapshot);
      let cartMutated = false;
      const selections = buildComboSelections();
      if (!selections.length || selections.length !== blocks.length) {
        context.showToast('\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0442\u043e\u0432\u0430\u0440 \u0432 \u043a\u0430\u0436\u0434\u043e\u043c \u0431\u043b\u043e\u043a\u0435 \u043a\u043e\u043c\u0431\u043e');
        return;
      }
      const comboId = combo.id;
      const desiredQty = Math.max(1, Number(qty) || 1);
      const draftSumOld = calculateComboOldSum();
      const draftCart = context.cloneCartState(context.state.cart);
      if (isEditFromCart && cartKey) {
        const draftItem = draftCart.find((x) => x.key === cartKey);
        if (!draftItem) return;
        draftItem.qty = desiredQty;
        draftItem.selections = selections;
        draftItem.unit_price_before_discount = context.roundPrice(draftSumOld);
      } else {
        draftCart.push({
          key: `combo-draft-${comboId}`,
          type: "combo",
          combo_id: comboId,
          combo_title: combo.title || "Комбо",
          category_id: combo.category_id != null ? Number(combo.category_id) : null,
          combo_category_id: combo.category_id != null ? Number(combo.category_id) : null,
          qty: desiredQty,
          selections,
          unit_price_before_discount: context.roundPrice(draftSumOld),
        });
      }
      const affectedProducts = [...collectComboDraftProductIds(selections)];
      const hasLocalStock = isModernCombo && affectedProducts.length > 0 && affectedProducts.every(pid => {
        const entry = context.getStockLevelEntry(pid);
        return entry && (entry.isUnlimited || (entry.qty != null && Number.isFinite(Number(entry.qty))));
      });
      if (hasLocalStock) {
        if (!canUseComboDraftForProductIdsLocal(draftCart, affectedProducts)) {
          context.showToast('\u041d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438');
          return;
        }
      } else {
        try {
          const payload = context.buildStockCheckItemsPayloadFromResolved(context.cartItemsResolved(draftCart));
          const draftCheck = await context.checkStockForItemsPayload(payload, {
            showToastOnOut: true,
            toastMessage: "\u041d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438",
            refreshOnOut: false,
          });
          if (!draftCheck.available) return;
        } catch (e) {
          console.warn("Stock check before combo add failed:", e);
          return;
        }
      }
      if (!isComboRenderCurrent() || scope !== context.storefrontCatalogScope()) return;
      if (generation !== context.storefrontCatalogGeneration || cartInputKey !== JSON.stringify(context.cloneCartState(context.state.cart))
          || JSON.stringify(selections) !== JSON.stringify(buildComboSelections()) || desiredQty !== Math.max(1, Number(comboQty) || 1)) {
        context.showToast('\u0414\u0430\u043d\u043d\u044b\u0435 \u0438\u0437\u043c\u0435\u043d\u0438\u043b\u0438\u0441\u044c. \u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u0435 \u0441\u043e\u0445\u0440\u0430\u043d\u0435\u043d\u0438\u0435 \u043a\u043e\u043c\u0431\u043e');
        return;
      }
      if (isEditFromCart && cartKey) {
        const cartItem = context.state.cart.find((x) => x.key === cartKey);
        if (cartItem) {
          const sumOld = draftSumOld;
          cartItem.qty = desiredQty;
          cartItem.selections = selections;
          cartItem.unit_price_before_discount = context.roundPrice(sumOld);
          context.applyAutoAddRules();
          context.saveCart();
          if (typeof context.scheduleSyncAllProductCardsFromCart === "function") context.scheduleSyncAllProductCardsFromCart();
          if (typeof context.refreshCartUiAfterMutation === "function") {
            context.refreshCartUiAfterMutation({
              reason: "combo.edit",
              changedCartKeys: [cartKey],
            });
          } else {
            context.renderCart();
            context.updateCartBadge();
          }
          cartMutated = true;
          if (typeof onBack === "function") onBack();
        }
      } else {
        const key = "combo-" + comboId + "-" + Date.now();
        const sumOld = draftSumOld;
        context.state.cart.push({
          key,
          type: "combo",
          combo_id: comboId,
          combo_title: combo.title || "Комбо",
          category_id: combo.category_id != null ? Number(combo.category_id) : null,
          combo_category_id: combo.category_id != null ? Number(combo.category_id) : null,
          qty: desiredQty,
          selections,
          unit_price_before_discount: context.roundPrice(sumOld),
        });
        context.applyAutoAddRules();
        context.saveCart();
        if (typeof context.scheduleSyncAllProductCardsFromCart === "function") context.scheduleSyncAllProductCardsFromCart();
        if (typeof context.refreshCartUiAfterMutation === "function") {
          context.refreshCartUiAfterMutation({
            reason: "combo.add",
            changedCartKeys: [key],
          });
        } else {
          context.renderCart();
          context.updateCartBadge();
        }
        cartMutated = true;
        if (isModernCombo && preparedComboFlight) {
          pendingComboFlight = { comboId: Number(comboId), prepared: preparedComboFlight };
        }
        if (typeof onBack === "function") onBack();
      }
      if (cartMutated) {
        context.queueCartStockRecheck(previousCartSnapshot, {
          toastMessage: "Больше нет в наличии",
        });
      }
    }

    function renderFooter({ onAdd, backOnly = false, actionLabel = "в корзину", onQtyChanged } = {}) {
      const footer = document.createElement("div");
      footer.className = "shop-pd-footer shop-combo-footer";

      const qtyWrap = document.createElement("div");
      qtyWrap.className = "qty-pill-wrap";

      const qtyPill = context.createQtyPill({
        variant: "muted",
        centerText: String(comboQty),
        minusEnabled: comboQty > 1,
        plusEnabled: true,
      });

      const qtyPills = [qtyPill];

      function syncQtyControls() {
        const minusDisabled = comboQty <= 1;
        const plusDisabled = !canUseComboDraftQtyLocal(Math.max(1, Number(comboQty) + 1));
        qtyPills.forEach((pillRef) => {
          if (!pillRef) return;
          if (pillRef.center) pillRef.center.textContent = String(comboQty);
          if (pillRef.btnMinus) {
            pillRef.btnMinus.disabled = minusDisabled;
            pillRef.btnMinus.classList.toggle("is-disabled", minusDisabled);
          }
          if (pillRef.btnPlus) {
            pillRef.btnPlus.disabled = plusDisabled;
            pillRef.btnPlus.classList.toggle("is-disabled", plusDisabled);
          }
        });
      }

      function applyQtyDelta(delta) {
        const safeDelta = Number(delta || 0);
        if (!Number.isFinite(safeDelta) || safeDelta === 0) return false;
        if (safeDelta < 0) {
          if (comboQty <= 1) {
            syncQtyControls();
            return false;
          }
          comboQty = Math.max(1, comboQty + safeDelta);
          syncQtyControls();
          updateFooterAction();
          if (typeof onQtyChanged === "function") onQtyChanged(comboQty);
          return true;
        }
        const nextQty = Math.max(1, comboQty + safeDelta);
        const allowed = canUseComboDraftQtyLocal(nextQty);
        if (!allowed) {
          context.showToast("Больше нет в наличии");
          syncQtyControls();
          return false;
        }
        comboQty = nextQty;
        syncQtyControls();
        updateFooterAction();
        if (typeof onQtyChanged === "function") onQtyChanged(comboQty);
        return true;
      }

      qtyPill.btnPlus.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyQtyDelta(+1);
      });

      qtyPill.btnMinus.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyQtyDelta(-1);
      });

      qtyWrap.appendChild(qtyPill.pill);

      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "shop-checkout-btn shop-pd-action shop-combo-action";

      function updateFooterAction() {
        if (backOnly) {
          actionBtn.innerHTML = '<span class="shop-pd-action-label">' + context.escapeHtml(actionLabel) + '</span>';
          return;
        }
        const total = context.roundPrice(totalPrice() * comboQty);
        const sumOld = blocks.reduce((s, _, blockIndex) => {
          const p = getSelectedProduct(blockIndex);
          if (!p) return s;
          const state = selectionStateByBlock[blockIndex] || {};
          const oldPrice = state.unit_price_before_discount != null && Number.isFinite(state.unit_price_before_discount)
            ? Number(state.unit_price_before_discount)
            : Number(p.price) || 0;
          return s + oldPrice;
        }, 0);
        const totalOld = context.roundPrice(sumOld * comboQty);
        const showOld = totalOld > total;

        const pricesHtml = `
          <span class="shop-pd-action-prices">
            ${showOld ? `<span class="shop-pd-action-old">${context.money(totalOld)}</span>` : ""}
            <span class="shop-checkout-total shop-pd-action-price">${context.money(total)}</span>
          </span>
        `;

        actionBtn.innerHTML = `
          ${pricesHtml}
          <span class="shop-pd-action-label">${actionLabel}</span>
        `;
        syncQtyControls();
      }
      updateFooterAction();

      // На мобилке привязываем футер комбо к блоку над навигацией (как у товаров)
      const isMobileCombo = window.matchMedia("(max-width: 768px)").matches || (document.body?.classList.contains("page-kso") && container === context.standaloneDetailsContent);
      if (isMobileCombo && !backOnly && (context.openCartSheetCtx || container === context.standaloneDetailsContent) && context.elMobileProductActions && context.elMobileQtyWrap && context.elMobileAddToCartBtn) {
        footer.style.display = "none";
        context.elMobileCartActions.classList.add("hidden");
        if (context.elMobileCartActionsCart) context.elMobileCartActionsCart.classList.add("hidden");
        if (context.elMobileCartActionsCheckout) context.elMobileCartActionsCheckout.classList.add("hidden");
        context.elMobileProductActions.classList.remove("hidden");

        const syncMobileFromFooter = () => {
          context.elMobileProductActions.classList.toggle('is-combo-return', backOnly);
          context.elMobileQtyWrap.hidden = backOnly;
          context.elMobileAddToCartBtn.querySelector('.shop-pd-action-prices')?.classList.toggle('hidden', backOnly);
          const priceEl = actionBtn.querySelector(".shop-pd-action-price");
          const labelEl = actionBtn.querySelector(".shop-pd-action-label");
          const oldPriceEl = actionBtn.querySelector(".shop-pd-action-old");
          if (priceEl && context.elMobileProductPrice) context.elMobileProductPrice.textContent = priceEl.textContent;
          if (labelEl && context.elMobileProductLabel) context.elMobileProductLabel.textContent = labelEl.textContent;
          const mobileOldPrice = context.elMobileAddToCartBtn?.querySelector(".shop-pd-action-old");
          if (mobileOldPrice) {
            if (oldPriceEl && oldPriceEl.textContent.trim()) {
              mobileOldPrice.textContent = oldPriceEl.textContent;
              mobileOldPrice.classList.remove("hidden");
            } else {
              mobileOldPrice.textContent = "";
              mobileOldPrice.classList.add("hidden");
            }
          }
          const center = context.elMobileQtyWrap.querySelector(".qty-pill__center");
          if (center) center.textContent = String(comboQty);
          const minusBtn = context.elMobileQtyWrap.querySelector(".qty-pill__btn--minus");
          if (minusBtn) {
            const minusDisabled = comboQty <= 1;
            minusBtn.disabled = minusDisabled;
            minusBtn.classList.toggle("is-disabled", minusDisabled);
          }
          const plusBtn = context.elMobileQtyWrap.querySelector(".qty-pill__btn--plus");
          if (plusBtn) {
            const plusDisabled = !canUseComboDraftQtyLocal(Math.max(1, Number(comboQty) + 1));
            plusBtn.disabled = plusDisabled;
            plusBtn.classList.toggle("is-disabled", plusDisabled);
          }
        };

        const origUpdateFooterAction = updateFooterAction;
        updateFooterAction = () => {
          origUpdateFooterAction();
          syncMobileFromFooter();
        };

        context.elMobileQtyWrap.innerHTML = "";
        const clonedPill = qtyPill.pill.cloneNode(true);
        context.elMobileQtyWrap.appendChild(clonedPill);
        const clonedMinus = clonedPill.querySelector(".qty-pill__btn--minus");
        const clonedPlus = clonedPill.querySelector(".qty-pill__btn--plus");
        const clonedCenter = clonedPill.querySelector(".qty-pill__center");
        if (clonedMinus && clonedPlus && clonedCenter) {
          qtyPills.push({
            pill: clonedPill,
            btnMinus: clonedMinus,
            btnPlus: clonedPlus,
            center: clonedCenter,
          });
        }
        if (clonedMinus) {
          clonedMinus.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            applyQtyDelta(-1);
          });
        }
        if (clonedPlus) {
          clonedPlus.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            applyQtyDelta(+1);
          });
        }

        if (context.mobileProductActionsState.onAddToCart) {
          context.elMobileAddToCartBtn.removeEventListener("click", context.mobileProductActionsState.onAddToCart);
        }
        context.mobileProductActionsState.onAddToCart = () => actionBtn.click();
        context.elMobileAddToCartBtn.addEventListener("click", context.mobileProductActionsState.onAddToCart);

        syncMobileFromFooter();
      }

      actionBtn.addEventListener("click", async () => {
        if (comboSavePending || typeof onAdd !== "function") return;
        comboSavePending = true;
        actionBtn.disabled = true;
        try { await onAdd({ qty: comboQty }); }
        catch (error) {
          console.error("Combo cart save failed:", error);
          context.showToast("\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0441\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u043a\u043e\u043c\u0431\u043e");
        } finally {
          comboSavePending = false;
          actionBtn.disabled = false;
        }
      });

      qtyWrap.hidden = backOnly;
      footer.classList.toggle('is-combo-return', backOnly);
      footer.appendChild(qtyWrap);
      footer.appendChild(actionBtn);
      return { footer, updateFooterAction };
    }

    function buildComboSelections() {
      const items = blocks.map((_block, blockIndex) => {
        const p = getSelectedProduct(blockIndex);
        if (!p) return null;
        const stateRaw = selectionStateByBlock[blockIndex] || {};
        const stateProductId = Number(stateRaw.product_id || 0);
        const selectedProductId = Number(p.product_id || 0);
        const state = stateProductId === selectedProductId
          ? stateRaw
          : makeEmptyComboBlockState();
        const oldPrice = state.unit_price_before_discount != null && Number.isFinite(state.unit_price_before_discount)
          ? Number(state.unit_price_before_discount)
          : Number(p.price) || 0;
        return { blockIndex, p, state, oldPrice };
      }).filter(Boolean);
      const sumOld = items.reduce((s, it) => s + it.oldPrice, 0);
      const totalDisc = totalPrice();
      let assigned = 0;
      const useProportional = sumOld > 0 && Number.isFinite(sumOld);
      return items.map((it, i) => {
        const isLast = i === items.length - 1;
        const unit_price_override = useProportional
          ? (isLast ? context.roundPrice(totalDisc - assigned) : context.roundPrice((it.oldPrice / sumOld) * totalDisc))
          : (it.state.unit_price_override != null && Number.isFinite(it.state.unit_price_override) ? Number(it.state.unit_price_override) : context.roundPrice(context.comboDiscountedPrice(it.oldPrice, discountPercent)));
        assigned += unit_price_override;
        return {
          ...(onSave ? {
            block_index: it.blockIndex,
            block_title: blocks[it.blockIndex]?.block_title || "",
            unit_price_before_discount: it.oldPrice,
          } : {}),
          product_id: it.p.product_id,
          block_id: blocks[it.blockIndex]?.block_id,
          option_items: cloneComboDraftValue(it.state.option_items || []),
          option_item_ids: (it.state.option_items || []).map(option => Number(option.id)),
          product_name: it.p.product_name || "",
          product_photo: it.p.product_photo || null,
          unit_price_override,
          variant_label: it.state.variant_label || "",
          variant_group_id: it.state.variant_group_id != null ? Number(it.state.variant_group_id) : null,
          variant_value_index: it.state.variant_value_index,
          unit_id: it.state.unit_id != null ? Number(it.state.unit_id) : null,
          variant_group_title: it.state.variant_group_title || "",
          variant_unit: it.state.variant_unit || "",
          ingredients_display: it.state.ingredients_display || [],
        };
      });
    }

    function calculateComboOldSum() {
      return blocks.reduce((sum, _block, blockIndex) => {
        const p = getSelectedProduct(blockIndex);
        if (!p) return sum;
        const st = selectionStateByBlock[blockIndex] || {};
        const oldP = st.unit_price_before_discount != null && Number.isFinite(st.unit_price_before_discount)
          ? Number(st.unit_price_before_discount)
          : Number(p.price) || 0;
        return sum + oldP;
      }, 0);
    }

    function buildCurrentComboFavoriteSnapshot() {
      const selections = buildComboSelections();
      if (!selections.length) return null;

      const comboId = Number(combo?.id || 0);
      if (!Number.isFinite(comboId) || comboId <= 0) return null;

      const safeQty = Math.max(1, Number(comboQty || 1));
      const oldUnitPrice = context.roundPrice(calculateComboOldSum());
      const unitPrice = context.roundPrice(
        selections.reduce((sum, sel) => sum + Number(sel?.unit_price_override || 0), 0)
      );

      const resolvedComboItem = {
        type: "combo",
        combo_id: comboId,
        combo_title: combo.title || "Комбо",
        category_id: combo.category_id != null ? Number(combo.category_id) : null,
        combo_category_id: combo.category_id != null ? Number(combo.category_id) : null,
        qty: safeQty,
        selections,
        unit_price_override: unitPrice,
        unit_price_before_discount: oldUnitPrice,
      };

      const showOld = oldUnitPrice > unitPrice;
      return context.buildFavoriteSnapshotFromResolvedItem(resolvedComboItem, {
        oldLineTotal: showOld ? context.roundPrice(oldUnitPrice * safeQty) : null,
      });
    }

    if (favoriteButton) {
      favoriteButton.classList.remove("is-active", "is-busy");
      delete favoriteButton.dataset.favoriteId;
      context.bindFavoriteButtonsForCartRow(
        [favoriteButton],
        () => buildCurrentComboFavoriteSnapshot()
      );
    }

    function cloneComboDraftValue(value) {
      if (Array.isArray(value)) return value.map((v) => cloneComboDraftValue(v));
      if (value && typeof value === "object") {
        const out = {};
        Object.keys(value).forEach((k) => {
          out[k] = cloneComboDraftValue(value[k]);
        });
        return out;
      }
      return value;
    }

    function snapshotComboDraftState() {
      return {
        selectedIndexByBlock: selectedIndexByBlock.slice(),
        selectionStateByBlock: cloneComboDraftValue(selectionStateByBlock),
        expandedPickerProductIndex,
      };
    }

    function restoreComboDraftState(snapshot) {
      const selectedSnapshot = Array.isArray(snapshot?.selectedIndexByBlock)
        ? snapshot.selectedIndexByBlock
        : [];
      for (let i = 0; i < selectedIndexByBlock.length; i++) {
        const next = Number(selectedSnapshot[i]);
        if (Number.isFinite(next)) {
          selectedIndexByBlock[i] = next;
        }
      }

      const stateSnapshot = Array.isArray(snapshot?.selectionStateByBlock)
        ? snapshot.selectionStateByBlock
        : [];
      for (let i = 0; i < selectionStateByBlock.length; i++) {
        const stateRow = stateSnapshot[i];
        const sourceState = stateRow && typeof stateRow === "object"
          ? cloneComboDraftValue(stateRow)
          : makeEmptyComboBlockState();
        const targetState = selectionStateByBlock[i] && typeof selectionStateByBlock[i] === "object"
          ? selectionStateByBlock[i]
          : makeEmptyComboBlockState();
        Object.keys(targetState).forEach((k) => {
          if (!(k in sourceState)) delete targetState[k];
        });
        Object.keys(sourceState).forEach((k) => {
          targetState[k] = sourceState[k];
        });
        selectionStateByBlock[i] = targetState;
      }

      expandedPickerProductIndex = snapshot?.expandedPickerProductIndex ?? null;
    }

    function buildComboMainStateKey() {
      try {
        return JSON.stringify({
          qty: Math.max(1, Number(comboQty || 1)),
          selectedIndexByBlock: selectedIndexByBlock.slice(),
          selectionStateByBlock: cloneComboDraftValue(selectionStateByBlock),
        });
      } catch {
        return String(Date.now());
      }
    }

    function buildComboPickerStateKey(blockIndex) {
      try {
        return JSON.stringify({
          blockIndex: Number(blockIndex || 0),
          qty: Math.max(1, Number(comboQty || 1)),
          selectedIndexByBlock: selectedIndexByBlock.slice(),
          selectionStateByBlock: cloneComboDraftValue(selectionStateByBlock),
          expandedPickerProductIndex,
        });
      } catch {
        return `${Number(blockIndex || 0)}:${Date.now()}`;
      }
    }

    function buildDraftComboCart(desiredQty) {
      const selections = buildComboSelections();
      if (!selections.length) return null;

      const safeQty = Math.max(1, Number(desiredQty) || 1);
      const comboId = combo.id;
      const draftSumOld = calculateComboOldSum();
      const draftCart = context.cloneCartState(context.state.cart);

      if (isEditFromCart && cartKey) {
        const draftItem = draftCart.find((x) => x.key === cartKey);
        if (!draftItem) return null;
        draftItem.qty = safeQty;
        draftItem.selections = selections;
        draftItem.unit_price_before_discount = context.roundPrice(draftSumOld);
      } else {
        draftCart.push({
          key: `combo-draft-${comboId}`,
          type: "combo",
          combo_id: comboId,
          combo_title: combo.title || "Комбо",
          category_id: combo.category_id != null ? Number(combo.category_id) : null,
          combo_category_id: combo.category_id != null ? Number(combo.category_id) : null,
          qty: safeQty,
          selections,
          unit_price_before_discount: context.roundPrice(draftSumOld),
        });
      }

      return draftCart;
    }

    function collectComboDraftProductIds(selections) {
      const ids = new Set();
      (Array.isArray(selections) ? selections : []).forEach((sel) => {
        const productId = Number(sel?.product_id || 0);
        if (Number.isFinite(productId) && productId > 0) {
          ids.add(productId);
          if (typeof context.getProductIngredientRequirementsSync === "function") {
            const requirements = context.getProductIngredientRequirementsSync(productId);
            if (requirements === null && typeof context.ensureProductIngredientRequirements === "function") {
              context.ensureProductIngredientRequirements(productId).catch(() => {});
            }
            if (requirements instanceof Map) {
              requirements.forEach((_requiredQty, depPid) => {
                const id = Number(depPid || 0);
                if (Number.isFinite(id) && id > 0) ids.add(id);
              });
            }
          }
        }
        for (const option of sel.option_items || []) {
          const target = Number(option.target_product_id || option.product_id);
          if (target > 0) ids.add(target);
        }
        const ingredients = Array.isArray(sel?.ingredients_display) ? sel.ingredients_display : [];
        ingredients.forEach((ing) => {
          const ingId = Number(ing?.ingredient_id || ing?.product_id || 0);
          if (Number.isFinite(ingId) && ingId > 0) ids.add(ingId);
        });
      });
      return ids;
    }

    function canUseComboDraftQtyLocal(desiredQty) {
      const draftCart = buildDraftComboCart(desiredQty);
      if (!draftCart) return false;
      const affectedProducts = collectComboDraftProductIds(buildComboSelections());
      for (const pid of affectedProducts) {
        const stockEntry = context.getStockLevelEntry(pid);
        if (!stockEntry || stockEntry.qty === null || stockEntry.qty === undefined || stockEntry.isUnlimited) {
          continue;
        }
        const stockQty = Number(stockEntry.qty);
        if (!Number.isFinite(stockQty)) continue;
        const consumed = context.calcProductStockConsumed(pid, draftCart);
        if (consumed > stockQty + 1e-9) return false;
      }
      return true;
    }

    function canUseComboDraftForProductIdsLocal(draftCart, productIds) {
      const ids = Array.isArray(productIds)
        ? productIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
        : [];
      if (!ids.length) return true;

      if (typeof context.canUseCartDraftForProductIds === "function") {
        try {
          return context.canUseCartDraftForProductIds(draftCart, ids) !== false;
        } catch {}
      }

      for (const pid of ids) {
        const stockEntry = context.getStockLevelEntry(pid);
        if (!stockEntry || stockEntry.qty === null || stockEntry.qty === undefined || stockEntry.isUnlimited) {
          continue;
        }
        const stockQty = Number(stockEntry.qty);
        if (!Number.isFinite(stockQty)) continue;
        const consumed = context.calcProductStockConsumed(pid, draftCart);
        if (consumed > stockQty + 1e-9) return false;
      }
      return true;
    }

    function canUseComboBlockSelectionAtIndex(blockIndex, candidateIndex, { preview = null } = {}) {
      const block = blocks[blockIndex];
      if (!block || !Array.isArray(block.products)) return false;
      const prod = block.products[candidateIndex];
      if (!prod || preview?.is_available === false) return false;
      const productId = Number(prod.product_id || 0);
      if (!Number.isFinite(productId) || productId <= 0) return false;
      if (prod.is_available === false || Number(prod.is_available) === 0) return false;
      const cachedProduct = context.state.productCache instanceof Map ? context.state.productCache.get(productId) : null;
      if (cachedProduct && !context.isProductAvailable(cachedProduct)) return false;
      const stockEntry = typeof context.getStockLevelEntry === "function" ? context.getStockLevelEntry(productId) : null;
      if (stockEntry) {
        if (stockEntry.isAvailable !== undefined && stockEntry.isAvailable !== null && !stockEntry.isAvailable) return false;
        if (stockEntry.qty !== undefined && stockEntry.qty !== null && !stockEntry.isUnlimited && Number(stockEntry.qty) <= 0) return false;
      }

      const snapshot = snapshotComboDraftState();
      try {
        selectedIndexByBlock[blockIndex] = candidateIndex;
        const draftState = selectionStateByBlock[blockIndex];
        if (preview && typeof preview === "object") {
          applyComboPreviewToBlockState(draftState, productId, preview);
        } else if (draftState && Number(draftState.product_id || 0) !== productId) {
          Object.keys(draftState).forEach((k) => delete draftState[k]);
          Object.assign(draftState, makeEmptyComboBlockState());
        }

        const draftCart = buildDraftComboCart(Math.max(1, Number(comboQty) || 1));
        if (!draftCart) return false;
        const selections = buildComboSelections();
        const targetSelection =
          selections[blockIndex] ||
          selections.find((sel) => Number(sel?.product_id || 0) === productId) ||
          null;
        if (!targetSelection) return false;
        const affectedProducts = collectComboDraftProductIds([targetSelection]);
        return canUseComboDraftForProductIdsLocal(draftCart, Array.from(affectedProducts));
      } catch {
        return false;
      } finally {
        restoreComboDraftState(snapshot);
      }
    }

    function applyComboPreviewToBlockState(blockState, productId, preview) {
      if (!blockState || typeof blockState !== "object") return;
      const pid = Number(productId || 0);
      const safePreview = preview && typeof preview === "object" ? preview : {};
      blockState.product_id = Number.isFinite(pid) && pid > 0 ? pid : null;
      blockState.variant_label = String(safePreview.variant_label || "");
      blockState.variant_group_id = safePreview.variant_group_id != null
        ? Number(safePreview.variant_group_id)
        : null;
      blockState.variant_value_index = safePreview.variant_value_index != null
        ? Number(safePreview.variant_value_index)
        : null;
      blockState.variant_group_title = String(safePreview.variant_group_title || "");
      blockState.variant_unit = String(safePreview.variant_unit || "");
      blockState.unit_id = safePreview.unit_id != null ? Number(safePreview.unit_id) : null;
      const previewIngredients = Array.isArray(safePreview.ingredients_display)
        ? safePreview.ingredients_display
        : [];
      blockState.ingredients_display = previewIngredients.map((ing) => cloneComboDraftValue(ing));
      if (Array.isArray(safePreview.option_items)) {
        blockState.option_items = cloneComboDraftValue(safePreview.option_items);
        blockState.option_item_ids = safePreview.option_items.map(option => Number(option.id));
      }
      blockState.unit_price_override = safePreview.unit_price_override != null && Number.isFinite(Number(safePreview.unit_price_override))
        ? Number(safePreview.unit_price_override)
        : null;
      blockState.unit_price_before_discount = safePreview.unit_price_before_discount != null && Number.isFinite(Number(safePreview.unit_price_before_discount))
        ? Number(safePreview.unit_price_before_discount)
        : null;
    }

    function canUseComboPickerCandidateWithPreview(blockIndex, candidateIndex, preview, { scope = "block" } = {}) {
      if (scope === "full") {
        const block = blocks[blockIndex];
        if (!block || !Array.isArray(block.products)) return false;
        const prod = block.products[candidateIndex];
        if (!prod) return false;
        const productId = Number(prod.product_id || 0);
        if (!Number.isFinite(productId) || productId <= 0) return false;
        const snapshot = snapshotComboDraftState();
        try {
          selectedIndexByBlock[blockIndex] = candidateIndex;
          const draftState = selectionStateByBlock[blockIndex];
          applyComboPreviewToBlockState(draftState, productId, preview);
          return canUseComboDraftQtyLocal(Math.max(1, Number(comboQty) || 1));
        } catch {
          return false;
        } finally {
          restoreComboDraftState(snapshot);
        }
      }
      return canUseComboBlockSelectionAtIndex(blockIndex, candidateIndex, { preview });
    }

    async function canUseComboDraftQty(desiredQty, { showToastOnOut = true } = {}) {
      const draftCart = buildDraftComboCart(desiredQty);
      if (!draftCart) return false;
      const payload = context.buildStockCheckItemsPayloadFromResolved(context.cartItemsResolved(draftCart));
      const check = await context.checkStockForItemsPayload(payload, {
        showToastOnOut,
        toastMessage: "\u041d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438",
      refreshOnOut: false,
      });
      return check.available;
    }

    async function guardComboDraftMutation(
      mutator,
      { showToastOnOut = true, onReject } = {}
    ) {
      if (typeof mutator !== "function") return false;
      const snapshot = snapshotComboDraftState();
      try {
        await mutator();
        const allowed = canUseComboDraftQtyLocal(Math.max(1, Number(comboQty) || 1));
        if (allowed) return true;
      } catch (e) {
        console.warn("Combo draft stock check failed:", e);
      }
      restoreComboDraftState(snapshot);
      if (showToastOnOut) {
        context.showToast("Больше нет в наличии");
      }
      if (typeof onReject === "function") {
        try { onReject(); } catch {}
      }
      return false;
    }

    let comboHydratedOnce = false;

    async function hydrateBlockSelection(blockIndex, opts = {}) {
      const options = opts && typeof opts === "object" ? opts : {};
      const useRandomizer = options.useRandomizer === true;
      const preferSavedState = options.preferSavedState !== false;
      const block = blocks[blockIndex];
      if (!block) return;
      const prod = getSelectedProduct(blockIndex);
      if (!prod) return;
      const productId = Number(prod.product_id);
      if (!Number.isFinite(productId) || productId <= 0) return;

      const state = selectionStateByBlock[blockIndex] || {};
      if (useProductOptions) {
        if (state.product_id && Number(state.product_id) !== productId) {
          configuredSelections.set(`${blockIndex}:${state.product_id}`, cloneComboDraftValue(state));
        }
        const saved = preferSavedState && Number(state.product_id) === productId ? state
          : configuredSelections.get(`${blockIndex}:${productId}`);
        const configuration = saved && Array.isArray(saved.option_items) ? saved : prod.configuration_json;
        const preview = await getComboProductPreview(productId, configuration);
        if (!context.isKsoCatalogCache && preview.is_preorder) {
          block.products = block.products.filter(candidate => Number(candidate.product_id) !== productId);
          const defaultIndex = block.products.findIndex(candidate => candidate.is_default);
          selectedIndexByBlock[blockIndex] = defaultIndex >= 0 ? defaultIndex : 0;
          selectionStateByBlock[blockIndex] = makeEmptyComboBlockState();
          return hydrateBlockSelection(blockIndex, opts);
        }
        applyComboPreviewToBlockState(state, productId, preview);
        selectionStateByBlock[blockIndex] = state;
        return;
      }
      const payloadPreview = !useRandomizer ? getComboPreviewFromProductPayload(prod) : null;
      const hasSavedPriceForProduct =
        (state.unit_price_before_discount != null && Number.isFinite(Number(state.unit_price_before_discount))) ||
        (state.unit_price_override != null && Number.isFinite(Number(state.unit_price_override)));
      const hasSavedStateForProduct = state.product_id === productId && hasSavedPriceForProduct;
      if (!useRandomizer && preferSavedState && hasSavedStateForProduct) {
        return;
      }

      if (payloadPreview && payloadPreview.is_available !== false) {
        applyComboPreviewToBlockState(state, productId, payloadPreview);
        selectionStateByBlock[blockIndex] = state;
        return;
      }

      try {
        const [product, variants, ingredients] = await Promise.all([
          context.ensureProduct(productId),
          context.resolveProductVariants(productId),
          context.resolveProductIngredients(productId),
        ]);
        if (!product) return;

        const vGroup = Array.isArray(variants) && variants.length ? variants[0] : null;
        const values = Array.isArray(vGroup?.values) ? vGroup.values : [];
        let vIdx;

        // Если в состоянии уже сохранён вариант именно для этого товара — используем его.
        const useSavedStateForProduct = preferSavedState && hasSavedStateForProduct;

        if (useSavedStateForProduct && state.variant_value_index != null) {
          vIdx = Number(state.variant_value_index);
        } else if (useRandomizer && values.length > 1) {
          const shuffledVariantIdx = randomShuffle(values.map((_v, idx) => idx));
          vIdx = Number(shuffledVariantIdx[0] ?? 0);
        } else if (vGroup?.default_value_index != null) {
          vIdx = Number(vGroup.default_value_index);
        } else {
          vIdx = 0;
        }

        if (!Number.isFinite(vIdx)) vIdx = 0;
        if (values.length) {
          vIdx = Math.max(0, Math.min(vIdx, values.length - 1));
        } else {
          vIdx = 0;
        }
        const vState = {
          selectedIndex: vIdx,
          value: values[vIdx],
          label: String(values[vIdx] || ""),
        };

        const baseUnit = Array.isArray(variants) && variants.length
          ? context.getVariantUnitPrice(product, variants, vState)
          : Number(product.price || 0);
        let unit = baseUnit;

        // Базовое количество: при повторном открытии шестерёнки берём сохранённый состав
        const ingredientQty = new Map();
        if (useSavedStateForProduct && Array.isArray(state.ingredients_display) && state.ingredients_display.length) {
          state.ingredients_display.forEach((ing) => {
            const ingId = Number(ing.ingredient_id);
            if (Number.isFinite(ingId)) ingredientQty.set(ingId, Number(ing.quantity ?? ing.qty ?? 0));
          });
        } else if (useRandomizer && allowIngredientChanges) {
          ingredients.forEach((ing) => {
            const ingId = Number(ing.ingredient_id);
            if (!Number.isFinite(ingId)) return;
            const defaultQty = Number(ing.quantity ?? 1);
            const isVariable = ing.is_variable == null ? true : Number(ing.is_variable) === 1;
            const rawMin = ing.quantity_min != null && Number.isFinite(Number(ing.quantity_min)) ? Number(ing.quantity_min) : null;
            const min = rawMin !== null ? rawMin : (isVariable ? 0 : defaultQty);
            const maxRaw = ing.quantity_max != null ? Number(ing.quantity_max) : defaultQty;
            const max = Number.isFinite(maxRaw) ? maxRaw : defaultQty;
            const stepRaw = ing.quantity_step != null ? Number(ing.quantity_step) : 1;
            const step = Number.isFinite(stepRaw) && stepRaw > 0 ? stepRaw : 1;
            if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
              ingredientQty.set(ingId, defaultQty);
              return;
            }
            const stepsCount = Math.max(0, Math.floor((max - min) / step));
            const randomStep = Math.floor(Math.random() * (stepsCount + 1));
            const randomQty = min + randomStep * step;
            ingredientQty.set(ingId, Math.max(min, Math.min(max, randomQty)));
          });
        }
        ingredients.forEach((ing) => {
          const ingId = Number(ing.ingredient_id);
          if (!Number.isFinite(ingId)) return;
          if (!ingredientQty.has(ingId)) ingredientQty.set(ingId, Number(ing.quantity ?? 0));
        });

        ingredients.forEach((ing) => {
          const ingId = Number(ing.ingredient_id);
          if (!Number.isFinite(ingId)) return;
          const q = Number(ingredientQty.get(ingId) ?? 0);
          const baseQty = Number(ing.quantity ?? 1);
          const ingredientBaseQty = ing.ingredient_base_qty != null && Number(ing.ingredient_base_qty) > 0 ? Number(ing.ingredient_base_qty) : 1;
          const ingredientPrice = Number(ing.ingredient_price || 0);
          const catalogBasePrice = ingredientBaseQty > 0 && ingredientPrice > 0 ? ingredientPrice / ingredientBaseQty : (ingredientPrice > 0 ? ingredientPrice : 0);
          const pricePerUnit = ing.price_override != null && Number(ing.price_override) >= 0 ? Number(ing.price_override) : catalogBasePrice;
          const currentQtyInBase = context.getQtyInBase(ing, q);
          const baseQtyInBase = context.getQtyInBase(ing, baseQty);
          const diff = (currentQtyInBase != null && baseQtyInBase != null && Number.isFinite(pricePerUnit))
            ? pricePerUnit * (currentQtyInBase - baseQtyInBase)
            : (Number.isFinite(pricePerUnit) ? (q - baseQty) * pricePerUnit : 0);
          unit += diff;
        });

        // Разрешаем цене быть ниже базовой при уменьшении состава, но не ниже нуля.
        unit = Math.max(0, unit);
        state.unit_price_before_discount = context.roundPrice(unit);
        const discounted = context.comboDiscountedPrice(unit, discountPercent);
        state.unit_price_override = context.roundPrice(discounted);
        state.product_id = productId;
        state.variant_label = vState.label;
        state.variant_group_id = (vGroup && (vGroup.id || vGroup.variant_group_id)) ? Number(vGroup.id || vGroup.variant_group_id) : null;
        state.variant_group_title = (vGroup && (vGroup.title || vGroup.title_label)) ? String(vGroup.title || vGroup.title_label) : "";
        state.variant_unit = (vGroup && (vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code)) ? String(vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code) : "";
        state.unit_id = vGroup && vGroup.unit_id != null ? Number(vGroup.unit_id) : null;
        state.variant_value_index = vIdx;
        state.ingredients_display = ingredients.map((ing) => {
          const ingId = Number(ing.ingredient_id);
          const q = ingredientQty.get(ingId) ?? Number(ing.quantity ?? 0) ?? 0;
          const unitLabel = ing.unit_short_title || ing.unit_title || ing.unit_code || "г";
          return {
            ingredient_id: ing.ingredient_id,
            name: ing.ingredient_name || ing.name || "",
            quantity: q,
            qty: q,
            unit: unitLabel,
            unit_id: ing.unit_id != null ? Number(ing.unit_id) : null,
          };
        });
        selectionStateByBlock[blockIndex] = state;
      } catch (e) {
        console.warn("hydrateComboSelectionsFromDefaults failed for product", productId, e);
      }
    }

    async function hydrateComboSelectionsFromDefaults() {
      if (comboHydratedOnce) return;
      comboHydratedOnce = true;
      if (useProductOptions && context.isKsoCatalogCache) {
        const previews = await Promise.all(blocks.map(block => warmBlockPickerPreviews(block)));
        blocks.forEach((block, index) => {
          const previousProductId = Number(block.products[selectedIndexByBlock[index]]?.product_id);
          block.products = block.products.filter(product => !previews[index].get(Number(product.product_id))?.is_preorder);
          const previousIndex = block.products.findIndex(product => Number(product.product_id) === previousProductId);
          const defaultIndex = block.products.findIndex(product => product.is_default);
          selectedIndexByBlock[index] = previousIndex >= 0 ? previousIndex : defaultIndex >= 0 ? defaultIndex : 0;
          if (previousIndex < 0) selectionStateByBlock[index] = makeEmptyComboBlockState();
        });
      }
      applyRandomizedInitialSelections();
      await Promise.all(blocks.map((_, blockIndex) => hydrateBlockSelection(blockIndex, {
        useRandomizer: false,
        preferSavedState: true,
      })));
    }

    function getComboProductDisplayTitle(product, configuration = {}) {
      const name = context.str(product.product_name || "").trim();
      if (!useProductOptions) return name;
      const variant = context.buildVariantDisplayLineForOrder(
        configuration.variant_label, configuration.variant_unit, configuration.variant_group_title
      );
      return [variant, name].filter(Boolean).join(" ");
    }

    function renderComboDetailsLines(detailsWrap, variantLabel, ingredientsDisplay, opts) {
      const o = opts || {};
      const variantGroupTitle = context.str(o.variantGroupTitle || "").trim();
      const variantUnit = context.str(o.variantUnit || "").trim();
      const label = context.str(variantLabel || "").trim();
      const ingList = allowIngredientChanges && Array.isArray(ingredientsDisplay) ? ingredientsDisplay : [];

      detailsWrap.innerHTML = "";
      if (useProductOptions) {
        const optionItems = Array.isArray(o.optionItems) ? o.optionItems : [];
        const groups = context.getCartOptionGroupsByItemId(o.productId);
        const lines = optionItems.filter(option => Number(option.is_packaging) !== 1
          && Number(groups.get(Number(option.id))?.is_packaging) !== 1).map(context.formatOptionLineForOrder).filter(Boolean);
        for (const text of lines) {
          const line = document.createElement('div');
          line.className = 'cart-sub-detail-item';
          line.textContent = `• ${text}`;
          detailsWrap.appendChild(line);
        }
        if (!o.hidePackaging) {
          const packaging = context.createCartPackagingAccordion(o.productId, optionItems, 1);
          if (!packaging.element.hidden) detailsWrap.appendChild(packaging.element);
        }
        return;
      }

      if (!label && !ingList.length) {
        return;
      }

      const subDetails = document.createElement("div");
      subDetails.className = "cart-sub-details";
      subDetails.style.display = "block";

      if (label) {
        const vLine = document.createElement("div");
        vLine.className = "cart-sub-detail-item";
        const variantParts = [label];
        if (variantUnit) variantParts.push(variantUnit);
        if (variantGroupTitle) variantParts.push(variantGroupTitle);
        vLine.textContent = "• " + variantParts.join(" ");
        subDetails.appendChild(vLine);
      }

      ingList.forEach((ing) => {
        const name = context.str(ing?.name || ing?.ingredient_name || "").trim();
        const rawQty = ing?.qty ?? ing?.quantity;
        const unit = context.str(ing?.unit || ing?.unit_short_title || ing?.unit_label || "").trim();
        const numQty = typeof rawQty === "number" ? rawQty : parseFloat(rawQty);
        if (Number.isFinite(numQty) && numQty === 0) return;
        if (!name && (rawQty == null || rawQty === "")) return;

        const line = document.createElement("div");
        line.className = "cart-sub-detail-item";
        const parts = [];
        if (rawQty != null && rawQty !== "") parts.push(String(rawQty));
        if (unit) parts.push(unit);
        if (name) parts.push(name);
        line.textContent = "• " + parts.join(" ");
        subDetails.appendChild(line);
      });
      detailsWrap.appendChild(subDetails);
    }

    function getComboDescriptionDetailLines(rawText) {
      const text = context.str(rawText || "");
      if (!text.trim()) return [];
      return text
        .split(/\r?\n/)
        .map((line) => line.replace(/^[\u2022\-\s]+/, "").trim())
        .filter((line) => !!line);
    }

    function renderComboFallbackDetailLines(detailsWrap, rawText) {
      if (!allowIngredientChanges) return false;
      const lines = getComboDescriptionDetailLines(rawText);
      if (!lines.length) return false;
      detailsWrap.innerHTML = "";
      const subDetails = document.createElement("div");
      subDetails.className = "cart-sub-details";
      subDetails.style.display = "block";
      lines.forEach((textLine) => {
        const line = document.createElement("div");
        line.className = "cart-sub-detail-item";
        line.textContent = "• " + textLine;
        subDetails.appendChild(line);
      });
      detailsWrap.appendChild(subDetails);
      return true;
    }

    async function getComboProductPreview(productId, configuration = null) {
      if (useProductOptions) {
        const id = Number(productId);
        const rawConfiguration = typeof configuration === 'string' ? JSON.parse(configuration) : configuration;
        const configured = rawConfiguration == null ? null : {
          ...(rawConfiguration.variant_group_id !== undefined ? { variant_group_id: rawConfiguration.variant_group_id } : {}),
          ...(rawConfiguration.variant_value_index !== undefined ? { variant_value_index: rawConfiguration.variant_value_index } : {}),
          ...(Array.isArray(rawConfiguration.ingredients) ? { ingredients: rawConfiguration.ingredients } : {}),
          ...(Array.isArray(rawConfiguration.option_items) ? { option_items: rawConfiguration.option_items.map(option => ({
            id: option.id, qty: option.qty ?? option.quantity ?? 1,
            variant_group_id: option.variant_group_id, variant_value_index: option.variant_value_index,
            ingredients: option.ingredients, option_items: option.option_items,
          })) } : {}),
        };
        const key = `options:${id}:${JSON.stringify(configured || null)}`;
        if (comboProductPreviewCache.has(key)) return comboProductPreviewCache.get(key);
        const pending = (async () => {
          await context.preloadProductPassportsBatch([id], { details: true });
          // Previews need option-product configurations, not separate passports for recipe ingredients.
          await window.SharedProductDetails.prepareSelections([id], { pricingOnly: true, costing: true });
          const passport = context.getProductPassport(id);
          if (!passport?.defaultConfig) throw new Error('PRODUCT_DEFAULT_CONFIGURATION_UNAVAILABLE');
          const chosen = { ...cloneComboDraftValue(passport.defaultConfig), ...cloneComboDraftValue(configured || {}) };
          const groups = passport.optionGroups || [];
          const lockedIds = new Set(groups.flatMap(group => group.items || []).filter(item => Number(item.is_locked) === 1).map(item => Number(item.id)));
          const options = Array.isArray(chosen.option_items) ? chosen.option_items : [];
          chosen.option_items = [...options, ...(passport.defaultConfig.option_items || []).filter(option =>
            lockedIds.has(Number(option.id)) && !options.some(selected => Number(selected.id) === Number(option.id)))];
          chosen.option_item_ids = chosen.option_items.map(option => Number(option.id));
          const selection = window.SharedProductDetails.getSelection(id, chosen);
          const presentation = window.SharedProductDetails.getSelectionPresentation(id, chosen);
          if (!selection || !presentation) throw new Error('PRODUCT_CONFIGURATION_UNAVAILABLE');
          const preorder = context.getSharedShopProductRuntime().getProductPreorderProducts(passport.product, chosen).length > 0;
          const variant = (passport.variants || []).find(group => Number(group.id || group.variant_group_id) === Number(chosen.variant_group_id)) || passport.variants?.[0];
          const optionItems = context.resolveCartOptionPackaging(id, window.SharedProductDetails.getConfiguredSelectionOptions(id, selection.configuration).map(option => ({
            ...option, is_packaging: groups.some(group => Number(group.is_packaging) === 1 && (group.items || []).some(item => Number(item.id) === Number(option.id))),
          })));
          return {
            ...selection.configuration,
            option_items: optionItems, option_item_ids: optionItems.map(option => Number(option.id)),
            variant_label: selection.rows.find(row => row.rowKind === 'product')?.unitLabel || chosen.variant_label || '',
            variant_group_title: variant?.title || '', variant_unit: variant?.unit_short_title || variant?.unit_code || '',
            unit_id: variant?.unit_id ?? null, ingredients_display: [],
            hasConfigurable: groups.length > 0
              || (passport.variants || []).some(group => (group.values || []).length > 1),
            unit_price_before_discount: presentation.price,
            unit_price_override: context.roundPrice(context.comboDiscountedPrice(presentation.price, discountPercent)),
            is_preorder: preorder,
            is_available: passport.product?.is_available !== false && !preorder, is_ready: true,
          };
        })().catch(error => { comboProductPreviewCache.delete(key); throw error; });
        comboProductPreviewCache.set(key, pending);
        return pending;
      }
      const id = Number(productId);
      if (!Number.isFinite(id) || id <= 0) {
        return {
          variant_label: "",
          variant_group_id: null,
          variant_value_index: null,
          variant_group_title: "",
          variant_unit: "",
          unit_id: null,
          ingredients_display: [],
          hasConfigurable: false,
          unit_price_override: null,
          unit_price_before_discount: null,
        };
      }

      if (comboProductPreviewCache.has(id)) {
        return comboProductPreviewCache.get(id);
      }
      const previewSharedKey = String(id);
      const sharedPreviewPromise = context.getSharedComboProductPreview(previewSharedKey);
      if (sharedPreviewPromise) {
        comboProductPreviewCache.set(id, sharedPreviewPromise);
        return sharedPreviewPromise;
      }

      const promise = (async () => {
        try {
          const [product, variants, ingredients] = await Promise.all([
            context.ensureProduct(id),
            context.resolveProductVariants(id),
            context.resolveProductIngredients(id),
          ]);
          if (!product) {
            throw new Error("PRODUCT_NOT_FOUND");
          }

          const vGroup = Array.isArray(variants) && variants.length ? variants[0] : null;
          const values = Array.isArray(vGroup?.values) ? vGroup.values : [];
          let vIdx =
            vGroup?.default_value_index != null
              ? Number(vGroup.default_value_index)
              : 0;
          if (!Number.isFinite(vIdx)) vIdx = 0;
          if (values.length) {
            vIdx = Math.max(0, Math.min(vIdx, values.length - 1));
          } else {
            vIdx = 0;
          }

          const variantLabel = values[vIdx] != null ? String(values[vIdx]) : "";
          const variantGroupId = vGroup && (vGroup.id || vGroup.variant_group_id) != null
            ? Number(vGroup.id || vGroup.variant_group_id)
            : null;
          const variantUnitId = vGroup && vGroup.unit_id != null ? Number(vGroup.unit_id) : null;

          const ingredientQty = new Map();
          ingredients.forEach((ing) => {
            const ingId = Number(ing.ingredient_id);
            if (!Number.isFinite(ingId)) return;
            const baseQty = Number(ing.quantity ?? 0);
            ingredientQty.set(ingId, baseQty);
          });

          const variantGroupTitle = vGroup && (vGroup.title || vGroup.title_label) ? String(vGroup.title || vGroup.title_label) : "";
          const variantUnit = vGroup && (vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code) ? String(vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code) : "";
          const ingredientsDisplay = ingredients.map((ing) => {
            const ingId = Number(ing.ingredient_id);
            const q = ingredientQty.get(ingId) ?? Number(ing.quantity ?? 0) ?? 0;
            const unitLabel = ing.unit_short_title || ing.unit_title || ing.unit_code || "г";
              return {
                ingredient_id: ing.ingredient_id,
                name: ing.ingredient_name || ing.name || "",
                quantity: q,
                qty: q,
                unit_id: ing.unit_id != null ? Number(ing.unit_id) : null,
                unit: unitLabel,
              };
            });

          const hasVariantChoices = Array.isArray(values) && values.length > 1;
          const hasAdjustableIngredients = ingredients.some((ing) => {
            const minQty = Number(ing.quantity_min ?? 0);
            const maxQtyRaw = Number(ing.quantity_max);
            const hasMax = Number.isFinite(maxQtyRaw) && maxQtyRaw > 0;
            const maxQty = hasMax ? maxQtyRaw : Infinity;
            const step = Number(ing.quantity_step ?? 1) || 1;
            return step > 0 && (maxQty > minQty);
          });

          let unit_price_override = null;
          let unit_price_before_discount = null;
          try {
            const vState = { selectedIndex: vIdx, value: values[vIdx], label: variantLabel };
            let baseUnit = Array.isArray(variants) && variants.length ? context.getVariantUnitPrice(product, variants, vState) : Number(product.price || 0);
            let unit = baseUnit;
            ingredients.forEach((ing) => {
              const ingId = Number(ing.ingredient_id);
              if (!Number.isFinite(ingId)) return;
              const q = Number(ingredientQty.get(ingId) ?? 0);
              const baseQty = Number(ing.quantity ?? 1);
              const ingredientBaseQty = ing.ingredient_base_qty != null && Number(ing.ingredient_base_qty) > 0 ? Number(ing.ingredient_base_qty) : 1;
              const ingredientPrice = Number(ing.ingredient_price || 0);
              const catalogBasePrice = ingredientBaseQty > 0 && ingredientPrice > 0 ? ingredientPrice / ingredientBaseQty : (ingredientPrice > 0 ? ingredientPrice : 0);
              const pricePerUnit = ing.price_override != null && Number(ing.price_override) >= 0 ? Number(ing.price_override) : catalogBasePrice;
              const currentQtyInBase = context.getQtyInBase(ing, q);
              const baseQtyInBase = context.getQtyInBase(ing, baseQty);
              const diff = (currentQtyInBase != null && baseQtyInBase != null && Number.isFinite(pricePerUnit))
                ? pricePerUnit * (currentQtyInBase - baseQtyInBase)
                : (Number.isFinite(pricePerUnit) ? (q - baseQty) * pricePerUnit : 0);
              unit += diff;
            });
            // Разрешаем цене опускаться ниже базовой при уменьшении состава, но не ниже нуля.
            unit = Math.max(0, unit);
            unit_price_before_discount = context.roundPrice(unit);
            unit_price_override = null;
          } catch (e) {
            // оставляем null — в карточке останется базовая цена
          }

          return {
            variant_label: variantLabel,
            variant_group_id: variantGroupId,
            variant_value_index: vIdx,
            variant_group_title: variantGroupTitle,
            variant_unit: variantUnit,
            unit_id: variantUnitId,
            ingredients_display: ingredientsDisplay,
            hasConfigurable: Boolean(hasVariantChoices || hasAdjustableIngredients),
            unit_price_override: unit_price_override,
            unit_price_before_discount: unit_price_before_discount,
            is_ready: true,
          };
        } catch (e) {
          console.warn("getComboProductPreview failed for product", id, e);
          throw e;
        }
      })();

      const guardedPromise = promise.catch((e) => {
        comboProductPreviewCache.delete(id);
        context.comboProductPreviewSharedCache.delete(previewSharedKey);
        throw e;
      });
      comboProductPreviewCache.set(id, guardedPromise);
      context.setSharedComboProductPreview(previewSharedKey, guardedPromise);
      return guardedPromise;
    }

    function warmBlockPickerPreviews(block) {
      const safeBlock = block && typeof block === "object" ? block : null;
      if (!safeBlock) return Promise.resolve(new Map());
      const blockCacheKey = context.getComboBlockPreviewCacheKey(safeBlock, discountPercent);
      const resolvedMap = context.getSharedComboBlockPreviewResolved(blockCacheKey);
      if (resolvedMap) return Promise.resolve(resolvedMap);
      const sharedWarmPromise = context.getSharedComboBlockPreviewWarm(blockCacheKey);
      if (sharedWarmPromise) return sharedWarmPromise;

      const localWarmPromise = (async () => {
        const products = Array.isArray(safeBlock.products) ? safeBlock.products : [];
        const ids = products
          .map((prod) => Number(prod?.product_id || 0))
          .filter((pid) => Number.isFinite(pid) && pid > 0);
        await context.preloadProductDetailsConfigBatch(ids).catch(() => {});
        const previewEntries = await Promise.allSettled(
          products.map(async product => [Number(product.product_id), await getComboProductPreview(product.product_id, product.configuration_json)])
        );
        const failed = previewEntries.find(entry => entry.status === 'rejected');
        if (useProductOptions && failed) throw failed.reason;
        const previewMap = new Map();
        previewEntries.forEach((entry) => {
          if (entry.status !== "fulfilled" || !entry.value) return;
          previewMap.set(entry.value[0], entry.value[1]);
        });
        context.setSharedComboBlockPreviewResolved(blockCacheKey, previewMap);
        return previewMap;
      })();

      const guardedWarm = localWarmPromise.catch(error => {
        context.comboBlockPreviewWarmCache.delete(blockCacheKey);
        pickerPreviewErrors.set(Number(safeBlock.block_id), error);
        throw error;
      });
      context.setSharedComboBlockPreviewWarm(blockCacheKey, guardedWarm);
      return guardedWarm;
    }

    const discountBadgeText = discountPercent ? `-${discountPercent}%` : "";

    function reconcileComboSelectionsForMainView() {
      blocks.forEach((block, blockIndex) => {
        const products = Array.isArray(block?.products) ? block.products : [];
        if (!products.length) return;

        let currentIdx = Number(selectedIndexByBlock[blockIndex]);
        if (!Number.isFinite(currentIdx)) currentIdx = 0;
        currentIdx = Math.max(0, Math.min(currentIdx, products.length - 1));
        selectedIndexByBlock[blockIndex] = currentIdx;

        const currentAllowed = canUseComboBlockSelectionAtIndex(blockIndex, currentIdx);
        if (currentAllowed) return;

        let fallbackIdx = -1;
        for (let idx = 0; idx < products.length; idx++) {
          if (idx === currentIdx) continue;
          if (canUseComboBlockSelectionAtIndex(blockIndex, idx)) {
            fallbackIdx = idx;
            break;
          }
        }
        if (fallbackIdx < 0) return;

        selectedIndexByBlock[blockIndex] = fallbackIdx;
        const fallbackProductId = Number(products[fallbackIdx]?.product_id || 0);
        const draftState = selectionStateByBlock[blockIndex];
        if (draftState && Number(draftState.product_id || 0) !== fallbackProductId) {
          Object.keys(draftState).forEach((k) => delete draftState[k]);
          Object.assign(draftState, makeEmptyComboBlockState());
        }
      });
    }

    function renderMainView() {
      if (!isComboRenderCurrent()) return;
      comboViewRevision += 1;
      reconcileComboSelectionsForMainView();
      favoriteButton?.refreshFavorite?.();
      container.classList.remove('shop-combo-replacing');
      if (cachedMainView) {
        cachedMainView.inert = false;
        cachedMainView.classList.remove('shop-combo-main-backdrop');
      }
      if (isStandaloneComboPage) {
        context.standaloneDetailsPage?.classList.remove("is-combo-picker");
        if (context.standaloneDetailsTitle) context.standaloneDetailsTitle.textContent = String(combo.title || "Комбо");
        if (context.elMobileProductActions) context.elMobileProductActions.classList.remove("hidden");
      } else if (isModalComboPage) {
        onStepBack ? onStepBack(onBack) : context.setSheetHeaderMode('product', { onBack, favoriteBuildSnapshot: buildCurrentComboFavoriteSnapshot });
      } else if (context.openCartSheetCtx) {
        context.openCartSheetCtx.comboStepBack = null;
        context.sheetNavigationState.screen = "combo";
        context.setSheetHeaderMode("product", {
          onBack,
          discountBadge: discountBadgeText,
          favoriteBuildSnapshot: buildCurrentComboFavoriteSnapshot,
        });
      } else {
        // Десктоп: кнопка «Назад» снова закрывает панель комбо
        window._comboStepBackCallback = null;
        syncDesktopComboPanelHeader();
        // Привязка избранного к десктопной кнопке
        const dFavBtn = document.getElementById("shopCartFavBtn");
        if (dFavBtn) {
          const fb = dFavBtn.cloneNode(true);
          dFavBtn.replaceWith(fb);
          fb.classList.remove("is-active", "is-busy");
          delete fb.dataset.favoriteId;
          context.bindFavoriteButtonsForCartRow(
            [fb],
            () => buildCurrentComboFavoriteSnapshot()
          );
        }
      }
      syncComboPresentationHeader();
      const mainStateKey = buildComboMainStateKey();
      if (cachedMainView && cachedMainStateKey === mainStateKey) {
        container.innerHTML = "";
        container.appendChild(cachedMainView);
        const cachedFooterUpdate = cachedMainView.__comboFooterUpdate;
        renderMainView._updateFooterAction =
          typeof cachedFooterUpdate === "function" ? cachedFooterUpdate : null;
        if (typeof renderMainView._updateFooterAction === "function") {
          renderMainView._updateFooterAction();
        }
        if (isStaticComboView && Number.isFinite(comboIdForRender) && comboIdForRender > 0) {
          container.__shopRenderedViewType = "combo";
          container.__shopRenderedProductId = "";
          container.__shopRenderedComboId = comboIdForRender;
          container.__shopRenderedComboMain = true;
        }
        return;
      }
      container.innerHTML = "";
      const wrap = document.createElement("div");
      wrap.className = "shop-combo-detail";
      if (isModernCombo) {
        let headerProgress = '';
        wrap.addEventListener('scroll', () => {
          const progress = Math.min(1, wrap.scrollTop / 80).toFixed(3);
          if (progress !== headerProgress) {
            presentationShell.style.setProperty('--product-header-progress', progress);
            headerProgress = progress;
          }
        }, { passive: true });
      }

      if (isModernCombo) {
        const runtime = context.getSharedShopProductRuntime();
        const badge = runtime.createCatalogDiscountBadge(runtime.getCatalogComboDiscountBadge(combo));
        if (badge) {
          badge.classList.add('shop-combo-main-discount');
          wrap.appendChild(badge);
        }
      }

      const titleEl = document.createElement("h1");
      titleEl.className = "shop-combo-detail-title";
      titleEl.textContent = combo.title || "Комбо";
      wrap.appendChild(titleEl);

      // Подпись (как на карточке комбо в каталоге)
      const caption = (combo.description || "").trim();
      if (caption) {
        const captionEl = document.createElement("div");
        captionEl.className = "shop-combo-detail-caption";
        captionEl.textContent = caption;
        wrap.appendChild(captionEl);
      }

      const preorderLines = context.getSharedShopProductRuntime().getProductPreorderDescription(combo, null, { entityType: "combo" });
      if (preorderLines.length) {
        const conditions = document.createElement('div');
        conditions.className = 'shop-pd-preorder';
        for (const text of preorderLines) {
          const line = document.createElement('div');
          line.textContent = text;
          conditions.appendChild(line);
        }
        wrap.appendChild(conditions);
      }

      const list = document.createElement("div");
      list.className = "shop-combo-list";
      const packagingSelections = [];

      blocks.forEach((block, blockIndex) => {
        const prod = getSelectedProduct(blockIndex);
        if (!prod) return;

        const state = selectionStateByBlock[blockIndex] || {};
        let variantLabel = context.str(state.variant_label || "").trim();
        let ingredientsDisplay = Array.isArray(state.ingredients_display) ? state.ingredients_display : [];
        let variantGroupTitle = state.variant_group_title || "";
        let variantUnit = state.variant_unit || "";
        if (!variantLabel && !ingredientsDisplay.length) {
          const payloadPreview = getComboPreviewFromProductPayload(prod);
          if (payloadPreview && payloadPreview.is_available !== false) {
            variantLabel = context.str(payloadPreview.variant_label || "").trim();
            ingredientsDisplay = Array.isArray(payloadPreview.ingredients_display) ? payloadPreview.ingredients_display : [];
            variantGroupTitle = payloadPreview.variant_group_title || "";
            variantUnit = payloadPreview.variant_unit || "";
            if (variantLabel || ingredientsDisplay.length) {
              applyComboPreviewToBlockState(state, Number(prod.product_id || 0), payloadPreview);
              selectionStateByBlock[blockIndex] = state;
            }
          }
        }
        const displayPrice = state.unit_price_override != null && Number.isFinite(state.unit_price_override)
          ? Number(state.unit_price_override)
          : context.comboDiscountedPrice(prod.price, discountPercent);

        const { row, mid } = context.getSharedShopProductRuntime().createComboProductRow({
          photo: prod.product_photo,
          title: getComboProductDisplayTitle(prod, {
            variant_label: variantLabel, variant_unit: variantUnit, variant_group_title: variantGroupTitle,
          }),
          description: prod.product_description_short || "",
        });
        if (isModernCombo) {
          const configure = () => openComboProductConfiguration(blockIndex, Number(selectedIndexByBlock[blockIndex]));
          const edit = document.createElement('button');
          edit.type = 'button'; edit.className = 'shop-combo-configure';
          edit.setAttribute('aria-label', '\u041d\u0430\u0441\u0442\u0440\u043e\u0438\u0442\u044c \u0441\u043e\u0441\u0442\u0430\u0432');
          edit.innerHTML = '<i class="fas fa-pen" aria-hidden="true"></i>';
          edit.addEventListener('click', event => { event.stopPropagation(); configure(); });
          row.appendChild(edit);
          row.addEventListener('click', configure);
        }
        packagingSelections.push({ product_id: prod.product_id, option_items: state.option_items || [] });

        if (variantLabel || ingredientsDisplay.length || state.option_items?.length) {
          const detailsWrap = document.createElement("div");
          detailsWrap.className = "cart-sub-container";
          renderComboDetailsLines(detailsWrap, variantLabel, ingredientsDisplay, {
            variantGroupTitle,
            variantUnit,
            productId: prod.product_id, optionItems: state.option_items, hidePackaging: true,
          });
          if (detailsWrap.childNodes.length) {
            mid.appendChild(detailsWrap);
          }
        }

        const bottom = document.createElement("div");
        bottom.className = "shop-combo-row-bottom";

        const replaceBtn = document.createElement("button");
        replaceBtn.type = "button";
        replaceBtn.className = "shop-combo-replace";
        replaceBtn.textContent = "Заменить";
        replaceBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          renderBlockPicker(blockIndex);
        });
        bottom.appendChild(replaceBtn);

        const oldPrice = state.unit_price_before_discount != null && Number.isFinite(state.unit_price_before_discount)
          ? Number(state.unit_price_before_discount)
          : Number(prod.price) || 0;
        if (oldPrice > displayPrice) {
          const oldEl = document.createElement("span");
          oldEl.className = "shop-combo-old";
          oldEl.textContent = context.moneyNoSign(oldPrice) + " ₽";
          bottom.appendChild(oldEl);
        }
        const pr = document.createElement("span");
        pr.className = "shop-combo-price";
        pr.textContent = context.moneyNoSign(displayPrice) + " ₽";
        bottom.appendChild(pr);

        mid.appendChild(bottom);
        row.appendChild(mid);
        list.appendChild(row);
      });

      wrap.appendChild(list);
      const comboPackaging = useProductOptions
        ? context.createCartPackagingAccordion(null, [], comboQty, { selections: packagingSelections }) : null;
      if (comboPackaging && !comboPackaging.element.hidden) wrap.appendChild(comboPackaging.element);

      const { footer, updateFooterAction } = renderFooter({
        onQtyChanged: count => comboPackaging?.update(count),
        actionLabel: onSave ? saveLabel : (isEditFromCart ? "Сохранить" : "в корзину"),
        onAdd: saveComboToCart,
      });

      const viewWrap = document.createElement("div");
      viewWrap.className = "shop-combo-view";
      wrap.classList.add("shop-combo-detail-scroll");
      viewWrap.appendChild(wrap);
      viewWrap.appendChild(footer);
      container.appendChild(viewWrap);

      viewWrap.__comboFooterUpdate = updateFooterAction;
      cachedMainView = viewWrap;
      cachedMainStateKey = mainStateKey;
      if (isModernCombo) {
        preparedComboFlight = null;
        const photos = Array.from(wrap.querySelectorAll('.shop-combo-row img.cart-thumb')).slice(0, 4);
        const prepareFlight = () => {
          if (!isComboRenderCurrent() || cachedMainView !== viewWrap) return;
          preparedComboFlight = context.getSharedShopProductRuntime().prepareProductCartFlight(photos);
        };
        photos.forEach(photo => photo.addEventListener('load', prepareFlight, { once: true }));
        prepareFlight();
      }
      renderMainView._updateFooterAction = updateFooterAction;
      if (isStaticComboView && Number.isFinite(comboIdForRender) && comboIdForRender > 0) {
        container.__shopRenderedViewType = "combo";
        container.__shopRenderedProductId = "";
        container.__shopRenderedComboId = comboIdForRender;
        container.__shopRenderedComboMain = true;
      }
    }

    let pickerFooterUpdate = null;

    function scrollComboPickerToSelectedRow() {
      const selectedRow = container.querySelector(".shop-combo-picker-row.is-selected");
      let scrollEl = selectedRow ? selectedRow.parentElement : null;
      while (scrollEl && scrollEl !== document.body) {
        const style = window.getComputedStyle(scrollEl);
        const overflowY = style.overflowY || style.overflow;
        if (
          (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
          scrollEl.scrollHeight > scrollEl.clientHeight
        ) {
          break;
        }
        scrollEl = scrollEl.parentElement;
      }
      if (!scrollEl || scrollEl === document.body) {
        scrollEl = container.querySelector(".shop-combo-view:not(.shop-combo-main-backdrop) .shop-combo-detail-scroll");
      }
      if (!selectedRow || !scrollEl) return;
      const scrollRect = scrollEl.getBoundingClientRect();
      const rowRect = selectedRow.getBoundingClientRect();
      const targetTop =
        scrollEl.scrollTop +
        (rowRect.top - scrollRect.top) -
        Math.max(0, (scrollEl.clientHeight - selectedRow.offsetHeight) / 2);
      scrollEl.scrollTop = Math.max(0, targetTop);
    }

    function returnFromBlockPicker() {
      if (isStandaloneComboPage) {
        context.closeStandaloneDetailsStep();
        return;
      }
      renderMainView();
    }

    async function openComboProductConfiguration(blockIndex, productIndex) {
      const prod = blocks[blockIndex]?.products?.[productIndex];
      if (!prod || configuringComboProduct) return;
      configuringComboProduct = true;
      comboViewRevision += 1;
      const origin = container.firstElementChild;
      const detail = container.querySelector('.shop-combo-view:not(.shop-combo-main-backdrop) .shop-combo-detail-scroll');
      const list = container.querySelector('.shop-combo-picker-list');
      const scroll = { detail: detail?.scrollTop || 0, list: list?.scrollTop || 0,
        parentEl: container.parentElement, parentTop: container.parentElement?.scrollTop || 0 };
      const previousProductCtx = context.openProductCtx;
      const previousDetailsStep = isStandaloneComboPage ? window.history.state?.shopDetailsStep : null;
      const fromPicker = container.classList.contains('shop-combo-replacing');
      let current = true, saving = false, target = null;
      const restore = (showPicker = true) => {
        current = false;
        configuringComboProduct = false;
        if (target) {
          target.__shopProductPresentationCleanup?.();
          target.__shopProductRenderGeneration = Number(target.__shopProductRenderGeneration || 0) + 1;
        }
        context.openProductCtx = previousProductCtx;
        if (showPicker) {
          if (isModernCombo && !fromPicker) renderMainView();
          else renderBlockPicker(blockIndex, scroll);
        }
      };
      const back = () => isStandaloneComboPage ? context.closeStandaloneDetailsStep() : restore();
      try {
        const selected = Number(selectionStateByBlock[blockIndex]?.product_id) === Number(prod.product_id)
          ? selectionStateByBlock[blockIndex] : configuredSelections.get(`${blockIndex}:${prod.product_id}`);
        const preview = await getComboProductPreview(prod.product_id, selected || prod.configuration_json);
        if (preview.is_preorder) { configuringComboProduct = false; return; }
        if (!isComboRenderCurrent() || !container.isConnected || container.firstElementChild !== origin) { configuringComboProduct = false; return; }
        target = document.createElement('div');
        target.className = 'shop-combo-product-configuration';
        container.classList.remove('shop-combo-replacing');
        container.replaceChildren(target);
        if (isStandaloneComboPage) context.openStandaloneDetailsStep({ title: prod.product_name, onBack: restore, step: 'combo-product' });
        else if (isModalComboPage) { if (onStepBack) onStepBack(back); else context.setSheetHeaderMode('product', { onBack: back }); }
        else if (context.openCartSheetCtx) {
          context.openCartSheetCtx.comboStepBack = back;
          context.setSheetHeaderMode('product', { onBack: back });
        } else {
          window._comboStepBackCallback = back;
          syncDesktopComboPanelHeader(back);
        }
        await context.mountProductDetails({ container: target, productId: prod.product_id,
          product: context.getProductPassport(prod.product_id).product, mode: 'selection', inlineActions: true, presentation, cartContext,
          transformPrice: price => context.roundPrice(context.comboDiscountedPrice(price, discountPercent)),
          isCurrent: () => isComboRenderCurrent() && current && target.isConnected,
          initialValue: { ...preview, qty: 1 }, onBack: back,
          saveLabel: 'Выбрать для комбо',
          onSave: async configuration => {
            if (!current || !isComboRenderCurrent() || saving) return;
            saving = true;
            try {
              const chosen = await getComboProductPreview(prod.product_id, configuration);
              if (!current || !isComboRenderCurrent()) return;
              if (chosen.is_preorder) { context.showToast('Товар по предзаказу недоступен для комбо'); return; }
              const applied = await guardComboDraftMutation(() => {
                const previous = selectionStateByBlock[blockIndex];
                if (previous?.product_id) configuredSelections.set(`${blockIndex}:${previous.product_id}`, cloneComboDraftValue(previous));
                selectedIndexByBlock[blockIndex] = productIndex;
                applyComboPreviewToBlockState(selectionStateByBlock[blockIndex], prod.product_id, chosen);
              }, { showToastOnOut: true });
              if (!current || !isComboRenderCurrent() || !applied) return;
              configuredSelections.set(`${blockIndex}:${prod.product_id}`, cloneComboDraftValue(selectionStateByBlock[blockIndex]));
              cachedPickerView = null;
              restore(false);
              if (isStandaloneComboPage) {
                context.closeStandaloneDetailsStep({ steps: previousDetailsStep === "combo-picker" ? 2 : 1, onBack: renderMainView });
              } else renderMainView();
            } catch (error) {
              console.error('Combo product configuration failed', error);
              context.showToast('Не удалось сохранить настройки блюда');
            } finally { saving = false; }
          },
        });
      } catch (error) {
        console.error('Combo product details failed', error);
        if (current) { restore(); context.showToast('Не удалось открыть блюдо'); }
      }
    }

    function renderBlockPicker(blockIndex, scrollToRestore) {
      const pickerRevision = comboViewRevision;
      if (!isComboRenderCurrent()) return;
      if (configuringComboProduct) return;
      let normalizedBlockIndex = Number(blockIndex);
      if (!Number.isFinite(normalizedBlockIndex)) normalizedBlockIndex = 0;
      normalizedBlockIndex = Math.floor(normalizedBlockIndex);
      if (normalizedBlockIndex < 0 || normalizedBlockIndex >= blocks.length) {
        normalizedBlockIndex = 0;
      }
      blockIndex = normalizedBlockIndex;

      const block = blocks[blockIndex];
      if (!block || !block.products || !block.products.length) return;
      const previewError = pickerPreviewErrors.get(Number(block.block_id));
      if (previewError) {
        console.error('Combo product preview failed', previewError);
        const errorView = document.createElement('div');
        errorView.className = 'shop-combo-picker-empty';
        errorView.textContent = 'Не удалось загрузить настройки блюд. ';
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'control'; retry.textContent = 'Повторить';
        retry.onclick = () => { pickerPreviewErrors.delete(Number(block.block_id)); renderBlockPicker(blockIndex, scrollToRestore); };
        errorView.appendChild(retry);
        container.replaceChildren(errorView);
        return;
      }
      if (isStandaloneComboPage) {
        context.openStandaloneDetailsStep({
          title: isModernCombo ? '\u0417\u0430\u043c\u0435\u043d\u0438\u0442\u044c \u0431\u043b\u044e\u0434\u043e' : (combo.title || ''),
          onBack: renderMainView,
        });
      }
      if (isModalComboPage) { if (onStepBack) onStepBack(returnFromBlockPicker); else context.setSheetHeaderMode('product', { onBack: returnFromBlockPicker }); }
      syncComboPresentationHeader(true);
      if (context.isKsoCatalogCache && typeof window.queueProductStockAvailabilityRefresh === "function") {
        window.queueProductStockAvailabilityRefresh(
          block.products.map((prod) => Number(prod?.product_id || 0)).filter((id) => Number.isFinite(id) && id > 0),
          { reason: "combo_picker", delayMs: 0 }
        );
      }
      const isComboPickerProductAvailable = (prod) => {
        const productId = Number(prod?.product_id || 0);
        if (!Number.isFinite(productId) || productId <= 0) return false;
        if (prod?.is_available === false || Number(prod?.is_available) === 0) return false;
        const cachedProduct = context.state.productCache instanceof Map ? context.state.productCache.get(productId) : null;
        if (cachedProduct && !context.isProductAvailable(cachedProduct)) return false;
        const stockEntry = typeof context.getStockLevelEntry === "function" ? context.getStockLevelEntry(productId) : null;
        if (stockEntry) {
          if (stockEntry.isAvailable !== undefined && stockEntry.isAvailable !== null && !stockEntry.isAvailable) return false;
          if (stockEntry.qty !== undefined && stockEntry.qty !== null && !stockEntry.isUnlimited && Number(stockEntry.qty) <= 0) return false;
        }
        return true;
      };
      const shouldForceDefaultStateInPicker = isStaticComboView && !seedComboItem;
      if (
        shouldForceDefaultStateInPicker &&
        !pickerDefaultsInitializedByBlock.has(Number(blockIndex)) &&
        !pickerBlockHydrating.has(Number(blockIndex))
      ) {
        pickerBlockHydrating.add(Number(blockIndex));
        Promise.resolve()
          .then(() => hydrateBlockSelection(blockIndex, {
            useRandomizer: false,
            preferSavedState: true,
          }))
          .catch(() => {})
          .finally(() => {
            pickerBlockHydrating.delete(Number(blockIndex));
            pickerDefaultsInitializedByBlock.add(Number(blockIndex));
            if (!isModernCombo || pickerRevision === comboViewRevision) renderBlockPicker(blockIndex, scrollToRestore);
          });
        return;
      }
      const selectedProdForHydrate = getSelectedProduct(blockIndex);
      const selectedStateForHydrate = selectionStateByBlock[blockIndex] || {};
      const selectedProductIdForHydrate = Number(selectedProdForHydrate?.product_id || 0);
      const stateProductIdForHydrate = Number(selectedStateForHydrate?.product_id || 0);
      const hasStateDetailsForSelected =
        stateProductIdForHydrate === selectedProductIdForHydrate &&
        (context.str(selectedStateForHydrate?.variant_label || "").trim() !== "" ||
          (Array.isArray(selectedStateForHydrate?.ingredients_display) &&
            selectedStateForHydrate.ingredients_display.length > 0));
      const hasStatePriceForSelected =
        stateProductIdForHydrate === selectedProductIdForHydrate &&
        ((selectedStateForHydrate?.unit_price_before_discount != null &&
          Number.isFinite(Number(selectedStateForHydrate.unit_price_before_discount))) ||
          (selectedStateForHydrate?.unit_price_override != null &&
            Number.isFinite(Number(selectedStateForHydrate.unit_price_override))));
      if (
        Number.isFinite(selectedProductIdForHydrate) &&
        selectedProductIdForHydrate > 0 &&
        !hasStateDetailsForSelected &&
        !hasStatePriceForSelected &&
        !pickerBlockHydrating.has(Number(blockIndex))
      ) {
        pickerBlockHydrating.add(Number(blockIndex));
        Promise.resolve()
          .then(() => hydrateBlockSelection(blockIndex, {
            useRandomizer: false,
            preferSavedState: true,
          }))
          .catch(() => {})
          .finally(() => {
            pickerBlockHydrating.delete(Number(blockIndex));
            if (!isModernCombo || pickerRevision === comboViewRevision) renderBlockPicker(blockIndex, scrollToRestore);
          });
        return;
      }
      container.__shopRenderedComboMain = false;
      const blockPreviewWarmKey = context.getComboBlockPreviewCacheKey(block, discountPercent);
      const initialResolvedPreviewMapForBlock = context.getSharedComboBlockPreviewResolved(blockPreviewWarmKey);
      const prewarmedBlockPromise = context.getSharedComboBlockPreviewWarm(blockPreviewWarmKey);
      if (!(initialResolvedPreviewMapForBlock instanceof Map)) {
        const previewLoadTask =
          prewarmedBlockPromise && typeof prewarmedBlockPromise.then === "function"
            ? prewarmedBlockPromise
            : warmBlockPickerPreviews(block);
        Promise.resolve(previewLoadTask).catch(() => {});
        const previewLoadKey = Number(blockIndex);
        if (!pickerBlockPreviewLoading.has(previewLoadKey)) {
          pickerBlockPreviewLoading.add(previewLoadKey);
          Promise.resolve(previewLoadTask)
            .catch(() => {})
            .finally(() => {
              pickerBlockPreviewLoading.delete(previewLoadKey);
              if (!isModernCombo || pickerRevision === comboViewRevision) renderBlockPicker(blockIndex, scrollToRestore);
            });
        }
      }

      // Десктоп: кнопка «Назад» возвращает на шаг назад (в основное представление комбо), а не закрывает панель
      if (!context.openCartSheetCtx && !isStandaloneComboPage && !isModernCombo) {
        const doStepBack = () => {
          returnFromBlockPicker();
          window._comboStepBackCallback = null;
        };
        window._comboStepBackCallback = doStepBack;
        syncDesktopComboPanelHeader(doStepBack);
      }

      const resolvedPreviewMapForBlock = initialResolvedPreviewMapForBlock;
      const pickerStateKey = buildComboPickerStateKey(blockIndex);
      const prewarmedPreviewMap = resolvedPreviewMapForBlock instanceof Map ? resolvedPreviewMapForBlock : new Map();
      const getPickerProductPreview = (prod) => {
        const productId = Number(prod?.product_id || 0);
        if (!Number.isFinite(productId) || productId <= 0) return null;
        return configuredSelections.get(`${blockIndex}:${productId}`)
          || (prewarmedPreviewMap instanceof Map ? prewarmedPreviewMap.get(productId) : null)
          || getComboPreviewFromProductPayload(prod);
      };
      const canRenderPickerProduct = (prod, idx) => {
        if (!isComboPickerProductAvailable(prod)) return false;
        const productId = Number(prod?.product_id || 0);
        if (!Number.isFinite(productId) || productId <= 0) return false;
        const preview = getPickerProductPreview(prod);
        if (!preview || typeof preview !== "object") return false;
        return preview.is_available !== false;
      };
      const hasLoadablePickerProducts = (block.products || []).some((prod) => isComboPickerProductAvailable(prod));

      container.innerHTML = "";
      const wrap = document.createElement("div");
      wrap.className = "shop-combo-detail shop-combo-detail--picker";
      if (isModernCombo) {
        container.classList.add('shop-combo-replacing');
        if (cachedMainView) {
          cachedMainView.inert = true;
          cachedMainView.classList.add('shop-combo-main-backdrop');
          container.appendChild(cachedMainView);
        }
      }

      const listWrap = document.createElement("div");
      listWrap.className = "shop-combo-picker-list";

      let currentSelected = Number(selectedIndexByBlock[blockIndex]);
      if (!Number.isFinite(currentSelected)) {
        const defaultIdx = (Array.isArray(block.products) ? block.products : []).findIndex((p, idx) => Number(p?.is_default) === 1 && canRenderPickerProduct(p, idx));
        currentSelected = defaultIdx >= 0 ? defaultIdx : 0;
      }
      currentSelected = Math.max(0, Math.min(currentSelected, block.products.length - 1));
      if (!canRenderPickerProduct(block.products[currentSelected], currentSelected)) {
        const firstAvailableIdx = block.products.findIndex((p, idx) => canRenderPickerProduct(p, idx));
        if (firstAvailableIdx < 0 && !hasLoadablePickerProducts) {
          container.innerHTML = "";
          const emptyViewWrap = document.createElement("div");
          emptyViewWrap.className = "shop-combo-view";
          const emptyWrap = document.createElement("div");
          emptyWrap.className = "shop-combo-detail shop-combo-detail--picker shop-combo-detail-scroll";
          const emptyState = document.createElement("div");
          emptyState.className = "shop-combo-picker-empty";
          emptyState.textContent = "Нет товаров в наличии";
          emptyWrap.appendChild(emptyState);
          emptyViewWrap.appendChild(emptyWrap);
          container.appendChild(emptyViewWrap);
          return;
        }
        if (firstAvailableIdx >= 0) {
          currentSelected = firstAvailableIdx;
        }
      }
      selectedIndexByBlock[blockIndex] = currentSelected;
      const pickerProducts = (block.products || []).map((prod, originalIndex) => ({
        prod,
        originalIndex,
      }));
      const selectedPickerEntry = pickerProducts.find((entry) => entry.originalIndex === currentSelected) || null;
      const orderedPickerProducts = selectedPickerEntry
        ? [selectedPickerEntry].concat(pickerProducts.filter((entry) => entry.originalIndex !== currentSelected))
        : pickerProducts;

      const categories = (context.state.categories || window.CatalogRepository?.getAllCategories?.() || [])
        .filter(category => category.code !== 'all' && Number(category.active ?? category.is_active ?? 1) === 1)
        .slice().sort((a, b) => Number(a.sort_order ?? a.sortOrder ?? 0) - Number(b.sort_order ?? b.sortOrder ?? 0) || Number(a.id) - Number(b.id));
      const categoryMap = new Map(categories.map((category, rank) => [Number(category.id), { category, rank }]));
      for (const entry of orderedPickerProducts) {
        const id = Number(entry.prod.product_id);
        const product = context.state.productCache?.get(id) || context.getProductPassport?.(id)?.product;
        const ids = [...new Set([...(product?.category_ids || product?.categoryIds || []),
          product?.category_id ?? product?.categoryId].map(Number).filter(id => id > 0))];
        const paths = ids.map(id => {
          const path = [], visited = new Set();
          let current = categoryMap.get(id);
          while (current && !visited.has(Number(current.category.id))) {
            visited.add(Number(current.category.id));
            path.unshift(current);
            current = categoryMap.get(Number(current.category.parent_id ?? current.category.parentId));
          }
          return path;
        }).filter(path => path.length);
        entry.categoryPath = paths.sort((a, b) => b.length - a.length || a[a.length - 1].rank - b[b.length - 1].rank)[0] || [];
      }
      orderedPickerProducts.sort((a, b) => {
        const left = a.categoryPath, right = b.categoryPath;
        if (!left.length || !right.length) return right.length - left.length;
        for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
          if (left[index].rank !== right[index].rank) return left[index].rank - right[index].rank;
        }
        return left.length - right.length;
      });
      let lastCategoryId = null;
      const appendPickerCard = (card, path) => {
        const categoryId = Number(path[path.length - 1]?.category.id || 0);
        if (lastCategoryId !== categoryId) {
          const heading = document.createElement('div');
          heading.className = 'shop-combo-picker-category';
          heading.textContent = path.map(entry => entry.category.name || entry.category.title).join(' \u203a ') || '\u0411\u0435\u0437 \u043a\u0430\u0442\u0435\u0433\u043e\u0440\u0438\u0438';
          listWrap.appendChild(heading);
          lastCategoryId = categoryId;
        }
        listWrap.appendChild(card);
      };

      const animateOpenPickerCardCollapse = () => {
        const expandEl = container.querySelector(".shop-combo-picker-expand");
        if (!expandEl || expandEl.dataset.closing === "1") return false;
        const rowEl = expandEl.closest(".shop-combo-picker-row");
        const summaryWrap = rowEl ? rowEl.querySelector(".shop-combo-picker-mid .cart-sub-container") : null;
        if (summaryWrap) summaryWrap.style.display = "";
        expandEl.dataset.closing = "1";
        const currentHeight = Math.max(0, expandEl.scrollHeight || expandEl.offsetHeight || 0);
        expandEl.style.maxHeight = currentHeight + "px";
        expandEl.style.opacity = "1";
        expandEl.style.pointerEvents = "none";
        void expandEl.offsetHeight;
        requestAnimationFrame(() => {
          expandEl.style.maxHeight = "0px";
          expandEl.style.opacity = "0";
        });
        return true;
      };

      orderedPickerProducts.forEach(({ prod, originalIndex, categoryPath }) => {
        const idx = originalIndex;
        if (!isComboPickerProductAvailable(prod)) return;
        const pickerProductId = Number(prod.product_id || 0);
        const hasPickerProductId = Number.isFinite(pickerProductId) && pickerProductId > 0;
        const pickerPreview = getPickerProductPreview(prod);
        const isPreviewReady = pickerPreview && typeof pickerPreview === "object";
        if (isPreviewReady && !canRenderPickerProduct(prod, idx)) return;
        const isSelected = isPreviewReady && idx === currentSelected;
        const isPickerUnavailableNow = () => {
          if (!isPreviewReady) return true;
          if (!hasPickerProductId) return false;
          if (idx === selectedIndexByBlock[blockIndex]) return false;
          return !canUseComboBlockSelectionAtIndex(blockIndex, idx, { preview: pickerPreview });
        };
        const pickerUnavailable = false;
        if (pickerUnavailable) return;
        const state = isSelected ? (selectionStateByBlock[blockIndex] || {}) : {};
        const initialVariantLabel = context.str(state.variant_label || "").trim();
        const initialIngredientsDisplay = Array.isArray(state.ingredients_display) ? state.ingredients_display : [];
        const previewRawPrice = isPreviewReady && pickerPreview.unit_price_before_discount != null && Number.isFinite(Number(pickerPreview.unit_price_before_discount))
          ? Number(pickerPreview.unit_price_before_discount)
          : null;
        const previewDiscountedPrice = previewRawPrice != null
          ? context.roundPrice(context.comboDiscountedPrice(previewRawPrice, discountPercent))
          : null;
        const displayPrice = isSelected && state.unit_price_override != null && Number.isFinite(state.unit_price_override)
          ? Number(state.unit_price_override)
          : (previewDiscountedPrice != null ? previewDiscountedPrice : context.comboDiscountedPrice(prod.price, discountPercent));
        const oldPrice = isSelected && state.unit_price_before_discount != null && Number.isFinite(state.unit_price_before_discount)
          ? Number(state.unit_price_before_discount)
          : (previewRawPrice != null ? previewRawPrice : (Number(prod.price) || 0));

        if (isModernCombo) {
          const defaultPreview = prewarmedPreviewMap.get(pickerProductId) || getComboPreviewFromProductPayload(prod);
          const { row: candidate, mid: candidateMid } = context.getSharedShopProductRuntime().createComboProductRow({
            photo: prod.product_photo, title: prod.product_name || '', picker: true, selected: isSelected, loading: !isPreviewReady,
          });
          const price = document.createElement('div');
          price.className = 'shop-combo-candidate-price';
          const defaultPrice = defaultPreview?.unit_price_before_discount;
          price.textContent = isSelected ? '\u0412 \u043a\u043e\u043c\u0431\u043e' :
            (isPreviewReady && defaultPrice != null ? context.money(context.comboDiscountedPrice(Number(defaultPrice), discountPercent)) : '\u2026');
          candidateMid.appendChild(price);
          const configure = () => { if (isPreviewReady) void openComboProductConfiguration(blockIndex, idx); };
          candidate.addEventListener('click', configure);
          candidate.addEventListener('keydown', event => {
            if (event.target === candidate && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); configure(); }
          });
          appendPickerCard(candidate, categoryPath);
          return;
        }

        const { row: card, mid, titleEl: t } = context.getSharedShopProductRuntime().createComboProductRow({
          photo: prod.product_photo, picker: true, selected: isSelected, loading: !isPreviewReady,
          title: getComboProductDisplayTitle(prod, {
            variant_label: initialVariantLabel || pickerPreview?.variant_label,
            variant_unit: state.variant_unit || pickerPreview?.variant_unit,
            variant_group_title: state.variant_group_title || pickerPreview?.variant_group_title,
          }),
          description: prod.product_description_short || "",
        });

        const detailsWrap = document.createElement("div");
        detailsWrap.className = "cart-sub-container";

        if (!isPreviewReady) {
          const loadingSub = document.createElement("div");
          loadingSub.className = "cart-sub";
          loadingSub.textContent = "Загрузка состава...";
          detailsWrap.appendChild(loadingSub);
        } else if (initialVariantLabel || initialIngredientsDisplay.length || state.option_items) {
          renderComboDetailsLines(detailsWrap, initialVariantLabel, initialIngredientsDisplay, {
            variantGroupTitle: state.variant_group_title || "",
            variantUnit: state.variant_unit || "",
            productId: prod.product_id, optionItems: state.option_items,
          });
        } else if (pickerPreview && typeof pickerPreview === "object") {
          renderComboDetailsLines(detailsWrap, context.str(pickerPreview.variant_label || "").trim(), Array.isArray(pickerPreview.ingredients_display) ? pickerPreview.ingredients_display : [], {
            variantGroupTitle: pickerPreview.variant_group_title || "",
            variantUnit: pickerPreview.variant_unit || "",
            productId: prod.product_id, optionItems: pickerPreview.option_items,
          });
        } else {
          renderComboFallbackDetailLines(detailsWrap, prod.product_description_short || "");
        }
        if (idx === expandedPickerProductIndex) detailsWrap.style.display = "none";
        mid.appendChild(detailsWrap);

        const bottomRow = document.createElement("div");
        bottomRow.className = "shop-combo-picker-bottom";

        const priceWrap = document.createElement("div");
        priceWrap.className = "shop-combo-picker-price";
        if (oldPrice > displayPrice) {
          const oldSpan = document.createElement("span");
          oldSpan.className = "shop-combo-old";
          oldSpan.textContent = context.moneyNoSign(oldPrice) + " ₽";
          priceWrap.appendChild(oldSpan);
        }
        const newSpan = document.createElement("span");
        newSpan.className = "shop-combo-price";
        newSpan.textContent = context.moneyNoSign(displayPrice) + " ₽";
        priceWrap.appendChild(newSpan);
        if (!useProductOptions) bottomRow.appendChild(priceWrap);

        const actionsWrap = document.createElement("div");
        actionsWrap.className = "shop-combo-picker-actions";

        const gearBtn = document.createElement("button");
        gearBtn.type = "button";
        gearBtn.className = "shop-combo-picker-gear" + (expandedPickerProductIndex === idx ? " is-open" : "");
        gearBtn.title = "Настройка состава и вариантов";
        gearBtn.disabled = !isPreviewReady;
        if (!isPreviewReady) gearBtn.style.opacity = "0.45";
        gearBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;
        gearBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (!isPreviewReady) return;
          if (useProductOptions) {
            await openComboProductConfiguration(blockIndex, idx);
            return;
          }
          if (idx !== currentSelected && isPickerUnavailableNow()) {
            context.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
            return;
          }
          const detailScroll = container.querySelector(".shop-combo-view:not(.shop-combo-main-backdrop) .shop-combo-detail-scroll");
          const listScroll = container.querySelector(".shop-combo-picker-list");
          let scrollParent = null;
          let parentScrollTop = 0;
          let p = container.parentElement;
          while (p) {
            const style = window.getComputedStyle(p);
            const oy = style.overflowY || style.overflow;
            if ((oy === "auto" || oy === "scroll" || oy === "overlay") && p.scrollHeight > p.clientHeight) {
              scrollParent = p;
              parentScrollTop = p.scrollTop;
              break;
            }
            p = p.parentElement;
          }
          const savedScroll = {
            detail: detailScroll ? detailScroll.scrollTop : 0,
            list: listScroll ? listScroll.scrollTop : 0,
            parentEl: scrollParent,
            parentTop: parentScrollTop,
          };
          if (idx !== currentSelected) {
            const applied = await guardComboDraftMutation(async () => {
              selectedIndexByBlock[blockIndex] = idx;
              await hydrateBlockSelection(blockIndex, {
                useRandomizer: false,
                preferSavedState: true,
              });
            }, {
              showToastOnOut: true,
              onReject: () => {
                renderBlockPicker(blockIndex, savedScroll);
              },
            });
            if (!applied) return;
          }
          animateOpenPickerCardCollapse();
          expandedPickerProductIndex = expandedPickerProductIndex === idx ? null : idx;
          gearBtn.classList.toggle("is-open", expandedPickerProductIndex === idx);
          if (comboPickerRenderTimer) {
            clearTimeout(comboPickerRenderTimer);
            comboPickerRenderTimer = null;
          }
          comboPickerRenderTimer = setTimeout(() => {
            comboPickerRenderTimer = null;
            renderBlockPicker(blockIndex, savedScroll);
          }, COMBO_PICKER_GEAR_ROTATE_MS);
        });
        if (!useProductOptions) {
          actionsWrap.appendChild(gearBtn);
        }

        const radio = document.createElement(useProductOptions ? "button" : "span");
        radio.className = useProductOptions ? "control shop-combo-picker-select" : "shop-combo-radio";
        if (useProductOptions) {
          radio.type = "button";
          radio.textContent = idx === currentSelected ? "\u0412\u044b\u0431\u0440\u0430\u043d\u043e" : "\u0412\u044b\u0431\u0440\u0430\u0442\u044c";
          radio.setAttribute("aria-pressed", String(idx === currentSelected));
          radio.disabled = !isPreviewReady;
        } else radio.setAttribute("aria-hidden", "true");
        radio.title = expandedPickerProductIndex === idx ? "Сохранить и применить" : "";
        if (!isPreviewReady) {
          radio.style.opacity = "0.35";
          radio.style.pointerEvents = "none";
        }
        if (idx === currentSelected) radio.classList.add("is-selected");
        radio.addEventListener("click", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!isPreviewReady) return;
          if (idx !== currentSelected && isPickerUnavailableNow()) {
            context.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
            return;
          }
          if (expandedPickerProductIndex === idx) {
            expandedPickerProductIndex = null;
            returnFromBlockPicker();
          } else {
            if (idx !== currentSelected) {
              const applied = await guardComboDraftMutation(async () => {
                selectedIndexByBlock[blockIndex] = idx;
                await hydrateBlockSelection(blockIndex, {
                  useRandomizer: false,
                  preferSavedState: true,
                });
              }, {
                showToastOnOut: true,
                onReject: () => {
                  renderBlockPicker(blockIndex);
                },
              });
              if (!applied) return;
            } else {
              try {
                await hydrateBlockSelection(blockIndex, {
                  useRandomizer: false,
                  preferSavedState: true,
                });
              } catch {}
            }
            returnFromBlockPicker();
          }
        });
        if (useProductOptions) {
          const sharedFooter = context.getSharedShopProductRuntime().createComboPickerFooter({
            selected: idx === currentSelected, selectButton: radio, configureButton: gearBtn, priceNode: priceWrap,
            configurationLabel: context.getSharedShopProductRuntime().getCatalogMediaPillLabel(
              context.getProductPassport(prod.product_id)?.product, true, 0, { configurationOnly: true }),
          });
          bottomRow.append(...sharedFooter.footer.children);
        } else {
          actionsWrap.appendChild(radio);
          bottomRow.appendChild(actionsWrap);
        }

        card.appendChild(mid);
        card.appendChild(bottomRow);

        card.addEventListener("click", async (e) => {
          if (e.target.closest(".shop-combo-picker-gear, .shop-combo-radio, .shop-combo-picker-select, button, a")) return;
          if (!isPreviewReady) return;
          if (useProductOptions) {
            await openComboProductConfiguration(blockIndex, idx);
            return;
          }
          if (idx !== currentSelected && isPickerUnavailableNow()) {
            context.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
            return;
          }
          if (idx !== currentSelected) {
            const applied = await guardComboDraftMutation(async () => {
              selectedIndexByBlock[blockIndex] = idx;
              await hydrateBlockSelection(blockIndex, {
                useRandomizer: false,
                preferSavedState: true,
              });
            }, {
              showToastOnOut: true,
              onReject: () => {
                renderBlockPicker(blockIndex);
              },
            });
            if (!applied) return;
          } else {
            try {
              await hydrateBlockSelection(blockIndex, {
                useRandomizer: false,
                preferSavedState: true,
              });
            } catch {}
          }
          returnFromBlockPicker();
        });

        card.addEventListener("keydown", event => {
          if (!useProductOptions || event.target !== card || !["Enter", " "].includes(event.key)) return;
          event.preventDefault();
          card.click();
        });

        const previewHasRenderableDetails = (preview) => {
          if (!preview || typeof preview !== "object") return false;
          const label = context.str(preview.variant_label || "").trim();
          if (label) return true;
          const ingList = Array.isArray(preview.ingredients_display) ? preview.ingredients_display : [];
          return ingList.some((ing) => {
            const name = context.str(ing?.name || ing?.ingredient_name || "").trim();
            const rawQty = ing?.qty ?? ing?.quantity;
            const numQty = typeof rawQty === "number" ? rawQty : parseFloat(rawQty);
            if (Number.isFinite(numQty) && numQty === 0) return false;
            return Boolean(name || (rawQty != null && rawQty !== ""));
          });
        };

        const applyPreviewToCard = (preview) => {
          if (!preview) return;
          const previewVariantLabel = context.str(preview.variant_label || "").trim();
          const previewIngredientsDisplay = Array.isArray(preview.ingredients_display)
            ? preview.ingredients_display
            : [];
          if (!isSelected) {
            const candidateAllowed = canUseComboPickerCandidateWithPreview(blockIndex, idx, preview, {
              scope: "block",
            });
            if (!candidateAllowed) {
              card.remove();
              return;
            }
          } else if (!initialVariantLabel && !initialIngredientsDisplay.length && !state.option_items) {
            const selectedState = selectionStateByBlock[blockIndex] || makeEmptyComboBlockState();
            selectedState.product_id = Number(prod.product_id || 0) || null;
            selectedState.variant_label = previewVariantLabel;
            selectedState.variant_group_id = preview.variant_group_id != null ? Number(preview.variant_group_id) : null;
            selectedState.variant_value_index = preview.variant_value_index != null ? Number(preview.variant_value_index) : null;
            selectedState.variant_group_title = context.str(preview.variant_group_title || "");
            selectedState.variant_unit = context.str(preview.variant_unit || "");
            selectedState.unit_id = preview.unit_id != null ? Number(preview.unit_id) : null;
            selectedState.ingredients_display = previewIngredientsDisplay.map((ing) => cloneComboDraftValue(ing));
            if (Array.isArray(preview.option_items)) selectedState.option_items = cloneComboDraftValue(preview.option_items);
            if (preview.unit_price_before_discount != null && Number.isFinite(preview.unit_price_before_discount)) {
              selectedState.unit_price_before_discount = Number(preview.unit_price_before_discount);
              selectedState.unit_price_override = context.roundPrice(context.comboDiscountedPrice(selectedState.unit_price_before_discount, discountPercent));
            } else if (preview.unit_price_override != null && Number.isFinite(preview.unit_price_override)) {
              selectedState.unit_price_override = Number(preview.unit_price_override);
            }
            selectionStateByBlock[blockIndex] = selectedState;
          }

          if (!initialVariantLabel && !initialIngredientsDisplay.length && !state.option_items) {
            t.textContent = getComboProductDisplayTitle(prod, preview);
            renderComboDetailsLines(detailsWrap, previewVariantLabel, previewIngredientsDisplay, {
              variantGroupTitle: preview.variant_group_title || "",
              variantUnit: preview.variant_unit || "",
              productId: prod.product_id, optionItems: preview.option_items,
            });
            const previewOldVal = preview.unit_price_before_discount != null && Number.isFinite(Number(preview.unit_price_before_discount))
              ? Number(preview.unit_price_before_discount)
              : null;
            const previewNewVal = previewOldVal != null
              ? context.roundPrice(context.comboDiscountedPrice(previewOldVal, discountPercent))
              : (preview.unit_price_override != null && Number.isFinite(Number(preview.unit_price_override)) ? Number(preview.unit_price_override) : null);
            if (previewNewVal != null) {
              const newSpan = priceWrap.querySelector(".shop-combo-price");
              if (newSpan) newSpan.textContent = context.moneyNoSign(previewNewVal) + " ₽";
              const oldVal = previewOldVal != null ? previewOldVal : 0;
              if (oldVal > previewNewVal) {
                let oldSpan = priceWrap.querySelector(".shop-combo-old");
                if (!oldSpan) {
                  oldSpan = document.createElement("span");
                  oldSpan.className = "shop-combo-old";
                  priceWrap.insertBefore(oldSpan, newSpan);
                }
                oldSpan.textContent = context.moneyNoSign(oldVal) + " ₽";
              } else {
                const oldSpan = priceWrap.querySelector(".shop-combo-old");
                if (oldSpan) oldSpan.remove();
              }
            }
          }

          if (!preview.hasConfigurable) {
            if (gearBtn && gearBtn.isConnected) {
              gearBtn.style.display = "none";
            }
          }
        };

        const prewarmedPreview = prewarmedPreviewMap instanceof Map
          ? prewarmedPreviewMap.get(Number(prod.product_id || 0))
          : null;
        if (prewarmedPreview) {
          applyPreviewToCard(prewarmedPreview);
          const needsFreshPreview =
            !initialVariantLabel &&
            !initialIngredientsDisplay.length &&
            !previewHasRenderableDetails(prewarmedPreview);
          if (needsFreshPreview && resolvedPreviewMapForBlock instanceof Map) {
            getComboProductPreview(prod.product_id)
              .then((preview) => {
                applyPreviewToCard(preview);
              })
              .catch(() => {});
          }
        }

        appendPickerCard(card, categoryPath);

        if (expandedPickerProductIndex === idx) {
          const expandWrap = document.createElement("div");
          expandWrap.className = "shop-combo-picker-expand";
          expandWrap.innerHTML = "<div class=\"shop-combo-picker-expand-loading\">Загрузка…</div>";
          card.appendChild(expandWrap);
          expandWrap.style.overflow = "hidden";
          expandWrap.style.maxHeight = "0px";
          expandWrap.style.opacity = "0";
          expandWrap.style.transition = "max-height 260ms ease, opacity 220ms ease";

          (async () => {
            const selectedProd = getSelectedProduct(blockIndex);
            if (!selectedProd) return;
            const productId = Number(selectedProd.product_id);
            const [product, variants, ingredients] = await Promise.all([
              context.ensureProduct(productId),
              context.resolveProductVariants(productId),
              context.resolveProductIngredients(productId),
            ]);
            if (!product) return;

            const state = selectionStateByBlock[blockIndex] || {};
            const variantIdx = state.variant_value_index != null ? Number(state.variant_value_index) : (variants[0]?.default_value_index ?? 0);
            const values = Array.isArray(variants[0]?.values) ? variants[0].values : [];
            const safeVariantIdx = values.length ? Math.max(0, Math.min(variantIdx, values.length - 1)) : 0;
            const variantLabel = values[safeVariantIdx] != null ? String(values[safeVariantIdx]) : "";

            const variantState = { selectedIndex: safeVariantIdx, value: values[safeVariantIdx], label: variantLabel };
            let baseUnitPrice = Array.isArray(variants) && variants.length ? context.getVariantUnitPrice(product, variants, variantState) : Number(product.price || 0);
            const ingredientQty = new Map((state.ingredients_display || []).map((ing) => [Number(ing.ingredient_id), Number(ing.quantity ?? ing.qty ?? 0)]));
            ingredients.forEach((ing) => {
              if (!ingredientQty.has(Number(ing.ingredient_id))) ingredientQty.set(Number(ing.ingredient_id), Number(ing.quantity ?? 0));
            });

            const updatePrice = () => {
              const vs = selectionStateByBlock[blockIndex] || {};
              const vIdx = vs.variant_value_index != null ? Number(vs.variant_value_index) : safeVariantIdx;
              const vState = { selectedIndex: vIdx, value: values[vIdx], label: String(values[vIdx] || "") };
              const baseUnit = Array.isArray(variants) && variants.length ? context.getVariantUnitPrice(product, variants, vState) : Number(product.price || 0);
              let unit = baseUnit;
              ingredients.forEach((ing) => {
                const q = Number(ingredientQty.get(Number(ing.ingredient_id)) ?? 0);
                const baseQty = Number(ing.quantity ?? 1);
                const ingredientBaseQty = ing.ingredient_base_qty != null && Number(ing.ingredient_base_qty) > 0 ? Number(ing.ingredient_base_qty) : 1;
                const ingredientPrice = Number(ing.ingredient_price || 0);
                const catalogBasePrice = ingredientBaseQty > 0 && ingredientPrice > 0 ? ingredientPrice / ingredientBaseQty : (ingredientPrice > 0 ? ingredientPrice : 0);
                const pricePerUnit = ing.price_override != null && Number(ing.price_override) >= 0 ? Number(ing.price_override) : catalogBasePrice;
                const currentQtyInBase = context.getQtyInBase(ing, q);
                const baseQtyInBase = context.getQtyInBase(ing, baseQty);
                const diff = (currentQtyInBase != null && baseQtyInBase != null && Number.isFinite(pricePerUnit))
                  ? pricePerUnit * (currentQtyInBase - baseQtyInBase)
                  : (Number.isFinite(pricePerUnit) ? (q - baseQty) * pricePerUnit : 0);
                unit += diff;
              });
              // Разрешаем цене опускаться ниже базовой при уменьшении состава, но не ниже нуля.
              unit = Math.max(0, unit);
              state.unit_price_before_discount = context.roundPrice(unit);
              const discounted = context.comboDiscountedPrice(unit, discountPercent);
              state.unit_price_override = context.roundPrice(discounted);
              state.product_id = productId;
              state.variant_label = vState.label;
              state.variant_group_id = (vGroup && (vGroup.id || vGroup.variant_group_id)) ? Number(vGroup.id || vGroup.variant_group_id) : null;
              state.variant_group_title = (vGroup && (vGroup.title || vGroup.title_label)) ? String(vGroup.title || vGroup.title_label) : "";
              state.variant_unit = (vGroup && (vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code)) ? String(vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code) : "";
              state.unit_id = vGroup && vGroup.unit_id != null ? Number(vGroup.unit_id) : null;
              state.variant_value_index = vIdx;
              state.ingredients_display = ingredients.map((ing) => ({
                ingredient_id: ing.ingredient_id,
                name: ing.ingredient_name || ing.name || "",
                quantity: ingredientQty.get(Number(ing.ingredient_id)) ?? 0,
                qty: ingredientQty.get(Number(ing.ingredient_id)) ?? 0,
                unit_id: ing.unit_id != null ? Number(ing.unit_id) : null,
                unit: ing.unit_short_title || ing.unit_title || ing.unit_code || "г",
              }));
              updatePriceDisplay();
            };

            const updatePriceDisplay = () => {
              const st = selectionStateByBlock[blockIndex] || {};
              const price = st.unit_price_override != null && Number.isFinite(st.unit_price_override) ? st.unit_price_override : context.comboDiscountedPrice(prod.price, discountPercent);
              const oldPriceVal = st.unit_price_before_discount != null && Number.isFinite(st.unit_price_before_discount) ? st.unit_price_before_discount : Number(prod.price) || 0;
              const priceEl = card.querySelector(".shop-combo-price");
              if (priceEl) priceEl.textContent = context.moneyNoSign(price) + " ₽";
              let oldEl = card.querySelector(".shop-combo-old");
              if (oldPriceVal > price) {
                if (!oldEl) {
                  oldEl = document.createElement("span");
                  oldEl.className = "shop-combo-old";
                  priceWrap.insertBefore(oldEl, priceWrap.querySelector(".shop-combo-price"));
                }
                oldEl.textContent = context.moneyNoSign(oldPriceVal) + " ₽";
              } else if (oldEl) {
                oldEl.remove();
              }
              if (typeof pickerFooterUpdate === "function") pickerFooterUpdate();
            };

            expandWrap.innerHTML = "";

            const expandInner = document.createElement("div");
            expandInner.className = "shop-combo-picker-expand-inner";

            const vGroup = Array.isArray(variants) && variants.length ? variants[0] : null;
            if (vGroup && values.length) {
              const vBlock = document.createElement("div");
              vBlock.className = "shop-combo-picker-variants";
              const vTitle = document.createElement("div");
              vTitle.className = "shop-combo-picker-expand-title";
              vTitle.textContent = vGroup.title || "Вариант";
              vBlock.appendChild(vTitle);
              const unitShort = context.str(vGroup.unit_short_title || vGroup.unit_title || vGroup.unit_code || "").trim();
              const vValuesRow = document.createElement("div");
              vValuesRow.className = "shop-combo-picker-variants-row";
              const canUseComboVariantIndex = (candidateIdx) => {
                const idxNum = Number(candidateIdx);
                if (!Number.isFinite(idxNum) || idxNum < 0 || idxNum >= values.length) return false;
                const snapshot = snapshotComboDraftState();
                state.variant_value_index = idxNum;
                state.variant_label = String(values[idxNum] || "");
                updatePrice();
                const allowed = canUseComboDraftQtyLocal(Math.max(1, Number(comboQty) || 1));
                restoreComboDraftState(snapshot);
                updatePrice();
                return allowed;
              };
              const refreshComboVariantButtons = () => {
                vValuesRow.querySelectorAll(".shop-combo-picker-variant-btn").forEach((buttonEl, buttonIndex) => {
                  const isSelectedVariant = Number(state.variant_value_index) === Number(buttonIndex);
                  const allowed = canUseComboVariantIndex(buttonIndex);
                  const unavailable = !allowed && !isSelectedVariant;
                  buttonEl.disabled = unavailable;
                  buttonEl.classList.toggle("is-unavailable", unavailable);
                  buttonEl.classList.toggle("is-active", isSelectedVariant);
                });
              };
              values.forEach((val, vIdx) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "shop-combo-picker-variant-btn" + (vIdx === safeVariantIdx ? " is-active" : "");
                const valStr = String(val);
                btn.textContent = unitShort ? valStr + " " + unitShort : valStr;
                const unavailable = !canUseComboVariantIndex(vIdx) && vIdx !== Number(state.variant_value_index);
                btn.disabled = unavailable;
                btn.classList.toggle("is-unavailable", unavailable);
                btn.addEventListener("click", async (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (btn.disabled) return;
                  const applied = await guardComboDraftMutation(() => {
                    state.variant_value_index = vIdx;
                    state.variant_label = String(val);
                    updatePrice();
                  }, {
                    showToastOnOut: true,
                    onReject: () => {
                      renderBlockPicker(blockIndex);
                    },
                  });
                  if (!applied) return;
                  refreshComboVariantButtons();
                });
                vValuesRow.appendChild(btn);
              });
              refreshComboVariantButtons();
              vBlock.appendChild(vValuesRow);
              expandInner.appendChild(vBlock);
            }

            if (allowIngredientChanges && ingredients.length) {
              const ingBlock = document.createElement("div");
              ingBlock.className = "shop-combo-picker-ingredients";
              const ingTitle = document.createElement("div");
              ingTitle.className = "shop-combo-picker-expand-title";
              ingTitle.textContent = "Состав (можно настроить):";
              ingBlock.appendChild(ingTitle);
              ingredients.forEach((ing) => {
                const ingId = Number(ing.ingredient_id);
                const hasIngredientProductId = Number.isFinite(ingId) && ingId > 0;
                const row = document.createElement("div");
                row.className = "shop-combo-picker-ingredient-row";
                const ingPhoto = Array.isArray(ing.ingredient_photos) && ing.ingredient_photos[0]
                  ? ing.ingredient_photos[0]
                  : "";
                const imgWrap = document.createElement("div");
                imgWrap.className = "shop-combo-picker-ingredient-img";
                if (ingPhoto) {
                  const img = context.createOptimizedImage(ingPhoto, { type: "cart-thumb", className: "", alt: "" });
                  imgWrap.appendChild(img);
                }
                row.appendChild(imgWrap);
                const name = document.createElement("span");
                name.className = "shop-combo-picker-ingredient-name";
                name.textContent = ing.ingredient_name || ing.name || "";
                row.appendChild(name);

                const unitShort = ing.unit_short_title || ing.unit_title || "";
                const step = Number(ing.quantity_step ?? 1) || 1;
                const minQty = Number(ing.quantity_min ?? 0);
                const maxQtyRaw = Number(ing.quantity_max);
                const hasMax = Number.isFinite(maxQtyRaw) && maxQtyRaw > 0;
                const maxQty = hasMax ? maxQtyRaw : Infinity;

                const qtyWrap = document.createElement("div");
                qtyWrap.className = "shop-combo-picker-ingredient-qty";

                const btnMinus = document.createElement("button");
                btnMinus.type = "button";
                btnMinus.className = "shop-combo-picker-ingredient-btn";
                btnMinus.textContent = "−";

                const qtyVal = document.createElement("span");
                qtyVal.className = "shop-combo-picker-ingredient-qty-val";
                let currentQty = ingredientQty.get(ingId);
                if (currentQty == null) {
                  currentQty = Number(ing.quantity ?? 0);
                  if (!Number.isFinite(currentQty)) currentQty = 0;
                }
                currentQty = Math.min(Math.max(currentQty, minQty), maxQty);
                ingredientQty.set(ingId, currentQty);
                qtyVal.textContent = currentQty + " " + unitShort;
                const isIngUnavailableForPlus = () => {
                  if (!hasIngredientProductId) return false;
                  const prev = Number(ingredientQty.get(ingId) ?? 0);
                  let next = prev + step;
                  if (next > maxQty) next = maxQty;
                  if (!Number.isFinite(next) || next <= prev) return false;
                  const snapshot = snapshotComboDraftState();
                  ingredientQty.set(ingId, next);
                  updatePrice();
                  const allowed = canUseComboDraftQtyLocal(Math.max(1, Number(comboQty) || 1));
                  restoreComboDraftState(snapshot);
                  ingredientQty.set(ingId, prev);
                  updatePrice();
                  return !allowed;
                };

                const btnPlus = document.createElement("button");
                btnPlus.type = "button";
                btnPlus.className = "shop-combo-picker-ingredient-btn";
                btnPlus.textContent = "+";

                const bindPressFx = (btn) => {
                  if (!btn) return;
                  const pressOn = () => {
                    if (btn.disabled) return;
                    btn.classList.add("is-pressed");
                  };
                  const pressOff = () => btn.classList.remove("is-pressed");
                  btn.addEventListener("pointerdown", pressOn);
                  btn.addEventListener("pointerup", pressOff);
                  btn.addEventListener("pointercancel", pressOff);
                  btn.addEventListener("pointerleave", pressOff);
                  btn.addEventListener("blur", pressOff);
                };
                bindPressFx(btnMinus);
                bindPressFx(btnPlus);

                btnMinus.disabled = currentQty <= minQty;
                btnPlus.disabled = currentQty >= maxQty || isIngUnavailableForPlus();

                btnMinus.addEventListener("click", (e) => {
                  e.stopPropagation();
                  const prev = Number(ingredientQty.get(ingId) ?? 0);
                  let next = prev - step;
                  if (next < minQty) next = minQty;
                  if (!Number.isFinite(next)) next = minQty;
                  ingredientQty.set(ingId, next);
                  updatePrice();
                  qtyVal.textContent = next + " " + unitShort;
                  btnMinus.disabled = next <= minQty;
                  btnPlus.disabled = next >= maxQty || isIngUnavailableForPlus();
                });

                btnPlus.addEventListener("click", async (e) => {
                  e.stopPropagation();
                  if (isIngUnavailableForPlus()) {
                    btnPlus.disabled = true;
                    context.showToast("\u0411\u043e\u043b\u044c\u0448\u0435 \u043d\u0435\u0442 \u0432 \u043d\u0430\u043b\u0438\u0447\u0438\u0438");
                    return;
                  }
                  const prev = Number(ingredientQty.get(ingId) ?? 0);
                  let next = prev + step;
                  if (next > maxQty) next = maxQty;
                  if (!Number.isFinite(next)) next = maxQty;
                  const applied = await guardComboDraftMutation(() => {
                    ingredientQty.set(ingId, next);
                    updatePrice();
                  }, {
                    showToastOnOut: true,
                    onReject: () => {
                      renderBlockPicker(blockIndex);
                    },
                  });
                  if (!applied) return;
                  qtyVal.textContent = next + " " + unitShort;
                  btnMinus.disabled = next <= minQty;
                  btnPlus.disabled = next >= maxQty || isIngUnavailableForPlus();
                });

                qtyWrap.appendChild(btnMinus);
                qtyWrap.appendChild(qtyVal);
                qtyWrap.appendChild(btnPlus);
                row.appendChild(qtyWrap);
                ingBlock.appendChild(row);
              });
              expandInner.appendChild(ingBlock);
            }

            expandWrap.appendChild(expandInner);
            expandWrap.addEventListener("click", (e) => {
              e.stopPropagation();
            });
            updatePrice();
            requestAnimationFrame(() => {
              const targetHeight = Math.max(0, expandWrap.scrollHeight || expandInner.scrollHeight || 0);
              expandWrap.style.maxHeight = targetHeight + "px";
              expandWrap.style.opacity = "1";
              let scrollContainer = expandWrap.parentElement;
              while (scrollContainer) {
                const style = window.getComputedStyle(scrollContainer);
                const oy = style.overflowY || style.overflow;
                if ((oy === "auto" || oy === "scroll" || oy === "overlay") && scrollContainer.scrollHeight > scrollContainer.clientHeight) {
                  break;
                }
                scrollContainer = scrollContainer.parentElement;
              }
              if (!scrollContainer) return;
              const parentRow = expandWrap.closest(".shop-combo-picker-row");
              const target = parentRow || expandWrap;
              const targetRect = target.getBoundingClientRect();
              const containerRect = scrollContainer.getBoundingClientRect();
              const targetTopInContent = scrollContainer.scrollTop + (targetRect.top - containerRect.top);
              if (typeof scrollContainer.scrollTo === "function") {
                scrollContainer.scrollTo({
                  top: targetTopInContent,
                  behavior: document.body?.classList.contains("page-kso") ? "auto" : "smooth",
                });
              } else {
                scrollContainer.scrollTop = targetTopInContent;
              }
            });
          })();
        }
      });

      if (!listWrap.childElementCount) {
        const emptyState = document.createElement("div");
        emptyState.className = "shop-combo-picker-empty";
        emptyState.textContent = "Нет доступных вариантов для замены";
        listWrap.appendChild(emptyState);
      }

      wrap.appendChild(listWrap);

      const { footer, updateFooterAction } = renderFooter({
        onQtyChanged: () => {
          const detailEl = container.querySelector(".shop-combo-view:not(.shop-combo-main-backdrop) .shop-combo-detail-scroll");
          const listEl = container.querySelector(".shop-combo-picker-list");
          let scrollParent = null;
          let parentScrollTop = 0;
          let p = container.parentElement;
          while (p) {
            const style = window.getComputedStyle(p);
            const oy = style.overflowY || style.overflow;
            if ((oy === "auto" || oy === "scroll" || oy === "overlay") && p.scrollHeight > p.clientHeight) {
              scrollParent = p;
              parentScrollTop = p.scrollTop;
              break;
            }
            p = p.parentElement;
          }
          renderBlockPicker(blockIndex, {
            detail: detailEl ? detailEl.scrollTop : 0,
            list: listEl ? listEl.scrollTop : 0,
            parentEl: scrollParent,
            parentTop: parentScrollTop,
          });
        },
        actionLabel: isModernCombo ? '\u041d\u0430\u0437\u0430\u0434 \u0432 \u043a\u043e\u043c\u0431\u043e' : (isEditFromCart ? '\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c' : '\u0432 \u043a\u043e\u0440\u0437\u0438\u043d\u0443'),
        onAdd: isModernCombo ? returnFromBlockPicker : saveComboToCart,
        backOnly: isModernCombo,
      });
      pickerFooterUpdate = updateFooterAction;
      updateFooterAction();

      const viewWrap = document.createElement("div");
      viewWrap.className = "shop-combo-view";
      wrap.classList.add("shop-combo-detail-scroll");
      viewWrap.appendChild(wrap);
      viewWrap.appendChild(footer);
      container.appendChild(viewWrap);
      cachedPickerView = viewWrap;
      cachedPickerStateKey = pickerStateKey;

      if (scrollToRestore) {
        const detailEl = container.querySelector(".shop-combo-view:not(.shop-combo-main-backdrop) .shop-combo-detail-scroll");
        const listEl = container.querySelector(".shop-combo-picker-list");
        if (detailEl && scrollToRestore.detail >= 0) detailEl.scrollTop = scrollToRestore.detail;
        if (listEl && scrollToRestore.list >= 0) listEl.scrollTop = scrollToRestore.list;
        if (scrollToRestore.parentEl && scrollToRestore.parentEl.isConnected && scrollToRestore.parentTop >= 0) {
          scrollToRestore.parentEl.scrollTop = scrollToRestore.parentTop;
        }
      } else {
        requestAnimationFrame(() => {
          const detailEl = container.querySelector(".shop-combo-view:not(.shop-combo-main-backdrop) .shop-combo-detail-scroll");
          const listEl = container.querySelector(".shop-combo-picker-list");
          if (detailEl) detailEl.scrollTop = 0;
          if (listEl) listEl.scrollTop = 0;
        });
      }

      // Шаг назад: стрелка в шапке и кнопка "Назад" на Android
      if (context.openCartSheetCtx && !isModalComboPage) {
        const doStepBack = () => {
          renderMainView();
          context.setSheetHeaderMode("product", {
            onBack,
            discountBadge: discountBadgeText,
            favoriteBuildSnapshot: buildCurrentComboFavoriteSnapshot,
          });
          context.openCartSheetCtx.comboStepBack = null;
          context.sheetNavigationState.screen = "combo";
        };
        context.openCartSheetCtx.comboStepBack = doStepBack;
        context.setSheetHeaderMode("product", {
          onBack: doStepBack,
          discountBadge: discountBadgeText,
          favoriteBuildSnapshot: buildCurrentComboFavoriteSnapshot,
        });
        context.sheetNavigationState.screen = "comboPicker";
      }
    }

    (async () => {
      await hydrateComboSelectionsFromDefaults();
      if (!isComboRenderCurrent()) return;
      if (useProductOptions && blocks.some(block => Number(block.min_select ?? 1) > 0 && !block.products.length)) {
        const empty = document.createElement("div");
        empty.className = "shop-combo-picker-empty";
        empty.textContent = "Нет товаров для сборки комбо";
        container.replaceChildren(empty);
        return;
      }
      renderMainView();
      blocks.forEach((block) => {
        warmBlockPickerPreviews(block).catch(error => console.error('Combo options prewarm failed', error));
      });
    })().catch(error => {
      console.error('Combo configuration load failed', error);
      if (!container.isConnected || !isComboRenderCurrent()) return;
      const message = document.createElement('div');
      message.className = 'shop-combo-picker-empty';
      message.textContent = 'Не удалось загрузить настройки комбо. Откройте комбо повторно.';
      container.replaceChildren(message);
    });
  }

  return { buildProductDetailsContent, renderComboDetailsInto };
});

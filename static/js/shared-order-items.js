(function () {
  "use strict";

  function str(value) {
    return value == null ? "" : String(value);
  }

  function escapeHtml(value) {
    return str(value).replace(/[&<>"']/g, function (char) {
      switch (char) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        case "'":
          return "&#39;";
        default:
          return char;
      }
    });
  }

  function toFiniteNumber(value) {
    var num = Number(value);
    return Number.isFinite(num) ? num : 0;
  }

  function toPositiveNumber(value) {
    var num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  function roundMoney(value) {
    return Math.round(toFiniteNumber(value) * 100) / 100;
  }

  function defaultMoney(value) {
    var normalized = roundMoney(value);
    return normalized.toLocaleString("ru-RU") + " \u20bd";
  }

  function moneyOf(value, money) {
    if (typeof money === "function") {
      try {
        return String(money(value));
      } catch (_) {}
    }
    return defaultMoney(value);
  }

  function getItemQty(item) {
    var qty = Number(item && (item.qty != null ? item.qty : item.quantity));
    return Number.isFinite(qty) && qty > 0 ? Math.max(1, Math.trunc(qty)) : 1;
  }

  function isGiftRewardItem(item) {
    return Number(item && item.is_gift_reward || 0) === 1;
  }

  function isAutoAddItem(item) {
    if (Number(item && item.auto_add || 0) === 1) return true;
    var name = str(item && (item.product_name || item.name) || "").trim().toLowerCase();
    return name === "\u043f\u0440\u0438\u0431\u043e\u0440\u044b";
  }

  function isPaidAutoAddItem(item) {
    return Number(item && item.auto_add || 0) === 1 && item.auto_add_pricing_mode === "product";
  }

  function mergeAutoAddDisplayItems(items) {
    var source = Array.isArray(items) ? items : [];
    var keyOf = function (item) {
      return JSON.stringify([Number(item.product_id), item.variants || [], item.options || [], item.ingredients || []]);
    };
    var autoByKey = new Map();
    source.forEach(function (item) {
      if (Number(item.auto_add) === 1 && Number(item.auto_add_rule_version) === 1 && item.auto_add_pricing_mode !== 'product') autoByKey.set(keyOf(item), item);
    });
    var grouped = new Map(), output = [];
    source.forEach(function (item) {
      var key = keyOf(item), auto = autoByKey.get(key);
      if (!auto || isGiftRewardItem(item) || isComboItem(item)) { output.push(item); return; }
      var group = grouped.get(key);
      if (!group) { group = { ...auto, qty: 0, line_total: 0, old_line_total: 0, auto_add_free_qty: 0 }; grouped.set(key, group); output.push(group); }
      var pricing = getOrderItemDisplayPricing(item), qty = getItemQty(item);
      group.qty += qty;
      group.line_total = roundMoney(group.line_total + pricing.currentTotal);
      group.old_line_total = roundMoney(group.old_line_total + Math.max(pricing.originalTotal, Number(item.price || 0) * qty, pricing.currentTotal));
      group.auto_add_free_qty += Number(item.auto_add_free_qty || 0);
      group.discount_percent = group.old_line_total > 0 ? (1 - group.line_total / group.old_line_total) * 100 : 0;
      group.discount = { ...(group.discount || {}), percent: group.discount_percent, original_line_total: group.old_line_total };
    });
    return output;
  }

  function sortAutoAddToEnd(items) {
    return (Array.isArray(items) ? items : [])
      .map(function (item, index) {
        return { item: item, index: index };
      })
      .sort(function (left, right) {
        var paidOrder = Number(isPaidAutoAddItem(left.item)) - Number(isPaidAutoAddItem(right.item));
        if (paidOrder) return paidOrder;
        var leftAuto = isAutoAddItem(left.item);
        var rightAuto = isAutoAddItem(right.item);
        if (leftAuto && !rightAuto) return 1;
        if (!leftAuto && rightAuto) return -1;
        return left.index - right.index;
      })
      .map(function (entry) {
        return entry.item;
      });
  }

  function cleanPhotos(value, maxItems) {
    return (Array.isArray(value) ? value : [])
      .map(function (src) {
        return str(src).trim();
      })
      .filter(Boolean)
      .slice(0, maxItems || 4);
  }

  function getCurrentCatalogPhotos(item) {
    var productId = Number(item && item.product_id || 0);
    var product = productId > 0 && window.CatalogRepository
      && typeof window.CatalogRepository.getProduct === "function"
      ? window.CatalogRepository.getProduct(productId)
      : null;
    if (!product || product.unavailable === true) return [];
    var photos = cleanPhotos(product.photos, 4);
    if (photos.length) return photos;
    var single = str(product.photo || product.image_url || product.photo_url).trim();
    return single ? [single] : [];
  }

  function normalizeVariantUnitLabel(unitRaw) {
    var raw = str(unitRaw).trim();
    if (!raw) return "";
    var key = raw.toLowerCase();
    var map = {
      "\u0448\u0442\u0443\u043a": "\u0448\u0442",
      "\u0448\u0442\u0443\u043a\u0430": "\u0448\u0442",
      "\u0448\u0442": "\u0448\u0442",
      "\u0433\u0440\u0430\u043c\u043c": "\u0433",
      "\u0433\u0440\u0430\u043c\u043c\u0430": "\u0433",
      "\u0433\u0440": "\u0433",
      "\u0433": "\u0433",
      "\u043a\u0438\u043b\u043e\u0433\u0440\u0430\u043c\u043c": "\u043a\u0433",
      "\u043a\u0438\u043b\u043e\u0433\u0440\u0430\u043c\u043c\u0430": "\u043a\u0433",
      "\u043a\u0433": "\u043a\u0433",
      "\u043c\u0438\u043b\u043b\u0438\u043b\u0438\u0442\u0440": "\u043c\u043b",
      "\u043c\u0438\u043b\u043b\u0438\u043b\u0438\u0442\u0440\u0430": "\u043c\u043b",
      "\u043c\u043b": "\u043c\u043b",
      "\u043b\u0438\u0442\u0440": "\u043b",
      "\u043b\u0438\u0442\u0440\u0430": "\u043b",
      "\u043b": "\u043b"
    };
    return map[key] || raw;
  }

  function extractVariantUnitFromGroupTitle(groupTitleRaw) {
    var groupTitle = str(groupTitleRaw).trim();
    if (!groupTitle) return "";
    var match = groupTitle.match(/\(([^)]+)\)\s*$/);
    if (!match) return "";
    return normalizeVariantUnitLabel(str(match[1]).trim());
  }

  function mergeVariantUnit(labelRaw, unitRaw) {
    var label = str(labelRaw).trim();
    var unit = str(unitRaw).trim();
    if (!label) return unit;
    if (!unit) return label;

    var escapedUnit = unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var measureMatch = label.match(new RegExp("^\\s*([\\d.,]+\\s*" + escapedUnit + ")(?:\\b|\\s|$)", "i"));
    if (measureMatch && str(measureMatch[1]).trim()) {
      return str(measureMatch[1]).trim();
    }

    var labelLower = label.toLowerCase();
    var unitLower = unit.toLowerCase();
    if (labelLower === unitLower || labelLower.endsWith(" " + unitLower)) {
      return label;
    }
    return (label + " " + unit).trim();
  }

  function buildVariantDisplayLine(labelRaw, unitRaw, groupTitleRaw) {
    var label = str(labelRaw).trim();
    if (label.indexOf(":") !== -1) {
      var valueOnly = str(label.split(":").slice(1).join(":")).trim();
      label = valueOnly || label;
    }
    var unit = str(unitRaw).trim() || extractVariantUnitFromGroupTitle(groupTitleRaw);
    return mergeVariantUnit(label, unit);
  }

  function formatQtyUnitName(qtyRaw, unitRaw, nameRaw) {
    var qtyNum = Number(qtyRaw);
    var qtyText = Number.isFinite(qtyNum)
      ? String(Number.isInteger(qtyNum) ? qtyNum : Number(qtyNum.toFixed(3)))
      : str(qtyRaw).trim();
    var unitText = str(unitRaw).trim();
    var nameText = str(nameRaw).trim();
    return [qtyText, unitText, nameText].filter(Boolean).join(" ").trim();
  }

  function formatIngredientLine(ingredient) {
    if (!ingredient || typeof ingredient !== "object") return "";
    var qty = ingredient.qty != null ? ingredient.qty : ingredient.quantity;
    var qtyNum = Number(qty);
    if (Number.isFinite(qtyNum) && qtyNum <= 0) return "";
    return formatQtyUnitName(
      qty,
      ingredient.unit_label || ingredient.unit || ingredient.unitLabel || ingredient.unit_short_title || ingredient.unit_title || "",
      ingredient.ingredient_name || ingredient.name || ""
    );
  }

  function formatOptionLine(option) {
    if (!option || typeof option !== "object") return "";
    var qty = Number(option.qty != null ? option.qty : option.quantity);
    if (Number.isFinite(qty) && qty <= 0) return "";
    var variantLine = mergeVariantUnit(
      option.variant_label || option.variantLabel || "",
      option.variant_unit || option.variantUnit || option.unit || ""
    );
    var title = str(option.title || option.name || "").trim();
    if (variantLine && title) return (variantLine + " " + title).trim();
    if (variantLine) return variantLine;
    return formatQtyUnitName(Number.isFinite(qty) && qty > 0 ? qty : 1, "", title);
  }

  function getItemLineTotal(item) {
    if (isGiftRewardItem(item)) return 0;
    var lineTotal = Number(item && (item.line_total != null ? item.line_total : (item.total != null ? item.total : item.total_price)));
    if (Number.isFinite(lineTotal)) return roundMoney(Math.max(0, lineTotal));
    return roundMoney(Math.max(0, toFiniteNumber(item && item.price) * getItemQty(item)));
  }

  function getOrderItemDisplayPricing(item) {
    var qty = getItemQty(item);
    var currentTotal = getItemLineTotal(item);
    var explicitOriginal = toPositiveNumber(item && item.discount && item.discount.original_line_total);
    var oldLineTotal = toPositiveNumber(item && item.old_line_total);
    var oldPrice = toPositiveNumber(item && item.old_price);
    var originalFromUnit = oldPrice > 0 ? roundMoney(oldPrice * qty) : 0;

    var originalTotal = Math.max(explicitOriginal, oldLineTotal, originalFromUnit);
    if (!(originalTotal > currentTotal) || isGiftRewardItem(item)) {
      originalTotal = 0;
    }

    var discountPercent = toPositiveNumber(
      item && item.discount && item.discount.percent != null
        ? item.discount.percent
        : (item && (item.discount_percent != null ? item.discount_percent : item.discountPercent))
    );
    if (!(discountPercent > 0) && originalTotal > currentTotal && originalTotal > 0) {
      discountPercent = Math.round(((originalTotal - currentTotal) / originalTotal) * 10000) / 100;
    }
    if (!Number.isFinite(discountPercent) || discountPercent <= 0 || !(originalTotal > currentTotal)) {
      discountPercent = 0;
    }
    if (discountPercent > 100) discountPercent = 100;

    return {
      currentTotal: currentTotal,
      originalTotal: originalTotal,
      showOld: originalTotal > currentTotal,
      discountPercent: discountPercent
    };
  }

  function distributeDisplayDiscountAcrossLines(entries, extraOrderDiscount) {
    var eligible = (Array.isArray(entries) ? entries : [])
      .map(function (entry, index) {
        return {
          index: index,
          amountCents: Math.max(0, Math.round(Number(entry && entry.baseTotal || 0) * 100))
        };
      })
      .filter(function (entry) {
        return entry.amountCents > 0;
      });

    var discountsByIndex = new Map();
    if (!eligible.length) return discountsByIndex;

    var totalDiscountCents = Math.max(0, Math.round(roundMoney(extraOrderDiscount) * 100));
    if (!(totalDiscountCents > 0)) return discountsByIndex;

    var baseTotalCents = eligible.reduce(function (sum, entry) {
      return sum + entry.amountCents;
    }, 0);
    if (!(baseTotalCents > 0)) return discountsByIndex;

    var cappedDiscountCents = Math.min(totalDiscountCents, baseTotalCents);
    var prepared = eligible.map(function (entry) {
      var exact = cappedDiscountCents * (entry.amountCents / baseTotalCents);
      var floorValue = Math.min(entry.amountCents, Math.floor(exact));
      return {
        index: entry.index,
        amountCents: entry.amountCents,
        exact: exact,
        floorValue: floorValue,
        fraction: exact - floorValue
      };
    });

    var distributedCents = prepared.reduce(function (sum, entry) {
      return sum + entry.floorValue;
    }, 0);
    var remainderCents = Math.max(0, cappedDiscountCents - distributedCents);

    prepared
      .slice()
      .sort(function (left, right) {
        return (
          right.fraction - left.fraction
          || right.amountCents - left.amountCents
          || left.index - right.index
        );
      })
      .forEach(function (entry) {
        if (!(remainderCents > 0)) return;
        if (entry.floorValue >= entry.amountCents) return;
        entry.floorValue += 1;
        remainderCents -= 1;
      });

    prepared.forEach(function (entry) {
      discountsByIndex.set(entry.index, roundMoney(entry.floorValue / 100));
    });

    return discountsByIndex;
  }

  function buildReadonlyOrderDisplayPricingList(items, opts) {
    var normalizedItems = Array.isArray(items) ? items : [];
    var preserveStoredLineTotals = Boolean(opts && (opts.preserveStoredLineTotals || opts.useStoredLineTotalsOnly));
    var prepared = normalizedItems.map(function (item) {
      var pricing = getOrderItemDisplayPricing(item);
      return {
        baseTotal: roundMoney(Number(pricing.currentTotal || 0)),
        originalTotal: roundMoney(Math.max(Number(pricing.originalTotal || 0), Number(pricing.currentTotal || 0))),
      };
    });

    var itemLevelDiscountTotal = roundMoney(prepared.reduce(function (sum, entry) {
      return sum + Math.max(0, Number(entry.originalTotal || 0) - Number(entry.baseTotal || 0));
    }, 0));

    var totalDiscount = roundMoney(Math.max(
      0,
      Number(opts && opts.discountAmount != null
        ? opts.discountAmount
        : (opts && opts.order ? opts.order.discount_amount : 0))
    ));
    var calculatedExtraOrderDiscount = roundMoney(Math.max(0, totalDiscount - itemLevelDiscountTotal));
    var extraOrderDiscount = preserveStoredLineTotals ? 0 : calculatedExtraOrderDiscount;
    var allocatedByIndex = distributeDisplayDiscountAcrossLines(prepared, extraOrderDiscount);

    return prepared.map(function (entry, index) {
      var allocatedDiscount = roundMoney(Number(allocatedByIndex.get(index) || 0));
      var currentTotal = roundMoney(Math.max(0, Number(entry.baseTotal || 0) - allocatedDiscount));
      var originalTotal = roundMoney(Math.max(Number(entry.originalTotal || 0), Number(entry.baseTotal || 0), currentTotal));
      var discountPercent = 0;
      if (originalTotal > currentTotal && originalTotal > 0) {
        discountPercent = Math.round(((originalTotal - currentTotal) / originalTotal) * 10000) / 100;
      }
      if (!Number.isFinite(discountPercent) || discountPercent <= 0) discountPercent = 0;
      if (discountPercent > 100) discountPercent = 100;

      return {
        currentTotal: currentTotal,
        originalTotal: originalTotal > currentTotal ? originalTotal : currentTotal,
        showOld: originalTotal > currentTotal,
        discountPercent: discountPercent
      };
    });
  }

  function renderPriceGroup(pricing, opts) {
    var currentHtml = escapeHtml(moneyOf(pricing.currentTotal, opts && opts.money));
    var oldHtml = pricing.showOld ? escapeHtml(moneyOf(pricing.originalTotal, opts && opts.money)) : "";
    var badgeText = pricing.discountPercent > 0 ? ("-" + Math.round(pricing.discountPercent) + "%") : "";

    return (
      '<div class="cart-price-group">' +
        '<div class="cart-price-stack">' +
          '<div class="cart-price">' + currentHtml + "</div>" +
          '<div class="cart-old' + (pricing.showOld ? "" : " hidden") + '">' + oldHtml + "</div>" +
        "</div>" +
        '<span class="cart-discount-badge' + (badgeText ? "" : " hidden") + '">' + (badgeText ? escapeHtml(badgeText) : "") + "</span>" +
      "</div>"
    );
  }

  function getBuyXGetYBadgeText(item) {
    var badge = item && item.buy_x_get_y_badge;
    if (badge && typeof badge === "object") {
      var text = str(badge.badge_text || "").trim();
      var plusMatch = text.match(/^(\d+)\s*\+\s*(\d+)$/);
      var equalsMatch = text.match(/^(\d+)\s*=\s*(\d+)$/);
      var hasQty = badge.buy_qty != null || badge.reward_qty != null || !!plusMatch || !!equalsMatch;
      if (!hasQty) return text;
      var buyQty = Math.max(1, Math.floor(Number(badge.buy_qty != null ? badge.buy_qty : (plusMatch ? plusMatch[1] : equalsMatch && equalsMatch[2]))) || 1);
      var rewardFromEquals = equalsMatch ? Math.max(1, Number(equalsMatch[1] || 0) - Number(equalsMatch[2] || 0)) : 0;
      var rewardQty = Math.max(1, Math.floor(Number(badge.reward_qty != null ? badge.reward_qty : (plusMatch ? plusMatch[2] : rewardFromEquals))) || 1);
      return buyQty > 0 && rewardQty > 0 ? (buyQty + rewardQty) + "=" + buyQty : text;
    }
    return "";
  }

  function renderBuyXGetYBadgeHtml(item) {
    var text = getBuyXGetYBadgeText(item);
    return text ? '<span class="order-item-bogo-badge">' + escapeHtml(text) + "</span>" : "";
  }

  function renderComboThumbHtml(item, opts) {
    var selections = Array.isArray(item && item.selections) ? item.selections : [];
    var selectionPhotos = selections
      .map(function (selection) {
        return str(selection && selection.product_photo).trim();
      })
      .filter(Boolean);
    var photos = (selectionPhotos.length ? selectionPhotos : cleanPhotos(item && item.photos, 4)).slice(0, 4);
    var photoOrder = [0, 2, 3, 1];

    return (
      '<div class="cart-combo-thumb">' +
        renderBuyXGetYBadgeHtml(item) +
        photoOrder.map(function (index) {
          var photo = photos[index] || "";
          if (!photo) {
            return '<div class="cart-combo-thumb__cell cart-combo-thumb__cell--empty"></div>';
          }
          return (
            '<div class="cart-combo-thumb__cell">' +
              '<img class="cart-thumb" src="' + escapeHtml(photo) + '" alt="" />' +
            "</div>"
          );
        }).join("") +
      "</div>"
    );
  }

  function getOrderProductPhoto(item, productCache) {
    var photos = cleanPhotos(item && item.photos, 4);
    if (!photos.length) {
      var snapshotPhoto = str(item && (item.photo || item.product_photo || item.image_url || item.photo_url)).trim();
      if (snapshotPhoto) photos = [snapshotPhoto];
    }
    if (!photos.length && productCache && item && item.product_id) {
      var product = productCache.get(Number(item.product_id));
      photos = cleanPhotos(product && product.photos, 1);
    }
    if (!photos.length) photos = getCurrentCatalogPhotos(item);
    return photos[0] || "";
  }

  function renderProductThumbHtml(item, opts) {
    var placeholder = str(opts && opts.placeholderImage).trim() || "/static/img/placeholder.png";
    var mainPhoto = getOrderProductPhoto(item, opts && opts.productCache) || placeholder;
    var badgeHtml = renderBuyXGetYBadgeHtml(item);
    var quickPrintHtml = "";
    if (opts && opts.showQuickLabelPrint) {
      quickPrintHtml = (
        '<button type="button" class="order-item-quick-label-btn icon-btn btn-xs" ' +
        'data-action="order-print-item-label" data-item-index="' + Number(opts && opts.itemIndex != null ? opts.itemIndex : 0) + '" ' +
        'title="\u041f\u0435\u0447\u0430\u0442\u044c \u044d\u0442\u0438\u043a\u0435\u0442\u043a\u0443">' +
          '<i class="fas fa-print"></i>' +
        '</button>'
      );
    }
    var imageHtml = '<img class="cart-thumb" src="' + escapeHtml(mainPhoto) + '" alt="" />';
    if (!badgeHtml && !quickPrintHtml) return imageHtml;
    return (
      '<span class="order-item-thumb-wrap">' +
        imageHtml +
        badgeHtml +
        quickPrintHtml +
      "</span>"
    );
  }

  function renderDetailLines(lines) {
    if (!Array.isArray(lines) || !lines.length) return "";
    return (
      '<div class="cart-sub-container">' +
        '<div class="cart-sub-details">' +
          lines.map(function (line) {
            return '<div class="cart-sub-detail-item">&bull; ' + escapeHtml(line) + "</div>";
          }).join("") +
        "</div>" +
      "</div>"
    );
  }

  function renderComboDetails(item) {
    var selections = Array.isArray(item && item.selections) ? item.selections : [];
    if (!selections.length) return "";

    var blocks = selections.map(function (selection) {
      var productName = str(selection && selection.product_name).trim();
      var variantLine = buildVariantDisplayLine(
        selection && selection.variant_label,
        selection && selection.variant_unit,
        selection && selection.variant_group_title
      );
      var primaryLine = [variantLine, productName].filter(Boolean).join(" ").trim() || productName || "\u0422\u043e\u0432\u0430\u0440";
      var ingredientLines = (Array.isArray(selection && selection.ingredients_display) ? selection.ingredients_display : [])
        .map(formatIngredientLine)
        .filter(Boolean);
      (selection.option_items || selection.options || []).forEach(function (option) {
        if (Number(option.is_packaging) === 1) return;
        var line = formatOptionLine(option);
        if (line) ingredientLines.push(line);
      });

      return (
        '<div class="cart-combo-detail-block">' +
          '<div class="cart-combo-detail-name">1 x ' + escapeHtml(primaryLine) + "</div>" +
          (ingredientLines.length
            ? '<div class="cart-sub-details">' +
                ingredientLines.map(function (line) {
                  return '<div class="cart-sub-detail-item">&bull; ' + escapeHtml(line) + "</div>";
                }).join("") +
              "</div>"
            : "") +
        renderPackagingDetails(Object.assign({}, selection, { qty: getItemQty(item) })) + "</div>"
      );
    }).join("");

    return '<div class="cart-sub-container cart-combo-details">' + blocks + "</div>";
  }

  function renderPackagingDetails(item) {
    var grouped = new Map();
    var add = function (packaging, multiplier) {
      var qty = Number(packaging.qty != null ? packaging.qty : packaging.quantity || 1) * multiplier;
      if (!(qty > 0)) return;
      var key = JSON.stringify([packaging.target_product_id || packaging.product_id || packaging.id, packaging.variant_label || ""]);
      var existing = grouped.get(key);
      if (existing) existing.qty += qty;
      else grouped.set(key, { qty: qty, title: packaging.title || packaging.name || "" });
    };
    (item.options || item.option_items || []).forEach(function (option) {
      if (Number(option.is_packaging) === 1) add(option, getItemQty(item));
      else (option.packaging_items || []).forEach(function (packaging) {
        add(packaging, Number(option.qty != null ? option.qty : option.quantity || 1) * getItemQty(item));
      });
    });
    if (!grouped.size) return "";
    return '<details class="shop-packaging-accordion cart-packaging-accordion"><summary><i class="fas fa-chevron-right order-packaging-chevron" aria-hidden="true"></i> Упаковка</summary>' +
      '<div class="cart-sub-details">' + Array.from(grouped.values()).map(function (entry) {
        return '<div class="cart-sub-detail-item">&bull; ' + escapeHtml(entry.qty + " " + entry.title) + '</div>';
      }).join("") + '</div></details>';
  }

  function renderProductDetails(item) {
    var variants = Array.isArray(item && item.variants) ? item.variants : [];
    var variantLines = [];

    variants.forEach(function (variant) {
      var line = buildVariantDisplayLine(
        variant && (variant.label || variant.value),
        variant && (variant.unit || variant.unit_short_title || variant.unitLabel || variant.unit_title),
        variant && (variant.group_title || variant.groupTitle)
      );
      if (line) variantLines.push(line);
    });

    if (!variantLines.length) {
      var fallbackLine = buildVariantDisplayLine(
        item && (item.variant_label || item.variantLabel),
        item && (item.variant_unit || item.variantUnit),
        item && (item.variant_group_title || item.variantGroupTitle)
      );
      if (fallbackLine) variantLines.push(fallbackLine);
    }

    var detailLines = variantLines.slice(1);

    (Array.isArray(item && item.ingredients) ? item.ingredients : []).forEach(function (ingredient) {
      var line = formatIngredientLine(ingredient);
      if (line) detailLines.push(line);
    });

    (Array.isArray(item && item.options) ? item.options : []).forEach(function (option) {
      if (Number(option.is_packaging) === 1) return;
      var line = formatOptionLine(option);
      if (line) detailLines.push(line);
    });

    if (Number(item && item.auto_add_rule_version) === 1 && !isPaidAutoAddItem(item) && Number(item.auto_add_free_qty) > 0) {
      var freeQty = Math.min(getItemQty(item), Math.max(0, Number(item.auto_add_free_qty || 0)));
      var paidQty = getItemQty(item) - freeQty;
      detailLines.unshift(String(freeQty) + " бесплатно" + (paidQty > 0 ? " · " + String(paidQty) + " по каталогу" : ""));
    }
    return {
      primaryVariantLine: variantLines[0] || "",
      detailsHtml: renderDetailLines(detailLines) + renderPackagingDetails(item)
    };
  }

  function isComboItem(item) {
    return str(item && item.type).toLowerCase() === "combo"
      || Number(item && item.combo_id || 0) > 0
      || (Array.isArray(item && item.selections) && item.selections.length > 0);
  }

  function renderReadonlyOrderItem(item, opts) {
    if (!item || typeof item !== "object") return "";

    var qty = getItemQty(item);
    var pricing = opts && opts.displayPricing
      ? opts.displayPricing
      : getOrderItemDisplayPricing(item);
    var priceHtml = renderPriceGroup(pricing, opts || {});
    var canQuickLabelPrint = Number(item && item.production_zone_id || 0) > 0;
    var quickPrintHtml = canQuickLabelPrint
      ? (
          '<button type="button" class="order-item-quick-label-btn icon-btn btn-xs" ' +
          'data-action="order-print-item-label" data-item-index="' + Number(opts && opts.itemIndex != null ? opts.itemIndex : 0) + '" ' +
          'data-product-id="' + Number(item && item.product_id || 0) + '" ' +
          'title="\u041f\u0435\u0447\u0430\u0442\u044c \u044d\u0442\u0438\u043a\u0435\u0442\u043a\u0443">' +
            '<i class="fas fa-print"></i>' +
          '</button>'
        )
      : "";
    var rowClasses = ["cart-row", "cart-row--readonly-order"];
    var thumbHtml = "";
    var titleText = "";
    var detailsHtml = "";

    if (isComboItem(item)) {
      rowClasses.push("cart-row--combo");
      thumbHtml = renderComboThumbHtml(item, opts);
      titleText = str(item.name || item.combo_title || "\u041a\u043e\u043c\u0431\u043e").trim() || "\u041a\u043e\u043c\u0431\u043e";
      detailsHtml = renderComboDetails(item);
    } else {
      thumbHtml = renderProductThumbHtml(item, Object.assign({}, opts || {}, {
        showQuickLabelPrint: false
      }));
      var details = renderProductDetails(item);
      var productName = str(item.product_name || item.name || "\u0422\u043e\u0432\u0430\u0440").trim() || "\u0422\u043e\u0432\u0430\u0440";
      var titleBase = [details.primaryVariantLine, productName].filter(Boolean).join(" ").trim() || productName;
      titleText = titleBase;
      detailsHtml = details.detailsHtml;
    }

    return (
      '<div class="' + rowClasses.join(" ") + '">' +
        thumbHtml +
        '<div class="cart-mid">' +
          '<div class="cart-title">' + escapeHtml(String(qty) + " x " + titleText) + "</div>" +
          detailsHtml +
        "</div>" +
        '<div class="cart-footer">' +
          '<div class="cart-footer-left">' + quickPrintHtml +
            (isGiftRewardItem(item) || (Number(item.auto_add) === 1 && Number(item.auto_add_rule_version) === 1 && item.auto_add_pricing_mode !== 'product' && Number(item.auto_add_free_qty) > 0)
              ? '<span class="sp-card-bogo-badge cart-bogo-badge" aria-label="Подарок" title="Подарок"><i class="fas fa-gift" aria-hidden="true"></i></span>' : '') + "</div>" +
          '<div class="cart-footer-right">' + priceHtml + "</div>" +
        "</div>" +
      "</div>"
    );
  }

  function renderReadonlyOrderItems(items, opts) {
    var displayItems = mergeAutoAddDisplayItems(items);
    var normalized = opts && opts.sortAutoAdd ? sortAutoAddToEnd(displayItems) : displayItems;
    var pricingList = buildReadonlyOrderDisplayPricingList(normalized, opts || {});
    return normalized.map(function (item, index) {
      var itemOpts = Object.assign({}, opts || {}, {
        displayPricing: pricingList[index] || getOrderItemDisplayPricing(item),
        itemIndex: index
      });
      return renderReadonlyOrderItem(item, itemOpts);
    }).join("");
  }

  document.addEventListener("click", function (event) {
    var summary = event.target && event.target.closest ? event.target.closest(".cart-row--readonly-order .cart-packaging-accordion > summary") : null;
    if (!summary) return;
    event.preventDefault();
    event.stopPropagation();
    var accordion = summary.parentElement;
    accordion.open = !accordion.open;
  }, true);

  function mountCompactCartRow({ row, title, titleText, badges, center, qtyLabel, priceGroup, priceHost, qty, expanded = false, stopCompositionClick = true }) {
    row.classList.add("cart-row--compact", "shared-cart-row");
    const heading = document.createElement("div");
    heading.className = "cart-heading";
    title.before(heading);
    title.textContent = titleText;
    heading.append(title, badges);
    const mid = heading.parentElement;
    const content = [...mid.children].filter(node => node !== heading && !node.hidden && node.style.display !== "none");
    if (content.length) {
      const composition = document.createElement("details");
      composition.className = "cart-composition";
      composition.open = expanded;
      const summary = document.createElement("summary");
      const chevron = document.createElement("i");
      chevron.className = "fas fa-chevron-down cart-composition-chevron";
      chevron.setAttribute("aria-hidden", "true");
      summary.append(heading, chevron);
      composition.append(summary, ...content);
      if (stopCompositionClick) composition.addEventListener("click", event => event.stopPropagation());
      const packaging = composition.querySelector(".cart-packaging-accordion");
      if (packaging) packaging.open = true;
      mid.prepend(composition);
    }
    const qtyCenter = row.querySelector(".qty-pill__center") || center;
    qtyCenter.replaceChildren(qtyLabel);
    qtyLabel.textContent = String(qty);
    priceHost.appendChild(priceGroup);
  }

  function initCartSwipe(container, content, deleteBtn, actions, context) {
    const { resetSwipe, getCurrent, setCurrent, width: SWIPE_ACTIONS_WIDTH = 74, threshold: SWIPE_THRESHOLD = 10 } = context;
    container.classList.add("has-swipe-delete");
    container.style.setProperty("--cart-swipe-actions-width", `${SWIPE_ACTIONS_WIDTH}px`);
    deleteBtn.setAttribute("aria-label", "\u0423\u0434\u0430\u043b\u0438\u0442\u044c \u0442\u043e\u0432\u0430\u0440");
    deleteBtn.title = deleteBtn.getAttribute("aria-label");
    deleteBtn.tabIndex = -1;
    actions.replaceChildren(deleteBtn);
    container.prepend(actions);
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startOffset = 0;
    let offset = 0;
    let horizontal = null;
    let dragging = false;
    let suppressClick = false;
    const interactive = "button, input, textarea, select, a, [contenteditable]";
    const stopPointer = () => {
      const id = pointerId;
      pointerId = null;
      dragging = false;
      horizontal = null;
      container.classList.remove("is-dragging");
      content.style.transition = "";
      window.removeEventListener("blur", cancelGesture);
      if (id !== null && content.hasPointerCapture(id)) content.releasePointerCapture(id);
    };
    container._cancelCartSwipe = stopPointer;
    const cancelGesture = () => resetSwipe(container);
    const setOpen = open => {
      content.style.transform = `translateX(${open ? -SWIPE_ACTIONS_WIDTH : 0}px)`;
      container.classList.toggle("is-swiped", open);
      deleteBtn.tabIndex = open ? 0 : -1;
      if (open) setCurrent(container);
      else if (getCurrent() === container) setCurrent(null);
    };
    content.addEventListener("pointerdown", event => {
      suppressClick = false;
      if (!event.isPrimary || pointerId !== null || event.button !== 0 || container.dataset.removing === "1") return;
      if (getCurrent() && getCurrent() !== container) resetSwipe(getCurrent());
      if (event.target.closest(interactive)) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      startOffset = container.classList.contains("is-swiped") ? -SWIPE_ACTIONS_WIDTH : 0;
      offset = startOffset;
      horizontal = null;
      dragging = false;
    });
    content.addEventListener("pointermove", event => {
      if (event.pointerId !== pointerId) return;
      if (event.pointerType === "mouse" && !(event.buttons & 1)) { finishPointer(event, true); return; }
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (horizontal === null) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;
        horizontal = Math.abs(dx) > Math.abs(dy) && (startOffset < 0 || dx < 0);
      }
      if (!horizontal) return;
      if (!dragging) {
        dragging = true;
        container.classList.add("is-dragging");
        content.style.transition = "none";
        content.setPointerCapture(event.pointerId);
        window.addEventListener("blur", cancelGesture);
        setCurrent(container);
      }
      event.preventDefault();
      offset = Math.max(-SWIPE_ACTIONS_WIDTH, Math.min(0, startOffset + dx));
      content.style.transform = `translateX(${offset}px)`;
    }, { passive: false });
    const finishPointer = (event, cancelled = false) => {
      if (event.pointerId !== pointerId) return;
      const moved = dragging;
      const open = cancelled ? startOffset < 0 : offset < -SWIPE_ACTIONS_WIDTH / 2;
      stopPointer();
      if (!moved) return;
      suppressClick = !cancelled;
      setOpen(open);
    };
    content.addEventListener("pointerup", event => finishPointer(event));
    content.addEventListener("pointercancel", event => finishPointer(event, true));
    content.addEventListener("lostpointercapture", event => {
      // A touch can transfer implicit capture from a child to this row.
      if (event.target === content) finishPointer(event, true);
    });
    content.addEventListener("dragstart", event => event.preventDefault());
    content.addEventListener("click", event => {
      if (suppressClick) {
        suppressClick = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (container.classList.contains("is-swiped") && !event.target.closest(interactive)) {
        resetSwipe(container);
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  }

function checkoutScheduleIntervals(hours,date) {
    const weekday=date.getUTCDay(),rows=[];
    const minutes=value=>{const match=String(value || '').match(/^(\d{1,2}):(\d{2})/);return match?Number(match[1])*60+Number(match[2]):null;};
    for(const shift of [-1,0]) {
      const day=(weekday+shift+7)%7;
      for(const entry of (Array.isArray(hours)?hours:[]).filter(row=>Number(row.day_of_week)===day && Number(row.is_closed)!==1)) {
        const start=minutes(entry.opens_at),end=minutes(entry.closes_at);
        if(start==null || end==null)continue;
        rows.push([start+shift*1440,(end<=start?end+1440:end)+shift*1440]);
      }
    }
    return rows;
  }

function checkoutScheduleAllows(schedule,date,minute) {
    return (schedule.sets || [schedule.hours]).every(hours=>checkoutScheduleIntervals(hours,date).some(([start,end])=>minute>=start && minute<end));
  }

function checkoutScheduleNextDelay(schedule,options=[]) {
    const offset=(Number(schedule.timezone)||0)*3600000,now=Date.now()+offset;
    const date=new Date(now),midnight=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
    let next=midnight+86400000;
    for(let day=0;day<8;day++) {
      const target=new Date(midnight+day*86400000);
      for(const hours of schedule.sets || [schedule.hours])for(const [start,end] of checkoutScheduleIntervals(hours,target)) {
        for(const value of [start,end]) {const at=midnight+day*86400000+value*60000;if(at>now)next=Math.min(next,at);}
      }
    }
    // Slot expiry also changes today's selectable times without a server request.
    for(const option of options) {
      const start=String(option.starts_at || '00:00').split(':').map(Number);
      const step=Math.max(1,Number(option.step_minutes)||30),lead=Math.max(0,Number(option.lead_minutes)||0);
      const base=midnight+((start[0]*60+(start[1]||0))-lead+1)*60000;
      const boundary=base+(Math.floor((now-base)/(step*60000))+1)*step*60000;
      if(boundary>now)next=Math.min(next,boundary);
    }
    return Math.max(100,Math.min(2147483647,next-now+50));
  }

function getShopOrderTimeOptionTitle(code, title) {
    return code === "on_date" ? "\u041f\u0440\u0435\u0434\u0437\u0430\u043a\u0430\u0437" : String(title || "");
  }

function buildCheckoutSelectionSlotButton(title, isActive, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `shop-checkout-selection-sheet__slot${isActive ? " is-active" : ""}`;
    button.textContent = title || "";
    if (typeof onClick === "function") button.addEventListener("click", onClick);
    return button;
  }

function parseTimeToMinutes(timeStr) {
      if (!timeStr) return null;
      const match = timeStr.match(/(\d{1,2}):(\d{2})/);
      if (!match) return null;
      return parseInt(match[1]) * 60 + parseInt(match[2]);
    }

function getStoreDateNow(timezone) {
    const offsetHours = Number.isNaN(Number(timezone)) ? 0 : Number(timezone);
    const offsetMs = offsetHours * 60 * 60 * 1000;
    const localNow = Date.now() + offsetMs;
    return new Date(localNow);
  }

function getTodayDateString(timezone) {
    const d = timezone ? getStoreDateNow(timezone) : new Date();
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

function getDateString(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

function toShopDateKey(d) {
    return getDateString(d);
  }

function parseShopDateKey(s) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const [y, m, d] = s.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    if (Number.isNaN(date.getTime())) return null;
    return date;
  }

function extractTimeValue(raw) {
    const v = str(raw || "").trim();
    if (!v) return "";
    if (v.includes("T")) return v.split("T")[1]?.slice(0, 5) || "";
    if (v.includes(" ")) return v.split(" ")[1]?.slice(0, 5) || "";
    if (/^\d{1,2}:\d{2}/.test(v)) return v.slice(0, 5);
    return "";
  }

function formatMinutesToTime(total) {
    if (!Number.isFinite(total)) return "";
    const normalized = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
    const hours = Math.floor(normalized / 60);
    const minutes = normalized % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }

function buildTimeSlots(option, targetDate, storeTimezone, schedule = null) {
    if (!option) return [];
    let start = parseTimeToMinutes(option.starts_at);
    let end = parseTimeToMinutes(option.ends_at);
    const stepMinutes = Math.max(1, Number(option.step_minutes) || 30);
    const leadMinutes = Math.max(0, Number(option.lead_minutes) || 0);

    // Fallbacks for incomplete or midnight-bound config.
    if (start === null) start = 0;
    if (end === null) end = 24 * 60;
    if (end === 0 && start > 0) end = 24 * 60;
    if (end <= start) end += 24 * 60;
    if (start < 0) start = 0;
    if (end > 48 * 60) end = 48 * 60;
    if (end <= start) return [];

    // IMPORTANT: use store timezone, not device local timezone.
    const now = getStoreDateNow(storeTimezone || "+0");
    const todayKey = getTodayDateString(storeTimezone || "+0");
    const targetKey = targetDate ? getDateString(targetDate) : todayKey;
    const isToday = (targetKey === todayKey);

    let slot = start;
    if (isToday) {
      const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
      const minAllowed = nowMinutes + leadMinutes;
      if (slot < minAllowed) {
        const diff = minAllowed - slot;
        const stepsAhead = Math.ceil(diff / stepMinutes);
        slot += stepsAhead * stepMinutes;
      }
    }

    const slots = [];
    const limit = Math.min(end, 24 * 60 - 1);
    while (slot <= limit) {
      const localDay=new Date(`${targetKey}T00:00:00Z`);
      if((!schedule || checkoutScheduleAllows(schedule,localDay,slot))
        && (!schedule?.preorder || checkoutPreorderAllows(schedule.preorder,targetKey,slot,schedule.timezone)))slots.push(formatMinutesToTime(slot));
      slot += stepMinutes;
    }
    return slots;
  }

function checkoutPreorderAllows(preorder, date, minutes, timezone) {
    if (preorder.error) return false;
    if (!preorder.products.length) return true;
    if (date <= getTodayDateString(timezone)) return false;
    const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    const timestamp = Date.parse(`${date}T00:00:00Z`) + minutes * 60000 - Number(timezone || 0) * 3600000;
    return preorder.products.every(({ settings }) => {
      const receipt = settings.receipt;
      return timestamp >= Date.now() + settings.lead_hours * 3600000
        && (receipt.mode !== 'period' || (date >= receipt.start && date <= receipt.end))
        && (receipt.mode !== 'dates' || receipt.dates.includes(date))
        && (!receipt.weekdays.length || receipt.weekdays.includes(weekday));
    });
  }

function createShopOrderTiming({ getConfig, getMethodCode, getPickupStoreId, getQuote, getSelectedAddress, getItems, getProduct, getCombo, getProductPreorders, getDraft }) {
    function getOptions() {
      const cfg = getConfig();
      const timeOptions = (cfg.timeOptions || []).map(x => ({ code: x.code, title: x.title, icon: x.icon }));
      for(const [code,title] of [['asap','\u0411\u044b\u0441\u0442\u0440\u0435\u0435'],['at_time','\u041a\u043e \u0432\u0440\u0435\u043c\u0435\u043d\u0438'],['on_date','\u041d\u0430 \u0434\u0430\u0442\u0443']]) {
        if(!timeOptions.some(option=>option.code===code))timeOptions.push({code,title});
      }
      return timeOptions;
    }
    function getOptionsMap() {
      return Object.fromEntries((getConfig().timeOptions || []).map(option => [option.code, option]));
    }
    function getTitle(code) {
      return getShopOrderTimeOptionTitle(code, getOptions().find(option => option.code === code)?.title);
    }
    function getCheckoutTimeScheduleContext() {
      const cfg = getConfig();
      const deliveryQuote = getQuote();
      const selectedPickupStoreId = getPickupStoreId();
      const methodCode = getMethodCode();
      const storeId=methodCode==='delivery' ? (deliveryQuote?.delivery_store_id || getSelectedAddress()?.delivery_store_id || cfg.deliverySettings?.default_store_id || cfg.settingsStoreId) : (selectedPickupStoreId || cfg.settingsStoreId);
      const store=(cfg.checkoutStores || []).find(row=>Number(row.id)===Number(storeId));
      const pointHours=store?.storeHours || (Number(storeId)===Number(cfg.settingsStoreId)?cfg.storeHours:[]);
      const deliveryHours=store?.delivery_hours || cfg.storeDeliveryHours || [];
      const sets=[pointHours || []];
      if(methodCode==='delivery' && Number(store?.use_delivery_hours ?? 1)===1)sets.push(deliveryHours);
      const timezone=String(store?.timezone || cfg.storeTimezone || '+0');
      const now=getStoreDateNow(timezone);
      const schedule={storeId, hours:pointHours || [],sets,timezone};
      schedule.isOpen=checkoutScheduleAllows(schedule,now,now.getUTCHours()*60+now.getUTCMinutes());
      schedule.preorder = getCheckoutPreorders(schedule.timezone);
      return schedule;
    }

    function getCheckoutTimeTimezone() {
      return getCheckoutTimeScheduleContext().timezone || getConfig().storeTimezone || "+0";
    }

    function getCheckoutPreorders(timezone) {
      const ids = new Set();
      const combos = new Map();
      const inherited = new Map();
      const addOptions = item => {
        const product = getProduct(Number(item.product_id));
        for (const rule of getProductPreorders(product, item)) inherited.set(Number(rule.id), rule);
        for (const option of item.option_items || item.options || []) {
          if (Number(option.qty ?? option.quantity ?? 1) > 0) ids.add(Number(option.target_product_id || option.product_id));
        }
      };
      for (const item of getItems() || []) {
        if (!(Number(item.qty) > 0)) continue;
        if (item.type === 'combo') {
          const comboId = Number(item.combo_id);
          const combo = getCombo(comboId);
          if (comboId > 0) combos.set(`combo:${comboId}`, combo);
          for (const row of item.selections || []) { ids.add(Number(row.product_id)); addOptions(row); }
        }
        else ids.add(Number(item.product_id));
        addOptions(item);
      }
      const result = { products: [], error: '' };
      const today = getTodayDateString(timezone);
      const entities = new Map([...ids].filter(id => id > 0).map(id => [id, getProduct(id)]));
      for (const [id, combo] of combos) entities.set(id, combo);
      for (const [id, product] of inherited) entities.set(id, product);
      for (const [id, product] of entities) {
        if (!product || !['order','preorder'].includes(product.sale_mode)) {
          result.error = 'Не удалось получить режим продажи товаров. Обновите корзину.';
          continue;
        }
        if (product.sale_mode !== 'preorder') continue;
        let settings = product.preorder_settings_json;
        try { if (typeof settings === 'string') settings = JSON.parse(settings); }
        catch (error) { result.error = 'Не удалось прочитать условия предзаказа.'; }
        if (!settings || !Number.isSafeInteger(settings.lead_hours) || settings.lead_hours <= 0
          || !['any','period'].includes(settings.acceptance?.mode)
          || !['any','period','dates'].includes(settings.receipt?.mode)
          || !Array.isArray(settings.receipt.weekdays) || !Array.isArray(settings.receipt.dates)) {
          result.error = 'Некорректные условия предзаказа. Обновите корзину.';
          continue;
        }
        result.products.push({ product_id: id, settings });
        if (settings.acceptance.mode === 'period' && (today < settings.acceptance.start || today > settings.acceptance.end)) {
          result.error = `Сейчас предзаказ товара «${product.name}» не принимается.`;
        }
      }
      return result;
    }

    function getCheckoutAvailableTimeState() {
      const cfg = getConfig();
      const timeOptions = getOptions();
      const timeOptionByCodeInitial = getOptionsMap();
      const selectedMethod = getMethodCode();
      if(!(cfg.methods || []).some(method=>method.code===selectedMethod))return {availableOptions:[],fallbackCode:''};
      const schedule = getCheckoutTimeScheduleContext();
      if (schedule.preorder.error) return { availableOptions: [], fallbackCode: '', error: schedule.preorder.error };
      const hasPreorder = schedule.preorder.products.length > 0;
      const atTimeOption=timeOptionByCodeInitial.at_time;
      const todaySlots=atTimeOption?buildTimeSlots(atTimeOption,null,schedule.timezone,schedule):[];
      const onDateOption=timeOptionByCodeInitial.on_date;
      const futureSlots=onDateOption && getCheckoutSelectableDates(hasPreorder ? 1 : 7).some(date=>buildTimeSlots(onDateOption,date,schedule.timezone,schedule).length>0);
      const configured=new Set((cfg.timeOptions || []).map(option=>option.code));
      const availableOptions=timeOptions.filter(option=>configured.has(option.code) && (!hasPreorder || option.code==='on_date') && (option.code==='asap'?schedule.isOpen:option.code==='at_time'?todaySlots.length>0:option.code==='on_date' && futureSlots));
      const defaultFallback=schedule.isOpen?'asap':todaySlots.length?'at_time':'on_date';
      const fallbackCode = availableOptions.some(opt => opt.code === defaultFallback)
        ? defaultFallback
        : (availableOptions[0]?.code || '');
      return { availableOptions, fallbackCode };
    }

    function getCheckoutStoreTodayDate() {
      const now = getStoreDateNow(getCheckoutTimeTimezone());
      return new Date(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    }

    function getCheckoutSelectableDates(limit = 30) {
      const timeOptionByCodeInitial = getOptionsMap();
      const dates = [];
      const startDate = getCheckoutStoreTodayDate();
      const schedule = getCheckoutTimeScheduleContext();
      const preorder = schedule.preorder;
      if (preorder.error) return dates;
      if (preorder.products.length) {
        const tomorrow = new Date(startDate);
        tomorrow.setDate(tomorrow.getDate() + 1);
        let start = getDateString(tomorrow);
        let end = '9999-12-31';
        let explicitDates = null;
        for (const { settings } of preorder.products) {
          const leadDate = new Date(Date.now() + settings.lead_hours * 3600000 + Number(schedule.timezone || 0) * 3600000);
          if (!Number.isFinite(leadDate.getTime())) return dates;
          start = [start, leadDate.toISOString().slice(0,10)].sort().pop();
          const receipt = settings.receipt;
          if (receipt.mode === 'period') {
            start = [start, receipt.start].sort().pop();
            end = [end, receipt.end].sort()[0];
          }
          if (receipt.mode === 'dates') explicitDates = explicitDates === null ? receipt.dates.slice() : explicitDates.filter(date => receipt.dates.includes(date));
        }
        const option = timeOptionByCodeInitial.on_date;
        if (!option || start > end) return dates;
        const addDate = (key) => {
          const date = parseShopDateKey(key);
          if (date && key >= start && key <= end && buildTimeSlots(option,date,schedule.timezone,schedule).length) dates.push(date);
        };
        if (explicitDates !== null) {
          for (const key of [...new Set(explicitDates)].sort()) { addDate(key); if (dates.length >= limit) break; }
        } else {
          const cursor = parseShopDateKey(start);
          // Weekly store schedules and weekday intersections repeat every seven days.
          // One extra week covers the partial first day caused by lead_hours.
          const maxDays = limit * 7 + 7;
          for (let index = 0; index < maxDays && dates.length < limit; index++) {
            const key = getDateString(cursor);
            if (key > end) break;
            addDate(key);
            cursor.setDate(cursor.getDate() + 1);
          }
        }
        return dates;
      }
      for (let index = 1; index <= limit; index += 1) {
        const nextDate = new Date(startDate);
        nextDate.setDate(startDate.getDate() + index);
        dates.push(nextDate);
      }
      return dates;
    }


    function readSelection(draft = getDraft()) {
      const available = getCheckoutAvailableTimeState();
      const isKso = document.body.classList.contains("page-kso");
      const confirmed = isKso || draft.time_selection_confirmed === true;
      let code = confirmed && available.availableOptions.some(option => option.code === draft.time_option_code)
        ? draft.time_option_code : (isKso ? available.fallbackCode : "");
      const schedule = getCheckoutTimeScheduleContext();
      let date = parseShopDateKey(str(draft.scheduled_date || ""));
      if (code === "on_date" && (!date || getDateString(date) <= getTodayDateString(schedule.timezone)
        || !buildTimeSlots(getOptionsMap().on_date, date, schedule.timezone, schedule).length)) {
        if (isKso) date = getCheckoutSelectableDates(schedule.preorder.products.length ? 1 : 7).find(day =>
          buildTimeSlots(getOptionsMap().on_date, day, schedule.timezone, schedule).length) || null;
        else code = "";
      }
      if (!date) date = getCheckoutStoreTodayDate();
      const slots = code && code !== "asap"
        ? buildTimeSlots(getOptionsMap()[code], code === "on_date" ? date : null, schedule.timezone, schedule) : [];
      const savedTime = extractTimeValue(draft.scheduled_at);
      const time = slots.includes(savedTime) ? savedTime : (isKso ? slots[0] || "" : "");
      if (code && code !== "asap" && !time) code = "";
      return { code, time: code === "asap" ? "" : time, date, available };
    }
    return {
      getOptions, getOptionsMap, getTitle, readSelection,
      getSchedule: getCheckoutTimeScheduleContext,
      getTimezone: getCheckoutTimeTimezone,
      getAvailable: getCheckoutAvailableTimeState,
      getDates: getCheckoutSelectableDates,
      getToday: getCheckoutStoreTodayDate,
    };
  }

function bindCheckoutHorizontalWheelScroll(node) {
    if (!node || node.dataset.shopWheelBound === "1") return;
    node.dataset.shopWheelBound = "1";
    node.addEventListener("wheel", (event) => {
      if (!event) return;
      if (node.scrollWidth <= node.clientWidth + 1) return;
      const deltaX = Number(event.deltaX || 0);
      const deltaY = Number(event.deltaY || 0);
      const rawDelta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
      if (!Number.isFinite(rawDelta) || Math.abs(rawDelta) < 0.5) return;
      event.preventDefault();
      node.scrollLeft += rawDelta;
    }, { passive: false });
  }

function openShopOrderTimeSelection(code, { timing, selection, openSheet, onSelect, title = timing.getTitle(code) }) {
    const currentAvailableTimeCodes = timing.getSlots ? new Set(["on_date"])
      : new Set(timing.getAvailable().availableOptions.map(option => option.code));
    const timeOptionByCode = timing.getSlots ? null : timing.getOptionsMap();
    const getCheckoutTimeTimezone = timing.getTimezone;
    const getCheckoutTimeScheduleContext = timing.getSchedule;
    const getCheckoutSelectableDates = timing.getDates;
    const getCheckoutStoreTodayDate = timing.getToday;
    const openCheckoutSelectionSheet = openSheet;
    let selectedDate = selection.date;
    let selectedTime = selection.time;
    function formatCheckoutSelectionDateTitle(date) {
      if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
      return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
    }

    function formatCheckoutSelectionDateMeta(date) {
      if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
      const today = getCheckoutStoreTodayDate();
      const tomorrowDate = new Date(today);
      tomorrowDate.setDate(today.getDate() + 1);
      const dateKey = toShopDateKey(date);
      if (dateKey === toShopDateKey(tomorrowDate)) return "Завтра";
      return date.toLocaleDateString("ru-RU", { weekday: "long" });
    }

    function openAtTimeSelectionSheet() {
      if (!currentAvailableTimeCodes.has("at_time")) return;
      const config = timeOptionByCode.at_time;
      const initialSlots = buildTimeSlots(config, null, getCheckoutTimeTimezone(), getCheckoutTimeScheduleContext());
      let selectedSlot = initialSlots.includes(selectedTime)
        ? selectedTime
        : (initialSlots[0] || "");

      openCheckoutSelectionSheet({
        title,
        description: "Выберите удобный интервал получения",
        applyLabel: "Выбрать время",
        showApply: false,
        bodyClass: "shop-checkout-selection-sheet--time",
        bodyBuilder: (body, controls) => {
          const section = document.createElement("div");
          section.className = "shop-checkout-selection-sheet__section shop-checkout-selection-sheet__section--fixed";
          const sectionTitle = document.createElement("div");
          sectionTitle.className = "shop-checkout-selection-sheet__section-title";
          sectionTitle.textContent = "Сегодня";
          section.appendChild(sectionTitle);
          body.appendChild(section);
          const scroll = document.createElement("div");
          scroll.className = "shop-checkout-selection-sheet__scroll";
          const slotsGrid = document.createElement("div");
          slotsGrid.className = "shop-checkout-selection-sheet__grid shop-checkout-selection-sheet__grid--single";
          scroll.appendChild(slotsGrid);
          body.appendChild(scroll);

          const renderSlots = () => {
            const slots = buildTimeSlots(config, null, getCheckoutTimeTimezone(), getCheckoutTimeScheduleContext());
            slotsGrid.innerHTML = "";
            if (!slots.length) {
              const empty = document.createElement("div");
              empty.className = "shop-checkout-selection-sheet__empty";
              empty.textContent = "Сейчас доступных интервалов нет";
              slotsGrid.appendChild(empty);
              selectedSlot = "";
              return;
            }
            if (!slots.includes(selectedSlot)) {
              selectedSlot = slots.includes(selectedTime) ? selectedTime : (slots[0] || "");
            }
            slots.forEach((slot) => {
              slotsGrid.appendChild(buildCheckoutSelectionSlotButton(slot, slot === selectedSlot, () => {
                selectedSlot = slot;
                selectedTime = selectedSlot || "";
                if (onSelect({ code: "at_time", time: selectedTime, date: selectedDate }) !== false) controls.close();
              }));
            });
          };

          renderSlots();
        },
      });
    }

    function openOnDateSelectionSheet() {
      if (!currentAvailableTimeCodes.has("on_date")) return;
      const config = timeOptionByCode?.on_date;
      let selectableDates = getCheckoutSelectableDates();
      const slotsFor = timing.getSlots || (date => buildTimeSlots(config,date,getCheckoutTimeTimezone(),getCheckoutTimeScheduleContext()));
      const selectedDateKey = toShopDateKey(selectedDate);
      if (selectedDateKey > toShopDateKey(getCheckoutStoreTodayDate()) && !selectableDates.some((date) => toShopDateKey(date) === selectedDateKey)
        && slotsFor(selectedDate).length) {
        selectableDates.unshift(new Date(selectedDate));
      }
      let sheetDate = selectableDates.find((date) => toShopDateKey(date) === selectedDateKey) || selectableDates[0] || new Date(selectedDate);
      let selectedSlot = "";

      openCheckoutSelectionSheet({
        title,
        description: "Сначала выберите дату, затем время получения",
        applyLabel: "Выбрать дату и время",
        showApply: false,
        bodyClass: "shop-checkout-selection-sheet--date",
        bodyBuilder: (body, controls) => {
          const dateSection = document.createElement("div");
          dateSection.className = "shop-checkout-selection-sheet__section shop-checkout-selection-sheet__section--fixed";
          const dateTitle = document.createElement("div");
          dateTitle.className = "shop-checkout-selection-sheet__section-title";
          dateTitle.textContent = "Дата";
          const dateChips = document.createElement("div");
          dateChips.className = "shop-checkout-selection-sheet__chips";
          bindCheckoutHorizontalWheelScroll(dateChips);
          dateSection.appendChild(dateTitle);
          dateSection.appendChild(dateChips);
          body.appendChild(dateSection);

          const timeSection = document.createElement("div");
          timeSection.className = "shop-checkout-selection-sheet__section shop-checkout-selection-sheet__section--fixed";
          const timeTitle = document.createElement("div");
          timeTitle.className = "shop-checkout-selection-sheet__section-title";
          timeTitle.textContent = "Время";
          timeSection.appendChild(timeTitle);
          body.appendChild(timeSection);
          const scroll = document.createElement("div");
          scroll.className = "shop-checkout-selection-sheet__scroll";
          const slotsGrid = document.createElement("div");
          slotsGrid.className = "shop-checkout-selection-sheet__grid shop-checkout-selection-sheet__grid--single";
          scroll.appendChild(slotsGrid);
          body.appendChild(scroll);

          const renderDates = () => {
            dateChips.innerHTML = "";
            const calendarBtn = document.createElement("button");
            calendarBtn.type = "button";
            calendarBtn.className = "shop-checkout-selection-sheet__chip shop-checkout-selection-sheet__chip--calendar";
            calendarBtn.style.display = "none";
            calendarBtn.innerHTML = '<span class="shop-checkout-selection-sheet__chip-icon"><i class="fas fa-calendar-alt"></i></span><span class="shop-checkout-selection-sheet__chip-title">Календарь</span>';
            dateChips.appendChild(calendarBtn);
            selectableDates.forEach((date) => {
              const dateKey = toShopDateKey(date);
              const button = document.createElement("button");
              button.type = "button";
              button.className = `shop-checkout-selection-sheet__chip shop-checkout-selection-sheet__chip--date${dateKey === toShopDateKey(sheetDate) ? " is-active" : ""}`;
              const titleEl = document.createElement("span");
              titleEl.className = "shop-checkout-selection-sheet__chip-title";
              titleEl.textContent = formatCheckoutSelectionDateTitle(date);
              const metaEl = document.createElement("span");
              metaEl.className = "shop-checkout-selection-sheet__chip-meta";
              metaEl.textContent = formatCheckoutSelectionDateMeta(date);
              button.appendChild(titleEl);
              button.appendChild(metaEl);
              timing.decorateChoice?.(button,dateKey);
              button.addEventListener("click", () => {
                sheetDate = new Date(date);
                renderDates();
                renderSlots();
              });
              dateChips.appendChild(button);
            });
          };

          const renderSlots = () => {
            const slots = slotsFor(sheetDate);
            slotsGrid.innerHTML = "";
            if (!slots.length) {
              const empty = document.createElement("div");
              empty.className = "shop-checkout-selection-sheet__empty";
              empty.textContent = "Для этой даты интервалов пока нет";
              slotsGrid.appendChild(empty);
              selectedSlot = "";
              return;
            }
            const isCurrentDate = toShopDateKey(sheetDate) === toShopDateKey(selectedDate);
            const preferredSlot = isCurrentDate ? selectedTime : "";
            if (!slots.includes(selectedSlot)) {
              selectedSlot = slots.includes(preferredSlot) ? preferredSlot : (slots[0] || "");
            }
            slots.forEach((slot) => {
              const button = buildCheckoutSelectionSlotButton(slot, slot === selectedSlot, () => {
                selectedSlot = slot;
                selectedDate = new Date(sheetDate);
                selectedTime = selectedSlot || "";
                if (onSelect({ code: "on_date", time: selectedTime, date: selectedDate }) !== false) controls.close();
              });
              timing.decorateChoice?.(button,toShopDateKey(sheetDate),slot);
              slotsGrid.appendChild(button);
            });
          };

          renderDates();
          renderSlots();
          timing.onScheduleRefresh?.(()=>{
            selectableDates=getCheckoutSelectableDates();
            if (!selectableDates.some(date=>toShopDateKey(date)===toShopDateKey(sheetDate)) && selectableDates.length) {
              sheetDate=selectableDates[0];
            }
            renderDates();
            renderSlots();
          });
        },
      });
    }

    if (code === "at_time") openAtTimeSelectionSheet();
    else if (code === "on_date") openOnDateSelectionSheet();
  }

  function mountDeliveryRules(root, {scope, value, titles={}, baseField, onChange, onZoneMode, parentSetting, zoneTiers}) {
    const rules = structuredClone(value || {});
    const zone = scope === 'zone', plan = scope === 'plan';
    const modes = {inherit:plan?'По условиям доставки и зон':zone?'По условиям зоны':'По общим условиям',
      parent:'Как в настройке доставки',fixed:'Фиксированная стоимость',tiers:'По сумме заказа',free:'Всегда бесплатно'};
    const labels = {base:zone?'Общие условия зоны':'Общие условия',asap:'Стандарт',at_time:'Ко времени',on_date:'На дату',subscription:'Подписка'};
    const keys = plan ? ['subscription'] : Object.keys(labels);
    const el = (tag,parent,text,cls)=>{
      const node=document.createElement(tag);
      if (text!=null) node.textContent=text;
      if (cls) node.className=cls;
      parent.append(node);
      return node;
    };
    const select = (parent,options,current,change)=>{
      const input=el('select',parent,null,'control');
      for (const [key,label] of Object.entries(options)) input.add(new Option(label,key));
      input.value=current;
      input.onchange=()=>change(input.value);
      return input;
    };
    const amount = (parent,label,value,update,placeholder='')=>{
      const field=el('label',parent,label,'field-label');
      const input=el('input',field,null,'control');
      Object.assign(input,{type:'number',min:'0',step:'0.01',max:'99999999',value:value??'',placeholder});
      input.oninput=()=>update(input.value===''?null:input.valueAsNumber);
    };
    root.replaceChildren();
    root.classList.add('delivery-rules');
    el('strong',root,plan?'Стоимость одной доставки':'Условия доставки');
    const cards=document.createElement('div');
    cards.className='delivery-rules';
    function syncBase() {
      cards.classList.toggle('hidden',!!rules.inherit);
      if (baseField) baseField.classList.toggle('hidden',!!rules.inherit || ['fixed','free'].includes(rules.base?.mode));
    }
    if (zone) {
      rules.inherit = rules.inherit !== false;
      const parentPrice=window.DeliveryPricing.basePrice(parentSetting);
      const localPrice=rules.inherit ? rules.base_price : window.DeliveryPricing.basePrice(parentSetting,{delivery_rules:rules,price_tiers:zoneTiers});
      const preview=document.createElement('div');
      preview.className='delivery-rules muted';
      const refreshPreview=()=>{
        if (!rules.inherit || !parentSetting) return;
        const zoneData={delivery_rules:rules};
        preview.replaceChildren();
        el('strong',preview,parentSetting.name || 'Общие условия');
        for (const key of keys.slice(1)) {
          const tariff=window.DeliveryPricing.resolveTariff(parentSetting,zoneData,key,0);
          if (!tariff) continue;
          const prices=tariff.price_tiers.map(row=>(row.min_order_amount ? 'от '+row.min_order_amount+' ₽ — ' : '')+
            (row.delivery_cost ? row.delivery_cost+' ₽' : 'бесплатно'));
          el('small',preview,(titles[key] || labels[key])+' · '+prices.join(' · '));
        }
        el('small',preview,'Для подписки приоритет имеет тариф в настройках подписки.');
      };
      amount(root,'Базовая стоимость доставки, ₽',Object.hasOwn(rules,'base_price')?rules.base_price:localPrice,v=>{
        rules.base_price=v;
        onChange(rules);
        refreshPreview();
      },parentPrice==null?'По общим условиям':'По общим условиям · '+parentPrice+' ₽');
      el('small',root,'Пустое поле — общая цена. 0 ₽ — бесплатно.','muted');
      const modeSelect = select(root,{parent:'Общие условия',local:'Индивидуальные условия'},rules.inherit?'parent':'local',mode=>{
        if (!onZoneMode(mode==='parent',rules)) modeSelect.value=rules.inherit?'parent':'local';
      });
      modeSelect.setAttribute('aria-label','Условия доставки зоны');
      if (rules.inherit) {
        root.append(preview);
        refreshPreview();
      }
    }
    root.append(cards);
    for (const key of keys) {
      const base=key==='base';
      const card=el('details',cards);
      card.open=plan || base;
      const summary=el('summary',card,titles[key] || labels[key]);
      const note=el('small',summary,null,'muted');
      const fields=el('div',card,null,'delivery-rules');
      if (base && baseField) card.append(baseField);
      const options={...modes};
      if (key==='asap') options.base_price='По базовой стоимости доставки';
      if (!zone || base) delete options.parent;
      if (base) {
        options.inherit='По сумме заказа';
        delete options.tiers;
      }
      let rule=rules[key] || {mode:'inherit'};
      const describe=()=>{
        note.textContent=rule.mode==='fixed' ? (rule.cost==null?'Введите стоимость':rule.cost+' ₽')
          : rule.mode==='tiers' ? rule.tiers.map(t=>'от '+(t.min_order_amount??'…')+' ₽ — '+(t.delivery_cost===0?'бесплатно':(t.delivery_cost??'…')+' ₽')).join(' · ')
          : options[rule.mode];
        if (rule.minimum!=null) note.textContent+=' · Заказ от '+rule.minimum+' ₽';
      };
      const changed=()=>{
        rules[key]=rule;
        describe();
        onChange(rules);
      };
      const render=()=>{
        fields.replaceChildren();
        describe();
        const picker=select(fields,options,rule.mode,mode=>{
          rule={mode,minimum:mode==='parent'?null:rule.minimum};
          if (mode==='tiers') rule.tiers=[{min_order_amount:0,delivery_cost:null}];
          changed();
          syncBase();
          render();
        });
        picker.setAttribute('aria-label',labels[key]);
        if (rule.mode==='base_price') el('small',fields,'Стоимость поездки в зону без скидок за сумму заказа.','muted');
        if (!plan && key==='subscription') el('small',fields,'Применяется, если в настройках подписки выбрано «По условиям доставки и зон».','muted');
        if (rule.mode==='parent') return;
        if (plan && rule.mode==='inherit') {
          el('small',fields,'Тариф и минимальная сумма определяются для каждого дня по адресу.','muted');
          return;
        }
        if (rule.mode==='fixed') amount(fields,'Стоимость, ₽',rule.cost,v=>{rule.cost=v;changed();});
        if (rule.mode==='tiers') {
          rule.tiers.forEach((tier,index)=>{
            const row=el('div',fields,null,'delivery-rule-row');
            amount(row,'От суммы, ₽',tier.min_order_amount,v=>{tier.min_order_amount=v;changed();});
            if (!index) row.querySelector('input').readOnly=true;
            amount(row,'Доставка, ₽',tier.delivery_cost,v=>{tier.delivery_cost=v;changed();});
            if (index) {
              const remove=el('button',row,'×','btn btn-ghost');
              remove.type='button';
              remove.setAttribute('aria-label','Удалить порог');
              remove.onclick=()=>{rule.tiers.splice(index,1);changed();render();};
            }
          });
          if (rule.tiers.length<20) {
            const add=el('button',fields,'+ Добавить порог','btn btn-secondary btn-sm');
            add.type='button';
            add.onclick=()=>{rule.tiers.push({min_order_amount:null,delivery_cost:null});changed();render();};
          }
        }
        amount(fields,'Минимальная сумма заказа, ₽',rule.minimum,v=>{rule.minimum=v;changed();},
          base?'По первому порогу':plan?'По условиям адреса':zone?'По условиям зоны':'По общим условиям');
        if (plan) el('small',fields,'Для всех подписок филиала во всех зонах. Расчёт отдельно за каждый день.','muted');
      };
      render();
    }
    syncBase();
    return rules;
  }

  window.SharedOrderItems = Object.assign({}, window.SharedOrderItems, {
    mountDeliveryRules,
    orderTiming: { checkoutScheduleIntervals, checkoutScheduleAllows, checkoutScheduleNextDelay, getStoreDateNow, getTodayDateString, getDateString, toShopDateKey, parseShopDateKey, extractTimeValue, parseTimeToMinutes, formatMinutesToTime, buildTimeSlots, checkoutPreorderAllows, getShopOrderTimeOptionTitle, buildCheckoutSelectionSlotButton, bindCheckoutHorizontalWheelScroll, createShopOrderTiming, openShopOrderTimeSelection },
    mountCompactCartRow,
    initCartSwipe,
    mergeAutoAddDisplayItems: mergeAutoAddDisplayItems,
    isPaidAutoAddItem: isPaidAutoAddItem,
    getOrderItemDisplayPricing: getOrderItemDisplayPricing,
    buildReadonlyOrderDisplayPricingList: buildReadonlyOrderDisplayPricingList,
    getOrderProductPhoto: getOrderProductPhoto,
    renderReadonlyOrderItem: renderReadonlyOrderItem,
    renderReadonlyOrderItems: renderReadonlyOrderItems
  });
})();

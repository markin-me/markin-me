(function () {
  var adminAssetLoadPromises = new Map();

  function findLoadedAdminAsset(src) {
    var expected;
    try {
      expected = new URL(src, window.location.href);
    } catch (err) {
      return null;
    }
    return Array.from(document.scripts).find(function (script) {
      try {
        var current = new URL(script.src, window.location.href);
        return current.origin === expected.origin && current.pathname === expected.pathname;
      } catch (err) {
        return false;
      }
    }) || null;
  }

  function ensureAdminAsset(name) {
    var urls = window.__ADMIN_ASSET_URLS__ && typeof window.__ADMIN_ASSET_URLS__ === "object"
      ? window.__ADMIN_ASSET_URLS__
      : {};
    var src = String(urls[name] || "").trim();
    if (!src) return Promise.reject(new Error("UNKNOWN_ADMIN_ASSET_" + String(name || "")));
    var existingPromise = adminAssetLoadPromises.get(name);
    if (existingPromise) return existingPromise;
    var loadedScript = findLoadedAdminAsset(src);
    if (loadedScript) return Promise.resolve(loadedScript);

    var dependencies = name === 'newOrder'
      ? ['sharedProductRuntime', 'sharedProductPricing', 'sharedProductCard', 'sharedProductDetails'] : [];
    var promise = dependencies.reduce(function (pending, dependency) {
      return pending.then(function () { return ensureAdminAsset(dependency); });
    }, Promise.resolve()).then(function () { return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = function () { resolve(script); };
      script.onerror = function () {
        script.remove();
        reject(new Error("FAILED_TO_LOAD_ADMIN_ASSET_" + String(name || "")));
      };
      document.head.appendChild(script);
    }); }).catch(function (error) {
      adminAssetLoadPromises.delete(name);
      throw error;
    });
    adminAssetLoadPromises.set(name, promise);
    return promise;
  }

  function toArray(value) {
    return Array.isArray(value) ? value.filter(Boolean) : [];
  }

  function queryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== "function") return [];
    return Array.from(root.querySelectorAll(selector));
  }

  function shouldPreserveChatClientPanel() {
    if (typeof document === "undefined" || !document.body) return false;
    return document.body.classList.contains("page-chat")
      && !document.body.classList.contains("chat-right-order-mode");
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function roundMoney(value) {
    var numeric = Number(value || 0);
    if (!Number.isFinite(numeric)) return 0;
    return Math.round((numeric + Number.EPSILON) * 100) / 100;
  }

  function clonePlainObject(value) {
    if (!value || typeof value !== "object") return {};
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (err) {
      return Object.assign({}, value);
    }
  }

  function getItemQty(item) {
    return Math.max(0, Number(item && (item.qty != null ? item.qty : item.quantity) || 0) || 0);
  }

  function getItemOldLineTotal(item) {
    var qty = getItemQty(item);
    var lineTotal = roundMoney(
      Number(item && (item.line_total != null ? item.line_total : item.total != null ? item.total : item.total_price) || 0)
    );
    var oldLineTotal = roundMoney(
      Number(item && (item.old_line_total != null
        ? item.old_line_total
        : item.discount && item.discount.original_line_total != null
          ? item.discount.original_line_total
          : 0) || 0)
    );
    var oldPrice = Number(item && item.old_price || 0);
    var oldPriceLineTotal = oldPrice > 0 && qty > 0 ? roundMoney(oldPrice * qty) : 0;
    return Math.max(lineTotal, oldLineTotal, oldPriceLineTotal);
  }

  function buildRefundDisplaySnapshot(refundItem) {
    var snapshot = refundItem && refundItem.item_snapshot && typeof refundItem.item_snapshot === "object"
      ? clonePlainObject(refundItem.item_snapshot)
      : {};
    var refundedQty = Math.max(0, Number(refundItem && refundItem.refunded_qty || 0) || 0);
    var originalQty = getItemQty(snapshot);
    var lineAmount = roundMoney(refundItem && refundItem.line_amount || 0);
    var oldLineTotal = getItemOldLineTotal(snapshot);
    var refundedOldLineTotal = originalQty > 0
      ? roundMoney((oldLineTotal * refundedQty) / originalQty)
      : 0;

    snapshot.qty = refundedQty;
    snapshot.quantity = refundedQty;
    snapshot.line_total = lineAmount;
    snapshot.total = lineAmount;
    snapshot.total_price = lineAmount;
    snapshot.sum = lineAmount;
    snapshot.price = refundedQty > 0 ? roundMoney(lineAmount / refundedQty) : 0;

    if (refundedOldLineTotal > lineAmount) {
      snapshot.old_line_total = refundedOldLineTotal;
      snapshot.old_price = refundedQty > 0 ? roundMoney(refundedOldLineTotal / refundedQty) : 0;
      if (snapshot.discount && typeof snapshot.discount === "object") {
        snapshot.discount = Object.assign({}, snapshot.discount, {
          original_line_total: refundedOldLineTotal
        });
      } else {
        snapshot.discount = { original_line_total: refundedOldLineTotal };
      }
    } else {
      snapshot.old_line_total = 0;
      if (Object.prototype.hasOwnProperty.call(snapshot, "old_price")) delete snapshot.old_price;
      if (snapshot.discount && typeof snapshot.discount === "object") {
        snapshot.discount = Object.assign({}, snapshot.discount);
        delete snapshot.discount.original_line_total;
        if (!Object.keys(snapshot.discount).length) delete snapshot.discount;
      }
    }

    return snapshot;
  }

  function normalizeIconClass(iconValue) {
    var base = String(iconValue || "").trim();
    if (!base) return "";
    if (base.indexOf(" ") !== -1) return base;
    if (base.indexOf("fa-") === 0) return "fas " + base;
    return "fas fa-" + base;
  }

  function isIconUrl(iconValue) {
    var val = String(iconValue || "").trim();
    if (!val) return false;
    return /^https?:\/\//i.test(val) || val.indexOf("/") === 0 || val.indexOf("./") === 0 || val.indexOf("../") === 0;
  }

  function fallbackTimeOptionIcon(codeValue) {
    var code = String(codeValue || "").trim().toLowerCase();
    if (code === "asap" || code === "urgent") return "fas fa-bolt";
    if (code === "at_time") return "fas fa-clock";
    if (code === "on_date") return "fas fa-calendar-day";
    return "";
  }

  function resolveTimeOptionIcon(order) {
    if (!order) return "";
    var storedIcon = String(order.time_option_icon || "").trim();
    if (storedIcon) return storedIcon;
    return fallbackTimeOptionIcon(order.time_option_code);
  }

  function renderOrderTimeIcon(order) {
    var iconValue = resolveTimeOptionIcon(order);
    if (!iconValue) return "";
    var title = String(order && order.time_option_title || "").trim();
    var titleAttr = title ? ' title="' + escapeHtml(title) + '"' : "";
    if (isIconUrl(iconValue)) {
      return '<span class="order-time-icon"' + titleAttr + '><img src="' + escapeHtml(iconValue) + '" alt="" loading="lazy"></span>';
    }
    var iconClass = normalizeIconClass(iconValue);
    if (!iconClass) return "";
    return '<span class="order-time-icon"' + titleAttr + '><i class="' + escapeHtml(iconClass) + '"></i></span>';
  }

  function normalizeApartmentToken(token) {
    var src = String(token || "").trim();
    if (!src) return "";
    var match = src.match(/\b(?:кв(?:артира)?\.?)\s*([\p{L}\d\-\/]+)/iu);
    if (!match || !match[1]) return "";
    return "кв " + match[1];
  }

  function stripApartmentToken(token) {
    var src = String(token || "").trim();
    if (!src) return "";
    return src
      .replace(/\b[\p{L}\d\-\/]+\s*\u043a\u0432(?:\u0430\u0440\u0442\u0438\u0440\u0430)?\.?\b/iu, "")
      .replace(/\b\u043a\u0432(?:\u0430\u0440\u0442\u0438\u0440\u0430)?\.?\s*[\p{L}\d\-\/]+\b/iu, "")
      .replace(/\s{2,}/g, " ")
      .replace(/[\s,;]+$/u, "")
      .trim();
  }

  function resolveStandaloneHouseToken(token) {
    var src = String(token || "").trim();
    if (!src) return "";
    var match = src.match(/^(?:\u0434(?:\u043e\u043c)?\.?)\s*([\p{L}\d\-\/]+)$/iu);
    if (match && match[1]) return match[1];
    if (/^\d+[\p{L}\-\/]*$/iu.test(src)) return src;
    return "";
  }

  function normalizeHouseToken(token) {
    var src = String(token || "").trim();
    if (!src) return "";
    var match = src.match(/(?:д(?:ом)?\.?)\s*([\p{L}\d\-\/]+)/iu);
    if (match && match[1]) return match[1];
    if (/^\d+[\p{L}\-\/]*$/iu.test(src)) return src;
    return "";
  }

  function isMetaAddressToken(token) {
    var src = String(token || "").trim().toLowerCase();
    if (!src) return true;
    return /(?:под[ъь]езд|эт(?:аж)?|кв(?:артира)?|офис|коммент|домофон|код)/iu.test(src);
  }

  function looksLikeStreetToken(token) {
    var src = String(token || "").trim();
    if (!src) return false;
    if (isMetaAddressToken(src)) return false;
    var streetRe = /(?:ул\.?|улиц|просп|пр-т|переул|пер\.?|бульвар|бул\.?|наб\.?|шоссе|мкр\.?|микрорайон|пл\.?|площадь|аллея|тракт|дорога|проезд)/iu;
    if (streetRe.test(src)) return true;
    return /\d/.test(src);
  }

  function shortAddressForList(rawAddress) {
    var raw = String(rawAddress || "").trim();
    if (!raw) return "?";
    var tokens = raw.split(",").map(function (value) {
      return String(value || "").trim();
    }).filter(Boolean);
    if (!tokens.length) return raw;
    var cleanedTokens = tokens.map(function (token) {
      return stripApartmentToken(token);
    }).map(function (token) {
      return String(token || "").trim();
    }).filter(Boolean);
    if (!cleanedTokens.length) return raw;
    if (cleanedTokens.length === 1) return cleanedTokens[0];

    var first = cleanedTokens[0];
    var second = cleanedTokens[1];
    if (first && resolveStandaloneHouseToken(second)) return first + ", " + second;
    if (!looksLikeStreetToken(first) && looksLikeStreetToken(second)) return second;

    var streetLike = cleanedTokens.find(function (token) {
      return looksLikeStreetToken(token) && !resolveStandaloneHouseToken(token);
    });
    if (streetLike) return streetLike;
    return first;

    if (!streetPart) {
      var beforeHouse = (houseIdx >= 0 ? streetTokens.slice(0, houseIdx) : streetTokens).filter(function (token) {
        return !isMetaAddressToken(token) && !resolveStandaloneHouseToken(token);
      });
      if (beforeHouse.length) streetPart = beforeHouse[beforeHouse.length - 1] || "";
    }

    if (!streetPart) {
      var fallbackStreetIdx = streetTokens.findIndex(function (token) {
        return !isMetaAddressToken(token) && looksLikeStreetToken(token);
      });
      if (fallbackStreetIdx >= 0) streetPart = streetTokens[fallbackStreetIdx] || "";
    }

    if (streetPart && !/\d/.test(streetPart)) {
      var houseToken = houseIdx >= 0 ? streetTokens[houseIdx] || "" : "";
      var house = resolveStandaloneHouseToken(houseToken);
      if (house) streetPart = (streetPart + " " + house).trim();
    }

    if (!streetPart) streetPart = stripApartmentToken(raw) || raw;
    if (aptPart && !/\b(?:кв(?:артира)?\.?)\s*[\p{L}\d\-\/]+\b/iu.test(streetPart)) {
      return streetPart + ", " + aptPart;
    }
    return streetPart;
  }

  function getDeliveryZoneName(order) {
    return String(order && order.delivery_zone_name || "").trim();
  }

  function buildDeliveryZoneLabel(order) {
    var zoneName = getDeliveryZoneName(order);
    return zoneName ? "Зона доставки: " + zoneName : "";
  }

  function shouldShowDeliveryZone(order, resolver) {
    if (!order || String(order.method_code || "").trim() !== "delivery") return false;
    if (!getDeliveryZoneName(order)) return false;
    if (typeof resolver !== "function") return false;
    return resolver(order) === true;
  }

  function buildOrderStageCycleButtonHtml(options) {
    var config = options && typeof options === "object" ? options : {};
    var orderId = Number(config.orderId || 0);
    var canCycle = !!config.canCycle;
    var currentTitle = String(config.currentTitle || "").trim() || "Этап";
    var nextTitle = String(config.nextTitle || "").trim() || currentTitle;
    var titleText = String(config.titleText || (canCycle ? (currentTitle + " -> " + nextTitle) : "Финальный статус")).trim() || currentTitle;
    var nextNote = String(config.nextNote || "Сменить").trim() || "Сменить";
    var currentIconHtml = String(config.currentIconHtml || "").trim();
    var nextIconHtml = String(config.nextIconHtml || "").trim();
    var nextStatusId = Number(config.nextStatusId || 0);
    var disabledAttr = canCycle ? "" : " disabled";
    var nextStatusAttr = canCycle && nextStatusId > 0 ? ' data-next-status-id="' + escapeHtml(nextStatusId) + '"' : "";
    if(config.compact) {
      var sync=config.syncState;
      var currentCode=String(config.currentCode || '').toLowerCase();
      var terminal=currentCode==='delivered'?'delivered':(['canceled','cancelled'].includes(currentCode)?'canceled':'');
      var label=sync?sync.label+(canCycle?' · Следующий этап: '+nextTitle:''):(canCycle?'Перейти на следующий этап: '+nextTitle:'Финальный этап: '+currentTitle);
      var icon=sync && sync.mode!=='saved'?(sync.mode==='pending'?'fa-clock':sync.mode==='syncing'?'fa-spinner fa-spin':'fa-circle-exclamation'):(terminal==='canceled'?'fa-xmark':terminal==='delivered'?'fa-check':sync?'fa-check':'fa-arrow-right');
      return '<button class="order-stage-btn order-stage-btn--arrow'+(canCycle?'':' is-static')+(sync?' is-status-'+escapeHtml(sync.mode):'')+(terminal && (!sync || sync.mode==='saved')?' is-final-'+terminal:'')+'" type="button" data-action="order-row-status-next" data-order-id="'+escapeHtml(orderId)+'"'+nextStatusAttr+
        ' data-stage-tooltip="'+escapeHtml(label)+'" aria-label="'+escapeHtml(label)+'"'+disabledAttr+'><i class="fas '+icon+'" aria-hidden="true"></i></button>';
    }
    return '' +
      '<button class="order-stage-btn' + (canCycle ? '' : ' is-static') + '"' +
        ' type="button"' +
        ' data-action="order-row-status-next"' +
        ' data-order-id="' + escapeHtml(orderId) + '"' +
        nextStatusAttr +
        ' title="' + escapeHtml(titleText) + '"' +
        ' aria-label="' + escapeHtml(titleText) + '"' +
        disabledAttr +
      '>' +
        '<span class="order-stage-btn-icon-shell" aria-hidden="true">' +
          '<span class="order-stage-btn-icon-wrap order-stage-btn-icon-current">' +
            currentIconHtml +
          '</span>' +
          (canCycle ? (
            '<span class="order-stage-btn-icon-wrap order-stage-btn-icon-next">' +
              nextIconHtml +
            '</span>'
          ) : '') +
        '</span>' +
        '<span class="order-stage-btn-content">' +
          '<span class="order-stage-btn-panel order-stage-btn-panel-current">' +
            '<span class="order-stage-btn-current">' + escapeHtml(currentTitle) + '</span>' +
          '</span>' +
          (canCycle ? (
            '<span class="order-stage-btn-panel order-stage-btn-panel-next" aria-hidden="true">' +
              '<span class="order-stage-btn-next">' + escapeHtml(nextTitle) + '</span>' +
              '<span class="order-stage-btn-meta">' + escapeHtml(nextNote) + '</span>' +
            '</span>'
          ) : '') +
        '</span>' +
      '</button>';
  }

  function buildOrderPaymentButtonHtml(options) {
    var config = options && typeof options === "object" ? options : {};
    var paymentTypeClass = String(config.paymentTypeClass || "").trim();
    var paymentStateClass = String(config.paymentStateClass || "").trim();
    var paymentTitle = String(config.paymentTitle || "").trim();
    var paymentTitleAttr = paymentTitle ? ' title="' + escapeHtml(paymentTitle) + '"' : "";
    var paymentIconHtml = String(config.paymentIconHtml || "").trim();
    var totalText = String(config.totalText || "0 ₽").trim() || "0 ₽";
    var statusText = String(config.statusText || "").trim();
    return '' +
      '<button class="' + escapeHtml(["order-payment-btn", paymentTypeClass, paymentStateClass].filter(Boolean).join(" ")) + '"' +
        ' type="button"' + paymentTitleAttr +
      '>' +
        '<span class="order-payment-btn-icon">' + paymentIconHtml + '</span>' +
        '<span class="order-payment-btn-content">' +
          '<span class="order-payment-btn-total">' + escapeHtml(totalText) + '</span>' +
          '<span class="order-payment-btn-status">' + escapeHtml(statusText) + '</span>' +
        '</span>' +
      '</button>';
  }

  function buildOrderClientPhoneHtml(options) {
    var config = options && typeof options === "object" ? options : {};
    var phoneText = String(config.phoneText || "?").trim() || "?";
    var phoneNumber = window.AdminPhoneLinks.number(phoneText);
    if (phoneNumber) {
      return '' +
        '<a class="order-client-phone muted order-client-phone-link admin-phone-link" href="tel:' + phoneNumber + '">' +
          '<i class="fas fa-phone"></i>' +
          '<span class="order-client-phone-text">' + escapeHtml(phoneText) + '</span>' +
        '</a>';
    }
    return '' +
      '<div class="order-client-phone muted">' +
        '<i class="fas fa-phone"></i>' +
        '<span class="order-client-phone-text">' + escapeHtml(phoneText) + '</span>' +
      '</div>';
  }

  function renderOrderLogistics(order) {
    var code=String(order.time_option_code || '').trim();
    var scheduled=String(order.scheduled_at || '');
    var date=scheduled.match(/^(\d{4})-(\d{2})-(\d{2})/);
    var time=scheduled.match(/[T ](\d{2}:\d{2})/);
    var timing=code==='at_time'?(time?'К '+time[1]:'Ко времени')
      :code==='on_date'?(date?'На '+date[3]+'.'+date[2]+(time?' к '+time[1]:''):'На дату')
      :code==='asap' || code==='urgent'?'Быстрее':String(order.time_option_title || 'Быстрее');
    var timingIcon=code==='on_date'?'fa-calendar-day':code==='at_time'?'fa-clock':'fa-bolt';
    var slot=date && time && order.subscription_slot_end;
    if(slot) timing=date[3]+'.'+date[2]+' '+time[1]+'–'+slot;
    if ((order.status_code || order.statusCode) === 'preorder') timing = 'Предзаказ · ' + timing;
    var methods={delivery:['fa-truck','Доставка'],pickup:['fa-store','Самовывоз'],takeaway:['fa-bag-shopping','С собой'],dine_in:['fa-utensils','В зале']};
    var method=methods[order.method_code] || ['fa-location-dot',String(order.method_title || 'Не указан')];
    function line(icon,text,interval) {
      return '<div class="order-logistics-line'+(interval?' order-subscription-interval':'')+'" aria-label="'+escapeHtml(text)+'">'+
        '<i class="fas '+icon+'" aria-hidden="true"></i><span class="order-logistics-text">'+escapeHtml(text)+'</span></div>';
    }
    return '<div class="order-logistics">'+line(timingIcon,timing,slot)+line(method[0],method[1])+'</div>';
  }

  var rowStageTooltip=null;
  var rowPopoverPress=null;
  function isRowPopoverOpen(node) {return !!node && node.classList.contains('is-open');}
  function closeRowPopover(node) {
    if(!node)return;
    node.classList.remove('is-open');
    node.setAttribute('aria-hidden','true');
    node._orderPopoverAnchor?.setAttribute('aria-expanded','false');
    if(node._orderPopoverHome) {
      var home=node._orderPopoverHome;
      home.parent.insertBefore(node,home.next?.parentNode===home.parent?home.next:null);
      node._orderPopoverHome=null;
    }
  }
  function closeRowPopovers() {document.querySelectorAll('.order-row-popover.is-open').forEach(closeRowPopover);}
  document.addEventListener('pointerdown',function(event) {
    var trigger=event.target.closest('[data-order-row-popover]');
    rowPopoverPress=trigger?{trigger:trigger,open:isRowPopoverOpen(trigger._orderRowPopover || trigger.parentElement.querySelector('.order-row-popover'))}:null;
  },true);
  function closeRowStageTooltip() {closeRowPopover(rowStageTooltip);}
  function openRowPopover(popover,anchor,position) {
    closeRowPopovers();
    popover._orderPopoverAnchor=anchor;
    anchor._orderRowPopover=popover;
    if(popover.parentElement!==document.body) {
      popover._orderPopoverHome={parent:popover.parentNode,next:popover.nextSibling};
      document.body.append(popover);
    }
    popover.classList.add('is-open');
    popover.setAttribute('aria-hidden','false');
    anchor.setAttribute('aria-expanded','true');
    var viewport=window.visualViewport;
    var left=viewport?.offsetLeft || 0,top=viewport?.offsetTop || 0;
    var viewportWidth=viewport?.width || document.documentElement.clientWidth;
    var viewportHeight=viewport?.height || window.innerHeight;
    popover.style.maxWidth=Math.max(0,viewportWidth-24)+'px';
    popover.style.maxHeight=Math.max(0,viewportHeight-24)+'px';
    var rect=anchor.getBoundingClientRect(),box=popover.getBoundingClientRect();
    popover.style.left=Math.max(left+12,Math.min(position?.x ?? rect.left,left+viewportWidth-box.width-12))+'px';
    var desiredTop=rect.bottom+box.height+8>top+viewportHeight?rect.top-box.height-8:rect.bottom+8;
    popover.style.top=Math.max(top+12,Math.min(position?.y ?? desiredTop,top+viewportHeight-box.height-12))+'px';
  }
  document.addEventListener('click',function(event) {
    var trigger=event.target.closest('[data-order-row-popover]');
    if(trigger) {
      event.preventDefault();event.stopPropagation();
      var popover=trigger._orderRowPopover || trigger.parentElement.querySelector('.order-row-popover');
      var wasOpen=isRowPopoverOpen(popover) || (rowPopoverPress?.trigger===trigger && rowPopoverPress.open);
      rowPopoverPress=null;
      if(wasOpen)closeRowPopover(popover);else openRowPopover(popover,trigger);
      return;
    }
    if(event.target.closest('[data-row-status-options] [data-action="order-status-menu-select"]')) {
      closeRowPopover(event.target.closest('.order-row-popover'));
    }
    document.querySelectorAll('.order-row-popover.is-open').forEach(function(node){
      if(!node.contains(event.target) && !node._orderPopoverAnchor?.contains(event.target))closeRowPopover(node);
    });
  },true);
  function showRowStageTooltip(event) {
    var trigger=event.target.closest('[data-stage-tooltip]');
    if(!trigger || document.querySelector('.order-row-popover.is-open'))return;
    if(event.type==='mouseover' && !window.matchMedia('(hover:hover)').matches)return;
    if(event.relatedTarget && trigger.contains(event.relatedTarget))return;
    if(!rowStageTooltip){rowStageTooltip=document.createElement('div');rowStageTooltip.className='order-row-popover order-row-stage-tooltip';rowStageTooltip.setAttribute('role','tooltip');document.body.append(rowStageTooltip);}
    rowStageTooltip.textContent=trigger.dataset.stageTooltip;
    openRowPopover(rowStageTooltip,trigger);
  }
  document.addEventListener('mouseover',showRowStageTooltip);
  document.addEventListener('focusin',showRowStageTooltip);
  document.addEventListener('mouseout',function(event){var trigger=event.target.closest('[data-stage-tooltip]');if(trigger && !trigger.contains(event.relatedTarget))closeRowStageTooltip();});
  document.addEventListener('focusout',function(event){if(event.target.closest('[data-stage-tooltip]'))closeRowStageTooltip();});
  document.addEventListener('keydown',function(event){
    if(event.key!=='Escape' || !document.querySelector('.order-row-popover.is-open'))return;
    event.preventDefault();event.stopPropagation();closeRowPopovers();
  },true);
  document.addEventListener('click',closeRowStageTooltip);
  window.addEventListener('resize',closeRowPopovers);
  document.addEventListener('scroll',function(event){if(!event.target.closest?.('.order-row-popover'))closeRowPopovers();},true);

  function renderOrderRowAssignment(config) {
    var order=config.order,statuses=config.statuses || [];
    var current=statuses.find(function(status){return Number(status.id)===Number(order.status_id);});
    var icon=normalizeIconClass(current?.icon || 'fa-circle');
    var title=order.status_title || current?.title || 'Статус';
    var options=statuses.map(function(status){return '<button type="button" class="order-status-inline-option'+(Number(status.id)===Number(order.status_id)?' is-selected':'')+'" data-action="order-status-menu-select" data-order-id="'+escapeHtml(order.id)+'" data-status-id="'+escapeHtml(status.id)+'" role="option" aria-selected="'+(Number(status.id)===Number(order.status_id))+'">'+escapeHtml(status.title)+'</button>';}).join('');
    var courier=order.assigned_user_name || order.courier_name || (order.assigned_user_id?'Курьер #'+order.assigned_user_id:'Не назначен');
    return '<div class="order-col order-assignment"><div class="order-row-popover-wrap"><button type="button" class="order-row-text-action" data-order-row-popover aria-haspopup="listbox"'+(options?'':' disabled')+'><i class="'+escapeHtml(icon)+'" aria-hidden="true"></i><span>'+escapeHtml(title)+'</span></button><div class="order-row-popover" aria-hidden="true" data-row-status-options role="listbox" aria-label="Статус заказа">'+options+'</div></div>'+
      '<div class="order-row-popover-wrap"><button type="button" class="order-row-text-action" data-order-row-popover aria-haspopup="dialog"><i class="fas fa-user" aria-hidden="true"></i><span>'+escapeHtml(courier)+'</span></button><div class="order-row-popover" aria-hidden="true" role="dialog" aria-label="Назначение курьера"><strong>Назначение курьера</strong><p>Будет реализовано позже.</p></div></div></div>';
  }

  function getCustomerCardNode() {
    var body = document.body;
    if (body.classList.contains('page-chat')) return 'chat.threads';
    if (body.classList.contains('page-courier-screen')) return 'courier.orders';
    if (body.classList.contains('page-orders')) return 'orders.list';
    if (body.classList.contains('page-cash')) {
      return document.querySelector('[data-cash-section].is-active')?.getAttribute('data-rbac-node') || 'cash.journal';
    }
    if (body.matches('.page-clients, .subscriptions-open') && window.__clientsDashboardApi?.getCustomerCardNode) {
      return window.__clientsDashboardApi.getCustomerCardNode();
    }
    return 'marketing.clients';
  }

  async function requireCustomerCardAccess(nodeId) {
    var context = window.AdminAccessContext || await window.AdminAccessContextPromise;
    var permissionKey = (nodeId || getCustomerCardNode()) + '.card.read';
    var allowed = Array.isArray(context && context.permissions) && context.permissions.some(function (permission) {
      var key = typeof permission === 'string' ? permission : permission.key;
      return key === '*' || key === permissionKey;
    });
    if (!allowed) window.alert('Нет права на просмотр карточки клиента.');
    return allowed;
  }

  function setCustomerLink(element, order, enabled) {
    var id = Number(order && order.customer_id || 0);
    var phone = String(order && order.customer_phone || '').trim();
    var canOpen = enabled !== false && (id > 0 || !!window.AdminPhoneLinks.number(phone));
    var attributes = {
      'href': canOpen ? '#' : null,
      'data-action': canOpen ? 'open-client' : null,
      'data-client-id': canOpen && id > 0 ? String(id) : null,
      'data-client-phone': canOpen ? phone : null,
      'data-client-name': canOpen ? String(order.customer_name || '') : null
    };
    Object.keys(attributes).forEach(function (name) {
      if (attributes[name] === null) element.removeAttribute(name);
      else element.setAttribute(name, attributes[name]);
    });
    element.classList.toggle('customer-card-link', canOpen);
  }

  function buildCustomerPhotoHtml(photo) {
    var src = String(photo || '').trim();
    return src ? '<img class="order-client-photo" src="' + escapeHtml(src) + '" alt="" loading="lazy" decoding="async">'
      : '<span class="customer-photo-placeholder" aria-hidden="true"><i class="fas fa-user"></i></span>';
  }

  function buildCustomerNameHtml(order, className) {
    var link = document.createElement('a');
    link.className = 'customer-name-with-photo ' + (className || '');
    setCustomerLink(link, order);
    link.innerHTML = buildCustomerPhotoHtml(order.customer_photo) + escapeHtml(order.customer_name || 'Клиент');
    return link.outerHTML;
  }

  function setCustomerNameWithPhoto(element, name, photo) {
    var text = element.querySelector('[data-customer-name-text]');
    if (!text) {
      text = document.createElement('span');
      text.setAttribute('data-customer-name-text', '');
      element.replaceChildren(text);
    }
    if (text.textContent !== String(name || '')) text.textContent = String(name || '');
    var src = String(photo || '').trim();
    var image = element.querySelector('.order-client-photo');
    var placeholder = element.querySelector('.customer-photo-placeholder');
    if (src) {
      if (placeholder) placeholder.remove();
      if (!image) {
        image = document.createElement('img');
        image.className = 'order-client-photo';
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        element.insertBefore(image, text);
      }
      if (image.getAttribute('src') !== src) image.src = src;
    } else {
      if (image) image.remove();
      if (!placeholder) {
        placeholder = document.createElement('span');
        placeholder.className = 'customer-photo-placeholder';
        placeholder.setAttribute('aria-hidden', 'true');
        placeholder.innerHTML = '<i class="fas fa-user"></i>';
        element.insertBefore(placeholder, text);
      }
    }
    element.classList.add('customer-name-with-photo');
  }

  function buildOrderListRowInnerHtml(options) {
    var config = options && typeof options === "object" ? options : {};
    var orderId = Number(config.orderId || 0);
    var orderNumberText = String(config.orderNumberText || orderId || "—").trim() || "—";
    var listOrderNumber=/^\d+$/.test(orderNumberText)?orderNumberText.padStart(3,'0').slice(-3):orderNumberText;
    var orderNumberSuffixHtml=String(config.orderNumberSuffixHtml || '');
    var createdAtText = String(config.createdAtText || "").trim();
    var orderIdNumHtml = String(config.orderIdNumHtml || "").trim();
    var createdAtHtml = String(config.createdAtHtml || "").trim();
    var showMultiSelect = !!config.showMultiSelect;
    var multiSelected = !!config.multiSelected;
    var customerName = String(config.customerName || "?").trim() || "?";
    var customerNameHtml = String(config.customerNameHtml || "").trim();
    var customerPhoneHtml = String(config.customerPhoneHtml || "").trim();
    var timeIconHtml = String(config.timeIconHtml || "").trim();
    var addressText = String(config.addressText || "?").trim() || "?";
    var addressCommentText = String(config.addressCommentText || "Нет комментария").trim() || "Нет комментария";
    var addressLineHtml = String(config.addressLineHtml || "").trim();
    var addressCommentHtml = String(config.addressCommentHtml || "").trim();
    var stageHtml = String(config.stageHtml || "").trim();
    var paymentHtml = String(config.paymentHtml || "").trim();
    var useMobileControls = !!config.useMobileControls;
    var orderIdHitTag = showMultiSelect ? "label" : "div";
    var orderIdHitAttrs = showMultiSelect
      ? ' data-action="order-multi-select" data-order-id="' + escapeHtml(orderId) + '" title="Выбрать заказ"'
      : ' class="order-id-select-hit order-id-select-hit--readonly"';
    var orderIdHitClass = showMultiSelect ? ' class="order-id-select-hit"' : '';
    var checkboxHtml = showMultiSelect
      ? '<input type="checkbox" class="order-id-select-checkbox" data-role="order-multi-checkbox" aria-label="Выбрать заказ №' + escapeHtml(orderId) + '" tabindex="-1"' + (multiSelected ? " checked" : "") + ' />'
      : "";
    var customerLink = document.createElement('a');
    customerLink.className = 'order-client-name';
    setCustomerLink(customerLink, config.order);
    customerLink.innerHTML = buildCustomerPhotoHtml(config.order && config.order.customer_photo) +
      (customerNameHtml || ('<span class="order-client-name-text">' + escapeHtml(customerName) + '</span>'));
    return '' +
      '<div class="order-col order-id">' +
        '<' + orderIdHitTag + (showMultiSelect ? orderIdHitClass + orderIdHitAttrs : orderIdHitAttrs) + '>' +
          checkboxHtml +
          (orderIdNumHtml || ('<div class="order-id-num">' + escapeHtml(listOrderNumber) + orderNumberSuffixHtml + '</div>')) +
          (createdAtHtml || ('<div class="order-id-time">' + escapeHtml(createdAtText) + '</div>')) +
        '</' + orderIdHitTag + '>' +
      '</div>' +
      '<div class="order-col order-client">' +
        customerLink.outerHTML +
        customerPhoneHtml +
      '</div>' +
      '<div class="order-routing"><div class="order-col order-indicators">' + (config.logisticsHtml || (config.order?renderOrderLogistics(config.order):timeIconHtml)) + '</div>' +
      (config.assignmentHtml || (config.order && config.statuses?renderOrderRowAssignment(config):'')) + '</div>' +
      '<div class="order-col order-address">' +
        (addressLineHtml || ('<div class="order-address-line"><i class="fas fa-map-marker-alt"></i> ' + escapeHtml(addressText) + '</div>')) +
        (addressCommentHtml || ('<div class="order-address-comment muted"><i class="far fa-comment"></i> ' + escapeHtml(addressCommentText) + '</div>')) +
      '</div>' +
      (useMobileControls
        ? '<div class="order-col order-orders-mobile-controls"><div class="order-orders-mobile-status-row"><div class="order-col order-total">' + paymentHtml + '</div><div class="order-col order-stage">' + stageHtml + '</div></div></div>'
        : '<div class="order-col order-total">' + paymentHtml + '</div><div class="order-col order-stage">' + stageHtml + '</div>');
  }

  function getRefundState(order) {
    return String(order && order.refund_state || "").trim().toLowerCase();
  }

  function getRefundStateTitle(order) {
    var explicitTitle = String(order && order.refund_state_title || "").trim();
    if (explicitTitle) return explicitTitle;
    var state = getRefundState(order);
    if (state === "full") return "Возвращено";
    if (state === "partial") return "Частичный возврат";
    return "";
  }

  function getRefundItemTitle(item) {
    return String(
      item && (
        item.title
        || item.name
        || item.product_name
        || item.combo_title
      ) || "Позиция"
    ).trim() || "Позиция";
  }

  function renderRefundHistoryHtml(order, money, formatDateTimeNumeric) {
    var refunds = Array.isArray(order && order.refunds) ? order.refunds : [];
    if (!refunds.length) return "";
    return refunds.map(function (refund) {
      var items = Array.isArray(refund && refund.items) ? refund.items : [];
      var itemsHtml = items.map(function (item) {
        var snapshot = item && item.item_snapshot && typeof item.item_snapshot === "object"
          ? item.item_snapshot
          : {};
        return (
          '<div class="order-refund-history-item-row">' +
            '<span>' + escapeHtml(getRefundItemTitle(snapshot)) + " × " + escapeHtml(String(Number(item && item.refunded_qty || 0) || 0)) + '</span>' +
            '<strong>' + escapeHtml(money(item && item.line_amount || 0)) + '</strong>' +
          '</div>'
        );
      }).join("");
      var deliveryAmount = Number(refund && refund.delivery_amount || 0) || 0;
      var comment = String(refund && refund.comment || "").trim();
      var actor = String(refund && refund.created_by_name || "").trim();
      var paymentTitle = String(refund && (refund.payment_title || refund.payment_code) || "").trim() || "Возврат";
      return (
        '<div class="order-refund-history-item">' +
          '<div class="order-refund-history-item-top">' +
            '<strong>' + escapeHtml(Number(refund && refund.is_full || 0) === 1 ? "Полный возврат" : "Частичный возврат") + '</strong>' +
            '<span>' + escapeHtml(formatDateTimeNumeric(refund && refund.created_at) || "—") + '</span>' +
          '</div>' +
          '<div class="order-refund-history-item-meta">' +
            escapeHtml([paymentTitle, money(refund && refund.total_amount || 0), actor].filter(Boolean).join(" · ")) +
          '</div>' +
          '<div class="order-refund-history-item-lines">' +
            itemsHtml +
            (deliveryAmount > 0
              ? '<div class="order-refund-history-item-row is-delivery"><span>Доставка</span><strong>' + escapeHtml(money(deliveryAmount)) + '</strong></div>'
              : '') +
          '</div>' +
          (comment
            ? '<div class="order-refund-history-item-note">' + escapeHtml(comment) + '</div>'
            : '') +
        '</div>'
      );
    }).join("");
  }

  function renderRefundHistoryHtml(order, money, formatDateTimeNumeric, itemsToHtml) {
    var refunds = Array.isArray(order && order.refunds) ? order.refunds : [];
    if (!refunds.length) return "";
    return refunds.map(function (refund) {
      var items = Array.isArray(refund && refund.items) ? refund.items : [];
      var displayItems = items.map(buildRefundDisplaySnapshot);
      var itemsHtml = "";

      if (displayItems.length && typeof itemsToHtml === "function") {
        itemsHtml = itemsToHtml(displayItems);
      } else {
        itemsHtml = items.map(function (item) {
          var snapshot = item && item.item_snapshot && typeof item.item_snapshot === "object"
            ? item.item_snapshot
            : {};
          return (
            '<div class="order-refund-history-item-row">' +
              '<span>' + escapeHtml(getRefundItemTitle(snapshot)) + " x " + escapeHtml(String(Number(item && item.refunded_qty || 0) || 0)) + '</span>' +
              '<strong>' + escapeHtml(money(item && item.line_amount || 0)) + '</strong>' +
            '</div>'
          );
        }).join("");
      }

      var deliveryAmount = Number(refund && refund.delivery_amount || 0) || 0;
      var comment = String(refund && refund.comment || "").trim();
      var actor = String(refund && refund.created_by_name || "").trim();
      var paymentTitle = String(refund && (refund.payment_title || refund.payment_code) || "").trim() || "\u0412\u043e\u0437\u0432\u0440\u0430\u0442";
      var financialTitle=({queued:'Возврат ожидает отправки',processing:'Возврат обрабатывается',succeeded:'Деньги возвращены',failed:'Возврат не выполнен',manual_review:'Возврат требует проверки'})[refund.financial_state] || '';
      return (
        '<div class="order-refund-history-item">' +
          '<div class="order-refund-history-item-top">' +
            '<strong>' + escapeHtml(Number(refund && refund.is_full || 0) === 1 ? "\u041f\u043e\u043b\u043d\u044b\u0439 \u0432\u043e\u0437\u0432\u0440\u0430\u0442" : "\u0427\u0430\u0441\u0442\u0438\u0447\u043d\u044b\u0439 \u0432\u043e\u0437\u0432\u0440\u0430\u0442") + '</strong>' +
            '<span>' + escapeHtml(formatDateTimeNumeric(refund && refund.created_at) || "\u2014") + '</span>' +
          '</div>' +
          '<div class="order-refund-history-item-meta">' +
            escapeHtml([paymentTitle, money(refund && refund.total_amount || 0), actor,financialTitle,refund.financial_error_code].filter(Boolean).join(" · ")) +
          '</div>' +
          '<div class="order-refund-history-item-lines">' +
            itemsHtml +
            (deliveryAmount > 0
              ? '<div class="order-refund-history-item-row is-delivery"><span>\u0414\u043e\u0441\u0442\u0430\u0432\u043a\u0430</span><strong>' + escapeHtml(money(deliveryAmount)) + '</strong></div>'
              : '') +
          '</div>' +
          (comment
            ? '<div class="order-refund-history-item-note">' + escapeHtml(comment) + '</div>'
            : '') +
        '</div>'
      );
    }).join("");
  }

  function setTextAll(list, value) {
    toArray(list).forEach(function (el) {
      el.textContent = String(value == null ? "" : value);
    });
  }

  function setHtmlAll(list, value) {
    toArray(list).forEach(function (el) {
      el.innerHTML = value;
    });
  }

  function setHiddenAll(list, hidden) {
    toArray(list).forEach(function (el) {
      el.classList.toggle("hidden", !!hidden);
    });
  }

  function setAttrAll(list, name, value) {
    toArray(list).forEach(function (el) {
      if (value === null || value === undefined) {
        el.removeAttribute(name);
      } else {
        el.setAttribute(name, value);
      }
    });
  }

  function bindTabsWheelScroll(tabsEls) {
    toArray(tabsEls).forEach(function (tabsEl) {
      if (!tabsEl || tabsEl.dataset.wheelBound === "1") return;
      tabsEl.addEventListener("wheel", function (event) {
        var maxScrollLeft = Math.max(0, tabsEl.scrollWidth - tabsEl.clientWidth);
        if (maxScrollLeft <= 0) return;

        var deltaX = Number(event.deltaX || 0);
        var deltaY = Number(event.deltaY || 0);
        var primaryDelta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
        if (!primaryDelta) return;

        var current = tabsEl.scrollLeft || 0;
        var next = Math.max(0, Math.min(maxScrollLeft, current + primaryDelta));
        if (Math.abs(next - current) < 0.5) return;

        event.preventDefault();
        tabsEl.scrollLeft = next;
      }, { passive: false });
      tabsEl.dataset.wheelBound = "1";
    });
  }

  function renderTabs(options) {
    var headers = toArray(options && options.headers);
    var tabsEls = toArray(options && options.tabsEls);
    var tabs = Array.isArray(options && options.tabs) ? options.tabs : [];
    var activeKey = options && options.activeKey != null ? String(options.activeKey) : null;
    var fallbackTitle = typeof (options && options.getFallbackTitle) === "function"
      ? options.getFallbackTitle
      : function (tab) {
          return tab && tab.type === "client" ? "Клиент" : "Заказ";
        };

    var hasTabs = tabs.length > 0;
    headers.forEach(function (header) {
      header.classList.toggle("hidden", !hasTabs);
    });

    if (!hasTabs) {
      tabsEls.forEach(function (tabsEl) {
        tabsEl.innerHTML = "";
      });
      return;
    }

    var tabKeyAttribute = options?.tabKeyAttribute || 'data-order-tab-key';
    var tabCloseAttribute = options?.tabCloseAttribute || 'data-order-tab-close';
    var isEditingTab = typeof options?.isEditingTab === "function" ? options.isEditingTab : function () { return false; };
    var html = tabs.map(function (tab) {
      var key = String(tab && tab.key || "");
      var title = String(tab && tab.title || "").trim() || fallbackTitle(tab);
      var isActive = key === activeKey;
      return (
        '<div class="product-tab ' + (isActive ? "is-active" : "") + '" ' + tabKeyAttribute + '="' + escapeHtml(key) + '">' +
          (isEditingTab(tab) ? '<i class="fas fa-pen product-tab-edit-icon" aria-label="&#1056;&#1077;&#1076;&#1072;&#1082;&#1090;&#1080;&#1088;&#1086;&#1074;&#1072;&#1085;&#1080;&#1077;"></i>' : '') +
          '<span class="product-tab-title">' + escapeHtml(title) + "</span>" +
          '<button class="product-tab-close" type="button" ' + tabCloseAttribute + '="' + escapeHtml(key) + '" aria-label="Закрыть">&times;</button>' +
        "</div>"
      );
    }).join("");

    tabsEls.forEach(function (tabsEl) {
      tabsEl.innerHTML = html;
    });
  }

  function orderItemHasSnapshotPhoto(item) {
    if (!item || typeof item !== "object") return false;
    if (Array.isArray(item.photos) && item.photos.some(function (photo) { return String(photo || "").trim(); })) return true;
    return Boolean(String(item.photo || item.product_photo || item.image_url || item.photo_url || "").trim());
  }

  function collectOrderCatalogPhotoIds(items) {
    var ids = new Set();
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var isCombo = String(item && item.type || "").toLowerCase() === "combo"
        || Number(item && item.combo_id || 0) > 0
        || (Array.isArray(item && item.selections) && item.selections.length > 0);
      var productId = Number(item && item.product_id || 0);
      if (!isCombo && productId > 0 && !orderItemHasSnapshotPhoto(item)) ids.add(productId);
    });
    return Array.from(ids);
  }

  async function requestOrderCatalogSummaries(ids) {
    var requestedIds = Array.isArray(ids) ? ids : [];
    var token = window.localStorage ? localStorage.getItem("authToken") : "";
    var storeId = window.localStorage ? (localStorage.getItem("activeStoreId") || "1") : "1";
    var response = await fetch("/api/admin/catalog/product-summaries", {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "x-store-id": storeId,
        ...(token ? { Authorization: "Bearer " + token } : {})
      },
      body: JSON.stringify({ ids: requestedIds })
    });
    var payload = await response.json().catch(function () { return null; });
    if (!response.ok || !payload || payload.ok === false) {
      throw new Error(payload && payload.error || "CATALOG_PRODUCT_BATCH_FAILED");
    }
    var summaries = Array.isArray(payload.data) ? payload.data : [];
    var summariesById = new Map(summaries.map(function (product) {
      return [Number(product && (product.id || product.product_id) || 0), product];
    }));
    return requestedIds.map(function (id) {
      return summariesById.get(Number(id)) || { id: id, unavailable: true };
    });
  }

  async function ensureOrderCatalogPhotos(items) {
    var repository = window.CatalogRepository;
    if (!repository || typeof repository.ensureProducts !== "function") return false;
    var ids = collectOrderCatalogPhotoIds(items);
    if (!ids.length) return false;
    await repository.init({ loader: requestOrderCatalogSummaries });
    for (var offset = 0; offset < ids.length; offset += 80) {
      await repository.ensureProducts(ids.slice(offset, offset + 80), {
        requiredCompleteness: "summary"
      });
    }
    return true;
  }

  function createInfoRenderer(options) {
    var root = options && options.root ? options.root : document;
    var footerEl = options && options.footerEl ? options.footerEl : null;
    var clientInfoWrap = options && options.clientInfoWrap ? options.clientInfoWrap : null;
    var helpers = options && options.helpers ? options.helpers : {};
    var treatOrderCommentAsAddressComment = Boolean(options && options.treatOrderCommentAsAddressComment);
    var showDeliveryZoneResolver = typeof (options && options.showDeliveryZone) === "function"
      ? options.showDeliveryZone
      : function () { return false; };
    var catalogRenderGeneration = 0;
    var printButtons = footerEl ? queryAll(footerEl, '[data-action="order-print"]') : [];
    var infoEls = {
      empty: queryAll(root, '[data-info="empty"]'),
      content: queryAll(root, '[data-info="content"]'),
      title: queryAll(root, '[data-info="order-title"]'),
      meta: queryAll(root, '[data-info="order-meta"]'),
      status: queryAll(root, '[data-info="order-status"]'),
      clientName: queryAll(root, '[data-info="client-name"]'),
      clientPhone: queryAll(root, '[data-info="client-phone"]'),
      payMethod: queryAll(root, '[data-info="payment-method"]'),
      onlinePaymentSummary: queryAll(root, '[data-info="online-payment-summary"]'),
      payIcon: queryAll(root, '[data-info="payment-icon"]'),
      changeFrom: queryAll(root, '[data-info="change-from"]'),
      changeAmount: queryAll(root, '[data-info="change-amount"]'),
      changeFromRow: queryAll(root, '[data-info="change-from-row"]'),
      changeAmountRow: queryAll(root, '[data-info="change-amount-row"]'),
      subtotalRow: queryAll(root, '[data-info="subtotal-row"]'),
      subtotal: queryAll(root, '[data-info="subtotal"]'),
      discountRow: queryAll(root, '[data-info="discount-row"]'),
      discountAmount: queryAll(root, '[data-info="discount-amount"]'),
      discountInfoBtn: queryAll(root, '[data-info="discount-info-btn"]'),
      discountBreakdown: queryAll(root, '[data-info="discount-breakdown"]'),
      promoCodeRow: queryAll(root, '[data-info="promo-code-row"]'),
      promoCode: queryAll(root, '[data-info="promo-code"]'),
      deliveryRow: queryAll(root, '[data-info="delivery-row"]'),
      deliveryCost: queryAll(root, '[data-info="delivery-cost"]'),
      bonusRow: queryAll(root, '[data-info="bonus-row"]'),
      bonusAmount: queryAll(root, '[data-info="bonus-amount"]'),
      bonusNote: queryAll(root, '[data-info="bonus-note"]'),
      total: queryAll(root, '[data-info="order-total"]'),
      deliveryType: queryAll(root, '[data-info="delivery-type"]'),
      deliveryDatetime: queryAll(root, '[data-info="delivery-datetime"]'),
      deliveryQty: queryAll(root, '[data-info="delivery-qty"]'),
      deliveryUrgent: queryAll(root, '[data-info="delivery-urgent"]'),
      deliveryIntervalRow: queryAll(root, '[data-info="delivery-interval-row"]'),
      deliveryInterval: queryAll(root, '[data-info="delivery-interval"]'),
      deliveryZoneRow: queryAll(root, '[data-info="delivery-zone-row"]'),
      deliveryZone: queryAll(root, '[data-info="delivery-zone"]'),
      deliveryAddressTitle: queryAll(root, '[data-info="delivery-address-title"]'),
      deliveryAddress: queryAll(root, '[data-info="delivery-address"]'),
      deliveryAddressComment: queryAll(root, '[data-info="delivery-address-comment"]'),
      deliveryAddressCommentText: queryAll(root, '[data-info="delivery-address-comment-text"]'),
      orderCommentBlock: queryAll(root, '[data-info="order-comment-block"]'),
      orderCommentText: queryAll(root, '[data-info="order-comment-text"]'),
      itemsList: queryAll(root, '[data-info="items-list"]'),
      refundBadge: queryAll(root, '[data-info="refund-badge"]'),
      refundStateRow: queryAll(root, '[data-info="refund-state-row"]'),
      refundState: queryAll(root, '[data-info="refund-state"]'),
      refundedTotalRow: queryAll(root, '[data-info="refunded-total-row"]'),
      refundedTotal: queryAll(root, '[data-info="refunded-total"]'),
      refundableTotalRow: queryAll(root, '[data-info="refundable-total-row"]'),
      refundableTotal: queryAll(root, '[data-info="refundable-total"]'),
      refundHistoryBlock: queryAll(root, '[data-info="refund-history-block"]'),
      refundHistory: queryAll(root, '[data-info="refund-history"]')
    };

    function setPrintDisabled(disabled) {
      toArray(printButtons).forEach(function (btn) {
        btn.disabled = !!disabled;
      });
    }

    function bindDiscountToggles() {
      toArray(infoEls.discountInfoBtn).forEach(function (btn) {
        if (!btn || btn.dataset.bound === "1") return;
        btn.dataset.bound = "1";
        btn.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          var summaryCard = btn.closest(".order-summary");
          if (!summaryCard) return;
          var breakdown = summaryCard.querySelector('[data-info="discount-breakdown"]');
          if (!breakdown) return;
          var willOpen = breakdown.classList.contains("hidden");
          breakdown.classList.toggle("hidden", !willOpen);
          breakdown.classList.toggle("is-open", willOpen);
          btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
          breakdown.setAttribute("aria-hidden", willOpen ? "false" : "true");
        });
      });
    }

    function showEmpty() {
      setHiddenAll(infoEls.empty, false);
      setHiddenAll(infoEls.content, true);
      if (clientInfoWrap && !shouldPreserveChatClientPanel()) clientInfoWrap.classList.add("hidden");
      if (footerEl) footerEl.classList.add("hidden");
      setPrintDisabled(true);
    }

    function showOrder() {
      setHiddenAll(infoEls.empty, true);
      setHiddenAll(infoEls.content, false);
      if (clientInfoWrap && !shouldPreserveChatClientPanel()) clientInfoWrap.classList.add("hidden");
      if (footerEl) footerEl.classList.remove("hidden");
    }

    function renderPaymentIconHtml(order) {
      if (typeof helpers.renderOrderPaymentIcon === "function") {
        return helpers.renderOrderPaymentIcon(order);
      }
      var iconClass = typeof helpers.paymentIcon === "function"
        ? helpers.paymentIcon(order && order.payment_code)
        : "fa-credit-card";
      return '<i class="fas ' + escapeHtml(iconClass || "fa-credit-card") + '"></i>';
    }

    function parseDiscountRows(order) {
      var raw = order && order.discounts_json;
      if (Array.isArray(raw)) return raw;
      if (!raw) return [];
      try {
        var parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    function parseBenefitsMeta(order) {
      var raw = order && (order.benefits_meta || order.benefits_meta_json);
      if (!raw) return {};
      if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
      try {
        var parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch (_) {
        return {};
      }
    }

    function buildFallbackBonusSummary(order) {
      var meta = parseBenefitsMeta(order);
      var accrualAmount = Math.round(Math.max(0, Number(meta.bonus_accrual_amount || 0)) * 100) / 100;
      var blocked = meta.bonus_accrual_blocked_by_redeem === true
        || meta.bonus_accrual_blocked_by_redeem === "true"
        || Number(meta.bonus_accrual_blocked_by_redeem || 0) === 1;
      if (accrualAmount > 0 || blocked) {
        return { visible: true, amount: accrualAmount, type: "accrual", blocked: blocked };
      }
      return { visible: false, amount: 0, type: "", blocked: false };
    }

    function renderPaymentSummary(order,generation) {
      var money=typeof helpers.money==='function'?helpers.money:function(value){return String(value);};
      infoEls.onlinePaymentSummary.forEach(function(host) {
        var signature=JSON.stringify([order?.id,order?.paymentSummary,order?.status_code,order?.refunds,order?.is_paid]);
        if(host.dataset.paymentSummaryKey===signature)return;
        host.dataset.paymentSummaryKey=signature;
        var isCurrent=function(){return host.isConnected && host.dataset.paymentSummaryKey===signature;};
        host.replaceChildren();
        if(order?.subscription_day>1){
          host.classList.remove('hidden');
          host.textContent=order.subscription_title+' · '+order.subscription_day+'/'+order.subscription_days+
            (Number(order.is_paid)?' · Оплачено подпиской':' · Ожидает оплаты подписки');
          return;
        }
        if(!order?.paymentSummary) {host.classList.add('hidden');return;}
        host.classList.remove('hidden');
        var summary=order.paymentSummary;
        var title=document.createElement('strong');title.textContent=order.subscription_id?'Оплата всей подписки':'Оплата';host.append(title);
        var status=document.createElement('p');
        var stateTitle=function(value){return window.SharedOrderPayment?.stateTitle(value) || value.state;};
        status.textContent=stateTitle(summary);
        host.append(status);
        if(summary.attentionRequired){var attention=document.createElement('p');attention.textContent='Статус синхронизации: требуется проверка';host.append(attention);}
        var amounts=document.createElement('p');
        amounts.textContent=money(summary.amount/100)+' · '+(summary.method==='online'?'Онлайн':order.payment_title || '');host.append(amounts);
        if(summary.paidAmount) {var paid=document.createElement('p');paid.textContent='Оплачено: '+money(summary.paidAmount/100);host.append(paid);}
        if(summary.refundedAmount) {var refunded=document.createElement('p');refunded.textContent='Возвращено: '+money(summary.refundedAmount/100);host.append(refunded);}
        if(summary.refundedAmount) {var remaining=document.createElement('p');remaining.textContent='Осталось после возврата: '+money(Math.max(0,summary.paidAmount-summary.refundedAmount)/100);host.append(remaining);}
        if(summary.pendingRefundAmount){var pending=document.createElement('p');pending.textContent='Возврат в обработке: '+money(summary.pendingRefundAmount/100);host.append(pending);}
        if(summary.paidAt) {var date=document.createElement('p');date.textContent=typeof helpers.formatDateTime==='function'?helpers.formatDateTime(summary.paidAt):String(summary.paidAt);host.append(date);}
        (order.refunds || []).forEach(function(refund) {
          var row=document.createElement('p');
          var state=refund.financial_state || 'manual';
          var label=({manual:'Возврат выполнен',succeeded:'Деньги возвращены',queued:'Возврат ожидает отправки',processing:'Возврат обрабатывается',failed:'Возврат не выполнен',manual_review:'Возврат требует проверки'})[state] || state;
          var date=typeof helpers.formatDateTime==='function'?helpers.formatDateTime(refund.created_at):String(refund.created_at || '');
          row.textContent=(Number(refund.is_full)?'Полный возврат':'Частичный возврат')+' #'+refund.id+' · '+money(refund.total_amount)+' · '+label+' · '+(refund.payment_title || '')+' · '+date;
          host.append(row);
        });
        if(['cancelled','canceled'].includes(order.status_code) && summary.paidAmount>summary.refundedAmount) {
          var warning=document.createElement('p');warning.textContent='Заказ отменён. Возврат оплаты не завершён.';host.append(warning);
        }
        if(!summary.required || typeof helpers.apiJson!=='function')return;
        var refresh=document.createElement('button');refresh.type='button';refresh.className='control';refresh.textContent='Обновить статус';host.append(refresh);
        refresh.onclick=async function() {
          if(refresh.disabled)return;refresh.disabled=true;
          try {
            var result=await helpers.apiJson('/api/admin/orders/'+order.id+'/payment/refresh',{method:'POST',body:{}});
            if(!isCurrent())return;
            order.paymentSummary=result.data.summary;renderPaymentSummary(order,generation);
          }catch(error){if(isCurrent())status.textContent='Не удалось проверить оплату. Попробуйте позже.';}
          finally{refresh.disabled=false;}
        };
        var history=document.createElement('details'),caption=document.createElement('summary'),body=document.createElement('div');
        caption.textContent='История попыток';history.append(caption,body);host.append(history);
        var loaded=false;
        history.ontoggle=async function() {
          if(!history.open || loaded)return;loaded=true;body.textContent='Загрузка…';
          try {
            var result=await helpers.apiJson('/api/admin/orders/'+order.id+'/payment');
            if(!isCurrent() || !history.isConnected)return;
            body.replaceChildren();
            if(!result.data.detailsAllowed){body.textContent='Нет доступа к подробностям оплаты';return;}
            if(result.data.detailsUnavailable){loaded=false;body.textContent='История временно недоступна. Состояние заказа сохранено.';return;}
            (result.data.attempts || []).forEach(function(attempt){
              var row=document.createElement('p');
              var date=typeof helpers.formatDateTime==='function'?helpers.formatDateTime(attempt.createdAt):attempt.createdAt;
              row.textContent='#'+attempt.id+' · '+stateTitle({state:attempt.state})+' · '+money(attempt.amount)+' · '+(attempt.provider==='yookassa'?'ЮKassa':attempt.provider)+' · '+(attempt.connectionName || '')+' · '+date;
              body.append(row);
              if(attempt.reconciliation){
                var diagnostic=document.createElement('p'),sync=attempt.reconciliation;
                diagnostic.textContent='Provider Payment ID: '+(attempt.providerPaymentId || '—')+' · Проверок: '+sync.attempts+
                  ' · Последняя: '+(sync.lastCheckedAt || '—')+' · Следующая: '+(sync.nextCheckAt || '—')+
                  (sync.state==='manual_review'?' · Требуется проверка':'')+(sync.errorCode?' · '+sync.errorCode:'');
                body.append(diagnostic);
                (attempt.operations || []).forEach(function(operation){
                  var operationLine=document.createElement('p');operationLine.textContent='Операция #'+operation.id+' · '+operation.operation+
                    ' · '+operation.status+' · Повторов восстановления: '+operation.attempts+(operation.errorCode?' · '+operation.errorCode:'');body.append(operationLine);
                });
              }
            });
            (result.data.refunds || []).forEach(function(refund){
              var row=document.createElement('p');row.textContent='Возврат #'+refund.id+' · '+money(refund.amount)+' · '+({created:'Ожидает отправки',pending:'Обрабатывается',succeeded:'Деньги возвращены',failed:'Не выполнен',cancelled:'Отменён'})[refund.status]+
                ' · Чек: '+(({pending:'формируется',succeeded:'зарегистрирован',canceled:'ошибка регистрации'})[refund.receiptRegistration || ''] || 'не требуется')+
                (refund.origin==='provider_external'?' · Внешний возврат, требуется сверка':'')+(refund.errorCode?' · '+refund.errorCode:'');
              body.append(row);
            });
            if(result.data.refundManageAllowed)(order.refunds || []).filter(function(refund){return refund.financial_state==='failed';}).forEach(function(refund){
              var retry=document.createElement('button');retry.type='button';retry.className='control';retry.textContent='Повторить возврат #'+refund.id;
              retry.onclick=function(){
                if(!isCurrent() || !window.AppModal)return;
                var content=document.createElement('div'),email=document.createElement('input'),confirm=document.createElement('input'),label=document.createElement('label'),message=document.createElement('p');
                email.type='email';email.maxLength=254;email.className='control';email.placeholder='Email для чека возврата';confirm.type='checkbox';label.append(confirm,document.createTextNode('Подтверждаю повторный возврат денег'));content.append(email,label,message);
                var retryKey=crypto.randomUUID();
                window.AppModal.open({title:'Повтор возврата #'+refund.id,content:content,saveText:'Повторить возврат',onSave:async function(){
                  if(!confirm.checked){message.textContent='Подтвердите возврат';return false;}
                  try{var updated=await helpers.apiJson('/api/admin/orders/'+order.id+'/refunds/'+refund.id+'/retry',{method:'POST',body:{confirmed:true,expected_attempt:refund.financial_attempt,retry_key:retryKey,receipt_email:email.value.trim() || null}});
                    if(isCurrent())setOrder(updated.data);return true;
                  }catch(error){message.textContent=error.message || 'Не удалось повторить возврат';return false;}
                }});
              };body.append(retry);
            });
            if(!body.childNodes.length)body.textContent='Попыток оплаты пока нет';
          }catch(error){loaded=false;if(isCurrent())body.textContent='Не удалось загрузить историю оплаты';}
        };
      });
    }
    function setOrder(order) {
      var currentCatalogRenderGeneration = ++catalogRenderGeneration;
      renderPaymentSummary(order,currentCatalogRenderGeneration);
      bindDiscountToggles();

      if (!order) {
        var previousAudit=root.querySelector('[data-order-identity-audit]');
        if(previousAudit)previousAudit.remove();
        showEmpty();
        setTextAll(infoEls.title, "Заказ не выбран");
        setTextAll(infoEls.meta, "Выберите заказ слева.");
        setHiddenAll(infoEls.meta, true);
        setTextAll(infoEls.status, "—");
        setTextAll(infoEls.clientName, "—");
        infoEls.clientName.forEach(function (element) { setCustomerLink(element, null); });
        setTextAll(infoEls.clientPhone, "—");
        setAttrAll(infoEls.clientPhone, "href", null);
        setAttrAll(infoEls.clientPhone, "data-action", null);
        setAttrAll(infoEls.clientPhone, "data-client-id", null);
        setAttrAll(infoEls.clientPhone, "data-client-phone", null);
        setAttrAll(infoEls.clientPhone, "data-client-name", null);
        setTextAll(infoEls.payMethod, "—");
        infoEls.payIcon.forEach(function (el) {
          el.innerHTML = '<i class="fas fa-credit-card"></i>';
        });
        setTextAll(infoEls.changeFrom, "—");
        setTextAll(infoEls.changeAmount, "—");
        setTextAll(infoEls.subtotal, "—");
        setTextAll(infoEls.discountAmount, "—");
        setTextAll(infoEls.promoCode, "—");
        setTextAll(infoEls.deliveryCost, "—");
        setTextAll(infoEls.bonusAmount, "—");
        setTextAll(infoEls.total, "—");
        setTextAll(infoEls.deliveryType, "—");
        setTextAll(infoEls.deliveryDatetime, "—");
        setTextAll(infoEls.deliveryQty, "0 шт.");
        setTextAll(infoEls.deliveryInterval, "—");
        setTextAll(infoEls.deliveryAddressTitle, "Адрес доставки");
        setTextAll(infoEls.deliveryAddress, "—");
        setTextAll(infoEls.deliveryZone, "");
        setTextAll(infoEls.deliveryAddressCommentText, "");
        setTextAll(infoEls.orderCommentText, "");
        setTextAll(infoEls.refundBadge, "");
        setTextAll(infoEls.refundState, "\u2014");
        setTextAll(infoEls.refundedTotal, "\u2014");
        setTextAll(infoEls.refundableTotal, "\u2014");
        setHtmlAll(infoEls.refundHistory, "");
        setHtmlAll(infoEls.itemsList, '<div class="muted">—</div>');
        setHiddenAll(infoEls.changeFromRow, true);
        setHiddenAll(infoEls.changeAmountRow, true);
        setHiddenAll(infoEls.subtotalRow, true);
        setHiddenAll(infoEls.discountRow, true);
        setHiddenAll(infoEls.promoCodeRow, true);
        setHiddenAll(infoEls.deliveryRow, true);
        setHiddenAll(infoEls.bonusRow, true);
        setHiddenAll(infoEls.bonusNote, true);
        setHiddenAll(infoEls.refundBadge, true);
        setHiddenAll(infoEls.refundStateRow, true);
        setHiddenAll(infoEls.refundedTotalRow, true);
        setHiddenAll(infoEls.refundableTotalRow, true);
        setHiddenAll(infoEls.refundHistoryBlock, true);
        setHiddenAll(infoEls.deliveryUrgent, true);
        setHiddenAll(infoEls.deliveryIntervalRow, true);
        setHiddenAll(infoEls.deliveryZoneRow, true);
        setHiddenAll(infoEls.deliveryAddressComment, true);
        setHiddenAll(infoEls.orderCommentBlock, true);
        setHiddenAll(infoEls.discountInfoBtn, true);
        setHtmlAll(infoEls.discountBreakdown, "");
        setHiddenAll(infoEls.discountBreakdown, true);
        setAttrAll(infoEls.discountInfoBtn, "aria-expanded", "false");
        setAttrAll(infoEls.discountBreakdown, "aria-hidden", "true");
        if (typeof options.renderInlineStatusMenus === "function") {
          options.renderInlineStatusMenus(null, infoEls);
        }
        setPrintDisabled(true);
        return;
      }

      showOrder();

      var money = typeof helpers.money === "function"
        ? helpers.money
        : function (value) { return String(value == null ? 0 : value); };
      var formatDateTimeNumeric = typeof helpers.formatDateTimeNumeric === "function"
        ? helpers.formatDateTimeNumeric
        : function () { return ""; };
      var formatDateTime = typeof helpers.formatDateTime === "function"
        ? helpers.formatDateTime
        : function () { return ""; };
      var formatScheduleText = typeof helpers.formatScheduleText === "function"
        ? helpers.formatScheduleText
        : function () { return ""; };
      var totalQty = typeof helpers.totalQty === "function"
        ? helpers.totalQty
        : function () { return 0; };
      var buildOrderDiscountSummary = typeof helpers.buildOrderDiscountSummary === "function"
        ? helpers.buildOrderDiscountSummary
        : function () { return { subtotalBeforeDiscount: 0, totalDiscount: 0, breakdown: [], orderDiscountTitles: [] }; };
      var renderOrderDiscountBreakdownHtml = typeof helpers.renderOrderDiscountBreakdownHtml === "function"
        ? helpers.renderOrderDiscountBreakdownHtml
        : function () { return ""; };
      var displayOrder = typeof helpers.getDisplayOrder === "function"
        ? (helpers.getDisplayOrder(order) || order)
        : order;

      setTextAll(infoEls.title, "ЗАКАЗ #" + String(order.id || "—"));
      setTextAll(infoEls.meta, formatDateTimeNumeric(order.created_at) || "—");
      setHiddenAll(infoEls.meta, false);
      setTextAll(infoEls.status, order.status_title || "—");
      if (typeof options.renderInlineStatusMenus === "function") {
        options.renderInlineStatusMenus(order, infoEls);
      }

      var clientName = order.customer_name || "—";
      var clientPhone = order.customer_phone || "—";
      infoEls.clientName.forEach(function (element) { setCustomerNameWithPhoto(element, clientName, order.customer_photo); });
      setTextAll(infoEls.clientPhone, clientPhone);

      var clientId = Number(order.customer_id || 0);
      var clientPhoneValue = String(order.customer_phone || "").trim();
      var canOpenClientTab = Boolean(options.enableClientLink) && (clientId > 0 || !!clientPhoneValue);
      infoEls.clientName.forEach(function (element) { setCustomerLink(element, order, canOpenClientTab); });
      infoEls.clientPhone.forEach(function (element) { window.AdminPhoneLinks.set(element, clientPhoneValue); });
      setAttrAll(infoEls.clientPhone, "data-action", null);
      setAttrAll(infoEls.clientPhone, "data-client-id", canOpenClientTab && clientId > 0 ? String(clientId) : null);
      setAttrAll(infoEls.clientPhone, "data-client-phone", canOpenClientTab ? clientPhoneValue : null);
      setAttrAll(infoEls.clientPhone, "data-client-name", canOpenClientTab ? String(clientName || "").trim() : null);

      var planDay=subscriptionDayView(displayOrder,money);
      setTextAll(infoEls.payMethod, planDay?.paymentLabel || order.payment_title || "—");
      infoEls.payIcon.forEach(function (el) {
        el.innerHTML = renderPaymentIconHtml(order);
      });

      var isDelivery = order.method_code === "delivery";
      var discountSummary = planDay ? planDay.discount : buildOrderDiscountSummary(displayOrder);
      var deliveryCost = discountSummary.subscriptionShipping ?? Number(displayOrder && displayOrder.delivery_cost || 0);
      setTextAll(infoEls.deliveryCost, money(deliveryCost));
      setHiddenAll(infoEls.deliveryRow, discountSummary.subscriptionShipping != null ? deliveryCost<=0 : !isDelivery);
      setTextAll(infoEls.total, money(planDay ? planDay.total : displayOrder && displayOrder.total_price || 0));
      var bonusSummary = typeof helpers.buildOrderBonusSummary === "function"
        ? (helpers.buildOrderBonusSummary(displayOrder) || buildFallbackBonusSummary(displayOrder))
        : buildFallbackBonusSummary(displayOrder);
      var bonusVisible = !!bonusSummary.visible;
      var bonusAmount = Number(bonusSummary.amount || 0);
      setTextAll(infoEls.bonusAmount, "+" + money(bonusAmount));
      setHiddenAll(infoEls.bonusRow, !bonusVisible);
      setHiddenAll(infoEls.bonusNote, !(bonusVisible && bonusSummary.blocked));
      toArray(infoEls.bonusAmount).forEach(function (el) {
        if (!el) return;
        el.classList.remove("order-summary-discount");
        el.classList.toggle("order-summary-bonus-blocked", bonusVisible && !!bonusSummary.blocked);
      });

      var changeFrom = Number(order.change_from || 0) || 0;
      var totalPrice = Number(displayOrder && displayOrder.total_price || 0) || 0;
      var hasChange = changeFrom > totalPrice;
      var changeAmount = hasChange ? changeFrom - totalPrice : 0;
      setTextAll(infoEls.changeFrom, money(changeFrom || 0));
      setTextAll(infoEls.changeAmount, money(changeAmount));
      setHiddenAll(infoEls.changeFromRow, !changeFrom);
      setHiddenAll(infoEls.changeAmountRow, !hasChange);

      var discountAmount = Number(discountSummary.totalDiscount || 0);
      var hasDiscount = discountAmount > 0;
      var promoCode = String(displayOrder && displayOrder.promo_code || "").trim();
      var hasPromoCode = !!promoCode;
      setTextAll(infoEls.subtotal, money(discountSummary.subtotalBeforeDiscount || 0));
      setTextAll(infoEls.discountAmount, "-" + money(discountAmount));
      setTextAll(infoEls.promoCode, promoCode || "—");
      setHiddenAll(infoEls.subtotalRow, !planDay && !hasDiscount);
      setHiddenAll(infoEls.discountRow, !hasDiscount);
      setHiddenAll(infoEls.promoCodeRow, !hasPromoCode);

      var hasBreakdown = hasDiscount && (
        (Array.isArray(discountSummary.breakdown) && discountSummary.breakdown.length > 0) ||
        (Array.isArray(discountSummary.orderDiscountTitles) && discountSummary.orderDiscountTitles.length > 0)
      );
      setHiddenAll(infoEls.discountInfoBtn, !hasBreakdown);
      setHtmlAll(infoEls.discountBreakdown, hasBreakdown ? renderOrderDiscountBreakdownHtml(discountSummary) : "");
      toArray(infoEls.discountBreakdown).forEach(function (el) {
        el.classList.remove("is-open");
        el.classList.add("hidden");
        el.setAttribute("aria-hidden", "true");
      });
      setAttrAll(infoEls.discountInfoBtn, "aria-expanded", "false");

      setTextAll(infoEls.deliveryQty, String(totalQty(planDay ? planDay.items : displayOrder && displayOrder.items || [])) + " шт.");
      setTextAll(infoEls.deliveryType, order.method_title || (order.method_code === "pickup" ? "Самовывоз" : "Доставка") || "—");
      setTextAll(infoEls.deliveryDatetime, formatDateTime(order.created_at) || "—");
      setTextAll(infoEls.deliveryAddressTitle, order.method_code === "pickup" ? "Адрес самовывоза" : "Адрес доставки");

      var zoneVisible = shouldShowDeliveryZone(order, showDeliveryZoneResolver);
      setTextAll(infoEls.deliveryZone, zoneVisible ? buildDeliveryZoneLabel(order) : "");
      setHiddenAll(infoEls.deliveryZoneRow, !zoneVisible);

      var intervalText = formatScheduleText(order, { includeTitle: false }) || String(order.time_option_title || "").trim();
      if ((order.status_code || order.statusCode) === 'preorder') intervalText = 'Предзаказ · ' + intervalText;
      setTextAll(infoEls.deliveryInterval, intervalText || "—");
      setHiddenAll(infoEls.deliveryIntervalRow, !intervalText);

      var urgent = Boolean(order.is_urgent || order.urgent || order.time_option_code === "urgent");
      setHiddenAll(infoEls.deliveryUrgent, !urgent);

      var address = String(order.address || order.delivery_address_normalized_display || "").trim();
      if (!address) {
        var streetAndHouse = [order.delivery_address_street, order.delivery_address_house]
          .map(function (part) { return String(part || "").trim(); })
          .filter(Boolean)
          .join(", ");
        address = [order.delivery_address_city, streetAndHouse]
          .map(function (part) { return String(part || "").trim(); })
          .filter(Boolean)
          .join(", ");
      }
      if (!address && order.pickup_store_address) {
        address = order.pickup_store_name
          ? order.pickup_store_name + ", " + order.pickup_store_address
          : order.pickup_store_address;
      }
      setTextAll(infoEls.deliveryAddress, address || "—");

      var addressComment = String(order.address_comment || "").trim();
      var orderComment = String(order.comment || "").trim();
      var addressCommentParts = treatOrderCommentAsAddressComment
        ? [addressComment, orderComment]
        : [addressComment];
      var effectiveAddressComment = addressCommentParts
        .filter(Boolean)
        .filter(function (value, index, list) {
          return list.indexOf(value) === index;
        })
        .join(" | ");
      setTextAll(infoEls.deliveryAddressCommentText, effectiveAddressComment);
      setHiddenAll(infoEls.deliveryAddressComment, !effectiveAddressComment);

      setTextAll(infoEls.orderCommentText, treatOrderCommentAsAddressComment ? "" : orderComment);
      setHiddenAll(infoEls.orderCommentBlock, treatOrderCommentAsAddressComment ? true : !orderComment);

      var refundState = getRefundState(order);
      var refundStateTitle = getRefundStateTitle(order);
      var refundedTotal = Number(order && order.refunded_total || 0) || 0;
      var refundableTotal = Number(order && order.refundable_total || 0) || 0;
      var isPaid = Number(order && order.is_paid || 0) === 1;
      var hasRefunds = refundedTotal > 0 || Number(order && order.refunds_count || 0) > 0;
      var displayItems = planDay ? planDay.items : Array.isArray(displayOrder && displayOrder.items) ? displayOrder.items : [];
      setTextAll(infoEls.refundBadge, refundStateTitle || "");
      setTextAll(infoEls.refundState, refundStateTitle || "—");
      setTextAll(infoEls.refundedTotal, refundedTotal > 0 ? ("-" + money(refundedTotal)) : "—");
      setTextAll(infoEls.refundableTotal, isPaid ? money(refundableTotal) : "—");
      setHtmlAll(infoEls.refundHistory, renderRefundHistoryHtml(order, money, formatDateTimeNumeric, helpers.itemsToHtml));
      setHiddenAll(infoEls.refundBadge, !refundStateTitle);
      setHiddenAll(infoEls.refundStateRow, !hasRefunds);
      setHiddenAll(infoEls.refundedTotalRow, !(refundedTotal > 0));
      setHiddenAll(infoEls.refundableTotalRow, !isPaid || !!planDay);
      setHiddenAll(infoEls.refundHistoryBlock, !hasRefunds);
      if (hasRefunds) {
        setHiddenAll(infoEls.changeFromRow, true);
        setHiddenAll(infoEls.changeAmountRow, true);
      }
      toArray(infoEls.refundBadge).forEach(function (el) {
        el.classList.toggle("is-partial", refundState === "partial");
        el.classList.toggle("is-full", refundState === "full");
      });

      var orderItemsToHtml = typeof helpers.orderItemsToHtml === "function"
        ? helpers.orderItemsToHtml
        : helpers.itemsToHtml;
      if (typeof orderItemsToHtml === "function") {
        setHtmlAll(
          infoEls.itemsList,
          displayItems.length
            ? (planDay ? planDay.line : "") + orderItemsToHtml(displayItems, displayOrder)
            : (hasRefunds
              ? '<div class="muted">\u0412\u0441\u0435 \u043f\u043e\u0437\u0438\u0446\u0438\u0438 \u0432\u043e\u0437\u0432\u0440\u0430\u0449\u0435\u043d\u044b.</div>'
              : '<div class="muted">-</div>')
        );
      }
      setPrintDisabled(!displayItems.length);

      if (typeof options.afterRender === "function") {
        options.afterRender(order, infoEls, displayOrder);
      }

      ensureOrderCatalogPhotos(displayItems).then(function (changed) {
        if (!changed || currentCatalogRenderGeneration !== catalogRenderGeneration) return;
        if (typeof orderItemsToHtml !== "function") return;
        setHtmlAll(
          infoEls.itemsList,
          displayItems.length
            ? (planDay ? planDay.line : "") + orderItemsToHtml(displayItems, displayOrder)
            : (hasRefunds
              ? '<div class="muted">\u0412\u0441\u0435 \u043f\u043e\u0437\u0438\u0446\u0438\u0438 \u0432\u043e\u0437\u0432\u0440\u0430\u0449\u0435\u043d\u044b.</div>'
              : '<div class="muted">-</div>')
        );
        if (typeof options.afterRender === "function") {
          options.afterRender(order, infoEls, displayOrder);
        }
      }).catch(function (error) {
        if (window.navigator && navigator.onLine === false) return;
        console.warn("Order catalog photo enrichment failed:", error);
      });
    }

    return {
      infoEls: infoEls,
      showEmpty: showEmpty,
      showOrder: showOrder,
      setOrder: setOrder
    };
  }

  function createDetailsOpener(options) {
    options = options || {};
    var pendingById = new Map();
    var openGeneration = 0;
    var activeContext = null;
    var contextStack = [];

    function open(orderId, context) {
      var id = Number(orderId || 0);
      if (!(id > 0)) return Promise.resolve(null);
      var requestGeneration = ++openGeneration;
      var nextContext = context && typeof context === "object" ? context : {};
      if (nextContext.nested === true && activeContext) contextStack.push(activeContext);
      else if (nextContext.nested !== true) contextStack.length = 0;
      activeContext = nextContext;

      var pending = Promise.resolve()
        .then(function () {
          if (typeof options.loadOrder !== "function") throw new Error("ORDER_DETAILS_LOADER_MISSING");
          return options.loadOrder(id, nextContext);
        })
        .then(function (order) {
          if (requestGeneration !== openGeneration) return null;
          if (!order || Number(order.id || 0) !== id) throw new Error("ORDER_DETAILS_NOT_FOUND");
          if (typeof options.openTab !== "function") throw new Error("ORDER_DETAILS_TAB_OPENER_MISSING");
          return Promise.resolve(options.openTab(order, id, nextContext)).then(function (tab) {
            if (requestGeneration !== openGeneration) return null;
            if (typeof options.afterOpen === "function") options.afterOpen(order, tab || null, nextContext);
            return tab || null;
          });
        })
        .catch(function (error) {
          if (requestGeneration !== openGeneration) return null;
          if (typeof options.onError === "function") options.onError(error, id);
          else console.error(error);
          return null;
        })
        .finally(function () {
          if (pendingById.get(id) === pending) pendingById.delete(id);
        });

      pendingById.set(id, pending);
      return pending;
    }

    function close(reason) {
      openGeneration += 1;
      var context = activeContext;
      activeContext = contextStack.length ? contextStack.pop() : null;
      if (typeof options.close === "function") {
        return Promise.resolve(options.close(reason || "back", context || {}));
      }
      if (context && typeof context.onBack === "function") {
        return Promise.resolve(context.onBack(reason || "back"));
      }
      return Promise.resolve();
    }

    function getContext() {
      return activeContext;
    }

    return { open: open, close: close, getContext: getContext };
  }

  function createStatusQueue(options) {
    if (options.saveBatch) {
      var entries=new Map(),active=null,timer=null,flushing=false,restoredScope=null,confirmedGuards=new Map();
      function snapshot(){return [...entries.values()].filter(entry=>entry.scope===options.scope()).map(entry=>({...entry,steps:entry.steps.slice()}));}
      var persistence=Promise.resolve();
      function persist(){var scope=options.storage(),data=snapshot();if(active)for(var entry of active.values()){if(entry.scope!==options.scope())continue;var next=data.find(item=>item.id===entry.id);if(next){next.retry={...entry};}else data.push({...entry});}persistence=persistence.catch(()=>{}).then(()=>scope?.set('pending',data));return persistence;}
      function applyPending(entry){
        options.apply(entry.latest,true);
        if(flushing || navigator.onLine===false || entry.retry || entries.size>100){
          options.onState(entry.id,'pending','Ожидает отправки',0);
        }
      }
      function schedule(retry = false){
        if(flushing)return;
        if(timer !== null){
          if(retry)return;
          clearTimeout(timer);
        }
        timer=null;
        if(retry)timer=setTimeout(()=>{timer=null;void flush();},20000);
        else void flush();
      }
      async function restore(){
        var scope=options.scope();if(restoredScope===scope)return;restoredScope=scope;
        var storage=options.storage();
        try{var saved=await storage?.get('pending');if(options.scope()!==scope)return;
          for(var entry of saved || []){if(entries.has(entry.id) || active?.get(entry.id)?.scope===scope)continue;entry.scope=scope;entry.visited_status_ids=entry.visited_status_ids || entry.steps.map(step=>step.status_id);entry.steps=entry.steps.slice(-1);if(entry.retry)entry.retry.scope=scope;entries.set(entry.id,entry);applyPending(entry);}
          if(entries.size)schedule();
        }catch(error){console.error('Status queue restore:',error);}
      }
      async function flush(){
        if(flushing)return;
        var scope=options.scope(),batch=snapshot().slice(0,100);if(!batch.length)return;
        if(navigator.onLine===false){schedule(true);return;}
        let retryLater=false;
        batch=batch.map(entry=>{if(!entry.retry){entries.delete(entry.id);return entry;}var retry=entry.retry,pending=entries.get(entry.id);delete pending.retry;pending.expected=Number(retry.latest.status_id);return retry;});
        flushing=true;active=new Map(batch.map(entry=>[entry.id,entry]));
        try{
          const request=options.saveBatch(batch.map(entry=>({order_id:entry.id,expected_status_id:entry.expected,steps:entry.steps,visited_status_ids:entry.visited_status_ids || []})));
          for(const item of batch){
            if(!entries.has(item.id))options.onState(item.id,'syncing','Сохраняем…',0);
          }
          var results=await request;
          if(options.scope()!==scope)return;
          for(var entry of batch){
            var result=results.find(item=>Number(item.order_id)===entry.id),next=entries.get(entry.id);
            active.delete(entry.id);
            if(result?.ok && result.data){
              var priorGuard=confirmedGuards.get(entry.id),oldMutations=new Set(priorGuard?.scope===scope ? priorGuard.oldMutations : []);
              if(priorGuard?.scope===scope && priorGuard.order.status_mutation_id)oldMutations.add(priorGuard.order.status_mutation_id);
              confirmedGuards.set(entry.id,{scope:scope,order:result.data,oldMutations:oldMutations});
              if(next){next.expected=Number(result.data.status_id);if(Number(next.latest.status_id)===next.expected){entries.delete(entry.id);options.apply(result.data,false);options.onState(entry.id,'saved','Сохранено',1200);}}
              else{options.apply(result.data,false);options.onState(entry.id,'saved','Сохранено',1200);}
            }else{
              try{
                var confirmed=await options.recover(entry.id);
                if(options.scope()!==scope)return;
                var newer=entries.get(entry.id);
                if(result?.error==='ORDER_STATUS_CONFLICT'){
                  confirmedGuards.delete(entry.id);
                  if(newer && Number(confirmed.status_id)!==Number(newer.latest.status_id)){
                    newer.expected=Number(confirmed.status_id);
                    continue;
                  }
                  entries.delete(entry.id);
                  options.apply(confirmed,false);
                  if(Number(confirmed.status_id)===Number((newer || entry).latest.status_id)){
                    options.onState(entry.id,'saved','Статус уже установлен',1200);
                  }else{
                    options.onState(entry.id,'error','Статус изменился. Показан актуальный статус, проверьте заказ.',0);
                  }
                  continue;
                }
                if(newer){newer.expected=Number(confirmed.status_id);}else options.apply(confirmed,false);
              }catch(error){console.error('Status recovery:',error);}
              if(options.scope()===scope)options.onState(entry.id,'error',result?.error==='SUBSCRIPTION_UNPAID'
                ? 'Сначала проведите оплату подписки'
                : 'Не сохранено: '+(result?.error || 'STATUS_FAILED'),0);
            }
          }
        }catch(error){
          retryLater=true;
          if(options.scope()===scope)for(var entry of batch){
            var next=entries.get(entry.id);
            if(next)entry={...next,retry:entry};
            entries.set(entry.id,entry);options.onState(entry.id,'error','Не отправлено. Повторим автоматически.',0);
          }
          console.error('Status batch:',error);
        }finally{
          active=null;
          if(options.scope()===scope){await persist().catch(error=>console.error('Status persistence:',error));}
          flushing=false;if(snapshot().length)schedule(retryLater && options.scope()===scope);
        }
      }
      return {
        restore:restore,flush:flush,
        isOwnMutation(order){
          const mutation=order?.status_mutation_id;
          if(!mutation)return false;
          const id=Number(order.id),scope=options.scope();
          const sending=active?.get(id),confirmed=confirmedGuards.get(id);
          return (sending?.scope===scope && sending.steps[0].mutation_id===mutation)
            || (confirmed?.scope===scope && (confirmed.order.status_mutation_id===mutation || confirmed.oldMutations.has(mutation)));
        },
        hasPendingChanges:()=>snapshot().length>0 || Boolean(active && [...active.values()].some(entry=>entry.scope===options.scope())),
        hasPending:id=>entries.get(Number(id))?.scope===options.scope() || active?.get(Number(id))?.scope===options.scope(),
        overlay:function(order){var id=Number(order?.id),entry=entries.get(id) || active?.get(id),guard=confirmedGuards.get(id);if(!entry || entry.scope!==options.scope()){if(!guard || guard.scope!==options.scope() || !guard.oldMutations.has(order?.status_mutation_id))return order;entry={latest:guard.order};}return {...order,status_id:entry.latest.status_id,status_title:entry.latest.status_title,status_code:entry.latest.status_code,status_color:entry.latest.status_color};},
        enqueue:function(previous,optimistic){return this.enqueueMany([{previous:previous,optimistic:optimistic}]);},
        enqueueMany:function(changes){
          var scope=options.scope();
          for(var change of changes){
            var previous=change.previous,optimistic=change.optimistic,id=Number(previous.id),entry=entries.get(id);
            if(!entry || entry.scope!==scope)entry={id:id,scope:scope,expected:Number(previous.status_id),steps:[],visited_status_ids:[],latest:previous};
            entry.visited_status_ids=[...new Set([...(entry.visited_status_ids || []),Number(optimistic.status_id)])];
            entry.steps=[{status_id:Number(optimistic.status_id),mutation_id:crypto.randomUUID()}];entry.latest=optimistic;
            if(Number(optimistic.status_id)===entry.expected && !active?.has(id) && !entry.retry){entries.delete(id);options.apply(optimistic,true);options.onState(id,'saved','Без изменений',1200);}
            else{entries.set(id,entry);applyPending(entry);}
          }
          if(!changes.length)return Promise.resolve();
          const saved=persist();
          schedule();
          return saved.catch(error=>{for(var change of changes)options.onState(Number(change.previous.id),'error','Не удалось сохранить очередь на устройстве',0);console.error(error);throw error;});
        }
      };
    }

    var pending=new Map();
    var mutations=new Map(),settled=new Map(),revision=0;
    function current(entry){return pending.get(entry.id)===entry && options.scope()===entry.scope;}
    function overlay(order) {
      var entry=pending.get(Number(order?.id));
      if(!entry || !current(entry)) {
        var guard=settled.get(Number(order?.id)),mutation=mutations.get(order?.status_mutation_id);
        if(!guard || guard.scope!==options.scope())return order;
        if(!mutation || mutation.revision>=guard.revision){guard.order=order;return order;}
        entry={latest:guard.order};
      }
      var result={...order};
      ['status_id','status_title','status_code','status_color'].forEach(function(key){result[key]=entry.latest[key];});
      return result;
    }
    async function drain(entry) {
      var job;
      try {
        while(entry.jobs.length && current(entry)) {
          job=entry.jobs.shift();
          var confirmed=await options.save(entry.id,job.statusId,job.mutationId);
          if(!confirmed || Number(confirmed.id)!==entry.id || Number(confirmed.status_id)!==job.statusId)throw new Error('ORDER_STATUS_RESPONSE_INVALID');
          entry.confirmed=confirmed;
          if(!current(entry))throw new Error('ORDER_STATUS_CONTEXT_CHANGED');
          if(!entry.jobs.length) {
            pending.delete(entry.id);
            settled.set(entry.id,{scope:entry.scope,revision:job.revision,order:confirmed});
            options.apply(confirmed,false);
            options.onState(entry.id,'saved','Сохранено',1200);
          }
          job.resolve(confirmed);job=null;
        }
        if(entry.jobs.length)throw new Error('ORDER_STATUS_CONTEXT_CHANGED');
      } catch(error) {
        if(current(entry)) {
          var restored=null;
          try{restored=await options.recover(entry.id);}catch(recoveryError){console.error('Order status recovery failed:',recoveryError);}
          if(current(entry)) {
            pending.delete(entry.id);
            if(restored && Number(restored.id)===entry.id)options.apply(restored,false);
            options.onState(entry.id,'error',restored?'Не сохранено. Статус обновлён с сервера.':'Не сохранено. Не удалось проверить статус.',0);
          }
        }
        if(job)job.reject(error);
        entry.jobs.forEach(function(queued){queued.reject(error);});entry.jobs=[];
      } finally {
        if(pending.get(entry.id)===entry)pending.delete(entry.id);
      }
    }
    return {overlay:overlay,enqueue:function(previous,optimistic) {
      var id=Number(previous.id),entry=pending.get(id);
      if(entry && !current(entry)){pending.delete(id);entry=null;}
      if(navigator.onLine===false){options.onState(id,'error','Нужен интернет',0);return Promise.reject(new Error('ORDER_STATUS_OFFLINE'));}
      var start=!entry;
      if(!entry){entry={id:id,scope:options.scope(),jobs:[],latest:previous};pending.set(id,entry);}
      entry.latest=optimistic;
      var mutationId=crypto.randomUUID(),jobRevision=++revision;
      mutations.set(mutationId,{revision:jobRevision});
      var promise=new Promise(function(resolve,reject){entry.jobs.push({statusId:Number(optimistic.status_id),mutationId:mutationId,revision:jobRevision,resolve:resolve,reject:reject});});
      options.onState(id,'syncing','Сохраняем…',0);
      options.apply(optimistic,true);
      if(start)void drain(entry);
      return promise;
    }};
  }

  function subscriptionDayView(order,money){
    const day=order?.subscription_day_pricing;
    if(!day || Number(order.refunded_total)>0 || Number(order.refunds_count)>0)return null;
    const items=(Array.isArray(order.items)?order.items:[]).filter(item=>item.type!=="subscription").map(item=>({...item,
      price:item.subscription_price,line_total:Math.round(item.subscription_price*item.qty*100)/100}));
    const breakdown=[];
    if(day.gross>day.subtotal)breakdown.push({title:"Скидка по подписке",amount:Math.round((day.gross-day.subtotal)*100)/100});
    if(day.redeem>0)breakdown.push({title:"Списано бонусов",amount:day.redeem});
    const line='<div class="order-summary-row">'+(day.gross>day.subtotal?'<del>'+escapeHtml(money(day.gross))+'</del> ':'')+
      'В подписке · '+escapeHtml(money(day.subtotal))+
      (Number(order.is_paid)?' · Оплачено подпиской':Number(order.subscription_day)===1?' · К оплате за подписку '+escapeHtml(money(order.total_price)):' · Ожидает оплаты подписки')+'</div>';
    const paymentLabel=Number(order.is_paid) ? "Подписка · "+money(day.total) :
      Number(order.subscription_day)>1 ? "Ожидает оплаты подписки" : null;
    return {items,line,paymentLabel,total:day.total,discount:{subtotalBeforeDiscount:Math.max(day.gross,day.subtotal),
      totalDiscount:Math.round((Math.max(0,day.gross-day.subtotal)+Number(day.redeem))*100)/100,
      breakdown,orderDiscountTitles:[],subscriptionShipping:day.shipping}};
  }

  window.SharedOrderPanel = {
    subscriptionDayView,
    getCustomerCardNode: getCustomerCardNode,
    requireCustomerCardAccess: requireCustomerCardAccess,
    setCustomerLink: setCustomerLink,
    buildCustomerNameHtml: buildCustomerNameHtml,
    buildCustomerPhotoHtml: buildCustomerPhotoHtml,
    setCustomerNameWithPhoto: setCustomerNameWithPhoto,
    openRowPopover: openRowPopover,
    closeRowPopover: closeRowPopover,
    isRowPopoverOpen: isRowPopoverOpen,
    createStatusQueue: createStatusQueue,
    ensureAdminAsset: ensureAdminAsset,
    bindTabsWheelScroll: bindTabsWheelScroll,
    buildOrderClientPhoneHtml: buildOrderClientPhoneHtml,
    buildOrderListRowInnerHtml: buildOrderListRowInnerHtml,
    buildOrderPaymentButtonHtml: buildOrderPaymentButtonHtml,
    buildOrderStageCycleButtonHtml: buildOrderStageCycleButtonHtml,
    renderTabs: renderTabs,
    renderOrderTimeIcon: renderOrderTimeIcon,
    shortAddressForList: shortAddressForList,
    createInfoRenderer: createInfoRenderer,
    createDetailsPage: createInfoRenderer,
    createDetailsOpener: createDetailsOpener
  };
})();


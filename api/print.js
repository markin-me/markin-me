const express = require("express");
const { buildOrderRefundState } = require("./helpers/orderRefunds");
const { annotateOrderPackaging, collectOrderPackagingItems } = require("./helpers/orderStock");

function renderPrintOptionDetails(item, escapeHtml, mergeVariantUnit, formatQtyUnitName) {
  const rows = [];
  const visit = (selection) => {
    const options = Array.isArray(selection?.options) ? selection.options
      : (Array.isArray(selection?.option_items) ? selection.option_items : []);
    for (const option of options) {
      const qty = Number(option?.qty ?? option?.quantity ?? 0);
      if (!(qty > 0) || Number(option.is_packaging) === 1) continue;
      const variant = mergeVariantUnit(option.variant_label || option.variantLabel, option.variant_unit || option.variantUnit);
      const title = String(option.title || option.product_name || option.name || '\u041e\u043f\u0446\u0438\u044f').trim();
      const text = variant ? `${qty > 1 ? qty + ' x ' : ''}${variant} ${title}` : `${qty} ${title}`;
      rows.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(text)}</div>`);
      const ingredients = Array.isArray(option.ingredients_display) ? option.ingredients_display : (option.ingredients || []);
      for (const ingredient of ingredients) {
        const quantity = Number(ingredient.qty ?? ingredient.quantity ?? 0);
        if (!(quantity > 0)) continue;
        const line = formatQtyUnitName(quantity, ingredient.unit_label || ingredient.unit || '', ingredient.name || '');
        if (line) rows.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
      }
      visit(option);
    }
  };
  visit(item);
  return rows.join('');
}

function createOrderPrintTemplateBuilder({ db, helpers }) {
  async function getStoreTimezone(tenantId, storeId) {
    let storeTimezone = "+0";
    if (storeId) {
      const [rows] = await db.query(
        "SELECT timezone FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1",
        [tenantId, storeId]
      );
      if (rows[0]?.timezone) {
        storeTimezone = rows[0].timezone;
      }
    }
    if (!storeTimezone || storeTimezone === "+0") {
      const [tenantRows] = await db.query(
        "SELECT timezone FROM ten_tenants WHERE id=? LIMIT 1",
        [tenantId]
      );
      if (tenantRows[0]?.timezone) {
        storeTimezone = tenantRows[0].timezone;
      }
    }
    return storeTimezone || "+0";
  }

  async function fetchRefundRecordsForOrder(tenantId, storeId, orderId, storeTimezone) {
    const ids=Array.isArray(orderId)?orderId:[orderId];
    if (!(Number(tenantId) > 0) || !(Number(storeId) > 0) || !ids.length || ids.some(id=>!(Number(id)>0))) return [];
    try {
      const [rows] = await db.query(
        `
        SELECT
          r.id AS refund_id,
          r.order_id,
          r.payment_id,
          r.payment_code,
          r.payment_title,
          r.payment_icon,
          r.items_total,
          r.delivery_amount,
          r.total_amount,
          r.comment,
          r.is_full,
          r.created_by_user_id,
          r.created_by_name,
          r.created_by_email,
          DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
          ri.id AS refund_item_id,
          ri.source_item_index,
          ri.refunded_qty,
          ri.unit_price,
          ri.line_amount,
          ri.item_snapshot
        FROM order_refunds r
        LEFT JOIN order_refund_items ri
          ON ri.tenant_id=r.tenant_id
         AND ri.store_id=r.store_id
         AND ri.refund_id=r.id
        WHERE r.tenant_id=? AND r.store_id=? AND r.order_id IN (${ids.map(()=>'?').join(',')})
        ORDER BY r.created_at DESC, r.id DESC, ri.id ASC
        `,
        [tenantId, storeId, ...ids]
      );

      const refunds = [];
      for (const row of rows) {
        const refundId = Number(row?.refund_id || 0);
        if (!(refundId > 0)) continue;
        let refund = refunds.find((item) => Number(item?.id || 0) === refundId) || null;
        if (!refund) {
          refund = {
            id: refundId,
            order_id: Number(row?.order_id || 0) || null,
            payment_id: Number(row?.payment_id || 0) || null,
            payment_code: row?.payment_code || null,
            payment_title: row?.payment_title || null,
            payment_icon: row?.payment_icon || null,
            items_total: Number(row?.items_total || 0) || 0,
            delivery_amount: Number(row?.delivery_amount || 0) || 0,
            total_amount: Number(row?.total_amount || 0) || 0,
            comment: row?.comment || null,
            is_full: Number(row?.is_full || 0) === 1 ? 1 : 0,
            created_by_user_id: Number(row?.created_by_user_id || 0) || null,
            created_by_name: row?.created_by_name || null,
            created_by_email: row?.created_by_email || null,
            created_at: storeTimezone
              ? helpers.utcToStoreDateTime(row?.created_at, storeTimezone)
              : row?.created_at,
            items: [],
          };
          refunds.push(refund);
        }

        const refundItemId = Number(row?.refund_item_id || 0);
        if (!(refundItemId > 0)) continue;
        let itemSnapshot = {};
        try {
          const parsed = row?.item_snapshot ? JSON.parse(row.item_snapshot) : {};
          if (parsed && typeof parsed === "object") itemSnapshot = parsed;
        } catch {}
        refund.items.push({
          id: refundItemId,
          source_item_index: Number(row?.source_item_index || 0),
          refunded_qty: Number(row?.refunded_qty || 0) || 0,
          unit_price: Number(row?.unit_price || 0) || 0,
          line_amount: Number(row?.line_amount || 0) || 0,
          item_snapshot: itemSnapshot,
        });
      }

      return refunds;
    } catch (err) {
      if (String(err?.code || "") === "ER_NO_SUCH_TABLE") return [];
      throw err;
    }
  }

  function hasOrderRefunds(order) {
    const refundedTotal = Number(order?.refunded_total || 0) || 0;
    const refundsCount = Number(order?.refunds_count || 0) || 0;
    return refundedTotal > 0 || refundsCount > 0;
  }

  function getDisplayOrder(order) {
    if (!order || !hasOrderRefunds(order)) return order;
    if (!order.remaining_order || typeof order.remaining_order !== "object") return order;
    return {
      ...order,
      ...order.remaining_order,
    };
  }

  async function buildOrderTemplateHtml(tenantId, storeId, orderId, options = {}) {
    const ids=Array.isArray(orderId)?orderId:[orderId];
    if (!(Number(tenantId) > 0) || !(Number(storeId) > 0) || !ids.length || ids.some(id=>!(Number(id)>0))) {
      return null;
    }
    const printData=options.printData;
    if(printData && (Number(printData.tenantId)!==Number(tenantId) || Number(printData.storeId)!==Number(storeId)))throw new Error('PRINT_SCOPE_CHANGED');

    const [orderRows] = printData ? [printData.orders.has(Number(orderId))?[structuredClone(printData.preparedOrders.get(Number(orderId)) || printData.orders.get(Number(orderId)))]:[]] : await db.query(
      `
      SELECT
        o.id, o.public_id,
        DATE_FORMAT(o.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
        o.customer_id, o.customer_name, o.customer_phone,
        o.address, o.comment, o.address_comment, o.cutlery_qty,
        o.change_from, o.total_price, o.delivery_cost,
        o.is_paid, o.payment_projection, o.manual_paid_at, o.online_payment_total, o.online_payment_required, o.online_payment_status,
        o.discount_amount, o.discounts_json, o.benefits_meta_json, o.items, o.promo_code,
        DATE_FORMAT(o.scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at,
        o.delivery_type_id, o.payment_id, o.time_option_id, o.status_id,
        o.pickup_store_id,

        s.code AS statusCode, s.title AS statusTitle,
        p.code AS paymentCode, p.title AS paymentTitle,
        m.code AS methodCode, m.title AS methodTitle,
        t.code AS timeOptionCode, t.title AS timeOptionTitle,
        c.telegram_user_id AS customerTelegramId,
        ps.name AS pickupStoreName, ps.address AS pickupStoreAddress,
        ca.comment AS address_comment_from_cust, ca.entrance AS address_entrance, ca.floor AS address_floor, ca.apartment AS address_apartment
      FROM order_orders o
      LEFT JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
      LEFT JOIN order_payments p ON p.tenant_id=o.tenant_id AND p.store_id=o.store_id AND p.id=o.payment_id
      LEFT JOIN order_delivery_types m ON m.tenant_id=o.tenant_id AND m.store_id=o.store_id AND m.id=o.delivery_type_id
      LEFT JOIN order_time_options t ON t.tenant_id=o.tenant_id AND t.store_id=o.store_id AND t.id=o.time_option_id
      LEFT JOIN cust_customers c ON c.tenant_id=o.tenant_id AND c.store_id=o.store_id AND c.id=o.customer_id
      LEFT JOIN ten_stores ps ON ps.tenant_id=o.tenant_id AND ps.id=o.pickup_store_id
      LEFT JOIN cust_customer_addresses ca ON ca.tenant_id=o.tenant_id AND ca.id=o.delivery_address_id AND ca.is_active=1
      WHERE o.tenant_id=? AND o.store_id=? AND o.id IN (${ids.map(()=>'?').join(',')})
      `,
      [tenantId, storeId, ...ids]
    );

    if(Array.isArray(orderId)){
      const orders=new Map(orderRows.map(order=>[Number(order.id),order]));
      if(ids.some(id=>!orders.has(Number(id))))throw new Error('ORDER_NOT_FOUND');
      const storeTimezone=await getStoreTimezone(tenantId,storeId);
      const refunds=await fetchRefundRecordsForOrder(tenantId,storeId,ids,storeTimezone);
      const refundsByOrder=new Map();
      for(const refund of refunds){const id=Number(refund.order_id);if(!refundsByOrder.has(id))refundsByOrder.set(id,[]);refundsByOrder.get(id).push(refund);}
      const templateIds=options.templateIds || [];
      if(!templateIds.length)throw new Error('BAD_PRINT_SELECTION');
      const [templates]=await db.query(`SELECT id,document_type,template_html FROM print_templates WHERE tenant_id=? AND is_active=1 AND id IN (${templateIds.map(()=>'?').join(',')})`,[tenantId,...templateIds]);
      const zoneProducts=new Map();
      for(const product of options.productZones || []){const zone=Number(product.production_zone_id);if(!zoneProducts.has(zone))zoneProducts.set(zone,new Set());zoneProducts.get(zone).add(Number(product.id));}
      return {tenantId,storeId,orders,preparedOrders:new Map(),storeTimezone,refundsByOrder,templates:new Map(templates.map(template=>[Number(template.id),template])),zoneProducts};
    }

    if (!orderRows.length) {
      return null;
    }

    const order = orderRows[0];
    const storeTimezone = printData ? printData.storeTimezone : await getStoreTimezone(tenantId, storeId);

    if(!printData?.preparedOrders.has(Number(orderId))){
    let items = [];
    try {
      const parsed = order.items ? JSON.parse(order.items) : [];
      if (Array.isArray(parsed)) items = parsed;
    } catch {}

    let discountsJson = [];
    try {
      const parsed = order.discounts_json ? JSON.parse(order.discounts_json) : [];
      if (Array.isArray(parsed)) discountsJson = parsed;
    } catch {}

    order.items = items;
    await annotateOrderPackaging(db, tenantId, order.items);
    order.discounts_json = discountsJson;
    order.created_at = helpers.utcToStoreDateTime(order.created_at, storeTimezone) || order.created_at;
    order.scheduled_at = normalizeScheduledAtForPrint(order, storeTimezone) || order.scheduled_at;
    order.address_comment = (order.address_comment && String(order.address_comment).trim())
      ? order.address_comment
      : (order.address_comment_from_cust && String(order.address_comment_from_cust).trim())
        ? order.address_comment_from_cust
        : null;
    order.payment_title = order.paymentTitle ?? null;
    order.payment_code = order.paymentCode ?? null;
    order.method_title = order.methodTitle ?? null;
    order.method_code = order.methodCode ?? null;
    order.time_option_title = order.timeOptionTitle ?? null;
    order.time_option_code = order.timeOptionCode ?? null;
    order.pickup_store_name = order.pickupStoreName ?? null;
    order.pickup_store_address = order.pickupStoreAddress ?? null;
    Object.assign(
      order,
      buildOrderRefundState(
        order,
        printData ? structuredClone(printData.refundsByOrder.get(Number(orderId)) || []) : await fetchRefundRecordsForOrder(tenantId, storeId, orderId, storeTimezone)
      )
    );
    if(printData)printData.preparedOrders.set(Number(orderId),structuredClone(order));
    }

    if (options.dataOnly) return { order, storeTimezone };
    const [templates] = printData ? [[printData.templates.get(Number(options.templateId))].filter(Boolean)] : await db.query(`SELECT id, document_type, template_html FROM print_templates
      WHERE tenant_id=? AND is_active=1 AND ${options.templateId ? 'id=?' : "document_type='receipt'"} ORDER BY id LIMIT 1`,
      [tenantId, ...(options.templateId ? [options.templateId] : [])]);
    const template = templates[0];
    if (!template?.template_html) throw new Error("PRINT_TEMPLATE_NOT_CONFIGURED");
    if (options.zoneId && ['assembly','label'].includes(template.document_type)) {
      let allowed=printData?.zoneProducts.get(Number(options.zoneId));
      if(!printData){
        const [products] = await db.query('SELECT id FROM prod_products WHERE tenant_id=? AND production_zone_id=?', [tenantId, options.zoneId]);
        allowed=new Set(products.map(product=>Number(product.id)));
      }
      if(!allowed)allowed=new Set();
      order.items = getDisplayOrder(order).items.flatMap(item => {
        if (item.type === 'combo') { const selections=(item.selections || []).filter(selection => allowed.has(Number(selection.product_id))); return selections.length ? [{...item,selections}] : []; }
        return allowed.has(Number(item.product_id)) ? [item] : [];
      });
      delete order.remaining_order;
      if (!order.items.length) return null;
    }
    if (template.document_type === 'delivery' && order.method_code !== 'delivery') return null;
    const rendered=generateReceiptHtmlForOrder(order, storeTimezone, template.template_html, { ...options, documentType: template.document_type });
    const statusCode=String(order.statusCode || '').trim().toLowerCase();
    if(options.individualPrint && ['delivered','canceled','cancelled'].includes(statusCode)){
      const canceled=statusCode!=='delivered';
      const text=!canceled?'ВЫПОЛНЕН · ПОВТОРНАЯ ПЕЧАТЬ':template.document_type==='delivery'?'ОТМЕНЁН · НЕ ДОСТАВЛЯТЬ':['assembly','label'].includes(template.document_type)?'ОТМЕНЁН · НЕ ГОТОВИТЬ':'ЗАКАЗ ОТМЕНЁН';
      const badge=`<div style="text-align:center;font-weight:bold;font-size:${template.document_type==='label'?'7pt':'13px'};border-bottom:1px solid #000;padding-bottom:1mm;margin-bottom:1mm">${escapeHtml(text)}</div>`;
      const mark=html=>String(html).replace(/<body\b[^>]*>/i,tag=>tag+badge);
      return Array.isArray(rendered)?rendered.map(part=>({...part,html:mark(part.html)})):mark(rendered);
    }
    return rendered;
  }

  async function getActivePrintTemplateHtml(tenantId, documentType) {
    const [rows] = await db.query(
      `SELECT template_html
       FROM print_templates
       WHERE tenant_id=? AND document_type=? AND is_active=1
       ORDER BY id ASC
       LIMIT 1`,
      [tenantId, documentType]
    );
    const html = String(rows[0]?.template_html || "").trim();
    return html || null;
  }

  function parseLocalDate(value) {
    if (!value) return null;
    const raw = String(value).trim();
    const match = raw.match(
      /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/
    );
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6] || 0);
      const date = new Date(year, month - 1, day, hour, minute, second, 0);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    const fallback = new Date(raw.replace(" ", "T"));
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  function formatTime(value) {
    const date = parseLocalDate(value);
    if (!date) return "";
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
  }

  function formatDateTime(value) {
    const date = parseLocalDate(value);
    if (!date) return "";
    const day = String(date.getDate()).padStart(2, "0");
    const month = date.getMonth();
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    const monthNames = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
    return `${day} ${monthNames[month]} ${year}, ${hours}:${minutes}`;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  const moneyFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
  function money(value) {
    const numeric = Number(value || 0);
    return moneyFmt.format(Number.isFinite(numeric) ? numeric : 0) + " ₽";
  }

  function getStoreDateNow(timezone) {
    const now = new Date();
    const localOffsetMinutes = -now.getTimezoneOffset();
    const storeOffsetMinutes = helpers.parseTimezoneOffsetToMinutes(timezone ?? "+0");
    const shiftMinutes = storeOffsetMinutes - localOffsetMinutes;
    return new Date(now.getTime() + shiftMinutes * 60 * 1000);
  }

  function toDateKey(date) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function formatScheduleText(order, timezone, { includeTitle = true } = {}) {
    if (!order) return "";
    const title = String(order.time_option_title || "").trim();
    const scheduledAt = order.scheduled_at;
    if (!scheduledAt) return includeTitle ? title : "";

    const date = parseLocalDate(scheduledAt);
    if (!date) return includeTitle ? title : "";

    const code = String(order.time_option_code || "").trim();
    const storeNow = getStoreDateNow(timezone ?? "+0");
    const isToday = toDateKey(date) === toDateKey(storeNow);
    const showDate = code === "on_date" ? true : code === "at_time" ? false : !isToday;
    const valueText = showDate ? formatDateTime(scheduledAt) : formatTime(scheduledAt);
    if (!valueText) return includeTitle ? title : "";
    if (includeTitle && title) return `${title}: ${valueText}`;
    return valueText;
  }

  function normalizeScheduledAtForPrint(order, timezone) {
    if (!order) return "";
    const rawValue = String(order.scheduled_at || "").trim();
    if (!rawValue) return "";

    const optionCode = String(order.time_option_code || "").trim().toLowerCase();
    if (optionCode !== "at_time") return rawValue;

    const created = parseLocalDate(order.created_at);
    const scheduledRaw = parseLocalDate(rawValue);
    if (!created || !scheduledRaw) return rawValue;

    const diffRawMinutes = Math.round((scheduledRaw.getTime() - created.getTime()) / 60000);
    if (diffRawMinutes >= -30) return rawValue;

    const shiftedValue = helpers.utcToStoreDateTime(rawValue, timezone ?? "+0");
    if (!shiftedValue || shiftedValue === rawValue) return rawValue;
    const scheduledShifted = parseLocalDate(shiftedValue);
    if (!scheduledShifted) return rawValue;

    const diffShiftedMinutes = Math.round((scheduledShifted.getTime() - created.getTime()) / 60000);
    if (diffShiftedMinutes >= -30) {
      return shiftedValue;
    }
    return rawValue;
  }

  function roundMoney(value) {
    const numeric = Number(value || 0);
    if (!Number.isFinite(numeric)) return 0;
    return Math.round(numeric * 100) / 100;
  }

  function getOrderItemLineTotal(item) {
    const lineTotal = Number(item?.line_total ?? item?.total ?? item?.total_price);
    if (Number.isFinite(lineTotal)) return roundMoney(lineTotal);
    const unitPrice = Number(item?.price || 0);
    const qty = Math.max(0, Number(item?.qty || item?.quantity || 0));
    return roundMoney(unitPrice * qty);
  }

  function parseOrderDiscountsJson(order) {
    const raw = order?.discounts_json;
    if (Array.isArray(raw)) return raw;
    if (!raw) return [];
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function parseOrderBenefitsMeta(order) {
    const raw = order?.benefits_meta || order?.benefits_meta_json;
    if (!raw) return {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function buildOrderBonusSummary(order) {
    const meta = parseOrderBenefitsMeta(order);
    const accrualAmount = roundMoney(Math.max(0, Number(meta?.bonus_accrual_amount || 0)));
    const blocked = meta?.bonus_accrual_blocked_by_redeem === true
      || meta?.bonus_accrual_blocked_by_redeem === "true"
      || Number(meta?.bonus_accrual_blocked_by_redeem || 0) === 1;
    if (accrualAmount > 0 || blocked) {
      return { visible: true, amount: accrualAmount, blocked };
    }
    return { visible: false, amount: 0, blocked: false };
  }

  function normalizeOrderDiscountBreakdownSourceKind(entry) {
    const raw = String(entry?.source_kind ?? entry?.sourceKind ?? entry?.source ?? entry?.kind ?? "").trim().toLowerCase();
    if (raw === "promo_code" || raw === "reward_promo") return "promo_code";
    if (raw === "reward_discount" || raw === "discount") return "discount";
    const key = String(entry?.key || "").trim().toLowerCase();
    if (key.startsWith("promo_")) return "promo_code";
    if (key.startsWith("discount_")) return "discount";
    return null;
  }

  function buildOrderStoredDiscountBreakdown(order) {
    const fallbackPromoCode = String(order?.promo_code || "").trim() || null;
    return parseOrderDiscountsJson(order)
      .map((entry) => {
        const sourceKind = normalizeOrderDiscountBreakdownSourceKind(entry);
        const promoCode = sourceKind === "promo_code"
          ? (String(entry?.promo_code || entry?.code || "").trim() || fallbackPromoCode)
          : null;
        return {
          key: String(entry?.key || "").trim() || null,
          title: String(entry?.title || entry?.name || "Скидка").trim() || "Скидка",
          amount: roundMoney(Number(entry?.discount_amount ?? entry?.amount ?? 0)),
          sourceKind,
          promoCode,
        };
      })
      .filter((entry) => Number(entry.amount || 0) > 0);
  }

  function buildOrderDiscountBreakdownFingerprint(entry) {
    const key = String(entry?.key || "").trim().toLowerCase();
    if (key) return `key:${key}`;
    const sourceKind = String(entry?.sourceKind || entry?.source_kind || "").trim().toLowerCase();
    const title = String(entry?.title || "").trim().toLowerCase();
    const promoCode = String(entry?.promoCode || entry?.promo_code || "").trim().toUpperCase();
    return `row:${sourceKind}:${title}:${promoCode}`;
  }

  function mergeOrderDiscountBreakdownEntries(...lists) {
    const merged = [];
    const seen = new Set();
    lists.forEach((list) => {
      (Array.isArray(list) ? list : []).forEach((entry) => {
        const amount = roundMoney(Number(entry?.amount || 0));
        if (!(amount > 0)) return;
        const normalized = {
          key: String(entry?.key || "").trim() || null,
          title: String(entry?.title || "Скидка").trim() || "Скидка",
          amount,
          sourceKind: normalizeOrderDiscountBreakdownSourceKind(entry),
          promoCode: String(entry?.promoCode || entry?.promo_code || "").trim().toUpperCase() || null,
        };
        const fingerprint = buildOrderDiscountBreakdownFingerprint(normalized);
        if (seen.has(fingerprint)) return;
        seen.add(fingerprint);
        merged.push(normalized);
      });
    });
    return merged;
  }

  function appendOrderOtherDiscountEntryIfNeeded(entries, totalDiscount) {
    const targetTotal = roundMoney(Math.max(0, Number(totalDiscount || 0)));
    const normalizedEntries = Array.isArray(entries) ? entries.slice() : [];
    const breakdownTotal = roundMoney(
      normalizedEntries.reduce((sum, entry) => sum + Number(entry?.amount || 0), 0)
    );
    const otherDiscount = roundMoney(Math.max(0, targetTotal - breakdownTotal));
    if (otherDiscount > 0) {
      normalizedEntries.push({
        key: "other_discount",
        title: "Прочие скидки",
        amount: otherDiscount,
        sourceKind: null,
        promoCode: null,
      });
    }
    return normalizedEntries;
  }

  function hasStructuredStoredOrderDiscountBreakdown(rows) {
    return (Array.isArray(rows) ? rows : []).some((entry) => {
      const key = String(entry?.key || "").trim();
      const sourceKind = String(entry?.sourceKind || entry?.source_kind || "").trim();
      const promoCode = String(entry?.promoCode || entry?.promo_code || "").trim();
      return Boolean(key || sourceKind || promoCode);
    });
  }

  function formatOrderDiscountBreakdownTitle(entry) {
    const title = String(entry?.title || "Скидка").trim() || "Скидка";
    const promoCode = String(entry?.promoCode || "").trim();
    if (!promoCode) return title;
    return `${title} (${promoCode})`;
  }

  function isGiftRewardOrderItem(item) {
    return Number(item?.is_gift_reward || 0) === 1;
  }

  function isAutoAddItem(item) {
    if (Number(item?.auto_add || 0) === 1) return true;
    const name = String(item?.product_name || item?.name || "").trim().toLowerCase();
    return name === "приборы";
  }

  function buildOrderDiscountSummary(order) {
    const orderTotal = roundMoney(Number(order?.total_price || 0));
    const deliveryCost = roundMoney(Number(order?.delivery_cost || 0));
    const items = Array.isArray(order?.items) ? order.items : [];
    const storedBreakdown = buildOrderStoredDiscountBreakdown(order);

    let itemsTotalAfterItemDiscounts = 0;
    let comboDiscount = 0;
    let productDiscount = 0;
    let autoAddDiscount = 0;

    items.forEach((item) => {
      if (isGiftRewardOrderItem(item)) {
        itemsTotalAfterItemDiscounts += getOrderItemLineTotal(item);
        return;
      }
      const lineTotal = getOrderItemLineTotal(item);
      itemsTotalAfterItemDiscounts += lineTotal;

      let originalLineTotal = lineTotal;
      const comboOldLineTotal = Number(item?.old_line_total || 0);
      const discountOriginalLineTotal = Number(item?.discount?.original_line_total || 0);
      const oldPrice = Number(item?.old_price || 0);
      const qty = Math.max(0, Number(item?.qty || item?.quantity || 0));
      const oldPriceLineTotal = oldPrice > 0 ? roundMoney(oldPrice * qty) : 0;

      if (String(item?.type || "") === "combo" && comboOldLineTotal > lineTotal) {
        originalLineTotal = comboOldLineTotal;
      } else if (discountOriginalLineTotal > lineTotal) {
        originalLineTotal = discountOriginalLineTotal;
      } else if (oldPriceLineTotal > lineTotal) {
        originalLineTotal = oldPriceLineTotal;
      }

      const lineDiscount = roundMoney(Math.max(0, originalLineTotal - lineTotal));
      if (!(lineDiscount > 0)) return;

      if (String(item?.type || "") === "combo") {
        comboDiscount += lineDiscount;
      } else if (isAutoAddItem(item)) {
        autoAddDiscount += lineDiscount;
      } else {
        productDiscount += lineDiscount;
      }
    });

    comboDiscount = roundMoney(comboDiscount);
    productDiscount = roundMoney(productDiscount);
    autoAddDiscount = roundMoney(autoAddDiscount);

    const itemsPayableAfterAllDiscounts = roundMoney(Math.max(0, orderTotal - deliveryCost));
    const storedDiscount = roundMoney(Math.max(0, Number(order?.discount_amount || 0)));
    const itemLevelSummary = {
      totalDiscount: roundMoney(comboDiscount + productDiscount + autoAddDiscount),
      breakdown: [
        { key: "combo_discount", title: "Комбо", amount: comboDiscount },
        { key: "product_discount", title: "Товарные скидки", amount: productDiscount },
        { key: "auto_add_discount", title: "Автодобавление", amount: autoAddDiscount },
      ].filter((entry) => Number(entry.amount || 0) > 0),
    };

    if (storedBreakdown.length > 0) {
      const storedStructured = hasStructuredStoredOrderDiscountBreakdown(storedBreakdown);
      const storedBreakdownTotal = roundMoney(
        storedBreakdown.reduce((sum, entry) => sum + Number(entry?.amount || 0), 0)
      );
      const baseTotalDiscount = roundMoney(Math.max(storedDiscount, storedBreakdownTotal));
      let breakdown;
      if (storedStructured) {
        breakdown = storedBreakdown.slice();
      } else if (storedBreakdown.length === 1) {
        const orderLevelTotal = roundMoney(Math.max(0, baseTotalDiscount - itemLevelSummary.totalDiscount));
        const adjustedStoredBreakdown = orderLevelTotal > 0
          ? [{ ...storedBreakdown[0], amount: orderLevelTotal }]
          : [];
        breakdown = mergeOrderDiscountBreakdownEntries(adjustedStoredBreakdown, itemLevelSummary.breakdown);
      } else {
        breakdown = storedBreakdown.slice();
      }
      const breakdownTotal = roundMoney(
        breakdown.reduce((sum, entry) => sum + Number(entry?.amount || 0), 0)
      );
      const totalDiscount = roundMoney(Math.max(baseTotalDiscount, breakdownTotal));
      breakdown = appendOrderOtherDiscountEntryIfNeeded(breakdown, totalDiscount);
      return {
        subtotalBeforeDiscount: roundMoney(itemsPayableAfterAllDiscounts + totalDiscount),
        totalDiscount,
        breakdown,
        orderDiscountTitles: [],
      };
    }

    const customerOrderDiscount = roundMoney(Math.max(0, itemsTotalAfterItemDiscounts - itemsPayableAfterAllDiscounts));
    const calculatedDiscount = roundMoney(itemLevelSummary.totalDiscount + customerOrderDiscount);
    const totalDiscount = storedDiscount > calculatedDiscount ? storedDiscount : calculatedDiscount;
    const subtotalBeforeDiscount = roundMoney(itemsPayableAfterAllDiscounts + totalDiscount);

    let breakdown = mergeOrderDiscountBreakdownEntries(
      itemLevelSummary.breakdown,
      customerOrderDiscount > 0
        ? [{ key: "customer_discount", title: "Клиентская скидка", amount: customerOrderDiscount }]
        : []
    );
    breakdown = appendOrderOtherDiscountEntryIfNeeded(breakdown, totalDiscount);
    const orderDiscountTitles = [];

    return {
      subtotalBeforeDiscount,
      totalDiscount,
      breakdown,
      orderDiscountTitles,
    };
  }

  function resolveTemplatePath(source, path) {
    return String(path || "").split(".").reduce((value, key) => {
      if (value == null) return "";
      return value[key];
    }, source);
  }

  function renderPrintTemplate(templateHtml, data, rawKeys = new Set()) {
    return String(templateHtml || "").replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, key) => {
      const value = resolveTemplatePath(data, key);
      if (value == null) return "";
      return rawKeys.has(key) || key.endsWith("_html") ? String(value) : escapeHtml(value);
    });
  }

  function generateReceiptHtmlForOrder(order, storeTimezone, templateHtml = "", options = {}) {
    const receiptOrder = getDisplayOrder(order) || order;
    const hasRefunds = hasOrderRefunds(order);
    const createdAtStr = String(receiptOrder.created_at || "").replace(" ", "T");
    const date = new Date(createdAtStr);

    const day = String(date.getDate()).padStart(2, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    const dateStr = `${day}.${month}.${year}, ${hours}:${minutes}`;

    const methodTitle = receiptOrder.method_title || (receiptOrder.method_code === "pickup" ? "Самовывоз" : "Доставка");
    let address = receiptOrder.address;
    if (!address && receiptOrder.pickup_store_address) {
      address = receiptOrder.pickup_store_name
        ? `${receiptOrder.pickup_store_name}, ${receiptOrder.pickup_store_address}`
        : receiptOrder.pickup_store_address;
    }
    const isUrgent = receiptOrder.is_urgent || receiptOrder.urgent || receiptOrder.time_option_code === "urgent";
    const total = parseFloat(receiptOrder.total_price || receiptOrder.total || 0);
    const deliveryCost = Number(receiptOrder.delivery_cost || 0);
    const changeFromRaw = receiptOrder.change_from;
    const changeFrom = Number.isFinite(Number(changeFromRaw)) ? Number(changeFromRaw) : 0;
    const paymentTitle = receiptOrder.payment_method_title || receiptOrder.payment_title || "";
    const changeAmount = Math.max(0, changeFrom - total);
    const showChange = !hasRefunds && changeAmount > 0;
    const scheduleText = formatScheduleText(receiptOrder, storeTimezone, { includeTitle: true });

    function receiptTotalStr(value) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return "";
      if (numeric === 0) return "";
      return Math.round(numeric) === numeric ? String(Math.round(numeric)) : numeric.toFixed(2);
    }

    const sourceItems = options.items || receiptOrder.items;
    const receiptItems = Array.isArray(sourceItems)
      ? sourceItems.slice().sort((a, b) => {
          const aAuto = isAutoAddItem(a);
          const bAuto = isAutoAddItem(b);
          if (aAuto && !bAuto) return 1;
          if (!aAuto && bAuto) return -1;
          return 0;
        })
      : [];

    const comboItems = receiptItems.filter((item) => String(item?.type || "") === "combo");
    const productItems = receiptItems.filter((item) => String(item?.type || "") !== "combo");
    const itemGroups = [];
    if (comboItems.length) itemGroups.push({ key: "combo", title: "КОМБО", items: comboItems });
    if (productItems.length) itemGroups.push({ key: "product", title: "ТОВАРЫ", items: productItems });

    function mergeVariantUnit(label, unit) {
      const cleanLabel = String(label || "").trim();
      const cleanUnit = String(unit || "").trim();
      if (!cleanLabel) return cleanUnit;
      if (!cleanUnit) return cleanLabel;
      const escapedUnit = cleanUnit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const measureMatch = cleanLabel.match(new RegExp(`^\\s*([\\d.,]+\\s*${escapedUnit})(?:\\b|\\s|$)`, "i"));
      if (measureMatch && String(measureMatch[1] || "").trim()) {
        return String(measureMatch[1] || "").trim();
      }
      const labelLower = cleanLabel.toLowerCase();
      const unitLower = cleanUnit.toLowerCase();
      if (labelLower.endsWith(` ${unitLower}`) || labelLower === unitLower) return cleanLabel;
      return `${cleanLabel} ${cleanUnit}`.trim();
    }

    function normalizeVariantUnitLabel(unitRaw) {
      const raw = String(unitRaw || "").trim();
      if (!raw) return "";
      const key = raw.toLowerCase();
      const dict = {
        "штук": "шт",
        "штука": "шт",
        "шт": "шт",
        "грамм": "г",
        "грамма": "г",
        "гр": "г",
        "г": "г",
        "килограмм": "кг",
        "килограмма": "кг",
        "кг": "кг",
        "миллилитр": "мл",
        "миллилитра": "мл",
        "мл": "мл",
        "литр": "л",
        "литра": "л",
        "л": "л",
      };
      return dict[key] || raw;
    }

    function extractVariantUnitFromGroupTitle(groupTitleRaw) {
      const groupTitle = String(groupTitleRaw || "").trim();
      if (!groupTitle) return "";
      const match = groupTitle.match(/\(([^)]+)\)\s*$/);
      if (!match) return "";
      return normalizeVariantUnitLabel(String(match[1] || "").trim());
    }

    function formatQtyUnitName(qtyRaw, unitRaw, nameRaw) {
      const qtyNum = Number(qtyRaw);
      const qtyText = Number.isFinite(qtyNum)
        ? String(Number.isInteger(qtyNum) ? qtyNum : Number(qtyNum.toFixed(3)))
        : String(qtyRaw ?? "").trim();
      const unitText = String(unitRaw || "").trim();
      const nameText = String(nameRaw || "").trim();
      return [qtyText, unitText, nameText].filter(Boolean).join(" ").trim();
    }

    function renderLinePrice(item, fallbackTotal = 0) {
      if (Number(item?.is_gift_reward || 0) === 1) {
        return "0";
      }
      const lineTotal = Number(item?.line_total ?? item?.total ?? item?.total_price ?? fallbackTotal);
      const oldLineTotal = Number(item?.old_line_total || item?.discount?.original_line_total || 0);
      const showOldPrice = oldLineTotal > lineTotal;
      return showOldPrice
        ? `<span class="receipt-old-price">${receiptTotalStr(oldLineTotal)}</span>${receiptTotalStr(lineTotal)}`
        : receiptTotalStr(lineTotal);
    }

    function assemblyRow(name, composition, qty) {
      const details = composition.replace(/receipt-composition-item--sub/g, 'sub').replace(/receipt-composition-item--group/g, 'group').replace(/receipt-composition-item/g, 'detail');
      return `<tr><td class="check"><span class="box"></span></td><td><b>${name}</b>${details}</td><td class="qty">${escapeHtml(qty)}</td></tr>`;
    }
    function renderComboItem(item, assembly = false) {
      const name = escapeHtml(item?.name || item?.combo_title || "Комбо");
      const qty = Math.max(1, Number(item?.quantity || item?.qty || 1));
      const qtyStr = `${qty} x`;
      const priceStr = renderLinePrice(item, 0);
      const selections = Array.isArray(item?.selections) ? item.selections : [];
      const compositionLines = [];

      selections.forEach((sel) => {
        const productName = String(sel?.product_name || "").trim() || "Товар";
        const variantHead = mergeVariantUnit(sel?.variant_label, sel?.variant_unit);
        const primaryLine = [variantHead, productName].filter(Boolean).join(" ").trim();
        if (primaryLine) {
          compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--group">1 x ${escapeHtml(primaryLine)}</div>`);
        }

        const ingredientsDisplay = Array.isArray(sel?.ingredients_display) ? sel.ingredients_display : [];
        ingredientsDisplay.forEach((ing) => {
          const ingQty = ing?.qty ?? ing?.quantity;
          const ingNumQty = Number(ingQty);
          if (!Number.isFinite(ingNumQty) || ingNumQty <= 0) return;
          const line = formatQtyUnitName(ingQty, ing?.unit, ing?.name);
          if (!line) return;
          compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
        });
        compositionLines.push(renderPrintOptionDetails(sel, escapeHtml, mergeVariantUnit, formatQtyUnitName));
      });

      const compositionHtml = compositionLines.length
        ? `<div class="receipt-composition">${compositionLines.join("")}</div>`
        : "";

      if (assembly) return assemblyRow(name, compositionHtml, qty);
      return `
        <div class="receipt-item">
          <div class="receipt-item-row">
            <span class="receipt-item-qty">${escapeHtml(qtyStr)}</span>
            <span class="receipt-item-name">${name}</span>
            ${priceStr ? `<span class="receipt-item-price">${priceStr}</span>` : ""}
          </div>
          ${compositionHtml}
        </div>
      `;
    }

    function renderProductItem(item, assembly = false) {
      const rawName = String(item?.product_name || item?.name || "Товар").trim() || "Товар";
      const qty = Math.max(1, Number(item?.quantity || item?.qty || 1));
      const basePrice = parseFloat(item?.price || 0);
      const qtyStr = `${qty} x`;
      const priceStr = renderLinePrice(item, basePrice * qty);
      const compositionLines = [];

      const variants = Array.isArray(item?.variants) ? item.variants : [];
      const variantLines = [];
      variants.forEach((variant) => {
        const value = String(variant?.label || variant?.value || "").trim();
        const unit = String(
          variant?.unit ||
          variant?.unit_short_title ||
          variant?.unitLabel ||
          variant?.unit_title ||
          extractVariantUnitFromGroupTitle(variant?.group_title || variant?.groupTitle || "")
        ).trim();
        const formatted = mergeVariantUnit(value, unit);
        if (formatted) variantLines.push(formatted);
      });

      const primaryVariantLine = variantLines.length ? variantLines[0] : "";
      const giftSuffix = isGiftRewardOrderItem(item) ? " (Подарок)" : "";
      const titleLine = ([primaryVariantLine, rawName].filter(Boolean).join(" ").trim() || rawName) + giftSuffix;
      const name = escapeHtml(titleLine);
      if (variantLines.length > 1) {
        variantLines.slice(1).forEach((line) => {
          compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
        });
      }

      const ingredients = (Array.isArray(item?.ingredients) ? item.ingredients : [])
        .filter((ing) => Number(ing?.quantity ?? ing?.qty ?? 0) > 0);
      ingredients.forEach((ing) => {
        const line = formatQtyUnitName(
          ing?.quantity ?? ing?.qty,
          ing?.unit_label || ing?.unit || ing?.unitLabel || ing?.unit_short_title || ing?.unit_title || "",
          ing?.name || "Ингредиент"
        );
        if (line) compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
      });

      compositionLines.push(renderPrintOptionDetails(item, escapeHtml, mergeVariantUnit, formatQtyUnitName));

      if (assembly && ['assembly', 'assembly_batch'].includes(options.documentType)) {
        const packaging = collectOrderPackagingItems(item);
        if (packaging.length) {
          compositionLines.push('<div class="receipt-composition-item receipt-composition-item--sub"><strong>УПАКОВКА</strong></div>');
          for (const entry of packaging) compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(entry.qty + ' ' + entry.title)}</div>`);
        }
      }
      const compositionHtml = compositionLines.length
        ? `<div class="receipt-composition">${compositionLines.join("")}</div>`
        : "";

      if (assembly) return assemblyRow(name, compositionHtml, qty);
      return `
        <div class="receipt-item">
          <div class="receipt-item-row">
            <span class="receipt-item-qty">${escapeHtml(qtyStr)}</span>
            <span class="receipt-item-name">${name}</span>
            ${priceStr ? `<span class="receipt-item-price">${priceStr}</span>` : ""}
          </div>
          ${compositionHtml}
        </div>
      `;
    }

    let itemsHtml = "";
    if (itemGroups.length) {
      itemsHtml = itemGroups.map((group, idx) => {
        const bodyHtml = group.items
          .map((item) => group.key === "combo" ? renderComboItem(item) : renderProductItem(item))
          .join("");
        return `
          <div class="receipt-items-group receipt-items-group--${group.key}">
            <div class="receipt-items-group-title">${group.title}</div>
            <div class="receipt-items-group-list">${bodyHtml}</div>
          </div>
          ${idx < itemGroups.length - 1 ? '<div class="receipt-items-type-divider"></div>' : ""}
        `;
      }).join("");
    } else {
      itemsHtml = '<div class="receipt-empty">Все позиции возвращены.</div>';
    }

    const receiptDiscountSummary = buildOrderDiscountSummary(receiptOrder);
    const discountAmount = Number(receiptDiscountSummary.totalDiscount || 0);
    const subtotal = Number(receiptDiscountSummary.subtotalBeforeDiscount || 0);
    const receiptPromoCode = String(receiptOrder?.promo_code || "").trim();
    const bonusSummary = buildOrderBonusSummary(receiptOrder);
    const showBonusRow = Boolean(bonusSummary.visible);
    const bonusValue = bonusSummary.blocked && !(bonusSummary.amount > 0)
      ? "0 ₽"
      : `+${money(bonusSummary.amount || 0)}`;
    const summaryHtml = `
    ${paymentTitle ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Оплата</div><div class="receipt-summary-value">${escapeHtml(paymentTitle)}</div></div>` : ""}
    ${showChange ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Сдача с</div><div class="receipt-summary-value">${money(changeFrom)}</div></div>` : ""}
    ${showChange ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Сдача</div><div class="receipt-summary-value">${money(changeAmount)}</div></div>` : ""}
    ${discountAmount > 0 ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Сумма товаров</div><div class="receipt-summary-value">${money(subtotal)}</div></div>` : ""}
    ${discountAmount > 0 ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Скидка</div><div class="receipt-summary-value">-${money(discountAmount)}</div></div>` : ""}
    ${receiptPromoCode ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Промокод</div><div class="receipt-summary-value">${escapeHtml(receiptPromoCode)}</div></div>` : ""}
    <div class="receipt-summary-row"><div class="receipt-summary-label">Доставка</div><div class="receipt-summary-value">${money(deliveryCost)}</div></div>
    ${showBonusRow ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Бонусы</div><div class="receipt-summary-value">${bonusValue}</div></div>` : ""}
    <div class="receipt-total">ИТОГО: ${money(total)}</div>
    `;

    const firstProductItem = productItems[0] || receiptItems[0] || {};
    const firstVariant = Array.isArray(firstProductItem?.variants) ? firstProductItem.variants[0] || {} : {};
    const firstIngredient = Array.isArray(firstProductItem?.ingredients) ? firstProductItem.ingredients[0] || {} : {};
    const firstOption = Array.isArray(firstProductItem?.options) ? firstProductItem.options[0] || {} : {};
    const giftItem = receiptItems.find((item) => isGiftRewardOrderItem(item)) || {};
    const templateData = {
      order: {
        id: receiptOrder.id,
        created_at: dateStr,
        created_at_short: dateStr,
        schedule_text: scheduleText || (isUrgent ? "Быстрее" : ""),
        address_comment: receiptOrder.address_comment || "",
        comment: receiptOrder.comment || "",
        promo_code: receiptPromoCode,
      },
      customer: {
        name: receiptOrder.customer_name || "",
        phone: receiptOrder.customer_phone || "",
      },
      delivery: {
        type: methodTitle || "",
        address: address || "",
        cost: money(deliveryCost),
      },
      payment: {
        method: paymentTitle || "",
        change_from: showChange ? money(changeFrom) : "",
        change_amount: showChange ? money(changeAmount) : "",
      },
      totals: {
        subtotal: discountAmount > 0 ? money(subtotal) : "",
        total: money(total),
      },
      discounts: {
        total: discountAmount > 0 ? money(discountAmount) : "",
      },
      bonuses: {
        amount: showBonusRow ? bonusValue : "",
      },
      item: {
        quantity: firstProductItem?.quantity || firstProductItem?.qty || "",
        name: firstProductItem?.product_name || firstProductItem?.name || "",
        total: renderLinePrice(firstProductItem, Number(firstProductItem?.price || 0) * Number(firstProductItem?.quantity || firstProductItem?.qty || 1)),
        variant_label: firstVariant?.label || firstVariant?.value || "",
        ingredient_quantity: firstIngredient?.quantity ?? firstIngredient?.qty ?? "",
        ingredient_unit: firstIngredient?.unit_label || firstIngredient?.unit || firstIngredient?.unitLabel || firstIngredient?.unit_short_title || firstIngredient?.unit_title || "",
        ingredient_name: firstIngredient?.name || "",
        option_variant: firstOption?.variant_label || firstOption?.variantLabel || "",
        option_title: firstOption?.title || "",
        client_composition: firstProductItem?.client_composition || "",
      },
      gift: {
        quantity: giftItem?.quantity || giftItem?.qty || "",
        name: giftItem?.product_name || giftItem?.name || "",
      },
      receipt: {
        items_html: itemsHtml,
        summary_html: summaryHtml,
      },
    };

    if (['assembly','assembly_batch','delivery','label'].includes(options.documentType)) {
      const comment = value => String(value || '').trim() ? `<div class="note">${escapeHtml(String(value).trim())}</div>` : '';
      const comments = [...new Set([receiptOrder.address_comment, receiptOrder.comment].map(value => String(value || '').trim()).filter(Boolean))];
      const payment = require('./helpers/orderPaymentSummary').getOrderPaymentSummary(receiptOrder);
      const moneyMinor = value => (Number(value) / 100).toLocaleString('ru-RU', {maximumFractionDigits:2}) + ' ₽';
      const due = payment.paymentSatisfied ? 0 : Math.max(0, payment.amount - payment.paidAmount);
      const paymentRows = [];
      if (payment.paidAmount > 0) paymentRows.push(`<div class="pay"><span>Оплачено</span><span>${escapeHtml(moneyMinor(payment.paidAmount))}</span></div>`);
      const collectionMethod = ({cash:'Наличными',card:'Картой'})[payment.method] || paymentTitle;
      paymentRows.push(`<div class="pay"><span>${escapeHtml(collectionMethod)} · К получению</span><span>${escapeHtml(moneyMinor(due))}</span></div>`);
      const data = { ...templateData,
        assembly: { comment_html: comment(receiptOrder.comment), items_html: receiptItems.map(item => item.type === 'combo' ? renderComboItem(item, true) : renderProductItem(item, true)).join('') },
        delivery: { ...templateData.delivery, comment_html: comment(comments.join('\n')) },
        payment: { ...templateData.payment, summary_html: paymentRows.join('') }
      };
      const scheduleDate = String(receiptOrder.scheduled_at || receiptOrder.created_at || '').slice(0,10);
      const needsDate = options.documentType === 'delivery' || (receiptOrder.scheduled_at && scheduleDate !== toDateKey(getStoreDateNow(storeTimezone)));
      if (needsDate && !/\d{2}\.\d{2}\.\d{4}/.test(data.order.schedule_text)) data.order.schedule_text = `${scheduleDate.split('-').reverse().join('.')} · ${data.order.schedule_text}`;
      if(['assembly','label','delivery'].includes(options.documentType)){
        const scheduled=String(receiptOrder.scheduled_at || '').match(/^\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2})/);
        const asap=['asap','urgent'].includes(String(receiptOrder.time_option_code || '').toLowerCase());
        data.order={...data.order,schedule_date:scheduleDate.split('-').reverse().join('.'),schedule_text:scheduled && !asap ? `Ко времени: ${scheduled[1]}` : (asap && ['label','delivery'].includes(options.documentType)?'Быстрее':receiptOrder.time_option_title || (asap?'Как можно быстрее':''))};
      }
      if(options.documentType==='assembly_batch' && options.assemblyGroups){
        const groups=options.assemblyGroups;
        const orderIds=groups.flatMap(group=>group.orders.map(order=>order.id));
        // Batch metadata belongs to the whole selection, not to the anchor order.
        data.order={...data.order,id:orderIds.join(', '),schedule_text:''};
        data.assembly.comment_html='';
        const heading=title=>`<tr><td colspan="3" style="padding:12px 3px 8px;text-align:center;border-top:2px solid #000;border-bottom:2px solid #000;break-after:avoid"><b style="font-size:calc(13px + 1pt)">${escapeHtml(title)}</b></td></tr>`;
        const days=new Map();
        for(const group of groups){if(!days.has(group.date))days.set(group.date,[]);days.get(group.date).push(group);}
        data.assembly.items_html=[...days].map(([date,dayGroups])=>{
          const title=`Общий лист сборки · ${date.split('-').reverse().join('.')}`;
          const dayHeading=`<tr><td colspan="3" style="text-align:left;padding:10px 0;border:0;break-after:avoid"><b style="font-size:15px">${escapeHtml(title)}</b></td></tr>`;
          const content=dayGroups.map(group=>{
            const items=group.items.slice().sort((a,b)=>Number(isAutoAddItem(a))-Number(isAutoAddItem(b)));
            return heading(group.title)+items.map(item=>(item.type==='combo'?renderComboItem(item,true):renderProductItem(item,true)).replace(/<td>/g,'<td style="text-align:left">')).join('');
          }).join('');
          const tear='<tr><td colspan="3" style="padding:6mm 0 2mm;border:0"><div style="border-top:1px dashed #000"></div></td></tr>';
          return dayHeading+content+tear;
        }).join('');
      }
      if (options.documentType === 'delivery') {
        const canceled=['canceled','cancelled'].includes(String(receiptOrder.statusCode || receiptOrder.status_code || '').trim().toLowerCase());
        if(canceled){
          const rows=[];
          if(payment.paidAmount>0)rows.push(`<div class="pay"><span>Оплачено</span><span>${escapeHtml(moneyMinor(payment.paidAmount))}</span></div>`);
          if(payment.refundedAmount>0)rows.push(`<div class="pay"><span>Возвращено</span><span>${escapeHtml(moneyMinor(payment.refundedAmount))}</span></div>`);
          data.payment.summary_html=rows.join('');
        }else if(payment.paymentSatisfied){
          data.payment.summary_html='<div style="margin-top:12px;text-align:center;font-size:18px;font-weight:bold">ОПЛАЧЕНО</div>';
        }else{
          const deliveryPaymentMethod=['cash','card'].includes(receiptOrder.payment_code)?receiptOrder.payment_code:payment.method;
          const methodText=({cash:'Наличными',card:'Картой'})[deliveryPaymentMethod] || collectionMethod;
          const rows=[`<div style="margin-top:12px">${escapeHtml(methodText)}</div>`];
          const tendered=Math.round(changeFrom*100);
          if(deliveryPaymentMethod==='cash' && tendered>0){
            rows.push(`<div class="pay"><span>Сдача с</span><span>${escapeHtml(moneyMinor(tendered))}</span></div>`);
            rows.push(`<div class="pay"><span>Сдача</span><span>${escapeHtml(moneyMinor(Math.max(0,tendered-due)))}</span></div>`);
          }
          rows.push(`<div style="margin-top:12px;text-align:center;font-size:20px;font-weight:bold;break-inside:avoid">ПРИНЯТЬ: ${escapeHtml(moneyMinor(due))}</div>`);
          data.payment.summary_html=rows.join('');
        }
        data.delivery.tear_line_html=require('./helpers/printTemplateSamples').getDeliveryTearLineHtml();
        const parts = [String(data.delivery.address || '').trim()];
        for (const [value,label,pattern] of [[receiptOrder.address_apartment,'кв.',/кв[.\s]|квартира|офис/i],[receiptOrder.address_entrance,'подъезд',/подъезд/i],[receiptOrder.address_floor,'этаж',/этаж/i]]) {
          if (String(value || '').trim() && !pattern.test(parts[0])) parts.push(`${label} ${String(value).trim()}`);
        }
        data.delivery.address = parts.filter(Boolean).join(', ');
      }
      if (options.documentType === 'label') {
        const labelTemplate=String(templateHtml).replace(/<div class="label-header">\s*<span class="label-order">№\{\{\s*order.id\s*\}\}<\/span>\s*<span class="label-datetime">\{\{\s*order.created_at_short\s*\}\}<\/span>\s*<\/div>\s*<div class="label-schedule">\{\{\s*order.schedule_text\s*\}\}<\/div>/,require('./helpers/printTemplateSamples').getLabelHeaderHtml());
        const pagedTemplate = labelTemplate.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
          (_, open, css, close) => open + css.replace(/(^|[{}])([^{}]*)(?=\{)/g,
            (_, boundary, selector) => boundary + selector.replace(/(^|[\s,>+~])body(?=[\s,.#[:>+~]|$)/g, '$1.print-label-page')) + close);
        const pages = [];
        let documentHtml = null;
        const labelItems = receiptItems.flatMap(item => {
          if (item.type !== 'combo') return [item];
          const comboQty = Math.max(1, Number(item.quantity || item.qty || 1));
          return (item.selections || []).map(selection => ({
            ...selection, type: 'product',
            product_name: selection.product_name || selection.name,
            quantity: comboQty * Math.max(1, Number(selection.quantity || selection.qty || 1)),
            variants: selection.variant_label ? [{ label: selection.variant_label, unit: selection.variant_unit }]
              : (Array.isArray(selection.variants) ? selection.variants : []),
            ingredients: Array.isArray(selection.ingredients_display) ? selection.ingredients_display : (selection.ingredients || []),
            options: Array.isArray(selection.options) ? selection.options : (selection.option_items || []),
          }));
        });
        for (const item of labelItems) {
          const quantity = Math.max(1, Number(item.quantity || item.qty || 1));
          const unit = { ...item, quantity: 1, qty: 1 };
          const content = item.type === 'combo' ? renderComboItem(unit, true) : renderProductItem(unit, true);
          const name = (content.match(/<b>([\s\S]*?)<\/b>/) || [,''])[1];
          const composition = (content.match(/<div class="receipt-composition">([\s\S]*)<\/div><\/td>/) || [,''])[1];
          const labelData = {...data, item:{...data.item, name, composition_html:composition.replace(/class="detail(?: sub| group)?"/g,'class="label-composition-item"'), variant_label:'', ingredient_quantity:'', ingredient_unit:'', ingredient_name:'', option_variant:'', option_title:'', client_composition:''}, composition:{html:composition}, gift:{name:'',html:''}};
          const html = renderPrintTemplate(pagedTemplate, labelData, new Set(["item.name"]));
          const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
          documentHtml = html;
          for (let copy = 0; copy < quantity; copy++) {
            pages.push(`<div class="print-label-page">${body ? body[1] : html}</div>`);
          }
        }
        if (!pages.length) return [];
        const content = `<style>html,body{height:auto!important;min-height:0!important;max-height:none!important;margin:0!important;padding:0!important;overflow:visible!important;display:block!important}.print-label-page{break-after:page;page-break-after:always}.print-label-page:last-child{break-after:auto;page-break-after:auto}</style>${pages.join('')}`;
        const html = /<body\b/i.test(documentHtml)
          ? documentHtml.replace(/<body\b([^>]*)>[\s\S]*?<\/body\s*>/i, (_, attributes) => `<body${attributes}>${content}</body>`)
          : content;
        return [{ html, copies: 1 }];
      }
      let documentTemplate = ['assembly','assembly_batch'].includes(options.documentType)
        ? String(templateHtml).replace(/<thead\b[^>]*>[\s\S]*?<\/thead\s*>/gi, '')
        : templateHtml;
      if(options.documentType==='assembly_batch'){
        if(options.assemblyGroups)documentTemplate=documentTemplate.replace(/<header\b[^>]*>\s*Общий лист сборки\s*<\/header>/i,'');
        documentTemplate=documentTemplate.replace(/<table\b([^>]*)>([\s\S]*?\{\{\s*assembly.items_html\s*\}\}[\s\S]*?)<\/table>/i,(match,attributes,body)=>{
          const columns='<colgroup><col style="width:22px"><col><col style="width:43px"></colgroup>';
          return `<table${attributes}>${/<colgroup\b/i.test(body)?'':columns}${body}</table>`;
        });
      }
      if(options.documentType==='assembly'){
        documentTemplate=String(documentTemplate).replace('<header>№{{ order.id }} · {{ order.schedule_text }} · {{ delivery.type }}</header>',require('./helpers/printTemplateSamples').getAssemblyHeaderHtml());
      }
      if(options.documentType==='delivery'){
        documentTemplate=String(documentTemplate).replace('<header>№{{ order.id }} · {{ order.schedule_text }}</header>',require('./helpers/printTemplateSamples').getAssemblyHeaderHtml());
        if(!/\{\{\s*delivery.tear_line_html\s*\}\}/.test(documentTemplate)){
          documentTemplate=documentTemplate.replace(/<\/body\s*>/i,'{{ delivery.tear_line_html }}</body>');
        }
      }
      const rendered = renderPrintTemplate(documentTemplate, data);
      return rendered + `<script>addEventListener('load',async()=>{await document.fonts.ready;const height=Math.ceil(document.body.scrollHeight*25.4/96+1);const style=document.createElement('style');style.textContent='@page{size:80mm '+height+'mm;margin:0}';document.head.append(style);});</script>`;
    }
    if (String(templateHtml || "").trim()) {
      return renderPrintTemplate(templateHtml, templateData, new Set(["receipt.items_html", "receipt.summary_html", "item.total"]));
    }

    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Чек заказа #${receiptOrder.id}</title>
  <style>
    @media print {
      @page {
        size: 80mm auto;
        margin: 0;
      }
      * {
        margin: 0;
        padding: 0;
        box-sizing: border-box;
      }
      body {
        margin: 0;
        padding: 5mm 3mm;
        font-family: 'Courier New', monospace;
        font-size: 11pt;
        font-weight: bold;
        line-height: 1.3;
        width: 80mm;
        max-width: 80mm;
        box-sizing: border-box;
      }
      .no-print {
        display: none !important;
      }
    }
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 5mm 3mm;
      font-family: 'Courier New', monospace;
      font-size: 11pt;
      font-weight: bold;
      line-height: 1.3;
      width: 80mm;
      max-width: 80mm;
      box-sizing: border-box;
      background: white;
    }
    .receipt-header {
      text-align: center;
      font-weight: bold;
      font-size: 16pt;
      margin-bottom: 10px;
    }
    .receipt-date {
      text-align: center;
      margin-bottom: 10px;
      border-bottom: 1px dashed #000;
      padding-bottom: 10px;
    }
    .receipt-section {
      margin: 10px 0;
    }
    .receipt-items-group {
      margin: 0;
      padding: 0;
    }
    .receipt-items-group-title {
      font-weight: bold;
      text-transform: uppercase;
      letter-spacing: .2px;
      margin: 2px 0 5px;
    }
    .receipt-items-group-list {
      margin: 0;
      padding: 0 0 0 2px;
    }
    .receipt-items-type-divider {
      border-top: 1px dashed #000;
      margin: 8px 0;
    }
    .receipt-item {
      margin: 0;
      padding: 3px 0 2px;
    }
    .receipt-item + .receipt-item {
      border-top: 1px dotted #000;
      margin-top: 3px;
      padding-top: 4px;
    }
    .receipt-item-row {
      display: flex;
      align-items: flex-start;
      gap: 6px;
    }
    .receipt-item-qty {
      flex-shrink: 0;
    }
    .receipt-item-name {
      flex: 1;
      min-width: 0;
      word-wrap: break-word;
    }
    .receipt-item-price {
      flex-shrink: 0;
      text-align: right;
    }
    .receipt-composition {
      margin: 2px 0 1px;
      font-size: 9pt;
    }
    .receipt-composition-item {
      margin: 1px 0;
      word-wrap: break-word;
    }
    .receipt-composition-item--group {
      margin-left: 8px;
    }
    .receipt-composition-item--sub {
      margin-left: 16px;
    }
    .receipt-total {
      text-align: center;
      font-weight: bold;
      font-size: 14pt;
      margin: 15px 0;
      border-top: 1px dashed #000;
      border-bottom: 1px dashed #000;
      padding: 10px 0;
    }
    .receipt-summary-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-top: 4px;
    }
    .receipt-summary-label {
      flex: 1;
    }
    .receipt-summary-value {
      flex-shrink: 0;
      text-align: right;
    }
    .receipt-summary-row--breakdown {
      font-size: 10pt;
    }
    .receipt-summary-row--breakdown .receipt-summary-label {
      padding-left: 8px;
    }
    .receipt-divider {
      border-top: 1px dashed #000;
      margin: 10px 0;
    }
    .receipt-when-block {
      font-weight: bold;
    }
    .receipt-when-text {
      font-weight: bold;
    }
    .receipt-old-price {
      text-decoration: line-through;
      margin-right: 4px;
    }
    .receipt-empty {
      text-align: center;
      padding: 8px 0;
    }
  </style>
</head>
<body>
  <div class="receipt-header">ЗАКАЗ #${receiptOrder.id}</div>
  <div class="receipt-date">${dateStr}</div>
  <div class="receipt-divider"></div>
  ${(scheduleText || isUrgent) ? `
  <div class="receipt-section receipt-when-block">
    <div class="receipt-when-text">${escapeHtml(scheduleText || (isUrgent ? "Быстрее" : ""))}</div>
  </div>
  <div class="receipt-divider"></div>
  ` : ""}
  <div class="receipt-section">
    ${receiptOrder.customer_name ? `<div>${escapeHtml(receiptOrder.customer_name)}</div>` : ""}
    ${receiptOrder.customer_phone ? `<div>${escapeHtml(receiptOrder.customer_phone)}</div>` : ""}
  </div>
  <div class="receipt-section">
    <div>${escapeHtml(methodTitle || "—")}</div>
    <div>${escapeHtml(address || "—")}</div>
  </div>
  ${(receiptOrder.address_comment && receiptOrder.address_comment.trim()) ? `
  <div class="receipt-section">
    <div>${escapeHtml(receiptOrder.address_comment)}</div>
  </div>
  ` : ""}
  ${(receiptOrder.comment && receiptOrder.comment.trim()) ? `
  <div class="receipt-section">
    <div>${escapeHtml(receiptOrder.comment)}</div>
  </div>
  ` : ""}
  <div class="receipt-divider"></div>
  <div class="receipt-section">
    ${itemsHtml}
  </div>
  <div class="receipt-divider"></div>
  <div class="receipt-section">
    ${summaryHtml}
  </div>
  <div style="margin-top: 20px; text-align: center; font-size: 10pt;">
    <div>Спасибо за заказ!</div>
  </div>
</body>
</html>
    `;
  }

  return {
    buildOrderTemplateHtml,
  };
}

function makePrintApiRouter({ db, helpers, ordersEvents }) {
  const router = express.Router();
  const presenceExpiry=new Map(),printerSnapshots=new Map();
  function publishPrintChange(scope,kind){ordersEvents.publish(scope.tenant_id,0,'print.changed',{kind,store_id:scope.store_id,connection_id:scope.id});}
  router.use((req,res,next)=>{
    const json=res.json.bind(res);
    res.json=payload=>{
      const scope=req.printScope;
      if(scope&&payload?.ok!==false&&res.statusCode<400){
        if(req.path==='/agent/heartbeat'&&req.printAgent){
          const agent=req.printAgent,key=String(agent.id),running=!(req.body.running===false||req.body.running===0||req.body.running==='0'||req.body.running==='false');
          const online=Number(agent.agent_running)===1&&Date.now()-new Date(agent.last_heartbeat_at).getTime()<15000;
          const signature=JSON.stringify([req.body.agent_name||null,req.body.agent_version||null,req.body.printer_name||null]);
          const previous=JSON.stringify([agent.device_name||null,agent.agent_version||null,agent.printer_name||null]);
          if(online!==running)publishPrintChange(scope,'presence');
          else if(signature!==previous)publishPrintChange(scope,'devices');
          if(req.printControlChanged)publishPrintChange(scope,'control');
          clearTimeout(presenceExpiry.get(key));presenceExpiry.delete(key);
          if(running){const timer=setTimeout(()=>{presenceExpiry.delete(key);publishPrintChange(scope,'presence');},15050);timer.unref?.();presenceExpiry.set(key,timer);}
        }else if(req.path==='/printers/sync'){
          const key=scope.id+':'+String(req.body.installation_id||'legacy');
          const value=JSON.stringify((req.body.printers||[]).map(item=>[item.system_name,item.display_name,item.status,Boolean(item.is_default)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
          if(printerSnapshots.get(key)!==value){printerSnapshots.set(key,value);publishPrintChange(scope,'devices');}
        }else if(req.path==='/agent/control'&&req.printControlChanged)publishPrintChange(scope,'control');
        else if(req.path==='/agent/register'||req.path==='/printers/rename')publishPrintChange(scope,'devices');
        else if((req.path==='/poll'&&payload?.data?.job)||(req.path==='/jobs/next'&&payload?.data?.job_id)||(/^\/jobs\/\d+\/(ack|fail|release|progress)$/.test(req.path)&&req.method==='POST'&&req.printJobChanged!==false))publishPrintChange(scope,'queue');
      }
      return json(payload);
    };next();
  });

  const HTML_JOB_PREFIX = "__HTML_BASE64__:";
  const orderPrintTemplateBuilder = createOrderPrintTemplateBuilder({ db, helpers });

  function encodeHtmlJobPayload(html) {
    const rawHtml = String(html || "");
    if (!rawHtml.trim()) return "";
    return `${HTML_JOB_PREFIX}${Buffer.from(rawHtml, "utf-8").toString("base64")}`;
  }

  async function getStoreTimezone(tenantId, storeId) {
    let storeTimezone = "+0";
    if (storeId) {
      const [rows] = await db.query(
        "SELECT timezone FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1",
        [tenantId, storeId]
      );
      if (rows[0]?.timezone) {
        storeTimezone = rows[0].timezone;
      }
    }
    if (!storeTimezone || storeTimezone === "+0") {
      const [tenantRows] = await db.query(
        "SELECT timezone FROM ten_tenants WHERE id=? LIMIT 1",
        [tenantId]
      );
      if (tenantRows[0]?.timezone) {
        storeTimezone = tenantRows[0].timezone;
      }
    }
    return storeTimezone || "+0";
  }

  async function findNewStatusId(tenantId, storeId) {
    const [rows] = await db.query(
      "SELECT id FROM order_statuses WHERE tenant_id=? AND store_id=? AND is_active=1 AND code=? LIMIT 1",
      [tenantId, storeId, "new"]
    );
    if (rows.length) {
      return Number(rows[0].id);
    }

    const [rowsByTitle] = await db.query(
      "SELECT id FROM order_statuses WHERE tenant_id=? AND store_id=? AND is_active=1 AND title LIKE ? ORDER BY sort ASC, id ASC LIMIT 1",
      [tenantId, storeId, "%Нов%"]
    );
    if (rowsByTitle.length) {
      return Number(rowsByTitle[0].id);
    }
    return null;
  }

  async function resolveToken(token, request) {
    let rows;
    try {
      [rows] = await db.query(
        `SELECT
           id, tenant_id, store_id, is_active,
           notify_new_order_enabled, notify_new_message_enabled,
           sound_new_order_url, sound_new_message_url
         FROM print_api_tokens
         WHERE token=? LIMIT 1`,
        [token]
      );
    } catch (err) {
      if (String(err?.code || "") !== "ER_BAD_FIELD_ERROR") throw err;
      const [legacyRows] = await db.query(
        "SELECT id, tenant_id, store_id, is_active FROM print_api_tokens WHERE token=? LIMIT 1",
        [token]
      );
      rows = (legacyRows || []).map((row) => ({
        ...row,
        notify_new_order_enabled: 1,
        notify_new_message_enabled: 1,
        sound_new_order_url: null,
        sound_new_message_url: null
      }));
    }
    if (!rows.length) return null;
    const row = rows[0];
    if (!Number(row.is_active)) return null;
    if(request)request.printScope=row;
    return row;
  }

  async function touchTokenUsage(tokenId) {
    if (!tokenId) return;
    await db.query(
      "UPDATE print_api_tokens SET last_used_at=NOW() WHERE id=?",
      [tokenId]
    );
  }

  async function getStoreClock(tenantId, storeId) {
    const timezone = await getStoreTimezone(tenantId, storeId);
    const offsetMinutes = helpers.parseTimezoneOffsetToMinutes(timezone ?? "+0");
    const shiftedNowMs = Date.now() + offsetMinutes * 60 * 1000;
    return {
      timezone,
      nowSql: helpers.formatUtcDateTime(shiftedNowMs),
      staleBeforeSql: helpers.formatUtcDateTime(shiftedNowMs - 5 * 60 * 1000),
    };
  }

  async function fetchRefundRecordsForOrder(tenantId, storeId, orderId, storeTimezone) {
    if (!(Number(tenantId) > 0) || !(Number(storeId) > 0) || !(Number(orderId) > 0)) return [];
    try {
      const [rows] = await db.query(
        `
        SELECT
          r.id AS refund_id,
          r.order_id,
          r.payment_id,
          r.payment_code,
          r.payment_title,
          r.payment_icon,
          r.items_total,
          r.delivery_amount,
          r.total_amount,
          r.comment,
          r.is_full,
          r.created_by_user_id,
          r.created_by_name,
          r.created_by_email,
          DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
          ri.id AS refund_item_id,
          ri.source_item_index,
          ri.refunded_qty,
          ri.unit_price,
          ri.line_amount,
          ri.item_snapshot
        FROM order_refunds r
        LEFT JOIN order_refund_items ri
          ON ri.tenant_id=r.tenant_id
         AND ri.store_id=r.store_id
         AND ri.refund_id=r.id
        WHERE r.tenant_id=? AND r.store_id=? AND r.order_id=?
        ORDER BY r.created_at DESC, r.id DESC, ri.id ASC
        `,
        [tenantId, storeId, orderId]
      );

      const refunds = [];
      for (const row of rows) {
        const refundId = Number(row?.refund_id || 0);
        if (!(refundId > 0)) continue;
        let refund = refunds.find((item) => Number(item?.id || 0) === refundId) || null;
        if (!refund) {
          refund = {
            id: refundId,
            order_id: Number(row?.order_id || 0) || null,
            payment_id: Number(row?.payment_id || 0) || null,
            payment_code: row?.payment_code || null,
            payment_title: row?.payment_title || null,
            payment_icon: row?.payment_icon || null,
            items_total: Number(row?.items_total || 0) || 0,
            delivery_amount: Number(row?.delivery_amount || 0) || 0,
            total_amount: Number(row?.total_amount || 0) || 0,
            comment: row?.comment || null,
            is_full: Number(row?.is_full || 0) === 1 ? 1 : 0,
            created_by_user_id: Number(row?.created_by_user_id || 0) || null,
            created_by_name: row?.created_by_name || null,
            created_by_email: row?.created_by_email || null,
            created_at: storeTimezone
              ? helpers.utcToStoreDateTime(row?.created_at, storeTimezone)
              : row?.created_at,
            items: [],
          };
          refunds.push(refund);
        }

        const refundItemId = Number(row?.refund_item_id || 0);
        if (!(refundItemId > 0)) continue;
        let itemSnapshot = {};
        try {
          const parsed = row?.item_snapshot ? JSON.parse(row.item_snapshot) : {};
          if (parsed && typeof parsed === "object") itemSnapshot = parsed;
        } catch {}
        refund.items.push({
          id: refundItemId,
          source_item_index: Number(row?.source_item_index || 0),
          refunded_qty: Number(row?.refunded_qty || 0) || 0,
          unit_price: Number(row?.unit_price || 0) || 0,
          line_amount: Number(row?.line_amount || 0) || 0,
          item_snapshot: itemSnapshot,
        });
      }

      return refunds;
    } catch (err) {
      if (String(err?.code || "") === "ER_NO_SUCH_TABLE") return [];
      throw err;
    }
  }

  function hasOrderRefunds(order) {
    const refundedTotal = Number(order?.refunded_total || 0) || 0;
    const refundsCount = Number(order?.refunds_count || 0) || 0;
    return refundedTotal > 0 || refundsCount > 0;
  }

  function getDisplayOrder(order) {
    if (!order || !hasOrderRefunds(order)) return order;
    if (!order.remaining_order || typeof order.remaining_order !== "object") return order;
    return {
      ...order,
      ...order.remaining_order,
    };
  }

  async function readPrintControl(tokenRow) {
    const [rows]=await db.query('SELECT printing_paused,print_control_version FROM print_api_tokens WHERE id=? AND tenant_id=? AND store_id=?',[tokenRow.id,tokenRow.tenant_id,tokenRow.store_id]);
    if(!rows.length)throw new Error('PRINT_CONNECTION_NOT_FOUND');
    return {paused:Number(rows[0].printing_paused)===1,version:Number(rows[0].print_control_version)};
  }

  router.post('/agent/register',async(req,res)=>{
    try{
      const tokenRow=await resolveToken(String(req.get('X-Api-Key')||'').trim(),req);
      if(!tokenRow)return res.status(403).json({ok:false,error:'API_KEY_INVALID'});
      const installationId=String(req.body?.installation_id||'').trim();
      if(!installationId)return res.status(400).json({ok:false,error:'INSTALLATION_REQUIRED'});
      const [rows]=await db.query('SELECT id,token_id FROM print_agents WHERE tenant_id=? AND store_id=? AND installation_id=?',[tokenRow.tenant_id,tokenRow.store_id,installationId]);
      if(rows.length&&Number(rows[0].token_id)!==Number(tokenRow.id))return res.status(409).json({ok:false,error:'PRINT_AGENT_CONNECTION_MISMATCH'});
      if(rows.length)await db.query('UPDATE print_agents SET removed_at=NULL,updated_at=NOW() WHERE id=?',[rows[0].id]);
      else await resolvePrintContext(tokenRow,installationId);
      return res.json({ok:true});
    }catch(error){console.error(error);return res.status(500).json({ok:false,error:'PRINT_AGENT_REGISTER_FAILED'});}
  });

  router.post('/agent/control',async(req,res)=>{
    try{
      const tokenRow=await resolveToken(String(req.get('X-Api-Key')||'').trim(),req);
      if(!tokenRow)return res.status(403).json({ok:false,error:'API_KEY_INVALID'});
      if(typeof req.body?.paused!=='boolean')return res.status(400).json({ok:false,error:'BAD_PRINT_CONTROL'});
      const context=await resolvePrintContext(tokenRow,req.body.installation_id);
      if(!context)return res.status(409).json({ok:false,error:'PRINT_AGENT_CONNECTION_MISMATCH'});
      const [changed]=await db.query(`UPDATE print_api_tokens SET printing_paused=?,print_control_version=print_control_version+1,updated_at=NOW()
        WHERE id=? AND tenant_id=? AND store_id=? AND printing_paused<>?`,[req.body.paused?1:0,tokenRow.id,tokenRow.tenant_id,tokenRow.store_id,req.body.paused?1:0]);
      req.printControlChanged=changed.affectedRows>0;
      return res.json({ok:true,data:{print_control:await readPrintControl(tokenRow)}});
    }catch(error){console.error('Print control failed:',error);return res.status(500).json({ok:false,error:'PRINT_CONTROL_FAILED'});}
  });

  async function claimNextPrintJob(tokenRow, context = null) {
    const tenantId = Number(tokenRow.tenant_id);
    const storeId = Number(tokenRow.store_id);
    const tokenId = Number(tokenRow.id);
    const agentId = Number(context?.agent?.id || 0);
    const storeClock = await getStoreClock(tenantId, storeId);
    const staleBeforeSql = storeClock.staleBeforeSql || helpers.formatUtcDateTime(Date.now() - 5 * 60 * 1000);
    const nowSql = storeClock.nowSql || helpers.formatUtcDateTime(Date.now());
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [controls]=await conn.query('SELECT printing_paused FROM print_api_tokens WHERE id=? AND tenant_id=? AND store_id=? FOR UPDATE',[tokenId,tenantId,storeId]);
      if(!controls.length||Number(controls[0].printing_paused)===1){await conn.commit();return null;}
      const [rows] = await conn.query(
        `
        SELECT j.id, j.order_id, j.public_id, j.job_name, j.pdf_base64, j.attempts,
               j.target_printer_id, j.target_agent_id, j.retry_of_job_id, j.printed_copies, p.system_name AS target_printer_system_name
        FROM print_jobs j
        LEFT JOIN print_printers p ON p.tenant_id=j.tenant_id AND p.store_id=j.store_id AND p.id=j.target_printer_id
        WHERE j.tenant_id=? AND j.store_id=? AND j.token_id=? AND j.deleted_at IS NULL
          AND (j.target_agent_id IS NULL OR j.target_agent_id=? )
          AND (j.target_printer_id IS NULL OR (p.agent_id=? AND p.token_id=j.token_id AND p.removed_at IS NULL))
          AND (
            j.status='pending'
            OR (j.status='processing' AND j.locked_at < ?)
          )
        ORDER BY j.created_at ASC, j.id ASC
        LIMIT 1
        FOR UPDATE
        `,
        [tenantId, storeId, tokenId, agentId || 0, agentId || 0, staleBeforeSql]
      );

      if (!rows.length) {
        await conn.commit();
        return null;
      }

      const job = rows[0];
      await conn.query(
        `
        UPDATE print_jobs
        SET status='processing', attempts=attempts+1, claimed_by_agent_id=CASE WHEN ? > 0 THEN ? ELSE claimed_by_agent_id END, locked_at=?, last_error=NULL, updated_at=?
        WHERE id=? AND status IN ('pending','processing')
          AND (target_agent_id IS NULL OR target_agent_id=?)
        `,
        [agentId || 0, agentId || 0, nowSql, nowSql, job.id, agentId || 0]
      );
      await conn.commit();
      return {
        ...job,
        attempts: Number(job.attempts || 0) + 1
      };
    } catch (e) {
      try {
        await conn.rollback();
      } catch {}
      throw e;
    } finally {
      conn.release();
    }
  }

  function toDateKey(date) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  async function buildOrderTemplateHtml(tenantId, storeId, orderId) {
    return orderPrintTemplateBuilder.buildOrderTemplateHtml(tenantId, storeId, orderId);
  }

  async function resolvePrintContext(tokenRow, installationIdRaw) {
    const tenantId = Number(tokenRow?.tenant_id || 0);
    const storeId = Number(tokenRow?.store_id || 0);
    const tokenId = Number(tokenRow?.id || 0);
    const installationId = String(installationIdRaw || "").trim().slice(0, 128);
    const isLegacy = installationId ? 0 : 1;
    if (!(tenantId > 0) || !(storeId > 0) || !(tokenId > 0)) return null;

    const lookupSql = installationId
      ? `SELECT * FROM print_agents
         WHERE tenant_id=? AND store_id=? AND installation_id=? LIMIT 1`
      : `SELECT * FROM print_agents
         WHERE tenant_id=? AND store_id=? AND token_id=? AND is_legacy=1 LIMIT 1`;
    const lookupParams = installationId
      ? [tenantId, storeId, installationId]
      : [tenantId, storeId, tokenId];
    let [rows] = await db.query(lookupSql, lookupParams);
    if (rows.length && Number(rows[0].token_id) !== tokenId) return null;

    if (!rows.length) {
      await db.query(
        `INSERT INTO print_agents
           (tenant_id, store_id, token_id, installation_id, is_legacy, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NOW(), NOW())
         ON DUPLICATE KEY UPDATE updated_at=updated_at`,
        [tenantId, storeId, tokenId, installationId || null, isLegacy]
      );
      [rows] = await db.query(lookupSql, lookupParams);
    }
    if (!rows.length) {
      throw new Error("PRINT_AGENT_REGISTRATION_FAILED: check print_agents unique indexes; apply the legacy_token_id repair from 2026-09-06_print_api_connections_agents_foundation.sql");
    }
    if (Number(rows[0].token_id) !== tokenId) return null;
    if(rows[0].removed_at)return null;
    return { token: tokenRow, agent: rows[0] };
  }

  function parseLocalDate(value) {
    if (!value) return null;
    const raw = String(value).trim();
    const match = raw.match(
      /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/
    );
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6] || 0);
      const date = new Date(year, month - 1, day, hour, minute, second, 0);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    const fallback = new Date(raw.replace(" ", "T"));
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  function formatTime(value) {
    const date = parseLocalDate(value);
    if (!date) return "";
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
  }

  function formatDateTime(value) {
    const date = parseLocalDate(value);
    if (!date) return "";
    const day = String(date.getDate()).padStart(2, "0");
    const month = date.getMonth();
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    const monthNames = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
    return `${day} ${monthNames[month]} ${year}, ${hours}:${minutes}`;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  const moneyFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
  function money(v) {
    const n = Number(v || 0);
    return moneyFmt.format(Number.isFinite(n) ? n : 0) + " ₽";
  }

  function getStoreDateNow(timezone) {
    const now = new Date();
    const localOffsetMinutes = -now.getTimezoneOffset();
    const storeOffsetMinutes = helpers.parseTimezoneOffsetToMinutes(timezone ?? "+0");
    const shiftMinutes = storeOffsetMinutes - localOffsetMinutes;
    return new Date(now.getTime() + shiftMinutes * 60 * 1000);
  }

  function formatScheduleText(order, timezone, { includeTitle = true } = {}) {
    if (!order) return "";
    const title = String(order.time_option_title || "").trim();
    const scheduledAt = order.scheduled_at;
    if (!scheduledAt) return includeTitle ? title : "";

    const date = parseLocalDate(scheduledAt);
    if (!date) return includeTitle ? title : "";

    const code = String(order.time_option_code || "").trim();
    const storeNow = getStoreDateNow(timezone ?? "+0");
    const isToday = toDateKey(date) === toDateKey(storeNow);
    const showDate = code === "on_date" ? true : code === "at_time" ? false : !isToday;
    const valueText = showDate ? formatDateTime(scheduledAt) : formatTime(scheduledAt);
    if (!valueText) return includeTitle ? title : "";
    if (includeTitle && title) return `${title}: ${valueText}`;
    return valueText;
  }

  function normalizeScheduledAtForPrint(order, timezone) {
    if (!order) return "";
    const rawValue = String(order.scheduled_at || "").trim();
    if (!rawValue) return "";

    const optionCode = String(order.time_option_code || "").trim().toLowerCase();
    if (optionCode !== "at_time") return rawValue;

    const created = parseLocalDate(order.created_at);
    const scheduledRaw = parseLocalDate(rawValue);
    if (!created || !scheduledRaw) return rawValue;

    // If "at_time" is already not earlier than created_at, keep as-is.
    const diffRawMinutes = Math.round((scheduledRaw.getTime() - created.getTime()) / 60000);
    if (diffRawMinutes >= -30) return rawValue;

    // Try interpreting scheduled_at as UTC and shift to store timezone.
    const shiftedValue = helpers.utcToStoreDateTime(rawValue, timezone ?? "+0");
    if (!shiftedValue || shiftedValue === rawValue) return rawValue;
    const scheduledShifted = parseLocalDate(shiftedValue);
    if (!scheduledShifted) return rawValue;

    const diffShiftedMinutes = Math.round((scheduledShifted.getTime() - created.getTime()) / 60000);
    if (diffShiftedMinutes >= -30) {
      return shiftedValue;
    }
    return rawValue;
  }

  function roundMoney(value) {
    const n = Number(value || 0);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function getOrderItemLineTotal(item) {
    const lineTotal = Number(item?.line_total ?? item?.total ?? item?.total_price);
    if (Number.isFinite(lineTotal)) return roundMoney(lineTotal);
    const unitPrice = Number(item?.price || 0);
    const qty = Math.max(0, Number(item?.qty || item?.quantity || 0));
    return roundMoney(unitPrice * qty);
  }

  function parseOrderDiscountsJson(order) {
    const raw = order?.discounts_json;
    if (Array.isArray(raw)) return raw;
    if (!raw) return [];
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function parseOrderBenefitsMeta(order) {
    const raw = order?.benefits_meta || order?.benefits_meta_json;
    if (!raw) return {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function buildOrderBonusSummary(order) {
    const meta = parseOrderBenefitsMeta(order);
    const accrualAmount = roundMoney(Math.max(0, Number(meta?.bonus_accrual_amount || 0)));
    const blocked = meta?.bonus_accrual_blocked_by_redeem === true
      || meta?.bonus_accrual_blocked_by_redeem === "true"
      || Number(meta?.bonus_accrual_blocked_by_redeem || 0) === 1;
    if (accrualAmount > 0 || blocked) {
      return { visible: true, amount: accrualAmount, blocked };
    }
    return { visible: false, amount: 0, blocked: false };
  }

  function isAutoAddItem(item) {
    if (Number(item?.auto_add || 0) === 1) return true;
    const name = String(item?.product_name || item?.name || "").trim().toLowerCase();
    return name === "приборы";
  }

  function buildOrderDiscountSummary(order) {
    const orderTotal = roundMoney(Number(order?.total_price || 0));
    const deliveryCost = roundMoney(Number(order?.delivery_cost || 0));
    const items = Array.isArray(order?.items) ? order.items : [];
    const discountsList = parseOrderDiscountsJson(order);

    let itemsTotalAfterItemDiscounts = 0;
    let comboDiscount = 0;
    let productDiscount = 0;
    let autoAddDiscount = 0;

    items.forEach((item) => {
      const lineTotal = getOrderItemLineTotal(item);
      itemsTotalAfterItemDiscounts += lineTotal;

      let originalLineTotal = lineTotal;
      const comboOldLineTotal = Number(item?.old_line_total || 0);
      const discountOriginalLineTotal = Number(item?.discount?.original_line_total || 0);
      const oldPrice = Number(item?.old_price || 0);
      const qty = Math.max(0, Number(item?.qty || item?.quantity || 0));
      const oldPriceLineTotal = oldPrice > 0 ? roundMoney(oldPrice * qty) : 0;

      if (String(item?.type || "") === "combo" && comboOldLineTotal > lineTotal) {
        originalLineTotal = comboOldLineTotal;
      } else if (discountOriginalLineTotal > lineTotal) {
        originalLineTotal = discountOriginalLineTotal;
      } else if (oldPriceLineTotal > lineTotal) {
        originalLineTotal = oldPriceLineTotal;
      }

      const lineDiscount = roundMoney(Math.max(0, originalLineTotal - lineTotal));
      if (!(lineDiscount > 0)) return;

      if (String(item?.type || "") === "combo") {
        comboDiscount += lineDiscount;
      } else if (isAutoAddItem(item)) {
        autoAddDiscount += lineDiscount;
      } else {
        productDiscount += lineDiscount;
      }
    });

    comboDiscount = roundMoney(comboDiscount);
    productDiscount = roundMoney(productDiscount);
    autoAddDiscount = roundMoney(autoAddDiscount);

    const itemsPayableAfterAllDiscounts = roundMoney(Math.max(0, orderTotal - deliveryCost));
    const customerOrderDiscount = roundMoney(Math.max(0, itemsTotalAfterItemDiscounts - itemsPayableAfterAllDiscounts));
    const itemLevelDiscount = roundMoney(comboDiscount + productDiscount + autoAddDiscount);
    const calculatedDiscount = roundMoney(itemLevelDiscount + customerOrderDiscount);
    const storedDiscount = roundMoney(Math.max(0, Number(order?.discount_amount || 0)));
    const totalDiscount = storedDiscount > calculatedDiscount ? storedDiscount : calculatedDiscount;
    const subtotalBeforeDiscount = roundMoney(itemsPayableAfterAllDiscounts + totalDiscount);

    const breakdown = [
      { title: "Комбо", amount: comboDiscount },
      { title: "Товарные скидки", amount: productDiscount },
      { title: "Автодобавление", amount: autoAddDiscount },
      { title: "Клиентская скидка", amount: customerOrderDiscount },
    ].filter((entry) => Number(entry.amount || 0) > 0);

    const breakdownTotal = roundMoney(
      breakdown.reduce((sum, entry) => sum + Number(entry.amount || 0), 0)
    );
    const otherDiscount = roundMoney(Math.max(0, totalDiscount - breakdownTotal));
    if (otherDiscount > 0) breakdown.push({ title: "Прочие скидки", amount: otherDiscount });

    const orderDiscountTitles = [];
    discountsList.forEach((entry) => {
      if (String(entry?.apply_to || "").toLowerCase() !== "order") return;
      const title = String(entry?.title || "").trim();
      if (title && !orderDiscountTitles.includes(title)) orderDiscountTitles.push(title);
    });

    return {
      subtotalBeforeDiscount,
      totalDiscount,
      breakdown,
      orderDiscountTitles,
    };
  }

  // GET /api/print/token-info - РїСЂРѕРІРµСЂРєР° С‚РѕРєРµРЅР° Рё РёРЅС„РѕСЂРјР°С†РёСЏ Рѕ С‚РѕС‡РєРµ
  router.get("/token-info", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const tenantId = Number(tokenRow.tenant_id);
      const storeId = Number(tokenRow.store_id);
      const [stores] = await db.query(
        "SELECT name FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1",
        [tenantId, storeId]
      );
      const storeName = stores[0]?.name || `Филиал #${storeId}`;
      let tenantSoundNewOrder = null;
      let tenantSoundNewMessage = null;
      try {
        const [tenantRows] = await db.query(
          "SELECT sound_new_order_url, sound_new_message_url FROM ten_tenants WHERE id=? LIMIT 1",
          [tenantId]
        );
        tenantSoundNewOrder = tenantRows?.[0]?.sound_new_order_url || null;
        tenantSoundNewMessage = tenantRows?.[0]?.sound_new_message_url || null;
      } catch {}

      res.json({
        ok: true,
        data: {
          tenant_id: tenantId,
          store_id: storeId,
          store_name: storeName,
          notifications: {
            new_order_enabled: Number(tokenRow.notify_new_order_enabled || 0) === 1,
            new_message_enabled: Number(tokenRow.notify_new_message_enabled || 0) === 1,
            sound_new_order_url: tokenRow.sound_new_order_url || tenantSoundNewOrder || null,
            sound_new_message_url: tokenRow.sound_new_message_url || tenantSoundNewMessage || null
          }
        },
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // POST /api/print/agent/heartbeat - СЃРѕСЃС‚РѕСЏРЅРёРµ Р»РѕРєР°Р»СЊРЅРѕРіРѕ Р°РіРµРЅС‚Р° РїРµС‡Р°С‚Рё
  router.post("/agent/heartbeat", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const printerNameRaw = req.body?.printer_name;
      const printerOnlineRaw = req.body?.printer_online;
      const agentNameRaw = req.body?.agent_name;
      const agentVersionRaw = req.body?.agent_version;
      const runningRaw = req.body?.running;
      const installationId = String(req.body?.installation_id || "").trim().slice(0, 128);

      const printerName = printerNameRaw == null ? null : String(printerNameRaw).trim().slice(0, 255);
      const printerOnline = printerOnlineRaw === true || printerOnlineRaw === "true" || printerOnlineRaw === 1 || printerOnlineRaw === "1" ? 1 : 0;
      const agentName = agentNameRaw == null ? null : String(agentNameRaw).trim().slice(0, 255);
      const agentVersion = agentVersionRaw == null ? null : String(agentVersionRaw).trim().slice(0, 64);
      let running = runningRaw === false || runningRaw === "false" || runningRaw === 0 || runningRaw === "0" ? 0 : 1;

      const context = await resolvePrintContext(tokenRow, installationId);
      if (!context) {
        return res.status(409).json({ ok: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      }

      req.printAgent=context.agent;
      await db.query(
        `UPDATE print_agents
         SET device_name=?, agent_version=?, printer_name=?, last_heartbeat_at=NOW(),
             agent_running=?, updated_at=NOW()
         WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?`,
        [
          agentName || null,
          agentVersion || null,
          printerName || null,
          running,
          Number(context.agent.id),
          Number(tokenRow.tenant_id),
          Number(tokenRow.store_id),
          Number(tokenRow.id)
        ]
      );

      await db.query(
        `
        UPDATE print_api_tokens
        SET
          printer_name=?,
          agent_name=?,
          agent_version=?,
          last_heartbeat_at=NOW(),
          last_used_at=NOW(),
          agent_running=?
        WHERE id=? AND tenant_id=? AND store_id=?
        `,
        [
          printerName || null,
          agentName || null,
          agentVersion || null,
          running,
          Number(tokenRow.id),
          Number(tokenRow.tenant_id),
          Number(tokenRow.store_id)
        ]
      );

      const control=await readPrintControl(tokenRow);
      if(Number.isSafeInteger(req.body?.applied_print_control_version) && req.body.applied_print_control_version===control.version){
        req.printControlChanged=Number(context.agent.applied_print_control_version)!==control.version;
        await db.query('UPDATE print_agents SET applied_print_control_version=? WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?',[control.version,context.agent.id,tokenRow.tenant_id,tokenRow.store_id,tokenRow.id]);
      }
      return res.json({ ok: true, data:{print_control:control} });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  async function selectConnectionPrinters(tokenRow, agentId) {
    const [printers] = await db.query(
      `SELECT p.id, p.agent_id, p.system_name, p.display_name, p.is_default,
              p.status, p.last_seen_at, a.device_name,
              IF(p.agent_id=?,1,0) AS is_local,
              IF(a.agent_running=1 AND a.last_heartbeat_at >= DATE_SUB(NOW(), INTERVAL 15 SECOND),1,0) AS agent_online,
              COALESCE(q.queue_count,0) AS queue_count, COALESCE(q.failed_count,0) AS failed_count
       FROM print_printers p
       JOIN print_agents a ON a.id=p.agent_id AND a.tenant_id=p.tenant_id AND a.store_id=p.store_id AND a.token_id=p.token_id
       LEFT JOIN (
         SELECT target_printer_id, SUM(status IN ('pending','processing')) AS queue_count,
                SUM(status='failed') AS failed_count
         FROM print_jobs WHERE tenant_id=? AND store_id=? AND token_id=?
           AND deleted_at IS NULL AND status IN ('pending','processing','failed') AND target_printer_id IS NOT NULL
         GROUP BY target_printer_id
       ) q ON q.target_printer_id=p.id
       WHERE p.tenant_id=? AND p.store_id=? AND p.token_id=? AND p.removed_at IS NULL AND a.removed_at IS NULL
       ORDER BY is_local DESC, p.agent_id ASC, p.is_default DESC, p.display_name ASC, p.id ASC`,
      [agentId, tokenRow.tenant_id, tokenRow.store_id, tokenRow.id,
        tokenRow.tenant_id, tokenRow.store_id, tokenRow.id]
    );
    const [unassigned] = await db.query(
      `SELECT COUNT(*) AS queue_count FROM print_jobs
       WHERE tenant_id=? AND store_id=? AND token_id=?
         AND deleted_at IS NULL AND status IN ('pending','processing') AND target_printer_id IS NULL`,
      [tokenRow.tenant_id, tokenRow.store_id, tokenRow.id]
    );
    return { printers, unassigned_queue_count: Number(unassigned[0]?.queue_count || 0) };
  }

  // Read CRM names/default selection without rewriting unchanged device state.
  router.get("/printers", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key");
      if (!apiKey) return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      const context = await resolvePrintContext(tokenRow, req.query.installation_id);
      if (!context) return res.status(409).json({ ok: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      const data = await selectConnectionPrinters(tokenRow, Number(context.agent.id));
      return res.json({ ok: true, data });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // POST /api/print/printers/sync - sync local Windows printers for the token.
  router.post("/printers/sync", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, success: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, success: false, error: "API_KEY_INVALID" });
      }

      const printersRaw = req.body?.printers;
      if (!Array.isArray(printersRaw)) {
        return res.status(400).json({ ok: false, success: false, error: "PRINTERS_REQUIRED" });
      }

      const printersByName = new Map();
      for (const item of printersRaw) {
        if (!item || typeof item !== "object") continue;
        const systemName = String(item.system_name || "").trim().slice(0, 255);
        if (!systemName) continue;
        const displayNameRaw = String(item.display_name || systemName).trim();
        const statusRaw = String(item.status || "").trim().toLowerCase();
        printersByName.set(systemName, {
          systemName,
          displayName: (displayNameRaw || systemName).slice(0, 255),
          isDefault: item.is_default === true || item.is_default === "true" || item.is_default === 1 || item.is_default === "1" ? 1 : 0,
          status: statusRaw === "offline" ? "offline" : "online"
        });
      }

      const tenantId = Number(tokenRow.tenant_id);
      const storeId = Number(tokenRow.store_id);
      const tokenId = Number(tokenRow.id);
      const context = await resolvePrintContext(tokenRow, req.body?.installation_id);
      if (!context) {
        return res.status(409).json({ ok: false, success: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      }
      const agentId = Number(context.agent.id);
      const printerNames = Array.from(printersByName.keys());

      const [defaultRows] = await db.query(
        "SELECT id FROM print_printers WHERE tenant_id=? AND store_id=? AND agent_id=? AND is_default=1 AND removed_at IS NULL LIMIT 1",
        [tenantId, storeId, agentId]
      );
      let hasDefaultPrinter = defaultRows.length > 0;
      const [existingRows]=await db.query('SELECT system_name FROM print_printers WHERE tenant_id=? AND store_id=? AND agent_id=?',[tenantId,storeId,agentId]);
      const existingNames=new Set(existingRows.map(item=>String(item.system_name).toLowerCase()));
      for (const printer of printersByName.values()) {
        if(printer.status!=='online'&&!existingNames.has(printer.systemName.toLowerCase()))continue;
        await db.query(
          `
          INSERT INTO print_printers
            (tenant_id, store_id, token_id, agent_id, system_name, display_name, is_default, status, last_seen_at, created_at, updated_at)
          VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), NOW())
          ON DUPLICATE KEY UPDATE
            tenant_id=VALUES(tenant_id),
            store_id=VALUES(store_id),
            token_id=VALUES(token_id),
            agent_id=VALUES(agent_id),
            display_name=VALUES(display_name),
            is_default=IF(?, is_default, VALUES(is_default)),
            removed_at=IF(removed_at IS NOT NULL AND rediscovery_armed=1 AND VALUES(status)='online',NULL,removed_at),
            rediscovery_armed=IF(removed_at IS NULL,0,IF(VALUES(status)='offline',1,rediscovery_armed)),
            status=VALUES(status),
            last_seen_at=NOW(),
            updated_at=NOW()
          `,
          [
            tenantId,
            storeId,
            tokenId,
            agentId,
            printer.systemName,
            printer.displayName,
            printer.isDefault,
            printer.status,
            hasDefaultPrinter ? 1 : 0
          ]
        );
        if (printer.isDefault) hasDefaultPrinter = true;
      }

      if (printerNames.length > 0) {
        await db.query(
          `
          UPDATE print_printers
          SET status='offline', rediscovery_armed=IF(removed_at IS NOT NULL,1,rediscovery_armed), updated_at=NOW()
          WHERE tenant_id=? AND store_id=? AND agent_id=?
            AND system_name NOT IN (?)
          `,
          [tenantId, storeId, agentId, printerNames]
        );
      } else {
        await db.query(
          `
          UPDATE print_printers
          SET status='offline', rediscovery_armed=IF(removed_at IS NOT NULL,1,rediscovery_armed), updated_at=NOW()
          WHERE tenant_id=? AND store_id=? AND agent_id=?
          `,
          [tenantId, storeId, agentId]
        );
      }

      const data = await selectConnectionPrinters(tokenRow, agentId);
      await touchTokenUsage(tokenId);
      return res.json({ ok: true, success: true, data });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, success: false, error: "DB_ERROR" });
    }
  });

  // PUT /api/print/printers/rename - update display name for a synced printer.
  router.put("/printers/rename", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, success: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, success: false, error: "API_KEY_INVALID" });
      }

      const systemName = String(req.body?.system_name || "").trim().slice(0, 255);
      const displayName = String(req.body?.display_name || "").trim().slice(0, 255);
      if (!systemName) {
        return res.status(400).json({ ok: false, success: false, error: "SYSTEM_NAME_REQUIRED" });
      }
      if (!displayName) {
        return res.status(400).json({ ok: false, success: false, error: "DISPLAY_NAME_REQUIRED" });
      }

      const tenantId = Number(tokenRow.tenant_id);
      const storeId = Number(tokenRow.store_id);
      const tokenId = Number(tokenRow.id);
      const context = await resolvePrintContext(tokenRow, req.body?.installation_id);
      if (!context) {
        return res.status(409).json({ ok: false, success: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      }
      const agentId = Number(context.agent.id);
      const [result] = await db.query(
        `UPDATE print_printers
         SET display_name=?, updated_at=NOW()
         WHERE tenant_id=? AND store_id=? AND token_id=? AND agent_id=? AND system_name=?`,
        [displayName, tenantId, storeId, tokenId, agentId, systemName]
      );

      if (!result || !Number(result.affectedRows || 0)) {
        return res.status(404).json({ ok: false, success: false, error: "PRINTER_NOT_FOUND" });
      }

      const [printers] = await db.query(
        `SELECT system_name, display_name, is_default, status, last_seen_at
         FROM print_printers
         WHERE tenant_id=? AND store_id=? AND agent_id=?
         ORDER BY is_default DESC, display_name ASC, system_name ASC`,
        [tenantId, storeId, agentId]
      );

      await touchTokenUsage(tokenId);
      return res.json({ ok: true, success: true, data: { printers: printers || [] } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, success: false, error: "DB_ERROR" });
    }
  });

  // GET /api/print/jobs/next - РїРѕР»СѓС‡РёС‚СЊ СЃР»РµРґСѓСЋС‰СѓСЋ Р·Р°РґР°С‡Сѓ РїРµС‡Р°С‚Рё
  router.get("/jobs/next", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }
      const context = await resolvePrintContext(tokenRow, req.query?.installation_id);
      if (!context) return res.status(409).json({ ok: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      const job = await claimNextPrintJob(tokenRow, context);
      await touchTokenUsage(tokenRow.id);

      if (!job) {
        return res.json({ ok: true, data: null });
      }

      let jobPayload = job.pdf_base64 || "";
      const jobOrderId = Number(job.order_id || 0);
      if (!job.retry_of_job_id && jobOrderId > 0 && String(jobPayload).startsWith(HTML_JOB_PREFIX)) {
        const freshHtml = await buildOrderTemplateHtml(
          Number(tokenRow.tenant_id),
          Number(tokenRow.store_id),
          jobOrderId
        );
        const freshPayload = encodeHtmlJobPayload(freshHtml);
        if (freshPayload) {
          jobPayload = freshPayload;
          if (freshPayload !== String(job.pdf_base64 || "")) {
            const storeClock = await getStoreClock(Number(tokenRow.tenant_id), Number(tokenRow.store_id));
            const nowSql = storeClock.nowSql || helpers.formatUtcDateTime(Date.now());
            await db.query(
              `
              UPDATE print_jobs
              SET pdf_base64=?, updated_at=?
              WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?
              `,
              [
                freshPayload,
                nowSql,
                Number(job.id),
                Number(tokenRow.tenant_id),
                Number(tokenRow.store_id),
                Number(tokenRow.id)
              ]
            );
          }
        }
      }

      return res.json({
        ok: true,
        data: {
          job_id: Number(job.id),
          job_name: job.job_name || "CRM Receipt",
          attempts: Number(job.attempts || 0),
          retry_of_job_id: Number(job.retry_of_job_id || 0) || null,
          printed_copies: Number(job.printed_copies || 0),
          target_printer_id: Number(job.target_printer_id || 0) || null,
          printer_name: job.target_printer_system_name || null,
          order: {
            id: Number(job.order_id || 0) || null,
            public_id: job.public_id || null
          },
          pdf_base64: jobPayload
        }
      });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // POST /api/print/jobs/:id/ack - РїРѕРґС‚РІРµСЂР¶РґРµРЅРёРµ СѓСЃРїРµС€РЅРѕР№ РїРµС‡Р°С‚Рё
  // GET /api/print/messages/next?after_id=123 - СЃРѕР±С‹С‚РёРµ РЅРѕРІРѕРіРѕ РІС…РѕРґСЏС‰РµРіРѕ СЃРѕРѕР±С‰РµРЅРёСЏ С‡Р°С‚Р°
  router.get("/messages/next", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const afterId = Number(req.query.after_id || 0);
      const safeAfterId = Number.isFinite(afterId) && afterId > 0 ? afterId : 0;
      let rows = [];
      try {
        [rows] = await db.query(
          `
          SELECT id, client_id, text, created_at
          FROM chat_messages
          WHERE tenant_id=? AND direction='in' AND id > ?
          ORDER BY id ASC
          LIMIT 1
          `,
          [Number(tokenRow.tenant_id), safeAfterId]
        );
      } catch (err) {
        if (String(err?.code || "") === "ER_NO_SUCH_TABLE") {
          await touchTokenUsage(tokenRow.id);
          return res.json({ ok: true, data: null });
        }
        throw err;
      }

      await touchTokenUsage(tokenRow.id);

      if (!rows.length) {
        return res.json({ ok: true, data: null });
      }

      const row = rows[0] || {};
      return res.json({
        ok: true,
        data: {
          id: Number(row.id || 0) || null,
          client_id: Number(row.client_id || 0) || null,
          text: String(row.text || "").slice(0, 500),
          created_at: row.created_at || null
        }
      });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/print/poll?after_message_id=123
  // Единый polling канал: одновременно возвращает задачу печати и событие нового сообщения.
  router.get("/poll", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const tenantId = Number(tokenRow.tenant_id);
      const storeId = Number(tokenRow.store_id);

      const context = await resolvePrintContext(tokenRow, req.query?.installation_id);
      if (!context) return res.status(409).json({ ok: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      const rawAfterMessageId = Number(req.query.after_message_id ?? req.query.after_id ?? 0);
      const initCursorMode = Number.isFinite(rawAfterMessageId) && rawAfterMessageId < 0;
      // Cursor initialization must not claim and discard a print job.
      const job = initCursorMode || req.query.accept_jobs==='0' ? null : await claimNextPrintJob(tokenRow, context);
      let jobData = null;
      if (job) {
        let jobPayload = job.pdf_base64 || "";
        const jobOrderId = Number(job.order_id || 0);
        if (!job.retry_of_job_id && jobOrderId > 0 && String(jobPayload).startsWith(HTML_JOB_PREFIX)) {
          const freshHtml = await buildOrderTemplateHtml(tenantId, storeId, jobOrderId);
          const freshPayload = encodeHtmlJobPayload(freshHtml);
          if (freshPayload) {
            jobPayload = freshPayload;
            if (freshPayload !== String(job.pdf_base64 || "")) {
              const storeClock = await getStoreClock(tenantId, storeId);
              const nowSql = storeClock.nowSql || helpers.formatUtcDateTime(Date.now());
              await db.query(
                `
                UPDATE print_jobs
                SET pdf_base64=?, updated_at=?
                WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?
                `,
                [freshPayload, nowSql, Number(job.id), tenantId, storeId, Number(tokenRow.id)]
              );
            }
          }
        }
        jobData = {
          job_id: Number(job.id),
          job_name: job.job_name || "CRM Receipt",
          attempts: Number(job.attempts || 0),
          retry_of_job_id: Number(job.retry_of_job_id || 0) || null,
          printed_copies: Number(job.printed_copies || 0),
          target_printer_id: Number(job.target_printer_id || 0) || null,
          printer_name: job.target_printer_system_name || null,
          order: {
            id: Number(job.order_id || 0) || null,
            public_id: job.public_id || null
          },
          pdf_base64: jobPayload
        };
      }

      const afterMessageId = Number.isFinite(rawAfterMessageId) && rawAfterMessageId > 0 ? rawAfterMessageId : 0;

      let messageEvent = null;
      let messageCursor = afterMessageId;
      try {
        if (initCursorMode) {
          const [cursorRows] = await db.query(
            "SELECT MAX(id) AS last_id FROM chat_messages WHERE tenant_id=? AND direction='in'",
            [tenantId]
          );
          messageCursor = Number(cursorRows?.[0]?.last_id || 0) || 0;
        } else {
          const [rows] = await db.query(
            `
            SELECT id, client_id, text, created_at
            FROM chat_messages
            WHERE tenant_id=? AND direction='in' AND id > ?
            ORDER BY id ASC
            LIMIT 1
            `,
            [tenantId, afterMessageId]
          );
          if (rows.length) {
            const row = rows[0] || {};
            const eventId = Number(row.id || 0) || 0;
            messageCursor = eventId > 0 ? eventId : afterMessageId;
            messageEvent = {
              id: eventId || null,
              client_id: Number(row.client_id || 0) || null,
              text: String(row.text || "").slice(0, 500),
              created_at: row.created_at || null
            };
          }
        }
      } catch (err) {
        if (String(err?.code || "") !== "ER_NO_SUCH_TABLE") throw err;
      }

      await touchTokenUsage(tokenRow.id);
      return res.json({
        ok: true,
        data: {
          job: jobData,
          print_control: await readPrintControl(tokenRow),
          message_event: messageEvent,
          message_cursor: messageCursor
        }
      });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/print/jobs/cursor - С‚РµРєСѓС‰РёР№ РєСѓСЂСЃРѕСЂ Р·Р°РґР°С‡ РїРµС‡Р°С‚Рё (Р±РµР· РІС‹РґР°С‡Рё Р·Р°РґР°РЅРёСЏ)
  router.get("/jobs/cursor", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const [rows] = await db.query(
        `
        SELECT MAX(id) AS last_id
        FROM print_jobs
        WHERE tenant_id=? AND store_id=? AND token_id=?
        `,
        [Number(tokenRow.tenant_id), Number(tokenRow.store_id), Number(tokenRow.id)]
      );
      const lastId = Number(rows?.[0]?.last_id || 0) || 0;
      await touchTokenUsage(tokenRow.id);
      return res.json({ ok: true, data: { last_id: lastId } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/print/messages/cursor - С‚РµРєСѓС‰РёР№ РєСѓСЂСЃРѕСЂ РІС…РѕРґСЏС‰РёС… СЃРѕРѕР±С‰РµРЅРёР№ С‡Р°С‚Р° (Р±РµР· РІС‹РґР°С‡Рё СЃРѕР±С‹С‚РёСЏ)
  router.get("/messages/cursor", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      let lastId = 0;
      try {
        const [rows] = await db.query(
          `
          SELECT MAX(id) AS last_id
          FROM chat_messages
          WHERE tenant_id=? AND direction='in'
          `,
          [Number(tokenRow.tenant_id)]
        );
        lastId = Number(rows?.[0]?.last_id || 0) || 0;
      } catch (err) {
        if (String(err?.code || "") !== "ER_NO_SUCH_TABLE") throw err;
      }

      await touchTokenUsage(tokenRow.id);
      return res.json({ ok: true, data: { last_id: lastId } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // Revalidate the claim immediately before sending a document to Windows.
  router.get('/jobs/:id/ready',async(req,res)=>{
    try{
      const tokenRow=await resolveToken(String(req.get('X-Api-Key')||'').trim(),req);
      if(!tokenRow)return res.status(403).json({ok:false,error:'API_KEY_INVALID'});
      const context=await resolvePrintContext(tokenRow,req.query.installation_id);
      if(!context)return res.status(409).json({ok:false,error:'PRINT_AGENT_CONNECTION_MISMATCH'});
      const [rows]=await db.query(`SELECT id FROM print_jobs WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?
        AND status='processing' AND deleted_at IS NULL AND claimed_by_agent_id=?`,[Number(req.params.id),tokenRow.tenant_id,tokenRow.store_id,tokenRow.id,context.agent.id]);
      return res.json({ok:true,data:{ready:rows.length>0,print_control:await readPrintControl(tokenRow)}});
    }catch(error){console.error(error);return res.status(500).json({ok:false,error:'PRINT_JOB_VALIDATION_FAILED'});}
  });
  router.post('/jobs/:id/progress',async(req,res)=>{
    try{
      const tokenRow=await resolveToken(String(req.get('X-Api-Key')||'').trim(),req);
      if(!tokenRow)return res.status(403).json({ok:false,error:'API_KEY_INVALID'});
      const context=await resolvePrintContext(tokenRow,req.body?.installation_id);
      const copies=Number(req.body?.printed_copies);
      if(!context||!Number.isSafeInteger(copies)||copies<1)return res.status(400).json({ok:false,error:'BAD_PRINT_PROGRESS'});
      const [result]=await db.query(`UPDATE print_jobs SET printed_copies=GREATEST(printed_copies,?),updated_at=NOW()
        WHERE id=? AND tenant_id=? AND store_id=? AND token_id=? AND status='processing' AND claimed_by_agent_id=? AND printed_copies<?`,[copies,Number(req.params.id),tokenRow.tenant_id,tokenRow.store_id,tokenRow.id,context.agent.id,copies]);
      req.printJobChanged=result.affectedRows>0;
      if(!req.printJobChanged){
        const [existing]=await db.query(`SELECT id FROM print_jobs WHERE id=? AND tenant_id=? AND store_id=? AND token_id=? AND status='processing' AND claimed_by_agent_id=? AND printed_copies>=?`,[Number(req.params.id),tokenRow.tenant_id,tokenRow.store_id,tokenRow.id,context.agent.id,copies]);
        return res.status(existing.length?200:409).json({ok:existing.length>0});
      }
      return res.json({ok:true});
    }catch(error){console.error(error);return res.status(500).json({ok:false,error:'PRINT_PROGRESS_FAILED'});}
  });
  router.post('/jobs/:id/release',async(req,res)=>{
    try{
      const tokenRow=await resolveToken(String(req.get('X-Api-Key')||'').trim(),req);
      if(!tokenRow)return res.status(403).json({ok:false,error:'API_KEY_INVALID'});
      const context=await resolvePrintContext(tokenRow,req.body?.installation_id);
      if(!context)return res.status(409).json({ok:false,error:'PRINT_AGENT_CONNECTION_MISMATCH'});
      const [changed]=await db.query(`UPDATE print_jobs SET status='pending',locked_at=NULL,claimed_by_agent_id=NULL,attempts=GREATEST(0,attempts-1),updated_at=NOW()
        WHERE id=? AND tenant_id=? AND store_id=? AND token_id=? AND status='processing' AND claimed_by_agent_id=?`,[Number(req.params.id),tokenRow.tenant_id,tokenRow.store_id,tokenRow.id,context.agent.id]);
      req.printJobChanged=changed.affectedRows>0;
      return res.json({ok:true});
    }catch(error){console.error(error);return res.status(500).json({ok:false,error:'PRINT_JOB_RELEASE_FAILED'});}
  });

  router.post("/jobs/:id/ack", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }
      const context = await resolvePrintContext(tokenRow, req.body?.installation_id);
      if (!context) return res.status(409).json({ ok: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      const agentId = Number(context.agent.id);

      const jobId = Number(req.params.id);
      if (!Number.isFinite(jobId) || jobId <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_JOB_ID" });
      }
      const storeClock = await getStoreClock(Number(tokenRow.tenant_id), Number(tokenRow.store_id));
      const nowSql = storeClock.nowSql || helpers.formatUtcDateTime(Date.now());

      const [result] = await db.query(
        `
        UPDATE print_jobs
        SET status='done', locked_at=NULL, acked_at=?, claimed_by_agent_id=?, last_error=NULL, updated_at=?
        WHERE id=? AND tenant_id=? AND store_id=? AND token_id=? AND status='processing'
          AND ((target_agent_id IS NULL AND (claimed_by_agent_id IS NULL OR claimed_by_agent_id=?)) OR claimed_by_agent_id=?)
        `,
        [nowSql, agentId, nowSql, jobId, Number(tokenRow.tenant_id), Number(tokenRow.store_id), Number(tokenRow.id), agentId, agentId]
      );

      if (!Number(result.affectedRows || 0)) {
        const [rows] = await db.query(
          `
          SELECT status
          FROM print_jobs
          WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?
          LIMIT 1
          `,
          [jobId, Number(tokenRow.tenant_id), Number(tokenRow.store_id), Number(tokenRow.id)]
        );
        if (!rows.length) {
          return res.status(404).json({ ok: false, error: "JOB_NOT_FOUND" });
        }
        if (rows[0].status !== "done") {
          return res.status(409).json({ ok: false, error: "JOB_NOT_IN_PROCESSING" });
        }
      }

      await touchTokenUsage(tokenRow.id);
      return res.json({ ok: true });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // POST /api/print/jobs/:id/fail - РѕС€РёР±РєР° РїРµС‡Р°С‚Рё
  router.post("/jobs/:id/fail", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }
      const context = await resolvePrintContext(tokenRow, req.body?.installation_id);
      if (!context) return res.status(409).json({ ok: false, error: "PRINT_AGENT_CONNECTION_MISMATCH" });
      const agentId = Number(context.agent.id);

      const jobId = Number(req.params.id);
      if (!Number.isFinite(jobId) || jobId <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_JOB_ID" });
      }
      const storeClock = await getStoreClock(Number(tokenRow.tenant_id), Number(tokenRow.store_id));
      const nowSql = storeClock.nowSql || helpers.formatUtcDateTime(Date.now());

      const errorText = String(req.body?.error || "PRINT_FAILED").slice(0, 2000);
      const [result] = await db.query(
        `
        UPDATE print_jobs
        SET
          status=CASE WHEN ? OR attempts >= 5 THEN 'failed' ELSE 'pending' END,
          locked_at=NULL,
          last_error=?,
          updated_at=?
        WHERE id=? AND tenant_id=? AND store_id=? AND token_id=? AND status='processing'
          AND ((target_agent_id IS NULL AND claimed_by_agent_id=?) OR claimed_by_agent_id=?)
        `,
        [req.body?.terminal===true?1:0, errorText, nowSql, jobId, Number(tokenRow.tenant_id), Number(tokenRow.store_id), Number(tokenRow.id), agentId, agentId]
      );

      if (!Number(result.affectedRows || 0)) {
        const [rows] = await db.query(
          `
          SELECT status, attempts
          FROM print_jobs
          WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?
          LIMIT 1
          `,
          [jobId, Number(tokenRow.tenant_id), Number(tokenRow.store_id), Number(tokenRow.id)]
        );
        if (!rows.length) {
          return res.status(404).json({ ok: false, error: "JOB_NOT_FOUND" });
        }
        return res.status(409).json({
          ok: false,
          error: "JOB_NOT_IN_PROCESSING",
          data: { status: rows[0].status, attempts: Number(rows[0].attempts || 0) }
        });
      }

      const [rows] = await db.query(
        `
        SELECT status, attempts
        FROM print_jobs
        WHERE id=? AND tenant_id=? AND store_id=? AND token_id=?
        LIMIT 1
        `,
        [jobId, Number(tokenRow.tenant_id), Number(tokenRow.store_id), Number(tokenRow.id)]
      );

      await touchTokenUsage(tokenRow.id);
      return res.json({
        ok: true,
        data: {
          status: rows[0]?.status || null,
          attempts: Number(rows[0]?.attempts || 0)
        }
      });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/print/template/:orderId - РїРѕР»СѓС‡РёС‚СЊ С€Р°Р±Р»РѕРЅ РїРµС‡Р°С‚Рё РґР»СЏ Р·Р°РєР°Р·Р°
  router.get("/template/:orderId", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const tenantId = Number(tokenRow.tenant_id);
      const storeId = Number(tokenRow.store_id);
      const orderId = Number(req.params.orderId);
      const html = await buildOrderTemplateHtml(tenantId, storeId, orderId);
      if (!html) {
        return res.json({ ok: true, data: null });
      }

      res.json({
        ok: true,
        data: { html }
      });
    } catch (e) {
      console.error(`[PRINT API] Error fetching template for order ${req.params.orderId}:`, e.message);
      console.error(e.stack);
      res.status(500).json({ ok: false, error: "DB_ERROR", message: e.message });
    }
  });

  function generateReceiptHtmlForOrder(order, storeTimezone) {
    try {
      const receiptOrder = getDisplayOrder(order) || order;
      const hasRefunds = hasOrderRefunds(order);
      const createdAtRaw = String(receiptOrder.created_at || "");
      const createdAtDate = parseLocalDate(createdAtRaw);
      const day = createdAtDate ? String(createdAtDate.getDate()).padStart(2, "0") : "";
      const month = createdAtDate ? String(createdAtDate.getMonth() + 1).padStart(2, "0") : "";
      const year = createdAtDate ? createdAtDate.getFullYear() : "";
      const hours = createdAtDate ? String(createdAtDate.getHours()).padStart(2, "0") : "";
      const minutes = createdAtDate ? String(createdAtDate.getMinutes()).padStart(2, "0") : "";
      const dateStr = createdAtDate ? `${day}.${month}.${year}, ${hours}:${minutes}` : createdAtRaw;

      const methodTitle = receiptOrder.method_title || (receiptOrder.method_code === "pickup" ? "Самовывоз" : "Доставка");
      let address = receiptOrder.address;
      if (!address && receiptOrder.pickup_store_address) {
        address = receiptOrder.pickup_store_name
          ? `${receiptOrder.pickup_store_name}, ${receiptOrder.pickup_store_address}`
          : receiptOrder.pickup_store_address;
      }
      const isUrgent = receiptOrder.is_urgent || receiptOrder.urgent || receiptOrder.time_option_code === "urgent";
      const total = parseFloat(receiptOrder.total_price || receiptOrder.total || 0);
      const deliveryCost = Number(receiptOrder.delivery_cost || 0);
      const changeFromRaw = receiptOrder.change_from;
      const changeFrom = Number.isFinite(Number(changeFromRaw)) ? Number(changeFromRaw) : 0;
      const paymentTitle = receiptOrder.payment_method_title || receiptOrder.payment_title || "";
      const changeAmount = Math.max(0, changeFrom - total);
      const showChange = !hasRefunds && changeAmount > 0;
      const scheduleText = formatScheduleText(receiptOrder, storeTimezone, { includeTitle: true });

      function receiptTotalStr(val) {
        const n = Number(val);
        if (!Number.isFinite(n)) return "";
        if (n === 0) return "";
        return Math.round(n) === n ? String(Math.round(n)) : n.toFixed(2);
      }

      const receiptItems = Array.isArray(receiptOrder.items) ? receiptOrder.items.slice().sort((a, b) => {
        const aAuto = isAutoAddItem(a);
        const bAuto = isAutoAddItem(b);
        if (aAuto && !bAuto) return 1;
        if (!aAuto && bAuto) return -1;
        return 0;
      }) : [];
      const comboItems = receiptItems.filter((item) => String(item?.type || "") === "combo");
      const productItems = receiptItems.filter((item) => String(item?.type || "") !== "combo");
      const itemGroups = [];
      if (comboItems.length) itemGroups.push({ key: "combo", title: "КОМБО", items: comboItems });
      if (productItems.length) itemGroups.push({ key: "product", title: "ТОВАРЫ", items: productItems });

      function mergeVariantUnit(label, unit) {
        const cleanLabel = String(label || "").trim();
        const cleanUnit = String(unit || "").trim();
        if (!cleanLabel) return cleanUnit;
        if (!cleanUnit) return cleanLabel;
        const labelLower = cleanLabel.toLowerCase();
        const unitLower = cleanUnit.toLowerCase();
        if (labelLower.endsWith(` ${unitLower}`) || labelLower === unitLower) return cleanLabel;
        return `${cleanLabel} ${cleanUnit}`.trim();
      }

      function formatQtyUnitName(qtyRaw, unitRaw, nameRaw) {
        const qtyNum = Number(qtyRaw);
        const qtyText = Number.isFinite(qtyNum)
          ? String(Number.isInteger(qtyNum) ? qtyNum : Number(qtyNum.toFixed(3)))
          : String(qtyRaw ?? "").trim();
        const unitText = String(unitRaw || "").trim();
        const nameText = String(nameRaw || "").trim();
        return [qtyText, unitText, nameText].filter(Boolean).join(" ").trim();
      }

      function renderLinePrice(item, fallbackTotal = 0) {
        if (Number(item?.is_gift_reward || 0) === 1) {
          return "0";
        }
        const lineTotal = Number(item?.line_total ?? item?.total ?? item?.total_price ?? fallbackTotal);
        const oldLineTotal = Number(item?.old_line_total || item?.discount?.original_line_total || 0);
        const showOldPrice = oldLineTotal > lineTotal;
        return showOldPrice
          ? `<span class="receipt-old-price">${receiptTotalStr(oldLineTotal)}</span>${receiptTotalStr(lineTotal)}`
          : receiptTotalStr(lineTotal);
      }

      function renderComboItem(item) {
        const name = escapeHtml(item?.name || item?.combo_title || "Комбо");
        const qty = Math.max(1, Number(item?.quantity || item?.qty || 1));
        const qtyStr = `${qty} x`;
        const priceStr = renderLinePrice(item, 0);
        const selections = Array.isArray(item?.selections) ? item.selections : [];
        const compositionLines = [];

        selections.forEach((sel) => {
          const productName = String(sel?.product_name || "").trim() || "Товар";
          const variantHead = mergeVariantUnit(sel?.variant_label, sel?.variant_unit);
          const primaryLine = [variantHead, productName].filter(Boolean).join(" ").trim();
          if (primaryLine) {
            compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--group">1 x ${escapeHtml(primaryLine)}</div>`);
          }
          const ingredientsDisplay = Array.isArray(sel?.ingredients_display) ? sel.ingredients_display : [];
          ingredientsDisplay.forEach((ing) => {
            const ingQty = ing?.qty ?? ing?.quantity;
            const ingNumQty = Number(ingQty);
            if (!Number.isFinite(ingNumQty) || ingNumQty <= 0) return;
            const line = formatQtyUnitName(ingQty, ing?.unit, ing?.name);
            if (!line) return;
            compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
          });
          compositionLines.push(renderPrintOptionDetails(sel, escapeHtml, mergeVariantUnit, formatQtyUnitName));
        });

        const compositionHtml = compositionLines.length
          ? `<div class="receipt-composition">${compositionLines.join("")}</div>`
          : "";

        return `
          <div class="receipt-item">
            <div class="receipt-item-row">
              <span class="receipt-item-qty">${escapeHtml(qtyStr)}</span>
              <span class="receipt-item-name">${name}</span>
              ${priceStr ? `<span class="receipt-item-price">${priceStr}</span>` : ""}
            </div>
            ${compositionHtml}
          </div>
        `;
      }

      function renderProductItem(item) {
        const rawName = String(item?.product_name || item?.name || "Товар").trim() || "Товар";
        const qty = Math.max(1, Number(item?.quantity || item?.qty || 1));
        const basePrice = parseFloat(item?.price || 0);
        const qtyStr = `${qty} x`;
        const priceStr = renderLinePrice(item, basePrice * qty);
        const compositionLines = [];
        const giftSuffix = Number(item?.is_gift_reward || 0) === 1 ? " (Подарок)" : "";
        const variants = Array.isArray(item?.variants) ? item.variants : [];
        variants.forEach((v) => {
          const value = String(v?.label || v?.value || "").trim();
          const unit = String(v?.unit || v?.unit_short_title || v?.unitLabel || v?.unit_title || "").trim();
          const line = mergeVariantUnit(value, unit);
          if (line) compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
        });
        const ingredients = (Array.isArray(item?.ingredients) ? item.ingredients : [])
          .filter((ing) => Number(ing?.quantity ?? ing?.qty ?? 0) > 0);
        ingredients.forEach((ing) => {
          const line = formatQtyUnitName(
            ing?.quantity ?? ing?.qty,
            ing?.unit_label || ing?.unit || ing?.unitLabel || ing?.unit_short_title || ing?.unit_title || "",
            ing?.name || "Ингредиент"
          );
          if (line) compositionLines.push(`<div class="receipt-composition-item receipt-composition-item--sub">&bull; ${escapeHtml(line)}</div>`);
        });
        compositionLines.push(renderPrintOptionDetails(item, escapeHtml, mergeVariantUnit, formatQtyUnitName));
        const compositionHtml = compositionLines.length
          ? `<div class="receipt-composition">${compositionLines.join("")}</div>`
          : "";
        return `
          <div class="receipt-item">
            <div class="receipt-item-row">
              <span class="receipt-item-qty">${escapeHtml(qtyStr)}</span>
              <span class="receipt-item-name">${escapeHtml(rawName + giftSuffix)}</span>
              ${priceStr ? `<span class="receipt-item-price">${priceStr}</span>` : ""}
            </div>
            ${compositionHtml}
          </div>
        `;
      }

      let itemsHtml = "";
      if (itemGroups.length) {
        itemsHtml = itemGroups.map((group, idx) => {
          const bodyHtml = group.items
            .map((item) => group.key === "combo" ? renderComboItem(item) : renderProductItem(item))
            .join("");
          return `
            <div class="receipt-items-group receipt-items-group--${group.key}">
              <div class="receipt-items-group-title">${group.title}</div>
              <div class="receipt-items-group-list">${bodyHtml}</div>
            </div>
            ${idx < itemGroups.length - 1 ? '<div class="receipt-items-type-divider"></div>' : ''}
          `;
        }).join("");
      } else {
        itemsHtml = '<div class="receipt-empty">\u0412\u0441\u0435 \u043f\u043e\u0437\u0438\u0446\u0438\u0438 \u0432\u043e\u0437\u0432\u0440\u0430\u0449\u0435\u043d\u044b.</div>';
      }

      const receiptDiscountSummary = buildOrderDiscountSummary(receiptOrder);
      const discountAmount = Number(receiptDiscountSummary.totalDiscount || 0);
      const subtotal = Number(receiptDiscountSummary.subtotalBeforeDiscount || 0);
      const receiptPromoCode = String(receiptOrder?.promo_code || "").trim();
      const bonusSummary = buildOrderBonusSummary(receiptOrder);
      const showBonusRow = Boolean(bonusSummary.visible);
      const bonusValue = bonusSummary.blocked && !(bonusSummary.amount > 0)
        ? "0 ₽"
        : `+${money(bonusSummary.amount || 0)}`;

      return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Чек заказа #${receiptOrder.id}</title>
  <style>
    @media print {
      @page {
        size: 80mm auto;
        margin: 0;
      }
      * {
        margin: 0;
        padding: 0;
        box-sizing: border-box;
      }
      body {
        margin: 0;
        padding: 5mm 3mm;
        font-family: 'Courier New', monospace;
        font-size: 11pt;
        font-weight: bold;
        line-height: 1.3;
        width: 80mm;
        max-width: 80mm;
        box-sizing: border-box;
      }
      .no-print {
        display: none !important;
      }
    }
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 5mm 3mm;
      font-family: 'Courier New', monospace;
      font-size: 11pt;
      font-weight: bold;
      line-height: 1.3;
      width: 80mm;
      max-width: 80mm;
      box-sizing: border-box;
      background: white;
    }
    .receipt-header {
      text-align: center;
      font-weight: bold;
      font-size: 16pt;
      margin-bottom: 10px;
    }
    .receipt-date {
      text-align: center;
      margin-bottom: 10px;
      border-bottom: 1px dashed #000;
      padding-bottom: 10px;
    }
    .receipt-section {
      margin: 10px 0;
    }
    .receipt-section-title {
      font-weight: bold;
      margin-bottom: 5px;
    }
    .receipt-items-group {
      margin: 0;
      padding: 0;
    }
    .receipt-items-group-title {
      font-weight: bold;
      text-transform: uppercase;
      letter-spacing: .2px;
      margin: 2px 0 5px;
    }
    .receipt-items-group-list {
      margin: 0;
      padding: 0 0 0 2px;
    }
    .receipt-items-type-divider {
      border-top: 1px dashed #000;
      margin: 8px 0;
    }
    .receipt-item {
      margin: 0;
      padding: 3px 0 2px;
    }
    .receipt-item + .receipt-item {
      border-top: 1px dotted #000;
      margin-top: 3px;
      padding-top: 4px;
    }
    .receipt-item-row {
      display: flex;
      align-items: flex-start;
      gap: 6px;
    }
    .receipt-item-qty {
      flex-shrink: 0;
    }
    .receipt-item-name {
      flex: 1;
      min-width: 0;
      word-wrap: break-word;
    }
    .receipt-item-price {
      flex-shrink: 0;
      text-align: right;
    }
    .receipt-composition {
      margin: 2px 0 1px;
      font-size: 9pt;
    }
    .receipt-composition-item {
      margin: 1px 0;
      word-wrap: break-word;
    }
    .receipt-composition-item--group {
      margin-left: 8px;
    }
    .receipt-composition-item--sub {
      margin-left: 16px;
    }
    .receipt-total {
      text-align: center;
      font-weight: bold;
      font-size: 14pt;
      margin: 15px 0;
      border-top: 1px dashed #000;
      border-bottom: 1px dashed #000;
      padding: 10px 0;
    }
    .receipt-summary-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-top: 4px;
    }
    .receipt-summary-label {
      flex: 1;
    }
    .receipt-summary-value {
      flex-shrink: 0;
      text-align: right;
    }
    .receipt-urgent {
      text-align: center;
      font-weight: bold;
      color: #d00;
      margin: 10px 0;
    }
    .receipt-divider {
      border-top: 1px dashed #000;
      margin: 10px 0;
    }
    .receipt-when-block {
      font-weight: bold;
    }
    .receipt-when-text {
      font-weight: bold;
    }
    .receipt-old-price {
      text-decoration: line-through;
      margin-right: 4px;
    }
    .receipt-empty {
      text-align: center;
      padding: 8px 0;
    }
  </style>
</head>
<body>
  <div class="receipt-header">ЗАКАЗ #${receiptOrder.id}</div>
  <div class="receipt-date">${dateStr}</div>
  
  <div class="receipt-divider"></div>
  ${(scheduleText || isUrgent) ? `
  <div class="receipt-section receipt-when-block">
    <div class="receipt-when-text">${escapeHtml(scheduleText || (isUrgent ? "Быстрее" : ""))}</div>
  </div>
  <div class="receipt-divider"></div>
  ` : ""}
  
  <div class="receipt-section">
    ${receiptOrder.customer_name ? `<div>${escapeHtml(receiptOrder.customer_name)}</div>` : ""}
    ${receiptOrder.customer_phone ? `<div>${escapeHtml(receiptOrder.customer_phone)}</div>` : ""}
  </div>
  
  <div class="receipt-section">
    <div>${escapeHtml(methodTitle || "-")}</div>
    <div>${escapeHtml(address || "-")}</div>
  </div>
  
  ${(receiptOrder.address_comment && receiptOrder.address_comment.trim()) ? `
  <div class="receipt-section">
    <div>${escapeHtml(receiptOrder.address_comment)}</div>
  </div>
  ` : ""}
  ${(receiptOrder.comment && receiptOrder.comment.trim()) ? `
  <div class="receipt-section">
    <div>${escapeHtml(receiptOrder.comment)}</div>
  </div>
  ` : ""}
  
  <div class="receipt-divider"></div>
  
  <div class="receipt-section">
    ${itemsHtml}
  </div>
  
  <div class="receipt-divider"></div>

  <div class="receipt-section">
    ${paymentTitle ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Оплата</div><div class="receipt-summary-value">${escapeHtml(paymentTitle)}</div></div>` : ""}
    ${showChange ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Сдача с</div><div class="receipt-summary-value">${money(changeFrom)}</div></div>` : ""}
    ${showChange ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Сдача</div><div class="receipt-summary-value">${money(changeAmount)}</div></div>` : ""}
    ${discountAmount > 0 ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Сумма товаров</div><div class="receipt-summary-value">${money(subtotal)}</div></div>` : ""}
    ${discountAmount > 0 ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Скидка</div><div class="receipt-summary-value">-${money(discountAmount)}</div></div>` : ""}
    ${receiptPromoCode ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Промокод</div><div class="receipt-summary-value">${escapeHtml(receiptPromoCode)}</div></div>` : ""}
    <div class="receipt-summary-row"><div class="receipt-summary-label">Доставка</div><div class="receipt-summary-value">${money(deliveryCost)}</div></div>
    ${showBonusRow ? `<div class="receipt-summary-row"><div class="receipt-summary-label">Бонусы</div><div class="receipt-summary-value">${bonusValue}</div></div>` : ""}
    <div class="receipt-total">ИТОГО: ${money(total)}</div>
  </div>
  
  <div style="margin-top: 20px; text-align: center; font-size: 10pt;">
    <div>Спасибо за заказ!</div>
  </div>
</body>
</html>
    `;
    } catch (err) {
      console.error("Error in generateReceiptHtmlForOrder:", err);
      throw err;
    }
  }

  // GET /api/print/orders
  router.get("/orders", async (req, res) => {
    try {
      const apiKey = req.get("X-Api-Key") || req.headers["x-api-key"];
      if (!apiKey) {
        return res.status(401).json({ ok: false, error: "API_KEY_REQUIRED" });
      }

      const tokenRow = await resolveToken(String(apiKey).trim(),req);
      if (!tokenRow) {
        return res.status(403).json({ ok: false, error: "API_KEY_INVALID" });
      }

      const tenantId = Number(tokenRow.tenant_id);
      const storeId = Number(tokenRow.store_id);
      
      // РџСЂРѕРІРµСЂСЏРµРј РїР°СЂР°РјРµС‚СЂ status_id РІ Р·Р°РїСЂРѕСЃРµ
      let statusId = req.query.status_id ? Number(req.query.status_id) : null;
      
      // Р•СЃР»Рё status_id РЅРµ СѓРєР°Р·Р°РЅ, РёС‰РµРј СЃС‚Р°С‚СѓСЃ РїРѕ РєРѕРґСѓ "new"
      if (!statusId) {
        statusId = await findNewStatusId(tenantId, storeId);
      }
      
      if (!statusId) {
        return res.json({ ok: true, data: [] });
      }

      const limitRaw = Number(req.query.limit || 100);
      const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, limitRaw)) : 100;

      const storeTimezone = await getStoreTimezone(tenantId, storeId);
      
      // РџРѕРґРіРѕС‚РѕРІРёРј WHERE СѓСЃР»РѕРІРёРµ РґР»СЏ С„РёР»СЊС‚СЂР°С†РёРё РїРѕ РґР°С‚Рµ
      let dateCondition = "";
      let queryParams = [tenantId, storeId, statusId];
      
      // Р•СЃР»Рё СѓРєР°Р·Р°РЅ РїР°СЂР°РјРµС‚СЂ "today", С„РёР»СЊС‚СЂСѓРµРј РЅР° Р·Р°РєР°Р·С‹ Р·Р° СЃРµРіРѕРґРЅСЏ РІ С‡Р°СЃРѕРІРѕРј РїРѕСЏСЃРµ С…СЂР°РЅРёР»РёС‰Р°
      if (req.query.today === "true" || req.query.today === "1") {
        // РџР°СЂСЃРёРј С‡Р°СЃРѕРІРѕР№ РїРѕСЏСЃ (РЅР°РїСЂРёРјРµСЂ, "+0", "+3", "-5")
        const tzMatch = String(storeTimezone).match(/^([+-]?\d+)$/);
        let tzOffset = 0;
        if (tzMatch) {
          tzOffset = parseInt(tzMatch[1]);
        }
        
        // UTC РґР°С‚Р° СЃРµР№С‡Р°СЃ
        const now = new Date();
        // Р”Р°С‚Р° РІ С‡Р°СЃРѕРІРѕРј РїРѕСЏСЃРµ С…СЂР°РЅРёР»РёС‰Р° (РґРѕР±Р°РІР»СЏРµРј СЃРјРµС‰РµРЅРёРµ)
        const offset = tzOffset * 60 * 60 * 1000;
        const storeNow = new Date(now.getTime() + offset);
        
        // РќР°С‡Р°Р»Рѕ РґРЅСЏ РІ UTC РєРѕС‚РѕСЂРѕРµ СЃРѕРѕС‚РІРµС‚СЃС‚РІСѓРµС‚ РЅР°С‡Р°Р»Сѓ РґРЅСЏ РІ С‡Р°СЃРѕРІРѕРј РїРѕСЏСЃРµ С…СЂР°РЅРёР»РёС‰Р°
        // Р”РµРЅСЊ РїРѕ UTC = Р”РµРЅСЊ РІ store timezone РјРёРЅСѓСЃ СЃРґРІРёРі
        const storeDateStr = storeNow.toISOString().split('T')[0];
        
        dateCondition = " AND DATE(o.created_at) = ?";
        queryParams.push(storeDateStr);
      } else if (req.query.start_date && req.query.end_date) {
        // Р•СЃР»Рё СѓРєР°Р·Р°РЅС‹ start_date Рё end_date
        dateCondition = " AND DATE(o.created_at) >= ? AND DATE(o.created_at) <= ?";
        queryParams.push(String(req.query.start_date));
        queryParams.push(String(req.query.end_date));
      }
      
      queryParams.push(limit);

      const [rows] = await db.query(
        `
        SELECT
          o.id,
          o.public_id,
          DATE_FORMAT(o.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
          o.customer_id,
          o.customer_name,
          o.customer_phone,
          o.promo_code,
          o.address,
          o.comment,
          o.cutlery_qty,
          o.change_from,
          o.total_price,
          o.delivery_cost,
          o.items,
          o.scheduled_at,
          o.delivery_type_id,
          o.payment_id,
          o.time_option_id,
          o.status_id,

          s.code AS statusCode,
          s.title AS statusTitle,
          s.color AS statusColor,

          p.code AS paymentCode,
          p.title AS paymentTitle,

          m.code AS methodCode,
          m.title AS methodTitle,

          t.code AS timeOptionCode,
          t.title AS timeOptionTitle,

          c.telegram_user_id AS customerTelegramId,

          o.pickup_store_id,
          ps.name AS pickupStoreName,
          ps.address AS pickupStoreAddress
        FROM order_orders o
        LEFT JOIN order_statuses s
          ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
        LEFT JOIN order_payments p
          ON p.tenant_id=o.tenant_id AND p.store_id=o.store_id AND p.id=o.payment_id
        LEFT JOIN order_delivery_types m
          ON m.tenant_id=o.tenant_id AND m.store_id=o.store_id AND m.id=o.delivery_type_id
        LEFT JOIN order_time_options t
          ON t.tenant_id=o.tenant_id AND t.store_id=o.store_id AND t.id=o.time_option_id
        LEFT JOIN cust_customers c
          ON c.tenant_id=o.tenant_id AND c.store_id=o.store_id AND c.id=o.customer_id
        LEFT JOIN ten_stores ps
          ON ps.tenant_id=o.tenant_id AND ps.id=o.pickup_store_id
        WHERE o.tenant_id=? AND o.store_id=? AND o.status_id=? AND o.is_active=1
          AND (o.online_payment_required=0 OR o.online_payment_status IN ('paid','not_required'))${dateCondition}
        ORDER BY o.created_at ASC, o.id ASC
        LIMIT ?
        `,
        queryParams
      );

      const data = rows.map((r) => {
        let items = [];
        try {
          const parsed = r.items ? JSON.parse(r.items) : [];
          if (Array.isArray(parsed)) items = parsed;
        } catch {}

        const itemsTotal = items.reduce((sum, item) => sum + Number(item.line_total || 0), 0);
        const totalPrice = Number(r.total_price || 0);
        let deliveryCost = 0;
        if ((r.methodCode ?? null) === "delivery") {
          const diff = totalPrice - itemsTotal;
          const computed = diff > 0 ? diff : 0;
          const stored = r.delivery_cost != null ? Number(r.delivery_cost || 0) : null;
          deliveryCost = stored && stored > 0 ? stored : computed;
        }

        return {
          ...r,
          created_at: helpers.utcToStoreDateTime(r.created_at, storeTimezone),
          items,
          total_price: totalPrice,
          items_total: itemsTotal,
          delivery_cost: deliveryCost,

          status_code: r.statusCode ?? null,
          status_title: r.statusTitle ?? null,
          status_color: r.statusColor ?? null,

          payment_code: r.paymentCode ?? null,
          payment_title: r.paymentTitle ?? null,

          method_code: r.methodCode ?? null,
          method_title: r.methodTitle ?? null,

          time_option_code: r.timeOptionCode ?? null,
          time_option_title: r.timeOptionTitle ?? null,

          telegram_user_id: r.customerTelegramId ?? null,

          pickup_store_id: r.pickup_store_id ?? null,
          pickup_store_name: r.pickupStoreName ?? null,
          pickup_store_address: r.pickupStoreAddress ?? null,
        };
      });

      await db.query(
        "UPDATE print_api_tokens SET last_used_at=NOW() WHERE id=?",
        [tokenRow.id]
      );

      res.json({ ok: true, data });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  return router;
}

makePrintApiRouter.createOrderPrintTemplateBuilder = createOrderPrintTemplateBuilder;
module.exports = makePrintApiRouter;



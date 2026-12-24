
const express = require("express");
const crypto = require("crypto");
const {orderCustomerDisplayNameSql,orderCustomerDisplayPhotoSql} = require('../helpers/orderCustomerDisplay');
const {syncAutoAddOrderUsage} = require('../helpers/orderOnlinePricing');
const customerBonus=require('../helpers/customerBonus');
const productPassportSnapshots = require("../../services/product-passport-snapshots");
const { sendOrderToPrintBot, enqueueSingleLabelPrintJob } = require("../printPush");
const {isOrderEligibleForFulfillment,subscriptionDaySql,subscriptionDayPricing} = require("../helpers/orderFulfillment");
const {getOrderPaymentSummary}=require('../helpers/orderPaymentSummary');
const {createOrderOnlinePayment}=require('../../data/order-online-payment');
const {createPaymentCore}=require('../../services/payment-service/src/payment-core');
const {paymentPermissions}=require('../middleware/auth');
const {
  applyStockDeductionForOrderItems,
  checkStockAvailabilityForOrderItems,
  annotateOrderPackaging,
} = require("../helpers/orderStock");
const discountHelpers = require("../helpers/discounts");
const {
  roundMoney,
  buildOrderRefundState,
  buildRefundPlan,
} = require("../helpers/orderRefunds");
const {
  buildDefaultQuote,
  buildDeliveryQuote,
  loadDefaultDeliverySettings,
} = require("../../data/delivery-quote");
const { getTenantMapConfig } = require("../../data/tenant-map-config");
const {
  loadCustomerAddressById,
  normalizeCustomerAddressPayload,
} = require("../../data/customer-address");
const {
  getCheckoutBenefitsPreviewProvider,
} = require("../../services/checkout-benefits-preview-provider");
const {
  getOrderBenefitsAccrualProvider,
} = require("../../services/order-benefits-accrual-provider");
const makePrintApiRouter = require("../print");
const chatTempRuntime = require("../chatTemp");

module.exports = function makeAdminOrdersRouter({ db, helpers, ordersEvents, can, validateCheckoutPreorders, validateAutoAddOrder }) {
  const router = express.Router();
  router.post(['/preorder-availability','/:id/preorder-availability'], async (req, res) => {
    const tenantId = helpers.getTenantId(req), storeId = helpers.getStoreId(req);
    try {
      let existingOrder = null;
      if (Number(req.params.id) > 0) {
        const [rows] = await db.query("SELECT items, DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at, preorder_snapshot_json, (SELECT code FROM order_delivery_types WHERE tenant_id=order_orders.tenant_id AND id=order_orders.delivery_type_id) AS method_code, DATE_FORMAT(scheduled_at,'%Y-%m-%d %H:%i:%s') AS scheduled_at FROM order_orders WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1", [tenantId,storeId,Number(req.params.id)]);
        if (!rows.length) return res.status(404).json({ok:false,error:'NOT_FOUND'});
        existingOrder = rows[0];
      }
      const [stores] = await db.query('SELECT timezone FROM ten_stores WHERE tenant_id=? AND id=?',[tenantId,storeId]);
      if (!stores.length) return res.status(400).json({ok:false,error:'BAD_STORE'});
      const data = await validateCheckoutPreorders(db,{tenantId,storeId,items:Array.isArray(req.body?.items)?req.body.items:[],methodCode:req.body?.method_code,timezone:stores[0].timezone,existingOrder,preview:true});
      res.json({ok:true,data});
    } catch (error) {
      if (String(error.code || '').startsWith('PREORDER_')) return res.status(409).json({ok:false,error:error.code});
      console.error(error);
      res.status(500).json({ok:false,error:'DB_ERROR'});
    }
  });
  const orderPrintTemplateBuilder = typeof makePrintApiRouter.createOrderPrintTemplateBuilder === "function"
    ? makePrintApiRouter.createOrderPrintTemplateBuilder({ db, helpers })
    : null;
  let orderDeliveryTypeColumnsReady = false;
  let ensureOrderDeliveryTypeColumnsPromise = null;
  let orderBenefitsMetaColumnReady = false;
  let ensureOrderBenefitsMetaColumnPromise = null;
  let refundTablesReady = false;
  let ensureRefundTablesPromise = null;

  function canReceiveCourierPayment(req, order) {
    const assigned = Number(order.assigned_user_id || 0);
    return assigned === 0
      ? req.permission?.key === "courier.orders.accept_payment" && req.permission.accessRule === "all"
      : assigned === Number(req.user?.userId);
  }

  router.param("id", async (req, res, next, rawId) => {
    try {
      const id = Number(rawId);
      if (!(id > 0) || typeof can !== "function") return next();
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const [rows] = await db.query(
        `SELECT id, tenant_id, store_id, assigned_user_id, created_by_user_id
         FROM order_orders
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1
         LIMIT 1`,
        [tenantId, storeId, id]
      );
      if (!rows.length) return next();
      const permissionKey = String(req.permission?.key || "orders.list.read");
      if (req.rbacContext === "courier" && permissionKey === "courier.orders.accept_payment") {
        if (!canReceiveCourierPayment(req, rows[0])) {
          return res.status(403).json({ ok: false, error: "RESOURCE_FORBIDDEN" });
        }
        const access = await can(req.user, permissionKey, rows[0]);
        if (!access.allowed) return res.status(403).json({ ok: false, error: access.error || "RESOURCE_FORBIDDEN" });
        req.orderAccessResource = rows[0];
        return next();
      }
      if (req.rbacContext === "courier" && permissionKey.startsWith("courier.")) {
        const assignedUserId = Number(rows[0].assigned_user_id || 0);
        if (assignedUserId === 0 || assignedUserId === Number(req.user?.userId || 0)) {
          req.orderAccessResource = rows[0];
          return next();
        }
        return res.status(403).json({ ok: false, error: "RESOURCE_FORBIDDEN" });
      }
      const access = await can(req.user, permissionKey, rows[0]);
      if (!access.allowed) {
        return res.status(403).json({ ok: false, error: access.error || "RESOURCE_FORBIDDEN" });
      }
      req.orderAccessResource = rows[0];
      return next();
    } catch (error) {
      console.error("ORDER_ACCESS_CHECK_FAILED:", error);
      return res.status(500).json({ ok: false, error: "AUTHORIZATION_ERROR" });
    }
  });

  function stableIdempotencyJson(value) {
    if (Array.isArray(value)) return value.map(stableIdempotencyJson);
    if (!value || typeof value !== "object") return value;
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = stableIdempotencyJson(value[key]);
      return out;
    }, {});
  }

  function readIdempotencyKey(req) {
    const key = String(req.headers["idempotency-key"] || "").trim().toLowerCase();
    if (!key) return null;
    if (key.length > 128) {
      const err = new Error("IDEMPOTENCY_KEY_INVALID");
      err.code = "IDEMPOTENCY_KEY_INVALID";
      throw err;
    }
    return key;
  }

  function buildMutationFingerprint(operation, orderId, body) {
    return crypto.createHash("sha256").update(JSON.stringify(stableIdempotencyJson({
      operation,
      orderId: Number(orderId),
      body: body && typeof body === "object" ? body : {},
    }))).digest("hex");
  }

  async function claimOrderMutationIdempotency(conn, req, { tenantId, storeId, orderId, operation, body }) {
    const key = readIdempotencyKey(req);
    if (!key) return { enabled: false };
    const actorUserId = Number(req.user?.userId || 0) || 0;
    const fingerprint = buildMutationFingerprint(operation, orderId, body);
    try {
      const [result] = await conn.query(
        `INSERT INTO order_mutation_idempotency
          (tenant_id, store_id, actor_user_id, operation, idempotency_key, request_fingerprint, state, order_id)
         VALUES (?, ?, ?, ?, ?, ?, 'processing', ?)`,
        [tenantId, storeId, actorUserId, operation, key, fingerprint, orderId]
      );
      return { enabled: true, claimed: true, id: Number(result?.insertId || 0), key, fingerprint };
    } catch (err) {
      if (String(err?.code || "") !== "ER_DUP_ENTRY") throw err;
      const [rows] = await conn.query(
        `SELECT id, request_fingerprint, state, response_status, response_json
           FROM order_mutation_idempotency
          WHERE tenant_id=? AND store_id=? AND actor_user_id=? AND operation=? AND idempotency_key=?
          LIMIT 1
          FOR UPDATE`,
        [tenantId, storeId, actorUserId, operation, key]
      );
      const existing = rows[0] || null;
      if (!existing) throw err;
      if (String(existing.request_fingerprint || "") !== fingerprint) {
        return { enabled: true, conflict: true, code: "IDEMPOTENCY_KEY_REUSED" };
      }
      if (String(existing.state || "") === "completed") {
        let responseBody = null;
        try { responseBody = JSON.parse(existing.response_json || "null"); } catch {}
        return {
          enabled: true,
          replay: true,
          responseStatus: Number(existing.response_status || 200) || 200,
          responseBody,
        };
      }
      return { enabled: true, inProgress: true, code: "IDEMPOTENCY_IN_PROGRESS" };
    }
  }

  async function completeOrderMutationIdempotency(conn, claim, responseStatus, responseBody) {
    if (!claim?.enabled || !claim.claimed || !(claim.id > 0)) return;
    await conn.query(
      `UPDATE order_mutation_idempotency
          SET state='completed', response_status=?, response_json=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND state='processing'`,
      [Number(responseStatus || 200), JSON.stringify(responseBody || { ok: true }), claim.id]
    );
  }

  function pruneCompletedOrderMutationIdempotency(tenantId, storeId) {
    return db.query(
      `DELETE FROM order_mutation_idempotency
        WHERE tenant_id=? AND store_id=? AND state='completed'
          AND updated_at < (CURRENT_TIMESTAMP - INTERVAL 30 DAY)
        LIMIT 200`,
      [tenantId, storeId]
    );
  }

  async function syncCustomerOrderMetrics(queryable, tenantId, customerIds) {
    const ids = [...new Set((Array.isArray(customerIds) ? customerIds : [customerIds])
      .map((value) => Number(value || 0))
      .filter((value) => Number.isFinite(value) && value > 0))];
    if (!ids.length) return;

    const placeholders = ids.map(() => '?').join(',');
    await queryable.query(
      `UPDATE cust_customers c
       LEFT JOIN (
         SELECT
           tenant_id,
           customer_id,
           COUNT(*) AS total_orders,
           COALESCE(SUM(COALESCE(total_price, 0)), 0) AS total_spent,
           MAX(created_at) AS last_order_date
         FROM order_orders
         WHERE tenant_id=? AND is_active=1 AND customer_id IN (${placeholders})
         GROUP BY tenant_id, customer_id
       ) order_metrics
         ON order_metrics.tenant_id = c.tenant_id
        AND order_metrics.customer_id = c.id
       SET
         c.total_orders = COALESCE(order_metrics.total_orders, 0),
         c.total_spent = COALESCE(order_metrics.total_spent, 0),
         c.last_order_date = order_metrics.last_order_date
       WHERE c.tenant_id=? AND c.id IN (${placeholders})`,
      [tenantId, ...ids, tenantId, ...ids]
    );
  }

  async function ensureOrderDeliveryTypeColumns() {
    if (orderDeliveryTypeColumnsReady) return true;
    if (ensureOrderDeliveryTypeColumnsPromise) return ensureOrderDeliveryTypeColumnsPromise;

    ensureOrderDeliveryTypeColumnsPromise = (async () => {
      const [columnRows] = await db.query('SHOW COLUMNS FROM order_delivery_types');
      const existing = new Set((columnRows || []).map((row) => String(row?.Field || '').trim()).filter(Boolean));
      const requiredColumns = [
        {
          name: 'require_client_data',
          sql: "TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Обязательны ли данные клиента (имя/телефон)'",
        },
        {
          name: 'show_on_site',
          sql: "TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Показывать способ на сайте'",
        },
      ];

      for (const column of requiredColumns) {
        if (existing.has(column.name)) continue;
        try {
          await db.query(`ALTER TABLE order_delivery_types ADD COLUMN \`${column.name}\` ${column.sql}`);
          existing.add(column.name);
        } catch (err) {
          if (String(err?.code || '') === 'ER_DUP_FIELDNAME') {
            existing.add(column.name);
            continue;
          }
          throw err;
        }
      }

      orderDeliveryTypeColumnsReady = requiredColumns.every((column) => existing.has(column.name));
      return orderDeliveryTypeColumnsReady;
    })()
      .catch((err) => {
        ensureOrderDeliveryTypeColumnsPromise = null;
        throw err;
      })
      .finally(() => {
        if (orderDeliveryTypeColumnsReady) {
          ensureOrderDeliveryTypeColumnsPromise = null;
        }
      });

    return ensureOrderDeliveryTypeColumnsPromise;
  }

  async function ensureRefundTables() {
    if (refundTablesReady) return true;
    if (ensureRefundTablesPromise) return ensureRefundTablesPromise;

    ensureRefundTablesPromise = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS order_refunds (
          id INT NOT NULL AUTO_INCREMENT,
          tenant_id INT NOT NULL,
          store_id INT NOT NULL,
          order_id INT NOT NULL,
          payment_id INT DEFAULT NULL,
          payment_code VARCHAR(50) NOT NULL,
          payment_title VARCHAR(100) DEFAULT NULL,
          payment_icon VARCHAR(255) DEFAULT NULL,
          items_total DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          delivery_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          total_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          comment TEXT DEFAULT NULL,
          is_full TINYINT(1) NOT NULL DEFAULT 0,
          created_by_user_id INT DEFAULT NULL,
          created_by_name VARCHAR(150) DEFAULT NULL,
          created_by_email VARCHAR(150) DEFAULT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY idx_order_refunds_order (tenant_id, store_id, order_id),
          KEY idx_order_refunds_created (tenant_id, store_id, created_at)
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS order_refund_items (
          id INT NOT NULL AUTO_INCREMENT,
          tenant_id INT NOT NULL,
          store_id INT NOT NULL,
          order_id INT NOT NULL,
          refund_id INT NOT NULL,
          source_item_index INT NOT NULL,
          item_snapshot LONGTEXT NOT NULL,
          refunded_qty DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          unit_price DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          line_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY idx_order_refund_items_refund (tenant_id, store_id, refund_id),
          KEY idx_order_refund_items_order (tenant_id, store_id, order_id, source_item_index)
        )
      `);
      refundTablesReady = true;
      return true;
    })()
      .catch((err) => {
        ensureRefundTablesPromise = null;
        throw err;
      })
      .finally(() => {
        if (refundTablesReady) ensureRefundTablesPromise = null;
      });

    return ensureRefundTablesPromise;
  }

  async function ensureOrderBenefitsMetaColumn() {
    if (orderBenefitsMetaColumnReady) return true;
    if (ensureOrderBenefitsMetaColumnPromise) return ensureOrderBenefitsMetaColumnPromise;

    ensureOrderBenefitsMetaColumnPromise = (async () => {
      const [columnRows] = await db.query("SHOW COLUMNS FROM order_orders");
      const existing = new Set((Array.isArray(columnRows) ? columnRows : []).map((row) => String(row?.Field || "").trim()).filter(Boolean));
      orderBenefitsMetaColumnReady = existing.has("benefits_meta_json");
      return orderBenefitsMetaColumnReady;
    })()
      .catch((err) => {
        ensureOrderBenefitsMetaColumnPromise = null;
        throw err;
      })
      .finally(() => {
        ensureOrderBenefitsMetaColumnPromise = null;
      });

    return ensureOrderBenefitsMetaColumnPromise;
  }

  function normalizeOrderBenefitsPreviewMode(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (raw === "all") return "all";
    if (raw === "customer") return "customer";
    return null;
  }

  function normalizeOrderBenefitsSelectedId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  function normalizeOrderBenefitsDiscountSource(value) {
    const raw = String(value || "").trim().toLowerCase();
    return ["discount", "reward_discount"].includes(raw) ? raw : null;
  }

  function normalizeOrderBenefitsPromoSource(value) {
    const raw = String(value || "").trim().toLowerCase();
    return ["promo_code", "reward_promo"].includes(raw) ? raw : null;
  }

  function parseOrderBenefitsMetaJson(rawValue) {
    if (!rawValue) return null;
    let parsed = rawValue;
    try {
      if (typeof rawValue === "string") {
        parsed = JSON.parse(rawValue);
      }
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const meta = {
      selected_discount_id: normalizeOrderBenefitsSelectedId(parsed?.selected_discount_id),
      selected_discount_source: normalizeOrderBenefitsDiscountSource(parsed?.selected_discount_source),
      selected_promo_source: normalizeOrderBenefitsPromoSource(parsed?.selected_promo_source),
      selected_promo_reward_id: normalizeOrderBenefitsSelectedId(parsed?.selected_promo_reward_id),
      benefits_preview_mode: normalizeOrderBenefitsPreviewMode(parsed?.benefits_preview_mode),
      bonus_redeem_enabled: parsed?.bonus_redeem_enabled === true || parsed?.bonus_redeem_enabled === "true" || Number(parsed?.bonus_redeem_enabled || 0) === 1,
      bonus_redeem_amount: Number.isFinite(Number(parsed?.bonus_redeem_amount)) && Number(parsed?.bonus_redeem_amount) > 0
        ? Number(parsed.bonus_redeem_amount)
        : null,
      bonus_accrual_amount: Number.isFinite(Number(parsed?.bonus_accrual_amount)) && Number(parsed?.bonus_accrual_amount) > 0
        ? Number(parsed.bonus_accrual_amount)
        : null,
      bonus_accrual_blocked_by_redeem: parsed?.bonus_accrual_blocked_by_redeem === true || parsed?.bonus_accrual_blocked_by_redeem === "true" || Number(parsed?.bonus_accrual_blocked_by_redeem || 0) === 1,
      bonus_account_id: Number.isFinite(Number(parsed?.bonus_account_id)) && Number(parsed?.bonus_account_id) > 0
        ? Number(parsed.bonus_account_id)
        : null,
      bonus_level_id: Number.isFinite(Number(parsed?.bonus_level_id)) && Number(parsed?.bonus_level_id) > 0
        ? Number(parsed.bonus_level_id)
        : null,
    };
    if (!meta.selected_discount_id) meta.selected_discount_source = null;
    if (meta.selected_promo_source === "reward_promo" && !meta.selected_promo_reward_id) {
      meta.selected_promo_source = null;
    }
    if (!meta.bonus_redeem_amount) meta.bonus_redeem_enabled = null;
    if (!meta.bonus_accrual_blocked_by_redeem) meta.bonus_accrual_blocked_by_redeem = null;
    const hasValues = Object.values(meta).some((value) => value !== null);
    return hasValues ? meta : null;
  }

  function parseOrderDiscountsJson(rawValue) {
    if (!rawValue) return [];
    if (Array.isArray(rawValue)) return rawValue;
    let parsed = rawValue;
    try {
      if (typeof rawValue === "string") {
        parsed = JSON.parse(rawValue);
      }
    } catch {
      return [];
    }
    return Array.isArray(parsed) ? parsed : [];
  }

  function getOrderBonusRedeemAmount(rawDiscounts, benefitsMetaRaw = null) {
    const benefitsMeta = benefitsMetaRaw && typeof benefitsMetaRaw === "object" && !Array.isArray(benefitsMetaRaw)
      ? benefitsMetaRaw
      : parseOrderBenefitsMetaJson(benefitsMetaRaw);
    let amount = 0;
    for (const entry of parseOrderDiscountsJson(rawDiscounts)) {
      const key = String(entry?.key || "").trim().toLowerCase();
      const sourceKind = String(entry?.source_kind || entry?.sourceKind || "").trim().toLowerCase();
      const title = String(entry?.title || entry?.name || "").trim().toLowerCase();
      if (key !== "bonus_redeem" && sourceKind !== "bonus" && title !== "бонусы") continue;
      amount = roundMoney(amount + Math.max(0, Number(entry?.discount_amount ?? entry?.amount ?? 0)));
    }
    if (!(amount > 0)) {
      amount = roundMoney(Math.max(0, Number(benefitsMeta?.bonus_redeem_amount || 0)));
    }
    return amount;
  }

  async function loadBonusProgramSettings(queryable, tenantId) {
    const [rows] = await queryable.query(
      `SELECT bonus_program_enabled, allow_redeem_and_accrue
         FROM mkt_bonus_program_settings
        WHERE tenant_id=?
        LIMIT 1`,
      [tenantId]
    );
    const row = Array.isArray(rows) && rows.length ? rows[0] : null;
    return {
      enabled: Number(row?.bonus_program_enabled || 0) === 1,
      allowRedeemAndAccrue: Number(row?.allow_redeem_and_accrue || 0) === 1,
    };
  }

  function toMysqlDateTime(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    const pad = (part) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function getBonusLevelRequirementProgressRows(progress) {
    if (!progress || typeof progress !== "object") return [];
    return [
      [progress.amountCurrent, progress.amountTarget],
      [progress.ordersCurrent, progress.ordersTarget],
      [progress.referralsCurrent, progress.referralsTarget],
      [progress.bonusAccruedCurrent, progress.bonusAccruedTarget],
      [progress.bonusRedeemedCurrent, progress.bonusRedeemedTarget],
    ].filter(([, target]) => Number(target || 0) > 0);
  }

  function isBonusLevelRequirementComplete(progress) {
    const rows = getBonusLevelRequirementProgressRows(progress);
    if (!rows.length) return false;
    const required = Math.min(rows.length, Math.max(1, Math.floor(Number(progress.matchCount || 1))));
    const matched = rows.filter(([current, target]) => Number(current || 0) >= Number(target || 0)).length;
    return matched >= required;
  }

  async function loadBonusLevelRequirementProgress(queryable, tenantId, customerId, account, level) {
    const amountTarget = Math.max(0, Number(level?.requirement_amount || 0));
    const ordersTarget = Math.max(0, Math.floor(Number(level?.requirement_orders || 0)));
    const referralsTarget = Math.max(0, Math.floor(Number(level?.requirement_referrals || 0)));
    const bonusAccruedTarget = Math.max(0, Number(level?.requirement_bonus_accrued || 0));
    const bonusRedeemedTarget = Math.max(0, Number(level?.requirement_bonus_redeemed || 0));
    const baseStart = account?.level_assigned_at || account?.joined_at;
    let sinceAt = toMysqlDateTime(baseStart);
    if (!sinceAt) return null;
    const periodDays = Math.max(0, Math.floor(Number(level?.requirement_period_days || 0)));
    if (periodDays > 0) {
      const periodStart = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);
      const baseDate = new Date(baseStart);
      sinceAt = toMysqlDateTime(baseDate > periodStart ? baseDate : periodStart);
    }

    const [[orderStats]] = await queryable.query(
      `SELECT COUNT(*) AS orders_count,
              COALESCE(SUM(COALESCE(o.total_price, 0)), 0) AS orders_amount
         FROM order_orders o
         LEFT JOIN order_statuses os
           ON os.tenant_id = o.tenant_id
          AND os.store_id = o.store_id
          AND os.id = o.status_id
        WHERE o.tenant_id = ?
          AND o.customer_id = ?
          AND o.is_active = 1
          AND o.bonus_completed_at >= ?
          AND LOWER(COALESCE(os.code, '')) NOT IN ('canceled', 'cancelled')
          AND os.is_final=1`,
      [tenantId, customerId, sinceAt]
    );
    const [[referralStats]] = await queryable.query(
      `SELECT COUNT(*) AS referrals_count
         FROM mkt_customer_referrals
        WHERE tenant_id = ?
          AND inviter_customer_id = ?
          AND status IN ('registered', 'first_purchase_paid')
          AND registered_at >= ?`,
      [tenantId, customerId, sinceAt]
    );
    const useCumulativeBonusAccrued = bonusAccruedTarget > 0 && !account.last_downgrade_at && !(periodDays > 0);
    const bonusAccruedSinceAt = useCumulativeBonusAccrued ? toMysqlDateTime(account?.joined_at) : sinceAt;
    const bonusStatsSinceAt = bonusAccruedSinceAt && bonusAccruedSinceAt < sinceAt ? bonusAccruedSinceAt : sinceAt;
    const bonusAccruedConsumed = useCumulativeBonusAccrued
      ? getBonusAccruedConsumedBeforeLevel(level?._allLevels, Number(level?.id || 0))
      : 0;
    const [[bonusStats]] = await queryable.query(
      `SELECT
          COALESCE(SUM(CASE WHEN type IN ('join', 'accrual', 'referral_accrual', 'level_up') AND created_at >= ? THEN amount ELSE 0 END), 0) AS bonus_accrued,
          COALESCE(SUM(CASE WHEN type = 'redeem' AND created_at >= ? THEN amount ELSE 0 END), 0) AS bonus_redeemed
         FROM mkt_customer_bonus_transactions
        WHERE tenant_id = ?
          AND customer_id = ?
          AND created_at >= ?`,
      [bonusAccruedSinceAt || sinceAt, sinceAt, tenantId, customerId, bonusStatsSinceAt]
    );
    return {
      amountCurrent: Number(orderStats?.orders_amount || 0),
      amountTarget,
      ordersCurrent: Number(orderStats?.orders_count || 0),
      ordersTarget,
      referralsCurrent: Number(referralStats?.referrals_count || 0),
      referralsTarget,
      bonusAccruedCurrent: Math.max(0, Number(bonusStats?.bonus_accrued || 0) - bonusAccruedConsumed),
      bonusAccruedTarget,
      bonusRedeemedCurrent: Number(bonusStats?.bonus_redeemed || 0),
      bonusRedeemedTarget,
      matchCount: Math.max(1, Number(level?.requirement_match_count || 1)),
    };
  }

  function getBonusAccruedTarget(level) {
    if (!level || String(level?.access_type || "").trim() !== "conditions") return 0;
    return Math.max(0, Number(level.requirement_bonus_accrued || 0));
  }

  function getBonusAccruedConsumedBeforeLevel(levels, targetLevelId) {
    const rows = Array.isArray(levels) ? levels : [];
    const targetId = Number(targetLevelId || 0);
    let consumed = 0;
    for (const row of rows) {
      if (Number(row?.id || 0) === targetId) break;
      consumed += getBonusAccruedTarget(row);
    }
    return consumed;
  }

  async function promoteOrderBonusAccountIfEligible(queryable, tenantId, customerId) {
    const [accountRows] = await queryable.query(
      `SELECT id, customer_id, level_id, balance, joined_at, level_assigned_at,last_downgrade_at
         FROM mkt_customer_bonus_accounts
        WHERE tenant_id = ? AND customer_id = ?
        LIMIT 1
        FOR UPDATE`,
      [tenantId, customerId]
    );
    const account = Array.isArray(accountRows) && accountRows.length ? accountRows[0] : null;
    if (!account?.joined_at || !(Number(account?.id || 0) > 0)) return null;

    const [levels] = await queryable.query(
      `SELECT id, sort_order, access_type, reward_bonus_amount,
              requirement_amount, requirement_orders, requirement_referrals,
              requirement_bonus_accrued, requirement_bonus_redeemed,
              requirement_match_count, requirement_period_days, retention_period_days
         FROM mkt_bonus_levels
        WHERE tenant_id = ? AND is_active = 1
        ORDER BY sort_order ASC, id ASC`,
      [tenantId]
    );
    const rows = Array.isArray(levels) ? levels : [];
    let currentAccount = { ...account };
    for (let guard = 0; guard < rows.length; guard += 1) {
      const currentLevelId = Number(currentAccount.level_id || 0);
      const currentIndex = rows.findIndex((row) => Number(row?.id || 0) === currentLevelId);
      if (currentIndex < 0) break;
      const nextLevel = rows.slice(currentIndex + 1).find((row) => String(row?.access_type || "").trim() === "conditions");
      if (!nextLevel) break;

      const progress = await loadBonusLevelRequirementProgress(
        queryable,
        tenantId,
        customerId,
        currentAccount,
        { ...nextLevel, _allLevels: rows }
      );
      if (!isBonusLevelRequirementComplete(progress)) break;

      const rewardAmount = roundMoney(Math.max(0, Number(nextLevel.reward_bonus_amount || 0)));
      const nextBalance = roundMoney(Number(currentAccount.balance || 0) + rewardAmount);
      const [updateResult] = await queryable.query(
        `UPDATE mkt_customer_bonus_accounts
            SET level_id = ?,
                balance = COALESCE(balance, 0) + ?,
                total_accrued = COALESCE(total_accrued, 0) + ?,
                level_assigned_at = NOW(),retention_started_at=NOW(),retention_until=DATE_ADD(NOW(),INTERVAL NULLIF(?,0) DAY)
          WHERE tenant_id = ? AND id = ? AND customer_id = ? AND level_id = ?`,
        [Number(nextLevel.id), rewardAmount, rewardAmount, Number(nextLevel.retention_period_days)||0, tenantId, Number(account.id), customerId, currentLevelId]
      );
      if (!(Number(updateResult?.affectedRows || 0) > 0)) break;

      await customerBonus.record(queryable,
        `INSERT INTO mkt_customer_bonus_transactions
           (tenant_id, account_id, customer_id, level_id, type, amount, balance_after, reason, created_at)
         VALUES (?, ?, ?, ?, 'level_up', ?, ?, ?, NOW())`,
        [tenantId, Number(account.id), customerId, Number(nextLevel.id), rewardAmount, nextBalance, "level_up"]
      );
      await queryable.query(
        `INSERT INTO mkt_customer_bonus_modal_events
           (tenant_id, customer_id, event_type, from_level_id, to_level_id, created_at)
         VALUES (?, ?, 'level_up', ?, ?, NOW())`,
        [tenantId, customerId, currentLevelId || null, Number(nextLevel.id)]
      );
      currentAccount = {
        ...currentAccount,
        level_id: Number(nextLevel.id),
        balance: nextBalance,
        level_assigned_at: new Date(),
      };
    }
    return currentAccount;
  }

  function parseOrderItemsJson(rawValue) {
    if (Array.isArray(rawValue)) return rawValue;
    if (!rawValue) return [];
    try {
      const parsed = typeof rawValue === "string" ? JSON.parse(rawValue) : rawValue;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }


  async function calculateStoredOrderBonusAccrual(queryable, tenantId, orderId, customerId, levelId) {
    if (!(tenantId > 0) || !(orderId > 0) || !(levelId > 0)) return null;
    const [[order]]=await queryable.query('SELECT items FROM order_orders WHERE tenant_id=? AND id=?',[tenantId,orderId]);
    return customerBonus.calculateAccrual(queryable,{tenantId,customerId,levelId,items:parseOrderItemsJson(order?.items)});
  }

  async function getBonusTransactionAmount(queryable, tenantId, orderId, type, reason) {
    const [rows] = await queryable.query(
      `SELECT COALESCE(SUM(amount), 0) AS amount
         FROM mkt_customer_bonus_transactions
        WHERE tenant_id=? AND type=? AND (order_id=? OR reason=?)`,
      [tenantId, type, orderId, reason]
    );
    return roundMoney(Math.max(0, Number(rows?.[0]?.amount || 0)));
  }

  async function reserveOrderBonusRedeem(queryable, {
    tenantId,
    orderId,
    customerId,
    discountsJson = null,
    benefitsMetaRaw = null,
  } = {}) {
    if(typeof queryable.getConnection==='function')return customerBonus.transaction(queryable,conn=>reserveOrderBonusRedeem(conn,{tenantId,orderId,customerId,discountsJson,benefitsMetaRaw}));
    await queryable.query('SELECT id FROM order_orders WHERE tenant_id=? AND id=? FOR UPDATE',[tenantId,orderId]);
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedOrderId = Number(orderId || 0);
    const normalizedCustomerId = Number(customerId || 0);
    if (!(normalizedTenantId > 0) || !(normalizedOrderId > 0) || !(normalizedCustomerId > 0)) return { reserved: 0 };

    const targetAmount = getOrderBonusRedeemAmount(discountsJson, benefitsMetaRaw);
    const reserveReason = `order:${normalizedOrderId}:bonus_reserve`;
    const releaseReason = `order:${normalizedOrderId}:bonus_release`;
    const redeemReason = `order:${normalizedOrderId}:bonus_redeem`;
    const alreadyRedeemed = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "redeem", redeemReason);
    if (alreadyRedeemed > 0) return { reserved: alreadyRedeemed };

    const reservedAmount = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "adjustment", reserveReason);
    const releasedAmount = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "refund", releaseReason);
    const activeReserved = roundMoney(Math.max(0, reservedAmount - releasedAmount));
    if (!(targetAmount > 0)) {
      if (activeReserved > 0) {
        await releaseOrderBonusReserve(queryable, { tenantId, orderId, customerId });
      }
      return { reserved: 0 };
    }

    const [accountRows] = await queryable.query(
      `SELECT id, customer_id, level_id, balance, status, joined_at
         FROM mkt_customer_bonus_accounts
        WHERE tenant_id=? AND customer_id=?
        LIMIT 1
        FOR UPDATE`,
      [normalizedTenantId, normalizedCustomerId]
    );
    const account = Array.isArray(accountRows) && accountRows.length ? accountRows[0] : null;
    if (!account?.joined_at || Number(account?.id || 0) <= 0) {
      const err = new Error("BONUS_ACCOUNT_NOT_FOUND");
      err.code = "BONUS_ACCOUNT_NOT_FOUND";
      throw err;
    }

    if (activeReserved > targetAmount) {
      const diff = roundMoney(activeReserved - targetAmount);
      const nextBalance = roundMoney(Number(account.balance || 0) + diff);
      await queryable.query(
        `UPDATE mkt_customer_bonus_accounts
            SET balance=?
          WHERE tenant_id=? AND id=?`,
        [nextBalance, normalizedTenantId, Number(account.id)]
      );
      await customerBonus.record(queryable,
        `INSERT INTO mkt_customer_bonus_transactions
           (tenant_id, account_id, customer_id, level_id, order_id, type, amount, balance_after, reason, created_at)
         VALUES (?, ?, ?, ?, ?, 'refund', ?, ?, ?, NOW())`,
        [normalizedTenantId, Number(account.id), normalizedCustomerId, account.level_id || null, normalizedOrderId, diff, nextBalance, releaseReason]
      );
      return { reserved: targetAmount };
    }

    const diff = roundMoney(targetAmount - activeReserved);
    if (!(diff > 0)) return { reserved: targetAmount };
    const currentBalance = roundMoney(Number(account.balance || 0));
    if (currentBalance < diff) {
      const err = new Error("BONUS_BALANCE_NOT_ENOUGH");
      err.code = "BONUS_BALANCE_NOT_ENOUGH";
      throw err;
    }
    const nextBalance = roundMoney(currentBalance - diff);
    await queryable.query(
      `UPDATE mkt_customer_bonus_accounts
          SET balance=?
        WHERE tenant_id=? AND id=?`,
      [nextBalance, normalizedTenantId, Number(account.id)]
    );
      await customerBonus.record(queryable,
        `INSERT INTO mkt_customer_bonus_transactions
           (tenant_id, account_id, customer_id, level_id, order_id, type, amount, balance_after, reason, created_at)
         VALUES (?, ?, ?, ?, ?, 'adjustment', ?, ?, ?, NOW())`,
        [normalizedTenantId, Number(account.id), normalizedCustomerId, account.level_id || null, normalizedOrderId, diff, nextBalance, reserveReason]
      );
    return { reserved: targetAmount };
  }

  async function releaseOrderBonusReserve(queryable, {
    tenantId,
    orderId,
    customerId,
  } = {}) {
    if(typeof queryable.getConnection==='function')return customerBonus.transaction(queryable,conn=>releaseOrderBonusReserve(conn,{tenantId,orderId,customerId}));
    await queryable.query('SELECT id FROM order_orders WHERE tenant_id=? AND id=? FOR UPDATE',[tenantId,orderId]);
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedOrderId = Number(orderId || 0);
    const normalizedCustomerId = Number(customerId || 0);
    if (!(normalizedTenantId > 0) || !(normalizedOrderId > 0) || !(normalizedCustomerId > 0)) return { released: 0 };
    const reserveReason = `order:${normalizedOrderId}:bonus_reserve`;
    const releaseReason = `order:${normalizedOrderId}:bonus_release`;
    const redeemReason = `order:${normalizedOrderId}:bonus_redeem`;
    const redeemedAmount = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "redeem", redeemReason);
    if (redeemedAmount > 0) return { released: 0 };
    const reservedAmount = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "adjustment", reserveReason);
    const releasedAmount = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "refund", releaseReason);
    const activeReserved = roundMoney(Math.max(0, reservedAmount - releasedAmount));
    if (!(activeReserved > 0)) return { released: 0 };
    const [accountRows] = await queryable.query(
      `SELECT id, customer_id, level_id, balance
         FROM mkt_customer_bonus_accounts
        WHERE tenant_id=? AND customer_id=?
        LIMIT 1
        FOR UPDATE`,
      [normalizedTenantId, normalizedCustomerId]
    );
    const account = Array.isArray(accountRows) && accountRows.length ? accountRows[0] : null;
    if (!(Number(account?.id || 0) > 0)) return { released: 0 };
    const nextBalance = roundMoney(Number(account.balance || 0) + activeReserved);
    await queryable.query(
      `UPDATE mkt_customer_bonus_accounts
          SET balance=?
        WHERE tenant_id=? AND id=?`,
      [nextBalance, normalizedTenantId, Number(account.id)]
    );
    await customerBonus.record(queryable,
      `INSERT INTO mkt_customer_bonus_transactions
         (tenant_id, account_id, customer_id, level_id, order_id, type, amount, balance_after, reason, created_at)
       VALUES (?, ?, ?, ?, ?, 'refund', ?, ?, ?, NOW())`,
      [normalizedTenantId, Number(account.id), normalizedCustomerId, account.level_id || null, normalizedOrderId, activeReserved, nextBalance, releaseReason]
    );
    return { released: activeReserved };
  }

  async function settleOrderBonus(queryable, {
    tenantId,
    orderId,
    customerId,
    discountsJson = null,
    benefitsMetaRaw = null,
  } = {}) {
    if(typeof queryable.getConnection==='function'){
      const conn=await queryable.getConnection();
      try{
        await conn.beginTransaction();
        const result=await settleOrderBonus(conn,{tenantId,orderId,customerId,discountsJson,benefitsMetaRaw});
        await conn.commit();return result;
      }catch(error){await conn.rollback();throw error;}finally{conn.release();}
    }
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedOrderId = Number(orderId || 0);
    const [[bonusOrder]]=await queryable.query(`SELECT guest_session_hash,bonus_customer_id,benefits_meta_json
      FROM order_orders WHERE tenant_id=? AND id=? FOR UPDATE`,[normalizedTenantId,normalizedOrderId]);
    if(bonusOrder)await queryable.query('UPDATE order_orders SET bonus_completed_at=COALESCE(bonus_completed_at,NOW()) WHERE tenant_id=? AND id=?',[normalizedTenantId,normalizedOrderId]);
    const guestOrigin=Boolean(bonusOrder?.guest_session_hash);
    const normalizedCustomerId = Number(guestOrigin?bonusOrder.bonus_customer_id:customerId)||0;
    if (!(normalizedTenantId > 0) || !(normalizedOrderId > 0) || !(normalizedCustomerId > 0)) return { redeemed: 0, accrued: 0 };
    const settleReferralRewards = async () => {
      if(guestOrigin)return null;
      const provider = getOrderBenefitsAccrualProvider();
      if (!provider || typeof provider.settleReferralRewards !== "function") return null;
      return provider.settleReferralRewards({
        queryable,
        tenantId: normalizedTenantId,
        orderId: normalizedOrderId,
        customerId: normalizedCustomerId,
      });
    };
    const benefitsMeta = parseOrderBenefitsMetaJson(guestOrigin?bonusOrder.benefits_meta_json:benefitsMetaRaw);
    const redeemAmount = guestOrigin?0:getOrderBonusRedeemAmount(discountsJson, benefitsMeta);
    if (redeemAmount > 0) {
      await reserveOrderBonusRedeem(queryable, {
        tenantId: normalizedTenantId,
        orderId: normalizedOrderId,
        customerId: normalizedCustomerId,
        discountsJson,
        benefitsMetaRaw: benefitsMeta,
      });
    }
    const [accountRows] = await queryable.query(
      `SELECT id, customer_id, level_id, balance,status
         FROM mkt_customer_bonus_accounts
        WHERE tenant_id=? AND customer_id=?
        LIMIT 1
        FOR UPDATE`,
      [normalizedTenantId, normalizedCustomerId]
    );
    const account = Array.isArray(accountRows) && accountRows.length ? accountRows[0] : null;
    if (!(Number(account?.id || 0) > 0) || (guestOrigin&&account.status!=='active')) {
      await releaseRewardUse(queryable,normalizedTenantId,normalizedOrderId);
      await settleReferralRewards();
      return { redeemed: 0, accrued: 0 };
    }

    const redeemReason = `order:${normalizedOrderId}:bonus_redeem`;
    const existingRedeem = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "redeem", redeemReason);
    let redeemed = 0;
    if (redeemAmount > 0 && !(existingRedeem > 0)) {
      await queryable.query(
        `UPDATE mkt_customer_bonus_accounts
            SET total_redeemed=COALESCE(total_redeemed,0)+?
          WHERE tenant_id=? AND id=?`,
        [redeemAmount, normalizedTenantId, Number(account.id)]
      );
      await customerBonus.record(queryable,
        `INSERT INTO mkt_customer_bonus_transactions
           (tenant_id, account_id, customer_id, level_id, order_id, type, amount, balance_after, reason, created_at)
         VALUES (?, ?, ?, ?, ?, 'redeem', ?, ?, ?, NOW())`,
        [normalizedTenantId, Number(account.id), normalizedCustomerId, account.level_id || null, normalizedOrderId, redeemAmount, Number(account.balance || 0), redeemReason]
      );
      redeemed = redeemAmount;
    }

    const settings = await loadBonusProgramSettings(queryable, normalizedTenantId);
    const blockedByRedeem = Boolean(benefitsMeta?.bonus_accrual_blocked_by_redeem)
      || (redeemAmount > 0 && !settings.allowRedeemAndAccrue);
    const [[rewardUse]]=await queryable.query('SELECT total,amount,rule_json FROM mkt_bonus_order_uses WHERE tenant_id=? AND order_id=? AND customer_id=? FOR UPDATE',
      [normalizedTenantId,normalizedOrderId,normalizedCustomerId]);
    const savedAccrual = parseOrderJsonObject(bonusOrder.benefits_meta_json)?.bonus_accrual_amount;
    const storedAccrualAmount = rewardUse ? Number(rewardUse.total) : savedAccrual === 0 ? 0
      : benefitsMeta?.bonus_accrual_amount != null && Number.isFinite(Number(benefitsMeta.bonus_accrual_amount))
      ? Number(benefitsMeta.bonus_accrual_amount)
      : null;
    const recalculatedAccrualAmount = blockedByRedeem || storedAccrualAmount != null
      ? null
      : await calculateStoredOrderBonusAccrual(
        queryable,
        normalizedTenantId,
        normalizedOrderId,
        normalizedCustomerId,
        Number(benefitsMeta?.bonus_level_id || account.level_id || 0)
      );
    const accrualAmount = blockedByRedeem ? 0 : roundMoney(Math.max(
      0,
      storedAccrualAmount != null
        ? storedAccrualAmount
        : recalculatedAccrualAmount == null
          ? 0
        : Number(recalculatedAccrualAmount || 0)
    ));
    const accrualReason = `order:${normalizedOrderId}:bonus_accrual`;
    const existingAccrual = await getBonusTransactionAmount(queryable, normalizedTenantId, normalizedOrderId, "accrual", accrualReason);
    let accrued = 0;
    if (settings.enabled && accrualAmount > 0 && !(existingAccrual > 0)) {
      const lifetimeDays=parseOrderJsonObject(rewardUse?.rule_json).lifetime_days ?? null;
      const promoAmount=lifetimeDays===null ? 0 : roundMoney(Number(rewardUse.amount));
      const regularAmount=roundMoney(accrualAmount-promoAmount);
      if(regularAmount<0)throw new Error('INVALID_REWARD_AMOUNT');
      const parts=[[regularAmount,null,accrualReason],[promoAmount,lifetimeDays,accrualReason+':reward']];
      for(const [amount,days,reason] of parts){
        if(!amount)continue;
        await queryable.query(
          `UPDATE mkt_customer_bonus_accounts
              SET balance=COALESCE(balance,0)+?, total_accrued=COALESCE(total_accrued,0)+?
            WHERE tenant_id=? AND id=?`,
          [amount,amount,normalizedTenantId,account.id]
        );
        await customerBonus.record(queryable,
          `INSERT INTO mkt_customer_bonus_transactions
             (tenant_id, account_id, customer_id, level_id, order_id, type, amount, balance_after, reason, created_at)
           SELECT tenant_id,id,customer_id,level_id,?,'accrual',?,balance,?,NOW()
             FROM mkt_customer_bonus_accounts WHERE tenant_id=? AND id=?`,
          [normalizedOrderId,amount,reason,normalizedTenantId,account.id],
          {lifetimeDays:days}
        );
      }
      accrued = accrualAmount;
    }
    if(rewardUse && accrued>0)await queryable.query('UPDATE mkt_bonus_order_uses SET earned_at=NOW() WHERE tenant_id=? AND order_id=? AND earned_at IS NULL',[normalizedTenantId,normalizedOrderId]);
    if(rewardUse && !accrued && !existingAccrual)await releaseRewardUse(queryable,normalizedTenantId,normalizedOrderId);
    if (settings.enabled) {
      await promoteOrderBonusAccountIfEligible(queryable, normalizedTenantId, normalizedCustomerId);
    }
    await settleReferralRewards();
    return { redeemed, accrued };
  }

  function parseOrderJsonObject(rawValue, fallback = {}) {
    if (!rawValue) return fallback;
    if (rawValue && typeof rawValue === "object" && !Array.isArray(rawValue)) return rawValue;
    if (typeof rawValue === "string") {
      try {
        const parsed = JSON.parse(rawValue);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }

  function formatOrderBuyXGetYBadge(mechanic) {
    const buyQty = Math.max(1, Number(mechanic?.buy_qty || 0) || 1);
    const rewardQty = Math.max(1, Number(mechanic?.reward_qty || 0) || 1);
    return `${buyQty + rewardQty}=${buyQty}`;
  }

  function getOrderDiscountTargetEntityType(row) {
    const explicitType = String(row?.entity_type || row?.target_type || row?.type || "").trim().toLowerCase();
    if (["product", "category"].includes(explicitType)) return explicitType;
    if (Number(row?.product_id || 0) > 0) return "product";
    if (Number(row?.category_id || 0) > 0) return "category";
    return "";
  }

  function buildOrderBuyXGetYTargetSets(rows) {
    const sets = { productIds: new Set(), categoryIds: new Set() };
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      if (!row || typeof row !== "object") return;
      const type = getOrderDiscountTargetEntityType(row);
      const productId = Number(row?.product_id ?? row?.entity_id ?? row?.id ?? 0);
      const categoryId = Number(row?.category_id ?? row?.entity_id ?? row?.id ?? 0);
      if (type === "product" && productId > 0) sets.productIds.add(productId);
      if (type === "category" && categoryId > 0) sets.categoryIds.add(categoryId);
    });
    return sets;
  }

  function orderBuyXGetYBadgeMatchesProduct(badge, productId, productCategoriesMap) {
    const pid = Number(productId || 0);
    if (!(pid > 0)) return false;
    if (badge?.targetSets?.productIds?.has(pid)) return true;
    const categories = productCategoriesMap.get(pid) || [];
    return categories.some((categoryId) => badge?.targetSets?.categoryIds?.has(Number(categoryId)));
  }

  async function enrichOrderItemsWithBuyXGetYBadges(tenantId, storeId, items) {
    const source = Array.isArray(items) ? items : [];
    const productIds = [...new Set(
      source
        .map((item) => Number(item?.product_id || 0))
        .filter((id) => id > 0)
    )];
    if (!productIds.length) return source;

    const placeholders = productIds.map(() => "?").join(",");
    const [categoryRows] = await db.query(
      `SELECT product_id, category_id
         FROM prod_product_categories
        WHERE tenant_id=? AND product_id IN (${placeholders})`,
      [tenantId, ...productIds]
    );
    const productCategoriesMap = new Map();
    (Array.isArray(categoryRows) ? categoryRows : []).forEach((row) => {
      const productId = Number(row?.product_id || 0);
      const categoryId = Number(row?.category_id || 0);
      if (!(productId > 0) || !(categoryId > 0)) return;
      if (!productCategoriesMap.has(productId)) productCategoriesMap.set(productId, []);
      productCategoriesMap.get(productId).push(categoryId);
    });

    const [discountRows] = await db.query(
      `SELECT id, title, priority, mechanic_config_json, is_active, is_deleted, is_stackable, starts_at, ends_at,
              schedule_days, schedule_time_start, schedule_time_end, usage_limit, usage_count
         FROM mkt_discounts
        WHERE tenant_id=? AND store_id=? AND mechanic_type='buy_x_get_y'
          AND is_active=1 AND is_deleted=0`,
      [tenantId, storeId]
    );
    const badges = (Array.isArray(discountRows) ? discountRows : [])
      .filter((row) => discountHelpers.isDiscountActive(row))
      .map((row) => {
        const mechanic = parseOrderJsonObject(row?.mechanic_config_json, {});
        const targetSets = buildOrderBuyXGetYTargetSets(mechanic?.qualifying_items || []);
        if (!targetSets.productIds.size && !targetSets.categoryIds.size) return null;
        const badgeText = formatOrderBuyXGetYBadge(mechanic);
        return {
          id: Number(row?.id || 0),
          priority: Number(row?.priority || 0),
          badge_text: badgeText,
          title: String(row?.title || badgeText).trim() || badgeText,
          buy_qty: Math.max(1, Number(mechanic?.buy_qty || 0) || 1),
          reward_qty: Math.max(1, Number(mechanic?.reward_qty || 0) || 1),
          repeat_mode: String(mechanic?.repeat_mode || "").trim().toLowerCase() === "repeat" ? "repeat" : "single",
          is_stackable: Number(row?.is_stackable || 0) === 1,
          targetSets,
        };
      })
      .filter(Boolean)
      .sort((a, b) => Number(b?.priority || 0) - Number(a?.priority || 0));
    if (!badges.length) return source;

    source.forEach((item) => {
      if (!item || typeof item !== "object") return;
      if (item.buy_x_get_y_badge && typeof item.buy_x_get_y_badge === "object") return;
      const productId = Number(item?.product_id || 0);
      const badge = badges.find((row) => orderBuyXGetYBadgeMatchesProduct(row, productId, productCategoriesMap));
      if (!badge) return;
      item.buy_x_get_y_badge = {
        id: badge.id,
        badge_text: badge.badge_text,
        title: badge.title,
        buy_qty: badge.buy_qty,
        reward_qty: badge.reward_qty,
        repeat_mode: badge.repeat_mode,
        is_stackable: badge.is_stackable,
      };
    });
    return source;
  }

  async function enrichOrdersWithBuyXGetYBadges(tenantId, storeId, orders) {
    const list = Array.isArray(orders) ? orders : [];
    const allItems = list.flatMap((order) => Array.isArray(order?.items) ? order.items : []);
    await enrichOrderItemsWithBuyXGetYBadges(tenantId, storeId, allItems);
    return list;
  }

  function normalizeOrderPromoCode(value) {
    return String(value || "").replace(/\s+/g, "").toUpperCase();
  }

  function parseOrderRewardPayload(rawValue) {
    if (!rawValue) return null;
    let parsed = rawValue;
    try {
      if (typeof rawValue === "string") {
        parsed = JSON.parse(rawValue);
      }
    } catch {
      return null;
    }
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  }

  function buildOrderBenefitsMetaJson(source, fallbackRaw = null) {
    const input = source && typeof source === "object" ? source : {};
    const fallback = parseOrderBenefitsMetaJson(fallbackRaw);
    const readValue = (field, normalize) => {
      if (Object.prototype.hasOwnProperty.call(input, field)) {
        return normalize(input[field]);
      }
      return fallback ? fallback[field] ?? null : null;
    };
    const meta = {
      selected_discount_id: readValue("selected_discount_id", normalizeOrderBenefitsSelectedId),
      selected_discount_source: readValue("selected_discount_source", normalizeOrderBenefitsDiscountSource),
      selected_promo_source: readValue("selected_promo_source", normalizeOrderBenefitsPromoSource),
      selected_promo_reward_id: readValue("selected_promo_reward_id", normalizeOrderBenefitsSelectedId),
      benefits_preview_mode: readValue("benefits_preview_mode", normalizeOrderBenefitsPreviewMode),
      bonus_redeem_enabled: readValue("bonus_redeem_enabled", (value) => (
        value === true || value === "true" || Number(value || 0) === 1
      )),
      bonus_redeem_amount: readValue("bonus_redeem_amount", (value) => {
        const amount = Number(value || 0);
        return Number.isFinite(amount) && amount > 0 ? amount : null;
      }),
      bonus_accrual_amount: readValue("bonus_accrual_amount", (value) => {
        const amount = Number(value || 0);
        return Number.isFinite(amount) && amount > 0 ? amount : null;
      }),
      bonus_accrual_blocked_by_redeem: readValue("bonus_accrual_blocked_by_redeem", (value) => (
        value === true || value === "true" || Number(value || 0) === 1
      )),
      bonus_account_id: readValue("bonus_account_id", (value) => {
        const id = Number(value || 0);
        return Number.isFinite(id) && id > 0 ? id : null;
      }),
      bonus_level_id: readValue("bonus_level_id", (value) => {
        const id = Number(value || 0);
        return Number.isFinite(id) && id > 0 ? id : null;
      }),
    };
    if (!meta.selected_discount_id) meta.selected_discount_source = null;
    if (meta.selected_promo_source === "reward_promo" && !meta.selected_promo_reward_id) {
      meta.selected_promo_source = null;
    }
    if (!meta.bonus_redeem_amount) meta.bonus_redeem_enabled = null;
    if (!meta.bonus_accrual_blocked_by_redeem) meta.bonus_accrual_blocked_by_redeem = null;
    const hasValues = Object.values(meta).some((value) => value !== null);
    return hasValues ? JSON.stringify(meta) : null;
  }

  async function resolveDeliveredOrderStatusId(queryable, tenantId, storeId) {
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedStoreId = Number(storeId || 0);
    if (!(normalizedTenantId > 0) || !(normalizedStoreId > 0)) return null;

    const [deliveredRows] = await queryable.query(
      `SELECT id
         FROM order_statuses
        WHERE tenant_id = ?
          AND store_id = ?
          AND is_active = 1
          AND code = 'delivered'
        ORDER BY sort ASC, id ASC
        LIMIT 1`,
      [normalizedTenantId, normalizedStoreId]
    );
    if (Array.isArray(deliveredRows) && deliveredRows.length) {
      return Number(deliveredRows[0]?.id || 0) || null;
    }

    const [finalRows] = await queryable.query(
      `SELECT id
         FROM order_statuses
        WHERE tenant_id = ?
          AND store_id = ?
          AND is_active = 1
          AND is_final = 1
          AND LOWER(COALESCE(code, '')) NOT IN ('canceled', 'cancelled')
        ORDER BY sort ASC, id ASC
        LIMIT 1`,
      [normalizedTenantId, normalizedStoreId]
    );
    if (Array.isArray(finalRows) && finalRows.length) {
      return Number(finalRows[0]?.id || 0) || null;
    }

    return null;
  }

  async function resolveOrderPromoUsageLink(queryable, {
    tenantId,
    storeId,
    promoCode = "",
  } = {}) {
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedStoreId = Number(storeId || 0);
    const normalizedPromoCode = normalizeOrderPromoCode(promoCode);
    if (!(normalizedTenantId > 0) || !(normalizedStoreId > 0) || !normalizedPromoCode) return null;

    const [rows] = await queryable.query(
      `SELECT id AS promo_code_id, discount_id
         FROM mkt_discount_promo_codes
        WHERE tenant_id = ?
          AND (store_id = ? OR store_id = 0 OR store_id IS NULL)
          AND UPPER(REPLACE(COALESCE(code, ''), ' ', '')) = ?
        ORDER BY (store_id = ?) DESC, id DESC
        LIMIT 1`,
      [normalizedTenantId, normalizedStoreId, normalizedPromoCode, normalizedStoreId]
    );
    if (!Array.isArray(rows) || !rows.length) return null;
    return {
      discount_id: Number(rows[0]?.discount_id || 0) || null,
      promo_code_id: Number(rows[0]?.promo_code_id || 0) || null,
    };
  }

  async function resolveOrderRewardPromoUsageLink(queryable, {
    tenantId,
    customerId,
    rewardId = null,
  } = {}) {
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedCustomerId = Number(customerId || 0) || null;
    const normalizedRewardId = Number(rewardId || 0) || null;
    if (!(normalizedTenantId > 0) || !(normalizedCustomerId > 0) || !(normalizedRewardId > 0)) return null;

    const [rows] = await queryable.query(
      `SELECT reward_payload_json
         FROM mkt_discount_rewards
        WHERE tenant_id = ?
          AND customer_id = ?
          AND id = ?
          AND reward_type = 'promo_code'
        LIMIT 1`,
      [normalizedTenantId, normalizedCustomerId, normalizedRewardId]
    );
    if (!Array.isArray(rows) || !rows.length) return null;
    const payload = parseOrderRewardPayload(rows[0]?.reward_payload_json);
    return {
      discount_id: Number(payload?.source_discount_id || 0) || null,
      promo_code_id: Number(payload?.source_promo_code_id || 0) || null,
    };
  }

  async function buildOrderDiscountUsageMap(queryable, {
    tenantId,
    storeId,
    customerId = null,
    rawDiscounts = null,
    orderPromoCode = null,
    benefitsMetaRaw = null,
  } = {}) {
    const usageMap = new Map();
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedStoreId = Number(storeId || 0);
    const normalizedCustomerId = Number(customerId || 0) || null;
    const normalizedOrderPromo = normalizeOrderPromoCode(orderPromoCode);
    const benefitsMeta = parseOrderBenefitsMetaJson(benefitsMetaRaw);

    for (const entry of parseOrderDiscountsJson(rawDiscounts)) {
      let discountId = Number(entry?.discount_id || 0) || null;
      let promoCodeId = Number(entry?.promo_code_id || 0) || null;
      const discountAmount = roundMoney(Number(entry?.discount_amount ?? entry?.amount ?? 0));
      if (!(discountAmount > 0)) continue;

      const sourceKind = String(entry?.source_kind || entry?.sourceKind || "").trim().toLowerCase();
      const entryPromoCode = normalizeOrderPromoCode(entry?.promo_code ?? entry?.promoCode ?? entry?.code ?? normalizedOrderPromo);
      if (!(discountId > 0) && entryPromoCode) {
        const promoLink = await resolveOrderPromoUsageLink(queryable, {
          tenantId: normalizedTenantId,
          storeId: normalizedStoreId,
          promoCode: entryPromoCode,
        });
        if (promoLink?.discount_id) discountId = Number(promoLink.discount_id || 0) || null;
        if (!promoCodeId && promoLink?.promo_code_id) promoCodeId = Number(promoLink.promo_code_id || 0) || null;
      }

      if (!(discountId > 0) && (sourceKind === "reward_promo" || benefitsMeta?.selected_promo_source === "reward_promo")) {
        const rewardId = Number(entry?.reward_id || entry?.rewardId || benefitsMeta?.selected_promo_reward_id || 0) || null;
        const rewardLink = await resolveOrderRewardPromoUsageLink(queryable, {
          tenantId: normalizedTenantId,
          customerId: normalizedCustomerId,
          rewardId,
        });
        if (rewardLink?.discount_id) discountId = Number(rewardLink.discount_id || 0) || null;
        if (!promoCodeId && rewardLink?.promo_code_id) promoCodeId = Number(rewardLink.promo_code_id || 0) || null;
      }

      if (!(discountId > 0)) continue;
      const key = `${discountId}:${promoCodeId || 0}`;
      const current = usageMap.get(key) || {
        discount_id: discountId,
        promo_code_id: promoCodeId,
        discount_amount: 0,
      };
      current.discount_amount = roundMoney(Number(current.discount_amount || 0) + discountAmount);
      usageMap.set(key, current);
    }
    return usageMap;
  }

  async function syncDeliveredOrderDiscountUsage(queryable, {
    tenantId,
    storeId,
    orderId,
    statusId,
    customerId = null,
    discountsJson = null,
    orderPromoCode = null,
    benefitsMetaRaw = null,
  } = {}) {
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedStoreId = Number(storeId || 0);
    const normalizedOrderId = Number(orderId || 0);
    const normalizedStatusId = Number(statusId || 0);
    const normalizedCustomerId = Number(customerId || 0) || null;
    if (!(normalizedTenantId > 0) || !(normalizedStoreId > 0) || !(normalizedOrderId > 0) || !(normalizedStatusId > 0)) {
      return { applied: [] };
    }

    const deliveredStatusId = await resolveDeliveredOrderStatusId(queryable, normalizedTenantId, normalizedStoreId);
    if (!(deliveredStatusId > 0) || deliveredStatusId !== normalizedStatusId) {
      return { applied: [] };
    }

    const usageMap = await buildOrderDiscountUsageMap(queryable, {
      tenantId: normalizedTenantId,
      storeId: normalizedStoreId,
      customerId: normalizedCustomerId,
      rawDiscounts: discountsJson,
      orderPromoCode,
      benefitsMetaRaw,
    });
    if (!usageMap.size) return { applied: [] };

    const applied = [];
    for (const usageRecord of usageMap.values()) {
      const result = await discountHelpers.recordDiscountUsage(
        queryable,
        normalizedTenantId,
        usageRecord.discount_id,
        normalizedOrderId,
        normalizedCustomerId,
        usageRecord.discount_amount,
        usageRecord.promo_code_id || null
      );
      if (result?.recorded) {
        applied.push(usageRecord);
      }
    }

    return { applied };
  }

  async function syncDeliveredOrderRewardPromoUsage(queryable, {
    tenantId,
    storeId,
    statusId,
    customerId = null,
    benefitsMetaRaw = null,
  } = {}) {
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedStoreId = Number(storeId || 0);
    const normalizedStatusId = Number(statusId || 0);
    const normalizedCustomerId = Number(customerId || 0) || null;
    if (!(normalizedTenantId > 0) || !(normalizedStoreId > 0) || !(normalizedStatusId > 0) || !(normalizedCustomerId > 0)) {
      return { applied: false, rewardId: null };
    }

    const deliveredStatusId = await resolveDeliveredOrderStatusId(queryable, normalizedTenantId, normalizedStoreId);
    if (!(deliveredStatusId > 0) || deliveredStatusId !== normalizedStatusId) {
      return { applied: false, rewardId: null };
    }

    const benefitsMeta = parseOrderBenefitsMetaJson(benefitsMetaRaw);
    if (!benefitsMeta || benefitsMeta.selected_promo_source !== "reward_promo") {
      return { applied: false, rewardId: null };
    }

    const rewardId = Number(benefitsMeta?.selected_promo_reward_id || 0) || null;
    if (!(rewardId > 0)) {
      return { applied: false, rewardId: null };
    }

    const [result] = await queryable.query(
      `UPDATE mkt_discount_rewards
          SET status = 'used',
              used_at = COALESCE(used_at, NOW()),
              updated_at = NOW()
        WHERE tenant_id = ?
          AND customer_id = ?
          AND id = ?
          AND reward_type = 'promo_code'
          AND status IN ('available', 'used')`,
      [normalizedTenantId, normalizedCustomerId, rewardId]
    );
    return {
      applied: Number(result?.affectedRows || 0) > 0,
      rewardId,
    };
  }

  async function findActiveGiftRewardOrderConflicts(queryable, {
    tenantId,
    customerId,
    giftRewardIds,
    excludeOrderId = null,
  } = {}) {
    const normalizedTenantId = Number(tenantId || 0);
    const normalizedCustomerId = Number(customerId || 0);
    const normalizedExcludeOrderId = Number(excludeOrderId || 0);
    const normalizedRewardIds = Array.from(
      new Set(
        (Array.isArray(giftRewardIds) ? giftRewardIds : [])
          .map((rewardId) => Number(rewardId || 0))
          .filter((rewardId) => Number.isInteger(rewardId) && rewardId > 0)
      )
    );
    if (!(normalizedTenantId > 0) || !(normalizedCustomerId > 0) || !normalizedRewardIds.length) {
      return [];
    }

    const whereClauses = [
      "oo.tenant_id = ?",
      "oo.customer_id = ?",
      "oo.is_active = 1",
      "LOWER(COALESCE(os.code, '')) NOT IN ('canceled', 'cancelled')",
    ];
    const queryParams = [normalizedTenantId, normalizedCustomerId];
    if (normalizedExcludeOrderId > 0) {
      whereClauses.push("oo.id <> ?");
      queryParams.push(normalizedExcludeOrderId);
    }

    const [orderRows] = await queryable.query(
      `SELECT oo.id, oo.items
         FROM order_orders oo
         LEFT JOIN order_statuses os
           ON os.tenant_id = oo.tenant_id
          AND os.store_id = oo.store_id
          AND os.id = oo.status_id
        WHERE ${whereClauses.join(" AND ")}`,
      queryParams
    );

    const requestedRewardIds = new Set(normalizedRewardIds);
    const conflictingRewardIds = new Set();
    (Array.isArray(orderRows) ? orderRows : []).forEach((orderRow) => {
      let orderItems = [];
      try {
        const rawItems = Array.isArray(orderRow?.items)
          ? orderRow.items
          : (orderRow?.items ? JSON.parse(orderRow.items) : []);
        if (Array.isArray(rawItems)) orderItems = rawItems;
      } catch {}
      orderItems.forEach((item) => {
        const rewardId = Number(item?.gift_reward_id || 0);
        if (requestedRewardIds.has(rewardId)) {
          conflictingRewardIds.add(rewardId);
        }
      });
    });

    return normalizedRewardIds.filter((rewardId) => conflictingRewardIds.has(rewardId));
  }

  async function accrueOrderBenefitsIfAvailable(params = {}) {
    const provider = getOrderBenefitsAccrualProvider();
    if (!provider || typeof provider.accrueOrderBenefits !== "function") return null;
    return provider.accrueOrderBenefits(params);
  }

  router.post("/benefits/preview", async (req, res) => {
    try {
      const previewProvider = getCheckoutBenefitsPreviewProvider();
      if (!previewProvider || typeof previewProvider.buildPreview !== "function") {
        return res.status(503).json({ ok: false, error: "BENEFITS_PREVIEW_UNAVAILABLE" });
      }

      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const customerId = Number(req.body?.customer_id || 0);
      const requestedMode = String(req.body?.mode || "").trim().toLowerCase() === "all"
        ? "all"
        : "customer";
      let customer = null;
      if (customerId > 0) {
        const [rows] = await db.query(
          `SELECT *
             FROM cust_customers
            WHERE tenant_id = ?
              AND store_id = ?
              AND id = ?
              AND is_active = 1
            LIMIT 1`,
          [tenantId, storeId, customerId]
        );
        customer = Array.isArray(rows) && rows.length ? rows[0] : null;
      }
      const mode = customer ? requestedMode : "all";

      const data = await previewProvider.buildPreview({
        tenantId,
        storeId,
        customer,
        draft: req.body,
        mode,
      });

      return res.json({
        ok: true,
        data: data && typeof data === "object"
          ? { ...data, mode }
          : data,
      });
    } catch (e) {
      console.error("POST /api/admin/orders/benefits/preview error:", e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  async function fetchRefundRecordsMap(executor, tenantId, storeId, orderIds, opts = {}) {
    await ensureRefundTables();
    const ids = [...new Set(
      (Array.isArray(orderIds) ? orderIds : [])
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value > 0)
    )];
    const refundMap = new Map();
    if (!ids.length) return refundMap;

    const storeTimezone = opts.storeTimezone ?? null;
    const placeholders = ids.map(() => "?").join(",");
    const [rows] = await executor.query(
      `
      SELECT
        r.id AS refund_id,
        r.order_id,
        r.payment_id,
        r.financial_state,r.financial_error_code,r.financial_attempt,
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
      WHERE r.tenant_id=? AND r.store_id=? AND r.order_id IN (${placeholders})
      ORDER BY r.created_at DESC, r.id DESC, ri.id ASC
      `,
      [tenantId, storeId, ...ids]
    );

    for (const row of rows) {
      const orderId = Number(row?.order_id || 0);
      if (!(orderId > 0)) continue;
      if (!refundMap.has(orderId)) refundMap.set(orderId, []);
      const list = refundMap.get(orderId);
      const refundId = Number(row?.refund_id || 0);
      let refund = list.find((item) => Number(item?.id || 0) === refundId) || null;
      if (!refund) {
        refund = {
          id: refundId,
          order_id: orderId,
          payment_id: Number(row?.payment_id || 0) || null,
          financial_state:row.financial_state,financial_error_code:row.financial_error_code,financial_attempt:Number(row.financial_attempt),
          payment_code: row?.payment_code || null,
          payment_title: row?.payment_title || null,
          payment_icon: row?.payment_icon || null,
          items_total: roundMoney(row?.items_total || 0),
          delivery_amount: roundMoney(row?.delivery_amount || 0),
          total_amount: roundMoney(row?.total_amount || 0),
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
        list.push(refund);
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
        refunded_qty: Number(row?.refunded_qty || 0),
        unit_price: roundMoney(row?.unit_price || 0),
        line_amount: roundMoney(row?.line_amount || 0),
        item_snapshot: itemSnapshot,
      });
    }

    return refundMap;
  }

  async function attachRefundDataToOrders(executor, tenantId, storeId, orders, opts = {}) {
    await ensureRefundTables();
    const list = Array.isArray(orders) ? orders : [];
    if (!list.length) return list;
    const refundMap = await fetchRefundRecordsMap(executor, tenantId, storeId, list.map((order) => order?.id), opts);
    return list.map((order) => {
      const refund=buildOrderRefundState(order,refundMap.get(Number(order?.id || 0)) || []);
      return {...order,...refund,paymentSummary:order.paymentSummary?{...order.paymentSummary,
        state:refund.refund_state==='full'?'refunded':refund.refund_state==='partial'?'partially_refunded':order.paymentSummary.state,
        refundedAmount:Math.max(order.paymentSummary.refundedAmount || 0,Math.round(refund.refunded_total*100))}:order.paymentSummary};
    });
  }

  async function resolveRefundActorSnapshot(conn, tenantId, req) {
    const userId = Number(req.user?.userId || 0) || null;
    const fallbackEmail = String(req.user?.email || "").trim() || null;
    if (!(userId > 0)) {
      return {
        createdByUserId: null,
        createdByName: fallbackEmail || "Оператор",
        createdByEmail: fallbackEmail,
      };
    }

    const [rows] = await conn.query(
      `SELECT name, email
         FROM app_users
        WHERE tenant_id=? AND id=?
        LIMIT 1`,
      [tenantId, userId]
    );
    const row = rows[0] || null;
    return {
      createdByUserId: userId,
      createdByName: String(row?.name || "").trim() || fallbackEmail || "Оператор",
      createdByEmail: String(row?.email || fallbackEmail || "").trim() || null,
    };
  }

  async function readOrderStockDeductions(tenantId, storeId, orderId) {
    const [rows] = await db.query(
      `SELECT i.product_id, SUM(i.qty) AS qty
       FROM order_orders o
       JOIN prod_stock_documents d ON d.tenant_id=o.tenant_id AND d.store_id=o.store_id
         AND d.id=o.stock_document_id AND d.type='order' AND d.status='posted'
       JOIN prod_stock_document_items i ON i.tenant_id=d.tenant_id AND i.document_id=d.id
       WHERE o.tenant_id=? AND o.store_id=? AND o.id=? AND o.is_active=1
         AND o.stock_deducted_at IS NOT NULL
       GROUP BY i.product_id HAVING SUM(i.qty)>0`,
      [tenantId, storeId, orderId]
    );
    return Object.fromEntries(rows.map(row => [row.product_id, Number(row.qty)]));
  }

  async function publishStockChanged(tenantId, storeId, payload = {}) {
    try {
      const changedIds = payload?.product_ids || [];
      const affectedIds = await productPassportSnapshots.markRelatedProductsDirty({
        db, tenantId, storeId, productIds: changedIds, catalogChangeScope: 'store', operation: 'stock',
      }).catch((error) => console.error("stock passport invalidation failed:", error));
      if (ordersEvents && typeof ordersEvents.publish === "function") {
        ordersEvents.publish(tenantId, storeId, "stock.changed", {
          tenant_id: Number(tenantId), store_id: Number(storeId), ...payload,
          changed_product_ids: changedIds, affected_product_ids: affectedIds || changedIds,
        });
      }
    } catch (err) {
      console.error("publishStockChanged error:", err);
    }
  }

  function parseDateParam(v) {
    if (!v) return null;
    const s = String(v).trim();
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return null;
    return s;
  }

  function normalizeDateRange(startRaw, endRaw) {
    const start = parseDateParam(startRaw);
    const end = parseDateParam(endRaw);
    if (!start && !end) return null;
    if (start && !end) return { start, end: start };
    if (!start && end) return { start: end, end };
    return start <= end ? { start, end } : { start: end, end: start };
  }

  async function getStoreTimezone(tenantId, storeId) {
    let storeTimezone = '+0';
    if (storeId) {
      const [rows] = await db.query(
        'SELECT timezone FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, storeId]
      );
      if (rows[0]?.timezone) {
        storeTimezone = rows[0].timezone;
      }
    }
    if (!storeTimezone || storeTimezone === '+0') {
      const [tenantRows] = await db.query(
        'SELECT timezone FROM ten_tenants WHERE id=? LIMIT 1',
        [tenantId]
      );
      if (tenantRows[0]?.timezone) {
        storeTimezone = tenantRows[0].timezone;
      }
    }
    return storeTimezone || '+0';
  }

  function setOrdersNoStore(res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
  }

  function pad2(value) {
    return String(Number(value) || 0).padStart(2, '0');
  }

  function addDaysToDateKey(dateKey, days) {
    const [year, month, day] = String(dateKey || '').split('-').map(Number);
    const next = new Date(Date.UTC(year || 0, (month || 1) - 1, day || 1));
    next.setUTCDate(next.getUTCDate() + Number(days || 0));
    return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
  }

  function formatUtcDateTime(ms) {
    const date = new Date(ms);
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`;
  }

  function localDateKeyToUtcDateTime(dateKey, offsetMinutes) {
    const [year, month, day] = String(dateKey || '').split('-').map(Number);
    const utcMs = Date.UTC(year || 0, (month || 1) - 1, day || 1, 0, 0, 0) - (Number(offsetMinutes || 0) * 60 * 1000);
    return formatUtcDateTime(utcMs);
  }

  function buildOrderDateBounds(range, storeTimezone) {
    if (!range) return null;
    const offsetMinutes = helpers.parseTimezoneOffsetToMinutes(storeTimezone);
    const nextDayKey = addDaysToDateKey(range.end, 1);
    return {
      scheduledStart: `${range.start} 00:00:00`,
      scheduledEndExclusive: `${nextDayKey} 00:00:00`,
      createdStartUtc: localDateKeyToUtcDateTime(range.start, offsetMinutes),
      createdEndUtcExclusive: localDateKeyToUtcDateTime(nextDayKey, offsetMinutes),
    };
  }

  // The payment order stores the net charge. Read only the original pricing fields for display.
  const subscriptionPricingSql = `CASE WHEN o.subscription_day=1 THEN (
    SELECT JSON_OBJECT(
      'gross',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.quote.gross')),
      'subtotal',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.quote.subtotal')),
      'shipping',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.quote.shipping')),
      'redeem',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.quote.redeem')),
      'special',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.settings.special_price')),
      'discountType',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.settings.discount_reward_type')),
      'discountValue',JSON_UNQUOTE(JSON_EXTRACT(b.purchase_json,'$.settings.discount_reward_value'))
    ) FROM mkt_customer_subscriptions b
    WHERE b.tenant_id=o.tenant_id AND b.store_id=o.store_id AND b.id=o.subscription_id AND b.payment_order_id=o.id
  ) END AS subscription_pricing`;
  const subscriptionPaymentOrderSql = `CASE WHEN o.subscription_id IS NOT NULL AND o.is_paid=0 THEN (
    SELECT b.payment_order_id FROM mkt_customer_subscriptions b
    WHERE b.tenant_id=o.tenant_id AND b.store_id=o.store_id AND b.id=o.subscription_id
      AND (o.subscription_day>1 OR b.status='draft')
  ) END AS subscription_required_payment_order_id`;
  const subscriptionSlotEndSql = `CASE WHEN o.subscription_id IS NOT NULL THEN (
    SELECT TIME_FORMAT(d.slot_end,'%H:%i') FROM mkt_subscription_deliveries d
    WHERE d.tenant_id=o.tenant_id AND d.store_id=o.store_id AND d.order_id=o.id
      AND d.subscription_id=o.subscription_id
  ) END AS subscription_slot_end`;

  async function fetchOrderPayload(tenantId, storeId, id, opts = {}) {
    const storeTimezone = opts.storeTimezone ?? await getStoreTimezone(tenantId, storeId);
    const hasBenefitsMetaColumn = opts.hasBenefitsMetaColumn ?? await ensureOrderBenefitsMetaColumn();
    const [rows] = opts.prefetchedRow ? [[opts.prefetchedRow]] : await db.query(
      `
      SELECT
        o.id,
        o.store_id,
        o.public_id,
        DATE_FORMAT(o.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
        o.customer_id,
        o.assigned_user_id,
        o.created_by_user_id,
        ${orderCustomerDisplayNameSql} AS customer_name,
        ${orderCustomerDisplayPhotoSql} AS customer_photo,
        o.customer_phone,
        o.auth_status_at_creation,
        IF(o.guest_session_hash IS NULL,NULL,LEFT(SHA2(o.guest_session_hash,256),16)) guest_session_audit_id,
        o.bonus_customer_id,
        (SELECT c.phone FROM cust_customers c WHERE c.tenant_id=o.tenant_id AND c.id=o.customer_id) owner_phone,
        (SELECT c.phone FROM cust_customers c WHERE c.tenant_id=o.tenant_id AND c.id=o.bonus_customer_id) bonus_phone,
        (SELECT COALESCE(SUM(bt.amount),0) FROM mkt_customer_bonus_transactions bt WHERE bt.tenant_id=o.tenant_id AND bt.order_id=o.id AND bt.type='accrual') bonus_accrued,
        (SELECT GROUP_CONCAT(bt.id ORDER BY bt.id) FROM mkt_customer_bonus_transactions bt WHERE bt.tenant_id=o.tenant_id AND bt.order_id=o.id AND bt.type='accrual') bonus_transaction_ids,
        o.promo_code,
        o.address,
        o.comment,
        o.address_comment,
        o.cutlery_qty,
        o.change_from,
        o.total_price,
        o.delivery_cost,
        o.discount_amount,
        o.discounts_json,
        ${hasBenefitsMetaColumn ? "o.benefits_meta_json" : "NULL AS benefits_meta_json"},
        o.items, o.subscription_id,o.subscription_day,o.subscription_days,o.subscription_title, ${subscriptionPaymentOrderSql}, ${subscriptionDaySql()} AS subscription_day_pricing, ${subscriptionPricingSql}, o.sale_mode, o.preorder_snapshot_json,
        DATE_FORMAT(o.scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at, ${subscriptionSlotEndSql},
        o.delivery_type_id,
        o.payment_id,
        o.is_paid,
        o.payment_projection, o.payment_satisfied_at, o.manual_paid_at, o.online_payment_total, o.online_payment_required, o.online_payment_status,
        o.time_option_id,
        o.status_id,
        o.pickup_store_id,
        o.delivery_address_id,

        s.code AS statusCode,
        s.title AS statusTitle,
        s.color AS statusColor,
        s.is_final AS statusIsFinal,

        p.code AS paymentCode,
        p.title AS paymentTitle,
        p.icon AS paymentIcon,

        m.code AS methodCode,
        m.title AS methodTitle,

        t.code AS timeOptionCode,
        t.title AS timeOptionTitle,
        t.icon AS timeOptionIcon,

        c.telegram_user_id AS customerTelegramId,

        ps.name AS pickupStoreName,
        ps.address AS pickupStoreAddress,

        ca.comment AS address_comment_from_cust,
        ca.city AS deliveryAddressCity,
        ca.street AS deliveryAddressStreet,
        ca.house AS deliveryAddressHouse,
        ca.entrance AS deliveryAddressEntrance,
        ca.floor AS deliveryAddressFloor,
        ca.apartment AS deliveryAddressApartment,
        ca.address_ref AS deliveryAddressRef,
        ca.selected_object_type AS deliverySelectedObjectType,
        ca.resolved_city_source_key AS deliveryResolvedCitySourceKey,
        ca.address_context_locality AS deliveryAddressContextLocality,
        ca.address_normalized_display AS deliveryAddressNormalizedDisplay,
        ca.lat AS deliveryAddressLat,
        ca.lng AS deliveryAddressLng,
        ca.delivery_store_id AS deliveryStoreId,
        ca.delivery_zone_id AS deliveryZoneId,
        dz.name AS deliveryZoneName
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
      LEFT JOIN cust_customer_addresses ca
        ON ca.tenant_id=o.tenant_id AND ca.id=o.delivery_address_id AND ca.is_active=1
      LEFT JOIN ten_delivery_zones dz
        ON dz.tenant_id=o.tenant_id AND dz.id=ca.delivery_zone_id
      WHERE o.tenant_id=? AND o.store_id=? AND o.id ${Array.isArray(id) ? `IN (${id.map(()=>"?").join(",")})` : "=?"} AND o.is_active=1
      ${Array.isArray(id) ? "" : "LIMIT 1"}
      `,
      [tenantId, storeId, ...(Array.isArray(id) ? id : [id])]
    );

    if(Array.isArray(id)){
      const allItems=rows.flatMap(row=>parseOrderItemsJson(row.items));
      const productIds=[...new Set(allItems.map(item=>Number(item?.product_id)).filter(id=>id>0))];
      const [productRows]=productIds.length ? await db.query(`SELECT id,production_zone_id FROM prod_products WHERE tenant_id=? AND id IN (${productIds.map(()=>'?').join(',')})`,[tenantId,...productIds]) : [[]];
      const productZoneById=new Map(productRows.map(row=>[Number(row.id),Number(row.production_zone_id)]));
      await enrichOrderItemsWithBuyXGetYBadges(tenantId,storeId,allItems);
      await annotateOrderPackaging(db, tenantId, allItems);
      // The same parsed item objects carry the enriched badges into each payload.
      const itemsById=new Map();let offset=0;
      for(const row of rows){const count=parseOrderItemsJson(row.items).length;itemsById.set(Number(row.id),allItems.slice(offset,offset+count));offset+=count;}
      const payloads=[];
      for(const row of rows)payloads.push(await fetchOrderPayload(tenantId,storeId,row.id,{storeTimezone,hasBenefitsMetaColumn,prefetchedRow:row,productZoneById,prefetchedItems:itemsById.get(Number(row.id)),skipRefunds:true}));
      return attachRefundDataToOrders(db,tenantId,storeId,payloads,{storeTimezone});
    }
    if (!rows.length) return null;
    const r = rows[0];

    const items = opts.prefetchedItems || parseOrderItemsJson(r.items);
    await annotateOrderPackaging(db, tenantId, items);

    const itemProductIds = [...new Set(items
      .map((item) => Number(item?.product_id || 0))
      .filter((productId) => productId > 0))];
    if (itemProductIds.length) {
      const [productRows] = opts.productZoneById ? [[...opts.productZoneById].map(([id,production_zone_id])=>({id,production_zone_id}))] : await db.query(
        `SELECT id, production_zone_id
           FROM prod_products
          WHERE tenant_id=? AND id IN (${itemProductIds.map(() => "?").join(",")})`,
        [tenantId, ...itemProductIds]
      );
      const productZoneById = new Map();
      (Array.isArray(productRows) ? productRows : []).forEach((row) => {
        const productId = Number(row?.id || 0);
        const zoneId = Number(row?.production_zone_id || 0);
        if (productId > 0 && zoneId > 0) productZoneById.set(productId, zoneId);
      });
      items.forEach((item) => {
        if (!item || typeof item !== "object") return;
        const productId = Number(item?.product_id || 0);
        if (!(productId > 0)) return;
        const zoneId = productZoneById.get(productId);
        if (zoneId > 0 && !Number(item?.production_zone_id || 0)) {
          item.production_zone_id = zoneId;
        }
      });
    }

    if(!opts.prefetchedItems)await enrichOrderItemsWithBuyXGetYBadges(tenantId, storeId, items);
    const discountsJson = parseOrderDiscountsJson(r.discounts_json);
    const benefitsMeta = parseOrderBenefitsMetaJson(r.benefits_meta_json);
    const itemsTotal = items.reduce((sum, item) => sum + Number(item.line_total || 0), 0);
    const totalPrice = Number(r.total_price || 0);
    let deliveryCost = 0;
    if ((r.methodCode ?? null) === 'delivery') {
      const diff = totalPrice - itemsTotal;
      const computed = diff > 0 ? diff : 0;
      const stored = r.delivery_cost != null ? Number(r.delivery_cost || 0) : null;
      deliveryCost = stored ?? computed;
    }

    const basePayload = {
      id: r.id,
      assigned_user_id: r.assigned_user_id,
      subscription_id:r.subscription_id,subscription_day:r.subscription_day,subscription_days:r.subscription_days,subscription_title:r.subscription_title,
      subscription_required_payment_order_id:r.subscription_required_payment_order_id,
      sale_mode: r.sale_mode,
      preorder_snapshot_json: r.preorder_snapshot_json,
      store_id: r.store_id,
      public_id: r.public_id || null,
      created_at: helpers.utcToStoreDateTime(r.created_at, storeTimezone),
      customer_id: r.customer_id,
      customer_name: r.customer_name,
      customer_photo: r.customer_photo || null,
      customer_phone: r.customer_phone,
      auth_status_at_creation:r.auth_status_at_creation||(r.guest_session_audit_id?'unverified':null),
      guest_session_audit_id:r.guest_session_audit_id||null,
      owner_phone:r.owner_phone||null,
      bonus_customer_id:r.bonus_customer_id||null,
      bonus_phone:r.bonus_phone||null,
      bonus_accrued:Number(r.bonus_accrued)||0,
      bonus_transaction_ids:String(r.bonus_transaction_ids||'').split(',').map(Number).filter(id=>id>0),
      promo_code: r.promo_code ?? null,
      address: r.address,
      comment: r.comment,
      address_comment: (r.address_comment && String(r.address_comment).trim()) ? r.address_comment : (r.address_comment_from_cust && String(r.address_comment_from_cust).trim()) ? r.address_comment_from_cust : null,
      cutlery_qty: r.cutlery_qty,
      change_from: r.change_from,
      total_price: totalPrice,
      items_total: itemsTotal,
      delivery_cost: deliveryCost,
      discount_amount: Number(r.discount_amount || 0),
      discounts_json: discountsJson,
      benefits_meta: benefitsMeta,
      items,
      scheduled_at: r.scheduled_at,
      subscription_slot_end: r.subscription_slot_end,
      subscription_day_pricing:subscriptionDayPricing(r),subscription_pricing: parseOrderJsonObject(r.subscription_pricing,null),
      delivery_type_id: r.delivery_type_id,
      payment_id: r.payment_id,
      is_paid: Number(r.is_paid || 0) === 1 ? 1 : 0,
      paymentSummary:adminPaymentSummary(r,storeTimezone),
      fulfillment_eligible:isOrderEligibleForFulfillment(r),
      online_payment_required:Number(r.online_payment_required || 0),
      online_payment_status:r.online_payment_status || null,
      time_option_id: r.time_option_id,
      status_id: r.status_id,
      delivery_address_id: r.delivery_address_id ?? null,

      status_code: r.statusCode ?? null,
      status_title: r.statusTitle ?? null,
      status_color: r.statusColor ?? null,
      status_is_final: Number(r.statusIsFinal || 0) === 1 ? 1 : 0,

      payment_code: r.paymentCode ?? null,
      payment_title: r.paymentTitle ?? null,
      payment_icon: r.paymentIcon ?? null,

      method_code: r.methodCode ?? null,
      method_title: r.methodTitle ?? null,

      time_option_code: r.timeOptionCode ?? null,
      time_option_title: r.timeOptionTitle ?? null,
      time_option_icon: r.timeOptionIcon ?? null,

      telegram_user_id: r.customerTelegramId ?? null,

      pickup_store_id: r.pickup_store_id ?? null,
      pickup_store_name: r.pickupStoreName ?? null,
      pickup_store_address: r.pickupStoreAddress ?? null,
      delivery_address_city: helpers.strOrNull(r.deliveryAddressCity),
      delivery_address_street: helpers.strOrNull(r.deliveryAddressStreet),
      delivery_address_house: helpers.strOrNull(r.deliveryAddressHouse),
      delivery_address_entrance: helpers.strOrNull(r.deliveryAddressEntrance),
      delivery_address_floor: helpers.strOrNull(r.deliveryAddressFloor),
      delivery_address_apartment: helpers.strOrNull(r.deliveryAddressApartment),
      delivery_address_ref: helpers.strOrNull(r.deliveryAddressRef),
      delivery_selected_object_type: helpers.strOrNull(r.deliverySelectedObjectType),
      delivery_resolved_city_source_key: helpers.strOrNull(r.deliveryResolvedCitySourceKey),
      delivery_address_context_locality: helpers.strOrNull(r.deliveryAddressContextLocality),
      delivery_address_normalized_display: helpers.strOrNull(r.deliveryAddressNormalizedDisplay),
      delivery_address_lat: r.deliveryAddressLat != null ? Number(r.deliveryAddressLat) : null,
      delivery_address_lng: r.deliveryAddressLng != null ? Number(r.deliveryAddressLng) : null,
      delivery_store_id: Number.isFinite(Number(r.deliveryStoreId)) && Number(r.deliveryStoreId) > 0 ? Number(r.deliveryStoreId) : null,
      delivery_zone_id: Number.isFinite(Number(r.deliveryZoneId)) && Number(r.deliveryZoneId) > 0 ? Number(r.deliveryZoneId) : null,
      delivery_zone_name: helpers.strOrNull(r.deliveryZoneName),
    };
    if(opts.skipRefunds)return basePayload;
    const [payload] = await attachRefundDataToOrders(db, tenantId, storeId, [basePayload], { storeTimezone });
    return payload || basePayload;
  }

  // ---------------------------
  // Subscriptions are fulfilled on the local scheduled date. Money entries retain their payment timestamp.
  const cashOrderRange = ` AND ((o.subscription_id IS NOT NULL AND o.scheduled_at>=? AND o.scheduled_at<?)
    OR (o.subscription_id IS NULL AND o.created_at>=? AND o.created_at<?))`;
  const cashRangeParams=bounds=>[bounds.scheduledStart,bounds.scheduledEndExclusive,bounds.createdStartUtc,bounds.createdEndUtcExclusive];

  // Cash period aggregates
  // ---------------------------
  // GET /api/admin/orders/cash-summary
  router.get("/cash-summary", async (req, res) => {
    try {
      setOrdersNoStore(res);
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const range = normalizeDateRange(req.query.start_date, req.query.end_date);
      const storeTimezone = await getStoreTimezone(tenantId, storeId);
      const bounds = buildOrderDateBounds(range, storeTimezone);
      const orderFilter = String(req.query.filter || 'all').toLowerCase();
      const filterWhere = orderFilter === 'paid' ? ' AND o.is_paid=1' : orderFilter === 'unpaid' ? ' AND (o.is_paid=0 OR o.is_paid IS NULL)' : '';
      const baseWhere = `o.tenant_id=? AND o.store_id=? AND o.is_active=1 AND s.code <> 'canceled'${bounds ? cashOrderRange : ''}`;
      const where = `${baseWhere}${filterWhere}`;
      const baseParams = [tenantId, storeId];
      if (bounds) baseParams.push(...cashRangeParams(bounds));

      const [summaryRows] = await db.query(
        `SELECT COUNT(*) AS total_orders,
                SUM(CASE WHEN s.code='new' THEN 1 ELSE 0 END) AS new_orders,
                SUM(CASE WHEN s.code='delivered' THEN 1 ELSE 0 END) AS delivered_orders,
                COALESCE(SUM(CASE WHEN s.code='delivered' THEN ${subscriptionDaySql(true)} ELSE 0 END), 0) AS delivered_total,
                SUM(CASE WHEN o.is_paid=1 THEN 1 ELSE 0 END) AS paid_orders,
                SUM(CASE WHEN o.is_paid=1 THEN 0 ELSE 1 END) AS unpaid_orders,
                COALESCE(SUM(CASE WHEN o.is_paid=1 AND (LOWER(COALESCE(p.code,'')) LIKE '%cash%' OR LOWER(COALESCE(p.title,'')) LIKE '%нал%') THEN ${subscriptionDaySql(true)} ELSE 0 END), 0) AS cash_paid_total,
                COALESCE(SUM(CASE WHEN o.is_paid=1 AND (LOWER(COALESCE(p.code,'')) LIKE '%online%' OR LOWER(COALESCE(p.title,'')) LIKE '%онлайн%') THEN ${subscriptionDaySql(true)} ELSE 0 END), 0) AS online_paid_total,
                COALESCE(SUM(CASE WHEN o.is_paid=1 AND NOT (LOWER(COALESCE(p.code,'')) LIKE '%cash%' OR LOWER(COALESCE(p.title,'')) LIKE '%нал%' OR LOWER(COALESCE(p.code,'')) LIKE '%online%' OR LOWER(COALESCE(p.title,'')) LIKE '%онлайн%') THEN ${subscriptionDaySql(true)} ELSE 0 END), 0) AS card_paid_total
           FROM order_orders o
           LEFT JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
           LEFT JOIN order_orders first_day ON o.subscription_id IS NOT NULL AND first_day.tenant_id=o.tenant_id
             AND first_day.store_id=o.store_id AND first_day.subscription_id=o.subscription_id AND first_day.subscription_day=1
           LEFT JOIN order_payments p ON p.tenant_id=o.tenant_id AND p.store_id=o.store_id AND p.id=COALESCE(first_day.payment_id,o.payment_id)
          WHERE ${baseWhere}`,
        baseParams
      );
      const [dayRows] = await db.query(
        `SELECT DATE_FORMAT(IF(o.subscription_id IS NULL,DATE_ADD(o.created_at, INTERVAL ? MINUTE),o.scheduled_at), '%Y-%m-%d') AS day,
                COUNT(*) AS orders_count,
                COALESCE(SUM(${subscriptionDaySql(true)}), 0) AS total,
                SUM(CASE WHEN s.code='delivered' THEN 1 ELSE 0 END) AS delivered_orders,
                COALESCE(SUM(CASE WHEN s.code='delivered' THEN ${subscriptionDaySql(true)} ELSE 0 END), 0) AS delivered_total,
                SUM(CASE WHEN o.is_paid=1 THEN 1 ELSE 0 END) AS paid_count,
                SUM(CASE WHEN o.is_paid=1 THEN 0 ELSE 1 END) AS unpaid_count
           FROM order_orders o
           LEFT JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
          WHERE ${where}
          GROUP BY day ORDER BY day ASC`,
        [helpers.parseTimezoneOffsetToMinutes(storeTimezone), ...baseParams]
      );
      const [stageRows] = await db.query(
        `SELECT s.id AS status_id, s.title AS status_title, COUNT(*) AS orders_count,
                COALESCE(SUM(${subscriptionDaySql(true)}), 0) AS total
           FROM order_orders o
           LEFT JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
          WHERE ${baseWhere}
          GROUP BY s.id, s.title ORDER BY s.id`,
        baseParams
      );
      // Money is grouped by the recorded payment/refund time, independently of the order creation date.
      const [moneyRows]=await db.query(`SELECT m.*,o.customer_name,o.customer_phone,
          DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') AS order_created_at
        FROM (
          SELECT 'income' AS entry_kind,o.id AS entry_id,o.id AS order_id,NULL AS refund_id,
            o.manual_paid_at AS occurred_at,o.total_price AS amount,p.code AS payment_code,p.title AS payment_title
          FROM order_orders o LEFT JOIN order_payments p ON p.tenant_id=o.tenant_id AND p.id=o.payment_id
          WHERE o.tenant_id=? AND o.store_id=? AND o.is_paid=1 AND o.manual_paid_at IS NOT NULL
          UNION ALL
          SELECT 'income',p.id,p.order_id,NULL,p.paid_at,p.captured_amount,'online','Онлайн'
          FROM payment_payments p WHERE p.tenant_id=? AND p.store_id=? AND p.captured_amount>0 AND p.paid_at IS NOT NULL
          UNION ALL
          SELECT 'refund',r.id,r.order_id,r.id,r.created_at,r.total_amount,r.payment_code,r.payment_title
          FROM order_refunds r WHERE r.tenant_id=? AND r.store_id=? AND r.financial_state='manual'
          UNION ALL
          SELECT 'refund',r.id,p.order_id,r.order_return_id,r.completed_at,r.amount,'online','Онлайн'
          FROM payment_refunds r JOIN payment_payments p ON p.tenant_id=r.tenant_id AND p.id=r.payment_id
          WHERE p.tenant_id=? AND p.store_id=? AND r.status='succeeded' AND r.completed_at IS NOT NULL
        ) m JOIN order_orders o ON o.id=m.order_id
        WHERE m.amount>0 ${bounds?'AND m.occurred_at>=? AND m.occurred_at<?':''}
        ORDER BY m.occurred_at DESC,m.entry_id DESC`,
        [tenantId,storeId,tenantId,storeId,tenantId,storeId,tenantId,storeId,
          ...(bounds?[bounds.createdStartUtc,bounds.createdEndUtcExclusive]:[])]);
      const [undatedRows]=await db.query(`SELECT COUNT(*) AS count FROM order_orders o
        WHERE o.tenant_id=? AND o.store_id=? AND o.is_paid=1 AND o.manual_paid_at IS NULL
        AND (o.subscription_id IS NULL OR (o.subscription_day=1 AND o.total_price>0))
        AND NOT EXISTS(SELECT 1 FROM payment_payments p WHERE p.tenant_id=o.tenant_id AND p.store_id=o.store_id AND p.order_id=o.id AND p.captured_amount>0)`,[tenantId,storeId]);
      const summary = summaryRows[0] || {};
      res.json({ ok: true, data: {
        summary: Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, Number(value || 0)])),
        stages: stageRows.map((row) => ({ status_id: Number(row.status_id || 0), title: String(row.status_title || '—'), count: Number(row.orders_count || 0), amount: Number(row.total || 0) })),
        days: dayRows.map((row) => Object.assign({}, row, Object.fromEntries(['orders_count','delivered_orders','paid_count','unpaid_count'].map((key) => [key, Number(row[key] || 0)])), { total: Number(row.total || 0), delivered_total: Number(row.delivered_total || 0) })),
        timezone: storeTimezone,
        money_entries:moneyRows.map(row=>({...row,id:Number(row.order_id),amount:Number(row.amount),
          created_at:helpers.utcToStoreDateTime(row.occurred_at,storeTimezone),
          order:{id:Number(row.order_id),customer_name:row.customer_name,customer_phone:row.customer_phone,
            created_at:helpers.utcToStoreDateTime(row.order_created_at,storeTimezone)}})),
        money_undated_count:Number(undatedRows[0]?.count || 0),
      }});
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/admin/orders/cash-day
  router.get("/cash-day", async (req, res) => {
    try {
      setOrdersNoStore(res);
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const day = normalizeDateRange(req.query.date, req.query.date);
      if (!day) return res.status(400).json({ ok: false, error: "INVALID_DATE" });
      const timezone = await getStoreTimezone(tenantId, storeId);
      const bounds = buildOrderDateBounds(day, timezone);
      const filter = String(req.query.filter || 'all').toLowerCase();
      let where = `o.tenant_id=? AND o.store_id=? AND o.is_active=1 AND s.code <> 'canceled'${cashOrderRange}`;
      const params = [tenantId, storeId, ...cashRangeParams(bounds)];
      if (filter === 'paid') where += ' AND o.is_paid=1';
      else if (filter === 'unpaid') where += ' AND (o.is_paid=0 OR o.is_paid IS NULL)';
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
      const offset = Math.max(0, Number(req.query.offset || 0));
      const [rows] = await db.query(`
        SELECT o.id, o.store_id, o.public_id,o.subscription_id,o.subscription_day,
          ${subscriptionDaySql()} AS subscription_day_pricing, DATE_FORMAT(o.scheduled_at,'%Y-%m-%d %H:%i:%s') scheduled_at, DATE_FORMAT(o.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
          o.customer_id, o.customer_name, o.customer_phone, o.address, o.comment, o.address_comment,
          o.total_price, o.payment_id, o.is_paid,
        o.payment_projection, o.payment_satisfied_at, o.manual_paid_at, o.online_payment_total, o.online_payment_required, o.online_payment_status, o.status_id, o.delivery_type_id, o.delivery_address_id,
          o.pickup_store_id, s.code AS status_code, s.title AS status_title, s.color AS status_color,
          p.code AS payment_code, p.title AS payment_title, p.icon AS payment_icon,
          m.code AS method_code, m.title AS method_title, t.code AS time_option_code, t.title AS time_option_title,
          t.icon AS time_option_icon, ps.name AS pickup_store_name, ps.address AS pickup_store_address,
          dz.name AS delivery_zone_name
        FROM order_orders o
        LEFT JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
        LEFT JOIN order_payments p ON p.tenant_id=o.tenant_id AND p.store_id=o.store_id AND p.id=o.payment_id
        LEFT JOIN order_delivery_types m ON m.tenant_id=o.tenant_id AND m.store_id=o.store_id AND m.id=o.delivery_type_id
        LEFT JOIN order_time_options t ON t.tenant_id=o.tenant_id AND t.store_id=o.store_id AND t.id=o.time_option_id
        LEFT JOIN ten_stores ps ON ps.tenant_id=o.tenant_id AND ps.id=o.pickup_store_id
        LEFT JOIN cust_customer_addresses ca ON ca.tenant_id=o.tenant_id AND ca.id=o.delivery_address_id AND ca.is_active=1
        LEFT JOIN ten_delivery_zones dz ON dz.tenant_id=o.tenant_id AND dz.id=ca.delivery_zone_id
        WHERE ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`,
        [...params, limit + 1, offset]);
      const hasMore = rows.length > limit;
      const data=await attachRefundDataToOrders(db,tenantId,storeId,rows.slice(0,limit).map(row=>({...row,
        subscription_day_pricing:subscriptionDayPricing(row),created_at:helpers.utcToStoreDateTime(row.created_at,timezone),total_price:Number(row.total_price || 0),
        is_paid:Number(row.is_paid || 0)===1?1:0,paymentSummary:adminPaymentSummary(row,timezone)})),{storeTimezone:timezone});
      res.json({ ok: true, data, has_more: hasMore, next_offset: hasMore ? offset + limit : null });
    } catch (e) { console.error(e); res.status(500).json({ ok: false, error: "DB_ERROR" }); }
  });

  // ---------------------------
  // statuses summary (counts)
  // ---------------------------
  // GET /api/admin/orders/statuses
  router.get("/statuses", async (req, res) => {
    try {
      setOrdersNoStore(res);
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const range = normalizeDateRange(req.query.start_date, req.query.end_date);
      const storeTimezone = await getStoreTimezone(tenantId, storeId);
      const bounds = buildOrderDateBounds(range, storeTimezone);

      const joinDate = bounds
        ? `AND (
             (o.scheduled_at IS NOT NULL AND o.scheduled_at >= ? AND o.scheduled_at < ?)
             OR
             (o.scheduled_at IS NULL AND o.created_at >= ? AND o.created_at < ?)
           )`
        : "";
      const statusAccessRule = String(req.permission?.accessRule || "all");
      const joinAccess = req.rbacContext === "courier"
        ? "AND (o.assigned_user_id IS NULL OR o.assigned_user_id = ?)"
        : statusAccessRule === "assigned"
          ? "AND o.assigned_user_id = ?"
        : statusAccessRule === "own"
          ? "AND o.created_by_user_id = ?"
          : "";

      const params = [];
      if (bounds) {
        params.push(
          bounds.scheduledStart,
          bounds.scheduledEndExclusive,
          bounds.createdStartUtc,
          bounds.createdEndUtcExclusive
        );
      }
      if (joinAccess) params.push(Number(req.user?.userId || 0));
      params.push(tenantId, storeId);

      const [rows] = await db.query(
        `
        SELECT
          s.id,
          s.code,
          s.title,
          s.subtitle,
          s.icon,
          s.color,
          s.sort,
          s.is_final,
          COUNT(o.id) AS cnt
        FROM order_statuses s
        LEFT JOIN order_orders o
          ON o.tenant_id = s.tenant_id
          AND o.store_id = s.store_id
          AND o.status_id = s.id
           AND o.is_active = 1
           ${joinDate}
           ${joinAccess}
        WHERE s.tenant_id = ? AND s.store_id = ? AND s.is_active = 1
        GROUP BY s.id
        ORDER BY s.sort ASC, s.id ASC
        `,
        params
      );

      const [[counts]]=await db.query(`SELECT
        COUNT(DISTINCT CASE WHEN b.status IN ('active','paused') THEN b.id END) subscriptions
        FROM order_orders o LEFT JOIN mkt_customer_subscriptions b ON b.id=o.subscription_id AND b.tenant_id=o.tenant_id AND b.store_id=o.store_id
        WHERE o.tenant_id=? AND o.store_id=? AND o.is_active=1 AND o.subscription_id IS NOT NULL ${joinAccess}`,
        [tenantId,storeId,...(joinAccess?[Number(req.user?.userId||0)]:[])]);
      const data = rows.map((r) => ({
        ...r,
        count: Number(r.cnt || 0),
        cnt: Number(r.cnt || 0),
      }));

      res.json({ ok: true, data, counts });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // orders list
  // ---------------------------
  // GET /api/admin/orders
  router.get("/", async (req, res) => {
    try {
      setOrdersNoStore(res);
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);

      const statusId = Number(req.query.status_id || 0);
      const limit = Math.min(500, Math.max(10, Number(req.query.limit || 50)));
      const offset = Math.max(0, Number(req.query.offset || 0));
      const range = normalizeDateRange(req.query.start_date, req.query.end_date);
      const storeTimezone = await getStoreTimezone(tenantId, storeId);
      const bounds = buildOrderDateBounds(range, storeTimezone);

      let where = `o.tenant_id=? AND o.store_id=? AND o.is_active=1`;
      const params = [tenantId, storeId];

      const contactPhone=helpers.normalizePhone(req.query.contact_phone||req.query.phone);
      const ownerId=Number(req.query.customer_id||0);
      if(contactPhone){where+=' AND o.customer_phone=?';params.push(contactPhone);}
      if(Number.isSafeInteger(ownerId)&&ownerId>0){where+=' AND o.customer_id=?';params.push(ownerId);}
      const search=String(req.query.q||'').trim();
      if(search && req.query.stage==='subscriptions'){
        where+=' AND (o.subscription_id=? OR o.customer_name LIKE ? OR o.customer_phone LIKE ?)';
        params.push(Number(search)||0,'%'+search+'%','%'+(helpers.normalizePhone(search)||search)+'%');
      }else if(search){
        const normalized=helpers.normalizePhone(search);
        where+=` AND (CAST(o.id AS CHAR)=? OR o.customer_phone LIKE ? OR EXISTS(SELECT 1 FROM cust_customers owner
          WHERE owner.tenant_id=o.tenant_id AND owner.id=o.customer_id AND owner.phone LIKE ?))`;
        params.push(search,`%${normalized||search}%`,`%${normalized||search}%`);
      }

      const accessRule = String(req.permission?.accessRule || "all");
      if (req.rbacContext === "courier") {
        where += ` AND (o.assigned_user_id IS NULL OR o.assigned_user_id=?)`;
        params.push(Number(req.user?.userId || 0));
      } else if (accessRule === "assigned") {
        where += ` AND o.assigned_user_id=?`;
        params.push(Number(req.user?.userId || 0));
      } else if (accessRule === "own") {
        where += ` AND o.created_by_user_id=?`;
        params.push(Number(req.user?.userId || 0));
      }

      const stage=req.query.stage;
      const subscriptions=req.rbacContext!=='courier' && stage==='subscriptions';
      let revision,plans;
      if(subscriptions){
        const filter=String(req.query.filter||'current');
        const plan=Number(req.query.plan)||0;
        revision=JSON.stringify(['rows-v3',ordersEvents.getEpoch(),ordersEvents.getCurrentCursor(tenantId,storeId),accessRule,req.user?.userId,filter,plan,search,range]);
        if(!offset && req.query.revision===revision)return res.json({ok:true,unchanged:true,revision});
        if(filter==='current')where+=" AND b.status IN ('active','paused')";
        else if(filter==='all')where+=" AND b.status<>'draft'";
        else {where+=" AND b.status=? AND b.status<>'draft'";params.push(filter);}
        if(plan){where+=' AND b.plan_id=?';params.push(plan);}
        if(bounds){where+=' AND b.starts_at<? AND b.ends_at>=?';params.push(bounds.scheduledEndExclusive,bounds.scheduledStart);}
        if(!offset)[plans]=await db.query('SELECT id,title FROM mkt_subscription_plans WHERE tenant_id=? AND store_id=? ORDER BY title',[tenantId,storeId]);
      }
      if (Number.isFinite(statusId) && statusId > 0) {
        where += ` AND o.status_id=?`;
        params.push(statusId);
      }

      if (!subscriptions && bounds) {
        where += ` AND (
          (o.scheduled_at IS NOT NULL AND o.scheduled_at >= ? AND o.scheduled_at < ?)
          OR
          (o.scheduled_at IS NULL AND o.created_at >= ? AND o.created_at < ?)
        )`;
        params.push(
          bounds.scheduledStart,
          bounds.scheduledEndExclusive,
          bounds.createdStartUtc,
          bounds.createdEndUtcExclusive
        );
      }

      const orderBy = subscriptions ? 'o.subscription_id DESC,o.subscription_day' : (Number.isFinite(statusId) && statusId > 0)
        ? `o.status_sort DESC, o.created_at DESC, o.id DESC`
        : `o.created_at DESC, o.id DESC`;

      if (subscriptions || String(req.query.view || "").trim().toLowerCase() === "list") {
        const listLimit = subscriptions ? limit : Math.min(100, Math.max(1, Number(req.query.limit || 50)));
        const [listRows] = await db.query(
          `
          SELECT
            o.id,
            o.store_id,
            ${subscriptions ? "b.status,b.plan_id,DATE_FORMAT(b.starts_at,'%d.%m.%Y') starts,DATE_FORMAT(b.ends_at,'%d.%m.%Y') ends,b.delivery_completed,b.price_total,b.payment_status," : ''}
            o.public_id, o.subscription_id,o.subscription_day,o.subscription_days,o.subscription_title, ${subscriptionPaymentOrderSql}, ${subscriptionDaySql()} AS subscription_day_pricing, o.sale_mode,
            DATE_FORMAT(o.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
             o.customer_id,
             (SELECT owner.phone FROM cust_customers owner WHERE owner.tenant_id=o.tenant_id AND owner.id=o.customer_id) owner_phone,
             o.auth_status_at_creation,
             o.assigned_user_id,
            ${orderCustomerDisplayNameSql} AS customer_name,
            ${orderCustomerDisplayPhotoSql} AS customer_photo,
            o.customer_phone,
            o.address,
            o.comment,
            o.address_comment,
            o.total_price,
            DATE_FORMAT(o.scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at, ${subscriptionSlotEndSql},
            o.delivery_type_id,
            o.payment_id,
            o.is_paid,
        o.payment_projection, o.payment_satisfied_at, o.manual_paid_at, o.online_payment_total, o.online_payment_required, o.online_payment_status,
            o.time_option_id,
            o.status_id,
            o.delivery_address_id,
            s.code AS status_code,
            s.title AS status_title,
            s.color AS status_color,
            p.code AS payment_code,
            p.title AS payment_title,
            p.icon AS payment_icon,
            m.code AS method_code,
            m.title AS method_title,
            t.code AS time_option_code,
            t.title AS time_option_title,
            t.icon AS time_option_icon,
            o.pickup_store_id,
            ps.name AS pickup_store_name,
            ps.address AS pickup_store_address,
            dz.name AS delivery_zone_name
          FROM order_orders o
          ${subscriptions ? 'JOIN mkt_customer_subscriptions b ON b.id=o.subscription_id AND b.tenant_id=o.tenant_id AND b.store_id=o.store_id' : ''}
          LEFT JOIN order_statuses s
            ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
          LEFT JOIN order_payments p
            ON p.tenant_id=o.tenant_id AND p.store_id=o.store_id AND p.id=o.payment_id
          LEFT JOIN order_delivery_types m
            ON m.tenant_id=o.tenant_id AND m.store_id=o.store_id AND m.id=o.delivery_type_id
          LEFT JOIN order_time_options t
            ON t.tenant_id=o.tenant_id AND t.store_id=o.store_id AND t.id=o.time_option_id
          LEFT JOIN ten_stores ps
            ON ps.tenant_id=o.tenant_id AND ps.id=o.pickup_store_id
          LEFT JOIN cust_customer_addresses ca
            ON ca.tenant_id=o.tenant_id AND ca.id=o.delivery_address_id AND ca.is_active=1
          LEFT JOIN ten_delivery_zones dz
            ON dz.tenant_id=o.tenant_id AND dz.id=ca.delivery_zone_id
          WHERE ${where}
          ORDER BY ${orderBy}
          LIMIT ? OFFSET ?
          `,
          [...params, listLimit + 1, offset]
        );

        const hasMore = listRows.length > listLimit;
        const data = listRows.slice(0, listLimit).map((row) => ({
          ...row,
          subscription_day_pricing:subscriptionDayPricing(row),
          created_at: helpers.utcToStoreDateTime(row.created_at, storeTimezone),
          total_price: Number(row.total_price || 0),
          is_paid: Number(row.is_paid || 0) === 1 ? 1 : 0,
          paymentSummary:adminPaymentSummary(row,storeTimezone),
          fulfillment_eligible:isOrderEligibleForFulfillment(row),
          delivery_address_id: row.delivery_address_id ?? null,
          pickup_store_id: row.pickup_store_id ?? null,
          delivery_zone_name: helpers.strOrNull(row.delivery_zone_name),
        }));

        return res.json({
          ok: true,
          data,
          ...(subscriptions ? {revision,plans} : {}),
          has_more: hasMore,
          next_offset: hasMore ? offset + listLimit : null,
        });
      }

      const hasBenefitsMetaColumn = await ensureOrderBenefitsMetaColumn();

      const [rows] = await db.query(
        `
        SELECT
          o.id,
          o.store_id,
          o.public_id, o.subscription_id,o.subscription_day,o.subscription_days,o.subscription_title, ${subscriptionPaymentOrderSql}, ${subscriptionDaySql()} AS subscription_day_pricing, ${subscriptionPricingSql},
          DATE_FORMAT(o.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
           o.customer_id,
           (SELECT owner.phone FROM cust_customers owner WHERE owner.tenant_id=o.tenant_id AND owner.id=o.customer_id) owner_phone,
           o.auth_status_at_creation,
           o.assigned_user_id,
           o.created_by_user_id,
          ${orderCustomerDisplayNameSql} AS customer_name,
          ${orderCustomerDisplayPhotoSql} AS customer_photo,
          o.customer_phone,
          o.promo_code,
          o.address,
          o.comment,
          o.address_comment,
          o.cutlery_qty,
          o.change_from,
          o.total_price,
          o.delivery_cost,
          o.discount_amount,
          o.discounts_json,
          ${hasBenefitsMetaColumn ? "o.benefits_meta_json" : "NULL AS benefits_meta_json"},
          o.items, o.sale_mode, o.preorder_snapshot_json,
          DATE_FORMAT(o.scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at, ${subscriptionSlotEndSql},
          o.delivery_type_id,
          o.payment_id,
          o.is_paid,
        o.payment_projection, o.payment_satisfied_at, o.manual_paid_at, o.online_payment_total, o.online_payment_required, o.online_payment_status,
          o.time_option_id,
          o.status_id,
          o.delivery_address_id,

          s.code AS statusCode,
          s.title AS statusTitle,
          s.color AS statusColor,

          p.code AS paymentCode,
          p.title AS paymentTitle,
          p.icon AS paymentIcon,

          m.code AS methodCode,
          m.title AS methodTitle,

          t.code AS timeOptionCode,
          t.title AS timeOptionTitle,
          t.icon AS timeOptionIcon,

          c.telegram_user_id AS customerTelegramId,

          o.pickup_store_id,
          ps.name AS pickupStoreName,
          ps.address AS pickupStoreAddress,

          ca.comment AS address_comment_from_cust,
          ca.city AS deliveryAddressCity,
          ca.street AS deliveryAddressStreet,
          ca.house AS deliveryAddressHouse,
          ca.entrance AS deliveryAddressEntrance,
          ca.floor AS deliveryAddressFloor,
          ca.apartment AS deliveryAddressApartment,
          ca.address_ref AS deliveryAddressRef,
          ca.selected_object_type AS deliverySelectedObjectType,
          ca.resolved_city_source_key AS deliveryResolvedCitySourceKey,
          ca.address_context_locality AS deliveryAddressContextLocality,
          ca.address_normalized_display AS deliveryAddressNormalizedDisplay,
          ca.lat AS deliveryAddressLat,
          ca.lng AS deliveryAddressLng,
          ca.delivery_store_id AS deliveryStoreId,
          ca.delivery_zone_id AS deliveryZoneId,
          dz.name AS deliveryZoneName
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
        LEFT JOIN cust_customer_addresses ca
          ON ca.tenant_id=o.tenant_id AND ca.id=o.delivery_address_id AND ca.is_active=1
        LEFT JOIN ten_delivery_zones dz
          ON dz.tenant_id=o.tenant_id AND dz.id=ca.delivery_zone_id
        WHERE ${where}
        ORDER BY ${orderBy}
        LIMIT ? OFFSET ?
        `,
        [...params, limit, offset]
      );

      const baseData = rows.map((r) => {
        const items = parseOrderItemsJson(r.items);
        const discountsJson = parseOrderDiscountsJson(r.discounts_json);
        const benefitsMeta = parseOrderBenefitsMetaJson(r.benefits_meta_json);
        const itemsTotal = items.reduce((sum, item) => sum + Number(item.line_total || 0), 0);
        const totalPrice = Number(r.total_price || 0);
        let deliveryCost = 0;
        if ((r.methodCode ?? null) === 'delivery') {
          const diff = totalPrice - itemsTotal;
          const computed = diff > 0 ? diff : 0;
          const stored = r.delivery_cost != null ? Number(r.delivery_cost || 0) : null;
          deliveryCost = stored ?? computed;
        }

        const effectiveAddressComment = (r.address_comment && String(r.address_comment).trim())
          ? r.address_comment
          : (r.address_comment_from_cust && String(r.address_comment_from_cust).trim())
            ? r.address_comment_from_cust
            : null;

        return {
          ...r,
          subscription_day_pricing:subscriptionDayPricing(r),subscription_pricing: parseOrderJsonObject(r.subscription_pricing,null),
          address_comment: effectiveAddressComment,
          created_at: helpers.utcToStoreDateTime(r.created_at, storeTimezone),
          items,
          total_price: totalPrice,
          items_total: itemsTotal,
          delivery_cost: deliveryCost,
          discount_amount: Number(r.discount_amount || 0),
          discounts_json: discountsJson,
          benefits_meta: benefitsMeta,
          is_paid: Number(r.is_paid || 0) === 1 ? 1 : 0,
      paymentSummary:adminPaymentSummary(r,storeTimezone),
      fulfillment_eligible:isOrderEligibleForFulfillment(r),
          delivery_address_id: r.delivery_address_id ?? null,

          status_code: r.statusCode ?? null,
          status_title: r.statusTitle ?? null,
          status_color: r.statusColor ?? null,

          payment_code: r.paymentCode ?? null,
          payment_title: r.paymentTitle ?? null,
          payment_icon: r.paymentIcon ?? null,

          method_code: r.methodCode ?? null,
          method_title: r.methodTitle ?? null,

          time_option_code: r.timeOptionCode ?? null,
          time_option_title: r.timeOptionTitle ?? null,
          time_option_icon: r.timeOptionIcon ?? null,

          telegram_user_id: r.customerTelegramId ?? null,

          pickup_store_id: r.pickup_store_id ?? null,
          pickup_store_name: r.pickupStoreName ?? null,
          pickup_store_address: r.pickupStoreAddress ?? null,
          delivery_address_city: helpers.strOrNull(r.deliveryAddressCity),
          delivery_address_street: helpers.strOrNull(r.deliveryAddressStreet),
          delivery_address_house: helpers.strOrNull(r.deliveryAddressHouse),
          delivery_address_entrance: helpers.strOrNull(r.deliveryAddressEntrance),
          delivery_address_floor: helpers.strOrNull(r.deliveryAddressFloor),
          delivery_address_apartment: helpers.strOrNull(r.deliveryAddressApartment),
          delivery_address_ref: helpers.strOrNull(r.deliveryAddressRef),
          delivery_selected_object_type: helpers.strOrNull(r.deliverySelectedObjectType),
          delivery_resolved_city_source_key: helpers.strOrNull(r.deliveryResolvedCitySourceKey),
          delivery_address_context_locality: helpers.strOrNull(r.deliveryAddressContextLocality),
          delivery_address_normalized_display: helpers.strOrNull(r.deliveryAddressNormalizedDisplay),
          delivery_address_lat: r.deliveryAddressLat != null ? Number(r.deliveryAddressLat) : null,
          delivery_address_lng: r.deliveryAddressLng != null ? Number(r.deliveryAddressLng) : null,
          delivery_store_id: Number.isFinite(Number(r.deliveryStoreId)) && Number(r.deliveryStoreId) > 0 ? Number(r.deliveryStoreId) : null,
          delivery_zone_id: Number.isFinite(Number(r.deliveryZoneId)) && Number(r.deliveryZoneId) > 0 ? Number(r.deliveryZoneId) : null,
          delivery_zone_name: helpers.strOrNull(r.deliveryZoneName),
        };
      });
      await enrichOrdersWithBuyXGetYBadges(tenantId, storeId, baseData);
      await annotateOrderPackaging(db, tenantId, baseData.flatMap(order => order.items || []));
      const data = await attachRefundDataToOrders(db, tenantId, storeId, baseData, { storeTimezone });

      res.json({ ok: true, data });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/admin/orders/changes?since=cursor
  router.get("/changes", (req, res) => {
    try {
      setOrdersNoStore(res);
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const since = Number(req.query.since || 0);
      const cursorState = ordersEvents.inspectCursor(tenantId, storeId, since);
      const cursor = Number(cursorState.currentCursor || 0);
      const accessRule = String(req.permission?.accessRule || "all");
      if (req.rbacContext === "courier" || accessRule === "assigned" || accessRule === "own") {
        return res.json({
          ok: true,
          epoch: ordersEvents.getEpoch(),
          data: [],
          cursor,
          reset_required: cursorState.resetRequired || cursor > Math.max(0, since),
          reason: cursorState.resetRequired ? cursorState.reason : (cursor > Math.max(0, since) ? "permission_scope" : null),
        });
      }
      if (cursorState.resetRequired) {
        return res.json({
          ok: true,
          epoch: ordersEvents.getEpoch(),
          data: [],
          cursor,
          reset_required: true,
          reason: cursorState.reason || null,
        });
      }
      const data = ordersEvents.getChanges(tenantId, storeId, since);
      res.json({
        ok: true,
          epoch: ordersEvents.getEpoch(),
        data,
        cursor,
        reset_required: false,
        reason: null,
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/admin/orders/changes/wait?since=cursor&timeout_ms=20000
  router.get("/changes/wait", async (req, res) => {
    try {
      setOrdersNoStore(res);
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const since = Number(req.query.since || 0);
      const timeoutMs = Number(req.query.timeout_ms || req.query.timeout || 20000);
      const cursorState = ordersEvents.inspectCursor(tenantId, storeId, since);
      const cursorNow = Number(cursorState.currentCursor || 0);

      if (cursorState.resetRequired) {
        return res.json({
          ok: true,
          data: {
            changed: false,
            timeout: false,
            cursor: cursorNow,
            reset_required: true,
            reason: cursorState.reason || null,
          },
        });
      }

      if (Number.isFinite(since) && since > 0 && cursorNow > since) {
        return res.json({
          ok: true,
          data: {
            changed: true,
            timeout: false,
            cursor: cursorNow,
            reset_required: false,
            reason: null,
          },
        });
      }
      if ((!Number.isFinite(since) || since <= 0) && cursorNow > 0) {
        return res.json({
          ok: true,
          data: {
            changed: true,
            timeout: false,
            cursor: cursorNow,
            reset_required: false,
            reason: null,
          },
        });
      }

      const waitResult = await ordersEvents.waitForChanges(tenantId, storeId, timeoutMs);
      const cursor = Number(waitResult?.cursor || ordersEvents.getCurrentCursor(tenantId, storeId) || 0);
      const changed = Number.isFinite(cursor) && cursor > (Number.isFinite(since) ? since : 0);

      return res.json({
        ok: true,
        data: {
          changed,
          timeout: waitResult?.timeout === true,
          cursor,
          reset_required: false,
          reason: null,
        },
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // GET /api/admin/orders/new-count
  router.get("/new-count", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const accessRule = String(req.permission?.accessRule || "all");
      const scopeSql = req.rbacContext === "courier"
        ? " AND (o.assigned_user_id IS NULL OR o.assigned_user_id=?)"
        : accessRule === "assigned"
          ? " AND o.assigned_user_id=?"
        : accessRule === "own"
          ? " AND o.created_by_user_id=?"
          : "";
      const scopeParams = scopeSql ? [Number(req.user?.userId || 0)] : [];
      const [rows] = await db.query(
        `SELECT COUNT(*) AS cnt
         FROM order_orders o
         LEFT JOIN order_statuses s
           ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
         WHERE o.tenant_id=? AND o.store_id=? AND o.is_active=1
           AND COALESCE(s.is_final, 0)=0
           AND (
             LOWER(COALESCE(s.code, ''))='new'
             OR LOWER(COALESCE(s.title, '')) LIKE 'нов%'
           )${scopeSql}`,
        [tenantId, storeId, ...scopeParams]
      );
      const total = Math.max(0, Number(rows?.[0]?.cnt || 0));
      res.json({ ok: true, data: { total } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });
  // ---------------------------
  // print template
  // ---------------------------
  router.get('/print/options', async (req,res) => {
    try { const {getPrintChoices}=require('../printPush');res.json({ok:true,data:await getPrintChoices(db,helpers.getTenantId(req),helpers.getStoreId(req))}); }
    catch(error) {console.error('Print choices:',error);res.status(500).json({ok:false,error:'PRINT_OPTIONS_FAILED'});}
  });
  router.post('/print/documents', async (req,res) => {
    const errorId=crypto.randomUUID();
    const started=process.hrtime.bigint();
    let preparationMs=0;
    try {
      const {preparePrintDocuments,enqueueDocuments}=require('../printPush');
      const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req);
      if (!Array.isArray(req.body?.order_ids)) return res.status(400).json({ok:false,error:'BAD_ORDER_IDS'});
      const orderIds=[...new Set(req.body.order_ids)];
      const printContext=req.body.print_context || (orderIds.length>1?'bulk':'order');
      if(!['bulk','order'].includes(printContext) || (printContext==='order' && orderIds.length!==1))return res.status(400).json({ok:false,error:'BAD_PRINT_CONTEXT'});
      if (!['agent','browser'].includes(req.body?.destination)) return res.status(400).json({ok:false,error:'BAD_PRINT_DESTINATION'});
      const documents=await preparePrintDocuments(db,{tenantId,storeId,orderIds,selections:req.body?.selections,destination:req.body.destination,bulk:printContext==='bulk'});
      preparationMs=Number(process.hrtime.bigint()-started)/1e6;
      res.setHeader('Server-Timing',`print_prepare;dur=${preparationMs.toFixed(1)}`);
      if (documents.length>500) return res.status(400).json({ok:false,error:'TOO_MANY_DOCUMENTS'});
      if (req.body.destination==='browser') return res.json({ok:true,data:{documents:documents.map(({html,copies,type,title})=>({html,copies,type,title}))}});
      const count=await enqueueDocuments(db,{tenantId,storeId,documents,requestId:req.body?.request_id});
      const queueMs=Number(process.hrtime.bigint()-started)/1e6-preparationMs;
      res.setHeader('Server-Timing',`print_prepare;dur=${preparationMs.toFixed(1)}, print_enqueue;dur=${queueMs.toFixed(1)}`);
      res.json({ok:true,data:{queued:count}});
    } catch(error) {
      console.error('Print documents:',{errorId,tenantId:helpers.getTenantId(req),storeId:helpers.getStoreId(req),destination:req.body?.destination,orderIds:req.body?.order_ids,selections:req.body?.selections,context:error.printContext},error);
      res.status(400).json({ok:false,error:error.code==='ER_BAD_FIELD_ERROR'?'PRINT_MIGRATION_REQUIRED':/^[A-Z_]+$/.test(error.message)?error.message:'PRINT_FAILED',error_id:errorId});
    }
  });

  // GET /api/admin/orders/:id/print-template
  router.get("/:id/print-template", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }

      if (!orderPrintTemplateBuilder || typeof orderPrintTemplateBuilder.buildOrderTemplateHtml !== "function") {
        return res.status(503).json({ ok: false, error: "PRINT_TEMPLATE_UNAVAILABLE" });
      }
      const html = await orderPrintTemplateBuilder.buildOrderTemplateHtml(tenantId, storeId, id);
      if (!html) {
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }

      res.json({ ok: true, data: { html } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // POST /api/admin/orders/:id/print-item-label
  router.post("/:id/print-item-label", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      const rawItemIndex = Number(req.body?.item_index);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }
      if (!Number.isFinite(rawItemIndex) || rawItemIndex < 0) {
        return res.status(400).json({ ok: false, error: "BAD_ITEM_INDEX" });
      }
      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if (!payload) {
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }
      const productId = Number(req.body?.product_id);
      const [tokenRows] = await db.query(
        `SELECT id, token
           FROM print_api_tokens
          WHERE tenant_id=? AND store_id=?
          ORDER BY id DESC
          LIMIT 1`,
        [tenantId, storeId]
      );
      const tokenRow = tokenRows && tokenRows[0] ? tokenRows[0] : null;
      if (!tokenRow || !String(tokenRow.token || "").trim()) {
        return res.status(404).json({ ok: false, error: "PRINT_API_TOKEN_NOT_FOUND" });
      }
      const createdAt = payload.created_at || null;
      const items = Array.isArray(payload.items) ? payload.items : [];
      let itemIndex = rawItemIndex;
      if (Number.isFinite(productId) && productId > 0) {
        const matchedIndex = items.findIndex((item) => Number(item?.product_id || 0) === productId);
        if (matchedIndex >= 0) {
          itemIndex = matchedIndex;
        }
      }
      if (!Number.isFinite(itemIndex) || itemIndex < 0) {
        return res.status(400).json({ ok: false, error: "BAD_ITEM_INDEX" });
      }
      const ok = await enqueueSingleLabelPrintJob(db, {
        tenantId,
        storeId,
        tokenId: Number(tokenRow.id),
        order: {
          ...payload,
          created_at: createdAt,
        },
        itemIndex,
        reprintNonce: Date.now() % 1000000,
      });
      if (!ok) {
        return res.status(400).json({ ok: false, error: "PRINT_LABEL_NOT_AVAILABLE" });
      }
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // order details
  // ---------------------------
  // GET /api/admin/orders/:id
  async function paymentOrder(req) {
    const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req),id=Number(req.params.id);
    if(!Number.isInteger(id) || id<1)throw Object.assign(new Error('BAD_ID'),{status:400});
    const [rows]=await db.query(`SELECT o.*,s.code AS status_code,s.is_final FROM order_orders o
      LEFT JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.id=o.status_id
      WHERE o.tenant_id=? AND o.store_id=? AND o.id=? AND o.is_active=1`,[tenantId,storeId,id]);
    if(!rows.length)throw Object.assign(new Error('NOT_FOUND'),{status:404});
    return rows[0];
  }
  function adminPaymentSummary(order,timezone) {
    const summary=getOrderPaymentSummary(order);
    if(summary.paidAt)summary.paidAt=helpers.utcToStoreDateTime(summary.paidAt,timezone);
    return summary;
  }
  router.get('/:id/payment',async(req,res)=>{
    try {
      const order=await paymentOrder(req);
      const permissions=await paymentPermissions(req.user);
      const detailsAllowed=permissions.read;
      const refundManageAllowed=permissions.manage && (await can(req.user, 'orders.refund', order)).allowed;
      const timezone=await getStoreTimezone(order.tenant_id,order.store_id);
      const summary=adminPaymentSummary(order,timezone);
      let attempts=[],refunds=[],detailsUnavailable=false;
      if(detailsAllowed && Number(order.online_payment_required)) {
        try {const snapshot=await createOrderOnlinePayment({db,client:req.app.get('paymentServiceClient')}).snapshot(order);attempts=snapshot.attempts;refunds=snapshot.refunds;}
        catch(error){detailsUnavailable=true;console.warn(JSON.stringify({operation:'order.payment.history',orderId:order.id,code:error.code || 'PAYMENT_INTERNAL_ERROR'}));}
      }
      attempts=attempts.map(attempt=>({...attempt,createdAt:helpers.utcToStoreDateTime(attempt.createdAt,timezone),paidAt:attempt.paidAt?helpers.utcToStoreDateTime(attempt.paidAt,timezone):null}));
      res.set('cache-control','no-store').json({ok:true,data:{summary,attempts,refunds,detailsAllowed,refundManageAllowed,detailsUnavailable}});
    }catch(error){res.status(error.status || 500).json({ok:false,error:error.status?error.message:'PAYMENT_INTERNAL_ERROR'});}
  });
  router.post('/:id/payment/refresh',async(req,res)=>{
    try {
      const order=await paymentOrder(req);
      if(!Number(order.online_payment_required))return res.status(409).json({ok:false,error:'ONLINE_PAYMENT_NOT_AVAILABLE'});
      const bridge=createOrderOnlinePayment({db,client:req.app.get('paymentServiceClient')});
      await bridge.claimRefresh(order);
      const payment=await bridge.state(order);
      await req.app.get('synchronizeOrderOnlinePayment')(order,payment);
      const current=await paymentOrder(req);
      res.set('cache-control','no-store').json({ok:true,data:{summary:adminPaymentSummary(current,await getStoreTimezone(current.tenant_id,current.store_id))}});
    }catch(error){res.status(error.status || 503).json({ok:false,error:error.code || 'PAYMENT_SERVICE_UNAVAILABLE'});}
  });
  router.get("/:id", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }

      if (req.query.stock_only === "1") {
        res.set("Cache-Control", "no-store");
        return res.json({ ok: true, data: await readOrderStockDeductions(tenantId, storeId, id) });
      }
      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if (!payload) {
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }

      res.json({ ok: true, data: payload });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // change paid flag
  // ---------------------------
  // PUT /api/admin/orders/:id/paid
  router.put("/:id/paid", async function savePayment(req, res, next, checkedAttempt = false) {
    let conn = null;
    let transactionStarted = false;
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      const isPaidRaw = Number(req.body?.is_paid);
      const hasPaymentCode = Object.prototype.hasOwnProperty.call(req.body || {}, "payment_code");
      const hasChangeFrom = Object.prototype.hasOwnProperty.call(req.body || {}, "change_from");
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }
      if (!(isPaidRaw === 0 || isPaidRaw === 1)) {
        return res.status(400).json({ ok: false, error: "BAD_IS_PAID" });
      }
      if (req.rbacContext === "courier" && isPaidRaw !== 1) {
        return res.status(403).json({ ok: false, error: "COURIER_PAYMENT_REVERSAL_FORBIDDEN" });
      }

      conn = await db.getConnection();
      await conn.beginTransaction();
      transactionStarted = true;
      const claim = await claimOrderMutationIdempotency(conn, req, {
        tenantId, storeId, orderId: id, operation: "order.payment", body: req.body,
      });
      if (claim.conflict || claim.inProgress || claim.replay) {
        await conn.rollback();
        transactionStarted = false;
        conn.release();
        conn = null;
        if (claim.conflict) {
          return res.status(409).json({ ok: false, error: claim.code });
        }
        if (claim.inProgress) {
          return res.status(425).json({ ok: false, error: claim.code });
        }
        const replayPayload = await fetchOrderPayload(tenantId, storeId, id);
        return res.status(claim.responseStatus).json(replayPayload
          ? { ok: true, data: replayPayload, idempotency_replay: true }
          : (claim.responseBody || { ok: true, idempotency_replay: true }));
      }

      await conn.query('INSERT INTO payment_order_guards (tenant_id,store_id,order_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE order_id=VALUES(order_id)',[tenantId,storeId,id]);
      await conn.query('SELECT order_id FROM payment_order_guards WHERE tenant_id=? AND store_id=? AND order_id=? FOR UPDATE',[tenantId,storeId,id]);
      const [existingRows] = await conn.query(
        `SELECT o.id,
                o.total_price,o.tenant_id,o.store_id,o.subscription_id,o.subscription_day,o.discounts_json,o.benefits_meta_json,
                o.change_from,
                o.is_paid, o.assigned_user_id,
                o.payment_id, o.online_payment_required, o.online_payment_status, o.payment_projection, o.manual_paid_at,
                p.code AS payment_code
           FROM order_orders o
      LEFT JOIN order_payments p
             ON p.tenant_id=o.tenant_id
            AND p.store_id=o.store_id
            AND p.id=o.payment_id
          WHERE o.tenant_id=? AND o.store_id=? AND o.id=? AND o.is_active=1
          LIMIT 1
          FOR UPDATE`,
        [tenantId, storeId, id]
      );
      if (!existingRows.length) {
        await conn.rollback();
        transactionStarted = false;
        conn.release();
        conn = null;
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }

      const existing = existingRows[0] || {};
      if (!isPaidRaw && req.body?.defer_payment === true && Number(existing.is_paid) === 1) {
        await conn.rollback();
        transactionStarted = false;
        conn.release();
        conn = null;
        return res.status(409).json({ ok: false, error: "ORDER_ALREADY_PAID" });
      }
      if (existing.subscription_id && (existing.subscription_day>1 || !isPaidRaw)) {
        await conn.rollback();transactionStarted=false;
        conn.release();conn=null;
        return res.status(409).json({ok:false,error:'SUBSCRIPTION_PAYMENT_LOCKED'});
      }
      if (isPaidRaw === 1 && Object.prototype.hasOwnProperty.call(req.body || {}, "expected_total")) {
        const expectedTotal = Number(req.body.expected_total);
        if (!Number.isFinite(expectedTotal) || Math.abs(expectedTotal - Number(existing.total_price)) > 0.01) {
          throw Object.assign(new Error("ORDER_PRICING_CHANGED"), { code: "ORDER_PRICING_CHANGED" });
        }
      }
      if (req.rbacContext === "courier" && (!canReceiveCourierPayment(req, existing) || Number(existing.is_paid) === 1)) {
        await conn.rollback(); transactionStarted = false; conn.release(); conn = null;
        return res.status(Number(existing.is_paid) === 1 ? 409 : 403).json({ ok: false, error: Number(existing.is_paid) === 1 ? "ORDER_ALREADY_PAID" : "RESOURCE_FORBIDDEN" });
      }
      const [gatewayPaid]=await conn.query('SELECT id FROM payment_payments WHERE tenant_id=? AND store_id=? AND order_id=? AND captured_amount>0 LIMIT 1 FOR UPDATE',[tenantId,storeId,id]);
      const replaceOnline = req.body?.replace_online_payment === true;
      if (replaceOnline && (Number(existing.is_paid) || Number(getOrderPaymentSummary(existing).paidAmount) > 0)) {
        await conn.rollback(); transactionStarted=false; conn.release(); conn=null;
        return res.status(409).json({ok:false,error:'ORDER_ALREADY_PAID'});
      }
      const canReplace = isPaidRaw === 1 && !existing.subscription_id && Number(existing.online_payment_required) === 1
        && existing.payment_code === 'online' && ['cash','card'].includes(req.body.payment_code)
        && req.body.expected_total != null && Number(req.body.expected_total) === Number(existing.total_price);
      if(gatewayPaid.length || (replaceOnline ? !canReplace : (Number(existing.online_payment_required) && !['cash','card'].includes(existing.payment_code)))) {
        await conn.rollback();transactionStarted=false;conn.release();conn=null;
        return res.status(409).json({ok:false,error:'ONLINE_PAYMENT_MANAGED_BY_GATEWAY'});
      }
      let nextPaymentId = Number(existing.payment_id || 0) > 0 ? Number(existing.payment_id) : null;
      let effectivePaymentCode = String(existing.payment_code || "").trim().toLowerCase();

      if (hasPaymentCode) {
        const paymentCode = String(req.body?.payment_code || "").trim();
        if (!paymentCode) {
          await conn.rollback();
          transactionStarted = false;
          conn.release();
          conn = null;
          return res.status(400).json({ ok: false, error: "BAD_PAYMENT_CODE" });
        }
        const [paymentRows] = await conn.query(
          `SELECT id, code
             FROM order_payments
            WHERE tenant_id=? AND store_id=? AND code=? AND is_active=1
            LIMIT 1`,
          [tenantId, storeId, paymentCode]
        );
        if (!paymentRows.length) {
          await conn.rollback();
          transactionStarted = false;
          conn.release();
          conn = null;
          return res.status(400).json({ ok: false, error: "BAD_PAYMENT_CODE" });
        }
        nextPaymentId = Number(paymentRows[0]?.id || 0) > 0 ? Number(paymentRows[0].id) : null;
        effectivePaymentCode = String(paymentRows[0]?.code || paymentCode).trim().toLowerCase();
      }

      if(effectivePaymentCode==='online') {
        await conn.rollback();transactionStarted=false;conn.release();conn=null;
        return res.status(409).json({ok:false,error:'ONLINE_PAYMENT_MANAGED_BY_GATEWAY'});
      }
      if (req.rbacContext === "courier" && !['cash', 'card'].includes(effectivePaymentCode)) {
        await conn.rollback(); transactionStarted = false; conn.release(); conn = null;
        return res.status(403).json({ ok: false, error: "COURIER_PAYMENT_METHOD_FORBIDDEN" });
      }
      const totalPrice = Number(existing.total_price || 0);
      const isCashPayment = effectivePaymentCode.includes("cash") || effectivePaymentCode.includes("нал");
      let nextChangeFrom = Number(existing.change_from || 0) > 0 ? Number(existing.change_from) : null;

      if (!isCashPayment) {
        nextChangeFrom = null;
      } else if (hasChangeFrom) {
        const rawChangeFrom = req.body?.change_from;
        if (rawChangeFrom == null || rawChangeFrom === "") {
          nextChangeFrom = null;
        } else {
          const numericChangeFrom = Number(rawChangeFrom);
          if (!Number.isFinite(numericChangeFrom) || numericChangeFrom <= 0) {
            nextChangeFrom = null;
          } else if (numericChangeFrom <= totalPrice) {
            await conn.rollback();
            transactionStarted = false;
            conn.release();
            conn = null;
            return res.status(400).json({ ok: false, error: "BAD_CHANGE_FROM" });
          } else {
            nextChangeFrom = numericChangeFrom;
          }
        }
      }

      if (replaceOnline) {
        const [attempts] = await conn.query(
          "SELECT id,status,reconciliation_state FROM payment_payments WHERE tenant_id=? AND store_id=? AND order_id=? FOR UPDATE",
          [tenantId,storeId,id]);
        const active = attempts.filter(row => !['cancelled','failed'].includes(row.status));
        const [uncertain] = attempts.length ? await conn.query(
          "SELECT id FROM payment_provider_operations WHERE tenant_id=? AND store_id=? AND payment_id IN (?) AND status IN ('reserved','uncertain') LIMIT 1 FOR UPDATE",
          [tenantId,storeId,attempts.map(row => row.id)]) : [[]];
        if (active.length && active.every(row => row.status === 'created') && !uncertain.length) {
          // Close only unsubmitted attempts, atomically with the manual payment.
          await createPaymentCore(db).closeForMethodChange(conn, {tenantId,storeId,orderId:id});
        } else if (active.length || uncertain.length || attempts.some(row => row.reconciliation_state === 'manual_review')) {
          // Provider operations take the same order lock. Release it, then revalidate under lock.
          await conn.rollback(); transactionStarted=false; conn.release(); conn=null;
          const client = req.app.get('paymentServiceClient');
          const cancellable = active.length === 1 && ['pending','waiting_for_confirmation'].includes(active[0].status)
            && !attempts.some(row => row.reconciliation_state === 'manual_review');
          if (!checkedAttempt && client && !uncertain.length && cancellable) {
            const paymentId = active[0].id;
            try {
              await client.cancelPayment({tenantId,storeId,paymentId,idempotencyKey:'change-method:'+paymentId});
              await client.closeForMethodChange({tenantId,storeId,idempotencyKey:'verify-change:'+paymentId},{orderId:String(id)});
              return savePayment(req,res,next,true);
            } catch (error) {
              console.warn('Online payment method change failed',id,error.code);
            }
          }
          return res.status(409).json({ok:false,error:'ONLINE_PAYMENT_UNRESOLVED'});
        }
        await conn.query('UPDATE order_orders SET online_payment_status=NULL,online_payment_total=NULL WHERE tenant_id=? AND store_id=? AND id=?',[tenantId,storeId,id]);
      }

      const [result] = await conn.query(
        `UPDATE order_orders
         SET is_paid=?,
             payment_id=?,
             change_from=?
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1`,
        [isPaidRaw, nextPaymentId, nextChangeFrom, tenantId, storeId, id]
      );
      await conn.query('UPDATE order_orders SET manual_paid_at=IF(?,UTC_TIMESTAMP(6),NULL),manual_paid_by=IF(?,?,NULL),online_payment_required=IF(?,0,online_payment_required) WHERE tenant_id=? AND store_id=? AND id=?',
        [isPaidRaw,isPaidRaw,req.user.userId,isPaidRaw,tenantId,storeId,id]);
      await conn.query("INSERT INTO order_payment_audit (tenant_id,store_id,order_id,actor_user_id,type,amount,created_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(6))",
        [tenantId,storeId,id,req.user.userId,isPaidRaw?'manual_paid':'manual_unpaid',existing.total_price]);
      if (!Number(result?.affectedRows || 0)) {
        await conn.rollback();
        transactionStarted = false;
        conn.release();
        conn = null;
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }

      if (existing.subscription_id) await require('../helpers/orderFulfillment').paySubscription(conn,existing,settleOrderBonus,req.user.userId);
      await completeOrderMutationIdempotency(conn, claim, 200, { ok: true, order_id: id });
      await conn.commit();
      transactionStarted = false;
      conn.release();
      conn = null;
      void pruneCompletedOrderMutationIdempotency(tenantId, storeId).catch((err) => {
        console.warn("Order mutation idempotency cleanup failed:", String(err?.message || err));
      });

      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if (!payload) {
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }
      if (ordersEvents && typeof ordersEvents.publish === "function") {
        ordersEvents.publish(tenantId, storeId, "order.updated", payload);
      }

      res.json({ ok: true, data: payload });
    } catch (e) {
      if (transactionStarted && conn) {
        try { await conn.rollback(); } catch {}
      }
      if (conn) conn.release();
      console.error(e);
      if (e?.code === "PAYMENT_PROVIDER_RECOVERY_REQUIRED" || e?.code === "PAYMENT_INVALID_STATE") {
        return res.status(409).json({ok:false,error:'ONLINE_PAYMENT_UNRESOLVED'});
      }
      if (e?.code === "ORDER_PRICING_CHANGED") return res.status(409).json({ ok: false, error: e.code });
      if (e?.code === "IDEMPOTENCY_KEY_INVALID") {
        return res.status(400).json({ ok: false, error: e.code });
      }
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // create refund
  // ---------------------------
  // POST /api/admin/orders/:id/refunds
  router.post('/:id/refunds/:refundId/retry',async(req,res)=>{
    const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req),id=Number(req.params.id),refundId=Number(req.params.refundId),value=req.body;
    const email=String(value?.receipt_email || '').trim(),key=String(value?.retry_key || ''),attempt=Number(value?.expected_attempt);
    const retryHash=crypto.createHash('sha256').update(JSON.stringify({email,attempt})).digest('hex');
    if(!req.is('application/json') || !Number.isInteger(id) || id<1 || !Number.isInteger(refundId) || refundId<1
      || !value || value.confirmed!==true || !Number.isInteger(attempt) || attempt<1 || !/^[a-zA-Z0-9_-]{1,64}$/.test(key)
      || (email && (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
      || Object.keys(value).some(name=>!['confirmed','receipt_email','retry_key','expected_attempt'].includes(name)))return res.status(400).json({ok:false,error:'PAYMENT_INPUT_INVALID'});
    let conn;
    try {
      if(!(await paymentPermissions(req.user)).manage)return res.status(403).json({ok:false,error:'FORBIDDEN'});
      const [saved]=await db.query('SELECT retry_idempotency_key,retry_payload_hash,financial_attempt FROM order_refunds WHERE tenant_id=? AND store_id=? AND order_id=? AND id=?',[tenantId,storeId,id,refundId]);
      if(saved[0]?.retry_idempotency_key===key) {
        if(saved[0].retry_payload_hash!==retryHash || Number(saved[0].financial_attempt)!==attempt+1)return res.status(409).json({ok:false,error:'PAYMENT_IDEMPOTENCY_CONFLICT'});
        return res.json({ok:true,data:await fetchOrderPayload(tenantId,storeId,id)});
      }
      const [orders]=await db.query('SELECT * FROM order_orders WHERE tenant_id=? AND store_id=? AND id=? AND online_payment_required=1',[tenantId,storeId,id]);
      if(!orders.length)return res.status(404).json({ok:false,error:'NOT_FOUND'});
      const bridge=createOrderOnlinePayment({db,client:req.app.get('paymentServiceClient')}),snapshot=await bridge.snapshot(orders[0]);
      if(snapshot.anomalies?.length || snapshot.attempts?.some(p=>p.operations?.some(op=>['reserved','uncertain'].includes(op.status))))return res.status(409).json({ok:false,error:'PAYMENT_PROVIDER_RECOVERY_REQUIRED'});
      const refunds=(snapshot.refunds || []).filter(r=>String(r.orderReturnId)===String(refundId));
      if(refunds.some(r=>!['failed','cancelled'].includes(r.status)))return res.status(409).json({ok:false,error:'PAYMENT_INVALID_STATE'});
      conn=await db.getConnection();await conn.beginTransaction();
      const [rows]=await conn.query('SELECT * FROM order_refunds WHERE tenant_id=? AND store_id=? AND order_id=? AND id=? FOR UPDATE',[tenantId,storeId,id,refundId]);
      const row=rows[0];
      if(!row)throw Object.assign(new Error(),{code:'PAYMENT_NOT_FOUND',status:404});
      if(row.retry_idempotency_key===key && row.retry_payload_hash===retryHash && Number(row.financial_attempt)===attempt+1) {await conn.commit();conn.release();conn=null;return res.json({ok:true,data:await fetchOrderPayload(tenantId,storeId,id)});}
      if(row.financial_state!=='failed' || Number(row.financial_attempt)!==attempt)throw Object.assign(new Error(),{code:'PAYMENT_INVALID_STATE',status:409});
      await conn.query(`UPDATE order_refunds SET financial_state='queued',financial_attempt=financial_attempt+1,financial_error_code=NULL,
        retry_idempotency_key=?,retry_payload_hash=?,receipt_email=?,dispatch_after=UTC_TIMESTAMP(6),dispatch_lease_token=NULL,dispatch_lease_until=NULL WHERE tenant_id=? AND store_id=? AND id=?`,[key,retryHash,email || row.receipt_email,tenantId,storeId,refundId]);
      await conn.query(`INSERT INTO order_payment_audit (tenant_id,store_id,order_id,actor_user_id,type,amount,created_at)
        VALUES (?,?,?,?,'gateway_refund_retry',?,UTC_TIMESTAMP(6))`,[tenantId,storeId,id,req.user.userId,row.total_amount]);
      await conn.commit();conn.release();conn=null;
      await bridge.dispatchRefund(refundId,tenantId,storeId);
      const payload=await fetchOrderPayload(tenantId,storeId,id);if(payload)ordersEvents?.publish(tenantId,storeId,'order.updated',payload);
      res.json({ok:true,data:payload});
    }catch(error){if(conn)await conn.rollback();res.status(error.status || 500).json({ok:false,error:/^PAYMENT_[A-Z_]+$/.test(error.code || '')?error.code:'PAYMENT_INTERNAL_ERROR'});}
    finally{conn?.release();}
  });
  router.post("/:id/refunds", async (req, res) => {
    const conn = await db.getConnection();
    let transactionStarted = false;
    let connectionReleased = false;
    const safeRelease = () => {
      if (!connectionReleased) {
        conn.release();
        connectionReleased = true;
      }
    };

    try {
      await ensureRefundTables();
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      const paymentCode = String(req.body?.payment_code || "").trim();
      const comment = helpers.strOrNull(req.body?.comment);
      const itemsInput = Array.isArray(req.body?.items) ? req.body.items : [];

      if (!Number.isFinite(id) || id <= 0) {
        safeRelease();
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }
      if (!paymentCode) {
        safeRelease();
        return res.status(400).json({ ok: false, error: "BAD_PAYMENT_CODE" });
      }

      await conn.beginTransaction();
      transactionStarted = true;

      const [orderRows] = await conn.query(
        `
        SELECT
          o.id,
          o.items,
          o.total_price,
          o.delivery_cost,
          o.subscription_id,o.is_paid, o.online_payment_required,o.payment_id,o.payment_projection
        FROM order_orders o
        WHERE o.tenant_id=? AND o.store_id=? AND o.id=? AND o.is_active=1
        LIMIT 1
        FOR UPDATE
        `,
        [tenantId, storeId, id]
      );
      if (!orderRows.length) {
        await conn.rollback();
        transactionStarted = false;
        safeRelease();
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }

      const orderRow = orderRows[0] || {};
      if(orderRow.subscription_id){
        await conn.rollback();transactionStarted=false;safeRelease();
        return res.status(409).json({ok:false,error:'SUBSCRIPTION_REFUND_REQUIRED'});
      }
      const gateway=Number(orderRow.online_payment_required)===1;
      const refundKey=String(req.body?.refund_request_key || req.get("Idempotency-Key") || "");
      const fingerprint=crypto.createHash("sha256").update(JSON.stringify({items:itemsInput,comment,email:req.body?.receipt_email || null})).digest("hex");
      if(gateway) {
        const email=String(req.body?.receipt_email || '').trim();
        if(comment && comment.length>255) {
          await conn.rollback();transactionStarted=false;safeRelease();return res.status(400).json({ok:false,error:'PAYMENT_INPUT_INVALID'});
        }
        if(email && (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
          await conn.rollback();transactionStarted=false;safeRelease();return res.status(400).json({ok:false,error:'PAYMENT_RECEIPT_CONTACT_REQUIRED'});
        }
        if(!(await paymentPermissions(req.user)).manage || req.body?.confirmed!==true || !/^[a-zA-Z0-9_-]{1,64}$/.test(refundKey) || paymentCode!=="online") {
          await conn.rollback();transactionStarted=false;safeRelease();return res.status(403).json({ok:false,error:"PAYMENT_REFUND_CONFIRMATION_REQUIRED"});
        }
        const [prior]=await conn.query("SELECT id,order_id,payload_hash FROM order_refunds WHERE tenant_id=? AND store_id=? AND idempotency_key=?",[tenantId,storeId,refundKey]);
        if(prior.length) {
          await conn.rollback();transactionStarted=false;safeRelease();
          if(prior[0].payload_hash!==fingerprint || Number(prior[0].order_id)!==id)return res.status(409).json({ok:false,error:"PAYMENT_IDEMPOTENCY_CONFLICT"});
          return res.json({ok:true,data:await fetchOrderPayload(tenantId,storeId,id)});
        }
      }
      let items = [];
      try {
        const parsed = orderRow.items ? JSON.parse(orderRow.items) : [];
        if (Array.isArray(parsed)) items = parsed;
      } catch {}

      const [paymentRows] = await conn.query(
        `
        SELECT id, code, title, icon
        FROM order_payments
        WHERE tenant_id=? AND store_id=? AND code=? AND (is_active=1 OR ?=1)
        LIMIT 1
        `,
        [tenantId, gateway?1:storeId, paymentCode,gateway?1:0]
      );
      if (!paymentRows.length) {
        await conn.rollback();
        transactionStarted = false;
        safeRelease();
        return res.status(400).json({ ok: false, error: "BAD_PAYMENT_CODE" });
      }

      const refundMap = await fetchRefundRecordsMap(conn, tenantId, storeId, [id]);
      const orderForRefund = {
        online_payment_required:gateway?1:0,
        id,
        items,
        total_price: roundMoney(orderRow.total_price || 0),
        delivery_cost: roundMoney(orderRow.delivery_cost || 0),
        is_paid:gateway && Number((typeof orderRow.payment_projection==="string"?JSON.parse(orderRow.payment_projection):orderRow.payment_projection)?.paidAmount)>0?1:(Number(orderRow.is_paid || 0)===1?1:0),
      };
      const refundPlan = buildOrderRefundState(orderForRefund, refundMap.get(id) || []);
      const plannedRefund = buildRefundPlan(orderForRefund, refundMap.get(id) || [], itemsInput);

      if (!plannedRefund.ok) {
        await conn.rollback();
        transactionStarted = false;
        safeRelease();
        const errorCode = String(plannedRefund.error || "BAD_REFUND_ITEMS");
        const statusCode = errorCode === "ORDER_NOT_PAID" || errorCode === "NOT_REFUNDABLE"
          ? 409
          : 400;
        return res.status(statusCode).json({ ok: false, error: errorCode, data: refundPlan });
      }

      const payment = paymentRows[0] || {};
      const actor = await resolveRefundActorSnapshot(conn, tenantId, req);
      const [refundResult] = await conn.query(
        `
        INSERT INTO order_refunds (
          tenant_id,
          store_id,
          order_id,
          payment_id,
          payment_code,
          payment_title,
          payment_icon,
          items_total,
          delivery_amount,
          total_amount,
          comment,
          is_full,
          created_by_user_id,
          created_by_name,
          created_by_email
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          tenantId,
          storeId,
          id,
          Number(payment.id || 0) || null,
          String(payment.code || paymentCode).trim(),
          String(payment.title || paymentCode).trim() || null,
          String(payment.icon || "").trim() || null,
          roundMoney(plannedRefund.items_total || 0),
          roundMoney(plannedRefund.delivery_amount || 0),
          roundMoney(plannedRefund.total_amount || 0),
          comment,
          Number(plannedRefund.is_full || 0) === 1 ? 1 : 0,
          actor.createdByUserId,
          actor.createdByName,
          actor.createdByEmail,
        ]
      );

      const refundId = Number(refundResult?.insertId || 0);
      if (!(refundId > 0)) {
        throw new Error("REFUND_INSERT_FAILED");
      }

      if(gateway)await conn.query(`UPDATE order_refunds SET financial_state='queued',idempotency_key=?,payload_hash=?,receipt_email=?,dispatch_after=UTC_TIMESTAMP(6)
        WHERE tenant_id=? AND store_id=? AND id=?`,[refundKey,fingerprint,req.body?.receipt_email || null,tenantId,storeId,refundId]);
      if (Array.isArray(plannedRefund.items) && plannedRefund.items.length) {
        const placeholders = plannedRefund.items.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
        const params = [];
        plannedRefund.items.forEach((item) => {
          params.push(
            tenantId,
            storeId,
            id,
            refundId,
            Number(item.source_item_index || 0),
            JSON.stringify(item.item_snapshot || {}),
            Number(item.refunded_qty || 0),
            roundMoney(item.unit_price || 0),
            roundMoney(item.line_amount || 0)
          );
        });
        await conn.query(
          `
          INSERT INTO order_refund_items (
            tenant_id,
            store_id,
            order_id,
            refund_id,
            source_item_index,
            item_snapshot,
            refunded_qty,
            unit_price,
            line_amount
          ) VALUES ${placeholders}
          `,
          params
        );
      }

      await conn.commit();
      transactionStarted = false;
      safeRelease();

      if(gateway)await createOrderOnlinePayment({db,client:req.app.get('paymentServiceClient')}).dispatchRefund(refundId,tenantId,storeId);
      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if (!payload) {
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }
      if (ordersEvents && typeof ordersEvents.publish === "function") {
        ordersEvents.publish(tenantId, storeId, "order.updated", payload);
      }

      res.status(201).json({ ok: true, data: payload });
    } catch (e) {
      if (transactionStarted) {
        try {
          await conn.rollback();
        } catch {}
      }
      safeRelease();
      console.error(e);
      if (e && (e.code === "BONUS_ACCOUNT_NOT_FOUND" || e.code === "BONUS_BALANCE_NOT_ENOUGH")) {
        return res.status(409).json({ ok: false, error: e.code });
      }
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // assign employee
  // ---------------------------
  // PUT /api/admin/orders/:id/assignee
  router.put("/:id/assignee", async (req, res) => {
    const conn = await db.getConnection();
    let transactionStarted = false;
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      const assignedUserId = Number(req.body?.user_id || 0);
      if (!(id > 0)) return res.status(400).json({ ok: false, error: "BAD_ID" });
      await conn.beginTransaction();
      transactionStarted = true;
      const [tenants] = await conn.query('SELECT id FROM ten_tenants WHERE id=? FOR UPDATE', [tenantId]);
      if (!tenants.length) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ ok: false, error: 'TENANT_NOT_FOUND' }); }

      if (assignedUserId > 0) {
        const [users] = await conn.query(
          `SELECT u.id
           FROM app_users u
           JOIN user_stores us
             ON us.tenant_id=u.tenant_id AND us.user_id=u.id AND us.store_id=?
           WHERE u.tenant_id=? AND u.id=? AND u.is_active=1 AND u.employee_status='active'
           LIMIT 1 FOR UPDATE`,
          [storeId, tenantId, assignedUserId]
        );
        if (!users.length) { await conn.rollback(); transactionStarted = false; return res.status(400).json({ ok: false, error: "INVALID_ASSIGNEE" }); }
      }

      const [result] = await conn.query(
        `UPDATE order_orders SET assigned_user_id=?
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1`,
        [assignedUserId > 0 ? assignedUserId : null, tenantId, storeId, id]
      );
      if (!result.affectedRows) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ ok: false, error: "NOT_FOUND" }); }
      await conn.commit();
      transactionStarted = false;
      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if (payload && ordersEvents && typeof ordersEvents.publish === "function") {
        ordersEvents.publish(tenantId, storeId, "order.updated", payload);
      }
      return res.json({ ok: true, data: payload });
    } catch (error) {
      if (transactionStarted) await conn.rollback();
      console.error(error);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    } finally { conn.release(); }
  });

  // ---------------------------
  // change status
  // ---------------------------
  // PUT /api/admin/orders/:id/status
  function notifyOrderBenefits(tenantId,...customerIds) {
    for (const customerId of new Set(customerIds.map(Number))) {
      if (customerId > 0) ordersEvents?.publish(tenantId,0,'reference.changed',{
        names:['client-benefits'],customer_id:customerId,
      });
    }
  }

  async function releaseRewardUse(conn,tenantId,id){
    const [result]=await conn.query('DELETE FROM mkt_bonus_order_uses WHERE tenant_id=? AND order_id=? AND earned_at IS NULL',[tenantId,id]);
    // A canceled order may be reopened after its reserved step was used elsewhere.
    if(result.affectedRows)await conn.query(`UPDATE order_orders
      SET benefits_meta_json=JSON_REMOVE(benefits_meta_json,'$.bonus_accrual_amount')
      WHERE tenant_id=? AND id=?`,[tenantId,id]);
  }
  async function releaseCanceledOrderResources(conn,tenantId,orderRow) {
    await releaseRewardUse(conn,tenantId,orderRow.id);
    await syncAutoAddOrderUsage(conn, { tenantId, orderId: orderRow.id, items: [], release: true });
    await releaseOrderBonusReserve(conn,{tenantId,orderId:orderRow.id,customerId:Number(orderRow.customer_id || 0) || null});
        let orderItems = [];
        try {
          const parsed = orderRow.items ? JSON.parse(orderRow.items) : [];
          if (Array.isArray(parsed)) orderItems = parsed;
        } catch {
          orderItems = [];
        }
        const rewardCustomerId = Number(orderRow?.customer_id || 0);
        const giftRewardIds = Array.from(
          new Set(
            orderItems
              .map((item) => Number(item?.gift_reward_id || 0))
              .filter((rewardId) => Number.isInteger(rewardId) && rewardId > 0)
          )
        );
        if (rewardCustomerId > 0 && giftRewardIds.length) {
          await conn.query(
            `UPDATE mkt_discount_rewards
                SET status='available', used_at=NULL, updated_at=NOW()
              WHERE tenant_id=?
                AND customer_id=?
                AND reward_type='gift'
                AND status='used'
                AND id IN (?)`,
            [tenantId, rewardCustomerId, giftRewardIds]
          );
        }
        const canceledBenefitsMeta = parseOrderBenefitsMetaJson(orderRow?.benefits_meta_json);
        const canceledRewardPromoId = canceledBenefitsMeta?.selected_promo_source === "reward_promo"
          ? (Number(canceledBenefitsMeta?.selected_promo_reward_id || 0) || null)
          : null;
        if (rewardCustomerId > 0 && canceledRewardPromoId) {
          await conn.query(
            `UPDATE mkt_discount_rewards
                SET status='available', used_at=NULL, updated_at=NOW()
              WHERE tenant_id=?
                AND customer_id=?
                AND reward_type='promo_code'
                AND status='used'
                AND id=?`,
            [tenantId, rewardCustomerId, canceledRewardPromoId]
          );
        }
        if(Number(orderRow.online_payment_required) && rewardCustomerId>0 && canceledBenefitsMeta.selected_discount_source==='reward_discount') {
          const rewardId=Number(canceledBenefitsMeta.selected_discount_id);
          if(Number.isInteger(rewardId) && rewardId>0)await conn.query("UPDATE mkt_discount_rewards SET status='available',used_at=NULL,updated_at=NOW() WHERE tenant_id=? AND customer_id=? AND reward_type='discount' AND status='used' AND id=?",[tenantId,rewardCustomerId,rewardId]);
        }
  }

  router.settleSubscriptionBonus=settleOrderBonus;
  router.cleanupAbandoned=async(client)=>{
    if(process.env.PAYMENT_ABANDONED_CLEANUP_ENABLED!=='1')return;
    const hours=Number(process.env.PAYMENT_ABANDONED_ORDER_HOURS || 72);
    if(!Number.isInteger(hours) || hours<1 || hours>720)throw Object.assign(new Error(),{code:'PAYMENT_CLEANUP_CONFIG_INVALID'});
    const [candidates]=await db.query(`SELECT o.tenant_id,o.store_id,o.id FROM order_orders o
      JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.id=o.status_id
      WHERE o.online_payment_required=1 AND o.is_paid=0 AND o.payment_abandoned_at IS NULL AND o.is_active=1
      AND o.payment_satisfied_at IS NULL AND o.stock_deducted_at IS NULL AND s.code IN ('new','preorder')
      AND o.created_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL ? HOUR)
      AND (o.payment_cleanup_after IS NULL OR o.payment_cleanup_after<=UTC_TIMESTAMP(6)) ORDER BY o.id LIMIT 10`,[hours]);
    for(const candidate of candidates) {
      const {tenant_id:tenantId,store_id:storeId,id}=candidate;let conn;
      try {
        const closed=await client.closeAbandoned({tenantId,storeId,idempotencyKey:`abandoned:${id}`},{orderId:String(id)});
        if(closed?.closed!==true)throw Object.assign(new Error(),{code:'PAYMENT_SERVICE_INVALID_RESPONSE'});
        conn=await db.getConnection();await conn.beginTransaction();
        const [rows]=await conn.query(`SELECT o.* FROM order_orders o JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.id=o.status_id
          WHERE o.tenant_id=? AND o.store_id=? AND o.id=? AND o.is_paid=0 AND o.online_payment_required=1
          AND o.stock_deducted_at IS NULL AND o.payment_satisfied_at IS NULL AND o.payment_abandoned_at IS NULL AND s.code IN ('new','preorder') FOR UPDATE`,[tenantId,storeId,id]);
        if(!rows.length){await conn.rollback();conn.release();conn=null;continue;}
        const order=rows[0],projection=order.payment_projection?(typeof order.payment_projection==='string'?JSON.parse(order.payment_projection):order.payment_projection):null;
        if(projection?.paidAmount || projection?.anomalies?.length)throw Object.assign(new Error(),{code:'PAYMENT_PROVIDER_RECOVERY_REQUIRED'});
        const [statuses]=await conn.query("SELECT id FROM order_statuses WHERE tenant_id=? AND store_id=? AND is_active=1 AND code IN ('canceled','cancelled') ORDER BY id LIMIT 1",[tenantId,storeId]);
        if(!statuses.length)throw Object.assign(new Error(),{code:'PAYMENT_CLEANUP_CANCEL_STATUS_REQUIRED'});
        const statusId=statuses[0].id;
        await conn.query('UPDATE order_orders SET status_id=?,payment_abandoned_at=UTC_TIMESTAMP(6) WHERE tenant_id=? AND store_id=? AND id=?',[statusId,tenantId,storeId,id]);
        await releaseCanceledOrderResources(conn,tenantId,order);
        if (order.subscription_id) {
          const scope=[tenantId,order.subscription_id];
          await conn.query("UPDATE order_orders SET status_id=? WHERE tenant_id=? AND subscription_id=?",[statusId,...scope]);
          await conn.query("UPDATE mkt_subscription_deliveries SET status='canceled' WHERE tenant_id=? AND subscription_id=?",scope);
          await conn.query("UPDATE mkt_customer_subscriptions SET status='canceled',canceled_at=UTC_TIMESTAMP() WHERE tenant_id=? AND id=?",scope);
          const [[sub]]=await conn.query('SELECT * FROM mkt_customer_subscriptions WHERE tenant_id=? AND id=?',scope);
          await require('../helpers/orderFulfillment').subscriptionEvent(conn,sub,'subscription_cancelled',{reason:'payment_abandoned'});
        }
        await syncDeliveredOrderDiscountUsage(conn,{tenantId,storeId,orderId:id,statusId,customerId:order.customer_id,discountsJson:order.discounts_json,orderPromoCode:order.promo_code,benefitsMetaRaw:order.benefits_meta_json});
        await syncDeliveredOrderRewardPromoUsage(conn,{tenantId,storeId,statusId,customerId:order.customer_id,benefitsMetaRaw:order.benefits_meta_json});
        await conn.query(`INSERT INTO order_payment_audit (tenant_id,store_id,order_id,actor_user_id,type,amount,created_at) VALUES (?,?,?,NULL,'gateway_abandoned',?,UTC_TIMESTAMP(6))`,[tenantId,storeId,id,order.total_price]);
        await conn.commit();conn.release();conn=null;
        notifyOrderBenefits(tenantId,order.customer_id);
        const payload=await fetchOrderPayload(tenantId,storeId,id);if(payload)ordersEvents?.publish(tenantId,storeId,'order.updated',payload);
        console.info(JSON.stringify({operation:'order.payment.abandoned',tenantId,storeId,orderId:id,result:'resources_released'}));
      }catch(error) {
        if(conn)await conn.rollback();
        await db.query('UPDATE order_orders SET payment_cleanup_after=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 HOUR) WHERE tenant_id=? AND store_id=? AND id=? AND payment_abandoned_at IS NULL',[tenantId,storeId,id]);
        console.warn(JSON.stringify({operation:'order.payment.abandoned',tenantId,storeId,orderId:id,result:'held',causeCode:/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code || '')?error.code:'PAYMENT_CLEANUP_FAILED'}));
      }finally{conn?.release();}
    }
  };

  // Shared business operations; callers own transaction boundaries.
  async function prepareOrderStatusChange(conn, {req,tenantId,storeId,id,statusId,orderRow,statusRows,statuses,tenantRows,visitedStatusIds=[],expectedStatusId=req.body.expected_status_id}) {
      if(Number(orderRow.online_payment_required) && ['canceled','cancelled'].includes(String(statusRows[0]?.code))) {
        const bridge=createOrderOnlinePayment({db,client:req.app.get('paymentServiceClient')});
        const financial=await bridge.snapshot(orderRow);
        if(financial.activePayment) {
        throw Object.assign(new Error("ORDER_HAS_ACTIVE_ONLINE_PAYMENT"), {status:409});
        }
      }
      if (!isOrderEligibleForFulfillment(orderRow) && !["canceled","cancelled","new","preorder"].includes(String(statusRows[0]?.code))) {
        throw Object.assign(new Error("ORDER_AWAITING_ONLINE_PAYMENT"), {status:409});
      }
      const currentStatusId = Number(orderRow?.status_id || 0);
      if(expectedStatusId !== undefined && Number(expectedStatusId)!==currentStatusId){
        throw Object.assign(new Error("ORDER_STATUS_CONFLICT"), {status:409});
      }
      let currentStatusCode = "";
      let currentStatusIsFinal = false;
      if (currentStatusId > 0) {
        const currentStatusRows = statuses.filter(status=>Number(status.id)===currentStatusId);
        currentStatusCode = String(currentStatusRows[0]?.code || "").trim().toLowerCase();
        currentStatusIsFinal = Number(currentStatusRows[0]?.is_final || 0) === 1;
      }
      const targetStatusCode = String(statusRows[0]?.code || "").trim().toLowerCase();
      const isCanceledTarget = targetStatusCode === "canceled" || targetStatusCode === "cancelled";
      const isSuccessfulFinalTarget = Number(statusRows[0]?.is_final || 0) === 1 && !isCanceledTarget;
      const isCurrentSuccessfulFinal = currentStatusIsFinal && currentStatusCode !== "canceled" && currentStatusCode !== "cancelled";
      if(orderRow.subscription_id && !isCanceledTarget && !['new','preorder'].includes(targetStatusCode)){
        const [[sub]]=await conn.query('SELECT status,payment_status FROM mkt_customer_subscriptions WHERE tenant_id=? AND id=? FOR UPDATE',[tenantId,orderRow.subscription_id]);
        if(!['active','completed'].includes(sub?.status) || (orderRow.subscription_day>1 && sub.payment_status!=='paid'))
          throw Object.assign(new Error('SUBSCRIPTION_UNPAID'),{status:409});
      }
      if (orderRow.subscription_id && (isCanceledTarget || (isSuccessfulFinalTarget && !Number(orderRow.is_paid))))
        throw Object.assign(new Error(isCanceledTarget?'SUBSCRIPTION_CANCEL_REQUIRED':'SUBSCRIPTION_UNPAID'),{status:409});
      if (isCurrentSuccessfulFinal && isCanceledTarget) {
        throw Object.assign(new Error("INVALID_STATUS_TRANSITION"), {status:409});
      }

      const deductMode = String(tenantRows[0]?.order_stock_deduct_mode || "on_create").trim();
      let deductStatusId = Number(tenantRows[0]?.order_stock_deduct_status_id || 0) || null;

      if (deductMode === "on_status" && !deductStatusId) {
        const fallbackRows=statuses.filter(status=>Number(status.is_active)===1 && (status.code==='delivered' || (Number(status.is_final)===1 && status.code!=='canceled'))).sort((a,b)=>(b.code==='delivered')-(a.code==='delivered') || Number(a.sort)-Number(b.sort) || Number(a.id)-Number(b.id));
        if (fallbackRows.length) {
          deductStatusId = Number(fallbackRows[0].id);
        }
      }

      let stockDeductedAt = orderRow.stock_deducted_at || null;
      let stockDocumentId = orderRow.stock_document_id != null ? Number(orderRow.stock_document_id) : null;
      let stockChangedProductIds = [];
      const shouldDeductNow =
        isOrderEligibleForFulfillment(orderRow) &&
        deductMode === "on_status" &&
        !stockDeductedAt &&
        deductStatusId != null &&
        (Number(statusId) === Number(deductStatusId) || (visitedStatusIds.includes(Number(deductStatusId)) && !isCanceledTarget));

      if (shouldDeductNow) {
        let orderItems = [];
        try {
          const parsed = orderRow.items ? JSON.parse(orderRow.items) : [];
          if (Array.isArray(parsed)) orderItems = parsed;
        } catch {
          orderItems = [];
        }

        try {
          const deductionResult = await applyStockDeductionForOrderItems({
            db: conn,
            tenantId,
            storeId,
            items: orderItems.filter(item=>item?.type!=='subscription'),
            orderId: Number(orderRow.id),
            publicId: orderRow.public_id || null,
            createdBy: req.user?.userId || null,
          });
          stockDeductedAt = deductionResult?.stockDeductedAt || helpers.formatUtcDateTime(Date.now());
          stockDocumentId = deductionResult?.stockDocumentId || null;
          stockChangedProductIds = Array.from(
            new Set(
              (Array.isArray(deductionResult?.deductions) ? deductionResult.deductions : [])
                .map((d) => Number(d?.productId))
                .filter((pid) => Number.isFinite(pid) && pid > 0)
            )
          );
        } catch (stockErr) {
          if (stockErr && stockErr.code === "OUT_OF_STOCK") {
        throw Object.assign(new Error("OUT_OF_STOCK"), {status:409});
          }
          throw stockErr;
        }
      }

      return {stockDeductedAt,stockDocumentId,stockChangedProductIds,isCanceledTarget,isSuccessfulFinalTarget};
  }

  async function applyOrderStatusEffects(conn, {tenantId,storeId,id,statusId,orderRow,isCanceledTarget,isSuccessfulFinalTarget,employee}) {

      if (orderRow.subscription_id) {
        const [[sub]]=await conn.query('SELECT * FROM mkt_customer_subscriptions WHERE tenant_id=? AND id=? FOR UPDATE',[tenantId,orderRow.subscription_id]);
        const [[delivery]]=await conn.query('SELECT id,status FROM mkt_subscription_deliveries WHERE subscription_id=? AND order_id=? FOR UPDATE',[sub.id,id]);
        const next=isSuccessfulFinalTarget?'completed':'order_created';
        if (delivery.status!==next) {
          await conn.query("UPDATE mkt_subscription_deliveries SET status=?,completed_at=IF(?='completed',UTC_TIMESTAMP(),NULL) WHERE id=?",[next,next,delivery.id]);
          const [[progress]]=await conn.query("SELECT COUNT(*) done FROM mkt_subscription_deliveries WHERE subscription_id=? AND status='completed'",[sub.id]);
          const complete=Number(progress.done)===Number(sub.delivery_total);
          await conn.query("UPDATE mkt_customer_subscriptions SET delivery_completed=?,status=? WHERE id=?",[progress.done,complete?'completed':sub.status==='completed'?'active':sub.status,sub.id]);
          await require('../helpers/orderFulfillment').subscriptionEvent(conn,sub,complete?'subscription_completed':isSuccessfulFinalTarget?'delivery_completed':'delivery_reopened',{order_id:id},employee,delivery.id);
        }else if(Number(orderRow.status_id)!==Number(statusId)){
          await require('../helpers/orderFulfillment').subscriptionEvent(conn,sub,'delivery_status_changed',{order_id:id,status_id:statusId},employee,delivery.id);
        }
        return;
      }
      if (!isCanceledTarget) {
        const autoAddItems = typeof orderRow.items === 'string' ? JSON.parse(orderRow.items) : orderRow.items || [];
        await syncAutoAddOrderUsage(conn, { tenantId, orderId: id, items: autoAddItems });
      }
      if (isCanceledTarget) {
        await releaseCanceledOrderResources(conn,tenantId,orderRow);
      } else if (isSuccessfulFinalTarget) {
        await settleOrderBonus(conn, {
          tenantId,
          orderId: id,
          customerId: Number(orderRow?.customer_id || 0) || null,
          discountsJson: orderRow?.discounts_json || null,
          benefitsMetaRaw: orderRow?.benefits_meta_json || null,
        });
      } else {
        await reserveOrderBonusRedeem(conn, {
          tenantId,
          orderId: id,
          customerId: Number(orderRow?.customer_id || 0) || null,
          discountsJson: orderRow?.discounts_json || null,
          benefitsMetaRaw: orderRow?.benefits_meta_json || null,
        });
      }

      await accrueOrderBenefitsIfAvailable({
        conn,
        tenantId,
        storeId,
        orderId: id,
      });

      await syncDeliveredOrderDiscountUsage(conn, {
        tenantId,
        storeId,
        orderId: id,
        statusId,
        customerId: Number(orderRow?.customer_id || 0) || null,
        discountsJson: orderRow?.discounts_json || null,
        orderPromoCode: orderRow?.promo_code || null,
        benefitsMetaRaw: orderRow?.benefits_meta_json || null,
      });
      await syncDeliveredOrderRewardPromoUsage(conn, {
        tenantId,
        storeId,
        statusId,
        customerId: Number(orderRow?.customer_id || 0) || null,
        benefitsMetaRaw: orderRow?.benefits_meta_json || null,
      });

  }

  async function publishOrderStatusChange(tenantId,storeId,id,payload,stockChangedProductIds) {
      if (payload) {
        if (ordersEvents && typeof ordersEvents.publish === "function") {
          ordersEvents.publish(tenantId, storeId, "order.updated", payload);
          notifyOrderBenefits(tenantId,payload.customer_id);
        }
        const payloadStatusCode = String(payload?.status_code || "").trim().toLowerCase();
        const payloadStatusTitle = String(payload?.status_title || "").trim().toLowerCase();
        const shouldTryPrintEnqueue = payloadStatusCode === "new" || payloadStatusTitle.startsWith("нов");
        try {
          if (shouldTryPrintEnqueue) {
            const pushed = await sendOrderToPrintBot({
              db,
              order: payload,
              tenantId,
              storeId,
              silentSkipReasons: ["ORDER_STATUS_NOT_NEW"],
            });
            if (!pushed) {
              console.warn("Print enqueue returned false (admin/orders status update)", {
                orderId: Number(payload?.id || id),
                tenantId: Number(tenantId),
                storeId: Number(storeId),
              });
            }
          }
        } catch (err) {
          console.error("Print enqueue failed (admin/orders status update):", {
            orderId: Number(payload?.id || id),
            tenantId: Number(tenantId),
            storeId: Number(storeId),
            error: String(err?.message || err || "unknown_error"),
          });
        }
        if (typeof chatTempRuntime.sendOrderStatusPush === "function") {
          chatTempRuntime.sendOrderStatusPush(tenantId, storeId, payload).catch((err) => {
            console.error("Order status push failed:", err && err.message ? err.message : err);
          });
        }
      }
      if (stockChangedProductIds.length) {
        await publishStockChanged(tenantId, storeId, {
          source: "order.status_update",
          order_id: Number(id),
          product_ids: stockChangedProductIds,
        });
      }
  }

  async function handleOrderStatusChange(req, res) {
    let conn = null;
    let transactionStarted = false;
    let connectionReleased = false;
    const safeRelease = () => {
      if (conn && !connectionReleased) {
        conn.release();
        connectionReleased = true;
      }
    };
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      const statusId = Number(req.body.status_id);
      const hasBenefitsMetaColumn = await ensureOrderBenefitsMetaColumn();

      if (!Number.isFinite(id) || id <= 0) {
        safeRelease();
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }
      if (!Number.isFinite(statusId) || statusId <= 0) {
        safeRelease();
        return res.status(400).json({ ok: false, error: "BAD_STATUS_ID" });
      }

      const benefitsProvider = getOrderBenefitsAccrualProvider();
      if (typeof benefitsProvider?.prepare === "function") await benefitsProvider.prepare();
      conn = await db.getConnection();
      await conn.beginTransaction();
      transactionStarted = true;
      const claim = await claimOrderMutationIdempotency(conn, req, {
        tenantId, storeId, orderId: id, operation: "order.status", body: req.body,
      });
      if (claim.conflict || claim.inProgress || claim.replay) {
        await conn.rollback();
        transactionStarted = false;
        safeRelease();
        if (claim.conflict) {
          return res.status(409).json({ ok: false, error: claim.code });
        }
        if (claim.inProgress) {
          return res.status(425).json({ ok: false, error: claim.code });
        }
        const replayPayload = await fetchOrderPayload(tenantId, storeId, id);
        return res.status(claim.responseStatus).json({
          ...(claim.responseBody || { ok: true }),
          ...(replayPayload ? { data: replayPayload } : {}),
          idempotency_replay: true,
        });
      }

      const [statusRows] = await conn.query(
        `SELECT id, code, is_final
         FROM order_statuses
         WHERE tenant_id=? AND store_id=? AND id=?
         LIMIT 1`,
        [tenantId, storeId, statusId]
      );
      if (!statusRows.length) {
        await conn.rollback();
        transactionStarted = false;
        safeRelease();
        return res.status(400).json({ ok: false, error: "BAD_STATUS_ID" });
      }

      const [orderRows] = await conn.query(
        `SELECT id, tenant_id, store_id, subscription_id,subscription_day,is_paid,total_price, payment_projection, public_id, customer_id, promo_code, items, discounts_json, ${hasBenefitsMetaColumn ? "benefits_meta_json," : "NULL AS benefits_meta_json,"} status_id, stock_deducted_at, stock_document_id, online_payment_required, online_payment_status
         FROM order_orders
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1
         LIMIT 1
         FOR UPDATE`,
        [tenantId, storeId, id]
      );
      if (!orderRows.length) {
        await conn.rollback();
        transactionStarted = false;
        safeRelease();
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }

      const orderRow = orderRows[0];
      const [statuses]=await conn.query('SELECT id,code,is_final,is_active,sort FROM order_statuses WHERE tenant_id=? AND store_id=?',[tenantId,storeId]);
      const [tenantRows]=await conn.query('SELECT t.order_stock_deduct_mode,local_stage.id order_stock_deduct_status_id FROM ten_tenants t LEFT JOIN order_statuses base ON base.id=t.order_stock_deduct_status_id AND base.tenant_id=t.id LEFT JOIN order_statuses local_stage ON local_stage.tenant_id=t.id AND local_stage.store_id=? AND local_stage.code=base.code WHERE t.id=?',[storeId,tenantId]);
      const prepared=await prepareOrderStatusChange(conn,{req,tenantId,storeId,id,statusId,orderRow,statusRows,statuses,tenantRows});
      const {stockDeductedAt,stockDocumentId,stockChangedProductIds}=prepared;

      await conn.query(
        `UPDATE order_orders
         SET status_id=?,
             stock_deducted_at=COALESCE(?, stock_deducted_at),
             stock_document_id=COALESCE(?, stock_document_id)
         WHERE tenant_id=? AND store_id=? AND id=?`,
        [statusId, stockDeductedAt, stockDocumentId, tenantId, storeId, id]
      );

      await applyOrderStatusEffects(conn,{tenantId,storeId,id,statusId,orderRow,...prepared,employee:req.user.userId});

      await completeOrderMutationIdempotency(conn, claim, 200, { ok: true, order_id: id });
      await conn.commit();
      transactionStarted = false;
      safeRelease();
      void pruneCompletedOrderMutationIdempotency(tenantId, storeId).catch((err) => {
        console.warn("Order mutation idempotency cleanup failed:", String(err?.message || err));
      });

      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if(payload && req.headers['idempotency-key'])payload.status_mutation_id=String(req.headers['idempotency-key']);
      await publishOrderStatusChange(tenantId,storeId,id,payload,stockChangedProductIds);

      res.json(payload ? { ok: true, data: payload } : { ok: true });
    } catch (e) {
      if (transactionStarted) {
        try {
          await conn.rollback();
        } catch {}
      }
      safeRelease();
      if(e?.status)return res.status(e.status).json({ok:false,error:e.message});
      console.error(e);
      if (e?.code === "IDEMPOTENCY_KEY_INVALID") {
        return res.status(400).json({ ok: false, error: e.code });
      }
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  }
  router.put("/:id/status", handleOrderStatusChange);

  // One final status per order, shared reads and one status UPDATE per batch.
  router.put('/status-batch', async (req,res)=>{
    const changes=req.body?.changes;
    if(!Array.isArray(changes) || !changes.length || changes.length>100 || changes.some(change=>!change || typeof change!=='object') || new Set(changes.map(change=>change.order_id)).size!==changes.length
      || changes.some(change=>!Number.isSafeInteger(change.order_id)||change.order_id<=0||!Number.isSafeInteger(change.expected_status_id)||!Array.isArray(change.steps)||change.steps.length!==1
        || (change.visited_status_ids!==undefined && (!Array.isArray(change.visited_status_ids)||change.visited_status_ids.length>100||change.visited_status_ids.some(id=>!Number.isSafeInteger(id)||id<=0)))
        || change.steps.some(step=>!step || !Number.isSafeInteger(step.status_id)||step.status_id<=0||!/^[a-zA-Z0-9_-]{8,80}$/.test(String(step.mutation_id || ''))))) return res.status(400).json({ok:false,error:'BAD_STATUS_BATCH'});
    const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req),results=[],prepared=[],claims=[];
    let conn,committed=false;
    try{
      const hasBenefitsMetaColumn=await ensureOrderBenefitsMetaColumn();
      const provider=getOrderBenefitsAccrualProvider();
      if(typeof provider?.prepare==='function')await provider.prepare();
      conn=await db.getConnection();await conn.beginTransaction();
      const ids=changes.map(change=>change.order_id).sort((a,b)=>a-b);
      const [orders]=await conn.query(`SELECT id,tenant_id,store_id,subscription_id,subscription_day,is_paid,assigned_user_id,created_by_user_id,total_price,payment_projection,public_id,customer_id,promo_code,items,discounts_json,${hasBenefitsMetaColumn?'benefits_meta_json':'NULL AS benefits_meta_json'},status_id,stock_deducted_at,stock_document_id,online_payment_required,online_payment_status FROM order_orders WHERE tenant_id=? AND store_id=? AND is_active=1 AND id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[tenantId,storeId,...ids]);
      const orderById=new Map(orders.map(order=>[Number(order.id),order]));
      const [statuses]=await conn.query('SELECT id,code,title,color,is_final,is_active,sort FROM order_statuses WHERE tenant_id=? AND store_id=?',[tenantId,storeId]);
      const [tenantRows]=await conn.query('SELECT t.order_stock_deduct_mode,local_stage.id order_stock_deduct_status_id FROM ten_tenants t LEFT JOIN order_statuses base ON base.id=t.order_stock_deduct_status_id AND base.tenant_id=t.id LEFT JOIN order_statuses local_stage ON local_stage.tenant_id=t.id AND local_stage.store_id=? AND local_stage.code=base.code WHERE t.id=?',[storeId,tenantId]);
      for(const change of changes){
        const id=change.order_id,step=change.steps[0],orderRow=orderById.get(id),statusRows=statuses.filter(status=>Number(status.id)===step.status_id);
        if(!orderRow){results.push({order_id:id,ok:false,error:'NOT_FOUND'});continue;}
        const access=await can(req.user,'orders.status',orderRow);
        if(!access.allowed){results.push({order_id:id,ok:false,error:'RESOURCE_FORBIDDEN'});continue;}
        if(!statusRows.length){results.push({order_id:id,ok:false,error:'BAD_STATUS_ID'});continue;}
        await conn.query('SAVEPOINT order_status_item');
        try{
          const mutationReq={user:req.user,headers:{'idempotency-key':step.mutation_id}};
          const body={status_id:step.status_id,expected_status_id:change.expected_status_id,visited_status_ids:change.visited_status_ids || []};
          const claim=await claimOrderMutationIdempotency(conn,mutationReq,{tenantId,storeId,orderId:id,operation:'order.status.batch',body});
          if(claim.conflict || claim.inProgress)throw Object.assign(new Error(claim.code),{status:409});
          if(claim.replay){results.push({order_id:id,ok:true,replay:true});await conn.query('RELEASE SAVEPOINT order_status_item');continue;}
          const item=await prepareOrderStatusChange(conn,{req,tenantId,storeId,id,statusId:step.status_id,orderRow,statusRows,statuses,tenantRows,visitedStatusIds:body.visited_status_ids,expectedStatusId:change.expected_status_id});
          prepared.push({id,statusId:step.status_id,mutationId:step.mutation_id,orderRow,...item});claims.push(claim);
          await conn.query('RELEASE SAVEPOINT order_status_item');
        }catch(error){
          await conn.query('ROLLBACK TO SAVEPOINT order_status_item');await conn.query('RELEASE SAVEPOINT order_status_item');
          if(!error.status)throw error;
          results.push({order_id:id,ok:false,error:error.message});
        }
      }
      if(prepared.length){
        const cases=prepared.map(()=>`WHEN ? THEN ?`).join(' ');
        const values=field=>prepared.flatMap(item=>[item.id,item[field]]);
        await conn.query(`UPDATE order_orders SET status_id=CASE id ${cases} ELSE status_id END,stock_deducted_at=COALESCE(CASE id ${cases} END,stock_deducted_at),stock_document_id=COALESCE(CASE id ${cases} END,stock_document_id) WHERE tenant_id=? AND store_id=? AND id IN (${prepared.map(()=>'?').join(',')})`,[...values('statusId'),...values('stockDeductedAt'),...values('stockDocumentId'),tenantId,storeId,...prepared.map(item=>item.id)]);
        for(let index=0;index<prepared.length;index++){
          const item=prepared[index];
          await applyOrderStatusEffects(conn,{tenantId,storeId,...item,employee:req.user.userId});
          await completeOrderMutationIdempotency(conn,claims[index],200,{ok:true,order_id:item.id});
          results.push({order_id:item.id,ok:true});
        }
      }
      await conn.commit();committed=true;conn.release();conn=null;
      const storeTimezone=await getStoreTimezone(tenantId,storeId);
      const successful=results.filter(item=>item.ok);
      const payloads=successful.length ? await fetchOrderPayload(tenantId,storeId,successful.map(item=>item.order_id),{storeTimezone}) : [];
      const payloadById=new Map(payloads.map(payload=>[Number(payload.id),payload]));
      for(const result of successful){
        result.data=payloadById.get(result.order_id);
        const item=prepared.find(item=>item.id===result.order_id);
        if(result.data && item){
          result.data.status_mutation_id=item.mutationId;
          await publishOrderStatusChange(tenantId,storeId,item.id,result.data,item.stockChangedProductIds);
        }
      }
      void pruneCompletedOrderMutationIdempotency(tenantId,storeId).catch(error=>console.warn('Status batch idempotency cleanup:',error));
      res.json({ok:true,data:{results}});
    }catch(error){
      if(conn){try{await conn.rollback();}finally{conn.release();}}
      console.error('Status batch:',error);
      res.status(500).json({ok:false,error:committed?'STATUS_BATCH_RESPONSE_FAILED':'STATUS_BATCH_FAILED'});
    }
  });

  // ---------------------------
  // reorder orders in status
  // ---------------------------
  // PUT /api/admin/orders/reorder
  router.put("/reorder", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const accessRule = String(req.permission?.accessRule || "all");
      if (accessRule === "assigned" || accessRule === "own") {
        return res.status(403).json({ ok: false, error: "RESOURCE_SCOPE_UNSUPPORTED" });
      }
      const statusId = Number(req.body.status_id);
      const orderedIdsRaw = Array.isArray(req.body.orderedIds) ? req.body.orderedIds : [];

      if (!Number.isFinite(statusId) || statusId <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_STATUS_ID" });
      }

      const orderedIds = orderedIdsRaw
        .map((x) => Number(x))
        .filter((x) => Number.isFinite(x) && x > 0);

      if (orderedIds.length > 1000) {
        return res.status(400).json({ ok: false, error: "TOO_MANY_IDS" });
      }

      if (!orderedIds.length) {
        return res.json({ ok: true });
      }

      const seen = new Set();
      const uniqIds = [];
      for (const id of orderedIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        uniqIds.push(id);
      }

      const n = uniqIds.length;
      const caseSql = uniqIds.map(() => "WHEN ? THEN ?").join(" ");
      const inSql = uniqIds.map(() => "?").join(",");
      const params = [];

      uniqIds.forEach((id, idx) => {
        params.push(id, (n - idx) * 10);
      });

      await db.query(
        `
        UPDATE order_orders
        SET status_sort = CASE id ${caseSql} ELSE status_sort END
        WHERE tenant_id=? AND store_id=? AND status_id=? AND is_active=1 AND id IN (${inSql})
        `,
        [...params, tenantId, storeId, statusId, ...uniqIds]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // deactivate order
  // ---------------------------
  // PUT /api/admin/orders/:id
  router.put("/:id", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }
      if (typeof req.validateCheckout === 'function' && !await req.validateCheckout(res)) return;
      const hasBenefitsMetaColumn = await ensureOrderBenefitsMetaColumn();

      const [existingRows] = await db.query(
        `SELECT id, subscription_id,public_id, customer_id, guest_session_hash, promo_code, address_comment, cutlery_qty, discounts_json, status_id, is_paid, online_payment_required, online_payment_status,
                ${hasBenefitsMetaColumn ? "benefits_meta_json," : ""}
                items, address, delivery_address_id, delivery_type_id, time_option_id, delivery_cost, total_price,
                stock_deducted_at
         FROM order_orders
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1
         LIMIT 1`,
        [tenantId, storeId, id]
      );
      if (!existingRows.length) {
        return res.status(404).json({ ok: false, error: "NOT_FOUND" });
      }
      const existing = existingRows[0] || {};
      if(existing.subscription_id)return res.status(409).json({ok:false,error:'SUBSCRIPTION_EDIT_REQUIRED'});
      if(Number(existing.is_paid))return res.status(409).json({ok:false,error:'ORDER_ALREADY_PAID'});
      const [financialLocks]=await db.query("SELECT id FROM payment_payments WHERE tenant_id=? AND store_id=? AND order_id=? AND (status IN ('created','pending','waiting_for_confirmation') OR captured_amount>0 OR reconciliation_state='manual_review') LIMIT 1",[tenantId,storeId,id]);
      if(financialLocks.length)return res.status(409).json({ok:false,error:'ORDER_PAYMENT_EDIT_LOCKED'});
      let previousItems = [];
      try {
        const parsedExistingItems = existing?.items ? JSON.parse(existing.items) : [];
        if (Array.isArray(parsedExistingItems)) previousItems = parsedExistingItems;
      } catch {}

      const methodCode = String(req.body?.method_code || "").trim();
      const paymentCode = String(req.body?.payment_code || "").trim();
      const timeOptionCode = String(req.body?.time_option_code || "").trim();
      if (!methodCode) return res.status(400).json({ ok: false, error: "BAD_METHOD_CODE" });
      if (!paymentCode) return res.status(400).json({ ok: false, error: "BAD_PAYMENT_CODE" });
      if (!timeOptionCode) return res.status(400).json({ ok: false, error: "BAD_TIME_OPTION_CODE" });
      await ensureOrderDeliveryTypeColumns();

      const [[deliveryTypeRows], [paymentRows], [timeOptionRows]] = await Promise.all([
        db.query(
          `SELECT id, require_client_data FROM order_delivery_types
           WHERE tenant_id=? AND code=? AND is_active=1
           LIMIT 1`,
          [tenantId, methodCode]
        ),
        db.query(
          `SELECT id FROM order_payments
           WHERE tenant_id=? AND code=? AND is_active=1
           LIMIT 1`,
          [tenantId, paymentCode]
        ),
        db.query(
          `SELECT id FROM order_time_options
           WHERE tenant_id=? AND code=? AND is_active=1
           LIMIT 1`,
          [tenantId, timeOptionCode]
        ),
      ]);
      const deliveryTypeRow = Array.isArray(deliveryTypeRows) ? deliveryTypeRows[0] : null;
      const paymentRow = Array.isArray(paymentRows) ? paymentRows[0] : null;
      const timeOptionRow = Array.isArray(timeOptionRows) ? timeOptionRows[0] : null;

      const deliveryTypeId = Number(deliveryTypeRow?.id || 0);
      const requireClientData = Number(deliveryTypeRow?.require_client_data ?? 1) !== 0;
      const paymentId = Number(paymentRow?.id || 0);
      const timeOptionId = Number(timeOptionRow?.id || 0);
      if (!(deliveryTypeId > 0)) return res.status(400).json({ ok: false, error: "BAD_METHOD_CODE" });
      if (!(paymentId > 0)) return res.status(400).json({ ok: false, error: "BAD_PAYMENT_CODE" });
      if (!(timeOptionId > 0)) return res.status(400).json({ ok: false, error: "BAD_TIME_OPTION_CODE" });

      const customerNameRaw = helpers.strOrNull(req.body?.customer_name);
      const customerName = customerNameRaw || (requireClientData ? "Клиент" : null);
      const phoneDigits = String(req.body?.customer_phone || "").replace(/\D/g, "");
      const hasPhone = phoneDigits.length > 0;
      if (requireClientData && phoneDigits.length !== 11) {
        return res.status(400).json({ ok: false, error: "BAD_CUSTOMER_PHONE" });
      }
      if (!requireClientData && hasPhone && phoneDigits.length !== 11) {
        return res.status(400).json({ ok: false, error: "BAD_CUSTOMER_PHONE" });
      }
      const customerPhone = hasPhone && phoneDigits.length === 11 ? `+${phoneDigits}` : null;
      const customerIdRaw = Number(req.body?.customer_id || 0);
      const existingCustomerId = Number(existing?.customer_id || 0);
      const guestOrigin=Boolean(existing.guest_session_hash);
      const customerId = !guestOrigin && customerIdRaw > 0 ? customerIdRaw : existingCustomerId || null;

      const isDeliveryMethod = String(methodCode).trim().toLowerCase() === "delivery";
      const deliveryAddress = helpers.strOrNull(req.body?.delivery_address);
      if (isDeliveryMethod && !deliveryAddress) {
        return res.status(400).json({ ok: false, error: "BAD_DELIVERY_ADDRESS" });
      }
      const deliveryAddressIdRaw = Number(req.body?.delivery_address_id || 0);
      const deliveryAddressId = isDeliveryMethod && deliveryAddressIdRaw > 0 ? deliveryAddressIdRaw : null;
      const pickupStoreIdRaw = Number(req.body?.pickup_store_id || 0);
      const pickupStoreId = !isDeliveryMethod && pickupStoreIdRaw > 0 ? pickupStoreIdRaw : null;

      const comment = helpers.strOrNull(req.body?.comment);
      const addressComment = Object.prototype.hasOwnProperty.call(req.body || {}, "address_comment")
        ? helpers.strOrNull(req.body?.address_comment)
        : helpers.strOrNull(existing?.address_comment);
      const promoCode = Object.prototype.hasOwnProperty.call(req.body || {}, "promo_code")
        ? helpers.strOrNull(req.body?.promo_code)
        : helpers.strOrNull(existing?.promo_code);
      let benefitsMetaJson = hasBenefitsMetaColumn
        ? buildOrderBenefitsMetaJson(req.body, existing?.benefits_meta_json)
        : null;
      if(guestOrigin && hasBenefitsMetaColumn){
        const guestBonus=parseOrderBenefitsMetaJson(existing.benefits_meta_json);
        const guestAccrual=parseOrderJsonObject(existing.benefits_meta_json).bonus_accrual_amount;
        benefitsMetaJson=JSON.stringify({...parseOrderBenefitsMetaJson(benefitsMetaJson),
          bonus_account_id:guestBonus?.bonus_account_id ?? null,bonus_level_id:guestBonus?.bonus_level_id ?? null,
          bonus_accrual_amount:guestAccrual===0?0:guestBonus?.bonus_accrual_amount ?? null,
          bonus_redeem_enabled:false,bonus_redeem_amount:0,bonus_accrual_blocked_by_redeem:false});
      }
      const hasExplicitBonusRedeemDisabled = guestOrigin || (
        Object.prototype.hasOwnProperty.call(req.body || {}, "bonus_redeem_enabled")
        && !(req.body.bonus_redeem_enabled === true || req.body.bonus_redeem_enabled === "true" || Number(req.body.bonus_redeem_enabled || 0) === 1)
      ) || (
        Object.prototype.hasOwnProperty.call(req.body || {}, "bonus_redeem_amount")
        && !(Number(req.body.bonus_redeem_amount || 0) > 0)
      );
      const cutleryQty = Object.prototype.hasOwnProperty.call(req.body || {}, "cutlery_qty")
        ? Math.max(0, Number(req.body?.cutlery_qty || 0))
        : Math.max(0, Number(existing?.cutlery_qty || 0));
      const changeFromRaw = Number(req.body?.change_from);
      const changeFrom = Number.isFinite(changeFromRaw) && changeFromRaw > 0 ? changeFromRaw : null;
      const scheduledAt = helpers.strOrNull(req.body?.scheduled_at) || null;

      const [tenantRows] = await db.query(
        `SELECT price_rounding_mode, price_rounding_precision
         FROM ten_tenants
         WHERE id=?
         LIMIT 1`,
        [tenantId]
      );
      const roundingModeRaw = String(tenantRows?.[0]?.price_rounding_mode || "none").trim();
      const roundingPrecisionRaw = Number(tenantRows?.[0]?.price_rounding_precision);
      const allowedRounding = new Set(["none", "down", "up", "nearest"]);
      const roundingMode = allowedRounding.has(roundingModeRaw) ? roundingModeRaw : "none";
      const roundingPrecision = roundingPrecisionRaw === 0 ? 0 : 2;
      const roundMoney = (value) => {
        const n = Number(value || 0);
        if (!Number.isFinite(n)) return 0;
        if (roundingMode === "none") return n;
        const factor = roundingPrecision > 0 ? Math.pow(10, roundingPrecision) : 1;
        if (roundingMode === "up") return Math.ceil((n + Number.EPSILON) * factor) / factor;
        if (roundingMode === "down") return Math.floor((n + Number.EPSILON) * factor) / factor;
        return Math.round((n + Number.EPSILON) * factor) / factor;
      };
      const itemsRaw = Array.isArray(req.body?.items) ? req.body.items : [];
      if (!itemsRaw.length) {
        return res.status(400).json({ ok: false, error: "EMPTY_ITEMS" });
      }

      const items = [];
      for (const rawItem of itemsRaw) {
        const qty = Math.max(1, Number(rawItem?.qty || rawItem?.quantity || 1));
        const lineTotal = roundMoney(Number(rawItem?.line_total ?? rawItem?.sum ?? rawItem?.total ?? 0));
        const originalLineTotal = roundMoney(Number(rawItem?.original_line_total ?? rawItem?.old_line_total ?? lineTotal));
        const benefitsExcludedLineTotal = roundMoney(Math.min(
          lineTotal,
          Math.max(0, Number(rawItem?.benefits_excluded_line_total ?? rawItem?.discount_excluded_line_total ?? 0) || 0)
        ));
        const bonusRedeemLineAmount = guestOrigin ? 0 : roundMoney(Math.min(
          Math.max(0, originalLineTotal - lineTotal),
          Math.max(0, Number(rawItem?.bonus_redeem_line_amount ?? rawItem?.bonusRedeemLineAmount ?? 0) || 0)
        ));

        if (String(rawItem?.type || "").toLowerCase() === "combo" || Number(rawItem?.combo_id || 0) > 0) {
          const comboId = Number(rawItem?.combo_id || 0);
          const comboCategoryIds = [
            Number(rawItem?.combo_category_id || 0),
            ...(Array.isArray(rawItem?.category_ids) ? rawItem.category_ids.map((categoryId) => Number(categoryId || 0)) : []),
            ...(Array.isArray(rawItem?.checkout_category_ids) ? rawItem.checkout_category_ids.map((categoryId) => Number(categoryId || 0)) : []),
            ...(Array.isArray(rawItem?.sections) ? rawItem.sections.map((section) => Number(section?.category_id || 0)) : []),
          ].filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index);
          items.push({
            type: "combo",
            combo_id: comboId > 0 ? comboId : null,
            checkout_block_id: Number(rawItem?.checkout_block_id || 0) || null,
            checkout_require_all: rawItem?.checkout_require_all == null ? null : Boolean(rawItem.checkout_require_all),
            checkout_category_ids: Array.isArray(rawItem?.checkout_category_ids)
              ? rawItem.checkout_category_ids.map((categoryId) => Number(categoryId || 0)).filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index)
              : [],
            combo_category_id: Number(rawItem?.combo_category_id || comboCategoryIds[0] || 0) || null,
            category_ids: comboCategoryIds,
            name: String(rawItem?.name || rawItem?.combo_title || "Комбо").trim() || "Комбо",
            qty,
            line_total: lineTotal,
            old_line_total: originalLineTotal,
            bonus_redeem_line_amount: bonusRedeemLineAmount,
            benefits_excluded_line_total: benefitsExcludedLineTotal,
            sections: Array.isArray(rawItem?.sections) ? rawItem.sections : [],
            selections: Array.isArray(rawItem?.selections) ? rawItem.selections : [],
          });
          continue;
        }

        const productId = Number(rawItem?.product_id || 0);
        if (!(productId > 0)) continue;

        const optionItems = Array.isArray(rawItem?.option_items)
          ? rawItem.option_items
            .map((opt) => {
              const optionId = Number(opt?.id || 0);
              const optionQty = Math.max(0, Number(opt?.qty || 0));
              if (!(optionId > 0) || !(optionQty > 0)) return null;
              const groupId = Number(opt?.group_id || 0);
              const variantGroupId = Number(opt?.variant_group_id || 0);
              const variantValueIndex = Number(opt?.variant_value_index);
              return {
                id: optionId,
                group_id: groupId > 0 ? groupId : null,
                qty: optionQty,
                variant_group_id: variantGroupId > 0 ? variantGroupId : null,
                variant_value_index: Number.isFinite(variantValueIndex) ? variantValueIndex : null,
                ingredients: Array.isArray(opt.ingredients) ? opt.ingredients : [],
                variant_label: String(opt.variant_label || ''),
              };
            })
            .filter(Boolean)
          : [];
        const optionItemIdsFromBody = Array.isArray(rawItem?.option_item_ids)
          ? rawItem.option_item_ids.map((x) => Number(x)).filter((x) => x > 0)
          : [];
        const optionItemIds = optionItemIdsFromBody.length
          ? optionItemIdsFromBody
          : optionItems.map((opt) => Number(opt.id)).filter((x) => x > 0);

        items.push({
          product_id: productId,
          checkout_block_id: Number(rawItem?.checkout_block_id || 0) || null,
          checkout_require_all: rawItem?.checkout_require_all == null ? null : Boolean(rawItem.checkout_require_all),
          checkout_category_ids: Array.isArray(rawItem?.checkout_category_ids)
            ? rawItem.checkout_category_ids.map((categoryId) => Number(categoryId || 0)).filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index)
            : [],
          category_id: Number(rawItem?.category_id || rawItem?._category_id || rawItem?.product_category_id || 0) || null,
          category_ids: Array.isArray(rawItem?.category_ids)
            ? rawItem.category_ids.map((categoryId) => Number(categoryId || 0)).filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index)
            : [],
          qty,
          option_item_ids: optionItemIds,
          option_items: optionItems,
          ingredients: Array.isArray(rawItem?.ingredients) ? rawItem.ingredients : [],
          variant_group_id: Number(rawItem?.variant_group_id || 0) || null,
          variant_value_index: Number.isFinite(Number(rawItem?.variant_value_index)) ? Number(rawItem.variant_value_index) : null,
          variant_label: helpers.strOrNull(rawItem?.variant_label),
          is_gift_reward: Number(rawItem?.is_gift_reward || 0) === 1 ? 1 : 0,
          auto_add: Number(rawItem?.auto_add || 0) === 1 ? 1 : 0,
          auto_add_group_id: Number(rawItem?.auto_add_group_id || 0) || null,
          auto_add_rule_version: Number(rawItem?.auto_add_rule_version || 0),
          auto_add_free_qty: Number(rawItem?.auto_add_free_qty || 0),
          gift_reward_id: Number(rawItem?.gift_reward_id || 0) > 0 ? Number(rawItem.gift_reward_id) : null,
          line_total: lineTotal,
          old_line_total: originalLineTotal,
          bonus_redeem_line_amount: bonusRedeemLineAmount,
          benefits_excluded_line_total: benefitsExcludedLineTotal,
        });
      }

      const toText = (value) => String(value == null ? "" : value).trim();
      const productIds = [...new Set(
        items
          .map((item) => Number(item?.product_id || 0))
          .filter((id) => id > 0)
      )];
      const comboIds = [...new Set(
        items
          .map((item) => Number(item?.combo_id || 0))
          .filter((id) => id > 0)
      )];
      const optionIds = [...new Set(
        items
          .flatMap((item) => Array.isArray(item?.option_item_ids) ? item.option_item_ids : [])
          .map((id) => Number(id))
          .filter((id) => id > 0)
      )];
      const ingredientPairs = [];
      items.forEach((item) => {
        const productId = Number(item?.product_id || 0);
        if (!(productId > 0)) return;
        const ingredients = Array.isArray(item?.ingredients) ? item.ingredients : [];
        ingredients.forEach((ing) => {
          const ingredientId = Number(ing?.ingredient_id || ing?.product_id || 0);
          if (ingredientId > 0) ingredientPairs.push({ productId, ingredientId });
        });
      });
      const ingredientProductIds = [...new Set(ingredientPairs.map((pair) => pair.productId))];
      const ingredientIds = [...new Set(ingredientPairs.map((pair) => pair.ingredientId))];
      const variantGroupIds = [...new Set(
        items
          .map((item) => Number(item?.variant_group_id || 0))
          .filter((id) => id > 0)
      )];

      const productMetaById = new Map();
      const productCategoryIdsById = new Map();
      if (productIds.length) {
        const [productRows] = await db.query(
          `SELECT id, name, price, old_price, photos_json, production_zone_id
           FROM prod_products
           WHERE tenant_id=? AND id IN (${productIds.map(() => "?").join(",")})`,
          [tenantId, ...productIds]
        );
        productRows.forEach((row) => {
          let photos = [];
          try {
            const parsed = row?.photos_json ? JSON.parse(row.photos_json) : [];
            if (Array.isArray(parsed)) photos = parsed.map((x) => toText(x)).filter(Boolean);
          } catch {}
          productMetaById.set(Number(row.id), {
            name: toText(row?.name),
            price: Number(row?.price || 0),
            old_price: Number(row?.old_price || 0),
            photos,
            production_zone_id: Number(row?.production_zone_id || 0) > 0 ? Number(row.production_zone_id) : null,
          });
        });
        const [productCategoryRows] = await db.query(
          `SELECT product_id, category_id
           FROM prod_product_categories
           WHERE tenant_id=? AND product_id IN (${productIds.map(() => "?").join(",")})`,
          [tenantId, ...productIds]
        );
        productCategoryRows.forEach((row) => {
          const productId = Number(row?.product_id || 0);
          const categoryId = Number(row?.category_id || 0);
          if (!(productId > 0) || !(categoryId > 0)) return;
          if (!productCategoryIdsById.has(productId)) productCategoryIdsById.set(productId, []);
          const ids = productCategoryIdsById.get(productId);
          if (!ids.includes(categoryId)) ids.push(categoryId);
        });
      }

      const comboCategoryIdsById = new Map();
      if (comboIds.length) {
        const [comboCategoryRows] = await db.query(
          `SELECT combo.id AS combo_id, category.id AS category_id
             FROM prod_combos combo
             JOIN prod_categories category
               ON category.tenant_id = combo.tenant_id
              AND LOWER(TRIM(category.code)) = LOWER(TRIM(combo.category_code))
            WHERE combo.tenant_id = ? AND combo.id IN (${comboIds.map(() => "?").join(",")})`,
          [tenantId, ...comboIds]
        );
        comboCategoryRows.forEach((row) => {
          const comboId = Number(row?.combo_id || 0);
          const categoryId = Number(row?.category_id || 0);
          if (comboId > 0 && categoryId > 0) comboCategoryIdsById.set(comboId, categoryId);
        });
      }

      const optionMetaById = new Map();
      if (optionIds.length) {
        const [optionRows] = await db.query(
          `SELECT oi.id,
                  oi.target_product_id,
                  oi.price_mode,
                  oi.price_value,
                  oi.configuration_json,
                  p.name AS product_name,
                  p.price AS product_price
           FROM prod_option_items oi
           LEFT JOIN prod_products p
             ON p.tenant_id=oi.tenant_id AND p.id=oi.target_product_id
           WHERE oi.tenant_id=? AND oi.id IN (${optionIds.map(() => "?").join(",")})`,
          [tenantId, ...optionIds]
        );
        optionRows.forEach((row) => {
          let optionPrice = 0;
          const mode = String(row?.price_mode || "").trim().toLowerCase();
          if (mode === "fixed") {
            optionPrice = Number(row?.price_value || 0);
          } else if (mode === "delta") {
            optionPrice = Number(row?.product_price || 0) + Number(row?.price_value || 0);
          } else {
            optionPrice = Number(row?.product_price || 0);
          }
          optionMetaById.set(Number(row.id), {
            title: toText(row?.product_name),
            price: roundMoney(optionPrice),
            target_product_id: Number(row?.target_product_id || 0) || null,
            configuration_json: typeof row.configuration_json === 'string' ? JSON.parse(row.configuration_json) : row.configuration_json,
          });
        });
      }

      const ingredientMetaByKey = new Map();
      if (ingredientProductIds.length && ingredientIds.length) {
        const [ingredientRows] = await db.query(
          `SELECT i.product_id,
                  i.ingredient_id,
                  i.unit_id,
                  p.name AS ingredient_name,
                  u.short_title AS unit_short_title,
                  u.title AS unit_title,
                  u.code AS unit_code
           FROM prod_product_ingredients i
           LEFT JOIN prod_products p
             ON p.tenant_id=i.tenant_id AND p.id=i.ingredient_id
           LEFT JOIN prod_units u
             ON u.tenant_id=i.tenant_id AND u.id=i.unit_id
           WHERE i.tenant_id=?
             AND i.product_id IN (${ingredientProductIds.map(() => "?").join(",")})
             AND i.ingredient_id IN (${ingredientIds.map(() => "?").join(",")})`,
          [tenantId, ...ingredientProductIds, ...ingredientIds]
        );
        ingredientRows.forEach((row) => {
          const key = `${Number(row?.product_id || 0)}:${Number(row?.ingredient_id || 0)}`;
          ingredientMetaByKey.set(key, {
            unit_id: Number(row?.unit_id || 0) || null,
            ingredient_name: toText(row?.ingredient_name),
            unit_short_title: toText(row?.unit_short_title),
            unit_title: toText(row?.unit_title),
            unit_code: toText(row?.unit_code),
          });
        });
      }

      const variantMetaById = new Map();
      if (variantGroupIds.length) {
        const [variantRows] = await db.query(
          `SELECT id, title, \`values\`
           FROM prod_variant_groups
           WHERE tenant_id=? AND id IN (${variantGroupIds.map(() => "?").join(",")})`,
          [tenantId, ...variantGroupIds]
        );
        variantRows.forEach((row) => {
          let values = [];
          try {
            const parsed = row?.values ? JSON.parse(row.values) : [];
            if (Array.isArray(parsed)) values = parsed;
          } catch {}
          variantMetaById.set(Number(row.id), {
            title: toText(row?.title),
            values,
          });
        });
      }

      for (const item of items) {
        const lineTotal = roundMoney(Number(item?.line_total || 0));
        const oldLineTotal = roundMoney(Number(item?.old_line_total ?? lineTotal));
        const qty = Math.max(1, Number(item?.qty || item?.quantity || 1));
        item.qty = qty;
        item.line_total = lineTotal;
        item.old_line_total = oldLineTotal;
        item.bonus_redeem_line_amount = roundMoney(Math.min(
          Math.max(0, oldLineTotal - lineTotal),
          Math.max(0, Number(item?.bonus_redeem_line_amount ?? item?.bonusRedeemLineAmount ?? 0) || 0)
        ));
        item.benefits_excluded_line_total = roundMoney(Math.min(
          lineTotal,
          Math.max(0, Number(item?.benefits_excluded_line_total ?? item?.discount_excluded_line_total ?? 0) || 0)
        ));

        if (String(item?.type || "").toLowerCase() === "combo" || Number(item?.combo_id || 0) > 0) {
          const comboTitle = toText(item?.combo_title || item?.name) || "\u041a\u043e\u043c\u0431\u043e";
          const comboSelections = Array.isArray(item?.selections) ? item.selections : [];
          const normalizedSelections = comboSelections.map((sel) => {
            const out = sel && typeof sel === "object" ? { ...sel } : {};
            out.product_id = Number(sel?.product_id || 0) || null;
            out.product_name = toText(sel?.product_name);
            out.product_photo = toText(sel?.product_photo);
            out.variant_label = toText(sel?.variant_label);
            out.variant_group_title = toText(sel?.variant_group_title);
            out.variant_unit = toText(sel?.variant_unit);
            out.variant_value_index = Number.isFinite(Number(sel?.variant_value_index)) ? Number(sel.variant_value_index) : null;
            out.variant_group_id = Number(sel?.variant_group_id || 0) || null;
            const unitPriceOverride = Number(sel?.unit_price_override);
            if (Number.isFinite(unitPriceOverride)) {
              out.unit_price_override = unitPriceOverride;
            }
            const unitPriceBeforeDiscount = Number(sel?.unit_price_before_discount);
            if (Number.isFinite(unitPriceBeforeDiscount)) {
              out.unit_price_before_discount = unitPriceBeforeDiscount;
            }
            out.ingredients_display = Array.isArray(sel?.ingredients_display)
              ? sel.ingredients_display.map((ing) => {
                const next = ing && typeof ing === "object" ? { ...ing } : {};
                next.ingredient_id = Number(ing?.ingredient_id || ing?.product_id || 0) || null;
                next.product_id = Number(ing?.product_id || ing?.ingredient_id || 0) || null;
                next.quantity = Number(ing?.quantity ?? ing?.qty ?? 0);
                next.qty = Number(ing?.qty ?? ing?.quantity ?? 0);
                next.unit = toText(ing?.unit);
                next.unit_id = Number(ing?.unit_id || 0) || null;
                next.name = toText(ing?.name);
                return next;
              })
              : [];
            return out;
          });
          const comboRawPhotos = Array.isArray(item?.photos)
            ? item.photos.map((x) => toText(x)).filter(Boolean)
            : [];
          const comboDerivedPhotos = normalizedSelections.map((sel) => toText(sel?.product_photo)).filter(Boolean);
          item.type = "combo";
          item.combo_title = comboTitle;
          item.name = comboTitle;
          item.selections = normalizedSelections;
          item.photos = comboRawPhotos.length ? comboRawPhotos : comboDerivedPhotos;
          item.price = qty > 0 ? roundMoney(lineTotal / qty) : 0;
          item.old_price = qty > 0 ? roundMoney(oldLineTotal / qty) : 0;
          const comboId = Number(item?.combo_id || 0);
          const comboCategoryId = Number(
            (comboId > 0 ? comboCategoryIdsById.get(comboId) : 0)
            || item?.combo_category_id
            || 0
          );
          const sectionCategoryIds = (Array.isArray(item?.sections) ? item.sections : [])
            .map((section) => Number(section?.category_id || 0))
            .filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index);
          const comboCategoryIds = [
            comboCategoryId,
            ...(Array.isArray(item?.category_ids) ? item.category_ids.map((categoryId) => Number(categoryId || 0)) : []),
            ...sectionCategoryIds,
          ].filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index);
          item.combo_category_id = comboCategoryId > 0 ? comboCategoryId : (comboCategoryIds[0] || null);
          item.category_ids = comboCategoryIds;
          continue;
        }

        const productId = Number(item?.product_id || 0);
        if (!(productId > 0)) continue;
        const itemProductionZoneId = Number(item?.production_zone_id || 0);
        const productMeta = productMetaById.get(productId) || null;
        const productMetaZoneId = Number(productMeta?.production_zone_id || 0);
        if (productMetaZoneId > 0) {
          item.production_zone_id = productMetaZoneId;
        } else if (itemProductionZoneId > 0) {
          item.production_zone_id = itemProductionZoneId;
        }
        const rawPhotos = Array.isArray(item?.photos) ? item.photos.map((x) => toText(x)).filter(Boolean) : [];
        const optionIdsForItem = Array.isArray(item?.option_item_ids)
          ? item.option_item_ids.map((id) => Number(id)).filter((id) => id > 0)
          : [];
        const optionRowsSource = Array.isArray(item?.option_items) && item.option_items.length
          ? item.option_items
          : optionIdsForItem.map((id) => ({ id, qty: 1 }));
        const optionRows = optionRowsSource
          .map((opt) => {
            const optionId = Number(opt?.id || 0);
            if (!(optionId > 0)) return null;
            const optionMeta = optionMetaById.get(optionId) || null;
            const optionQty = Math.max(1, Number(opt?.qty || opt?.quantity || 1));
            const groupId = Number(opt?.group_id || 0);
            const optionVariantGroupId = Number(opt?.variant_group_id || 0);
            const optionVariantValueIndex = Number(opt?.variant_value_index);
            const optionPriceRaw = Number(opt?.price);
            const optionPrice = Number.isFinite(optionPriceRaw) ? optionPriceRaw : Number(optionMeta?.price || 0);
            const optionTitle = toText(opt?.title || optionMeta?.title);
            const optionVariantLabel = toText(opt?.variant_label);
            const out = {
              id: optionId,
              title: optionTitle,
              price: roundMoney(optionPrice),
              qty: optionQty,
              ingredients: optionMeta?.configuration_json?.ingredients || (Array.isArray(opt.ingredients) ? opt.ingredients : []),
            };
            const targetProductId = Number(optionMeta?.target_product_id || 0);
            if (targetProductId > 0) out.target_product_id = targetProductId;
            if (groupId > 0) out.group_id = groupId;
            if (optionVariantGroupId > 0) out.variant_group_id = optionVariantGroupId;
            if (Number.isFinite(optionVariantValueIndex)) out.variant_value_index = optionVariantValueIndex;
            if (optionVariantLabel) out.variant_label = optionVariantLabel;
            if (!(optionVariantGroupId > 0) && optionMeta?.configuration_json?.variant_group_id != null) {
              out.variant_group_id = optionMeta.configuration_json.variant_group_id;
              out.variant_value_index = optionMeta.configuration_json.variant_value_index;
              out.variant_label = optionMeta.configuration_json.variant_label;
            }
            return out;
          })
          .filter(Boolean);

        const ingredients = (Array.isArray(item?.ingredients) ? item.ingredients : [])
          .map((ing) => {
            const ingredientId = Number(ing?.ingredient_id || ing?.product_id || 0);
            if (!(ingredientId > 0)) return null;
            const ingredientQty = Number(ing?.qty ?? ing?.quantity ?? 0);
            if (!Number.isFinite(ingredientQty) || ingredientQty < 0) return null;
            const meta = ingredientMetaByKey.get(`${productId}:${ingredientId}`) || null;
            const unitId = Number(ing?.unit_id || meta?.unit_id || 0);
            const unitLabel = toText(
              ing?.unit_label
              || ing?.unit
              || meta?.unit_short_title
              || meta?.unit_title
              || meta?.unit_code
            );
            const row = {
              ingredient_id: ingredientId,
              quantity: ingredientQty,
              qty: ingredientQty,
            };
            const ingName = toText(ing?.name || meta?.ingredient_name);
            if (ingName) row.name = ingName;
            if (unitId > 0) row.unit_id = unitId;
            if (unitLabel) row.unit_label = unitLabel;
            const ingPrice = Number(ing?.price);
            if (Number.isFinite(ingPrice)) row.price = roundMoney(ingPrice);
            const ingTotal = Number(ing?.total);
            if (Number.isFinite(ingTotal)) row.total = roundMoney(ingTotal);
            return row;
          })
          .filter(Boolean);

        const variantGroupId = Number(item?.variant_group_id || 0);
        const variantValueIndexRaw = Number(item?.variant_value_index);
        const variantValueIndex = Number.isFinite(variantValueIndexRaw) ? variantValueIndexRaw : null;
        const variantLabel = toText(item?.variant_label);
        const variants = [];
        if (variantGroupId > 0 && Number.isFinite(variantValueIndex) && variantValueIndex >= 0) {
          const variantMeta = variantMetaById.get(variantGroupId) || null;
          let value = "";
          if (variantMeta && Array.isArray(variantMeta.values) && variantMeta.values[variantValueIndex] != null) {
            value = toText(variantMeta.values[variantValueIndex]);
          }
          const label = variantLabel || value;
          variants.push({
            variant_group_id: variantGroupId,
            variant_value_index: variantValueIndex,
            group_title: toText(variantMeta?.title),
            value: value || label,
            label: label || value,
            price_diff: 0,
          });
        }

        const unitPriceRaw = Number(item?.price);
        const fallbackUnitPrice = qty > 0 ? lineTotal / qty : Number(productMeta?.price || 0);
        const oldPriceRaw = Number(item?.old_price);
        const fallbackOldPrice = qty > 0 ? oldLineTotal / qty : Number(productMeta?.old_price || 0);
        item.type = "product";
        item.name = toText(item?.name || productMeta?.name) || "\u0422\u043e\u0432\u0430\u0440";
        item.photos = rawPhotos.length ? rawPhotos : (Array.isArray(productMeta?.photos) ? productMeta.photos : []);
        item.price = roundMoney(Number.isFinite(unitPriceRaw) ? unitPriceRaw : fallbackUnitPrice);
        item.old_price = roundMoney(Math.max(0, Number.isFinite(oldPriceRaw) && oldPriceRaw > 0 ? oldPriceRaw : fallbackOldPrice));
        item.option_item_ids = optionIdsForItem.length
          ? [...new Set(optionIdsForItem)]
          : optionRows.map((opt) => Number(opt.id)).filter((id) => id > 0);
        item.option_items = optionRows;
        item.options = optionRows;
        item.ingredients = ingredients;
        item.variant_group_id = variantGroupId > 0 ? variantGroupId : null;
        item.variant_value_index = Number.isFinite(variantValueIndex) && variantValueIndex >= 0 ? variantValueIndex : null;
        item.variant_label = variantLabel || null;
        item.variants = variants;
        const categoryIds = [
          Number(item?.category_id || item?._category_id || item?.product_category_id || 0),
          ...(Array.isArray(item?.category_ids) ? item.category_ids.map((categoryId) => Number(categoryId || 0)) : []),
          ...(productCategoryIdsById.get(productId) || []),
        ].filter((categoryId, index, list) => categoryId > 0 && list.indexOf(categoryId) === index);
        item.category_id = categoryIds[0] || null;
        item.category_ids = categoryIds;
        if (oldLineTotal > lineTotal) {
          item.discount = { original_line_total: oldLineTotal };
        } else if (item.discount && typeof item.discount === "object") {
          delete item.discount;
        }
      }

      if (!items.length) {
        return res.status(400).json({ ok: false, error: "EMPTY_ITEMS" });
      }

      {
        const stockCheck = await checkStockAvailabilityForOrderItems({
          db,
          tenantId,
          storeId,
          items,
          deductedByProductId: existing.stock_deducted_at
            ? await readOrderStockDeductions(tenantId, storeId, id) : null,
        });
        if (!stockCheck.available) {
          return res.status(409).json({
            ok: false,
            error: "OUT_OF_STOCK",
            data: { shortages: Array.isArray(stockCheck.shortages) ? stockCheck.shortages : [] },
          });
        }
      }

      const itemsTotal = roundMoney(items.reduce((sum, item) => sum + Number(item?.line_total || 0), 0));
      const itemsDiscountEligibleTotal = roundMoney(items.reduce((sum, item) => {
        const lineTotal = Number(item?.line_total || 0);
        const excludedTotal = Math.min(
          lineTotal,
          Math.max(0, Number(item?.benefits_excluded_line_total ?? item?.discount_excluded_line_total ?? 0) || 0)
        );
        return sum + Math.max(0, lineTotal - excludedTotal);
      }, 0));
      const oldItemsTotal = roundMoney(items.reduce((sum, item) => {
        const line = Number(item?.line_total || 0);
        const old = Number(item?.old_line_total || line);
        const bonusLineAmount = Math.max(0, Number(item?.bonus_redeem_line_amount || 0));
        const itemDiscountBase = old > line ? Math.max(line, old - bonusLineAmount) : line;
        return sum + itemDiscountBase;
      }, 0));
      const itemLevelDiscountAmount = roundMoney(Math.max(0, oldItemsTotal - itemsTotal));
      const itemsTotalOverrideRaw = Number(req.body?.benefits_items_total_override);
      const hasItemsTotalOverride = Number.isFinite(itemsTotalOverrideRaw) && itemsTotalOverrideRaw >= 0;
      const discountAmountOverrideRaw = Number(req.body?.discount_amount_override);
      const hasDiscountAmountOverride = Number.isFinite(discountAmountOverrideRaw) && discountAmountOverrideRaw >= 0;
      const hasProvidedDiscountsJson = Array.isArray(req.body?.discounts_json);
      const hasProvidedDiscountSnapshot = (
        hasItemsTotalOverride
        || hasDiscountAmountOverride
        || hasProvidedDiscountsJson
      );
      const providedDiscountsJsonTotal = hasProvidedDiscountsJson
        ? roundMoney(
            req.body.discounts_json.reduce((sum, row) => (
              sum + Number(row?.discount_amount ?? row?.amount ?? 0)
            ), 0)
          )
        : 0;

      let customerOrderDiscountAmount = 0;
      let appliedOrderDiscounts = [];
      if (!hasProvidedDiscountSnapshot && Number(customerId || 0) > 0 && itemsDiscountEligibleTotal > 0) {
        const orderDiscountsForCustomer = await discountHelpers.getOrderDiscounts(
          db,
          tenantId,
          storeId,
          customerId,
          itemsDiscountEligibleTotal,
          null,
          { excludeOrderId: id }
        );
        if (Array.isArray(orderDiscountsForCustomer) && orderDiscountsForCustomer.length) {
          const applied = discountHelpers.applyBestDiscounts(orderDiscountsForCustomer, itemsDiscountEligibleTotal);
          customerOrderDiscountAmount = roundMoney(Math.max(0, Number(applied?.totalDiscount || 0)));
          appliedOrderDiscounts = Array.isArray(applied?.appliedDiscounts) ? applied.appliedDiscounts : [];
        }
      }
      const itemsTotalAfterDiscounts = hasItemsTotalOverride
        ? roundMoney(Math.max(0, itemsTotalOverrideRaw))
        : roundMoney(Math.max(0, itemsTotal - customerOrderDiscountAmount));
      const discountAmount = hasDiscountAmountOverride
        ? roundMoney(Math.max(0, discountAmountOverrideRaw))
        : hasProvidedDiscountsJson
          ? roundMoney(Math.max(0, providedDiscountsJsonTotal))
          : roundMoney(itemLevelDiscountAmount + customerOrderDiscountAmount);

      const deliverySubtotal = roundMoney(itemsTotalAfterDiscounts + items.reduce((sum,item) =>
        sum + Math.max(0,Number(item.bonus_redeem_line_amount || 0)),0));
      let deliveryCost = 0;
      const keepDeliveryCost = req.body.preserve_delivery_cost === true && existing.delivery_cost != null
        && Number(existing.delivery_type_id) === deliveryTypeId && Number(existing.time_option_id) === timeOptionId
        && Number(existing.delivery_address_id) === Number(deliveryAddressId)
        && String(existing.address || '').trim() === deliveryAddress
        && roundMoney(existing.total_price - existing.delivery_cost) === itemsTotalAfterDiscounts;
      if (isDeliveryMethod && keepDeliveryCost) {
        deliveryCost = roundMoney(existing.delivery_cost);
      } else if (isDeliveryMethod) {
        let resolvedDeliveryAddress = null;
        if (deliveryAddressId && customerId) {
          resolvedDeliveryAddress = await loadCustomerAddressById({
            db,
            helpers,
            tenantId,
            customerId,
            addressId: deliveryAddressId,
          });
          if (!resolvedDeliveryAddress) {
            return res.status(404).json({ ok: false, error: "ADDRESS_NOT_FOUND" });
          }
        }

        const hasInlineDeliveryAddressInput = [
          "delivery_address_city",
          "delivery_address_street",
          "delivery_address_house",
          "delivery_address_entrance",
          "delivery_address_floor",
          "delivery_address_apartment",
          "address_comment",
          "delivery_address_ref",
          "delivery_selected_object_type",
          "delivery_resolved_city_source_key",
          "delivery_address_context_locality",
          "delivery_address_normalized_display",
          "delivery_address_lat",
          "delivery_address_lng",
          "delivery_zone_id",
          "delivery_store_id",
        ].some((field) => Object.prototype.hasOwnProperty.call(req.body || {}, field));

        let inlineDeliveryAddress = null;
        if (!resolvedDeliveryAddress || hasInlineDeliveryAddressInput) {
          const inlineAddressResult = normalizeCustomerAddressPayload(helpers, {
            city: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_city")
              ? req.body.delivery_address_city
              : existing?.delivery_address_city,
            street: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_street")
              ? req.body.delivery_address_street
              : existing?.delivery_address_street,
            house: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_house")
              ? req.body.delivery_address_house
              : existing?.delivery_address_house,
            entrance: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_entrance")
              ? req.body.delivery_address_entrance
              : existing?.delivery_address_entrance,
            floor: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_floor")
              ? req.body.delivery_address_floor
              : existing?.delivery_address_floor,
            apartment: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_apartment")
              ? req.body.delivery_address_apartment
              : existing?.delivery_address_apartment,
            comment: Object.prototype.hasOwnProperty.call(req.body || {}, "address_comment")
              ? req.body.address_comment
              : existing?.address_comment,
            address_ref: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_ref")
              ? req.body.delivery_address_ref
              : existing?.delivery_address_ref,
            selected_object_type: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_selected_object_type")
              ? req.body.delivery_selected_object_type
              : existing?.delivery_selected_object_type,
            resolved_city_source_key: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_resolved_city_source_key")
              ? req.body.delivery_resolved_city_source_key
              : existing?.delivery_resolved_city_source_key,
            address_context_locality: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_context_locality")
              ? req.body.delivery_address_context_locality
              : existing?.delivery_address_context_locality,
            address_normalized_display: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_normalized_display")
              ? req.body.delivery_address_normalized_display
              : (existing?.delivery_address_normalized_display || deliveryAddress),
            lat: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_lat")
              ? req.body.delivery_address_lat
              : existing?.delivery_address_lat,
            lng: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_address_lng")
              ? req.body.delivery_address_lng
              : existing?.delivery_address_lng,
            delivery_zone_id: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_zone_id")
              ? req.body.delivery_zone_id
              : existing?.delivery_zone_id,
            delivery_store_id: Object.prototype.hasOwnProperty.call(req.body || {}, "delivery_store_id")
              ? req.body.delivery_store_id
              : existing?.delivery_store_id,
          });

          if (inlineAddressResult.ok) {
            inlineDeliveryAddress = inlineAddressResult.data;
          } else if (
            !resolvedDeliveryAddress
            && (inlineAddressResult.error === "STREET_REQUIRED" || inlineAddressResult.error === "HOUSE_REQUIRED")
          ) {
            const defaultSettings = await loadDefaultDeliverySettings(db, tenantId, storeId);
            const fallbackQuote = buildDefaultQuote(defaultSettings, deliverySubtotal, timeOptionCode);
            const minOrderAmount = Number(fallbackQuote.min_order_amount || 0);
            if (minOrderAmount > 0 && deliverySubtotal < minOrderAmount) {
              return res.status(409).json({ ok: false, error: "MIN_ORDER", min_order_amount: minOrderAmount });
            }
            deliveryCost = roundMoney(Number(fallbackQuote.delivery_cost || 0));
          } else {
            return res.status(400).json({ ok: false, error: inlineAddressResult.error });
          }
        }

        if (resolvedDeliveryAddress || inlineDeliveryAddress) {
          const tenantMapConfig = await getTenantMapConfig(db, tenantId);
          const storeAddressMapEnabled = Boolean(tenantMapConfig?.store_address_map_enabled);
          const deliveryQuote = await buildDeliveryQuote({
            timeOptionCode,
            db,
            tenantId,
            storeId,
            subtotal: deliverySubtotal,
            address: resolvedDeliveryAddress || inlineDeliveryAddress,
            storeAddressMapEnabled,
          });
          const minOrderAmount = Number(deliveryQuote.min_order_amount || 0);
          if (minOrderAmount > 0 && deliverySubtotal < minOrderAmount) {
            return res.status(409).json({ ok: false, error: "MIN_ORDER", min_order_amount: minOrderAmount });
          }
          deliveryCost = roundMoney(Number(deliveryQuote.delivery_cost || 0));
        }
      }
      const expectedDelivery = req.body?.pricing_snapshot?.summary?.delivery;
      if (isDeliveryMethod && expectedDelivery != null && roundMoney(expectedDelivery) !== deliveryCost) {
        return res.status(409).json({ok:false,error:"DELIVERY_COST_CHANGED",delivery_cost:deliveryCost});
      }
      const totalPrice = roundMoney(itemsTotalAfterDiscounts + deliveryCost);

      let discountsJson = [];
      if (Array.isArray(req.body?.discounts_json)) {
        discountsJson = req.body.discounts_json;
      } else {
        discountsJson = parseOrderDiscountsJson(existing?.discounts_json);
      }
      discountsJson = Array.isArray(discountsJson) ? discountsJson : [];
      if (hasExplicitBonusRedeemDisabled) {
        discountsJson = discountsJson.filter((row) => {
          const key = String(row?.key || "").trim().toLowerCase();
          const sourceKind = String(row?.source_kind || row?.sourceKind || "").trim().toLowerCase();
          return key !== "bonus_redeem" && sourceKind !== "bonus";
        });
      }
      if (!hasProvidedDiscountSnapshot && !hasItemsTotalOverride) {
        discountsJson = discountsJson
          .filter((row) => String(row?.apply_to || "").trim().toLowerCase() !== "order");
      }
      if (!hasProvidedDiscountSnapshot && !hasItemsTotalOverride && customerOrderDiscountAmount > 0 && appliedOrderDiscounts.length) {
        discountsJson.push(
          ...appliedOrderDiscounts.map((row) => ({
            discount_id: Number(row?.id || 0),
            title: toText(row?.title),
            discount_type: toText(row?.discount_type),
            discount_value: Number(row?.discount_value || 0),
            discount_amount: roundMoney(Number(row?.discountAmount || 0)),
            apply_to: "order",
          }))
        );
      }

      const previousGiftRewardIds = new Set(
        previousItems
          .map((item) => Number(item?.gift_reward_id || 0))
          .filter((rewardId, index, source) => rewardId > 0 && source.indexOf(rewardId) === index)
      );
      const nextGiftRewardIds = new Set(
        items
          .map((item) => Number(item?.gift_reward_id || 0))
          .filter((rewardId, index, source) => rewardId > 0 && source.indexOf(rewardId) === index)
      );
      const removedGiftRewardIds = [...previousGiftRewardIds].filter((rewardId) => !nextGiftRewardIds.has(rewardId));
      const previousRewardCustomerId = Number(existing?.customer_id || 0);
      const nextRewardCustomerId = Number(customerId || 0);

      if (nextGiftRewardIds.size && !(nextRewardCustomerId > 0)) {
        return res.status(409).json({ ok: false, error: "REWARD_INVALID" });
      }
      if (nextGiftRewardIds.size && nextRewardCustomerId > 0) {
        const nextGiftRewardIdList = [...nextGiftRewardIds];
        const [rewardRows] = await db.query(
          `SELECT id
             FROM mkt_discount_rewards
            WHERE tenant_id=?
              AND customer_id=?
              AND reward_type='gift'
              AND id IN (?)`,
          [tenantId, nextRewardCustomerId, nextGiftRewardIdList]
        );
        if (!Array.isArray(rewardRows) || rewardRows.length !== nextGiftRewardIdList.length) {
          return res.status(409).json({ ok: false, error: "REWARD_INVALID" });
        }
        const conflictingGiftRewardIds = await findActiveGiftRewardOrderConflicts(db, {
          tenantId,
          customerId: nextRewardCustomerId,
          giftRewardIds: nextGiftRewardIdList,
          excludeOrderId: id,
        });
        if (conflictingGiftRewardIds.length) {
          return res.status(409).json({ ok: false, error: "REWARD_INVALID" });
        }
      }

      const [savedStatusRows] = await db.query(
        `SELECT code, is_final
           FROM order_statuses
          WHERE tenant_id=? AND store_id=? AND id=?
          LIMIT 1`,
        [tenantId, storeId, Number(existing?.status_id || 0) || null]
      );
      const savedStatusCode = String(savedStatusRows?.[0]?.code || "").trim().toLowerCase();
      const isSavedCanceled = savedStatusCode === "canceled" || savedStatusCode === "cancelled";
      const isSavedSuccessfulFinal = Number(savedStatusRows?.[0]?.is_final || 0) === 1 && !isSavedCanceled;
      const previousBonusCustomerId = Number(existing?.customer_id || 0) || null;
      const nextBonusCustomerId = Number(customerId || 0) || null;
      if (!guestOrigin && isSavedCanceled) {
        await releaseOrderBonusReserve(db, {
          tenantId,
          orderId: id,
          customerId: previousBonusCustomerId || nextBonusCustomerId,
        });
      } else if (!guestOrigin && isSavedSuccessfulFinal) {
        await settleOrderBonus(db, {
          tenantId,
          orderId: id,
          customerId: nextBonusCustomerId,
          discountsJson,
          benefitsMetaRaw: benefitsMetaJson,
        });
      } else if (!guestOrigin) {
        await releaseOrderBonusReserve(db, {
          tenantId,
          orderId: id,
          customerId: previousBonusCustomerId || nextBonusCustomerId,
        });
        await reserveOrderBonusRedeem(db, {
          tenantId,
          orderId: id,
          customerId: nextBonusCustomerId,
          discountsJson,
          benefitsMetaRaw: benefitsMetaJson,
        });
      }

      const updateFields = [
        "customer_id=IF(guest_session_hash IS NULL,?,customer_id)",
        "customer_name=?",
        "customer_phone=?",
        "promo_code=?",
        "address=?",
        "delivery_address_id=?",
        "pickup_store_id=?",
        "comment=?",
        "address_comment=?",
        "cutlery_qty=?",
        "change_from=?",
        "items=?",
        "total_price=?",
        "delivery_cost=?",
        "discount_amount=?",
        "discounts_json=?",
      ];
      const updateParams = [
        customerId,
        customerName,
        customerPhone,
        promoCode,
        isDeliveryMethod ? deliveryAddress : null,
        deliveryAddressId,
        pickupStoreId,
        comment,
        addressComment,
        cutleryQty,
        changeFrom,
        JSON.stringify(items),
        totalPrice,
        deliveryCost,
        discountAmount,
        JSON.stringify(discountsJson),
      ];
      if (hasBenefitsMetaColumn) {
        updateFields.push("benefits_meta_json=?");
        updateParams.push(benefitsMetaJson);
      }
      updateFields.push(
        "delivery_type_id=?",
        "payment_id=?",
        "time_option_id=?",
        "scheduled_at=?"
      );
      updateParams.push(
        deliveryTypeId,
        paymentId,
        timeOptionId,
        scheduledAt,
        tenantId,
        storeId,
        id
      );
      const editConnection=await db.getConnection();
      try {
      await editConnection.beginTransaction();
      await editConnection.query('INSERT INTO payment_order_guards (tenant_id,store_id,order_id) VALUES (?,?,?) ON DUPLICATE KEY UPDATE order_id=VALUES(order_id)',[tenantId,storeId,id]);
      await editConnection.query('SELECT order_id FROM payment_order_guards WHERE tenant_id=? AND store_id=? AND order_id=? FOR UPDATE',[tenantId,storeId,id]);
      const [lockedOrders]=await editConnection.query("SELECT is_paid, (SELECT code FROM order_statuses WHERE id=order_orders.status_id) stage_code, items, DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at, preorder_snapshot_json, (SELECT code FROM order_delivery_types WHERE tenant_id=order_orders.tenant_id AND id=order_orders.delivery_type_id) AS method_code, DATE_FORMAT(scheduled_at,'%Y-%m-%d %H:%i:%s') AS scheduled_at FROM order_orders WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1 FOR UPDATE",[tenantId,storeId,id]);
      const [lockedPayments]=await editConnection.query("SELECT id FROM payment_payments WHERE tenant_id=? AND store_id=? AND order_id=? AND (status IN ('created','pending','waiting_for_confirmation') OR captured_amount>0 OR reconciliation_state='manual_review') LIMIT 1 FOR UPDATE",[tenantId,storeId,id]);
      if(!lockedOrders.length || Number(lockedOrders[0].is_paid) || lockedPayments.length) {
        const error=new Error('ORDER_PAYMENT_EDIT_LOCKED');error.code='ORDER_PAYMENT_EDIT_LOCKED';throw error;
      }
      const [preorderStores] = await editConnection.query('SELECT timezone FROM ten_stores WHERE tenant_id=? AND id=?',[tenantId,storeId]);
      if (!preorderStores.length) throw new Error('ORDER_STORE_NOT_FOUND');
      const preorderSnapshot = await validateCheckoutPreorders(editConnection,{tenantId,storeId,items,timeOptionCode,scheduledAt,methodCode,timezone:preorderStores[0].timezone,existingOrder:lockedOrders[0]});
      await validateAutoAddOrder(editConnection, { tenantId, storeId, orderId: id, authenticated: !existing.guest_session_hash && Number(customerId || 0) > 0, items, scheduledAt, createdAt: helpers.utcToStoreDateTime(lockedOrders[0].created_at, preorderStores[0].timezone), timezone: preorderStores[0].timezone });
      await syncAutoAddOrderUsage(editConnection, { tenantId, orderId: id, items, release: isSavedCanceled });
      const [[rewardUse]]=await editConnection.query('SELECT * FROM mkt_bonus_order_uses WHERE tenant_id=? AND order_id=? FOR UPDATE',[tenantId,id]);
      if(rewardUse && !rewardUse.earned_at){
        const meta=parseOrderJsonObject(benefitsMetaJson);
        const base=await customerBonus.calculateAccrual(editConnection,{tenantId,customerId,levelId:meta.bonus_level_id,items});
        const rule=parseOrderJsonObject(rewardUse.rule_json);
        const quote=customerBonus.withReward(base,items,rule);
        const release=isSavedCanceled || Number(customerId)!==Number(rewardUse.customer_id) || !quote.amount || meta.bonus_accrual_blocked_by_redeem;
        if(release)await releaseRewardUse(editConnection,tenantId,id);
        else await editConnection.query('UPDATE mkt_bonus_order_uses SET amount=?,total=? WHERE tenant_id=? AND order_id=?',[quote.amount,quote.total,tenantId,id]);
        benefitsMetaJson=JSON.stringify({...meta,bonus_accrual_amount:release?base:quote.total});
        updateParams[updateFields.indexOf('benefits_meta_json=?')]=benefitsMetaJson;
      }
      updateParams[updateFields.indexOf('items=?')] = JSON.stringify(items);
      if (preorderSnapshot?.time_option_id) updateParams[updateParams.length-5] = preorderSnapshot.time_option_id;
      if (scheduledAt!==lockedOrders[0].scheduled_at && ['new','preorder'].includes(lockedOrders[0].stage_code)){
        const stage=await require('../helpers/orderFulfillment').initialStages(editConnection,tenantId,storeId,await getStoreTimezone(tenantId,storeId),helpers);
        updateFields.push('status_id=?');
        updateParams.splice(updateParams.length-3,0,stage(scheduledAt));
      }
      updateFields.push('sale_mode=?','preorder_snapshot_json=?');
      updateParams.splice(updateParams.length-3,0,preorderSnapshot?'preorder':'order',preorderSnapshot?JSON.stringify(preorderSnapshot):null);
      await editConnection.query(
        `UPDATE order_orders
         SET ${updateFields.join(",\n             ")}
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1`,
        updateParams
      );
      await editConnection.query('UPDATE order_orders SET online_payment_required=?,online_payment_total=?,online_payment_status=? WHERE tenant_id=? AND store_id=? AND id=?',[paymentCode==='online'?1:0,paymentCode==='online'?totalPrice:null,paymentCode==='online'?'pending':null,tenantId,storeId,id]);
      await editConnection.commit();
      } catch(error){await editConnection.rollback();throw error;}finally{editConnection.release();}

      if (removedGiftRewardIds.length && previousRewardCustomerId > 0) {
        await db.query(
          `UPDATE mkt_discount_rewards
              SET status='available', used_at=NULL, updated_at=NOW()
            WHERE tenant_id=?
              AND customer_id=?
              AND reward_type='gift'
              AND status='used'
              AND id IN (?)`,
          [tenantId, previousRewardCustomerId, removedGiftRewardIds]
        );
      }
      if (nextGiftRewardIds.size && nextRewardCustomerId > 0) {
        await db.query(
          `UPDATE mkt_discount_rewards
              SET status='used',
                  used_at=COALESCE(used_at, NOW()),
                  updated_at=NOW()
            WHERE tenant_id=?
              AND customer_id=?
              AND reward_type='gift'
              AND status IN ('available', 'used')
              AND id IN (?)`,
          [tenantId, nextRewardCustomerId, [...nextGiftRewardIds]]
        );
      }

      await syncCustomerOrderMetrics(db, tenantId, [existingCustomerId, customerId]);
      notifyOrderBenefits(tenantId,existingCustomerId, customerId);
      try {
        await accrueOrderBenefitsIfAvailable({
          tenantId,
          storeId,
          orderId: id,
        });
      } catch (accrualErr) {
        console.error("Failed to accrue order benefits after admin order save:", accrualErr);
      }

      try {
        await syncDeliveredOrderDiscountUsage(db, {
          tenantId,
          storeId,
          orderId: id,
          statusId: Number(existing?.status_id || 0) || null,
          customerId: Number(customerId || 0) || null,
          discountsJson,
          orderPromoCode: existing?.promo_code || null,
          benefitsMetaRaw: benefitsMetaJson,
        });
        await syncDeliveredOrderRewardPromoUsage(db, {
          tenantId,
          storeId,
          statusId: Number(existing?.status_id || 0) || null,
          customerId: Number(customerId || 0) || null,
          benefitsMetaRaw: benefitsMetaJson,
        });
      } catch (usageErr) {
        console.error("Failed to sync delivered discount usage after admin order save:", usageErr);
      }

      const payload = await fetchOrderPayload(tenantId, storeId, id);
      if (payload && ordersEvents && typeof ordersEvents.publish === "function") {
        ordersEvents.publish(tenantId, storeId, "order.updated", payload);
      }

      res.json({
        ok: true,
        data: {
          id,
          public_id: payload?.public_id || existing?.public_id || null,
          order: payload,
        },
      });
    } catch (e) {
      console.error(e);
      if (e && (e.code === "BONUS_ACCOUNT_NOT_FOUND" || e.code === "BONUS_BALANCE_NOT_ENOUGH")) {
        return res.status(409).json({ ok: false, error: e.code });
      }
      if(e?.code==='ORDER_PAYMENT_EDIT_LOCKED' || String(e?.code || '').startsWith('PREORDER_') || String(e?.code || '').startsWith('AUTO_ADD_'))return res.status(e.status || 409).json({ok:false,error:e.code});
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ---------------------------
  // deactivate order
  // ---------------------------
  // DELETE /api/admin/orders/:id
  router.delete("/:id", async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: "BAD_ID" });
      }

      const [rows] = await db.query(
        `SELECT customer_id,subscription_id
         FROM order_orders
         WHERE tenant_id=? AND store_id=? AND id=? AND is_active=1
         LIMIT 1`,
        [tenantId, storeId, id]
      );
      const customerId = Number(rows?.[0]?.customer_id || 0);

      if(rows[0]?.subscription_id)return res.status(409).json({ok:false,error:'SUBSCRIPTION_EDIT_REQUIRED'});
      const deleteConnection = await db.getConnection();
      try {
      await deleteConnection.beginTransaction();
      await deleteConnection.query('SELECT id FROM order_orders WHERE tenant_id=? AND store_id=? AND id=? FOR UPDATE', [tenantId, storeId, id]);
      await releaseRewardUse(deleteConnection,tenantId,id);
      await syncAutoAddOrderUsage(deleteConnection, { tenantId, orderId: id, items: [], release: true });
      await deleteConnection.query(
        `UPDATE order_orders SET is_active=0 WHERE tenant_id=? AND store_id=? AND id=?`,
        [tenantId, storeId, id]
      );
      await deleteConnection.commit();
      } catch (error) { await deleteConnection.rollback(); throw error; }
      finally { deleteConnection.release(); }

      await syncCustomerOrderMetrics(db, tenantId, customerId);
      notifyOrderBenefits(tenantId,customerId);

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });


  return router;
};

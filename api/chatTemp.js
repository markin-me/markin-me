const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const sharp = require("sharp");
const webPush = require("web-push");
const db = require("../db");
const guestSessions = require('./helpers/customerChatSessions');
const { isUserSessionActive } = require('./middleware/auth');

const MAX_IMAGE_DATA_URL_LENGTH = 50 * 1024 * 1024;
const MAX_MESSAGES_PER_THREAD = 1000;
const CHAT_LONG_POLL_MAX_TIMEOUT_MS = 25000;
const CHAT_LONG_POLL_MIN_TIMEOUT_MS = 1000;
const CHAT_TYPING_TTL_MS = 4500;
const CHAT_TYPING_TEXT_MAX_LENGTH = 120;
const CHAT_TYPING_HEARTBEAT_COALESCE_MS = parsePositiveInt(
  process.env.CHAT_TYPING_HEARTBEAT_COALESCE_MS,
  200,
  0,
  5000
);
const CHAT_UPLOAD_MAX_FILE_BYTES = 20 * 1024 * 1024;
const CHAT_SUMMARIES_PAGE_DEFAULT_LIMIT = 50;
const CHAT_SUMMARIES_PAGE_MAX_LIMIT = 200;
const CHAT_SUMMARIES_PAGE_CACHE_TTL_MS = parsePositiveInt(
  process.env.CHAT_SUMMARIES_PAGE_CACHE_TTL_MS,
  1200,
  0,
  10000
);
const CHAT_THREAD_PAGE_DEFAULT_LIMIT = 60;
const CHAT_THREAD_PAGE_MAX_LIMIT = 200;
const CHAT_GUEST_THREAD_CLEANUP_MIN_INTERVAL_MS = parsePositiveInt(
  process.env.CHAT_GUEST_THREAD_CLEANUP_MIN_INTERVAL_MS,
  5 * 60 * 1000,
  10000,
  24 * 60 * 60 * 1000
);
const CHAT_GUEST_THREAD_CLEANUP_BATCH_LIMIT = parsePositiveInt(
  process.env.CHAT_GUEST_THREAD_CLEANUP_BATCH_LIMIT,
  200,
  10,
  2000
);
const CHAT_PUSH_ENDPOINT_MAX_LENGTH = 1024;
const CHAT_PUSH_COMPANY_TITLE_CACHE_TTL_MS = 60 * 1000;
const CHAT_ADMIN_PUSH_UNANSWERED_DELAY_MS = parsePositiveInt(
  process.env.CHAT_ADMIN_PUSH_UNANSWERED_DELAY_MS,
  5000,
  0,
  15000
);
const CHAT_UPLOAD_RELATIVE_DIR = path.join("static", "uploads", "chat");
const CHAT_UPLOAD_ABSOLUTE_DIR = path.join(__dirname, "..", CHAT_UPLOAD_RELATIVE_DIR);
const CHAT_ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif",
]);
const WEB_PUSH_VAPID_PUBLIC_KEY = String(process.env.WEB_PUSH_VAPID_PUBLIC_KEY || "").trim();
const WEB_PUSH_VAPID_PRIVATE_KEY = String(process.env.WEB_PUSH_VAPID_PRIVATE_KEY || "").trim();
const WEB_PUSH_SUBJECT_LOCAL_DEFAULT = "mailto:push@markin-me.local";
const WEB_PUSH_SUBJECT_PROD_DEFAULT = "mailto:push@markin-me.ru";
const WEB_PUSH_SUBJECT_LOCAL = String(
  process.env.WEB_PUSH_SUBJECT_LOCAL || WEB_PUSH_SUBJECT_LOCAL_DEFAULT
).trim();
const WEB_PUSH_SUBJECT_PROD = String(
  process.env.WEB_PUSH_SUBJECT_PROD || WEB_PUSH_SUBJECT_PROD_DEFAULT
).trim();
const WEB_PUSH_SUBJECT = String(
  String(process.env.NODE_ENV || "").toLowerCase() === "production"
    ? (process.env.WEB_PUSH_SUBJECT || WEB_PUSH_SUBJECT_PROD)
    : (process.env.WEB_PUSH_SUBJECT_LOCAL || process.env.WEB_PUSH_SUBJECT || WEB_PUSH_SUBJECT_LOCAL)
).trim();
let webPushEnabled = false;

if (WEB_PUSH_VAPID_PUBLIC_KEY && WEB_PUSH_VAPID_PRIVATE_KEY) {
  try {
    webPush.setVapidDetails(WEB_PUSH_SUBJECT, WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY);
    webPushEnabled = true;
  } catch (err) {
    webPushEnabled = false;
    console.error("web-push VAPID init failed:", err);
  }
}

try {
  fs.mkdirSync(CHAT_UPLOAD_ABSOLUTE_DIR, { recursive: true });
} catch {}

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CHAT_UPLOAD_MAX_FILE_BYTES },
});

const threadWaiters = new Map();
const tenantWaiters = new Map();
const tenantChangeState = new Map();
const tenantUnreadWaiters = new Map();
const tenantUnreadState = new Map();
const threadTypingState = new Map();
const threadTypingExpireTimers = new Map();
const threadTypingCoalesceState = new Map();
const threadSseSubscribers = new Map();
const tenantSseSubscribers = new Map();
const unreadSseSubscribers = new Map();
const clientUnreadRefreshState = new Map();
const guestThreadCleanupState = new Map();
const tenantPushCompanyTitleCache = new Map();
const tenantChatWidgetState = new Map();
const typingDbTtlCleanupState = new Map();
const summariesPageRequestCache = new Map();
let ensurePushSubscriptionsTablePromise = null;
let ensureHiddenMessagesTablePromise = null;
let ensureChatCoreIndexesPromise = null;
let ensureChatThreadTypingColumnsPromise = null;
let ensureChatMessageOrderCardsColumnPromise = null;
const CHAT_PUSH_UNIQUE_INDEX_LEGACY = "ux_chat_push_subscriptions_tenant_endpoint";
const CHAT_PUSH_UNIQUE_INDEX_V2 = "ux_chat_push_subscriptions_tenant_actor_client_endpoint";
const CHAT_HIDDEN_UNIQUE_INDEX = "ux_chat_message_hidden_tenant_client_message_actor";
const CHAT_THREADS_UPDATED_INDEX = "idx_chat_threads_tenant_updated_client";
const CHAT_MESSAGES_TENANT_CLIENT_ID_INDEX = "idx_chat_messages_tenant_client_id";
const CHAT_MESSAGES_UNREAD_INDEX = "idx_chat_messages_tenant_client_unread";
const CHAT_SSE_HEARTBEAT_MS = 20000;
const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const CHAT_TYPING_DB_TTL_CLEANUP_MIN_INTERVAL_MS = parsePositiveInt(
  process.env.CHAT_TYPING_DB_TTL_CLEANUP_MIN_INTERVAL_MS,
  1500,
  200,
  60000
);
const CHAT_WIDGET_STATE_TTL_MS = parsePositiveInt(
  process.env.CHAT_WIDGET_STATE_TTL_MS,
  10000,
  1000,
  5 * 60 * 1000
);

async function ensurePushSubscriptionsIndexes() {
  const [indexRows] = await db.query("SHOW INDEX FROM chat_push_subscriptions");
  const indexes = Array.isArray(indexRows) ? indexRows : [];
  const hasLegacyUnique = indexes.some((row) => String(row?.Key_name || "") === CHAT_PUSH_UNIQUE_INDEX_LEGACY);
  const hasV2Unique = indexes.some((row) => String(row?.Key_name || "") === CHAT_PUSH_UNIQUE_INDEX_V2);

  if (hasLegacyUnique && !hasV2Unique) {
    await db.query(`
      ALTER TABLE chat_push_subscriptions
      DROP INDEX ${CHAT_PUSH_UNIQUE_INDEX_LEGACY},
      ADD UNIQUE KEY ${CHAT_PUSH_UNIQUE_INDEX_V2} (tenant_id, actor, client_id, endpoint_hash)
    `);
    return;
  }

  if (!hasV2Unique) {
    await db.query(`
      ALTER TABLE chat_push_subscriptions
      ADD UNIQUE KEY ${CHAT_PUSH_UNIQUE_INDEX_V2} (tenant_id, actor, client_id, endpoint_hash)
    `);
  }
}

async function ensurePushSubscriptionsColumns() {
  const [columnRows] = await db.query("SHOW COLUMNS FROM chat_push_subscriptions");
  const columns = new Set((Array.isArray(columnRows) ? columnRows : []).map((row) => String(row?.Field || "")));
  const alterParts = [];
  if (!columns.has("store_id")) alterParts.push("ADD COLUMN store_id BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER tenant_id");
  if (!columns.has("client_id")) alterParts.push("ADD COLUMN client_id BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER tenant_id");
  if (!columns.has("actor")) alterParts.push("ADD COLUMN actor ENUM('in','out') NOT NULL DEFAULT 'in' AFTER client_id");
  if (!columns.has("endpoint_hash")) alterParts.push("ADD COLUMN endpoint_hash CHAR(64) NOT NULL DEFAULT '' AFTER actor");
  if (!columns.has("endpoint")) alterParts.push("ADD COLUMN endpoint VARCHAR(1024) NOT NULL DEFAULT '' AFTER endpoint_hash");
  if (!columns.has("p256dh")) alterParts.push("ADD COLUMN p256dh VARCHAR(255) NOT NULL DEFAULT '' AFTER endpoint");
  if (!columns.has("auth")) alterParts.push("ADD COLUMN auth VARCHAR(255) NOT NULL DEFAULT '' AFTER p256dh");
  if (!columns.has("user_agent")) alterParts.push("ADD COLUMN user_agent VARCHAR(255) NOT NULL DEFAULT '' AFTER auth");
  if (!columns.has("created_at")) alterParts.push("ADD COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)");
  if (!columns.has("updated_at")) alterParts.push("ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)");
  if (!columns.has("push_chat_enabled")) alterParts.push("ADD COLUMN push_chat_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER user_agent");
  if (!columns.has("push_important_enabled")) alterParts.push("ADD COLUMN push_important_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER push_chat_enabled");
  if (!columns.has("push_orders_enabled")) alterParts.push("ADD COLUMN push_orders_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER push_important_enabled");
  if (!columns.has("push_order_status_ids_json")) alterParts.push("ADD COLUMN push_order_status_ids_json TEXT NULL AFTER push_orders_enabled");
  if (alterParts.length) {
    await db.query(`ALTER TABLE chat_push_subscriptions ${alterParts.join(", ")}`);
  }
  await db.query(`
    UPDATE chat_push_subscriptions
       SET endpoint_hash = SHA2(endpoint, 256)
     WHERE endpoint_hash = '' AND endpoint <> ''
  `);
}

function ensurePushSubscriptionsTable() {
  if (ensurePushSubscriptionsTablePromise) return ensurePushSubscriptionsTablePromise;
  ensurePushSubscriptionsTablePromise = db.query(`
    CREATE TABLE IF NOT EXISTS chat_push_subscriptions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      tenant_id BIGINT UNSIGNED NOT NULL,
      store_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
      client_id BIGINT UNSIGNED NOT NULL,
      actor ENUM('in','out') NOT NULL DEFAULT 'in',
      endpoint_hash CHAR(64) NOT NULL,
      endpoint VARCHAR(1024) NOT NULL,
      p256dh VARCHAR(255) NOT NULL,
      auth VARCHAR(255) NOT NULL,
      user_agent VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY ${CHAT_PUSH_UNIQUE_INDEX_V2} (tenant_id, actor, client_id, endpoint_hash),
      KEY idx_chat_push_subscriptions_thread (tenant_id, client_id, actor)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)
    .then(() => ensurePushSubscriptionsColumns())
    .then(() => ensurePushSubscriptionsIndexes())
    .then(() => true)
    .catch((err) => {
      ensurePushSubscriptionsTablePromise = null;
      throw err;
    });
  return ensurePushSubscriptionsTablePromise;
}

function ensureHiddenMessagesTable() {
  if (ensureHiddenMessagesTablePromise) return ensureHiddenMessagesTablePromise;
  ensureHiddenMessagesTablePromise = db.query(`
    CREATE TABLE IF NOT EXISTS chat_message_hidden (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      tenant_id BIGINT UNSIGNED NOT NULL,
      client_id BIGINT UNSIGNED NOT NULL,
      message_id VARCHAR(120) NOT NULL,
      actor ENUM('in','out') NOT NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY ${CHAT_HIDDEN_UNIQUE_INDEX} (tenant_id, client_id, message_id, actor),
      KEY idx_chat_message_hidden_lookup (tenant_id, client_id, actor, message_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)
    .then(() => true)
    .catch((err) => {
      ensureHiddenMessagesTablePromise = null;
      throw err;
    });
  return ensureHiddenMessagesTablePromise;
}

function ensureChatMessageOrderCardsColumn() {
  if (ensureChatMessageOrderCardsColumnPromise) return ensureChatMessageOrderCardsColumnPromise;
  ensureChatMessageOrderCardsColumnPromise = (async () => {
    const [columnRows] = await db.query("SHOW COLUMNS FROM chat_messages");
    const existing = new Set(
      (Array.isArray(columnRows) ? columnRows : []).map((row) => String(row?.Field || "").toLowerCase())
    );
    if (!existing.has("order_cards_json")) {
      await db.query(`
        ALTER TABLE chat_messages
        ADD COLUMN order_cards_json MEDIUMTEXT NULL AFTER attachment_json
      `);
    }
    return true;
  })().catch((err) => {
    if (String(err?.code || "") === "ER_DUP_FIELDNAME") return true;
    ensureChatMessageOrderCardsColumnPromise = null;
    throw err;
  });
  return ensureChatMessageOrderCardsColumnPromise;
}

async function ensureChatCoreIndexes() {
  if (ensureChatCoreIndexesPromise) return ensureChatCoreIndexesPromise;
  ensureChatCoreIndexesPromise = (async () => {
    try {
      const [threadIndexRows] = await db.query("SHOW INDEX FROM chat_threads");
      const threadIndexes = Array.isArray(threadIndexRows) ? threadIndexRows : [];
      const hasThreadsUpdatedIndex = threadIndexes.some(
        (row) => String(row?.Key_name || "") === CHAT_THREADS_UPDATED_INDEX
      );
      if (!hasThreadsUpdatedIndex) {
        await db.query(
          `ALTER TABLE chat_threads
           ADD INDEX ${CHAT_THREADS_UPDATED_INDEX} (tenant_id, updated_at DESC, client_id DESC)`
        );
      }
    } catch (err) {
      if (String(err?.code || "") !== "ER_DUP_KEYNAME") throw err;
    }

    try {
      const [messageIndexRows] = await db.query("SHOW INDEX FROM chat_messages");
      const messageIndexes = Array.isArray(messageIndexRows) ? messageIndexRows : [];
      const hasTenantClientIdIndex = messageIndexes.some(
        (row) => String(row?.Key_name || "") === CHAT_MESSAGES_TENANT_CLIENT_ID_INDEX
      );
      if (!hasTenantClientIdIndex) {
        await db.query(
          `ALTER TABLE chat_messages
           ADD INDEX ${CHAT_MESSAGES_TENANT_CLIENT_ID_INDEX} (tenant_id, client_id, id DESC)`
        );
      }
      const hasUnreadIndex = messageIndexes.some(
        (row) => String(row?.Key_name || "") === CHAT_MESSAGES_UNREAD_INDEX
      );
      if (!hasUnreadIndex) {
        await db.query(
          `ALTER TABLE chat_messages
           ADD INDEX ${CHAT_MESSAGES_UNREAD_INDEX} (tenant_id, client_id, direction, is_read, message_id, id DESC)`
        );
      }
    } catch (err) {
      if (String(err?.code || "") !== "ER_DUP_KEYNAME") throw err;
    }
    await ensureChatMessageOrderCardsColumn();
    return true;
  })().catch((err) => {
    ensureChatCoreIndexesPromise = null;
    throw err;
  });
  return ensureChatCoreIndexesPromise;
}

async function ensureChatThreadTypingColumns() {
  if (ensureChatThreadTypingColumnsPromise) return ensureChatThreadTypingColumnsPromise;
  ensureChatThreadTypingColumnsPromise = (async () => {
    const [columnRows] = await db.query("SHOW COLUMNS FROM chat_threads");
    const existing = new Set(
      (Array.isArray(columnRows) ? columnRows : []).map((row) => String(row?.Field || "").toLowerCase())
    );
    const definitions = [
      { name: "typing_in_active", ddl: "TINYINT(1) NOT NULL DEFAULT 0" },
      { name: "typing_in_text", ddl: "VARCHAR(120) NOT NULL DEFAULT ''" },
      { name: "typing_in_updated_at", ddl: "DATETIME(3) NULL DEFAULT NULL" },
      { name: "typing_in_expires_at", ddl: "DATETIME(3) NULL DEFAULT NULL" },
      { name: "typing_out_active", ddl: "TINYINT(1) NOT NULL DEFAULT 0" },
      { name: "typing_out_text", ddl: "VARCHAR(120) NOT NULL DEFAULT ''" },
      { name: "typing_out_updated_at", ddl: "DATETIME(3) NULL DEFAULT NULL" },
      { name: "typing_out_expires_at", ddl: "DATETIME(3) NULL DEFAULT NULL" },
    ];

    for (const column of definitions) {
      if (existing.has(column.name)) continue;
      // eslint-disable-next-line no-await-in-loop
      await db.query(`ALTER TABLE chat_threads ADD COLUMN ${column.name} ${column.ddl}`);
    }
    return true;
  })().catch((err) => {
    ensureChatThreadTypingColumnsPromise = null;
    throw err;
  });
  return ensureChatThreadTypingColumnsPromise;
}

async function cleanupExpiredThreadTypingFlagsForTenant(tenantId) {
  const tenantKey = getTenantKey(tenantId);
  if (!tenantKey) return;
  const nowMs = Date.now();
  const currentState = typingDbTtlCleanupState.get(tenantKey) || {
    running: false,
    pending: false,
    lastRunAt: 0,
  };
  if (currentState.running) {
    currentState.pending = true;
    typingDbTtlCleanupState.set(tenantKey, currentState);
    return;
  }
  if (nowMs - Number(currentState.lastRunAt || 0) < CHAT_TYPING_DB_TTL_CLEANUP_MIN_INTERVAL_MS) {
    return;
  }

  currentState.running = true;
  currentState.pending = false;
  currentState.lastRunAt = nowMs;
  typingDbTtlCleanupState.set(tenantKey, currentState);

  try {
    await db.query(
      `
        UPDATE chat_threads
        SET
          typing_in_active = CASE
            WHEN typing_in_active = 1 AND typing_in_expires_at IS NOT NULL AND typing_in_expires_at <= NOW(3)
              THEN 0
            ELSE typing_in_active
          END,
          typing_in_text = CASE
            WHEN typing_in_active = 1 AND typing_in_expires_at IS NOT NULL AND typing_in_expires_at <= NOW(3)
              THEN ''
            ELSE typing_in_text
          END,
          typing_in_expires_at = CASE
            WHEN typing_in_active = 1 AND typing_in_expires_at IS NOT NULL AND typing_in_expires_at <= NOW(3)
              THEN NULL
            ELSE typing_in_expires_at
          END,
          typing_in_updated_at = CASE
            WHEN typing_in_active = 1 AND typing_in_expires_at IS NOT NULL AND typing_in_expires_at <= NOW(3)
              THEN NULL
            ELSE typing_in_updated_at
          END,
          typing_out_active = CASE
            WHEN typing_out_active = 1 AND typing_out_expires_at IS NOT NULL AND typing_out_expires_at <= NOW(3)
              THEN 0
            ELSE typing_out_active
          END,
          typing_out_text = CASE
            WHEN typing_out_active = 1 AND typing_out_expires_at IS NOT NULL AND typing_out_expires_at <= NOW(3)
              THEN ''
            ELSE typing_out_text
          END,
          typing_out_expires_at = CASE
            WHEN typing_out_active = 1 AND typing_out_expires_at IS NOT NULL AND typing_out_expires_at <= NOW(3)
              THEN NULL
            ELSE typing_out_expires_at
          END,
          typing_out_updated_at = CASE
            WHEN typing_out_active = 1 AND typing_out_expires_at IS NOT NULL AND typing_out_expires_at <= NOW(3)
              THEN NULL
            ELSE typing_out_updated_at
          END
        WHERE tenant_id = ?
          AND (
            (typing_in_active = 1 AND typing_in_expires_at IS NOT NULL AND typing_in_expires_at <= NOW(3))
            OR (typing_out_active = 1 AND typing_out_expires_at IS NOT NULL AND typing_out_expires_at <= NOW(3))
          )
      `,
      [Number(tenantId)]
    );
  } finally {
    currentState.running = false;
    const shouldRepeat = currentState.pending === true;
    currentState.pending = false;
    typingDbTtlCleanupState.set(tenantKey, currentState);
    if (shouldRepeat) {
      setTimeout(() => {
        cleanupExpiredThreadTypingFlagsForTenant(tenantId).catch(() => {});
      }, CHAT_TYPING_DB_TTL_CLEANUP_MIN_INTERVAL_MS);
    }
  }
}

function hashPushEndpoint(endpoint) {
  return crypto.createHash("sha256").update(String(endpoint || "")).digest("hex");
}

function isTransientDbConnectionError(err) {
  const code = String(err?.code || "").toUpperCase();
  if (
    code === "PROTOCOL_CONNECTION_LOST"
    || code === "ECONNRESET"
    || code === "EPIPE"
    || code === "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR"
    || code === "PROTOCOL_ENQUEUE_AFTER_QUIT"
  ) return true;
  const message = String(err?.message || "").toLowerCase();
  return message.includes("connection lost")
    || message.includes("server closed the connection");
}

async function queryWithTransientRetry(conn, sql, params = [], retries = 1) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await conn.query(sql, params);
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !isTransientDbConnectionError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
  throw lastErr;
}

function sanitizePushSubscription(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const endpoint = String(source.endpoint || "").trim().slice(0, CHAT_PUSH_ENDPOINT_MAX_LENGTH);
  if (!endpoint) return null;
  const isExpoToken = /^ExponentPushToken\[.+\]$/i.test(endpoint) || /^ExpoPushToken\[.+\]$/i.test(endpoint);
  if (isExpoToken) {
    return { endpoint, p256dh: "", auth: "" };
  }
  const keys = source.keys && typeof source.keys === "object" ? source.keys : {};
  const p256dh = String(keys.p256dh || "").trim().slice(0, 255);
  const auth = String(keys.auth || "").trim().slice(0, 255);
  if (!p256dh || !auth) return null;
  // Typical Web Push key sizes: p256dh >= ~87 chars, auth >= ~22 chars.
  if (p256dh.length < 80 || auth.length < 16) return null;
  return { endpoint, p256dh, auth };
}

async function upsertPushSubscription(tenantId, storeId, clientId, actorKey, subscription, userAgent, queryable=db) {
  await ensurePushSubscriptionsTable();
  const actor = actorKey === "in" ? "in" : "out";
  const endpoint = String(subscription.endpoint || "");
  const endpointHash = hashPushEndpoint(endpoint);
  const normalizedUserAgent = String(userAgent || "").slice(0, 255);
  let previousPreferences = null;
  if (actor === "in") {
    const [[previous]] = await queryable.query(
      `SELECT push_chat_enabled,push_important_enabled,push_orders_enabled,push_order_status_ids_json
       FROM chat_push_subscriptions WHERE tenant_id=? AND store_id=? AND client_id=? AND actor='in'
       ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
      [Number(tenantId), Number(storeId), Number(clientId)]
    );
    previousPreferences = previous || null;
    const [[customer]] = await queryable.query('SELECT JSON_EXTRACT(notification_preferences_json, ?) preferences FROM cust_customers WHERE tenant_id=? AND id=?', [`$."${Number(storeId)}"`,Number(tenantId),Number(clientId)]);
    if (customer?.preferences != null) {
      const saved = typeof customer.preferences === 'string' ? JSON.parse(customer.preferences) : customer.preferences;
      previousPreferences = {push_chat_enabled:saved.chat ? 1 : 0,push_important_enabled:saved.important ? 1 : 0,push_orders_enabled:saved.orders ? 1 : 0,push_order_status_ids_json:JSON.stringify(saved.orderStatusIds)};
    }
  }

  // For customer chat subscriptions keep one active endpoint per browser profile.
  // This prevents duplicate notifications when stale endpoints remain valid.
  if (actor === "in" && normalizedUserAgent) {
    await queryable.query(
      `DELETE FROM chat_push_subscriptions
        WHERE tenant_id = ? AND client_id = ? AND actor = 'in'
          AND user_agent = ? AND endpoint_hash <> ?`,
      [Number(tenantId), Number(clientId), normalizedUserAgent, endpointHash]
    );
  }
  if (actor === "in") {
    await queryable.query(
      `DELETE FROM chat_push_subscriptions
        WHERE tenant_id = ? AND actor = 'in'
          AND endpoint_hash = ? AND client_id <> ?`,
      [Number(tenantId), endpointHash, Number(clientId)]
    );
  }

  await queryable.query(
    `INSERT INTO chat_push_subscriptions
      (tenant_id, store_id, client_id, actor, endpoint_hash, endpoint, p256dh, auth, user_agent,
       push_chat_enabled, push_important_enabled, push_orders_enabled, push_order_status_ids_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      store_id = VALUES(store_id),
      client_id = VALUES(client_id),
      actor = VALUES(actor),
      endpoint = VALUES(endpoint),
      p256dh = VALUES(p256dh),
      auth = VALUES(auth),
      user_agent = VALUES(user_agent),
      updated_at = CURRENT_TIMESTAMP(3)`,
    [
      Number(tenantId),
      Number(storeId),
      Number(clientId),
      actor,
      endpointHash,
      endpoint,
      String(subscription.p256dh || ""),
      String(subscription.auth || ""),
      normalizedUserAgent,
      previousPreferences?.push_chat_enabled ?? 1,
      previousPreferences?.push_important_enabled ?? 1,
      previousPreferences?.push_orders_enabled ?? 1,
      previousPreferences?.push_order_status_ids_json ?? null,
    ]
  );
}

async function deletePushSubscriptionByEndpoint(tenantId, endpoint, actorKey = "") {
  await ensurePushSubscriptionsTable();
  const endpointHash = hashPushEndpoint(endpoint);
  const actor = actorKey === "in" || actorKey === "out" ? actorKey : "";
  if (actor) {
    await db.query(
      `DELETE FROM chat_push_subscriptions
        WHERE tenant_id = ? AND endpoint_hash = ? AND actor = ?`,
      [Number(tenantId), endpointHash, actor]
    );
    return;
  }
  await db.query(
    `DELETE FROM chat_push_subscriptions
      WHERE tenant_id = ? AND endpoint_hash = ?`,
    [Number(tenantId), endpointHash]
  );
}

async function deletePushSubscriptionsByIds(ids) {
  const list = (Array.isArray(ids) ? ids : [])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0);
  if (!list.length) return;
  await db.query(
    `DELETE FROM chat_push_subscriptions
      WHERE id IN (${list.map(() => "?").join(",")})`,
    list
  );
}

async function deletePushSubscriptionsForThread(tenantId, clientId) {
  await ensurePushSubscriptionsTable();
  await db.query(
    `DELETE FROM chat_push_subscriptions
      WHERE tenant_id = ? AND client_id = ?`,
    [Number(tenantId), Number(clientId)]
  );
}

async function reassignPushSubscriptionsForMergedThread(conn, tenantId, fromClientId, toClientId) {
  await ensurePushSubscriptionsTable();
  const fromId = normalizeClientId(fromClientId);
  const toId = normalizeClientId(toClientId);
  if (!fromId || !toId || fromId === toId) return;

  await queryWithTransientRetry(
    conn,
    `DELETE src
       FROM chat_push_subscriptions src
       JOIN chat_push_subscriptions dst
         ON dst.tenant_id = src.tenant_id
        AND dst.actor = src.actor
        AND dst.client_id = ?
        AND dst.endpoint_hash = src.endpoint_hash
      WHERE src.tenant_id = ?
        AND src.client_id = ?`,
    [Number(toId), Number(tenantId), Number(fromId)]
  );

  await queryWithTransientRetry(
    conn,
    `UPDATE chat_push_subscriptions
        SET client_id = ?,
            updated_at = CURRENT_TIMESTAMP(3)
      WHERE tenant_id = ?
        AND client_id = ?`,
    [Number(toId), Number(tenantId), Number(fromId)]
  );
}

async function deletePushSubscriptionsForThreads(tenantId, clientIds) {
  await ensurePushSubscriptionsTable();
  const ids = (Array.isArray(clientIds) ? clientIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0);
  if (!ids.length) return;
  await db.query(
    `DELETE FROM chat_push_subscriptions
      WHERE tenant_id = ? AND client_id IN (${ids.map(() => "?").join(",")})`,
    [Number(tenantId), ...ids]
  );
}

async function deleteAdminPushSubscriptionsForTenant(tenantId) {
  await ensurePushSubscriptionsTable();
  await db.query(
    `DELETE FROM chat_push_subscriptions
      WHERE tenant_id = ? AND actor = 'out'`,
    [Number(tenantId)]
  );
}

async function listPushSubscriptionsForThread(tenantId, clientId, actorKey) {
  await ensurePushSubscriptionsTable();
  const actor = actorKey === "in" ? "in" : "out";
  let rows = [];
  if (actor === "out") {
    const [outRows] = await db.query(
      `SELECT id, endpoint, p256dh, auth
         FROM chat_push_subscriptions
        WHERE tenant_id = ? AND actor = 'out' AND (client_id = ? OR client_id = 0)`,
      [Number(tenantId), Number(clientId)]
    );
    rows = outRows;
  } else {
    const [inRows] = await db.query(
      `SELECT id, endpoint, p256dh, auth
         FROM chat_push_subscriptions
        WHERE tenant_id = ? AND client_id = ? AND actor = 'in' AND push_chat_enabled = 1
          AND (EXISTS (SELECT 1 FROM cust_customer_sessions s
                WHERE s.id=chat_push_subscriptions.customer_session_id AND s.tenant_id=chat_push_subscriptions.tenant_id
                AND s.customer_id=chat_push_subscriptions.client_id AND s.auth_strength='strong'
                AND s.is_active=1 AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>UTC_TIMESTAMP()))
            OR EXISTS (SELECT 1 FROM chat_visitor_identities v WHERE v.tenant_id=chat_push_subscriptions.tenant_id
                AND v.client_id=chat_push_subscriptions.client_id AND v.claimed_at IS NULL AND (v.expires_at IS NULL OR v.expires_at>UTC_TIMESTAMP(6))))`,
      [Number(tenantId), Number(clientId)]
    );
    rows = inRows;
  }
  return Array.isArray(rows) ? rows : [];
}

function getPushPreviewText(message) {
  const msg = message && typeof message === "object" ? message : {};
  const text = String(msg.text || "").replace(/\s+/g, " ").trim();
  if (text) return text.slice(0, 200);
  const attachment = msg.attachment && typeof msg.attachment === "object" ? msg.attachment : null;
  if (attachment && String(attachment.kind || "").toLowerCase() === "image") return "\u0424\u043e\u0442\u043e";
  return "\u041d\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435";
}

function isAssistantOrSystemMessageId(messageId) {
  const id = String(messageId || "").trim();
  if (!id) return false;
  if (id.indexOf("assistant-auto-") === 0) return true;
  if (/^daily-welcome-\d{4}-\d{2}-\d{2}$/.test(id)) return true;
  if (/^daily-welcome-options-\d{4}-\d{2}-\d{2}$/.test(id)) return true;
  return false;
}

function normalizeMessageDirection(directionRaw, messageId) {
  if (isAssistantOrSystemMessageId(messageId)) return "out";
  return String(directionRaw || "").toLowerCase() === "out" ? "out" : "in";
}

function shouldNotifyPushForPeer(peerActor, message) {
  const actor = peerActor === "in" ? "in" : "out";
  const source = message && typeof message === "object" ? message : {};
  const direction = normalizeMessageDirection(source.direction, source.id);
  const messageId = String(source.id || "").trim();

  // Admin push notifications must include only real client messages.
  if (actor === "out") {
    if (direction !== "in") return false;
    if (isAssistantOrSystemMessageId(messageId)) return false;
  }
  return true;
}

function resolvePushSenderActor(message, fallbackActor) {
  const source = message && typeof message === "object" ? message : null;
  if (source) {
    const direction = normalizeMessageDirection(source.direction, source.id);
    return direction === "in" ? "in" : "out";
  }
  return fallbackActor === "in" ? "in" : "out";
}

async function isIncomingMessageUnansweredByBot(tenantId, clientId, messageId) {
  const safeMessageId = normalizeMessageId(messageId);
  const safeClientId = normalizeClientId(clientId);
  if (!safeMessageId || !safeClientId) return false;
  const typingEntry = getThreadTypingEntry(tenantId, safeClientId);
  const outTyping = typingEntry && typingEntry.out ? typingEntry.out : null;
  if (outTyping?.active === true && Number(outTyping?.expiresAtMs || 0) > Date.now()) {
    return false;
  }

  const [rows] = await db.query(
    `
      SELECT
        id,
        message_id,
        direction,
        is_read
      FROM chat_messages
      WHERE tenant_id = ?
        AND client_id = ?
        AND (
          direction = 'in'
          OR (
            direction = 'out'
            AND (
              message_id LIKE 'assistant-auto-%'
              OR message_id LIKE 'daily-welcome-%'
            )
          )
        )
      ORDER BY id DESC
    `,
    [Number(tenantId), Number(safeClientId)]
  );
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return false;

  let pendingBotReplies = 0;
  for (const row of list) {
    const direction = String(row?.direction || "").toLowerCase();
    const id = String(row?.message_id || "");
    if (direction === "out") {
      pendingBotReplies += 1;
      continue;
    }
    if (direction !== "in") continue;
    const isTarget = id === safeMessageId;
    if (isTarget && Number(row?.is_read || 0) === 1) return false;
    if (pendingBotReplies > 0) {
      pendingBotReplies -= 1;
      if (isTarget) return false;
      continue;
    }
    if (isTarget) return true;
  }
  return false;
}

function waitMs(timeoutMs) {
  const ms = Math.max(0, Math.trunc(Number(timeoutMs) || 0));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shouldNotifyAdminPushForIncoming(tenantId, clientId, messageId) {
  const waitBudget = Math.max(0, Number(CHAT_ADMIN_PUSH_UNANSWERED_DELAY_MS || 0));
  const pollStepMs = 350;
  const startedAt = Date.now();

  while (true) {
    const stillUnanswered = await isIncomingMessageUnansweredByBot(tenantId, clientId, messageId);
    if (!stillUnanswered) return false;

    const elapsed = Date.now() - startedAt;
    const remaining = waitBudget - elapsed;
    if (remaining <= 0) return true;

    await waitMs(Math.min(pollStepMs, remaining));
  }
}

function normalizeTenantPushCompanyTitle(rawValue) {
  return String(rawValue || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

async function resolveTenantPushCompanyTitle(tenantId) {
  const key = String(tenantId || "").trim();
  if (!key) return "\u041a\u043e\u043c\u043f\u0430\u043d\u0438\u044f";

  const now = Date.now();
  const cached = tenantPushCompanyTitleCache.get(key);
  if (cached && cached.expiresAt > now && cached.title) return cached.title;

  let title = "";
  try {
    const [rows] = await db.query(
      `SELECT site_name, name
         FROM ten_tenants
        WHERE id = ?
        LIMIT 1`,
      [Number(key)]
    );
    const row = Array.isArray(rows) && rows.length ? rows[0] : null;
    title = normalizeTenantPushCompanyTitle(
      (row && (row.site_name || row.name)) || ""
    );
  } catch (err) {
    const code = String(err && err.code || "");
    if (code !== "ER_BAD_FIELD_ERROR") {
      console.error("resolveTenantPushCompanyTitle failed:", err && err.message ? err.message : err);
    } else {
      try {
        const [rows] = await db.query(
          `SELECT name
             FROM ten_tenants
            WHERE id = ?
            LIMIT 1`,
          [Number(key)]
        );
        const row = Array.isArray(rows) && rows.length ? rows[0] : null;
        title = normalizeTenantPushCompanyTitle(row ? row.name : "");
      } catch (nestedErr) {
        console.error(
          "resolveTenantPushCompanyTitle fallback failed:",
          nestedErr && nestedErr.message ? nestedErr.message : nestedErr
        );
      }
    }
  }

  if (!title) title = "\u041a\u043e\u043c\u043f\u0430\u043d\u0438\u044f";
  tenantPushCompanyTitleCache.set(key, {
    title,
    expiresAt: now + CHAT_PUSH_COMPANY_TITLE_CACHE_TTL_MS,
  });
  return title;
}

async function sendPushToSubscriptions(subscriptions, payload, {strictErrors=false,report}={}) {
  let deliveryUncertain=false;
  const rows = Array.isArray(subscriptions) ? subscriptions : [];
  if (!rows.length) return;
  const body = JSON.stringify(payload || {});
  const invalidIds = [];
  const duplicateIds = [];
  const expoRows = [];
  const seenEndpointHashes = new Set();
  const uniqueRows = [];

  for (const row of rows) {
    const endpoint = String(row && row.endpoint || "");
    const id = Number(row && row.id || 0);
    if (endpoint) {
      const endpointHash = hashPushEndpoint(endpoint);
      if (seenEndpointHashes.has(endpointHash)) {
        if (id > 0) duplicateIds.push(id);
        continue;
      }
      seenEndpointHashes.add(endpointHash);
    }
    uniqueRows.push(row);
  }

  if (report) report.total=uniqueRows.length;
  function recordPushFailure(provider, code, count=1) {
    if (!report) return;
    const key=provider+'_'+String(code || 'UNKNOWN').replace(/[^a-zA-Z0-9_]/g,'').slice(0,60);
    report.errors[key]=(report.errors[key] || 0)+count;
  }

  for (const row of uniqueRows) {
    const endpoint = String(row && row.endpoint || "");
    const p256dh = String(row && row.p256dh || "");
    const auth = String(row && row.auth || "");
    const id = Number(row && row.id || 0);
    const isExpoToken = /^ExponentPushToken\[.+\]$/i.test(endpoint) || /^ExpoPushToken\[.+\]$/i.test(endpoint);
    if (isExpoToken) {
      expoRows.push({ row, id, endpoint });
      continue;
    }
    if (!endpoint || !p256dh || !auth) {
      recordPushFailure('WEB','INVALID_SUBSCRIPTION');
      if (id > 0) invalidIds.push(id);
      continue;
    }
    if (!webPushEnabled) {
      recordPushFailure('WEB','VAPID_DISABLED');
      if(strictErrors && payload?.type==='important_message')deliveryUncertain=true;
      continue;
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      const send=()=>webPush.sendNotification(
        { endpoint, keys: { p256dh, auth } },
        body,
        { TTL: 120, urgency: "high",...(strictErrors?{timeout:10000}:{}) }
      );
      try {
        await send();
      } catch (error) {
        // Only retry failures before the provider could receive the request.
        if (!report || !(error.code==='EAI_AGAIN' || (error.syscall==='connect' && ['ETIMEDOUT','ENETUNREACH','EHOSTUNREACH'].includes(error.code)))) throw error;
        await send();
      }
      if(report)report.accepted++;
    } catch (err) {
      const statusCode = Number(err && (err.statusCode || err.status_code) || 0);
      let reason=statusCode || err.code || (err.message==='Socket timeout'?'TIMEOUT':err.name);
      if (report && statusCode===403) {
        const response=String(err.body || '').slice(0,2048);
        if (/VapidPkHashMismatch|VapidKeyMismatch|applicationServerKey|credentials.*(do not|does not|don't|doesn't) (correspond|match)|sender.?id.?mismatch/i.test(response)) reason='403_KEY_MISMATCH';
        else if (/BadJwtToken|ExpiredProviderToken|InvalidProviderToken|vapid|jwt/i.test(response)) reason='403_AUTH';
        else if (/request blocked|access denied|<html/i.test(response)) reason='403_BLOCKED';
        console.warn('PROMO_PUSH_FORBIDDEN',{host:new URL(endpoint).hostname,reason});
      }
      recordPushFailure('WEB',reason);
      if ((statusCode === 404 || statusCode === 410) && id > 0) {
        invalidIds.push(id);
      }
      if (statusCode !== 404 && statusCode !== 410) {
        deliveryUncertain=true;
        if(!strictErrors)console.error("web-push send failed:", err && err.message ? err.message : err);
      }
    }
  }

  if (expoRows.length) {
    // Expo duplicates title and body in data. Keep its existing compact promo payload.
    let expoPayload = payload;
    if (payload?.type === 'important_message') {
      expoPayload = { ...payload, body: String(payload.body || '').slice(0, 180) };
      delete expoPayload.image;
    }
    const expoMessages = expoRows.map(({ endpoint }) => ({
      body: String(expoPayload?.body || ""),
      data: expoPayload || {},
      channelId: "chat",
      priority: "high",
      sound: "default",
      title: String(payload?.title || ""),
      to: endpoint,
    }));
    for (let index = 0; index < expoMessages.length; index += 100) {
      const chunk = expoMessages.slice(index, index + 100);
      try {
        // eslint-disable-next-line no-await-in-loop
        const response = await fetch(EXPO_PUSH_ENDPOINT, {
          method: "POST",
          ...(strictErrors?{signal:AbortSignal.timeout(10000)}:{}),
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(chunk.length === 1 ? chunk[0] : chunk),
        });
        const responseText = await response.text().catch(() => "");
        if (!response.ok) {
          recordPushFailure('EXPO',response.status,chunk.length);
          deliveryUncertain=true;
          if(!strictErrors)console.error("expo push send failed:", response.status, responseText);
          continue;
        }
        let responseJson = null;
        try {
          responseJson = responseText ? JSON.parse(responseText) : null;
        } catch {}
        const tickets = Array.isArray(responseJson?.data)
          ? responseJson.data
          : (responseJson?.data ? [responseJson.data] : []);
        if(strictErrors && tickets.length!==chunk.length)deliveryUncertain=true;
        if(tickets.length<chunk.length)recordPushFailure('EXPO','NO_RECEIPT',chunk.length-tickets.length);
        tickets.forEach((ticket, ticketIndex) => {
          const status = String(ticket?.status || "").toLowerCase();
          if (status === 'ok' && report) report.accepted++;
          if (status !== "error") {
            if(status!=='ok')recordPushFailure('EXPO','NO_RECEIPT');
            return;
          }
          const details = ticket?.details && typeof ticket.details === "object" ? ticket.details : {};
          const errorCode = String(details.error || "");
          recordPushFailure('EXPO',errorCode);
          const row = expoRows[index + ticketIndex];
          const rowId = Number(row?.id || 0);
          if (errorCode === "DeviceNotRegistered" && rowId > 0) {
            invalidIds.push(rowId);
          }
          if(errorCode!=='DeviceNotRegistered')deliveryUncertain=true;
          if(!strictErrors)console.error("expo push ticket error:", {
            error: errorCode || "UNKNOWN",
            message: String(ticket?.message || ""),
            subscription_id: rowId,
          });
        });
      } catch (err) {
        recordPushFailure('EXPO',err.cause?.code || err.code || err.name,chunk.length);
        deliveryUncertain=true;
        if(!strictErrors)console.error("expo push send failed:", err && err.message ? err.message : err);
      }
    }
  }

  const idsToDelete = Array.from(new Set([...invalidIds, ...duplicateIds]));
  if (idsToDelete.length) {
    await deletePushSubscriptionsByIds(idsToDelete).catch(() => {});
  }
  if(report){
    if(report.accepted<report.total)console.warn('PROMO_PUSH_RESULT',report);
    return report;
  }
  if(strictErrors && deliveryUncertain)throw Object.assign(new Error(),{
    code:payload?.type==='important_message'?'PROMO_PUSH_UNCERTAIN':'ORDER_PAYMENT_PUSH_UNCERTAIN',
  });
}

function normalizePushPreferences(raw, statuses) {
  const source = raw && typeof raw === "object" ? raw : {};
  const availableIds = (Array.isArray(statuses) ? statuses : []).map((row) => Number(row?.id || 0)).filter((id) => id > 0);
  const selectedIds = Array.from(new Set((Array.isArray(source.orderStatusIds) ? source.orderStatusIds : [])
    .map((id) => Number(id)).filter((id) => availableIds.includes(id))));
  return {
    chat: source.chat !== false,
    important: source.important !== false,
    orders: source.orders !== false,
    orderStatusIds: Array.isArray(source.orderStatusIds) ? selectedIds : availableIds,
  };
}

function getCustomerOrderStatusTitle(statusTitle, statusCode) {
  const code = String(statusCode || "").trim().toLowerCase();
  const title = String(statusTitle || "").trim();
  const normalizedTitle = title.toLowerCase();
  if (code === "new" || normalizedTitle === "новые") return "Принят";
  if (normalizedTitle === "готовятся") return "Готовится";
  if (normalizedTitle === "собран") return "Собран";
  if (normalizedTitle === "переданы курьеру" || normalizedTitle === "в пути") return "В пути";
  if (normalizedTitle === "доставлены") return "Доставлен";
  if (normalizedTitle === "отменены") return "Отменён";
  return title;
}

async function listOrderStatuses(tenantId, storeId) {
  const [rows] = await db.query(
    `SELECT id, code, title FROM order_statuses WHERE tenant_id=? AND store_id=? AND is_active=1 ORDER BY sort ASC, id ASC`,
    [Number(tenantId), Number(storeId)]
  );
  return Array.isArray(rows) ? rows.map((row) => ({ id: Number(row.id), code: String(row.code || ""), title: getCustomerOrderStatusTitle(row.title, row.code) })).filter((row) => row.id > 0 && row.title) : [];
}

async function sendOrderStatusPush(tenantId, storeId, order, options={}) {
  const subscription=!!order?.subscription_id;
  // Older release queues may still contain one initial push per delivery.
  if(subscription && (options.initial ? Number(order.subscription_day)!==1 : ['new','preorder'].includes(order.status_code)))return;
  const confirmation=subscription && options.initial;
  if(confirmation){
    const [[delivery]]=await db.query(`SELECT DATE_FORMAT(scheduled_at,'%d.%m в %H:%i') start_label,
        TIME_FORMAT(slot_end,'%H:%i') end_label
      FROM mkt_subscription_deliveries WHERE tenant_id=? AND store_id=? AND subscription_id=? AND order_id=?`,
      [tenantId,storeId,order.subscription_id,order.id]);
    const first=order.pickup_store_id?'Самовывоз':'Первая доставка';
    const time=delivery.start_label+(delivery.end_label?'–'+delivery.end_label:'');
    const due=order.paymentSummary.paymentSatisfied ? 0 : order.total_price;
    order={...order,subscriptionConfirmation:order.subscription_title+' · '+first+' '+time+
      '\nК оплате при получении первого заказа — '+due.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽'};
  }
  await ensurePushSubscriptionsTable();
  const customerId = Number(order?.customer_id || 0);
  const statusId = Number(order?.status_id || 0);
  if (!customerId || !statusId) return;
  const [rows] = await db.query(
    `SELECT id, endpoint, p256dh, auth FROM chat_push_subscriptions
      WHERE tenant_id=? AND store_id=? AND client_id=? AND actor='in' AND push_orders_enabled=1
        AND (push_order_status_ids_json IS NULL OR JSON_CONTAINS(push_order_status_ids_json, CAST(? AS JSON)))`,
    [Number(tenantId), Number(storeId), customerId, String(statusId)]
  );
  const [statusRows] = await db.query(
    `SELECT COALESCE(NULLIF(TRIM(customer_progress_title), ''), title) AS customer_title
       FROM order_statuses
      WHERE tenant_id=? AND store_id=? AND id=?
      LIMIT 1`,
    [Number(tenantId), Number(storeId), statusId]
  );
  const orderNumber = String(order?.id || "").trim();
  const statusTitle = String(statusRows[0]?.customer_title || getCustomerOrderStatusTitle(order?.status_title, order?.status_code)).trim();
  const statusText = statusTitle
    ? statusTitle.charAt(0).toLocaleLowerCase("ru-RU") + statusTitle.slice(1)
    : "обновлён";
  const messengerDelivery = Promise.all(['telegramNotifications','maxNotifications'].map(moduleName =>
    require('./'+moduleName).sendCustomerOrderStatus(tenantId,storeId,order,{db}).catch(error=>{
      console.error('CUSTOMER_MESSENGER_STATUS_FAILED:',moduleName,/^[A-Z0-9_]+$/.test(String(error.code))?error.code:'DELIVERY_ERROR');
    })));
  await Promise.all([messengerDelivery, sendPushToSubscriptions(rows, confirmation ? {
    type:'subscription_created',tenant_id:Number(tenantId),store_id:Number(storeId),
    tag:'subscription-'+tenantId+'-'+order.subscription_id,url:'/shop?open_subscription=1',
    title:'Подписка оформлена',body:order.subscriptionConfirmation
  } : Object.assign({
    type: "order_status",
    tenant_id: Number(tenantId),
    store_id: Number(storeId),
    order_id: Number(order?.id || 0),
    title: "Статус заказа обновлён",
    body: `Ваш заказ №${orderNumber} ${statusText}.`,
  }, {
    title: `\u0412\u0430\u0448 \u0437\u0430\u043a\u0430\u0437 \u2116${orderNumber} ${statusText}.`,
    body: "",
  }),options)]);
}

async function notifyPushPeerAboutMessage(tenantId, clientId, senderActor, message) {
  const peerActor = senderActor === "in" ? "out" : "in";
  if (peerActor === "in") {
    const chatEnabled = await isTenantChatWidgetEnabled(tenantId);
    if (!chatEnabled) return;
  }
  if (!shouldNotifyPushForPeer(peerActor, message)) return;
  if (peerActor === "out") {
    const incomingMessageId = String(message && message.id || "").trim();
    if (!incomingMessageId) return;
    const shouldNotify = await shouldNotifyAdminPushForIncoming(tenantId, clientId, incomingMessageId);
    if (!shouldNotify) return;
  }
  const subscriptions = await listPushSubscriptionsForThread(tenantId, clientId, peerActor);
  if (!subscriptions.length) return;
  const messageIdRaw = String(message && message.id ? message.id : "").trim();
  const safeMessageId = messageIdRaw.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 80);
  const tagSuffix = safeMessageId || String(Date.now());
  const preview = getPushPreviewText(message);
  const title = peerActor === "in"
    ? await resolveTenantPushCompanyTitle(tenantId)
    : "\u041d\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435 \u043e\u0442 \u043a\u043b\u0438\u0435\u043d\u0442\u0430";
  const url = peerActor === "in" ? "/shop" : "/dashboard/chat";
  await sendPushToSubscriptions(subscriptions, {
    type: "chat_message",
    tenant_id: Number(tenantId),
    client_id: Number(clientId),
    message_id: messageIdRaw.slice(0, 120),
    peer_actor: peerActor,
    open_chat: true,
    title,
    body: preview,
    url,
    tag: `chat-${tenantId}-${clientId}-${peerActor}-${tagSuffix}`,
  });
}

function normalizeTenantChatWidgetEnabled(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === "") return true;
  if (rawValue === false || rawValue === 0) return false;
  const normalized = String(rawValue).trim().toLowerCase();
  if (!normalized) return true;
  if (normalized === "0" || normalized === "false" || normalized === "off" || normalized === "no") return false;
  if (normalized === "1" || normalized === "true" || normalized === "on" || normalized === "yes") return true;
  const numeric = Number(normalized);
  if (Number.isFinite(numeric)) return numeric !== 0;
  return true;
}

function normalizeTenantThreadTtlDays(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === "") return null;
  const n = Number(rawValue);
  if (!Number.isFinite(n)) return null;
  const whole = Math.trunc(n);
  if (whole <= 0) return null;
  if (whole > 365) return 365;
  return whole;
}

async function isTenantChatWidgetEnabled(tenantId) {
  const key = String(tenantId || "").trim();
  if (!key) return true;

  const cached = tenantChatWidgetState.get(key);
  const now = Date.now();
  if (
    cached
    && cached.loaded === true
    && cached.fetchedAt > 0
    && (now - cached.fetchedAt) < CHAT_WIDGET_STATE_TTL_MS
  ) {
    return cached.enabled !== false;
  }
  if (cached && cached.loadingPromise) {
    return cached.loadingPromise;
  }

  const entry = cached || {
    loaded: false,
    enabled: true,
    fetchedAt: 0,
    loadingPromise: null,
  };

  entry.loadingPromise = (async () => {
    try {
      const [rows] = await db.query(
        `SELECT chat_widget_enabled
           FROM ten_tenants
          WHERE id = ?
          LIMIT 1`,
        [Number(key)]
      );
      const row = Array.isArray(rows) && rows.length ? rows[0] : null;
      const enabled = normalizeTenantChatWidgetEnabled(row ? row.chat_widget_enabled : undefined);
      entry.loaded = true;
      entry.enabled = enabled;
      entry.fetchedAt = Date.now();
      return enabled;
    } catch (err) {
      const code = String(err && err.code || "");
      if (code === "ER_BAD_FIELD_ERROR") {
        entry.loaded = true;
        entry.enabled = true;
        entry.fetchedAt = Date.now();
        return true;
      }
      throw err;
    } finally {
      entry.loadingPromise = null;
    }
  })();

  tenantChatWidgetState.set(key, entry);
  return entry.loadingPromise;
}

function setTenantChatWidgetEnabledCache(tenantId, enabled) {
  const key = String(tenantId || "").trim();
  if (!key) return;
  tenantChatWidgetState.set(key, {
    loaded: true,
    enabled: enabled !== false,
    fetchedAt: Date.now(),
    loadingPromise: null,
  });
}

function closeTenantSseSubscriber(subscriber) {
  if (!subscriber) return;
  try {
    writeSseEvent(subscriber.res, "disabled", { disabled: true, error: "CHAT_DISABLED" });
  } catch {}
  stopSseHeartbeat(subscriber);
  try { subscriber.res.end(); } catch {}
}

function disconnectTenantChatRuntime(tenantId) {
  const tenantKey = getTenantKey(tenantId);
  if (!tenantKey) return;

  for (const [key, set] of threadWaiters.entries()) {
    if (!String(key || "").startsWith(`${tenantKey}:`)) continue;
    Array.from(set || []).forEach((resolve) => {
      try {
        resolve({
          timeout: true,
          disabled: true,
          updatedAt: "",
          messageChanged: false,
          typingChanged: false,
        });
      } catch {}
    });
    threadWaiters.delete(key);
  }

  const tenantWaitSet = tenantWaiters.get(tenantKey);
  if (tenantWaitSet && tenantWaitSet.size) {
    Array.from(tenantWaitSet).forEach((resolve) => {
      try {
        resolve({
          timeout: true,
          disabled: true,
          updatedAt: "",
          revision: 0,
        });
      } catch {}
    });
    tenantWaiters.delete(tenantKey);
  }

  const tenantUnreadWaitSet = tenantUnreadWaiters.get(tenantKey);
  if (tenantUnreadWaitSet && tenantUnreadWaitSet.size) {
    Array.from(tenantUnreadWaitSet).forEach((resolve) => {
      try {
        resolve({
          timeout: true,
          disabled: true,
          total: 0,
          updatedAt: "",
          revision: 0,
        });
      } catch {}
    });
    tenantUnreadWaiters.delete(tenantKey);
  }

  for (const [key, set] of threadSseSubscribers.entries()) {
    if (!String(key || "").startsWith(`${tenantKey}:`)) continue;
    Array.from(set || []).forEach((subscriber) => {
      closeTenantSseSubscriber(subscriber);
    });
    threadSseSubscribers.delete(key);
  }

  const tenantSummarySseSet = tenantSseSubscribers.get(tenantKey);
  if (tenantSummarySseSet && tenantSummarySseSet.size) {
    Array.from(tenantSummarySseSet).forEach((subscriber) => {
      closeTenantSseSubscriber(subscriber);
    });
    tenantSseSubscribers.delete(tenantKey);
  }

  for (const [key, set] of unreadSseSubscribers.entries()) {
    if (key !== `out:${tenantKey}` && !String(key || "").startsWith(`in:${tenantKey}:`)) continue;
    Array.from(set || []).forEach((subscriber) => {
      closeTenantSseSubscriber(subscriber);
    });
    unreadSseSubscribers.delete(key);
  }

  for (const [key, timer] of clientUnreadRefreshState.entries()) {
    if (!String(key || "").startsWith(`${tenantKey}:`)) continue;
    clearTimeout(timer);
    clientUnreadRefreshState.delete(key);
  }

  tenantChangeState.delete(tenantKey);
  const tenantUnreadEntry = tenantUnreadState.get(tenantKey);
  if (tenantUnreadEntry && tenantUnreadEntry.refreshTimer) {
    clearTimeout(tenantUnreadEntry.refreshTimer);
  }
  tenantUnreadState.delete(tenantKey);
  tenantPushCompanyTitleCache.delete(tenantKey);
  guestThreadCleanupState.delete(tenantKey);

  for (const key of Array.from(threadTypingState.keys())) {
    if (String(key || "").startsWith(`${tenantKey}:`)) {
      threadTypingState.delete(key);
    }
  }
  for (const [timerKey, timer] of Array.from(threadTypingExpireTimers.entries())) {
    if (!String(timerKey || "").startsWith(`${tenantKey}:`)) continue;
    try { clearTimeout(timer); } catch {}
    threadTypingExpireTimers.delete(timerKey);
  }
  for (const coalesceKey of Array.from(threadTypingCoalesceState.keys())) {
    if (!String(coalesceKey || "").startsWith(`${tenantKey}:`)) continue;
    threadTypingCoalesceState.delete(coalesceKey);
  }
}

async function handleTenantChatWidgetStateChange(tenantId, enabled) {
  setTenantChatWidgetEnabledCache(tenantId, enabled);
  if (enabled !== false) return;
  disconnectTenantChatRuntime(tenantId);
  await deleteAdminPushSubscriptionsForTenant(tenantId).catch((err) => {
    console.error("chat-temp tenant push cleanup error:", err);
  });
}

function getTenantId(req) {
  const fromHeader = Number(req.headers["x-tenant-id"]);
  if (Number.isFinite(fromHeader) && fromHeader > 0) return String(Math.trunc(fromHeader));
  const fromQuery = Number(req.query.tenant_id);
  if (Number.isFinite(fromQuery) && fromQuery > 0) return String(Math.trunc(fromQuery));
  return "1";
}

function normalizeClientId(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(Math.trunc(n));
}

const CHAT_VISITOR_COOKIE = "chat_visitor";
const VISITOR_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;

function visitorCredential(req) {
  const native = req.headers["x-chat-client"] === "native";
  const token = String(native ? req.headers["x-chat-visitor"] || "" : req.cookies?.[CHAT_VISITOR_COOKIE] || "");
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : "";
}

function visitorHash(token) {
  return crypto.createHash("sha256").update(token).digest();
}

async function readVisitor(conn, tenantId, token, lock = false, allowRevokedGuest = false) {
  if (!token) return null;
  const [[visitor]] = await conn.query(`SELECT * FROM chat_visitor_identities
    WHERE tenant_id=? AND token_hash=? AND session_deleted_at IS NULL AND session_completed_at IS NULL
      AND (expires_at IS NULL OR expires_at>UTC_TIMESTAMP(6))
      AND (${allowRevokedGuest?'1=1':'0=1'} OR claimed_at IS NOT NULL OR guest_session_hash IS NULL OR EXISTS (SELECT 1 FROM cust_guest_sessions g
        WHERE g.tenant_id=chat_visitor_identities.tenant_id AND g.token_hash=chat_visitor_identities.guest_session_hash
          AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>UTC_TIMESTAMP(6))))${lock ? " FOR UPDATE" : ""}`,
  [tenantId,visitorHash(token)]);
  return visitor || null;
}

async function reserveVisitor(tenantId) {
  const token=crypto.randomBytes(32).toString("base64url");
  // Disjoint from customer INT IDs and previously generated browser/mobile IDs.
  for(let attempt=0;attempt<3;attempt++){
    const clientId=crypto.randomInt(100_000_000_000_000,200_000_000_000_000);
    try{
      await db.query(`INSERT INTO chat_visitor_identities (tenant_id,token_hash,client_id,expires_at,is_client_chat)
        VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 400 DAY),0)`,[tenantId,visitorHash(token),clientId]);
      return {token,clientId:String(clientId)};
    }catch(error){if(error.code!=="ER_DUP_ENTRY")throw error;}
  }
  throw new Error("CHAT_VISITOR_ID_COLLISION");
}

async function expireVisitorConnection(conn,tenantId,clientId){
  return guestSessions.complete(conn,tenantId,clientId);
}

async function bindGuestChatForAuthorization(conn,tenantId,guestSessionHash,req){
  const visitor=await readVisitor(conn,tenantId,visitorCredential(req),true);
  if(!visitor || visitor.claimed_at)return;
  if(visitor.guest_session_hash && !Buffer.from(visitor.guest_session_hash).equals(Buffer.from(guestSessionHash)))return;
  await conn.query(`UPDATE chat_visitor_identities SET guest_session_hash=?,is_client_chat=1
    WHERE tenant_id=? AND client_id=? AND claimed_at IS NULL`,[guestSessionHash,tenantId,visitor.client_id]);
  if(visitor.session_started_at)await guestSessions.start(conn,tenantId,visitor.client_id);
}

async function customerChatOwner(req, conn=db, lock=false) {
  const tenantId=getTenantId(req);
  const token=String(req.headers["x-customer-token"] || "").trim();
  if(token && !token.startsWith("g_")){
    const session=await resolveStrongChatSession(tenantId,token,conn,lock);
    return session ? {id:String(session.customer_id),isVisitor:false,sessionId:session.id} : null;
  }
  const visitor=await readVisitor(conn,tenantId,visitorCredential(req),lock);
  return visitor && !visitor.claimed_at ? {id:String(visitor.client_id),isVisitor:true} : null;
}

async function lockCustomerChatOwner(req, conn) {
  if(!req.customerChatRequest){
    const source=normalizeClientId(req.params?.clientId);
    if(!source)return null;
    const [[visitor]]=await conn.query('SELECT claimed_customer_id,claimed_at FROM chat_visitor_identities WHERE tenant_id=? AND client_id=? FOR UPDATE',[getTenantId(req),source]);
    if(visitor?.claimed_at && visitor.claimed_customer_id){req.chatMutationSourceId=source;return String(visitor.claimed_customer_id);}
    if(!req.path.endsWith('/read')){
      await guestSessions.assertWritable(conn,getTenantId(req),source);
    }
    return source;
  }
  const owner=await customerChatOwner(req,conn,true);
  if(!owner || owner.id!==req.chatOwner.id){
    throw Object.assign(new Error("CHAT_IDENTITY_CHANGED"),{status:409});
  }
  if(owner.isVisitor)await guestSessions.assertWritable(conn,getTenantId(req),owner.id);
  return owner.id;
}

async function canonicalMutationMessageId(req,conn,tenantId,clientId,messageId){
  if(!req.chatMutationSourceId)return messageId;
  const [[message]]=await conn.query(`SELECT message_id FROM chat_messages WHERE tenant_id=? AND client_id=?
    AND source_client_id=? AND source_message_id=? LIMIT 1`,[tenantId,clientId,req.chatMutationSourceId,messageId]);
  return message?.message_id || messageId;
}

async function requireCurrentChatOwner(req,res) {
  if(!req.customerChatRequest)return true;
  const owner=await customerChatOwner(req);
  if(owner && owner.id===req.chatOwner.id)return true;
  res.status(401).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
  return false;
}

async function resolveStrongChatSession(tenantId, token, conn=db, lock=false) {
  const [[session]]=await conn.query(`SELECT s.id,s.customer_id,c.phone,s.store_id session_store_id,
    (SELECT r.mini_app_context FROM auth_browser_requests r WHERE r.tenant_id=s.tenant_id
      AND r.result_session_id=s.id AND r.mini_app_context IS NOT NULL LIMIT 1) mini_app_context
    FROM cust_customer_sessions s
    JOIN cust_customers c ON c.tenant_id=s.tenant_id AND c.id=s.customer_id AND c.is_active=1
    WHERE s.tenant_id=? AND s.token=? AND s.auth_strength='strong' AND s.is_active=1 AND s.revoked_at IS NULL
      AND (s.expires_at IS NULL OR s.expires_at>UTC_TIMESTAMP())
    LIMIT 1${lock?' FOR UPDATE':''}`,[tenantId,token]);
  if (session?.mini_app_context && !await require('./helpers/miniAppAuth').validSession(conn,tenantId,session)) return null;
  if (String(token).startsWith('ma_') && !session?.mini_app_context) return null;
  return session || null;
}

async function resolveCustomerClientIdByToken(tenantId, customerToken) {
  const token = String(customerToken || "").trim();
  if (!token) return null;
  const [rows] = await db.query(
    `SELECT c.id AS customer_id,s.store_id session_store_id,
       (SELECT r.mini_app_context FROM auth_browser_requests r WHERE r.tenant_id=s.tenant_id
         AND r.result_session_id=s.id AND r.mini_app_context IS NOT NULL LIMIT 1) mini_app_context
       FROM cust_customer_sessions s
       JOIN cust_customers c
         ON c.tenant_id = s.tenant_id
        AND c.id = s.customer_id
      WHERE s.tenant_id = ?
        AND s.token = ?
        AND s.is_active = 1
        AND s.revoked_at IS NULL
        AND (s.expires_at IS NULL OR s.expires_at>UTC_TIMESTAMP())
        AND c.is_active = 1
      LIMIT 1`,
    [Number(tenantId), token]
  );
  const customerId = normalizeClientId(rows?.[0]?.customer_id);
  if (token.startsWith('ma_') && !rows[0]?.mini_app_context) return null;
  if (rows[0]?.mini_app_context && !await require('./helpers/miniAppAuth').validSession(db,tenantId,rows[0])) return null;
  return customerId || null;
}

async function resolveIncomingActorClientId(req, tenantId) {
  if(req.customerChatRequest)return req.chatOwner?.id || null;
  const explicitClientId = normalizeClientId(req.query.client_id ?? req.query.clientId ?? "");
  const customerToken = String(req.headers["x-customer-token"] || "").trim();
  if (!customerToken) return explicitClientId;
  try {
    const customerClientId = await resolveCustomerClientIdByToken(tenantId, customerToken);
    return customerClientId || explicitClientId;
  } catch {
    return explicitClientId;
  }
}

function normalizePushClientId(value, actorKey) {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return actorKey === "out" ? "0" : null;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const id = Math.trunc(n);
  if (id > 0) return String(id);
  if (id === 0 && actorKey === "out") return "0";
  return null;
}

function parsePositiveInt(value, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.trunc(fallback);
  const whole = Math.trunc(n);
  if (whole < min) return Math.trunc(fallback);
  if (whole > max) return Math.trunc(max);
  return whole;
}

const CHAT_RETENTION_CANDIDATES = `
  FROM chat_threads t
  JOIN ten_tenants tenant ON tenant.id=t.tenant_id
  LEFT JOIN chat_visitor_identities v ON v.tenant_id=t.tenant_id AND v.client_id=t.client_id
  WHERE t.tenant_id=? AND v.claimed_at IS NULL AND v.session_deleted_at IS NULL
    AND v.session_completed_at IS NOT NULL AND tenant.chat_guest_thread_ttl_days>0
    AND v.session_completed_at<=UTC_TIMESTAMP(6)-INTERVAL tenant.chat_guest_thread_ttl_days DAY`;

function chatAttachmentFile(url) {
  const match = String(url || "").match(/^\/(static\/)?uploads\/chat\/([1-9][0-9]*\/[1-9][0-9]*\/\d{4}\/(?:0[1-9]|1[0-2])\/[0-9]+_[a-f0-9]{10}\.(?:webp|png|gif|avif|jpe?g))$/);
  if (!match) return null;
  const resource = "/" + (match[1] || "") + "uploads/chat/" + match[2];
  return {resource, relative:match[2], absolute:path.join(__dirname,"..",resource.slice(1))};
}

async function lockLocalAttachment(conn, tenantId, attachment) {
  const file = chatAttachmentFile(attachment?.url);
  if (!file || !file.relative.startsWith(String(tenantId)+"/")) return;
  await conn.query("SELECT path FROM chat_attachment_gc WHERE tenant_id=? AND path=? FOR UPDATE", [tenantId,file.resource]);
  if (!fs.existsSync(file.absolute)) throw new Error("CHAT_ATTACHMENT_MISSING");
}

async function cleanExpiredChatFiles(tenantId) {
  const [jobs] = await db.query("SELECT path FROM chat_attachment_gc WHERE tenant_id=? LIMIT ?", [tenantId,CHAT_GUEST_THREAD_CLEANUP_BATCH_LIMIT]);
  for (const job of jobs) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [[queued]] = await conn.query("SELECT path FROM chat_attachment_gc WHERE tenant_id=? AND path=? FOR UPDATE", [tenantId,job.path]);
      if (queued) {
        const file = chatAttachmentFile(queued.path);
        const [[reference]] = await conn.query(`SELECT 1 FROM chat_messages
          WHERE RIGHT(JSON_UNQUOTE(JSON_EXTRACT(attachment_json,'$.url')),CHAR_LENGTH(?))=? LIMIT 1`,
        [queued.path,queued.path]);
        if (!reference && file?.relative.startsWith(String(tenantId)+"/")) {
          try { await fs.promises.unlink(file.absolute); }
          catch (error) { if (error.code !== "ENOENT") throw error; }
        }
        await conn.query("DELETE FROM chat_attachment_gc WHERE tenant_id=? AND path=?", [tenantId,job.path]);
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      console.error("chat-temp file retention error:", error.code || error.name);
    } finally { conn.release(); }
  }
}

async function deleteCompletedGuestThread(tenantId,clientId,automatic=false) {
  await ensureHiddenMessagesTable();
  await ensurePushSubscriptionsTable();
    const conn = await db.getConnection();
    let deleted = false;
    try {
      await conn.beginTransaction();
      await guestSessions.assertDeletable(conn,tenantId,clientId,automatic);
      const [[live]] = await conn.query(
        'SELECT client_id FROM chat_threads WHERE tenant_id=? AND client_id=? FOR UPDATE', [tenantId,clientId]);
      if (live) {
        const [attachments] = await conn.query("SELECT attachment_json FROM chat_messages WHERE tenant_id=? AND client_id=? AND attachment_json IS NOT NULL", [tenantId,clientId]);
        const files = [...new Set(attachments.map(row => chatAttachmentFile(parseJsonObject(row.attachment_json)?.url)?.resource).filter(Boolean))].sort();
        for (const file of files) {
          await conn.query("INSERT IGNORE INTO chat_attachment_gc(tenant_id,path) VALUES (?,?)", [tenantId,file]);
        }
        for (const table of ["chat_message_hidden", "chat_messages", "chat_push_subscriptions", "chat_threads"]) {
          await conn.query(`DELETE FROM ${table} WHERE tenant_id=? AND client_id=?`, [tenantId, clientId]);
        }
        await conn.query(`UPDATE chat_visitor_identities SET session_deleted_at=UTC_TIMESTAMP(6),active_session_id=NULL
          WHERE tenant_id=? AND client_id=?`,[tenantId,clientId]);
        deleted = true;
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    if (deleted) {
      clearThreadTypingState(tenantId, clientId);
      const stamp=new Date().toISOString();
      notifyThreadChange(tenantId, clientId, stamp,{skipTenantChange:true});
      notifyTenantChange(tenantId,stamp,{messageChanged:true,removedClientId:Number(clientId)});
      scheduleTenantUnreadRefresh(tenantId);
    }
  return deleted;
}

async function cleanupExpiredChatThreads(tenantId) {
  await ensurePushSubscriptionsTable();
  const completed=await guestSessions.refreshExpired(db,tenantId);
  for(const id of completed)notifyThreadChange(tenantId,id,new Date().toISOString(),{messageChanged:true});
  const [candidates]=await db.query(`SELECT t.client_id ${CHAT_RETENTION_CANDIDATES}
    ORDER BY v.session_completed_at LIMIT ?`,[tenantId,CHAT_GUEST_THREAD_CLEANUP_BATCH_LIMIT]);
  for(const {client_id:id} of candidates){
    try{await deleteCompletedGuestThread(tenantId,id,true);}
    catch(error){if(error.status!==409)throw error;}
  }
  await cleanExpiredChatFiles(tenantId);
}

function scheduleExpiredGuestThreadsCleanup(tenantId) {
  const key = String(tenantId || "");
  if (!key) return;
  const bucket = guestThreadCleanupState.get(key) || {lastRun: 0, inFlight: false};
  if (bucket.inFlight || Date.now()-bucket.lastRun<CHAT_GUEST_THREAD_CLEANUP_MIN_INTERVAL_MS) return;
  bucket.lastRun = Date.now();
  bucket.inFlight = true;
  guestThreadCleanupState.set(key, bucket);
  void cleanupExpiredChatThreads(tenantId)
    .catch(error => console.error("chat-temp retention error:", error))
    .finally(() => { bucket.inFlight = false; });
}

let guestRetentionTimer=null;
function startGuestRetentionTimer(){
  if(guestRetentionTimer)return;
  let running=false;
  guestRetentionTimer=setInterval(async()=>{
    if(running)return;
    running=true;
    try{
      const [tenants]=await db.query(`SELECT DISTINCT tenant_id FROM chat_visitor_identities
        WHERE claimed_at IS NULL AND session_deleted_at IS NULL AND session_started_at IS NOT NULL
        UNION SELECT DISTINCT tenant_id FROM chat_attachment_gc`);
      for(const tenant of tenants)scheduleExpiredGuestThreadsCleanup(tenant.tenant_id);
    }catch(error){console.error('chat-temp scheduled retention error:',error.code || error.name);}
    finally{running=false;}
  },CHAT_GUEST_THREAD_CLEANUP_MIN_INTERVAL_MS);
  guestRetentionTimer.unref();
}

function parseJsonObject(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function toIsoOrNow(value) {
  const d = new Date(String(value || ""));
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

function toIsoOrEmpty(value) {
  if (!value) return "";
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString();
}

function toDbDateOrNull(value, fallbackNow = false) {
  if (!value && !fallbackNow) return null;
  const d = value ? new Date(String(value)) : new Date();
  if (Number.isNaN(d.getTime())) {
    return fallbackNow ? new Date() : null;
  }
  return d;
}

function sanitizeReply(reply) {
  if (!reply || typeof reply !== "object") return null;
  const id = String(reply.id || "").slice(0, 120);
  if (!id) return null;
  return {
    id,
    sender: String(reply.sender || "").slice(0, 120),
    text: String(reply.text || "").slice(0, 4000),
    ...(reply.story && typeof reply.story==='object'?{story:{
      title:String(reply.story.title || '').slice(0,150),
      sourceType:String(reply.story.sourceType || '').slice(0,32),
      sourceId:String(reply.story.sourceId || '').slice(0,100),
      slideId:String(reply.story.slideId || '').slice(0,80),
      slides:(Array.isArray(reply.story.slides)?reply.story.slides:[]).slice(0,100).filter(slide=>slide && typeof slide==='object').map(slide=>({
        id:String(slide.id || '').slice(0,80),
        image_url:/^\/(?:static\/)?uploads\/[a-zA-Z0-9_./%-]+$/.test(String(slide.image_url || '')) && !String(slide.image_url).includes('..')?String(slide.image_url).slice(0,1000):'',
        description:String(slide.description || '').slice(0,1000),
        show_description:slide.show_description!==false,show_shadow:slide.show_shadow!==false,
        show_button:false,duration_seconds:Math.min(60,Math.max(1,Number(slide.duration_seconds)||5)),
      })).filter(slide=>slide.image_url),
    }}:{}),
  };
}

function sanitizeReactions(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    in: String(source.in || "").slice(0, 20),
    out: String(source.out || "").slice(0, 20),
  };
}

function sanitizeAttachment(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = String(raw.kind || "").toLowerCase();
  if (kind !== "image") return null;

  const dataUrl = String(raw.dataUrl || "");
  const url = String(raw.url || raw.src || "").trim();
  const hasDataUrl = /^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl);
  const hasUrl = /^(?:\/uploads\/chat\/|\/static\/uploads\/chat\/)/i.test(url) || /^https?:\/\//i.test(url);
  if (!hasDataUrl && !hasUrl) return null;
  if (hasDataUrl && dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH) return null;

  const mimeRaw = String(raw.mime || "").toLowerCase();
  const mime = /^image\/[a-z0-9.+-]+$/i.test(mimeRaw) ? mimeRaw : "";

  const width = Number(raw.width);
  const height = Number(raw.height);
  const size = Number(raw.size);

  return {
    kind: "image",
    name: String(raw.name || "").slice(0, 160),
    mime,
    dataUrl: hasDataUrl ? dataUrl : "",
    url: hasUrl ? url : "",
    width: Number.isFinite(width) && width > 0 ? Math.min(10000, Math.round(width)) : 0,
    height: Number.isFinite(height) && height > 0 ? Math.min(10000, Math.round(height)) : 0,
    size: Number.isFinite(size) && size > 0 ? Math.min(50 * 1024 * 1024, Math.round(size)) : 0,
  };
}

function sanitizeOrderCardPhoto(raw) {
  const src = String(raw || "").trim();
  if (!src) return "";
  if (
    /^https?:\/\//i.test(src)
    || /^\//.test(src)
    || /^data:image\/[a-z0-9.+-]+;base64,/i.test(src)
  ) {
    return src.slice(0, 2048);
  }
  return "";
}

function sanitizeOrderCardItemValue(value, depth = 0) {
  if (depth > 4 || value === null || typeof value === "undefined") return null;
  if (typeof value === "string") return value.slice(0, 500);
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const out = [];
    value.slice(0, depth === 0 ? 60 : 20).forEach((item) => {
      const safeItem = sanitizeOrderCardItemValue(item, depth + 1);
      if (safeItem !== null) out.push(safeItem);
    });
    return out;
  }
  if (typeof value === "object") {
    const out = {};
    Object.keys(value).slice(0, 40).forEach((key) => {
      const safeKey = String(key || "").trim().slice(0, 80);
      if (!safeKey) return;
      const safeValue = sanitizeOrderCardItemValue(value[key], depth + 1);
      if (safeValue !== null) out[safeKey] = safeValue;
    });
    return out;
  }
  return null;
}

function sanitizeOrderCardItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const out = [];
  rawItems.slice(0, 60).forEach((item) => {
    const safeItem = sanitizeOrderCardItemValue(item, 0);
    if (safeItem && typeof safeItem === "object") out.push(safeItem);
  });
  return out;
}

function sanitizeOrderCards(rawCards) {
  if (!Array.isArray(rawCards)) return [];
  const seen = new Set();
  const out = [];

  rawCards.forEach((card) => {
    if (!card || typeof card !== "object" || out.length >= 12) return;
    const id = Number(card.id || card.orderId || card.order_id || 0);
    const safeId = Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0;
    if (!safeId || seen.has(safeId)) return;
    seen.add(safeId);

    const photos = [];
    (Array.isArray(card.photos) ? card.photos : []).slice(0, 8).forEach((photo) => {
      const safePhoto = sanitizeOrderCardPhoto(photo);
      if (safePhoto) photos.push(safePhoto);
    });

    const totalPriceRaw = Number(card.totalPrice ?? card.total_price ?? 0);
    const cutleryQtyRaw = Number(card.cutleryQty ?? card.cutlery_qty ?? 0);
    out.push({
      id: safeId,
      publicId: String(card.publicId || card.public_id || "").slice(0, 120),
      statusTitle: String(card.statusTitle || card.status_title || "").slice(0, 160),
      statusCode: String(card.statusCode || card.status_code || "").slice(0, 80),
      totalPrice: Number.isFinite(totalPriceRaw) ? totalPriceRaw : 0,
      createdAt: toIsoOrEmpty(card.createdAt || card.created_at || ""),
      photos,
      items: sanitizeOrderCardItems(
        Array.isArray(card.items) ? card.items : (Array.isArray(card.orderItems) ? card.orderItems : [])
      ),
      methodTitle: String(card.methodTitle || card.method_title || "").slice(0, 160),
      timeOptionTitle: String(card.timeOptionTitle || card.time_option_title || "").slice(0, 160),
      scheduledAt: toIsoOrEmpty(card.scheduledAt || card.scheduled_at || ""),
      address: String(card.address || "").slice(0, 500),
      cutleryQty: Number.isFinite(cutleryQtyRaw) && cutleryQtyRaw > 0
        ? Math.min(999, Math.trunc(cutleryQtyRaw))
        : 0,
      comment: String(card.comment || "").slice(0, 1000),
    });
  });

  return out;
}

function sanitizeMessage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim().slice(0, 120);
  if (!id) return null;
  if (id.startsWith('history:')) return null; // Administrative projections are never writable messages.

  const direction = normalizeMessageDirection(raw.direction, id);
  const deliveryStatusRaw = String(raw.deliveryStatus || "").toLowerCase();
  const deliveryStatus = ["sent", "delivered", "read"].includes(deliveryStatusRaw)
    ? deliveryStatusRaw
    : "";

  const reactions = sanitizeReactions(raw.reactions);
  const legacyReaction = String(raw.reaction || "").slice(0, 20);
  if (!reactions.in && !reactions.out && legacyReaction) {
    reactions[direction] = legacyReaction;
  }

  return {
    id,
    direction,
    text: String(raw.text || "").slice(0, 5000),
    createdAt: toIsoOrNow(raw.createdAt),
    editedAt: raw.editedAt ? toIsoOrNow(raw.editedAt) : "",
    read: raw.read === true,
    pinned: raw.pinned === true,
    reaction: legacyReaction || reactions[direction] || "",
    reactions,
    replyTo: sanitizeReply(raw.replyTo),
    attachment: sanitizeAttachment(raw.attachment),
    orderCards: sanitizeOrderCards(raw.orderCards),
    deliveryStatus,
    deliveredAt: raw.deliveredAt ? toIsoOrNow(raw.deliveredAt) : "",
    readAt: raw.readAt ? toIsoOrNow(raw.readAt) : "",
  };
}

function sanitizeThread(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];

  for (const item of input) {
    const msg = sanitizeMessage(item);
    if (!msg) continue;
    if (seen.has(msg.id)) continue;
    seen.add(msg.id);
    out.push(msg);
    if (out.length >= MAX_MESSAGES_PER_THREAD) break;
  }

  out.sort((a, b) => {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    return ta - tb;
  });
  return out;
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== "object") return {};
  const rawLastWelcomeDay = String(meta.last_welcome_day || meta.lastWelcomeDay || "").trim();
  const lastWelcomeDay = /^\d{4}-\d{2}-\d{2}$/.test(rawLastWelcomeDay) ? rawLastWelcomeDay : "";
  return {
    name: String(meta.name || "").slice(0, 160),
    phone: String(meta.phone || "").slice(0, 60),
    last_welcome_day: lastWelcomeDay,
  };
}

function sanitizeMetaPatch(meta) {
  const source = meta && typeof meta === "object" ? meta : null;
  if (!source) return {};
  const patch = {};

  if (Object.prototype.hasOwnProperty.call(source, "name")) {
    patch.name = String(source.name || "").slice(0, 160);
  }
  if (Object.prototype.hasOwnProperty.call(source, "phone")) {
    patch.phone = String(source.phone || "").slice(0, 60);
  }
  if (
    Object.prototype.hasOwnProperty.call(source, "last_welcome_day")
    || Object.prototype.hasOwnProperty.call(source, "lastWelcomeDay")
  ) {
    const rawLastWelcomeDay = String(source.last_welcome_day || source.lastWelcomeDay || "").trim();
    patch.last_welcome_day = /^\d{4}-\d{2}-\d{2}$/.test(rawLastWelcomeDay) ? rawLastWelcomeDay : "";
  }

  return patch;
}

function sanitizeMetaFromDbRow(row) {
  if (!row) return {};
  return sanitizeMeta({
    name: row.meta_name,
    phone: row.meta_phone,
    last_welcome_day: row.meta_last_welcome_day,
  });
}

function normalizeMessageId(value) {
  const id = String(value || "").trim().slice(0, 120);
  return id || null;
}

function getThreadKey(tenantId, clientId) {
  const tenant = normalizeClientId(tenantId);
  const client = normalizeClientId(clientId);
  if (!tenant || !client) return "";
  return `${tenant}:${client}`;
}

function getTenantKey(tenantId) {
  const tenant = normalizeClientId(tenantId);
  return tenant || "";
}

function getUnreadStreamKey(tenantId, actorKey, clientId = "") {
  const tenant = getTenantKey(tenantId);
  if (!tenant) return "";
  if (actorKey === "in") {
    const client = normalizeClientId(clientId);
    if (!client) return "";
    return `in:${tenant}:${client}`;
  }
  return `out:${tenant}`;
}

function writeSseEvent(res, event, payload) {
  if (!res || typeof res.write !== "function") return false;
  try {
    res.write(`event: ${String(event || "message")}\n`);
    res.write(`data: ${JSON.stringify(payload || {})}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function writeSseComment(res, comment = "keepalive") {
  if (!res || typeof res.write !== "function") return false;
  try {
    res.write(`: ${String(comment || "keepalive")}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function removeSseSubscriber(store, key, subscriber) {
  if (!store || !key || !subscriber) return;
  const set = store.get(key);
  if (!set || !set.size) return;
  set.delete(subscriber);
  if (!set.size) store.delete(key);
}

function createSseSubscriber(res, eventName, buildPayload) {
  const subscriber = {
    res,
    eventName: String(eventName || "message"),
    buildPayload,
    heartbeatTimer: 0,
  };

  let streamWrites = Promise.resolve();
  subscriber.send = (payload) => {
    if (res.destroyed || res.writableEnded) return false;
    const data = typeof buildPayload === "function" ? buildPayload(payload) : (payload || {});
    streamWrites = streamWrites.then(async () => {
      if (res.destroyed || res.writableEnded) return;
      if (res.locals.checkChatStreamOwner && !await res.locals.checkChatStreamOwner()) return res.end();
      if (res.locals.employeeStreamUser && !await isUserSessionActive(res.locals.employeeStreamUser)) return res.end();
      if (!writeSseEvent(res, subscriber.eventName, data)) res.end();
    }).catch((error) => { console.error('CHAT_STREAM_SESSION_FAILED:', error.code || error.name); res.end(); });
    return true;
  };

  return subscriber;
}

function addSseSubscriber(store, key, subscriber) {
  if (!store || !key || !subscriber) return;
  const set = store.get(key) || new Set();
  set.add(subscriber);
  store.set(key, set);
}

function startSseHeartbeat(subscriber) {
  if (!subscriber || subscriber.heartbeatTimer) return;
  subscriber.heartbeatTimer = setInterval(async () => {
    const res = subscriber.res;
    try {
      if (res.locals.checkChatStreamOwner && !await res.locals.checkChatStreamOwner()) return res.end();
      if (subscriber.refresh && !subscriber.refreshing) {
        subscriber.refreshing = true;
        try { await subscriber.refresh(); } finally { subscriber.refreshing = false; }
      }
      if (!writeSseComment(res, "heartbeat")) res.end();
    } catch (error) {
      console.error("CHAT_STREAM_SESSION_FAILED:", error.code || error.name);
      res.end();
    }
  }, CHAT_SSE_HEARTBEAT_MS);
}

function stopSseHeartbeat(subscriber) {
  if (!subscriber || !subscriber.heartbeatTimer) return;
  clearInterval(subscriber.heartbeatTimer);
  subscriber.heartbeatTimer = 0;
}

function initializeSseResponse(req, res) {
  res.locals.employeeStreamUser = req.user || null;
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();
  if (req?.socket && typeof req.socket.setTimeout === "function") {
    req.socket.setTimeout(0);
  }
  writeSseComment(res, "connected");
}

function emitThreadSseEvent(tenantId, clientId, payload = {}) {
  const key = getThreadKey(tenantId, clientId);
  if (!key) return;
  const set = threadSseSubscribers.get(key);
  if (!set || !set.size) return;

  Array.from(set).forEach((subscriber) => {
    const sent = subscriber.send(payload);
    if (!sent) {
      stopSseHeartbeat(subscriber);
      removeSseSubscriber(threadSseSubscribers, key, subscriber);
    }
  });
}

function emitTenantSseEvent(tenantId, payload = {}) {
  const key = getTenantKey(tenantId);
  if (!key) return;
  const set = tenantSseSubscribers.get(key);
  if (!set || !set.size) return;

  Array.from(set).forEach((subscriber) => {
    const sent = subscriber.send(payload);
    if (!sent) {
      stopSseHeartbeat(subscriber);
      removeSseSubscriber(tenantSseSubscribers, key, subscriber);
    }
  });
}

function emitUnreadSseEvent(tenantId, actorKey, clientId, payload = {}) {
  const key = getUnreadStreamKey(tenantId, actorKey, clientId);
  if (!key) return;
  const set = unreadSseSubscribers.get(key);
  if (!set || !set.size) return;

  Array.from(set).forEach((subscriber) => {
    const sent = subscriber.send(payload);
    if (!sent) {
      stopSseHeartbeat(subscriber);
      removeSseSubscriber(unreadSseSubscribers, key, subscriber);
    }
  });
}

function getTenantChangeEntry(tenantId, create = false) {
  const key = getTenantKey(tenantId);
  if (!key) return null;
  let entry = tenantChangeState.get(key);
  if ((!entry || typeof entry !== "object") && create === true) {
    entry = {
      loaded: false,
      updatedAt: "",
      revision: 0,
      removedClientId: 0,
      mergedFromClientId: 0,
      mergedIntoClientId: 0,
    };
    tenantChangeState.set(key, entry);
  }
  return entry || null;
}

function getSummariesPageCacheKey(tenantId, limit, cursor, query) {
  const tenantKey = getTenantKey(tenantId);
  if (!tenantKey) return "";
  const safeLimit = Math.max(0, Math.trunc(Number(limit) || 0));
  return `${tenantKey}:${safeLimit}:${String(cursor || "")}:${String(query || "")}`;
}

function encodeSummariesCursor(row) {
  const updatedAt = toIsoOrEmpty(row?.updated_at);
  const clientId = normalizeClientId(row?.client_id);
  if (!updatedAt || !clientId) return "";
  return Buffer.from(JSON.stringify({ updatedAt, clientId, ...(row?.has_messages != null ? {hasMessages:Number(row.has_messages)} : {}) }), "utf8").toString("base64url");
}

function decodeSummariesCursor(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (raw.length > 500) throw Object.assign(new Error("INVALID_CURSOR"), { statusCode: 400 });
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const updatedAt = String(parsed?.updatedAt || "").trim();
    const updatedAtDate = new Date(updatedAt);
    const clientId = normalizeClientId(parsed?.clientId);
    if (!updatedAt || Number.isNaN(updatedAtDate.getTime()) || !clientId) throw new Error("invalid");
    if(parsed.hasMessages!==undefined && ![0,1].includes(parsed.hasMessages))throw new Error("invalid");
    return { updatedAt: updatedAtDate, clientId, ...(parsed.hasMessages!==undefined ? {hasMessages:parsed.hasMessages} : {}) };
  } catch {
    throw Object.assign(new Error("INVALID_CURSOR"), { statusCode: 400 });
  }
}

function clearSummariesPageCacheForTenant(tenantId) {
  const tenantKey = getTenantKey(tenantId);
  if (!tenantKey) return;
  const prefix = `${tenantKey}:`;
  Array.from(summariesPageRequestCache.keys()).forEach((cacheKey) => {
    if (String(cacheKey || "").startsWith(prefix)) {
      summariesPageRequestCache.delete(cacheKey);
    }
  });
}

async function ensureTenantChangeEntryLoaded(tenantId) {
  const entry = getTenantChangeEntry(tenantId, true);
  if (!entry) return {
    loaded: true,
    updatedAt: "",
    revision: 0,
    removedClientId: 0,
    mergedFromClientId: 0,
    mergedIntoClientId: 0,
  };
  if (entry.loaded) return entry;

  const updatedAt = await readTenantUpdatedAt(tenantId);
  entry.updatedAt = String(updatedAt || "");
  if (entry.updatedAt && Number(entry.revision || 0) <= 0) {
    entry.revision = 1;
  }
  entry.loaded = true;
  return entry;
}

function touchTenantChange(tenantId, updatedAt = "", options = {}) {
  clearSummariesPageCacheForTenant(tenantId);
  const entry = getTenantChangeEntry(tenantId, true);
  if (!entry) return {
    updatedAt: String(updatedAt || ""),
    revision: 0,
    removedClientId: 0,
    mergedFromClientId: 0,
    mergedIntoClientId: 0,
  };
  const nextUpdatedAt = String(updatedAt || "").trim() || new Date().toISOString();
  const removedClientId = normalizeClientId(options?.removedClientId ?? options?.removed_client_id);
  const mergedFromClientId = normalizeClientId(
    options?.mergedFromClientId
    ?? options?.merged_from_client_id
    ?? removedClientId
  );
  const mergedIntoClientId = normalizeClientId(options?.mergedIntoClientId ?? options?.merged_into_client_id);
  entry.updatedAt = nextUpdatedAt;
  entry.revision = Number(entry.revision || 0) + 1;
  entry.loaded = true;
  entry.removedClientId = removedClientId ? Number(removedClientId) : 0;
  entry.mergedFromClientId = mergedFromClientId ? Number(mergedFromClientId) : 0;
  entry.mergedIntoClientId = mergedIntoClientId ? Number(mergedIntoClientId) : 0;
  return {
    updatedAt: entry.updatedAt,
    revision: entry.revision,
    removedClientId: entry.removedClientId,
    mergedFromClientId: entry.mergedFromClientId,
    mergedIntoClientId: entry.mergedIntoClientId,
  };
}

function getTenantUnreadEntry(tenantId, create = false) {
  const key = getTenantKey(tenantId);
  if (!key) return null;
  let entry = tenantUnreadState.get(key);
  if ((!entry || typeof entry !== "object") && create === true) {
    entry = {
      loaded: false,
      total: 0,
      unreadChatsTotal: 0,
      updatedAt: "",
      revision: 0,
      loadingPromise: null,
      refreshTimer: 0,
    };
    tenantUnreadState.set(key, entry);
  }
  return entry || null;
}

function notifyTenantUnreadChange(tenantId, payload = {}) {
  const key = getTenantKey(tenantId);
  if (!key) return;
  const data = {
    total: Number(payload.total || 0),
    unreadChatsTotal: Number(payload.unreadChatsTotal || 0),
    updatedAt: String(payload.updatedAt || ""),
    revision: Number(payload.revision || 0),
  };
  const set = tenantUnreadWaiters.get(key);
  if (set && set.size) {
    Array.from(set).forEach((resolve) => {
      try { resolve(data); } catch {}
    });
  }
  emitUnreadSseEvent(tenantId, "out", "", {
    changed: true,
    unread_total: data.total,
    total: data.total,
    unread_chats_total: data.unreadChatsTotal,
    updated_at: data.updatedAt,
    revision: data.revision,
    timeout: false,
  });
}

function waitForTenantUnreadChange(tenantId, timeoutMs) {
  const key = getTenantKey(tenantId);
  if (!key) return Promise.resolve({ timeout: true });
  const timeout = Math.min(
    CHAT_LONG_POLL_MAX_TIMEOUT_MS,
    Math.max(CHAT_LONG_POLL_MIN_TIMEOUT_MS, Number(timeoutMs || 0) || 20000)
  );
  return new Promise((resolve) => {
    const waitSet = tenantUnreadWaiters.get(key) || new Set();
    let done = false;
    const complete = (payload) => {
      if (done) return;
      done = true;
      waitSet.delete(complete);
      if (!waitSet.size) tenantUnreadWaiters.delete(key);
      clearTimeout(timer);
      resolve(payload || { timeout: true });
    };
    waitSet.add(complete);
    tenantUnreadWaiters.set(key, waitSet);
    const timer = setTimeout(() => complete({ timeout: true }), timeout);
  });
}

async function readTenantUnreadStats(tenantId) {
  const [rows] = await db.query(
    `SELECT
        COUNT(*) AS total,
        COUNT(DISTINCT client_id) AS unread_chats_total
       FROM chat_messages
      WHERE tenant_id = ?
        AND direction = 'in'
        AND is_read = 0
        AND message_id NOT LIKE 'assistant-auto-%'
        AND message_id NOT LIKE 'daily-welcome-%'`,
    [Number(tenantId)]
  );
  const totalRaw = Number(rows?.[0]?.total || 0);
  const unreadChatsRaw = Number(rows?.[0]?.unread_chats_total || 0);
  const total = Number.isFinite(totalRaw) && totalRaw > 0 ? Math.trunc(totalRaw) : 0;
  const unreadChatsTotal = Number.isFinite(unreadChatsRaw) && unreadChatsRaw > 0
    ? Math.trunc(unreadChatsRaw)
    : 0;
  return { total, unreadChatsTotal };
}

async function readTenantUnansweredUnreadTotal(tenantId) {
  const [rows] = await db.query(
    `
      SELECT
        m.client_id AS client_id,
        COUNT(*) AS total
      FROM chat_messages m
      WHERE m.tenant_id = ?
        AND m.direction = 'in'
        AND m.is_read = 0
        AND m.message_id NOT LIKE 'assistant-auto-%'
        AND m.message_id NOT LIKE 'daily-welcome-%'
        AND NOT EXISTS (
          SELECT 1
          FROM chat_messages r
          WHERE r.tenant_id = m.tenant_id
            AND r.client_id = m.client_id
            AND r.id > m.id
            AND r.direction = 'out'
            AND (
              r.message_id LIKE 'assistant-auto-%'
              OR r.message_id LIKE 'daily-welcome-%'
            )
          LIMIT 1
        )
      GROUP BY m.client_id
    `,
    [Number(tenantId)]
  );
  const nowMs = Date.now();
  let total = 0;
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const clientId = normalizeClientId(row?.client_id);
    if (!clientId) return;
    const typingEntry = getThreadTypingEntry(tenantId, clientId);
    const outTyping = typingEntry && typingEntry.out ? typingEntry.out : null;
    const botTypingActive = outTyping?.active === true && Number(outTyping?.expiresAtMs || 0) > nowMs;
    if (botTypingActive) return;
    const countRaw = Number(row?.total || 0);
    if (!Number.isFinite(countRaw) || countRaw <= 0) return;
    total += Math.trunc(countRaw);
  });
  return total > 0 ? total : 0;
}

function computeUnansweredCountFromRowsDesc(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return 0;
  let pendingBotReplies = 0;
  let unanswered = 0;
  for (const row of list) {
    const direction = String(row?.direction || "").toLowerCase();
    if (direction === "out") {
      pendingBotReplies += 1;
      continue;
    }
    if (direction !== "in") continue;
    if (pendingBotReplies > 0) {
      pendingBotReplies -= 1;
      continue;
    }
    unanswered += 1;
  }
  return unanswered;
}

async function queryUnansweredCountByClient(tenantId, clientIds = []) {
  const safeTenantId = Number(tenantId);
  if (!Number.isFinite(safeTenantId) || safeTenantId <= 0) return new Map();
  const ids = (Array.isArray(clientIds) ? clientIds : [])
    .map((id) => normalizeClientId(id))
    .filter(Boolean);
  const hasClientFilter = ids.length > 0;
  const clientClause = hasClientFilter
    ? ` AND client_id IN (${ids.map(() => "?").join(",")})`
    : "";

  const [rows] = await db.query(
    `
      SELECT
        client_id,
        direction,
        message_id
      FROM chat_messages
      WHERE tenant_id = ?
        AND (
          direction = 'in'
          OR (
            direction = 'out'
            AND (
              message_id LIKE 'assistant-auto-%'
              OR message_id LIKE 'daily-welcome-%'
            )
          )
        )
        ${clientClause}
      ORDER BY client_id ASC, id DESC
    `,
    hasClientFilter
      ? [safeTenantId, ...ids.map((id) => Number(id))]
      : [safeTenantId]
  );

  const byClientRows = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const key = normalizeClientId(row?.client_id);
    if (!key) return;
    const arr = byClientRows.get(key) || [];
    arr.push(row);
    byClientRows.set(key, arr);
  });

  const counts = new Map();
  byClientRows.forEach((clientRows, clientIdKey) => {
    counts.set(clientIdKey, computeUnansweredCountFromRowsDesc(clientRows));
  });
  if (hasClientFilter) {
    ids.forEach((id) => {
      const key = String(id);
      if (!counts.has(key)) counts.set(key, 0);
    });
  }
  return counts;
}

function toUnreadRevision(updatedAt) {
  const ts = new Date(String(updatedAt || "")).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  return Math.trunc(ts);
}

async function readClientUnreadSnapshot(tenantId, clientId) {
  const normalizedClientId = normalizeClientId(clientId);
  if (!normalizedClientId) {
    return {
      total: 0,
      updatedAt: "",
      revision: 0,
    };
  }

  const [countRows] = await db.query(
    `SELECT COUNT(*) AS total
       FROM chat_messages
      WHERE tenant_id = ?
        AND client_id = ?
        AND direction = 'out'
        AND is_read = 0`,
    [Number(tenantId), Number(normalizedClientId)]
  );
  const totalRaw = Number(countRows?.[0]?.total || 0);
  const total = Number.isFinite(totalRaw) && totalRaw > 0 ? Math.trunc(totalRaw) : 0;

  const [threadRows] = await db.query(
    `SELECT updated_at
       FROM chat_threads
      WHERE tenant_id = ? AND client_id = ?
      LIMIT 1`,
    [Number(tenantId), Number(normalizedClientId)]
  );
  const updatedAt = toIsoOrEmpty(threadRows?.[0]?.updated_at);
  const revision = toUnreadRevision(updatedAt);

  return {
    total,
    updatedAt,
    revision,
  };
}

function applyTenantUnreadStats(tenantId, statsRaw, updatedAt = "") {
  const entry = getTenantUnreadEntry(tenantId, true);
  if (!entry) {
    return {
      changed: false,
      total: 0,
      unreadChatsTotal: 0,
      updatedAt: "",
      revision: 0,
    };
  }

  const total = Number(statsRaw?.total);
  const unreadChatsTotal = Number(statsRaw?.unreadChatsTotal);
  const nextTotal = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 0;
  const nextUnreadChatsTotal = Number.isFinite(unreadChatsTotal) && unreadChatsTotal > 0
    ? Math.trunc(unreadChatsTotal)
    : 0;
  const prevTotal = Number(entry.total || 0);
  const prevUnreadChatsTotal = Number(entry.unreadChatsTotal || 0);
  const changed = !entry.loaded || prevTotal !== nextTotal || prevUnreadChatsTotal !== nextUnreadChatsTotal;
  entry.total = nextTotal;
  entry.unreadChatsTotal = nextUnreadChatsTotal;
  entry.updatedAt = String(updatedAt || "").trim() || new Date().toISOString();
  entry.loaded = true;

  if (changed) {
    entry.revision = Number(entry.revision || 0) + 1;
    notifyTenantUnreadChange(tenantId, {
      total: entry.total,
      unreadChatsTotal: entry.unreadChatsTotal,
      updatedAt: entry.updatedAt,
      revision: entry.revision,
    });
  }

  return {
    changed,
    total: entry.total,
    unreadChatsTotal: entry.unreadChatsTotal,
    updatedAt: entry.updatedAt,
    revision: entry.revision,
  };
}

function scheduleClientUnreadSseRefresh(tenantId, clientId, options = {}) {
  const key = getThreadKey(tenantId, clientId);
  const streamKey = getUnreadStreamKey(tenantId, "in", clientId);
  if (!key || !streamKey) return;
  const listeners = unreadSseSubscribers.get(streamKey);
  if (!listeners || !listeners.size) return;

  const currentTimer = clientUnreadRefreshState.get(key);
  if (currentTimer) return;

  const delayMs = Number.isFinite(Number(options.delayMs))
    ? Math.max(0, Math.trunc(Number(options.delayMs)))
    : 140;

  const timer = setTimeout(async () => {
    clientUnreadRefreshState.delete(key);
    try {
      const snapshot = await readClientUnreadSnapshot(tenantId, clientId);
      emitUnreadSseEvent(tenantId, "in", clientId, {
        changed: true,
        unread_total: Number(snapshot.total || 0),
        total: Number(snapshot.total || 0),
        updated_at: String(snapshot.updatedAt || ""),
        revision: Number(snapshot.revision || 0),
        timeout: false,
      });
    } catch (err) {
      console.error("chat-temp client unread SSE refresh error:", err);
    }
  }, delayMs);

  clientUnreadRefreshState.set(key, timer);
}

async function ensureTenantUnreadLoaded(tenantId) {
  const entry = getTenantUnreadEntry(tenantId, true);
  if (!entry) return {
    total: 0,
    unreadChatsTotal: 0,
    updatedAt: "",
    revision: 0,
  };
  if (entry.loaded) {
    return {
      total: Number(entry.total || 0),
      unreadChatsTotal: Number(entry.unreadChatsTotal || 0),
      updatedAt: String(entry.updatedAt || ""),
      revision: Number(entry.revision || 0),
    };
  }
  if (entry.loadingPromise) {
    await entry.loadingPromise;
    return {
      total: Number(entry.total || 0),
      unreadChatsTotal: Number(entry.unreadChatsTotal || 0),
      updatedAt: String(entry.updatedAt || ""),
      revision: Number(entry.revision || 0),
    };
  }

  entry.loadingPromise = readTenantUnreadStats(tenantId)
    .then((stats) => {
      applyTenantUnreadStats(tenantId, stats, new Date().toISOString());
    })
    .catch((err) => {
      console.error("chat-temp unread warmup error:", err);
    })
    .finally(() => {
      const current = getTenantUnreadEntry(tenantId);
      if (current) current.loadingPromise = null;
    });

  await entry.loadingPromise;
  return {
    total: Number(entry.total || 0),
    unreadChatsTotal: Number(entry.unreadChatsTotal || 0),
    updatedAt: String(entry.updatedAt || ""),
    revision: Number(entry.revision || 0),
  };
}

function scheduleTenantUnreadRefresh(tenantId, options = {}) {
  const key = getTenantKey(tenantId);
  if (!key) return;
  const entry = getTenantUnreadEntry(tenantId, true);
  if (!entry) return;

  const delayMs = Number.isFinite(Number(options.delayMs))
    ? Math.max(0, Math.trunc(Number(options.delayMs)))
    : 180;

  if (entry.refreshTimer) return;
  entry.refreshTimer = setTimeout(async () => {
    const current = getTenantUnreadEntry(tenantId);
    if (current) current.refreshTimer = 0;
    try {
      const stats = await readTenantUnreadStats(tenantId);
      applyTenantUnreadStats(tenantId, stats, new Date().toISOString());
    } catch (err) {
      console.error("chat-temp unread refresh error:", err);
    }
  }, delayMs);
}

function sanitizeTypingText(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw.slice(0, CHAT_TYPING_TEXT_MAX_LENGTH);
}

function getEmptyTypingActorState(actor) {
  return {
    actor: actor === "in" ? "in" : "out",
    active: false,
    text: "",
    updated_at: "",
    expires_at: "",
  };
}

function getThreadTypingExpireTimerKey(tenantId, clientId, actorKey) {
  const key = getThreadKey(tenantId, clientId);
  if (!key) return "";
  const actor = actorKey === "in" ? "in" : "out";
  return `${key}:${actor}`;
}

function getThreadTypingCoalesceKey(tenantId, clientId, actorKey) {
  return getThreadTypingExpireTimerKey(tenantId, clientId, actorKey);
}

function clearThreadTypingExpireTimer(tenantId, clientId, actorKey) {
  const timerKey = getThreadTypingExpireTimerKey(tenantId, clientId, actorKey);
  if (!timerKey) return;
  const timer = threadTypingExpireTimers.get(timerKey);
  if (timer) {
    try { clearTimeout(timer); } catch {}
    threadTypingExpireTimers.delete(timerKey);
  }
}

function scheduleThreadTypingExpireTimer(tenantId, clientId, actorKey, expiresAtMs) {
  const actor = actorKey === "in" ? "in" : "out";
  const safeTenantId = normalizeClientId(tenantId);
  const safeClientId = normalizeClientId(clientId);
  if (!safeTenantId || !safeClientId) return;
  const until = Number(expiresAtMs || 0);
  if (!Number.isFinite(until) || until <= 0) return;

  clearThreadTypingExpireTimer(safeTenantId, safeClientId, actor);
  const delay = Math.max(0, until - Date.now() + 30);
  const timerKey = getThreadTypingExpireTimerKey(safeTenantId, safeClientId, actor);
  if (!timerKey) return;

  const timer = setTimeout(() => {
    threadTypingExpireTimers.delete(timerKey);
    const entry = getThreadTypingEntry(safeTenantId, safeClientId);
    if (!entry || !entry[actor]) return;
    const current = entry[actor];
    const currentExpiresAtMs = Number(current.expiresAtMs || 0);
    if (current.active !== true) return;
    if (!Number.isFinite(currentExpiresAtMs) || currentExpiresAtMs > Date.now()) return;

    const nowIso = new Date().toISOString();
    entry[actor] = {
      active: false,
      text: "",
      updatedAt: nowIso,
      expiresAtMs: 0,
    };
    threadTypingCoalesceState.delete(getThreadTypingCoalesceKey(safeTenantId, safeClientId, actor));
    persistThreadTypingState(safeTenantId, safeClientId, actor, {
      actor,
      active: false,
      text: "",
      updated_at: nowIso,
      expires_at: "",
    }).catch(() => {});
    notifyThreadChange(safeTenantId, safeClientId, "", {
      messageChanged: false,
      typingChanged: true,
    });
  }, delay);
  if (timer && typeof timer.unref === "function") {
    try { timer.unref(); } catch {}
  }
  threadTypingExpireTimers.set(timerKey, timer);
}

function getThreadTypingEntry(tenantId, clientId, create = false) {
  const key = getThreadKey(tenantId, clientId);
  if (!key) return null;
  let entry = threadTypingState.get(key);
  if ((!entry || typeof entry !== "object") && create === true) {
    entry = {
      in: { active: false, text: "", updatedAt: "", expiresAtMs: 0 },
      out: { active: false, text: "", updatedAt: "", expiresAtMs: 0 },
    };
    threadTypingState.set(key, entry);
  }
  return entry;
}

function getPeerTypingForActor(tenantId, clientId, actorKey) {
  const actor = actorKey === "in" ? "in" : "out";
  const peer = actor === "in" ? "out" : "in";
  const entry = getThreadTypingEntry(tenantId, clientId);
  if (!entry || !entry[peer]) return getEmptyTypingActorState(peer);

  const nowMs = Date.now();
  const source = entry[peer];
  const expiresAtMs = Number(source.expiresAtMs || 0);
  const isActive = source.active === true && expiresAtMs > nowMs;
  const expiresAt = isActive ? new Date(expiresAtMs).toISOString() : "";

  return {
    actor: peer,
    active: isActive,
    text: isActive ? sanitizeTypingText(source.text) : "",
    updated_at: String(source.updatedAt || ""),
    expires_at: expiresAt,
  };
}

function setThreadTypingForActor(tenantId, clientId, actorKey, active, text) {
  const actor = actorKey === "in" ? "in" : "out";
  const entry = getThreadTypingEntry(tenantId, clientId, true);
  if (!entry) return getEmptyTypingActorState(actor);

  const nowIso = new Date().toISOString();
  const isActive = active === true;
  if (isActive) {
    const expiresAtMs = Date.now() + CHAT_TYPING_TTL_MS;
    entry[actor] = {
      active: true,
      text: sanitizeTypingText(text),
      updatedAt: nowIso,
      expiresAtMs,
    };
    scheduleThreadTypingExpireTimer(tenantId, clientId, actor, expiresAtMs);
    return {
      actor,
      active: true,
      text: sanitizeTypingText(text),
      updated_at: nowIso,
      expires_at: new Date(expiresAtMs).toISOString(),
    };
  }

  entry[actor] = {
    active: false,
    text: "",
    updatedAt: nowIso,
    expiresAtMs: 0,
  };
  clearThreadTypingExpireTimer(tenantId, clientId, actor);
  return {
    actor,
    active: false,
    text: "",
    updated_at: nowIso,
    expires_at: "",
  };
}

function clearThreadTypingState(tenantId, clientId) {
  const key = getThreadKey(tenantId, clientId);
  if (!key) return;
  clearThreadTypingExpireTimer(tenantId, clientId, "in");
  clearThreadTypingExpireTimer(tenantId, clientId, "out");
  threadTypingCoalesceState.delete(getThreadTypingCoalesceKey(tenantId, clientId, "in"));
  threadTypingCoalesceState.delete(getThreadTypingCoalesceKey(tenantId, clientId, "out"));
  threadTypingState.delete(key);
}

function notifyTenantChange(tenantId, updatedAt = "", options = {}) {
  const key = getTenantKey(tenantId);
  if (!key) return;
  const changed = touchTenantChange(key, updatedAt, options);
  const messageChanged = options?.messageChanged === true;
  const typingChanged = options?.typingChanged === true;
  const clientId = normalizeClientId(options?.clientId);
  const set = tenantWaiters.get(key);
  const payload = {
    updatedAt: String(changed.updatedAt || ""),
    revision: Number(changed.revision || 0),
    messageChanged,
    typingChanged,
    clientId: clientId ? Number(clientId) : 0,
    removedClientId: Number(changed.removedClientId || 0),
    mergedFromClientId: Number(changed.mergedFromClientId || 0),
    mergedIntoClientId: Number(changed.mergedIntoClientId || 0),
  };
  if (set && set.size) {
    Array.from(set).forEach((resolve) => {
      try { resolve(payload); } catch {}
    });
  }
  emitTenantSseEvent(tenantId, {
    changed: true,
    message_changed: messageChanged,
    typing_changed: typingChanged,
    client_id: clientId ? Number(clientId) : 0,
    updated_at: payload.updatedAt,
    revision: payload.revision,
    removed_client_id: Number(payload.removedClientId || 0),
    merged_from_client_id: Number(payload.mergedFromClientId || 0),
    merged_into_client_id: Number(payload.mergedIntoClientId || 0),
    timeout: false,
  });
}

async function persistThreadTypingState(tenantId, clientId, actorKey, typingState) {
  const safeClientId = normalizeClientId(clientId);
  if (!safeClientId) return;
  await ensureChatThreadTypingColumns();

  const actor = actorKey === "in" ? "in" : "out";
  const colPrefix = actor === "in" ? "typing_in" : "typing_out";
  const state = typingState && typeof typingState === "object" ? typingState : {};
  const active = state.active === true;
  const text = active ? sanitizeTypingText(state.text) : "";
  const updatedAt = active
    ? toDbDateOrNull(state.updated_at || new Date().toISOString(), true)
    : null;
  const expiresAt = active
    ? toDbDateOrNull(state.expires_at || "", false)
    : null;

  await db.query(
    `
      UPDATE chat_threads SET ${colPrefix}_active=?,${colPrefix}_text=?,${colPrefix}_updated_at=?,${colPrefix}_expires_at=?
      WHERE tenant_id=? AND client_id=?
    `,
    [
      active ? 1 : 0,
      text,
      updatedAt,
      expiresAt,
      Number(tenantId),
      Number(safeClientId),
    ]
  );
}

function notifyThreadChange(tenantId, clientId, updatedAt = "", options = {}) {
  const messageChanged = options?.messageChanged !== false;
  const typingChanged = options?.typingChanged === true;
  const skipTenantChange = options?.skipTenantChange === true;
  const readDirection = options?.readDirection === "in" || options?.readDirection === "out"
    ? options.readDirection
    : "";
  const readMessageIds = (Array.isArray(options?.readMessageIds) ? options.readMessageIds : [])
    .map((id) => String(id || "").trim())
    .filter(Boolean);
  const readAt = String(options?.readAt || "");
  const key = getThreadKey(tenantId, clientId);
  if (key) {
    const set = threadWaiters.get(key);
    if (set && set.size) {
      const payload = {
        updatedAt: String(updatedAt || ""),
        messageChanged,
        typingChanged,
        readDirection,
        readMessageIds,
        readAt,
      };
      Array.from(set).forEach((resolve) => {
        try { resolve(payload); } catch {}
      });
    }
    emitThreadSseEvent(tenantId, clientId, {
      client_id: Number(clientId),
      changed: messageChanged || typingChanged,
      message_changed: messageChanged,
      typing_changed: typingChanged,
      updated_at: String(updatedAt || ""),
      read_direction: readDirection,
      read_message_ids: readMessageIds,
      read_at: readAt,
    });
  }
  if (!skipTenantChange && (messageChanged || typingChanged)) {
    notifyTenantChange(tenantId, updatedAt, {
      messageChanged,
      typingChanged,
      clientId: Number(clientId || 0),
      removedClientId: options?.removedClientId ?? options?.removed_client_id,
      mergedFromClientId: options?.mergedFromClientId ?? options?.merged_from_client_id,
      mergedIntoClientId: options?.mergedIntoClientId ?? options?.merged_into_client_id,
    });
  }
  if (messageChanged) {
    scheduleClientUnreadSseRefresh(tenantId, clientId);
  }
}

function waitForThreadChange(tenantId, clientId, timeoutMs) {
  const key = getThreadKey(tenantId, clientId);
  if (!key) return Promise.resolve({ timeout: true });
  const timeout = Math.min(
    CHAT_LONG_POLL_MAX_TIMEOUT_MS,
    Math.max(CHAT_LONG_POLL_MIN_TIMEOUT_MS, Number(timeoutMs || 0) || 20000)
  );
  return new Promise((resolve) => {
    const waitSet = threadWaiters.get(key) || new Set();
    let done = false;
    const complete = (payload) => {
      if (done) return;
      done = true;
      waitSet.delete(complete);
      if (!waitSet.size) threadWaiters.delete(key);
      clearTimeout(timer);
      resolve(payload || { timeout: true });
    };
    waitSet.add(complete);
    threadWaiters.set(key, waitSet);
    const timer = setTimeout(() => complete({ timeout: true }), timeout);
  });
}

function waitForTenantChange(tenantId, timeoutMs) {
  const key = getTenantKey(tenantId);
  if (!key) return Promise.resolve({ timeout: true });
  const timeout = Math.min(
    CHAT_LONG_POLL_MAX_TIMEOUT_MS,
    Math.max(CHAT_LONG_POLL_MIN_TIMEOUT_MS, Number(timeoutMs || 0) || 20000)
  );
  return new Promise((resolve) => {
    const waitSet = tenantWaiters.get(key) || new Set();
    let done = false;
    const complete = (payload) => {
      if (done) return;
      done = true;
      waitSet.delete(complete);
      if (!waitSet.size) tenantWaiters.delete(key);
      clearTimeout(timer);
      resolve(payload || { timeout: true });
    };
    waitSet.add(complete);
    tenantWaiters.set(key, waitSet);
    const timer = setTimeout(() => complete({ timeout: true }), timeout);
  });
}

function getRequestReactionActor(req) {
  if (req.customerChatRequest) return "in";
  const explicitQueryActor = String(req.query?.chat_actor || req.query?.actor || "")
    .trim()
    .toLowerCase();
  if (explicitQueryActor === "in" || explicitQueryActor === "customer" || explicitQueryActor === "client") return "in";
  if (explicitQueryActor === "out" || explicitQueryActor === "admin" || explicitQueryActor === "operator") return "out";

  const explicitBodyActor = String(req.body?.chat_actor || req.body?.actor || "")
    .trim()
    .toLowerCase();
  if (explicitBodyActor === "in" || explicitBodyActor === "customer" || explicitBodyActor === "client") return "in";
  if (explicitBodyActor === "out" || explicitBodyActor === "admin" || explicitBodyActor === "operator") return "out";

  const explicitActor = String(req.headers["x-chat-actor"] || req.headers["x-chat-role"] || "")
    .trim()
    .toLowerCase();
  if (explicitActor === "in" || explicitActor === "customer" || explicitActor === "client") return "in";
  if (explicitActor === "out" || explicitActor === "admin" || explicitActor === "operator") return "out";

  const customerToken = String(req.headers["x-customer-token"] || "").trim();
  return customerToken ? "in" : "out";
}

function mergeReactionsByActor(existingRows, nextMessages, actorKey) {
  const actor = actorKey === "in" ? "in" : "out";
  const peer = actor === "in" ? "out" : "in";
  const byId = new Map();

  (Array.isArray(existingRows) ? existingRows : []).forEach((row) => {
    if (!row) return;
    const id = String(row.message_id || "").trim();
    if (!id) return;
    byId.set(id, {
      direction: normalizeMessageDirection(row.direction, id),
      reaction: String(row.reaction_legacy || "").slice(0, 20),
      reactions: sanitizeReactions({
        in: row.reaction_in,
        out: row.reaction_out,
      }),
    });
  });

  return (Array.isArray(nextMessages) ? nextMessages : []).map((msg) => {
    if (!msg || typeof msg !== "object") return msg;
    const id = String(msg.id || "").trim();
    if (!id) return msg;

    const prev = byId.get(id);
    if (!prev) return msg;

    const nextReactions = sanitizeReactions(msg.reactions);
    nextReactions[peer] = prev.reactions[peer];
    msg.reactions = nextReactions;

    const direction = normalizeMessageDirection(msg.direction, id);
    const legacy = String(msg.reaction || "").slice(0, 20);
    msg.reaction = legacy || String(nextReactions[direction] || "");
    return msg;
  });
}

function customerOrderCardReferences(req, message) {
  if (!req.customerChatRequest || !message || typeof message !== 'object') return message;
  // Persisted previews are historical snapshots, not current permission to read an order.
  return {...message, orderCards: sanitizeOrderCards(message.orderCards).map(card => ({id:card.id}))};
}

function mapDbMessageRowToApi(row) {
  const messageId = String(row.message_id || "");
  const direction = normalizeMessageDirection(row.direction, messageId);
  const reactions = sanitizeReactions({
    in: row.reaction_in,
    out: row.reaction_out,
  });
  const legacyReaction = String(row.reaction_legacy || "").slice(0, 20);

  return {
    id: messageId,
    direction,
    text: String(row.text || "").slice(0, 5000),
    createdAt: toIsoOrNow(row.created_at),
    editedAt: row.edited_at ? toIsoOrNow(row.edited_at) : "",
    read: Number(row.is_read || 0) === 1,
    pinned: Number(row.is_pinned || 0) === 1,
    reaction: legacyReaction || reactions[direction] || "",
    reactions,
    replyTo: sanitizeReply(parseJsonObject(row.reply_to_json)),
    attachment: sanitizeAttachment(parseJsonObject(row.attachment_json)),
    orderCards: sanitizeOrderCards(parseJsonObject(row.order_cards_json)),
    deliveryStatus: String(row.delivery_status || "").toLowerCase().slice(0, 16),
    deliveredAt: row.delivered_at ? toIsoOrNow(row.delivered_at) : "",
    readAt: row.read_at ? toIsoOrNow(row.read_at) : "",
  };
}

function getSummaryLastPreviewText(row) {
  const lastText = String(row.last_message_text || "").trim();
  if (lastText) return lastText;

  const attachment = sanitizeAttachment(parseJsonObject(row.last_attachment_json));
  if (attachment && attachment.kind === "image") return "Фото";
  return "";
}

function mapSummaryRow(row, actorKey = "out") {
  const lastMessageIdRaw = Number(row.last_message_id ?? row.lastMessageId ?? 0);
  const lastMessageId = Number.isFinite(lastMessageIdRaw) && lastMessageIdRaw > 0
    ? Math.trunc(lastMessageIdRaw)
    : 0;
  const peerPrefix = actorKey === "in" ? "typing_out" : "typing_in";
  const typingUpdatedAt = toIsoOrEmpty(row?.[`${peerPrefix}_updated_at`]);
  const typingExpiresAt = toIsoOrEmpty(row?.[`${peerPrefix}_expires_at`]);
  const typingFlag = Number(row?.[`${peerPrefix}_active`] || 0) === 1;
  const typingUntilMs = typingExpiresAt ? new Date(typingExpiresAt).getTime() : 0;
  const typingActiveNow = typingFlag && Number.isFinite(typingUntilMs) && typingUntilMs > Date.now();
  const typingText = typingActiveNow ? sanitizeTypingText(row?.[`${peerPrefix}_text`]) : "";
  const firstUnreadMessageId = String(row.first_unread_message_id ?? row.firstUnreadMessageId ?? "");
  return {
    client_id: Number(row.client_id),
    client_photo: String(row.client_photo || ""),
    client_state: String(row.client_state || ""),
    updated_at: toIsoOrEmpty(row.updated_at),
    message_count: Number(row.message_count || 0),
    unread_count: Number(row.unread_count || 0),
    last_message_id: lastMessageId,
    lastMessageId: lastMessageId,
    last_message_message_id: String(row.last_message_message_id ?? row.lastMessageMessageId ?? ""),
    lastMessageMessageId: String(row.last_message_message_id ?? row.lastMessageMessageId ?? ""),
    last_message_at: toIsoOrEmpty(row.last_message_at),
    last_message_text: getSummaryLastPreviewText(row),
    last_message_direction: normalizeMessageDirection(row.last_message_direction, row.last_message_message_id),
    last_delivery_status: String(row.last_delivery_status || "").toLowerCase().slice(0, 16),
    last_delivered_at: toIsoOrEmpty(row.last_delivered_at),
    last_read_at: toIsoOrEmpty(row.last_read_at),
    first_unread_message_id: firstUnreadMessageId,
    typing_active: typingActiveNow,
    typing_text: typingText,
    typing_updated_at: typingUpdatedAt,
    typing_expires_at: typingExpiresAt,
    typingActive: typingActiveNow,
    typingText: typingText,
    typingUpdatedAt: typingUpdatedAt,
    typingExpiresAt: typingExpiresAt,
    meta: sanitizeMetaFromDbRow(row),
  };
}

function ensureAttachmentDir(tenantId, clientId) {
  const tenant = normalizeClientId(tenantId) || "1";
  const client = normalizeClientId(clientId) || "0";
  const now = new Date();
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const dir = path.join(CHAT_UPLOAD_ABSOLUTE_DIR, tenant, client, y, m);
  fs.mkdirSync(dir, { recursive: true });
  return { absDir: dir, relDir: path.join(CHAT_UPLOAD_RELATIVE_DIR, tenant, client, y, m) };
}

function extByMime(mime) {
  const type = String(mime || "").toLowerCase();
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  if (type === "image/gif") return "gif";
  if (type === "image/avif") return "avif";
  return "jpg";
}

async function storeChatAttachmentImage({ file, tenantId, clientId }) {
  const sourceBuffer = file && file.buffer;
  if (!sourceBuffer || !Buffer.isBuffer(sourceBuffer) || !sourceBuffer.length) {
    throw new Error("FILE_REQUIRED");
  }
  const sourceMime = String(file.mimetype || "").toLowerCase();
  if (!CHAT_ALLOWED_IMAGE_MIME.has(sourceMime)) {
    throw new Error("UNSUPPORTED_FILE_TYPE");
  }

  const { absDir, relDir } = ensureAttachmentDir(tenantId, clientId);
  const fileId = `${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;

  if (sourceMime === "image/webp") {
    try {
      const meta = await sharp(sourceBuffer, { failOnError: false }).metadata();
      const width = Number(meta?.width || 0);
      const height = Number(meta?.height || 0);
      const canReuseOriginal = (
        width > 0
        && height > 0
        && width <= 1800
        && height <= 1800
      );

      if (canReuseOriginal) {
        const fileName = `${fileId}.webp`;
        const absPath = path.join(absDir, fileName);
        fs.writeFileSync(absPath, sourceBuffer);
        const relUrlPath = `/${path.join(relDir, fileName).replace(/\\/g, "/")}`;

        return sanitizeAttachment({
          kind: "image",
          name: String(file.originalname || "image"),
          mime: "image/webp",
          url: relUrlPath,
          width,
          height,
          size: Number(sourceBuffer.length || 0),
        });
      }
    } catch {}
  }

  try {
    const pipeline = sharp(sourceBuffer, { failOnError: false }).rotate().resize({
      width: 1800,
      height: 1800,
      fit: "inside",
      withoutEnlargement: true,
    }).webp({ quality: 82 });

    const meta = await pipeline.metadata();
    const fileName = `${fileId}.webp`;
    const absPath = path.join(absDir, fileName);
    await pipeline.toFile(absPath);
    const stat = fs.statSync(absPath);
    const relUrlPath = `/${path.join(relDir, fileName).replace(/\\/g, "/")}`;

    return sanitizeAttachment({
      kind: "image",
      name: String(file.originalname || "image"),
      mime: "image/webp",
      url: relUrlPath,
      width: Number(meta?.width || 0),
      height: Number(meta?.height || 0),
      size: Number(stat?.size || 0),
    });
  } catch {
    const ext = extByMime(sourceMime);
    const fileName = `${fileId}.${ext}`;
    const absPath = path.join(absDir, fileName);
    fs.writeFileSync(absPath, sourceBuffer);
    const stat = fs.statSync(absPath);
    const relUrlPath = `/${path.join(relDir, fileName).replace(/\\/g, "/")}`;
    return sanitizeAttachment({
      kind: "image",
      name: String(file.originalname || "image"),
      mime: sourceMime || "image/jpeg",
      url: relUrlPath,
      size: Number(stat?.size || 0),
    });
  }
}

async function readThreadMeta(tenantId, clientId, conn = db) {
  const [rows] = await queryWithTransientRetry(
    conn,
    `SELECT tenant_id, client_id, updated_at, meta_name, meta_phone, meta_last_welcome_day
       FROM chat_threads
      WHERE tenant_id = ? AND client_id = ?
      LIMIT 1`,
    [tenantId, clientId],
    conn === db ? 1 : 0
  );
  return rows[0] || null;
}

async function readThreadMessages(tenantId, clientId, conn = db) {
  await ensureHiddenMessagesTable();
  await ensureChatMessageOrderCardsColumn();
  const [rows] = await conn.query(
    `SELECT message_id, direction, text, created_at, edited_at, is_read, is_pinned,
            reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
            delivery_status, delivered_at, read_at
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ?
      ORDER BY created_at ASC, id ASC`,
    [tenantId, clientId]
  );
  return rows || [];
}

async function readThreadMessagesPage(
  tenantId,
  clientId,
  { limit = CHAT_THREAD_PAGE_DEFAULT_LIMIT, beforeId = null, actorKey = "" } = {},
  conn = db
) {
  await ensureHiddenMessagesTable();
  await ensureChatMessageOrderCardsColumn();
  const safeLimit = parsePositiveInt(
    limit,
    CHAT_THREAD_PAGE_DEFAULT_LIMIT,
    1,
    CHAT_THREAD_PAGE_MAX_LIMIT
  );
  const safeBeforeId = Number.isFinite(Number(beforeId)) && Number(beforeId) > 0
    ? Math.trunc(Number(beforeId))
    : 0;
  const safeActor = actorKey === "in" ? "in" : "out";

  const [[anchor]]=safeBeforeId>0 ? await conn.query(
    'SELECT created_at FROM chat_messages WHERE tenant_id=? AND client_id=? AND id=?',
    [tenantId,clientId,safeBeforeId]) : [[]];
  if(safeBeforeId>0 && !anchor)return {messages:[],hasMore:false,nextBeforeId:null,limit:safeLimit,beforeId:safeBeforeId};
  const whereBefore = anchor ? " AND (created_at < ? OR (created_at = ? AND id < ?))" : "";
  const whereHidden = ` AND NOT EXISTS (
    SELECT 1
      FROM chat_message_hidden h
     WHERE h.tenant_id = chat_messages.tenant_id
       AND h.client_id = chat_messages.client_id
       AND h.message_id = chat_messages.message_id
       AND h.actor = ?
  )`;
  const params = safeBeforeId > 0
    ? [tenantId, clientId, safeActor, anchor.created_at, anchor.created_at, safeBeforeId, safeLimit + 1]
    : [tenantId, clientId, safeActor, safeLimit + 1];

  const [rawRows] = await conn.query(
    `SELECT id AS row_id, message_id, direction, text, created_at, edited_at, is_read, is_pinned,
            reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
            delivery_status, delivered_at, read_at
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ?${whereHidden}${whereBefore}
      ORDER BY created_at DESC, id DESC
      LIMIT ?`,
    params
  );

  const rows = Array.isArray(rawRows) ? rawRows : [];
  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const nextBeforeId = pageRows.length
    ? Math.trunc(Number(pageRows[pageRows.length - 1]?.row_id || 0))
    : 0;

  return {
    messages: sanitizeThread(pageRows.slice().reverse().map(mapDbMessageRowToApi)),
    hasMore,
    nextBeforeId: nextBeforeId > 0 ? nextBeforeId : null,
    limit: safeLimit,
    beforeId: safeBeforeId > 0 ? safeBeforeId : null,
  };
}

async function readThreadMessagesAround(
  tenantId,
  clientId,
  { aroundId, limit = CHAT_THREAD_PAGE_DEFAULT_LIMIT, actorKey = "" } = {},
  conn = db
) {
  await ensureHiddenMessagesTable();
  await ensureChatMessageOrderCardsColumn();
  const safeLimit = parsePositiveInt(limit, CHAT_THREAD_PAGE_DEFAULT_LIMIT, 1, CHAT_THREAD_PAGE_MAX_LIMIT);
  const safeActor = actorKey === "in" ? "in" : "out";
  const safeAroundId = String(aroundId || "").trim().slice(0, 120);
  if (!safeAroundId) return null;
  const hiddenClause = ` AND NOT EXISTS (
    SELECT 1
      FROM chat_message_hidden h
     WHERE h.tenant_id = chat_messages.tenant_id
       AND h.client_id = chat_messages.client_id
       AND h.message_id = chat_messages.message_id
       AND h.actor = ?
  )`;
  const [anchorRows] = await conn.query(
    `SELECT id AS row_id, message_id, direction, text, created_at, edited_at, is_read, is_pinned,
            reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
            delivery_status, delivered_at, read_at
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ? AND message_id = ?${hiddenClause}
      LIMIT 1`,
    [tenantId, clientId, safeAroundId, safeActor]
  );
  const anchorRow = Array.isArray(anchorRows) ? anchorRows[0] : null;
  const anchorRowId = Number(anchorRow?.row_id || 0);
  if (!(anchorRowId > 0)) return null;

  const beforeLimit = Math.min(20, Math.max(0, safeLimit - 1));
  const afterLimit = Math.max(0, safeLimit - beforeLimit - 1);
  const [beforeRows] = beforeLimit > 0
    ? await conn.query(
        `SELECT id AS row_id, message_id, direction, text, created_at, edited_at, is_read, is_pinned,
                reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
                delivery_status, delivered_at, read_at
           FROM chat_messages
          WHERE tenant_id = ? AND client_id = ? AND (created_at < ? OR (created_at = ? AND id < ?))${hiddenClause}
          ORDER BY created_at DESC, id DESC
          LIMIT ?`,
        [tenantId, clientId, anchorRow.created_at, anchorRow.created_at, anchorRowId, safeActor, beforeLimit + 1]
      )
    : [[]];
  const [afterRows] = afterLimit > 0
    ? await conn.query(
        `SELECT id AS row_id, message_id, direction, text, created_at, edited_at, is_read, is_pinned,
                reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
                delivery_status, delivered_at, read_at
           FROM chat_messages
          WHERE tenant_id = ? AND client_id = ? AND (created_at > ? OR (created_at = ? AND id > ?))${hiddenClause}
          ORDER BY created_at ASC, id ASC
          LIMIT ?`,
        [tenantId, clientId, anchorRow.created_at, anchorRow.created_at, anchorRowId, safeActor, afterLimit]
      )
    : [[]];
  const rawBefore = Array.isArray(beforeRows) ? beforeRows : [];
  const visibleBefore = rawBefore.slice(0, beforeLimit).reverse();
  const combinedRows = visibleBefore.concat(anchorRow, Array.isArray(afterRows) ? afterRows : []);
  const earliestRowId = Number(combinedRows[0]?.row_id || 0);
  return {
    messages: sanitizeThread(combinedRows.map(mapDbMessageRowToApi)),
    hasMore: rawBefore.length > beforeLimit,
    nextBeforeId: earliestRowId > 0 ? Math.trunc(earliestRowId) : null,
    limit: safeLimit,
    beforeId: null,
    aroundId: safeAroundId,
    anchorFound: true,
  };
}

async function readThreadMessagesSince(tenantId, clientId, sinceDate, actorKey = "", conn = db) {
  await ensureHiddenMessagesTable();
  await ensureChatMessageOrderCardsColumn();
  const since = sinceDate instanceof Date && !Number.isNaN(sinceDate.getTime())
    ? new Date(Math.max(0, sinceDate.getTime() - 1500))
    : null;
  if (!since) return [];
  const safeActor = actorKey === "in" ? "in" : "out";

  const [rows] = await conn.query(
    `SELECT message_id, direction, text, created_at, edited_at, is_read, is_pinned,
            reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
            delivery_status, delivered_at, read_at
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ? AND updated_row_at > ?
        AND NOT EXISTS (
          SELECT 1
            FROM chat_message_hidden h
           WHERE h.tenant_id = chat_messages.tenant_id
             AND h.client_id = chat_messages.client_id
             AND h.message_id = chat_messages.message_id
             AND h.actor = ?
        )
      ORDER BY created_at ASC, id ASC`,
    [tenantId, clientId, since, safeActor]
  );
  return rows || [];
}

async function readThreadMessageCount(tenantId, clientId, actorKey = "", conn = db) {
  await ensureHiddenMessagesTable();
  const safeActor = actorKey === "in" ? "in" : "out";
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ?
        AND NOT EXISTS (
          SELECT 1
            FROM chat_message_hidden h
           WHERE h.tenant_id = chat_messages.tenant_id
             AND h.client_id = chat_messages.client_id
             AND h.message_id = chat_messages.message_id
             AND h.actor = ?
        )`,
    [tenantId, clientId, safeActor]
  );
  return Number(rows?.[0]?.total || 0);
}

async function readMessageReactionRows(tenantId, clientId, conn = db) {
  const [rows] = await conn.query(
    `SELECT message_id, direction, reaction_legacy, reaction_in, reaction_out
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ?`,
    [tenantId, clientId]
  );
  return rows || [];
}

async function upsertThreadMeta(conn, tenantId, clientId, meta, updatedAt) {
  const safeMeta = sanitizeMeta(meta);
  await conn.query(
    `INSERT INTO chat_threads
      (tenant_id, client_id, updated_at, meta_name, meta_phone, meta_last_welcome_day)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      updated_at = VALUES(updated_at),
      meta_name = VALUES(meta_name),
      meta_phone = VALUES(meta_phone),
      meta_last_welcome_day = VALUES(meta_last_welcome_day)`,
    [
      tenantId,
      clientId,
      updatedAt,
      String(safeMeta.name || ""),
      String(safeMeta.phone || ""),
      String(safeMeta.last_welcome_day || ""),
    ]
  );
}

async function touchThreadUpdatedAt(conn, tenantId, clientId, updatedAt) {
  await conn.query(
    `UPDATE chat_threads
        SET updated_at = ?
      WHERE tenant_id = ? AND client_id = ?`,
    [updatedAt, tenantId, clientId]
  );
}

async function ensureThreadRow(conn, tenantId, clientId, options = {}) {
  const currentMeta = await readThreadMeta(tenantId, clientId, conn);
  const metaPatch = sanitizeMeta(options.meta || {});
  const nextMeta = {
    ...sanitizeMetaFromDbRow(currentMeta),
    ...metaPatch,
  };
  const updatedAt = options.updatedAt || new Date();
  await upsertThreadMeta(conn, tenantId, clientId, nextMeta, updatedAt);
  return { meta: nextMeta, updatedAt };
}

function mapApiMessageToDbRow(tenantId, clientId, msg) {
  const message = sanitizeMessage(msg);
  if (!message) return null;
  const reactions = sanitizeReactions(message.reactions);
  const safeReply = sanitizeReply(message.replyTo);
  const safeAttachment = sanitizeAttachment(message.attachment);
  const safeOrderCards = sanitizeOrderCards(message.orderCards);

  return {
    messageId: String(message.id || "").slice(0, 120),
    direction: String(message.direction || "").toLowerCase() === "out" ? "out" : "in",
    text: String(message.text || "").slice(0, 5000),
    createdAt: toDbDateOrNull(message.createdAt, true),
    editedAt: toDbDateOrNull(message.editedAt, false),
    isRead: message.read === true ? 1 : 0,
    isPinned: message.pinned === true ? 1 : 0,
    reactionLegacy: String(message.reaction || "").slice(0, 20),
    reactionIn: String(reactions.in || "").slice(0, 20),
    reactionOut: String(reactions.out || "").slice(0, 20),
    replyToJson: safeReply ? JSON.stringify(safeReply) : null,
    attachmentJson: safeAttachment ? JSON.stringify(safeAttachment) : null,
    orderCardsJson: safeOrderCards.length ? JSON.stringify(safeOrderCards) : null,
    deliveryStatus: String(message.deliveryStatus || "").toLowerCase().slice(0, 16),
    deliveredAt: toDbDateOrNull(message.deliveredAt, false),
    readAt: toDbDateOrNull(message.readAt, false),
    tenantId,
    clientId,
  };
}

async function upsertSingleThreadMessage(conn, tenantId, clientId, msg) {
  await ensureChatMessageOrderCardsColumn();
  const row = mapApiMessageToDbRow(tenantId, clientId, msg);
  if (!row) throw new Error("MESSAGE_INVALID");
  await lockLocalAttachment(conn,tenantId,msg.attachment);

  await conn.query(
    `INSERT INTO chat_messages (
      tenant_id, client_id, message_id, direction, text, created_at, edited_at,
      is_read, is_pinned, reaction_legacy, reaction_in, reaction_out,
      reply_to_json, attachment_json, order_cards_json, delivery_status, delivered_at, read_at
      ,source_client_id,source_message_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      direction = VALUES(direction),
      text = VALUES(text),
      created_at = VALUES(created_at),
      edited_at = VALUES(edited_at),
      is_read = VALUES(is_read),
      is_pinned = VALUES(is_pinned),
      reaction_legacy = VALUES(reaction_legacy),
      reaction_in = VALUES(reaction_in),
      reaction_out = VALUES(reaction_out),
      reply_to_json = VALUES(reply_to_json),
      attachment_json = VALUES(attachment_json),
      order_cards_json = VALUES(order_cards_json),
      delivery_status = VALUES(delivery_status),
      delivered_at = VALUES(delivered_at),
      read_at = VALUES(read_at)`,
    [
      row.tenantId,
      row.clientId,
      row.messageId,
      row.direction,
      row.text,
      row.createdAt,
      row.editedAt,
      row.isRead,
      row.isPinned,
      row.reactionLegacy,
      row.reactionIn,
      row.reactionOut,
      row.replyToJson,
      row.attachmentJson,
      row.orderCardsJson,
      row.deliveryStatus,
      row.deliveredAt,
      row.readAt,
      row.clientId,
      row.messageId,
    ]
  );

  return row;
}

async function setMessageHiddenForActor(conn, tenantId, clientId, messageId, actorKey, hidden) {
  await ensureHiddenMessagesTable();
  const actor = actorKey === "in" ? "in" : "out";
  if (hidden === true) {
    await conn.query(
      `INSERT INTO chat_message_hidden (tenant_id, client_id, message_id, actor)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE actor = VALUES(actor)`,
      [tenantId, clientId, String(messageId || ""), actor]
    );
    return;
  }
  await conn.query(
    `DELETE FROM chat_message_hidden
      WHERE tenant_id = ? AND client_id = ? AND message_id = ? AND actor = ?`,
    [tenantId, clientId, String(messageId || ""), actor]
  );
}

async function readSingleMessageRow(tenantId, clientId, messageId, conn = db) {
  await ensureChatMessageOrderCardsColumn();
  const [rows] = await conn.query(
    `SELECT message_id, direction, text, created_at, edited_at, is_read, is_pinned,
            reaction_legacy, reaction_in, reaction_out, reply_to_json, attachment_json, order_cards_json,
            delivery_status, delivered_at, read_at
       FROM chat_messages
      WHERE tenant_id = ? AND client_id = ? AND message_id = ?
      LIMIT 1`,
    [tenantId, clientId, messageId]
  );
  return rows[0] || null;
}

function applyMessagePatch(existingMessage, patchInput, actorKey = "out") {
  const base = sanitizeMessage(existingMessage);
  if (!base) return null;
  const patch = patchInput && typeof patchInput === "object" ? patchInput : {};
  const next = { ...base };

  if (Object.prototype.hasOwnProperty.call(patch, "text")) {
    next.text = String(patch.text || "").slice(0, 5000);
    next.editedAt = toIsoOrNow(patch.editedAt || new Date().toISOString());
  } else if (patch.editedAt) {
    next.editedAt = toIsoOrNow(patch.editedAt);
  }

  if (Object.prototype.hasOwnProperty.call(patch, "read")) {
    next.read = patch.read === true;
    if (next.read) {
      next.deliveryStatus = "read";
      next.readAt = toIsoOrNow(patch.readAt || next.readAt || new Date().toISOString());
      next.deliveredAt = toIsoOrNow(patch.deliveredAt || next.deliveredAt || next.readAt);
    } else {
      next.readAt = "";
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, "pinned")) {
    next.pinned = patch.pinned === true;
  }

  const deliveryPatch = String(patch.deliveryStatus || "").toLowerCase();
  if (deliveryPatch === "sent" || deliveryPatch === "delivered" || deliveryPatch === "read") {
    next.deliveryStatus = deliveryPatch;
    if (deliveryPatch === "delivered") {
      next.deliveredAt = toIsoOrNow(patch.deliveredAt || next.deliveredAt || new Date().toISOString());
    }
    if (deliveryPatch === "read") {
      next.read = true;
      next.readAt = toIsoOrNow(patch.readAt || next.readAt || new Date().toISOString());
      next.deliveredAt = toIsoOrNow(patch.deliveredAt || next.deliveredAt || next.readAt);
    }
  }

  const existingReactions = sanitizeReactions(next.reactions);
  const peerKey = actorKey === "in" ? "out" : "in";
  if (patch.reactions && typeof patch.reactions === "object") {
    const raw = sanitizeReactions(patch.reactions);
    existingReactions[actorKey] = String(raw[actorKey] || "").slice(0, 20);
  } else if (Object.prototype.hasOwnProperty.call(patch, "reaction")) {
    existingReactions[actorKey] = String(patch.reaction || "").slice(0, 20);
  }
  existingReactions[peerKey] = String(existingReactions[peerKey] || "").slice(0, 20);
  next.reactions = existingReactions;
  next.reaction = String(existingReactions[next.direction] || "");

  if (Object.prototype.hasOwnProperty.call(patch, "replyTo")) {
    next.replyTo = sanitizeReply(patch.replyTo);
  }
  if (Object.prototype.hasOwnProperty.call(patch, "attachment")) {
    next.attachment = sanitizeAttachment(patch.attachment);
  }
  if (Object.prototype.hasOwnProperty.call(patch, "orderCards")) {
    next.orderCards = sanitizeOrderCards(patch.orderCards);
  }

  return sanitizeMessage(next);
}

async function replaceThreadMessages(conn, tenantId, clientId, messages) {
  await ensureChatMessageOrderCardsColumn();
  for (const message of messages) await lockLocalAttachment(conn,tenantId,message.attachment);
  await conn.query(
    `DELETE FROM chat_messages
      WHERE tenant_id = ? AND client_id = ?`,
    [tenantId, clientId]
  );

  const list = Array.isArray(messages) ? messages : [];
  if (!list.length) return;

  const insertSqlHead = `
    INSERT INTO chat_messages (
      tenant_id, client_id, message_id, direction, text, created_at, edited_at,
      is_read, is_pinned, reaction_legacy, reaction_in, reaction_out,
      reply_to_json, attachment_json, order_cards_json, delivery_status, delivered_at, read_at
    ) VALUES
  `;
  const rowPlaceholder = "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
  const MAX_BATCH_ROWS = 120;
  const MAX_BATCH_BYTES = 2 * 1024 * 1024;

  const estimateValueBytes = (value) => {
    if (value === null || typeof value === "undefined") return 4;
    if (value instanceof Date) return 28;
    if (typeof value === "number") return 16;
    if (typeof value === "boolean") return 5;
    return Buffer.byteLength(String(value), "utf8") + 4;
  };

  const estimateRowBytes = (rowValues) => rowValues.reduce((sum, val) => sum + estimateValueBytes(val), 0) + 64;

  const flushBatch = async (batchRows) => {
    if (!batchRows.length) return;
    const placeholders = batchRows.map(() => rowPlaceholder).join(", ");
    const params = [];
    batchRows.forEach((row) => params.push(...row));
    await conn.query(`${insertSqlHead} ${placeholders}`, params);
  };

  let batch = [];
  let batchBytes = 0;

  for (const msg of list) {
    const safeMessage = sanitizeMessage(msg);
    if (!safeMessage) continue;
    const reactions = sanitizeReactions(safeMessage.reactions);
    const safeReply = sanitizeReply(safeMessage.replyTo);
    const safeAttachment = sanitizeAttachment(safeMessage.attachment);
    const safeOrderCards = sanitizeOrderCards(safeMessage.orderCards);

    const row = [
      tenantId,
      clientId,
      String(safeMessage.id || "").slice(0, 120),
      String(safeMessage.direction || "").toLowerCase() === "out" ? "out" : "in",
      String(safeMessage.text || "").slice(0, 5000),
      toDbDateOrNull(safeMessage.createdAt, true),
      toDbDateOrNull(safeMessage.editedAt, false),
      safeMessage.read === true ? 1 : 0,
      safeMessage.pinned === true ? 1 : 0,
      String(safeMessage.reaction || "").slice(0, 20),
      String(reactions.in || "").slice(0, 20),
      String(reactions.out || "").slice(0, 20),
      safeReply ? JSON.stringify(safeReply) : null,
      safeAttachment ? JSON.stringify(safeAttachment) : null,
      safeOrderCards.length ? JSON.stringify(safeOrderCards) : null,
      String(safeMessage.deliveryStatus || "").toLowerCase().slice(0, 16),
      toDbDateOrNull(safeMessage.deliveredAt, false),
      toDbDateOrNull(safeMessage.readAt, false),
    ];

    const rowBytes = estimateRowBytes(row);
    const needFlush = batch.length > 0 && (
      batch.length >= MAX_BATCH_ROWS
      || (batchBytes + rowBytes) > MAX_BATCH_BYTES
    );

    if (needFlush) {
      // eslint-disable-next-line no-await-in-loop
      await flushBatch(batch);
      batch = [];
      batchBytes = 0;
    }

    batch.push(row);
    batchBytes += rowBytes;
  }

  if (batch.length) {
    await flushBatch(batch);
  }
}

function pickLastWelcomeDay(a, b) {
  const da = /^\d{4}-\d{2}-\d{2}$/.test(String(a || "")) ? String(a) : "";
  const dbv = /^\d{4}-\d{2}-\d{2}$/.test(String(b || "")) ? String(b) : "";
  if (!da) return dbv;
  if (!dbv) return da;
  return da >= dbv ? da : dbv;
}

function mergeThreadMetaValues(targetMeta, sourceMeta) {
  const target = sanitizeMeta(targetMeta || {});
  const source = sanitizeMeta(sourceMeta || {});
  return sanitizeMeta({
    name: String(target.name || source.name || ""),
    phone: String(target.phone || source.phone || ""),
    last_welcome_day: pickLastWelcomeDay(target.last_welcome_day, source.last_welcome_day),
  });
}

function mergeThreadMessageLists(targetMessages, sourceMessages) {
  const targetList = sanitizeThread(Array.isArray(targetMessages) ? targetMessages : []);
  const sourceList = sanitizeThread(Array.isArray(sourceMessages) ? sourceMessages : []);
  const byId = new Map();

  targetList.forEach((msg) => {
    const id = String(msg?.id || "").trim();
    if (!id) return;
    byId.set(id, msg);
  });
  sourceList.forEach((msg) => {
    const id = String(msg?.id || "").trim();
    if (!id || byId.has(id)) return;
    byId.set(id, msg);
  });

  return sanitizeThread(Array.from(byId.values()));
}

async function mergeThreadIntoClient(conn, tenantId, fromClientId, toClientId) {
  const fromId = normalizeClientId(fromClientId);
  const toId = normalizeClientId(toClientId);
  if (!fromId || !toId || fromId === toId) {
    return {
      merged: false,
      from_client_id: Number(fromId || 0),
      to_client_id: Number(toId || 0),
      updated_at: "",
      message_count: 0,
      meta: {},
    };
  }

  const [fromMetaRow, toMetaRow, fromMessageRows, toMessageRows] = await Promise.all([
    readThreadMeta(tenantId, fromId, conn),
    readThreadMeta(tenantId, toId, conn),
    readThreadMessages(tenantId, fromId, conn),
    readThreadMessages(tenantId, toId, conn),
  ]);

  const sourceMessages = sanitizeThread((fromMessageRows || []).map(mapDbMessageRowToApi));
  const targetMessages = sanitizeThread((toMessageRows || []).map(mapDbMessageRowToApi));
  const hasSource = !!fromMetaRow || sourceMessages.length > 0;

  if (!hasSource) {
    return {
      merged: false,
      from_client_id: Number(fromId),
      to_client_id: Number(toId),
      updated_at: toIsoOrEmpty(toMetaRow?.updated_at),
      message_count: targetMessages.length,
      meta: sanitizeMetaFromDbRow(toMetaRow),
    };
  }

  const mergedMeta = mergeThreadMetaValues(
    sanitizeMetaFromDbRow(toMetaRow),
    sanitizeMetaFromDbRow(fromMetaRow)
  );
  const mergedMessages = mergeThreadMessageLists(targetMessages, sourceMessages);
  const updatedAt = new Date();

  await upsertThreadMeta(conn, tenantId, toId, mergedMeta, updatedAt);
  await replaceThreadMessages(conn, tenantId, toId, mergedMessages);
  await queryWithTransientRetry(
    conn,
    `DELETE FROM chat_message_hidden
      WHERE tenant_id = ? AND client_id = ?`,
    [tenantId, fromId]
  );
  await queryWithTransientRetry(
    conn,
    `DELETE FROM chat_messages
      WHERE tenant_id = ? AND client_id = ?`,
    [tenantId, fromId]
  );
  await reassignPushSubscriptionsForMergedThread(conn, tenantId, fromId, toId);
  await conn.query(
    `DELETE FROM chat_threads
      WHERE tenant_id = ? AND client_id = ?`,
    [tenantId, fromId]
  );

  return {
    merged: true,
    from_client_id: Number(fromId),
    to_client_id: Number(toId),
    updated_at: updatedAt.toISOString(),
    message_count: mergedMessages.length,
    meta: sanitizeMeta(mergedMeta),
  };
}

async function mergeThreadIntoClientAndNotify(tenantId, fromClientId, toClientId) {
  const fromId = normalizeClientId(fromClientId);
  const toId = normalizeClientId(toClientId);
  if(fromId && toId && fromId!==toId){
    const [[guest]]=await db.query('SELECT 1 FROM chat_visitor_identities WHERE tenant_id=? AND client_id IN (?,?) LIMIT 1',[tenantId,fromId,toId]);
    if(guest)throw Object.assign(new Error('CHAT_GUEST_MERGE_REQUIRES_AUTH'),{status:409});
    const [accounts]=await db.query('SELECT id FROM cust_customers WHERE tenant_id=? AND id IN (?,?)',[tenantId,fromId,toId]);
    if(accounts.length!==2)throw Object.assign(new Error('CHAT_GUEST_MERGE_REQUIRES_AUTH'),{status:409});
  }
  if (!fromId || !toId || fromId === toId) {
    return {
      merged: false,
      from_client_id: Number(fromId || 0),
      to_client_id: Number(toId || 0),
      updated_at: "",
      message_count: 0,
      meta: {},
    };
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const merged = await mergeThreadIntoClient(conn, tenantId, fromId, toId);
    await conn.commit();
    conn.release();
    conn = null;

    notifyMergedThread(tenantId,fromId,toId,merged);

    return merged;
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch {}
      conn.release();
    }
    throw err;
  }
}

function notifyMergedThread(tenantId,fromId,toId,merged) {
  if (merged?.merged === true) {
    clearThreadTypingState(tenantId, toId);
    clearThreadTypingState(tenantId, fromId);
    notifyThreadChange(tenantId, toId, merged?.updated_at || "", {
      skipTenantChange: true,
    });
    notifyThreadChange(tenantId, fromId, merged?.updated_at || "", {
      skipTenantChange: true,
    });
    notifyTenantChange(tenantId, merged?.updated_at || "", {
      messageChanged: true,
      clientId: Number(toId),
      removedClientId: Number(fromId),
      mergedFromClientId: Number(fromId),
      mergedIntoClientId: Number(toId),
    });
    scheduleTenantUnreadRefresh(tenantId);
  }
}

async function prepareVisitorThreadClaim() {
  await ensureHiddenMessagesTable();
  await ensurePushSubscriptionsTable();
}

async function claimVisitorThread(tenantId, token, targetCustomerId, customerToken, transaction = null) {
  if(!token)return null;
  // Schema checks must not run on a second pool connection while the transaction is open.
  if(!transaction)await prepareVisitorThreadClaim();
  const conn=transaction?.conn || await db.getConnection();
  let fromId=null, updatedAt=null;
  try{
    if(!transaction)await conn.beginTransaction();
    const verified=await resolveStrongChatSession(tenantId,customerToken,conn,true);
    if(String(verified?.customer_id)!==targetCustomerId)throw Object.assign(new Error("CHAT_IDENTITY_CHANGED"),{status:401});
    const visitor=await readVisitor(conn,tenantId,token,true,true);
    if(!visitor || visitor.claimed_at){
      if(!transaction)await conn.commit();
      return visitor?.claimed_at && String(visitor.claimed_customer_id)===targetCustomerId ? String(visitor.client_id) : null;
    }
    if(visitor.guest_session_hash || Number(visitor.is_client_chat)===1){
      const currentProof=transaction?.guestSessionHash && visitor.guest_session_hash
        && Buffer.from(transaction.guestSessionHash).equals(Buffer.from(visitor.guest_session_hash));
      const [[proof]]=transaction ? [[currentProof]] : await conn.query(`SELECT public_id FROM auth_browser_requests WHERE tenant_id=?
        AND account_type='customer' AND account_id=? AND result_session_id=? AND guest_session_hash=? LIMIT 1`,
      [tenantId,targetCustomerId,verified.id,visitor.guest_session_hash]);
      if(!proof){
        if(!transaction)await conn.commit();return null;
      }
    }
    fromId=String(visitor.client_id);
    const [[from]]=await conn.query(
      'SELECT * FROM chat_threads WHERE tenant_id=? AND client_id=? FOR UPDATE',[tenantId,fromId]);
    if(from){
      const [[to]]=await conn.query(
        'SELECT * FROM chat_threads WHERE tenant_id=? AND client_id=? FOR UPDATE',[tenantId,targetCustomerId]);
      updatedAt=new Date(Math.max(Date.now(),new Date(from.updated_at).getTime()+1, to ? new Date(to.updated_at).getTime()+1 : 0));
      const meta=mergeThreadMetaValues(sanitizeMetaFromDbRow(to),sanitizeMetaFromDbRow(from));
      await upsertThreadMeta(conn,tenantId,targetCustomerId,meta,updatedAt);
      // Preserve original rows and provenance, including rare logical-ID collisions.
      await conn.query(`UPDATE chat_messages SET source_client_id=COALESCE(source_client_id,client_id),
        source_message_id=COALESCE(source_message_id,message_id) WHERE tenant_id=? AND client_id=?`,[tenantId,fromId]);
      const [collisions]=await conn.query(`SELECT src.id,src.message_id FROM chat_messages src JOIN chat_messages dst
        ON dst.tenant_id=src.tenant_id AND dst.client_id=? AND dst.message_id=src.message_id
        WHERE src.tenant_id=? AND src.client_id=?`,[targetCustomerId,tenantId,fromId]);
      for(const collision of collisions){
        const renamed=`merged-${fromId}-${collision.id}`;
        await conn.query('UPDATE chat_messages SET message_id=? WHERE tenant_id=? AND client_id=? AND id=?',[renamed,tenantId,fromId,collision.id]);
        await conn.query('UPDATE chat_message_hidden SET message_id=? WHERE tenant_id=? AND client_id=? AND message_id=?',[renamed,tenantId,fromId,collision.message_id]);
        await conn.query(`UPDATE chat_messages SET reply_to_json=JSON_SET(reply_to_json,'$.id',?)
          WHERE tenant_id=? AND client_id=? AND JSON_UNQUOTE(JSON_EXTRACT(reply_to_json,'$.id'))=?`,[renamed,tenantId,fromId,collision.message_id]);
      }
      await conn.query('UPDATE chat_messages SET client_id=? WHERE tenant_id=? AND client_id=?',[targetCustomerId,tenantId,fromId]);
      await conn.query(`INSERT IGNORE INTO chat_message_hidden (tenant_id,client_id,message_id,actor)
        SELECT tenant_id,?,message_id,actor FROM chat_message_hidden WHERE tenant_id=? AND client_id=?`,
      [targetCustomerId,tenantId,fromId]);
      await conn.query('DELETE FROM chat_message_hidden WHERE tenant_id=? AND client_id=?',[tenantId,fromId]);
      await conn.query('DELETE FROM chat_threads WHERE tenant_id=? AND client_id=?',[tenantId,fromId]);
    }
    await conn.query(`UPDATE chat_push_subscriptions SET customer_session_id=?
      WHERE tenant_id=? AND client_id=? AND actor='in'`,[verified.id,tenantId,fromId]);
    await reassignPushSubscriptionsForMergedThread(conn,tenantId,fromId,targetCustomerId);
    await conn.query(`UPDATE chat_visitor_identities SET claimed_at=UTC_TIMESTAMP(6),claimed_customer_id=?
      WHERE tenant_id=? AND token_hash=?`, [targetCustomerId,tenantId,visitorHash(token)]);
    if(!transaction)await conn.commit();
  }catch(error){if(!transaction)await conn.rollback();throw error;}
  finally{if(!transaction)conn.release();}
  if(updatedAt){
    const notification={tenantId,fromId,toId:targetCustomerId,merged:{merged:true,updated_at:updatedAt.toISOString()}};
    if(transaction)transaction.notifications.push(notification);
    else notifyMergedThread(tenantId,fromId,targetCustomerId,notification.merged);
  }
  return fromId;
}

async function claimVisitorAfterAuthorization(conn,tenantId,customerId,customerToken,guestSessionHash,req,{afterCommit}={}) {
  const notifications=[];
  const fromId=await claimVisitorThread(tenantId,visitorCredential(req),String(customerId),customerToken,
    {conn,guestSessionHash,notifications});
  if(notifications.length){
    // The response is sent only after the authentication transaction commits.
    // A rolled-back/failed authorization must never publish a merge.
    const publish=()=>{
      for(const notice of notifications)notifyMergedThread(notice.tenantId,notice.fromId,notice.toId,notice.merged);
    };
    if(afterCommit)afterCommit.push(publish);
    else req.res.once('finish',()=>{if(req.res.statusCode<400)publish();});
  }
  return fromId;
}

async function querySummaryRows(
  tenantId,
  selectedClientIds = [],
  { limit = null, offset = null } = {}
) {
  await ensureChatCoreIndexes().catch(() => {});
  await ensureChatThreadTypingColumns().catch(() => {});
  await cleanupExpiredThreadTypingFlagsForTenant(tenantId).catch(() => {});
  const ids = (Array.isArray(selectedClientIds) ? selectedClientIds : [])
    .map((id) => normalizeClientId(id))
    .filter(Boolean);
  const idsClause = ids.length ? ` AND t.client_id IN (${ids.map(() => "?").join(",")})` : "";
  const messageIdsClause = ids.length ? ` AND client_id IN (${ids.map(() => "?").join(",")})` : "";
  const hasPagination = !ids.length
    && limit!=null && offset!=null
    && Number.isFinite(Number(limit))
    && Number.isFinite(Number(offset));
  const paginationClause = hasPagination ? " LIMIT ? OFFSET ?" : "";

  const params = [tenantId];
  if (ids.length) params.push(...ids);
  params.push(tenantId);
  if (ids.length) params.push(...ids);
  if (hasPagination) {
    params.push(
      parsePositiveInt(limit, CHAT_SUMMARIES_PAGE_DEFAULT_LIMIT, 1, CHAT_SUMMARIES_PAGE_MAX_LIMIT),
      Math.max(0, Math.trunc(Number(offset) || 0))
    );
  }

  const [rows] = await db.query(
    `
      SELECT
        t.client_id,
        t.updated_at,
        CASE WHEN c.id IS NOT NULL THEN COALESCE(NULLIF(TRIM(c.name) COLLATE utf8mb4_unicode_ci, ''), NULLIF(TRIM(t.meta_name), ''))
          WHEN g.token_hash IS NOT NULL THEN COALESCE(NULLIF(TRIM(pc.name) COLLATE utf8mb4_unicode_ci, ''),'Гость') ELSE 'Аноним' END AS meta_name,
        COALESCE(NULLIF(TRIM(g.phone), ''), NULLIF(TRIM(t.meta_phone), ''), NULLIF(TRIM(c.phone) COLLATE utf8mb4_unicode_ci, '')) AS meta_phone,
        CASE WHEN c.id IS NOT NULL THEN c.photo ELSE pc.photo END AS client_photo,
        CASE WHEN c.id IS NOT NULL THEN 'authorized' WHEN g.token_hash IS NOT NULL THEN 'guest' ELSE 'anonymous' END AS client_state,
        t.meta_last_welcome_day,
        t.typing_in_active,
        t.typing_in_text,
        t.typing_in_updated_at,
        t.typing_in_expires_at,
        t.typing_out_active,
        t.typing_out_text,
        t.typing_out_updated_at,
        t.typing_out_expires_at,
        COALESCE(s.last_message_id, 0) AS last_message_id,
        COALESCE(s.message_count, 0) AS message_count,
        COALESCE(s.unread_count, 0) AS unread_count,
        fu.message_id AS first_unread_message_id,
        m.message_id AS last_message_message_id,
        m.created_at AS last_message_at,
        m.text AS last_message_text,
        m.attachment_json AS last_attachment_json,
        m.direction AS last_message_direction,
        m.delivery_status AS last_delivery_status,
        m.delivered_at AS last_delivered_at,
        m.read_at AS last_read_at
      FROM chat_threads t
      LEFT JOIN chat_visitor_identities v ON v.tenant_id=t.tenant_id AND v.client_id=t.client_id
      LEFT JOIN cust_guest_sessions g ON g.tenant_id=v.tenant_id AND g.token_hash=v.guest_session_hash
      LEFT JOIN cust_customers pc ON pc.tenant_id=t.tenant_id AND pc.id=(SELECT p.id FROM cust_customers p
        WHERE p.tenant_id=t.tenant_id AND p.phone=g.phone COLLATE utf8mb4_general_ci AND p.is_active=1 ORDER BY p.id LIMIT 1)
      LEFT JOIN cust_customers c
        ON c.tenant_id = t.tenant_id
       AND c.id = t.client_id
      LEFT JOIN (
        SELECT
          tenant_id,
          client_id,
          MAX(id) AS last_message_id,
          MIN(
            CASE
              WHEN direction = 'in'
                AND is_read = 0
                AND message_id NOT LIKE 'assistant-auto-%'
                AND message_id NOT LIKE 'daily-welcome-%'
              THEN id
              ELSE NULL
            END
          ) AS first_unread_id,
          COUNT(*) AS message_count,
          SUM(
            CASE
              WHEN direction = 'in'
                AND is_read = 0
                AND message_id NOT LIKE 'assistant-auto-%'
                AND message_id NOT LIKE 'daily-welcome-%'
              THEN 1
              ELSE 0
            END
          ) AS unread_count
        FROM chat_messages
        WHERE tenant_id = ?${messageIdsClause}
        GROUP BY tenant_id, client_id
      ) s
        ON s.tenant_id = t.tenant_id AND s.client_id = t.client_id
      LEFT JOIN chat_messages m
        ON m.tenant_id = t.tenant_id
       AND m.client_id = t.client_id
       AND m.id = s.last_message_id
      LEFT JOIN chat_messages fu
        ON fu.tenant_id = t.tenant_id
       AND fu.client_id = t.client_id
       AND fu.id = s.first_unread_id
      WHERE t.tenant_id = ?${idsClause}
      ORDER BY t.updated_at DESC, t.client_id DESC
      ${paginationClause}
    `,
    params
  );
  return rows || [];
}

async function querySummaryRowsForPage(tenantId, { limit, cursor = null, offset = 0, query = "" } = {}) {
  await ensureChatCoreIndexes().catch(() => {});
  await ensureChatThreadTypingColumns().catch(() => {});
  await cleanupExpiredThreadTypingFlagsForTenant(tenantId).catch(() => {});
  const safeLimit = parsePositiveInt(
    limit,
    CHAT_SUMMARIES_PAGE_DEFAULT_LIMIT,
    1,
    CHAT_SUMMARIES_PAGE_MAX_LIMIT
  );
  const safeCursor = cursor && typeof cursor === "object" ? cursor : null;
  const safeQuery = String(query || "").trim().slice(0, 120);
  const safeQueryDigits = safeQuery.replace(/\D/g, "");
  const where = ["chat_threads.tenant_id = ?"];
  const params = [tenantId];
  if (safeQuery) {
    where.push("(COALESCE(NULLIF(TRIM(cust.name) COLLATE utf8mb4_unicode_ci, ''), NULLIF(TRIM(pc.name) COLLATE utf8mb4_unicode_ci, ''), IF(g.token_hash IS NOT NULL,'Гость','Аноним')) LIKE ? OR COALESCE(NULLIF(TRIM(g.phone), ''), NULLIF(TRIM(chat_threads.meta_phone), ''), NULLIF(TRIM(cust.phone) COLLATE utf8mb4_unicode_ci, '')) LIKE ?)");
    params.push(`%${safeQuery}%`, `%${safeQueryDigits || safeQuery}%`);
  }
  if (safeCursor) {
    where.push("(chat_threads.updated_at < ? OR (chat_threads.updated_at = ? AND chat_threads.client_id < ?))");
    params.push(safeCursor.updatedAt, safeCursor.updatedAt, safeCursor.clientId);
  }
  params.push(safeLimit);
  const safeOffset = safeCursor ? 0 : Math.max(0, Math.trunc(Number(offset) || 0));
  if (safeOffset > 0) params.push(safeOffset);

  const [threadRows] = await db.query(
    `
      SELECT
        chat_threads.client_id,
        chat_threads.updated_at,
        CASE WHEN cust.id IS NOT NULL THEN COALESCE(NULLIF(TRIM(cust.name) COLLATE utf8mb4_unicode_ci, ''), NULLIF(TRIM(chat_threads.meta_name), ''))
          WHEN g.token_hash IS NOT NULL THEN COALESCE(NULLIF(TRIM(pc.name) COLLATE utf8mb4_unicode_ci, ''),'Гость') ELSE 'Аноним' END AS meta_name,
        COALESCE(NULLIF(TRIM(g.phone), ''), NULLIF(TRIM(chat_threads.meta_phone), ''), NULLIF(TRIM(cust.phone) COLLATE utf8mb4_unicode_ci, '')) AS meta_phone,
        CASE WHEN cust.id IS NOT NULL THEN cust.photo ELSE pc.photo END AS client_photo,
        CASE WHEN cust.id IS NOT NULL THEN 'authorized' WHEN g.token_hash IS NOT NULL THEN 'guest' ELSE 'anonymous' END AS client_state,
        chat_threads.meta_last_welcome_day,
        chat_threads.typing_in_active,
        chat_threads.typing_in_text,
        chat_threads.typing_in_updated_at,
        chat_threads.typing_in_expires_at,
        chat_threads.typing_out_active,
        chat_threads.typing_out_text,
        chat_threads.typing_out_updated_at,
        chat_threads.typing_out_expires_at
      FROM chat_threads
      LEFT JOIN chat_visitor_identities v ON v.tenant_id=chat_threads.tenant_id AND v.client_id=chat_threads.client_id
      LEFT JOIN cust_guest_sessions g ON g.tenant_id=v.tenant_id AND g.token_hash=v.guest_session_hash
      LEFT JOIN cust_customers pc ON pc.tenant_id=chat_threads.tenant_id AND pc.id=(SELECT p.id FROM cust_customers p
        WHERE p.tenant_id=chat_threads.tenant_id AND p.phone=g.phone COLLATE utf8mb4_general_ci AND p.is_active=1 ORDER BY p.id LIMIT 1)
      LEFT JOIN cust_customers cust
        ON cust.tenant_id = chat_threads.tenant_id
       AND cust.id = chat_threads.client_id
      WHERE ${where.join(" AND ")}
      ORDER BY chat_threads.updated_at DESC, chat_threads.client_id DESC
      LIMIT ?${safeOffset > 0 ? " OFFSET ?" : ""}
    `,
    params
  );

  const rows = (Array.isArray(threadRows) ? threadRows : []).slice(0, safeLimit);
  const clientIds = rows
    .map((row) => normalizeClientId(row?.client_id))
    .filter(Boolean);
  if (!clientIds.length) return [];

  const clientPlaceholders = clientIds.map(() => "?").join(",");
  const [aggregateRows] = await db.query(
    `
      SELECT
        client_id,
        MAX(id) AS last_message_id,
        MIN(
          CASE
            WHEN direction = 'in'
              AND is_read = 0
              AND message_id NOT LIKE 'assistant-auto-%'
              AND message_id NOT LIKE 'daily-welcome-%'
            THEN id
            ELSE NULL
          END
        ) AS first_unread_id,
        COUNT(*) AS message_count,
        SUM(
          CASE
            WHEN direction = 'in'
              AND is_read = 0
              AND message_id NOT LIKE 'assistant-auto-%'
              AND message_id NOT LIKE 'daily-welcome-%'
            THEN 1
            ELSE 0
          END
        ) AS unread_count
      FROM chat_messages
      WHERE tenant_id = ? AND client_id IN (${clientPlaceholders})
      GROUP BY client_id
    `,
    [tenantId, ...clientIds]
  );

  const aggregateByClient = new Map();
  const lastMessageIds = [];
  (Array.isArray(aggregateRows) ? aggregateRows : []).forEach((row) => {
    const clientIdKey = normalizeClientId(row?.client_id);
    if (!clientIdKey) return;
    const messageCount = Number(row?.message_count || 0);
    const unreadCount = Number(row?.unread_count || 0);
    const lastMessageId = Number(row?.last_message_id || 0);
    const firstUnreadId = Number(row?.first_unread_id || 0);
    aggregateByClient.set(clientIdKey, {
      message_count: Number.isFinite(messageCount) && messageCount > 0 ? Math.trunc(messageCount) : 0,
      unread_count: Number.isFinite(unreadCount) && unreadCount > 0 ? Math.trunc(unreadCount) : 0,
      last_message_id: Number.isFinite(lastMessageId) && lastMessageId > 0 ? Math.trunc(lastMessageId) : 0,
      first_unread_id: Number.isFinite(firstUnreadId) && firstUnreadId > 0 ? Math.trunc(firstUnreadId) : 0,
    });
    if (lastMessageId > 0) lastMessageIds.push(lastMessageId);
    if (firstUnreadId > 0) lastMessageIds.push(firstUnreadId);
  });

  const messageByRowId = new Map();
  if (lastMessageIds.length) {
    const messagePlaceholders = lastMessageIds.map(() => "?").join(",");
    const [lastMessageRows] = await db.query(
      `
        SELECT
          id,
          message_id,
          client_id,
          created_at,
          text,
          attachment_json,
          direction,
          delivery_status,
          delivered_at,
          read_at
        FROM chat_messages
        WHERE tenant_id = ? AND id IN (${messagePlaceholders})
      `,
      [tenantId, ...lastMessageIds]
    );
    (Array.isArray(lastMessageRows) ? lastMessageRows : []).forEach((row) => {
      const rowId = Number(row?.id || 0);
      if (rowId > 0) messageByRowId.set(Math.trunc(rowId), row);
    });
  }

  return rows.map((row) => {
    const clientIdKey = normalizeClientId(row?.client_id);
    const aggregate = clientIdKey ? aggregateByClient.get(clientIdKey) : null;
    const lastMessageId = Number(aggregate?.last_message_id || 0);
    const firstUnreadId = Number(aggregate?.first_unread_id || 0);
    const lastMessage = lastMessageId > 0 ? messageByRowId.get(lastMessageId) : null;
    const firstUnread = firstUnreadId > 0 ? messageByRowId.get(firstUnreadId) : null;
    return {
      ...row,
      last_message_id: Number.isFinite(lastMessageId) && lastMessageId > 0 ? Math.trunc(lastMessageId) : 0,
      message_count: Number(aggregate?.message_count || 0),
      unread_count: Number(aggregate?.unread_count || 0),
      last_message_message_id: String(lastMessage?.message_id || ""),
      last_message_at: lastMessage?.created_at || null,
      last_message_text: lastMessage?.text || "",
      last_attachment_json: lastMessage?.attachment_json || "",
      last_message_direction: lastMessage?.direction || "",
      last_delivery_status: lastMessage?.delivery_status || "",
      last_delivered_at: lastMessage?.delivered_at || null,
      last_read_at: lastMessage?.read_at || null,
      first_unread_message_id: String(firstUnread?.message_id || ""),
    };
  });
}

async function listSummaries(tenantId, selectedClientIds = [], actorKey = "out") {
  const ids = (Array.isArray(selectedClientIds) ? selectedClientIds : [])
    .map((id) => normalizeClientId(id))
    .filter(Boolean);
  const rows = await querySummaryRows(tenantId, ids);

  const parsedRows = rows
    .map((row) => mapSummaryRow(row, actorKey))
    .filter((row) => Number.isFinite(Number(row.client_id)) && Number(row.client_id) > 0);
  await guestSessions.decorate(db,tenantId,parsedRows);

  if (!ids.length) return parsedRows;

  const byId = new Map(parsedRows.map((row) => [String(row.client_id), row]));
  const missingIds=ids.filter(id=>!byId.has(String(id)));
  if (missingIds.length) {
    const [customers]=await db.query(`SELECT id,name,phone,photo FROM cust_customers
      WHERE tenant_id=? AND id IN (${missingIds.map(()=>'?').join(',')})`,[tenantId,...missingIds]);
    const newRows=customers.map(customer=>mapSummaryRow({
      client_id:customer.id,client_state:'authorized',meta_name:customer.name,meta_phone:customer.phone,client_photo:customer.photo,
    },actorKey));
    await guestSessions.decorate(db,tenantId,newRows);
    for(const row of newRows)byId.set(String(row.client_id),row);
  }
  return ids.map((id) => {
    const existing = byId.get(String(id));
    if (existing) return existing;
    return {
      client_id: Number(id),
      updated_at: "",
      message_count: 0,
      unread_count: 0,
      last_message_at: "",
      last_message_text: "",
      typing_active: false,
      typing_text: "",
      typing_updated_at: "",
      typing_expires_at: "",
      typingActive: false,
      typingText: "",
      typingUpdatedAt: "",
      typingExpiresAt: "",
      meta: {},
    };
  });
}

async function listSummariesPage(tenantId, { limit, cursor: cursorRaw, offset = 0, query = "", actorKey = "out" } = {}) {
  const safeLimit = parsePositiveInt(
    limit,
    CHAT_SUMMARIES_PAGE_DEFAULT_LIMIT,
    1,
    CHAT_SUMMARIES_PAGE_MAX_LIMIT
  );
  const cursor = decodeSummariesCursor(cursorRaw);
  const safeOffset = cursor ? 0 : Math.max(0, Math.trunc(Number(offset) || 0));
  const safeQuery = String(query || "").trim().slice(0, 120);
  const cacheKey = getSummariesPageCacheKey(tenantId, safeLimit, cursorRaw || `offset:${safeOffset}`, safeQuery);
  const now = Date.now();
  const cachedEntry = cacheKey ? summariesPageRequestCache.get(cacheKey) : null;
  let rawPage = null;

  if (cachedEntry) {
    if (cachedEntry.value && Number(cachedEntry.expiresAt || 0) > now) {
      rawPage = cachedEntry.value;
    } else if (cachedEntry.promise) {
      rawPage = await cachedEntry.promise;
    } else {
      summariesPageRequestCache.delete(cacheKey);
    }
  }

  if (!rawPage) {
    const requestPromise = (async () => {
      const rows = await querySummaryRowsForPage(tenantId, {
        limit: safeLimit + 1,
        cursor,
        offset: safeOffset,
        query: safeQuery,
      });
      const normalizedRows = Array.isArray(rows) ? rows : [];

      return {
        rows: normalizedRows.slice(0, safeLimit),
        limit: safeLimit,
        hasMore: normalizedRows.length > safeLimit,
      };
    })();

    if (cacheKey) {
      summariesPageRequestCache.set(cacheKey, {
        promise: requestPromise,
        expiresAt: now + CHAT_SUMMARIES_PAGE_CACHE_TTL_MS,
      });
    }

    try {
      rawPage = await requestPromise;
    } catch (err) {
      if (cacheKey) {
        const currentEntry = summariesPageRequestCache.get(cacheKey);
        if (currentEntry && currentEntry.promise === requestPromise) {
          summariesPageRequestCache.delete(cacheKey);
        }
      }
      throw err;
    }

    if (cacheKey) {
      summariesPageRequestCache.set(cacheKey, {
        value: rawPage,
        expiresAt: Date.now() + CHAT_SUMMARIES_PAGE_CACHE_TTL_MS,
      });
    }
  }

  const mappedRows = (Array.isArray(rawPage?.rows) ? rawPage.rows : [])
    .map((row) => mapSummaryRow(row, actorKey))
    .filter((row) => Number.isFinite(Number(row.client_id)) && Number(row.client_id) > 0);
  await guestSessions.decorate(db,tenantId,mappedRows);

  return {
    rows: mappedRows,
    limit: safeLimit,
    offset: safeOffset,
    hasMore: rawPage?.hasMore === true,
    nextCursor: rawPage?.hasMore === true && rawPage.rows?.length
      ? encodeSummariesCursor(rawPage.rows[rawPage.rows.length - 1])
      : "",
  };
}

async function readTenantUpdatedAt(tenantId) {
  const [rows] = await db.query(
    `SELECT MAX(updated_at) AS updated_at
       FROM chat_threads
      WHERE tenant_id = ?`,
    [tenantId]
  );
  return toIsoOrEmpty(rows?.[0]?.updated_at);
}

function makeChatTempRouter() {
  const router = express.Router();
  startGuestRetentionTimer();

  router.use(async (req, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const chatEnabled = await isTenantChatWidgetEnabled(tenantId);
      const isPushRequest = String(req.path || "").startsWith("/push/");
      if (!chatEnabled && !isPushRequest) {
        return res.status(403).json({ ok: false, error: "CHAT_DISABLED" });
      }
      if (req.path !== "/identity") scheduleExpiredGuestThreadsCleanup(tenantId);
      return next();
    } catch (err) {
      console.error("chat-temp feature gate error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.post("/identity", async (req,res,next) => {
    if(!req.customerChatRequest)return res.sendStatus(404);
    res.set("Cache-Control","no-store");
    const tenantId=getTenantId(req);
    const customerToken=String(req.headers["x-customer-token"] || "").trim();
    const token=visitorCredential(req);
    const native=req.headers["x-chat-client"]==="native";
    const sendIdentity = (credential, data, issued = false) => {
      scheduleExpiredGuestThreadsCleanup(tenantId);
      if (!native) {
        res.clearCookie(CHAT_VISITOR_COOKIE,{path:"/api"});
        res.cookie(CHAT_VISITOR_COOKIE, credential, {
          httpOnly:true,sameSite:"lax",secure:req.secure,path:"/",maxAge:VISITOR_COOKIE_MAX_AGE_MS,
        });
      }
      return res.json({ok:true,data:{...data,...(native && issued ? {visitor_token:credential} : {})}});
    };
    try{
      const visitor=await readVisitor(db,tenantId,token,false,Boolean(customerToken && !customerToken.startsWith('g_')));
      if(!visitor && token){
        const [[old]]=await db.query(`SELECT client_id FROM chat_visitor_identities
          WHERE tenant_id=? AND token_hash=? AND claimed_at IS NULL AND session_completed_at IS NULL AND session_deleted_at IS NULL`,
          [tenantId,visitorHash(token)]);
        if(old && await expireVisitorConnection(db,tenantId,old.client_id)){
          clearThreadTypingState(tenantId,old.client_id);
          notifyThreadChange(tenantId,old.client_id,new Date().toISOString(),{messageChanged:true});
        }
      }
      if(customerToken && !customerToken.startsWith("g_")){
        const session=await resolveStrongChatSession(tenantId,customerToken);
        if(!session)return res.status(401).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
        const id=String(session.customer_id);
        let credential=visitor ? token : (await reserveVisitor(tenantId)).token;
        const mergedFrom=await claimVisitorThread(tenantId,credential,id,customerToken);
        const binding=await readVisitor(db,tenantId,credential);
        if(binding && (!binding.claimed_at || String(binding.claimed_customer_id)!==id)){
          if(!binding.claimed_at){
            await expireVisitorConnection(db,tenantId,binding.client_id);
          }
          credential=(await reserveVisitor(tenantId)).token;
        }
        await db.query(`UPDATE chat_visitor_identities SET active_session_id=?
          WHERE tenant_id=? AND token_hash=?`,[session.id,tenantId,visitorHash(credential)]);
        return sendIdentity(credential,{client_id:id,is_visitor:false,merged_from:mergedFrom},!visitor || credential!==token);
      }
      const guest=customerToken.startsWith("g_")
        ? await require("./helpers/customerAuth").getGuest(db,tenantId,customerToken,false,Number(req.headers["x-store-id"] || 1))
        : null;
      if(customerToken.startsWith('g_')&&!guest)return res.status(401).json({ok:false,error:'CHAT_IDENTITY_CHANGED'});
      if (visitor?.claimed_at && visitor.active_session_id) {
        await db.query("UPDATE chat_visitor_identities SET active_session_id=NULL WHERE tenant_id=? AND token_hash=?",
          [tenantId,visitorHash(token)]);
      }
      const sameGuest=!visitor?.guest_session_hash || guest && Buffer.from(visitor.guest_session_hash).equals(Buffer.from(guest.token_hash));
      if(visitor && !visitor.claimed_at && !sameGuest)await expireVisitorConnection(db,tenantId,visitor.client_id);
      const issued=visitor && !visitor.claimed_at && sameGuest ? null : await reserveVisitor(tenantId);
      const credential=issued?.token || token;
      const identityConn=await db.getConnection();
      try{
        await identityConn.beginTransaction();
        const current=await readVisitor(identityConn,tenantId,credential,true);
        if(!current || current.claimed_at)throw Object.assign(new Error('CHAT_IDENTITY_CHANGED'),{status:409});
        await identityConn.query(`UPDATE chat_visitor_identities SET guest_session_hash=?,is_client_chat=IF(?,1,is_client_chat)
          WHERE tenant_id=? AND token_hash=? AND claimed_at IS NULL`,[guest?.token_hash || null,Boolean(guest),tenantId,visitorHash(credential)]);
        if(current.session_started_at)await guestSessions.start(identityConn,tenantId,current.client_id);
        await identityConn.commit();
      }catch(error){await identityConn.rollback();throw error;}finally{identityConn.release();}
      const profileUpdatedAt = new Date();
      const currentClientId = String(issued?.clientId || visitor.client_id);
      const [profileUpdate] = await db.query('UPDATE chat_threads SET updated_at=? WHERE tenant_id=? AND client_id=?',
        [profileUpdatedAt,tenantId,currentClientId]);
      if (profileUpdate.affectedRows) notifyThreadChange(tenantId,currentClientId,profileUpdatedAt.toISOString(),{messageChanged:true});
      return sendIdentity(credential,{client_id:String(issued?.clientId || visitor.client_id),is_visitor:true,
        session_started:Boolean(!issued && visitor?.session_started_at)},Boolean(issued));
    }catch(error){return next(error);}
  });

  router.get("/media/:root/:tenant/:owner/:year/:month/:file", (req,res,next) => {
    const {root,tenant,owner,year,month,file} = req.params;
    if (root !== "static" && root !== "uploads") return res.sendStatus(404);
    req.chatAttachmentPath = "/" + [tenant,owner,year,month,file].join("/");
    req.chatAttachmentRoot = root;
    return serveChatAttachment(req,res,next);
  });

  router.use(async (req,res,next) => {
    if(!req.customerChatRequest)return next();
    res.set("Cache-Control","no-store");
    const route=String(req.path || "");
    const method=req.method;
    if(route==="/push/public-key" && method==="GET")return next();
    const thread=route.match(/^\/thread\/([0-9]+)(\/.*)?$/);
    const suffix=thread?.[2] || "";
    const threadAllowed=thread && (
      method==="GET" && ["","/meta","/diff","/stream"].includes(suffix)
      || method==="POST" && ["/typing","/messages","/messages/read"].includes(suffix)
      || method==="PATCH" && suffix==="/meta"
      || ["PATCH","DELETE"].includes(method) && /^\/messages\/[^/]+$/.test(suffix));
    const ownerRoute=threadAllowed || [
      "POST /attachment","GET /unread","GET /unread/stream",
      "POST /push/subscribe","POST /push/unsubscribe","GET /push/preferences","PUT /push/preferences",
    ].includes(method+" "+route);
    if(!ownerRoute)return res.status(403).json({ok:false,error:"CHAT_OPERATION_FORBIDDEN"});
    try{
      const owner=await customerChatOwner(req);
      if(!owner)return res.status(401).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
      if(thread && normalizeClientId(thread[1])!==owner.id){
        return res.status(403).json({ok:false,error:"CHAT_THREAD_FORBIDDEN"});
      }
      req.chatOwner=owner;
      if (route.endsWith("/stream")) {
        let pending;
        res.locals.checkChatStreamOwner = () => {
          if (!pending) pending = customerChatOwner(req)
            .then(async current => {
              if (current?.id !== owner.id || current.sessionId !== owner.sessionId) return false;
              if (current.isVisitor) return true;
              const binding = await readVisitor(db,getTenantId(req),visitorCredential(req));
              return String(binding?.active_session_id) === String(owner.sessionId);
            })
            .finally(() => { pending = null; });
          return pending;
        };
        if (!await res.locals.checkChatStreamOwner()) {
          return res.status(401).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
        }
      }
      return next();
    }catch(error){return next(error);}
  });

  router.use((req,res,next)=>{
    if(['GET','HEAD'].includes(req.method))return next();
    const messages=Array.isArray(req.body?.messages)?req.body.messages:[];
    const ids=Array.isArray(req.body?.message_ids)?req.body.message_ids:[];
    let route=String(req.path);
    try{route=decodeURIComponent(route);}catch{return res.status(400).json({ok:false,error:'BAD_MESSAGE_ID'});}
    const projected=value=>String(value || '').startsWith('history:');
    if(route.includes('/messages/history:') || projected(req.body?.message?.id)
      || projected(req.body?.message?.replyTo?.id) || projected(req.body?.replyTo?.id)
      || messages.some(message=>projected(message?.id)||projected(message?.replyTo?.id)) || ids.some(projected)){
      return res.status(403).json({ok:false,error:'CHAT_HISTORY_READ_ONLY'});
    }
    next();
  });

  router.post("/thread/merge", async (req, res) => {
    const tenantId = getTenantId(req);
    const fromClientId = normalizeClientId(req.body?.from_client_id || req.body?.fromClientId);
    const toClientId = normalizeClientId(req.body?.to_client_id || req.body?.toClientId);

    if (!fromClientId) return res.status(400).json({ ok: false, error: "FROM_CLIENT_ID_REQUIRED" });
    if (!toClientId) return res.status(400).json({ ok: false, error: "TO_CLIENT_ID_REQUIRED" });
    if (fromClientId === toClientId) {
      return res.json({
        ok: true,
        data: {
          merged: false,
          from_client_id: Number(fromClientId),
          to_client_id: Number(toClientId),
          updated_at: "",
          message_count: 0,
          meta: {},
        },
      });
    }

    try {
      const merged = await mergeThreadIntoClientAndNotify(tenantId, fromClientId, toClientId);
      return res.json({ ok: true, data: merged });
    } catch (err) {
      console.error("chat-temp POST /thread/merge error:", err);
      if(err.status===409)return res.status(409).json({ok:false,error:err.message});
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.post("/attachment", attachmentUpload.single("file"), async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = req.chatOwner?.id || normalizeClientId(req.body?.client_id || req.query?.client_id || 0) || "0";
      if (!req.file) return res.status(400).json({ ok: false, error: "FILE_REQUIRED" });
      const attachment = await storeChatAttachmentImage({
        file: req.file,
        tenantId,
        clientId,
      });
      if (!attachment) return res.status(400).json({ ok: false, error: "ATTACHMENT_INVALID" });
      return res.json({ ok: true, data: { attachment } });
    } catch (err) {
      console.error("chat-temp POST /attachment error:", err);
      const msg = String(err?.message || "");
      if (msg === "UNSUPPORTED_FILE_TYPE") return res.status(415).json({ ok: false, error: msg });
      if (msg === "FILE_REQUIRED") return res.status(400).json({ ok: false, error: msg });
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.post("/thread/:clientId/typing", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = normalizeClientId(req.params.clientId);
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

      const actorKey = getRequestReactionActor(req);
      const actor = actorKey === "in" ? "in" : "out";
      const requestedActive = req.body?.typing === true || req.body?.active === true;
      if(requestedActive)await guestSessions.assertWritable(db,tenantId,clientId);
      const requestedText = sanitizeTypingText(
        req.body?.text
        || req.body?.phrase
        || req.body?.label
        || ""
      );

      const previousEntry = getThreadTypingEntry(tenantId, clientId);
      const previousActorState = previousEntry && previousEntry[actor]
        ? { ...previousEntry[actor] }
        : { active: false, text: "", expiresAtMs: 0 };
      const previousActiveNow = previousActorState.active === true
        && Number(previousActorState.expiresAtMs || 0) > Date.now();
      const previousText = sanitizeTypingText(previousActorState.text || "");

      const selfTyping = setThreadTypingForActor(
        tenantId,
        clientId,
        actorKey,
        requestedActive,
        requestedText
      );
      const nowMs = Date.now();
      const coalesceKey = getThreadTypingCoalesceKey(tenantId, clientId, actor);
      const coalesceState = threadTypingCoalesceState.get(coalesceKey) || {
        lastPersistAt: 0,
        lastNotifyAt: 0,
      };
      const nextActive = selfTyping?.active === true;
      const nextText = sanitizeTypingText(selfTyping?.text || "");
      const isHeartbeat = nextActive && previousActiveNow && previousText === nextText;

      let shouldPersist = true;
      let shouldNotify = true;
      if (isHeartbeat) {
        shouldPersist = (nowMs - Number(coalesceState.lastPersistAt || 0)) >= CHAT_TYPING_HEARTBEAT_COALESCE_MS;
        shouldNotify = (nowMs - Number(coalesceState.lastNotifyAt || 0)) >= CHAT_TYPING_HEARTBEAT_COALESCE_MS;
      }

      if (shouldPersist) {
        await persistThreadTypingState(tenantId, clientId, actorKey, selfTyping);
        coalesceState.lastPersistAt = nowMs;
      }

      const peerTyping = getPeerTypingForActor(tenantId, clientId, actorKey);
      if (shouldNotify) {
        notifyThreadChange(tenantId, clientId, "", {
          messageChanged: false,
          typingChanged: true,
        });
        coalesceState.lastNotifyAt = nowMs;
      }

      if (nextActive) {
        threadTypingCoalesceState.set(coalesceKey, coalesceState);
      } else {
        threadTypingCoalesceState.delete(coalesceKey);
      }

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          self_typing: selfTyping,
          peer_typing: peerTyping,
        },
      });
    } catch (err) {
      console.error("chat-temp POST /thread/:clientId/typing error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/thread/:clientId/stream", async (req, res) => {
    const tenantId = getTenantId(req);
    const clientId = normalizeClientId(req.params.clientId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

    const actorKey = getRequestReactionActor(req);

    try {
      const currentMeta = await readThreadMeta(tenantId, clientId);
      const currentUpdatedAt = toIsoOrEmpty(currentMeta?.updated_at);
      const currentTyping = getPeerTypingForActor(tenantId, clientId, actorKey);
      const threadKey = getThreadKey(tenantId, clientId);

      initializeSseResponse(req, res);

      const subscriber = createSseSubscriber(res, "thread", (payload = {}) => ({
        client_id: Number(clientId),
        changed: payload.changed === true,
        message_changed: payload.message_changed === true,
        typing_changed: payload.typing_changed === true,
        updated_at: String(payload.updated_at || ""),
        read_direction: String(payload.read_direction || ""),
        read_message_ids: Array.isArray(payload.read_message_ids)
          ? payload.read_message_ids.map((id) => String(id || "").trim()).filter(Boolean)
          : [],
        read_at: String(payload.read_at || ""),
        typing: getPeerTypingForActor(tenantId, clientId, actorKey),
        timeout: false,
      }));

      if (req.customerChatRequest) {
        let revision = currentUpdatedAt;
        subscriber.refresh = async () => {
          scheduleExpiredGuestThreadsCleanup(tenantId);
          const next = toIsoOrEmpty((await readThreadMeta(tenantId,clientId))?.updated_at);
          if (next === revision) return;
          revision = next;
          subscriber.send({changed:true,message_changed:true,updated_at:next});
        };
      }
      addSseSubscriber(threadSseSubscribers, threadKey, subscriber);
      startSseHeartbeat(subscriber);

      subscriber.send({
        changed: false,
        message_changed: false,
        typing_changed: Boolean(currentTyping?.updated_at),
        updated_at: currentUpdatedAt,
      });

      const cleanup = () => {
        stopSseHeartbeat(subscriber);
        removeSseSubscriber(threadSseSubscribers, threadKey, subscriber);
      };

      req.on("close", cleanup);
      res.on("close", cleanup);
    } catch (err) {
      console.error("chat-temp GET /thread/:clientId/stream error:", err);
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
      }
      try { res.end(); } catch {}
    }
  });

  router.get("/thread/:clientId/wait", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = normalizeClientId(req.params.clientId);
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

      const since = String(req.query.since || "").trim();
      const actorKey = getRequestReactionActor(req);
      const typingSince = String(req.query.typing_since || "").trim();
      const timeoutMs = Number(req.query.timeout_ms || req.query.timeout || 20000);

      const currentMeta = await readThreadMeta(tenantId, clientId);
      const currentUpdatedAt = toIsoOrEmpty(currentMeta?.updated_at);
      const currentTyping = getPeerTypingForActor(tenantId, clientId, actorKey);
      const currentTypingUpdatedAt = String(currentTyping?.updated_at || "");

      const messageChangedNow = (!since && !!currentUpdatedAt)
        || (!!since && String(currentUpdatedAt || "") !== since);
      const typingChangedNow = !!currentTypingUpdatedAt
        && String(currentTypingUpdatedAt || "") !== String(typingSince || "");

      if (messageChangedNow || typingChangedNow) {
        return res.json({
          ok: true,
          data: {
            client_id: Number(clientId),
            changed: true,
            message_changed: messageChangedNow,
            typing_changed: typingChangedNow,
            updated_at: currentUpdatedAt,
            typing: currentTyping,
            timeout: false,
          },
        });
      }

      const waitResult = await waitForThreadChange(tenantId, clientId, timeoutMs);
      if(!await requireCurrentChatOwner(req,res))return;
      const nextMeta = await readThreadMeta(tenantId, clientId);
      const nextUpdatedAt = toIsoOrEmpty(nextMeta?.updated_at);
      const nextTyping = getPeerTypingForActor(tenantId, clientId, actorKey);
      const nextTypingUpdatedAt = String(nextTyping?.updated_at || "");

      const messageChanged = waitResult?.messageChanged === true
        || String(nextUpdatedAt || "") !== String(since || "");
      const typingChanged = waitResult?.typingChanged === true
        || String(nextTypingUpdatedAt || "") !== String(typingSince || "");
      const changed = messageChanged || typingChanged;

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          changed,
          message_changed: messageChanged,
          typing_changed: typingChanged,
          updated_at: nextUpdatedAt,
          read_direction: String(waitResult?.readDirection || ""),
          read_message_ids: Array.isArray(waitResult?.readMessageIds)
            ? waitResult.readMessageIds.map((id) => String(id || "").trim()).filter(Boolean)
            : [],
          read_at: String(waitResult?.readAt || ""),
          typing: nextTyping,
          timeout: waitResult?.timeout === true,
        },
      });
    } catch (err) {
      if (isTransientDbConnectionError(err)) {
        console.warn("chat-temp wait transient DB disconnect:", err?.code || err?.message || err);
        return res.json({
          ok: true,
          data: {
            client_id: Number(normalizeClientId(req.params.clientId) || 0),
            changed: false,
            message_changed: false,
            typing_changed: false,
            updated_at: "",
            typing: null,
            timeout: true,
          },
        });
      }
      console.error("chat-temp GET /thread/:clientId/wait error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/push/public-key", async (req, res) => {
    return res.json({
      ok: true,
      data: {
        enabled: webPushEnabled,
        public_key: webPushEnabled ? WEB_PUSH_VAPID_PUBLIC_KEY : "",
      },
    });
  });

  router.post("/push/subscribe", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const storeId = Math.max(1, Math.trunc(Number(req.headers["x-store-id"] || req.query.store_id || 1)) || 1);
      const actorKey = getRequestReactionActor(req);
      const clientIdRaw = req.body?.client_id ?? req.body?.clientId ?? req.query?.client_id ?? "";
      const clientId = normalizePushClientId(
        req.chatOwner?.id || clientIdRaw,
        actorKey
      );
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
      const subscription = sanitizePushSubscription(req.body?.subscription || req.body || {});
      if (!subscription) return res.status(400).json({ ok: false, error: "SUBSCRIPTION_INVALID" });
      const isExpoToken = /^ExponentPushToken\[.+\]$/i.test(subscription.endpoint) || /^ExpoPushToken\[.+\]$/i.test(subscription.endpoint);
      if (!webPushEnabled && !isExpoToken) {
        return res.status(503).json({ ok: false, error: "PUSH_DISABLED" });
      }
      const userAgent=String(req.headers["user-agent"] || "");
      if(req.chatOwner){
        await ensurePushSubscriptionsTable();
        const conn=await db.getConnection();
        try{
          await conn.beginTransaction();
          await lockCustomerChatOwner(req,conn);
          await upsertPushSubscription(tenantId,storeId,clientId,actorKey,subscription,userAgent,conn);
          await conn.query(`UPDATE chat_push_subscriptions SET customer_session_id=?
            WHERE tenant_id=? AND client_id=? AND actor='in' AND endpoint_hash=?`,
          [req.chatOwner.sessionId || null,tenantId,clientId,hashPushEndpoint(subscription.endpoint)]);
          await conn.commit();
        }catch(error){await conn.rollback();throw error;}
        finally{conn.release();}
      }else await upsertPushSubscription(tenantId,storeId,clientId,actorKey,subscription,userAgent);
      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          actor: actorKey === "in" ? "in" : "out",
          enabled: true,
        },
      });
    } catch (err) {
      console.error("chat-temp POST /push/subscribe error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/push/preferences", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const storeId = Number(req.headers["x-store-id"] || req.query.store_id || 0);
      const clientId = await resolveIncomingActorClientId(req, tenantId);
      if (!clientId || !storeId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
      await ensurePushSubscriptionsTable();
      const statuses = await listOrderStatuses(tenantId, storeId);
      const [rows] = await db.query(
        `SELECT push_chat_enabled, push_important_enabled, push_orders_enabled, push_order_status_ids_json
           FROM chat_push_subscriptions WHERE tenant_id=? AND store_id=? AND client_id=? AND actor='in' ORDER BY updated_at DESC LIMIT 1`,
        [Number(tenantId), Number(storeId), Number(clientId)]
      );
      const [[customerPreferences]] = await db.query('SELECT JSON_EXTRACT(notification_preferences_json, ?) preferences FROM cust_customers WHERE tenant_id=? AND id=?', [`$."${Number(storeId)}"`,Number(tenantId),Number(clientId)]);
      if (customerPreferences?.preferences != null) {
        const saved = typeof customerPreferences.preferences === 'string' ? JSON.parse(customerPreferences.preferences) : customerPreferences.preferences;
        return res.json({ok:true,data:{statuses,preferences:normalizePushPreferences(saved,statuses)}});
      }
      const row = rows?.[0] || {};
      let ids;
      if(row.push_order_status_ids_json!=null)ids=JSON.parse(row.push_order_status_ids_json);
      return res.json({ ok: true, data: { statuses, preferences: normalizePushPreferences({ chat: Number(row.push_chat_enabled) !== 0, important: Number(row.push_important_enabled) !== 0, orders: Number(row.push_orders_enabled) !== 0, orderStatusIds: ids }, statuses) } });
    } catch (err) {
      console.error("chat-temp GET /push/preferences error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.put("/push/preferences", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const storeId = Number(req.headers["x-store-id"] || req.query.store_id || 0);
      const clientId = await resolveIncomingActorClientId(req, tenantId);
      if (!clientId || !storeId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
      const statuses = await listOrderStatuses(tenantId, storeId);
      const preferences = normalizePushPreferences(req.body?.preferences, statuses);
      await ensurePushSubscriptionsTable();
      const [savedCustomer] = await db.query(`UPDATE cust_customers SET notification_preferences_json=JSON_SET(COALESCE(notification_preferences_json,JSON_OBJECT()),?,CAST(? AS JSON)) WHERE tenant_id=? AND id=?`,
        [`$."${Number(storeId)}"`,JSON.stringify(preferences),Number(tenantId),Number(clientId)]);
      const [updated] = await db.query(
        `UPDATE chat_push_subscriptions SET push_chat_enabled=?, push_important_enabled=?, push_orders_enabled=?, push_order_status_ids_json=? WHERE tenant_id=? AND store_id=? AND client_id=? AND actor='in'`,
        [preferences.chat ? 1 : 0, preferences.important ? 1 : 0, preferences.orders ? 1 : 0, JSON.stringify(preferences.orderStatusIds), Number(tenantId), Number(storeId), Number(clientId)]
      );
      if(!updated.affectedRows && !savedCustomer.affectedRows){
        const [[subscription]]=await db.query("SELECT id FROM chat_push_subscriptions WHERE tenant_id=? AND store_id=? AND client_id=? AND actor='in' LIMIT 1",[Number(tenantId),Number(storeId),Number(clientId)]);
        if(!subscription)return res.status(409).json({ok:false,error:'PUSH_SUBSCRIPTION_REQUIRED'});
      }
      if (!preferences.important) {
        await db.query(
          `UPDATE mkt_customer_notification_consents
           SET notifications_enabled=0, revoked_at=NOW(3)
           WHERE tenant_id=? AND store_id=? AND customer_id=? AND source_key='subscription'`,
          [Number(tenantId), Number(storeId), Number(clientId)]
        );
      }
      return res.json({ ok: true, data: { preferences } });
    } catch (err) {
      console.error("chat-temp PUT /push/preferences error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.post("/push/unsubscribe", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const subscription = sanitizePushSubscription(req.body?.subscription || req.body || {});
      const endpoint = subscription ? subscription.endpoint : String(req.body?.endpoint || "").trim();
      if (!endpoint) return res.status(400).json({ ok: false, error: "ENDPOINT_REQUIRED" });
      if(req.chatOwner){
        await ensurePushSubscriptionsTable();
        await db.query("DELETE FROM chat_push_subscriptions WHERE tenant_id=? AND client_id=? AND actor='in' AND endpoint_hash=?",
          [tenantId,req.chatOwner.id,crypto.createHash("sha256").update(endpoint).digest("hex")]);
      }else await deletePushSubscriptionByEndpoint(tenantId, endpoint, actorKey);
      return res.json({ ok: true, data: { unsubscribed: true } });
    } catch (err) {
      console.error("chat-temp POST /push/unsubscribe error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.post("/thread/:clientId/messages", async (req, res) => {
    const tenantId = getTenantId(req);
    let clientId = normalizeClientId(req.params.clientId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
    const actorKey = getRequestReactionActor(req);

    const message = sanitizeMessage(req.body?.message || req.body || {});
    if (!message || !normalizeMessageId(message.id)) {
      return res.status(400).json({ ok: false, error: "MESSAGE_INVALID" });
    }

    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      clientId=await lockCustomerChatOwner(req,conn);
      const visitorSession=await guestSessions.read(conn,tenantId,clientId,true);
      if(visitorSession && !visitorSession.session_started_at){
        const ordinary=message.direction==='in' && !/^(assistant-auto-|daily-welcome-)/.test(message.id);
        if(!ordinary){
          await conn.commit();conn.release();conn=null;
          return res.json({ok:true,data:{client_id:Number(clientId),deferred:true}});
        }
        await guestSessions.start(conn,tenantId,clientId);
      }
      const replayOrigin=normalizeClientId(req.body?.origin_client_id);
      if(req.customerChatRequest && replayOrigin){
        const binding=await readVisitor(conn,tenantId,visitorCredential(req),true);
        if(!binding?.claimed_at || String(binding.client_id)!==replayOrigin || String(binding.claimed_customer_id)!==clientId){
          throw Object.assign(new Error('CHAT_IDENTITY_CHANGED'),{status:409});
        }
        req.chatMutationSourceId=replayOrigin;
      }
      message.id=await canonicalMutationMessageId(req,conn,tenantId,clientId,message.id);
      if(replayOrigin && req.customerChatRequest){
        const existing=await readSingleMessageRow(tenantId,clientId,message.id,conn);
        if(existing){
          const meta=await readThreadMeta(tenantId,clientId,conn);
          await conn.commit();conn.release();conn=null;
          return res.json({ok:true,data:{client_id:Number(clientId),updated_at:toIsoOrEmpty(meta?.updated_at),message:customerOrderCardReferences(req,mapDbMessageRowToApi(existing))}});
        }
      }
      const updatedAt = new Date();

      await ensureThreadRow(conn, tenantId, clientId, {
        meta: sanitizeMeta(req.body?.meta || {}),
        updatedAt,
      });
      await upsertSingleThreadMessage(conn, tenantId, clientId, message);
      await touchThreadUpdatedAt(conn, tenantId, clientId, updatedAt);

      const row = await readSingleMessageRow(tenantId, clientId, message.id, conn);
      await conn.commit();
      conn.release();
      conn = null;
      const stoppedTypingState = setThreadTypingForActor(tenantId, clientId, actorKey, false, "");
      await persistThreadTypingState(tenantId, clientId, actorKey, stoppedTypingState);
      notifyThreadChange(tenantId, clientId, updatedAt.toISOString(), {
        messageChanged: true,
        typingChanged: true,
      });
      scheduleTenantUnreadRefresh(tenantId);
      const responseMessage = row ? mapDbMessageRowToApi(row) : message;
      const senderActorForPush = resolvePushSenderActor(responseMessage, actorKey);
      notifyPushPeerAboutMessage(tenantId, clientId, senderActorForPush, responseMessage).catch((err) => {
        console.error("chat-temp push notify error:", err && err.message ? err.message : err);
      });

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          updated_at: updatedAt.toISOString(),
          message: responseMessage,
        },
      });
    } catch (err) {
      if (conn) {
        try { await conn.rollback(); } catch {}
        conn.release();
      }
      if (err.status === 409) return res.status(409).json({ ok: false, error: "CHAT_IDENTITY_CHANGED" });
      console.error("chat-temp POST /thread/:clientId/messages error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.patch("/thread/:clientId/messages/:messageId", async (req, res) => {
    const tenantId = getTenantId(req);
    let clientId = normalizeClientId(req.params.clientId);
    let messageId = normalizeMessageId(req.params.messageId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
    if (!messageId) return res.status(400).json({ ok: false, error: "MESSAGE_ID_REQUIRED" });

    const actorKey = getRequestReactionActor(req);
    const patch = req.body?.patch && typeof req.body.patch === "object"
      ? req.body.patch
      : (req.body && typeof req.body === "object" ? req.body : {});

    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      clientId=await lockCustomerChatOwner(req,conn);
      messageId=await canonicalMutationMessageId(req,conn,tenantId,clientId,messageId);

      const existingRow = await readSingleMessageRow(tenantId, clientId, messageId, conn);
      if (!existingRow) {
        await conn.rollback();
        conn.release();
        conn = null;
        return res.status(404).json({ ok: false, error: "MESSAGE_NOT_FOUND" });
      }

      const existingMessage = mapDbMessageRowToApi(existingRow);
      const hiddenPatchRequested = Object.prototype.hasOwnProperty.call(patch, "hidden");
      const hiddenPatchValue = patch.hidden === true;
      const nextMessage = applyMessagePatch(existingMessage, patch, actorKey);
      if (!nextMessage && !hiddenPatchRequested) {
        await conn.rollback();
        conn.release();
        conn = null;
        return res.status(400).json({ ok: false, error: "PATCH_INVALID" });
      }

      const updatedAt = new Date();
      await ensureThreadRow(conn, tenantId, clientId, {
        meta: sanitizeMeta(req.body?.meta || {}),
        updatedAt,
      });
      if (nextMessage) {
        await upsertSingleThreadMessage(conn, tenantId, clientId, nextMessage);
      }
      if (hiddenPatchRequested) {
        await setMessageHiddenForActor(
          conn,
          tenantId,
          clientId,
          messageId,
          actorKey,
          hiddenPatchValue
        );
      }
      await touchThreadUpdatedAt(conn, tenantId, clientId, updatedAt);

      const row = await readSingleMessageRow(tenantId, clientId, messageId, conn);
      await conn.commit();
      conn.release();
      conn = null;
      notifyThreadChange(tenantId, clientId, updatedAt.toISOString());
      scheduleTenantUnreadRefresh(tenantId);

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          updated_at: updatedAt.toISOString(),
          message: customerOrderCardReferences(req, row ? mapDbMessageRowToApi(row) : (nextMessage || existingMessage)),
        },
      });
    } catch (err) {
      if (conn) {
        try { await conn.rollback(); } catch {}
        conn.release();
      }
      if(err.status===409)return res.status(409).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
      console.error("chat-temp PATCH /thread/:clientId/messages/:messageId error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.post("/thread/:clientId/messages/read", async (req, res) => {
    const tenantId = getTenantId(req);
    let clientId = normalizeClientId(req.params.clientId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

    const ids = (Array.isArray(req.body?.message_ids) ? req.body.message_ids : [])
      .map((id) => normalizeMessageId(id))
      .filter(Boolean);
    const hasFilterIds = ids.length > 0;

    const actorKey = getRequestReactionActor(req);
    const unreadDirection = actorKey === "in" ? "out" : "in";

    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      clientId=await lockCustomerChatOwner(req,conn);
      for(let index=0;index<ids.length;index++)ids[index]=await canonicalMutationMessageId(req,conn,tenantId,clientId,ids[index]);

      const updatedAt = new Date();
      const readAt = new Date();
      let changedIds = hasFilterIds ? ids.slice() : [];

      let query = `
        UPDATE chat_messages
           SET is_read = 1,
               delivery_status = 'read',
               delivered_at = COALESCE(delivered_at, ?),
               read_at = COALESCE(read_at, ?)
         WHERE tenant_id = ? AND client_id = ? AND direction = ? AND is_read = 0
      `;
      const params = [readAt, readAt, tenantId, clientId, unreadDirection];
      if (hasFilterIds) {
        query += ` AND message_id IN (${ids.map(() => "?").join(",")})`;
        params.push(...ids);
      }
      const [result] = await conn.query(query, params);
      const changed = Number(result?.affectedRows || 0) > 0;

      if (changed) {
        if (!changedIds.length) {
          const [readRows] = await conn.query(
            `SELECT message_id
               FROM chat_messages
              WHERE tenant_id = ? AND client_id = ? AND direction = ? AND read_at = ?`,
            [tenantId, clientId, unreadDirection, readAt]
          );
          changedIds = (Array.isArray(readRows) ? readRows : [])
            .map((row) => String(row?.message_id || "").trim())
            .filter(Boolean);
        }
        await ensureThreadRow(conn, tenantId, clientId, {
          meta: sanitizeMeta(req.body?.meta || {}),
          updatedAt,
        });
        await touchThreadUpdatedAt(conn, tenantId, clientId, updatedAt);
      }

      await conn.commit();
      conn.release();
      conn = null;
      if (changed) {
        notifyThreadChange(tenantId, clientId, updatedAt.toISOString(), {
          readDirection: unreadDirection,
          readMessageIds: changedIds,
          readAt: readAt.toISOString(),
        });
        scheduleTenantUnreadRefresh(tenantId);
      }

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          changed,
          updated_at: changed ? updatedAt.toISOString() : "",
        },
      });
    } catch (err) {
      if (conn) {
        try { await conn.rollback(); } catch {}
        conn.release();
      }
      if(err.status===409)return res.status(409).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
      console.error("chat-temp POST /thread/:clientId/messages/read error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.delete("/thread/:clientId/messages", async (req, res) => {
    if (req.customerChatRequest) return res.status(403).json({ok:false,error:'CHAT_OPERATION_FORBIDDEN'});
    const tenantId = getTenantId(req);
    const clientId = normalizeClientId(req.params.clientId);
    if (!clientId) return res.status(400).json({ok:false,error:'CLIENT_ID_REQUIRED'});
    let conn;
    try {
      await ensureHiddenMessagesTable();
      conn = await db.getConnection();
      await conn.beginTransaction();
      const session = await guestSessions.read(conn, tenantId, clientId, true);
      if (session?.claimed_at || session?.session_deleted_at) throw Object.assign(new Error('CHAT_IDENTITY_CHANGED'), {status:409});
      const [[thread]] = await conn.query('SELECT client_id FROM chat_threads WHERE tenant_id=? AND client_id=? FOR UPDATE', [tenantId,clientId]);
      const updatedAt = new Date();
      if (thread) {
        if (req.body?.delete_for_client === false) {
          await conn.query(`INSERT IGNORE INTO chat_message_hidden (tenant_id,client_id,message_id,actor)
            SELECT tenant_id,client_id,message_id,'out' FROM chat_messages WHERE tenant_id=? AND client_id=?`, [tenantId,clientId]);
        } else {
          const [attachments] = await conn.query('SELECT attachment_json FROM chat_messages WHERE tenant_id=? AND client_id=? AND attachment_json IS NOT NULL', [tenantId,clientId]);
          const files = [...new Set(attachments.map(row => chatAttachmentFile(parseJsonObject(row.attachment_json)?.url)?.resource).filter(Boolean))].sort();
          for (const file of files) await conn.query('INSERT IGNORE INTO chat_attachment_gc(tenant_id,path) VALUES (?,?)', [tenantId,file]);
          await conn.query('DELETE FROM chat_message_hidden WHERE tenant_id=? AND client_id=?', [tenantId,clientId]);
          await conn.query('DELETE FROM chat_messages WHERE tenant_id=? AND client_id=?', [tenantId,clientId]);
        }
        await touchThreadUpdatedAt(conn, tenantId, clientId, updatedAt);
      }
      await conn.commit();
      conn.release();conn = null;
      if (thread) {
        notifyThreadChange(tenantId, clientId, updatedAt.toISOString());
        scheduleTenantUnreadRefresh(tenantId);
      }
      return res.json({ok:true,data:{client_id:Number(clientId),updated_at:thread?updatedAt.toISOString():''}});
    } catch (error) {
      if (conn) { try { await conn.rollback(); } catch {} conn.release(); }
      console.error('chat-temp clear thread error:', error.code || error.message);
      return res.status(error.status === 409 ? 409 : 500).json({ok:false,error:error.status === 409 ? error.message : 'SERVER_ERROR'});
    }
  });

  router.delete("/thread/:clientId/messages/:messageId", async (req, res) => {
    const tenantId = getTenantId(req);
    let clientId = normalizeClientId(req.params.clientId);
    let messageId = normalizeMessageId(req.params.messageId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
    if (!messageId) return res.status(400).json({ ok: false, error: "MESSAGE_ID_REQUIRED" });

    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      clientId=await lockCustomerChatOwner(req,conn);
      messageId=await canonicalMutationMessageId(req,conn,tenantId,clientId,messageId);
      const updatedAt = new Date();

      const [result] = await conn.query(
        `DELETE FROM chat_messages
          WHERE tenant_id = ? AND client_id = ? AND message_id = ?`,
        [tenantId, clientId, messageId]
      );
      const changed = Number(result?.affectedRows || 0) > 0;
      if (changed) {
        await ensureThreadRow(conn, tenantId, clientId, {
          meta: sanitizeMeta(req.body?.meta || {}),
          updatedAt,
        });
        await touchThreadUpdatedAt(conn, tenantId, clientId, updatedAt);
      }

      await conn.commit();
      conn.release();
      conn = null;
      if (changed) {
        notifyThreadChange(tenantId, clientId, updatedAt.toISOString());
        scheduleTenantUnreadRefresh(tenantId);
      }

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          message_id: messageId,
          deleted: changed,
          updated_at: changed ? updatedAt.toISOString() : "",
        },
      });
    } catch (err) {
      if (conn) {
        try { await conn.rollback(); } catch {}
        conn.release();
      }
      if(err.status===409)return res.status(409).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
      console.error("chat-temp DELETE /thread/:clientId/messages/:messageId error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/thread/:clientId/meta", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = normalizeClientId(req.params.clientId);
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

      const metaRow = await readThreadMeta(tenantId, clientId);
      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          updated_at: toIsoOrEmpty(metaRow?.updated_at),
        },
      });
    } catch (err) {
      console.error("chat-temp GET /thread/:clientId/meta error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.patch("/thread/:clientId/meta", async (req, res) => {
    const tenantId = getTenantId(req);
    let clientId = normalizeClientId(req.params.clientId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

    const sourceMeta = req.body && typeof req.body === "object"
      ? (req.body.meta && typeof req.body.meta === "object" ? req.body.meta : req.body)
      : {};
    const metaPatch = sanitizeMetaPatch(sourceMeta);
    const patchKeys = Object.keys(metaPatch);

    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      clientId=await lockCustomerChatOwner(req,conn);

      const existingMetaRow = await readThreadMeta(tenantId, clientId, conn);
      const visitorSession=await guestSessions.read(conn,tenantId,clientId,true);
      const existingMeta = sanitizeMetaFromDbRow(existingMetaRow);
      const mergedMeta = sanitizeMeta({
        ...existingMeta,
        ...metaPatch,
      });

      const changed = (
        patchKeys.length > 0
        && (
          String(existingMeta.name || "") !== String(mergedMeta.name || "")
          || String(existingMeta.phone || "") !== String(mergedMeta.phone || "")
          || String(existingMeta.last_welcome_day || "") !== String(mergedMeta.last_welcome_day || "")
        )
      );

      let updatedAtIso = "";
      if (patchKeys.length > 0 && (changed || !existingMetaRow) && (!visitorSession || visitorSession.session_started_at)) {
        const updatedAt = new Date();
        await upsertThreadMeta(conn, tenantId, clientId, mergedMeta, updatedAt);
        updatedAtIso = updatedAt.toISOString();
      }

      await conn.commit();
      conn.release();
      conn = null;

      if (updatedAtIso) notifyThreadChange(tenantId, clientId, updatedAtIso);

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          changed: !!updatedAtIso,
          updated_at: updatedAtIso,
          meta: sanitizeMeta(mergedMeta),
        },
      });
    } catch (err) {
      if (conn) {
        try { await conn.rollback(); } catch {}
        conn.release();
      }
      if(err.status===409)return res.status(409).json({ok:false,error:"CHAT_IDENTITY_CHANGED"});
      console.error("chat-temp PATCH /thread/:clientId/meta error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/thread/:clientId/diff", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = normalizeClientId(req.params.clientId);
      const actorKey = getRequestReactionActor(req);
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

      const sinceRaw = String(req.query.since || "").trim();
      if (!sinceRaw) return res.status(400).json({ ok: false, error: "SINCE_REQUIRED" });
      const since = new Date(sinceRaw);
      if (Number.isNaN(since.getTime())) return res.status(400).json({ ok: false, error: "SINCE_INVALID" });

      const [metaRow, changedRows, totalCount] = await Promise.all([
        readThreadMeta(tenantId, clientId),
        readThreadMessagesSince(tenantId, clientId, since, actorKey),
        readThreadMessageCount(tenantId, clientId, actorKey),
      ]);

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          updated_at: toIsoOrEmpty(metaRow?.updated_at),
          message_count: Number(totalCount || 0),
          messages: sanitizeThread(changedRows.map(mapDbMessageRowToApi)).map(message => customerOrderCardReferences(req, message)),
        },
      });
    } catch (err) {
      console.error("chat-temp GET /thread/:clientId/diff error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/thread/:clientId", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = normalizeClientId(req.params.clientId);
      const actorKey = getRequestReactionActor(req);
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

      const pageLimit = parsePositiveInt(
        req.query.limit,
        CHAT_THREAD_PAGE_DEFAULT_LIMIT,
        1,
        CHAT_THREAD_PAGE_MAX_LIMIT
      );
      const pageBeforeId = Number.isFinite(Number(req.query.before_id)) && Number(req.query.before_id) > 0
        ? Math.trunc(Number(req.query.before_id))
        : null;
      const aroundId = String(req.query.around_id || "").trim().slice(0, req.customerChatRequest?120:180);

      const [metaRow, aroundPage, totalCount] = await Promise.all([
        readThreadMeta(tenantId, clientId),
        aroundId
          ? readThreadMessagesAround(tenantId, clientId, {
              limit: pageLimit,
              aroundId,
              actorKey,
            })
          : Promise.resolve(null),
        readThreadMessageCount(tenantId, clientId, actorKey),
      ]);
      const page = aroundPage || await readThreadMessagesPage(tenantId, clientId, {
          limit: pageLimit,
          beforeId: pageBeforeId,
          actorKey,
        });

      const updatedAt = toIsoOrEmpty(metaRow?.updated_at);
      const meta = sanitizeMetaFromDbRow(metaRow);

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          updated_at: updatedAt,
          message_count: Number(totalCount || 0),
          meta,
          messages: (Array.isArray(page?.messages) ? page.messages : []).map(message => customerOrderCardReferences(req, message)),
          page: {
            limit: Number(page?.limit || pageLimit),
            before_id: page?.beforeId ? Number(page.beforeId) : null,
            next_before_id: page?.nextBeforeId ? Number(page.nextBeforeId) : null,
            has_more: page?.hasMore === true,
            around_id: aroundId || null,
            anchor_found: page?.anchorFound === true,
          },
        },
      });
    } catch (err) {
      console.error("chat-temp GET /thread error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.put("/thread/:clientId", async (req, res) => {
    const tenantId = getTenantId(req);
    let clientId = normalizeClientId(req.params.clientId);
    if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

    const actor = getRequestReactionActor(req);
    const inputMessages = sanitizeThread(req.body?.messages || req.body?.thread || []);
    const metaPatch = sanitizeMeta(req.body?.meta);

    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      clientId=await lockCustomerChatOwner(req,conn);

      const [existingMetaRow, existingReactionRows] = await Promise.all([
        readThreadMeta(tenantId, clientId, conn),
        readMessageReactionRows(tenantId, clientId, conn),
      ]);

      const mergedMessages = mergeReactionsByActor(existingReactionRows, inputMessages, actor);
      const visitorSession=await guestSessions.read(conn,tenantId,clientId,true);
      if(visitorSession && !visitorSession.session_started_at)throw Object.assign(new Error('CHAT_SESSION_NOT_STARTED'),{status:409});
      const mergedMeta = {
        ...sanitizeMetaFromDbRow(existingMetaRow),
        ...metaPatch,
      };
      const updatedAt = new Date();

      await upsertThreadMeta(conn, tenantId, clientId, mergedMeta, updatedAt);
      // Snapshot writes must not delete concurrent messages or their origin metadata.
      for(const message of mergedMessages){
        message.id=await canonicalMutationMessageId(req,conn,tenantId,clientId,message.id);
        await upsertSingleThreadMessage(conn,tenantId,clientId,message);
      }
      await conn.commit();
      conn.release();
      conn = null;
      notifyThreadChange(tenantId, clientId, updatedAt.toISOString());
      scheduleTenantUnreadRefresh(tenantId);

      return res.json({
        ok: true,
        data: {
          client_id: Number(clientId),
          updated_at: updatedAt.toISOString(),
          meta: sanitizeMeta(mergedMeta),
          messages: mergedMessages.map(message => customerOrderCardReferences(req, message)),
        },
      });
    } catch (err) {
      if (conn) {
        try { await conn.rollback(); } catch {}
        conn.release();
      }
      console.error("chat-temp PUT /thread error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.delete("/thread/:clientId", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const clientId = normalizeClientId(req.params.clientId);
      if (!clientId) return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });

      const deleted=await deleteCompletedGuestThread(tenantId,clientId);

      return res.json({ ok: true, data: { client_id: Number(clientId), deleted } });
    } catch (err) {
      console.error("chat-temp DELETE /thread error:", err);
      if(err.status===409)return res.status(409).json({ok:false,error:err.message});
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/unread", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      if (actorKey === "in") {
        const clientId = await resolveIncomingActorClientId(req, tenantId);
        const snapshot = await readClientUnreadSnapshot(tenantId, clientId);
        return res.json({
          ok: true,
          data: {
            client_id: Number(clientId || 0),
            unread_total: Number(snapshot.total || 0),
            total: Number(snapshot.total || 0),
            updated_at: String(snapshot.updatedAt || ""),
            revision: Number(snapshot.revision || 0),
          },
        });
      }

      const snapshot = await ensureTenantUnreadLoaded(tenantId);
      const unansweredTotal = await readTenantUnansweredUnreadTotal(tenantId);
      return res.json({
        ok: true,
        data: {
          unread_total: Number(snapshot.total || 0),
          total: Number(snapshot.total || 0),
          unread_chats_total: Number(snapshot.unreadChatsTotal || 0),
          unanswered_total: Number(unansweredTotal || 0),
          updated_at: String(snapshot.updatedAt || ""),
          revision: Number(snapshot.revision || 0),
        },
      });
    } catch (err) {
      console.error("chat-temp GET /unread error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/unread/stream", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const clientId = actorKey === "in"
        ? await resolveIncomingActorClientId(req, tenantId)
        : "";

      if (actorKey === "in" && !clientId) {
        return res.status(400).json({ ok: false, error: "CLIENT_ID_REQUIRED" });
      }

      const snapshot = actorKey === "in"
        ? await readClientUnreadSnapshot(tenantId, clientId)
        : await ensureTenantUnreadLoaded(tenantId);
      const unansweredTotal = actorKey === "out"
        ? await readTenantUnansweredUnreadTotal(tenantId)
        : 0;
      const unreadKey = getUnreadStreamKey(tenantId, actorKey, clientId);

      initializeSseResponse(req, res);

      const subscriber = createSseSubscriber(res, "unread", (payload = {}) => ({
        changed: payload.changed === true,
        unread_total: Number(payload.unread_total ?? payload.total ?? 0),
        total: Number(payload.total ?? payload.unread_total ?? 0),
        unread_chats_total: Number(payload.unread_chats_total ?? payload.unreadChatsTotal ?? 0),
        unanswered_total: payload.unanswered_total != null
          ? Number(payload.unanswered_total)
          : undefined,
        updated_at: String(payload.updated_at || ""),
        revision: Number(payload.revision || 0),
        timeout: false,
      }));

      if (req.customerChatRequest) {
        let previous = snapshot;
        subscriber.refresh = async () => {
          scheduleExpiredGuestThreadsCleanup(tenantId);
          const next = await readClientUnreadSnapshot(tenantId,clientId);
          if (next.revision === previous.revision && next.total === previous.total) return;
          previous = next;
          subscriber.send({changed:true,total:next.total,updated_at:next.updatedAt,revision:next.revision});
        };
      }
      addSseSubscriber(unreadSseSubscribers, unreadKey, subscriber);
      startSseHeartbeat(subscriber);

      subscriber.send({
        changed: false,
        unread_total: Number(snapshot.total || 0),
        total: Number(snapshot.total || 0),
        unread_chats_total: Number(snapshot.unreadChatsTotal || 0),
        unanswered_total: Number(unansweredTotal || 0),
        updated_at: String(snapshot.updatedAt || ""),
        revision: Number(snapshot.revision || 0),
      });

      const cleanup = () => {
        stopSseHeartbeat(subscriber);
        removeSseSubscriber(unreadSseSubscribers, unreadKey, subscriber);
      };

      req.on("close", cleanup);
      res.on("close", cleanup);
    } catch (err) {
      console.error("chat-temp GET /unread/stream error:", err);
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
      }
      try { res.end(); } catch {}
    }
  });

  router.get("/unread/wait", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const timeoutMs = Number(req.query.timeout_ms || req.query.timeout || 20000);

      const sinceTotalRaw = Number(req.query.since_total ?? req.query.sinceTotal);
      const hasSinceTotal = Number.isFinite(sinceTotalRaw) && sinceTotalRaw >= 0;
      const sinceTotal = hasSinceTotal ? Math.trunc(sinceTotalRaw) : -1;

      const sinceRevisionRaw = Number(req.query.since_revision ?? req.query.sinceRevision);
      const hasSinceRevision = Number.isFinite(sinceRevisionRaw) && sinceRevisionRaw >= 0;
      const sinceRevision = hasSinceRevision ? Math.trunc(sinceRevisionRaw) : -1;

      if (actorKey === "in") {
        const clientId = await resolveIncomingActorClientId(req, tenantId);
        const currentSnapshot = await readClientUnreadSnapshot(tenantId, clientId);
        const currentTotal = Number(currentSnapshot.total || 0);
        const currentRevision = Number(currentSnapshot.revision || 0);
        const changedNow = hasSinceRevision
          ? (currentRevision > sinceRevision || (hasSinceTotal && currentTotal !== sinceTotal))
          : (hasSinceTotal ? currentTotal !== sinceTotal : currentTotal > 0);
        if (changedNow) {
          return res.json({
            ok: true,
            data: {
              client_id: Number(clientId || 0),
              changed: true,
              unread_total: currentTotal,
              total: currentTotal,
              updated_at: String(currentSnapshot.updatedAt || ""),
              revision: currentRevision,
              timeout: false,
            },
          });
        }

        const waitResult = clientId
          ? await waitForThreadChange(tenantId, clientId, timeoutMs)
          : { timeout: true };
        if(!await requireCurrentChatOwner(req,res))return;
        const nextSnapshot = await readClientUnreadSnapshot(tenantId, clientId);
        const nextTotal = Number(nextSnapshot.total || 0);
        const nextRevision = Number(nextSnapshot.revision || 0);
        const changed = hasSinceRevision
          ? (nextRevision > sinceRevision || (hasSinceTotal && nextTotal !== sinceTotal))
          : (hasSinceTotal ? nextTotal !== sinceTotal : nextTotal > 0);

        return res.json({
          ok: true,
          data: {
            client_id: Number(clientId || 0),
            changed,
            unread_total: nextTotal,
            total: nextTotal,
            updated_at: String(nextSnapshot.updatedAt || ""),
            revision: nextRevision,
            timeout: waitResult?.timeout === true,
          },
        });
      }

      const currentSnapshot = await ensureTenantUnreadLoaded(tenantId);
      const currentTotal = Number(currentSnapshot.total || 0);
      const currentUnreadChatsTotal = Number(currentSnapshot.unreadChatsTotal || 0);
      const currentRevision = Number(currentSnapshot.revision || 0);
      const currentUnansweredTotal = await readTenantUnansweredUnreadTotal(tenantId);

      const changedNow = hasSinceRevision
        ? currentRevision > sinceRevision
        : (hasSinceTotal ? currentTotal !== sinceTotal : currentTotal > 0);
      if (changedNow) {
        return res.json({
          ok: true,
          data: {
            changed: true,
            unread_total: currentTotal,
            total: currentTotal,
            unread_chats_total: currentUnreadChatsTotal,
            unanswered_total: currentUnansweredTotal,
            updated_at: String(currentSnapshot.updatedAt || ""),
            revision: currentRevision,
            timeout: false,
          },
        });
      }

      const waitResult = await waitForTenantUnreadChange(tenantId, timeoutMs);
      const nextEntry = getTenantUnreadEntry(tenantId, true) || {};
      const nextTotal = Number.isFinite(Number(waitResult?.total))
        ? Math.max(0, Math.trunc(Number(waitResult.total)))
        : Math.max(0, Math.trunc(Number(nextEntry.total || 0)));
      const nextUnreadChatsTotal = Number.isFinite(Number(waitResult?.unreadChatsTotal))
        ? Math.max(0, Math.trunc(Number(waitResult.unreadChatsTotal)))
        : Math.max(0, Math.trunc(Number(nextEntry.unreadChatsTotal || 0)));
      const nextRevision = Number.isFinite(Number(waitResult?.revision))
        ? Math.max(0, Math.trunc(Number(waitResult.revision)))
        : Math.max(0, Math.trunc(Number(nextEntry.revision || 0)));
      const nextUpdatedAt = String(waitResult?.updatedAt || nextEntry.updatedAt || "");
      const nextUnansweredTotal = await readTenantUnansweredUnreadTotal(tenantId);

      const changed = hasSinceRevision
        ? nextRevision > sinceRevision
        : (hasSinceTotal ? nextTotal !== sinceTotal : nextTotal > 0);

      return res.json({
        ok: true,
        data: {
          changed,
          unread_total: nextTotal,
          total: nextTotal,
          unread_chats_total: nextUnreadChatsTotal,
          unanswered_total: nextUnansweredTotal,
          updated_at: nextUpdatedAt,
          revision: nextRevision,
          timeout: waitResult?.timeout === true,
        },
      });
    } catch (err) {
      console.error("chat-temp GET /unread/wait error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/summaries/stream", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const currentState = await ensureTenantChangeEntryLoaded(tenantId);
      const tenantKey = getTenantKey(tenantId);

      initializeSseResponse(req, res);

      const subscriber = createSseSubscriber(res, "summaries", (payload = {}) => ({
        changed: payload.changed === true,
        message_changed: payload.message_changed === true,
        typing_changed: payload.typing_changed === true,
        client_id: Number(payload.client_id || 0),
        updated_at: String(payload.updated_at || ""),
        revision: Number(payload.revision || 0),
        removed_client_id: Number(payload.removed_client_id || 0),
        merged_from_client_id: Number(payload.merged_from_client_id || 0),
        merged_into_client_id: Number(payload.merged_into_client_id || 0),
        typing: Number(payload.client_id || 0) > 0
          ? getPeerTypingForActor(tenantId, Number(payload.client_id || 0), actorKey)
          : null,
        timeout: false,
      }));

      addSseSubscriber(tenantSseSubscribers, tenantKey, subscriber);
      startSseHeartbeat(subscriber);

      subscriber.send({
        changed: false,
        message_changed: false,
        typing_changed: false,
        client_id: 0,
        updated_at: String(currentState?.updatedAt || ""),
        revision: Number(currentState?.revision || 0),
        removed_client_id: 0,
        merged_from_client_id: 0,
        merged_into_client_id: 0,
        typing: null,
      });

      const cleanup = () => {
        stopSseHeartbeat(subscriber);
        removeSseSubscriber(tenantSseSubscribers, tenantKey, subscriber);
      };

      req.on("close", cleanup);
      res.on("close", cleanup);
    } catch (err) {
      console.error("chat-temp GET /summaries/stream error:", err);
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
      }
      try { res.end(); } catch {}
    }
  });

  router.get("/summaries/wait", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const since = String(req.query.since || "").trim();
      const sinceRevisionRaw = Number(req.query.since_revision ?? req.query.sinceRevision);
      const hasSinceRevision = Number.isFinite(sinceRevisionRaw) && sinceRevisionRaw >= 0;
      const sinceRevision = hasSinceRevision ? Math.trunc(sinceRevisionRaw) : -1;
      const timeoutMs = Number(req.query.timeout_ms || req.query.timeout || 20000);

      const currentState = await ensureTenantChangeEntryLoaded(tenantId);
      const currentUpdatedAt = String(currentState?.updatedAt || "");
      const currentRevision = Number(currentState?.revision || 0);
      const changedNow = hasSinceRevision
        ? currentRevision > sinceRevision
        : (!since ? !!currentUpdatedAt : String(currentUpdatedAt || "") !== String(since || ""));

      if (changedNow) {
        return res.json({
          ok: true,
          data: {
            changed: true,
            message_changed: false,
            typing_changed: false,
            client_id: 0,
            updated_at: currentUpdatedAt,
            revision: currentRevision,
            removed_client_id: Number(currentState?.removedClientId || 0),
            merged_from_client_id: Number(currentState?.mergedFromClientId || 0),
            merged_into_client_id: Number(currentState?.mergedIntoClientId || 0),
            typing: null,
            timeout: false,
          },
        });
      }

      const waitResult = await waitForTenantChange(tenantId, timeoutMs);
      const nextState = getTenantChangeEntry(tenantId, true) || currentState || {};
      const nextUpdatedAt = String(waitResult?.updatedAt || nextState.updatedAt || "");
      const nextRevision = Number.isFinite(Number(waitResult?.revision))
        ? Math.max(0, Math.trunc(Number(waitResult.revision)))
        : Math.max(0, Math.trunc(Number(nextState.revision || 0)));
      const changed = hasSinceRevision
        ? nextRevision > sinceRevision
        : (!since ? !!nextUpdatedAt : String(nextUpdatedAt || "") !== String(since || ""));

      return res.json({
        ok: true,
        data: {
          changed,
          message_changed: waitResult?.messageChanged === true,
          typing_changed: waitResult?.typingChanged === true,
          client_id: Number(waitResult?.clientId || 0),
          updated_at: nextUpdatedAt,
          revision: nextRevision,
          removed_client_id: Number(waitResult?.removedClientId || nextState?.removedClientId || 0),
          merged_from_client_id: Number(waitResult?.mergedFromClientId || nextState?.mergedFromClientId || 0),
          merged_into_client_id: Number(waitResult?.mergedIntoClientId || nextState?.mergedIntoClientId || 0),
          typing: Number(waitResult?.clientId || 0) > 0
            ? getPeerTypingForActor(tenantId, Number(waitResult?.clientId || 0), actorKey)
            : null,
          timeout: waitResult?.timeout === true,
        },
      });
    } catch (err) {
      console.error("chat-temp GET /summaries/wait error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/summaries", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const idsRaw = String(req.query.client_ids || "").trim();
      const selectedIds = idsRaw
        ? idsRaw.split(",").map((part) => normalizeClientId(part)).filter(Boolean)
        : [];

      if (!selectedIds.length && (req.query.limit !== undefined || req.query.cursor !== undefined)) {
        const page = await listSummariesPage(tenantId, {
          limit: req.query.limit,
          cursor: req.query.cursor,
          offset: req.query.offset,
          query: req.query.q,
          actorKey,
        });
        return res.json({
          ok: true,
          data: page.rows,
          limit: page.limit,
          offset: page.offset,
          has_more: page.hasMore,
          next_cursor: page.nextCursor,
        });
      }

      const summaries = await listSummaries(tenantId, selectedIds, actorKey);
      return res.json({ ok: true, data: summaries });
    } catch (err) {
      console.error("chat-temp GET /summaries error:", err);
      if (Number(err?.statusCode) === 400) return res.status(400).json({ ok: false, error: "INVALID_CURSOR" });
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  router.get("/clients", async (req, res) => {
    try {
      const tenantId = getTenantId(req);
      const actorKey = getRequestReactionActor(req);
      const reconcileIds=String(req.query.reconcile_ids || '').split(',').filter(Boolean).map(Number);
      if(reconcileIds.length>200 || reconcileIds.some(id=>!Number.isSafeInteger(id)||id<=0))return res.status(400).json({ok:false,error:'BAD_CLIENT_IDS'});
      let merges=[];
      if(reconcileIds.length){
        [merges]=await db.query(`SELECT client_id removed_client_id,claimed_customer_id merged_into_client_id,
          COALESCE(session_deleted_at,claimed_at) updated_at FROM chat_visitor_identities WHERE tenant_id=?
          AND client_id IN (${reconcileIds.map(()=>'?').join(',')})
          AND (session_deleted_at IS NOT NULL OR claimed_at IS NOT NULL AND claimed_customer_id IS NOT NULL)`,[tenantId,...reconcileIds]);
      }
      if(req.query.view==='customers'){
        const limit=parsePositiveInt(req.query.limit,CHAT_SUMMARIES_PAGE_DEFAULT_LIMIT,1,CHAT_SUMMARIES_PAGE_MAX_LIMIT);
        const cursor=decodeSummariesCursor(req.query.cursor);
        const offset=cursor?0:Math.max(0,Math.trunc(Number(req.query.offset)||0));
        const includeIds=[...new Set(String(req.query.include_ids || '').split(',').filter(Boolean).map(Number))];
        if(includeIds.length>200 || includeIds.some(id=>!Number.isSafeInteger(id)||id<=0))return res.status(400).json({ok:false,error:'BAD_CLIENT_IDS'});
        const page=await guestSessions.groupPage(db,tenantId,{limit,cursor,offset,query:req.query.q,includeIds});
        const rows=page.ids.length?await listSummaries(tenantId,page.ids,actorKey):[];
        const last=page.groups[page.groups.length-1];
        return res.json({ok:true,data:rows,merges,limit,offset,has_more:page.hasMore,
          next_cursor:page.hasMore&&last?encodeSummariesCursor(last):null});
      }
      const page = await listSummariesPage(tenantId, {
        limit: req.query.limit,
        cursor: req.query.cursor,
        offset: req.query.offset,
        query: req.query.q,
        actorKey,
      });
      return res.json({
        ok: true,
        data: page.rows,
        merges,
        limit: page.limit,
        offset: page.offset,
        has_more: page.hasMore,
        next_cursor: page.nextCursor,
      });
    } catch (err) {
      console.error("chat-temp GET /clients error:", err);
      if (Number(err?.statusCode) === 400) return res.status(400).json({ ok: false, error: "INVALID_CURSOR" });
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  return router;
}

async function serveChatAttachment(req, res, next) {
  res.set("Cache-Control", "private, no-store");
  const file = req.chatAttachmentPath.match(/^\/([1-9][0-9]*)\/([1-9][0-9]*)\/(\d{4})\/(0[1-9]|1[0-2])\/([0-9]+_[a-f0-9]{10}\.(?:webp|png|gif|avif|jpg|jpeg))$/);
  if (!file || file[1] !== String(getTenantId(req))) return res.sendStatus(404);
  try {
    if (req.customerChatRequest) {
      const tenantId = getTenantId(req);
      const owner = await customerChatOwner(req);
      if (!owner) return res.sendStatus(404);
      if (!owner.isVisitor) {
        const binding = await readVisitor(db,tenantId,visitorCredential(req));
        if (String(binding?.active_session_id) !== String(owner.sessionId)) return res.sendStatus(404);
      }
      if (owner.id !== file[2]) {
        if (owner.isVisitor) return res.sendStatus(404);
        const [[claimed]] = await db.query(`SELECT 1 FROM chat_visitor_identities
          WHERE tenant_id=? AND client_id=? AND claimed_customer_id=? AND claimed_at IS NOT NULL`,
        [tenantId,file[2],owner.id]);
        if (!claimed) return res.sendStatus(404);
      }
      const resource = "/uploads/chat" + req.chatAttachmentPath;
      const [[message]] = await db.query(`SELECT 1 FROM chat_messages
        WHERE tenant_id=? AND client_id=? AND
          RIGHT(JSON_UNQUOTE(JSON_EXTRACT(attachment_json,'$.url')),CHAR_LENGTH(?))=? LIMIT 1`,
      [tenantId,owner.id,resource,resource]);
      if (!message) return res.sendStatus(404);
    }
    const root = req.chatAttachmentRoot === "uploads" || req.baseUrl.toLowerCase() === "/uploads"
      ? path.join(__dirname,"..","uploads","chat") : CHAT_UPLOAD_ABSOLUTE_DIR;
    return res.sendFile(file.slice(1).join("/"), {root,cacheControl:false,lastModified:false}, error => {
      if (!error) return;
      if (!res.headersSent && error.status === 404) return res.sendStatus(404);
      next(error);
    });
  } catch (error) { return next(error); }
}

makeChatTempRouter.serveChatAttachment = serveChatAttachment;
makeChatTempRouter.bindGuestChatForAuthorization = bindGuestChatForAuthorization;
makeChatTempRouter.resolvePresenceChatOwner = customerChatOwner;
makeChatTempRouter.prepareVisitorThreadClaim = prepareVisitorThreadClaim;
makeChatTempRouter.claimVisitorAfterAuthorization = claimVisitorAfterAuthorization;
makeChatTempRouter.handleTenantChatWidgetStateChange = handleTenantChatWidgetStateChange;
makeChatTempRouter.disconnectTenantChatRuntime = disconnectTenantChatRuntime;
makeChatTempRouter.setTenantChatWidgetEnabledCache = setTenantChatWidgetEnabledCache;
makeChatTempRouter.mergeThreadIntoClientAndNotify = mergeThreadIntoClientAndNotify;
makeChatTempRouter.sendOrderStatusPush = sendOrderStatusPush;
makeChatTempRouter.sendPushToSubscriptions = sendPushToSubscriptions;
makeChatTempRouter.ensurePushSubscriptionsTable = ensurePushSubscriptionsTable;

module.exports = makeChatTempRouter;

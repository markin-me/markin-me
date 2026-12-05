"use strict";

const catalogSync = require('./catalog-sync');

const SNAPSHOT_SCHEMA_VERSION = 3;
const BUILD_BATCH_SIZE = 8;
const pendingBuilds = new Map();
const inflightBuilds = new Map();
let configuredDb = null;
let configuredBuilder = null;
let buildTimer = null;
let buildRunning = false;

function positiveIds(values) {
  return [...new Set((Array.isArray(values) ? values : [values])
    .map(Number)
    .filter((id) => Number.isFinite(id) && id > 0))];
}

function buildGroupKey(tenantId, storeId) {
  return `${Number(tenantId)}:${Number(storeId)}`;
}

function parseSnapshot(value) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function enqueueBuild(tenantId, storeId, productIds) {
  const ids = positiveIds(productIds);
  if (!ids.length || !configuredBuilder || !configuredDb) return;
  const key = buildGroupKey(tenantId, storeId);
  let group = pendingBuilds.get(key);
  if (!group) {
    group = { tenantId: Number(tenantId), storeId: Number(storeId), ids: new Set() };
    pendingBuilds.set(key, group);
  }
  ids.forEach((id) => group.ids.add(id));
  if (!buildTimer && !buildRunning) {
    buildTimer = setTimeout(() => {
      buildTimer = null;
      processBuildQueue().catch((error) => console.error("product passport snapshot queue error:", error));
    }, 0);
    buildTimer.unref?.();
  }
}

async function persistBuildResult(db, tenantId, storeId, ids, payloads, revisions) {
  for (const productId of ids) {
    if (!revisions.has(productId)) continue;
    const passport = payloads?.[String(productId)] || payloads?.[productId] || null;
    if (!passport) {
      await db.query(
        `UPDATE prod_product_passport_snapshots
         SET status='error', last_error='PASSPORT_NOT_BUILT'
         WHERE tenant_id=? AND store_id=? AND product_id=? AND source_revision <=> ?`,
        [tenantId, storeId, productId, revisions.get(productId)]
      );
      continue;
    }
    const serialized = JSON.stringify(passport);
    // Only publish the generation read before building; a concurrent save invalidates it.
    await db.query(
      `UPDATE prod_product_passport_snapshots
       SET passport_json=?, status='ready', schema_version=?, generated_at=CURRENT_TIMESTAMP, last_error=NULL
       WHERE tenant_id=? AND store_id=? AND product_id=? AND source_revision <=> ?`,
      [serialized, SNAPSHOT_SCHEMA_VERSION, tenantId, storeId, productId, revisions.get(productId)]
    );
  }
}

async function processBuildQueue() {
  if (buildRunning || !configuredBuilder || !configuredDb) return;
  buildRunning = true;
  try {
    while (pendingBuilds.size) {
      const [groupKey, group] = pendingBuilds.entries().next().value;
      const ids = [...group.ids].slice(0, BUILD_BATCH_SIZE);
      ids.forEach((id) => group.ids.delete(id));
      if (!group.ids.size) pendingBuilds.delete(groupKey);
      try {
        await rebuildPassports(configuredDb, group.tenantId, group.storeId, ids);
      } catch (error) {
        console.error("product passport snapshot build failed:", error);
      }
    }
  } finally {
    buildRunning = false;
    if (pendingBuilds.size) enqueueBuild(0, 0, []);
  }
}

async function rebuildPassports(db, tenantId, storeId, ids) {
  const groupKey = buildGroupKey(tenantId, storeId);
  const key = id => `${groupKey}:${id}`;
  const waits = ids.map(id => inflightBuilds.get(key(id))).filter(Boolean);
  const fresh = ids.filter(id => !inflightBuilds.has(key(id)));
  if (fresh.length) {
    const queued = pendingBuilds.get(groupKey);
    fresh.forEach(id => queued?.ids.delete(id));
    if (queued && !queued.ids.size) pendingBuilds.delete(groupKey);
    const request = Promise.resolve().then(async () => {
      for (let offset = 0; offset < fresh.length; offset += BUILD_BATCH_SIZE) {
        await buildPassportBatch(db, tenantId, storeId, fresh.slice(offset, offset + BUILD_BATCH_SIZE));
      }
    }).finally(() => {
      fresh.forEach(id => { if (inflightBuilds.get(key(id)) === request) inflightBuilds.delete(key(id)); });
    });
    fresh.forEach(id => inflightBuilds.set(key(id), request));
    waits.push(request);
  }
  await Promise.all([...new Set(waits)]);
}

async function buildPassportBatch(db, tenantId, storeId, ids) {
  if (!configuredBuilder) throw new Error('PASSPORT_BUILDER_UNAVAILABLE');
  await db.query(
    `INSERT INTO prod_product_passport_snapshots (tenant_id, store_id, product_id, status, schema_version, source_revision)
     SELECT ?, ?, p.id, 'building', ?, UUID() FROM prod_products p
     WHERE p.tenant_id=? AND p.id IN (?)
     ON DUPLICATE KEY UPDATE status='building', last_error=NULL`,
    [tenantId, storeId, SNAPSHOT_SCHEMA_VERSION, tenantId, ids]
  );
  const [rows] = await db.query(
    `SELECT product_id, source_revision FROM prod_product_passport_snapshots
     WHERE tenant_id=? AND store_id=? AND product_id IN (?)`, [tenantId, storeId, ids]
  );
  const revisions = new Map(rows.map(row => [Number(row.product_id), row.source_revision]));
  try {
    const payloads = await configuredBuilder(tenantId, storeId, ids);
    await persistBuildResult(db, tenantId, storeId, ids, payloads, revisions);
  } catch (error) {
    for (const [productId, generation] of revisions) {
      await db.query(
        `UPDATE prod_product_passport_snapshots SET status='error', last_error=?
         WHERE tenant_id=? AND store_id=? AND product_id=? AND source_revision <=> ? AND status='building'`,
        [String(error?.message || error || 'BUILD_FAILED').slice(0, 1000), tenantId, storeId, productId, generation]
      );
    }
    throw error;
  }
}

async function readPassports({ db, tenantId, storeId, productIds }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return {};
  // Check persisted status on every read: another server process can invalidate a passport.
  for (let attempt = 0; attempt < 3; attempt++) {
    const [rows] = await db.query(
      `SELECT product_id, passport_json, status, schema_version
       FROM prod_product_passport_snapshots
       WHERE tenant_id=? AND store_id=? AND product_id IN (?)`, [tenantId, storeId, ids]
    );
    const data = {};
    for (const row of rows) {
      if (row.status !== 'ready' || Number(row.schema_version) !== SNAPSHOT_SCHEMA_VERSION) continue;
      const passport = parseSnapshot(row.passport_json);
      if (passport) data[String(row.product_id)] = passport;
    }
    const missing = ids.filter(id => !data[String(id)]);
    if (!missing.length) return data;
    if (attempt === 2) throw new Error('PRODUCT_PASSPORT_CHANGED_DURING_BUILD');
    await rebuildPassports(db, tenantId, storeId, missing);
    // Deleted or hidden products legitimately have no public passport.
    const [existing] = await db.query('SELECT id FROM prod_products WHERE tenant_id=? AND id IN (?) AND is_active=1 AND site_visibility=1', [tenantId, missing]);
    const existingIds = new Set(existing.map(row => Number(row.id)));
    for (let index = ids.length - 1; index >= 0; index--) {
      if (missing.includes(ids[index]) && !existingIds.has(ids[index])) ids.splice(index, 1);
    }
    if (!ids.length) return {};
  }
}

async function markProductsDirty({ db, tenantId, storeId, productIds, catalogChangeScope = null, operation = 'upsert' }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return;
  await db.query(
    `INSERT INTO prod_product_passport_snapshots (tenant_id, store_id, product_id, status, schema_version, source_revision)
     SELECT ?, ?, p.id, 'dirty', ?, UUID() FROM prod_products p
     WHERE p.tenant_id=? AND p.id IN (?)
     ON DUPLICATE KEY UPDATE status='dirty', source_revision=UUID(), last_error=NULL`,
    [tenantId, storeId, SNAPSHOT_SCHEMA_VERSION, tenantId, ids]
  );
  enqueueBuild(tenantId, storeId, ids);
  if (catalogChangeScope === 'tenant') {
    await catalogSync.recordTenantChanges({ db, tenantId, entityType: 'product', operation }, ids);
  } else if (catalogChangeScope === 'store') {
    await catalogSync.recordScopeChanges({ db, tenantId, storeId, entityType: 'product', operation }, ids);
  }
  return ids;
}

async function resolveRelatedProductIds({ db, tenantId, productIds }) {
  const seeds = positiveIds(productIds);
  if (!seeds.length) return [];
  const relatedSet = new Set(seeds);
  let frontier = seeds;
  while (frontier.length) {
    const [rows] = await db.query(
      `SELECT product_id FROM prod_product_ingredients
         WHERE tenant_id=? AND ingredient_id IN (?)
       UNION
       SELECT oa.assign_id AS product_id
         FROM prod_option_items oi
         JOIN prod_option_assignments oa
           ON oa.tenant_id=oi.tenant_id AND oa.group_id=oi.group_id
         WHERE oi.tenant_id=? AND oi.target_type='product' AND oi.target_product_id IN (?)
           AND oa.assign_type='product' AND oa.is_active=1`,
      [tenantId, frontier, tenantId, frontier]
    );
    const next = positiveIds(rows.map((row) => row.product_id))
      .filter((productId) => !relatedSet.has(productId));
    next.forEach((productId) => relatedSet.add(productId));
    frontier = next;
  }
  return [...relatedSet];
}

async function markRelatedProductsDirty({ db, tenantId, storeId, productIds, catalogChangeScope = null, operation = 'upsert' }) {
  const related = await resolveRelatedProductIds({ db, tenantId, productIds });
  if (!related.length) return;
  await markProductsDirty({ db, tenantId, storeId, productIds: related, catalogChangeScope, operation });
  return related;
}

async function prepareRelatedProductsDirty({ db, tenantId, storeId, productIds, catalogChangeScope = null, operation = 'upsert', pendingCatalogChanges = null }) {
  const related = await resolveRelatedProductIds({ db, tenantId, productIds });
  if (!related.length) return [];
  await db.query(
    `INSERT INTO prod_product_passport_snapshots (tenant_id, store_id, product_id, status, schema_version, source_revision)
     SELECT ?, ?, p.id, 'dirty', ?, UUID() FROM prod_products p
     WHERE p.tenant_id=? AND p.id IN (?)
     ON DUPLICATE KEY UPDATE status='dirty', source_revision=UUID(), last_error=NULL`,
    [tenantId, storeId, SNAPSHOT_SCHEMA_VERSION, tenantId, related]
  );
  if (catalogChangeScope === 'store') {
    await catalogSync.recordScopeChanges({
      db, tenantId, storeId, entityType: 'product', operation, deferEmit: true, pendingChanges: pendingCatalogChanges,
    }, related);
  }
  return related;
}

function activatePreparedProductsDirty({ tenantId, storeId, productIds }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return;
  enqueueBuild(tenantId, storeId, ids);
}

async function scheduleInitialBackfill(db) {
  const [rows] = await db.query(
    `SELECT p.tenant_id, s.id AS store_id, p.id AS product_id
     FROM prod_products p
     JOIN ten_stores s ON s.tenant_id=p.tenant_id AND s.is_active=1
     LEFT JOIN prod_product_passport_snapshots ps
       ON ps.tenant_id=p.tenant_id AND ps.store_id=s.id AND ps.product_id=p.id
     WHERE p.is_active=1 AND p.site_visibility=1
       AND (ps.id IS NULL OR ps.status IN ('dirty','building','error') OR ps.schema_version<>?)
     ORDER BY p.tenant_id, s.id, p.id`
    , [SNAPSHOT_SCHEMA_VERSION]
  );
  rows.forEach((row) => enqueueBuild(row.tenant_id, row.store_id, [row.product_id]));
}

function configure({ db, builder }) {
  configuredDb = db;
  configuredBuilder = builder;
  setTimeout(() => {
    scheduleInitialBackfill(db).catch((error) => console.error("product passport initial backfill skipped:", error));
  }, 1000).unref?.();
}

module.exports = {
  configure,
  readPassports,
  markProductsDirty,
  markRelatedProductsDirty,
  prepareRelatedProductsDirty,
  activatePreparedProductsDirty,
};

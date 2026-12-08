"use strict";

const catalogSync = require('./catalog-sync');
const crypto = require('crypto');

const SNAPSHOT_SCHEMA_VERSION = 4;
const BUILD_BATCH_SIZE = 8;
const pendingBuilds = new Map();
const inflightBuilds = new Map();
let configuredDb = null;
let configuredBuilder = null;
let configuredStatusChanged = null;
let buildTimer = null;
let buildRunning = false;
const CATALOG_SCHEMA_VERSION = 1;
const pendingCatalogBuilds = new Map();
const pendingStateBuilds = new Map();
const preparedRecordCache = new Map();
let preparedRecordCacheBytes = 0;
const PREPARED_RECORD_CACHE_LIMIT = 32 * 1024 * 1024;
let configuredCatalogBuilder = null;
let configuredStateBuilder = null;
let configuredCatalogPublished = null;
const catalogSubscriptions = new Map();
let catalogRecoveryTimer = null;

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

function isFullPassport(passport) {
  return passport && Object.prototype.hasOwnProperty.call(passport.product || {}, 'cost_price')
    && passport.dependencies_included === true && Array.isArray(passport.dependency_ids)
    && passport.component_assignments_included === true && passport.packaging_assignments_included === true
    && passport.preorder_options_included === true && Array.isArray(passport.options)
    && Array.isArray(passport.ingredients) && Array.isArray(passport.variants)
    && Array.isArray(passport.optionAssignments) && passport.defaultConfig
    && passport.options.every(group => typeof group.is_packaging === 'boolean'
      && typeof group.is_component_default === 'boolean'
      && (group.is_component === null || typeof group.is_component === 'boolean')
      && Array.isArray(group.items) && group.items.every(item => typeof item.is_locked === 'boolean')
      && (!group.is_packaging || (typeof group.hide_packaging_price === 'boolean'
        && typeof group.packaging_add_separately === 'boolean' && group.packaging_item_count === group.items.length))
      && (group.is_packaging || Number(group.is_component ?? group.is_component_default) === 1
        || group.items.every(item => Array.isArray(item.packaging_groups) && item.packaging_product)))
    && passport.dependency_ids.every(id => passport.relatedProducts?.[id]);
}

async function persistBuildResult(db, tenantId, storeId, ids, payloads, revisions) {
  const ready = [], missing = [], incomplete = [];
  for (const productId of ids) {
    if (!revisions.has(productId)) continue;
    const passport = payloads?.[String(productId)] || payloads?.[productId] || null;
    if (!passport) { missing.push(productId); continue; }
    if (!isFullPassport(passport)) { incomplete.push(productId); continue; }
    ready.push([productId, JSON.stringify(passport)]);
  }
  // Publish only the generation captured before the build, for every row in the batch.
  if (ready.length) {
    const cases = ready.map(() => 'WHEN ? THEN ?').join(' ');
    const guards = ready.map(() => '(product_id=? AND source_revision <=> ?)').join(' OR ');
    await db.query(
      `UPDATE prod_product_passport_snapshots
       SET passport_json=CASE product_id ${cases} ELSE passport_json END,
           status='ready', schema_version=?, generated_at=CURRENT_TIMESTAMP, last_error=NULL
       WHERE tenant_id=? AND store_id=? AND (${guards})`,
      [...ready.flat(), SNAPSHOT_SCHEMA_VERSION, tenantId, storeId,
        ...ready.flatMap(([productId]) => [productId, revisions.get(productId)])]
    );
  }
  for (const [failedIds, message] of [[missing, 'PASSPORT_NOT_BUILT'], [incomplete, 'PRODUCT_PASSPORT_INCOMPLETE']]) {
    if (!failedIds.length) continue;
    const guards = failedIds.map(() => '(product_id=? AND source_revision <=> ?)').join(' OR ');
    await db.query(
      `UPDATE prod_product_passport_snapshots SET status='error', last_error=?
       WHERE tenant_id=? AND store_id=? AND (${guards})`,
      [message, tenantId, storeId, ...failedIds.flatMap(productId => [productId, revisions.get(productId)])]
    );
  }
  if (incomplete.length) throw new Error(`PRODUCT_PASSPORT_INCOMPLETE:${incomplete.join(',')}`);
}

async function processBuildQueue() {
  if (buildRunning || !configuredBuilder || !configuredDb) return;
  buildRunning = true;
  try {
    while (pendingBuilds.size || pendingCatalogBuilds.size || pendingStateBuilds.size) {
      const catalog = [...pendingCatalogBuilds].find(([, entry]) => !(entry.retryAfter > Date.now()));
      if (catalog) {
        await processCatalogBuild(catalog);
        continue;
      }
      if (!pendingBuilds.size) {
        const states = [...pendingStateBuilds].find(([key]) => !pendingCatalogBuilds.has(key));
        if (states) await processStateBuild(states);
        else break;
        continue;
      }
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
    if (pendingBuilds.size || pendingCatalogBuilds.size || pendingStateBuilds.size) scheduleBuildTurn();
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
    let previous = Promise.resolve();
    for (let offset = 0; offset < fresh.length; offset += BUILD_BATCH_SIZE) {
      const batch = fresh.slice(offset, offset + BUILD_BATCH_SIZE);
      const request = previous.then(() => buildPassportBatch(db, tenantId, storeId, batch)).finally(() => {
        batch.forEach(id => { if (inflightBuilds.get(key(id)) === request) inflightBuilds.delete(key(id)); });
      });
      batch.forEach(id => inflightBuilds.set(key(id), request));
      waits.push(request);
      previous = request.catch(() => {});
    }
  }
  const results = await Promise.allSettled([...new Set(waits)]);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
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
    const revision = await catalogSync.getManifest({ db, tenantId, storeId });
    const payloads = await configuredBuilder(tenantId, storeId, ids);
    for (const passport of Object.values(payloads)) passport._snapshot_revision = revision;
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
  } finally {
    configuredStatusChanged?.({ tenantId, storeId, productIds: ids });
  }
}

async function readPassports({ db, tenantId, storeId, productIds, buildMissing = true, includeRevision = false }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return {};
  // Check persisted status on every read: another server process can invalidate a passport.
  for (let attempt = 0; attempt < 3; attempt++) {
    const [rows] = await db.query(
      `SELECT product_id, passport_json, status, schema_version, source_revision
       FROM prod_product_passport_snapshots
       WHERE tenant_id=? AND store_id=? AND product_id IN (?)`, [tenantId, storeId, ids]
    );
    const passports = rows.map(row => ({ row, passport: parseSnapshot(row.passport_json) }));
    const revisions = passports.filter(({ row, passport }) => row.status === 'ready'
      && Number(row.schema_version) === SNAPSHOT_SCHEMA_VERSION && passport?._snapshot_revision != null)
      .map(({ passport }) => BigInt(catalogSync.revision(passport._snapshot_revision)));
    const minimumRevision = revisions.length ? String(revisions.reduce((a, b) => a < b ? a : b)) : null;
    const [checkpoint] = minimumRevision === null || minimumRevision === '0' ? [[{ id: 0 }]] : await db.query(
      'SELECT id FROM catalog_changes WHERE tenant_id=? AND store_id=? AND id=? LIMIT 1',
      [tenantId, storeId, minimumRevision]
    );
    const dependencyIds = positiveIds(passports.flatMap(({ row, passport }) =>
      [row.product_id, ...(passport?.dependency_ids || [])]));
    const [changes] = minimumRevision === null ? [[]] : await db.query(
      `SELECT id, entity_type, entity_id, operation FROM catalog_changes
       WHERE tenant_id=? AND store_id=? AND id>? AND operation<>'stock'
         AND (entity_type<>'product' OR entity_id IS NULL OR entity_id IN (?)) ORDER BY id`,
      [tenantId, storeId, minimumRevision, dependencyIds]
    );
    const data = {};
    for (const { row, passport } of passports) {
      if (row.status !== 'ready' || Number(row.schema_version) !== SNAPSHOT_SCHEMA_VERSION) continue;
      if (!isFullPassport(passport) || passport._snapshot_revision == null) continue;
      const dependencies = new Set([Number(row.product_id), ...positiveIds(passport.dependency_ids)]);
      const groupIds = new Set((passport.optionAssignments || []).map(item => Number(item.group_id)));
      const collectGroups = groups => {
        for (const group of groups || []) {
          groupIds.add(Number(group.id));
          for (const item of group.items || []) {
            collectGroups(item.packaging_groups);
            const configuration = typeof item.configuration_json === 'string'
              ? JSON.parse(item.configuration_json) : item.configuration_json;
            for (const option of configuration?.option_items || []) groupIds.add(Number(option.group_id));
          }
        }
      };
      collectGroups(passport.options);
      const changed = !checkpoint.length || changes.some(change => {
        if (BigInt(change.id) <= BigInt(catalogSync.revision(passport._snapshot_revision))) return false;
        if (['combo', 'combo-block', 'category', 'checkout_settings', 'promotion'].includes(change.entity_type)) return false;
        if (change.entity_id == null) return true;
        if (change.entity_type === 'product') return dependencies.has(Number(change.entity_id))
          && (change.operation !== 'metadata' || Number(change.entity_id) === Number(row.product_id));
        if (change.entity_type === 'option-group') return groupIds.has(Number(change.entity_id));
        return true;
      });
      if (changed) continue;
      const { _snapshot_revision, ...publicPassport } = passport;
      publicPassport.revision = { ...publicPassport.revision, catalog_revision: catalogSync.revision(_snapshot_revision) };
      // Build generations/checkpoints detect concurrent edits; they are not
      // content versions. Unchanged dependent passports must retain a version.
      data[String(row.product_id)] = includeRevision ? {
        ...publicPassport,
        storefront_revision: getPassportContentRevision(publicPassport),
      } : publicPassport;
    }
    const missing = ids.filter(id => !data[String(id)]);
    if (!missing.length || !buildMissing) return data;
    // Deleted or hidden products legitimately have no public passport.
    const [existing] = await db.query('SELECT id FROM prod_products WHERE tenant_id=? AND id IN (?) AND is_active=1 AND site_visibility=1', [tenantId, missing]);
    const existingIds = new Set(existing.map(row => Number(row.id)));
    for (let index = ids.length - 1; index >= 0; index--) {
      if (missing.includes(ids[index]) && !existingIds.has(ids[index])) ids.splice(index, 1);
    }
    if (!ids.length) return {};
    const buildIds = missing.filter(id => existingIds.has(id));
    if (!buildIds.length) return data;
    if (attempt === 2) throw new Error('PRODUCT_PASSPORT_CHANGED_DURING_BUILD');
    await rebuildPassports(db, tenantId, storeId, buildIds);
  }
}

async function markProductsDirty({ db, tenantId, storeId, productIds, catalogChangeScope = null, operation = 'upsert', queueBuild = true }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return;
  if (operation === 'stock') {
    if (catalogChangeScope === 'store') await catalogSync.recordScopeChanges({ db, tenantId, storeId, entityType: 'product', operation }, ids);
    else if (catalogChangeScope === 'tenant') await catalogSync.recordTenantChanges({ db, tenantId, entityType: 'product', operation }, ids);
    return ids;
  }
  await db.query(
    `INSERT INTO prod_product_passport_snapshots (tenant_id, store_id, product_id, status, schema_version, source_revision)
     SELECT ?, ?, p.id, 'dirty', ?, UUID() FROM prod_products p
     WHERE p.tenant_id=? AND p.id IN (?)
     ON DUPLICATE KEY UPDATE status='dirty', source_revision=UUID(), last_error=NULL`,
    [tenantId, storeId, SNAPSHOT_SCHEMA_VERSION, tenantId, ids]
  );
  if (catalogChangeScope === 'tenant') {
    await catalogSync.recordTenantChanges({ db, tenantId, entityType: 'product', operation }, ids);
  } else if (catalogChangeScope === 'store') {
    await catalogSync.recordScopeChanges({ db, tenantId, storeId, entityType: 'product', operation }, ids);
  }
  if (queueBuild) enqueueBuild(tenantId, storeId, ids);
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

async function markRelatedProductsDirty({ db, tenantId, storeId, productIds, catalogChangeScope = null, operation = 'upsert', queueBuild = true }) {
  const related = await resolveRelatedProductIds({ db, tenantId, productIds });
  if (!related.length) return;
  await markProductsDirty({ db, tenantId, storeId, productIds: related, catalogChangeScope, operation, queueBuild });
  return related;
}

async function prepareRelatedProductsDirty({ db, tenantId, storeId, productIds, catalogChangeScope = null, operation = 'upsert', pendingCatalogChanges = null }) {
  const related = await resolveRelatedProductIds({ db, tenantId, productIds });
  if (!related.length) return [];
  if (operation === 'stock') {
    if (catalogChangeScope === 'store') await catalogSync.recordScopeChanges({
      db, tenantId, storeId, entityType: 'product', operation, deferEmit: true, pendingChanges: pendingCatalogChanges,
    }, related);
    return related;
  }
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
  if (!ids.length || !configuredDb) return;
  configuredDb.query(
    `SELECT product_id FROM prod_product_passport_snapshots
     WHERE tenant_id=? AND store_id=? AND product_id IN (?) AND status='dirty'`,
    [tenantId, storeId, ids]
  ).then(([rows]) => enqueueBuild(tenantId, storeId, rows.map(row => row.product_id)))
    .catch(error => console.error('product passport activation failed:', error));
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

function catalogError(code, status = 503) {
  return Object.assign(new Error(code), { code, httpStatus: status });
}

function scheduleBuildTurn() {
  if (buildTimer || buildRunning) return;
  const nextCatalogTurn = Math.min(...[...pendingCatalogBuilds.values()].map(entry => entry.retryAfter || 0));
  const hasRunnableStates = [...pendingStateBuilds.keys()].some(key => !pendingCatalogBuilds.has(key));
  const delay = !pendingBuilds.size && !hasRunnableStates && Number.isFinite(nextCatalogTurn)
    ? Math.max(150, nextCatalogTurn - Date.now()) : 150;
  buildTimer = setTimeout(() => {
    buildTimer = null;
    processBuildQueue().catch(error => console.error('catalog preparation queue failed:', error));
  }, delay);
  buildTimer.unref?.();
}

function stableSnapshotValue(value) {
  if (Array.isArray(value)) return value.map(stableSnapshotValue);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableSnapshotValue(value[key])]));
  }
  return value;
}

function getPassportContentRevision(passport) {
  if (!passport || typeof passport !== 'object') return null;
  const { _snapshot_revision, storefront_revision, revision, ...content } = passport;
  const hash = crypto.createHash('sha256').update(JSON.stringify(stableSnapshotValue({
    ...content, revision: { data_version: revision?.data_version },
  }))).digest('hex');
  return `${SNAPSHOT_SCHEMA_VERSION}:content:${hash}`;
}

async function getCatalogSourceRevision(db, tenantId, storeId) {
  const [rows] = await db.query(
    `SELECT COALESCE(MAX(id),0) AS revision FROM catalog_changes
     WHERE tenant_id=? AND store_id=? AND operation<>'stock'
       AND entity_type IN ('product','category','combo','combo-block','option-group','reference')`,
    [tenantId, storeId]
  );
  return catalogSync.revision(rows[0]?.revision);
}

async function readPublishedCatalog({ db = configuredDb, tenantId, storeId, catalogId = null, required = true }) {
  const [rows] = await db.query(
    `SELECT id, source_revision, payload_json, dependency_refs_json, content_hash, published_at
     FROM storefront_catalog_snapshots
     WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0
       AND schema_version=? AND status='ready' AND published_at IS NOT NULL
       AND ${catalogId ? 'id=?' : 'published_slot=1'} LIMIT 1`,
    [tenantId, storeId, CATALOG_SCHEMA_VERSION, ...(catalogId ? [catalogId] : [])]
  );
  const row = rows[0];
  if (!row) {
    if (required) throw catalogError(catalogId ? 'CATALOG_VERSION_NOT_AVAILABLE' : 'CATALOG_NOT_PREPARED');
    return null;
  }
  return { id: String(row.id), source_revision: String(row.source_revision),
    payload: parseSnapshot(row.payload_json), refs: parseSnapshot(row.dependency_refs_json) || {}, hash: row.content_hash };
}

async function readCatalogRecords({ db = configuredDb, tenantId, storeId, snapshotIds }) {
  const ids = [...new Set((snapshotIds || []).map(String))];
  const result = new Map();
  const cacheKey = id => `${tenantId}:${storeId}:${CATALOG_SCHEMA_VERSION}:${id}`;
  if (db === configuredDb) for (const id of ids) {
    const key = cacheKey(id), cached = preparedRecordCache.get(key);
    if (!cached) continue;
    preparedRecordCache.delete(key);
    preparedRecordCache.set(key, cached);
    result.set(id, structuredClone(cached.record));
  }
  const missing = ids.filter(id => !result.has(id));
  for (let offset = 0; offset < missing.length; offset += 200) {
    const [rows] = await db.query(
      `SELECT id,entity_type,entity_id,source_revision,payload_json,dependency_refs_json,content_hash
       FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND id IN (?)
         AND schema_version=? AND status='ready'`,
      [tenantId, storeId, missing.slice(offset, offset + 200), CATALOG_SCHEMA_VERSION]
    );
    for (const row of rows) result.set(String(row.id), { id: String(row.id), type: row.entity_type,
      entityId: Number(row.entity_id), revision: String(row.source_revision), payload: parseSnapshot(row.payload_json),
      refs: parseSnapshot(row.dependency_refs_json) || {}, hash: row.content_hash });
  }
  if (result.size !== ids.length) throw catalogError('CATALOG_REFERENCES_INCOMPLETE');
  if (db === configuredDb) for (const id of missing) {
    const record = result.get(id);
    if (!['category', 'product', 'combo', 'combo_block'].includes(record.type)) continue;
    const bytes = Buffer.byteLength(JSON.stringify(record));
    if (bytes > PREPARED_RECORD_CACHE_LIMIT) continue;
    const key = cacheKey(id);
    const existing = preparedRecordCache.get(key);
    if (existing) { preparedRecordCacheBytes -= existing.bytes; preparedRecordCache.delete(key); }
    while (preparedRecordCache.size && preparedRecordCacheBytes + bytes > PREPARED_RECORD_CACHE_LIMIT) {
      const oldest = preparedRecordCache.keys().next().value;
      preparedRecordCacheBytes -= preparedRecordCache.get(oldest).bytes;
      preparedRecordCache.delete(oldest);
    }
    preparedRecordCache.set(key, { record: structuredClone(record), bytes });
    preparedRecordCacheBytes += bytes;
  }
  return result;
}

async function readCatalogContents(options, catalog) {
  const ids = Object.values(catalog?.refs || {}).flatMap(group => Object.values(group || {}));
  return readCatalogRecords({ ...options, snapshotIds: ids });
}

async function persistCatalogEntities({ db, tenantId, storeId, sourceRevision, entities, previous = new Map(), reuse = true }) {
  const refs = {}, saved = new Map();
  const previousByKey = new Map([...previous.values()].map(row => [`${row.type}:${row.entityId}`, row]));
  const changed = [];
  for (const entity of entities) {
    const payload = JSON.stringify(stableSnapshotValue(entity.payload));
    const dependencies = JSON.stringify(stableSnapshotValue(entity.refs || {}));
    const hash = crypto.createHash('sha256').update(payload).update(dependencies).digest('hex');
    const old = previousByKey.get(`${entity.type}:${entity.id}`);
    refs[entity.type] ||= {};
    if (reuse && old?.hash === hash) {
      refs[entity.type][entity.id] = old.id;
      saved.set(old.id, old);
    } else changed.push({ ...entity, payload, dependencies, hash });
  }
  for (let offset = 0; offset < changed.length; offset += BUILD_BATCH_SIZE) {
    const batch = changed.slice(offset, offset + BUILD_BATCH_SIZE);
    await db.query(
      `INSERT INTO storefront_catalog_snapshots
       (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status,payload_json,dependency_refs_json,content_hash,generated_at,valid_until)
       VALUES ${batch.map(() => "(?,?,?,?,?,?,'ready',?,?,?,CURRENT_TIMESTAMP,?)").join(',')}
       ON DUPLICATE KEY UPDATE
         payload_json=IF(status='ready',payload_json,VALUES(payload_json)),
         dependency_refs_json=IF(status='ready',dependency_refs_json,VALUES(dependency_refs_json)),
         content_hash=IF(status='ready',content_hash,VALUES(content_hash)),
         generated_at=IF(status='ready',generated_at,CURRENT_TIMESTAMP),
         valid_until=IF(status='ready',valid_until,VALUES(valid_until)),
         last_error=IF(status='ready',last_error,NULL),status='ready'`,
      batch.flatMap(row => [tenantId, storeId, row.type, row.id, CATALOG_SCHEMA_VERSION,
        sourceRevision, row.payload, row.dependencies, row.hash, row.validUntil ? new Date(row.validUntil) : null])
    );
    const [rows] = await db.query(
      `SELECT id,entity_type,entity_id,source_revision,payload_json,dependency_refs_json,content_hash
       FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND source_revision=?
         AND schema_version=? AND (${batch.map(() => '(entity_type=? AND entity_id=?)').join(' OR ')})`,
      [tenantId, storeId, sourceRevision, CATALOG_SCHEMA_VERSION, ...batch.flatMap(row => [row.type, row.id])]
    );
    for (const entity of batch) {
      const row = rows.find(row => row.entity_type === entity.type && Number(row.entity_id) === Number(entity.id)
        && row.content_hash === entity.hash);
      if (!row || row.content_hash !== entity.hash) throw catalogError('CATALOG_ENTITY_REVISION_CONFLICT');
      const id = String(row.id);
      refs[entity.type][entity.id] = id;
      saved.set(id, { id, type: row.entity_type, entityId: Number(row.entity_id), revision: String(row.source_revision),
        payload: parseSnapshot(row.payload_json), refs: parseSnapshot(row.dependency_refs_json) || {}, hash: row.content_hash });
    }
  }
  return { refs, records: saved };
}

async function holdCatalogSave({ tenantId, storeId, productId }) {
  const revision = await getCatalogSourceRevision(configuredDb, tenantId, storeId);
  await configuredDb.query(
    `INSERT INTO storefront_catalog_snapshots
     (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status,dependency_refs_json,build_started_at)
     VALUES (?,?,'product',?,?,?,'building',JSON_OBJECT('save_pending',true),CURRENT_TIMESTAMP)
     ON DUPLICATE KEY UPDATE
       dependency_refs_json=IF(status='ready',dependency_refs_json,VALUES(dependency_refs_json)),
       build_started_at=IF(status='ready',build_started_at,CURRENT_TIMESTAMP),
       last_error=IF(status='ready',last_error,NULL)`,
    [tenantId, storeId, productId, CATALOG_SCHEMA_VERSION, revision]
  );
}

async function releaseCatalogSave({ tenantId, storeId, productIds }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return;
  await configuredDb.query(
    `UPDATE storefront_catalog_snapshots SET status='superseded'
     WHERE tenant_id=? AND store_id=? AND entity_type='product' AND entity_id IN (?)
       AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true`,
    [tenantId, storeId, ids]
  );
}

async function markCatalogSaveInterrupted({ tenantId, storeId, productIds }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return;
  await configuredDb.query(
    `UPDATE storefront_catalog_snapshots SET last_error='SAVE_INTERRUPTED'
     WHERE tenant_id=? AND store_id=? AND entity_type='product' AND entity_id IN (?)
       AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true`,
    [tenantId, storeId, ids]
  );
}

async function markInterruptedCatalogSaves({ tenantId, storeId }) {
  const [result] = await configuredDb.query(
    `UPDATE storefront_catalog_snapshots SET last_error='SAVE_INTERRUPTED'
     WHERE tenant_id=? AND store_id=? AND entity_type='product' AND status='building'
       AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true
       AND (build_started_at IS NULL OR build_started_at < CURRENT_TIMESTAMP - INTERVAL 5 MINUTE)
       AND (last_error IS NULL OR last_error<>'SAVE_INTERRUPTED')`,
    [tenantId, storeId]
  );
  if (Number(result.affectedRows || 0)) {
    console.warn('Storefront catalog is waiting for an interrupted product save to be resumed:', tenantId, storeId);
  }
}

async function queueCatalogBuild({ tenantId, storeId, wait = false }) {
  if (!configuredCatalogBuilder) throw catalogError('CATALOG_BUILDER_UNAVAILABLE');
  const targetRevision = await getCatalogSourceRevision(configuredDb, tenantId, storeId);
  const published = await readPublishedCatalog({ tenantId, storeId, required: false });
  if (published && published.source_revision === targetRevision) return published;
  const key = buildGroupKey(tenantId, storeId);
  let entry = pendingCatalogBuilds.get(key);
  if (!entry) {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    // Automatic preparations also retain their errors in the durable job row.
    promise.catch(() => {});
    entry = { tenantId, storeId, targetRevision, promise, resolve, reject, previousPublished: published };
    pendingCatalogBuilds.set(key, entry);
  } else if (BigInt(targetRevision) > BigInt(entry.targetRevision)) entry.targetRevision = targetRevision;
  entry.retryAfter = 0;
  try {
    await configuredDb.query(
      `INSERT INTO storefront_catalog_snapshots
       (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status)
       VALUES (?,?,'catalog',0,?,?,'dirty')
       ON DUPLICATE KEY UPDATE status=IF(status IN ('error','superseded'),'dirty',status)`,
      [tenantId, storeId, CATALOG_SCHEMA_VERSION, targetRevision]
    );
  } catch (error) {
    if (pendingCatalogBuilds.get(key) === entry) pendingCatalogBuilds.delete(key);
    entry.reject(error);
    throw error;
  }
  // A completed save must wake a build previously delayed by a save hold.
  if (buildTimer && !buildRunning) {
    clearTimeout(buildTimer);
    buildTimer = null;
  }
  scheduleBuildTurn();
  return wait ? entry.promise : { source_revision: targetRevision, status: 'dirty' };
}

async function publishPreparedRows(conn, tenantId, storeId, records) {
  const groups = new Map();
  for (const row of records.values()) {
    if (!['product_state', 'combo_state'].includes(row.type)) continue;
    if (!groups.has(row.type)) groups.set(row.type, []);
    groups.get(row.type).push(row);
  }
  for (const [type, candidates] of groups) {
    const [current] = await conn.query(`SELECT entity_id,source_revision,dependency_refs_json FROM storefront_catalog_snapshots
      WHERE tenant_id=? AND store_id=? AND entity_type=? AND entity_id IN (?) AND published_slot=1 FOR UPDATE`,
      [tenantId, storeId, type, candidates.map(row => row.entityId)]);
    const rows = candidates.filter(row => {
      const old = current.find(value => Number(value.entity_id) === row.entityId);
      return !old || String(parseSnapshot(old.dependency_refs_json)?.snapshot_id) !== String(row.refs.snapshot_id)
        || BigInt(row.revision) >= BigInt(old.source_revision);
    });
    if (!rows.length) continue;
    await conn.query(
      `UPDATE storefront_catalog_snapshots SET published_slot=NULL
       WHERE tenant_id=? AND store_id=? AND entity_type=? AND entity_id IN (?) AND published_slot=1`,
      [tenantId, storeId, type, rows.map(row => row.entityId)]
    );
    await conn.query(
      `UPDATE storefront_catalog_snapshots SET published_slot=1,published_at=CURRENT_TIMESTAMP
       WHERE tenant_id=? AND store_id=? AND id IN (?) AND status='ready'`,
      [tenantId, storeId, rows.map(row => row.id)]
    );
  }
}

async function processCatalogBuild([key, entry]) {
  const { tenantId, storeId } = entry;
  const lockName = `storefront-catalog:${Number(tenantId)}:${Number(storeId)}`;
  let jobId, token, buildRevision, lockConnection, ownsLock = false, deferred = false;
  try {
    // Session locks disappear when a process/connection exits. A durable
    // building flag alone cannot tell a live worker from an interrupted one.
    lockConnection = await configuredDb.getDedicatedConnection();
    const [locks] = await lockConnection.query('SELECT GET_LOCK(?,0) AS acquired', [lockName]);
    ownsLock = Number(locks[0]?.acquired) === 1;
    if (!ownsLock) {
      entry.retryAfter = Date.now() + 1000;
      deferred = true;
      return;
    }
    entry.retryAfter = 0;
    for (;;) {
      const sourceRevision = entry.targetRevision;
      buildRevision = sourceRevision;
      await markInterruptedCatalogSaves({ tenantId, storeId });
      const [holds] = await configuredDb.query(
        `SELECT entity_id,last_error FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=?
         AND entity_type='product' AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true LIMIT 1`,
        [tenantId, storeId]
      );
      if (holds.length) {
        const interrupted = holds.some(row => row.last_error === 'SAVE_INTERRUPTED');
        entry.retryAfter = Date.now() + (interrupted ? 60000 : 1000);
        deferred = true;
        return;
      }
      const previous = await readPublishedCatalog({ tenantId, storeId, required: false });
      if (previous?.source_revision === sourceRevision) {
        if (entry.previousPublished?.id !== previous.id) {
          const oldRefs = entry.previousPublished?.refs.product || {};
          const nextRefs = previous.refs.product || {};
          const productIds = [...new Set([...Object.keys(oldRefs), ...Object.keys(nextRefs)])]
            .filter(id => oldRefs[id] !== nextRefs[id]).map(Number);
          configuredCatalogPublished?.({ tenantId, storeId, catalogId: previous.id, revision: sourceRevision,
            productIds, categoryIds: Object.keys(previous.refs.category || {}).map(Number) });
        }
        entry.resolve(previous);
        return;
      }
      const [jobs] = await configuredDb.query(
        `SELECT id,status,build_started_at FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=?
         AND entity_type='catalog' AND entity_id=0 AND schema_version=? AND source_revision=? LIMIT 1`,
        [tenantId, storeId, CATALOG_SCHEMA_VERSION, sourceRevision]
      );
      jobId = jobs[0]?.id;
      if (!jobId) throw catalogError('CATALOG_PREPARATION_JOB_MISSING');
      token = crypto.randomUUID();
      const [claimed] = await configuredDb.query(
        `UPDATE storefront_catalog_snapshots SET status='building',build_token=?,build_started_at=CURRENT_TIMESTAMP,last_error=NULL
         WHERE id=? AND status IN ('dirty','error','superseded','building')`, [token, jobId]
      );
      if (!claimed.affectedRows) throw catalogError('CATALOG_PREPARATION_JOB_CHANGED', 409);
      const previousRecords = previous ? await readCatalogContents({ tenantId, storeId }, previous) : new Map();
      const checkpointRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
      const prepared = await configuredCatalogBuilder(tenantId, storeId, { previous, previousRecords });
      const stored = await persistCatalogEntities({ db: configuredDb, tenantId, storeId,
        sourceRevision, entities: prepared.entities, previous: previousRecords });
      const manifest = { ...prepared.manifest, checkpoint_revision: checkpointRevision };
      const current = { id: String(jobId), source_revision: sourceRevision, payload: manifest, refs: stored.refs };
      const stateRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
      const changedProductIds = Object.entries(stored.refs.product || {})
        .filter(([id, snapshot]) => previous?.refs.product?.[id] !== snapshot).map(([id]) => Number(id));
      const changedComboIds = Object.entries(stored.refs.combo || {})
        .filter(([id, snapshot]) => previous?.refs.combo?.[id] !== snapshot).map(([id]) => Number(id));
      const waitingState = pendingStateBuilds.get(key);
      const refreshAllStates = !previous || waitingState?.all === true;
      const stateEntities = await configuredStateBuilder(tenantId, storeId, { catalog: current,
        records: stored.records, productIds: [...new Set([...changedProductIds, ...(waitingState?.ids || [])])],
        affectedComboIds: changedComboIds, full: refreshAllStates, preparedBlocks: true });
      const states = await persistCatalogEntities({ db: configuredDb, tenantId, storeId,
        sourceRevision: stateRevision, entities: stateEntities, reuse: false });
      const latest = await getCatalogSourceRevision(configuredDb, tenantId, storeId);
      if (latest !== sourceRevision || entry.targetRevision !== sourceRevision) {
        await configuredDb.query("UPDATE storefront_catalog_snapshots SET status='superseded' WHERE id=? AND build_token=?", [jobId, token]);
        entry.targetRevision = latest;
        await configuredDb.query(
          `INSERT INTO storefront_catalog_snapshots (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status)
           VALUES (?,?,'catalog',0,?,?,'dirty') ON DUPLICATE KEY UPDATE status=IF(status='ready',status,'dirty')`,
          [tenantId, storeId, CATALOG_SCHEMA_VERSION, latest]
        );
        continue;
      }
      const [ownership] = await lockConnection.query('SELECT IS_USED_LOCK(?)=CONNECTION_ID() AS owned', [lockName]);
      if (Number(ownership[0]?.owned) !== 1) throw catalogError('CATALOG_PUBLICATION_OWNERSHIP_LOST', 409);
      const conn = await configuredDb.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query("SELECT id FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0 FOR UPDATE", [tenantId, storeId]);
        if (await getCatalogSourceRevision(conn, tenantId, storeId) !== sourceRevision) throw catalogError('CATALOG_CHANGED_DURING_PUBLICATION', 409);
        const [pending] = await conn.query(
          `SELECT id FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='product'
           AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true LIMIT 1`, [tenantId, storeId]
        );
        if (pending.length) throw catalogError('CATALOG_SAVE_IN_PROGRESS', 409);
        await conn.query("UPDATE storefront_catalog_snapshots SET published_slot=NULL WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0 AND published_slot=1", [tenantId, storeId]);
        const payload = JSON.stringify(manifest), refs = JSON.stringify(stored.refs);
        const hash = crypto.createHash('sha256').update(payload).update(refs).digest('hex');
        const [published] = await conn.query(
          `UPDATE storefront_catalog_snapshots SET status='ready',payload_json=?,dependency_refs_json=?,content_hash=?,
           generated_at=CURRENT_TIMESTAMP,published_at=CURRENT_TIMESTAMP,published_slot=1,last_error=NULL
           WHERE id=? AND build_token=? AND status='building'`, [payload, refs, hash, jobId, token]
        );
        if (!published.affectedRows) throw catalogError('CATALOG_PUBLICATION_OWNERSHIP_LOST', 409);
        for (const [kind, type] of [['product', 'product_state'], ['combo', 'combo_state']]) {
          const removed = Object.keys(previous?.refs[kind] || {}).filter(id => !stored.refs[kind]?.[id]);
          if (removed.length) await conn.query(`UPDATE storefront_catalog_snapshots SET published_slot=NULL
            WHERE tenant_id=? AND store_id=? AND entity_type=? AND entity_id IN (?) AND published_slot=1`,
            [tenantId, storeId, type, removed]);
        }
        await publishPreparedRows(conn, tenantId, storeId, states.records);
        await conn.commit();
      } catch (error) { await conn.rollback(); throw error; }
      finally { conn.release(); }
      const changedProducts = Object.entries(stored.refs.product || {})
        .filter(([id, snapshot]) => previous?.refs.product?.[id] !== snapshot).map(([id]) => Number(id));
      const removedProducts = Object.keys(previous?.refs.product || {}).filter(id => !stored.refs.product?.[id]).map(Number);
      configuredCatalogPublished?.({ tenantId, storeId, catalogId: String(jobId), revision: sourceRevision,
        productIds: [...changedProducts, ...removedProducts], categoryIds: Object.keys(stored.refs.category || {}).map(Number),
        readyRevisions: Object.fromEntries(changedProducts.map(id => [id, stored.records.get(String(stored.refs.product[id])).payload.storefront_revision])) });
      entry.previousPublished = current;
      const inventoryRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
      if (BigInt(inventoryRevision) > BigInt(stateRevision)) queueStateBuild({ tenantId, storeId });
      schedulePreparedStateBoundary();
      const newest = await getCatalogSourceRevision(configuredDb, tenantId, storeId);
      if (newest !== sourceRevision || entry.targetRevision !== sourceRevision) {
        entry.targetRevision = newest;
        await configuredDb.query(`INSERT INTO storefront_catalog_snapshots
          (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status)
          VALUES (?,?,'catalog',0,?,?,'dirty') ON DUPLICATE KEY UPDATE status=IF(status='ready',status,'dirty')`,
          [tenantId, storeId, CATALOG_SCHEMA_VERSION, newest]);
        continue;
      }
      entry.resolve(current);
      return;
    }
  } catch (error) {
    try {
      const latest = buildRevision && await getCatalogSourceRevision(configuredDb, tenantId, storeId);
      if (latest && latest !== buildRevision) {
        if (jobId && token) await configuredDb.query(
          "UPDATE storefront_catalog_snapshots SET status='superseded' WHERE id=? AND build_token=? AND status='building'",
          [jobId, token]
        );
        await configuredDb.query(
          `INSERT INTO storefront_catalog_snapshots (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status)
           VALUES (?,?,'catalog',0,?,?,'dirty') ON DUPLICATE KEY UPDATE status=IF(status IN ('error','superseded'),'dirty',status)`,
          [tenantId, storeId, CATALOG_SCHEMA_VERSION, latest]
        );
        entry.targetRevision = latest;
        entry.retryAfter = 0;
        deferred = true;
        return;
      }
    } catch (revisionError) {
      console.error('Catalog preparation revision check failed:', revisionError);
    }
    if (error.code === 'CATALOG_SAVE_IN_PROGRESS') {
      try {
        if (jobId && token) await configuredDb.query(
          "UPDATE storefront_catalog_snapshots SET status='dirty',last_error=NULL WHERE id=? AND build_token=? AND status='building'",
          [jobId, token]
        );
        entry.retryAfter = Date.now() + 1000;
        deferred = true;
        return;
      } catch (deferError) {
        error = deferError;
      }
    }
    try {
      const context = error.pricingContext;
      const message = error.message === 'INVALID_PRODUCT_CONFIGURATION' && context
        ? `${error.message}:product=${context.product_id}:reason=${context.reason}`
          + (context.option_item_id != null ? `:option=${context.option_item_id}` : '')
          + (context.group_id != null ? `:group=${context.group_id}` : '')
        : error.message;
      if (jobId && token) await configuredDb.query(
        "UPDATE storefront_catalog_snapshots SET status='error',last_error=? WHERE id=? AND build_token=? AND status='building'",
        [String(message).slice(0, 1000), jobId, token]
      );
    } catch (recordError) { console.error('Catalog preparation error recording failed:', recordError); }
    entry.reject(error);
    console.error('Storefront catalog preparation failed:', tenantId, storeId, error);
  } finally {
    if (lockConnection) {
      try { if (ownsLock) await lockConnection.query('SELECT RELEASE_LOCK(?)', [lockName]); }
      catch (error) { console.error('Catalog preparation lock release failed:', error); }
      finally { await lockConnection.end().catch(error => console.error('Catalog lock connection close failed:', error)); }
    }
    if (!deferred && pendingCatalogBuilds.get(key) === entry) pendingCatalogBuilds.delete(key);
  }
}

function queueStateBuild({ tenantId, storeId, productIds = [] }) {
  const key = buildGroupKey(tenantId, storeId);
  let entry = pendingStateBuilds.get(key);
  if (!entry) { entry = { tenantId, storeId, ids: new Set(), all: false }; pendingStateBuilds.set(key, entry); }
  if (!positiveIds(productIds).length) entry.all = true;
  positiveIds(productIds).forEach(id => entry.ids.add(id));
  scheduleBuildTurn();
}

async function processStateBuild([key, entry]) {
  pendingStateBuilds.delete(key);
  const { tenantId, storeId } = entry;
  try {
    const catalog = await readPublishedCatalog({ tenantId, storeId, required: false });
    if (!catalog) return;
    if (await getCatalogSourceRevision(configuredDb, tenantId, storeId) !== catalog.source_revision) {
      if (!pendingCatalogBuilds.has(key)) await queueCatalogBuild({ tenantId, storeId });
      queueStateBuild({ tenantId, storeId, productIds: entry.all ? [] : [...entry.ids] });
      return;
    }
    const records = await readCatalogContents({ tenantId, storeId }, catalog);
    const sourceRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
    const entities = await configuredStateBuilder(tenantId, storeId, {
      catalog, records, productIds: [...entry.ids], full: entry.all || !entry.ids.size });
    const stillPublished = await readPublishedCatalog({ tenantId, storeId });
    if (stillPublished.id !== catalog.id || await getCatalogSourceRevision(configuredDb, tenantId, storeId) !== catalog.source_revision) {
      if (!pendingCatalogBuilds.has(key)) await queueCatalogBuild({ tenantId, storeId });
      queueStateBuild({ tenantId, storeId, productIds: entry.all ? [] : [...entry.ids] });
      return;
    }
    const stored = await persistCatalogEntities({ db: configuredDb, tenantId, storeId, sourceRevision, entities, reuse: false });
    const conn = await configuredDb.getConnection();
    try {
      await conn.beginTransaction();
      const [published] = await conn.query(
        "SELECT id FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0 AND published_slot=1 FOR UPDATE", [tenantId, storeId]
      );
      if (String(published[0]?.id) !== catalog.id) { await conn.rollback(); queueStateBuild(entry); return; }
      await publishPreparedRows(conn, tenantId, storeId, stored.records);
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
    schedulePreparedStateBoundary();
    configuredCatalogPublished?.({ tenantId, storeId, catalogId: catalog.id, revision: sourceRevision,
      productIds: entities.filter(row => row.type === 'product_state').map(row => row.id), stateOnly: true });
  } catch (error) {
    console.error('Prepared storefront state update failed:', tenantId, storeId, error);
    const retry = setTimeout(() => queueStateBuild({ tenantId, storeId, productIds: entry.all ? [] : [...entry.ids] }), 30000);
    retry.unref?.();
  }
}

async function readPreparedStates({ db = configuredDb, tenantId, storeId, type, entityIds, inputRefs = {} }) {
  const ids = positiveIds(entityIds);
  if (!ids.length) return {};
  const [rows] = await db.query(
    `SELECT entity_id,payload_json,dependency_refs_json,source_revision FROM storefront_catalog_snapshots
     WHERE id IN (SELECT latest.id FROM (
       SELECT MAX(id) AS id FROM storefront_catalog_snapshots
       WHERE tenant_id=? AND store_id=? AND entity_type=? AND schema_version=? AND status='ready' AND published_at IS NOT NULL
         AND (${ids.map(() => "(entity_id=? AND JSON_UNQUOTE(JSON_EXTRACT(dependency_refs_json,'$.snapshot_id'))=?)").join(' OR ')})
       GROUP BY entity_id
     ) latest)`,
    [tenantId, storeId, type, CATALOG_SCHEMA_VERSION, ...ids.flatMap(id => [id, String(inputRefs[id] || '')])]
  );
  const result = {};
  for (const row of rows) {
    const dependencies = parseSnapshot(row.dependency_refs_json) || {};
    if (result[row.entity_id] || String(dependencies.snapshot_id) !== String(inputRefs[row.entity_id])) continue;
    result[row.entity_id] = { ...parseSnapshot(row.payload_json), prepared_state_revision: String(row.source_revision) };
  }
  if (ids.some(id => !result[id])) throw catalogError('CATALOG_STATE_NOT_PREPARED');
  return result;
}

async function recoverCatalogPreparation() {
  if (!configuredCatalogBuilder) return;
  const [stores] = await configuredDb.query('SELECT tenant_id,id FROM ten_stores WHERE is_active=1');
  for (const store of stores) {
    const key = buildGroupKey(store.tenant_id, store.id);
    if (!catalogSubscriptions.has(key)) catalogSubscriptions.set(key, catalogSync.subscribe(store.tenant_id, store.id, change => {
      if (change.entity_type === 'checkout_settings') return;
      if (change.operation === 'stock' || change.entity_type === 'inventory' || change.entity_type === 'promotion') {
        queueStateBuild({ tenantId: store.tenant_id, storeId: store.id, productIds: change.entity_ids || [change.entity_id] });
      } else {
        void queueCatalogBuild({ tenantId: store.tenant_id, storeId: store.id })
          .catch(error => console.error('Catalog publication scheduling failed:', error));
      }
    }));
    await markInterruptedCatalogSaves({ tenantId: store.tenant_id, storeId: store.id });
    const [holds] = await configuredDb.query(
      `SELECT id,last_error FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='product'
       AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true LIMIT 1`, [store.tenant_id, store.id]
    );
    if (!holds.length) await queueCatalogBuild({ tenantId: store.tenant_id, storeId: store.id });
    const [outdated] = await configuredDb.query(`SELECT 1 FROM storefront_catalog_snapshots state
      WHERE state.tenant_id=? AND state.store_id=? AND state.entity_type='product_state' AND state.published_slot=1
        AND EXISTS (SELECT 1 FROM catalog_changes c WHERE c.tenant_id=state.tenant_id AND c.store_id=state.store_id
          AND c.id>state.source_revision AND (c.operation='stock' OR c.entity_type='promotion')) LIMIT 1`, [store.tenant_id, store.id]);
    if (outdated.length) queueStateBuild({ tenantId: store.tenant_id, storeId: store.id });
  }
  schedulePreparedStateBoundary();
}

let preparedStateBoundaryTimer = null;
let preparedStateBoundaryGeneration = 0;
async function schedulePreparedStateBoundary() {
  const generation = ++preparedStateBoundaryGeneration;
  if (preparedStateBoundaryTimer) clearTimeout(preparedStateBoundaryTimer);
  try {
    const [rows] = await configuredDb.query("SELECT MIN(valid_until) AS boundary FROM storefront_catalog_snapshots WHERE published_slot=1 AND entity_type IN ('product_state','combo_state')");
    if (generation !== preparedStateBoundaryGeneration || !rows[0]?.boundary) return;
    preparedStateBoundaryTimer = setTimeout(async () => {
      try {
        const [scopes] = await configuredDb.query("SELECT DISTINCT tenant_id,store_id FROM storefront_catalog_snapshots WHERE published_slot=1 AND entity_type IN ('product_state','combo_state') AND valid_until<=CURRENT_TIMESTAMP");
        for (const scope of scopes) await catalogSync.recordScopeChange({ db: configuredDb, tenantId: scope.tenant_id, storeId: scope.store_id, entityType: 'promotion', operation: 'upsert' });
      } catch (error) { console.error('Scheduled storefront state refresh failed:', error); }
    }, Math.min(2147483647, Math.max(1000, new Date(rows[0].boundary).getTime() - Date.now())));
    preparedStateBoundaryTimer.unref?.();
  } catch (error) { console.error('Prepared state boundary scheduling failed:', error); }
}

function configure({ db, builder, onStatusChanged, catalogBuilder, stateBuilder, onCatalogPublished }) {
  if (configuredDb !== db) { preparedRecordCache.clear(); preparedRecordCacheBytes = 0; }
  configuredDb = db;
  configuredBuilder = builder;
  configuredStatusChanged = onStatusChanged;
  configuredCatalogBuilder = catalogBuilder;
  configuredStateBuilder = stateBuilder;
  configuredCatalogPublished = onCatalogPublished;
  setTimeout(() => {
    scheduleInitialBackfill(db).catch((error) => console.error("product passport initial backfill skipped:", error));
    recoverCatalogPreparation().catch(error => console.error('catalog preparation recovery failed:', error));
  }, 1000).unref?.();
  if (catalogRecoveryTimer) clearInterval(catalogRecoveryTimer);
  catalogRecoveryTimer = setInterval(() => {
    recoverCatalogPreparation().catch(error => console.error('catalog preparation recovery failed:', error));
  }, 60000);
  catalogRecoveryTimer.unref?.();
}

module.exports = {
  schemaVersion: SNAPSHOT_SCHEMA_VERSION,
  configure,
  readPassports,
  getPassportContentRevision,
  markProductsDirty,
  markRelatedProductsDirty,
  resolveRelatedProductIds,
  prepareRelatedProductsDirty,
  activatePreparedProductsDirty,
  readPublishedCatalog, readCatalogRecords, readCatalogContents, readPreparedStates,
  queueCatalogBuild, queueStateBuild, holdCatalogSave, releaseCatalogSave, markCatalogSaveInterrupted,
};

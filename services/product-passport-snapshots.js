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
    `SELECT snapshot_version AS id, state_checkpoint, source_revision, payload_json, dependency_refs_json, content_hash, published_at
     FROM storefront_catalog_snapshots
     WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0
       AND schema_version=? AND status='ready' AND published_at IS NOT NULL
       AND published_slot=1 ${catalogId ? 'AND snapshot_version=?' : ''} LIMIT 1`,
    [tenantId, storeId, CATALOG_SCHEMA_VERSION, ...(catalogId ? [String(catalogId)] : [])]
  );
  const row = rows[0];
  if (!row) {
    if (required) throw catalogError(catalogId ? 'CATALOG_VERSION_NOT_AVAILABLE' : 'CATALOG_NOT_PREPARED', catalogId ? 409 : 503);
    return null;
  }
  return { id: String(row.id), stateCheckpoint: row.state_checkpoint == null ? null : String(row.state_checkpoint), source_revision: String(row.source_revision),
    payload: parseSnapshot(row.payload_json), refs: parseSnapshot(row.dependency_refs_json) || {}, hash: row.content_hash };
}

async function readCatalogRecords({ db = configuredDb, tenantId, storeId, snapshotIds, refs }) {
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
      `SELECT snapshot_version AS id,entity_type,entity_id,source_revision,payload_json,dependency_refs_json,content_hash
       FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND snapshot_version IN (?)
         AND schema_version=? AND status='ready'`,
      [tenantId, storeId, missing.slice(offset, offset + 200), CATALOG_SCHEMA_VERSION]
    );
    for (const row of rows) result.set(String(row.id), { id: String(row.id), type: row.entity_type,
      entityId: Number(row.entity_id), revision: String(row.source_revision), payload: parseSnapshot(row.payload_json),
      refs: parseSnapshot(row.dependency_refs_json) || {}, hash: row.content_hash });
  }
  if (result.size !== ids.length) {
    const unreadable = new Set(ids.filter(id => !result.has(id)));
    const keys = [];
    for (const [kind, group] of Object.entries(refs || {})) {
      for (const [id, version] of Object.entries(group)) {
        if (unreadable.has(String(version))) keys.push(`${kind}:${id}`);
      }
    }
    throw Object.assign(catalogError('CATALOG_REFERENCES_INCOMPLETE', 409), {
      missingVersions: [...unreadable], missingEntities: keys,
    });
  }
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
  const ids = Object.entries(catalog?.refs || {}).filter(([kind]) => !options.skipProducts || kind !== 'product')
    .flatMap(([, group]) => Object.values(group || {}));
  return readCatalogRecords({ ...options, snapshotIds: ids, refs: catalog?.refs });
}

function prepareCatalogEntities({ sourceRevision, entities, previous = new Map() }) {
  const refs = {}, saved = new Map();
  const previousByKey = new Map([...previous.values()].map(row => [`${row.type}:${row.entityId}`, row]));
  const changed = [];
  for (const entity of entities) {
    const old = previousByKey.get(`${entity.type}:${entity.id}`);
    refs[entity.type] ||= {};
    if (old && old.payload === entity.payload) {
      refs[entity.type][entity.id] = old.id;
      saved.set(old.id, old);
      continue;
    }
    const payload = JSON.stringify(stableSnapshotValue(entity.payload));
    const dependencies = JSON.stringify(stableSnapshotValue(entity.refs || {}));
    const hash = crypto.createHash('sha256').update(payload).update(dependencies).digest('hex');
    if (old?.hash === hash) {
      refs[entity.type][entity.id] = old.id;
      saved.set(old.id, old);
      continue;
    }
    // The public token changes with content. The physical primary key stays stable.
    const id = crypto.randomUUID();
    refs[entity.type][entity.id] = id;
    saved.set(id, { id, type: entity.type, entityId: Number(entity.id), revision: sourceRevision,
      payload: entity.payload, refs: entity.refs || {}, hash });
    changed.push({ ...entity, version: id, payload, dependencies, hash });
  }
  return { refs, records: saved, changed, sourceRevision };
}

async function persistCatalogEntities(conn, tenantId, storeId, prepared, state = false) {
  const { changed, sourceRevision } = prepared;
  let written = 0;
  for (let offset = 0; offset < changed.length; offset += BUILD_BATCH_SIZE) {
    let batch = changed.slice(offset, offset + BUILD_BATCH_SIZE);
    if (state) {
      // The store checkpoint tracks consumed stock events independently of the payload.
      const [existing] = await conn.query(
        `SELECT entity_type,entity_id,content_hash,valid_until FROM storefront_catalog_snapshots
         WHERE tenant_id=? AND store_id=? AND record_slot=1 AND published_slot=1
           AND (entity_type,entity_id) IN (?)`,
        [tenantId, storeId, batch.map(row => [row.type, row.id])]);
      batch = batch.filter(row => !existing.some(old => old.entity_type === row.type && Number(old.entity_id) === row.id
        && old.content_hash === row.hash && Number(new Date(old.valid_until)) === Number(new Date(row.validUntil))));
      if (!batch.length) continue;
    }
    await conn.query(
      `INSERT INTO storefront_catalog_snapshots
       (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status,payload_json,
        dependency_refs_json,content_hash,generated_at,valid_until,record_slot,snapshot_version,published_at,published_slot)
       VALUES ${batch.map(() => "(?,?,?,?,?,?,'ready',?,?,?,CURRENT_TIMESTAMP,?,1,?,CURRENT_TIMESTAMP,?)").join(',')}
       ON DUPLICATE KEY UPDATE
         record_slot=VALUES(record_slot),status=VALUES(status),
         snapshot_version=${state ? 'IF(content_hash=VALUES(content_hash),snapshot_version,VALUES(snapshot_version))' : 'VALUES(snapshot_version)'},
         payload_json=IF(content_hash=VALUES(content_hash),payload_json,VALUES(payload_json)),
         dependency_refs_json=IF(content_hash=VALUES(content_hash),dependency_refs_json,VALUES(dependency_refs_json)),
         content_hash=VALUES(content_hash),source_revision=VALUES(source_revision),schema_version=VALUES(schema_version),
         generated_at=CURRENT_TIMESTAMP,published_at=CURRENT_TIMESTAMP,valid_until=VALUES(valid_until)`,
      batch.flatMap(row => [tenantId, storeId, row.type, row.id, CATALOG_SCHEMA_VERSION,
        sourceRevision, row.payload, row.dependencies, row.hash, row.validUntil ? new Date(row.validUntil) : null,
        row.version, state ? 1 : null])
    );
    written += batch.length;
  }
  return written;
}

async function holdCatalogSave({ tenantId, storeId, productId, saveKey }) {
  const revision = await getCatalogSourceRevision(configuredDb, tenantId, storeId);
  await configuredDb.query(
    `INSERT INTO storefront_catalog_snapshots
     (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status,dependency_refs_json,build_started_at)
     VALUES (?,?,'product',?,?,?,'building',JSON_OBJECT('save_pending',true,'owners',JSON_OBJECT(?,true)),CURRENT_TIMESTAMP)
     ON DUPLICATE KEY UPDATE
       dependency_refs_json=JSON_MERGE_PATCH(dependency_refs_json,VALUES(dependency_refs_json)),
       build_started_at=IF(status='ready',build_started_at,CURRENT_TIMESTAMP),
       last_error=IF(status='ready',last_error,NULL)`,
    [tenantId, storeId, productId, CATALOG_SCHEMA_VERSION, revision, saveKey]
  );
}

async function releaseCatalogSave({ tenantId, storeId, productIds, saveKey = null, deleted = false, completedEditor = null }) {
  const ids = positiveIds(productIds);
  if (!ids.length) return;
  if (completedEditor) {
    // A complete atomic edit supersedes an abandoned legacy save across this tenant's stores.
    // A renewed hold updates build_started_at, so the DELETE cannot clear a new writer.
    await completedEditor.query(`DELETE FROM storefront_catalog_snapshots
      WHERE tenant_id=? AND entity_type='product' AND entity_id IN (?) AND status='building'
        AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true
        AND last_error='SAVE_INTERRUPTED'
        AND (build_started_at IS NULL OR build_started_at < CURRENT_TIMESTAMP - INTERVAL 5 MINUTE)`,
      [tenantId, ids]);
    return;
  }
  const pending = `tenant_id=? AND store_id=? AND entity_type='product' AND entity_id IN (?)
       AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true`;
  if (saveKey) {
    const path = `$.owners."${saveKey}"`;
    await configuredDb.query(
      `UPDATE storefront_catalog_snapshots SET dependency_refs_json=JSON_REMOVE(dependency_refs_json,?)
       WHERE ${pending} AND JSON_CONTAINS_PATH(dependency_refs_json,'one',?)`,
      [path, tenantId, storeId, ids, path]);
  }
  // Recheck the owner set in the DELETE itself, including any concurrently added owner.
  await configuredDb.query(
    `DELETE FROM storefront_catalog_snapshots WHERE ${pending}
       AND (? OR COALESCE(JSON_LENGTH(dependency_refs_json,'$.owners'),0)=0)`,
    [tenantId, storeId, ids, deleted]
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

async function missingCatalogReferences(tenantId, storeId, catalog) {
  const [versions] = await configuredDb.query(
    `SELECT entity_type,entity_id,snapshot_version FROM storefront_catalog_snapshots
     WHERE tenant_id=? AND store_id=? AND record_slot=1 AND status='ready' AND schema_version=?
       AND entity_type IN ('product','category','combo','combo_block')`,
    [tenantId, storeId, CATALOG_SCHEMA_VERSION]);
  const available = new Map(versions.map(row => [`${row.entity_type}:${row.entity_id}`, row.snapshot_version]));
  const missing = new Set();
  for (const [kind, group] of Object.entries(catalog.refs)) {
    for (const [id, version] of Object.entries(group)) {
      const key = `${kind}:${id}`;
      if (!version || available.get(key) !== version) missing.add(key);
    }
  }
  for (const id of catalog.payload.product_ids) if (!catalog.refs.product?.[id]) missing.add(`product:${id}`);
  for (const id of catalog.payload.combo_ids) {
    if (!catalog.refs.combo?.[id]) missing.add(`combo:${id}`);
    for (const block of catalog.payload.combo_inputs[id]) if (!catalog.refs.combo_block?.[block]) missing.add(`combo_block:${block}`);
  }
  for (const category of catalog.payload.categories.flatMap(row => [row, ...(row.children || [])])) {
    if (!catalog.refs.category?.[category.id]) missing.add(`category:${category.id}`);
  }
  return missing;
}

async function queueCatalogBuild({ tenantId, storeId, wait = false }) {
  if (!configuredCatalogBuilder) throw catalogError('CATALOG_BUILDER_UNAVAILABLE');
  const targetRevision = await getCatalogSourceRevision(configuredDb, tenantId, storeId);
  const published = await readPublishedCatalog({ tenantId, storeId, required: false });
  let repairRoot = null;
  if (published && published.stateCheckpoint != null && published.source_revision === targetRevision) {
    if (!wait || !(await missingCatalogReferences(tenantId, storeId, published)).size) return published;
    repairRoot = published.id;
  }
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
  if (repairRoot) entry.repairRoot = repairRoot;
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

// Recover missed stock notifications once per store, including changes made while offline.
async function pendingStateChanges(tenantId, storeId, checkpoint, through, queued) {
  const ids = new Set(queued?.ids);
  if (checkpoint == null || queued?.all) return { full: true, ids };
  if (String(checkpoint) === String(through)) return { full: false, ids };
  if (String(checkpoint) !== '0') {
    const [anchor] = await configuredDb.query(
      'SELECT id FROM catalog_changes WHERE tenant_id=? AND store_id=? AND id=? LIMIT 1',
      [tenantId, storeId, checkpoint]);
    if (!anchor.length) return { full: true, ids };
  }
  const [changes] = await configuredDb.query(
    `SELECT DISTINCT entity_type,entity_id FROM catalog_changes
     WHERE tenant_id=? AND store_id=? AND id>? AND id<=?
       AND (operation='stock' OR entity_type IN ('inventory','promotion'))`,
    [tenantId, storeId, checkpoint, through]);
  for (const change of changes) {
    if (change.entity_type === 'promotion' || !Number(change.entity_id)) return { full: true, ids };
    ids.add(Number(change.entity_id));
  }
  return { full: false, ids };
}

async function processCatalogBuild([key, entry]) {
  const { tenantId, storeId } = entry;
  const lockName = `storefront-catalog:${Number(tenantId)}:${Number(storeId)}`;
  let jobId, token, buildRevision, lockConnection, ownsLock = false, deferred = false;
  let lockHeartbeat = null;
  try {
    // Session locks disappear when a process/connection exits. A durable
    // building flag alone cannot tell a live worker from an interrupted one.
    lockConnection = await configuredDb.getDedicatedConnection();
    // A half-open TCP connection must not retain the store lock for MySQL's default idle timeout.
    const lockQuery = (sql, values) => lockConnection.query({ sql, values, timeout: 10000 });
    await lockQuery('SET SESSION wait_timeout=90');
    const [locks] = await lockQuery('SELECT GET_LOCK(?,0) AS acquired', [lockName]);
    ownsLock = Number(locks[0]?.acquired) === 1;
    if (!ownsLock) {
      entry.retryAfter = Date.now() + 1000;
      deferred = true;
      return;
    }
    lockHeartbeat = setInterval(() => {
      lockQuery('SELECT 1').catch(error => {
        clearInterval(lockHeartbeat);
        console.error('Catalog lock connection lost:', tenantId, storeId, error);
        lockConnection.destroy();
      });
    }, 25000);
    lockHeartbeat.unref?.();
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
      const publishedRoot = await readPublishedCatalog({ tenantId, storeId, required: false });
      const previous = publishedRoot?.stateCheckpoint != null ? publishedRoot : null;
      if (previous?.source_revision === sourceRevision && previous.id !== entry.repairRoot) {
        // Another process may have completed the same revision before this worker acquired the lock.
        await configuredDb.query(`DELETE FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=?
          AND entity_type='catalog' AND record_slot=0 AND source_revision=?`, [tenantId, storeId, sourceRevision]);
        if (entry.previousPublished?.id !== previous.id) {
          const oldRefs = entry.previousPublished?.refs.product || {};
          const nextRefs = previous.refs.product || {};
          const productIds = [...new Set([...Object.keys(oldRefs), ...Object.keys(nextRefs)])]
            .filter(id => oldRefs[id] !== nextRefs[id]).map(Number);
          configuredCatalogPublished?.({ tenantId, storeId, catalogId: previous.id, revision: sourceRevision,
            productIds, categoryIds: Object.keys(previous.refs.category || {}).map(Number) });
        }
        // A save can advance this entry while the already published job is being removed.
        if (entry.targetRevision !== sourceRevision) {
          await configuredDb.query(`INSERT INTO storefront_catalog_snapshots
            (tenant_id,store_id,entity_type,entity_id,schema_version,source_revision,status)
            VALUES (?,?,'catalog',0,?,?,'dirty') ON DUPLICATE KEY UPDATE status=IF(status='superseded','dirty',status)`,
            [tenantId, storeId, CATALOG_SCHEMA_VERSION, entry.targetRevision]);
          continue;
        }
        entry.resolve(previous);
        return;
      }
      const [jobs] = await configuredDb.query(
        `SELECT id,status,build_started_at,last_error FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=?
         AND entity_type='catalog' AND entity_id=0 AND schema_version=? AND record_slot=0 LIMIT 1`,
        [tenantId, storeId, CATALOG_SCHEMA_VERSION]
      );
      jobId = jobs[0]?.id;
      if (!jobId) throw catalogError('CATALOG_PREPARATION_JOB_MISSING');
      token = crypto.randomUUID();
      const [claimed] = await configuredDb.query(
        `UPDATE storefront_catalog_snapshots SET status='building',source_revision=?,build_token=?,build_started_at=CURRENT_TIMESTAMP,last_error=NULL
         WHERE id=? AND status IN ('dirty','error','superseded','building')`, [sourceRevision, token, jobId]
      );
      if (!claimed.affectedRows) throw catalogError('CATALOG_PREPARATION_JOB_CHANGED', 409);
      // Check version keys only. A missing published row cannot be reused from memory.
      const missingProducts = new Set();
      const repairStructure = Boolean(previous && (previous.id === entry.repairRoot || entry.repairReferences
        || jobs[0].last_error?.startsWith('CATALOG_REFERENCES_INCOMPLETE')));
      let reusableRefs = previous?.refs;
      if (repairStructure) {
        entry.repairReferences = true;
        reusableRefs = {};
        const missing = await missingCatalogReferences(tenantId, storeId, previous);
        // A version key alone does not prove that the requested record was readable.
        for (const key of entry.unreadableEntities || []) missing.add(key);
        for (const key of missing) {
          if (key.startsWith('product:')) missingProducts.add(Number(key.slice(8)));
          console.warn('Catalog reference requires repair:', tenantId, storeId, key);
        }
        for (const [kind, group] of Object.entries(previous.refs)) {
          for (const [id, version] of Object.entries(group)) {
            if (kind !== 'product' && !missing.has(`${kind}:${id}`)) {
              (reusableRefs[kind] ||= {})[id] = version;
            }
          }
        }
      }
      const previousRecords = await readCatalogContents({ tenantId, storeId, skipProducts: true }, { refs: reusableRefs });
      const checkpointRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
      const prepared = await configuredCatalogBuilder(tenantId, storeId, { previous, previousRecords, missingProducts, repairStructure });
      const stored = prepareCatalogEntities({
        sourceRevision, entities: prepared.entities, previous: previousRecords });
      stored.refs.product ||= {};
      for (const id of prepared.manifest.product_ids) {
        if (!missingProducts.has(Number(id))) stored.refs.product[id] ||= previous?.refs.product?.[id];
        if (!stored.refs.product[id]) throw catalogError('CATALOG_PRODUCTS_INCOMPLETE');
      }
      for (const id of prepared.manifest.combo_ids) {
        const missingBlocks = prepared.manifest.combo_inputs[id]?.filter(block => !stored.refs.combo_block?.[block]);
        if (!stored.refs.combo?.[id] || !missingBlocks || missingBlocks.length) {
          throw Object.assign(catalogError('CATALOG_REFERENCES_INCOMPLETE'), {
            missingEntities: [`combo:${id}`, ...(missingBlocks || []).map(block => `combo_block:${block}`)],
          });
        }
      }
      const categoryVersions = {};
      const manifest = { ...prepared.manifest, category_versions: categoryVersions, checkpoint_revision: checkpointRevision };
      const current = { id: token, source_revision: sourceRevision, payload: manifest, refs: stored.refs };
      const stateRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
      const changedProductIds = Object.entries(stored.refs.product || {})
        .filter(([id, snapshot]) => previous?.refs.product?.[id] !== snapshot).map(([id]) => Number(id));
      const changedComboIds = Object.entries(stored.refs.combo || {})
        .filter(([id, snapshot]) => previous?.refs.combo?.[id] !== snapshot).map(([id]) => Number(id));
      const waitingState = pendingStateBuilds.get(key);
      const queuedGeneration = waitingState?.generation;
      const pendingStates = await pendingStateChanges(tenantId, storeId, previous?.stateCheckpoint, stateRevision, waitingState);
      current.stateCheckpoint = stateRevision;
      const stateEntities = await configuredStateBuilder(tenantId, storeId, { catalog: current,
        records: stored.records, productIds: [...new Set([...changedProductIds, ...pendingStates.ids])],
        affectedComboIds: changedComboIds, full: pendingStates.full, preparedBlocks: !previous || (!pendingStates.full && !pendingStates.ids.size) });
      const states = prepareCatalogEntities({
        sourceRevision: stateRevision, entities: stateEntities });
      const touchedProducts = new Set(Object.keys(states.refs.product_state || {}).map(Number));
      const touchedCombos = new Set(Object.keys(states.refs.combo_state || {}).map(Number));
      for (const [id, version] of Object.entries(stored.refs.category || {})) {
        const group = stored.records.get(version).payload;
        const changed = previous?.refs.category?.[id] !== version
          || group.product_ids.some(pid => touchedProducts.has(pid))
          || group.combo_ids.some(cid => touchedCombos.has(cid));
        categoryVersions[id] = changed ? token : previous.payload.category_versions[id];
      }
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
      const [ownership] = await lockQuery('SELECT IS_USED_LOCK(?)=CONNECTION_ID() AS owned', [lockName]);
      if (Number(ownership[0]?.owned) !== 1) throw catalogError('CATALOG_PUBLICATION_OWNERSHIP_LOST', 409);
      const conn = await configuredDb.getConnection();
      try {
        await conn.beginTransaction();
        const [roots] = await conn.query(`SELECT snapshot_version,state_checkpoint FROM storefront_catalog_snapshots
          WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0 AND published_slot=1 FOR UPDATE`,
          [tenantId, storeId]);
        if (roots[0]?.snapshot_version !== publishedRoot?.id || String(roots[0]?.state_checkpoint) !== String(publishedRoot?.stateCheckpoint)) {
          throw catalogError('CATALOG_CHANGED_DURING_PUBLICATION', 409);
        }
        if (await getCatalogSourceRevision(conn, tenantId, storeId) !== sourceRevision) throw catalogError('CATALOG_CHANGED_DURING_PUBLICATION', 409);
        const [pending] = await conn.query(
          `SELECT id FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='product'
           AND status='building' AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true LIMIT 1`, [tenantId, storeId]
        );
        if (pending.length) throw catalogError('CATALOG_SAVE_IN_PROGRESS', 409);
        const [claimedJob] = await conn.query(
          "DELETE FROM storefront_catalog_snapshots WHERE id=? AND record_slot=0 AND build_token=? AND status='building'",
          [jobId, token]);
        if (!claimedJob.affectedRows) throw catalogError('CATALOG_PUBLICATION_OWNERSHIP_LOST', 409);
        if (!previous) {
          // First publication after migration: retire old versions only inside the successful transaction.
          await conn.query('DELETE FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND record_slot IS NULL',
            [tenantId, storeId]);
        } else {
          for (const [kind, group] of Object.entries(previous.refs)) {
            const removed = Object.keys(group).filter(id => !stored.refs[kind]?.[id]);
            const types = ['product','combo'].includes(kind) ? [kind, kind + '_state'] : [kind];
            if (removed.length) await conn.query(`DELETE FROM storefront_catalog_snapshots
              WHERE tenant_id=? AND store_id=? AND record_slot=1 AND entity_type IN (?) AND entity_id IN (?)`,
              [tenantId, storeId, types, removed]);
          }
        }
        await persistCatalogEntities(conn, tenantId, storeId, stored);
        await persistCatalogEntities(conn, tenantId, storeId, states, true);
        const payload = JSON.stringify(manifest), refs = JSON.stringify(stored.refs);
        const hash = crypto.createHash('sha256').update(payload).update(refs).digest('hex');
        await conn.query(
          `INSERT INTO storefront_catalog_snapshots
            (tenant_id,store_id,entity_type,entity_id,schema_version,record_slot,snapshot_version,source_revision,
             state_checkpoint,status,payload_json,dependency_refs_json,content_hash,generated_at,published_at,published_slot)
           VALUES (?,?,'catalog',0,?,1,?,?,?,'ready',?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)
           ON DUPLICATE KEY UPDATE snapshot_version=VALUES(snapshot_version),source_revision=VALUES(source_revision),
             schema_version=VALUES(schema_version),state_checkpoint=VALUES(state_checkpoint),payload_json=VALUES(payload_json),
             dependency_refs_json=VALUES(dependency_refs_json),content_hash=VALUES(content_hash),
             generated_at=CURRENT_TIMESTAMP,published_at=CURRENT_TIMESTAMP`,
          [tenantId, storeId, CATALOG_SCHEMA_VERSION, token, sourceRevision, stateRevision, payload, refs, hash]);
        await conn.commit();
      } catch (error) { await conn.rollback(); throw error; }
      finally { conn.release(); }
      if (waitingState && pendingStateBuilds.get(key) === waitingState && waitingState.generation === queuedGeneration) {
        pendingStateBuilds.delete(key);
      }
      const changedProducts = changedProductIds;
      const removedProducts = Object.keys(previous?.refs.product || {}).filter(id => !stored.refs.product?.[id]).map(Number);
      configuredCatalogPublished?.({ tenantId, storeId, catalogId: current.id, revision: sourceRevision,
        productIds: [...changedProducts, ...removedProducts], categoryIds: Object.keys(categoryVersions)
          .filter(id => previous?.payload.category_versions?.[id] !== categoryVersions[id]).map(Number),
        readyRevisions: Object.fromEntries(changedProducts.map(id => [id, stored.records.get(String(stored.refs.product[id])).payload.storefront_revision])) });
      entry.previousPublished = current;
      const inventoryRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
      if (BigInt(inventoryRevision) > BigInt(stateRevision)) {
        const missed = await pendingStateChanges(tenantId, storeId, stateRevision, inventoryRevision);
        if (missed.full || missed.ids.size) queueStateBuild({ tenantId, storeId, productIds: missed.full ? [] : [...missed.ids] });
      }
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
    // Structural rows are read first, product rows later during state preparation.
    // Allow one further repair only if that second read exposed different missing versions.
    const newEntities = error.missingEntities?.filter(id => !entry.unreadableEntities?.has(id)) || [];
    const repairReferences = error.code === 'CATALOG_REFERENCES_INCOMPLETE' && jobId && token &&
      (!entry.repairReferences || (newEntities.length && !entry.repairedStateReferences));
    if (repairReferences) {
      if (entry.repairReferences) entry.repairedStateReferences = true;
      entry.unreadableEntities = new Set([...(entry.unreadableEntities || []), ...newEntities]);
      entry.repairReferences = true;
      console.warn('Catalog references incomplete, checking stored versions:', tenantId, storeId, error);
    }
    if (repairReferences || error.code === 'CATALOG_SAVE_IN_PROGRESS' || error.code === 'CATALOG_CHANGED_DURING_PUBLICATION') {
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
        : error.missingEntities?.length ? `${error.message}:${error.missingEntities.join(',')}` : error.message;
      if (jobId && token) await configuredDb.query(
        "UPDATE storefront_catalog_snapshots SET status='error',last_error=? WHERE id=? AND build_token=? AND status='building'",
        [String(message).slice(0, 1000), jobId, token]
      );
    } catch (recordError) { console.error('Catalog preparation error recording failed:', recordError); }
    entry.reject(error);
    console.error('Storefront catalog preparation failed:', tenantId, storeId, error);
  } finally {
    clearInterval(lockHeartbeat);
    // The connection belongs exclusively to this build. Closing it releases GET_LOCK.
    if (lockConnection) lockConnection.destroy();
    if (!deferred && pendingCatalogBuilds.get(key) === entry) pendingCatalogBuilds.delete(key);
  }
}

function queueStateBuild({ tenantId, storeId, productIds = [] }) {
  const key = buildGroupKey(tenantId, storeId);
  let entry = pendingStateBuilds.get(key);
  if (!entry) { entry = { tenantId, storeId, ids: new Set(), all: false }; pendingStateBuilds.set(key, entry); }
  entry.generation = (entry.generation || 0) + 1;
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
    if (catalog.stateCheckpoint == null || await getCatalogSourceRevision(configuredDb, tenantId, storeId) !== catalog.source_revision) {
      if (!pendingCatalogBuilds.has(key)) await queueCatalogBuild({ tenantId, storeId });
      queueStateBuild({ tenantId, storeId, productIds: entry.all ? [] : [...entry.ids] });
      return;
    }
    const records = new Map();
    const sourceRevision = await catalogSync.getManifest({ db: configuredDb, tenantId, storeId });
    const changes = await pendingStateChanges(tenantId, storeId, catalog.stateCheckpoint, sourceRevision, entry);
    const entities = await configuredStateBuilder(tenantId, storeId, {
      catalog, records, productIds: [...changes.ids], full: changes.full });
    const stillPublished = await readPublishedCatalog({ tenantId, storeId });
    if (stillPublished.id !== catalog.id || await getCatalogSourceRevision(configuredDb, tenantId, storeId) !== catalog.source_revision) {
      if (!pendingCatalogBuilds.has(key)) await queueCatalogBuild({ tenantId, storeId });
      queueStateBuild({ tenantId, storeId, productIds: entry.all ? [] : [...entry.ids] });
      return;
    }
    const stored = prepareCatalogEntities({ sourceRevision, entities });
    let written;
    const conn = await configuredDb.getConnection();
    try {
      await conn.beginTransaction();
      const [published] = await conn.query(
        "SELECT snapshot_version AS id,state_checkpoint FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0 AND published_slot=1 FOR UPDATE", [tenantId, storeId]
      );
      if (published[0]?.id !== catalog.id || String(published[0].state_checkpoint) !== catalog.stateCheckpoint) {
        await conn.rollback();
        queueStateBuild({ tenantId, storeId, productIds: changes.full ? [] : [...changes.ids] });
        return;
      }
      written = await persistCatalogEntities(conn, tenantId, storeId, stored, true);
      await conn.query(`UPDATE storefront_catalog_snapshots SET state_checkpoint=?
        WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND published_slot=1`,
        [sourceRevision, tenantId, storeId]);
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
    schedulePreparedStateBoundary();
    if (written) configuredCatalogPublished?.({ tenantId, storeId, catalogId: catalog.id, revision: sourceRevision,
      productIds: entities.filter(row => row.type === 'product_state').map(row => row.id), stateOnly: true });
  } catch (error) {
    console.error('Prepared storefront state update failed:', tenantId, storeId, error);
    const retry = setTimeout(() => queueStateBuild({ tenantId, storeId, productIds: entry.all ? [] : [...entry.ids] }), 30000);
    retry.unref?.();
  }
}

async function readPreparedStates({ db = configuredDb, tenantId, storeId, catalog, productIds = [], comboIds = [], preparing = false }) {
  // One consistent read for both sides of a combo. Only the publisher can read
  // inputs for a root that has not been committed yet.
  const keys = [...positiveIds(productIds).map(id => ['product_state', id]),
    ...positiveIds(comboIds).map(id => ['combo_state', id])];
  const result = { product_state: {}, combo_state: {} };
  if (!keys.length) return result;
  const [rows] = await db.query(
    `SELECT entity_type,entity_id,payload_json,dependency_refs_json,source_revision FROM storefront_catalog_snapshots
     WHERE tenant_id=? AND store_id=? AND schema_version=? AND published_slot=1
       AND (entity_type,entity_id) IN (?)
       ${preparing ? '' : "AND EXISTS (SELECT 1 FROM storefront_catalog_snapshots root WHERE root.snapshot_version=? AND root.published_slot=1 AND root.entity_type='catalog')"}`,
    [tenantId, storeId, CATALOG_SCHEMA_VERSION, keys, ...(preparing ? [] : [catalog.id])]
  );
  for (const row of rows) {
    const input = row.entity_type === 'product_state' ? catalog.refs.product : catalog.refs.combo;
    const dependencies = parseSnapshot(row.dependency_refs_json);
    if (!input?.[row.entity_id] || String(dependencies?.snapshot_id) !== String(input[row.entity_id])) {
      throw catalogError('CATALOG_STATE_NOT_PREPARED');
    }
    result[row.entity_type][row.entity_id] = { ...parseSnapshot(row.payload_json), prepared_state_revision: String(row.source_revision) };
  }
  if (rows.length !== keys.length) {
    if (!preparing) await readPublishedCatalog({ db, tenantId, storeId, catalogId: catalog.id });
    throw catalogError('CATALOG_STATE_NOT_PREPARED');
  }
  return result;
}

async function recoverCatalogPreparation() {
  if (!configuredCatalogBuilder) return;
  const [stores] = await configuredDb.query(`SELECT s.tenant_id,s.id,s.is_active FROM ten_stores s
    WHERE s.is_active=1 OR EXISTS (
      SELECT 1 FROM storefront_catalog_snapshots legacy
      WHERE legacy.tenant_id=s.tenant_id AND legacy.store_id=s.id AND legacy.record_slot IS NULL
    ) ORDER BY s.is_active DESC`);
  for (const store of stores) {
    if (!Number(store.is_active)) {
      // Migrate old snapshots once, without subscribing disabled stores to live changes.
      if (!pendingCatalogBuilds.has(buildGroupKey(store.tenant_id, store.id))) {
        await queueCatalogBuild({ tenantId: store.tenant_id, storeId: store.id });
      }
      continue;
    }
    const key = buildGroupKey(store.tenant_id, store.id);
    if (!catalogSubscriptions.has(key)) catalogSubscriptions.set(key, catalogSync.subscribe(store.tenant_id, store.id, change => {
      if (change.entity_type === 'checkout_settings') return;
      if (change.operation === 'stock' || change.entity_type === 'inventory' || change.entity_type === 'promotion') {
        queueStateBuild({ tenantId: store.tenant_id, storeId: store.id, productIds: change.entity_type === 'promotion' ? [] : change.entity_ids || [change.entity_id] });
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
    const [[root]] = await configuredDb.query(`SELECT state_checkpoint FROM storefront_catalog_snapshots
      WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND published_slot=1`, [store.tenant_id, store.id]);
    if (root?.state_checkpoint != null && !pendingCatalogBuilds.has(key)) {
      const through = await catalogSync.getManifest({ db: configuredDb, tenantId: store.tenant_id, storeId: store.id });
      const missed = await pendingStateChanges(store.tenant_id, store.id, root.state_checkpoint, through);
      if (missed.full || missed.ids.size) queueStateBuild({ tenantId: store.tenant_id, storeId: store.id,
        productIds: missed.full ? [] : [...missed.ids] });
    }
  }
  schedulePreparedStateBoundary();
}

let preparedStateBoundaryTimer = null;
let preparedStateBoundaryGeneration = 0;
async function schedulePreparedStateBoundary() {
  const generation = ++preparedStateBoundaryGeneration;
  if (preparedStateBoundaryTimer) clearTimeout(preparedStateBoundaryTimer);
  try {
    const activeStates = `FROM storefront_catalog_snapshots p JOIN ten_stores s
      ON s.tenant_id=p.tenant_id AND s.id=p.store_id AND s.is_active=1
      WHERE p.record_slot=1 AND p.published_slot=1 AND p.entity_type IN ('product_state','combo_state')`;
    const [rows] = await configuredDb.query(`SELECT MIN(p.valid_until) AS boundary ${activeStates}`);
    if (generation !== preparedStateBoundaryGeneration || !rows[0]?.boundary) return;
    preparedStateBoundaryTimer = setTimeout(async () => {
      try {
        const [scopes] = await configuredDb.query(`SELECT DISTINCT p.tenant_id,p.store_id ${activeStates} AND p.valid_until<=CURRENT_TIMESTAMP`);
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

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('node:util');
const fs = require('fs');
const multer = require('multer');
const productPassportSnapshots = require('../../services/product-passport-snapshots');
const catalogSync = require('../../services/catalog-sync');
const { normalizeProductConfiguration } = require('../helpers/orderOnlinePricing');
const { isUserSessionActive } = require('../middleware/auth');

module.exports = function makeAdminProductsRouter({ db, helpers, ordersEvents, buildAdminFullProductPassports, loadAutoAdd }) {
  const router = express.Router();

  async function publishStockChanged(tenantId, storeId, payload = {}) {
    const changedIds = Array.isArray(payload.product_ids) ? payload.product_ids : [];
    const preparedAffectedIds = Array.isArray(payload.affected_product_ids)
      ? payload.affected_product_ids
      : null;
    const affectedIds = preparedAffectedIds || await productPassportSnapshots.markRelatedProductsDirty({
      db, tenantId, storeId, productIds: changedIds, catalogChangeScope: 'store', operation: 'stock',
    });
    ordersEvents?.publish?.(tenantId, storeId, 'stock.changed', {
      tenant_id: Number(tenantId), store_id: Number(storeId), ...payload,
      changed_product_ids: changedIds,
      affected_product_ids: affectedIds || changedIds,
    });
  }

  async function applyInlineStockAdjustment(req, { tenantId, storeId, productId, stockQty, connection = null }) {
    let conn = connection;
    let transactionStarted = false;
    try {
      for (let attempt = 0; !connection && attempt < 2; attempt += 1) {
        const candidate = await db.getConnection();
        try {
          await candidate.ping();
          conn = candidate;
          break;
        } catch (error) {
          try { candidate.destroy(); } catch (_) {
            try { candidate.release(); } catch (_) {}
          }
          if (attempt > 0) throw error;
        }
      }
      if (!conn) throw new Error('DB_CONNECTION_UNAVAILABLE');
      if (!connection) {
        await conn.beginTransaction();
        transactionStarted = true;
      }

      const [rows] = await conn.query(
        `SELECT p.id, p.unit_id, p.base_unit_id, p.cost_price, p.price, s.qty AS stock_qty
         FROM prod_products p
         LEFT JOIN prod_product_stocks s
           ON s.tenant_id=p.tenant_id AND s.store_id=? AND s.product_id=p.id
         WHERE p.tenant_id=? AND p.id=?
         LIMIT 1
         FOR UPDATE`,
        [storeId, tenantId, productId]
      );
      if (!rows.length) {
        if (!connection) await conn.rollback();
        transactionStarted = false;
        return { notFound: true };
      }

      const product = rows[0];
      const previousQty = product.stock_qty == null ? null : Number(product.stock_qty);
      const nextQty = stockQty == null ? null : Number(stockQty);
      if (previousQty !== nextQty && Object.hasOwn(req.body, 'expected_stock')
          && previousQty !== helpers.numOrNull(req.body.expected_stock)) {
        throw Object.assign(new Error('STOCK_CHANGED_DURING_EDIT'), { status: 409 });
      }
      if (previousQty === nextQty) {
        if (!connection) await conn.commit();
        transactionStarted = false;
        return { changed: false, previousQty, stockQty: nextQty };
      }

      const type = previousQty == null
        ? 'out'
        : (nextQty == null || nextQty > previousQty ? 'in' : 'out');
      const difference = previousQty == null || nextQty == null
        ? 0
        : Math.abs(nextQty - previousQty);
      const displayQty = (value) => value == null ? '∞' : String(value);
      const direction = type === 'in' ? 'приход' : 'списание';
      const comment = `Корректировка остатка товара: было ${displayQty(previousQty)}, установлено ${displayQty(nextQty)}; ${direction}.`;

      const [documentResult] = await conn.query(
        `INSERT INTO prod_stock_documents
           (tenant_id, store_id, type, status, number, comment, posted_at, created_by)
         VALUES (?, ?, ?, 'posted', NULL, ?, NOW(), ?)`,
        [tenantId, storeId, type, comment, req.user?.userId || null]
      );
      const unitId = Number(product.base_unit_id || product.unit_id) || null;
      await conn.query(
        `INSERT INTO prod_stock_document_items
           (tenant_id, document_id, product_id, qty, unit_id, cost_price, price)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [tenantId, documentResult.insertId, productId, difference, unitId,
          helpers.numOrNull(product.cost_price), helpers.numOrNull(product.price)]
      );
      await conn.query(
        `INSERT INTO prod_product_stocks (tenant_id, store_id, product_id, qty)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE qty=VALUES(qty)`,
        [tenantId, storeId, productId, nextQty]
      );

      const pendingCatalogChanges = [];
      const affectedProductIds = await productPassportSnapshots.prepareRelatedProductsDirty({
        pendingCatalogChanges,
        db: conn,
        tenantId,
        storeId,
        productIds: [productId],
        catalogChangeScope: 'store',
        operation: 'stock',
      });
      await catalogSync.recordScopeChanges({
        db: conn,
        tenantId,
        storeId,
        entityType: 'inventory',
        operation: 'stock',
        deferEmit: true,
        pendingChanges: pendingCatalogChanges,
      }, affectedProductIds);

      if (!connection) await conn.commit();
      transactionStarted = false;
      if (!connection) {
        catalogSync.publishCommittedChanges(pendingCatalogChanges);
        productPassportSnapshots.activatePreparedProductsDirty({
          tenantId,
          storeId,
          productIds: affectedProductIds,
        });
      }
      return {
        changed: true,
        documentId: Number(documentResult.insertId),
        previousQty,
        stockQty: nextQty,
        affectedProductIds,
        pendingCatalogChanges,
      };
    } catch (error) {
      if (transactionStarted && conn) {
        try { await conn.rollback(); } catch (rollbackError) {
          console.error('inline stock adjustment rollback failed:', rollbackError);
        }
      }
      throw error;
    } finally {
      if (conn && !connection) {
        try { conn.release(); } catch (_) {}
      }
    }
  }

  async function hasCatalogStoreScope(tenantId, storeId) {
    const [rows] = await db.query(
      'SELECT id FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1',
      [tenantId, storeId]
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  function getRequestedCatalogStoreId(req) {
    const requested = Number(req.headers['x-store-id'] || req.query?.store_id || 0);
    return Number.isFinite(requested) && requested > 0 ? requested : helpers.getStoreId(req);
  }

  async function readPublishedProductRevisions(tenantId, storeId, ids) {
    // A concurrent publication replaces both the root and the product rows in place.
    const conn = await db.getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.beginTransaction();
      const catalog = await productPassportSnapshots.readPublishedCatalog({ db: conn, tenantId, storeId, required: false });
      const snapshotIds = ids.map(id => catalog?.refs.product?.[id]).filter(Boolean);
      const [records] = snapshotIds.length ? await conn.query(`SELECT entity_id,snapshot_version,
        JSON_UNQUOTE(JSON_EXTRACT(payload_json,'$.storefront_revision')) AS storefront_revision
        FROM storefront_catalog_snapshots WHERE tenant_id=? AND store_id=? AND entity_type='product' AND status='ready' AND snapshot_version IN (?)`,
        [tenantId, storeId, snapshotIds]) : [[]];
      const byId = new Map(records.map(row => [Number(row.entity_id), row]));
      const readyRevisions = {}, errors = {};
      for (const id of ids) {
        const version = catalog?.refs.product?.[id];
        if (!version) continue;
        const row = byId.get(id);
        if (row?.snapshot_version !== version) errors[id] = 'CATALOG_REFERENCES_INCOMPLETE';
        else if (!row.storefront_revision) errors[id] = 'PRODUCT_PASSPORT_REVISION_MISSING';
        else readyRevisions[id] = row.storefront_revision;
      }
      await conn.commit();
      return { catalog, readyRevisions, errors };
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }
  }

  function catalogSaveKey(req) {
    const owner = req.user?.userId ?? req.headers.authorization;
    if (!owner) throw new Error('CATALOG_SAVE_OWNER_MISSING');
    return crypto.createHash('sha256').update(JSON.stringify([owner, req.headers['x-product-save-id'] || ''])).digest('hex');
  }

  async function prepareStorefrontProductPassports(tenantId, storeId, productIds, { buildMissing = true, waitForCatalog = true, saveKey = null } = {}) {
    const ids = [...new Set(productIds.map(Number).filter(id => id > 0))];
    const [products] = ids.length ? await db.query(
      'SELECT id FROM prod_products WHERE tenant_id=? AND id IN (?) AND is_active=1 AND site_visibility=1',
      [tenantId, ids]
    ) : [[]];
    const selectedIds = products.map(product => Number(product.id));
    let publicationRevision = null;
    if (buildMissing) {
      if (waitForCatalog) {
        const current = await prepareStorefrontProductPassports(tenantId, storeId, selectedIds, { buildMissing: false });
        const unconfirmedIds = selectedIds.filter(id => !current.ready_ids.includes(id));
        // A ready catalog root can still reference an older/inconsistent full
        // passport. Give only these repairs a new publication generation.
        if (unconfirmedIds.length) await productPassportSnapshots.markProductsDirty({
          db, tenantId, storeId, productIds: unconfirmedIds, catalogChangeScope: 'store', queueBuild: false,
        });
      }
      const [stores] = await db.query('SELECT id FROM ten_stores WHERE tenant_id=?', [tenantId]);
      for (const store of stores) await productPassportSnapshots.releaseCatalogSave({ tenantId, storeId: store.id, productIds: ids, saveKey });
      const catalogPreparation = productPassportSnapshots.queueCatalogBuild({ tenantId, storeId, wait: waitForCatalog });
      // Queue every affected store before waiting for the current publication.
      // Attach rejection immediately while the other stores are being queued.
      catalogPreparation.catch(() => {});
      for (const store of stores) if (Number(store.id) !== Number(storeId)) await productPassportSnapshots.queueCatalogBuild({ tenantId, storeId: store.id });
      publicationRevision = (await catalogPreparation).source_revision;
    }
    // Confirm against the source passports left by the completed build, not a
    // generation captured before that build refreshed its dependencies.
    const passports = await productPassportSnapshots.readPassports({
      db, tenantId, storeId, productIds: selectedIds,
      buildMissing: buildMissing && waitForCatalog, includeRevision: true,
    });
    const { catalog, readyRevisions, errors } = await readPublishedProductRevisions(tenantId, storeId, selectedIds);
    if (buildMissing && !waitForCatalog && catalog?.source_revision === publicationRevision) {
      const missing = selectedIds.filter(id => !readyRevisions[id]);
      if (missing.length) {
        await productPassportSnapshots.markProductsDirty({ db, tenantId, storeId, productIds: missing,
          catalogChangeScope: 'store', queueBuild: false });
        publicationRevision = (await productPassportSnapshots.queueCatalogBuild({ tenantId, storeId })).source_revision;
      }
    }
    const confirmed = Object.fromEntries(selectedIds.filter(id => passports[id]
      && passports[id].storefront_revision === readyRevisions[id]).map(id => [id, passports[id]]));
    return { schema_version: productPassportSnapshots.schemaVersion, tenant_id: tenantId, store_id: storeId,
      product_ids: selectedIds, affected_product_ids: ids, ready_ids: Object.keys(confirmed).map(Number), errors,
      ...(buildMissing && !waitForCatalog ? { publication_queued: true } : {}),
      ...(publicationRevision != null ? { publication_revision: String(publicationRevision) } : {}),
      ready_revisions: Object.fromEntries(Object.entries(confirmed).map(([id, passport]) => [id, passport.storefront_revision])) };
  }

  function queueRelatedProductPassports(tenantId, storeId, productIds) {
    void productPassportSnapshots.resolveRelatedProductIds({ db, tenantId, productIds })
      .then(related => productPassportSnapshots.activatePreparedProductsDirty({ tenantId, storeId, productIds: related }))
      .catch(error => console.error('Related product passport scheduling failed:', error));
  }

  async function buildEditorProductPassports(tenantId, storeId, ids, confirmation, requireMatchingRevision = false) {
    if (typeof buildAdminFullProductPassports !== 'function') throw new Error('PASSPORT_BUILDER_UNAVAILABLE');
    const payload = await buildAdminFullProductPassports({ tenantId, storeId, productIds: ids });
    for (const passport of Object.values(payload.data || {})) {
      const optionDetails = {};
      const assignments = (passport.optionAssignments || []).filter(row => Number(row.is_active) === 1);
      for (const assignment of assignments) {
        optionDetails[Number(assignment.group_id)] = await getAdminOptionGroupDetails(tenantId,
          Number(assignment.group_id), Number(passport.product.id));
      }
      passport.editor.option_details = optionDetails;
      passport.editor.catalog_details_version = 3;
    }
    const verified = await prepareStorefrontProductPassports(tenantId, storeId, ids, { buildMissing: false });
    const matchingIds = [];
    for (const id of ids) {
      const expected = confirmation.ready_revisions[id];
      const passport = payload.data?.[id];
      const matches = typeof expected === 'string' && expected === verified.ready_revisions[id];
      if (requireMatchingRevision && confirmation.product_ids.includes(id) && (!passport || !matches)) {
        throw new Error(`PRODUCT_PASSPORT_CHANGED_DURING_PREPARATION:${id}`);
      }
      if (passport && matches) {
        passport.revision = { ...passport.revision, storefront_revision: expected };
        matchingIds.push(Number(id));
      }
    }
    payload.storefront_passports = confirmation.publication_queued ? {
      ...verified,
      publication_queued: true,
      publication_revision: confirmation.publication_revision,
      ready_ids: matchingIds,
      ready_revisions: Object.fromEntries(matchingIds.map(id => [id, verified.ready_revisions[id]])),
      pending_ids: verified.product_ids.filter(id => !matchingIds.includes(Number(id))),
    } : verified;
    return payload;
  }

  async function prepareBulkProductChanges(writeDb, tenantId, storeId, changes, pendingChanges) {
    const { structuralIds, metadataIds, stockIds } = changes;
    const related = await productPassportSnapshots.markRelatedProductsDirty({ db: writeDb, tenantId, storeId, productIds: structuralIds, queueBuild: false }) || [];
    const metadata = metadataIds.filter(id => !related.includes(id));
    await productPassportSnapshots.markProductsDirty({ db: writeDb, tenantId, storeId, productIds: metadata, queueBuild: false });
    const deferred = { db: writeDb, deferEmit: true, pendingChanges, tenantId, entityType: 'product' };
    await catalogSync.recordTenantChanges({ ...deferred, operation: 'upsert' }, related);
    await catalogSync.recordTenantChanges({ ...deferred, operation: 'metadata' }, metadata);
    return [...new Set([...related, ...metadata, ...stockIds])];
  }

  async function commitProductEditor(req, conn, tenantId, productId) {
    const [[saved]] = await conn.query('SELECT updated_at FROM prod_products WHERE tenant_id=? AND id=?', [tenantId, productId]);
    if (!saved) throw Object.assign(new Error('PRODUCT_CHANGED_DURING_EDIT'), { status: 409 });
    if (req.body.editor_configuration && Array.isArray(req.body.ingredients) && req.body.defer_passport_preparation === false
        && !req.headers['x-product-passport-save']) {
      await productPassportSnapshots.releaseCatalogSave({ tenantId, productIds: [productId], completedEditor: conn });
    }
    await conn.commit();
    req.__committedProductId = productId;
    req.__committedUpdatedAt = saved.updated_at;
  }

  async function registerProductChanges(req, conn, tenantId, storeId, structuralIds) {
    const pending = [];
    req.__catalogPreparedAffectedIds = await prepareBulkProductChanges(conn, tenantId, storeId,
      { structuralIds, metadataIds: [], stockIds: [] }, pending);
    req.__catalogPendingChanges = pending;
    req.__catalogMutationHandled = true;
  }

  async function invalidateProductPassportsForMutation(req) {
    if (req.__catalogMutationHandled === true) return req.__catalogPreparedAffectedIds || [];
    const method = String(req.method || '').toUpperCase();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;
    const requestPath = String(req.path || req.originalUrl || '');
    if (!/(prod_products|prod_categories|admin\/products|admin\/options|admin\/variants|admin\/units|admin\/combos|admin\/combo-blocks|unit-conversions|unit-links|ingredients|sort\/prod_)/.test(requestPath)) return;
    req.__catalogPendingChanges = [];
    const deferred = { deferEmit: true, pendingChanges: req.__catalogPendingChanges };
    const tenantId = helpers.getTenantId(req);
    const storeId = helpers.getStoreId(req);
    const directMatch = requestPath.match(/(?:prod_products|admin\/products)\/(\d+)/);
    if (req.__catalogBulkChanges) {
      return prepareBulkProductChanges(db, tenantId, storeId, req.__catalogBulkChanges, req.__catalogPendingChanges);
    }
    // Product mutations publish affected product IDs below. Only changes to an
    // option group itself should publish an option-group structural event.
    if (/^\/admin\/options\//.test(requestPath)) {
      let groupId = Number(requestPath.match(/^\/admin\/options\/groups\/(\d+)/)?.[1] || 0);
      if (!groupId && requestPath === '/admin/options/groups') groupId = Number(req.__catalogResponseId || 0);
      await catalogSync.recordTenantChange({
        db, ...deferred, tenantId, entityType: 'option-group', entityId: groupId || null,
        operation: method === 'DELETE' && /^\/admin\/options\/groups\/\d+$/.test(requestPath) ? 'delete' : 'upsert',
      });
    }
    let productIds = directMatch ? [Number(directMatch[1])] : [];
    const bodyIds = [
      ...(Array.isArray(req.body?.product_ids) ? req.body.product_ids : []),
      ...(requestPath === '/sort/prod_products' && Array.isArray(req.body?.orderedProductIds) ? req.body.orderedProductIds : []),
      ...(Array.isArray(req.body?.ids) ? req.body.ids : []),
      ...(Array.isArray(req.body?.items) ? req.body.items.map((item) => item?.product_id || item?.id) : []),
      ...(Array.isArray(req.__catalogAffectedProductIds) ? req.__catalogAffectedProductIds : []),
      req.body?.product_id,
      req.body?.assign_type === 'product' ? req.body?.assign_id : null,
    ];
    productIds.push(...bodyIds);
    const restrictedCategory = requestPath.match(/^\/prod_categories\/(\d+)/);
    if (restrictedCategory && method === 'PUT'
      && (req.body?.favorites_disabled != null || req.body?.standalone_purchase_disabled != null)) {
      const [rows] = await db.query(
        `SELECT DISTINCT pc.product_id FROM prod_product_categories pc
         JOIN prod_categories c ON c.tenant_id=pc.tenant_id AND c.id=pc.category_id
         WHERE pc.tenant_id=? AND (c.id=? OR c.parent_id=?)`,
        [tenantId, Number(restrictedCategory[1]), Number(restrictedCategory[1])]
      );
      productIds.push(...rows.map(row => Number(row.product_id)));
    }
    if (Number(resolvedCreatedProductId(req)) > 0) productIds.push(Number(resolvedCreatedProductId(req)));

    if (/admin\/(?:combos|combo-blocks)/.test(requestPath)) {
      const comboMatch = requestPath.match(/admin\/combos\/(\d+)/);
      const blockMatch = requestPath.match(/admin\/combo-blocks\/(\d+)/);
      const entityId = Number(blockMatch?.[1] || comboMatch?.[1] || req.__catalogResponseId || 0) || null;
      await catalogSync.recordTenantChange({
        db, ...deferred,
        tenantId,
        entityType: /admin\/combo-blocks(?:\/|$)/.test(requestPath) ? 'combo-block' : 'combo',
        entityId,
        operation: method === 'DELETE' ? 'delete' : 'upsert',
      });
      if (Array.isArray(req.__catalogAffectedComboIds) && req.__catalogAffectedComboIds.length) {
        await catalogSync.recordTenantChanges(
          { db, ...deferred, tenantId, entityType: 'combo', operation: 'upsert' },
          req.__catalogAffectedComboIds
        );
      }
    }
    const related = await productPassportSnapshots.markRelatedProductsDirty({ db, tenantId, storeId, productIds, queueBuild: false }) || [];
    const deletedProductId = method === 'DELETE' ? Number(directMatch?.[1] || 0) : 0;
    if (deletedProductId > 0 && /prod_products/.test(requestPath)) {
      await catalogSync.recordTenantChanges({ db, ...deferred, tenantId, entityType: 'product', operation: 'delete' }, [deletedProductId]);
      await catalogSync.recordTenantChanges(
        { db, ...deferred, tenantId, entityType: 'product', operation: 'upsert' },
        related.filter((id) => Number(id) !== deletedProductId)
      );
    } else {
      await catalogSync.recordTenantChanges({ db, ...deferred, tenantId, entityType: 'product', operation: 'upsert' }, related);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'stock')) {
      await catalogSync.recordScopeChanges({
        db, ...deferred,
        tenantId,
        storeId,
        entityType: 'inventory',
        operation: 'stock',
      }, related);
    }
    if (/prod_categories|sort\/prod_categories/.test(requestPath)) {
      const categoryId = Number(requestPath.match(/prod_categories\/(\d+)/)?.[1] || req.body?.id || 0) || null;
      await catalogSync.recordTenantChange({
        db, ...deferred, tenantId, entityType: 'category',
        entityId: categoryId,
        operation: method === 'DELETE' ? 'delete' : 'upsert',
      });
    }
    if (req.__catalogReferenceChanged === true) {
      await catalogSync.recordTenantChange({ db, ...deferred, tenantId, entityType: 'reference', entityId: null, operation: 'upsert' });
    }
    return related;
  }

  router.use(async (req, res, next) => {
    const method = String(req.method || '').toUpperCase();
    const requestPath = String(req.path || '');
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return next();
    if (requestPath.startsWith('/admin/auto-add/')) req.__catalogReferenceChanged = true;
    const tenantId = helpers.getTenantId(req);
    try {
      let rows = [];
      let comboRows = [];
      let match = requestPath.match(/^\/admin\/combo-blocks\/(\d+)/);
      if (match) {
        [comboRows] = await db.query(
          'SELECT DISTINCT combo_id FROM prod_combo_set_blocks WHERE tenant_id=? AND block_id=?',
          [tenantId, Number(match[1])]
        );
      }
      match = requestPath.match(/^\/admin\/combos\/(\d+)/);
      if (match) {
        comboRows.push({ combo_id: Number(match[1]) });
      }
      match = requestPath.match(/^\/prod_products\/(\d+)/);
      if (match && method === 'DELETE') {
        const [dependentRows] = await db.query(
          `SELECT product_id FROM prod_product_ingredients WHERE tenant_id=? AND ingredient_id=?
           UNION
           SELECT oa.assign_id AS product_id
             FROM prod_option_items oi
             JOIN prod_option_assignments oa ON oa.tenant_id=oi.tenant_id AND oa.group_id=oi.group_id
            WHERE oi.tenant_id=? AND oi.target_type='product' AND oi.target_product_id=? AND oa.assign_type='product'`,
          [tenantId, Number(match[1]), tenantId, Number(match[1])]
        );
        rows.push(...dependentRows);
      }
      match = requestPath.match(/^\/prod_categories\/(\d+)/);
      if (match && method === 'DELETE') {
        const [categoryProductRows] = await db.query(
          'SELECT product_id FROM prod_product_categories WHERE tenant_id=? AND category_id=?',
          [tenantId, Number(match[1])]
        );
        rows.push(...categoryProductRows);
      }
      match = requestPath.match(/^\/admin\/options\/(?:groups|items)\/(\d+)/);
      if (match) {
        const table = requestPath.includes('/items/') ? 'prod_option_items' : 'prod_option_groups';
        [rows] = await db.query(
          `SELECT DISTINCT oa.assign_id AS product_id FROM ${table} source
           JOIN prod_option_assignments oa ON oa.tenant_id=source.tenant_id AND oa.group_id=${table === 'prod_option_items' ? 'source.group_id' : 'source.id'}
           WHERE source.tenant_id=? AND source.id=? AND oa.assign_type='product'`,
          [tenantId, Number(match[1])]
        );
      }
      match = requestPath.match(/^\/admin\/options\/assignments\/(\d+)/);
      if (match) {
        [rows] = await db.query(
          `SELECT assign_id AS product_id FROM prod_option_assignments
           WHERE tenant_id=? AND id=? AND assign_type='product'`,
          [tenantId, Number(match[1])]
        );
      }
      match = requestPath.match(/^\/admin\/variants\/groups\/(\d+)/);
      if (match && !(['PUT', 'DELETE'].includes(method) && match[0] === requestPath)) {
        [rows] = await db.query(
          'SELECT DISTINCT product_id FROM prod_variant_assignments WHERE tenant_id=? AND variant_group_id=?',
          [tenantId, Number(match[1])]
        );
      }
      match = requestPath.match(/^\/admin\/variants\/assignments\/(\d+)/);
      if (match) {
        [rows] = await db.query(
          'SELECT product_id FROM prod_variant_assignments WHERE tenant_id=? AND id=?',
          [tenantId, Number(match[1])]
        );
      }
      if (/^\/admin\/(?:units|unit-conversions)(?:\/|$)/.test(requestPath)) {
        req.__catalogReferenceChanged = true;
        const unitIds = [req.body?.unit_id, req.body?.from_unit_id, req.body?.to_unit_id].map(Number).filter((value) => value > 0);
        const routeId = Number(requestPath.match(/^\/admin\/units\/(\d+)/)?.[1] || 0);
        if (routeId > 0) unitIds.push(routeId);
        const conversionId = Number(requestPath.match(/^\/admin\/unit-conversions\/(\d+)/)?.[1] || 0);
        if (conversionId > 0) {
          const [conversionRows] = await db.query(
            'SELECT from_unit_id, to_unit_id FROM prod_unit_conversions WHERE tenant_id=? AND id=?',
            [tenantId, conversionId]
          );
          conversionRows.forEach((row) => unitIds.push(Number(row.from_unit_id), Number(row.to_unit_id)));
        }
        const distinctUnitIds = [...new Set(unitIds.filter((value) => value > 0))];
        if (distinctUnitIds.length) {
          const [unitProductRows] = await db.query(
            `SELECT id AS product_id FROM prod_products WHERE tenant_id=? AND (unit_id IN (?) OR base_unit_id IN (?))
             UNION SELECT product_id FROM prod_product_unit_links WHERE tenant_id=? AND (unit_id IN (?) OR base_unit_id IN (?))
             UNION SELECT product_id FROM prod_product_ingredients WHERE tenant_id=? AND unit_id IN (?)
             UNION SELECT va.product_id FROM prod_variant_groups vg
                    JOIN prod_variant_assignments va ON va.tenant_id=vg.tenant_id AND va.variant_group_id=vg.id
                    WHERE vg.tenant_id=? AND vg.unit_id IN (?)`,
            [tenantId, distinctUnitIds, distinctUnitIds, tenantId, distinctUnitIds, distinctUnitIds,
              tenantId, distinctUnitIds, tenantId, distinctUnitIds]
          );
          rows.push(...unitProductRows);
        }
      }
      // Product unit links invalidate that product and its dependents below;
      // shared units and conversions alone publish a reference-wide change.
      const assignmentIds = [
        ...(Array.isArray(req.body?.assign_ids) ? req.body.assign_ids : []),
        ...(Array.isArray(req.body?.assignments) ? req.body.assignments : []),
      ].map((value) => Number(value?.assign_id ?? value?.product_id ?? value)).filter((value) => value > 0);
      rows.push(...assignmentIds.map((product_id) => ({ product_id })));
      req.__catalogAffectedProductIds = [...new Set((rows || []).map((row) => Number(row.product_id)).filter((id) => id > 0))];
      req.__catalogAffectedComboIds = [...new Set((comboRows || []).map((row) => Number(row.combo_id)).filter((id) => id > 0))];
    } catch (error) {
      return next(error);
    }
    return next();
  });

  router.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    let catalogFinalizing = false;
    res.json = async (payload) => {
      if (payload?.ok === true && Number(payload?.id || 0) > 0 && String(req.path || '') === '/prod_products') {
        req.__createdProductId = Number(payload.id);
      }
      if (Number(payload?.data?.id || 0) > 0) req.__catalogResponseId = Number(payload.data.id);
      if (catalogFinalizing) return originalJson(payload);
      if (res.statusCode < 200 || res.statusCode >= 300 || payload?.ok === false) {
        const savingProductId = Number(req.headers['x-product-passport-save'] || 0);
        if (savingProductId > 0) {
          try {
            const tenantId = helpers.getTenantId(req);
            const [stores] = await db.query('SELECT id FROM ten_stores WHERE tenant_id=?', [tenantId]);
            for (const store of stores) {
              await productPassportSnapshots.markCatalogSaveInterrupted({
                tenantId, storeId: store.id, productIds: [savingProductId],
              });
            }
          } catch (error) {
            console.error('Failed to mark product catalog save as interrupted:', error);
          }
        }
        return originalJson(payload);
      }
      catalogFinalizing = true;
      if (req.__committedProductId) payload.saved_updated_at = req.__committedUpdatedAt;
      try {
        const affectedIds = await invalidateProductPassportsForMutation(req) || [];
        const tenantId = helpers.getTenantId(req);
        const storeId = req.__committedProductId ? getRequestedCatalogStoreId(req) : helpers.getStoreId(req);
        const savingProductId = Number(req.headers['x-product-passport-save'] || 0);
        const deferPreparation = req.body?.defer_passport_preparation === true
          || (savingProductId > 0 && affectedIds.includes(savingProductId));
        const savedProductId = Number(req.path.match(/^\/prod_products\/(\d+)$/)?.[1] || req.__createdProductId || 0);
        if (deferPreparation && (savingProductId || savedProductId) > 0 && req.__catalogPendingChanges?.length) {
          const [stores] = await db.query('SELECT id FROM ten_stores WHERE tenant_id=?', [tenantId]);
          for (const store of stores) await productPassportSnapshots.holdCatalogSave({ tenantId, storeId: store.id, productId: savingProductId || savedProductId, saveKey: catalogSaveKey(req) });
        }
        if (req.method === 'DELETE' && savedProductId > 0) {
          const [stores] = await db.query('SELECT id FROM ten_stores WHERE tenant_id=?', [tenantId]);
          for (const store of stores) await productPassportSnapshots.releaseCatalogSave({ tenantId, storeId: store.id, productIds: [savedProductId], deleted: true });
        }
        catalogSync.publishCommittedChanges(req.__catalogPendingChanges || []);
        if (payload?.ok === true && req.__catalogBulkChanges
            && (req.__catalogBulkChanges.structuralIds.length || req.__catalogBulkChanges.metadataIds.length)) {
          payload.affected_product_ids = affectedIds;
          // A category edit already committed a revision per store. The catalog-sync
          // subscribers above enqueue those revisions without blocking this response.
          const categoryChange = req.body?.expected_updated_at != null && req.body?.items?.length === 1
            && Array.isArray(req.body.items[0].category_ids)
            && req.__catalogPendingChanges.find(change => change.entity_type === 'product' && Number(change.store_id) === Number(storeId));
          if (categoryChange) {
            payload.publication_revision = String(categoryChange.revision);
            productPassportSnapshots.activatePreparedProductsDirty({ tenantId, storeId, productIds: affectedIds });
            return originalJson(payload);
          }
          try {
            const [stores] = await db.query('SELECT id FROM ten_stores WHERE tenant_id=?', [tenantId]);
            const publication = await productPassportSnapshots.queueCatalogBuild({ tenantId, storeId });
            payload.publication_revision = String(publication.source_revision);
            for (const store of stores) if (Number(store.id) !== Number(storeId)) await productPassportSnapshots.queueCatalogBuild({ tenantId, storeId: store.id });
          } catch (error) {
            console.error('Bulk catalog publication scheduling failed:', error);
            payload.publication_error = String(error.message || error);
          }
        }
        try {
          if (payload?.ok === true && ['POST', 'PUT'].includes(req.method) && savedProductId > 0
              && !deferPreparation) {
            payload.storefront_passports = await prepareStorefrontProductPassports(tenantId, storeId, [savedProductId], {
              waitForCatalog: false, saveKey: req.body?.return_editor_passport === true ? catalogSaveKey(req) : null,
            });
            if (req.body?.return_editor_passport === true) {
              const editor = await buildEditorProductPassports(tenantId, storeId, [savedProductId], payload.storefront_passports);
              payload.editor_passport = editor.data[savedProductId];
              payload.storefront_passports = editor.storefront_passports;
            }
          }
        } catch (error) {
          console.error('Saved product passport preparation failed:', error);
          payload.storefront_passports = { error: 'PASSPORT_PREPARATION_FAILED', message: String(error.message || error) };
        } finally {
          if (affectedIds.length && !deferPreparation) {
            productPassportSnapshots.activatePreparedProductsDirty({ tenantId, storeId, productIds: affectedIds });
          }
        }
        return originalJson(payload);
      } catch (error) {
        console.error('product catalog change recording failed:', error);
        if (req.__committedProductId) return originalJson({ ...payload, ok: true, id: req.__committedProductId,
          storefront_passports: { error: 'CATALOG_CHANGE_RECORD_FAILED', message: error.message } });
        res.status(500);
        return originalJson({ ok: false, error: 'CATALOG_CHANGE_RECORD_FAILED' });
      }
    };
    next();
  });

  function resolvedCreatedProductId(req) {
    return Number(req?.__createdProductId || 0);
  }
  let hasCategoryCheckoutVisibilityColumn = null;
  let productPromoColumnsReady = false;
  let ensureProductPromoColumnsPromise = null;
  let discountDeletedColumnsReady = false;
  let ensureDiscountDeletedColumnsPromise = null;
  const PRODUCT_BLOCK_KEYS = Object.freeze([
    "nutrition",
    "description",
    "variants",
    "options",
    "ingredients",
    "promotions",
  ]);
  const ADMIN_CACHE_TTL_MS = Object.freeze({
    checkoutConstructorDraft: 30_000,
    newOrderManifest: 5_000,
  });
  const adminResponseCache = new Map();
  const adminResponseInflight = new Map();
  const ADMIN_CACHE_MAX_KEYS = 500;

  function stableCachePart(value) {
    if (Array.isArray(value)) return value.map((v) => stableCachePart(v));
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).sort().forEach((k) => {
        out[k] = stableCachePart(value[k]);
      });
      return out;
    }
    return value;
  }

  function makeAdminCacheKey(prefix, parts) {
    return `${String(prefix || "admin")}::${JSON.stringify(stableCachePart(parts || {}))}`;
  }

  function getAdminCache(key) {
    const hit = adminResponseCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      adminResponseCache.delete(key);
      return null;
    }
    return hit.data;
  }

  function pruneAdminCacheIfNeeded() {
    if (adminResponseCache.size <= ADMIN_CACHE_MAX_KEYS) return;
    const entries = Array.from(adminResponseCache.entries());
    entries.sort((a, b) => Number(a[1]?.createdAt || 0) - Number(b[1]?.createdAt || 0));
    const overflow = adminResponseCache.size - ADMIN_CACHE_MAX_KEYS;
    for (let i = 0; i < overflow; i += 1) adminResponseCache.delete(entries[i][0]);
  }

  function setAdminCache(key, data, ttlMs) {
    const ttl = Math.max(1000, Number(ttlMs || 0));
    adminResponseCache.set(key, {
      data,
      createdAt: Date.now(),
      expiresAt: Date.now() + ttl,
    });
    pruneAdminCacheIfNeeded();
  }

  async function loadAdminCachedPayload(cacheKey, ttlMs, loader) {
    const cached = getAdminCache(cacheKey);
    if (cached) return { payload: cached, cacheState: "HIT" };

    const inflight = adminResponseInflight.get(cacheKey);
    if (inflight) {
      const payload = await inflight;
      return { payload, cacheState: "WAIT" };
    }

    const task = (async () => {
      const fresh = await loader();
      setAdminCache(cacheKey, fresh, ttlMs);
      return fresh;
    })().finally(() => {
      adminResponseInflight.delete(cacheKey);
    });
    adminResponseInflight.set(cacheKey, task);
    const payload = await task;
    return { payload, cacheState: "MISS" };
  }

  function invalidateAdminCacheByPrefix(prefix) {
    const p = String(prefix || "");
    if (!p) return;
    for (const key of adminResponseCache.keys()) {
      if (key.startsWith(p)) adminResponseCache.delete(key);
    }
  }

  async function readTableStamp(table, whereSql, params = []) {
    const safeTable = String(table || "").trim();
    if (!/^[a-zA-Z0-9_]+$/.test(safeTable)) return "0:0";
    const whereClause = String(whereSql || "1");
    const tryQueries = [
      `SELECT UNIX_TIMESTAMP(MAX(updated_at)) AS stamp, COUNT(*) AS cnt FROM \`${safeTable}\` WHERE ${whereClause}`,
      `SELECT UNIX_TIMESTAMP(MAX(created_at)) AS stamp, COUNT(*) AS cnt FROM \`${safeTable}\` WHERE ${whereClause}`,
      `SELECT MAX(id) AS stamp, COUNT(*) AS cnt FROM \`${safeTable}\` WHERE ${whereClause}`,
    ];
    for (const sql of tryQueries) {
      try {
        const [rows] = await db.query(sql, params);
        const row = Array.isArray(rows) ? (rows[0] || {}) : {};
        const stamp = Number(row?.stamp || 0);
        const cnt = Number(row?.cnt || 0);
        const safeStamp = Number.isFinite(stamp) ? stamp : 0;
        const safeCnt = Number.isFinite(cnt) ? cnt : 0;
        return `${safeStamp}:${safeCnt}`;
      } catch {}
    }
    return "0:0";
  }

  function makeStampToken(parts) {
    const src = JSON.stringify(Array.isArray(parts) ? parts : []);
    return crypto.createHash("sha1").update(src).digest("hex").slice(0, 16);
  }

  async function readNewOrderInventory(tenantId, storeId) {
    const [rows] = await db.query(
      `SELECT product_id, qty
       FROM prod_product_stocks
       WHERE tenant_id=? AND store_id=?
       ORDER BY product_id ASC`,
      [tenantId, storeId]
    );
    const items = (Array.isArray(rows) ? rows : []).map((row) => ({
      product_id: Number(row.product_id),
      stock_qty: row.qty == null ? null : Number(row.qty),
    }));
    return {
      revision: makeStampToken(items.map((item) => [item.product_id, item.stock_qty])),
      items,
    };
  }

  router.use((req, res, next) => {
    const method = String(req.method || "").toUpperCase();
    const shouldWatch = method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
    if (!shouldWatch) return next();
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        invalidateAdminCacheByPrefix("new-order-manifest::");
      }
    });
    next();
  });

  async function ensureCategoryCheckoutVisibilityColumnKnown() {
    if (hasCategoryCheckoutVisibilityColumn !== null) return hasCategoryCheckoutVisibilityColumn;
    try {
      const [rows] = await db.query("SHOW COLUMNS FROM prod_categories LIKE 'checkout_visibility'");
      hasCategoryCheckoutVisibilityColumn = Array.isArray(rows) && rows.length > 0;
    } catch (e) {
      hasCategoryCheckoutVisibilityColumn = false;
    }
    return hasCategoryCheckoutVisibilityColumn;
  }

  function normalizeProductFulfillmentMode(value) {
    return String(value || "").trim() === "made_to_order" ? "made_to_order" : "stock";
  }

  function validateProductPreorder(body, current = {}) {
    const hasMode = Object.prototype.hasOwnProperty.call(body, 'sale_mode');
    const hasSettings = Object.prototype.hasOwnProperty.call(body, 'preorder_settings_json');
    const mode = hasMode ? body.sale_mode : (current.sale_mode || 'order');
    const invalid = (message) => ({ error: 'BAD_PREORDER_SETTINGS', message });
    if (!['order', 'preorder'].includes(mode)) return invalid('Неизвестный режим продажи.');
    let settings = hasSettings ? body.preorder_settings_json : current.preorder_settings_json;
    if (typeof settings === 'string') {
      try { settings = JSON.parse(settings); } catch (_) { return invalid('Некорректный JSON условий предзаказа.'); }
    }
    if (settings == null) {
      return mode === 'preorder' ? invalid('Заполните условия предзаказа.') : { mode, settings: null, hasMode, hasSettings };
    }
    const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
    const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number(value.slice(0, 4)) >= 1000 && Number(value.slice(0, 4)) <= 9999
      && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
      && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    const period = (value) => validDate(value.start) && validDate(value.end) && value.start <= value.end;
    if (!object(settings) || settings.version !== 1 || !Number.isSafeInteger(settings.lead_hours) || settings.lead_hours <= 0) {
      return invalid('Минимальный интервал должен быть целым положительным числом часов.');
    }
    const acceptance = settings.acceptance;
    const receipt = settings.receipt;
    if (!object(acceptance) || !['any', 'period'].includes(acceptance.mode)
      || (acceptance.mode === 'period' && !period(acceptance))) return invalid('Укажите корректный период приёма предзаказов.');
    if (!object(receipt) || !['any', 'period', 'dates'].includes(receipt.mode)
      || (receipt.mode === 'period' && !period(receipt))) return invalid('Укажите корректный период получения.');
    if (!Array.isArray(receipt.weekdays) || receipt.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
      return invalid('Некорректные дни недели для получения.');
    }
    if (!Array.isArray(receipt.dates) || receipt.dates.some((date) => !validDate(date))
      || (receipt.mode === 'dates' && !receipt.dates.length)) return invalid('Выберите корректные даты получения.');
    const weekdays = [...new Set(receipt.weekdays)].sort((a, b) => a - b);
    const dates = [...new Set(receipt.dates)].sort();
    const allowedWeekday = (date) => !weekdays.length || weekdays.includes((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7);
    if (receipt.mode === 'dates' && !dates.some(allowedWeekday)) return invalid('Выбранные даты не пересекаются с днями получения.');
    if (receipt.mode === 'period' && weekdays.length) {
      const start = new Date(`${receipt.start}T00:00:00Z`);
      let intersects = false;
      for (let offset = 0; offset < 7; offset++) {
        const date = new Date(start.getTime() + offset * 86400000).toISOString().slice(0, 10);
        if (date > receipt.end) break;
        if (allowedWeekday(date)) { intersects = true; break; }
      }
      if (!intersects) return invalid('Период не пересекается с днями получения.');
    }
    return { mode, hasMode, hasSettings, settings: {
      version: 1, lead_hours: settings.lead_hours,
      acceptance: { mode: acceptance.mode, start: acceptance.mode === 'period' ? acceptance.start : null, end: acceptance.mode === 'period' ? acceptance.end : null },
      receipt: { mode: receipt.mode, start: receipt.mode === 'period' ? receipt.start : null, end: receipt.mode === 'period' ? receipt.end : null, dates: receipt.mode === 'dates' ? dates : [], weekdays },
    } };
  }

  function readProductNutritionNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const num = Number(String(value).replace(",", "."));
    return Number.isFinite(num) ? num : null;
  }

  function calcProductNutritionKcal(protein, fat, carbs) {
    const p = readProductNutritionNumber(protein);
    const f = readProductNutritionNumber(fat);
    const c = readProductNutritionNumber(carbs);
    if (p == null || f == null || c == null) return null;
    return Math.round((p * 4 + f * 9 + c * 4) * 100) / 100;
  }

  function normalizeProductNutritionValues(values) {
    const protein = readProductNutritionNumber(values?.protein);
    const fat = readProductNutritionNumber(values?.fat);
    const carbs = readProductNutritionNumber(values?.carbs);
    return {
      protein,
      fat,
      carbs,
      kcal: calcProductNutritionKcal(protein, fat, carbs),
    };
  }

  function normalizeCompositionItemName(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function normalizeProductValueSource(value) {
    return String(value || "").trim() === "auto" ? "auto" : "manual";
  }

  function normalizeProductPricingConfig(config) {
    if (!config || !Array.isArray(config.sources)) return null;
    if (config.mode === "manual") return config.sources.length === 0 ? { mode: "manual", sources: [] } : null;
    if (config.mode !== "auto") return null;
    const allowed = ["composition", "variants", "options"];
    if (config.sources.some(source => !allowed.includes(source))) return null;
    const sources = allowed.filter(source => config.sources.includes(source));
    if (!sources.includes("composition") && !sources.includes("options")) return null;
    if (config.composition_cost != null && (typeof config.composition_cost !== "number" || !Number.isFinite(config.composition_cost) || config.composition_cost < 0)) return null;
    if (config.composition_price != null && (typeof config.composition_price !== "number" || !Number.isFinite(config.composition_price) || config.composition_price < 0)) return null;
    if (config.target_margin != null && (typeof config.target_margin !== "number" || !Number.isFinite(config.target_margin) || config.target_margin >= 100)) return null;
    if (config.saved_packaging != null && (!Number.isFinite(config.saved_packaging.price) || config.saved_packaging.price < 0 || !Number.isFinite(config.saved_packaging.cost) || config.saved_packaging.cost < 0)) return null;
    return { mode: "auto", sources, ...(config.saved_packaging != null ? { saved_packaging: { price: config.saved_packaging.price, cost: config.saved_packaging.cost } } : {}), ...(config.composition_cost != null ? { composition_cost: config.composition_cost } : {}), ...(config.composition_price != null ? { composition_price: config.composition_price } : {}),
      ...(config.target_margin != null ? { target_margin: config.target_margin } : {}) };
  }

  function calcProductMarginPercent(costPrice, price) {
    const cost = helpers.numOrNull(costPrice);
    const sale = helpers.numOrNull(price);
    if (cost == null || sale == null || sale <= 0) return null;
    return Math.round((((sale - cost) / sale) * 100) * 1000) / 1000;
  }

  async function ensureProductPromoColumns() {
    if (productPromoColumnsReady) return true;
    if (ensureProductPromoColumnsPromise) return ensureProductPromoColumnsPromise;
    ensureProductPromoColumnsPromise = (async () => {
      try {
        const [columnRows] = await db.query("SHOW COLUMNS FROM prod_products");
        const existing = new Set((Array.isArray(columnRows) ? columnRows : []).map((row) => String(row.Field || "")));
        if (!existing.has("promo_enabled")) {
          await db.query("ALTER TABLE prod_products ADD COLUMN `promo_enabled` TINYINT(1) NOT NULL DEFAULT 0 AFTER `old_price`");
          existing.add("promo_enabled");
        }
        if (!existing.has("promo_title")) {
          await db.query("ALTER TABLE prod_products ADD COLUMN `promo_title` VARCHAR(255) NULL AFTER `promo_enabled`");
          existing.add("promo_title");
        }
        if (!existing.has("promo_discount_percent")) {
          await db.query("ALTER TABLE prod_products ADD COLUMN `promo_discount_percent` DECIMAL(8,3) NULL AFTER `promo_title`");
          existing.add("promo_discount_percent");
        }
        productPromoColumnsReady = existing.has("promo_enabled") && existing.has("promo_title") && existing.has("promo_discount_percent");
        return productPromoColumnsReady;
      } finally {
        ensureProductPromoColumnsPromise = null;
      }
    })();
    return ensureProductPromoColumnsPromise;
  }

  function normalizePromoDiscountPercent(value) {
    const n = helpers.numOrNull(value);
    if (n == null) return null;
    return Math.min(100, Math.max(0, n));
  }

  function applyCompositionPromoPricing(product, salePrice, saleOldPrice) {
    const price = helpers.numOrNull(salePrice);
    const oldPrice = helpers.numOrNull(saleOldPrice);
    if (price == null) {
      return { price: null, old_price: null };
    }
    const normalizedOldPrice = oldPrice != null && oldPrice > price ? oldPrice : null;
    const promoEnabled = Number(product?.promo_enabled || 0) === 1;
    const promoDiscountPercent = normalizePromoDiscountPercent(product?.promo_discount_percent);
    if (!promoEnabled || promoDiscountPercent == null || promoDiscountPercent <= 0) {
      return {
        price,
        old_price: normalizedOldPrice,
      };
    }
    const promoBaseOldPrice = normalizedOldPrice != null ? normalizedOldPrice : price;
    const discountedPrice = Math.round((promoBaseOldPrice * (100 - promoDiscountPercent) / 100) * 100) / 100;
    return {
      price: discountedPrice,
      old_price: promoBaseOldPrice > discountedPrice ? promoBaseOldPrice : null,
    };
  }

  function resolveCompositionOldPriceBase(priceOverride, catalogPriceBase, catalogOldPriceBase) {
    if (priceOverride == null) return catalogOldPriceBase;
    const overridePrice = Number(priceOverride);
    const currentBase = Number(catalogPriceBase || 0);
    const oldBase = Number(catalogOldPriceBase || 0);
    if (currentBase > 0 && oldBase > currentBase) {
      return overridePrice * (oldBase / currentBase);
    }
    return overridePrice;
  }

  function firstProductPhoto(photosJson) {
    try {
      const arr = typeof photosJson === "string" ? JSON.parse(photosJson || "[]") : photosJson;
      return Array.isArray(arr) && arr.length ? arr[0] : null;
    } catch {
      return null;
    }
  }

  async function collectGeneratedCompositionItems(tenantId, productId, stack = [], seenNames = new Set()) {
    const id = Number(productId);
    if (!Number.isFinite(id) || id <= 0) return [];
    if (stack.includes(id)) return [];

    const [rows] = await db.query(
      `SELECT i.ingredient_id, p.name AS ingredient_name
       FROM prod_product_ingredients i
       JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.ingredient_id
       WHERE i.tenant_id=? AND i.product_id=?
       ORDER BY i.sort_order ASC, i.id ASC`,
      [tenantId, id]
    );

    const ingredients = Array.isArray(rows) ? rows : [];
    if (!ingredients.length) return [];

    const out = [];
    for (const ing of ingredients) {
      const childId = Number(ing.ingredient_id);
      const nested = await collectGeneratedCompositionItems(tenantId, childId, stack.concat(id), seenNames);
      if (nested.length) {
        out.push(...nested);
        continue;
      }

      const name = normalizeCompositionItemName(ing.ingredient_name);
      const key = name.toLowerCase();
      if (!name || seenNames.has(key)) continue;
      seenNames.add(key);
      out.push(name);
    }
    return out;
  }

  function decorateProductNutritionRow(row) {
    if (!row) return row;
    row.nutrition_kcal_100g = calcProductNutritionKcal(
      row.nutrition_protein_100g,
      row.nutrition_fat_100g,
      row.nutrition_carbs_100g
    );
    return row;
  }

  function getNutritionProblemPath(path) {
    return (Array.isArray(path) ? path : [])
      .map((item) => String(item || "").trim())
      .filter(Boolean);
  }

  function makeNutritionProblem(type, product, path, message) {
    const safePath = getNutritionProblemPath(path);
    const name = product?.name || product?.ingredient_name || product?.product_name || "";
    return {
      type,
      product_id: Number(product?.id || product?.ingredient_id || 0) || null,
      product_name: name || null,
      path: safePath,
      message: message || "Не заполнено КБЖУ",
    };
  }

  async function loadProductNutritionTree(tenantId, rootProductId) {
    const products = new Map();
    const ingredientsByProductId = new Map();
    const unitLinks = new Map();
    const unitConversions = new Map();
    let gramUnitId = null;

    async function ensureProduct(productId) {
      const id = Number(productId || 0);
      if (!Number.isFinite(id) || id <= 0 || products.has(id)) return;
      const [rows] = await db.query(
        `SELECT id, name, base_unit_id, unit_id, base_qty,
                nutrition_protein_100g, nutrition_fat_100g, nutrition_carbs_100g
         FROM prod_products
         WHERE tenant_id=? AND id=? LIMIT 1`,
        [tenantId, id]
      );
      const product = Array.isArray(rows) ? rows[0] : null;
      if (!product) return;
      products.set(id, product);
      const [ingredients] = await db.query(
        `SELECT i.product_id, i.ingredient_id, i.quantity, i.unit_id,
                p.name AS ingredient_name, p.base_unit_id AS ingredient_base_unit_id,
                p.unit_id AS ingredient_unit_id, p.base_qty AS ingredient_base_qty,
                p.nutrition_protein_100g, p.nutrition_fat_100g, p.nutrition_carbs_100g
         FROM prod_product_ingredients i
         JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.ingredient_id
         WHERE i.tenant_id=? AND i.product_id=?
         ORDER BY i.sort_order ASC, i.id ASC`,
        [tenantId, id]
      );
      const list = Array.isArray(ingredients) ? ingredients : [];
      ingredientsByProductId.set(id, list);
      for (const ing of list) await ensureProduct(Number(ing.ingredient_id));
    }

    await ensureProduct(rootProductId);
    const [gramRows] = await db.query(
      `SELECT id FROM prod_units WHERE tenant_id=? AND code='g' LIMIT 1`,
      [tenantId]
    );
    gramUnitId = Array.isArray(gramRows) && gramRows.length ? Number(gramRows[0].id) : null;
    const [conversionRows] = await db.query(
      `SELECT from_unit_id, to_unit_id, factor
       FROM prod_unit_conversions
       WHERE tenant_id=? AND is_active=1`,
      [tenantId]
    );
    (Array.isArray(conversionRows) ? conversionRows : []).forEach((row) => {
      const factor = readProductNutritionNumber(row.factor);
      if (factor == null) return;
      unitConversions.set(`${Number(row.from_unit_id)}:${Number(row.to_unit_id)}`, factor);
    });
    const productIds = Array.from(products.keys());
    if (productIds.length) {
      const placeholders = productIds.map(() => "?").join(",");
      const [links] = await db.query(
        `SELECT product_id, unit_id, base_unit_id, factor
         FROM prod_product_unit_links
         WHERE tenant_id=? AND product_id IN (${placeholders})`,
        [tenantId, ...productIds]
      );
      (Array.isArray(links) ? links : []).forEach((link) => {
        const key = `${Number(link.product_id)}:${Number(link.unit_id)}:${Number(link.base_unit_id)}`;
        unitLinks.set(key, readProductNutritionNumber(link.factor));
      });
    }

    return { products, ingredientsByProductId, unitLinks, unitConversions, gramUnitId };
  }

  function getProductNutritionUnitFactor(fromUnitId, toUnitId, tree) {
    const from = Number(fromUnitId || 0);
    const to = Number(toUnitId || 0);
    if (!from || !to) return null;
    if (from === to) return 1;
    const direct = tree.unitConversions.get(`${from}:${to}`);
    if (direct != null) return direct;
    const inverse = tree.unitConversions.get(`${to}:${from}`);
    return inverse ? 1 / inverse : null;
  }

  function resolveIngredientQuantityInGrams(ingredientRow, tree) {
    const ingredientId = Number(ingredientRow?.ingredient_id || 0);
    const fromUnitId = Number(ingredientRow?.unit_id || 0);
    const baseUnitId = Number(ingredientRow?.ingredient_base_unit_id || ingredientRow?.ingredient_unit_id || 0);
    const quantity = readProductNutritionNumber(ingredientRow?.quantity);
    const gramUnitId = Number(tree.gramUnitId || 0);
    if (!ingredientId || !fromUnitId || quantity == null || !gramUnitId) return null;
    const productGramFactor = tree.unitLinks.get(`${ingredientId}:${fromUnitId}:${gramUnitId}`);
    if (productGramFactor != null) return quantity * productGramFactor;
    const directGramFactor = getProductNutritionUnitFactor(fromUnitId, gramUnitId, tree);
    if (directGramFactor != null) return quantity * directGramFactor;
    if (!baseUnitId) return null;
    let qtyInBase = null;
    if (fromUnitId === baseUnitId) {
      qtyInBase = quantity;
    } else {
      const productFactor = tree.unitLinks.get(`${ingredientId}:${fromUnitId}:${baseUnitId}`);
      if (productFactor != null) qtyInBase = quantity * productFactor;
      else {
        const genericFactor = getProductNutritionUnitFactor(fromUnitId, baseUnitId, tree);
        if (genericFactor != null) qtyInBase = quantity * genericFactor;
      }
    }
    if (qtyInBase == null) return null;
    const productBaseToGramFactor = tree.unitLinks.get(`${ingredientId}:${baseUnitId}:${gramUnitId}`);
    const baseToGramFactor = productBaseToGramFactor != null ? productBaseToGramFactor : getProductNutritionUnitFactor(baseUnitId, gramUnitId, tree);
    return baseToGramFactor == null ? null : qtyInBase * baseToGramFactor;
  }

  function resolveProductBaseQtyInGrams(product, tree) {
    const baseQty = readProductNutritionNumber(product?.base_qty);
    const baseUnitId = Number(product?.base_unit_id || product?.unit_id || 0);
    const gramUnitId = Number(tree.gramUnitId || 0);
    if (baseQty == null || baseQty <= 0 || !baseUnitId || !gramUnitId) return null;
    const productId = Number(product?.id || 0);
    const productFactor = productId ? tree.unitLinks.get(`${productId}:${baseUnitId}:${gramUnitId}`) : null;
    const factor = productFactor != null ? productFactor : getProductNutritionUnitFactor(baseUnitId, gramUnitId, tree);
    return factor == null ? null : baseQty * factor;
  }

  function buildProductNutritionResult(productId, tree, stack = []) {
    const id = Number(productId || 0);
    const product = tree.products.get(id);
    if (!product) {
      return { values: normalizeProductNutritionValues({}), incomplete: true, problems: [] };
    }
    const path = [...stack, product.name || `#${id}`];
    if (stack.includes(product.name || `#${id}`)) {
      return {
        values: normalizeProductNutritionValues({}),
        incomplete: true,
        problems: [makeNutritionProblem("cycle", product, path, "Цикл в составе")],
      };
    }

    const ingredients = tree.ingredientsByProductId.get(id) || [];
    if (!ingredients.length) {
      const values = normalizeProductNutritionValues({
        protein: product.nutrition_protein_100g,
        fat: product.nutrition_fat_100g,
        carbs: product.nutrition_carbs_100g,
      });
      const incomplete = values.protein == null || values.fat == null || values.carbs == null;
      return {
        values,
        incomplete,
        problems: incomplete ? [makeNutritionProblem("missing", product, path, "Не заполнено КБЖУ")] : [],
      };
    }

    let protein = 0;
    let fat = 0;
    let carbs = 0;
    let totalGrams = 0;
    let incomplete = false;
    const problems = [];
    for (const ing of ingredients) {
      const qtyInGrams = resolveIngredientQuantityInGrams(ing, tree);
      if (qtyInGrams == null) {
        incomplete = true;
        problems.push(makeNutritionProblem("unit", { id: ing.ingredient_id, name: ing.ingredient_name }, [...path, ing.ingredient_name], "Не удалось пересчитать единицы"));
        continue;
      }
      totalGrams += qtyInGrams;
      const child = buildProductNutritionResult(Number(ing.ingredient_id), tree, path);
      if (child.incomplete) {
        incomplete = true;
        problems.push(...child.problems);
      }
      if (child.values.protein != null) protein += child.values.protein * qtyInGrams / 100;
      if (child.values.fat != null) fat += child.values.fat * qtyInGrams / 100;
      if (child.values.carbs != null) carbs += child.values.carbs * qtyInGrams / 100;
    }

    const portion = normalizeProductNutritionValues({ protein, fat, carbs });
    const baseQtyGrams = resolveProductBaseQtyInGrams(product, tree);
    const per100BaseGrams = baseQtyGrams && baseQtyGrams > 0 ? baseQtyGrams : totalGrams;
    const per100 = per100BaseGrams && per100BaseGrams > 0
      ? normalizeProductNutritionValues({
          protein: protein / per100BaseGrams * 100,
          fat: fat / per100BaseGrams * 100,
          carbs: carbs / per100BaseGrams * 100,
        })
      : normalizeProductNutritionValues({ protein, fat, carbs });
    return { values: per100, portion, incomplete, problems };
  }

  async function getProductNutritionStatus(tenantId, productId) {
    const tree = await loadProductNutritionTree(tenantId, productId);
    const result = buildProductNutritionResult(productId, tree);
    return {
      nutrition_per_100g: result.values,
      nutrition_per_portion: result.portion || null,
      nutrition_incomplete: Boolean(result.incomplete),
      nutrition_problems: result.problems || [],
      ingredientsByProductId: tree.ingredientsByProductId,
    };
  }

  async function calculateProductCompositionTotals(tenantId, productId) {
    const id = Number(productId || 0);
    if (!Number.isFinite(id) || id <= 0) return null;
    const [[product]] = await db.query(
      `SELECT id, base_unit_id, unit_id, base_qty, promo_enabled, promo_discount_percent
       FROM prod_products
       WHERE tenant_id=? AND id=? LIMIT 1`,
      [tenantId, id]
    );
    if (!product) return null;
    const [ingredients] = await db.query(
      `SELECT i.ingredient_id, i.quantity, i.unit_id, i.price_override, i.loss_percent,
              p.price AS ingredient_price, p.old_price AS ingredient_old_price, p.cost_price AS ingredient_cost_price,
              p.base_qty AS ingredient_base_qty,
              p.base_unit_id AS ingredient_base_unit_id,
              p.unit_id AS ingredient_unit_id
       FROM prod_product_ingredients i
       JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.ingredient_id
       WHERE i.tenant_id=? AND i.product_id=?
       ORDER BY i.sort_order ASC, i.id ASC`,
      [tenantId, id]
    );
    const list = Array.isArray(ingredients) ? ingredients : [];
    if (!list.length) return null;
    const productIds = Array.from(new Set([id, ...list.map((row) => Number(row.ingredient_id)).filter((n) => Number.isFinite(n) && n > 0)]));
    const placeholders = productIds.map(() => "?").join(",");
    const [links] = placeholders
      ? await db.query(
          `SELECT product_id, unit_id, base_unit_id, factor
           FROM prod_product_unit_links
           WHERE tenant_id=? AND product_id IN (${placeholders})`,
          [tenantId, ...productIds]
        )
      : [[]];
    const [conversionRows] = await db.query(
      `SELECT from_unit_id, to_unit_id, factor
       FROM prod_unit_conversions
       WHERE tenant_id=? AND is_active=1`,
      [tenantId]
    );
    const [[pcsUnitRow]] = await db.query(
      `SELECT id FROM prod_units WHERE tenant_id=? AND code='pcs' LIMIT 1`,
      [tenantId]
    );
    const pcsUnitId = Number(pcsUnitRow?.id || 0);
    const linkMap = new Map();
    (Array.isArray(links) ? links : []).forEach((link) => {
      const factor = helpers.numOrNull(link.factor);
      if (factor == null) return;
      linkMap.set(`${Number(link.product_id)}:${Number(link.unit_id)}:${Number(link.base_unit_id)}`, factor);
    });
    const conversionMap = new Map();
    (Array.isArray(conversionRows) ? conversionRows : []).forEach((row) => {
      const factor = helpers.numOrNull(row.factor);
      if (factor == null) return;
      conversionMap.set(`${Number(row.from_unit_id)}:${Number(row.to_unit_id)}`, factor);
    });
    const getFactor = (fromUnitId, toUnitId, linkProductId = null) => {
      const from = Number(fromUnitId || 0);
      const to = Number(toUnitId || 0);
      if (!from || !to) return null;
      if (from === to) return 1;
      if (linkProductId) {
        const productFactor = linkMap.get(`${Number(linkProductId)}:${from}:${to}`);
        if (productFactor != null) return productFactor;
      }
      const direct = conversionMap.get(`${from}:${to}`);
      if (direct != null) return direct;
      const inverse = conversionMap.get(`${to}:${from}`);
      return inverse ? 1 / inverse : null;
    };
    const toUnitQty = (quantity, fromUnitId, toUnitId, linkProductId = null) => {
      const qty = helpers.numOrNull(quantity);
      if (qty == null) return null;
      const factor = getFactor(fromUnitId, toUnitId, linkProductId);
      return factor == null ? null : qty * factor;
    };
    let cost = 0;
    let price = 0;
    let oldPrice = 0;
    let weight = 0;
    let hasCost = false;
    let hasPrice = false;
    let hasOldPrice = false;
    let hasWeight = false;
    const recipeBaseUnitId = Number(product.base_unit_id || product.unit_id || 0);
    let measureUnitId = recipeBaseUnitId;
    let targetQty = helpers.numOrNull(product.base_qty);
    if (targetQty != null && pcsUnitId && Number(measureUnitId) === Number(pcsUnitId)) {
      const productPcsLink = (Array.isArray(links) ? links : []).find((link) => (
        Number(link.product_id) === id
        && Number(link.unit_id) === Number(pcsUnitId)
        && helpers.numOrNull(link.factor) != null
      ));
      if (productPcsLink) {
        measureUnitId = Number(productPcsLink.base_unit_id);
        targetQty *= Number(productPcsLink.factor);
      }
    }
    for (const ing of list) {
      const ingredientId = Number(ing.ingredient_id || 0);
      const fromUnitId = Number(ing.unit_id || 0);
      const ingredientBaseUnitId = Number(ing.ingredient_base_unit_id || ing.ingredient_unit_id || 0);
      const qtyInIngredientBase = toUnitQty(ing.quantity, fromUnitId, ingredientBaseUnitId, ingredientId);
      if (qtyInIngredientBase != null) {
        const ingredientBaseQty = helpers.numOrNull(ing.ingredient_base_qty) || 1;
        const costBase = ingredientBaseQty > 0 ? Number(ing.ingredient_cost_price || 0) / ingredientBaseQty : Number(ing.ingredient_cost_price || 0);
        const catalogPriceBase = ingredientBaseQty > 0 ? Number(ing.ingredient_price || 0) / ingredientBaseQty : Number(ing.ingredient_price || 0);
        const catalogOldPrice = Number(ing.ingredient_old_price || 0) > 0 ? Number(ing.ingredient_old_price || 0) : Number(ing.ingredient_price || 0);
        const catalogOldPriceBase = ingredientBaseQty > 0 ? catalogOldPrice / ingredientBaseQty : catalogOldPrice;
        const priceBase = ing.price_override != null ? Number(ing.price_override) : catalogPriceBase;
        const oldPriceBase = resolveCompositionOldPriceBase(ing.price_override, catalogPriceBase, catalogOldPriceBase);
        cost += costBase * qtyInIngredientBase;
        price += priceBase * qtyInIngredientBase;
        oldPrice += oldPriceBase * qtyInIngredientBase;
        hasCost = true;
        hasPrice = true;
        hasOldPrice = true;
      }
      if (measureUnitId) {
        const qtyInMeasureUnit = toUnitQty(ing.quantity, fromUnitId, measureUnitId, ingredientId);
        if (qtyInMeasureUnit != null) {
          weight += qtyInMeasureUnit * (1 - Number(ing.loss_percent || 0) / 100);
          hasWeight = true;
        }
      }
    }
    const scale = hasWeight && weight > 0 && targetQty != null && targetQty > 0 ? targetQty / weight : 1;
    const costPrice = hasCost ? Math.round(cost * scale * 100) / 100 : null;
    const rawSalePrice = hasPrice ? Math.round(price * scale * 100) / 100 : null;
    const rawSaleOldPrice = hasOldPrice ? Math.round(oldPrice * scale * 100) / 100 : null;
    const salePricing = applyCompositionPromoPricing(product, rawSalePrice, rawSaleOldPrice);
    return {
      cost_price: costPrice,
      price: salePricing.price,
      old_price: salePricing.old_price,
      margin_percent: calcProductMarginPercent(costPrice, salePricing.price),
      base_qty: hasWeight ? Math.round(weight * 1000) / 1000 : null,
    };
  }

  async function buildDependentProductsPreview(tenantId, ingredientProductId) {
    const rootId = Number(ingredientProductId || 0);
    if (!Number.isFinite(rootId) || rootId <= 0) return [];
    const [[root]] = await db.query(
      `SELECT id, name FROM prod_products WHERE tenant_id=? AND id=? LIMIT 1`,
      [tenantId, rootId]
    );
    const rootName = root?.name || `#${rootId}`;
    const rowsByProduct = new Map();
    const visitedEdges = new Set();
    async function loadDefaultVariantMap(productIds) {
      const ids = Array.from(new Set((productIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0)));
      if (!ids.length) return new Map();
      const [rows] = await db.query(
        `SELECT va.product_id, vg.title, vg.unit_id, vg.values,
                vg.default_value_index AS group_default_value_index,
                va.default_value_index AS assignment_default_value_index,
                u.code AS unit_code, u.short_title AS unit_short_title, u.title AS unit_title
         FROM prod_variant_assignments va
         JOIN prod_variant_groups vg ON vg.id=va.variant_group_id AND vg.tenant_id=va.tenant_id
         LEFT JOIN prod_units u ON u.id=vg.unit_id AND u.tenant_id=vg.tenant_id
         WHERE va.tenant_id=? AND va.product_id IN (${ids.map(() => "?").join(",")})
           AND va.is_active=1 AND vg.is_active=1
         ORDER BY va.sort_order ASC, vg.sort_order ASC, vg.id ASC`,
        [tenantId, ...ids]
      );
      const map = new Map();
      (Array.isArray(rows) ? rows : []).forEach((row) => {
        const productId = Number(row.product_id);
        if (map.has(productId)) return;
        const values = readVariantValues(row.values);
        const defaultIndex = row.assignment_default_value_index != null
          ? Number(row.assignment_default_value_index)
          : (row.group_default_value_index != null ? Number(row.group_default_value_index) : null);
        const defaultValue = defaultIndex != null && values[defaultIndex] != null ? values[defaultIndex] : null;
        map.set(productId, {
          title: row.title || "",
          unit_id: row.unit_id != null ? Number(row.unit_id) : null,
          unit_code: row.unit_code || "",
          unit_short_title: row.unit_short_title || "",
          unit_title: row.unit_title || "",
          default_value_index: defaultIndex,
          default_value: defaultValue,
        });
      });
      return map;
    }
    async function walk(childId, pathIds, pathNames, depth) {
      const [parents] = await db.query(
        `SELECT p.id, p.name, p.price, p.old_price, p.cost_price, p.margin_percent, p.base_qty,
                p.client_composition, p.nutrition_protein_100g, p.nutrition_fat_100g, p.nutrition_carbs_100g,
                p.unit_id, p.base_unit_id, p.photos_json,
                p.price_source, p.cost_price_source, p.base_qty_source,
                u.code AS unit_code, u.short_title AS unit_short_title, u.title AS unit_title,
                pul.factor AS product_pcs_factor,
                pul.base_unit_id AS product_pcs_base_unit_id
         FROM prod_product_ingredients i
         JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.product_id
         LEFT JOIN prod_units u ON u.id=COALESCE(p.base_unit_id, p.unit_id) AND u.tenant_id=p.tenant_id
         LEFT JOIN prod_units pcs ON pcs.tenant_id=p.tenant_id AND pcs.code='pcs'
         LEFT JOIN prod_product_unit_links pul
           ON pul.tenant_id=p.tenant_id
          AND pul.product_id=p.id
          AND pul.unit_id=pcs.id
         WHERE i.tenant_id=? AND i.ingredient_id=?
         ORDER BY p.name ASC, p.id ASC`,
        [tenantId, childId]
      );
      for (const parent of Array.isArray(parents) ? parents : []) {
        const parentId = Number(parent.id);
        if (!Number.isFinite(parentId) || parentId <= 0) continue;
        const edgeKey = `${childId}:${parentId}`;
        if (visitedEdges.has(edgeKey)) continue;
        visitedEdges.add(edgeKey);
        const nextPathNames = pathNames.concat(parent.name || `#${parentId}`);
        const nextPathIds = pathIds.concat(parentId);
        let row = rowsByProduct.get(parentId);
        if (!row) {
          row = {
            product_id: parentId,
            name: parent.name || "",
            depth,
            paths: [],
            current: {
              cost_price: parent.cost_price,
              price: parent.price,
              old_price: parent.old_price,
              margin_percent: parent.margin_percent,
              base_qty: parent.base_qty,
              composition: parent.client_composition,
              nutrition: normalizeProductNutritionValues({
                protein: parent.nutrition_protein_100g, fat: parent.nutrition_fat_100g, carbs: parent.nutrition_carbs_100g,
              }),
            },
            base_qty: parent.base_qty,
            unit_id: parent.unit_id,
            base_unit_id: parent.base_unit_id,
            unit_code: parent.unit_code || "",
            unit_short_title: parent.unit_short_title || "",
            unit_title: parent.unit_title || "",
            product_pcs_factor: parent.product_pcs_factor,
            product_pcs_base_unit_id: parent.product_pcs_base_unit_id,
            calculated: null,
            photo: firstProductPhoto(parent.photos_json),
            sources: {
              cost_price: normalizeProductValueSource(parent.cost_price_source),
              price: normalizeProductValueSource(parent.price_source),
              base_qty: normalizeProductValueSource(parent.base_qty_source),
            },
          };
          rowsByProduct.set(parentId, row);
        } else {
          row.depth = Math.min(Number(row.depth || depth), depth);
        }
        row.paths.push(nextPathNames);
        if (!pathIds.includes(parentId)) {
          await walk(parentId, nextPathIds, nextPathNames, depth + 1);
        }
      }
    }
    await walk(rootId, [rootId], [rootName], 1);
    const rows = Array.from(rowsByProduct.values()).sort((a, b) => a.depth - b.depth || String(a.name).localeCompare(String(b.name), "ru"));
    const defaultVariantMap = await loadDefaultVariantMap(rows.map((row) => row.product_id));
    rows.forEach((row) => {
      row.default_variant = defaultVariantMap.get(Number(row.product_id)) || null;
    });
    return rows;
  }

  async function ensureDiscountDeletedColumnsKnown() {
    if (discountDeletedColumnsReady) return true;
    if (ensureDiscountDeletedColumnsPromise) return ensureDiscountDeletedColumnsPromise;
    ensureDiscountDeletedColumnsPromise = (async () => {
      const [columnRows] = await db.query("SHOW COLUMNS FROM mkt_discounts");
      const existing = new Set(
        (Array.isArray(columnRows) ? columnRows : [])
          .map((row) => String(row?.Field || "").trim())
          .filter(Boolean)
      );
      if (!existing.has("is_deleted")) {
        try {
          await db.query("ALTER TABLE mkt_discounts ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0 AFTER `hide_in_benefits`");
          existing.add("is_deleted");
        } catch (err) {
          if (String(err?.code || "") !== "ER_DUP_FIELDNAME") throw err;
          existing.add("is_deleted");
        }
      }
      if (!existing.has("deleted_at")) {
        try {
          await db.query("ALTER TABLE mkt_discounts ADD COLUMN `deleted_at` DATETIME NULL AFTER `is_deleted`");
          existing.add("deleted_at");
        } catch (err) {
          if (String(err?.code || "") !== "ER_DUP_FIELDNAME") throw err;
          existing.add("deleted_at");
        }
      }
      discountDeletedColumnsReady = existing.has("is_deleted") && existing.has("deleted_at");
      return discountDeletedColumnsReady;
    })()
      .catch((err) => {
        ensureDiscountDeletedColumnsPromise = null;
        throw err;
      })
      .finally(() => {
        if (discountDeletedColumnsReady) {
          ensureDiscountDeletedColumnsPromise = null;
        }
      });
    return ensureDiscountDeletedColumnsPromise;
  }

  function getDefaultProductBlocksConfig() {
    return {
      nutrition: false,
      description: false,
      variants: false,
      options: false,
      ingredients: false,
      promotions: false,
    };
  }

  function normalizeProductBlocksConfig(rawValue, fallbackValue = null) {
    let parsed = rawValue;
    if (typeof parsed === "string") {
      const trimmed = parsed.trim();
      if (!trimmed) parsed = null;
      else {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
      }
    }
    const fallback = fallbackValue && typeof fallbackValue === "object"
      ? fallbackValue
      : getDefaultProductBlocksConfig();
    const out = {};
    PRODUCT_BLOCK_KEYS.forEach((key) => {
      out[key] = Boolean(parsed && typeof parsed === "object" && parsed[key] != null ? parsed[key] : fallback[key]);
    });
    return out;
  }

  async function resolveProductBlocksConfigMap(tenantId, storeId, productRows = []) {
    const rows = Array.isArray(productRows) ? productRows : [];
    const rowById = new Map();
    rows.forEach((row) => {
      const productId = Number(row?.id || 0);
      if (productId > 0) rowById.set(productId, row);
    });
    const productIds = Array.from(rowById.keys());
    const result = new Map();
    if (!productIds.length) return result;

    const unresolvedIds = [];
    for (const productId of productIds) {
      const row = rowById.get(productId);
      const raw = row?.blocks_config_json ?? row?.blocks_config ?? null;
      if (raw != null) {
        result.set(productId, normalizeProductBlocksConfig(raw));
      } else {
        unresolvedIds.push(productId);
      }
    }
    if (!unresolvedIds.length) return result;

    unresolvedIds.forEach((productId) => {
      result.set(productId, getDefaultProductBlocksConfig());
    });

    return result;
  }

  // Удаляет файлы фото с диска (оригинал + .webp + thumb)
  function deletePhotoFiles(urls) {
    const staticRoot = path.join(__dirname, '..', '..');
    for (const url of urls) {
      if (!url || !url.startsWith('/static/uploads/products/')) continue;
      const filePath = path.join(staticRoot, url);
      // Удаляем сам файл (webp)
      fs.unlink(filePath, () => {});
      // Удаляем thumb-вариант (-thumb.webp)
      const thumbPath = filePath.replace(/\.webp$/, '-thumb.webp');
      fs.unlink(thumbPath, () => {});
      // Удаляем оригинал (если webp — ищем jpg/png рядом)
      const origBase = filePath.replace(/\.webp$/, '');
      for (const ext of ['.jpg', '.jpeg', '.png', '.gif']) {
        fs.unlink(origBase + ext, () => {});
      }
    }
  }

  // ------------------------------
  // Upload: product images (up to 10)
  // POST /api/upload/product-images
  // ------------------------------
  const uploadStorage = multer.diskStorage({
    destination(req, file, cb) {
      const tenantId = helpers.getTenantId(req);
      const folder = path.join(__dirname, '..', '..', 'static', 'uploads', 'products', String(tenantId));
      helpers.ensureDir(folder);
      cb(null, folder);
    },
    filename(req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
      const name = crypto.randomBytes(16).toString('hex') + ext;
      cb(null, name);
    }
  });

  const upload = multer({
    storage: uploadStorage,
    limits: { files: 10, fileSize: 20 * 1024 * 1024 },
    fileFilter(req, file, cb) {
      const mime = String(file.mimetype || '').toLowerCase();
      const name = String(file.originalname || '').toLowerCase();
      const okByMime = /^image\//.test(mime);
      const okByExt = /\.(jpe?g|png|webp|gif|bmp|svg|heic|heif|avif)$/i.test(name);
      const ok = okByMime || okByExt;
      cb(ok ? null : new Error('ONLY_IMAGES'), ok);
    }
  });

  router.post('/upload/product-images', upload.array('images', 10), async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const files = req.files || [];

      // Читаем настройки конвертации из tenant
      const [tenantRows] = await db.query(
        'SELECT img_webp_quality, img_thumb_quality, img_thumb_width, img_main_width, img_webp_aggressive, img_delete_original FROM ten_tenants WHERE id=? LIMIT 1',
        [tenantId]
      );
      const imgSettings = tenantRows[0] || {};
      const webpQuality = imgSettings.img_webp_quality ?? 82;
      const thumbQuality = imgSettings.img_thumb_quality ?? 72;
      const thumbWidth = imgSettings.img_thumb_width ?? 480;
      const mainWidth = imgSettings.img_main_width ?? 1200;
      const webpAggressive = (imgSettings.img_webp_aggressive ?? 0) == 1;
      const deleteOriginal = imgSettings.img_delete_original ?? 1;

      // Гарантируем наличие WebP-варианта для каждого файла
      const webpPaths = await Promise.all(
        files.map((f) =>
          helpers.ensureWebpVariant(
            f.path || path.join(__dirname, '..', '..', 'static', 'uploads', 'products', String(tenantId), f.filename),
            { quality: webpQuality, width: mainWidth, aggressive: webpAggressive, recompress: true, forceUnique: true }
          )
        )
      );
      // Не допускаем тихий fallback без конвертации: если WebP не получен, считаем загрузку ошибкой.
      if (webpPaths.some((p) => !p || !/\.webp$/i.test(String(p)))) {
        return res.status(500).json({ ok: false, error: 'IMAGE_CONVERSION_FAILED' });
      }
      // Генерируем уменьшенные варианты для сетки витрины (LCP)
      await Promise.all(
        webpPaths
          .filter(Boolean)
          .map((p) => helpers.ensureThumbVariant(p, { width: thumbWidth, quality: thumbQuality }))
      );

      // Удаляем исходные загруженные файлы, если включена настройка.
      // Важно: для входного .webp конвертер может вернуть новый файл с другим именем,
      // тогда исходный .webp тоже нужно удалить.
      if (deleteOriginal) {
        for (let idx = 0; idx < files.length; idx++) {
          const f = files[idx];
          const origPath = f.path || path.join(__dirname, '..', '..', 'static', 'uploads', 'products', String(tenantId), f.filename);
          const convertedPath = webpPaths[idx];
          const sameFile = convertedPath && path.resolve(String(convertedPath)) === path.resolve(String(origPath));
          if (!sameFile) {
            fs.unlink(origPath, () => {});
          }
        }
      }

      const staticRoot = path.join(__dirname, '..', '..');
      const urls = files.map((f, idx) => {
        const convertedPath = webpPaths[idx];
        if (convertedPath) {
          const rel = path.relative(path.join(__dirname, '..', '..', 'static'), convertedPath).replace(/\\/g, '/');
          return `/static/${rel}`;
        }
        const ext = path.extname(f.filename || '');
        const fallbackName = ext ? `${f.filename.slice(0, -ext.length)}.webp` : `${f.filename}.webp`;
        return `/static/uploads/products/${tenantId}/${fallbackName}`;
      });

      // Собираем размеры итоговых файлов
      const sizes = urls.map((url) => {
        try { return fs.statSync(path.join(staticRoot, url)).size; } catch { return 0; }
      });

      res.json({ ok: true, urls, sizes });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'UPLOAD_ERROR' });
    }
  });

  // ------------------------------
  // Upload: category icon
  // POST /api/upload/category-icon
  // ------------------------------
  const categoryIconStorage = multer.diskStorage({
    destination(req, file, cb) {
      const folder = path.join(__dirname, '..', '..', 'static', 'uploads', 'categories');
      helpers.ensureDir(folder);
      cb(null, folder);
    },
    filename(req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
      const name = crypto.randomBytes(16).toString('hex') + ext;
      cb(null, name);
    }
  });

  const categoryIconUpload = multer({
    storage: categoryIconStorage,
    limits: { files: 1, fileSize: 5 * 1024 * 1024 },
    fileFilter(req, file, cb) {
      const ok = /^image\/(jpeg|png|webp)$/.test(file.mimetype);
      cb(ok ? null : new Error('ONLY_IMAGES'), ok);
    }
  });

  router.post('/upload/category-icon', categoryIconUpload.single('icon'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ ok: false, error: 'ICON_REQUIRED' });
      await helpers.ensureWebpVariant(file.path || path.join(__dirname, '..', '..', 'static', 'uploads', 'categories', file.filename));
      const url = `/static/uploads/categories/${file.filename.replace(/\.(jpe?g|png|gif)$/i, '.webp')}`;
      res.json({ ok: true, url });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'UPLOAD_ERROR' });
    }
  });

  // ------------------------------
  // Categories: /api/prod_categories
  // ------------------------------
  router.post('/admin/catalog/product-targets', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      if (!(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      const rawCategoryIds = Array.isArray(req.body?.category_ids) ? req.body.category_ids : [];
      const categoryIds = [...new Set(rawCategoryIds
        .map(Number)
        .filter((id) => Number.isFinite(id) && id > 0))];
      if (categoryIds.length > 100) {
        return res.status(400).json({ ok: false, error: 'TOO_MANY_CATEGORIES' });
      }

      let rows;
      if (categoryIds.length) {
        [rows] = await db.query(
          `SELECT DISTINCT p.id
           FROM prod_products p
           JOIN prod_product_categories pc
             ON pc.tenant_id=p.tenant_id AND pc.product_id=p.id
           WHERE p.tenant_id=?
             AND pc.category_id IN (?)
           ORDER BY p.id ASC`,
          [tenantId, categoryIds]
        );
      } else {
        [rows] = await db.query(
          `SELECT p.id
           FROM prod_products p
           WHERE p.tenant_id=?
           ORDER BY p.id ASC`,
          [tenantId]
        );
      }
      const productIds = (Array.isArray(rows) ? rows : [])
        .map((row) => Number(row?.id || 0))
        .filter((id) => id > 0);
      let categoryProductIds;
      if (req.body?.include_category_membership === true) {
        const [links] = await db.query('SELECT category_id,product_id FROM prod_product_categories WHERE tenant_id=?', [tenantId]);
        categoryProductIds = {};
        for (const link of links) (categoryProductIds[link.category_id] ||= []).push(Number(link.product_id));
      }
      return res.json({
        ok: true,
        data: {
          category_product_ids: categoryProductIds,
          product_ids: productIds,
          total: productIds.length,
          tenant_id: tenantId,
          store_id: storeId,
          generated_at: new Date().toISOString(),
        },
      });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/catalog/product-summaries', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      if (!(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = [...new Set(rawIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
      if (!ids.length) return res.json({ ok: true, data: [] });
      if (ids.length > 100) return res.status(400).json({ ok: false, error: 'TOO_MANY' });
      const [rows] = await db.query(
        `SELECT id, name, price, old_price, unit_id, base_unit_id, base_qty, photos_json, is_active
         FROM prod_products
         WHERE tenant_id=? AND id IN (?)`,
        [tenantId, ids]
      );
      const data = (Array.isArray(rows) ? rows : []).map((row) => ({
        ...row,
        photos: helpers.safeJsonArray(row.photos_json),
      }));
      return res.json({ ok: true, data });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/catalog/storefront/prepare', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req), storeId = helpers.getStoreId(req);
      if (!(await hasCatalogStoreScope(tenantId, storeId))) return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      const catalog = await productPassportSnapshots.queueCatalogBuild({ tenantId, storeId, wait: true });
      res.set('Cache-Control', 'no-store');
      return res.json({ ok: true, catalog_id: catalog.id, revision: catalog.source_revision, counts: catalog.payload.counts });
    } catch (error) {
      console.error('Storefront catalog preparation failed:', error);
      return res.status(error.httpStatus || 500).json({ ok: false, error: error.code || error.message || 'CATALOG_PREPARATION_FAILED' });
    }
  });

  router.post('/admin/catalog/product-passports/status', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      if (!(await hasCatalogStoreScope(tenantId, storeId))) return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      let ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number)
        .filter(id => Number.isSafeInteger(id) && id > 0))];
      if (req.body?.catalog === true) {
        const [products] = await db.query('SELECT id FROM prod_products WHERE tenant_id=? AND is_active=1 AND site_visibility=1 ORDER BY id', [tenantId]);
        ids = products.map(product => Number(product.id));
      } else if (ids.length > 100) return res.status(400).json({ ok: false, error: 'TOO_MANY' });
      const { catalog, readyRevisions, errors } = await readPublishedProductRevisions(tenantId, storeId, ids);
      let publication;
      if (req.body.publication === true) {
        const missingIds = ids.filter(id => !readyRevisions[id] && !errors[id]);
        if (missingIds.length) {
          const [visible] = await db.query(
            'SELECT id FROM prod_products WHERE tenant_id=? AND id IN (?) AND is_active=1 AND site_visibility=1',
            [tenantId, missingIds]);
          for (const row of visible) errors[row.id] = 'PRODUCT_PASSPORT_NOT_PUBLISHED';
        }
        const [[job]] = await db.query(`SELECT source_revision,status,last_error FROM storefront_catalog_snapshots
          WHERE tenant_id=? AND store_id=? AND entity_type='catalog' AND entity_id=0 AND record_slot IS NOT NULL ORDER BY record_slot LIMIT 1`, [tenantId, storeId]);
        const [[hold]] = await db.query(`SELECT s.entity_id, p.name,
            (s.last_error='SAVE_INTERRUPTED' AND (s.build_started_at IS NULL OR s.build_started_at < CURRENT_TIMESTAMP - INTERVAL 5 MINUTE)) AS interrupted
          FROM storefront_catalog_snapshots s
          LEFT JOIN prod_products p ON p.tenant_id=s.tenant_id AND p.id=s.entity_id
          WHERE s.tenant_id=? AND s.store_id=? AND s.entity_type='product' AND s.status='building'
            AND JSON_EXTRACT(s.dependency_refs_json,'$.save_pending')=true
          ORDER BY s.build_started_at LIMIT 1`, [tenantId, storeId]);
        publication = { published_revision: catalog?.source_revision || '0',
          blocked_by: hold ? { id: Number(hold.entity_id), name: hold.name, interrupted: Number(hold.interrupted) === 1 } : null,
          revision: String(job?.source_revision || '0'), status: job?.status || 'missing', error: job?.last_error || null };
      }
      res.set('Cache-Control', 'no-store');
      return res.json({ ok: true, product_ids: ids, ready_ids: Object.keys(readyRevisions).map(Number), ready_revisions: readyRevisions, errors,
        catalog_revision: catalog?.source_revision || '0',
        schema_version: productPassportSnapshots.schemaVersion, tenant_id: tenantId, store_id: storeId, ...(publication ? { publication } : {}) });
    } catch (error) {
      console.error('Product passport status failed:', error);
      return res.status(500).json({ ok: false, error: 'PASSPORT_STATUS_FAILED' });
    }
  });

  router.post('/admin/catalog/product-passports/prepare', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      if (!(await hasCatalogStoreScope(tenantId, storeId))) return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number)
        .filter(id => Number.isSafeInteger(id) && id > 0))];
      if (!ids.length || ids.length > 100) return res.status(400).json({ ok: false, error: ids.length ? 'TOO_MANY' : 'EMPTY_SELECTION' });
      const [rows] = await db.query('SELECT id,is_active,site_visibility FROM prod_products WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
      const eligibleIds = rows.filter(row => Number(row.is_active) === 1 && Number(row.site_visibility) === 1).map(row => Number(row.id));
      const skippedIds = rows.filter(row => !eligibleIds.includes(Number(row.id))).map(row => Number(row.id));
      const errors = {};
      ids.filter(id => !rows.some(row => Number(row.id) === id)).forEach(id => { errors[id] = 'PRODUCT_NOT_FOUND'; });
      let confirmation;
      try {
        confirmation = await prepareStorefrontProductPassports(tenantId, storeId, eligibleIds, { saveKey: catalogSaveKey(req) });
      } catch (error) {
        console.error('Selected product passport build failed:', error);
        confirmation = await prepareStorefrontProductPassports(tenantId, storeId, eligibleIds, { buildMissing: false });
        eligibleIds.filter(id => !confirmation.ready_ids.includes(id)).forEach(id => {
          errors[id] = String(error.code || error.message || 'PASSPORT_PREPARATION_FAILED').slice(0, 1000);
        });
      }
      const known = req.body?.known_revisions && typeof req.body.known_revisions === 'object' ? req.body.known_revisions : {};
      const changedIds = confirmation.ready_ids.filter(id => known[id] !== confirmation.ready_revisions[id]);
      let data = {};
      if (changedIds.length) {
        try {
          const editorPayload = await buildEditorProductPassports(tenantId, storeId, changedIds, confirmation, true);
          data = editorPayload.data;
        } catch (error) {
          console.error('Prepared editor passport build failed:', error);
          changedIds.forEach(id => { errors[id] = String(error.code || error.message || 'EDITOR_PASSPORT_PREPARATION_FAILED').slice(0, 1000); });
        }
      }
      queueRelatedProductPassports(tenantId, storeId, confirmation.ready_ids);
      res.set('Cache-Control', 'no-store');
      return res.json({ ok: true, ...confirmation, data, skipped_ids: skippedIds, errors,
        prepared: confirmation.ready_ids.length, prepared_selected: confirmation.ready_ids.length, selected: ids.length });
    } catch (error) {
      console.error('Product passport preparation failed:', error);
      return res.status(500).json({ ok: false, error: 'PASSPORT_PREPARATION_FAILED', message: String(error?.message || error).slice(0, 1000) });
    }
  });

  router.post('/admin/catalog/product-passports', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      if (!(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = [...new Set(rawIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
      if (!ids.length) return res.json({ ok: true, data: {}, versions: {} });
      if (ids.length > 100) return res.status(400).json({ ok: false, error: 'TOO_MANY' });
      if (typeof buildAdminFullProductPassports !== 'function') {
        return res.status(503).json({ ok: false, error: 'PASSPORT_BUILDER_UNAVAILABLE' });
      }
      const prepare = req.body?.prepare_storefront === true;
      const confirmation = await prepareStorefrontProductPassports(tenantId, storeId, ids, {
        buildMissing: prepare, waitForCatalog: false, saveKey: prepare ? catalogSaveKey(req) : null,
      });
      const payload = await buildEditorProductPassports(tenantId, storeId, ids, confirmation);
      if (prepare) queueRelatedProductPassports(tenantId, storeId, confirmation.ready_ids);
      res.set('Cache-Control', 'no-store');
      return res.json(payload);
    } catch (e) {
      console.error(e);
      return res.status(e?.code === 'TOO_MANY' ? 400 : 500).json({
        ok: false,
        error: e?.code === 'TOO_MANY' ? 'TOO_MANY' : 'DB_ERROR',
      });
    }
  });

  router.get('/admin/catalog/combos', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const requestedIds = [...new Set(String(req.query.ids || '').split(',')
        .map((value) => Number(value)).filter((id) => Number.isInteger(id) && id > 0))];
      const requestedBlockIds = [...new Set(String(req.query.block_ids || '').split(',')
        .map((value) => Number(value)).filter((id) => Number.isInteger(id) && id > 0))];
      const categoryCodes = [...new Set(String(req.query.category_codes || '').split(',')
        .map((value) => value.trim()).filter(Boolean))];
      if (requestedIds.length > 100) return res.status(400).json({ ok: false, error: 'TOO_MANY_IDS' });
      if (requestedBlockIds.length > 100) return res.status(400).json({ ok: false, error: 'TOO_MANY_BLOCK_IDS' });
      if (categoryCodes.length > 100) return res.status(400).json({ ok: false, error: 'TOO_MANY_CATEGORY_CODES' });
      const filterSql = requestedIds.length
        ? ` AND c.id IN (${requestedIds.map(() => '?').join(',')})`
        : (requestedBlockIds.length
          ? ` AND EXISTS (SELECT 1 FROM prod_combo_set_blocks requested_sb WHERE requested_sb.tenant_id=c.tenant_id AND requested_sb.combo_id=c.id AND requested_sb.block_id IN (${requestedBlockIds.map(() => '?').join(',')}))`
          : (categoryCodes.length ? ` AND c.category_code IN (${categoryCodes.map(() => '?').join(',')})` : ''));
      const [combos] = await db.query(
        `SELECT c.id, c.tenant_id, c.title, c.description, c.discount_percent, c.category_code,
                c.image_url, c.is_active, c.sale_mode, c.preorder_settings_json, c.sort_order, c.created_at, c.updated_at
           FROM prod_combos c
          WHERE c.tenant_id=?${filterSql}
          ORDER BY c.sort_order ASC, c.id ASC`,
        [tenantId, ...(requestedIds.length ? requestedIds : (requestedBlockIds.length ? requestedBlockIds : categoryCodes))]
      );
      const comboIds = combos.map((row) => Number(row.id)).filter((id) => id > 0);
      let relations = [];
      if (comboIds.length) {
        const comboPlaceholders = comboIds.map(() => '?').join(',');
        [relations] = await db.query(
          `SELECT sb.id, sb.combo_id, sb.block_id, sb.sort_order
             FROM prod_combo_set_blocks sb
            WHERE sb.tenant_id=? AND sb.combo_id IN (${comboPlaceholders})
            ORDER BY sb.combo_id ASC, sb.sort_order ASC, sb.id ASC`,
          [tenantId, ...comboIds]
        );
      }
      let blockIds = [...new Set(relations.map((row) => Number(row.block_id)).filter((id) => id > 0))];
      blockIds.push(...requestedBlockIds);
      blockIds = [...new Set(blockIds)];
      if (!requestedIds.length && !requestedBlockIds.length && !categoryCodes.length) {
        const [allBlockIds] = await db.query('SELECT id FROM prod_combo_blocks WHERE tenant_id=?', [tenantId]);
        blockIds = allBlockIds.map((row) => Number(row.id)).filter((id) => id > 0);
      }
      let blocks = [];
      let blockProducts = [];
      if (blockIds.length) {
        const blockPlaceholders = blockIds.map(() => '?').join(',');
        [blocks] = await db.query(
          `SELECT id, title, sort_order, min_select, max_select, created_at, updated_at
             FROM prod_combo_blocks
            WHERE tenant_id=? AND id IN (${blockPlaceholders})`,
          [tenantId, ...blockIds]
        );
        [blockProducts] = await db.query(
          `SELECT id, block_id, product_id, sort_order, is_default, configuration_json
             FROM prod_combo_block_products
            WHERE tenant_id=? AND block_id IN (${blockPlaceholders})
            ORDER BY block_id ASC, sort_order ASC, id ASC`,
          [tenantId, ...blockIds]
        );
      }
      const productsByBlockId = new Map();
      blockProducts.forEach((row) => {
        const blockId = Number(row.block_id);
        if (!productsByBlockId.has(blockId)) productsByBlockId.set(blockId, []);
        productsByBlockId.get(blockId).push(row);
      });
      const blockById = new Map(blocks.map((row) => [Number(row.id), {
        ...row,
        products: productsByBlockId.get(Number(row.id)) || [],
      }]));
      const relationsByComboId = new Map();
      relations.forEach((row) => {
        const comboId = Number(row.combo_id);
        if (!relationsByComboId.has(comboId)) relationsByComboId.set(comboId, []);
        relationsByComboId.get(comboId).push(row);
      });
      res.json({
        ok: true,
        blocks: [...blockById.values()],
        data: combos.map((combo) => {
          const comboRelations = relationsByComboId.get(Number(combo.id)) || [];
          return {
            combo,
            relations: comboRelations,
            blocks: comboRelations.map((relation) => blockById.get(Number(relation.block_id))).filter(Boolean),
          };
        }),
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/catalog/manifest', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = Number(req.query?.store_id || helpers.getStoreId(req));
      if (!(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      const revision = await catalogSync.getManifest({ db, tenantId, storeId });
      return res.json({ ok: true, data: { revision, tenant_id: tenantId, store_id: storeId } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/catalog/changes', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = Number(req.query?.store_id || helpers.getStoreId(req));
      if (!(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      const page = await catalogSync.getChanges({
        db, tenantId, storeId, since: req.query?.since, limit: req.query?.limit,
      });
      const coalesced = new Map();
      page.changes.forEach((change) => {
        coalesced.set(`${change.entity_type}:${change.entity_id ?? 'all'}`, change);
      });
      return res.json({ ok: true, data: {
        from_revision: catalogSync.revision(req.query?.since),
        to_revision: page.next_revision,
        changes: [...coalesced.values()],
        has_more: page.has_more,
        next_revision: page.next_revision,
        reset_required: page.reset_required === true,
      } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/catalog/stream', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const storeId = Number(req.query?.store_id || 0);
    let currentRevision;
    try {
      if (!(storeId > 0) || !(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      currentRevision = await catalogSync.getManifest({ db, tenantId, storeId });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    let streamWrites = Promise.resolve();
    const write = (event, data) => {
      streamWrites = streamWrites.then(async () => {
        if (res.destroyed || res.writableEnded) return;
        if (!await isUserSessionActive(req.user)) return res.end();
        if (res.destroyed || res.writableEnded) return;
        res.write(`event: ${event}\n`);
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      }).catch((error) => { console.error('CATALOG_STREAM_SESSION_FAILED:', error.code || error.name); res.end(); });
    };
    write('snapshot', { revision: currentRevision });
    const unsubscribe = catalogSync.subscribe(tenantId, storeId, (change) => write('change', change));
    const unsubscribePublication = ordersEvents?.subscribe?.(tenantId, storeId, (event) => {
      if (event.event === 'catalog.published') write('published', event.data);
    });
    const keepalive = setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(': keepalive\n\n'); }, 25000);
    const cleanup = () => { clearInterval(keepalive); unsubscribe(); unsubscribePublication?.(); };
    req.once('close', cleanup);
    req.once('aborted', cleanup);
    res.once('close', cleanup);
  });

  router.get('/prod_categories', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const rows = await helpers.ensureDefaultCategories(db, tenantId);
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // New-order lightweight data manifest
  // GET /api/new-order/manifest
  // ------------------------------
  router.get('/new-order/manifest', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const cacheKey = makeAdminCacheKey("new-order-manifest", { tenantId, storeId });
      const { payload, cacheState } = await loadAdminCachedPayload(
        cacheKey,
        ADMIN_CACHE_TTL_MS.newOrderManifest,
        async () => {
          const [
            categoriesStamp,
            checkoutBlocksStamp,
            checkoutBlockCategoriesStamp,
            productsStamp,
            productCategoriesStamp,
            inventoryState,
            variantsAssignmentsStamp,
            variantGroupsStamp,
            variantDiscountTiersStamp,
            variantValueExclusionsStamp,
            ingredientsStamp,
            optionAssignmentsStamp,
            optionGroupsStamp,
            optionItemsStamp,
            optionItemExclusionsStamp,
            optionItemSettingsStamp,
            combosStamp,
            comboSetBlocksStamp,
            comboBlocksStamp,
            comboBlockProductsStamp,
            discountsStamp,
            discountProductsStamp,
            unitConversionsStamp,
            tenantStamp,
            storesStamp,
            orderPaymentsStamp,
            orderDeliveryStamp,
            orderTimeOptionsStamp,
            checkoutEnabled,
          ] = await Promise.all([
            readTableStamp("prod_categories", "tenant_id=?", [tenantId]),
            readTableStamp("prod_checkout_constructor_blocks", "tenant_id=?", [tenantId]),
            readTableStamp("prod_checkout_constructor_block_categories", "tenant_id=?", [tenantId]),
            readTableStamp("prod_products", "tenant_id=?", [tenantId]),
            readTableStamp("prod_product_categories", "tenant_id=?", [tenantId]),
            readNewOrderInventory(tenantId, storeId),
            readTableStamp("prod_variant_assignments", "tenant_id=?", [tenantId]),
            readTableStamp("prod_variant_groups", "tenant_id=?", [tenantId]),
            readTableStamp("prod_variant_discount_tiers", "tenant_id=?", [tenantId]),
            readTableStamp("prod_variant_value_exclusions", "tenant_id=?", [tenantId]),
            readTableStamp("prod_product_ingredients", "tenant_id=?", [tenantId]),
            readTableStamp("prod_option_assignments", "tenant_id=?", [tenantId]),
            readTableStamp("prod_option_groups", "tenant_id=?", [tenantId]),
            readTableStamp("prod_option_items", "tenant_id=?", [tenantId]),
            readTableStamp("prod_option_item_exclusions", "tenant_id=?", [tenantId]),
            readTableStamp("prod_option_item_product_settings", "tenant_id=?", [tenantId]),
            readTableStamp("prod_combos", "tenant_id=?", [tenantId]),
            readTableStamp("prod_combo_set_blocks", "tenant_id=?", [tenantId]),
            readTableStamp("prod_combo_blocks", "tenant_id=?", [tenantId]),
            readTableStamp("prod_combo_block_products", "tenant_id=?", [tenantId]),
            readTableStamp("mkt_discounts", "tenant_id=? AND store_id=?", [tenantId, storeId]),
            readTableStamp("mkt_discount_products", "tenant_id=?", [tenantId]),
            readTableStamp("prod_unit_conversions", "tenant_id=?", [tenantId]),
            readTableStamp("ten_tenants", "id=?", [tenantId]),
            readTableStamp("ten_stores", "tenant_id=?", [tenantId]),
            readTableStamp("order_payments", "tenant_id=?", [tenantId]),
            readTableStamp("order_delivery_types", "tenant_id=?", [tenantId]),
            readTableStamp("order_time_options", "tenant_id=?", [tenantId]),
            readCheckoutScreenEnabled(tenantId),
          ]);

          const domains = {
            categories: {
              token: makeStampToken([categoriesStamp]),
            },
            checkout: {
              token: makeStampToken([checkoutBlocksStamp, checkoutBlockCategoriesStamp, checkoutEnabled]),
            },
            products: {
              token: makeStampToken([
                productsStamp,
                productCategoriesStamp,
                variantsAssignmentsStamp,
                variantGroupsStamp,
                variantDiscountTiersStamp,
                variantValueExclusionsStamp,
                ingredientsStamp,
                optionAssignmentsStamp,
                optionGroupsStamp,
                optionItemsStamp,
                optionItemExclusionsStamp,
                optionItemSettingsStamp,
                combosStamp,
                comboSetBlocksStamp,
                comboBlocksStamp,
                comboBlockProductsStamp,
                discountsStamp,
                discountProductsStamp,
                unitConversionsStamp,
              ]),
            },
            inventory: {
              token: inventoryState.revision,
            },
            refs: {
              token: makeStampToken([
                tenantStamp,
                storesStamp,
                orderPaymentsStamp,
                orderDeliveryStamp,
                orderTimeOptionsStamp,
              ]),
            },
          };

          return {
            ok: true,
            data: {
              generated_at: Date.now(),
              catalog_revision: domains.products.token,
              inventory_revision: domains.inventory.token,
              domains,
            },
          };
        }
      );

      res.set("x-admin-cache", cacheState);
      return res.json(payload);
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  router.get('/new-order/inventory', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const inventory = await readNewOrderInventory(tenantId, storeId);
      return res.json({ ok: true, data: { revision: inventory.revision, items: inventory.items } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Checkout constructor draft (tenant-level)
  // GET /api/checkout-constructor/draft
  // PUT /api/checkout-constructor/draft
  // ------------------------------
  let checkoutScreenEnabledColumnPromise = null;
  function ensureCheckoutScreenEnabledColumn() {
    if (!checkoutScreenEnabledColumnPromise) {
      checkoutScreenEnabledColumnPromise = (async () => {
        const [columns] = await db.query("SHOW COLUMNS FROM ten_tenants LIKE 'new_order_checkout_enabled'");
        if (!columns.length) {
          try {
            await db.query('ALTER TABLE ten_tenants ADD COLUMN new_order_checkout_enabled TINYINT(1) NOT NULL DEFAULT 1');
          } catch (error) {
            if (error.code !== 'ER_DUP_FIELDNAME') throw error;
          }
        }
      })().catch(error => { checkoutScreenEnabledColumnPromise = null; throw error; });
    }
    return checkoutScreenEnabledColumnPromise;
  }

  async function readCheckoutScreenEnabled(tenantId) {
    await ensureCheckoutScreenEnabledColumn();
    const [rows] = await db.query('SELECT new_order_checkout_enabled FROM ten_tenants WHERE id=?', [tenantId]);
    if (!rows.length) throw new Error('TENANT_NOT_FOUND');
    return Number(rows[0].new_order_checkout_enabled) === 1;
  }

  router.get('/checkout-constructor/draft', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const cacheKey = makeAdminCacheKey("checkout-constructor-draft", { tenantId });
      const { payload, cacheState } = await loadAdminCachedPayload(
        cacheKey,
        ADMIN_CACHE_TTL_MS.checkoutConstructorDraft,
        async () => {
          const [blocksRows] = await db.query(
            `SELECT id, title, require_all, sort_order
             FROM prod_checkout_constructor_blocks
             WHERE tenant_id=? AND is_active=1
             ORDER BY sort_order ASC, id ASC`,
            [tenantId]
          );

          const blockIds = blocksRows.map((r) => Number(r.id)).filter((id) => Number.isFinite(id) && id > 0);
          let categoriesRows = [];
          if (blockIds.length) {
            const [catRows] = await db.query(
              `SELECT block_id, category_id, sort_order
               FROM prod_checkout_constructor_block_categories
               WHERE tenant_id=? AND block_id IN (?)
               ORDER BY sort_order ASC, id ASC`,
              [tenantId, blockIds]
            );
            categoriesRows = Array.isArray(catRows) ? catRows : [];
          }

          const categoriesByBlock = new Map();
          categoriesRows.forEach((row) => {
            const blockId = Number(row.block_id || 0);
            const categoryId = Number(row.category_id || 0);
            if (!(blockId > 0) || !(categoryId > 0)) return;
            if (!categoriesByBlock.has(blockId)) categoriesByBlock.set(blockId, []);
            categoriesByBlock.get(blockId).push(categoryId);
          });

          const blocks = blocksRows.map((row) => {
            const id = Number(row.id || 0);
            return {
              id,
              title: String(row.title || ''),
              requireAll: Number(row.require_all || 0) !== 0,
              categoryIds: categoriesByBlock.get(id) || [],
            };
          });
          const enabled = await readCheckoutScreenEnabled(tenantId);
          return { ok: true, data: { blocks, enabled } };
        }
      );
      res.set("x-admin-cache", cacheState);
      res.json(payload);
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.put('/checkout-constructor/draft', async (req, res) => {
    const conn = await db.getConnection();
    try {
      const tenantId = helpers.getTenantId(req);
      if (req.body?.enabled !== undefined && typeof req.body.enabled !== 'boolean') {
        return res.status(400).json({ ok: false, error: 'INVALID_CHECKOUT_ENABLED' });
      }
      await ensureCheckoutScreenEnabledColumn();
      const inputBlocks = Array.isArray(req.body?.blocks) ? req.body.blocks : [];
      const normalizedBlocks = inputBlocks
        .map((block, index) => {
          const rawCategoryIds = Array.isArray(block?.categoryIds) ? block.categoryIds : [];
          const categoryIds = [...new Set(
            rawCategoryIds
              .map((id) => Number(id))
              .filter((id) => Number.isFinite(id) && id > 0)
          )];
          if (!categoryIds.length) return null;
          return {
            title: String(block?.title || '').trim().slice(0, 120),
            requireAll: block?.requireAll == null ? true : !!block.requireAll,
            sortOrder: Number.isFinite(Number(block?.sortOrder)) ? Number(block.sortOrder) : (index + 1) * 10,
            categoryIds,
          };
        })
        .filter(Boolean);

      await conn.beginTransaction();

      if (typeof req.body?.enabled === 'boolean') {
        await conn.query('UPDATE ten_tenants SET new_order_checkout_enabled=? WHERE id=?', [req.body.enabled ? 1 : 0, tenantId]);
      }

      await conn.query('DELETE FROM prod_checkout_constructor_block_categories WHERE tenant_id=?', [tenantId]);
      await conn.query('DELETE FROM prod_checkout_constructor_blocks WHERE tenant_id=?', [tenantId]);

      if (normalizedBlocks.length) {
        const allCategoryIds = [...new Set(normalizedBlocks.flatMap((b) => b.categoryIds))];
        const [allowedRows] = await conn.query(
          'SELECT id FROM prod_categories WHERE tenant_id=? AND id IN (?)',
          [tenantId, allCategoryIds]
        );
        const allowed = new Set((Array.isArray(allowedRows) ? allowedRows : []).map((r) => Number(r.id || 0)));

        for (let i = 0; i < normalizedBlocks.length; i += 1) {
          const block = normalizedBlocks[i];
          const sortOrder = Number.isFinite(Number(block.sortOrder)) ? Number(block.sortOrder) : (i + 1) * 10;
          const [insertBlock] = await conn.query(
            `INSERT INTO prod_checkout_constructor_blocks (tenant_id, title, require_all, sort_order, is_active)
             VALUES (?, ?, ?, ?, 1)`,
            [tenantId, block.title || null, block.requireAll ? 1 : 0, sortOrder]
          );
          const blockId = Number(insertBlock.insertId || 0);
          const filteredCategoryIds = block.categoryIds.filter((id) => allowed.has(Number(id)));
          for (let j = 0; j < filteredCategoryIds.length; j += 1) {
            const categoryId = Number(filteredCategoryIds[j]);
            await conn.query(
              `INSERT INTO prod_checkout_constructor_block_categories (tenant_id, block_id, category_id, sort_order)
               VALUES (?, ?, ?, ?)`,
              [tenantId, blockId, categoryId, (j + 1) * 10]
            );
          }
        }
      }

      await conn.commit();
      invalidateAdminCacheByPrefix("checkout-constructor-draft::");
      invalidateAdminCacheByPrefix("new-order-bootstrap::");
      invalidateAdminCacheByPrefix("new-order-manifest::");
      res.json({ ok: true });
    } catch (e) {
      try { await conn.rollback(); } catch {}
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.post('/prod_categories', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);

      const title = helpers.strOrNull(req.body.title);
      if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });

      const code = helpers.strOrNull(req.body.code) || helpers.makeCodeFromTitle(title);
      const icon = helpers.strOrNull(req.body.icon);
      const parentId = helpers.numOrNull(req.body.parent_id);

      if (parentId != null) {
        const [parentRows] = await db.query(
          `SELECT id
           FROM prod_categories
           WHERE tenant_id=? AND id=? AND parent_id IS NULL AND code<>'all'
           LIMIT 1`,
          [tenantId, parentId]
        );
        if (!parentRows.length) {
          return res.status(400).json({ ok: false, error: 'BAD_PARENT_CATEGORY' });
        }
      }

      const site_visibility = helpers.toBool(req.body.site_visibility, true) ? 1 : 0;
      const is_active = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const cart_visibility = helpers.toBool(req.body.cart_visibility, false) ? 1 : 0;
      const checkout_visibility = helpers.toBool(req.body.checkout_visibility, true) ? 1 : 0;
      const favoritesDisabled = req.body.favorites_disabled == null ? null : (helpers.toBool(req.body.favorites_disabled, false) ? 1 : 0);
      const standaloneDisabled = req.body.standalone_purchase_disabled == null ? null : (helpers.toBool(req.body.standalone_purchase_disabled, false) ? 1 : 0);
      const hasCheckoutVisibilityColumn = await ensureCategoryCheckoutVisibilityColumnKnown();

      const sort_order =
        helpers.numOrNull(req.body.sort_order) ??
        (await helpers.nextSortOrderForCategories(db, tenantId, 10, parentId));

      const [result] = hasCheckoutVisibilityColumn
        ? await db.query(
          'INSERT INTO prod_categories (tenant_id, parent_id, code, title, icon, site_visibility, is_active, cart_visibility, checkout_visibility, sort_order, favorites_disabled, standalone_purchase_disabled) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          [tenantId, parentId, code, title, icon, site_visibility, is_active, cart_visibility, checkout_visibility, sort_order, favoritesDisabled ?? 0, standaloneDisabled ?? 0]
        )
        : await db.query(
          'INSERT INTO prod_categories (tenant_id, parent_id, code, title, icon, site_visibility, is_active, cart_visibility, sort_order, favorites_disabled, standalone_purchase_disabled) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          [tenantId, parentId, code, title, icon, site_visibility, is_active, cart_visibility, sort_order, favoritesDisabled ?? 0, standaloneDisabled ?? 0]
        );

      res.json({ ok: true, id: result.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.put('/prod_categories/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const title = helpers.strOrNull(req.body.title);
      if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });

      const code = helpers.strOrNull(req.body.code) || helpers.makeCodeFromTitle(title);
      const icon = helpers.strOrNull(req.body.icon);
      const site_visibility = helpers.toBool(req.body.site_visibility, true) ? 1 : 0;
      const is_active = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const cart_visibility = helpers.toBool(req.body.cart_visibility, false) ? 1 : 0;
      const checkout_visibility = helpers.toBool(req.body.checkout_visibility, true) ? 1 : 0;
      const sort_order = helpers.numOrNull(req.body.sort_order);
      const favoritesDisabled = req.body.favorites_disabled == null ? null : (helpers.toBool(req.body.favorites_disabled, false) ? 1 : 0);
      const standaloneDisabled = req.body.standalone_purchase_disabled == null ? null : (helpers.toBool(req.body.standalone_purchase_disabled, false) ? 1 : 0);
      const hasCheckoutVisibilityColumn = await ensureCategoryCheckoutVisibilityColumnKnown();

      if (hasCheckoutVisibilityColumn) {
        await db.query(
          `UPDATE prod_categories
           SET code=?, title=?, icon=?, site_visibility=?, is_active=?, cart_visibility=?, checkout_visibility=?, sort_order=COALESCE(?, sort_order), favorites_disabled=COALESCE(?, favorites_disabled), standalone_purchase_disabled=COALESCE(?, standalone_purchase_disabled)
           WHERE tenant_id=? AND id=?`,
          [code, title, icon, site_visibility, is_active, cart_visibility, checkout_visibility, sort_order, favoritesDisabled, standaloneDisabled, tenantId, id]
        );
      } else {
        await db.query(
          `UPDATE prod_categories
           SET code=?, title=?, icon=?, site_visibility=?, is_active=?, cart_visibility=?, sort_order=COALESCE(?, sort_order), favorites_disabled=COALESCE(?, favorites_disabled), standalone_purchase_disabled=COALESCE(?, standalone_purchase_disabled)
           WHERE tenant_id=? AND id=?`,
          [code, title, icon, site_visibility, is_active, cart_visibility, sort_order, favoritesDisabled, standaloneDisabled, tenantId, id]
        );
      }

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/prod_categories/:id', async (req, res) => {
    const conn = await db.getConnection();
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        conn.release();
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      const [rows] = await conn.query(
        'SELECT id, parent_id FROM prod_categories WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      const category = rows[0];
      if (!category) {
        conn.release();
        return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      }
      if (category.parent_id == null) {
        conn.release();
        return res.status(400).json({ ok: false, error: 'ROOT_CATEGORY_DELETE_FORBIDDEN' });
      }

      await conn.beginTransaction();
      await conn.query('DELETE FROM prod_product_categories WHERE tenant_id=? AND category_id=?', [tenantId, id]);
      await conn.query('DELETE FROM prod_checkout_constructor_block_categories WHERE tenant_id=? AND category_id=?', [tenantId, id]);
      await conn.query('DELETE FROM prod_categories WHERE tenant_id=? AND id=?', [tenantId, id]);
      await conn.commit();
      conn.release();
      res.json({ ok: true });
    } catch (e) {
      try { await conn.rollback(); } catch {}
      conn.release();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Products that use a given product as ingredient (for "Пересчитать в составе")
  // GET /api/admin/products/used-as-ingredient/:ingredientId
  // ------------------------------
  router.get('/admin/products/used-as-ingredient/:ingredientId', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const ingredientId = Number(req.params.ingredientId);
      if (!Number.isFinite(ingredientId) || ingredientId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_INGREDIENT_ID' });
      }
      const [rows] = await db.query(
        `SELECT DISTINCT product_id
         FROM prod_product_ingredients
         WHERE tenant_id=? AND ingredient_id=?
         ORDER BY product_id ASC`,
        [tenantId, ingredientId]
      );
      const product_ids = rows.map((r) => Number(r.product_id)).filter((id) => Number.isFinite(id));
      res.json({ ok: true, product_ids });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // POST /api/admin/products/:id/generate-composition
  router.post('/admin/products/:id/generate-composition', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      const [productRows] = await db.query(
        `SELECT id FROM prod_products WHERE tenant_id=? AND id=? LIMIT 1`,
        [tenantId, productId]
      );
      if (!productRows.length) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      }

      const items = await collectGeneratedCompositionItems(tenantId, productId);
      if (!items.length) {
        return res.status(400).json({ ok: false, error: 'NO_INGREDIENTS' });
      }

      const clientComposition = items.join(', ');
      if (req.body?.preview !== true) {
        await db.query(
          `UPDATE prod_products SET client_composition=? WHERE tenant_id=? AND id=?`,
          [clientComposition, tenantId, productId]
        );
      }

      res.json({
        ok: true,
        data: {
          client_composition: clientComposition,
          items,
        },
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/products/recalculate-dependents', async (req, res) => {
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const normalized = items
        .map((item) => ({
          product_id: Number(item?.product_id),
          depth: Number(item?.depth || 0),
          fields: item?.fields && typeof item.fields === "object" ? item.fields : {},
          calculated: item?.calculated && typeof item.calculated === "object" ? item.calculated : null,
          sources: item?.sources && typeof item.sources === "object" ? item.sources : {},
          price_source_edited: item?.price_source_edited === true,
        }))
        .filter((item) => Number.isFinite(item.product_id) && item.product_id > 0)
        .sort((a, b) => a.depth - b.depth);
      const updatedIds = [];
      const visited = new Set();
      for (const item of normalized) {
        if (visited.has(item.product_id)) continue;
        visited.add(item.product_id);
        const fields = item.fields || {};
        const updates = [];
        const params = [];
        if (fields.cost_price || fields.price) {
          const provided = item.calculated && typeof item.calculated === "object" ? item.calculated : {};
          let totals = {
            cost_price: helpers.numOrNull(provided.cost_price),
            price: helpers.numOrNull(provided.price),
            old_price: helpers.numOrNull(provided.old_price),
            margin_percent: helpers.numOrNull(provided.margin_percent),
          };
          if ((fields.cost_price && totals.cost_price == null) || (fields.price && totals.price == null)) {
            const calculatedTotals = await calculateProductCompositionTotals(tenantId, item.product_id);
            totals = calculatedTotals || totals;
          }
          if (fields.cost_price && totals?.cost_price != null) {
            updates.push("cost_price=?", "cost_price_source=?");
            params.push(totals.cost_price, normalizeProductValueSource(item.sources?.cost_price));
          }
          if (fields.price && totals?.price != null) {
            updates.push("price=?", "price_source=?");
            params.push(totals.price, normalizeProductValueSource(item.sources?.price));
            if (item.price_source_edited) {
              const config = normalizeProductValueSource(item.sources?.price) === "auto"
                ? { mode: "auto", sources: ["composition"] } : { mode: "manual", sources: [] };
              updates.push("pricing_config_json=?");
              params.push(JSON.stringify(config));
            }
            updates.push("old_price=?");
            params.push(totals.old_price != null && totals.old_price > totals.price ? totals.old_price : null);
          }
          if (!item.price_source_edited && provided.saved_packaging != null) {
            const [[saved]] = await db.query('SELECT pricing_config_json FROM prod_products WHERE tenant_id=? AND id=?', [tenantId, item.product_id]);
            const raw = typeof saved?.pricing_config_json === 'string' ? JSON.parse(saved.pricing_config_json) : saved?.pricing_config_json;
            const config = normalizeProductPricingConfig({ ...raw, saved_packaging: provided.saved_packaging });
            if (!config) throw Object.assign(new Error('BAD_PRICING_CONFIG'), { status: 400 });
            updates.push('pricing_config_json=?');
            params.push(JSON.stringify(config));
          }
          if (totals?.margin_percent != null) {
            updates.push("margin_percent=?");
            params.push(totals.margin_percent);
          }
        }
        if (fields.composition) {
          const compositionItems = await collectGeneratedCompositionItems(tenantId, item.product_id);
          updates.push("client_composition=?");
          params.push(compositionItems.join(", "));
        }
        if (fields.nutrition) {
          const status = await getProductNutritionStatus(tenantId, item.product_id);
          const nutrition = status.nutrition_per_100g;
          updates.push("nutrition_protein_100g=?", "nutrition_fat_100g=?", "nutrition_carbs_100g=?");
          params.push(nutrition.protein, nutrition.fat, nutrition.carbs);
        }
        if (updates.length) {
          params.push(tenantId, item.product_id);
          await db.query(
            `UPDATE prod_products SET ${updates.join(", ")}, updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? AND id=?`,
            params
          );
        }
        if (fields.nutrition || updates.length) {
          updatedIds.push(item.product_id);
        }
      }
      const updatedRows = updatedIds.length
        ? await db.query(
            `SELECT id, name, price, old_price, promo_enabled, promo_title, promo_discount_percent, cost_price, margin_percent, price_source, cost_price_source,
                    client_composition, base_qty, base_qty_source, photos_json, is_active, site_visibility, fulfillment_mode,
                    pricing_config_json, nutrition_protein_100g, nutrition_fat_100g, nutrition_carbs_100g, updated_at
             FROM prod_products
             WHERE tenant_id=? AND id IN (${updatedIds.map(() => "?").join(",")})`,
            [tenantId, ...updatedIds]
          )
        : [[]];
      res.json({
        ok: true,
        updated_ids: updatedIds,
        products: (Array.isArray(updatedRows[0]) ? updatedRows[0] : []).map((row) => ({
          ...row,
          photos: (() => {
            try { const arr = JSON.parse(row.photos_json || "[]"); return Array.isArray(arr) ? arr : []; } catch { return []; }
          })(),
        })),
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/products/dependent-recalc-values', async (req, res) => {
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const ids = Array.isArray(req.body?.product_ids) ? req.body.product_ids : [];
      const productIds = Array.from(new Set(
        ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
      ));
      const items = [];
      for (let offset = 0; offset < productIds.length; offset += 8) {
        const batch = await Promise.all(productIds.slice(offset, offset + 8).map(async productId => {
          if (req.body.details_only === true) {
            const [nutrition, composition] = await Promise.all([
              getProductNutritionStatus(tenantId, productId),
              collectGeneratedCompositionItems(tenantId, productId),
            ]);
            return { product_id: productId, details: { nutrition: nutrition.nutrition_per_100g, composition: composition.join(", ") } };
          }
          const totals = await calculateProductCompositionTotals(tenantId, productId);
          return {
            product_id: productId,
            calculated: {
              cost_price: totals?.cost_price ?? null,
              price: totals?.price ?? null,
              old_price: totals?.old_price ?? null,
              margin_percent: totals?.margin_percent ?? null,
            },
          };
        }));
        items.push(...batch);
      }
      res.json({ ok: true, items });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/products/:id/dependent-recalc-preview', async (req, res) => {
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      res.json({ ok: true, items: await buildDependentProductsPreview(tenantId, id) });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // GET one product (for recalc: need base_unit_id, base_qty)
  router.get('/prod_products/:id', async (req, res) => {
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [rows] = await db.query(
        `SELECT p.id, p.name, p.sku, p.description_short, p.description, p.price, p.old_price,
                p.promo_enabled, p.promo_title, p.promo_discount_percent, p.cost_price,
                p.unit_id, p.base_unit_id, p.base_qty, p.price_source, p.cost_price_source, p.base_qty_source, p.margin_percent, p.photos_json, p.blocks_config_json, p.pricing_config_json, p.is_active, p.site_visibility,
                p.fulfillment_mode, p.sale_mode, p.preorder_settings_json,
                p.production_zone_id,
                p.nutrition_protein_100g, p.nutrition_fat_100g, p.nutrition_carbs_100g,
                p.client_composition, p.tech_process,
                p.show_description_short, p.show_description, p.show_client_composition, p.show_tech_process,
                EXISTS (SELECT 1 FROM prod_product_ingredients child_recipe
                  WHERE child_recipe.tenant_id=p.tenant_id AND child_recipe.product_id=p.id) AS has_composition,
                s.qty AS stock_qty
         FROM prod_products p
         LEFT JOIN prod_product_stocks s ON s.tenant_id=p.tenant_id AND s.store_id=? AND s.product_id=p.id
         WHERE p.tenant_id=? AND p.id=? LIMIT 1`,
        [storeId, tenantId, id]
      );
      if (!rows.length) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      const r = rows[0];
      r.photos = helpers.safeJsonArray(r.photos_json);
      decorateProductNutritionRow(r);
      const nutritionStatus = await getProductNutritionStatus(tenantId, id);
      r.nutrition_per_100g = nutritionStatus.nutrition_per_100g;
      r.nutrition_per_portion = nutritionStatus.nutrition_per_portion;
      r.nutrition_incomplete = nutritionStatus.nutrition_incomplete;
      r.nutrition_problems = nutritionStatus.nutrition_problems;
      const blocksConfigMap = await resolveProductBlocksConfigMap(tenantId, storeId, [r]);
      r.blocks_config = blocksConfigMap.get(Number(r.id)) || getDefaultProductBlocksConfig();
      res.json({ ok: true, data: r });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Product categories (chips)
  // GET /api/prod_products/:id/categories
  // ------------------------------
  router.get('/prod_products/:id/categories', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      const [rows] = await db.query(
        `SELECT c.id, c.code, c.title, c.icon
         FROM prod_product_categories pc
         JOIN prod_categories c
           ON c.tenant_id = pc.tenant_id AND c.id = pc.category_id
         WHERE pc.tenant_id=? AND pc.product_id=?
         ORDER BY c.sort_order ASC, c.id ASC`,
        [tenantId, productId]
      );

      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Product discounts
  // GET /api/prod_products/:id/discounts
  // ------------------------------
  router.get('/prod_products/:id/discounts', async (req, res) => {
    try {
      await ensureDiscountDeletedColumnsKnown();
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const productId = Number(req.params.id);
      
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      // Получаем категории товара
      const [productCategories] = await db.query(
        `SELECT category_id FROM prod_product_categories WHERE tenant_id = ? AND product_id = ?`,
        [tenantId, productId]
      );
      const categoryIds = productCategories.map(c => c.category_id);

      // Скидки привязанные напрямую к товару
      const [directDiscounts] = await db.query(
        `SELECT DISTINCT d.id, d.title, d.discount_type, d.discount_value, 
                d.apply_to, d.is_active, d.starts_at, d.ends_at,
                'direct' AS link_type
         FROM mkt_discounts d
         JOIN mkt_discount_products dp ON dp.discount_id = d.id AND dp.tenant_id = d.tenant_id
         WHERE d.tenant_id = ? AND d.store_id = ? AND d.is_deleted = 0 AND dp.product_id = ?`,
        [tenantId, storeId, productId]
      );

      // Скидки по категориям товара
      let categoryDiscounts = [];
      if (categoryIds.length > 0) {
        const [catDisc] = await db.query(
          `SELECT DISTINCT d.id, d.title, d.discount_type, d.discount_value,
                  d.apply_to, d.is_active, d.starts_at, d.ends_at,
                  'category' AS link_type, pc.title AS category_title
           FROM mkt_discounts d
           JOIN mkt_discount_products dp ON dp.discount_id = d.id AND dp.tenant_id = d.tenant_id
           JOIN prod_categories pc ON pc.id = dp.category_id AND pc.tenant_id = dp.tenant_id
           WHERE d.tenant_id = ? AND d.store_id = ? AND d.is_deleted = 0 AND dp.category_id IN (?)`,
          [tenantId, storeId, categoryIds]
        );
        categoryDiscounts = catDisc;
      }

      // Объединяем и убираем дубликаты
      const allDiscounts = [...directDiscounts];
      const existingIds = new Set(directDiscounts.map(d => d.id));
      
      for (const discount of categoryDiscounts) {
        if (!existingIds.has(discount.id)) {
          allDiscounts.push(discount);
          existingIds.add(discount.id);
        }
      }

      res.json({ ok: true, data: allDiscounts });
    } catch (e) {
      console.error('GET /api/prod_products/:id/discounts error:', e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Products: /api/prod_products
  // ------------------------------
  router.get('/prod_products', async (req, res) => {
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const allCategoryId = await helpers.getAllCategoryId(db, tenantId);
      const q = helpers.strOrNull(req.query.q);
      const hasSearch = Boolean(q);
      const listMode = helpers.toBool(req.query.list, false);
      // The admin list also filters saved rows locally by literal name/SKU substring.
      const searchSql = !hasSearch ? '' : listMode
        ? ' AND (LOCATE(CAST(? AS BINARY), CAST(LOWER(p.name) AS BINARY)) OR LOCATE(CAST(? AS BINARY), CAST(LOWER(p.sku) AS BINARY)))'
        : ' AND (p.name LIKE ? OR p.sku LIKE ?)';
      const searchParams = !hasSearch ? [] : listMode ? [q.toLowerCase(), q.toLowerCase()] : [`%${q}%`, `%${q}%`];

      const categoryId = Number(req.query.category_id || allCategoryId);
      if (!Number.isFinite(categoryId)) return res.status(400).json({ ok: false, error: 'BAD_CATEGORY_ID' });
      const paginationRequested = req.query.limit !== undefined || req.query.offset !== undefined;
      const listSelectFields = `
        p.id, p.tenant_id, p.name, p.sku, p.description_short, p.description,
        p.price, p.old_price, p.promo_enabled, p.promo_title, p.promo_discount_percent, p.cost_price,
        p.price_source, p.cost_price_source, p.base_qty_source, p.margin_percent,
        p.unit_id, p.base_unit_id, p.base_qty,
        p.photos_json, p.blocks_config_json, p.pricing_config_json,
        p.is_active, p.site_visibility,
        p.fulfillment_mode, p.sale_mode, p.preorder_settings_json,
        p.production_zone_id,
        p.nutrition_protein_100g, p.nutrition_fat_100g, p.nutrition_carbs_100g,
        p.client_composition, p.tech_process,
        p.show_description_short, p.show_description, p.show_client_composition, p.show_tech_process,
        p.created_at, p.updated_at
      `;
      const productSelectFields = listMode ? listSelectFields : 'p.*';
      let limit = null;
      let offset = 0;
      if (paginationRequested) {
        limit = Number(req.query.limit ?? 80);
        offset = Number(req.query.offset ?? 0);
        if (!Number.isFinite(limit) || limit <= 0) limit = 80;
        if (limit > 200) limit = 200;
        if (!Number.isFinite(offset) || offset < 0) offset = 0;
        limit = Math.trunc(limit);
        offset = Math.trunc(offset);
      }

      if (categoryId === allCategoryId) {
        const baseSql =
          `SELECT ${productSelectFields}, pc.sort_order AS link_sort_order, s.qty AS stock_qty
         FROM prod_products p
         LEFT JOIN prod_product_stocks s
           ON s.tenant_id = p.tenant_id AND s.store_id = ? AND s.product_id = p.id
         LEFT JOIN prod_product_categories pc
           ON pc.tenant_id = p.tenant_id AND pc.product_id = p.id AND pc.category_id = ?
         WHERE p.tenant_id=?${searchSql}
         ORDER BY COALESCE(pc.sort_order, 999999) ASC, p.id ASC`;
        const baseParams = [storeId, categoryId, tenantId, ...searchParams];
        const [rows] = paginationRequested
          ? await db.query(`${baseSql} LIMIT ? OFFSET ?`, [...baseParams, limit, offset])
          : await db.query(baseSql, baseParams);

        const missing = [];
        for (const r of rows) {
          r.photos = helpers.safeJsonArray(r.photos_json);
          decorateProductNutritionRow(r);
          if (r.link_sort_order == null) missing.push(r);
        }
        const blocksConfigMap = await resolveProductBlocksConfigMap(tenantId, storeId, rows);
        rows.forEach((r) => {
          r.blocks_config = blocksConfigMap.get(Number(r.id)) || getDefaultProductBlocksConfig();
        });

        if (missing.length) {
          let next = await helpers.nextSortOrderForCategory(db, tenantId, categoryId, 10);
          for (const r of missing) {
            await db.query(
              `INSERT INTO prod_product_categories (tenant_id, product_id, category_id, sort_order)
               VALUES (?,?,?,?)
               ON DUPLICATE KEY UPDATE sort_order=VALUES(sort_order)`,
              [tenantId, r.id, categoryId, next]
            );
            r.link_sort_order = next;
            next += 10;
          }
          rows.sort(
            (a, b) =>
              (a.link_sort_order ?? 999999) - (b.link_sort_order ?? 999999) ||
              a.id - b.id
          );
        }

        if (!paginationRequested) {
          return res.json({ ok: true, data: rows, category_id: categoryId });
        }

        const [[cntRow]] = await db.query(
          `SELECT COUNT(*) AS c
           FROM prod_products p
           WHERE p.tenant_id=?${searchSql}`,
          [tenantId, ...searchParams]
        );

        return res.json({
          ok: true,
          data: rows,
          category_id: categoryId,
          total: Number(cntRow?.c || 0),
          limit,
          offset,
        });
      }

      const [childRows] = await db.query(
        'SELECT id FROM prod_categories WHERE tenant_id=? AND parent_id=?',
        [tenantId, categoryId]
      );
      const matchedCategoryIds = [categoryId, ...(Array.isArray(childRows) ? childRows : []).map((row) => Number(row.id || 0)).filter((id) => Number.isFinite(id) && id > 0)];
      if (matchedCategoryIds.length > 1) {
        const baseSql =
          `SELECT ${productSelectFields}, COALESCE(MAX(CASE WHEN pc.category_id=? THEN pc.sort_order END),
             MIN(CASE WHEN pc.sort_parent_id=? THEN pc.parent_sort_order END), MIN(pc.sort_order)) AS link_sort_order, MAX(s.qty) AS stock_qty
           FROM prod_product_categories pc
           JOIN prod_products p
             ON p.tenant_id = pc.tenant_id AND p.id = pc.product_id
           LEFT JOIN prod_product_stocks s
             ON s.tenant_id = p.tenant_id AND s.store_id = ? AND s.product_id = p.id
           WHERE pc.tenant_id=? AND pc.category_id IN (?)${searchSql}
           GROUP BY p.id
           ORDER BY link_sort_order ASC, p.id ASC`;
        const baseParams = [categoryId, categoryId, storeId, tenantId, matchedCategoryIds, ...searchParams];
        const [rows] = paginationRequested
          ? await db.query(`${baseSql} LIMIT ? OFFSET ?`, [...baseParams, limit, offset])
          : await db.query(baseSql, baseParams);

        for (const r of rows) {
          r.photos = helpers.safeJsonArray(r.photos_json);
          decorateProductNutritionRow(r);
        }
        const blocksConfigMap = await resolveProductBlocksConfigMap(tenantId, storeId, rows);
        rows.forEach((r) => {
          r.blocks_config = blocksConfigMap.get(Number(r.id)) || getDefaultProductBlocksConfig();
        });

        if (!paginationRequested) {
          return res.json({ ok: true, data: rows, category_id: categoryId });
        }

        const [[cntRow]] = await db.query(
          `SELECT COUNT(DISTINCT p.id) AS c
           FROM prod_product_categories pc
           JOIN prod_products p
             ON p.tenant_id = pc.tenant_id AND p.id = pc.product_id
           WHERE pc.tenant_id=? AND pc.category_id IN (?)${searchSql}`,
          [tenantId, matchedCategoryIds, ...searchParams]
        );

        return res.json({
          ok: true,
          data: rows,
          category_id: categoryId,
          total: Number(cntRow?.c || 0),
          limit,
          offset,
        });
      }

      const baseSql =
        `SELECT ${productSelectFields}, pc.sort_order AS link_sort_order, s.qty AS stock_qty
         FROM prod_product_categories pc
         JOIN prod_products p
           ON p.tenant_id = pc.tenant_id AND p.id = pc.product_id
         LEFT JOIN prod_product_stocks s
           ON s.tenant_id = p.tenant_id AND s.store_id = ? AND s.product_id = p.id
         WHERE pc.tenant_id=? AND pc.category_id=?${searchSql}
         ORDER BY pc.sort_order ASC, pc.id ASC`;
      const baseParams = [storeId, tenantId, categoryId, ...searchParams];
      const [rows] = paginationRequested
        ? await db.query(`${baseSql} LIMIT ? OFFSET ?`, [...baseParams, limit, offset])
        : await db.query(baseSql, baseParams);

      for (const r of rows) {
        r.photos = helpers.safeJsonArray(r.photos_json);
        decorateProductNutritionRow(r);
      }
      const blocksConfigMap = await resolveProductBlocksConfigMap(tenantId, storeId, rows);
      rows.forEach((r) => {
        r.blocks_config = blocksConfigMap.get(Number(r.id)) || getDefaultProductBlocksConfig();
      });

      if (!paginationRequested) {
        return res.json({ ok: true, data: rows, category_id: categoryId });
      }

      const [[cntRow]] = await db.query(
        `SELECT COUNT(*) AS c
         FROM prod_product_categories pc
         JOIN prod_products p
           ON p.tenant_id = pc.tenant_id AND p.id = pc.product_id
         WHERE pc.tenant_id=? AND pc.category_id=?${searchSql}`,
        [tenantId, categoryId, ...searchParams]
      );

      res.json({
        ok: true,
        data: rows,
        category_id: categoryId,
        total: Number(cntRow?.c || 0),
        limit,
        offset,
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  async function saveEditorIngredients(conn, tenantId, productId, rows) {
    if (!Array.isArray(rows)) throw Object.assign(new Error('BAD_INGREDIENTS'), { status: 400 });
    const seen = new Set();
    const savedRows = [];
    for (const row of rows) {
      const id = Number(row.ingredient_id), qty = Number(row.quantity), unitId = Number(row.unit_id);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id) || !Number.isFinite(qty) || qty < 0 || !Number.isSafeInteger(unitId) || unitId <= 0)
        throw Object.assign(new Error('BAD_INGREDIENTS'), { status: 400 });
      seen.add(id);
      const loss = Number(row.loss_percent || 0);
      if (!Number.isFinite(loss) || loss < 0 || loss > 100) throw Object.assign(new Error('BAD_INGREDIENT_LOSS_PERCENT'), { status: 400 });
      const values = [qty, unitId, row.quantity_min ?? null, row.quantity_max ?? null, row.quantity_step ?? null,
        row.price_override ?? null, Number(row.is_variable) === 1 ? 1 : 0, Number(row.sort_order || 0), loss];
      savedRows.push([...values, tenantId, productId, id]);
    }
    if (savedRows.length) await conn.query(`INSERT INTO prod_product_ingredients
      (quantity,unit_id,quantity_min,quantity_max,quantity_step,price_override,is_variable,sort_order,loss_percent,tenant_id,product_id,ingredient_id)
      VALUES ? ON DUPLICATE KEY UPDATE quantity=VALUES(quantity),unit_id=VALUES(unit_id),
      quantity_min=VALUES(quantity_min),quantity_max=VALUES(quantity_max),quantity_step=VALUES(quantity_step),
      price_override=VALUES(price_override),is_variable=VALUES(is_variable),sort_order=VALUES(sort_order),loss_percent=VALUES(loss_percent)`, [savedRows]);
    await conn.query(`DELETE FROM prod_product_ingredients WHERE tenant_id=? AND product_id=?${seen.size ? ' AND ingredient_id NOT IN (?)' : ''}`,
      [tenantId, productId, ...(seen.size ? [[...seen]] : [])]);
  }

  async function syncProductVariantReferences(conn, tenantId, productId, changedGroupId = null, positions = null, removed = false) {
    const [options] = await conn.query(`SELECT i.id,i.group_id,i.default_variant_group_id,i.default_variant_value_index,i.configuration_json
      FROM prod_option_items i JOIN prod_option_groups g ON g.tenant_id=i.tenant_id AND g.id=i.group_id
      WHERE i.tenant_id=? AND i.target_type='product' AND i.target_product_id=? AND i.is_active=1 AND g.allow_variants=1`, [tenantId, productId]);
    const optionIds = options.map(row => Number(row.id));
    const optionIdSet = new Set(optionIds);
    const [[assignment]] = await conn.query(`SELECT va.variant_group_id FROM prod_variant_assignments va
      JOIN prod_variant_groups vg ON vg.tenant_id=va.tenant_id AND vg.id=va.variant_group_id
      WHERE va.tenant_id=? AND va.product_id=? AND va.is_active=1 AND vg.is_active=1
      ORDER BY va.sort_order,vg.sort_order,vg.id LIMIT 1`, [tenantId, productId]);
    const variants = new Map();
    async function selection(groupId, index) {
      if (removed && (groupId == null || Number(groupId) === changedGroupId)) {
        return { variant_group_id: null, variant_value_index: null, variant_label: '', variant_group: null, variants: [] };
      }
      if (positions && Number(groupId) === changedGroupId && index != null) {
        if (!positions.has(Number(index))) {
          throw Object.assign(new Error('VARIANT_VALUE_IN_USE'), { status: 409, productId, index });
        }
        index = positions.get(Number(index));
      }
      const key = JSON.stringify([groupId ?? null, index ?? null]);
      if (!variants.has(key)) variants.set(key, normalizeProductConfiguration(conn, tenantId, productId, {
        variant_group_id: groupId ?? assignment?.variant_group_id ?? null,
        variant_value_index: index ?? null, ingredients: [],
      }, 0, true, true).then(value => Object.fromEntries(
        ['variant_group_id', 'variant_value_index', 'variant_label', 'variant_group', 'variants'].map(field => [field, value[field]]))));
      return variants.get(key);
    }
    function parse(value) { return typeof value === 'string' ? JSON.parse(value) : value; }
    async function reconcile(value, target) {
      if (!value) return value;
      if (target) Object.assign(value, await selection(value.variant_group_id, value.variant_value_index));
      for (const item of value.option_items || []) {
        if (item.id != null ? optionIdSet.has(Number(item.id)) : Number(item.target_product_id ?? item.product_id) === productId) {
          await reconcile(item, true);
          if (Object.prototype.hasOwnProperty.call(item, 'unit_id')) item.unit_id = item.variant_group?.unit_id ?? null;
        }
      }
      return value;
    }
    for (const option of options) {
      const chosen = await selection(option.default_variant_group_id, option.default_variant_value_index);
      const config = parse(option.configuration_json);
      const next = await reconcile(config && structuredClone(config), true);
      if (Number(option.default_variant_group_id) !== Number(chosen.variant_group_id)
          || option.default_variant_value_index !== chosen.variant_value_index || !isDeepStrictEqual(config, next)) {
        await conn.query('UPDATE prod_option_items SET default_variant_group_id=?,default_variant_value_index=?,configuration_json=? WHERE tenant_id=? AND id=?',
          [chosen.variant_group_id, chosen.variant_value_index, next == null ? null : JSON.stringify(next), tenantId, option.id]);
      }
    }
    if (optionIds.length) {
      const [settings] = await conn.query('SELECT * FROM prod_option_item_product_settings WHERE tenant_id=? AND option_item_id IN (?)', [tenantId, optionIds]);
      for (const row of settings) {
        const chosen = await selection(row.default_variant_group_id, row.default_variant_value_index);
        const config = parse(row.configuration_json);
        const next = await reconcile(config && structuredClone(config), true);
        if ((Number(row.variant_override_enabled) === 1 && (Number(row.default_variant_group_id) !== Number(chosen.variant_group_id)
            || row.default_variant_value_index !== chosen.variant_value_index)) || !isDeepStrictEqual(config, next)) {
          await conn.query(`UPDATE prod_option_item_product_settings SET default_variant_group_id=?,default_variant_value_index=?,configuration_json=?
            WHERE tenant_id=? AND option_item_id=? AND product_id=? AND group_id=?`,
          [Number(row.variant_override_enabled) === 1 ? chosen.variant_group_id : row.default_variant_group_id,
            Number(row.variant_override_enabled) === 1 ? chosen.variant_value_index : row.default_variant_value_index,
            next == null ? null : JSON.stringify(next), tenantId, row.option_item_id, row.product_id, row.group_id]);
        }
      }
    }
    const [parents] = optionIds.length ? await conn.query(`SELECT DISTINCT a.assign_id AS product_id FROM prod_option_assignments a
      JOIN prod_option_items oi ON oi.tenant_id=a.tenant_id AND oi.group_id=a.group_id
      WHERE a.tenant_id=? AND a.assign_type='product' AND oi.id IN (?)`, [tenantId, optionIds]) : [[]];
    const productIds = [...new Set([productId, ...parents.map(row => Number(row.product_id))])];
    for (const table of ['prod_combo_block_products', 'prod_auto_add_items']) {
      const [rows] = await conn.query(`SELECT id,product_id,configuration_json FROM ${table} WHERE tenant_id=? AND product_id IN (?) AND configuration_json IS NOT NULL`, [tenantId, productIds]);
      for (const row of rows) {
        const config = parse(row.configuration_json);
        const direct = Number(row.product_id) === productId;
        const next = await reconcile(structuredClone(config), direct);
        if (direct && table === 'prod_combo_block_products' && Array.isArray(next?.option_items)) {
          const current = await normalizeProductConfiguration(conn, tenantId, productId,
            { option_items: next.option_items, ingredients: [] }, 0, true, false, true);
          next.option_items = current.option_items;
          next.option_item_ids = current.option_item_ids;
        }
        if (!isDeepStrictEqual(config, next)) await conn.query(`UPDATE ${table} SET configuration_json=? WHERE tenant_id=? AND id=?`, [JSON.stringify(next), tenantId, row.id]);
      }
    }
    return options.map(row => Number(row.group_id));
  }

  async function saveEditorConfiguration(conn, tenantId, productId, config) {
    const invalid = code => { throw Object.assign(new Error(code), { status: 400 }); };
    if (!config || typeof config !== 'object' || !Array.isArray(config.option_group_ids)) invalid('BAD_EDITOR_CONFIGURATION');
    const groupIds = config.option_group_ids;
    if (groupIds.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(groupIds).size !== groupIds.length) invalid('BAD_OPTION_GROUP_IDS');
    await lockOptionAssignmentProducts(conn, tenantId, [productId]);
    if (groupIds.length) {
      const [groups] = await conn.query('SELECT id,is_packaging,updated_at FROM prod_option_groups WHERE tenant_id=? AND id IN (?) AND is_active=1', [tenantId, groupIds]);
      if (groups.length !== groupIds.length || groups.filter(group => Number(group.is_packaging) === 1).length > 1) invalid('BAD_OPTION_GROUP_IDS');
      if (groups.some(group => config.option_group_versions?.[group.id]
          && new Date(config.option_group_versions[group.id]).getTime() !== new Date(group.updated_at).getTime())) {
        throw Object.assign(new Error('EDITOR_REFERENCES_CHANGED'), { status: 409 });
      }
    }
    const [active] = await conn.query(`SELECT a.group_id FROM prod_option_assignments a
      JOIN prod_option_groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id AND g.is_active=1
      WHERE a.tenant_id=? AND a.assign_type='product' AND a.assign_id=? AND a.is_active=1 FOR UPDATE`,
      [tenantId, productId]);
    const currentIds = new Set(active.map(row => Number(row.group_id)));
    const expected = config.previous_option_group_ids;
    if (Array.isArray(expected) && (expected.length !== currentIds.size || expected.some(id => !currentIds.has(id)))) {
      throw Object.assign(new Error('EDITOR_REFERENCES_CHANGED'), { status: 409 });
    }
    const removedIds = [...currentIds].filter(id => !groupIds.includes(id));
    if (removedIds.length) await conn.query(`UPDATE prod_option_assignments SET is_active=0
      WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND group_id IN (?)`, [tenantId, productId, removedIds]);
    const addedIds = groupIds.filter(id => !currentIds.has(id));
    if (addedIds.length) await addProductOptionAssignments(conn, tenantId, productId, addedIds);
    for (const override of config.component_overrides || []) {
      if (!groupIds.includes(override.group_id) || (override.is_component !== null && typeof override.is_component !== 'boolean')) invalid('INVALID_COMPONENT_OVERRIDE');
      const [changed] = await conn.query(`UPDATE prod_option_assignments a JOIN prod_option_groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id AND g.is_packaging=0
        SET a.is_component=? WHERE a.tenant_id=? AND a.assign_type='product' AND a.assign_id=? AND a.group_id=? AND a.is_active=1`,
        [override.is_component === null ? null : Number(override.is_component), tenantId, productId, override.group_id]);
      if (!changed.affectedRows) invalid('OPTION_ASSIGNMENT_NOT_FOUND');
    }
    if (config.option_order) {
      const order = config.option_order.group_ids;
      if (config.option_order.reset === true) {
        await conn.query("UPDATE prod_option_assignments SET product_display_order=NULL WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND is_active=1", [tenantId, productId]);
      } else {
        if (!Array.isArray(order) || order.length !== groupIds.length || new Set(order).size !== order.length || order.some(id => !groupIds.includes(id))) invalid('INVALID_OPTION_ORDER');
        if (order.length) await conn.query(`UPDATE prod_option_assignments SET product_display_order=CASE group_id ${order.map(() => 'WHEN ? THEN ?').join(' ')} END
          WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND is_active=1`,
          [...order.flatMap((id, index) => [id, (index + 1) * 10]), tenantId, productId]);
      }
    }
    for (const setting of config.option_settings || []) {
      if (!groupIds.includes(setting.group_id)) invalid('BAD_OPTION_GROUP_ID');
      await saveProductOptionItems(conn, tenantId, productId, setting.group_id, setting, { prepared: true });
    }
    const variantId = config.variant_group_id;
    if (variantId != null && (!Number.isSafeInteger(variantId) || variantId <= 0)) invalid('BAD_VARIANT_GROUP_ID');
    const previousId = config.previous_variant_group_id;
    const variantEdited = previousId !== variantId || Object.hasOwn(config, 'variant_excluded_value_indexes')
      || Object.hasOwn(config, 'variant_default_value_index');
    if (variantEdited) {
      if (previousId != null && (!Number.isSafeInteger(previousId) || previousId <= 0)) invalid('BAD_VARIANT_GROUP_ID');
      if (previousId != null && previousId !== variantId) {
        const [removed] = await conn.query('DELETE FROM prod_variant_assignments WHERE tenant_id=? AND product_id=? AND variant_group_id=?',
          [tenantId, productId, previousId]);
        if (!removed.affectedRows) throw Object.assign(new Error('EDITOR_REFERENCES_CHANGED'), { status: 409 });
        await conn.query('DELETE FROM prod_variant_value_exclusions WHERE tenant_id=? AND product_id=? AND variant_group_id=?',
          [tenantId, productId, previousId]);
      }
    }
    if (variantEdited && variantId != null) {
      const [[variantGroup]] = await conn.query('SELECT id,`values` FROM prod_variant_groups WHERE tenant_id=? AND id=? AND is_active=1 FOR UPDATE', [tenantId, variantId]);
      if (!variantGroup) invalid('BAD_VARIANT_GROUP_ID');
      const [[assignment]] = await conn.query('SELECT id FROM prod_variant_assignments WHERE tenant_id=? AND product_id=? AND variant_group_id=?', [tenantId, productId, variantId]);
      if ((previousId === variantId && !assignment) ||
          ((Object.hasOwn(config, 'variant_default_value_index') || Object.hasOwn(config, 'variant_excluded_value_indexes'))
            && !isDeepStrictEqual(config.previous_variant_values, readVariantValues(variantGroup.values)))) {
        throw Object.assign(new Error('EDITOR_REFERENCES_CHANGED'), { status: 409 });
      }
      if (!assignment) await conn.query('INSERT INTO prod_variant_assignments (tenant_id,product_id,variant_group_id,sort_order,is_active) VALUES (?,?,?,0,1)', [tenantId, productId, variantId]);
      else await conn.query('UPDATE prod_variant_assignments SET is_active=1 WHERE tenant_id=? AND id=?', [tenantId, assignment.id]);
      const values = readVariantValues(variantGroup.values);
      if (Object.prototype.hasOwnProperty.call(config, 'variant_excluded_value_indexes')) {
        const excluded = config.variant_excluded_value_indexes;
        if (!Array.isArray(excluded) || new Set(excluded).size !== excluded.length || excluded.some(index => !Number.isInteger(index) || index < 0 || index >= values.length) || excluded.length >= values.length) invalid('INVALID_VALUE_INDEXES');
        await conn.query('DELETE FROM prod_variant_value_exclusions WHERE tenant_id=? AND product_id=? AND variant_group_id=?', [tenantId, productId, variantId]);
        if (excluded.length) await conn.query('INSERT INTO prod_variant_value_exclusions (tenant_id,product_id,variant_group_id,value_index) VALUES ?', [excluded.map(index => [tenantId, productId, variantId, index])]);
      }
      if (Object.prototype.hasOwnProperty.call(config, 'variant_default_value_index')) {
        const index = config.variant_default_value_index;
        if (!Number.isInteger(index) || index < 0 || index >= values.length || config.variant_excluded_value_indexes?.includes(index)) invalid('INVALID_DEFAULT_VARIANT');
        if (!config.variant_excluded_value_indexes) {
          const [[excluded]] = await conn.query('SELECT value_index FROM prod_variant_value_exclusions WHERE tenant_id=? AND product_id=? AND variant_group_id=? AND value_index=? FOR UPDATE',
            [tenantId, productId, variantId, index]);
          if (excluded) throw Object.assign(new Error('EDITOR_REFERENCES_CHANGED'), { status: 409 });
        }
        await conn.query('UPDATE prod_variant_assignments SET default_value_index=? WHERE tenant_id=? AND product_id=? AND variant_group_id=?', [index, tenantId, productId, variantId]);
      }
    }
    if (config.unit_link) {
      const { unit_id: unitId, base_unit_id: baseUnitId, factor } = config.unit_link;
      if (!Number.isSafeInteger(unitId) || unitId <= 0) invalid('BAD_UNIT_ID');
      if (baseUnitId == null) {
        await conn.query('DELETE FROM prod_product_unit_links WHERE tenant_id=? AND product_id=? AND unit_id=?', [tenantId, productId, unitId]);
      } else {
        if (!Number.isSafeInteger(baseUnitId) || baseUnitId <= 0 || !Number.isFinite(factor) || factor <= 0) invalid('BAD_UNIT_LINK');
        const [[link]] = await conn.query('SELECT id FROM prod_product_unit_links WHERE tenant_id=? AND product_id=? AND unit_id=? AND base_unit_id=?', [tenantId, productId, unitId, baseUnitId]);
        if (link) await conn.query('UPDATE prod_product_unit_links SET factor=? WHERE tenant_id=? AND id=?', [factor, tenantId, link.id]);
        else await conn.query('INSERT INTO prod_product_unit_links (tenant_id,product_id,unit_id,base_unit_id,factor) VALUES (?,?,?,?,?)', [tenantId, productId, unitId, baseUnitId, factor]);
      }
    }
    if (variantEdited) await syncProductVariantReferences(conn, tenantId, productId,
      previousId, null, previousId != null && previousId !== variantId);
  }

  router.post('/prod_products', async (req, res) => {
    let saveConnection = null;
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);

      const name = helpers.strOrNull(req.body.name);
      if (!name) return res.status(400).json({ ok: false, error: 'NAME_REQUIRED' });

      const sku = helpers.strOrNull(req.body.sku);
      const description_short = helpers.strOrNull(req.body.description_short);
      const description = helpers.strOrNull(req.body.description);
      const client_composition = helpers.strOrNull(req.body.client_composition);
      const tech_process = helpers.strOrNull(req.body.tech_process);
      const nutrition_protein_100g = helpers.numOrNull(req.body.nutrition_protein_100g);
      const nutrition_fat_100g = helpers.numOrNull(req.body.nutrition_fat_100g);
      const nutrition_carbs_100g = helpers.numOrNull(req.body.nutrition_carbs_100g);

      const price = helpers.numOrNull(req.body.price) ?? 0;
      const old_price = helpers.numOrNull(req.body.old_price);
      const promo_enabled = helpers.toBool(req.body.promo_enabled, false) ? 1 : 0;
      const promo_title = helpers.strOrNull(req.body.promo_title);
      const promo_discount_percent = normalizePromoDiscountPercent(req.body.promo_discount_percent);
      const cost_price = helpers.numOrNull(req.body.cost_price);
      const margin_percent = helpers.numOrNull(req.body.margin_percent);
      const hasPricingConfig = Object.prototype.hasOwnProperty.call(req.body, "pricing_config_json");
      const pricingConfig = hasPricingConfig ? normalizeProductPricingConfig(req.body.pricing_config_json) : null;
      if (hasPricingConfig && !pricingConfig) return res.status(400).json({ ok: false, error: "BAD_PRODUCT_PRICING_CONFIG" });
      const pricingConfigJson = pricingConfig ? JSON.stringify(pricingConfig) : null;
      const price_source = pricingConfig?.mode ?? normalizeProductValueSource(req.body.price_source);
      const cost_price_source = pricingConfig?.mode ?? normalizeProductValueSource(req.body.cost_price_source);
      const base_qty_source = normalizeProductValueSource(req.body.base_qty_source);
      const unit_id = helpers.numOrNull(req.body.unit_id);
      const base_unit_id = helpers.numOrNull(req.body.base_unit_id);
      const base_qty = helpers.numOrNull(req.body.base_qty);
      const stock_qty = helpers.numOrNull(req.body.stock);
      const production_zone_id = helpers.numOrNull(req.body.production_zone_id);
      const fulfillment_mode = normalizeProductFulfillmentMode(req.body.fulfillment_mode);

      if (production_zone_id != null) {
        const [zoneRows] = await db.query(
          `SELECT id FROM prod_production_zones WHERE tenant_id=? AND id=? AND is_active=1 LIMIT 1`,
          [tenantId, production_zone_id]
        );
        if (!zoneRows.length) return res.status(400).json({ ok: false, error: 'BAD_PRODUCTION_ZONE_ID' });
      }

      const is_active = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const site_visibility = helpers.toBool(req.body.site_visibility, true) ? 1 : 0;
      const show_description_short = helpers.toBool(req.body.show_description_short, true) ? 1 : 0;
      const show_description = helpers.toBool(req.body.show_description, true) ? 1 : 0;
      const show_client_composition = helpers.toBool(req.body.show_client_composition, true) ? 1 : 0;
      const show_tech_process = helpers.toBool(req.body.show_tech_process, true) ? 1 : 0;
      const blocks_config = normalizeProductBlocksConfig(req.body.blocks_config);
      const blocks_config_json = JSON.stringify(blocks_config);

      const photosArr = helpers.safeJsonArray(req.body.photos_json || req.body.photos);
      const photos_json = photosArr.length ? JSON.stringify(photosArr.slice(0, 10)) : null;

      const preorder = validateProductPreorder(req.body);
      if (preorder.error) return res.status(400).json({ ok: false, ...preorder });
      if (Object.prototype.hasOwnProperty.call(req.body, 'ingredients') || req.body.editor_configuration) {
        saveConnection = await db.getConnection();
        await saveConnection.beginTransaction();
      }
      const writeDb = saveConnection || db;
      const [result] = await writeDb.query(
        `INSERT INTO prod_products
          (tenant_id, name, sku, description_short, description, price, old_price, promo_enabled, promo_title, promo_discount_percent, cost_price, price_source, margin_percent, cost_price_source, unit_id, base_unit_id, base_qty, base_qty_source, fulfillment_mode, production_zone_id, photos_json, blocks_config_json, pricing_config_json, is_active, site_visibility,
           nutrition_protein_100g, nutrition_fat_100g, nutrition_carbs_100g, client_composition, tech_process,
           show_description_short, show_description, show_client_composition, show_tech_process, sale_mode, preorder_settings_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          tenantId, name, sku, description_short, description,
          price, old_price, promo_enabled, promo_title, promo_discount_percent, cost_price, price_source, margin_percent, cost_price_source, unit_id, base_unit_id, base_qty, base_qty_source, fulfillment_mode, production_zone_id, photos_json, blocks_config_json, pricingConfigJson,
          is_active, site_visibility,
          nutrition_protein_100g, nutrition_fat_100g, nutrition_carbs_100g, client_composition, tech_process,
          show_description_short, show_description, show_client_composition, show_tech_process, preorder.mode, preorder.settings == null ? null : JSON.stringify(preorder.settings)
        ]
      );

      const productId = result.insertId;
      const categoryIds = Array.isArray(req.body.category_ids) ? req.body.category_ids : [];
      await helpers.setProductCategories(writeDb, tenantId, productId, categoryIds);

      await writeDb.query(
        `INSERT INTO prod_product_stocks (tenant_id, store_id, product_id, qty)
         VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE qty=VALUES(qty)`,
        [tenantId, storeId, productId, stock_qty]
      );

      if (saveConnection) {
        if (Object.prototype.hasOwnProperty.call(req.body, 'ingredients')) await saveEditorIngredients(saveConnection, tenantId, productId, req.body.ingredients);
        if (req.body.editor_configuration) await saveEditorConfiguration(saveConnection, tenantId, productId, req.body.editor_configuration);
        await registerProductChanges(req, saveConnection, tenantId, storeId, [productId]);
        if (Object.hasOwn(req.body, 'stock')) await catalogSync.recordScopeChanges({
          db: saveConnection, tenantId, storeId, entityType: 'inventory', operation: 'stock',
          deferEmit: true, pendingChanges: req.__catalogPendingChanges,
        }, req.__catalogPreparedAffectedIds);
        await commitProductEditor(req, saveConnection, tenantId, productId);
      }
      res.json({ ok: true, id: productId });
    } catch (e) {
      if (saveConnection) await saveConnection.rollback();
      console.error(e);
      res.status(e.status || 500).json(e.response || { ok: false, error: e.status ? e.message : 'DB_ERROR' });
    } finally {
      saveConnection?.release();
    }
  });

  router.put('/prod_products/:id', async (req, res) => {
    let saveConnection = null;
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const storeId = getRequestedCatalogStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      if (!(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      const name = helpers.strOrNull(req.body.name);
      if (!name) return res.status(400).json({ ok: false, error: 'NAME_REQUIRED' });

      const sku = helpers.strOrNull(req.body.sku);
      const description_short = helpers.strOrNull(req.body.description_short);
      const description = helpers.strOrNull(req.body.description);
      const client_composition = helpers.strOrNull(req.body.client_composition);
      const tech_process = helpers.strOrNull(req.body.tech_process);
      const nutrition_protein_100g = helpers.numOrNull(req.body.nutrition_protein_100g);
      const nutrition_fat_100g = helpers.numOrNull(req.body.nutrition_fat_100g);
      const nutrition_carbs_100g = helpers.numOrNull(req.body.nutrition_carbs_100g);

      const price = helpers.numOrNull(req.body.price) ?? 0;
      const old_price = helpers.numOrNull(req.body.old_price);
      const promo_enabled = helpers.toBool(req.body.promo_enabled, false) ? 1 : 0;
      const promo_title = helpers.strOrNull(req.body.promo_title);
      const promo_discount_percent = normalizePromoDiscountPercent(req.body.promo_discount_percent);
      const cost_price = helpers.numOrNull(req.body.cost_price);
      const margin_percent = helpers.numOrNull(req.body.margin_percent);
      const hasPricingConfig = Object.prototype.hasOwnProperty.call(req.body, "pricing_config_json");
      const pricingConfig = hasPricingConfig ? normalizeProductPricingConfig(req.body.pricing_config_json) : null;
      if (hasPricingConfig && !pricingConfig) return res.status(400).json({ ok: false, error: "BAD_PRODUCT_PRICING_CONFIG" });
      const pricingConfigJson = pricingConfig ? JSON.stringify(pricingConfig) : null;
      const price_source = pricingConfig?.mode ?? normalizeProductValueSource(req.body.price_source);
      const cost_price_source = pricingConfig?.mode ?? normalizeProductValueSource(req.body.cost_price_source);
      const base_qty_source = normalizeProductValueSource(req.body.base_qty_source);
      const unit_id = helpers.numOrNull(req.body.unit_id);
      const base_unit_id = helpers.numOrNull(req.body.base_unit_id);
      const base_qty = helpers.numOrNull(req.body.base_qty);
      const stock_qty = helpers.numOrNull(req.body.stock);
      if (req.body.stock != null) {
        const requestedStock = Number(req.body.stock);
        if (!Number.isFinite(requestedStock) || requestedStock < 0) {
          return res.status(400).json({ ok: false, error: 'BAD_STOCK' });
        }
      }
      const production_zone_id = helpers.numOrNull(req.body.production_zone_id);
      const fulfillment_mode = normalizeProductFulfillmentMode(req.body.fulfillment_mode);

      if (production_zone_id != null) {
        const [zoneRows] = await db.query(
          `SELECT id FROM prod_production_zones WHERE tenant_id=? AND id=? AND is_active=1 LIMIT 1`,
          [tenantId, production_zone_id]
        );
        if (!zoneRows.length) return res.status(400).json({ ok: false, error: 'BAD_PRODUCTION_ZONE_ID' });
      }

      const is_active = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const site_visibility = helpers.toBool(req.body.site_visibility, true) ? 1 : 0;
      const show_description_short = helpers.toBool(req.body.show_description_short, true) ? 1 : 0;
      const show_description = helpers.toBool(req.body.show_description, true) ? 1 : 0;
      const show_client_composition = helpers.toBool(req.body.show_client_composition, true) ? 1 : 0;
      const show_tech_process = helpers.toBool(req.body.show_tech_process, true) ? 1 : 0;
      const hasBlocksConfig = Object.prototype.hasOwnProperty.call(req.body || {}, 'blocks_config');
      const blocks_config = hasBlocksConfig ? normalizeProductBlocksConfig(req.body.blocks_config) : null;
      const blocks_config_json = hasBlocksConfig ? JSON.stringify(blocks_config) : null;

      const photosArr = helpers.safeJsonArray(req.body.photos_json || req.body.photos);
      const photos_json = photosArr.length ? JSON.stringify(photosArr.slice(0, 10)) : null;

      let removedPhotos = [];
      const expectedUpdatedAt = req.body.editor_configuration?.expected_updated_at;

      // Запоминаем файлы фото, которые были удалены пользователем.
      // Физически удаляем их только после успешного сохранения товара.
      const [oldRows] = await db.query(
        'SELECT photos_json, sale_mode, preorder_settings_json, updated_at FROM prod_products WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (expectedUpdatedAt && (!oldRows.length
          || new Date(expectedUpdatedAt).getTime() !== new Date(oldRows[0].updated_at).getTime())) {
        return res.status(409).json({ ok: false, error: 'PRODUCT_CHANGED_DURING_EDIT' });
      }
      if (oldRows.length) {
        const oldPhotos = helpers.safeJsonArray(oldRows[0].photos_json);
        const newSet = new Set(photosArr);
        removedPhotos = oldPhotos.filter((u) => !newSet.has(u));
      }

      const preorder = validateProductPreorder(req.body, oldRows[0]);
      if (preorder.error) return res.status(400).json({ ok: false, ...preorder });

      if (Object.prototype.hasOwnProperty.call(req.body, 'ingredients') || req.body.editor_configuration) {
        saveConnection = await db.getConnection();
        await saveConnection.beginTransaction();
      }
      const writeDb = saveConnection || db;
      const [updated] = await writeDb.query(
        `UPDATE prod_products
         SET name=?, sku=?, description_short=?, description=?, price=?, old_price=?, promo_enabled=?, promo_title=?, promo_discount_percent=?, cost_price=?, price_source=?, margin_percent=?, cost_price_source=?, unit_id=?, base_unit_id=?, base_qty=?, base_qty_source=?, fulfillment_mode=?, production_zone_id=?, photos_json=?, blocks_config_json=COALESCE(?, blocks_config_json), pricing_config_json=COALESCE(?, pricing_config_json), is_active=?, site_visibility=?,
             nutrition_protein_100g=?, nutrition_fat_100g=?, nutrition_carbs_100g=?, client_composition=?, tech_process=?,
             show_description_short=?, show_description=?, show_client_composition=?, show_tech_process=?, sale_mode=?, preorder_settings_json=?, updated_at=CURRENT_TIMESTAMP
         WHERE tenant_id=? AND id=?${expectedUpdatedAt ? ' AND updated_at=?' : ''}`,
        [
          name, sku, description_short, description,
          price, old_price, promo_enabled, promo_title, promo_discount_percent, cost_price, price_source, margin_percent, cost_price_source, unit_id, base_unit_id, base_qty, base_qty_source, fulfillment_mode, production_zone_id, photos_json, blocks_config_json, pricingConfigJson,
          is_active, site_visibility,
          nutrition_protein_100g, nutrition_fat_100g, nutrition_carbs_100g, client_composition, tech_process,
          show_description_short, show_description, show_client_composition, show_tech_process, preorder.mode, preorder.settings == null ? null : JSON.stringify(preorder.settings),
          tenantId, id, ...(expectedUpdatedAt ? [oldRows[0].updated_at] : [])
        ]
      );
      if (expectedUpdatedAt && !updated.affectedRows) throw Object.assign(new Error('PRODUCT_CHANGED_DURING_EDIT'), { status: 409 });

      const categoryIds = Array.isArray(req.body.category_ids) ? req.body.category_ids : [];
      await helpers.setProductCategories(writeDb, tenantId, id, categoryIds);

      if (saveConnection) {
        if (Object.prototype.hasOwnProperty.call(req.body, 'ingredients')) await saveEditorIngredients(saveConnection, tenantId, id, req.body.ingredients);
        if (req.body.editor_configuration) await saveEditorConfiguration(saveConnection, tenantId, id, req.body.editor_configuration);
      }
      const stockAdjustment = Object.hasOwn(req.body, 'stock') ? await applyInlineStockAdjustment(req, {
        tenantId, storeId, productId: id, stockQty: stock_qty, connection: saveConnection,
      }) : { changed: false };
      if (saveConnection) {
        await registerProductChanges(req, saveConnection, tenantId, storeId, [id]);
        await commitProductEditor(req, saveConnection, tenantId, id);
        catalogSync.publishCommittedChanges(stockAdjustment.pendingCatalogChanges || []);
      }
      if (stockAdjustment.changed) {
        await publishStockChanged(tenantId, storeId, {
          source: 'products.editor_adjustment',
          document_id: stockAdjustment.documentId,
          product_ids: [id],
          stock_qty: stockAdjustment.stockQty,
          previous_stock_qty: stockAdjustment.previousQty,
          affected_product_ids: stockAdjustment.affectedProductIds,
          stock_levels: [{ product_id: id, stock_qty: stockAdjustment.stockQty }],
        });
      }

      if (removedPhotos.length) deletePhotoFiles(removedPhotos);

      let dependent_recalc;
      if (req.body.defer_dependent_recalc === true) {
        const [[dependent]] = req.body.check_dependent_recalc === true ? await db.query(
          "SELECT 1 AS has_items FROM prod_product_ingredients WHERE tenant_id=? AND ingredient_id=? LIMIT 1",
          [tenantId, id]
        ) : [[]];
        dependent_recalc = { has_items: Boolean(dependent?.has_items) };
      } else {
        dependent_recalc = { items: await buildDependentProductsPreview(tenantId, id) };
      }
      res.json({ ok: true, dependent_recalc });
    } catch (e) {
      if (req.__committedProductId) {
        console.error('Product saved, post-commit processing failed:', e);
        return res.json({ ok: true, id: req.__committedProductId, post_commit_error: e.message });
      }
      if (saveConnection) await saveConnection.rollback();
      console.error(e);
      res.status(e.status || 500).json(e.response || { ok: false, error: e.status ? e.message : 'DB_ERROR' });
    } finally {
      saveConnection?.release();
    }
  });

  router.patch('/prod_products/bulk', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const storeId = getRequestedCatalogStoreId(req);
    const items = req.body?.items;
    if (!Array.isArray(items) || !items.length || items.length > 1000
      || items.some(item => !Number.isSafeInteger(item?.id) || item.id <= 0)
      || new Set(items.map(item => item.id)).size !== items.length) {
      return res.status(400).json({ ok:false, error:'BAD_BULK_UPDATE', message:'Некорректный список выбранных товаров.' });
    }
    let conn = null;
    const adjustments = [];
    const savedItems = [];
    const bulkChanges = { structuralIds: [], metadataIds: [], stockIds: [] };
    const pendingChanges = [];
    let committed = false;
    const invalid = message => { const error = new Error(message); error.code = 'BAD_BULK_UPDATE'; throw error; };
    try {
      if (!(await hasCatalogStoreScope(tenantId,storeId))) return res.status(404).json({ok:false,error:'STORE_NOT_FOUND'});
      conn = await db.getConnection();
      await conn.beginTransaction();
      const ids = items.map(item => item.id).sort((a,b)=>a-b);
      const [rows] = await conn.query(`SELECT id,updated_at,is_active,site_visibility,fulfillment_mode,production_zone_id,sale_mode,preorder_settings_json FROM prod_products WHERE tenant_id=? AND id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[tenantId,...ids]);
      if (rows.length !== ids.length) invalid('Один из выбранных товаров больше недоступен.');
      if (req.body.expected_updated_at != null && (rows.length !== 1
        || new Date(req.body.expected_updated_at).getTime() !== new Date(rows[0].updated_at).getTime())) {
        await conn.rollback();
        return res.status(409).json({ ok: false, error: 'PRODUCT_CHANGED_DURING_EDIT' });
      }
      const current = new Map(rows.map(row=>[Number(row.id),row]));
      const fieldUpdates = new Map();
      const zoneIds = [...new Set(items.map(item => item.production_zone_id).filter(id => Number.isSafeInteger(id) && id > 0))];
      const [zones] = zoneIds.length ? await conn.query('SELECT id FROM prod_production_zones WHERE tenant_id=? AND id IN (?) AND is_active=1', [tenantId, zoneIds]) : [[]];
      const availableZones = new Set(zones.map(row => Number(row.id)));
      const recipeIds = items.filter(item => item.fulfillment_mode === 'made_to_order' && current.get(item.id).fulfillment_mode !== item.fulfillment_mode).map(item => item.id);
      const [recipes] = recipeIds.length ? await conn.query('SELECT DISTINCT product_id FROM prod_product_ingredients WHERE tenant_id=? AND product_id IN (?)', [tenantId, recipeIds]) : [[]];
      const productsWithRecipe = new Set(recipes.map(row => Number(row.product_id)));
      const categoryItems = items.filter(item => Object.hasOwn(item, 'category_ids') || Object.hasOwn(item, 'category_action'));
      const categoryMemberships = new Map();
      let categoryContext = null;
      if (categoryItems.length) {
        const [memberships] = await conn.query('SELECT product_id,category_id FROM prod_product_categories WHERE tenant_id=? AND product_id IN (?)', [tenantId, categoryItems.map(item => item.id)]);
        memberships.forEach(row => {
          const id = Number(row.product_id);
          if (!categoryMemberships.has(id)) categoryMemberships.set(id, []);
          categoryMemberships.get(id).push(Number(row.category_id));
        });
        const [categories] = await conn.query(`SELECT c.id,
          GREATEST(c.favorites_disabled,COALESCE(parent.favorites_disabled,0)) AS favorites_disabled,
          GREATEST(c.standalone_purchase_disabled,COALESCE(parent.standalone_purchase_disabled,0)) AS standalone_purchase_disabled
          FROM prod_categories c LEFT JOIN prod_categories parent ON parent.tenant_id=c.tenant_id AND parent.id=c.parent_id WHERE c.tenant_id=?`, [tenantId]);
        const [sortOrders] = await conn.query('SELECT category_id,MAX(sort_order) AS maximum FROM prod_product_categories WHERE tenant_id=? GROUP BY category_id', [tenantId]);
        categoryContext = { allCategoryId: await helpers.getAllCategoryId(conn, tenantId),
          validIds: new Set(categories.map(row => Number(row.id))),
          restrictions: new Map(categories.map(row => [Number(row.id), row])),
          nextSortOrders: new Map(sortOrders.map(row => [Number(row.category_id), Number(row.maximum || 0) + 10])),
          mutations: { deletions: [], insertions: [], timestamps: [] } };
        if (categoryContext.allCategoryId) categoryContext.validIds.add(Number(categoryContext.allCategoryId));
      }
      const allowed = new Set(['id','is_active','site_visibility','fulfillment_mode','production_zone_id','stock','category_ids','category_action','sale_mode','preorder_settings_json']);
      for (const item of items.slice().sort((a,b)=>a.id-b.id)) {
        if (Object.keys(item).some(key=>!allowed.has(key))) invalid('Недопустимое поле массового изменения.');
        const updates = [], params = [];
        for (const field of ['is_active','site_visibility']) if (Object.hasOwn(item,field)) {
          if (![0,1].includes(item[field])) invalid('Некорректное значение переключателя.');
          if (Number(current.get(item.id)[field]) !== item[field]) { updates.push(`${field}=?`); params.push(item[field]); }
        }
        if (Object.hasOwn(item,'fulfillment_mode')) {
          if (!['stock','made_to_order'].includes(item.fulfillment_mode)) invalid('Некорректный учёт и списание.');
          if (item.fulfillment_mode === 'made_to_order' && current.get(item.id).fulfillment_mode !== item.fulfillment_mode) {
            if (!productsWithRecipe.has(item.id)) invalid(`Для товара ${item.id} нужно заполнить состав.`);
          }
          if (current.get(item.id).fulfillment_mode !== item.fulfillment_mode) { updates.push('fulfillment_mode=?'); params.push(item.fulfillment_mode); }
        }
        if (Object.hasOwn(item,'production_zone_id')) {
          const zone = item.production_zone_id;
          if (zone !== null) {
            if (!Number.isSafeInteger(zone) || zone <= 0) invalid('Некорректная зона производства.');
            if (!availableZones.has(zone)) invalid('Зона производства недоступна.');
          }
          if ((current.get(item.id).production_zone_id == null ? null : Number(current.get(item.id).production_zone_id)) !== zone) { updates.push('production_zone_id=?'); params.push(zone); }
        }
        if (Object.hasOwn(item,'sale_mode') || Object.hasOwn(item,'preorder_settings_json')) {
          const preorder = validateProductPreorder(item,current.get(item.id));
          if (preorder.error) invalid(preorder.message);
          const previousSettings = current.get(item.id).preorder_settings_json;
          if (current.get(item.id).sale_mode !== preorder.mode || !isDeepStrictEqual(
              typeof previousSettings === 'string' ? JSON.parse(previousSettings) : previousSettings, preorder.settings)) {
            updates.push('sale_mode=?','preorder_settings_json=?');
            params.push(preorder.mode,preorder.settings == null ? null : JSON.stringify(preorder.settings));
          }
        }
        if (updates.length) {
          const key = JSON.stringify([updates, params]);
          if (!fieldUpdates.has(key)) fieldUpdates.set(key, { updates, params, ids: [] });
          fieldUpdates.get(key).ids.push(item.id);
        }
        if (Object.hasOwn(item, 'category_action')) {
          const action = item.category_action;
          if (!action || !['replace', 'add', 'remove'].includes(action.mode) || !Array.isArray(action.category_ids)
              || !action.category_ids.length || action.category_ids.some(id => !Number.isSafeInteger(id) || id <= 0)) invalid('BAD_CATEGORY_ACTION');
          const existingIds = categoryMemberships.get(item.id) || [];
          item.category_ids = action.mode === 'replace' ? [...new Set(action.category_ids)]
            : action.mode === 'add' ? [...new Set([...existingIds, ...action.category_ids])]
            : existingIds.filter(id => !action.category_ids.includes(id));
        }
        let categoryChanged = false;
        let restrictionsChanged = false;
        if (Object.hasOwn(item,'category_ids')) {
          if (!Array.isArray(item.category_ids) || item.category_ids.some(id=>!Number.isSafeInteger(id) || id<=0)) invalid('Некорректные категории.');
          if (item.category_ids.some(id => !categoryContext.validIds.has(id))) invalid('Одна из выбранных категорий недоступна.');
          const existingIds = categoryMemberships.get(item.id) || [];
          item.category_ids = await helpers.setProductCategories(conn,tenantId,item.id,item.category_ids, { ...categoryContext, existingCategoryIds: existingIds });
          categoryChanged = existingIds.length !== item.category_ids.length || existingIds.some(id => !item.category_ids.includes(id));
          if (categoryChanged) {
            const restrictions = ids => ['favorites_disabled', 'standalone_purchase_disabled'].map(field =>
              ids.some(id => Number(categoryContext.restrictions.get(id)?.[field]) === 1)).join(':');
            restrictionsChanged = restrictions(existingIds) !== restrictions(item.category_ids);
          }
          if (categoryChanged && !updates.length) categoryContext.mutations.timestamps.push(item.id);
        }
        if (Object.hasOwn(item,'stock')) {
          if (item.stock !== null && (!Number.isFinite(item.stock) || item.stock<0)) invalid('Некорректный остаток.');
          const result = await applyInlineStockAdjustment(req,{tenantId,storeId,productId:item.id,stockQty:item.stock,connection:conn});
          if (result.notFound) invalid('Товар не найден.');
          if (result.changed) {
            adjustments.push({id:item.id,...result});
            bulkChanges.stockIds.push(...result.affectedProductIds);
          }
        }
        const structural = restrictionsChanged || updates.some(field => /^(is_active|site_visibility|fulfillment_mode|sale_mode|preorder_settings_json)=/.test(field));
        if (structural) bulkChanges.structuralIds.push(item.id);
        else if (categoryChanged || updates.includes('production_zone_id=?')) bulkChanges.metadataIds.push(item.id);
        const { category_action, ...saved } = item;
        savedItems.push(saved);
      }
      for (const group of fieldUpdates.values()) await conn.query(`UPDATE prod_products SET ${group.updates.join(', ')},updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? AND id IN (?)`,
        [...group.params, tenantId, group.ids]);
      if (categoryContext) {
        const { deletions, insertions, timestamps } = categoryContext.mutations;
        for (let offset = 0; offset < deletions.length; offset += 200) {
          const batch = deletions.slice(offset, offset + 200);
          await conn.query(`DELETE FROM prod_product_categories WHERE tenant_id=? AND (${batch.map(() => '(product_id=? AND category_id IN (?))').join(' OR ')})`,
            [tenantId, ...batch.flatMap(item => [item.productId, item.categoryIds])]);
        }
        if (insertions.length) await conn.query('INSERT INTO prod_product_categories (tenant_id,product_id,category_id,sort_order) VALUES ? ON DUPLICATE KEY UPDATE sort_order=sort_order', [insertions]);
        if (timestamps.length) await conn.query('UPDATE prod_products SET updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? AND id IN (?)', [tenantId, timestamps]);
        const [versions] = await conn.query('SELECT id,updated_at FROM prod_products WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
        const versionById = new Map(versions.map(row => [Number(row.id), row.updated_at]));
        savedItems.forEach(item => { item.updated_at = versionById.get(item.id); });
      }
      const affectedIds = await prepareBulkProductChanges(conn, tenantId, storeId, bulkChanges, pendingChanges);
      await conn.commit();
      committed = true;
      req.__catalogBulkChanges = bulkChanges;
      req.__catalogMutationHandled = true;
      req.__catalogPreparedAffectedIds = affectedIds;
      req.__catalogPendingChanges = pendingChanges;
      for (const adjustment of adjustments) {
        catalogSync.publishCommittedChanges(adjustment.pendingCatalogChanges);
        productPassportSnapshots.activatePreparedProductsDirty({tenantId,storeId,productIds:adjustment.affectedProductIds});
        await publishStockChanged(tenantId,storeId,{source:'products.bulk_adjustment',product_ids:[adjustment.id],affected_product_ids:adjustment.affectedProductIds,document_id:adjustment.documentId,stock_qty:adjustment.stockQty,previous_stock_qty:adjustment.previousQty});
      }
      return res.json({ok:true,updated_ids:ids,data:savedItems});
    } catch (error) {
      if (!committed && conn) await conn.rollback();
      console.error('Product bulk update failed:',error);
      return res.status(error.code==='BAD_BULK_UPDATE'?400:500).json({ok:false,error:error.code==='BAD_BULK_UPDATE'?'BAD_BULK_UPDATE':'DB_ERROR',...(error.code==='BAD_BULK_UPDATE'?{message:error.message}:{})});
    } finally { conn?.release(); }
  });

  // PATCH /api/prod_products/:id — только cost_price, price, base_qty (для пересчёта по составу)
  router.patch('/prod_products/:id', async (req, res) => {
    try {
      await ensureProductPromoColumns();
      const tenantId = helpers.getTenantId(req);
      const storeId = getRequestedCatalogStoreId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const hasCostPrice = Object.prototype.hasOwnProperty.call(req.body || {}, 'cost_price');
      const hasPrice = Object.prototype.hasOwnProperty.call(req.body || {}, 'price');
      const hasOldPrice = Object.prototype.hasOwnProperty.call(req.body || {}, 'old_price');
      const hasPromoEnabled = Object.prototype.hasOwnProperty.call(req.body || {}, 'promo_enabled');
      const hasPromoTitle = Object.prototype.hasOwnProperty.call(req.body || {}, 'promo_title');
      const hasPromoDiscountPercent = Object.prototype.hasOwnProperty.call(req.body || {}, 'promo_discount_percent');
      const hasBaseQty = Object.prototype.hasOwnProperty.call(req.body || {}, 'base_qty');
      const hasCostPriceSource = Object.prototype.hasOwnProperty.call(req.body || {}, 'cost_price_source');
      const hasPriceSource = Object.prototype.hasOwnProperty.call(req.body || {}, 'price_source');
      const hasBaseQtySource = Object.prototype.hasOwnProperty.call(req.body || {}, 'base_qty_source');
      const hasIsActive = Object.prototype.hasOwnProperty.call(req.body || {}, 'is_active');
      const hasSiteVisibility = Object.prototype.hasOwnProperty.call(req.body || {}, 'site_visibility');
      const hasFulfillmentMode = Object.prototype.hasOwnProperty.call(req.body || {}, 'fulfillment_mode');
      const hasPreorder = Object.prototype.hasOwnProperty.call(req.body || {}, 'sale_mode')
        || Object.prototype.hasOwnProperty.call(req.body || {}, 'preorder_settings_json');
      const hasProductionZoneId = Object.prototype.hasOwnProperty.call(req.body || {}, 'production_zone_id');
      const hasCategoryIds = Object.prototype.hasOwnProperty.call(req.body || {}, 'category_ids');
      const hasStock = Object.prototype.hasOwnProperty.call(req.body || {}, 'stock');
      const isInlineStockAdjustment = hasStock && req.body?.stock_adjustment === true;
      if (hasStock && !(await hasCatalogStoreScope(tenantId, storeId))) {
        return res.status(404).json({ ok: false, error: 'STORE_NOT_FOUND' });
      }
      if (hasStock && req.body.stock != null) {
        const requestedStock = Number(req.body.stock);
        if (!Number.isFinite(requestedStock) || requestedStock < 0) {
          return res.status(400).json({ ok: false, error: 'BAD_STOCK' });
        }
      }
      const cost_price = helpers.numOrNull(req.body.cost_price);
      const price = helpers.numOrNull(req.body.price);
      const old_price = helpers.numOrNull(req.body.old_price);
      const promo_enabled = helpers.toBool(req.body.promo_enabled, false) ? 1 : 0;
      const promo_title = helpers.strOrNull(req.body.promo_title);
      const promo_discount_percent = normalizePromoDiscountPercent(req.body.promo_discount_percent);
      const base_qty = helpers.numOrNull(req.body.base_qty);
      const stock_qty = helpers.numOrNull(req.body.stock);
      const production_zone_id = helpers.numOrNull(req.body.production_zone_id);
      const is_active = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const site_visibility = helpers.toBool(req.body.site_visibility, true) ? 1 : 0;
      const fulfillment_mode = normalizeProductFulfillmentMode(req.body.fulfillment_mode);
      let preorder = null;
      if (hasPreorder) {
        const [rows] = await db.query('SELECT sale_mode, preorder_settings_json FROM prod_products WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, id]);
        if (!rows.length) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
        preorder = validateProductPreorder(req.body, rows[0]);
        if (preorder.error) return res.status(400).json({ ok: false, ...preorder });
      }
      if (isInlineStockAdjustment) {
        const adjustment = await applyInlineStockAdjustment(req, {
          tenantId,
          storeId,
          productId: id,
          stockQty: stock_qty,
        });
        if (adjustment.notFound) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
        if (adjustment.changed) {
          try {
            await publishStockChanged(tenantId, storeId, {
              source: 'products.inline_adjustment',
              document_id: adjustment.documentId,
              product_ids: [id],
              stock_qty: adjustment.stockQty,
              previous_stock_qty: adjustment.previousQty,
              affected_product_ids: adjustment.affectedProductIds,
              stock_levels: [{ product_id: id, stock_qty: adjustment.stockQty }],
            });
          } catch (error) {
            console.error('inline stock adjustment event publish failed:', error);
          }
        }
        req.__catalogMutationHandled = true;
        return res.json({ ok: true, stock_qty: adjustment.stockQty, document_id: adjustment.documentId || null });
      }
      if (hasProductionZoneId && production_zone_id != null) {
        const [zoneRows] = await db.query(
          `SELECT id FROM prod_production_zones WHERE tenant_id=? AND id=? AND is_active=1 LIMIT 1`,
          [tenantId, production_zone_id]
        );
        if (!zoneRows.length) return res.status(400).json({ ok: false, error: 'BAD_PRODUCTION_ZONE_ID' });
      }
      const updates = [];
      const params = [];
      if (hasCostPrice) { updates.push('cost_price=?'); params.push(cost_price); }
      if (hasPrice) { updates.push('price=?'); params.push(price ?? 0); }
      if (hasOldPrice) { updates.push('old_price=?'); params.push(old_price); }
      if (hasPromoEnabled) { updates.push('promo_enabled=?'); params.push(promo_enabled); }
      if (hasPromoTitle) { updates.push('promo_title=?'); params.push(promo_title); }
      if (hasPromoDiscountPercent) { updates.push('promo_discount_percent=?'); params.push(promo_discount_percent); }
      if (hasBaseQty) { updates.push('base_qty=?'); params.push(base_qty); }
      if (hasCostPriceSource) { updates.push('cost_price_source=?'); params.push(normalizeProductValueSource(req.body.cost_price_source)); }
      if (hasPriceSource) { updates.push('price_source=?'); params.push(normalizeProductValueSource(req.body.price_source)); }
      if (hasBaseQtySource) { updates.push('base_qty_source=?'); params.push(normalizeProductValueSource(req.body.base_qty_source)); }
      if (hasIsActive) { updates.push('is_active=?'); params.push(is_active); }
      if (hasSiteVisibility) { updates.push('site_visibility=?'); params.push(site_visibility); }
      if (hasFulfillmentMode) { updates.push('fulfillment_mode=?'); params.push(fulfillment_mode); }
      if (preorder) {
        updates.push('sale_mode=?', 'preorder_settings_json=?');
        params.push(preorder.mode, preorder.settings == null ? null : JSON.stringify(preorder.settings));
      }
      if (hasProductionZoneId) { updates.push('production_zone_id=?'); params.push(production_zone_id); }
      if (updates.length > 0) {
        params.push(tenantId, id);
        await db.query(
          `UPDATE prod_products SET ${updates.join(', ')} WHERE tenant_id=? AND id=?`,
          params
        );
      }
      if (hasCategoryIds) {
        const categoryIds = Array.isArray(req.body.category_ids) ? req.body.category_ids : [];
        await helpers.setProductCategories(db, tenantId, id, categoryIds);
      }
      if (hasStock) {
        const adjustment = await applyInlineStockAdjustment(req, {
          tenantId, storeId, productId: id, stockQty: stock_qty,
        });
        if (adjustment.changed) {
          await publishStockChanged(tenantId, storeId, {
            source: 'products.editor_adjustment', document_id: adjustment.documentId,
            product_ids: [id], stock_qty: adjustment.stockQty,
            previous_stock_qty: adjustment.previousQty,
            affected_product_ids: adjustment.affectedProductIds,
            stock_levels: [{ product_id: id, stock_qty: adjustment.stockQty }],
          });
        }
      }
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // DELETE product (hard delete from DB; order history kept in order_orders.items JSON)
  // DELETE /api/prod_products/:id
  // ------------------------------
  router.delete('/prod_products/:id', async (req, res) => {
    let conn;
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      conn = await db.getConnection();
      await conn.beginTransaction();

      const [rows] = await conn.query(
        'SELECT id, photos_json FROM prod_products WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (!rows.length) {
        await conn.rollback();
        conn.release();
        return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      }

      // Удаляем файлы фото с диска
      const photos = helpers.safeJsonArray(rows[0].photos_json);
      if (photos.length) deletePhotoFiles(photos);

      // Remove this product where it is used as ingredient in other products (FK has no ON DELETE)
      await conn.query(
        'DELETE FROM prod_product_ingredients WHERE tenant_id=? AND ingredient_id=?',
        [tenantId, id]
      );
      // Remove category links (no FK to prod_products in schema; avoid orphans)
      await conn.query(
        'DELETE FROM prod_product_categories WHERE tenant_id=? AND product_id=?',
        [tenantId, id]
      );
      // Delete product (CASCADE will remove: prod_product_ingredients product_id, prod_product_stocks, prod_variant_assignments)
      await conn.query(
        'DELETE FROM prod_products WHERE tenant_id=? AND id=?',
        [tenantId, id]
      );

      await conn.commit();
      conn.release();
      res.json({ ok: true });
    } catch (e) {
      if (conn) {
        try { await conn.rollback(); } catch (_) {}
        conn.release();
      }
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Sorting
  // POST /api/sort/prod_categories
  // POST /api/sort/prod_products
  // ------------------------------
  router.post('/sort/prod_categories', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const ids = Array.isArray(req.body.orderedIds) ? req.body.orderedIds : [];
    const norm = ids.map(x => Number(x)).filter(x => Number.isFinite(x));
    if (!norm.length) return res.status(400).json({ ok: false, error: 'EMPTY' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      let sort = 0;
      for (const id of norm) {
        await conn.query(
          'UPDATE prod_categories SET sort_order=? WHERE tenant_id=? AND id=?',
          [sort, tenantId, id]
        );
        sort += 10;
      }
      await conn.commit();
      res.json({ ok: true });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.post('/sort/prod_products', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const categoryId = Number(req.body.category_id);
    const ids = Array.isArray(req.body.orderedProductIds) ? req.body.orderedProductIds : [];

    if (!Number.isFinite(categoryId)) return res.status(400).json({ ok: false, error: 'BAD_CATEGORY_ID' });
    const norm = ids.map(x => Number(x)).filter(x => Number.isFinite(x));
    if (!norm.length) return res.status(400).json({ ok: false, error: 'EMPTY' });
    const selected = new Set(norm);
    const expected = req.body.expectedProductIds;
    if (selected.size !== ids.length || norm.some(id => !Number.isSafeInteger(id) || id <= 0)
      || (expected != null && !Array.isArray(expected))) return res.status(400).json({ ok: false, error: 'BAD_PRODUCT_ORDER' });

    const conn = await db.getConnection();
    const maxAttempts = 3;
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          await conn.beginTransaction();
          const [categories] = await conn.query(
            'SELECT id,code FROM prod_categories WHERE tenant_id=? AND (id=? OR parent_id=?) FOR UPDATE',
            [tenantId, categoryId, categoryId]);
          const category = categories.find(row => Number(row.id) === categoryId);
          const isAll = category?.code === 'all';
          const categoryIds = isAll ? [categoryId] : categories.map(row => Number(row.id));
          const [links] = category ? await conn.query(
            `SELECT id,product_id,category_id,sort_order,sort_parent_id,parent_sort_order FROM prod_product_categories
             WHERE tenant_id=? AND category_id IN (?) FOR UPDATE`, [tenantId, categoryIds]) : [[]];
          const rows = new Map();
          for (const link of links) {
            const id = Number(link.product_id);
            if (!rows.has(id)) rows.set(id, { id, links: [], minimum: Infinity });
            const row = rows.get(id);
            row.links.push(link);
            row.minimum = Math.min(row.minimum, Number(link.sort_order));
            if (Number(link.category_id) === categoryId) row.direct = link;
            else if (Number(link.sort_parent_id) === categoryId && link.parent_sort_order != null) {
              row.inherited = Math.min(row.inherited ?? Infinity, Number(link.parent_sort_order));
            }
          }
          const position = row => Number(row.direct?.sort_order ?? row.inherited ?? row.minimum);
          const order = [...rows.values()].sort((a, b) => position(a) - position(b)
            || (isAll || categoryIds.length > 1 ? a.id - b.id : Number(a.direct.id) - Number(b.direct.id)));
          const current = order.filter(row => selected.has(row.id));
          if (current.length !== norm.length || (expected && (expected.length !== current.length
            || current.some((row, index) => row.id !== Number(expected[index]))))) {
            await conn.rollback();
            return res.status(409).json({ ok: false, error: 'PRODUCT_ORDER_CHANGED' });
          }
          let index = 0;
          const orderedProductIds = order.map(row => selected.has(row.id) ? norm[index++] : row.id);
          for (const [slot, id] of orderedProductIds.entries()) {
            const sort = slot * 10;
            const row = rows.get(id);
            if (row.direct) {
              if (Number(row.direct.sort_order) !== sort) await conn.query(
                'UPDATE prod_product_categories SET sort_order=? WHERE tenant_id=? AND id=?',
                [sort, tenantId, row.direct.id]);
            } else {
              const changes = row.links.filter(link => Number(link.sort_parent_id) !== categoryId || link.parent_sort_order !== sort);
              if (changes.length) await conn.query(
                'UPDATE prod_product_categories SET sort_parent_id=?,parent_sort_order=? WHERE tenant_id=? AND id IN (?)',
                [categoryId, sort, tenantId, changes.map(link => link.id)]);
            }
          }
          await conn.commit();
          return res.json({ ok: true, orderedProductIds });
        } catch (e) {
          try { await conn.rollback(); } catch (_) {}
          const isDeadlock = e && (e.code === 'ER_LOCK_DEADLOCK' || e.errno === 1213 || e.sqlState === '40001');
          if (!isDeadlock || attempt >= maxAttempts) throw e;
          await new Promise((resolve) => setTimeout(resolve, attempt * 60));
        }
      }
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  // ------------------------------
  // Options: groups/items/assignments
  // ------------------------------
  router.get('/admin/options/groups', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const [rows] = await db.query(
        `SELECT g.*,
                (SELECT COUNT(*) FROM prod_option_items i WHERE i.tenant_id=g.tenant_id AND i.group_id=g.id) AS items_count,
                (SELECT COUNT(*) FROM prod_option_assignments a WHERE a.tenant_id=g.tenant_id AND a.group_id=g.id AND a.assign_type='product' AND a.is_active=1) AS assignments_count
         FROM prod_option_groups g
         WHERE g.tenant_id=?
         ORDER BY g.sort_order ASC, g.id ASC`,
        [tenantId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  function optionEditRevision(group, items, includeVariants = true) {
    const rows = [...items].sort((a, b) => a.id - b.id).map(item => {
      const config = typeof item.configuration_json === 'string' ? JSON.parse(item.configuration_json) : item.configuration_json;
      return [item.id, item.target_product_id, item.price_mode, item.price_value, item.qty_min, item.qty_max,
        item.default_selected, item.sort_order, item.is_active, includeVariants
          ? [item.default_variant_group_id, item.default_variant_value_index, config]
          : [config?.ingredients, config?.option_items, config?.disabled_variant]];
    });
    return crypto.createHash('sha256').update(JSON.stringify([group.id, group.title, group.selection_type,
      group.min_select, group.max_select, group.is_active, group.is_required, group.allow_variants,
      group.out_of_stock_action, group.sort_order, group.is_packaging, group.is_component_default,
      group.hide_packaging_price, group.packaging_add_separately, group.is_composition, rows])).digest('hex');
  }

  const optionVariantExclusionsSql = `(SELECT JSON_ARRAYAGG(e.value_index) FROM prod_variant_value_exclusions e
    WHERE e.tenant_id=va.tenant_id AND e.product_id=va.product_id AND e.variant_group_id=va.variant_group_id) AS excluded`;

  async function getAdminOptionGroupDetails(tenantId, id, scopedProductId = 0) {
      const [[group]] = await db.query(
        'SELECT * FROM prod_option_groups WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (!group) throw Object.assign(new Error('NOT_FOUND'), { status: 404 });

      const [items] = await db.query(
        `SELECT i.*,
                p.name AS product_name,
                p.price AS product_price,
                p.photos_json AS product_photos_json,
                p.blocks_config_json AS product_blocks_config_json,
                EXISTS (SELECT 1 FROM prod_product_ingredients child_recipe
                  WHERE child_recipe.tenant_id=p.tenant_id AND child_recipe.product_id=p.id) AS product_has_composition
        FROM prod_option_items i
        JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.target_product_id
        WHERE i.tenant_id=? AND i.group_id=? AND i.target_type='product'
        ORDER BY i.sort_order ASC, i.id ASC`,
        [tenantId, id]
      );

      const itemProductIds = items
        .map((item) => Number(item.target_product_id))
        .filter((productId) => Number.isFinite(productId) && productId > 0);
      const itemCategoryMap = new Map();
      const itemVariantMap = new Map();
      if (itemProductIds.length) {
        const [categoryRows] = await db.query(
          `SELECT product_id, category_id
           FROM prod_product_categories
           WHERE tenant_id=? AND product_id IN (${itemProductIds.map(() => '?').join(',')})`,
          [tenantId, ...itemProductIds]
        );
        (Array.isArray(categoryRows) ? categoryRows : []).forEach((row) => {
          const productId = Number(row.product_id);
          const categoryId = Number(row.category_id);
          if (!Number.isFinite(productId) || productId <= 0) return;
          if (!Number.isFinite(categoryId) || categoryId <= 0) return;
          if (!itemCategoryMap.has(productId)) itemCategoryMap.set(productId, []);
          itemCategoryMap.get(productId).push(categoryId);
        });
        const [variantRows] = await db.query(
          `SELECT va.product_id, va.variant_group_id, va.default_value_index AS assignment_default_value_index,
                  vg.title, vg.\`values\` AS variant_values, vg.default_value_index AS group_default_value_index,
                  ${optionVariantExclusionsSql},
                  u.short_title AS unit_short_title, vg.unit_id
           FROM prod_variant_assignments va
           JOIN prod_variant_groups vg ON vg.tenant_id=va.tenant_id AND vg.id=va.variant_group_id
           LEFT JOIN prod_units u ON u.tenant_id=vg.tenant_id AND u.id=vg.unit_id
           WHERE va.tenant_id=? AND va.is_active=1 AND vg.is_active=1
             AND va.product_id IN (${itemProductIds.map(() => '?').join(',')})
           ORDER BY va.sort_order ASC, va.id ASC`,
          [tenantId, ...itemProductIds]
        );
        (Array.isArray(variantRows) ? variantRows : []).forEach((row) => {
          const productId = Number(row.product_id);
          if (!itemVariantMap.has(productId)) itemVariantMap.set(productId, []);
          itemVariantMap.get(productId).push({
            group_id: Number(row.variant_group_id),
            title: row.title,
            unit_id: row.unit_id == null ? null : Number(row.unit_id),
            excluded_value_indexes: readVariantValues(row.excluded).map(Number),
            values: readVariantValues(row.variant_values),
            unit_short_title: row.unit_short_title || '',
            default_value_index: row.assignment_default_value_index ?? row.group_default_value_index,
          });
        });
      }
      let excludedItemIds = new Set();
      const productSettingMap = new Map();
      if (Number.isFinite(scopedProductId) && scopedProductId > 0) {
        const [settingRows] = await db.query(
          `SELECT option_item_id, default_selected, is_locked, variant_override_enabled,
                  default_variant_group_id, default_variant_value_index, configuration_json
           FROM prod_option_item_product_settings
           WHERE tenant_id=? AND product_id=? AND group_id=?`,
          [tenantId, scopedProductId, id]
        );
        (Array.isArray(settingRows) ? settingRows : []).forEach((row) => {
          productSettingMap.set(Number(row.option_item_id), row);
        });
        try {
          const [excludedRows] = await db.query(
            `SELECT option_item_id
             FROM prod_option_item_exclusions
             WHERE tenant_id=? AND product_id=? AND group_id=?`,
            [tenantId, scopedProductId, id]
          );
          excludedItemIds = new Set(
            (Array.isArray(excludedRows) ? excludedRows : [])
              .map((row) => Number(row.option_item_id))
              .filter((itemId) => Number.isFinite(itemId) && itemId > 0)
          );
        } catch (error) {
          if (error?.code !== 'ER_NO_SUCH_TABLE' && error?.code !== 'ER_BAD_TABLE_ERROR') {
            throw error;
          }
        }
      }

      const [assignments] = await db.query(
        `SELECT a.*, p.name AS product_name, p.photos_json AS product_photos_json
         FROM prod_option_assignments a
         JOIN prod_products p ON p.tenant_id=a.tenant_id AND p.id=a.assign_id
         WHERE a.tenant_id=? AND a.group_id=? AND a.assign_type='product' AND a.is_active=1
         ORDER BY a.sort_order ASC, a.id ASC`,
        [tenantId, id]
      );

      if (scopedProductId > 0 && Number(group.is_composition) === 1 && !assignments.some(assignment => Number(assignment.assign_id) === scopedProductId)) {
        excludedItemIds = new Set(items.map(item => Number(item.id)));
      }
      if (!scopedProductId) {
        group.edit_revision = optionEditRevision(group, items);
        group.content_revision = optionEditRevision(group, items, false);
      }
      for (const item of items) {
        if (Number(item.is_active) !== 0) continue;
        const config = typeof item.configuration_json === 'string' ? JSON.parse(item.configuration_json) : item.configuration_json;
        if (!config?.disabled_variant) continue;
        const { disabled_variant, ...selection } = config;
        item.variant_issue = disabled_variant;
        item.configuration_json = Object.keys(selection).length ? selection : null;
      }
      const normalizedItems = items.map((item) => ({
        ...item,
        product_configuration_json: productSettingMap.get(Number(item.id))?.configuration_json ?? null,
        configuration_json: productSettingMap.get(Number(item.id))?.configuration_json ?? item.configuration_json,
        product_photos_json: helpers.safeJsonArray(item.product_photos_json),
        category_ids: itemCategoryMap.get(Number(item.target_product_id)) || [],
        available_variants: normalizeProductBlocksConfig(item.product_blocks_config_json).variants
          ? (itemVariantMap.get(Number(item.target_product_id)) || []) : [],
        is_excluded_for_product: excludedItemIds.has(Number(item.id)),
        default_source: productSettingMap.get(Number(item.id))?.default_selected == null ? 'group' : 'product',
        effective_default_selected: excludedItemIds.has(Number(item.id))
          ? false
          : Boolean(productSettingMap.get(Number(item.id))?.default_selected ?? item.default_selected),
        effective_default_variant_group_id: productSettingMap.get(Number(item.id))?.variant_override_enabled
          ? productSettingMap.get(Number(item.id)).default_variant_group_id
          : item.default_variant_group_id,
        effective_default_variant_value_index: productSettingMap.get(Number(item.id))?.variant_override_enabled
          ? productSettingMap.get(Number(item.id)).default_variant_value_index
          : item.default_variant_value_index,
        product_is_locked: Boolean(productSettingMap.get(Number(item.id))?.is_locked),
        product_default_selected: productSettingMap.get(Number(item.id))?.default_selected ?? null,
        product_variant_override_enabled: Boolean(productSettingMap.get(Number(item.id))?.variant_override_enabled),
        product_default_variant_group_id: productSettingMap.get(Number(item.id))?.default_variant_group_id ?? null,
        product_default_variant_value_index: productSettingMap.get(Number(item.id))?.default_variant_value_index ?? null,
      }));
      const visibleItemIds = normalizedItems
        .filter((item) => item.is_excluded_for_product !== true)
        .map((item) => Number(item.id))
        .filter((itemId) => Number.isFinite(itemId) && itemId > 0);

      return {
          group,
          items: normalizedItems,
          assignments,
          product_scope: Number.isFinite(scopedProductId) && scopedProductId > 0
            ? {
                product_id: scopedProductId,
                manual_item_filter: Number(assignments.find(row => Number(row.assign_id) === scopedProductId)?.manual_item_filter) === 1,
                excluded_item_ids: Array.from(excludedItemIds),
                visible_item_ids: visibleItemIds,
              }
            : null,
        };
  }

  async function lockOptionAssignmentProducts(conn, tenantId, ids) {
    if (!ids.length) return;
    await conn.query(
      `SELECT id FROM prod_products WHERE tenant_id=? AND id IN (${ids.map(() => '?').join(',')}) ORDER BY id FOR UPDATE`,
      [tenantId, ...ids]
    );
  }

  async function replaceProductPackaging(conn, tenantId, groupId, ids) {
    if (!ids.length) return [];
    const params = [tenantId, groupId, ...ids];
    const scope = `FROM prod_option_assignments a
      JOIN prod_option_groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id AND g.is_packaging=1
      WHERE a.tenant_id=? AND a.group_id<>? AND a.assign_type='product'
        AND a.assign_id IN (${ids.map(() => '?').join(',')})`;
    const [replaced] = await conn.query(`SELECT a.group_id, a.assign_id ${scope} AND a.is_active=1 FOR UPDATE`, params);
    if (replaced.length) await conn.query(`DELETE a ${scope} AND a.is_active=1`, params);
    return replaced;
  }

  router.get('/admin/options/groups/:id', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const data = await getAdminOptionGroupDetails(helpers.getTenantId(req), id, Number(req.query?.product_id || 0));
      res.json({ ok: true, data });
    } catch (error) {
      console.error(error);
      res.status(error.status || 500).json({ ok: false, error: error.status ? error.message : 'DB_ERROR' });
    }
  });

// Initialize only new composition relations; existing per-product choices stay intact.
async function excludeNewOptionItems(conn, tenantId, groupId, { productIds = [], targetIds = [] } = {}) {
  if (!productIds.length && !targetIds.length) return;
  const conditions = [];
  const params = [tenantId, groupId];
  if (productIds.length) {
    conditions.push(`g.is_composition=1 AND a.assign_id IN (${productIds.map(() => '?').join(',')})`);
    params.push(...productIds);
  }
  if (targetIds.length) {
    conditions.push(`(g.is_composition=1 OR a.manual_item_filter=1) AND i.target_product_id IN (${targetIds.map(() => '?').join(',')})`);
    params.push(...targetIds);
  }
  await conn.query(
    `INSERT INTO prod_option_item_exclusions (tenant_id, product_id, group_id, option_item_id)
     SELECT a.tenant_id, a.assign_id, a.group_id, i.id
     FROM prod_option_assignments a
     JOIN prod_option_groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id
     JOIN prod_option_items i ON i.tenant_id=a.tenant_id AND i.group_id=a.group_id
     WHERE a.tenant_id=? AND a.group_id=? AND a.assign_type='product' AND a.is_active=1
       AND i.target_type='product' AND (${conditions.join(' OR ')})
       AND NOT EXISTS (SELECT 1 FROM prod_option_item_exclusions e
         WHERE e.tenant_id=a.tenant_id AND e.product_id=a.assign_id AND e.group_id=a.group_id AND e.option_item_id=i.id)`,
    params
  );
}

  async function prepareOptionItemVariants(conn, tenantId, items, allowVariants) {
    const targetIds = items.map(item => Number(item.target_product_id));
    const variantGroupIds = [...new Set(items.flatMap(item =>
      [item.default_variant_group_id, item.configuration?.variant_group_id]).map(Number)
      .filter(id => Number.isInteger(id) && id > 0))];
    const groups = new Map();
    if (variantGroupIds.length) {
      const [variantRows] = await conn.query(
        `SELECT va.product_id, va.variant_group_id, JSON_LENGTH(vg.\`values\`) AS variant_count,
                ${optionVariantExclusionsSql}
         FROM prod_variant_assignments va
         JOIN prod_variant_groups vg ON vg.tenant_id=va.tenant_id AND vg.id=va.variant_group_id
         WHERE va.tenant_id=? AND va.is_active=1 AND vg.is_active=1
           AND va.product_id IN (${targetIds.map(() => '?').join(',')})
           AND va.variant_group_id IN (${variantGroupIds.map(() => '?').join(',')})`,
        [tenantId, ...targetIds, ...variantGroupIds]
      );
      for (const row of variantRows) groups.set(`${row.product_id}:${row.variant_group_id}`, {
        length: Number(row.variant_count),
        excluded: new Set((typeof row.excluded === 'string' ? JSON.parse(row.excluded) : row.excluded || []).map(Number)),
      });
    }
    const disabled = [];
    for (const item of items) {
      const productId = Number(item.target_product_id);
      delete item.variant_issue;
      const invalid = (id, index) => {
        if (id == null && index == null) return false;
        const group = groups.get(`${productId}:${Number(id)}`);
        return !group || index == null || !Number.isInteger(Number(index)) ||
          Number(index) < 0 || Number(index) >= group.length || group.excluded.has(Number(index));
      };
      item.is_active = helpers.toBool(item.is_active, true) ? 1 : 0;
      const config = item.configuration;
      if ((!allowVariants && item.default_variant_group_id != null) ||
          invalid(item.default_variant_group_id, item.default_variant_value_index) ||
          invalid(config?.variant_group_id, config?.variant_value_index)) {
        const source = invalid(item.default_variant_group_id, item.default_variant_value_index)
          ? [item.default_variant_group_id, item.default_variant_value_index]
          : [config?.variant_group_id ?? item.default_variant_group_id, config?.variant_value_index ?? item.default_variant_value_index];
        const group = groups.get(`${productId}:${Number(source[0])}`);
        item.variant_issue = { group_id: source[0], index: source[1], reason: !allowVariants ? 'disabled'
          : !group ? 'missing' : group.excluded.has(Number(source[1])) ? 'excluded' : 'invalid' };
        disabled.push(productId);
        item.is_active = 0;
        item.default_variant_group_id = null;
        item.default_variant_value_index = null;
        if (config) item.configuration = { ...config, variant_group_id: null, variant_value_index: null };
      }
    }
    return disabled;
  }

router.post('/admin/options/group-bundle', async (req, res) => {
  const tenantId = helpers.getTenantId(req);
  const group = req.body.group || req.body || {};
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const assignments = Array.isArray(req.body.assignments) ? req.body.assignments : [];

  const title = helpers.strOrNull(group.title);
  if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });

  const isPackaging = helpers.toBool(group.is_packaging, false);
  const componentDefault = !isPackaging && helpers.toBool(group.is_component_default, true);
  const hidePackagingPrice = isPackaging && helpers.toBool(group.hide_packaging_price, false);
  const packagingAddSeparately = isPackaging && helpers.toBool(group.packaging_add_separately, false);
  const isComposition = !isPackaging && helpers.toBool(group.is_composition, false);
  const selectionType = isPackaging || isComposition || group.selection_type === 'multiple' ? 'multiple' : 'single';

  const minSelect = helpers.numOrNull(group.min_select) ?? 0;
  const maxSelect = helpers.numOrNull(group.max_select);
  if (!Number.isInteger(minSelect) || minSelect < 0 ||
      (maxSelect != null && (!Number.isInteger(maxSelect) || maxSelect < minSelect))) {
    return res.status(400).json({ ok: false, error: 'INVALID_GROUP_LIMITS' });
  }
  const isActive = helpers.toBool(group.is_active, true) ? 1 : 0;

  // ✅ is_required только для single
  const isRequired =
    isPackaging ? 1 : selectionType === 'single'
      ? (helpers.toBool(group.is_required, true) ? 1 : 0)
      : 0;

  // ✅ allow_variants (переключатель вариантов у пунктов опции)
  const allowVariants = helpers.toBool(group.allow_variants, false) ? 1 : 0;

  const outOfStockAction = helpers.numOrNull(group.out_of_stock_action) ?? 1;

  const sortOrder = helpers.numOrNull(group.sort_order) ?? 0;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const targetIds = items.map((item) => Number(item.target_product_id));
    const assignIds = assignments.map((assignment) => Number(assignment.assign_id));
    const allProductIds = [...new Set([...targetIds, ...assignIds])];
    if (allProductIds.some((id) => !Number.isInteger(id) || id <= 0) ||
        new Set(targetIds).size !== targetIds.length ||
        new Set(assignIds).size !== assignIds.length) throw new Error('INVALID_PRODUCT_IDS');
    if (allProductIds.length) {
      const [productRows] = await conn.query(
        `SELECT id FROM prod_products WHERE tenant_id=? AND id IN (${allProductIds.map(() => '?').join(',')})`,
        [tenantId, ...allProductIds]
      );
      if (productRows.length !== allProductIds.length) throw new Error('INVALID_PRODUCT_IDS');
    }
    if (isPackaging) items.forEach(item => { item.default_selected = 1; });
    const selectedCount = items.filter((item) => helpers.toBool(item.default_selected, false)).length;
    if (isPackaging && (targetIds.some(id => assignIds.includes(id)) ||
        (isActive && assignments.length && !selectedCount) ||
        items.some(item => Number(item.qty_min ?? 1) !== Number(item.qty_max ?? 1)))) {
      throw new Error('INVALID_PACKAGING_CONFIGURATION');
    }
    const disabledItems = await prepareOptionItemVariants(conn, tenantId, items, allowVariants);
    for (const item of items) {
      const qtyMin = helpers.numOrNull(item.qty_min) ?? 1;
      item.configuration = await normalizeProductConfiguration(conn, tenantId, Number(item.target_product_id), item.configuration, 0, false, true);
      const qtyMax = helpers.numOrNull(item.qty_max) ?? 1;
      if (!Number.isInteger(qtyMin) || !Number.isInteger(qtyMax) || qtyMin < 1 || qtyMax < qtyMin) {
        throw Object.assign(new Error('INVALID_ITEM_LIMITS'), { productId: Number(item.target_product_id) });
      }
    }

    const [result] = await conn.query(
      `INSERT INTO prod_option_groups
       (tenant_id, title, selection_type, min_select, max_select, is_active, is_required, allow_variants, out_of_stock_action, sort_order, is_packaging, is_component_default, hide_packaging_price, packaging_add_separately, is_composition)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [tenantId, title, selectionType, minSelect, maxSelect, isActive, isRequired, allowVariants, outOfStockAction,
        sortOrder, Number(isPackaging), Number(componentDefault), Number(hidePackagingPrice), Number(packagingAddSeparately), Number(isComposition)]
    );
    const groupId = result.insertId;

    if (items.length) {
      const values = items.map((item, idx) => {
        const priceMode = item.price_mode === 'fixed' ? 'fixed' : 'from_target';

        // ⚠️ ВАЖНО: price_value не должен быть NULL
        // fixed -> обязателен price_value
        // from_target -> ставим 0 (или можно цену target, если у тебя такая логика отдельно)
        let priceValue = 0;
        if (priceMode === 'fixed') {
          const v = helpers.numOrNull(item.price_value);
          if (v == null) throw Object.assign(new Error('PRICE_VALUE_REQUIRED'), { productId: Number(item.target_product_id) });
          priceValue = v;
        }

        return [
          tenantId,
          groupId,
          'product',
          Number(item.target_product_id),
          priceMode,
          priceValue,
          helpers.numOrNull(item.qty_min) ?? 1,
          helpers.numOrNull(item.qty_max) ?? 1,
          item.is_active,
          helpers.numOrNull(item.sort_order) ?? idx * 10,
          helpers.toBool(item.default_selected, false) ? 1 : 0,
          item.default_variant_group_id == null ? null : Number(item.default_variant_group_id),
          item.default_variant_value_index == null ? null : Number(item.default_variant_value_index),
          item.variant_issue ? JSON.stringify({ ...item.configuration, disabled_variant: item.variant_issue })
            : item.configuration == null ? null : JSON.stringify(item.configuration)
        ];
      });

      await conn.query(
        `INSERT INTO prod_option_items
         (tenant_id, group_id, target_type, target_product_id, price_mode, price_value, qty_min, qty_max, is_active, sort_order,
          default_selected, default_variant_group_id, default_variant_value_index, configuration_json)
         VALUES ?`,
        [values]
      );
    }

    const assignedProductIds = assignments.map(assignment => Number(assignment.assign_id));
    let replaced = [];
    if (isPackaging) {
      await lockOptionAssignmentProducts(conn, tenantId, assignedProductIds);
      replaced = await replaceProductPackaging(conn, tenantId, groupId, assignedProductIds);
    }
    if (assignments.length) {
      const values = assignments.map((assignment, idx) => ([
        tenantId,
        groupId,
        'product',
        Number(assignment.assign_id),
        helpers.numOrNull(assignment.priority) ?? 0,
        helpers.numOrNull(assignment.sort_order) ?? idx * 10,
        helpers.numOrNull(assignment.out_of_stock_action) ?? 1,
        1
      ]));
      await conn.query(
        `INSERT INTO prod_option_assignments
         (tenant_id, group_id, assign_type, assign_id, priority, sort_order, out_of_stock_action, is_active)
         VALUES ?
         ON DUPLICATE KEY UPDATE
           priority=VALUES(priority),
           sort_order=VALUES(sort_order),
           out_of_stock_action=VALUES(out_of_stock_action)`,
        [values]
      );
    }

    await excludeNewOptionItems(conn, tenantId, groupId, { productIds: assignedProductIds });
    await conn.commit();
    req.__catalogAffectedProductIds = assignedProductIds;
    res.json({ ok: true, id: groupId, replaced, disabledItems });
  } catch (e) {
    await conn.rollback();
    console.error(e);

    if (/^(INVALID_|PRICE_VALUE_REQUIRED)/.test(String(e?.message))) {
      return res.status(400).json({ ok: false, error: e.message, product_id: e.productId ?? e.pricingContext?.product_id });
    }

    res.status(500).json({ ok: false, error: 'DB_ERROR' });
  } finally {
    conn.release();
  }
});

router.patch('/admin/options/groups/:id', async (req, res) => {
  try {
    const tenantId = helpers.getTenantId(req);
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

    const fields = [];
    const values = [];

    // будем знать, к чему переключили тип (если переключили)
    let nextSelectionType = null;

    if (Object.prototype.hasOwnProperty.call(req.body, 'title')) {
      const title = helpers.strOrNull(req.body.title);
      if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });
      fields.push('title=?');
      values.push(title);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'selection_type')) {
      nextSelectionType = req.body.selection_type === 'multiple' ? 'multiple' : 'single';
      fields.push('selection_type=?');
      values.push(nextSelectionType);

      // ✅ если перевели в multiple — required всегда 0
      if (nextSelectionType === 'multiple') {
        fields.push('is_required=?');
        values.push(0);
      }
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'min_select')) {
      fields.push('min_select=?');
      values.push(helpers.numOrNull(req.body.min_select) ?? 0);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'max_select')) {
      fields.push('max_select=?');
      values.push(helpers.numOrNull(req.body.max_select));
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'is_active')) {
      fields.push('is_active=?');
      values.push(helpers.toBool(req.body.is_active, true) ? 1 : 0);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'allow_variants')) {
      fields.push('allow_variants=?');
      values.push(helpers.toBool(req.body.allow_variants, false) ? 1 : 0);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'out_of_stock_action')) {
      const outOfStockAction = helpers.numOrNull(req.body.out_of_stock_action);
      if (outOfStockAction != null) {
        fields.push('out_of_stock_action=?');
        values.push(outOfStockAction);
      }
    }

    // ✅ is_required только для single
    if (Object.prototype.hasOwnProperty.call(req.body, 'is_required')) {
      const incoming = helpers.toBool(req.body.is_required, true) ? 1 : 0;

      // если тип в этом же PATCH не задан — аккуратно обновляем,
      // но только если группа по факту single (проверим в БД)
      if (nextSelectionType == null) {
        const [[row]] = await db.query(
          'SELECT selection_type FROM prod_option_groups WHERE tenant_id=? AND id=? LIMIT 1',
          [tenantId, id]
        );
        const currentType = row?.selection_type === 'multiple' ? 'multiple' : 'single';
        if (currentType === 'single') {
          fields.push('is_required=?');
          values.push(incoming);
        } else {
          // multiple -> принудительно 0
          fields.push('is_required=?');
          values.push(0);
        }
      } else {
        // тип задан в этом запросе
        if (nextSelectionType === 'single') {
          fields.push('is_required=?');
          values.push(incoming);
        } else {
          fields.push('is_required=?');
          values.push(0);
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'sort_order')) {
      fields.push('sort_order=?');
      values.push(helpers.numOrNull(req.body.sort_order) ?? 0);
    }

    if (!fields.length) return res.json({ ok: true });

    values.push(tenantId, id);
    await db.query(
      `UPDATE prod_option_groups
       SET ${fields.join(', ')}
       WHERE tenant_id=? AND id=?`,
      values
    );

    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: 'DB_ERROR' });
  }
});

  router.put('/admin/options/groups/:id', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const groupId = Number(req.params.id);
    const groupInput = req.body?.group;
    const items = req.body?.items;
    const assignments = req.body?.assignments;
    if (!Number.isInteger(groupId) || groupId <= 0 || !groupInput ||
        !Array.isArray(items) || !Array.isArray(assignments)) {
      return res.status(400).json({ ok: false, error: 'INVALID_GROUP_DRAFT' });
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [[currentGroup]] = await conn.query(
        'SELECT * FROM prod_option_groups WHERE tenant_id=? AND id=? LIMIT 1 FOR UPDATE',
        [tenantId, groupId]
      );
      if (!currentGroup) {
        await conn.rollback();
        return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      }
      const title = helpers.strOrNull(groupInput.title);
      const [oldItems] = await conn.query(
        "SELECT * FROM prod_option_items WHERE tenant_id=? AND group_id=? AND target_type='product' FOR UPDATE",
        [tenantId, groupId]
      );
      if (req.body.expected_edit_revision !== optionEditRevision(currentGroup, oldItems)) {
        await conn.rollback();
        return res.status(409).json({ ok: false, error: 'OPTION_GROUP_CHANGED' });
      }
      const isPackaging = helpers.toBool(groupInput.is_packaging, Number(currentGroup.is_packaging) === 1);
      const componentDefault = !isPackaging && helpers.toBool(groupInput.is_component_default, Number(currentGroup.is_component_default) === 1);
      const hidePackagingPrice = isPackaging && helpers.toBool(groupInput.hide_packaging_price, Number(currentGroup.hide_packaging_price) === 1);
      const packagingAddSeparately = isPackaging && helpers.toBool(groupInput.packaging_add_separately, Number(currentGroup.packaging_add_separately) === 1);
      const isComposition = !isPackaging && helpers.toBool(groupInput.is_composition, Number(currentGroup.is_composition) === 1);
      const selectionType = isPackaging || isComposition || groupInput.selection_type === 'multiple' ? 'multiple' : 'single';
      const minSelect = helpers.numOrNull(groupInput.min_select) ?? 0;
      const maxSelect = helpers.numOrNull(groupInput.max_select);
      const allowVariants = helpers.toBool(groupInput.allow_variants, false) ? 1 : 0;
      if (!title || !Number.isInteger(minSelect) || minSelect < 0 ||
          (maxSelect != null && (!Number.isInteger(maxSelect) || maxSelect < minSelect))) {
        throw new Error('INVALID_GROUP_LIMITS');
      }
      const targetIds = items.map((item) => Number(item.target_product_id));
      const assignedIds = assignments.map((assignment) => Number(assignment.assign_id));
      const allProductIds = [...new Set([...targetIds, ...assignedIds])];
      if (allProductIds.some((id) => !Number.isInteger(id) || id <= 0) ||
          new Set(targetIds).size !== targetIds.length ||
          new Set(assignedIds).size !== assignedIds.length) {
        throw new Error('INVALID_PRODUCT_IDS');
      }
      if (allProductIds.length) {
        const [productRows] = await conn.query(
          `SELECT id FROM prod_products WHERE tenant_id=? AND id IN (${allProductIds.map(() => '?').join(',')})`,
          [tenantId, ...allProductIds]
        );
        if (productRows.length !== allProductIds.length) throw new Error('INVALID_PRODUCT_IDS');
      }
      if (isPackaging) items.forEach(item => { item.default_selected = 1; });
      const selectedCount = items.filter((item) => helpers.toBool(item.default_selected, false)).length;
      if (isPackaging && (targetIds.some(id => assignedIds.includes(id)) ||
          (helpers.toBool(groupInput.is_active, true) && assignments.length && !selectedCount) ||
          items.some(item => Number(item.qty_min ?? 1) !== Number(item.qty_max ?? 1)))) {
        throw new Error('INVALID_PACKAGING_CONFIGURATION');
      }
      const disabledItems = await prepareOptionItemVariants(conn, tenantId, items, allowVariants);
      for (const item of items) {
        const min = helpers.numOrNull(item.qty_min) ?? 1;
        const max = helpers.numOrNull(item.qty_max) ?? 1;
        if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min) {
          throw Object.assign(new Error('INVALID_ITEM_LIMITS'), { productId: Number(item.target_product_id) });
        }
        if (item.price_mode === 'fixed' && helpers.numOrNull(item.price_value) == null) {
          throw Object.assign(new Error('PRICE_VALUE_REQUIRED'), { productId: Number(item.target_product_id) });
        }
      }
      await conn.query(
        `UPDATE prod_option_groups
         SET title=?, selection_type=?, min_select=?, max_select=?, is_active=?, is_required=?,
             allow_variants=?, out_of_stock_action=?, sort_order=?, is_packaging=?, is_component_default=?, hide_packaging_price=?, packaging_add_separately=?, is_composition=?
         WHERE tenant_id=? AND id=?`,
        [title, selectionType, minSelect, maxSelect,
          helpers.toBool(groupInput.is_active, true) ? 1 : 0,
          isPackaging || (selectionType === 'single' && helpers.toBool(groupInput.is_required, true)) ? 1 : 0,
          allowVariants, helpers.numOrNull(groupInput.out_of_stock_action) ?? 1,
          helpers.numOrNull(groupInput.sort_order) ?? 0, Number(isPackaging), Number(componentDefault),
          Number(hidePackagingPrice), Number(packagingAddSeparately), Number(isComposition), tenantId, groupId]
      );
      const newTargetIds = targetIds.filter(id => !oldItems.some(item => Number(item.target_product_id) === id));
      const oldItemByProduct = new Map(oldItems.map((row) => [Number(row.target_product_id), Number(row.id)]));
      const oldItemRows = new Map(oldItems.map(row => [Number(row.target_product_id), row]));
      for (const [index, item] of items.entries()) {
        const productId = Number(item.target_product_id);
        const oldItem = oldItemRows.get(productId);
        if (Number(oldItem?.is_active) === 0 && item.enable_after_variant_fix !== true) item.is_active = 0;
        const oldConfiguration = typeof oldItem?.configuration_json === 'string'
          ? JSON.parse(oldItem.configuration_json) : oldItem?.configuration_json ?? null;
        const issue = item.is_active ? null : item.variant_issue || oldConfiguration?.disabled_variant;
        if (oldConfiguration?.disabled_variant) {
          delete oldConfiguration.disabled_variant;
        }
        // The picker sends ingredient IDs and quantities without the saved display metadata.
        const sameConfiguration = !!oldItem && !item.variant_issue && !item.enable_after_variant_fix && !oldConfiguration?.option_items?.length
          && !oldConfiguration?.option_item_ids?.length && (
            isDeepStrictEqual(oldConfiguration, item.configuration ?? null)
            || (Array.isArray(oldConfiguration?.ingredients) && Array.isArray(item.configuration?.ingredients)
              && oldConfiguration.variant_group_id === item.configuration.variant_group_id
              && oldConfiguration.variant_value_index === item.configuration.variant_value_index
              && oldConfiguration.ingredients.length === item.configuration.ingredients.length
              && oldConfiguration.ingredients.every((row, i) =>
                row.ingredient_id === item.configuration.ingredients[i]?.ingredient_id
                && row.quantity === item.configuration.ingredients[i]?.quantity))
          );
        const configuration = sameConfiguration ? oldConfiguration
          : await normalizeProductConfiguration(conn, tenantId, productId, item.configuration, 0, false, true);
        const priceMode = item.price_mode === 'fixed' ? 'fixed' : 'from_target';
        const values = [priceMode, priceMode === 'fixed' ? Number(item.price_value) : 0,
          helpers.numOrNull(item.qty_min) ?? 1, helpers.numOrNull(item.qty_max) ?? 1,
          helpers.toBool(item.default_selected, false) ? 1 : 0,
          item.default_variant_group_id == null ? null : Number(item.default_variant_group_id),
          item.default_variant_value_index == null ? null : Number(item.default_variant_value_index),
          helpers.numOrNull(item.sort_order) ?? index * 10, issue ? JSON.stringify({ ...configuration, disabled_variant: issue })
            : configuration == null ? null : JSON.stringify(configuration)];
        const oldId = oldItemByProduct.get(productId);
        if (oldId) {
          const fields = ['price_mode', 'price_value', 'qty_min', 'qty_max', 'default_selected',
            'default_variant_group_id', 'default_variant_value_index', 'sort_order'];
          if (sameConfiguration && Number(oldItem.is_active) === item.is_active && fields.every((field, index) => values[index] == null
              ? oldItem[field] == null : String(values[index]) === String(oldItem[field]))) {
            oldItemByProduct.delete(productId);
            continue;
          }
          await conn.query(
            `UPDATE prod_option_items SET price_mode=?, price_value=?, qty_min=?, qty_max=?,
               default_selected=?, default_variant_group_id=?, default_variant_value_index=?, sort_order=?, configuration_json=?, is_active=?
             WHERE tenant_id=? AND id=?`,
            [...values, item.is_active, tenantId, oldId]
          );
          oldItemByProduct.delete(productId);
        } else {
          await conn.query(
            `INSERT INTO prod_option_items
             (tenant_id, group_id, target_type, target_product_id, price_mode, price_value,
              qty_min, qty_max, default_selected, default_variant_group_id,
              default_variant_value_index, sort_order, configuration_json, is_active)
             VALUES (?, ?, 'product', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [tenantId, groupId, productId, ...values, item.is_active]
          );
        }
      }
      if (oldItemByProduct.size) {
        const removedIds = [...oldItemByProduct.values()];
        await conn.query(
          `DELETE FROM prod_option_items WHERE tenant_id=? AND group_id=? AND id IN (${removedIds.map(() => '?').join(',')})`,
          [tenantId, groupId, ...removedIds]
        );
      }
      if (isPackaging) await lockOptionAssignmentProducts(conn, tenantId, assignedIds);
      const [oldAssignments] = await conn.query(
        "SELECT id, assign_id, is_active FROM prod_option_assignments WHERE tenant_id=? AND group_id=? AND assign_type='product' FOR UPDATE",
        [tenantId, groupId]
      );
      const oldAssignmentByProduct = new Map(oldAssignments.map(row => [Number(row.assign_id), row]));
      const activeIds = new Set(oldAssignments.filter(row => Number(row.is_active) === 1).map(row => Number(row.assign_id)));
      const expected = req.body.expected_assignment_ids;
      if (Array.isArray(expected)
        ? expected.length !== activeIds.size || expected.some(id => !activeIds.has(Number(id)))
        : assignedIds.some(id => oldAssignmentByProduct.has(id) && !activeIds.has(id))) {
        await conn.rollback();
        return res.status(409).json({ ok: false, error: 'OPTION_ASSIGNMENTS_CHANGED' });
      }
      const replaced = isPackaging ? await replaceProductPackaging(conn, tenantId, groupId,
        assignedIds.filter(id => Number(currentGroup.is_packaging) !== 1 || Number(oldAssignmentByProduct.get(id)?.is_active) !== 1)) : [];
      for (const [index, assignment] of assignments.entries()) {
        const productId = Number(assignment.assign_id);
        const values = [helpers.numOrNull(assignment.priority) ?? 0,
          helpers.numOrNull(assignment.sort_order) ?? index * 10,
          helpers.numOrNull(assignment.out_of_stock_action) ?? 1];
        const oldId = oldAssignmentByProduct.get(productId)?.id;
        if (oldId) {
          await conn.query(
            'UPDATE prod_option_assignments SET priority=?, sort_order=?, out_of_stock_action=?, is_active=1 WHERE tenant_id=? AND id=?',
            [...values, tenantId, oldId]
          );
          oldAssignmentByProduct.delete(productId);
        } else {
          await conn.query(
            `INSERT INTO prod_option_assignments
             (tenant_id, group_id, assign_type, assign_id, priority, sort_order, out_of_stock_action, is_active)
             VALUES (?,?,'product',?,?,?,?,1)`,
            [tenantId, groupId, productId, ...values]
          );
        }
      }
      const removedIds = [...oldAssignmentByProduct.values()].filter(row => Number(row.is_active) === 1).map(row => row.id);
      if (removedIds.length) {
        await conn.query(
          `DELETE FROM prod_option_assignments WHERE tenant_id=? AND group_id=? AND id IN (${removedIds.map(() => '?').join(',')})`,
          [tenantId, groupId, ...removedIds]
        );
      }
      if (!isPackaging && Number(componentDefault) !== Number(currentGroup.is_component_default)) {
        await conn.query(
          "UPDATE prod_option_assignments SET is_component=NULL WHERE tenant_id=? AND group_id=? AND assign_type='product'",
          [tenantId, groupId]
        );
      }
      await excludeNewOptionItems(conn, tenantId, groupId, {
        productIds: assignedIds.filter(id => !activeIds.has(id)),
        targetIds: newTargetIds,
      });
      await conn.commit();
      req.__catalogAffectedProductIds = [...new Set([...assignedIds, ...activeIds])];
      return res.json({ ok: true, replaced, disabledItems });
    } catch (error) {
      await conn.rollback();
      if (/^(INVALID_|PRICE_VALUE_REQUIRED)/.test(String(error?.message))) {
        return res.status(400).json({ ok: false, error: error.message, product_id: error.productId ?? error.pricingContext?.product_id });
      }
      console.error(error);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  async function tableExists(conn, tableName) {
    const [[row]] = await conn.query(
      `SELECT COUNT(*) AS cnt
       FROM information_schema.tables
       WHERE table_schema=DATABASE() AND table_name=?`,
      [tableName]
    );
    return Boolean(row && row.cnt);
  }

  router.delete('/admin/options/groups/:id', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();

      const [[group]] = await conn.query(
        'SELECT id FROM prod_option_groups WHERE tenant_id=? AND id=? LIMIT 1 FOR UPDATE',
        [tenantId, id]
      );
      if (!group) {
        await conn.rollback();
        return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      }

      // Каскадное удаление всех связей опции
      await conn.query(
        'DELETE FROM prod_option_item_product_settings WHERE tenant_id=? AND group_id=?',
        [tenantId, id]
      );
      await conn.query(
        'DELETE FROM prod_option_item_exclusions WHERE tenant_id=? AND group_id=?',
        [tenantId, id]
      );
      // Удаляем items
      await conn.query(
        'DELETE FROM prod_option_items WHERE tenant_id=? AND group_id=?',
        [tenantId, id]
      );

      // Удаляем assignments
      await conn.query(
        'DELETE FROM prod_option_assignments WHERE tenant_id=? AND group_id=?',
        [tenantId, id]
      );

      // Удаляем overrides (если таблица существует)
      if (await tableExists(conn, 'prod_option_overrides')) {
        await conn.query(
          'DELETE FROM prod_option_overrides WHERE tenant_id=? AND group_id=?',
          [tenantId, id]
        );
      }

      // Удаляем exclusions (если таблица существует)
      if (await tableExists(conn, 'prod_option_exclusions')) {
        await conn.query(
          'DELETE FROM prod_option_exclusions WHERE tenant_id=? AND group_id=?',
          [tenantId, id]
        );
      }

      // Удаляем саму группу опций
      await conn.query(
        'DELETE FROM prod_option_groups WHERE tenant_id=? AND id=?',
        [tenantId, id]
      );

      await conn.commit();
      res.json({ ok: true });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.post('/admin/options/groups/:id/items', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const groupId = Number(req.params.id);
    if (!Number.isFinite(groupId) || groupId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ ok: false, error: 'EMPTY' });
    const targetIds = Array.from(new Set(items.map((x) => Number(x.target_product_id)).filter((x) => Number.isFinite(x) && x > 0)));
    if (!targetIds.length) return res.status(400).json({ ok: false, error: 'EMPTY' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [existing] = await conn.query(
        `SELECT id, target_product_id
         FROM prod_option_items
         WHERE tenant_id=? AND group_id=? AND target_type='product'
           AND target_product_id IN (${targetIds.map(() => '?').join(',')})`,
        [tenantId, groupId, ...targetIds]
      );
      const map = new Map(existing.map((row) => [Number(row.target_product_id), row]));
      const added = [];
      const updated = [];

      for (const item of items) {
        const targetId = Number(item.target_product_id);
        if (!Number.isFinite(targetId) || targetId <= 0) continue;
        const row = map.get(targetId);
        const priceMode = item.price_mode === 'fixed' ? 'fixed' : 'from_target';
        // Унифицировано: для from_target используем 0 (как в bundle-endpoint)
        const priceValue = priceMode === 'fixed' ? (helpers.numOrNull(item.price_value) ?? 0) : 0;
        const qtyMin = helpers.numOrNull(item.qty_min) ?? 1;
        const qtyMax = helpers.numOrNull(item.qty_max) ?? 1;
        const sortOrder = helpers.numOrNull(item.sort_order) ?? 0;

        if (!row) {
          await conn.query(
            `INSERT INTO prod_option_items
             (tenant_id, group_id, target_type, target_product_id, price_mode, price_value, qty_min, qty_max, is_active, sort_order)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [tenantId, groupId, 'product', targetId, priceMode, priceValue, qtyMin, qtyMax, 1, sortOrder]
          );
          added.push(targetId);
          continue;
        }

        await conn.query(
          `UPDATE prod_option_items
           SET price_mode=?, price_value=?, qty_min=?, qty_max=?, sort_order=?
           WHERE tenant_id=? AND id=?`,
          [priceMode, priceValue, qtyMin, qtyMax, sortOrder, tenantId, row.id]
        );
        updated.push(targetId);
      }

      await excludeNewOptionItems(conn, tenantId, groupId, { targetIds: added });
      await conn.commit();
      res.json({ ok: true, added, updated });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.patch('/admin/options/items/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const fields = [];
      const values = [];

      if (Object.prototype.hasOwnProperty.call(req.body, 'price_mode')) {
        const priceMode = req.body.price_mode === 'fixed' ? 'fixed' : 'from_target';
        fields.push('price_mode=?');
        values.push(priceMode);
        if (Object.prototype.hasOwnProperty.call(req.body, 'price_value')) {
          // Унифицировано: для from_target используем 0
          values.push(priceMode === 'fixed' ? (helpers.numOrNull(req.body.price_value) ?? 0) : 0);
          fields.push('price_value=?');
        }
      } else if (Object.prototype.hasOwnProperty.call(req.body, 'price_value')) {
        fields.push('price_value=?');
        values.push(helpers.numOrNull(req.body.price_value) ?? 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'qty_min')) {
        fields.push('qty_min=?');
        values.push(helpers.numOrNull(req.body.qty_min) ?? 1);
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'qty_max')) {
        fields.push('qty_max=?');
        values.push(helpers.numOrNull(req.body.qty_max) ?? 1);
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'sort_order')) {
        fields.push('sort_order=?');
        values.push(helpers.numOrNull(req.body.sort_order) ?? 0);
      }

      if (!fields.length) return res.json({ ok: true });

      values.push(tenantId, id);
      await db.query(
        `UPDATE prod_option_items
         SET ${fields.join(', ')}
         WHERE tenant_id=? AND id=?`,
        values
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/options/items/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      await db.query(
        `DELETE FROM prod_option_items
         WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/options/groups/:id/assignments', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const groupId = Number(req.params.id);
    if (!Number.isFinite(groupId) || groupId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
    const assignIds = Array.isArray(req.body.assign_ids) ? req.body.assign_ids : [];
    const assignmentObjects = Array.isArray(req.body.assignments) ? req.body.assignments : [];
    const normalizedAssignments = assignmentObjects
      .map((item) => ({
        assign_id: Number(item.assign_id ?? item.id),
        out_of_stock_action: helpers.numOrNull(item.out_of_stock_action) ?? 1,
        priority: helpers.numOrNull(item.priority) ?? 0,
        sort_order: helpers.numOrNull(item.sort_order) ?? 0,
      }))
      .filter((item) => Number.isFinite(item.assign_id) && item.assign_id > 0);
    const assignmentMap = new Map(normalizedAssignments.map((item) => [item.assign_id, item]));
    const norm = Array.from(
      new Set([
        ...assignIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0),
        ...normalizedAssignments.map((item) => item.assign_id),
      ])
    );
    if (!norm.length) return res.status(400).json({ ok: false, error: 'EMPTY' });

      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [[group]] = await conn.query("SELECT is_packaging FROM prod_option_groups WHERE tenant_id=? AND id=? FOR UPDATE", [tenantId, groupId]);
        if (Number(group?.is_packaging) === 1) await lockOptionAssignmentProducts(conn, tenantId, norm);
        const [existing] = await conn.query(
        `SELECT id, assign_id, is_active
         FROM prod_option_assignments
         WHERE tenant_id=? AND group_id=? AND assign_type='product'
           AND assign_id IN (${norm.map(() => '?').join(',')})`,
        [tenantId, groupId, ...norm]
      );
      const map = new Map(existing.map((row) => [Number(row.assign_id), row]));

      const added = [];
      const skipped = [];

      for (const id of norm) {
        const row = map.get(id);
        if (!row) {
          const payload = assignmentMap.get(id) || { out_of_stock_action: 1, priority: 0, sort_order: 0 };
          await conn.query(
            `INSERT INTO prod_option_assignments
             (tenant_id, group_id, assign_type, assign_id, priority, sort_order, out_of_stock_action, is_active)
             VALUES (?,?,?,?,?,?,?,1)`,
            [tenantId, groupId, 'product', id, payload.priority, payload.sort_order, payload.out_of_stock_action]
          );
          added.push(id);
          continue;
        }
        if (Number(group?.is_packaging) === 1 && Number(row.is_active) !== 1) {
          await conn.query('UPDATE prod_option_assignments SET is_active=1 WHERE tenant_id=? AND id=?', [tenantId, row.id]);
          added.push(id);
        } else {
          skipped.push(id);
        }
      }

      const replaced = Number(group?.is_packaging) === 1 ? await replaceProductPackaging(conn, tenantId, groupId, added) : [];
      await excludeNewOptionItems(conn, tenantId, groupId, { productIds: added.filter(id => !map.has(id)) });
      await conn.commit();
      req.__catalogAffectedProductIds = added;
      res.json({ ok: true, added, skipped, replaced });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.patch('/admin/options/assignments/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const priority = helpers.numOrNull(req.body.priority);
      const sortOrder = helpers.numOrNull(req.body.sort_order);
      const outOfStockAction = helpers.numOrNull(req.body.out_of_stock_action);

      await db.query(
        `UPDATE prod_option_assignments
         SET priority=COALESCE(?, priority),
             sort_order=COALESCE(?, sort_order),
             out_of_stock_action=COALESCE(?, out_of_stock_action)
         WHERE tenant_id=? AND id=?`,
        [priority, sortOrder, outOfStockAction, tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/options/assignments/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      await db.query(
        `DELETE FROM prod_option_assignments
         WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Variants: groups/discount_tiers/assignments
  // ------------------------------
  router.get('/admin/variants/groups', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const [rows] = await db.query(
        `SELECT g.*,
                (SELECT COUNT(*) FROM prod_variant_assignments a WHERE a.tenant_id=g.tenant_id AND a.variant_group_id=g.id AND a.is_active=1) AS assignments_count
         FROM prod_variant_groups g
         WHERE g.tenant_id=?
         ORDER BY g.sort_order ASC, g.id ASC`,
        [tenantId]
      );
      for (const r of rows) {
        r.values = readVariantValues(r.values);
      }
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/variants/groups/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      const scopedProductId = Number(req.query?.product_id || 0);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const [[group]] = await db.query(
        'SELECT * FROM prod_variant_groups WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (!group) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });

      group.values = readVariantValues(group.values);
      group.default_value_index = group.default_value_index != null ? Number(group.default_value_index) : null;
      
      // debug log removed

      const [tiers] = await db.query(
        `SELECT * FROM prod_variant_discount_tiers
         WHERE tenant_id=? AND variant_group_id=?
         ORDER BY sort_order ASC, min_quantity ASC, id ASC`,
        [tenantId, id]
      );

      let excludedValueIndexes = new Set();
      if (Number.isFinite(scopedProductId) && scopedProductId > 0) {
        try {
          const [excludedRows] = await db.query(
            `SELECT value_index
             FROM prod_variant_value_exclusions
             WHERE tenant_id=? AND product_id=? AND variant_group_id=?`,
            [tenantId, scopedProductId, id]
          );
          excludedValueIndexes = new Set(
            (Array.isArray(excludedRows) ? excludedRows : [])
              .map((row) => Number(row.value_index))
              .filter((valueIndex) => Number.isFinite(valueIndex) && valueIndex >= 0)
          );
        } catch (error) {
          if (error?.code !== 'ER_NO_SUCH_TABLE' && error?.code !== 'ER_BAD_TABLE_ERROR') {
            throw error;
          }
        }
      }

      const [assignments] = await db.query(
        `SELECT a.*, p.name AS product_name, p.photos_json AS product_photos_json
         FROM prod_variant_assignments a
         JOIN prod_products p ON p.tenant_id=a.tenant_id AND p.id=a.product_id
         WHERE a.tenant_id=? AND a.variant_group_id=? AND a.is_active=1
         ORDER BY a.sort_order ASC, a.id ASC`,
        [tenantId, id]
      );
      // Преобразуем default_value_index в число или null
      assignments.forEach(a => {
        a.default_value_index = a.default_value_index != null ? Number(a.default_value_index) : null;
      });

      if (!scopedProductId) group.edit_revision = variantEditRevision(group, tiers, assignments);

      const getTierRowsForValueIndex = (valueIndex) => {
        const exact = tiers.filter((tier) => Number(tier?.sort_order) === Number(valueIndex));
        if (exact.length) return exact;
        return tiers.filter((tier) => Number(tier?.sort_order) === Number(valueIndex) + 1);
      };

      const valuesMeta = (Array.isArray(group.values) ? group.values : []).map((value, index) => {
        const tierRows = getTierRowsForValueIndex(index);
        const primaryTier = tierRows[0] || null;
        return {
          index,
          value: value == null ? '' : String(value),
          is_excluded_for_product: excludedValueIndexes.has(index),
          discount_percent: primaryTier?.discount_percent != null ? Number(primaryTier.discount_percent) : 0,
          tier_rows: tierRows.map((tier) => ({ ...tier })),
        };
      });

      const visibleValueIndexes = valuesMeta
        .filter((item) => item.is_excluded_for_product !== true)
        .map((item) => Number(item.index))
        .filter((valueIndex) => Number.isFinite(valueIndex) && valueIndex >= 0);

      const scopedAssignment = Number.isFinite(scopedProductId) && scopedProductId > 0
        ? assignments.find((assignment) => Number(assignment.product_id) === scopedProductId)
        : null;
      const rawDefaultValueIndex = scopedAssignment?.default_value_index != null
        ? Number(scopedAssignment.default_value_index)
        : group.default_value_index;
      const resolvedDefaultValueIndex = visibleValueIndexes.includes(rawDefaultValueIndex)
        ? rawDefaultValueIndex
        : (visibleValueIndexes.length ? visibleValueIndexes[0] : null);
      const resolvedDefaultVisibleIndex = resolvedDefaultValueIndex == null
        ? null
        : visibleValueIndexes.indexOf(resolvedDefaultValueIndex);
      const visibleValues = visibleValueIndexes.map((valueIndex) => group.values[valueIndex]);
      const visibleTiers = [];
      visibleValueIndexes.forEach((originalValueIndex, visibleValueIndex) => {
        getTierRowsForValueIndex(originalValueIndex).forEach((tier) => {
          visibleTiers.push({
            ...tier,
            sort_order: visibleValueIndex,
          });
        });
      });

      res.json({
        ok: true,
        data: {
          group,
          tiers,
          assignments,
          values_meta: valuesMeta,
          product_scope: Number.isFinite(scopedProductId) && scopedProductId > 0
            ? {
                product_id: scopedProductId,
                excluded_value_indexes: Array.from(excludedValueIndexes),
                visible_value_indexes: visibleValueIndexes,
                visible_values: visibleValues,
                visible_tiers: visibleTiers,
                resolved_default_value_index: resolvedDefaultValueIndex,
                resolved_default_visible_index: Number.isFinite(resolvedDefaultVisibleIndex) && resolvedDefaultVisibleIndex >= 0
                  ? resolvedDefaultVisibleIndex
                  : null,
              }
            : null,
        },
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  function readVariantValues(raw) {
    const values = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(values) ? values.map(value => String(value ?? '')) : [];
  }

  function variantEditRevision(group, tiers, assignments) {
    return JSON.stringify([group.id, group.title, group.unit_id, group.is_active, group.sort_order,
      group.default_value_index, group.values,
      tiers.map(t => [t.id, t.min_quantity, t.discount_percent, t.sort_order]),
      assignments.map(a => [a.id, a.product_id, a.default_value_index])]);
  }

  function validVariantIndex(index, length) {
    return index == null || (Number.isInteger(index) && index >= 0 && index < length);
  }

  router.post('/admin/variants/group-bundle', saveVariantBundle);
  router.put('/admin/variants/groups/:id', saveVariantBundle);

  async function saveVariantBundle(req, res) {
    const tenantId = helpers.getTenantId(req);
    const group = req.body.group || req.body;
    const { tiers = [], assignments = [], source_indexes: sources } = req.body;
    const title = helpers.strOrNull(group.title);
    const values = group.values;
    let groupId = Number(req.params.id);
    if (!title || !Array.isArray(values) || !values.length || values.some(v => v == null || !String(v).trim())
        || !Array.isArray(tiers) || !Array.isArray(assignments)
        || (req.params.id && !(Number.isInteger(groupId) && groupId > 0))) {
      return res.status(400).json({ ok: false, error: 'INVALID_VARIANT_GROUP' });
    }
    const ids = assignments.map(a => Number(a?.product_id ?? a));
    if (new Set(ids).size !== ids.length || ids.some(id => !Number.isInteger(id) || id <= 0)
        || !validVariantIndex(group.default_value_index, values.length)
        || assignments.some(a => !validVariantIndex(a?.default_value_index, values.length))) {
      return res.status(400).json({ ok: false, error: 'INVALID_VARIANT_ASSIGNMENT' });
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const fields = [title, helpers.numOrNull(group.unit_id), JSON.stringify(values),
        Number(helpers.toBool(group.is_active, true)), helpers.numOrNull(group.sort_order) ?? 0, group.default_value_index ?? null];
      let oldAssignments = [], oldTiers = [], positions = null, refreshAll = false;
      if (req.params.id) {
        const [[old]] = await conn.query('SELECT * FROM prod_variant_groups WHERE tenant_id=? AND id=? FOR UPDATE', [tenantId, groupId]);
        if (!old) throw new Error('VARIANT_CHANGED');
        old.values = readVariantValues(old.values);
        [oldAssignments] = await conn.query('SELECT * FROM prod_variant_assignments WHERE tenant_id=? AND variant_group_id=? ORDER BY sort_order,id FOR UPDATE', [tenantId, groupId]);
        [oldTiers] = await conn.query('SELECT * FROM prod_variant_discount_tiers WHERE tenant_id=? AND variant_group_id=? ORDER BY sort_order,min_quantity,id FOR UPDATE', [tenantId, groupId]);
        if (group.edit_revision !== variantEditRevision(old, oldTiers, oldAssignments.filter(a => Number(a.is_active) === 1))) {
          throw new Error('VARIANT_CHANGED');
        }
        if (!Array.isArray(sources) || sources.length !== values.length || tiers.length !== values.length) throw new Error('INVALID_VARIANT_GROUP');
        positions = new Map();
        sources.forEach((previous, index) => {
          if (previous == null) return;
          if (!validVariantIndex(previous, old.values.length) || positions.has(previous)) throw new Error('INVALID_VARIANT_GROUP');
          positions.set(previous, index);
        });
        refreshAll = !isDeepStrictEqual(old.values, values) || sources.some((v, i) => v !== i)
          || old.title !== title || old.unit_id !== fields[1] || Number(old.is_active) !== fields[3]
          || old.default_value_index !== fields[5] || Number(old.sort_order) !== fields[4];
        await conn.query('UPDATE prod_variant_groups SET title=?,unit_id=?,`values`=?,is_active=?,sort_order=?,default_value_index=? WHERE tenant_id=? AND id=?',
          [...fields, tenantId, groupId]);
      } else {
        const [result] = await conn.query("INSERT INTO prod_variant_groups (tenant_id,title,unit_id,`values`,is_active,sort_order,default_value_index,selection_type) VALUES (?,?,?,?,?,?,?,'single')", [tenantId, ...fields]);
        groupId = result.insertId;
      }
      let tiersChanged = false;
      const remaining = new Set(oldTiers.map(t => Number(t.id)));
      for (const [index, tier] of tiers.entries()) {
        const data = [helpers.numOrNull(tier.min_quantity) ?? 1, helpers.numOrNull(tier.discount_percent) ?? 0, index];
        if (tier.id != null) {
          if (!remaining.delete(Number(tier.id))) throw new Error('INVALID_VARIANT_GROUP');
          const before = oldTiers.find(t => Number(t.id) === Number(tier.id));
          if (isDeepStrictEqual(data, [Number(before.min_quantity), Number(before.discount_percent), Number(before.sort_order)])) continue;
          tiersChanged = true;
          await conn.query('UPDATE prod_variant_discount_tiers SET min_quantity=?,discount_percent=?,sort_order=? WHERE tenant_id=? AND variant_group_id=? AND id=?', [...data, tenantId, groupId, tier.id]);
        } else {
          tiersChanged = true;
          await conn.query('INSERT INTO prod_variant_discount_tiers (tenant_id,variant_group_id,min_quantity,discount_percent,sort_order) VALUES (?,?,?,?,?)', [tenantId, groupId, ...data]);
        }
      }
      if (remaining.size) await conn.query('DELETE FROM prod_variant_discount_tiers WHERE tenant_id=? AND variant_group_id=? AND id IN (?)', [tenantId, groupId, [...remaining]]);
      const oldByProduct = new Map(oldAssignments.map(a => [Number(a.product_id), a]));
      const selected = new Set(ids);
      const sync = new Set();
      const excluded = new Map();
      if (positions) {
        const [rows] = await conn.query('SELECT product_id,value_index FROM prod_variant_value_exclusions WHERE tenant_id=? AND variant_group_id=? FOR UPDATE', [tenantId, groupId]);
        const kept = [];
        for (const row of rows) {
          const id = Number(row.product_id);
          const index = positions.get(Number(row.value_index));
          if (index == null || !selected.has(id)) continue;
          if (!excluded.has(id)) excluded.set(id, new Set());
          excluded.get(id).add(index);
          kept.push([tenantId, id, groupId, index]);
        }
        if (rows.length && (rows.length !== kept.length || sources.some((v, i) => v !== i))) {
          await conn.query('DELETE FROM prod_variant_value_exclusions WHERE tenant_id=? AND variant_group_id=?', [tenantId, groupId]);
          if (kept.length) await conn.query('INSERT INTO prod_variant_value_exclusions (tenant_id,product_id,variant_group_id,value_index) VALUES ?', [kept]);
        }
      }
      for (const [i, id] of ids.entries()) {
        const previous = oldByProduct.get(id);
        const index = assignments[i]?.default_value_index ?? null;
        if (excluded.get(id)?.size === values.length || excluded.get(id)?.has(index)) {
          throw Object.assign(new Error('INVALID_VARIANT_ASSIGNMENT'), { productId: id });
        }
        if (!previous) {
          const [[product]] = await conn.query('SELECT id FROM prod_products WHERE tenant_id=? AND id=? FOR UPDATE', [tenantId, id]);
          if (!product) throw Object.assign(new Error('INVALID_PRODUCT_IDS'), { productId: id });
          await conn.query('INSERT INTO prod_variant_assignments (tenant_id,product_id,variant_group_id,sort_order,is_active,default_value_index) VALUES (?,?,?,0,1,?)', [tenantId, id, groupId, index]);
          sync.add(id);
        } else if (!Number(previous.is_active) || previous.default_value_index !== index) {
          await conn.query('UPDATE prod_variant_assignments SET is_active=1,default_value_index=? WHERE tenant_id=? AND id=?', [index, tenantId, previous.id]);
          sync.add(id);
        }
        if (refreshAll) sync.add(id);
      }
      for (const row of oldAssignments) {
        const id = Number(row.product_id);
        if (!Number(row.is_active) || selected.has(id)) continue;
        await conn.query('DELETE FROM prod_variant_assignments WHERE tenant_id=? AND id=?', [tenantId, row.id]);
        sync.add(id);
      }
      const optionGroups = new Set();
      for (const id of sync) {
        const related = await syncProductVariantReferences(conn, tenantId, id, groupId, positions, !selected.has(id));
        related.forEach(group => optionGroups.add(group));
      }
      const affected = new Set(sync);
      if (tiersChanged || remaining.size) ids.forEach(id => affected.add(id));
      await registerProductChanges(req, conn, tenantId, helpers.getStoreId(req), [...affected]);
      await conn.commit();
      res.json({ ok: true, id: groupId, option_group_ids: [...optionGroups], product_ids: [...affected] });
    } catch (e) {
      await conn.rollback();
      if (e.message === 'VARIANT_VALUE_IN_USE') return res.status(409).json({ ok: false, error: e.message,
        message: `У товара №${e.productId} значение №${Number(e.index) + 1} используется в опции, комбо или автодобавлении. Сначала измените выбор.` });
      if (e.message === 'VARIANT_CHANGED' || e.message?.startsWith('INVALID_')) {
        return res.status(e.message === 'VARIANT_CHANGED' ? 409 : 400).json({ ok: false, error: e.message, product_id: e.productId });
      }
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  }

  router.patch('/admin/variants/groups/:id/defaultIndex', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      let default_value_index = req.body.default_value_index;
      if (default_value_index !== null && default_value_index !== undefined) {
        default_value_index = Number(default_value_index);
        const [[group]] = await db.query('SELECT JSON_LENGTH(`values`) AS total FROM prod_variant_groups WHERE tenant_id=? AND id=?', [tenantId, id]);
        if (!group || !validVariantIndex(default_value_index, group.total)) {
          return res.status(400).json({ ok: false, error: 'INVALID_INDEX' });
        }
      } else {
        default_value_index = null;
      }

      await db.query(
        'UPDATE prod_variant_groups SET default_value_index=? WHERE tenant_id=? AND id=?',
        [default_value_index, tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.patch('/admin/variants/groups/:id', async (req, res) => {
    // debug logs removed
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      // debug log removed
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const fields = [];
      const values = [];

      if (Object.prototype.hasOwnProperty.call(req.body, 'title')) {
        const title = helpers.strOrNull(req.body.title);
        if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });
        fields.push('title=?');
        values.push(title);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'unit_id')) {
        fields.push('unit_id=?');
        values.push(helpers.numOrNull(req.body.unit_id));
      }

      if ('values' in req.body || 'default_value_index' in req.body) {
        const [[current]] = await db.query('SELECT JSON_LENGTH(`values`) AS total, default_value_index FROM prod_variant_groups WHERE tenant_id=? AND id=?', [tenantId, id]);
        if (!current) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
        if ('values' in req.body && (!Array.isArray(req.body.values) || !req.body.values.length ||
            req.body.values.some(value => !String(value ?? '').trim()))) {
          return res.status(400).json({ ok: false, error: 'INVALID_VARIANT_GROUP' });
        }
        const index = 'default_value_index' in req.body ? req.body.default_value_index : current.default_value_index;
        if (index != null && !validVariantIndex(Number(index), req.body.values?.length ?? current.total)) {
          return res.status(400).json({ ok: false, error: 'INVALID_INDEX' });
        }
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'values')) {
        const vals = Array.isArray(req.body.values) ? JSON.stringify(req.body.values) : null;
        fields.push('`values`=?');
        values.push(vals);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'is_active')) {
        fields.push('is_active=?');
        values.push(helpers.toBool(req.body.is_active, true) ? 1 : 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'sort_order')) {
        fields.push('sort_order=?');
        values.push(helpers.numOrNull(req.body.sort_order) ?? 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'default_value_index')) {
        const defaultValueIndex = req.body.default_value_index;
        // debug log removed
        // Важно: 0 - это валидное значение (первый вариант), поэтому обрабатываем его отдельно
        let processedValue;
        if (defaultValueIndex === null || defaultValueIndex === undefined) {
          processedValue = null;
        } else if (Number.isFinite(Number(defaultValueIndex))) {
          processedValue = Number(defaultValueIndex);
        } else {
          processedValue = null;
        }
        // debug log removed
        fields.push('default_value_index=?');
        values.push(processedValue);
        
        // Сохраняем для использования в проверке после UPDATE
        req.body._processedDefaultValueIndex = processedValue;
      }

      if (!fields.length) return res.json({ ok: true });

      values.push(tenantId, id);
      
      // debug logs removed
      
      await db.query(
        `UPDATE prod_variant_groups
         SET ${fields.join(', ')}
         WHERE tenant_id=? AND id=?`,
        values
      );
      
      // Проверяем, что значение сохранилось
      const [check] = await db.query(
        `SELECT default_value_index, updated_at, title, \`values\` FROM prod_variant_groups WHERE tenant_id=? AND id=? LIMIT 1`,
        [tenantId, id]
      );
      
      const savedValue = check[0]?.default_value_index;
      const requestedValue = req.body.default_value_index;
      
      // debug log removed
      
      // Проверяем, что значение действительно сохранилось
      if (Object.prototype.hasOwnProperty.call(req.body, 'default_value_index')) {
        const processedValue = req.body._processedDefaultValueIndex;
        const actualSavedValue = savedValue != null ? Number(savedValue) : null;
        
        if (processedValue !== actualSavedValue) {
          console.error('[API] PATCH /admin/variants/groups/:id - VALUE MISMATCH', {
            processedValue,
            actualSavedValue,
            requestedValue,
            savedValueRaw: savedValue
          });
        } else {
          // debug log removed
        }
      }
      // debug logs removed
      
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/variants/groups/:id', async (req, res) => {
    const conn = await db.getConnection();
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      await conn.beginTransaction();
      await conn.query('SELECT id FROM prod_variant_groups WHERE tenant_id=? AND id=? FOR UPDATE', [tenantId, id]);
      const [rows] = await conn.query('SELECT product_id FROM prod_variant_assignments WHERE tenant_id=? AND variant_group_id=? FOR UPDATE', [tenantId, id]);
      const productIds = [...new Set(rows.map(row => Number(row.product_id)))];
      await conn.query('DELETE FROM prod_variant_groups WHERE tenant_id=? AND id=?', [tenantId, id]);
      const optionGroups = new Set();
      for (const productId of productIds) {
        const related = await syncProductVariantReferences(conn, tenantId, productId, id, null, true);
        related.forEach(group => optionGroups.add(group));
      }
      await registerProductChanges(req, conn, tenantId, helpers.getStoreId(req), productIds);
      await conn.commit();
      res.json({ ok: true, product_ids: productIds, option_group_ids: [...optionGroups] });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.post('/admin/variants/groups/:id/tiers', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const groupId = Number(req.params.id);
      if (!Number.isFinite(groupId) || groupId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const tiers = Array.isArray(req.body.tiers) ? req.body.tiers : [];
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();

        for (let idx = 0; idx < tiers.length; idx++) {
          const tier = tiers[idx];
          const tierId = Number(tier.id);
          const minQuantity = helpers.numOrNull(tier.min_quantity) ?? 1;
          const discountPercent = helpers.numOrNull(tier.discount_percent) ?? 0;
          const tierSortOrder = helpers.numOrNull(tier.sort_order) ?? (idx * 10);

          if (Number.isFinite(tierId) && tierId > 0) {
            await conn.query(
              `UPDATE prod_variant_discount_tiers
               SET min_quantity=?, discount_percent=?, sort_order=?
               WHERE tenant_id=? AND id=?`,
              [minQuantity, discountPercent, tierSortOrder, tenantId, tierId]
            );
          } else {
            await conn.query(
              `INSERT INTO prod_variant_discount_tiers
               (tenant_id, variant_group_id, min_quantity, discount_percent, sort_order)
               VALUES (?,?,?,?,?)`,
              [tenantId, groupId, minQuantity, discountPercent, tierSortOrder]
            );
          }
        }

        const deleteIds = Array.isArray(req.body.delete_ids) ? req.body.delete_ids : [];
        for (const delId of deleteIds) {
          const id = Number(delId);
          if (!Number.isFinite(id) || id <= 0) continue;
          await conn.query(
            `DELETE FROM prod_variant_discount_tiers WHERE tenant_id=? AND id=?`,
            [tenantId, id]
          );
        }

        await conn.commit();
        res.json({ ok: true });
      } catch (e) {
        await conn.rollback();
        console.error(e);
        res.status(500).json({ ok: false, error: 'DB_ERROR' });
      } finally {
        conn.release();
      }
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/variants/groups/:id/assignments', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const groupId = Number(req.params.id);
    if (!Number.isFinite(groupId) || groupId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
    const assignIds = Array.isArray(req.body.assign_ids) ? req.body.assign_ids : [];
    const norm = Array.from(new Set(assignIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)));
    if (!norm.length) return res.status(400).json({ ok: false, error: 'EMPTY' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [existing] = await conn.query(
        `SELECT id, product_id, is_active
         FROM prod_variant_assignments
         WHERE tenant_id=? AND variant_group_id=?
           AND product_id IN (${norm.map(() => '?').join(',')})`,
        [tenantId, groupId, ...norm]
      );
      const map = new Map(existing.map((row) => [Number(row.product_id), row]));

      const added = [];
      const reenabled = [];
      const skipped = [];

      for (const id of norm) {
        const row = map.get(id);
        if (!row) {
          await conn.query(
            `INSERT INTO prod_variant_assignments
             (tenant_id, product_id, variant_group_id, sort_order, is_active)
             VALUES (?,?,?,0,1)`,
            [tenantId, id, groupId]
          );
          added.push(id);
          continue;
        }
        if (Number(row.is_active) !== 1) {
          await conn.query('UPDATE prod_variant_assignments SET is_active=1 WHERE tenant_id=? AND id=?', [tenantId, row.id]);
          reenabled.push(id);
        } else skipped.push(id);
      }

      await conn.commit();
      res.json({ ok: true, added, reenabled, skipped });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.patch('/admin/variants/assignments/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const fields = [];
      const values = [];

      if (Object.prototype.hasOwnProperty.call(req.body, 'default_value_index')) {
        if (req.body.default_value_index != null) {
          const index = Number(req.body.default_value_index);
          if (!Number.isInteger(index) || index < 0) return res.status(400).json({ ok: false, error: 'INVALID_INDEX' });
          const [[allowed]] = await db.query(
            `SELECT a.id FROM prod_variant_assignments a
             JOIN prod_variant_groups g ON g.tenant_id=a.tenant_id AND g.id=a.variant_group_id
             WHERE a.tenant_id=? AND a.id=? AND ? < JSON_LENGTH(g.\`values\`)
               AND NOT EXISTS (SELECT 1 FROM prod_variant_value_exclusions e WHERE e.tenant_id=a.tenant_id
                 AND e.product_id=a.product_id AND e.variant_group_id=a.variant_group_id AND e.value_index=?)`,
            [tenantId, id, index, index]
          );
          if (!allowed) return res.status(400).json({ ok: false, error: 'INVALID_INDEX' });
        }
        fields.push('default_value_index=?');
        values.push(helpers.numOrNull(req.body.default_value_index));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'is_active')) {
        fields.push('is_active=?');
        values.push(helpers.toBool(req.body.is_active, true) ? 1 : 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'sort_order')) {
        fields.push('sort_order=?');
        values.push(helpers.numOrNull(req.body.sort_order) ?? 0);
      }

      if (!fields.length) return res.json({ ok: true });

      values.push(tenantId, id);
      await db.query(
        `UPDATE prod_variant_assignments
         SET ${fields.join(', ')}
         WHERE tenant_id=? AND id=?`,
        values
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/variants/assignments/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      await db.query(
        `DELETE FROM prod_variant_assignments
         WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/products/:id/variants', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      const [variants] = await db.query(
        `SELECT 
          vg.id,
          vg.title,
          vg.unit_id,
          vg.values,
          vg.is_active,
          vg.sort_order,
          vg.default_value_index AS group_default_value_index,
          va.id AS assignment_id,
          va.variant_group_id,
          va.product_id,
          va.sort_order AS assignment_sort_order,
          va.default_value_index AS assignment_default_value_index,
          u.code AS unit_code,
          u.short_title AS unit_short_title,
          u.title AS unit_title
        FROM prod_variant_assignments va
        JOIN prod_variant_groups vg ON vg.id=va.variant_group_id
        LEFT JOIN prod_units u ON u.id=vg.unit_id AND u.tenant_id=vg.tenant_id
        WHERE va.tenant_id=? AND va.product_id=? AND va.is_active=1 AND vg.is_active=1
        ORDER BY va.sort_order ASC, vg.sort_order ASC`,
        [tenantId, productId]
      );

      for (const v of variants) {
        v.values = readVariantValues(v.values);
        v.group_default_value_index = v.group_default_value_index != null ? Number(v.group_default_value_index) : null;
        v.assignment_default_value_index = v.assignment_default_value_index != null ? Number(v.assignment_default_value_index) : null;
        // Определяем дефолтный индекс: сначала из привязки, потом из группы
        v.default_value_index = v.assignment_default_value_index != null ? v.assignment_default_value_index : v.group_default_value_index;
        const [tiers] = await db.query(
          `SELECT min_quantity, discount_percent, sort_order
           FROM prod_variant_discount_tiers
           WHERE tenant_id=? AND variant_group_id=?
           ORDER BY sort_order ASC, min_quantity ASC`,
          [tenantId, v.id]
        );
        v.discount_tiers = tiers;
      }

      res.json({ ok: true, data: variants });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Auto-add items to cart (groups + items)
  // ------------------------------

  function normalizeAutoAddRule(body) {
    const invalid = (field) => { const error = new Error('INVALID_AUTO_ADD_RULE'); error.field = field; error.status = 400; throw error; };
    const integer = (value, field, nullable = false) => {
      if (nullable && value == null) return null;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid(field);
      return value;
    };
    const amount = (value, field) => {
      if (value == null) return null;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 99999999.99 || Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) invalid(field);
      return value;
    };
    const bool = (value, field) => {
      if (![true, false, 0, 1].includes(value)) invalid(field);
      return Number(Boolean(value));
    };
    const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && value >= '1000-01-01' && value <= '9999-12-31'
      && Number.isFinite(new Date(`${value}T12:00:00Z`).getTime())
      && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 255) invalid('title');
    const description = body.description == null ? null : typeof body.description === 'string' ? body.description.trim() || null : invalid('description');
    if (description?.length > 255) invalid('description');
    const min = amount(body.min_cart_amount, 'min_cart_amount');
    const max = amount(body.max_cart_amount, 'max_cart_amount');
    if (min != null && max != null && max < min) invalid('max_cart_amount');
    const schedule = body.schedule;
    if (!schedule || !['always', 'schedule'].includes(schedule.mode) || !['shared', 'individual'].includes(schedule.assignment) || !['created', 'receipt'].includes(schedule.basis)) invalid('schedule');
    const receipt = schedule.settings?.receipt;
    if (!receipt || !['any', 'period', 'dates'].includes(receipt.mode)) invalid('schedule.receipt');
    if (!Array.isArray(receipt.weekdays) || receipt.weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6) || new Set(receipt.weekdays).size !== receipt.weekdays.length) invalid('schedule.weekdays');
    if (!Array.isArray(receipt.dates) || receipt.dates.length > 10000 || receipt.dates.some(value => !date(value)) || new Set(receipt.dates).size !== receipt.dates.length) invalid('schedule.dates');
    if ((receipt.start != null && !date(receipt.start)) || (receipt.end != null && !date(receipt.end))) invalid('schedule.period');
    if (receipt.start && receipt.end && receipt.end < receipt.start) invalid('schedule.period');
    if (schedule.mode === 'schedule' && receipt.mode === 'period' && (!receipt.start || !receipt.end)) invalid('schedule.period');
    if (schedule.mode === 'schedule' && receipt.mode === 'dates' && !receipt.dates.length) invalid('schedule.dates');
    if (!Array.isArray(body.items) || body.items.length > 10000) invalid('items');
    const seen = new Set();
    const items = body.items.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) invalid(`items.${index}`);
      const productId = integer(item.product_id, `items.${index}.product_id`);
      if (!productId) invalid(`items.${index}.product_id`);
      const slot = item.schedule_slot;
      if (slot !== 'shared' && !(typeof slot === 'string' && /^weekday:[0-6]$/.test(slot)) && !date(slot)) invalid(`items.${index}.schedule_slot`);
      const key = `${slot}:${productId}`;
      if (seen.has(key)) invalid(`items.${index}.duplicate`);
      seen.add(key);
      const step = amount(item.free_per_amount, `items.${index}.free_per_amount`);
      if (step === 0) invalid(`items.${index}.free_per_amount`);
      const maxFree = integer(item.max_free_qty, `items.${index}.max_free_qty`, true);
      if (maxFree != null && maxFree > 4294967295) invalid(`items.${index}.max_free_qty`);
      return { productId, slot, step, maxFree, configuration: item.configuration ?? null, sortOrder: integer(item.sort_order ?? index * 10, `items.${index}.sort_order`) };
    });
    return { title, description, min, max, items,
      isActive: bool(body.is_active, 'is_active'), firstFree: bool(body.first_free, 'first_free'),
      pricingMode: body.pricing_mode == null || body.pricing_mode === 'free' ? 'free' : body.pricing_mode === 'product' ? 'product' : invalid('pricing_mode'),
      addAutomatically: bool(body.add_automatically ?? 1, 'add_automatically'),
      availableToGuests: bool(body.available_to_guests ?? 1, 'available_to_guests'),
      allowQty: bool(body.allow_customer_qty, 'allow_customer_qty'), allowRemove: bool(body.allow_customer_remove, 'allow_customer_remove'),
      limit: integer(body.total_issue_limit, 'total_issue_limit', true), sort: integer(body.sort_order ?? 0, 'sort_order'),
      schedule: { mode: schedule.mode, assignment: schedule.assignment, basis: schedule.basis,
        settings: { receipt: { mode: receipt.mode, start: receipt.start ?? null, end: receipt.end ?? null,
          dates: [...receipt.dates].sort(), weekdays: [...receipt.weekdays].sort() } } },
    };
  }

  async function saveAutoAddRule(req, res, id = null) {
    let conn;
    try {
      const rule = normalizeAutoAddRule(req.body);
      const tenantId = helpers.getTenantId(req);
      if (id != null && (!Number.isSafeInteger(id) || id <= 0)) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      conn = await db.getConnection();
      await conn.beginTransaction();
      if (id != null) {
        const [existing] = await conn.query('SELECT id FROM prod_auto_add_groups WHERE tenant_id=? AND id=? FOR UPDATE', [tenantId, id]);
        if (!existing.length) { await conn.rollback(); return res.status(404).json({ ok: false, error: 'AUTO_ADD_NOT_FOUND' }); }
      }
      const productIds = [...new Set(rule.items.map(item => item.productId))];
      if (productIds.length) {
        const [products] = await conn.query('SELECT id FROM prod_products WHERE tenant_id=? AND id IN (?)', [tenantId, productIds]);
        if (products.length !== productIds.length) { await conn.rollback(); return res.status(400).json({ ok: false, error: 'PRODUCT_NOT_FOUND' }); }
      }
      const columns = ['title', 'description', 'is_active', 'sort_order', 'min_cart_amount', 'max_cart_amount',
        'allow_customer_qty', 'allow_customer_remove', 'rule_version', 'first_free', 'total_issue_limit', 'schedule_json', 'add_automatically', 'available_to_guests', 'pricing_mode'];
      const values = [rule.title, rule.description, rule.isActive, rule.sort, rule.min, rule.max,
        rule.allowQty, rule.allowRemove, 1, rule.firstFree, rule.limit, JSON.stringify(rule.schedule), rule.addAutomatically, rule.availableToGuests, rule.pricingMode];
      if (id == null) {
        const [result] = await conn.query(`INSERT INTO prod_auto_add_groups (tenant_id,${columns.join(',')}) VALUES (?,${columns.map(() => '?').join(',')})`, [tenantId, ...values]);
        id = Number(result.insertId);
      } else {
        await conn.query(`UPDATE prod_auto_add_groups SET ${columns.map(column => `${column}=?`).join(',')} WHERE tenant_id=? AND id=?`, [...values, tenantId, id]);
      }
      await conn.query('DELETE FROM prod_auto_add_items WHERE tenant_id=? AND group_id=?', [tenantId, id]);
      for (const item of rule.items) {
        const configuration = await normalizeProductConfiguration(conn, tenantId, item.productId, item.configuration);
        await conn.query(`INSERT INTO prod_auto_add_items
          (tenant_id,group_id,product_id,schedule_slot,default_qty,min_qty,max_qty,price_override,
           free_first_qty,free_per_amount,free_per_amount_qty,max_free_qty,is_active,sort_order,configuration_json)
          VALUES (?,?,?,?,?,0,NULL,NULL,?,?,1,?,1,?,?)`,
        [tenantId, id, item.productId, item.slot, rule.pricingMode === 'product' ? 1 : 0, rule.firstFree, item.step, item.maxFree, item.sortOrder, configuration == null ? null : JSON.stringify(configuration)]);
      }
      await conn.commit();
      return res.json({ ok: true, id });
    } catch (error) {
      if (conn) await conn.rollback();
      if (error.status === 400) return res.status(400).json({ ok: false, error: error.message, field: error.field });
      console.error('Failed to save auto-add rule', error);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn?.release();
    }
  }

  router.get('/admin/auto-add/groups', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);

      const [groups] = await db.query(
        `SELECT g.*,
                (SELECT COUNT(*) FROM prod_auto_add_items i
                 WHERE i.tenant_id=g.tenant_id AND i.group_id=g.id) AS items_count
         FROM prod_auto_add_groups g
         WHERE g.tenant_id=?
         ORDER BY g.sort_order ASC, g.id ASC`,
        [tenantId]
      );

      const [items] = await db.query(
        `SELECT i.*,
                p.name AS product_name,
                p.price AS product_price,
                p.photos_json AS product_photos_json
         FROM prod_auto_add_items i
         JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.product_id
         WHERE i.tenant_id=?
         ORDER BY i.sort_order ASC, i.id ASC`,
        [tenantId]
      );

      for (const it of items) {
        it.product_photos = helpers.safeJsonArray(it.product_photos_json);
      }

      res.json({ ok: true, data: { groups, items } });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/auto-add/groups', async (req, res) => {
    if (req.body.rule_version === 1) return saveAutoAddRule(req, res);
    try {
      const tenantId = helpers.getTenantId(req);
      const title = helpers.strOrNull(req.body.title);
      if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });

      const description = helpers.strOrNull(req.body.description);
      const isActive = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const sortOrder = helpers.numOrNull(req.body.sort_order) ?? 0;
      const minCartAmount = helpers.numOrNull(req.body.min_cart_amount);
      const maxCartAmount = helpers.numOrNull(req.body.max_cart_amount);
      const includeAutoInTotal = helpers.toBool(req.body.include_auto_in_total, false) ? 1 : 0;
      const maxItemsQty = helpers.numOrNull(req.body.max_items_qty);
      const allowCustomerQty = helpers.toBool(req.body.allow_customer_qty, true) ? 1 : 0;
      const allowCustomerRemove = helpers.toBool(req.body.allow_customer_remove, true) ? 1 : 0;

      const [r] = await db.query(
        `INSERT INTO prod_auto_add_groups
         (tenant_id, title, description, is_active, sort_order, min_cart_amount, max_cart_amount, include_auto_in_total, max_items_qty, allow_customer_qty, allow_customer_remove)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [tenantId, title, description, isActive, sortOrder, minCartAmount, maxCartAmount, includeAutoInTotal, maxItemsQty, allowCustomerQty, allowCustomerRemove]
      );

      res.json({ ok: true, id: r.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.patch('/admin/auto-add/groups/:id', async (req, res) => {
    if (req.body.rule_version === 1) return saveAutoAddRule(req, res, Number(req.params.id));
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const fields = [];
      const values = [];

      if (Object.prototype.hasOwnProperty.call(req.body, 'title')) {
        const title = helpers.strOrNull(req.body.title);
        if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });
        fields.push('title=?');
        values.push(title);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'description')) {
        fields.push('description=?');
        values.push(helpers.strOrNull(req.body.description));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'is_active')) {
        fields.push('is_active=?');
        values.push(helpers.toBool(req.body.is_active, true) ? 1 : 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'sort_order')) {
        fields.push('sort_order=?');
        values.push(helpers.numOrNull(req.body.sort_order) ?? 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'min_cart_amount')) {
        fields.push('min_cart_amount=?');
        values.push(helpers.numOrNull(req.body.min_cart_amount));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'max_cart_amount')) {
        fields.push('max_cart_amount=?');
        values.push(helpers.numOrNull(req.body.max_cart_amount));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'include_auto_in_total')) {
        fields.push('include_auto_in_total=?');
        values.push(helpers.toBool(req.body.include_auto_in_total, false) ? 1 : 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'max_items_qty')) {
        fields.push('max_items_qty=?');
        values.push(helpers.numOrNull(req.body.max_items_qty));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'allow_customer_qty')) {
        fields.push('allow_customer_qty=?');
        values.push(helpers.toBool(req.body.allow_customer_qty, true) ? 1 : 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'allow_customer_remove')) {
        fields.push('allow_customer_remove=?');
        values.push(helpers.toBool(req.body.allow_customer_remove, true) ? 1 : 0);
      }

      if (!fields.length) return res.json({ ok: true });

      values.push(tenantId, id);
      await db.query(
        `UPDATE prod_auto_add_groups
         SET ${fields.join(', ')}
         WHERE tenant_id=? AND id=?`,
        values
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/auto-add/groups/:id', async (req, res) => {
    const conn = await db.getConnection();
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      await conn.beginTransaction();
      await conn.query(
        `DELETE FROM prod_auto_add_items WHERE tenant_id=? AND group_id=?`,
        [tenantId, id]
      );
      await conn.query(
        `DELETE FROM prod_auto_add_groups WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );
      await conn.commit();

      res.json({ ok: true });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.post('/admin/auto-add/groups/:id/items', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const groupId = Number(req.params.id);
      if (!Number.isFinite(groupId) || groupId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const productId = Number(req.body.product_id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'PRODUCT_REQUIRED' });
      }

      const defaultQty = Math.max(0, Number(req.body.default_qty || 0));
      const minQty = Math.max(0, Number(req.body.min_qty || 0));
      const maxQty = helpers.numOrNull(req.body.max_qty);
      const priceOverride = helpers.numOrNull(req.body.price_override);
      const freeFirstQty = Math.max(0, Number(req.body.free_first_qty || 0));
      const freePerAmount = helpers.numOrNull(req.body.free_per_amount);
      const freePerAmountQty = Math.max(1, Number(req.body.free_per_amount_qty || 1));
      const maxFreeQty = helpers.numOrNull(req.body.max_free_qty);
      const isActive = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      const sortOrder = helpers.numOrNull(req.body.sort_order) ?? 0;

      const [r] = await db.query(
        `INSERT INTO prod_auto_add_items
         (tenant_id, group_id, product_id, default_qty, min_qty, max_qty, price_override,
          free_first_qty, free_per_amount, free_per_amount_qty, max_free_qty, is_active, sort_order)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          tenantId,
          groupId,
          productId,
          defaultQty,
          minQty,
          maxQty,
          priceOverride,
          freeFirstQty,
          freePerAmount,
          freePerAmountQty,
          maxFreeQty,
          isActive,
          sortOrder
        ]
      );

      res.json({ ok: true, id: r.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.patch('/admin/auto-add/items/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const fields = [];
      const values = [];

      if (Object.prototype.hasOwnProperty.call(req.body, 'product_id')) {
        const productId = Number(req.body.product_id);
        if (!Number.isFinite(productId) || productId <= 0) {
          return res.status(400).json({ ok: false, error: 'PRODUCT_REQUIRED' });
        }
        fields.push('product_id=?');
        values.push(productId);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'default_qty')) {
        fields.push('default_qty=?');
        values.push(Math.max(0, Number(req.body.default_qty || 0)));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'min_qty')) {
        fields.push('min_qty=?');
        values.push(Math.max(0, Number(req.body.min_qty || 0)));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'max_qty')) {
        fields.push('max_qty=?');
        values.push(helpers.numOrNull(req.body.max_qty));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'price_override')) {
        fields.push('price_override=?');
        values.push(helpers.numOrNull(req.body.price_override));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'free_first_qty')) {
        fields.push('free_first_qty=?');
        values.push(Math.max(0, Number(req.body.free_first_qty || 0)));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'free_per_amount')) {
        fields.push('free_per_amount=?');
        values.push(helpers.numOrNull(req.body.free_per_amount));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'free_per_amount_qty')) {
        fields.push('free_per_amount_qty=?');
        values.push(Math.max(1, Number(req.body.free_per_amount_qty || 1)));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'max_free_qty')) {
        fields.push('max_free_qty=?');
        values.push(helpers.numOrNull(req.body.max_free_qty));
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'is_active')) {
        fields.push('is_active=?');
        values.push(helpers.toBool(req.body.is_active, true) ? 1 : 0);
      }

      if (Object.prototype.hasOwnProperty.call(req.body, 'sort_order')) {
        fields.push('sort_order=?');
        values.push(helpers.numOrNull(req.body.sort_order) ?? 0);
      }

      if (!fields.length) return res.json({ ok: true });

      values.push(tenantId, id);
      await db.query(
        `UPDATE prod_auto_add_items
         SET ${fields.join(', ')}
         WHERE tenant_id=? AND id=?`,
        values
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/auto-add/items/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      await db.query(
        `DELETE FROM prod_auto_add_items WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/catalog/categories', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const [rows] = await db.query(
        `SELECT id, parent_id, title, code, icon, sort_order
         FROM prod_categories
         WHERE tenant_id=? AND is_active=1
         ORDER BY sort_order ASC, id ASC`,
        [tenantId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/catalog/products', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const categoryId = helpers.numOrNull(req.query.category_id);
      const categoryTreeId = helpers.numOrNull(req.query.category_tree_id);
      const categoryIds = String(req.query.category_ids || '')
        .split(',')
        .map(Number)
        .filter((id) => Number.isFinite(id) && id > 0);
      const q = helpers.strOrNull(req.query.q);

      if (categoryIds.length) {
        const uniqueCategoryIds = [...new Set(categoryIds)];
        if (uniqueCategoryIds.length > 50) return res.status(400).json({ ok: false, error: 'TOO_MANY' });
        const storeId = helpers.getStoreId(req);
        const placeholders = uniqueCategoryIds.map(() => '?').join(',');
        const [rows] = await db.query(
          `SELECT p.*, pc.category_id AS _category_id, pc.sort_order AS link_sort_order,
             s.qty AS stock_qty,
             CASE WHEN s.qty IS NULL OR s.qty > 0 THEN 1 ELSE 0 END AS is_available,
             (SELECT 1 FROM prod_variant_assignments va
              INNER JOIN prod_variant_groups vg ON vg.id=va.variant_group_id AND vg.tenant_id=va.tenant_id
              WHERE va.tenant_id=p.tenant_id AND va.product_id=p.id AND va.is_active=1 AND vg.is_active=1 LIMIT 1) AS has_variants,
             (SELECT 1 FROM prod_product_ingredients pi
              WHERE pi.tenant_id=p.tenant_id AND pi.product_id=p.id AND pi.is_variable=1 LIMIT 1) AS has_changeable_composition,
             (SELECT 1 FROM prod_option_assignments oa
              INNER JOIN prod_option_groups og ON og.id=oa.group_id AND og.tenant_id=oa.tenant_id
              WHERE oa.tenant_id=p.tenant_id AND oa.assign_type='product' AND oa.assign_id=p.id
                AND oa.is_active=1 AND og.is_active=1 LIMIT 1) AS has_options
           FROM prod_product_categories pc
           INNER JOIN prod_products p ON p.tenant_id=pc.tenant_id AND p.id=pc.product_id
           LEFT JOIN prod_product_stocks s ON s.tenant_id=p.tenant_id AND s.store_id=? AND s.product_id=p.id
           WHERE pc.tenant_id=? AND pc.category_id IN (${placeholders}) AND p.is_active=1
           ORDER BY pc.category_id ASC, pc.sort_order ASC, pc.id ASC`,
          [storeId, tenantId, ...uniqueCategoryIds]
        );
        const data = Object.fromEntries(uniqueCategoryIds.map((id) => [String(id), []]));
        rows.forEach((row) => {
          row.photos = helpers.safeJsonArray(row.photos_json);
          row.photos_json = row.photos;
          row.is_available = Number(row.is_available || 0) === 1;
          row.has_variants = row.has_variants != null ? 1 : 0;
          row.has_changeable_composition = row.has_changeable_composition != null ? 1 : 0;
          row.has_options = row.has_options != null ? 1 : 0;
          data[String(Number(row._category_id))]?.push(row);
        });
        return res.json({ ok: true, data });
      }

      const params = [];
      let sql =
        `SELECT DISTINCT p.id, p.name, p.price, p.old_price, p.cost_price, p.unit_id, p.base_unit_id, p.base_qty, p.photos_json, p.is_active,
           (SELECT 1 FROM prod_variant_assignments va
            INNER JOIN prod_variant_groups vg ON vg.id = va.variant_group_id AND vg.tenant_id = va.tenant_id
            WHERE va.tenant_id = p.tenant_id AND va.product_id = p.id AND va.is_active = 1 AND vg.is_active = 1 LIMIT 1) AS has_variants,
           (SELECT 1 FROM prod_product_ingredients pi
            WHERE pi.tenant_id = p.tenant_id AND pi.product_id = p.id AND pi.is_variable = 1 LIMIT 1) AS has_changeable_composition,
           (SELECT 1 FROM prod_option_assignments oa
            INNER JOIN prod_option_groups og ON og.id=oa.group_id AND og.tenant_id=oa.tenant_id
            WHERE oa.tenant_id=p.tenant_id AND oa.assign_type='product' AND oa.assign_id=p.id
              AND oa.is_active=1 AND og.is_active=1 LIMIT 1) AS has_options
         FROM prod_products p`;

      if (categoryTreeId) {
        sql += ` JOIN prod_product_categories pc
                 ON pc.tenant_id=p.tenant_id AND pc.product_id=p.id
                 AND pc.category_id IN (
                   SELECT id FROM prod_categories WHERE tenant_id=? AND (id=? OR parent_id=?)
                 )`;
        params.push(tenantId, categoryTreeId, categoryTreeId);
      } else if (categoryId) {
        sql += ` JOIN prod_product_categories pc
                 ON pc.tenant_id=p.tenant_id AND pc.product_id=p.id AND pc.category_id=?`;
        params.push(categoryId);
      }

      sql += ` WHERE p.tenant_id=? AND p.is_active=1`;
      params.push(tenantId);

      if (q) {
        sql += ` AND p.name LIKE ?`;
        params.push(`%${q}%`);
      }

      const offset = Number(req.query.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) {
        return res.status(400).json({ ok: false, error: 'INVALID_OFFSET' });
      }
      sql += ` ORDER BY p.name ASC, p.id ASC LIMIT 200 OFFSET ?`;
      params.push(offset);

      const [rows] = await db.query(sql, params);
      
      for (const r of rows) {
        r.photos = helpers.safeJsonArray(r.photos_json);
        r.photos_json = r.photos;
        r.has_variants = r.has_variants != null ? 1 : 0;
        r.has_changeable_composition = r.has_changeable_composition != null ? 1 : 0;
        r.has_options = r.has_options != null ? 1 : 0;
      }

      if (req.query.include_option_variants === '1' && rows.length) {
        const productIds = rows.map((row) => Number(row.id));
        const [variantRows] = await db.query(
          `SELECT va.product_id, va.variant_group_id, va.default_value_index AS assignment_default_value_index,
                  p.blocks_config_json,
                  vg.\`values\` AS variant_values, vg.default_value_index AS group_default_value_index,
                  ${optionVariantExclusionsSql},
                  u.short_title AS unit_short_title
           FROM prod_variant_assignments va
           JOIN prod_products p ON p.tenant_id=va.tenant_id AND p.id=va.product_id
           JOIN prod_variant_groups vg ON vg.tenant_id=va.tenant_id AND vg.id=va.variant_group_id
           LEFT JOIN prod_units u ON u.tenant_id=vg.tenant_id AND u.id=vg.unit_id
           WHERE va.tenant_id=? AND va.is_active=1 AND vg.is_active=1
             AND va.product_id IN (${productIds.map(() => '?').join(',')})
           ORDER BY va.product_id ASC, va.sort_order ASC, va.id ASC`,
          [tenantId, ...productIds]
        );
        const variantsByProduct = new Map();
        variantRows.forEach((row) => {
          if (!normalizeProductBlocksConfig(row.blocks_config_json).variants) return;
          const productId = Number(row.product_id);
          if (!variantsByProduct.has(productId)) variantsByProduct.set(productId, []);
          variantsByProduct.get(productId).push({
            group_id: Number(row.variant_group_id),
            excluded_value_indexes: readVariantValues(row.excluded).map(Number),
            values: readVariantValues(row.variant_values),
            unit_short_title: row.unit_short_title || '',
            default_value_index: row.assignment_default_value_index ?? row.group_default_value_index,
          });
        });
        rows.forEach((row) => { row.available_variants = variantsByProduct.get(Number(row.id)) || []; });
      }
      
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Combo blocks (блоки комбо)
  // ------------------------------
  router.get('/admin/combo-blocks/product-flags', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const idsParam = req.query.ids;
      if (!idsParam || typeof idsParam !== 'string') {
        return res.json({ ok: true, data: [] });
      }
      const ids = idsParam.split(',').map((id) => parseInt(id, 10)).filter((id) => Number.isFinite(id) && id > 0);
      if (ids.length === 0) return res.json({ ok: true, data: [] });
      const placeholders = ids.map(() => '?').join(',');
      const [rows] = await db.query(
        `SELECT p.id AS product_id,
           (SELECT 1 FROM prod_variant_assignments va
            INNER JOIN prod_variant_groups vg ON vg.id = va.variant_group_id AND vg.tenant_id = va.tenant_id
            WHERE va.tenant_id = p.tenant_id AND va.product_id = p.id AND va.is_active = 1 AND vg.is_active = 1 LIMIT 1) AS has_variants,
           (SELECT 1 FROM prod_product_ingredients pi
            WHERE pi.tenant_id = p.tenant_id AND pi.product_id = p.id AND pi.is_variable = 1 LIMIT 1) AS has_changeable_composition
         FROM prod_products p
         WHERE p.tenant_id=? AND p.id IN (${placeholders})`,
        [tenantId, ...ids]
      );
      const data = rows.map((r) => ({
        product_id: r.product_id,
        has_variants: r.has_variants != null ? 1 : 0,
        has_changeable_composition: r.has_changeable_composition != null ? 1 : 0,
      }));
      res.json({ ok: true, data });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/combo-blocks', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const [rows] = await db.query(
        `SELECT b.id, b.title, b.sort_order, b.min_select, b.max_select, b.created_at, b.updated_at,
                (SELECT COUNT(*) FROM prod_combo_block_products bp WHERE bp.block_id = b.id) AS products_count
         FROM prod_combo_blocks b
         WHERE b.tenant_id=?
         ORDER BY b.sort_order ASC, b.id ASC`,
        [tenantId]
      );
      if (req.query.preview==='1' && rows.length) {
        const [products]=await db.query(`SELECT bp.block_id,p.photos_json
          FROM prod_combo_block_products bp JOIN prod_products p ON p.tenant_id=bp.tenant_id AND p.id=bp.product_id
          WHERE bp.tenant_id=? ORDER BY bp.block_id,bp.sort_order,bp.id`,[tenantId]);
        const previews=new Map(rows.map(row=>[Number(row.id),row.photos=[]]));
        for (const product of products) {
          const photos=previews.get(Number(product.block_id));
          if (photos?.length<5) photos.push(helpers.safeJsonArray(product.photos_json)[0] || '/static/img/placeholder.png');
        }
      }
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/combo-blocks/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [[block]] = await db.query(
        'SELECT id, title, sort_order, min_select, max_select, created_at, updated_at FROM prod_combo_blocks WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (!block) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      const [productsRaw] = await db.query(
        `SELECT bp.id, bp.product_id, bp.sort_order, bp.is_default, bp.configuration_json, p.name AS product_name, p.price AS product_price, p.photos_json AS product_photos_json,
           (SELECT 1 FROM prod_variant_assignments va
            INNER JOIN prod_variant_groups vg ON vg.id = va.variant_group_id AND vg.tenant_id = va.tenant_id
            WHERE va.tenant_id = bp.tenant_id AND va.product_id = bp.product_id AND va.is_active = 1 AND vg.is_active = 1 LIMIT 1) AS has_variants,
           (SELECT 1 FROM prod_product_ingredients pi
            WHERE pi.tenant_id = bp.tenant_id AND pi.product_id = bp.product_id AND pi.is_variable = 1 LIMIT 1) AS has_changeable_composition
         FROM prod_combo_block_products bp
         JOIN prod_products p ON p.id = bp.product_id
         WHERE bp.tenant_id=? AND bp.block_id=?
         ORDER BY bp.sort_order ASC, bp.id ASC`,
        [tenantId, id]
      );
      const photos = productsRaw.map((r) => helpers.safeJsonArray(r.product_photos_json));
      const products = productsRaw.map((r, i) => {
        const arr = photos[i];
        const product_photo = Array.isArray(arr) && arr.length > 0 ? arr[0] : null;
        return {
          id: r.id,
          product_id: r.product_id,
          product_name: r.product_name,
          product_price: r.product_price != null ? Number(r.product_price) : 0,
          sort_order: r.sort_order,
          is_default: r.is_default,
          configuration_json: r.configuration_json,
          product_photo,
          has_variants: r.has_variants != null ? 1 : 0,
          has_changeable_composition: r.has_changeable_composition != null ? 1 : 0,
        };
      });
      let defaultSet = false;
      for (const p of products) {
        const wasDefault = Number(p.is_default) === 1;
        p.is_default = wasDefault && !defaultSet ? 1 : 0;
        if (wasDefault) defaultSet = true;
      }
      res.json({ ok: true, data: { ...block, products } });
    } catch (e) {
      console.error(e);
      res.status(e.status || 500).json({ ok: false, error: e.status ? e.message : 'DB_ERROR' });
    }
  });

  router.post('/admin/combo-blocks', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const title = helpers.strOrNull(req.body.title);
      const sortOrder = helpers.numOrNull(req.body.sort_order) ?? 0;
      const minSelect = Math.max(0, parseInt(helpers.numOrNull(req.body.min_select), 10) || 1);
      const maxSelect = Math.max(1, parseInt(helpers.numOrNull(req.body.max_select), 10) || 1);
      if (!title || !title.trim()) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });
      const configuredProducts = Array.isArray(req.body.products) ? await Promise.all(req.body.products.map(async (product) => ({
        ...product, configuration: await normalizeProductConfiguration(db, tenantId, Number(product.product_id), product.configuration ?? null),
      }))) : null;
      const [result] = await db.query(
        'INSERT INTO prod_combo_blocks (tenant_id, title, sort_order, min_select, max_select) VALUES (?,?,?,?,?)',
        [tenantId, title.trim(), sortOrder, minSelect, Math.max(minSelect, maxSelect)]
      );
      const blockId = result.insertId;
      const products = configuredProducts || [];
      if (products.length) {
        let defaultSet = false;
        for (let i = 0; i < products.length; i++) {
          const p = products[i];
          const productId = Number(p.product_id);
          if (!Number.isFinite(productId) || productId <= 0) continue;
          const isDefault = p.is_default ? 1 : (defaultSet ? 0 : (defaultSet = true, 1));
          await db.query(
            'INSERT INTO prod_combo_block_products (tenant_id, block_id, product_id, sort_order, is_default, configuration_json) VALUES (?,?,?,?,?,?)',
            [tenantId, blockId, productId, Number(p.sort_order) ?? i, isDefault, p.configuration == null ? null : JSON.stringify(p.configuration)]
          );
        }
      }
      const [[block]] = await db.query(
        'SELECT id, title, sort_order, min_select, max_select, created_at, updated_at FROM prod_combo_blocks WHERE id=? LIMIT 1',
        [blockId]
      );
      res.status(201).json({ ok: true, data: block });
    } catch (e) {
      console.error(e);
      res.status(e.status || 500).json({ ok: false, error: e.status ? e.message : 'DB_ERROR' });
    }
  });

  router.patch('/admin/combo-blocks/:id', async (req, res) => {
    let conn;
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [[existing]] = await db.query(
        'SELECT id FROM prod_combo_blocks WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (!existing) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      const [storedProducts] = Array.isArray(req.body.products) ? await db.query(
        'SELECT product_id, configuration_json FROM prod_combo_block_products WHERE tenant_id=? AND block_id=?',
        [tenantId, id]
      ) : [[]];
      const storedConfigurations = new Map(storedProducts.map(product => [Number(product.product_id),
        typeof product.configuration_json === 'string' ? JSON.parse(product.configuration_json) : product.configuration_json ?? null]));
      const configuredProducts = Array.isArray(req.body.products) ? await Promise.all(req.body.products.map(async product => {
        const productId = Number(product.product_id);
        const configuration = product.configuration ?? null;
        const unchanged = storedConfigurations.has(productId)
          && isDeepStrictEqual(storedConfigurations.get(productId), configuration);
        return { ...product, configuration: unchanged ? storedConfigurations.get(productId)
          : await normalizeProductConfiguration(db, tenantId, productId, configuration) };
      })) : null;
      const title = helpers.strOrNull(req.body.title);
      const sortOrder = helpers.numOrNull(req.body.sort_order);
      const minSelect = req.body.min_select !== undefined ? Math.max(0, parseInt(req.body.min_select, 10) || 1) : null;
      const maxSelect = req.body.max_select !== undefined ? Math.max(1, parseInt(req.body.max_select, 10) || 1) : null;
      conn = await db.getConnection();
      await conn.beginTransaction();
      if (title !== null) {
        await conn.query('UPDATE prod_combo_blocks SET title=? WHERE tenant_id=? AND id=?', [title.trim(), tenantId, id]);
      }
      if (sortOrder !== undefined && sortOrder !== null) {
        await conn.query('UPDATE prod_combo_blocks SET sort_order=? WHERE tenant_id=? AND id=?', [sortOrder, tenantId, id]);
      }
      if (minSelect !== null) {
        await conn.query('UPDATE prod_combo_blocks SET min_select=? WHERE tenant_id=? AND id=?', [minSelect, tenantId, id]);
      }
      if (maxSelect !== null) {
        await conn.query('UPDATE prod_combo_blocks SET max_select = GREATEST(COALESCE(min_select,1), ?) WHERE tenant_id=? AND id=?', [maxSelect, tenantId, id]);
      }
      if (Array.isArray(req.body.products)) {
        await conn.query('DELETE FROM prod_combo_block_products WHERE tenant_id=? AND block_id=?', [tenantId, id]);
        const products = configuredProducts;
        let defaultSet = false;
        for (let i = 0; i < products.length; i++) {
          const p = products[i];
          const productId = Number(p.product_id);
          if (!Number.isFinite(productId) || productId <= 0) continue;
          const isDefault = p.is_default ? 1 : (defaultSet ? 0 : (defaultSet = true, 1));
          await conn.query(
            'INSERT INTO prod_combo_block_products (tenant_id, block_id, product_id, sort_order, is_default, configuration_json) VALUES (?,?,?,?,?,?)',
            [tenantId, id, productId, Number(p.sort_order) ?? i, isDefault, p.configuration == null ? null : JSON.stringify(p.configuration)]
          );
        }
        // The block editor rewrites all links. Keep choices for products still in the block.
        await conn.query(`DELETE rc FROM mkt_subscription_ration_choices rc
          LEFT JOIN prod_combo_block_products bp ON bp.tenant_id=rc.tenant_id
            AND bp.block_id=rc.block_id AND bp.product_id=rc.product_id
          WHERE rc.tenant_id=? AND rc.block_id=? AND bp.id IS NULL`, [tenantId,id]);
      }
      const [[block]] = await conn.query(
        'SELECT id, title, sort_order, min_select, max_select, created_at, updated_at FROM prod_combo_blocks WHERE id=? LIMIT 1',
        [id]
      );
      await conn.commit();
      conn.release(); conn = null;
      return res.json({ ok: true, data: block });
    } catch (e) {
      if (conn) { try { await conn.rollback(); } finally { conn.release(); } }
      console.error(e);
      res.status(e.status || 500).json({ ok: false, error: e.status ? e.message : 'DB_ERROR' });
    }
  });

  router.delete('/admin/combo-blocks/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [result] = await db.query('DELETE FROM prod_combo_blocks WHERE tenant_id=? AND id=?', [tenantId, id]);
      if (result.affectedRows === 0) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Combo sets (prod_combos) CRUD + blocks
  // ------------------------------
  router.get('/admin/combos', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const [rows] = await db.query(
        `SELECT id, tenant_id, title, description, discount_percent, category_code, image_url, is_active, sale_mode, preorder_settings_json, sort_order, created_at, updated_at
         FROM prod_combos WHERE tenant_id=? ORDER BY sort_order ASC, id ASC`,
        [tenantId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/combos/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [[row]] = await db.query(
        'SELECT id, tenant_id, title, description, discount_percent, category_code, image_url, is_active, sale_mode, preorder_settings_json, sort_order, created_at, updated_at FROM prod_combos WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, id]
      );
      if (!row) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      res.json({ ok: true, data: row });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/combos/:id/blocks', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const comboId = Number(req.params.id);
      if (!Number.isFinite(comboId) || comboId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [[combo]] = await db.query('SELECT id FROM prod_combos WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, comboId]);
      if (!combo) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      const [rows] = await db.query(
        `SELECT sb.id, sb.combo_id, sb.block_id, sb.sort_order, b.title AS block_title
         FROM prod_combo_set_blocks sb
         JOIN prod_combo_blocks b ON b.id = sb.block_id AND b.tenant_id = sb.tenant_id
         WHERE sb.tenant_id=? AND sb.combo_id=? ORDER BY sb.sort_order ASC, sb.id ASC`,
        [tenantId, comboId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/combos', async (req, res) => {
    let conn = null;
    try {
      const tenantId = helpers.getTenantId(req);
      const title = helpers.strOrNull(req.body.title);
      const description = helpers.strOrNull(req.body.description) || null;
      const discountPercent = helpers.numOrNull(req.body.discount_percent) ?? 0;
      const categoryCode = helpers.strOrNull(req.body.category_code) || null;
      const imageUrl = helpers.strOrNull(req.body.image_url) || null;
      const isActive = req.body.is_active === false || req.body.is_active === '0' ? 0 : 1;
      const sortOrder = helpers.numOrNull(req.body.sort_order) ?? 0;
      if (!title || !title.trim()) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });
      const preorder = validateProductPreorder(req.body);
      if (preorder.error) return res.status(400).json({ ok: false, ...preorder });
      conn = await db.getConnection();
      await conn.beginTransaction();
      const [result] = await conn.query(
        'INSERT INTO prod_combos (tenant_id, title, description, discount_percent, category_code, image_url, is_active, sort_order, sale_mode, preorder_settings_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [tenantId, title.trim(), description, discountPercent, categoryCode, imageUrl, isActive, sortOrder, preorder.mode, preorder.settings == null ? null : JSON.stringify(preorder.settings)]
      );
      const comboId = result.insertId;
      const blocks = Array.isArray(req.body.blocks) ? req.body.blocks : [];
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const blockId = Number(b.block_id);
        if (!Number.isFinite(blockId) || blockId <= 0) continue;
        await conn.query(
          'INSERT INTO prod_combo_set_blocks (tenant_id, combo_id, block_id, sort_order) VALUES (?,?,?,?)',
          [tenantId, comboId, blockId, Number(b.sort_order) ?? i]
        );
      }
      const [[row]] = await conn.query(
        'SELECT id, tenant_id, title, description, discount_percent, category_code, image_url, is_active, sale_mode, preorder_settings_json, sort_order, created_at, updated_at FROM prod_combos WHERE id=? LIMIT 1',
        [comboId]
      );
      await conn.commit();
      res.status(201).json({ ok: true, data: row });
    } catch (e) {
      if (conn) await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally { conn?.release(); }
  });

  router.patch('/admin/combos/:id', async (req, res) => {
    let conn = null;
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [[existing]] = await db.query('SELECT id, sale_mode, preorder_settings_json FROM prod_combos WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, id]);
      if (!existing) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      const title = helpers.strOrNull(req.body.title);
      const description = req.body.description !== undefined ? helpers.strOrNull(req.body.description) : undefined;
      const discountPercent = req.body.discount_percent !== undefined ? (helpers.numOrNull(req.body.discount_percent) ?? 0) : null;
      const categoryCode = req.body.category_code !== undefined ? (helpers.strOrNull(req.body.category_code) || null) : undefined;
      const imageUrl = req.body.image_url !== undefined ? (helpers.strOrNull(req.body.image_url) || null) : undefined;
      const isActive = req.body.is_active !== undefined ? (req.body.is_active === false || req.body.is_active === '0' || req.body.is_active === 0 ? 0 : 1) : null;
      const sortOrder = req.body.sort_order !== undefined ? (helpers.numOrNull(req.body.sort_order) ?? 0) : null;
      const preorder = validateProductPreorder(req.body, existing);
      if (preorder.error) return res.status(400).json({ ok: false, ...preorder });
      const updates = [];
      const params = [];
      if (title !== null) { updates.push('title=?'); params.push(title.trim()); }
      if (description !== undefined) { updates.push('description=?'); params.push(description); }
      if (discountPercent !== null) { updates.push('discount_percent=?'); params.push(discountPercent); }
      if (categoryCode !== undefined) { updates.push('category_code=?'); params.push(categoryCode); }
      if (imageUrl !== undefined) { updates.push('image_url=?'); params.push(imageUrl); }
      if (isActive !== null) { updates.push('is_active=?'); params.push(isActive); }
      if (sortOrder !== null) { updates.push('sort_order=?'); params.push(sortOrder); }
      if (preorder.hasMode || preorder.hasSettings) {
        updates.push('sale_mode=?', 'preorder_settings_json=?');
        params.push(preorder.mode, preorder.settings == null ? null : JSON.stringify(preorder.settings));
      }
      conn = await db.getConnection();
      await conn.beginTransaction();
      if (updates.length) {
        params.push(tenantId, id);
        await conn.query('UPDATE prod_combos SET ' + updates.join(', ') + ' WHERE tenant_id=? AND id=?', params);
      }
      if (Array.isArray(req.body.blocks)) {
        await conn.query('DELETE FROM prod_combo_set_blocks WHERE tenant_id=? AND combo_id=?', [tenantId, id]);
        for (let i = 0; i < req.body.blocks.length; i++) {
          const b = req.body.blocks[i];
          const blockId = Number(b.block_id);
          if (!Number.isFinite(blockId) || blockId <= 0) continue;
          await conn.query(
            'INSERT INTO prod_combo_set_blocks (tenant_id, combo_id, block_id, sort_order) VALUES (?,?,?,?)',
            [tenantId, id, blockId, Number(b.sort_order) ?? i]
          );
        }
      }
      const [[row]] = await conn.query(
        'SELECT id, tenant_id, title, description, discount_percent, category_code, image_url, is_active, sale_mode, preorder_settings_json, sort_order, created_at, updated_at FROM prod_combos WHERE id=? LIMIT 1',
        [id]
      );
      const [blocks] = await conn.query(
        `SELECT sb.block_id, sb.sort_order, b.title AS block_title
         FROM prod_combo_set_blocks sb
         JOIN prod_combo_blocks b ON b.tenant_id=sb.tenant_id AND b.id=sb.block_id
         WHERE sb.tenant_id=? AND sb.combo_id=? ORDER BY sb.sort_order, sb.id`, [tenantId, id]);
      await conn.commit();
      res.json({ ok: true, data: row, blocks });
    } catch (e) {
      if (conn) await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally { conn?.release(); }
  });

  router.put('/admin/combos/:id/blocks', async (req, res) => {
    let conn;
    try {
      const tenantId = helpers.getTenantId(req);
      const comboId = Number(req.params.id);
      if (!Number.isFinite(comboId) || comboId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [[combo]] = await db.query('SELECT id FROM prod_combos WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, comboId]);
      if (!combo) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      conn = await db.getConnection();
      await conn.beginTransaction();
      await conn.query('DELETE FROM prod_combo_set_blocks WHERE tenant_id=? AND combo_id=?', [tenantId, comboId]);
      const blocks = Array.isArray(req.body.blocks) ? req.body.blocks : [];
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const blockId = Number(b.block_id);
        if (!Number.isFinite(blockId) || blockId <= 0) continue;
        await conn.query(
          'INSERT INTO prod_combo_set_blocks (tenant_id, combo_id, block_id, sort_order) VALUES (?,?,?,?)',
          [tenantId, comboId, blockId, Number(b.sort_order) ?? i]
        );
      }
      const [rows] = await conn.query(
        `SELECT sb.id, sb.combo_id, sb.block_id, sb.sort_order, b.title AS block_title
         FROM prod_combo_set_blocks sb
         JOIN prod_combo_blocks b ON b.id = sb.block_id AND b.tenant_id = sb.tenant_id
         WHERE sb.tenant_id=? AND sb.combo_id=? ORDER BY sb.sort_order ASC, sb.id ASC`,
        [tenantId, comboId]
      );
      await conn.commit();
      conn.release(); conn = null;
      return res.json({ ok: true, data: rows });
    } catch (e) {
      if (conn) { try { await conn.rollback(); } finally { conn.release(); } }
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/combos/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      const [result] = await db.query('DELETE FROM prod_combos WHERE tenant_id=? AND id=?', [tenantId, id]);
      if (result.affectedRows === 0) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.get('/admin/products/:id/option-assignments', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const [rows] = await db.query(
        `SELECT a.id AS assignment_id, a.group_id, a.priority, a.sort_order, a.product_display_order, a.is_component, a.is_active, a.out_of_stock_action,
                g.title, g.selection_type, g.min_select, g.max_select, g.sort_order AS group_sort_order
         FROM prod_option_assignments a
         JOIN prod_option_groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id
         WHERE a.tenant_id=? AND a.assign_type='product' AND a.assign_id=?
         ORDER BY (a.product_display_order IS NULL) ASC, a.product_display_order ASC, g.sort_order ASC, g.id ASC`,
        [tenantId, productId]
      );

      if (rows.length) {
        const groupIds = rows.map((row) => Number(row.group_id));
        const [defaultRows] = await db.query(
          `SELECT i.group_id, i.id AS option_item_id, i.default_selected AS group_default_selected,
                  i.default_variant_group_id AS group_default_variant_group_id,
                  i.default_variant_value_index AS group_default_variant_value_index,
                  s.default_selected AS product_default_selected,
                  s.variant_override_enabled, s.default_variant_group_id AS product_default_variant_group_id,
                  s.default_variant_value_index AS product_default_variant_value_index,
                  x.id AS exclusion_id
           FROM prod_option_items i
           LEFT JOIN prod_option_item_product_settings s
             ON s.tenant_id=i.tenant_id AND s.group_id=i.group_id
            AND s.option_item_id=i.id AND s.product_id=?
           LEFT JOIN prod_option_item_exclusions x
             ON x.tenant_id=i.tenant_id AND x.group_id=i.group_id
            AND x.option_item_id=i.id AND x.product_id=?
           WHERE i.tenant_id=? AND i.group_id IN (${groupIds.map(() => '?').join(',')})
             AND i.target_type='product'
           ORDER BY i.group_id, i.sort_order, i.id`,
          [productId, productId, tenantId, ...groupIds]
        );
        const defaultsByGroup = new Map();
        defaultRows.forEach((item) => {
          const groupId = Number(item.group_id);
          if (!defaultsByGroup.has(groupId)) defaultsByGroup.set(groupId, []);
          defaultsByGroup.get(groupId).push({
            option_item_id: Number(item.option_item_id),
            group_default_selected: Boolean(item.group_default_selected),
            product_default_selected: item.product_default_selected == null
              ? null : Boolean(item.product_default_selected),
            default_source: item.product_default_selected == null ? 'group' : 'product',
            effective_default_selected: !item.exclusion_id &&
              Boolean(item.product_default_selected ?? item.group_default_selected),
            group_default_variant_group_id: item.group_default_variant_group_id,
            group_default_variant_value_index: item.group_default_variant_value_index,
            product_variant_override_enabled: Boolean(item.variant_override_enabled),
            product_default_variant_group_id: item.product_default_variant_group_id,
            product_default_variant_value_index: item.product_default_variant_value_index,
          });
        });
        rows.forEach((row) => { row.item_defaults = defaultsByGroup.get(Number(row.group_id)) || []; });
      }

      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  async function addProductOptionAssignments(conn, tenantId, productId, norm) {
      await lockOptionAssignmentProducts(conn, tenantId, [productId]);
      const [packagingGroups] = await conn.query(
        `SELECT id FROM prod_option_groups WHERE tenant_id=? AND is_packaging=1 AND id IN (${norm.map(() => '?').join(',')})`,
        [tenantId, ...norm]);
      const packagingIds = new Set(packagingGroups.map(row => Number(row.id)));
      const lastPackaging = norm.filter(id => packagingIds.has(id)).at(-1);
      const selectedIds = norm.filter(id => !packagingIds.has(id) || id === lastPackaging);
      const [existing] = await conn.query(
        `SELECT id, group_id, is_active
         FROM prod_option_assignments
         WHERE tenant_id=? AND assign_type='product' AND assign_id=?
           AND group_id IN (${norm.map(() => '?').join(',')})`,
        [tenantId, productId, ...norm]
      );
      const map = new Map(existing.map((row) => [Number(row.group_id), row]));
      const added = [];
      const reenabled = [];
      const skipped = [];

      for (const groupId of selectedIds) {
        const row = map.get(groupId);
        if (!row) {
          await conn.query(
            `INSERT INTO prod_option_assignments
             (tenant_id, group_id, assign_type, assign_id, priority, sort_order, out_of_stock_action, is_active)
             VALUES (?,?,?,?,?,?,?,1)`,
            [tenantId, groupId, 'product', productId, 0, 0, 1]
          );
          added.push(groupId);
          continue;
        }
        if (row.is_active) {
          skipped.push(groupId);
          continue;
        }
        await conn.query(
          `UPDATE prod_option_assignments
           SET is_active=1, priority=0, sort_order=0, out_of_stock_action=COALESCE(out_of_stock_action, 1)
           WHERE tenant_id=? AND id=?`,
          [tenantId, row.id]
        );
        reenabled.push(groupId);
      }

      const replaced = lastPackaging ? await replaceProductPackaging(conn, tenantId, lastPackaging, [productId]) : [];
      for (const groupId of added) await excludeNewOptionItems(conn, tenantId, groupId, { productIds: [productId] });
    return { ok: true, added, reenabled, skipped, replaced };
  }

  router.post('/admin/products/:id/option-assignments', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const productId = Number(req.params.id);
    if (!Number.isFinite(productId) || productId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
    const groupIds = Array.isArray(req.body.group_ids) ? req.body.group_ids : [];
    const norm = Array.from(new Set(groupIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)));
    if (!norm.length) return res.status(400).json({ ok: false, error: 'EMPTY' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const result = await addProductOptionAssignments(conn, tenantId, productId, norm);
      await conn.commit();
      res.json(result);
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.put('/admin/products/:id/option-assignments/order', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const productId = Number(req.params.id);
    const reset = req.body?.reset === true;
    const groupIds = req.body?.group_ids;
    if (!Number.isInteger(productId) || productId <= 0 ||
        (!reset && (!Array.isArray(groupIds) || groupIds.some((id) => !Number.isInteger(id) || id <= 0) ||
          new Set(groupIds).size !== groupIds.length))) {
      return res.status(400).json({ ok: false, error: 'INVALID_OPTION_ORDER' });
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT id, group_id FROM prod_option_assignments
         WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND is_active=1 FOR UPDATE`,
        [tenantId, productId]
      );
      if (!reset && (rows.length !== groupIds.length ||
          rows.some((row) => !groupIds.includes(Number(row.group_id))))) {
        await conn.rollback();
        return res.status(400).json({ ok: false, error: 'INVALID_OPTION_ORDER' });
      }
      if (reset) {
        await conn.query(
          `UPDATE prod_option_assignments SET product_display_order=NULL
           WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND is_active=1`,
          [tenantId, productId]
        );
      } else {
        const rowByGroupId = new Map(rows.map((row) => [Number(row.group_id), Number(row.id)]));
        for (const [index, groupId] of groupIds.entries()) {
          await conn.query(
            'UPDATE prod_option_assignments SET product_display_order=? WHERE tenant_id=? AND id=?',
            [(index + 1) * 10, tenantId, rowByGroupId.get(groupId)]
          );
        }
      }
      await conn.commit();
      res.json({ ok: true });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  async function disableProductAssignment(req, res) {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      const groupId = Number(req.params.groupId);
      if (!Number.isFinite(productId) || productId <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });
      if (!Number.isFinite(groupId) || groupId <= 0) return res.status(400).json({ ok: false, error: 'BAD_GROUP_ID' });

      await db.query(
        `UPDATE prod_option_assignments
         SET is_active=0
         WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND group_id=?`,
        [tenantId, productId, groupId]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  }

  router.patch('/admin/products/:id/option-assignments/:groupId', async (req, res) => {
    if (!Object.prototype.hasOwnProperty.call(req.body || {}, 'is_component')) {
      return disableProductAssignment(req, res);
    }
    const tenantId = helpers.getTenantId(req);
    const productId = Number(req.params.id);
    const groupId = Number(req.params.groupId);
    const value = req.body.is_component;
    if (![productId, groupId].every(id => Number.isSafeInteger(id) && id > 0) ||
        (value !== null && typeof value !== 'boolean')) {
      return res.status(400).json({ ok: false, error: 'INVALID_COMPONENT_OVERRIDE' });
    }
    try {
      const [result] = await db.query(
        `UPDATE prod_option_assignments a
         JOIN prod_option_groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id AND g.is_packaging=0
         SET a.is_component=?
         WHERE a.tenant_id=? AND a.assign_type='product' AND a.assign_id=? AND a.group_id=? AND a.is_active=1`,
        [value === null ? null : Number(value), tenantId, productId, groupId]
      );
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: 'OPTION_ASSIGNMENT_NOT_FOUND' });
      return res.json({ ok: true });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });
  router.delete('/admin/products/:id/option-assignments/:groupId', disableProductAssignment);

  async function saveProductOptionItems(conn, tenantId, productId, groupId, body, { prepared = false } = {}) {
    const excludedItemIds = Array.from(new Set(
      (Array.isArray(body?.excluded_item_ids) ? body.excluded_item_ids : [])
        .map((itemId) => Number(itemId))
        .filter((itemId) => Number.isFinite(itemId) && itemId > 0)
    ));
    const itemSettings = Array.isArray(body?.item_settings) ? body.item_settings : null;

      const [assignmentRows] = await conn.query(
        `SELECT id
         FROM prod_option_assignments
         WHERE tenant_id=? AND assign_type='product' AND assign_id=? AND group_id=? AND is_active=1
         LIMIT 1 FOR UPDATE`,
        [tenantId, productId, groupId]
      );
      if (!assignmentRows.length) {

        throw Object.assign(new Error('ASSIGNMENT_NOT_FOUND'), { status: 404, response: { ok: false, error: 'ASSIGNMENT_NOT_FOUND' } });
      }

      const [[group]] = await conn.query(
        'SELECT selection_type, max_select, allow_variants FROM prod_option_groups WHERE tenant_id=? AND id=? LIMIT 1',
        [tenantId, groupId]
      );
      const [groupItemRows] = await conn.query(
        `SELECT id, target_product_id, default_selected
         FROM prod_option_items
         WHERE tenant_id=? AND group_id=? AND target_type='product' FOR UPDATE`,
        [tenantId, groupId]
      );
      const validItemIds = new Set(
        groupItemRows
          .map((row) => Number(row.id))
          .filter((itemId) => Number.isFinite(itemId) && itemId > 0)
      );
      if (Array.isArray(body.expected_item_ids) && (body.expected_item_ids.length !== validItemIds.size
          || body.expected_item_ids.some(id => !validItemIds.has(id)))) {
        throw Object.assign(new Error('INVALID_ITEM_IDS'), { status: 409 });
      }
      const invalidItemIds = excludedItemIds.filter((itemId) => !validItemIds.has(itemId));
      if (invalidItemIds.length) {

        throw Object.assign(new Error('INVALID_ITEM_IDS'), { status: 400, response: { ok: false, error: 'INVALID_ITEM_IDS', item_ids: invalidItemIds } });
      }

      if (itemSettings) {
        const itemById = new Map(groupItemRows.map((row) => [Number(row.id), row]));
        const settingIds = itemSettings.map((setting) => Number(setting.option_item_id));
        if (new Set(settingIds).size !== settingIds.length ||
            settingIds.some((itemId) => !itemById.has(itemId))) {

          throw Object.assign(new Error('INVALID_ITEM_IDS'), { status: 400, response: { ok: false, error: 'INVALID_ITEM_IDS' } });
        }
        const locked = itemSettings.filter(setting => helpers.toBool(setting.is_locked, false));
        if (locked.some(setting => excludedItemIds.includes(Number(setting.option_item_id)))) {

          throw Object.assign(new Error('INVALID_LOCKED_OPTION'), { status: 400, response: { ok: false, error: 'INVALID_LOCKED_OPTION' } });
        }
        const allowedVariants = new Map();
        if (itemSettings.length) {
          const productIds = [...new Set(groupItemRows.map((item) => Number(item.target_product_id)))];
          const [variantRows] = await conn.query(
            `SELECT va.product_id, va.variant_group_id, vg.\`values\` AS variant_values,
                    ${optionVariantExclusionsSql}
             FROM prod_variant_assignments va
             JOIN prod_variant_groups vg ON vg.tenant_id=va.tenant_id AND vg.id=va.variant_group_id
             WHERE va.tenant_id=? AND va.is_active=1 AND vg.is_active=1
               AND va.product_id IN (${productIds.map(() => '?').join(',')})`,
            [tenantId, ...productIds]
          );
          variantRows.forEach((row) => allowedVariants.set(
            `${row.product_id}:${row.variant_group_id}`, { values: readVariantValues(row.variant_values), excluded: readVariantValues(row.excluded).map(Number) }
          ));
        }
        for (const setting of itemSettings) {
          const targetProductId = Number(itemById.get(Number(setting.option_item_id)).target_product_id);
          const invalidVariant = () => Object.assign(new Error('INVALID_DEFAULT_VARIANT'), {
            status: 400, response: { ok: false, error: 'INVALID_DEFAULT_VARIANT', product_id: targetProductId, group_id: groupId },
          });
          const hasActiveVariants = [...allowedVariants.keys()].some(key => key.startsWith(`${targetProductId}:`));
          if (!group?.allow_variants || !hasActiveVariants) {
            setting.variant_override_enabled = false;
            setting.default_variant_group_id = null;
            setting.default_variant_value_index = null;
            if (setting.configuration && typeof setting.configuration === 'object' && !Array.isArray(setting.configuration)) {
              setting.configuration = { ...setting.configuration, variant_group_id: null,
                variant_value_index: null, variant_label: '', variant_group: null, variants: [] };
            }
          }
          if (prepared) {
            const config = setting.configuration;
            if (config != null && (typeof config !== 'object' || Array.isArray(config)
                || !Array.isArray(config.ingredients) || config.ingredients.length > 1000
                || config.ingredients.some(row => !Number.isSafeInteger(Number(row.ingredient_id))
                  || Number(row.ingredient_id) <= 0 || !Number.isFinite(Number(row.quantity ?? row.qty)) || Number(row.quantity ?? row.qty) < 0))) {
              throw Object.assign(new Error('INVALID_PRODUCT_CONFIGURATION'), { status: 400 });
            }
            if (config != null) setting.configuration = { ...config, option_items: [], option_item_ids: [] };
          } else {
            setting.configuration = await normalizeProductConfiguration(conn, tenantId,
              Number(itemById.get(Number(setting.option_item_id)).target_product_id), setting.configuration ?? null, 0, false, true);
          }
          if (setting.default_selected != null && ![0, 1, false, true].includes(setting.default_selected)) {

            throw Object.assign(new Error('INVALID_DEFAULT_SELECTED'), { status: 400, response: { ok: false, error: 'INVALID_DEFAULT_SELECTED' } });
          }
          const hasVariantOverride = helpers.toBool(setting.variant_override_enabled, false);
          const variantGroupId = setting.default_variant_group_id == null ? null : Number(setting.default_variant_group_id);
          const variantIndex = setting.default_variant_value_index == null ? null : Number(setting.default_variant_value_index);
          if (!hasVariantOverride && (variantGroupId != null || variantIndex != null)) throw invalidVariant();
          if ((variantGroupId == null) !== (variantIndex == null)) throw invalidVariant();
          if (variantGroupId != null) {
            const allowed = allowedVariants.get(`${targetProductId}:${variantGroupId}`);
            if (!allowed || !Number.isInteger(variantIndex) || variantIndex < 0 ||
                variantIndex >= allowed.values.length || allowed.excluded.includes(variantIndex)) throw invalidVariant();
          }
        }
      }

      if (excludedItemIds.length || typeof body.manual_item_filter === 'boolean') {
        const manual = excludedItemIds.length > 0 || body.manual_item_filter === true;
        await conn.query('UPDATE prod_option_assignments SET manual_item_filter=? WHERE tenant_id=? AND id=? AND manual_item_filter<>?',
          [Number(manual), tenantId, assignmentRows[0].id, Number(manual)]);
      }
      await conn.query(
        `DELETE FROM prod_option_item_exclusions
         WHERE tenant_id=? AND product_id=? AND group_id=?`,
        [tenantId, productId, groupId]
      );

      if (excludedItemIds.length) {
        await conn.query(
          `INSERT INTO prod_option_item_exclusions
           (tenant_id, product_id, group_id, option_item_id)
           VALUES ${excludedItemIds.map(() => '(?,?,?,?)').join(',')}`,
          excludedItemIds.flatMap((itemId) => [tenantId, productId, groupId, itemId])
        );
      }

      if (itemSettings) {
        await conn.query(
          'DELETE FROM prod_option_item_product_settings WHERE tenant_id=? AND product_id=? AND group_id=?',
          [tenantId, productId, groupId]
        );
        const savedSettings = itemSettings.filter((setting) =>
          setting.default_selected != null || helpers.toBool(setting.is_locked, false) || helpers.toBool(setting.variant_override_enabled, false) || setting.configuration != null
        );
        if (savedSettings.length) {
          await conn.query(
            `INSERT INTO prod_option_item_product_settings
             (tenant_id, product_id, group_id, option_item_id, default_selected, is_locked,
              variant_override_enabled, default_variant_group_id, default_variant_value_index, configuration_json)
             VALUES ?`,
            [savedSettings.map((setting) => [
              tenantId, productId, groupId, Number(setting.option_item_id),
              setting.default_selected == null ? null : (helpers.toBool(setting.default_selected, false) ? 1 : 0),
              helpers.toBool(setting.is_locked, false) ? 1 : 0,
              helpers.toBool(setting.variant_override_enabled, false) ? 1 : 0,
              setting.default_variant_group_id == null ? null : Number(setting.default_variant_group_id),
              setting.default_variant_value_index == null ? null : Number(setting.default_variant_value_index),
              setting.configuration == null ? null : JSON.stringify(setting.configuration),
            ])]
          );
        }
      }

    return { ok: true, data: { product_id: productId, group_id: groupId,
      excluded_item_ids: excludedItemIds,
      visible_item_ids: Array.from(validItemIds).filter(id => !excludedItemIds.includes(id)),
    } };
  }

  router.put('/admin/products/:id/option-assignments/:groupId/item-exclusions', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const productId = Number(req.params.id);
    const groupId = Number(req.params.groupId);
    if (!Number.isFinite(productId) || productId <= 0) {
      return res.status(400).json({ ok: false, error: 'BAD_ID' });
    }
    if (!Number.isFinite(groupId) || groupId <= 0) {
      return res.status(400).json({ ok: false, error: 'BAD_GROUP_ID' });
    }

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const result = await saveProductOptionItems(conn, tenantId, productId, groupId, req.body);
      await syncProductVariantReferences(conn, tenantId, productId);
      await conn.commit();
      return res.json(result);
    } catch (error) {
      await conn.rollback();
      console.error(error);
      return res.status(error.status || 500).json(error.response || { ok: false, error: error.status ? error.message : 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.put('/admin/products/:id/variant-assignments/:groupId/value-exclusions', async (req, res) => {
    const tenantId = helpers.getTenantId(req);
    const productId = Number(req.params.id);
    const groupId = Number(req.params.groupId);
    if (!Number.isFinite(productId) || productId <= 0) {
      return res.status(400).json({ ok: false, error: 'BAD_ID' });
    }
    if (!Number.isFinite(groupId) || groupId <= 0) {
      return res.status(400).json({ ok: false, error: 'BAD_GROUP_ID' });
    }

    const excludedValueIndexes = Array.from(new Set(
      (Array.isArray(req.body?.excluded_value_indexes) ? req.body.excluded_value_indexes : [])
        .map((valueIndex) => Number(valueIndex))
        .filter((valueIndex) => Number.isFinite(valueIndex) && valueIndex >= 0)
    ));

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();

      const [assignmentRows] = await conn.query(
        `SELECT id, default_value_index
         FROM prod_variant_assignments
         WHERE tenant_id=? AND product_id=? AND variant_group_id=? AND is_active=1
         LIMIT 1`,
        [tenantId, productId, groupId]
      );
      if (!assignmentRows.length) {
        await conn.rollback();
        return res.status(404).json({ ok: false, error: 'ASSIGNMENT_NOT_FOUND' });
      }

      const [groupRows] = await conn.query(
        `SELECT \`values\`, default_value_index
         FROM prod_variant_groups
         WHERE tenant_id=? AND id=?
         LIMIT 1`,
        [tenantId, groupId]
      );
      if (!groupRows.length) {
        await conn.rollback();
        return res.status(404).json({ ok: false, error: 'GROUP_NOT_FOUND' });
      }

      const values = readVariantValues(groupRows[0].values);
      const invalidValueIndexes = excludedValueIndexes.filter((valueIndex) => valueIndex < 0 || valueIndex >= values.length);
      if (invalidValueIndexes.length) {
        await conn.rollback();
        return res.status(400).json({ ok: false, error: 'INVALID_VALUE_INDEXES', value_indexes: invalidValueIndexes });
      }

      const visibleValueIndexes = values
        .map((_, valueIndex) => valueIndex)
        .filter((valueIndex) => !excludedValueIndexes.includes(valueIndex));
      if (!visibleValueIndexes.length) {
        await conn.rollback();
        return res.status(400).json({ ok: false, error: 'AT_LEAST_ONE_VALUE_REQUIRED' });
      }

      await conn.query(
        `DELETE FROM prod_variant_value_exclusions
         WHERE tenant_id=? AND product_id=? AND variant_group_id=?`,
        [tenantId, productId, groupId]
      );

      if (excludedValueIndexes.length) {
        await conn.query(
          `INSERT INTO prod_variant_value_exclusions
           (tenant_id, product_id, variant_group_id, value_index)
           VALUES ${excludedValueIndexes.map(() => '(?,?,?,?)').join(',')}`,
          excludedValueIndexes.flatMap((valueIndex) => [tenantId, productId, groupId, valueIndex])
        );
      }

      const assignmentDefaultValueIndex = assignmentRows[0].default_value_index != null
        ? Number(assignmentRows[0].default_value_index)
        : null;
      const groupDefaultValueIndex = groupRows[0].default_value_index != null
        ? Number(groupRows[0].default_value_index)
        : null;
      const rawDefaultValueIndex = assignmentDefaultValueIndex != null ? assignmentDefaultValueIndex : groupDefaultValueIndex;
      const resolvedDefaultValueIndex = visibleValueIndexes.includes(rawDefaultValueIndex)
        ? rawDefaultValueIndex
        : visibleValueIndexes[0];

      await conn.commit();

      return res.json({
        ok: true,
        data: {
          product_id: productId,
          group_id: groupId,
          excluded_value_indexes: excludedValueIndexes,
          visible_value_indexes: visibleValueIndexes,
          resolved_default_value_index: resolvedDefaultValueIndex,
          resolved_default_visible_index: visibleValueIndexes.indexOf(resolvedDefaultValueIndex),
        },
      });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      return res.status(500).json({ ok: false, error: 'DB_ERROR' });
    } finally {
      conn.release();
    }
  });

  router.get('/new-order/bootstrap', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const cacheKey = makeAdminCacheKey("new-order-bootstrap", { tenantId, storeId });
      const { payload, cacheState } = await loadAdminCachedPayload(
        cacheKey,
        5_000,
        async () => {
          const [
            categories,
            checkoutBlocksRows,
            unitConversionsRows,
            deliveryTypesRows,
            paymentTypesRows,
            timeOptionsRows,
            orderStatusesRows,
            storesRows,
            checkoutEnabled,
          ] = await Promise.all([
            helpers.ensureDefaultCategories(db, tenantId),
            db.query(
              `SELECT id, title, require_all, sort_order
               FROM prod_checkout_constructor_blocks
               WHERE tenant_id=? AND is_active=1
               ORDER BY sort_order ASC, id ASC`,
              [tenantId]
            ),
            db.query(
              `SELECT id, from_unit_id, to_unit_id, factor, is_active
               FROM prod_unit_conversions
               WHERE tenant_id=? AND is_active=1`,
              [tenantId]
            ),
            db.query(
              `SELECT id, code, title, icon, sort, is_active, is_default, require_client_data, show_on_site
               FROM order_delivery_types
               WHERE tenant_id=? AND store_id=1
               ORDER BY sort ASC, id ASC`,
              [tenantId]
            ),
            db.query(
              `SELECT id, code, title, icon, sort, is_active
               FROM order_payments
               WHERE tenant_id=? AND store_id=1
               ORDER BY sort ASC, id ASC`,
              [tenantId]
            ),
            db.query(
              `SELECT id, code, title, icon, description, sort, is_active,
                      has_time_window, starts_at, ends_at, step_minutes, lead_minutes
               FROM order_time_options
               WHERE tenant_id=? AND store_id=1
               ORDER BY sort ASC, id ASC`,
              [tenantId]
            ),
            db.query(
              `SELECT id, code, title, subtitle, icon, color, sort
               FROM order_statuses
               WHERE tenant_id=? AND store_id=? AND is_active=1
               ORDER BY sort ASC, id ASC`,
              [tenantId, storeId]
            ),
            db.query(
              `SELECT id, name, address, city, is_active
               FROM ten_stores
               WHERE tenant_id=?
               ORDER BY id ASC`,
              [tenantId]
            ),
            readCheckoutScreenEnabled(tenantId),
          ]);

          const blocksRows = Array.isArray(checkoutBlocksRows?.[0]) ? checkoutBlocksRows[0] : [];
          const blockIds = blocksRows.map((row) => Number(row.id)).filter((id) => Number.isFinite(id) && id > 0);
          let blockCategoriesRows = [];
          if (blockIds.length) {
            const [rows] = await db.query(
              `SELECT block_id, category_id, sort_order
               FROM prod_checkout_constructor_block_categories
               WHERE tenant_id=? AND block_id IN (?)
               ORDER BY sort_order ASC, id ASC`,
              [tenantId, blockIds]
            );
            blockCategoriesRows = Array.isArray(rows) ? rows : [];
          }
          const categoriesByBlock = new Map();
          blockCategoriesRows.forEach((row) => {
            const blockId = Number(row.block_id || 0);
            const categoryId = Number(row.category_id || 0);
            if (!(blockId > 0) || !(categoryId > 0)) return;
            if (!categoriesByBlock.has(blockId)) categoriesByBlock.set(blockId, []);
            categoriesByBlock.get(blockId).push(categoryId);
          });
          const checkoutBlocks = blocksRows.map((row) => {
            const id = Number(row.id || 0);
            return {
              id,
              title: String(row.title || ''),
              requireAll: Number(row.require_all || 0) !== 0,
              categoryIds: categoriesByBlock.get(id) || [],
            };
          });

          return {
            ok: true,
            data: {
              categories: Array.isArray(categories) ? categories : [],
              checkout: { blocks: checkoutBlocks, enabled: checkoutEnabled },
              refs: {
                unit_conversions: Array.isArray(unitConversionsRows?.[0]) ? unitConversionsRows[0] : [],
                delivery_types: Array.isArray(deliveryTypesRows?.[0]) ? deliveryTypesRows[0] : [],
                payment_types: Array.isArray(paymentTypesRows?.[0]) ? paymentTypesRows[0] : [],
                time_options: Array.isArray(timeOptionsRows?.[0]) ? timeOptionsRows[0] : [],
                order_statuses: Array.isArray(orderStatusesRows?.[0]) ? orderStatusesRows[0] : [],
                stores: Array.isArray(storesRows?.[0]) ? storesRows[0] : [],
              },
            },
          };
        }
      );
      res.set("x-admin-cache", cacheState);
      return res.json({ ...payload, data: { ...payload.data, autoAdd: await loadAutoAdd(req) } });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ ok: false, error: "DB_ERROR" });
    }
  });

  // ------------------------------
  // Units: /api/admin/units
  // ------------------------------
  router.get('/admin/units', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const showAll = String(req.query.all || "") === "1";
      const whereActive = showAll ? "" : "AND is_active=1";
      const [rows] = await db.query(
        `SELECT id, code, title, short_title, sort_order, is_active
         FROM prod_units
         WHERE tenant_id=? ${whereActive}
         ORDER BY sort_order ASC, id ASC`,
        [tenantId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/units', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const title = helpers.strOrNull(req.body.title);
      if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });

      const code = helpers.strOrNull(req.body.code) || helpers.makeCodeFromTitle(title);
      const shortTitle = helpers.strOrNull(req.body.short_title);
      const sortOrder = helpers.numOrNull(req.body.sort_order) ?? 0;
      const isActive = helpers.toBool(req.body.is_active, true) ? 1 : 0;

      const [result] = await db.query(
        `INSERT INTO prod_units
         (tenant_id, code, title, short_title, sort_order, is_active)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [tenantId, code, title, shortTitle, sortOrder, isActive]
      );

      res.json({ ok: true, id: result.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.put('/admin/units/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      const title = helpers.strOrNull(req.body.title);
      if (!title) return res.status(400).json({ ok: false, error: 'TITLE_REQUIRED' });

      const code = helpers.strOrNull(req.body.code) || helpers.makeCodeFromTitle(title);
      const shortTitle = helpers.strOrNull(req.body.short_title);
      const sortOrder = helpers.numOrNull(req.body.sort_order) ?? 0;
      const isActive = helpers.toBool(req.body.is_active, true) ? 1 : 0;

      await db.query(
        `UPDATE prod_units
         SET code=?, title=?, short_title=?, sort_order=?, is_active=?
         WHERE tenant_id=? AND id=?`,
        [code, title, shortTitle, sortOrder, isActive, tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/units/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ ok: false, error: 'BAD_ID' });

      await db.query(
        `UPDATE prod_units
         SET is_active=0
         WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Unit conversions: /api/admin/unit-conversions
  // ------------------------------
  router.get('/admin/unit-conversions', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const showAll = String(req.query.all || "") === "1";
      const whereActive = showAll ? "" : "AND is_active=1";
      const [rows] = await db.query(
        `SELECT id, from_unit_id, to_unit_id, factor, is_active
         FROM prod_unit_conversions
         WHERE tenant_id=? ${whereActive}
         ORDER BY id ASC`,
        [tenantId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/unit-conversions', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const fromUnitId = helpers.numOrNull(req.body.from_unit_id);
      const toUnitId = helpers.numOrNull(req.body.to_unit_id);
      const factor = helpers.numOrNull(req.body.factor);
      if (!fromUnitId || !toUnitId || !factor) {
        return res.status(400).json({ ok: false, error: 'BAD_PARAMS' });
      }

      const [result] = await db.query(
        `INSERT INTO prod_unit_conversions
         (tenant_id, from_unit_id, to_unit_id, factor, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [tenantId, fromUnitId, toUnitId, factor]
      );
      res.json({ ok: true, id: result.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.put('/admin/unit-conversions/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      const fromUnitId = helpers.numOrNull(req.body.from_unit_id);
      const toUnitId = helpers.numOrNull(req.body.to_unit_id);
      const factor = helpers.numOrNull(req.body.factor);
      const isActive = helpers.toBool(req.body.is_active, true) ? 1 : 0;
      if (!fromUnitId || !toUnitId || !factor) {
        return res.status(400).json({ ok: false, error: 'BAD_PARAMS' });
      }

      await db.query(
        `UPDATE prod_unit_conversions
         SET from_unit_id=?, to_unit_id=?, factor=?, is_active=?
         WHERE tenant_id=? AND id=?`,
        [fromUnitId, toUnitId, factor, isActive, tenantId, id]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/unit-conversions/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      await db.query(
        `UPDATE prod_unit_conversions
         SET is_active=0
         WHERE tenant_id=? AND id=?`,
        [tenantId, id]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Product unit links: /api/admin/products/:id/unit-links
  // ------------------------------
  router.get('/admin/products/:id/unit-links', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      const [rows] = await db.query(
        `SELECT id, unit_id, base_unit_id, factor
         FROM prod_product_unit_links
         WHERE tenant_id=? AND product_id=?
         ORDER BY id ASC`,
        [tenantId, productId]
      );
      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/products/:id/unit-links', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      const unitId = helpers.numOrNull(req.body.unit_id);
      const baseUnitId = helpers.numOrNull(req.body.base_unit_id);
      const factor = helpers.numOrNull(req.body.factor);
      if (!unitId || !baseUnitId || !factor) {
        return res.status(400).json({ ok: false, error: 'BAD_PARAMS' });
      }

      const [existing] = await db.query(
        `SELECT id FROM prod_product_unit_links
         WHERE tenant_id=? AND product_id=? AND unit_id=? AND base_unit_id=?`,
        [tenantId, productId, unitId, baseUnitId]
      );

      if (existing.length) {
        await db.query(
          `UPDATE prod_product_unit_links
           SET factor=?
           WHERE tenant_id=? AND id=?`,
          [factor, tenantId, existing[0].id]
        );
        return res.json({ ok: true, id: existing[0].id });
      }

      const [result] = await db.query(
        `INSERT INTO prod_product_unit_links
         (tenant_id, product_id, unit_id, base_unit_id, factor)
         VALUES (?, ?, ?, ?, ?)`,
        [tenantId, productId, unitId, baseUnitId, factor]
      );
      res.json({ ok: true, id: result.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/products/:id/unit-links/:unitId', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      const unitId = Number(req.params.unitId);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      if (!Number.isFinite(unitId) || unitId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_UNIT_ID' });
      }

      await db.query(
        `DELETE FROM prod_product_unit_links
         WHERE tenant_id=? AND product_id=? AND unit_id=?`,
        [tenantId, productId, unitId]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  // ------------------------------
  // Product Ingredients: /api/admin/products/:id/ingredients
  // ------------------------------
  router.get('/admin/products/:id/ingredients', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      const [pcsRows] = await db.query(
        `SELECT id FROM prod_units WHERE tenant_id=? AND code='pcs' LIMIT 1`,
        [tenantId]
      );
      const pcsUnitId = pcsRows.length ? Number(pcsRows[0].id) : null;

      let recipeBaseUnitId = null;
      if (pcsUnitId) {
        const [recipeRows] = await db.query(
          `SELECT base_unit_id FROM prod_products WHERE tenant_id=? AND id=? LIMIT 1`,
          [tenantId, productId]
        );
        if (recipeRows.length && recipeRows[0].base_unit_id) {
          recipeBaseUnitId = Number(recipeRows[0].base_unit_id);
        }
      }

      const [rows] = await db.query(
        `SELECT 
           i.id,
           i.ingredient_id,
           i.quantity,
           i.loss_percent,
           i.unit_id,
           i.quantity_min,
           i.quantity_max,
           i.quantity_step,
           i.price_override,
           i.is_variable,
           i.sort_order,
           p.name AS ingredient_name,
           EXISTS (SELECT 1 FROM prod_product_ingredients child_recipe
                  WHERE child_recipe.tenant_id=p.tenant_id AND child_recipe.product_id=p.id) AS ingredient_has_composition,
           p.price AS ingredient_price,
           p.old_price AS ingredient_old_price,
           p.cost_price AS ingredient_cost_price,
           p.base_unit_id AS ingredient_base_unit_id,
           p.base_qty AS ingredient_base_qty,
           p.nutrition_protein_100g,
           p.nutrition_fat_100g,
           p.nutrition_carbs_100g,
           p.photos_json AS ingredient_photos,
           p.unit_id AS ingredient_unit_id,
           u.code AS unit_code,
           u.title AS unit_title,
           u.short_title AS unit_short_title,
           pul.factor AS ingredient_pcs_factor
         FROM prod_product_ingredients i
         JOIN prod_products p ON p.tenant_id=i.tenant_id AND p.id=i.ingredient_id
         JOIN prod_units u ON u.id=i.unit_id
         LEFT JOIN prod_product_unit_links pul
           ON pul.tenant_id=i.tenant_id
          AND pul.product_id=i.ingredient_id
          AND pul.unit_id=?
          AND (
            (p.base_unit_id = ? AND pul.base_unit_id = ?)
            OR
            (p.base_unit_id <> ? AND pul.base_unit_id = p.base_unit_id)
          )
         WHERE i.tenant_id=? AND i.product_id=?
         ORDER BY i.sort_order ASC, i.id ASC`,
        [pcsUnitId || 0, pcsUnitId || 0, recipeBaseUnitId || 0, pcsUnitId || 0, tenantId, productId]
      );

      for (const r of rows) {
        r.ingredient_photos = helpers.safeJsonArray(r.ingredient_photos);
        decorateProductNutritionRow(r);
      }
      const nutritionStatus = await getProductNutritionStatus(tenantId, productId);
      for (const r of rows) {
        const ingredientName = String(r.ingredient_name || "").trim();
        const problems = (nutritionStatus.nutrition_problems || []).filter((problem) => {
          const path = Array.isArray(problem.path) ? problem.path : [];
          return path.slice(1).includes(ingredientName);
        });
        r.nutrition_incomplete = problems.length > 0;
        r.nutrition_problems = problems;
        try {
          const ingredientNutrition = await getProductNutritionStatus(tenantId, Number(r.ingredient_id));
          r.nutrition_per_100g = ingredientNutrition.nutrition_per_100g;
          r.nutrition_kcal_100g = ingredientNutrition.nutrition_per_100g?.kcal ?? r.nutrition_kcal_100g;
        } catch {}
      }

      res.json({ ok: true, data: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.post('/admin/products/:id/ingredients', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }

      const ingredientId = Number(req.body.ingredient_id);
      if (!Number.isFinite(ingredientId) || ingredientId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_INGREDIENT_ID' });
      }

      // Get unit_id from ingredient product if not provided
      let unitId = Number(req.body.unit_id);
      if (!Number.isFinite(unitId) || unitId <= 0) {
        const [ingredientRows] = await db.query(
          `SELECT unit_id FROM prod_products WHERE tenant_id=? AND id=?`,
          [tenantId, ingredientId]
        );
        if (ingredientRows.length && ingredientRows[0].unit_id) {
          unitId = Number(ingredientRows[0].unit_id);
        } else {
          return res.status(400).json({ ok: false, error: 'BAD_UNIT_ID' });
        }
      }

      const quantity = helpers.numOrNull(req.body.quantity) ?? 1;
      const lossPercent = req.body.loss_percent == null ? null : Number(req.body.loss_percent);
      if (lossPercent != null && (!Number.isFinite(lossPercent) || lossPercent < 0 || lossPercent > 100)) {
        return res.status(400).json({ ok: false, error: 'BAD_INGREDIENT_LOSS_PERCENT' });
      }
      const quantityMin = helpers.numOrNull(req.body.quantity_min);
      const quantityMax = helpers.numOrNull(req.body.quantity_max);
      const quantityStep = helpers.numOrNull(req.body.quantity_step);
      const priceOverride = helpers.numOrNull(req.body.price_override);
      const isVariable = Number(req.body.is_variable) === 1 ? 1 : 0;
      const sortOrder = Number(req.body.sort_order) || 0;

      // Check if already exists
      const [existing] = await db.query(
        `SELECT id FROM prod_product_ingredients
         WHERE tenant_id=? AND product_id=? AND ingredient_id=?`,
        [tenantId, productId, ingredientId]
      );

      if (existing.length) {
        return res.status(400).json({ ok: false, error: 'ALREADY_EXISTS' });
      }

      const [result] = await db.query(
        `INSERT INTO prod_product_ingredients
         (tenant_id, product_id, ingredient_id, quantity, unit_id, quantity_min, quantity_max, quantity_step, price_override, is_variable, sort_order, loss_percent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tenantId, productId, ingredientId, quantity, unitId, quantityMin, quantityMax, quantityStep, priceOverride, isVariable, sortOrder, lossPercent ?? 0]
      );

      res.json({ ok: true, id: result.insertId });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.put('/admin/products/:id/ingredients/:ingredientId', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      const ingredientId = Number(req.params.ingredientId);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      if (!Number.isFinite(ingredientId) || ingredientId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_INGREDIENT_ID' });
      }

      const unitId = Number(req.body.unit_id);
      if (!Number.isFinite(unitId) || unitId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_UNIT_ID' });
      }

      const quantity = helpers.numOrNull(req.body.quantity) ?? 1;
      const lossPercent = req.body.loss_percent == null ? null : Number(req.body.loss_percent);
      if (lossPercent != null && (!Number.isFinite(lossPercent) || lossPercent < 0 || lossPercent > 100)) {
        return res.status(400).json({ ok: false, error: 'BAD_INGREDIENT_LOSS_PERCENT' });
      }
      const quantityMin = helpers.numOrNull(req.body.quantity_min);
      const quantityMax = helpers.numOrNull(req.body.quantity_max);
      const quantityStep = helpers.numOrNull(req.body.quantity_step);
      const priceOverride = helpers.numOrNull(req.body.price_override);
      const isVariable = Number(req.body.is_variable) === 1 ? 1 : 0;
      const sortOrder = Number(req.body.sort_order) || 0;

      await db.query(
        `UPDATE prod_product_ingredients
         SET quantity=?, unit_id=?, quantity_min=?, quantity_max=?, quantity_step=?, price_override=?, is_variable=?, sort_order=?, loss_percent=COALESCE(?, loss_percent)
         WHERE tenant_id=? AND product_id=? AND ingredient_id=?`,
        [quantity, unitId, quantityMin, quantityMax, quantityStep, priceOverride, isVariable, sortOrder, lossPercent, tenantId, productId, ingredientId]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  router.delete('/admin/products/:id/ingredients/:ingredientId', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const productId = Number(req.params.id);
      const ingredientId = Number(req.params.ingredientId);
      if (!Number.isFinite(productId) || productId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_ID' });
      }
      if (!Number.isFinite(ingredientId) || ingredientId <= 0) {
        return res.status(400).json({ ok: false, error: 'BAD_INGREDIENT_ID' });
      }

      await db.query(
        `DELETE FROM prod_product_ingredients
         WHERE tenant_id=? AND product_id=? AND ingredient_id=?`,
        [tenantId, productId, ingredientId]
      );

      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false, error: 'DB_ERROR' });
    }
  });

  return router;
};

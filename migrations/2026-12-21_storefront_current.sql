-- MySQL 8.0.37. Run each numbered statement separately with app and workers stopped.
-- Stop on error. Do not repeat completed DDL or run on already migrated stores.
-- Back up first. Start the updated application only after all statements succeed.
-- NULL = legacy data, 0 = pending job/save, 1 = current entity.
-- Legacy publications stay readable until the first successful rebuild per store.
-- 1. Keep the STORED version_content_hash column to avoid rebuilding the table.
ALTER TABLE storefront_catalog_snapshots
  ADD COLUMN record_slot TINYINT UNSIGNED NULL DEFAULT NULL,
  ADD COLUMN snapshot_version VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN state_checkpoint BIGINT UNSIGNED NULL,
  ALGORITHM=INSTANT;

-- 2.
ALTER TABLE storefront_catalog_snapshots
  ADD UNIQUE KEY uq_storefront_current (tenant_id,store_id,entity_type,entity_id,record_slot),
  ALGORITHM=INPLACE;

-- 3. Only the published roots, their referenced records and current states
-- are addressable. DISTINCT materializes the referenced IDs before updating.
UPDATE storefront_catalog_snapshots s
JOIN (
  SELECT DISTINCT r.tenant_id,r.store_id,j.snapshot_id
  FROM storefront_catalog_snapshots r
  JOIN JSON_TABLE(r.dependency_refs_json, '$.*.*'
    COLUMNS (snapshot_id BIGINT UNSIGNED PATH '$' ERROR ON ERROR)) AS j ON TRUE
  WHERE r.entity_type='catalog' AND r.published_slot=1 AND r.status='ready'
  UNION
  SELECT tenant_id,store_id,id FROM storefront_catalog_snapshots
  WHERE published_slot=1 AND status='ready'
) live ON live.tenant_id=s.tenant_id AND live.store_id=s.store_id AND live.snapshot_id=s.id
SET s.snapshot_version=CAST(s.id AS CHAR)
WHERE s.status='ready' AND s.snapshot_version IS NULL;

-- 4.
ALTER TABLE storefront_catalog_snapshots
  ADD UNIQUE KEY uq_storefront_version (snapshot_version),
  ALGORITHM=INPLACE;

-- 5. Preserve interrupted multi-step saves. A save is released by its final prepare.
UPDATE storefront_catalog_snapshots s
JOIN (SELECT MAX(id) AS pending_id FROM storefront_catalog_snapshots
      WHERE entity_type='product' AND status='building'
        AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true
      GROUP BY tenant_id,store_id,entity_id) h ON h.pending_id=s.id
SET s.record_slot=0;

-- 6.
ALTER TABLE storefront_catalog_snapshots ALTER COLUMN record_slot SET DEFAULT 0,
  ALGORITHM=INSTANT;

-- 7. Only the new application may write after this step.
ALTER TABLE storefront_catalog_snapshots DROP INDEX uq_storefront_snapshot_source,
  ALGORITHM=INPLACE;

-- Run the following SELECT separately AFTER the updated application has published.
-- A migrated store has one current_root and zero legacy_rows.
-- Old rows remain until that store's first successful publication.
/*
SELECT tenant_id,store_id,
       SUM(record_slot=1 AND entity_type='catalog' AND published_slot=1) AS current_root,
       SUM(record_slot IS NULL) AS legacy_rows,
       SUM(record_slot=1 AND entity_type='product') AS products,
       SUM(record_slot=1 AND entity_type='product_state') AS product_states,
       SUM(record_slot=1 AND entity_type='combo') AS combos,
       SUM(record_slot=1 AND entity_type='combo_state') AS combo_states,
       SUM(record_slot=0) AS pending_jobs
FROM storefront_catalog_snapshots
GROUP BY tenant_id,store_id;
*/

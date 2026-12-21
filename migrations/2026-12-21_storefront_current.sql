-- MySQL 8. Run once after 2026-12-20_prod_upgrade.sql, with app and workers stopped.
-- Back up first. Start the updated application only after all statements succeed.
-- NULL = legacy data, 0 = pending job/save, 1 = current entity.
-- Legacy publications stay readable until the first successful rebuild per store.
ALTER TABLE storefront_catalog_snapshots
  DROP INDEX uq_storefront_snapshot_source,
  DROP COLUMN version_content_hash,
  ADD COLUMN record_slot TINYINT UNSIGNED NULL DEFAULT NULL,
  ADD COLUMN snapshot_version VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN state_checkpoint BIGINT UNSIGNED NULL,
  ADD UNIQUE KEY uq_storefront_current (tenant_id,store_id,entity_type,entity_id,record_slot),
  ADD UNIQUE KEY uq_storefront_version (snapshot_version);

UPDATE storefront_catalog_snapshots SET snapshot_version=CAST(id AS CHAR)
WHERE status='ready';

-- Preserve interrupted multi-step saves. A save is released by its final prepare.
UPDATE storefront_catalog_snapshots s
JOIN (SELECT MAX(id) AS pending_id FROM storefront_catalog_snapshots
      WHERE entity_type='product' AND status='building'
        AND JSON_EXTRACT(dependency_refs_json,'$.save_pending')=true
      GROUP BY tenant_id,store_id,entity_id) h ON h.pending_id=s.id
SET s.record_slot=0;

ALTER TABLE storefront_catalog_snapshots ALTER COLUMN record_slot SET DEFAULT 0;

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

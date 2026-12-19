-- Run after 2026-12-19_delivery_rules.sql, in one session.
-- Only the six legacy zones of tenant 1, store 1. Preserve all saved rules.
START TRANSACTION;

UPDATE ten_delivery_zones AS z
JOIN ten_delivery_zone_stores AS s
  ON s.tenant_id = z.tenant_id AND s.delivery_zone_id = z.id AND s.store_id = 1
JOIN ten_delivery_zone_price_tiers AS t
  ON t.tenant_id = z.tenant_id AND t.delivery_zone_id = z.id
 AND t.id = (
   SELECT p.id
   FROM ten_delivery_zone_price_tiers AS p
   WHERE p.tenant_id = z.tenant_id AND p.delivery_zone_id = z.id
   ORDER BY p.min_order_amount, p.sort_order, p.delivery_cost, p.id
   LIMIT 1
 )
SET z.delivery_rules = JSON_SET('{"inherit":true}', '$.base_price', t.delivery_cost),
    z.updated_at = NOW()
WHERE z.tenant_id = 1 AND z.id IN (1, 2, 3, 4, 5, 7)
  AND z.is_active = 1 AND z.delivery_rules IS NULL AND t.delivery_cost >= 0;

SET @updated_zones = ROW_COUNT();

INSERT INTO catalog_changes (tenant_id, store_id, entity_type, entity_id, operation)
SELECT tenant_id, id, 'checkout_settings', NULL, 'upsert'
FROM ten_stores
WHERE tenant_id = 1 AND @updated_zones > 0;

COMMIT;

SELECT @updated_zones AS updated_zones;
SELECT id, name, JSON_EXTRACT(delivery_rules, '$.base_price') AS base_price
FROM ten_delivery_zones
WHERE tenant_id = 1 AND id IN (1, 2, 3, 4, 5, 7)
ORDER BY id;

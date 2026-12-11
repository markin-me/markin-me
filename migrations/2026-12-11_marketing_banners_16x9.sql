-- Apply manually AFTER 2026-12-11_marketing_banners.sql.
ALTER TABLE mkt_subscription_storefront_settings
  ALTER COLUMN aspect_ratio SET DEFAULT '16:9';

START TRANSACTION;

-- Advance the revision for scopes whose saved appearance changes.
UPDATE mkt_banner_settings s
SET s.revision = s.revision + 1
WHERE EXISTS (
  SELECT 1 FROM mkt_banners b
  WHERE b.tenant_id = s.tenant_id AND b.store_id = s.store_id
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(b.content_json, '$.aspectRatio')), '') <> '16:9'
) OR EXISTS (
  SELECT 1 FROM mkt_subscription_storefront_settings sub
  WHERE sub.tenant_id = s.tenant_id AND sub.store_id = s.store_id
    AND sub.aspect_ratio <> '16:9'
);

UPDATE mkt_banners
SET content_json = JSON_SET(content_json, '$.aspectRatio', '16:9')
WHERE COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content_json, '$.aspectRatio')), '') <> '16:9';

UPDATE mkt_subscription_storefront_settings
SET aspect_ratio = '16:9'
WHERE aspect_ratio <> '16:9';

COMMIT;

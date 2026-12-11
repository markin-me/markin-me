-- Apply manually before deploying the banner API.
ALTER TABLE mkt_subscription_storefront_settings
  ADD COLUMN use_as_banner TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active;

CREATE TABLE IF NOT EXISTS mkt_banner_settings (
  tenant_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  placements_json JSON NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  legacy_imported TINYINT(1) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, store_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS mkt_banners (
  tenant_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  banner_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content_json JSON NOT NULL,
  PRIMARY KEY (tenant_id, store_id, banner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

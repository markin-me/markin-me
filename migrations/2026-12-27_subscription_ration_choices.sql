CREATE TABLE IF NOT EXISTS mkt_subscription_ration_choices (
  tenant_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  menu_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL COMMENT '0 Monday ... 6 Sunday',
  block_id BIGINT UNSIGNED NOT NULL,
  day_revision BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, store_id, customer_id, menu_id, weekday, block_id),
  KEY ration_product (tenant_id, block_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Existing choices belong to the original tariff (0). Safe to reapply.
SET @ration_upgrade = IF(EXISTS(
  SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE()
  AND table_name='mkt_subscription_ration_choices' AND column_name='tariff_id'
), 'SELECT 1', 'ALTER TABLE mkt_subscription_ration_choices
  ADD COLUMN tariff_id BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER menu_id,
  ADD COLUMN configuration_json JSON NULL AFTER product_id,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (tenant_id,store_id,customer_id,menu_id,tariff_id,weekday,block_id)');
PREPARE ration_upgrade_stmt FROM @ration_upgrade;
EXECUTE ration_upgrade_stmt;
DEALLOCATE PREPARE ration_upgrade_stmt;

-- Apply once before deploying the corresponding application code.
-- NULL preserves existing pricing and zone tiers.
ALTER TABLE ten_delivery_settings ADD COLUMN delivery_rules JSON NULL;
ALTER TABLE ten_delivery_zones ADD COLUMN delivery_rules JSON NULL;
ALTER TABLE mkt_subscription_menus ADD COLUMN delivery_rule JSON NULL;

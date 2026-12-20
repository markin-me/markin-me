ALTER TABLE mkt_bonus_order_rewards
  MODIFY COLUMN filter_id BIGINT UNSIGNED NULL,
  ADD COLUMN count_from ENUM('segment','campaign','first') NOT NULL DEFAULT 'segment',
  ADD COLUMN same_terms TINYINT NOT NULL DEFAULT 0,
  ADD COLUMN award_count INT UNSIGNED NULL,
  ADD COLUMN launched_at DATETIME NULL;

ALTER TABLE mkt_bonus_order_queue
  ADD COLUMN prior_orders INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN matched_at DATETIME NULL,
  ADD COLUMN admitted_filter_id BIGINT UNSIGNED NULL;

UPDATE mkt_bonus_order_queue q
JOIN mkt_bonus_order_rewards r ON r.tenant_id=q.tenant_id AND r.store_id=q.store_id AND r.id=q.reward_id
SET q.admitted_filter_id=r.filter_id;

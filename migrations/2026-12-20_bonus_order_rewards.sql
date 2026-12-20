ALTER TABLE mkt_bonus_program_settings ADD COLUMN reward_comparison_amount DECIMAL(12,2) NOT NULL DEFAULT 1000;

CREATE TABLE mkt_bonus_order_queue (
  tenant_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  reward_id BIGINT UNSIGNED NOT NULL,
  position_no INT UNSIGNED NOT NULL,
  PRIMARY KEY (tenant_id,store_id,customer_id,reward_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE mkt_bonus_order_rewards (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  filter_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  photo TEXT NULL,
  steps JSON NOT NULL,
  stackable TINYINT NOT NULL,
  subscriptions TINYINT NOT NULL,
  active TINYINT NOT NULL,
  archived_at DATETIME NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  KEY scope (tenant_id,store_id,archived_at,active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE mkt_bonus_order_uses (
  tenant_id BIGINT UNSIGNED NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  reward_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  step_no INT UNSIGNED NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  rule_json JSON NOT NULL,
  total DECIMAL(14,2) NOT NULL,
  earned_at DATETIME NULL,
  PRIMARY KEY (tenant_id,order_id),
  UNIQUE KEY participant (reward_id,customer_id,step_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE mkt_bonus_order_views (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT UNSIGNED NOT NULL,
  reward_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  banner_id VARCHAR(128) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY views_by_reward (reward_id),
  KEY timeline (tenant_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE mkt_bonus_order_rewards
  ADD COLUMN starts_on DATE NULL,
  ADD COLUMN ends_on DATE NULL;

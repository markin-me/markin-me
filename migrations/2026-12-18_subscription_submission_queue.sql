-- Apply manually before deploying subscription submission recovery.
-- Completed submissions use the existing unique key on order_orders.
CREATE TABLE subscription_submission_queue (
  tenant_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  submission_id CHAR(36) NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  strong_auth TINYINT(1) NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  payload JSON NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt DATETIME(6) NULL,
  failure_status SMALLINT UNSIGNED NULL,
  failure_message TEXT NULL,
  created_at DATETIME(6) NOT NULL,
  PRIMARY KEY (tenant_id,store_id,submission_id),
  KEY subscription_pending (next_attempt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

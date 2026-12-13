-- Apply manually before deploying anonymous subscription story view/click tracking.
-- Consent still requires the existing verified customer session.
ALTER TABLE mkt_subscription_info_events
  MODIFY COLUMN customer_id BIGINT UNSIGNED NULL;

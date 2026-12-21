-- Apply once after 2026-12-20_prod_upgrade.sql, before deploying the Promo update.
ALTER TABLE mkt_bonus_order_rewards
  ADD COLUMN reward_type ENUM('order','gift') NOT NULL DEFAULT 'order',
  ADD COLUMN gift_amount INT UNSIGNED NULL;

ALTER TABLE mkt_important_messages
  ADD COLUMN bonus_reward_id BIGINT UNSIGNED NULL;

-- A credit is also the durable receipt. Regular credits have NULL message IDs.
ALTER TABLE mkt_customer_bonus_transactions
  ADD COLUMN promo_message_id BIGINT UNSIGNED NULL,
  ADD COLUMN promo_reward_id BIGINT UNSIGNED NULL,
  ADD UNIQUE KEY uq_bonus_promo_message (tenant_id,store_id,customer_id,promo_message_id),
  ADD KEY ix_bonus_promo_reward (promo_reward_id,customer_id);

ALTER TABLE mkt_customer_bonus_modal_events
  ADD COLUMN gift_json JSON NULL;

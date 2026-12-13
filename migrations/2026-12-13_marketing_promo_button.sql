-- Apply manually after 2026-12-13_marketing_promo_events.sql.
ALTER TABLE mkt_important_messages ADD COLUMN button_json JSON NULL;

-- Scratch cards. Run only these two statements if button_json already exists.
ALTER TABLE mkt_important_messages ADD COLUMN scratch_enabled TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE mkt_promo_viewers ADD COLUMN scratched_at DATETIME(3) NULL;

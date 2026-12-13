-- Apply manually after 2026-12-13_marketing_promo_events.sql.
ALTER TABLE mkt_important_messages ADD COLUMN button_json JSON NULL;

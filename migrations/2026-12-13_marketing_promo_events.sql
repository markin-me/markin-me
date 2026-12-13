-- Apply manually after 2026-12-13_marketing_promo_publication.sql.
ALTER TABLE mkt_promo_events
  MODIFY COLUMN event_type ENUM('view','like','dislike','none','claim','button_click') NOT NULL,
  ADD COLUMN event_json JSON NULL,
  ADD COLUMN context_json JSON NULL,
  ADD COLUMN request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD UNIQUE KEY uq_promo_event_request (tenant_id,store_id,viewer_key,request_key),
  ADD KEY idx_promo_event_type (tenant_id,store_id,event_type,id),
  ADD KEY idx_promo_event_time (tenant_id,store_id,created_at,id);

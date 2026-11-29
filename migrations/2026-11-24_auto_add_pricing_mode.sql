-- Apply manually before deploying paid auto-add rules.
-- Existing rules remain free; order item financial snapshots use the existing items JSON.
ALTER TABLE prod_auto_add_groups
  ADD COLUMN pricing_mode ENUM('free','product') NOT NULL DEFAULT 'free';

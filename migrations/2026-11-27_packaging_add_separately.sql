-- Run manually before deploying the packaging pricing change.
-- 0 preserves the existing calculation; 1 adds the packaging sale price separately.
ALTER TABLE prod_option_groups
  ADD COLUMN packaging_add_separately TINYINT(1) NOT NULL DEFAULT 0;

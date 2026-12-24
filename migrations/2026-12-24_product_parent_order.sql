-- Apply before deploying the admin product list and sort endpoint.
-- Existing category assignments and their own sort_order stay unchanged.
ALTER TABLE prod_product_categories
  ADD COLUMN sort_parent_id BIGINT UNSIGNED NULL,
  ADD COLUMN parent_sort_order INT NULL;

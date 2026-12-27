ALTER TABLE prod_option_assignments
  ADD COLUMN manual_item_filter TINYINT(1) NOT NULL DEFAULT 0;

UPDATE prod_option_assignments a
SET a.manual_item_filter = 1
WHERE a.assign_type = 'product'
  AND EXISTS (
    SELECT 1 FROM prod_option_item_exclusions e
    WHERE e.tenant_id = a.tenant_id AND e.group_id = a.group_id
      AND e.product_id = a.assign_id
  );

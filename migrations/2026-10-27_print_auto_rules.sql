-- Apply manually after 2026-10-19_print_documents.sql and before deploying these changes.
-- Reapplicable. Existing template assignments and rule IDs are preserved.
SET @add_zone_auto = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='prod_store_print_rules' AND COLUMN_NAME='zone_auto_print')=0;
SET @s = IF(@add_zone_auto,
 'ALTER TABLE prod_store_print_rules ADD COLUMN zone_auto_print TINYINT NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
UPDATE prod_store_print_rules r
JOIN (SELECT tenant_id,store_id,production_zone_id,MAX(auto_print) AS enabled FROM prod_store_print_rules WHERE is_enabled=1 GROUP BY tenant_id,store_id,production_zone_id) previous
 ON previous.tenant_id=r.tenant_id AND previous.store_id=r.store_id AND previous.production_zone_id=r.production_zone_id
SET r.zone_auto_print=previous.enabled WHERE @add_zone_auto=1;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='prod_store_print_rules' AND COLUMN_NAME='auto_print_date_scope')=0,
 'ALTER TABLE prod_store_print_rules ADD COLUMN auto_print_date_scope VARCHAR(16) NOT NULL DEFAULT ''today''', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
-- The consolidated assembly sheet is never printed on every incoming order.
-- It can be selected for manual or scheduled printing.
UPDATE prod_store_print_rules SET auto_print=0 WHERE document_type='assembly_batch' AND auto_print<>0;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='prod_store_print_rules' AND COLUMN_NAME='scheduled_auto_print')=0,
 'ALTER TABLE prod_store_print_rules ADD COLUMN scheduled_auto_print TINYINT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='prod_store_print_rules' AND COLUMN_NAME='scheduled_auto_print_time')=0,
 'ALTER TABLE prod_store_print_rules ADD COLUMN scheduled_auto_print_time CHAR(5) NOT NULL DEFAULT ''08:00''', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CREATE TABLE IF NOT EXISTS print_auto_deferred (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
 tenant_id INT NOT NULL,
 store_id INT NOT NULL,
 order_id INT NOT NULL,
 rule_id INT NOT NULL,
 due_date DATE NOT NULL,
 state VARCHAR(16) NOT NULL DEFAULT 'pending',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 PRIMARY KEY (id),
 UNIQUE KEY uq_auto_deferred (tenant_id,store_id,order_id,rule_id),
 KEY ix_auto_deferred_due (state,due_date,rule_id),
 KEY ix_auto_deferred_rule (tenant_id,store_id,rule_id,state,id)
);
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='prod_store_print_rules' AND COLUMN_NAME='scheduled_print')=0,
 'ALTER TABLE prod_store_print_rules ADD COLUMN scheduled_print TINYINT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

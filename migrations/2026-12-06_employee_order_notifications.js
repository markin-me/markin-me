'use strict';

module.exports = async function migrateEmployeeOrderNotifications(db) {
  const [columns] = await db.query("SHOW COLUMNS FROM app_users LIKE 'order_notifications_enabled'");
  if (!columns.length) {
    await db.query('ALTER TABLE app_users ADD COLUMN order_notifications_enabled TINYINT(1) NOT NULL DEFAULT 1');
  }
};

'use strict';

module.exports = async function migrateEmployeeOrderNotifications(db) {
  for (const column of ['order_notifications_enabled', 'order_notifications_tg_enabled', 'order_notifications_max_enabled']) {
    const [columns] = await db.query('SHOW COLUMNS FROM app_users LIKE ?', [column]);
    if (!columns.length) {
      await db.query(`ALTER TABLE app_users ADD COLUMN ${column} TINYINT(1) NOT NULL DEFAULT 1`);
    }
  }
};

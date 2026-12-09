'use strict';

module.exports = async function migrateCustomerNotificationPreferences(db) {
  const [[scope]] = await db.query('SELECT DATABASE() name');
  if (scope.name !== 'a1186497_test') throw new Error('TEST_DATABASE_REQUIRED');
  const [columns] = await db.query('SHOW COLUMNS FROM cust_customers');
  if (!columns.some(column => column.Field === 'notification_preferences_json')) {
    await db.query('ALTER TABLE cust_customers ADD COLUMN notification_preferences_json JSON NULL');
  }
};

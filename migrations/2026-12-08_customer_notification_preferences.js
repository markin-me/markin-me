'use strict';

module.exports = async function migrateCustomerNotificationPreferences(db, {database = 'a1186497_test'} = {}) {
  const [[scope]] = await db.query('SELECT DATABASE() name');
  if (!['a1186497_test','a1186497_markin_me'].includes(database) || scope.name !== database) throw new Error('DATABASE_SCOPE_REFUSED');
  const [columns] = await db.query('SHOW COLUMNS FROM cust_customers');
  if (!columns.some(column => column.Field === 'notification_preferences_json')) {
    await db.query('ALTER TABLE cust_customers ADD COLUMN notification_preferences_json JSON NULL');
  }
};

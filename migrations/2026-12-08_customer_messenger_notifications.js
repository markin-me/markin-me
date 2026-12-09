'use strict';

module.exports = async function migrateCustomerMessengerNotifications(db, {database = 'a1186497_test'} = {}) {
  const [[scope]] = await db.query('SELECT DATABASE() name');
  if (!['a1186497_test','a1186497_markin_me'].includes(database) || scope.name!==database) throw new Error('CUSTOMER_MESSENGER_NOTIFICATIONS_DB_SCOPE_REFUSED');
  const [columns] = await db.query('SHOW COLUMNS FROM telegram_customer_notifications');
  if (!columns.some(column=>column.Field==='provider')) {
    await db.query("ALTER TABLE telegram_customer_notifications ADD COLUMN provider ENUM('tg','max') NOT NULL DEFAULT 'tg'");
  }
  const [indexes] = await db.query('SHOW INDEX FROM telegram_customer_notifications');
  const primary = indexes.filter(index=>index.Key_name==='PRIMARY').sort((a,b)=>a.Seq_in_index-b.Seq_in_index).map(index=>index.Column_name);
  if (!primary.includes('provider')) {
    await db.query('ALTER TABLE telegram_customer_notifications DROP PRIMARY KEY, ADD PRIMARY KEY (tenant_id,order_id,status_id,provider)');
  }
};

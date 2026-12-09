'use strict';

module.exports = async function migrateMiniAppAuth(db, {database = 'a1186497_test'} = {}) {
  const [[scope]] = await db.query('SELECT DATABASE() name');
  if (!['a1186497_test','a1186497_markin_me'].includes(database) || scope.name !== database) throw new Error('MINI_APP_AUTH_DB_SCOPE_REFUSED');
  const [columns] = await db.query('SHOW COLUMNS FROM auth_browser_requests');
  for (const [name, type] of Object.entries({mini_app_context:'JSON NULL', mini_app_launch_hash:'BINARY(32) NULL', mini_app_contact_hash:'BINARY(32) NULL'})) {
    if (!columns.some(column => column.Field === name)) await db.query(`ALTER TABLE auth_browser_requests ADD COLUMN ${name} ${type}`);
  }
  const [indexes] = await db.query('SHOW INDEX FROM auth_browser_requests');
  if (!indexes.some(index => index.Key_name === 'uq_browser_mini_launch')) {
    await db.query('ALTER TABLE auth_browser_requests ADD UNIQUE INDEX uq_browser_mini_launch (mini_app_launch_hash)');
  }
  if (!indexes.some(index => index.Key_name === 'idx_browser_result_session')) {
    await db.query('ALTER TABLE auth_browser_requests ADD INDEX idx_browser_result_session (tenant_id,result_session_id)');
  }
  if (!indexes.some(index => index.Key_name === 'uq_browser_mini_contact')) {
    await db.query('ALTER TABLE auth_browser_requests ADD UNIQUE INDEX uq_browser_mini_contact (mini_app_contact_hash)');
  }
  const [pollingColumns] = await db.query('SHOW COLUMNS FROM auth_telegram_polling');
  if (!pollingColumns.some(column => column.Field === 'ready_at')) {
    await db.query('ALTER TABLE auth_telegram_polling ADD COLUMN ready_at DATETIME(6) NULL');
  }
};

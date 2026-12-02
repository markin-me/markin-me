'use strict';

module.exports = async function migrateCustomerBrowserCompletion(db) {
  const [[scope]]=await db.query('SELECT DATABASE() name');
  if(scope.name!=='a1186497_test')throw new Error('CUSTOMER_BROWSER_COMPLETION_DB_SCOPE_REFUSED');
  const [columns]=await db.query('SHOW COLUMNS FROM auth_browser_requests');
  const additions=[];
  if(!columns.some(column=>column.Field==='completion_context'))additions.push('ADD COLUMN completion_context JSON NULL');
  if(!columns.some(column=>column.Field==='completion_retry_at'))additions.push('ADD COLUMN completion_retry_at DATETIME NULL');
  if(additions.length)await db.query(`ALTER TABLE auth_browser_requests ${additions.join(', ')}`);
};

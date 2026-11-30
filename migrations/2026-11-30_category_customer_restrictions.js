'use strict';

module.exports = async function migrateCategoryCustomerRestrictions(db) {
  const [columns] = await db.query('SHOW COLUMNS FROM prod_categories');
  const additions = ['favorites_disabled', 'standalone_purchase_disabled']
    .filter(name => !columns.some(column => column.Field === name))
    .map(name => `ADD COLUMN ${name} TINYINT(1) NOT NULL DEFAULT 0`);
  if (additions.length) await db.query(`ALTER TABLE prod_categories ${additions.join(', ')}`);
};

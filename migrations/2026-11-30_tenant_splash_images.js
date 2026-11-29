'use strict';

module.exports = async function migrateTenantSplashImages(db) {
  const [columns] = await db.query('SHOW COLUMNS FROM ten_tenants');
  const additions = ['splash_mobile_url', 'splash_desktop_url']
    .filter(name => !columns.some(column => column.Field === name))
    .map(name => `ADD COLUMN ${name} VARCHAR(512) NULL`);
  if (additions.length) await db.query(`ALTER TABLE ten_tenants ${additions.join(', ')}`);
};

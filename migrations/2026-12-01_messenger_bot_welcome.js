'use strict';

module.exports = async function migrateMessengerBotWelcome(db) {
  const [columns] = await db.query('SHOW COLUMNS FROM auth_messenger_bot_contacts');
  const additions = [];
  if (!columns.some(column => column.Field === 'welcome_status')) additions.push("ADD COLUMN welcome_status ENUM('pending','sending','sent','unknown') NOT NULL DEFAULT 'pending'");
  if (!columns.some(column => column.Field === 'welcome_message_id')) additions.push('ADD COLUMN welcome_message_id VARCHAR(191) NULL');
  if (additions.length) await db.query(`ALTER TABLE auth_messenger_bot_contacts ${additions.join(', ')}`);
};

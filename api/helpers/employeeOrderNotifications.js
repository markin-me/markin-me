'use strict';

// A recipient may have several roles. At least one must permit this particular order.
async function recipients(db, tenantId, storeId, orderId, provider) {
  const column = { tg: 'order_notifications_tg_enabled', max: 'order_notifications_max_enabled' }[provider];
  if (!column) throw new Error('INVALID_NOTIFICATION_PROVIDER');
  const [rows] = await db.query(`SELECT DISTINCT ch.provider_user_id
    FROM app_users u
    JOIN auth_account_links a ON a.tenant_id=u.tenant_id AND a.account_type='employee' AND a.account_id=u.id
    JOIN auth_account_messenger_links m ON m.account_link_id=a.id AND m.provider=?
    JOIN auth_messenger_channels ch ON ch.id=m.channel_id AND ch.person_id=a.person_id AND ch.provider=m.provider AND ch.revoked_at IS NULL
    JOIN order_orders o ON o.tenant_id=u.tenant_id AND o.store_id=? AND o.id=?
    WHERE u.tenant_id=? AND u.is_active=1 AND u.employee_status='active' AND u.order_notifications_enabled=1
      AND u.${column}=1
      AND EXISTS (
        SELECT 1 FROM user_roles ur
        JOIN role_permissions rp ON rp.tenant_id=ur.tenant_id AND rp.role_id=ur.role_id
        JOIN system_permissions p ON p.id=rp.permission_id AND p.permission_key='orders.view'
        WHERE ur.tenant_id=u.tenant_id AND ur.user_id=u.id AND (
          rp.access_rule='all'
          OR (rp.access_rule='stores' AND EXISTS (SELECT 1 FROM user_stores us WHERE us.tenant_id=u.tenant_id AND us.user_id=u.id AND us.store_id=o.store_id))
          OR (rp.access_rule='own' AND o.created_by_user_id=u.id)
          OR (rp.access_rule='assigned' AND o.assigned_user_id=u.id)
        )
      )`, [provider, storeId, orderId, tenantId]);
  return rows.map(row => String(row.provider_user_id));
}

async function available(db, tenantId, userId) {
  const [[row]] = await db.query(`SELECT u.order_notifications_enabled,u.order_notifications_tg_enabled,u.order_notifications_max_enabled,
    EXISTS (SELECT 1 FROM user_roles ur
      JOIN role_permissions rp ON rp.tenant_id=ur.tenant_id AND rp.role_id=ur.role_id
      JOIN system_permissions p ON p.id=rp.permission_id AND p.permission_key='orders.view'
      WHERE ur.tenant_id=u.tenant_id AND ur.user_id=u.id) AS available
    FROM app_users u WHERE u.tenant_id=? AND u.id=? AND u.is_active=1 AND u.employee_status='active'`, [tenantId, userId]);
  return row ? { available: Boolean(Number(row.available)), enabled: Number(row.order_notifications_enabled) === 1,
    providers: { tg: Number(row.order_notifications_tg_enabled) === 1, max: Number(row.order_notifications_max_enabled) === 1 } } : null;
}

module.exports = { recipients, available };

-- Apply manually together with the customer-card permission code.
INSERT INTO system_permissions
  (permission_key, group_key, label, description, allowed_access_rules, sort_order)
VALUES
  ('marketing.clients.card.read', 'marketing', 'Просмотр карточки клиента', 'Из списка клиентов', 'all,stores,own,assigned', 1200),
  ('orders.list.card.read', 'orders', 'Просмотр карточки клиента', 'Из заказов', 'all,stores,own,assigned', 1201),
  ('courier.orders.card.read', 'courier', 'Просмотр карточки клиента', 'Из заказов курьера', 'all,stores,own,assigned', 1202),
  ('cash.journal.card.read', 'cash', 'Просмотр карточки клиента', 'Из журнала заказов', 'all,stores,own,assigned', 1203),
  ('cash.money.card.read', 'cash', 'Просмотр карточки клиента', 'Из движения денег', 'all,stores,own,assigned', 1204),
  ('chat.threads.card.read', 'chat', 'Просмотр карточки клиента', 'Из чата', 'all,stores,own,assigned', 1205),
  ('marketing.discounts.card.read', 'marketing', 'Просмотр карточки клиента', 'Из скидок', 'all,stores,own,assigned', 1206),
  ('marketing.bonus_base.card.read', 'marketing', 'Просмотр карточки клиента', 'Из базового тарифа', 'all,stores,own,assigned', 1207),
  ('marketing.referrals.card.read', 'marketing', 'Просмотр карточки клиента', 'Из рефералов', 'all,stores,own,assigned', 1208),
  ('marketing.subscription_history.card.read', 'marketing', 'Просмотр карточки клиента', 'Из истории подписок', 'all,stores,own,assigned', 1209)
ON DUPLICATE KEY UPDATE label=VALUES(label), description=VALUES(description),
  allowed_access_rules=VALUES(allowed_access_rules), sort_order=VALUES(sort_order);

-- Preserve existing customer readers' scope. Chat access alone does not grant the full card.
INSERT IGNORE INTO role_permissions (tenant_id, role_id, permission_id, access_rule)
SELECT grant_row.tenant_id, grant_row.role_id, target.id, grant_row.access_rule
FROM role_permissions grant_row
JOIN system_permissions source ON source.id=grant_row.permission_id
  AND source.permission_key='marketing.clients.read'
JOIN system_permissions target ON target.permission_key IN (
  'marketing.clients.card.read', 'orders.list.card.read', 'courier.orders.card.read',
  'cash.journal.card.read', 'cash.money.card.read', 'chat.threads.card.read',
  'marketing.discounts.card.read', 'marketing.bonus_base.card.read',
  'marketing.referrals.card.read', 'marketing.subscription_history.card.read'
);

INSERT INTO role_permissions (tenant_id, role_id, permission_id, access_rule)
SELECT role_row.tenant_id, role_row.id, permission_row.id, 'all'
FROM tenant_roles role_row
JOIN system_permissions permission_row ON permission_row.permission_key IN (
  'marketing.clients.card.read', 'orders.list.card.read', 'courier.orders.card.read',
  'cash.journal.card.read', 'cash.money.card.read', 'chat.threads.card.read',
  'marketing.discounts.card.read', 'marketing.bonus_base.card.read',
  'marketing.referrals.card.read', 'marketing.subscription_history.card.read'
)
WHERE role_row.is_owner=1
ON DUPLICATE KEY UPDATE access_rule='all';

'use strict';

const {getTenantBotConfig,assertTenantTelegramContact,sendTelegramText,telegramBotKey} = require('../messengerDelivery');

async function sendCustomerOrderStatus(tenantId,storeId,order,{db,provider}) {
  if (!['tg','max'].includes(provider)) throw new Error('BAD_PROVIDER');
  const [rows] = await db.query(`SELECT DISTINCT ch.provider_user_id,s.customer_progress_title,s.title,
      JSON_EXTRACT(c.notification_preferences_json, ?) preferences
    FROM order_orders o JOIN cust_customers c ON c.tenant_id=o.tenant_id AND c.id=o.customer_id AND c.is_active=1
    JOIN auth_account_links a ON a.tenant_id=c.tenant_id AND a.account_type='customer' AND a.account_id=c.id
    JOIN auth_account_messenger_links m ON m.account_link_id=a.id AND m.provider=? AND m.verified_at IS NOT NULL
    JOIN auth_messenger_channels ch ON ch.id=m.channel_id AND ch.person_id=a.person_id AND ch.revoked_at IS NULL
    JOIN order_statuses s ON s.tenant_id=o.tenant_id AND s.store_id=o.store_id AND s.id=o.status_id
    WHERE o.tenant_id=? AND o.store_id=? AND o.id=? AND o.status_id=? AND o.customer_id=? LIMIT 2`,
  [`$."${Number(storeId)}"`,provider,tenantId,storeId,Number(order.id),Number(order.status_id),Number(order.customer_id)]);
  if (rows.length!==1) return;
  let preferences = rows[0].preferences;
  if (typeof preferences === 'string') preferences = JSON.parse(preferences);
  if (preferences && (preferences.orders === false || Array.isArray(preferences.orderStatusIds) && !preferences.orderStatusIds.includes(Number(order.status_id)))) return;
  const config = await getTenantBotConfig(db,tenantId,provider,{allowDisabled:true});
  const uid = String(rows[0].provider_user_id);
  if (provider==='tg') await assertTenantTelegramContact(db,config,uid);
  const ids = [tenantId,Number(order.id),Number(order.status_id),provider];
  const [insert] = await db.query('INSERT IGNORE INTO telegram_customer_notifications (tenant_id,order_id,status_id,provider) VALUES (?,?,?,?)',ids);
  if (!insert.affectedRows) {
    const [claim] = await db.query(`UPDATE telegram_customer_notifications SET state='sending',updated_at=NOW()
      WHERE tenant_id=? AND order_id=? AND status_id=? AND provider=?
        AND (state='failed' OR (state='sending' AND updated_at<DATE_SUB(NOW(),INTERVAL 2 MINUTE))) AND attempts<3`,ids);
    if (!claim.affectedRows) return;
  }
  const text = order.subscriptionConfirmation ? 'Подписка оформлена\n'+order.subscriptionConfirmation
    : `Ваш заказ №${Number(order.id)}: ${String(rows[0].customer_progress_title||rows[0].title||'статус обновлён')}.`;
  let lastError;
  for (let attempt=0;attempt<3;attempt++) {
    const [claim] = await db.query(`UPDATE telegram_customer_notifications SET attempts=attempts+1,updated_at=NOW()
      WHERE tenant_id=? AND order_id=? AND status_id=? AND provider=? AND attempts<3`,ids);
    if (!claim.affectedRows) break;
    try {
      if (provider==='tg') await sendTelegramText(config.token,uid,text,AbortSignal.timeout(10000));
      else {
        const result = await require('../maxIntegration').sendMaxMessage({botToken:config.token,maxUserId:uid,text,
          signal:AbortSignal.timeout(10000),requireMessageConfirmation:true});
        if (!result.ok) throw Object.assign(new Error('MAX_DELIVERY_FAILED'),{code:'MAX_DELIVERY_FAILED'});
      }
      await db.query("UPDATE telegram_customer_notifications SET state='sent',updated_at=NOW() WHERE tenant_id=? AND order_id=? AND status_id=? AND provider=?",ids);
      return;
    } catch (error) {
      lastError = error;
      if (['TELEGRAM_BOT_BLOCKED','TELEGRAM_CHAT_UNAVAILABLE','MAX_BOT_BLOCKED'].includes(error.code)) {
        if (provider==='tg') await db.query('UPDATE auth_telegram_bot_contacts SET reachable=0,updated_at=NOW() WHERE tenant_id=? AND bot_key=? AND provider_user_id=?',[tenantId,telegramBotKey(config.token),uid]);
        else {
          const identity = await require('../messengerBotContacts').fetchBotIdentity(config);
          await db.query("UPDATE auth_messenger_bot_contacts SET reachable=0,unavailable_reason='blocked',updated_at=NOW() WHERE tenant_id=? AND provider='max' AND bot_id=? AND provider_user_id=?",[tenantId,identity.id,uid]);
        }
        await db.query("UPDATE telegram_customer_notifications SET state='blocked',updated_at=NOW() WHERE tenant_id=? AND order_id=? AND status_id=? AND provider=?",ids);
        throw error;
      }
      const delay = ['TELEGRAM_RATE_LIMITED','MAX_RATE_LIMITED'].includes(error.code)
        ? Math.max(1000,Number(error.retryAfter||2)*1000) : 1000*(attempt+1);
      if (delay>60000) break;
      if (attempt<2) await new Promise(resolve=>setTimeout(resolve,delay));
    }
  }
  await db.query("UPDATE telegram_customer_notifications SET state='failed',updated_at=NOW() WHERE tenant_id=? AND order_id=? AND status_id=? AND provider=?",ids);
  throw Object.assign(new Error('CUSTOMER_MESSENGER_DELIVERY_FAILED'),{code:lastError?.code||'CUSTOMER_MESSENGER_DELIVERY_FAILED'});
}

module.exports = {sendCustomerOrderStatus};

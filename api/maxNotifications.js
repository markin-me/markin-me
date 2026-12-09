const { getTenantBotConfig } = require('./messengerDelivery');
const { sendMaxMessage } = require('./maxIntegration');
const { formatOrderMessage } = require('./telegramNotifications');

async function sendNewOrderMaxNotification(tenantId, storeId, orderPayload, { db, strictErrors=false } = {}) {
  const userIds = await require('./helpers/employeeOrderNotifications').recipients(db, tenantId, storeId, orderPayload.id, 'max');
  if (!userIds.length) return;
  const { token: resolvedToken } = await getTenantBotConfig(db, tenantId, 'max', { allowDisabled: true });

  const opts = {};
  const adminBase = (process.env.ADMIN_BASE_URL || process.env.ORDER_LINK_BASE || '').trim();
  if (adminBase && orderPayload.id) {
    const path = adminBase.includes('/dashboard') ? '' : '/dashboard/orders';
    opts.orderUrl = `Открыть заказы: ${adminBase.replace(/\/$/, '')}${path}`;
  }
  const text = formatOrderMessage(orderPayload, opts);

  for (const maxUserId of userIds) {
    try {
      const result=await sendMaxMessage({
        botToken: resolvedToken,
        maxUserId,
        text,
        ...(strictErrors?{signal:AbortSignal.timeout(10000)}:{}),
      });
      if(strictErrors && !result.ok)throw Object.assign(new Error(),{code:'ORDER_PAYMENT_MAX_NOT_CONFIGURED'});
    } catch (err) {
      if(strictErrors)throw Object.assign(new Error(),{code:'ORDER_PAYMENT_MAX_UNCERTAIN'});
      console.error('MAX sendNewOrderNotification:', err.message || err);
    }
  }
}

async function sendCustomerOrderStatus(tenantId,storeId,order,{db}) {
  return require('./helpers/customerOrderNotifications').sendCustomerOrderStatus(tenantId,storeId,order,{db,provider:'max'});
}

module.exports = { sendNewOrderMaxNotification, sendCustomerOrderStatus };

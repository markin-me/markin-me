"use strict";

const {getOrderPaymentSummary}=require('./orderPaymentSummary');
function isOrderEligibleForFulfillment(order) {
  if(order.paymentSummary)return order.paymentSummary.fulfillmentEligible===true;
  if(Number(order.online_payment_required) && order.total_price==null && !order.payment_projection)
    return !['canceled','cancelled'].includes(order.status_code || order.statusCode);
  return getOrderPaymentSummary(order).fulfillmentEligible;
}
function storeDay(timezone,helpers) {
  return String(timezone).includes('/') ? new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()) : helpers.utcToStoreDateTime(new Date(),timezone).slice(0,10);
}
async function initialStages(db,tenantId,storeId,timezone,helpers){
  const [rows]=await db.query("SELECT id,code FROM order_statuses WHERE tenant_id=? AND store_id=? AND is_active=1 AND is_final=0 ORDER BY sort,id",[tenantId,storeId]);
  const normal=rows.find(r=>r.code==='new') || rows.find(r=>r.code!=='preorder');
  if(!normal)throw new Error('NO_STATUSES');
  const future=rows.find(r=>r.code==='preorder');
  const today=storeDay(timezone,helpers);
  return date=>String(date||'').slice(0,10)>today && future ? future.id : normal.id;
}
function workTime(scheduled,timezone,lead,helpers) {
  if (!scheduled) return null;
  const local=Date.parse(String(scheduled).replace(' ','T').replace(/Z$/,'')+'Z');
  if (!Number.isFinite(local)) throw new Error('INVALID_SCHEDULE');
  let utc=local-helpers.parseTimezoneOffsetToMinutes(timezone)*60000;
  if (timezone?.includes('/')) {
    const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    for (let i=0;i<2;i++) {
      const parts=Object.fromEntries(formatter.formatToParts(utc).map(p=>[p.type,p.value]));
      utc+=local-Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute,parts.second);
    }
  }
  return helpers.formatUtcDateTime(utc-Number(lead)*60000);
}

async function subscriptionEvent(conn,sub,type,details={},employee=null,delivery=null) {
  await conn.query('INSERT INTO mkt_subscription_events SET ?', [{
    tenant_id:sub.tenant_id,store_id:sub.store_id,subscription_id:sub.id,customer_id:sub.customer_id,
    plan_id:sub.plan_id,plan_title:sub.plan_title_snapshot,employee_id:employee,delivery_id:delivery,
    source:employee?'admin':type==='subscription_created'?'storefront':'system',
    event_type:type,details_json:JSON.stringify(details)
  }]);
}

async function paySubscription(conn,order,settle,employee=null) {
  if (!order.subscription_id) return;
  const scope=[order.tenant_id,order.subscription_id];
  const [[sub]]=await conn.query('SELECT * FROM mkt_customer_subscriptions WHERE tenant_id=? AND id=? FOR UPDATE',scope);
  if (!sub || Number(sub.payment_order_id)!==Number(order.id) || sub.status==='canceled') throw new Error('SUBSCRIPTION_PAYMENT_ORDER');
  if (sub.payment_status==='paid') return;
  await conn.query("UPDATE mkt_customer_subscriptions SET payment_status='paid',paid_amount=price_total,status=IF(status='draft','active',status) WHERE tenant_id=? AND id=?",scope);
  await conn.query('UPDATE order_orders SET is_paid=1 WHERE tenant_id=? AND subscription_id=? AND is_active=1',scope);
  await settle(conn,{tenantId:order.tenant_id,orderId:order.id,customerId:sub.customer_id,
    discountsJson:order.discounts_json,benefitsMetaRaw:order.benefits_meta_json});
  await subscriptionEvent(conn,sub,'subscription_paid',{amount:sub.price_total},employee);
}
module.exports={initialStages,storeDay,isOrderEligibleForFulfillment,workTime,paySubscription,subscriptionEvent};

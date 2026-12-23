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

// Use cumulative shares in the store's monetary unit. The payment remains on payment_order_id.
function subscriptionDayAmounts(days,quote,settings) {
  const whole=['nearest','up','down'].includes(settings.price_rounding_mode) && Number(settings.price_rounding_precision)===0;
  const unit=whole ? 1 : 100;
  const cents=value=>Math.round(Number(value)*100);
  const units=value=>BigInt(Math.round(Number(value)*unit));
  const base=units(quote.subtotal), bonus=units(quote.redeem);
  const bias=settings.price_rounding_mode==='up'?base-1n:settings.price_rounding_mode==='down'?0n:base/2n;
  let cumulative=0n,allocated=0n,paid=0,gross=0,shipping=0;
  const result=days.map(day=>{
    cumulative+=units(day.subtotal);
    const numerator=cumulative*bonus;
    const target=base ? (numerator+bias)/base : 0n;
    const redeem=Number(target-allocated)/unit;
    allocated=target;
    const net=cents(day.subtotal)-cents(redeem);
    if(net<0 || redeem<0) throw new Error('INVALID_SUBSCRIPTION_SHARE');
    const amount=net+cents(day.cost);
    paid+=amount;
    gross+=cents(day.gross);
    shipping+=cents(day.cost);
    return {gross:cents(day.gross)/100,subtotal:day.subtotal,shipping:day.cost,redeem,total:amount/100};
  });
  if(cumulative!==base || allocated!==bonus || gross!==cents(quote.gross) || !Number.isSafeInteger(paid) ||
    shipping!==cents(quote.shipping) || paid!==cents(quote.total)) throw new Error('SUBSCRIPTION_TOTAL_MISMATCH');
  return result;
}

// Older purchases have per-day subtotals but no saved bonus shares. Use their frozen
// quote and delivery sequence, never today's prices or rounding settings.
function subscriptionDaySql(amountOnly=false) {
  const saved="JSON_EXTRACT(sp.purchase_json,CONCAT('$.quote.days[',sd.sequence_no-1,']'))";
  const before=`(SELECT COALESCE(SUM(prev.subtotal),0) FROM mkt_subscription_deliveries prev
    WHERE prev.tenant_id=sd.tenant_id AND prev.store_id=sd.store_id AND prev.subscription_id=sd.subscription_id AND prev.sequence_no<sd.sequence_no)`;
  const value=key=>`CAST(JSON_UNQUOTE(JSON_EXTRACT(sp.purchase_json,'$.quote.${key}')) AS DECIMAL(14,2))`;
  const share=x=>`ROUND((${x})*${value('redeem')}/NULLIF(${value('subtotal')},0),2)`;
  const redeem=`IF(${value('redeem')}>0,${share(before+'+sd.subtotal')}-${share(before)},0)`;
  const legacy=amountOnly ? `sd.subtotal+sd.delivery_cost-(${redeem})` :
    `JSON_OBJECT('subtotal',sd.subtotal,'shipping',sd.delivery_cost,'redeem',${redeem},'lines',sd.items_json)`;
  const current=amountOnly ? `CAST(JSON_UNQUOTE(JSON_EXTRACT(${saved},'$.total')) AS DECIMAL(14,2))` : saved;
  return `CASE WHEN o.subscription_id IS NOT NULL THEN (SELECT IF(${saved} IS NULL,${legacy},${current})
    FROM mkt_customer_subscriptions sp JOIN mkt_subscription_deliveries sd
      ON sd.tenant_id=sp.tenant_id AND sd.store_id=sp.store_id AND sd.subscription_id=sp.id
    WHERE sp.tenant_id=o.tenant_id AND sp.store_id=o.store_id AND sp.id=o.subscription_id AND sd.order_id=o.id)
    ELSE ${amountOnly?'o.total_price':'NULL'} END`;
}

function subscriptionDayPricing(row) {
  const raw=row.subscription_day_pricing;
  if(!raw)return null;
  const day=typeof raw==='string'?JSON.parse(raw):raw;
  if(day.lines!=null){
    const lines=typeof day.lines==='string'?JSON.parse(day.lines):day.lines;
    day.gross=Math.round(lines.reduce((sum,line)=>sum+Number(line.line_total ?? line.price*line.qty),0)*100)/100;
    day.total=Math.round((Number(day.subtotal)+Number(day.shipping)-Number(day.redeem))*100)/100;
    delete day.lines;
  }
  day.paid_amount=Number(row.is_paid)===1?day.total:0;
  return day;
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
module.exports={subscriptionDayAmounts,subscriptionDaySql,subscriptionDayPricing,initialStages,storeDay,isOrderEligibleForFulfillment,workTime,paySubscription,subscriptionEvent};

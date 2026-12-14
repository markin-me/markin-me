'use strict';
const {calculate}=require('../../static/js/shared-bonus-accrual');
const {MessengerAuthError}=require('../messengerAuth');

async function defaultLevel(db,tenantId){
  const [[level]]=await db.query(`SELECT id FROM mkt_bonus_levels WHERE tenant_id=? AND is_active=1 AND access_type<>'paid'
    ORDER BY CASE access_type WHEN 'join' THEN 0 ELSE 1 END,sort_order,id LIMIT 1`,[tenantId]);
  return Number(level?.id)||null;
}
async function phoneContext(db,tenantId,phone){
  const [rows]=await db.query(`SELECT c.id customer_id,c.is_active,a.id account_id,a.level_id,a.balance,a.status,a.joined_at
    FROM cust_customers c LEFT JOIN mkt_customer_bonus_accounts a ON a.tenant_id=c.tenant_id AND a.customer_id=c.id
    WHERE c.tenant_id=? AND c.phone=? LIMIT 2`,[tenantId,phone]);
  if(rows.length>1)throw new MessengerAuthError('CUSTOMER_PHONE_CONFLICT',409);
  const row=rows[0];
  if(row&&Number(row.is_active)!==1)throw new MessengerAuthError('ACCOUNT_NOT_AVAILABLE',403);
  return {customerId:Number(row?.customer_id)||null,accountId:Number(row?.account_id)||null,
    levelId:Number(row?.level_id)||await defaultLevel(db,tenantId),balance:Number(row?.balance)||0,status:row?.status||'active',
    joined:Boolean(row?.account_id && row?.joined_at)};
}
// Called only in the transaction creating an order. This does not grant order ownership.
async function ensureRecipient(conn,tenantId,storeId,phone){
  const [[settings]]=await conn.query('SELECT bonus_program_enabled FROM mkt_bonus_program_settings WHERE tenant_id=?',[tenantId]);
  if(Number(settings?.bonus_program_enabled)!==1)return null;
  if(!/^[0-9]{10,15}$/.test(phone||''))throw new MessengerAuthError('PHONE_REQUIRED');
  const context=await phoneContext(conn,tenantId,phone);
  if(context.accountId)return context;
  const levelId=context.levelId;
  if(!levelId)return null;
  await conn.query(`INSERT INTO cust_customers (tenant_id,store_id,phone,guest_bonus_only,is_active)
    VALUES (?,?,?,1,1) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)`,[tenantId,storeId,phone]);
  const [[customer]]=await conn.query('SELECT id,is_active FROM cust_customers WHERE tenant_id=? AND phone=? FOR UPDATE',[tenantId,phone]);
  if(!customer||Number(customer.is_active)!==1)throw new MessengerAuthError('ACCOUNT_NOT_AVAILABLE',403);
  await conn.query(`INSERT INTO mkt_customer_bonus_accounts (tenant_id,customer_id,level_id,status)
    VALUES (?,?,?,'active') ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)`,[tenantId,customer.id,levelId]);
  return phoneContext(conn,tenantId,phone);
}
function categories(item,comboCategories){
  const result=new Set([item.category_id,item._category_id,item.combo_category_id,item.product?.category_id,item.product_category_id,
    ...(Array.isArray(item.category_ids)?item.category_ids:[])].map(Number).filter(id=>id>0));
  const comboId=Number(item.combo_id||item.combo?.id||0);
  if(comboCategories.has(comboId))result.add(comboCategories.get(comboId));
  return result;
}
// A slot survives month boundaries. Only an active category can be grandfathered.
async function favoriteSlots(db,tenantId,customerId,limit) {
  if(!customerId || !limit)return [];
  const [rows]=await db.query(`SELECT f.id,f.slot_no,f.category_id,c.title,c.icon,
      UNIX_TIMESTAMP(f.change_at)*1000 change_at, f.change_at<=NOW() can_change
    FROM mkt_customer_bonus_favorite_categories f
    JOIN prod_categories c ON c.tenant_id=f.tenant_id AND c.id=f.category_id AND c.is_active=1
    WHERE f.tenant_id=? AND f.customer_id=? AND f.slot_no BETWEEN 1 AND ?
    ORDER BY f.slot_no`,[tenantId,customerId,limit]);
  return rows;
}

async function favoritePolicy(db,tenantId){
  const [[policy]]=await db.query(`SELECT favorite_change_unit unit,favorite_change_value AS duration,
    UNIX_TIMESTAMP(NOW())*1000 server_now,UNIX_TIMESTAMP(DATE_ADD(LAST_DAY(CURDATE()),INTERVAL 1 DAY))*1000 month_end
    FROM mkt_bonus_program_settings WHERE tenant_id=?`,[tenantId]);
  return policy;
}

async function chooseFavorite(conn,tenantId,customerId,levelId,slot,categoryId,previousId){
  const [[account]]=await conn.query(`SELECT a.level_id,l.favorite_categories_limit AS capacity
    FROM mkt_customer_bonus_accounts a JOIN mkt_bonus_levels l ON l.tenant_id=a.tenant_id AND l.id=a.level_id
    JOIN mkt_bonus_program_settings s ON s.tenant_id=a.tenant_id
    WHERE a.tenant_id=? AND a.customer_id=? AND a.joined_at IS NOT NULL AND a.status='active'
      AND l.is_active=1 AND s.bonus_program_enabled=1 AND l.favorite_categories_bonus_percent>0 FOR UPDATE`,[tenantId,customerId]);
  if(!account || Number(account.level_id)!==levelId || !Number.isInteger(slot) || slot<1 || slot>account.capacity)return 'INVALID_LEVEL';
  const [[allowed]]=await conn.query(`SELECT i.category_id FROM mkt_bonus_category_groups g
    JOIN mkt_bonus_category_group_items i ON i.tenant_id=g.tenant_id AND i.group_id=g.id
    JOIN prod_categories c ON c.tenant_id=i.tenant_id AND c.id=i.category_id AND c.is_active=1
    WHERE g.tenant_id=? AND g.month_number=MONTH(CURDATE()) AND i.category_id=? FOR UPDATE`,[tenantId,categoryId]);
  if(!allowed)return 'INVALID_CATEGORIES';
  const slots=await favoriteSlots(conn,tenantId,customerId,account.capacity);
  const old=slots.find(row=>Number(row.slot_no)===slot);
  if(Number(old?.category_id)===categoryId)return null;
  if(Number(old?.id||0)!==previousId || (old && !Number(old.can_change)))return 'CATEGORY_LOCKED';
  if(slots.some(row=>Number(row.category_id)===categoryId))return 'CATEGORY_SELECTED';
  const policy=await favoritePolicy(conn,tenantId);
  // A suspended selection of the same category must not duplicate the active one.
  await conn.query(`DELETE FROM mkt_customer_bonus_favorite_categories WHERE tenant_id=? AND customer_id=?
    AND slot_no IS NOT NULL AND (slot_no=? OR category_id=?)`,[tenantId,customerId,slot,categoryId]);
  await conn.query(`INSERT INTO mkt_customer_bonus_favorite_categories
    (tenant_id,customer_id,level_id,period_key,category_id,slot_no,change_at)
    VALUES (?,?,?,'active',?,?,CASE ? WHEN 'free' THEN NOW() WHEN 'month' THEN DATE_ADD(LAST_DAY(CURDATE()),INTERVAL 1 DAY)
    WHEN 'hours' THEN DATE_ADD(NOW(),INTERVAL ? HOUR) ELSE DATE_ADD(NOW(),INTERVAL ? DAY) END)`,
    [tenantId,customerId,levelId,categoryId,slot,policy.unit,policy.duration,policy.duration]);
  return null;
}

async function calculateAccrual(db,{tenantId,items=[],customerId=null,levelId}={}){
  const [[level]]=await db.query('SELECT id,cashback_percent,favorite_categories_limit,favorite_categories_bonus_percent FROM mkt_bonus_levels WHERE tenant_id=? AND id=? AND is_active=1',[tenantId,levelId]);
  if(!level)return 0;
  const [ranges]=await db.query('SELECT amount,percent FROM mkt_bonus_level_order_ranges WHERE tenant_id=? AND level_id=?',[tenantId,levelId]);
  const favorites=await favoriteSlots(db,tenantId,customerId,level.favorite_categories_limit);
  const favoriteMap=new Map(favorites.map(row=>[Number(row.category_id),Math.max(0,Number(level.favorite_categories_bonus_percent)||0)]));
  const comboIds=[...new Set(items.map(item=>Number(item.combo_id||item.combo?.id||0)).filter(id=>id>0))];
  const [combos]=comboIds.length&&favoriteMap.size?await db.query(`SELECT combo.id,category.id category_id FROM prod_combos combo
    JOIN prod_categories category ON category.tenant_id=combo.tenant_id AND LOWER(TRIM(category.code))=LOWER(TRIM(combo.category_code))
    WHERE combo.tenant_id=? AND combo.id IN (?)`,[tenantId,comboIds]):[[]];
  const comboCategories=new Map(combos.map(row=>[Number(row.id),Number(row.category_id)]));
  const productIds=[...new Set(items.map(item=>Number(item.product_id||item.product?.id||0)).filter(id=>id>0))];
  const [productCategories]=productIds.length&&favoriteMap.size?await db.query(`SELECT product_id,category_id
    FROM prod_product_categories WHERE tenant_id=? AND product_id IN (?)`,[tenantId,productIds]):[[]];
  const productMap=new Map();
  for(const row of productCategories){const id=Number(row.product_id);if(!productMap.has(id))productMap.set(id,[]);productMap.get(id).push(Number(row.category_id));}
  return calculate({cashbackPercent:level.cashback_percent,ranges,lines:items.map(item=>({...item,
    line_total:Math.round(Math.max(0,Number(item.line_total)||0)*100)/100,
    favorite_percent:Math.max(0,...[...categories(item,comboCategories),...(productMap.get(Number(item.product_id||item.product?.id))||[])].map(id=>favoriteMap.get(id)||0))}))});
}
async function transaction(pool,work){
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    const result=await work(conn);
    await conn.commit();
    return result;
  }catch(error){await conn.rollback();throw error;}
  finally{conn.release();}
}

// Called in the same transaction as the account mutation, with the account locked.
async function record(conn,sql,params){
  const result=await conn.query(sql,params);
  const id=result[0].insertId;
  const [[tx]]=await conn.query('SELECT * FROM mkt_customer_bonus_transactions WHERE id=?',[id]);
  const {tenant_id:tenant,account_id:account,order_id:order,type}=tx;
  const key=[tenant,account];
  let cents=Math.round(Number(tx.amount)*100);
  if(cents<=0)return result;
  if(type==='adjustment'){
    const [lots]=await conn.query(`SELECT id,remaining FROM mkt_customer_bonus_lots WHERE tenant_id=? AND account_id=?
      AND activated=1 AND remaining>0 AND (expires_at IS NULL OR expires_at>NOW())
      ORDER BY expires_at IS NULL,expires_at,id FOR UPDATE`,key);
    for(const lot of lots){
      const take=Math.min(cents,Math.round(Number(lot.remaining)*100));
      await conn.query('UPDATE mkt_customer_bonus_lots SET remaining=remaining-? WHERE id=?',[take/100,lot.id]);
      await conn.query(`INSERT INTO mkt_customer_bonus_allocations(lot_id,order_id,amount) VALUES(?,?,?)
        ON DUPLICATE KEY UPDATE amount=amount+?`,[lot.id,order,take/100,take/100]);
      cents-=take;
      if(!cents)break;
    }
    if(cents)throw Object.assign(new Error('BONUS_BALANCE_NOT_ENOUGH'),{code:'BONUS_BALANCE_NOT_ENOUGH'});
  }else if(type==='refund'||type==='redeem'){
    const [parts]=await conn.query(`SELECT a.* FROM mkt_customer_bonus_allocations a
      JOIN mkt_customer_bonus_lots l ON l.id=a.lot_id WHERE l.tenant_id=? AND l.account_id=? AND a.order_id=? AND a.amount>0
      ORDER BY l.expires_at IS NULL DESC,l.expires_at DESC,l.id DESC FOR UPDATE`,[...key,order]);
    for(const part of parts){
      const take=Math.min(cents,Math.round(Number(part.amount)*100));
      if(type==='refund')await conn.query('UPDATE mkt_customer_bonus_lots SET remaining=remaining+? WHERE id=?',[take/100,part.lot_id]);
      await conn.query('UPDATE mkt_customer_bonus_allocations SET amount=amount-? WHERE lot_id=? AND order_id=?',[take/100,part.lot_id,order]);
      cents-=take;
      if(!cents)break;
    }
    if(cents)throw new Error('BONUS_RESERVE_MISMATCH');
    if(type==='refund')await processLots(conn,tenant,account);
  }else{
    await conn.query(`UPDATE mkt_customer_bonus_transactions t LEFT JOIN mkt_bonus_levels l ON l.tenant_id=t.tenant_id AND l.id=t.level_id
      SET t.available_at=CASE l.activation_delay_unit WHEN 'hours' THEN DATE_ADD(t.created_at,INTERVAL l.activation_delay_value HOUR)
      WHEN 'days' THEN DATE_ADD(t.created_at,INTERVAL l.activation_delay_value DAY) ELSE t.created_at END WHERE t.id=?`,[id]);
    await conn.query(`UPDATE mkt_customer_bonus_transactions t LEFT JOIN mkt_bonus_levels l ON l.tenant_id=t.tenant_id AND l.id=t.level_id
      SET t.expires_at=CASE l.lifetime_unit WHEN 'hours' THEN DATE_ADD(t.available_at,INTERVAL l.lifetime_value HOUR)
      WHEN 'days' THEN DATE_ADD(t.available_at,INTERVAL l.lifetime_value DAY)
      WHEN 'months' THEN DATE_ADD(t.available_at,INTERVAL l.lifetime_value MONTH) ELSE NULL END WHERE t.id=?`,[id]);
    await conn.query(`INSERT INTO mkt_customer_bonus_lots(tenant_id,account_id,transaction_id,level_id,remaining,available_at,expires_at,activated)
      SELECT tenant_id,account_id,id,level_id,amount,available_at,expires_at,available_at<=NOW() FROM mkt_customer_bonus_transactions WHERE id=?`,[id]);
    await conn.query(`UPDATE mkt_customer_bonus_accounts a JOIN mkt_customer_bonus_lots l ON l.account_id=a.id AND l.tenant_id=a.tenant_id
      SET a.balance=a.balance-l.remaining WHERE l.transaction_id=? AND l.activated=0`,[id]);
    await conn.query(`UPDATE mkt_customer_bonus_transactions t JOIN mkt_customer_bonus_accounts a ON a.id=t.account_id
      SET t.balance_after=a.balance WHERE t.id=?`,[id]);
  }
  return result;
}

async function processLots(conn,tenant,account){
  const [lots]=await conn.query(`SELECT *,expires_at<=NOW() AS expired FROM mkt_customer_bonus_lots
    WHERE tenant_id=? AND account_id=? AND remaining>0 AND ((activated=0 AND available_at<=NOW()) OR expires_at<=NOW()) FOR UPDATE`,[tenant,account]);
  for(const lot of lots){
    if(lot.expired){
      await conn.query('UPDATE mkt_customer_bonus_accounts SET balance=balance-?,total_expired=total_expired+? WHERE id=?',
        [lot.activated?lot.remaining:0,lot.remaining,account]);
      await conn.query(`INSERT INTO mkt_customer_bonus_transactions(tenant_id,account_id,customer_id,level_id,type,amount,balance_after,reason,created_at)
        SELECT tenant_id,id,customer_id,?,'expire',?,balance,?,NOW() FROM mkt_customer_bonus_accounts WHERE id=?`,
        [lot.level_id,lot.remaining,'lot:'+lot.id+':expire',account]);
      await conn.query('UPDATE mkt_customer_bonus_lots SET remaining=0,activated=1 WHERE id=?',[lot.id]);
    }else{
      await conn.query('UPDATE mkt_customer_bonus_accounts SET balance=balance+? WHERE id=?',[lot.remaining,account]);
      await conn.query('UPDATE mkt_customer_bonus_lots SET activated=1 WHERE id=?',[lot.id]);
    }
  }
  return lots.length;
}

async function retentionProgress(conn,tenant,a,level){
  if(!a.retention_until||!level.retention_period_days||level.access_type!=='conditions')return null;
  const prefix=level.retention_strategy==='custom'?'retention_':'requirement_';
  const keys=['amount','orders','referrals','bonus_accrued','bonus_redeemed'].filter(k=>Number(level[prefix+k])>0);
  if(!keys.length)return null;
  const params=[tenant,a.customer_id,a.retention_started_at,a.retention_until];
  const [[orders]]=await conn.query(`SELECT COUNT(*) AS orders_count,COALESCE(SUM(o.total_price),0) AS amount
    FROM order_orders o JOIN order_statuses s ON s.id=o.status_id AND s.store_id=o.store_id AND s.tenant_id=o.tenant_id
    WHERE o.tenant_id=? AND o.customer_id=? AND o.bonus_completed_at>=? AND o.bonus_completed_at<?
    AND o.is_active=1 AND s.is_final=1 AND s.code NOT IN ('canceled','cancelled')`,params);
  const [[refs]]=await conn.query(`SELECT COUNT(*) AS referrals FROM mkt_customer_referrals WHERE tenant_id=? AND inviter_customer_id=?
    AND registered_at>=? AND registered_at<? AND status IN ('registered','first_purchase_paid')`,params);
  const [[points]]=await conn.query(`SELECT SUM(IF(type IN ('join','level_up','accrual','referral_accrual'),amount,0)) AS bonus_accrued,
    SUM(IF(type='redeem',amount,0)) AS bonus_redeemed FROM mkt_customer_bonus_transactions
    WHERE tenant_id=? AND customer_id=? AND created_at>=? AND created_at<?`,params);
  const values={amount:orders.amount,orders:orders.orders_count,...refs,...points};
  const progress={scope:'retention',until:a.retention_until,since_at:a.retention_started_at,
    period_days:level.retention_period_days,match_count:Math.min(keys.length,Number(level[prefix+'match_count'])||1)};
  let matched=0;
  for(const key of keys){
    progress[key+'_target']=Number(level[prefix+key]);
    progress[key+'_current']=Number(values[key]||0);
    if(progress[key+'_current']>=progress[key+'_target'])matched++;
  }
  progress.complete=matched>=progress.match_count;
  return progress;
}

async function maintainAccount(conn,tenant,id){
  const [[a]]=await conn.query(`SELECT *,retention_until<=NOW() AS due FROM mkt_customer_bonus_accounts
    WHERE tenant_id=? AND id=? FOR UPDATE`,[tenant,id]);
  if(!a)return;
  const changed=await processLots(conn,tenant,id);
  const [[level]]=await conn.query(`SELECT l.* FROM mkt_bonus_levels l JOIN mkt_bonus_program_settings s ON s.tenant_id=l.tenant_id
    WHERE l.tenant_id=? AND l.id=? AND l.is_active=1 AND s.bonus_program_enabled=1 AND l.access_type='conditions'`,[tenant,a.level_id]);
  if(!a.joined_at||a.status!=='active'||!level?.retention_period_days||(!a.due&&a.retention_until))return changed?a.customer_id:null;
  if(a.due){
    const progress=await retentionProgress(conn,tenant,a,level);
    if(progress&&!progress.complete){
      const [[previous]]=await conn.query(`SELECT id FROM mkt_bonus_levels WHERE tenant_id=? AND is_active=1 AND access_type!='paid'
        AND (sort_order,id)<(?,?) ORDER BY sort_order DESC,id DESC LIMIT 1`,[tenant,level.sort_order,level.id]);
      if(previous){
        await conn.query(`UPDATE mkt_customer_bonus_accounts SET level_id=?,level_assigned_at=NOW(),last_downgrade_at=NOW(),
          retention_started_at=NULL,retention_until=NULL WHERE id=?`,[previous.id,id]);
        await conn.query(`INSERT INTO mkt_customer_bonus_modal_events(tenant_id,customer_id,event_type,from_level_id,to_level_id,created_at)
          VALUES (?,?,'level_down',?,?,NOW())`,[tenant,a.customer_id,level.id,previous.id]);
        return a.customer_id;
      }
    }
  }
  await conn.query(`UPDATE mkt_customer_bonus_accounts SET retention_started_at=COALESCE(retention_until,NOW()),
    retention_until=DATE_ADD(COALESCE(retention_until,NOW()),INTERVAL ? DAY) WHERE id=?`,[level.retention_period_days,id]);
  return a.customer_id;
}

function startMaintenance(db,events){
  async function run(){
    let delay=30000;
    try{
      const [rows]=await db.query(`SELECT tenant_id,account_id FROM mkt_customer_bonus_lots WHERE remaining>0 AND expires_at<=NOW()
        UNION SELECT tenant_id,account_id FROM mkt_customer_bonus_lots WHERE activated=0 AND available_at<=NOW()
        UNION SELECT a.tenant_id,a.id FROM mkt_customer_bonus_accounts a
        JOIN mkt_bonus_levels l ON l.tenant_id=a.tenant_id AND l.id=a.level_id
        JOIN mkt_bonus_program_settings s ON s.tenant_id=a.tenant_id
        WHERE l.is_active=1 AND l.access_type='conditions' AND l.retention_period_days>0 AND s.bonus_program_enabled=1
        AND a.status='active' AND a.joined_at IS NOT NULL AND (a.retention_until IS NULL OR a.retention_until<=NOW()) LIMIT 100`);
      for(const row of rows){
        try{
          const customer=await transaction(db,c=>maintainAccount(c,row.tenant_id,row.account_id));
          if(customer)events.publish(row.tenant_id,0,'reference.changed',{names:['client-benefits'],customer_id:customer});
        }catch(error){console.error('bonus account maintenance',row.account_id,error);}
      }
      if(rows.length===100)delay=2000;
    }catch(error){console.error('bonus maintenance',error);}
    setTimeout(run,delay).unref();
  }
  run();
}

module.exports={startMaintenance,transaction,record,retentionProgress,favoriteSlots,favoritePolicy,chooseFavorite,defaultLevel,phoneContext,ensureRecipient,calculateAccrual};

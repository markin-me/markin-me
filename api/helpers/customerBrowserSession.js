'use strict';
const crypto=require('crypto');
const helpers=require('../helpers');
const customerAuth=require('./customerAuth');
const {MessengerAuthError,getAccountChannels}=require('../messengerAuth');
const str=value=>String(value || '').trim();
const customerScope=(tenantId,accountId)=>({tenantId,accountType:'customer',accountId});

function browserCompletionContext(req) {
  return {
    storeId:helpers.getStoreId(req),
    guestToken:str(req.headers['x-customer-token']).startsWith('g_')?str(req.headers['x-customer-token']):'',
    visitorToken:str(req.headers['x-chat-client']==='native'?req.headers['x-chat-visitor']:req.cookies?.chat_visitor),
    userAgent:String(req.headers['user-agent'] || '').slice(0,500),
    ipAddress:String(req.ip || '').slice(0,64),
  };
}

function requestFromCompletionContext(context) {
  if(!context || !Number.isFinite(Number(context.storeId)) || Number(context.storeId)<=0)
    throw new MessengerAuthError('REQUEST_INVALID',403);
  return {
    headers:{'x-store-id':context.storeId,'x-customer-token':context.guestToken || '',
      'user-agent':context.userAgent || ''},
    cookies:{chat_visitor:context.visitorToken || ''},ip:context.ipAddress || '',
  };
}

  async function customerBrowserSession(conn,r,req,afterCommit){
    const tenantId=Number(r.tenant_id);
    let token=crypto.randomUUID?crypto.randomUUID().replaceAll('-',''):crypto.randomBytes(16).toString('hex');
    if(r.mini_app_context)token='ma_'+token;
    if(r.result_session_id){
      const [[session]]=await conn.query("SELECT token FROM cust_customer_sessions WHERE tenant_id=? AND customer_id=? AND id=? AND store_id=? AND auth_strength='strong' AND is_active=1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>UTC_TIMESTAMP()) FOR UPDATE",[tenantId,r.account_id,r.result_session_id,helpers.getStoreId(req)]);
      if(!session)throw new MessengerAuthError('REQUEST_EXPIRED',409);
      token=session.token;
    }else{
      await dualWriteSession(conn,{tenantId,storeId:helpers.getStoreId(req),customerId:r.account_id,token,expiresAt:null,isActive:1,authStrength:'strong',userAgent:String(req.headers['user-agent']||'').slice(0,500),ipAddress:String(req.ip||'').slice(0,64)});
      if(r.mini_app_context){
        await conn.query(`UPDATE auth_browser_requests r JOIN cust_customer_sessions s
          ON s.tenant_id=r.tenant_id AND s.token=? SET r.result_session_id=s.id,r.account_id=?
          WHERE r.public_id=? AND r.tenant_id=?`,[token,r.account_id,r.public_id,tenantId]);
      }
      if(r.guest_session_hash){
        await require('../chatTemp').bindGuestChatForAuthorization(conn,tenantId,r.guest_session_hash,req);
        await customerAuth.promoteGuest(conn,tenantId,str(req.headers['x-customer-token']),r,helpers.getStoreId(req));
        await syncCustomerOrderMetrics(conn,tenantId,r.account_id);
      }
      else if(str(req.headers['x-customer-token']).startsWith('g_'))throw new MessengerAuthError('GUEST_SESSION_MISMATCH',403);
    }
    await require('../chatTemp').claimVisitorAfterAuthorization(conn,tenantId,r.account_id,token,r.guest_session_hash,req,{afterCommit});
    const [[customer]]=await conn.query("SELECT id,name,phone,DATE_FORMAT(birthday,'%Y-%m-%d') birthday,photo FROM cust_customers WHERE tenant_id=? AND id=?",[tenantId,r.account_id]);
    return {ok:true,token,customer};
  }
  async function syncCustomerOrderMetrics(queryable, tenantId, customerIds) {
    const ids = [...new Set((Array.isArray(customerIds) ? customerIds : [customerIds])
      .map((value) => Number(value || 0))
      .filter((value) => Number.isFinite(value) && value > 0))];
    if (!ids.length) return;

    const placeholders = ids.map(() => '?').join(',');
    await queryable.query(
      `UPDATE cust_customers c
       LEFT JOIN (
         SELECT
           tenant_id,
           customer_id,
           COUNT(*) AS total_orders,
           COALESCE(SUM(COALESCE(total_price, 0)), 0) AS total_spent,
           MAX(created_at) AS last_order_date
         FROM order_orders
         WHERE tenant_id=? AND is_active=1 AND customer_id IN (${placeholders})
         GROUP BY tenant_id, customer_id
       ) order_metrics
         ON order_metrics.tenant_id = c.tenant_id
        AND order_metrics.customer_id = c.id
       SET
         c.total_orders = COALESCE(order_metrics.total_orders, 0),
         c.total_spent = COALESCE(order_metrics.total_spent, 0),
         c.last_order_date = order_metrics.last_order_date
       WHERE c.tenant_id=? AND c.id IN (${placeholders})`,
      [tenantId, ...ids, tenantId, ...ids]
    );
  }

  async function dualWriteSession(connOrDb, payload) {
    try {
      if(payload.authStrength==='strong'){
        const channels=await getAccountChannels(connOrDb,customerScope(Number(payload.tenantId),Number(payload.customerId)));
        if(!channels.length)throw new MessengerAuthError('CUSTOMER_MESSENGER_REQUIRED',403);
        payload={...payload,expiresAt:null};
      }
      await connOrDb.query(
        `INSERT INTO cust_customer_sessions
         (tenant_id, store_id, customer_id, token, expires_at, is_active, user_agent, ip_address, auth_strength)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           expires_at=VALUES(expires_at),
           is_active=VALUES(is_active),
           user_agent=COALESCE(VALUES(user_agent), user_agent),
           ip_address=COALESCE(VALUES(ip_address), ip_address)`,
        [
          Number(payload.tenantId),
          Number(payload.storeId || 1),
          Number(payload.customerId),
          String(payload.token),
          payload.expiresAt || null,
          Number(payload.isActive == null ? 1 : payload.isActive),
          payload.userAgent || null,
          payload.ipAddress || null,
          payload.authStrength === 'strong' ? 'strong' : 'weak',
        ]
      );
    } catch (err) {
      console.error('AUTH_DUAL_WRITE_SESSION_FAILED:', err.code || err.name);
      throw err;
    }
  }

module.exports={browserCompletionContext,requestFromCompletionContext,customerBrowserSession,syncCustomerOrderMetrics,dualWriteSession};

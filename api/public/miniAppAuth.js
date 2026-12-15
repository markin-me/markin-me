'use strict';

const express = require('express');
const { setTimeout: delay } = require('timers/promises');
const { MessengerAuthError, browserBinding, createBrowserRequest, browserBotAction,
  consumeBrowserRequest } = require('../messengerAuth');
const { getTenantBotConfig } = require('../messengerDelivery');
const { pollingOwnsToken } = require('../telegramPolling');
const { browserCompletionContext, customerBrowserSession } = require('../helpers/customerBrowserSession');
const customerAuth = require('../helpers/customerAuth');
const mini = require('../helpers/miniAppAuth');
const { syncCustomerMessengerPhoto } = require('../helpers/customerMessengerPhoto');

module.exports = function miniAppAuthRouter({db, helpers, tenantFromRequest, sendError, telegramPollingReady, bindCustomerReferral}) {
  const router = express.Router();
  async function authorizeCustomer(conn, request, req, afterCommit) {
    const value = await customerBrowserSession(conn,request,req,afterCommit);
    const {tenantId,storeId,startParam} = req.miniApp;
    if (startParam?.startsWith('ref_') && value.customer?.id) {
      await bindCustomerReferral(conn,{
        tenantId, storeId, customerId:value.customer.id, referralCode:startParam.slice(4), afterCommit,
      });
    }
    return value;
  }

  async function importLaunchPhoto(req, value, queryable = db) {
    if (!value?.customer || value.customer.photo) return value;
    const m = req.miniApp;
    await syncCustomerMessengerPhoto(queryable, {
      config: m.config, providerUserId: m.uid, photoUrl: m.photoUrl, chatId: m.chatId,
    });
    const [[customer]] = await queryable.query('SELECT photo FROM cust_customers WHERE tenant_id=? AND id=?',
      [m.tenantId, value.customer.id]);
    if (customer) value.customer.photo = customer.photo || null;
    return value;
  }
  router.use(async (req,res,next) => {
    res.set('Cache-Control','no-store');
    try {
      if (process.env.NODE_ENV === 'production' && !req.secure) throw new MessengerAuthError('HTTPS_REQUIRED',426);
      const tenantId = tenantFromRequest(req), provider = req.body.provider;
      const config = await getTenantBotConfig(db,tenantId,provider,{customer:true});
      if (provider === 'max' && !config.miniAppEnabled) throw new MessengerAuthError('MINI_APP_DISABLED',403);
      const identity = mini.verifyInitData(req.body.init_data,config.token);
      const storeId = helpers.getStoreId(req);
      await customerAuth.guestStoreOffset(db,tenantId,storeId);
      req.miniApp = {tenantId,provider,config,storeId,...identity};
      req.miniApp.launchHash = mini.hash(`${identity.launchHash.toString('hex')}:${tenantId}:${storeId}`);
      next();
    } catch (error) { sendError(res,error); }
  });

  async function loadLaunch(queryable,req,binding,lock=false) {
    const m = req.miniApp;
    const [[row]] = await queryable.query(`SELECT * FROM auth_browser_requests
      WHERE mini_app_launch_hash=? AND tenant_id=? AND account_type='customer'${lock?' FOR UPDATE':''}`,
    [m.launchHash,m.tenantId]);
    if (row && (!row.browser_hash.equals(mini.hash(binding || ''))
        || mini.context(row)?.storeId !== m.storeId)) throw new MessengerAuthError('MINI_APP_REPLAY',403);
    return row;
  }

  router.post('/bootstrap', async (req,res) => {
    const conn = await db.getConnection(), afterCommit = [];
    try {
      const m = req.miniApp, binding = browserBinding(req,res,'customer',{miniApp:true});
      await require('../chatTemp').prepareVisitorThreadClaim();
      await conn.beginTransaction();
      await conn.query('SELECT id FROM ten_tenants WHERE id=? FOR UPDATE',[m.tenantId]);
      let r = await loadLaunch(conn,req,binding,true);
      const owner = await mini.linkedCustomer(conn,m.tenantId,m.provider,m.uid);
      if (!r) {
        const publicId = require('crypto').randomBytes(32).toString('base64url');
        const context = {storeId:m.storeId,uid:m.uid,provider:m.provider,botHash:mini.hash(m.config.token).toString('hex')};
        await conn.query(`INSERT INTO auth_browser_requests
          (public_id,token_hash,browser_hash,ip_hash,tenant_id,account_type,provider,purpose,state,provider_user_id,
            expires_at,mini_app_launch_hash,mini_app_context,login_notified_at)
          VALUES (?,?,?,?,?,'customer',?,'login','cancelled',?,DATE_ADD(NOW(),INTERVAL 1 HOUR),?,?,NOW())`,
        [publicId,m.launchHash,mini.hash(binding),mini.hash(req.ip || ''),m.tenantId,m.provider,m.uid,m.launchHash,JSON.stringify(context)]);
        r = await loadLaunch(conn,req,binding,true);
      }
      let value = {ok:true,state:'guest'};
      if (owner) {
        if (r.account_id && Number(r.account_id) !== Number(owner.id)) throw new MessengerAuthError('ACCOUNT_PERSON_CONFLICT',409);
        r.account_id = owner.id;
        // Only the current, proved guest token may be promoted.
        const guestToken = String(req.headers['x-customer-token'] || '');
        const guest = !r.result_session_id && guestToken.startsWith('g_')
          ? await customerAuth.getGuest(conn,m.tenantId,guestToken,true,m.storeId) : null;
        r.guest_session_hash = guest?.token_hash || null;
        r.contact_phone = owner.phone;
        r.contact_verified_at = true;
        r.state = 'confirmed';
        value = await authorizeCustomer(conn,r,req,afterCommit);
        const [[session]] = await conn.query('SELECT id FROM cust_customer_sessions WHERE tenant_id=? AND token=?',[m.tenantId,value.token]);
        await conn.query("UPDATE auth_browser_requests SET account_id=?,state='consumed',result_session_id=? WHERE public_id=?",[owner.id,session.id,r.public_id]);
      } else if (r.result_session_id) throw new MessengerAuthError('MESSENGER_NOT_LINKED',403);
      await conn.commit();
      for (const publish of afterCommit) publish();
      res.json(await importLaunchPhoto(req, value, conn));
    } catch (error) { await conn.rollback(); sendError(res,error); }
    finally { conn.release(); }
  });

  router.post('/contact/start', async (req,res) => {
    let request;
    let transactionOpen = false, released = false;
    const conn = await db.getConnection();
    try {
      const m = req.miniApp, binding = req.cookies?.messenger_mini_app;
      if (!['profile','checkout'].includes(req.body.action)) throw new MessengerAuthError('INVALID_AUTH_PURPOSE');
      if (m.provider === 'tg' && (!pollingOwnsToken(m.config.token) || !telegramPollingReady))
        throw new MessengerAuthError('TELEGRAM_POLLING_REQUIRED',503);
      await conn.beginTransaction();
      transactionOpen = true;
      await conn.query('SELECT id FROM ten_tenants WHERE id=? FOR UPDATE',[m.tenantId]);
      const launch = await loadLaunch(conn,req,binding,true);
      if (!launch) throw new MessengerAuthError('MINI_APP_CONTEXT_REQUIRED',403);
      // A closed/reloaded Mini App may not deliver its cancellation request.
      // This explicit action supersedes only this browser's unverified contact attempt.
      await conn.query(`UPDATE auth_browser_requests SET state='cancelled',completion_context=NULL
        WHERE tenant_id=? AND provider=? AND provider_user_id=? AND account_type='customer'
          AND browser_hash=? AND mini_app_context IS NOT NULL
          AND JSON_EXTRACT(mini_app_context,'$.storeId')=?
          AND state IN ('pending','started') AND code_challenge_id IS NULL AND contact_verified_at IS NULL`,
      [m.tenantId,m.provider,m.uid,launch.browser_hash,m.storeId]);
      const [[pending]] = await conn.query(`SELECT public_id FROM auth_browser_requests WHERE tenant_id=?
        AND provider=? AND provider_user_id=? AND account_type='customer' AND state IN ('pending','started','confirmed')
        AND expires_at>NOW() AND code_challenge_id IS NULL LIMIT 1 FOR UPDATE`,[m.tenantId,m.provider,m.uid]);
      if (pending) throw new MessengerAuthError('CONTACT_REQUEST_IN_PROGRESS',409);
      const guestToken = String(req.headers['x-customer-token'] || '');
      const guest = guestToken.startsWith('g_') ? await customerAuth.getGuest(conn,m.tenantId,guestToken,true,m.storeId) : null;
      if (guestToken.startsWith('g_') && !guest) throw new MessengerAuthError('GUEST_SESSION_EXPIRED',403);
      request = await createBrowserRequest(conn,{tenantId:m.tenantId,accountType:'customer',provider:m.provider,
        binding,ipAddress:req.ip,guestSessionHash:guest?.token_hash || null,completionContext:browserCompletionContext(req),
        miniAppContext:{...mini.context(launch),launchId:launch.public_id,action:req.body.action}});
      await conn.query(`UPDATE auth_browser_requests SET state='started',customer_contact_prompt_at=NOW(),
        login_notified_at=NOW() WHERE public_id=?`,[request.requestId]);
      await conn.commit();
      transactionOpen = false;
      conn.release();
      released = true;
      if (m.provider === 'tg') {
        const deadline = Date.now()+50000;
        while (!await telegramPollingReady(m.config.token) && Date.now()<deadline) await delay(200);
        if (!await telegramPollingReady(m.config.token)) throw new MessengerAuthError('TELEGRAM_POLLING_NOT_READY',503);
      }
      res.json({ok:true,request_id:request.requestId});
    } catch (error) {
      if (transactionOpen) await conn.rollback();
      if (request) await db.query("UPDATE auth_browser_requests SET state='cancelled' WHERE public_id=? AND state='started'",[request.requestId]);
      sendError(res,error);
    } finally { if (!released) conn.release(); }
  });

  router.post('/contact/status', async (req,res) => {
    try {
      const m = req.miniApp, binding = req.cookies?.messenger_mini_app;
      const launch = await loadLaunch(db,req,binding);
      const [[r]] = await db.query(`SELECT *,UNIX_TIMESTAMP(created_at) created_epoch,expires_at>NOW() valid FROM auth_browser_requests
        WHERE public_id=? AND tenant_id=? AND account_type='customer'`,[req.body.request_id,m.tenantId]);
      if (!launch || !r) throw new MessengerAuthError('MINI_APP_OPERATION_NOT_FOUND',403);
      if (mini.context(r)?.launchId !== launch.public_id || mini.context(r)?.storeId !== m.storeId
          || r.provider !== m.provider || r.provider_user_id !== m.uid || !r.browser_hash.equals(mini.hash(binding || '')))
        throw new MessengerAuthError('MINI_APP_CONTEXT_MISMATCH',403);
      if (req.body.contact && req.body.cancel !== true) {
        if (m.provider !== 'max') throw new MessengerAuthError('BAD_PROVIDER');
        if (!Number(r.valid)) throw new MessengerAuthError('REQUEST_EXPIRED',409);
        if (r.state !== 'started') throw new MessengerAuthError('MINI_APP_OPERATION_NOT_STARTED',409);
        const phone = mini.verifyMaxContact(req.body.contact,m.uid,m.config.token,r.created_epoch);
        const proofHash = mini.hash(`${mini.hash(m.config.token).toString('hex')}:${m.uid}:${req.body.contact.hash.toLowerCase()}`);
        try {
          const [claimed] = await db.query(`UPDATE auth_browser_requests SET mini_app_contact_hash=?
            WHERE public_id=? AND tenant_id=? AND state='started' AND mini_app_contact_hash IS NULL`,[proofHash,r.public_id,m.tenantId]);
          if (!claimed.affectedRows) throw new MessengerAuthError('MINI_APP_CONTACT_REPLAY',403);
        } catch (error) {
          if (error.code==='ER_DUP_ENTRY') throw new MessengerAuthError('MINI_APP_CONTACT_REPLAY',403);
          throw error;
        }
        const result = await browserBotAction(db,{tenantId:m.tenantId,provider:'max',providerUserId:m.uid,
          contact:{phone},contactTarget:r.public_id});
        if (!result.ok) throw new MessengerAuthError(result.error,409);
      }
      await require('../chatTemp').prepareVisitorThreadClaim();
      const afterCommit = [];
      const value = await consumeBrowserRequest(db,{tenantId:m.tenantId,accountType:'customer',requestId:r.public_id,binding,
        miniAppContext:{launchId:launch.public_id,uid:m.uid,provider:m.provider},
        guestToken:String(req.headers['x-customer-token'] || ''),storeId:m.storeId,cancel:req.body.cancel===true,
        onVerified:async(conn,current) => {
          const owner = await mini.linkedCustomer(conn,m.tenantId,m.provider,m.uid);
          if (!owner || Number(owner.id)!==Number(current.account_id)) throw new MessengerAuthError('MESSENGER_NOT_LINKED',403);
          return authorizeCustomer(conn,current,req,afterCommit);
        }});
      for (const publish of afterCommit) publish();
      res.json(await importLaunchPhoto(req, value));
    } catch (error) { sendError(res,error); }
  });
  return router;
};

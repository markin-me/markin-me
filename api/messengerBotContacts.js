'use strict';

const crypto = require('crypto');

const IDENTITY_CACHE_TTL_MS = 5 * 60 * 1000;
const identityCache = new Map();

function telegramLegacyBotKey(botId) {
  return crypto.createHash('sha256').update(`telegram:${String(botId)}`).digest();
}

async function fetchBotIdentity(config) {
  const provider = String(config?.provider || '');
  const token = String(config?.token || '').trim();
  if (!['tg', 'max'].includes(provider) || !token) throw new Error('BOT_IDENTITY_CONFIG_INVALID');
  const cacheKey = `${provider}:${crypto.createHash('sha256').update(token).digest('hex')}`;
  const cached = identityCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const response = provider === 'tg'
    ? await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(10000) })
    : await require('./maxIntegration').fetchMaxApi(`${String(process.env.MAX_API_BASE_URL || 'https://platform-api2.max.ru').replace(/\/+$/, '')}/me`, {
      headers: { Authorization: token },
      signal: AbortSignal.timeout(10000),
    });
  const payload = await response.json().catch(() => null);
  const source = provider === 'tg' ? payload?.result : payload;
  const id = String(provider === 'tg' ? source?.id : source?.user_id || '').trim();
  if (!response.ok || (provider === 'tg' && payload?.ok !== true) || source?.is_bot !== true || !/^\d+$/.test(id)) {
    const error = new Error('BOT_IDENTITY_UNAVAILABLE');
    error.code = 'BOT_IDENTITY_UNAVAILABLE';
    throw error;
  }
  const value = { provider, id, username: String(source?.username || '').replace(/^@/, '') };
  identityCache.set(cacheKey, { value, expiresAt: Date.now() + IDENTITY_CACHE_TTL_MS });
  return value;
}

function extractContactEvent(provider, update) {
  if (provider === 'tg') {
    const message = update?.message;
    const membership = update?.my_chat_member;
    const chat = message?.chat || membership?.chat;
    const userId = String(message?.from?.id || membership?.chat?.id || '').trim();
    if (chat?.type !== 'private' || !userId || String(chat.id) !== userId || message?.from?.is_bot) return null;
    const status = String(membership?.new_chat_member?.status || 'member');
    return { userId, reachable: !['kicked', 'left'].includes(status), reason: ['kicked', 'left'].includes(status) ? 'blocked' : null };
  }
  const updateType = String(update?.update_type || '').trim();
  const userId = String(
    update?.user?.user_id
    || update?.message?.sender?.user_id
    || update?.callback?.user?.user_id
    || update?.callback?.user_id
    || ''
  ).trim();
  if (!userId || !/^\d+$/.test(userId)) return null;
  const stopped = updateType === 'bot_stopped';
  return { userId, reachable: !stopped, reason: stopped ? 'blocked' : null };
}

async function recordMessengerBotContact(db, config, update) {
  const event = extractContactEvent(config?.provider, update);
  if (!event) return false;
  let identity;
  try {
    identity = config.provider === 'tg'
      ? {id:String(config.token || '').match(/^([1-9][0-9]*):/)?.[1]}
      : await fetchBotIdentity(config);
    if (!identity.id) throw Object.assign(new Error('BOT_IDENTITY_UNAVAILABLE'),{code:'BOT_IDENTITY_UNAVAILABLE'});
  } catch (error) {
    console.warn('MESSENGER_BOT_IDENTITY_NOT_RECORDED', {
      tenantId: Number(config?.tenantId || 0),
      provider: String(config?.provider || ''),
      reason: String(error?.code || error?.cause?.code || error?.name || 'UNKNOWN'),
    });
    return false;
  }
  await db.query(
    `INSERT INTO auth_messenger_bot_contacts
       (tenant_id,provider,bot_id,provider_user_id,reachable,unavailable_reason,confirmed_at,updated_at)
     VALUES (?,?,?,?,?,?,NOW(),NOW())
     ON DUPLICATE KEY UPDATE
       welcome_status=IF(VALUES(reachable)=0,'pending',welcome_status),
       welcome_message_id=IF(VALUES(reachable)=0,NULL,welcome_message_id),
       reachable=VALUES(reachable),
       unavailable_reason=VALUES(unavailable_reason),
       confirmed_at=IF(VALUES(reachable)=1,NOW(),confirmed_at),
       updated_at=NOW()`,
    [Number(config.tenantId), config.provider, identity.id, event.userId, event.reachable ? 1 : 0, event.reason]
  );
  return true;
}

async function sendPersistentBotWelcome(db, config, userId) {
  if (!/^[1-9][0-9]{0,19}$/.test(String(userId || ''))) return false;
  let identity;
  const tenantId = Number(config.tenantId), provider = config.provider;
  try {
    identity = provider === 'tg'
      ? { id: String(config.token).match(/^([1-9][0-9]*):/)?.[1] }
      : await fetchBotIdentity(config);
    if (!identity.id) throw new Error('BOT_IDENTITY_UNAVAILABLE');
    const { TEMPLATE_DEFINITIONS, renderTemplate } = require('./botContentTemplates');
    const [[tenant]] = await db.query(`SELECT t.site_name,t.name,s.name store_name FROM ten_tenants t
      LEFT JOIN ten_stores s ON s.tenant_id=t.id AND s.id=? WHERE t.id=? AND t.is_active=1 LIMIT 1`,
    [Number(config.storeId || 1), tenantId]);
    if (!tenant) throw new Error('TENANT_NOT_FOUND');
    const text = renderTemplate(TEMPLATE_DEFINITIONS.find(item => item.key === 'welcome').defaultText,
      { store_name: tenant.store_name || tenant.site_name || tenant.name || '' });
    const scope = [tenantId, provider, identity.id, String(userId)];
    await db.query(`INSERT IGNORE INTO auth_messenger_bot_contacts
      (tenant_id,provider,bot_id,provider_user_id,reachable,confirmed_at,updated_at)
      VALUES (?,?,?,?,1,NOW(),NOW())`, scope);
    const [[previous]] = await db.query(`SELECT welcome_status,welcome_message_id FROM auth_messenger_bot_contacts
      WHERE tenant_id=? AND provider=? AND bot_id=? AND provider_user_id=?`, scope);
    if (previous?.welcome_status === 'sent' && previous.welcome_message_id) {
      let missing = false;
      if (provider === 'tg') {
        try {
          await require('./telegramApi').requestTelegramApi(`https://api.telegram.org/bot${config.token}`, 'editMessageReplyMarkup', {
            chat_id:String(userId),message_id:Number(previous.welcome_message_id),
            reply_markup:{inline_keyboard:[]},
          });
        } catch (error) {
          if (error.telegramMessageState === 'missing') missing = true;
          else if (error.telegramMessageState !== 'exists') throw error;
        }
      } else {
        const {fetchMaxApi} = require('./maxIntegration');
        const base = String(process.env.MAX_API_BASE_URL || 'https://platform-api2.max.ru').replace(/\/+$/, '');
        const response = await fetchMaxApi(`${base}/messages?message_ids=${encodeURIComponent(previous.welcome_message_id)}`, {
          headers:{Authorization:config.token},signal:AbortSignal.timeout(10000),
        });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.messages)) throw new Error('WELCOME_LOOKUP_FAILED');
        missing = !data.messages.some(message => String(message.body?.mid) === previous.welcome_message_id);
      }
      if (!missing) return false;
      await db.query(`UPDATE auth_messenger_bot_contacts SET welcome_status='pending',welcome_message_id=NULL
        WHERE tenant_id=? AND provider=? AND bot_id=? AND provider_user_id=? AND welcome_status='sent' AND welcome_message_id=?`,
      [...scope, previous.welcome_message_id]);
    }
    const [claim] = await db.query(`UPDATE auth_messenger_bot_contacts SET welcome_status='sending'
      WHERE tenant_id=? AND provider=? AND bot_id=? AND provider_user_id=? AND welcome_status='pending'`, scope);
    if (!claim.affectedRows) return false;
    let messageId;
    try {
      // Permanent greeting deliberately bypasses service-message tracking.
      if (provider === 'tg') {
        const result = await require('./telegramApi').requestTelegramApi(`https://api.telegram.org/bot${config.token}`, 'sendMessage', {
          chat_id: String(userId), text,
        });
        messageId = result.result?.message_id;
      } else {
        const result = await require('./maxIntegration').sendMaxMessage({db,tenantId,botToken:config.token,maxUserId:String(userId),text,
          requireMessageConfirmation:true,signal:AbortSignal.timeout(10000)});
        if (result?.ok !== true) throw new Error('MAX_DELIVERY_FAILED');
        messageId = result.data?.message?.body?.mid;
      }
      if (!messageId) throw new Error('WELCOME_DELIVERY_UNKNOWN');
      await db.query(`UPDATE auth_messenger_bot_contacts SET welcome_status='sent',welcome_message_id=?
        WHERE tenant_id=? AND provider=? AND bot_id=? AND provider_user_id=?`, [String(messageId), ...scope]);
      return true;
    } catch (error) {
      const status = ['not_sent','rejected'].includes(error.deliveryOutcome) ? 'pending' : 'unknown';
      await db.query(`UPDATE auth_messenger_bot_contacts SET welcome_status=?
        WHERE tenant_id=? AND provider=? AND bot_id=? AND provider_user_id=? AND welcome_status='sending'`, [status,...scope]);
      throw error;
    }
  } catch (error) {
    console.warn('MESSENGER_WELCOME_FAILED', { tenantId, provider,
      reason: error.code || (/^[A-Z_]+$/.test(error.message || '') ? error.message : error.name) });
    return false;
  }
}

module.exports = { fetchBotIdentity, recordMessengerBotContact, telegramLegacyBotKey, sendPersistentBotWelcome };

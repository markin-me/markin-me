'use strict';

const crypto = require('crypto');
const { MessengerAuthError } = require('../messengerAuth');
const hash = value => crypto.createHash('sha256').update(String(value)).digest();
const reject = code => { throw new MessengerAuthError(code, 403); };
const context = row => typeof row?.mini_app_context === 'string'
  ? JSON.parse(row.mini_app_context) : row?.mini_app_context;

function verifyInitData(raw, token) {
  if (typeof raw !== 'string' || !raw || raw.length > 16384) reject('MINI_APP_DATA_INVALID');
  const params = new URLSearchParams(raw);
  for (const key of params.keys()) if (params.getAll(key).length !== 1) reject('MINI_APP_DATA_INVALID');
  const signature = params.get('hash');
  if (!/^[a-f0-9]{64}$/i.test(signature || '')) reject('MINI_APP_DATA_INVALID');
  params.delete('hash');
  params.sort();
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update([...params].map(([k,v]) => `${k}=${v}`).join('\n')).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) reject('MINI_APP_SIGNATURE_INVALID');
  const date = Number(params.get('auth_date'));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(date) || date > now + 30 || now - date > 3600) reject('MINI_APP_DATA_EXPIRED');
  let user;
  try { user = JSON.parse(params.get('user')); } catch { reject('MINI_APP_USER_INVALID'); }
  if (!Number.isSafeInteger(user?.id) || user.id <= 0) reject('MINI_APP_USER_INVALID');
  let chat = null;
  if (params.has('chat')) {
    try { chat = JSON.parse(params.get('chat')); } catch { reject('MINI_APP_DATA_INVALID'); }
  }
  // Canonical signed content, rather than URL encoding, is the replay key.
  return { startParam: params.get('start_param'), uid: String(user.id), launchHash: hash(`${hash(token).toString('hex')}:${signature.toLowerCase()}`),
    photoUrl: typeof user.photo_url === 'string' ? user.photo_url : null,
    chatId: Number.isSafeInteger(chat?.id) && ['private', 'dialog', 'DIALOG'].includes(chat.type) ? String(chat.id) : null };
}

function verifyMaxContact(value, uid, token, startedAtSeconds) {
  const phone = String(value?.phone || '').replace(/^\+/, '');
  const date = String(value?.authDate || '');
  const now = Math.floor(Date.now() / 1000);
  const startedAt = Number(startedAtSeconds);
  if (!/^\d{10,15}$/.test(phone)) reject('MAX_CONTACT_PHONE_FORMAT');
  if (!/^(?:\d{10}|\d{13})$/.test(date)) reject(`MAX_CONTACT_DATE_FORMAT_${date.length}`);
  const contactTime = date.length === 13 ? Number(date) / 1000 : Number(date);
  if (!Number.isSafeInteger(startedAt) || startedAt <= 0) reject('MINI_APP_OPERATION_TIME_INVALID');
  const signature = String(value?.hash || '');
  if (!/^[a-f0-9]{64}$/i.test(signature)) reject(`MAX_CONTACT_HASH_FORMAT_${signature.length}`);
  if (contactTime < startedAt || contactTime > now + 30 || now - contactTime > 180)
    reject('MINI_APP_CONTACT_EXPIRED');
  const expected = crypto.createHmac('sha256', token)
    .update(`authDate=${date}\nphone=${phone}\nuserId=${uid}`).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) reject('MINI_APP_CONTACT_SIGNATURE_INVALID');
  return phone;
}

async function linkedCustomer(db, tenantId, provider, uid) {
  const [rows] = await db.query(`SELECT DISTINCT u.id,u.phone FROM auth_account_links a
    JOIN auth_account_messenger_links m ON m.account_link_id=a.id AND m.verified_at IS NOT NULL
    JOIN auth_messenger_channels c ON c.id=m.channel_id AND c.person_id=a.person_id
      AND c.revoked_at IS NULL AND c.verified_at IS NOT NULL
    JOIN cust_customers u ON u.tenant_id=a.tenant_id AND u.id=a.account_id
      AND u.is_active=1 AND u.phone_verified_at IS NOT NULL
    WHERE a.tenant_id=? AND a.account_type='customer' AND c.provider=? AND c.provider_user_id=? LIMIT 2`,
  [tenantId,provider,uid]);
  if (rows.length > 1) reject('ACCOUNT_PERSON_CONFLICT');
  return rows[0] || null;
}

async function validSession(db,tenantId,session,storeId) {
  const meta = context(session);
  if (!meta) return true;
  const config = await require('../messengerDelivery').getTenantBotConfig(db,tenantId,meta.provider,{customer:true});
  if (meta.provider==='max' && !config.miniAppEnabled) return false;
  const owner = await linkedCustomer(db,tenantId,meta.provider,meta.uid);
  return Boolean(owner && Number(owner.id)===Number(session.customer_id)
    && meta.botHash===hash(config.token).toString('hex')
    && meta.storeId===Number(session.session_store_id)
    && (storeId === undefined || meta.storeId===Number(storeId)));
}

module.exports = { hash, context, verifyInitData, verifyMaxContact, linkedCustomer, validSession };

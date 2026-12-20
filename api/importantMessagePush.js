'use strict';

const { campaignNotificationPhoto } = require('./campaignActions');
const path = require('path');
const sharp = require('sharp');

async function localPushPreview(image, tenantId, maxBytes) {
  // A phone subscribed on the storefront cannot fetch files from a development machine.
  const prefix = '/static/uploads/tenants/' + Number(tenantId) + '/';
  if (!image.startsWith(prefix) || !/^[a-z0-9_-]+\.webp$/i.test(image.slice(prefix.length))) return image;
  const source = sharp(path.join(__dirname, '..', image), {limitInputPixels: 16*1024*1024});
  for (const width of [144,96,64,40]) {
    const bytes = await source.clone().rotate().resize(width,width,{fit:'inside',withoutEnlargement:true})
      .flatten({background:'#fff'}).webp({quality:55}).toBuffer();
    const preview = 'data:image/webp;base64,' + bytes.toString('base64');
    if (preview.length <= maxBytes) return preview;
  }
  throw new Error('PROMO_PREVIEW_TOO_LARGE');
}

async function sendImportantMessagePush({
  db,
  ensurePushSubscriptionsTable,
  sendPushToSubscriptions,
  tenantId,
  storeId,
  message,
}) {
  if (!message?.web_push_enabled) return false;
  if (typeof ensurePushSubscriptionsTable !== 'function' || typeof sendPushToSubscriptions !== 'function') {
    throw new Error('IMPORTANT_PUSH_RUNTIME_UNAVAILABLE');
  }
  await ensurePushSubscriptionsTable();
  const [subscriptionRows] = await db.query(
    `SELECT s.id,s.endpoint,s.p256dh,s.auth FROM chat_push_subscriptions s
      WHERE s.tenant_id=? AND s.store_id=? AND s.actor='in' AND s.push_important_enabled=1
        AND (?='all' OR EXISTS (
          SELECT 1 FROM mkt_important_message_recipients recipient
          JOIN cust_customers customer ON customer.tenant_id=recipient.tenant_id AND customer.id=recipient.customer_id
            AND customer.is_active=1
          WHERE recipient.tenant_id=s.tenant_id AND recipient.store_id=s.store_id AND recipient.message_id=?
            AND (recipient.customer_id=s.client_id OR EXISTS (
              SELECT 1 FROM chat_visitor_identities visitor
              JOIN cust_guest_sessions guest ON guest.tenant_id=visitor.tenant_id AND guest.token_hash=visitor.guest_session_hash
              WHERE visitor.tenant_id=s.tenant_id AND visitor.client_id=s.client_id
                AND visitor.claimed_at IS NULL AND visitor.session_deleted_at IS NULL
                AND guest.revoked_at IS NULL AND (guest.expires_at IS NULL OR guest.expires_at>UTC_TIMESTAMP())
                AND guest.phone=customer.phone COLLATE utf8mb4_general_ci
            ))
        ))
      ORDER BY s.updated_at DESC,s.id DESC`,
    [Number(tenantId), Number(storeId), message.recipient_mode || 'all', Number(message.id)]
  );
  const seen = new Set();
  const subscriptions = (subscriptionRows || []).filter((row) => {
    const endpoint = String(row?.endpoint || '').trim();
    if (!endpoint || seen.has(endpoint)) return false;
    seen.add(endpoint);
    return true;
  });
  if (!subscriptions.length) return false;
  const payload = {
    type: 'important_message',
    important_message_id: Number(message.id || 0),
    tenant_id: Number(tenantId),
    store_id: Number(storeId),
    open_important_messages: true,
    title: String(message.title || 'PROMO сообщение').trim().slice(0, 180),
    body: '',
    tag: `important-message-${Number(message.id || 0)}`,
    url: '/shop',
  };
  const image = campaignNotificationPhoto(message);
  if (image.startsWith('/static/uploads/') || /^https:\/\//i.test(image)) {
    payload.image = image;
    if (process.env.NODE_ENV !== 'production' && image.startsWith('/static/')) {
      const room = 3993 - Buffer.byteLength(JSON.stringify({...payload,image:''})) - 600;
      try {
        payload.image = await localPushPreview(image,tenantId,room);
      } catch (error) {
        console.warn('PROMO_PUSH_PREVIEW_UNAVAILABLE',message.id,error.code || error.name);
      }
    }
  }
  // RFC 8291 limits the full JSON payload to 3993 bytes, including escaped characters.
  const budget = 3993 - Buffer.byteLength(JSON.stringify(payload));
  const description = String(message.body || '').trim().replace(/\s+/g, ' ');
  let bytes = 0;
  for (const char of description) {
    bytes += Buffer.byteLength(JSON.stringify(char)) - 2;
    if (bytes > budget) break;
    payload.body += char;
  }
  await sendPushToSubscriptions(subscriptions, payload);
  return true;
}

module.exports = { sendImportantMessagePush };

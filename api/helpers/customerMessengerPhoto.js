'use strict';

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const { requestTelegramApi } = require('../telegramApi');
const { fetchTelegram } = require('../telegramTransport');
const { fetchMaxApi } = require('../maxIntegration');

const MAX_BYTES = 5 * 1024 * 1024;
const pending = new Map();
const checked = new Map();

async function photoResponse(config, uid, photoUrl, chatId) {
  const signal = AbortSignal.timeout(10000);
  if (config.provider === 'tg') {
    const api = `https://api.telegram.org/bot${config.token}`;
    const photos = await requestTelegramApi(api, 'getUserProfilePhotos', { user_id: Number(uid), limit: 1 }, { signal });
    const sizes = photos.result.photos[0];
    if (!Array.isArray(sizes) || !sizes.length) return null;
    const file = await requestTelegramApi(api, 'getFile', { file_id: sizes[sizes.length - 1].file_id }, { signal });
    const filePath = file.result.file_path;
    if (!/^[A-Za-z0-9_./-]+$/.test(filePath) || filePath.includes('..')) throw new Error('MESSENGER_PHOTO_PATH_INVALID');
    return fetchTelegram(`https://api.telegram.org/file/bot${config.token}/${filePath}`, {
      signal, maxResponseBytes: MAX_BYTES,
    });
  }
  // photoUrl is accepted only from verified, signed Mini App initData.
  if (!photoUrl && chatId) {
    const base = String(process.env.MAX_API_BASE_URL || 'https://platform-api2.max.ru').replace(/\/+$/, '');
    const response = await fetchMaxApi(`${base}/chats/${encodeURIComponent(chatId)}`, {
      headers: { Authorization: config.token }, signal,
    });
    if (!response.ok) throw new Error('MAX_PHOTO_CHAT_UNAVAILABLE');
    const chat = await response.json();
    if (chat.type !== 'dialog' || String(chat.dialog_with_user?.user_id) !== uid) return null;
    photoUrl = chat.dialog_with_user.full_avatar_url || chat.dialog_with_user.avatar_url;
  }
  if (!photoUrl) return null;
  const url = new URL(photoUrl);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('MESSENGER_PHOTO_URL_INVALID');
  return fetchMaxApi(url, { signal, redirect: 'error' });
}

async function importPhoto(db, config, uid, photoUrl, chatId) {
  const [customers] = await db.query(`SELECT DISTINCT c.id FROM cust_customers c
    JOIN auth_account_links a ON a.tenant_id=c.tenant_id AND a.account_type='customer' AND a.account_id=c.id
    JOIN auth_account_messenger_links m ON m.account_link_id=a.id AND m.provider=?
    JOIN auth_messenger_channels ch ON ch.id=m.channel_id AND ch.person_id=a.person_id AND ch.revoked_at IS NULL
    WHERE c.tenant_id=? AND c.is_active=1 AND (c.photo IS NULL OR TRIM(c.photo)='')
      AND ch.provider=? AND ch.provider_user_id=?`, [config.provider, config.tenantId, config.provider, uid]);
  if (!customers.length) return null;
  if (config.provider === 'max' && !photoUrl && !chatId) return null;
  const key = `${config.tenantId}:${config.provider}:${uid}`;
  if (checked.size >= 1000) checked.delete(checked.keys().next().value);
  checked.set(key, Date.now() + 60000);
  const response = await photoResponse(config, uid, photoUrl, chatId);
  if (!response) return null;
  if (!response.ok) throw new Error('MESSENGER_PHOTO_DOWNLOAD_FAILED');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      response.body.destroy?.();
      throw new Error('MESSENGER_PHOTO_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  const image = await sharp(Buffer.concat(chunks), { limitInputPixels: 25000000 })
    .rotate().resize(800, 800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  const filename = `messenger-${crypto.randomBytes(16).toString('hex')}.webp`;
  const directory = path.resolve(__dirname, '../../static/uploads/avatars');
  await fs.mkdir(directory, { recursive: true });
  const target = path.join(directory, filename);
  await fs.writeFile(target, image, { flag: 'wx' });
  const photo = `/static/uploads/avatars/${filename}`;
  let used = false;
  try {
    for (const customer of customers) {
      const [result] = await db.query(`UPDATE cust_customers SET photo=?,updated_at=NOW()
        WHERE tenant_id=? AND id=? AND (photo IS NULL OR TRIM(photo)='')`, [photo, config.tenantId, customer.id]);
      if (result.affectedRows) {
        used = true;
        require('../messengerAuth').publishCustomerProfileChanged(config.tenantId, customer.id);
      }
    }
  } finally {
    if (!used) await fs.unlink(target);
  }
  return used ? photo : null;
}

async function syncCustomerMessengerPhoto(db, { config, providerUserId, photoUrl, chatId }) {
  const uid = String(providerUserId || '');
  if (!['tg', 'max'].includes(config?.provider) || !/^[1-9][0-9]*$/.test(uid)) return null;
  const key = `${config.tenantId}:${config.provider}:${uid}`;
  if (pending.has(key)) return pending.get(key);
  if (Date.now() < (checked.get(key) || 0)) return null;
  const task = importPhoto(db, config, uid, photoUrl, chatId).catch(error => {
    console.warn('CUSTOMER_MESSENGER_PHOTO_FAILED', {
      tenantId: Number(config.tenantId), provider: config.provider,
      reason: /^(MESSENGER_PHOTO_|MAX_PHOTO_)/.test(error.message || '')
        ? error.message : error.classification || error.code || error.name,
    });
    return null;
  }).finally(() => {
    pending.delete(key);
  });
  pending.set(key, task);
  return task;
}

module.exports = { syncCustomerMessengerPhoto };

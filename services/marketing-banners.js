'use strict';

const decode = value => typeof value === 'string' ? JSON.parse(value) : value;
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };

function normalizeBanner(item) {
  if (!item || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id || '') || item.id === 'subscription') fail('INVALID_BANNER_ID');
  const text = (value, max) => String(value ?? '').slice(0, max);
  const color = (value, fallback) => {
    if (value == null) return fallback;
    if (!/^#[0-9a-f]{6}$/i.test(value)) fail('INVALID_BANNER_COLOR');
    return value;
  };
  const photos = [...new Set(Array.isArray(item.photos) ? item.photos : [])];
  if (photos.length > 10 || photos.some(url => typeof url !== 'string' || url.length > 1000
      || !/^\/(?:static\/)?uploads\/[a-zA-Z0-9_./%-]+$/.test(url) || url.includes('..'))) fail('INVALID_BANNER_IMAGE');
  const opacity = Number(item.titleBackgroundOpacity ?? 90);
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 100) fail('INVALID_BANNER_OPACITY');
  return {
    id: item.id, type: 'hero', title: text(item.title, 150), description: text(item.description, 2000),
    createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now(),
    aspectRatio: '16:9', showTitleOnCard: item.showTitleOnCard === true,
    titlePosition: item.titlePosition === 'bottom' ? 'bottom' : 'top',
    titleColor: color(item.titleColor, '#1f2937'), titleBackgroundEnabled: item.titleBackgroundEnabled !== false,
    titleBackgroundColor: color(item.titleBackgroundColor, '#ffffff'), titleBackgroundOpacity: opacity,
    photos, photoSizes: Object.fromEntries(photos.map(url => [url, Math.max(0, Number(item.photoSizes?.[url]) || 0)])),
    stretchPhoto: item.stretchPhoto === true,
  };
}

async function readBanners(db, tenantId, storeId) {
  // Read one committed snapshot, including the linked subscription appearance.
  const [rows] = await db.query(
    `SELECT s.enabled,s.placements_json,s.revision,s.legacy_imported,
       (SELECT JSON_ARRAYAGG(b.content_json) FROM mkt_banners b
         WHERE b.tenant_id=s.tenant_id AND b.store_id=s.store_id) AS banners_json,
       sub.use_as_banner,sub.aspect_ratio,sub.background_color,sub.title,sub.title_font_size,sub.title_color,
       sub.description,sub.description_font_size,sub.description_color,sub.image_url,sub.button_text,sub.button_color,sub.button_icon_url
     FROM (SELECT ? AS tenant_id, ? AS store_id) banner_scope
     LEFT JOIN mkt_banner_settings s ON s.tenant_id=banner_scope.tenant_id AND s.store_id=banner_scope.store_id
     LEFT JOIN mkt_subscription_storefront_settings sub ON sub.tenant_id=banner_scope.tenant_id AND sub.store_id=banner_scope.store_id`, [tenantId, storeId]);
  const row = rows[0];
  const { enabled, placements_json, revision, legacy_imported, banners_json, ...subscription } = row;
  const drafts = (decode(row?.banners_json) || []).map(item => ({ ...decode(item), aspectRatio: '16:9' }));
  subscription.aspect_ratio = '16:9';
  if (Number(subscription?.use_as_banner) === 1) drafts.push({
    id: 'subscription', kind: 'subscription', type: 'hero', title: subscription.title || 'Подписка',
    aspectRatio: subscription.aspect_ratio, photos: subscription.image_url ? [subscription.image_url] : [],
    subscription,
  });
  const known = new Set(drafts.map(banner => banner.id));
  return { tenant_id: Number(tenantId), store_id: Number(storeId), initialized: row.revision != null,
    legacyImported: Number(row.legacy_imported) === 1,
    revision: String(row?.revision || '0'), enabled: Number(row?.enabled) === 1,
    drafts, placements: { hero: (decode(row?.placements_json) || []).filter(id => known.has(id)) } };
}

async function saveBanners(db, tenantId, storeId, body, authorize) {
  if (!Array.isArray(body.drafts) || body.drafts.length > 200 || !Array.isArray(body.placements?.hero)
      || !/^\d+$/.test(String(body.revision))) fail('INVALID_BANNERS');
  const drafts = body.drafts.filter(item => item?.id !== 'subscription').map(normalizeBanner);
  const ids = new Set(drafts.map(item => item.id));
  if (ids.size !== drafts.length) fail('DUPLICATE_BANNER_ID');
  const placements = [...new Set(body.placements.hero)];
  if (placements.length > 201) fail('TOO_MANY_BANNER_PLACEMENTS');
  const conn = await db.getConnection();
  let snapshot;
  try {
    await conn.beginTransaction();
    await conn.query(`INSERT IGNORE INTO mkt_banner_settings (tenant_id,store_id,placements_json) VALUES (?,?,'[]')`, [tenantId, storeId]);
    const [[current]] = await conn.query('SELECT revision FROM mkt_banner_settings WHERE tenant_id=? AND store_id=? FOR UPDATE', [tenantId, storeId]);
    if (String(current.revision) !== String(body.revision)) fail('BANNERS_CHANGED_RELOAD_REQUIRED', 409);
    const [existing] = await conn.query('SELECT banner_id,content_json FROM mkt_banners WHERE tenant_id=? AND store_id=?', [tenantId, storeId]);
    if (authorize) await authorize({ create: drafts.some(item => !existing.some(row => row.banner_id === item.id)),
      delete: existing.some(row => !ids.has(row.banner_id)) });
    if (placements.includes('subscription')) {
      const [[subscription]] = await conn.query('SELECT use_as_banner FROM mkt_subscription_storefront_settings WHERE tenant_id=? AND store_id=?', [tenantId, storeId]);
      if (Number(subscription?.use_as_banner) !== 1) fail('SUBSCRIPTION_BANNER_DISABLED', 409);
    }
    if (placements.some(id => id !== 'subscription' && !ids.has(id))) fail('UNKNOWN_BANNER_PLACEMENT');
    for (const row of existing) if (!ids.has(row.banner_id)) await conn.query(
      'DELETE FROM mkt_banners WHERE tenant_id=? AND store_id=? AND banner_id=?', [tenantId, storeId, row.banner_id]);
    const existingById = new Map(existing.map(row => [row.banner_id, decode(row.content_json)]));
    for (const banner of drafts) {
      const previous = existingById.get(banner.id);
      if (previous && JSON.stringify(normalizeBanner(previous)) === JSON.stringify(banner)) continue;
      await conn.query(
        `INSERT INTO mkt_banners (tenant_id,store_id,banner_id,content_json) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE content_json=VALUES(content_json)`,
        [tenantId, storeId, banner.id, JSON.stringify(banner)]);
    }
    await conn.query(`UPDATE mkt_banner_settings SET enabled=?,placements_json=?,revision=revision+1,legacy_imported=1 WHERE tenant_id=? AND store_id=?`,
      [body.enabled === true ? 1 : 0, JSON.stringify(placements), tenantId, storeId]);
    snapshot = await readBanners(conn, tenantId, storeId);
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
  return snapshot;
}

async function notifyBannersChanged({ tenantId, storeId, ordersEvents }) {
  ordersEvents?.publish(tenantId, 0, 'reference.changed', { names: ['marketing-banners'], store_id: storeId });
}

module.exports = { readBanners, saveBanners, notifyBannersChanged };

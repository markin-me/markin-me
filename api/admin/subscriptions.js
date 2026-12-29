const express = require('express');

function toText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function strOrNull(value) {
  const text = toText(value);
  return text || null;
}

function themeColor(value) {
  const color = String(value || '').trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(color) ? color : '#ff6b00';
}

const STOREFRONT_SETTINGS_DEFAULTS = Object.freeze({
  is_active: false,
  use_as_banner: false,
  stories_use_as_banner: false,
  aspect_ratio: '16:9',
  background_color: '#f1e8ff',
  title: 'Получайте больше выгоды',
  title_font_size: 18,
  title_color: '#7651c9',
  description: 'Бесплатная доставка\nДополнительные бонусы\nЭксклюзивные акции',
  description_font_size: 12,
  description_color: '#7651c9',
  image_url: null,
  button_text: 'Смотреть подписки',
  button_color: '#ffffff',
  button_icon_url: null,
  faq_title: 'Часто задаваемые вопросы',
  faq_items: [],
  info_slides: [],
});

function storefrontColor(value, fallback) {
  const color = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  const err = new Error('INVALID_COLOR');
  err.statusCode = 400;
  if (value === undefined || value === null || value === '') return fallback;
  throw err;
}

function normalizeStorefrontSettingsPayload(body = {}) {
  const title = toText(body.title).slice(0, 150);
  const description = String(body.description || '').replace(/\r\n?/g, '\n').trim();
  if (description.split('\n').length > 3) {
    const err = new Error('DESCRIPTION_MAX_THREE_LINES');
    err.statusCode = 400;
    throw err;
  }
  const titleFontSize = Math.floor(Number(body.title_font_size));
  if (!Number.isFinite(titleFontSize) || titleFontSize < 12 || titleFontSize > 48) {
    const err = new Error('INVALID_TITLE_FONT_SIZE');
    err.statusCode = 400;
    throw err;
  }
  const descriptionFontSize = Math.floor(Number(body.description_font_size));
  if (!Number.isFinite(descriptionFontSize) || descriptionFontSize < 10 || descriptionFontSize > 24) {
    const err = new Error('INVALID_DESCRIPTION_FONT_SIZE');
    err.statusCode = 400;
    throw err;
  }
  const faqItems = Array.isArray(body.faq_items) ? body.faq_items.slice(0, 100).map((item) => ({
    id: toText(item?.id).slice(0, 80),
    question: toText(item?.question).slice(0, 300),
    answer: toText(item?.answer).slice(0, 2000),
  })).filter((item) => item.question || item.answer) : [];
  const infoSlides = Array.isArray(body.info_slides) ? body.info_slides.slice(0, 100).map((item) => ({
    action: require('../../services/marketing-banners').normalizeAction(item?.action),
    id: toText(item?.id).slice(0, 80),
    image_url: strOrNull(item?.image_url)?.slice(0, 500) || null,
    description: toText(item?.description).slice(0, 1000),
    button_text: toText(item?.button_text).slice(0, 120),
    button_color: storefrontColor(item?.button_color, '#ff6b00'),
    button_text_color: storefrontColor(item?.button_text_color, '#ffffff'),
    show_description: item?.show_description !== false,
    show_button: item?.show_button !== false,
    show_shadow: item?.show_shadow !== false,
    event_enabled: item?.show_button !== false,
    event_type: ['none', 'notification', 'link'].includes(String(item?.event_type || '')) ? String(item.event_type) : 'none',
    event_url: strOrNull(item?.event_url)?.slice(0, 1000) || null,
    duration_seconds: Math.min(60, Math.max(1, Math.floor(Number(item?.duration_seconds || 5)))),
  })) : [];
  return {
    is_active: boolFlag(body.is_active, false) ? 1 : 0,
    use_as_banner: boolFlag(body.use_as_banner, false) ? 1 : 0,
    stories_use_as_banner: boolFlag(body.stories_use_as_banner, false) ? 1 : 0,
    aspect_ratio: '16:9',
    background_color: storefrontColor(body.background_color, STOREFRONT_SETTINGS_DEFAULTS.background_color),
    title,
    title_font_size: titleFontSize,
    title_color: storefrontColor(body.title_color, STOREFRONT_SETTINGS_DEFAULTS.title_color),
    description: description.slice(0, 500) || null,
    description_font_size: descriptionFontSize,
    description_color: storefrontColor(body.description_color, STOREFRONT_SETTINGS_DEFAULTS.description_color),
    image_url: strOrNull(body.image_url)?.slice(0, 500) || null,
    button_text: toText(body.button_text).slice(0, 80),
    button_color: storefrontColor(body.button_color, STOREFRONT_SETTINGS_DEFAULTS.button_color),
    button_icon_url: strOrNull(body.button_icon_url)?.slice(0, 500) || null,
    faq_title: toText(body.faq_title).slice(0, 150) || STOREFRONT_SETTINGS_DEFAULTS.faq_title,
    faq_items_json: JSON.stringify(faqItems),
    info_slides_json: JSON.stringify(infoSlides),
  };
}

function mapStorefrontSettings(row) {
  if (!row) return { ...STOREFRONT_SETTINGS_DEFAULTS };
  let faqItems = [];
  let infoSlides = [];
  try { faqItems = row.faq_items_json ? JSON.parse(row.faq_items_json) : []; } catch (error) { faqItems = []; }
  try { infoSlides = row.info_slides_json ? JSON.parse(row.info_slides_json) : []; } catch (error) { infoSlides = []; }
  return {
    ...row,
    aspect_ratio: '16:9',
    id: Number(row.id || 0),
    is_active: Number(row.is_active || 0) === 1,
    use_as_banner: Number(row.use_as_banner || 0) === 1,
    stories_use_as_banner: Number(row.stories_use_as_banner || 0) === 1,
    title_font_size: Number(row.title_font_size || STOREFRONT_SETTINGS_DEFAULTS.title_font_size),
    description_font_size: Number(row.description_font_size || STOREFRONT_SETTINGS_DEFAULTS.description_font_size),
    faq_title: String(row.faq_title || STOREFRONT_SETTINGS_DEFAULTS.faq_title),
    faq_items: Array.isArray(faqItems) ? faqItems : [],
    info_slides: Array.isArray(infoSlides) ? infoSlides : [],
  };
}

function boolFlag(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return fallback;
}

function nonNegativeNumber(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed < 0) {
    const err = new Error('INVALID_NUMBER');
    err.statusCode = 400;
    throw err;
  }
  return parsed;
}

function positiveInt(value, fallback = 1) {
  const parsed = nonNegativeNumber(value, fallback);
  return Math.max(1, Math.floor(parsed));
}

function boundedInt(value, min, max, fallback) {
  const parsed = positiveInt(value, fallback);
  return Math.min(max, Math.max(min, parsed));
}

function enumValue(value, allowed, fallback) {
  const text = String(value ?? '').trim().toLowerCase();
  return allowed.includes(text) ? text : fallback;
}

function parseJson(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeJsonArray(value) {
  const parsed = parseJson(value, []);
  return Array.isArray(parsed) ? parsed : [];
}

function normalizeJsonObject(value) {
  const parsed = parseJson(value, {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function mapPlan(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id || 0),
    delivery_count: Number(row.delivery_count || 0),
    items_per_order: Number(row.items_per_order || 0),
    delivery_interval_days: Number(row.delivery_interval_days || 0),
    price_total: Number(row.price_total || 0),
    bonus_reward_value: Number(row.bonus_reward_value || 0),
    sort_order: Number(row.sort_order || 0),
    is_active: Number(row.is_active || 0) === 1,
    items: normalizeJsonArray(row.items_json),
    settings: normalizeJsonObject(row.settings_json),
  };
}

function mapHistory(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id || 0),
    customer_id: Number(row.customer_id || 0),
    plan_id: Number(row.plan_id || 0),
    delivery_completed: Number(row.delivery_completed || 0),
    delivery_total: Number(row.delivery_total || 0),
    paid_amount: Number(row.paid_amount || 0),
    refunded_amount: Number(row.refunded_amount || 0),
    payment_order_id: row.payment_order_id ? Number(row.payment_order_id) : null,
    plan_items: normalizeJsonArray(row.items_json || row.plan_items_json),
    plan_settings: normalizeJsonObject(row.plan_settings_json),
  };
}

function normalizePlanPayload(body = {}) {
  const title = toText(body.title);
  if (!title) {
    const err = new Error('TITLE_REQUIRED');
    err.statusCode = 400;
    throw err;
  }
  const itemsSource = Object.prototype.hasOwnProperty.call(body, 'items_json') ? body.items_json : body.items;
  const settingsSource = Object.prototype.hasOwnProperty.call(body, 'settings_json') ? body.settings_json : body.settings;
  const settings = normalizeJsonObject(settingsSource);
  settings.subscription_mode = enumValue(settings.subscription_mode, ['ready', 'custom', 'lunch', 'ration'], 'custom');
  if (settings.subscription_mode === 'ready') settings.day_count_mode = 'fixed';
  settings.day_count_mode = enumValue(settings.day_count_mode, ['fixed', 'customer_select'], 'fixed');
  settings.discount_reward_type = enumValue(settings.discount_reward_type, ['none', 'percent', 'fixed'], 'none');
  settings.discount_reward_value = nonNegativeNumber(settings.discount_reward_value, 0);
  settings.old_price_total = nonNegativeNumber(settings.old_price_total, 0);
  return {
    title: title.slice(0, 150),
    description: strOrNull(body.description),
    icon_url: strOrNull(body.icon_url),
    theme_color: themeColor(body.theme_color),
    delivery_count: positiveInt(body.delivery_count, 1),
    items_per_order: settings.subscription_mode === 'ready' ? positiveInt(body.items_per_order) : boundedInt(body.items_per_order, 1, 9, 4),
    item_selection_mode: enumValue(body.item_selection_mode, ['exact', 'up_to'], 'up_to'),
    delivery_interval_days: positiveInt(body.delivery_interval_days, 1),
    price_total: nonNegativeNumber(body.price_total, 0),
    bonus_reward_type: enumValue(body.bonus_reward_type, ['none', 'percent', 'fixed'], 'none'),
    bonus_reward_value: nonNegativeNumber(body.bonus_reward_value, 0),
    items_json: JSON.stringify(normalizeJsonArray(itemsSource)),
    settings_json: JSON.stringify(settings),
    sort_order: Math.floor(nonNegativeNumber(body.sort_order, 0)),
    is_active: boolFlag(body.is_active, true) ? 1 : 0,
  };
}

module.exports = function makeAdminSubscriptionsRouter({ db, helpers, ordersEvents }) {
  const router = express.Router();

  async function recordEvent(conn,req,type,details={},plan=null) {
    await conn.query('INSERT INTO mkt_subscription_events SET ?', [{
      tenant_id:helpers.getTenantId(req),store_id:helpers.getStoreId(req),source:'admin',
      employee_id:req.user?.userId || req.user?.id || null,event_type:type,
      plan_id:plan?.id || null,plan_title:plan?.title || null,details_json:JSON.stringify(details)
    }]);
  }
  async function saveWithEvent(req,type,details,write,plan=null) {
    const conn=await db.getConnection();
    try {
      await conn.beginTransaction();
      if (details.mode==='ration' || type==='plan_status_changed' && details.enabled) {
        const scope=[helpers.getTenantId(req),helpers.getStoreId(req)];
        await conn.query('SELECT id FROM ten_stores WHERE tenant_id=? AND id=? FOR UPDATE',scope);
      }
      const [result]=await write(conn);
      if (result.affectedRows) {
        if (type==='plan_created') plan={...plan,id:result.insertId};
        await recordEvent(conn,req,type,details,plan);
      }
      await conn.commit();
      return result;
    } catch(error) {
      await conn.rollback();
      throw error;
    } finally {conn.release();}
  }


  async function fetchStorefrontSettings(tenantId, storeId) {
    const [[row]] = await db.query(
      `SELECT id, tenant_id, store_id, is_active, use_as_banner, stories_use_as_banner, aspect_ratio, background_color,
              title, title_font_size, title_color, description, description_font_size,
              description_color, image_url,
              button_text, button_color, button_icon_url, faq_title, faq_items_json, info_slides_json, created_at, updated_at
         FROM mkt_subscription_storefront_settings
        WHERE tenant_id = ? AND store_id = ?
        LIMIT 1`,
      [tenantId, storeId]
    );
    return mapStorefrontSettings(row);
  }

  router.get('/storefront-settings', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      res.json({ ok: true, data: await fetchStorefrontSettings(tenantId, storeId) });
    } catch (err) {
      console.error('GET /api/admin/subscriptions/storefront-settings failed:', err);
      res.status(500).json({ ok: false, error: 'SUBSCRIPTION_STOREFRONT_SETTINGS_ERROR' });
    }
  });

  router.put('/storefront-settings', async (req, res) => {
    let conn;
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const payload = normalizeStorefrontSettingsPayload(req.body);
      conn = await db.getConnection();
      await conn.beginTransaction();
      await conn.query(`INSERT IGNORE INTO mkt_banner_settings (tenant_id,store_id,placements_json) VALUES (?,?,'[]')`, [tenantId, storeId]);
      await conn.query('SELECT revision FROM mkt_banner_settings WHERE tenant_id=? AND store_id=? FOR UPDATE', [tenantId, storeId]);
      const [[previous]] = await conn.query('SELECT * FROM mkt_subscription_storefront_settings WHERE tenant_id=? AND store_id=?', [tenantId, storeId]);
      if (!Object.prototype.hasOwnProperty.call(req.body || {}, 'use_as_banner')) {
        payload.use_as_banner = Number(previous?.use_as_banner) === 1 ? 1 : 0;
      }
      await conn.query(
        `INSERT INTO mkt_subscription_storefront_settings
          (tenant_id, store_id, is_active, use_as_banner, aspect_ratio, background_color, title,
           title_font_size, title_color, description, description_font_size,
           description_color, image_url, button_text, button_color, button_icon_url, faq_title, faq_items_json, info_slides_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           is_active = VALUES(is_active), use_as_banner = VALUES(use_as_banner), aspect_ratio = VALUES(aspect_ratio),
           background_color = VALUES(background_color), title = VALUES(title),
           title_font_size = VALUES(title_font_size), title_color = VALUES(title_color),
           description = VALUES(description), description_font_size = VALUES(description_font_size),
           description_color = VALUES(description_color), image_url = VALUES(image_url),
           button_text = VALUES(button_text), button_color = VALUES(button_color),
           button_icon_url = VALUES(button_icon_url), faq_title = VALUES(faq_title),
           faq_items_json = VALUES(faq_items_json), info_slides_json = VALUES(info_slides_json), storefront_revision=storefront_revision+1, updated_at = NOW()`,
        [
          tenantId, storeId, payload.is_active, payload.use_as_banner, payload.aspect_ratio,
          payload.background_color, payload.title, payload.title_font_size,
          payload.title_color, payload.description, payload.description_font_size,
          payload.description_color, payload.image_url,
          payload.button_text, payload.button_color, payload.button_icon_url,
          payload.faq_title, payload.faq_items_json, payload.info_slides_json,
        ]
      );
      if (Object.prototype.hasOwnProperty.call(req.body || {},'stories_use_as_banner')) await conn.query(
        'UPDATE mkt_subscription_storefront_settings SET stories_use_as_banner=? WHERE tenant_id=? AND store_id=?', [payload.stories_use_as_banner,tenantId,storeId]);
      const [[source]] = await conn.query('SELECT * FROM mkt_subscription_storefront_settings WHERE tenant_id=? AND store_id=?',[tenantId,storeId]);
      const { syncSourceBanner } = require('../../services/marketing-banners');
      const contentChanged = Object.keys(payload).some(key => key !== 'use_as_banner' && key !== 'stories_use_as_banner'
        && JSON.stringify(previous?.[key]) !== JSON.stringify(source[key]));
      for (const [type, flag, title] of [['subscription','use_as_banner',source.title], ['subscription_stories','stories_use_as_banner','Истории подписки']]) {
        const enabled = Number(source[flag]) === 1;
        const changed = enabled !== (Number(previous?.[flag]) === 1) || (enabled && contentChanged);
        await syncSourceBanner(conn,tenantId,storeId,type,Number(source.id),enabled,title,changed);
      }
      await recordEvent(conn,req,'settings_updated');
      await conn.commit();
      ordersEvents?.publish(tenantId, storeId, 'subscription.storefront.changed', {});
      await require('../../services/marketing-banners').notifyBannersChanged({ db, tenantId, storeId, ordersEvents });
      res.json({ ok: true, data: await fetchStorefrontSettings(tenantId, storeId) });
    } catch (err) {
      if (conn) await conn.rollback();
      console.error('PUT /api/admin/subscriptions/storefront-settings failed:', err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message || 'SUBSCRIPTION_STOREFRONT_SETTINGS_SAVE_ERROR' });
    } finally { conn?.release(); }
  });

  async function fetchPlan(tenantId, storeId, id) {
    const [[row]] = await db.query(
      `SELECT id, tenant_id, store_id, title, description, icon_url, theme_color, delivery_count,
              items_per_order, item_selection_mode, delivery_interval_days,
              price_total, bonus_reward_type, bonus_reward_value,
              items_json, settings_json, is_active, sort_order, created_at, updated_at
         FROM mkt_subscription_plans
        WHERE tenant_id = ? AND store_id = ? AND id = ?
        LIMIT 1`,
      [tenantId, storeId, id]
    );
    return mapPlan(row);
  }

  async function readSchedule(tenantId, storeId, knownRevision = null) {
    const [[row]] = await db.query(
      'SELECT revision, delivery_rule, IF(revision=?,NULL,menus_json) menus_json, IF(revision=?,NULL,intervals_json) intervals_json FROM mkt_subscription_menus WHERE tenant_id=? AND store_id=?',
      [knownRevision, knownRevision, tenantId, storeId]
    );
    const [[{ timezone }]] = await db.query(
      "SELECT COALESCE(NULLIF(s.timezone,''),NULLIF(t.timezone,''),'UTC') timezone FROM ten_tenants t LEFT JOIN ten_stores s ON s.tenant_id=t.id AND s.id=? WHERE t.id=?",
      [storeId, tenantId]
    );
    if (Number(row?.revision || 0) === knownRevision) return {revision:knownRevision, timezone, unchanged:true};
    if (!row) return { revision: 0, menus: [], intervals: [], timezone };
    const array = value => Array.isArray(value) ? value : JSON.parse(value);
    return { revision: Number(row.revision), deliveryRule: require('../../data/delivery-price-tiers').readRules(row.delivery_rule), menus: array(row.menus_json), intervals: array(row.intervals_json), timezone };
  }

  function requireSchedule(condition, message) {
    if (!condition) throw Object.assign(new Error(message), { statusCode: 400 });
  }

  function validateRationDays(days,active) {
    for (const day of days) {
      const items=day?.items;
      requireSchedule(Array.isArray(items) && (!active || items.length) &&
        items.every(i=>Number.isSafeInteger(i?.block_id) && i.block_id>0 && Number.isSafeInteger(i.product_id) && i.product_id>0)
        && new Set(items.map(i=>i.block_id)).size===items.length,'Заполните дни рациона без повторения блоков');
    }
  }

  function rationPresets(d,allowed) {
    const presets={};
    for (const {block_id} of d.items) {
      for (const [id,config] of Object.entries(d.presets?.[block_id] || {})) {
        if (!allowed.has(block_id+':'+id)) continue;
        requireSchedule(config && typeof config==='object' && !Array.isArray(config),'Проверьте настройки блюда');
        const {variant_group_id,variant_value_index,variant_label,ingredients,option_items,option_item_ids}=config;
        (presets[block_id] ||= {})[id]={variant_group_id,variant_value_index,variant_label,ingredients,option_items,option_item_ids};
      }
    }
    return presets;
  }

  function validateMenu(menu) {
    for (const url of [menu.photo_square, menu.photo_wide]) {
      requireSchedule(!url || (typeof url === 'string' && /^(?:\/[^/]|https?:\/\/)/i.test(url)), 'Проверьте обложки меню');
    }
    requireSchedule(typeof menu?.title === 'string' && menu.title.trim() && menu.title.length <= 150, 'Введите название меню');
    requireSchedule(['cycle', 'month', 'ration'].includes(menu.mode) && typeof menu.active === 'boolean', 'Проверьте режим меню');
    const date = new Date(menu.start);
    if (menu.end != null) {
      const end = new Date(menu.end);
      requireSchedule(typeof menu.end === 'string' && Number.isFinite(end.getTime()) && end.toISOString().slice(0,10) === menu.end && end >= date, 'Проверьте окончание периода');
    }
    requireSchedule(typeof menu.start === 'string' && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === menu.start && date.getUTCFullYear() >= 100, 'Укажите дату начала');
    requireSchedule(Array.isArray(menu.weekdays) && menu.weekdays.length && menu.weekdays.every(day => Number.isInteger(day) && day >= 0 && day < 7), 'Выберите дни недели');
    requireSchedule(new Set(menu.weekdays).size === menu.weekdays.length, 'Дни недели повторяются');
    requireSchedule(Array.isArray(menu.days) && menu.days.length >= 1 && menu.days.length <= 31, 'Укажите от 1 до 31 дня');
    if (menu.mode==='ration') {
      if (menu.tariffs!=null) {
        const tariffs=menu.tariffs;
        requireSchedule(Array.isArray(tariffs) && tariffs.length && new Set(tariffs.map(t=>t?.id)).size===tariffs.length,
          'Проверьте список тарифов');
        for (const t of tariffs) {
          requireSchedule(t && Number.isSafeInteger(t.id) && t.id>=0 && typeof t.title==='string' && t.title.trim() &&
            t.title.length<=120 && typeof t.description==='string' && t.description.length<=1000 && typeof t.active==='boolean',
            'Проверьте название и условия тарифа');
          requireSchedule(!t.photo_wide || (typeof t.photo_wide==='string' && /^(?:\/[^/]|https?:\/\/)/i.test(t.photo_wide)), 'Проверьте обложку тарифа');
          requireSchedule(Number.isSafeInteger(t.min_days) && t.min_days>0 &&
            (t.max_days==null || Number.isSafeInteger(t.max_days) && t.max_days>=t.min_days),
            'Проверьте количество дней тарифа «'+t.title+'»');
          requireSchedule(t.ration_pricing && Number.isFinite(t.ration_pricing.value) && t.ration_pricing.value>0,
            'Укажите цену или скидку тарифа «'+t.title+'»');
          validateMenu({...menu,tariffs:null,days:t.days,ration_pricing:t.ration_pricing,active:menu.active && t.active});
        }
        requireSchedule(!menu.active || tariffs.some(t=>t.active),'Включите хотя бы один тариф');
        return;
      }
      const rule=menu.ration_pricing;
      if (rule!=null) requireSchedule(['price','percent'].includes(rule.method) && Number.isFinite(rule.value) && rule.value>0 && (rule.method!=='percent' || rule.value<=100),'Проверьте цену или скидку рациона');
      requireSchedule(menu.weekdays.length===7 && menu.days.length===7,'Рацион должен охватывать всю неделю');
      validateRationDays(menu.days,menu.active);
      return;
    }
    for (const day of menu.days) validateMealDay(day,menu.active);
  }

  function validateMealDay(day,active) {
    requireSchedule(Array.isArray(day?.items) && day.items.length <= 9 && day.items.every(item => Number.isSafeInteger(Number(item?.product_id || item?.id)) && Number(item.product_id || item.id) > 0), 'Проверьте товары меню');
    requireSchedule(!day.photo || (typeof day.photo === 'string' && /^(?:\/[^/]|https?:\/\/)/i.test(day.photo)), 'Проверьте фото');
    requireSchedule(!active || day.items.length, 'Заполните все дни перед активацией');
  }

  router.get('/plans/visibility', async (req, res) => {
    try {
      const [[row]] = await db.query(
        'SELECT storefront_enabled FROM mkt_subscription_storefront_settings WHERE tenant_id=? AND store_id=?',
        [helpers.getTenantId(req), helpers.getStoreId(req)]
      );
      res.json({ ok: true, data: { enabled: Number(row?.storefront_enabled ?? 1) === 1 } });
    } catch (error) {
      console.error('Read subscription visibility failed', error);
      res.status(500).json({ ok: false, error: 'SUBSCRIPTION_VISIBILITY_ERROR' });
    }
  });

  router.put('/plans/visibility', async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ ok: false, error: 'INVALID_VISIBILITY' });
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const defaults = normalizeStorefrontSettingsPayload(STOREFRONT_SETTINGS_DEFAULTS);
      await saveWithEvent(req,'visibility_changed',{enabled},conn=>conn.query(
        'INSERT INTO mkt_subscription_storefront_settings SET ? ON DUPLICATE KEY UPDATE storefront_enabled=?, storefront_revision=storefront_revision+1',
        [{ tenant_id: tenantId, store_id: storeId, ...defaults, storefront_enabled: Number(enabled) }, Number(enabled)]
      ));
      ordersEvents?.publish(tenantId, storeId, 'subscription.storefront.changed', {});
      ordersEvents?.publish(tenantId, 0, 'reference.changed', { names: ['marketing-banners'], store_id: storeId, subscription_visibility: true });
      res.json({ ok: true, data: { enabled } });
    } catch (error) {
      console.error('Save subscription visibility failed', error);
      res.status(500).json({ ok: false, error: 'SUBSCRIPTION_VISIBILITY_ERROR' });
    }
  });

  router.get('/plans/schedule', async (req, res) => {
    try {
      const revision = Number(req.query.revision);
      res.json({ ok: true, data: await readSchedule(helpers.getTenantId(req), helpers.getStoreId(req), Number.isSafeInteger(revision) ? revision : null) });
    } catch (err) {
      console.error('Subscription schedule read failed', err);
      res.status(500).json({ ok: false, error: 'Не удалось загрузить меню и интервалы доставки' });
    }
  });

  function hasDailyMenu(menus, timezone) {
    const today = require('../helpers/orderFulfillment').storeDay(timezone, helpers);
    return menus.some(m => m.active && !m.end && m.start <= today && m.weekdays.length === 7);
  }

  // Enumerate only common weekdays within actual intersections, including both endpoints.
  function allocateMeals(menus, choices, newId) {
    const temporary = menus.filter(m => m.active && m.end).sort((a,b) => a.start.localeCompare(b.start));
    // A win is valid only for the same set of competing menus on this date.
    // Key 0 in a submitted choice denotes the menu being created in this request.
    const collisions = new Map();
    for (const [i,a] of temporary.entries()) {
      for (let j=i+1; j<temporary.length && temporary[j].start<=a.end; j++) {
        const b=temporary[j], start=new Date(b.start), end=Math.min(Date.parse(a.end),Date.parse(b.end));
        for (const weekday of b.weekdays) {
          if (!a.weekdays.includes(weekday)) continue;
          const offset=(weekday-start.getUTCDay()+8)%7;
          for (let t=start.getTime()+offset*86400000; t<=end; t+=604800000) {
            const date=new Date(t).toISOString().slice(0,10);
            if (!collisions.has(date)) collisions.set(date,new Set());
            collisions.get(date).add(a).add(b);
          }
        }
      }
    }
    const conflicts=[];
    for (const date of Object.keys(choices)) requireSchedule(collisions.has(date),'Дата больше не требует распределения');
    for (const [date,group] of collisions) {
      const ids=[...group].map(m=>m.id).sort((a,b)=>a-b);
      const signature=ids.join(',');
      const chosen=choices[date]===0 ? newId : choices[date];
      if (chosen!=null) requireSchedule(ids.includes(chosen),'Меню недоступно на '+date);
      const winner=chosen ?? [...group].find(m=>m.wins?.[date]===signature)?.id;
      if (!winner) {
        conflicts.push({date,ids:ids.map(id=>id===newId?0:id)});
        continue;
      }
      for (const m of group) {
        if (m.id===winner) (m.wins ||= {})[date]=signature;
        else if (m.wins) delete m.wins[date];
      }
    }
    return conflicts;
  }

  router.put('/plans/schedule', async (req, res) => {
    const conflict = () => res.status(409).json({ ok: false, error: 'Расписание изменилось. Откройте раздел заново.' });
    try {
      const tenant = helpers.getTenantId(req);
      const store = helpers.getStoreId(req);
      const data = await readSchedule(tenant, store);
      const { revision, intervals, deleteId, dayChange, choices, toggle } = req.body;
      if (revision !== data.revision) return conflict();
      let menu=req.body.menu;
      let rationDays;
      if (toggle) {
        const original=data.menus.find(m=>m.id===toggle.id);
        requireSchedule(original && typeof toggle.active==='boolean','Проверьте меню');
        menu={...original,active:toggle.active};
      }
      if (choices!=null) requireSchedule(typeof choices==='object' && !Array.isArray(choices) &&
        Object.values(choices).every(id=>Number.isSafeInteger(id) && id>=0),'Проверьте распределение меню');
      const creating=menu && menu.id==null;
      if (deleteId != null) {
        const index = data.menus.findIndex(entry => entry.id === deleteId);
        requireSchedule(index >= 0, 'Меню не найдено');
        const [plans] = await db.query('SELECT title, settings_json FROM mkt_subscription_plans WHERE tenant_id=? AND store_id=?', [tenant, store]);
        const linked = plans.find(plan => normalizeJsonObject(plan.settings_json).menu_id === deleteId);
        requireSchedule(!linked, 'Сначала измените меню в подписке «' + linked?.title + '»');
        data.menus.splice(index, 1);
      } else if (dayChange) {
        const { menuId, date, items } = dayChange;
        const target = data.menus.find(entry => entry.id === menuId);
        const day = new Date(date);
        requireSchedule(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          && Number.isFinite(day.getTime()) && day.toISOString().slice(0,10) === date, 'Проверьте дату обеда');
        requireSchedule(target?.active && target.mode!=='ration' && target.start <= date && (!target.end || date <= target.end)
          && target.weekdays.includes((day.getUTCDay()+6)%7), 'На эту дату меню не действует');
        validateMealDay({items},true);
        target.dayOverrides ||= {};
        target.dayOverrides[date] = {items,revision:revision+1};
      } else if (menu) {
        validateMenu(menu);
        menu.revision = revision + 1;
        const index = data.menus.findIndex(entry => entry.id === menu.id);
        if (menu.id == null) menu.id = Math.max(Date.now(), ...data.menus.map(entry => entry.id + 1));
        else requireSchedule(index >= 0, 'Меню не найдено');
        if (menu.active) {
          if (!menu.end) requireSchedule(hasDailyMenu([menu],data.timezone),'Основное меню должно действовать ежедневно с сегодняшнего дня или раньше');
          const previous=data.menus.find(m=>m.active && m.id!==menu.id &&
            (m.mode==='ration' || !m.end && (!menu.end || menu.mode==='ration')));
          if (previous) {
            requireSchedule(req.body.replaceId===previous.id,'Подтвердите смену основного меню');
            previous.active=false;
            previous.revision=revision+1;
          }
        }
        delete menu.wins;
        const old=data.menus[index];
        if (menu.active) requireSchedule(!data.menus.some(m=>m.id!==menu.id && m.active &&
          (m.mode==='ration' || menu.mode==='ration')), 'Сначала отключите меню другого типа');
        if (menu.mode==='ration') {
          const tariffs=menu.tariffs || [menu];
          const ids=[...new Set(tariffs.flatMap(t=>t.days.flatMap(d=>d.items.map(i=>i.block_id))))];
          const [links]=ids.length ? await db.query('SELECT block_id,product_id FROM prod_combo_block_products WHERE tenant_id=? AND block_id IN (?)',[tenant,ids]) : [[]];
          const allowed=new Set(links.map(i=>i.block_id+':'+i.product_id));
          const signature=d=>JSON.stringify(d.items.map(i=>[i.block_id,i.product_id]));
          for (const tariff of tariffs) {
            const previous=old?.mode==='ration' && (old.tariffs
              ? old.tariffs.find(t=>t.id===tariff.id)
              : !menu.tariffs || tariff.id===0 ? old : null);
            tariff.days=tariff.days.map((d,i)=>{
              const before=previous?.days?.[i];
              const presets=rationPresets(d,allowed);
              const same=before && signature(before)===signature(d) &&
                require('node:util').isDeepStrictEqual(before.presets || {},JSON.parse(JSON.stringify(presets)));
              requireSchedule(!menu.active || !tariff.active || d.items.every(item=>allowed.has(item.block_id+':'+item.product_id)),
                'Тариф «'+tariff.title+'» содержит удалённое блюдо. Проверьте день '+(i+1));
              return {items:d.items,presets,revision:same ? before.revision : revision+1};
            });
          }
          if (menu.tariffs) {
            const first=tariffs.find(t=>t.active) || tariffs[0];
            menu.days=first.days;
            menu.ration_pricing=first.ration_pricing;
          }
        } else delete menu.tariffs;
        if (old?.wins && menu.end) {
          menu.wins=Object.fromEntries(Object.entries(old.wins).filter(([date])=>
            menu.start<=date && date<=menu.end && menu.weekdays.includes((new Date(date).getUTCDay()+6)%7)));
        }
        // Calendar edits are independent of the repeating menu draft.
        delete menu.dayOverrides;
        if (menu.active && menu.tariffs && old?.active && old.tariffs && !choices) {
          const metadata=({days,revision,tariffs,...fields})=>({
            ...fields,tariffs:tariffs.map(({days,photo_wide,...tariff})=>tariff)
          });
          if (require('node:util').isDeepStrictEqual(metadata(old),metadata(menu))) {
            rationDays=menu.tariffs.filter(t=>t.active).map(t=>({tariffId:t.id,photo_wide:t.photo_wide || null,days:t.days.map(day=>day.revision)}));
          }
        }
        if (menu.mode!=='ration' && data.menus[index]?.dayOverrides) menu.dayOverrides = data.menus[index].dayOverrides;
        if (index < 0) data.menus.push(menu);
        else data.menus[index] = menu;
      } else if (!choices) {
        const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
        requireSchedule(Array.isArray(intervals) && intervals.every(slot => typeof slot?.from === 'string' && typeof slot.to === 'string' && time.test(slot.from) && time.test(slot.to) && slot.from < slot.to), 'Проверьте время начала и окончания');
        intervals.sort((a,b) => a.from.localeCompare(b.from));
        requireSchedule(intervals.every((slot,i) => !i || slot.from >= intervals[i-1].to), 'Интервалы пересекаются');
        if (req.body.deliveryRule !== undefined) {
          requireSchedule(require('../../data/delivery-price-tiers').validRules({subscription:req.body.deliveryRule},'plan'),'Проверьте тариф доставки');
          data.deliveryRule = req.body.deliveryRule;
        }
        data.intervals = intervals;
      }
      if (menu || deleteId!=null || choices) {
        if (!data.menus.some(m=>m.active && m.mode==='ration') && !hasDailyMenu(data.menus,data.timezone)) {
          const [plans]=await db.query('SELECT settings_json FROM mkt_subscription_plans WHERE tenant_id=? AND store_id=? AND is_active=1',[tenant,store]);
          requireSchedule(!plans.some(p=>{
            const settings=normalizeJsonObject(p.settings_json);
            return settings.subscription_mode==='lunch' && settings.menu_id==='active';
          }), 'Для активных подписок необходимо ежедневное бессрочное меню. Включите другое основное меню.');
        }
        const conflicts=allocateMeals(data.menus,choices || {},creating?menu.id:null);
        if (conflicts.length) return res.json({ok:true,conflicts});
      }
      const values = [JSON.stringify(data.menus), JSON.stringify(data.intervals), data.deliveryRule ? JSON.stringify(data.deliveryRule) : null, tenant, store];
      const result=await saveWithEvent(req,deleteId?'menu_deleted':intervals?'intervals_updated':'menu_updated',
        {menu:menu?.title,menu_id:menu?.id || deleteId || dayChange?.menuId,date:dayChange?.date,revision:revision+1,
          enabled:toggle?.active,assigned_dates:choices && Object.keys(choices).length},
        conn=>revision
          ? conn.query('UPDATE mkt_subscription_menus SET menus_json=?, intervals_json=?, delivery_rule=?, revision=revision+1 WHERE tenant_id=? AND store_id=? AND revision=?', [...values, revision])
          : conn.query('INSERT INTO mkt_subscription_menus (menus_json, intervals_json, delivery_rule, tenant_id, store_id) VALUES (?,?,?,?,?)', values));
      if (!result.affectedRows) return conflict();
      data.revision++;
      if (intervals && req.body.deliveryRule !== undefined) {
        ordersEvents.publish(tenant,0,'reference.changed',{names:['delivery-settings'],store_id:store});
        await require('../../services/catalog-sync').recordTenantChange({db,tenantId:tenant,entityType:'checkout_settings',operation:'upsert'});
      }
      ordersEvents.publish(tenant, store, 'subscription.schedule.changed', {revision:data.revision,menu_id:menu?.id || deleteId || dayChange?.menuId,rationDays});
      res.json({ ok: true, data });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') return conflict();
      if (!err.statusCode) console.error('Subscription schedule save failed', err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.statusCode ? err.message : 'Не удалось сохранить расписание' });
    }
  });

  async function checkPlanSource(settings,tenant,store,active) {
    if (settings.subscription_mode==='custom' && settings.category_ids!=null) {
      const ids=settings.category_ids;
      requireSchedule(Array.isArray(ids) && (!active || ids.length) && ids.every(id=>Number.isSafeInteger(id) && id>0),'Выберите категории подписки');
      settings.category_ids=[...new Set(ids)];
    }
    if (settings.subscription_mode!=='ration') return;
    if (settings.ration_days!=null) {
      requireSchedule(Array.isArray(settings.ration_days) && settings.ration_days.length===7,'Заполните неделю рациона');
      const days=settings.ration_days;
      validateRationDays(days,active);
      const ids=[...new Set(days.flatMap(d=>d.items.map(i=>i.block_id)))];
      const [links]=ids.length ? await db.query('SELECT block_id,product_id FROM prod_combo_block_products WHERE tenant_id=? AND block_id IN (?)',[tenant,ids]) : [[]];
      const allowed=new Set(links.map(i=>i.block_id+':'+i.product_id));
      settings.ration_days=days.map(day=>{
        const items=day.items.map(({block_id,product_id})=>{
          requireSchedule(allowed.has(block_id+':'+product_id),'Блюдо удалено из блока рациона');
          return {block_id,product_id};
        });
        return {items,presets:rationPresets(day,allowed)};
      });
      delete settings.tariff_id;
      settings.use_tariff_price=false;
      return;
    }
    const {menus}=await readSchedule(tenant,store);
    const menu=menus.find(m=>m.mode==='ration' && (settings.menu_id==='active'?m.active:m.id===settings.menu_id));
    const tariff=menu?.tariffs?.find(t=>t.id===(settings.tariff_id ?? 0));
    requireSchedule(menu && (!active || menu.active) && (menu.tariffs ? tariff && (!active || tariff.active) : !settings.tariff_id),'Проверьте меню и тариф рациона');
    settings.menu_id=menu.id;
    settings.tariff_id=tariff?.id ?? 0;
    if (settings.use_tariff_price) {
      const rule=(tariff || menu).ration_pricing;
      requireSchedule(rule?.value>0,'У тарифа нет цены');
      if (rule.method==='price') settings.meal_price=rule.value;
      else settings.pricing_mode='menu';
    }
  }

  async function checkedPlan(req, tenant, store) {
    const payload = normalizePlanPayload(req.body);
    const settings = JSON.parse(payload.settings_json);
    const range=(a,b)=>Number.isSafeInteger(a)&&a>0&&Number.isSafeInteger(b)&&b>=a;
    if (settings.subscription_mode==='ration') {
      Object.assign(settings,{menu_id:settings.ration_days ? null : settings.menu_id ?? 'active',pricing_mode:'fixed_meal',day_count_mode:'customer_select',min_days:settings.min_days || 1});
      payload.items_json='[]';
    }
    await checkPlanSource(settings,tenant,store,payload.is_active);
    payload.settings_json=JSON.stringify(settings);
    if (settings.day_count_mode==='customer_select') {
      requireSchedule(range(settings.min_days,settings.max_days ?? settings.min_days),'Проверьте диапазон дней');
      requireSchedule(settings.pricing_mode!=='fixed_plan' && (!settings.special_price || settings.pricing_mode==='fixed_meal'),'Для выбора дней укажите цену обеда или расчёт по меню');
      payload.delivery_count=settings.min_days;
    }
    if (settings.subscription_mode==='custom') {
      if (settings.limit_items===true) {
        requireSchedule(range(settings.min_items,settings.max_items),'Проверьте диапазон товаров');
        payload.items_per_order=settings.max_items;
        payload.item_selection_mode=settings.min_items===settings.max_items?'exact':'up_to';
      }
      payload.items_json='[]';
    }
    if (settings.photos != null) {
      requireSchedule(Array.isArray(settings.photos) && settings.photos.length <= 1 &&
        settings.photos.every(url => typeof url === 'string' && /^(?:\/[^/]|https?:\/\/)/i.test(url)), 'Проверьте фотографии плана');
    }
    if (settings.pricing_mode!=null) {
      requireSchedule(['lunch','ration'].includes(settings.subscription_mode) && ['menu','fixed_meal','fixed_plan'].includes(settings.pricing_mode),'Проверьте способ расчёта');
      settings.special_price=settings.pricing_mode!=='menu';
      if (settings.pricing_mode==='fixed_meal') {
        const cents=Math.round(Number(settings.meal_price)*100);
        requireSchedule(Number.isSafeInteger(cents*payload.delivery_count) && cents>0,'Укажите цену обеда');
        settings.meal_price=cents/100;
        payload.price_total=cents*payload.delivery_count/100;
      } else delete settings.meal_price;
      payload.settings_json=JSON.stringify(settings);
    }
    if (settings.special_price) {
      requireSchedule(settings.subscription_mode !== 'custom' && payload.price_total > 0, 'Укажите спеццену за весь план');
      settings.discount_reward_type = 'none';
      settings.discount_reward_value = 0;
      payload.settings_json = JSON.stringify(settings);
    }
    if (settings.subscription_mode === 'ready') payload.items_per_order = readyPlanSize(payload);
    if (settings.subscription_mode === 'lunch') {
      const { menus,timezone } = await readSchedule(tenant, store);
      if (payload.is_active && settings.menu_id==='active') requireSchedule(hasDailyMenu(menus,timezone),'Включите ежедневное бессрочное меню');
      const selected = menus.filter(menu => menu.mode!=='ration' && (settings.menu_id === 'active' ? menu.active : menu.id === settings.menu_id));
      requireSchedule(selected.length, 'Выберите меню');
      requireSchedule(selected.every(menu => menu.days.every(day => day.items.length)), 'Заполните все дни выбранного меню');
      payload.item_selection_mode = 'exact';
      payload.items_per_order = Math.max(...selected.flatMap(menu => menu.days.map(day => day.items.length)));
      payload.items_json = '[]';
    }
    return payload;
  }

  router.get('/plans', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const [versions]=await db.query('SELECT id,storefront_revision FROM mkt_subscription_plans WHERE tenant_id=? AND store_id=? ORDER BY id',[tenantId,storeId]);
      const [counts]=await db.query("SELECT plan_id,COUNT(*) n FROM mkt_customer_subscriptions WHERE tenant_id=? AND store_id=? AND status IN ('active','paused') GROUP BY plan_id",[tenantId,storeId]);
      const active=new Map(counts.map(row=>[row.plan_id,Number(row.n)]));
      const revision=versions.map(row=>row.id+'-'+row.storefront_revision+'-'+(active.get(row.id)||0)).join(',');
      if (req.query.revision===revision) return res.json({ok:true,unchanged:true});
      const [rows] = await db.query(
        `SELECT id, tenant_id, store_id, title, description, icon_url, theme_color, delivery_count,
                items_per_order, item_selection_mode, delivery_interval_days,
                price_total, bonus_reward_type, bonus_reward_value,
                items_json, settings_json, is_active, sort_order, created_at, updated_at
           FROM mkt_subscription_plans
          WHERE tenant_id = ? AND store_id = ?
          ORDER BY sort_order ASC, id ASC`,
        [tenantId, storeId]
      );
      res.json({ ok: true, revision, data: rows.map(row=>({...mapPlan(row),active_count:active.get(row.id)||0})) });
    } catch (err) {
      console.error('GET /api/admin/subscriptions/plans failed:', err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message || 'SUBSCRIPTION_PLANS_ERROR' });
    }
  });

  router.post('/plans', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const payload = await checkedPlan(req, tenantId, storeId);
      const result=await saveWithEvent(req,'plan_created',{mode:JSON.parse(payload.settings_json).subscription_mode},conn=>conn.query(
        `INSERT INTO mkt_subscription_plans
          (tenant_id, store_id, title, description, icon_url, theme_color, delivery_count, items_per_order, item_selection_mode,
           delivery_interval_days, price_total, bonus_reward_type, bonus_reward_value, items_json, settings_json, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          storeId,
          payload.title,
          payload.description,
          payload.icon_url,
          payload.theme_color,
          payload.delivery_count,
          payload.items_per_order,
          payload.item_selection_mode,
          payload.delivery_interval_days,
          payload.price_total,
          payload.bonus_reward_type,
          payload.bonus_reward_value,
          payload.items_json,
          payload.settings_json,
          payload.is_active,
          payload.sort_order,
        ]
      ),{title:payload.title});
      const plan = await fetchPlan(tenantId, storeId, result.insertId);
      ordersEvents?.publish(tenantId, storeId, 'subscription.storefront.changed', {});
      res.status(201).json({ ok: true, data: plan });
    } catch (err) {
      console.error('POST /api/admin/subscriptions/plans failed:', err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message || 'SUBSCRIPTION_PLAN_CREATE_ERROR' });
    }
  });

  router.put('/plans/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id || 0);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, error: 'INVALID_PLAN_ID' });
      const payload = await checkedPlan(req, tenantId, storeId);
      const result=await saveWithEvent(req,'plan_updated',{mode:JSON.parse(payload.settings_json).subscription_mode},conn=>conn.query(
        `UPDATE mkt_subscription_plans
             SET title = ?, description = ?, icon_url = ?, theme_color = ?, delivery_count = ?, items_per_order = ?,
                item_selection_mode = ?, delivery_interval_days = ?, price_total = ?,
                bonus_reward_type = ?, bonus_reward_value = ?, items_json = ?,
                settings_json = ?, is_active = ?, sort_order = ?, storefront_revision=storefront_revision+1, updated_at = NOW()
          WHERE tenant_id = ? AND store_id = ? AND id = ?`,
        [
          payload.title,
          payload.description,
          payload.icon_url,
          payload.theme_color,
          payload.delivery_count,
          payload.items_per_order,
          payload.item_selection_mode,
          payload.delivery_interval_days,
          payload.price_total,
          payload.bonus_reward_type,
          payload.bonus_reward_value,
          payload.items_json,
          payload.settings_json,
          payload.is_active,
          payload.sort_order,
          tenantId,
          storeId,
          id,
        ]
      ),{id,title:payload.title});
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: 'PLAN_NOT_FOUND' });
      const plan = await fetchPlan(tenantId, storeId, id);
      ordersEvents?.publish(tenantId, storeId, 'subscription.storefront.changed', {});
      res.json({ ok: true, data: plan });
    } catch (err) {
      console.error('PUT /api/admin/subscriptions/plans/:id failed:', err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message || 'SUBSCRIPTION_PLAN_UPDATE_ERROR' });
    }
  });

  function readyPlanSize(plan) {
    const counts = new Map();
    for (const item of normalizeJsonArray(plan.items_json)) {
      const day = Number(item.day_index || item.day || 1);
      requireSchedule(Number.isInteger(day) && day >= 1 && day <= plan.delivery_count, 'Проверьте дни подписки');
      counts.set(day,(counts.get(day) || 0)+1);
    }
    requireSchedule(!plan.is_active || counts.size === plan.delivery_count, 'Добавьте товары во все дни подписки');
    return Math.max(1,...counts.values());
  }

  router.patch('/plans/:id/status', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id || 0);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, error: 'INVALID_PLAN_ID' });
      const isActive = boolFlag(req.body?.is_active, false) ? 1 : 0;
      if (isActive) {
        const plan = await fetchPlan(tenantId,storeId,id);
        if (plan?.settings.subscription_mode==='lunch' && plan.settings.menu_id==='active') {
          const schedule=await readSchedule(helpers.getTenantId(req),helpers.getStoreId(req));
          requireSchedule(hasDailyMenu(schedule.menus,schedule.timezone),'Включите ежедневное бессрочное меню');
        }
        if (plan) await checkPlanSource(plan.settings,tenantId,storeId,true);
        if (plan?.settings.subscription_mode==='ready') readyPlanSize({...plan,is_active:true});
      }
      const result=await saveWithEvent(req,'plan_status_changed',{enabled:!!isActive},conn=>conn.query(
        `UPDATE mkt_subscription_plans
            SET is_active = ?, storefront_revision=storefront_revision+1, updated_at = NOW()
          WHERE tenant_id = ? AND store_id = ? AND id = ?`,
        [isActive, tenantId, storeId, id]
      ),{id});
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: 'PLAN_NOT_FOUND' });
      ordersEvents?.publish(tenantId, storeId, 'subscription.storefront.changed', {});
      res.json({ ok: true, data: await fetchPlan(tenantId, storeId, id) });
    } catch (err) {
      console.error('PATCH /api/admin/subscriptions/plans/:id/status failed:', err);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message || 'SUBSCRIPTION_PLAN_STATUS_ERROR' });
    }
  });

  router.get('/history/events',async(req,res)=>{
    try {
      const before=Number(req.query.before)||Number.MAX_SAFE_INTEGER;
      if (req.query.latest) {
        const [[last]]=await db.query('SELECT MAX(id) latest FROM mkt_subscription_events WHERE tenant_id=? AND store_id=? AND id<?',
          [helpers.getTenantId(req),helpers.getStoreId(req),before]);
        if (String(last.latest || 0)===req.query.latest) return res.json({ok:true,unchanged:true});
      }
      const [rows]=await db.query(`SELECT e.*,c.name customer_name,c.phone customer_phone,c.photo customer_photo,
          COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.settings_json,'$.photos[0]')),'null'),p.icon_url) plan_photo,
          COALESCE(e.plan_title,p.title) title
        FROM mkt_subscription_events e
        LEFT JOIN cust_customers c ON c.tenant_id=e.tenant_id AND c.store_id=e.store_id AND c.id=e.customer_id
        LEFT JOIN mkt_subscription_plans p ON p.tenant_id=e.tenant_id AND p.store_id=e.store_id AND p.id=e.plan_id
        WHERE e.tenant_id=? AND e.store_id=? AND e.id<? ORDER BY e.id DESC LIMIT 101`,
        [helpers.getTenantId(req),helpers.getStoreId(req),before]);
      res.json({ok:true,data:rows.slice(0,100),more:rows.length>100});
    } catch(error) {
      console.error('Subscription journal',error);
      res.status(500).json({ok:false,error:'SUBSCRIPTION_JOURNAL_ERROR'});
    }
  });

  router.get('/history', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const [rows] = await db.query(
        `SELECT s.id, s.tenant_id, s.store_id, s.customer_id, s.plan_id, s.status,
                s.delivery_completed, s.delivery_total, s.starts_at, s.ends_at,
                s.payment_status, s.paid_amount, s.refunded_amount, s.payment_order_id,
                s.price_total, s.items_json, s.created_at, s.updated_at,
                COALESCE(c.name, s.customer_name_snapshot) AS customer_name, c.photo AS customer_photo,
                COALESCE(c.phone, s.customer_phone_snapshot) AS customer_phone,
                COALESCE(p.title, s.plan_title_snapshot) AS plan_title, p.icon_url plan_photo,
                p.description AS plan_description, p.items_json AS plan_items_json,
                p.settings_json AS plan_settings_json,
                nd.next_delivery_at,
                po.total_price AS payment_order_total, po.is_paid AS payment_order_is_paid
           FROM mkt_customer_subscriptions s
           LEFT JOIN cust_customers c
             ON c.tenant_id = s.tenant_id AND c.store_id = s.store_id AND c.id = s.customer_id
           LEFT JOIN mkt_subscription_plans p
             ON p.tenant_id = s.tenant_id AND p.store_id = s.store_id AND p.id = s.plan_id
           LEFT JOIN order_orders po
             ON po.tenant_id = s.tenant_id AND po.store_id = s.store_id AND po.id = s.payment_order_id
           LEFT JOIN (
             SELECT subscription_id, MIN(scheduled_at) AS next_delivery_at
               FROM mkt_subscription_deliveries
              WHERE status IN ('planned', 'order_created') AND scheduled_at IS NOT NULL
              GROUP BY subscription_id
           ) nd ON nd.subscription_id = s.id
          WHERE s.tenant_id = ? AND s.store_id = ?
          ORDER BY s.created_at DESC, s.id DESC
          LIMIT 500`,
        [tenantId, storeId]
      );
      res.json({ ok: true, data: rows.map(mapHistory) });
    } catch (err) {
      console.error('GET /api/admin/subscriptions/history failed:', err);
      res.status(500).json({ ok: false, error: 'SUBSCRIPTION_HISTORY_ERROR' });
    }
  });

  router.get('/history/:id', async (req, res) => {
    try {
      const tenantId = helpers.getTenantId(req);
      const storeId = helpers.getStoreId(req);
      const id = Number(req.params.id || 0);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, error: 'INVALID_SUBSCRIPTION_ID' });
      const [[row]] = await db.query(
        `SELECT s.id, s.tenant_id, s.store_id, s.customer_id, s.plan_id, s.status,
                s.delivery_completed, s.delivery_total, s.starts_at, s.ends_at,
                s.payment_status, s.paid_amount, s.refunded_amount, s.payment_order_id,
                s.price_total, s.items_json, s.created_at, s.updated_at,
                COALESCE(c.name, s.customer_name_snapshot) AS customer_name, c.photo AS customer_photo,
                COALESCE(c.phone, s.customer_phone_snapshot) AS customer_phone,
                COALESCE(p.title, s.plan_title_snapshot) AS plan_title,
                p.description AS plan_description, p.items_json AS plan_items_json,
                p.settings_json AS plan_settings_json,
                nd.next_delivery_at,
                po.total_price AS payment_order_total, po.is_paid AS payment_order_is_paid
           FROM mkt_customer_subscriptions s
           LEFT JOIN cust_customers c
             ON c.tenant_id = s.tenant_id AND c.store_id = s.store_id AND c.id = s.customer_id
           LEFT JOIN mkt_subscription_plans p
             ON p.tenant_id = s.tenant_id AND p.store_id = s.store_id AND p.id = s.plan_id
           LEFT JOIN order_orders po
             ON po.tenant_id = s.tenant_id AND po.store_id = s.store_id AND po.id = s.payment_order_id
           LEFT JOIN (
             SELECT subscription_id, MIN(scheduled_at) AS next_delivery_at
               FROM mkt_subscription_deliveries
              WHERE status IN ('planned', 'order_created') AND scheduled_at IS NOT NULL
              GROUP BY subscription_id
           ) nd ON nd.subscription_id = s.id
          WHERE s.tenant_id = ? AND s.store_id = ? AND s.id = ?
          LIMIT 1`,
        [tenantId, storeId, id]
      );
      if (!row) return res.status(404).json({ ok: false, error: 'SUBSCRIPTION_NOT_FOUND' });
      const [deliveries] = await db.query(
        `SELECT d.id, d.subscription_id, d.sequence_no, d.status, d.scheduled_at, d.completed_at,
                d.order_id, d.created_at, d.updated_at,
                o.total_price AS order_total, o.is_paid AS order_is_paid, o.created_at AS order_created_at,
                os.title AS order_status_title, os.code AS order_status_code
           FROM mkt_subscription_deliveries d
           LEFT JOIN order_orders o
             ON o.tenant_id = ? AND o.store_id = ? AND o.id = d.order_id
           LEFT JOIN order_statuses os
             ON os.tenant_id = o.tenant_id AND os.store_id = o.store_id AND os.id = o.status_id
          WHERE d.subscription_id = ?
          ORDER BY d.sequence_no ASC, d.id ASC`,
        [tenantId, storeId, id]
      );
      res.json({
        ok: true,
        data: {
          subscription: mapHistory(row),
          deliveries: deliveries.map((item) => ({
            ...item,
            id: Number(item.id || 0),
            subscription_id: Number(item.subscription_id || 0),
            sequence_no: Number(item.sequence_no || 0),
            order_id: item.order_id ? Number(item.order_id) : null,
            order_total: Number(item.order_total || 0),
          })),
        },
      });
    } catch (err) {
      console.error('GET /api/admin/subscriptions/history/:id failed:', err);
      res.status(500).json({ ok: false, error: 'SUBSCRIPTION_HISTORY_DETAIL_ERROR' });
    }
  });

  return router;
};

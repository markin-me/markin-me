const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

// Sharp optional mode:
// - enabled by default if package is available
// - can be force-disabled with SHARP_ENABLED=0
const SHARP_ENABLED = process.env.SHARP_ENABLED !== '0';
let sharp = null;
if (SHARP_ENABLED) {
  try {
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    sharp = require('sharp');
  } catch (e) {
    console.error('Не удалось загрузить sharp, отключаем обработку изображений:', e);
    sharp = null;
  }
}

// ------------------------------
// Basic helpers
// ------------------------------
function getTenantId(req) {
  // Приоритет: авторизованный пользователь > заголовок > query > body > дефолт
  if (req.user && req.user.tenantId) {
    return Number(req.user.tenantId);
  }
  const fromHeader = req.headers['x-tenant-id'];
  const fromQuery = req.query.tenant_id;
  const fromBody = req.body && req.body.tenant_id;
  const v = fromHeader ?? fromQuery ?? fromBody ?? 1;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function getStoreId(req) {
  const fromUser = req.user?.store_id ?? req.user?.storeId ?? req.session?.store_id ?? req.session?.storeId;
  const fromHeader = req.headers['x-store-id'];
  const fromQuery = req.query?.store_id;
  const v = fromUser ?? fromHeader ?? fromQuery ?? 1;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function toBool(v, fallback = true) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  const s = String(v).toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function numOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function safeJsonArray(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.filter(Boolean).map(String);
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed.filter(Boolean).map(String);
      return [];
    } catch {
      return [];
    }
  }
  return [];
}

function makeCodeFromTitle(title) {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const suffix = Date.now().toString(36);
  return (base && base.length >= 2 ? base : 'cat') + '-' + suffix;
}

// --- checkout helpers ---
function normalizePhone(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const digits = s.replace(/[^\d]/g, '');
  // РФ к 11 цифрам, если возможно
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return '7' + digits.slice(1);
  }
  return digits;
}

function makePublicId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return crypto.randomBytes(16).toString('hex');
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

const TIMEZONE_OFFSET_ALIAS_MINUTES = Object.freeze({
  UTC: 0,
  GMT: 0,
  'EUROPE/KALININGRAD': 120,
  'EUROPE/MOSCOW': 180,
  'EUROPE/SAMARA': 240,
  'ASIA/YEKATERINBURG': 300,
  'ASIA/OMSK': 360,
  'ASIA/NOVOSIBIRSK': 420,
  'ASIA/BARNAUL': 420,
  'ASIA/KRASNOYARSK': 420,
  'ASIA/IRKUTSK': 480,
  'ASIA/YAKUTSK': 540,
  'ASIA/VLADIVOSTOK': 600,
  'ASIA/MAGADAN': 660,
  'ASIA/KAMCHATKA': 720,
});

function parseTimezoneOffsetToMinutes(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number' && Number.isFinite(v)) {
    return Math.round(v * 60);
  }

  const source = String(v).trim();
  let s = source;
  if (!s) return 0;
  const aliasKey = s.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(TIMEZONE_OFFSET_ALIAS_MINUTES, aliasKey)) {
    return TIMEZONE_OFFSET_ALIAS_MINUTES[aliasKey];
  }

  const namedGmt = aliasKey.match(/^(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/);
  if (namedGmt) {
    const sign = namedGmt[1] === '-' ? -1 : 1;
    const hh = Number(namedGmt[2] || 0);
    const mm = Number(namedGmt[3] || 0);
    if (hh <= 14 && mm <= 59) return sign * (hh * 60 + mm);
  }

  const etcGmt = aliasKey.match(/^ETC\/GMT([+-])(\d{1,2})$/);
  if (etcGmt) {
    // IANA Etc/GMT signs are inverted: Etc/GMT-4 means UTC+4.
    const sign = etcGmt[1] === '-' ? 1 : -1;
    const hh = Number(etcGmt[2] || 0);
    if (hh <= 14) return sign * hh * 60;
  }

  if (/^utc/i.test(s)) s = s.slice(3).trim();
  if (!s) return 0;
  if (s === 'Z') return 0;

  const direct = Number(s);
  if (Number.isFinite(direct)) {
    return Math.round(direct * 60);
  }

  const m = s.match(/^([+-]?)(\d{1,2})(?::?(\d{2}))?$/);
  if (!m) return 0;

  const sign = m[1] === '-' ? -1 : 1;
  const hh = Number(m[2] || 0);
  const mm = Number(m[3] || 0);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
  if (hh > 14 || mm > 59) return 0;

  return sign * (hh * 60 + mm);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function parseUtcDateTimeInput(value) {
  if (value === undefined || value === null || value === '') return null;

  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) return null;
    return ms;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  const s = String(value).trim();
  if (!s) return null;

  const sqlMatch = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T])(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/
  );
  if (sqlMatch) {
    const yyyy = Number(sqlMatch[1]);
    const mm = Number(sqlMatch[2]);
    const dd = Number(sqlMatch[3]);
    const hh = Number(sqlMatch[4]);
    const mi = Number(sqlMatch[5]);
    const ss = Number(sqlMatch[6]);
    return Date.UTC(yyyy, mm - 1, dd, hh, mi, ss);
  }

  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return ms;
}

function formatUtcDateTime(value = Date.now()) {
  const ms = parseUtcDateTimeInput(value);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return (
    d.getUTCFullYear() +
    '-' +
    pad2(d.getUTCMonth() + 1) +
    '-' +
    pad2(d.getUTCDate()) +
    ' ' +
    pad2(d.getUTCHours()) +
    ':' +
    pad2(d.getUTCMinutes()) +
    ':' +
    pad2(d.getUTCSeconds())
  );
}

function utcToStoreDateTime(utcValue, timezone) {
  const utcMs = parseUtcDateTimeInput(utcValue);
  if (!Number.isFinite(utcMs)) {
    if (utcValue === undefined || utcValue === null) return null;
    return String(utcValue);
  }
  const offsetMinutes = parseTimezoneOffsetToMinutes(timezone);
  const shifted = utcMs + offsetMinutes * 60 * 1000;
  return formatUtcDateTime(shifted);
}

// ------------------------------
// DB helpers (need db)
// ------------------------------
async function getIdByCode(db, tenantId, table, code) {
  const [rows] = await db.query(
    `SELECT id FROM ${table} WHERE tenant_id=? AND code=? AND is_active=1 LIMIT 1`,
    [tenantId, code]
  );
  return rows.length ? Number(rows[0].id) : null;
}

async function nextSortOrderForCategory(db, tenantId, categoryId, step = 10) {
  const [rows] = await db.query(
    'SELECT COALESCE(MAX(sort_order), 0) AS m FROM prod_product_categories WHERE tenant_id=? AND category_id=?',
    [tenantId, categoryId]
  );
  return Number(rows?.[0]?.m || 0) + step;
}

async function nextSortOrderForCategories(db, tenantId, step = 10, parentId = null) {
  const hasParent = Number.isFinite(Number(parentId)) && Number(parentId) > 0;
  const [rows] = await db.query(
    `SELECT COALESCE(MAX(sort_order), 0) AS m
     FROM prod_categories
     WHERE tenant_id=? AND ${hasParent ? 'parent_id=?' : 'parent_id IS NULL'}`,
    hasParent ? [tenantId, Number(parentId)] : [tenantId]
  );
  return Number(rows?.[0]?.m || 0) + step;
}

/**
 * Seed категорий по умолчанию для tenant:
 * - all (Все товары)
 * - burgers (Бургеры)
 * - drinks (Напитки)
 */
async function ensureDefaultCategories(db, tenantId) {
  const [rows] = await db.query(
    'SELECT * FROM prod_categories WHERE tenant_id=? ORDER BY sort_order, id',
    [tenantId]
  );

  const byCode = new Map(rows.map(r => [r.code, r]));
  const missing = [];

  if (!byCode.has('all')) missing.push(['all', 'Все товары', null, 1, 1, 0]);
  if (!byCode.has('burgers')) missing.push(['burgers', 'Бургеры', null, 1, 1, 10]);
  if (!byCode.has('drinks')) missing.push(['drinks', 'Напитки', null, 1, 1, 20]);

  if (missing.length) {
    for (const [code, title, icon, site_visibility, is_active, sort_order] of missing) {
      await db.query(
        'INSERT INTO prod_categories (tenant_id, code, title, icon, site_visibility, is_active, sort_order) VALUES (?,?,?,?,?,?,?)',
        [tenantId, code, title, icon, site_visibility, is_active, sort_order]
      );
    }
  }

  const [rows2] = await db.query(
    'SELECT * FROM prod_categories WHERE tenant_id=? ORDER BY sort_order, id',
    [tenantId]
  );
  return rows2;
}

async function getAllCategoryId(db, tenantId) {
  const [rows] = await db.query(
    'SELECT id FROM prod_categories WHERE tenant_id=? AND code=? LIMIT 1',
    [tenantId, 'all']
  );
  if (rows.length) return rows[0].id;

  await ensureDefaultCategories(db, tenantId);

  const [rows2] = await db.query(
    'SELECT id FROM prod_categories WHERE tenant_id=? AND code=? LIMIT 1',
    [tenantId, 'all']
  );
  return rows2.length ? rows2[0].id : null;
}

/**
 * Проставляет категории товару. "all" держим всегда.
 */
async function setProductCategories(db, tenantId, productId, categoryIds, context = {}) {
  const allCategoryId = Object.prototype.hasOwnProperty.call(context, 'allCategoryId') ? context.allCategoryId : await getAllCategoryId(db, tenantId);

  const normalized = Array.from(
    new Set(
      (Array.isArray(categoryIds) ? categoryIds : [])
        .map(x => Number(x))
        .filter(x => Number.isFinite(x))
    )
  );

  const finalIds = allCategoryId
    ? Array.from(new Set([allCategoryId, ...normalized]))
    : normalized;

  const [existing] = context.existingCategoryIds ? [context.existingCategoryIds.map(category_id => ({ category_id }))] : await db.query(
    'SELECT category_id FROM prod_product_categories WHERE tenant_id=? AND product_id=?',
    [tenantId, productId]
  );
  const existingIds = new Set(existing.map(r => Number(r.category_id)));

  const toDelete = Array.from(existingIds).filter(id => !finalIds.includes(id));
  const toInsert = finalIds.filter(id => !existingIds.has(id));

  if (toDelete.length) {
    if (context.mutations) context.mutations.deletions.push({ productId, categoryIds: toDelete });
    else await db.query(
      `DELETE FROM prod_product_categories
       WHERE tenant_id=? AND product_id=? AND category_id IN (${toDelete.map(() => '?').join(',')})`,
      [tenantId, productId, ...toDelete]
    );
  }

  for (const cid of toInsert) {
    const sort = context.nextSortOrders ? context.nextSortOrders.get(cid) ?? 10 : await nextSortOrderForCategory(db, tenantId, cid, 10);
    if (context.nextSortOrders) context.nextSortOrders.set(cid, sort + 10);
    if (context.mutations) context.mutations.insertions.push([tenantId, productId, cid, sort]);
    else await db.query(
      `INSERT INTO prod_product_categories (tenant_id, product_id, category_id, sort_order)
       VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE sort_order=sort_order`,
      [tenantId, productId, cid, sort]
    );
  }

  return finalIds;
}

async function resolveCategoryIdFromQuery(db, tenantId, req) {
  const code = strOrNull(req.query.category_code);
  if (code) {
    const [r] = await db.query(
      'SELECT id FROM prod_categories WHERE tenant_id=? AND code=? LIMIT 1',
      [tenantId, code]
    );
    if (r.length) return Number(r[0].id);
  }

  const byId = Number(req.query.category_id);
  if (Number.isFinite(byId) && byId > 0) return byId;

  return await getAllCategoryId(db, tenantId);
}

// ------------------------------
// Image helpers (WebP variants)
// ------------------------------

/**
 * Гарантирует наличие WebP-варианта для исходного изображения.
 * Оригинал остаётся нетронутым (используется как fallback).
 *
 * @param {string} originalPath - абсолютный путь к исходному файлу (jpg/png/webp/gif)
 * @param {object} opts
 * @param {number} [opts.quality=82]
 * @returns {Promise<string|null>} абсолютный путь к .webp файлу или null при ошибке
 */
async function ensureWebpVariant(originalPath, opts = {}) {
  const quality = Number.isFinite(opts.quality) ? opts.quality : 82;
  const width = Number.isFinite(opts.width) ? opts.width : null;
  const aggressive = opts.aggressive === true;
  const forceUnique = opts.forceUnique === true;
  const aggressiveQuality = Math.max(1, Math.min(quality, Math.round(quality * 0.6)));
  const webpOptions = aggressive
    ? {
        quality: aggressiveQuality,
        alphaQuality: 50,
        effort: 6,
        smartSubsample: true,
        nearLossless: false,
        preset: "photo",
        minSize: true,
        mixed: true,
      }
    : { quality };
  try {
    if (!sharp) {
      // Обработка изображений отключена – возвращаем оригинал как есть.
      return originalPath;
    }

    const ext = (path.extname(originalPath) || '').toLowerCase();

    // WebP на входе — пережимаем с нужным качеством (на месте)
    if (ext === '.webp') {
      if (opts.recompress) {
        const pipeline = sharp(originalPath);
        if (opts.autoRotate === true) pipeline.rotate();
        if (width && width > 0) {
          pipeline.resize({ width, withoutEnlargement: true });
        }
        const outBuffer = await pipeline.webp(webpOptions).toBuffer();
        const dir = path.dirname(originalPath);
        const base = path.basename(originalPath, '.webp');
        const outName = `${base}-${crypto.randomBytes(4).toString('hex')}.webp`;
        const outPath = path.join(dir, outName);
        fs.writeFileSync(outPath, outBuffer);
        return outPath;
      }
      return originalPath;
    }

    const dir = path.dirname(originalPath);
    const base = path.basename(originalPath, ext);
    const webpPath = path.join(dir, `${base}.webp`);
    const uniqueWebpPath = path.join(dir, `${base}-${crypto.randomBytes(4).toString('hex')}.webp`);

    if (!forceUnique) {
      // Если WebP уже есть и не старше оригинала — оставляем как есть
      try {
        const [srcStat, webpStat] = [fs.statSync(originalPath), fs.statSync(webpPath)];
        if (webpStat.mtimeMs >= srcStat.mtimeMs) {
          return webpPath;
        }
      } catch {
        // Одного из файлов может не быть — просто продолжаем
      }
    }

    const pipeline = sharp(originalPath);
    if (opts.autoRotate === true) pipeline.rotate();
    if (width && width > 0) {
      pipeline.resize({ width, withoutEnlargement: true });
    }
    await pipeline.webp(webpOptions).toFile(forceUnique ? uniqueWebpPath : webpPath);

    return forceUnique ? uniqueWebpPath : webpPath;
  } catch (err) {
    console.error('ensureWebpVariant error for', originalPath, err);
    return null;
  }
}

/**
 * Создаёт уменьшенный WebP-вариант изображения (thumbnail).
 *
 * @param {string} originalPath - абсолютный путь к исходному файлу (желательно .webp)
 * @param {object} opts
 * @param {number} [opts.width=480]
 * @param {number} [opts.quality=72]
 * @param {string} [opts.suffix='-thumb']
 * @returns {Promise<string|null>} абсолютный путь к thumb-файлу или null при ошибке
 */
async function ensureThumbVariant(originalPath, opts = {}) {
  const width = Number.isFinite(opts.width) ? opts.width : 480;
  const quality = Number.isFinite(opts.quality) ? opts.quality : 72;
  const suffix = typeof opts.suffix === 'string' && opts.suffix ? opts.suffix : '-thumb';
  try {
    if (!sharp) {
      // Обработка изображений отключена – пропускаем генерацию превью.
      return null;
    }

    const ext = (path.extname(originalPath) || '').toLowerCase();
    const dir = path.dirname(originalPath);
    const base = path.basename(originalPath, ext || '');
    const thumbPath = path.join(dir, `${base}${suffix}.webp`);

    try {
      const [srcStat, thumbStat] = [fs.statSync(originalPath), fs.statSync(thumbPath)];
      if (thumbStat.mtimeMs >= srcStat.mtimeMs) {
        return thumbPath;
      }
    } catch {
      // если файла нет — создаём
    }

    await sharp(originalPath)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality })
      .toFile(thumbPath);

    return thumbPath;
  } catch (err) {
    console.error('ensureThumbVariant error for', originalPath, err);
    return null;
  }
}

function thumbUrlFromImageUrl(url, opts = {}) {
  if (!url || typeof url !== 'string') return null;
  if (/^(https?:)?\/\//i.test(url) || url.startsWith('data:')) return null;
  if (!url.startsWith('/static/')) return null;

  const suffix = typeof opts.suffix === 'string' && opts.suffix ? opts.suffix : '-thumb';
  const parts = url.split('?');
  const base = parts[0];
  if (!/\.webp$/i.test(base)) return null;
  const thumb = base.replace(/\.webp$/i, `${suffix}.webp`);
  return parts.length > 1 ? `${thumb}?${parts.slice(1).join('?')}` : thumb;
}

function getThumbUrlIfExists(url, opts = {}) {
  const thumbUrl = thumbUrlFromImageUrl(url, opts);
  if (!thumbUrl) return null;
  try {
    const cleanUrl = thumbUrl.split('?')[0];
    const relativePath = cleanUrl.replace(/^\/static\//, '');
    const filePath = path.join(__dirname, '..', 'static', relativePath);
    if (fs.existsSync(filePath)) return thumbUrl;
  } catch {
    // ignore
  }
  return null;
}

const siteMenuPaths = {
  catalog: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  categories: 'M4 5h1M4 12h1M4 19h1M10 5h11M10 12h11M10 19h11',
  'my-subscription': 'M2 6l5 4 5-7 5 7 5-4-3 13H5L2 6z',
  profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
  'important-messages': 'M12 2v2M5 11a7 7 0 0 1 14 0c0 3 1 5 2 6H3c1-1 2-3 2-6M10 20a2.3 2.3 0 0 0 4 0',
  support: 'M3 14v-3a9 9 0 0 1 18 0v6q0 4-5 4h-4M3 11h4v6H4q-1 0-1-1zM21 11h-4v6h4',
  'my-orders': 'M5 22V3l3 2 4-2 4 2 3-2v19l-3-2-4 2-4-2zM9 10h6M9 15h4',
  favorites: 'M12 21 4 13C-2 6 7 0 12 7 17 0 26 6 20 13Z',
  benefits: 'M3 4h9l10 10-8 8L3 11zM8 8h.1',
  promocodes: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 6v2m0 3v2m0 3v2',
  discounts: 'M4 20 20 4M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  gifts: 'M2 8h20v4H2zM4 12v9h16v-9M12 21V8C2 8 5-4 12 8c7-12 10 0 0 0',
  addresses: 'M12 22S4 15 4 10a8 8 0 0 1 16 0q0 5-8 12zM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  'bought-before': 'M4 7h16l1 14H3zM8 10V6a4 4 0 0 1 8 0v4',
  tasks: 'M2 5l2 2 4-4M2 12l2 2 4-4M2 19l2 2 4-4M12 5h9M12 12h9M12 19h9',
  'product-rating': 'M12 2l3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1z',
};

function upgradeSiteMenuHome(byKey) {
  const benefits = byKey.get('benefits');
  if (String(benefits?.title || '').trim().toLowerCase() === 'выгоды') {
    byKey.set('benefits', { ...benefits, title: 'Промокоды' });
  }
  const catalog = byKey.get('catalog');
  const categories = byKey.get('categories');
  if (catalog?.home_layout_version !== 2 && catalog?.show_home === true && catalog.home_order === 1
    && categories?.show_home === false && categories.home_order === 16) {
    byKey.set('catalog', { ...catalog, show_home: false, home_order: 15 });
    byKey.set('categories', { ...categories, show_home: true, home_order: 1 });
  }
  if (byKey.has('my-subscription')) return;
  const position = (byKey.get('categories')?.home_order || 1) + 1;
  for (const [key, item] of byKey) {
    if (item.home_order >= position && item.home_order < 99) {
      byKey.set(key, { ...item, home_order: item.home_order + 1 });
    }
  }
  byKey.set('my-subscription', { home_order: Math.min(position, 99) });
}

function siteMenuPlacement(item, defaults) {
  const home = ['categories', 'my-subscription', 'my-orders', 'benefits', 'favorites'].indexOf(defaults.key);
  const order = (value, initial) => Number.isInteger(value) && value > 0 && value <= 99 ? value : initial;
  return {
    ...(defaults.key === 'catalog' ? { home_layout_version: 2 } : {}),
    show_home: toBool(item.show_home, home >= 0),
    show_profile: toBool(item.show_profile, !['catalog', 'categories', 'profile', 'important-messages', 'promocodes', 'discounts', 'gifts'].includes(defaults.key)),
    home_order: order(item.home_order, home >= 0 ? home + 1 : defaults.sort_order + 5),
    profile_order: order(item.profile_order, defaults.sort_order + 1),
  };
}

module.exports = {
  siteMenuPaths,
  siteMenuPlacement,
  upgradeSiteMenuHome,
  getTenantId,
  getStoreId,
  toBool,
  numOrNull,
  strOrNull,
  safeJsonArray,
  makeCodeFromTitle,
  normalizePhone,
  makePublicId,
  ensureDir,
  parseTimezoneOffsetToMinutes,
  formatUtcDateTime,
  utcToStoreDateTime,

  getIdByCode,
  nextSortOrderForCategory,
  nextSortOrderForCategories,
  ensureDefaultCategories,
  getAllCategoryId,
  setProductCategories,
  resolveCategoryIdFromQuery,

  ensureWebpVariant,
  ensureThumbVariant,
  thumbUrlFromImageUrl,
  getThumbUrlIfExists,
};

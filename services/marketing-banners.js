'use strict';

const decode = value => typeof value === 'string' ? JSON.parse(value) : value;
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const positiveId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const engagementDefaults = { showViews:true, showLikes:true, showDislikes:true, showReactionCounts:true };
function normalizeEngagement(value = {}) {
  const displaySeconds=Number(value?.displaySeconds ?? 5);
  if(!Number.isInteger(displaySeconds) || displaySeconds<0 || displaySeconds>3600)fail('INVALID_BANNER_DISPLAY_SECONDS');
  return {...Object.fromEntries(Object.entries(engagementDefaults).map(([key, fallback]) => [key, value?.[key] == null ? fallback : value[key] === true])),displaySeconds};
}
function imageUrl(value) {
  const url = String(value || '');
  if (url && (!/^\/(?:static\/)?uploads\/[a-zA-Z0-9_./%-]+$/.test(url) || url.includes('..') || url.length > 1000)) fail('INVALID_BANNER_IMAGE');
  return url;
}
function normalizeAction(input = {}) {
  const type = input.type || 'none';
  if (!['none','link','category','categories','collection','subscription','product','campaign'].includes(type)) fail('INVALID_BANNER_ACTION');
  const action = { type };
  if(type==='product' && input.entityType==='combo')action.entityType='combo';
  if (type === 'link') {
    try { const url = new URL(input.url); if (!['http:','https:'].includes(url.protocol)) fail('INVALID_BANNER_LINK'); action.url = url.href; }
    catch (_) { fail('INVALID_BANNER_LINK'); }
  }
  if (['category','product','campaign'].includes(type)) { action.id = positiveId(input.id); if (!action.id) fail('INVALID_BANNER_TARGET'); }
  if(type==='product' && input.configuration!=null){
    if(typeof input.configuration!=='object' || Array.isArray(input.configuration) || JSON.stringify(input.configuration).length>128000)fail('INVALID_PRODUCT_CONFIGURATION');
    action.configuration=JSON.parse(JSON.stringify(input.configuration));
  }
  if (type === 'collection' || type === 'categories') {
    action.ids = [...new Set((Array.isArray(input.ids) ? input.ids : []).map(positiveId))];
    if (!action.ids.length || action.ids.length > 100 || action.ids.includes(null)) fail('INVALID_BANNER_COLLECTION');
  }
  return action;
}
function normalizeSlides(items) {
  if (!Array.isArray(items) || items.length > 100) fail('INVALID_BANNER_SLIDES');
  return items.map((slide, index) => ({
    id: String(slide.id || index).slice(0,80), image_url: imageUrl(slide.image_url),
    description: String(slide.description || '').slice(0,1000), button_text: String(slide.button_text || '').slice(0,120),
    button_color: /^#[0-9a-f]{6}$/i.test(slide.button_color) ? slide.button_color : '#ff6b00',
    button_text_color: /^#[0-9a-f]{6}$/i.test(slide.button_text_color) ? slide.button_text_color : '#ffffff',
    duration_seconds: Math.min(60,Math.max(1,Number(slide.duration_seconds) || 5)),
    show_description: slide.show_description !== false, show_button: slide.show_button !== false, show_shadow: slide.show_shadow !== false,
    event_enabled: slide.show_button !== false, event_type: slide.event_type || 'none', event_url: String(slide.event_url || '').slice(0,1000),
    action: normalizeAction(slide.action || (slide.show_button !== false && slide.event_type === 'link' ? {type:'link',url:slide.event_url} : {})),
  }));
}

function normalizeBanner(item) {
  if (!item || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id || '')) fail('INVALID_BANNER_ID');
  if(item.source)item={...item,description:'',contentImage:'',slides:[],button:{enabled:true,action:{type:'none'}}};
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
  if(item.contentType && !['photo','stories','catalog','subscription','campaign'].includes(item.contentType))fail('INVALID_BANNER_CONTENT_TYPE');
  if(item.contentType==='catalog' && !['product','categories'].includes(item.button?.action?.type))fail('INVALID_BANNER_TARGET');
  if(['subscription','campaign'].includes(item.contentType) && !item.source)fail('BANNER_SOURCE_REQUIRED');
  return {
    id: item.id, type: 'hero', title: text(item.title, 150), description: text(item.description, 2000),
    engagement: item.engagement == null ? null : normalizeEngagement(item.engagement),
    createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now(),
    aspectRatio: '16:9', showTitleOnCard: item.showTitleOnCard === true,
    titlePosition: item.titlePosition === 'bottom' ? 'bottom' : 'top',
    titleColor: color(item.titleColor, '#1f2937'), titleBackgroundEnabled: item.titleBackgroundEnabled !== false,
    titleBackgroundColor: color(item.titleBackgroundColor, '#ffffff'), titleBackgroundOpacity: opacity,
    photos, photoSizes: Object.fromEntries(photos.map(url => [url, Math.max(0, Number(item.photoSizes?.[url]) || 0)])),
    stretchPhoto: item.stretchPhoto === true,
    contentType: ['photo','stories','catalog','subscription','campaign'].includes(item.contentType) ? item.contentType : 'photo',
    source: item.source && ['subscription','subscription_stories','campaign'].includes(item.source.type) && positiveId(item.source.id)
      ? { type:item.source.type,id:positiveId(item.source.id) } : null,
    previewMode: item.previewMode === 'source' ? 'source' : 'image',
    previewPhoto: imageUrl(item.previewPhoto ?? photos[0]), contentImage: imageUrl(item.contentImage ?? photos[0]),
    contentImageOriginal:item.source?'':imageUrl(item.contentImageOriginal),
    slides: normalizeSlides(item.slides || []),
    button: { enabled:item.button?.enabled == null ? Boolean(item.source) : item.button.enabled === true, text:String(item.button?.text || '').slice(0,120),
      color:color(item.button?.color,'#ff6b00'), textColor:color(item.button?.textColor,'#ffffff'),
      action:normalizeAction(item.button?.action) },
  };
}

async function readBanners(db, tenantId, storeId, { publicRead = false, customerId = 0 } = {}) {
  const conn = typeof db.getConnection === 'function' ? await db.getConnection() : db;
  const managed = conn !== db;
  try {
    if (managed) await conn.beginTransaction();
    const [[settings]] = await conn.query('SELECT * FROM mkt_banner_settings WHERE tenant_id=? AND store_id=?', [tenantId,storeId]);
    const [[sub]] = await conn.query('SELECT * FROM mkt_subscription_storefront_settings WHERE tenant_id=? AND store_id=?', [tenantId,storeId]);
    const [rows] = await conn.query('SELECT * FROM mkt_banners WHERE tenant_id=? AND store_id=?', [tenantId,storeId]);
    const drafts = [],archive=[];
    for (const row of rows) {
      if(row.archived_at){if(!publicRead)archive.push({...decode(row.archive_json),archivedAt:row.archived_at});continue;}
      const banner = normalizeBanner({...decode(row.content_json), source:row.source_type ? {type:row.source_type,id:Number(row.source_id)} : null});
      banner.available = true;
      if (row.source_type === 'subscription' || row.source_type === 'subscription_stories') {
        const flag = row.source_type === 'subscription' ? 'use_as_banner' : 'stories_use_as_banner';
        if (!sub || Number(sub.id) !== Number(row.source_id) || Number(sub[flag]) !== 1) continue;
        const slides = decode(sub.info_slides_json) || [];
        banner.sourceData = { title:sub.title, description:sub.description, image_url:sub.image_url,
          background_color:sub.background_color,title_font_size:sub.title_font_size,title_color:sub.title_color,
          description_font_size:sub.description_font_size,description_color:sub.description_color,
          button_text:sub.button_text,button_color:sub.button_color,button_icon_url:sub.button_icon_url,
          faq_title:sub.faq_title,faq_items:decode(sub.faq_items_json) || [], info_slides:slides };
        banner.contentType = row.source_type === 'subscription' ? 'subscription' : 'stories';
        banner.resolvedSlides = slides;
      } else if (row.source_type === 'campaign') {
        const [[message]] = await conn.query(`SELECT m.*,t.important_messages_enabled,t.is_active AS tenant_active,
          EXISTS(SELECT 1 FROM mkt_important_message_recipients r WHERE r.tenant_id=m.tenant_id AND r.store_id=m.store_id AND r.message_id=m.id AND r.customer_id=?) AS audience_match
          FROM mkt_important_messages m JOIN ten_tenants t ON t.id=m.tenant_id
          WHERE m.tenant_id=? AND m.store_id=? AND m.id=?`, [customerId,tenantId,storeId,row.source_id]);
        if (!message || Number(message.use_as_banner) !== 1) continue;
        const visible = Number(message.tenant_active) === 1 && Number(message.important_messages_enabled) !== 0
          && Number(message.is_published) === 1 && Number(message.is_hidden) === 0 && !message.archived_at;
        banner.available = visible && (!publicRead || message.recipient_mode === 'all' || (customerId > 0 && Number(message.audience_match) === 1));
        if (publicRead && !banner.available) continue;
        banner.contentType = 'campaign';
        banner.audience = { mode:message.recipient_mode, messageId:Number(message.id) };
        banner.sourceData = { id:Number(message.id),title:message.title,description:message.body,image_url:message.image_url,
          action_type:message.action_type,product_id:message.product_id,link_url:message.link_url };
        if (message.action_type === 'product_collection') {
          const [products] = await conn.query('SELECT product_id FROM mkt_important_message_products WHERE tenant_id=? AND store_id=? AND message_id=? ORDER BY sort_order,id', [tenantId,storeId,message.id]);
          banner.sourceData.product_ids = products.map(item => Number(item.product_id));
        }
      }
      if(banner.source)banner.description=banner.sourceData?.description || '';
      drafts.push(banner);
    }
    const known = new Set(drafts.map(banner => banner.id));
    const data = { tenant_id:Number(tenantId),store_id:Number(storeId),initialized:Boolean(settings),
      legacyImported:Number(settings?.legacy_imported) === 1,revision:String(settings?.revision || '0'),
      enabled:Number(settings?.enabled) === 1,drafts,archive,
      engagement:normalizeEngagement(decode(settings?.engagement_json) || {}),
      placements:{hero:(decode(settings?.placements_json) || []).filter(id => known.has(id))} };
    if (managed) await conn.commit();
    return data;
  } catch(error) { if (managed) await conn.rollback(); throw error; }
  finally { if (managed) conn.release(); }
}

async function syncSourceBanner(conn, tenantId, storeId, sourceType, sourceId, enabled, title) {
  await conn.query(`INSERT IGNORE INTO mkt_banner_settings (tenant_id,store_id,placements_json) VALUES (?,?,'[]')`, [tenantId,storeId]);
  const [[settings]] = await conn.query('SELECT placements_json FROM mkt_banner_settings WHERE tenant_id=? AND store_id=? FOR UPDATE',[tenantId,storeId]);
  const [[existing]] = await conn.query('SELECT banner_id,archived_at FROM mkt_banners WHERE tenant_id=? AND store_id=? AND source_type=? AND source_id=?', [tenantId,storeId,sourceType,sourceId]);
  if(enabled && existing?.archived_at)fail('BANNER_SOURCE_ARCHIVED',409);
  const bannerId = existing?.banner_id || (sourceType === 'subscription' ? 'subscription' : sourceType + '_' + sourceId);
  if (enabled && !existing) {
    const content = normalizeBanner({id:bannerId,title,aspectRatio:'16:9',createdAt:Date.now(),previewMode:'source',
      contentType:sourceType === 'subscription_stories' ? 'stories' : sourceType,source:{type:sourceType,id:sourceId}});
    await conn.query('INSERT INTO mkt_banners (tenant_id,store_id,banner_id,source_type,source_id,content_json) VALUES (?,?,?,?,?,?)', [tenantId,storeId,bannerId,sourceType,sourceId,JSON.stringify(content)]);
  }
  const placements = decode(settings.placements_json) || [];
  await conn.query('UPDATE mkt_banner_settings SET revision=revision+1,placements_json=? WHERE tenant_id=? AND store_id=?', [JSON.stringify(enabled ? placements : placements.filter(id => id !== bannerId)),tenantId,storeId]);
  await publishPreparedBanners(conn,tenantId,storeId);
}

async function archiveBannerRow(conn,tenantId,storeId,row,banner){
  await conn.query('UPDATE mkt_banners SET archived_at=NOW(),archive_json=? WHERE tenant_id=? AND store_id=? AND banner_id=?',[JSON.stringify(banner),tenantId,storeId,row.banner_id]);
  if(row.source_type==='campaign')await conn.query('UPDATE mkt_important_messages SET use_as_banner=0 WHERE tenant_id=? AND store_id=? AND id=?',[tenantId,storeId,row.source_id]);
  else if(row.source_type)await conn.query(`UPDATE mkt_subscription_storefront_settings SET ${row.source_type==='subscription'?'use_as_banner':'stories_use_as_banner'}=0 WHERE tenant_id=? AND store_id=? AND id=?`,[tenantId,storeId,row.source_id]);
}

async function saveBanners(db, tenantId, storeId, body, authorize) {
  if (!Array.isArray(body.drafts) || body.drafts.length > 200 || !Array.isArray(body.placements?.hero)
      || !/^\d+$/.test(String(body.revision))) fail('INVALID_BANNERS');
  const drafts = body.drafts.map(normalizeBanner);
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
    const [existing] = await conn.query('SELECT * FROM mkt_banners WHERE tenant_id=? AND store_id=?', [tenantId, storeId]);
    const activeSnapshot=await readBanners(conn,tenantId,storeId);
    const visible = new Set(activeSnapshot.drafts.map(item => item.id));
    if(drafts.some(item=>existing.some(row=>row.banner_id===item.id && row.archived_at)))fail('BANNER_ARCHIVED',409);
    if (authorize) await authorize({ create: drafts.some(item => !existing.some(row => row.banner_id === item.id)),
      delete: existing.some(row => visible.has(row.banner_id) && !ids.has(row.banner_id)) });
    if (placements.some(id => !ids.has(id))) fail('UNKNOWN_BANNER_PLACEMENT');
    for (const row of existing) if (!ids.has(row.banner_id) && visible.has(row.banner_id)) {
      await archiveBannerRow(conn,tenantId,storeId,row,activeSnapshot.drafts.find(item=>item.id===row.banner_id));
    }
    const existingById = new Map(existing.map(row => [row.banner_id, {...decode(row.content_json),source:row.source_type ? {type:row.source_type,id:Number(row.source_id)} : null}]));
    for (const banner of drafts) {
      const previous = existingById.get(banner.id);
      if (JSON.stringify(previous?.source || null) !== JSON.stringify(banner.source)) fail('BANNER_SOURCE_CANNOT_BE_CHANGED');
      if (banner.source && !visible.has(banner.id)) fail('BANNER_SOURCE_UNAVAILABLE',409);
      const actions = [banner.button.action,...banner.slides.map(slide => slide.action)];
      for (const action of actions) {
        const table = ['category','categories'].includes(action.type) ? 'prod_categories' : action.type==='product' && action.entityType==='combo' ? 'prod_combos' : ['collection','product'].includes(action.type) ? 'prod_products' : null;
        if (!table) continue;
        const targets = ['collection','categories'].includes(action.type) ? action.ids : [action.id];
        const [matched] = await conn.query(`SELECT id FROM ${table} WHERE tenant_id=? AND id IN (?)`,[tenantId,targets]);
        if (matched.length !== targets.length) fail('BANNER_TARGET_UNAVAILABLE');
        if(action.type==='product' && action.entityType!=='combo' && action.configuration)action.configuration=await require('../api/helpers/orderOnlinePricing').normalizeProductConfiguration(conn,tenantId,action.id,action.configuration);
      }
      if (previous && JSON.stringify(normalizeBanner(previous)) === JSON.stringify(banner)) continue;
      await conn.query(
        `INSERT INTO mkt_banners (tenant_id,store_id,banner_id,content_json) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE content_json=VALUES(content_json)`,
        [tenantId, storeId, banner.id, JSON.stringify(banner)]);
    }
    await conn.query(`UPDATE mkt_banner_settings SET enabled=?,placements_json=?,revision=revision+1,legacy_imported=1 WHERE tenant_id=? AND store_id=?`,
      [body.enabled === true ? 1 : 0, JSON.stringify(placements), tenantId, storeId]);
    snapshot = await readBanners(conn, tenantId, storeId);
    if (body.engagement != null) {
      snapshot.engagement = normalizeEngagement(body.engagement);
      await conn.query('UPDATE mkt_banner_settings SET engagement_json=? WHERE tenant_id=? AND store_id=?', [JSON.stringify(snapshot.engagement),tenantId,storeId]);
    }
    await publishPreparedBanners(conn, tenantId, storeId, snapshot);
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
  return snapshot;
}

async function publishPreparedBanners(conn, tenantId, storeId, snapshot) {
  const data = snapshot || await readBanners(conn,tenantId,storeId);
  const byId = new Map(data.drafts.map(item => [item.id,item]));
  const prepared = { revision:data.revision, enabled:data.enabled, engagement:data.engagement,
    banners:data.placements.hero.map(id => byId.get(id)).filter(item => item?.available) };
  await conn.query('UPDATE mkt_banner_settings SET prepared_json=? WHERE tenant_id=? AND store_id=?', [JSON.stringify(prepared),tenantId,storeId]);
}

async function changeBannerArchive(db,tenantId,storeId,bannerId,revision,permanent=false){
  const conn=await db.getConnection();
  try{
    await conn.beginTransaction();
    const [[settings]]=await conn.query('SELECT * FROM mkt_banner_settings WHERE tenant_id=? AND store_id=? FOR UPDATE',[tenantId,storeId]);
    if(!settings || String(settings.revision)!==String(revision))fail('BANNERS_CHANGED_RELOAD_REQUIRED',409);
    const [[row]]=await conn.query('SELECT * FROM mkt_banners WHERE tenant_id=? AND store_id=? AND banner_id=? FOR UPDATE',[tenantId,storeId,bannerId]);
    if(!row)fail('BANNER_NOT_FOUND',404);
    if(permanent){
      if(!row.archived_at)fail('BANNER_NOT_ARCHIVED',409);
      await conn.query('DELETE FROM mkt_banners WHERE tenant_id=? AND store_id=? AND banner_id=?',[tenantId,storeId,bannerId]);
      await conn.query('DELETE FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? AND banner_id=?',[tenantId,storeId,bannerId]);
    }else{
      if(row.archived_at)fail('BANNER_ALREADY_ARCHIVED',409);
      const snapshot=await readBanners(conn,tenantId,storeId);
      const banner=snapshot.drafts.find(item=>item.id===bannerId);
      if(!banner)fail('BANNER_SOURCE_UNAVAILABLE',409);
      await archiveBannerRow(conn,tenantId,storeId,row,banner);
    }
    const placements=(decode(settings.placements_json) || []).filter(id=>id!==bannerId);
    await conn.query('UPDATE mkt_banner_settings SET placements_json=?,revision=revision+1 WHERE tenant_id=? AND store_id=?',[JSON.stringify(placements),tenantId,storeId]);
    const result=await readBanners(conn,tenantId,storeId);
    await publishPreparedBanners(conn,tenantId,storeId,result);
    await conn.commit();return result;
  }catch(error){await conn.rollback();throw error;}finally{conn.release();}
}

async function readPreparedBanners(db, tenantId, storeId, customerId = 0, viewerKey = '') {
  const [[row]] = await db.query('SELECT prepared_json FROM mkt_banner_settings WHERE tenant_id=? AND store_id=?',[tenantId,storeId]);
  if (!row?.prepared_json) fail('BANNERS_NOT_PREPARED',503);
  const prepared = decode(row.prepared_json);
  let banners = prepared.enabled ? prepared.banners : [];
  const restricted = banners.filter(item => item.audience && item.audience.mode !== 'all').map(item => item.audience.messageId);
  let allowed = new Set();
  if (customerId > 0 && restricted.length) {
    const [rows] = await db.query('SELECT message_id FROM mkt_important_message_recipients WHERE tenant_id=? AND store_id=? AND customer_id=? AND message_id IN (?)',[tenantId,storeId,customerId,restricted]);
    allowed = new Set(rows.map(item => Number(item.message_id)));
  }
  banners = banners.filter(item => !item.audience || item.audience.mode === 'all' || allowed.has(item.audience.messageId));
  const [counts] = await db.query(`SELECT banner_id,COUNT(viewed_at) AS views,SUM(reaction='like') AS likes,SUM(reaction='dislike') AS dislikes FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? GROUP BY banner_id`,[tenantId,storeId]);
  const [own] = viewerKey ? await db.query('SELECT banner_id,reaction,viewed_at FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? AND viewer_key=?',[tenantId,storeId,viewerKey]) : [[]];
  return { tenant_id:Number(tenantId),store_id:Number(storeId),customer_id:customerId,revision:prepared.revision,
    publication:require('crypto').createHash('sha256').update(JSON.stringify([prepared,banners.map(item=>item.id)])).digest('hex'),
    banners:banners.map(item => { const count=counts.find(row => row.banner_id===item.id); const {audience,...banner}=item;
      const viewer=own.find(row=>row.banner_id===item.id);
      return {...banner,engagement:normalizeEngagement(item.engagement || prepared.engagement),stats:{views:Number(count?.views || 0),likes:Number(count?.likes || 0),dislikes:Number(count?.dislikes || 0),reaction:viewer?.reaction || null,viewed:!!viewer?.viewed_at}}; }) };
}

function bannerViewerKey(token) {
  if (!token || String(token).length > 1000) fail('BANNER_VIEWER_REQUIRED',401);
  return require('crypto').createHash('sha256').update(String(token)).digest('hex');
}

async function recordBannerEvent(db,tenantId,storeId,customerId,viewerKey,bannerId,eventType,ordersEvents,context={}) {
  if (!['view','like','dislike','none'].includes(eventType)) fail('INVALID_BANNER_EVENT');
  const data = await readPreparedBanners(db,tenantId,storeId,customerId,viewerKey);
  const banner = data.banners.find(item => item.id===bannerId);
  if (!banner) fail('BANNER_UNAVAILABLE',404);
  if (eventType==='like' && !banner.engagement.showLikes || eventType==='dislike' && !banner.engagement.showDislikes) fail('BANNER_REACTION_DISABLED');
  const conn=await db.getConnection();
  let changed=false;
  try {
    await conn.beginTransaction();
    await conn.query('INSERT IGNORE INTO mkt_banner_viewers (tenant_id,store_id,banner_id,viewer_key,customer_id) VALUES (?,?,?,?,?)',[tenantId,storeId,bannerId,viewerKey,customerId || null]);
    const [[viewer]]=await conn.query('SELECT viewed_at,reaction FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? AND banner_id=? AND viewer_key=? FOR UPDATE',[tenantId,storeId,bannerId,viewerKey]);
    changed=eventType==='view' ? !viewer.viewed_at : (viewer.reaction || null)!==(eventType==='none'?null:eventType);
    if(changed){
      if(eventType==='view')await conn.query('UPDATE mkt_banner_viewers SET viewed_at=NOW() WHERE tenant_id=? AND store_id=? AND banner_id=? AND viewer_key=?',[tenantId,storeId,bannerId,viewerKey]);
      else await conn.query('UPDATE mkt_banner_viewers SET reaction=? WHERE tenant_id=? AND store_id=? AND banner_id=? AND viewer_key=?',[eventType==='none'?null:eventType,tenantId,storeId,bannerId,viewerKey]);
      await conn.query('INSERT INTO mkt_banner_events (tenant_id,store_id,banner_id,viewer_key,customer_id,event_type,banner_json) VALUES (?,?,?,?,?,?,?)',[tenantId,storeId,bannerId,viewerKey,customerId || null,eventType,JSON.stringify({...banner,event_context:context})]);
    }
    await conn.commit();
  }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  const [[stats]]=await db.query(`SELECT COUNT(viewed_at) AS views,SUM(reaction='like') AS likes,SUM(reaction='dislike') AS dislikes,
    MAX(CASE WHEN viewer_key=? THEN reaction END) AS reaction,MAX(CASE WHEN viewer_key=? THEN viewed_at END) AS viewed_at FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? AND banner_id=?`,[viewerKey,viewerKey,tenantId,storeId,bannerId]);
  const counts={views:Number(stats.views || 0),likes:Number(stats.likes || 0),dislikes:Number(stats.dislikes || 0)};
  if(changed)ordersEvents?.publish(tenantId,0,'banner.stats.changed',{store_id:Number(storeId),banner_id:bannerId,stats:counts,customer_id:customerId,reaction:stats.reaction || null});
  return {...counts,reaction:stats.reaction || null,viewed:!!stats.viewed_at};
}

async function notifyBannersChanged({ db, tenantId, storeId, ordersEvents, prepared=false }) {
  if(!prepared){
    const conn=await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT revision FROM mkt_banner_settings WHERE tenant_id=? AND store_id=? FOR UPDATE',[tenantId,storeId]);
      await publishPreparedBanners(conn,tenantId,storeId);
      await conn.commit();
    }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  }
  ordersEvents?.publish(tenantId, 0, 'reference.changed', { names: ['marketing-banners'], store_id: storeId });
}

module.exports = { readBanners, saveBanners, notifyBannersChanged, syncSourceBanner, normalizeAction, publishPreparedBanners, readPreparedBanners, recordBannerEvent, bannerViewerKey, changeBannerArchive };

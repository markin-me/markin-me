'use strict';
const express = require('express');
const banners = require('../../services/marketing-banners');

module.exports = function makeAdminBannersRouter({ db, helpers, can, ordersEvents }) {
  const router = express.Router();
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const run = require('node:util').promisify(require('node:child_process').execFile);
  const receive = require('multer')({
    dest:require('node:os').tmpdir(),limits:{fileSize:200*1024*1024,files:1,fields:0}
  }).single('video');
  router.put('/story-video',(req,res)=>{
    receive(req,res,async error=>{
      if(error || !req.file)return res.status(400).json({ok:false,error:error?.code || 'VIDEO_REQUIRED'});
      try {
        res.json({ok:true,media:await processVideo(req.file,helpers.getTenantId(req))});
      } catch(err) {
        console.error('STORY_VIDEO_FAILED',err);
        res.status(err.statusCode || 500).json({ok:false,error:err.message});
      } finally { await fs.unlink(req.file.path).catch(console.error); }
    });
  });
  async function processVideo(file,tenantId) {
      const input=file.path;
      const base='/uploads/stories/'+Number(tenantId)+'/'+require('node:crypto').randomUUID();
      const output=path.join(__dirname,'../..',base);
      const opts={windowsHide:true,timeout:300000};
      try{
        const binaries=require('ffmpeg-ffprobe-static');
        const format=/\.webm$/i.test(file.originalname) || file.mimetype==='video/webm'?'matroska':'mov';
        const {stdout}=await run(process.env.FFPROBE_PATH || binaries.ffprobePath,[
          '-v','error','-protocol_whitelist','file','-f',format,
          '-select_streams','v:0','-show_entries','stream=width,height:format=duration','-of','json',input
        ],opts);
        const info=JSON.parse(stdout),duration=Number(info.format?.duration);
        if(!info.streams?.[0]?.width || !(duration>0 && Number.isFinite(duration)))throw new Error('INVALID_VIDEO');
        await fs.mkdir(path.dirname(output),{recursive:true});
        const args=['-nostdin','-v','error','-protocol_whitelist','file','-f',format,'-i',input];
        for(const width of [480,720]){
          args.push('-map','0:v:0','-map','0:a:0?','-vf','scale='+width+':'+(width===480?854:1280)+':force_original_aspect_ratio=decrease:force_divisible_by=2',
            '-c:v','libx264','-threads','2','-preset','veryfast','-crf',width===480?'26':'23','-pix_fmt','yuv420p',
            '-c:a','aac','-b:a','96k','-movflags','+faststart',output+'-'+width+'.mp4');
        }
        args.push('-map','0:v:0','-frames:v','1','-vf','scale=360:640:force_original_aspect_ratio=decrease','-c:v','libwebp','-quality','70',output+'.webp');
        await run(process.env.FFMPEG_PATH || binaries.ffmpegPath,args,opts);
        return {media_type:'video',video_url:base+'-720.mp4',video_mobile_url:base+'-480.mp4',poster_url:base+'.webp',duration_seconds:duration};
      }catch(err){
        await Promise.all(['-480.mp4','-720.mp4','.webp'].map(ext=>fs.rm(output+ext,{force:true}).catch(console.error)));
        throw Object.assign(new Error(err.code==='ENOENT'?'VIDEO_PROCESSOR_UNAVAILABLE':'VIDEO_PROCESSING_FAILED'),{statusCode:err.code==='ENOENT'?503:422,cause:err});
      }
  }

  const receiveMedia=require('multer')({
    dest:require('node:os').tmpdir(),limits:{fileSize:200*1024*1024,files:113,fields:2,fieldSize:10*1024*1024},
  }).array('media',113);
  function parseSave(req,res,next){
    if(!req.is('multipart/form-data'))return next();
    receiveMedia(req,res,error=>{
      if(error)return res.status(400).json({ok:false,error:error.code || 'INVALID_BANNER_MEDIA'});
      next();
    });
  }

  async function prepareMedia(req,tenantId,created){
    if(!req.files)return req.body || {};
    const invalid=()=>{throw Object.assign(new Error('INVALID_BANNER_MEDIA'),{statusCode:400});};
    let body,keys;
    try{body=JSON.parse(req.body.payload);keys=JSON.parse(req.body.keys);}catch{invalid();}
    if(!Array.isArray(body?.drafts)||!Array.isArray(keys)||keys.length!==req.files.length||new Set(keys).size!==keys.length)invalid();
    const images=new Map(),videos=new Map();
    for(const banner of body.drafts){
      if(!Array.isArray(banner.slides)||!Array.isArray(banner.photos))invalid();
      for(const field of ['previewPhoto','contentImage','contentImageOriginal'])images.set(banner[field],true);
      for(const url of banner.photos)images.set(url,true);
      for(const slide of banner.slides){
        images.set(slide.image_url,true);
        if(slide.video_url)videos.set(slide.video_url,true);
      }
    }
    const [[settings]]=await db.query('SELECT img_webp_quality,img_main_width FROM ten_tenants WHERE id=?',[tenantId]);
    for(const [index,file] of req.files.entries()){
      const key=keys[index];
      if(typeof key!=='string'||!key.startsWith('blob:')||req.aborted)invalid();
      if(videos.has(key)){
        const media=await processVideo(file,tenantId);
        created.push(media.video_url,media.video_mobile_url,media.poster_url);
        videos.set(key,media);
      }else if(images.has(key)){
        if(file.size>20*1024*1024)invalid();
        const url='/uploads/stories/'+Number(tenantId)+'/'+require('node:crypto').randomUUID()+'.webp';
        const output=path.join(__dirname,'../..',url);
        await fs.mkdir(path.dirname(output),{recursive:true});
        created.push(url);
        try{
          await require('sharp')(file.path).rotate().resize({width:Number(settings?.img_main_width)||1200,withoutEnlargement:true})
            .webp({quality:Number(settings?.img_webp_quality)||82}).toFile(output);
        }catch(error){throw Object.assign(new Error('IMAGE_CONVERSION_FAILED'),{statusCode:422,cause:error});}
        images.set(key,url);
      }else invalid();
    }
    const image=url=>typeof images.get(url)==='string'?images.get(url):url;
    for(const banner of body.drafts){
      for(const field of ['previewPhoto','contentImage','contentImageOriginal'])banner[field]=image(banner[field]);
      banner.photos=banner.photos.map(image);
      banner.photoSizes=Object.fromEntries(Object.entries(banner.photoSizes || {}).map(([key,size])=>[image(key),size]));
      for(const slide of banner.slides){
        slide.image_url=image(slide.image_url);
        const video=videos.get(slide.video_url);
        if(video && video!==true)Object.assign(slide,video);
      }
    }
    return body;
  }
  router.post('/:id/archive',async(req,res)=>{
    try{
      const grant=await can(req.user,'marketing.banners.delete');
      if(!grant.allowed)return res.status(403).json({ok:false,error:'FORBIDDEN'});
      const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req);
      const data=await banners.changeBannerArchive(db,tenantId,storeId,req.params.id,req.body?.revision,req.body?.permanent===true);
      await banners.notifyBannersChanged({db,tenantId,storeId,ordersEvents,prepared:true});
      res.json({ok:true,data:await sourceAccess(data,req.user)});
    }catch(error){console.error('BANNER_ARCHIVE_FAILED:',error);res.status(error.statusCode || 500).json({ok:false,error:error.statusCode?error.message:'BANNER_ARCHIVE_FAILED'});}
  });
  router.put('/settings', async (req,res) => {
    try {
      const grant=await can(req.user,'marketing.banners.update');
      if(!grant.allowed)return res.status(403).json({ok:false,error:'FORBIDDEN'});
      const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req);
      const current=await banners.readBanners(db,tenantId,storeId);
      const data=await banners.saveBanners(db,tenantId,storeId,{...current,revision:req.body.revision,engagement:req.body.engagement});
      await banners.notifyBannersChanged({db,tenantId,storeId,ordersEvents,prepared:true});
      res.json({ok:true,data:await sourceAccess(data,req.user)});
    }catch(error){console.error('BANNER_SETTINGS_SAVE_FAILED:',error);res.status(error.statusCode || 500).json({ok:false,error:error.statusCode?error.message:'BANNER_SETTINGS_SAVE_FAILED'});}
  });
  router.get('/events', async (req,res) => {
    try {
      const grant=await can(req.user,'marketing.banners.read');
      if(!grant.allowed)return res.status(403).json({ok:false,error:'FORBIDDEN'});
      const before=req.query.before==null?0:Number(req.query.before);
      const after=req.query.after==null?0:Number(req.query.after);
      const sort=req.query.sort || 'newest';
      if(!['newest','oldest'].includes(sort) || !Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before<0 || after<0)return res.status(400).json({ok:false,error:'INVALID_BANNER_EVENT_FILTER'});
      const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req);
      const conditions=['e.tenant_id=?','e.store_id=?'],params=[tenantId,storeId];
      const json=path=>`JSON_UNQUOTE(JSON_EXTRACT(e.banner_json,'$.${path}'))`;
      const filters=[['event_type',['view','like','dislike','none'],'e.event_type'],['content_type',['photo','stories','catalog','subscription','campaign'],json('contentType')],
        ['visitor_type',['customer','guest','anonymous','unknown'],`COALESCE(${json('event_context.visitor_type')},IF(e.customer_id IS NULL,'unknown','customer'))`]];
      for(const [key,allowed,column] of filters)if(req.query[key]){
        if(!allowed.includes(req.query[key]))return res.status(400).json({ok:false,error:'INVALID_BANNER_EVENT_FILTER'});
        conditions.push(`${column}=?`);params.push(req.query[key]);
      }
      if(req.query.banner_id){conditions.push('e.banner_id=?');params.push(String(req.query.banner_id).slice(0,100));}
      const search=String(req.query.q || '').trim().slice(0,200);
      if(search){conditions.push(`LOCATE(LOWER(?),LOWER(CONCAT_WS(' ',c.name,c.phone,${json('event_context.name')},${json('event_context.phone')},LEFT(e.viewer_key,12),e.customer_id,${json('title')},${json('sourceData.title')})))>0`);params.push(search);}
      for(const [key,operator] of [['from','>='],['to','<']])if(req.query[key]){
        const date=new Date(String(req.query[key]));
        if(!Number.isFinite(date.getTime()))return res.status(400).json({ok:false,error:'INVALID_BANNER_EVENT_DATE'});
        conditions.push(`e.created_at${operator}?`);params.push(date.toISOString().slice(0,19).replace('T',' '));
      }
      if(before){conditions.push(`(e.created_at,e.id) ${sort==='oldest'?'>':'<'} (SELECT created_at,id FROM mkt_banner_events WHERE tenant_id=? AND store_id=? AND id=?)`);params.push(tenantId,storeId,before);}
      if(after){conditions.push('e.id>?');params.push(after);}
      const incremental=req.query.after!=null;
      let liveCursor=null;
      if(!before){
        const [[cursor]]=await db.query('SELECT COALESCE(MAX(id),0) AS id FROM mkt_banner_events WHERE tenant_id=? AND store_id=?',[tenantId,storeId]);
        liveCursor=Number(cursor.id);
      }
      const [rows]=await db.query(`SELECT e.*,c.name AS customer_name,c.phone AS customer_phone,c.photo AS customer_photo
        FROM mkt_banner_events e LEFT JOIN cust_customers c ON c.tenant_id=e.tenant_id AND c.store_id=e.store_id AND c.id=e.customer_id
        WHERE ${conditions.join(' AND ')} ORDER BY ${incremental?'e.id ASC':`e.created_at ${sort==='oldest'?'ASC':'DESC'},e.id ${sort==='oldest'?'ASC':'DESC'}`} LIMIT 100`,params);
      const events=rows.map(row=>{
        const saved=typeof row.banner_json==='string'?JSON.parse(row.banner_json):row.banner_json;
        const {event_context:context={},...banner}=saved;
        return {...row,viewer_key:undefined,banner_json:undefined,banner,context,visitor_type:context.visitor_type || (row.customer_id?'customer':null),visitor_id:row.viewer_key.slice(0,12),
          customer_name:row.customer_name || context.name,customer_phone:row.customer_phone || context.phone,customer_photo:row.customer_photo || context.photo};
      });
      await sourceAccess({drafts:events.map(row=>row.banner)},req.user);
      res.set('Cache-Control','no-store');res.json({ok:true,data:events,live_cursor:liveCursor});
    }catch(error){console.error('BANNER_EVENTS_READ_FAILED:',error);res.status(500).json({ok:false,error:'BANNER_EVENTS_READ_FAILED'});}
  });
  router.get('/events/filters',async(req,res)=>{
    try{
      const grant=await can(req.user,'marketing.banners.read');
      if(!grant.allowed)return res.status(403).json({ok:false,error:'FORBIDDEN'});
      const [rows]=await db.query(`SELECT e.banner_id,JSON_UNQUOTE(JSON_EXTRACT(e.banner_json,'$.title')) AS title FROM mkt_banner_events e
        JOIN (SELECT banner_id,MAX(id) AS id FROM mkt_banner_events WHERE tenant_id=? AND store_id=? GROUP BY banner_id) latest ON latest.id=e.id ORDER BY title,e.banner_id`,[helpers.getTenantId(req),helpers.getStoreId(req)]);
      res.set('Cache-Control','no-store');res.json({ok:true,data:rows});
    }catch(error){console.error('BANNER_EVENT_FILTERS_FAILED:',error);res.status(500).json({ok:false,error:'BANNER_EVENT_FILTERS_FAILED'});}
  });
  async function sourceAccess(data,user) {
    const grants=new Map();
    for(const node of ['marketing.broadcasts','marketing.subscription_info'])grants.set(node,await Promise.all(['read','update'].map(action=>can(user,`${node}.${action}`))));
    data.access_key=require('crypto').createHash('sha256').update(JSON.stringify([...grants].map(([node,values])=>[node,...values.map(value=>value.allowed)]))).digest('hex');
    for(const banner of [...data.drafts,...(data.archive || [])]){
      if(!banner.source)continue;
      const node=banner.source.type==='campaign'?'marketing.broadcasts':'marketing.subscription_info';
      if(!grants.has(node))grants.set(node,await Promise.all(['read','update'].map(action=>can(user,`${node}.${action}`))));
      const [read,update]=grants.get(node);
      banner.sourceReadable=read.allowed;banner.sourceEditable=update.allowed;
      if(!read.allowed){banner.sourceData=null;banner.resolvedSlides=[];banner.description='';}
    }
    return data;
  }
  router.get('/', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const tenantId=helpers.getTenantId(req),storeId=helpers.getStoreId(req);
      if(req.query.revision!=null){
        const access=await sourceAccess({drafts:[]},req.user);
        const [[settings]]=await db.query('SELECT revision FROM mkt_banner_settings WHERE tenant_id=? AND store_id=?',[tenantId,storeId]);
        if(settings && String(settings.revision)===String(req.query.revision) && req.query.access_key===access.access_key){
          const [stats]=await db.query(`SELECT banner_id,COUNT(viewed_at) AS views,SUM(reaction='like') AS likes,SUM(reaction='dislike') AS dislikes FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? GROUP BY banner_id`,[tenantId,storeId]);
          return res.json({ok:true,unchanged:true,data:{revision:String(settings.revision),stats}});
        }
      }
      const data = await sourceAccess(await banners.readBanners(db, helpers.getTenantId(req), helpers.getStoreId(req)),req.user);
      const [stats]=await db.query(`SELECT banner_id,COUNT(viewed_at) AS views,SUM(reaction='like') AS likes,SUM(reaction='dislike') AS dislikes FROM mkt_banner_viewers WHERE tenant_id=? AND store_id=? GROUP BY banner_id`,[helpers.getTenantId(req),helpers.getStoreId(req)]);
      data.stats=stats;
      const [create, update] = await Promise.all(['create', 'update'].map(action => can(req.user, `marketing.banners.${action}`)));
      res.json({ ok: true, data, canImportLegacy: create.allowed && update.allowed });
    } catch (error) {
      console.error('BANNERS_READ_FAILED:', error);
      res.status(500).json({ ok: false, error: 'BANNERS_READ_FAILED' });
    }
  });
  router.put('/', parseSave, async (req, res) => {
    const tenantId = helpers.getTenantId(req), storeId = helpers.getStoreId(req);
    const created=[];
    let committed=false,prepared=false;
    try {
      const body=await prepareMedia(req,tenantId,created);
      prepared=true;
      const data = await banners.saveBanners(db, tenantId, storeId, body, async changes => {
        for (const action of ['create', 'delete']) if (changes[action]) {
          const grant = await can(req.user, `marketing.banners.${action}`);
          if (!grant.allowed) throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
        }
      });
      committed=true;
      await banners.notifyBannersChanged({ db, tenantId, storeId, ordersEvents, prepared:true });
      res.json({ ok: true, data:await sourceAccess(data,req.user), cleanup_failed:data.cleanup_failed });
    } catch (error) {
      console.error('BANNERS_SAVE_FAILED:', error);
      res.status(error.statusCode || 500).json({ ok: false, error: error.statusCode ? error.message : 'BANNERS_SAVE_FAILED' });
    } finally {
      await Promise.all((req.files || []).map(file=>fs.rm(file.path,{force:true}).catch(console.error)));
      if(!prepared){
        // These UUID paths were generated here and never handed to the database.
        await Promise.all(created.map(url=>fs.rm(path.join(__dirname,'../..',url),{force:true}).catch(console.error)));
      }else if(!committed && created.length)await banners.cleanupBannerMedia(db,tenantId,created);
    }
  });
  return router;
};

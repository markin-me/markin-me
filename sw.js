// Shared by the standalone worker and the worker served by Express.
function installStoryCache(){
  const storyCacheName='markinme-story-parts-v1';
  const storyBlockSize=256*1024;
  const storyPending=new Map();
  let storyWrites=0;
  async function storyBlock(url,start){
    const key=url+'?block='+start;
    if(storyPending.has(key))return storyPending.get(key);
    const task=(async()=>{
      let cache;
      try{
        cache=await caches.open(storyCacheName);
        const hit=await cache.match(key);
        if(hit)return {total:Number(hit.headers.get('X-Total')),bytes:new Uint8Array(await hit.arrayBuffer())};
      }catch(error){console.warn('Story cache read',error);}
      const end=start+storyBlockSize-1;
      const response=await fetch(url,{headers:{Range:'bytes='+start+'-'+end},cache:'no-store'});
      const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range'));
      if(response.status!==206 || !range || Number(range[1])!==start)throw new Error('INVALID_VIDEO_RANGE: '+response.status);
      const total=Number(range[3]),bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.length!==Math.min(total-start,storyBlockSize))throw new Error('INCOMPLETE_VIDEO_BLOCK');
      if(cache){
        try{
          await cache.put(key,new Response(bytes,{headers:{'X-Total':String(total)}}));
          if(storyWrites++%16===0){
            const keys=await cache.keys();
            for(const stale of keys.slice(0,Math.max(0,keys.length-784)))await cache.delete(stale);
          }
        }catch(error){console.warn('Story cache write',error);}
      }
      return {total,bytes};
    })();
    storyPending.set(key,task);
    try{return await task;}finally{storyPending.delete(key);}
  }
  async function storyVideoResponse(request,range){
    const [from,to]=range?range.slice(6).split('-'):['0',''];
    let position=Number(from),block=position-position%storyBlockSize;
    let part=await storyBlock(request.url,block);
    const total=part.total,end=to?Math.min(Number(to),total-1):total-1;
    if(position>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+total}});
    const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':String(end-position+1)};
    if(range)headers['Content-Range']='bytes '+position+'-'+end+'/'+total;
    let cancelled=false;
    const stream=new ReadableStream({
      async pull(controller){
        if(!part)part=await storyBlock(request.url,block);
        if(cancelled || request.signal.aborted){controller.close();return;}
        const bytes=part.bytes.subarray(position-block,Math.min(end+1-block,storyBlockSize));
        controller.enqueue(bytes);
        position+=bytes.length;
        if(position>end)controller.close();
        else{block+=storyBlockSize;part=null;}
      },
      cancel(){cancelled=true;}
    });
    return new Response(stream,{status:range?206:200,headers});
  }
  self.addEventListener('message',event=>{
    const data=event.data;
    if(!event.source?.url || new URL(event.source.url).origin!==self.location.origin || !data)return;
    if(data.type==='shop.stories.remove' && Array.isArray(data.removed)){
      event.waitUntil((async()=>{
        const removed=new Set(data.removed);
        const cache=await caches.open(storyCacheName);
        for(const key of await cache.keys())if(removed.has(new URL(key.url).pathname))await cache.delete(key);
      })());
      return;
    }
  });
  self.addEventListener('fetch',event=>{
    const request=event.request;
    if(request.method!=='GET')return;
    const requestUrl=new URL(request.url);
    if (requestUrl.origin===self.location.origin && /^\/uploads\/stories\/\d+\/[a-f0-9-]{36}-(480|720)\.mp4$/.test(requestUrl.pathname)) {
      const range=request.headers.get('Range');
      if(!range || /^bytes=\d+-\d*$/i.test(range))event.respondWith(storyVideoResponse(request,range));
      return;
    }
  });
  return storyCacheName;
}

if(typeof module!=='undefined' && module.exports){
  module.exports=installStoryCache;
}else{
self.addEventListener("install", function (event) {
  event.waitUntil((async function () {
    var coreCache = await caches.open(CORE_CACHE_NAME);
    await Promise.allSettled(CORE_ASSETS.map(function (assetUrl) {
      return coreCache.add(assetUrl);
    }));
    await warmCourierScreenHtml();
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (key) {
      if (ACTIVE_CACHE_NAMES.indexOf(key) === -1) {
        return caches.delete(key);
      }
      return Promise.resolve();
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('message', function (event) {
  var data = event.data;
  if (!data || !['shop.shell.warm','shop.banners.warm'].includes(data.type) || !event.source || !event.source.url) return;
  var source = new URL(event.source.url);
  if (source.origin !== self.location.origin || !['/', '/shop'].includes(source.pathname)
      || source.searchParams.get('install') === '1') return;
  if(data.type==='shop.banners.warm'){
    event.waitUntil((async function(){
      const images=Array.isArray(data.images)?[...new Set(data.images)].slice(0,300):[];
      for(let index=0;index<images.length;index+=4){
        await Promise.all(images.slice(index,index+4).map(async function(image){
          const url=new URL(image,source.origin);
          if(url.origin!==source.origin || !/^\/(?:static\/)?uploads\//.test(url.pathname))return;
          const request=new Request(url.href,{credentials:'same-origin'});
          try{await cacheImageRequest(request);}catch(error){console.warn('Banner image warmup failed:',url.pathname,error);}
        }));
      }
    })());return;
  }
  event.waitUntil((async function () {
    var cache = await caches.open(SHOP_HTML_CACHE_NAME);
    if (!await cache.match(storefrontShellKey(source))) {
      var result = await storefrontShell(new Request(source.href, { credentials: 'same-origin', cache: 'reload' }));
      await result.update;
    }
    var assets = Array.isArray(data.assets) ? [...new Set(data.assets)].slice(0, 100) : [];
    await Promise.all(assets.map(async function (asset) {
      var url;
      try { url = new URL(asset); } catch (_) { return; }
      if (!isStaticAssetRequest(url) && !isFontAwesomeRequest(url)) return;
      try {
        await versionedAsset(new Request(url.href, { mode: url.origin === source.origin ? 'same-origin' : 'cors' }),
          isFontAwesomeRequest(url) ? FONT_CACHE_NAME : CORE_CACHE_NAME);
      } catch (error) { console.warn('Shop asset warmup failed:', url.pathname, error); }
    }));
  })());
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (!request || request.method !== "GET") return;

  var requestUrl;
  try {
    requestUrl = new URL(request.url);
  } catch (err) {
    return;
  }

  // Splash photos have a single owner: the early storefront IndexedDB cache.
  if (isSameOrigin(requestUrl) && /^\/static\/uploads\/tenants\/\d+\/splash-(?:mobile|desktop)-[^/]+\.webp$/.test(requestUrl.pathname)) return;

  if (isCacheableImageRequest(requestUrl, request)) {
    event.respondWith(cacheImageRequest(request));
    return;
  }

  if (isCourierHtmlRequest(request, requestUrl)) {
    event.respondWith(networkFirst(request, HTML_CACHE_NAME));
    return;
  }

  if (request.mode === "navigate" && isSameOrigin(requestUrl)
      && (requestUrl.pathname === "/" || requestUrl.pathname === "/shop")
      && requestUrl.searchParams.get('install') !== '1') {
    var shopResponse = storefrontShell(request);
    event.respondWith(shopResponse.then(function (result) { return result.response; }));
    event.waitUntil(shopResponse.then(function (result) { return result.update; }));
    return;
  }

  if (requestUrl.pathname === "/manifest.json") {
    event.respondWith(fetch(request));
    return;
  }

  if (isStaticAssetRequest(requestUrl)) {
    event.respondWith(requestUrl.searchParams.get('v') && request.cache !== 'reload' && request.cache !== 'no-store'
      ? versionedAsset(request, CORE_CACHE_NAME)
      : staleWhileRevalidate(request, CORE_CACHE_NAME));
    return;
  }

  if (isFontAwesomeRequest(requestUrl)) {
    var immutableFont = /\/ajax\/libs\/[^/]+\/\d+\.\d+\.\d+(?:[-+][^/]+)?\//.test(requestUrl.pathname);
    event.respondWith(immutableFont && request.cache !== 'reload' && request.cache !== 'no-store'
      ? versionedAsset(request, FONT_CACHE_NAME)
      : staleWhileRevalidate(request, FONT_CACHE_NAME));
  }
});

self.addEventListener("push", function (event) {
  var payload = {};
  try {
    payload = event && event.data ? event.data.json() : {};
  } catch (e1) {
    try {
      payload = { body: event && event.data ? event.data.text() : "" };
    } catch (e2) {
      payload = {};
    }
  }
  var title = String((payload && payload.title) || "\u041d\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435");
  var body = String((payload && payload.body) || "");
  var tag = String((payload && payload.tag) || "chat-message");
  var url = String((payload && payload.url) || "/shop");
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
      body: body,
      ...(payload && payload.type === 'important_message' && payload.image
        ? { image: payload.image, icon: payload.image } : {}),
      tag: tag,
      renotify: true,
      silent: false,
      vibrate: [140, 50, 140],
      data: {
        url: url,
        type: String((payload && payload.type) || ""),
        client_id: normalizeNotificationClientId(payload && payload.client_id),
        message_id: String((payload && payload.message_id) || "").trim().slice(0, 120),
        open_chat: payload && payload.open_chat === true,
        important_message_id: normalizeImportantMessageId(payload && payload.important_message_id),
        store_id: normalizeImportantMessageId(payload && payload.store_id),
        order_id: normalizeImportantMessageId(payload && payload.order_id),
        open_important_messages: payload && payload.open_important_messages === true,
      },
      }),
      notifyImportantMessageClients(payload),
    ])
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var data = event.notification && event.notification.data ? event.notification.data : {};
  var targetUrl = buildNotificationTargetUrl(data);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
      var matchedClient = findNotificationClientByPath(clientList, targetUrl);
      if (matchedClient) {
        return Promise.resolve(
          typeof matchedClient.focus === "function" ? matchedClient.focus() : matchedClient
        ).then(function (client) {
          var targetClient = client || matchedClient;
          try {
            if (targetClient && typeof targetClient.postMessage === "function") {
              targetClient.postMessage(buildNotificationPostMessageData(data));
            }
          } catch {}
          return targetClient;
        });
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return null;
    })
  );
});

function normalizeNotificationClientId(value) {
  var n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "";
  return String(Math.trunc(n));
}

function normalizeImportantMessageId(value) {
  var n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "";
  return String(Math.trunc(n));
}

function notifyImportantMessageClients(payload) {
  var importantMessageId = normalizeImportantMessageId(payload && payload.important_message_id);
  var isImportantMessage = !!(payload && payload.open_important_messages === true)
    || String((payload && payload.type) || "").trim().toLowerCase() === "important_message"
    || !!importantMessageId;
  if (!isImportantMessage) return Promise.resolve();
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
    var data = {
      type: "important-message-notification-received",
      payload: {
        important_message_id: importantMessageId,
        store_id: normalizeImportantMessageId(payload && payload.store_id),
      },
    };
    clientList.forEach(function (client) {
      try {
        if (client && typeof client.postMessage === "function") client.postMessage(data);
      } catch {}
    });
  });
}

function parseSameOriginNotificationUrl(urlValue) {
  try {
    var parsed = new URL(String(urlValue || ""), self.location.origin);
    if (parsed.origin !== self.location.origin) return null;
    return parsed;
  } catch (err) {
    return null;
  }
}

function buildNotificationTargetUrl(data) {
  var baseUrl = data && data.url ? String(data.url) : "/shop";
  var parsed = parseSameOriginNotificationUrl(baseUrl);
  if (!parsed) return baseUrl;
  var type = String((data && data.type) || "").trim().toLowerCase();
  var shouldOpenChat = !!(data && data.open_chat === true && type === "chat_message");
  var orderId = normalizeImportantMessageId(data && data.order_id);
  var shouldOpenOrder = type === "order_status" && !!orderId;
  var importantMessageId = normalizeImportantMessageId(data && data.important_message_id);
  var importantStoreId = normalizeImportantMessageId(data && data.store_id);
  var shouldOpenImportant = !!(data && data.open_important_messages === true)
    || type === "important_message"
    || !!importantMessageId;
  if (shouldOpenChat) {
    parsed.searchParams.set("open_chat", "1");
    parsed.searchParams.set("chat_source", "push");
    var clientId = normalizeNotificationClientId(data && data.client_id);
    if (clientId) parsed.searchParams.set("chat_client_id", clientId);
    var messageId = String((data && data.message_id) || "").trim();
    if (messageId) parsed.searchParams.set("chat_message_id", messageId.slice(0, 120));
  }
  if (shouldOpenOrder) {
    parsed.searchParams.set("open_order", "1");
    parsed.searchParams.set("order_id", orderId);
  }
  if (shouldOpenImportant) {
    parsed.searchParams.set("open_important_messages", "1");
    if (importantMessageId) parsed.searchParams.set("important_message_id", importantMessageId);
    if (importantStoreId) parsed.searchParams.set("important_store_id", importantStoreId);
  }
  return parsed.pathname + parsed.search + parsed.hash;
}

function findNotificationClientByPath(clientList, targetUrl) {
  var targetParsed = parseSameOriginNotificationUrl(targetUrl);
  var targetPath = targetParsed ? String(targetParsed.pathname || "") : "";
  if (!targetPath) return null;
  for (var i = 0; i < clientList.length; i += 1) {
    var client = clientList[i];
    if (!client || !client.url) continue;
    var clientParsed = parseSameOriginNotificationUrl(client.url);
    if (!clientParsed) continue;
    if (String(clientParsed.pathname || "") === targetPath) {
      return client;
    }
  }
  return null;
}

function buildNotificationPostMessageData(data) {
  if(data && data.type==='subscription_created')return {type:'subscription-notification-click'};
  var importantMessageId = normalizeImportantMessageId(data && data.important_message_id);
  var isImportantMessage = !!(data && data.open_important_messages === true)
    || String((data && data.type) || "").trim().toLowerCase() === "important_message"
    || !!importantMessageId;
  var isOrderStatus = String((data && data.type) || "").trim().toLowerCase() === "order_status";
  return {
    type: isImportantMessage ? "important-message-notification-click" : (isOrderStatus ? "order-status-notification-click" : "chat-notification-click"),
    payload: {
      type: String((data && data.type) || ""),
      open_chat: data && data.open_chat === true,
      chat_source: "push",
      chat_client_id: normalizeNotificationClientId(data && data.client_id),
      chat_message_id: String((data && data.message_id) || "").trim().slice(0, 120),
      open_important_messages: isImportantMessage,
      important_message_id: importantMessageId,
      store_id: normalizeImportantMessageId(data && data.store_id),
      order_id: normalizeImportantMessageId(data && data.order_id),
      url: String((data && data.url) || ""),
    },
  };
}

var SW_VERSION = "courier-screen-v1";
var CORE_CACHE_NAME = "core-" + SW_VERSION;
var HTML_CACHE_NAME = "html-" + SW_VERSION;
var FONT_CACHE_NAME = "font-" + SW_VERSION;
var IMAGE_CACHE_NAME = "markinme-images-v1";
var SHOP_HTML_CACHE_NAME = "shop-shell-v1";
var ACTIVE_CACHE_NAMES = [installStoryCache(), CORE_CACHE_NAME, HTML_CACHE_NAME, FONT_CACHE_NAME, IMAGE_CACHE_NAME, SHOP_HTML_CACHE_NAME];
var COURIER_SCREEN_PATH = "/dashboard/courier-screen";
var CORE_ASSETS = [
  "/static/css/style.css",
  "/static/css/app-modal-confirmation.css",
  "/static/js/auth.js",
  "/static/js/current-time.js",
  "/static/js/theme.js",
  "/static/js/sidebar.js",
  "/static/js/admin-mobile-nav.js",
  "/static/js/chat-sidebar-badge.js",
  "/static/js/appModal.js",
  "/static/js/shared-order-panel.js",
  "/static/js/shared-order-payment.js",
  "/static/js/shared-product-runtime.js",
  "/static/js/shared-product-pricing.js",
  "/static/js/shared-product-card.js",
  "/static/js/shared-product-details.js",
  "/static/js/new-order.js",
  "/static/js/shared-product-details-content.js?v=components-v2",
  "/static/js/shared-product-configurator.js?v=components-v2",
  "/static/css/shared-product-components.css?v=components-v2",
  "/static/css/shared-product-details.css?v=components-v2",
];

function isSameOrigin(url) {
  return url && url.origin === self.location.origin;
}

function isCourierHtmlRequest(request, url) {
  return request.mode === "navigate"
    && isSameOrigin(url)
    && url.pathname === COURIER_SCREEN_PATH;
}

function isStaticAssetRequest(url) {
  if (!isSameOrigin(url)) return false;
  return url.pathname.indexOf("/static/") === 0;
}

function isFontAwesomeRequest(url) {
  return url && (url.hostname === "cdnjs.cloudflare.com"
    || (url.hostname === 'cdn.jsdelivr.net' && url.pathname.indexOf('/npm/@fortawesome/fontawesome-free@') === 0));
}

function isCacheableImageRequest(requestUrl, request) {
  if (!requestUrl || !request) return false;
  if (request.method !== "GET") return false;
  if (request.destination !== "image") return false;
  if (!isSameOrigin(requestUrl)) return false;
  return /\/(?:uploads|static\/uploads)\//i.test(requestUrl.pathname);
}

var imageRequestsInFlight = new Map();

async function cacheImageRequest(request) {
  var cache = await caches.open(IMAGE_CACHE_NAME);
  var cachedResponse = await cache.match(request);
  if (cachedResponse) return cachedResponse;

  var key = request.url + '|' + request.credentials + '|' + request.mode;
  var pending = imageRequestsInFlight.get(key);
  if (!pending) {
    pending = (async function () {
      var networkResponse = await fetch(request);
      if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
        await cache.put(request, networkResponse.clone()).catch(function () {});
      }
      return networkResponse;
    })();
    imageRequestsInFlight.set(key, pending);
  }
  try {
    return (await pending).clone();
  } finally {
    if (imageRequestsInFlight.get(key) === pending) imageRequestsInFlight.delete(key);
  }
}

async function networkFirst(request, cacheName) {
  var cache = await caches.open(cacheName);
  try {
    var networkResponse = await fetch(request);
    if (shouldCacheResponse(networkResponse)) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (error) {
    var cachedResponse = await cache.match(request);
    if (cachedResponse) return cachedResponse;
    throw error;
  }
}

function storefrontShellKey(url) {
  // Keep tenant selectors in the key; campaign/order parameters belong to location,
  // never to the saved public HTML. Only the server-marked storefront is cacheable.
  var key = new URL(url.pathname, url.origin);
  ['tenant_id', 'subdomain'].forEach(function (name) {
    if (url.searchParams.has(name)) key.searchParams.set(name, url.searchParams.get(name));
  });
  return key.href;
}

async function storefrontShell(request) {
  var key = storefrontShellKey(new URL(request.url));
  var cache, cached;
  try {
    cache = await caches.open(SHOP_HTML_CACHE_NAME);
    cached = await cache.match(key);
  } catch (error) {
    console.error('Shop shell cache unavailable:', error);
    return { response: await fetch(request) };
  }
  var network = fetch(request).then(function (response) {
    var update = Promise.resolve();
    if (response.ok && !response.redirected && /^v1:\d+$/.test(response.headers.get('X-Shop-Shell') || '')) {
      update = (async function () {
        // Publish a new shell only after its versioned scripts/styles are available
        // offline, otherwise a background HTML refresh could break the next launch.
        var savedResponse = response.clone();
        var html = await response.clone().text();
        var assets = new Set();
        var pattern = /<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi;
        var match;
        while ((match = pattern.exec(html))) {
          var asset = new URL(match[1].replace(/&amp;/g, '&'), request.url);
          if (isStaticAssetRequest(asset) || isFontAwesomeRequest(asset)) assets.add(asset.href);
        }
        // These existing modules are loaded on demand rather than by script tags.
        pattern = /(?:window\.__shopLateUrl\s*=|sharedProductConfigurator\s*:|sharedProductDetailsContent\s*:)\s*("[^"\r\n]*")/g;
        while ((match = pattern.exec(html))) {
          var dynamicAsset = new URL(JSON.parse(match[1]).replace(/&amp;/g, '&'), request.url);
          if (isStaticAssetRequest(dynamicAsset)) assets.add(dynamicAsset.href);
        }
        // External icons must not prevent saving an otherwise complete local shell.
        var fontWarmup = Promise.all([...assets].filter(function (asset) { return isFontAwesomeRequest(new URL(asset)); }).map(async function (asset) {
          try { await versionedAsset(new Request(asset, { mode: 'cors' }), FONT_CACHE_NAME); }
          catch (error) { console.warn('Shop font warmup failed:', error); }
        }));
        await Promise.all([...assets].filter(function (asset) { return isStaticAssetRequest(new URL(asset)); }).map(async function (asset) {
          var url = new URL(asset);
          var saved = await versionedAsset(new Request(asset, { mode: url.origin === self.location.origin ? 'same-origin' : 'cors' }),
            CORE_CACHE_NAME);
          if (!saved.ok) throw new Error('SHOP_SHELL_ASSET_HTTP_' + saved.status);
        }));
        await cache.put(key, savedResponse);
        await fontWarmup;
      })().catch(function (error) { console.error('Shop shell preparation failed:', error); });
    } else if (response.status === 404 || response.status === 410) {
      update = cache.delete(key);
    }
    return { response: response, update: update };
  });
  if (cached && request.cache !== 'reload' && request.cache !== 'no-store') {
    return { response: cached, update: network.then(function (result) { return result.update; })
      .catch(function (error) { console.warn('Shop shell refresh failed:', error); }) };
  }
  try { return await network; }
  catch (error) {
    if (cached) return { response: cached };
    throw error;
  }
}

async function versionedAsset(request, cacheName) {
  var cache = await caches.open(cacheName);
  var cachedResponse = await cache.match(request);
  if (cachedResponse) return cachedResponse;
  var response = await fetch(request);
  if (shouldCacheResponse(response)) await cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  var cache = await caches.open(cacheName);
  var cachedResponse = await cache.match(request);
  var networkPromise = fetch(request)
    .then(function (networkResponse) {
      if (shouldCacheResponse(networkResponse)) {
        cache.put(request, networkResponse.clone());
      }
      return networkResponse;
    })
    .catch(function () {
      return null;
    });

  if (cachedResponse) {
    return cachedResponse;
  }

  var networkResponse = await networkPromise;
  if (networkResponse) return networkResponse;
  return fetch(request);
}

function shouldCacheResponse(response) {
  if (!response) return false;
  if (response.type === "opaque") return true;
  // Cache API does not support storing partial content responses (206).
  return response.status === 200;
}

async function warmCourierScreenHtml() {
  var htmlCache = await caches.open(HTML_CACHE_NAME);
  try {
    var response = await fetch(COURIER_SCREEN_PATH, { credentials: "same-origin" });
    if (response && response.ok && response.redirected !== true) {
      await htmlCache.put(COURIER_SCREEN_PATH, response.clone());
    }
  } catch (error) {
    return null;
  }
  return null;
}
}

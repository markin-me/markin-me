"use strict";

const { WebSocketServer, WebSocket } = require("ws");
const catalogSync = require("./catalog-sync");
const productPassports = require("./product-passport-snapshots");

function positiveId(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : null;
}

function rationChoiceVersions(rows) {
  const versions={};
  for (const row of rows) {
    const key=row.menu_id+':'+row.tariff_id;
    const days=versions[key] ||= Array(7).fill('');
    days[row.weekday]+=row.block_id+':'+row.day_revision+':'+row.product_id+':'+JSON.stringify(row.configuration_json)+';';
  }
  for (const days of Object.values(versions)) {
    days.forEach((value,i)=>{if(value) days[i]=require('node:crypto').createHash('sha256').update(value).digest('hex');});
  }
  return versions;
}

async function readSubscriptionVersions(db,tenantId,storeId) {
  const key=[tenantId,storeId];
  const [rows] = await db.query(`
    SELECT 'schedule' AS resource, revision FROM mkt_subscription_menus WHERE tenant_id=? AND store_id=?
    UNION ALL SELECT 'info', storefront_revision FROM mkt_subscription_storefront_settings WHERE tenant_id=? AND store_id=?
    UNION ALL SELECT CONCAT('plan:',id), storefront_revision FROM mkt_subscription_plans WHERE tenant_id=? AND store_id=? AND is_active=1`,
    [...key,...key,...key]);
  return Object.fromEntries(rows.map(row=>[row.resource,Number(row.revision)]));
}

function createStockWebSocketHub({ server, db, ordersEvents, authenticateCustomer, submitOrder, submitPromo, loadCheckoutSettings }) {
  const rooms = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  function roomKey(tenantId, storeId) { return `${tenantId}:${storeId}`; }
  function send(socket, payload) {
    if (socket.readyState !== WebSocket.OPEN) return;
    try { socket.send(JSON.stringify(payload)); } catch (_) {}
  }
  function broadcast(room, payload) {
    room.sockets.forEach((socket) => send(socket, payload));
  }
  async function sendRationChoices(room,socket) {
    const customer=socket.customerId;
    if (!customer || !socket.subscriptionActive) return;
    const request=socket.choiceRequest=Symbol();
    const [rows]=await db.query(`SELECT menu_id,tariff_id,weekday,block_id,day_revision,product_id,configuration_json
      FROM mkt_subscription_ration_choices WHERE tenant_id=? AND store_id=? AND customer_id=? ORDER BY block_id`,
      [room.tenantId,room.storeId,customer]);
    if (customer===socket.customerId && request===socket.choiceRequest)
      send(socket,{type:'subscription.choices',versions:rationChoiceVersions(rows)});
  }
  async function sendSubscriptionVersions(room, client, change) {
    const versions=await readSubscriptionVersions(db,room.tenantId,room.storeId);
    const payload = {type:'subscription.versions',versions};
    if (change?.rationDays && change.revision===versions.schedule) payload.change=change;
    if (client) send(client,payload);
    else room.sockets.forEach(socket=>{if(socket.subscriptionActive) send(socket,payload);});
  }
  async function ensureRoom(tenantId, storeId) {
    const key = roomKey(tenantId, storeId);
    if (rooms.has(key)) return rooms.get(key);
    const revision = await catalogSync.getManifest({ db, tenantId, storeId });
    if (rooms.has(key)) return rooms.get(key);
    const room = { tenantId, storeId, sockets: new Set(), revision, unsubscribe: null };
    room.unsubscribe = ordersEvents?.subscribe?.(tenantId, storeId, (event) => {
      if (['promo.published','promo.stats.changed','promo.event.created'].includes(event?.event)) {
        broadcast(room,{type:event.event,...event.data});
      } else if (event?.event==='subscription.choice.changed') {
        const {customer_id,...change}=event.data;
        room.sockets.forEach(client=>{
          if (client.customerId===Number(customer_id) && client.subscriptionActive)
            send(client,{type:event.event,...change});
        });
      } else if (['subscription.schedule.changed','subscription.storefront.changed'].includes(event?.event)) {
        if (event.event==='subscription.schedule.changed') broadcast(room,{type:'customer.delivery.changed'});
        if ([...room.sockets].some(client=>client.subscriptionActive))
          void sendSubscriptionVersions(room,null,event.data).catch(error=>console.error('Subscription versions',error));
      } else if (event?.event === "stock.changed") {
        broadcast(room, { type: "stock.changed", cursor: event.id, ...(event.data || {}) });
      } else if (['catalog.published', 'catalog.state.changed'].includes(event?.event)) {
        room.sockets.forEach(client => {
          if (client.preparedCatalog) send(client, { type: event.event, ...(event.data || {}) });
          else if (client.catalogSubscribed && event.event === 'catalog.published') send(client, { type: 'product.passports.changed', product_ids: event.data?.product_ids || [] });
        });
      } else if (event?.event === 'product.passports.changed') {
        room.sockets.forEach((client) => {
          if (client.catalogSubscribed) send(client, { type: 'product.passports.changed', ...(event.data || {}) });
        });
      } else if (event?.event === "order.updated" || event?.event==="order.schedule") {
        room.sockets.forEach((client) => {
          if (Number(client.customerId) === Number(event.data?.customer_id) && client.customerId) {
            if(event.data.subscription_id)send(client,{type:'subscription.progress.changed'});
            if(event.event==="order.updated")void client.notifyOrder(event);
          }
        });
      }
    }) || null;
    room.unsubscribeCustomerAuth = ordersEvents?.subscribe?.(tenantId, 0, event => {
      if(event?.event==='banner.stats.changed' && Number(event.data.store_id)===Number(storeId)){
        const {store_id,banner_id,stats,customer_id,reaction}=event.data;
        room.sockets.forEach(client=>send(client,{type:'marketing.banners.stats.changed',store_id,banner_id,
          stats:customer_id>0 && Number(client.customerId)===Number(customer_id)?{...stats,reaction}:stats}));return;
      }
      if (event?.event === 'reference.changed' && event.data?.names?.includes('client-benefits') && event.data.customer_id) {
        room.sockets.forEach(client => {
          if (client.customerId && Number(client.customerId) === Number(event.data.customer_id)) {
            send(client, { type: 'bonus.transactions.changed' });
          }
        });
      }
      if (event?.event === 'reference.changed' && event.data?.names?.includes('bonus-config') && !event.data.customer_id
          && (!event.data.store_id || Number(event.data.store_id) === Number(storeId))) {
        broadcast(room, { type: 'marketing.bonus.changed' });
        return;
      }
      if (event?.event === 'reference.changed' && event.data?.names?.includes('marketing-banners')
          && Number(event.data.store_id) === Number(storeId)) {
        broadcast(room, { type: 'marketing.banners.changed', subscription_visibility: event.data.subscription_visibility === true });
        return;
      }
      if (event?.event==='customer.delivery.changed' && Number(event.data.store_id)!==Number(storeId)) return;
      if (!['customer.messengers.changed', 'customer.profile.changed','customer.delivery.changed'].includes(event?.event)) return;
      room.sockets.forEach(client => {
        if (client.customerId && Number(client.customerId) === Number(event.data?.customer_id)) void client.notifyOrder(event);
      });
    }) || null;
    room.unsubscribeSettings = catalogSync.subscribe(tenantId, storeId, change => {
      if (BigInt(change.revision || 0) > BigInt(room.revision || 0)) room.revision = change.revision;
      if (change.entity_type === 'checkout_settings') {
        broadcast(room, { type: 'checkout.settings.changed', revision: change.revision });
      }
      room.sockets.forEach(client => {
        if (client.catalogSubscribed && !client.preparedCatalog) send(client, { type: 'catalog.changed', revision: change.revision,
          entity_type: change.entity_type, entity_id: change.entity_id, entity_ids: change.entity_ids, operation: change.operation });
      });
    });
    rooms.set(key, room);
    return room;
  }
  function destroyRoom(room) {
    if (room.sockets.size) return;
    try { room.unsubscribe?.(); } catch (_) {}
    room.unsubscribeCustomerAuth?.();
    room.unsubscribeSettings?.();
    rooms.delete(roomKey(room.tenantId, room.storeId));
  }

  server.on("upgrade", async (request, socket, head) => {
    let url;
    try { url = new URL(request.url, "http://localhost"); } catch (_) { socket.destroy(); return; }
    if (url.pathname === "/api/orders-ws" || url.pathname === "/api/admin/orders-ws") return;
    if (url.pathname !== "/api/stock-ws") { socket.destroy(); return; }
    if (request.headers.origin) {
      try {
        if (new URL(request.headers.origin).host !== request.headers.host) { socket.destroy(); return; }
      } catch (_) { socket.destroy(); return; }
    }
    const tenantId = positiveId(url.searchParams.get("tenant_id"));
    const storeId = positiveId(url.searchParams.get("store_id"));
    if (!tenantId || !storeId) { socket.destroy(); return; }
    try {
      const [rows] = await db.query("SELECT id FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1", [tenantId, storeId]);
      if (!rows?.length) { socket.destroy(); return; }
      const room = await ensureRoom(tenantId, storeId);
      wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, room));
    } catch (_) { socket.destroy(); }
  });

  wss.on("connection", (socket, room) => {
    socket.isAlive = true;
    room.sockets.add(socket);
    send(socket, { type: "ready", revision: room.revision, order_commands: Boolean(submitOrder) });
    void db.query("SELECT COALESCE(MAX(id),0) AS revision FROM catalog_changes WHERE tenant_id=? AND store_id=? AND entity_type='checkout_settings'",[room.tenantId,room.storeId])
      .then(([rows])=>send(socket,{type:'checkout.settings.version',revision:String(rows[0]?.revision || '0')}))
      .catch(error=>console.error('CHECKOUT_SETTINGS_VERSION_FAILED:',error));
    socket.on("pong", () => { socket.isAlive = true; });
    let authVersion = 0;
    let commandRunning = false;
    const promoRequests=new Set();
    let settingsLoading = false;
    let catalogLoading = false;
    socket.customerId = null;
    socket.customerToken = "";
    socket.on("error", () => socket.terminate());
    socket.notifyOrder = async (event) => {
      const version = authVersion;
      try {
        const customer = await authenticateCustomer(room.tenantId, socket.customerToken);
        if (version !== authVersion || socket.readyState !== WebSocket.OPEN) return;
        if (!customer || Number(customer.id) !== socket.customerId) {
          socket.customerId = null;
          send(socket, { type: "customer.expired" });
          return;
        }
        if (['customer.messengers.changed', 'customer.profile.changed','customer.delivery.changed'].includes(event.event)) send(socket, {type:event.event});
        else send(socket, { type: "order.updated", order_id: Number(event.data.id), cursor: event.id });
      } catch (error) {
        console.error("Shop WebSocket session validation failed:", error.message);
        socket.close(1011, "Session validation failed");
      }
    };
    socket.on("message", async (raw) => {
      let message;
      try { message = JSON.parse(String(raw || "")); }
      catch (_) { socket.close(1008, "Invalid message"); return; }
      if (!message || typeof message !== "object" || Array.isArray(message)) {
        socket.close(1008, "Invalid message"); return;
      }
      try {
        if (message.type === "ping") send(socket, { type: "pong", ts: Date.now() });
        if (message.type === 'customer.delivery.check') {
          if (!socket.customerId) return;
          const version=authVersion;
          const [rows]=await db.query(`SELECT m.revision,d.address_id,d.slot_from,d.slot_to,d.in_subscription_list,a.address_icon,a.address_icon_selected
            FROM mkt_subscription_menus m LEFT JOIN (cust_subscription_delivery d JOIN cust_customer_addresses a
              ON a.tenant_id=d.tenant_id AND a.customer_id=d.customer_id AND a.id=d.address_id AND a.is_active=1)
              ON d.tenant_id=m.tenant_id AND d.store_id=m.store_id AND d.customer_id=?
            WHERE m.tenant_id=? AND m.store_id=? ORDER BY d.address_id`,[socket.customerId,room.tenantId,room.storeId]);
          const signature=JSON.stringify([Number(rows[0]?.revision || 0),...rows.filter(r=>r.address_id).map(r=>[String(r.address_id),r.slot_from,r.slot_to,Number(r.in_subscription_list),r.address_icon,Number(r.address_icon_selected)])]);
          if (version===authVersion && signature!==message.signature)
            send(socket,{type:'customer.delivery.changed',signature:message.signature});
          return;
        }
        if (message.type === "subscription.subscribe") {
          if (!socket.subscriptionActive) {
            socket.subscriptionActive=true;
            await sendSubscriptionVersions(room,socket);
            await sendRationChoices(room,socket);
          }
          return;
        }
        if (message.type === "catalog.prepared.subscribe") {
          socket.catalogSubscribed = true;
          socket.preparedCatalog = true;
          const catalog = await productPassports.readPublishedCatalog({ db, tenantId: room.tenantId, storeId: room.storeId, required: false });
          if (!catalog) {
            send(socket, { type: 'catalog.unavailable', error: 'CATALOG_NOT_PREPARED' });
            return;
          }
          send(socket, { type: 'catalog.published', catalog_id: catalog.id, revision: catalog.source_revision });
          send(socket, { type: 'catalog.state.changed', catalog_id: catalog.id, product_ids: Object.keys(catalog.refs.product || {}).map(Number) });
          return;
        }
        if (message.type === "catalog.sync") {
          if (catalogLoading) return;
          catalogLoading = true;
          socket.catalogSubscribed = true;
          try {
            const page = await catalogSync.getChanges({
              db, tenantId: room.tenantId, storeId: room.storeId, since: message.since, limit: 500,
            });
            if (page.reset_required) page.next_revision = await catalogSync.getManifest({
              db, tenantId: room.tenantId, storeId: room.storeId,
            });
            send(socket, { type: "catalog.changes", ...page });
          } finally { catalogLoading = false; }
          return;
        }
        if (message.type === "auth") {
          const version = ++authVersion;
          socket.customerId = null;
          socket.customerToken = String(message.customer_token || "").trim();
          const customer = socket.customerToken && authenticateCustomer
            ? await authenticateCustomer(room.tenantId, socket.customerToken) : null;
          if (version !== authVersion || socket.readyState !== WebSocket.OPEN) return;
          socket.customerId = customer ? Number(customer.id) : null;
          send(socket, { type: customer ? "customer.ready" : "customer.expired" });
          await sendRationChoices(room,socket);
        }
        if(message.type==='checkout.settings.get' && loadCheckoutSettings) {
          if(settingsLoading)return;
          settingsLoading=true;
          try {
            const settings=await loadCheckoutSettings({tenantId:room.tenantId,storeId:room.storeId});
            send(socket,{type:'checkout.settings.snapshot',data:settings});
          } finally { settingsLoading=false; }
          return;
        }
        if(['promo.event','promo.claim'].includes(message.type) && submitPromo){
          const requestId=String(message.request_id || '');
          if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) || !positiveId(message.body?.message_id)){
            socket.close(1008,'Invalid promo command');return;
          }
          if(promoRequests.has(requestId) || promoRequests.size>=16){send(socket,{type:'order.result',request_id:requestId,status:429,payload:{ok:false,error:'PROMO_COMMAND_BUSY'}});return;}
          promoRequests.add(requestId);
          let status=200;
          const response={status(code){status=code;return this;},cookie(){return this;},json(payload){send(socket,{type:'order.result',request_id:requestId,status,payload});return this;}};
          try{
            const token=String(message.customer_token || '').trim();
            const authenticated=!token || (token.startsWith('g_')?await require('../api/helpers/customerAuth').getGuest(db,room.tenantId,token,false,room.storeId):await authenticateCustomer(room.tenantId,token));
            if(!authenticated){response.status(401).json({ok:false,error:'UNAUTHORIZED'});return;}
            await submitPromo({headers:{'x-tenant-id':String(room.tenantId),'x-store-id':String(room.storeId),'x-customer-token':token,'x-promo-viewer':String(message.viewer_token || ''),'idempotency-key':requestId},query:{},body:message.body,promoCommandType:message.type},response);
          }catch(error){console.error('PROMO_COMMAND_FAILED:',error);response.status(500).json({ok:false,error:'PROMO_COMMAND_FAILED'});}
          finally{promoRequests.delete(requestId);}
          return;
        }
        if (message.type !== "order.create" || !submitOrder) return;
        const requestId = String(message.request_id || "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
          || !message.body || typeof message.body !== "object" || Array.isArray(message.body)) {
          socket.close(1008, "Invalid order command"); return;
        }
        if (commandRunning) {
          send(socket, { type: "order.result", request_id: requestId, status: 429, payload: { ok: false, error: "ORDER_SUBMISSION_BUSY" } });
          return;
        }
        commandRunning = true;
        let status = 200;
        const response = {
          status(code) { status = code; return this; },
          json(payload) { send(socket, { type: "order.result", request_id: requestId, status, payload }); return this; },
        };
        try {
          const token = String(message.customer_token || "").trim();
          const authenticated = !token || (token.startsWith('g_')
            ? await require('../api/helpers/customerAuth').getGuest(db,room.tenantId,token,false,room.storeId)
            : await authenticateCustomer(room.tenantId, token));
          if (!authenticated) {
            response.status(401).json({ ok: false, error: "UNAUTHORIZED" }); return;
          }
          await submitOrder({
            headers: {
              "x-tenant-id": String(room.tenantId), "x-store-id": String(room.storeId),
              "x-customer-token": token, "idempotency-key": requestId,
              "x-referral-code": String(message.referral_code || ""),
            },
            query: {}, body: message.body,
          }, response);
        } finally { commandRunning = false; }
      } catch (error) {
        console.error("Shop WebSocket message failed:", error.message);
        socket.close(1011, "Command failed");
      }
    });
    socket.on("close", () => { room.sockets.delete(socket); destroyRoom(room); });
  });

  const heartbeat = setInterval(() => {
    rooms.forEach((room) => room.sockets.forEach((socket) => {
      if (socket.isAlive === false) { socket.terminate(); return; }
      socket.isAlive = false;
      try { socket.ping(); } catch (_) { socket.terminate(); }
    }));
  }, 30000);
  heartbeat.unref?.();

  return { wss };
}

// Separate authenticated transport; stock rooms never carry personal order events.
function createOrdersWebSocketHub({ server, db, ordersEvents, authenticateCustomer }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const rooms = new Map();
  const send = (socket, message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  server.on("upgrade", (request, socket, head) => {
    let url;
    try { url = new URL(request.url, "http://localhost"); } catch (_) { return; }
    if (url.pathname !== "/api/orders-ws") return;
    const tenantId = positiveId(url.searchParams.get("tenant_id"));
    const storeId = positiveId(url.searchParams.get("store_id"));
    if (!tenantId || !storeId) { socket.destroy(); return; }
    if (request.headers.origin) {
      let origin;
      try { origin = new URL(request.headers.origin); } catch (_) { socket.destroy(); return; }
      if (origin.host !== request.headers.host) { socket.destroy(); return; }
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, { tenantId, storeId }));
  });
  wss.on("connection", (socket, scope) => {
    socket.isAlive = true;
    let room = null;
    let authenticating = false;
    let customerToken = "";
    const timeout = setTimeout(() => socket.close(1008, "Authentication required"), 5000);
    socket.on("pong", () => { socket.isAlive = true; });
    socket.on("error", () => socket.terminate());
    socket.on("message", async (raw) => {
      try {
        const message = JSON.parse(String(raw));
        if (!message || typeof message !== "object" || Array.isArray(message)) {
          socket.close(1008, "Invalid message"); return;
        }
        if (room) {
          if (message.type === "ping") send(socket, { type: "pong" });
          return;
        }
        if (authenticating) return;
        if (message.type !== "auth" || typeof message.customer_token !== "string") {
          socket.close(1008, "Invalid authentication"); return;
        }
        authenticating = true;
        customerToken = message.customer_token.trim();
        const customer = await authenticateCustomer(scope.tenantId, customerToken);
        const [stores] = await db.query("SELECT id FROM ten_stores WHERE tenant_id=? AND id=? LIMIT 1", [scope.tenantId, scope.storeId]);
        if (!customer || !stores.length) { socket.close(1008, "Unauthorized"); return; }
        if (socket.readyState !== WebSocket.OPEN) return;
        const key = `${scope.tenantId}:${scope.storeId}:${customer.id}`;
        room = rooms.get(key);
        if (!room) {
          room = { key, sockets: new Set(), unsubscribe: null };
          const targetRoom = room;
          targetRoom.unsubscribe = ordersEvents.subscribe(scope.tenantId, scope.storeId, (event) => {
            if (event.event !== "order.updated" || Number(event.data?.customer_id) !== Number(customer.id)) return;
            // Only an invalidation is sent. The owned public HTTP endpoint supplies the snapshot.
            targetRoom.sockets.forEach((client) => client.notifyOrder(event));
          });
          rooms.set(key, room);
        }
        socket.notifyOrder = async (event) => {
          try {
            const current = await authenticateCustomer(scope.tenantId, customerToken);
            if (!current || Number(current.id) !== Number(customer.id)) { socket.close(1008, "Session expired"); return; }
            send(socket, { type: "order.updated", order_id: Number(event.data.id), cursor: event.id });
          } catch (error) {
            console.error("Order WebSocket session validation failed:", error.message);
            socket.close(1011, "Session validation failed");
          }
        };
        room.sockets.add(socket);
        clearTimeout(timeout);
        send(socket, { type: "ready" });
      } catch (error) {
        if (error instanceof SyntaxError) socket.close(1008, "Invalid message");
        else {
          console.error("Order WebSocket authentication failed:", error.message);
          socket.close(1011, "Authentication unavailable");
        }
      }
    });
    socket.on("close", () => {
      clearTimeout(timeout);
      if (!room) return;
      room.sockets.delete(socket);
      if (!room.sockets.size) { room.unsubscribe?.(); rooms.delete(room.key); }
    });
  });
  const heartbeat = setInterval(() => {
    wss.clients.forEach((socket) => {
      if (!socket.isAlive) { socket.terminate(); return; }
      socket.isAlive = false;
      socket.ping();
    });
  }, 30000);
  heartbeat.unref?.();
  wss.on("close", () => clearInterval(heartbeat));
  return { wss };
}

// Admin commands use the existing authenticated HTTP handlers through a response adapter.
function createAdminOrderCommandsHub({ server, dispatch, ordersEvents }) {
  const { EventEmitter } = require('events');
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  server.on('upgrade', (request, socket, head) => {
    let url;
    try { url = new URL(request.url, 'http://localhost'); } catch (_) { return; }
    if (url.pathname !== '/api/admin/orders-ws') return;
    try {
      if (!request.headers.origin || new URL(request.headers.origin).host !== request.headers.host) { socket.destroy(); return; }
    } catch (_) { socket.destroy(); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws));
  });
  wss.on('connection', socket => {
    socket.isAlive = true;
    let running = false,printUnsubscribe=null,printAuthorizing=false;
    const dataSubscriptions = new Map();
    const dataRequests = new Map();
    socket.on('close', () => { dataSubscriptions.forEach(unsubscribe => unsubscribe()); dataSubscriptions.clear(); });
    socket.on('close',()=>printUnsubscribe?.());
    const send = value => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value)); };
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => { socket.isAlive = true; });
    send({ type: 'ready', checkout_commands: true, data_events: true });
    socket.on('message', async raw => {
      let message;
      try { message = JSON.parse(String(raw)); } catch (_) { socket.close(1008, 'Invalid command'); return; }
      if (['orders.unsubscribe', 'clients.unsubscribe', 'references.unsubscribe', 'banners.unsubscribe', 'promos.unsubscribe', 'meals.unsubscribe', 'bonuses.unsubscribe', 'print.unsubscribe'].includes(message?.type)) {
        const topic = message.type.split('.')[0];
        if (topic === 'print') { printUnsubscribe?.(); printUnsubscribe = null; }
        else { dataRequests.delete(topic); dataSubscriptions.get(topic)?.(); dataSubscriptions.delete(topic); }
        return;
      }
      if (['orders.subscribe', 'clients.subscribe', 'references.subscribe', 'banners.subscribe', 'promos.subscribe', 'meals.subscribe', 'bonuses.subscribe'].includes(message?.type)) {
        const topic = message.type.split('.')[0];
        if (typeof message.token !== 'string' || message.token.length > 8192 || !positiveId(message.store_id)) {
          socket.close(1008, 'Invalid subscription'); return;
        }
        const subscriptionRequest = {};
        dataRequests.set(topic, subscriptionRequest);
        const response = new EventEmitter();
        response.statusCode = 200; response.headersSent = false;
        response.status = code => { response.statusCode = code; return response; };
        response.setHeader = () => {}; response.getHeader = () => undefined;
        response.json = payload => {
          if (response.headersSent) return response;
          response.headersSent = true;
          const tenantId = positiveId(payload?.data?.tenant_id), storeId = positiveId(payload?.data?.store_id);
          if (response.statusCode >= 400 || !payload?.ok || !tenantId || !storeId) {
            send({ type: `${topic}.error`, error: payload?.error || 'SUBSCRIPTION_FORBIDDEN' });
            response.emit('finish'); return response;
          }
          if (socket.readyState === WebSocket.OPEN && dataRequests.get(topic) === subscriptionRequest) {
            dataSubscriptions.get(topic)?.();
            const channelStore = ['references', 'banners', 'bonuses'].includes(topic) ? 0 : storeId;
            const bonusTopic = topic === 'bonuses';
            const restricted = bonusTopic || payload.data.restricted === true;
            const accepts = event => topic === 'orders' ? /^order\./.test(event.event)
              : bonusTopic ? event.event === 'reference.changed'
                && (!event.data?.store_id || Number(event.data.store_id) === storeId)
                && event.data?.names?.some(name => ['bonus-config','client-benefits','bonus-reward-views'].includes(name))
              : topic === 'meals' ? event.event === 'subscription.schedule.changed'
              : topic === 'clients' ? event.event === 'client.changed'
              : topic === 'promos' ? ['promo.published','promo.stats.changed','promo.event.created','campaign.changed','client.changed'].includes(event.event)
              : topic==='banners' && event.event==='banner.stats.changed' && Number(event.data.store_id)===storeId
              || event.event === 'reference.changed' && (topic !== 'banners'
                || (event.data?.names?.includes('marketing-banners') && Number(event.data.store_id) === storeId));
            dataSubscriptions.set(topic, ordersEvents.subscribe(tenantId, channelStore, event => {
              if(topic==='meals' && event.data?.subscription_id && ['order.schedule','order.updated'].includes(event.event)){
                send({type:'meals.invalidate',cursor:event.id});
                return;
              }
              if (!accepts(event)) return;
              send(restricted ? { type: `${topic}.invalidate`, cursor: event.id,
                  ...(bonusTopic ? { config: event.data.names.includes('bonus-config') } : {}) }
                : { type: `${topic}.event`, event });
            }));
            const state = ordersEvents.inspectCursor(tenantId, channelStore, message.since);
            const epoch = ordersEvents.getEpoch();
            const reset = state.resetRequired || (message.epoch && message.epoch !== epoch);
            const changes = reset || restricted ? [] : ordersEvents.getChanges(tenantId, channelStore, message.since).filter(accepts);
            send({ type: `${topic}.ready`, epoch, cursor: state.currentCursor, changes,
              reset_required: reset || (restricted && state.currentCursor > Number(message.since || 0)) });
            const expiry = Number(JSON.parse(Buffer.from(message.token.split('.')[1], 'base64url').toString()).exp || 0);
            if (expiry) {
              const timer = setTimeout(() => socket.close(1008, 'Session expired'), Math.max(0, Math.min(2147483647, expiry * 1000 - Date.now())));
              timer.unref?.(); socket.once('close', () => clearTimeout(timer));
            }
          }
          response.emit('finish'); return response;
        };
        response.end = () => response.json({ ok: false, error: 'SUBSCRIPTION_EMPTY' });
        try { await dispatch(message, response); }
        catch (error) { console.error('Admin subscription failed:', error); send({ type: `${topic}.error`, error: 'SUBSCRIPTION_FAILED' }); }
        return;
      }
      if(message?.type==='print.subscribe'){
        if(printAuthorizing||printUnsubscribe)return;
        if(typeof message.token!=='string'||message.token.length>8192){socket.close(1008,'Invalid authentication');return;}
        printAuthorizing=true;
        const response=new EventEmitter();response.statusCode=200;response.headersSent=false;
        response.status=code=>{response.statusCode=code;return response;};
        response.setHeader=()=>{};response.getHeader=()=>undefined;
        response.json=payload=>{
          response.headersSent=true;
          const tenantId=Number(payload?.data?.tenant_id);
          if(response.statusCode>=400||!payload?.ok||!tenantId){socket.close(1008,'Unauthorized');response.emit('finish');return response;}
          if(socket.readyState===WebSocket.OPEN){
            printUnsubscribe=ordersEvents.subscribe(tenantId,0,event=>{
              if(event.event==='print.changed')send({type:'print.changed',cursor:event.id,...event.data});
            });
            // Token expiry closes the subscription; reconnect must authenticate again.
            const expiry=Number(JSON.parse(Buffer.from(message.token.split('.')[1],'base64url').toString()).exp||0);
            if(expiry){const timer=setTimeout(()=>socket.close(1008,'Session expired'),Math.max(0,Math.min(2147483647,expiry*1000-Date.now())));timer.unref?.();socket.once('close',()=>clearTimeout(timer));}
            send({type:'print.ready',cursor:ordersEvents.getCurrentCursor(tenantId,0)});
          }
          response.emit('finish');return response;
        };
        response.end=()=>response.json({ok:false});
        try{await dispatch(message,response);}catch(error){console.error('Print subscription failed:',error);socket.close(1011,'Authentication failed');}
        finally{printAuthorizing=false;}
        return;
      }
      if (!message || !['order.create', 'order.update'].includes(message.type)
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(message.request_id || ''))
          || !message.body || typeof message.body !== 'object' || Array.isArray(message.body)
          || !positiveId(message.store_id) || (message.type === 'order.update' && !positiveId(message.order_id))) {
        socket.close(1008, 'Invalid command'); return;
      }
      const reply = (status, payload) => send({ type: 'order.result', request_id: message.request_id, status, payload });
      if (running) { reply(429, { ok: false, error: 'ORDER_SUBMISSION_BUSY' }); return; }
      running = true;
      const response = new EventEmitter();
      response.statusCode = 200;
      response.headersSent = false;
      response.status = code => { response.statusCode = code; return response; };
      const headers = new Map();
      response.setHeader = (key, value) => headers.set(String(key).toLowerCase(), value);
      response.getHeader = key => headers.get(String(key).toLowerCase());
      response.json = payload => {
        if (response.headersSent) return response;
        response.headersSent = true;
        reply(response.statusCode, payload);
        response.emit('finish');
        return response;
      };
      response.end = () => response.json({ ok: false, error: 'SESSION_CLOSED' });
      try {
        await dispatch(message, response);
      } catch (error) {
        console.error('Admin order command failed:', error);
        response.status(500).json({ ok: false, error: 'ORDER_COMMAND_FAILED' });
      } finally {
        running = false;
      }
    });
  });
  const heartbeat = setInterval(() => {
    wss.clients.forEach(socket => {
      if (!socket.isAlive) { socket.terminate(); return; }
      socket.isAlive = false;
      socket.ping();
    });
  }, 30000);
  heartbeat.unref?.();
  wss.on('close', () => clearInterval(heartbeat));
  return { wss };
}

module.exports = { rationChoiceVersions, readSubscriptionVersions, createStockWebSocketHub, createOrdersWebSocketHub, createAdminOrderCommandsHub };

(() => {
  'use strict';
  const hash = new URLSearchParams(location.hash.slice(1));
  const tg = hash.has('tgWebAppData') || /^\/(?:tg-app|telegram\/app)\/?$/.test(location.pathname);
  const max = hash.has('WebAppData') || /^\/max-app\/?$/.test(location.pathname);
  if (!tg && !max) return;
  const provider = tg ? 'tg' : 'max';
  let token = '', customer = null, scope = null, boot = null, failure = null, operation = null;
  let generation = 0, lastApi = null;
  let initData = hash.get(tg ? 'tgWebAppData' : 'WebAppData') || '';
  const bridge = () => tg ? window.Telegram?.WebApp : window.WebApp;
  let bridgeLoading = null;
  function ensureBridge() {
    if (bridge()) return Promise.resolve();
    if (bridgeLoading) return bridgeLoading;
    bridgeLoading = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      const finish = () => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        if (bridge()) resolve();
        else {
          script.remove();
          reject(new Error('MINI_APP_BRIDGE_UNAVAILABLE'));
        }
      };
      const timer = setTimeout(finish,15000);
      script.src = tg ? 'https://telegram.org/js/telegram-web-app.js' : 'https://st.max.ru/js/max-web-app.js';
      script.onload = script.onerror = finish;
      document.head.appendChild(script);
    }).finally(() => { bridgeLoading = null; });
    return bridgeLoading;
  }
  // Start loading early; a protected action can retry a failed load.
  ensureBridge().catch(() => {});
  const body = extra => ({provider,init_data:initData,...extra});
  const apply = value => {
    token = value.token || '';
    customer = value.customer || null;
    window.dispatchEvent(new CustomEvent('shop:mini-app-authorized'));
    return customer;
  };
  function invalidate() {
    generation++;
    token = ''; customer = null; failure = null;
    boot = Promise.resolve(null);
  }
  function resetStore(storeId) {
    if (scope === storeId) return;
    scope = storeId;
    token = ''; customer = null; boot = null; failure = null;
    generation++;
  }
  function checkIdentity() {
    const current = bridge()?.initData;
    if (!current || current === initData) return;
    initData = current;
    token = ''; customer = null; boot = null; failure = null; generation++;
    window.dispatchEvent(new CustomEvent('shop:mini-app-authorized'));
  }
  async function bootstrap(api,storeId) {
    lastApi = api;
    checkIdentity();
    resetStore(storeId);
    if (failure?.message === 'MINI_APP_BRIDGE_UNAVAILABLE') {
      boot = null;
      failure = null;
    }
    const run = generation;
    if (!boot) boot = (async () => {
      try {
        await ensureBridge();
        initData = bridge()?.initData || initData;
        if (!initData) throw new Error('MINI_APP_DATA_REQUIRED');
        bridge()?.ready?.();
        const result = await api('/api/public/auth/mini-app/bootstrap',{method:'POST',body:body(),headers:{'x-store-id':String(storeId)},signal:AbortSignal.timeout(20000)});
        if (scope !== storeId || generation !== run) return null;
        return apply(result);
      } catch (error) {
        if (scope === storeId && generation === run) { token = ''; customer = null; failure = error; }
        return null;
      }
    })();
    return boot;
  }
  function nativeContact() {
    const app = bridge();
    if (typeof app?.requestContact !== 'function') return Promise.reject(new Error('MINI_APP_CONTACT_UNSUPPORTED'));
    if (!tg) return app.requestContact();
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(new Error('MINI_APP_CONTACT_TIMEOUT')),60000);
      try { app.requestContact(shared => { clearTimeout(timer); resolve(shared ? true : null); }); }
      catch (error) { clearTimeout(timer); reject(error); }
    });
  }
  async function contactWithGesture() {
    try { return await nativeContact(); }
    catch (error) {
      const code = String(error?.error?.code || error?.message || '');
      if (!/gesture|interaction|user.?action/i.test(code) || !window.AppModal) throw error;
      const content = document.createElement('div');
      content.className = 'shop-auth';
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn'; button.textContent = 'Подтвердить номер';
      content.append(button);
      return new Promise((resolve,reject) => {
        let completed = false;
        button.onclick = () => {
          button.disabled = true;
          // Call the native bridge directly inside the click handler.
          nativeContact().then(value => {
            completed = true; resolve(value); void window.AppModal.close('contact-complete');
          },reason => { completed = true; reject(reason); void window.AppModal.close('contact-error'); });
        };
        window.AppModal.open({title:'Подтверждение номера',content,onClose:() => { if (!completed) resolve(null); }});
      });
    }
  }
  async function authorize(action,api,storeId) {
    if (operation) return operation;
    operation = (async () => {
      await bootstrap(api,storeId);
      const run = generation;
      if (failure) throw failure;
      if (customer && !customer.is_guest) return customer;
      const operationInitData = initData;
      const operationBody = extra => ({provider,init_data:operationInitData,...extra});
      let requestId = null, completed = false;
      const status = extra => api('/api/public/auth/mini-app/contact/status',{
        method:'POST',body:operationBody({request_id:requestId,...extra}),headers:{'x-store-id':String(storeId)},signal:AbortSignal.timeout(20000)});
      try {
        const request = await api('/api/public/auth/mini-app/contact/start',{
          method:'POST',body:operationBody({action}),headers:{'x-store-id':String(storeId)},signal:AbortSignal.timeout(60000)});
        requestId = request.request_id;
        if (scope !== storeId || generation !== run) return null;
        const contact = await contactWithGesture();
        if (!contact || scope !== storeId || generation !== run) return null;
        const deadline = Date.now()+90000;
        let result = await status(tg ? {} : {contact});
        while (result.state === 'pending' && Date.now()<deadline && scope === storeId && generation === run) {
          await new Promise(resolve => setTimeout(resolve,700));
          result = await status({});
        }
        if (!result.token || scope !== storeId || generation !== run) return null;
        completed = true;
        return apply(result);
      } finally {
        if (requestId && !completed) await status({cancel:true});
      }
    })();
    try { return await operation; } finally { operation = null; }
  }
  window.ShopMiniApp = {active:true,provider,bootstrap,authorize,invalidate,
    get token() { checkIdentity(); return token; }, set token(value) { token = String(value || ''); },
    get customer() { return customer; }, set customer(value) { customer = value; }};
  let profileRefresh = null;
  function refreshVisibleProfile() {
    if (document.visibilityState==='visible' && lastApi && !profileRefresh) {
      if (token) profileRefresh = window.loadShopMeBootstrap({force:true}).catch(error => {
        if (error.httpStatus !== 401) console.error('MINI_APP_SESSION_CHECK_FAILED',error);
      }).finally(() => { profileRefresh = null; });
      else void bootstrap(lastApi,scope);
    }
  }
  document.addEventListener('visibilitychange',refreshVisibleProfile);
  window.addEventListener('focus',refreshVisibleProfile);
})();

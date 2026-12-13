function createOrdersEventsHub() {
  const epoch = require('crypto').randomUUID();
  const channels = new Map();
  const waiters = new Map();
  const subscribers = new Map();
  const MAX_EVENTS = 500;
  const LONG_POLL_MIN_TIMEOUT_MS = 1000;
  const LONG_POLL_MAX_TIMEOUT_MS = 25000;

  function getKey(tenantId, storeId) {
    return `${tenantId}:${storeId}`;
  }

  function getChannel(tenantId, storeId) {
    const key = getKey(tenantId, storeId);
    if (!channels.has(key)) {
      channels.set(key, { log: [], seq: 0 });
    }
    return channels.get(key);
  }

  function publish(tenantId, storeId, event, data) {
    const channel = getChannel(tenantId, storeId);
    channel.seq += 1;
    const payload = {
      id: channel.seq,
      event,
      data,
      ts: Date.now(),
    };
    if (event === 'campaign.changed') {
      publish(tenantId, 0, 'reference.changed', { names:['marketing-banners'], store_id:Number(storeId) });
    }

    channel.log.push(payload);
    if (channel.log.length > MAX_EVENTS) channel.log.shift();

    const key = getKey(tenantId, storeId);
    const listeners = subscribers.get(key);
    if (listeners) listeners.forEach((listener) => { try { listener(payload); } catch {} });
    const set = waiters.get(key);
    if (set && set.size) {
      Array.from(set).forEach((resolveWaiter) => {
        try { resolveWaiter({ timeout: false, cursor: payload.id }); } catch {}
      });
    }
    // Orders change personal usage limits, bonus balances and progress together.
    if ((event === 'order.created' || event === 'order.updated') && Number(data?.customer_id) > 0) {
      publish(tenantId, 0, 'reference.changed', { names: ['client-benefits'], customer_id: Number(data.customer_id) });
    }
  }

  function subscribe(tenantId, storeId, listener) {
    const key = getKey(tenantId, storeId);
    const set = subscribers.get(key) || new Set();
    set.add(listener);
    subscribers.set(key, set);
    return () => {
      set.delete(listener);
      if (!set.size) subscribers.delete(key);
    };
  }

  function getChanges(tenantId, storeId, since) {
    const channel = getChannel(tenantId, storeId);
    const lastId = Number(since || 0);
    if (!Number.isFinite(lastId) || lastId <= 0) return channel.log.slice();
    return channel.log.filter((evt) => evt.id > lastId);
  }

  function getCurrentCursor(tenantId, storeId) {
    const channel = getChannel(tenantId, storeId);
    return Number(channel.seq || 0);
  }

  function getOldestCursor(tenantId, storeId) {
    const channel = getChannel(tenantId, storeId);
    return Number(channel.log[0]?.id || 0);
  }

  function inspectCursor(tenantId, storeId, since) {
    const normalizedSince = Number(since || 0);
    const sinceCursor = Number.isFinite(normalizedSince) && normalizedSince > 0
      ? Math.trunc(normalizedSince)
      : 0;
    const currentCursor = getCurrentCursor(tenantId, storeId);
    const oldestCursor = getOldestCursor(tenantId, storeId);

    if (!(sinceCursor > 0)) {
      return {
        sinceCursor: 0,
        currentCursor,
        oldestCursor,
        resetRequired: false,
        reason: null,
      };
    }

    if (sinceCursor > currentCursor) {
      return {
        sinceCursor,
        currentCursor,
        oldestCursor,
        resetRequired: true,
        reason: "cursor_regressed",
      };
    }

    if (oldestCursor > 0 && sinceCursor < (oldestCursor - 1)) {
      return {
        sinceCursor,
        currentCursor,
        oldestCursor,
        resetRequired: true,
        reason: "cursor_gap",
      };
    }

    return {
      sinceCursor,
      currentCursor,
      oldestCursor,
      resetRequired: false,
      reason: null,
    };
  }

  function waitForChanges(tenantId, storeId, timeoutMs) {
    const key = getKey(tenantId, storeId);
    const timeout = Math.min(
      LONG_POLL_MAX_TIMEOUT_MS,
      Math.max(LONG_POLL_MIN_TIMEOUT_MS, Number(timeoutMs || 0) || 20000)
    );

    return new Promise((resolve) => {
      const set = waiters.get(key) || new Set();
      let done = false;

      const complete = (payload) => {
        if (done) return;
        done = true;
        set.delete(complete);
        if (!set.size) waiters.delete(key);
        clearTimeout(timer);
        resolve(payload || { timeout: true, cursor: getCurrentCursor(tenantId, storeId) });
      };

      set.add(complete);
      waiters.set(key, set);
      const timer = setTimeout(() => complete({ timeout: true, cursor: getCurrentCursor(tenantId, storeId) }), timeout);
    });
  }

  return {
    publish,
    getEpoch: () => epoch,
    getChanges,
    getCurrentCursor,
    getOldestCursor,
    inspectCursor,
    waitForChanges,
    subscribe,
  };
}

module.exports = { createOrdersEventsHub };

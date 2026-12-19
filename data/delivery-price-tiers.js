(function () {
const DELIVERY_PRICE_TIER_LIMIT = 20;

function normalizeDeliveryMoney(value) {
  if (value == null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Number(numeric.toFixed(2)));
}

function normalizeDeliveryEtaMinutes(value) {
  if (value == null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.round(numeric));
}

function normalizeDeliveryPriceTier(rawTier) {
  const source = rawTier && typeof rawTier === 'object' ? rawTier : {};
  const minOrderAmount = normalizeDeliveryMoney(source.min_order_amount);
  const deliveryCost = normalizeDeliveryMoney(source.delivery_cost);
  if (minOrderAmount === null || deliveryCost === null) return null;
  return {
    min_order_amount: minOrderAmount,
    delivery_cost: deliveryCost,
  };
}

function sortDeliveryPriceTiers(tiers) {
  return (Array.isArray(tiers) ? tiers : []).sort((left, right) => {
    if (left.min_order_amount !== right.min_order_amount) {
      return left.min_order_amount - right.min_order_amount;
    }
    if (Number(left.sort_order || 0) !== Number(right.sort_order || 0)) {
      return Number(left.sort_order || 0) - Number(right.sort_order || 0);
    }
    return left.delivery_cost - right.delivery_cost;
  });
}

function sanitizeDeliveryPriceTiers(rawTiers, options = {}) {
  const requiredError = String(options.requiredError || 'DELIVERY_PRICE_TIERS_REQUIRED');
  const limitError = String(options.limitError || 'DELIVERY_PRICE_TIERS_LIMIT');
  const list = Array.isArray(rawTiers) ? rawTiers : [];
  const normalized = [];
  for (const tier of list) {
    const nextTier = normalizeDeliveryPriceTier(tier);
    if (!nextTier) continue;
    normalized.push(nextTier);
  }
  if (!normalized.length) {
    return { ok: false, error: requiredError };
  }
  if (normalized.length > DELIVERY_PRICE_TIER_LIMIT) {
    return { ok: false, error: limitError };
  }
  sortDeliveryPriceTiers(normalized);
  return {
    ok: true,
    items: normalized.map((tier, index) => ({
      ...tier,
      sort_order: index,
    })),
  };
}

function normalizeDeliveryPriceTiersForOutput(rawTiers) {
  const list = Array.isArray(rawTiers) ? rawTiers : [];
  const normalized = list.map((tier, index) => ({
    min_order_amount: normalizeDeliveryMoney(tier && tier.min_order_amount) ?? 0,
    delivery_cost: normalizeDeliveryMoney(tier && tier.delivery_cost) ?? 0,
    sort_order: tier && tier.sort_order != null ? Number(tier.sort_order) : index,
  }));
  return sortDeliveryPriceTiers(normalized);
}

function summarizeDeliveryPriceTiers(rawTiers, subtotal) {
  const amount = Math.max(0, Number(subtotal || 0) || 0);
  const tiers = normalizeDeliveryPriceTiersForOutput(rawTiers);
  if (!tiers.length) {
    return {
      min_order_amount: 0,
      delivery_cost: 0,
      free_delivery_from: null,
      matched_tier: null,
    };
  }

  const firstTier = tiers[0] || {};
  let matchedTier = firstTier;
  tiers.forEach((tier) => {
    const minOrderAmount = Number(tier && tier.min_order_amount || 0);
    if (amount >= minOrderAmount) {
      matchedTier = tier;
    }
  });

  const freeTier = freeDeliveryTier(tiers);
  return {
    min_order_amount: Number(firstTier.min_order_amount || 0),
    delivery_cost: Number(matchedTier && matchedTier.delivery_cost || 0),
    free_delivery_from: freeTier ? Number(freeTier.min_order_amount || 0) : null,
    matched_tier: matchedTier || null,
  };
}

function buildLegacyDeliveryPriceTiers(source) {
  const deliveryCost = normalizeDeliveryMoney(source && source.delivery_cost);
  const minOrderAmount = normalizeDeliveryMoney(source && source.min_order_amount);
  const freeDeliveryFrom = normalizeDeliveryMoney(source && source.free_delivery_from);
  const tiers = [{
    min_order_amount: minOrderAmount ?? 0,
    delivery_cost: deliveryCost ?? 0,
    sort_order: 0,
  }];
  if (freeDeliveryFrom != null) {
    tiers.push({
      min_order_amount: freeDeliveryFrom,
      delivery_cost: 0,
      sort_order: 1,
    });
  }
  return normalizeDeliveryPriceTiersForOutput(tiers);
}

function deriveLegacyDeliveryFieldsFromTiers(rawTiers) {
  const summary = summarizeDeliveryPriceTiers(rawTiers, 0);
  return {
    delivery_cost: Number(summary.delivery_cost || 0),
    min_order_amount: Number(summary.min_order_amount || 0),
    free_delivery_from: summary.free_delivery_from != null ? Number(summary.free_delivery_from) : null,
  };
}

function readRules(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

// A zero starting price does not imply free shipping above a later paid tier.
function freeDeliveryTier(tiers) {
  let free = null;
  for (const tier of tiers) free = Number(tier.delivery_cost) === 0 ? free || tier : null;
  return free;
}

function basePrice(settings, zone) {
  const local = zone?.delivery_rules;
  if (local?.base_price != null) return local.base_price;
  if (local?.inherit === false && !Object.hasOwn(local,'base_price')) {
    return normalizeDeliveryMoney(zone.price_tiers?.[0]?.delivery_cost);
  }
  return normalizeDeliveryMoney(settings?.price_tiers?.[0]?.delivery_cost ?? settings?.delivery_cost);
}

function validRules(rules, scope) {
  if (rules == null) return true;
  const amount = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 99999999 && normalizeDeliveryMoney(n) === n;
  if (typeof rules !== 'object' || Array.isArray(rules)) return false;
  return Object.entries(rules).every(([key, rule]) => {
    if (key === 'base_price' && scope === 'zone') return rule === null || amount(rule);
    if (key === 'inherit' && scope === 'zone') return typeof rule === 'boolean';
    if (!(scope === 'plan' ? ['subscription'] : ['base','asap','at_time','on_date','subscription']).includes(key)) return false;
    if (!rule || (rule.minimum != null && !amount(rule.minimum))) return false;
    if (rule.mode === 'base_price') return key === 'asap';
    if (rule.mode === 'fixed') return amount(rule.cost);
    if (rule.mode === 'tiers') {
      const rows = rule.tiers;
      return Array.isArray(rows) && rows.length > 0 && rows.length <= DELIVERY_PRICE_TIER_LIMIT &&
        rows.every((row,i) => amount(row?.min_order_amount) && amount(row.delivery_cost) &&
          (i ? row.min_order_amount > rows[i-1].min_order_amount : row.min_order_amount === 0));
    }
    return rule.mode === 'free' || rule.mode === 'inherit' ||
      (scope === 'zone' && key !== 'base' && rule.mode === 'parent');
  });
}

// Keep the first threshold equal to the effective minimum for existing consumers.
function resolveTariff(settings, zone, code, subtotal) {
  const general = settings?.delivery_rules || {};
  const local = zone?.delivery_rules || {};
  const subscription = code === 'subscription' && settings?.subscription_rule;
  const useZone = zone && local.inherit === false && local[code]?.mode !== 'parent';
  const source = useZone ? zone : settings;
  const rules = useZone ? local : general;
  const base = rules.base;
  const selected = subscription && subscription.mode !== 'inherit' ? subscription : rules[code];
  const tariff = selected && selected.mode !== 'inherit' ? selected : base;
  const original = normalizeDeliveryPriceTiersForOutput(source?.price_tiers);
  const minimum = selected?.minimum ?? base?.minimum ?? original[0]?.min_order_amount ?? 0;
  let rows = original;
  const price = basePrice(settings,zone);
  if (tariff?.mode === 'base_price' && price != null) {
    rows = [{min_order_amount:0,delivery_cost:price}];
  } else if (zone && price != null && original.length && (!tariff || tariff.mode === 'inherit')) {
    original[0].delivery_cost = price;
  }
  if (tariff?.mode === 'tiers') rows = tariff.tiers;
  if (tariff?.mode === 'free' || tariff?.mode === 'fixed') {
    rows = [{min_order_amount:0,delivery_cost:tariff.mode === 'free' ? 0 : tariff.cost}];
  }
  if (!rows.length) return null;
  const first = summarizeDeliveryPriceTiers(rows,minimum);
  const price_tiers = [{min_order_amount:minimum,delivery_cost:first.delivery_cost},
    ...rows.filter(row => row.min_order_amount > minimum)];
  const {delivery_cost,min_order_amount,free_delivery_from} = summarizeDeliveryPriceTiers(price_tiers,subtotal);
  return {price_tiers,delivery_cost,min_order_amount,free_delivery_from};
}

const deliveryPricing = {
  readRules, validRules, resolveTariff, basePrice, freeDeliveryTier,
  DELIVERY_PRICE_TIER_LIMIT,
  buildLegacyDeliveryPriceTiers,
  deriveLegacyDeliveryFieldsFromTiers,
  normalizeDeliveryEtaMinutes,
  normalizeDeliveryMoney,
  normalizeDeliveryPriceTier,
  normalizeDeliveryPriceTiersForOutput,
  sanitizeDeliveryPriceTiers,
  summarizeDeliveryPriceTiers,
};
if (typeof module !== 'undefined' && module.exports) module.exports = deliveryPricing;
else window.DeliveryPricing = deliveryPricing;
})();

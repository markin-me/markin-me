'use strict';

const CHANNELS = ['storefront', 'telegram', 'max'];

function campaignRecipientChannels(message) {
  const raw = message?.recipient_channels ?? message?.recipient_channels_json;
  const source = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return Object.fromEntries(CHANNELS.map((channel) => {
    const audience = source?.[channel] || message || {};
    const mode = audience.recipient_mode === 'selected' ? 'selected' : 'all';
    const ids = Array.isArray(audience.recipient_ids) ? audience.recipient_ids : [];
    return [channel, {
      recipient_mode: mode,
      recipient_ids: mode === 'selected' ? [...new Set(ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))] : [],
    }];
  }));
}

module.exports = { CHANNELS, campaignRecipientChannels };

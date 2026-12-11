'use strict';
const express = require('express');
const banners = require('../../services/marketing-banners');

module.exports = function makeAdminBannersRouter({ db, helpers, can, ordersEvents }) {
  const router = express.Router();
  router.get('/', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const data = await banners.readBanners(db, helpers.getTenantId(req), helpers.getStoreId(req));
      const [create, update] = await Promise.all(['create', 'update'].map(action => can(req.user, `marketing.banners.${action}`)));
      res.json({ ok: true, data, canImportLegacy: create.allowed && update.allowed });
    } catch (error) {
      console.error('BANNERS_READ_FAILED:', error);
      res.status(500).json({ ok: false, error: 'BANNERS_READ_FAILED' });
    }
  });
  router.put('/', async (req, res) => {
    const tenantId = helpers.getTenantId(req), storeId = helpers.getStoreId(req);
    try {
      const data = await banners.saveBanners(db, tenantId, storeId, req.body || {}, async changes => {
        for (const action of ['create', 'delete']) if (changes[action]) {
          const grant = await can(req.user, `marketing.banners.${action}`);
          if (!grant.allowed) throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
        }
      });
      await banners.notifyBannersChanged({ db, tenantId, storeId, ordersEvents });
      res.json({ ok: true, data });
    } catch (error) {
      console.error('BANNERS_SAVE_FAILED:', error);
      res.status(error.statusCode || 500).json({ ok: false, error: error.statusCode ? error.message : 'BANNERS_SAVE_FAILED' });
    }
  });
  return router;
};

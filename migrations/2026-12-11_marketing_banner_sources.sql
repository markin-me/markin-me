-- Apply manually after marketing_banners.sql and marketing_banners_16x9.sql.
ALTER TABLE mkt_banners
  ADD COLUMN source_type VARCHAR(32) NULL,
  ADD COLUMN source_id BIGINT UNSIGNED NULL,
  ADD UNIQUE KEY uq_banner_source (tenant_id,store_id,source_type,source_id);
ALTER TABLE mkt_subscription_storefront_settings
  ADD COLUMN stories_use_as_banner TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE mkt_important_messages
  ADD COLUMN use_as_banner TINYINT(1) NOT NULL DEFAULT 0;

START TRANSACTION;
INSERT INTO mkt_banners (tenant_id,store_id,banner_id,source_type,source_id,content_json)
SELECT tenant_id,store_id,'subscription','subscription',id,
  JSON_OBJECT('id','subscription','type','hero','contentType','subscription',
    'title',COALESCE(title,'Подписка'),'description','','aspectRatio','16:9',
    'photos',JSON_ARRAY(),'previewPhoto','','contentImage','','slides',JSON_ARRAY(),
    'previewMode','source','createdAt',UNIX_TIMESTAMP()*1000)
FROM mkt_subscription_storefront_settings WHERE use_as_banner=1
ON DUPLICATE KEY UPDATE source_type=VALUES(source_type),source_id=VALUES(source_id);
UPDATE mkt_banners SET content_json=JSON_SET(content_json,
  '$.contentType',COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content_json,'$.contentType')),'photo'),
  '$.previewPhoto',COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content_json,'$.previewPhoto')),JSON_UNQUOTE(JSON_EXTRACT(content_json,'$.photos[0]')),''),
  '$.contentImage',COALESCE(JSON_UNQUOTE(JSON_EXTRACT(content_json,'$.contentImage')),JSON_UNQUOTE(JSON_EXTRACT(content_json,'$.photos[0]')),''));
UPDATE mkt_banner_settings SET revision=revision+1;
COMMIT;

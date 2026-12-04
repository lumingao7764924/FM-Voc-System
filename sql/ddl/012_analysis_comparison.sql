-- review_semantic.analysis_comparison + review_control.comparison_share_link
-- 已有环境只跑本文件。名称写在 analysis_batch.filter_snapshot_json 的 _title，无需改批次表。

CREATE TABLE IF NOT EXISTS `feimei-product-voc.review_semantic.analysis_comparison` (
  comparison_id STRING NOT NULL OPTIONS(description = '一次对比分析 ID'),
  title STRING NOT NULL OPTIONS(description = '用户填写的对比名称'),
  left_batch_id STRING NOT NULL OPTIONS(description = '基准期 analysis_batch.batch_id'),
  right_batch_id STRING NOT NULL OPTIONS(description = '对比期 analysis_batch.batch_id'),
  left_label STRING NOT NULL,
  right_label STRING NOT NULL,
  left_total INT64 NOT NULL,
  right_total INT64 NOT NULL,
  report_json STRING NOT NULL OPTIONS(description = '对比报告 JSON（总览、归因、产品、每日趋势）'),
  created_by STRING OPTIONS(description = '触发人 username'),
  created_at TIMESTAMP NOT NULL
)
OPTIONS(description = '两批差评分析的对比快照；明细不重复存评论原文');

CREATE TABLE IF NOT EXISTS `feimei-product-voc.review_control.comparison_share_link` (
  share_token STRING NOT NULL OPTIONS(description = '对外短链 token，不暴露 comparison_id'),
  comparison_id STRING NOT NULL OPTIONS(description = '关联 analysis_comparison.comparison_id'),
  created_by STRING OPTIONS(description = '创建人 username'),
  created_at TIMESTAMP NOT NULL,
  expires_at TIMESTAMP NOT NULL OPTIONS(description = '过期时间（创建后 7 天）')
)
OPTIONS(description = '对比分析报告公开分享短链；凭 token 免登录读报告');

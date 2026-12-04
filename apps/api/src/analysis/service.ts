import { randomUUID } from 'node:crypto';
import type {
  AccessPolicy,
  AnalysisBatchCreateInput,
  AnalysisBatchDetail,
  AnalysisBatchSummary,
  AnalysisRunStatus,
  IssueTaxonomyItem,
} from '@voc/shared';
import { DEFAULT_TAXONOMY_VERSION } from '@voc/shared';
import { env } from '../config.js';
import { sha256Hex } from '../crypto.js';
import { listReviewRowsForExport } from '../review/store.js';
import { listTaxonomy } from '../taxonomy/store.js';
import { buildAnalysisWorkbook, readAnalysisWorkbook, type AnalysisSheetRow } from './fromExportWorkbook.js';
import { isLlmConfigured, llmClassifyReview, llmClassifyReviews, LLM_PROMPT_VERSION } from './llmClassify.js';
import {
  deriveBatchStatus,
  effectiveNegativeRatingBounds,
  getMemoryBatch,
  loadBatchDetail,
  memoryCountFormalIssues,
  memoryListRunsByBatch,
  persistFinishedBatch,
  persistFinishedRunsBulk,
  upsertMemoryBatch,
  type MemIssue,
  type MemRun,
  type MemSegment,
} from './store.js';
import type { ClassifyResult } from './types.js';

/** 每批约 100 条，多批同时发出。2000 条大约二十次请求，而不是几十上百次。 */
const AI_BATCH_SIZE = 100;
const AI_CONCURRENCY = 8;
const AI_BATCH_TIMEOUT_MS = 240_000;
const MODEL_TEXT_LIMIT = 1800;
const NO_REASON_L1 = 'l1_other';
const NO_REASON_L2 = 'l2_no_reason';

type PreparedRun = { run: MemRun; segments: MemSegment[]; issues: MemIssue[] };
const pendingRowsByBatch = new Map<string, AnalysisSheetRow[]>();

function nowIso() {
  return new Date().toISOString();
}

/** 0 = 当前筛选全量。显式 maxReviews 与环境变量上限同时存在时取更小的那个。 */
function resolveAnalysisLimit(requested: number | undefined): number {
  const asked = Number(requested);
  const hasAsk = Number.isFinite(asked) && asked > 0;
  const ceiling = env.analysisMaxReviews;
  if (hasAsk && ceiling > 0) return Math.min(Math.floor(asked), ceiling);
  if (hasAsk) return Math.floor(asked);
  if (ceiling > 0) return ceiling;
  return 0;
}

function clipEvidence(text: string): string {
  const cps = [...text.trim()];
  return cps.length <= 500 ? cps.join('') : cps.slice(0, 500).join('');
}

function clipForModel(text: string): string {
  const cps = [...text.trim()];
  return cps.length <= MODEL_TEXT_LIMIT ? cps.join('') : cps.slice(0, MODEL_TEXT_LIMIT).join('');
}

function errorCode(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.slice(0, 180) || 'classify_error';
}

function modelVersions(): { modelVersion: string; promptVersion: string } {
  return {
    modelVersion: env.llmModel || 'llm-unconfigured',
    promptVersion: LLM_PROMPT_VERSION,
  };
}

function makeRun(input: {
  row: AnalysisSheetRow;
  batchId: string;
  taxonomyVersion: string;
  finishedAt: string;
  status: AnalysisRunStatus;
  error: string | null;
}): MemRun {
  const versions = modelVersions();
  return {
    analysis_run_id: randomUUID(),
    review_id: input.row.reviewId,
    review_version_id: input.row.reviewVersionId,
    batch_id: input.batchId,
    input_hash: sha256Hex(
      JSON.stringify({
        text: input.row.reviewText,
        taxonomyVersion: input.taxonomyVersion,
        modelVersion: versions.modelVersion,
        promptVersion: versions.promptVersion,
      }),
    ),
    model_version: versions.modelVersion,
    prompt_version: versions.promptVersion,
    taxonomy_version: input.taxonomyVersion,
    analysis_status: input.status,
    started_at: input.finishedAt,
    finished_at: input.finishedAt,
    error_code: input.error,
    review_text: input.row.reviewText,
  };
}

function noReasonIssue(input: {
  row: AnalysisSheetRow;
  runId: string;
  segmentId: string;
  taxonomy: IssueTaxonomyItem[];
  taxonomyVersion: string;
  evidence: string;
}): MemIssue {
  const l2 = input.taxonomy.find((item) => item.issueId === NO_REASON_L2);
  const l1 = input.taxonomy.find((item) => item.issueId === NO_REASON_L1);
  const versions = modelVersions();
  return {
    review_issue_id: randomUUID(),
    review_id: input.row.reviewId,
    review_version_id: input.row.reviewVersionId,
    segment_id: input.segmentId,
    analysis_run_id: input.runId,
    issue_l1_id: l1?.issueId || NO_REASON_L1,
    issue_l2_id: l2?.issueId || NO_REASON_L2,
    issue_l3_id: null,
    issue_polarity: 'negative',
    severity_level: l2?.defaultSeverity ?? l1?.defaultSeverity ?? 1,
    responsible_domain: l2?.issueOwnerTeam ?? l1?.issueOwnerTeam ?? 'ops',
    evidence_quote_original: input.evidence,
    evidence_quote_translated: null,
    classification_confidence: 1,
    cluster_id: null,
    is_new_issue_candidate: false,
    is_safety_related: false,
    is_product_controllable: l2?.isProductControllable ?? l1?.isProductControllable ?? null,
    model_version: versions.modelVersion,
    prompt_version: versions.promptVersion,
    taxonomy_version: input.taxonomyVersion,
  };
}

/** 没有正文的差评不调用模型，直接归到无理由。 */
function prepareBlankRun(
  row: AnalysisSheetRow,
  batchId: string,
  taxonomy: IssueTaxonomyItem[],
  taxonomyVersion: string,
  finishedAt: string,
): PreparedRun {
  const run = makeRun({ row, batchId, taxonomyVersion, finishedAt, status: 'succeeded', error: null });
  const segmentId = randomUUID();
  const evidence = '无正文';
  return {
    run,
    segments: [
      {
        segment_id: segmentId,
        review_id: row.reviewId,
        review_version_id: row.reviewVersionId,
        analysis_run_id: run.analysis_run_id,
        segment_index: 0,
        segment_text_original: evidence,
        segment_text_translated_cn: null,
        segment_text_translated_en: null,
        aspect_term: null,
        opinion_term: null,
        sentiment: 'negative',
        sentiment_score: null,
        evidence_start: 0,
        evidence_end: [...evidence].length,
        segment_confidence: 1,
        model_version: run.model_version,
        prompt_version: run.prompt_version,
      },
    ],
    issues: [
      noReasonIssue({
        row,
        runId: run.analysis_run_id,
        segmentId,
        taxonomy,
        taxonomyVersion,
        evidence,
      }),
    ],
  };
}

function prepareFromModel(
  row: AnalysisSheetRow,
  result: ClassifyResult,
  batchId: string,
  taxonomy: IssueTaxonomyItem[],
  taxonomyVersion: string,
  finishedAt: string,
): PreparedRun {
  const versions = modelVersions();
  const run = makeRun({
    row,
    batchId,
    taxonomyVersion,
    finishedAt,
    status: result.hasSafety ? 'pending_review' : 'succeeded',
    error: null,
  });
  run.model_version = result.modelVersion || versions.modelVersion;
  run.prompt_version = result.promptVersion || versions.promptVersion;
  const segments: MemSegment[] = result.segments.map((segment) => ({
    segment_id: segment.segmentId,
    review_id: row.reviewId,
    review_version_id: row.reviewVersionId,
    analysis_run_id: run.analysis_run_id,
    segment_index: segment.segmentIndex,
    segment_text_original: clipEvidence(segment.segmentTextOriginal) || '无正文',
    segment_text_translated_cn: null,
    segment_text_translated_en: null,
    aspect_term: segment.aspectTerm,
    opinion_term: segment.opinionTerm,
    sentiment: segment.sentiment,
    sentiment_score: null,
    evidence_start: segment.evidenceStart,
    evidence_end: segment.evidenceEnd,
    segment_confidence: segment.segmentConfidence,
    model_version: run.model_version,
    prompt_version: run.prompt_version,
  }));
  const issues: MemIssue[] = result.issues.map((issue) => ({
    review_issue_id: issue.reviewIssueId,
    review_id: row.reviewId,
    review_version_id: row.reviewVersionId,
    segment_id: issue.segmentId,
    analysis_run_id: run.analysis_run_id,
    issue_l1_id: issue.issueL1Id,
    issue_l2_id: issue.issueL2Id,
    issue_l3_id: issue.issueL3Id,
    issue_polarity: issue.issuePolarity,
    severity_level: issue.severityLevel,
    responsible_domain: issue.responsibleDomain,
    evidence_quote_original: clipEvidence(issue.evidenceQuoteOriginal) || '无正文',
    evidence_quote_translated: null,
    classification_confidence: issue.classificationConfidence,
    cluster_id: null,
    is_new_issue_candidate: false,
    is_safety_related: issue.isSafetyRelated,
    is_product_controllable: issue.isProductControllable,
    model_version: run.model_version,
    prompt_version: run.prompt_version,
    taxonomy_version: taxonomyVersion,
  }));
  if (!issues.length) {
    const segmentId = String(segments[0]?.segment_id ?? randomUUID());
    if (!segments.length) {
      segments.push({
        segment_id: segmentId,
        review_id: row.reviewId,
        review_version_id: row.reviewVersionId,
        analysis_run_id: run.analysis_run_id,
        segment_index: 0,
        segment_text_original: clipEvidence(row.reviewText) || '无正文',
        segment_text_translated_cn: null,
        segment_text_translated_en: null,
        aspect_term: null,
        opinion_term: null,
        sentiment: 'negative',
        sentiment_score: null,
        evidence_start: 0,
        evidence_end: [...clipEvidence(row.reviewText)].length,
        segment_confidence: 0.35,
        model_version: run.model_version,
        prompt_version: run.prompt_version,
      });
    }
    issues.push(
      noReasonIssue({
        row,
        runId: run.analysis_run_id,
        segmentId,
        taxonomy,
        taxonomyVersion,
        evidence: clipEvidence(row.reviewText) || '无正文',
      }),
    );
  }
  return { run, segments, issues };
}

function prepareFailedRun(
  row: AnalysisSheetRow,
  batchId: string,
  taxonomyVersion: string,
  finishedAt: string,
  error: string,
): PreparedRun {
  return {
    run: makeRun({
      row,
      batchId,
      taxonomyVersion,
      finishedAt,
      status: 'failed',
      error,
    }),
    segments: [],
    issues: [],
  };
}

async function classifySlice(
  rows: { reviewId: string; reviewText: string }[],
  taxonomy: IssueTaxonomyItem[],
  out: Map<string, { result: ClassifyResult | null; error: string | null }>,
): Promise<void> {
  if (!rows.length) return;
  if (rows.length === 1) {
    const row = rows[0]!;
    try {
      const result = await llmClassifyReview({ reviewText: row.reviewText, taxonomy });
      out.set(row.reviewId, { result, error: null });
    } catch (err) {
      out.set(row.reviewId, { result: null, error: errorCode(err) });
    }
    return;
  }

  let misses = rows;
  try {
    const batch = await llmClassifyReviews({
      reviews: rows,
      taxonomy,
      timeoutMs: AI_BATCH_TIMEOUT_MS,
    });
    const byId = new Map(batch.map((item) => [item.reviewId, item]));
    misses = [];
    for (const row of rows) {
      const hit = byId.get(row.reviewId);
      if (hit?.result) out.set(row.reviewId, { result: hit.result, error: null });
      else misses.push(row);
    }
  } catch (err) {
    console.error(`[analysis] batch classify failed size=${rows.length}`, err);
  }

  if (!misses.length) return;
  const mid = Math.ceil(misses.length / 2);
  await classifySlice(misses.slice(0, mid), taxonomy, out);
  await classifySlice(misses.slice(mid), taxonomy, out);
}

async function classifyWithModel(
  rows: AnalysisSheetRow[],
  taxonomy: IssueTaxonomyItem[],
): Promise<Map<string, { result: ClassifyResult | null; error: string | null }>> {
  const clipped = rows.map((row) => ({
    reviewId: row.reviewId,
    reviewText: clipForModel(row.reviewText),
  }));
  const out = new Map<string, { result: ClassifyResult | null; error: string | null }>();
  await classifySlice(clipped, taxonomy, out);
  return out;
}

export async function createAnalysisBatch(input: {
  filters: AnalysisBatchCreateInput;
  access?: AccessPolicy;
  createdBy?: string;
}): Promise<AnalysisBatchSummary> {
  const { title: rawTitle, ...filters } = input.filters;
  const title = (rawTitle ?? '').trim().slice(0, 40);
  if (!title) {
    const err = new Error('请填写分析名称') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  const limit = resolveAnalysisLimit(filters.maxReviews);
  const rating = effectiveNegativeRatingBounds(filters);
  let rows = await listReviewRowsForExport({
    ...filters,
    ratingMin: rating.ratingMin,
    ratingMax: rating.ratingMax,
    access: input.access,
  });
  if (limit > 0) rows = rows.slice(0, limit);

  const buffer = await buildAnalysisWorkbook(rows);
  const sheetRows = await readAnalysisWorkbook(buffer);

  const tax = await listTaxonomy({});
  const taxonomyVersion = tax.taxonomyVersion || DEFAULT_TAXONOMY_VERSION;
  const versions = modelVersions();
  const batchId = randomUUID();
  const createdAt = nowIso();
  const llmReady = isLlmConfigured();
  const canRun = sheetRows.length > 0 && llmReady;
  if (canRun) pendingRowsByBatch.set(batchId, sheetRows);

  const summary: AnalysisBatchSummary = {
    batchId,
    title,
    status: canRun ? 'queued' : 'failed',
    total: sheetRows.length,
    succeeded: 0,
    failed: canRun ? 0 : Math.max(sheetRows.length, 1),
    pendingReview: 0,
    formalIssueCount: 0,
    modelVersion: versions.modelVersion,
    promptVersion: versions.promptVersion,
    taxonomyVersion,
    dryRun: env.importDryRun,
    createdAt,
    finishedAt: canRun ? null : createdAt,
    errorMessage: !sheetRows.length
      ? '当前筛选下没有可分析的差评（需 1～3 星）'
      : !llmReady
        ? '未配置模型，无法阅读正文并归类'
        : null,
    createdBy: input.createdBy?.trim() || null,
    filterSnapshot: {
      ...filters,
      ...(limit > 0 ? { maxReviews: limit } : { maxReviews: undefined }),
    },
    reviewIds: sheetRows.map((row) => row.reviewId),
  };
  upsertMemoryBatch(summary);
  if (!canRun) await persistFinishedBatch(summary);
  return summary;
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  if (!items.length) return;
  let cursor = 0;
  const size = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await worker(items[index]);
      }
    }),
  );
}

function tally(items: PreparedRun[], counts: { succeeded: number; failed: number; pendingReview: number }) {
  for (const item of items) {
    if (item.run.analysis_status === 'failed') counts.failed += 1;
    else if (item.run.analysis_status === 'pending_review') counts.pendingReview += 1;
    else counts.succeeded += 1;
  }
}

export async function processAnalysisBatch(batchId: string): Promise<void> {
  const batch = getMemoryBatch(batchId);
  const rows = pendingRowsByBatch.get(batchId) ?? [];
  pendingRowsByBatch.delete(batchId);
  if (!batch || batch.total === 0 || !rows.length) return;

  upsertMemoryBatch({ ...batch, status: 'running' });
  const counts = { succeeded: 0, failed: 0, pendingReview: 0 };
  const taxonomyVersion = batch.taxonomyVersion;

  try {
    const tax = await listTaxonomy({});
    const blanks = rows.filter((row) => !row.reviewText.trim());
    const texts = rows.filter((row) => row.reviewText.trim());
    const finishedAt = nowIso();

    for (let i = 0; i < blanks.length; i += 400) {
      const prepared = blanks
        .slice(i, i + 400)
        .map((row) => prepareBlankRun(row, batchId, tax.items, taxonomyVersion, finishedAt));
      await persistFinishedRunsBulk(prepared);
      tally(prepared, counts);
      refreshBatchCounts(batchId, counts);
    }

    const chunks: AnalysisSheetRow[][] = [];
    for (let i = 0; i < texts.length; i += AI_BATCH_SIZE) {
      chunks.push(texts.slice(i, i + AI_BATCH_SIZE));
    }

    await runPool(chunks, AI_CONCURRENCY, async (chunk) => {
      const at = nowIso();
      const modelRows = chunk.map((row) => ({ ...row, reviewText: clipForModel(row.reviewText) }));
      let prepared: PreparedRun[];
      try {
        const classified = await classifyWithModel(modelRows, tax.items);
        prepared = modelRows.map((row) => {
          const hit = classified.get(row.reviewId);
          if (hit?.result) {
            return prepareFromModel(row, hit.result, batchId, tax.items, taxonomyVersion, at);
          }
          return prepareFailedRun(row, batchId, taxonomyVersion, at, hit?.error || 'classify_error');
        });
        await persistFinishedRunsBulk(prepared);
      } catch (err) {
        console.error(`[analysis] chunk failed ${batchId}`, err);
        prepared = modelRows.map((row) =>
          prepareFailedRun(row, batchId, taxonomyVersion, at, errorCode(err)),
        );
        try {
          await persistFinishedRunsBulk(prepared);
        } catch (persistErr) {
          console.error(`[analysis] chunk persist failed ${batchId}`, persistErr);
        }
      }
      tally(prepared, counts);
      refreshBatchCounts(batchId, counts);
    });
  } catch (e) {
    console.error(`[analysis] batch failed ${batchId}`, e);
    counts.failed = Math.max(counts.failed, batch.total - counts.succeeded - counts.pendingReview);
    refreshBatchCounts(batchId, counts);
  }

  const final = getMemoryBatch(batchId);
  if (final) {
    const done = counts.succeeded + counts.failed + counts.pendingReview;
    const reviewIds =
      final.reviewIds?.length
        ? final.reviewIds
        : [...new Set(memoryListRunsByBatch(batchId).map((r) => r.review_id).filter(Boolean))];
    const next: AnalysisBatchSummary = {
      ...final,
      status: deriveBatchStatus({
        total: final.total,
        succeeded: counts.succeeded,
        failed: counts.failed,
        pendingReview: counts.pendingReview,
        done,
      }),
      succeeded: counts.succeeded,
      failed: counts.failed,
      pendingReview: counts.pendingReview,
      formalIssueCount: memoryCountFormalIssues(batchId),
      finishedAt: nowIso(),
      reviewIds,
    };
    await persistFinishedBatch(next);
  }
}

function refreshBatchCounts(
  batchId: string,
  counts: { succeeded: number; failed: number; pendingReview: number },
) {
  const mid = getMemoryBatch(batchId);
  if (!mid) return;
  const done = counts.succeeded + counts.failed + counts.pendingReview;
  upsertMemoryBatch({
    ...mid,
    status: deriveBatchStatus({
      total: mid.total,
      succeeded: counts.succeeded,
      failed: counts.failed,
      pendingReview: counts.pendingReview,
      done,
    }),
    succeeded: counts.succeeded,
    failed: counts.failed,
    pendingReview: counts.pendingReview,
    formalIssueCount: memoryCountFormalIssues(batchId),
  });
}

export async function getAnalysisBatchDetail(
  batchId: string,
): Promise<AnalysisBatchDetail | null> {
  const tax = await listTaxonomy({});
  return loadBatchDetail(batchId, tax.items);
}

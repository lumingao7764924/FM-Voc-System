import { BigQuery } from '@google-cloud/bigquery';
import type {
  AnalysisComparisonListResponse,
  AnalysisComparisonResponse,
  AnalysisComparisonSummary,
} from '@voc/shared';
import { googleEmailForUsername } from '../access/googleAccounts.js';
import { env } from '../config.js';
import { bqTimestampString } from '../bqValue.js';

const memory = new Map<string, AnalysisComparisonResponse>();

let bq: BigQuery | null = null;
function getBq(): BigQuery {
  if (!bq) bq = new BigQuery({ projectId: env.gcpProjectId });
  return bq;
}

function table() {
  return `\`${env.gcpProjectId}.review_semantic.analysis_comparison\``;
}

function isMissingTable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Not found: Table|not found/i.test(msg);
}

function toSummary(row: AnalysisComparisonResponse): AnalysisComparisonSummary {
  return {
    comparisonId: row.comparisonId,
    title: row.title,
    leftLabel: row.leftLabel,
    rightLabel: row.rightLabel,
    leftTotal: row.leftTotal,
    rightTotal: row.rightTotal,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
  };
}

export async function saveComparison(report: AnalysisComparisonResponse): Promise<void> {
  memory.set(report.comparisonId, report);
  if (env.importDryRun) return;
  try {
    await getBq().query({
      query: `
        INSERT INTO ${table()} (
          comparison_id, title, left_batch_id, right_batch_id,
          left_label, right_label, left_total, right_total,
          report_json, created_by, created_at
        ) VALUES (
          @comparisonId, @title, @leftBatchId, @rightBatchId,
          @leftLabel, @rightLabel, @leftTotal, @rightTotal,
          @reportJson, @createdBy, TIMESTAMP(@createdAt)
        )
      `,
      params: {
        comparisonId: report.comparisonId,
        title: report.title,
        leftBatchId: report.leftBatchId,
        rightBatchId: report.rightBatchId,
        leftLabel: report.leftLabel,
        rightLabel: report.rightLabel,
        leftTotal: report.leftTotal,
        rightTotal: report.rightTotal,
        reportJson: JSON.stringify(report),
        createdBy: report.createdBy,
        createdAt: report.createdAt,
      },
    });
  } catch (err) {
    if (isMissingTable(err)) {
      console.warn(
        '[comparison] analysis_comparison table missing; kept in memory. Run sql/ddl/012_analysis_comparison.sql',
      );
      return;
    }
    memory.delete(report.comparisonId);
    throw err;
  }
}

function summaryFromBq(row: Record<string, unknown>): AnalysisComparisonSummary {
  return {
    comparisonId: String(row.comparison_id ?? ''),
    title: String(row.title ?? ''),
    leftLabel: String(row.left_label ?? ''),
    rightLabel: String(row.right_label ?? ''),
    leftTotal: Number(row.left_total ?? 0),
    rightTotal: Number(row.right_total ?? 0),
    createdAt: bqTimestampString(row.created_at) ?? new Date().toISOString(),
    createdBy:
      row.created_by != null ? googleEmailForUsername(String(row.created_by)) : null,
  };
}

export async function listComparisons(input: {
  page?: number;
  pageSize?: number;
  /** 只看这些创建人；不传则全部 */
  owners?: string[];
}): Promise<AnalysisComparisonListResponse> {
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 20));
  const offset = (page - 1) * pageSize;
  const owners = input.owners?.map((o) => o.trim().toLowerCase()).filter(Boolean) ?? null;
  const memItems = [...memory.values()]
    .filter((row) => {
      if (!owners) return true;
      return owners.includes((row.createdBy ?? '').trim().toLowerCase());
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toSummary);

  if (env.importDryRun) {
    return {
      items: memItems.slice(offset, offset + pageSize),
      total: memItems.length,
      page,
      pageSize,
    };
  }

  const ownerSql = owners ? 'WHERE LOWER(IFNULL(created_by, "")) IN UNNEST(@owners)' : '';
  try {
    const [[countRows], [rows]] = await Promise.all([
      getBq().query({
        query: `SELECT COUNT(1) AS total FROM ${table()} ${ownerSql}`,
        params: owners ? { owners } : {},
      }),
      getBq().query({
        query: `
          SELECT comparison_id, title, left_label, right_label, left_total, right_total, created_by, created_at
          FROM ${table()}
          ${ownerSql}
          ORDER BY created_at DESC
          LIMIT @limit OFFSET @offset
        `,
        params: owners ? { owners, limit: pageSize, offset } : { limit: pageSize, offset },
      }),
    ]);
    const items = (rows as Record<string, unknown>[]).map(summaryFromBq);
    const total = Number((countRows as Record<string, unknown>[])[0]?.total ?? items.length);
    return { items, total, page, pageSize };
  } catch (err) {
    if (isMissingTable(err)) {
      return {
        items: memItems.slice(offset, offset + pageSize),
        total: memItems.length,
        page,
        pageSize,
      };
    }
    throw err;
  }
}

export async function getComparison(comparisonId: string): Promise<AnalysisComparisonResponse | null> {
  const id = comparisonId.trim();
  if (!id) return null;
  const cached = memory.get(id);
  if (cached) return cached;
  if (env.importDryRun) return null;

  try {
    const [rows] = await getBq().query({
      query: `
        SELECT report_json
        FROM ${table()}
        WHERE comparison_id = @id
        LIMIT 1
      `,
      params: { id },
    });
    const raw = (rows as Record<string, unknown>[])[0]?.report_json;
    if (raw == null) return null;
    const report = JSON.parse(String(raw)) as AnalysisComparisonResponse;
    if (!report?.comparisonId) return null;
    memory.set(report.comparisonId, report);
    return report;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

export async function deleteComparison(comparisonId: string): Promise<boolean> {
  const id = comparisonId.trim();
  if (!id) return false;
  const had = memory.delete(id);
  if (env.importDryRun) return had;
  try {
    await getBq().query({
      query: `DELETE FROM ${table()} WHERE comparison_id = @id`,
      params: { id },
    });
    return true;
  } catch (err) {
    if (isMissingTable(err)) return had;
    throw err;
  }
}

export async function clearStoredComparisons(): Promise<{ memory: number; bigQuery: number }> {
  const count = memory.size;
  memory.clear();
  if (env.importDryRun) return { memory: count, bigQuery: 0 };
  try {
    const [[before]] = await getBq().query({
      query: `SELECT COUNT(1) AS c FROM ${table()}`,
    });
    const bigQuery = Number((before as { c?: unknown })?.c ?? 0);
    if (bigQuery > 0) {
      await getBq().query({ query: `DELETE FROM ${table()} WHERE TRUE` });
    }
    return { memory: count, bigQuery };
  } catch (err) {
    if (isMissingTable(err)) return { memory: count, bigQuery: 0 };
    throw err;
  }
}

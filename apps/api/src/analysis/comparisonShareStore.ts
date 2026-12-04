import { randomBytes } from 'node:crypto';
import { BigQuery } from '@google-cloud/bigquery';
import { env } from '../config.js';

const SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 9;

export type ComparisonShareLink = {
  token: string;
  comparisonId: string;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
};

const memoryShares = new Map<string, ComparisonShareLink>();

let bq: BigQuery | null = null;
function getBq(): BigQuery {
  if (!bq) bq = new BigQuery({ projectId: env.gcpProjectId });
  return bq;
}

function shareTable() {
  return `\`${env.gcpProjectId}.review_control.comparison_share_link\``;
}

function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function isComparisonShareExpired(link: ComparisonShareLink, now = Date.now()): boolean {
  return new Date(link.expiresAt).getTime() <= now;
}

function readTs(raw: unknown): string {
  if (raw && typeof raw === 'object' && 'value' in raw) return String((raw as { value: string }).value);
  return String(raw ?? '');
}

export async function createComparisonShareLink(input: {
  comparisonId: string;
  createdBy: string | null;
}): Promise<ComparisonShareLink> {
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SHARE_TTL_MS).toISOString();
  let token = newToken();
  for (let i = 0; i < 3; i += 1) {
    if (!memoryShares.has(token)) break;
    token = newToken();
  }
  const row: ComparisonShareLink = {
    token,
    comparisonId: input.comparisonId,
    createdBy: input.createdBy,
    createdAt,
    expiresAt,
  };
  memoryShares.set(token, row);

  if (!env.importDryRun) {
    try {
      await getBq().query({
        query: `
          INSERT INTO ${shareTable()}
            (share_token, comparison_id, created_by, created_at, expires_at)
          VALUES
            (@token, @comparisonId, @createdBy, TIMESTAMP(@createdAt), TIMESTAMP(@expiresAt))
        `,
        params: {
          token: row.token,
          comparisonId: row.comparisonId,
          createdBy: row.createdBy,
          createdAt: row.createdAt,
          expiresAt: row.expiresAt,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/Not found: Table|not found/i.test(msg)) {
        console.warn(
          '[comparison] comparison_share_link table missing; link kept in memory. Run sql/ddl/012_analysis_comparison.sql',
        );
        return row;
      }
      memoryShares.delete(token);
      throw err;
    }
  }
  return row;
}

export async function getComparisonShareLink(token: string): Promise<ComparisonShareLink | null> {
  const t = token.trim();
  if (!t) return null;
  const mem = memoryShares.get(t);
  if (mem) {
    if (isComparisonShareExpired(mem)) {
      memoryShares.delete(t);
      return null;
    }
    return mem;
  }
  if (env.importDryRun) return null;

  try {
    const [rows] = await getBq().query({
      query: `
        SELECT share_token, comparison_id, created_by, created_at, expires_at
        FROM ${shareTable()}
        WHERE share_token = @token
        LIMIT 1
      `,
      params: { token: t },
    });
    const r = (rows as Record<string, unknown>[])[0];
    if (!r) return null;
    const link: ComparisonShareLink = {
      token: String(r.share_token ?? t),
      comparisonId: String(r.comparison_id ?? ''),
      createdBy: r.created_by != null ? String(r.created_by) : null,
      createdAt: readTs(r.created_at),
      expiresAt: readTs(r.expires_at),
    };
    if (!link.comparisonId || isComparisonShareExpired(link)) return null;
    memoryShares.set(t, link);
    return link;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Not found: Table|not found/i.test(msg)) return null;
    throw err;
  }
}

export async function clearComparisonShares(): Promise<void> {
  memoryShares.clear();
  if (env.importDryRun) return;
  try {
    await getBq().query({ query: `DELETE FROM ${shareTable()} WHERE TRUE` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Not found: Table|not found/i.test(msg)) return;
    throw err;
  }
}

import { randomUUID } from 'node:crypto';
import type {
  AnalysisBatchSummary,
  AnalysisComparisonDailyRow,
  AnalysisComparisonMetric,
  AnalysisComparisonProductRow,
  AnalysisComparisonResponse,
  AnalysisReportDetailRow,
} from '@voc/shared';
import { analysisBatchLabel } from '@voc/shared';
import { buildAnalysisReport } from './report.js';
import { loadBatchDetail } from './store.js';
import { listTaxonomy } from '../taxonomy/store.js';
import { saveComparison } from './comparisonStore.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PREFERRED_BRANDS = ['SKT', 'TP'];
const PREFERRED_PLATFORMS = ['Amazon', 'Shopify', 'TikTok'];
const UNATTR = '无法归因';

export class ComparisonError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function growth(left: number, right: number): number | null {
  if (left === 0) return right === 0 ? 0 : null;
  return right / left - 1;
}

function makeMetric(
  name: string,
  left: number,
  right: number,
  leftTotal: number,
  rightTotal: number,
  withShare: boolean,
  decimals = 0,
): AnalysisComparisonMetric {
  const leftShare = withShare && leftTotal > 0 ? left / leftTotal : null;
  const rightShare = withShare && rightTotal > 0 ? right / rightTotal : null;
  return {
    name,
    left,
    right,
    delta: right - left,
    growth: growth(left, right),
    leftShare,
    rightShare,
    shareDelta: leftShare != null && rightShare != null ? rightShare - leftShare : null,
    decimals,
  };
}

function bump(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function brandName(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  const lower = s.toLowerCase();
  if (!s || lower === '__unknown__' || lower === '未标注品牌') return '未标注品牌';
  if (lower === 'skt' || lower.includes('skintific')) return 'SKT';
  if (lower === 'tp' || lower.includes('timephoria') || lower.includes('time phoria')) return 'TP';
  return s.toUpperCase();
}

function dayKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = String(raw).match(/(20\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!match) return null;
  return `${match[1]}-${match[2]!.padStart(2, '0')}-${match[3]!.padStart(2, '0')}`;
}

function periodDays(batch: AnalysisBatchSummary, distinct: number): number {
  const from = batch.filterSnapshot?.dateFrom?.trim() ?? '';
  const to = batch.filterSnapshot?.dateTo?.trim() ?? '';
  if (DATE_RE.test(from) && DATE_RE.test(to)) {
    const start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      return Math.round((end - start) / 86_400_000) + 1;
    }
  }
  return Math.max(distinct, 1);
}

function unionNames(
  left: Map<string, number>,
  right: Map<string, number>,
  preferred: string[],
): string[] {
  const rest = [...new Set([...left.keys(), ...right.keys()])]
    .filter((name) => !preferred.includes(name))
    .sort(
      (a, b) =>
        (right.get(b) ?? 0) - (right.get(a) ?? 0) ||
        Math.abs((right.get(b) ?? 0) - (left.get(b) ?? 0)) -
          Math.abs((right.get(a) ?? 0) - (left.get(a) ?? 0)) ||
        a.localeCompare(b, 'zh'),
    );
  return [...preferred, ...rest];
}

function sortedNames(left: Map<string, number>, right: Map<string, number>): string[] {
  return [...new Set([...left.keys(), ...right.keys()])].sort(
    (a, b) =>
      (right.get(b) ?? 0) - (right.get(a) ?? 0) ||
      Math.abs((right.get(b) ?? 0) - (left.get(b) ?? 0)) -
        Math.abs((right.get(a) ?? 0) - (left.get(a) ?? 0)) ||
      a.localeCompare(b, 'zh'),
  );
}

type PeriodFacts = {
  total: number;
  days: number;
  dateMin: string;
  dateMax: string;
  dateCount: number;
  brands: Map<string, number>;
  platforms: Map<string, number>;
  ratings: Map<string, number>;
  majors: Map<string, number>;
  minors: Map<string, number>;
  daily: { date: string; count: number }[];
  products: Map<string, { brand: string; product: string; sku: string; count: number }>;
};

function collect(details: AnalysisReportDetailRow[], days: number): PeriodFacts {
  const brands = new Map<string, number>();
  const platforms = new Map<string, number>();
  const ratings = new Map<string, number>();
  const majors = new Map<string, number>();
  const minors = new Map<string, number>();
  const daily = new Map<string, number>();
  const products = new Map<string, { brand: string; product: string; sku: string; count: number }>();

  for (const row of details) {
    bump(brands, brandName(row.brandKey));
    const platform = (row.platform ?? '').trim() || '未识别平台';
    bump(platforms, platform);
    if (row.rating === 1 || row.rating === 2 || row.rating === 3) {
      bump(ratings, `${row.rating}星`);
    }
    const major = (row.major ?? '').trim() || '其他问题';
    const minor = (row.minor ?? '').trim() || '无理由';
    bump(majors, major);
    bump(minors, minor);
    const day = dayKey(row.reviewDateLocal);
    if (day) bump(daily, day);

    if (major === UNATTR) continue;
    const sku = (row.sku ?? '').trim();
    const product = (row.productLabel ?? '').trim();
    const skuKey = sku && sku !== '—' ? sku : product;
    if (!skuKey || skuKey === UNATTR) continue;
    const brand = brandName(row.brandKey);
    const key = `${brand}\0${skuKey}`;
    const current = products.get(key) ?? {
      brand,
      product: product && product !== UNATTR ? product : skuKey,
      sku: skuKey,
      count: 0,
    };
    current.count += 1;
    if ((!current.product || current.product === skuKey) && product && product !== UNATTR) {
      current.product = product;
    }
    products.set(key, current);
  }

  const dailyRows = [...daily.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  return {
    total: details.length,
    days,
    dateMin: dailyRows[0]?.date ?? '',
    dateMax: dailyRows[dailyRows.length - 1]?.date ?? '',
    dateCount: dailyRows.length,
    brands,
    platforms,
    ratings,
    majors,
    minors,
    daily: dailyRows,
    products,
  };
}

function scopeText(facts: PeriodFacts): string {
  if (!facts.dateMin || !facts.dateMax) {
    return `未能解析评论日期，日均按 ${facts.days} 天`;
  }
  const overflow =
    facts.dateCount > facts.days ? `，超出 ${facts.days} 天的日期仍保留在每日趋势` : '';
  return `${facts.dateMin} 至 ${facts.dateMax}（${facts.dateCount} 个日期，日均按 ${facts.days} 天${overflow}）`;
}

function formatPercent(value: number | null): string {
  if (value == null) return 'n.a.';
  const signed = value > 0 ? '+' : '';
  return `${signed}${(value * 100).toFixed(1)}%`;
}

function describeChange(name: string, delta: number): string {
  return `${name}变化 ${delta >= 0 ? '+' : ''}${delta} 条`;
}

function countOf(rows: AnalysisComparisonMetric[], name: string): number {
  return rows.find((row) => row.name === name)?.left ?? 0;
}

function countRight(rows: AnalysisComparisonMetric[], name: string): number {
  return rows.find((row) => row.name === name)?.right ?? 0;
}

function buildResponse(input: {
  comparisonId: string;
  title: string;
  createdBy: string | null;
  createdAt: string;
  leftBatch: AnalysisBatchSummary;
  rightBatch: AnalysisBatchSummary;
  leftDetails: AnalysisReportDetailRow[];
  rightDetails: AnalysisReportDetailRow[];
  leftMissing: boolean;
  rightMissing: boolean;
}): AnalysisComparisonResponse {
  const leftDays = periodDays(input.leftBatch, new Set(input.leftDetails.map((r) => dayKey(r.reviewDateLocal)).filter(Boolean)).size);
  const rightDays = periodDays(input.rightBatch, new Set(input.rightDetails.map((r) => dayKey(r.reviewDateLocal)).filter(Boolean)).size);
  const left = collect(input.leftDetails, leftDays);
  const right = collect(input.rightDetails, rightDays);
  const leftTotal = left.total;
  const rightTotal = right.total;

  const overview: AnalysisComparisonMetric[] = [
    makeMetric('差评总量', leftTotal, rightTotal, leftTotal, rightTotal, false),
    makeMetric(
      '日均',
      leftDays ? leftTotal / leftDays : 0,
      rightDays ? rightTotal / rightDays : 0,
      leftTotal,
      rightTotal,
      false,
      1,
    ),
  ];

  const brandNames = unionNames(left.brands, right.brands, PREFERRED_BRANDS);
  const platformNames = unionNames(left.platforms, right.platforms, PREFERRED_PLATFORMS);
  const ratingNames = ['1星', '2星', '3星'];
  const brands = brandNames.map((name) =>
    makeMetric(name, left.brands.get(name) ?? 0, right.brands.get(name) ?? 0, leftTotal, rightTotal, true),
  );
  const platforms = platformNames
    .filter(
      (name) =>
        PREFERRED_PLATFORMS.includes(name) ||
        (left.platforms.get(name) ?? 0) > 0 ||
        (right.platforms.get(name) ?? 0) > 0,
    )
    .map((name) =>
      makeMetric(
        name,
        left.platforms.get(name) ?? 0,
        right.platforms.get(name) ?? 0,
        leftTotal,
        rightTotal,
        true,
      ),
    );
  const ratings = ratingNames.map((name) =>
    makeMetric(name, left.ratings.get(name) ?? 0, right.ratings.get(name) ?? 0, leftTotal, rightTotal, true),
  );

  const majorNames = sortedNames(left.majors, right.majors);
  const minorNames = sortedNames(left.minors, right.minors);
  const majors = majorNames.map((name) =>
    makeMetric(name, left.majors.get(name) ?? 0, right.majors.get(name) ?? 0, leftTotal, rightTotal, true),
  );
  const minors = minorNames.map((name) =>
    makeMetric(name, left.minors.get(name) ?? 0, right.minors.get(name) ?? 0, leftTotal, rightTotal, true),
  );

  const productKeys = [...new Set([...left.products.keys(), ...right.products.keys()])];
  const products: AnalysisComparisonProductRow[] = productKeys
    .map((key) => {
      const base = right.products.get(key) ?? left.products.get(key)!;
      const leftCount = left.products.get(key)?.count ?? 0;
      const rightCount = right.products.get(key)?.count ?? 0;
      return {
        brand: base.brand,
        product: base.product || '未识别产品',
        sku: base.sku,
        leftCount,
        rightCount,
        delta: rightCount - leftCount,
        growth: growth(leftCount, rightCount),
      };
    })
    .sort(
      (a, b) =>
        b.rightCount - a.rightCount ||
        Math.abs(b.delta) - Math.abs(a.delta) ||
        a.brand.localeCompare(b.brand, 'zh') ||
        a.sku.localeCompare(b.sku, 'zh'),
    );

  const dailyCount = Math.max(left.daily.length, right.daily.length);
  const daily: AnalysisComparisonDailyRow[] = [];
  for (let index = 0; index < dailyCount; index += 1) {
    const l = left.daily[index];
    const r = right.daily[index];
    daily.push({
      index: index + 1,
      leftDate: l?.date ?? null,
      leftCount: l ? l.count : null,
      rightDate: r?.date ?? null,
      rightCount: r ? r.count : null,
    });
  }

  const totalDelta = rightTotal - leftTotal;
  const totalGrowth = growth(leftTotal, rightTotal);
  const leftAvg = leftDays ? leftTotal / leftDays : 0;
  const rightAvg = rightDays ? rightTotal / rightDays : 0;
  const rating3Left = countOf(ratings, '3星');
  const rating3Right = countRight(ratings, '3星');
  const threeShareLeft = leftTotal ? rating3Left / leftTotal : null;
  const threeShareRight = rightTotal ? rating3Right / rightTotal : null;
  const threeShareDelta =
    threeShareLeft != null && threeShareRight != null ? threeShareRight - threeShareLeft : null;
  const largestUp = [...majors].sort((a, b) => b.delta - a.delta)[0];
  const largestDown = [...majors].sort((a, b) => a.delta - b.delta)[0];
  const largestMinor = [...minors].sort((a, b) => b.delta - a.delta)[0];

  const conclusions = [
    {
      topic: '总量',
      text: `差评量 ${leftTotal} → ${rightTotal}，变化 ${totalDelta >= 0 ? '+' : ''}${totalDelta}（${formatPercent(totalGrowth)}）；日均 ${leftAvg.toFixed(1)} → ${rightAvg.toFixed(1)}。`,
    },
    {
      topic: '品牌与平台',
      text: `SKT ${countOf(brands, 'SKT')} → ${countRight(brands, 'SKT')}，TP ${countOf(brands, 'TP')} → ${countRight(brands, 'TP')}；${describeChange('Shopify', countRight(platforms, 'Shopify') - countOf(platforms, 'Shopify'))}，${describeChange('TikTok', countRight(platforms, 'TikTok') - countOf(platforms, 'TikTok'))}。`,
    },
    {
      topic: '评分结构',
      text: `3星差评 ${rating3Left} → ${rating3Right}，占比变化 ${threeShareDelta == null ? 'n.a.' : `${(threeShareDelta * 100).toFixed(1)} 个百分点`}；${describeChange('1星差评', countRight(ratings, '1星') - countOf(ratings, '1星'))}。`,
    },
    {
      topic: '归因',
      text:
        largestUp && largestDown && largestMinor
          ? `${largestUp.name} 增加 ${largestUp.delta} 条；${largestDown.name} 减少 ${Math.abs(largestDown.delta)} 条；二级归因中 ${largestMinor.name} 增加 ${largestMinor.delta} 条。`
          : '两期都没有可对比的归因。',
    },
  ];

  const notes = [
    '差评口径：rating 1–3；空白评论归入其他问题/无理由；无产品且无 SKU 不进入产品对比。',
    '日均：有起止日期时用筛选区间天数，否则用有评论的天数。销量未接入，不计算差评率。',
    `基准 ${scopeText(left)}。对比 ${scopeText(right)}。`,
  ];
  if (input.leftMissing || input.rightMissing) {
    notes.push('有一期找不到评论明细，对应数字会偏少。请确认该批分析已落库后再对比。');
  }

  return {
    comparisonId: input.comparisonId,
    title: input.title,
    leftBatchId: input.leftBatch.batchId,
    rightBatchId: input.rightBatch.batchId,
    leftLabel: analysisBatchLabel(input.leftBatch),
    rightLabel: analysisBatchLabel(input.rightBatch),
    leftTotal,
    rightTotal,
    leftDays,
    rightDays,
    leftDateScope: scopeText(left),
    rightDateScope: scopeText(right),
    createdAt: input.createdAt,
    createdBy: input.createdBy,
    overview,
    brands,
    platforms,
    ratings,
    conclusions,
    majors,
    minors,
    products,
    daily,
    notes,
  };
}

function finished(status: string): boolean {
  return status === 'succeeded' || status === 'partial';
}

export async function createAnalysisComparison(input: {
  leftBatchId: string;
  rightBatchId: string;
  title: string;
  createdBy: string | null;
}): Promise<AnalysisComparisonResponse> {
  const title = input.title.trim().slice(0, 40);
  const leftId = input.leftBatchId.trim();
  const rightId = input.rightBatchId.trim();
  if (!title) throw new ComparisonError(400, '请填写对比名称');
  if (!leftId || !rightId || leftId === rightId) {
    throw new ComparisonError(400, '请选择两批不同的差评分析');
  }

  const tax = await listTaxonomy({});
  const [leftBatch, rightBatch] = await Promise.all([
    loadBatchDetail(leftId, tax.items),
    loadBatchDetail(rightId, tax.items),
  ]);
  if (!leftBatch || !rightBatch) throw new ComparisonError(404, '找不到分析批次');
  if (!finished(leftBatch.status) || !finished(rightBatch.status)) {
    throw new ComparisonError(400, '只能对比已完成的差评分析');
  }

  const [leftReport, rightReport] = await Promise.all([
    buildAnalysisReport(leftId),
    buildAnalysisReport(rightId),
  ]);
  if (!leftReport || !rightReport) throw new ComparisonError(404, '找不到分析批次');

  const olderFirst =
    leftBatch.createdAt <= rightBatch.createdAt
      ? { left: leftBatch, right: rightBatch, leftReport, rightReport }
      : { left: rightBatch, right: leftBatch, leftReport: rightReport, rightReport: leftReport };

  const report = buildResponse({
    comparisonId: randomUUID(),
    title,
    createdBy: input.createdBy,
    createdAt: new Date().toISOString(),
    leftBatch: olderFirst.left,
    rightBatch: olderFirst.right,
    leftDetails: olderFirst.leftReport.details ?? [],
    rightDetails: olderFirst.rightReport.details ?? [],
    leftMissing: (olderFirst.leftReport.details?.length ?? 0) === 0 && olderFirst.left.total > 0,
    rightMissing: (olderFirst.rightReport.details?.length ?? 0) === 0 && olderFirst.right.total > 0,
  });
  await saveComparison(report);
  return report;
}

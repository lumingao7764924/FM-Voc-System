import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AnalysisComparisonMetric,
  AnalysisComparisonResponse,
  AnalysisComparisonSharePublicResponse,
  AnalysisReportShareCreateResult,
} from '@voc/shared';
import { COMPARISON_REPORT_COPY } from '@voc/shared';
import { Loader2 } from 'lucide-react';
import { apiFetch, publicApiFetch } from '@/api';
import { DailyLineChart, GroupedBarChart } from '@/components/comparison-charts';
import { PageHeader, PageTitle } from '@/components/page-header';
import { ShareLinkButton } from '@/components/share-link-button';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/components/toast';
import { usePageRefresh } from '@/hooks/use-page-refresh';
import { cn } from '@/lib/utils';

function tone(n: number | null) {
  if (n == null || n === 0) return 'text-muted-foreground';
  return n > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400';
}

function formatNum(n: number, decimals: number) {
  return decimals > 0 ? n.toFixed(decimals) : String(Math.round(n));
}

function formatSigned(n: number, decimals: number) {
  const sign = n > 0 ? '+' : '';
  return `${sign}${formatNum(n, decimals)}`;
}

function formatGrowth(n: number | null) {
  if (n == null) return 'n.a.';
  const sign = n > 0 ? '+' : '';
  return `${sign}${(n * 100).toFixed(1)}%`;
}

function formatShare(n: number | null) {
  if (n == null) return '—';
  return `${(n * 100).toFixed(1)}%`;
}

const SHEETS = [
  { id: 'overview', label: COMPARISON_REPORT_COPY.sheetOverview },
  { id: 'causes', label: COMPARISON_REPORT_COPY.sheetCauses },
  { id: 'products', label: COMPARISON_REPORT_COPY.sheetProducts },
  { id: 'daily', label: COMPARISON_REPORT_COPY.sheetDaily },
] as const;

type SheetId = (typeof SHEETS)[number]['id'];

const HEAD =
  'sticky top-0 z-10 border-b border-border bg-muted px-3 py-2 text-left font-medium text-muted-foreground';

function Section({
  title,
  children,
  fill = false,
}: {
  title: string;
  children: ReactNode;
  fill?: boolean;
}) {
  return (
    <section className={cn('space-y-2', fill && 'flex h-full flex-col')}>
      <h2 className="shrink-0 text-sm font-medium">{title}</h2>
      {fill ? <div className="min-h-0 flex-1">{children}</div> : children}
    </section>
  );
}

function ScrollTable({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('overflow-auto rounded-md border', className)}>{children}</div>;
}

function MetricTable({
  rows,
  leftLabel,
  rightLabel,
  nameHeader,
  showShare,
  fill = false,
}: {
  rows: AnalysisComparisonMetric[];
  leftLabel: string;
  rightLabel: string;
  nameHeader: string;
  showShare?: boolean;
  /** 并排时拉到同一高度，不再单独限高 */
  fill?: boolean;
}) {
  if (!rows.length) {
    return <p className="text-sm text-muted-foreground">{COMPARISON_REPORT_COPY.emptySection}</p>;
  }
  return (
    <ScrollTable className={fill ? 'h-full' : 'max-h-80'}>
      <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-sm [&_td]:border-b [&_td]:border-border">
        <thead className="text-xs">
          <tr>
            <th className={HEAD}>{nameHeader}</th>
            <th className={cn(HEAD, 'tabular-nums')}>{leftLabel}</th>
            <th className={cn(HEAD, 'tabular-nums')}>{rightLabel}</th>
            <th className={HEAD}>{COMPARISON_REPORT_COPY.colDelta}</th>
            <th className={HEAD}>{COMPARISON_REPORT_COPY.colGrowth}</th>
            {showShare ? <th className={HEAD}>{COMPARISON_REPORT_COPY.colShareDelta}</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <td className="px-3 py-2">{row.name}</td>
              <td className="px-3 py-2 tabular-nums">{formatNum(row.left, row.decimals)}</td>
              <td className="px-3 py-2 tabular-nums">{formatNum(row.right, row.decimals)}</td>
              <td className={cn('px-3 py-2 tabular-nums', tone(row.delta))}>
                {formatSigned(row.delta, row.decimals)}
              </td>
              <td className={cn('px-3 py-2 tabular-nums', tone(row.growth))}>
                {formatGrowth(row.growth)}
              </td>
              {showShare ? (
                <td className={cn('px-3 py-2 tabular-nums', tone(row.shareDelta))}>
                  {formatShare(row.shareDelta)}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}

export function ComparisonReportPage({
  comparisonId,
  shareToken,
  isActive: _isActive = true,
  publicView = false,
}: {
  comparisonId?: string;
  shareToken?: string;
  isActive?: boolean;
  publicView?: boolean;
}) {
  const [report, setReport] = useState<AnalysisComparisonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetId>('overview');
  const loadGenRef = useRef(0);

  const load = useCallback(async () => {
    const gen = ++loadGenRef.current;
    try {
      if (publicView && shareToken) {
        const res = await publicApiFetch<AnalysisComparisonSharePublicResponse>(
          `/api/public/comparison-shares/${encodeURIComponent(shareToken)}`,
        );
        if (gen !== loadGenRef.current) return;
        setReport(res.report);
        setExpiresAt(res.expiresAt);
        setLoading(false);
        return;
      }
      if (!comparisonId) {
        setLoading(false);
        return;
      }
      const res = await apiFetch<AnalysisComparisonResponse>(
        `/api/analysis/comparisons/${encodeURIComponent(comparisonId)}`,
      );
      if (gen !== loadGenRef.current) return;
      setReport(res);
      setLoading(false);
    } catch (e) {
      if (gen !== loadGenRef.current) return;
      setLoading(false);
      toast({
        title: publicView ? COMPARISON_REPORT_COPY.shareExpired : COMPARISON_REPORT_COPY.loadFailed,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    }
  }, [comparisonId, publicView, shareToken]);

  useEffect(() => {
    setSheet('overview');
    setLoading(true);
    void load();
    return () => {
      loadGenRef.current += 1;
    };
  }, [load]);

  usePageRefresh(
    comparisonId && !publicView ? `/analytics/comparisons/${comparisonId}` : [],
    () => {
      void load();
    },
  );

  const brandChartRows = (report?.brands ?? []).filter(
    (row) => row.name === 'SKT' || row.name === 'TP' || row.left > 0 || row.right > 0,
  );
  const minorChartRows = (report?.minors ?? []).slice(0, 8);

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <div className="min-w-0">
            <PageTitle>{report?.title || COMPARISON_REPORT_COPY.pageTitle}</PageTitle>
            {report ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {COMPARISON_REPORT_COPY.baseline} {report.leftLabel}
                <span className="px-1.5">→</span>
                {COMPARISON_REPORT_COPY.target} {report.rightLabel}
              </p>
            ) : null}
          </div>
        }
        actions={
          !publicView && comparisonId && report ? (
            <ShareLinkButton
              resetKey={comparisonId}
              buttonLabel={COMPARISON_REPORT_COPY.shareButton}
              copiedLabel={COMPARISON_REPORT_COPY.shareCopied}
              failedTitle={COMPARISON_REPORT_COPY.shareFailed}
              hint={COMPARISON_REPORT_COPY.shareHint}
              onCreate={() =>
                apiFetch<AnalysisReportShareCreateResult>(
                  `/api/analysis/comparisons/${encodeURIComponent(comparisonId)}/share`,
                  { method: 'POST', json: {} },
                )
              }
            />
          ) : publicView ? (
            <Badge variant="secondary" className="font-normal shadow-none">
              {COMPARISON_REPORT_COPY.sharePublicBadge}
            </Badge>
          ) : null
        }
      />

      {publicView && expiresAt ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          有效至 {new Date(expiresAt).toLocaleString()}
        </p>
      ) : null}

      {loading && !report ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          加载中…
        </div>
      ) : null}

      {!loading && !report ? (
        <p className="text-sm text-muted-foreground">{COMPARISON_REPORT_COPY.notFound}</p>
      ) : null}

      {report ? (
        <>
          <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
            {SHEETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm transition-colors',
                  sheet === item.id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
                onClick={() => setSheet(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{COMPARISON_REPORT_COPY.deltaHint}</p>

          {sheet === 'overview' ? (
            <>
              <GroupedBarChart
                title={COMPARISON_REPORT_COPY.chartBrand}
                categories={brandChartRows.map((row) => row.name)}
                leftLabel={report.leftLabel}
                rightLabel={report.rightLabel}
                leftValues={brandChartRows.map((row) => row.left)}
                rightValues={brandChartRows.map((row) => row.right)}
              />
              <Section title={COMPARISON_REPORT_COPY.sectionCore}>
                <MetricTable
                  rows={report.overview}
                  leftLabel={report.leftLabel}
                  rightLabel={report.rightLabel}
                  nameHeader={COMPARISON_REPORT_COPY.colMetric}
                />
              </Section>
              <div className="grid items-stretch gap-6 xl:grid-cols-3">
                <Section fill title={COMPARISON_REPORT_COPY.sectionBrand}>
                  <MetricTable
                    fill
                    rows={report.brands}
                    leftLabel={report.leftLabel}
                    rightLabel={report.rightLabel}
                    nameHeader={COMPARISON_REPORT_COPY.colBrand}
                    showShare
                  />
                </Section>
                <Section fill title={COMPARISON_REPORT_COPY.sectionPlatform}>
                  <MetricTable
                    fill
                    rows={report.platforms}
                    leftLabel={report.leftLabel}
                    rightLabel={report.rightLabel}
                    nameHeader={COMPARISON_REPORT_COPY.sectionPlatform}
                    showShare
                  />
                </Section>
                <Section fill title={COMPARISON_REPORT_COPY.sectionRating}>
                  <MetricTable
                    fill
                    rows={report.ratings}
                    leftLabel={report.leftLabel}
                    rightLabel={report.rightLabel}
                    nameHeader={COMPARISON_REPORT_COPY.sectionRating}
                    showShare
                  />
                </Section>
              </div>
              <Section title={COMPARISON_REPORT_COPY.sectionConclusion}>
                <div className="divide-y rounded-md border">
                  {report.conclusions.map((item) => (
                    <div key={item.topic} className="grid gap-1 px-3 py-3 sm:grid-cols-[7rem_1fr] sm:gap-3">
                      <p className="text-sm font-medium">{item.topic}</p>
                      <p className="text-sm text-muted-foreground">{item.text}</p>
                    </div>
                  ))}
                </div>
              </Section>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {report.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </>
          ) : null}

          {sheet === 'causes' ? (
            <>
              <GroupedBarChart
                title={COMPARISON_REPORT_COPY.chartMajor}
                categories={report.majors.map((row) => row.name)}
                leftLabel={report.leftLabel}
                rightLabel={report.rightLabel}
                leftValues={report.majors.map((row) => row.left)}
                rightValues={report.majors.map((row) => row.right)}
              />
              <Section title={COMPARISON_REPORT_COPY.sectionMajor}>
                <MetricTable
                  rows={report.majors}
                  leftLabel={report.leftLabel}
                  rightLabel={report.rightLabel}
                  nameHeader={COMPARISON_REPORT_COPY.colCause}
                  showShare
                />
              </Section>
              <GroupedBarChart
                title={COMPARISON_REPORT_COPY.chartMinor}
                categories={minorChartRows.map((row) => row.name)}
                leftLabel={report.leftLabel}
                rightLabel={report.rightLabel}
                leftValues={minorChartRows.map((row) => row.left)}
                rightValues={minorChartRows.map((row) => row.right)}
              />
              <Section title={COMPARISON_REPORT_COPY.sectionMinor}>
                <MetricTable
                  rows={report.minors}
                  leftLabel={report.leftLabel}
                  rightLabel={report.rightLabel}
                  nameHeader={COMPARISON_REPORT_COPY.colCause}
                  showShare
                />
              </Section>
            </>
          ) : null}

          {sheet === 'products' ? (
            <Section title={COMPARISON_REPORT_COPY.sectionProduct}>
              {report.products.length === 0 ? (
                <p className="text-sm text-muted-foreground">{COMPARISON_REPORT_COPY.emptySection}</p>
              ) : (
                <div className="rounded-md border">
                  <table className="w-full min-w-[720px] border-separate border-spacing-0 text-left text-sm [&_td]:border-b [&_td]:border-border">
                    <thead className="text-xs">
                      <tr>
                        <th className={cn(HEAD, 'z-20')}>{COMPARISON_REPORT_COPY.colBrand}</th>
                        <th className={cn(HEAD, 'z-20')}>{COMPARISON_REPORT_COPY.colProduct}</th>
                        <th className={cn(HEAD, 'z-20')}>{COMPARISON_REPORT_COPY.colSku}</th>
                        <th className={cn(HEAD, 'z-20 tabular-nums')}>{report.leftLabel}</th>
                        <th className={cn(HEAD, 'z-20 tabular-nums')}>{report.rightLabel}</th>
                        <th className={cn(HEAD, 'z-20')}>{COMPARISON_REPORT_COPY.colDelta}</th>
                        <th className={cn(HEAD, 'z-20')}>{COMPARISON_REPORT_COPY.colGrowth}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.products.map((row) => (
                        <tr key={`${row.brand}-${row.sku}`}>
                          <td className="px-3 py-2">{row.brand}</td>
                          <td className="max-w-[16rem] truncate px-3 py-2" title={row.product}>
                            {row.product}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">{row.sku}</td>
                          <td className="px-3 py-2 tabular-nums">{row.leftCount}</td>
                          <td className="px-3 py-2 tabular-nums">{row.rightCount}</td>
                          <td className={cn('px-3 py-2 tabular-nums', tone(row.delta))}>
                            {formatSigned(row.delta, 0)}
                          </td>
                          <td className={cn('px-3 py-2 tabular-nums', tone(row.growth))}>
                            {formatGrowth(row.growth)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          ) : null}

          {sheet === 'daily' ? (
            <>
              <DailyLineChart
                title={COMPARISON_REPORT_COPY.chartDaily}
                leftLabel={report.leftLabel}
                rightLabel={report.rightLabel}
                labels={report.daily.map((row) => COMPARISON_REPORT_COPY.dayLabel(row.index))}
                leftValues={report.daily.map((row) => row.leftCount)}
                rightValues={report.daily.map((row) => row.rightCount)}
              />
              <Section title={COMPARISON_REPORT_COPY.sectionCore}>
                <MetricTable
                  rows={report.overview}
                  leftLabel={report.leftLabel}
                  rightLabel={report.rightLabel}
                  nameHeader={COMPARISON_REPORT_COPY.colMetric}
                />
              </Section>
              <Section title={COMPARISON_REPORT_COPY.sectionDaily}>
                {report.daily.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{COMPARISON_REPORT_COPY.emptySection}</p>
                ) : (
                  <ScrollTable className="max-h-80">
                    <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-sm [&_td]:border-b [&_td]:border-border">
                      <thead className="text-xs">
                        <tr>
                          <th className={HEAD}>{COMPARISON_REPORT_COPY.colDay}</th>
                          <th className={HEAD}>{report.leftLabel}</th>
                          <th className={HEAD}>{COMPARISON_REPORT_COPY.colCount}</th>
                          <th className={HEAD}>{report.rightLabel}</th>
                          <th className={HEAD}>{COMPARISON_REPORT_COPY.colCount}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.daily.map((row) => (
                          <tr key={row.index}>
                            <td className="px-3 py-2 text-muted-foreground">
                              {COMPARISON_REPORT_COPY.dayLabel(row.index)}
                            </td>
                            <td className="px-3 py-2 tabular-nums">{row.leftDate ?? '—'}</td>
                            <td className="px-3 py-2 tabular-nums">{row.leftCount ?? '—'}</td>
                            <td className="px-3 py-2 tabular-nums">{row.rightDate ?? '—'}</td>
                            <td className="px-3 py-2 tabular-nums">{row.rightCount ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollTable>
                )}
              </Section>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

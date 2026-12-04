import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalysisComparisonDeleteResult,
  AnalysisComparisonListResponse,
  AnalysisComparisonSummary,
} from '@voc/shared';
import { COMPARISON_HISTORY_COPY, canDeleteAnalysis } from '@voc/shared';
import { ChevronLeft, ChevronRight, Loader2, Trash2 } from 'lucide-react';
import { apiFetch } from '@/api';
import { PageHeader, PageTitle } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/toast';
import { useAuth } from '@/hooks/use-auth';
import { usePageRefresh } from '@/hooks/use-page-refresh';
import { useWorkspaceTabs } from '@/components/workspace-tabs';
import { buildListQuery } from '@/lib/list-query';
import { useIsMobile } from '@/hooks/use-is-mobile';

function formatTime(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function ComparisonHistoryPage({ isActive: _isActive = true }: { isActive?: boolean }) {
  const { access } = useAuth();
  const { openPath } = useWorkspaceTabs();
  const canDelete = access ? canDeleteAnalysis(access) : false;
  const isMobile = useIsMobile();
  const [items, setItems] = useState<AnalysisComparisonSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const loadGenRef = useRef(0);

  const load = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setLoading(true);
    try {
      const res = await apiFetch<AnalysisComparisonListResponse>(
        `/api/analysis/comparisons?${buildListQuery({ page, pageSize })}`,
        { cache: 'no-store' },
      );
      if (gen !== loadGenRef.current) return;
      setItems(res.items);
      setTotal(res.total);
    } catch (e) {
      if (gen !== loadGenRef.current) return;
      toast({
        title: COMPARISON_HISTORY_COPY.loadFailed,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      if (gen === loadGenRef.current) setLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => {
    void load();
    return () => {
      loadGenRef.current += 1;
    };
  }, [load]);

  usePageRefresh('/analytics/comparisons', () => {
    void load();
  });

  function openReport(item: AnalysisComparisonSummary) {
    openPath(`/analytics/comparisons/${item.comparisonId}`, item.title || '对比分析');
  }

  async function onDelete(comparisonId: string) {
    if (!canDelete) {
      toast({ title: COMPARISON_HISTORY_COPY.needDeletePermission, variant: 'destructive' });
      return;
    }
    if (!window.confirm(COMPARISON_HISTORY_COPY.deleteOneConfirm)) return;
    setBusyId(comparisonId);
    try {
      const res = await apiFetch<AnalysisComparisonDeleteResult>(
        `/api/analysis/comparisons/${encodeURIComponent(comparisonId)}`,
        { method: 'DELETE' },
      );
      toast({ title: COMPARISON_HISTORY_COPY.deleteOneOk, description: res.message });
      setItems((prev) => prev.filter((item) => item.comparisonId !== comparisonId));
      setTotal((n) => Math.max(0, n - 1));
      await load();
    } catch (e) {
      toast({
        title: COMPARISON_HISTORY_COPY.deleteOneFailed,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <PageHeader title={<PageTitle>{COMPARISON_HISTORY_COPY.pageTitle}</PageTitle>} />
      <p className="text-sm text-muted-foreground">{COMPARISON_HISTORY_COPY.pageHint}</p>

      {loading && items.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          加载中…
        </div>
      ) : null}

      {!loading && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{COMPARISON_HISTORY_COPY.empty}</p>
      ) : null}

      {items.length > 0 ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{COMPARISON_HISTORY_COPY.colTime}</th>
                <th className="px-3 py-2 font-medium">{COMPARISON_HISTORY_COPY.colName}</th>
                <th className="px-3 py-2 font-medium">{COMPARISON_HISTORY_COPY.colBaseline}</th>
                <th className="px-3 py-2 font-medium">{COMPARISON_HISTORY_COPY.colTarget}</th>
                <th className="px-3 py-2 font-medium tabular-nums">{COMPARISON_HISTORY_COPY.colTotals}</th>
                <th className="px-3 py-2 text-right font-medium">{COMPARISON_HISTORY_COPY.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => (
                <tr
                  key={item.comparisonId}
                  className="cursor-pointer hover:bg-muted/30"
                  onClick={() => openReport(item)}
                >
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {formatTime(item.createdAt)}
                    {item.createdBy ? (
                      <div className="text-[11px] text-muted-foreground/80">{item.createdBy}</div>
                    ) : null}
                  </td>
                  <td className="max-w-[12rem] truncate px-3 py-2 font-medium">{item.title}</td>
                  <td className="max-w-[10rem] truncate px-3 py-2 text-muted-foreground">{item.leftLabel}</td>
                  <td className="max-w-[10rem] truncate px-3 py-2 text-muted-foreground">{item.rightLabel}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {item.leftTotal} → {item.rightTotal}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => openReport(item)}>
                        {COMPARISON_HISTORY_COPY.viewReport}
                      </Button>
                      {canDelete ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 gap-1 text-destructive hover:text-destructive"
                          disabled={busyId === item.comparisonId}
                          onClick={() => void onDelete(item.comparisonId)}
                        >
                          {busyId === item.comparisonId ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                          {COMPARISON_HISTORY_COPY.deleteOne}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {total > pageSize ? (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">
            共 {total} 条 · {page}/{pageCount}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="size-4" />
            {!isMobile ? '上一页' : null}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page >= pageCount || loading}
            onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
          >
            {!isMobile ? '下一页' : null}
            <ChevronRight className="size-4" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

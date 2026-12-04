import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalysisBatchListResponse,
  AnalysisBatchStatus,
  AnalysisBatchSummary,
  AnalysisClearResult,
  AnalysisBatchDeleteResult,
  AnalysisComparisonResponse,
} from '@voc/shared';
import {
  ANALYSIS_HISTORY_COPY,
  ANALYTICS_COPY,
  analysisBatchLabel,
  canDeleteAnalysis,
} from '@voc/shared';
import { GitCompare, Loader2, Trash2 } from 'lucide-react';
import { apiFetch } from '@/api';
import { PageHeader, PageTitle } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/toast';
import { useAuth } from '@/hooks/use-auth';
import { usePageRefresh, notifyPageRefresh } from '@/hooks/use-page-refresh';
import { useWorkspaceTabs } from '@/components/workspace-tabs';
import { buildListQuery } from '@/lib/list-query';
import { useIsMobile } from '@/hooks/use-is-mobile';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { NamePromptDialog } from '@/components/name-prompt-dialog';

function isDone(status: AnalysisBatchStatus) {
  return status === 'succeeded' || status === 'partial';
}

const STATUS_LABEL: Record<AnalysisBatchStatus, string> = {
  queued: ANALYSIS_HISTORY_COPY.statusQueued,
  running: ANALYSIS_HISTORY_COPY.statusRunning,
  succeeded: ANALYSIS_HISTORY_COPY.statusSucceeded,
  failed: ANALYSIS_HISTORY_COPY.statusFailed,
  // 历史数据可能仍是 partial，统一展示为已完成
  partial: ANALYSIS_HISTORY_COPY.statusSucceeded,
};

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

export function AnalysisHistoryPage({ isActive: _isActive = true }: { isActive?: boolean }) {
  const { access } = useAuth();
  const { openPath } = useWorkspaceTabs();
  const canDelete = access ? canDeleteAnalysis(access) : false;
  const isMobile = useIsMobile();
  const [items, setItems] = useState<AnalysisBatchSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearBusy, setClearBusy] = useState(false);
  const [picked, setPicked] = useState<AnalysisBatchSummary[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareBusy, setCompareBusy] = useState(false);
  const loadGenRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(
    async (poll: boolean) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
      const gen = ++loadGenRef.current;
      if (!poll) setLoading(true);
      try {
        const res = await apiFetch<AnalysisBatchListResponse>(
          `/api/analysis/batches?${buildListQuery({ page, pageSize })}`,
          { cache: 'no-store' },
        );
        if (gen !== loadGenRef.current) return;
        setItems(res.items);
        setTotal(res.total);
        setLoading(false);
        const hasPending = res.items.some(
          (b) => b.status === 'queued' || b.status === 'running',
        );
        if (poll && hasPending) {
          timerRef.current = setTimeout(() => void load(true), 2000);
        }
      } catch (e) {
        if (gen !== loadGenRef.current) return;
        toast({
          title: ANALYSIS_HISTORY_COPY.loadFailed,
          description: e instanceof Error ? e.message : undefined,
          variant: 'destructive',
        });
        setLoading(false);
      }
    },
    [page, pageSize],
  );

  useEffect(() => {
    void load(true);
    return () => {
      loadGenRef.current += 1;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load]);

  usePageRefresh('/analytics/history', () => {
    void load(true);
  });

  async function onDeleteOne(batchId: string) {
    if (!canDelete) {
      toast({ title: ANALYSIS_HISTORY_COPY.needDeletePermission, variant: 'destructive' });
      return;
    }
    if (!window.confirm(ANALYSIS_HISTORY_COPY.deleteOneConfirm)) return;
    setBusyId(batchId);
    try {
      const res = await apiFetch<AnalysisBatchDeleteResult>(
        `/api/analysis/batches/${encodeURIComponent(batchId)}`,
        { method: 'DELETE' },
      );
      toast({ title: ANALYSIS_HISTORY_COPY.deleteOneOk, description: res.message });
      setItems((prev) => prev.filter((b) => b.batchId !== batchId));
      setTotal((n) => Math.max(0, n - 1));
      notifyPageRefresh('/analytics/history');
      await load(false);
    } catch (e) {
      toast({
        title: ANALYSIS_HISTORY_COPY.deleteOneFailed,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function onClearAll() {
    if (!canDelete) {
      toast({ title: ANALYSIS_HISTORY_COPY.needDeletePermission, variant: 'destructive' });
      return;
    }
    if (!window.confirm(ANALYTICS_COPY.clearAnalysisConfirm)) return;
    setClearBusy(true);
    try {
      const res = await apiFetch<AnalysisClearResult>('/api/analysis/clear', {
        method: 'POST',
        json: {},
      });
      toast({ title: ANALYTICS_COPY.clearAnalysisOk, description: res.message });
      setItems([]);
      setTotal(0);
      setPage(1);
      notifyPageRefresh('/analytics/history');
      await load(false);
    } catch (e) {
      toast({
        title: ANALYTICS_COPY.clearAnalysisFailed,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setClearBusy(false);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const orderedPick = [...picked].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  function togglePick(batch: AnalysisBatchSummary) {
    if (!isDone(batch.status)) {
      toast({ title: ANALYSIS_HISTORY_COPY.compareOnlyDone });
      return;
    }
    const exists = picked.some((item) => item.batchId === batch.batchId);
    if (!exists && picked.length >= 2) {
      toast({ title: ANALYSIS_HISTORY_COPY.compareMax });
      return;
    }
    setPicked((prev) =>
      exists ? prev.filter((item) => item.batchId !== batch.batchId) : [...prev, batch],
    );
  }

  function openCompare() {
    if (picked.length !== 2) {
      toast({ title: ANALYSIS_HISTORY_COPY.compareNeedTwo });
      return;
    }
    setCompareOpen(true);
  }

  async function submitCompare(name: string) {
    const left = orderedPick[0];
    const right = orderedPick[1];
    if (!left || !right) return;
    setCompareBusy(true);
    try {
      const report = await apiFetch<AnalysisComparisonResponse>('/api/analysis/comparisons', {
        method: 'POST',
        json: {
          leftBatchId: left.batchId,
          rightBatchId: right.batchId,
          title: name,
        },
      });
      setCompareOpen(false);
      setPicked([]);
      toast({ title: ANALYSIS_HISTORY_COPY.compareStarted, description: report.title });
      notifyPageRefresh('/analytics/comparisons');
      openPath(`/analytics/comparisons/${report.comparisonId}`, report.title);
    } catch (e) {
      toast({
        title: ANALYSIS_HISTORY_COPY.compareFailed,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setCompareBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={<PageTitle>{ANALYSIS_HISTORY_COPY.pageTitle}</PageTitle>}
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="gap-1.5"
              disabled={compareBusy || picked.length !== 2}
              onClick={openCompare}
            >
              {compareBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <GitCompare className="size-3.5" />
              )}
              {compareBusy ? ANALYSIS_HISTORY_COPY.compareBusy : ANALYSIS_HISTORY_COPY.compare}
            </Button>
            {canDelete ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5 text-destructive hover:text-destructive"
              disabled={clearBusy || loading}
              onClick={() => void onClearAll()}
            >
              {clearBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {clearBusy
                ? ANALYTICS_COPY.clearAnalysisBusy
                : ANALYSIS_HISTORY_COPY.clearAll}
            </Button>
            ) : null}
          </>
        }
      />
      <p className="text-sm text-muted-foreground">{ANALYSIS_HISTORY_COPY.pageHint}</p>

      {loading && items.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          加载中…
        </div>
      ) : null}

      {!loading && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{ANALYSIS_HISTORY_COPY.empty}</p>
      ) : null}

      {items.length > 0 ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="w-10 px-3 py-2 font-medium">
                  <span className="sr-only">{ANALYSIS_HISTORY_COPY.compare}</span>
                </th>
                <th className="px-3 py-2 font-medium">{ANALYSIS_HISTORY_COPY.colName}</th>
                <th className="px-3 py-2 font-medium">{ANALYSIS_HISTORY_COPY.colTime}</th>
                <th className="px-3 py-2 font-medium">{ANALYSIS_HISTORY_COPY.colStatus}</th>
                <th className="px-3 py-2 font-medium tabular-nums">
                  {ANALYSIS_HISTORY_COPY.colTotal}
                </th>
                <th className="px-3 py-2 font-medium tabular-nums">
                  {ANALYSIS_HISTORY_COPY.colIssues}
                </th>
                <th className="px-3 py-2 font-medium">{ANALYSIS_HISTORY_COPY.colModel}</th>
                <th className="px-3 py-2 font-medium text-right">
                  {ANALYSIS_HISTORY_COPY.colActions}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((b) => {
                const label = analysisBatchLabel(b);
                const selected = picked.some((item) => item.batchId === b.batchId);
                return (
                <tr
                  key={b.batchId}
                  className={selected ? 'cursor-pointer bg-accent/40' : 'cursor-pointer hover:bg-muted/30'}
                  onClick={() => openPath(`/analytics/batches/${b.batchId}`, label)}
                >
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={selected}
                      disabled={!isDone(b.status)}
                      aria-label={`${ANALYSIS_HISTORY_COPY.compare} ${label}`}
                      onCheckedChange={() => togglePick(b)}
                    />
                  </td>
                  <td className="max-w-[12rem] truncate px-3 py-2 font-medium" title={label}>
                    {label}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {formatTime(b.createdAt)}
                    {b.createdBy ? (
                      <div className="text-[11px] text-muted-foreground/80">{b.createdBy}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{STATUS_LABEL[b.status] ?? b.status}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {b.succeeded + b.failed + b.pendingReview}/{b.total}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{b.formalIssueCount}</td>
                  <td className="max-w-[10rem] truncate px-3 py-2 text-xs text-muted-foreground">
                    {b.modelVersion}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div
                      className="inline-flex items-center justify-end gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        onClick={() => openPath(`/analytics/batches/${b.batchId}`, label)}
                      >
                        {ANALYSIS_HISTORY_COPY.viewReport}
                      </Button>
                      {canDelete ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 gap-1 text-destructive hover:text-destructive"
                          disabled={busyId === b.batchId || clearBusy}
                          onClick={() => void onDeleteOne(b.batchId)}
                        >
                          {busyId === b.batchId ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                          {ANALYSIS_HISTORY_COPY.deleteOne}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
                );
              })}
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

      <NamePromptDialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        title={ANALYSIS_HISTORY_COPY.compareDialogTitle}
        description={ANALYSIS_HISTORY_COPY.compareDialogHint}
        label={ANALYSIS_HISTORY_COPY.compareNameLabel}
        placeholder={ANALYSIS_HISTORY_COPY.compareNamePlaceholder}
        confirmText={compareBusy ? ANALYSIS_HISTORY_COPY.compareBusy : ANALYSIS_HISTORY_COPY.compare}
        busy={compareBusy}
        extra={
          orderedPick.length === 2 ? (
            <div className="space-y-1 text-sm">
              <p>
                <span className="text-muted-foreground">{ANALYSIS_HISTORY_COPY.compareBaseline}</span>
                {' '}
                {analysisBatchLabel(orderedPick[0]!)}
              </p>
              <p>
                <span className="text-muted-foreground">{ANALYSIS_HISTORY_COPY.compareTarget}</span>
                {' '}
                {analysisBatchLabel(orderedPick[1]!)}
              </p>
            </div>
          ) : null
        }
        onConfirm={(name) => void submitCompare(name)}
      />
    </div>
  );
}

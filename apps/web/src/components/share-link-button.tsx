import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { toast } from '@/components/toast';

export function ShareLinkButton({
  resetKey,
  buttonLabel,
  copiedLabel,
  failedTitle,
  hint,
  onCreate,
}: {
  resetKey?: string;
  buttonLabel: string;
  copiedLabel: string;
  failedTitle: string;
  hint: string;
  onCreate: () => Promise<{ path: string; expiresAt: string }>;
}) {
  const [sharing, setSharing] = useState(false);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setUrl(null);
    setCopied(false);
    setOpen(false);
    setExpiresAt(null);
  }, [resetKey]);

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
  }, []);

  async function share() {
    if (sharing) return;
    setSharing(true);
    try {
      const res = await onCreate();
      const next = `${window.location.origin}${res.path}`;
      setUrl(next);
      setExpiresAt(res.expiresAt);
      let ok = false;
      try {
        await navigator.clipboard.writeText(next);
        ok = true;
      } catch {
        ok = false;
      }
      setCopied(ok);
      setOpen(true);
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setOpen(false);
        setCopied(false);
      }, 4000);
    } catch (e) {
      setOpen(false);
      toast({
        title: failedTitle,
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setSharing(false);
    }
  }

  async function copyAgain() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: failedTitle, description: url, variant: 'destructive' });
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next && timerRef.current != null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      }}
    >
      <PopoverAnchor asChild>
        <Button type="button" variant="outline" size="sm" disabled={sharing} onClick={() => void share()}>
          {sharing ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : copied ? (
            <Check className="size-3.5" />
          ) : (
            <Share2 className="size-3.5" />
          )}
          {buttonLabel}
        </Button>
      </PopoverAnchor>
      <PopoverContent align="end" className="w-80 space-y-2 p-3">
        <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
          {copied ? copiedLabel : buttonLabel}
        </p>
        <p className="text-xs text-muted-foreground">{hint}</p>
        {url ? (
          <button
            type="button"
            className="w-full break-all rounded-md border bg-muted/40 px-2 py-1.5 text-left text-xs text-foreground hover:bg-muted/70"
            onClick={() => void copyAgain()}
          >
            {url}
          </button>
        ) : null}
        {expiresAt ? (
          <p className="text-[11px] text-muted-foreground tabular-nums">
            有效至 {new Date(expiresAt).toLocaleString()}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

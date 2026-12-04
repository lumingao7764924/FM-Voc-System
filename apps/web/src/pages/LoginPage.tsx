import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { canAccessPage, firstAllowedPath, pathToPageKey, type LoginResponse } from '@voc/shared';
import { apiFetch, setSessionKey } from '@/api';
import { useAuth } from '@/hooks/use-auth';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ThemeToggle } from '@/components/theme-toggle';

const GSI_SRC = 'https://accounts.google.com/gsi/client';

function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
    const script = existing ?? document.createElement('script');
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => reject(new Error('Google 登录组件加载失败')), { once: true });
    if (!existing) {
      script.src = GSI_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
}

function resolvePostLoginPath(raw: string | null, access: LoginResponse['access']): string {
  const home = firstAllowedPath(access);
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login')) return home;
  const page = pathToPageKey(raw);
  if (page && !canAccessPage(access, page)) return home;
  return raw;
}

export function LoginPage() {
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const { refresh } = useAuth();
  const [clientId, setClientId] = useState<string | null>(null);
  const [error, setError] = useState(searchParams.get('error') ?? '');
  const [busy, setBusy] = useState(false);
  const googleButton = useRef<HTMLDivElement>(null);

  useEffect(() => {
    apiFetch<{ googleClientId: string }>('/api/auth/config', { encrypt: false })
      .then((config) => setClientId(config.googleClientId))
      .catch((err) => setError(err instanceof Error ? err.message : '登录配置加载失败'));
  }, []);

  useEffect(() => {
    const host = googleButton.current;
    if (!clientId || !host) return;
    let cancelled = false;
    let renderedWidth = 0;

    const paint = () => {
      if (cancelled || !window.google || !host) return;
      const width = Math.round(host.getBoundingClientRect().width);
      if (width < 200 || width === renderedWidth) return;
      renderedWidth = width;
      host.replaceChildren();
      window.google.accounts.id.renderButton(host, {
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        width,
        locale: 'zh-CN',
      });
    };

    loadGoogleScript()
      .then(() => {
        if (cancelled || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          ux_mode: 'popup',
          callback: ({ credential }) => {
            void (async () => {
              setError('');
              setBusy(true);
              try {
                const res = await apiFetch<LoginResponse>('/api/auth/google', {
                  method: 'POST',
                  json: { credential },
                  encrypt: false,
                });
                setSessionKey(res.sessionKey);
                await refresh();
                nav(resolvePostLoginPath(searchParams.get('next'), res.access));
              } catch (err) {
                setError(err instanceof Error ? err.message : '登录失败');
              } finally {
                setBusy(false);
              }
            })();
          },
        });
        paint();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Google 登录组件加载失败'));

    const observer = new ResizeObserver(() => paint());
    observer.observe(host);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [clientId, nav, refresh, searchParams]);

  return (
    <div className="relative flex min-h-svh items-center justify-center bg-muted/40 px-4 py-10">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <Card className="w-full max-w-sm border shadow-sm">
        <CardHeader>
          <CardTitle className="text-xl font-semibold tracking-tight">登录</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {clientId ? (
            <div
              ref={googleButton}
              className={busy ? 'w-full pointer-events-none opacity-60' : 'w-full'}
            />
          ) : clientId === '' ? (
            <p className="text-sm text-muted-foreground">请先在服务端配置 GOOGLE_CLIENT_ID</p>
          ) : error ? null : (
            <p className="text-sm text-muted-foreground">正在准备 Google 登录…</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

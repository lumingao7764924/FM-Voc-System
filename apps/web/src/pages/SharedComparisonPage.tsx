import { useParams } from 'react-router-dom';
import { ComparisonReportPage } from '@/pages/ComparisonReportPage';
import { ThemeToggle } from '@/components/theme-toggle';

/** 免登录公开分享页：/c/:token */
export function SharedComparisonPage() {
  const { token } = useParams<{ token: string }>();
  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-sm text-muted-foreground">
        无效的分享链接
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl space-y-2 px-4 py-5 sm:px-6">
        <div className="flex justify-end">
          <ThemeToggle />
        </div>
        <ComparisonReportPage shareToken={token} publicView />
      </div>
    </div>
  );
}

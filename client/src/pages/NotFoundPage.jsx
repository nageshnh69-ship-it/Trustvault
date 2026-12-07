import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldQuestion } from 'lucide-react';
import { Brand } from '../components/ui';

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 py-12 text-center">
      <Brand />
      <div className="mt-10 flex h-16 w-16 items-center justify-center rounded-2xl bg-ink-950 text-emerald-400">
        <ShieldQuestion className="h-7 w-7" />
      </div>
      <p className="mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">404</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink-950">Page not found</h1>
      <p className="mt-2 max-w-sm text-sm text-slate-500">
        The page you requested does not exist, or you no longer have access to it.
      </p>
      <Link to="/" className="btn-primary mt-6">
        <ArrowLeft className="h-4 w-4" /> Back to your vault
      </Link>
    </div>
  );
}

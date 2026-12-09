import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Mail, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Brand, InlineError, Spinner } from '../components/ui';

export default function VerifyEmailPage() {
  const { user, setUser } = useAuth();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [status, setStatus] = useState(token ? 'loading' : 'missing'); // loading | ok | error | missing
  const [message, setMessage] = useState('');
  // A verification token is single use. React StrictMode mounts effects twice
  // in development, so share one in-flight request instead of consuming it twice.
  const requestRef = useRef(null);

  useEffect(() => {
    if (!token || requestRef.current) return undefined;
    requestRef.current = (async () => {
      try {
        const data = await api('/auth/verify-email', { method: 'POST', body: { token } });
        // If the visitor is already signed in, refresh their cached profile so
        // the "verify your email" banner disappears immediately.
        if (user && data.user) setUser(data.user);
        setStatus('ok');
        setMessage(data.message || 'Email verified.');
      } catch (err) {
        setStatus('error');
        setMessage(err.message || 'Verification link is invalid or expired.');
      }
    })();
    return undefined;
  }, [token, user, setUser]);

  return (
    <div className="min-h-screen bg-slate-50/70 px-5 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex justify-center"><Brand /></div>
        <div className="card p-6 sm:p-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
            {status === 'loading' ? <Spinner className="h-5 w-5" /> : status === 'ok' ? <CheckCircle2 className="h-6 w-6 text-emerald-600" /> : status === 'missing' ? <Mail className="h-6 w-6 text-slate-500" /> : <XCircle className="h-6 w-6 text-rose-600" />}
          </div>

          {status === 'loading' ? (
            <>
              <h1 className="text-xl font-bold text-ink-950">Verifying your email…</h1>
              <p className="mt-2 text-sm text-slate-500">Just a moment while we confirm your link.</p>
            </>
          ) : status === 'ok' ? (
            <>
              <h1 className="text-xl font-bold text-ink-950">Email verified</h1>
              <p className="mt-2 text-sm text-slate-500">{message}</p>
              <Link to="/login" className="btn-primary mt-6 w-full">Continue to sign in</Link>
            </>
          ) : status === 'missing' ? (
            <>
              <h1 className="text-xl font-bold text-ink-950">Verification link missing</h1>
              <p className="mt-2 text-sm text-slate-500">This page needs a verification token. Use the link from your email, or request a new one.</p>
              <div className="mt-6 space-y-2">
                <Link to="/login" className="btn-primary w-full">Go to sign in</Link>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-xl font-bold text-ink-950">Link invalid or expired</h1>
              <p className="mt-2 text-sm text-slate-500">{message}</p>
              <div className="mt-4 text-left">
                <InlineError>Request a new verification email from the sign-in page after registering, or sign in if verification is not required.</InlineError>
              </div>
              <div className="mt-6 space-y-2">
                <Link to="/login" className="btn-primary w-full">Go to sign in</Link>
                <Link to="/forgot-password" className="btn-secondary w-full">Forgot password?</Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

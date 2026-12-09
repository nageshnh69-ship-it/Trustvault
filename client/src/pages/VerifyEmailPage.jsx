import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, KeyRound, Mail, MailCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Brand, InlineError, Spinner } from '../components/ui';

export default function VerifyEmailPage() {
  const { user, setUser } = useAuth();
  const [params] = useSearchParams();
  const [email, setEmail] = useState((params.get('email') || user?.email || '').trim().toLowerCase());
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState('form'); // form | ok

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    setBusy(true);
    try {
      const data = await api('/auth/verify-email', {
        method: 'POST',
        body: { email, code: code.trim() },
      });
      // If the visitor is already signed in, refresh the cached profile so the
      // "verify your email" banner disappears immediately.
      if (user && data.user) setUser(data.user);
      setStatus('ok');
      setNotice(data.message || 'Email verified.');
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        setError(err.details.map((item) => item.message).join('. '));
      } else {
        setError(err.message || 'Verification code is invalid or expired.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setNotice('');
    if (!email.trim()) {
      setError('Enter your email address first, then request a new code.');
      return;
    }
    setResendBusy(true);
    try {
      const res = await api('/auth/resend-verification', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setNotice(res?.message || 'If the account is unverified, a new code has been sent.');
      setCode('');
    } catch (err) {
      setError(err.message || 'Could not send a verification code.');
    } finally {
      setResendBusy(false);
    }
  };

  const alreadyVerified = Boolean(user?.emailVerifiedAt);

  return (
    <div className="min-h-screen bg-slate-50/70 px-5 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex justify-center"><Brand /></div>
        <div className="card p-6 sm:p-7">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
              {status === 'ok' || alreadyVerified ? <CheckCircle2 className="h-6 w-6 text-emerald-600" /> : <Mail className="h-6 w-6" />}
            </div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Account security</p>
            <h1 className="mt-2 text-xl font-bold text-ink-950">
              {status === 'ok' ? 'Email verified' : alreadyVerified ? 'Email already verified' : 'Verify your email'}
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              {status === 'ok'
                ? notice
                : alreadyVerified
                  ? 'This address is already confirmed. No further action is needed.'
                  : 'Enter the 6-digit code we emailed you. Codes expire after 10 minutes and allow 5 attempts.'}
            </p>
          </div>

          {status === 'ok' ? (
            <div className="space-y-3">
              <Link to={user ? '/' : '/login'} className="btn-primary w-full">
                {user ? 'Go to dashboard' : 'Continue to sign in'}
              </Link>
              <Link to="/login" className="btn-secondary w-full">Back to sign in</Link>
            </div>
          ) : alreadyVerified ? (
            <div className="space-y-3">
              <Link to="/" className="btn-primary w-full">Go to dashboard</Link>
              <Link to="/login" className="btn-secondary w-full">Back to sign in</Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {error ? <InlineError>{error}</InlineError> : null}
              {notice ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  {notice}
                </div>
              ) : null}
              <div>
                <label className="label" htmlFor="email">Email address</label>
                <input
                  id="email"
                  type="email"
                  className="input"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="code">6-digit verification code</label>
                <div className="relative">
                  <input
                    id="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="input pr-11 tracking-[0.3em]"
                    placeholder="000000"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                    maxLength={6}
                  />
                  <KeyRound className="absolute inset-y-0 right-0 my-auto mr-3.5 h-4 w-4 text-slate-400" />
                </div>
              </div>
              <button type="submit" className="btn-primary w-full py-3" disabled={busy}>
                {busy ? <><Spinner className="h-4 w-4" /> Verifying…</> : <><MailCheck className="h-4 w-4" /> Verify email</>}
              </button>
              <div className="text-center">
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resendBusy}
                  className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline disabled:opacity-60"
                >
                  {resendBusy ? 'Sending a new code…' : 'Need a new code?'}
                </button>
              </div>
            </form>
          )}

          <div className="mt-6 text-center text-sm">
            <Link to="/login" className="font-semibold text-emerald-700 hover:underline">Back to sign in</Link>
          </div>
        </div>
      </div>
    </div>
  );
}

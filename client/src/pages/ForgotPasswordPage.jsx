import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mail, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { Brand, InlineError, Spinner } from '../components/ui';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email: email.trim() } });
      setSent(true);
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        setError(err.details.map((item) => item.message).join('. '));
      } else {
        setError(err.message || 'Could not send reset link.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50/70 px-5 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Brand />
        </div>
        <div className="card p-6 sm:p-7">
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Account recovery</p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink-950">Reset your password</h1>
            <p className="mt-2 text-sm text-slate-500">
              Enter your email and we’ll send a secure, one-time reset link. The link expires in 30 minutes.
            </p>
          </div>

          {sent ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                <div className="flex items-start gap-2.5">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Check your email</p>
                    <p className="mt-1 text-emerald-700">
                      If an account exists for <span className="font-medium">{email}</span>, a password reset link has been sent.
                      If you don&apos;t see it, check spam or request another link.
                    </p>
                  </div>
                </div>
              </div>
              <button type="button" className="btn-secondary w-full" onClick={() => setSent(false)}>
                Send another link
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {error ? <InlineError>{error}</InlineError> : null}
              <div>
                <label className="label" htmlFor="email">Email address</label>
                <input
                  id="email"
                  type="email"
                  className="input"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn-primary w-full py-3" disabled={busy}>
                {busy ? <><Spinner className="h-4 w-4" /> Sending link…</> : 'Send reset link'}
              </button>
            </form>
          )}

          <div className="mt-6 flex items-center justify-between gap-3 text-sm">
            <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
              <ArrowLeft className="h-4 w-4" /> Back to sign in
            </Link>
          </div>
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-[11px] leading-relaxed text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>For your security, we don&apos;t reveal whether an email is registered. Reset links are single-use and invalidate existing sessions after a password change.</span>
        </div>
      </div>
    </div>
  );
}

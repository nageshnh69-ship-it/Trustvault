import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Mail, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { Brand, InlineError, Spinner } from '../components/ui';

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const address = email.trim().toLowerCase();
      await api('/auth/forgot-password', { method: 'POST', body: { email: address } });
      navigate(`/reset-password?email=${encodeURIComponent(address)}`, { state: { sent: true } });
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        setError(err.details.map((item) => item.message).join('. '));
      } else {
        setError(err.message || 'Could not send the reset code.');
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
              Enter your email and we&apos;ll send a password reset link (and a backup code). The link/code expires in 10 minutes and can be used only once.
            </p>
          </div>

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
              {busy ? <><Spinner className="h-4 w-4" /> Sending code…</> : <><Mail className="h-4 w-4" /> Send reset code</>}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-between gap-3 text-sm">
            <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
              <ArrowLeft className="h-4 w-4" /> Back to sign in
            </Link>
            <Link to="/verify-email" className="font-semibold text-emerald-700 hover:underline">
              Verify email
            </Link>
          </div>
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-[11px] leading-relaxed text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>
            For your security, we don&apos;t reveal whether an email is registered. Codes are single-use,
            hashed at rest, limited to 5 attempts, and invalidate existing sessions after a password change.
          </span>
        </div>
      </div>
    </div>
  );
}

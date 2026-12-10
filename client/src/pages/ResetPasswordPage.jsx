import { useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Brand, InlineError, Spinner } from '../components/ui';
import { cx } from '../lib/cn';

function PasswordChecks({ password }) {
  const checks = useMemo(
    () => [
      { label: 'At least 12 characters', valid: password.length >= 12 },
      { label: 'Contains a letter', valid: /[A-Za-z]/.test(password) },
      { label: 'Contains a number', valid: /[0-9]/.test(password) },
    ],
    [password]
  );
  return (
    <ul className="mt-2.5 space-y-1.5">
      {checks.map((check) => (
        <li key={check.label} className="flex items-center gap-2 text-xs">
          <span className={cx('flex h-4 w-4 items-center justify-center rounded-full', check.valid ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400')}>
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </span>
          <span className={check.valid ? 'text-emerald-700' : 'text-slate-500'}>{check.label}</span>
        </li>
      ))}
    </ul>
  );
}

export default function ResetPasswordPage() {
  const { setUser } = useAuth();
  const [params] = useSearchParams();
  const location = useLocation();
  const email = (params.get('email') || '').trim().toLowerCase();
  const codeFromLink = (params.get('code') || '').replace(/\D/g, '').slice(0, 6);
  const [code, setCode] = useState(codeFromLink);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(
    location.state?.sent ? 'A password reset link and code have been sent. Check your inbox and spam folder.' : (codeFromLink ? 'Reset link verified. Choose a new password below.' : '')
  );
  const [done, setDone] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!email) {
      setError('This page is missing an email address. Please request a new reset code.');
      return;
    }
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: { email, code: code.trim(), password },
      });
      setUser(null);
      setDone(true);
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        setError(err.details.map((item) => item.message).join('. '));
      } else {
        setError(err.message || 'Could not reset password.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setNotice('');
    if (!email) return;
    setResendBusy(true);
    try {
      const res = await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setNotice(res?.message || 'If that account exists, a new reset code has been sent.');
      setCode('');
    } catch (err) {
      setError(err.message || 'Could not send a new code.');
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50/70 px-5 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex justify-center"><Brand /></div>
        <div className="card p-6 sm:p-7">
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Account recovery</p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink-950">Choose a new password</h1>
            <p className="mt-2 text-sm text-slate-500">
              {codeFromLink ? 'Your reset link opened this page.' : 'Open the reset link from your email, or enter the code below.'}{' '}
              Account: <span className="font-medium text-slate-700">{email || 'your address'}</span>.
            </p>
          </div>

          {!email ? (
            <div className="space-y-4">
              <InlineError>This reset page is missing an email address. Please request a new code.</InlineError>
              <Link to="/forgot-password" className="btn-primary w-full">Request a reset code</Link>
            </div>
          ) : done ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                <p className="font-semibold">Password updated</p>
                <p className="mt-1 text-emerald-700">Your password was changed and other sessions were signed out. You can now sign in with your new password.</p>
              </div>
              <Link to="/login" className="btn-primary w-full">Sign in</Link>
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
                <label className="label" htmlFor="code">6-digit reset code</label>
                <div className="relative">
                  <input
                    id="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="input pr-11 tracking-[0.3em]"
                    placeholder="000000"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                    maxLength={6}
                  />
                  <KeyRound className="absolute inset-y-0 right-0 my-auto mr-3.5 h-4 w-4 text-slate-400" />
                </div>
              </div>
              <div>
                <label className="label" htmlFor="password">New password</label>
                <div className="relative">
                  <input
                    id="password"
                    type={show ? 'text' : 'password'}
                    className="input pr-11"
                    autoComplete="new-password"
                    placeholder="At least 12 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={12}
                    maxLength={128}
                  />
                  <button type="button" onClick={() => setShow((v) => !v)} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-400 transition hover:text-slate-700" aria-label={show ? 'Hide password' : 'Show password'}>
                    {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <PasswordChecks password={password} />
              </div>
              <div>
                <label className="label" htmlFor="confirm">Confirm new password</label>
                <input id="confirm" type={show ? 'text' : 'password'} className="input" autoComplete="new-password" placeholder="Repeat your new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
              </div>
              <button type="submit" className="btn-primary w-full py-3" disabled={busy}>
                {busy ? <><Spinner className="h-4 w-4" /> Updating password…</> : <><Lock className="h-4 w-4" /> Update password</>}
              </button>
              <div className="text-center">
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resendBusy}
                  className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline disabled:opacity-60"
                >
                  {resendBusy ? 'Sending a new code…' : 'Didn’t get a code? Send a new one'}
                </button>
              </div>
            </form>
          )}

          <div className="mt-6 text-sm">
            <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
              <ArrowLeft className="h-4 w-4" /> Back to sign in
            </Link>
          </div>
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-[11px] leading-relaxed text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>Reset codes are single-use, expire after 10 minutes and allow 5 attempts. After reset, all existing sessions are revoked so a stolen session can’t survive a password change.</span>
        </div>
      </div>
    </div>
  );
}

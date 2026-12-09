import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  ShieldCheck,
  TimerReset,
  FileLock2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { api } from '../lib/api';
import { cx } from '../lib/cn';
import { Brand, InlineError, Spinner } from '../components/ui';

function Feature({ icon: Icon, title, children }) {
  return (
    <div className="flex gap-3.5">
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-emerald-400">
        <Icon className="h-4 w-4" />
      </div>
      <div>
        <p className="text-sm font-semibold text-white">{title}</p>
        <p className="mt-1 text-sm leading-relaxed text-slate-400">{children}</p>
      </div>
    </div>
  );
}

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
          <span
            className={cx(
              'flex h-4 w-4 items-center justify-center rounded-full',
              check.valid ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400'
            )}
          >
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </span>
          <span className={check.valid ? 'text-emerald-700' : 'text-slate-500'}>{check.label}</span>
        </li>
      ))}
    </ul>
  );
}

export default function AuthPage({ mode = 'login' }) {
  const isRegister = mode === 'register';
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const target = location.state?.from || '/';

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');

    if (isRegister && password !== confirm) {
      setError('Passwords do not match');
      return;
    }

    setSubmitting(true);
    try {
      if (isRegister) {
        const result = await register(name.trim(), email.trim(), password);
        if (result && result.pending) {
          setNotice(
            'Account created. Check your email and open the verification link before signing in.'
          );
          toast.success('Verification email sent.');
        } else {
          toast.success('Account created. Check your email for a verification link.');
          navigate('/', { replace: true });
        }
      } else {
        await login(email.trim(), password);
        navigate(target, { replace: true });
      }
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        setError(err.details.map((item) => item.message).join('. '));
      } else {
        setError(err.message || 'Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setNotice('');
    if (!email.trim()) {
      setError('Enter your email address first, then request a new verification link.');
      return;
    }
    setResendBusy(true);
    try {
      const res = await api('/auth/resend-verification', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setNotice(res?.message || 'If the account is unverified, a new link has been sent.');
    } catch (err) {
      setError(err.message || 'Could not send verification link.');
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-white lg:grid lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-ink-950 px-12 py-10 lg:flex lg:flex-col">
        <div className="absolute inset-0 bg-grid opacity-60" />
        <div className="absolute -left-32 top-1/4 h-96 w-96 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-sky-500/10 blur-3xl" />

        <div className="relative z-10">
          <Brand dark />
        </div>

        <div className="relative z-10 my-auto max-w-xl py-12">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.15em] text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Security-first document sharing
          </div>
          <h1 className="text-balance text-4xl font-bold leading-[1.1] tracking-tight text-white xl:text-[44px]">
            Your documents.
            <br />
            Under lock. <span className="text-emerald-400">Under watch.</span>
          </h1>
          <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-slate-400">
            Share confidential files with precise view or download permissions, revoke access
            instantly, and keep a tamper-evident record of every action.
          </p>

          <div className="mt-10 space-y-5">
            <Feature icon={FileLock2} title="Private by default">
              Files live in private storage and are only streamed through an authorised API route.
            </Feature>
            <Feature icon={TimerReset} title="Revocation is instant">
              Permissions are re-checked on every view and download — even for an old saved URL.
            </Feature>
            <Feature icon={Fingerprint} title="Tamper-evident by design">
              Every security action is appended to a SHA-256 hash chain that can be verified end to end.
            </Feature>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-6 border-t border-white/10 pt-6 text-[11px] font-medium text-slate-500">
          <span className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-emerald-500" /> HttpOnly sessions
          </span>
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Server-side authorisation
          </span>
          <span className="flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-emerald-500" /> bcrypt hashed
          </span>
        </div>
      </section>

      <section className="flex min-h-screen flex-col bg-slate-50/70">
        <div className="flex items-center justify-between px-5 py-5 lg:hidden">
          <Brand />
          <span className="badge bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/70">
            <ShieldCheck className="h-3 w-3" /> Secure
          </span>
        </div>

        <div className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
          <div className="w-full max-w-[420px] animate-slide-up">
            <div className="mb-8">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
                {isRegister ? 'Create your account' : 'Welcome back'}
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-ink-950 sm:text-[28px]">
                {isRegister ? 'Start your private vault' : 'Sign in to TrustVault'}
              </h2>
              <p className="mt-2 text-sm text-slate-500">
                {isRegister
                  ? 'Your files stay private until you explicitly share them.'
                  : 'Access your private documents and shared files.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {error ? <InlineError>{error}</InlineError> : null}
              {notice ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800">
                  {notice}
                </div>
              ) : null}

              {isRegister ? (
                <div>
                  <label className="label" htmlFor="name">
                    Full name
                  </label>
                  <input
                    id="name"
                    className="input"
                    autoComplete="name"
                    placeholder="Ada Lovelace"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    required
                    minLength={2}
                    maxLength={80}
                  />
                </div>
              ) : null}

              <div>
                <label className="label" htmlFor="email">
                  Email address
                </label>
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
                <div className="flex items-center justify-between gap-3">
                  <label className="label mb-0" htmlFor="password">
                    Password
                  </label>
                  {!isRegister ? (
                    <Link to="/forgot-password" className="text-xs font-semibold text-emerald-700 hover:underline">
                      Forgot password?
                    </Link>
                  ) : null}
                </div>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    className="input pr-11"
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    placeholder={isRegister ? 'At least 12 characters' : 'Enter your password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    minLength={isRegister ? 12 : 1}
                    maxLength={128}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-400 transition hover:text-slate-700"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {isRegister ? <PasswordChecks password={password} /> : null}
              </div>

              {isRegister ? (
                <div>
                  <label className="label" htmlFor="confirm">
                    Confirm password
                  </label>
                  <input
                    id="confirm"
                    type={showPassword ? 'text' : 'password'}
                    className="input"
                    autoComplete="new-password"
                    placeholder="Repeat your password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    required
                  />
                </div>
              ) : null}

              <button type="submit" className="btn-primary mt-2 w-full py-3" disabled={submitting}>
                {submitting ? (
                  <>
                    <Spinner className="h-4 w-4" />
                    {isRegister ? 'Creating vault…' : 'Signing in…'}
                  </>
                ) : (
                  <>
                    {isRegister ? 'Create account' : 'Sign in'}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              {!isRegister ? (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={handleResend}
                    disabled={resendBusy}
                    className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline disabled:opacity-60"
                  >
                    {resendBusy ? 'Sending verification link…' : 'Need a new verification email?'}
                  </button>
                </div>
              ) : null}
            </form>

            <p className="mt-6 text-center text-sm text-slate-500">
              {isRegister ? 'Already have an account?' : 'New to TrustVault?'}{' '}
              <Link to={isRegister ? '/login' : '/register'} className="link">
                {isRegister ? 'Sign in' : 'Create an account'}
              </Link>
            </p>

            <div className="mt-8 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-[11px] leading-relaxed text-slate-500">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                Sessions are stored server-side and delivered through an HttpOnly, SameSite=Strict
                cookie. Signing out revokes the session immediately.
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

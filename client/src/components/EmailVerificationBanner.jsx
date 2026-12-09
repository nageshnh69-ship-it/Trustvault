import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Spinner } from './ui';

export default function EmailVerificationBanner() {
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);

  if (!user || user.emailVerifiedAt || hidden) return null;

  const resend = async () => {
    setBusy(true);
    try {
      const data = await api('/auth/resend-verification', {
        method: 'POST',
        body: { email: user.email },
      });
      toast.success(data?.message || 'Verification code sent.');
      setHidden(true);
    } catch (error) {
      toast.error(error.message || 'Could not send verification code');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5">
        <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <span className="font-semibold">Verify your email address.</span>{' '}
          <span className="text-amber-800">
            Confirming {user.email} secures password recovery and account notices.
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:pl-4">
        <Link to="/verify-email" className="btn-secondary bg-white py-1.5 text-xs">
          Enter code
        </Link>
        <button type="button" className="btn-secondary bg-white py-1.5 text-xs" onClick={resend} disabled={busy}>
          {busy ? <Spinner className="h-3.5 w-3.5" /> : null}
          Send code
        </button>
        <button
          type="button"
          className="text-xs font-medium text-amber-800 underline-offset-2 hover:underline"
          onClick={() => setHidden(true)}
        >
          Later
        </button>
      </div>
    </div>
  );
}

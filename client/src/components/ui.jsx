import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  Check,
  Copy,
  File,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Lock,
  Presentation,
  ShieldCheck,
  X,
} from 'lucide-react';
import { cx } from '../lib/cn';
import { initials, shortHash } from '../lib/format';

const BADGE_TONES = {
  slate: 'bg-slate-100 text-slate-700',
  emerald: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/70',
  amber: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200/70',
  rose: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200/70',
  sky: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/70',
  violet: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200/70',
  blue: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200/70',
  ink: 'bg-ink-950 text-white',
};

export function Badge({ tone = 'slate', children, className, icon: Icon }) {
  return (
    <span className={cx('badge', BADGE_TONES[tone] || BADGE_TONES.slate, className)}>
      {Icon ? <Icon className="h-3 w-3" /> : null}
      {children}
    </span>
  );
}

export function Brand({ dark = false, compact = false, className }) {
  return (
    <div className={cx('flex items-center gap-3', className)}>
      <div
        className={cx(
          'relative flex h-10 w-10 items-center justify-center rounded-xl shadow-sm',
          dark ? 'bg-emerald-500 text-ink-950' : 'bg-ink-950 text-emerald-400'
        )}
      >
        <ShieldCheck className="h-5.5 w-5.5" strokeWidth={2.2} />
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-400" />
      </div>
      <div className="leading-tight">
        <p className={cx('text-[17px] font-bold tracking-tight', dark ? 'text-white' : 'text-ink-950')}>
          Trust<span className="text-emerald-500">Vault</span>
        </p>
        {!compact ? (
          <p className={cx('text-[10px] font-medium uppercase tracking-[0.18em]', dark ? 'text-slate-400' : 'text-slate-400')}>
            Secure document sharing
          </p>
        ) : null}
      </div>
    </div>
  );
}

const AVATAR_TONES = [
  'bg-emerald-100 text-emerald-700',
  'bg-sky-100 text-sky-700',
  'bg-violet-100 text-violet-700',
  'bg-amber-100 text-amber-700',
  'bg-rose-100 text-rose-700',
];

export function Avatar({ name = '', size = 'md', className }) {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) % 997;
  }
  const tone = AVATAR_TONES[hash % AVATAR_TONES.length];
  const sizes = {
    sm: 'h-7 w-7 text-[10px]',
    md: 'h-9 w-9 text-xs',
    lg: 'h-12 w-12 text-sm',
  };
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full font-bold',
        tone,
        sizes[size],
        className
      )}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

const FILE_ICONS = {
  pdf: FileText,
  image: ImageIcon,
  text: FileCode2,
  sheet: FileSpreadsheet,
  doc: FileText,
  slides: Presentation,
  zip: Archive,
  file: File,
};

const FILE_TONES = {
  rose: 'bg-rose-50 text-rose-600 ring-rose-100',
  sky: 'bg-sky-50 text-sky-600 ring-sky-100',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  emerald: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
  blue: 'bg-blue-50 text-blue-600 ring-blue-100',
  amber: 'bg-amber-50 text-amber-600 ring-amber-100',
};

export function FileIcon({ kind = {}, size = 'md', className }) {
  const Icon = FILE_ICONS[kind.icon] || File;
  const sizes = {
    sm: { box: 'h-9 w-9 rounded-lg', icon: 'h-4 w-4' },
    md: { box: 'h-11 w-11 rounded-xl', icon: 'h-5 w-5' },
    lg: { box: 'h-16 w-16 rounded-2xl', icon: 'h-7 w-7' },
  };
  const s = sizes[size] || sizes.md;
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center ring-1 ring-inset',
        s.box,
        FILE_TONES[kind.tone] || FILE_TONES.slate,
        className
      )}
    >
      <Icon className={s.icon} strokeWidth={1.8} />
    </span>
  );
}

export function Spinner({ className = 'h-5 w-5', label = 'Loading' }) {
  return (
    <span role="status" aria-label={label} className="inline-flex items-center">
      <svg className={cx('animate-spin text-current', className)} viewBox="0 0 24 24" fill="none">
        <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
        <path
          className="opacity-90"
          d="M22 12a10 10 0 0 0-10-10"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export function PageLoader({ label = 'Loading your vault…' }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-slate-500">
      <div className="relative">
        <div className="absolute inset-0 animate-ping rounded-2xl bg-emerald-200/60" />
        <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-ink-950 text-emerald-400">
          <Lock className="h-5 w-5" />
        </div>
      </div>
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action, className }) {
  return (
    <div
      className={cx(
        'flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white/60 px-6 py-14 text-center',
        className
      )}
    >
      {Icon ? (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
          <Icon className="h-5 w-5" />
        </div>
      ) : null}
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {description ? <p className="mt-1.5 max-w-sm text-sm text-slate-500">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function StatCard({ icon: Icon, label, value, hint, tone = 'slate' }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    sky: 'bg-sky-50 text-sky-600',
    violet: 'bg-violet-50 text-violet-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
  };
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-ink-950">{value}</p>
          {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
        </div>
        {Icon ? (
          <span className={cx('flex h-10 w-10 items-center justify-center rounded-xl', tones[tone])}>
            <Icon className="h-5 w-5" />
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function CopyButton({ value, label = 'Copy', className, compact = false }) {
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900',
        compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs font-medium',
        className
      )}
      title={`Copy ${label}`}
    >
      <Copy className="h-3.5 w-3.5" />
      {compact ? null : label}
    </button>
  );
}

export function HashValue({ hash, className }) {
  return (
    <span className={cx('inline-flex items-center gap-2', className)}>
      <code className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600">
        {shortHash(hash, 12)}
      </code>
      <CopyButton value={hash} label="Hash" compact />
    </span>
  );
}

export function InlineError({ children, className }) {
  if (!children) return null;
  return (
    <div
      className={cx(
        'flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700',
        className
      )}
      role="alert"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  icon: Icon,
  tone = 'slate',
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  const sizes = {
    sm: 'max-w-md',
    md: 'max-w-xl',
    lg: 'max-w-3xl',
    xl: 'max-w-4xl',
  };
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    rose: 'bg-rose-50 text-rose-600',
    amber: 'bg-amber-50 text-amber-600',
    sky: 'bg-sky-50 text-sky-600',
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div
        className="absolute inset-0 animate-fade-in bg-ink-950/50 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(
          'relative w-full animate-slide-up overflow-hidden rounded-t-2xl bg-white shadow-lift sm:rounded-2xl',
          sizes[size]
        )}
      >
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
          {Icon ? (
            <span className={cx('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', tones[tone])}>
              <Icon className="h-4.5 w-4.5" />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold text-ink-950">
              {title}
            </h2>
            {description ? <p className="mt-0.5 text-sm text-slate-500">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer ? (
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  busy = false,
  tone = 'danger',
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      description={description}
      size="sm"
      icon={AlertTriangle}
      tone={tone === 'danger' ? 'rose' : 'amber'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? <Spinner className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-slate-600">
        This action is enforced on the server and recorded in the tamper-evident audit log.
      </p>
    </Modal>
  );
}

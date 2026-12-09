import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  Filter,
  Fingerprint,
  History,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  ACTION_OPTIONS,
  actionMeta,
  fileKind,
  formatBytes,
  formatDate,
  formatDateTime,
  relativeTime,
  shortHash,
} from '../lib/format';
import { cx } from '../lib/cn';
import { useToast } from '../contexts/ToastContext';
import {
  Avatar,
  Badge,
  CopyButton,
  EmptyState,
  FileIcon,
  InlineError,
  PageLoader,
  Spinner,
  StatCard,
} from '../components/ui';

const DOT_TONES = {
  emerald: 'bg-emerald-500',
  sky: 'bg-sky-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-400',
  violet: 'bg-violet-500',
  amber: 'bg-amber-500',
};

const TABS = [
  { key: 'overview', label: 'Overview', icon: Activity },
  { key: 'audit', label: 'Audit log', icon: ScrollText },
  { key: 'users', label: 'Users', icon: Users },
  { key: 'documents', label: 'Documents', icon: FileText },
];

function Pagination({ page, pageSize, total, onChange, busy }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  return (
    <div className="flex flex-col items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 sm:flex-row">
      <p className="text-[11px] text-slate-500">
        Page {page} of {pages} · {total.toLocaleString()} record{total === 1 ? '' : 's'}
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1 || busy}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Previous
        </button>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => onChange(page + 1)}
          disabled={page >= pages || busy}
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function ChainStatus({ verification, onVerify, verifying }) {
  if (!verification) {
    return (
      <div className="card flex flex-col items-start justify-between gap-3 p-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
            <Fingerprint className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-ink-950">Audit chain verification</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Recompute every SHA-256 hash and confirm the chain head.
            </p>
          </div>
        </div>
        <button type="button" className="btn-primary" onClick={onVerify} disabled={verifying}>
          {verifying ? <Spinner className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
          {verifying ? 'Verifying…' : 'Verify chain'}
        </button>
      </div>
    );
  }

  const valid = verification.valid;
  return (
    <div
      className={cx(
        'card overflow-hidden border p-0',
        valid ? 'border-emerald-200' : 'border-rose-300'
      )}
    >
      <div
        className={cx(
          'flex flex-col items-start justify-between gap-3 p-5 sm:flex-row sm:items-center',
          valid ? 'bg-emerald-50/60' : 'bg-rose-50/70'
        )}
      >
        <div className="flex items-start gap-3">
          <span
            className={cx(
              'flex h-10 w-10 items-center justify-center rounded-xl',
              valid ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
            )}
          >
            {valid ? <CheckCircle2 className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
          </span>
          <div>
            <h2 className="text-sm font-semibold text-ink-950">
              {valid ? 'Audit chain intact' : 'Audit chain compromised'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {valid
                ? `${verification.checked.toLocaleString()} entries verified against the chain head.`
                : verification.reason || 'Verification failed.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={onVerify} disabled={verifying}>
            <RefreshCw className={cx('h-3.5 w-3.5', verifying && 'animate-spin')} /> Re-verify
          </button>
        </div>
      </div>
      <dl className="grid gap-x-8 gap-y-3 border-t border-slate-100 px-5 py-4 text-[11px] sm:grid-cols-2">
        <div>
          <dt className="font-semibold uppercase tracking-wide text-slate-500">Checked entries</dt>
          <dd className="mt-0.5 font-mono text-slate-800">{verification.checked.toLocaleString()}</dd>
        </div>
        <div>
          <dt className="font-semibold uppercase tracking-wide text-slate-500">Chain head</dt>
          <dd className="mt-0.5 font-mono text-slate-800">#{verification.headSeq || '0'}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="font-semibold uppercase tracking-wide text-slate-500">Head hash</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2">
            <code className="break-all rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600">
              {verification.headHash}
            </code>
            <CopyButton value={verification.headHash} label="Hash" compact />
          </dd>
        </div>
        {!valid && verification.firstInvalidSeq ? (
          <div className="sm:col-span-2">
            <dt className="font-semibold uppercase tracking-wide text-rose-600">First invalid entry</dt>
            <dd className="mt-0.5 font-mono text-rose-700">#{verification.firstInvalidSeq}</dd>
          </div>
        ) : null}
        {verification.verifiedAt ? (
          <div className="sm:col-span-2">
            <dt className="font-semibold uppercase tracking-wide text-slate-500">Verified at</dt>
            <dd className="mt-0.5 text-slate-700">{formatDateTime(verification.verifiedAt)}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

function AuditRow({ entry }) {
  const [open, setOpen] = useState(false);
  const meta = actionMeta(entry.action);
  return (
    <div className="px-5 py-3">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 text-left"
      >
        <span className={cx('h-2 w-2 shrink-0 rounded-full', DOT_TONES[meta.tone] || DOT_TONES.slate)} />
        <span className="w-16 shrink-0 font-mono text-[10px] text-slate-400">#{entry.seq}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-slate-800">{meta.label}</span>
          <span className="block truncate text-[11px] text-slate-500">
            {entry.actorEmail || 'system'}
            {entry.documentName ? ` · ${entry.documentName}` : ''}
          </span>
        </span>
        <span className="hidden shrink-0 text-[11px] text-slate-500 sm:block">
          {relativeTime(entry.createdAt)}
        </span>
        <ChevronDown
          className={cx('h-4 w-4 shrink-0 text-slate-400 transition', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div className="mt-2.5 rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-[11px]">
          <div className="grid gap-2 sm:grid-cols-3">
            <div>
              <span className="font-semibold text-slate-600">Recorded</span>
              <p className="mt-0.5 text-slate-700">{formatDateTime(entry.createdAt)}</p>
            </div>
            <div>
              <span className="font-semibold text-slate-600">Action</span>
              <p className="mt-0.5 font-mono text-slate-700">{entry.action}</p>
            </div>
            <div>
              <span className="font-semibold text-slate-600">Target</span>
              <p className="mt-0.5 break-all font-mono text-slate-700">
                {entry.targetType || '—'} {entry.targetId ? `· ${entry.targetId}` : ''}
              </p>
            </div>
            <div className="sm:col-span-3">
              <span className="font-semibold text-slate-600">Entry hash</span>
              <p className="mt-0.5 break-all font-mono text-slate-600">{entry.hash}</p>
            </div>
            <div className="sm:col-span-3">
              <span className="font-semibold text-slate-600">Previous hash</span>
              <p className="mt-0.5 break-all font-mono text-slate-600">{entry.prevHash}</p>
            </div>
          </div>
          {entry.metadata ? (
            <pre className="mt-2.5 overflow-x-auto rounded-md bg-white p-2.5 font-mono text-[10px] leading-relaxed text-slate-600 ring-1 ring-slate-200">
              {JSON.stringify(entry.metadata, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function OverviewTab({ stats, recent, loading, onVerify, verifying, verification }) {
  if (loading && !stats) return <PageLoader label="Loading platform overview…" />;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Users} label="Accounts" value={stats?.users ?? '—'} hint="Registered users" tone="sky" />
        <StatCard
          icon={FileText}
          label="Live documents"
          value={stats?.documents ?? '—'}
          hint="Private objects in storage"
          tone="emerald"
        />
        <StatCard
          icon={Activity}
          label="Active shares"
          value={stats?.activeShares ?? '—'}
          hint="Revocable grants"
          tone="violet"
        />
        <StatCard
          icon={ScrollText}
          label="Audit entries"
          value={stats?.auditEntries ?? '—'}
          hint="Append-only and hash-chained"
          tone="amber"
        />
      </div>

      <ChainStatus verification={verification} onVerify={onVerify} verifying={verifying} />

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-950">
              <History className="h-4 w-4 text-emerald-600" /> Latest security events
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Newest first · every entry commits to the one before it.
            </p>
          </div>
          <Badge tone="slate">{recent.length} shown</Badge>
        </div>
        {recent.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500">No audit entries recorded yet.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recent.map((entry) => (
              <AuditRow key={entry.id} entry={entry} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AuditTab() {
  const toast = useToast();
  const [filters, setFilters] = useState({ action: '', documentId: '' });
  const [applied, setApplied] = useState({ action: '', documentId: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ entries: [], total: 0, pageSize: 25 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (applied.action) params.set('action', applied.action);
      if (applied.documentId) params.set('documentId', applied.documentId);
      const result = await api(`/admin/audit?${params.toString()}`);
      setData(result);
    } catch (err) {
      setError(err.message || 'Could not load the audit log');
    } finally {
      setLoading(false);
    }
  }, [page, applied]);

  useEffect(() => {
    load();
  }, [load]);

  const submit = (event) => {
    event.preventDefault();
    setPage(1);
    setApplied({ ...filters });
  };

  const reset = () => {
    setFilters({ action: '', documentId: '' });
    setApplied({ action: '', documentId: '' });
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label className="label" htmlFor="audit-action">
            Action
          </label>
          <select
            id="audit-action"
            className="select"
            value={filters.action}
            onChange={(event) => setFilters((current) => ({ ...current, action: event.target.value }))}
          >
            <option value="">All actions</option>
            {ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1">
          <label className="label" htmlFor="audit-document">
            Document ID
          </label>
          <input
            id="audit-document"
            className="input font-mono text-xs"
            placeholder="00000000-0000-4000-8000-000000000000"
            value={filters.documentId}
            onChange={(event) =>
              setFilters((current) => ({ ...current, documentId: event.target.value.trim() }))
            }
          />
        </div>
        <div className="flex items-center gap-2">
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? <Spinner className="h-4 w-4" /> : <Filter className="h-4 w-4" />}
            Apply
          </button>
          <button type="button" className="btn-secondary" onClick={reset} disabled={loading}>
            Reset
          </button>
        </div>
      </form>

      {error ? (
        <InlineError className="flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline">
            Retry
          </button>
        </InlineError>
      ) : null}

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-950">
              <ScrollText className="h-4 w-4 text-emerald-600" /> Global audit log
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Reading this log is itself recorded as an audit event.
            </p>
          </div>
          <button type="button" className="btn-ghost btn-sm" onClick={load} disabled={loading}>
            <RefreshCw className={cx('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
          </button>
        </div>

        {loading && data.entries.length === 0 ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2, 3, 4].map((key) => (
              <div key={key} className="flex items-center gap-3">
                <div className="skeleton h-2.5 w-2.5 rounded-full" />
                <div className="skeleton h-4 w-16" />
                <div className="skeleton h-4 flex-1" />
                <div className="skeleton h-3 w-20" />
              </div>
            ))}
          </div>
        ) : data.entries.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching audit entries"
            description="Adjust the action or document filter and try again."
            className="border-0 bg-transparent py-12"
            action={
              <button type="button" className="btn-secondary" onClick={reset}>
                Clear filters
              </button>
            }
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {data.entries.map((entry) => (
              <AuditRow key={entry.id} entry={entry} />
            ))}
          </div>
        )}

        <Pagination
          page={data.page || page}
          pageSize={data.pageSize || 25}
          total={data.total || 0}
          onChange={setPage}
          busy={loading}
        />
      </div>
    </div>
  );
}

function UsersTab() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ users: [], total: 0, pageSize: 25 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api(`/admin/users?page=${page}&pageSize=25`);
      setData(result);
    } catch (err) {
      setError(err.message || 'Could not load users');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return data.users;
    return data.users.filter((user) =>
      [user.name, user.email, user.role].filter(Boolean).join(' ').toLowerCase().includes(query)
    );
  }, [data.users, search]);

  return (
    <div className="space-y-4">
      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-950">
              <Users className="h-4 w-4 text-emerald-600" /> Accounts
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {data.total.toLocaleString()} registered account{data.total === 1 ? '' : 's'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                className="input py-2 pl-9 text-xs sm:text-sm"
                placeholder="Search this page"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search users"
              />
            </div>
            <button type="button" className="btn-ghost btn-sm" onClick={load} disabled={loading}>
              <RefreshCw className={cx('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
          </div>
        </div>

        {error ? <InlineError className="m-4">{error}</InlineError> : null}

        {loading && data.users.length === 0 ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2, 3].map((key) => (
              <div key={key} className="skeleton h-10" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No users match your search.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse">
              <thead>
                <tr className="table-head">
                  <th className="px-5 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5 text-right">Documents</th>
                  <th className="px-4 py-2.5 text-right">Shares</th>
                  <th className="px-4 py-2.5 text-right">Sessions</th>
                  <th className="px-5 py-2.5">Joined</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((user) => (
                  <tr key={user.id} className="transition hover:bg-slate-50/70">
                    <td className="table-cell px-5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={user.name} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-800">{user.name}</p>
                          <p className="truncate text-[11px] text-slate-500">
                            {user.email}{' '}
                            <span className={user.emailVerifiedAt ? 'text-emerald-600' : 'text-amber-600'}>
                              · {user.emailVerifiedAt ? 'verified' : 'unverified'}
                            </span>
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="table-cell px-4">
                      <Badge tone={user.role === 'ADMIN' ? 'violet' : 'slate'}>{user.role}</Badge>
                    </td>
                    <td className="table-cell px-4 text-right font-mono text-xs">{user.documents}</td>
                    <td className="table-cell px-4 text-right font-mono text-xs">{user.sharesReceived}</td>
                    <td className="table-cell px-4 text-right font-mono text-xs">{user.sessions}</td>
                    <td className="table-cell px-5 text-xs text-slate-500">{formatDate(user.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={data.page || page}
          pageSize={data.pageSize || 25}
          total={data.total || 0}
          onChange={setPage}
          busy={loading}
        />
      </div>
    </div>
  );
}

function DocumentsTab() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ documents: [], total: 0, pageSize: 25 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api(`/admin/documents?page=${page}&pageSize=25`);
      setData(result);
    } catch (err) {
      setError(err.message || 'Could not load documents');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-950">
              <Database className="h-4 w-4 text-emerald-600" /> All documents
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Includes soft-deleted documents. Administrators can inspect any record.
            </p>
          </div>
          <button type="button" className="btn-ghost btn-sm" onClick={load} disabled={loading}>
            <RefreshCw className={cx('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
        </div>

        {error ? <InlineError className="m-4">{error}</InlineError> : null}

        {loading && data.documents.length === 0 ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2, 3].map((key) => (
              <div key={key} className="skeleton h-10" />
            ))}
          </div>
        ) : data.documents.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No documents yet"
            description="Uploaded documents will appear here with their owner, integrity hash and share count."
            className="border-0 bg-transparent py-12"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse">
              <thead>
                <tr className="table-head">
                  <th className="px-5 py-2.5">Document</th>
                  <th className="px-4 py-2.5">Owner</th>
                  <th className="px-4 py-2.5 text-right">Size</th>
                  <th className="px-4 py-2.5 text-right">Shares</th>
                  <th className="px-4 py-2.5">Integrity</th>
                  <th className="px-5 py-2.5">Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {data.documents.map((document) => {
                  const kind = fileKind(document.mimeType, document.originalName);
                  const deleted = Boolean(document.deletedAt);
                  return (
                    <tr key={document.id} className="transition hover:bg-slate-50/70">
                      <td className="table-cell px-5">
                        <div className="flex items-center gap-2.5">
                          <FileIcon kind={kind} size="sm" />
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 truncate text-xs font-semibold text-slate-800">
                              {document.originalName}
                              {deleted ? (
                                <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">
                                  <Trash2 className="h-2.5 w-2.5" /> deleted
                                </span>
                              ) : null}
                            </p>
                            <p className="truncate font-mono text-[10px] text-slate-400">{document.id}</p>
                          </div>
                        </div>
                      </td>
                      <td className="table-cell px-4">
                        <p className="truncate text-xs font-medium text-slate-700">{document.owner?.name}</p>
                        <p className="truncate text-[11px] text-slate-500">{document.owner?.email}</p>
                      </td>
                      <td className="table-cell px-4 text-right font-mono text-xs">
                        {formatBytes(document.sizeBytes)}
                      </td>
                      <td className="table-cell px-4 text-right font-mono text-xs">
                        {document.activeShareCount}
                      </td>
                      <td className="table-cell px-4">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
                          <Fingerprint className="h-3 w-3 text-emerald-600" />
                          {shortHash(document.sha256, 6)}
                        </span>
                      </td>
                      <td className="table-cell px-5 text-xs text-slate-500">
                        {formatDate(document.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={data.page || page}
          pageSize={data.pageSize || 25}
          total={data.total || 0}
          onChange={setPage}
          busy={loading}
        />
      </div>
    </div>
  );
}

export default function AdminPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab = TABS.some((item) => item.key === tabParam) ? tabParam : 'overview';

  const [stats, setStats] = useState(null);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [verification, setVerification] = useState(null);
  const [verifying, setVerifying] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [statsResult, auditResult] = await Promise.all([
        api('/admin/stats'),
        api('/admin/audit?pageSize=8'),
      ]);
      setStats(statsResult);
      setRecent(auditResult.entries || []);
    } catch (err) {
      setError(err.message || 'Could not load the admin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'overview') loadOverview();
  }, [tab, loadOverview]);

  const verify = async () => {
    setVerifying(true);
    try {
      const result = await api('/admin/audit/verify');
      setVerification(result.verification);
      if (result.verification.valid) {
        toast.success(
          `${result.verification.checked.toLocaleString()} entries verified. The audit chain is intact.`,
          'Chain verified'
        );
      } else {
        toast.error(result.verification.reason || 'Audit chain verification failed', 'Tampering detected');
      }
      if (tab === 'overview') {
        const auditResult = await api('/admin/audit?pageSize=8');
        setRecent(auditResult.entries || []);
      }
    } catch (err) {
      toast.error(err.message || 'Could not verify the audit chain');
    } finally {
      setVerifying(false);
    }
  };

  const selectTab = (key) => {
    if (key === 'overview') setSearchParams({}, { replace: true });
    else setSearchParams({ tab: key }, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-violet-700">
            <ShieldCheck className="h-3.5 w-3.5" /> Administration
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink-950 sm:text-3xl">
            Security &amp; audit console
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Platform-wide visibility into accounts, documents and the tamper-evident audit chain.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-secondary" onClick={verify} disabled={verifying}>
            {verifying ? <Spinner className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
            {verifying ? 'Verifying…' : 'Verify chain'}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => selectTab(item.key)}
              className={cx(
                'inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition sm:text-sm',
                active ? 'bg-white text-ink-950 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              )}
            >
              <Icon className={cx('h-4 w-4', active ? 'text-emerald-600' : 'text-slate-400')} />
              {item.label}
            </button>
          );
        })}
      </div>

      {error && tab === 'overview' ? (
        <InlineError className="flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={loadOverview} className="font-semibold underline">
            Retry
          </button>
        </InlineError>
      ) : null}

      <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/60 px-4 py-3 text-xs text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Administrator access is powerful and audited. Every audit-log read and chain verification is
          itself appended to the same tamper-evident chain.
        </p>
      </div>

      {tab === 'overview' ? (
        <OverviewTab
          stats={stats}
          recent={recent}
          loading={loading}
          onVerify={verify}
          verifying={verifying}
          verification={verification}
        />
      ) : null}
      {tab === 'audit' ? <AuditTab /> : null}
      {tab === 'users' ? <UsersTab /> : null}
      {tab === 'documents' ? <DocumentsTab /> : null}

      <p className="flex items-center justify-center gap-1.5 pt-2 text-[11px] text-slate-400">
        <Link to="/" className="link">
          Back to workspace
        </Link>
        <span>·</span>
        <span>TrustVault audit engine v1</span>
      </p>
    </div>
  );
}

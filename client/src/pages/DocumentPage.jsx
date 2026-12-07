import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileKey2,
  Fingerprint,
  History,
  Info,
  Lock,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, downloadDocument } from '../lib/api';
import {
  actionMeta,
  fileKind,
  formatBytes,
  formatDate,
  formatDateTime,
  permissionMeta,
  relativeTime,
  shortHash,
} from '../lib/format';
import { cx } from '../lib/cn';
import { useToast } from '../contexts/ToastContext';
import {
  Avatar,
  Badge,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  FileIcon,
  HashValue,
  InlineError,
  Modal,
  PageLoader,
  Spinner,
} from '../components/ui';

const DOT_TONES = {
  emerald: 'bg-emerald-500',
  sky: 'bg-sky-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-400',
  violet: 'bg-violet-500',
  amber: 'bg-amber-500',
};

function PreviewModal({ open, onClose, preview, loading, document, onDownload, downloading }) {
  const canDownload = Boolean(document?.access?.canDownload);
  const kind = document ? fileKind(document.mimeType, document.originalName) : {};

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={document?.originalName || 'Secure preview'}
      description="Server-generated preview. The original file is not exposed to view-only users."
      size="lg"
      icon={Eye}
      tone="sky"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
          {canDownload ? (
            <button type="button" className="btn-primary" onClick={onDownload} disabled={downloading}>
              {downloading ? <Spinner className="h-4 w-4" /> : <Download className="h-4 w-4" />}
              Download original
            </button>
          ) : (
            <span className="inline-flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700">
              <Lock className="h-3.5 w-3.5" /> View-only access
            </span>
          )}
        </>
      }
    >
      {loading ? (
        <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 text-slate-500">
          <Spinner className="h-6 w-6 text-emerald-600" />
          <p className="text-sm">Authorising and loading preview…</p>
        </div>
      ) : preview?.preview?.kind === 'text' ? (
        <div>
          <div className="mb-3 flex items-center justify-between gap-3">
            <Badge tone="emerald" icon={ShieldCheck}>
              Access logged
            </Badge>
            <span className="text-[11px] text-slate-500">
              {preview.preview.content.length.toLocaleString()} characters shown
            </span>
          </div>
          <pre className="scrollbar-thin max-h-[52vh] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-ink-950 p-4 font-mono text-xs leading-relaxed text-emerald-100">
            {preview.preview.content}
          </pre>
          {preview.preview.truncated ? (
            <p className="mt-2 text-[11px] text-slate-500">
              Preview truncated at {preview.preview.limit.toLocaleString()} characters. Download
              permission is required for the complete original file.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-12 text-center">
          <FileIcon kind={kind} size="lg" />
          <h3 className="mt-4 text-sm font-semibold text-slate-900">No in-app preview available</h3>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-500">
            TrustVault does not stream the original bytes to viewers. A recipient needs explicit
            <span className="font-semibold text-slate-700"> download </span>
            permission to retrieve this file type.
          </p>
        </div>
      )}
      {preview?.viewedAt ? (
        <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-500">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          View recorded in the audit log · {formatDateTime(preview.viewedAt)}
        </p>
      ) : null}
    </Modal>
  );
}

function AuditTrail({ entries, loading, total, onRefresh }) {
  const [expanded, setExpanded] = useState(null);

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink-950 text-emerald-400">
            <History className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-ink-950">Audit trail</h2>
            <p className="text-[11px] text-slate-500">
              {total} append-only {total === 1 ? 'entry' : 'entries'} for this document
            </p>
          </div>
        </div>
        <button type="button" className="btn-ghost btn-sm" onClick={onRefresh} disabled={loading}>
          <RefreshCw className={cx('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
        </button>
      </div>

      {loading && entries.length === 0 ? (
        <div className="space-y-3 p-5">
          {[0, 1, 2].map((key) => (
            <div key={key} className="flex items-center gap-3">
              <div className="skeleton h-2.5 w-2.5 rounded-full" />
              <div className="skeleton h-4 flex-1" />
              <div className="skeleton h-3 w-16" />
            </div>
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="p-6 text-center text-sm text-slate-500">No audit entries yet.</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {entries.map((entry) => {
            const meta = actionMeta(entry.action);
            const isOpen = expanded === entry.id;
            return (
              <div key={entry.id} className="px-5 py-3">
                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : entry.id)}
                  className="flex w-full items-center gap-3 text-left"
                >
                  <span className={cx('h-2 w-2 shrink-0 rounded-full', DOT_TONES[meta.tone] || DOT_TONES.slate)} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-slate-800">{meta.label}</span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {entry.actorEmail || 'system'} · {formatDateTime(entry.createdAt)}
                    </span>
                  </span>
                  <span className="hidden text-[10px] font-mono text-slate-400 sm:block">
                    #{entry.seq}
                  </span>
                  <ChevronDown
                    className={cx('h-4 w-4 shrink-0 text-slate-400 transition', isOpen && 'rotate-180')}
                  />
                </button>
                {isOpen ? (
                  <div className="mt-2.5 rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                    <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                      <div>
                        <span className="font-semibold text-slate-600">Entry hash</span>
                        <p className="mt-0.5 break-all font-mono text-slate-500">{entry.hash}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-600">Previous hash</span>
                        <p className="mt-0.5 break-all font-mono text-slate-500">{entry.prevHash}</p>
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
          })}
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-2.5 text-[11px] text-slate-500">
        <Lock className="h-3 w-3" />
        Append-only and hash-chained. Modifying history breaks verification.
      </div>
    </div>
  );
}

export default function DocumentPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [audit, setAudit] = useState({ entries: [], total: 0 });
  const [auditLoading, setAuditLoading] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState(null);

  const [downloading, setDownloading] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [shareEmail, setShareEmail] = useState('');
  const [sharePermission, setSharePermission] = useState('VIEW');
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState('');
  const [updatingShareId, setUpdatingShareId] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);

  const canManage = Boolean(document?.access?.canManage);
  const canDownload = Boolean(document?.access?.canDownload);
  const permission = permissionMeta(document?.access?.level);
  const kind = document ? fileKind(document.mimeType, document.originalName) : {};

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const data = await api(`/documents/${id}/audit?pageSize=25`);
      setAudit({ entries: data.entries || [], total: data.total || 0 });
    } catch {
      /* audit is supplementary; the document view still works */
    } finally {
      setAuditLoading(false);
    }
  }, [id]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await api(`/documents/${id}`);
      setDocument(data.document);
      if (data.document.access?.canManage) await loadAudit();
    } catch (error) {
      setLoadError(error.message || 'Document not found');
    } finally {
      setLoading(false);
    }
  }, [id, loadAudit]);

  useEffect(() => {
    load();
  }, [load]);

  const openPreview = useCallback(async () => {
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreview(null);
    try {
      const data = await api(`/documents/${id}/view`);
      setPreview(data);
      setDocument((current) =>
        current ? { ...current, access: data.document.access || current.access } : current
      );
      if (canManage) loadAudit();
    } catch (error) {
      setPreviewOpen(false);
      toast.error(error.message || 'Could not load the secure preview');
    } finally {
      setPreviewLoading(false);
    }
  }, [id, canManage, loadAudit, toast]);

  useEffect(() => {
    if (document && searchParams.get('view') === '1') {
      setSearchParams({}, { replace: true });
      openPreview();
    }
    // Only react to the first load of this document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document?.id]);

  const handleDownload = async () => {
    if (!document || !canDownload) return;
    setDownloading(true);
    try {
      await downloadDocument(document);
      toast.success(`${document.originalName} downloaded. The access was logged.`);
      if (canManage) loadAudit();
    } catch (error) {
      toast.error(error.message || 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api(`/documents/${id}`, { method: 'DELETE' });
      toast.success('Document deleted. All shares were revoked and the action was logged.');
      navigate('/');
    } catch (error) {
      toast.error(error.message || 'Could not delete the document');
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  const handleShare = async (event) => {
    event.preventDefault();
    setShareError('');
    if (!shareEmail.trim()) {
      setShareError('Enter the email of an existing TrustVault account.');
      return;
    }
    setShareBusy(true);
    try {
      const data = await api(`/documents/${id}/shares`, {
        method: 'POST',
        body: { email: shareEmail.trim(), permission: sharePermission },
      });
      setDocument((current) => {
        if (!current) return current;
        const existing = current.sharedWith || [];
        const next = existing.filter(
          (share) => share.id !== data.share.id && share.recipient?.id !== data.share.recipient?.id
        );
        return { ...current, sharedWith: [...next, data.share] };
      });
      setShareEmail('');
      setSharePermission('VIEW');
      toast.success(`Access granted to ${data.share.recipient.email}.`, 'Share created');
      if (canManage) loadAudit();
    } catch (error) {
      setShareError(error.message || 'Could not share the document');
    } finally {
      setShareBusy(false);
    }
  };

  const changePermission = async (share, nextPermission) => {
    if (share.permission === nextPermission) return;
    setUpdatingShareId(share.id);
    try {
      const data = await api(`/documents/${id}/shares/${share.id}`, {
        method: 'PATCH',
        body: { permission: nextPermission },
      });
      setDocument((current) => {
        if (!current) return current;
        return {
          ...current,
          sharedWith: (current.sharedWith || []).map((item) =>
            item.id === share.id ? data.share : item
          ),
        };
      });
      toast.success(
        `${share.recipient.email} now has ${nextPermission === 'DOWNLOAD' ? 'download' : 'view-only'} access.`
      );
      if (canManage) loadAudit();
    } catch (error) {
      toast.error(error.message || 'Could not change permission');
    } finally {
      setUpdatingShareId(null);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api(`/documents/${id}/shares/${revokeTarget.id}`, { method: 'DELETE' });
      setDocument((current) =>
        current
          ? { ...current, sharedWith: (current.sharedWith || []).filter((item) => item.id !== revokeTarget.id) }
          : current
      );
      toast.success(`Access revoked for ${revokeTarget.recipient.email}. It is effective immediately.`);
      setRevokeTarget(null);
      if (canManage) loadAudit();
    } catch (error) {
      toast.error(error.message || 'Could not revoke access');
    } finally {
      setRevoking(false);
    }
  };

  const activeShares = useMemo(() => document?.sharedWith || [], [document]);

  if (loading) return <PageLoader label="Checking your access…" />;

  if (loadError || !document) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-ink-950">Document unavailable</h1>
        <p className="mt-2 text-sm text-slate-500">
          {loadError || 'You do not have access to this document.'}
        </p>
        <Link to="/" className="btn-secondary mt-6">
          <ArrowLeft className="h-4 w-4" /> Back to dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All documents
        </Link>
        <div className="mt-3 flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="flex min-w-0 items-start gap-3.5">
            <FileIcon kind={kind} size="lg" className="hidden sm:inline-flex" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="max-w-full break-words text-xl font-bold tracking-tight text-ink-950 sm:text-2xl">
                  {document.originalName}
                </h1>
                <Badge tone={permission.tone}>{permission.label}</Badge>
              </div>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <span>{kind.label}</span>
                <span className="text-slate-300">•</span>
                <span>{formatBytes(document.sizeBytes)}</span>
                <span className="text-slate-300">•</span>
                <span>Uploaded {formatDate(document.createdAt)}</span>
                {document.owner ? (
                  <>
                    <span className="text-slate-300">•</span>
                    <span className="inline-flex items-center gap-1">
                      <Avatar name={document.owner.name} size="sm" className="h-4 w-4 text-[8px]" />
                      {document.owner.email}
                    </span>
                  </>
                ) : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary" onClick={openPreview}>
              <Eye className="h-4 w-4" /> View
            </button>
            {canDownload ? (
              <button type="button" className="btn-primary" onClick={handleDownload} disabled={downloading}>
                {downloading ? <Spinner className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                Download
              </button>
            ) : (
              <button
                type="button"
                className="btn-secondary"
                disabled
                title="View-only access cannot download"
              >
                <Download className="h-4 w-4" /> Download blocked
              </button>
            )}
            {canManage ? (
              <button type="button" className="btn-danger-ghost" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_370px]">
        <div className="space-y-6">
          <div className="relative overflow-hidden rounded-2xl border border-ink-800 bg-ink-950 p-6 text-white shadow-card">
            <div className="absolute inset-0 bg-grid opacity-50" />
            <div className="absolute -right-10 -top-10 h-48 w-48 rounded-full bg-emerald-500/15 blur-2xl" />
            <div className="relative">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Badge tone="emerald" className="bg-emerald-400/10 text-emerald-300 ring-1 ring-inset ring-emerald-400/20" icon={ShieldCheck}>
                  Secure viewer
                </Badge>
                <span className="text-[11px] text-slate-400">Original file is never publicly addressable</span>
              </div>
              <div className="mt-6 flex items-center gap-4">
                <FileIcon kind={kind} size="lg" />
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold">{document.originalName}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    {kind.label} · {formatBytes(document.sizeBytes)}
                  </p>
                </div>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openPreview}
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-emerald-50"
                >
                  <Eye className="h-4 w-4" /> Open secure preview
                </button>
                {!canDownload ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-200">
                    <Lock className="h-3.5 w-3.5" /> View-only access
                  </span>
                ) : null}
              </div>
              <p className="mt-4 max-w-xl text-[11px] leading-relaxed text-slate-400">
                {canDownload
                  ? 'Every preview and download performs a fresh permission check and appends an audit entry. Revocation applies immediately.'
                  : 'You can view a server-generated preview. Downloading the original requires explicit download permission from the owner.'}
              </p>
            </div>
          </div>

          <div className="card p-5">
            <div className="mb-4 flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                <FileKey2 className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-ink-950">Document details</h2>
                <p className="text-[11px] text-slate-500">Integrity and ownership metadata</p>
              </div>
            </div>
            <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Owner</dt>
                <dd className="mt-1 flex items-center gap-2 text-slate-800">
                  <Avatar name={document.owner?.name} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{document.owner?.name}</span>
                    <span className="block truncate text-[11px] text-slate-500">{document.owner?.email}</span>
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Uploaded</dt>
                <dd className="mt-1.5 flex items-center gap-2 text-slate-800">
                  <Calendar className="h-4 w-4 text-slate-400" />
                  {formatDateTime(document.createdAt)}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  SHA-256 fingerprint
                </dt>
                <dd className="mt-1.5 flex flex-wrap items-center gap-2">
                  <code className="max-w-full break-all rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                    {document.sha256}
                  </code>
                  <CopyButton value={document.sha256} label="Copy" compact />
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Document ID
                </dt>
                <dd className="mt-1.5 flex items-center gap-2">
                  <code className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                    {document.id}
                  </code>
                  <CopyButton value={document.id} label="ID" compact />
                </dd>
              </div>
            </dl>
          </div>

          {canManage ? (
            <AuditTrail
              entries={audit.entries}
              total={audit.total}
              loading={auditLoading}
              onRefresh={loadAudit}
            />
          ) : null}
        </div>

        <div className="space-y-6">
          <div className="card p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink-950">Your access</h2>
              <Badge tone={permission.tone}>{permission.label}</Badge>
            </div>
            <p className="text-sm leading-relaxed text-slate-600">{permission.description}</p>
            <div className="mt-4 space-y-2 text-[11px] text-slate-500">
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2">
                <span>View action</span>
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Allowed
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2">
                <span>Download action</span>
                <span
                  className={cx(
                    'inline-flex items-center gap-1 font-semibold',
                    canDownload ? 'text-emerald-700' : 'text-rose-600'
                  )}
                >
                  {canDownload ? <CheckCircle2 className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                  {canDownload ? 'Allowed' : 'Blocked'}
                </span>
              </div>
            </div>
            {!canDownload ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] leading-relaxed text-amber-800">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                The download route is rejected on the server — not merely hidden in the interface.
              </div>
            ) : null}
          </div>

          {canManage ? (
            <div className="card overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-950">
                    <Share2 className="h-4 w-4 text-emerald-600" /> Access control
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Grant view or download permission to a specific account.
                  </p>
                </div>
                <Badge tone="slate">{activeShares.length} active</Badge>
              </div>

              <form onSubmit={handleShare} className="space-y-2.5 border-b border-slate-100 bg-slate-50/50 px-5 py-4">
                {shareError ? <InlineError>{shareError}</InlineError> : null}
                <div>
                  <label className="label" htmlFor="share-email">
                    Recipient email
                  </label>
                  <input
                    id="share-email"
                    type="email"
                    className="input"
                    placeholder="teammate@company.com"
                    value={shareEmail}
                    onChange={(event) => setShareEmail(event.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="share-permission">
                    Permission
                  </label>
                  <select
                    id="share-permission"
                    className="select"
                    value={sharePermission}
                    onChange={(event) => setSharePermission(event.target.value)}
                  >
                    <option value="VIEW">View only — secure preview, no download</option>
                    <option value="DOWNLOAD">View + download — original file</option>
                  </select>
                </div>
                <button type="submit" className="btn-primary w-full" disabled={shareBusy}>
                  {shareBusy ? <Spinner className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                  {shareBusy ? 'Granting…' : 'Grant access'}
                </button>
              </form>

              <div className="px-2 py-2">
                {activeShares.length === 0 ? (
                  <EmptyState
                    icon={Users}
                    title="Not shared yet"
                    description="Only you can access this document. Grant access to a registered account above."
                    className="border-0 bg-transparent py-8"
                  />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {activeShares.map((share) => (
                      <li key={share.id} className="flex items-center gap-2.5 px-3 py-3">
                        <Avatar name={share.recipient?.name} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-slate-800">
                            {share.recipient?.name}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">{share.recipient?.email}</p>
                        </div>
                        <select
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-600 focus:border-emerald-500 focus:outline-none"
                          value={share.permission}
                          onChange={(event) => changePermission(share, event.target.value)}
                          disabled={updatingShareId === share.id}
                          aria-label={`Permission for ${share.recipient?.email}`}
                        >
                          <option value="VIEW">View</option>
                          <option value="DOWNLOAD">Download</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(share)}
                          disabled={updatingShareId === share.id}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                          title="Revoke access"
                          aria-label={`Revoke access for ${share.recipient?.email}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex items-start gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-[11px] leading-relaxed text-slate-500">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                Revocation is immediate and applies to any previously saved URL.
              </div>
            </div>
          ) : (
            <div className="card p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-950">
                <Lock className="h-4 w-4 text-emerald-600" /> Managed by the owner
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {document.owner?.name} controls sharing and can revoke your access at any time. Every
                access is recorded in the audit chain.
              </p>
              <div className="mt-4 flex items-center gap-2.5 rounded-xl bg-slate-50 px-3 py-2.5">
                <Avatar name={document.owner?.name} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-800">{document.owner?.name}</p>
                  <p className="truncate text-[11px] text-slate-500">{document.owner?.email}</p>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <Fingerprint className="h-4 w-4 text-emerald-600" />
              <h3 className="text-sm font-semibold text-ink-950">Tamper evidence</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Every access, share and revocation is appended to a SHA-256 hash chain. Each entry
              commits to the one before it, so altering or deleting history is detectable.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <Badge tone="emerald" icon={ShieldCheck}>
                Append-only
              </Badge>
              <Badge tone="slate" icon={History}>
                Hash chained
              </Badge>
            </div>
          </div>
        </div>
      </div>

      <PreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        preview={preview}
        loading={previewLoading}
        document={document}
        onDownload={handleDownload}
        downloading={downloading}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title={`Delete “${document.originalName}”?`}
        description="The document is removed from storage and every active share is revoked."
        confirmLabel="Delete document"
        busy={deleting}
      />

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={confirmRevoke}
        title={`Revoke access for ${revokeTarget?.recipient?.email || 'this recipient'}?`}
        description="Their next view or download will be rejected immediately, even from a saved URL."
        confirmLabel="Revoke access"
        busy={revoking}
      />
    </div>
  );
}

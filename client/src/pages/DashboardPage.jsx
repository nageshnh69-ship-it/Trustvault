import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDownToLine,
  Database,
  FilePlus2,
  FolderInput,
  FolderLock,
  Search,
  ShieldCheck,
  UploadCloud,
  Users,
} from 'lucide-react';
import { api, downloadDocument } from '../lib/api';
import { formatBytes } from '../lib/format';
import { cx } from '../lib/cn';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import DocumentCard from '../components/DocumentCard';
import EmailVerificationBanner from '../components/EmailVerificationBanner';
import UploadModal from '../components/UploadModal';
import { EmptyState, InlineError, PageLoader, StatCard } from '../components/ui';

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function DashboardPage({ initialTab = 'owned' }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState({ owned: [], shared: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(initialTab);
  const [search, setSearch] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await api('/documents');
      setData({ owned: result.owned || [], shared: result.shared || [] });
    } catch (err) {
      setError(err.message || 'Could not load your documents');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const totalShares = useMemo(
    () => data.owned.reduce((sum, document) => sum + (document.activeShareCount || 0), 0),
    [data.owned]
  );
  const totalBytes = useMemo(
    () => data.owned.reduce((sum, document) => sum + (document.sizeBytes || 0), 0),
    [data.owned]
  );

  const visible = useMemo(() => {
    const source = tab === 'owned' ? data.owned : data.shared;
    const query = search.trim().toLowerCase();
    if (!query) return source;
    return source.filter((document) => {
      const haystack = [
        document.originalName,
        document.owner?.name,
        document.owner?.email,
        document.mimeType,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [data, tab, search]);

  const handleDownload = async (document) => {
    setDownloadingId(document.id);
    try {
      await downloadDocument(document);
      toast.success(`${document.originalName} downloaded. The access was logged.`);
    } catch (err) {
      toast.error(err.message || 'Download failed');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleUploaded = (document) => {
    setData((current) => ({ ...current, owned: [document, ...current.owned] }));
    setTab('owned');
    setSearch('');
  };

  if (loading) return <PageLoader label="Opening your vault…" />;

  const tabCount = tab === 'owned' ? data.owned.length : data.shared.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
            {greeting()}, {user?.name?.split(' ')[0] || 'there'}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink-950 sm:text-3xl">
            Your secure documents
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Private uploads, explicit sharing, and every access on the record.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-secondary" onClick={load}>
            Refresh
          </button>
          <button type="button" className="btn-primary" onClick={() => setUploadOpen(true)}>
            <UploadCloud className="h-4 w-4" />
            Upload document
          </button>
        </div>
      </div>

      {error ? (
        <InlineError className="flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline">
            Retry
          </button>
        </InlineError>
      ) : null}

      <EmailVerificationBanner />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={FolderLock}
          label="Owned documents"
          value={data.owned.length}
          hint="Private until you share"
          tone="emerald"
        />
        <StatCard
          icon={FolderInput}
          label="Shared with me"
          value={data.shared.length}
          hint="Explicit grants only"
          tone="sky"
        />
        <StatCard
          icon={Users}
          label="Active shares"
          value={totalShares}
          hint="Revocable instantly"
          tone="violet"
        />
        <StatCard
          icon={Database}
          label="Private storage"
          value={formatBytes(totalBytes)}
          hint="Outside the web root"
          tone="amber"
        />
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200/70 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-800">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Permissions are re-checked on the server for every view and download. Revoking access takes
          effect immediately — even if someone saved an old document URL.
        </p>
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            {[
              { key: 'owned', label: 'My documents', count: data.owned.length },
              { key: 'shared', label: 'Shared with me', count: data.shared.length },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cx(
                  'rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
                  tab === item.key
                    ? 'bg-white text-ink-950 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                {item.label}
                <span
                  className={cx(
                    'ml-1.5 rounded-full px-1.5 py-0.5 text-[10px]',
                    tab === item.key ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200/70 text-slate-500'
                  )}
                >
                  {item.count}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search documents or owners"
              className="input py-2 pl-9 text-xs sm:text-sm"
              aria-label="Search documents"
            />
          </div>
        </div>

        <div className="p-3 sm:p-4">
          {visible.length === 0 ? (
            search ? (
              <EmptyState
                icon={Search}
                title="No matching documents"
                description={`Nothing matches “${search}”. Try a different name or owner.`}
                action={
                  <button type="button" className="btn-secondary" onClick={() => setSearch('')}>
                    Clear search
                  </button>
                }
              />
            ) : tab === 'owned' ? (
              <EmptyState
                icon={FilePlus2}
                title="Your vault is empty"
                description="Upload a private document, then grant view or download access to specific people."
                action={
                  <button type="button" className="btn-primary" onClick={() => setUploadOpen(true)}>
                    <UploadCloud className="h-4 w-4" />
                    Upload your first document
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={ArrowDownToLine}
                title="Nothing shared with you yet"
                description="When someone grants you access, the document appears here with its exact permission level."
                action={
                  <button type="button" className="btn-secondary" onClick={() => navigate('/')}>
                    Go to my documents
                  </button>
                }
              />
            )
          ) : (
            <div className="space-y-2.5">
              {visible.map((document, index) => (
                <DocumentCard
                  key={document.id}
                  document={document}
                  shared={tab === 'shared'}
                  index={index}
                  onDownload={handleDownload}
                  downloading={downloadingId === document.id}
                />
              ))}
            </div>
          )}
        </div>

        {visible.length > 0 ? (
          <div className="border-t border-slate-100 px-5 py-3 text-[11px] text-slate-500">
            Showing {visible.length} of {tabCount} document{tabCount === 1 ? '' : 's'}
          </div>
        ) : null}
      </div>

      <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={handleUploaded} />
    </div>
  );
}

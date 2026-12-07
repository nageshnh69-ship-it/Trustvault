import { Link } from 'react-router-dom';
import { ArrowUpRight, Download, Eye, Users } from 'lucide-react';
import { formatBytes, relativeTime, fileKind, permissionMeta } from '../lib/format';
import { cx } from '../lib/cn';
import { Avatar, Badge, FileIcon, Spinner } from './ui';

export default function DocumentCard({
  document,
  shared = false,
  onDownload,
  downloading = false,
  index = 0,
}) {
  const kind = fileKind(document.mimeType, document.originalName);
  const permission = permissionMeta(document.access?.level);
  const canDownload = Boolean(document.access?.canDownload);

  return (
    <div
      className="group relative animate-slide-up rounded-2xl border border-slate-200/80 bg-white p-3.5 transition hover:border-slate-300 hover:shadow-card sm:p-4"
      style={{ animationDelay: `${Math.min(index * 35, 280)}ms`, animationFillMode: 'both' }}
    >
      <div className="flex items-center gap-3.5">
        <Link to={`/documents/${document.id}`} className="shrink-0" aria-label={`Open ${document.originalName}`}>
          <FileIcon kind={kind} size="md" />
        </Link>

        <div className="min-w-0 flex-1">
          <Link
            to={`/documents/${document.id}`}
            className="block truncate text-sm font-semibold text-ink-950 transition hover:text-emerald-700"
          >
            {document.originalName}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
            <span>{kind.label}</span>
            <span className="text-slate-300">•</span>
            <span>{formatBytes(document.sizeBytes)}</span>
            <span className="text-slate-300">•</span>
            <span>{relativeTime(shared ? document.sharedAt : document.createdAt)}</span>
            {shared && document.owner ? (
              <>
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1">
                  <Avatar name={document.owner.name} size="sm" className="h-4 w-4 text-[8px]" />
                  {document.owner.name}
                </span>
              </>
            ) : null}
          </div>
        </div>

        <div className="hidden items-center gap-2 sm:flex">
          {!shared && document.activeShareCount > 0 ? (
            <Badge tone="slate" icon={Users}>
              {document.activeShareCount}
            </Badge>
          ) : null}
          <Badge tone={permission.tone}>{permission.label}</Badge>
        </div>

        <div className="flex items-center gap-1">
          <Link
            to={`/documents/${document.id}?view=1`}
            className="rounded-lg p-2 text-slate-500 transition hover:bg-sky-50 hover:text-sky-700"
            title="View document (logged)"
            aria-label={`View ${document.originalName}`}
          >
            <Eye className="h-4 w-4" />
          </Link>
          {canDownload ? (
            <button
              type="button"
              onClick={() => onDownload?.(document)}
              disabled={downloading}
              className={cx(
                'rounded-lg p-2 transition',
                downloading
                  ? 'text-slate-300'
                  : 'text-slate-500 hover:bg-emerald-50 hover:text-emerald-700'
              )}
              title="Download original"
              aria-label={`Download ${document.originalName}`}
            >
              {downloading ? <Spinner className="h-4 w-4" /> : <Download className="h-4 w-4" />}
            </button>
          ) : (
            <span
              className="cursor-not-allowed rounded-lg p-2 text-slate-300"
              title="View-only access — download permission is required"
              aria-label="Download not permitted"
            >
              <Download className="h-4 w-4" />
            </span>
          )}
          <Link
            to={`/documents/${document.id}`}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            title="Open details"
            aria-label={`Open details for ${document.originalName}`}
          >
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-2 pl-[58px] sm:hidden">
        {!shared && document.activeShareCount > 0 ? (
          <Badge tone="slate" icon={Users}>
            {document.activeShareCount} shared
          </Badge>
        ) : null}
        <Badge tone={permission.tone}>{permission.label}</Badge>
      </div>
    </div>
  );
}

import { useRef, useState } from 'react';
import { CloudUpload, FileUp, Lock, ShieldCheck, X } from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, fileKind } from '../lib/format';
import { cx } from '../lib/cn';
import { useToast } from '../contexts/ToastContext';
import { FileIcon, InlineError, Modal, Spinner } from './ui';

const ACCEPT =
  '.pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.md,.log,.csv,.json,.zip,.doc,.docx,.xls,.xlsx,.pptx';
const MAX_BYTES = 25 * 1024 * 1024;

export default function UploadModal({ open, onClose, onUploaded }) {
  const toast = useToast();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const chooseFile = (candidate) => {
    setError('');
    if (!candidate) return;
    if (candidate.size === 0) {
      setError('That file is empty.');
      return;
    }
    if (candidate.size > MAX_BYTES) {
      setError('Files must be 25 MB or smaller.');
      return;
    }
    setFile(candidate);
  };

  const reset = () => {
    setFile(null);
    setError('');
    setUploading(false);
    setDragging(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const close = () => {
    if (uploading) return;
    reset();
    onClose();
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      const data = await api('/documents', { method: 'POST', form });
      toast.success(`${data.document.originalName} is stored privately with an integrity fingerprint.`, 'Upload complete');
      onUploaded?.(data.document);
      reset();
      onClose();
    } catch (err) {
      setError(err.message || 'Upload failed');
      setUploading(false);
    }
  };

  const kind = file ? fileKind(file.type, file.name) : null;

  return (
    <Modal
      open={open}
      onClose={close}
      title="Upload a private document"
      description="Files are stored privately and are never publicly addressable."
      icon={CloudUpload}
      tone="emerald"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={close} disabled={uploading}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={upload} disabled={!file || uploading}>
            {uploading ? <Spinner className="h-4 w-4" /> : <FileUp className="h-4 w-4" />}
            {uploading ? 'Uploading…' : 'Upload document'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <InlineError>{error}</InlineError> : null}

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            chooseFile(event.dataTransfer.files?.[0]);
          }}
          className={cx(
            'relative flex min-h-[210px] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition',
            dragging
              ? 'border-emerald-400 bg-emerald-50/70'
              : file
                ? 'border-emerald-200 bg-emerald-50/40'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-50'
          )}
        >
          {file ? (
            <div className="flex w-full max-w-sm items-center gap-3 rounded-xl border border-emerald-200 bg-white p-3.5 text-left shadow-sm">
              <FileIcon kind={kind} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900">{file.name}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {formatBytes(file.size)} · {kind.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  if (inputRef.current) inputRef.current.value = '';
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Remove selected file"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-emerald-600 shadow-sm ring-1 ring-slate-200">
                <CloudUpload className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold text-slate-900">
                Drag a file here, or{' '}
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-emerald-700 underline decoration-emerald-300 underline-offset-4 hover:decoration-emerald-600"
                >
                  browse
                </button>
              </p>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-500">
                PDF, images, text, CSV, JSON, Office files and ZIP. Maximum 25 MB.
              </p>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => chooseFile(event.target.files?.[0])}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <p className="text-xs font-semibold text-slate-800">Private object storage</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                No public URLs. Downloads always pass a fresh permission check.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <p className="text-xs font-semibold text-slate-800">Integrity fingerprint</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                A SHA-256 digest is recorded and re-checked on every access.
              </p>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

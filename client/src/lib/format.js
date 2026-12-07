export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

export function formatDate(value, options = {}) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...options,
  }).format(date);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function relativeTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const intervals = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, secondsInUnit] of intervals) {
    if (Math.abs(seconds) >= secondsInUnit) {
      return formatter.format(Math.round(seconds / secondsInUnit), unit);
    }
  }
  return formatter.format(seconds, 'second');
}

export function shortHash(value, length = 10) {
  if (!value) return '—';
  return value.length > length * 2
    ? `${value.slice(0, length)}…${value.slice(-length)}`
    : value;
}

export function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function fileKind(mimeType = '', name = '') {
  const mime = mimeType.toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (mime === 'application/pdf' || ext === 'pdf')
    return { label: 'PDF', tone: 'rose', icon: 'pdf' };
  if (mime.startsWith('image/')) return { label: 'Image', tone: 'sky', icon: 'image' };
  if (mime.startsWith('text/') || mime === 'application/json')
    return { label: mime === 'text/csv' ? 'CSV' : 'Text', tone: 'slate', icon: 'text' };
  if (mime.includes('spreadsheet') || ext === 'xlsx' || ext === 'csv')
    return { label: 'Spreadsheet', tone: 'emerald', icon: 'sheet' };
  if (mime.includes('word') || ext === 'doc' || ext === 'docx')
    return { label: 'Document', tone: 'blue', icon: 'doc' };
  if (mime.includes('presentation') || ext === 'pptx')
    return { label: 'Slides', tone: 'amber', icon: 'slides' };
  if (mime.includes('zip') || ext === 'zip') return { label: 'Archive', tone: 'amber', icon: 'zip' };
  return { label: 'File', tone: 'slate', icon: 'file' };
}

export const ACTION_META = {
  USER_REGISTERED: { label: 'Account created', tone: 'emerald' },
  USER_LOGIN: { label: 'Signed in', tone: 'sky' },
  USER_LOGIN_FAILED: { label: 'Failed sign-in', tone: 'rose' },
  USER_LOGOUT: { label: 'Signed out', tone: 'slate' },
  USER_ROLE_CHANGED: { label: 'Role changed', tone: 'violet' },
  DOCUMENT_UPLOADED: { label: 'Document uploaded', tone: 'emerald' },
  DOCUMENT_VIEWED: { label: 'Document viewed', tone: 'sky' },
  DOCUMENT_DOWNLOADED: { label: 'Document downloaded', tone: 'emerald' },
  DOCUMENT_SHARED: { label: 'Access granted', tone: 'violet' },
  SHARE_PERMISSION_CHANGED: { label: 'Permission changed', tone: 'amber' },
  DOCUMENT_SHARE_REVOKED: { label: 'Access revoked', tone: 'rose' },
  DOCUMENT_DELETED: { label: 'Document deleted', tone: 'rose' },
  DOCUMENT_INTEGRITY_FAILED: { label: 'Integrity failure', tone: 'rose' },
  ADMIN_AUDIT_VIEWED: { label: 'Audit log viewed', tone: 'violet' },
  ADMIN_AUDIT_VERIFIED: { label: 'Chain verified', tone: 'emerald' },
};

export function actionMeta(action) {
  return ACTION_META[action] || { label: action.replaceAll('_', ' ').toLowerCase(), tone: 'slate' };
}

export const ACTION_OPTIONS = Object.entries(ACTION_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

export function permissionMeta(level) {
  switch (level) {
    case 'OWNER':
      return { label: 'Owner', tone: 'ink', description: 'Full control, sharing and deletion.' };
    case 'ADMIN':
      return { label: 'Admin', tone: 'violet', description: 'Administrator override access.' };
    case 'DOWNLOAD':
      return { label: 'Download', tone: 'emerald', description: 'Can view and download the original file.' };
    case 'VIEW':
      return { label: 'View only', tone: 'amber', description: 'Can view a secure preview, never the original file.' };
    default:
      return { label: level || 'No access', tone: 'slate', description: 'No access.' };
  }
}

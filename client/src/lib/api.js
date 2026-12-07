export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseError(response) {
  let payload = null;
  try {
    const type = response.headers.get('content-type') || '';
    if (type.includes('application/json')) payload = await response.json();
  } catch {
    payload = null;
  }
  const error = payload && payload.error ? payload.error : {};
  return new ApiError(error.message || `Request failed (${response.status})`, {
    status: response.status,
    code: error.code,
    details: error.details,
  });
}

export async function api(path, options = {}) {
  const { method = 'GET', body, form, signal, headers = {} } = options;
  const request = {
    method,
    credentials: 'include',
    signal,
    headers: { ...headers },
  };

  if (form) {
    request.body = form;
  } else if (body !== undefined) {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`/api${path}`, request);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('Cannot reach the server. Check your connection and try again.', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
  }

  if (!response.ok) {
    const error = await parseError(response);
    if (response.status === 401 && !path.startsWith('/auth/')) {
      window.dispatchEvent(new CustomEvent('trustvault:unauthorized'));
    }
    throw error;
  }

  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  if (type.includes('application/json')) return response.json();
  return response.text();
}

export async function downloadDocument(document) {
  let response;
  try {
    response = await fetch(`/api/documents/${document.id}/download`, {
      credentials: 'include',
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', {
      status: 0,
    });
  }
  if (!response.ok) throw await parseError(response);

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  let filename = document.originalName || 'document';
  if (encoded) {
    try {
      filename = decodeURIComponent(encoded[1]);
    } catch {
      /* keep the server-provided name */
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

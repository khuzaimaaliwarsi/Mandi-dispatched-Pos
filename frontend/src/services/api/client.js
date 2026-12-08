export class ApiError extends Error {
  constructor(status, code, message, fieldErrors = null, requestId = null) {
    super(message || 'Request failed');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'API_ERROR';
    this.fieldErrors = fieldErrors;
    this.requestId = requestId;
  }
}

export async function apiRequest(path, { method = 'GET', body, headers = {} } = {}) {
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const reqHeaders = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(!isFormData && body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  };

  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers: reqHeaders,
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const err = data?.error || {};
    throw new ApiError(
      res.status,
      err.code || `HTTP_${res.status}`,
      err.message || `Request failed (${res.status})`,
      err.fieldErrors || null,
      err.requestId || null
    );
  }

  return data;
}

export class ProviderError extends Error {
  constructor(message, { provider, status = 500, code = 'PROVIDER_ERROR', retryable = false } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export function withTimeout(promise, timeoutMs, provider) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ProviderError(`${provider} request timed out after ${timeoutMs}ms`, {
        provider,
        status: 408,
        code: 'TIMEOUT',
        retryable: true
      }));
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function classifySdkError(error, provider) {
  if (error instanceof ProviderError) return error;
  const status = Number(error?.status ?? error?.statusCode ?? error?.code ?? error?.response?.status ?? 0) || 500;
  const msg = String(error?.message || error || 'Provider request failed');
  if (status === 401 || status === 403 || /api key|unauthorized|authentication|permission/i.test(msg)) {
    return new ProviderError(msg, { provider, status: status === 403 ? 403 : 401, code: 'AUTH_ERROR', retryable: false });
  }
  if (status === 404 || /not found|model/i.test(msg) && status === 404) {
    return new ProviderError(msg, { provider, status: 404, code: 'MODEL_NOT_FOUND', retryable: false });
  }
  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(msg)) {
    return new ProviderError(msg, { provider, status: 429, code: 'RATE_LIMITED', retryable: true });
  }
  if (status >= 500 || /timeout|timed out|ECONNRESET|ENOTFOUND|fetch failed/i.test(msg)) {
    return new ProviderError(msg, { provider, status: status >= 500 ? status : 503, code: 'UNAVAILABLE', retryable: true });
  }
  return new ProviderError(msg, { provider, status, code: 'PROVIDER_ERROR', retryable: false });
}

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
  if (status === 401 || status === 403 || /api key|unauthorized|authentication|permission|API_KEY_INVALID/i.test(msg)) {
    return new ProviderError(msg, { provider, status: status === 403 ? 403 : 401, code: 'AUTH_ERROR', retryable: false });
  }
  if (status === 404 || /NOT_FOUND|not found|no longer available/i.test(msg)) {
    return new ProviderError(msg, { provider, status: 404, code: 'MODEL_NOT_FOUND', retryable: false });
  }
  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(msg)) {
    return new ProviderError(msg, { provider, status: 429, code: 'RATE_LIMITED', retryable: true });
  }
  if (status >= 500 || /timeout|timed out|ECONNRESET|ENOTFOUND|fetch failed|UNAVAILABLE/i.test(msg)) {
    return new ProviderError(msg, { provider, status: status >= 500 ? status : 503, code: 'UNAVAILABLE', retryable: true });
  }
  return new ProviderError(msg, { provider, status, code: 'PROVIDER_ERROR', retryable: false });
}

export function friendlyProviderError(error, providerLabel = 'AI provider') {
  const code = error?.code;
  const status = Number(error?.status || 0);
  if (code === 'NOT_CONFIGURED') {
    return {
      code: 'NOT_CONFIGURED',
      message: `${providerLabel} API key is not configured.`
    };
  }
  if (code === 'AUTH_ERROR' || status === 401 || status === 403) {
    return {
      code: 'AUTH_ERROR',
      message: `${providerLabel} rejected the API key or permissions. Check your backend key configuration.`
    };
  }
  if (code === 'MODEL_NOT_FOUND' || status === 404) {
    return {
      code: 'MODEL_NOT_FOUND',
      message: `The configured ${providerLabel} model is unavailable or unsupported. Update the model setting.`
    };
  }
  if (code === 'RATE_LIMITED' || status === 429) {
    return {
      code: 'RATE_LIMITED',
      message: `${providerLabel} quota or rate limit was reached. Please try again shortly.`
    };
  }
  if (code === 'TIMEOUT' || status === 408) {
    return {
      code: 'TIMEOUT',
      message: `${providerLabel} timed out before responding.`
    };
  }
  return {
    code: 'UNAVAILABLE',
    message: `${providerLabel} is temporarily unavailable.`
  };
}

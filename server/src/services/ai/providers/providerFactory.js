import { ProviderError, friendlyProviderError } from './base.js';
import {
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  DEFAULT_GEMINI_MODEL,
  embedWithGemini,
  generateWithGemini,
  isGeminiConfigured
} from './geminiProvider.js';
import {
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  DEFAULT_OPENAI_MODEL,
  embedWithOpenAi,
  generateWithOpenAi,
  isOpenAiConfigured
} from './openaiProvider.js';
import {
  DEFAULT_ANTHROPIC_MODEL,
  generateWithAnthropic,
  isAnthropicConfigured
} from './anthropicProvider.js';

export const SUPPORTED_PROVIDERS = ['gemini', 'openai', 'anthropic'];

const PROVIDER_META = {
  gemini: {
    label: 'Google Gemini',
    defaultModel: DEFAULT_GEMINI_MODEL,
    envModelKey: 'GEMINI_MODEL',
    isConfigured: isGeminiConfigured,
    generate: generateWithGemini
  },
  openai: {
    label: 'OpenAI GPT',
    defaultModel: DEFAULT_OPENAI_MODEL,
    envModelKey: 'OPENAI_MODEL',
    isConfigured: isOpenAiConfigured,
    generate: generateWithOpenAi
  },
  anthropic: {
    label: 'Anthropic Claude',
    defaultModel: DEFAULT_ANTHROPIC_MODEL,
    envModelKey: 'ANTHROPIC_MODEL',
    isConfigured: isAnthropicConfigured,
    generate: generateWithAnthropic
  }
};

const PROBE_TTL_MS = 60 * 1000;
let runtimeHealth = {
  signature: null,
  status: 'CONFIGURED', // UNCONFIGURED | CONFIGURED | AVAILABLE | UNAVAILABLE
  lastCheckedAt: null,
  lastSucceededAt: null,
  errorCode: null,
  errorMessage: null
};

export function resetAiRuntimeHealth() {
  runtimeHealth = {
    signature: null,
    status: 'CONFIGURED',
    lastCheckedAt: null,
    lastSucceededAt: null,
    errorCode: null,
    errorMessage: null
  };
}

function recordSuccess(signature) {
  const now = new Date().toISOString();
  runtimeHealth = {
    signature,
    status: 'AVAILABLE',
    lastCheckedAt: now,
    lastSucceededAt: now,
    errorCode: null,
    errorMessage: null
  };
}

function recordFailure(signature, error, providerLabel) {
  const friendly = friendlyProviderError(error, providerLabel);
  runtimeHealth = {
    signature,
    status: friendly.code === 'NOT_CONFIGURED' ? 'UNCONFIGURED' : 'UNAVAILABLE',
    lastCheckedAt: new Date().toISOString(),
    lastSucceededAt: runtimeHealth.signature === signature ? runtimeHealth.lastSucceededAt : null,
    errorCode: friendly.code,
    errorMessage: friendly.message
  };
}

export function getActiveAiConfig() {
  const rawProvider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const provider = SUPPORTED_PROVIDERS.includes(rawProvider) ? rawProvider : 'gemini';
  const meta = PROVIDER_META[provider];
  const model = process.env.AI_MODEL?.trim() || process.env[meta.envModelKey]?.trim() || meta.defaultModel;
  const timeoutMs = Math.max(2000, Number(process.env.AI_TIMEOUT_MS || 15000));
  const maxRetries = Math.min(4, Math.max(0, Number(process.env.AI_MAX_RETRIES ?? 2)));
  const configured = meta.isConfigured();

  let embeddingProvider = (process.env.AI_EMBEDDING_PROVIDER || '').trim().toLowerCase();
  if (!embeddingProvider) {
    if (provider === 'openai' && isOpenAiConfigured()) embeddingProvider = 'openai';
    else if (isGeminiConfigured()) embeddingProvider = 'gemini';
    else if (isOpenAiConfigured()) embeddingProvider = 'openai';
    else embeddingProvider = provider === 'openai' ? 'openai' : 'gemini';
  }
  const embeddingModel = process.env.AI_EMBEDDING_MODEL?.trim() || (
    embeddingProvider === 'openai'
      ? (process.env.OPENAI_EMBEDDING_MODEL?.trim() || DEFAULT_OPENAI_EMBEDDING_MODEL)
      : (process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL)
  );

  const signature = `${provider}:${model}:${configured}`;
  const matchingRuntime = runtimeHealth.signature === signature ? runtimeHealth : null;
  const status = !configured
    ? 'UNCONFIGURED'
    : matchingRuntime?.status || 'CONFIGURED';

  return {
    provider,
    providerLabel: meta.label,
    model,
    configured,
    status,
    verified: status === 'AVAILABLE',
    lastCheckedAt: matchingRuntime?.lastCheckedAt || null,
    lastSucceededAt: matchingRuntime?.lastSucceededAt || null,
    errorCode: !configured ? 'NOT_CONFIGURED' : (matchingRuntime?.errorCode || null),
    errorMessage: !configured ? `${meta.label} API key is not configured.` : (matchingRuntime?.errorMessage || null),
    timeoutMs,
    maxRetries,
    embeddingProvider,
    embeddingModel,
    embeddingConfigured: embeddingProvider === 'openai' ? isOpenAiConfigured() : isGeminiConfigured(),
    availableProviders: {
      gemini: isGeminiConfigured(),
      openai: isOpenAiConfigured(),
      anthropic: isAnthropicConfigured()
    }
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function invokeLlm(options = {}) {
  const cfg = getActiveAiConfig();
  const provider = options.provider && SUPPORTED_PROVIDERS.includes(options.provider)
    ? options.provider
    : cfg.provider;
  const meta = PROVIDER_META[provider];
  const model = options.model || (provider === cfg.provider ? cfg.model : (process.env[meta.envModelKey]?.trim() || meta.defaultModel));
  const timeoutMs = options.timeoutMs ?? cfg.timeoutMs;
  const maxRetries = options.maxRetries ?? cfg.maxRetries;
  const signature = `${provider}:${model}:${meta.isConfigured()}`;

  if (!meta.isConfigured()) {
    const err = new ProviderError(`${meta.label} API key is not configured.`, {
      provider,
      status: 401,
      code: 'NOT_CONFIGURED',
      retryable: false
    });
    if (provider === cfg.provider) recordFailure(signature, err, meta.label);
    throw err;
  }

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await meta.generate({
        ...options,
        model,
        timeoutMs
      });
      if (provider === cfg.provider && model === cfg.model) {
        recordSuccess(signature);
      }
      return result;
    } catch (error) {
      lastError = error;
      if (!error?.retryable || attempt === maxRetries) {
        if (provider === cfg.provider && model === cfg.model) {
          recordFailure(signature, error, meta.label);
        }
        throw error;
      }
      const backoffMs = Math.min(2000, 250 * 2 ** attempt);
      await sleep(backoffMs);
    }
  }
  throw lastError;
}

export async function probeAiProvider({ force = false } = {}) {
  const cfg = getActiveAiConfig();
  if (!cfg.configured) {
    return cfg;
  }
  if (!force && cfg.lastCheckedAt && (cfg.status === 'AVAILABLE' || cfg.status === 'UNAVAILABLE')) {
    const ageMs = Date.now() - new Date(cfg.lastCheckedAt).getTime();
    if (!Number.isNaN(ageMs) && ageMs < PROBE_TTL_MS) {
      return cfg;
    }
  }

  try {
    await invokeLlm({
      system: 'Health probe. Respond with valid JSON.',
      messages: [{ role: 'user', content: 'Respond with {"ok":true}' }],
      jsonMode: true,
      maxTokens: 40,
      temperature: 0,
      timeoutMs: Math.min(8000, cfg.timeoutMs),
      maxRetries: 0
    });
  } catch {
    // Failure is already recorded on runtimeHealth
  }
  return getActiveAiConfig();
}

export async function invokeEmbedding(text, options = {}) {
  const cfg = getActiveAiConfig();
  const embeddingProvider = options.provider || cfg.embeddingProvider;
  const model = options.model || cfg.embeddingModel;
  const timeoutMs = options.timeoutMs ?? Math.min(10000, cfg.timeoutMs);

  if (embeddingProvider === 'openai') {
    if (!isOpenAiConfigured()) {
      throw new ProviderError('OpenAI API key is not configured for embeddings.', {
        provider: 'openai',
        status: 401,
        code: 'NOT_CONFIGURED',
        retryable: false
      });
    }
    return embedWithOpenAi({ text, model, timeoutMs });
  }

  if (!isGeminiConfigured()) {
    throw new ProviderError('Gemini API key is not configured for embeddings.', {
      provider: 'gemini',
      status: 401,
      code: 'NOT_CONFIGURED',
      retryable: false
    });
  }
  return embedWithGemini({ text, model, timeoutMs });
}

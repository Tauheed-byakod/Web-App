import { ProviderError } from './base.js';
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

export function getActiveAiConfig() {
  const rawProvider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const provider = SUPPORTED_PROVIDERS.includes(rawProvider) ? rawProvider : 'gemini';
  const meta = PROVIDER_META[provider];
  const model = process.env.AI_MODEL?.trim() || process.env[meta.envModelKey]?.trim() || meta.defaultModel;
  const timeoutMs = Math.max(2000, Number(process.env.AI_TIMEOUT_MS || 15000));
  const maxRetries = Math.min(4, Math.max(0, Number(process.env.AI_MAX_RETRIES ?? 2)));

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

  return {
    provider,
    providerLabel: meta.label,
    model,
    configured: meta.isConfigured(),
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

  if (!meta.isConfigured()) {
    throw new ProviderError(`${meta.label} API key is not configured.`, {
      provider,
      status: 401,
      code: 'NOT_CONFIGURED',
      retryable: false
    });
  }

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await meta.generate({
        ...options,
        model,
        timeoutMs
      });
    } catch (error) {
      lastError = error;
      if (!error?.retryable || attempt === maxRetries) {
        throw error;
      }
      const backoffMs = Math.min(2000, 250 * 2 ** attempt);
      await sleep(backoffMs);
    }
  }
  throw lastError;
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

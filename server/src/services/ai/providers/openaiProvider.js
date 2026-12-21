import OpenAI from 'openai';
import { classifySdkError, withTimeout } from './base.js';

export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';

export function isOpenAiConfigured() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export async function generateWithOpenAi({
  model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL,
  system,
  messages,
  image,
  jsonMode = true,
  maxTokens = 1200,
  temperature = 0.2,
  timeoutMs = 15000
}) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw classifySdkError(Object.assign(new Error('OPENAI_API_KEY is not configured'), { status: 401 }), 'openai');
  }

  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  const formattedMessages = [];
  if (system) formattedMessages.push({ role: 'system', content: system });

  messages.forEach((msg, idx) => {
    const isLastUser = idx === messages.length - 1 && msg.role === 'user';
    if (isLastUser && image?.buffer && image?.mimeType) {
      formattedMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: msg.content },
          {
            type: 'image_url',
            image_url: {
              url: `data:${image.mimeType};base64,${image.buffer.toString('base64')}`
            }
          }
        ]
      });
    } else {
      formattedMessages.push({ role: msg.role, content: msg.content });
    }
  });

  try {
    const response = await withTimeout(
      client.chat.completions.create({
        model,
        messages: formattedMessages,
        max_tokens: maxTokens,
        temperature,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
      }),
      timeoutMs,
      'openai'
    );
    return {
      text: response.choices?.[0]?.message?.content || '',
      provider: 'openai',
      model
    };
  } catch (error) {
    throw classifySdkError(error, 'openai');
  }
}

export async function embedWithOpenAi({
  text,
  model = process.env.OPENAI_EMBEDDING_MODEL || DEFAULT_OPENAI_EMBEDDING_MODEL,
  timeoutMs = 10000
}) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw classifySdkError(Object.assign(new Error('OPENAI_API_KEY is not configured'), { status: 401 }), 'openai');
  }
  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  try {
    const response = await withTimeout(
      client.embeddings.create({ model, input: text }),
      timeoutMs,
      'openai'
    );
    const values = response?.data?.[0]?.embedding;
    if (!Array.isArray(values) || !values.length) {
      throw new Error('OpenAI returned an empty embedding vector.');
    }
    return { vector: values, provider: 'openai', model };
  } catch (error) {
    throw classifySdkError(error, 'openai');
  }
}

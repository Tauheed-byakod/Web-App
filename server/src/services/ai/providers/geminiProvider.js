import { GoogleGenAI } from '@google/genai';
import { classifySdkError, withTimeout } from './base.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';

export function isGeminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export async function generateWithGemini({
  model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  system,
  messages,
  image,
  jsonMode = true,
  maxTokens = 1600,
  temperature = 0.2,
  timeoutMs = 15000
}) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw classifySdkError(Object.assign(new Error('GEMINI_API_KEY is not configured'), { status: 401 }), 'gemini');
  }

  const client = new GoogleGenAI({ apiKey });
  const contents = messages.map((msg, idx) => {
    const isLastUser = idx === messages.length - 1 && msg.role === 'user';
    const parts = [{ text: msg.content }];
    if (isLastUser && image?.buffer && image?.mimeType) {
      parts.push({
        inlineData: {
          mimeType: image.mimeType,
          data: image.buffer.toString('base64')
        }
      });
    }
    return { role: msg.role === 'assistant' ? 'model' : 'user', parts };
  });

  try {
    const response = await withTimeout(
      client.models.generateContent({
        model,
        contents,
        config: {
          ...(system ? { systemInstruction: system } : {}),
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          maxOutputTokens: maxTokens,
          temperature
        }
      }),
      timeoutMs,
      'gemini'
    );
    return {
      text: response.text || '',
      provider: 'gemini',
      model
    };
  } catch (error) {
    throw classifySdkError(error, 'gemini');
  }
}

export async function embedWithGemini({
  text,
  model = process.env.GEMINI_EMBEDDING_MODEL || DEFAULT_GEMINI_EMBEDDING_MODEL,
  timeoutMs = 10000
}) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw classifySdkError(Object.assign(new Error('GEMINI_API_KEY is not configured'), { status: 401 }), 'gemini');
  }
  const client = new GoogleGenAI({ apiKey });
  try {
    const response = await withTimeout(
      client.models.embedContent({
        model,
        contents: text
      }),
      timeoutMs,
      'gemini'
    );
    const values = response?.embeddings?.[0]?.values || response?.embedding?.values;
    if (!Array.isArray(values) || !values.length) {
      throw new Error('Gemini returned an empty embedding vector.');
    }
    return { vector: values, provider: 'gemini', model };
  } catch (error) {
    throw classifySdkError(error, 'gemini');
  }
}

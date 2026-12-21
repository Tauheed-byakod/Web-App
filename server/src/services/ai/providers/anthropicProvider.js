import Anthropic from '@anthropic-ai/sdk';
import { classifySdkError, withTimeout } from './base.js';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-3-5-haiku-latest';

export function isAnthropicConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export async function generateWithAnthropic({
  model = process.env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL,
  system,
  messages,
  image,
  jsonMode = true,
  maxTokens = 1200,
  temperature = 0.2,
  timeoutMs = 15000
}) {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw classifySdkError(Object.assign(new Error('ANTHROPIC_API_KEY is not configured'), { status: 401 }), 'anthropic');
  }

  const client = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  const formattedMessages = messages.map((msg, idx) => {
    const isLastUser = idx === messages.length - 1 && msg.role === 'user';
    if (isLastUser && image?.buffer && image?.mimeType) {
      return {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: image.mimeType,
              data: image.buffer.toString('base64')
            }
          },
          { type: 'text', text: msg.content }
        ]
      };
    }
    return { role: msg.role, content: msg.content };
  });

  const systemPrompt = jsonMode
    ? `${system || ''}\nRespond ONLY with a single valid JSON object. Do not include markdown fences or commentary.`
    : system;

  try {
    const response = await withTimeout(
      client.messages.create({
        model,
        max_tokens: maxTokens,
        temperature,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: formattedMessages
      }),
      timeoutMs,
      'anthropic'
    );
    const text = (response.content || [])
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('\n');
    return {
      text,
      provider: 'anthropic',
      model
    };
  } catch (error) {
    throw classifySdkError(error, 'anthropic');
  }
}

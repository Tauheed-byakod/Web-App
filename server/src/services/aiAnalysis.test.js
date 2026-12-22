import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeCivicIssue, clearAnalysisCache, parseGeminiAnalysis } from './aiAnalysis.js';
import { cosineSimilarity } from './ai/embeddings.js';
import { getActiveAiConfig } from './ai/providers/providerFactory.js';
import { redactPii, redactSecrets } from './ai/schemas.js';

function restoreEnv(snapshot) {
  for (const key of Object.keys(snapshot)) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

test('unconfigured provider returns transparent fallback marked aiAvailable=false', async () => {
  const snap = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY
  };
  delete process.env.AI_PROVIDER;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  clearAnalysisCache();

  try {
    const result = await analyzeCivicIssue({ description: 'A deep pothole beside the road is forcing traffic to swerve.' });
    assert.equal(result.aiAvailable, false);
    assert.equal(result.analysisMode, 'fallback');
    assert.equal(result.category, 'Pothole');
    assert.equal(result.severity, 'High');
    assert.equal(result.confidence, null);
    assert.match(result.warning, /not configured/i);
    assert.match(result.description, /Please inspect and address this issue/);

    const roadSafetyResult = await analyzeCivicIssue({ description: 'Road are not safe.' });
    assert.equal(roadSafetyResult.category, 'Other');
    assert.equal(roadSafetyResult.severity, 'Medium');
    assert.equal(roadSafetyResult.suggestedDepartment, 'Roads');
  } finally {
    restoreEnv(snap);
  }
});

test('Zod schema rejects invalid categories or malformed AI output', () => {
  assert.equal(parseGeminiAnalysis(JSON.stringify({
    category: 'Road damage',
    department: 'Roads',
    severity: 'Critical',
    priority: 'P1-Urgent',
    title: 'Road damage report',
    summary: 'Road damage reported.',
    description: 'Please fix the road damage.',
    recommendedAction: 'Send crew.',
    reasoning: 'Unsafe damage.',
    confidence: 0.9
  })), null);

  assert.equal(parseGeminiAnalysis('not json at all'), null);
});

test('Gemini provider parses structured analysis, redacts PII, and caches repeatable calls', async () => {
  const snap = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY
  };
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'AIzaTestKeyForUnitVerificationOnly12345';
  delete process.env.OPENAI_API_KEY;
  clearAnalysisCache();

  let seenPromptBody = '';
  let callCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    callCount += 1;
    const urlStr = String(url);
    if (urlStr.includes('embedContent') || urlStr.includes('batchEmbedContents')) {
      return new Response(JSON.stringify({ embeddings: [{ values: [0.6, 0.8, 0.0] }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    seenPromptBody = String(init?.body || '');
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              category: 'Water Leak',
              department: 'Water Supply',
              severity: 'High',
              priority: 'P2-High',
              title: 'Burst roadside water main near Market Gate',
              summary: 'Clean water is gushing from a broken pipe beside Market Gate.',
              description: 'A burst water pipe near Market Gate is flooding the pavement and wasting clean water.',
              extractedLocation: 'Market Gate',
              recommendedAction: 'Dispatch Water Supply leak repair crew to shut the valve and replace the joint.',
              reasoning: 'Active potable water loss and slippery pedestrian path create urgent infrastructure priority.',
              confidence: 0.91,
              similarIssueIds: [999999] // unverified ID must be filtered out
            })
          }]
        }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    const result = await analyzeCivicIssue({
      description: 'Pipe burst near Market Gate! Call me at +91 9876543210 or john@example.com',
      latitude: 12.9678,
      longitude: 77.5869
    });
    assert.equal(result.aiAvailable, true);
    assert.equal(result.analysisMode, 'ai');
    assert.equal(result.provider, 'gemini');
    assert.equal(result.category, 'Water Leak');
    assert.equal(result.department, 'Water Supply');
    assert.equal(result.priority, 'P2-High');
    assert.equal(result.extractedLocation, 'Market Gate');
    assert.equal(result.confidence, 0.91);
    assert.equal(result.cached, false);
    assert.ok(!seenPromptBody.includes('john@example.com'), 'Email PII must be redacted before sending to provider');
    assert.ok(!seenPromptBody.includes('9876543210'), 'Phone PII must be redacted before sending to provider');
    assert.ok(result.similarIssues.every(s => s.id !== 999999), 'Hallucinated IDs must not be returned');

    // Second identical call should hit cache without any provider HTTP call
    const beforeCached = callCount;
    const cached = await analyzeCivicIssue({
      description: 'Pipe burst near Market Gate! Call me at +91 9876543210 or john@example.com',
      latitude: 12.9678,
      longitude: 77.5869
    });
    assert.equal(cached.cached, true);
    assert.equal(callCount, beforeCached);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snap);
  }
});

test('Provider switching supports OpenAI GPT and Anthropic Claude via env config', async () => {
  const snap = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY
  };
  delete process.env.GEMINI_API_KEY;
  clearAnalysisCache();

  const originalFetch = globalThis.fetch;
  try {
    // Switch to OpenAI
    process.env.AI_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = 'sk-test-openai-key';
    let cfg = getActiveAiConfig();
    assert.equal(cfg.provider, 'openai');
    assert.equal(cfg.configured, true);

    globalThis.fetch = async (url) => {
      if (String(url).includes('/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [1, 0, 0] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              category: 'Streetlight',
              department: 'Electricity',
              severity: 'Medium',
              priority: 'P3-Standard',
              title: 'Dark footpath lamps near East Park',
              summary: 'Two street lamps near East Park have stopped working.',
              description: 'Two lamps near East Park are out after sunset, leaving the footpath dark.',
              extractedLocation: 'East Park',
              recommendedAction: 'Send Electricity maintenance technician to inspect ballast and wiring.',
              reasoning: 'Reduced evening visibility along pedestrian corridor.',
              confidence: 0.87,
              similarIssueIds: []
            })
          }
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const gptResult = await analyzeCivicIssue({ description: 'Two lamps near East Park are dark at night.' });
    assert.equal(gptResult.aiAvailable, true);
    assert.equal(gptResult.provider, 'openai');
    assert.equal(gptResult.category, 'Streetlight');
    assert.equal(gptResult.department, 'Electricity');

    // Switch to Anthropic Claude
    clearAnalysisCache();
    process.env.AI_PROVIDER = 'anthropic';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key';
    delete process.env.OPENAI_API_KEY;
    cfg = getActiveAiConfig();
    assert.equal(cfg.provider, 'anthropic');
    assert.equal(cfg.configured, true);

    globalThis.fetch = async () => new Response(JSON.stringify({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      content: [{
        type: 'text',
        text: JSON.stringify({
          category: 'Drainage',
          department: 'Drainage',
          severity: 'High',
          priority: 'P2-High',
          title: 'Blocked storm drain causing road flooding',
          summary: 'Silt-blocked storm drain is causing standing water on the crossing.',
          description: 'The roadside storm drain is blocked with debris and water is pooling across the footpath.',
          extractedLocation: null,
          recommendedAction: 'Clear drain grate and flush stormwater line before next rain.',
          reasoning: 'Standing water risks localized flooding and pedestrian hazard.',
          confidence: 0.89,
          similarIssueIds: []
        })
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });

    const claudeResult = await analyzeCivicIssue({ description: 'Storm drain blocked with silt and water pooling on the footpath.' });
    assert.equal(claudeResult.aiAvailable, true);
    assert.equal(claudeResult.provider, 'anthropic');
    assert.equal(claudeResult.category, 'Drainage');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snap);
  }
});

test('Gemini auth, unavailable model, and quota failures return categorized UNAVAILABLE/FALLBACK states without leaking secrets', async () => {
  const snap = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
    AI_MAX_RETRIES: process.env.AI_MAX_RETRIES
  };
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'AIzaTestInvalidKeyForAuthTest1234567890';
  process.env.AI_MAX_RETRIES = '0';

  const originalFetch = globalThis.fetch;
  try {
    // 403 Invalid Key / Permissions
    clearAnalysisCache();
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'forbidden' } }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' }
    });
    const authRes = await analyzeCivicIssue({ description: 'There is a broken streetlight beside the road.' });
    assert.equal(authRes.aiAvailable, false);
    assert.equal(authRes.status, 'FALLBACK');
    assert.equal(authRes.errorCode, 'AUTH_ERROR');
    assert.match(authRes.warning, /rejected the API key or permissions/i);

    // 404 Unavailable Model
    clearAnalysisCache();
    process.env.GEMINI_MODEL = 'gemini-nonexistent-model';
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 404, message: 'models/gemini-nonexistent-model is not found' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
    const modelRes = await analyzeCivicIssue({ description: 'There is a broken streetlight beside the road.' });
    assert.equal(modelRes.aiAvailable, false);
    assert.equal(modelRes.errorCode, 'MODEL_NOT_FOUND');
    assert.match(modelRes.warning, /model is unavailable or unsupported/i);

    // 429 Quota / Rate Limited
    clearAnalysisCache();
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 429, message: 'Resource exhausted' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' }
    });
    const quotaRes = await analyzeCivicIssue({ description: 'There is a broken streetlight beside the road.' });
    assert.equal(quotaRes.aiAvailable, false);
    assert.equal(quotaRes.errorCode, 'RATE_LIMITED');
    assert.match(quotaRes.warning, /quota or rate limit/i);

    assert.equal(redactPii('Email me at a@b.com or +1 555-123-4567'), 'Email me at [email-redacted] or [phone-redacted]');
    assert.equal(redactSecrets('Key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234 failed'), 'Key [redacted-key] failed');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(snap);
  }
});

test('cosineSimilarity accurately scores matching and orthogonal vectors', () => {
  assert.ok(cosineSimilarity([1, 0, 0], [1, 0, 0]) > 0.999);
  assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
  assert.ok(cosineSimilarity([0.8, 0.6], [0.75, 0.66]) > 0.99);
});

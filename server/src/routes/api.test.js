import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import bcrypt from 'bcrypt';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'civicgaps-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = path.join(tempDir, 'test.sqlite');
process.env.UPLOAD_DIR = path.join(tempDir, 'uploads');
process.env.JWT_SECRET = 'test-secret-for-automated-integration-suite';

await import('../config.js');
delete process.env.GEMINI_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { app } = await import('../app.js');
const { db } = await import('../db/index.js');
const { resetAiRuntimeHealth } = await import('../services/ai/providers/providerFactory.js');

let server;
let baseUrl;

// 1x1 valid PNG binary
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

async function request(route, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const isForm = body instanceof FormData;
  if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined
  });
  const payload = await res.json().catch(() => ({}));
  return { status: res.status, payload };
}

before(async () => {
  const hash = bcrypt.hashSync('demo123', 4);
  const insertUser = db.prepare('INSERT INTO users (name,email,password_hash,role,department_id) VALUES (?,?,?,?,?)');
  insertUser.run('Roads Official', 'roads@test.local', hash, 'official', 1);
  insertUser.run('Water Official', 'water@test.local', hash, 'official', 3);
  insertUser.run('City Admin', 'admin@test.local', hash, 'admin', null);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('health, meta catalog, and safe AI status endpoint', async () => {
  const health = await request('/health');
  assert.equal(health.status, 200);
  assert.equal(health.payload.ok, true);

  const meta = await request('/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.payload.departments.length, 5);
  assert.equal(meta.payload.wards.length, 8);

  const aiStatus = await request('/ai/status');
  assert.equal(aiStatus.status, 200);
  assert.equal(aiStatus.payload.ai.provider, 'gemini');
  assert.equal(aiStatus.payload.ai.configured, false);
  assert.equal(aiStatus.payload.ai.status, 'UNCONFIGURED');
  assert.equal(aiStatus.payload.ai.verified, false);
  assert.equal(JSON.stringify(aiStatus.payload).includes('API_KEY'), false);
});

test('auth flow: register, duplicate email, invalid login, and token check', async () => {
  const reg = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Citizen One', email: 'citizen1@test.local', password: 'password123' }
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.payload.user.role, 'citizen');
  assert.ok(reg.payload.token);

  const dup = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Citizen Dup', email: 'CITIZEN1@test.local', password: 'password123' }
  });
  assert.equal(dup.status, 409);

  const badLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: 'citizen1@test.local', password: 'wrong' }
  });
  assert.equal(badLogin.status, 401);

  const me = await request('/auth/me', { token: reg.payload.token });
  assert.equal(me.status, 200);
  assert.equal(me.payload.user.email, 'citizen1@test.local');

  const invalidToken = await request('/auth/me', { token: 'not-a-jwt' });
  assert.equal(invalidToken.status, 401);
});

test('issue reporting, upload validation, semantic duplicates, AI enrichment, chat RAG, insights, and workflow', async () => {
  const c1 = (await request('/auth/login', { method: 'POST', body: { email: 'citizen1@test.local', password: 'password123' } })).payload;
  const c2 = (await request('/auth/register', { method: 'POST', body: { name: 'Citizen Two', email: 'citizen2@test.local', password: 'password123' } })).payload;
  const roads = (await request('/auth/login', { method: 'POST', body: { email: 'roads@test.local', password: 'demo123' } })).payload;
  const water = (await request('/auth/login', { method: 'POST', body: { email: 'water@test.local', password: 'demo123' } })).payload;
  const admin = (await request('/auth/login', { method: 'POST', body: { email: 'admin@test.local', password: 'demo123' } })).payload;

  // Reject disguised binary disguised as PNG
  const fakeForm = new FormData();
  fakeForm.append('title', 'Disguised payload upload test');
  fakeForm.append('description', 'Testing that non-image content disguised as PNG is rejected.');
  fakeForm.append('category', 'Pothole');
  fakeForm.append('latitude', '12.9716');
  fakeForm.append('longitude', '77.5946');
  fakeForm.append('photo', new Blob([Buffer.from('<html><script>alert(1)</script></html>')], { type: 'image/png' }), 'evil.png');
  const fakeRes = await request('/issues', { method: 'POST', token: c1.token, body: fakeForm });
  assert.equal(fakeRes.status, 400);
  assert.equal(fakeRes.payload.error.code, 'INVALID_FILE');

  // AI analyze with valid PNG + transparent unavailable fallback
  const aiForm = new FormData();
  aiForm.append('description', 'Deep pothole near school crossing making traffic swerve.');
  aiForm.append('latitude', '12.9716');
  aiForm.append('longitude', '77.5946');
  aiForm.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'pothole.png');
  const aiRes = await request('/issues/analyze', { method: 'POST', token: c1.token, body: aiForm });
  assert.equal(aiRes.status, 200);
  assert.equal(aiRes.payload.analysis.aiAvailable, false);
  assert.equal(aiRes.payload.analysis.analysisMode, 'fallback');
  assert.equal(aiRes.payload.analysis.category, 'Pothole');
  assert.equal(aiRes.payload.analysis.severity, 'High');

  // Create valid issue with pre-computed AI metadata persisted
  const issueForm = new FormData();
  issueForm.append('title', 'Deep pothole outside Central bus stop');
  issueForm.append('description', 'Large pothole has formed next to the bus bay and vehicles are swerving.');
  issueForm.append('category', 'Pothole');
  issueForm.append('latitude', '12.9716');
  issueForm.append('longitude', '77.5946');
  issueForm.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'pothole.png');
  issueForm.append('aiStatus', 'completed');
  issueForm.append('aiSummary', 'Severe road crater outside Central bus stop causing traffic swerves.');
  issueForm.append('aiSeverity', 'High');
  issueForm.append('aiPriority', 'P2-High');
  issueForm.append('aiRecommendedAction', 'Dispatch Roads patching unit.');
  issueForm.append('aiReasoning', 'Located next to active bus bay.');
  issueForm.append('aiConfidence', '0.92');
  issueForm.append('aiProvider', 'gemini');
  issueForm.append('aiModel', 'gemini-2.5-flash');

  const created = await request('/issues', { method: 'POST', token: c1.token, body: issueForm });
  assert.equal(created.status, 201);
  const issueId = created.payload.issue.id;
  assert.equal(created.payload.issue.ward_name, 'Central Ward');
  assert.equal(created.payload.issue.department_name, 'Roads');
  assert.equal(created.payload.issue.ai_status, 'completed');
  assert.equal(created.payload.issue.ai_priority, 'P2-High');
  assert.equal(created.payload.issue.ai_confidence, 0.92);

  // Nearby duplicate hint within 100m & semantic endpoint check
  const nearby = await request('/issues/nearby?latitude=12.9717&longitude=77.5947&category=Pothole');
  assert.equal(nearby.status, 200);
  assert.ok(nearby.payload.issues.some(i => i.id === issueId));

  const similar = await request('/issues/similar', {
    method: 'POST',
    token: c2.token,
    body: {
      title: 'Broken asphalt near bus stop',
      description: 'Road crater near Central bus stop',
      category: 'Pothole',
      latitude: 12.9717,
      longitude: 77.5947
    }
  });
  assert.equal(similar.status, 200);
  assert.equal(similar.payload.mode, 'unavailable'); // no embedding API key set
  assert.ok(similar.payload.matches.some(m => m.id === issueId));

  // AI Chat RAG grounded lookup when AI provider is unconfigured
  const chatRes = await request('/ai/chat', {
    method: 'POST',
    token: c1.token,
    body: { message: `What is the status of #${issueId}?` }
  });
  assert.equal(chatRes.status, 200);
  assert.equal(chatRes.payload.aiAvailable, false);
  assert.ok(chatRes.payload.citedIssues.some(i => i.id === issueId));
  assert.match(chatRes.payload.reply, /Reported/);

  // Official insights role check & response
  const citizenInsightsAttempt = await request('/official/insights', { token: c1.token });
  assert.equal(citizenInsightsAttempt.status, 403);

  const officialInsights = await request('/official/insights', { token: roads.token });
  assert.equal(officialInsights.status, 200);
  assert.equal(officialInsights.payload.status, 'UNCONFIGURED');
  assert.equal(officialInsights.payload.errorCode, 'NOT_CONFIGURED');
  assert.ok(officialInsights.payload.metrics.byCategory.length > 0);

  // Upvote & comment by Citizen Two
  const up = await request(`/issues/${issueId}/upvote`, { method: 'POST', token: c2.token });
  assert.equal(up.status, 201);
  const dupUp = await request(`/issues/${issueId}/upvote`, { method: 'POST', token: c2.token });
  assert.equal(dupUp.status, 409);

  const comment = await request(`/issues/${issueId}/comments`, {
    method: 'POST',
    token: c2.token,
    body: { body: 'Confirmed, nearly damaged my front tire this morning.' }
  });
  assert.equal(comment.status, 201);

  // Monthly 5-vote cap enforcement
  const extraIds = [issueId];
  for (let i = 0; i < 5; i++) {
    const f = new FormData();
    f.append('title', `Extra civic issue #${i + 1} in Central Ward`);
    f.append('description', 'Detailed description of an open civic issue for vote limit verification.');
    f.append('category', 'Pothole');
    f.append('latitude', '12.9716');
    f.append('longitude', '77.5946');
    const r = await request('/issues', { method: 'POST', token: c1.token, body: f });
    assert.equal(r.status, 201);
    extraIds.push(r.payload.issue.id);
  }
  for (let i = 0; i < 5; i++) {
    const v = await request(`/issues/${extraIds[i]}/vote`, { method: 'POST', token: c2.token });
    assert.equal(v.status, 201);
  }
  const sixthVote = await request(`/issues/${extraIds[5]}/vote`, { method: 'POST', token: c2.token });
  assert.equal(sixthVote.status, 409);
  assert.equal(sixthVote.payload.error.code, 'VOTE_LIMIT_REACHED');

  // Role authorization checks
  const citizenStatusAttempt = await request(`/issues/${issueId}/status`, {
    method: 'PATCH',
    token: c1.token,
    body: { status: 'Acknowledged', note: 'Citizen should not be allowed.' }
  });
  assert.equal(citizenStatusAttempt.status, 403);

  const wrongDeptAttempt = await request(`/issues/${issueId}/status`, {
    method: 'PATCH',
    token: water.token,
    body: { status: 'Acknowledged', note: 'Water dept does not own Roads.' }
  });
  assert.equal(wrongDeptAttempt.status, 403);

  // Invalid transition check
  const skipTransition = await request(`/issues/${issueId}/status`, {
    method: 'PATCH',
    token: roads.token,
    body: { status: 'Resolved', note: 'Trying to skip directly to resolved.' }
  });
  assert.equal(skipTransition.status, 409);

  // Valid full lifecycle: Reported -> Acknowledged -> In Progress -> Resolved
  for (const nextStatus of ['Acknowledged', 'In Progress', 'Resolved']) {
    const fd = new FormData();
    fd.append('status', nextStatus);
    fd.append('note', `Department moved report to ${nextStatus}.`);
    if (nextStatus === 'Resolved') {
      fd.append('afterPhoto', new Blob([VALID_PNG], { type: 'image/png' }), 'after.png');
    }
    const upd = await request(`/issues/${issueId}/status`, { method: 'PATCH', token: roads.token, body: fd });
    assert.equal(upd.status, 200);
    assert.equal(upd.payload.issue.status, nextStatus);
  }

  // Notifications delivered to reporter and supporter
  const notifs = await request('/notifications', { token: c2.token });
  assert.equal(notifs.status, 200);
  assert.equal(notifs.payload.unread, 3);

  const readAll = await request('/notifications/read-all', { method: 'PATCH', token: c2.token });
  assert.equal(readAll.status, 200);
  const notifsAfter = await request('/notifications', { token: c2.token });
  assert.equal(notifsAfter.payload.unread, 0);

  // Citizen leaderboard points check
  const citizensLb = await request('/leaderboard/citizens');
  assert.equal(citizensLb.status, 200);
  const c1Row = citizensLb.payload.citizens.find(c => c.name === 'Citizen One');
  assert.equal(c1Row.points, 85);
  assert.equal(c1Row.reports, 6);

  // Admin department reassignment + catalog management
  const reassign = await request(`/admin/issues/${extraIds[1]}/assign`, {
    method: 'PATCH',
    token: admin.token,
    body: { departmentId: 3 }
  });
  assert.equal(reassign.status, 200);

  const newDept = await request('/admin/departments', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Parks', description: 'Parks and public greenery' }
  });
  assert.equal(newDept.status, 201);

  const lb = await request('/leaderboard?period=all');
  assert.equal(lb.status, 200);
  assert.ok(lb.payload.departments.length >= 6);
  assert.ok(lb.payload.wards.length === 8);
});

test('semantic duplicate detection via real vector embeddings matches non-overlapping wording', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaTestEmbeddingVerificationKey12345';
  const originalFetch = globalThis.fetch;

  const realFetch = globalThis.fetch;
  // Give open issue ("Extra civic issue #1 in Central Ward") and query nearly identical semantic vectors despite totally different wording
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
    const bodyText = String(init?.body || '');
    let vec = [0.1, 0.9, 0.0];
    if (bodyText.includes('Extra civic issue #1 in Central Ward') || bodyText.includes('Cratered roadway forcing buses to swerve')) {
      vec = [0.98, 0.15, 0.05];
    }
    return new Response(JSON.stringify({ embeddings: [{ values: vec }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    const c2 = (await request('/auth/login', { method: 'POST', body: { email: 'citizen2@test.local', password: 'password123' } })).payload;
    const sim = await request('/issues/similar', {
      method: 'POST',
      token: c2.token,
      body: {
        title: 'Cratered roadway forcing buses to swerve',
        description: 'Asphalt collapsed near the transit shelter creating a hazard for commuters.'
      }
    });
    assert.equal(sim.status, 200);
    assert.equal(sim.payload.mode, 'embedding');
    assert.equal(sim.payload.provider, 'gemini');
    assert.ok(sim.payload.matches.length > 0);
    assert.ok(sim.payload.matches[0].similarityPercent >= 95);
    assert.equal(sim.payload.matches[0].matchType, 'semantic');
  } finally {
    resetAiRuntimeHealth();
    globalThis.fetch = realFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});

test('AI chat RAG grounding, official insights caching, and on-demand issue enrichment with active LLM', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaTestLiveRouteVerificationKey12345';
  const realFetch = globalThis.fetch;

  let generateCalls = 0;
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith('http://127.0.0.1')) return realFetch(url, init);
    if (urlStr.includes('embedContent') || urlStr.includes('batchEmbedContents')) {
      return new Response(JSON.stringify({ embeddings: [{ values: [0.5, 0.5, 0.5] }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    generateCalls += 1;
    const bodyText = String(init?.body || '');
    if (bodyText.includes('CivicGaps Municipal Operations Analyst')) {
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                headline: 'Pothole backlog concentrated in Central Ward',
                recurringPatterns: [{
                  pattern: 'Repeated pothole reports near Central transit stops',
                  affectedArea: 'Central Ward',
                  severity: 'High',
                  evidenceCount: 5,
                  recommendation: 'Schedule preventive asphalt patching along the bus corridor.'
                }],
                departmentRecommendations: [{
                  department: 'Roads',
                  action: 'Prioritize open bus-bay pothole repairs.',
                  rationale: 'High commuter concentration and overdue backlog.'
                }],
                slaRiskSummary: 'Multiple open road reports require prompt inspection.',
                confidence: 0.88
              })
            }]
          }
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (bodyText.includes('CivicGaps AI Civic Assistant')) {
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                reply: 'Report #1 is currently Resolved by the Roads department.',
                citedIssueIds: [1, 999999],
                suggestedFollowUps: ['Show open reports in Central Ward']
              })
            }]
          }
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              category: 'Pothole',
              department: 'Roads',
              severity: 'Medium',
              priority: 'P3-Standard',
              title: 'Road defect in Central Ward',
              summary: 'Citizen reported an open road defect needing inspection.',
              description: 'Citizen reported a road surface defect in Central Ward requiring municipal inspection.',
              extractedLocation: 'Central Ward',
              recommendedAction: 'Send Roads inspector to evaluate asphalt repair.',
              reasoning: 'Standard road surface maintenance request.',
              confidence: 0.85,
              similarIssueIds: []
            })
          }]
        }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    resetAiRuntimeHealth();
    // Before probing, /api/ai/status reports CONFIGURED (not falsely AVAILABLE)
    const preProbe = await request('/ai/status');
    assert.equal(preProbe.status, 200);
    assert.equal(preProbe.payload.ai.status, 'CONFIGURED');
    assert.equal(preProbe.payload.ai.verified, false);

    // Live probe verifies real connectivity -> AVAILABLE
    const postProbe = await request('/ai/status?probe=true&force=true');
    assert.equal(postProbe.status, 200);
    assert.equal(postProbe.payload.ai.status, 'AVAILABLE');
    assert.equal(postProbe.payload.ai.verified, true);

    const c1 = (await request('/auth/login', { method: 'POST', body: { email: 'citizen1@test.local', password: 'password123' } })).payload;
    const roads = (await request('/auth/login', { method: 'POST', body: { email: 'roads@test.local', password: 'demo123' } })).payload;

    // Grounded RAG chat strips hallucinated ID 999999 and preserves verified ID 1
    const chat = await request('/ai/chat', {
      method: 'POST',
      token: c1.token,
      body: { message: 'Tell me about report #1' }
    });
    assert.equal(chat.status, 200);
    assert.equal(chat.payload.aiAvailable, true);
    assert.equal(chat.payload.provider, 'gemini');
    assert.deepEqual(chat.payload.citedIssues.map(i => i.id), [1]);

    // Official insights generates and caches in SQLite
    const insights1 = await request('/official/insights', { token: roads.token });
    assert.equal(insights1.status, 200);
    assert.equal(insights1.payload.aiAvailable, true);
    assert.equal(insights1.payload.cached, false);
    assert.match(insights1.payload.insights.headline, /Central Ward/);

    const callsBeforeCache = generateCalls;
    const insights2 = await request('/official/insights', { token: roads.token });
    assert.equal(insights2.status, 200);
    assert.equal(insights2.payload.cached, true);
    assert.equal(generateCalls, callsBeforeCache);

    // On-demand enrichment of issue #2
    const enrich = await request('/issues/2/enrich', { method: 'POST', token: roads.token });
    assert.equal(enrich.status, 200);
    assert.equal(enrich.payload.issue.ai_status, 'completed');
    assert.equal(enrich.payload.issue.ai_provider, 'gemini');
  } finally {
    resetAiRuntimeHealth();
    globalThis.fetch = realFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});

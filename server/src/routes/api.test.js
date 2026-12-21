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
delete process.env.GEMINI_API_KEY;

const { app } = await import('../app.js');
const { db } = await import('../db/index.js');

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

test('health endpoint and meta catalog return initialized data', async () => {
  const health = await request('/health');
  assert.equal(health.status, 200);
  assert.equal(health.payload.ok, true);

  const meta = await request('/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.payload.departments.length, 5);
  assert.equal(meta.payload.wards.length, 8);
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

test('issue reporting, upload validation, nearby check, AI fallback, upvotes, monthly votes, and workflow', async () => {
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

  // AI analyze with valid PNG + fallback
  const aiForm = new FormData();
  aiForm.append('description', 'Deep pothole near school crossing making traffic swerve.');
  aiForm.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'pothole.png');
  const aiRes = await request('/issues/analyze', { method: 'POST', token: c1.token, body: aiForm });
  assert.equal(aiRes.status, 200);
  assert.equal(aiRes.payload.analysis.analysisMode, 'rule-based');
  assert.equal(aiRes.payload.analysis.category, 'Pothole');
  assert.equal(aiRes.payload.analysis.severity, 'High');

  // Create valid issue with PNG
  const issueForm = new FormData();
  issueForm.append('title', 'Deep pothole outside Central bus stop');
  issueForm.append('description', 'Large pothole has formed next to the bus bay and vehicles are swerving.');
  issueForm.append('category', 'Pothole');
  issueForm.append('latitude', '12.9716');
  issueForm.append('longitude', '77.5946');
  issueForm.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'pothole.png');
  const created = await request('/issues', { method: 'POST', token: c1.token, body: issueForm });
  assert.equal(created.status, 201);
  const issueId = created.payload.issue.id;
  assert.equal(created.payload.issue.ward_name, 'Central Ward');
  assert.equal(created.payload.issue.department_name, 'Roads');
  assert.ok(created.payload.issue.photo_path.endsWith('.png'));

  // Nearby duplicate hint within 100m
  const nearby = await request('/issues/nearby?latitude=12.9717&longitude=77.5947&category=Pothole');
  assert.equal(nearby.status, 200);
  assert.ok(nearby.payload.issues.some(i => i.id === issueId));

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

  // Invalid transition check (Reported -> Resolved skipped intermediate states)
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

  // Citizen leaderboard points check (c1: 6 reports * 10 + 1 resolved * 25 = 85 pts; no join multiplication)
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

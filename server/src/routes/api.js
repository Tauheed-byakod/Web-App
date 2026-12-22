import { Router } from 'express';
import bcrypt from 'bcrypt';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import multer from 'multer';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db, uploadDir } from '../db/index.js';
import { allow, authenticate, optionalAuthenticate, signToken } from '../middleware/auth.js';
import { fail } from '../middleware/errors.js';
import { award, CIVIC_CATEGORIES, departmentForCategory, hoursBetween, issueMetrics, nearestWard, SLA_HOURS, statusNotification } from '../services/civic.js';
import { analyzeCivicIssue, enqueueIssueEnrichment } from '../services/aiAnalysis.js';
import { runCivicChat } from '../services/ai/chatService.js';
import { ensureIssueEmbedding, findSemanticDuplicates } from '../services/ai/embeddings.js';
import { generateAdminInsights } from '../services/ai/insightsService.js';
import { getActiveAiConfig, probeAiProvider } from '../services/ai/providers/providerFactory.js';

export const router = Router();
const categories = CIVIC_CATEGORIES;
const statuses = ['Reported', 'Acknowledged', 'In Progress', 'Resolved', 'Rejected'];
const transitions = {
  Reported: ['Acknowledged', 'Rejected'],
  Acknowledged: ['In Progress', 'Rejected'],
  'In Progress': ['Resolved', 'Rejected']
};
const positiveId = value => z.coerce.number().int().positive().parse(value);

const MIME_EXTENSIONS = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp']
};
const acceptedImageTypes = Object.keys(MIME_EXTENSIONS);

function hasValidImageHeader(header, mimeType) {
  if (!header || header.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47
      && header[4] === 0x0d && header[5] === 0x0a && header[6] === 0x1a && header[7] === 0x0a;
  }
  if (mimeType === 'image/webp') {
    return header.subarray(0, 4).toString('ascii') === 'RIFF'
      && header.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function assertValidUploadedImage(file) {
  if (!file) return;
  let header;
  if (file.buffer) {
    header = file.buffer.subarray(0, 12);
  } else if (file.path) {
    const fd = fs.openSync(file.path, 'r');
    try {
      header = Buffer.alloc(12);
      const bytesRead = fs.readSync(fd, header, 0, 12, 0);
      header = header.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  }
  if (!hasValidImageHeader(header, file.mimetype)) {
    throw fail(400, 'INVALID_FILE', 'The uploaded file is not a valid JPEG, PNG, or WebP image.');
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const fallbackExt = MIME_EXTENSIONS[file.mimetype]?.[0] || '.bin';
    const rawExt = path.extname(file.originalname).toLowerCase();
    const ext = MIME_EXTENSIONS[file.mimetype]?.includes(rawExt) ? rawExt : fallbackExt;
    cb(null, `${randomUUID()}${ext}`);
  }
});

const imageFileFilter = (_req, file, cb) => {
  if (!acceptedImageTypes.includes(file.mimetype)) {
    return cb(fail(400, 'INVALID_FILE', 'Upload a JPEG, PNG, or WebP image.'));
  }
  const ext = path.extname(file.originalname).toLowerCase();
  if (ext && !MIME_EXTENSIONS[file.mimetype].includes(ext)) {
    return cb(fail(400, 'INVALID_FILE', 'File extension does not match the image type.'));
  }
  cb(null, true);
};

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: imageFileFilter
});
const analysisUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: imageFileFilter
});

const isTestEnv = () => process.env.NODE_ENV === 'test';
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: isTestEnv,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please wait a few minutes.' } }
});
const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: isTestEnv,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many AI requests. Please wait a moment.' } }
});

const parse = (schema, value) => schema.parse(value);
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');
const currentMonth = () => new Date().toISOString().slice(0, 7);
const userById = (id) => db.prepare('SELECT id,name,email,role,department_id,created_at FROM users WHERE id=?').get(id);

const issueSelect = `
  SELECT i.*, u.name AS reporter_name, d.name AS department_name, w.name AS ward_name,
    (SELECT COUNT(*) FROM upvotes v WHERE v.issue_id=i.id) AS upvotes,
    (SELECT COUNT(*) FROM monthly_votes mv WHERE mv.issue_id=i.id AND mv.month=?) AS month_votes,
    (SELECT COUNT(*) FROM comments c WHERE c.issue_id=i.id) AS comment_count
  FROM issues i JOIN users u ON u.id=i.reporter_id
  LEFT JOIN departments d ON d.id=i.department_id LEFT JOIN wards w ON w.id=i.ward_id
`;

const loadIssueWithMetrics = (id, month = currentMonth()) => {
  const row = db.prepare(`${issueSelect} WHERE i.id=?`).get(month, id);
  return row ? { ...row, ...issueMetrics(row) } : null;
};

router.post('/auth/register', authLimiter, (req, res) => {
  const input = parse(z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().email().max(160),
    password: z.string().min(6).max(100)
  }), req.body);
  const existing = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(input.email);
  if (existing) throw fail(409, 'EMAIL_IN_USE', 'An account with that email already exists.');
  const nowIso = new Date().toISOString();
  const info = db.prepare("INSERT INTO users (name,email,password_hash,role,created_at) VALUES (?,?,?,'citizen',?)")
    .run(input.name, input.email.toLowerCase(), bcrypt.hashSync(input.password, 10), nowIso);
  const user = userById(info.lastInsertRowid);
  res.status(201).json({ user, token: signToken(user) });
});

router.post('/auth/login', authLimiter, (req, res) => {
  const input = parse(z.object({ email: z.string().trim().email(), password: z.string().min(1) }), req.body);
  const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(input.email);
  if (!user || !bcrypt.compareSync(input.password, user.password_hash)) {
    throw fail(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }
  res.json({ user: userById(user.id), token: signToken(user) });
});

router.get('/auth/me', authenticate, (req, res) => res.json({ user: userById(req.auth.id) }));

router.get('/meta', (_req, res) => res.json({
  categories,
  statuses,
  slaHours: SLA_HOURS,
  wards: db.prepare('SELECT * FROM wards ORDER BY id').all(),
  departments: db.prepare('SELECT * FROM departments ORDER BY id').all()
}));

router.get('/ai/status', async (req, res, next) => {
  try {
    const verify = req.query.probe === 'true' || req.query.verify === 'true';
    const force = req.query.force === 'true';
    const ai = verify ? await probeAiProvider({ force }) : getActiveAiConfig();
    res.json({ ai });
  } catch (error) {
    next(error);
  }
});

router.post('/ai/chat', aiLimiter, optionalAuthenticate, async (req, res, next) => {
  try {
    const input = parse(z.object({
      message: z.string().trim().min(2).max(1000),
      history: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(1500)
      })).max(10).optional().default([])
    }), req.body);

    const response = await runCivicChat({
      message: input.message,
      history: input.history,
      user: req.auth || null
    });
    res.json(response);
  } catch (error) {
    next(error);
  }
});

const SORT_CLAUSES = {
  newest: 'i.created_at DESC',
  oldest: 'i.created_at ASC',
  upvotes: 'upvotes DESC, i.created_at DESC',
  votes: 'month_votes DESC, i.priority_score DESC, i.created_at DESC'
};

router.get('/issues', optionalAuthenticate, (req, res) => {
  const filters = parse(z.object({
    category: z.enum(categories).optional(),
    status: z.enum(statuses).optional(),
    wardId: z.coerce.number().int().positive().optional(),
    departmentId: z.coerce.number().int().positive().optional(),
    q: z.string().max(120).optional(),
    mine: z.enum(['true', 'false']).optional(),
    overdue: z.enum(['true', 'false']).optional(),
    sort: z.enum(['newest', 'oldest', 'upvotes', 'votes']).default('newest'),
    limit: z.coerce.number().int().min(1).max(300).default(150)
  }), req.query);
  const clauses = [];
  const args = [currentMonth()];
  if (filters.category) { clauses.push('i.category=?'); args.push(filters.category); }
  if (filters.status) { clauses.push('i.status=?'); args.push(filters.status); }
  if (filters.wardId) { clauses.push('i.ward_id=?'); args.push(filters.wardId); }
  if (filters.departmentId) { clauses.push('i.department_id=?'); args.push(filters.departmentId); }
  if (filters.q?.trim()) {
    const term = `%${escapeLike(filters.q.trim())}%`;
    clauses.push("(i.title LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\')");
    args.push(term, term);
  }
  if (filters.mine === 'true') {
    if (!req.auth) throw fail(401, 'AUTH_REQUIRED', 'Sign in to view your reports.');
    clauses.push('i.reporter_id=?');
    args.push(req.auth.id);
  }
  const orderBy = SORT_CLAUSES[filters.sort] || SORT_CLAUSES.newest;
  const rows = db.prepare(`${issueSelect} ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY ${orderBy} LIMIT ?`)
    .all(...args, filters.limit);
  const issues = rows.map(issue => ({ ...issue, ...issueMetrics(issue) }))
    .filter(issue => filters.overdue !== 'true' || issue.slaState === 'overdue');
  res.json({ issues });
});

router.get('/issues/nearby', (req, res) => {
  const input = parse(z.object({
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    category: z.enum(categories)
  }), req.query);
  const candidates = db.prepare(`SELECT id,title,status,latitude,longitude,created_at FROM issues
    WHERE category=? AND status NOT IN ('Resolved','Rejected')`).all(input.category);
  const nearby = candidates.map(issue => {
    const r = Math.PI / 180;
    const dLat = (issue.latitude - input.latitude) * r;
    const dLon = (issue.longitude - input.longitude) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(input.latitude * r) * Math.cos(issue.latitude * r) * Math.sin(dLon / 2) ** 2;
    return { ...issue, distanceMeters: Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))) };
  }).filter(issue => issue.distanceMeters <= 100).sort((a, b) => a.distanceMeters - b.distanceMeters);
  res.json({ issues: nearby });
});

router.post('/issues/similar', aiLimiter, authenticate, async (req, res, next) => {
  try {
    const input = parse(z.object({
      title: z.string().trim().max(120).optional().default(''),
      description: z.string().trim().max(2000).optional().default(''),
      category: z.enum(categories).optional(),
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional()
    }), req.body);

    const result = await findSemanticDuplicates({
      title: input.title,
      description: input.description,
      category: input.category,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      limit: 5,
      minSimilarity: 0.58
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/issues/analyze', aiLimiter, authenticate, allow('citizen'), analysisUpload.single('photo'), async (req, res, next) => {
  try {
    assertValidUploadedImage(req.file);
    const input = parse(z.object({
      description: z.string().trim().max(2000).optional().default(''),
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional()
    }), req.body);
    if (!input.description && !req.file) {
      throw fail(400, 'ANALYSIS_INPUT_REQUIRED', 'Add a description or issue photo to analyze.');
    }
    const analysis = await analyzeCivicIssue({
      description: input.description,
      image: req.file ? { buffer: req.file.buffer, mimeType: req.file.mimetype } : null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null
    });
    res.json({ analysis });
  } catch (error) {
    next(error);
  }
});

router.post('/issues', authenticate, allow('citizen'), upload.single('photo'), (req, res) => {
  assertValidUploadedImage(req.file);
  const input = parse(z.object({
    title: z.string().trim().min(5).max(120),
    description: z.string().trim().min(15).max(2000),
    category: z.enum(categories),
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    aiSummary: z.string().trim().max(300).optional(),
    aiSeverity: z.enum(['Low', 'Medium', 'High', 'Critical']).optional(),
    aiPriority: z.enum(['P1-Urgent', 'P2-High', 'P3-Standard', 'P4-Low']).optional(),
    aiRecommendedAction: z.string().trim().max(400).optional(),
    aiReasoning: z.string().trim().max(500).optional(),
    aiConfidence: z.coerce.number().min(0).max(1).optional(),
    aiProvider: z.string().trim().max(40).optional(),
    aiModel: z.string().trim().max(80).optional(),
    aiStatus: z.enum(['completed', 'fallback', 'none']).optional()
  }), req.body);

  const ward = nearestWard(input.latitude, input.longitude);
  const department = departmentForCategory(input.category);
  const nowIso = new Date().toISOString();
  const hasAiEnrichment = input.aiStatus === 'completed' && input.aiSummary;

  const tx = db.transaction(() => {
    const created = db.prepare(`
      INSERT INTO issues (
        reporter_id, title, description, category, photo_path, latitude, longitude,
        department_id, ward_id,
        ai_summary, ai_severity, ai_priority, ai_recommended_action, ai_reasoning,
        ai_confidence, ai_provider, ai_model, ai_status, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      req.auth.id,
      input.title,
      input.description,
      input.category,
      req.file ? `/uploads/${req.file.filename}` : null,
      input.latitude,
      input.longitude,
      department?.id || null,
      ward?.id || null,
      hasAiEnrichment ? input.aiSummary : null,
      hasAiEnrichment ? (input.aiSeverity || null) : null,
      hasAiEnrichment ? (input.aiPriority || null) : null,
      hasAiEnrichment ? (input.aiRecommendedAction || null) : null,
      hasAiEnrichment ? (input.aiReasoning || null) : null,
      hasAiEnrichment ? (input.aiConfidence ?? null) : null,
      hasAiEnrichment ? (input.aiProvider || null) : null,
      hasAiEnrichment ? (input.aiModel || null) : null,
      hasAiEnrichment ? 'completed' : 'pending',
      nowIso
    );
    const issueId = Number(created.lastInsertRowid);
    db.prepare('INSERT INTO issue_events (issue_id,actor_id,new_status,note,created_at) VALUES (?,?,?,?,?)')
      .run(issueId, req.auth.id, 'Reported', 'Report submitted by a resident', nowIso);
    award(req.auth.id, issueId, 'report', 10);
    return issueId;
  });

  const id = tx();
  if (!hasAiEnrichment) {
    enqueueIssueEnrichment(id);
  } else {
    const createdIssue = db.prepare('SELECT i.*, w.name AS ward_name FROM issues i LEFT JOIN wards w ON w.id = i.ward_id WHERE i.id = ?').get(id);
    setImmediate(() => ensureIssueEmbedding(createdIssue).catch(() => {}));
  }
  res.status(201).json({ issue: loadIssueWithMetrics(id) });
});

router.post('/issues/:id/enrich', aiLimiter, authenticate, allow('official', 'admin'), async (req, res, next) => {
  try {
    const id = positiveId(req.params.id);
    const issue = db.prepare('SELECT * FROM issues WHERE id = ?').get(id);
    if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');

    const result = await analyzeCivicIssue({
      description: `${issue.title}. ${issue.description}`,
      latitude: issue.latitude,
      longitude: issue.longitude
    });

    if (result.aiAvailable) {
      db.prepare(`
        UPDATE issues
        SET ai_summary = ?, ai_severity = ?, ai_priority = ?, ai_recommended_action = ?,
            ai_reasoning = ?, ai_confidence = ?, ai_provider = ?, ai_model = ?, ai_status = 'completed'
        WHERE id = ?
      `).run(
        result.summary,
        result.severity,
        result.priority,
        result.recommendedAction,
        result.reasoning,
        result.confidence,
        result.provider,
        result.model,
        id
      );
    }

    res.json({ issue: loadIssueWithMetrics(id), analysis: result });
  } catch (error) {
    next(error);
  }
});

router.get('/issues/:id', optionalAuthenticate, (req, res) => {
  const id = positiveId(req.params.id);
  const month = currentMonth();
  const issue = loadIssueWithMetrics(id, month);
  if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');
  const events = db.prepare(`SELECT e.*,u.name AS actor_name FROM issue_events e
    LEFT JOIN users u ON u.id=e.actor_id WHERE issue_id=? ORDER BY created_at`).all(id);
  const comments = db.prepare(`SELECT c.*,u.name AS user_name,u.role FROM comments c JOIN users u ON u.id=c.user_id
    WHERE issue_id=? ORDER BY c.created_at`).all(id);
  const viewerUpvoted = req.auth ? Boolean(db.prepare('SELECT 1 FROM upvotes WHERE user_id=? AND issue_id=?').get(req.auth.id, id)) : false;
  const viewerVoted = req.auth ? Boolean(db.prepare('SELECT 1 FROM monthly_votes WHERE user_id=? AND issue_id=? AND month=?').get(req.auth.id, id, month)) : false;
  res.json({ issue: { ...issue, viewerUpvoted, viewerVoted }, events, comments });
});

router.post('/issues/:id/upvote', authenticate, allow('citizen'), (req, res) => {
  const id = positiveId(req.params.id);
  const issue = db.prepare('SELECT id,status FROM issues WHERE id=?').get(id);
  if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');
  if (issue.status === 'Resolved' || issue.status === 'Rejected') throw fail(409, 'ISSUE_CLOSED', 'This report is closed.');
  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT 1 FROM upvotes WHERE user_id=? AND issue_id=?').get(req.auth.id, id);
    if (existing) throw fail(409, 'ALREADY_UPVOTED', 'You have already supported this report.');
    db.prepare('INSERT INTO upvotes (user_id,issue_id,created_at) VALUES (?,?,?)').run(req.auth.id, id, new Date().toISOString());
    db.prepare('UPDATE issues SET priority_score=priority_score+1 WHERE id=?').run(id);
    award(req.auth.id, id, 'upvote', 1);
  });
  tx();
  res.status(201).json({ ok: true });
});

router.post('/issues/:id/vote', authenticate, allow('citizen'), (req, res) => {
  const id = positiveId(req.params.id);
  const month = currentMonth();
  const issue = db.prepare('SELECT id,status FROM issues WHERE id=?').get(id);
  if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');
  if (issue.status === 'Resolved' || issue.status === 'Rejected') throw fail(409, 'ISSUE_CLOSED', 'Only open reports can receive priority votes.');
  const tx = db.transaction(() => {
    const count = db.prepare('SELECT COUNT(*) AS count FROM monthly_votes WHERE user_id=? AND month=?').get(req.auth.id, month).count;
    if (count >= 5) throw fail(409, 'VOTE_LIMIT_REACHED', 'You have used all 5 priority votes for this month.');
    const existing = db.prepare('SELECT 1 FROM monthly_votes WHERE user_id=? AND issue_id=? AND month=?').get(req.auth.id, id, month);
    if (existing) throw fail(409, 'ALREADY_VOTED', 'You already voted for this report this month.');
    db.prepare('INSERT INTO monthly_votes (user_id,issue_id,month,created_at) VALUES (?,?,?,?)').run(req.auth.id, id, month, new Date().toISOString());
    award(req.auth.id, id, 'vote', 2, month);
  });
  tx();
  res.status(201).json({ ok: true });
});

router.post('/issues/:id/comments', authenticate, (req, res) => {
  const id = positiveId(req.params.id);
  const input = parse(z.object({ body: z.string().trim().min(2).max(1000) }), req.body);
  if (!db.prepare('SELECT id FROM issues WHERE id=?').get(id)) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');
  const result = db.prepare('INSERT INTO comments (issue_id,user_id,body,created_at) VALUES (?,?,?,?)')
    .run(id, req.auth.id, input.body, new Date().toISOString());
  res.status(201).json({ comment: db.prepare(`SELECT c.*,u.name AS user_name,u.role FROM comments c JOIN users u ON u.id=c.user_id WHERE c.id=?`).get(result.lastInsertRowid) });
});

router.patch('/issues/:id/status', authenticate, allow('official', 'admin'), upload.single('afterPhoto'), (req, res) => {
  assertValidUploadedImage(req.file);
  const input = parse(z.object({
    status: z.enum(statuses),
    note: z.string().trim().min(5).max(500)
  }), req.body);
  const issueId = positiveId(req.params.id);
  const issue = db.prepare('SELECT * FROM issues WHERE id=?').get(issueId);
  if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');
  if (req.auth.role === 'official') {
    if (!req.auth.department_id || req.auth.department_id !== issue.department_id) {
      throw fail(403, 'ISSUE_NOT_ASSIGNED', 'This report is assigned to another department.');
    }
  }
  if (['Resolved', 'Rejected'].includes(issue.status)) throw fail(409, 'ISSUE_CLOSED', 'Closed reports cannot be changed.');
  if (!transitions[issue.status]?.includes(input.status)) {
    throw fail(409, 'INVALID_TRANSITION', `Move this report from ${issue.status} to ${transitions[issue.status]?.join(' or ') || 'a valid next status'}.`);
  }
  const nowIso = new Date().toISOString();
  const ackAt = input.status === 'Acknowledged' && !issue.acknowledged_at ? nowIso : issue.acknowledged_at;
  const resolvedAt = input.status === 'Resolved' ? nowIso : issue.resolved_at;
  const tx = db.transaction(() => {
    db.prepare('UPDATE issues SET status=?,acknowledged_at=?,resolved_at=?,after_photo_path=COALESCE(?,after_photo_path) WHERE id=?')
      .run(input.status, ackAt, resolvedAt, req.file ? `/uploads/${req.file.filename}` : null, issueId);
    db.prepare('INSERT INTO issue_events (issue_id,actor_id,old_status,new_status,note,created_at) VALUES (?,?,?,?,?,?)')
      .run(issueId, req.auth.id, issue.status, input.status, input.note, nowIso);
    if (input.status === 'Resolved') award(issue.reporter_id, issueId, 'resolved', 25);
  });
  tx();
  statusNotification(issue, input.status, req.app.get('io'));
  res.json({ issue: loadIssueWithMetrics(issueId) });
});

router.get('/priorities', optionalAuthenticate, (req, res) => {
  const month = currentMonth();
  const issues = db.prepare(`${issueSelect}
    WHERE i.status NOT IN ('Resolved','Rejected') ORDER BY month_votes DESC, i.priority_score DESC, i.created_at ASC LIMIT 10`)
    .all(month).map(issue => ({
      ...issue,
      ...issueMetrics(issue),
      viewerVoted: req.auth ? Boolean(db.prepare('SELECT 1 FROM monthly_votes WHERE user_id=? AND issue_id=? AND month=?').get(req.auth.id, issue.id, month)) : false
    }));
  res.json({
    issues,
    month,
    votesUsed: req.auth ? db.prepare('SELECT COUNT(*) AS count FROM monthly_votes WHERE user_id=? AND month=?').get(req.auth.id, month).count : null
  });
});

router.get('/notifications', authenticate, (req, res) => {
  const notifications = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30').all(req.auth.id);
  const unread = db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND is_read=0').get(req.auth.id).count;
  res.json({ notifications, unread });
});

router.patch('/notifications/read-all', authenticate, (req, res) => {
  db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(req.auth.id);
  res.json({ ok: true });
});

router.patch('/notifications/:id/read', authenticate, (req, res) => {
  const id = positiveId(req.params.id);
  const result = db.prepare('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?').run(id, req.auth.id);
  if (!result.changes) throw fail(404, 'NOTIFICATION_NOT_FOUND', 'That notification could not be found.');
  res.json({ ok: true });
});

router.get('/stats', (_req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS count FROM issues').get().count;
  const resolved = db.prepare("SELECT COUNT(*) AS count FROM issues WHERE status='Resolved'").get().count;
  const acks = db.prepare('SELECT created_at,acknowledged_at FROM issues WHERE acknowledged_at IS NOT NULL').all();
  const avg = acks.length ? acks.reduce((sum, row) => sum + hoursBetween(row.created_at, row.acknowledged_at), 0) / acks.length : 0;
  res.json({
    reported: total,
    resolved,
    responseHours: avg,
    wards: db.prepare('SELECT COUNT(*) AS count FROM wards').get().count
  });
});

router.get('/leaderboard', (req, res) => {
  const period = parse(z.enum(['month', 'quarter', 'all']).default('all'), req.query.period);
  const from = period === 'month'
    ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()
    : period === 'quarter'
      ? new Date(Date.now() - 90 * 86400000).toISOString()
      : '1970-01-01T00:00:00.000Z';
  const aggregate = (kind) => {
    const isDept = kind === 'departments';
    const table = isDept ? 'departments' : 'wards';
    const join = isDept ? 'i.department_id=e.id' : 'i.ward_id=e.id';
    return db.prepare(`SELECT e.id,e.name,COUNT(i.id) AS total,
      SUM(CASE WHEN i.status='Resolved' THEN 1 ELSE 0 END) AS resolved,
      SUM(CASE WHEN i.status NOT IN ('Resolved','Rejected') THEN 1 ELSE 0 END) AS open_count,
      SUM(CASE WHEN i.status NOT IN ('Resolved','Rejected') AND (julianday('now')-julianday(i.created_at))*24 >
        CASE i.category WHEN 'Water Leak' THEN 24 WHEN 'Garbage' THEN 48 WHEN 'Drainage' THEN 48 WHEN 'Pothole' THEN 72 ELSE 120 END
        THEN 1 ELSE 0 END) AS overdue,
      AVG(CASE WHEN i.acknowledged_at IS NOT NULL THEN (julianday(i.acknowledged_at)-julianday(i.created_at))*24 END) AS avg_response,
      AVG(CASE WHEN i.resolved_at IS NOT NULL THEN (julianday(i.resolved_at)-julianday(i.created_at))*24 END) AS avg_resolution
      FROM ${table} e LEFT JOIN issues i ON ${join} AND julianday(i.created_at)>=julianday(?) GROUP BY e.id ORDER BY e.id`).all(from)
      .map(row => {
        const resolutionRate = row.total ? (row.resolved || 0) / row.total * 100 : 0;
        const responseScore = row.avg_response == null ? 50 : Math.max(0, 100 - row.avg_response / 2);
        const resolveScore = row.avg_resolution == null ? 50 : Math.max(0, 100 - row.avg_resolution / 12);
        const overdueRate = row.total ? (row.overdue || 0) / row.total : 0;
        const accountabilityScore = Math.round(Math.max(0, Math.min(100,
          responseScore * 0.25 + resolveScore * 0.25 + resolutionRate * 0.4 + (1 - overdueRate) * 100 * 0.1)));
        return {
          ...row,
          open: row.open_count || 0,
          resolution_rate: Math.round(resolutionRate),
          avg_response: Math.round(row.avg_response || 0),
          avg_resolution: Math.round(row.avg_resolution || 0),
          overdue: row.overdue || 0,
          accountability_score: accountabilityScore
        };
      }).sort((a, b) => b.accountability_score - a.accountability_score);
  };
  const departments = aggregate('departments');
  const wards = aggregate('wards');
  const trend = db.prepare(`SELECT strftime('%Y-%m',created_at) AS month, COUNT(*) AS reported,
    SUM(CASE WHEN status='Resolved' THEN 1 ELSE 0 END) AS resolved
    FROM issues WHERE julianday(created_at)>=julianday('now','-6 months') GROUP BY month ORDER BY month`).all();
  res.json({ departments, wards, trend, period });
});

router.get('/leaderboard/citizens', (_req, res) => {
  const citizens = db.prepare(`
    SELECT u.id, u.name,
      COALESCE((SELECT SUM(p.points) FROM point_ledger p WHERE p.user_id = u.id), 0) AS points,
      (SELECT COUNT(*) FROM issues i WHERE i.reporter_id = u.id) AS reports
    FROM users u
    WHERE u.role = 'citizen'
    ORDER BY points DESC, reports DESC, u.id ASC
    LIMIT 10
  `).all();
  res.json({ citizens });
});

router.get('/profile', authenticate, (req, res) => {
  const user = userById(req.auth.id);
  const points = db.prepare('SELECT COALESCE(SUM(points),0) AS points FROM point_ledger WHERE user_id=?').get(user.id).points;
  const reports = db.prepare('SELECT COUNT(*) AS count FROM issues WHERE reporter_id=?').get(user.id).count;
  const resolved = db.prepare("SELECT COUNT(*) AS count FROM issues WHERE reporter_id=? AND status='Resolved'").get(user.id).count;
  const badges = points >= 100 ? ['City Guardian', 'Neighbourhood Hero', 'Active Citizen', 'Newcomer']
    : points >= 50 ? ['Neighbourhood Hero', 'Active Citizen', 'Newcomer']
      : points >= 20 ? ['Active Citizen', 'Newcomer'] : ['Newcomer'];
  res.json({ user, points, reports, resolved, badges });
});

router.get('/official/insights', aiLimiter, authenticate, allow('official', 'admin'), async (req, res, next) => {
  try {
    const query = parse(z.object({
      departmentId: z.coerce.number().int().positive().optional(),
      refresh: z.enum(['true', 'false']).optional()
    }), req.query);
    const deptId = req.auth.role === 'admin' ? (query.departmentId || null) : req.auth.department_id;
    const result = await generateAdminInsights({
      departmentId: deptId,
      forceRefresh: query.refresh === 'true'
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get('/official/queue', authenticate, allow('official', 'admin'), (req, res) => {
  const query = parse(z.object({
    departmentId: z.coerce.number().int().positive().optional(),
    status: z.enum(['open', 'all', ...statuses]).default('open'),
    category: z.enum(categories).optional(),
    q: z.string().max(120).optional()
  }), req.query);
  const deptId = req.auth.role === 'admin' ? (query.departmentId || null) : req.auth.department_id;
  const clauses = [];
  const args = [currentMonth()];
  if (query.status === 'open') {
    clauses.push("i.status NOT IN ('Resolved','Rejected')");
  } else if (query.status !== 'all') {
    clauses.push('i.status=?');
    args.push(query.status);
  }
  if (deptId) {
    clauses.push('i.department_id=?');
    args.push(deptId);
  }
  if (query.category) {
    clauses.push('i.category=?');
    args.push(query.category);
  }
  if (query.q?.trim()) {
    const term = `%${escapeLike(query.q.trim())}%`;
    clauses.push("(i.title LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\')");
    args.push(term, term);
  }
  const issues = db.prepare(`${issueSelect}
    ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
    ORDER BY month_votes DESC, i.priority_score DESC, i.created_at ASC LIMIT 150`)
    .all(...args)
    .map(issue => ({ ...issue, ...issueMetrics(issue) }));
  res.json({ issues, departmentId: deptId });
});

router.patch('/admin/issues/:id/assign', authenticate, allow('admin'), (req, res) => {
  const input = parse(z.object({ departmentId: z.number().int().positive() }), req.body);
  const dept = db.prepare('SELECT id,name FROM departments WHERE id=?').get(input.departmentId);
  if (!dept) throw fail(404, 'DEPARTMENT_NOT_FOUND', 'Choose a valid department.');
  const issueId = positiveId(req.params.id);
  const issue = db.prepare('SELECT id,status,department_id FROM issues WHERE id=?').get(issueId);
  if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'This report could not be found.');
  db.transaction(() => {
    db.prepare('UPDATE issues SET department_id=? WHERE id=?').run(input.departmentId, issueId);
    if (issue.department_id !== input.departmentId) {
      db.prepare('INSERT INTO issue_events (issue_id,actor_id,old_status,new_status,note,created_at) VALUES (?,?,?,?,?,?)')
        .run(issueId, req.auth.id, issue.status, issue.status, `Assigned to ${dept.name} department.`, new Date().toISOString());
    }
  })();
  res.json({ ok: true });
});

router.post('/admin/departments', authenticate, allow('admin'), (req, res) => {
  const input = parse(z.object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(250).default('')
  }), req.body);
  if (db.prepare('SELECT id FROM departments WHERE name = ? COLLATE NOCASE').get(input.name)) {
    throw fail(409, 'DEPARTMENT_EXISTS', 'A department with that name already exists.');
  }
  const result = db.prepare('INSERT INTO departments (name,description) VALUES (?,?)').run(input.name, input.description);
  res.status(201).json({ department: db.prepare('SELECT * FROM departments WHERE id=?').get(result.lastInsertRowid) });
});

router.patch('/admin/departments/:id', authenticate, allow('admin'), (req, res) => {
  const id = positiveId(req.params.id);
  const input = parse(z.object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(250).default('')
  }), req.body);
  const dup = db.prepare('SELECT id FROM departments WHERE name = ? COLLATE NOCASE AND id != ?').get(input.name, id);
  if (dup) throw fail(409, 'DEPARTMENT_EXISTS', 'Another department already uses that name.');
  const result = db.prepare('UPDATE departments SET name=?,description=? WHERE id=?').run(input.name, input.description, id);
  if (!result.changes) throw fail(404, 'DEPARTMENT_NOT_FOUND', 'This department could not be found.');
  res.json({ department: db.prepare('SELECT * FROM departments WHERE id=?').get(id) });
});

router.post('/admin/wards', authenticate, allow('admin'), (req, res) => {
  const input = parse(z.object({
    name: z.string().trim().min(2).max(80),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180)
  }), req.body);
  if (db.prepare('SELECT id FROM wards WHERE name = ? COLLATE NOCASE').get(input.name)) {
    throw fail(409, 'WARD_EXISTS', 'A ward with that name already exists.');
  }
  const result = db.prepare('INSERT INTO wards (name,latitude,longitude) VALUES (?,?,?)')
    .run(input.name, input.latitude, input.longitude);
  res.status(201).json({ ward: db.prepare('SELECT * FROM wards WHERE id=?').get(result.lastInsertRowid) });
});

router.patch('/admin/wards/:id', authenticate, allow('admin'), (req, res) => {
  const id = positiveId(req.params.id);
  const input = parse(z.object({
    name: z.string().trim().min(2).max(80),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180)
  }), req.body);
  const dup = db.prepare('SELECT id FROM wards WHERE name = ? COLLATE NOCASE AND id != ?').get(input.name, id);
  if (dup) throw fail(409, 'WARD_EXISTS', 'Another ward already uses that name.');
  const result = db.prepare('UPDATE wards SET name=?,latitude=?,longitude=? WHERE id=?')
    .run(input.name, input.latitude, input.longitude, id);
  if (!result.changes) throw fail(404, 'WARD_NOT_FOUND', 'This ward could not be found.');
  res.json({ ward: db.prepare('SELECT * FROM wards WHERE id=?').get(id) });
});

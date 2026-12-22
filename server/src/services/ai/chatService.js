import { db } from '../../db/index.js';
import { SLA_HOURS, hoursBetween } from '../civic.js';
import { findSemanticDuplicates } from './embeddings.js';
import { buildCivicChatPrompt } from './prompts.js';
import { friendlyProviderError } from './providers/base.js';
import { getActiveAiConfig, invokeLlm } from './providers/providerFactory.js';
import { ChatResponseSchema, parseStructuredJson, redactPii, redactSecrets } from './schemas.js';

function extractMentionedIssueIds(text) {
  const matches = new Set();
  const regex = /#(\d{1,7})\b|\bissue\s+(\d{1,7})\b/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const id = Number(match[1] || match[2]);
    if (Number.isInteger(id) && id > 0) matches.add(id);
  }
  return [...matches].slice(0, 5);
}

async function retrieveGroundedContext({ message, user }) {
  const allowedIssueIds = new Set();
  const sections = [];

  const totals = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='Resolved' THEN 1 ELSE 0 END) AS resolved,
      SUM(CASE WHEN status NOT IN ('Resolved','Rejected') THEN 1 ELSE 0 END) AS open
    FROM issues
  `).get();
  const departments = db.prepare('SELECT name, description FROM departments ORDER BY id').all();
  const wards = db.prepare('SELECT name FROM wards ORDER BY id').all();

  sections.push(
    `City Snapshot: ${totals.total} total reports, ${totals.open} open, ${totals.resolved} resolved.`,
    `Departments: ${departments.map(d => `${d.name} (${d.description})`).join('; ')}`,
    `Wards: ${wards.map(w => w.name).join(', ')}`,
    `Official SLA Targets (hours): ${Object.entries(SLA_HOURS).map(([k, v]) => `${k}=${v}h`).join(', ')}`
  );

  const mentionedIds = extractMentionedIssueIds(message);
  if (mentionedIds.length) {
    const placeholders = mentionedIds.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT i.id, i.title, i.category, i.status, i.created_at, i.acknowledged_at, i.resolved_at,
             d.name AS department_name, w.name AS ward_name
      FROM issues i
      LEFT JOIN departments d ON d.id = i.department_id
      LEFT JOIN wards w ON w.id = i.ward_id
      WHERE i.id IN (${placeholders})
    `).all(...mentionedIds);

    if (rows.length) {
      sections.push('Explicitly Referenced Reports:');
      for (const row of rows) {
        allowedIssueIds.add(row.id);
        const events = db.prepare('SELECT new_status, note, created_at FROM issue_events WHERE issue_id = ? ORDER BY created_at DESC LIMIT 3').all(row.id);
        const ageHours = Math.round(hoursBetween(row.created_at));
        const eventSummary = events.map(e => `${e.new_status}: "${e.note}"`).join(' | ');
        sections.push(
          `- Issue #${row.id}: "${row.title}" | Category: ${row.category} | Status: ${row.status} | Ward: ${row.ward_name || 'Unassigned'} | Dept: ${row.department_name || 'Unassigned'} | Age: ${ageHours}h | Recent events: ${eventSummary || 'None'}`
        );
      }
    } else {
      sections.push(`Explicitly Referenced Report IDs (${mentionedIds.map(id => `#${id}`).join(', ')}) were NOT FOUND in the database.`);
    }
  }

  if (user?.id) {
    const mine = db.prepare(`
      SELECT i.id, i.title, i.category, i.status, d.name AS department_name, w.name AS ward_name
      FROM issues i
      LEFT JOIN departments d ON d.id = i.department_id
      LEFT JOIN wards w ON w.id = i.ward_id
      WHERE i.reporter_id = ?
      ORDER BY i.created_at DESC
      LIMIT 5
    `).all(user.id);
    if (mine.length) {
      sections.push('Current Signed-In User Recent Reports:');
      for (const r of mine) {
        allowedIssueIds.add(r.id);
        sections.push(`- #${r.id}: "${r.title}" [${r.category}, ${r.status}, ${r.ward_name || 'Metro City'}, ${r.department_name || 'Unassigned'}]`);
      }
    }
  }

  const semantic = await findSemanticDuplicates({ description: message, limit: 4, minSimilarity: 0.55 });
  let relevant = semantic.matches;
  if (!relevant.length) {
    const tokens = message
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 4)
      .slice(0, 3);
    if (tokens.length) {
      const likeClauses = tokens.map(() => '(LOWER(i.title) LIKE ? OR LOWER(i.description) LIKE ? OR LOWER(i.category) LIKE ?)');
      const args = tokens.flatMap(t => [`%${t}%`, `%${t}%`, `%${t}%`]);
      relevant = db.prepare(`
        SELECT i.id, i.title, i.category, i.status, w.name AS ward_name, d.name AS department_name
        FROM issues i
        LEFT JOIN wards w ON w.id = i.ward_id
        LEFT JOIN departments d ON d.id = i.department_id
        WHERE ${likeClauses.join(' OR ')}
        ORDER BY i.created_at DESC
        LIMIT 4
      `).all(...args);
    }
  }

  if (relevant.length) {
    sections.push('Relevant Reports in Database:');
    for (const r of relevant) {
      allowedIssueIds.add(r.id);
      sections.push(`- #${r.id}: "${r.title}" | ${r.category} | ${r.status} | ${r.ward_name || 'Metro City'} | ${r.department_name || 'Unassigned'}`);
    }
  }

  return {
    ragContext: sections.join('\n'),
    allowedIssueIds,
    mentionedRows: mentionedIds.length
      ? db.prepare(`SELECT id, title, status, category FROM issues WHERE id IN (${mentionedIds.map(() => '?').join(',')})`).all(...mentionedIds)
      : []
  };
}

export async function runCivicChat({ message, history = [], user = null, providerOverride = null }) {
  const cfg = getActiveAiConfig();
  const cleanMessage = redactPii(message);
  const { ragContext, allowedIssueIds, mentionedRows } = await retrieveGroundedContext({ message: cleanMessage, user });

  const prompt = buildCivicChatPrompt({ ragContext, userRole: user?.role || 'public visitor' });
  const trimmedHistory = history.slice(-8).map(turn => ({
    role: turn.role === 'assistant' ? 'assistant' : 'user',
    content: redactPii(turn.content)
  }));

  try {
    const llmResult = await invokeLlm({
      provider: providerOverride || undefined,
      system: prompt.system,
      messages: [...trimmedHistory, { role: 'user', content: cleanMessage }],
      jsonMode: true,
      maxTokens: 1200,
      temperature: 0.25
    });

    const parsed = parseStructuredJson(llmResult.text, ChatResponseSchema);
    if (!parsed) {
      const safeText = llmResult.text?.trim().slice(0, 2000);
      if (safeText && !safeText.startsWith('{')) {
        return {
          aiAvailable: true,
          status: 'AVAILABLE',
          provider: llmResult.provider,
          model: llmResult.model,
          errorCode: null,
          reply: safeText,
          citedIssues: [],
          suggestedFollowUps: ['Check status of a report by #ID', 'What are the SLA timelines?'],
          warning: null
        };
      }
      throw Object.assign(new Error('Malformed structured JSON response from AI provider'), {
        code: 'MALFORMED_RESPONSE',
        status: 502
      });
    }

    const verifiedCitedIds = [...new Set(parsed.citedIssueIds.filter(id => allowedIssueIds.has(id)))];
    const citedIssues = verifiedCitedIds.length
      ? db.prepare(`SELECT id, title, status, category FROM issues WHERE id IN (${verifiedCitedIds.map(() => '?').join(',')})`).all(...verifiedCitedIds)
      : [];

    return {
      aiAvailable: true,
      status: 'AVAILABLE',
      provider: llmResult.provider,
      model: llmResult.model,
      errorCode: null,
      reply: parsed.reply,
      citedIssues,
      suggestedFollowUps: parsed.suggestedFollowUps,
      warning: null
    };
  } catch (error) {
    console.warn('AI chat unavailable:', redactSecrets(error?.message));
    const friendly = friendlyProviderError(error, cfg.providerLabel);
    const lookupNote = mentionedRows.length
      ? `\n\nVerified database lookup for mentioned reports:\n${mentionedRows.map(r => `• #${r.id} "${r.title}" — ${r.status} (${r.category})`).join('\n')}`
      : '';
    return {
      aiAvailable: false,
      status: friendly.code === 'NOT_CONFIGURED' ? 'UNCONFIGURED' : 'UNAVAILABLE',
      provider: providerOverride || cfg.provider,
      model: cfg.model,
      errorCode: friendly.code,
      reply: `The AI Civic Assistant is temporarily unavailable (${friendly.message}). You can still browse live issues on Explore, check SLA targets (Water Leak 24h, Garbage/Drainage 48h, Pothole 72h, Streetlight/Other 120h), or look up specific reports by #ID.${lookupNote}`,
      citedIssues: mentionedRows,
      suggestedFollowUps: [],
      warning: friendly.message
    };
  }
}

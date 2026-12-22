import { db } from '../../db/index.js';
import { buildTrendInsightsPrompt } from './prompts.js';
import { friendlyProviderError } from './providers/base.js';
import { getActiveAiConfig, invokeLlm } from './providers/providerFactory.js';
import { TrendInsightsSchema, parseStructuredJson, redactPii, redactSecrets } from './schemas.js';

const CACHE_TTL_MS = 15 * 60 * 1000;

function gatherAggregatedMetrics(departmentId = null) {
  const deptClause = departmentId ? 'WHERE i.department_id = ?' : '';
  const args = departmentId ? [departmentId] : [];

  const byCategory = db.prepare(`
    SELECT category,
      COUNT(*) AS total,
      SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS resolved,
      SUM(CASE WHEN status NOT IN ('Resolved','Rejected') THEN 1 ELSE 0 END) AS open,
      SUM(CASE WHEN status NOT IN ('Resolved','Rejected') AND (julianday('now')-julianday(created_at))*24 >
        CASE category WHEN 'Water Leak' THEN 24 WHEN 'Garbage' THEN 48 WHEN 'Drainage' THEN 48 WHEN 'Pothole' THEN 72 ELSE 120 END
        THEN 1 ELSE 0 END) AS overdue
    FROM issues i
    ${deptClause}
    GROUP BY category
    ORDER BY open DESC
  `).all(...args);

  const byWard = db.prepare(`
    SELECT w.name AS ward, COUNT(i.id) AS total,
      SUM(CASE WHEN i.status NOT IN ('Resolved','Rejected') THEN 1 ELSE 0 END) AS open,
      SUM(CASE WHEN i.status NOT IN ('Resolved','Rejected') AND (julianday('now')-julianday(i.created_at))*24 >
        CASE i.category WHEN 'Water Leak' THEN 24 WHEN 'Garbage' THEN 48 WHEN 'Drainage' THEN 48 WHEN 'Pothole' THEN 72 ELSE 120 END
        THEN 1 ELSE 0 END) AS overdue
    FROM wards w
    LEFT JOIN issues i ON i.ward_id = w.id ${departmentId ? 'AND i.department_id = ?' : ''}
    GROUP BY w.id
    ORDER BY overdue DESC, open DESC
  `).all(...args);

  const byDepartment = db.prepare(`
    SELECT d.name AS department, COUNT(i.id) AS total,
      SUM(CASE WHEN i.status = 'Resolved' THEN 1 ELSE 0 END) AS resolved,
      SUM(CASE WHEN i.status NOT IN ('Resolved','Rejected') THEN 1 ELSE 0 END) AS open,
      SUM(CASE WHEN i.status NOT IN ('Resolved','Rejected') AND (julianday('now')-julianday(i.created_at))*24 >
        CASE i.category WHEN 'Water Leak' THEN 24 WHEN 'Garbage' THEN 48 WHEN 'Drainage' THEN 48 WHEN 'Pothole' THEN 72 ELSE 120 END
        THEN 1 ELSE 0 END) AS overdue
    FROM departments d
    LEFT JOIN issues i ON i.department_id = d.id
    ${departmentId ? 'WHERE d.id = ?' : ''}
    GROUP BY d.id
    ORDER BY overdue DESC
  `).all(...args);

  const openSamples = db.prepare(`
    SELECT i.category, i.status, w.name AS ward, d.name AS department, i.title, i.description
    FROM issues i
    LEFT JOIN wards w ON w.id = i.ward_id
    LEFT JOIN departments d ON d.id = i.department_id
    WHERE i.status NOT IN ('Resolved','Rejected')
      ${departmentId ? 'AND i.department_id = ?' : ''}
    ORDER BY i.priority_score DESC, i.created_at DESC
    LIMIT 18
  `).all(...args).map(s => ({
    ...s,
    title: redactPii(s.title),
    description: redactPii(s.description).slice(0, 140)
  }));

  return { byCategory, byWard, byDepartment, openSamples };
}

export async function generateAdminInsights({ departmentId = null, forceRefresh = false } = {}) {
  const cfg = getActiveAiConfig();
  const scopeKey = `dept:${departmentId || 'all'}:${cfg.provider}:${cfg.model}`;

  if (!forceRefresh) {
    const cached = db.prepare('SELECT provider, model, payload_json, created_at FROM ai_insights_cache WHERE scope_key = ?')
      .get(scopeKey);
    if (cached) {
      const ageMs = Date.now() - new Date(cached.created_at).getTime();
      if (!Number.isNaN(ageMs) && ageMs < CACHE_TTL_MS) {
        return {
          aiAvailable: true,
          status: 'AVAILABLE',
          provider: cached.provider,
          model: cached.model,
          cached: true,
          generatedAt: cached.created_at,
          errorCode: null,
          insights: JSON.parse(cached.payload_json),
          warning: null
        };
      }
    }
  }

  const metrics = gatherAggregatedMetrics(departmentId);
  if (!cfg.configured) {
    return {
      aiAvailable: false,
      status: 'UNCONFIGURED',
      provider: cfg.provider,
      model: cfg.model,
      cached: false,
      generatedAt: null,
      errorCode: 'NOT_CONFIGURED',
      insights: null,
      metrics,
      warning: `${cfg.providerLabel} is not configured. Configure an AI provider key on the backend to generate live trend insights.`
    };
  }

  const metricsSummary = JSON.stringify({
    categories: metrics.byCategory,
    wards: metrics.byWard,
    departments: metrics.byDepartment,
    openComplaintSamples: metrics.openSamples
  }, null, 2);

  const prompt = buildTrendInsightsPrompt({ metricsSummary });

  try {
    const llmResult = await invokeLlm({
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      jsonMode: true,
      maxTokens: 1800,
      temperature: 0.2
    });
    const parsed = parseStructuredJson(llmResult.text, TrendInsightsSchema);
    if (!parsed) {
      throw Object.assign(new Error('Malformed trend insights JSON from AI provider'), {
        code: 'MALFORMED_RESPONSE',
        status: 502
      });
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO ai_insights_cache (scope_key, provider, model, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(scope_key) DO UPDATE SET
        provider = excluded.provider,
        model = excluded.model,
        payload_json = excluded.payload_json,
        created_at = excluded.created_at
    `).run(scopeKey, llmResult.provider, llmResult.model, JSON.stringify(parsed), nowIso);

    return {
      aiAvailable: true,
      status: 'AVAILABLE',
      provider: llmResult.provider,
      model: llmResult.model,
      cached: false,
      generatedAt: nowIso,
      errorCode: null,
      insights: parsed,
      warning: null
    };
  } catch (error) {
    console.warn('AI insights unavailable:', redactSecrets(error?.message));
    const friendly = friendlyProviderError(error, cfg.providerLabel);
    return {
      aiAvailable: false,
      status: 'UNAVAILABLE',
      provider: cfg.provider,
      model: cfg.model,
      cached: false,
      generatedAt: null,
      errorCode: friendly.code,
      insights: null,
      metrics,
      warning: `${friendly.message} Operational metrics remain accurate below.`
    };
  }
}

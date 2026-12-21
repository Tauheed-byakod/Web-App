import { db } from '../db/index.js';
import {
  CIVIC_CATEGORIES,
  defaultDepartmentNameForCategory,
  departmentForCategory,
  nearestWard
} from './civic.js';
import { TtlCache, hashInput } from './ai/cache.js';
import { ensureIssueEmbedding, findSemanticDuplicates } from './ai/embeddings.js';
import { buildIssueAnalysisPrompt, PROMPT_VERSION } from './ai/prompts.js';
import { getActiveAiConfig, invokeLlm } from './ai/providers/providerFactory.js';
import {
  IssueAnalysisSchema,
  parseStructuredJson,
  redactPii,
  redactSecrets
} from './ai/schemas.js';

const analysisCache = new TtlCache({ maxEntries: 250, ttlMs: 15 * 60 * 1000 });

export function clearAnalysisCache() {
  analysisCache.clear();
}

const categoryRules = [
  ['Pothole', /\b(potholes?|craters?|broken asphalt|damaged road|road surface)\b/i],
  ['Streetlight', /\b(street ?lights?|lamp ?posts?|light(?:s)? (?:is|are) out|dark stretch)\b/i],
  ['Water Leak', /\b(water leaks?|leaking pipe|burst pipe|water main|water flowing|public tap)\b/i],
  ['Garbage', /\b(garbage|rubbish|litter|waste collection|overflowing bins?|trash)\b/i],
  ['Drainage', /\b(drains?|drainage|flooding|water pooling|blocked runoff|storm ?water)\b/i]
];

function fallbackCategory(description) {
  return categoryRules.find(([, pattern]) => pattern.test(description))?.[0] || 'Other';
}

function fallbackSeverity(description) {
  if (/\b(deep|large|open drain|exposed wire|electrocution|traffic|injur(?:y|ies)|accident|flood(?:ing)?)\b/i.test(description)) {
    return {
      severity: 'High',
      priority: 'P2-High',
      reasoning: 'Fallback keyword check detected damage or a condition that may create a public safety hazard.'
    };
  }
  if (/\b(?:unsafe|not\s+safe|dangerous|safety (?:concern|risk))\b/i.test(description)) {
    return {
      severity: 'Medium',
      priority: 'P3-Standard',
      reasoning: 'Fallback check detected a safety concern; an on-site inspection is needed to confirm urgency.'
    };
  }
  if (/\b(blocked|overflow(?:ing)?|leak(?:ing)?|broken|dark|near (?:a )?(?:school|crossing|road))\b/i.test(description)) {
    return {
      severity: 'Medium',
      priority: 'P3-Standard',
      reasoning: 'Fallback check indicates an ongoing service disruption requiring standard municipal review.'
    };
  }
  return {
    severity: 'Low',
    priority: 'P4-Low',
    reasoning: 'Fallback check did not detect urgent hazard terms; standard inspection recommended.'
  };
}

function fallbackComplaint(description, category) {
  const text = (description || '').trim().replace(/\s+/g, ' ');
  if (!text) return `Please inspect the reported ${category.toLowerCase()} issue and determine the appropriate corrective action.`;
  if (/\broads?\b/i.test(text) && /\b(?:unsafe|not\s+safe|dangerous|safety (?:concern|risk))\b/i.test(text)) {
    return 'Please inspect the roads and address the reported safety concern.';
  }
  const sentence = /^[A-Z]/.test(text) ? text : `${text[0].toUpperCase()}${text.slice(1)}`;
  return `${sentence.replace(/[.!?]+$/, '')}. Please inspect and address this issue.`;
}

function buildUnavailableFallback({ description, warning, similarIssues = [], provider = null, model = null }) {
  const category = fallbackCategory(description || '');
  const { severity, priority, reasoning } = fallbackSeverity(description || '');
  const complaint = fallbackComplaint(description || '', category);
  const deptName = departmentForCategory(category)?.name || defaultDepartmentNameForCategory(category);
  const summary = `${category} issue reported (${severity.toLowerCase()} estimated severity). AI analysis was unavailable; basic fallback values applied.`;

  return {
    aiAvailable: false,
    analysisMode: 'fallback',
    provider,
    model,
    category,
    suggestedDepartment: deptName,
    department: deptName,
    severity,
    priority,
    severityExplanation: `${reasoning} (Transparent fallback — not AI-generated.)`,
    reasoning: `${reasoning} (Transparent fallback — not AI-generated.)`,
    title: `${category} issue report`,
    summary: summary.slice(0, 300),
    description: complaint.slice(0, 2000),
    extractedLocation: null,
    recommendedAction: `Assign to ${deptName || 'municipal'} field team for initial on-site verification.`,
    confidence: null,
    similarIssues,
    warning
  };
}

function providerUnavailableWarning(error, providerLabel) {
  if (error?.code === 'NOT_CONFIGURED') {
    return `${providerLabel} API key is not configured. AI analysis is unavailable; transparent basic fallback suggestions are shown instead.`;
  }
  if (error?.code === 'RATE_LIMITED' || error?.status === 429) {
    return `${providerLabel} quota or rate limit reached. AI analysis is temporarily unavailable; basic fallback suggestions are shown instead.`;
  }
  if (error?.code === 'AUTH_ERROR' || error?.status === 401 || error?.status === 403) {
    return `${providerLabel} rejected the API key or permissions. Check your backend key configuration; basic fallback suggestions are shown instead.`;
  }
  if (error?.code === 'MODEL_NOT_FOUND' || error?.status === 404) {
    return `The configured ${providerLabel} model was not found. Check model configuration; basic fallback suggestions are shown instead.`;
  }
  if (error?.code === 'TIMEOUT') {
    return `${providerLabel} timed out before completing analysis. Basic fallback suggestions are shown instead.`;
  }
  return `${providerLabel} is temporarily unavailable. Basic fallback suggestions are shown instead.`;
}

export function parseGeminiAnalysis(text) {
  return parseStructuredJson(text, IssueAnalysisSchema);
}

export async function analyzeCivicIssue({
  description = '',
  image = null,
  latitude = null,
  longitude = null,
  providerOverride = null
} = {}) {
  const cfg = getActiveAiConfig();
  const cleanDescription = redactPii(description || '');
  const departments = db.prepare('SELECT id, name FROM departments ORDER BY id').all();
  const departmentNames = departments.length
    ? departments.map(d => d.name)
    : CIVIC_CATEGORIES.map(c => defaultDepartmentNameForCategory(c)).filter(Boolean);

  const ward = latitude != null && longitude != null ? nearestWard(latitude, longitude) : null;
  const activeProvider = providerOverride || cfg.provider;
  const cacheKey = hashInput([
    PROMPT_VERSION,
    activeProvider,
    cfg.model,
    cleanDescription,
    ward?.name || '',
    image?.buffer || ''
  ]);

  const cached = analysisCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  // Gather verified candidate issues (semantic + proximity) so AI cannot hallucinate IDs
  const duplicateSearch = await findSemanticDuplicates({
    description: cleanDescription,
    latitude,
    longitude,
    limit: 5,
    minSimilarity: 0.58
  });

  const candidateIds = new Set(duplicateSearch.matches.map(m => m.id));
  const candidateRows = duplicateSearch.matches.length
    ? db.prepare(`SELECT id, title, description, category, status FROM issues WHERE id IN (${duplicateSearch.matches.map(() => '?').join(',')})`)
        .all(...duplicateSearch.matches.map(m => m.id))
    : [];
  const candidateMap = new Map(candidateRows.map(r => [r.id, r]));
  const promptCandidates = duplicateSearch.matches.map(m => ({
    ...m,
    description: redactPii(candidateMap.get(m.id)?.description || '')
  }));

  if (image?.mimeType === 'image/svg+xml') {
    return buildUnavailableFallback({
      description,
      similarIssues: duplicateSearch.matches,
      warning: 'SVG images cannot be analyzed by multimodal AI models; basic fallback suggestions are shown.'
    });
  }

  const prompt = buildIssueAnalysisPrompt({
    description: cleanDescription,
    departmentNames,
    wardContext: ward?.name || null,
    candidateIssues: promptCandidates
  });

  try {
    const llmResult = await invokeLlm({
      provider: providerOverride || undefined,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      image: image?.buffer ? image : null,
      jsonMode: true,
      maxTokens: 900,
      temperature: 0.15
    });

    const parsed = parseStructuredJson(llmResult.text, IssueAnalysisSchema);
    if (!parsed) {
      return buildUnavailableFallback({
        description,
        similarIssues: duplicateSearch.matches,
        provider: llmResult.provider,
        model: llmResult.model,
        warning: `${cfg.providerLabel} returned a malformed structured response. Basic fallback suggestions are shown instead.`
      });
    }

    // Ground department against official catalog
    const matchedDept = departments.find(d => d.name.toLowerCase() === parsed.department.toLowerCase())
      || departmentForCategory(parsed.category);
    const verifiedDepartment = matchedDept?.name || defaultDepartmentNameForCategory(parsed.category);

    // Filter similarIssueIds strictly to verified candidate IDs
    const aiVerifiedIds = new Set(parsed.similarIssueIds.filter(id => candidateIds.has(id)));
    const verifiedSimilar = duplicateSearch.matches.map(match => ({
      ...match,
      aiConfirmedSimilar: aiVerifiedIds.has(match.id)
    }));

    const output = {
      aiAvailable: true,
      analysisMode: 'ai',
      provider: llmResult.provider,
      model: llmResult.model,
      category: parsed.category,
      suggestedDepartment: verifiedDepartment,
      department: verifiedDepartment,
      severity: parsed.severity,
      priority: parsed.priority,
      severityExplanation: parsed.reasoning,
      reasoning: parsed.reasoning,
      title: parsed.title,
      summary: parsed.summary,
      description: parsed.description,
      extractedLocation: parsed.extractedLocation || null,
      recommendedAction: parsed.recommendedAction,
      confidence: Number(parsed.confidence.toFixed(2)),
      similarIssues: verifiedSimilar,
      warning: null,
      cached: false
    };

    analysisCache.set(cacheKey, output);
    return output;
  } catch (error) {
    console.warn(`AI analysis unavailable (${activeProvider}):`, redactSecrets(error?.message));
    return buildUnavailableFallback({
      description,
      similarIssues: duplicateSearch.matches,
      provider: activeProvider,
      model: cfg.model,
      warning: providerUnavailableWarning(error, cfg.providerLabel)
    });
  }
}

/**
 * Runs asynchronous AI enrichment & embedding generation after an issue is created
 * without blocking the citizen's HTTP response.
 */
export function enqueueIssueEnrichment(issueId) {
  setImmediate(async () => {
    try {
      const issue = db.prepare(`
        SELECT i.*, w.name AS ward_name
        FROM issues i
        LEFT JOIN wards w ON w.id = i.ward_id
        WHERE i.id = ?
      `).get(issueId);
      if (!issue) return;

      await ensureIssueEmbedding(issue).catch(() => {});

      if (issue.ai_status === 'completed') return;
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
          issueId
        );
      } else {
        db.prepare("UPDATE issues SET ai_status = 'unavailable' WHERE id = ? AND ai_status = 'none'").run(issueId);
      }
    } catch (error) {
      console.warn('Background AI enrichment failed:', redactSecrets(error?.message));
    }
  });
}

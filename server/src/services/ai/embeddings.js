import { db } from '../../db/index.js';
import { hashInput } from './cache.js';
import { getActiveAiConfig, invokeEmbedding } from './providers/providerFactory.js';
import { redactPii, redactSecrets } from './schemas.js';

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function distanceMetersBetween(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function issueEmbeddingText(issue) {
  const parts = [
    `Category: ${issue.category || 'Unspecified'}`,
    `Title: ${issue.title || ''}`,
    `Description: ${redactPii(issue.description || '')}`
  ];
  if (issue.ward_name) parts.push(`Ward: ${issue.ward_name}`);
  return parts.join('\n').slice(0, 2000);
}

export async function ensureIssueEmbedding(issue) {
  const cfg = getActiveAiConfig();
  if (!cfg.embeddingConfigured) return null;

  const text = issueEmbeddingText(issue);
  const contentHash = hashInput([cfg.embeddingProvider, cfg.embeddingModel, text]);
  const existing = db.prepare('SELECT provider, model, dimensions, vector_json, content_hash FROM issue_embeddings WHERE issue_id = ?')
    .get(issue.id);

  if (existing && existing.content_hash === contentHash && existing.provider === cfg.embeddingProvider && existing.model === cfg.embeddingModel) {
    return {
      vector: JSON.parse(existing.vector_json),
      provider: existing.provider,
      model: existing.model
    };
  }

  const embedded = await invokeEmbedding(text, { provider: cfg.embeddingProvider, model: cfg.embeddingModel });
  db.prepare(`
    INSERT INTO issue_embeddings (issue_id, provider, model, dimensions, vector_json, content_hash, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(issue_id) DO UPDATE SET
      provider = excluded.provider,
      model = excluded.model,
      dimensions = excluded.dimensions,
      vector_json = excluded.vector_json,
      content_hash = excluded.content_hash,
      updated_at = excluded.updated_at
  `).run(
    issue.id,
    embedded.provider,
    embedded.model,
    embedded.vector.length,
    JSON.stringify(embedded.vector),
    contentHash,
    new Date().toISOString()
  );

  return embedded;
}

/**
 * Finds semantically similar open issues using vector embeddings + cosine similarity.
 * Falls back cleanly with an explicit mode indicator when embeddings are unavailable.
 */
export async function findSemanticDuplicates({
  title = '',
  description = '',
  category = '',
  latitude = null,
  longitude = null,
  excludeIssueId = null,
  limit = 5,
  minSimilarity = 0.62
} = {}) {
  const queryText = [
    category ? `Category: ${category}` : '',
    title ? `Title: ${title}` : '',
    `Description: ${redactPii(description)}`
  ].filter(Boolean).join('\n').trim();

  if (!queryText) {
    return { mode: 'none', provider: null, model: null, matches: [], warning: null };
  }

  const openIssues = db.prepare(`
    SELECT i.id, i.title, i.description, i.category, i.status, i.latitude, i.longitude, i.created_at,
           w.name AS ward_name, d.name AS department_name
    FROM issues i
    LEFT JOIN wards w ON w.id = i.ward_id
    LEFT JOIN departments d ON d.id = i.department_id
    WHERE i.status NOT IN ('Resolved', 'Rejected')
      ${excludeIssueId ? 'AND i.id != ?' : ''}
    ORDER BY i.created_at DESC
    LIMIT 120
  `).all(...(excludeIssueId ? [excludeIssueId] : []));

  const cfg = getActiveAiConfig();
  if (!cfg.embeddingConfigured) {
    const geoMatches = buildGeoOnlyCandidates(openIssues, { category, latitude, longitude, limit });
    return {
      mode: 'unavailable',
      provider: null,
      model: null,
      matches: geoMatches,
      warning: 'Semantic embeddings are unavailable because no Gemini or OpenAI API key is configured; showing location-proximity matches only.'
    };
  }

  try {
    const queryEmbedding = await invokeEmbedding(queryText, {
      provider: cfg.embeddingProvider,
      model: cfg.embeddingModel
    });

    const cachedRows = new Map(
      db.prepare('SELECT issue_id, provider, model, vector_json, content_hash FROM issue_embeddings').all()
        .map(row => [row.issue_id, row])
    );

    // Lazily embed up to 12 uncached open issues per query to bound API cost/latency
    let newlyEmbedded = 0;
    const scored = [];
    for (const issue of openIssues) {
      let vector = null;
      const row = cachedRows.get(issue.id);
      const text = issueEmbeddingText(issue);
      const expectedHash = hashInput([cfg.embeddingProvider, cfg.embeddingModel, text]);

      if (row && row.provider === cfg.embeddingProvider && row.model === cfg.embeddingModel && row.content_hash === expectedHash) {
        vector = JSON.parse(row.vector_json);
      } else if (newlyEmbedded < 12) {
        newlyEmbedded += 1;
        const created = await ensureIssueEmbedding(issue);
        vector = created?.vector || null;
      }

      if (!vector) continue;
      const similarity = cosineSimilarity(queryEmbedding.vector, vector);
      const distanceMeters = distanceMetersBetween(latitude, longitude, issue.latitude, issue.longitude);
      if (similarity >= minSimilarity) {
        scored.push({
          id: issue.id,
          title: issue.title,
          category: issue.category,
          status: issue.status,
          ward_name: issue.ward_name,
          department_name: issue.department_name,
          similarity: Number(similarity.toFixed(3)),
          similarityPercent: Math.round(similarity * 100),
          distanceMeters,
          matchType: 'semantic'
        });
      }
    }

    scored.sort((a, b) => {
      const scoreA = a.similarity + (a.distanceMeters != null && a.distanceMeters <= 150 ? 0.08 : 0);
      const scoreB = b.similarity + (b.distanceMeters != null && b.distanceMeters <= 150 ? 0.08 : 0);
      return scoreB - scoreA;
    });

    return {
      mode: 'embedding',
      provider: queryEmbedding.provider,
      model: queryEmbedding.model,
      matches: scored.slice(0, limit),
      warning: null
    };
  } catch (error) {
    console.warn('Semantic duplicate detection unavailable:', redactSecrets(error?.message));
    const geoMatches = buildGeoOnlyCandidates(openIssues, { category, latitude, longitude, limit });
    return {
      mode: 'unavailable',
      provider: cfg.embeddingProvider,
      model: cfg.embeddingModel,
      matches: geoMatches,
      warning: 'Semantic embedding search is temporarily unavailable; showing location-proximity candidates only.'
    };
  }
}

function buildGeoOnlyCandidates(issues, { category, latitude, longitude, limit }) {
  if (latitude == null || longitude == null) return [];
  return issues
    .filter(issue => !category || issue.category === category)
    .map(issue => ({
      id: issue.id,
      title: issue.title,
      category: issue.category,
      status: issue.status,
      ward_name: issue.ward_name,
      department_name: issue.department_name,
      similarity: null,
      similarityPercent: null,
      distanceMeters: distanceMetersBetween(latitude, longitude, issue.latitude, issue.longitude),
      matchType: 'proximity'
    }))
    .filter(item => item.distanceMeters != null && item.distanceMeters <= 150)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, limit);
}

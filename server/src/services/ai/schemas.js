import { z } from 'zod';
import { CIVIC_CATEGORIES } from '../civic.js';

export const SEVERITIES = ['Low', 'Medium', 'High', 'Critical'];
export const PRIORITIES = ['P1-Urgent', 'P2-High', 'P3-Standard', 'P4-Low'];

export const IssueAnalysisSchema = z.object({
  category: z.enum(CIVIC_CATEGORIES),
  department: z.string().trim().min(1).max(80),
  severity: z.enum(SEVERITIES),
  priority: z.enum(PRIORITIES),
  title: z.string().trim().min(5).max(120),
  summary: z.string().trim().min(10).max(300),
  description: z.string().trim().min(15).max(2000),
  extractedLocation: z.string().trim().max(180).nullable().optional().default(null),
  recommendedAction: z.string().trim().min(10).max(400),
  reasoning: z.string().trim().min(10).max(500),
  confidence: z.coerce.number().min(0).max(1),
  similarIssueIds: z.array(z.coerce.number().int().positive()).max(10).optional().default([])
});

export const ChatResponseSchema = z.object({
  reply: z.string().trim().min(1).max(3000),
  citedIssueIds: z.array(z.coerce.number().int().positive()).max(10).optional().default([]),
  suggestedFollowUps: z.array(z.string().trim().min(2).max(120)).max(4).optional().default([])
});

export const TrendInsightsSchema = z.object({
  headline: z.string().trim().min(10).max(180),
  recurringPatterns: z.array(z.object({
    pattern: z.string().trim().min(5).max(240),
    affectedArea: z.string().trim().min(2).max(120),
    severity: z.enum(SEVERITIES),
    evidenceCount: z.coerce.number().int().min(0),
    recommendation: z.string().trim().min(5).max(280)
  })).min(1).max(5),
  departmentRecommendations: z.array(z.object({
    department: z.string().trim().min(2).max(80),
    action: z.string().trim().min(5).max(260),
    rationale: z.string().trim().min(5).max(260)
  })).min(1).max(6),
  slaRiskSummary: z.string().trim().min(10).max(400),
  confidence: z.coerce.number().min(0).max(1)
});

export function parseStructuredJson(rawText, schema) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  let cleaned = rawText.trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Extract first JSON object block if wrapped in conversational text
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  try {
    const parsed = JSON.parse(cleaned);
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** Remove obvious emails and phone numbers before sending citizen text to external LLM providers. */
export function redactPii(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email-redacted]')
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, '[phone-redacted]');
}

export function redactSecrets(message) {
  if (!message) return 'Unknown AI provider error';
  return String(message)
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[redacted-key]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[redacted-key]')
    .replace(/sk-ant-[0-9A-Za-z\-_]{16,}/g, '[redacted-key]');
}

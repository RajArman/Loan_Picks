import { z } from 'zod';
import type { Product } from '@/lib/types';
import { recommendLoans, MAX_EMI_TO_INCOME, type BorrowerProfile } from '@/lib/loans/eligibility';
import { allowedNumbers, buildCatalogue, describeEligibility, describeEntry, type CatalogueEntry } from './catalogue';
import { requirementsFromMessages } from './requirements';

export type AiMode = 'gemini-primary' | 'gemini-secondary' | 'rule-based';
export type FailureKind = 'rate-limit' | 'timeout' | 'unavailable' | 'invalid-response' | 'auth' | 'error';

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

// One model call. Implemented with the Gemini SDK in ./gemini; injected so the
// fallback chain can be tested without network access.
export type GenerateFn = (req: {
  model: string;
  system: string;
  contents: { role: 'user' | 'model'; parts: { text: string }[] }[];
  signal: AbortSignal;
}) => Promise<string>;

export interface Attempt { model: string; outcome: 'ok' | FailureKind; detail?: string }
export interface AssistantResult { mode: AiMode; model?: string; text: string; attempts: Attempt[]; profile: BorrowerProfile }

export class AiCallError extends Error {
  constructor(public kind: FailureKind, message: string) { super(message); }
}

export function classifyError(err: unknown): FailureKind {
  if (err instanceof AiCallError) return err.kind;
  const e = err as { status?: number; name?: string; message?: string };
  const msg = String(e?.message ?? '');
  if (e?.status === 429 || /\b429\b|quota|rate.?limit|resource.?exhausted/i.test(msg)) return 'rate-limit';
  if (e?.name === 'AbortError' || /timed? ?out|aborted/i.test(msg)) return 'timeout';
  if (e?.status === 401 || e?.status === 403 || /api.?key|permission|unauthori[sz]ed/i.test(msg)) return 'auth';
  if ((e?.status ?? 0) >= 500 || e?.status === 404 || /\b(404|500|503)\b|not found|unavailable|overloaded/i.test(msg)) return 'unavailable';
  return 'error';
}

// The model must answer in this shape; the server adds the product facts.
export const AnswerSchema = z.object({
  answer: z.string().trim().min(1).max(3000),
  recommendedIds: z.array(z.string()).max(5).default([]),
});

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    recommendedIds: { type: 'array', items: { type: 'string' } },
  },
  required: ['answer', 'recommendedIds'],
};

export function buildSystemPrompt(catalogue: CatalogueEntry[], focusId: string, profile: BorrowerProfile): string {
  return `You are the LoanPicks loan assistant. The loans below are an ILLUSTRATIVE catalogue of fictional lenders.

User requirements parsed from the conversation (missing = not stated): ${JSON.stringify(profile)}
The user is viewing the loan with id "${focusId}".

LOAN CATALOGUE (the only source of truth; quotes are pre-computed reducing-balance EMIs):
${JSON.stringify(catalogue)}

Rules:
1. Use ONLY facts from the catalogue. Never invent lenders, products, rates, fees, EMIs, eligibility or features.
2. State numbers exactly as given (APR, fee, credit score, income, EMI, interest). Do not compute new EMIs; if the user asks about terms that are not quoted, say the EMI breakdown on the product card shows it.
3. Only recommend loans whose eligibleForUser is not false. When recommending, put their ids in recommendedIds (max 3), best first by total cost, then APR.
4. If information is missing from the catalogue (e.g. late fees, prepayment charges), say you do not have it.
5. If the user's requirements are unclear, answer about the viewed loan and ask for amount, tenure, credit score and monthly income.
6. No general investment advice. Be concise (under 120 words). Plain text, no markdown tables.
Respond as JSON: {"answer": string, "recommendedIds": string[]}.`;
}

const near = (x: number, allowed: number[], relTol: number) =>
  allowed.some((a) => Math.abs(x - a) <= Math.max(0.011, Math.abs(a) * relTol));

const UNIT: Record<string, number> = { k: 1e3, l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };

// Rejects answers that contain facts not found in the catalogue.
export function validateAnswer(raw: string, catalogue: CatalogueEntry[], userNumbers: number[]) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new AiCallError('invalid-response', 'not JSON');
  }
  const result = AnswerSchema.safeParse(parsed);
  if (!result.success) throw new AiCallError('invalid-response', 'wrong shape');
  const { answer, recommendedIds } = result.data;

  const byId = new Map(catalogue.map((e) => [e.id, e]));
  for (const id of recommendedIds) {
    const entry = byId.get(id);
    if (!entry) throw new AiCallError('invalid-response', `unknown product id ${id}`);
    if (entry.eligibleForUser === false) throw new AiCallError('invalid-response', `recommended ineligible product ${id}`);
  }

  const allowed = allowedNumbers(catalogue, [...userNumbers, MAX_EMI_TO_INCOME * 100]);
  for (const m of answer.matchAll(/(\d+(?:\.\d+)?)\s*%/g)) {
    if (!near(Number(m[1]), allowed, 0)) throw new AiCallError('invalid-response', `unsupported rate ${m[0]}`);
  }
  // Money: anything with a currency marker or unit, and any bare number >= 1,000.
  for (const m of answer.matchAll(/(₹|\brs\.?\s?|\binr\s?)?(\d[\d,]*(?:\.\d+)?)\s*(k|lakhs?|lac|crores?|cr)?\b(?!\.?\d|\s*%)/gi)) {
    const n = Number(m[2].replace(/,/g, '')) * (m[3] ? UNIT[m[3].toLowerCase()] ?? 1 : 1);
    if (!m[1] && !m[3] && n < 1000) continue;
    if (!near(n, allowed, 0.01)) throw new AiCallError('invalid-response', `unsupported amount ${m[0].trim()}`);
  }
  for (const m of answer.matchAll(/score\D{0,15}(\d{3})\b/gi)) {
    if (!near(Number(m[1]), allowed, 0)) throw new AiCallError('invalid-response', `unsupported credit score ${m[1]}`);
  }
  const providers = new Set(catalogue.map((e) => e.provider.toLowerCase()));
  for (const m of answer.matchAll(/\b([A-Z][a-z]+(?: [A-Z][a-z]+)? (?:Bank|Finance|Fincorp|Capital|Lending|Credit Union|Credit))\b/g)) {
    if (!providers.has(m[1].toLowerCase())) throw new AiCallError('invalid-response', `unknown lender ${m[1]}`);
  }
  return { answer, recommendedIds };
}

function numbersIn(messages: ChatMessage[]): number[] {
  const text = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  return [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|lakhs?|lac|l|crore|cr)?\b/gi)].flatMap((m) => {
    const n = Number(m[1].replace(/,/g, ''));
    return m[2] ? [n, n * (UNIT[m[2].toLowerCase()] ?? 1)] : [n];
  });
}

function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ac.abort();
      reject(new AiCallError('timeout', `no response within ${ms} ms`));
    }, ms);
  });
  return Promise.race([run(ac.signal), timeout]).finally(() => clearTimeout(timer));
}

const recommendationLines = (entries: CatalogueEntry[]) =>
  entries.map((e, i) => `${i + 1}. ${describeEntry(e)}`).join('\n');

function profileSummary(p: BorrowerProfile): string {
  const parts = [
    p.amount !== undefined && `amount ₹${p.amount.toLocaleString('en-IN')}`,
    p.tenureMonths !== undefined && `${p.tenureMonths} months`,
    p.creditScore !== undefined && `credit score ${p.creditScore}`,
    p.monthlyIncome !== undefined && `income ₹${p.monthlyIncome.toLocaleString('en-IN')}/month`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'none stated';
}

// Deterministic answer used when both models fail: catalogue facts only.
export function ruleBasedAnswer(loans: Product[], focus: Product, profile: BorrowerProfile): string {
  const catalogue = buildCatalogue(loans, profile);
  const focusEntry = catalogue.find((e) => e.id === focus.id) ?? buildCatalogue([focus], profile)[0];
  const lines = [
    'AI is unavailable right now, so this is a rule-based answer from the loan catalogue.',
    '',
    describeEntry(focusEntry) + '.',
    describeEligibility(focusEntry) + '.',
  ];
  if (focusEntry.eligibleForUser === false) lines.push(`Not a match for you: ${focusEntry.ineligibleReasons.join('; ')}.`);

  lines.push('', `Your requirements: ${profileSummary(profile)}.`);
  const recs = recommendLoans(loans, profile).slice(0, 3);
  const byId = new Map(catalogue.map((e) => [e.id, e]));
  if (recs.length) {
    lines.push('Best matches (lowest total cost, then APR):', recommendationLines(recs.map((r) => byId.get(r.loan.id)!)));
  } else {
    lines.push('No loan in the catalogue matches all of these requirements.');
  }
  if (profile.amount === undefined || profile.tenureMonths === undefined) {
    lines.push('', 'Tell me the amount, tenure, credit score and monthly income for a closer match.');
  }
  return lines.join('\n');
}

export interface AskOptions {
  messages: ChatMessage[];
  loans: Product[];
  focus: Product;
  apiKey?: string;
  models: [primary: string, secondary: string];
  generate: GenerateFn;
  timeoutMs?: number;
  log?: (msg: string) => void;
}

export async function askAssistant(opts: AskOptions): Promise<AssistantResult> {
  const { messages, loans, focus, apiKey, models, generate, timeoutMs = 12000, log = () => {} } = opts;
  const profile = requirementsFromMessages(messages);
  const loansWithFocus = loans.some((l) => l.id === focus.id) ? loans : [...loans, focus];
  const catalogue = buildCatalogue(loansWithFocus, profile);
  const attempts: Attempt[] = [];

  if (apiKey) {
    const system = buildSystemPrompt(catalogue, focus.id, profile);
    // Gemini needs the conversation to start with a user turn.
    const recent = messages.slice(-8);
    const start = recent.findIndex((m) => m.role === 'user');
    const contents = recent.slice(Math.max(start, 0)).map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('model' as const),
      parts: [{ text: m.content.slice(0, 2000) }],
    }));
    const userNumbers = numbersIn(messages);

    for (const [i, model] of models.entries()) {
      try {
        const raw = await withTimeout((signal) => generate({ model, system, contents, signal }), timeoutMs);
        const { answer, recommendedIds } = validateAnswer(raw, catalogue, userNumbers);
        attempts.push({ model, outcome: 'ok' });
        const recs = recommendedIds.map((id) => catalogue.find((e) => e.id === id)!);
        const text = recs.length
          ? `${answer}\n\nRecommended (figures from the catalogue):\n${recommendationLines(recs)}`
          : answer;
        return { mode: i === 0 ? 'gemini-primary' : 'gemini-secondary', model, text, attempts, profile };
      } catch (err) {
        const kind = classifyError(err);
        attempts.push({ model, outcome: kind, detail: err instanceof Error ? err.message.slice(0, 200) : undefined });
        log(`Gemini ${model} failed (${kind})`);
        if (kind === 'auth') break; // same key: the second model would fail too
      }
    }
  }

  return { mode: 'rule-based', text: ruleBasedAnswer(loansWithFocus, focus, profile), attempts, profile };
}

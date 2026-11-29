import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MOCK_PRODUCTS } from '@/lib/db/queries';
import { askAssistant, classifyError, ruleBasedAnswer, validateAnswer, type GenerateFn } from '@/lib/ai/assistant';
import { buildCatalogue } from '@/lib/ai/catalogue';
import { parseRequirements } from '@/lib/ai/requirements';
import { loanCostBreakdown } from '@/lib/loans/emi';
import { recommendLoans } from '@/lib/loans/eligibility';

const loans = MOCK_PRODUCTS;
const focus = loans[0];
const MODELS: [string, string] = ['primary-model', 'secondary-model'];
const ask = (generate: GenerateFn, content = 'I need 5 lakh for 3 years, salary 60k, credit score 740', extra = {}) =>
  askAssistant({ messages: [{ role: 'user', content }], loans, focus, apiKey: 'test-key', models: MODELS, generate, timeoutMs: 50, ...extra });

const profile = { amount: 500000, tenureMonths: 36, monthlyIncome: 60000, creditScore: 740 };
const best = recommendLoans(loans, profile)[0];
const ok = (answer: string, ids: string[] = []) => JSON.stringify({ answer, recommendedIds: ids });
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

describe('parseRequirements', () => {
  it('extracts amount, tenure, income and credit score', () => {
    expect(parseRequirements('I need 5 lakh for 3 years, salary 60k, credit score 740')).toEqual(profile);
    expect(parseRequirements('borrow ₹2,50,000 over 24 months; income Rs 45000; CIBIL 700')).toEqual({
      amount: 250000, tenureMonths: 24, monthlyIncome: 45000, creditScore: 700,
    });
    expect(parseRequirements('my income is 12 lpa')).toEqual({ monthlyIncome: 100000 });
    expect(parseRequirements('what is the APR?')).toEqual({});
  });
});

describe('grounding', () => {
  it('sends every catalogue product with APR, fee, eligibility, tenure and EMI to Gemini', async () => {
    const generate = vi.fn<GenerateFn>(async () => ok('Here are your options.'));
    await ask(generate);
    const { system, model, contents } = generate.mock.calls[0][0];
    expect(model).toBe('primary-model');
    expect(contents).toEqual([{ role: 'user', parts: [{ text: expect.stringContaining('5 lakh') }] }]);
    const catalogue = JSON.parse(system.match(/LOAN CATALOGUE[^\n]*\n(.*)\n/)![1]);
    expect(catalogue).toHaveLength(loans.length);
    const entry = catalogue.find((e: { id: string }) => e.id === focus.id);
    const quote = loanCostBreakdown(500000, focus.rate_apr, 36, focus.processing_fee_percentage);
    expect(entry).toMatchObject({
      aprPercent: focus.rate_apr,
      processingFeePercent: focus.processing_fee_percentage,
      minCreditScore: focus.min_credit_score,
      minMonthlyIncome: focus.min_income,
      tenureMonthsRange: [focus.tenure_months_min, focus.tenure_months_max],
      quote: { amount: 500000, tenureMonths: 36, emi: quote.emi, totalInterest: quote.totalInterest },
    });
    expect(system).toContain('"creditScore":740');
  });

  it('builds recommendation figures from the catalogue, not from the model', async () => {
    const result = await ask(async () => ok('The cheapest match for you is below.', [best.loan.id]));
    expect(result.mode).toBe('gemini-primary');
    expect(result.text).toContain(best.loan.name);
    expect(result.text).toContain(`${best.loan.rate_apr}% APR`);
    expect(result.text).toContain('₹' + Math.round(best.quote.emi).toLocaleString('en-IN'));
  });
});

describe('fabrication guard', () => {
  const catalogue = buildCatalogue(loans, profile);
  const reject = (raw: string) => expect(() => validateAnswer(raw, catalogue, [])).toThrow();

  it('accepts answers that use only catalogue facts', () => {
    expect(validateAnswer(ok(`${focus.name} is ${focus.rate_apr}% APR with a ${focus.processing_fee_percentage}% fee.`), catalogue, []))
      .toMatchObject({ recommendedIds: [] });
  });
  it('rejects invented products, rates, amounts, scores and lenders', () => {
    reject(ok('Try this one.', ['a1b2c3d4-0000-4000-8000-999999999999']));
    reject(ok('Rates start at 3.99% APR.'));
    reject(ok('Your EMI would be ₹1,234.'));
    reject(ok('Total cost is 12,345.67 over the term.'));
    reject(ok('You can borrow up to 9 lakh.'));
    reject(ok('You need a credit score of 812.'));
    reject(ok('Acme Bank offers a better deal.'));
  });
  it('rejects recommending a loan the user is not eligible for', () => {
    const low = buildCatalogue(loans, { creditScore: 600 });
    const ineligible = low.find((e) => e.eligibleForUser === false)!;
    expect(() => validateAnswer(ok('This fits.', [ineligible.id]), low, [])).toThrow(/ineligible/);
  });
  it('rejects non-JSON and wrongly shaped output', () => {
    reject('Sure! The APR is low.');
    reject(JSON.stringify({ text: 'hi' }));
    reject(ok(''));
  });
});

describe('fallback chain', () => {
  it('rate limit on the primary → secondary model answers', async () => {
    const generate = vi.fn<GenerateFn>(async ({ model }) => {
      if (model === 'primary-model') throw httpError(429, '[429 Too Many Requests] Resource has been exhausted');
      return ok('Secondary answer.');
    });
    const result = await ask(generate);
    expect(result.mode).toBe('gemini-secondary');
    expect(result.model).toBe('secondary-model');
    expect(result.attempts).toEqual([
      expect.objectContaining({ model: 'primary-model', outcome: 'rate-limit' }),
      { model: 'secondary-model', outcome: 'ok' },
    ]);
  });

  it('timeout on the primary → secondary model answers', async () => {
    const generate: GenerateFn = ({ model }) =>
      model === 'primary-model' ? new Promise(() => {}) : Promise.resolve(ok('Fast answer.'));
    const result = await ask(generate);
    expect(result.mode).toBe('gemini-secondary');
    expect(result.attempts[0].outcome).toBe('timeout');
  });

  it('fabricated primary answer → secondary model answers', async () => {
    const result = await ask(async ({ model }) => (model === 'primary-model' ? ok('Only 3.99% APR!') : ok('Grounded.')));
    expect(result.mode).toBe('gemini-secondary');
    expect(result.attempts[0].outcome).toBe('invalid-response');
  });

  it('both models fail → deterministic rule-based recommendations from the catalogue', async () => {
    const generate = vi.fn<GenerateFn>(async ({ model }) => {
      throw model === 'primary-model' ? httpError(503, 'The model is overloaded') : httpError(404, 'models/x is not found');
    });
    const result = await ask(generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.mode).toBe('rule-based');
    expect(result.attempts.map((a) => a.outcome)).toEqual(['unavailable', 'unavailable']);
    const top3 = recommendLoans(loans, profile).slice(0, 3);
    for (const r of top3) expect(result.text).toContain(r.loan.name);
    expect(result.text.indexOf(top3[0].loan.name)).toBeLessThan(result.text.indexOf(top3[1].loan.name));
    // Only catalogue products appear.
    const names = [...result.text.matchAll(/^\d\. (.+?) \(/gm)].map((m) => m[1]);
    expect(names.every((n) => loans.some((l) => l.name === n))).toBe(true);
    expect(result.text).toBe(ruleBasedAnswer(loans, focus, profile));
  });

  it('rule-based answer explains when the viewed loan is not a match', () => {
    const text = ruleBasedAnswer(loans, focus, { creditScore: 300, amount: 1e9 });
    expect(text).toContain(`Needs a credit score of ${focus.min_credit_score}+`);
    expect(text).toContain('No loan in the catalogue matches');
  });

  it('invalid API key → skips the secondary model (same key) and uses rules', async () => {
    const generate = vi.fn<GenerateFn>(async () => { throw httpError(400, 'API key not valid. Please pass a valid API key.'); });
    const result = await ask(generate);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.mode).toBe('rule-based');
  });

  it('no API key → rule-based without any model call', async () => {
    const generate = vi.fn<GenerateFn>();
    const result = await ask(generate, 'what is the fee?', { apiKey: undefined });
    expect(generate).not.toHaveBeenCalled();
    expect(result.mode).toBe('rule-based');
    expect(result.text).toContain(`${focus.processing_fee_percentage}% processing fee`);
  });

  it('classifies SDK errors', () => {
    expect(classifyError(httpError(429, 'x'))).toBe('rate-limit');
    expect(classifyError(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe('timeout');
    expect(classifyError(httpError(503, 'x'))).toBe('unavailable');
    expect(classifyError(httpError(404, 'x'))).toBe('unavailable');
    expect(classifyError(httpError(403, 'x'))).toBe('auth');
  });
});

describe('credentials stay server-side', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|js|mjs)$/.test(p) ? [p] : [];
    });

  it('no NEXT_PUBLIC Gemini/Google variable and no key access in client components', () => {
    for (const f of ['app', 'components', 'lib', 'hooks'].flatMap(files)) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/NEXT_PUBLIC_[A-Z_]*(GEMINI|GOOGLE|GENERATIVE)/);
      if (src.includes("'use client'")) expect(src, f).not.toMatch(/GEMINI_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY|lib\/ai\//);
    }
  });
});

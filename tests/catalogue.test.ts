import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import catalogue from '@/data/loan-products.json';
import { getAllLoans, getTopLoans, MOCK_PRODUCTS, sanitizeSearch } from '@/lib/db/queries';

const REAL_BANKS = /HDFC|SBI|ICICI|Axis|Kotak|Bajaj|IDFC|Tata|IndusInd|Yes Bank|Standard Chartered|Fullerton|Aditya Birla|Federal|IDBI/i;

describe('loan catalogue (illustrative data)', () => {
  it('has at least 20 products, all valid against the Zod schema', () => {
    expect(catalogue.products.length).toBeGreaterThanOrEqual(20);
    expect(MOCK_PRODUCTS).toHaveLength(catalogue.products.length);
  });

  it('uses unique ids and consistent ranges', () => {
    expect(new Set(MOCK_PRODUCTS.map((p) => p.id)).size).toBe(MOCK_PRODUCTS.length);
    for (const p of MOCK_PRODUCTS) {
      expect(p.max_amount).toBeGreaterThanOrEqual(p.min_amount);
      expect(p.tenure_months_max).toBeGreaterThanOrEqual(p.tenure_months_min);
    }
  });

  it('uses fictional lenders only and is labelled illustrative', () => {
    expect(catalogue._notice).toMatch(/illustrative/i);
    for (const p of MOCK_PRODUCTS) expect(`${p.name} ${p.provider_name}`).not.toMatch(REAL_BANKS);
  });

  it('is in sync with supabase/seed.sql', () => {
    const seed = readFileSync('supabase/seed.sql', 'utf8');
    for (const p of catalogue.products) expect(seed).toContain(`'${p.id}'`);
    expect(seed).not.toMatch(REAL_BANKS);
  });
});

describe('queries in offline mode', () => {
  it('returns the top loans by lowest APR', async () => {
    const top = await getTopLoans(5);
    expect(top).toHaveLength(5);
    const aprs = top.map((l) => l.rate_apr);
    expect(aprs).toEqual([...aprs].sort((a, b) => a - b));
    expect(aprs[0]).toBe(Math.min(...MOCK_PRODUCTS.map((p) => p.rate_apr)));
  });

  it('filters by credit score, income and max APR', async () => {
    const loans = await getAllLoans({ minScore: 680, minIncome: 20000, maxApr: 11 });
    expect(loans.length).toBeGreaterThan(0);
    for (const l of loans) {
      expect(l.min_credit_score).toBeLessThanOrEqual(680);
      expect(l.min_income).toBeLessThanOrEqual(20000);
      expect(l.rate_apr).toBeLessThanOrEqual(11);
    }
  });

  it('searches by lender name', async () => {
    const loans = await getAllLoans({ search: 'aurora' });
    expect(loans.map((l) => l.provider_name)).toEqual(['Aurora Finance', 'Aurora Finance']);
  });
});

describe('sanitizeSearch', () => {
  it('strips PostgREST filter syntax', () => {
    expect(sanitizeSearch('a%,id.eq.1)')).toBe('a id eq 1');
    expect(sanitizeSearch('  Granite   Bank ')).toBe('Granite Bank');
  });
});

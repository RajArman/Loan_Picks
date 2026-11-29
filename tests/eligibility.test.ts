import { describe, expect, it } from 'vitest';
import { checkEligibility, quoteTerms, recommendLoans } from '@/lib/loans/eligibility';
import type { Product } from '@/lib/types';

const loan = (over: Partial<Product>): Product => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000099',
  created_at: '2026-01-01T00:00:00.000Z',
  name: 'Test Loan',
  provider_name: 'Test Lender',
  description: null,
  rate_apr: 10,
  processing_fee_percentage: 1,
  min_amount: 50000,
  max_amount: 1000000,
  min_income: 25000,
  min_credit_score: 700,
  tenure_months_min: 12,
  tenure_months_max: 60,
  logo_url: null,
  features: [],
  apply_link: null,
  ...over,
});

describe('checkEligibility', () => {
  it('is eligible with no profile and prices at clamped default terms', () => {
    const result = checkEligibility(loan({}));
    expect(result.eligible).toBe(true);
    expect(result.quote).toMatchObject({ principal: 500000, months: 36 });
  });

  it('clamps the default amount and tenure to the product limits', () => {
    expect(quoteTerms(loan({ max_amount: 200000, tenure_months_max: 24 }))).toEqual({ amount: 200000, tenureMonths: 24 });
  });

  it('lists every failed criterion', () => {
    const result = checkEligibility(loan({}), { creditScore: 650, monthlyIncome: 20000, amount: 2000000, tenureMonths: 120 });
    expect(result.eligible).toBe(false);
    expect(result.reasons).toHaveLength(4);
    expect(result.quote).toBeNull();
  });

  it('accepts boundary values (score and income exactly at the minimum)', () => {
    expect(checkEligibility(loan({}), { creditScore: 700, monthlyIncome: 25000 }).eligible).toBe(true);
  });

  it('rejects a loan whose EMI exceeds 50% of monthly income', () => {
    // 10 lakh over 12 months at 10% ≈ ₹87,916 EMI
    const result = checkEligibility(loan({}), { monthlyIncome: 100000, amount: 1000000, tenureMonths: 12 });
    expect(result.eligible).toBe(false);
    expect(result.reasons[0]).toMatch(/50% of monthly income/);
  });
});

describe('recommendLoans', () => {
  const cheapRate = loan({ id: 'a1b2c3d4-0000-4000-8000-000000000001', rate_apr: 9, processing_fee_percentage: 3 });
  const lowFee = loan({ id: 'a1b2c3d4-0000-4000-8000-000000000002', rate_apr: 9.2, processing_fee_percentage: 0 });
  const strict = loan({ id: 'a1b2c3d4-0000-4000-8000-000000000003', rate_apr: 8, min_credit_score: 800 });

  it('drops ineligible loans', () => {
    const ids = recommendLoans([cheapRate, lowFee, strict], { creditScore: 750 }).map((r) => r.loan.id);
    expect(ids).not.toContain(strict.id);
  });

  it('ranks by total cost (interest + fee) when amount and tenure are given', () => {
    // At 2 lakh / 24 months the 3% fee (₹6,000) outweighs the 0.2% APR gap
    const ranked = recommendLoans([cheapRate, lowFee], { amount: 200000, tenureMonths: 24 });
    expect(ranked.map((r) => r.loan.id)).toEqual([lowFee.id, cheapRate.id]);
    expect(ranked[0].quote.totalCost).toBeLessThan(ranked[1].quote.totalCost);
  });

  it('falls back to APR order without a full profile', () => {
    const ranked = recommendLoans([lowFee, strict, cheapRate]);
    expect(ranked.map((r) => r.loan.rate_apr)).toEqual([8, 9, 9.2]);
  });
});

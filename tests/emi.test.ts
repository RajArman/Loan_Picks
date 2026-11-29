import { describe, expect, it } from 'vitest';
import { buildRepaymentSchedule, calculateEmi, loanCostBreakdown, summariseByYear } from '@/lib/loans/emi';

describe('calculateEmi', () => {
  it('matches the standard reducing-balance formula on known values', () => {
    expect(calculateEmi(100000, 12, 12)).toBe(8884.88);
    expect(calculateEmi(500000, 10.5, 60)).toBe(10746.95);
  });

  it('splits the principal evenly at 0% interest', () => {
    expect(calculateEmi(120000, 0, 12)).toBe(10000);
  });

  it.each([
    [0, 10, 12],
    [-1, 10, 12],
    [100000, -1, 12],
    [100000, 10, 0],
    [100000, 10, 12.5],
  ])('rejects invalid input (%s, %s, %s)', (p, r, n) => {
    expect(() => calculateEmi(p, r, n)).toThrow(RangeError);
  });
});

describe('buildRepaymentSchedule', () => {
  const schedule = buildRepaymentSchedule(500000, 10.5, 60);

  it('has one row per month and ends at a zero balance', () => {
    expect(schedule).toHaveLength(60);
    expect(schedule.at(-1)!.balance).toBe(0);
  });

  it('repays exactly the principal', () => {
    const repaid = schedule.reduce((sum, row) => sum + row.principal, 0);
    expect(repaid).toBeCloseTo(500000, 2);
  });

  it('charges interest on the reducing balance (first month = P × r)', () => {
    expect(schedule[0].interest).toBe(4375); // 500000 × 10.5% / 12
    expect(schedule[0].principal).toBe(6371.95);
    expect(schedule[1].interest).toBeLessThan(schedule[0].interest);
  });
});

describe('loanCostBreakdown', () => {
  it('reports EMI, interest, processing fee and totals consistently', () => {
    const cost = loanCostBreakdown(500000, 10.5, 60, 1.5);
    expect(cost.emi).toBe(10746.95);
    expect(cost.processingFee).toBe(7500);
    expect(cost.totalPayable).toBeCloseTo(500000 + cost.totalInterest, 2);
    expect(cost.totalInterest).toBeCloseTo(144817, 0); // within rounding of the final instalment
    expect(cost.totalCost).toBeCloseTo(cost.totalInterest + 7500, 2);
  });
});

describe('summariseByYear', () => {
  it('groups months into years whose totals match the schedule', () => {
    const schedule = buildRepaymentSchedule(500000, 10.5, 60);
    const years = summariseByYear(schedule);
    expect(years).toHaveLength(5);
    expect(years.reduce((s, y) => s + y.principal, 0)).toBeCloseTo(500000, 2);
    expect(years.at(-1)!.closingBalance).toBe(0);
    expect(years[0].interest).toBeGreaterThan(years[4].interest);
  });

  it('handles a partial final year', () => {
    expect(summariseByYear(buildRepaymentSchedule(100000, 12, 18))).toHaveLength(2);
  });
});

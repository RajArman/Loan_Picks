import { describe, expect, it } from 'vitest';
import { buildFilterQuery, sameQuery, type FilterValues } from '@/lib/filters/url';

const empty: FilterValues = { search: '', maxApr: '20', minScore: '', minIncome: '', amount: '', tenure: '' };

describe('buildFilterQuery', () => {
  it('encodes all four core criteria (provider, APR, credit score, income)', () => {
    const q = buildFilterQuery('', { ...empty, search: 'aurora', maxApr: '12', minScore: '720', minIncome: '45000' });
    expect(Object.fromEntries(new URLSearchParams(q))).toEqual({
      search: 'aurora', maxApr: '12', minScore: '720', minIncome: '45000',
    });
  });

  it('omits empty values and the default APR', () => {
    expect(buildFilterQuery('', empty)).toBe('');
    expect(buildFilterQuery('search=x&maxApr=15', empty)).toBe('');
  });

  it('trims whitespace-only input', () => {
    expect(buildFilterQuery('', { ...empty, search: '   ' })).toBe('');
  });

  it('keeps unrelated params', () => {
    expect(buildFilterQuery('utm=1', { ...empty, search: 'a' })).toBe('search=a&utm=1');
  });
});

describe('sameQuery', () => {
  it('ignores param order', () => {
    expect(sameQuery('a=1&b=2', 'b=2&a=1')).toBe(true);
    expect(sameQuery('a=1', 'a=2')).toBe(false);
  });
});

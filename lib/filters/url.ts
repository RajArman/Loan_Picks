// URL <-> filter state for the All Products page.

export const DEFAULT_MAX_APR = '20';

// Debounce for filter inputs. Overridable at build time only so the
// benchmark can build a no-debounce baseline (NEXT_PUBLIC_FILTER_DEBOUNCE_MS=0).
const debounceOverride = process.env.NEXT_PUBLIC_FILTER_DEBOUNCE_MS;
export const FILTER_DEBOUNCE_MS =
  debounceOverride !== undefined && debounceOverride !== '' && Number(debounceOverride) >= 0
    ? Number(debounceOverride)
    : 300;

export interface FilterValues {
  search: string;
  maxApr: string;
  minScore: string;
  minIncome: string;
  amount: string;
  tenure: string;
}

// The query string for these filters, preserving unrelated params.
// Empty values and the default APR are omitted.
export function buildFilterQuery(current: string, values: FilterValues): string {
  const params = new URLSearchParams(current);
  const set = (key: string, value: string, omit = '') => {
    const v = value.trim();
    if (v && v !== omit) params.set(key, v);
    else params.delete(key);
  };
  set('search', values.search);
  set('maxApr', values.maxApr, DEFAULT_MAX_APR);
  set('minScore', values.minScore);
  set('minIncome', values.minIncome);
  set('amount', values.amount);
  set('tenure', values.tenure);
  params.sort();
  return params.toString();
}

// True when both query strings hold the same params (order ignored).
export function sameQuery(a: string, b: string): boolean {
  const norm = (q: string) => {
    const p = new URLSearchParams(q);
    p.sort();
    return p.toString();
  };
  return norm(a) === norm(b);
}

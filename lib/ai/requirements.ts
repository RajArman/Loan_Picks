import type { BorrowerProfile } from '@/lib/loans/eligibility';

// Deterministic extraction of borrower requirements from free text, e.g.
// "I need 5 lakh for 3 years, salary 60k, credit score 740".
// Used to price loans for the Gemini prompt and by the rule-based fallback.

const UNITS: Record<string, number> = {
  k: 1e3, thousand: 1e3,
  l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, lpa: 1e5,
  cr: 1e7, crore: 1e7, crores: 1e7,
};

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|lpa|l|crores?|cr)?\b`;

function toNumber(digits: string, unit?: string): number {
  const n = Number(digits.replace(/,/g, ''));
  return Math.round(n * (unit ? UNITS[unit.toLowerCase()] ?? 1 : 1));
}

export function parseRequirements(text: string): BorrowerProfile {
  const t = text.toLowerCase();
  const profile: BorrowerProfile = {};

  const score = t.match(/(?:credit\s*score|cibil|score)\D{0,15}(\d{3})\b/);
  if (score) {
    const s = Number(score[1]);
    if (s >= 300 && s <= 900) profile.creditScore = s;
  }

  const income = t.match(new RegExp(String.raw`(?:income|salary|earn\w*|take[- ]home)\D{0,20}?(?:₹|rs\.?|inr)?\s*` + NUM + String.raw`(\s*(?:per\s+(?:year|annum)|a\s+year|annual\w*|yearly|p\.?a\.?))?`));
  if (income) {
    let n = toNumber(income[1], income[2]);
    if (income[2]?.toLowerCase() === 'lpa' || income[3]) n = Math.round(n / 12);
    if (n > 0) profile.monthlyIncome = n;
  }

  const amount = t.match(new RegExp(String.raw`(?:borrow|loan\s+(?:of|for)|amount\s+(?:of)?|need|want|looking\s+for)\D{0,12}?(?:₹|rs\.?|inr)?\s*` + NUM));
  if (amount && (amount[2] || Number(amount[1].replace(/,/g, '')) >= 1000)) {
    profile.amount = toNumber(amount[1], amount[2]);
  }

  const tenure = t.match(/(\d{1,3})\s*(years?|yrs?|months?|mos?)\b/);
  if (tenure) {
    const n = Number(tenure[1]);
    profile.tenureMonths = tenure[2].startsWith('y') ? n * 12 : n;
  }

  return profile;
}

// Later messages override earlier ones, so a corrected figure wins.
export function requirementsFromMessages(messages: { role: string; content: string }[]): BorrowerProfile {
  return messages
    .filter((m) => m.role === 'user')
    .reduce<BorrowerProfile>((acc, m) => ({ ...acc, ...parseRequirements(m.content) }), {});
}

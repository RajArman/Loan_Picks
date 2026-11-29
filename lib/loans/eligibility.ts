import type { Product } from '@/lib/types';
import { loanCostBreakdown, type LoanCostBreakdown } from './emi';

export interface BorrowerProfile {
  creditScore?: number;
  monthlyIncome?: number;
  amount?: number;
  tenureMonths?: number;
}

// Illustrative affordability rule: the new EMI may use at most this share of
// monthly income (lenders use similar FOIR limits; real limits vary).
export const MAX_EMI_TO_INCOME = 0.5;

export const DEFAULT_AMOUNT = 500000;
export const DEFAULT_TENURE_MONTHS = 36;

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

// The amount and tenure to price a loan at: the borrower's choice, or a
// default clamped to the product's limits.
export function quoteTerms(loan: Product, profile: BorrowerProfile = {}) {
  return {
    amount: profile.amount ?? clamp(DEFAULT_AMOUNT, loan.min_amount, loan.max_amount),
    tenureMonths:
      profile.tenureMonths ?? clamp(DEFAULT_TENURE_MONTHS, loan.tenure_months_min, loan.tenure_months_max),
  };
}

export interface EligibilityResult {
  eligible: boolean;
  reasons: string[]; // why not eligible (empty when eligible)
  quote: LoanCostBreakdown | null;
}

export function checkEligibility(loan: Product, profile: BorrowerProfile = {}): EligibilityResult {
  const reasons: string[] = [];
  const { creditScore, monthlyIncome, amount, tenureMonths } = profile;

  if (creditScore !== undefined && creditScore < loan.min_credit_score) {
    reasons.push(`Needs a credit score of ${loan.min_credit_score}+`);
  }
  if (monthlyIncome !== undefined && monthlyIncome < loan.min_income) {
    reasons.push(`Needs a monthly income of ${loan.min_income}+`);
  }
  if (amount !== undefined && (amount < loan.min_amount || amount > loan.max_amount)) {
    reasons.push(`Amount must be ${loan.min_amount}–${loan.max_amount}`);
  }
  if (tenureMonths !== undefined && (tenureMonths < loan.tenure_months_min || tenureMonths > loan.tenure_months_max)) {
    reasons.push(`Tenure must be ${loan.tenure_months_min}–${loan.tenure_months_max} months`);
  }

  let quote: LoanCostBreakdown | null = null;
  if (reasons.length === 0) {
    const terms = quoteTerms(loan, profile);
    quote = loanCostBreakdown(terms.amount, loan.rate_apr, terms.tenureMonths, loan.processing_fee_percentage);
    // Affordability only applies to an amount the borrower chose, not the default quote.
    if (amount !== undefined && monthlyIncome !== undefined && monthlyIncome > 0 && quote.emi > monthlyIncome * MAX_EMI_TO_INCOME) {
      reasons.push(`EMI exceeds ${MAX_EMI_TO_INCOME * 100}% of monthly income`);
    }
  }

  return { eligible: reasons.length === 0, reasons, quote };
}

export interface Recommendation {
  loan: Product;
  quote: LoanCostBreakdown;
}

// Eligible loans only, cheapest first: by total cost of borrowing
// (interest + processing fee) at the borrower's terms, then by APR.
export function recommendLoans(loans: Product[], profile: BorrowerProfile = {}): Recommendation[] {
  return loans
    .map((loan) => ({ loan, result: checkEligibility(loan, profile) }))
    .filter(({ result }) => result.eligible)
    .map(({ loan, result }) => ({ loan, quote: result.quote! }))
    .sort((a, b) => {
      // Costs are only comparable when every loan is priced at the same terms.
      if (profile.amount !== undefined && profile.tenureMonths !== undefined) {
        const diff = a.quote.totalCost - b.quote.totalCost;
        if (diff !== 0) return diff;
      }
      return a.loan.rate_apr - b.loan.rate_apr || a.loan.processing_fee_percentage - b.loan.processing_fee_percentage;
    });
}

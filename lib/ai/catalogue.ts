import type { Product } from '@/lib/types';
import { loanCostBreakdown } from '@/lib/loans/emi';
import { checkEligibility, quoteTerms, type BorrowerProfile } from '@/lib/loans/eligibility';

// The structured facts the assistant may use: every number here comes from the
// catalogue or is computed from it (EMI, interest, fee) by lib/loans.
export interface CatalogueEntry {
  id: string;
  name: string;
  provider: string;
  aprPercent: number;
  processingFeePercent: number;
  minCreditScore: number;
  minMonthlyIncome: number;
  amountRange: [number, number];
  tenureMonthsRange: [number, number];
  features: string[];
  eligibleForUser: boolean | null; // null when the user gave no requirements
  ineligibleReasons: string[];
  quote: { amount: number; tenureMonths: number; emi: number; totalInterest: number; processingFee: number; totalCost: number };
}

const hasProfile = (p: BorrowerProfile) => Object.values(p).some((v) => v !== undefined);

export function buildCatalogue(loans: Product[], profile: BorrowerProfile): CatalogueEntry[] {
  return loans.map((loan) => {
    const result = checkEligibility(loan, profile);
    // Price at the user's terms when the loan allows them, else at its default terms.
    const terms = result.quote ? { amount: result.quote.principal, tenureMonths: result.quote.months } : quoteTerms(loan);
    const q = result.quote ?? loanCostBreakdown(terms.amount, loan.rate_apr, terms.tenureMonths, loan.processing_fee_percentage);
    return {
      id: loan.id,
      name: loan.name,
      provider: loan.provider_name,
      aprPercent: loan.rate_apr,
      processingFeePercent: loan.processing_fee_percentage,
      minCreditScore: loan.min_credit_score,
      minMonthlyIncome: loan.min_income,
      amountRange: [loan.min_amount, loan.max_amount],
      tenureMonthsRange: [loan.tenure_months_min, loan.tenure_months_max],
      features: loan.features,
      eligibleForUser: hasProfile(profile) ? result.eligible : null,
      ineligibleReasons: result.reasons,
      quote: {
        amount: q.principal,
        tenureMonths: q.months,
        emi: q.emi,
        totalInterest: q.totalInterest,
        processingFee: q.processingFee,
        totalCost: q.totalCost,
      },
    };
  });
}

// Every number the assistant is allowed to state (rounded variants included).
export function allowedNumbers(catalogue: CatalogueEntry[], extra: number[] = []): number[] {
  const nums: number[] = [...extra];
  for (const e of catalogue) {
    nums.push(e.aprPercent, e.processingFeePercent, e.minCreditScore, e.minMonthlyIncome, ...e.amountRange, ...e.tenureMonthsRange);
    nums.push(...Object.values(e.quote));
  }
  return nums;
}

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

export function describeEntry(e: CatalogueEntry): string {
  return `${e.name} (${e.provider}): ${e.aprPercent}% APR, ${e.processingFeePercent}% processing fee, ` +
    `EMI ${inr(e.quote.emi)}/month for ${inr(e.quote.amount)} over ${e.quote.tenureMonths} months ` +
    `(total interest ${inr(e.quote.totalInterest)}, fee ${inr(e.quote.processingFee)})`;
}

export function describeEligibility(e: CatalogueEntry): string {
  return `Eligibility: credit score ${e.minCreditScore}+, monthly income ${inr(e.minMonthlyIncome)}+, ` +
    `amount ${inr(e.amountRange[0])}–${inr(e.amountRange[1])}, tenure ${e.tenureMonthsRange[0]}–${e.tenureMonthsRange[1]} months`;
}

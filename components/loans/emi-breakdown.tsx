'use client';

import { Product } from '@/lib/types';
import { formatCurrency } from '@/lib/utils';
import { buildRepaymentSchedule, loanCostBreakdown, summariseByYear } from '@/lib/loans/emi';
import { quoteTerms, type BorrowerProfile } from '@/lib/loans/eligibility';

interface EmiBreakdownProps {
  loan: Product;
  profile?: BorrowerProfile;
}

export function EmiBreakdown({ loan, profile }: EmiBreakdownProps) {
  const { amount, tenureMonths } = quoteTerms(loan, profile);
  const cost = loanCostBreakdown(amount, loan.rate_apr, tenureMonths, loan.processing_fee_percentage);
  const years = summariseByYear(buildRepaymentSchedule(amount, loan.rate_apr, tenureMonths));

  return (
    <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-2">
      <p className="text-xs text-muted-foreground">
        EMI for {formatCurrency(amount)} over {tenureMonths} months
      </p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <p className="text-muted-foreground text-xs">Monthly EMI</p>
          <p className="font-semibold text-primary">{formatCurrency(cost.emi)}</p>
        </div>
        <div>
          <p className="text-muted-foreground text-xs">Total Interest</p>
          <p className="font-medium">{formatCurrency(cost.totalInterest)}</p>
        </div>
        <div>
          <p className="text-muted-foreground text-xs">Processing Fee</p>
          <p className="font-medium">{formatCurrency(cost.processingFee)}</p>
        </div>
        <div>
          <p className="text-muted-foreground text-xs">Total Payable</p>
          <p className="font-medium">{formatCurrency(cost.totalPayable)}</p>
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Repayment breakdown by year</summary>
        <table className="mt-2 w-full text-xs">
          <thead>
            <tr className="text-muted-foreground text-left">
              <th className="font-normal">Year</th>
              <th className="font-normal">Principal</th>
              <th className="font-normal">Interest</th>
              <th className="font-normal">Balance</th>
            </tr>
          </thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.year}>
                <td>{y.year}</td>
                <td>{formatCurrency(y.principal)}</td>
                <td>{formatCurrency(y.interest)}</td>
                <td>{formatCurrency(y.closingBalance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

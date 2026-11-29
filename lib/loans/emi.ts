// EMI (equated monthly instalment) maths for a reducing-balance loan.
// EMI = P·r·(1+r)^n / ((1+r)^n − 1), r = annual rate / 12 / 100.

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculateEmi(principal: number, annualRatePercent: number, months: number): number {
  if (!(principal > 0) || !(months > 0) || !Number.isInteger(months) || annualRatePercent < 0) {
    throw new RangeError('principal and months must be positive (months an integer); rate must be >= 0');
  }
  const r = annualRatePercent / 12 / 100;
  if (r === 0) return round2(principal / months);
  const growth = Math.pow(1 + r, months);
  return round2((principal * r * growth) / (growth - 1));
}

export interface ScheduleRow {
  month: number;
  emi: number;
  principal: number;
  interest: number;
  balance: number;
}

// Month-by-month repayment. The last instalment absorbs rounding so the
// balance ends at exactly 0.
export function buildRepaymentSchedule(principal: number, annualRatePercent: number, months: number): ScheduleRow[] {
  const emi = calculateEmi(principal, annualRatePercent, months);
  const r = annualRatePercent / 12 / 100;
  const rows: ScheduleRow[] = [];
  let balance = principal;
  for (let month = 1; month <= months; month++) {
    const interest = round2(balance * r);
    const isLast = month === months;
    const principalPart = isLast ? round2(balance) : round2(emi - interest);
    balance = isLast ? 0 : round2(balance - principalPart);
    rows.push({ month, emi: round2(principalPart + interest), principal: principalPart, interest, balance });
  }
  return rows;
}

export interface YearSummary {
  year: number;
  principal: number;
  interest: number;
  closingBalance: number;
}

export function summariseByYear(schedule: ScheduleRow[]): YearSummary[] {
  const years: YearSummary[] = [];
  for (const row of schedule) {
    const year = Math.ceil(row.month / 12);
    let y = years[year - 1];
    if (!y) {
      y = { year, principal: 0, interest: 0, closingBalance: 0 };
      years.push(y);
    }
    y.principal = round2(y.principal + row.principal);
    y.interest = round2(y.interest + row.interest);
    y.closingBalance = row.balance;
  }
  return years;
}

export interface LoanCostBreakdown {
  principal: number;
  months: number;
  emi: number;
  totalInterest: number;
  processingFee: number;
  totalPayable: number; // all instalments
  totalCost: number; // interest + processing fee
}

export function loanCostBreakdown(
  principal: number,
  annualRatePercent: number,
  months: number,
  processingFeePercent = 0
): LoanCostBreakdown {
  const schedule = buildRepaymentSchedule(principal, annualRatePercent, months);
  const totalPayable = round2(schedule.reduce((sum, row) => sum + row.emi, 0));
  const totalInterest = round2(totalPayable - principal);
  const processingFee = round2((principal * processingFeePercent) / 100);
  return {
    principal,
    months,
    emi: schedule[0].emi,
    totalInterest,
    processingFee,
    totalPayable,
    totalCost: round2(totalInterest + processingFee),
  };
}

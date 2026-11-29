'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState, useEffect } from 'react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { X } from 'lucide-react';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { buildFilterQuery, sameQuery, DEFAULT_MAX_APR, FILTER_DEBOUNCE_MS } from '@/lib/filters/url';

export function LoanFilters() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // State
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [maxApr, setMaxApr] = useState(searchParams.get('maxApr') || DEFAULT_MAX_APR);
  const [minScore, setMinScore] = useState(searchParams.get('minScore') || '');
  const [minIncome, setMinIncome] = useState(searchParams.get('minIncome') || '');
  const [amount, setAmount] = useState(searchParams.get('amount') || '');
  const [tenure, setTenure] = useState(searchParams.get('tenure') || '');

  // Debounce every input (typing, slider steps) by the same delay.
  const debouncedSearch = useDebouncedValue(search, FILTER_DEBOUNCE_MS);
  const debouncedApr = useDebouncedValue(maxApr, FILTER_DEBOUNCE_MS);
  const debouncedScore = useDebouncedValue(minScore, FILTER_DEBOUNCE_MS);
  const debouncedIncome = useDebouncedValue(minIncome, FILTER_DEBOUNCE_MS);
  const debouncedAmount = useDebouncedValue(amount, FILTER_DEBOUNCE_MS);
  const debouncedTenure = useDebouncedValue(tenure, FILTER_DEBOUNCE_MS);

  // Sync with URL: navigate only when the settled filters differ from the
  // current URL (no request on mount or after our own navigation), and
  // replace instead of push so typing doesn't flood the history.
  useEffect(() => {
    const current = searchParams.toString();
    const next = buildFilterQuery(current, {
      search: debouncedSearch,
      maxApr: debouncedApr,
      minScore: debouncedScore,
      minIncome: debouncedIncome,
      amount: debouncedAmount,
      tenure: debouncedTenure,
    });
    if (sameQuery(current, next)) return;
    router.replace(next ? `/products?${next}` : '/products', { scroll: false });
  }, [debouncedSearch, debouncedApr, debouncedScore, debouncedIncome, debouncedAmount, debouncedTenure, router, searchParams]);

  const clearFilters = () => {
    setSearch('');
    setMaxApr(DEFAULT_MAX_APR);
    setMinScore('');
    setMinIncome('');
    setAmount('');
    setTenure('');
    // The debounced values settle on the defaults and the effect navigates once.
  };

  return (
    <Card className="h-fit sticky top-4 border-none shadow-none bg-transparent sm:bg-card sm:border sm:shadow-sm">
      <CardHeader className="px-0 sm:px-6">
        <div className="flex items-center justify-between">
            <CardTitle>Filters</CardTitle>
            {(search || minScore || minIncome || amount || tenure || maxApr !== DEFAULT_MAX_APR) && (
                <Button variant="ghost" size="sm" onClick={clearFilters} className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive">
                    Clear <X className="ml-1 w-3 h-3" />
                </Button>
            )}
        </div>
      </CardHeader>
      <CardContent className="space-y-6 px-0 sm:px-6">
        {/* Search */}
        <div className="space-y-2">
            <Label>Bank / Provider</Label>
            <Input 
                placeholder="e.g. Aurora" 
                value={search}
                onChange={(e) => setSearch(e.target.value)}
            />
        </div>

        {/* APR Slider */}
        <div className="space-y-2">
            <div className="flex justify-between">
                <Label>Max APR</Label>
                <span className="text-sm text-muted-foreground font-medium">{maxApr}%</span>
            </div>
            <input 
                type="range" 
                min="5" 
                max="20" 
                step="0.5"
                value={maxApr}
                onChange={(e) => setMaxApr(e.target.value)}
                className="w-full h-2 bg-secondary rounded-lg appearance-none cursor-pointer accent-primary"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
                <span>5%</span>
                <span>20%</span>
            </div>
        </div>

        {/* Credit Score */}
        <div className="space-y-2">
            <Label>Your Credit Score</Label>
            <Input 
                type="number" 
                placeholder="e.g. 750" 
                value={minScore}
                onChange={(e) => setMinScore(e.target.value)}
            />
        </div>

        {/* Minimum Income */}
        <div className="space-y-2">
            <Label>Your Monthly Income (₹)</Label>
            <Input 
                type="number" 
                placeholder="e.g. 25000" 
                value={minIncome}
                onChange={(e) => setMinIncome(e.target.value)}
            />
        </div>

        {/* Loan amount and tenure: eligibility + EMI */}
        <div className="space-y-2">
            <Label>Loan Amount (₹)</Label>
            <Input 
                type="number" 
                placeholder="e.g. 500000" 
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
            />
        </div>

        <div className="space-y-2">
            <Label>Tenure (months)</Label>
            <Input 
                type="number" 
                placeholder="e.g. 36" 
                value={tenure}
                onChange={(e) => setTenure(e.target.value)}
            />
        </div>
      </CardContent>
    </Card>
  );
}

import { supabase } from './supabase';
import { Product, ProductSchema } from '@/lib/types';
import catalogue from '@/data/loan-products.json';

// Helper to check if we are in a "Demo" environment or missing Supabase keys.
// This prevents the app from crashing during local development or review.
const isMockEnv = !process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL.includes('example') || process.env.NEXT_PUBLIC_SUPABASE_URL.includes('placeholder');

// Offline/demo data: the same illustrative catalogue that supabase/seed.sql is
// generated from (data/loan-products.json). All lenders are fictional.
const MOCK_CREATED_AT = '2026-01-01T00:00:00.000Z';
export const MOCK_PRODUCTS: Product[] = catalogue.products.map((p) =>
    ProductSchema.parse({ ...p, created_at: MOCK_CREATED_AT })
);

const byApr = (a: Product, b: Product) => a.rate_apr - b.rate_apr;

// Keep only characters that are safe inside a PostgREST or() filter value
// (commas, parentheses, dots and % would change the filter's meaning).
export function sanitizeSearch(term: string): string {
    return term.replace(/[^\p{L}\p{N} \-']/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 50);
}

export async function getTopLoans(limit = 5): Promise<Product[]> {
  if (isMockEnv) {
      return [...MOCK_PRODUCTS].sort(byApr).slice(0, limit);
  }
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('rate_apr', { ascending: true })
    .limit(limit);

  if (error) {
    console.error('Error fetching top loans:', error);
    return [];
  }

  // Parse with Zod
  const loans = data.map(d => ProductSchema.safeParse(d));
  
  const validLoans = loans
    .filter(result => result.success)
    .map(result => result.data!);
    
  return validLoans;
}

export interface LoanFilterOptions {
  search?: string;
  maxApr?: number;
  minScore?: number;
  minIncome?: number;
}

export async function getAllLoans(filters?: LoanFilterOptions): Promise<Product[]> {
  if (isMockEnv) {
      let loans = [...MOCK_PRODUCTS].sort(byApr);

      const term = filters?.search ? sanitizeSearch(filters.search) : '';
      if (term) {
          const q = term.toLowerCase();
          loans = loans.filter(l => 
              l.name.toLowerCase().includes(q) || 
              l.provider_name.toLowerCase().includes(q)
          );
      }
      if (filters?.maxApr) {
          loans = loans.filter(l => l.rate_apr <= filters.maxApr!);
      }
      if (filters?.minScore) {
          loans = loans.filter(l => l.min_credit_score <= filters.minScore!);
      }
      if (filters?.minIncome) {
        loans = loans.filter(l => l.min_income <= filters.minIncome!);
      }
      return loans;
  }
  
  let query = supabase
    .from('products')
    .select('*')
    .order('rate_apr', { ascending: true }); // Default sort by APR

  const term = filters?.search ? sanitizeSearch(filters.search) : '';
  if (term) {
    // Search by name or provider
    query = query.or(`name.ilike.%${term}%,provider_name.ilike.%${term}%`);
  }

  if (filters?.maxApr) {
    query = query.lte('rate_apr', filters.maxApr);
  }

  if (filters?.minScore) {
    // Show loans allowing this credit score (min_credit_score <= input)
    query = query.lte('min_credit_score', filters.minScore);
  }

  if (filters?.minIncome) {
    query = query.lte('min_income', filters.minIncome);
  }

  const { data, error } = await query;

  if (error) {
    console.error('Error fetching loans:', error);
    return [];
  }

  return data
    .map(d => ProductSchema.safeParse(d))
    .filter(r => r.success)
    .map(r => r.data!);
}

export async function getLoanById(id: string): Promise<Product | null> {
  if (isMockEnv) {
      return MOCK_PRODUCTS.find(p => p.id === id) || null;
  }
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('id', id)
    .single();

  if (error || !data) {
    return null;
  }

  const result = ProductSchema.safeParse(data);
  if (!result.success) {
    console.error('Validation error for loan:', result.error);
    return null;
  }
  
  return result.data;
}

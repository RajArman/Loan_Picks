-- Drop tables if they exist to ensure clean slate (for dev only)
drop table if exists public.ai_chat_messages;
drop table if exists public.products;
drop table if exists public.users;

-- 1. Users Table
create table public.users (
  id uuid default gen_random_uuid() primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  email text unique not null,
  full_name text,
  phone_number text,
  credit_score integer,
  monthly_income numeric,
  
  constraint email_format check (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  constraint credit_score_range check (credit_score is null or (credit_score between 300 and 900)),
  constraint income_positive check (monthly_income is null or monthly_income >= 0)
);

-- 2. Products (Loans) Table
create table public.products (
  id uuid default gen_random_uuid() primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  name text not null,
  description text,
  provider_name text not null, -- e.g., "Aurora Finance" (fictional)
  rate_apr numeric not null, -- Renamed from interest_rate_percentage
  processing_fee_percentage numeric default 0,
  min_amount numeric not null,
  max_amount numeric not null,
  min_income numeric default 0, -- New field
  min_credit_score integer not null,
  tenure_months_min integer not null,
  tenure_months_max integer not null,
  logo_url text,
  features jsonb default '[]'::jsonb, -- Array of strings e.g. ["Low APR", "Instant Approval"]
  apply_link text,
  
  constraint rate_apr_positive check (rate_apr >= 0),
  constraint amount_range check (max_amount >= min_amount),
  constraint tenure_range check (tenure_months_max >= tenure_months_min)
);

-- 3. AI Chat Messages Table
create table public.ai_chat_messages (
  id uuid default gen_random_uuid() primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  user_id uuid references public.users(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null, -- Optional context
  role text not null check (role in ('user', 'assistant')),
  content text not null
);

-- RLS Policies
alter table public.users enable row level security;
alter table public.products enable row level security;
alter table public.ai_chat_messages enable row level security;

-- Public API access (Supabase roles anon + authenticated): read-only access to
-- the illustrative loan catalogue, nothing else. Supabase grants these roles
-- full table privileges by default, so revoke them and grant SELECT only.
revoke all on public.users, public.products, public.ai_chat_messages from anon, authenticated;
grant select on public.products to anon, authenticated;

-- Public can read products (RLS: every row of the catalogue is public)
create policy "Allow public read access products" on public.products
  for select to anon, authenticated using (true);

-- users and ai_chat_messages: RLS on, no policies, no grants -> no API access.

-- Seed data lives in supabase/seed.sql (generated from data/loan-products.json).

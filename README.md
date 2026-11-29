# Loan Picks

A Next.js web application that allows users to explore personalized loan products, ask questions via an AI chatbot (powered by Gemini), and view a filtered list of all loan options.

**Live demo:** [loan-picks-dun.vercel.app](https://loan-picks-dun.vercel.app)

> Extended from [Ayush Kakkar](https://github.com/Ayu456sh)'s original project ([Ayu456sh/Loan_Picks](https://github.com/Ayu456sh/Loan_Picks)). See [Credits](#-credits) for who built what.

## 🏗 Architecture

![Loan Picks Architecture](public/architecture.png)

## 🚀 Getting Started

### Prerequisites
- Node.js 18+
- npm or yarn

### Installation
1.  **Clone the repository:**
    ```bash
    git clone https://github.com/RajArman/Loan_Picks.git
    cd Loan_Picks
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

3.  **Environment Setup:**
    Create a `.env.local` file in the root directory:
    ```env
    NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
    NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
    
    # Server-only; without it the assistant uses rule-based answers
    GEMINI_API_KEY=your_gemini_api_key
    ```

4.  **Run the development server:**
    ```bash
    npm run dev
    ```
    Open [http://localhost:3000](http://localhost:3000) (or port 3001) to view the app.

## 💾 Database Setup

This project uses Supabase (PostgreSQL). 

1.  Run the migration in `supabase/schema.sql` to create the `products` table.
2.  Run the seed script in `supabase/seed.sql` to populate the database with **22 illustrative loan products**.
3.  Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Without them the app uses the same catalogue offline.

**Illustrative data:** every lender and product is fictional; rates and terms are examples, not offers.
The catalogue lives in `data/loan-products.json`, which both the offline mode and `supabase/seed.sql` use
(regenerate the seed with `npm run seed:generate`).

## 🧮 EMI, Eligibility and Recommendations

- **EMI** (`lib/loans/emi.ts`): reducing-balance formula `P·r·(1+r)^n / ((1+r)^n − 1)`, a month-by-month
  schedule (the last instalment absorbs rounding), a yearly summary, and total interest, processing fee and total payable.
- **Eligibility** (`lib/loans/eligibility.ts`): credit score, monthly income, loan amount and tenure against each
  product's limits, plus an illustrative affordability rule (EMI ≤ 50% of monthly income) when an amount is entered.
- **Recommendations**: eligible loans only, ranked by total cost of borrowing (interest + processing fee) at the
  borrower's amount and tenure; APR order otherwise.
- **Tests:** `npm test` (Vitest). `tests/database.test.ts` runs `schema.sql` + `seed.sql` on real PostgreSQL (PGlite).

## 🧠 AI Assistant: Grounding and Fallback

`POST /api/ai/ask` (`lib/ai/`) answers questions about the loan you are viewing and recommends loans for your stated needs.

- **Grounding.** Requirements (amount, tenure, monthly income, credit score) are parsed from the conversation. Every Supabase catalogue product is sent to Gemini as structured data: APR, processing fee, minimum credit score, minimum income, amount and tenure ranges, eligibility for this user, and a precomputed EMI, interest and fee quote from `lib/loans`.
- **Structured output.** The model returns JSON: `{answer, recommendedIds}`. The figures for recommended loans are added by the server from the catalogue, never written by the model.
- **Fabrication guard.** An answer is rejected if it recommends an unknown or ineligible product, or contains a rate, amount, credit score or lender that is not in the catalogue or in the user's message.
- **Two-mode fallback.**
  1. The primary model (`gemini-3.5-flash-lite`) runs first.
  2. If it fails, the secondary model (`gemini-3.1-flash-lite`) runs. Failure covers 429 rate limits, the 12 s timeout, 404/5xx (unavailable) responses, and invalid or fabricated output.
  3. If both fail, the server returns a deterministic rule-based answer built from `recommendLoans`.
  4. An invalid API key skips the secondary model, because the same key would fail again.
  5. The response is still `200`. The `X-AI-Mode` and `X-AI-Attempts` headers show which path answered.
- **Credentials.** `GEMINI_API_KEY` is read only on the server. Tests check that there is no `NEXT_PUBLIC_` Gemini variable, and the built client bundle was scanned for the key: 0 matches.
- **Verification.** `npx tsx --env-file=.env.local scripts/verify-gemini.mts` makes real calls against the Supabase catalogue. Measured on 2026-11-29:
  - Both models answered correctly in all 3 runs.
  - With a non-existent primary model, the secondary model answered.
  - With both models broken, the route returned 200 `rule-based`.
  - `gemini-2.5-flash` and `gemini-3.5-flash` (thinking models) exceeded the 12 s timeout, so they are not the defaults.
- **Availability.** No availability percentage is claimed, because no production monitoring data exists.

## 🏷️ Badge Logic

Dynamic badges are displayed on loan cards to highlight attractive features based on the data:

-   **Low Rates**: Triggered if `rate_apr < 11%`.
-   **No PF**: Triggered if `processing_fee_percentage === 0`.
-   **Long Term**: Triggered if `tenure_months_max > 60` months.
-   **Default**: If no dynamic conditions are met, the first 2 items from the `features` array are shown.

## 🛠 Tech Stack

-   **Framework**: Next.js 14 (App Router)
-   **Style**: Tailwind CSS + shadcn/ui
-   **Validation**: Zod
-   **AI**: Google Generative AI SDK (Gemini)
-   **Database**: Supabase
-   **Icons**: Lucide React

## ⏱ Filtering and Request Benchmark

Filters: provider/name search, max APR, credit score and monthly income (plus loan amount and tenure). All inputs are
debounced by **300 ms** (`hooks/use-debounced-value.ts`), and the page navigates only when the settled filters differ
from the URL (`lib/filters/url.ts`), using `router.replace`.

`npm run bench:filters` (needs `.env.local` and Google Chrome) builds and serves three versions and replays the same
recorded-style session in headless Chrome against Supabase:
- **Session:** type provider "aurora" → credit score "720" → income "45000" → APR slider 20% → 12% (16 key steps)
  → delete the provider and type "granite". 43 input events. Seeded inter-key gaps: *average* 90–200 ms, 12%
  hesitations of 350–650 ms; *fast* 60–140 ms, 5% hesitations. 0.7–1.3 s between fields.
- **Counted:** browser RSC requests for `/products` (each one is a server render) and the server's real HTTP requests
  to Supabase (a preload hooks `fetch` in `next start`). 3 repeats per variant and profile.

| Variant | Requests per session (both profiles) | vs no debounce |
|---|---|---|
| No debounce (current code, `NEXT_PUBLIC_FILTER_DEBOUNCE_MS=0`) | 43 | — |
| Original 500 ms (commit 9359799) | 5 | −88.4% |
| Current 300 ms | 6 | −86.0% |

RSC and Supabase counts were equal in every run, and every run ended on the correct filters and result count.
300 ms sends one more request than 500 ms because a hesitation between 300 and 500 ms settles the input early;
it was chosen for responsiveness, not to cut requests. Results depend on typing speed. Raw data is in `benchmark/results/`.

## 🔒 Security and CI

- **Next.js:** upgraded from 14.2.5 to 14.2.35 (the last 14.x release), and `npm audit fix` applied for non-breaking updates. Production advisories went from 15 to 7, and the critical `seroval` issue is fixed.
- **Image optimizer:** disabled (`images.unoptimized`). The remaining critical Next 14 advisories are remote-code-execution bugs in the Image Optimization API, plus one that only affects Windows-hosted servers. With the optimizer off, `/_next/image` returns 404 on the live Vercel (Linux) deployment, so none of them are reachable there.
- **Still open, documented:** high and moderate Next.js advisories that are fixed only in 15.5+, and the `ai` (v2) and `zod` (v3) fixes. All require major upgrades.
- **CI:** GitHub Actions (`.github/workflows/ci.yml`) runs install, type-check, lint, the 68 tests and a production build on every push and PR. It needs no secrets.

## 🙏 Credits

- **Original project:** [Ayush Kakkar](https://github.com/Ayu456sh) ([Ayu456sh/Loan_Picks](https://github.com/Ayu456sh/Loan_Picks)): Next.js dashboard UI, filters, Supabase schema, AI chat and badge logic.
- **Extended by Arman Raj:** fictional 22-product catalogue as a single data source, fixed seed (`jsonb`) and the Zod timestamp check that rejected every Supabase row, EMI calculator with repayment breakdown, eligibility checks and cost-ranked recommendations, search sanitising, 300 ms shared debounce with URL de-duplication, the filter request benchmark, the catalogue-grounded Gemini assistant with a fabrication guard and two-mode fallback (secondary model → rule-based), security patching, CI and the Vercel deployment, and the project's first tests (Vitest, Testing Library, PostgreSQL via PGlite).


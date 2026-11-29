// Runs supabase/schema.sql and supabase/seed.sql on real PostgreSQL (PGlite,
// Postgres compiled to WASM), then checks the rows the app would receive.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { ProductSchema } from '@/lib/types';
import { getAllLoans } from '@/lib/db/queries';

const db = new PGlite();

beforeAll(async () => {
  // The API roles that Supabase creates (and grants full privileges by default).
  await db.exec(`create role anon; create role authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    grant usage on schema public to anon, authenticated;`);
  await db.exec(readFileSync('supabase/schema.sql', 'utf8'));
  await db.exec(readFileSync('supabase/seed.sql', 'utf8'));
}, 60000);

// Rows serialised the way PostgREST does (row_to_json): numeric → number,
// timestamptz → ISO string with a +00:00 offset, jsonb → array.
const rows = async (where = 'true', params: unknown[] = []) => {
  const res = await db.query<{ row: Record<string, unknown> }>(
    `select row_to_json(p) as row from products p where ${where} order by rate_apr asc, id`,
    params
  );
  return res.rows.map((r) => r.row);
};

describe('Supabase schema + seed on PostgreSQL', () => {
  it('seeds every catalogue product (jsonb features insert correctly)', async () => {
    const all = await rows();
    expect(all.length).toBeGreaterThanOrEqual(20);
    expect(Array.isArray(all[0].features)).toBe(true);
  });

  it('every row passes the app Zod schema (including the +00:00 timestamp format)', async () => {
    const all = await rows();
    expect(String(all[0].created_at)).toMatch(/\+00:00$/);
    const failures = all.filter((r) => !ProductSchema.safeParse(r).success);
    expect(failures).toEqual([]);
  });

  it('the database filters return the same loans as the offline path', async () => {
    const filters = { minScore: 700, minIncome: 30000, maxApr: 12 };
    const sql = await rows('min_credit_score <= $1 and min_income <= $2 and rate_apr <= $3', [
      filters.minScore, filters.minIncome, filters.maxApr,
    ]);
    const offline = await getAllLoans(filters);
    expect(sql.map((r) => r.id).sort()).toEqual(offline.map((l) => l.id).sort());
  });

  it('enforces the CHECK constraints', async () => {
    await expect(
      db.query(
        `insert into products (name, provider_name, rate_apr, min_amount, max_amount, min_credit_score, tenure_months_min, tenure_months_max)
         values ('Bad', 'Bad', 10, 500, 100, 700, 12, 24)`
      )
    ).rejects.toThrow(/amount_range/);
  });

  it('enables row-level security with public read on products', async () => {
    const res = await db.query<{ relrowsecurity: boolean }>(
      `select relrowsecurity from pg_class where relname = 'products'`
    );
    expect(res.rows[0].relrowsecurity).toBe(true);
    const policies = await db.query(`select policyname from pg_policies where tablename = 'products' and cmd = 'SELECT'`);
    expect(policies.rows).toHaveLength(1);
  });

  it('the public API role can read the catalogue but cannot write or read other tables', async () => {
    await db.exec('set role anon');
    try {
      const res = await db.query<{ n: number }>('select count(*)::int as n from products');
      expect(res.rows[0].n).toBeGreaterThanOrEqual(20);
      await expect(db.query(`delete from products`)).rejects.toThrow(/permission denied/);
      await expect(
        db.query(`update products set rate_apr = 0`)
      ).rejects.toThrow(/permission denied/);
      await expect(db.query(`select * from users`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select * from ai_chat_messages`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
  });
});

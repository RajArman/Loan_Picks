// Filter request benchmark: same workload, three implementations.
//   no-debounce  current code, NEXT_PUBLIC_FILTER_DEBOUNCE_MS=0
//   original-500 the original loan-filters.tsx (git 9359799): 500 ms, push on every effect run
//   current-300  current code, 300 ms, navigates only when the URL changes
// Counts, per run: browser RSC requests for /products (each one is a server
// render) and the server's real HTTP requests to Supabase.
//
// Usage: node --env-file=.env.local benchmark/run.mjs [repeats=3]
import { spawn, execSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright-core';
import { buildWorkload } from './workload.mjs';

const REPEATS = Number(process.argv[2] || 3);
const PORT = 3200;
const BASE = `http://localhost:${PORT}`;
const FILTERS = 'components/loans/loan-filters.tsx';
const ORIGINAL_COMMIT = '9359799';
const COUNT_FILE = 'benchmark/results/.supabase-count';

const VARIANTS = [
  { name: 'no-debounce', env: { NEXT_PUBLIC_FILTER_DEBOUNCE_MS: '0' } },
  { name: 'original-500', original: true, env: {} },
  { name: 'current-300', env: {} }, // last, so .next ends as the normal build
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const supabaseCount = () => (existsSync(COUNT_FILE) ? readFileSync(COUNT_FILE, 'utf8').split('\n').filter(Boolean).length : 0);

async function expectedCount(f) {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const { count, error } = await sb.from('products').select('id', { count: 'exact', head: true })
    .or(`name.ilike.%${f.search}%,provider_name.ilike.%${f.search}%`)
    .lte('rate_apr', Number(f.maxApr)).lte('min_credit_score', Number(f.minScore)).lte('min_income', Number(f.minIncome));
  if (error) throw new Error(error.message);
  return count;
}

async function startServer() {
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT)], {
    env: { ...process.env, NODE_OPTIONS: '--require ./benchmark/count-supabase.cjs', BENCH_COUNT_FILE: COUNT_FILE },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/products`)).ok) return child; } catch {}
    await sleep(500);
  }
  child.kill();
  throw new Error('server did not start');
}

async function runOnce(browser, workload) {
  const page = await browser.newPage();
  let rsc = 0;
  page.on('request', (req) => {
    const h = req.headers();
    if (h['rsc'] === '1' && !h['next-router-prefetch'] && new URL(req.url()).pathname === '/products') rsc++;
  });
  await page.goto(`${BASE}/products`, { waitUntil: 'networkidle' });
  await sleep(1500); // let mount-time effects run (counted: they are part of the implementation)
  const field = {
    provider: page.locator('input[placeholder^="e.g."]').first(),
    score: page.getByPlaceholder('e.g. 750'),
    income: page.getByPlaceholder('e.g. 25000'),
    apr: page.locator('input[type="range"]'),
  };
  // Mount-time requests are reported separately from the workload.
  const mountRsc = rsc;
  rsc = 0;
  const sb0 = supabaseCount();
  let focused = null;
  for (const step of workload.steps) {
    if (focused !== step.field) { await field[step.field].focus(); focused = step.field; }
    if (step.action === 'type') await page.keyboard.type(step.value);
    else await page.keyboard.press(step.value);
    await sleep(step.delayAfter);
  }
  await sleep(2500);
  await page.waitForLoadState('networkidle');
  const url = new URL(page.url());
  const shown = Number((await page.getByText(/results found/).textContent()).match(/\d+/)[0]);
  const result = { mountRsc, rsc, supabase: supabaseCount() - sb0, finalParams: Object.fromEntries(url.searchParams), shown };
  await page.close();
  return result;
}

const results = { date: new Date().toISOString(), repeats: REPEATS, port: PORT, variants: {} };
const workloads = ['average', 'fast'].map(buildWorkload);
const original = readFileSync(FILTERS, 'utf8');
let server;
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const variant of VARIANTS) {
    if (variant.original) writeFileSync(FILTERS, execSync(`git show ${ORIGINAL_COMMIT}:${FILTERS}`));
    else writeFileSync(FILTERS, original);
    console.log(`\n== ${variant.name}: building`);
    execSync('node node_modules/next/dist/bin/next build', { stdio: 'ignore', env: { ...process.env, ...variant.env } });
    rmSync(COUNT_FILE, { force: true });
    server = await startServer();
    results.variants[variant.name] = {};
    for (const w of workloads) {
      const expected = await expectedCount(w.final);
      const runs = [];
      for (let i = 0; i < REPEATS; i++) {
        const r = await runOnce(browser, w);
        r.correct = r.shown === expected && Object.entries(w.final).every(([k, v]) => r.finalParams[k] === v);
        runs.push(r);
        console.log(`${variant.name} ${w.profile} #${i + 1}: rsc=${r.rsc} supabase=${r.supabase} mount=${r.mountRsc} shown=${r.shown}/${expected} correct=${r.correct}`);
      }
      results.variants[variant.name][w.profile] = { inputEvents: w.inputEvents, expected, runs };
    }
    server.kill();
    server = null;
    await sleep(1000);
  }
} finally {
  writeFileSync(FILTERS, original);
  if (server) server.kill();
  if (browser) await browser.close();
  rmSync(COUNT_FILE, { force: true });
}

results.workloads = workloads.map(({ profile, settings, inputEvents, final }) => ({ profile, settings, inputEvents, final }));
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
console.log('\nmedian requests per session (RSC / Supabase):');
for (const w of workloads) {
  const base = results.variants['no-debounce'][w.profile];
  const b = median(base.runs.map((r) => r.rsc));
  for (const name of Object.keys(results.variants)) {
    const runs = results.variants[name][w.profile].runs;
    const m = median(runs.map((r) => r.rsc));
    const s = median(runs.map((r) => r.supabase));
    const mount = median(runs.map((r) => r.mountRsc));
    console.log(`${w.profile.padEnd(8)} ${name.padEnd(13)} rsc=${m} supabase=${s} mount=${mount} vs no-debounce: ${(((b - m) / b) * 100).toFixed(1)}% fewer`);
  }
}
const out = `benchmark/results/${results.date.replace(/[:.]/g, '-')}.json`;
writeFileSync(out, JSON.stringify(results, null, 2));
console.log(`\nsaved ${out}`);

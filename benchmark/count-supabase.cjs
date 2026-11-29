// Preloaded into `next start` (NODE_OPTIONS=--require): counts every HTTP
// request the server sends to the Supabase host, one line per request.
const { appendFileSync } = require('node:fs');
const file = process.env.BENCH_COUNT_FILE;
const host = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host; } catch { return null; }
})();
if (file && host && typeof globalThis.fetch === 'function') {
  const original = globalThis.fetch;
  globalThis.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).host === host) appendFileSync(file, '1\n');
    } catch {}
    return original.call(this, input, init);
  };
}

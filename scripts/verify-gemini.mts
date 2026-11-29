// Real Gemini verification: each model directly, then the full assistant.
// Usage: npx tsx --env-file=.env.local scripts/verify-gemini.mts
import { getAllLoans } from '@/lib/db/queries';
import { askAssistant } from '@/lib/ai/assistant';
import { geminiConfig, geminiGenerate } from '@/lib/ai/gemini';

const config = geminiConfig();
if (!config.apiKey) throw new Error('GEMINI_API_KEY not set');
const generate = geminiGenerate(config.apiKey);
const loans = await getAllLoans();
const focus = loans[0];
const question = 'I need 5 lakh for 3 years, my salary is 60k and credit score 740. Which loans suit me?';
const messages = [{ role: 'user' as const, content: question }];
console.log(`catalogue: ${loans.length} products (${process.env.NEXT_PUBLIC_SUPABASE_URL ? 'Supabase' : 'mock'})`);

for (const [i, model] of config.models.entries()) {
  const t0 = Date.now();
  const r = await askAssistant({ messages, loans, focus, apiKey: config.apiKey, models: [model, '__none__'] as [string, string], generate, timeoutMs: config.timeoutMs });
  console.log(`${i ? 'secondary' : 'primary'} ${model}: mode=${r.mode} attempts=${r.attempts.map((a) => `${a.model}:${a.outcome}${a.detail ? ` (${a.detail})` : ''}`).join(', ')} ${Date.now() - t0} ms`);
}
const r = await askAssistant({ messages, loans, focus, apiKey: config.apiKey, models: config.models, generate, timeoutMs: config.timeoutMs });
console.log(`\nfull chain: mode=${r.mode} model=${r.model}\n---\n${r.text}`);
const bad = await askAssistant({ messages, loans, focus, apiKey: config.apiKey, models: ['gemini-model-that-does-not-exist', config.models[1]], generate, timeoutMs: config.timeoutMs });
console.log(`\nunavailable primary: mode=${bad.mode} attempts=${bad.attempts.map((a) => `${a.model}:${a.outcome}`).join(', ')}`);

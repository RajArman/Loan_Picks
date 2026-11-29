import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { MOCK_PRODUCTS } from '@/lib/db/queries';

const generateContent = vi.fn();
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class { getGenerativeModel(cfg: { model: string }) { return { generateContent: (...a: unknown[]) => generateContent(cfg.model, ...a) }; } },
}));

import { POST } from '@/app/api/ai/ask/route';

const focus = MOCK_PRODUCTS[0];
const call = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/ai/ask', { method: 'POST', body: JSON.stringify(body) }));
const question = { productId: focus.id, messages: [{ role: 'user', content: 'What is the APR?' }] };

describe('POST /api/ai/ask', () => {
  afterEach(() => { vi.unstubAllEnvs(); generateContent.mockReset(); });

  it('rejects malformed requests', async () => {
    expect((await call({ messages: [] })).status).toBe(400);
    expect((await call({ productId: 'nope', messages: question.messages })).status).toBe(400);
  });

  it('404 for an unknown product', async () => {
    expect((await call({ ...question, productId: 'a1b2c3d4-0000-4000-8000-999999999999' })).status).toBe(404);
  });

  it('answers with Gemini, using the primary model', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ answer: `It is ${focus.rate_apr}% APR.`, recommendedIds: [] }) } });
    const res = await call(question);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-AI-Mode')).toBe('gemini-primary');
    expect(await res.text()).toBe(`It is ${focus.rate_apr}% APR.`);
    expect(generateContent.mock.calls[0][0]).toBe('gemini-3.5-flash-lite');
  });

  it('falls back to the secondary model, then to rules, still returning 200', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    generateContent.mockRejectedValue(Object.assign(new Error('[429 Too Many Requests]'), { status: 429 }));
    const res = await call(question);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-AI-Mode')).toBe('rule-based');
    expect(res.headers.get('X-AI-Attempts')).toBe('gemini-3.5-flash-lite:rate-limit,gemini-3.1-flash-lite:rate-limit');
    expect(await res.text()).toContain(focus.name);
  });
});

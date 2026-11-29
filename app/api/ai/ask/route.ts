import { StreamingTextResponse } from 'ai';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAllLoans, getLoanById } from '@/lib/db/queries';
import { askAssistant } from '@/lib/ai/assistant';
import { geminiConfig, geminiGenerate } from '@/lib/ai/gemini';

export const runtime = 'nodejs';

const BodySchema = z.object({
  productId: z.string().uuid(),
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }).passthrough())
    .min(1)
    .max(50),
});

export async function POST(req: NextRequest) {
  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const { productId, messages } = body.data;
  if (messages[messages.length - 1].role !== 'user') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  try {
    const [focus, loans] = await Promise.all([getLoanById(productId), getAllLoans()]);
    if (!focus) return NextResponse.json({ error: 'Loan not found' }, { status: 404 });

    const config = geminiConfig();
    const result = await askAssistant({
      messages: messages.map(({ role, content }) => ({ role, content })),
      loans,
      focus,
      apiKey: config.apiKey,
      models: config.models,
      timeoutMs: config.timeoutMs,
      generate: geminiGenerate(config.apiKey ?? ''),
      log: (msg) => console.warn(msg),
    });

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(result.text));
        controller.close();
      },
    });
    return new StreamingTextResponse(stream, {
      headers: {
        'X-AI-Mode': result.mode,
        'X-AI-Attempts': result.attempts.map((a) => `${a.model}:${a.outcome}`).join(',') || 'none',
      },
    });
  } catch (error) {
    console.error('AI route error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

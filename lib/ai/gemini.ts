import { GoogleGenerativeAI, type ResponseSchema } from '@google/generative-ai';
import { RESPONSE_SCHEMA, type GenerateFn } from './assistant';

// Server-only configuration. The key is read from a non-public variable, so
// Next.js never inlines it into the client bundle.
export function geminiConfig() {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || '').trim();
  const usable = apiKey && apiKey !== 'dummy-key' && !apiKey.includes('placeholder') && !apiKey.startsWith('your_');
  return {
    apiKey: usable ? apiKey : undefined,
    models: [
      process.env.GEMINI_PRIMARY_MODEL || 'gemini-3.5-flash-lite',
      process.env.GEMINI_SECONDARY_MODEL || 'gemini-3.1-flash-lite',
    ] as [string, string],
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || 12000,
  };
}

export function geminiGenerate(apiKey: string): GenerateFn {
  const genAI = new GoogleGenerativeAI(apiKey);
  return async ({ model, system, contents, signal }) => {
    const m = genAI.getGenerativeModel({
      model,
      systemInstruction: system,
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 4096, // thinking models spend part of this budget before answering,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA as unknown as ResponseSchema,
      },
    });
    const result = await m.generateContent({ contents }, { signal });
    return result.response.text();
  };
}

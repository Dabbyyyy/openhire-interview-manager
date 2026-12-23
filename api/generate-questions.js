/* global process */
import { buildMessages } from '../src/lib/llm.js';

export const config = { maxDuration: 60 };

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const difficultyMix = body.difficultyMix !== false;

  const messages = buildMessages({
    role: String(body.role || '').slice(0, 100),
    description: String(body.description || '').slice(0, 5000),
    num: Math.min(Number(body.num) || 5, 10),
    difficulty: body.difficulty,
    difficultyMix,
  });

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'openrouter/free',
      messages,
      temperature: difficultyMix ? 0.85 : 0.75,
    }),
  });

  if (!res.ok) {
    console.error('OpenRouter error', res.status);
    return Response.json({ error: 'AI request failed' }, { status: 502 });
  }

  const data = await res.json();
  return Response.json({ content: data?.choices?.[0]?.message?.content ?? '' });
}

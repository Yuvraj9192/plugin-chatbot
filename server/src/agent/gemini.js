import { GoogleGenAI } from '@google/genai';

export const geminiFor = (apiKey) => new GoogleGenAI({ apiKey });

/** Maps SDK/API errors to a small set of codes the rest of the app understands. */
export function classifyGeminiError(e) {
  const status = Number(e?.status || e?.code || 0);
  const msg = String(e?.message || e);
  let code = 'gemini_error';
  if (/api key|API_KEY_INVALID|permission denied/i.test(msg) || status === 401 || status === 403) code = 'invalid_key';
  else if (status === 404 || /not found|is not supported/i.test(msg)) code = 'model_not_found';
  else if (status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(msg)) code = 'quota';
  else if (status >= 500 || /overloaded|UNAVAILABLE/i.test(msg)) code = 'overloaded';
  else if (status === 400) code = 'bad_request';
  return { code, status, message: msg.slice(0, 300) };
}

export class GeminiFailure extends Error {
  constructor(info) {
    super(info.message);
    this.info = info;
  }
}

export const FRIENDLY = {
  invalid_key: 'The Gemini API key was rejected. Check that it is valid and has the Generative Language API enabled.',
  model_not_found: 'That Gemini model is not available for this key. Pick another model.',
  quota: 'The Gemini quota for this key is exhausted. Try again later or use a key with billing enabled.',
  overloaded: 'Gemini is overloaded right now. Try again in a moment.',
  bad_request: 'Gemini rejected the request.',
  gemini_error: 'Gemini returned an error.',
};

/** Used at onboarding and when rotating keys. Throws GeminiFailure. */
export async function verifyGeminiKey(apiKey, model) {
  try {
    await geminiFor(apiKey).models.generateContent({
      model,
      contents: 'Reply with the single word OK.',
      config: { maxOutputTokens: 64 },
    });
  } catch (e) {
    throw new GeminiFailure(classifyGeminiError(e));
  }
}

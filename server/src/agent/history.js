/** Pure helpers for Gemini `contents` arrays (unit-tested). */

export const isUserText = (c) =>
  c?.role === 'user' &&
  Array.isArray(c.parts) &&
  c.parts.some((p) => typeof p.text === 'string') &&
  !c.parts.some((p) => p.functionResponse);

/** Keep only the last N user turns; always starts on a user text turn so tool pairs never get split. */
export function trimHistory(contents, maxUserTurns) {
  const idx = [];
  contents.forEach((c, i) => {
    if (isUserText(c)) idx.push(i);
  });
  if (idx.length <= maxUserTurns) return contents;
  return contents.slice(idx[idx.length - maxUserTurns]);
}

/**
 * If the model asked for tools and nobody answered (customer ignored the confirm card, page reloaded, ...),
 * close those calls so the next request is valid.
 */
export function repairDanglingCalls(contents) {
  const last = contents[contents.length - 1];
  if (last?.role === 'model') {
    const calls = (last.parts || []).filter((p) => p.functionCall);
    if (calls.length) {
      contents.push({
        role: 'user',
        parts: calls.map((p) => ({
          functionResponse: {
            name: p.functionCall.name,
            ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
            response: { result: { cancelled: true, reason: 'The customer moved on without confirming.' } },
          },
        })),
      });
    }
  }
  return contents;
}

export function functionResponse(call, payload) {
  return {
    functionResponse: {
      name: call.name,
      ...(call.id ? { id: call.id } : {}),
      response: payload,
    },
  };
}

/** Keeps tool output small before it goes back to the model. */
export function clampForModel(obj, maxChars = 8000) {
  const s = JSON.stringify(obj ?? null);
  if (s.length <= maxChars) return obj;
  return { truncated: true, preview: s.slice(0, maxChars) };
}

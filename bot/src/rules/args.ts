/** /rules arguments and its daily cap: no imports, so tests load it directly. */

/** Questions per chat per day (UTC), to bound cost. */
export const RULES_PER_DAY = 30;

/** "/rules wrong <what's wrong>" vs a question. */
export function parseRulesArgs(args: string[]): { kind: 'ask'; question: string } | { kind: 'wrong'; correction: string } | { kind: 'empty' } {
  const text = args.join(' ').trim();
  if (!text) return { kind: 'empty' };
  const m = text.match(/^wrong\b[:,]?\s*([\s\S]*)$/i);
  if (m) return { kind: 'wrong', correction: m[1].trim().slice(0, 2000) };
  return { kind: 'ask', question: text.slice(0, 2000) };
}

export type RulesQuota = { day: string; count: number };
/** Counts a question against the chat's daily cap (UTC days). */
export function takeRulesQuota(q: RulesQuota | undefined, now = new Date(), cap = RULES_PER_DAY): { ok: boolean; quota: RulesQuota } {
  const day = now.toISOString().slice(0, 10);
  const count = q && q.day === day ? q.count : 0;
  if (count >= cap) return { ok: false, quota: { day, count } };
  return { ok: true, quota: { day, count: count + 1 } };
}
